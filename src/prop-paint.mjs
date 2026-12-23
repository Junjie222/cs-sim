/**
 * The second texture of a CS:GO map's big props (tools/csgo/prop_paint.py): the plates of Nuke's tanks are toned by a picture that is
 * multiplied over their own. It is `paint` in environment.json, a share per vertex for each kind of prop, and goes into the light of the
 * vertices once, when the map loads: the same product, and nothing more to draw.
 */
import * as THREE from 'three';
import { VERTEX_LIGHT_ATTRIBUTE } from './cs-source1.mjs';

const placeKey = ({ x, y, z }) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
const MAX_VERTICES = 200_000;

async function unpack([count, text]) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_VERTICES || typeof text !== 'string') return null;
  const packed = Uint8Array.from(atob(text), char => char.charCodeAt(0));
  const data = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  return data.length === count ? data : null;
}

/** Tones the props of a loaded scene. Returns how many meshes changed. Anything that does not fit is left as it is. */
export async function paintProps(model, environment) {
  const paint = environment?.paint;
  if (!Array.isArray(paint?.kinds) || !paint.props || typeof paint.props !== 'object') return 0;
  const kinds = await Promise.all(paint.kinds.map(async kind => Array.isArray(kind) ? unpack(kind).catch(() => null) : null));
  const found = [];
  model.traverse(node => { const numbers = node.name.startsWith('prop_') && paint.props[placeKey(node.position)]; if (Array.isArray(numbers)) found.push([node, numbers]); });
  let count = 0;
  for (const [node, numbers] of found) for (const number of numbers) {
    const shares = kinds[number];
    if (!shares) continue;
    let mesh = null;
    node.traverse(part => { if (part.isMesh && part.geometry.attributes.position.count === shares.length) mesh ??= part; });
    const held = mesh?.geometry.attributes[VERTEX_LIGHT_ATTRIBUTE];
    if (held?.itemSize !== 4) continue;
    const bytes = new Uint8Array(shares.length * 4);
    for (let i = 0; i < shares.length; i++) {
      // The light is held as its square root, like the share; the sun's part (w) is not.
      const share = shares[i] / 255;
      bytes[i * 4] = Math.round(held.getX(i) * share * 255);
      bytes[i * 4 + 1] = Math.round(held.getY(i) * share * 255);
      bytes[i * 4 + 2] = Math.round(held.getZ(i) * share * 255);
      bytes[i * 4 + 3] = Math.round(held.getW(i) * share * share * 255);
    }
    // Another prop of this kind may share the geometry and stand in another light.
    const own = new THREE.BufferGeometry();
    own.name = mesh.geometry.name;
    Object.assign(own.userData, mesh.geometry.userData);
    for (const [name, value] of Object.entries(mesh.geometry.attributes)) own.setAttribute(name, value);
    own.setAttribute(VERTEX_LIGHT_ATTRIBUTE, new THREE.BufferAttribute(bytes, 4, true));
    own.setIndex(mesh.geometry.index);
    own.boundingBox = mesh.geometry.boundingBox;
    own.boundingSphere = mesh.geometry.boundingSphere;
    mesh.geometry = own;
    count += 1;
  }
  return count;
}
