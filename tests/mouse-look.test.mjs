import assert from 'node:assert/strict';
import test from 'node:test';
import { createMouseLook, equivalentSourceSensitivity, lockMouse, mouseTickWindow, sourceLookSensitivity } from '../src/mouse-look.mjs';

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

test('large turns leave less than one raw count for subsequent frames', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  look.add(400, -50);
  look.apply(pose, 1, 1 / 240);
  assert.ok(Math.abs(pose.yaw + 0.8) <= 0.0015 + 1e-10);
  assert.ok(Math.abs(pose.pitch - 0.1) <= 0.0015 + 1e-10);
  look.apply(pose, 1, 0.05);
  assert.ok(Math.abs(pose.yaw + 0.8) < 1e-10);
  assert.ok(Math.abs(pose.pitch - 0.1) < 1e-10);
});

test('raw capture retries ordinary pointer lock when unsupported or refused', async () => {
  for (const name of ['NotSupportedError', 'NotAllowedError']) {
    const attempts = [];
    const element = { async requestPointerLock(options) {
      attempts.push(options);
      if (options) throw Object.assign(new Error('raw mouse unavailable'), { name });
    } };
    await lockMouse(element, true);
    assert.deepEqual(attempts, [{ unadjustedMovement: true }, undefined]);
  }
});

test('catch-up ticks get their own turns while the camera can preview newer input', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  look.add(40, 0, 12);
  look.add(-40, -20, 20);

  look.apply(pose, 0.5, 1 / 128, false, 16);
  assert.ok(Math.abs(pose.yaw + 0.04) < 1e-10);
  const display = { ...pose };
  look.preview(display, 0.5, false);
  assert.ok(Math.abs(display.yaw) < 1e-10);
  assert.equal(display.pitch, 0.02);

  look.apply(pose, 0.5, 1 / 128, false, 24);
  assert.deepEqual(display, pose);
  look.apply(pose, 0.5, 1 / 128, false, 32);
  assert.deepEqual(display, pose);
});

test('multi-tick sub-stepping splits buffered 180-degree yaw evenly across sub-ticks', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  look.add(120, 0, 16);
  look.apply(pose, 1, 1 / 128, false, 16, 0, 3);
  const step1 = pose.yaw;
  look.apply(pose, 1, 1 / 128, false, 16, 0, 2);
  const step2 = pose.yaw - step1;
  look.apply(pose, 1, 1 / 128, false, 16, 0, 1);
  const step3 = pose.yaw - step1 - step2;
  assert.ok(Math.abs(step1 - step2) < 1e-10 && Math.abs(step2 - step3) < 1e-10);
  assert.ok(Math.abs(pose.yaw + 0.24) < 1e-10);
});

test('Counter-Strike sensitivity uses Source degrees per count and migrates a saved turn rate', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  look.add(1000, -500);
  look.apply(pose, sourceLookSensitivity(1), 1 / 128, false);
  assert.ok(Math.abs(pose.yaw + 22 * Math.PI / 180) < 1e-12);
  assert.ok(Math.abs(pose.pitch - 11 * Math.PI / 180) < 1e-12);
  for (const saved of [0.25, 0.85, 3]) {
    assert.ok(Math.abs(sourceLookSensitivity(equivalentSourceSensitivity(saved)) - saved) < 1e-12);
  }
});

test('raw catch-up ticks consume timestamped mouse samples without redistributing later input', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  look.add(40, 0, 16);
  look.add(-40, 10, 21);
  const first = mouseTickWindow(24, 1 / 128, 2, false);
  const second = mouseTickWindow(24, 0, 1, false);
  look.apply(pose, 1, 1 / 128, false, first.until, 0, first.subTicks);
  assert.ok(Math.abs(pose.yaw + 0.08) < 1e-12);
  assert.equal(pose.pitch, 0);
  look.apply(pose, 1, 1 / 128, false, second.until, 0, second.subTicks);
  assert.ok(Math.abs(pose.yaw) < 1e-12);
  assert.equal(pose.pitch, -0.02);
  assert.deepEqual(mouseTickWindow(24, 1 / 128, 2, true), { until: 24, subTicks: 2 });
  assert.deepEqual(mouseTickWindow(24, 1 / 128, 2, true, 20), { until: 20, subTicks: 1 });
});
