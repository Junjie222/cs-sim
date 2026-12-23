import assert from 'node:assert/strict';
import test from 'node:test';
import { createMatch, createPracticeRange, placePracticeBot, sightClear, stepMatch, stepPracticeRange } from '../src/match.mjs';
import { SOURCE_UNITS_PER_METER as U, TICK, stepThrownGrenade, throwGrenade } from '../src/movement.mjs';
import { checkedTakeEvent } from '../src/take-events.mjs';
import { fillSmoke, smokeArrives, smokeAt, smokeFront, smokeOnLine, bakeSmokeVolume, SMOKE_CELL, SMOKE_END, SMOKE_LIFE, SMOKE_RADIUS } from '../src/utility-smoke.mjs';
import { addToTimeline, blastDamage, blastHit, blindSeconds, burnDamage, burnsAt, cameraShake, carryOver, carvesAt, createTimeline, decoyShots,
  effectsAt, fireEnds, fireFlames, fireSeconds, flashHit, forgetBefore, grenadeGoesOff, groundedBodies, playerBlind, predictFlight, seeded,
  smokeBlocks, spreadFire, takeTimeline, throwStrength, timelineActive, whiteness, whiteSeconds, BULLET_CARVE, HE_CARVE, DECOY, DECOY_LIFE, FIRE_RADIUS, FLASH,
  HE, HE_RADIUS, INCENDIARY, MOLOTOV, SMOKE } from '../src/utility.mjs';
import { createLiveUtility, createThrowHold } from '../src/utility-live.mjs';

const ground = { x: 0, y: -0.5, z: 0, w: 60, h: 1, d: 60 };
const open = { solids: [ground] };
const player = (over = {}) => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, ...over });
const thrown = (map, slot, { aim = { yaw: 0, pitch: 0 }, strength = 1, from = player() } = {}) => throwGrenade(map, 1, slot, from, from.y + 1.62, aim, strength);
const speedOf = grenade => Math.hypot(grenade.vx, grenade.vy, grenade.vz) * U;
const detonation = (slot, over = {}, pos = [0, 0, 0]) => ({ type: 'detonate', pos, data: { id: 1, slot, seed: 12345, ...over } });

function fly(map, grenade) {
  while (!grenadeGoesOff(grenade) && grenade.age < 12) stepThrownGrenade(grenade, map);
  return grenade;
}

test('left, both and right button throw at CS2 speeds, on top of the running speed', () => {
  assert.deepEqual([throwStrength(true, false), throwStrength(true, true), throwStrength(false, true)], [1, 0.5, 0]);
  assert.ok(Math.abs(speedOf(thrown(open, HE)) - 675) < 0.01);
  assert.ok(Math.abs(speedOf(thrown(open, HE, { strength: 0.5 })) - 675 * 0.65) < 0.01);
  assert.ok(Math.abs(speedOf(thrown(open, HE, { strength: 0 })) - 675 * 0.3) < 0.01);
  const still = thrown(open, HE), running = thrown(open, HE, { from: player({ vz: -5, vy: 3 }) });
  assert.ok(Math.abs(running.vz - still.vz + 6.25) < 1e-9 && Math.abs(running.vy - still.vy - 3.75) < 1e-9);
});

test('letting go of one button just before the other still throws halfway', () => {
  const hold = createThrowHold();
  assert.equal(hold.step(true, false, TICK), 1);
  for (let n = 0; n < 128; n++) hold.step(true, true, TICK);
  assert.equal(hold.strength, 0.5);
  for (let n = 0; n < 6; n++) hold.step(true, false, TICK); // 47 ms
  hold.step(false, false, TICK);
  assert.ok(hold.strength > 0.5 && hold.strength < 0.57, `${hold.strength}`);
  assert.equal(hold.step(false, true, TICK), 0, 'a new pull starts at its own strength');
});

test('an HE and a flashbang go off 1.625 s after the throw, a smoke and a decoy once they lie still', () => {
  for (const slot of [HE, FLASH]) assert.ok(Math.abs(fly(open, thrown(open, slot)).age - 1.625) < 2 * TICK);
  const smoke = fly(open, thrown(open, SMOKE, { strength: 0 }));
  assert.ok(smoke.restedAt !== undefined && smoke.age >= 1.5 && smoke.age < 5, `${smoke.age}`);
  assert.ok(Math.abs(smoke.y) < 0.01, 'on the floor');
  assert.ok(fly(open, thrown(open, DECOY)).restedAt !== undefined);
});

test('a molotov breaks on the first floor it touches, never on a wall, and bursts after two seconds in the air', () => {
  const wall = { solids: [ground, { x: 0, y: 2, z: -3, w: 10, h: 4, d: 0.5 }] };
  const grenade = fly(wall, thrown(wall, MOLOTOV));
  assert.ok(grenade.touchedFloor && Math.abs(grenade.y) < 0.02 && grenade.z > -2.75);
  const air = fly({ solids: [] }, thrown({ solids: [] }, MOLOTOV, { aim: { yaw: 0, pitch: 1 } }));
  assert.ok(!air.touchedFloor && Math.abs(air.age - 2) < 2 * TICK);
});

test('the drawn flight is the flight', () => {
  const wall = { solids: [ground, { x: 0, y: 2, z: -8, w: 10, h: 4, d: 0.5 }] };
  for (const slot of [HE, SMOKE, MOLOTOV]) {
    const start = thrown(wall, slot, { aim: { yaw: 0.1, pitch: 0.2 } }), copy = { ...start };
    const { end, points, bounces, seconds } = predictFlight(wall, start);
    assert.deepEqual(start, copy, 'the grenade itself did not move');
    const live = fly(wall, { ...start, age: 0 });
    assert.ok(Math.hypot(end.x - live.x, end.y - live.y, end.z - live.z) < 1e-9);
    assert.ok(points.length % 3 === 0 && points.length > 30 && seconds > 0.5);
    if (slot !== MOLOTOV) assert.ok(bounces.length >= 1);
  }
});

test('an HE hurts less with distance, behind cover and through a vest', () => {
  const clear = () => true;
  assert.equal(blastDamage(HE_RADIUS), 0);
  assert.equal(Math.round(blastDamage(0)), 99);
  const at = (x, over = {}, see = clear) => blastHit([0, 0.1, 0], { x, y: 0, z: 0, yaw: 0, ...over }, see);
  assert.ok(at(0.5).health > at(3).health && at(3).health > at(6).health && at(6).health > 0);
  assert.equal(at(9.5).health, 0);
  const vest = at(3, { armor: 100 });
  assert.ok(Math.abs(vest.health - at(3).health * 0.6) <= 1 && vest.armor > 0);
  assert.deepEqual(at(3, {}, () => false), { health: 0, armor: 0 });
  const feetOnly = at(3, {}, (from, to) => to[1] < 0.1);
  assert.ok(feetOnly.health > 0 && feetOnly.health < at(3).health * 0.25, 'only a leg is in sight of it');
});

test('a flashbang blinds by distance, by where one looks and not through a wall', () => {
  const clear = () => true, eye = [0, 1.62, 0];
  const front = flashHit([0, 1.6, -5], eye, 0, 0, clear), side = flashHit([5, 1.6, 0], eye, 0, 0, clear), behind = flashHit([0, 1.6, 5], eye, 0, 0, clear);
  assert.ok(front.fade > side.fade && side.fade > behind.fade && behind.fade > 0);
  assert.ok(blindSeconds(front) > 5 && blindSeconds(behind) < 2);
  assert.ok(flashHit([0, 1.6, -40], eye, 0, 0, clear).fade < front.fade);
  assert.equal(flashHit([0, 1.6, -80], eye, 0, 0, clear), null);
  assert.equal(flashHit([0, 1.6, -5], eye, 0, 0, () => false), null);
  // Around a corner: the flash is hidden, the point above it is not.
  const corner = flashHit([0, 1.6, -5], eye, 0, 0, (from, to) => !(from[1] === 1.6 && to === eye));
  assert.ok(corner.fade > 0 && corner.fade < front.fade * 0.6);
});

test('the white of a flash holds, then clears within three seconds', () => {
  const blind = { hold: 3, fade: 7.5 }, total = whiteSeconds(blind);
  assert.equal(whiteness(blind, 0), 1);
  assert.equal(whiteness(blind, total - 3), 1);
  assert.ok(whiteness(blind, total - 1.5) < 0.51 && whiteness(blind, total - 1.5) > 0.49);
  assert.equal(whiteness(blind, total), 0);
  assert.equal(whiteness(blind, -0.1), 0);
  let last = 1;
  for (let age = 0; age < total; age += 0.05) { const now = whiteness(blind, age); assert.ok(now <= last); last = now; }
});

test('smoke fills open ground as a dome of the size of the game', () => {
  const fill = fillSmoke(open, { x: 0, y: 0, z: 0 });
  assert.ok(Math.abs(fill.reach - SMOKE_RADIUS) < 0.6, `${fill.reach}`);
  const late = 5;
  assert.ok(smokeAt(fill, 0, 1.5, 0, late) && smokeAt(fill, 2.5, 1, 0, late) && smokeAt(fill, 0, 1, -2.5, late));
  assert.ok(!smokeAt(fill, 5, 1, 0, late) && !smokeAt(fill, 0, 5, 0, late));
  // It is as wide along a diagonal as along an axis.
  assert.ok(smokeAt(fill, 2.1, 1, 2.1, late) && !smokeAt(fill, 3.4, 1, 3.4, late));
  assert.ok(smokeAt(fill, 0, 0.3, 0, 0.05) && !smokeAt(fill, 3, 1, 0, 0.05), 'it grows from the grenade');
  assert.ok(!smokeAt(fill, 0, 1, 0, SMOKE_LIFE));
  assert.ok(smokeFront(0) === 0 && smokeFront(0.3) > 0.4 && smokeFront(5) > 1);
  const arrives = smokeArrives(fill, 0.8 * fill.reach);
  assert.ok(Math.abs(smokeFront(arrives) - 0.8) < 1e-6);
});

test('in a corridor the same smoke reaches further, and never through a thin wall', () => {
  const corridor = { solids: [ground, { x: 1.5, y: 1.5, z: 0, w: 0.1, h: 3, d: 40 }, { x: -1.5, y: 1.5, z: 0, w: 0.1, h: 3, d: 40 },
    { x: 0, y: 3.05, z: 0, w: 3.1, h: 0.1, d: 40 }] };
  const fill = fillSmoke(corridor, { x: 0, y: 0, z: 0 });
  assert.ok(fill.reach > SMOKE_RADIUS * 1.4 && fill.reach <= SMOKE_RADIUS * 1.8 + SMOKE_CELL);
  assert.ok(smokeAt(fill, 0, 1, 5.5, 5));
  for (const x of [-2.1, 2.1]) for (const z of [0, 2, 4]) assert.ok(!smokeAt(fill, x, 1, z, 5));
  assert.equal(smokeOnLine(fill, [2.2, 1, -8], [2.2, 1, 8], 5, [], 5), 0);
  assert.ok(smokeOnLine(fill, [0, 1, -10], [0, 1, 10], 5, [], 5) > 10);
});

test('smoke hides what is behind it until it is gone, except through a hole', () => {
  const timeline = createTimeline();
  addToTimeline(timeline, detonation(SMOKE), 10);
  const from = [0, 1.5, -8], to = [0, 1.5, 8];
  assert.equal(smokeBlocks(open, timeline, from, to, 9), false);
  assert.equal(smokeBlocks(open, timeline, from, to, 12), true);
  assert.equal(smokeBlocks(open, timeline, [6, 1.5, -8], [6, 1.5, 8], 12), false);
  assert.equal(smokeBlocks(open, timeline, from, [0, 1.5, -3], 12), false, 'the edge of it is not enough');
  assert.equal(smokeBlocks(open, timeline, from, to, 10 + SMOKE_LIFE), false);
  addToTimeline(timeline, { type: 'carve', pos: from, data: { to, ...BULLET_CARVE } }, 13);
  assert.equal(smokeBlocks(open, timeline, to, from, 13.1), false);
  assert.equal(smokeBlocks(open, timeline, from, to, 13.1), true, 'whoever shot does not keep his own window open with it');
  assert.equal(smokeBlocks(open, timeline, [0.9, 1.5, 8], [0.9, 1.5, -8], 13.1), true, 'only along the bullet');
  assert.equal(smokeBlocks(open, timeline, to, from, 13.1 + BULLET_CARVE.life), true, 'it closes again');
  addToTimeline(timeline, { type: 'carve', pos: [0, 1.5, 0], data: { ...HE_CARVE } }, 14);
  assert.equal(smokeBlocks(open, timeline, from, to, 14.1), false, 'an HE opens it for everybody');
  assert.equal(smokeBlocks(open, timeline, from, to, 14 + HE_CARVE.life), true);
  assert.equal(carvesAt(timeline, 13.1, 8).length, 1);
  assert.equal(carvesAt(timeline, 12.9, 8).length, 0);
});

test('the drawn cloud reaches the floor of a real map, and not the room below a thin one', () => {
  // The floors of the maps are a centimetre thick.
  const thin = (y, h = 0.01) => ({ x: 0, y: y - h / 2, z: 0, w: 60, h, d: 60 });
  const underneath = (...solids) => {
    const fill = fillSmoke({ solids }, { x: 0, y: 0, z: 0 }), data = bakeSmokeVolume(fill, null);
    const cell = (y, x = 0) => (Math.round((x - fill.x) / fill.cell) + fill.nx * (Math.round((y - fill.y) / fill.cell) + fill.ny * Math.round((0 - fill.z) / fill.cell))) * 4;
    assert.ok(data[cell(0.3) + 1] > 240 && fill.weight[cell(-0.1) / 4] === 0, 'nobody is hidden below the floor');
    return data[cell(-0.1) + 1];
  };
  assert.ok(underneath(thin(0)) > 240, 'the ground');
  assert.ok(underneath(thin(0), thin(-0.6), thin(-3)) > 240, 'a thick floor');
  assert.equal(underneath(thin(0), thin(-0.2), thin(-3)), 0, 'a thin floor over a room');
});

test('a fire asks the map only for what is around each step', () => {
  let widest = 0;
  const map = { nearbySolids: (x, z, radius) => { widest = Math.max(widest, radius); return [ground]; } };
  assert.ok(spreadFire(map, { x: 0, y: 0, z: 0, seed: 7 }).length > 10);
  assert.ok(widest < 0.8, `${widest}`);
});

test('the drawn volume has light on the side of the sun and no smoke in the open air', () => {
  const fill = fillSmoke(open, { x: 0, y: 0, z: 0 });
  const data = bakeSmokeVolume(fill, { x: 1, y: 0, z: 0 });
  const cell = (x, y, z) => (Math.round((x - fill.x) / fill.cell) + fill.nx * (Math.round((y - fill.y) / fill.cell) + fill.ny * Math.round((z - fill.z) / fill.cell))) * 4;
  assert.equal(data.length, fill.nx * fill.ny * fill.nz * 4);
  assert.ok(data[cell(3, 1, 0) + 2] > data[cell(-3, 1, 0) + 2] + 60);
  assert.ok(data[cell(0, 2.9, 0) + 3] > data[cell(0, 0.4, 0) + 3]);
  assert.equal(data[1], 0, 'the corner of the grid is empty');
  assert.deepEqual(bakeSmokeVolume(fill, null).length, data.length);
});

test('a fire spreads over the floor, round a wall and not off a ledge, the same way every time', () => {
  const at = { x: 0, y: 0, z: 0, seed: 7 };
  const flames = spreadFire(open, at);
  assert.ok(flames.length > 10 && flames.length <= 16);
  assert.deepEqual(spreadFire(open, at), flames);
  assert.notDeepEqual(spreadFire(open, { ...at, seed: 8 }), flames);
  assert.ok(flames.every(({ x, z, born }) => Math.hypot(x, z) <= FIRE_RADIUS && born >= 0 && born < 3));
  const wall = { solids: [ground, { x: 0.6, y: 1.5, z: 0, w: 0.2, h: 3, d: 20 }] };
  assert.ok(spreadFire(wall, at).every(({ x }) => x < 0.5));
  const ledge = { solids: [{ ...ground, x: -29.5 }, { ...ground, y: -4.5 }] };
  assert.ok(spreadFire(ledge, at).every(({ x, y }) => x <= 0.5 && y === 0));
  const stairs = { solids: [ground, { x: 2, y: 0.1, z: 0, w: 2, h: 0.2, d: 4 }] };
  assert.ok(spreadFire(stairs, at).some(({ y }) => y === 0.2));
});

test('a molotov burns 7 s and an incendiary less, hotter over the first two seconds, and only near the floor', () => {
  assert.equal(fireSeconds(MOLOTOV), 7);
  assert.ok(fireSeconds(INCENDIARY) < 7);
  assert.ok(Math.abs(burnDamage(3) - 8) < 1e-9 && Math.abs(burnDamage(1) - 4) < 1e-9 && burnDamage(0) === 0);
  const timeline = createTimeline();
  addToTimeline(timeline, detonation(MOLOTOV), 0);
  const [fire] = timeline.effects;
  assert.ok(burnsAt(open, fire, timeline, 0, 0, 0, 1));
  assert.ok(!burnsAt(open, fire, timeline, 0, 3, 0, 1) && !burnsAt(open, fire, timeline, 9, 0, 0, 1) && !burnsAt(open, fire, timeline, 0, 0, 0, 7.1));
  assert.equal(fireEnds(open, fire, timeline), 7);
});

test('smoke puts a fire out, whichever came first', () => {
  const later = createTimeline();
  addToTimeline(later, detonation(MOLOTOV), 0);
  assert.ok(fireFlames(open, later.effects[0], later).every(({ out }) => out === Infinity));
  addToTimeline(later, detonation(SMOKE, { id: 2 }, [1, 0, 0]), 3);
  const ends = fireEnds(open, later.effects[0], later);
  assert.ok(ends > 3 && ends < 4.2, `${ends}`);
  assert.ok(burnsAt(open, later.effects[0], later, 0, 0, 0, 2.9) && !burnsAt(open, later.effects[0], later, 0, 0, 0, 4.2));
  const before = createTimeline();
  addToTimeline(before, detonation(SMOKE, { id: 2 }), 0);
  addToTimeline(before, detonation(MOLOTOV), 5);
  assert.equal(fireEnds(open, before.effects[1], before), 0);
});

test('a decoy fires in the bursts of its gun for 15 seconds, the same every time', () => {
  const rifle = { category: 'Rifle', interval: 0.1 };
  const shots = decoyShots(99, rifle);
  assert.deepEqual(decoyShots(99, rifle), shots);
  assert.ok(shots.length > 5 && shots.at(-1) < DECOY_LIFE);
  assert.ok(shots.every((shot, n) => n === 0 || shot - shots[n - 1] > 0.0999));
  assert.ok(decoyShots(99, { category: 'Heavy', interval: 0.08 }).length > shots.length);
  assert.ok(decoyShots(1, undefined).length > 3);
});

test('a take without seeds shows nothing new, and one with them the same at any time in any order', () => {
  const old = takeTimeline([{ tick: 200, type: 'detonate', pos: [0, 0, 0], data: { id: 1, slot: SMOKE } }], 128);
  assert.deepEqual([old.effects.length, timelineActive(old, 3)], [0, false]);
  const rows = [{ tick: 128, ...detonation(SMOKE) }, { tick: 256, ...detonation(HE, { id: 2 }, [3, 0, 0]) }];
  const timeline = takeTimeline(rows, 128);
  assert.equal(takeTimeline(rows, 128), timeline, 'worked out once');
  const seen = [5, 1.5, 2.2, 0.5, 2.2].map(time => effectsAt(timeline, time).map(({ kind }) => kind).join());
  assert.deepEqual(seen, ['smoke,he', 'smoke', 'smoke,he', '', 'smoke,he']);
  assert.ok(!timelineActive(timeline, 0.9) && timelineActive(timeline, 1) && !timelineActive(timeline, 1 + SMOKE_END));
  const shaken = { ...cameraShake(timeline, 4, 1, 0, 2.05) };
  assert.deepEqual({ ...cameraShake(timeline, 4, 1, 0, 2.05) }, shaken);
  assert.ok(Math.hypot(shaken.x, shaken.y, shaken.z) > 0.001);
  assert.equal(cameraShake(timeline, 40, 1, 0, 2.05), null);
  assert.equal(cameraShake(timeline, 4, 1, 0, 3.1), null);
  assert.equal(groundedBodies(timeline, 4).length, 1, 'the canister');
});

test('a recording begun while a smoke stands or the player is blind starts with them', () => {
  const live = createTimeline();
  addToTimeline(live, detonation(SMOKE, { spin: 2.5 }), 100);
  addToTimeline(live, { type: 'blind', pos: [0, 1.6, 0], data: { id: 4, hold: 3, fade: 7, yaw: 1, pitch: 0 } }, 103);
  addToTimeline(live, detonation(HE, { id: 3 }), 90);
  const rows = carryOver(live, 104).map(row => checkedTakeEvent(row, 0));
  assert.deepEqual(rows.map(row => row.type), ['detonate', 'blind']);
  const take = takeTimeline(rows, 128);
  assert.ok(Math.abs(take.effects[0].at + 4) < 1e-9 && take.effects[0].seed === 12345);
  assert.ok(Math.abs(playerBlind(take, 1).amount - playerBlind(live, 105).amount) < 1e-9);
  // An event on the first tick itself is in the recording already.
  assert.equal(carryOver(live, 103).length, 2);
  assert.equal(carryOver(live, 103, true).length, 1);
});

test('a new round ends every effect, and what is long over is forgotten', () => {
  const timeline = createTimeline();
  addToTimeline(timeline, detonation(SMOKE), 0);
  addToTimeline(timeline, { type: 'blind', pos: [0, 1.6, 0], data: { id: 4, hold: 3, fade: 7 } }, 1);
  addToTimeline(timeline, { type: 'clear' }, 2);
  assert.ok(timelineActive(timeline, 1.9) && !timelineActive(timeline, 2.1));
  assert.equal(playerBlind(timeline, 2.1), null);
  forgetBefore(timeline, 60);
  assert.equal(timeline.effects.length + timeline.blinds.length, 0);
});

test('seeded numbers spread evenly', () => {
  let sum = 0;
  for (let n = 0; n < 2000; n++) { const value = seeded(5, n); assert.ok(value >= 0 && value < 1); sum += value; }
  assert.ok(Math.abs(sum / 2000 - 0.5) < 0.03);
});

// --- The running game ---------------------------------------------------------------------------------------------------

function game(bots) {
  const map = { spawn: player(), solids: [ground] };
  const range = createPracticeRange(map);
  for (const bot of bots) placePracticeBot(range, { yaw: 0, ...bot });
  const rows = [], grenades = [];
  const utility = createLiveUtility({ record: (type, pos, data) => rows.push({ type, pos, data }) });
  let seconds = 0;
  utility.enter(map, range, seconds, grenades);
  const you = player({ z: 20, eyeY: 1.62 });
  const step = () => {
    seconds += TICK;
    utility.enter(map, range, seconds, grenades);
    stepPracticeRange(range, you, {}, false);
    for (const grenade of grenades) stepThrownGrenade(grenade, map);
    return [...utility.step({ grenades, seconds })];
  };
  const run = limit => { const kills = []; for (let end = seconds + limit; seconds < end;) kills.push(...step()); return kills; };
  const drop = (slot, x, z) => utility.throw(grenades, slot, { player: player({ x, z }), eyeY: 0.6, aim: { yaw: 0, pitch: -1.4 }, strength: 0 });
  return { map, range, rows, grenades, utility, run, drop, you, now: () => seconds };
}

test('an HE dropped at a bot kills it and hurts the one further away', () => {
  const { range, run, drop, rows } = game([{ x: 0, y: 0, z: -0.4 }, { x: 5, y: 0, z: 0 }, { x: 14, y: 0, z: 0 }]);
  drop(HE, 0, 0);
  drop(HE, 0, 0.3);
  const kills = run(3);
  assert.deepEqual(kills.map(({ victimId, weapon }) => [victimId, weapon]), [[0, HE]]);
  assert.equal(range.playerKills, 1);
  const [near, far, away] = range.bots;
  assert.ok(!near.alive && near.deathZone === 'body' && Number.isFinite(near.deathYaw));
  assert.ok(far.alive && far.health < 100 && away.health === 100);
  assert.equal(rows.filter(row => row.type === 'detonate').length, 2);
});

test('a molotov burns a bot to death over seconds, and a smoke on it stops that', () => {
  const burn = withSmoke => {
    const world = game([{ x: 0, y: 0, z: 0 }]);
    world.drop(MOLOTOV, 0, 0.6);
    world.run(1);
    if (withSmoke) world.drop(SMOKE, 0.6, 0.6);
    return { kills: world.run(6).length, ...world };
  };
  const alone = burn(false);
  assert.equal(alone.kills, 1);
  assert.equal(alone.range.bots[0].alive, false);
  const doused = burn(true);
  assert.equal(doused.kills, 0);
  assert.ok(doused.range.bots[0].health > 0 && doused.range.bots[0].health < 100);
  const smoke = doused.rows.findLast(row => row.type === 'detonate');
  assert.equal(smoke.data.slot, SMOKE);
  assert.ok(doused.rows.some(row => row.type === 'fire' && row.data.state === 'end'));
});

test('a flashbang blinds the player and bots, and a blind practice bot does not shoot', () => {
  const { range, run, drop, rows, utility, now } = game([{ x: 0, y: 0, z: 3, yaw: Math.PI }]);
  drop(FLASH, 0, 8);
  run(1.9);
  const blinds = rows.filter(row => row.type === 'blind');
  assert.equal(blinds.length, 2);
  assert.ok(playerBlind(utility.timeline, now()).amount > 0.5);
  assert.ok(range.bots[0].blindUntil > range.tick);
});

test('live smoke hides players from sightClear until it is cleared, and is found again in the recorded rows', () => {
  const { range, run, drop, rows, utility, map, now } = game([]);
  drop(SMOKE, 0, 0);
  run(5);
  const from = [0, 1.5, -8], to = [0, 1.5, 8];
  assert.equal(sightClear(range, from, to), false);
  assert.equal(sightClear({ map, world: range.world }, from, to), true, 'without the smoke the way is clear');
  utility.shot(from, to, now());
  assert.equal(sightClear(range, to, from), true);
  assert.equal(sightClear(range, from, to), false);
  assert.deepEqual(rows.map(row => row.type), ['detonate', 'carve']);
  assert.ok(rows.every(row => checkedTakeEvent(row, 1)));
  const [live] = utility.timeline.effects, replayed = createTimeline();
  addToTimeline(replayed, checkedTakeEvent(rows[0], 1), live.at);
  assert.deepEqual(fillSmoke(map, replayed.effects[0]).arrival, live.fill.arrival, 'the take has the same cloud');
  utility.clear(now());
  assert.equal(sightClear(range, from, to), true);
  assert.equal(utility.radar(now()).length, 0);
});

test('a decoy plays the thrower\'s gun, shows on the radar and ends', () => {
  const { run, drop, rows, utility, now } = game([]);
  drop(DECOY, 0, 0);
  run(6);
  const [decoy] = utility.radar(now());
  assert.deepEqual([decoy.kind, decoy.team], ['decoy', 0]);
  run(16);
  assert.ok(rows.filter(row => row.type === 'decoy').length > 5);
  assert.equal(utility.radar(now()).length, 0);
});

test('the last grenade can be thrown again from where it was thrown', () => {
  const { run, drop, utility, grenades } = game([]);
  assert.equal(utility.rethrow(grenades), false);
  drop(HE, 2, 3);
  run(3);
  assert.equal(utility.marks.length, 1);
  assert.ok(utility.rethrow(grenades));
  run(3);
  assert.equal(utility.marks.length, 2);
  assert.ok(Math.hypot(utility.marks[0].x - utility.marks[1].x, utility.marks[0].z - utility.marks[1].z) < 1e-9);
});

const arena = (...walls) => ({
  spawn: { x: 0, y: 0, z: 9, yaw: 0, pitch: 0 },
  solids: [{ x: 0, y: -0.5, z: 0, w: 28, h: 1, d: 30 }, ...walls],
  matchSpawns: [[-9, -6, 6, 9].map(x => ({ x, y: 0, z: 8 })), [0, -9, -6, 6, 9].map(x => ({ x, y: 0, z: -9, yaw: Math.PI }))],
});

test('enemies throw grenades at where they last saw the player, only when that is on', () => {
  const thrownIn = botsThrow => {
    // A wall in the middle that the player steps behind.
    const map = arena({ x: 0, y: 2, z: 5, w: 8, h: 4, d: 0.4 });
    const match = createMatch(map, { includeAllies: false, seed: 5 });
    const rows = [], grenades = [];
    const utility = createLiveUtility({ record: (type, pos, data) => rows.push({ type, data }) });
    const you = { x: 9, y: 0, z: 9, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, grounded: true };
    for (let n = 1; n < 128 * 25; n++) {
      if (n === 128 * 3) you.x = 0;
      utility.enter(map, match, n * TICK, grenades);
      stepMatch(match, you, {}, { playerInvulnerable: true });
      for (const grenade of grenades) stepThrownGrenade(grenade, map);
      utility.step({ grenades, seconds: n * TICK, botsThrow });
    }
    return rows.filter(row => row.type === 'detonate');
  };
  assert.equal(thrownIn(false).length, 0);
  const rows = thrownIn(true);
  assert.ok(rows.length > 0 && rows.length < 15, `${rows.length}`);
  assert.ok(rows.every(({ data }) => Number.isInteger(data.actor)));
});

test('a blinded match bot forgets its target and does not walk into a fire', () => {
  const map = arena(), { spawn } = map;
  const match = createMatch(map, { includeAllies: false, seed: 3 });
  const you = { ...spawn, vx: 0, vy: 0, vz: 0, grounded: true };
  for (let n = 0; n < 300; n++) stepMatch(match, you, {}, { playerInvulnerable: true });
  const bot = match.bots.find(row => row.alive);
  bot.blindFrom = match.tick;
  bot.blindUntil = match.tick + 200;
  stepMatch(match, you, {}, { playerInvulnerable: true });
  assert.equal(bot.visibleEnemy, null);
  const utility = createLiveUtility(), grenades = [];
  utility.enter(map, match, 100, grenades);
  addToTimeline(utility.timeline, detonation(MOLOTOV, {}, [0, 0, 0]), 100);
  utility.step({ grenades, seconds: 102 });
  assert.equal(match.utility.burning(0, 0, 0, 0), true);
  const runner = { x: 0.4, y: 0, z: 0, yaw: 0, blindUntil: 0 };
  const away = match.utility.escape(runner);
  assert.ok(away.x > 0.9);
});
