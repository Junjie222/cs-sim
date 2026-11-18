import { CROUCH_HEIGHT, STAND_HEIGHT, TICK } from './movement.mjs';

const EYE_CLEARANCE = 0.13;
const CAMERA_CLEARANCE = 0.07;
const SNAP_EPSILON = 0.00001;
const CROUCH_RESPONSE = Math.exp(-19 * TICK);
const STAND_RESPONSE = Math.exp(-15 * TICK);
const STEP_RESPONSE = Math.exp(-22 * TICK);
const STEP_CAMERA_LAG = 0.36;

export function defaultEyeY(player) {
  return player.y + (player.crouched ? CROUCH_HEIGHT : STAND_HEIGHT) - EYE_CLEARANCE;
}

export function createCrouchView(player) {
  const crouched = Boolean(player.crouched);
  return {
    eyeY: defaultEyeY(player), stanceBlend: Number(crouched), correction: 0, stepCorrection: 0,
    crouched, grounded: Boolean(player.grounded),
  };
}

export function stepCrouchView(view, player, solids) {
  const { crouched, grounded, x, z } = player;
  const nominalEye = defaultEyeY(player);
  const response = crouched ? CROUCH_RESPONSE : STAND_RESPONSE;
  const targetStance = Number(crouched);

  // Air crouches already shift the feet to preserve the head position. Apply a
  // visual correction only when the stance change actually moved the head.
  if (view.grounded && view.crouched !== crouched) {
    view.correction += (crouched ? 1 : -1) * (STAND_HEIGHT - CROUCH_HEIGHT);
  }
  view.correction *= response;
  if (Math.abs(view.correction) < SNAP_EPSILON) view.correction = 0;
  view.stepCorrection = Math.max(-STEP_CAMERA_LAG, Math.min(STEP_CAMERA_LAG,
    (view.stepCorrection - (player.stepOffset ?? 0)) * STEP_RESPONSE));
  if (Math.abs(view.stepCorrection) < SNAP_EPSILON) view.stepCorrection = 0;

  let eyeY = nominalEye + view.correction + view.stepCorrection;
  if (eyeY > nominalEye) {
    // The crouched hull can enter a low passage before the camera settles.
    // Keep its centre and near plane below overlapping ceiling geometry.
    for (const solid of solids) {
      const ceiling = solid.y - solid.h / 2;
      if (ceiling >= nominalEye && ceiling < eyeY + CAMERA_CLEARANCE &&
          Math.abs(solid.x - x) < solid.w / 2 + CAMERA_CLEARANCE &&
          Math.abs(solid.z - z) < solid.d / 2 + CAMERA_CLEARANCE) {
        eyeY = Math.max(nominalEye, ceiling - CAMERA_CLEARANCE);
      }
    }
  }
  view.eyeY = eyeY;
  const ceilingCorrection = eyeY - nominalEye - view.correction - view.stepCorrection;
  if (ceilingCorrection < -SNAP_EPSILON) {
    const stepClamp = Math.min(Math.max(view.stepCorrection, 0), -ceilingCorrection);
    view.stepCorrection -= stepClamp;
    view.correction += ceilingCorrection + stepClamp;
  }
  view.stanceBlend = targetStance + (view.stanceBlend - targetStance) * response;
  if (Math.abs(view.stanceBlend - targetStance) < SNAP_EPSILON) view.stanceBlend = targetStance;
  view.crouched = crouched;
  view.grounded = grounded;
  return view;
}
