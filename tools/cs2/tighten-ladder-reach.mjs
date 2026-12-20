// Gives each ladder of an installed CS map pack the shortest grab distance that still lets a simulated player
// climb it from the floor in front to the floor above. CS2 attaches a player to a ladder only when the hull
// touches it; a longer reach is kept only where a ledge or tread holds the player further out.
// usage: node tools/cs2/tighten-ladder-reach.mjs <codename> <map id> [--write]
// --write keeps the previous file as traversal.before-reach.json and re-pins the layer's sha256 in map-manifest.json
// (the app drops a pinned layer whose hash does not match), keeping the old manifest as map-manifest.before-reach.json.
import { createHash } from 'node:crypto';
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
const write = process.argv.includes('--write');
const pack = path.join(os.homedir(), 'Documents', 'cs-sim', 'maps', codename);
const file = path.join(pack, 'source-traversal', 'traversal.json');
const manifest = JSON.parse(await fs.readFile(path.join(pack, 'map-manifest.json'), 'utf8'));
const bytes = await fs.readFile(path.join(pack, 'scene.glb'));
const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const sites = JSON.parse(await fs.readFile(path.join(pack, 'source-sites/sites.json'), 'utf8'));
const grid = deriveMeshCollision(scene, [], sites.checkpoints, mapId);
const text = await fs.readFile(file, 'utf8');
const data = JSON.parse(text);
if (!await loadMapTraversal(new Blob([text]), codename, manifest.scene.sha256)) throw new Error('traversal.json did not validate');
const physics = MOVEMENT_PRESETS[process.env.PRESET ?? 'csgo-kz'].physics;
const near = (x, z, r, lo, hi) => grid.nearbySolids(x, z, r, lo, hi);

// Same climb as tools/cs2/ladder-check.mjs: start 1 m out, walk in, and end standing on the floor above.
function climbs(ladder) {
  const [nx, nz] = ladder.normal;
  const yaw = Math.atan2(nx, nz);
  const player = createPlayer({ x: ladder.bottom[0] + nx, y: ladder.bottom[1] + 1.2, z: ladder.bottom[2] + nz, yaw });
  let attached = false;
  for (let tick = 0; tick < 900; tick++) {
    const climbing = tick > 64 && stepLadder(player, { forward: 1, ladderScale: physics.ladderScale }, [ladder], near);
    attached ||= climbing;
    if (!climbing) stepPlayer(player, tick > 64 ? { forward: 1, yaw } : { yaw },
      near(player.x, player.z, 1.2, player.y - 2.6, player.y + 3.6), { physics });
    if (attached && !climbing && player.grounded && player.y > ladder.top[1] - 1.2) return true;
  }
  return false;
}

const REACHES = [undefined, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.85, 1, 1.25, 1.5];
let changed = 0;
for (const [index, ladder] of data.ladders.entries()) {
  const before = ladder.reach;
  if (!climbs({ ...ladder })) { console.log(`#${index} does not climb as installed; left as is`); continue; }
  const reach = REACHES.find(r => (r === undefined || before === undefined || r <= before) && climbs({ ...ladder, reach: r }));
  if (reach === before) { console.log(`#${index} reach ${before ?? 'default'} kept`); continue; }
  if (reach === undefined) delete ladder.reach; else ladder.reach = reach;
  changed++;
  console.log(`#${index} reach ${before ?? 'default'} -> ${reach ?? 'default'}`);
}
if (write && changed) {
  await fs.copyFile(file, path.join(pack, 'source-traversal', 'traversal.before-reach.json'));
  const text = JSON.stringify(data);
  await fs.writeFile(file, text);
  const manifestFile = path.join(pack, 'map-manifest.json');
  const layer = manifest.layers?.source_traversal;
  if (layer?.file === 'source-traversal/traversal.json') {
    await fs.copyFile(manifestFile, path.join(pack, 'map-manifest.before-reach.json'));
    layer.sha256 = createHash('sha256').update(text).digest('hex');
    if ('bytes' in layer) layer.bytes = Buffer.byteLength(text);
    await fs.writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  console.log(`wrote ${changed} ladder(s) to ${file} and re-pinned it in map-manifest.json`);
} else console.log(`${changed} ladder(s) would change${write ? '' : ' (dry run; pass --write)'}`);
