import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraPathPoints, cameraPathRuns } from '../src/camera-path-preview.mjs';
import { anchorCameraPose, anchorMissingKeys, keysForNewRig, pathCameraAt, takeSubjectAt } from '../src/camera-rig.mjs';
import { CAMERA_MATH, normalizeCameraKeys, ORIGINAL_CAMERA_MATH } from '../src/editor-camera.mjs';
import { filmFromEdit } from '../src/film-model.mjs';
import { sampleReplay } from '../src/replay.mjs';

const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const close = (actual, expected, epsilon = 1e-6, what = '') =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${what} ${actual} should be within ${epsilon} of ${expected}`);
const samePose = (a, b, epsilon = 1e-6) => {
  for (const field of ['x', 'y', 'z', 'roll', 'fov']) close(a[field], b[field], epsilon, field);
  for (const field of ['yaw', 'pitch']) close(wrap(a[field] - b[field]), 0, epsilon, field);
};

// A player who runs a curve while turning, faster in the middle, so nothing about them is linear between two keys.
const subjectAt = t => ({ x: 4 * t + 3 * Math.sin(t), y: 1 + 0.5 * Math.sin(2 * t), z: -6 * Math.sin(t / 2), yaw: wrap(1.3 * t + Math.sin(3 * t)) });
// The camera keyed 3 m behind the player, looking the way they face.
const chase = t => {
  const player = subjectAt(t);
  return anchorCameraPose({ t, x: player.x + 3 * Math.sin(player.yaw), y: player.y + 1.6, z: player.z + 3 * Math.cos(player.yaw), yaw: player.yaw,
    pitch: -0.1, roll: 0, fov: 80 }, player);
};
const camera = (rig, keys, math = CAMERA_MATH) => ({ keys: normalizeCameraKeys(keys), interpolation: 'smooth', rig, math });

test('Follow rides with the player between keys as each key framed them', () => {
  for (const math of [ORIGINAL_CAMERA_MATH, CAMERA_MATH]) {
    const film = camera('follow', [chase(0), chase(3), chase(6)], math);
    for (let t = 0; t <= 6; t += 0.25) samePose(pathCameraAt(film, t, subjectAt), chase(t), 1e-6);
  }
});

test('Watch keeps the player where each key had them in the picture', () => {
  // Both keys aim straight at the chest, so every moment between must too.
  const aimed = (t, x, z) => {
    const player = subjectAt(t);
    const [dx, dy, dz] = [player.x - x, player.y + 1.2 - 5, player.z - z];
    return anchorCameraPose({ t, x, y: 5, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), roll: 0, fov: 60 }, player);
  };
  const film = camera('watch', [aimed(0, -8, 12), aimed(5, 20, 14)]);
  for (let t = 0; t <= 5; t += 0.2) {
    const pose = pathCameraAt(film, t, subjectAt);
    const expected = aimed(t, pose.x, pose.z);
    close(wrap(pose.yaw - expected.yaw), 0, 1e-6, `yaw at ${t}`);
    close(pose.pitch, Math.atan2(subjectAt(t).y + 1.2 - pose.y, Math.hypot(subjectAt(t).x - pose.x, subjectAt(t).z - pose.z)), 1e-6, `pitch at ${t}`);
  }
});

test('every key of a rigged path shows the picture it was keyed with', () => {
  const keys = [chase(0), { ...chase(2), yaw: 2, pitch: 0.3, x: 9 }, chase(4.5)];
  for (const rig of ['own', 'watch', 'follow']) for (const math of [ORIGINAL_CAMERA_MATH, CAMERA_MATH]) {
    for (const keyed of keys) samePose(pathCameraAt(camera(rig, keys, math), keyed.t, subjectAt), keyed, 1e-9);
  }
});

test('a key made at a crouching player\'s eyes keeps its picture when the camera starts to watch them', () => {
  const player = subjectAt(2);
  const eyes = anchorCameraPose({ t: 2, x: player.x, y: player.y + 1.168, z: player.z, yaw: player.yaw - 0.2, pitch: 0.35, roll: 0, fov: 90 }, player);
  const own = camera('own', [eyes, { ...chase(5), y: 6 }]);
  const watch = { ...own, rig: 'watch', keys: keysForNewRig(own, subjectAt) };
  for (const keyed of own.keys) samePose(pathCameraAt(watch, keyed.t, subjectAt), keyed, 1e-9);
});

test('keying what the rigged path shows adds that picture as a key', () => {
  const film = camera('follow', [chase(0), { ...chase(4), x: 30, pitch: 0.4 }]);
  const shown = pathCameraAt(film, 1.7, subjectAt);
  const added = camera('follow', [...film.keys, anchorCameraPose({ ...shown, t: 1.7 }, subjectAt(1.7))]);
  samePose(pathCameraAt(added, 1.7, subjectAt), shown, 1e-9);
});

test('changing the rig keeps every key\'s picture and remembers where the player is then', () => {
  // The keys were retimed after they were made, so their anchors are from another moment.
  const stale = { ...camera('follow', [chase(0), chase(3)]), keys: normalizeCameraKeys([chase(0), { ...chase(3), t: 5 }]) };
  const before = stale.keys.map(keyed => pathCameraAt(stale, keyed.t, subjectAt));
  for (const rig of ['own', 'watch']) {
    const next = { ...stale, rig, keys: keysForNewRig(stale, subjectAt) };
    next.keys.forEach((keyed, index) => {
      samePose(pathCameraAt(next, keyed.t, subjectAt), before[index], 1e-9);
      close(keyed.anchor.x, subjectAt(keyed.t).x, 1e-9);
    });
  }
});

test('rigged keys saved without an anchor are given one when the take opens', () => {
  const plain = [chase(0), chase(3)].map(({ anchor, ...keyed }) => keyed);
  const keys = anchorMissingKeys(normalizeCameraKeys(plain), subjectAt);
  assert.ok(keys.every(keyed => keyed.anchor));
  const kept = normalizeCameraKeys([chase(0)]);
  assert.equal(anchorMissingKeys(kept, subjectAt), kept);
  const film = filmFromEdit({ cameraKeys: plain, cameraRig: 'follow' }, { subjectAt });
  samePose(pathCameraAt(film.camera, 1.4, subjectAt), chase(1.4), 1e-6);
  // Without a player to ask, the path is flown as it was keyed.
  assert.ok(pathCameraAt(filmFromEdit({ cameraKeys: plain, cameraRig: 'follow' }).camera, 1.4));
});

test('the 3D path preview draws the camera that is filmed', () => {
  const film = camera('follow', [chase(0), chase(4)]);
  const poseAt = t => pathCameraAt(film, t, subjectAt);
  const points = cameraPathPoints(film.keys, film.interpolation, poseAt);
  assert.deepEqual(points.slice(0, 3), [poseAt(0).x, poseAt(0).y, poseAt(0).z]);
  assert.deepEqual(points.slice(-3), [poseAt(4).x, poseAt(4).y, poseAt(4).z]);
  // Every drawn point lies on the chase the film shows, which is nowhere near the straight line between the two keys.
  for (const run of cameraPathRuns(film.keys, film.interpolation, poseAt, true)) for (let i = 0; i < run.length; i += 3) {
    let nearest = Infinity;
    for (let t = 0; t <= 4; t += 0.001) { const pose = chase(t); nearest = Math.min(nearest, Math.hypot(pose.x - run[i], pose.y - run[i + 1], pose.z - run[i + 2])); }
    assert.ok(nearest < 0.02, `a preview point is ${nearest.toFixed(3)} m off the filmed path`);
  }
  // A hold key ends its line. Riding with the player, the held camera still moves with them.
  const held = camera('own', [{ ...chase(0), ease: 'hold' }, chase(2), chase(4)]);
  assert.equal(cameraPathRuns(held.keys, held.interpolation, t => pathCameraAt(held, t, subjectAt), false).length, 1);
});

test('the quick player lookup agrees with the replay that is drawn', () => {
  const replay = { tickRate: 64, frames: Array.from({ length: 40 }, (_, tick) => ({ x: tick * 0.1, y: 1 + tick % 5, z: -tick, yaw: wrap(3 + tick * 0.05),
    vx: 0, vy: 0, vz: 0, pitch: 0, grounded: true, crouched: false, weapon: 0, ...(tick === 20 && { teleport: true, x: 90 }) })) };
  for (const seconds of [-1, 0, 0.005, 1 / 64, 0.2, 0.2503, 19.5 / 64, 20 / 64, 0.6, 5]) {
    const drawn = sampleReplay(replay, seconds);
    const found = takeSubjectAt(replay, seconds);
    for (const field of ['x', 'y', 'z']) close(found[field], drawn[field], 1e-9, `${field} at ${seconds}`);
    close(wrap(found.yaw - drawn.yaw), 0, 1e-9, `yaw at ${seconds}`);
  }
  assert.equal(takeSubjectAt(null, 1), null);
});
