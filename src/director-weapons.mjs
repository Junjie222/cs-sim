import { Color, DoubleSide, FrontSide, Group, MeshLambertMaterial, NoColorSpace, Quaternion, RepeatWrapping, SRGBColorSpace, Texture, Vector3 } from 'three';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';
import { cosmeticClipComponents, mountCosmeticPart, nameCosmeticPart, nativeComponentModel } from './cosmetic-components.mjs';
import { directorAnimationClips, directorArmBone, directorGripName, directorHandsAnchor, directorIdleGripRotation, selectDirectorClipSlices } from './director-clips.mjs';
import { loadLocalWeapon, MAX_LOCAL_WEAPON_GLB_BYTES } from './local-weapon.mjs';
import { OPERATOR_SLOT } from './match.mjs';
import prepared from './prepared-catalog.cjs';
import { decodeBitmap } from './bitmap-workers.mjs';

const operatorScopeMaterials = ['Boltsniper_S0_Scope_MI', 'Boltsniper_S0_Glass_MI'];
const slots = {
  0: { name: 'Vandal', code: 'AK', material: 'AK_S0_MI' },
  1: { name: 'Sheriff', code: 'Revolver', material: 'Revolver_S0_MI' },
  13: { name: 'Phantom', code: 'Carbine', material: 'Carbine_S0_MI' },
  14: { name: 'Classic', code: 'BasePistol', material: 'BasePistol_S0_MI' },
  15: { name: 'Spectre', code: 'MP5', material: 'MP5_S0_MI' },
  [OPERATOR_SLOT]: { name: 'Operator', code: 'Boltsniper', material: 'Boltsniper_S0_MI', optics: operatorScopeMaterials },
  ...Object.fromEntries(prepared.addedFirearms.map(weapon => [weapon.slot, weapon])),
};
export const directorButterflyName = "Yoru's Stylish Butterfly Comb";
const butterfly = {
  slot: 12, name: directorButterflyName, code: 'Melee', material: 'Melee_Anime2_MI',
  variant: prepared.butterflyCombVariant,
  model: 'source-cosmetics/library/c1bb052de24be136139f1bbc84b1e7d6ba3ba7afaaaa2e30edba4db4a74afbd3.glb',
  texture: 'source-cosmetics/library/15b8f99620ddaa4844d917c95fe06cfaadb828894f4a5ca08402fd3caad77723.png',
};
export function preparedKnifeKey(record) {
  if (record?.kind === 'director' && record.filename === butterfly.name) return butterfly.variant;
  if (record?.filename === 'RGX-11z-Pro-Firefly.glb') return 'melee:e5b60d43e432a568ddf0';
  return null;
}
const maxManifestBytes = 16 * 1024 ** 2;
const maxTextureBytes = 16 * 1024 ** 2;
const maxTextureSide = 4096;
const preparedHands = {
  model: 'agents/AggroBot.glb',
  texture: 'agents/AggroBot-FP_AggroBot_S0_MI.png',
  material: 'FP_AggroBot_S0_MI',
};
const handsCache = new WeakMap();

function normalizeHandsEntry(handsModel, handsTexture, handsMaterials) {
  if (!(handsModel instanceof Blob)) return null;
  if (Array.isArray(handsMaterials) && handsMaterials.length > 0) {
    return { model: handsModel, materials: handsMaterials, binding: handsMaterials };
  }
  if (handsTexture instanceof Blob) {
    return { model: handsModel, materials: [{ name: preparedHands.material, texture: handsTexture }], binding: handsTexture };
  }
  return null;
}

function assignDiffuseMap(model, materialMap, { allowPartial = false } = {}) {
  const converted = new Map();
  let matched = 0;
  model.traverse(object => {
    if (!object.isMesh) return;
    function diffuse(material) {
      const binding = materialMap.get(material?.name);
      if (!binding) return material;
      matched++;
      if (!converted.has(material)) {
        const opacity = (material.opacity ?? 1) * (binding.baseColor?.[3] ?? 1);
        const masked = binding.alphaMode === 'mask';
        const translucent = !masked && (binding.alphaMode === 'blend' || opacity < 1);
        const surface = new MeshLambertMaterial({ name: material.name, map: binding.map,
          color: binding.baseColor ? new Color().fromArray(binding.baseColor) : 0xffffff,
          emissive: binding.emissive ? new Color().fromArray(binding.emissive) : 0x000000,
          emissiveMap: binding.mask ?? null,
          side: binding.doubleSided === undefined ? material.side : (binding.doubleSided ? DoubleSide : FrontSide),
          alphaTest: masked ? binding.alphaCutoff : material.alphaTest, transparent: !masked && (material.transparent || translucent),
          opacity, depthWrite: masked || (!translucent && material.depthWrite), toneMapped: false });
        surface.visible = material.visible && opacity > 0;
        if (binding.mask && ['r', 'g', 'b', 'a'].includes(binding.maskChannel)) {
          const channel = binding.maskChannel;
          surface.onBeforeCompile = shader => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
              `totalEmissiveRadiance *= texture2D(emissiveMap, vEmissiveMapUv).${channel};`);
          };
          surface.customProgramCacheKey = () => `emissive-${channel}`;
        }
        converted.set(material, surface);
        material.dispose();
      }
      return converted.get(material);
    }
    object.material = Array.isArray(object.material) ? object.material.map(diffuse) : diffuse(object.material);
  });
  if (!allowPartial && !matched) {
    throw new Error(`The Director GLB does not contain the expected ${[...materialMap.keys()][0]} material.`);
  }
  return matched;
}

function packagePath(value, folder, extension) {
  if (typeof value !== 'string' || !value.startsWith(`${folder}/`) || !value.toLowerCase().endsWith(extension) ||
      /[\\:\u0000-\u001f]/u.test(value) || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`The Director weapon manifest contains an invalid ${folder} relative path.`);
  }
  return value;
}

/** Pick the needed files from a directory selection by its Director manifest. */
export async function resolveDirectorWeaponFiles(files) {
  const records = await readDirectorWeapons(files, false);
  const supplemental = await readDirectorWeapons(files, true).catch(() => []);
  return [...records, ...supplemental];
}

async function readDirectorWeapons(files, supplemental) {
  const paths = new Map();
  const manifests = [];
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (paths.has(path)) throw new Error('The Director folder selection contains duplicate file paths.');
    paths.set(path, file);
    if (path.split('/').at(-1) === 'pov-manifest.json') manifests.push(path);
  }
  const roots = supplemental ? manifests.filter(path => /(?:^|\/)source-pov\/local\/pov-manifest\.json$/.test(path))
    : manifests.filter(path => !manifests.some(other => other !== path && path.startsWith(other.slice(0, -'pov-manifest.json'.length))));
  if (supplemental && roots.length === 0) return [];
  if (roots.length !== 1) throw new Error('Choose a Director source-pov folder containing one root pov-manifest.json.');

  const path = roots[0];
  const manifestFile = paths.get(path);
  if (manifestFile.size > maxManifestBytes) throw new Error('The Director weapon manifest exceeds 16 MiB.');
  let manifest;
  try {
    manifest = JSON.parse((await manifestFile.text()).replace(/^\uFEFF/, ''));
  } catch (cause) {
    throw new Error('The Director weapon manifest is not valid JSON.', { cause });
  }
  if (manifest?.schema !== 'mvm-pov-rigs-1' || !Array.isArray(manifest.weapons)) {
    throw new Error('The Director weapon manifest format is unsupported.');
  }

  const directory = path.slice(0, path.lastIndexOf('/') + 1);
  const animation = manifest.animation_binary?.file === 'pov-animations.bin' ? paths.get(`${directory}pov-animations.bin`) : undefined;
  function selected(descriptor, folder, extension) {
    const relative = packagePath(descriptor?.file, folder, extension);
    const file = paths.get(`${directory}${relative}`);
    if (!file) throw new Error(`The selected Director folder is missing ${relative}.`);
    return file;
  }

  const records = [];
  for (const [key, { code, material, supplemental: usesSupplement, optics, suppressed }] of Object.entries(slots)) {
    if (Boolean(usesSupplement) !== supplemental) continue;
    const slot = Number(key);
    const weapon = manifest.weapons.find(entry => entry?.code === code);
    if (!weapon) continue;
    if (slot >= 13 && !paths.has(`${directory}${weapon.rig?.file}`)) continue;
    try {
      const model = selected(weapon.rig, 'weapons', '.glb');
      const texture = selected(Array.isArray(weapon.materials) && weapon.materials.find(item => item?.name === material)?.base_color, 'weapons', '.png');
      const record = { slot, filename: model.name, model, kind: 'director', texture };
      const directorClips = await selectDirectorClipSlices(manifest, animation, code);
      if (directorClips) record.directorClips = directorClips;
      const magazine = Array.isArray(weapon.attachments) && weapon.attachments.find(item => item?.socket === 'Magazine_Main');
      if (magazine?.rig) {
        record.magazine = selected(magazine.rig, 'attachments', '.glb');
        const color = Array.isArray(magazine.materials) && magazine.materials.find(item => item?.name === material)?.base_color;
        if (color) record.magazineTexture = selected(color, 'attachments', '.png');
        if (weapon.attachments.some(item => item.socket === 'Magazine_Extra' && item.rig?.file === magazine.rig.file)) {
          record.reloadMagazine = true;
        }
      }
      if (optics) {
        const scope = weapon.attachments?.find(item => item.socket === 'Reflex' && item.root_bone === 'ScopeRoot');
        if (scope?.rig) {
          record.scopeModel = selected(scope.rig, 'attachments', '.glb');
          [record.scopeMetal, record.scopeGlass] = optics.map(name =>
            selected(scope.materials?.find(item => item.name === name)?.base_color, 'attachments', '.png'));
        }
      }
      if (suppressed) {
        const silencer = weapon.attachments?.find(item => item.socket === 'MuzzlePoint');
        if (silencer?.rig) {
          record.silencerModel = selected(silencer.rig, 'attachments', '.glb');
          record.silencerTexture = selected(silencer.materials?.find(item => item.name === 'Silencer_S0_3P_MI')?.base_color, 'attachments', '.png');
        }
      }
      records.push(record);
    } catch (error) {
      if (slot <= 1) throw error;
    }
  }
  if (directory === 'source-pov/' || directory.endsWith('/source-pov/')) {
    const parent = directory.slice(0, -'source-pov/'.length);
    const model = paths.get(`${parent}${butterfly.model}`);
    const texture = paths.get(`${parent}${butterfly.texture}`);
    if (model && texture) {
      const route = manifest.native_clip_routes?.find(entry => entry?.variant_key === butterfly.variant && entry.weapon_code === butterfly.code);
      const directorClips = route?.states && await selectDirectorClipSlices(manifest, animation, butterfly.code, route.states);
      const record = { slot: butterfly.slot, filename: butterfly.name, model, kind: 'director', texture };
      if (directorClips) record.directorClips = directorClips;
      records.push(record);
    }
  }
  if (!records.length) throw new Error('The selected Director folder has no prepared Vandal or Sheriff.');
  const handsRoot = supplemental ? directory.slice(0, -'local/'.length) : directory;
  const handsModel = paths.get(`${handsRoot}${preparedHands.model}`);
  const handsTexture = paths.get(`${handsRoot}${preparedHands.texture}`);
  if (handsModel && handsTexture) {
    for (const record of records) Object.assign(record, { handsModel, handsTexture });
  }
  return records;
}

async function checkPng(blob) {
  if (!(blob instanceof Blob) || blob.size < 24 || blob.size > maxTextureBytes) {
    throw new Error('Choose a Director PNG texture up to 16 MiB.');
  }
  const header = new DataView(await blob.slice(0, 24).arrayBuffer());
  if (header.getUint32(0) !== 0x89504E47 || header.getUint32(4) !== 0x0D0A1A0A ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      [header.getUint32(16), header.getUint32(20)].some(side => side < 1 || side > maxTextureSide)) {
    throw new Error('The Director PNG texture must be valid and at most 4096 × 4096 pixels.');
  }
}

async function diffuseTexture(blob, colorSpace = SRGBColorSpace) {
  try {
    const bitmap = await decodeBitmap(new Blob([blob], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const texture = new Texture(bitmap);
    texture.colorSpace = colorSpace;
    texture.flipY = false;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.needsUpdate = true;
    return texture;
  } catch (cause) {
    throw new Error('The Director PNG texture could not be decoded.', { cause });
  }
}

async function sameImageBytes(first, second) {
  if (first === second) return true;
  if (first.size !== second.size) return false;
  const [a, b] = await Promise.all([first.bytes(), second.bytes()]);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function assignDiffuse(model, materialName, texture) {
  const converted = new Map();
  model.traverse(object => {
    if (!object.isMesh) return;
    function diffuse(material) {
      if (material?.name !== materialName) return material;
      if (!converted.has(material)) {
        // The prepared Director binding is diffuse sRGB, displayed by its viewmodel viewport.
        converted.set(material, new MeshLambertMaterial({ name: material.name, map: texture,
          side: material.side, alphaTest: material.alphaTest, transparent: material.transparent,
          opacity: material.opacity, depthWrite: material.depthWrite, toneMapped: false }));
        material.dispose();
      }
      return converted.get(material);
    }
    object.material = Array.isArray(object.material) ? object.material.map(diffuse) : diffuse(object.material);
  });
  if (!converted.size) throw new Error(`The Director GLB does not contain the expected ${materialName} material.`);
}

async function loadModel(blob) {
  if (!(blob instanceof Blob) || blob.size > MAX_LOCAL_WEAPON_GLB_BYTES) {
    throw new Error('Choose a Director weapon GLB up to 64 MiB.');
  }
  return loadLocalWeapon(await blob.arrayBuffer());
}

async function loadHandsTemplate(handsEntry) {
  const { model, materials } = handsEntry;
  for (const row of materials) await checkPng(row.texture);
  const { scene } = await loadModel(model);
  const textureMap = new Map();
  const created = [];
  try {
    for (const row of materials) {
      const tex = await diffuseTexture(row.texture);
      created.push(tex);
      textureMap.set(row.name, { map: tex });
    }
    assignDiffuseMap(scene, textureMap, { allowPartial: true });
    return scene;
  } catch (error) {
    for (const tex of created) {
      tex.image.close();
      tex.dispose();
    }
    throw error;
  }
}

async function prepareFirstPerson(weapon, clips, handsModel, handsTexture, handsMaterials, melee = {}) {
  const handsEntry = normalizeHandsEntry(handsModel, handsTexture, handsMaterials);
  if (!handsEntry || !clips?.some(clip => clip.state === 'idle' && clip.target === 'arms')) return null;
  const cacheKey = handsEntry.model;
  const cached = handsCache.get(cacheKey);
  const template = cached?.binding === handsEntry.binding ? cached.template : loadHandsTemplate(handsEntry);
  handsCache.set(cacheKey, { binding: handsEntry.binding, template });

  const arms = cloneRig(await template);
  const hand = arms.getObjectByName('R_WeaponPoint');
  if (!hand?.isBone || !arms.getObjectByName('Camera')?.isBone) return null;
  arms.traverse(node => { if (node.isBone) node.name = directorArmBone(node.name); });

  const gun = cloneRig(weapon);
  gun.updateMatrixWorld(true);
  const root = gun.getObjectByName('Root');
  if (!root?.isBone) return null;
  const attachment = new Group();
  attachment.name = 'DirectorHeldWeapon';
  attachment.matrixAutoUpdate = false;
  const bindBasis = melee.primaryMount?.socket ? gun.getObjectByName('Skeleton') ?? root : root;
  attachment.matrix.copy(bindBasis.matrixWorld).invert();
  attachment.matrixWorldNeedsUpdate = true;
  attachment.add(gun);
  if (!melee.primaryMount?.socket || !mountCosmeticPart(arms, melee.primaryMount, attachment, directorArmBone)) hand.add(attachment);

  const armModels = [];
  for (const part of melee.armParts ?? []) {
    const model = cloneRig(part.model);
    if (mountCosmeticPart(arms, part, model, directorArmBone)) armModels.push(model);
  }

  const scene = new Group();
  scene.name = directorHandsAnchor;
  scene.matrixAutoUpdate = false;
  scene.add(arms);
  const animations = await directorAnimationClips(clips, gun, arms, cosmeticClipComponents(gun, melee.primaryComponent, armModels));
  return animations.some(clip => clip.name === 'idle') ? { scene, animations } : null;
}

export async function loadDirectorCosmeticWeapon({
  slot, name, weaponCode, model, materials, attachments = [], primaryComponent, primaryMount, thirdPerson,
  directorClips, handsModel, handsTexture, handsMaterials,
}) {
  const isMelee = weaponCode === 'Melee' || slot === butterfly.slot;
  const weapon = await loadModel(model);
  const root = weapon.scene.getObjectByName('Root');
  const grip = root?.getWorldPosition(new Vector3()) ?? new Vector3();

  const textures = [];
  const sharedMaps = new Map();
  const sharedMasks = new Map();
  async function textureFor(blob, cache, colorSpace) {
    if (!blob) return null;
    if (!cache.has(blob)) {
      await checkPng(blob);
      const texture = await diffuseTexture(blob, colorSpace);
      cache.set(blob, texture);
      textures.push(texture);
    }
    return cache.get(blob);
  }
  async function bindingsFor(rows) {
    const bindings = new Map();
    for (const { name, texture, baseColor, emissive, emissiveMask, maskChannel, doubleSided, alphaMode, alphaCutoff } of rows ?? []) {
      const map = await textureFor(texture, sharedMaps, SRGBColorSpace);
      const mask = await textureFor(emissiveMask, sharedMasks, NoColorSpace);
      if (map || baseColor || emissive) bindings.set(name, { map, baseColor, emissive, mask, maskChannel, doubleSided, alphaMode, alphaCutoff });
    }
    return bindings;
  }
  const armParts = [], extraModels = [];
  let thirdView;
  async function addMeleeParts(scene, parts, armModels) {
    for (const { model, materials, ...part } of parts) {
      const loaded = await loadModel(model);
      extraModels.push(loaded.scene);
      const map = await bindingsFor(materials);
      if (map.size) assignDiffuseMap(loaded.scene, map, { allowPartial: false });
      const componentModel = part.component ? nativeComponentModel(loaded.scene) : loaded.scene;
      nameCosmeticPart(componentModel, part.component);
      if (part.attachTo === 'arms' || part.socket === 'L_WeaponPointSocket') armModels.push({ ...part, model: componentModel });
      else mountCosmeticPart(scene, part, componentModel);
    }
  }
  try {
    const mainMap = await bindingsFor(materials);
    if (mainMap.size) assignDiffuseMap(weapon.scene, mainMap, { allowPartial: !isMelee });

    if (isMelee) {
      await addMeleeParts(weapon.scene, attachments, armParts);
      if (thirdPerson) {
        const third = await loadModel(thirdPerson.model);
        extraModels.push(third.scene);
        const map = await bindingsFor(thirdPerson.materials);
        if (map.size) assignDiffuseMap(third.scene, map, { allowPartial: false });
        const armModels = [];
        await addMeleeParts(third.scene, thirdPerson.attachments ?? [], armModels);
        let socketModel;
        if (thirdPerson.primaryMount?.socket) socketModel = nativeComponentModel(third.scene);
        else {
          socketModel = new Group();
          const thirdRoot = third.scene.getObjectByName('Root');
          if (thirdRoot) socketModel.position.copy(thirdRoot.getWorldPosition(new Vector3())).negate();
          socketModel.add(third.scene);
        }
        thirdView = { socketModel, armParts: armModels, primaryMount: thirdPerson.primaryMount };
      }
    }
    let mainMagScene = null;
    let hasReloadMag = false;
    for (const att of isMelee ? [] : attachments) {
      if (att.socket === 'Magazine_Extra') {
        hasReloadMag = true;
        continue;
      }
      const targetSocketName = att.socket === 'MuzzlePoint' ? 'Muzzle' : att.socket;
      const socket = weapon.scene.getObjectByName(targetSocketName) ?? weapon.scene.getObjectByName(att.socket);
      if (!socket) continue;
      const loaded = await loadModel(att.model).catch(() => null);
      if (!loaded) continue;
      const map = await bindingsFor(att.materials);
      if (map.size) assignDiffuseMap(loaded.scene, map, { allowPartial: true });
      else if (mainMap.size) assignDiffuseMap(loaded.scene, mainMap, { allowPartial: true });

      if (att.socket === 'Reflex' && att.rootBone) {
        loaded.scene.updateMatrixWorld(true);
        const opticRoot = loaded.scene.getObjectByName(att.rootBone);
        if (opticRoot) {
          const mount = new Group();
          mount.matrixAutoUpdate = false;
          mount.matrix.copy(opticRoot.matrixWorld).invert();
          mount.add(loaded.scene);
          socket.add(mount);
          continue;
        }
      }
      socket.add(loaded.scene);
      if (att.socket === 'Magazine_Main') mainMagScene = loaded.scene;
    }

    if (mainMagScene && hasReloadMag) {
      const extraSocket = weapon.scene.getObjectByName('Magazine_Extra');
      if (extraSocket) {
        const extra = cloneRig(mainMagScene);
        extra.name = 'DirectorReloadMagazine';
        extra.visible = false;
        extraSocket.add(extra);
      }
    }
  } catch (error) {
    disposeWeaponResources([weapon.scene, ...extraModels], null, textures);
    throw error;
  }

  const gripOffset = new Group();
  gripOffset.position.copy(grip).negate();
  gripOffset.add(weapon.scene);
  const direction = new Group();
  direction.rotation.y = Math.PI / 2;
  if (isMelee) {
    const heldRotation = await directorIdleGripRotation(directorClips, root?.getWorldQuaternion(new Quaternion()) ?? new Quaternion()).catch(() => null);
    if (heldRotation) direction.quaternion.copy(heldRotation);
    else direction.rotation.set(-Math.PI / 2, 0, 0);
  }
  direction.add(gripOffset);
  const gripMotion = new Group();
  gripMotion.name = directorGripName;
  gripMotion.add(direction);
  const alignedWeapon = new Group();
  alignedWeapon.name = `DirectorCosmetic_${weaponCode}`;
  alignedWeapon.add(gripMotion);
  const playback = await directorAnimationClips(directorClips, alignedWeapon, null, cosmeticClipComponents(weapon.scene, primaryComponent)).catch(() => []);
  const firstPerson = await prepareFirstPerson(weapon.scene, directorClips, handsModel, handsTexture, handsMaterials, { armParts, primaryComponent, primaryMount }).catch(() => null);
  let actorSocketModel = thirdView?.socketModel ?? gripOffset;
  if (!thirdView && primaryMount?.socket) actorSocketModel = nativeComponentModel(cloneRig(weapon.scene));
  return {
    scene: alignedWeapon,
    socketModel: actorSocketModel,
    actorParts: thirdView?.armParts ?? armParts,
    actorPrimaryMount: thirdView ? thirdView.primaryMount : primaryMount,
    animations: [...playback, ...weapon.animations],
    displayName: name,
    dispose: () => disposeWeaponResources([alignedWeapon, actorSocketModel, ...extraModels], firstPerson, textures),
    ...(firstPerson && { firstPerson }),
  };
}

function disposeWeaponResources(weaponScenes, firstPerson, textures) {
  // Cloned weapon meshes share buffers. The agent's template owns its arm
  // geometry and textures and may still be used by another equipped weapon.
  const geometries = new Set(), materials = new Set(), maps = new Set(textures), skeletons = new Set();
  for (const scene of weaponScenes) {
    scene?.traverse(node => {
      if (node.geometry) geometries.add(node.geometry);
      if (node.material) for (const material of [node.material].flat()) materials.add(material);
      if (node.isSkinnedMesh) skeletons.add(node.skeleton);
    });
  }
  firstPerson?.scene.traverse(node => { if (node.isSkinnedMesh) skeletons.add(node.skeleton); });
  for (const skeleton of skeletons) skeleton.dispose();
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) maps.add(value);
    material.dispose();
  }
  for (const texture of maps) {
    texture.dispose();
    texture.image?.close?.();
  }
}

export async function loadDirectorWeapon({ slot, model, texture, magazine, magazineTexture, reloadMagazine,
  scopeModel, scopeMetal, scopeGlass, silencerModel, silencerTexture, directorClips, handsModel, handsTexture, handsMaterials }) {
  const definition = slot === butterfly.slot ? butterfly : Number.isInteger(slot) && slots[slot];
  if (!definition) throw new Error('Choose a supported Director weapon slot.');
  const { material, name } = definition;
  await checkPng(texture);
  if (magazineTexture) await checkPng(magazineTexture);

  const weapon = await loadModel(model);
  const root = weapon.scene.getObjectByName('Root');
  const grip = root?.getWorldPosition(new Vector3()) ?? new Vector3();
  const mountedMagazine = magazine ? await loadModel(magazine) : null;
  const magazineSocket = weapon.scene.getObjectByName('Magazine_Main');
  if (mountedMagazine && !magazineSocket) throw new Error(`${name} has no Director magazine socket.`);

  const gripOffset = new Group();
  gripOffset.position.copy(grip).negate();
  gripOffset.add(weapon.scene);
  const direction = new Group();
  // Director's +X forward becomes the sandbox's -Z while preserving +Y up.
  direction.rotation.y = Math.PI / 2;
  if (slot === butterfly.slot) {
    const heldRotation = await directorIdleGripRotation(directorClips, root?.getWorldQuaternion(new Quaternion()) ?? new Quaternion());
    if (heldRotation) direction.quaternion.copy(heldRotation);
    else direction.rotation.set(-Math.PI / 2, 0, 0);
  }
  direction.add(gripOffset);
  const gripMotion = new Group();
  gripMotion.name = directorGripName;
  gripMotion.add(direction);
  const alignedWeapon = new Group();
  alignedWeapon.name = slot === butterfly.slot ? 'DirectorYoruButterfly' : `Director${name}`;
  alignedWeapon.add(gripMotion);
  const playback = await directorAnimationClips(directorClips, alignedWeapon);

  const textures = [];
  try {
    textures.push(await diffuseTexture(texture));
    assignDiffuse(weapon.scene, material, textures[0]);
    if (mountedMagazine) {
      if (magazineTexture && !await sameImageBytes(texture, magazineTexture)) {
        textures.push(await diffuseTexture(magazineTexture));
      }
      assignDiffuse(mountedMagazine.scene, material, textures.at(-1));
      magazineSocket.add(mountedMagazine.scene);
      const extraSocket = reloadMagazine && weapon.scene.getObjectByName('Magazine_Extra');
      if (extraSocket) {
        const extra = cloneRig(mountedMagazine.scene);
        extra.name = 'DirectorReloadMagazine';
        extra.visible = false;
        extraSocket.add(extra);
      }
    }
    if (definition.optics && scopeModel) {
      const socket = weapon.scene.getObjectByName('Reflex');
      const { scene: optic } = await loadModel(scopeModel);
      optic.updateMatrixWorld(true);
      const opticRoot = optic.getObjectByName('ScopeRoot');
      if (!socket || !opticRoot) throw new Error('The scope is missing its prepared mount.');
      for (const [index, color] of [scopeMetal, scopeGlass].entries()) {
        await checkPng(color);
        textures.push(await diffuseTexture(color));
        assignDiffuse(optic, definition.optics[index], textures.at(-1));
      }
      const mount = new Group();
      mount.name = 'DirectorOperatorOptic';
      mount.matrixAutoUpdate = false;
      mount.matrix.copy(opticRoot.matrixWorld).invert();
      mount.add(optic);
      socket.add(mount);
    }
    if (silencerModel) {
      const muzzle = weapon.scene.getObjectByName('Muzzle');
      if (!muzzle) throw new Error('The Ghost is missing its prepared muzzle socket.');
      const { scene: silencer } = await loadModel(silencerModel);
      await checkPng(silencerTexture);
      textures.push(await diffuseTexture(silencerTexture));
      assignDiffuse(silencer, 'Silencer_S0_3P_MI', textures.at(-1));
      silencer.name = 'DirectorSuppressor';
      muzzle.add(silencer);
    }
  } catch (error) {
    for (const materialTexture of textures) {
      materialTexture.image.close();
      materialTexture.dispose();
    }
    throw error;
  }

  const firstPerson = await prepareFirstPerson(weapon.scene, directorClips, handsModel, handsTexture, handsMaterials).catch(() => null);
  return { scene: alignedWeapon, socketModel: gripOffset, animations: [...playback, ...weapon.animations], ...(firstPerson && { firstPerson }),
    dispose: () => disposeWeaponResources([alignedWeapon], firstPerson, textures) };
}
