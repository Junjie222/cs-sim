import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prestrafe } from '../src/prestrafe.mjs';

const DT = 1 / 128;
function runner() {
  const state = {}; let mult = 1;
  return { state, go(seconds, { strafe = -1, rate = 0.6, speed = 250, forwards = true, onGround = true } = {}) {
    const speeds = [];
    for (let i = 0; i < Math.round(seconds / DT); i += 1) { mult = prestrafe(state, { strafe, turn: rate * DT, speed, forwards, onGround }); speeds.push(mult * 250); }
    return speeds;
  } };
}
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what}: ${a}, wanted ${b} +- ${e}`);

test('turning into the strafe climbs evenly to 276, holds, sinks and climbs again', () => {
  for (const [strafe, rate] of [[-1, 0.6], [1, -0.6], [-1, 4], [1, -0.02]]) {
    const s = runner().go(3, { strafe, rate });
    [[0.1, 256], [0.2, 262], [0.3, 268], [0.4, 274.5]].forEach(([t, want]) => near(s[Math.round(t / DT)], want, 2.5, `at ${t}`));
    const top = Math.max(...s); near(top, 276, 0.3, 'top'); assert.ok(top <= 276.01);
    const peak = s.findIndex(v => v >= 275.5) * DT; near(peak, 0.44, 0.05, 'peak time');
    assert.ok(s[Math.round((peak + 0.1) / DT)] > 274, 'held a moment');
    const low = Math.min(...s.slice(Math.round(peak / DT), Math.round((peak + 0.8) / DT))); assert.ok(low < 254, `sinks to ${low}`);
    assert.ok(Math.max(...s.slice(Math.round((peak + 0.8) / DT))) > 274, 'climbs again');
    for (let i = 1; i < s.length; i += 1) assert.ok(Math.abs(s[i] - s[i - 1]) < 1.5, 'no jumps');
  }
});
test('backwards a turn to either side counts', () => {
  for (const strafe of [-1, 1]) for (const rate of [0.6, -0.6]) near(Math.max(...runner().go(0.5, { strafe, rate, forwards: false })), 276, 0.5, 'top');
});
test('changing key and side together carries on', () => {
  const a = runner(), b = runner();
  a.go(0.2); const s = a.go(0.25, { strafe: 1, rate: -0.6 }); b.go(0.2); assert.deepEqual(s, b.go(0.25));
});
test('the wrong side gives nothing and takes what was built', () => {
  assert.ok(Math.max(...runner().go(1, { strafe: 1, rate: 0.6 })) <= 250.01);
  const r = runner(); r.go(0.45); near(r.go(0.05, { rate: -0.6 }).at(-1), 250, 0.01, 'lost');
});
test('it lasts 0.2 s without turning', () => {
  const r = runner(); const built = r.go(0.42).at(-1); const s = r.go(0.5, { rate: 0 });
  near(s[Math.round(0.17 / DT)], built, 1, 'kept'); near(s[Math.round(0.24 / DT)], 250, 0.01, 'gone');
});
test('no key or too slow: no bonus, and a moment of it loses nothing', () => {
  for (const pause of [{ strafe: 0 }, { speed: 240 }]) {
    assert.ok(Math.max(...runner().go(1, pause)) === 250);
    const r = runner(); const built = r.go(0.4).at(-1);
    assert.ok(r.go(0.08, pause).every(v => v === 250)); assert.ok(r.go(0.05).at(-1) >= built - 3);
  }
});
test('the air changes nothing', () => {
  const r = runner(); const built = r.go(0.4).at(-1);
  assert.ok(r.go(1, { onGround: false, speed: 290 }).every(v => v === built)); near(r.go(DT).at(-1), built, 1, 'after landing');
});
test('a mouse that moves only every second or third tick turns as well as a steady one', () => {
  for (const every of [2, 3]) {
    const steady = {}, jerky = {};
    for (let i = 0; i < 128; i += 1) {
      const more = { strafe: -1, speed: 250, forwards: true, onGround: true };
      near(prestrafe(jerky, { ...more, turn: i % every ? 0 : 0.01 }) * 250, prestrafe(steady, { ...more, turn: 0.005 }) * 250, 2, `tick ${i}`);
    }
  }
});
