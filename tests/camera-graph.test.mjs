import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERA_CHANNELS, channelKeys, keyTimeBetween, sampleCameraPath, setCameraChannel } from '../src/camera-graph.mjs';
import { anchorCameraPose, pathCameraAt } from '../src/camera-rig.mjs';
import { createFilmCamera } from '../src/film-model.mjs';

const near = (a, b, off = 1e-3) => assert.ok(Math.abs(a - b) <= off, `${a} is not ${b}`);
const key = (t, more = {}) => ({ t, x: t, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...more });
const camera = (keys, more = {}) => ({ ...createFilmCamera(), interpolation: 'linear', keys, ...more });

test('the lines go through the keys, and the speed is how fast the camera flies', () => {
  const path = sampleCameraPath(camera([key(0), key(2, { x: 8 })]), undefined, 40);
  assert.equal(path.t[0], 0);
  assert.equal(path.t.at(-1), 2);
  near(path.values.x.at(-1), 8);
  near(path.speed[20], 4, 0.05);
  assert.equal(sampleCameraPath(camera([]), undefined), null);
});
test('a turn past half way goes on instead of jumping, and a held key\'s cut is no speed', () => {
  const { values } = sampleCameraPath(camera([key(0, { yaw: 3 }), key(1, { yaw: -3 })]), undefined, 20);
  for (let i = 1; i < values.yaw.length; i++) assert.ok(Math.abs(values.yaw[i] - values.yaw[i - 1]) < 30);
  const held = sampleCameraPath(camera([key(0, { ease: 'hold' }), key(1, { x: 90 })]), undefined, 20);
  assert.ok(Math.max(...held.speed) < 1e-6);
});
test('a dragged value changes that key and nothing else of it', () => {
  const from = camera([key(0), key(1, { yaw: 0.3, ease: 'linear' }), key(2)]);
  const { keys } = setCameraChannel(from, 'y', 1, 5);
  assert.deepEqual([keys[1].y, keys[1].x, keys[1].ease], [5, 1, 'linear']);
  near(keys[1].yaw, 0.3);
  assert.deepEqual([keys[0], keys[2]], [from.keys[0], from.keys[2]]);
  near(setCameraChannel(from, 'yaw', 1, 90).keys[1].yaw, Math.PI / 2);
  assert.equal(setCameraChannel(from, 'y', 1.5, 5), null, 'there is no key there');
  assert.ok(setCameraChannel(from, 'fov', 1, 900).keys[1].fov <= 150);
});
test('on a camera that follows somebody a value is still where the camera is on the map', () => {
  const subjectAt = t => ({ x: 10 + t, y: 0, z: 0, yaw: 0 });
  const from = camera([0, 1, 2].map(t => anchorCameraPose(key(t, { x: 12 + t, z: 3 }), subjectAt(t))), { rig: 'follow' });
  const next = { ...from, ...setCameraChannel(from, 'z', 1, 6, subjectAt) };
  near(pathCameraAt(next, 1, subjectAt).z, 6);
  near(pathCameraAt(next, 1, subjectAt).x, 13);
});
test('a key pulled in time stops short of its neighbours, and stays where it is when they leave no room', () => {
  const keys = [key(1), key(2), key(4)];
  assert.equal(keyTimeBetween(keys, 2, 3, 10), 3);
  assert.equal(keyTimeBetween(keys, 2, 9, 10), 4 - 1 / 32);
  assert.equal(keyTimeBetween(keys, 2, 0, 10), 1 + 1 / 32);
  assert.deepEqual([keyTimeBetween(keys, 1, -5, 10), keyTimeBetween(keys, 4, 50, 10)], [0, 10]);
  const close = [key(1), key(1.02), key(1.04)];
  for (const to of [0, 1, 1.02, 1.03, 5]) assert.equal(keyTimeBetween(close, 1.02, to, 10), 1.02);
});
test('a lens or roll with a track of its own is dragged on that track', () => {
  const from = camera([key(0), key(2)], { tracks: { lens: [{ t: 0.5, v: 60 }, { t: 1.5, v: 30 }] } });
  assert.deepEqual(channelKeys(from, 'fov').map(row => row.t), [0.5, 1.5]);
  assert.equal(channelKeys(from, 'x'), from.keys);
  assert.deepEqual(setCameraChannel(from, 'fov', 1.5, 40).tracks.lens.map(row => row.v), [60, 40]);
  near(setCameraChannel(from, 'x', 0, 4).keys[0].fov, 90, 1e-6);
  assert.equal(Object.keys(CAMERA_CHANNELS).length, 7);
});
