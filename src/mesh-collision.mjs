import { Box3, Matrix4, Vector3 } from 'three';
import { MOVEMENT, PLAYER_RADIUS, STAND_HEIGHT } from './movement.mjs';

const CELL = 0.45;
const HEIGHT = 0.05;
const TRIANGLE_CELL_LIMIT = 26_000_000;
const MAX_OCCUPIED_COLUMNS = 750_000;
const MAX_COORDINATE = 100_000;
const EPSILON = 1e-6;
const FLOOR_NAME = /(?:floor|ground|terrain|walkway|platform)/i;
const SPAWN_NAME = /(?:atk|attack(?:er)?)[_\s-]*spawn/i;
const DECORATION = /(?:^|[_\s])(?:sky(?:box|dome)?|fog|decal|billboard|leaves|foliage|canopy|plant|wires?|cables?|cloud|vfx|fx|water|vista|background)(?:$|[_\s\d])/i;
const COLLISION_HELPER = /blocking[_ ]?volume|player[_ ]?clip|collision[_ ]?(?:proxy|volume)|invisible[_ ]?wall/i;
const SCENERY_LEVEL = /(?:vista|background|skybox|skydome)/i;
const MARKER_OWNER = /^(?:BombSpawnLocation|BombDestination|BP_PlayerKillVolume)(?:_|\d|$)/i;

function inspectMeshes(scene) {
  const meshes = [];
  const markers = [];
  const matrix = new Matrix4();
  const box = new Box3();
  const center = new Vector3();
  const size = new Vector3();
  scene.updateMatrixWorld(true);
  scene.traverseVisible(node => {
    if (!node.isMesh || !node.geometry.attributes.position || DECORATION.test(node.name)) return;
    let placement = node;
    while (placement.parent && !placement.userData.mvmSourceMap && !placement.userData.mvmSourceLevel &&
           !placement.userData.mvmSourceOwner && !placement.userData.mvmSourceComponent) placement = placement.parent;
    const { mvmSourceMap, mvmSourceLevel, mvmSourceOwner, mvmSourceComponent } = placement.userData;
    const sourceLevel = mvmSourceMap ?? mvmSourceLevel;
    const level = typeof sourceLevel === 'string' ? sourceLevel.split('/').pop() : '';
    if (SCENERY_LEVEL.test(level) || MARKER_OWNER.test(mvmSourceOwner ?? '') ||
        [node.name, mvmSourceOwner, mvmSourceComponent].some(name => COLLISION_HELPER.test(name ?? ''))) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    if (materials.every(material => material?.visible === false || (material?.transparent && material.opacity < 0.4))) return;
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
      meshes.push({ geometry: node.geometry, transform: transform.clone(), bounds: box.clone() });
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

// A triangle's projected edge separates a cell only if its full XZ square is on the other side.
function projectedEdge(ax, az, bx, bz, oppositeX, oppositeZ) {
  const dx = bx - ax;
  const dz = bz - az;
  const bias = dz * ax - dx * az;
  const otherSide = dx * oppositeZ - dz * oppositeX + bias;
  const reach = (Math.abs(dx) + Math.abs(dz)) * CELL / 2 + EPSILON;
  return { dx, dz, bias, min: Math.min(0, otherSide) - reach, max: Math.max(0, otherSide) + reach };
}

function edgeContainsCell(edge, x, z) {
  const side = edge.dx * z - edge.dz * x + edge.bias;
  return side >= edge.min && side <= edge.max;
}

// Solve the same edge test for a range of column indices on the first row.
// Each subsequent row shifts this range by the projected edge slope.
function columnSpan(edge, startX, firstZ) {
  if (Math.abs(edge.dz) < EPSILON * Math.max(1, Math.abs(edge.dx))) return null;
  const origin = edge.dx * firstZ + edge.bias;
  const a = ((origin - edge.min) / edge.dz - startX) / CELL - 0.5;
  const b = ((origin - edge.max) / edge.dz - startX) / CELL - 0.5;
  return { min: Math.min(a, b), max: Math.max(a, b), step: edge.dx / edge.dz };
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

function collisionGrid(meshes) {
  const world = new Box3();
  for (const mesh of meshes) world.union(mesh.bounds);
  const startX = Math.floor(world.min.x / CELL) * CELL;
  const startZ = Math.floor(world.min.z / CELL) * CELL;
  const width = Math.floor((world.max.x - startX) / CELL) + 1;
  const depth = Math.floor((world.max.z - startZ) / CELL) + 1;
  const lowY = Math.floor(world.min.y / HEIGHT) * HEIGHT - HEIGHT;
  const highY = Math.ceil(world.max.y / HEIGHT) * HEIGHT + HEIGHT;
  const heightStride = Math.ceil((highY - lowY) / HEIGHT) + 2;
  const columns = new Map();
  const vector = new Vector3();
  const triangle = new Float64Array(9);
  const polygon = new Float64Array(24);
  const scratch = new Float64Array(24);
  let vertices = new Float64Array(0);
  let cellVisits = 0;

  for (const { geometry, transform } of meshes) {
    const position = geometry.attributes.position;
    const index = geometry.index;
    if (vertices.length < position.count * 3) vertices = new Float64Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      vector.fromBufferAttribute(position, i).applyMatrix4(transform);
      vector.toArray(vertices, i * 3);
    }

    const count = index?.count ?? position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const a = (index ? index.getX(i) : i) * 3;
      const b = (index ? index.getX(i + 1) : i + 1) * 3;
      const c = (index ? index.getX(i + 2) : i + 2) * 3;
      const ax = vertices[a], ay = vertices[a + 1], az = vertices[a + 2];
      const bx = vertices[b], by = vertices[b + 1], bz = vertices[b + 2];
      const cx = vertices[c], cy = vertices[c + 1], cz = vertices[c + 2];
      const minY = Math.max(lowY, Math.min(ay, by, cy));
      const maxY = Math.min(highY, Math.max(ay, by, cy));
      if (!Number.isFinite(ax + ay + az + bx + by + bz + cx + cy + cz) || minY > maxY) continue;

      const fromX = Math.max(0, Math.floor((Math.min(ax, bx, cx) - startX) / CELL));
      const toX = Math.min(width - 1, Math.max(fromX, Math.floor((Math.max(ax, bx, cx) - startX - EPSILON) / CELL)));
      const fromZ = Math.max(0, Math.floor((Math.min(az, bz, cz) - startZ) / CELL));
      const toZ = Math.min(depth - 1, Math.max(fromZ, Math.floor((Math.max(az, bz, cz) - startZ - EPSILON) / CELL)));

      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const normalSquared = nx * nx + ny * ny + nz * nz;
      if (normalSquared < EPSILON * EPSILON) continue;
      const walkableAngle = ny * ny >= normalSquared * 0.54;
      const edgeA = projectedEdge(ax, az, bx, bz, cx, cz);
      const edgeB = projectedEdge(bx, bz, cx, cz, ax, az);
      const edgeC = projectedEdge(cx, cz, ax, az, bx, bz);
      const firstZ = startZ + (fromZ + 0.5) * CELL;
      const spans = toX - fromX > 4 && toZ - fromZ > 4
        ? [edgeA, edgeB, edgeC].map(edge => columnSpan(edge, startX, firstZ)).filter(Boolean) : null;
      const lower = Math.floor((minY - lowY) / HEIGHT + EPSILON);
      const upper = Math.max(lower + 1, Math.ceil((maxY - lowY) / HEIGHT - EPSILON));
      const clipToCell = !walkableAngle && upper - lower > 6 && (fromX !== toX || fromZ !== toZ);
      if (clipToCell) triangle.set([ax, ay, az, bx, by, bz, cx, cy, cz]);

      for (let row = fromZ; row <= toZ; row++) {
        const z = startZ + (row + 0.5) * CELL;
        let first = fromX, last = toX;
        if (spans) {
          for (const span of spans) {
            const shift = (row - fromZ) * span.step;
            first = Math.max(first, Math.ceil(span.min + shift - EPSILON));
            last = Math.min(last, Math.floor(span.max + shift + EPSILON));
          }
        }
        if (last < first) continue;
        cellVisits += last - first + 1;
        if (cellVisits > TRIANGLE_CELL_LIMIT) throw new Error('This scene is too detailed to derive movement collision. Choose a compact scene or supply a collision manifest.');
        for (let col = first; col <= last; col++) {
          const x = startX + (col + 0.5) * CELL;
          if (!edgeContainsCell(edgeA, x, z) || !edgeContainsCell(edgeB, x, z) || !edgeContainsCell(edgeC, x, z)) continue;
          let bottom = lower;
          let top = upper;
          if (walkableAngle) {
            const y = ay - (nx * (x - ax) + nz * (z - az)) / ny;
            const surface = Math.max(minY, Math.min(maxY, y));
            top = Math.round((surface - lowY) / HEIGHT);
            bottom = top - 1;
          } else if (clipToCell) {
            // A steep triangle can cross many columns. Only its local height span
            // belongs in each cell, especially along roof and parapet edges.
            const half = CELL / 2 + EPSILON;
            let count = clipPolygon(triangle, polygon, 3, 0, x - half, 1);
            count = clipPolygon(polygon, scratch, count, 0, x + half, -1);
            count = clipPolygon(scratch, polygon, count, 2, z - half, 1);
            count = clipPolygon(polygon, scratch, count, 2, z + half, -1);
            if (!count) continue;
            let cellLow = Infinity, cellHigh = -Infinity;
            for (let i = 0; i < count; i++) {
              cellLow = Math.min(cellLow, scratch[i * 3 + 1]);
              cellHigh = Math.max(cellHigh, scratch[i * 3 + 1]);
            }
            if (cellHigh < lowY || cellLow > highY) continue;
            bottom = Math.min(upper - 1, Math.max(lower, Math.floor((cellLow - lowY) / HEIGHT + EPSILON)));
            top = Math.min(upper, Math.max(bottom + 1, Math.ceil((cellHigh - lowY) / HEIGHT - EPSILON)));
          }
          const key = row * width + col;
          const encoded = bottom * heightStride + top;
          const intervals = columns.get(key);
          if (intervals === undefined) {
            if (columns.size >= MAX_OCCUPIED_COLUMNS) throw new Error('The scene has too many occupied collision cells. Supply a collision manifest.');
            columns.set(key, encoded);
          } else if (typeof intervals === 'number') {
            if (intervals !== encoded) columns.set(key, new Set([intervals, encoded]));
          } else intervals.add(encoded);
        }
      }
    }
  }

  const solids = [];
  const offsets = new Uint32Array(columns.size + 1);
  let columnIndex = 0;
  for (const [key, intervals] of columns) {
    const col = key % width;
    const row = Math.floor(key / width);
    const x = startX + (col + 0.5) * CELL;
    const z = startZ + (row + 0.5) * CELL;
    const add = (bottom, top) => {
      const h = (top - bottom) * HEIGHT;
      const box = { x, y: lowY + top * HEIGHT - h / 2, z, w: CELL, h, d: CELL };
      solids.push(box);
    };
    // Reuse the sparse index for queries. Solid ranges are contiguous within each column.
    columns.set(key, columnIndex);
    offsets[columnIndex++] = solids.length;
    if (typeof intervals === 'number') {
      add(Math.floor(intervals / heightStride), intervals % heightStride);
      continue;
    }
    let low = -Infinity;
    let high = -Infinity;
    for (const encoded of [...intervals].sort((a, b) => a - b)) {
      const bottom = Math.floor(encoded / heightStride);
      const top = encoded % heightStride;
      if (bottom > high) {
        if (high > low) add(low, high);
        low = bottom;
      }
      high = Math.max(high, top);
    }
    if (high > low) add(low, high);
  }
  offsets[columnIndex] = solids.length;

  function nearbySolids(x, z, radius, minY = -Infinity, maxY = Infinity, limit = Infinity) {
    if (limit <= 0) return [];
    const fromX = Math.max(0, Math.floor((x - radius - startX) / CELL));
    const toX = Math.min(width - 1, Math.floor((x + radius - startX) / CELL));
    const fromZ = Math.max(0, Math.floor((z - radius - startZ) / CELL));
    const toZ = Math.min(depth - 1, Math.floor((z + radius - startZ) / CELL));
    const nearby = [];
    for (let row = fromZ; row <= toZ; row++) {
      for (let col = fromX; col <= toX; col++) {
        const idx = columns.get(row * width + col);
        if (idx === undefined) continue;
        for (let i = offsets[idx]; i < offsets[idx + 1]; i++) {
          const box = solids[i];
          if (box.y + box.h / 2 < minY || box.y - box.h / 2 > maxY) continue;
          nearby.push(box);
          if (nearby.length >= limit) return nearby;
        }
      }
    }
    return nearby;
  }
  return { solids, nearbySolids };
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

function pickSpawn(markers, nearbySolids, radii = [0, 1, 2, 4, 7, 11], floorDepth = 1.3) {
  for (const mark of markers.slice(0, 10)) {
    let preferred;
    let score = -Infinity;
    for (const radius of radii) {
      const samples = radius === 0 ? 1 : 12;
      for (let index = 0; index < samples; index++) {
        const angle = 2 * Math.PI * index / samples;
        const x = mark.x + Math.cos(angle) * radius;
        const z = mark.z + Math.sin(angle) * radius;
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

function pickCheckpoints(markers, nearbySolids, spawn, authored) {
  const checkpoints = [{ ...spawn, id: 'spawn', name: authored.find(p => p.id === 'spawn')?.name ?? 'Spawn',
    description: 'Return to the start of the map.' }, ...authored.filter(p => p.id !== 'spawn')];
  // Keep IDs from older takes and preferences. An inferred floor has no authored location name.
  const fallbackIds = ['mid', 'site-a', 'site-b', 'upper', 'flank']
    .filter(id => !checkpoints.some(point => point.id === id));
  let count = 0;
  for (const mark of markers.slice(0, 60)) {
    if (count >= fallbackIds.length) break;
    if (checkpoints.some(other => Math.hypot(mark.x - other.x, mark.z - other.z) < 16)) continue;
    const candidate = pickSpawn([mark], nearbySolids);
    if (!candidate) continue;
    if (checkpoints.some(other => Math.hypot(candidate.x - other.x, candidate.z - other.z) < 14)) continue;
    checkpoints.push({ ...candidate, id: fallbackIds[count], name: `Practice spot ${count + 1}`,
      description: 'Start here to practice movement.' });
    count++;
  }
  return checkpoints;
}

function findWalkableFloor(x, z, expectedY, below, above, nearbySolids) {
  const stepMax = MOVEMENT.stepHeight + 0.02;
  const solids = nearbySolids(x, z, PLAYER_RADIUS + 0.06, expectedY - below - 0.2, expectedY + above + STAND_HEIGHT + 0.2);
  if (!solids.length) return undefined;
  const minY = expectedY - below - EPSILON;
  const maxY = expectedY + above + EPSILON;
  const candidates = [];
  for (let i = 0; i < solids.length; i++) {
    const box = solids[i];
    if (Math.abs(x - box.x) >= box.w / 2 + 0.16 || Math.abs(z - box.z) >= box.d / 2 + 0.16) continue;
    const top = box.y + box.h / 2;
    if (top >= minY && top <= maxY) candidates.push(top);
  }
  if (!candidates.length) return undefined;
  candidates.sort((a, b) => b - a);
  const bodyRadius = PLAYER_RADIUS - 0.02;
  for (let c = 0; c < candidates.length; c++) {
    const y = candidates[c];
    if (c > 0 && Math.abs(candidates[c - 1] - y) < 0.005) continue;
    let blocked = false;
    for (let i = 0; i < solids.length; i++) {
      const box = solids[i];
      const bTop = box.y + box.h / 2;
      const bBot = box.y - box.h / 2;
      if (bTop <= y + 0.06 || bBot >= y + STAND_HEIGHT - 0.05) continue;
      const dx = Math.abs(x - box.x) - box.w / 2;
      const dz = Math.abs(z - box.z) - box.d / 2;
      if (dx >= bodyRadius || dz >= bodyRadius) continue;
      if (bTop > y + stepMax || (dx < 0.10 && dz < 0.10)) {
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

function deriveMatchSpawns(spawn, checkpoints, markers, nearbySolids) {
  const occupied = [spawn];
  const reachable = floodPlayableFromSpawn(spawn, nearbySolids);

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

/** Approximate movement collision from a locally supplied static visual scene. */
export function deriveMeshCollision(scene, sites = [], areaEntrances = []) {
  const { meshes, markers } = inspectMeshes(scene);
  if (!markers.length) throw new Error('No walkable floor was found in the scene. Choose a collision manifest.');
  const { solids, nearbySolids } = collisionGrid(meshes);
  const authored = [];
  const anchors = [...areaEntrances, ...sites.map(site => ({ ...site, id: `site-${site.id}` }))];
  for (const anchor of anchors) {
    const pose = pickSpawn([anchor], nearbySolids, [0, 0.75, 1.5, 3], 2.5);
    if (pose && !authored.some(point => point.id === anchor.id)) {
      authored.push({ ...pose, id: anchor.id, name: anchor.name, description: `Start at ${anchor.name}.` });
    }
  }
  const spawn = authored.find(point => point.id === 'spawn') ?? pickSpawn(markers, nearbySolids);
  if (!spawn) throw new Error('A walkable spawn with standing clearance could not be derived. Choose a collision manifest.');
  const checkpoints = pickCheckpoints(markers, nearbySolids, spawn, authored);
  const matchSpawns = deriveMatchSpawns(spawn, checkpoints, markers, nearbySolids);
  return { spawn, checkpoints, solids, nearbySolids, ...(matchSpawns && { matchSpawns }) };
}
