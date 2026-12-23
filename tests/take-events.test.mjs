import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecorder, parseReplay, sampleReplay, takeRecordedFramesJson } from '../src/replay.mjs';
import { createTakeTextCache } from '../src/take-autosave.mjs';
import { checkedTakeEvent, createTakeEventLog, normalizeTakeEvents, TAKE_EVENT_TYPES, TAKE_EVENT_VERSION } from '../src/take-events.mjs';
import { createTakeEventTap, deriveTakeEvents, takeEventRows } from '../src/take-event-sources.mjs';
import { createFootsteps } from '../src/step-sounds.mjs';
import { WEAPONS } from '../src/match.mjs';
import { takeTimeline } from '../src/utility.mjs';

const TICK = 1 / 128;
const GRENADE = WEAPONS.findIndex(weapon => weapon.category === 'Grenade');
const player = (fields = {}) => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, ...fields });
const recorder = () => createRecorder({ mapId: 'haven', tickRate: 128 });
const reopen = take => parseReplay(JSON.stringify(take), ['haven']);

test('a known event keeps its checked fields and any plain extra; numbers are rounded to a millimetre', () => {
  const row = checkedTakeEvent({ type: 'step', pos: [1.23456, 2, 3], data: { surface: 'wood', gain: 0.80001, foot: 'left', echo: 0.5, note: 'x' } }, 7);
  assert.deepEqual(row, { tick: 7, type: 'step', pos: [1.235, 2, 3], data: { surface: 'wood', gain: 0.8, foot: 'left', echo: 0.5, note: 'x' } });
  // A field that does not check out goes; one the event is useless without takes the event with it.
  assert.deepEqual(checkedTakeEvent({ type: 'step', pos: [0, 0, 0], data: { surface: 'wood', gain: 9, foot: 'both' } }, 0).data, { surface: 'wood' });
  assert.equal(checkedTakeEvent({ type: 'step', pos: [0, 0, 0], data: { gain: 1 } }, 0), null);
  assert.equal(checkedTakeEvent({ type: 'step', data: { surface: 'wood' } }, 0), null);
  assert.equal(checkedTakeEvent({ type: 'step', pos: [0, NaN, 0], data: { surface: 'wood' } }, 0), null);
  assert.equal(checkedTakeEvent({ type: 'Not a name', pos: [0, 0, 0] }, 0), null);
  assert.equal(checkedTakeEvent(null, 0), null);
});

test('an event of a type this build does not know survives, bounded to plain data', () => {
  const row = checkedTakeEvent({ type: 'flash', data: { actor: 2, near: [1, 2, { deep: [1] }], bad: () => 1, 'not a name': 1, long: 'a'.repeat(500) } }, 3);
  assert.deepEqual(row, { tick: 3, type: 'flash', data: { actor: 2, near: [1, 2, {}] } });
  assert.deepEqual(checkedTakeEvent({ type: 'chat', pos: [1, 2, 3], data: { text: 'hi', at: { x: 1 } } }, 0),
    { tick: 0, type: 'chat', pos: [1, 2, 3], data: { text: 'hi', at: { x: 1 } } });
  assert.equal('flash' in TAKE_EVENT_TYPES, false);
});

test('events travel with the take: recorded, saved, reopened and saved again', () => {
  const rec = recorder();
  const shared = { type: 'step', pos: [0, 0, 0], data: { surface: 'metal', gain: 0.8, foot: 'left' } };
  rec.capture(player(), [], {}, [shared, { type: 'flash', data: { strength: 0.5 } }]);
  shared.pos[0] = 99; // a caller may reuse its objects
  shared.data.surface = 'wood';
  rec.capture(player(), ['jump'], {});
  rec.capture(player(), [], {}, [{ type: 'bounce' }, { type: 'detonate', pos: [1, 1, 1], data: { id: 3, slot: 23 } }]);
  const take = rec.finish();
  const expected = { version: TAKE_EVENT_VERSION, rows: [
    { tick: 0, type: 'step', pos: [0, 0, 0], data: { surface: 'metal', gain: 0.8, foot: 'left' } },
    { tick: 0, type: 'flash', data: { strength: 0.5 } },
    { tick: 2, type: 'detonate', pos: [1, 1, 1], data: { id: 3, slot: 23 } }] };
  assert.deepEqual(take.takeEvents, expected);
  assert.deepEqual(take.events, [{ tick: 1, type: 'jump' }], 'the movement markers stay as they were');
  assert.deepEqual(reopen(take).takeEvents, expected);
  assert.deepEqual(reopen(reopen(take)).takeEvents, expected);
});

test('a take without events has no channel, and a channel that cannot be read never refuses the take', () => {
  const rec = recorder();
  for (let i = 0; i < 4; i++) rec.capture(player());
  const take = rec.finish();
  assert.equal('takeEvents' in take, false);
  const step = tick => ({ tick, type: 'step', pos: [0, 0, 0], data: { surface: 'wood' } });
  assert.equal('takeEvents' in reopen({ ...take, takeEvents: { version: TAKE_EVENT_VERSION + 1, rows: [step(0)] } }), false, 'made by a newer build');
  for (const value of [null, 3, 'x', [], { version: 1 }, { version: 1, rows: 5 }, { version: 1, rows: [] }]) {
    assert.equal('takeEvents' in reopen({ ...take, takeEvents: value }), false);
  }
  const mixed = reopen({ ...take, takeEvents: { version: 1, rows: [step(2.5), null, step(-1), step(3), step(4), { tick: 1 }, step(1), step('1')] } });
  assert.deepEqual(mixed.takeEvents.rows.map(row => row.tick), [1, 2.5, 3], 'sorted, inside the take');
  assert.equal(normalizeTakeEvents(undefined, 4), undefined);
});

test('the log counts at least the text its rows add, and stops at the cap for one tick', () => {
  const log = createTakeEventLog();
  log.add(0, Array.from({ length: 1000 }, () => ({ type: 'flash' })));
  const channel = log.finish();
  assert.equal(channel.rows.length, 256);
  assert.ok(log.textLength >= JSON.stringify(channel.rows).length - 2);
});

const bot = (id, fields = {}) => ({ id, x: id * 3, y: 0, z: 0, yaw: 0, pitch: 0, health: 100, alive: true, crouched: false, shot: false, ...fields });
const grenade = (fields = {}) => ({ id: 1, slot: 23, x: 0, y: 1.5, z: 0, vx: 5, vy: 3, vz: 0, age: 0, ...fields });

test('the tap reports steps, shots, impacts and deaths of the bots', () => {
  const tap = createTakeEventTap();
  const loadout = { bots: [bot(0), bot(1)], botTracers: [], health: 100 };
  const seen = [];
  const run = (tick, change = () => {}) => {
    tap.begin(tick, true);
    change();
    tap.watch(loadout, player(), [], null);
    seen.push(...tap.events.map(event => ({ tick, ...event })));
  };
  for (let tick = 0; tick < 128; tick++) run(tick, () => { loadout.bots[0].x += 5 * TICK; });
  const steps = seen.filter(event => event.type === 'step');
  assert.ok(steps.length === 2, `${steps.length} steps in 5 m`);
  assert.ok(steps.every(event => event.data.actor === 0 && event.data.surface === 'concrete' && event.pos[0] > 0));
  assert.deepEqual(new Set(steps.map(event => event.data.foot)), new Set(['left', 'right']));

  seen.length = 0;
  run(128, () => {
    loadout.botTracers = [{ from: [3, 1.6, 0], to: [9, 1, 0], impact: true, shooter: 1, impacts: [{ kind: 'wall', pos: [9, 1, 0], normal: [-1, 0, 0] }] }];
    tap.kill({ victimId: 0, weapon: 12 });
    Object.assign(loadout.bots[0], { health: 0, alive: false, deathZone: 'head', deathWallbang: true, deathYaw: 4 });
  });
  assert.deepEqual(seen.map(event => event.type), ['death', 'shot', 'impact']);
  const [death, shot, impact] = seen;
  assert.equal(death.data.actor, 0);
  assert.equal(death.data.zone, 'head');
  assert.equal(death.data.wallbang, true);
  assert.equal(death.data.by, 'player');
  assert.equal(death.data.weapon, 12);
  assert.ok(Math.abs(death.data.yaw - (4 - 2 * Math.PI)) < 1e-9);
  assert.deepEqual(shot, { tick: 128, type: 'shot', pos: [3, 1.6, 0], data: { actor: 1, to: [9, 1, 0], impact: true } });
  assert.deepEqual(impact, { tick: 128, type: 'impact', pos: [9, 1, 0], data: { actor: 1, kind: 'wall', normal: [-1, 0, 0] } });
  // The dead bot is not reported again.
  loadout.botTracers = [];
  seen.length = 0;
  run(129);
  assert.deepEqual(seen, []);
});

test('the tap follows a grenade from the hand to the end', () => {
  const tap = createTakeEventTap();
  const loadout = { bots: [], botTracers: [], health: 100 };
  const run = (tick, thrown) => { tap.begin(tick, true); tap.watch(loadout, player(), thrown, null); return tap.events.map(event => event.type); };
  const flying = grenade();
  assert.deepEqual(run(0, [flying]), ['throw']);
  Object.assign(flying, { vy: 2.9, x: 0.04, age: 0.01 });
  assert.deepEqual(run(1, [flying]), [], 'gravity is no bounce');
  Object.assign(flying, { vy: 1.2, vx: 2 });
  assert.deepEqual(run(2, [flying]), ['bounce']);
  Object.assign(flying, { vx: 0, vy: 0, vz: 0, restedAt: 1, age: 1 });
  assert.deepEqual(run(3, [flying]), ['bounce'], 'it comes to rest');
  flying.age = 2.2;
  assert.deepEqual(run(4, [flying]), []);
  assert.deepEqual(run(5, []), ['detonate']);
  assert.deepEqual(tap.events[0].data, { id: 1, slot: 23 });
  assert.deepEqual(run(6, [grenade({ id: 2 })]), ['throw']);
  assert.deepEqual(run(7, []), [], 'cleared by a new round, not set off');
});

test('the tap costs nothing while it is off and reports nothing that happened meanwhile', () => {
  const tap = createTakeEventTap();
  const loadout = { bots: [bot(0), bot(1)], botTracers: [], health: 100 };
  tap.begin(0, true); tap.watch(loadout, player(), [], null);
  const none = tap.events;
  tap.begin(1, false);
  tap.steps([{ kind: 'step', surface: 'wood', gain: 1, foot: 'left' }], player());
  tap.watch(null, null, null, null); // not even looked at
  assert.equal(tap.events, none, 'one shared empty list');
  Object.assign(loadout.bots[0], { health: 0, alive: false });
  tap.begin(2, true); tap.watch(loadout, player(), [], null);
  assert.deepEqual(tap.events, [], 'the bot died while nothing watched');
  tap.begin(3, true);
  tap.steps([{ kind: 'jump', surface: 'wood', gain: 1, foot: 'left' }], player({ x: 5 }));
  assert.deepEqual(tap.events, [{ type: 'jump', pos: [5, 0, 0], data: { surface: 'wood', gain: 1, foot: 'left' } }]);
  tap.watch({ ...loadout, health: 0, playerDeathZone: 'leg' }, player({ x: 5 }), [], null);
  assert.deepEqual(tap.events.at(-1), { type: 'death', pos: [5, 0, 0], data: { zone: 'leg' } });
});

test('what happens between two ticks is in the next one: a new round clears the smoke in the take too', () => {
  const tap = createTakeEventTap();
  const loadout = { bots: [], botTracers: [], health: 100 };
  const smoke = WEAPONS.findIndex(weapon => /smoke/i.test(weapon.name));
  const rec = recorder();
  const run = (tick, active, change = () => {}) => { tap.begin(tick, active); change(); tap.watch(loadout, player(), [], null); return tap.events; };
  for (let tick = 0; tick < 200; tick++) {
    if (tick === 128) tap.emit('clear'); // the key press of a restart comes between ticks
    rec.capture(player(), [], { health: 100, weapon: 0 }, run(tick, true, () => {
      if (tick === 10) tap.emit('detonate', [1, 0, 2], { id: 1, slot: smoke, seed: 5 });
    }));
  }
  const take = reopen(rec.finish());
  assert.deepEqual(take.takeEvents.rows.map(row => [row.tick, row.type]), [[10, 'detonate'], [128, 'clear']]);
  assert.equal(takeTimeline(takeEventRows(take), 128).effects[0].until, 1);
  // Nothing waits for a recording that starts later.
  tap.emit('clear');
  assert.deepEqual(run(200, false), []);
  assert.deepEqual(run(201, true), []);
});

test('a recording that starts while the player is dead or a grenade flies does not say it happened then', () => {
  const tap = createTakeEventTap();
  const loadout = { bots: [], botTracers: [], health: 0, playerDeathZone: 'head' };
  const flying = grenade({ age: 0.5 });
  tap.begin(0, true); tap.watch(loadout, player(), [flying], null);
  assert.deepEqual(tap.events, []);
  Object.assign(flying, { age: 0.51, vy: 4 });
  tap.begin(1, true); tap.watch(loadout, player(), [flying], null);
  assert.deepEqual(tap.events.map(event => event.type), ['bounce'], 'but it is followed from there');
});

/** A run with a jump in it, recorded the way the app does. */
function recordedRun() {
  const rec = recorder();
  const tap = createTakeEventTap();
  const footsteps = createFootsteps();
  const runner = player({ vx: 6 });
  for (let tick = 0; tick < 256; tick++) {
    tap.begin(tick, true);
    runner.x += runner.vx * TICK;
    const markers = tick === 100 ? ['jump'] : [];
    if (tick === 100) { runner.grounded = false; runner.vy = 7; }
    if (!runner.grounded) {
      runner.vy -= 20 * TICK;
      runner.y += runner.vy * TICK;
      if (runner.y <= 0) { runner.y = runner.vy = 0; runner.grounded = true; }
    }
    tap.steps(footsteps.update({ dt: TICK, player: runner, climbing: false, surfaces: null, walking: false, crouched: false, active: true,
      jumped: markers.length > 0 }), runner);
    rec.capture(runner, markers, { health: 100, weapon: 0 }, tap.events);
  }
  return rec.finish();
}

test('an old take gets the same steps, jumps and landings from its movement', () => {
  const take = reopen(recordedRun());
  const kinds = take.takeEvents.rows.map(row => row.type);
  assert.equal(kinds.filter(kind => kind === 'jump').length, 1);
  assert.equal(kinds.filter(kind => kind === 'land').length, 1);
  assert.ok(kinds.filter(kind => kind === 'step').length >= 3);
  assert.equal(takeEventRows(take), take.takeEvents.rows, 'a take with a channel is read from it');
  const { takeEvents, ...old } = take;
  const derived = takeEventRows(old);
  assert.deepEqual(derived.map(row => [row.tick, row.type, row.data.surface, row.data.foot]),
    takeEvents.rows.map(row => [row.tick, row.type, row.data.surface, row.data.foot]));
  assert.equal(takeEventRows(old), derived, 'worked out once');
  const surfaces = { cells: new Map() };
  const known = takeEventRows(old, surfaces);
  assert.notEqual(known, derived, 'again for a map that says what the floor is made of');
  assert.equal(takeEventRows(old), known, 'and whoever does not care gets those');
});

test('an old take whose player fell out of the map has no landing where he was put back', () => {
  const rec = recorder();
  for (let i = 0; i < 40; i++) rec.capture(player({ y: 20 - i * 0.2, vy: -25, grounded: false }), [], { health: 100 });
  for (let i = 0; i < 5; i++) rec.capture(player({ x: 30, y: 60 }), [], { health: 100 });
  const old = reopen(rec.finish());
  assert.equal('takeEvents' in old, false);
  assert.deepEqual(takeEventRows(old), []);
  const landed = recorder();
  for (let i = 0; i < 40; i++) landed.capture(player({ y: (39 - i) * 0.2, vy: -25, grounded: i === 39 }), [], { health: 100 });
  assert.deepEqual(takeEventRows(reopen(landed.finish())).map(row => row.type), ['land']);
});

test('an old take tells who shot, who died and what was thrown', () => {
  const rec = recorder();
  const row = (health, shot = false) => [2, 0, 0, 0, 0, health, shot];
  rec.capture(player(), [], { health: 100, bots: [row(100)] });
  rec.capture(player(), [], { health: 100, bots: [row(100, true)], thrownGrenades: [{ id: 4, slot: GRENADE, x: 0, y: 1, z: 0, age: 0 }] });
  rec.capture(player(), [], { health: 100, bots: [row(0)], botDeathZones: ['head'], thrownGrenades: [{ id: 4, slot: GRENADE, x: 1 / 128, y: 1, z: 0, age: 2.19 }] });
  rec.capture(player(), [], { health: 0, bots: [row(0)], botDeathZones: ['head'], deathZone: 'body' });
  const rows = deriveTakeEvents(reopen(rec.finish()));
  assert.deepEqual(rows.map(event => [event.tick, event.type, event.data.actor]),
    [[1, 'shot', 0], [1, 'throw', undefined], [2, 'death', 0], [3, 'death', undefined], [3, 'detonate', undefined]]);
  assert.equal(rows[2].data.zone, 'head');
  assert.ok(Math.abs(rows[1].data.vel[0] - 1) < 0.03);
});

test('review draws the bots\' bullets and marks a new take recorded, and older takes as before', () => {
  const rec = recorder();
  const combat = { health: 100, weapon: 0, bots: [[2, 0, 0, 0, 0, 100, true]] };
  const world = [{ type: 'shot', pos: [2, 1.6, 0], data: { actor: 0, to: [0, 1, 0], impact: true } },
    { type: 'impact', pos: [0, 1, 0], data: { actor: 0, kind: 'wall', normal: [1, 0, 0] } }];
  rec.capture(player(), [], combat, world);
  for (let i = 0; i < 60; i++) rec.capture(player(), [], { ...combat, bots: [[2, 0, 0, 0, 0, 100, false]] });
  rec.capture(player({ teleport: true }), [], { ...combat, bots: [[2, 0, 0, 0, 0, 100, false]] });
  const take = reopen(rec.finish());
  const early = sampleReplay(take, 0.05);
  assert.equal(early.tracers.length, 1);
  assert.deepEqual({ ...early.tracers[0], age: 0 }, { start: [2, 1.6, 0], end: [0, 1, 0], impact: true, shooter: 0, age: 0 });
  assert.ok(Math.abs(early.tracers[0].age - 0.05) < 1e-9);
  assert.deepEqual({ ...early.impacts[0], age: 0 }, { pos: [0, 1, 0], kind: 'wall', normal: [1, 0, 0], age: 0 });
  assert.equal(sampleReplay(take, 0.4).tracers, undefined, 'a tracer is short');
  assert.equal(sampleReplay(take, 0.4).impacts.length, 1, 'its mark stays');
  assert.equal(sampleReplay(take, 61 / 128).impacts, undefined, 'until the next cut');
  const { takeEvents, ...old } = take;
  assert.equal(sampleReplay(old, 0.05).tracers, undefined);
  assert.equal(sampleReplay(old, 0.05).impacts, undefined);
});

test('the text written while recording holds the events, and they count toward the size limit', () => {
  const rec = createRecorder({ mapId: 'haven', tickRate: 128, keepText: true });
  const world = [{ type: 'step', pos: [1, 0, 0], data: { surface: 'wood', gain: 0.8 } }];
  for (let i = 0; i < 20; i++) rec.capture(player(), [], { health: 100, weapon: 0 }, i % 5 === 0 ? world : []);
  const take = rec.finish();
  const cache = createTakeTextCache({ framesJson: takeRecordedFramesJson });
  const saved = parseReplay(cache.text(take, undefined), ['haven']);
  assert.equal(saved.takeEvents.rows.length, 4);
  assert.deepEqual(saved, reopen(take));

  const small = events => {
    const limited = createRecorder({ mapId: 'haven', tickRate: 128, keepText: true, maxTextLength: 4000 });
    while (!limited.full) limited.capture(player(), [], { health: 100, weapon: 0 }, events);
    const kept = limited.finish();
    assert.ok(JSON.stringify(kept).length < 4600);
    return kept.frames.length;
  };
  assert.ok(small(world) < small([]));
});
