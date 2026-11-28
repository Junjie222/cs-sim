import {
  createLocalWorldFromModel, loadEmbeddedGlb, loadHavenEmissive, loadHavenFog, loadHavenSky,
  loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, loadMapLocations,
  MAX_LOCAL_SCENE_GLB_BYTES, parseLocalScene,
} from './local-scene.mjs';
import { deriveMeshCollision } from './mesh-collision.mjs';
import { loadMapTraversal } from './map-traversal.mjs';
import { attachMapProps } from './map-props.mjs';
import { MAP_SITES } from './match.mjs';

export async function prepareLocalMap(definition, manifest, model, {
  sceneSha256, terrainBase: terrainImage, colourFiles, skyModel, skyTexture, skyParts,
  fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, traversalFile, propFiles,
}, multiDraw) {
  if (model.size > MAX_LOCAL_SCENE_GLB_BYTES) throw new Error('The map GLB must fit within 256 MiB.');
  const authored = manifest ? parseLocalScene(manifest) : null;
  if (authored && authored.id !== definition.id) throw new Error('The scene metadata belongs to a different map.');

  const [
    { scene: geometry }, terrainBase, sourceColors, sky, fog, emissive, sun, { sites, checkpoints }, traversal,
  ] = await Promise.all([
    model.arrayBuffer().then(bytes => loadEmbeddedGlb(bytes)),
    terrainImage ? loadHavenTerrainTexture(terrainImage).catch(() => undefined) : undefined,
    colourFiles?.length ? loadHavenSourceColors(colourFiles, true).catch(() => undefined) : undefined,
    loadHavenSky(skyModel, skyTexture, skyParts).catch(() => undefined),
    loadHavenFog(fogFile, definition.code).catch(() => undefined),
    loadHavenEmissive(emissiveManifest, emissiveMasks).catch(() => undefined),
    loadHavenSun(sunFile, definition.code).catch(() => undefined),
    loadMapLocations(sitesFile, sceneSha256).catch(() => ({})),
    loadMapTraversal(traversalFile, definition.code, sceneSha256).catch(() => undefined),
  ]);

  const course = authored ?? { id: definition.id, name: definition.name, palette: { sky: '#96afc5' },
    ...deriveMeshCollision(geometry, sites ?? MAP_SITES[definition.id], checkpoints) };
  if (sceneSha256 || !authored) course.sceneSha256 = sceneSha256;
  if (sites) course.sites = sites;
  if (traversal) course.traversal = traversal;
  const scene = createLocalWorldFromModel(course, geometry, { castShadows: Boolean(authored),
    terrainBase, sourceColors, multiDraw, sky, fog, emissive, sun });
  await attachMapProps(course, scene, propFiles, definition.code, sceneSha256);
  return { course, scene };
}
