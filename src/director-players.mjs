import * as THREE from 'three';
import { loadEmbeddedGlb } from './local-scene.mjs';

const SAMPLE_FLOATS = 10;
const SAMPLE_BYTES = SAMPLE_FLOATS * 4;
const LOWER_BODY_BONE = /^(?:Pelvis|[LR]_(?:Hip|Knee|Foot|Toe|IK_Foot)|IK_Root)/i;
const UPPER_BODY_BONE = /^(?:Spine|Neck|Head|[LR]_(?:Clavicle|Shoulder|UpperArm|Elbow|LowerArm|ForeArm|Hand|Weapon|Thumb|Index|Middle|Ring|Pinky))/i;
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
    if (boneFilter && (typeof boneFilter === 'function' ? !boneFilter(boneName) : !boneFilter.test(boneName))) continue;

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
  return clip.optimize();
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
  for (const [bone, name] of [['R_WeaponPoint', 'ThirdPersonKnifeSocket'], ['L_WeaponPoint', 'ThirdPersonOffhandSocket']]) {
    const hand = rigScene.getObjectByName(bone);
    if (!hand) continue;
    const mount = new THREE.Group();
    mount.name = name;
    mount.quaternion.copy(WEAPON_POINT_QUATERNION);
    hand.add(mount);
  }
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
      const idleBaseClip = clipsByKey.get('idle');
      const idleUpperClip = clipsByKey.get('idleUpper');
      let idle;
      if (idleBaseClip && idleUpperClip) {
        const lowerIdle = decodePlayerClip(idleBaseClip, shared.skeletonBones, rigScene, name => !UPPER_BODY_BONE.test(name));
        const upperIdle = decodePlayerClip(idleUpperClip, shared.skeletonBones, rigScene, UPPER_BODY_BONE);
        if (lowerIdle && upperIdle) {
          idle = new THREE.AnimationClip('idle', -1, [...lowerIdle.tracks, ...upperIdle.tracks]);
          idle.resetDuration();
        } else {
          idle = decodePlayerClip(idleBaseClip, shared.skeletonBones, rigScene);
        }
      } else {
        idle = decodePlayerClip(idleBaseClip, shared.skeletonBones, rigScene);
      }
      const run = decodePlayerClip(clipsByKey.get('run'), shared.skeletonBones, rigScene, LOWER_BODY_BONE);
      const crouch = decodePlayerClip(clipsByKey.get('crouch'), shared.skeletonBones, rigScene);
      const death = decodePlayerClip(clipsByKey.get('death'), shared.skeletonBones, rigScene);
      const deathHead = decodePlayerClip(clipsByKey.get('deathHead'), shared.skeletonBones, rigScene);
      const deathHeadAlt = decodePlayerClip(clipsByKey.get('deathHeadAlt'), shared.skeletonBones, rigScene);
      const deathLeg = decodePlayerClip(clipsByKey.get('deathLeg'), shared.skeletonBones, rigScene);

      if (idle && verifyRigPosture(rigScene, idle)) {
        if (death || deathHead || deathHeadAlt || deathLeg) {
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
        await attachThirdPersonWeapon(rigScene, shared.weapons?.AK);
        const pivot = new THREE.Group();
        pivot.name = `DirectorPlayer_${code}`;
        const inner = new THREE.Group();
        inner.rotation.y = Math.PI / 2;
        // Keep the model at its own height so headshots line up on export.
        inner.scale.setScalar(1.0);
        inner.add(rigScene);
        pivot.add(inner);
        const meleeClips = new Map([...clipsByKey].filter(([key]) => key.startsWith('knife')));
        const skeletonBones = shared.skeletonBones;
        let meleeStance;
        function knifeAnimations() {
          if (meleeStance !== undefined) return meleeStance;
          const upper = name => UPPER_BODY_BONE.test(name) || name.startsWith('MasterWeapon');
          const compose = (key, lower) => {
            const clip = decodePlayerClip(meleeClips.get(key), skeletonBones, rigScene, upper);
            if (!clip) return null;
            const base = (lower ?? idle).tracks.filter(track => !upper(track.name.split('.')[0]));
            return new THREE.AnimationClip(key, clip.duration, [...base, ...clip.tracks]);
          };
          const standing = compose('knifeIdle', idle);
          meleeStance = standing ? { idle: standing, run: run && compose('knifeRun', run), crouch: crouch && compose('knifeCrouch', crouch),
            equip: compose('knifeEquip', idle) } : null;
          return meleeStance;
        }
        return {
          code,
          scene: pivot,
          skinned: true,
          knifeAnimations,
          animations: { idle, run, crouch, death, deathHead, deathHeadAlt, deathLeg },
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

const outlineMaterialCache = new Map();
const xrayFillMaterialCache = new Map();
const xrayOutlineMaterialCache = new Map();

function getBotOutlineMaterial(team) {
  if (outlineMaterialCache.has(team)) return outlineMaterialCache.get(team);
  const isEnemy = team === 'enemy';
  const color = isEnemy ? 0xff2b40 : 0x2de8ca;
  const width = isEnemy ? 0.022 : 0.015;
  const mat = new THREE.MeshLambertMaterial({
    color: 0x000000,
    emissive: color,
    emissiveIntensity: isEnemy ? 1.65 : 1.0,
    side: THREE.BackSide,
    transparent: true,
    opacity: isEnemy ? 0.92 : 0.62,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
    toneMapped: false,
  });
  mat.customProgramCacheKey = () => `mvm-bot-outline-${team}`;
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      transformed += normalize(objectNormal) * ${width.toFixed(4)};`,
    );
  };
  mat.needsUpdate = true;
  outlineMaterialCache.set(team, mat);
  return mat;
}

function getBotXrayFillMaterial(team) {
  if (xrayFillMaterialCache.has(team)) return xrayFillMaterialCache.get(team);
  const isEnemy = team === 'enemy';
  const mat = new THREE.MeshLambertMaterial({
    color: 0x000000,
    emissive: isEnemy ? 0xff243c : 0x2de8ca,
    emissiveIntensity: isEnemy ? 1.35 : 0.85,
    side: THREE.FrontSide,
    transparent: true,
    opacity: isEnemy ? 0.40 : 0.22,
    depthTest: true,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.ReplaceStencilOp,
    toneMapped: false,
  });
  mat.needsUpdate = true;
  xrayFillMaterialCache.set(team, mat);
  return mat;
}

function getBotXrayOutlineMaterial(team) {
  if (xrayOutlineMaterialCache.has(team)) return xrayOutlineMaterialCache.get(team);
  const isEnemy = team === 'enemy';
  const width = isEnemy ? 0.026 : 0.018;
  const mat = new THREE.MeshLambertMaterial({
    color: 0x000000,
    emissive: isEnemy ? 0xff4054 : 0x42f5d8,
    emissiveIntensity: isEnemy ? 1.85 : 1.15,
    side: THREE.BackSide,
    transparent: true,
    opacity: isEnemy ? 0.90 : 0.58,
    depthTest: true,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp,
    toneMapped: false,
  });
  mat.customProgramCacheKey = () => `mvm-bot-xray-outline-${team}`;
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      transformed += normalize(objectNormal) * ${width.toFixed(4)};`,
    );
  };
  mat.needsUpdate = true;
  xrayOutlineMaterialCache.set(team, mat);
  return mat;
}

function insideWeaponSocket(node) {
  for (let cur = node; cur; cur = cur.parent) {
    if (cur.name === 'ThirdPersonWeaponSocket') return true;
  }
  return false;
}

/**
 * Share a cached team-tinted Fresnel rim material variant per (baseMaterial, team)
 * and attach a Valorant-style back-face glow silhouette shell (Source-only; never exported).
 */
export function applyTeamRimTint(root, team, { outline = false } = {}) {
  const isGhost = team === 'ghost';
  const isEnemy = team === 'enemy';
  const rimRgb = isEnemy ? [1.0, 0.20, 0.27] : [0.24, 0.92, 0.80];
  const rimWeight = isEnemy ? 1.55 : 0.78;
  const rimPower = isEnemy ? 1.85 : 2.15;
  const baseLift = isEnemy ? 0.14 : 0.05;

  const getTeamMaterial = (material, variant) => {
    if (!material) return material;
    let byTeam = teamMaterialCache.get(material);
    if (!byTeam) {
      byTeam = new Map();
      teamMaterialCache.set(material, byTeam);
    }
    if (byTeam.has(variant)) return byTeam.get(variant);

    const next = material.clone();
    if (variant === 'ghost') {
      next.transparent = true;
      next.opacity = /Glass/i.test(next.name) ? 0.2 : 0.42;
      next.depthWrite = false;
      next.emissive?.setHex(0x179680);
      next.emissiveIntensity = 0.45;
    } else if (variant !== 'dead') {
      // Mark visible bot pixels in stencil (= 1) so through-wall X-ray shells only draw where occluded behind walls.
      next.stencilWrite = true;
      next.stencilRef = 1;
      next.stencilFunc = THREE.AlwaysStencilFunc;
      next.stencilFail = THREE.KeepStencilOp;
      next.stencilZFail = THREE.KeepStencilOp;
      next.stencilZPass = THREE.ReplaceStencilOp;
      if (next.isMeshStandardMaterial && !/Glass|Eye/i.test(next.name)) {
        const prevCompile = next.onBeforeCompile;
        const prevKey = next.customProgramCacheKey?.bind(next);
        const cacheTag = `mvm-team-rim-${variant}-v2`;
        next.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}:${cacheTag}`;
        next.onBeforeCompile = function (shader, renderer) {
          if (prevCompile) prevCompile.call(this, shader, renderer);
          shader.uniforms.mvmRimColor = { value: new THREE.Vector3(rimRgb[0] * rimWeight, rimRgb[1] * rimWeight, rimRgb[2] * rimWeight) };
          shader.uniforms.mvmBaseLift = { value: new THREE.Vector3(rimRgb[0] * baseLift, rimRgb[1] * baseLift, rimRgb[2] * baseLift) };
          shader.fragmentShader = 'uniform vec3 mvmRimColor;\nuniform vec3 mvmBaseLift;\n' + shader.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
          float mvmNdotV = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
          float mvmRim = pow(1.0 - mvmNdotV, ${rimPower.toFixed(2)});
          totalEmissiveRadiance += mvmBaseLift + mvmRimColor * mvmRim;`,
          );
        };
        next.needsUpdate = true;
      }
    }
    byTeam.set(variant, next);
    return next;
  };

  const outlineTargets = [];
  const outlines = [];
  const glowingMeshes = [];

  root.traverse(node => {
    if (!node.isMesh || node.userData.mvmBotOutline) return;
    node.castShadow = false;
    if (isGhost) node.receiveShadow = false;
    const baseMaterial = node.material;
    const activeMat = Array.isArray(baseMaterial)
      ? baseMaterial.map(mat => getTeamMaterial(mat, team))
      : getTeamMaterial(baseMaterial, team);
    const deadMat = isGhost ? activeMat : (Array.isArray(baseMaterial)
      ? baseMaterial.map(mat => getTeamMaterial(mat, 'dead'))
      : getTeamMaterial(baseMaterial, 'dead'));
    node.material = activeMat;
    if (!isGhost) {
      node.userData.mvmAliveMaterial = activeMat;
      node.userData.mvmDeadMaterial = deadMat;
      glowingMeshes.push(node);
    }
    if (outline && !isGhost && !insideWeaponSocket(node)) {
      const matList = Array.isArray(baseMaterial) ? baseMaterial : [baseMaterial];
      if (!matList.every(m => /Glass|Eye/i.test(m?.name ?? ''))) {
        outlineTargets.push(node);
      }
    }
  });

  if (outlineTargets.length) {
    const outlineMat = getBotOutlineMaterial(team);
    const xrayFillMat = getBotXrayFillMaterial(team);
    const xrayOutlineMat = getBotXrayOutlineMaterial(team);
    const addShell = (sourceMesh, mat, suffix, renderOrder) => {
      let shell;
      if (sourceMesh.isSkinnedMesh && sourceMesh.skeleton) {
        shell = new THREE.SkinnedMesh(sourceMesh.geometry, mat);
        shell.bind(sourceMesh.skeleton, sourceMesh.bindMatrix);
        if (sourceMesh.boundingSphere) shell.boundingSphere = sourceMesh.boundingSphere.clone();
      } else {
        shell = new THREE.Mesh(sourceMesh.geometry, mat);
      }
      shell.name = `${sourceMesh.name || 'Bot'}_${suffix}`;
      shell.position.copy(sourceMesh.position);
      shell.quaternion.copy(sourceMesh.quaternion);
      shell.scale.copy(sourceMesh.scale);
      shell.castShadow = false;
      shell.receiveShadow = false;
      shell.frustumCulled = sourceMesh.frustumCulled;
      shell.renderOrder = renderOrder;
      shell.userData.mvmBotOutline = true;
      sourceMesh.parent?.add(shell);
      outlines.push(shell);
    };
    for (const sourceMesh of outlineTargets) {
      addShell(sourceMesh, outlineMat, 'GlowOutline', 1);
      addShell(sourceMesh, xrayFillMat, 'XrayFill', 20);
      addShell(sourceMesh, xrayOutlineMat, 'XrayOutline', 21);
    }
  }

  root.userData.mvmGlowOutlines = outlines;
  root.userData.mvmGlowMeshes = glowingMeshes;
  root.userData.mvmGlowActive = true;
}

/**
 * Enable or disable the Source-only bot highlight glow (turns off automatically on death).
 */
export function setBotGlowActive(root, active) {
  if (!root?.userData) return;
  const next = Boolean(active);
  if (root.userData.mvmGlowActive === next) return;
  root.userData.mvmGlowActive = next;
  for (const shell of root.userData.mvmGlowOutlines ?? []) shell.visible = next;
  for (const mesh of root.userData.mvmGlowMeshes ?? []) {
    if (mesh.userData.mvmAliveMaterial && mesh.userData.mvmDeadMaterial) {
      mesh.material = next ? mesh.userData.mvmAliveMaterial : mesh.userData.mvmDeadMaterial;
    }
  }
}
