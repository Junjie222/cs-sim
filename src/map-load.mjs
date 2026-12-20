import {
  createLocalWorldFromModel, loadEmbeddedGlb, loadHavenEmissive, loadHavenFog, loadHavenSky,
  loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, loadMapIrradiance, loadMapLocations, loadMapSkyPanorama,
  loadMapStationaryLights, loadMapSunShadow,
  MAX_LOCAL_SCENE_GLB_BYTES, parseLocalScene,
} from './local-scene.mjs';
import { COLLISION_CACHE_VERSION, deriveMeshCollision, resolveTeamSpawns, restoreMeshCollision } from './mesh-collision.mjs';
import { loadMapTraversal } from './map-traversal.mjs';
import { attachMapProps, prepareMapProps } from './map-props.mjs';
import { MAP_SITES } from './match.mjs';
import { disposePreparedMapBitmap, mapTextureBudget } from './map-textures.mjs';
import {
  CS_BAKED_LIGHTING_FILE, CS_BAKED_LIGHTING_LIMITS, CS_ENVIRONMENT_FILE, CS_ENVIRONMENT_MAX_BYTES, validateBakedLighting,
  validateEnvironment,
} from './cs-environment.mjs';

// The CS2 environment layer (write-environment.mjs). Maps without one keep their hand-tuned lighting.
export async function loadMapEnvironment(file, code) {
  if (!(file instanceof Blob) || file.name !== CS_ENVIRONMENT_FILE || file.size > CS_ENVIRONMENT_MAX_BYTES) return undefined;
  return validateEnvironment(JSON.parse(await file.text()), code);
}

// The baked lighting of a CS map: the CS2-fidelity layers (sun shadow and RGBM irradiance, install-baked-lighting.py)
// when the pack has them for this scene and the map has an environment layer to light it, else baked-irradiance.png.
// The RGBM atlas is only taken together with the shadow layer (its alpha holds no shadow).
export async function loadMapBakedLighting({ lightmapFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, stationaryFiles }, code,
  sceneSha256, environmentPromise) {
  const environment = await environmentPromise;
  let descriptor;
  // globalThis.strafeCsBakedLayers = 'off' keeps the old atlas, for A/B checks.
  if (environment && globalThis.strafeCsBakedLayers !== 'off' && bakedLightingFile instanceof Blob && bakedLightingFile.name === CS_BAKED_LIGHTING_FILE &&
      bakedLightingFile.size <= CS_BAKED_LIGHTING_LIMITS.descriptor) {
    descriptor = validateBakedLighting(JSON.parse(await bakedLightingFile.text()), code, sceneSha256);
  }
  // The shadow and RGBM layers decode together; the RGBM atlas only counts with its shadow.
  // CS2's stationary lights read direct_light_shadows the way the sun-shadow layer does, so they come with it.
  const [sunShadow, rgbmLayer, stationary] = await Promise.all([
    descriptor?.shadow ? loadMapSunShadow(sunShadowFile, code).catch(() => undefined) : undefined,
    descriptor?.shadow && descriptor.irradiance ? loadMapIrradiance(irradianceRgbmFile, code).catch(() => undefined) : undefined,
    descriptor?.shadow && globalThis.strafeCsStationaryLights !== 'off'
      ? loadMapStationaryLights(stationaryFiles, code, sceneSha256).catch(() => undefined) : undefined,
  ]);
  let rgbm = rgbmLayer;
  if (rgbm && !sunShadow) {
    disposePreparedMapBitmap(rgbm);
    rgbm.dispose();
    rgbm = undefined;
  }
  const irradiance = rgbm ?? await loadMapIrradiance(lightmapFile, code).catch(() => undefined);
  if (stationary && !sunShadow) {
    for (const texture of [stationary.shadows, stationary.cookies]) if (texture) disposePreparedMapBitmap(texture);
    for (const texture of [stationary.data, stationary.grid, stationary.shadows, stationary.cookies]) texture?.dispose();
  }
  return { irradiance, bakedLighting: sunShadow ? { ...descriptor, sunShadow, stationary } : undefined };
}

// The baked-lighting textures a map's view must release with it. The sun shadow and the stationary lights reach the
// shaders only through onBeforeCompile uniforms, and the lighting atlas may go unused (an RGBM atlas without its
// shadow layer), so the view's walk over material properties would miss them: each map load left 2 (Mirage) to 6
// (Train, Nuke) textures and their GPU memory behind.
export function mapOwnedTextures(irradiance, bakedLighting) {
  return [irradiance, bakedLighting?.sunShadow, ...Object.values(bakedLighting?.stationary ?? {})]
    .filter(value => value?.isTexture);
}

export async function prepareLocalMap(definition, manifest, model, {
  sceneSha256, terrainBase: terrainImage, colourFiles, skyModel, skyTexture, skyParts,
  fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, traversalFile, propFiles, lightmapFile, skyPanoramaFile,
  environmentFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, stationaryFiles,
}, multiDraw, { collisionCache, blockEncoder = null } = {}) {
  if (model.size > MAX_LOCAL_SCENE_GLB_BYTES) throw new Error('The map GLB must fit within 448 MiB.');
  const authored = manifest ? parseLocalScene(manifest) : null;
  if (authored && authored.id !== definition.id) throw new Error('The scene metadata belongs to a different map.');

  // A block encoder compresses the map's colour textures (block-encoder.mjs).
  const textureBudget = blockEncoder ? { ...mapTextureBudget(definition.id), encoder: blockEncoder } : mapTextureBudget(definition.id);
  const geometryPromise = model.rawBytes
    ? loadEmbeddedGlb(model.rawBytes, { textureBudget, releaseAfterUpload: true })
    : model.arrayBuffer().then(bytes => loadEmbeddedGlb(bytes, { textureBudget, releaseAfterUpload: true }));
  if (definition.external && Object.getOwnPropertyDescriptor(model, 'rawBytes')?.writable) model.rawBytes = undefined;
  const environmentPromise = definition.external
    ? loadMapEnvironment(environmentFile, definition.code).catch(() => undefined) : undefined;
  const timed = (name, promise) => {
    const start = globalThis.performance.now();
    return Promise.resolve(promise).finally(() => {
      try { globalThis.performance.measure(`load:scene ${name}`, { start }); } catch { /* best-effort */ }
    });
  };
  const [
    { scene: geometry }, terrainBase, sourceColors, sky, fog, emissive, sun, { sites, checkpoints, teams }, traversal,
    { irradiance, bakedLighting }, skyPanorama, environment, cachedCollision,
  ] = await Promise.all([
    timed('glb', geometryPromise),
    terrainImage ? loadHavenTerrainTexture(terrainImage).catch(() => undefined) : undefined,
    colourFiles?.length ? loadHavenSourceColors(colourFiles, true).catch(() => undefined) : undefined,
    loadHavenSky(skyModel, skyTexture, skyParts).catch(() => undefined),
    loadHavenFog(fogFile, definition.code).catch(() => undefined),
    loadHavenEmissive(emissiveManifest, emissiveMasks).catch(() => undefined),
    loadHavenSun(sunFile, definition.code).catch(() => undefined),
    loadMapLocations(sitesFile, sceneSha256).catch(() => ({})),
    loadMapTraversal(traversalFile, definition.code, sceneSha256).catch(() => undefined),
    timed('baked-lighting', loadMapBakedLighting({ lightmapFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, stationaryFiles }, definition.code, sceneSha256,
      environmentPromise).catch(() => ({}))),
    timed('sky', loadMapSkyPanorama(skyPanoramaFile, definition.code).catch(() => undefined)),
    timed('environment', environmentPromise),
    !authored && sceneSha256 && collisionCache ? collisionCache.get(definition.id).catch(() => null) : null,
  ]);

  const props = await timed('props', prepareMapProps(propFiles, definition.code, sceneSha256, geometry));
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
  // materialGroups stays off: its multi-map shader saved ~17 draws on Mirage but cost ~40% of the frame
  // (118 -> 68 FPS in a match) because every merged draw samples up to eight albedo maps. Simpler per-material
  // shaders are faster on this renderer.
  const worldStart = globalThis.performance.now();
  const scene = createLocalWorldFromModel(course, geometry, { castShadows: Boolean(authored),
    terrainBase, sourceColors, multiDraw, sky, fog, emissive, sun, irradiance, skyPanorama, environment, bakedLighting });
  scene.userData.ownedTextures = mapOwnedTextures(irradiance, bakedLighting);
  attachMapProps(course, scene, props);
  try { globalThis.performance.measure('load:scene world', { start: worldStart }); } catch { /* best-effort */ }
  return { course, scene };
}
