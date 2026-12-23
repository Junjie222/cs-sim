/**
 * The lamps of a CS:GO map on its props. Mirage and Office were baked with only the bounced light in the vertices of the props: the game
 * adds the direct light of the lamps near while it draws, by each vertex's distance and angle. Without it a sofa under a lamp is ten
 * times too dark. tools/csgo/prop_lamps.py has found out which lamps each prop sees (`lamps` in environment.json); here their light goes
 * into the vertices once, when the map loads, so a frame costs nothing more.
 */
import * as THREE from 'three';
import { VERTEX_LIGHT_ATTRIBUTE, VERTEX_LIGHT_RANGE } from './cs-source1.mjs';
import { lampFalloff } from './lamp-fall.mjs';

export { lampFalloff };

const UNIT = 0.0254; // metres in a Source unit
// A lamp is a point (10 numbers), a glowing surface (13, with its normal) or a spot (16, with its cone too).
const KINDS = [10, 13, 16];
const placeKey = ({ x, y, z }) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;

const lampsOf = environment => {
  const row = environment?.lamps;
  if (!Array.isArray(row?.lights) || !row.props || typeof row.props !== 'object') return null;
  if (!row.lights.every(light => Array.isArray(light) && KINDS.includes(light.length) && light.every(Number.isFinite))) return null;
  return row;
};

const point = new THREE.Vector3(), normal = new THREE.Vector3(), turn = new THREE.Matrix3();
/** The vertex light of a mesh with the light of `lamps` added, as a new attribute; null when none of it arrives. */
function litVertices(mesh, lamps) {
  const { position, normal: normals, [VERTEX_LIGHT_ATTRIBUTE]: held } = mesh.geometry.attributes;
  if (!position || !normals) return null;
  const bytes = new Uint8Array(position.count * 4);
  turn.getNormalMatrix(mesh.matrixWorld);
  let changed = false;
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    normal.fromBufferAttribute(normals, i).applyMatrix3(turn).normalize();
    // Source's x, y and z are the scene's z, x and y.
    const x = point.z / UNIT, y = point.x / UNIT, z = point.y / UNIT;
    let r = held.getX(i), g = held.getY(i), b = held.getZ(i);
    r *= r * VERTEX_LIGHT_RANGE; g *= g * VERTEX_LIGHT_RANGE; b *= b * VERTEX_LIGHT_RANGE;
    for (const lamp of lamps) {
      let dx = x - lamp[0], dy = y - lamp[1], dz = z - lamp[2];
      const far = Math.max(1, Math.sqrt(dx * dx + dy * dy + dz * dz));
      dx /= far; dy /= far; dz /= far;
      const facing = -(dx * normal.z + dy * normal.x + dz * normal.y);
      if (facing <= 0) continue;
      const light = facing * lampFalloff(lamp, dx, dy, dz, far);
      if (light <= 0) continue;
      changed = true;
      r += lamp[3] * light; g += lamp[4] * light; b += lamp[5] * light;
    }
    bytes[i * 4] = Math.round(Math.sqrt(Math.min(1, r / VERTEX_LIGHT_RANGE)) * 255);
    bytes[i * 4 + 1] = Math.round(Math.sqrt(Math.min(1, g / VERTEX_LIGHT_RANGE)) * 255);
    bytes[i * 4 + 2] = Math.round(Math.sqrt(Math.min(1, b / VERTEX_LIGHT_RANGE)) * 255);
    bytes[i * 4 + 3] = Math.round(held.getW(i) * 255);
  }
  return changed ? new THREE.BufferAttribute(bytes, 4, true) : null;
}

/** Puts the lamps of `environment` into the vertex light of the props of a loaded scene. Returns how many meshes changed. */
export function lightPropsWithLamps(model, environment) {
  const row = lampsOf(environment);
  if (!row) return 0;
  let count = 0;
  model.updateMatrixWorld(true);
  const lit = [];
  model.traverse(node => {
    if (!node.name.startsWith('prop_')) return;
    const numbers = row.props[placeKey(node.position)];
    if (!Array.isArray(numbers)) return;
    const lamps = numbers.map(number => row.lights[number]).filter(Boolean);
    node.traverse(mesh => { if (mesh.isMesh && mesh.geometry.attributes[VERTEX_LIGHT_ATTRIBUTE]?.itemSize === 4) lit.push([mesh, lamps]); });
  });
  for (const [mesh, lamps] of lit) {
    const attribute = litVertices(mesh, lamps);
    if (!attribute) continue;
    // Props that look alike share their geometry, and each stands in a light of its own.
    const own = new THREE.BufferGeometry();
    own.name = mesh.geometry.name;
    Object.assign(own.userData, mesh.geometry.userData);
    for (const [name, value] of Object.entries(mesh.geometry.attributes)) own.setAttribute(name, name === VERTEX_LIGHT_ATTRIBUTE ? attribute : value);
    own.setIndex(mesh.geometry.index);
    own.boundingBox = mesh.geometry.boundingBox;
    own.boundingSphere = mesh.geometry.boundingSphere;
    mesh.geometry = own;
    count += 1;
  }
  return count;
}
