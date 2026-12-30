import {
  createLocalWorldFromModel, loadEmbeddedGlb, loadHavenEmissive, loadHavenFog, loadHavenSky,
  loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, loadMapIrradiance, loadMapLocations, loadMapSkyPanorama,
  loadMapStationaryLights, loadMapSunShadow,
  MAX_LOCAL_SCENE_GLB_BYTES, parseLocalScene,
} from './local-scene.mjs';
import { deriveSurfaceMap } from './step-sounds.mjs';
import { COLLISION_CACHE_VERSION, deriveMeshCollision, resolveTeamSpawns, restoreMeshCollision } from './mesh-collision.mjs';
import { checkLadderLandings, loadMapTraversal, portalLanding } from './map-traversal.mjs';
import { attachMapProps, prepareMapProps } from './map-props.mjs';
import { attachMapLocations } from './map-locations.mjs';
import { MAP_SITES, usesCapsules } from './match.mjs';
import { deriveWallSurfaces } from './wall-surfaces.mjs';
import { loadPlayerClips } from './player-clips.mjs';
import { takeSceneCollision } from './scene-collision.mjs';
import { disposePreparedMapBitmap, mapTextureBudget } from './map-textures.mjs';
import { openWorld } from './map-world.mjs';
import { openSkybox } from './map-skybox.mjs';
import { openSource1World } from './source1-world.mjs';
import { readAmbientCubes } from './map-ambient.mjs';
import { readEyeGrid } from './eye-exposure.mjs';
import { lightPropsWithLamps } from './prop-lamps.mjs';
import { paintProps } from './prop-paint.mjs';
import { readWindows } from './cs-windows.mjs';
import {
  authoredExposure, CS_BAKED_LIGHTING_FILE, CS_BAKED_LIGHTING_LIMITS, CS_ENVIRONMENT_FILE, CS_ENVIRONMENT_MAX_BYTES, validateBakedLighting,
  validateEnvironment,
} from './cs-environment.mjs';

// The CS2 environment layer (write-environment.mjs). Maps without one keep their hand-tuned lighting.
export async function loadMapEnvironment(file, code) {
  if (!(file instanceof Blob) || file.name !== CS_ENVIRONMENT_FILE || file.size > CS_ENVIRONMENT_MAX_BYTES) return undefined;
  const environment = validateEnvironment(JSON.parse(await file.text()), code);
  // A CS:GO map's ambient cubes; a pack from before them keeps the one light of the whole map.
  const cubes = await readAmbientCubes(environment).catch(() => undefined);
  // What its picture adapts to; without it the exposure stays at the one of the whole map.
  const eyeGrid = await readEyeGrid(environment, authoredExposure(environment)).catch(() => undefined);
  // What its glass mirrors and which windows glow; without it they are plain sheets.
  const windows = await readWindows(environment).catch(() => undefined);
  return cubes || eyeGrid || environment?.windows ? { ...environment, windows, eye: undefined, eyeGrid, ...(cubes && { ambient: undefined, ambientCubes: cubes }) } : environment;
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

export async function prepareLocalMap(definition, manifest, model, layers, multiDraw, options = {}) {
  // The source textures only replace a map's look where CS2's own lighting layers are there to light them.
  const { environmentFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, worldFiles, worldLightFiles, skyboxFiles } = layers;
  const world = definition.external && multiDraw && worldFiles?.materials && environmentFile && bakedLightingFile && sunShadowFile && irradianceRgbmFile &&
    globalThis.strafeCsBakedLayers !== 'off' ? await openWorld({ files: worldFiles, light: worldLightFiles },
      { renderer: options.renderer, mapCode: definition.code, sceneSha256: layers.sceneSha256, detail: options.worldDetail })
    : multiDraw && environmentFile ? openSource1World(definition.code, options.renderer) : undefined;
  try {
    const prepared = await prepareScene(definition, manifest, model, layers, multiDraw, { ...options, world });
    if (skyboxFiles && world?.batches && globalThis.strafeWorldSky !== false) await addSkybox(prepared.scene, world, skyboxFiles, definition, layers, options);
    await world?.ready();
    return prepared;
  } catch (error) {
    world?.dispose();
    throw error;
  }
}

// The hills and houses behind the map (map-skybox.mjs). A map without them, or whose sky cannot be read, keeps its panorama.
async function addSkybox(scene, world, files, definition, { sceneSha256 }, { renderer, worldDetail }) {
  let sky;
  const start = globalThis.performance.now();
  try {
    sky = await openSkybox(files, { renderer, mapCode: definition.code, sceneSha256, detail: worldDetail });
    if (!sky) return;
    world.own(sky.dispose);
    sky.addTo(scene, world.ambient);
    await sky.ready();
    try { globalThis.performance.measure('load:world sky', { start }); } catch { /* best-effort */ }
  } catch (error) {
    sky?.dispose();
    console.warn(`The 3D sky of ${definition.code} stays off:`, error);
  }
}

async function prepareScene(definition, manifest, model, {
  sceneSha256, terrainBase: terrainImage, colourFiles, skyModel, skyTexture, skyParts,
  fogFile, emissiveManifest, emissiveMasks, sunFile, sitesFile, traversalFile, playerClipsFile, propFiles, lightmapFile, skyPanoramaFile,
  environmentFile, bakedLightingFile, sunShadowFile, irradianceRgbmFile, stationaryFiles,
}, multiDraw, { collisionCache, blockEncoder = null, world } = {}) {
  if (model.size > MAX_LOCAL_SCENE_GLB_BYTES) throw new Error('The map GLB must fit within 448 MiB.');
  const authored = manifest ? parseLocalScene(manifest) : null;
  if (authored && authored.id !== definition.id) throw new Error('The scene metadata belongs to a different map.');

  // A block encoder compresses the map's colour textures (block-encoder.mjs).
  // CS:GO's normal maps come out of the same kind of blocks, so theirs are compressed again as well.
  const textureBudget = blockEncoder ? { ...mapTextureBudget(definition.id), encoder: blockEncoder, encodeNormals: /^csgo_/.test(definition.code) } : mapTextureBudget(definition.id);
  const ownedScene = definition.external && Object.getOwnPropertyDescriptor(model, 'rawBytes')?.writable ? model.rawBytes : null;
  const geometryPromise = model.rawBytes
    ? loadEmbeddedGlb(model.rawBytes, { textureBudget, releaseAfterUpload: true, world, discardInput: Boolean(ownedScene) })
    : model.arrayBuffer().then(bytes => loadEmbeddedGlb(bytes, { textureBudget, releaseAfterUpload: true, world }));
  if (ownedScene) model.rawBytes = undefined;
  const environmentPromise = definition.external
    ? loadMapEnvironment(environmentFile, definition.code).catch(() => undefined) : undefined;
  const timed = (name, promise) => {
    const start = globalThis.performance.now();
    return Promise.resolve(promise).finally(() => {
      try { globalThis.performance.measure(`load:scene ${name}`, { start }); } catch { /* best-effort */ }
    });
  };
  const [
    { scene: geometry }, terrainBase, sourceColors, sky, fog, emissive, sun, locations, traversal,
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

  // Before anything is cut from the scene or merged: the lamps go into the light of its props.
  // Like every other layer, one that cannot be used leaves the map as it is without it.
  try {
    if (environment?.lamps) lightPropsWithLamps(geometry, environment);
    if (environment?.paint) await paintProps(geometry, environment);
  } catch (error) { console.warn(`The lamps on the props of ${definition.code} stay off:`, error); }

  // The pack's own places. MAP_SITES only stands in for packs made before their sites came from the game's files.
  const { checkpoints, teams } = locations;
  const sites = locations.sites ?? locations.objectives;
  // What breaks comes out first: a CS:GO map's breakables are cut from its drawn surfaces and from its collision.
  const props = await timed('props', prepareMapProps(propFiles, definition.code, sceneSha256, geometry));
  // CS:GO maps bring the game's own collision in the scene; it is never drawn.
  const solidGeometry = definition.external ? takeSceneCollision(geometry) : undefined;
  const clips = definition.external && await loadPlayerClips(playerClipsFile, definition.code, sceneSha256).catch(() => undefined);
  let course;
  if (authored) {
    course = authored;
  } else {
    const effectiveSites = sites ?? MAP_SITES[definition.id];
    const sitesKey = JSON.stringify([effectiveSites ?? null, checkpoints ?? null, clips?.cacheKey,
      ...(props?.staticExclusions.length ? [props.staticExclusions] : [])]);
    const restored = cachedCollision && cachedCollision.version === COLLISION_CACHE_VERSION &&
      cachedCollision.sceneSha256 === sceneSha256 && cachedCollision.sitesKey === sitesKey
      ? restoreMeshCollision(cachedCollision) : null;
    const derived = restored ?? deriveMeshCollision(solidGeometry ?? geometry, effectiveSites, checkpoints, definition.id, clips);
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
    // Material names per floor box, for footstep and landing sounds; read before the scene is batched.
    try { course.surfaces = deriveSurfaceMap(geometry); } catch { /* sounds fall back to concrete */ }
    // What the walls of a Counter-Strike map are made of, for the "CS2 materials" wall setting.
    if (usesCapsules({ map: definition })) {
      try { course.wallSurfaces = deriveWallSurfaces(geometry); } catch { /* every wall then counts as concrete */ }
    }
    const solidsDescriptor = Object.getOwnPropertyDescriptor(derived, 'solids');
    if (solidsDescriptor) Object.defineProperty(course, 'solids', solidsDescriptor);
  }
  if (sceneSha256 || !authored) course.sceneSha256 = sceneSha256;
  attachMapLocations(course, locations);
  const teamSpawns = resolveTeamSpawns(teams, clips ? clips.wrap(course.nearbySolids) : course.nearbySolids);
  if (teamSpawns) course.teamSpawns = teamSpawns;
  if (traversal) course.traversal = traversal;
  // KZ maps: the room most portals lead to (the long jump room) is a start point of its own.
  if (definition.solo && traversal?.portals?.length && course.nearbySolids) {
    const counts = new Map();
    for (const portal of traversal.portals) counts.set(portal.destination.join(','), (counts.get(portal.destination.join(',')) ?? 0) + 1);
    const popular = [...traversal.portals].sort((a, b) => counts.get(b.destination.join(',')) - counts.get(a.destination.join(',')))[0];
    const landing = portalLanding(popular, course.nearbySolids);
    if (landing && !course.checkpoints.some(point => point.id === 'lj-room')) {
      course.checkpoints = [...course.checkpoints, { ...landing, yaw: popular.yaw ?? 0, pitch: 0, id: 'lj-room', name: 'Long jump room',
        description: 'Start in the long jump room.' }];
    }
  }
  // materialGroups stays off: its multi-map shader saved ~17 draws on Mirage but cost ~40% of the frame
  // (118 -> 68 FPS in a match) because every merged draw samples up to eight albedo maps. Simpler per-material
  // shaders are faster on this renderer.
  const worldStart = globalThis.performance.now();
  const scene = createLocalWorldFromModel(course, geometry, { castShadows: Boolean(authored),
    terrainBase, sourceColors, multiDraw, sky, fog, emissive, sun, irradiance, skyPanorama, environment, bakedLighting, world });
  scene.userData.ownedTextures = [...mapOwnedTextures(irradiance, bakedLighting), ...(scene.userData.ownedTextures ?? [])];
  attachMapProps(course, scene, props);
  course.eyeGrid = environment?.eyeGrid;
  if (clips && course.nearbySolids) {
    course.nearbyPlayerSolids = clips.wrap(course.nearbySolids);
    if (definition.id === 'local-csgo-overpass') course.nearbySurfSolids = clips.wrap(course.nearbySolids, true);
  }
  if (traversal) traversal.ladders = checkLadderLandings(traversal.ladders, course.nearbyPlayerSolids ?? course.nearbySolids,
    { holdTop: definition.code?.startsWith('csgo_') });
  try { globalThis.performance.measure('load:scene world', { start: worldStart }); } catch { /* best-effort */ }
  return { course, scene };
}
