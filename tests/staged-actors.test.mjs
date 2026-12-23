import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createStagedActors } from '../src/staged-actors.mjs';

/** A body with a gun in its hand, as view.mjs lends them. */
function lent(scene) {
  const tools = {
    actorModel() { const model = new THREE.Group(), gun = new THREE.Group(), muzzle = new THREE.Group(); gun.add(muzzle); model.add(gun); Object.assign(model.userData, { weapon: gun, fallback: new THREE.Group(), localActor: { gunFlash: { muzzle } } }); return model; },
    useLocalActor() {}, setActorHeldWeapon() {}, poseActor(model, entry) { model.position.set(entry.x, entry.y, entry.z); }, actorGunFlash: local => local.gunFlash, poseActorMuzzleFlash() {}, attachActorMuzzleFlash: () => null, poseSilencer() {}, flashShare: () => 1, fillDeath() {}, settle() {} };
  return createStagedActors({ scene, tools, sourceFor: () => ({}), weaponAt: () => undefined });
}
const entry = { index: 17, x: 3, y: 0, z: 0, vx: 0, vz: 0, health: 100, weapon: 0 };

test('an actor out of the picture has no muzzle to smoke from', () => {
  const scene = new THREE.Scene(), actors = lent(scene), target = new THREE.Vector3(), pose = { staged: { list: [entry], flashes: [] } };
  assert.equal(actors.muzzleOf(17, target), false, 'nobody was drawn yet');
  actors.show(pose, { time: 0 });
  scene.updateMatrixWorld(true);
  assert.equal(actors.muzzleOf(17, target), true);
  assert.equal(target.x, 3);
  // Behind the camera, or in a picture without bodies: made, and not visible.
  const away = new THREE.Frustum().setFromProjectionMatrix(new THREE.PerspectiveCamera(60, 1, 0.1, 100).projectionMatrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -50)));
  actors.show(pose, { time: 0, frustum: away, hide: true });
  assert.equal(actors.muzzleOf(17, target), false);
});
