import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Quaternion, Vector3 } from 'three';
import { anglesFromQuat, quatExp, quatFromAngles, quatLog, quatMul, quatRotate, slerp } from '../src/quat.mjs';
import { curveAt, curveKeys, CURVE_PRESETS, curvePreset, easeWholePath, normalizeCurve } from '../src/camera-curve.mjs';
import { normalizeCameraKeys, sampleCameraPath } from '../src/editor-camera.mjs';
import { fovOfLens, LENSES, lensOfFov, lensText, parseLens } from '../src/lens.mjs';

const near = (a, b, within = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b} ${message}`);
const key = (t, x, more = {}) => ({ t, x, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...more });

test('rotations agree with three.js in the order the camera uses', () => {
  for (let i = 0; i < 300; i++) {
    const angles = { yaw: Math.sin(i * 7.1) * 3.1, pitch: Math.sin(i * 3.3) * 1.5, roll: Math.cos(i * 1.7) * 2 };
    const theirs = new Quaternion().setFromEuler(new Euler(angles.pitch, angles.yaw, angles.roll, 'YXZ'));
    const mine = quatFromAngles(angles);
    [theirs.x, theirs.y, theirs.z, theirs.w].forEach((value, n) => near(mine[n], value, 1e-12));
    const back = anglesFromQuat(mine);
    for (const name of ['yaw', 'pitch', 'roll']) near(Math.sin(back[name]), Math.sin(angles[name]), 1e-7, name);
    const turned = new Vector3(1, 2, 3).applyQuaternion(theirs);
    quatRotate(mine, [1, 2, 3]).forEach((value, n) => near(value, turned.getComponent(n), 1e-9));
    const again = quatExp(quatLog(mine));
    near(Math.abs(again.reduce((sum, value, n) => sum + value * mine[n], 0)), 1, 1e-9);
  }
  const half = slerp(quatFromAngles({ yaw: 3 }), quatFromAngles({ yaw: -3 }), 0.5);
  near(Math.abs(anglesFromQuat(half).yaw), Math.PI, 1e-9, 'the short way round');
  assert.equal(quatMul([0, 0, 0, 1], [0, 0, 0, 1])[3], 1);
});

test('a timing curve starts at 0, ends at 1 and never runs back', () => {
  for (const { curve } of Object.values(CURVE_PRESETS)) {
    let before = 0;
    for (let i = 0; i <= 200; i++) { const at = curveAt(curve, i / 200); assert.ok(at >= before - 1e-9); before = at; }
    assert.equal(curveAt(curve, 0), 0);
    assert.equal(curveAt(curve, 1), 1);
  }
  near(curveAt(CURVE_PRESETS.linear.curve, 0.3), 0.3);
  near(curveAt(CURVE_PRESETS.both.curve, 0.5), 0.5, 1e-6);
  assert.ok(curveAt(CURVE_PRESETS.in.curve, 0.3) < 0.2);
  assert.equal(curvePreset([0.42, 0, 0.58, 1]), 'both');
  assert.equal(curvePreset([0.1, 0.9, 0.2, 0.3]), null);
  assert.equal(normalizeCurve([0, 1, 'x', 1]), undefined);
  assert.deepEqual(normalizeCurve([-1, 0.12345, 2, 1]), [0, 0.123, 1, 1]);
});

test('a curve changes when the camera is where, not where it goes', () => {
  const keys = normalizeCameraKeys([key(0, 0), key(2, 10), key(4, 10, { z: 8 })]);
  const eased = curveKeys(keys, [0], CURVE_PRESETS.in.curve);
  assert.deepEqual(eased[0].curve, [...CURVE_PRESETS.in.curve]);
  assert.equal(eased[1].curve, undefined);
  const plain = sampleCameraPath(keys, 2 * curveAt(CURVE_PRESETS.in.curve, 0.5), 'spline');
  const timed = sampleCameraPath(eased, 1, 'spline');
  near(plain.x, timed.x, 1e-6);
  near(plain.z, timed.z, 1e-6);
  assert.equal(curveKeys(eased, [0]).some(row => row.curve), false);
  const ends = easeWholePath(keys, 'ends');
  assert.ok(ends[0].curve && ends[1].curve && !ends[2].curve);
  assert.equal(easeWholePath(ends, 'none').some(row => row.curve), false);
});

test('a smooth path goes through every key without a jolt', () => {
  const keys = normalizeCameraKeys([key(0, 0, { yaw: 3 }), key(1, 4, { yaw: -3, pitch: 0.4 }), key(3, 6, { z: 5, yaw: -2, roll: 0.3 }), key(3.5, 2, { z: 7, yaw: 1 }), key(6, 0)]);
  for (const row of keys) { const at = sampleCameraPath(keys, row.t, 'spline'); for (const name of ['x', 'z', 'fov']) near(at[name], row[name], 1e-6, name); near(Math.cos(at.yaw), Math.cos(row.yaw), 1e-6); }
  const speed = t => { const a = sampleCameraPath(keys, t - 1e-3, 'spline'), b = sampleCameraPath(keys, t + 1e-3, 'spline'); return (b.x - a.x) / 2e-3; };
  for (const { t } of keys.slice(1, -1)) near(speed(t - 0.004), speed(t + 0.004), 0.25, `speed through ${t}`);
  let most = 0, last = null;
  for (let t = 0; t <= 6; t += 0.01) { const q = quatFromAngles(sampleCameraPath(keys, t, 'spline')); if (last) most = Math.max(most, 2 * Math.acos(Math.min(1, Math.abs(q.reduce((sum, value, i) => sum + value * last[i], 0))))); last = q; }
  assert.ok(most < 0.12, `turned ${most} in a hundredth`);
});

test('a held key stays put and then cuts in a smooth path', () => {
  const keys = normalizeCameraKeys([key(0, 0), key(1, 2, { ease: 'hold' }), key(2, 50), key(3, 52)]);
  near(sampleCameraPath(keys, 1.9, 'spline').x, 2);
  near(sampleCameraPath(keys, 2, 'spline').x, 50);
  assert.ok(sampleCameraPath(keys, 0.5, 'spline').x < 2.01, 'the far side of a cut does not pull on the path');
});

test('lenses are named by their focal length', () => {
  for (const mm of LENSES) near(lensOfFov(fovOfLens(mm)), mm, 1e-9);
  assert.equal(lensText(fovOfLens(35)), '35 mm');
  near(parseLens('50mm'), fovOfLens(50));
  assert.equal(parseLens('75'), 75);
  assert.equal(parseLens('90°'), 90);
  assert.equal(parseLens('wide'), null);
});
