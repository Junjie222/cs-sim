// What breaks in a CS:GO map (tools/csgo/breakables.py): window panes, vent covers, boards, pots and bottles. Their surfaces
// are part of the map's own meshes. They are cut out of those when the map loads, drawn with the map's batches, and taken
// away one by one: each batch keeps the stretches of its index buffer that belong to a prop and empties them when it breaks,
// so a map full of panes costs no draw of its own.
import { BufferAttribute, BufferGeometry, Mesh } from 'three';

export const MAX_MAP_PROPS = 1000;
export const MAX_MAP_PROPS_BYTES = 1024 * 1024;
const MAX_PARTS = 64, MAX_SOLIDS = 64, MAX_POSES = 4000;

const number = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
const optional = (value, check) => value === undefined || check(value);
const flag = value => typeof value === 'boolean';
const isPart = part => Number.isInteger(part?.node) && part.node >= 0 && typeof part.name === 'string' && part.name.length <= 160 &&
  optional(part.triangles, runs => Array.isArray(runs) && runs.length > 0 && runs.length <= 4096 &&
    runs.every(run => Array.isArray(run) && run.length === 2 && run.every(Number.isInteger) && run[0] >= 0 && run[1] > 0));
const isSolid = box => Array.isArray(box) && box.length === 6 && box.every(n => number(n, -10000, 10000)) &&
  box[0] < box[3] && box[1] < box[4] && box[2] < box[5];

/** The fields a breakable has on top of what every map prop has (map-props.mjs). */
export const isBreakable = p => p.kind === 'break' && Array.isArray(p.parts) && p.parts.length <= MAX_PARTS && p.parts.every(isPart) &&
  Array.isArray(p.solids) && p.solids.length > 0 && p.solids.length <= MAX_SOLIDS && p.solids.every(isSolid) &&
  optional(p.damage, shares => Array.isArray(shares) && shares.length === 3 && shares.every(n => number(n, 0, 100))) &&
  optional(p.surface, name => typeof name === 'string' && /^[a-z_]{1,40}$/.test(name)) &&
  optional(p.sound, name => typeof name === 'string' && /^[A-Za-z_]{1,40}\.[A-Za-z_]{1,40}$/.test(name)) &&
  optional(p.minimum, n => number(n, 0, 10000)) && [p.trigger, p.stops, p.debris].every(value => optional(value, flag)) &&
  optional(p.breaks, ids => Array.isArray(ids) && ids.length <= MAX_MAP_PROPS && ids.every(id => typeof id === 'string'));

/**
 * Puts nodes of a map's scene where the game has them: `poses` of { node, name, p, q }. The first CS:GO packs have the models
 * with bones as their files hold them, a quarter turn from how the game shows them (tools/csgo/breakables.py find_poses).
 * Throws, with the scene as it was, when the numbers and names do not fit the scene.
 */
export function placeNodes(scene, poses) {
  if (!Array.isArray(poses) || poses.length > MAX_POSES) throw new Error('Invalid places of map props.');
  const nodes = poses.map(({ node: place, name, p, q }) => {
    const node = scene.children[place];
    if (!node || (node.userData.name ?? node.name) !== name) throw new Error(`The map has no ${name} at ${place}.`);
    if (!Array.isArray(p) || p.length !== 3 || !p.every(n => number(n, -100000, 100000)) ||
        !Array.isArray(q) || q.length !== 4 || Math.abs(Math.hypot(...q) - 1) > 0.001) throw new Error(`${name} has no place.`);
    return node;
  });
  for (const [i, node] of nodes.entries()) {
    node.position.fromArray(poses[i].p);
    node.quaternion.fromArray(poses[i].q);
    node.updateMatrix();
  }
}

/** The vertices of `triangles` (runs of [first, count]) of an indexed geometry, as a geometry of their own. */
export function cutGeometry(source, triangles) {
  const { index } = source, used = new Map(), picked = [];
  for (const [first, count] of triangles) {
    for (let at = first * 3; at < (first + count) * 3; at += 1) {
      const vertex = index.getX(at);
      if (!used.has(vertex)) used.set(vertex, used.size);
      picked.push(used.get(vertex));
    }
  }
  const geometry = new BufferGeometry();
  for (const [name, from] of Object.entries(source.attributes)) {
    const view = from.isInterleavedBufferAttribute ? from.data : from;
    const stride = from.isInterleavedBufferAttribute ? from.data.stride : from.itemSize, offset = from.isInterleavedBufferAttribute ? from.offset : 0;
    const values = new view.array.constructor(used.size * from.itemSize);
    for (const [vertex, to] of used) {
      for (let component = 0; component < from.itemSize; component += 1) values[to * from.itemSize + component] = view.array[vertex * stride + offset + component];
    }
    const attribute = new BufferAttribute(values, from.itemSize, from.normalized);
    attribute.gpuType = from.gpuType;
    geometry.setAttribute(name, attribute);
  }
  geometry.setIndex(new BufferAttribute(used.size > 65535 ? new Uint32Array(picked) : new Uint16Array(picked), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Makes nodes of their own of everything `definitions` name in a map's scene: drawn pieces are marked with their prop
 * (`userData.mapProp`), pieces of the collision scene go, as a breakable brings its own boxes. Throws, with the scene as it
 * was, when the names and numbers do not fit the scene.
 */
export function takePieces(scene, definitions) {
  // The converter numbers the scene's own nodes, and the loader keeps their order.
  const roots = [...scene.children], whole = [], cuts = new Map();
  for (const { id, parts } of definitions) {
    for (const { node: place, name, triangles } of parts ?? []) {
      const node = roots[place];
      if (!node || (node.userData.name ?? node.name) !== name) throw new Error(`The map has no ${name} where ${id} should be.`);
      if (!triangles) { whole.push([node, id]); continue; }
      const count = node.isMesh && node.geometry.index ? node.geometry.index.count / 3 : 0;
      if (triangles.some(([first, length]) => first + length > count)) throw new Error(`${name} is shorter than ${id} says.`);
      if (!cuts.has(node)) cuts.set(node, []);
      cuts.get(node).push([id, triangles]);
    }
  }
  for (const [node, id] of whole) {
    if (node.userData.collision === 'only') node.removeFromParent();
    else node.traverse(child => { if (child.isMesh) child.userData.mapProp = id; });
  }
  for (const [node, rows] of cuts) {
    const { index } = node.geometry, taken = new Uint8Array(index.count / 3);
    let left = taken.length;
    for (const [id, triangles] of rows) {
      for (const [first, count] of triangles) for (let i = first; i < first + count; i += 1) if (!taken[i]) { taken[i] = 1; left -= 1; }
      if (node.userData.collision === 'only') continue;
      const piece = new Mesh(cutGeometry(node.geometry, triangles), node.material);
      piece.name = node.name;
      Object.assign(piece.userData, node.userData, { mapProp: id });
      piece.position.copy(node.position); piece.quaternion.copy(node.quaternion); piece.scale.copy(node.scale);
      scene.add(piece);
    }
    if (!left) { node.removeFromParent(); continue; }
    const rest = new index.array.constructor(left * 3);
    let at = 0;
    for (let i = 0; i < taken.length; i += 1) {
      if (!taken[i]) for (let corner = 0; corner < 3; corner += 1) rest[at++] = index.getX(i * 3 + corner);
    }
    node.geometry.setIndex(new BufferAttribute(rest, 1));
  }
  scene.updateMatrixWorld(true);
}

/** Notes in a merged mesh which stretches of its index belong to a prop: the sources lie in it one after the other. */
export function mergedPieces(mesh, sources) {
  if (!sources.some(source => source.userData.mapProp)) return [];
  const { index } = mesh.geometry, pieces = [];
  let start = 0;
  for (const { geometry, userData } of sources) {
    const count = geometry.index?.count ?? 0;
    if (userData.mapProp) {
      const values = index.array.slice(start, start + count), from = start;
      pieces.push([userData.mapProp, visible => {
        if (visible) index.array.set(values, from);
        else index.array.fill(0, from, from + count);
        index.addUpdateRange(from, count);
        index.needsUpdate = true;
      }]);
    }
    start += count;
  }
  // The array stays in memory (releaseGeometryAfterUpload): an update is sent from it.
  mesh.geometry.userData.keepIndex = true;
  return pieces;
}

/**
 * Everything that draws a map's breakables: Map(prop id -> [show(visible)]). `lists` are the pieces inside batches; meshes that
 * stayed on their own are switched by their layers, as the culler owns their `visible`.
 */
export function collectPieces(model, ...lists) {
  const pieces = new Map();
  const add = (id, show) => { if (pieces.has(id)) pieces.get(id).push(show); else pieces.set(id, [show]); };
  for (const list of lists) for (const [id, show] of list ?? []) add(id, show);
  model.traverse(node => {
    if (!node.isMesh || !node.userData.mapProp) return;
    const { mask } = node.layers;
    add(node.userData.mapProp, visible => { node.layers.mask = visible ? mask : 0; });
  });
  return pieces;
}

const CELL = 4;
const cellKey = (x, z) => x * 100003 + z;

/** Finds the props near a place. A prop that stays where it is goes into the cells it touches; `row.bounds` is its box. */
export function createPropGrid(rows) {
  const cells = new Map();
  let generation = 0;
  for (const row of rows) {
    const { min, max } = row.bounds;
    row.visited = 0;
    for (let x = Math.floor(min.x / CELL); x <= Math.floor(max.x / CELL); x += 1) {
      for (let z = Math.floor(min.z / CELL); z <= Math.floor(max.z / CELL); z += 1) {
        const list = cells.get(cellKey(x, z));
        if (list) list.push(row); else cells.set(cellKey(x, z), [row]);
      }
    }
  }
  return {
    /** Calls `visit(row)` once for every prop whose cells the square of `r` around x, z touches. */
    near(x, z, r, visit) {
      generation += 1;
      const x1 = Math.floor((x + r) / CELL), z1 = Math.floor((z + r) / CELL);
      for (let cx = Math.floor((x - r) / CELL); cx <= x1; cx += 1) {
        for (let cz = Math.floor((z - r) / CELL); cz <= z1; cz += 1) {
          const list = cells.get(cellKey(cx, cz));
          if (list) for (const row of list) if (row.visited !== generation) { row.visited = generation; visit(row); }
        }
      }
    },
  };
}

/** Where a ray enters a box { x, y, z, w, h, d } (its middle and size), or Infinity past `limit`. */
export function rayEnters(from, way, { x, y, z, w, h, d }, limit) {
  let enter = 0, exit = limit;
  for (let axis = 0; axis < 3; axis += 1) {
    const middle = axis === 0 ? x : axis === 1 ? y : z, half = (axis === 0 ? w : axis === 1 ? h : d) / 2;
    if (Math.abs(way[axis]) < 1e-9) {
      if (Math.abs(from[axis] - middle) > half) return Infinity;
      continue;
    }
    const a = (middle - half - from[axis]) / way[axis], b = (middle + half - from[axis]) / way[axis];
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return Infinity;
  }
  return enter;
}

/**
 * Carries a shot through the breakables on its line. `flight` says how it goes on: `spans(distance)` are the walls up to there
 * as { enter, exit }, `passes(span)` whether the bullet comes out of one, `at(distance)` its damage and `end` where it stopped
 * for good (in a player, or a knife's reach). Every prop it reaches takes that damage; one wall may be several props.
 */
export function shootBreakables(props, from, way, range, type, flight) {
  const struck = props.along(from, way, Math.min(range, flight.end));
  if (!struck.length) return;
  const spans = flight.spans(struck.at(-1).enter);
  let next = 0;
  for (const { row, enter } of struck) {
    // Its own wall does not stand in front of it, so only one that begins before it counts.
    while (next < spans.length && spans[next].enter < enter - 0.02) if (!flight.passes(spans[next++])) return;
    const damage = flight.at(enter);
    if (!(damage > 0)) return;
    props.strike(row, damage, type);
    if (row.def.stops) return;
  }
}
