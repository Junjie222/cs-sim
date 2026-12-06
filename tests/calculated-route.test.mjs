import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateRoute, routeSolids } from '../src/calculated-route.mjs';
import { createPlayer, CROUCH_HEIGHT, mirageMovement, STAND_HEIGHT, stepPlayer } from '../src/movement.mjs';
import { createRunboostTeammate, cueRunboost, stepRunboost } from '../src/runboost.mjs';

const movement = mirageMovement(12);
const floor = (x, w, top = 0) => ({ x, y: top - 0.5, z: 0, w, h: 1, d: 12 });
const start = (point = {}) => ({ ...createPlayer({ x: -2.5, y: 0, z: 0, yaw: -Math.PI / 2, ...point }), grounded: true });

test('calculates a jump across a gap, hits an airborne gate and replays the same physical inputs', async () => {
  const player = start();
  const nearbySolids = () => [floor(-2.5, 4), floor(3, 3.6)];
  const target = { x: 3.1, y: 0, z: 0 };
  const gate = { x: 0.3, y: 1, z: 0 };
  const route = await calculateRoute({ player, points: [gate, target], movement, nearbySolids });
  assert.ok(route);
  assert.equal(route.poses.length, route.inputs.length + 1);
  assert.ok(route.events.flat().includes('jump'));
  assert.ok(route.poses.some(pose => !pose.grounded && Math.hypot(pose.x - gate.x, pose.y - gate.y, pose.z - gate.z) < 0.57));
  const played = { ...player };
  for (const [tick, input] of route.inputs.entries()) {
    const events = stepPlayer(played, input, routeSolids(played, nearbySolids), movement);
    assert.deepEqual(events, route.events[tick]);
    assert.deepEqual(played, route.poses[tick + 1]);
  }
  assert.equal(played.grounded, true);
  assert.ok(Math.hypot(played.x - target.x, played.z - target.z) < 0.4);
  assert.deepEqual(player, start());
});

test('routes around a wall in order to land inside the destination', async () => {
  const player = start();
  const wall = { x: 0, y: 1.5, z: 0, w: 0.25, h: 3, d: 1.3 };
  const route = await calculateRoute({ player, points: [{ x: 2.5, y: 0, z: 0 }], movement,
    nearbySolids: () => [floor(0, 20), wall] });
  assert.ok(route);
  assert.ok(route.poses.some(pose => Math.abs(pose.z) > 0.95));
  assert.ok(route.poses.at(-1).x > 2.1);
});

test('calculates a clearance jump, standing remount, and boosted jump with the same physics as live play', async () => {
  const center = { x: 0, y: 0, z: 0, yaw: 0 };
  const map = { solids: [floor(0, 20), { ...floor(0, 20), z: -12 }] };
  const nearbySolids = () => map.solids;
  const player = start({ ...center, y: CROUCH_HEIGHT });
  player.boostState = createRunboostTeammate(center, map);
  assert.ok(cueRunboost(player.boostState, player));
  const initial = structuredClone(player);
  const step = (p, input, solids, options) => {
    p.boostState = { ...p.boostState };
    const result = stepRunboost(p.boostState, p, input, solids, options, map);
    return result.takeoffSpeed === null ? result.events : [...result.events, 'runboost'];
  };
  const route = await calculateRoute({ player, points: [{ x: 0, y: 0, z: -7 }], movement, nearbySolids, requireBoost: true, step });
  assert.ok(route);
  const takeoffTick = route.events.findIndex(tick => tick.includes('runboost'));
  assert.ok(route.events[0].includes('jump'));
  assert.equal(route.events[0].includes('runboost'), false);
  const standing = route.poses.findIndex(pose => pose.grounded && pose.y === STAND_HEIGHT);
  assert.ok(standing > 0 && takeoffTick >= standing + 12);
  assert.ok(route.poses[takeoffTick + 1].vz < -1);
  const played = structuredClone(player);
  for (const [tick, input] of route.inputs.entries()) {
    assert.deepEqual(step(played, input, routeSolids(played, nearbySolids), movement), route.events[tick]);
    const { boostState, ...pose } = played;
    assert.deepEqual(pose, route.poses[tick + 1]);
  }
  assert.deepEqual(player, initial);
  assert.equal(played.grounded, true);
  assert.ok(Math.hypot(played.x, played.z + 7) < 0.38);
});

test('unreachable contact returns no route, and cancellation rejects without continuing', async () => {
  const opts = { player: start(), movement, points: [{ x: 3, y: 8, z: 0 }], nearbySolids: () => [floor(0, 20)] };
  const controller = new AbortController();
  const task = calculateRoute({ ...opts, signal: controller.signal });
  setTimeout(() => controller.abort(), 0);
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal(await calculateRoute(opts), null);
});
