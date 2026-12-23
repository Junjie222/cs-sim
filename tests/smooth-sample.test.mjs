import assert from 'node:assert/strict';
import { test } from 'node:test';
import { takeSubjectAt } from '../src/camera-rig.mjs';
import { sampleReplay } from '../src/replay.mjs';
import { smoothBetween, smoothTurn } from '../src/smooth-sample.mjs';

const frame = (x, extra = {}) => ({ x, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, ...extra });
const take = frames => ({ tickRate: 128, frames, events: [] });

test('the curve meets every tick, keeps an even speed even and never swings past a recorded value', () => {
  assert.equal(smoothBetween(0, 1, 2, 3, 0), 1);
  assert.equal(smoothBetween(0, 1, 2, 3, 1), 2);
  assert.ok(Math.abs(smoothBetween(0, 1, 2, 3, 0.3) - 1.3) < 1e-12);
  for (let u = 0; u <= 1; u += 0.05) {
    const value = smoothBetween(0, 0, 5, 5, u);
    assert.ok(value >= 0 && value <= 5);
    assert.equal(smoothBetween(3, 5, 5, 1, u), 5, 'a value that stands still stands still');
  }
});

test('the speed no longer jumps at a tick', () => {
  const values = [0, 1, 3, 6, 10, 15];
  const e = 1e-5;
  for (let i = 2; i < 4; i++) {
    const before = (values[i] - smoothBetween(values[i - 2], values[i - 1], values[i], values[i + 1], 1 - e)) / e;
    const after = (smoothBetween(values[i - 1], values[i], values[i + 1], values[i + 2], e) - values[i]) / e;
    assert.ok(Math.abs(before - after) < 1e-3, `${before} and ${after}`);
  }
});

test('a heading goes the short way round', () => {
  const value = smoothTurn(3, 3.1, -3.1, -3, 0.5);
  assert.ok(Math.abs(Math.abs(((value + Math.PI * 3) % (Math.PI * 2)) - Math.PI) - Math.PI) < 0.01 || Math.abs(Math.abs(value) - Math.PI) < 0.01);
});

test('a take is sampled smoothly on request: exact on ticks, the same place for the tracking camera, no curve across a teleport', () => {
  const replay = take([0, 1, 4, 9, 16, 25].map((x, i) => frame(x, { yaw: i * 0.2 })));
  for (let i = 0; i < 6; i++) assert.equal(sampleReplay(replay, i / 128, { smooth: true }).x, replay.frames[i].x);
  const middle = 2.5 / 128;
  const smooth = sampleReplay(replay, middle, { smooth: true });
  assert.equal(sampleReplay(replay, middle).x, 6.5);
  assert.ok(smooth.x > 6 && smooth.x < 6.5, 'a steady acceleration passes the middle below the straight line');
  const subject = takeSubjectAt(replay, middle, {}, { smooth: true });
  assert.ok(Math.abs(subject.x - smooth.x) < 1e-12 && Math.abs(subject.yaw - smooth.yaw) < 1e-12);
  const cut = take([frame(0), frame(1), frame(50, { teleport: true }), frame(51), frame(52)]);
  assert.equal(sampleReplay(cut, 1.5 / 128, { smooth: true }).x, 1);
  assert.equal(sampleReplay(cut, 0.5 / 128, { smooth: true }).x, 0.5);
  assert.ok(Math.abs(sampleReplay(cut, 2.5 / 128, { smooth: true }).x - 50.5) < 1e-9);
});

test('bots move on the same curve and a jump of one is not smeared', () => {
  const bot = (x, hp = 100) => ({ bots: [[x, 0, 0, 0, 0, hp, 0]] });
  const replay = take([0, 1, 4, 9, 16].map(x => frame(0, bot(x))));
  const x = sampleReplay(replay, 1.5 / 128, { smooth: true }).bots[0][0];
  assert.ok(x > 2 && x < 2.5, String(x));
  const jump = take([0, 1, 30, 31].map(at => frame(0, bot(at))));
  assert.equal(sampleReplay(jump, 1.5 / 128, { smooth: true }).bots[0][0], 1);
  assert.equal(sampleReplay(jump, 0.5 / 128, { smooth: true }).bots[0][0], 0.5);
});
