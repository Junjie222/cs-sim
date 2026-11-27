import { AnimationClip, Matrix4, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';

import clipData from './director-clip-data.cjs';

const { clipSize, selectClipRanges, states, optionalStates, sampleBytes, maxComponentTargets } = clipData;
export const { isComponentTarget } = clipData;
export const MAX_DIRECTOR_CLIP_SLICES = (states.length + 1) * (2 + maxComponentTargets);
const maxBinaryBytes = 192 * 1024 ** 2;
export const directorGripName = 'DirectorGripMotion';
export const directorHandsAnchor = 'DirectorHandsCamera';
export const directorArmBone = name => `DirectorArm_${name}`;

// Each entry is the next child in the prepared Director arm rig. Camera and the clavicle share Root.
const gripBones = ['Camera', 'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand', 'R_WeaponPoint'];
const yUpToSandbox = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
const sandboxToYUp = yUpToSandbox.clone().invert();

/** Store only the qualified animation slices, never the full local Director binary. */
export async function selectDirectorClipSlices(manifest, binary, weaponCode, route) {
  if (!binary) return undefined;
  if (!(binary instanceof Blob) || binary.size < 16 || binary.size > maxBinaryBytes || binary.size % 4 ||
      await binary.slice(0, 8).text() !== 'MVMPOV01') {
    throw new Error('The Director animation binary has an invalid header or size.');
  }
  const ranges = selectClipRanges(manifest, binary.size, weaponCode, route);
  return ranges.length ? ranges.map(({ start, size, ...metadata }) => ({
    ...metadata, data: binary.slice(start, start + size),
  })) : undefined;
}

function sourceSample(clip, frame, index, out = [new Vector3(), new Quaternion(), new Vector3()]) {
  const first = (frame * clip.bones.length + index) * sampleBytes;
  const v = clip.view;
  const x = v.getFloat32(first, true), y = v.getFloat32(first + 4, true), z = v.getFloat32(first + 8, true), w = v.getFloat32(first + 12, true);
  const tx = v.getFloat32(first + 16, true), ty = v.getFloat32(first + 20, true), tz = v.getFloat32(first + 24, true);
  const sx = v.getFloat32(first + 28, true), sy = v.getFloat32(first + 32, true), sz = v.getFloat32(first + 36, true);
  // Transforming weapons can park a blade far outside the camera or hide its
  // geometry by scaling that part to zero. The rig and hand roots stay bounded.
  const part = clip.target !== 'arms' && clip.bones[index] !== 'Root' && clip.bones[index] !== 'Skeleton';
  if (!(Math.max(Math.abs(x), Math.abs(y), Math.abs(z), Math.abs(w)) <= 10_000 &&
        Math.max(Math.abs(tx), Math.abs(ty), Math.abs(tz)) <= (part ? 100_000 : 10_000) &&
        Math.min(Math.abs(sx), Math.abs(sy), Math.abs(sz)) >= (part ? 0 : 1e-6) &&
        Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz)) <= 16)) {
    throw new Error('The Director clip contains invalid transforms.');
  }
  // The prepared binary stores source order and centimetres, unlike the GLB bind transforms.
  out[0].set(tx * 0.01, tz * 0.01, ty * 0.01);
  out[1].set(x, z, y, -w).normalize();
  out[2].set(sx, sz, sy);
  return out;
}

function timesFor(clip) {
  if (clip.frames === 1) return new Float32Array([0]);
  return Float32Array.from({ length: clip.frames }, (_, frame) => frame / clip.rate);
}

function trackComponents(name, times, positions, rotations, scales) {
  const result = [new VectorKeyframeTrack(`${name}.position`, times, positions), new QuaternionKeyframeTrack(`${name}.quaternion`, times, rotations)];
  if (scales) result.push(new VectorKeyframeTrack(`${name}.scale`, times, scales));
  return result;
}

function hasDoubleScaleFault(clip, index, refScale) {
  if (Math.abs(refScale.x) < 1e-6 || Math.abs(refScale.y) < 1e-6 || Math.abs(refScale.z) < 1e-6) return false;
  for (let frame = 0; frame < clip.frames; frame += 1) {
    const base = (frame * clip.bones.length + index) * sampleBytes;
    if (Math.abs(clip.view.getFloat32(base + 28, true) - refScale.x * 2) > 0.05 * Math.max(1, Math.abs(refScale.x)) ||
        Math.abs(clip.view.getFloat32(base + 36, true) - refScale.y * 2) > 0.05 * Math.max(1, Math.abs(refScale.y)) ||
        Math.abs(clip.view.getFloat32(base + 32, true) - refScale.z * 2) > 0.05 * Math.max(1, Math.abs(refScale.z))) {
      return false;
    }
  }
  return true;
}

function boneTracks(clip, rig, idle, componentBone) {
  const times = timesFor(clip);
  const still = times.subarray(0, 1);
  const sample = [new Vector3(), new Quaternion(), new Vector3()];
  const tracks = [];
  const names = idle?.bones ?? clip.bones;
  for (const [neutralIndex, name] of names.entries()) {
    // Gun GLBs keep a glTF axis-conversion transform on Skeleton that prepareFirstPerson
    // cancels via Root. Overwriting Skeleton with UE-space clip samples flips cosmetic guns 90 deg.
    if (!idle && name === 'Skeleton') continue;
    const index = idle ? clip.bones.indexOf(name) : neutralIndex;
    const target = idle ? directorArmBone(name) : componentBone ? componentBone(name) : name;
    const bone = rig.getObjectByName(target);
    if (!bone?.isBone) continue;
    const animated = index >= 0 && clip.keyed[index] === '1' && clip.reliable[index] === '1';
    if (!animated && !idle) continue;
    const refScale = idle ? sourceSample(idle, 0, neutralIndex)[2] : bone.scale;
    const doubleScale = animated && hasDoubleScaleFault(clip, index, refScale);
    let rootPos0 = null;
    let rootQuatOffset = null;
    if (!idle && name === 'Root' && animated) {
      const [p0, q0] = sourceSample(clip, 0, index);
      rootPos0 = p0;
      rootQuatOffset = q0.clone().invert().premultiply(bone.quaternion);
    }
    const keys = animated ? times : still;
    const positions = new Float32Array(keys.length * 3), rotations = new Float32Array(keys.length * 4), scales = new Float32Array(keys.length * 3);
    for (let frame = 0; frame < keys.length; frame += 1) {
      const [position, rotation, scale] = animated ? sourceSample(clip, frame, index, sample) : sourceSample(idle, 0, neutralIndex, sample);
      if (doubleScale) scale.multiplyScalar(0.5);
      if (rootPos0 && rootQuatOffset) {
        position.sub(rootPos0).applyQuaternion(rootQuatOffset).add(bone.position);
        rotation.premultiply(rootQuatOffset).normalize();
      }
      position.toArray(positions, frame * 3);
      rotation.toArray(rotations, frame * 4);
      scale.toArray(scales, frame * 3);
    }
    tracks.push(...trackComponents(target, keys, positions, rotations, scales));
  }
  return tracks;
}

function gripMatrix(clip, frame, idle) {
  const matrices = gripBones.map(name => {
    const index = clip.bones.indexOf(name);
    if (index >= 0 && clip.keyed[index] === '1' && clip.reliable[index] === '1') {
      return new Matrix4().compose(...sourceSample(clip, frame, index));
    }
    return new Matrix4().compose(...sourceSample(idle, 0, idle.bones.indexOf(name)));
  });
  const [camera, ...arm] = matrices;
  return arm.reduce((pose, joint) => pose.multiply(joint), camera.invert());
}

function gripTracks(clip, idle) {
  if (!idle || !gripBones.every(name => idle.bones.includes(name))) return [];
  const restPosition = new Vector3(), restRotation = new Quaternion(), restScale = new Vector3();
  gripMatrix(idle, 0, idle).decompose(restPosition, restRotation, restScale);
  restRotation.invert();
  const positions = [], rotations = [];
  const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
  for (let frame = 0; frame < clip.frames; frame += 1) {
    gripMatrix(clip, frame, idle).decompose(position, rotation, scale);
    position.sub(restPosition).applyQuaternion(yUpToSandbox);
    rotation.multiply(restRotation).premultiply(yUpToSandbox).multiply(sandboxToYUp);
    positions.push(...position.toArray());
    rotations.push(...rotation.toArray());
  }
  return trackComponents(directorGripName, timesFor(clip), positions, rotations);
}

export async function directorIdleGripRotation(slices, bindRotation) {
  const idle = slices?.find(clip => clip.state === 'idle' && clip.target === 'arms');
  if (!idle || !gripBones.every(name => idle.bones.includes(name))) return null;
  if (!(idle.data instanceof Blob) || idle.data.size !== clipSize(idle)) throw new Error('The prepared Director grip clip is invalid.');
  const clip = { ...idle, view: new DataView(await idle.data.arrayBuffer()) };
  const rotation = new Quaternion();
  gripMatrix(clip, 0, clip).decompose(new Vector3(), rotation, new Vector3());
  return rotation.premultiply(yUpToSandbox).multiply(bindRotation.clone().invert());
}

export async function directorAnimationClips(slices, rig, arms = null, components = new Map()) {
  if (slices === undefined) return [];
  if (!Array.isArray(slices) || slices.length > MAX_DIRECTOR_CLIP_SLICES) throw new Error('The stored Director animation slices are invalid.');
  const prepared = new Map();
  for (const clip of slices) {
    if (isComponentTarget(clip.target) && !components.has(clip.target.slice('attachment:'.length))) continue;
    const key = `${clip.state}:${clip.target}`;
    try {
      if (prepared.has(key) || !(clip.data instanceof Blob) || clip.data.size !== clipSize(clip)) {
        throw new Error('The stored Director animation slice size is invalid.');
      }
      prepared.set(key, { ...clip, view: new DataView(await clip.data.arrayBuffer()) });
    } catch (error) {
      if (!optionalStates.has(clip.state)) throw error;
    }
  }

  const idle = prepared.get('idle:arms');
  const result = [];
  for (const state of ['idle', ...states]) {
    const gun = prepared.get(`${state}:gun`), arm = prepared.get(`${state}:arms`);
    try {
      let duration = Math.max(gun?.length ?? 0, arm?.length ?? 0);
      const weaponTracks = new Map((gun ? boneTracks(gun, rig) : []).map(track => [track.name, track]));
      for (const [component, { model, boneName }] of components) {
        const clip = prepared.get(`${state}:attachment:${component}`);
        if (!clip) continue;
        const parts = boneTracks(clip, model, null, boneName);
        if (parts.length) duration = Math.max(duration, clip.length);
        for (const track of parts) weaponTracks.set(track.name, track);
      }
      const tracks = [...weaponTracks.values()];
      if (arms && idle) tracks.push(...boneTracks(arm ?? idle, arms, idle));
      else if (arm && state !== 'idle') tracks.push(...gripTracks(arm, idle));
      if (state === 'idle' && tracks.length) duration = Math.max(duration, 1 / ((arm ?? gun)?.rate || 60));
      if (tracks.length && duration > 0) result.push(new AnimationClip(state, duration, tracks));
    } catch (error) {
      if (!optionalStates.has(state)) throw error;
    }
  }
  return result;
}
