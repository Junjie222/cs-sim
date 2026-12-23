import { followPace, handPlace, rememberTurn, turnBehind } from './hand-motion.mjs';
import { MOVEMENT, mirageMovement, SOURCE_UNITS_PER_METER } from './movement.mjs';
import prepared from './prepared-catalog.cjs';

const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
const smoothstep = (x, edge0, edge1) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

const counterStrikeMaps = new Set(prepared.maps.filter(map => map.external).map(map => map.id));
export const isCounterStrikeMap = map => counterStrikeMaps.has(map?.id);

export const sourceVerticalFov = degrees => 2 * Math.atan(Math.tan(degrees * Math.PI / 360) * 0.75) * 180 / Math.PI;

// 1 CS:GO viewmodel_offset unit = 1 Source inch (0.0254 m).
export const CSGO_OFFSET_UNIT_METERS = 0.0254;
// The legacy Couch preset uses a 54 degree horizontal lens at 4:3.
export const CS_VIEWMODEL_FOV = Object.freeze({ min: 54, max: 68 });
export const CS2_VIEWMODEL_X = Object.freeze({ min: -2, max: 2.5 });
export const csgoOffsetToMeters = (x, y, z) => [
  x * CSGO_OFFSET_UNIT_METERS,
  z * CSGO_OFFSET_UNIT_METERS,
  y * CSGO_OFFSET_UNIT_METERS,
];
export const metersToCsgoOffset = ([rightM = 0, upM = 0, forwardM = 0]) => [
  clamp(Math.round((rightM / CSGO_OFFSET_UNIT_METERS) * 10) / 10, -2.5, 4),
  clamp(Math.round((forwardM / CSGO_OFFSET_UNIT_METERS) * 10) / 10, -2, 2),
  clamp(Math.round((upM / CSGO_OFFSET_UNIT_METERS) * 10) / 10, -2, 2),
];
export const clampCs2ViewmodelOffset = ([right, up, forward]) => [
  clamp(right, CS2_VIEWMODEL_X.min * CSGO_OFFSET_UNIT_METERS, CS2_VIEWMODEL_X.max * CSGO_OFFSET_UNIT_METERS),
  clamp(up, -2 * CSGO_OFFSET_UNIT_METERS, 2 * CSGO_OFFSET_UNIT_METERS),
  clamp(forward, -2 * CSGO_OFFSET_UNIT_METERS, 2 * CSGO_OFFSET_UNIT_METERS),
];

// [lateral bob, vertical bob, bob cycle, look sway, running lower amount]
export const DEFAULT_VIEWMODEL_MOTION = Object.freeze([0.4, 0.25, 0.98, 1, 21]);
// Look sway 1 gives tight, subtle CS:GO-style viewmodel lag (~3.8 mm and ~1.0° max behind a fast turn); 4 is the most.
export const VIEWMODEL_SWAY_MAX = 4;
const { runSpeed } = MOVEMENT;

export const VIEWMODEL_PRESETS = Object.freeze({
  'cs-couch': Object.freeze({
    name: 'Couch', fov: 54, offset: Object.freeze(csgoOffsetToMeters(0, 0, 0)),
  }),
  'cs-custom-68': Object.freeze({
    name: 'Custom 68', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2, 2, -1.7)),
    motion: Object.freeze([0.1, 0.1, 0.98, 1, 5]),
  }),
  'low-idle': Object.freeze({
    name: 'Low idle', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2, 0, -2)),
    motion: Object.freeze([0.1, 0.1, 0.98, 0.15, 5]),
  }),
  'cs-classic': Object.freeze({
    name: 'CS:GO Classic', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 0, -1.5)),
  }),
  'cs-pro': Object.freeze({
    name: 'Extended', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 2.0, -2.0)),
  }),
  'cs-desktop': Object.freeze({
    name: 'CS:GO Desktop', fov: 60, offset: Object.freeze(csgoOffsetToMeters(1, 1, -1)),
  }),
  valorant: Object.freeze({
    name: 'Valorant Default', fov: 54, offset: Object.freeze([0, 0, 0]),
    motion: Object.freeze([0.15, 0.12, 0.98, 0.55, 0]), leftHand: false,
  }),
  minimal: Object.freeze({
    name: 'Low bob', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 2.0, -2.0)),
    motion: Object.freeze([0.1, 0.1, 0.98, 0.15, 5]),
  }),
});

export function readCustomViewmodel(value) {
  if (!value || typeof value !== 'object') return null;
  const { fov, offset, motion, leftHand } = value;
  const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
  if (!inRange(fov, 46, 68) || typeof leftHand !== 'boolean' ||
      !Array.isArray(offset) || offset.length !== 3 || ![...offset].every(n => inRange(n, -0.3, 0.3)) ||
      !Array.isArray(motion) || (motion.length !== 4 && motion.length !== 5)) return null;
  const validMotion = [...motion].every((n, i) => {
    if (i === 2) return inRange(n, 0.1, 2.0);
    if (i === 3) return inRange(n, 0, VIEWMODEL_SWAY_MAX);
    if (i === 4) return inRange(n, 0, 30);
    return inRange(n, 0, 2);
  });
  if (!validMotion) return null;
  return { fov, offset: [...offset], motion: [...motion], leftHand };
}

export function createViewmodelState() {
  return {
    turnHistory: [],
    csTurn: [0, 0],
    sway: [0, 0],
    swayTarget: [0, 0],
    bobBlend: 0,
    lowerBlend: 0,
    bobPhase: 0,
    csBobSpeed: 0,
    csBobTime: 0,
    airY: 0,
    airVelocity: 0,
    fallSpeed: 0,
    wasGrounded: true,
  };
}

export function resetViewmodelState(state, grounded = true) {
  state.turnHistory.length = 0;
  state.csTurn.fill(0);
  state.sway[0] = state.sway[1] = 0;
  state.swayTarget[0] = state.swayTarget[1] = 0;
  state.bobBlend = 0;
  state.lowerBlend = 0;
  state.bobPhase = 0;
  state.csBobSpeed = state.csBobTime = 0;
  state.airY = 0;
  state.airVelocity = 0;
  state.fallSpeed = 0;
  state.wasGrounded = Boolean(grounded);
}

export function stepViewmodelSway(sway, yaw, pitch, seconds) {
  const retention = Math.exp(-seconds / 0.052);
  sway[0] = clamp(sway[0] * retention + Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 0.42, -0.12, 0.12);
  sway[1] = clamp(sway[1] * retention + pitch * 0.42, -0.12, 0.12);
  if (Math.abs(sway[0]) < 1e-4) sway[0] = 0;
  if (Math.abs(sway[1]) < 1e-4) sway[1] = 0;
}

// The turn of the last 0.1 s. A live camera can already show mouse input newer than the last tick: it is handed in, and only for the
// frame that is drawn. What a tick records never has it.
export { turnBehind as sampleCsTurn };

export function stepViewmodelState(state, player, yawDelta, pitchDelta, seconds, cycle = DEFAULT_VIEWMODEL_MOTION[2], counterStrike = false) {
  // Fast two-stage damping smooths discrete tick mouse deltas into tight, crisp CS:GO viewmodel lag without floaty drift.
  const retention = Math.exp(-seconds / 0.052);
  const wrappedYaw = Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta));
  if (counterStrike && seconds > 0) {
    rememberTurn(state.turnHistory, wrappedYaw, pitchDelta, seconds);
    turnBehind(state.turnHistory, 0, 0, 0, state.csTurn);
  }
  state.swayTarget[0] = clamp(state.swayTarget[0] * retention + wrappedYaw * 0.42, -0.12, 0.12);
  state.swayTarget[1] = clamp(state.swayTarget[1] * retention + pitchDelta * 0.42, -0.12, 0.12);
  if (Math.abs(state.swayTarget[0]) < 1e-4) state.swayTarget[0] = 0;
  if (Math.abs(state.swayTarget[1]) < 1e-4) state.swayTarget[1] = 0;

  const swayFollow = 1 - Math.exp(-seconds / 0.016);
  state.sway[0] = clamp(state.sway[0] + (state.swayTarget[0] - state.sway[0]) * swayFollow, -0.12, 0.12);
  state.sway[1] = clamp(state.sway[1] + (state.swayTarget[1] - state.sway[1]) * swayFollow, -0.12, 0.12);
  if (state.swayTarget[0] === 0 && Math.abs(state.sway[0]) < 1e-4) state.sway[0] = 0;
  if (state.swayTarget[1] === 0 && Math.abs(state.sway[1]) < 1e-4) state.sway[1] = 0;

  // Each walk cycle advances with the distance travelled on the ground.
  const period = clamp(cycle, 0.1, 2.0);
  const speedScale = player?.grounded ? clamp(Math.hypot(player.vx ?? 0, player.vz ?? 0) / runSpeed, 0, 1.35) : 0;
  if (speedScale > 0.02) {
    state.bobPhase = (state.bobPhase + seconds * (2 * Math.PI / period) * speedScale) % (2 * Math.PI);
  }
  stepViewmodelTravel(state, player, seconds);
}

export function stepViewmodelTravel(state, player, seconds) {
  const grounded = Boolean(player?.grounded);
  const onTraversal = Boolean(player?.ladder || player?.ascender);
  const horizontalSpeed = Math.hypot(player?.vx ?? 0, player?.vz ?? 0);
  const travel = clamp(horizontalSpeed / runSpeed, 0, 1.15);
  // The pace of the swing on Counter-Strike maps. It does not know the gun; the length of a swing does (hand-motion.mjs).
  followPace(state, onTraversal ? 0 : horizontalSpeed * SOURCE_UNITS_PER_METER, seconds);
  const targetBob = grounded && !onTraversal ? travel : 0;
  const bobFollow = 1 - Math.exp(-seconds / 0.095);
  state.bobBlend += (targetBob - state.bobBlend) * bobFollow;
  if (state.bobBlend < 1e-4) state.bobBlend = 0;

  // Smoothly damp speed-based weapon lowering and hold it calm on ladders so grabbing/strafing never pops the viewmodel.
  const targetLower = onTraversal ? 0 : travel;
  const lowerFollow = 1 - Math.exp(-seconds / 0.085);
  state.lowerBlend += (targetLower - state.lowerBlend) * lowerFollow;
  if (state.lowerBlend < 1e-4) state.lowerBlend = 0;

  // Ground collision has already zeroed vy by the time this pose is sampled.
  if (player?.teleport || player?.noclipOrigin || onTraversal) {
    state.fallSpeed = 0;
  } else if (!grounded) {
    if (state.wasGrounded && player?.vy > 0) {
      state.airVelocity -= clamp(player.vy * 0.024, 0, 0.13) * travel;
    }
    state.fallSpeed = Math.max(0, -(player?.vy ?? 0));
  } else if (!state.wasGrounded) {
    state.airVelocity -= clamp((state.fallSpeed - 0.6) * 0.035, 0, 0.34);
    state.fallSpeed = 0;
  }
  const stiffness = 240;
  const damping = 31;
  state.airVelocity += (stiffness * (0 - state.airY) - damping * state.airVelocity) * seconds;
  state.airY = clamp(state.airY + state.airVelocity * seconds, -0.009, 0.004);
  if (grounded && Math.abs(state.airY) < 1e-4 && Math.abs(state.airVelocity) < 1e-3) {
    state.airY = state.airVelocity = 0;
  }
  state.wasGrounded = grounded;
}

export function viewmodelMotion(pose, time, cyclicBob = true, weapon) {
  const raw = pose.viewmodelMotion ?? DEFAULT_VIEWMODEL_MOTION;
  const lateral = raw[0] ?? DEFAULT_VIEWMODEL_MOTION[0];
  const vertical = raw[1] ?? DEFAULT_VIEWMODEL_MOTION[1];
  const cycle = raw[2] ?? DEFAULT_VIEWMODEL_MOTION[2];
  const scale = raw[3] ?? DEFAULT_VIEWMODEL_MOTION[3];
  // The fifth slider is how far the gun sinks while running; if it is missing and all motion is 0, keep 0.
  const lowerAmt = Number.isFinite(raw[4])
    ? clamp(raw[4], 0, 30)
    : (lateral === 0 && vertical === 0 && scale === 0 ? 0 : DEFAULT_VIEWMODEL_MOTION[4]);
  const travel = clamp(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / runSpeed, 0, 1.15);
  const speed = Number.isFinite(pose.bobBlend)
    ? clamp(pose.bobBlend, 0, 1.15)
    : pose.grounded ? travel : 0;
  const lowerTravel = Number.isFinite(pose.lowerBlend)
    ? clamp(pose.lowerBlend, 0, 1.15)
    : pose.ladder ? 0 : travel;
  const phase = Number.isFinite(pose.bobPhase)
    ? pose.bobPhase
    : time * 2 * Math.PI / clamp(cycle, 0.1, 2.0);
  const [yaw, pitch] = pose.sway ?? [0, 0];
  const airY = Number.isFinite(pose.airY) ? pose.airY : 0;

  const latWave = cyclicBob ? Math.sin(phase) * speed * lateral : 0;
  const vertWave = cyclicBob ? (0.5 - 0.5 * Math.cos(2 * phase)) * speed * vertical : 0;
  // Footstep bob decays in air. The smoothed forward-speed offset holds steady without snapping on ladders.
  const lower = lowerAmt / 21 * 0.021 * lowerTravel;

  // Mirroring the whole weapon scene already takes care of a gun in the left hand.
  if (pose.csTurn) {
    const leans = weapon && !weapon.melee && !['Grenade', 'Melee'].includes(weapon.category) && pose.weapon !== 71 &&
      !(pose.reloadAge >= 0 && pose.reloadAge < weapon.reload);
    const place = handPlace({
      turn: pose.csTurn[0], tilt: pose.csTurn[1], look: pose.pitch ?? 0, lag: scale,
      pace: pose.csBobSpeed ?? 0, clock: pose.csBobTime ?? 0, swings: cyclicBob, grounded: pose.grounded,
      sideways: lateral, upDown: vertical, cycle,
      gunSpeed: mirageMovement(pose.weapon, false, null, pose.scoped).physics.runSpeed * SOURCE_UNITS_PER_METER,
      lowering: lowerAmt, scoped: pose.scoped,
      leans, sniper: weapon?.category === 'Sniper', crouch: clamp(pose.stanceBlend ?? Number(Boolean(pose.crouched)), 0, 1), moving: lowerTravel,
      leanLeft: pose.viewmodelShiftLeftAmt ?? 0, leanRight: pose.viewmodelShiftRightAmt ?? 0,
    });
    place.y += airY;
    place.pitch += airY * 0.70;
    return place;
  }
  // The sway state is the recent turn in radians (at most 0.12, positive turning left and looking up). The gun
  // stays close to its place and mostly turns, so the sleeves never float off-screen.
  return {
    x: latWave * 0.010 + yaw * scale * 0.032,
    y: vertWave * 0.012 - lower - pitch * scale * 0.024 + airY,
    z: 0 - vertWave * 0.004,
    yaw: -yaw * scale * 0.14,
    pitch: -pitch * scale * 0.11 + airY * 0.70,
    roll: 0,
  };
}

const fireKickProfiles = {
  Rifle: { z: 0.036, y: 0.005, pitch: 0.056, roll: -0.016, attack: 0.015, decay: 0.082, sustainZ: 0.16, sustainPitch: 0.42 },
  SMG: { z: 0.026, y: 0.004, pitch: 0.040, roll: -0.013, attack: 0.014, decay: 0.066, sustainZ: 0.14, sustainPitch: 0.34 },
  Heavy: { z: 0.032, y: 0.005, pitch: 0.048, roll: -0.015, attack: 0.015, decay: 0.078, sustainZ: 0.16, sustainPitch: 0.38 },
  Pistol: { z: 0.032, y: 0.006, pitch: 0.072, roll: -0.018, attack: 0.014, decay: 0.095, sustainZ: 0.11, sustainPitch: 0.32 },
  Shotgun: { z: 0.048, y: 0.008, pitch: 0.082, roll: -0.022, attack: 0.016, decay: 0.115, sustainZ: 0.08, sustainPitch: 0.22 },
  Sniper: { z: 0.038, y: 0.006, pitch: 0.060, roll: -0.018, attack: 0.016, decay: 0.120, sustainZ: 0.06, sustainPitch: 0.16 },
};

const heavyAuthoredKick = new Set(['Shorty', 'Bucky', 'Operator', 'Marshal', 'Outlaw']);

export function weaponFireKick(pose, definition, authoredAttack = false) {
  if (!definition || definition.melee || definition.category === 'Melee' || definition.category === 'Grenade') {
    return { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
  }
  const profile = fireKickProfiles[definition.category] ?? fireKickProfiles.Rifle;
  const authoredScale = definition.name === 'Sheriff' ? 1.05 : heavyAuthoredKick.has(definition.name) ? 0.68 : 1;
  const age = pose.fireAge;
  let impulse = 0;
  if (!authoredAttack && Number.isFinite(age) && age >= 0 && age < 0.7) {
    const rise = smoothstep(age, 0, profile.attack);
    const decay = Math.exp(-Math.max(0, age - profile.attack) / profile.decay);
    impulse = rise * decay * authoredScale;
    if (impulse < 1e-4) impulse = 0;
  }
  const scale = clamp(pose.viewmodelRecoil ?? 1, 0, 1);
  const recoilPitch = Number.isFinite(pose.recoilPitch) ? clamp(pose.recoilPitch, 0, 0.35) * scale : 0;
  const recoilYaw = Number.isFinite(pose.recoilYaw) ? clamp(pose.recoilYaw, -0.15, 0.15) * scale : 0;
  return {
    x: -recoilYaw * 0.06,
    y: impulse * profile.y + recoilPitch * 0.018,
    z: impulse * profile.z + recoilPitch * profile.sustainZ,
    pitch: impulse * profile.pitch + recoilPitch * profile.sustainPitch,
    yaw: recoilYaw * 0.48,
    roll: impulse * profile.roll - recoilYaw * 0.45,
  };
}
