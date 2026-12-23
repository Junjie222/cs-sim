import test from 'node:test';
import assert from 'node:assert/strict';
import { takeCuesOf } from '../src/look-cues.mjs';
import { createFilmClock } from '../src/film-time.mjs';

const frames = Array.from({ length: 65 }, (_, tick) => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, weapon: 0, shot: true, practiceBots: true, bots: [[4, 0, 0, 0, 0, tick < 32 ? 100 : 0], [8, 0, 0, 0, 0, tick < 40 ? 100 : 0]] }));
const replay = { tickRate: 64, frames };

test('a kill sets off its wave where the body falls, also when that person was moved', () => {
  const clock = createFilmClock(undefined, 1), actors = [{ id: 1, of: 0, move: { x: 0, y: 0, z: 5, turn: 0 } }];
  const plain = takeCuesOf(replay, clock);
  assert.deepEqual(plain.kills.map(({ x, z }) => [x, z]), [[4, 0], [8, 0]]);
  const moved = takeCuesOf(replay, clock, actors, bot => bot === 0 ? { x: 4, y: 0, z: 5 } : undefined);
  assert.deepEqual(moved.kills.map(({ x, z }) => [x, z]), [[4, 5], [8, 0]]);
  assert.equal(takeCuesOf(replay, clock, actors, () => assert.fail('asked again')), moved, 'worked out once for a list of people');
});
