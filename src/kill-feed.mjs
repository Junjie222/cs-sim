// Kills in a take, for the kill feed burned into rendered clips. A kill is the tick a bot's health
// reaches zero; the weapon is the one the player held then, and the bot's death zone tells headshots.

import { alliedBotCount } from './match.mjs';
import { NOTICE_LIMIT, noticeOpacity, noticeTotalSeconds } from './kill-notice.mjs';

/** How many ticks before a kill a scope still counts as scoped: a shot unscopes the rifle on the tick it lands. */
const SCOPE_LOOKBACK = 4;

const killsByTake = new WeakMap();

/**
 * In and out marks around every kill in `kills`: `before` seconds ahead of the first, `after` past
 * the last, inside [0, duration]. Null without kills.
 */
export function killWindow(kills, duration, { before = 2, after = 1.2 } = {}) {
  if (!kills?.length || !(duration > 0)) return null;
  const first = Math.min(...kills.map(kill => kill.t));
  const last = Math.max(...kills.map(kill => kill.t));
  return { start: Math.max(0, first - before), end: Math.min(duration, last + after) };
}

/**
 * The take's kills as clips, `before` seconds ahead of a kill to `after` past it: kills whose clips would overlap
 * share one (a double or triple kill). Each is `{ start, end, kills }`, in time order.
 */
export function killClips(kills, duration, { before = 2, after = 1.2 } = {}) {
  if (!kills?.length || !(duration > 0)) return [];
  const clips = [];
  for (const kill of [...kills].sort((a, b) => a.t - b.t)) {
    const last = clips.at(-1);
    if (last && kill.t - before <= last.end) {
      last.end = Math.min(duration, Math.max(last.end, kill.t + after));
      last.kills.push(kill);
    } else clips.push({ start: Math.max(0, kill.t - before), end: Math.min(duration, kill.t + after), kills: [kill] });
  }
  return clips;
}

/**
 * [{ t, bot, weapon, headshot, wallbang, practice, scoped, inAir }] in take order: `wallbang` is whether the bullet went
 * through a wall first, `scoped` is whether the player had the scope up
 * just before the kill, `inAir` whether they were off the ground. Bots already down when the take starts are not kills.
 */
/** The tick of the highlight or kill before (-1) or after (1) `tick`, or undefined. Plain jumps are not highlights. */
export function neighbourHighlight(replay, tick, direction) {
  const ticks = [...(replay.events ?? []).filter(event => event.type !== 'jump').map(event => event.tick),
    ...takeKills(replay).map(kill => Math.round(kill.t * replay.tickRate))].sort((a, b) => a - b);
  return direction > 0 ? ticks.find(t => t > tick) : ticks.findLast(t => t < tick);
}

export function takeKills(replay) {
  if (!replay?.frames) return [];
  let kills = killsByTake.get(replay);
  if (kills) return kills;
  kills = [];
  let health = [];
  let weapon;
  for (const [index, frame] of replay.frames.entries()) {
    if (Number.isInteger(frame.weapon)) weapon = frame.weapon;
    const bots = frame.bots ?? [];
    // In a round with teammates their deaths are nobody's kill of yours, nor is an enemy one of them shot.
    const allies = alliedBotCount(frame);
    for (const [bot, row] of bots.entries()) {
      const hp = row[5];
      // A target taken away during the recording moves the later ones up a row: nobody died then.
      if (index > 0 && health.length === bots.length && hp === 0 && health[bot] > 0 && bot >= allies && (frame.shot || !bots.slice(0, allies).some(ally => ally[6]))) {
        kills.push({ t: index / replay.tickRate, bot, weapon, headshot: frame.botDeathZones?.[bot] === 'head',
          wallbang: frame.botDeathWall?.[bot] === true,
          practice: Boolean(frame.practiceBots),
          scoped: replay.frames.slice(Math.max(0, index - SCOPE_LOOKBACK), index + 1).some(near => near.scoped === true),
          inAir: frame.grounded === false });
      }
    }
    health = bots.map(row => row[5]);
  }
  killsByTake.set(replay, kills);
  return kills;
}

/**
 * The feed at take time `t`: the player's kills still on screen, newest last, each with the `alpha` Counter-Strike gives
 * a death notice (a quick fade in, 7.5 s for the player's own kills, then a one second fade out).
 */
export function killFeedAt(kills, t, { limit = NOTICE_LIMIT } = {}) {
  const shown = [];
  for (const kill of kills) {
    const age = t - kill.t;
    if (age < 0) break;
    if (age >= noticeTotalSeconds(true)) continue;
    shown.push({ ...kill, alpha: noticeOpacity(age, true) });
  }
  return shown.slice(-limit);
}
