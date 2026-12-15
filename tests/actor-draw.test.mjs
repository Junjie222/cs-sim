import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { DRAW_FADE_OUT, drawClipNames, drawWeight, poseDraw } from '../src/actor-draw.mjs';

const clip = (name, duration, angle, y) => new THREE.AnimationClip(name, duration, [
  new THREE.QuaternionKeyframeTrack('arm_upper_R.quaternion', [0, duration],
    [0, 0, 0, 1, ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle).toArray()]),
  new THREE.VectorKeyframeTrack('ThirdPersonWeaponSocket.position', [0, duration], [0, 0, 0, 0, y, 0]),
]);

function rig() {
  const root = new THREE.Group();
  const arm = new THREE.Bone(); arm.name = 'arm_upper_R';
  const socket = new THREE.Object3D(); socket.name = 'ThirdPersonWeaponSocket';
  root.add(arm); arm.add(socket);
  return { root, arm, socket };
}

test('a slot picks its own CS2 deploy, else the class default, else the rifle default', () => {
  const animations = Object.fromEntries(['draw_ak', 'draw_crouch_ak', 'draw_m4a1s', 'draw_pistol', 'draw_crouch_pistol', 'draw_rifle', 'draw_knife']
    .map(name => [name, clip(name, 1, 0, 0)]));
  assert.deepEqual(drawClipNames(animations, 0, 'Rifle'), { stand: 'draw_ak', crouch: 'draw_crouch_ak' });
  assert.deepEqual(drawClipNames(animations, 52, 'Rifle'), { stand: 'draw_m4a1s', crouch: 'draw_m4a1s' }, 'no crouch clip: the stand clip');
  assert.deepEqual(drawClipNames(animations, 1, 'Pistol'), { stand: 'draw_pistol', crouch: 'draw_crouch_pistol' }, 'glock clip missing: pistol default');
  assert.deepEqual(drawClipNames(animations, 13, 'Rifle'), { stand: 'draw_rifle', crouch: 'draw_rifle' });
  assert.deepEqual(drawClipNames(animations, 34, 'Melee'), { stand: 'draw_knife', crouch: 'draw_knife' });
  assert.equal(drawClipNames({ idle: clip('idle', 1, 0, 0) }, 0, 'Rifle'), null, 'a rig without deploy clips');
  // the installed rigs have no class defaults for rifles: a representative CS2 weapon of the class stands in
  const installed = Object.fromEntries(['draw_ak', 'draw_glock', 'draw_crouch_glock', 'draw_default_t'].map(name => [name, clip(name, 1, 0, 0)]));
  assert.deepEqual(drawClipNames(installed, 13, 'Rifle'), { stand: 'draw_ak', crouch: 'draw_ak' });
  assert.deepEqual(drawClipNames(installed, 14, 'Pistol'), { stand: 'draw_glock', crouch: 'draw_crouch_glock' });
  assert.deepEqual(drawClipNames(installed, 12 + 100, 'Melee'), { stand: 'draw_default_t', crouch: 'draw_default_t' });
  assert.deepEqual(drawClipNames(installed, 4, 'SMG'), { stand: 'draw_ak', crouch: 'draw_ak' });
  const quirks = Object.fromEntries(['draw_usp', 'draw_crouch_pistol', 'draw_mp9', 'draw__crouch_mp9'].map(name => [name, clip(name, 1, 0, 0)]));
  assert.deepEqual(drawClipNames(quirks, 45, 'Pistol'), { stand: 'draw_usp', crouch: 'draw_crouch_pistol' });
  assert.deepEqual(drawClipNames(quirks, 60, 'SMG'), { stand: 'draw_mp9', crouch: 'draw__crouch_mp9' });
});

test('the layer holds at full weight and fades out over the clip end', () => {
  assert.equal(drawWeight(-0.01, 1), 0);
  assert.equal(drawWeight(0, 1), 1);
  assert.equal(drawWeight(1 - DRAW_FADE_OUT, 1), 1);
  assert.ok(drawWeight(1 - DRAW_FADE_OUT / 2, 1) > 0.4 && drawWeight(1 - DRAW_FADE_OUT / 2, 1) < 0.6);
  assert.equal(drawWeight(1, 1), 0);
  assert.equal(drawWeight(NaN, 1), 0);
});

test('poseDraw writes the stand/crouch blend over the bones and is a pure function of time', () => {
  const animations = { draw_ak: clip('draw_ak', 1, Math.PI / 2, 0.4), draw_crouch_ak: clip('draw_crouch_ak', 1, 0, 0.2) };
  const names = { stand: 'draw_ak', crouch: 'draw_crouch_ak' };
  const { root, arm, socket } = rig();
  const state = {};
  assert.equal(poseDraw(state, root, animations, names, 0.5, 0), 1);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(arm.quaternion.w)));
  assert.ok(Math.abs(angle - Math.PI / 4) < 1e-6, `stand half-way: ${angle}`);
  assert.ok(Math.abs(socket.position.y - 0.2) < 1e-6);
  // Re-posing from the locomotion pose at the same time gives the same bones (no hidden state but the bone lookup).
  arm.quaternion.identity(); socket.position.set(0, 0, 0);
  poseDraw(state, root, animations, names, 0.5, 1);
  assert.ok(Math.abs(arm.quaternion.w - 1) < 1e-9, 'crouch clip keeps the arm');
  assert.ok(Math.abs(socket.position.y - 0.1) < 1e-6);
  arm.quaternion.identity(); socket.position.set(0, 0, 0);
  assert.equal(poseDraw(state, root, animations, names, 1.2, 0), 0, 'past the clip: nothing written');
  assert.equal(socket.position.y, 0);
});
