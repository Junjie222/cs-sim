import { Box3, Matrix4, Vector3 } from 'three';
import { MOVEMENT, PLAYER_RADIUS, SOURCE_UNITS_PER_METER, STAND_HEIGHT } from './movement.mjs';
import prepared from './prepared-catalog.cjs';
import { takeSceneCollision } from './scene-collision.mjs';

const CELL = 0.30;
// Lists with fewer merged boxes than this keep the plain pairwise containment test.
const CONTAINMENT_INDEX_MIN = 24;
const HEIGHT = 0.05;
const CS_HEIGHT = 1 / (4 * SOURCE_UNITS_PER_METER);
const SUB_MAX = 255;
const MIN_CLIP_SPAN = 0.002;
const TRIANGLE_CELL_LIMIT = 40_000_000;
const INTERVAL_PAGE_SHIFT = 14;
const INTERVAL_PAGE_SIZE = 1 << INTERVAL_PAGE_SHIFT;
const INTERVAL_PAGE_MASK = INTERVAL_PAGE_SIZE - 1;
const INTERVAL_SCAN_LIMIT = 16;
const MAX_OCCUPIED_COLUMNS = 1_200_000;
const MAX_FLAT_GRID_CELLS = 6_000_000;
const MAX_COORDINATE = 100_000;
const EPSILON = 1e-6;
export const COLLISION_CACHE_VERSION = 17;
const FLOOR_NAME = /(?:floor|ground|terrain|walkway|platform)/i;
const SPAWN_NAME = /(?:atk|attack(?:er)?)[_\s-]*spawn/i;
const DECORATION = /(?:^|[_\s])(?:sky(?:box|dome)?|fog|decal|floater|puddle|tiretrack|graffiti|mural|billboard|leaves|foliage|canopy|plant|bush|vine|ivy|flower|grass|papers?|poster|banner|flag|cloth|curtain|cobweb|trash|debris|wires?|cables?|ropes?|chains?|cloud|vfx|fx|water|vista|background|snowpile|lights?|lamps?|lanterns?|fixtures?|chandeliers?|bulbs?|neon|fluorescent|spotlights?|streetlights?|ceiling_?lights?|wall_?lights?)(?:$|[_\s\d])|mesh_overlay/i;
const OVERLAY_MATERIAL = /(?:overlay|decal|poster|graffiti|stain|puddle|tiretrack|mural)/i;
const GLASS_MATERIAL = /(?:glass|window|pane|tank|pod|aquarium|shield|screen|barrier)/i;
const SOLID_MASK = /(?:fence|grate|rail|chainlink|walkway|gate|vent|cage|bar|mesh|grid|ladder|stair|bridge|platform)/i;
const NON_SOLID_MASK = /(?:decal|floater|foliage|leaf|leaves|grass|plant|bush|tree|vine|ivy|flower|paper|poster|cloth|flag|banner|curtain|tape|cable|wire|rope|trash|debris|sign|snow.*(?:alpha|blend)|lights?|lamps?|lanterns?|fixtures?|chandeliers?|bulbs?|neon|fluorescent|spotlights?|streetlights?)/i;
const NON_SOLID_ALWAYS = /(?:^|[_\s])(?:lights?|lamps?|lanterns?|fixtures?|chandeliers?|bulbs?|neon|fluorescent|spotlights?|streetlights?|ceiling_?lights?|wall_?lights?)(?:$|[_\s\d])/i;
const COLLISION_HELPER = /blocking[_ ]?volume|player[_ ]?clip|collision[_ ]?(?:proxy|volume)|invisible[_ ]?wall/i;
const SCENERY_LEVEL = /(?:vista|background|skybox|skydome)/i;
const MARKER_OWNER = /^(?:BombSpawnLocation|BombDestination|BP_PlayerKillVolume)(?:_|\d|$)/i;
// CS2 climbing ladders are props the player passes through and attaches to; their rails and rungs must
// not hold the player out from the wall (Nuke's ladders would sit under beams they climb past).
const CS_CLIMBING_LADDER = /(?:^|_)metal_ladder_\d/i;
// The crossbars and insulators up on Mirage's wooden poles; the poles themselves are solid.
const POLE_FITTINGS = /(?:^|_)telephone_pole_addons\d*(?:_|$)/i;
// Solid things whose names read like decoration: a pole that carries a light, a crate with its labels painted on, a stone
// in its light colour. Each was checked against the maps' own collision.
const CS_SOLID_PROP = /(?:^|_)(?:shipping_crate_\d+_[a-z]+_decals|crate_wood_light|(?:trim|trim_block_\d+)_light|flower_barrel|cable_(?:spool|bundle)|water_dispenser|light_pole|light_fixture_pole|light_floodlight|overpass_lamp|lamps_off|trash_bag|debris_rock_pile|inflatable_boat)(?:_|$)/i;
// Render-only clutter tracked by model name in the prepared CS map exports.
const CS_DECORATIVE_PROPS = new Map([
  ['local-mirage', /(?:^|_)(?:garbage_(?:sodacup|metalcan|plasticbottle|glassbottle|spraypaintcan|coffeemug)\d+a|magixx_sauce_bottle_breakable_01a|metalbucket01a|paper_towels)(?:[_.]|$)/i],
  ['local-nuke', /(?:^|_)(?:nuke_clipboard(?:_holder)?|nuke_fire_extinguisher|nuke_office_desk_mug)(?:[_.]|$)/i],
  // CS2's world physics is flat across Train's tracks: the rails are render-only, so feet pass
  // through them instead of stepping up 10-20 cm on each one.
  ['local-train', /(?:^|_)train_tracks_rails_01(?:[_.]|$)/i],
]);
// Parts of merged render meshes that the game does not have as solid, by material. Only the triangles inside these
// boxes stay out of player collision: the B sign and the pole beside it, the broken plaster around the hole behind the
// ladder room vent, and the rubble on the sill of the window room vent.
const MIRAGE_OPEN = new Map([
  ['metal_corrugated03a', [new Box3(new Vector3(-12.86, -4.28, -23.12), new Vector3(-11.27, -2.37, -21.53))]],
  ['fence001', [new Box3(new Vector3(-13.22, -4.50, -20.28), new Vector3(-13.05, -1.20, -20.16))]],
  ['wall_hole_diffuse', [
    new Box3(new Vector3(-11.20, -1.58, -31.03), new Vector3(-10.74, 0.70, -28.42)),
    new Box3(new Vector3(-25.60, -4.42, -34.16), new Vector3(-23.85, -3.50, -33.71)),
  ]],
]);

function landingEdge(ax, az, bx, bz) {
  const x = bz - az, z = ax - bx;
  return [x, z, x * ax + z * az];
}

// These exported fence panels use "wire" in mesh names or alpha blending
// for the gaps. Keep their actual triangles, never the merged mesh bounds.
const CS_FENCE_PANEL = /^(?:(?:dust_)?chainlink_fence_wire_00[12]b?|chainlink_fence_001_card|metalfence004a)$/i;

// CS exports name merged world geometry after its material, so ground mixed with grass or a wall with debris reads like
// decoration (Cache's whole T road is a gravel and grass blend). World surface shaders tell it from plants and litter.
const CS_SURFACE_MIX = /(?:^|_)(?:grass|leaves|debris|mural)(?=[_\d]|$)/i;
const CS_SURFACE_SHADER = /^csgo_(?:environment(?:_blend)?|lightmappedgeneric)\.vfx$/;

function isSurfaceMix(node) {
  if (!CS_SURFACE_MIX.test(node.name)) return false;
  const shader = node.material?.userData?.vmat?.ShaderName;
  return shader ? CS_SURFACE_SHADER.test(shader) : /_blend_/.test(node.name);
}

function isNonSolidMaterial(material, fence = false) {
  if (!material) return false;
  if (material.visible === false || material.polygonOffset === true) return true;
  const name = material.name ?? '';
  if (NON_SOLID_ALWAYS.test(name) && !SOLID_MASK.test(name)) return true;
  if (OVERLAY_MATERIAL.test(name) && !SOLID_MASK.test(name)) return true;
  if (material.transparent) {
    if (material.opacity < 0.05) return true;
    return !fence && !GLASS_MATERIAL.test(name);
  }
  if (material.alphaTest > 0) {
    return NON_SOLID_MASK.test(name) && !SOLID_MASK.test(name);
  }
  return false;
}

function inspectMeshes(scene, mapId) {
  const cs = prepared.counterStrikeMapIds.includes(mapId);
  const decorativeProp = CS_DECORATIVE_PROPS.get(mapId);
  const meshes = [];
  const markers = [];
  const matrix = new Matrix4();
  const box = new Box3();
  const center = new Vector3();
  const size = new Vector3();
  scene.updateMatrixWorld(true);
  scene.traverseVisible(node => {
    if (!node.isMesh || !node.geometry.attributes.position) return;
    const fence = cs && CS_FENCE_PANEL.test(node.material?.name ?? '') && !/mesh_overlay/i.test(node.name);
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    const solidProp = cs && materials.some(material => CS_SOLID_PROP.test(material?.name ?? ''));
    if (!fence && !solidProp && DECORATION.test(node.name) && !(cs && isSurfaceMix(node))) return;
    let placement = node;
    while (placement.parent && !placement.userData.mvmSourceMap && !placement.userData.mvmSourceLevel &&
           !placement.userData.mvmSourceOwner && !placement.userData.mvmSourceComponent) placement = placement.parent;
    const { mvmSourceMap, mvmSourceLevel, mvmSourceOwner, mvmSourceComponent } = placement.userData;
    const sourceLevel = mvmSourceMap ?? mvmSourceLevel;
    const level = typeof sourceLevel === 'string' ? sourceLevel.split('/').pop() : '';
    if (SCENERY_LEVEL.test(level) || MARKER_OWNER.test(mvmSourceOwner ?? '') ||
        DECORATION.test(mvmSourceOwner ?? '') ||
        [node.name, mvmSourceOwner, mvmSourceComponent].some(name => COLLISION_HELPER.test(name ?? ''))) return;
    if (CS_CLIMBING_LADDER.test(node.name)) return;
    if (decorativeProp && (decorativeProp.test(node.name) || decorativeProp.test(node.parent?.name ?? '') ||
        decorativeProp.test(mvmSourceOwner ?? ''))) return;
    if (!solidProp && materials.every(material => NON_SOLID_ALWAYS.test(material?.name ?? '') && !SOLID_MASK.test(material?.name ?? ''))) return;
    if (cs && POLE_FITTINGS.test(node.name)) return;
    if (!solidProp && materials.every(material => isNonSolidMaterial(material, fence))) return;
    const materialName = materials[0]?.name;
    const open = mapId === 'local-mirage' && materials.every(material => material?.name === materialName)
      ? MIRAGE_OPEN.get(materialName)
      : undefined;
    const attackerLevel = SPAWN_NAME.test(level) || /_Art_Atk\.umap$/i.test(level);
    const floor = FLOOR_NAME.test(node.name) || FLOOR_NAME.test(mvmSourceOwner ?? '') ||
      (attackerLevel && materials.some(material => FLOOR_NAME.test(material?.name ?? '')));
    const spawnFloor = floor && (SPAWN_NAME.test(node.name) || attackerLevel);
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    const add = transform => {
      box.copy(node.geometry.boundingBox).applyMatrix4(transform);
      box.getSize(size);
      if (box.isEmpty() || !Number.isFinite(size.lengthSq()) || size.y > 160) return;
      if ((size.x > 280 || size.z > 280) && !floor) return;
      if (Math.min(box.min.x, box.min.y, box.min.z) < -MAX_COORDINATE ||
          Math.max(box.max.x, box.max.y, box.max.z) > MAX_COORDINATE) return;
      meshes.push({ geometry: node.geometry, transform: transform.clone(), bounds: box.clone(),
        openParts: open?.filter(part => box.intersectsBox(part)),
        landOnTop: materialName === 'metal_corrugated03a' });
      if (size.x < 1.6 || size.z < 1.6 || size.y > Math.min(size.x, size.z) * 0.7) return;
      box.getCenter(center);
      const area = Math.min(size.x, 40) * Math.min(size.z, 40);
      const nearOrigin = Math.hypot(center.x, center.z) < 180 && Math.abs(box.max.y) < 80;
      const flat = size.y <= 4;
      markers.push({
        x: center.x, y: box.max.y, z: center.z,
        rank: area + (floor ? 2000 : 0) + (spawnFloor ? 10000 : 0) + (nearOrigin ? 1200 : 0) + (flat ? 400 : 0),
      });
    };
    if (node.isInstancedMesh) {
      for (let index = 0; index < node.count; index++) {
        node.getMatrixAt(index, matrix);
        add(matrix.premultiply(node.matrixWorld));
      }
    } else add(node.matrixWorld);
  });
  markers.sort((a, b) => b.rank - a.rank);
  return { meshes, markers };
}

function clipPolygon(input, output, count, axis, plane, direction) {
  let written = 0;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const start = 3 * j, end = 3 * i;
    const a = direction * (input[start + axis] - plane);
    const b = direction * (input[end + axis] - plane);
    const inside = b >= 0;
    if (inside !== (a >= 0)) {
      const t = a / (a - b);
      for (let k = 0; k < 3; k++) output[written++] = input[start + k] + t * (input[end + k] - input[start + k]);
    }
    if (inside) for (let k = 0; k < 3; k++) output[written++] = input[end + k];
  }
  return written / 3;
}

let sortKeys32 = new Uint32Array(0);
let sortKeys64 = new Float64Array(0);

/**
 * Writes 0..count-1 to `order`, sorted by the non-negative integers values[i * stride], ties by index.
 * Each value and its index share one key for a native typed sort, which is several times faster than
 * a comparator. Keys fit 32 bits when the value range is small enough, else 53 bits.
 */
export function sortIndices(values, stride, count, order) {
  if (count < 2) {
    if (count) order[0] = 0;
    return;
  }
  let low = values[0], high = low;
  for (let i = stride; i < count * stride; i += stride) {
    const value = values[i];
    if (value < low) low = value;
    else if (value > high) high = value;
  }
  const bits = 32 - Math.clz32(count - 1);
  const scale = 2 ** bits;
  if (high - low < 2 ** (32 - bits)) {
    if (sortKeys32.length < count) sortKeys32 = new Uint32Array(count * 2);
    for (let i = 0; i < count; i++) sortKeys32[i] = (values[i * stride] - low) * scale + i;
    const keys = sortKeys32.subarray(0, count).sort();
    const mask = scale - 1;
    for (let p = 0; p < count; p++) order[p] = keys[p] & mask;
  } else if ((high - low) * scale < 2 ** 53) {
    if (sortKeys64.length < count) sortKeys64 = new Float64Array(count * 2);
    for (let i = 0; i < count; i++) sortKeys64[i] = (values[i * stride] - low) * scale + i;
    const keys = sortKeys64.subarray(0, count).sort();
    for (let p = 0; p < count; p++) order[p] = keys[p] - Math.floor(keys[p] / scale) * scale;
  } else {
    for (let i = 0; i < count; i++) order[i] = i;
    order.subarray(0, count).sort((a, b) => values[a * stride] - values[b * stride] || a - b);
  }
}

// The same inside test as clipPolygon, for a polygon an earlier cell side already clipped. When every
// vertex passes, clipPolygon would only copy the polygon, so the caller keeps the polygon it has.
function insidePlane(points, count, axis, plane, direction) {
  for (let i = axis; i < count * 3; i += 3) if (!(direction * (points[i] - plane) >= 0)) return false;
  return true;
}

/**
 * Sets contained[i] = 1 for each box that lies entirely inside another box of the list, in both its
 * [bottom, top] height span and its packed sub-cell footprint. No two boxes in a list are equal.
 * Dense prop columns hold thousands of boxes, so long lists visit each box as a container instead:
 * it can only hold boxes that start inside its own height span. A box already inside another adds
 * nothing (its container holds everything it holds), so it is not visited at all.
 */
export function markContainedBoxes(spans, footprints, count, contained, byBottom = new Int32Array(count)) {
  contained.fill(0, 0, count);
  if (count < CONTAINMENT_INDEX_MIN) {
    for (let i = 0; i < count; i++) {
      const bottom = spans[i * 2], top = spans[i * 2 + 1], inner = footprints[i];
      for (let j = 0; j < count; j++) {
        if (i === j || spans[j * 2] > bottom || spans[j * 2 + 1] < top) continue;
        if (containsFootprint(footprints[j], inner)) {
          contained[i] = 1;
          break;
        }
      }
    }
    return;
  }
  sortIndices(spans, 2, count, byBottom);
  let runStart = 0;
  for (let q = 0; q < count; q++) {
    const outer = byBottom[q];
    const bottom = spans[outer * 2];
    if (bottom !== spans[byBottom[runStart] * 2]) runStart = q;
    if (contained[outer]) continue;
    const top = spans[outer * 2 + 1], footprint = footprints[outer];
    for (let p = runStart; p < count; p++) {
      const inner = byBottom[p];
      if (spans[inner * 2] >= top) break;
      if (inner === outer || contained[inner] || spans[inner * 2 + 1] > top) continue;
      if (containsFootprint(footprint, footprints[inner])) contained[inner] = 1;
    }
  }
}

function growTyped(array) {
  const grown = new array.constructor(array.length * 2);
  grown.set(array);
  return grown;
}

function containsFootprint(outer, inner) {
  return (outer & 0xff) <= (inner & 0xff)
    && ((outer >>> 8) & 0xff) >= ((inner >>> 8) & 0xff)
    && ((outer >>> 16) & 0xff) <= ((inner >>> 16) & 0xff)
    && (outer >>> 24) >= (inner >>> 24);
}

// Boxes are built from the packed grid on demand and kept in a small direct-mapped cache, so a query hands out the
// same object for a solid it saw recently (wall scans skip solids they already tested by identity; a box rebuilt after
// eviction only repeats a span, which merges away). Caching every box ever touched held most of a big map's solids
// as objects once bots and navigation had swept it: over 100 MB on Train.
const BOX_CACHE_SIZE = 1 << 16;

function buildGridQuery(gridData) {
  const { startX, startZ, width, depth, lowY, height, columnKeys, offsets, solidBounds, solidXY } = gridData;
  const landingSurfaces = gridData.landingSurfaces ?? [];
  const numCols = columnKeys.length;
  const numSolids = solidBounds.length >> 1;
  const useFlat = width * depth <= MAX_FLAT_GRID_CELLS;
  let flatLookup = null;
  let mapLookup = null;
  if (useFlat) {
    flatLookup = new Int32Array(width * depth);
    flatLookup.fill(-1);
    for (let i = 0; i < numCols; i++) flatLookup[columnKeys[i]] = i;
  } else {
    mapLookup = new Map();
    for (let i = 0; i < numCols; i++) mapLookup.set(columnKeys[i], i);
  }
  const boxKeys = new Int32Array(Math.min(BOX_CACHE_SIZE, Math.max(1, numSolids))).fill(-1);
  const boxCache = new Array(boxKeys.length);
  const boxMask = boxKeys.length === BOX_CACHE_SIZE ? BOX_CACHE_SIZE - 1 : -1;
  const invSub = CELL / SUB_MAX;
  let allSolids = null;

  function boxAt(i, cellMinX, cellMinZ) {
    const slot = boxMask < 0 ? i : i & boxMask;
    let box = boxKeys[slot] === i ? boxCache[slot] : null;
    if (!box) {
      const bottom = solidBounds[i * 2];
      const top = solidBounds[i * 2 + 1];
      const h = (top - bottom) * height;
      const xy = solidXY ? solidXY[i] : 0xff00ff00;
      const minX = cellMinX + (xy & 0xff) * invSub;
      const maxX = cellMinX + ((xy >>> 8) & 0xff) * invSub;
      const minZ = cellMinZ + ((xy >>> 16) & 0xff) * invSub;
      const maxZ = cellMinZ + ((xy >>> 24) & 0xff) * invSub;
      box = {
        x: (minX + maxX) * 0.5,
        y: lowY + top * height - h * 0.5,
        z: (minZ + maxZ) * 0.5,
        w: Math.max(MIN_CLIP_SPAN, maxX - minX),
        h,
        d: Math.max(MIN_CLIP_SPAN, maxZ - minZ),
      };
      boxKeys[slot] = i;
      boxCache[slot] = box;
    }
    return box;
  }

  function materializeSolids() {
    if (allSolids) return allSolids;
    const out = new Array(numSolids);
    for (let c = 0; c < numCols; c++) {
      const key = columnKeys[c];
      const col = key % width;
      const row = Math.floor(key / width);
      const cellMinX = startX + col * CELL;
      const cellMinZ = startZ + row * CELL;
      const end = offsets[c + 1];
      for (let i = offsets[c]; i < end; i++) out[i] = boxAt(i, cellMinX, cellMinZ);
    }
    for (const surface of landingSurfaces) out.push(surface);
    allSolids = out;
    return allSolids;
  }

  function nearbySolids(x, z, radius, minY = -Infinity, maxY = Infinity, limit = Infinity) {
    if (limit <= 0) return [];
    const fromX = Math.max(0, Math.floor((x - radius - startX) / CELL));
    const toX = Math.min(width - 1, Math.floor((x + radius - startX) / CELL));
    const fromZ = Math.max(0, Math.floor((z - radius - startZ) / CELL));
    const toZ = Math.min(depth - 1, Math.floor((z + radius - startZ) / CELL));
    const nearby = [];
    for (let row = fromZ; row <= toZ; row++) {
      const rowBase = row * width;
      const cellMinZ = startZ + row * CELL;
      for (let col = fromX; col <= toX; col++) {
        const idx = useFlat ? flatLookup[rowBase + col] : (mapLookup.get(rowBase + col) ?? -1);
        if (idx < 0) continue;
        const cellMinX = startX + col * CELL;
        const end = offsets[idx + 1];
        for (let i = offsets[idx]; i < end; i++) {
          const bottom = solidBounds[i * 2];
          const top = solidBounds[i * 2 + 1];
          if (lowY + top * height < minY || lowY + bottom * height > maxY) continue;
          nearby.push(boxAt(i, cellMinX, cellMinZ));
          if (nearby.length >= limit) return nearby;
        }
      }
    }
    for (const surface of landingSurfaces) {
      if (surface.y < minY || surface.y > maxY ||
          Math.abs(x - surface.x) > radius + surface.w / 2 ||
          Math.abs(z - surface.z) > radius + surface.d / 2) continue;
      nearby.push(surface);
      if (nearby.length >= limit) break;
    }
    return nearby;
  }

  return { materializeSolids, nearbySolids, gridData };
}

function collisionGrid(meshes, csMap) {
  // Keep CS treads and their risers on the same vertical grid. Inflating a riser
  // above its tread can turn a legal 18-unit step into a wall.
  const height = csMap ? CS_HEIGHT : HEIGHT;
  const solidTop = csMap ? Math.round : Math.ceil;
  const landingSurfaces = [];
  const world = new Box3();
  for (const mesh of meshes) world.union(mesh.bounds);
  const startX = Math.floor(world.min.x / CELL) * CELL;
  const startZ = Math.floor(world.min.z / CELL) * CELL;
  const width = Math.floor((world.max.x - startX) / CELL) + 1;
  const depth = Math.floor((world.max.z - startZ) / CELL) + 1;
  const lowY = Math.floor(world.min.y / height) * height - height;
  const highY = Math.ceil(world.max.y / height) * height + height;
  const heightStride = Math.ceil((highY - lowY) / height) + 2;
  // Raster hits stay in typed pages until the column is merged, chained from
  // the column's newest hit. Occupied columns get slots in first-hit order;
  // a flat cell-to-slot table replaces a Map lookup for every rasterized cell
  // when the grid is no larger than the one buildGridQuery allocates anyway.
  const slotOfCell = width * depth <= MAX_FLAT_GRID_CELLS ? new Int32Array(width * depth) : null;
  const slotOfKey = slotOfCell ? null : new Map();
  let slotKeys = new Float64Array(1024);
  let slotHeads = new Int32Array(1024);
  let slotCounts = new Int32Array(1024);
  let occupied = 0;
  const IntervalPage = heightStride ** 2 <= 2 ** 32 ? Uint32Array : Float64Array;
  const pages = [];
  let intervalCount = 0;
  const vector = new Vector3();
  const triangle = new Float64Array(9);
  const polygon = new Float64Array(24);
  const scratch = new Float64Array(24);
  const spanMin = new Float64Array(3);
  const spanMax = new Float64Array(3);
  const spanStep = new Float64Array(3);
  const halfCell = CELL * 0.5;
  const invCell = 1 / CELL;
  const invHeight = 1 / height;
  let vertices = new Float64Array(0);
  let cellVisits = 0;

  for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
    const { geometry, transform, openParts, landOnTop } = meshes[mIdx];
    const position = geometry.attributes.position;
    const index = geometry.index;
    const indexArray = index && !index.isInterleavedBufferAttribute ? index.array : null;
    const count = index?.count ?? position.count;
    const needed = position.count * 3;
    if (vertices.length < needed) vertices = new Float64Array(needed);
    // Prepared CS maps share one vertex buffer between many meshes that each index a small part
    // of it (Mirage indexes 1.1 M of 21 M shared vertices), so only the indexed range is moved.
    let firstVertex = 0, lastVertex = position.count - 1;
    if (indexArray) {
      firstVertex = position.count;
      lastVertex = -1;
      for (let i = 0; i < count; i++) {
        const v = indexArray[i];
        if (v < firstVertex) firstVertex = v;
        if (v > lastVertex) lastVertex = v;
      }
    }
    const te = transform.elements;
    const m0 = te[0], m1 = te[1], m2 = te[2];
    const m4 = te[4], m5 = te[5], m6 = te[6];
    const m8 = te[8], m9 = te[9], m10 = te[10];
    const m12 = te[12], m13 = te[13], m14 = te[14];
    if (!position.isInterleavedBufferAttribute && position.itemSize === 3 && position.array instanceof Float32Array) {
      const src = position.array;
      for (let i = firstVertex * 3, end = (lastVertex + 1) * 3; i < end; i += 3) {
        const vx = src[i], vy = src[i + 1], vz = src[i + 2];
        vertices[i] = m0 * vx + m4 * vy + m8 * vz + m12;
        vertices[i + 1] = m1 * vx + m5 * vy + m9 * vz + m13;
        vertices[i + 2] = m2 * vx + m6 * vy + m10 * vz + m14;
      }
    } else {
      for (let i = firstVertex; i <= lastVertex; i++) {
        vector.fromBufferAttribute(position, i).applyMatrix4(transform);
        const o = i * 3;
        vertices[o] = vector.x; vertices[o + 1] = vector.y; vertices[o + 2] = vector.z;
      }
    }

    for (let i = 0; i + 2 < count; i += 3) {
      const a = (indexArray ? indexArray[i] : index ? index.getX(i) : i) * 3;
      const b = (indexArray ? indexArray[i + 1] : index ? index.getX(i + 1) : i + 1) * 3;
      const c = (indexArray ? indexArray[i + 2] : index ? index.getX(i + 2) : i + 2) * 3;
      const ax = vertices[a], ay = vertices[a + 1], az = vertices[a + 2];
      const bx = vertices[b], by = vertices[b + 1], bz = vertices[b + 2];
      const cx = vertices[c], cy = vertices[c + 1], cz = vertices[c + 2];
      const triMinY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
      const triMaxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
      const minY = triMinY > lowY ? triMinY : lowY;
      const maxY = triMaxY < highY ? triMaxY : highY;
      if (!Number.isFinite(ax + ay + az + bx + by + bz + cx + cy + cz) || minY > maxY) continue;

      const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
      const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
      const minZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
      const maxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
      if (openParts) {
        if (openParts.some(({ min, max }) => minX >= min.x && maxX <= max.x && triMinY >= min.y && triMaxY <= max.y &&
            minZ >= min.z && maxZ <= max.z)) {
          const area = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
          if (landOnTop && triMaxY - triMinY <= EPSILON && area > EPSILON) {
            landingSurfaces.push({
              x: (minX + maxX) / 2, y: ay, z: (minZ + maxZ) / 2,
              w: maxX - minX, h: 0, d: maxZ - minZ,
              landingEdges: [landingEdge(ax, az, bx, bz), landingEdge(bx, bz, cx, cz), landingEdge(cx, cz, ax, az)],
            });
          }
          continue;
        }
      }
      let fromX = Math.floor((minX - startX) * invCell);
      if (fromX < 0) fromX = 0;
      let toX = Math.floor((maxX - startX - EPSILON) * invCell);
      if (toX < fromX) toX = fromX;
      if (toX >= width) toX = width - 1;
      let fromZ = Math.floor((minZ - startZ) * invCell);
      if (fromZ < 0) fromZ = 0;
      let toZ = Math.floor((maxZ - startZ - EPSILON) * invCell);
      if (toZ < fromZ) toZ = fromZ;
      if (toZ >= depth) toZ = depth - 1;

      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const normalSquared = nx * nx + ny * ny + nz * nz;
      if (normalSquared < EPSILON * EPSILON) continue;
      const walkableAngle = ny * ny >= normalSquared * 0.54;

      // Inline projected edges (zero allocations per triangle)
      const edxA = bx - ax, edzA = bz - az, ebiasA = edzA * ax - edxA * az;
      const otherA = edxA * cz - edzA * cx + ebiasA;
      const reachA = (Math.abs(edxA) + Math.abs(edzA)) * halfCell + EPSILON;
      const eminA = (otherA < 0 ? otherA : 0) - reachA, emaxA = (otherA > 0 ? otherA : 0) + reachA;

      const edxB = cx - bx, edzB = cz - bz, ebiasB = edzB * bx - edxB * bz;
      const otherB = edxB * az - edzB * ax + ebiasB;
      const reachB = (Math.abs(edxB) + Math.abs(edzB)) * halfCell + EPSILON;
      const eminB = (otherB < 0 ? otherB : 0) - reachB, emaxB = (otherB > 0 ? otherB : 0) + reachB;

      const edxC = ax - cx, edzC = az - cz, ebiasC = edzC * cx - edxC * cz;
      const otherC = edxC * bz - edzC * bx + ebiasC;
      const reachC = (Math.abs(edxC) + Math.abs(edzC)) * halfCell + EPSILON;
      const eminC = (otherC < 0 ? otherC : 0) - reachC, emaxC = (otherC > 0 ? otherC : 0) + reachC;

      let spanCount = 0;
      if (toX - fromX > 4 && toZ - fromZ > 4) {
        const firstZ = startZ + (fromZ + 0.5) * CELL;
        if (Math.abs(edzA) >= EPSILON * Math.max(1, Math.abs(edxA))) {
          const orig = edxA * firstZ + ebiasA;
          const s1 = ((orig - eminA) / edzA - startX) * invCell - 0.5;
          const s2 = ((orig - emaxA) / edzA - startX) * invCell - 0.5;
          spanMin[spanCount] = s1 < s2 ? s1 : s2; spanMax[spanCount] = s1 > s2 ? s1 : s2; spanStep[spanCount++] = edxA / edzA;
        }
        if (Math.abs(edzB) >= EPSILON * Math.max(1, Math.abs(edxB))) {
          const orig = edxB * firstZ + ebiasB;
          const s1 = ((orig - eminB) / edzB - startX) * invCell - 0.5;
          const s2 = ((orig - emaxB) / edzB - startX) * invCell - 0.5;
          spanMin[spanCount] = s1 < s2 ? s1 : s2; spanMax[spanCount] = s1 > s2 ? s1 : s2; spanStep[spanCount++] = edxB / edzB;
        }
        if (Math.abs(edzC) >= EPSILON * Math.max(1, Math.abs(edxC))) {
          const orig = edxC * firstZ + ebiasC;
          const s1 = ((orig - eminC) / edzC - startX) * invCell - 0.5;
          const s2 = ((orig - emaxC) / edzC - startX) * invCell - 0.5;
          spanMin[spanCount] = s1 < s2 ? s1 : s2; spanMax[spanCount] = s1 > s2 ? s1 : s2; spanStep[spanCount++] = edxC / edzC;
        }
      }

      const lower = Math.floor((minY - lowY) * invHeight + EPSILON);
      const upper = Math.max(lower + 1, solidTop((maxY - lowY) * invHeight - EPSILON));
      triangle[0] = ax; triangle[1] = ay; triangle[2] = az;
      triangle[3] = bx; triangle[4] = by; triangle[5] = bz;
      triangle[6] = cx; triangle[7] = cy; triangle[8] = cz;

      const invNy = walkableAngle ? 1 / ny : 0;
      for (let row = fromZ; row <= toZ; row++) {
        const cellMinZ = startZ + row * CELL;
        const cellMaxZ = cellMinZ + CELL;
        const z = cellMinZ + halfCell;
        let first = fromX, last = toX;
        if (spanCount) {
          const dr = row - fromZ;
          for (let s = 0; s < spanCount; s++) {
            const shift = dr * spanStep[s];
            const lo = Math.ceil(spanMin[s] + shift - EPSILON);
            const hi = Math.floor(spanMax[s] + shift + EPSILON);
            if (lo > first) first = lo;
            if (hi < last) last = hi;
          }
        }
        if (last < first) continue;
        cellVisits += last - first + 1;
        if (cellVisits > TRIANGLE_CELL_LIMIT) throw new Error('This scene is too detailed to derive movement collision. Choose a compact scene or supply a collision manifest.');
        const rowBase = row * width;
        const zA = edxA * z + ebiasA;
        const zB = edxB * z + ebiasB;
        const zC = edxC * z + ebiasC;
        for (let col = first; col <= last; col++) {
          const cellMinX = startX + col * CELL;
          const cellMaxX = cellMinX + CELL;
          const x = cellMinX + halfCell;
          const sA = zA - edzA * x;
          if (sA < eminA || sA > emaxA) continue;
          const sB = zB - edzB * x;
          if (sB < eminB || sB > emaxB) continue;
          const sC = zC - edzC * x;
          if (sC < eminC || sC > emaxC) continue;

          // Fast-path interior cells of a large flat walkable floor: if all 4 corners
          // of this cell are strictly inside the triangle, its footprint is the full cell.
          let x0q = 0, x1q = SUB_MAX, z0q = 0, z1q = SUB_MAX;
          let bottom = lower;
          let top = upper;
          let fullCell = false;
          if (walkableAngle && fromX < col && col < toX && fromZ < row && row < toZ) {
            // Check whether the cell lies fully inside the triangle by checking edge signs against opposite side.
            const insideA = otherA >= 0 ? sA >= reachA : sA <= -reachA;
            const insideB = otherB >= 0 ? sB >= reachB : sB <= -reachB;
            const insideC = otherC >= 0 ? sC >= reachC : sC <= -reachC;
            fullCell = insideA && insideB && insideC;
          }
          if (fullCell) {
            const y = ay - (nx * (x - ax) + nz * (z - az)) * invNy;
            const surface = y < minY ? minY : (y > maxY ? maxY : y);
            top = Math.round((surface - lowY) * invHeight);
            bottom = top - 1;
          } else {
            // Clip the triangle to this cell in XZ so box edges, crate tops, and walls
            // never swell out to fill the entire cell into empty air!
            // A side the whole triangle is already inside leaves it unchanged, so that
            // test uses the triangle's bounds; most detailed props sit inside one cell.
            const half = halfCell + EPSILON;
            const left = x - half, right = x + half, near = z - half, far = z + half;
            let points = triangle;
            let cnt = 3;
            if (minX < left) {
              cnt = clipPolygon(points, polygon, cnt, 0, left, 1);
              if (!cnt) continue;
              points = polygon;
            }
            if (points === triangle ? maxX > right : !insidePlane(points, cnt, 0, right, -1)) {
              const clipped = points === polygon ? scratch : polygon;
              cnt = clipPolygon(points, clipped, cnt, 0, right, -1);
              if (!cnt) continue;
              points = clipped;
            }
            if (points === triangle ? minZ < near : !insidePlane(points, cnt, 2, near, 1)) {
              const clipped = points === polygon ? scratch : polygon;
              cnt = clipPolygon(points, clipped, cnt, 2, near, 1);
              if (!cnt) continue;
              points = clipped;
            }
            if (points === triangle ? maxZ > far : !insidePlane(points, cnt, 2, far, -1)) {
              const clipped = points === polygon ? scratch : polygon;
              cnt = clipPolygon(points, clipped, cnt, 2, far, -1);
              if (!cnt) continue;
              points = clipped;
            }
            let cMinX = minX, cMaxX = maxX;
            let cMinY = triMinY, cMaxY = triMaxY;
            let cMinZ = minZ, cMaxZ = maxZ;
            if (points !== triangle) {
              cMinX = Infinity; cMaxX = -Infinity;
              cMinY = Infinity; cMaxY = -Infinity;
              cMinZ = Infinity; cMaxZ = -Infinity;
              for (let k = 0; k < cnt; k++) {
                const o = k * 3;
                const sx = points[o], sy = points[o + 1], sz = points[o + 2];
                if (sx < cMinX) cMinX = sx;
                if (sx > cMaxX) cMaxX = sx;
                if (sy < cMinY) cMinY = sy;
                if (sy > cMaxY) cMaxY = sy;
                if (sz < cMinZ) cMinZ = sz;
                if (sz > cMaxZ) cMaxZ = sz;
              }
            }
            if (cMaxY < lowY || cMinY > highY) continue;
            // Skip grazing hairlines (< 2 mm) on a cell border except for exact vertical faces inside the cell.
            const spanX = cMaxX - cMinX;
            const spanZ = cMaxZ - cMinZ;
            if (walkableAngle) {
              if (spanX < MIN_CLIP_SPAN || spanZ < MIN_CLIP_SPAN) continue;
              const cx = (cMinX + cMaxX) * 0.5;
              const cz = (cMinZ + cMaxZ) * 0.5;
              const y = ay - (nx * (cx - ax) + nz * (cz - az)) * invNy;
              const surface = y < minY ? minY : (y > maxY ? maxY : y);
              top = Math.round((surface - lowY) * invHeight);
              bottom = top - 1;
            } else {
              if (spanX < MIN_CLIP_SPAN && spanZ < MIN_CLIP_SPAN) continue;
              // Skip a face lying strictly on a cell boundary whose outward span is 0 unless it's a thin wall.
              if (cMaxX <= cellMinX + 0.0005 || cMinX >= cellMaxX - 0.0005 ||
                  cMaxZ <= cellMinZ + 0.0005 || cMinZ >= cellMaxZ - 0.0005) {
                if (spanX < MIN_CLIP_SPAN && spanZ < MIN_CLIP_SPAN) continue;
              }
              bottom = Math.min(upper - 1, Math.max(lower, Math.floor((cMinY - lowY) * invHeight + EPSILON)));
              top = Math.min(upper, Math.max(bottom + 1, solidTop((cMaxY - lowY) * invHeight - EPSILON)));
            }
            x0q = Math.max(0, Math.min(SUB_MAX, Math.floor((cMinX - cellMinX) * invCell * SUB_MAX)));
            x1q = Math.max(x0q, Math.min(SUB_MAX, Math.ceil((cMaxX - cellMinX) * invCell * SUB_MAX)));
            z0q = Math.max(0, Math.min(SUB_MAX, Math.floor((cMinZ - cellMinZ) * invCell * SUB_MAX)));
            z1q = Math.max(z0q, Math.min(SUB_MAX, Math.ceil((cMaxZ - cellMinZ) * invCell * SUB_MAX)));
            if (x1q === x0q) {
              if (x1q < SUB_MAX) x1q++; else x0q--;
            }
            if (z1q === z0q) {
              if (z1q < SUB_MAX) z1q++; else z0q--;
            }
          }
          const xyPacked = (x0q | (x1q << 8) | (z0q << 16) | (z1q << 24)) >>> 0;
          const key = rowBase + col;
          const encoded = bottom * heightStride + top;
          let slot = slotOfCell ? slotOfCell[key] - 1 : (slotOfKey.get(key) ?? -1);
          if (slot < 0) {
            if (occupied >= MAX_OCCUPIED_COLUMNS) {
              throw new Error('The scene has too many occupied collision cells. Supply a collision manifest.');
            }
            if (occupied === slotKeys.length) {
              slotKeys = growTyped(slotKeys);
              slotHeads = growTyped(slotHeads);
              slotCounts = growTyped(slotCounts);
            }
            slot = occupied++;
            slotKeys[slot] = key;
            if (slotOfCell) slotOfCell[key] = slot + 1;
            else slotOfKey.set(key, slot);
          }
          const head = slotHeads[slot];
          const count = slotCounts[slot];
          if (count <= INTERVAL_SCAN_LIMIT) {
            let ref = head;
            while (ref) {
              const page = pages[ref >>> INTERVAL_PAGE_SHIFT];
              const offset = (ref & INTERVAL_PAGE_MASK) * 3;
              if (page[offset] === encoded && page[offset + 1] === xyPacked) break;
              ref = page[offset + 2];
            }
            if (ref) continue;
          }
          const ref = ++intervalCount;
          const pageIndex = ref >>> INTERVAL_PAGE_SHIFT;
          const page = pages[pageIndex] ?? (pages[pageIndex] = new IntervalPage(INTERVAL_PAGE_SIZE * 3));
          const offset = (ref & INTERVAL_PAGE_MASK) * 3;
          page[offset] = encoded;
          page[offset + 1] = xyPacked;
          page[offset + 2] = head;
          slotHeads[slot] = ref;
          slotCounts[slot] = count + 1;
        }
      }
    }
  }

  const numCols = occupied;
  const columnKeys = slotKeys.slice(0, numCols);
  const offsets = new Uint32Array(numCols + 1);
  let capacity = Math.max(1024, numCols * 2);
  let solidBounds = new Int32Array(capacity * 2);
  let solidXY = new Uint32Array(capacity);
  let solidCount = 0;

  function appendSolid(bottom, top, xyPacked) {
    if (solidCount >= capacity) {
      capacity *= 2;
      const grownBounds = new Int32Array(capacity * 2);
      grownBounds.set(solidBounds);
      solidBounds = grownBounds;
      const grownXY = new Uint32Array(capacity);
      grownXY.set(solidXY);
      solidXY = grownXY;
    }
    const o = solidCount * 2;
    solidBounds[o] = bottom;
    solidBounds[o + 1] = top;
    solidXY[solidCount] = xyPacked;
    solidCount++;
  }

  // Per-column scratch: [bottom, top] spans and footprints of the slab and wall
  // boxes, then of the merged boxes, sized for the longest column so far.
  let listCapacity = 0;
  let slabSpans, slabXY, wallSpans, wallXY, mergedSpans, mergedXY, order, contained;
  function reserveLists(count) {
    if (count <= listCapacity) return;
    listCapacity = Math.max(64, count * 2);
    slabSpans = new Int32Array(listCapacity * 2);
    slabXY = new Uint32Array(listCapacity);
    wallSpans = new Int32Array(listCapacity * 2);
    wallXY = new Uint32Array(listCapacity);
    mergedSpans = new Int32Array(listCapacity * 2);
    mergedXY = new Uint32Array(listCapacity);
    order = new Int32Array(listCapacity);
    contained = new Uint8Array(listCapacity);
  }

  // Order boxes by footprint, then by bottom: the short runs that share a
  // footprint are insertion-sorted by bottom. The tops of boxes sharing a bottom
  // can stay in any order: the merge below takes the highest of them either way.
  function sortByFootprint(spans, footprints, count) {
    sortIndices(footprints, 1, count, order);
    let run = 0;
    for (let i = 1; i <= count; i++) {
      if (i < count && footprints[order[i]] === footprints[order[run]]) continue;
      for (let a = run + 1; a < i; a++) {
        const item = order[a];
        const bottom = spans[item * 2];
        let b = a - 1;
        while (b >= run && spans[order[b] * 2] > bottom) {
          order[b + 1] = order[b];
          b--;
        }
        order[b + 1] = item;
      }
      run = i;
    }
  }

  function mergeIntervalList(spans, footprints, count) {
    if (!count) return;
    if (count === 1) {
      appendSolid(spans[0], spans[1], footprints[0]);
      return;
    }
    // Compact duplicates and vertical joins without pulling an overhead
    // face down into a path beside a narrower wall.
    sortByFootprint(spans, footprints, count);
    let merged = 0;
    let low = spans[order[0] * 2];
    let high = spans[order[0] * 2 + 1];
    let footprint = footprints[order[0]];
    for (let k = 1; k < count; k++) {
      const item = order[k];
      if (footprints[item] !== footprint || spans[item * 2] > high) {
        mergedSpans[merged * 2] = low;
        mergedSpans[merged * 2 + 1] = high;
        mergedXY[merged++] = footprint;
        low = spans[item * 2];
        high = spans[item * 2 + 1];
        footprint = footprints[item];
      } else if (spans[item * 2 + 1] > high) {
        high = spans[item * 2 + 1];
      }
    }
    mergedSpans[merged * 2] = low;
    mergedSpans[merged * 2 + 1] = high;
    mergedXY[merged++] = footprint;

    // Overlapping render meshes often contribute extra boxes entirely inside
    // another solid. Skip them so each physics query visits fewer boxes.
    markContainedBoxes(mergedSpans, mergedXY, merged, contained, order);
    for (let i = 0; i < merged; i++) {
      if (!contained[i]) appendSolid(mergedSpans[i * 2], mergedSpans[i * 2 + 1], mergedXY[i]);
    }
  }

  for (let slot = 0; slot < numCols; slot++) {
    offsets[slot] = solidCount;
    reserveLists(slotCounts[slot]);
    let slabs = 0;
    let walls = 0;
    let ref = slotHeads[slot];
    while (ref) {
      const page = pages[ref >>> INTERVAL_PAGE_SHIFT];
      const offset = (ref & INTERVAL_PAGE_MASK) * 3;
      const encoded = page[offset];
      const bottom = Math.floor(encoded / heightStride);
      const top = encoded % heightStride;
      if (top - bottom <= 1) {
        slabSpans[slabs * 2] = bottom;
        slabSpans[slabs * 2 + 1] = top;
        slabXY[slabs++] = page[offset + 1];
      } else {
        wallSpans[walls * 2] = bottom;
        wallSpans[walls * 2 + 1] = top;
        wallXY[walls++] = page[offset + 1];
      }
      ref = page[offset + 2];
    }
    mergeIntervalList(slabSpans, slabXY, slabs);
    mergeIntervalList(wallSpans, wallXY, walls);
  }
  offsets[numCols] = solidCount;
  pages.length = 0;

  const trimmedBounds = solidBounds.slice(0, solidCount * 2);
  const trimmedXY = solidXY.slice(0, solidCount);
  return buildGridQuery({ startX, startZ, width, depth, lowY, height, columnKeys, offsets,
    solidBounds: trimmedBounds, solidXY: trimmedXY, landingSurfaces });
}

function findStandingHeight(x, z, expectedY, below, above, nearbySolids) {
  const neighbors = nearbySolids(x, z, PLAYER_RADIUS, expectedY - below, expectedY + above + STAND_HEIGHT)
    .filter(box => Math.abs(x - box.x) < box.w / 2 + PLAYER_RADIUS - EPSILON &&
                   Math.abs(z - box.z) < box.d / 2 + PLAYER_RADIUS - EPSILON);
  const minY = expectedY - below - EPSILON;
  const maxY = expectedY + above + EPSILON;
  const heights = neighbors.map(box => box.y + box.h / 2).filter(y => y >= minY && y <= maxY)
    .sort((a, b) => Math.abs(a - expectedY) - Math.abs(b - expectedY));
  return heights.find(y => !neighbors.some(box => box.y + box.h / 2 > y + EPSILON &&
                                                box.y - box.h / 2 < y + STAND_HEIGHT - EPSILON));
}

export function resolveTeamSpawns(teams, nearbySolids) {
  if (!teams || !nearbySolids) return undefined;
  const resolve = side => {
    const positions = [];
    for (const point of teams[side]) {
      const y = findStandingHeight(point.x, point.z, point.y, 1.3, MOVEMENT.stepHeight, nearbySolids);
      if (y === undefined || positions.some(other => Math.hypot(other.x - point.x, other.z - point.z) < PLAYER_RADIUS * 2)) continue;
      positions.push({ ...point, y, pitch: 0 });
      if (positions.length === 5) break;
    }
    return positions;
  };
  const t = resolve('t'), ct = resolve('ct');
  return t.length === 5 && ct.length === 5 ? { t, ct } : undefined;
}

function pickSpawn(markers, nearbySolids, { radii = [0, 1, 2, 4, 7, 11], floorDepth = 1.3, allowPosition } = {}) {
  for (const mark of markers.slice(0, 10)) {
    let preferred;
    let score = -Infinity;
    for (const radius of radii) {
      const samples = radius === 0 ? 1 : 12;
      for (let index = 0; index < samples; index++) {
        const angle = 2 * Math.PI * index / samples;
        const x = mark.x + Math.cos(angle) * radius;
        const z = mark.z + Math.sin(angle) * radius;
        if (allowPosition && !allowPosition(x, z)) continue;
        const y = findStandingHeight(x, z, mark.y, floorDepth, MOVEMENT.stepHeight, nearbySolids);
        if (y === undefined) continue;
        for (let heading = 0; heading < 8; heading++) {
          const yaw = heading * Math.PI / 4;
          let nextY = y;
          let runway = 0;
          for (const distance of [0.5, 1, 2, 3, 4, 6, 8, 10, 12, 15]) {
            const height = findStandingHeight(x - Math.sin(yaw) * distance, z - Math.cos(yaw) * distance,
              nextY, MOVEMENT.stepHeight * 1.5, MOVEMENT.stepHeight, nearbySolids);
            if (height === undefined) break;
            nextY = height;
            runway = distance;
          }
          const nextScore = runway - radius * 0.45;
          if (nextScore > score) {
            score = nextScore;
            preferred = { x, y, z, yaw: yaw <= Math.PI ? yaw : yaw - 2 * Math.PI, pitch: 0 };
          }
        }
      }
      if (score >= 12) break;
    }
    if (preferred && score >= 1) return preferred;
  }
  return null;
}

function pickCheckpoints(markers, nearbySolids, spawn, authored, reachable) {
  const checkpoints = [{ ...spawn, id: 'spawn', name: authored.find(p => p.id === 'spawn')?.name ?? 'Spawn',
    description: 'Return to the start of the map.' }, ...authored.filter(p => p.id !== 'spawn')];
  // Keep IDs from older takes and preferences. An inferred floor has no authored location name.
  const fallbackIds = ['mid', 'site-a', 'site-b', 'upper', 'flank']
    .filter(id => !checkpoints.some(point => point.id === id));
  if (reachable) {
    // Large background floors can be disconnected from both teams. Never
    // seed the navigation graph there or assign a missing site to scenery.
    const pool = reachable.filter(p => p.neighbors >= 4);
    for (const [index, id] of ['mid', 'upper', 'flank'].entries()) {
      if (!fallbackIds.includes(id)) continue;
      let best, separation = 14;
      for (const point of pool) {
        const distance = Math.min(...checkpoints.map(cp => Math.hypot(point.x - cp.x, point.z - cp.z)));
        if (distance > separation) { best = point; separation = distance; }
      }
      if (!best) break;
      const candidate = pickSpawn([best], nearbySolids, { radii: [0], floorDepth: 0.2 });
      pool.splice(pool.indexOf(best), 1);
      if (candidate) checkpoints.push({ ...candidate, id, name: `Practice spot ${index + 1}`,
        description: 'Start here to practice movement.' });
    }
    return checkpoints;
  }
  let count = 0;
  for (const mark of markers.slice(0, 60)) {
    if (count >= fallbackIds.length) break;
    if (checkpoints.some(other => Math.hypot(mark.x - other.x, mark.z - other.z) < 16)) continue;
    const candidate = pickSpawn([mark], nearbySolids, {
      allowPosition: (x, z) => !checkpoints.some(other => Math.hypot(x - other.x, z - other.z) < 14),
    });
    if (!candidate) continue;
    checkpoints.push({ ...candidate, id: fallbackIds[count], name: `Practice spot ${count + 1}`,
      description: 'Start here to practice movement.' });
    count++;
  }
  return checkpoints;
}

let floorCandidates = new Float64Array(64);
let bodyTops = new Float64Array(64);
let bodyBottoms = new Float64Array(64);
let bodyNear = new Uint8Array(64);

function findWalkableFloor(x, z, expectedY, below, above, nearbySolids) {
  const stepMax = MOVEMENT.stepHeight + 0.02;
  const solids = nearbySolids(x, z, PLAYER_RADIUS + 0.06, expectedY - below - 0.2, expectedY + above + STAND_HEIGHT + 0.2);
  if (!solids.length) return undefined;
  const minY = expectedY - below - EPSILON;
  const maxY = expectedY + above + EPSILON;
  const bodyRadius = PLAYER_RADIUS - 0.02;
  if (floorCandidates.length < solids.length) {
    floorCandidates = new Float64Array(solids.length * 2);
    bodyTops = new Float64Array(solids.length * 2);
    bodyBottoms = new Float64Array(solids.length * 2);
    bodyNear = new Uint8Array(solids.length * 2);
  }
  // One pass collects the floor heights under the feet and the boxes the body overlaps sideways;
  // only those boxes can block a candidate floor, whatever its height.
  let candidateCount = 0;
  let bodyCount = 0;
  for (let i = 0; i < solids.length; i++) {
    const box = solids[i];
    const bTop = box.y + box.h / 2;
    const dx = Math.abs(x - box.x) - box.w / 2;
    const dz = Math.abs(z - box.z) - box.d / 2;
    if (dx < bodyRadius && dz < bodyRadius) {
      bodyTops[bodyCount] = bTop;
      bodyBottoms[bodyCount] = box.y - box.h / 2;
      bodyNear[bodyCount++] = dx < 0.10 && dz < 0.10 ? 1 : 0;
    }
    if (Math.abs(x - box.x) >= box.w / 2 + 0.16 || Math.abs(z - box.z) >= box.d / 2 + 0.16) continue;
    if (bTop >= minY && bTop <= maxY) floorCandidates[candidateCount++] = bTop;
  }
  if (!candidateCount) return undefined;
  // Highest floor first, read from the end. Equal heights are interchangeable (never -0), so a
  // typed sort, or an insertion sort for the usual handful, gives the same order as the old one.
  const candidates = floorCandidates;
  if (candidateCount > 16) floorCandidates.subarray(0, candidateCount).sort();
  else {
    for (let i = 1; i < candidateCount; i++) {
      const value = candidates[i];
      let j = i - 1;
      while (j >= 0 && candidates[j] > value) {
        candidates[j + 1] = candidates[j];
        j--;
      }
      candidates[j + 1] = value;
    }
  }
  for (let c = candidateCount - 1; c >= 0; c--) {
    const y = candidates[c];
    if (c < candidateCount - 1 && Math.abs(candidates[c + 1] - y) < 0.005) continue;
    let blocked = false;
    for (let i = 0; i < bodyCount; i++) {
      const bTop = bodyTops[i];
      if (bTop <= y + 0.06 || bodyBottoms[i] >= y + STAND_HEIGHT - 0.05) continue;
      if (bTop > y + stepMax || bodyNear[i]) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return y;
  }
  return undefined;
}

/**
 * Verifies a continuous walkable path from `from` to `(toX, toZ)` without jumping through
 * solid walls, onto tall crates, across hollow wall cavities, or over voids.
 */
function walkablePath(from, toX, toZ, nearbySolids, { substep = 0.36, maxDrop = 0.9, maxRise = MOVEMENT.stepHeight + 0.02 } = {}) {
  const dist = Math.hypot(toX - from.x, toZ - from.z);
  const steps = Math.max(1, Math.ceil(dist / substep));
  let curY = from.y;
  let maxStepDown = 0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const px = from.x + (toX - from.x) * t;
    const pz = from.z + (toZ - from.z) * t;
    const nextY = findWalkableFloor(px, pz, curY, maxDrop, maxRise, nearbySolids);
    if (nextY === undefined) return null;
    if (curY - nextY > maxStepDown) maxStepDown = curY - nextY;
    curY = nextY;
  }
  return { x: toX, y: curY, z: toZ, bidirectional: maxStepDown <= maxRise + 0.02 };
}

function collectClusterSpawns(anchor, count, occupied, nearbySolids, faceTarget) {
  // Flood-fill strictly along verified walkable floor from the anchor so bots NEVER spawn
  // across walls inside hollow architectural cavities or on top of elevated crates.
  const step = 1.25;
  const maxRadius = 15;
  const visited = new Map();
  const keyOf = (c, r) => `${c},${r}`;
  const startY = findStandingHeight(anchor.x, anchor.z, anchor.y, 0.6, 0.5, nearbySolids) ?? anchor.y;
  const root = { c: 0, r: 0, x: anchor.x, y: startY, z: anchor.z, openNeighbors: 0, dist: 0 };
  visited.set(keyOf(0, 0), root);
  const queue = [root];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  for (let cursor = 0; cursor < queue.length && visited.size < 220; cursor++) {
    const cur = queue[cursor];
    for (const [dc, dr] of dirs) {
      const nc = cur.c + dc;
      const nr = cur.r + dr;
      const nx = anchor.x + nc * step;
      const nz = anchor.z + nr * step;
      const dist = Math.hypot(nx - anchor.x, nz - anchor.z);
      if (dist > maxRadius) continue;
      const key = keyOf(nc, nr);
      const existing = visited.get(key);
      if (existing) {
        if (Math.abs(existing.y - cur.y) <= MOVEMENT.stepHeight + 0.15) cur.openNeighbors++;
        continue;
      }
      const walked = walkablePath(cur, nx, nz, nearbySolids, { substep: 0.34, maxDrop: 0.65 });
      if (!walked || !walked.bidirectional) continue;
      if (Math.abs(walked.y - startY) > 1.05) continue;
      cur.openNeighbors++;
      const node = { c: nc, r: nr, x: nx, y: walked.y, z: nz, openNeighbors: 1, dist };
      visited.set(key, node);
      queue.push(node);
    }
  }

  // Prefer spacious walkable spots (not wedged into corners) closest to the anchor.
  const candidates = [...visited.values()].sort((a, b) => {
    const aOpen = a.openNeighbors >= 4 ? 0 : 1;
    const bOpen = b.openNeighbors >= 4 ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    return a.dist - b.dist;
  });

  const results = [];
  for (const node of candidates) {
    if (results.length >= count) break;
    // Double-check strict full standing clearance so no spawn clips trim or low ceilings.
    const y = findStandingHeight(node.x, node.z, node.y, 0.35, 0.35, nearbySolids);
    if (y === undefined) continue;
    if (occupied.some(other => Math.hypot(node.x - other.x, node.z - other.z) < 1.25 && Math.abs(y - other.y) < STAND_HEIGHT)) continue;
    const yaw = faceTarget ? Math.atan2(node.x - faceTarget.x, node.z - faceTarget.z) : anchor.yaw ?? 0;
    const pose = { x: node.x, y, z: node.z, yaw, pitch: 0 };
    occupied.push(pose);
    results.push(pose);
  }
  return results;
}

function floodPlayableFromSpawn(spawn, nearbySolids) {
  const step = 2.4;
  const maxNodes = 2400;
  const grid = new Map();
  const keyOf = (c, r) => `${c},${r}`;
  const startY = findWalkableFloor(spawn.x, spawn.z, spawn.y, 0.8, 0.5, nearbySolids) ?? spawn.y;
  const root = { c: 0, r: 0, x: spawn.x, y: startY, z: spawn.z, dist: 0, neighbors: 0 };
  grid.set(keyOf(0, 0), [root]);
  const nodes = [root];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  for (let cursor = 0; cursor < nodes.length && nodes.length < maxNodes; cursor++) {
    const cur = nodes[cursor];
    for (const [dc, dr] of dirs) {
      const nc = cur.c + dc;
      const nr = cur.r + dr;
      const nx = spawn.x + nc * step;
      const nz = spawn.z + nr * step;
      const key = keyOf(nc, nr);
      const list = grid.get(key);
      if (list && list.some(n => Math.abs(n.y - cur.y) < 1.1)) {
        cur.neighbors++;
        continue;
      }
      const walked = walkablePath(cur, nx, nz, nearbySolids, { substep: 0.42, maxDrop: 1.5 });
      if (!walked || !walked.bidirectional) continue;
      cur.neighbors++;
      const node = {
        c: nc, r: nr, x: nx, y: walked.y, z: nz,
        dist: Math.hypot(nx - spawn.x, nz - spawn.z),
        neighbors: 1,
      };
      if (list) list.push(node);
      else grid.set(key, [node]);
      nodes.push(node);
      if (nodes.length >= maxNodes) break;
    }
  }
  return nodes;
}

function deriveMatchSpawns(spawn, checkpoints, markers, nearbySolids, reachable) {
  const occupied = [spawn];

  // Pick an enemy anchor strictly inside the playable region proven reachable on foot from spawn!
  let enemyAnchor = null;
  const reachableCheckpoints = checkpoints.slice(1)
    .map(cp => {
      let nearest = null;
      let nearestDist = Infinity;
      for (const n of reachable) {
        const d = Math.hypot(n.x - cp.x, n.z - cp.z) + Math.abs(n.y - cp.y) * 2;
        if (d < nearestDist) { nearestDist = d; nearest = n; }
      }
      const dist = Math.hypot(cp.x - spawn.x, cp.z - spawn.z);
      const ok = nearest && nearestDist <= 3.2 && nearest.neighbors >= 4 &&
        walkablePath(nearest, cp.x, cp.z, nearbySolids, { substep: 0.36, maxDrop: 0.9 }) !== null;
      return ok ? { cp, dist, open: nearest.neighbors } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.dist - a.dist);

  const idealCheckpoint = reachableCheckpoints.find(c => c.dist >= 22 && c.dist <= 115) ?? reachableCheckpoints[0];
  if (idealCheckpoint) {
    enemyAnchor = idealCheckpoint.cp;
  } else {
    // No checkpoint was reachable from spawn — pick the best spacious reachable spot in spawn's own connected map!
    const spacious = reachable.filter(n => n.neighbors >= 5 && n.dist >= 16);
    const pool = spacious.length ? spacious : reachable.filter(n => n.dist >= 10);
    pool.sort((a, b) => {
      // Ideal tactical engagement distance across the map: ~45–85m from spawn.
      const scoreA = Math.min(a.dist, 85) + a.neighbors * 1.5;
      const scoreB = Math.min(b.dist, 85) + b.neighbors * 1.5;
      return scoreB - scoreA;
    });
    const best = pool[0];
    if (best) {
      const y = findStandingHeight(best.x, best.z, best.y, 0.5, 0.5, nearbySolids) ?? best.y;
      enemyAnchor = { x: best.x, y, z: best.z, yaw: Math.atan2(best.x - spawn.x, best.z - spawn.z), pitch: 0 };
    }
  }

  if (!enemyAnchor) {
    const farTarget = checkpoints.slice(1)
      .sort((a, b) => Math.hypot(b.x - spawn.x, b.z - spawn.z) - Math.hypot(a.x - spawn.x, a.z - spawn.z))[0]
      ?? markers.filter(mark => Math.hypot(mark.x - spawn.x, mark.z - spawn.z) >= 18)
        .sort((a, b) => Math.hypot(b.x - spawn.x, b.z - spawn.z) - Math.hypot(a.x - spawn.x, a.z - spawn.z))[0];
    if (!farTarget) return undefined;
    enemyAnchor = farTarget.yaw !== undefined ? farTarget : pickSpawn([farTarget], nearbySolids);
  }
  if (!enemyAnchor) return undefined;
  const allies = collectClusterSpawns(spawn, 4, occupied, nearbySolids, enemyAnchor);
  const enemies = collectClusterSpawns(enemyAnchor, 5, occupied, nearbySolids, spawn);
  if (allies.length !== 4 || enemies.length !== 5) return undefined;
  return [allies, enemies];
}

/** Restore a previously cached derived collision grid without re-rasterizing geometry. */
export function restoreMeshCollision(cached) {
  if (!cached || cached.version !== COLLISION_CACHE_VERSION || !cached.spawn || !Array.isArray(cached.checkpoints)) return null;
  const g = cached.grid;
  if (!g || !(g.columnKeys instanceof Float64Array) || !(g.offsets instanceof Uint32Array) ||
      !(g.solidBounds instanceof Int32Array) || !(g.solidXY instanceof Uint32Array) ||
      g.solidXY.length * 2 !== g.solidBounds.length || !Array.isArray(g.landingSurfaces)) {
    return null;
  }
  if (!Number.isFinite(g.startX) || !Number.isFinite(g.startZ) || !Number.isInteger(g.width) || g.width < 1 ||
      !Number.isInteger(g.depth) || g.depth < 1 || !Number.isFinite(g.lowY) ||
      (g.height !== HEIGHT && g.height !== CS_HEIGHT) || g.offsets.length !== g.columnKeys.length + 1) {
    return null;
  }
  const { materializeSolids, nearbySolids } = buildGridQuery(g);
  const result = {
    spawn: cached.spawn,
    checkpoints: cached.checkpoints,
    nearbySolids,
    ...(cached.matchSpawns && { matchSpawns: cached.matchSpawns }),
  };
  Object.defineProperty(result, 'solids', { enumerable: true, configurable: true, get: materializeSolids });
  return result;
}

/** Approximate movement collision from a locally supplied static visual scene. */
export function deriveMeshCollision(scene, sites = [], areaEntrances = [], mapId, clips) {
  // A scene with collision-only nodes (tools/csgo) brings the game's own collision.
  const { meshes, markers } = inspectMeshes(takeSceneCollision(scene) ?? scene, mapId);
  if (!markers.length) throw new Error('No walkable floor was found in the scene. Choose a collision manifest.');
  const { materializeSolids, nearbySolids: worldQuery, gridData } = collisionGrid(meshes, prepared.counterStrikeMapIds.includes(mapId));
  const nearbySolids = clips ? clips.wrap(worldQuery) : worldQuery;
  const authored = [];
  const anchors = [...areaEntrances, ...sites.map(site => ({ ...site, id: `site-${site.id}` }))];
  for (const anchor of anchors) {
    const pose = pickSpawn([anchor], nearbySolids, { radii: [0, 0.75, 1.5, 3], floorDepth: 2.5 });
    if (pose && !authored.some(point => point.id === anchor.id)) {
      authored.push({ ...pose, id: anchor.id, name: anchor.name, description: `Start at ${anchor.name}.` });
    }
  }
  const spawn = authored.find(point => point.id === 'spawn') ?? pickSpawn(markers, nearbySolids);
  if (!spawn) throw new Error('A walkable spawn with standing clearance could not be derived. Choose a collision manifest.');
  const reachable = floodPlayableFromSpawn(spawn, nearbySolids);
  const competitive = prepared.standardMaps.some(map => map.id === mapId && map.external && !map.solo);
  const checkpoints = pickCheckpoints(markers, nearbySolids, spawn, authored, competitive ? reachable : null);
  const matchSpawns = deriveMatchSpawns(spawn, checkpoints, markers, nearbySolids, reachable);
  const result = {
    spawn,
    checkpoints,
    nearbySolids: worldQuery,
    ...(matchSpawns && { matchSpawns }),
    cacheData: {
      version: COLLISION_CACHE_VERSION,
      grid: gridData,
      spawn,
      checkpoints,
      ...(matchSpawns && { matchSpawns }),
    },
  };
  Object.defineProperty(result, 'solids', { enumerable: true, configurable: true, get: materializeSolids });
  return result;
}
