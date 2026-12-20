import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { createCs2Rig, detectCs2Clips, poseCs2Alive, syntheticAnim } from '../src/actor-anim.mjs';
import { poseRagdoll, warmRagdoll } from '../src/actor-ragdoll.mjs';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadLocalWeapon } from '../src/local-weapon.mjs';

// The corpse path of the INSTALLED de_mirage CT rig: a corpse already at rest comes back from its stored final pose exactly
// as the simulation would pose it, and an unchanged settled corpse reports that nothing moved. Skips without the pack,
// like actor-anim-real.test.mjs.

const maps = process.env.STRAFE_MAPS_DIR || path.join(os.homedir(), 'Documents', 'cs-sim', 'maps');

async function loadRig() {
  const file = path.join(maps, 'de_mirage', 'source-teams', 'ct.glb');
  if (!existsSync(file)) return { skip: `${file} is not installed` };
  const bytes = await readFile(file);
  const saved = { self: globalThis.self, bitmap: globalThis.createImageBitmap };
  globalThis.self ??= globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  try {
    const { scene, animations } = await loadLocalWeapon(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      { textureBudget: { maxPixels: 1024 ** 2, maxColorSize: 64, maxNormalSize: 64, maxDataSize: 64 } });
    const clips = Object.fromEntries(animations.map(clip => [clip.name, clip]));
    const flags = detectCs2Clips(clips);
    if (!flags?.death) return { skip: 'ct.glb is the un-animated rig' };
    return { scene, clips, rig: createCs2Rig(new THREE.AnimationMixer(scene), clips, flags) };
  } finally {
    globalThis.createImageBitmap = saved.bitmap;
    if (saved.self === undefined) delete globalThis.self;
  }
}

const skeleton = scene => {
  const out = [];
  scene.traverse(node => { if (node.isBone) out.push(...node.position.toArray(), ...node.quaternion.toArray()); });
  return out;
};

test('a corpse at rest comes back from its stored final pose exactly as the simulation poses it', async t => {
  const loaded = await loadRig();
  if (loaded.skip) return t.skip(loaded.skip);
  const { scene, clips, rig } = loaded;
  const actor = new THREE.Group();
  actor.add(scene);
  const floor = { solids: () => [{ x: 0, y: -0.005, z: 0, w: 100, h: 0.01, d: 100 }] };
  const alive = anim => poseCs2Alive(rig, anim ?? syntheticAnim({}, 0, 0, 0));
  const source = { animations: clips };
  const local = () => ({ model: scene, cs2: rig, source });
  const death = (index, elapsed) => ({ x: 0, y: 0, z: 0, yaw: 0.4, zone: 'body', crouched: false, index, bulletYaw: 0.4 + Math.PI,
    anim: null, elapsed });
  const pose = (who, input) => {
    const changed = poseRagdoll(who, input, floor, alive);
    if (changed) rig.invalidate();
    return changed;
  };

  const first = local();
  assert.equal(pose(first, death(0, 5)), true);
  const simulated = skeleton(scene);
  assert.equal(pose(first, death(0, 5)), false, 'an unchanged settled corpse has nothing to redraw');

  // Push the simulation out of its cache (48 falls), then seek straight to the settled corpse again.
  for (let index = 1; index <= 48; index += 1) pose(local(), death(index, 0));
  alive(syntheticAnim({}, 3, 0, 0.6));
  const sought = local();
  assert.equal(pose(sought, death(0, 5)), true);
  assert.equal(sought.ragdoll.sim, undefined, 'the stored rest pose, not a new simulation');
  assert.deepEqual(skeleton(scene), simulated);

  // Scrubbing back into the fall builds the simulation again and poses it as a fresh one would.
  pose(sought, death(0, 0.6));
  assert.ok(sought.ragdoll.sim);
  const scrubbed = skeleton(scene);
  // The same moment from a world of its own (an empty cache), simulated from scratch.
  assert.equal(poseRagdoll(local(), death(0, 0.6), { solids: floor.solids }, alive), true);
  rig.invalidate();
  assert.deepEqual(skeleton(scene), scrubbed);
});

test('the ragdoll warm-up runs once and leaves no corpse behind', async t => {
  const loaded = await loadRig();
  if (loaded.skip) return t.skip(loaded.skip);
  const floor = { solids: () => [{ x: 0, y: -0.005, z: 0, w: 100, h: 0.01, d: 100 }] };
  let copies = 0;
  const makeCopy = () => { copies += 1; return clone(loaded.scene); };
  assert.equal(warmRagdoll(makeCopy, floor, { x: 0, y: 0, z: 0 }), true);
  assert.equal(warmRagdoll(makeCopy, floor, { x: 0, y: 0, z: 0 }), false, 'once a session');
  assert.equal(copies, 1, 'a later map does not even copy the rig');
});
