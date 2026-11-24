import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { applyTeamRimTint, decodePlayerClip, loadDirectorPlayerModel, setBotGlowActive } from '../src/director-players.mjs';

function makeMinimalGlb({ name = 'Mesh', height = 2.0 } = {}) {
  const positions = new Float32Array([
    -0.25, 0, -0.25,
    0.25, 0, 0.25,
    0, height, 0,
  ]);
  const bin = Buffer.from(positions.buffer);
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ name: 'TP_Wushu_S0_TattooMI', pbrMetallicRoughness: { roughnessFactor: 0.4, metallicFactor: 0.8 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.25, 0, -0.25], max: [0.25, height, 0.25] }],
  };
  const json = Buffer.from(JSON.stringify(doc));
  const jsonLen = Math.ceil(json.length / 4) * 4;
  const binLen = Math.ceil(bin.length / 4) * 4;
  const out = Buffer.alloc(20 + jsonLen + 8 + binLen);
  out.write('glTF', 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(jsonLen, 12);
  out.write('JSON', 16);
  out.fill(0x20, 20, 20 + jsonLen);
  json.copy(out, 20);
  out.writeUInt32LE(binLen, 20 + jsonLen);
  out.write('BIN\0', 24 + jsonLen);
  bin.copy(out, 28 + jsonLen);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}

test('decodePlayerClip converts UE Z-up centimetres to glTF Y-up metres and filters run bones', () => {
  const rig = new THREE.Group();
  const pelvis = new THREE.Bone();
  pelvis.name = 'Pelvis';
  const head = new THREE.Bone();
  head.name = 'Head';
  rig.add(pelvis, head);

  const skeletonBones = ['Pelvis', 'Head'];
  const frameCount = 2;
  const buf = new ArrayBuffer(frameCount * skeletonBones.length * 40);
  const dv = new DataView(buf);
  const writeSample = (frame, bone, [qx, qy, qz, qw], [tx, ty, tz], [sx, sy, sz]) => {
    const off = (frame * skeletonBones.length + bone) * 40;
    [qx, qy, qz, qw, tx, ty, tz, sx, sy, sz].forEach((v, i) => dv.setFloat32(off + i * 4, v, true));
  };
  writeSample(0, 0, [0, 0, 0, 1], [10, 20, 95], [1, 1, 1]);
  writeSample(0, 1, [0, 0, 0, 1], [0, 0, 160], [1, 1, 1]);
  writeSample(1, 0, [0, 0, 0, 1], [15, 25, 100], [1, 1, 1]);
  writeSample(1, 1, [0, 0, 0, 1], [0, 0, 165], [1, 1, 1]);

  const fullClip = decodePlayerClip({ key: 'idle', frameCount, rate: 30, keyedBones: '11', bytes: buf }, skeletonBones, rig);
  assert.equal(fullClip.tracks.length, 6);
  const pelvisPos = fullClip.tracks.find(t => t.name === 'Pelvis.position');
  assert.deepEqual(Array.from(pelvisPos.values.slice(0, 3)).map(v => +v.toFixed(4)), [0.1, 0.95, 0.2]);

  const runClip = decodePlayerClip({ key: 'run', frameCount, rate: 60, keyedBones: '11', bytes: buf }, skeletonBones, rig, /^(?:Pelvis|L_Hip)/);
  assert.equal(runClip.tracks.length, 3);
  assert.ok(runClip.tracks.every(t => t.name.startsWith('Pelvis.')));
});

test('loadDirectorPlayerModel falls back safely to oriented baked appearance mesh and normalizes materials', async () => {
  const appearanceBytes = makeMinimalGlb({ name: 'AgentMesh', height: 2.0 });
  const loaded = await loadDirectorPlayerModel({
    code: 'Wushu',
    rigBytes: null,
    appearanceBytes,
    shared: null,
  });
  assert.equal(loaded.code, 'Wushu');
  assert.equal(loaded.skinned, false);
  assert.equal(loaded.scene.children[0].rotation.y, Math.PI / 2);
  assert.ok(Math.abs(loaded.scene.children[0].scale.x - 0.9) < 1e-6);

  applyTeamRimTint(loaded.scene, 'enemy', { outline: true });
  let tintedMat = null;
  const outlineMeshes = [];
  loaded.scene.traverse(obj => {
    if (!obj.isMesh) return;
    if (obj.userData.mvmBotOutline) outlineMeshes.push(obj);
    else tintedMat = obj.material;
  });
  assert.ok(tintedMat.customProgramCacheKey().includes('mvm-team-rim-enemy'));
  assert.ok(tintedMat.roughness >= 0.58);
  assert.ok(tintedMat.metalness <= 0.35);
  assert.equal(tintedMat.stencilWrite, true);
  assert.equal(tintedMat.stencilZPass, THREE.ReplaceStencilOp);

  const visibleOutline = outlineMeshes.find(m => m.name.endsWith('_GlowOutline'));
  const xrayFill = outlineMeshes.find(m => m.name.endsWith('_XrayFill'));
  const xrayOutline = outlineMeshes.find(m => m.name.endsWith('_XrayOutline'));
  assert.ok(visibleOutline, 'expected Source-only visible bot glow outline shell');
  assert.ok(xrayFill, 'expected Source-only through-wall X-ray fill shell');
  assert.ok(xrayOutline, 'expected Source-only through-wall X-ray outline shell');
  assert.equal(visibleOutline.material.stencilFunc, THREE.NotEqualStencilFunc);
  assert.equal(xrayFill.material.depthFunc, THREE.GreaterDepth);
  assert.equal(xrayFill.material.depthWrite, false);
  assert.equal(xrayFill.material.stencilFunc, THREE.NotEqualStencilFunc);
  assert.equal(xrayFill.material.stencilZPass, THREE.ReplaceStencilOp);
  assert.equal(xrayOutline.material.depthFunc, THREE.GreaterDepth);
  assert.equal(xrayOutline.material.depthWrite, false);
  assert.equal(xrayOutline.material.stencilFunc, THREE.NotEqualStencilFunc);
  assert.ok(outlineMeshes.every(m => m.visible));

  setBotGlowActive(loaded.scene, false);
  assert.ok(outlineMeshes.every(m => !m.visible));
  let deadMat = null;
  loaded.scene.traverse(obj => { if (obj.isMesh && !obj.userData.mvmBotOutline) deadMat = obj.material; });
  assert.equal(deadMat.stencilWrite, false);
  setBotGlowActive(loaded.scene, true);
  assert.ok(outlineMeshes.every(m => m.visible));

  applyTeamRimTint(loaded.scene, 'ghost');
  let ghostMat = null;
  loaded.scene.traverse(obj => { if (obj.isMesh && !obj.userData.mvmBotOutline) ghostMat = obj.material; });
  assert.equal(ghostMat.transparent, true);
  assert.equal(ghostMat.opacity, 0.42);
});
