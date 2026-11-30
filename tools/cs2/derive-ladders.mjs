// Derives ladder volumes for an installed CS2 map pack from its ladder models: pairs of tall rail columns,
// faced toward the side that is open in the map's collision.
// usage: node tools/cs2/derive-ladders.mjs <codename> <map id> [--write <traversal.json>]
import fs from 'node:fs/promises';
import { Vector3 } from 'three';
import os from 'node:os';
import path from 'node:path';
import { loadEmbeddedGlb } from '../../src/local-scene.mjs';
import { deriveMeshCollision } from '../../src/mesh-collision.mjs';
import { PLAYER_RADIUS, STAND_HEIGHT } from '../../src/movement.mjs';

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
const [codename, mapId] = process.argv.slice(2);
const pack = path.join(os.homedir(), 'Documents', 'cs-sim', 'maps', codename);
const bytes = await fs.readFile(`${pack}/scene.glb`);
const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
scene.updateMatrixWorld(true);
const sites = JSON.parse(await fs.readFile(`${pack}/source-sites/sites.json`, 'utf8'));
const grid = deriveMeshCollision(scene, [], sites.checkpoints, mapId);
const near = (x, y, z, r = 1) => grid.nearbySolids(x, z, r, y - 2.6, y + 3.6);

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
  const bottom = Math.min(a.bottom, b.bottom), top = Math.max(a.top, b.top);
  const midY = bottom + Math.min((top - bottom) / 2, 1.2);
  const blocked = (x, z) => near(x, midY, z, PLAYER_RADIUS + 0.05).some(s => !s.landingEdges &&
    Math.abs(x - s.x) < s.w / 2 + PLAYER_RADIUS && Math.abs(z - s.z) < s.d / 2 + PLAYER_RADIUS &&
    midY < s.y + s.h / 2 && midY + STAND_HEIGHT * 0.5 > s.y - s.h / 2);
  const reach = 0.6;
  const sides = alongX
    ? [[0, 1, cx, cz + reach, cx, cz - reach], [0, -1, cx, cz - reach, cx, cz + reach]]
    : [[1, 0, cx + reach, cz, cx - reach, cz], [-1, 0, cx - reach, cz, cx + reach, cz]];
  const scored = sides.map(([nx, nz, ox, oz, wx, wz]) => ({ normal: [nx, nz], score: (blocked(ox, oz) ? 0 : 2) + (blocked(wx, wz) ? 1 : 0) }));
  scored.sort((p, q) => q.score - p.score);
  if (scored[0].score < 2) { console.log('ladder without an open side at', [cx, midY, cz].map(n => +n.toFixed(2))); continue; }
  const point = y => [+cx.toFixed(4), +y.toFixed(4), +cz.toFixed(4)];
  ladders.push({ bottom: point(bottom), top: point(top), width: +Math.min(1.2, bestGap + 0.1).toFixed(4), normal: scored[0].normal });
}
console.log(`rails ${rails.length}, paired ${paired.size}`);
console.log(`ladders: ${ladders.length}`);
for (const ladder of ladders) console.log(JSON.stringify(ladder));
const out = process.argv.indexOf('--write');
if (out > 0) {
  await fs.writeFile(process.argv[out + 1], JSON.stringify({
    schema: 'valorant-source-traversal-1', codename, scene: '', portals: [], ladders,
  }, null, 1));
  console.log('wrote', process.argv[out + 1]);
}
