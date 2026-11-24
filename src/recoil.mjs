import { TICK } from './movement.mjs';
import { KESTREL_SLOT, OPERATOR_SLOT, WEAPONS } from './match.mjs';

const profiles = {
  // Vandal (slot 0): punchy tap, strong vertical climb and lateral S-curve away from crosshair.
  0: {
    climb: [0.018, 0.023, 0.024, 0.022, 0.018, 0.014, 0.010, 0.006, 0.004, 0.002],
    kick: 0.024, kickDecay: 14, hold: 0.125, side: 0.044,
  },
  // Sheriff (slot 1): heavy, unmistakable Valorant revolver kick that settles cleanly between taps.
  1: {
    climb: [0.015, 0.015, 0.015, 0.015, 0.015, 0.015],
    kick: 0.068, kickDecay: 11, hold: 0.065, side: 0,
  },
  // Phantom (slot 13): tighter, smoother rifle spray than Vandal with crisp per-shot punch.
  13: {
    climb: [0.013, 0.018, 0.020, 0.018, 0.014, 0.010, 0.007, 0.004, 0.002],
    kick: 0.018, kickDecay: 15, hold: 0.11, side: 0.032,
  },
  // Classic (slot 14): crisp sidearm snap that recovers quickly between taps.
  14: {
    climb: [0.008, 0.008, 0.007, 0.006],
    kick: 0.026, kickDecay: 16, hold: 0.05, side: 0,
  },
  // Spectre (slot 15): controllable SMG spray that visibly punches and climbs off-center.
  15: {
    climb: [0.010, 0.014, 0.015, 0.013, 0.010, 0.007, 0.004],
    kick: 0.016, kickDecay: 16, hold: 0.09, side: 0.026,
  },
};
const yawStartShot = 3;
const protectedShots = 6;
const yawSwitchSeconds = 0.6;
const automaticRifleClimb = [0.008, 0.013, 0.016, 0.013, 0.009, 0.005];
const automaticSmgClimb = [0.005, 0.008, 0.009, 0.007, 0.005, 0.003];
const arsenalProfiles = Object.fromEntries(WEAPONS.flatMap((definition, slot) => {
  if (profiles[slot] || definition.melee || (definition.category === 'Sniper' && definition.zoom)) return [];
  const scatter = Boolean(definition.pellets);
  const heavy = definition.category === 'Heavy';
  const smg = definition.category === 'SMG';
  const pistol = definition.category === 'Pistol';
  if (scatter) {
    return [[slot, { climb: [0.018], kick: 0.075, kickDecay: 10, hold: 0.075, side: 0 }]];
  }
  if (pistol) {
    return [[slot, {
      climb: definition.automatic ? [0.009, 0.012, 0.013, 0.010] : [0.010, 0.009],
      kick: definition.automatic ? 0.015 : 0.032,
      kickDecay: 15, hold: 0.055, side: definition.automatic ? 0.018 : 0,
    }]];
  }
  if (smg) {
    return [[slot, {
      climb: automaticSmgClimb, kick: 0.015, kickDecay: 16, hold: 0.09, side: 0.024,
    }]];
  }
  if (heavy) {
    return [[slot, {
      climb: [0.011, 0.015, 0.016, 0.012, 0.008], kick: 0.022, kickDecay: 14, hold: 0.11, side: 0.026,
    }]];
  }
  return [[slot, {
    climb: definition.automatic ? automaticRifleClimb : [0.014, 0.014, 0.010],
    kick: definition.automatic ? 0.020 : 0.038,
    kickDecay: 14, hold: definition.automatic ? 0.11 : 0.06,
    side: definition.automatic ? 0.030 : 0,
  }]];
}));

export function createRecoil(weapon = 0) {
  return { weapon, pitch: 0, yaw: 0, sinceShot: Infinity, shots: 0, climb: 0, kick: 0, yawTarget: 0, yawSeconds: 0 };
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

export function stepRecoil(state, weapon, fired, seconds = TICK) {
  if (state.weapon !== weapon) Object.assign(state, createRecoil(weapon));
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

const CAMERA_RECOIL_PITCH_SCALE = 0.62;
const CAMERA_RECOIL_YAW_SCALE = 0.42;
const SEMI_CAMERA_RECOIL_PITCH_SCALE = 0.80;
const SEMI_CAMERA_RECOIL_YAW_SCALE = 0.50;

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
  return state.pitch * cameraRecoilScale(state.weapon).pitch;
}

export function cameraWithRecoil(pose, state) {
  const scale = cameraRecoilScale(state.weapon);
  const yaw = pose.yaw + state.yaw * scale.yaw;
  return {
    ...pose,
    yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + state.pitch * scale.pitch)),
  };
}

export function aimWithRecoil(pose, state) {
  const yaw = pose.yaw + state.yaw;
  return {
    ...pose,
    yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + state.pitch)),
  };
}
