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

test('a mouse stamp ahead of its arrival does not hold later input back', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  // Stamped 5 s in the future but delivered at 1000 ms: the frame at 1010 ms must use it and the one after it.
  look.add(10, 0, 6000, 1000);
  look.add(10, 0, 1005, 1005);
  look.apply(pose, 1, 1 / 128, false, 1010);
  assert.ok(Math.abs(pose.yaw + 20 * 0.002) < 1e-12);
});

test('over a long session the queue never holds input past the tick that covers its arrival', () => {
  // The frame loop as app.mjs runs it: 128 Hz ticks windowed by the real clock at frame start, at an uneven high FPS,
  // with 1000 Hz input whose stamps run up to 40 ms ahead of or 30 ms behind the page clock.
  const tick = 1000 / 128;
  for (const smooth of [false, true]) {
    const look = createMouseLook();
    const pose = { yaw: 0, pitch: 0 };
    let clock = 0;
    let accumulator = 0;
    let added = 0;
    let nextInput = 0;
    let applied = 0;
    let worst = 0;
    for (let frame = 0; frame < 20000; frame++) {
      const frameMs = 1.5 + (frame % 7) * 0.9 + (frame % 97 === 0 ? 40 : 0);
      for (; nextInput <= clock + frameMs; nextInput += 1) {
        look.add(1, 0, nextInput + Math.sin(nextInput / 700) * 35 + 5, nextInput);
        added += 1;
      }
      clock += frameMs;
      accumulator = Math.min(accumulator + frameMs, tick * 8);
      let ticks = 0;
      while (accumulator >= tick && ticks < 8) {
        const remaining = Math.min(8 - ticks, Math.floor((accumulator + 1e-9) / tick));
        accumulator -= tick;
        const { until, subTicks } = mouseTickWindow(clock, accumulator / 1000, remaining, smooth);
        const before = pose.yaw;
        look.apply(pose, 1, 1 / 128, smooth, until, 0, subTicks);
        const turned = pose.yaw - before;
        applied -= Math.atan2(Math.sin(turned), Math.cos(turned)) / 0.002;
        ticks += 1;
      }
      // Turned so far, in counts (smoothing may hold back under one count).
      const held = added - applied;
      worst = Math.max(worst, held);
    }
    assert.ok(worst <= Math.ceil(tick) + 2, `at most one tick of input waits (worst ${worst.toFixed(1)} counts, smooth ${smooth})`);
  }
});

test('Mouse Speed Limiter (MSL) caps yaw/pitch velocity per tick without post-swipe drift', () => {
  const look = createMouseLook();
  const pose = { yaw: 0, pitch: 0 };
  const tick = 1 / 128;
  const sens = sourceLookSensitivity(1); // 1 count = 0.022 deg
  const msl = { enabled: true, affectYaw: true, yawLimit: 256, affectPitch: true, pitchLimit: 0 };
  const expectedMaxRad = (256 * Math.PI / 180) * tick; // 2.0 deg per tick

  // Fast swipe (+500 counts = 11 deg >> 2 deg): yaw clamps at exactly 2 deg, pitch stays locked at 0
  look.add(500, 300);
  look.apply(pose, sens, tick, false, Infinity, 0, 1, msl);
  assert.ok(Math.abs(pose.yaw + expectedMaxRad) < 1e-12, `yaw clamped to -2 deg, got ${pose.yaw}`);
  assert.equal(pose.pitch, 0, 'pitch locked when pitchLimit = 0');

  // Excess mouse counts from the fast swipe must be discarded cleanly (no drift on the next tick)
  const yawAfterFast = pose.yaw;
  look.apply(pose, sens, tick, false, Infinity, 0, 1, msl);
  assert.equal(pose.yaw, yawAfterFast);

  // Slow swipe below limit (10 counts = 0.22 deg < 2 deg): passes 1:1 untouched when pitchLimit is raised
  look.add(10, -10);
  look.apply(pose, sens, tick, false, Infinity, 0, 1, { ...msl, pitchLimit: 320 });
  assert.ok(Math.abs((pose.yaw - yawAfterFast) + 10 * 0.022 * Math.PI / 180) < 1e-12);
  assert.ok(Math.abs(pose.pitch - 10 * 0.022 * Math.PI / 180) < 1e-12);

  // Disabled MSL leaves the exact same fast swipe uncapped
  const poseOff = { yaw: 0, pitch: 0 };
  look.add(500, -100);
  look.apply(poseOff, sens, tick, false, Infinity, 0, 1, { ...msl, enabled: false });
  assert.ok(Math.abs(poseOff.yaw + 500 * 0.022 * Math.PI / 180) < 1e-12);
});
