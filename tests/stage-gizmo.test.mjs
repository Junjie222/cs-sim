import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { alongAxis, createStageThings, distanceTo, facing, handleSize, onLevel, pointerRay, spreadTags } from '../src/stage-gizmo.mjs';
import { projectPoint, viewProjection } from '../src/path-handles.mjs';

const near = (a, b, message) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 1e-4, `${message ?? ''} ${a} is not ${b}`));
function lens({ x = 0, y = 0, z = 0, yaw = 0, pitch = 0, fov = 70 } = {}) {
  const camera = new PerspectiveCamera(fov, 16 / 9, 0.05, 500);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  camera.position.set(x, y, z);
  camera.updateMatrixWorld();
  return camera;
}

test('the ray through a pixel goes through what is drawn there', () => {
  const camera = lens({ x: 3, y: 2, z: 8, yaw: 0.4, pitch: -0.3 });
  for (const point of [{ x: 1, y: 0, z: 0 }, { x: -2, y: 1.4, z: -6 }]) {
    const at = projectPoint(viewProjection(camera), point, 1280, 720);
    const { origin, dir } = pointerRay(camera, at.x, at.y, 1280, 720);
    near(origin, [3, 2, 8]);
    const distance = Math.hypot(point.x - 3, point.y - 2, point.z - 8);
    near(origin.map((value, i) => value + dir[i] * distance), [point.x, point.y, point.z]);
  }
});

test('an arrow is pulled along its own line only', () => {
  const ray = { origin: [2, 5, 10], dir: [0, 0, -1] };
  assert.ok(Math.abs(alongAxis(ray, [0, 1, 0], [1, 0, 0]) - 2) < 1e-9);
  assert.ok(Math.abs(alongAxis(ray, [0, 1, 0], [0, 1, 0]) - 4) < 1e-9);
  assert.equal(alongAxis(ray, [0, 1, 0], [0, 0, 1]), null, 'looking down the arrow says nothing');
});

test('the ground is met in front of the eye and not out of reach', () => {
  near(onLevel({ origin: [0, 2, 0], dir: [0, -Math.SQRT1_2, -Math.SQRT1_2] }, 0), [0, 0, -2]);
  assert.equal(onLevel({ origin: [0, 2, 0], dir: [0, Math.SQRT1_2, -Math.SQRT1_2] }, 0), null);
  assert.equal(onLevel({ origin: [0, 2, 0], dir: [0, 0, -1] }, 0), null);
  assert.equal(onLevel({ origin: [0, 2, 0], dir: [0, -0.001, -1] }, 0), null);
});

test('facing is the way the cameras count yaw and pitch', () => {
  near(facing(0), [0, 0, -1]);
  near(facing(Math.PI / 2), [-1, 0, 0]);
  near(facing(0, Math.PI / 2), [0, 1, 0]);
  assert.ok(handleSize(0) > 0 && handleSize(1000) <= 3);
  assert.equal(distanceTo([{ x: 0, y: 0 }, { x: 10, y: 0 }], 5, 4), 4);
  assert.equal(distanceTo([{ x: 0, y: 0 }], 3, 4), 5);
});

test('features add their things once and can take them back', () => {
  const things = createStageThings();
  let told = 0;
  things.onChange(() => { told++; });
  const remove = things.add({ id: 'lights', things: () => [] });
  assert.throws(() => things.add({ id: 'lights', things: () => [] }));
  assert.throws(() => things.add({ id: 'empty' }));
  assert.equal(told, 1);
  remove();
  assert.equal(things.sources.length, 0);
});

test('asking for a point ends once, whichever way', () => {
  const things = createStageThings();
  const log = [];
  const stop = things.pickPoint({ hint: 'a', done() {}, ended: () => log.push('a') });
  things.pickPoint({ hint: 'b', done() {}, ended: () => log.push('b') });
  assert.deepEqual(log, ['a']);
  stop();
  assert.equal(things.picker.hint, 'b', 'an old asking does not end the new one');
  things.stopPicking();
  things.stopPicking();
  assert.deepEqual(log, ['a', 'b']);
  assert.equal(things.picker, null);
});

test('tags that would lie over each other are stacked, the others stay where they are', () => {
  const rows = [{ x: 0, y: 100, width: 60 }, { x: 30, y: 104, width: 60 }, { x: 200, y: 100, width: 60 }, { x: 50, y: 90, width: 40 }];
  const heights = spreadTags(rows);
  assert.equal(heights[1], 104);
  assert.equal(heights[2], 100);
  for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) {
    if (rows[a].x < rows[b].x + rows[b].width && rows[b].x < rows[a].x + rows[a].width) assert.ok(Math.abs(heights[a] - heights[b]) >= 21, `${a} and ${b}: ${heights}`);
  }
  assert.deepEqual(spreadTags([]), []);
});
