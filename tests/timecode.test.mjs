import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTime, parseTime, speedText } from '../src/timecode.mjs';

test('a time is written like the timecode and reads back', () => {
  assert.equal(formatTime(83.456), '01:23.46');
  assert.equal(formatTime(59.999), '01:00.00');
  assert.equal(formatTime(3.25, 3), '00:03.250');
  assert.equal(formatTime(NaN), '00:00.00');
  assert.equal(parseTime(formatTime(83.25)), 83.25);
});
test('typed times: seconds, minutes, steps from now, ticks', () => {
  assert.equal(parseTime('12.25'), 12.25);
  assert.equal(parseTime('12,5 s'), 12.5);
  assert.equal(parseTime('.5'), 0.5);
  assert.equal(parseTime('1:05'), 65);
  assert.equal(parseTime('+1.5', { now: 10 }), 11.5);
  assert.equal(parseTime('-0.25', { now: 10 }), 9.75);
  assert.equal(parseTime('t256', { atTick: tick => tick / 128 }), 2);
  assert.equal(parseTime('t256', { atTick: () => null }), null, 'a tick the film leaves out');
  for (const bad of ['', 'abc', '1:2:3', '--1', null]) assert.equal(parseTime(bad), null);
});
test('speeds read short', () => {
  assert.deepEqual([0.05, 0.1, 0.25, 1, 1.5, 8].map(speedText), ['0.05×', '0.1×', '0.25×', '1×', '1.5×', '8×']);
});
