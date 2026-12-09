import {
  createLocalWorldFromModel, loadEmbeddedGlb, loadHavenEmissive, loadHavenFog, loadHavenSky,
  loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, loadMapIrradiance, loadMapLocations, loadMapSkyPanorama,
  MAX_LOCAL_SCENE_GLB_BYTES, parseLocalScene,
} from './local-scene.mjs';
import { COLLISION_CACHE_VERSION, deriveMeshCollision, resolveTeamSpawns, restoreMeshCollision } from './mesh-collision.mjs';
import { loadMapTraversal } from './map-traversal.mjs';
import { attachMapProps, prepareMapProps } from './map-props.mjs';
import { MAP_SITES } from './match.mjs';
import { mapTextureBudget } from './map-textures.mjs';
import { CS_ENVIRONMENT_FILE, CS_ENVIRONMENT_MAX_BYTES, validateEnvironment } from './cs-environment.mjs';

// The CS2 environment layer (write-environment.mjs). Maps without one keep their hand-tuned lighting.
export async function loadMapEnvironment(file, code) {
  if (!(file instanceof Blob) || file.name !== CS_ENVIRONMENT_FILE || file.size > CS_ENVIRONMENT_MAX_BYTES) return undefined;
  return validateEnvironment(JSON.parse(await file.text()), code);
}

export async function prepareLocalMap(definition, manifest, model, {
  sceneSha256, terrainBase: terrainImage, colourFiles, skyModel, skyTexture, skyParts,
  fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, traversalFile, propFiles, lightmapFile, skyPanoramaFile,
  environmentFile,
}, multiDraw, { collisionCache, performance = false } = {}) {
  if (model.size > MAX_LOCAL_SCENE_GLB_BYTES) throw new Error('The map GLB must fit within 448 MiB.');
  const authored = manifest ? parseLocalScene(manifest) : null;
  if (authored && authored.id !== definition.id) throw new Error('The scene metadata belongs to a different map.');

  const textureBudget = mapTextureBudget(definition.id, performance);
  const geometryPromise = model.rawBytes
    ? loadEmbeddedGlb(model.rawBytes, { textureBudget, releaseAfterUpload: true })
    : model.arrayBuffer().then(bytes => loadEmbeddedGlb(bytes, { textureBudget, releaseAfterUpload: true }));
  if (definition.external && Object.getOwnPropertyDescriptor(model, 'rawBytes')?.writable) model.rawBytes = undefined;
  const [
    { scene: geometry }, terrainBase, sourceColors, sky, fog, emissive, sun, { sites, checkpoints, teams }, traversal, irradiance, skyPanorama,
    environment, cachedCollision,
  ] = await Promise.all([
    geometryPromise,
    terrainImage ? loadHavenTerrainTexture(terrainImage).catch(() => undefined) : undefined,
    colourFiles?.length ? loadHavenSourceColors(colourFiles, true).catch(() => undefined) : undefined,
    loadHavenSky(skyModel, skyTexture, skyParts).catch(() => undefined),
    loadHavenFog(fogFile, definition.code).catch(() => undefined),
    loadHavenEmissive(emissiveManifest, emissiveMasks).catch(() => undefined),
    loadHavenSun(sunFile, definition.code).catch(() => undefined),
    loadMapLocations(sitesFile, sceneSha256).catch(() => ({})),
    loadMapTraversal(traversalFile, definition.code, sceneSha256).catch(() => undefined),
    loadMapIrradiance(lightmapFile, definition.code).catch(() => undefined),
    loadMapSkyPanorama(skyPanoramaFile, definition.code).catch(() => undefined),
    definition.external ? loadMapEnvironment(environmentFile, definition.code).catch(() => undefined) : undefined,
    !authored && sceneSha256 && collisionCache ? collisionCache.get(definition.id).catch(() => null) : null,
  ]);

  const props = await prepareMapProps(propFiles, definition.code, sceneSha256, geometry);
  let course;
  if (authored) {
    course = authored;
  } else {
    const effectiveSites = sites ?? MAP_SITES[definition.id];
    const sitesKey = JSON.stringify([effectiveSites ?? null, checkpoints ?? null,
      ...(props?.staticExclusions.length ? [props.staticExclusions] : [])]);
    const restored = cachedCollision && cachedCollision.version === COLLISION_CACHE_VERSION &&
      cachedCollision.sceneSha256 === sceneSha256 && cachedCollision.sitesKey === sitesKey
      ? restoreMeshCollision(cachedCollision) : null;
    const derived = restored ?? deriveMeshCollision(geometry, effectiveSites, checkpoints, definition.id);
    if (!restored && sceneSha256 && collisionCache && derived.cacheData) {
      void collisionCache.put({ id: definition.id, sceneSha256, sitesKey, ...derived.cacheData }).catch(() => {});
    }
    course = {
      id: definition.id,
      name: definition.name,
      palette: { sky: '#96afc5' },
      spawn: derived.spawn,
      checkpoints: derived.checkpoints,
      nearbySolids: derived.nearbySolids,
      ...(derived.matchSpawns && { matchSpawns: derived.matchSpawns }),
    };
    const solidsDescriptor = Object.getOwnPropertyDescriptor(derived, 'solids');
    if (solidsDescriptor) Object.defineProperty(course, 'solids', solidsDescriptor);
  }
  if (sceneSha256 || !authored) course.sceneSha256 = sceneSha256;
  if (sites) course.sites = sites;
  const teamSpawns = resolveTeamSpawns(teams, course.nearbySolids);
  if (teamSpawns) course.teamSpawns = teamSpawns;
  if (traversal) course.traversal = traversal;
  const scene = createLocalWorldFromModel(course, geometry, { castShadows: Boolean(authored),
    terrainBase, sourceColors, multiDraw, sky, fog, emissive, sun, irradiance, skyPanorama, environment });
  attachMapProps(course, scene, props);
  return { course, scene };
}
