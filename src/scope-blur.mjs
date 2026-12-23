// The CS scope's crosshair blur. Like CS:GO's HUD scope, the lines spread over the screen as far as the weapon's random
// error reaches at the current zoom: a small blur when moving at the first zoom level, a wide smear in the air or at
// the second. The blur jumps up at once and snaps back briskly so counter-strafes and landings feel immediate.

export const SCOPE_BLUR_MAX = 0.22;
const RECOVERY_SECONDS = 0.035;

// Half the blur band in screen heights for a spread in radians and the camera's vertical field of view in degrees.
export function scopeBlurHalfWidth(spread, verticalFovDegrees) {
  if (!(spread > 0) || !(verticalFovDegrees > 0)) return 0;
  const halfView = Math.tan(verticalFovDegrees * Math.PI / 360);
  return Math.min(SCOPE_BLUR_MAX, Math.tan(Math.min(spread, 1.2)) / halfView * 0.5);
}

export function createScopeBlur() {
  return { width: 0, time: null };
}

// Rises to a wider target at once, decays towards a narrower one. A jump in time (a cut, a seek, a new scope) snaps.
export function stepScopeBlur(state, target, time) {
  const dt = state.time === null || !Number.isFinite(time) ? Infinity : time - state.time;
  state.time = Number.isFinite(time) ? time : null;
  if (target >= state.width || dt < 0 || dt > 0.5) state.width = target;
  else if (dt > 0) state.width = target + (state.width - target) * Math.exp(-dt / RECOVERY_SECONDS);
  if (state.width < 1e-5) state.width = 0;
  return state.width;
}
