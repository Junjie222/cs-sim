import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationMixer, Bone, Group } from 'three';
import { directorAnimationClips, directorGripName, selectDirectorClipSlices } from '../src/director-clips.mjs';

const axes = [0, 0, 0, 1, 0, 0, 0, 1, 1, 1];
const header = new Uint8Array(16);
header.set(new TextEncoder().encode('MVMPOV01'));

function fixture() {
  const bones = ['Camera', 'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand', 'R_WeaponPoint'];
  const binary = [header];
  const clips = [];
  let offset = header.length;
  function clip(state, target, names, values) {
    const metadata = { state, target, weapon: 'AK', byte_offset: offset, frames: 2, rate: 2, length: 0.5, bones: names, keyed: '1'.repeat(names.length), reliable: '1'.repeat(names.length) };
    const data = new Float32Array(values.flat(2));
    offset += data.byteLength;
    binary.push(data);
    clips.push(metadata);
  }
  const held = Array.from(bones, () => axes);
  const drawn = held.with(4, axes.with(6, -36));
  clip('idle', 'arms', bones, [held, held]);
  clip('equip', 'arms', bones, [drawn, held]);
  clip('equip', 'gun', ['FixtureBolt'], [[axes.with(5, 8)], [axes]]);
  clip('fire', 'gun', ['FixtureBolt'], [[axes.with(5, 4)], [axes]]);
  clip('reload', 'gun', ['FixtureBolt'], [[axes.with(5, -8)], [axes]]);
  return { animation: new Blob(binary), manifest: { clips } };
}

test('loads bounded source clips and plays source hand motion and gun bone animation together', async () => {
  const { animation, manifest } = fixture();
  const slices = await selectDirectorClipSlices(manifest, animation, 'AK');
  assert.deepEqual(slices.map(({ state, target }) => `${state}:${target}`), ['idle:arms', 'equip:arms', 'equip:gun', 'fire:gun', 'reload:gun']);

  const rig = new Group();
  const grip = new Group();
  grip.name = directorGripName;
  const bolt = new Bone();
  bolt.name = 'FixtureBolt';
  rig.add(grip);
  grip.add(bolt);
  const clips = await directorAnimationClips(slices, rig);
  assert.deepEqual(clips.map(clip => clip.name), ['equip', 'fire', 'reload']);

  const mixer = new AnimationMixer(rig);
  const draw = mixer.clipAction(clips[0]).play();
  draw.paused = true;
  draw.time = 0.25;
  mixer.update(0);
  assert.ok(Math.abs(grip.position.y + 0.18) < 0.0001);
  assert.ok(Math.abs(bolt.position.z - 0.04) < 0.0001);
});

test('rejects an invalid header and per-clip out-of-bounds data', async () => {
  const { animation, manifest } = fixture();
  await assert.rejects(selectDirectorClipSlices(manifest, new Blob([new Uint8Array(24)]), 'AK'), /header/);
  manifest.clips[0].byte_offset = animation.size;
  await assert.rejects(selectDirectorClipSlices(manifest, animation, 'AK'), /bounds/);
});

test('selects stock inspect by its sequence path and ignores a broken optional inspect slice', async () => {
  const { animation, manifest } = fixture();
  const pose = manifest.clips[1];
  const inspect = { ...pose, state: 'native_inspect_source', name: 'DifferentMontageAlias', source_path: 'Example/S0/1P/Anims/FP_Core_AK_S0_Inspect.uasset' };
  manifest.clips.push(inspect);
  let slices = await selectDirectorClipSlices(manifest, animation, 'AK');
  assert.ok(slices.some(row => row.state === 'inspect' && row.target === 'arms'));
  inspect.byte_offset = animation.size;
  slices = await selectDirectorClipSlices(manifest, animation, 'AK');
  assert.ok(slices.some(row => row.state === 'equip'));
  assert.equal(slices.some(row => row.state === 'inspect'), false);
});

test('uses the cosmetic alternate attack route for both rigs without replacing the primary attack', async () => {
  const { animation, manifest } = fixture();
  manifest.clips[0].name = 'idlePose';
  manifest.clips[1].name = 'alternateArms';
  manifest.clips[2].name = 'alternateKnife';
  manifest.clips[3].name = 'primaryKnife';
  for (const clip of manifest.clips) clip.weapon = 'Melee';
  const route = {
    idle: { arms: 'idlePose' }, attack1: { gun: 'primaryKnife' },
    attack_alt: { arms: 'alternateArms', gun: 'alternateKnife' },
  };
  const slices = await selectDirectorClipSlices(manifest, animation, 'Melee', route);
  assert.deepEqual(slices.map(({ state, target }) => `${state}:${target}`),
    ['idle:arms', 'fire:gun', 'secondary:arms', 'secondary:gun']);

  const rig = new Group();
  const grip = new Group();
  grip.name = directorGripName;
  const blade = new Bone();
  blade.name = 'FixtureBolt';
  rig.add(grip);
  grip.add(blade);
  const clips = await directorAnimationClips(slices, rig);
  assert.deepEqual(clips.map(clip => clip.name), ['fire', 'secondary']);
  assert.ok(clips[1].tracks.some(track => track.name.startsWith(directorGripName)));
  assert.ok(clips[1].tracks.some(track => track.name.startsWith(blade.name)));
});

test('normalizes baked additive [2,2,2] scale bias on fire clips so weapons keep unit scale', async () => {
  const bones = ['Skeleton', 'Root'];
  const doubled = [0, 0, 0, 1, 0, 0, 0, 2, 2, 2];
  const data = new Float32Array([doubled, doubled, doubled, doubled].flat());
  const binary = new Blob([header, data]);
  const manifest = {
    clips: [{
      state: 'fire', target: 'gun', weapon: 'Burst', byte_offset: header.length, frames: 2, rate: 2, length: 0.5,
      bones, keyed: '11', reliable: '11',
    }],
  };
  const slices = await selectDirectorClipSlices(manifest, binary, 'Burst');
  const rig = new Group();
  const skeleton = new Bone();
  skeleton.name = 'Skeleton';
  const root = new Bone();
  root.name = 'Root';
  skeleton.add(root);
  rig.add(skeleton);
  const [fireClip] = await directorAnimationClips(slices, rig);
  const mixer = new AnimationMixer(rig);
  const action = mixer.clipAction(fireClip).play();
  action.paused = true;
  action.time = 0.25;
  mixer.update(0);
  assert.ok(Math.abs(skeleton.scale.x - 1) < 1e-6);
  assert.ok(Math.abs(root.scale.y - 1) < 1e-6);
});

test('resolves gun_core cosmetic routes and falls back to stock firearm clips for omitted states', async () => {
  const { animation, manifest } = fixture();
  manifest.clips[0].name = 'FP_Core_AK_S0_IdlePose';
  manifest.clips[1].name = 'FP_Core_AK_S0_Equip';
  manifest.clips[2].name = 'GN_Core_AK_S0_Equip_Montage';
  manifest.clips[2].state = 'native_cosmetic_source';
  manifest.clips[2].target = 'gun_core';
  manifest.clips[3].name = 'GN_Core_AK_S0_Fire';
  manifest.clips[4].name = 'GN_Core_AK_S0_Reload_Montage';
  manifest.clips[4].state = 'native_cosmetic_source';
  manifest.clips[4].target = 'gun_core';
  const route = {
    idle: { arms: 'FP_Core_AK_S0_IdlePose' },
    equip: { arms: 'FP_Core_AK_S0_Equip', gun_core: 'GN_Core_AK_S0_Equip_Montage' },
    reload: { gun_core: 'GN_Core_AK_S0_Reload_Montage' },
  };
  const slices = await selectDirectorClipSlices(manifest, animation, 'AK', route);
  assert.deepEqual(slices.map(({ state, target }) => `${state}:${target}`),
    ['idle:arms', 'equip:arms', 'equip:gun', 'reload:gun', 'fire:gun']);
});

test('preserves gun Skeleton bind orientation and registers Root deltas on cosmetic clips', async () => {
  // Skeleton keyed in UE space (-0.707, 0, 0, -0.707) while GLB bind is (-0.5, -0.5, 0.5, -0.5),
  // plus Root with a constant authoring offset and small animated Z delta.
  const skelUe = [-0.70710678, 0, 0, -0.70710678, 0, 0, 0, 1, 1, 1];
  const rootF0 = [0, 0, 0, 1, 10, 0, 0, 1, 1, 1];
  const rootF1 = [0, 0, 0, 1, 10, 5, 0, 1, 1, 1];
  const data = new Float32Array([skelUe, rootF0, skelUe, rootF1].flat());
  const binary = new Blob([header, data]);
  const manifest = {
    clips: [{
      state: 'fire', target: 'gun', weapon: 'AK', byte_offset: header.length, frames: 2, rate: 2, length: 0.5,
      bones: ['Skeleton', 'Root'], keyed: '11', reliable: '11',
    }],
  };
  const slices = await selectDirectorClipSlices(manifest, binary, 'AK');
  const rig = new Group();
  const skeleton = new Bone();
  skeleton.name = 'Skeleton';
  skeleton.quaternion.set(-0.5, -0.5, 0.5, -0.5).normalize();
  const root = new Bone();
  root.name = 'Root';
  skeleton.add(root);
  rig.add(skeleton);

  const [fireClip] = await directorAnimationClips(slices, rig);
  assert.equal(fireClip.tracks.some(t => t.name.startsWith('Skeleton.')), false);
  const mixer = new AnimationMixer(rig);
  const action = mixer.clipAction(fireClip).play();
  action.paused = true;
  action.time = 0;
  mixer.update(0);
  assert.ok(Math.abs(skeleton.quaternion.x + 0.5) < 1e-5 && Math.abs(skeleton.quaternion.y + 0.5) < 1e-5);
  assert.ok(root.position.length() < 1e-5);
  action.time = 0.5;
  mixer.update(0);
  assert.ok(Math.abs(root.position.z - 0.05) < 1e-5);
});
