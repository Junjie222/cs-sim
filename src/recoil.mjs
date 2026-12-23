import { TICK } from './movement.mjs';
import { DEAGLE_SLOT, KESTREL_SLOT, OPERATOR_SLOT, WEAPONS } from './match.mjs';
import { createCs2Recoil, cs2AimOffset, cs2CameraOffset, hasCs2Recoil, stepCs2Recoil } from './cs2-recoil.mjs';

const profiles = {
  // Vandal (slot 0): authentic controllable VALORANT rifle recoil (~5.6° vertical climb, bullets rise well above crosshair).
  0: {
    climb: [0.012, 0.015, 0.016, 0.015, 0.013, 0.010, 0.007, 0.005, 0.003, 0.002],
    kick: 0.014, kickDecay: 16, hold: 0.12, side: 0.024,
  },
  // Sheriff (slot 1): crisp, unmistakable revolver punch (~2.2° camera kick) across all 6 cylinder rounds.
  1: {
    climb: [0.009, 0.009, 0.009, 0.009, 0.009, 0.009],
    kick: 0.044, kickDecay: 13, hold: 0.06, side: 0,
  },
  // Phantom (slot 13): tighter, smoother rifle spray than Vandal.
  13: {
    climb: [0.010, 0.013, 0.014, 0.013, 0.010, 0.007, 0.005, 0.003],
    kick: 0.011, kickDecay: 17, hold: 0.105, side: 0.018,
  },
  // Classic (slot 14): light sidearm snap that recovers quickly between taps.
  14: {
    climb: [0.006, 0.006, 0.005, 0.004],
    kick: 0.020, kickDecay: 17, hold: 0.05, side: 0,
  },
  // Desert Eagle: a heavy punch of about 3 degrees on the camera that settles slowly, so a second tap lands high.
  [DEAGLE_SLOT]: {
    climb: [0.030, 0.026, 0.020, 0.014],
    kick: 0.075, kickDecay: 9, hold: 0.16, side: 0,
  },
  // Spectre (slot 15): controllable SMG spray.
  15: {
    climb: [0.008, 0.011, 0.012, 0.010, 0.007, 0.005],
    kick: 0.010, kickDecay: 17, hold: 0.09, side: 0.016,
  },
};
const yawStartShot = 4;
const protectedShots = 6;
const yawSwitchSeconds = 0.72;
const automaticRifleClimb = [0.006, 0.010, 0.012, 0.010, 0.007, 0.004];
const automaticSmgClimb = [0.004, 0.006, 0.007, 0.006, 0.004, 0.002];
const arsenalProfiles = Object.fromEntries(WEAPONS.flatMap((definition, slot) => {
  if (profiles[slot] || definition.melee || (definition.category === 'Sniper' && definition.zoom)) return [];
  const scatter = Boolean(definition.pellets);
  const heavy = definition.category === 'Heavy';
  const smg = definition.category === 'SMG';
  const pistol = definition.category === 'Pistol';
  if (scatter) {
    return [[slot, { climb: [0.012], kick: 0.052, kickDecay: 12, hold: 0.07, side: 0 }]];
  }
  if (pistol) {
    return [[slot, {
      climb: definition.automatic ? [0.006, 0.009, 0.010, 0.008] : [0.007, 0.006],
      kick: definition.automatic ? 0.011 : 0.022,
      kickDecay: 16, hold: 0.055, side: definition.automatic ? 0.014 : 0,
    }]];
  }
  if (smg) {
    return [[slot, {
      climb: automaticSmgClimb, kick: 0.010, kickDecay: 17, hold: 0.09, side: 0.016,
    }]];
  }
  if (heavy) {
    return [[slot, {
      climb: [0.008, 0.011, 0.012, 0.009, 0.006], kick: 0.014, kickDecay: 15, hold: 0.105, side: 0.018,
    }]];
  }
  return [[slot, {
    climb: definition.automatic ? automaticRifleClimb : [0.010, 0.010, 0.007],
    kick: definition.automatic ? 0.013 : 0.026,
    kickDecay: 15, hold: definition.automatic ? 0.105 : 0.06,
    side: definition.automatic ? 0.020 : 0,
  }]];
}));

/** `csName`: the CS2 weapon held on a Counter-Strike map; it recoils by the rule in cs2-recoil.mjs. */
export function createRecoil(weapon = 0, csName = null) {
  return { weapon, pitch: 0, yaw: 0, sinceShot: Infinity, shots: 0, climb: 0, kick: 0, yawTarget: 0, yawSeconds: 0,
    ...(hasCs2Recoil(csName) && { cs2: createCs2Recoil(csName), cameraPitch: 0, cameraYaw: 0 }) };
}

function recoveryRemaining(seconds, hold, reset) {
  return Math.max(0, Math.min(1, (reset - seconds) / (reset - hold)));
}

/**
 * Lets the player pull down / counter-steer with the mouse to cancel active spray recoil
 * instead of driving raw player.pitch into the ground and snapping down on release.
 */
export function compensateRecoil(state, player, pitchDelta, yawDelta = 0) {
  if (pitchDelta < 0 && state.pitch > 0) {
    const absorbed = Math.min(state.pitch, -pitchDelta);
    const climb = Math.min(state.climb, absorbed);
    state.climb -= climb;
    state.kick = Math.max(0, state.kick - (absorbed - climb));
    state.pitch = state.climb + state.kick;
    player.pitch = Math.max(-1.53, Math.min(1.53, player.pitch + absorbed));
  }
  if (yawDelta !== 0 && state.yaw !== 0 && yawDelta * state.yaw < 0) {
    const absorbedYaw = Math.min(Math.abs(state.yaw), Math.abs(yawDelta));
    const sign = Math.sign(state.yaw);
    state.yaw -= sign * absorbedYaw;
    if (Math.sign(state.yawTarget) === sign) {
      state.yawTarget -= sign * Math.min(Math.abs(state.yawTarget), absorbedYaw);
    }
    player.yaw = Math.atan2(Math.sin(player.yaw + sign * absorbedYaw), Math.cos(player.yaw + sign * absorbedYaw));
  }
}

export function stepRecoil(state, weapon, fired, seconds = TICK, { csName = null, alt = false, reloading = false } = {}) {
  const csRecoil = hasCs2Recoil(csName) ? csName : null;
  if (state.weapon !== weapon || (state.cs2?.name ?? null) !== csRecoil) {
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, createRecoil(weapon, csRecoil));
  }
  if (state.cs2) {
    if (reloading) state.cs2.index = 0;   // After a reload the next spray starts from shot 1.
    stepCs2Recoil(state.cs2, fired, seconds, alt);
    const aim = cs2AimOffset(state.cs2), camera = cs2CameraOffset(state.cs2);
    state.pitch = aim.pitch;
    state.yaw = aim.yaw;
    state.cameraPitch = camera.pitch;
    state.cameraYaw = camera.yaw;
    return;
  }
  const definition = WEAPONS[weapon];
  if (definition?.category === 'Sniper' && definition.zoom) {
    // Prepared BoltSniper camera pop: 3 degrees scaled by the pitch curve's 1.25 peak.
    // Use the measured 25 ms rise and recover during the sandbox's bolt cycle.
    if (fired) {
      state.sinceShot = 0;
      state.kick = 0;
    }
    const age = state.sinceShot;
    state.sinceShot += seconds;
    const rise = 0.025;
    const end = definition.recoilRecovery;
    if (age < rise) {
      const peakDegrees = weapon === KESTREL_SLOT ? 4.4 : weapon === OPERATOR_SLOT ? 3.75 : 3.2;
      state.kick += (Math.min(state.sinceShot, rise) - age) / rise * peakDegrees * Math.PI / 180;
    }
    if (state.sinceShot >= end) state.kick = 0;
    else if (state.sinceShot > rise) {
      state.kick *= ((end - state.sinceShot) / (end - Math.max(age, rise))) ** 2;
    }
    state.pitch = state.kick;
    return;
  }
  const profile = profiles[weapon] ?? arsenalProfiles[weapon];
  if (!profile || (!fired && state.shots === 0)) return;

  if (state.shots > 0) {
    // An automatic cannot begin its burst recovery while waiting for its next legal round.
    const hold = definition.automatic && !definition.pellets
      ? Math.max(profile.hold, Math.ceil(definition.interval / TICK) * TICK) : profile.hold;
    const previousRemaining = recoveryRemaining(state.sinceShot, hold, definition.recoilRecovery);
    state.sinceShot += seconds;
    const remaining = recoveryRemaining(state.sinceShot, hold, definition.recoilRecovery);
    if (remaining === 0) {
      Object.assign(state, createRecoil(weapon));
    } else {
      // Ease both accumulated aim axes back to center during a pause.
      const recovery = (remaining / previousRemaining) ** 2;
      state.climb *= recovery;
      state.yaw *= recovery;
      state.yawTarget *= recovery;
      state.kick *= Math.exp(-seconds * profile.kickDecay);
      if (state.shots >= yawStartShot) state.yawSeconds += seconds;
    }
  }
  if (fired) {
    // The momentary aim kick settles between rounds while burst climb accumulates.
    state.climb += profile.climb[state.shots] ?? 0;
    state.kick = profile.kick;
    state.shots += 1;
    state.sinceShot = 0;
    if (profile.side && state.shots >= yawStartShot) {
      const switched = state.shots > protectedShots && Math.floor(state.yawSeconds / yawSwitchSeconds) % 2 === 1;
      const strength = Math.min(1, (state.shots - yawStartShot + 1) / protectedShots);
      state.yawTarget = profile.side * strength * (switched ? -1 : 1);
    }
  }
  state.pitch = state.climb + state.kick;
  state.yaw += (state.yawTarget - state.yaw) * (1 - Math.exp(-seconds * 16));
}

const CAMERA_RECOIL_PITCH_SCALE = 0.42;
const CAMERA_RECOIL_YAW_SCALE = 0.30;
const SEMI_CAMERA_RECOIL_PITCH_SCALE = 0.72;
const SEMI_CAMERA_RECOIL_YAW_SCALE = 0.45;

export function cameraRecoilScale(weapon = 0) {
  const definition = WEAPONS[weapon];
  if (definition?.category === 'Sniper' && definition.zoom) {
    return { pitch: 1, yaw: 1 };
  }
  if (definition && !definition.automatic && !definition.melee) {
    return { pitch: SEMI_CAMERA_RECOIL_PITCH_SCALE, yaw: SEMI_CAMERA_RECOIL_YAW_SCALE };
  }
  return { pitch: CAMERA_RECOIL_PITCH_SCALE, yaw: CAMERA_RECOIL_YAW_SCALE };
}

export function cameraRecoilPitch(state) {
  if (state.cs2) return state.cameraPitch;
  return state.pitch * cameraRecoilScale(state.weapon).pitch;
}

export function cameraWithRecoil(pose, state) {
  const scale = cameraRecoilScale(state.weapon);
  const yaw = pose.yaw + (state.cs2 ? state.cameraYaw : state.yaw * scale.yaw);
  return {
    ...pose,
    yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + cameraRecoilPitch(state))),
  };
}

/**
 * Where a shot goes before the gun's own error. In a game's rules that is above the crosshair during a spray, because the view
 * follows only part of the recoil; an `exact` shot goes through the crosshair, wherever recoil has moved the view.
 */
export const shotWithRecoil = (pose, state, exact) => exact ? cameraWithRecoil(pose, state) : aimWithRecoil(pose, state);

export function aimWithRecoil(pose, state) {
  const yaw = pose.yaw + state.yaw;
  return {
    ...pose,
    yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + state.pitch)),
  };
}
