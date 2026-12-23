import assert from 'node:assert/strict';
import test from 'node:test';
import { aimKeys, anglesTo } from '../src/camera-aim.mjs';
import { pathCameraAt, anchorCameraPose } from '../src/camera-rig.mjs';
import { createCameraSubjects } from '../src/camera-subject.mjs';
import { walkStep, WALK_EYE } from '../src/camera-walk.mjs';
import { normalizeCamera } from '../src/film-cameras.mjs';
import { HANDHELD_STYLES, handheldStyle } from '../src/handheld-styles.mjs';
import { takeThrows, throwNear, throwPlace } from '../src/take-throws.mjs';

const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const frames = Array.from({ length: 300 }, (_, i) => ({ x: 0, y: 0, z: 0, yaw: 0, health: 100,
  ...(i >= 100 && i <= 200 && { thrownGrenades: [{ id: 3, slot: 39, x: (i - 100) / 10, y: 1, z: 0, age: 0 }] }), ...(i >= 250 && { thrownGrenades: [{ id: 4, slot: 37, x: 0, y: 0, z: -(i - 250), age: 0 }] }) }));
const replay = { tickRate: 100, frames };

test('a thrown grenade has a place from the hand to where it burst, and holds both ends', () => {
  const [smoke, flash] = takeThrows(replay);
  assert.deepEqual([smoke.id, smoke.from, smoke.to, flash.id], [3, 1, 2, 4]);
  assert.ok(smoke.name && smoke.name !== 'Grenade');
  near(throwPlace(replay, 3, 0).x, 0);
  near(throwPlace(replay, 3, 1.505).x, 5.05);
  near(throwPlace(replay, 3, 2.9).x, 10);
  near(throwPlace(replay, 3, 1.5).yaw, -Math.PI / 2);
  assert.equal(throwPlace(replay, 9, 1), null);
  assert.deepEqual([0, 1.5, 2.2, 9].map(t => throwNear(takeThrows(replay), t).id), [3, 3, 4, 4]);
  assert.deepEqual([takeThrows(null), throwNear([], 1)], [[], null]);
});
test('a camera watches a grenade or a place, and a film with neither is as it was', () => {
  const { at } = createCameraSubjects({ take: () => replay });
  const watch = extra => {
    const camera = normalizeCamera({ rig: 'watch', ...extra, keys: [{ t: 0, x: 0, y: 1, z: 10, yaw: 0, pitch: 0, fov: 90 }, { t: 3, x: 0, y: 1, z: 10, yaw: 0, pitch: 0, fov: 90 }] });
    camera.keys = aimKeys(camera.keys, extra.point ? { x: extra.point[0], y: extra.point[1], z: extra.point[2] } : { x: 0, y: 1, z: 0 }).map(key => anchorCameraPose(key, extra.point ? at(key.t, camera) : at(0, camera)));
    return t => pathCameraAt(camera, t, at);
  };
  const grenade = watch({ grenade: 3 });
  near(grenade(1).yaw, 0);
  near(grenade(1.5).yaw, anglesTo({ x: 0, y: 1, z: 10 }, { x: 5, y: 1, z: 0 }).yaw);
  near(grenade(2.8).yaw, -Math.PI / 4);
  const place = watch({ point: [10, 1, 0] });
  near(place(0.5).yaw, -Math.PI / 4, 1e-4);
  assert.deepEqual(Object.keys(normalizeCamera({ keys: [], point: [1, 2], grenade: -1 })).sort(), Object.keys(normalizeCamera({ keys: [] })).sort());
  assert.deepEqual([normalizeCamera({ keys: [], point: [1, 2, 3], grenade: 2 }).point, normalizeCamera({ keys: [], point: [1, 2, 3], grenade: 2 }).grenade], [[1, 2, 3], undefined]);
});
test('only the picked keys are turned, and they keep their place, lens and roll', () => {
  const keys = [{ t: 0, x: 0, y: 0, z: 0, yaw: 1, pitch: 0, roll: 0.2, fov: 40 }, { t: 1, x: 0, y: 0, z: 0, yaw: 1, pitch: 0, roll: 0, fov: 40 }];
  const [first, second] = aimKeys(keys, { x: 0, y: 5, z: -5 }, [0]);
  near(first.yaw, 0);
  near(first.pitch, Math.PI / 4);
  assert.deepEqual([first.roll, first.fov, second], [0.2, 40, keys[1]]);
});

/** A flat floor at 0, a wall across x at 5 and a step of 0.3 m from z = -4 on. */
const clear = (from, to) => {
  const way = to.map((v, i) => v - from[i]), far = Math.hypot(...way);
  let u = 1;
  if (way[1] < 0) { const floor = from[2] <= -4 ? 0.3 : 0; if (from[1] >= floor) u = Math.min(u, (from[1] - floor) / -way[1]); }
  if (way[0] > 0 && from[0] <= 5) u = Math.min(u, (5 - from[0]) / way[0]);
  return far * u;
};
test('on foot the camera keeps to the ground, climbs a step and slides along a wall', () => {
  const camera = { x: 0, y: 3, z: 0, yaw: 0, pitch: -0.6, speed: 4 };
  const run = (input, steps) => { let moved; for (let i = 0; i < steps; i++) moved = walkStep(camera, { ...camera }, input, 0.02, clear); return moved; };
  assert.equal(run({}, 100), false, 'it settles');
  near(camera.y, WALK_EYE, 2e-3);
  run({ forward: 1 }, 50);
  near(camera.z, -4, 1e-6);
  assert.ok(Math.abs(camera.x) < 1e-9, 'looking down does not slow it');
  run({ forward: 1 }, 60);
  near(camera.y, WALK_EYE + 0.3, 2e-3);
  camera.yaw = -Math.PI / 4;
  const { z } = camera;
  run({ forward: 1 }, 200);
  near(camera.x, 5 - 0.3, 1e-6);
  assert.ok(camera.z < z - 5, 'it slides along the wall');
});
test('a way of holding the camera is known by its two values', () => {
  for (const [id, style] of Object.entries(HANDHELD_STYLES)) assert.equal(handheldStyle(style), id);
  assert.deepEqual([handheldStyle({ handheld: 0, handheldPace: 3 }), handheldStyle({ handheld: 0.33, handheldPace: 1 })], ['off', 'custom']);
});
