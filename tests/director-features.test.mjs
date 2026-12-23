import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyHandheld, CAMERA_KEY_EASES, handheldOffset, normalizeCameraKeys, retimeCameraKeys, sampleCameraPath,
} from '../src/editor-camera.mjs';
import { cameraPathRuns } from '../src/camera-path-preview.mjs';
import { anchorCameraPose, normalizeCameraRig, rigCameraPose } from '../src/camera-rig.mjs';
import { clickKeyPick, createKeyPicks, keepKeyPicks, shiftKeyPicks, sweepKeyPicks } from '../src/key-picks.mjs';
import { snapDelta, snapTargets, snapTime } from '../src/timeline-snap.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

const close = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);

test('per-key ease modes preserve key positions, rest cleanly, and isolate hold cuts', () => {
  assert.deepEqual([...CAMERA_KEY_EASES], ['smooth', 'ease', 'ease-in', 'ease-out', 'linear', 'hold']);
  const keys = normalizeCameraKeys([
    { t: 0, x: 0, y: 1, z: 0, yaw: 0, pitch: 0, fov: 80, ease: 'hold' },
    { t: 2, x: 10, y: 1, z: 0, yaw: 0, pitch: 0, fov: 60, ease: 'ease-out' },
    { t: 4, x: 20, y: 1, z: 0, yaw: 0, pitch: 0, fov: 60, ease: 'ease-in' },
  ]);
  assert.equal(keys[0].ease, 'hold');
  // Hold keeps key 0 until key 1's time, then cuts directly to key 1.
  close(sampleCameraPath(keys, 1.999).x, 0);
  close(sampleCameraPath(keys, 1.999).fov, 80);
  close(sampleCameraPath(keys, 2).x, 10);
  close(sampleCameraPath(keys, 2).fov, 60);
  // Ease-out starts from rest, ease-in arrives at rest.
  const startSpeed = sampleCameraPath(keys, 2.02).x - sampleCameraPath(keys, 2).x;
  const midSpeed = sampleCameraPath(keys, 3.01).x - sampleCameraPath(keys, 2.99).x;
  const endSpeed = sampleCameraPath(keys, 4).x - sampleCameraPath(keys, 3.98).x;
  assert.ok(midSpeed > startSpeed * 2);
  assert.ok(midSpeed > endSpeed * 2);
  // Hold cut splits 3D preview curve runs.
  const runs = cameraPathRuns(keys);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].slice(0, 3), [10, 1, 0]);
  assert.deepEqual(runs[0].slice(-3), [20, 1, 0]);
});

test('retimeCameraKeys spaces keys evenly and respects maxTime', () => {
  const keys = normalizeCameraKeys([
    { t: 1, x: 0, y: 0, z: 0 },
    { t: 1.5, x: 5, y: 0, z: 0 },
    { t: 8, x: 10, y: 0, z: 0 },
  ]);
  assert.deepEqual(retimeCameraKeys(keys, 2).map(k => k.t), [1, 3, 5]);
  assert.deepEqual(retimeCameraKeys(keys, 5, 5).map(k => k.t), [1, 3, 5]);
});

test('handheld pace scales speed and applyHandheld moves along camera-local axes', () => {
  const slow = handheldOffset(1.0, 0.5, 0.5, 7);
  const fast = handheldOffset(0.5, 0.5, 1.0, 7);
  close(slow.yaw, fast.yaw, 1e-12);
  close(slow.x, fast.x, 1e-12);
  const posed = applyHandheld({ x: 0, y: 1, z: 0, yaw: Math.PI / 2, pitch: 0, roll: 0, fov: 70 }, { x: 1, y: 0.5, z: 0, yaw: 0.1, pitch: 0, roll: 0 });
  close(posed.x, 0, 1e-6);
  close(posed.z, -1, 1e-6);
  close(posed.y, 1.5, 1e-6);
  close(posed.yaw, Math.PI / 2 + 0.1, 1e-6);
});

test('key-picks handles single, toggle, range, sweep, keep and shift', () => {
  const times = [1, 2, 3, 4, 5];
  let picks = clickKeyPick(createKeyPicks(), times, 2);
  assert.deepEqual(picks.times, [2]);
  picks = clickKeyPick(picks, times, 4, { extend: true });
  assert.deepEqual(picks.times, [2, 3, 4]);
  picks = clickKeyPick(picks, times, 3, { toggle: true });
  assert.deepEqual(picks.times, [2, 4]);
  assert.deepEqual(sweepKeyPicks(times, 4.5, 1.5).times, [2, 3, 4]);
  assert.deepEqual(shiftKeyPicks(picks, 0.5).times, [2.5, 4.5]);
  assert.deepEqual(keepKeyPicks(picks, [1, 4, 5]).times, [4]);
});

test('timeline-snap finds edges and snaps batch deltas inside bounds', () => {
  const targets = snapTargets({
    cameraKeys: [{ t: 1 }, { t: 4 }],
    lookTracks: { dof: [{ t: 2.5 }] },
    highlights: [3.2],
    playhead: 1.5,
    trimIn: 0.5,
    trimOut: 5.5,
    duration: 6,
    skipTimes: [4],
  });
  assert.deepEqual(targets, [0, 0.5, 1, 1.5, 2.5, 3.2, 5.5, 6]);
  assert.deepEqual(snapTime(2.47, targets, 0.05), { t: 2.5, snapped: true, edge: 2.5 });
  assert.equal(snapTime(2.2, targets, 0.05).snapped, false);
  const moved = snapDelta(0.18, [2, 3], [3.2], 0.05, -2, 2);
  assert.equal(moved.snapped, true);
  close(moved.delta, 0.2, 1e-6);
});

test('camera-rig preserves framing in watch mode and orbits with player in follow mode', () => {
  assert.equal(normalizeCameraRig('bogus'), 'own');
  const startPlayer = { x: 0, y: 0, z: 0, yaw: 0 };
  const keyed = anchorCameraPose({ x: 0, y: 1.2, z: 5, yaw: 0, pitch: 0, roll: 0, fov: 70 }, startPlayer);
  const movedRight = { x: 5, y: 0, z: 0, yaw: 0 };
  const watched = rigCameraPose(keyed, 'watch', keyed.anchor, movedRight);
  close(watched.x, 0, 1e-6);
  close(watched.yaw, -Math.PI / 4, 1e-6);

  const turned = { x: 2, y: 0, z: 3, yaw: Math.PI / 2 };
  const followed = rigCameraPose(keyed, 'follow', keyed.anchor, turned);
  close(followed.x, 7, 1e-6);
  close(followed.z, 3, 1e-6);
  close(followed.yaw, Math.PI / 2, 1e-6);
});

test('take-edit preserves non-default handheldPace and cameraRig and omits defaults', () => {
  const plain = normalizeTakeEdit({ cameraKeys: [], handheld: 0.5, handheldPace: 1, cameraRig: 'own' });
  assert.equal('handheldPace' in plain, false);
  assert.equal('cameraRig' in plain, false);
  const custom = normalizeTakeEdit({
    cameraKeys: [{ t: 1, x: 0, y: 0, z: 0, ease: 'hold', anchor: { x: 2, y: 3, z: 4, yaw: 0.5 } }],
    handheld: 0.4, handheldPace: 2.25, cameraRig: 'follow',
  });
  assert.equal(custom.handheldPace, 2.25);
  assert.equal(custom.cameraRig, 'follow');
  assert.equal(custom.cameraKeys[0].ease, 'hold');
  assert.deepEqual(custom.cameraKeys[0].anchor, { x: 2, y: 3, z: 4, yaw: 0.5 });
});
