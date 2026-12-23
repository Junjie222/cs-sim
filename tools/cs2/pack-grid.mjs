// The collision of an installed CS map pack as the app moves a player in it: the scene's own collision plus its player
// clips. For headless tools. COLLISION_CACHE=<folder> keeps the grids, under the names tools/smoke/map-bots.mjs uses.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import prepared from '../../src/prepared-catalog.cjs';
import { loadEmbeddedGlb, loadMapLocations } from '../../src/local-scene.mjs';
import { MAP_SITES } from '../../src/match.mjs';
import { COLLISION_CACHE_VERSION, deriveMeshCollision, restoreMeshCollision } from '../../src/mesh-collision.mjs';
import { loadPlayerClips } from '../../src/player-clips.mjs';

export async function loadPackGrid(code, { cacheFolder = process.env.COLLISION_CACHE } = {}) {
  // A converted CS:GO map that is held out of the menu has no entry; it has no rules of its own either.
  const definition = prepared.standardMaps.find(map => map.code === code) ?? (code.startsWith('csgo_') ? { id: 'local-csgo', code } : undefined);
  if (!definition) throw new Error(`${code} is not in the map catalog`);
  const pack = path.join(homedir(), 'Documents', 'cs-sim', 'maps', code);
  const manifest = JSON.parse(await readFile(path.join(pack, 'map-manifest.json'), 'utf8'));
  const hash = manifest.scene.sha256;
  const layer = name => readFile(path.join(pack, name)).then(data => new Blob([data]), () => undefined);
  const locations = await loadMapLocations(await layer('source-sites/sites.json'), hash).catch(() => ({})) ?? {};
  const clips = await loadPlayerClips(await layer('source-clips/player.json'), code, hash).catch(() => undefined);
  const sites = locations.sites ?? locations.objectives ?? MAP_SITES[definition.id];
  const part = createHash('sha256').update(JSON.stringify([sites, locations.checkpoints])).digest('hex').slice(0, 8);
  const cacheFile = cacheFolder && path.join(cacheFolder, `${code}-${hash.slice(0, 12)}-${part}-v${COLLISION_CACHE_VERSION}.bin`);
  let grid = cacheFile && restoreMeshCollision(await readFile(cacheFile).then(data => v8.deserialize(data), () => null));
  if (!grid) {
    // Only vertex data is used here: the texture images are not decoded.
    globalThis.self = globalThis;
    globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
    const bytes = await readFile(path.join(pack, 'scene.glb'));
    const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    scene.updateMatrixWorld(true);
    grid = deriveMeshCollision(scene, sites, locations.checkpoints, definition.name ? definition.id : 'local-csgo-mirage', clips);
    if (cacheFile && grid.cacheData) {
      await mkdir(cacheFolder, { recursive: true });
      await writeFile(cacheFile, v8.serialize(grid.cacheData));
    }
  }
  return { pack, manifest, hash, definition, near: clips ? clips.wrap(grid.nearbySolids) : grid.nearbySolids };
}
