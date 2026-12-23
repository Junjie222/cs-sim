import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createFlightRecorder, fitFlight, smoothFlight } from '../src/flight-path.mjs';
import { evenSpeed, fitPath, freePath, normalizeSavedMoves, pathNumbers, placePath, reversePath, stretchLengths } from '../src/path-tools.mjs';
import { afterEffectsRows, blenderRows, motionFile, readMotion, sampleMotion } from '../src/camera-transfer.mjs';
import { normalizeCameraKeys, sampleCameraPath } from '../src/editor-camera.mjs';
import { createFilmCamera } from '../src/film-model.mjs';
import { pathCameraAt } from '../src/camera-rig.mjs';
import { verticalFov } from '../src/lens.mjs';

const RAD = Math.PI / 180;
const near = (a, b, within = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b} ${message}`);
const key = (t, x, more = {}) => ({ t, x, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...more });
const swoop = t => ({ x: 5 * Math.sin(t), y: 2 + 0.5 * Math.sin(2 * t), z: 5 * Math.cos(t), yaw: t * 1.4, pitch: 0.2 * Math.sin(t), roll: 0, fov: 75 + 5 * Math.sin(t) });

test('a flight becomes few keys that stay on what was flown', () => {
  const recorder = createFlightRecorder();
  for (let i = 0; i <= 600; i++) recorder.add(i / 100, swoop(i / 100));
  assert.equal(recorder.add(1, swoop(1)), false);
  const keys = fitFlight(recorder.samples);
  assert.ok(keys.length < 40, `${keys.length} keys for ${recorder.samples.length} samples`);
  let worst = 0;
  for (let t = 0; t <= 6; t += 0.05) { const a = sampleCameraPath(keys, t, 'spline'), b = swoop(t); worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)); }
  assert.ok(worst < 0.05, `${worst} m off`);
  near(keys.at(-1).t, 6);
});

test('a camera that stood still needs two keys', () => {
  assert.equal(fitFlight(Array.from({ length: 200 }, (_, i) => ({ t: i / 60, ...swoop(1) }))).length, 2);
});

test('smoothing takes out shake and keeps the ends', () => {
  const shaky = Array.from({ length: 300 }, (_, i) => ({ t: i / 60, ...swoop(i / 60), x: i / 60 + (i % 2 ? 0.05 : -0.05) }));
  const calm = smoothFlight(shaky, 0.5);
  assert.deepEqual([calm[0].x, calm.at(-1).x], [shaky[0].x, shaky.at(-1).x]);
  assert.ok(Math.abs(calm[150].x - 150 / 60) < 0.005);
  assert.equal(smoothFlight(shaky, 0), shaky);
});

const camera = { ...createFilmCamera(), interpolation: 'spline', keys: normalizeCameraKeys([key(0, 0), key(1, 9), key(4, 12), key(5, 30)]) };

test('even speed covers ground at one pace between the same ends', () => {
  const keys = evenSpeed(camera);
  assert.deepEqual([keys[0].t, keys.at(-1).t], [0, 5]);
  const speeds = stretchLengths({ ...camera, keys }).map((length, i) => length / (keys[i + 1].t - keys[i].t));
  assert.ok(Math.max(...speeds) / Math.min(...speeds) < 1.05, speeds.join(' '));
  assert.equal(evenSpeed({ ...camera, keys: camera.keys.slice(0, 2) }), null);
});

test('a path is stretched to a length, reversed and measured', () => {
  assert.deepEqual(fitPath(camera.keys, 2, 12).map(row => row.t), [2, 4, 10, 12]);
  assert.equal(fitPath(camera.keys, 2, 2), null);
  const curved = camera.keys.map((row, i) => i === 0 ? { ...row, curve: [0.5, 0, 0.9, 0.3] } : row);
  const back = reversePath(curved);
  assert.deepEqual(back.map(row => row.x), [30, 12, 9, 0]);
  back[2].curve.forEach((value, i) => near(value, [0.1, 0.7, 0.5, 1][i], 1e-9));
  for (const t of [0.2, 0.7, 2, 4.5]) near(sampleCameraPath(back, 5 - t, 'spline').x, sampleCameraPath(normalizeCameraKeys(curved), t, 'spline').x, 1e-3);
  const { metres, seconds } = pathNumbers({ ...camera, interpolation: 'linear' });
  near(metres, 30, 0.01);
  assert.equal(seconds, 5);
});

test('a saved move is put around the player wherever he is, or on its own spot', () => {
  const subjectAt = t => ({ x: 10 + t, y: 1, z: -4, yaw: 0.5 });
  const move = { ...freePath(camera, subjectAt), name: 'Slide' };
  const [saved] = normalizeSavedMoves(JSON.parse(JSON.stringify([move, move, { name: 'x', keys: [] }])));
  assert.equal(saved.name, 'Slide');
  const here = placePath(saved, 7, { placeAt: () => subjectAt(0) });
  near(here[1].x, 9, 1e-3);
  assert.equal(here[1].t, 8);
  const there = placePath(saved, 0, { placeAt: () => ({ x: 0, y: 0, z: 0, yaw: 0.5 + Math.PI }) });
  near(there[1].x - there[0].x, -9, 1e-3);
  near(placePath(saved, 0)[3].x, 30, 1e-4);
  // One aimed at a place remembers the place, for the same spot on the map.
  const aimed = normalizeSavedMoves([{ ...freePath({ ...camera, rig: 'watch', point: [1, 2, 3] }, () => ({ x: 1, y: 1, z: 3, yaw: 0 })), name: 'Site' }, { ...saved, name: 'Bad', point: [1, 'x', 3] }]);
  assert.deepEqual(aimed.map(row => row.point), [[1, 2, 3], undefined]);
  // One that rides along keeps its distance to him at every key.
  const riding = { ...camera, rig: 'follow', keys: camera.keys.map(row => ({ ...row, x: subjectAt(row.t).x + 2 })) };
  const elsewhere = t => ({ x: 3 * t, y: 0, z: 9, yaw: 0.5 });
  for (const row of placePath(freePath(riding, subjectAt), 1, { placeAt: elsewhere })) near(row.x, elsewhere(row.t).x + 2, 1e-3);
});

const rows = (count = 120) => sampleMotion({ start: 1, end: 1 + count / 60, fps: 60, width: 1920, height: 1080, poseAt: t => ({ ...swoop(t), pitch: Math.sin(t * 3), roll: 0.3 * Math.cos(t) }), subjectAt: t => ({ x: t, y: 0, z: 2 }) });

test('Blender gets the same picture: the same axes, turned to z up', () => {
  const motion = rows();
  assert.equal(motion.rows.length, 120);
  const up = new Matrix4().makeRotationX(Math.PI / 2);
  blenderRows(motion).forEach((row, i) => {
    const [, x, y, z, yaw, pitch, roll, fov] = motion.rows[i];
    const world = new Matrix4().makeRotationFromEuler(new Euler(pitch * RAD, yaw * RAD, roll * RAD, 'YXZ'));
    const look = new Vector3(0, 0, -1).transformDirection(world).transformDirection(up);
    const theirs = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(row[4], row[5], row[6], row[3]));
    near(look.distanceTo(theirs), 0, 1e-5);
    [x, -z, y].forEach((value, n) => near(row[n], value, 1e-5));
    near(2 * Math.atan(12 / row[7]), verticalFov(fov), 1e-4);
  });
});

test('After Effects gets the same picture: y down, z into the screen, turned by x then y then z', () => {
  const motion = rows();
  const flip = new Matrix4().makeScale(1, -1, -1);
  afterEffectsRows(motion).forEach((row, i) => {
    const [, , , , yaw, pitch, roll] = motion.rows[i];
    const world = new Matrix4().makeRotationFromEuler(new Euler(pitch * RAD, yaw * RAD, roll * RAD, 'YXZ'));
    const [a, b, c] = row.orientation.map(angle => angle * RAD);
    const layer = new Matrix4().makeRotationX(a).multiply(new Matrix4().makeRotationY(b)).multiply(new Matrix4().makeRotationZ(c));
    for (const [mine, theirs] of [[[0, 0, -1], [0, 0, 1]], [[0, 1, 0], [0, -1, 0]], [[1, 0, 0], [1, 0, 0]]]) {
      const want = new Vector3(...mine).transformDirection(world).applyMatrix4(flip);
      near(want.distanceTo(new Vector3(...theirs).transformDirection(layer)), 0, 1e-5);
    }
  });
  const side = afterEffectsRows({ height: 1080, rows: [[0, 0, 0, 0, 90, 10, 0, 90]] })[0];
  assert.ok(side.orientation.every(Number.isFinite));
});

test('the files say what they are and hold every frame', () => {
  const motion = rows(30);
  const blender = motionFile('py', motion, { name: 'My "shot"' });
  assert.match(blender, /NAME = "My \\"shot\\""/);
  assert.match(blender, /sensor_fit = 'VERTICAL'/);
  const effects = motionFile('jsx', motion, {});
  assert.doesNotThrow(() => new Function(effects));
  assert.equal(motionFile('csv', motion).trim().split('\n').length, 31);
  assert.throws(() => motionFile('exe', motion));
});

test('camera motion comes back from a table and from the JSON', () => {
  const motion = rows(120);
  const table = readMotion(motionFile('csv', motion), 'C:\\clips\\my move.csv');
  assert.equal(table.name, 'my move');
  for (const i of [0, 40, 119]) { const at = pathCameraAt(table.camera, i / 60); near(at.x, motion.rows[i][1], 0.05); near(Math.cos(at.yaw), Math.cos(motion.rows[i][4] * RAD), 0.02); }
  const late = readMotion('time,x,y,z,yaw,pitch\n22.5,0,1,2,0,0\n24,1,1,2,0,0\n25,2,1,2,0,0');
  assert.equal(late.start, 22.5, 'a table goes to the time written in it');
  assert.equal(late.camera.keys[0].t, 22.5);
  const exact = readMotion(motionFile('json', motion, { name: 'Path', camera, start: 1 }));
  assert.equal(exact.exact, true);
  assert.deepEqual(exact.camera.keys, camera.keys);
  const cutFilm = { ...motion, cuts: [0.5] };
  const fitted = readMotion(motionFile('json', cutFilm, { start: 1 }));
  assert.equal(fitted.start, 1);
  assert.ok(fitted.camera.keys.some(row => row.ease === 'hold'));
  for (const bad of ['', '{', '{"format":"other"}', 'a,b\n1,2', 'time,x,y,z,yaw,pitch\n1,a,b,c,d,e']) assert.throws(() => readMotion(bad), Error);
});
