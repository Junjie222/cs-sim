import { NoColorSpace, SRGBColorSpace } from 'three';

// Runtime finish (paint kit) application for a loaded weapon asset.
//
// The pattern matches src/gloves.mjs: one patched clone per authored material, cached in a WeakMap,
// and every apply copies from the authored material first so repeated finishes never accumulate
// state. `restore()` only unbinds the meshes this call patched, so an older handle cannot undo a
// newer finish.
//
// Callers own the finish textures. `disposeLocalWeapon()` disposes every texture it finds on the
// current materials, so call `restore()` before disposing a finished asset when the finish textures
// are shared with another weapon.
const patched = new WeakMap();

// Arms and overlay layers are not part of the paint surface. CS2 exports the painted body as
// `weapon_*`; the arm, glove, sticker, lens and bullet sheets keep their authored materials.
const NON_PAINTED = /(?:^|[_\s-])(?:glove|hand|arm|sleeve|sticker|decal|lens|bullet)(?:[_\s-]|$)/i;

let finishGeneration = 0;
const currentGeneration = new WeakMap();

function entryFor(material) {
  let entry = patched.get(material);
  if (!entry) {
    entry = { original: material, clone: material.clone() };
    patched.set(material, entry);
    patched.set(entry.clone, entry);
  }
  return entry;
}

function paintedMaterial(material, namedOnly) {
  if (!material?.isMeshStandardMaterial) return false;
  // The old body of a CS2 gun says itself which of its parts a finish covers (legacy-pov.mjs).
  if (typeof material.userData.painted === 'boolean') return material.userData.painted;
  const name = material.name ?? '';
  if (NON_PAINTED.test(name)) return false;
  // Installed CS2 assets always name their paint surface `weapon_*`. Only fall back to any
  // textured standard material for a custom GLB that has no such name.
  return namedOnly ? /^weapon_/i.test(name) : Boolean(material.map);
}

function hasNamedPaintSurface(root) {
  let found = false;
  root.traverse(object => {
    if (found || !object.isMesh) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (paintedMaterial(material, true)) {
        found = true;
        return;
      }
    }
  });
  return found;
}

function asColorTexture(texture) {
  if (texture.colorSpace !== SRGBColorSpace) {
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
  }
  return texture;
}

function asNormalTexture(texture) {
  if (!texture) return null;
  if (texture.colorSpace !== NoColorSpace) {
    texture.colorSpace = NoColorSpace;
    texture.needsUpdate = true;
  }
  return texture;
}

function rootsFor(asset) {
  const roots = new Set();
  if (asset?.isObject3D) roots.add(asset);
  if (asset?.scene?.isObject3D) roots.add(asset.scene);
  if (asset?.firstPerson?.scene?.isObject3D) roots.add(asset.firstPerson.scene);
  return [...roots];
}

/**
 * Applies a finish to every painted material in a loaded weapon asset.
 *
 * @param {{ scene?: import('three').Object3D, firstPerson?: { scene?: import('three').Object3D } } | import('three').Object3D} asset
 *   The object returned by `loadLocalWeapon()`, `loadMapWeapon()` or `loadDirectorWeapon()`, or a bare root.
 *   Both `asset.scene` and `asset.firstPerson.scene` are patched; pass a single root to limit the scope.
 * @param {{ colorTexture: import('three').Texture, normalTexture?: import('three').Texture | null }} finish
 *   Without a normalTexture the gun keeps its own.
 * @param {{
 *   include?: (material: import('three').Material, mesh: import('three').Mesh) => boolean,
 * }} [options]
 *   `include` replaces the default selection. By default the `weapon_*` paint surface is patched;
 *   a custom GLB with no such name falls back to textured standard materials. Arms, gloves,
 *   sleeves, stickers/decals, lenses and bullets are always excluded from the default selection.
 * @returns {{
 *   applied: boolean,
 *   materialCount: number,
 *   materials: readonly import('three').Material[],
 *   restore: () => number,
 * }}
 *   `restore()` returns how many mesh bindings were restored; it is idempotent and inert if a
 *   newer finish has since patched the same mesh.
 */
export function applyWeaponFinish(asset, finish, options = {}) {
  if (!finish || typeof finish !== 'object') {
    throw new TypeError('A weapon finish must be an object with a colorTexture and an optional normalTexture.');
  }
  if (!finish.colorTexture?.isTexture) {
    throw new TypeError('A weapon finish needs a colorTexture Texture.');
  }
  if (finish.normalTexture != null && !finish.normalTexture.isTexture) {
    throw new TypeError('A weapon finish normalTexture must be a Texture or null.');
  }
  const roots = rootsFor(asset);
  if (!roots.length) throw new TypeError('A weapon finish needs a loaded weapon scene.');

  const map = asColorTexture(finish.colorTexture);
  const normalMap = asNormalTexture(finish.normalTexture);
  const include = typeof options?.include === 'function' ? options.include : null;
  const generation = ++finishGeneration;
  const materials = new Set();
  const bindings = [];

  function finishMaterial(material, mesh, namedOnly) {
    if (!material?.isMeshStandardMaterial) return null;
    if (include ? !include(material, mesh) : !paintedMaterial(material, namedOnly)) return null;
    const entry = entryFor(material);
    const next = entry.clone;
    // Start from the authored material every time; a finish only changes the two maps.
    next.copy(entry.original);
    next.map = map;
    // A kit without a surface of its own is paint on the gun's.
    next.normalMap = normalMap ?? entry.original.normalMap;
    next.needsUpdate = true;
    materials.add(next);
    return next;
  }

  function authored(material) {
    return patched.get(material)?.original ?? material;
  }

  function patchMesh(mesh, namedOnly) {
    const before = mesh.material;
    if (Array.isArray(before)) {
      let changed = false;
      const after = before.map(material => {
        const next = finishMaterial(material, mesh, namedOnly);
        if (!next) return material;
        changed = true;
        return next;
      });
      if (!changed) return;
      mesh.material = after;
      bindings.push({ mesh, before: before.map(authored), after });
    } else {
      const after = finishMaterial(before, mesh, namedOnly);
      if (!after) return;
      mesh.material = after;
      bindings.push({ mesh, before: authored(before), after });
    }
    currentGeneration.set(mesh, generation);
  }

  for (const root of roots) {
    const namedOnly = !include && hasNamedPaintSurface(root);
    root.traverse(object => {
      if (object.isMesh) patchMesh(object, namedOnly);
    });
  }

  let restored = false;
  function restore() {
    if (restored) return 0;
    restored = true;
    let count = 0;
    for (const { mesh, before, after } of bindings) {
      if (mesh.material !== after || currentGeneration.get(mesh) !== generation) continue;
      mesh.material = before;
      currentGeneration.delete(mesh);
      count++;
    }
    bindings.length = 0;
    return count;
  }

  return {
    applied: bindings.length > 0,
    materialCount: materials.size,
    materials: Object.freeze([...materials]),
    restore,
  };
}

// original material -> finish texture -> the material that wears it
const rigPaints = new WeakMap();
/**
 * Paints one clone of a gun, for somebody in a film who holds the gun everybody else has in another finish (staged-actors.mjs). `finish`
 * is what applyWeaponFinish takes, null for the authored gun and undefined to follow the shared asset again. The asset itself and
 * everybody else's gun stay as they are; guns in the same finish share their materials.
 */
export function paintRig(root, finish) {
  const namedOnly = hasNamedPaintSurface(root);
  root.traverse(mesh => {
    if (mesh.userData.gunBody) {
      const shown = mesh.userData.sharedVisible ??= mesh.visible;
      mesh.visible = finish === undefined ? shown : (mesh.userData.gunBody === 'old') === Boolean(finish?.oldModel);
    }
    if (!mesh.isMesh) return;
    const shared = mesh.userData.sharedMaterial ??= mesh.material;
    const paint = given => {
      const original = patched.get(given)?.original ?? given;
      if (finish === undefined) return given;
      if (finish === null || !paintedMaterial(original, namedOnly)) return original;
      let paints = rigPaints.get(original);
      if (!paints) rigPaints.set(original, paints = new WeakMap());
      if (!paints.has(finish.colorTexture)) {
        const next = original.clone();
        next.map = asColorTexture(finish.colorTexture);
        next.normalMap = asNormalTexture(finish.normalTexture) ?? original.normalMap;
        paints.set(finish.colorTexture, next);
      }
      return paints.get(finish.colorTexture);
    };
    mesh.material = Array.isArray(shared) ? shared.map(paint) : paint(shared);
  });
}
