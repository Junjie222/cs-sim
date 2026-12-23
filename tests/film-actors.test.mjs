import assert from 'node:assert/strict';
import test from 'node:test';
import { addBlock, blockAt, blockEnd, blockSource, freezeBlock, moveActor, movedPoint, normalizeActors, normalizeActorTakes, normalizeBlocks, ownPoint, reverseBlock, slideBlock, speedBlock, splitBlock,
  stretchBlock, trimBlock } from '../src/film-actors.mjs';

const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-4, `${message ?? ''} ${a} is not ${b}`);
const take = (t, inAt, len, more) => ({ t, in: inAt, len, own: 'player', ...more });

test('a block runs its stretch of the source forwards, faster, backwards or not at all', () => {
  assert.equal(blockSource(take(2, 5, 4), 3), 6);
  assert.equal(blockSource(take(2, 5, 4, { speed: 2 }), 3), 7);
  assert.equal(blockSource(take(2, 5, 4, { reverse: true }), 3), 8);
  assert.equal(blockSource(take(2, 5, 4, { hold: true }), 3), 5);
  assert.equal(blockEnd(take(2, 5, 4, { speed: 2 })), 4);
  assert.deepEqual([blockAt([take(2, 5, 4)], 0).seconds, blockAt([take(2, 5, 4)], 0).still], [5, true], 'before it he stands as it begins');
  assert.deepEqual([blockAt([take(2, 5, 4)], 9).seconds, blockAt([take(2, 5, 4)], 9).still], [9, true], 'after it as it ended');
});

test('trimming keeps what is left on its moments', () => {
  for (const more of [{}, { reverse: true }, { speed: 2 }]) {
    const blocks = [take(2, 5, 4, more)];
    const before = blockSource(blocks[0], 3);
    const started = trimBlock(blocks, 0, 'start', 2.5, 20)[0], ended = trimBlock(blocks, 0, 'end', 3.5, 20)[0];
    near(blockSource(started, 3), before, 'start');
    near(blockSource(ended, 3), before, 'end');
    near(started.t, 2.5);
    near(blockEnd(ended), 3.5);
  }
  const wide = trimBlock([take(2, 1, 4)], 0, 'start', 0, 20)[0];
  near(wide.t, 1, 'no further than the source goes');
  near(blockEnd(trimBlock([take(2, 1, 4)], 0, 'end', 50, 9)[0]), 10);
});

test('sliding and stretching stay between the neighbours', () => {
  const blocks = [take(0, 0, 2), take(3, 0, 2), take(7, 0, 1)];
  near(slideBlock(blocks, 1, 0)[1].t, 2);
  near(slideBlock(blocks, 1, 20)[1].t, 5);
  assert.equal(slideBlock(blocks, 1, 3), null);
  const slower = stretchBlock(blocks, 1, 'end', 7)[1];
  near(slower.speed, 0.5);
  near(blockEnd(slower), 7);
  const early = stretchBlock(blocks, 1, 'start', 2)[1];
  near(blockEnd(early), 5);
  near(early.t, 2);
  assert.equal(stretchBlock(blocks, 1, 'start', 0)[1].t, 2, 'not over the one before');
  const pushed = speedBlock(blocks, 0, 0.5);
  near(pushed[1].t, 4, 'the next ones move along');
  near(pushed[2].t, 7);
  assert.equal(reverseBlock(blocks, 0)[0].reverse, true);
});

test('splitting and freezing leave no seam', () => {
  for (const more of [{}, { reverse: true }, { speed: 0.5 }]) {
    const blocks = [take(1, 2, 4, more)];
    const parts = splitBlock(blocks, 2);
    for (const t of [1.2, 1.99, 2.01, 4]) near(blockAt(parts, t).seconds, blockAt(blocks, t).seconds, `split ${t}`);
    const held = freezeBlock(blocks, 2, 1.5);
    assert.equal(held.length, 3);
    near(blockAt(held, 2.7).seconds, blockAt(blocks, 2).seconds);
    near(blockAt(held, 4).seconds, blockAt(blocks, 2.5).seconds, 'he goes on where he stopped');
  }
  assert.equal(splitBlock([take(1, 2, 4)], 0.5), null);
  assert.equal(freezeBlock([take(1, 2, 4)], 8), null);
  assert.equal(addBlock([take(0, 0, 4)], take(2, 0, 1))[1].t, 4, 'a taken place goes to the end');
});

test('an actor is moved and turned around where he stands', () => {
  const actor = { id: 1, name: 'A', of: 'player' };
  const from = { x: 3, y: 1, z: -2, yaw: 0.4 };
  const moved = moveActor(actor, from, { x: 10, y: 1.5, z: 4, yaw: 0.4 + Math.PI / 2 });
  const at = movedPoint(moved.move, from);
  near(at.x, 10); near(at.y, 1.5); near(at.z, 4);
  near(moved.move.turn, Math.PI / 2);
  // What was a metre in front of him is again.
  const ahead = movedPoint(moved.move, { x: 3 - Math.sin(0.4), y: 1, z: -2 - Math.cos(0.4) });
  near(ahead.x, 10 - Math.sin(0.4 + Math.PI / 2)); near(ahead.z, 4 - Math.cos(0.4 + Math.PI / 2));
  const back = ownPoint(moved.move, { x: 10, y: 1.5, z: 4 });
  near(back.x, 3); near(back.z, -2);
  const again = moveActor(moved, { x: 10, y: 1.5, z: 4, yaw: 0.4 + Math.PI / 2 }, from);
  assert.equal(again.move, undefined, 'put back it has no move left');
  assert.deepEqual(moveActor({ id: 2, name: 'B', spot: { x: 0, y: 0, z: 0, yaw: 0 } }, { x: 0, y: 0, z: 0, yaw: 0 }, { x: 2, y: 0, z: 1 }).spot, { x: 2, y: 0, z: 1, yaw: 0 });
});

test('a saved film keeps only what can be used', () => {
  assert.equal(normalizeActors(undefined), undefined);
  assert.equal(normalizeActors([{ id: 1 }, null, { id: 99, of: 'player' }]), undefined, 'nobody without a place');
  const actors = normalizeActors([{ id: 1, name: '  Me  again ', of: 'player', weapon: 9999, junk: 1 }, { id: 2, of: 'player' }, { id: 1, of: 3 }, { id: 4, spot: { x: 1, y: 2, z: 3, yaw: 9 }, team: 'ct', blocks: [{ t: 0, len: 2, take: 7 }] }], []);
  assert.deepEqual(actors, [{ id: 1, name: 'Me again', of: 'player' }, { id: 4, name: 'Actor 4', team: 'ct', spot: { x: 1, y: 2, z: 3, yaw: actors[1].spot.yaw } }]);
  const blocks = normalizeBlocks([take(3, 0, 2), take(0, 0, 4), { t: 1, len: 1 }, { t: Number.NaN, len: 1, own: 'player' }]);
  assert.deepEqual(blocks.map(({ t }) => t), [0, 4]);
  assert.deepEqual(normalizeBlocks(blocks), blocks, 'checking twice changes nothing');
  assert.equal(normalizeActorTakes([{ id: 1, packed: { rate: 128, count: 5, data: 'AAAA' } }]), undefined);
});
