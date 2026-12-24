// Cues: what goes off in the scene because the film says so, on take time like the rest of it. `film.cues` is undefined until used:
//
//   [{ id, t, kind, x, y, z, yaw, pitch, weapon, count, who, name, silent, color, power, seconds, reach }]
//
//   he, flash, smoke, fire, decoy   a grenade going off at the place; drawn and heard by the take's own effects (utility.mjs)
//   shot     `count` shots of `weapon` from the place along yaw and pitch, or by `who` (a person of the film) out of his own gun and the
//            way he looks: flash, tracer, mark on the wall and sound
//   sound    a sound of the game (`name`, one of CUE_SOUNDS) at the place
//   light    a lamp that flares up in `color` and dies away within `seconds`, as bright as a film light of `power` that goes `reach` metres;
//            it borrows one of the look's film lights that is off (withCueLights)
//
// `silent` leaves the sound out. Everything a cue shows follows from the cue, the map and the time, so a still, playback and an export
// have the same thing.
import { DECOY, FLASH, HE, MOLOTOV, SMOKE, seeded } from './utility.mjs';
import { WEAPONS, weaponFor } from './match.mjs';
import { flashAt } from './look-cues.mjs';
import { LIGHT_COUNT } from './look-extra.mjs';

export const CUE_KINDS = Object.freeze({ he: 'Explosion', smoke: 'Smoke', fire: 'Fire', flash: 'Flashbang', decoy: 'Decoy', shot: 'Gunshot', sound: 'Sound', light: 'Light flash' });
export const CUE_TAPES = Object.freeze({ he: '#ff8a4c', smoke: '#b9bdc4', fire: '#ff5a36', flash: '#ffe98a', decoy: '#c4a26a', shot: '#ffd04d', sound: '#8fb8ff', light: '#fff2c9' });
/** What a light flash is made of: [least, most, at first]. */
export const CUE_LIGHT = Object.freeze({ power: [0.1, 4, 2], seconds: [0.05, 5, 0.4], reach: [1, 40, 10] });
export const CUE_LIGHT_COLOR = '#ffe2b0';
/** The sounds a cue can play, all from the installed CS2 set. */
export const CUE_SOUNDS = Object.freeze([['c4.explode', 'Bomb explodes'], ['C4.PlantSound', 'Bomb beep'], ['c4.initiate', 'Bomb armed'], ['c4.disarmfinish', 'Bomb defused'],
  ['Glass.Break', 'Glass breaks'], ['Wood_Crate.Break', 'Crate breaks'], ['Metal_Box.Break', 'Metal breaks'], ['Player.Death', 'Death'], ['Player.DamageHeadShotArmor.Onlooker', 'Helmet hit'],
  ['Weapon_Knife.Slash', 'Knife swing'], ['BulletBy.Supersonic.Crack', 'Bullet passes'], ['BaseGrenade.ExplodeDistant', 'Far explosion'], ['Weapon_AK47.SingleDistant', 'Far AK-47'], ['Weapon_AWP.SingleDistant', 'Far AWP']]);
const SLOTS = { he: HE, flash: FLASH, smoke: SMOKE, fire: MOLOTOV, decoy: DECOY };
/** Kinds drawn by the grenade effects. */
export const isBlast = kind => Object.hasOwn(SLOTS, kind);
export const MAX_CUES = 200;
export const MAX_SHOTS = 30;
// Ids of take grenades count up from 0; a cue's effect is far above them.
const EFFECT_ID = 900_000;
/** The first of the numbers that tell the shooters of loose shots apart. */
export const CUE_SHOOTER = 100;

const finite = Number.isFinite;
const mm = value => Math.round(value * 1e4) / 1e4;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const someone = who => who === 'player' || (Number.isInteger(who) && who >= 0 && who < 64);

export function normalizeCues(value) {
  if (!Array.isArray(value)) return undefined;
  const rows = [], ids = new Set();
  for (const cue of value) {
    if (!cue || !Object.hasOwn(CUE_KINDS, cue.kind) || !finite(cue.t) || cue.t < 0 || !Number.isInteger(cue.id) || cue.id < 1 || cue.id > 99999 || ids.has(cue.id) || rows.length >= MAX_CUES) continue;
    if (![cue.x, cue.y, cue.z].every(part => finite(part) && Math.abs(part) < 1e5)) continue;
    const row = { id: cue.id, t: Math.round(cue.t * 1e6) / 1e6, kind: cue.kind, x: mm(cue.x), y: mm(cue.y), z: mm(cue.z) };
    // A gunshot without a gun of the table is left out, not given another gun. Cues from before the choice have none written.
    const gun = cue.kind === 'shot' ? cue.weapon ?? 0 : null;
    if (gun !== null && (!Number.isInteger(gun) || !WEAPONS[gun] || WEAPONS[gun].melee || WEAPONS[gun].category === 'Grenade')) continue;
    if (cue.kind === 'shot') {
      row.yaw = finite(cue.yaw) ? Math.round(wrap(cue.yaw) * 1e5) / 1e5 : 0;
      row.pitch = finite(cue.pitch) ? Math.round(Math.max(-1.55, Math.min(1.55, cue.pitch)) * 1e5) / 1e5 : 0;
      row.weapon = gun;
      if (cue.count > 1) row.count = Math.min(MAX_SHOTS, Math.round(cue.count));
      if (someone(cue.who)) row.who = cue.who;
    }
    if (cue.kind === 'light') {
      row.color = /^#[0-9a-f]{6}$/i.test(cue.color) ? cue.color.toLowerCase() : CUE_LIGHT_COLOR;
      for (const [name, [min, max, first]] of Object.entries(CUE_LIGHT)) row[name] = finite(cue[name]) ? Math.round(Math.max(min, Math.min(max, cue[name])) * 100) / 100 : first;
    } else if (cue.kind === 'sound') row.name = CUE_SOUNDS.some(([name]) => name === cue.name) ? cue.name : CUE_SOUNDS[0][0];
    else if (cue.silent === true) row.silent = true;
    ids.add(row.id);
    rows.push(row);
  }
  return rows.length ? rows.sort((a, b) => a.t - b.t || a.id - b.id) : undefined;
}
export const freeCueId = film => Math.max(0, ...(film.cues ?? []).map(({ id }) => id)) + 1;
export const cueName = cue => cue.kind === 'sound' ? CUE_SOUNDS.find(([name]) => name === cue.name)?.[1] ?? 'Sound' : cue.kind === 'shot' ? 'Gunshot' : CUE_KINDS[cue.kind];

/** When each shot of a cue falls, in take seconds, on the take's map: the same slot is another gun in another game. */
export function cueShotTimes({ t, count = 1, weapon }, mapId) {
  const gap = Math.max(0.05, weaponFor({ id: mapId }, weapon)?.interval ?? 0.1);
  return Array.from({ length: count }, (_, n) => t + n * gap);
}
/**
 * The cues as take events ({ t, type, pos, data }): the grenade effects, and what is to be heard. `shots` are the ones worked out from
 * the map (cueShots); a loose `shooter` number keeps the shots of one cue together.
 */
export function cueEvents(cues, shots = []) {
  const rows = [];
  for (const cue of cues ?? []) {
    const pos = [cue.x, cue.y, cue.z];
    if (isBlast(cue.kind)) rows.push({ t: cue.t, type: 'detonate', pos, silent: Boolean(cue.silent), data: { id: EFFECT_ID + cue.id, slot: SLOTS[cue.kind], seed: Math.floor(seeded(cue.id, 17) * 0xffffffff), ...(cue.kind === 'decoy' && { weapon: 0 }) } });
    else if (cue.kind === 'sound') rows.push({ t: cue.t, type: 'sound', pos, data: { name: cue.name } });
  }
  for (const { t, start, end, impact, impacts, weapon, shooter, silent } of shots) {
    if (silent) continue;
    rows.push({ t, type: 'shot', pos: start, data: { actor: shooter, to: end, impact, weapon } });
    for (const { pos, ...hit } of impacts ?? []) rows.push({ t, type: 'impact', pos, data: { ...hit, actor: shooter } });
  }
  return rows;
}
/**
 * The shots of the cues in order of time: { t, start, end, impact, impacts, weapon, shooter, cue }. `trace(from, yaw, pitch)` is the
 * bullet through the map ({ to, impact, impacts }) and `personAt(who, t)` where somebody's eyes are and look ({ x, y, z, yaw, pitch,
 * index }), or null when he cannot shoot.
 */
export function cueShots(cues, { trace, personAt, mapId }) {
  const shots = [];
  for (const cue of cues ?? []) {
    if (cue.kind !== 'shot') continue;
    for (const t of cueShotTimes(cue, mapId)) {
      const from = cue.who === undefined ? cue : personAt(cue.who, t);
      if (!from) continue;
      const { to, impact, impacts } = trace(from, from.yaw, from.pitch);
      shots.push({ t, start: [from.x, from.y, from.z], end: to, impact, impacts, weapon: cue.weapon, shooter: from.index ?? CUE_SHOOTER + cue.id, cue: cue.id, ...(cue.silent && { silent: true }), yaw: from.yaw, pitch: from.pitch });
    }
  }
  return shots.sort((a, b) => a.t - b.t);
}
/**
 * `look` with the light flashes burning at take second `t` on the film lights that are off, the newest first; the same object when there
 * is none. A flash happens in the world, so slow motion slows it and a freeze holds it.
 */
export function withCueLights(look, cues, t) {
  let lit = look, n = 1;
  for (let index = (cues?.length ?? 0) - 1; index >= 0; index--) {
    const cue = cues[index];
    const strength = cue.kind === 'light' ? cue.power * flashAt(t - cue.t, cue.seconds) : 0;
    if (strength < 1e-4) continue;
    while (n <= LIGHT_COUNT && look[`light${n}`] > 0) n++;
    if (n > LIGHT_COUNT) break;
    if (lit === look) lit = { ...look };
    const light = `light${n++}`;
    lit[light] = strength;
    Object.assign(lit, { [`${light}X`]: cue.x, [`${light}Y`]: cue.y, [`${light}Z`]: cue.z, [`${light}Reach`]: cue.reach, [`${light}Cone`]: 180, [`${light}Color`]: cue.color, [`${light}On`]: 'world' });
  }
  return lit;
}
/** The first row after take second `t` of a list in order of time. */
export function rowsUntil(rows, t) {
  let low = 0, high = rows.length;
  while (low < high) { const middle = (low + high) >> 1; if (rows[middle].t <= t) low = middle + 1; else high = middle; }
  return low;
}

/** The lane's part in the selection (film-selection.mjs): cues are on take time, the lane on the film's. `clock(film)` is the film's clock. */
export function cueLaneKeys(clockOf) {
  const near = (times, t) => times.some(other => Math.abs(other - t) <= 1e-3);
  const shown = film => { const clock = clockOf(film); return (film.cues ?? []).map(cue => ({ cue, f: clock.filmAt(cue.t) })).filter(({ f }) => f !== null); };
  const next = (film, rows) => ({ cues: normalizeCues(rows) });
  return {
    times: film => shown(film).map(({ f }) => f),
    move(film, times, delta) {
      const clock = clockOf(film), rows = shown(film).filter(({ f }) => near(times, f));
      if (!delta || !rows.length) return null;
      const moved = new Map(rows.map(({ cue, f }) => [cue.id, Math.max(0, Math.min(clock.duration, f + delta))]));
      return { change: next(film, film.cues.map(cue => moved.has(cue.id) ? { ...cue, t: clock.takeAt(moved.get(cue.id)) } : cue)), times: [...moved.values()] };
    },
    drop(film, times) {
      const gone = new Set(shown(film).filter(({ f }) => near(times, f)).map(({ cue }) => cue.id));
      return gone.size ? next(film, film.cues.filter(cue => !gone.has(cue.id))) : null;
    },
    copy: (film, times) => shown(film).filter(({ f }) => near(times, f)).map(({ cue, f }) => ({ t: f, cue })),
    paste(film, items, delta) {
      const clock = clockOf(film);
      let id = freeCueId(film);
      const added = items.map(item => ({ ...item.cue, id: id++, t: clock.takeAt(Math.max(0, Math.min(clock.duration, item.t + delta))) }));
      return { change: next(film, [...(film.cues ?? []), ...added]), times: items.map(item => item.t + delta) };
    },
  };
}
