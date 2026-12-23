// What the look's effects take from the recording: when and where the kills are, whose shots were near, and how strong a
// flash, a wave or a jolt is at a moment. Everything here is worked out from the take and the clock alone, so a scrubbed preview and
// every render show the same thing.
//
// A flash is something the film does to the picture, so it runs on film time: a freeze on the kill does not hold a white screen. A wave
// and a jolt happen in the world and run on take time: slow motion slows them and a freeze holds them.
import { takeKills } from './kill-feed.mjs';

const madeFor = new WeakMap();

/**
 * The cues of a take: { replay, kills: [{ t, films, x, y, z, headshot }] }. `clock` is the film's (film-clock.mjs) and says when in the
 * film each kill shows, which can be more than once. `actors` is the film's list and `placeOf(bot, seconds)` where a stand-in of it is
 * (actor-host.mjs), undefined for somebody who is as recorded: a kill is where the body falls, also when it was moved.
 */
export function takeCuesOf(replay, clock, actors, placeOf) {
  if (!replay?.frames) return null;
  const known = madeFor.get(replay);
  if (known?.clock === clock && known.actors === actors) return known.cues;
  const kills = takeKills(replay).map(kill => {
    const moved = actors ? placeOf?.(kill.bot, kill.t) : null;
    const row = moved ? [moved.x, moved.y, moved.z] : replay.frames[Math.round(kill.t * replay.tickRate)]?.bots?.[kill.bot] ?? [0, 0, 0];
    return { t: kill.t, films: clock.occurrences(kill.t).map(({ f }) => f), x: row[0], y: row[1] + 1.1, z: row[2], bot: kill.bot, headshot: Boolean(kill.headshot) };
  });
  const cues = { replay, kills };
  madeFor.set(replay, { clock, actors, cues });
  return cues;
}

/** The kills an effect is for: 'all', 'headshots' or the 'last' one of the take. */
export function cuedKills(kills, which = 'all') {
  if (!kills?.length) return [];
  if (which === 'headshots') return kills.filter(kill => kill.headshot);
  return which === 'last' ? kills.slice(-1) : kills;
}

/** Film seconds since the last kill shown, or Infinity. */
export function sinceKill(kills, which, film) {
  let since = Infinity;
  if (!kills) return since;
  for (let index = 0; index < kills.length; index++) {
    const kill = kills[index];
    if ((which === 'headshots' && !kill.headshot) || (which === 'last' && index < kills.length - 1)) continue;
    for (const at of kill.films) if (film >= at && film - at < since) since = film - at;
  }
  return since;
}

/** How strong a flash is `age` seconds after its kill: up in a frame or two, then away. */
export function flashAt(age, seconds) {
  if (!(age >= 0) || age >= seconds) return 0;
  const rise = Math.min(0.03, seconds * 0.2);
  if (age < rise) return age / rise * 0.5 + 0.5;
  const left = 1 - (age - rise) / (seconds - rise);
  return left * left;
}

const PUNCH_SECONDS = 0.5;
const PUNCH_RISE = 0.07;
const PUNCH_LENS = 0.35;   // the share of the picture's width a full punch takes off
/** What a kill `age` film seconds ago makes of the lens: what the picture's width is multiplied by. In at once, out softly. */
export function killZoomAt(age, amount) {
  if (!(amount > 0) || !(age >= 0) || age >= PUNCH_SECONDS) return 1;
  const u = age < PUNCH_RISE ? age / PUNCH_RISE : 1 - (age - PUNCH_RISE) / (PUNCH_SECONDS - PUNCH_RISE);
  return 1 - PUNCH_LENS * Math.min(1, amount) * u * u * (3 - 2 * u);
}
/** How a kill at film second `at` shakes the camera `age` seconds later: { yaw, pitch, roll } in radians, or null. Every kill shakes its own way. */
export function killShakeAt(at, age, amount) {
  if (!(amount > 0) || !(age >= 0) || age >= PUNCH_SECONDS) return null;
  const left = 1 - age / PUNCH_SECONDS, size = Math.min(1, amount) * 0.045 * left * left, seed = Math.round(at * 1000);
  const beat = (salt, rate) => swing(seed, salt) * Math.cos(age * rate) + 0.5 * swing(seed, salt + 3) * Math.sin(age * rate * 1.7);
  return { yaw: size * 0.6 * beat(1, 44), pitch: size * (0.5 * Math.cos(age * 52) + 0.5 * beat(2, 38)), roll: size * 0.8 * beat(3, 33) };
}

export const WAVE_LIMIT = 4;
/**
 * The waves still going at `take` seconds, newest first, into `out`: { x, y, z, radius, left } with `left` the share of its strength a
 * wave has. A wave spreads at `speed` metres a second and dies away over the last third of `seconds`.
 */
export function wavesAt(kills, look, take, out = []) {
  out.length = 0;
  if (!(look.killWave > 0) || !kills) return out;
  for (let index = kills.length - 1; index >= 0 && out.length < WAVE_LIMIT; index--) {
    const kill = kills[index], age = take - kill.t;
    if ((look.killCue === 'headshots' && !kill.headshot) || (look.killCue === 'last' && index < kills.length - 1)) continue;
    if (age < 0 || age >= look.waveTime) continue;
    const late = Math.max(0, (age / look.waveTime - 0.66) / 0.34);
    out.push({ x: kill.x, y: kill.y, z: kill.z, radius: age * look.waveSpeed, left: 1 - late * late * (3 - 2 * late) });
  }
  return out;
}

const JOLT_REACH = 22;     // metres a shot is felt from
const JOLT_SECONDS = 0.34;
const swing = (seed, salt) => { const value = Math.sin(seed * 91.17 + salt * 47.31) * 43758.5453; return (value - Math.floor(value)) * 2 - 1; };
/**
 * What the shots around a camera do to it at `take` seconds: { yaw, pitch, roll } in radians, or null. A shot kicks at once and swings
 * out within a third of a second; one 22 metres away is not felt. `own` leaves out the player's shots (his own view has their recoil).
 */
export function joltAt(rows, camera, take, amount, { own = true } = {}) {
  if (!(amount > 0) || !rows?.length) return null;
  let low = 0, high = rows.length;
  while (low < high) { const mid = (low + high) >> 1; if (rows[mid].seconds <= take) low = mid + 1; else high = mid; }
  let yaw = 0, pitch = 0, roll = 0;
  for (let index = low - 1; index >= 0; index--) {
    const row = rows[index], age = take - row.seconds;
    if (age >= JOLT_SECONDS) break;
    if (!own && row.shooter === undefined) continue;
    const near = 1 - Math.hypot(row.start[0] - camera.x, row.start[1] - camera.y, row.start[2] - camera.z) / JOLT_REACH;
    if (!(near > 0)) continue;
    const left = 1 - age / JOLT_SECONDS;
    const size = amount * 0.02 * near * near * left * left * Math.cos(age * 46);
    const seed = Math.round(row.seconds * 1000) + (row.shooter ?? -1) * 7;
    yaw += size * swing(seed, 1) * 0.7;
    pitch += size * (0.6 + 0.4 * swing(seed, 2));
    roll += size * swing(seed, 3);
  }
  return yaw || pitch || roll ? { yaw, pitch, roll } : null;
}
