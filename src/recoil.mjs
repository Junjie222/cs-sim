import { TICK } from './movement.mjs';
import { KESTREL_SLOT, OPERATOR_SLOT, WEAPONS } from './match.mjs';

const profiles = {
  // Vandal (slot 0): crisp tap, controllable vertical climb for first 6 bullets, gentle S-curve later.
  0: {
    climb: [0.009, 0.017, 0.021, 0.020, 0.017, 0.014, 0.010, 0.006, 0.004, 0.002],
    kick: 0.008, kickDecay: 26, hold: 0.125, reset: 0.375, side: 0.028,
  },
  // Sheriff (slot 1): crisp deagle kick that settles smoothly between taps.
  1: {
    climb: [0.008, 0.008, 0.008, 0.008, 0.008, 0.008],
    kick: 0.022, kickDecay: 22, hold: 0.045, reset: 0.30, side: 0,
  },
  // Phantom (slot 13): tighter, smoother rifle spray than Vandal.
  13: {
    climb: [0.007, 0.013, 0.016, 0.015, 0.012, 0.009, 0.006, 0.004, 0.002],
    kick: 0.006, kickDecay: 28, hold: 0.11, reset: 0.34, side: 0.020,
  },
  // Classic (slot 14): light, quick-recovering sidearm.
  14: {
    climb: [0.005, 0.005, 0.005, 0.004],
    kick: 0.010, kickDecay: 28, hold: 0.04, reset: 0.24, side: 0,
  },
  // Spectre (slot 15): tight controllable SMG spray.
  15: {
    climb: [0.005, 0.008, 0.010, 0.009, 0.007, 0.005, 0.003],
    kick: 0.006, kickDecay: 30, hold: 0.09, reset: 0.28, side: 0.014,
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
    return [[slot, { climb: [0.012], kick: 0.048, kickDecay: 16, hold: 0.06, reset: 0.40, side: 0 }]];
  }
  if (pistol) {
    return [[slot, {
      climb: definition.automatic ? [0.005, 0.007, 0.008, 0.006] : [0.006, 0.005],
      kick: definition.automatic ? 0.007 : 0.012,
      kickDecay: 26, hold: 0.045, reset: 0.26, side: definition.automatic ? 0.010 : 0,
    }]];
  }
  if (smg) {
    return [[slot, {
      climb: automaticSmgClimb, kick: 0.006, kickDecay: 28, hold: 0.09, reset: 0.28, side: 0.014,
    }]];
  }
  if (heavy) {
    return [[slot, {
      climb: [0.007, 0.010, 0.011, 0.008, 0.005], kick: 0.010, kickDecay: 24, hold: 0.11, reset: 0.38, side: 0.016,
    }]];
  }
  return [[slot, {
    climb: definition.automatic ? automaticRifleClimb : [0.008, 0.008, 0.006],
    kick: definition.automatic ? 0.008 : 0.016,
    kickDecay: 25, hold: definition.automatic ? 0.11 : 0.05,
    reset: definition.automatic ? 0.34 : 0.28,
    side: definition.automatic ? 0.018 : 0,
  }]];
}));

export function createRecoil(weapon = 0) {
  return { weapon, pitch: 0, yaw: 0, sinceShot: Infinity, shots: 0, climb: 0, kick: 0, yawTarget: 0, yawSeconds: 0 };
}

function recoveryRemaining(seconds, profile) {
  return Math.max(0, Math.min(1, (profile.reset - seconds) / (profile.reset - profile.hold)));
}

/**
 * Lets the player pull down / counter-steer with the mouse to cancel active spray recoil
 * instead of driving raw player.pitch into the ground and snapping down on release.
 */
export function compensateRecoil(state, player, pitchDelta, yawDelta = 0) {
  if (pitchDelta < 0 && state.climb > 0) {
    const absorbed = Math.min(state.climb, -pitchDelta);
    state.climb -= absorbed;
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
  state.pitch = state.climb + state.kick;
}

export function stepRecoil(state, weapon, fired, seconds = TICK) {
  if (state.weapon !== weapon) Object.assign(state, createRecoil(weapon));
  if (WEAPONS[weapon]?.category === 'Sniper' && WEAPONS[weapon].zoom) {
    // Prepared BoltSniper camera pop: 3 degrees scaled by the pitch curve's 1.25 peak.
    // Use the measured 25 ms rise and recover during the sandbox's bolt cycle.
    state.sinceShot = fired ? seconds : state.sinceShot + seconds;
    const age = state.sinceShot;
    const pop = age < 0.025 ? age / 0.025 : Math.max(0, 1 - (age - 0.025) / 0.425) ** 2;
    const peak = weapon === KESTREL_SLOT ? 4.4 : weapon === OPERATOR_SLOT ? 3.75 : 3.2;
    state.pitch = peak * Math.PI / 180 * pop;
    return;
  }
  const profile = profiles[weapon] ?? arsenalProfiles[weapon];
  if (!profile || (!fired && state.shots === 0)) return;

  if (state.shots > 0) {
    const previousRemaining = recoveryRemaining(state.sinceShot, profile);
    state.sinceShot += seconds;
    const remaining = recoveryRemaining(state.sinceShot, profile);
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

export function aimWithRecoil(pose, state) {
  const yaw = pose.yaw + state.yaw;
  return {
    ...pose,
    yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + state.pitch)),
  };
}
