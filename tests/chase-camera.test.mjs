// The game's own cameras as numbers: the same place, turn and zoom the picture has.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { chaseCamera, chaseReach, fovFromVertical, scopedFov, WIDE_VERTICAL_FOV } from '../src/chase-camera.mjs';
import { createCameraHost } from '../src/camera-host.mjs';
import { AWP_SLOT, WEAPONS } from '../src/match.mjs';
import { shotViewAt } from '../src/film-shots.mjs';

const near = (a, b, within = 1e-6, name = '') => assert.ok(Math.abs(a - b) <= within, `${name} ${a} is not ${b}`);

// How the view placed these cameras before the numbers moved out of it.
function drawn(mode, { x, y, z, eye, yaw, stance, fall }, solids) {
  const origin = new THREE.Vector3(x, eye, z);
  const vector = new THREE.Vector3(mode === 'wide' ? 5.2 : 0.48, mode === 'wide' ? 2.5 : 0.55, mode === 'wide' ? 7.8 : 3.75);
  if (mode === 'follow') vector.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
  let distance = vector.length();
  const direction = vector.clone().normalize(), ray = new THREE.Ray(origin, direction), hit = new THREE.Vector3();
  for (const s of solids) {
    const box = new THREE.Box3(new THREE.Vector3(s.x - s.w / 2, s.y - s.h / 2, s.z - s.d / 2), new THREE.Vector3(s.x + s.w / 2, s.y + s.h / 2, s.z + s.d / 2));
    if (!box.containsPoint(origin) && ray.intersectBox(box, hit)) distance = Math.min(distance, Math.max(0.14, hit.distanceTo(origin) - 0.13));
  }
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(origin).addScaledVector(direction, distance);
  camera.lookAt(x, y + (1.12 - 0.85 * fall) * (1 - stance * 0.32), z);
  return camera;
}

test('Follow and Wide stand and look exactly where the picture had them, walls and all', () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  let stopped = 0;
  for (let i = 0; i < 400; i++) {
    const y = random() * 4, pose = { x: random() * 6 - 3, y, z: random() * 6 - 3, eye: y + 1.1 + random() * 0.6, yaw: random() * 7 - 3.5, stance: random(), fall: i % 5 ? 0 : random() };
    const solids = Array.from({ length: 6 }, () => ({ x: random() * 20 - 10, y: random() * 6, z: random() * 20 - 10, w: random() * 4, h: random() * 5, d: random() * 4 }));
    for (const mode of ['follow', 'wide']) {
      const made = chaseCamera(mode, pose, solids), camera = drawn(mode, pose, solids);
      for (const axis of ['x', 'y', 'z']) near(made[axis], camera.position[axis], 1e-6, axis);
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(made.pitch, made.yaw, 0, 'YXZ'));
      near(Math.abs(turn.dot(camera.quaternion)), 1, 1e-9, 'turn');
      if (Math.hypot(made.x - pose.x, made.y - pose.eye, made.z - pose.z) < chaseReach(mode) - 0.01) stopped++;
    }
  }
  assert.ok(stopped > 50, 'some of them had a wall in the way');
});

test('a scope zooms the copy of first person as it zooms the picture', () => {
  assert.equal(scopedFov({ weapon: 0, health: 100 }, 90), 90);
  assert.equal(scopedFov({ weapon: AWP_SLOT, scoped: true, scopeLevel: 1, zoomFov: 40, health: 100 }, 90), 40);
  assert.equal(scopedFov({ weapon: AWP_SLOT, scoped: true, health: 100 }, 90), WEAPONS[AWP_SLOT].zoomFov[0]);
  assert.equal(scopedFov({ weapon: AWP_SLOT, scoped: true, zoomFov: 40, health: 0 }, 90), 90, 'the dead see no scope');
  const other = WEAPONS.findIndex((weapon, slot) => weapon.zoom?.length && slot !== AWP_SLOT);
  const seen = scopedFov({ weapon: other, scoped: true, health: 100 }, 90);
  near(Math.tan(seen * Math.PI / 360) * WEAPONS[other].zoom[0], 1, 1e-9);
});

const take = { tickRate: 128, events: [], frames: Array.from({ length: 257 }, (_, i) => ({ x: i / 128, y: 0, z: 0, vx: 1, vy: 0, vz: 0, yaw: 0, pitch: 0, eyeY: 1.6, grounded: true, crouched: false, weapon: 0, health: 100 })) };
const host = createCameraHost({ replay: () => take, view: () => null, map: () => ({ solids: [] }) });

test('a film can glide into and out of the game\'s own views, from exactly where they are', () => {
  const wide = host.chaseAt('wide', 1);
  near(wide.fov, fovFromVertical(WIDE_VERTICAL_FOV));
  near(wide.x, 1 + 5.2);
  const shots = [{ t: 0, camera: 'pov' }, { t: 1, camera: 'wide', blend: 0.5 }, { t: 2, camera: 'follow', blend: 0.5 }];
  const at = t => shotViewAt(shots, t, { cameras: () => null, subjectAt: () => null, eyesAt: host.eyesAt, chaseAt: host.chaseAt });
  near(at(1).override.x, host.eyesAt(1).x, 1e-4);
  const late = at(1.4999).override, there = host.chaseAt('wide', 1.4999);
  near(late.x, there.x, 1e-3);
  near(late.yaw, there.yaw, 1e-3);
  assert.equal(at(1.6).mode, 'wide', 'then the view itself draws it');
  assert.equal(at(1.6).override, undefined);
});
