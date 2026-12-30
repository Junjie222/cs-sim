import { AIR_DUCK_LIFT, CROUCH_HEIGHT, MOVEMENT, PLAYER_RADIUS, SOURCE_UNITS_PER_METER, STAND_HEIGHT, TICK } from './movement.mjs';

// CS:GO eye heights: 64 units standing and 46 crouched, 8 units below the 72- and 54-unit hulls.
const EYE_CLEARANCE = 8 / SOURCE_UNITS_PER_METER;
const CAMERA_CLEARANCE = 0.07;
const SNAP_EPSILON = 0.00001;
const CROUCH_RESPONSE = Math.exp(-19 * TICK);
const STAND_RESPONSE = Math.exp(-15 * TICK);
const STEP_DAMPING = 26;
const STEP_RESPONSE = Math.exp(-STEP_DAMPING * TICK);
const STEP_CAMERA_LAG = MOVEMENT.stepHeight * 1.5;
const WALL_RESPONSE = Math.exp(-TICK / 0.045);
const WALL_CAMERA_LAG = PLAYER_RADIUS - CAMERA_CLEARANCE;

export function defaultEyeY(player) {
  return player.y + (player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT) - EYE_CLEARANCE;
}

export function createCrouchView(player) {
  const crouched = Boolean(player.crouched);
  return {
    eyeY: defaultEyeY(player), stanceBlend: Number(crouched), correction: 0, stepCorrection: 0, stepVelocity: 0,
    crouched, grounded: Boolean(player.grounded), wallCorrectionX: 0, wallCorrectionZ: 0,
  };
}

function wallCorrection(previous, displacement) {
  const offset = ((previous ?? 0) - (displacement ?? 0)) * WALL_RESPONSE;
  return Math.abs(offset) < SNAP_EPSILON ? 0 : Math.max(-WALL_CAMERA_LAG, Math.min(WALL_CAMERA_LAG, offset));
}

export function stepCrouchView(view, player, solids, smoothWallGlide = true) {
  const { crouched, grounded, x, z } = player;
  const nominalEye = defaultEyeY(player);
  const response = crouched ? CROUCH_RESPONSE : STAND_RESPONSE;
  const targetStance = Number(crouched);

  // Ease the head through stance changes. An air crouch lifts the feet only part of
  // the hull difference, so the head still drops by the remainder.
  if (view.crouched !== crouched) {
    const headTravel = STAND_HEIGHT - CROUCH_HEIGHT - (view.grounded ? 0 : AIR_DUCK_LIFT);
    view.correction += (crouched ? 1 : -1) * headTravel;
  }
  view.correction *= response;
  if (Math.abs(view.correction) < SNAP_EPSILON) view.correction = 0;
  // Preserve the camera's vertical speed when the hull changes stair treads.
  const offset = view.stepCorrection - (player.stepOffset ?? 0);
  const travel = (view.stepVelocity + STEP_DAMPING * offset) * TICK;
  const correction = (offset + travel) * STEP_RESPONSE;
  view.stepCorrection = Math.max(-STEP_CAMERA_LAG, Math.min(STEP_CAMERA_LAG, correction));
  view.stepVelocity = (view.stepVelocity - STEP_DAMPING * travel) * STEP_RESPONSE;
  if (view.stepCorrection !== correction || (Math.abs(view.stepCorrection) < SNAP_EPSILON &&
      Math.abs(view.stepVelocity) < SNAP_EPSILON * STEP_DAMPING)) {
    view.stepVelocity = 0;
    if (Math.abs(view.stepCorrection) < SNAP_EPSILON) view.stepCorrection = 0;
  }

  let eyeY = nominalEye + view.correction + view.stepCorrection;
  if (eyeY > nominalEye) {
    // The crouched hull can enter a low passage before the camera settles.
    // Keep its centre and near plane below overlapping ceiling geometry.
    for (const solid of solids) {
      if (solid.landingEdges) continue;
      const ceiling = solid.y - solid.h / 2;
      if (ceiling >= nominalEye && ceiling < eyeY + CAMERA_CLEARANCE &&
          Math.abs(solid.x - x) < solid.w / 2 + CAMERA_CLEARANCE &&
          Math.abs(solid.z - z) < solid.d / 2 + CAMERA_CLEARANCE) {
        eyeY = Math.max(nominalEye, ceiling - CAMERA_CLEARANCE);
      }
    }
  }
  view.eyeY = eyeY;
  // Keep the eased camera and its near plane within the hull. Let an airborne seam correction
  // settle even after the player releases surf or jumps off the wall.
  const eyeInsideHull = eyeY >= player.y + CAMERA_CLEARANCE && eyeY <= nominalEye + EYE_CLEARANCE - CAMERA_CLEARANCE;
  const airGlide = !grounded && (player.wallGlideX || player.wallGlideZ || view.airGlide);
  if (smoothWallGlide && (grounded || airGlide) && eyeInsideHull) {
    view.wallCorrectionX = wallCorrection(view.wallCorrectionX, player.wallGlideX);
    view.wallCorrectionZ = wallCorrection(view.wallCorrectionZ, player.wallGlideZ);
  } else {
    view.wallCorrectionX = view.wallCorrectionZ = 0;
  }
  view.airGlide = !grounded && Boolean(view.wallCorrectionX || view.wallCorrectionZ);
  const ceilingCorrection = eyeY - nominalEye - view.correction - view.stepCorrection;
  if (ceilingCorrection < -SNAP_EPSILON) {
    const stepClamp = Math.min(Math.max(view.stepCorrection, 0), -ceilingCorrection);
    view.stepCorrection -= stepClamp;
    if (stepClamp > 0 && view.stepVelocity > 0) view.stepVelocity = 0;
    view.correction += ceilingCorrection + stepClamp;
  }
  view.stanceBlend = targetStance + (view.stanceBlend - targetStance) * response;
  if (Math.abs(view.stanceBlend - targetStance) < SNAP_EPSILON) view.stanceBlend = targetStance;
  view.crouched = crouched;
  view.grounded = grounded;
  return view;
}
