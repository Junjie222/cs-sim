import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlayer, CROUCH_HEIGHT, mirageMovement, STAND_HEIGHT, stepPlayer } from '../src/movement.mjs';
import { createRunboostTeammate, cueRunboost, isOnRunboostTeammate, resetRunboostTeammate,
  runboostTeammatePose, stepRunboost } from '../src/runboost.mjs';

const floor = { x: 0, y: -0.5, z: 0, w: 40, h: 1, d: 40 };
const movement = mirageMovement(12);
const map = { solids: [floor] };
const point = { x: 0, y: 0, z: 0, yaw: 0 };
const groundedPlayer = point => Object.assign(createPlayer(point), { grounded: true });
const tick = (teammate, player, input = {}, course = map) => stepRunboost(teammate, player, input, course.solids, movement, course);

function jumpToStand(teammate, player, course = map) {
  const first = tick(teammate, player, { jump: true }, course);
  assert.ok(first.events.includes('jump'));
  assert.equal(first.takeoffSpeed, null);
  assert.equal(runboostTeammatePose(teammate).crouched, true);
  for (let i = 0; i < 140 && !player.grounded; i++) {
    const result = tick(teammate, player, {}, course);
    const actor = runboostTeammatePose(teammate);
    assert.equal(actor.speed, 0, 'the teammate waits for standing contact before moving');
    if (!actor.crouched) assert.ok(player.y >= actor.y + STAND_HEIGHT - 1e-6);
    assert.equal(result.takeoffSpeed, null);
  }
}

test('rider clears the crouched teammate with the first jump and takes the sprint speed from the second', () => {
  const player = groundedPlayer({ x: -0.9, y: 0, z: 0, yaw: -Math.PI / 2 });
  const teammate = createRunboostTeammate(point, map, player);
  assert.ok(teammate);
  assert.equal(runboostTeammatePose(teammate).crouched, true);
  assert.equal(cueRunboost(teammate, player), false);

  // Approach the ready teammate with an ordinary crouch jump.
  tick(teammate, player, { jump: true, forward: 1 });
  for (let i = 0; i < 100 && !isOnRunboostTeammate(teammate, player); i++) {
    tick(teammate, player, { crouch: true, forward: Number(player.x < -0.21) });
  }
  assert.ok(isOnRunboostTeammate(teammate, player));
  assert.equal(player.y, CROUCH_HEIGHT);
  assert.equal(cueRunboost(teammate, player), true);
  for (let i = 0; i < 12; i++) assert.ok(tick(teammate, player).mounted);
  assert.equal(player.y, CROUCH_HEIGHT);
  assert.deepEqual(runboostTeammatePose(teammate), { ...point, speed: 0, crouched: true });
  jumpToStand(teammate, player);
  assert.ok(isOnRunboostTeammate(teammate, player));
  assert.equal(player.y, STAND_HEIGHT);
  assert.equal(runboostTeammatePose(teammate).speed, 0);
  for (let i = 0; i < 38; i++) assert.ok(tick(teammate, player, { forward: 1, yaw: 0 }).mounted);
  const bot = runboostTeammatePose(teammate);
  assert.equal(player.y, STAND_HEIGHT);
  assert.equal(bot.crouched, false);
  assert.ok(bot.speed > 4);
  const result = tick(teammate, player, { jump: true });
  assert.ok(result.events.includes('jump'));
  assert.equal(result.mounted, false);
  assert.ok(result.takeoffSpeed > 4);
  assert.ok(player.vz < -4 && player.vy > 0);
  assert.equal(runboostTeammatePose(teammate).crouched, false);
});

test('validates placement and makes the same mounted sprint deterministic after retry', () => {
  const placed = createRunboostTeammate(point, map, groundedPlayer({ x: 2, y: 0, z: 0 }));
  assert.ok(placed);
  assert.equal(createRunboostTeammate(point, map, groundedPlayer(point)), null);
  assert.equal(createRunboostTeammate({ ...point, y: 3 }, map, null), null);
  const attempt = () => {
    const player = groundedPlayer({ ...point, y: CROUCH_HEIGHT });
    jumpToStand(placed, player);
    assert.equal(player.y, STAND_HEIGHT);
    for (let i = 0; i < 20; i++) tick(placed, player);
    const release = tick(placed, player, { jump: true, forward: 1 });
    assert.ok(resetRunboostTeammate(placed, player));
    return { player, release };
  };
  assert.deepEqual(attempt(), attempt());
});

test('a low ceiling blocks the rider from giving the teammate space to stand', () => {
  const ceiling = { x: 0, y: 3.45, z: 0, w: 3, h: 0.4, d: 3 };
  const course = { solids: [floor, ceiling] };
  const player = groundedPlayer({ ...point, y: CROUCH_HEIGHT });
  const teammate = createRunboostTeammate(point, course, player);
  assert.ok(teammate);
  assert.ok(cueRunboost(teammate, player));
  jumpToStand(teammate, player, course);
  const result = tick(teammate, player, {}, course);
  assert.equal(runboostTeammatePose(teammate).crouched, true);
  assert.equal(player.y, CROUCH_HEIGHT);
  assert.equal(result.takeoffSpeed, null);
  assert.ok(result.mounted);
});

test('teammate carry respects walls and does not leak into ordinary movement', () => {
  const wall = { x: 0, y: 2.8, z: -1.4, w: 3, h: 2, d: 0.1 };
  const course = { solids: [floor, wall] };
  const player = groundedPlayer({ ...point, y: CROUCH_HEIGHT });
  const teammate = createRunboostTeammate(point, course, player);
  jumpToStand(teammate, player, course);
  for (let i = 0; i < 65; i++) tick(teammate, player, {}, course);
  assert.ok(player.z >= -1.03 - 1e-5, `rider clipped wall at ${player.z}`);

  const a = groundedPlayer({ x: 4, y: 0, z: 0 });
  const b = { ...a };
  for (let i = 0; i < 18; i++) {
    tick(teammate, a, { forward: 1 });
    stepPlayer(b, { forward: 1 }, map.solids, movement);
  }
  assert.deepEqual(a, b);
});
