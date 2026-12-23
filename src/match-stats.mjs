// Kills, deaths, assists, headshots and damage per player for the scoreboard. Match code calls recordDamage where health is
// taken away; the numbers last for the whole match and nothing is computed while the scoreboard is closed.

/** The player's key. Bots use their match id. */
export const PLAYER = 'player';
/** Damage a teammate must have done to a victim to be credited with an assist, as in Counter-Strike: more than 40. */
export const ASSIST_DAMAGE = 41;

export function createMatchStats() {
  // `hurt`: victim -> (attacker -> damage) for the life the victim is living now, to find assists.
  return { actors: new Map(), hurt: new Map() };
}

const emptyRow = () => ({ kills: 0, deaths: 0, assists: 0, headshots: 0, damage: 0 });

/** One player's numbers; players who have done nothing yet are all zeros. */
export const statsFor = (stats, id) => stats?.actors.get(id) ?? emptyRow();

function rowOf(stats, id) {
  let row = stats.actors.get(id);
  if (!row) stats.actors.set(id, row = emptyRow());
  return row;
}

/**
 * Damage one actor did to an enemy. `health` is what the victim had before the hit: like the game's own numbers, damage past
 * it does not count. `teammates(id)` says whether an actor is on the attacker's team (for assists).
 */
export function recordDamage(stats, { attacker, victim, damage, health, headshot = false, killed = false, teammates = () => true }) {
  if (!stats || attacker === victim) return;
  const dealt = Math.max(0, Math.min(damage, health));
  const row = rowOf(stats, attacker);
  row.damage += dealt;
  let hurt = stats.hurt.get(victim);
  if (!hurt) stats.hurt.set(victim, hurt = new Map());
  hurt.set(attacker, (hurt.get(attacker) ?? 0) + dealt);
  if (!killed) return;
  row.kills += 1;
  if (headshot) row.headshots += 1;
  rowOf(stats, victim).deaths += 1;
  for (const [id, total] of hurt) {
    if (id !== attacker && total >= ASSIST_DAMAGE && teammates(id)) rowOf(stats, id).assists += 1;
  }
  stats.hurt.delete(victim);
}

/** A new round: everyone is healed, so damage from the last one earns no assists. The totals stay. */
export function clearLives(stats) {
  stats?.hurt.clear();
}

export const headshotShare = row => row.kills ? Math.round(100 * row.headshots / row.kills) : 0;
export const damagePerRound = (row, rounds) => rounds > 0 ? Math.round(row.damage / rounds) : 0;
