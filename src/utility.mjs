/**
 * Counter-Strike 2 grenades: where a throw flies, and what is left of a grenade after it goes off.
 *
 * A grenade that goes off is one take event, `detonate` with a `seed` (take-events.mjs). Everything seen, heard and felt of it
 * afterwards is worked out from that event, the map and the time, never stepped along: how far the smoke has spread, which
 * flames burn, when a decoy fires. Live play, review and export therefore show the same thing, and a take can stand still, run
 * slowly or run backwards. `createTimeline` collects those events, from the running game or from a take.
 *
 * The rules themselves (damage, fuses, fire, flashes, decoys) are in grenade-rules.mjs.
 */
import { addBlastShake, fuseIsOver, spreadFire, whiteness, whiteSeconds, DECOY_LIFE, FIRE_RADIUS, FLAME_REACH } from './grenade-rules.mjs';
import { segmentInBox } from './grenade-tools.mjs';
import { SOURCE_UNITS_PER_METER as U, stepThrownGrenade } from './movement.mjs';
import { fillSmoke, inCarve, smokeArrives, smokeAt, smokeBounds, smokeCellAt, smokeOnLine, SMOKE_END, SMOKE_LIFE, SMOKE_RADIUS,
  SMOKE_SIGHT } from './utility-smoke.mjs';

export { blastDamage, blastHit, blindSeconds, burnDamage, decoyShots, flashHit, followStrength, spreadFire, whiteness, whiteSeconds, DECOY_LIFE, FIRE_RADIUS,
  FIRE_TICK, FLAME_REACH, HE_RADIUS } from './grenade-rules.mjs';
export { floorUnder, seeded } from './grenade-tools.mjs';

export const HE = 37, FLASH = 38, SMOKE = 39, MOLOTOV = 40, INCENDIARY = 41, DECOY = 42;
const KINDS = { [HE]: 'he', [FLASH]: 'flash', [SMOKE]: 'smoke', [MOLOTOV]: 'fire', [INCENDIARY]: 'fire', [DECOY]: 'decoy' };
export const grenadeKind = slot => KINDS[slot];

// --- Throwing and flying ----------------------------------------------------------------------------------------------

/** How hard a grenade is thrown: 1 with the left button, 0.5 with both, 0 with the right. */
export const throwStrength = (left, right) => left && right ? 0.5 : right ? 0 : 1;

/** A grenade that has not come to rest after this long has left the map. */
export const LOST_AFTER = 12;

/**
 * Whether a thrown grenade goes off on this step. An HE and a flashbang go off 1.625 s after the throw, a smoke and a decoy once
 * they lie still, a molotov on the first floor it touches or after two seconds in the air.
 */
export const grenadeGoesOff = grenade => fuseIsOver(KINDS[grenade.slot], grenade);

/**
 * Where a grenade thrown like `thrown` (throwGrenade in movement.mjs) flies: { points: [x, y, z, ...], bounces: [[x, y, z], ...],
 * end: { x, y, z, floor }, seconds }. `thrown` itself is left alone. `every` is how many game ticks lie between two points.
 */
export function predictFlight(map, thrown, { every = 2, limit = 8 } = {}) {
  const grenade = { ...thrown, age: Math.max(0, thrown.age) };
  const points = [grenade.x, grenade.y, grenade.z], bounces = [];
  let { vx, vy, vz } = grenade;
  for (let tick = 1; grenade.age < limit; tick++) {
    stepThrownGrenade(grenade, map);
    // Only gravity pulls a flying grenade, so any other change of its speed is something it hit.
    if (grenade.vx !== vx || grenade.vz !== vz || grenade.vy > vy) bounces.push([grenade.x, grenade.y, grenade.z]);
    ({ vx, vy, vz } = grenade);
    const over = grenadeGoesOff(grenade);
    if (over || tick % every === 0 || grenade.restedAt !== undefined) points.push(grenade.x, grenade.y, grenade.z);
    if (over || (grenade.restedAt !== undefined && KINDS[grenade.slot] !== 'he' && KINDS[grenade.slot] !== 'flash')) break;
  }
  return { points, bounces, end: { x: grenade.x, y: grenade.y, z: grenade.z, floor: Boolean(grenade.touchedFloor) }, seconds: grenade.age };
}

// --- What is left of them ---------------------------------------------------------------------------------------------

/** A blast blows a ball of this size out of smoke for this long; a bullet a tunnel. */
export const HE_CARVE = Object.freeze({ radius: 108 / U, life: 0.75 });
export const BULLET_CARVE = Object.freeze({ radius: 22 / U, life: 0.35 });

const FIRE_HEIGHT = 64 / U; // a fire burns whoever stands less than this above or below its flames
/** A molotov burns 7 seconds. CS2's incendiary spreads the same way but burns out earlier. */
export const fireSeconds = slot => slot === INCENDIARY ? 5.5 : 7;

// --- What is going on: the timeline -----------------------------------------------------------------------------------

/** How long each kind has anything to show, in seconds. */
const LIFE = { he: 7, flash: 1.2, smoke: SMOKE_END, fire: 9.5, decoy: DECOY_LIFE + 1.5 };

/**
 * The grenades that went off, in order of time (seconds on the caller's clock):
 *   effects  { id, slot, kind, at, until, x, y, z, seed, air, weapon, spin, actor }
 *   carves   holes in smoke { at, from, to, radius, life }
 *   blinds   { at, id, actor, hold, fade, eye: [x, y, z], yaw, pitch }; without an actor it is the player
 * `version` goes up with every change, for whatever is worked out from it.
 */
export const createTimeline = () => ({ effects: [], carves: [], blinds: [], version: 0 });

function insert(list, entry) {
  let at = list.length;
  while (at > 0 && list[at - 1].at > entry.at) at--;
  list.splice(at, 0, entry);
}

/** Adds a take event (see take-events.mjs) that happened at `seconds`. Rows that are not about grenade effects are ignored. */
export function addToTimeline(timeline, { type, pos, data }, seconds) {
  if (type === 'detonate') {
    // Takes from before there were effects, and grenades that only ran out, have no seed: nothing to show.
    if (!Number.isInteger(data?.seed) || !KINDS[data.slot]) return false;
    const kind = KINDS[data.slot], at = seconds - (data.age ?? 0);
    if (timeline.effects.some(other => other.id === data.id && Math.abs(other.at - at) < 0.1)) return false;
    insert(timeline.effects, { id: data.id, slot: data.slot, kind, at, until: at + LIFE[kind], x: pos[0], y: pos[1], z: pos[2], seed: data.seed,
      air: Boolean(data.air), weapon: data.weapon, spin: data.spin ?? 0, actor: data.actor });
  } else if (type === 'carve') {
    insert(timeline.carves, { at: seconds - (data.age ?? 0), from: pos, to: data.to ?? pos, radius: data.radius, life: data.life });
  } else if (type === 'blind') {
    insert(timeline.blinds, { at: seconds - (data.age ?? 0), id: data.id, actor: data.actor, hold: data.hold, fade: data.fade, eye: pos, yaw: data.yaw ?? 0, pitch: data.pitch ?? 0 });
  } else if (type === 'clear') {
    for (const effect of timeline.effects) if (effect.at < seconds) effect.until = Math.min(effect.until, seconds);
    for (const blind of timeline.blinds) if (blind.at < seconds) blind.until = Math.min(blind.until ?? Infinity, seconds);
  } else return false;
  timeline.version += 1;
  return true;
}

const takeTimelines = new WeakMap();
/** The timeline of a take, on its own clock. `rows` are its events (takeEventRows); the answer is kept for as long as they are. */
export function takeTimeline(rows, tickRate) {
  let timeline = takeTimelines.get(rows);
  if (!timeline) {
    timeline = createTimeline();
    for (const row of rows) addToTimeline(timeline, row, row.tick / tickRate);
    takeTimelines.set(rows, timeline);
  }
  return timeline;
}

/** Whether anything is to be drawn, felt or heard at `time`. The answer is quick when nothing is. */
export function timelineActive(timeline, time) {
  if (!timeline) return false;
  for (const effect of timeline.effects) {
    if (effect.at > time) break;
    if (time < effect.until) return true;
  }
  for (const blind of timeline.blinds) {
    if (blind.at > time) break;
    if (blind.actor === undefined && time < blind.at + whiteSeconds(blind) && time < (blind.until ?? Infinity)) return true;
  }
  return false;
}

/** The effects of a kind (or of any) running at `time`, into `out`. */
export function effectsAt(timeline, time, kind, out = []) {
  out.length = 0;
  for (const effect of timeline.effects) {
    if (effect.at > time) break;
    if (time < effect.until && (!kind || effect.kind === kind)) out.push(effect);
  }
  return out;
}

/** The volume of a smoke, worked out once. */
export const smokeFill = (map, effect) => effect.fill ??= fillSmoke(map, effect);

/**
 * The flames of a fire with when each goes out: `out` is seconds after the start, Infinity while nothing puts it out. Smoke that
 * is already there or arrives later puts out the flames it reaches.
 */
export function fireFlames(map, effect, timeline) {
  effect.flames ??= effect.air ? [] : spreadFire(map, effect);
  if (effect.dousedAt === timeline.version) return effect.flames;
  effect.dousedAt = timeline.version;
  for (const flame of effect.flames) flame.out = Infinity;
  for (const smoke of timeline.effects) {
    if (smoke.kind !== 'smoke' || smoke.at > effect.at + fireSeconds(effect.slot) || smoke.at + SMOKE_LIFE < effect.at) continue;
    if (Math.hypot(smoke.x - effect.x, smoke.z - effect.z) > FIRE_RADIUS + 2 * SMOKE_RADIUS) continue;
    const fill = smokeFill(map, smoke);
    for (const flame of effect.flames) {
      const cell = smokeCellAt(fill, flame.x, flame.y + 0.35, flame.z);
      if (cell < 0 || !(fill.weight[cell] > 0)) continue;
      flame.out = Math.min(flame.out, Math.max(0, smoke.at + smokeArrives(fill, fill.arrival[cell]) - effect.at));
    }
  }
  return effect.flames;
}

/** When a fire is over, in seconds after it started: burnt out, or put out by smoke before that. */
export function fireEnds(map, effect, timeline) {
  let last = 0;
  for (const { born, out } of fireFlames(map, effect, timeline)) if (out > born) last = Math.max(last, out);
  return Math.min(fireSeconds(effect.slot), last);
}

/** Whether a flame burns `age` seconds after its fire started. */
export const flameBurns = (effect, flame, age) => age >= flame.born && age < Math.min(flame.out, fireSeconds(effect.slot));

/** Whether someone standing at a point is burnt by a fire at `time`. `extra` widens it, for bots keeping clear of it. */
export function burnsAt(map, effect, timeline, x, y, z, time, extra = 0) {
  if (Math.hypot(x - effect.x, z - effect.z) > FIRE_RADIUS + FLAME_REACH + extra) return false;
  const age = time - effect.at;
  return fireFlames(map, effect, timeline).some(flame => flameBurns(effect, flame, age) && Math.abs(y - flame.y) < FIRE_HEIGHT &&
    Math.hypot(x - flame.x, z - flame.z) <= FLAME_REACH + extra);
}

const smokes = [], holes = [];
// How close to its gun a bullet's hole begins.
const OWN_BULLET = 1.2;
/**
 * Whether smoke hides `to` from the eyes at `from` ([x, y, z] each) at `time`, which is when more than SMOKE_SIGHT of it is on the line. The holes of bullets
 * fired from beside those eyes do not count: a bot that shoots into a smoke would else keep its own window open for ever.
 */
export function smokeBlocks(map, timeline, from, to, time) {
  effectsAt(timeline, time, 'smoke', smokes);
  if (!smokes.length) return false;
  holes.length = 0;
  for (const carve of timeline.carves) {
    if (time < carve.at || time >= carve.at + carve.life) continue;
    const own = carve.to !== carve.from && Math.hypot(carve.from[0] - from[0], carve.from[1] - from[1], carve.from[2] - from[2]) < OWN_BULLET;
    if (!own) holes.push(carve);
  }
  let total = 0;
  for (const smoke of smokes) {
    total += smokeOnLine(smokeFill(map, smoke), from, to, time - smoke.at, holes, time, SMOKE_SIGHT - total);
    if (total > SMOKE_SIGHT) return true;
  }
  return false;
}

/** Whether a point is inside thick smoke. */
export function insideSmoke(map, timeline, x, y, z, time) {
  return effectsAt(timeline, time, 'smoke', smokes).some(smoke => smokeAt(smokeFill(map, smoke), x, y, z, time - smoke.at)) &&
    !inCarve(timeline.carves, x, y, z, time);
}

/** Whether a bullet's way or a blast touches a smoke that is there at `time`, so it leaves a hole. */
export function smokeInWay(map, timeline, from, to, time, radius = 0) {
  return effectsAt(timeline, time, 'smoke', smokes).some(smoke => {
    if (time - smoke.at >= SMOKE_LIFE) return false;
    const { low, high } = smokeBounds(smokeFill(map, smoke));
    return Boolean(segmentInBox(from, to, low.map(value => value - radius), high.map(value => value + radius))) ||
      (radius > 0 && from.every((value, axis) => value > low[axis] - radius && value < high[axis] + radius));
  });
}

/** The holes in smoke that are open at `time`, newest first, no more than `limit`, into `out`. */
export function carvesAt(timeline, time, limit, out = []) {
  out.length = 0;
  for (let n = timeline.carves.length - 1; n >= 0 && out.length < limit; n--) {
    const carve = timeline.carves[n];
    if (carve.at > time) continue;
    if (time - carve.at > 2) break;
    if (time < carve.at + carve.life) out.push(carve);
  }
  return out;
}

/** The player's own blindness at `time`: { blind, amount } of the strongest flash still on the screen, or null. */
export function playerBlind(timeline, time) {
  let best = null;
  for (const blind of timeline.blinds) {
    if (blind.at > time) break;
    if (blind.actor !== undefined || time >= (blind.until ?? Infinity)) continue;
    const amount = whiteness(blind, time - blind.at);
    if (amount > (best?.amount ?? 0)) best = { blind, amount };
  }
  return best;
}

/**
 * The bodies that stay on the ground after a grenade went off, drawn like thrown ones: a smoke's canister while it smokes and a
 * decoy until it blows up. Into `out`.
 */
export function groundedBodies(timeline, time, out = []) {
  out.length = 0;
  for (const effect of timeline.effects) {
    if (effect.at > time) break;
    const age = time - effect.at;
    if (time >= effect.until || !(effect.kind === 'smoke' || (effect.kind === 'decoy' && age < DECOY_LIFE))) continue;
    out.push(effect.body ??= { id: effect.id, slot: effect.slot, x: effect.x, y: effect.y, z: effect.z, age: effect.spin, restedAt: effect.spin });
  }
  return out;
}

// --- Shaking ----------------------------------------------------------------------------------------------------------

const shake = { x: 0, y: 0, z: 0, roll: 0 };

/** How explosions near a camera shake it at `time`: { x, y, z, roll } in metres and radians, or null. */
export function cameraShake(timeline, x, y, z, time) {
  let any = false;
  shake.x = shake.y = shake.z = shake.roll = 0;
  for (const effect of timeline.effects) {
    if (effect.at > time) break;
    if (effect.kind !== 'he' || time >= effect.until) continue;
    if (addBlastShake(shake, effect.seed, time - effect.at, Math.hypot(x - effect.x, y - effect.y, z - effect.z))) any = true;
  }
  return any ? shake : null;
}

// --- Keeping a take whole ---------------------------------------------------------------------------------------------

/**
 * The events that put everything running at `time` into a take that starts there: a recording begun while a smoke stands, or the
 * F10 clip of the last seconds. The rows are for its first tick, with the `age` each effect already has. `past` leaves out
 * what happened on that very tick, for a take that has those events itself.
 */
export function carryOver(timeline, time, past = false) {
  const rows = [];
  const running = ({ at, until = Infinity }) => at <= time && time < until && !(past && at === time);
  for (const effect of timeline.effects) {
    if (!running(effect)) continue;
    const { id, slot, x, y, z, seed, air, weapon, spin, actor } = effect;
    rows.push({ type: 'detonate', pos: [x, y, z], data: { id, slot, seed, age: time - effect.at, ...(air && { air }), ...(weapon !== undefined && { weapon }),
      ...(spin && { spin }), ...(actor !== undefined && { actor }) } });
  }
  for (const blind of timeline.blinds) {
    const { id, actor, hold, fade, eye, yaw, pitch } = blind;
    if (!running(blind) || time - blind.at > whiteSeconds(blind)) continue;
    rows.push({ type: 'blind', pos: eye, data: { id, hold, fade, yaw, pitch, age: time - blind.at, ...(actor !== undefined && { actor }) } });
  }
  return rows;
}

/** Drops what is long over, so a long session does not keep every grenade. */
export function forgetBefore(timeline, time) {
  const { effects, carves, blinds } = timeline;
  while (effects.length && effects[0].until < time) effects.shift();
  while (carves.length && carves[0].at + carves[0].life < time) carves.shift();
  while (blinds.length && blinds[0].at + 10 < time) blinds.shift();
}

