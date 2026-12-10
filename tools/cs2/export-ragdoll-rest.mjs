// Writes tests/ragdoll-rest.json: the world pose (position + orientation) of the 23 bones the corpse ragdoll drives, for a few alive
// poses of an installed CS2 team rig (feet on y = 0, the actor faces -z). The unit tests use it as the real skeleton without needing the
// map pack. Usage (repo root): node tools/cs2/export-ragdoll-rest.mjs [path/to/ct.glb]
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { loadLocalWeapon } from '../../src/local-weapon.mjs';
import { RAGDOLL_BONES } from '../../src/ragdoll.mjs';

const file = process.argv[2] ?? path.join(os.homedir(), 'Documents', 'cs-sim', 'maps', 'de_mirage', 'source-teams', 'ct.glb');
globalThis.self ??= globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
const bytes = await readFile(file);
const { scene, animations } = await loadLocalWeapon(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  { textureBudget: { maxPixels: 1024 ** 2, maxColorSize: 64, maxNormalSize: 64, maxDataSize: 64 } });
const clips = new Map(animations.map(clip => [clip.name, clip]));
const mixer = new THREE.AnimationMixer(scene);
const round = value => Math.round(value * 10000) / 10000;
const out = {};
for (const [label, clip, time] of [['idle', 'idle', 0], ['crouch', 'crouch', 0], ['run', 'run_n', 0.2], ['runE', 'run_e', 0.1], ['air', 'inair_n', 0.12]]) {
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  const action = mixer.clipAction(clips.get(clip));
  action.play();
  action.time = time;
  action.paused = true;
  mixer.update(0);
  scene.updateMatrixWorld(true);
  out[label] = {};
  for (const name of RAGDOLL_BONES) {
    const bone = scene.getObjectByName(name);
    const position = bone.getWorldPosition(new THREE.Vector3()), orientation = bone.getWorldQuaternion(new THREE.Quaternion());
    out[label][name] = [position.x, position.y, position.z, orientation.x, orientation.y, orientation.z, orientation.w].map(round);
  }
}
await writeFile(new URL('../../tests/ragdoll-rest.json', import.meta.url), JSON.stringify(out));
console.log(`wrote tests/ragdoll-rest.json (${Object.keys(out).join(', ')})`);
