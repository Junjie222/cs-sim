// The actors of a film: people put in the scene besides the ones the take recorded, and changes to those. Three parts of the film, all
// undefined until used, and all on take time like everything in the take:
//
//   actors      [{ id, name, of, team, weapon, finish, hidden, away, crouch, spot, move, aim, blocks }]
//               `of`     'player' or a bot's number: it stands in for that recorded person, who is not drawn himself. Without blocks he
//                        does what he did in the take
//               `spot`   { x, y, z, yaw }: where he stands while nothing else says so
//               `move`   { x, y, z, turn }: everything he does, turned by `turn` around the map's origin and then shifted. It is how he
//                        is moved and turned as a whole (moveActor)
//               `aim`    { x, y, z } or { who }: he looks there, whichever way his feet go
//               `away`   true: he is only there while one of his blocks plays
//               `blocks` what he does when, never overlapping: { t, len, in, speed, reverse, hold, and one source }
//                        `t` its start in the take, `in` and `len` the stretch of the source, in seconds of the source; a `hold` stands
//                        still at `in` for `len` seconds. The source is `take` (an id of actorTakes), `own` ('player' or a bot's number:
//                        of this take) or `route` ({ points: [{ x, y, z, gait, wait }] }, actor-performance.mjs)
//   actorTakes  [{ id, name, packed }]: performances of other takes, kept in the film (packPerformance)
//   cues        what goes off: film-cues.mjs
//
// Everything here is pure: an edit takes a list and returns the next one, or null when there is nothing to do.
import { MAX_PACKED_SECONDS, normalizePacked, openPerformance, performanceOf, performanceSeconds, routePerformance, standingPerformance, GAITS } from './actor-performance.mjs';
import { WEAPONS } from './match.mjs';

export const MAX_ACTORS = 16;
const MAX_ID = 47;
const MAX_BLOCKS = 64, MAX_POINTS = 64;
export const MAX_TAKES = 32;
export const BLOCK_SPEEDS = Object.freeze({ min: 0.05, max: 8 });
export const MIN_BLOCK = 1 / 16;
export const MAX_HOLD = 600;
/** What cameras, tracers and the view call an actor: the numbers from here on (a bot is 0 to 8). */
export const ACTOR_SUBJECT = 16;
/** The recorded player while somebody stands in for him, for the view (which knows him as nobody). */
export const PLAYER_ENTRY = 15;
export const ACTOR_TAPES = Object.freeze(['#5fc9b8', '#e59a56', '#b18cf0', '#7fb8ff', '#e573a0', '#b9cf5b']);

const finite = Number.isFinite;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const mm = value => Math.round(value * 1e4) / 1e4;
const fine = value => Math.round(value * 1e6) / 1e6;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const placed = value => value && [value.x, value.y, value.z].every(part => finite(part) && Math.abs(part) < 1e5);
const whom = value => value === 'player' || (Number.isInteger(value) && value >= 0 && value < 9) ? value : undefined;
const text = (value, length = 40) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, length) : '';

// ── What a take stores ──
function cleanRoute(route) {
  if (!route || !Array.isArray(route.points)) return null;
  const points = route.points.filter(placed).slice(0, MAX_POINTS).map(({ x, y, z, gait, wait }) => ({ x: mm(x), y: mm(y), z: mm(z),
    ...(Object.hasOwn(GAITS, gait) && { gait }), ...(wait > 0 && { wait: mm(Math.min(60, wait)) }) }));
  return points.length > 1 ? { points } : null;
}
const cleanRoutes = new WeakMap();
// The same route stays the same object, so what was worked out from it is not worked out again.
function keptRoute(route) {
  if (!route || typeof route !== 'object') return null;
  if (!cleanRoutes.has(route)) { const clean = cleanRoute(route); cleanRoutes.set(route, clean); if (clean) cleanRoutes.set(clean, clean); }
  return cleanRoutes.get(route);
}
/** Blocks in order and out of each other's way: a later one that starts inside another starts when that one ends. */
export function normalizeBlocks(blocks, takes = null) {
  if (!Array.isArray(blocks)) return undefined;
  const rows = [];
  for (const block of blocks) {
    if (!block || !finite(block.t) || !finite(block.len) || rows.length >= MAX_BLOCKS) continue;
    const source = block.route ? { route: keptRoute(block.route) } : whom(block.own) !== undefined ? { own: block.own } : { take: block.take };
    if (block.route ? !source.route : source.own === undefined && (!Number.isInteger(source.take) || (takes && !takes.some(({ id }) => id === source.take)))) continue;
    rows.push({ t: fine(Math.max(0, block.t)), in: fine(Math.max(0, finite(block.in) ? block.in : 0)), len: fine(clamp(block.len, MIN_BLOCK, MAX_HOLD)), ...source,
      ...(finite(block.speed) && Math.abs(block.speed - 1) > 1e-4 && !block.hold && { speed: fine(clamp(block.speed, BLOCK_SPEEDS.min, BLOCK_SPEEDS.max)) }),
      ...(block.reverse === true && !block.hold && { reverse: true }), ...(block.hold === true && { hold: true }) });
  }
  rows.sort((a, b) => a.t - b.t);
  let end = 0;
  return rows.length ? rows.map(block => {
    const t = fine(Math.max(block.t, end));
    end = t + blockSeconds(block);
    return t === block.t ? block : { ...block, t };
  }) : undefined;
}
function normalizeActor(actor, id, takes) {
  const of = whom(actor.of);
  const { spot, move, aim } = actor;
  const blocks = normalizeBlocks(actor.blocks, takes);
  if (of === undefined && !blocks && !placed(spot)) return null;
  const target = placed(aim) ? { x: mm(aim.x), y: mm(aim.y), z: mm(aim.z) } : aim && (whom(aim.who) !== undefined || (Number.isInteger(aim.who) && aim.who >= ACTOR_SUBJECT && aim.who < 64)) ? { who: aim.who } : null;
  return { id, name: text(actor.name) || `Actor ${id}`, ...(of !== undefined && { of }), ...(['ct', 't'].includes(actor.team) && { team: actor.team }),
    ...(typeof actor.agent === 'string' && /^\w{1,24}$/.test(actor.agent) && { agent: actor.agent }),
    ...(Number.isInteger(actor.weapon) && WEAPONS[actor.weapon] && { weapon: actor.weapon }),
    ...(typeof actor.finish === 'string' && /^(?:stock|[A-Za-z0-9_.-]{1,64})$/.test(actor.finish) && { finish: actor.finish }),
    ...(actor.hidden === true && { hidden: true }), ...(actor.away === true && { away: true }), ...(actor.crouch === true && { crouch: true }),
    ...(placed(spot) && { spot: { x: mm(spot.x), y: mm(spot.y), z: mm(spot.z), yaw: fine(wrap(finite(spot.yaw) ? spot.yaw : 0)) } }),
    ...(placed(move) && { move: { x: mm(move.x), y: mm(move.y), z: mm(move.z), turn: fine(wrap(finite(move.turn) ? move.turn : 0)) } }),
    ...(target && { aim: target }), ...(blocks && { blocks }) };
}
/** The takes actors use, checked. What a film held before is the same object again. */
export function normalizeActorTakes(value, actors = null) {
  if (!Array.isArray(value)) return undefined;
  const rows = [], ids = new Set();
  let seconds = 0;
  for (const row of value) {
    if (!row || !Number.isInteger(row.id) || row.id < 1 || row.id > 9999 || ids.has(row.id) || rows.length >= MAX_TAKES) continue;
    if (actors && !actors.some(({ blocks }) => blocks?.some?.(block => block?.take === row.id))) continue;
    const packed = normalizePacked(row.packed);
    if (!packed || (seconds += packed.count / packed.rate) > MAX_PACKED_SECONDS) continue;
    ids.add(row.id);
    const name = text(row.name) || 'Take';
    rows.push(packed === row.packed && name === row.name ? row : { id: row.id, name, packed });
  }
  if (!rows.length) return undefined;
  return rows.length === value.length && rows.every((row, i) => row === value[i]) ? value : rows;
}
export function normalizeActors(value, takes) {
  if (!Array.isArray(value)) return undefined;
  const rows = [], ids = new Set(), roles = new Set();
  for (const actor of value) {
    if (!actor || !Number.isInteger(actor.id) || actor.id < 1 || actor.id > MAX_ID || ids.has(actor.id) || rows.length >= MAX_ACTORS + 10) continue;
    const row = normalizeActor(actor, actor.id, takes ?? []);
    if (!row || (row.of !== undefined && roles.has(row.of))) continue;
    if (row.of !== undefined) roles.add(row.of);
    ids.add(row.id);
    rows.push(row);
  }
  return rows.length ? rows : undefined;
}

// ── Time ──
/** How long a block lasts in the take. */
export const blockSeconds = ({ len, speed = 1, hold }) => hold ? len : len / speed;
export const blockEnd = block => block.t + blockSeconds(block);
/** The second of the source a block shows at take second `t`. */
export function blockSource(block, t) {
  if (block.hold) return block.in;
  const run = clamp((t - block.t) * (block.speed ?? 1), 0, block.len);
  return block.reverse ? block.in + block.len - run : block.in + run;
}
/** What of an actor's blocks is on at `t`: { block, seconds, still }. Between two blocks he stands as the last one left him, before the first as it begins. */
export function blockAt(blocks, t) {
  let index = 0;
  while (index < blocks.length - 1 && blocks[index + 1].t <= t) index++;
  const block = blocks[index];
  return { block, seconds: blockSource(block, t), still: t < block.t - 1e-9 || t > blockEnd(block) + 1e-9 };
}
/** What a block plays (actor-performance.mjs), or null when its source is gone. */
const routes = new WeakMap();
export function blockPerformance(block, { replay, takes, floor = null }) {
  if (block.route) {
    // Worked out again when there is a map to walk on, and not for each frame.
    const known = routes.get(block.route);
    if (known && known.floor === floor) return known.performance;
    const performance = routePerformance(block.route, floor);
    routes.set(block.route, { floor, performance });
    return performance;
  }
  if (block.own !== undefined) return performanceOf(replay, block.own);
  const take = takes?.find(({ id }) => id === block.take);
  return take ? openPerformance(take.packed) : null;
}
const standing = new WeakMap();
/** The blocks an actor plays, also when none are written down: a stand-in does what the one he stands for did. */
export function actorBlocks(actor, takeSeconds) {
  if (actor.blocks) return actor.blocks;
  if (actor.of === undefined) return null;
  return [{ t: 0, in: 0, len: takeSeconds, own: actor.of }];
}
export function standOf(actor) {
  const { spot, crouch } = actor;
  if (!standing.has(actor)) standing.set(actor, standingPerformance({ ...spot, crouch }));
  return standing.get(actor);
}
/** How long the source of a block is. */
export function sourceSeconds(block, context) {
  const performance = blockPerformance(block, context);
  return performance ? performanceSeconds(performance) : 0;
}

// ── Place ──
export const NO_MOVE = Object.freeze({ x: 0, y: 0, z: 0, turn: 0 });
/** Where a point of what an actor does is once he is moved. */
export function movedPoint({ x, y, z, turn } = NO_MOVE, point) {
  const cos = Math.cos(turn), sin = Math.sin(turn);
  return { x: point.x * cos + point.z * sin + x, y: point.y + y, z: point.z * cos - point.x * sin + z };
}
/** And back: where in his own terms a point of the map is. */
export function ownPoint({ x, y, z, turn } = NO_MOVE, point) {
  const cos = Math.cos(turn), sin = Math.sin(turn), dx = point.x - x, dz = point.z - z;
  return { x: dx * cos - dz * sin, y: point.y - y, z: dx * sin + dz * cos };
}
/**
 * The actor moved so that who stands at `from` ({ x, y, z, yaw }, as he is shown now) stands at `to`, with all he does. Somebody who
 * only stands there gets a new place instead.
 */
export function moveActor(actor, from, to) {
  const turn = finite(to.yaw) ? wrap(to.yaw - from.yaw) : 0;
  if (actor.of === undefined && !actor.blocks) {
    const at = ownPoint(actor.move, to);
    return { ...actor, spot: { ...at, yaw: wrap((actor.spot?.yaw ?? 0) + turn) } };
  }
  const old = actor.move ?? NO_MOVE;
  // Turned around where he stands: p' = to + R(turn)(old(p) - from).
  const shifted = movedPoint({ x: 0, y: 0, z: 0, turn }, { x: old.x - from.x, y: 0, z: old.z - from.z });
  const move = { x: to.x + shifted.x, y: old.y + to.y - from.y, z: to.z + shifted.z, turn: wrap(old.turn + turn) };
  const { move: _old, ...rest } = actor;
  return Math.hypot(move.x, move.y, move.z) < 1e-4 && Math.abs(move.turn) < 1e-5 ? rest : { ...rest, move };
}

// ── Lists ──
export const actorById = (film, id) => film.actors?.find(actor => actor.id === id);
export const standInOf = (film, who) => film.actors?.find(actor => actor.of === who);
/** The number cameras know somebody by: undefined for the player, a bot's number, or an actor's. */
export const subjectOf = actor => actor.of === 'player' ? undefined : actor.of ?? ACTOR_SUBJECT + actor.id;
export const actorTape = actor => ACTOR_TAPES[(actor.id - 1) % ACTOR_TAPES.length];
export function freeActorId(film) {
  const taken = new Set(film.actors?.map(({ id }) => id));
  const next = Math.max(0, ...taken) + 1;
  if (next <= MAX_ID) return next;
  for (let id = 1; id <= MAX_ID; id++) if (!taken.has(id)) return id;
  return null;
}
export const freeTakeId = film => Math.max(0, ...(film.actorTakes ?? []).map(({ id }) => id)) + 1;
/** Without `id` in the list. A take nobody uses any more goes when the film is saved. */
export const withoutActors = (film, ids) => {
  const actors = film.actors?.filter(actor => !ids.includes(actor.id)) ?? [];
  return { actors: actors.length ? actors : undefined };
};
export const withActor = (film, actor) => ({ actors: film.actors?.some(({ id }) => id === actor.id) ? film.actors.map(other => other.id === actor.id ? actor : other) : [...(film.actors ?? []), actor] });
/** A new name that is not taken: "Runner", "Runner 2", ... */
export function freshName(film, base) {
  const taken = new Set(film.actors?.map(({ name }) => name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

// ── Block edits: (blocks, index, ...) => the next blocks, or null ──
const same = (a, b) => Math.abs(a - b) < 1e-6;
function put(blocks, index, block) {
  const next = [...blocks];
  next[index] = block;
  return next;
}
/** A block starts at `t`, between the ones beside it. */
export function slideBlock(blocks, index, t) {
  const block = blocks[index], length = blockSeconds(block);
  const low = index ? blockEnd(blocks[index - 1]) : 0, high = (blocks[index + 1]?.t ?? Infinity) - length;
  const at = clamp(t, low, Math.max(low, high));
  return same(at, block.t) ? null : put(blocks, index, { ...block, t: at });
}
/** Trims a block's `edge` ('start' or 'end') to take second `t`; the rest of it stays on its moments. `room` is how long its source is. */
export function trimBlock(blocks, index, edge, t, room = Infinity) {
  const block = blocks[index], speed = block.speed ?? 1, end = blockEnd(block);
  if (edge === 'start') {
    const low = Math.max(index ? blockEnd(blocks[index - 1]) : 0, block.hold ? 0 : block.t - (block.reverse ? room - block.in - block.len : block.in) / speed);
    const at = clamp(t, low, end - MIN_BLOCK / speed);
    if (same(at, block.t)) return null;
    const cut = (at - block.t) * speed;
    return put(blocks, index, { ...block, t: at, len: block.hold ? end - at : block.len - cut, ...(!block.hold && !block.reverse && { in: block.in + cut }) });
  }
  const high = Math.min(blocks[index + 1]?.t ?? Infinity, block.hold ? Infinity : block.t + (block.reverse ? block.in + block.len : room - block.in) / speed);
  const at = clamp(t, block.t + MIN_BLOCK / speed, high);
  if (same(at, end)) return null;
  const len = (at - block.t) * (block.hold ? 1 : speed);
  return put(blocks, index, { ...block, len, ...(!block.hold && block.reverse && { in: block.in + block.len - len }) });
}
/** The same stretch in more or less time, ending at `t` (or, by its start, beginning there). */
export function stretchBlock(blocks, index, edge, t) {
  const block = blocks[index], end = blockEnd(block);
  if (block.hold) return trimBlock(blocks, index, edge, t);
  const low = index ? blockEnd(blocks[index - 1]) : 0, high = blocks[index + 1]?.t ?? Infinity;
  const at = clamp(t, low, high);
  const length = edge === 'start' ? end - at : at - block.t;
  const speed = clamp(block.len / Math.max(1e-6, length), BLOCK_SPEEDS.min, BLOCK_SPEEDS.max);
  const next = { ...block, speed, ...(edge === 'start' && { t: end - block.len / speed }) };
  return same(speed, block.speed ?? 1) || next.t < low - 1e-6 || blockEnd(next) > high + 1e-6 ? null : put(blocks, index, next);
}
/** Changes a block's speed and lets the ones after it move along when it would run into them. */
export function speedBlock(blocks, index, speed) {
  return pushed(put(blocks, index, { ...blocks[index], speed: clamp(speed, BLOCK_SPEEDS.min, BLOCK_SPEEDS.max) }), index);
}
function pushed(blocks, index) {
  let end = blockEnd(blocks[index]);
  return blocks.map((block, i) => {
    if (i <= index) return block;
    const t = Math.max(block.t, end);
    end = t + blockSeconds(block);
    return t === block.t ? block : { ...block, t };
  });
}
export const reverseBlock = (blocks, index) => blocks[index].hold ? null : put(blocks, index, { ...blocks[index], reverse: !blocks[index].reverse });
/** Two blocks of one at take second `t`, or null when it is not inside. */
export function splitBlock(blocks, t) {
  const index = blocks.findIndex(block => t > block.t + MIN_BLOCK && t < blockEnd(block) - MIN_BLOCK);
  if (index < 0) return null;
  const block = blocks[index], run = (t - block.t) * (block.hold ? 1 : block.speed ?? 1);
  const first = { ...block, len: run, ...(block.reverse && { in: block.in + block.len - run }) };
  const second = { ...block, t, len: block.len - run, ...(!block.hold && !block.reverse && { in: block.in + run }) };
  return [...blocks.slice(0, index), first, second, ...blocks.slice(index + 1)];
}
/** He stands still at `t` for `seconds` and then goes on; what comes after moves back. */
export function freezeBlock(blocks, t, seconds = 1) {
  const { block, still } = blockAt(blocks, t);
  if (still || block.hold) return null;
  const parts = splitBlock(blocks, t) ?? blocks;
  const at = parts.findIndex(part => part.t >= t - MIN_BLOCK && part.t <= t + 1e-6);
  const index = at < 0 ? parts.length : at;
  const { speed, reverse, ...rest } = block;
  const next = [...parts.slice(0, index), { ...rest, t, in: blockSource(block, t), len: seconds, hold: true }, ...parts.slice(index)];
  return pushed(next, index);
}
export function dropBlock(blocks, index) {
  const next = blocks.filter((_, i) => i !== index);
  return next.length ? next : undefined;
}
/** `block` after the last one, or at `t` when there is room for it. */
export function addBlock(blocks, block) {
  const length = blockSeconds(block);
  const free = (blocks ?? []).every(other => block.t >= blockEnd(other) - 1e-6 || block.t + length <= other.t + 1e-6);
  const t = free ? block.t : Math.max(0, ...blocks.map(blockEnd));
  return [...(blocks ?? []), { ...block, t }].sort((a, b) => a.t - b.t);
}
