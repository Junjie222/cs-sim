import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMapTraversal, portalArrival, stepAscender, toggleAscender } from '../src/map-traversal.mjs';
import { createPlayer } from '../src/movement.mjs';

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
