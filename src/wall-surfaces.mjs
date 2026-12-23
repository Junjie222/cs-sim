// What walls are made of, for bullets going through them in the "CS2 materials" mode. The map scene names its materials, not its
// walls' surface properties, so each mesh box gets the CS2 surface its material name stands for. Read before the scene is batched.
import * as THREE from 'three';
import { surfaceForMaterial } from './step-sounds.mjs';

// Names that matter to a bullet but not to a footstep; first match wins, then the footstep surface.
const PATTERNS = Object.freeze([
  ['foliage', /branch|leaves|foliage|bush|ivy|palm|plant|tree/i],
  ['sheetrock', /sheetrock|drywall/i],
  ['plaster', /plaster|stucco/i],
  ['brick', /brick/i],
  ['cardboard', /cardboard|carton|paper/i],
  ['computer', /computer|monitor|server_?rack/i],
  ['pottery', /claypot|pottery|ceramic_pot|vase/i],
  ['metalbarrel', /(oil|rusty|metal)_?(drum|barrel)|barrel_?(metal|oil)/i],
  ['metalvent', /\bvents?\b|_vent|vent_|airduct|\bduct/i],
  ['metalpanel', /corrug|sheet_?metal|metal_?(panel|sheet|siding)|garage_?door/i],
  ['solidmetal', /shipping_?container|engine|locomotive|girder|i_?beam|\bbus\d*|\bvan\d*|\btrain_?(car|wagon)|vehicle/i],
  ['plastic', /plastic|\bpvc\b|tarp/i],
  ['upholstery', /couch|sofa|mattress|cushion/i],
  ['rock', /\brocks?\b|_rocks?_|\bcliff|boulder|\bstone|sandstone/i],
  ['asphalt', /asphalt|blacktop/i],
]);
const NOT_A_WALL = /decal|overlay|stain|graffiti|sticker|poster|grime|\bcrack|leak|skybox|\bsky_/i;

/** The CS2 surface a material name stands for. */
export function wallSurfaceFor(name) {
  const text = String(name ?? '');
  for (const [surface, pattern] of PATTERNS) if (pattern.test(text)) return surface;
  return surfaceForMaterial(text);
}

const CELL = 4;
const MAX_CELLS = 400;        // a bigger footprint is a terrain or sky sheet
const NEAR = 0.12;            // a bullet's collision wall may sit this far off the drawn one
const cellKey = (x, z) => x * 100003 + z;

/** Index of the scene's mesh boxes by 4 m column. */
export function deriveWallSurfaces(scene) {
  const names = [], bounds = [], surfaces = [];
  const cells = new Map();
  const box = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  const add = (node, transform) => {
    const material = (Array.isArray(node.material) ? node.material : [node.material]).find(item => item && !NOT_A_WALL.test(item.name ?? ''));
    if (!material || material.polygonOffset === true) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    box.copy(node.geometry.boundingBox).applyMatrix4(transform);
    const { min, max } = box;
    if (!Number.isFinite(min.x + min.y + min.z + max.x + max.y + max.z) || box.isEmpty()) return;
    const x0 = Math.floor((min.x - NEAR) / CELL), x1 = Math.floor((max.x + NEAR) / CELL);
    const z0 = Math.floor((min.z - NEAR) / CELL), z1 = Math.floor((max.z + NEAR) / CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > MAX_CELLS) return;
    const surface = wallSurfaceFor(material.name);
    let id = names.indexOf(surface);
    if (id < 0) id = names.push(surface) - 1;
    const index = surfaces.push(id) - 1;
    bounds.push(min.x, min.y, min.z, max.x, max.y, max.z);
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) {
        const list = cells.get(cellKey(x, z));
        if (list) list.push(index); else cells.set(cellKey(x, z), [index]);
      }
    }
  };
  scene.updateMatrixWorld?.(true);
  scene.traverse(node => {
    if (!node.isMesh || !node.geometry || node.visible === false) return;
    if (!node.isInstancedMesh) { add(node, node.matrixWorld); return; }
    for (let i = 0; i < node.count; i += 1) {
      node.getMatrixAt(i, matrix);
      add(node, matrix.premultiply(node.matrixWorld));
    }
  });
  return { names, bounds: new Float32Array(bounds), surfaces: new Uint8Array(surfaces), cells };
}

/**
 * The surface at a point on a wall: of the boxes around it the smallest, as the most exact. With the bullet's direction it also
 * gives how far the bullet goes through that box, which measures a thin door better than the 0.30 m collision grid.
 */
export function wallSurfaceAt(index, point, vector = null) {
  const list = index?.cells.get(cellKey(Math.floor(point[0] / CELL), Math.floor(point[2] / CELL)));
  if (!list) return null;
  const { bounds } = index;
  let best = -1, smallest = Infinity;
  for (const entry of list) {
    const at = entry * 6;
    if (point[0] < bounds[at] - NEAR || point[0] > bounds[at + 3] + NEAR || point[1] < bounds[at + 1] - NEAR ||
      point[1] > bounds[at + 4] + NEAR || point[2] < bounds[at + 2] - NEAR || point[2] > bounds[at + 5] + NEAR) continue;
    const size = (bounds[at + 3] - bounds[at] + 0.05) * (bounds[at + 4] - bounds[at + 1] + 0.05) * (bounds[at + 5] - bounds[at + 2] + 0.05);
    if (size < smallest) { smallest = size; best = entry; }
  }
  if (best < 0) return null;
  let thickness = Infinity;
  if (vector) {
    let enter = -Infinity, exit = Infinity;
    for (let axis = 0; axis < 3; axis += 1) {
      const min = bounds[best * 6 + axis], max = bounds[best * 6 + axis + 3];
      if (Math.abs(vector[axis]) < 1e-9) continue;
      const a = (min - point[axis]) / vector[axis], b = (max - point[axis]) / vector[axis];
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
    }
    if (exit > enter) thickness = exit - enter;
  }
  return { surface: index.names[index.surfaces[best]], thickness };
}
