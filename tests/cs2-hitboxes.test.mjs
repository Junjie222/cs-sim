import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { bodyZone, HITBOX_FLOATS, hitboxAimPoint, rayHitboxes, readHitboxPose, stanceHitboxes, zoneMultiplier } from '../src/cs2-hitboxes.mjs';
import { CS2_HITBOXES } from '../src/cs2-hitbox-data.mjs';

const rest = JSON.parse(readFileSync(new URL('./ragdoll-rest.json', import.meta.url), 'utf8'));
const boneMatrix = (stance, bone, actor) => {
  const [x, y, z, ...turn] = rest[stance][bone];
  return new THREE.Matrix4().compose(new THREE.Vector3(actor.x, actor.y, actor.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), actor.yaw), new THREE.Vector3(1, 1, 1))
    .multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(...turn), new THREE.Vector3(1, 1, 1)));
};
const pose = (stance, actor) => readHitboxPose(CS2_HITBOXES.map(({ bone }) => boneMatrix(stance, bone, actor).elements), actor, new Float64Array(HITBOX_FLOATS));

test('the agent has the 19 capsules of the CS2 hitbox set', () => {
  assert.equal(CS2_HITBOXES.length, 19);
  assert.deepEqual(CS2_HITBOXES.reduce((zones, { zone }) => ({ ...zones, [zone]: (zones[zone] ?? 0) + 1 }), {}),
    { head: 1, neck: 1, stomach: 2, chest: 3, leg: 6, arm: 6 });
  for (const { bone, radius } of CS2_HITBOXES) assert.ok(radius > 0.05 && radius < 0.17 && rest.idle[bone], bone);
});

test('the baked stances are the capsules read off the posed rig, wherever the agent stands and faces', () => {
  for (const [stance, crouch] of [['idle', 0], ['crouch', 1]]) {
    for (const actor of [{ x: 0, y: 0, z: 0, yaw: 0 }, { x: 12, y: -3, z: 40, yaw: 2.2 }]) {
      const live = pose(stance, actor);
      const baked = stanceHitboxes(crouch);
      for (let i = 0; i < HITBOX_FLOATS; i += 1) assert.ok(Math.abs(live[i] - baked[i]) < 0.002, `${stance} ${i}: ${live[i]} ${baked[i]}`);
    }
  }
  const half = stanceHitboxes(0.5);
  assert.ok(half[1] < stanceHitboxes(0)[1] && half[1] > stanceHitboxes(1)[1]);
});

test('a ray at each posed bone hits that bone or the one in front of it', () => {
  for (const [stance, crouch] of [['idle', 0], ['crouch', 1]]) {
    const actor = { x: 5, y: 1, z: -7, yaw: 1.1 };
    const ends = stanceHitboxes(crouch);
    CS2_HITBOXES.forEach(({ bone, zone }, i) => {
      const matrix = boneMatrix(stance, bone, actor);
      const middle = CS2_HITBOXES[i].from.map((part, axis) => (part + CS2_HITBOXES[i].to[axis]) / 2);
      const target = new THREE.Vector3(...middle).applyMatrix4(matrix);
      // From 5 cm outside the capsule along its own thickness, so nothing else can be in the way.
      const axis = new THREE.Vector3(...CS2_HITBOXES[i].to).sub(new THREE.Vector3(...CS2_HITBOXES[i].from)).transformDirection(matrix);
      const side = new THREE.Vector3(0, 1, 0).cross(axis).normalize();
      const start = target.clone().addScaledVector(side, 0.001);
      const inside = rayHitboxes(start.toArray(), side.clone().negate().toArray(), actor, ends, 5);
      assert.ok(inside && inside.distance === 0, `${stance} ${bone}: inside`);
      // And from 6 m in front, at eye height: whatever is hit first sits no further away than the bone.
      const eye = new THREE.Vector3(actor.x - Math.sin(actor.yaw) * 6, actor.y + 1.6, actor.z - Math.cos(actor.yaw) * 6);
      const ray = target.clone().sub(eye);
      const distance = ray.length();
      const hit = rayHitboxes(eye.toArray(), ray.normalize().toArray(), actor, ends, 20);
      assert.ok(hit && hit.distance <= distance, `${stance} ${bone}`);
      if (zone === 'head') assert.equal(hit.zone, 'head');
    });
  }
});

test('the head capsule covers the skull and nothing above it', () => {
  const actor = { x: 0, y: 0, z: 0, yaw: 0 };
  const across = (y, z, crouch) => rayHitboxes([-5, y, z], [1, 0, 0], actor, stanceHitboxes(crouch), 10)?.zone;
  const head = hitboxAimPoint(actor, stanceHitboxes(0));
  assert.ok(head[1] > 1.6 && head[1] < 1.72, `eye level, not the crown: ${head[1]}`);
  assert.equal(across(head[1], head[2], 0), 'head');
  assert.equal(across(1.86, head[2], 0), undefined, 'the air above the head used to count as a headshot');
  const crouched = hitboxAimPoint(actor, stanceHitboxes(1));
  assert.ok(crouched[1] > 1.15 && crouched[1] < 1.28, `${crouched[1]}`);
  assert.equal(across(crouched[1], crouched[2], 1), 'head', 'the face of a crouched agent is a headshot');
  assert.equal(across(1.6, crouched[2], 1), undefined);
});

test('rays that pass, start behind or fall short miss', () => {
  const actor = { x: 0, y: 0, z: 0, yaw: 0.4 };
  const ends = stanceHitboxes(0);
  assert.equal(rayHitboxes([3, 1.2, 10], [0, 0, -1], actor, ends, 50), null);
  assert.equal(rayHitboxes([0, 1.2, 10], [0, 0, 1], actor, ends, 50), null);
  assert.equal(rayHitboxes([0, 1.2, 10], [0, 0, -1], actor, ends, 8), null);
  assert.ok(rayHitboxes([0, 1.2, 10], [0, 0, -1], actor, ends, 12));
});

test('zones keep the CS2 multipliers and fold into the three a take stores', () => {
  assert.deepEqual(['head', 'neck', 'chest', 'stomach', 'arm', 'leg'].map(zone => zoneMultiplier(zone, 3.9)), [3.9, 1, 1, 1.25, 1, 0.75]);
  assert.deepEqual(['head', 'neck', 'chest', 'stomach', 'arm', 'leg'].map(bodyZone), ['head', 'body', 'body', 'body', 'body', 'leg']);
});
