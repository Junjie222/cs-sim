import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { applyTagging, CS2_KNIFE, damageThroughSurface, isBackstab, rangeFalloff, recoverTagging, SURFACE_PENETRATION, throughArmor } from '../src/cs2-damage.mjs';
import { deriveWallSurfaces, wallSurfaceAt, wallSurfaceFor } from '../src/wall-surfaces.mjs';
import { SOURCE_UNITS_PER_METER as U } from '../src/movement.mjs';

const near = (actual, expected, margin = 1e-9) => assert.ok(Math.abs(actual - expected) <= margin, `${actual} is not ${expected}`);

test('damage falls off by the range modifier every 500 units', () => {
  assert.equal(rangeFalloff(0.98, 0), 1);
  near(rangeFalloff(0.98, 500 / U), 0.98);
  near(rangeFalloff(0.85, 1000 / U), 0.85 ** 2);
});

test('armour takes its share and a worn vest lets the rest through', () => {
  const ak = throughArmor(144, 1.55, 100);
  near(ak.health, 111.6);
  near(ak.loss, 16.2);
  const worn = throughArmor(100, 1, 10);
  assert.deepEqual(worn, { health: 80, loss: 10 });
  assert.equal(throughArmor(50, 2, 100).loss, 0, 'the SG 553 ignores a vest');
});

test('a knife is behind someone who looks the way it is going', () => {
  const target = { x: 0, z: -2, yaw: 0 };
  assert.equal(isBackstab({ x: 0, z: 0 }, target), true);
  assert.equal(isBackstab({ x: 0, z: -4 }, target), false);
  assert.equal(isBackstab({ x: 2, z: -2 }, target), false, 'from the side');
  assert.equal(CS2_KNIFE.stab.back, 180);
});

test('a rifle hit slows a rifle holder to about a quarter speed, and it recovers in under two seconds', () => {
  const tag = applyTagging({}, 'AK-47', 215);
  assert.ok(tag.velocity > 0.2 && tag.velocity < 0.3, `${tag.velocity}`);
  const pistol = applyTagging({}, 'Glock-18', 215);
  assert.ok(pistol.velocity > tag.velocity);
  const again = applyTagging(tag, 'AK-47', 215);
  assert.ok(again.velocity <= tag.velocity && again.stack < tag.stack);
  recoverTagging(tag, 1);
  assert.ok(tag.velocity < 1);
  recoverTagging(tag, 1);
  assert.deepEqual([tag.velocity, tag.stack], [1, 1]);
});

test('materials: wood barely stops a rifle, concrete does, and a pistol stops sooner', () => {
  const inch = 1 / U;
  const crate = damageThroughSurface(36, 2, 24 * inch, 'wood');
  const wall = damageThroughSurface(36, 2, 8 * inch, 'concrete');
  assert.ok(crate > 15 && wall > 0 && wall < crate, `${crate} ${wall}`);
  assert.equal(damageThroughSurface(36, 2, 24 * inch, 'concrete'), 0);
  assert.equal(damageThroughSurface(30, 1, 8 * inch, 'concrete'), 0);
  assert.ok(damageThroughSurface(115, 2.5, 16 * inch, 'concrete') > 40);
  assert.ok(damageThroughSurface(36, 2, 1 * inch, 'glass') > 30);
  assert.equal(damageThroughSurface(115, 2.5, 100 * inch, 'glass'), 0, 'nothing goes through 90 units');
  assert.equal(damageThroughSurface(115, 2.5, 4 * inch, 'metalbarrel'), 0);
  assert.equal(damageThroughSurface(36, 0, 1 * inch, 'glass'), 0);
});

test('material names map to surfaces the penetration table knows', () => {
  const names = { de_mirage_plaster_brick4_diffuse: 'plaster', brick_ext_04: 'brick', dust_shipping_crate_02_wood_color: 'wood', van1: 'solidmetal',
    dust_rusty_barrel: 'metalbarrel', roof_vent003: 'metalvent', concrete_ext_07: 'concrete', win_glass: 'glass', claypot02: 'pottery', couch_a_diffuse: 'upholstery' };
  for (const [name, surface] of Object.entries(names)) assert.equal(wallSurfaceFor(name), surface, name);
  for (const surface of ['water', 'snow', 'mud', 'grass', 'gravel', 'sand', 'dirt', 'carpet', 'glass', 'rubber', 'tile', 'grate', 'metal', 'wood', 'concrete',
    'foliage', 'sheetrock', 'plaster', 'brick', 'cardboard', 'computer', 'pottery', 'metalbarrel', 'metalvent', 'metalpanel', 'solidmetal', 'plastic', 'upholstery', 'rock', 'asphalt']) {
    assert.ok(SURFACE_PENETRATION[surface] > 0, surface);
  }
});

test('a wall point finds the smallest mesh around it and its own thickness', () => {
  const scene = new THREE.Scene();
  const add = (name, size, position) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ name }));
    mesh.position.set(...position);
    scene.add(mesh);
  };
  add('concrete_wall', [10, 4, 1], [0, 2, 0]);
  add('wood_door', [1, 2, 0.05], [2, 1, 0.5]);
  add('sand_decal_overlay', [1, 1, 0.01], [-2, 1, 0.5]);
  const index = deriveWallSurfaces(scene);
  const door = wallSurfaceAt(index, [2, 1, 0.52], [0, 0, -1]);
  assert.equal(door.surface, 'wood');
  near(door.thickness, 0.05, 1e-6);
  assert.equal(wallSurfaceAt(index, [-2, 1, 0.5], [0, 0, -1]).surface, 'concrete');
  near(wallSurfaceAt(index, [-2, 1, 0.5], [0, 0, -1]).thickness, 1, 1e-6);
  assert.equal(wallSurfaceAt(index, [-2, 1, 3], [0, 0, -1]), null);
  assert.equal(wallSurfaceAt(undefined, [0, 0, 0]), null);
});
