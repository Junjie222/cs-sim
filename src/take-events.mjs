/**
 * Take events: what happened in the world during a take that the per-tick frames do not say. One channel for every kind
 * of event, so a new one (a flashbang, a door, a chat line) needs a row type here and nothing else in the take format.
 *
 * In a take file, after `frames` and `events`:
 *
 *   "takeEvents": { "version": 1, "rows": [
 *     { "tick": 412, "type": "step", "pos": [x, y, z], "data": { "surface": "wood", "gain": 0.8, "foot": "left" } },
 *     { "tick": 415.5, "type": "shot", "pos": [x, y, z], "data": { "actor": 2, "to": [x, y, z] } } ] }
 *
 *   tick   when: a recorded tick, 0 to frames - 1. It may be fractional. Seconds into the take = tick / tickRate.
 *   type   what: a short lower-case name.
 *   pos    where, in world metres (Y up). Left out when the event has no place.
 *   data   the payload, plain JSON. Left out when empty.
 *
 * Rows are sorted by tick and several may share one. `actor` in the payload is a row index in `frame.bots`; without it
 * the event is the recorded player's.
 *
 * Types written today, with the payload fields each one checks (TAKE_EVENT_TYPES). More fields may be added to any row:
 *
 *   step      a footstep                 surface, gain (0-1), foot (left|right), actor
 *   land      a landing                  surface, gain, actor
 *   jump      a takeoff                  surface, gain, foot, actor
 *   ladder    a rung climbed             surface, gain, foot, actor
 *   shot      a bot's shot, from pos     actor, to, impact (hit the world), weapon
 *   impact    what a bot's shot hit      kind (as frame.tracer.impacts), normal, tile, size, spin, delay, life, actor,
 *                                        surface (what the wall is made of, as impact-surfaces.mjs names it; "helmet" on a
 *                                        headshot a helmet took), graze (the turn of the mark of a bullet that scraped by),
 *                                        player (it hit the recorded player)
 *   hit       a bullet or blade in       actor (who was hit), shooter or by ("player"), zone (head|body|leg), armored,
 *             somebody, from anybody     killed, weapon, heavy (a knife's right click)
 *   melee     a knife meets a wall       surface, actor
 *   death     an actor's death           actor, zone (head|body|leg), wallbang, yaw, pitch, weapon, by ("player")
 *   throw     a grenade leaves the hand  id, slot, vel, actor
 *   bounce    it hits something          id, slot, speed (m/s after the hit), actor
 *   detonate  it goes off or runs out    id, slot, actor. With `seed` it has an effect (utility.mjs: the smoke, fire or
 *                                        blast is drawn from pos, seed and the time since): age (seconds it had already
 *                                        run), air (a molotov that burst with no floor under it), weapon (the gun a decoy
 *                                        plays), spin (how the body left on the floor is turned)
 *   blind     a flashbang blinds someone id, hold, fade (seconds), actor, age; pos is the eye, yaw and pitch where it looked
 *   carve     smoke is torn open         to, radius, life (seconds), age; from pos to `to` (a bullet) or around pos (an HE)
 *   decoy     a decoy fires, from pos    id, weapon
 *   fire      a fire burns or goes out   id, life (seconds left), state ("end" when smoke put it out)
 *   clear     every grenade effect ends  (a new round)
 *   pin       a grenade's pin is pulled  slot, actor
 *   break     a pane, a vent cover or   surface (as in `impact`), sound (the CS2 event it breaks with), size (metres along x, y
 *             another prop breaks       and z; left out for one that was never seen)
 *   bomb      the bomb                   action (world-sound-cues.mjs: press, start, plant, beep, beepfast, defuse,
 *                                        defused, warning, trip, explode, shockwave, pickup), actor
 *
 * The sound of all of these is worked out from the rows (world-sound-cues.mjs) for live play, review and export: writing
 * the row is all a grenade or a bomb has to do to be heard.
 *
 * The player's own shots, their tracers and impacts are in the frames (`shot`, `tracer`) and are not repeated here, and
 * the movement markers (jump, bhop, jumpbug, edgebug, edgejump) stay in the take's older `events` list.
 *
 * Compatibility. A take without the channel is an older one: readers get the events its frames imply instead
 * (take-event-sources.mjs). A row of a type this build does not know is kept, so saving the take again does not lose it,
 * and ignored by everything that reads the channel. A malformed row is dropped rather than refusing the take. Adding a
 * type or a payload field does not change `version`; changing what an existing one means does, and a channel with a newer
 * version than this build's is left out, which plays the take like an older one.
 */
import { WEAPONS } from './match.mjs';

export const TAKE_EVENT_VERSION = 1;
/** More than this in one tick is a bug, not a moment: five bots with shotguns stay well under it. */
export const MAX_EVENTS_PER_TICK = 256;
const MAX_ROWS = 500_000;
const MAX_ACTORS = 9;
const TYPE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/;
const MAX_TEXT = 200;
const MAX_FIELDS = 32;
const MAX_LIST = 64;
const MAX_DEPTH = 3;

const compact = value => Math.round(value * 1000) / 1000 || 0;
const within = (low, high) => value => Number.isFinite(value) && value >= low && value <= high ? compact(value) : undefined;
const whole = (low, high) => value => Number.isInteger(value) && value >= low && value <= high ? value : undefined;
const oneOf = (...names) => value => names.includes(value) ? value : undefined;
const flag = value => typeof value === 'boolean' ? value : undefined;
const word = value => typeof value === 'string' && /^[a-z][a-z-]{0,23}$/.test(value) ? value : undefined;
function point(value) {
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  for (let axis = 0; axis < 3; axis++) if (!Number.isFinite(value[axis]) || Math.abs(value[axis]) > 101000) return undefined;
  return [compact(value[0]), compact(value[1]), compact(value[2])];
}

const soundName = value => typeof value === 'string' && /^[A-Za-z_]{1,40}\.[A-Za-z_]{1,40}$/.test(value) ? value : undefined;

const actor = whole(0, MAX_ACTORS - 1);
const weapon = whole(0, WEAPONS.length - 1);
const gain = within(0, 1);
const foot = oneOf('left', 'right');
const angle = within(-10, 10);
const grenade = { id: whole(0, Number.MAX_SAFE_INTEGER), slot: weapon, actor };

// type -> { fields: checked payload fields, needs: the ones a row is useless without, place: whether it needs a pos }
const type = (fields, needs = [], place = true) => Object.freeze({ fields: Object.freeze(fields), needs: Object.freeze(needs), place });
export const TAKE_EVENT_TYPES = Object.freeze({
  step: type({ surface: word, gain, foot, actor }, ['surface']),
  land: type({ surface: word, gain, actor }, ['surface']),
  jump: type({ surface: word, gain, foot, actor }, ['surface']),
  ladder: type({ surface: word, gain, foot, actor }),
  shot: type({ actor, to: point, impact: flag, weapon }),
  impact: type({ kind: oneOf('wall', 'exit', 'flesh', 'headshot', 'blood', 'bloodfloor'), normal: point, tile: whole(0, 63),
    size: within(0, 4), spin: within(-100, 100), delay: within(0, 5), life: within(0, 60), surface: word, graze: angle, player: flag, actor }, ['kind']),
  hit: type({ actor, shooter: actor, by: word, zone: oneOf('head', 'body', 'leg'), armored: flag, killed: flag, weapon, heavy: flag }, ['zone']),
  melee: type({ surface: word, actor }),
  death: type({ actor, zone: oneOf('head', 'body', 'leg'), wallbang: flag, yaw: angle, pitch: angle, weapon, by: word }),
  throw: type({ ...grenade, vel: point }, ['id', 'slot']),
  bounce: type({ ...grenade, speed: within(0, 1000) }, ['id', 'slot']),
  detonate: type({ ...grenade, seed: whole(0, 0xffffffff), age: within(0, 60), air: flag, weapon, spin: within(0, 60) }, ['id', 'slot']),
  blind: type({ id: grenade.id, actor, hold: within(0, 10), fade: within(0, 10), yaw: angle, pitch: angle, age: within(0, 60) }, ['hold', 'fade']),
  decoy: type({ id: grenade.id, weapon }, ['weapon']),
  fire: type({ id: grenade.id, life: within(0, 60), state: oneOf('end') }),
  carve: type({ to: point, radius: within(0, 10), life: within(0, 10), age: within(0, 10) }, ['radius', 'life']),
  clear: type({}, [], false),
  pin: type({ slot: weapon, actor }, ['slot']),
  break: type({ surface: word, sound: soundName, size: point }),
  bomb: type({ action: word, actor }, ['action']),
});

/** Plain JSON within bounds, or undefined: what the payload of a type this build does not know, or a field it does not check, may hold. */
function plain(value, depth = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean' || value === null) return value;
  if (typeof value === 'string') return value.length <= MAX_TEXT ? value : undefined;
  if (typeof value !== 'object' || depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    if (value.length > MAX_LIST) return undefined;
    const list = value.map(entry => plain(entry, depth + 1));
    return list.includes(undefined) ? undefined : list;
  }
  const keys = Object.keys(value);
  if (keys.length > MAX_FIELDS) return undefined;
  const result = {};
  for (const key of keys) {
    const entry = FIELD_NAME.test(key) ? plain(value[key], depth + 1) : undefined;
    if (entry !== undefined) result[key] = entry;
  }
  return result;
}

/** A checked copy of `{ type, pos, data }` stamped with `tick`, or null when it cannot be used. */
export function checkedTakeEvent(event, tick) {
  if (!event || typeof event !== 'object' || typeof event.type !== 'string' || !TYPE_NAME.test(event.type)) return null;
  const known = Object.hasOwn(TAKE_EVENT_TYPES, event.type) ? TAKE_EVENT_TYPES[event.type] : null;
  const pos = event.pos === undefined ? undefined : point(event.pos);
  if (!pos && (known?.place || event.pos !== undefined)) return null;
  const row = { tick, type: event.type };
  if (pos) row.pos = pos;
  const source = event.data;
  let data;
  if (source && typeof source === 'object' && !Array.isArray(source)) {
    let count = 0;
    for (const key in source) {
      if (!Object.hasOwn(source, key) || !FIELD_NAME.test(key) || ++count > MAX_FIELDS) continue;
      const check = known && Object.hasOwn(known.fields, key) ? known.fields[key] : plain;
      const value = source[key] === undefined ? undefined : check(source[key], 1);
      if (value !== undefined) (data ??= {})[key] = value;
    }
  }
  if (known) for (const key of known.needs) if (data?.[key] === undefined) return null;
  if (data) row.data = data;
  return row;
}

/**
 * Collects a recording's rows. `add(tick, events)` copies and checks them, so a caller may reuse its objects, and an
 * event that does not pass is left out. `textLength` is an upper bound of the JSON the rows add to the take.
 */
export function createTakeEventLog() {
  const rows = [];
  let textLength = 0;
  return {
    get textLength() { return textLength; },
    add(tick, events) {
      if (!events?.length) return;
      const count = Math.min(events.length, MAX_EVENTS_PER_TICK);
      for (let index = 0; index < count && rows.length < MAX_ROWS; index++) {
        const row = checkedTakeEvent(events[index], tick);
        if (!row) continue;
        rows.push(row);
        textLength += JSON.stringify(row).length + 1;
      }
    },
    /** The channel for the take, or undefined when nothing happened. */
    finish: () => rows.length ? { version: TAKE_EVENT_VERSION, rows } : undefined,
  };
}

/** The channel of a loaded take, checked and in tick order, or undefined when it has none this build can read. */
export function normalizeTakeEvents(value, frameCount) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.rows)) return undefined;
  if (!Number.isInteger(value.version) || value.version < 1 || value.version > TAKE_EVENT_VERSION) return undefined;
  const rows = [];
  let sorted = true;
  for (const event of value.rows) {
    if (rows.length >= MAX_ROWS) break;
    const tick = event?.tick;
    if (!Number.isFinite(tick) || tick < 0 || tick > frameCount - 1) continue;
    const row = checkedTakeEvent(event, tick);
    if (!row) continue;
    if (rows.length && rows[rows.length - 1].tick > tick) sorted = false;
    rows.push(row);
  }
  if (!sorted) rows.sort((a, b) => a.tick - b.tick);
  return rows.length ? { version: TAKE_EVENT_VERSION, rows } : undefined;
}
