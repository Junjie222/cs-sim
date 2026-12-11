// CS2 first-person arm rigs use a shared glove material. The team rigs carry the real glove textures:
// Counter-Terrorists use the hardknuckle glove, Terrorists the fingerless glove. Borrowing that texture for the
// viewmodel gives the authored glove instead of an invented tint; the bare support arm is coloured to match so the
// exposed fingers read as part of the glove.
export const GLOVE_STYLES = Object.freeze([
  Object.freeze({ id: 'default', name: 'Default' }),
  Object.freeze({ id: 'hardknuckle', name: 'Hardknuckle' }),
  Object.freeze({ id: 'fingerless', name: 'Fingerless' }),
]);
const STYLE_BY_ID = new Map(GLOVE_STYLES.map(style => [style.id, style]));
const patched = new WeakMap();
const HARDKNUCKLE_TINT = 0x14181c;

export function gloveStyleId(value) {
  return STYLE_BY_ID.has(value) ? value : 'default';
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

function applyMaterial(material, style, texture) {
  if (!material || typeof material.name !== 'string') return material;
  const isGlove = /glove/i.test(material.name);
  const isArm = /bare_arm/i.test(material.name);
  if (!isGlove && !isArm) return material;
  const entry = entryFor(material);
  const next = entry.clone;
  // Start from the authored material every time so Default restores its texture and tint exactly.
  next.copy(entry.original);
  if (style === 'hardknuckle') {
    if (isGlove) {
      next.map = texture ?? null;
      next.color?.setHex(0xffffff);
      next.roughness = 0.62;
      next.metalness = 0.02;
    } else {
      next.map = null;
      next.color?.setHex(HARDKNUCKLE_TINT);
      next.roughness = 0.72;
      next.metalness = 0.01;
    }
  } else if (style === 'fingerless') {
    if (isGlove && texture) next.map = texture;
    if (isGlove) next.color?.setHex(0xffffff);
  }
  next.needsUpdate = true;
  return next;
}

/** Applies a glove style to every glove/arm material in a loaded model (viewmodel or team rig). */
export function applyGloveStyle(model, styleId, texture = null) {
  if (!model) return;
  const style = gloveStyleId(styleId);
  model.traverse(object => {
    if (!object.isMesh) return;
    if (Array.isArray(object.material)) {
      let changed = false;
      const materials = object.material.map(material => {
        const next = applyMaterial(material, style, texture);
        changed ||= next !== material;
        return next;
      });
      if (changed) object.material = materials;
    } else {
      const next = applyMaterial(object.material, style, texture);
      if (next !== object.material) object.material = next;
    }
  });
}
