import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMapTraversal, portalArrival, stepAscender, stepLadder, toggleAscender } from '../src/map-traversal.mjs';
import { SOURCE_UNITS_PER_METER, createPlayer } from '../src/movement.mjs';

const portal = { min: [5, 0, -1], max: [7, 3, 0], destination: [30, 3, -18] };
const prior = { x: 6, y: 0, z: 0.03 };
const entry = { ...prior, z: -0.01 };
const floor = { x: 30, y: 1.5, z: -18, w: 8, h: 1, d: 8 };

test('a portal accepts entry once and lands at the authored horizontal target on a standing floor', () => {
  assert.deepEqual(portalArrival([portal], prior, entry, () => [floor]), { x: 30, y: 2, z: -18 });
  assert.equal(portalArrival([portal], entry, entry, () => [floor]), undefined);
  assert.equal(portalArrival([portal], prior, { ...entry, noclipOrigin: prior }, () => [floor]), undefined);
  const ceiling = { ...floor, y: 3.3, h: 0.4 };
  assert.equal(portalArrival([portal], prior, entry, () => [floor, ceiling]), undefined);
});

test('route files bind to one cooked scene and reject reversed or unbounded trigger volumes', async () => {
  const scene = 'a'.repeat(64);
  const load = (row, hash = scene) => loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'Duality', scene, portals: [row],
  })]), 'Duality', hash);
  assert.deepEqual((await load(portal)).portals, [portal]);
  assert.equal(await load(portal, 'b'.repeat(64)), undefined);
  assert.equal(await load({ ...portal, max: [4, 10, 0] }), undefined);
});

test('ascenders follow their measured segments, pause, reverse and release into a jump', async () => {
  const scene = 'c'.repeat(64);
  const { ascenders } = await loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'Bonsai', scene, portals: [],
    ascenders: [{ points: [[3, 0, 4], [3, 2, 4], [3, 6, 4]] }],
  })]), 'Bonsai', scene);
  const player = createPlayer({ x: 3.3, y: 0, z: 4 });
  assert.equal(toggleAscender(player, ascenders), true);
  for (let tick = 0; tick < 60; tick++) assert.equal(stepAscender(player, 1, false, () => []), true);
  assert.ok(player.y > 3 && player.y < 3.3);
  const height = player.y;
  stepAscender(player, 0, false, () => []);
  assert.equal(player.y, height);
  stepAscender(player, -1, false, () => []);
  assert.ok(player.y < height);
  assert.equal(player.x, 3.3);
  assert.equal(stepAscender(player, 0, true, () => []), false);
  assert.equal(player.ascender, null);
  assert.ok(player.vy > 0);
  player.x = 10;
  assert.equal(toggleAscender(player, ascenders), false);
});

test('an automatic zipline carries an attached player in its authored direction without movement input', async () => {
  const scene = 'f'.repeat(64);
  const { ascenders } = await loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'Canyon', scene, portals: [],
    ascenders: [{ points: [[0, 2, 0], [9, 2, 0], [18, 2, 0]], autoStart: 1, speed: 18 }],
  })]), 'Canyon', scene);
  const player = createPlayer({ x: 0.1, y: 1, z: 0 });
  assert.equal(toggleAscender(player, ascenders), false);
  player.x = 17.9;
  assert.equal(toggleAscender(player, ascenders), true);
  for (let tick = 0; tick < 64; tick++) stepAscender(player, 0, true, () => []);
  assert.ok(Math.abs(player.x - 8.9) < 1e-6);
});

test('a pinned ladder catches movement toward its front, climbs, reverses and releases outward on jump', async () => {
  const scene = 'd'.repeat(64);
  const row = { bottom: [0, 0, 0], top: [0, 4, 0], width: 1, normal: [1, 0] };
  const load = ladder => loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'de_mirage', scene, portals: [], ladders: [ladder],
  })]), 'de_mirage', scene);
  assert.equal(await load({ ...row, normal: [0, 0] }), undefined);
  const { ladders } = await load(row);
  const player = createPlayer({ x: 0.38, y: 0, z: 0, yaw: Math.PI / 2 });
  const nearby = () => [];
  const forward = { forward: 1, strafe: 0, jump: false };
  assert.equal(stepLadder(player, { ...forward, forward: 0 }, ladders, nearby), false);
  assert.equal(stepLadder({ ...player, x: -0.38 }, forward, ladders, nearby), false);
  assert.equal(stepLadder({ ...player, x: 0.58 }, forward, ladders, nearby), false);
  assert.equal(stepLadder({ ...player, z: 0.75 }, forward, ladders, nearby), false);
  assert.equal(stepLadder({ ...player }, { ...forward, jump: true }, ladders, nearby), false);
  for (let i = 0; i < 48; i++) assert.equal(stepLadder(player, forward, ladders, nearby), true);
  assert.ok(player.y > 0.8);
  const height = player.y;
  assert.equal(stepLadder(player, { ...forward, forward: -1 }, ladders, nearby), true);
  assert.ok(player.y < height);
  assert.equal(stepLadder(player, { ...forward, jump: true }, ladders, nearby), true);
  assert.equal(player.ladder, null);
  // Source: jumping sets 270 u/s straight out along the ladder normal, with no upward kick.
  assert.ok(Math.abs(player.vx * SOURCE_UNITS_PER_METER - 270) < 1e-6);
  assert.equal(player.vy, 0);
  assert.equal(player.vz, 0);
  assert.equal(stepLadder(player, forward, ladders, nearby), false);
});

const flatLadder = (extra = {}) => [{ bottom: [0, 0, 0], top: [0, 6, 0], width: 1.2, normal: [1, 0], ...extra }];
const ground = { x: 0, y: -0.5, z: 0, w: 20, h: 1, d: 20 };

test('strafing on a ladder slides at the full climb speed, and drift is damped while pushing into it', () => {
  const ladders = flatLadder();
  const player = createPlayer({ x: 0.38, y: 1, z: 0, yaw: Math.PI / 2 });
  stepLadder(player, { forward: 1 }, ladders, () => []);
  const z = player.z;
  stepLadder(player, { strafe: 1 }, ladders, () => []);
  assert.ok(Math.abs(Math.abs(player.vz) * SOURCE_UNITS_PER_METER - 200) < 1e-6, `slid at ${player.vz * SOURCE_UNITS_PER_METER} u/s`);
  assert.ok(Math.abs(player.vy) < 1e-9);
  // Looking 30 degrees off the ladder with W pushes mostly into it, so only a fifth of the sideways part is left.
  const angled = createPlayer({ x: 0.38, y: 1, z, yaw: Math.PI / 2 + Math.PI / 6 });
  stepLadder(angled, { forward: 1 }, ladders, () => []);
  assert.ok(Math.abs(Math.abs(angled.vz) * SOURCE_UNITS_PER_METER - 200 * 0.5 * 0.2) < 1e-6, `drift ${angled.vz * SOURCE_UNITS_PER_METER}`);
});

test('backing away from a ladder while standing on the floor walks off it', () => {
  const ladders = flatLadder();
  const nearby = () => [ground];
  const standing = createPlayer({ x: 0.38, y: 0, z: 0, yaw: Math.PI / 2 });
  stepLadder(standing, { forward: 1 }, ladders, nearby);
  standing.y = 0;
  assert.equal(stepLadder(standing, { forward: -1 }, ladders, nearby), false);
  assert.equal(standing.ladder, null);
  assert.ok(Math.abs(standing.vx * SOURCE_UNITS_PER_METER - 200) < 1e-6);
  assert.equal(standing.y, 0);
});

test('climbing past the top hops up and over onto the floor behind the ladder', () => {
  // A 2 m wall behind the ladder with its top floor running back from x = -0.1.
  const ladders = flatLadder({ top: [0, 2, 0], landing: [-0.5, 2, 0] });
  const wall = { x: -2.1, y: 1, z: 0, w: 4, h: 2, d: 8 };
  const nearby = () => [ground, wall];
  const player = createPlayer({ x: 0.38, y: 0, z: 0, yaw: Math.PI / 2 });
  let hopped = false;
  for (let tick = 0; tick < 128 && !hopped; tick++) {
    stepLadder(player, { forward: 1 }, ladders, nearby);
    hopped = !player.ladder && player.y >= 2;
  }
  assert.ok(hopped, `stopped at ${player.y}`);
  assert.ok(player.vy > 0 && player.vx < 0, 'the hop keeps the climb speed and heads for the floor behind');
  assert.ok(player.ladderCooldown > 0);
});

test('walking out over the top of a ladder catches it and climbs down', () => {
  const ladders = flatLadder({ top: [0, 2, 0], landing: [-0.5, 2, 0] });
  const wall = { x: -2.1, y: 1, z: 0, w: 4, h: 2, d: 8 };
  const nearby = () => [ground, wall];
  // On the top floor facing out (+X, yaw -PI/2), walking toward the edge.
  const player = createPlayer({ x: -0.4, y: 2, z: 0, yaw: -Math.PI / 2 });
  assert.equal(stepLadder(player, { forward: 1 }, ladders, nearby), true);
  assert.ok(player.ladder?.mounting);
  for (let tick = 0; tick < 64; tick++) stepLadder(player, { forward: 1 }, ladders, nearby);
  assert.ok(player.x > 0.3 && player.x < 0.4, `hangs in front of the rails at ${player.x}`);
  assert.ok(player.y < 1.2, `climbed down to ${player.y}`);
  // Walking out level with no ladder below is left alone.
  assert.equal(stepLadder(createPlayer({ x: -0.4, y: 2, z: 3, yaw: -Math.PI / 2 }), { forward: 1 }, ladders, nearby), false);
});

test('CS:GO fast ladder climbs at 200 u/s straight and ~282.8 u/s (~1.414x) diagonally with W+A or W+D', async () => {
  const scene = 'e'.repeat(64);
  const { ladders } = await loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'de_mirage', scene, portals: [],
    ladders: [{ bottom: [0, 0, 0], top: [0, 10, 0], width: 1.2, normal: [1, 0] }],
  })]), 'de_mirage', scene);
  const nearby = () => [];

  // Straight W facing ladder normal (-X -> yaw = +PI/2): 200 u/s = 5.0 m/s
  const straight = createPlayer({ x: 0.38, y: 0, z: 0, yaw: Math.PI / 2 });
  for (let i = 0; i < 64; i++) assert.equal(stepLadder(straight, { forward: 1, strafe: 0, jump: false }, ladders, nearby), true);
  assert.ok(Math.abs(straight.vy * SOURCE_UNITS_PER_METER - 200) < 2, `Expected 200 u/s straight climb, got ${straight.vy * SOURCE_UNITS_PER_METER}`);

  // Fast ladder: yaw rotated 45° left (3*PI/4) + W+D (or 45° right PI/4 + W+A): ~282.84 u/s = 7.071 m/s!
  const fast = createPlayer({ x: 0.38, y: 0, z: 0, yaw: Math.PI / 4 });
  for (let i = 0; i < 64; i++) assert.equal(stepLadder(fast, { forward: 1, strafe: -1, jump: false }, ladders, nearby), true);
  assert.ok(Math.abs(fast.vy * SOURCE_UNITS_PER_METER - 282.84) < 4, `Expected ~282.8 u/s fast ladder, got ${fast.vy * SOURCE_UNITS_PER_METER}`);
  assert.ok(fast.y > straight.y * 1.38, 'fast ladder must climb ~1.414x higher than straight W');
  assert.ok(Math.abs(fast.z) < 0.01, '45-degree W+A fast ladder cancels sideways drift cleanly');
});

test('ladder can catch a player just above the top within normal front reach', () => {
  const ladders = [{ bottom: [0, 0, 0], top: [0, 4, 0], width: 1, normal: [1, 0] }];
  const pose = { x: 0.38, y: 4.25, z: 0, yaw: Math.PI / 2 };
  const player = createPlayer(pose);
  assert.equal(stepLadder(player, { forward: 1 }, ladders), true);
  assert.ok(player.y > pose.y);
  assert.equal(stepLadder(createPlayer({ ...pose, x: 0.58 }), { forward: 1 }, ladders), false);
  assert.equal(stepLadder(createPlayer({ ...pose, y: 4.45 }), { forward: 1 }, ladders), false);
});

test('ladder climb speed follows sv_ladder_scale_speed', async () => {
  const scene = 'f'.repeat(64);
  const { ladders } = await loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'de_mirage', scene, portals: [],
    ladders: [{ bottom: [0, 0, 0], top: [0, 10, 0], width: 1.2, normal: [1, 0] }],
  })]), 'de_mirage', scene);
  const player = createPlayer({ x: 0.38, y: 0, z: 0, yaw: Math.PI / 2 });
  for (let i = 0; i < 64; i++) stepLadder(player, { forward: 1, ladderScale: 0.78 }, ladders, () => []);
  assert.ok(Math.abs(player.vy * SOURCE_UNITS_PER_METER - 156) < 1, `Expected 156 u/s, got ${player.vy * SOURCE_UNITS_PER_METER}`);
});

test('a ladder with a longer reach is caught from behind a low ledge and climbs in to the rails', async () => {
  const scene = 'a'.repeat(64);
  const { ladders } = await loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'de_nuke', scene, portals: [],
    ladders: [{ bottom: [0, 0, 0], top: [0, 6, 0], width: 0.7, normal: [1, 0], reach: 0.85 }],
  })]), 'de_nuke', scene);
  assert.equal(ladders[0].reach, 0.85);
  // A 0.6 m ledge in front of the rails holds the player 0.8 m out.
  const ledge = { x: 0.25, y: 0.3, z: 0, w: 0.5, h: 0.6, d: 2 };
  const nearby = () => [ledge];
  const player = createPlayer({ x: 0.84, y: 0, z: 0, yaw: Math.PI / 2 });
  assert.equal(stepLadder(player, { forward: 1 }, ladders, nearby), true);
  for (let i = 0; i < 256; i++) stepLadder(player, { forward: 1 }, ladders, nearby);
  assert.ok(player.y > 1, `climbed to ${player.y}`);
  assert.ok(player.x < 0.45, `eased in to ${player.x}`);
  // Without the longer reach the same spot is out of range.
  const short = createPlayer({ x: 0.84, y: 0, z: 0, yaw: Math.PI / 2 });
  assert.equal(stepLadder(short, { forward: 1 }, [{ ...ladders[0], reach: undefined }], nearby), false);
});

test('crouch-jumping onto a ladder restores full climb speed as soon as crouch is released', async () => {
  const scene = 'c'.repeat(64);
  const { ladders } = await loadMapTraversal(new Blob([JSON.stringify({
    schema: 'valorant-source-traversal-1', codename: 'de_nuke', scene, portals: [],
    ladders: [{ bottom: [0, 0, 0], top: [0, 10, 0], width: 1.2, normal: [1, 0] }],
  })]), 'de_nuke', scene);
  const player = createPlayer({ x: 0.38, y: 0.5, z: 0, yaw: Math.PI / 2 });
  player.crouched = true; // simulated mid-air crouch-jump onto the ladder
  // Releasing crouch immediately stands the player back up and climbs at full 200 u/s (not stuck at 68 u/s).
  for (let i = 0; i < 16; i++) stepLadder(player, { forward: 1, crouch: false }, ladders, () => []);
  assert.equal(player.crouched, false);
  assert.ok(Math.abs(player.vy * SOURCE_UNITS_PER_METER - 200) < 1, `Expected 200 u/s, got ${player.vy * SOURCE_UNITS_PER_METER}`);
  // Actively holding crouch slows climb to 68 u/s, and releasing returns to 200 u/s immediately.
  stepLadder(player, { forward: 1, crouch: true }, ladders, () => []);
  assert.equal(player.crouched, true);
  assert.ok(Math.abs(player.vy * SOURCE_UNITS_PER_METER - 68) < 1, `Expected 68 u/s while holding crouch, got ${player.vy * SOURCE_UNITS_PER_METER}`);
  stepLadder(player, { forward: 1, crouch: false }, ladders, () => []);
  assert.equal(player.crouched, false);
  assert.ok(Math.abs(player.vy * SOURCE_UNITS_PER_METER - 200) < 1);
});
