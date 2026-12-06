// Derives ladder volumes for an installed CS2 map pack from its ladder models: pairs of tall rail columns,
// placed by walking the real movement code into each side (see placeLadder).
// usage: node tools/cs2/derive-ladders.mjs <codename> <map id> [--physics <physics-ladders.json>] [--write <traversal.json>]
import fs from 'node:fs/promises';
import { Vector3 } from 'three';
import os from 'node:os';
import path from 'node:path';
import { loadEmbeddedGlb } from '../../src/local-scene.mjs';
import { deriveMeshCollision } from '../../src/mesh-collision.mjs';
import { createPlayer, MOVEMENT_PRESETS, standingPosition, stepPlayer } from '../../src/movement.mjs';
import { stepLadder } from '../../src/map-traversal.mjs';

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
const [codename, mapId] = process.argv.slice(2);
const pack = path.join(os.homedir(), 'Documents', 'cs-sim', 'maps', codename);
const bytes = await fs.readFile(`${pack}/scene.glb`);
const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
scene.updateMatrixWorld(true);
const sites = JSON.parse(await fs.readFile(`${pack}/source-sites/sites.json`, 'utf8'));
const grid = deriveMeshCollision(scene, [], sites.checkpoints, mapId);

// Walk a player into the ladder from one side with the real movement code. A usable side has a floor to
// stand on in front of the rails. The ladder line sits just in front of the rails; when a ledge holds the
// player further out than the standard grab distance, the ladder gets a longer reach. The bottom goes to
// the floor and the landing onto the floor found beside the top of the rails.
const physics = MOVEMENT_PRESETS['csgo-kz'].physics;
const near = (x, z, r, lo, hi) => grid.nearbySolids(x, z, r, lo, hi);
const solidsAt = (x, y, z) => grid.nearbySolids(x, z, 1.2, y - 2.6, y + 3.6);
function placeLadder(cx, cz, railBottom, top, [nx, nz], face = 0.05) {
  for (const start of [0.6, 0.9, 1.2]) {
    const placed = placeLadderFrom(cx, cz, railBottom, top, [nx, nz], face, start);
    if (placed) return placed;
  }
  return null;
}

function placeLadderFrom(cx, cz, railBottom, top, [nx, nz], face, start) {
  const yaw = Math.atan2(nx, nz);
  const player = createPlayer({ x: cx + nx * (face + start), y: railBottom + 0.8, z: cz + nz * (face + start), yaw });
  for (let tick = 0; tick < 64; tick++) stepPlayer(player, { yaw }, solidsAt(player.x, player.y, player.z), { physics });
  if (!player.grounded || player.y < railBottom - 2 || player.y > railBottom + 0.6) return null;
  const floor = player.y;
  let closest = Infinity;
  for (let tick = 0; tick < 192; tick++) {
    stepPlayer(player, { forward: 1, yaw }, solidsAt(player.x, player.y, player.z), { physics });
    closest = Math.min(closest, (player.x - cx) * nx + (player.z - cz) * nz);
  }
  if (closest < face - 0.25 || closest > face + 1.35 || Math.abs(player.y - floor) > 0.5) return null;
  const line = face;
  const stopGap = closest - line;
  const reach = stopGap > 0.4 ? +Math.min(1.5, stopGap + 0.08).toFixed(3) : undefined;
  const point = y => [+(cx + nx * line).toFixed(4), +y.toFixed(4), +(cz + nz * line).toFixed(4)];
  let landing;
  for (const side of [-1, 1]) for (const distance of [0.5, 0.75, 1, 1.3]) {
    if (landing) break;
    const x = cx + nx * (line + side * distance), z = cz + nz * (line + side * distance);
    const solids = grid.nearbySolids(x, z, 0.6, top - 1.6, top + 3);
    const floors = solids.filter(s => Math.abs(x - s.x) < s.w / 2 + 0.2 && Math.abs(z - s.z) < s.d / 2 + 0.2)
      .map(s => s.y + s.h / 2).filter(y => y > top - 1.4 && y < top + 0.9).sort((p, q) => q - p);
    const stand = floors.map(y => standingPosition({ x, y, z }, solids)).find(Boolean);
    if (stand) landing = [+x.toFixed(4), +stand.y.toFixed(4), +z.toFixed(4)];
  }
  return { score: 1 + (landing ? 1 : 0), ladder: { bottom: point(Math.min(railBottom, floor)), top: point(Math.max(top, landing?.[1] ?? top)),
    normal: [nx, nz], ...(reach && { reach }), ...(landing && { landing }) } };
}

// Ladder geometry: bucket vertices into 0.25 m XZ cells, join neighbouring cells into columns.
const CELL = 0.25;
const cells = new Map();
const v = new Vector3();
scene.traverse(node => {
  if (!node.isMesh || !/metal_ladder/i.test(node.name)) return;
  const position = node.geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
    const key = `${Math.floor(v.x / CELL)},${Math.floor(v.z / CELL)}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, cell = { lo: v.clone(), hi: v.clone() });
    cell.lo.min(v); cell.hi.max(v);
  }
});
const seen = new Set();
const columns = [];
for (const key of cells.keys()) {
  if (seen.has(key)) continue;
  const stack = [key];
  seen.add(key);
  const lo = cells.get(key).lo.clone(), hi = cells.get(key).hi.clone();
  while (stack.length) {
    const [cx, cz] = stack.pop().split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const next = `${cx + dx},${cz + dz}`;
      const cell = cells.get(next);
      if (!cell || seen.has(next)) continue;
      // Only join cells whose vertical spans overlap, so stacked floors stay separate ladders.
      if (cell.lo.y > hi.y + 0.3 || cell.hi.y < lo.y - 0.3) continue;
      seen.add(next);
      stack.push(next);
      lo.min(cell.lo); hi.max(cell.hi);
    }
  }
  columns.push({ lo, hi });
}

// Rails: tall, thin columns of ladder geometry.
const rails = columns.filter(({ lo, hi }) => hi.y - lo.y >= 1.5 && Math.max(hi.x - lo.x, hi.z - lo.z) <= 0.45)
  .map(({ lo, hi }) => ({ x: (lo.x + hi.x) / 2, z: (lo.z + hi.z) / 2, bottom: lo.y, top: hi.y }));
const ladders = [];
const paired = new Set();
for (let i = 0; i < rails.length; i++) {
  if (paired.has(i)) continue;
  const a = rails[i];
  let best = -1, bestGap = Infinity;
  for (let j = 0; j < rails.length; j++) {
    if (j === i || paired.has(j)) continue;
    const b = rails[j];
    const dx = Math.abs(a.x - b.x), dz = Math.abs(a.z - b.z);
    const gap = Math.hypot(dx, dz);
    const overlap = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
    if (gap < 0.3 || gap > 1.1 || overlap < 1 || Math.min(dx, dz) > 0.12 || gap >= bestGap) continue;
    best = j; bestGap = gap;
  }
  if (best < 0) continue;
  paired.add(i); paired.add(best);
  const b = rails[best];
  const alongX = Math.abs(a.x - b.x) > Math.abs(a.z - b.z); // rails separated along X: the ladder faces along Z
  const cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2;
  const railBottom = Math.min(a.bottom, b.bottom), top = Math.max(a.top, b.top);
  const placed = (alongX ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]])
    .map(normal => placeLadder(cx, cz, railBottom, top, normal))
    .filter(Boolean)
    .sort((p, q) => q.score - p.score)[0];
  if (!placed) { console.log('no usable side for ladder at', [cx, railBottom, cz].map(n => +n.toFixed(2))); continue; }
  ladders.push({ ...placed.ladder, width: +Math.min(1.2, bestGap + 0.1).toFixed(4) });
}
console.log(`rails ${rails.length}, paired ${paired.size}`);

// Authoritative CS2 ladder volumes from the physics mesh (tools/cs2/extract-physics-ladders.py).
// Probe both faces because the physics mesh can sit behind the rendered rails.
function findNativeLanding(ladder, start) {
  const [x, y, z] = ladder.top;
  const [nx, nz] = ladder.normal;
  for (const drop of [0, 0.1, 0.2, 0.3]) {
    const top = y - drop;
    for (const depth of [-1.2, -0.95, -0.75, -0.55, -0.35, 0.3, 0.55, 0.75, 0.95]) {
      for (const side of [0, -0.27, 0.27, -0.5, 0.5]) {
        const x1 = x + nx * depth + nz * side, z1 = z + nz * depth - nx * side;
        const solids = near(x1, z1, 0.52, top - 0.9, top + 2);
        const heights = new Set(solids.map(s => s.y + s.h / 2));
        for (const height of heights) {
          if (height < top - 0.85 || height > top + 0.1 || !standingPosition({ x: x1, y: height, z: z1 }, solids)) continue;
          const candidate = { ...ladder, top: [x, top, z], landing: [x1, height, z1] };
          const player = { ...start };
          for (let tick = 0; tick < 430; tick++) {
            const climbing = stepLadder(player, { forward: 1 }, [candidate], near);
            if (player.ladderExit === candidate) return candidate;
            if (!climbing) stepPlayer(player, { forward: 1 }, solidsAt(player.x, player.y, player.z), { physics });
          }
        }
      }
    }
  }
  return ladder;
}

const nativeLadders = [];
const physicsArg = process.argv.indexOf('--physics');
if (physicsArg > 0) {
  for (const { min, max } of JSON.parse(await fs.readFile(process.argv[physicsArg + 1], 'utf8'))) {
    const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2;
    const thinX = max[0] - min[0] < max[2] - min[2];
    const face = (thinX ? max[0] - min[0] : max[2] - min[2]) / 2;
    const width = Math.min(4, thinX ? max[2] - min[2] : max[0] - min[0]);
    const candidates = [];
    for (const normal of thinX ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]]) {
      const [nx, nz] = normal;
      const yaw = Math.atan2(nx, nz);
      for (const offset of [face, face - 0.12, face + 0.12, face + 0.24]) {
        const x = cx + nx * offset, z = cz + nz * offset;
        const player = createPlayer({ x: x + nx * 0.85, y: min[1] + 0.6, z: z + nz * 0.85, yaw });
        for (let tick = 0; tick < 68; tick++) stepPlayer(player, {}, solidsAt(player.x, player.y, player.z), { physics });
        if (!player.grounded || Math.abs(player.y - min[1]) > 2 || player.y >= max[1] - 0.5) continue;
        const ladder = { bottom: [x, Math.min(min[1], player.y), z], top: [x, max[1], z], normal,
          width: +width.toFixed(4), reach: 0.75 };
        const start = { ...player };
        let peak = -Infinity;
        for (let tick = 0; tick < 500; tick++) {
          if (stepLadder(player, { forward: 1 }, [ladder], near)) {
            peak = Math.max(peak, player.y);
          } else stepPlayer(player, { forward: 1 }, solidsAt(player.x, player.y, player.z), { physics });
        }
        if (peak >= max[1] - 0.3) candidates.push({ ladder, peak, start });
      }
    }
    const placed = candidates.sort((a, b) => b.peak - a.peak)[0];
    if (!placed) { console.log('no verified climb for physics ladder at', [cx, min[1], cz]); continue; }
    // Physics ladders replace any model-derived ladder at the same spot.
    for (let i = ladders.length - 1; i >= 0; i--) {
      if (Math.hypot(ladders[i].bottom[0] - cx, ladders[i].bottom[2] - cz) < 1.5 && ladders[i].bottom[1] < max[1] && ladders[i].top[1] > min[1]) ladders.splice(i, 1);
    }
    const ladder = findNativeLanding(placed.ladder, placed.start);
    nativeLadders.push(ladder);
    console.log('physics ladder', JSON.stringify(ladder));
  }
}
// Keep only model-derived ladders a player can climb from the floor in front to the floor above. Decorative CS2 ladders
// that run into hatch frames or beams would otherwise grab the player and leave them stuck halfway.
function climbs(ladder) {
  const [nx, nz] = ladder.normal;
  const yaw = Math.atan2(nx, nz);
  for (const start of [0.6, 1.0]) {
    const player = createPlayer({ x: ladder.bottom[0] + nx * start, y: ladder.bottom[1] + 0.3, z: ladder.bottom[2] + nz * start, yaw });
    let attached = false;
    for (let tick = 0; tick < 960; tick++) {
      const climbing = tick > 64 && stepLadder(player, { forward: 1 }, [ladder], near);
      attached ||= climbing;
      if (!climbing) stepPlayer(player, tick > 64 ? { forward: 1, yaw } : { yaw }, solidsAt(player.x, player.y, player.z), { physics });
      // Reaching standing ground near the top counts; holding W afterwards may walk off the far side.
      if (attached && !climbing && player.grounded && player.y > ladder.top[1] - 1.2) return true;
    }
  }
  return false;
}
const climbable = ladders.filter(ladder => {
  const ok = climbs(ladder);
  if (!ok) console.log('dropped: not climbable to the floor above', JSON.stringify(ladder));
  return ok;
});
ladders.length = 0;
ladders.push(...climbable, ...nativeLadders);
console.log(`ladders: ${ladders.length}`);
for (const ladder of ladders) console.log(JSON.stringify(ladder));
const out = process.argv.indexOf('--write');
if (out > 0) {
  await fs.writeFile(process.argv[out + 1], JSON.stringify({
    schema: 'valorant-source-traversal-1', codename, scene: '', portals: [], ladders,
  }, null, 1));
  console.log('wrote', process.argv[out + 1]);
}
