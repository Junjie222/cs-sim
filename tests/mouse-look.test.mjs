import assert from 'node:assert/strict';
import test from 'node:test';
import { createMouseLook, lockMouse } from '../src/mouse-look.mjs';

test('mouse smoothing preserves the total turn across render rates', () => {
  const angle = rate => {
    const look = createMouseLook();
    const pose = { yaw: 0, pitch: 0 };
    look.add(11, -2);
    look.add(39, -8);
    look.apply(pose, 1, 1 / rate);
    const first = pose.yaw;
    for (let i = 0; i < rate / 2; i++) look.apply(pose, 1, 1 / rate);
    return { first, ...pose };
  };
  for (const rate of [30, 60, 144, 240]) {
    const { first, yaw, pitch } = angle(rate);
    assert.ok(first < -0.06);
    assert.ok(Math.abs(yaw + 0.1) < 1e-10);
    assert.ok(Math.abs(pitch - 0.02) < 1e-10);
  }
});

test('clearing capture discards pending mouse movement and bypass applies it immediately', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  look.add(100, 50);
  look.reset();
  look.apply(pose, 2, 1 / 240);
  assert.deepEqual(pose, { yaw: 0, pitch: 0 });
  look.add(125, -500);
  look.apply(pose, 2, 1 / 240, false);
  assert.equal(pose.yaw, -0.5);
  assert.equal(pose.pitch, 1.53);
});

test('raw capture retries ordinary pointer lock only when unsupported', async () => {
  const attempts = [];
  const element = { async requestPointerLock(options) {
    attempts.push(options);
    if (options) throw Object.assign(new Error('raw mouse unavailable'), { name: 'NotSupportedError' });
  } };
  await lockMouse(element, true);
  assert.deepEqual(attempts, [{ unadjustedMovement: true }, undefined]);
});
