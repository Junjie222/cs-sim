import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { followPieces, gripRig, holdClipNames, holdStance, reachLeftHand, restoreLeftHand, snapWeapon, weaponPieces } from '../src/actor-hold.mjs';
import { createView } from '../src/view.mjs';
import { addRagdollSkeleton, cs2Rig } from './cs2-fixture.mjs';

const HAIR = 1e-5; // 0.01 mm
const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);
const place = node => node.getWorldPosition(new THREE.Vector3());
const apart = (a, b) => place(a).distanceTo(place(b));
const turned = (a, b) => a.getWorldQuaternion(new THREE.Quaternion()).angleTo(b.getWorldQuaternion(new THREE.Quaternion()));
const rigOf = () => cs2Rig('rig', { skeleton: true, weapon: true, grips: true });

test('the weapon class picks the stance as in the CS2 graph: grenades are held in the knife stance', () => {
  assert.deepEqual(['Melee', 'Grenade', 'Pistol', 'Rifle', 'SMG', 'Sniper', undefined].map(holdStance),
    ['knife', 'knife', 'pistol', 'rifle', 'rifle', 'rifle', 'rifle']);
  const clips = { hold_m9: 1, hold_crouch_m9: 1, hold_grenade: 1 };
  assert.deepEqual(holdClipNames(clips, 33), { stand: 'hold_m9', crouch: 'hold_crouch_m9' });
  assert.deepEqual(holdClipNames(clips, 39), { stand: 'hold_grenade', crouch: 'hold_grenade' });
  assert.equal(holdClipNames(clips, 0), null);
  assert.equal(holdClipNames(null, 0), null);
});

test('the weapon is snapped to the right hand wherever the arm went, and the left hand reaches its grip', () => {
  const { scene } = rigOf();
  scene.position.set(4, 2, -7);
  scene.rotation.y = 1.1;
  const grip = gripRig(scene), at = name => scene.getObjectByName(name);
  at('arm_upper_R').rotateX(0.5);
  at('spine_2').rotateZ(0.3);
  at('arm_upper_L').rotateY(0.25);
  const before = at('arm_upper_L').quaternion.clone();
  snapWeapon(grip);
  scene.updateMatrixWorld(true);
  near(apart(at('hand_R'), at('wpnHand_R')), 0, HAIR);
  near(turned(at('hand_R'), at('wpnHand_R')), 0, 1e-3);
  const lost = apart(at('hand_L'), at('wpnHand_L'));
  assert.ok(lost > 0.03, `the arm must have been moved off: ${lost}`);
  reachLeftHand(grip, 1);
  scene.updateMatrixWorld(true);
  near(apart(at('hand_L'), at('wpnHand_L')), 0, 2e-3);
  near(turned(at('hand_L'), at('wpnHand_L')), 0, 1e-3);
  restoreLeftHand(grip);
  near(at('arm_upper_L').quaternion.angleTo(before), 0, 1e-6);
  reachLeftHand(grip, 0);
  near(at('arm_upper_L').quaternion.angleTo(before), 0, 1e-6);
});

test('an unreachable left grip stretches the arm towards it and stays finite', () => {
  const { scene } = rigOf(), grip = gripRig(scene);
  snapWeapon(grip);
  grip.left.position.x += 5;
  reachLeftHand(grip, 1);
  scene.updateMatrixWorld(true);
  assert.ok(grip.arm.every(bone => bone.quaternion.toArray().every(Number.isFinite)));
});

test('a two-piece weapon keeps its left piece in the left hand', () => {
  const { scene } = rigOf(), grip = gripRig(scene);
  const gun = new THREE.Group(), weapon = new THREE.Bone();
  weapon.name = 'weapon';
  gun.add(weapon);
  for (const side of ['r', 'l']) {
    const hand = new THREE.Bone(), piece = new THREE.Bone();
    hand.name = `weapon_hand_${side}`;
    piece.name = `weapon_${side}`;
    hand.position.set(0.2, 0.1, 0);
    weapon.add(hand);
    hand.add(piece);
  }
  const muzzle = new THREE.Object3D();
  muzzle.name = 'Muzzle';
  muzzle.position.set(0.4, 0.1, 0);
  gun.add(muzzle);
  const offset = new THREE.Matrix4().makeTranslation(0.05, 0, 0);
  const pieces = weaponPieces(gun, { userData: { cs2: { pieces: { right: new THREE.Matrix4().makeTranslation(0, 0, 0.1).toArray(), left: offset.toArray() } } } });
  grip.socket.add(gun);
  scene.getObjectByName('arm_upper_L').rotateX(0.7);
  snapWeapon(grip);
  followPieces(grip, pieces);
  scene.updateMatrixWorld(true);
  near(apart(gun.getObjectByName('weapon_l'), scene.getObjectByName('hand_L')), 0.05, HAIR);
  near(weapon.worldToLocal(place(gun.getObjectByName('weapon_r'))).z, 0.1, 1e-6);
  assert.equal(muzzle.parent.name, 'weapon_r', 'the flash stays at the tip of the right piece');
  near(muzzle.position.x, 0.2, 1e-9);
  // The gun is seated with a fixed matrix: the pieces must not lag behind when the body has moved since the last picture.
  gun.matrixAutoUpdate = false;
  for (const x of [1, 3]) {
    scene.position.x = x;
    snapWeapon(grip);
    followPieces(grip, pieces);
    near(place(muzzle).distanceTo(place(gun.getObjectByName('weapon_r'))), 0.2, HAIR);
    scene.updateMatrixWorld(true);
    near(apart(gun.getObjectByName('weapon_l'), scene.getObjectByName('hand_L')), 0.05, HAIR);
  }
  assert.equal(weaponPieces(gun, { userData: {} }), null);
});

test('rigs without grip bones keep their own weapon placement', () => {
  assert.equal(gripRig(cs2Rig('old', { skeleton: true, weapon: true }).scene), null);
  const bare = new THREE.Group();
  addRagdollSkeleton(bare);
  assert.equal(gripRig(bare), null);
});

test('in the view the runner holds the armory gun by its own bone, in the hand, at any pitch, on the ground and on a ladder', () => {
  const world = new THREE.Scene(), gun = new THREE.Group(), bone = new THREE.Bone();
  bone.name = 'weapon';
  bone.position.set(0.01, 0.1, 0.2);
  bone.rotation.set(0.4, 0, 1);
  gun.add(bone);
  const rig = rigOf();
  const socket = rig.scene.getObjectByName('ThirdPersonWeaponSocket'), baked = new THREE.Object3D();
  baked.name = 'Weapon_weapon';
  baked.position.set(0.3, 0, 0);
  socket.add(baked);
  const view = createView(world, { solids: [], teamModels: new Map([['t', rig], ['ct', rig]]), weapons: new Map([[32, { scene: gun, animations: [] }]]) });
  const renderer = { domElement: { width: 1280, height: 720 }, render(scene) { scene.updateMatrixWorld(true); }, clearDepth() {} };
  const pose = { x: 1, y: 0, z: 2, vx: 0, vz: 0, yaw: 0.6, pitch: 0, grounded: true, health: 100, weapon: 32, team: 'ct', equipAge: Infinity };
  const runner = () => world.children.find(child => child.userData.actor);
  for (const change of [{}, { pitch: 1.2 }, { pitch: -1.2 }, { ladder: true, anim: { fwd: 0, left: 0, crouch: 0, phase: 0, landAge: 99, ladder: true, ladderWeight: 1, ladderAngle: -60, ladderPhase: 0.3 } }, {}]) {
    view.draw(renderer, { ...pose, ...change }, 'follow', 1);
    runner().updateMatrixWorld(true);
    const at = name => runner().getObjectByName(name), held = runner().userData.localActor.knife;
    near(apart(at('hand_R'), at('wpnHand_R')), 0, HAIR);
    near(apart(at('hand_L'), at('wpnHand_L')), 0, 3e-3);
    near(apart(held.getObjectByName('weapon'), at('ThirdPersonWeaponSocket')), 0, 1e-6);
    near(turned(held.getObjectByName('weapon'), at('ThirdPersonWeaponSocket')), 0, 1e-5);
    assert.equal(runner().rotation.y, pose.yaw);
  }
  // A camera on the hand asks for it before the picture: with the weapon of its own moment, not of the last one drawn.
  view.draw(renderer, { ...pose, weapon: 0 }, 'follow', 1);
  const next = { ...pose, x: 4 }, asked = view.bodyPart(next, undefined, 'hand_R', 1);
  assert.equal(runner().userData.localActor.heldSlot, 32);
  view.draw(renderer, next, 'follow', 1);
  runner().updateMatrixWorld(true);
  near(place(runner().getObjectByName('hand_R')).distanceTo(new THREE.Vector3(asked.x, asked.y, asked.z)), 0, HAIR);
  view.dispose();
});
