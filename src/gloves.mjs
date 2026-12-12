// CS2 first-person arm rigs use a shared glove material. The team rigs carry the real glove textures:
// Counter-Terrorists use the hardknuckle glove, Terrorists the fingerless glove. Borrowing that texture for the
// viewmodel gives the authored glove instead of an invented tint; the bare support arm is coloured to match so the
// exposed fingers read as part of the glove.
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

function applyMaterial(material, style, texture, skin) {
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
export function applyGloveStyle(model, styleId, texture = null) {
  if (!model) return;
  const style = gloveStyleId(styleId);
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
        const next = applyMaterial(material, style, texture, skin);
        changed ||= next !== material;
        return next;
      });
      if (changed) object.material = materials;
    } else {
      const next = applyMaterial(object.material, style, texture, skin);
      if (next !== object.material) object.material = next;
    }
  });
}
