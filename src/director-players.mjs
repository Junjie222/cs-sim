import * as THREE from 'three';
import { loadEmbeddedGlb } from './local-scene.mjs';

const SAMPLE_FLOATS = 10;
const SAMPLE_BYTES = SAMPLE_FLOATS * 4;
const LOWER_BODY_BONE = /^(?:Pelvis|[LR]_(?:Hip|Knee|Foot|Toe|IK_Foot)|IK_Root)/i;
const MAX_GLTF_BONE_DISTANCE = 10000;

const WEAPON_POINT_BASIS = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(-1, 0, 0),
);
const WEAPON_POINT_QUATERNION = new THREE.Quaternion().setFromRotationMatrix(WEAPON_POINT_BASIS);

// Share a single parsed 3P rifle template across all agent rigs instead of parsing AK.glb 8 times.
const sharedWeaponCache = new WeakMap();
// Share team-tinted materials per (baseMaterial, team) so all bots share 2 shader sets instead of cloning per instance.
const teamMaterialCache = new WeakMap();

/**
 * Decode a single 3P skeletal animation clip slice extracted from clips-library.bin
 * into a Three.js AnimationClip converted from UE Z-up centimetres to glTF Y-up metres.
 */
export function decodePlayerClip(clipMeta, skeletonBones, rig, boneFilter = null) {
  if (!clipMeta?.bytes || !Array.isArray(skeletonBones) || !skeletonBones.length) return null;
  const boneCount = skeletonBones.length;
  const frameCount = clipMeta.frameCount;
  if (!Number.isInteger(frameCount) || frameCount < 1) return null;
  const expectedBytes = frameCount * boneCount * SAMPLE_BYTES;
  if (clipMeta.bytes.byteLength < expectedBytes) return null;

  const nodesByName = new Map();
  rig.traverse(node => {
    if (node.name && !nodesByName.has(node.name)) nodesByName.set(node.name, node);
  });

  const view = new DataView(clipMeta.bytes);
  const rate = Number.isFinite(clipMeta.rate) && clipMeta.rate > 0 ? clipMeta.rate : 30;
  const times = Float32Array.from({ length: frameCount }, (_, f) => f / rate);
  const tracks = [];
  const keyedBits = typeof clipMeta.keyedBones === 'string' ? clipMeta.keyedBones : null;

  for (let bi = 0; bi < boneCount; bi++) {
    const boneName = skeletonBones[bi];
    if (!boneName || !nodesByName.has(boneName)) continue;
    if (keyedBits && keyedBits[bi] !== '1') continue;
    if (boneFilter && !boneFilter.test(boneName)) continue;

    const positions = new Float32Array(frameCount * 3);
    const quaternions = new Float32Array(frameCount * 4);
    const scales = new Float32Array(frameCount * 3);
    let valid = true;

    for (let f = 0; f < frameCount; f++) {
      const off = (f * boneCount + bi) * SAMPLE_BYTES;
      const qx = view.getFloat32(off, true);
      const qy = view.getFloat32(off + 4, true);
      const qz = view.getFloat32(off + 8, true);
      const qw = view.getFloat32(off + 12, true);
      const tx = view.getFloat32(off + 16, true);
      const ty = view.getFloat32(off + 20, true);
      const tz = view.getFloat32(off + 24, true);
      const sx = view.getFloat32(off + 28, true);
      const sy = view.getFloat32(off + 32, true);
      const sz = view.getFloat32(off + 36, true);

      if (![qx, qy, qz, qw, tx, ty, tz, sx, sy, sz].every(Number.isFinite) ||
          Math.abs(tx) > MAX_GLTF_BONE_DISTANCE || Math.abs(ty) > MAX_GLTF_BONE_DISTANCE || Math.abs(tz) > MAX_GLTF_BONE_DISTANCE ||
          Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6 || Math.abs(sz) < 1e-6) {
        valid = false;
        break;
      }

      const len = Math.hypot(qx, qz, qy, -qw) || 1;
      positions[f * 3] = tx * 0.01;
      positions[f * 3 + 1] = tz * 0.01;
      positions[f * 3 + 2] = ty * 0.01;

      quaternions[f * 4] = qx / len;
      quaternions[f * 4 + 1] = qz / len;
      quaternions[f * 4 + 2] = qy / len;
      quaternions[f * 4 + 3] = -qw / len;

      scales[f * 3] = sx;
      scales[f * 3 + 1] = sz;
      scales[f * 3 + 2] = sy;
    }
    if (!valid) continue;

    tracks.push(
      new THREE.VectorKeyframeTrack(`${boneName}.position`, times, positions),
      new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, quaternions),
      new THREE.VectorKeyframeTrack(`${boneName}.scale`, times, scales),
    );
  }

  if (!tracks.length) return null;
  const clip = new THREE.AnimationClip(clipMeta.key || clipMeta.name || 'clip', -1, tracks);
  clip.resetDuration();
  return clip;
}

function normalizeAgentMaterial(material) {
  if (!material) return material;
  const mat = material.clone();
  if (mat.name === 'TP_Core_Eye_MI') {
    mat.transparent = false;
    mat.alphaTest = 0.05;
    mat.depthWrite = true;
  } else if (/Glass/i.test(mat.name)) {
    mat.transparent = true;
    mat.depthWrite = false;
    mat.opacity = Math.min(mat.opacity ?? 0.3, 0.35);
  } else if (mat.isMeshStandardMaterial) {
    mat.roughness = Math.max(mat.roughness ?? 0.72, 0.58);
    mat.metalness = Math.min(mat.metalness ?? 0.1, 0.35);
  }
  mat.needsUpdate = true;
  return mat;
}

function collectMaterialLibrary(appearanceScene) {
  const byName = new Map();
  appearanceScene.traverse(node => {
    if (!node.isMesh) return;
    const list = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of list) {
      if (mat?.name && !byName.has(mat.name)) {
        byName.set(mat.name, normalizeAgentMaterial(mat));
      }
    }
  });
  return byName;
}

function disposeSceneGeometryOnly(root) {
  const seenGeo = new Set();
  const seenMat = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    if (node.geometry && !seenGeo.has(node.geometry)) {
      seenGeo.add(node.geometry);
      node.geometry.dispose();
    }
    const list = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of list) {
      if (mat && !seenMat.has(mat)) {
        seenMat.add(mat);
        mat.dispose();
      }
    }
  });
}

function applyMaterialLibrary(root, byName) {
  root.traverse(node => {
    if (!node.isMesh) return;
    node.frustumCulled = true;
    // Static map shadow maps do not need dynamic 106-bone skinned shadow passes.
    node.castShadow = false;
    node.receiveShadow = true;
    const mapMat = mat => (mat?.name && byName.get(mat.name)) || normalizeAgentMaterial(mat);
    node.material = Array.isArray(node.material) ? node.material.map(mapMat) : mapMat(node.material);
  });
}

function verifyRigPosture(rigScene, idleClip) {
  if (!idleClip) return false;
  const mixer = new THREE.AnimationMixer(rigScene);
  const action = mixer.clipAction(idleClip).play();
  action.paused = true;
  action.time = 0;
  action.setEffectiveWeight(1);
  mixer.update(0);
  rigScene.updateMatrixWorld(true);

  const head = rigScene.getObjectByName('Head');
  const pelvis = rigScene.getObjectByName('Pelvis');
  if (!head || !pelvis) return false;

  const headPos = head.getWorldPosition(new THREE.Vector3());
  const pelvisPos = pelvis.getWorldPosition(new THREE.Vector3());
  mixer.stopAllAction();
  mixer.uncacheRoot(rigScene);

  return Number.isFinite(headPos.y) && Number.isFinite(pelvisPos.y) &&
    headPos.y >= 1.35 && headPos.y <= 2.1 &&
    pelvisPos.y >= 0.6 && pelvisPos.y <= 1.3;
}

function loadSharedWeaponTemplate(weaponBytes) {
  if (!weaponBytes || typeof weaponBytes !== 'object') return Promise.resolve(null);
  let promise = sharedWeaponCache.get(weaponBytes);
  if (!promise) {
    promise = loadEmbeddedGlb(weaponBytes).then(({ scene: gunScene }) => {
      gunScene.traverse(node => {
        if (!node.isMesh) return;
        node.castShadow = false;
        node.receiveShadow = true;
        node.frustumCulled = true;
      });
      const rootBone = gunScene.getObjectByName('Root');
      if (rootBone) {
        gunScene.updateMatrixWorld(true);
        const offset = rootBone.getWorldPosition(new THREE.Vector3());
        gunScene.position.sub(offset);
      }
      return gunScene;
    }).catch(() => null);
    sharedWeaponCache.set(weaponBytes, promise);
  }
  return promise;
}

function attachThirdPersonWeapon(rigScene, weaponBytes) {
  const socket = rigScene.getObjectByName('R_WeaponMaster');
  if (!socket || !weaponBytes) return Promise.resolve(false);
  return loadSharedWeaponTemplate(weaponBytes).then(template => {
    if (!template) return false;
    const gunScene = template.clone(true);
    const holder = new THREE.Group();
    holder.name = 'ThirdPersonWeaponSocket';
    holder.quaternion.copy(WEAPON_POINT_QUATERNION);
    holder.add(gunScene);
    socket.add(holder);
    return true;
  }).catch(() => false);
}

/**
 * Assemble a textured Valorant 3rd-person agent model with decoded idle/run/crouch clips,
 * falling back cleanly to the baked appearance idle mesh if skinned setup fails verification.
 */
export async function loadDirectorPlayerModel({ code, rigBytes, appearanceBytes, shared }) {
  const { scene: appearanceScene } = await loadEmbeddedGlb(appearanceBytes);
  const materialLib = collectMaterialLibrary(appearanceScene);

  if (rigBytes && shared?.clips?.length && Array.isArray(shared.skeletonBones) && shared.skeletonBones.length) {
    try {
      const { scene: rigScene } = await loadEmbeddedGlb(rigBytes);
      applyMaterialLibrary(rigScene, materialLib);

      const clipsByKey = new Map(shared.clips.map(c => [c.key, c]));
      const idle = decodePlayerClip(clipsByKey.get('idle'), shared.skeletonBones, rigScene);
      const run = decodePlayerClip(clipsByKey.get('run'), shared.skeletonBones, rigScene, LOWER_BODY_BONE);
      const crouch = decodePlayerClip(clipsByKey.get('crouch'), shared.skeletonBones, rigScene);
      const death = decodePlayerClip(clipsByKey.get('death'), shared.skeletonBones, rigScene);

      if (idle && verifyRigPosture(rigScene, idle)) {
        if (death) {
          // The prepared fall carries the head over two metres behind its standing bounds.
          // Each skinned part needs to stay drawable when only the fallen body enters the frame.
          rigScene.traverse(node => {
            if (!node.isSkinnedMesh || !node.geometry.boundingSphere) return;
            node.boundingSphere = node.geometry.boundingSphere.clone();
            node.boundingSphere.radius += 3.5;
          });
        }
        // Free the temporary appearance mesh buffers now that materials are transferred to the skinned rig.
        disposeSceneGeometryOnly(appearanceScene);
        if (shared.weapons?.AK) {
          await attachThirdPersonWeapon(rigScene, shared.weapons.AK);
        }
        const pivot = new THREE.Group();
        pivot.name = `DirectorPlayer_${code}`;
        const inner = new THREE.Group();
        inner.rotation.y = Math.PI / 2;
        inner.scale.setScalar(0.95);
        inner.add(rigScene);
        pivot.add(inner);
        return {
          code,
          scene: pivot,
          skinned: true,
          animations: { idle, run, crouch, death },
        };
      }
    } catch {
      // Fall through cleanly to the baked static appearance mesh below.
    }
  }

  applyMaterialLibrary(appearanceScene, materialLib);
  const pivot = new THREE.Group();
  pivot.name = `DirectorPlayer_${code}_Static`;
  const inner = new THREE.Group();
  inner.rotation.y = Math.PI / 2;
  inner.scale.setScalar(0.9);
  inner.add(appearanceScene);
  pivot.add(inner);
  return {
    code,
    scene: pivot,
    skinned: false,
    animations: {},
  };
}

/**
 * Share a cached team-tinted Fresnel rim material variant per (baseMaterial, team)
 * so multiple bot instances share compiled GPU shaders instead of duplicating them.
 */
export function applyTeamRimTint(root, team) {
  const isGhost = team === 'ghost';
  const rimRgb = team === 'enemy' ? [0.95, 0.24, 0.30] : [0.28, 0.88, 0.76];
  const rimWeight = team === 'enemy' ? 0.28 : 0.18;
  const cacheTag = `mvm-team-rim-${team}`;

  const getTeamMaterial = material => {
    if (!material) return material;
    let byTeam = teamMaterialCache.get(material);
    if (!byTeam) {
      byTeam = new Map();
      teamMaterialCache.set(material, byTeam);
    }
    if (byTeam.has(team)) return byTeam.get(team);

    const next = material.clone();
    if (isGhost) {
      next.transparent = true;
      next.opacity = /Glass/i.test(next.name) ? 0.2 : 0.42;
      next.depthWrite = false;
      next.emissive?.setHex(0x179680);
      next.emissiveIntensity = 0.45;
    } else if (next.isMeshStandardMaterial && !/Glass|Eye/i.test(next.name)) {
      const prevCompile = next.onBeforeCompile;
      const prevKey = next.customProgramCacheKey?.bind(next);
      next.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}:${cacheTag}`;
      next.onBeforeCompile = function (shader, renderer) {
        if (prevCompile) prevCompile.call(this, shader, renderer);
        shader.uniforms.mvmRimColor = { value: new THREE.Vector3(rimRgb[0] * rimWeight, rimRgb[1] * rimWeight, rimRgb[2] * rimWeight) };
        shader.fragmentShader = 'uniform vec3 mvmRimColor;\n' + shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float mvmRim = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.6);
          totalEmissiveRadiance += mvmRimColor * mvmRim;`,
        );
      };
      next.needsUpdate = true;
    }
    byTeam.set(team, next);
    return next;
  };

  root.traverse(node => {
    if (!node.isMesh) return;
    node.castShadow = false;
    if (isGhost) node.receiveShadow = false;
    node.material = Array.isArray(node.material) ? node.material.map(getTeamMaterial) : getTeamMaterial(node.material);
  });
}
