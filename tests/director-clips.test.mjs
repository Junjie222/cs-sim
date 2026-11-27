import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationMixer, Bone, Group, Quaternion } from 'three';
import { directorAnimationClips, directorGripName, selectDirectorClipSlices } from '../src/director-clips.mjs';
import { cosmeticClipComponents, mountCosmeticPart, nameCosmeticPart, nativeComponentModel } from '../src/cosmetic-components.mjs';

const axes = [0, 0, 0, 1, 0, 0, 0, 1, 1, 1];
const header = new Uint8Array(16);
header.set(new TextEncoder().encode('MVMPOV01'));

test('merges component-specific blade motion onto the matching model, with independent hands and action lengths', async () => {
  const rows = [['gun', 'base', 5, .5], ['attachment:R_Sword', 'sword', 20, .5],
    ['attachment:L_Staff', 'staff', -40, 1], ['attachment:Other', 'unmounted', 90, 3]];
  const clips = rows.map(([target, name, , length], i) => ({ target, name, state: 'native', weapon: 'Melee',
    byte_offset: 16 + i * 80, frames: 2, rate: 1 / length, length, bones: ['Blade'], keyed: '1', reliable: '1' }));
  const bank = new Blob([header, ...rows.map(([, , x]) => new Float32Array([...axes, ...axes.with(4, x)]))]);
  const route = { equip: Object.fromEntries(rows.map(([key, name]) => [key, name])) };
  const slices = await selectDirectorClipSlices({ clips }, bank, 'Melee', route);
  assert.equal(slices.length, 4);
  const parent = new Group(), main = new Group(), left = new Group();
  const rightBlade = new Bone(), leftBlade = new Bone();
  rightBlade.name = leftBlade.name = 'Blade';
  main.add(rightBlade); left.add(leftBlade);
  nameCosmeticPart(left, 'L_Staff');
  parent.add(main, left);
  const [equip] = await directorAnimationClips(slices, main, null, cosmeticClipComponents(main, 'R_Sword', [left]));
  assert.equal(equip.duration, 1);
  assert.equal(equip.tracks.length, 6);
  const mixer = new AnimationMixer(parent), action = mixer.clipAction(equip).play();
  action.paused = true; action.time = .25; mixer.update(0);
  assert.ok(Math.abs(rightBlade.position.x - .1) < 1e-6);
  assert.ok(Math.abs(leftBlade.position.x + .1) < 1e-6);
});

test('mounts a native component on the exact socket or composes its reference bone and per-view transforms', () => {
  const actor = new Group(), clavicle = new Bone(), direct = new Bone();
  clavicle.name = 'L_Clavicle'; direct.name = 'BracerSocket';
  actor.add(clavicle);
  const part = { socket: 'BracerSocket', referenceBone: 'L_Clavicle', referenceTranslation: [0, 0, 12],
    translation: [3, 4, 5], rotation: [0, 0, 0, 1], scale: [.5, 2, 1] };
  let holder = mountCosmeticPart(actor, part, new Group());
  assert.equal(holder.parent, clavicle);
  assert.deepEqual(holder.matrix.toArray().slice(12, 15).map(v => Math.round(v * 100)), [3, 17, 4]);
  assert.deepEqual([0, 5, 10].map(i => holder.matrix.elements[i]), [.5, 1, 2]);
  clavicle.add(direct);
  holder = mountCosmeticPart(actor, part, new Group());
  assert.equal(holder.parent, direct);
  assert.deepEqual(holder.matrix.toArray().slice(12, 15).map(v => Math.round(v * 100)), [3, 5, 4]);
});

test('socket rotation determines component orientation independently of its imported skeleton basis', () => {
  const parent = new Group(), bone = new Bone(), model = new Group(), basis = new Bone(), root = new Bone();
  bone.name = 'L_Clavicle'; basis.name = 'Skeleton'; root.name = 'Root';
  basis.quaternion.set(-.5, -.5, .5, -.5); basis.add(root); model.add(basis); parent.add(bone);
  mountCosmeticPart(parent, { socket: 'L_Clavicle', rotation: [.5, -.5, .5, .5] }, nativeComponentModel(model));
  const actual = root.getWorldQuaternion(new Quaternion());
  assert.ok(actual.angleTo(new Quaternion(.5, .5, -.5, -.5)) < 1e-6);
});

test('a native single-frame idle with zero rate produces a finite constant pose', async () => {
  const clip = { state: 'idle', target: 'gun', weapon: 'AK', byte_offset: 16, frames: 1, rate: 0, length: 0,
    bones: ['FixtureBolt'], keyed: '1', reliable: '1' };
  const bank = new Blob([header, new Float32Array(axes)]);
  const rig = new Group(), bolt = new Bone();
  bolt.name = 'FixtureBolt'; rig.add(bolt);
  const slices = await selectDirectorClipSlices({ clips: [clip] }, bank, 'AK');
  const [idle] = await directorAnimationClips(slices, rig);
  assert.ok(Number.isFinite(idle.duration) && idle.duration > 0);
  assert.deepEqual([...idle.tracks[0].times], [0]);
  await assert.rejects(selectDirectorClipSlices({ clips: [{ ...clip, frames: 2 }] }, bank, 'AK'), /metadata/);
});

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

test('preserves an animated knife blade in its native idle alongside the arm idle', async () => {
  const { animation, manifest } = fixture();
  Object.assign(manifest.clips[0], { name: 'Held', weapon: 'Melee' });
  Object.assign(manifest.clips[2], { name: 'BladeCycle', weapon: 'Melee' });
  const slices = await selectDirectorClipSlices(manifest, animation, 'Melee', { idle: { arms: 'Held', gun: 'BladeCycle' } });
  assert.deepEqual(slices.map(clip => [clip.state, clip.target]), [['idle', 'arms'], ['idle', 'gun']]);
  const rig = new Group();
  const blade = new Bone();
  blade.name = 'FixtureBolt';
  rig.add(blade);
  const [idle] = await directorAnimationClips(slices, rig);
  assert.equal(idle.name, 'idle');
  assert.ok(idle.tracks.some(track => track.name === 'FixtureBolt.position'));
});

test('retains an inspect that parks an articulated weapon part outside the camera', async () => {
  const { manifest } = fixture();
  const metadata = { ...manifest.clips[2], state: 'inspect' };
  const values = new Float32Array([...axes, ...axes.with(4, 20636).with(7, 0)]);
  const dummy = new Group(), blade = new Bone();
  blade.name = 'FixtureBolt';
  dummy.add(blade);
  const [inspect] = await directorAnimationClips([{ ...metadata, data: new Blob([values]) }], dummy);
  assert.equal(inspect.name, 'inspect');
  assert.ok(inspect.tracks.find(track => track.name === 'FixtureBolt.position').values[3] > 206);
  assert.equal(inspect.tracks.find(track => track.name === 'FixtureBolt.scale').values[3], 0);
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
