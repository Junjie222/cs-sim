// A take's ragdoll physics (editor World page): multipliers over the corpse solver of ragdoll.mjs. `force` scales the
// shot's impulse (and the throw limits with it), `gravity` the fall, `friction` the floor grip, `speed` how fast the fall
// plays (slow motion below 1). 1 everywhere is the stock CS2-like corpse, stored as `undefined`.

export const RAGDOLL_TUNING_LIMITS = Object.freeze({
  force: Object.freeze([0, 4]),
  gravity: Object.freeze([0.25, 3]),
  friction: Object.freeze([0, 4]),
  speed: Object.freeze([0.1, 1.5]),
});
export const RAGDOLL_TUNING_DEFAULT = Object.freeze({ force: 1, gravity: 1, friction: 1, speed: 1 });
export const RAGDOLL_TUNING_PRESETS = Object.freeze({
  stock: RAGDOLL_TUNING_DEFAULT,
  heavy: Object.freeze({ force: 0.45, gravity: 1.6, friction: 2, speed: 1 }),
  flying: Object.freeze({ force: 3.2, gravity: 0.8, friction: 0.6, speed: 1 }),
  moon: Object.freeze({ force: 1.6, gravity: 0.3, friction: 0.5, speed: 1 }),
  slowmo: Object.freeze({ force: 1.4, gravity: 1, friction: 1, speed: 0.3 }),
});

const round = value => Math.round(value * 100) / 100;

/** A clamped { force, gravity, friction, speed }, or undefined for the stock corpse (or no usable input). */
export function normalizeRagdollTuning(value) {
  if (!value || typeof value !== 'object') return undefined;
  const out = {};
  let stock = true;
  for (const [key, [low, high]] of Object.entries(RAGDOLL_TUNING_LIMITS)) {
    const raw = Number(value[key]);
    out[key] = Number.isFinite(raw) ? round(Math.min(high, Math.max(low, raw))) : RAGDOLL_TUNING_DEFAULT[key];
    stock &&= out[key] === RAGDOLL_TUNING_DEFAULT[key];
  }
  return stock ? undefined : out;
}

/** The multipliers the solver uses (always complete). */
export function ragdollTuning(value) {
  return normalizeRagdollTuning(value) ?? RAGDOLL_TUNING_DEFAULT;
}

/** A short key of the solver-side multipliers (speed only changes playback): equal keys give identical simulations. */
export function ragdollTuningKey(value) {
  const tune = ragdollTuning(value);
  return tune.force === 1 && tune.gravity === 1 && tune.friction === 1 ? '' : `${tune.force},${tune.gravity},${tune.friction}`;
}
