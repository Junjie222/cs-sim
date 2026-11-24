import { AnimationClip, Matrix4, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';

const states = ['equip', 'fire', 'secondary', 'reload', 'inspect'];
const optionalStates = new Set(['inspect', 'secondary']);
export const MAX_DIRECTOR_CLIP_SLICES = states.length * 2 + 1;
const sampleBytes = 40;
const maxBinaryBytes = 192 * 1024 ** 2;
export const directorGripName = 'DirectorGripMotion';
export const directorHandsAnchor = 'DirectorHandsCamera';
export const directorArmBone = name => `DirectorArm_${name}`;

// Each entry is the next child in the prepared Director arm rig. Camera and the clavicle share Root.
const gripBones = ['Camera', 'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand', 'R_WeaponPoint'];
const yUpToSandbox = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
const sandboxToYUp = yUpToSandbox.clone().invert();

function clipSize(clip) {
  const { bones, frames, length, rate, keyed, reliable } = clip;
  if (!Array.isArray(bones) || !bones.length || bones.length > 256 || new Set(bones).size !== bones.length ||
      !bones.every(bone => typeof bone === 'string' && /^[A-Za-z0-9_-]{1,96}$/u.test(bone)) ||
      !Number.isSafeInteger(frames) || frames < 1 || frames > 8192 ||
      !Number.isFinite(length) || length < 0 || length > 20 ||
      !Number.isFinite(rate) || rate <= 0 || rate > 1000 ||
      ![keyed, reliable].every(bits => typeof bits === 'string' && bits.length === bones.length && /^[01]+$/u.test(bits))) {
    throw new Error('The Director clip metadata is invalid.');
  }
  const bytes = frames * bones.length * sampleBytes;
  if (bytes > 4 * 1024 ** 2) throw new Error('The Director clip exceeds its permitted bounds.');
  return bytes;
}

/** Store only the qualified animation slices, never the full local Director binary. */
export async function selectDirectorClipSlices(manifest, binary, weaponCode, route) {
  if (!binary) return undefined;
  if (!(binary instanceof Blob) || binary.size < 16 || binary.size > maxBinaryBytes || binary.size % 4 ||
      await binary.slice(0, 8).text() !== 'MVMPOV01') {
    throw new Error('The Director animation binary has an invalid header or size.');
  }
  if (manifest.animation_binary?.bytes !== undefined && manifest.animation_binary.bytes !== binary.size) {
    throw new Error('The Director animation binary size does not match its manifest.');
  }
  const results = [];
  const seen = new Set();
  const available = manifest.clips ?? [];
  const stockInspect = available.find(clip => clip?.target === 'arms' && clip.weapon === weaponCode &&
    typeof clip.source_path === 'string' && clip.source_path.endsWith(`/S0/1P/Anims/FP_Core_${weaponCode}_S0_Inspect.uasset`));
  const routeMap = [
    ['idle', ['idle']],
    ['equip', ['equip', 'fast_equip']],
    ['fire', ['attack1', 'fire']],
    ['secondary', ['attack_alt', 'fire_alt']],
    ['reload', ['reload']],
    ['inspect', ['inspect']],
  ];
  const selected = route ? [
    ...routeMap.flatMap(([state, sourceStates]) =>
      ['arms', 'gun'].flatMap(target => {
        for (const sourceState of sourceStates) {
          const name = route[sourceState]?.[target];
          const entry = typeof name === 'string' && available.find(clip => clip?.target === target && clip.weapon === weaponCode && clip.name === name);
          if (entry) return [{ ...entry, state }];
        }
        return [];
      })),
    ...(stockInspect ? [{ ...stockInspect, state: 'inspect' }] : []),
  ] : [...available, ...(stockInspect ? [{ ...stockInspect, state: 'inspect' }] : [])];
  for (const entry of selected) {
    if (!entry || entry.weapon !== weaponCode) continue;
    const { target, state, frames, rate, length, bones, keyed, reliable, byte_offset: start } = entry;
    const key = `${state}:${target}`;
    if (seen.has(key) || (!states.includes(state) && key !== 'idle:arms') || !['arms', 'gun'].includes(target)) continue;
    try {
      const size = clipSize(entry);
      if (!Number.isSafeInteger(start) || start < 16 || start % 4 || start + size > binary.size) {
        throw new Error('The Director clip exceeds its binary file bounds.');
      }
      seen.add(key);
      results.push({ target, state, frames, rate, length, bones, keyed, reliable, data: binary.slice(start, start + size) });
    } catch (error) {
      if (!optionalStates.has(state)) throw error;
    }
  }
  return results.length ? results : undefined;
}

function sourceSample(clip, frame, index) {
  const first = (frame * clip.bones.length + index) * sampleBytes;
  const read = axis => clip.view.getFloat32(first + axis * 4, true);
  const values = Array.from({ length: 10 }, (_, axis) => read(axis));
  const [x, y, z, w, tx, ty, tz, sx, sy, sz] = values;
  if (!values.every(Number.isFinite) || values.some(value => Math.abs(value) > 10_000) ||
      [sx, sy, sz].some(scale => Math.abs(scale) < 1e-6 || Math.abs(scale) > 16)) {
    throw new Error('The Director clip contains invalid transforms.');
  }
  // The prepared binary stores source order and centimetres, unlike the GLB bind transforms.
  return [new Vector3(tx, tz, ty).multiplyScalar(0.01), new Quaternion(x, z, y, -w).normalize(), new Vector3(sx, sz, sy)];
}

function timesFor(clip) {
  return Float32Array.from({ length: clip.frames }, (_, frame) => frame / clip.rate);
}

function trackComponents(name, times, positions, rotations, scales) {
  const result = [new VectorKeyframeTrack(`${name}.position`, times, positions), new QuaternionKeyframeTrack(`${name}.quaternion`, times, rotations)];
  if (scales) result.push(new VectorKeyframeTrack(`${name}.scale`, times, scales));
  return result;
}

function hasAdditiveScaleBias(clip) {
  if (clip.state !== 'fire') return false;
  const skeletonIndex = clip.bones.indexOf('Skeleton');
  if (skeletonIndex < 0 || clip.keyed[skeletonIndex] !== '1' || clip.reliable[skeletonIndex] !== '1') return false;
  const [, , scale] = sourceSample(clip, 0, skeletonIndex);
  return Math.abs(scale.x - 2) < 0.05 && Math.abs(scale.y - 2) < 0.05 && Math.abs(scale.z - 2) < 0.05;
}

function boneTracks(clip, rig, idle) {
  const times = timesFor(clip);
  const tracks = [];
  const names = idle?.bones ?? clip.bones;
  const additiveScaleBias = hasAdditiveScaleBias(clip);
  for (const [neutralIndex, name] of names.entries()) {
    const index = idle ? clip.bones.indexOf(name) : neutralIndex;
    const target = idle ? directorArmBone(name) : name;
    if (!rig.getObjectByName(target)?.isBone) continue;
    const animated = index >= 0 && clip.keyed[index] === '1' && clip.reliable[index] === '1';
    if (!animated && !idle) continue;
    const positions = [], rotations = [], scales = [];
    for (let frame = 0; frame < clip.frames; frame += 1) {
      const [position, rotation, scale] = animated ? sourceSample(clip, frame, index) : sourceSample(idle, 0, neutralIndex);
      if (animated && additiveScaleBias) {
        if (scale.x > 1.5) scale.x = Math.max(0.01, scale.x - 1);
        if (scale.y > 1.5) scale.y = Math.max(0.01, scale.y - 1);
        if (scale.z > 1.5) scale.z = Math.max(0.01, scale.z - 1);
      }
      positions.push(...position.toArray());
      rotations.push(...rotation.toArray());
      scales.push(...scale.toArray());
    }
    tracks.push(...trackComponents(target, times, positions, rotations, scales));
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

export async function directorAnimationClips(slices, rig, arms = null) {
  if (slices === undefined) return [];
  if (!Array.isArray(slices) || slices.length > MAX_DIRECTOR_CLIP_SLICES) throw new Error('The stored Director animation slices are invalid.');
  const prepared = new Map();
  for (const clip of slices) {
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
  if (arms && idle) {
    const tracks = boneTracks(idle, arms, idle);
    if (tracks.length) result.push(new AnimationClip('idle', Math.max(idle.length, 1 / idle.rate), tracks));
  }
  for (const state of states) {
    const gun = prepared.get(`${state}:gun`), arm = prepared.get(`${state}:arms`);
    try {
      const duration = Math.max(gun?.length ?? 0, arm?.length ?? 0);
      const tracks = gun ? boneTracks(gun, rig) : [];
      if (arms && idle) tracks.push(...boneTracks(arm ?? idle, arms, idle));
      else if (arm) tracks.push(...gripTracks(arm, idle));
      if (tracks.length && duration > 0) result.push(new AnimationClip(state, duration, tracks));
    } catch (error) {
      if (!optionalStates.has(state)) throw error;
    }
  }
  return result;
}
