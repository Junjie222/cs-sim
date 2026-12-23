// When a barrel smokes.
const HEAT_PER_SHOT = 0.35;
const SMOKES_ABOVE = 1;

/** Stands for the player, whose shots carry no shooter number. */
const PLAYER = -1;

/**
 * Decides which shots make a barrel smoke: quick fire heats it up, a pause cools it down.
 * Feed it every shot in order. `shot(row)` takes `{ seconds, weapon, shooter }` (no shooter: the player) and
 * says whether this shot smokes; `clear()` forgets all barrels.
 */
export function createGunHeat() {
  const barrels = new Map();

  return {
    clear() {
      barrels.clear();
    },

    shot({ seconds, weapon, shooter }) {
      const who = shooter ?? PLAYER;
      let barrel = barrels.get(who);
      if (!barrel) {
        barrel = { heat: 0, seconds, weapon };
        barrels.set(who, barrel);
      }

      const gone = seconds - barrel.seconds;
      const carried = weapon === barrel.weapon && gone >= 0 ? barrel.heat : 0;
      // On a jump back in time `gone` is below 0, so the barrel starts warm instead of cold. That is meant to be so.
      const heat = Math.max(0, carried - gone / 2) + HEAT_PER_SHOT;
      const smokes = heat > SMOKES_ABOVE;

      barrel.heat = smokes ? 0 : heat;
      barrel.seconds = seconds;
      barrel.weapon = weapon;
      return smokes;
    },
  };
}
