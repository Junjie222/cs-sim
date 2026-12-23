import { NoColorSpace, RepeatWrapping, Skeleton, SkinnedMesh, SRGBColorSpace, TextureLoader } from 'three';
import { gpuBytes } from './asset-textures.mjs';
import { GLOVE_SKIN_BY_ID, gloveTargetLayer } from './glove-skins.mjs';

export const GLOVE_STYLES = Object.freeze([
  Object.freeze({ id: 'bare', name: 'Bare hands' }),
  Object.freeze({ id: 'default', name: 'Default gloves' }),
  // The map pack's optional first-person hardknuckle layer
  // (source-teams/ct-hands.glb, pinned by source-teams/ct-hands.json).
  // Bind the real layer when the map provides it; never invent a tint.
  Object.freeze({ id: 'hardknuckle', name: 'Hardknuckle + full sleeves' }),
]);
const STYLE_BY_ID = new Map(GLOVE_STYLES.map(style => [style.id, style]));
const SKIN_IDS = new Set(GLOVE_SKIN_BY_ID.keys());
const patched = new WeakMap();

/** A glove style id or a known glove-skin id, otherwise `bare`. */
export function gloveStyleId(value) {
  return STYLE_BY_ID.has(value) || SKIN_IDS.has(value) ? value : 'bare';
}

/** The inventory entry for a glove-skin id, or null for a style/unknown value. */
export function gloveSkinFor(value) {
  return GLOVE_SKIN_BY_ID.get(value) ?? null;
}

/** The decoded colour PNG a paint skin can bind at runtime, or null when it has none. */
export function gloveSkinColorUrl(value) {
  return colorUrlForSkin(GLOVE_SKIN_BY_ID.get(value));
}

/** The decoded normal PNG a paint skin can bind at runtime, or null when it has none. */
export function gloveSkinNormalUrl(value) {
  return normalUrlForSkin(GLOVE_SKIN_BY_ID.get(value));
}

// First-person glove layers a pack may install as source-teams/glove-<layer>.glb.
export const PAINT_LAYER_IDS = new Set(['slick', 'specialist', 'handwrap', 'motorcycle', 'bloodhound', 'brokenfang', 'sporty']);

function layerRig(map, layer) {
  if (typeof layer !== 'string' || !PAINT_LAYER_IDS.has(layer) && layer !== 'hardknuckle') return null;
  const layers = map?.gloveLayers;
  if (!layers) return null;
  const value = typeof layers.get === 'function' ? layers.get(layer)
    : Object.prototype.hasOwnProperty.call(layers, layer) ? layers[layer] : null;
  const rig = value?.rig ?? value;
  return rig?.scene ? rig : null;
}

function ctHandsRig(map) {
  return map?.ctHands?.scene ? map.ctHands : null;
}

// Installed rigs for a style in bind-preference order: the authored paint layer,
// then the shared sporty layer (unless it is already the target), then ct-hands.
function rigFallbacks(map, style, team) {
  if (style === 'bare' || style === 'fingerless') return [];
  if (style === 'hardknuckle') return [ctHandsRig(map), layerRig(map, 'hardknuckle')].filter(Boolean);
  if (style === 'default') {
    return team === 'ct' ? [ctHandsRig(map), layerRig(map, 'hardknuckle')].filter(Boolean) : [];
  }
  const skin = GLOVE_SKIN_BY_ID.get(style);
  if (!skin) return [];
  if (skin.kind === 'default') {
    return skin.glove === 'hardknuckle' ? [ctHandsRig(map), layerRig(map, 'hardknuckle')].filter(Boolean) : [];
  }
  const target = gloveTargetLayer(skin);
  const candidates = [layerRig(map, target)];
  if (target !== 'sporty') candidates.push(layerRig(map, 'sporty'));
  candidates.push(ctHandsRig(map));
  return candidates.filter(Boolean);
}

/**
 * The installed first-person rig to bind for a glove style or skin id, or null when
 * the map pack has no matching layer (the caller keeps the authored hands).
 * A paint kit prefers its authored layer, then the shared sporty layer, then the
 * installed ct-hands layer. `map` carries optional `ctHands` and `gloveLayers`
 * (Map or object from layer id to the loaded rig `{ scene, ... }`).
 */
export function gloveRigFor(map, styleId, team = 't') {
  return rigFallbacks(map, gloveStyleId(styleId), team)[0] ?? null;
}

export function sleeveForStyle(map, style, team) {
  const models = map.teamModels;
  const own = models?.get?.(team === 'ct' ? 'ct' : 't')?.sleeves ?? null;
  if (team !== 'ct' && style === 'hardknuckle') {
    const full = models?.get?.('ct')?.sleeves;
    if (full?.children.length) return full;
  }
  return own;
}

function previewUrl(url) {
  return typeof url === 'string' && url.trim() ? url.trim() : null;
}

function colorUrlForSkin(skin) {
  return previewUrl(skin?.previewColorTexture);
}

function normalUrlForSkin(skin) {
  return previewUrl(skin?.previewNormalTexture);
}

function entryFor(material) {
  let entry = patched.get(material);
  if (!entry) {
    entry = { original: material, clone: material.clone() };
    patched.set(material, entry);
    patched.set(entry.clone, entry);
  }
  return entry;
}

function applyMaterial(material, style, skin) {
  if (!material || typeof material.name !== 'string') return material;
  const isGlove = /glove/i.test(material.name);
  const isArm = /bare_arm/i.test(material.name);
  if (!isGlove && !isArm) return material;
  const entry = entryFor(material);
  const next = entry.clone;
  // Start from the authored material every time so Default restores its texture and tint exactly.
  next.copy(entry.original);
  if (style === 'bare' && isGlove) {
    // Use the exposed support-arm skin, not a borrowed glove texture: the first-person glove mesh has its own UVs
    // and a team-rig glove texture renders black on it.
    next.map = skin.map ?? null;
    next.normalMap = null;
    next.roughnessMap = null;
    next.metalnessMap = null;
    next.color?.setHex(skin.color);
    next.roughness = 0.72;
    next.metalness = 0.0;
  }
  next.needsUpdate = true;
  return next;
}

function textureIsValid(texture) {
  return Boolean(texture?.isTexture);
}

// A skin preview replaces only the glove maps the kit actually ships: the colour
// preview sets map + white tint, the normal preview sets normalMap. Whatever the
// kit has no preview for stays authored on the exported hand layer.
function applySkinMaterial(material, maps) {
  if (!material || typeof material.name !== 'string' || !/glove/i.test(material.name)) return material;
  const entry = entryFor(material);
  const next = entry.clone;
  next.copy(entry.original);
  if (maps.color) {
    next.map = maps.color;
    next.color?.setHex(0xffffff);
  }
  if (maps.normal) next.normalMap = maps.normal;
  next.needsUpdate = true;
  return next;
}

function patchGloveModel(model, patch) {
  let matched = false;
  model.traverse(object => {
    if (!object.isMesh) return;
    if (Array.isArray(object.material)) {
      let changed = false;
      const materials = object.material.map(material => {
        const next = patch(material);
        changed ||= next !== material;
        return next;
      });
      if (changed) {
        object.material = materials;
        matched = true;
      }
    } else {
      const next = patch(object.material);
      if (next !== object.material) {
        object.material = next;
        matched = true;
      }
    }
  });
  return matched;
}

function restoreAuthored(model) {
  unbindTeamHands(model);
  model.traverse(node => {
    if (!node.isMesh) return;
    const original = material => patched.get(material)?.original ?? material;
    node.material = Array.isArray(node.material) ? node.material.map(original) : original(node.material);
  });
  return true;
}

/**
 * Binds an already-decoded skin colour texture to every glove material on a loaded
 * first-person rig. The authored normal/roughness maps stay, so the hand shape keeps
 * the layer it was exported with. Returns true when at least one mesh was swapped.
 */
export function applyGloveSkinColor(model, styleId, texture) {
  const style = gloveStyleId(styleId);
  const skin = GLOVE_SKIN_BY_ID.get(style);
  if (!model || !skin || !colorUrlForSkin(skin) || !textureIsValid(texture)) return false;
  return patchGloveModel(model, material => applySkinMaterial(material, { color: texture }));
}

/**
 * Binds an already-decoded skin normal texture to every glove material on a loaded
 * first-person rig, leaving the authored colour map and tint untouched. Returns true
 * when at least one mesh was swapped.
 */
export function applyGloveSkinNormal(model, styleId, texture) {
  const style = gloveStyleId(styleId);
  const skin = GLOVE_SKIN_BY_ID.get(style);
  if (!model || !skin || !normalUrlForSkin(skin) || !textureIsValid(texture)) return false;
  return patchGloveModel(model, material => applySkinMaterial(material, { normal: texture }));
}

/**
 * Binds whichever real preview maps a skin declares (colour and/or normal) to every
 * glove material on a loaded first-person rig. Each channel applies only when the
 * skin has that preview URL and the matching Texture is supplied; an absent channel
 * keeps the authored map/tint. Returns true when at least one mesh was swapped.
 */
export function applyGloveSkinMaps(model, styleId, maps = {}) {
  const style = gloveStyleId(styleId);
  const skin = GLOVE_SKIN_BY_ID.get(style);
  if (!model || !skin) return false;
  const color = colorUrlForSkin(skin) && textureIsValid(maps?.color) ? maps.color : null;
  const normal = normalUrlForSkin(skin) && textureIsValid(maps?.normal) ? maps.normal : null;
  if (!color && !normal) return false;
  return patchGloveModel(model, material => applySkinMaterial(material, { color, normal }));
}

// Decoded previews are shared by every rig wearing the skin; a load failure leaves the
// authored material in place and allows a later selection to retry.
const skinTextures = new Map();
const skinWaiters = new Map();
const styled = new WeakMap();
const textureLoader = new TextureLoader();
const PREVIEW_CHANNELS = Object.freeze(['color', 'normal']);
let previewsArrived = () => {};

/** `callback` runs when a preview has decoded and is on the hands: a paused picture is not drawn again by itself. */
export function onGlovePreviews(callback) {
  previewsArrived = callback;
}

// Kept beyond the worn gloves, for going back to a recent pair: two pairs of 2048² previews (43 MB each).
export const SPARE_GLOVE_BYTES = 96 * 1024 ** 2;

/**
 * Releases the decoded previews of glove skins nobody wears, least recently applied first, once they pass `spareBytes`:
 * every pair tried in the picker stayed resident until quit. `worn` lists the chosen styles. A hidden weapon still
 * dressed in a released pair keeps its image and uploads it again if it is ever drawn before it changes gloves.
 */
export function releaseGloveTextures(worn = [], spareBytes = SPARE_GLOVE_BYTES) {
  let bytes = 0;
  for (const [skinId, channels] of [...skinTextures].reverse()) {
    if (worn.includes(skinId) || previewLoading(skinId)) continue;
    const textures = PREVIEW_CHANNELS.map(channel => channels[channel]?.texture).filter(Boolean);
    for (const texture of textures) bytes += gpuBytes(texture.image);
    if (bytes <= spareBytes && spareBytes > 0) continue;
    skinTextures.delete(skinId);
    for (const texture of textures) texture.dispose();
  }
}

function rememberSkinModel(skinId, model) {
  let waiters = skinWaiters.get(skinId);
  if (!waiters) skinWaiters.set(skinId, waiters = new Set());
  waiters.add(typeof WeakRef === 'function' ? new WeakRef(model) : { deref: () => model });
}

function cachedPreviewMaps(skinId) {
  const channels = skinTextures.get(skinId);
  return {
    color: channels?.color?.texture ?? null,
    normal: channels?.normal?.texture ?? null,
  };
}

function previewLoading(skinId) {
  const channels = skinTextures.get(skinId);
  return Boolean(channels && PREVIEW_CHANNELS.some(channel => channels[channel]?.loading));
}

function settleSkinTextures(skinId) {
  const channels = skinTextures.get(skinId);
  if (channels && PREVIEW_CHANNELS.some(channel => channels[channel]?.loading)) return;
  skinWaiters.delete(skinId);
  if (channels && !channels.color && !channels.normal) skinTextures.delete(skinId);
}

function previewTextureFor(skin, channel, url) {
  if (!url) return null;
  let channels = skinTextures.get(skin.id);
  const cached = channels?.[channel];
  if (cached?.texture) return cached.texture;
  if (cached?.loading) return null;
  // TextureLoader needs a DOM Image; unit tests run without one and use applyGloveSkin* directly.
  if (typeof document === 'undefined') return null;
  if (!channels) skinTextures.set(skin.id, channels = {});
  const entry = { texture: null, loading: true };
  channels[channel] = entry;
  try {
    textureLoader.load(url, texture => {
      entry.loading = false;
      if (!textureIsValid(texture)) {
        delete channels[channel];
        settleSkinTextures(skin.id);
        return;
      }
      texture.colorSpace = channel === 'color' ? SRGBColorSpace : NoColorSpace;
      // glTF UVs expect the GLB convention; TextureLoader defaults to flipY = true.
      texture.flipY = false;
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.needsUpdate = true;
      entry.texture = texture;
      const waiters = skinWaiters.get(skin.id);
      if (waiters) {
        const maps = cachedPreviewMaps(skin.id);
        for (const ref of waiters) {
          const model = ref.deref();
          if (!model || styled.get(model)?.style !== skin.id) continue;
          applyGloveSkinMaps(model, skin.id, maps);
        }
        previewsArrived();
      }
      settleSkinTextures(skin.id);
    }, undefined, () => {
      entry.loading = false;
      delete channels[channel];
      settleSkinTextures(skin.id);
    });
  } catch {
    delete channels[channel];
    settleSkinTextures(skin.id);
    return null;
  }
  return null;
}

/** Applies a glove style or glove-skin id to every glove/arm material in a loaded model (viewmodel or team rig). */
export function applyGloveStyle(model, styleId, rig = null) {
  if (!model) return false;
  const style = gloveStyleId(styleId);
  const team = style === 'default' ? 'ct' : 't';
  // Also accept the runtime map directly ({ ctHands, gloveLayers }) as the rig source.
  // From a map, try the authored layer and then its sporty/ct-hands fallbacks if a
  // loaded layer turns out to be structurally incompatible with this weapon rig.
  const map = rig && !rig.scene && (rig.gloveLayers || rig.ctHands) ? rig : null;
  const rigs = map ? rigFallbacks(map, style, team) : rig?.scene ? [rig] : [];
  const bindInstalledRig = () => {
    for (const candidate of rigs) if (bindTeamHands(model, candidate.scene)) return true;
    return false;
  };
  styled.set(model, { style });
  // Undo any previous layer binding or preview patch so every selection starts
  // from the authored weapon hands.
  restoreAuthored(model);
  if (style === 'default' || style === 'hardknuckle') {
    if (rigs.length) return bindInstalledRig();
    // Most models already have the T hands. Preserve their authored materials.
    return true;
  }
  const skin = GLOVE_SKIN_BY_ID.get(style);
  // The two authored defaults (hardknuckle/fingerless) already carry their real materials.
  if (skin) {
    if (skin.kind === 'default') return true;
    // Bind the installed glove layer for this skin before painting its preview maps.
    if (rigs.length) bindInstalledRig();
    const colorUrl = colorUrlForSkin(skin);
    const normalUrl = normalUrlForSkin(skin);
    if (colorUrl || normalUrl) {
      // The cache is kept in the order the skins were last applied.
      const cached = skinTextures.get(skin.id);
      if (cached && skinTextures.delete(skin.id)) skinTextures.set(skin.id, cached);
      if (colorUrl) previewTextureFor(skin, 'color', colorUrl);
      if (normalUrl) previewTextureFor(skin, 'normal', normalUrl);
      // Remember the model while either preview is still in flight so a later
      // channel load can rebind both maps together.
      if (previewLoading(skin.id)) rememberSkinModel(skin.id, model);
      const maps = cachedPreviewMaps(skin.id);
      if (maps.color || maps.normal) return applyGloveSkinMaps(model, style, maps);
    }
    // No decoded preview PNGs (or they have not loaded yet): keep the authored materials.
    return true;
  }
  const skinTone = { map: null, color: 0xc79a7d };
  model.traverse(object => {
    if (!object.isMesh) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!/bare_arm/i.test(material?.name ?? '')) continue;
      if (material.map) skinTone.map = material.map;
      if (material.color?.isColor) skinTone.color = material.color.getHex();
    }
  });
  model.traverse(object => {
    if (!object.isMesh) return;
    if (Array.isArray(object.material)) {
      let changed = false;
      const materials = object.material.map(material => {
        const next = applyMaterial(material, style, skinTone);
        changed ||= next !== material;
        return next;
      });
      if (changed) object.material = materials;
    } else {
      const next = applyMaterial(object.material, style, skinTone);
      if (next !== object.material) object.material = next;
    }
  });
  return true;
}

// Both rigs share the same bind space. Retain the weapon animation skeleton
// and map the viewmodel's skin indices by name, never by exporter joint order.
const teamBinds = new WeakMap();

function materialRole(node) {
  const materials = Array.isArray(node?.material) ? node.material : [node?.material];
  const names = materials.map(material => material?.name).filter(name => typeof name === 'string');
  if (names.some(name => /glove/i.test(name))) return 'glove';
  if (names.some(name => /bare_arm/i.test(name))) return 'arm';
  return null;
}

function pushRole(map, role, node) {
  if (!role) return;
  let list = map.get(role);
  if (!list) map.set(role, list = []);
  list.push(node);
}

function unbindTeamHands(model) {
  const state = teamBinds.get(model);
  if (!state) return false;
  for (const restore of state.restores) {
    const { mesh } = restore;
    mesh.geometry = restore.geometry;
    mesh.material = restore.material;
    mesh.skeleton = restore.skeleton;
    if (restore.bindMatrix) mesh.bindMatrix.copy(restore.bindMatrix);
    if (restore.bindMatrixInverse) mesh.bindMatrixInverse.copy(restore.bindMatrixInverse);
    mesh.frustumCulled = restore.frustumCulled;
  }
  for (const extra of state.added) extra.removeFromParent();
  teamBinds.delete(model);
  return true;
}

export function bindTeamHands(model, source) {
  if (!model || !source) return false;
  const bones = new Map(), targets = new Map(), parts = new Map();
  model.traverse(node => {
    if (node.isBone) bones.set(node.name, node);
    if (node.isSkinnedMesh) pushRole(targets, materialRole(node), node);
  });
  source.traverse(node => {
    if (node.isSkinnedMesh && /viewmodel/i.test(node.name)) pushRole(parts, materialRole(node), node);
  });
  const skin = parts.get('glove')?.[0]?.skeleton;
  if (!skin || !targets.has('glove')) return false;
  const joints = skin.bones.map(({ name }) => bones.get(name) ?? bones.get(name.replace(/_TWIST1?$/, '')));
  if (joints.some(joint => !joint)) return false;
  const skeleton = new Skeleton(joints, skin.boneInverses);
  // Only mutate after every target bone resolved, replacing any earlier binding.
  unbindTeamHands(model);
  const restores = [], added = [];
  for (const [role, roleTargets] of targets) {
    const roleParts = parts.get(role);
    if (!roleParts?.length) continue;
    for (const [index, target] of roleTargets.entries()) {
      const part = roleParts[index % roleParts.length];
      restores.push({
        mesh: target,
        geometry: target.geometry,
        material: target.material,
        skeleton: target.skeleton,
        bindMatrix: target.bindMatrix?.clone(),
        bindMatrixInverse: target.bindMatrixInverse?.clone(),
        frustumCulled: target.frustumCulled,
      });
      target.geometry = part.geometry;
      target.material = part.material;
      target.bind(skeleton, part.bindMatrix);
      target.frustumCulled = false;
    }
    // Exported glove layers split left/right gloves into separate skinned meshes
    // while the weapon rig carries one glove mesh; mount the extra parts beside it.
    if (roleParts.length > roleTargets.length) {
      const anchor = roleTargets[0];
      const parent = anchor.parent ?? model;
      for (const part of roleParts.slice(roleTargets.length)) {
        const extra = new SkinnedMesh(part.geometry, part.material);
        extra.name = part.name;
        extra.position.copy(anchor.position);
        extra.quaternion.copy(anchor.quaternion);
        extra.scale.copy(anchor.scale);
        extra.bind(skeleton, part.bindMatrix);
        extra.frustumCulled = false;
        parent.add(extra);
        added.push(extra);
      }
    }
  }
  teamBinds.set(model, { restores, added });
  return true;
}

/**
 * Mounts the team agent's real CS2 first-person sleeves (the `*.firstperson_sleeves` mesh in
 * source-teams/ct.glb or t.glb) onto a first-person weapon rig, skinned to the rig's own arm
 * bones. Joints the sleeve never weights may be absent from the rig; twist bones fall back to
 * their parent arm bone like the glove binding. Returns false and changes nothing when the
 * source has no sleeve or a weighted joint is missing.
 */
export function bindTeamSleeves(model, source) {
  if (!model) return false;
  const bones = new Map();
  const previous = [];
  const isShown = node => {
    for (let cur = node; cur; cur = cur.parent) if (!cur.visible) return false;
    return true;
  };
  let anchor = null;
  let fallbackAnchor = null;
  model.traverse(node => {
    if (node.isBone) bones.set(node.name, node);
    if (node.userData.teamSleeve) previous.push(node);
    else if (node.isSkinnedMesh) {
      if (!anchor && isShown(node) && /weapon_arms|bare_arm|glove/i.test(node.name || node.material?.name || '')) anchor = node;
      else if (!fallbackAnchor && isShown(node)) fallbackAnchor = node;
    }
  });
  anchor ??= fallbackAnchor;
  // A rig reused across a team switch keeps only the current team's sleeves.
  for (const sleeve of previous) sleeve.removeFromParent();
  if (!source) return false;
  const parts = [];
  source.traverse(node => {
    if (node.isSkinnedMesh && /firstperson_sleeves/i.test(node.name)) parts.push(node);
  });
  if (!anchor || !parts.length) return false;
  const added = [];
  for (const part of parts) {
    const skin = part.skeleton;
    const used = weightedJoints(part.geometry);
    const resolve = name => bones.get(name) ?? bones.get(name.replace(/_TWIST1?$/, ''));
    const fallback = resolve('arm_upper_L') ?? resolve('arm_upper_R');
    const joints = skin.bones.map(({ name }, index) => resolve(name) ?? (used.has(index) ? null : fallback));
    if (!fallback || joints.some(joint => !joint)) {
      for (const extra of added) extra.removeFromParent();
      return false;
    }
    const sleeve = new SkinnedMesh(part.geometry, part.material);
    sleeve.name = part.name;
    sleeve.position.copy(anchor.position);
    sleeve.quaternion.copy(anchor.quaternion);
    sleeve.scale.copy(anchor.scale);
    sleeve.bind(new Skeleton(joints, skin.boneInverses), part.bindMatrix);
    sleeve.frustumCulled = false;
    sleeve.userData.teamSleeve = true;
    (anchor.parent ?? model).add(sleeve);
    added.push(sleeve);
  }
  return added.length > 0;
}

function weightedJoints(geometry) {
  const joints = geometry.getAttribute('skinIndex');
  const weights = geometry.getAttribute('skinWeight');
  const used = new Set();
  if (!joints || !weights) return used;
  for (let i = 0; i < joints.count; i++) {
    for (let c = 0; c < joints.itemSize; c++) {
      if (weights.getComponent(i, c) > 0) used.add(joints.getComponent(i, c));
    }
  }
  return used;
}
