// Walks a player into every ladder of an installed CS map pack with the app's own movement and reports
// whether it attaches, reaches the top and ends standing on the floor above.
// usage: node tools/cs2/ladder-check.mjs <codename> <map id>
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadEmbeddedGlb } from '../../src/local-scene.mjs';
import { deriveMeshCollision } from '../../src/mesh-collision.mjs';
import { loadMapTraversal, stepLadder } from '../../src/map-traversal.mjs';
import { createPlayer, MOVEMENT_PRESETS, stepPlayer } from '../../src/movement.mjs';

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
const [codename, mapId] = process.argv.slice(2);
const pack = path.join(os.homedir(), 'Documents', 'cs-sim', 'maps', codename);
const manifest = JSON.parse(await fs.readFile(path.join(pack, 'map-manifest.json'), 'utf8'));
const bytes = await fs.readFile(path.join(pack, 'scene.glb'));
const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const sites = JSON.parse(await fs.readFile(path.join(pack, 'source-sites/sites.json'), 'utf8'));
const grid = deriveMeshCollision(scene, [], sites.checkpoints, mapId);
const traversal = await loadMapTraversal(new Blob([await fs.readFile(path.join(pack, 'source-traversal/traversal.json'))]),
  codename, manifest.scene.sha256);
if (!traversal) throw new Error('traversal.json did not validate');
const physics = MOVEMENT_PRESETS[process.env.PRESET ?? 'csgo-kz'].physics;
const near = (x, z, r, lo, hi) => grid.nearbySolids(x, z, r, lo, hi);

let passed = 0;
for (const [index, ladder] of traversal.ladders.entries()) {
  const [nx, nz] = ladder.normal;
  const yaw = Math.atan2(nx, nz);
  // Start 1 m out from the ladder, dropped onto whatever floor is there.
  const player = createPlayer({ x: ladder.bottom[0] + nx * 1.0, y: ladder.bottom[1] + 1.2, z: ladder.bottom[2] + nz * 1.0, yaw });
  let attachedAt = -1, maxY = -Infinity, startY = null, minGap = Infinity;
  let reachedTop = false;
  for (let tick = 0; tick < 900; tick++) {
    const solids = near(player.x, player.z, 1.2, player.y - 2.6, player.y + 3.6);
    const climbing = tick > 64 && stepLadder(player, { forward: 1, ladderScale: physics.ladderScale }, traversal.ladders, near);
    if (climbing && attachedAt < 0) attachedAt = tick;
    if (!climbing) stepPlayer(player, tick > 64 ? { forward: 1, yaw } : { yaw }, solids, { physics });
    if (tick === 64) startY = player.y;
    if (tick > 64) minGap = Math.min(minGap, (player.x - ladder.bottom[0]) * nx + (player.z - ladder.bottom[2]) * nz);
    if (tick > 64) maxY = Math.max(maxY, player.y);
    if (attachedAt > 0 && !climbing && player.grounded && player.y > ladder.top[1] - 1.2) reachedTop = true;
    if (process.env.TRACE == index && climbing && !globalThis.__lastBlock) {
      const y = player.y + 5.08 / 128, h = 72 / 39.37;
      const hits = near(player.x, player.z, 0.45, y, y + h).filter(s => !s.landingEdges && Math.abs(player.x - s.x) < s.w / 2 + 0.32 && Math.abs(player.z - s.z) < s.d / 2 + 0.32 && y + h > s.y - s.h / 2 && y < s.y + s.h / 2);
      if (hits.length) { globalThis.__lastBlock = 1; console.log('  next tick blocked at', [player.x, player.y, player.z].map(n => n.toFixed(2)), hits.slice(0, 5).map(s => `x${(s.x - s.w/2).toFixed(2)}..${(s.x + s.w/2).toFixed(2)} y${(s.y - s.h/2).toFixed(2)}..${(s.y + s.h/2).toFixed(2)} z${(s.z - s.d/2).toFixed(2)}..${(s.z + s.d/2).toFixed(2)}`)); }
    }
    if (process.env.TRACE == index && tick % 20 === 0) console.log(`  t${tick} ${climbing ? 'L' : '-'} pos ${[player.x, player.y, player.z].map(n => n.toFixed(2))} v ${[player.vx, player.vy, player.vz].map(n => n.toFixed(2))} g=${player.grounded} cd=${(player.ladderCooldown ?? 0).toFixed(2)}`);
  }
  const climbed = maxY - startY;
  if (process.env.WHY && player.ladder) {
    const h = player.crouched ? 54 / 39.37 : 72 / 39.37;
    const y = player.y + 0.05;
    const blockers = near(player.x, player.z, 0.5, y - 0.1, y + h + 0.1).filter(s => !s.landingEdges &&
      Math.abs(player.x - s.x) < s.w / 2 + 0.32 && Math.abs(player.z - s.z) < s.d / 2 + 0.32 && y < s.y + s.h / 2 && y + h > s.y - s.h / 2);
    console.log(`   stalled at ${[player.x, player.y, player.z].map(n => n.toFixed(2))}; blockers:`, blockers.slice(0, 4).map(s =>
      `x${s.x.toFixed(2)}±${(s.w / 2).toFixed(2)} y${(s.y - s.h / 2).toFixed(2)}..${(s.y + s.h / 2).toFixed(2)} z${s.z.toFixed(2)}±${(s.d / 2).toFixed(2)}`));
  }
  const ok = reachedTop;
  if (ok) passed++;
  console.log(`#${index} ${ok ? 'ok  ' : 'FAIL'} attach=${attachedAt} start=${startY?.toFixed(2)} bottom=${ladder.bottom[1].toFixed(2)} ` +
    `top=${ladder.top[1].toFixed(2)} climbed=${climbed.toFixed(2)} closest=${minGap.toFixed(2)} end=${player.y.toFixed(2)} grounded=${player.grounded}`);
}
console.log(`${passed}/${traversal.ladders.length} ladders climbed to the floor above`);
