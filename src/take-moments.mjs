// What happened in a take that is worth a clip: every kill with what made it good, the runs of kills, and the stretches of movement.
// Found from the recording alone, once per take; times are take seconds.
import { takeKills } from './kill-feed.mjs';
import { alliedBotCount } from './match.mjs';
import { SOURCE_UNITS_PER_METER } from './movement.mjs';

/** Kills closer together than this belong to one run. */
export const RUN_GAP_SECONDS = 6;
/** A turn this fast just before the shot is a flick, in degrees a second. */
export const FLICK_SPEED = 600;
const RUN_NAMES = { 2: 'Double kill', 3: 'Triple kill', 4: 'Quad kill', 5: 'Ace' };
const LONG_SHOT = 30;

const turn = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
/** The fastest the player turned in the quarter second before `tick`, over steps of 25 ms: degrees a second. */
export function flickSpeed(replay, tick) {
  const { frames, tickRate } = replay;
  const step = Math.max(1, Math.round(0.025 * tickRate));
  const first = Math.max(step, tick - Math.round(0.25 * tickRate));
  let best = 0;
  for (let i = first; i <= Math.min(tick, frames.length - 1); i++) {
    const a = frames[i - step], b = frames[i];
    let cut = false;
    for (let j = i - step + 1; j <= i; j++) cut ||= Boolean(frames[j].teleport);
    if (cut) continue;
    const yaw = turn(b.yaw - a.yaw) * Math.cos((a.pitch + b.pitch) / 2);
    best = Math.max(best, Math.hypot(yaw, b.pitch - a.pitch) / (step / tickRate));
  }
  return best * 180 / Math.PI;
}

/**
 * How many enemies stood against the player alone just before `tick`: 0 while a teammate lived, and when there was never a team (practice
 * targets, a round without teammates).
 */
function aloneAgainst(replay, tick) {
  const frame = replay.frames[Math.max(0, tick - 1)];
  const allies = alliedBotCount(frame ?? {});
  if (!allies || frame.bots.slice(0, allies).some(row => row[5] > 0)) return 0;
  return frame.bots.slice(allies).filter(row => row[5] > 0).length;
}
const rowsByTake = new WeakMap();
/**
 * { kills, runs }. A kill is takeKills' row with { distance (metres), flick (degrees a second), noscope, together, clutch, lastRound }:
 * `together` is how many fell on that tick, `clutch` how many the player stood alone against and `lastRound` that it emptied the magazine. A run is { start, end, name, kills, headshots, title }: two kills or more, each within RUN_GAP_SECONDS
 * of the last. `scopeOnly(weapon)` says which guns are meant to be scoped.
 */
export function takeMoments(replay, { scopeOnly = () => false } = {}) {
  let found = rowsByTake.get(replay);
  if (found) return found;
  const base = takeKills(replay);
  const kills = base.map(kill => {
    const tick = Math.round(kill.t * replay.tickRate);
    const frame = replay.frames[tick];
    const bot = frame?.bots?.[kill.bot];
    return { ...kill, tick, distance: bot ? Math.hypot(bot[0] - frame.x, bot[1] - frame.y, bot[2] - frame.z) : null, flick: flickSpeed(replay, tick),
      noscope: Boolean(scopeOnly(kill.weapon)) && !kill.scoped, together: base.filter(other => other.t === kill.t).length,
      clutch: aloneAgainst(replay, tick), lastRound: frame?.lastRound === true };
  });
  const runs = [];
  for (const kill of kills) {
    const last = runs.at(-1);
    if (last && kill.t - last.end <= RUN_GAP_SECONDS) { last.kills.push(kill); last.end = kill.t; } else runs.push({ start: kill.t, end: kill.t, kills: [kill] });
  }
  found = { kills, runs: runs.filter(run => run.kills.length > 1).map(run => {
    const headshots = run.kills.filter(kill => kill.headshot).length;
    const name = RUN_NAMES[run.kills.length] ?? `${run.kills.length} kills`;
    return { ...run, name, headshots, title: headshots === run.kills.length && headshots > 2 ? `${name}, all headshots` : name };
  }) };
  rowsByTake.set(replay, found);
  return found;
}

/** What to say about a kill besides the weapon, best first. */
export function killTags(kill) {
  return [kill.clutch > 1 && `1v${kill.clutch}`, kill.lastRound && 'last bullet', kill.together > 1 && `${kill.together} collateral`, kill.noscope && 'no scope', kill.wallbang && 'wallbang', kill.inAir && 'in the air', kill.headshot && 'headshot',
    kill.flick >= FLICK_SPEED && 'flick', kill.distance >= LONG_SHOT && `${Math.round(kill.distance)} m`].filter(Boolean);
}
export const MOMENT_FILTERS = Object.freeze([
  ['all', 'All', () => true], ['headshot', 'Headshots', kill => kill.headshot], ['flick', 'Flicks', kill => kill.flick >= FLICK_SPEED],
  ['special', 'Trick shots', kill => kill.wallbang || kill.noscope || kill.inAir || kill.together > 1 || kill.lastRound],
  ['clutch', 'Clutch', kill => kill.clutch > 0],
]);
/** The stretch of take a clip of `kills` covers. */
export function clipSpan(kills, takeSeconds, { before = 2, after = 1.5 } = {}) {
  return [Math.max(0, Math.min(...kills.map(kill => kill.t)) - before), Math.min(takeSeconds, Math.max(...kills.map(kill => kill.t)) + after)];
}

/** Movement further apart than this is another run. A long fall between two jumps still belongs to one. */
export const MOVE_GAP_SECONDS = 2.5;
// What a run is named by, in the order it is said. A plain jump is only the way into one.
const TRICKS = [['bhop', 'bhop'], ['jumpbug', 'jumpbug'], ['edgebug', 'edgebug'], ['edgejump', 'edgejump']];
// The hardest thing in a run is what its slow motion is on.
const HARDEST = ['edgebug', 'jumpbug', 'edgejump', 'bhop'];
const movesByTake = new WeakMap();
/**
 * The stretches of movement: { start, end, events: [{ t, type }], counts, title, top (the most units a second), topAt, peak }. `peak` is
 * the moment to slow down on, the last of the hardest trick in it. A run has at least one trick; only the jump into it counts with it.
 */
export function takeMovement(replay) {
  if (!replay?.frames) return [];
  let found = movesByTake.get(replay);
  if (found) return found;
  const { frames, tickRate } = replay;
  const groups = [];
  for (const { type, tick } of [...replay.events ?? []].sort((a, b) => a.tick - b.tick)) {
    const event = { t: tick / tickRate, type }, last = groups.at(-1);
    if (last && event.t - last.at(-1).t <= MOVE_GAP_SECONDS) last.push(event); else groups.push([event]);
  }
  found = groups.flatMap(group => {
    const first = group.findIndex(event => event.type !== 'jump'), end = group.findLastIndex(event => event.type !== 'jump');
    if (first < 0) return [];
    const events = group.slice(Math.max(0, first - 1), end + 1);
    const counts = Object.fromEntries(TRICKS.map(([type]) => [type, events.filter(event => event.type === type).length]).filter(([, count]) => count));
    let top = 0, topAt = events[0].t;
    // The speed a last trick gives is there after it.
    for (let i = Math.round(events[0].t * tickRate); i <= Math.min(frames.length - 1, Math.round((events.at(-1).t + 1) * tickRate)); i++) {
      const speed = Math.hypot(frames[i].vx ?? 0, frames[i].vz ?? 0);
      if (speed > top) { top = speed; topAt = i / tickRate; }
    }
    const hardest = HARDEST.find(type => counts[type]);
    return [{ start: events[0].t, end: events.at(-1).t, events, counts, top: Math.round(top * SOURCE_UNITS_PER_METER), topAt,
      peak: events.findLast(event => event.type === hardest).t, title: TRICKS.filter(([type]) => counts[type]).map(([type, name]) => `${counts[type]} ${name}${counts[type] === 1 ? '' : 's'}`).join(', ') }];
  });
  movesByTake.set(replay, found);
  return found;
}
