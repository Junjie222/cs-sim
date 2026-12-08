// Walks a player off the top of every ladder of an installed CS map pack with the app's own movement and reports
// whether it catches the ladder and climbs down to the floor below.
// usage: node tools/cs2/ladder-descend-check.mjs <codename> <map id>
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
  if (!ladder.landing) { console.log(`#${index} no landing`); continue; }
  const [lx, ly, lz] = ladder.landing;
  // Over the edge for a ladder on a wall; into the hatch toward the rails when the floor is beside the hole.
  const tx = ladder.top[0] + nx * 0.32 - lx, tz = ladder.top[2] + nz * 0.32 - lz;
  const behind = tx * nx + tz * nz > 0.1;
  // Facing out over the edge for a ladder on a wall. For a hatch, face the rails and sidestep into the hole.
  const yaw = behind ? Math.atan2(-nx, -nz) : Math.atan2(nx, nz);
  const player = createPlayer({ x: lx, y: ly + 0.3, z: lz, yaw });
  player.pitch = -0.5;
  let attachedAt = -1, minY = Infinity;
  for (let tick = 0; tick < 1400; tick++) {
    const solids = near(player.x, player.z, 1.2, player.y - 2.6, player.y + 3.6);
    // Hatch: face the rails, walk (sidestepping into line) toward them until the ladder is caught, then hold S.
    const side = (ladder.top[0] - player.x) * nz - (ladder.top[2] - player.z) * nx;
    const input = tick <= 64 ? {} : behind ? { forward: 1 } : attachedAt > 0 ? { forward: -1 }
      : { forward: 1, strafe: Math.abs(side) > 0.08 ? Math.sign(side) : 0 };
    const climbing = tick > 64 && stepLadder(player, { ...input, ladderScale: physics.ladderScale }, traversal.ladders, near);
    if (climbing && attachedAt < 0) attachedAt = tick;
    if (!climbing) stepPlayer(player, { ...input, yaw, pitch: -0.5 }, solids, { physics });
    if (attachedAt > 0) minY = Math.min(minY, player.y);
    if (attachedAt > 0 && player.grounded && !player.ladder && player.y < ladder.bottom[1] + 0.3) break;
  }
  const ok = attachedAt > 0 && minY < ladder.bottom[1] + 0.3;
  if (ok) passed++;
  console.log(`#${index} ${ok ? 'ok  ' : 'FAIL'} attach=${attachedAt} bottom=${ladder.bottom[1].toFixed(2)} landing=${ly.toFixed(2)} lowest=${minY.toFixed(2)} end=${[player.x, player.y, player.z].map(n => n.toFixed(2))} ladder=${!!player.ladder}`);
}
console.log(`${passed}/${traversal.ladders.length} ladders climbed down`);
