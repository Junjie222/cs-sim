// What an actor does: a stretch of somebody's movement and shooting, taken out of a take so it can be played by an actor at another time,
// in another place, faster or backwards. It is a small take of one person (`frames`, `takeEvents`), so sampleReplay reads it and the
// actor is drawn and heard exactly like the recorded player: the same gait, shots, deaths and grenades, and no motion that was not there.
//
//   performanceOf(replay, who)      of the open take itself, made when it is first asked for and kept as long as the take
//   packPerformance(performance)    how a film keeps one of another take: 30 bytes a tick, and what happened as plain rows
//   openPerformance(packed)         back again, once per packed one
//
// `who` is 'player' or a bot's number.
import { TICK_RATE } from './movement.mjs';
import { checkedTakeEvent } from './take-events.mjs';
import { takeEventRows } from './take-event-sources.mjs';
import { takeKills } from './kill-feed.mjs';

const BYTES = 30;
const NO_WEAPON = 255;
const FLAGS = ['grounded', 'crouched', 'ladder', 'walk', 'jumpKey', 'shot', 'reloading', 'equip', 'secondaryShot', 'unsilenced', 'teleport', 'eased', 'gone'];
const KEY_WALK = 64, KEY_JUMP = 16;
const JUMPS = new Set(['jump', 'bhop', 'jumpbug', 'edgejump']);
const BOT_JUMP = 3.5, BOT_SPEED = 8;
/** What of a take's event channel belongs to one person. */
const OWN_ROWS = new Set(['step', 'land', 'jump', 'ladder', 'death', 'throw', 'bounce', 'detonate', 'pin', 'melee']);
/** The longest stretch one packed performance holds, and all of a film's together. */
export const MAX_PERFORMANCE_SECONDS = 180;
export const MAX_PACKED_SECONDS = 900;

const round = value => Math.round(value * 1000) / 1000;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

const kept = new WeakMap();
/** The performance of `who` in a take, or null when there is nobody. The answer is the same object every time. */
export function performanceOf(replay, who = 'player') {
  if (!replay?.frames?.length) return null;
  let rows = kept.get(replay);
  if (!rows) kept.set(replay, rows = new Map());
  if (!rows.has(who)) rows.set(who, extract(replay, who));
  return rows.get(who);
}

function playerFrames({ frames }) {
  return frames.map((frame, tick) => {
    const { x, y, z, vx, vy, vz, yaw, pitch, grounded, crouched, eyeY, stanceBlend, ladder, ladderYaw, weapon, health, shot, reloading, equip, secondaryShot, unsilenced, teleport, tracer } = frame;
    const dies = health === 0 && (tick === 0 || frames[tick - 1].health !== 0);
    return { x, y, z, vx, vy, vz, yaw, pitch, grounded, crouched, keys: (frame.keys ?? 0) & (KEY_WALK | KEY_JUMP), health: health ?? 100,
      ...(eyeY !== undefined && { eyeY }), ...(stanceBlend !== undefined && { stanceBlend }), ...(Number.isInteger(weapon) && { weapon }),
      ...(ladder && { ladder, ...(ladderYaw !== undefined && { ladderYaw }) }), shot: Boolean(shot), ...(reloading && { reloading }), ...(equip && { equip }),
      ...(secondaryShot && { secondaryShot }), ...(unsilenced && { unsilenced }), ...(teleport && { teleport }), ...(tracer && { tracer }),
      ...(dies && { deathZone: frame.deathZone, deathYaw: frame.deathYaw, deathPitch: frame.deathPitch, deathPoint: frame.deathPoint }) };
  });
}

// A bot's row says where he is and whether he fired. His speed is how far he got over a twentieth of a second, as the take's own bots have it.
function botFrames({ frames, tickRate }, bot) {
  if (!frames.some(frame => frame.bots?.[bot])) return null;
  const reach = Math.max(1, Math.round(tickRate * 0.05));
  const alive = tick => frames[tick]?.bots?.[bot]?.[5] > 0;
  const joins = tick => alive(tick) && alive(tick - 1) && !frames[tick].teleport &&
    Math.hypot(frames[tick].bots[bot][0] - frames[tick - 1].bots[bot][0], frames[tick].bots[bot][2] - frames[tick - 1].bots[bot][2]) <= BOT_JUMP;
  let place = frames.find(frame => frame.bots?.[bot]).bots[bot];
  let stance = null;
  return frames.map((frame, tick) => {
    const row = frame.bots?.[bot];
    const crouched = Boolean((frame.botCrouch ?? 0) >> bot & 1);
    if (row) place = row;
    const [x, y, z, yaw, pitch, health, fired] = place;
    let vx = 0, vz = 0;
    if (row && health > 0) {
      let first = tick, last = tick;
      while (tick - first < reach && joins(first)) first--;
      while (last - tick < reach && joins(last + 1)) last++;
      if (last > first) {
        const from = frames[first].bots[bot], to = frames[last].bots[bot], seconds = (last - first) / tickRate;
        vx = (to[0] - from[0]) / seconds;
        vz = (to[2] - from[2]) / seconds;
        if (Math.hypot(vx, vz) > BOT_SPEED) vx = vz = 0;
      }
    }
    const cut = tick > 0 && health > 0 && !joins(tick);
    const target = Number(crouched);
    stance = stance === null || cut ? target : stance + (target - stance) * (1 - Math.exp(-(target > stance ? 19 : 15) / tickRate));
    const dies = row && health === 0 && (tick === 0 || alive(tick - 1));
    return { x, y, z, vx, vy: 0, vz, yaw, pitch: pitch ?? 0, grounded: true, crouched, stanceBlend: Math.abs(stance - target) < 1e-3 ? target : stance, keys: 0, health: row ? health : 100,
      ...(Number.isInteger(frame.botWeapon) && { weapon: frame.botWeapon }), shot: Boolean(row && fired && health > 0), ...(cut && { teleport: true }), ...(!row && { gone: true }),
      ...(dies && { deathZone: frame.botDeathZones?.[bot], deathYaw: frame.botDeathYaws?.[bot] ?? undefined, deathPitch: frame.botDeathPitches?.[bot] ?? undefined, deathPoint: frame.botDeathPoints?.[bot] ?? undefined }) };
  });
}

function extract(replay, who) {
  const bot = who === 'player' ? undefined : who;
  const frames = bot === undefined ? playerFrames(replay) : botFrames(replay, bot);
  if (!frames) return null;
  const rows = [];
  // The blast of his own grenade tears smoke open at the same place and tick.
  const blasts = new Set();
  for (const { tick, type, pos, data } of takeEventRows(replay)) {
    if (type === 'carve') { if (blasts.has(`${tick}|${pos}`)) rows.push({ tick, type, pos, data }); continue; }
    if (data?.actor !== bot) {
      // Whom he hit is kept for the sound of it, and nothing else of anybody else's.
      if (!(type === 'hit' && (bot === undefined ? data?.by === 'player' : data?.shooter === bot))) continue;
      rows.push({ tick, type, pos, data: { ...data, actor: undefined, by: undefined, shooter: undefined } });
      continue;
    }
    if (type === 'shot' && bot !== undefined) {
      const frame = frames[Math.min(frames.length - 1, Math.round(tick))];
      if (data?.to) frame.tracer ??= { start: pos, end: data.to, impact: Boolean(data.impact) };
      frame.shot = true;
    } else if (type === 'impact' && bot !== undefined) {
      const frame = frames[Math.min(frames.length - 1, Math.round(tick))];
      const { actor, player, ...hit } = data;
      if (frame.tracer && (!['blood', 'bloodfloor'].includes(hit.kind) || (hit.tile !== undefined && hit.size > 0 && hit.spin !== undefined && hit.normal))) (frame.tracer.impacts ??= []).push({ pos, ...hit });
    } else if (OWN_ROWS.has(type)) {
      if (type === 'detonate') blasts.add(`${tick}|${pos}`);
      rows.push({ tick, type, pos, data: { ...data, actor: undefined } });
    }
  }
  // Whose the grenades in the air are is said by the throw. Takes from before the channel had only the player throwing.
  const thrown = new Map();
  for (const { type, data } of takeEventRows(replay)) if (type === 'throw') thrown.set(data.id, data.actor);
  for (const [tick, { thrownGrenades }] of replay.frames.entries()) {
    const own = thrownGrenades?.filter(({ id }) => (thrown.has(id) ? thrown.get(id) : undefined) === bot);
    if (own?.length) frames[tick].thrownGrenades = own;
  }
  const kills = bot === undefined ? takeKills(replay).map(({ t, bot: victim, ...kill }) => ({ ...kill, victim, tick: Math.round(t * replay.tickRate) })) : [];
  return finished({ tickRate: replay.tickRate, frames, rows, jumps: bot === undefined ? replay.events.filter(({ type }) => JUMPS.has(type)).map(({ tick }) => tick) : [], kills,
    agentCode: bot === undefined ? replay.agentCode : undefined, opens: bot === undefined });
}

/** The shape sampleReplay and the sound cues read. `opens`: it starts where its take does, so the weapon is drawn there. */
function finished({ tickRate, frames, rows, jumps, kills, agentCode, opens = false }) {
  return { tickRate, frames, events: jumps.map(tick => ({ tick, type: 'jump' })), takeEvents: { version: 1, rows }, kills, steadyAir: true, opens, ...(agentCode && { agentCode }) };
}
export const performanceSeconds = performance => (performance.frames.length - 1) / performance.tickRate;

/** Ticks `from` to `to` of a performance as one of its own. */
export function cutPerformance(performance, from, to) {
  const first = clamp(Math.round(from), 0, performance.frames.length - 2), last = clamp(Math.round(to), first + 1, performance.frames.length - 1);
  const inside = ({ tick }) => tick >= first && tick <= last;
  const moved = row => ({ ...row, tick: row.tick - first });
  return finished({ ...performance, frames: performance.frames.slice(first, last + 1), rows: performance.takeEvents.rows.filter(inside).map(moved),
    jumps: performance.events.filter(inside).map(({ tick }) => tick - first), kills: performance.kills.filter(inside).map(moved), opens: performance.opens && first === 0 });
}

// ── Kept in a film ──
const toBase64 = bytes => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const fromBase64 = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));

/** A performance as plain data for the film: { rate, count, data, shots, rows, jumps, kills, flights, falls }. */
export function packPerformance(performance) {
  const { frames, tickRate } = performance;
  const view = new DataView(new ArrayBuffer(frames.length * BYTES));
  const shots = [], falls = [], flights = new Map();
  frames.forEach((frame, tick) => {
    let at = tick * BYTES;
    for (const name of ['x', 'y', 'z']) { view.setFloat32(at, frame[name], true); at += 4; }
    for (const name of ['vx', 'vy', 'vz']) { view.setInt16(at, clamp(Math.round(frame[name] * 200), -32767, 32767), true); at += 2; }
    for (const name of ['yaw', 'pitch']) { view.setInt16(at, Math.round(wrap(frame[name]) / Math.PI * 32767), true); at += 2; }
    view.setUint8(at++, frame.eyeY === undefined ? 0 : clamp(Math.round((frame.eyeY - frame.y) * 100), 1, 255));
    view.setUint8(at++, Math.round((frame.stanceBlend ?? Number(frame.crouched)) * 255));
    const on = { ...frame, walk: frame.keys & KEY_WALK, jumpKey: frame.keys & KEY_JUMP, eased: frame.stanceBlend !== undefined };
    view.setUint16(at, FLAGS.reduce((bits, name, bit) => on[name] ? bits | 1 << bit : bits, 0), true); at += 2;
    view.setUint8(at++, frame.weapon ?? NO_WEAPON);
    view.setUint8(at++, clamp(Math.ceil(frame.health), 0, 100));
    view.setInt16(at, frame.ladderYaw === undefined ? -32768 : Math.round(wrap(frame.ladderYaw) / Math.PI * 32767), true);
    if (frame.tracer) {
      const { start, end, impact, impacts } = frame.tracer;
      shots.push([tick, start.map(round), end.map(round), Number(Boolean(impact)), ...(impacts?.length ? [impacts] : [])]);
    }
    if (frame.deathZone || Number.isFinite(frame.deathYaw)) falls.push([tick, frame.deathZone ?? null, frame.deathYaw ?? null, frame.deathPitch ?? null, frame.deathPoint ?? null]);
    for (const { id, slot, x, y, z, age, restedAt } of frame.thrownGrenades ?? []) {
      if (!flights.has(id)) flights.set(id, { id, slot, tick, points: [] });
      flights.get(id).points.push(round(x), round(y), round(z), round(age), round(restedAt ?? -1));
    }
  });
  return { rate: tickRate, count: frames.length, data: toBase64(new Uint8Array(view.buffer)), ...(shots.length && { shots }), ...(falls.length && { falls }),
    ...(performance.takeEvents.rows.length && { rows: performance.takeEvents.rows.map(({ tick, type, pos, data }) => [tick, type, pos, data]) }),
    ...(performance.events.length && { jumps: performance.events.map(({ tick }) => tick) }), ...(performance.kills.length && { kills: performance.kills }),
    ...(flights.size && { flights: [...flights.values()].map(({ id, slot, tick, points }) => [id, slot, tick, points]) }),
    ...(performance.agentCode && { agentCode: performance.agentCode }), ...(performance.opens && { opens: true }) };
}

const opened = new WeakMap();
export function openPerformance(packed) {
  if (!opened.has(packed)) opened.set(packed, unpack(packed));
  return opened.get(packed);
}
function unpack({ rate, count, data, shots = [], falls = [], rows = [], jumps = [], kills = [], flights = [], agentCode, opens }) {
  const bytes = fromBase64(data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames = Array.from({ length: count }, (_, tick) => {
    let at = tick * BYTES;
    const frame = {};
    for (const name of ['x', 'y', 'z']) { frame[name] = view.getFloat32(at, true); at += 4; }
    for (const name of ['vx', 'vy', 'vz']) { frame[name] = view.getInt16(at, true) / 200; at += 2; }
    for (const name of ['yaw', 'pitch']) { frame[name] = view.getInt16(at, true) / 32767 * Math.PI; at += 2; }
    const eye = view.getUint8(at++), stance = view.getUint8(at++) / 255, bits = view.getUint16(at, true);
    at += 2;
    const weapon = view.getUint8(at++), health = view.getUint8(at++), ladderYaw = view.getInt16(at, true);
    const on = name => (bits >> FLAGS.indexOf(name) & 1) === 1;
    if (eye) frame.eyeY = frame.y + eye / 100;
    if (on('eased')) frame.stanceBlend = stance;
    frame.grounded = on('grounded');
    frame.crouched = on('crouched');
    frame.shot = on('shot');
    frame.keys = (on('walk') ? KEY_WALK : 0) | (on('jumpKey') ? KEY_JUMP : 0);
    for (const name of ['ladder', 'reloading', 'equip', 'secondaryShot', 'unsilenced', 'teleport', 'gone']) if (on(name)) frame[name] = true;
    if (weapon !== NO_WEAPON) frame.weapon = weapon;
    frame.health = health;
    if (ladderYaw !== -32768) frame.ladderYaw = ladderYaw / 32767 * Math.PI;
    return frame;
  });
  for (const [tick, start, end, impact, impacts] of shots) if (frames[tick]) frames[tick].tracer = { start, end, impact: Boolean(impact), ...(impacts && { impacts }) };
  for (const [tick, deathZone, deathYaw, deathPitch, deathPoint] of falls) if (frames[tick]) Object.assign(frames[tick], { deathZone: deathZone ?? undefined, deathYaw: deathYaw ?? undefined, deathPitch: deathPitch ?? undefined, deathPoint: deathPoint ?? undefined });
  for (const [id, slot, tick, points] of flights) for (let i = 0; i * 5 < points.length; i++) {
    const [x, y, z, age, restedAt] = points.slice(i * 5, i * 5 + 5);
    if (frames[tick + i]) (frames[tick + i].thrownGrenades ??= []).push({ id, slot, x, y, z, age, ...(restedAt >= 0 && { restedAt }) });
  }
  return finished({ tickRate: rate, frames, rows: rows.map(([tick, type, pos, data]) => ({ tick, type, pos, data })), jumps, kills, agentCode, opens });
}

const point = value => Array.isArray(value) && value.length === 3 && value.every(part => Number.isFinite(part) && Math.abs(part) < 1e5);
const checked = new WeakSet();
/** A packed performance out of a saved film, checked, or null. One that was checked before is handed back as it is. */
export function normalizePacked(value) {
  if (!value || typeof value !== 'object') return null;
  if (checked.has(value)) return value;
  const { rate, count, data } = value;
  if (!Number.isInteger(rate) || rate < 16 || rate > 256 || !Number.isInteger(count) || count < 2 || count > MAX_PERFORMANCE_SECONDS * rate + 1 ||
    typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null;
  let bytes;
  try { bytes = fromBase64(data); } catch { return null; }
  if (bytes.length !== count * BYTES) return null;
  const view = new DataView(bytes.buffer);
  for (let tick = 0; tick < count; tick++) for (let axis = 0; axis < 3; axis++) if (!(Math.abs(view.getFloat32(tick * BYTES + axis * 4, true)) < 1e5)) return null;
  const inside = tick => Number.isInteger(tick) && tick >= 0 && tick < count;
  const list = (rows, test, limit = 20000) => Array.isArray(rows) ? rows.filter(test).slice(0, limit) : [];
  const shots = list(value.shots, row => Array.isArray(row) && inside(row[0]) && point(row[1]) && point(row[2]))
    .map(([tick, start, end, impact, impacts]) => [tick, start, end, Number(Boolean(impact)), ...(Array.isArray(impacts) ? [impacts.map(({ pos, ...hit } = {}) => checkedTakeEvent({ type: 'impact', pos, data: hit }, tick)).filter(Boolean).map(({ pos, data: hit }) => ({ pos, ...hit }))] : [])]);
  const falls = list(value.falls, row => Array.isArray(row) && inside(row[0])).map(([tick, zone, yaw, pitch, at]) =>
    [tick, ['head', 'body', 'leg'].includes(zone) ? zone : null, Number.isFinite(yaw) ? yaw : null, Number.isFinite(pitch) ? pitch : null, Array.isArray(at) && at.every(Number.isFinite) ? at.slice(0, 3) : null]);
  const rows = list(value.rows, row => Array.isArray(row) && Number.isFinite(row[0]) && row[0] >= 0 && row[0] < count)
    .map(([tick, type, pos, fields]) => checkedTakeEvent({ type, pos, data: fields }, tick)).filter(Boolean).map(({ tick, type, pos, data: fields }) => [tick, type, pos, ...(fields ? [fields] : [])]);
  const flights = list(value.flights, row => Array.isArray(row) && Number.isInteger(row[0]) && Number.isInteger(row[1]) && inside(row[2]) && Array.isArray(row[3]) && row[3].length % 5 === 0 && row[3].every(Number.isFinite), 200);
  const jumps = list(value.jumps, inside);
  const kills = list(value.kills, kill => kill && inside(kill.tick), 500);
  const result = { rate, count, data, ...(shots.length && { shots }), ...(falls.length && { falls }), ...(rows.length && { rows }), ...(jumps.length && { jumps }), ...(kills.length && { kills }),
    ...(flights.length && { flights }), ...(typeof value.agentCode === 'string' && /^\w{1,24}$/.test(value.agentCode) && { agentCode: value.agentCode }), ...(value.opens === true && { opens: true }) };
  checked.add(result);
  return result;
}

// ── A walk ──
const GAIT_SHARE = { run: 1, walk: 0.52, crouch: 0.34 };
export const GAITS = Object.freeze({ run: 'Run', walk: 'Walk', crouch: 'Crouch' });
const UNIT = 0.0254;
const RUN_UNITS = 225;
const ROUTE_RATE = 64;
const START_SECONDS = 0.35;
const TURN_RATE = 9;
/** Metres a second of a gait with the gun out. */
export const gaitSpeed = gait => RUN_UNITS * UNIT * (GAIT_SHARE[gait] ?? 1);

// The way through the clicked points, a point every 10 cm: { x, y, z, d (metres so far), point (the last clicked one passed) }.
function wayThrough(points, floor) {
  const rows = [];
  let d = 0;
  const put = (x, y, z, index) => {
    const height = floor?.(x, y, z) ?? y;
    const last = rows.at(-1);
    if (last) { const step = Math.hypot(x - last.x, z - last.z); if (step < 1e-4) return; d += step; }
    rows.push({ x, y: height, z, d, point: index });
  };
  put(points[0].x, points[0].y, points[0].z, 0);
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] ?? p2;
    const length = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const steps = Math.max(1, Math.ceil(length / 0.1));
    // Rounded at the corners and never far from the straight line: the tangents are a third of a Catmull-Rom's.
    const tangent = (a, b, c) => ({ x: (c.x - a.x) * 0.5, z: (c.z - a.z) * 0.5, room: Math.min(1, length / Math.max(1e-6, Math.hypot(c.x - a.x, c.z - a.z) * 0.5)) });
    const m1 = tangent(p0, p1, p2), m2 = tangent(p1, p2, p3);
    for (let s = 1; s <= steps; s++) {
      const u = s / steps, u2 = u * u, u3 = u2 * u;
      const h0 = 2 * u3 - 3 * u2 + 1, h1 = u3 - 2 * u2 + u, h2 = 1 - h0, h3 = u3 - u2;
      const along = axis => h0 * p1[axis] + h1 * m1[axis] * m1.room + h2 * p2[axis] + h3 * m2[axis] * m2.room;
      put(along('x'), p1.y + (p2.y - p1.y) * u, along('z'), s === steps ? i + 1 : i);
    }
  }
  return rows;
}

/**
 * Somebody going along `points` [{ x, y, z, gait, wait }] on the real gait clips: a gait holds from its point on and `wait` stands there for
 * so many seconds. `floor(x, y, z)` finds the ground under the way, for stairs and slopes. It speeds up and slows down as a player does.
 */
export function routePerformance({ points, weapon }, floor = null) {
  const way = wayThrough(points, floor);
  const total = way.at(-1).d;
  // Where the feet stop: at a wait and at the end.
  const marks = points.map((_, index) => way.find(row => row.point === index)?.d ?? total);
  const gaitAt = metres => { let gait = 'run'; for (const [i, { gait: own }] of points.entries()) { if (marks[i] > metres + 1e-6) break; if (own) gait = own; } return gait; };
  const stops = points.map((row, i) => ({ d: marks[i], wait: row.wait > 0 ? row.wait : 0 })).filter(({ wait }, i) => wait || i === points.length - 1);
  const frames = [];
  const dt = 1 / ROUTE_RATE;
  let d = 0, speed = 0, row = 0, waited = 0, stop = 0, stance = Number(points[0].gait === 'crouch'), before = null, yaw = null;
  const limit = MAX_PERFORMANCE_SECONDS * ROUTE_RATE;
  while (frames.length < limit) {
    while (stop < stops.length && d >= stops[stop].d - 1e-3 && waited >= stops[stop].wait) { stop++; waited = 0; }
    while (row < way.length - 2 && way[row + 1].d <= d) row++;
    const a = way[row], b = way[row + 1] ?? a;
    const u = b.d > a.d ? clamp((d - a.d) / (b.d - a.d), 0, 1) : 0;
    const x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u, z = a.z + (b.z - a.z) * u;
    const gait = gaitAt(d), crouched = gait === 'crouch';
    if (b !== a) {
      const heading = Math.atan2(-(b.x - a.x), -(b.z - a.z));
      yaw = yaw === null ? heading : yaw + wrap(heading - yaw) * (1 - Math.exp(-TURN_RATE * dt));
    }
    const target = Number(crouched);
    stance += (target - stance) * (1 - Math.exp(-(target > stance ? 19 : 15) * dt));
    if (Math.abs(stance - target) < 1e-3) stance = target;
    frames.push({ x, y, z, vx: before ? (x - before.x) / dt : 0, vy: 0, vz: before ? (z - before.z) / dt : 0, yaw: wrap(yaw ?? 0), pitch: 0, grounded: true, crouched, stanceBlend: stance,
      keys: gait === 'walk' ? KEY_WALK : 0, health: 100, shot: false, ...(Number.isInteger(weapon) && { weapon }) });
    before = { x, z };
    if (stop >= stops.length) break;
    const left = stops[stop].d - d;
    if (left <= 1e-3) { speed = 0; waited += dt; continue; }
    const top = gaitSpeed(gait), step = top / START_SECONDS * dt;
    // As fast as still stops in time.
    speed = Math.min(top, speed + step, Math.max(0.15, Math.sqrt(2 * top / START_SECONDS * left)));
    d = Math.min(stops[stop].d, d + speed * dt);
  }
  while (frames.length < 2) frames.push({ ...frames.at(-1), vx: 0, vz: 0 });
  const performance = finished({ tickRate: ROUTE_RATE, frames, rows: [], jumps: [], kills: [] });
  // The feet are heard: the same trackers that read an old take's movement (take-event-sources.mjs).
  performance.takeEvents = { version: 1, rows: takeEventRows({ frames, tickRate: ROUTE_RATE, events: [] }).map(({ tick, type, pos, data }) => ({ tick, type, pos, data })) };
  return performance;
}
/** Somebody who only stands (or crouches) there, for two ticks. */
export function standingPerformance({ x, y, z, yaw = 0, crouch = false }) {
  const frame = { x, y, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, grounded: true, crouched: crouch, stanceBlend: Number(crouch), keys: 0, health: 100, shot: false };
  return finished({ tickRate: TICK_RATE, frames: [frame, { ...frame }], rows: [], jumps: [], kills: [] });
}
