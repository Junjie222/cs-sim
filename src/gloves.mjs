// CS2 first-person arm and team rigs keep their glove as a named material (`glove_fingerless`,
// `glove_hardknuckle_black`, ...). The support forearm is part of `bare_arm`, so a solid sport glove tints both
// materials together. The authored normal and roughness maps stay, giving a simple matte sport glove rather than a
// flat unlit colour.
export const GLOVE_STYLES = Object.freeze([
  Object.freeze({ id: 'default', name: 'Default' }),
  Object.freeze({ id: 'sport-black', name: 'Sport Black', color: 0x15191d, roughness: 0.58, metalness: 0.02 }),
  Object.freeze({ id: 'sport-charcoal', name: 'Sport Charcoal', color: 0x3a3f45, roughness: 0.62, metalness: 0.02 }),
  Object.freeze({ id: 'sport-tan', name: 'Sport Tan', color: 0xa77b53, roughness: 0.68, metalness: 0.01 }),
  Object.freeze({ id: 'sport-blue', name: 'Sport Blue', color: 0x2c5d88, roughness: 0.6, metalness: 0.02 }),
  Object.freeze({ id: 'sport-red', name: 'Sport Red', color: 0x8c3030, roughness: 0.6, metalness: 0.02 }),
  Object.freeze({ id: 'sport-white', name: 'Sport White', color: 0xd7d5cc, roughness: 0.64, metalness: 0.01 }),
  Object.freeze({ id: 'sport-olive', name: 'Sport Olive', color: 0x596144, roughness: 0.66, metalness: 0.01 }),
]);
const STYLE_BY_ID = new Map(GLOVE_STYLES.map(style => [style.id, style]));
const DEFAULT_STYLE = STYLE_BY_ID.get('default');
const patched = new WeakMap();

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

function applyMaterial(material, style) {
  if (!material || typeof material.name !== 'string') return material;
  if (!/glove|bare_arm/i.test(material.name)) return material;
  const entry = entryFor(material);
  const next = entry.clone;
  // Start from the authored material every time so Default restores its texture and tint exactly.
  next.copy(entry.original);
  if (style !== DEFAULT_STYLE) {
    next.map = null;
    next.color?.setHex(style.color);
    if (Number.isFinite(style.roughness)) next.roughness = style.roughness;
    if (Number.isFinite(style.metalness)) next.metalness = style.metalness;
  }
  next.needsUpdate = true;
  return next;
}

/** Applies a glove style to every glove/arm material in a loaded model (viewmodel or team rig). */
export function applyGloveStyle(model, styleId) {
  if (!model) return;
  const style = STYLE_BY_ID.get(gloveStyleId(styleId)) ?? DEFAULT_STYLE;
  model.traverse(object => {
    if (!object.isMesh) return;
    if (Array.isArray(object.material)) {
      let changed = false;
      const materials = object.material.map(material => {
        const next = applyMaterial(material, style);
        changed ||= next !== material;
        return next;
      });
      if (changed) object.material = materials;
    } else {
      const next = applyMaterial(object.material, style);
      if (next !== object.material) object.material = next;
    }
  });
}
