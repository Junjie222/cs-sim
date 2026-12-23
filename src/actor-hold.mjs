// How a CS2 team rig holds its weapon, the way CS2's worldmodel graph does it:
//   * the weapon class picks the stance the body moves in: knives and grenades the knife stance, pistols and the C4 the pistol
//     stance, everything else the rifle stance (`locomotion_knife` / `_pistol` / `_rifle`);
//   * every weapon adds its own hold on top (hold_<weapon>, hold_crouch_<weapon>: small additive poses of the arms and fingers);
//   * last of all the weapon is snapped to the right hand (`Snap Weapon`): the grip bone `wpnHand_R` under the weapon bone says where
//     the hand sits on the weapon, so whatever moved the arm, the weapon is in the hand. The left hand then reaches for `wpnHand_L`.
// Rigs without the grip bones (older packs) keep the weapon where their clips put it.
import * as THREE from 'three';
import { weaponClipSuffix } from './actor-draw.mjs';

const STANCES = Object.freeze({ Melee: 'knife', Grenade: 'knife', Pistol: 'pistol' });
/** The locomotion stance of a weapon category. */
export const holdStance = category => STANCES[category] ?? 'rifle';

/** The additive hold clips of an armory slot, or null when the rig has none for it (the stance's own pose then holds). */
export function holdClipNames(animations, slot) {
  const suffix = weaponClipSuffix(slot);
  const stand = `hold_${suffix}`, crouch = `hold_crouch_${suffix}`;
  if (!suffix || !animations?.[stand]) return null;
  return { stand, crouch: animations[crouch] ? crouch : stand };
}

/** The bones a snap needs, or null on a rig without grip bones. */
export function gripRig(model) {
  const socket = model.getObjectByName('ThirdPersonWeaponSocket'), hand = model.getObjectByName('hand_R');
  const right = model.getObjectByName('wpnHand_R'), left = model.getObjectByName('wpnHand_L');
  if (!socket || !hand || right?.parent !== socket || left?.parent !== socket) return null;
  const palm = model.getObjectByName('hand_L');
  const arm = palm?.parent?.parent ? [palm.parent.parent, palm.parent, palm] : null;
  return { socket, hand, right, left, arm, saved: false, quats: [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()] };
}

const _hand = new THREE.Matrix4(), _parent = new THREE.Matrix4(), _scale = new THREE.Vector3();

/** Puts the weapon in the right hand. The hand's ancestors must hold this frame's pose; world matrices are brought up to date here. */
export function snapWeapon(grip) {
  const { socket, hand, right } = grip;
  hand.updateWorldMatrix(true, false);
  socket.parent.updateWorldMatrix(true, false);
  right.updateMatrix();
  _hand.copy(right.matrix).invert().premultiply(hand.matrixWorld).premultiply(_parent.copy(socket.parent.matrixWorld).invert());
  _hand.decompose(socket.position, socket.quaternion, _scale);
  // A gun is seated with a fixed matrix, which three.js does not bring up to date on its own when only the socket moved: its muzzle and
  // its left piece are read before the picture is drawn.
  for (const gun of socket.children) gun.matrixWorldNeedsUpdate = true;
}

/**
 * A weapon in two pieces (Dual Berettas, Shadow Daggers) has a bone per piece: the right one keeps its place on the weapon and the
 * left one rides the left hand. Returns what followPieces needs, or null for every other weapon.
 */
export function weaponPieces(gun, clip) {
  const places = clip?.userData?.cs2?.pieces;
  const right = places && gun.getObjectByName('weapon_r'), left = places && gun.getObjectByName('weapon_l');
  if (!right || !left) return null;
  const muzzle = gun.getObjectByName('Muzzle'); // at the tip of the right piece
  if (muzzle && muzzle.parent !== right) right.attach(muzzle);
  right.parent.position.set(0, 0, 0);
  right.parent.quaternion.identity();
  new THREE.Matrix4().fromArray(places.right).decompose(right.position, right.quaternion, right.scale);
  return { left, place: new THREE.Matrix4().fromArray(places.left) };
}

/** Puts the left piece in the left hand. Call after snapWeapon. */
export function followPieces(grip, { left, place }) {
  const palm = grip.arm?.[2];
  if (!palm) return;
  palm.updateWorldMatrix(true, false);
  left.parent.updateWorldMatrix(true, false);
  _hand.copy(left.parent.matrixWorld).invert().multiply(palm.matrixWorld).multiply(place);
  _hand.decompose(left.position, left.quaternion, left.scale);
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _goal = new THREE.Vector3();
const _ab = new THREE.Vector3(), _ac = new THREE.Vector3(), _axis = new THREE.Vector3();
const _turn = new THREE.Quaternion(), _world = new THREE.Quaternion(), _goalTurn = new THREE.Quaternion(), _up = new THREE.Quaternion();

// Turns `bone` by `turn` given in the world.
function turnWorld(bone, turn) {
  bone.parent.getWorldQuaternion(_up);
  bone.quaternion.premultiply(_up).premultiply(turn).premultiply(_up.invert());
  bone.updateWorldMatrix(false, false);
}

/**
 * Brings the left hand onto the weapon's left grip (CS2's hand IK) by `weight`: the elbow opens or closes to the right reach in its
 * own plane, then the arm swings onto the grip and the hand takes the grip's turn. Call after snapWeapon.
 */
export function reachLeftHand(grip, weight) {
  const { arm, socket, left } = grip;
  if (!arm || !(weight > 1e-3)) return;
  const [upper, lower, palm] = arm;
  arm.forEach((bone, i) => grip.quats[i].copy(bone.quaternion));
  grip.saved = true;
  palm.updateWorldMatrix(true, false);
  socket.updateWorldMatrix(false, false);
  left.updateWorldMatrix(false, false);
  _a.setFromMatrixPosition(upper.matrixWorld);
  _b.setFromMatrixPosition(lower.matrixWorld);
  _c.setFromMatrixPosition(palm.matrixWorld);
  _goal.setFromMatrixPosition(left.matrixWorld);
  left.getWorldQuaternion(_goalTurn);
  palm.getWorldQuaternion(_world);
  _goalTurn.copy(_world.slerp(_goalTurn, weight));
  _goal.lerpVectors(_c, _goal, weight);
  const ab = _a.distanceTo(_b), cb = _b.distanceTo(_c), reach = Math.min(_a.distanceTo(_goal), (ab + cb) * 0.999);
  // Elbow: the angle between the bones for the wanted reach (cosine rule), turned about the arm's own bend axis.
  _ab.subVectors(_a, _b).normalize();
  _ac.subVectors(_c, _b).normalize();
  _axis.crossVectors(_ab, _ac);
  if (_axis.lengthSq() > 1e-8) {
    const now = Math.acos(Math.min(1, Math.max(-1, _ab.dot(_ac))));
    const wanted = Math.acos(Math.min(1, Math.max(-1, (ab * ab + cb * cb - reach * reach) / (2 * ab * cb))));
    turnWorld(lower, _turn.setFromAxisAngle(_axis.normalize(), wanted - now));
    palm.updateWorldMatrix(false, false);
    _c.setFromMatrixPosition(palm.matrixWorld);
  }
  // Shoulder: the shortest swing of the hand onto the grip.
  _ab.subVectors(_c, _a).normalize();
  _ac.subVectors(_goal, _a).normalize();
  turnWorld(upper, _turn.setFromUnitVectors(_ab, _ac));
  lower.updateWorldMatrix(false, false);
  lower.getWorldQuaternion(_up);
  palm.quaternion.copy(_up.invert()).multiply(_goalTurn);
}

/** Puts back what the mixer wrote to the left arm, before it runs again (it skips bones whose blended value did not change). */
export function restoreLeftHand(grip) {
  if (!grip?.saved) return;
  grip.arm.forEach((bone, i) => bone.quaternion.copy(grip.quats[i]));
  grip.saved = false;
}
