import { TICK } from './movement.mjs';
import { KESTREL_SLOT, OPERATOR_SLOT } from './match.mjs';

const profiles = [
  // Vandal and Sheriff use separate camera offsets in radians. The authored clips animate their rigs.
  { climb: [0.010, 0.019, 0.024, 0.022, 0.019, 0.016, 0.011, 0.007, 0.005, 0.003],
    kick: 0.012, kickDecay: 22, hold: 0.125, reset: 0.375, side: 0.032 },
  { climb: [0.011, 0.011, 0.011, 0.011, 0.011, 0.011],
    kick: 0.026, kickDecay: 19, hold: 0.045, reset: 0.30, side: 0 },
];
const yawStartShot = 3;
const protectedShots = 6;
const yawSwitchSeconds = 0.6;

export function createRecoil(weapon = 0) {
  return { weapon, pitch: 0, yaw: 0, sinceShot: Infinity, shots: 0, climb: 0, kick: 0, yawTarget: 0, yawSeconds: 0 };
}

function recoveryRemaining(seconds, profile) {
  return Math.max(0, Math.min(1, (profile.reset - seconds) / (profile.reset - profile.hold)));
}

export function stepRecoil(state, weapon, fired, seconds = TICK) {
  if (state.weapon !== weapon) Object.assign(state, createRecoil(weapon));
  if (weapon === OPERATOR_SLOT || weapon === KESTREL_SLOT) {
    // Prepared BoltSniper camera pop: 3 degrees scaled by the pitch curve's 1.25 peak.
    // Use the measured 25 ms rise and recover during the sandbox's bolt cycle.
    state.sinceShot = fired ? seconds : state.sinceShot + seconds;
    const age = state.sinceShot;
    const pop = age < 0.025 ? age / 0.025 : Math.max(0, 1 - (age - 0.025) / 0.425) ** 2;
    state.pitch = (weapon === KESTREL_SLOT ? 4.4 : 3.75) * Math.PI / 180 * pop;
    return;
  }
  const profile = profiles[weapon];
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
  state.yaw += (state.yawTarget - state.yaw) * (1 - Math.exp(-seconds * 18));
}

export function aimWithRecoil(pose, state) {
  const yaw = pose.yaw + state.yaw;
  return {
    ...pose,
    yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + state.pitch)),
  };
}
