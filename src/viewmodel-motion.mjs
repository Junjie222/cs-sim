const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
const smoothstep = (x, edge0, edge1) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

// 1 CS:GO viewmodel_offset unit = 1 Source inch (0.0254 m).
export const CSGO_OFFSET_UNIT_METERS = 0.0254;
export const csgoOffsetToMeters = (x, y, z) => [
  x * CSGO_OFFSET_UNIT_METERS,
  z * CSGO_OFFSET_UNIT_METERS,
  y * CSGO_OFFSET_UNIT_METERS,
];
export const metersToCsgoOffset = ([rightM = 0, upM = 0, forwardM = 0]) => [
  clamp(Math.round((rightM / CSGO_OFFSET_UNIT_METERS) * 10) / 10, -2.5, 2.5),
  clamp(Math.round((forwardM / CSGO_OFFSET_UNIT_METERS) * 10) / 10, -2, 2),
  clamp(Math.round((upM / CSGO_OFFSET_UNIT_METERS) * 10) / 10, -2, 2),
];

// [cl_bobamt_lat, cl_bobamt_vert, cl_bobcycle, cl_wpn_sway_scale, cl_bob_lower_amt]
export const DEFAULT_VIEWMODEL_MOTION = Object.freeze([0.4, 0.25, 0.98, 0.65, 21]);

// Presets use exact CS:GO console values converted cleanly into viewmodel meters [right, up, forward].
export const VIEWMODEL_PRESETS = Object.freeze({
  'cs-classic': Object.freeze({
    name: 'CS:GO Classic', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 0, -1.5)),
    motion: Object.freeze([0.4, 0.25, 0.98, 0.65, 21]), leftHand: false, strafeTilt: 0,
  }),
  'cs-pro': Object.freeze({
    name: 'CS:GO Pro', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 2.0, -2.0)),
    motion: Object.freeze([0.1, 0.1, 0.98, 0.3, 5]), leftHand: false, strafeTilt: 0,
  }),
  'cs-desktop': Object.freeze({
    name: 'CS:GO Desktop', fov: 60, offset: Object.freeze(csgoOffsetToMeters(1.0, 1.0, -1.5)),
    motion: Object.freeze([0.4, 0.25, 0.98, 0.65, 21]), leftHand: false, strafeTilt: 0.25,
  }),
  'cs-left': Object.freeze({
    name: 'CS:GO Left Hand', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 1.0, -1.5)),
    motion: Object.freeze([0.1, 0.1, 0.98, 0.45, 5]), leftHand: true, strafeTilt: 0,
  }),
  valorant: Object.freeze({
    name: 'Valorant Default', fov: 54, offset: Object.freeze([0, 0, 0]),
    motion: Object.freeze([0.15, 0.12, 0.98, 0.55, 0]), leftHand: false, strafeTilt: 0.35,
  }),
  minimal: Object.freeze({
    name: 'Minimal Bob', fov: 68, offset: Object.freeze(csgoOffsetToMeters(2.5, 2.0, -2.0)),
    motion: Object.freeze([0.1, 0.1, 0.98, 0.15, 5]), leftHand: false, strafeTilt: 0,
  }),
});

export function readCustomViewmodel(value) {
  if (!value || typeof value !== 'object') return null;
  const { fov, offset, motion, leftHand, strafeTilt } = value;
  const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
  if (!inRange(fov, 46, 68) || !inRange(strafeTilt, 0, 1.5) || typeof leftHand !== 'boolean' ||
      !Array.isArray(offset) || offset.length !== 3 || ![...offset].every(n => inRange(n, -0.3, 0.3)) ||
      !Array.isArray(motion) || (motion.length !== 4 && motion.length !== 5)) return null;
  const validMotion = [...motion].every((n, i) => {
    if (i === 2) return inRange(n, 0.1, 2.0);
    if (i === 4) return inRange(n, 0, 30);
    return inRange(n, 0, 2);
  });
  if (!validMotion) return null;
  return { fov, offset: [...offset], motion: [...motion], leftHand, strafeTilt };
}

export function createViewmodelState() {
  return {
    sway: [0, 0],
    swayTarget: [0, 0],
    bobBlend: 0,
    bobPhase: 0,
    airY: 0,
    airVelocity: 0,
    wasGrounded: true,
  };
}

export function resetViewmodelState(state, grounded = true) {
  state.sway[0] = state.sway[1] = 0;
  state.swayTarget[0] = state.swayTarget[1] = 0;
  state.bobBlend = 0;
  state.airY = 0;
  state.airVelocity = 0;
  state.wasGrounded = Boolean(grounded);
}

export function stepViewmodelSway(sway, yaw, pitch, seconds) {
  const retention = Math.exp(-seconds / 0.072);
  sway[0] = clamp(sway[0] * retention + Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 0.48, -0.18, 0.18);
  sway[1] = clamp(sway[1] * retention + pitch * 0.48, -0.18, 0.18);
  if (Math.abs(sway[0]) < 1e-4) sway[0] = 0;
  if (Math.abs(sway[1]) < 1e-4) sway[1] = 0;
}

export function stepViewmodelState(state, player, yawDelta, pitchDelta, seconds, cycle = DEFAULT_VIEWMODEL_MOTION[2]) {
  // Two-stage damping turns discrete tick mouse deltas into fluid sway without step-velocity snaps.
  const retention = Math.exp(-seconds / 0.068);
  const wrappedYaw = Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta));
  state.swayTarget[0] = clamp(state.swayTarget[0] * retention + wrappedYaw * 0.48, -0.18, 0.18);
  state.swayTarget[1] = clamp(state.swayTarget[1] * retention + pitchDelta * 0.48, -0.18, 0.18);
  if (Math.abs(state.swayTarget[0]) < 1e-4) state.swayTarget[0] = 0;
  if (Math.abs(state.swayTarget[1]) < 1e-4) state.swayTarget[1] = 0;

  const swayFollow = 1 - Math.exp(-seconds / 0.028);
  state.sway[0] = clamp(state.sway[0] + (state.swayTarget[0] - state.sway[0]) * swayFollow, -0.18, 0.18);
  state.sway[1] = clamp(state.sway[1] + (state.swayTarget[1] - state.sway[1]) * swayFollow, -0.18, 0.18);
  if (state.swayTarget[0] === 0 && Math.abs(state.sway[0]) < 1e-4) state.sway[0] = 0;
  if (state.swayTarget[1] === 0 && Math.abs(state.sway[1]) < 1e-4) state.sway[1] = 0;

  // Authentic CS:GO bob cycle advances proportionally to grounded running speed.
  const period = clamp(cycle, 0.1, 2.0);
  const speedScale = player?.grounded ? clamp(Math.hypot(player?.vx ?? 0, player?.vz ?? 0) / 6.25, 0, 1.35) : 0;
  if (speedScale > 0.02) {
    state.bobPhase = (state.bobPhase + seconds * (2 * Math.PI / period) * (0.35 + 0.65 * speedScale)) % (2 * Math.PI);
  }
  stepViewmodelTravel(state, player, seconds);
}

export function stepViewmodelTravel(state, player, seconds) {
  const grounded = Boolean(player?.grounded);
  const targetBob = grounded ? clamp(Math.hypot(player?.vx ?? 0, player?.vz ?? 0) / 6.25, 0, 1.15) : 0;
  const bobFollow = 1 - Math.exp(-seconds / 0.095);
  state.bobBlend += (targetBob - state.bobBlend) * bobFollow;
  if (state.bobBlend < 1e-4) state.bobBlend = 0;

  if (!state.wasGrounded && grounded) {
    state.airVelocity -= clamp(Math.abs(player?.vy ?? 0) * 0.022, 0.045, 0.19);
  }
  const airTarget = grounded ? 0 : clamp(-(player?.vy ?? 0) * 0.0022, -0.016, 0.016);
  const stiffness = 190;
  const damping = 27.6;
  state.airVelocity += (stiffness * (airTarget - state.airY) - damping * state.airVelocity) * seconds;
  state.airY = clamp(state.airY + state.airVelocity * seconds, -0.032, 0.022);
  if (grounded && Math.abs(state.airY) < 1e-4 && Math.abs(state.airVelocity) < 1e-3) {
    state.airY = state.airVelocity = 0;
  }
  state.wasGrounded = grounded;
}

export function viewmodelMotion(pose, time) {
  const raw = pose.viewmodelMotion ?? DEFAULT_VIEWMODEL_MOTION;
  const lateral = raw[0] ?? DEFAULT_VIEWMODEL_MOTION[0];
  const vertical = raw[1] ?? DEFAULT_VIEWMODEL_MOTION[1];
  const cycle = raw[2] ?? DEFAULT_VIEWMODEL_MOTION[2];
  const scale = raw[3] ?? DEFAULT_VIEWMODEL_MOTION[3];
  // 5th element is CS:GO cl_bob_lower_amt (0..30, default 21); if omitted and all motion is 0, keep 0.
  const lowerAmt = Number.isFinite(raw[4])
    ? clamp(raw[4], 0, 30)
    : (lateral === 0 && vertical === 0 && scale === 0 ? 0 : DEFAULT_VIEWMODEL_MOTION[4]);
  const speed = Number.isFinite(pose.bobBlend)
    ? clamp(pose.bobBlend, 0, 1.15)
    : pose.grounded ? clamp(Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25, 0, 1.15) : 0;
  const phase = Number.isFinite(pose.bobPhase)
    ? pose.bobPhase
    : time * 2 * Math.PI / clamp(cycle, 0.1, 2.0);
  const [yaw, pitch] = pose.sway ?? [0, 0];
  const airScale = Math.max(vertical, scale) > 0 ? clamp(Math.max(vertical, scale), 0, 1.5) : 0;
  const airY = Number.isFinite(pose.airY) ? pose.airY * airScale : 0;

  // Bob and sway in the manner of CS:GO:
  // - cl_bob_lower_amt pulls weapon back along +Z (toward camera) while running on ground
  // - cl_bobamt_lat swings smoothly side-to-side (sin(phase)) with subtle roll coupling
  // - cl_bobamt_vert oscillates at 2x frequency per footstep (0.5 - 0.5*cos(2*phase)) with subtle pitch
  const latWave = Math.sin(phase) * speed * lateral;
  const vertWave = (0.5 - 0.5 * Math.cos(2 * phase)) * speed * vertical;
  const pullBack = (lowerAmt / 21) * 0.044 * speed;

  return {
    x: latWave * 0.024 - yaw * scale * 0.10,
    y: vertWave * 0.030 - pitch * scale * 0.085 + airY,
    z: pullBack + Math.sin(2 * phase) * speed * vertical * 0.004,
    yaw: -yaw * scale * 0.65,
    pitch: -pitch * scale * 0.65 - vertWave * 0.025 + airY * 1.0,
    roll: latWave * 0.028 - yaw * scale * 0.34,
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

export function weaponFireKick(pose, definition) {
  if (!definition || definition.melee || definition.category === 'Melee') {
    return { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
  }
  const profile = fireKickProfiles[definition.category] ?? fireKickProfiles.Rifle;
  const authoredScale = definition.name === 'Sheriff' ? 1.05 : heavyAuthoredKick.has(definition.name) ? 0.68 : 1;
  const age = pose.fireAge;
  let impulse = 0;
  if (Number.isFinite(age) && age >= 0 && age < 0.7) {
    const rise = smoothstep(age, 0, profile.attack);
    const decay = Math.exp(-Math.max(0, age - profile.attack) / profile.decay);
    impulse = rise * decay * authoredScale;
    if (impulse < 1e-4) impulse = 0;
  }
  const recoilPitch = Number.isFinite(pose.recoilPitch) ? clamp(pose.recoilPitch, 0, 0.35) : 0;
  const recoilYaw = Number.isFinite(pose.recoilYaw) ? clamp(pose.recoilYaw, -0.15, 0.15) : 0;
  return {
    x: -recoilYaw * 0.06,
    y: impulse * profile.y + recoilPitch * 0.018,
    z: impulse * profile.z + recoilPitch * profile.sustainZ,
    pitch: impulse * profile.pitch + recoilPitch * profile.sustainPitch,
    yaw: recoilYaw * 0.48,
    roll: impulse * profile.roll - recoilYaw * 0.45,
  };
}
