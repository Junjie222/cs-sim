import { Skeleton } from 'three';

export const GLOVE_STYLES = Object.freeze([
  Object.freeze({ id: 'bare', name: 'Bare hands' }),
  Object.freeze({ id: 'default', name: 'Default gloves' }),
]);
const STYLE_BY_ID = new Map(GLOVE_STYLES.map(style => [style.id, style]));
const patched = new WeakMap();

export function gloveStyleId(value) {
  return STYLE_BY_ID.has(value) ? value : 'bare';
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

/** Applies a glove style to every glove/arm material in a loaded model (viewmodel or team rig). */
export function applyGloveStyle(model, styleId, rig = null) {
  if (!model) return;
  const style = gloveStyleId(styleId);
  if (style === 'default') {
    if (rig?.scene) return bindTeamHands(model, rig.scene);
    // Most models already have the T hands. Preserve their authored materials.
    model.traverse(node => {
      if (!node.isMesh) return;
      const original = material => patched.get(material)?.original ?? material;
      node.material = Array.isArray(node.material) ? node.material.map(original) : original(node.material);
    });
    return;
  }
  const skin = { map: null, color: 0xc79a7d };
  model.traverse(object => {
    if (!object.isMesh) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!/bare_arm/i.test(material?.name ?? '')) continue;
      if (material.map) skin.map = material.map;
      if (material.color?.isColor) skin.color = material.color.getHex();
    }
  });
  model.traverse(object => {
    if (!object.isMesh) return;
    if (Array.isArray(object.material)) {
      let changed = false;
      const materials = object.material.map(material => {
        const next = applyMaterial(material, style, skin);
        changed ||= next !== material;
        return next;
      });
      if (changed) object.material = materials;
    } else {
      const next = applyMaterial(object.material, style, skin);
      if (next !== object.material) object.material = next;
    }
  });
}

// Both rigs share the same bind space. Retain the weapon animation skeleton
// and map the viewmodel's skin indices by name, never by exporter joint order.
export function bindTeamHands(model, source) {
  const bones = new Map(), targets = new Map(), parts = new Map();
  const role = node => /glove/i.test(node.material?.name) ? 'glove' : /bare_arm/i.test(node.material?.name) ? 'arm' : null;
  model.traverse(node => {
    if (node.isBone) bones.set(node.name, node);
    if (node.isSkinnedMesh && role(node)) targets.set(role(node), node);
  });
  source.traverse(node => {
    if (node.isSkinnedMesh && role(node) && /viewmodel/i.test(node.name)) parts.set(role(node), node);
  });
  const skin = parts.get('glove')?.skeleton;
  if (!skin || !targets.has('glove')) return false;
  const joints = skin.bones.map(({ name }) => bones.get(name) ?? bones.get(name.replace(/_TWIST1?$/, '')));
  if (joints.some(joint => !joint)) return false;
  const skeleton = new Skeleton(joints, skin.boneInverses);
  for (const [key, mesh] of targets) {
    const part = parts.get(key);
    if (!part) continue;
    mesh.geometry = part.geometry;
    mesh.material = part.material;
    mesh.bind(skeleton, part.bindMatrix);
    mesh.frustumCulled = false;
  }
  return true;
}
