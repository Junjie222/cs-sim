// Kills in a take, for the kill feed burned into rendered clips. A kill is the tick a bot's health
// reaches zero; the weapon is the one the player held then, and the bot's death zone tells headshots.

export const KILL_FEED_SECONDS = 5.5;
export const KILL_FEED_LIMIT = 5;
const FADE_SECONDS = 0.5;

// Counter-Strike's own bot names, for victims on the CS maps.
const CS_BOT_NAMES = Object.freeze(['Albert', 'Brett', 'Cecil', 'Elliot', 'Frank', 'Graham', 'Kurt', 'Neil', 'Ringo', 'Vern']);
export const csBotName = index => `BOT ${CS_BOT_NAMES[((index % CS_BOT_NAMES.length) + CS_BOT_NAMES.length) % CS_BOT_NAMES.length]}`;

const killsByTake = new WeakMap();

/** [{ t, bot, weapon, headshot, practice }] in take order. Bots already down when the take starts are not kills. */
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
    for (const [bot, row] of bots.entries()) {
      const hp = row[5];
      if (index > 0 && hp === 0 && health[bot] > 0) {
        kills.push({ t: index / replay.tickRate, bot, weapon, headshot: frame.botDeathZones?.[bot] === 'head',
          practice: Boolean(frame.practiceBots) });
      }
    }
    health = bots.map(row => row[5]);
  }
  killsByTake.set(replay, kills);
  return kills;
}

/**
 * The feed at take time `t`: kills from the last KILL_FEED_SECONDS, newest last, with an `alpha` that
 * fades each entry out over its final half second.
 */
export function killFeedAt(kills, t, { seconds = KILL_FEED_SECONDS, limit = KILL_FEED_LIMIT } = {}) {
  const shown = [];
  for (const kill of kills) {
    const age = t - kill.t;
    if (age < 0) break;
    if (age >= seconds) continue;
    shown.push({ ...kill, alpha: Math.min(1, (seconds - age) / FADE_SECONDS) });
  }
  return shown.slice(-limit);
}
