// Corpses of the CS2 team rigs. A killed player becomes a physics ragdoll (ragdoll.mjs / actor-ragdoll.mjs), like in
// CS2: it starts from the pose of the animation he was in and falls under gravity, pushed by the shot. The authored
// `death_*` clips are only the marker that a rig is a CS2 team rig (they are not played), so rigs without them keep the
// old procedural collapse.
import { REST_SECONDS } from './ragdoll.mjs';

/** Seconds after which a death counts as long settled (replay takes that open on an already dead bot). */
export const LONG_DEAD_SECONDS = 30;
/** A corpse is kept a little after it came to rest so the settle is seen (practice targets respawn after this). */
export const CORPSE_HOLD_SECONDS = 0.5;

/** Clip names a rig needs to count as a CS2 team rig with ragdoll corpses. */
export const DEATH_CLIP_NAMES = Object.freeze(['death_chest_a', 'death_chest_b', 'death_gut_a', 'death_rknee_a', 'death_rknee_b', 'death_rshoulder']);

/** Seconds a corpse should stay up so the whole fall is seen coming to rest (practice targets respawn after this). */
export function corpseSeconds() {
  return REST_SECONDS + CORPSE_HOLD_SECONDS;
}
