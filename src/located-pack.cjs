const { constants, readFileSync } = require('node:fs');
const { open, readdir, readFile, realpath, rename, stat, unlink, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { maps, heldMaps, addedFirearms, weaponCodeToSlot, agentCatalog, skinDisplayNames, meleeDisplayNames, butterflyCombVariant, p250Slot, awpSlot, deagleSlot, uspSlot, extraPistols, mirageEquipment, cs2Roster } = require('./prepared-catalog.cjs');
const { selectClipRanges } = require('./director-clip-data.cjs');
const { libraryFolder } = require('./app-folders.cjs');

// A project folder with prepared Valorant weapons and maps, named in the player's library: {"project": "<folder, from Documents>"}.
const weaponProjectFile = 'weapon-project.json';
const directorPreview = ['preview', 'app'];
const megabyte = 1024 ** 2;
const weaponFiles = [
  ['source-pov/pov-manifest.json', 16 * megabyte],
  ['source-pov/weapons/AK.glb', 64 * megabyte],
  ['source-pov/weapons/AK-AK_S0_MI.png', 16 * megabyte],
  ['source-pov/attachments/GN_AK_Magazine_S0_Staticmesh.glb', 32 * megabyte],
  ['source-pov/attachments/GN_AK_Magazine_S0_Staticmesh-AK_S0_MI.png', 16 * megabyte],
  ['source-pov/weapons/Revolver.glb', 64 * megabyte],
  ['source-pov/weapons/Revolver-Revolver_S0_MI.png', 16 * megabyte],
];
const extraWeaponFiles = [
  ['Carbine', 'GN_Carbine_Magazine_S0_Staticmesh'],
  ['BasePistol', 'GN_BasePistol_Magazine_S0_Staticmesh'],
  ['MP5', 'GN_MP5_Magazine_S0_Skelmesh'],
  ['Boltsniper', 'GN_Boltsniper_Magazine_S0_Staticmesh'],
].map(([code, attachment]) => [
  [`source-pov/weapons/${code}.glb`, 64 * megabyte],
  [`source-pov/weapons/${code}-${code}_S0_MI.png`, 16 * megabyte],
  [`source-pov/attachments/${attachment}.glb`, 32 * megabyte],
  [`source-pov/attachments/${attachment}-${code}_S0_MI.png`, 16 * megabyte],
  ...(code === 'Boltsniper' ? [
    ['source-pov/attachments/GN_Boltsniper_SniperScope_S0_Skelmesh.glb', 32 * megabyte],
    ['source-pov/attachments/GN_Boltsniper_SniperScope_S0_Skelmesh-Boltsniper_S0_Scope_MI.png', 16 * megabyte],
    ['source-pov/attachments/GN_Boltsniper_SniperScope_S0_Skelmesh-Boltsniper_S0_Glass_MI.png', 16 * megabyte],
  ] : []),
]);
const animationsFile = 'source-pov/pov-animations.bin';
const fireflyFile = 'source-pov/weapons/RGX-11z-Pro-Firefly.glb';
const havenStoneFile = [
  '.local/haven-setup-20261023/map/export/map-triad-mat-029-18da52da/export',
  'ShooterGame/Content/Environment/Triad/WorldMaterials/Stone/M1/Stone_M1_RoughStoneTiles_DF.png',
].join('/');
const havenStoneTransferName = 'source-materials/Haven-RoughStoneTiles.png';
const colourBindingsFile = 'source-colour/source-colour-bindings.json';
const skyMeshFile = 'sky/triad-sky-main.glb';
const skyTextureFile = 'sky/Skybox_M3_DF.png';
const fogFile = 'source-fog/Triad_Lighting--ExponentialHeightFog_1--HeightFogComponent0.json';
const emissiveFile = 'source-emissive/emissive.json';
const sunFile = 'source-lighting/Triad_Lighting--LightSource--LightComponent0.json';
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
// The installed cosmetic manifest identifies this pair as Anime2, Yoru's Stylish Butterfly Comb.
const butterflyCombFiles = [
  ['source-cosmetics/library/c1bb052de24be136139f1bbc84b1e7d6ba3ba7afaaaa2e30edba4db4a74afbd3.glb', 64 * megabyte],
  ['source-cosmetics/library/15b8f99620ddaa4844d917c95fe06cfaadb828894f4a5ca08402fd3caad77723.png', 16 * megabyte],
];
const firstPersonHandFiles = [
  ['source-pov/agents/AggroBot.glb', 64 * megabyte],
  ['source-pov/agents/AggroBot-FP_AggroBot_S0_MI.png', 16 * megabyte],
];

async function exactPath(candidate) {
  const resolved = await realpath(candidate);
  if (path.relative(candidate, resolved) !== '') throw new Error('A prepared path points outside its expected location.');
  return resolved;
}

async function inspectFile(root, relativePath, maxBytes) {
  const filename = await exactPath(path.join(root, ...relativePath.split('/')));
  const info = await stat(filename, { bigint: true });
  if (!info.isFile() || info.size < 1 || info.size > maxBytes) {
    throw new Error(`Invalid prepared file size: ${relativePath}.`);
  }
  return { relativePath, filename, info };
}

async function mapConcurrent(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

// One CS map pack alone has 450-560 hashed files (its WAVs, layers, armory and gloves). The cache keeps the most
// recently used hashes up to this many (about 1.8 MB of JSON), dropping the least recently used one at a time: clearing
// it whole once it filled made every map load after the fourth or fifth re-hash its ~230 MiB of layers.
const HASH_CACHE_ENTRIES = 8192;
const verifiedSha256Cache = new Map();
let hashCacheFile = null;
let hashCacheSave = null;
let hashCacheDirty = false;
let hashCacheWrite = Promise.resolve();
// Map packs share their armory, audio and team rigs through hard links, so the key names the file on disk and not the
// path: a map opened for the first time only hashes its own scene and layers. A filesystem without file ids (ino 0)
// keeps the path in the key.
function fileHashKey(record) {
  const info = record?.info;
  if (!info || !record.filename) return null;
  const identity = Number(info.ino) ? '' : record.filename;
  return `${identity}|${info.dev}|${info.ino}|${info.size}|${info.mtimeNs}`;
}

// A hit moves the entry to the newest end of the Map's insertion order, so eviction drops the least recently used.
function cachedSha256(key) {
  const hash = verifiedSha256Cache.get(key);
  if (hash !== undefined) {
    verifiedSha256Cache.delete(key);
    verifiedSha256Cache.set(key, hash);
  }
  return hash;
}

function rememberVerifiedSha256(key, hash) {
  if (key) {
    verifiedSha256Cache.delete(key);
    verifiedSha256Cache.set(key, hash);
    while (verifiedSha256Cache.size > HASH_CACHE_ENTRIES) verifiedSha256Cache.delete(verifiedSha256Cache.keys().next().value);
    hashCacheDirty = true;
    if (hashCacheFile && !hashCacheSave) hashCacheSave = setTimeout(() => void flushHashCache(), 1000);
  }
  return hash;
}

function verifiedSha256(record) {
  const key = fileHashKey(record);
  return cachedSha256(key) ?? rememberVerifiedSha256(key, sha256(record.bytes));
}

// Hashes are keyed by the file's device, inode, size and nanosecond mtime, so an edited or
// replaced pack file misses the cache and is hashed again.
function useHashCache(filename) {
  hashCacheFile = filename;
  if (!filename) return;
  void removeStaleHashCacheFiles(filename);
  try {
    const saved = JSON.parse(readFileSync(filename, 'utf8'));
    if (saved?.version !== 1 || !Array.isArray(saved.entries)) return;
    for (const [key, hash] of saved.entries.slice(-HASH_CACHE_ENTRIES)) {
      if (typeof key === 'string' && key.length <= 2048 && /^[a-f0-9]{64}$/.test(hash)) verifiedSha256Cache.set(key, hash);
    }
  } catch { /* A missing or damaged cache only costs a rehash. */ }
}

// Temporary files a crash or a failed rename left behind (pack-hashes.json.<pid>.tmp). Only ones older than a minute,
// so a write still in flight from another instance sharing the profile is left alone.
async function removeStaleHashCacheFiles(filename, now = Date.now()) {
  const directory = path.dirname(filename);
  const prefix = `${path.basename(filename)}.`;
  const stale = name => name.startsWith(prefix) && /^\d+\.tmp$/.test(name.slice(prefix.length));
  const names = await readdir(directory).catch(() => []);
  await Promise.all(names.filter(stale).map(async name => {
    const file = path.join(directory, name);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && now - info.mtimeMs > 60_000) await unlink(file).catch(() => {});
  }));
}

// Writes the cache when it has new hashes. Writes run one after another, so the debounced save and the save on quit
// never share the temporary file.
function flushHashCache() {
  clearTimeout(hashCacheSave);
  hashCacheSave = null;
  if (!hashCacheFile || !hashCacheDirty) return hashCacheWrite;
  hashCacheDirty = false;
  const filename = hashCacheFile;
  const entries = [...verifiedSha256Cache];
  hashCacheWrite = hashCacheWrite.then(async () => {
    const temporary = `${filename}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, entries }));
      await rename(temporary, filename);
    } catch {
      // The next launch rehashes; the half-written temporary file does not stay in the profile.
      await unlink(temporary).catch(() => {});
    }
  });
  return hashCacheWrite;
}

async function optionalWeaponAssets(root, supplemental, allowedCodes = null) {
  const directory = supplemental ? 'source-pov/local' : 'source-pov';
  const source = await inspectFile(root, `${directory}/pov-manifest.json`, 16 * megabyte);
  const manifest = parseLocalJson(await readBoundedFile(source));
  if (manifest?.schema !== 'mvm-pov-rigs-1' || !Array.isArray(manifest.weapons)) return [];
  const candidates = addedFirearms.filter(gun => Boolean(gun.supplemental) === supplemental && (!allowedCodes || allowedCodes.has(gun.code)));
  if (!candidates.length) return [];
  const files = new Map();
  const groups = await Promise.all(candidates.map(async ({ code, material, optics, suppressed }) => {
    const gun = manifest.weapons.find(gun => gun?.code === code);
    const texture = gun?.materials?.find(row => row.name === material)?.base_color?.file;
    if (gun?.rig?.file !== `weapons/${code}.glb` || texture !== `weapons/${code}-${material}.png`) return [];
    const expected = [[gun.rig.file, 64 * megabyte], [texture, 16 * megabyte]];
    for (const attachment of gun.attachments ?? []) {
      const allowed = attachment?.socket === 'Magazine_Main' || (optics && attachment?.socket === 'Reflex') ||
        (suppressed && attachment?.socket === 'MuzzlePoint');
      if (!allowed || !/^attachments\/[A-Za-z0-9_-]+\.glb$/.test(attachment?.rig?.file ?? '')) continue;
      const textures = (attachment.materials ?? []).filter(row => [material, ...(optics ?? []), 'Silencer_S0_3P_MI'].includes(row.name));
      expected.push([attachment.rig.file, 32 * megabyte]);
      for (const row of textures) {
        const file = row.base_color?.file;
        if (/^attachments\/[A-Za-z0-9_.-]+\.png$/.test(file ?? '')) expected.push([file, 16 * megabyte]);
      }
    }
    return Promise.all(expected.map(([file, limit]) => inspectFile(root, `${directory}/${file}`, limit))).catch(() => []);
  }));
  for (const group of groups) for (const file of group) files.set(file.relativePath, file);
  if (supplemental && files.size) {
    const bank = await inspectFile(root, `${directory}/pov-animations.bin`, 192 * megabyte);
    return [source, bank, ...files.values()];
  }
  return [...files.values()];
}

function inspectRequiredArmory(root) {
  return Promise.all(weaponFiles.map(([relativePath, limit]) => inspectFile(root, relativePath, limit)));
}

async function findAdditionalMap(root, directory, map) {
  const scene = await inspectFile(root, `${directory}/scene.glb`, 448 * megabyte);
  const { manifest } = await readMapManifest(root, scene.relativePath, map);
  return { scene, manifest };
}

async function inspectMapLocation(root, directory, map) {
  if (map === maps[0] && /^packs\/haven-\d{8}\/maps\/Triad$/.test(directory)) {
    return { scene: await inspectFile(root, `${directory}/scene.glb`, 448 * megabyte), legacy: true };
  }
  return findAdditionalMap(root, directory, map);
}

async function directorCheckoutRoot(documents) {
  const base = await realpath(documents);
  const { project } = JSON.parse(await readFile(path.join(await libraryFolder(base), weaponProjectFile), 'utf8'));
  if (typeof project !== 'string' || !project) throw new Error(`${weaponProjectFile} names no project folder.`);
  return exactPath(path.resolve(base, project));
}

async function directorDataRoot(documents) {
  // The project data directory can live on another disk via a junction. Resolve that root
  // once, then keep exactPath checks for every subdirectory and individual pack file.
  const checkout = await directorCheckoutRoot(documents);
  const data = await realpath(path.join(checkout, '.local'));
  if (path.basename(data) !== '.local' || path.basename(path.dirname(data)) !== path.basename(checkout)) {
    throw new Error('Unexpected Director data directory.');
  }
  return data;
}

async function directorAssetRoot(documents) {
  return exactPath(path.join(await directorDataRoot(documents), ...directorPreview));
}

// Index the documented pack layouts once per request. Only selected maps transfer scene bytes.
async function mapLocations(documents) {
  const source = await exactPath(path.join(await libraryFolder(await realpath(documents)), 'maps')).catch(() => null);
  const data = await directorDataRoot(documents).catch(() => null);
  const preview = data && await exactPath(path.join(data, ...directorPreview)).catch(() => null);
  const locations = new Map(maps.map(map => [map.code, []]));
  function add(code, root, directory) {
    const entries = locations.get(code);
    if (entries && root && !entries.some(entry => entry.root === root && entry.directory === directory)) {
      entries.push({ root, directory });
    }
  }
  for (const map of maps) {
    add(map.code, source, map.code);
    if (map.directory) add(map.code, map.fromCheckout ? data && path.dirname(data) : preview, map.directory);
  }
  if (preview) {
    const folders = async directory => {
      const dir = await exactPath(path.join(preview, directory));
      return (await readdir(dir, { withFileTypes: true })).filter(entry => entry.isDirectory() &&
        /^[A-Za-z0-9_-]{1,100}$/.test(entry.name)).map(entry => entry.name).sort().reverse();
    };
    const kits = (await folders('packs').catch(() => [])).filter(name => name !== 'maps').slice(0, 64);
    const parents = ['packs/maps', ...kits.flatMap(name => [`packs/${name}/maps`, `packs/${name}/packs/maps`])];
    const available = await Promise.all(parents.map(directory => folders(directory).catch(() => [])));
    for (const [i, codes] of available.entries()) {
      for (const code of codes) add(code, preview, `${parents[i]}/${code}`);
    }
  }
  return locations;
}

async function listDirectorMaps(documents) {
  const locations = await mapLocations(documents);
  const choices = await Promise.all(maps.map(async map => {
    for (const { root, directory } of locations.get(map.code)) {
      if (await inspectMapLocation(root, directory, map).catch(() => null)) return map.id;
    }
    return null;
  }));
  return choices.filter(Boolean);
}

// Folders in the library's maps folder that hold a pack of a map the app has no entry for (its name, bomb sites and routes are
// part of the app), so the lobby can say why they are not in the list. Maps the app keeps out on purpose are not named.
async function listOtherMaps(documents) {
  const source = await exactPath(path.join(await libraryFolder(await realpath(documents)), 'maps')).catch(() => null);
  if (!source) return [];
  const known = new Set([...maps.map(map => map.code), ...heldMaps].map(code => code.toLowerCase()));
  const folders = (await readdir(source, { withFileTypes: true }).catch(() => []))
    .filter(entry => entry.isDirectory() && !/^[._]/.test(entry.name) && !known.has(entry.name.toLowerCase())).slice(0, 200);
  const found = await Promise.all(folders.map(({ name }) =>
    stat(path.join(source, name, 'map-manifest.json')).then(info => info.isFile() ? name : null, () => null)));
  return found.filter(Boolean).sort();
}

const transferable = records => records.map(({ filename, info, ...record }) => record);

function supportedMap(id) {
  const map = maps.find(row => row.id === id);
  if (!map) throw new Error('Choose a supported prepared map.');
  return map;
}

// armorySlots limits the weapons read with the scene; null reads the full armory.
// The armory without its bytes: each weapon file is located and its hash checked (streamed, and cached by file identity),
// and the renderer then fetches the file itself. Passing 20-80 MiB through one IPC reply froze the renderer for most of a
// second while it was deserialised, which is what made picking a weapon in the buy menu hitch.
async function locateDirectorMapArmory(documents, id, slots) {
  const map = supportedMap(id);
  if (!Array.isArray(slots)) throw new Error('Choose the weapons to read.');
  const locations = await mapLocations(documents);
  let lastError;
  for (const { root, directory } of locations.get(map.code)) {
    try {
      const located = await inspectMapLocation(root, directory, map);
      if (located.legacy) return [];
      const { manifest, inspect } = await readMapManifest(root, located.scene.relativePath, map, located.manifest);
      return await locateMapArmory(inspect, manifest.armory, slots);
    } catch (error) {
      if (error.code !== 'ENOENT') lastError = error;
    }
  }
  throw lastError ?? new Error(`No prepared ${map.name} pack was found.`);
}

async function locateMapArmory(inspect, armory, slots) {
  const models = [];
  const used = new Set();
  const wanted = new Set(slots);
  for (const { slot, file, name, sha256: expected, firstPersonOffset, firstPerson } of mapArmoryEntries(armory)) {
    if (used.has(slot) || !wanted.has(slot)) continue;
    const model = await inspect(file, 64 * megabyte).catch(() => null);
    if (!model || await streamedSha256(model).catch(() => null) !== expected) continue;
    used.add(slot);
    const offset = Array.isArray(firstPersonOffset) && firstPersonOffset.length === 3 &&
      firstPersonOffset.every(value => Number.isFinite(value) && Math.abs(value) <= 0.3) ? firstPersonOffset : undefined;
    models.push({ ...model, weaponSlot: slot, weaponName: name, weaponOffset: offset });
    const povFile = `source-armory/slot-${slot}-pov.glb`;
    if (firstPerson?.file === povFile && /^[a-f0-9]{64}$/.test(firstPerson.sha256 ?? '')) {
      const pov = await inspect(povFile, 64 * megabyte).catch(() => null);
      if (pov && await streamedSha256(pov).catch(() => null) === firstPerson.sha256) models.push({ ...pov, weaponPovSlot: slot });
    }
  }
  return models;
}

/** True while a located file is still the one that was checked (same device, inode, size and mtime). */
async function fileStillMatches(record) {
  try { return sameFile(record.info, await stat(record.filename, { bigint: true })); } catch { return false; }
}

// Layers at least this large go to the page by URL when the caller offers locateFile.
const LOCATED_LAYER_BYTES = megabyte;

// A large verified layer becomes { ...its fields, size, url } with the URL locateFile registers for the file; the page
// fetches it while the file is still the one that was checked. A CS map's team rigs, gloves and lighting atlases are
// about 170 MiB that would otherwise be structured-cloned through the IPC reply and deserialised on the page's main
// thread in one task. Pinned layers checked without their bytes (see readMapManifest) arrive here with no bytes.
function locatedRecords(records, locateFile) {
  return records.map(({ filename, info, bytes, ...record }) => {
    const size = bytes ? bytes.byteLength : Number(info?.size);
    return filename && info && size >= LOCATED_LAYER_BYTES
      ? { ...record, size, url: locateFile({ filename, info }) }
      : { ...record, bytes };
  });
}

async function readDirectorMap(documents, id, { armorySlots = null, lightmap = true, armoryAudio = true, teamModels = true, worldDetail = 0, locateFile } = {}) {
  const map = supportedMap(id);
  const locate = map.external && typeof locateFile === 'function';
  const { records, sceneLocated } = await readPreparedMap(documents, map, armorySlots, lightmap, locate, { armoryAudio, teamModels, worldDetail });
  const reply = rest => locate ? locatedRecords(rest, locateFile) : transferable(rest);
  if (!sceneLocated) return reply(records);
  // The verified scene goes to the page as a pack URL too, whatever its size: one stream the page fetches alongside
  // the other large layers, rather than many small reads that wait on this process one after another.
  const [scene, ...rest] = records;
  return [{ relativePath: scene.relativePath, sceneSha256: scene.sceneSha256, size: Number(scene.info.size),
    url: locateFile({ filename: scene.filename, info: scene.info }) }, ...reply(rest)];
}

// Reads the remaining weapons of a map that was loaded with a partial armory.
async function readDirectorMapArmory(documents, id, slots) {
  const map = supportedMap(id);
  if (!Array.isArray(slots)) throw new Error('Choose the weapons to read.');
  const locations = await mapLocations(documents);
  let lastError;
  for (const { root, directory } of locations.get(map.code)) {
    try {
      const located = await inspectMapLocation(root, directory, map);
      if (located.legacy) return [];
      const { manifest, read } = await readMapManifest(root, located.scene.relativePath, map, located.manifest);
      return transferable(await readMapArmory(read, manifest.armory, slots));
    } catch (error) {
      if (error.code !== 'ENOENT') lastError = error;
    }
  }
  throw lastError ?? new Error(`No prepared ${map.name} pack was found.`);
}

// Reads named agents, first-person hands and glove layers ("t", "ct", "ct-hands", "glove-<layer>") of a map pack: the
// gloves a player picks after the map has loaded, and whatever a session is still missing.
async function readDirectorMapModels(documents, id, names, { locateFile } = {}) {
  const map = supportedMap(id);
  if (!Array.isArray(names)) throw new Error('Choose the models to read.');
  if (!map.external) return [];
  const locations = await mapLocations(documents);
  let lastError;
  for (const { root, directory } of locations.get(map.code)) {
    try {
      const located = await inspectMapLocation(root, directory, map);
      if (located.legacy) return [];
      const { manifest, read } = await readMapManifest(root, located.scene.relativePath, map, located.manifest, Boolean(locateFile));
      const records = await readMapTeamModels(read, manifest.teamModels, names);
      return locateFile ? locatedRecords(records, locateFile) : transferable(records);
    } catch (error) {
      if (error.code !== 'ENOENT') lastError = error;
    }
  }
  throw lastError ?? new Error(`No prepared ${map.name} pack was found.`);
}

async function readPreparedMap(documents, map, armorySlots = null, lightmap = true, locate = false, { armoryAudio = true, teamModels = true, worldDetail = 0 } = {}) {
  const locations = await mapLocations(documents);
  let lastError;
  for (const { root, directory } of locations.get(map.code)) {
    try {
      const located = await inspectMapLocation(root, directory, map);
      // A located scene is hashed (or found in the hash cache) without keeping its bytes; the page fetches it.
      const sceneLocated = locate && !located.legacy;
      const scenePromise = sceneLocated ? streamedSha256(located.scene).then(sceneSha256 => ({ ...located.scene, sceneSha256 }))
        : readBoundedFile(located.scene);
      const extrasPromise = map === maps[0] ? readHavenExtras(documents, root, directory) : Promise.resolve([]);
      if (located.legacy) {
        const scene = await scenePromise;
        const [mapLayers, mapExtras] = await Promise.all([
          readPreparedMapLayers(root, scene, map, located.manifest, documents).catch(() => []),
          extrasPromise,
        ]);
        return { directory, legacy: true, records: [scene, ...mapExtras, ...mapLayers] };
      }
      // Overlap layer I/O with reading and verifying scene.glb using the manifest's declared hash.
      const expectedHash = located.manifest.scene.sha256;
      const [scene, mapLayers, mapExtras] = await Promise.all([
        scenePromise,
        readPreparedMapLayers(root, { relativePath: located.scene.relativePath }, map, located.manifest, documents, expectedHash, armorySlots, lightmap, locate, { armoryAudio, teamModels, worldDetail }),
        extrasPromise,
      ]);
      const actualHash = sceneLocated ? scene.sceneSha256 : verifiedSha256(scene);
      if (actualHash !== expectedHash) throw new Error(`The prepared ${map.name} scene does not match its manifest.`);
      scene.sceneSha256 = actualHash;
      const records = [scene, ...mapExtras, ...mapLayers];
      if (map.external && armorySlots) {
        const entries = mapArmoryEntries(located.manifest.armory).map(({ slot, name }) => [slot, name]);
        records.push({ relativePath: `${path.posix.dirname(scene.relativePath)}/source-armory/armory-index.json`,
          bytes: new TextEncoder().encode(JSON.stringify(entries)).buffer });
      }
      return { directory, legacy: false, records, sceneLocated };
    } catch (error) {
      if (error.code !== 'ENOENT') lastError = error;
    }
  }
  throw lastError ?? new Error(`No prepared ${map.name} pack was found.`);
}

async function readHavenExtras(documents, root, directory) {
  const [spawnManifest, stone] = await Promise.all([
    inspectFile(root, `${directory}/haven.scene.json`, megabyte).then(readBoundedFile).catch(() => null),
    directorDataRoot(documents).then(data => inspectFile(path.dirname(data), havenStoneFile, 16 * megabyte))
      .then(readBoundedFile).then(file => ({ ...file, relativePath: havenStoneTransferName })).catch(() => null),
  ]);
  return [spawnManifest, stone].filter(Boolean);
}

async function findDirectorPack(documents) {
  try {
    const [root, locations] = await Promise.all([directorAssetRoot(documents), mapLocations(documents)]);
    const haven = maps[0];
    for (const location of locations.get(haven.code)) {
      if (!await inspectMapLocation(location.root, location.directory, haven).catch(() => null)) continue;
      await inspectRequiredArmory(root);
      return root;
    }
  } catch {
    return null;
  }
  return null;
}

function sameFile(expected, current) {
  return current.isFile() && expected.dev === current.dev && expected.ino === current.ino
    && expected.size === current.size && expected.mtimeNs === current.mtimeNs;
}

const HASH_CHUNK_BYTES = 4 * megabyte;

async function withUnchangedFile(record, read) {
  const { filename, relativePath, info } = record;
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const changed = () => new Error(`The prepared file changed during loading: ${relativePath}. Try again.`);
    if (!sameFile(info, await handle.stat({ bigint: true }))) throw changed();
    const result = await read(handle, changed);
    if (!sameFile(info, await handle.stat({ bigint: true }))) throw changed();
    return result;
  } finally {
    await handle.close();
  }
}

async function readFileRange(handle, buffer, start, changed) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, start + offset);
    if (bytesRead === 0) throw changed();
    offset += bytesRead;
  }
}

// SHA-256 of a located file read in 4 MiB chunks, so hashing a large file never holds the main process for long.
async function streamedSha256(record) {
  const key = fileHashKey(record);
  const cached = cachedSha256(key);
  if (cached !== undefined) return cached;
  const hash = await withUnchangedFile(record, async (handle, changed) => {
    const digest = createHash('sha256');
    const size = Number(record.info.size);
    const buffer = Buffer.allocUnsafe(Math.min(size, HASH_CHUNK_BYTES));
    for (let offset = 0; offset < size; offset += buffer.length) {
      const chunk = buffer.subarray(0, Math.min(buffer.length, size - offset));
      await readFileRange(handle, chunk, offset, changed);
      digest.update(chunk);
    }
    return digest.digest('hex');
  });
  return rememberVerifiedSha256(key, hash);
}

async function readBoundedFile({ filename, relativePath, info }) {
  return withUnchangedFile({ filename, relativePath, info }, async (handle, changed) => {
    const buffer = new Uint8Array(Number(info.size));
    await readFileRange(handle, buffer, 0, changed);
    return { relativePath, bytes: buffer.buffer, filename, info };
  });
}

function sha256(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

function parseLocalJson({ bytes }) {
  return JSON.parse(Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/, ''));
}

// read(file, limit, sha256) with a pinned hash returns the file only when it matches (otherwise null). When the reply
// will locate large layers, a pinned file of LOCATED_LAYER_BYTES or more is checked without keeping its bytes (streamed,
// and only a stat on a warm hash cache): the page fetches it by URL anyway, so reading it here was ~170 MiB of waste.
async function readMapManifest(root, scenePath, map, suppliedManifest, locate = false) {
  const mapDirectory = path.posix.dirname(scenePath);
  const inspect = (file, limit) => inspectFile(root, `${mapDirectory}/${file}`, limit);
  const read = async (file, limit, sha256) => {
    const found = await inspect(file, limit);
    if (sha256 === undefined) return readBoundedFile(found);
    if (locate && Number(found.info.size) >= LOCATED_LAYER_BYTES) return await streamedSha256(found) === sha256 ? found : null;
    const record = await readBoundedFile(found);
    return verifiedSha256(record) === sha256 ? record : null;
  };
  const manifest = suppliedManifest ?? parseLocalJson(await read('map-manifest.json', 256 * 1024));
  if (manifest?.schema !== 'mvm-map-pack-1' || (manifest.placeholder !== undefined && manifest.placeholder !== false) || manifest.codename !== map.code || ![map.name, map.code, map.manifestName].filter(Boolean).includes(manifest.name) ||
      manifest.scene?.file !== 'scene.glb' || !/^[0-9a-f]{64}$/.test(manifest.scene.sha256)) throw new Error(`Invalid ${map.name} map pack.`);
  return { manifest, read, inspect };
}

async function readPreparedMapLayers(root, scene, map = maps[0], suppliedManifest, documents, expectedSceneHash = null, armorySlots = null, loadLightmap = true, locate = false, { armoryAudio: loadArmoryAudio = true, teamModels: loadTeamModels = true, worldDetail = 0 } = {}) {
  const { manifest, read } = await readMapManifest(root, scene.relativePath, map, suppliedManifest, locate);
  const sceneHash = expectedSceneHash ?? verifiedSha256(scene);
  if (manifest.scene.sha256 !== sceneHash) throw new Error(`The prepared ${map.name} scene does not match its manifest.`);
  scene.sceneSha256 = sceneHash;
  const isHaven = map === maps[0];
  const fog = manifest.layers?.fog;
  const sun = manifest.layers?.sun?.sun;
  const sky = manifest.layers?.sky_dome;
  const environmentLayer = map.external ? readEnvironmentLayer(read, manifest.layers).catch(() => []) : [];
  const [colors, skyAssets, fogAsset, emissive, sunAsset, siteAssets, traversal, props, armory, armoryAudio, teams, lightmap, panorama, environment, world] = await Promise.all([
    readColourLayer(read, manifest.layers?.colour, sceneHash).catch(() => []),
    readSkyLayer(read, sky, isHaven).catch(() => []),
    readPinnedLayer(read, fog, isHaven ? fogFile : /^source-fog\/[A-Za-z0-9_.-]+\.json$/).catch(() => []),
    readEmissiveLayer(read, manifest.layers?.emissive).catch(() => []),
    readPinnedLayer(read, sun, isHaven ? sunFile : /^source-lighting\/[A-Za-z0-9_.-]+\.json$/).catch(() => []),
    readPinnedLayer(read, manifest.layers?.source_sites, 'source-sites/sites.json', 256 * 1024).catch(() => []),
    (manifest.layers?.source_traversal
      ? readPinnedLayer(read, manifest.layers.source_traversal, 'source-traversal/traversal.json')
      : readSourceTraversal(documents, map, scene.relativePath, sceneHash)).catch(() => []),
    readMapProps(read, manifest.layers?.source_props, documents, map, scene.relativePath, sceneHash).catch(() => []),
    readMapArmory(read, manifest.armory, armorySlots),
    map.external && loadArmoryAudio ? readMapArmoryAudio(read, manifest.armoryAudio) : [],
    map.external && loadTeamModels ? readMapTeamModels(read, manifest.teamModels, loadTeamModels) : [],
    map.external && loadLightmap ? readLightmapLayers(read, manifest.layers, map, sceneHash, environmentLayer, loadLightmap === 'atlas') : [],
    map.external ? readSkyPanoramaLayer(read, manifest.layers).catch(() => []) : [],
    environmentLayer,
    map.external && locate && worldDetail > 0 ? readCsWorldLayers(read, map, sceneHash, worldDetail).catch(() => []) : [],
  ]);
  const siteFile = siteAssets[0];
  if (map.external) {
    const clips = await read('source-clips/player.json', 4 * megabyte).catch(() => null);
    if (clips) traversal.push(clips);
  }
  if (siteFile) {
    try {
      if (parseLocalJson(siteFile).scene !== sceneHash) siteAssets.length = 0;
    } catch { siteAssets.length = 0; }
  }
  return [...colors, ...skyAssets, ...fogAsset, ...emissive, ...sunAsset, ...siteAssets, ...traversal, ...props, ...armory, ...armoryAudio, ...teams, ...lightmap, ...panorama, ...environment, ...world];
}

const mapAudioActions = ['fire', 'secondary', 'equip', 'reload', 'hit', 'zoomIn', 'zoomOut'];
const mapArmorySlots = new Set([0, 1, 12, p250Slot, awpSlot, deagleSlot, uspSlot, ...extraPistols.map(item => item.slot), ...mirageEquipment.map(item => item.slot), ...cs2Roster.map(item => item.slot)]);
const wavHeader = Buffer.from('RIFF', 'ascii');
const waveFormat = Buffer.from('WAVE', 'ascii');
const isWavBuffer = bytes => {
  if (!bytes) return false;
  const buf = ArrayBuffer.isView(bytes)
    ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : Buffer.from(bytes);
  return buf.length >= 44 && buf.subarray(0, 4).equals(wavHeader) && buf.subarray(8, 12).equals(waveFormat);
};

// A CS pack lists about 430 clips. Each read is a handful of file-system calls, so read one after another they set
// the pace of the whole map read (2-4 s on Mirage); 16 at a time takes well under a second. Records keep manifest order.
const MAP_AUDIO_PARALLEL_READS = 16;
async function readMapArmoryAudio(read, armoryAudio) {
  if (!Array.isArray(armoryAudio) || armoryAudio.length > mapArmorySlots.size) return [];
  const wanted = [];
  const usedSlots = new Set();
  for (const entry of armoryAudio.filter(Boolean)) {
    if (!mapArmorySlots.has(entry.slot) || usedSlots.has(entry.slot)) continue;
    usedSlots.add(entry.slot);
    for (const action of mapAudioActions) {
      const clips = entry[action];
      if (!Array.isArray(clips) || clips.length > 8) continue;
      for (const clip of clips) {
        if (typeof clip?.file !== 'string' || !/^source-audio\/[a-z0-9_.-]+\.wav$/.test(clip.file) ||
            !/^[a-f0-9]{64}$/.test(clip.sha256 ?? '')) continue;
        wanted.push({ clip, slot: entry.slot, action });
      }
    }
  }
  // Each clip is verified as soon as it is read, so on a cold hash cache the ~57 MiB of hashing is spread between reads
  // instead of holding the main process (and the scene chunks it is streaming) in one 100-200 ms task at the end.
  const files = await mapConcurrent(wanted, MAP_AUDIO_PARALLEL_READS, async ({ clip }) => {
    const file = await read(clip.file, 8 * megabyte).catch(() => null);
    return file && verifiedSha256(file) === clip.sha256 && isWavBuffer(file.bytes) ? file : null;
  });
  const records = [];
  for (const [i, file] of files.entries()) {
    if (!file) continue;
    const { slot, action } = wanted[i];
    records.push({ ...file, audioSlot: slot, audioAction: action });
  }
  return records;
}

// Optional first-person glove layers installed beside the team rigs as
// source-teams/glove-<layer>.glb plus a { file, sha256 } sidecar. Each sidecar
// names only its own file under source-teams/ and is verified like ct-hands.
const gloveLayerIds = ['slick', 'specialist', 'handwrap', 'motorcycle', 'bloodhound', 'brokenfang', 'sporty'];
async function readMapGloveLayers(read, wants = () => true) {
  const records = await Promise.all(gloveLayerIds.filter(layer => wants(`glove-${layer}`)).map(async layer => {
    const file = `source-teams/glove-${layer}.glb`;
    const descriptor = await read(`source-teams/glove-${layer}.json`, 1024).then(parseLocalJson).catch(() => null);
    if (descriptor?.file !== file || !/^[a-f0-9]{64}$/.test(descriptor.sha256 ?? '')) return null;
    const [record] = await readPinnedLayer(read, descriptor, file, 32 * megabyte).catch(() => []);
    return record && { ...record, gloveLayer: layer, gloveLayerSha256: descriptor.sha256 };
  }));
  return records.filter(Boolean);
}

// `wanted` limits the read to the named models, so a map change reads only what the session does not hold yet.
async function readMapTeamModels(read, teams, wanted = true) {
  const wants = name => !Array.isArray(wanted) || wanted.includes(name);
  const assets = await Promise.all(['t', 'ct'].filter(wants).map(async team => {
    const [record] = await readPinnedLayer(read, teams?.[team], `source-teams/${team}.glb`, 64 * megabyte).catch(() => []);
    return record && { ...record, teamModel: team };
  }));
  // First-person hardknuckles have different geometry and UVs from the
  // fingerless hands embedded in older packs. Keep the layer optional.
  const descriptor = wants('ct-hands') && await read('source-teams/ct-hands.json', 1024).then(parseLocalJson).catch(() => null);
  const [hands] = await readPinnedLayer(read, descriptor, 'source-teams/ct-hands.glb', 32 * megabyte).catch(() => []);
  if (hands) assets.push({ ...hands, teamModel: 'ct-hands' });
  assets.push(...await readMapGloveLayers(read, wants));
  return assets.filter(Boolean);
}

function mapArmoryEntries(armory) {
  if (!Array.isArray(armory) || armory.length > mapArmorySlots.size) return [];
  return armory.filter(entry => entry && mapArmorySlots.has(entry.slot) &&
    entry.file === `source-armory/slot-${entry.slot}.glb` && typeof entry.name === 'string' &&
    /^[\w .'-]{1,60}$/.test(entry.name) && /^[a-f0-9]{64}$/.test(entry.sha256));
}

async function readMapArmory(read, armory, slots = null) {
  const models = [];
  const used = new Set();
  const wanted = slots ? new Set(slots) : null;
  for (const { slot, file, name, sha256, firstPersonOffset, firstPerson } of mapArmoryEntries(armory)) {
    if (used.has(slot) || (wanted && !wanted.has(slot))) continue;
    const model = await read(file, 64 * megabyte, sha256).catch(() => null);
    if (!model) continue;
    used.add(slot);
    const offset = Array.isArray(firstPersonOffset) && firstPersonOffset.length === 3 &&
      firstPersonOffset.every(value => Number.isFinite(value) && Math.abs(value) <= 0.3) ? firstPersonOffset : undefined;
    models.push({ ...model, weaponSlot: slot, weaponName: name, weaponOffset: offset });
    const [pov] = await readPinnedLayer(read, firstPerson, `source-armory/slot-${slot}-pov.glb`, 64 * megabyte).catch(() => []);
    if (pov) models.push({ ...pov, weaponPovSlot: slot });
  }
  return models;
}

async function readMapProps(read, layer, documents, map, scenePath, sceneHash) {
  let get;
  if (layer) {
    if (layer.file !== 'source-props/props.json') return [];
    get = (name, limit) => read('source-props/' + name, limit);
  } else {
    const root = await exactPath(path.join(await libraryFolder(documents), 'map-props'));
    get = async (name, limit) => {
      const file = await readBoundedFile(await inspectFile(root, `${map.code}/${sceneHash}/${name}`, limit));
      return { ...file, relativePath: `${path.posix.dirname(scenePath)}/source-props/${name}` };
    };
  }
  const descriptor = await get('props.json', megabyte);
  if (layer && verifiedSha256(descriptor) !== layer.sha256) return [];
  const doc = parseLocalJson(descriptor);
  if (doc.schema !== 'valorant-source-map-props-1' || doc.codename !== map.code || doc.scene !== sceneHash ||
      !Array.isArray(doc.assets) || doc.assets.length > 32) return [];
  for (const asset of doc.assets) {
    if (!/^[a-f0-9]{64}$/.test(asset.sha256) || asset.file !== asset.sha256 + '.glb') return [];
  }
  const loaded = await mapConcurrent(doc.assets, 8, asset => get(asset.file, 8 * megabyte));
  const files = [descriptor];
  let total = 0;
  for (let i = 0; i < loaded.length; i++) {
    const file = loaded[i];
    total += file.bytes.byteLength;
    if (total > 48 * megabyte || verifiedSha256(file) !== doc.assets[i].sha256) return [];
    files.push(file);
  }
  return files;
}

async function readSourceTraversal(documents, map, scenePath, sceneHash) {
  const root = await exactPath(path.join(await libraryFolder(documents), 'traversal'));
  const record = await readBoundedFile(await inspectFile(root, `${map.code}/${sceneHash}.json`, 32 * 1024));
  const data = parseLocalJson(record);
  if (data?.schema !== 'valorant-source-traversal-1' || data.codename !== map.code || data.scene !== sceneHash) return [];
  return [{ relativePath: `${path.posix.dirname(scenePath)}/source-traversal/traversal.json`, bytes: record.bytes }];
}

// The baked-lighting atlas. Older packs' irradiance layer never lined up with the exported UVs and is not read.
function readLightmapLayer(read, layers) {
  return readPinnedLayer(read, layers?.baked_lighting, 'source-lighting/baked-irradiance.png', 48 * megabyte);
}

// The CS2-fidelity baked-lighting layers (tools/cs2/install-baked-lighting.py): a descriptor pinned to the scene hash
// and the files it pins by sha256, added to installed packs outside their manifest. With the RGBM irradiance and the sun
// shadow both present the renderer leaves the old atlas undecoded; otherwise it falls back to it.
const bakedLightingDir = 'source-baked-lighting';
const bakedLightingFiles = { shadow: 'baked-sun-shadow.png', irradiance: 'baked-irradiance-rgbm.png' };
async function readCsBakedLighting(read, layers, map, sceneHash) {
  const descriptorFile = `${bakedLightingDir}/baked-lighting.json`;
  // Packs built with it pin the descriptor in their manifest; packs it was added to later carry it as an extra file.
  const descriptor = layers?.cs_baked_lighting
    ? (await readPinnedLayer(read, layers.cs_baked_lighting, descriptorFile, 64 * 1024))[0]
    : await read(descriptorFile, 64 * 1024);
  if (!descriptor) return [];
  const data = parseLocalJson(descriptor);
  if (data?.schema !== 'strafe-cs-baked-lighting-1' || data.codename !== map.code || data.scene !== sceneHash) return [];
  const files = [descriptor];
  const limits = { shadow: 64 * megabyte, irradiance: 48 * megabyte };
  let complete = data.shadow?.convention === 'occlusion' && data.irradiance?.encoding === 'rgbm';
  const pinned = await Promise.all(Object.entries(bakedLightingFiles).map(async ([key, name]) => {
    const entry = data[key];
    return entry?.file === `${bakedLightingDir}/${name}` && /^[a-f0-9]{64}$/.test(entry.sha256 ?? '')
      ? read(entry.file, limits[key], entry.sha256).catch(() => null) : null;
  }));
  for (const file of pinned) {
    if (file) files.push(file);
    else complete = false;
  }
  files.complete = complete;
  return files;
}

// CS2's stationary lights (tools/cs2/install-stationary-lights.py): a descriptor pinned to the scene hash, and the shadow
// channels and cookies it pins by sha256. Only read with the CS2-fidelity layers, which the renderer lights them with.
const stationaryFiles = { shadows: 'stationary-shadows.png', cookies: 'stationary-cookies.png' };
async function readCsStationaryLights(read, map, sceneHash) {
  const descriptor = await read(`${bakedLightingDir}/stationary-lights.json`, 256 * 1024);
  const data = parseLocalJson(descriptor);
  if (data?.schema !== 'strafe-cs-stationary-lights-1' || data.codename !== map.code || data.scene !== sceneHash) return [];
  const files = [descriptor];
  const limits = { shadows: 32 * megabyte, cookies: 4 * megabyte };
  const layers = await Promise.all(Object.entries(stationaryFiles).map(async ([key, name]) => {
    const entry = data[key];
    if (!entry) return null;
    const file = entry.file === `${bakedLightingDir}/${name}` && /^[a-f0-9]{64}$/.test(entry.sha256 ?? '')
      ? await read(entry.file, limits[key], entry.sha256).catch(() => null) : null;
    return { key, file };
  }));
  for (const layer of layers) {
    if (!layer) continue;
    if (!layer.file) {
      if (layer.key === 'shadows') return [];
      continue;
    }
    files.push(layer.file);
  }
  return files;
}

// CS2's source textures (tools/cs2/pack-source-textures.py) and native light (source-light/): descriptors pinned to the
// scene hash and the files they pin by sha256. The texture files are hundreds of MiB, so they only ever go to the page as
// URLs that it reads as streams, and only the sizes up to `detail` pixels are checked and sent.
const worldTextureDir = 'source-textures', worldLightDir = 'source-light';
const worldTiers = [[512, 512 * megabyte], [1024, 1024 * megabyte], [2048, 3072 * megabyte]];
const worldLightNames = ['irradiance', 'directional', 'shadows', 'probes', 'probe-shadows', 'cubemaps'];
async function readCsWorldLayers(read, map, sceneHash, detail, base = '') {
  const descriptor = await read(`${base}${worldTextureDir}/materials.json`, 8 * megabyte);
  const data = parseLocalJson(descriptor);
  if (data?.schema !== 'strafe-cs-source-textures-1' || data.map !== map.code || data.scene !== sceneHash) return [];
  const pinned = (directory, entry, name, limit) => entry?.file === name && /^[a-f0-9]{64}$/.test(entry.sha256 ?? '')
    ? read(`${base}${directory}/${name}`, limit, entry.sha256).catch(() => null) : null;
  const vertices = await pinned(worldTextureDir, data.files?.vertices, 'vertices.bin', 64 * megabyte);
  const tiers = await Promise.all(worldTiers.filter(([size]) => size <= detail)
    .map(([size, limit]) => pinned(worldTextureDir, data.files?.[size], `textures-${size}.bin`, limit)));
  // Every map has the small file; without it, or with a broken vertex file, there is nothing to draw with.
  if (!tiers[0] || data.files?.vertices && !vertices) return [];
  // The mips continue from file to file, so a size that is deleted or damaged takes the larger ones with it.
  const broken = tiers.findIndex(file => !file);
  const usable = broken < 0 ? tiers : tiers.slice(0, broken);
  const files = [descriptor, ...vertices ? [vertices] : [], ...usable.map(file => ({ ...file, stream: true }))];
  const [light, sky] = await Promise.all([readCsWorldLight(read, pinned, map, sceneHash, base).catch(() => []),
    base ? [] : readCsWorldSkybox(read, map, sceneHash, detail).catch(() => [])]);
  return [...files, ...light, ...sky];
}

// The scenery behind the map (tools/cs2/pack-source-skybox.py): a small scene with the same two layers of its own.
const worldSkyDir = 'source-skybox';
async function readCsWorldSkybox(read, map, sceneHash, detail) {
  const descriptor = await read(`${worldSkyDir}/skybox.json`, 64 * 1024);
  const data = parseLocalJson(descriptor), scene = data?.glb;
  if (data?.schema !== 'strafe-cs-source-skybox-1' || data.map !== map.code || data.scene !== sceneHash || typeof data.prefab !== 'string' ||
    scene?.file !== 'skybox.glb' || !/^[a-f0-9]{64}$/.test(scene.sha256 ?? '')) return [];
  const [glb, layers] = await Promise.all([read(`${worldSkyDir}/skybox.glb`, 64 * megabyte, scene.sha256),
    readCsWorldLayers(read, { code: data.prefab }, scene.sha256, detail, `${worldSkyDir}/`)]);
  return layers.length ? [descriptor, glb, ...layers] : [];
}

async function readCsWorldLight(read, pinned, map, sceneHash, base = '') {
  const descriptor = await read(`${base}${worldLightDir}/light.json`, megabyte);
  const data = parseLocalJson(descriptor);
  if (data?.schema !== 'strafe-cs-native-light-1' || data.map !== map.code || data.scene !== sceneHash) return [];
  const entries = Object.values(data.files ?? {}).filter(entry => worldLightNames.some(name => entry?.file === `${name}.bin`));
  const files = await Promise.all(entries.map(entry => pinned(worldLightDir, entry, entry.file, 128 * megabyte)));
  return files.every(Boolean) ? [descriptor, ...files.map(file => ({ ...file, stream: true }))] : [];
}

async function readLightmapLayers(read, layers, map, sceneHash, environmentLayer, wantAtlas = false) {
  // The renderer decodes the old atlas only when it cannot use the new layers: one of them is missing, the map has no
  // environment layer, or the A/B switch globalThis.strafeCsBakedLayers = 'off' (which asks for it with lightmap: 'atlas').
  // Otherwise its 48 MB are not read at all.
  const [baked, environment] = await Promise.all([
    readCsBakedLighting(read, layers, map, sceneHash).catch(() => []),
    environmentLayer,
  ]);
  const usable = baked.complete && Array.isArray(environment) && environment.some(Boolean);
  const [atlas, stationary] = await Promise.all([
    wantAtlas || !usable ? readLightmapLayer(read, layers).catch(() => []) : [],
    usable ? readCsStationaryLights(read, map, sceneHash).catch(() => []) : [],
  ]);
  return [...baked, ...atlas, ...stationary];
}

// The CS2 sky panorama from bake-sky.py.
function readSkyPanoramaLayer(read, layers) {
  return readPinnedLayer(read, layers?.sky_panorama, 'source-sky/sky-panorama.png', 8 * megabyte);
}

// The CS2 environment layer from write-environment.mjs (light_environment, sky, fog, exposure, tone curve and LUT).
// Packs installed before it existed carry it as an extra file outside their manifest; the renderer checks its schema
// and codename.
const environmentFile = 'source-environment/environment.json';
function readEnvironmentLayer(read, layers) {
  if (layers?.source_environment) return readPinnedLayer(read, layers.source_environment, environmentFile, megabyte);
  return read(environmentFile, megabyte).then(file => [file]);
}

async function readPinnedLayer(read, layer, fileName, limit = 32 * 1024) {
  if (typeof layer?.file !== 'string' || (typeof fileName === 'string' ? layer.file !== fileName : !fileName.test(layer.file)) ||
      typeof layer.sha256 !== 'string') return [];
  const file = await read(layer.file, limit, layer.sha256);
  return file ? [file] : [];
}

async function readEmissiveLayer(read, emissive) {
  if (emissive?.file !== emissiveFile) return [];
  const file = await read(emissiveFile, 32 * 1024);
  if (verifiedSha256(file) !== emissive.sha256) return [];
  const { Materials } = parseLocalJson(file);
  if (!Materials || Array.isArray(Materials) || typeof Materials !== 'object' || Object.keys(Materials).length > 32) return [];
  const seen = new Set();
  const candidates = [];
  for (const { Mode, Mask, MaskSha256 } of Object.values(Materials).filter(Boolean)) {
    if (Mode !== 1 || typeof Mask !== 'string' || !/^[a-z0-9_-]{1,120}-emissive-mask\.png$/i.test(Mask) ||
        typeof MaskSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(MaskSha256) || seen.has(Mask)) continue;
    seen.add(Mask);
    candidates.push({ Mask, MaskSha256 });
  }
  const loaded = await mapConcurrent(candidates, 8, ({ Mask }) => read(`source-emissive/${Mask}`, megabyte).catch(() => null));
  const masks = [];
  let bytes = file.bytes.byteLength;
  for (let i = 0; i < candidates.length; i++) {
    const mask = loaded[i];
    if (!mask || verifiedSha256(mask) !== candidates[i].MaskSha256 || !Buffer.from(mask.bytes).subarray(0, 8).equals(pngSignature)) continue;
    bytes += mask.bytes.byteLength;
    if (bytes > 2 * megabyte) break;
    masks.push(mask);
  }
  return masks.length ? [file, ...masks] : [];
}

async function readColourLayer(read, colour, sceneHash) {
  if (colour?.file !== colourBindingsFile
    || !Number.isInteger(colour.count) || colour.count < 1 || colour.count > 256) return [];

  const bindingsFile = await read(colourBindingsFile, 512 * 1024);
  if (verifiedSha256(bindingsFile) !== colour.sha256) return [];
  const bindings = parseLocalJson(bindingsFile);
  if (bindings?.SceneSha256 !== sceneHash
    || !Array.isArray(bindings.Bindings) || bindings.Bindings.length !== colour.count) return [];

  const seen = new Set();
  const candidates = [];
  for (const binding of bindings.Bindings) {
    const { File, Sha256, EffectiveBlendMode } = binding ?? {};
    if (EffectiveBlendMode !== 0 || typeof File !== 'string' || typeof Sha256 !== 'string'
      || !/^[a-f0-9]{64}$/.test(Sha256) || !/^[a-f0-9]{12}-[A-Za-z0-9_-][A-Za-z0-9_.-]{0,150}\.png$/.test(File)
      || !File.startsWith(`${Sha256.slice(0, 12)}-`) || seen.has(File)) continue;
    seen.add(File);
    candidates.push({ File, Sha256 });
  }
  const loaded = await mapConcurrent(candidates, 16, ({ File }) => read(`source-colour/${File}`, 2 * megabyte).catch(() => null));
  const textures = [];
  let totalBytes = bindingsFile.bytes.byteLength;
  for (let i = 0; i < candidates.length; i++) {
    const file = loaded[i];
    if (!file || verifiedSha256(file) !== candidates[i].Sha256 || !Buffer.from(file.bytes).subarray(0, 8).equals(pngSignature)) continue;
    if (totalBytes + file.bytes.byteLength > 40 * megabyte) break;
    totalBytes += file.bytes.byteLength;
    textures.push(file);
  }
  return textures.length ? [bindingsFile, ...textures] : [];
}

async function readSkyLayer(read, sky, isHaven) {
  const primary = await readSkyPart(read, sky, isHaven, 0);
  if (!primary.length || !Array.isArray(sky.additional) || sky.additional.length > 16) return primary;
  const records = [...primary];
  const pixels = texture => {
    const png = Buffer.from(texture.bytes);
    return png.length >= 24 ? png.readUInt32BE(16) * png.readUInt32BE(20) : 0;
  };
  let pixelCount = pixels(primary[1]);
  const folders = new Set([path.posix.dirname(sky.mesh.file)]);
  const extras = [];
  for (const [index, part] of sky.additional.entries()) {
    if (typeof part?.mesh?.file !== 'string' || typeof part?.texture?.file !== 'string') continue;
    const folder = path.posix.dirname(part.mesh.file);
    if (!/^sky\/part-\d{3}$/.test(folder) || folders.has(folder) || path.posix.dirname(part.texture.file) !== folder) continue;
    folders.add(folder);
    extras.push({ part, index: index + 1 });
  }
  const loaded = await Promise.all(extras.map(({ part, index }) => readSkyPart(read, part, false, index).catch(() => [])));
  for (const pair of loaded) {
    if (!pair.length || pixelCount + pixels(pair[1]) > 64_000_000) continue;
    pixelCount += pixels(pair[1]);
    records.push(...pair);
  }
  return records;
}

async function readSkyPart(read, sky, isHaven, index) {
  const meshPath = sky?.mesh?.file;
  const texturePath = sky?.texture?.file;
  if (isHaven ? meshPath !== skyMeshFile || texturePath !== skyTextureFile :
    !/^sky\/(?:part-[0-9]{3}\/)?[A-Za-z0-9_-]+\.glb$/.test(meshPath ?? '') ||
    !/^sky\/(?:part-[0-9]{3}\/)?[A-Za-z0-9_-]+\.png$/.test(texturePath ?? '')) return [];
  const [mesh, texture] = await Promise.all([read(meshPath, 2 * megabyte), read(texturePath, 2 * megabyte)]);
  if (verifiedSha256(mesh) !== sky.mesh.sha256 || verifiedSha256(texture) !== sky.texture.sha256 ||
      Buffer.from(mesh.bytes).subarray(0, 4).toString() !== 'glTF' ||
      !Buffer.from(texture.bytes).subarray(0, 8).equals(pngSignature)) return [];
  mesh.skyPart = texture.skyPart = index;
  const emission = sky.emissive_linear;
  if (Array.isArray(emission) && emission.length === 3 && emission.every(n => Number.isFinite(n) && n >= 0 && n <= 16)) {
    mesh.skyEmission = emission;
  }
  return [mesh, texture];
}

// Share stock clip selection with the renderer. Keep the familiar manifest/bank pair
// for folder imports and cached weapons, but transfer only slices this pack can equip.
async function compactStartupBank(bank, manifestRecord, paths) {
  let manifest;
  try { manifest = parseLocalJson(manifestRecord); } catch { return null; }
  if (manifest.schema !== 'mvm-pov-rigs-1' || !Array.isArray(manifest.clips) ||
      manifest.animation_binary?.file !== 'pov-animations.bin') return null;
  const originalSize = Number(bank.info.size);
  if (originalSize < 16 || originalSize % 4) return null;
  const directory = path.posix.dirname(bank.relativePath);
  const transferred = new Map();
  for (const code of Object.keys(weaponCodeToSlot)) {
    let route;
    if (code === 'Melee') {
      if (directory !== 'source-pov' || !paths.has(butterflyCombFiles[0][0])) continue;
      route = manifest.native_clip_routes?.find(r => r.variant_key === butterflyCombVariant && r.weapon_code === code)?.states;
      if (!route) continue;
    } else if (!paths.has(`${directory}/weapons/${code}.glb`)) continue;
    let ranges;
    try { ranges = selectClipRanges(manifest, originalSize, code, route); }
    catch (error) {
      if (code === 'AK' || code === 'Revolver') throw error;
      continue;
    }
    for (const { start, size } of ranges) {
      const key = `${start}/${size}`;
      if (transferred.has(key)) continue;
      transferred.set(key, { start, size });
    }
  }
  if (!transferred.size) return null;
  const chunks = [];
  let length = 16;
  for (const span of Array.from(transferred.values()).sort((a, b) => a.start - b.start)) {
    let chunk = chunks.at(-1);
    if (!chunk || span.start > chunk.start + chunk.size) {
      chunk = { start: span.start, size: 0, destination: length };
      chunks.push(chunk);
    }
    span.destination = chunk.destination + span.start - chunk.start;
    // A one-frame grip or idle may point into a longer action clip.
    const extra = Math.max(0, span.start + span.size - chunk.start - chunk.size);
    chunk.size += extra;
    length += extra;
  }
  const handle = await open(bank.filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const data = new Uint8Array(length);
    const unchanged = async () => {
      if (!sameFile(bank.info, await handle.stat({ bigint: true }))) throw new Error('The prepared animation bank changed during loading.');
    };
    await unchanged();
    if ((await handle.read(data, 0, 16, 0)).bytesRead !== 16 ||
        Buffer.from(data.buffer, 0, 8).toString('ascii') !== 'MVMPOV01') return null;
    for (const { start, size, destination } of chunks) {
      let copied = 0;
      while (copied < size) {
        const { bytesRead } = await handle.read(data, destination + copied, size - copied, start + copied);
        if (!bytesRead) throw new Error('The prepared animation clip ended early.');
        copied += bytesRead;
      }
    }
    await unchanged();
    const clips = manifest.clips.flatMap(clip => {
      const span = transferred.get(`${clip?.byte_offset}/${clip?.frames * (clip?.bones?.length ?? 0) * 40}`);
      return span ? [{ ...clip, byte_offset: span.destination }] : [];
    });
    const bootstrap = { schema: manifest.schema, weapons: manifest.weapons,
      animation_binary: { file: 'pov-animations.bin', bytes: length, sha256: sha256(data.buffer) }, clips,
      native_clip_routes: manifest.native_clip_routes?.filter(r => r.variant_key === butterflyCombVariant && r.weapon_code === 'Melee'),
    };
    manifestRecord.bytes = new TextEncoder().encode(JSON.stringify(bootstrap)).buffer;
    return { relativePath: bank.relativePath, bytes: data.buffer };
  } finally { await handle.close(); }
}

const extraWeaponGroups = [
  ['Carbine', extraWeaponFiles[0]],
  ['BasePistol', extraWeaponFiles[1]],
  ['MP5', extraWeaponFiles[2]],
  ['Boltsniper', extraWeaponFiles[3]],
];
const slotToWeaponCode = Object.fromEntries(Object.entries(weaponCodeToSlot).map(([code, slot]) => [slot, code]));

async function readDirectorArmory(documents, slots = null) {
  let root, required;
  try {
    root = await directorAssetRoot(documents);
    required = await inspectRequiredArmory(root);
  } catch (cause) {
    throw new Error('Could not find a complete prepared weapon pack.', { cause });
  }
  let allowedCodes = null;
  if (Array.isArray(slots)) {
    const valid = slots.filter(slot => Number.isInteger(slot) && slotToWeaponCode[slot]);
    allowedCodes = new Set(valid.map(slot => slotToWeaponCode[slot]));
    // Always keep AK and Revolver when loading a partial subset so fallback/required slots resolve cleanly.
    allowedCodes.add('AK');
    allowedCodes.add('Revolver');
  }
  const wantMelee = !allowedCodes || allowedCodes.has('Melee');
  const wantedExtra = extraWeaponGroups.filter(([code]) => !allowedCodes || allowedCodes.has(code)).map(([, group]) => group);
  const optionalTargets = [[animationsFile, 192 * megabyte], ...(wantMelee ? [[fireflyFile, 64 * megabyte]] : [])];
  const pairedTargets = [...(wantMelee ? [butterflyCombFiles] : []), firstPersonHandFiles, ...wantedExtra];
  const [optional, paired, expansion] = await Promise.all([
    Promise.all(optionalTargets.map(([file, limit]) => inspectFile(root, file, limit).catch(() => null))),
    Promise.all(pairedTargets.map(group =>
      Promise.all(group.map(([file, limit]) => inspectFile(root, file, limit))).catch(() => []))),
    Promise.all([false, true].map(supplemental => optionalWeaponAssets(root, supplemental, allowedCodes).catch(() => []))),
  ]);
  const assets = [...required, ...optional.filter(Boolean), ...paired.flat(), ...expansion.flat()];
  const files = assets.filter(item => !item.relativePath.endsWith('/pov-animations.bin'));
  const result = await mapConcurrent(files, 16, readBoundedFile);
  const paths = new Map(result.map(record => [record.relativePath, record]));
  const banks = assets.filter(item => item.relativePath.endsWith('/pov-animations.bin'));
  const compacted = await Promise.all(banks.map(bank => {
    const manifest = paths.get(`${path.posix.dirname(bank.relativePath)}/pov-manifest.json`);
    return manifest ? compactStartupBank(bank, manifest, paths) : null;
  }));
  for (const compact of compacted) if (compact) result.push(compact);
  return result.map(({ filename, info, ...record }) => record);
}

async function readDirectorPack(documents, { includeHaven = true, slots = null } = {}) {
  if (!includeHaven) return readDirectorArmory(documents, slots);
  const [mapResult, armoryResult] = await Promise.allSettled([readPreparedMap(documents, maps[0]), readDirectorArmory(documents, slots)]);
  if (armoryResult.status === 'rejected') throw armoryResult.reason;
  if (mapResult.status === 'rejected') throw mapResult.reason;
  const map = mapResult.value;
  if (!map.legacy) {
    const prefix = `${map.directory}/`;
    for (const entry of map.records) {
      if (entry.relativePath.startsWith(prefix)) entry.relativePath = 'packs/maps/Triad/' + entry.relativePath.slice(prefix.length);
    }
  }
  return [...map.records.map(({ filename, info, ...record }) => record), ...armoryResult.value];
}

function pickCosmeticDiffuse(textures) {
  if (!textures || typeof textures !== 'object') return null;
  const preferred = textures.PM_Diffuse || textures.Albedo || textures.Diffuse || textures.BaseColor;
  if (preferred?.file) return preferred.file;
  for (const [key, value] of Object.entries(textures)) {
    if (value?.file && /(?:_DF$|Diffuse|Albedo|BaseColor)/i.test(key)) return value.file;
  }
  return null;
}

function skinLabelFromTuple(tuple, weaponCode) {
  const skinAsset = (tuple?.skin ?? '').split('/').pop().replace(/_PrimaryAsset$/i, '');
  const chromaAsset = (tuple?.chroma ?? '').split('/').pop().replace(/_PrimaryAsset$/i, '');
  const prefix = new RegExp(`^(?:SubMachineGun_|SawedOffShotgun_|RevolverPistol_|LeverSniper_|BoltSniper_|${weaponCode}_)`, 'i');
  const themeKey = skinAsset.replace(prefix, '').replace(/^_/, '');
  const chromaSuffix = chromaAsset.match(/_(v\d+)$/i)?.[1]?.toUpperCase() ?? '';
  const friendly = (weaponCode === 'Melee' && meleeDisplayNames[themeKey]) || skinDisplayNames[themeKey] ||
    themeKey.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return chromaSuffix ? `${friendly} (${chromaSuffix})` : friendly || skinAsset;
}

function safeCosmeticPath(relPath, extension) {
  return typeof relPath === 'string' && /^library\/[a-f0-9]{64}\.(?:glb|png)$/i.test(relPath) && relPath.toLowerCase().endsWith(extension);
}

function cosmeticMaterial(mat) {
  if (typeof mat?.name !== 'string' || !mat.name) return null;
  const factor = (value, n) => Array.isArray(value) && value.length === n &&
    value.every(x => Number.isFinite(x) && x >= 0 && x <= 65504);
  const file = pickCosmeticDiffuse(mat.textures);
  const opacity = mat.native_parameters?.IsTranslucent === true ? mat.native_parameters?.Scalars?.Opacity : null;
  const baseColor = factor(mat.base_color_factor, 4) && mat.base_color_factor[3] <= 1 ? mat.base_color_factor :
    (Number.isFinite(opacity) && opacity >= 0 && opacity <= 1 ? [1, 1, 1, opacity] : null);
  if (baseColor?.[3] === 0) return { name: mat.name, baseColor };
  const mask = mat.emissive_texture;
  const verifiedMask = safeCosmeticPath(mask?.file, '.png') && ['r', 'g', 'b', 'a', 'rgb'].includes(mask.channel);
  const packed = mat.emissive_mask?.file || mat.textures?.AEM?.file;
  const emissive = factor(mat.emissive_factor, 3) && (verifiedMask || !packed) ? mat.emissive_factor : null;
  if (!safeCosmeticPath(file, '.png') && !baseColor && !emissive) return null;
  return { name: mat.name, ...(safeCosmeticPath(file, '.png') && { file }),
    ...(baseColor && { baseColor }), ...(emissive && { emissive }),
    ...(typeof mat.double_sided === 'boolean' && { doubleSided: mat.double_sided }),
    ...(mat.alpha_mode === 'blend' && { alphaMode: 'blend' }),
    ...(mat.alpha_mode === 'mask' && Number.isFinite(mat.alpha_cutoff) && mat.alpha_cutoff >= 0 && mat.alpha_cutoff <= 1 &&
      { alphaMode: 'mask', alphaCutoff: mat.alpha_cutoff }),
    ...(emissive && verifiedMask && { maskFile: mask.file, maskChannel: mask.channel }) };
}

function cosmeticDisplayName(variant) {
  const label = typeof variant.display_name === 'string' ? variant.display_name.replace(/[\r\n\t ]+/gu, ' ').trim() : '';
  if (variant.weapon_code === 'Melee' && label && label.length <= 128 && !/[\u0000-\u001f]/.test(label)) {
    return label;
  }
  return skinLabelFromTuple(variant.source_tuple, variant.weapon_code);
}

async function meleeLibraryRoot(documents) {
  return exactPath(path.join(await libraryFolder(await realpath(documents)), 'melee'));
}

async function listDirectorCosmetics(documents, previousSignature) {
  const [baseRoot, meleeRoot] = await Promise.all([
    directorAssetRoot(documents).catch(() => null), meleeLibraryRoot(documents).catch(() => null),
  ]);
  async function stamp(root, file) {
    const record = root && await inspectFile(root, file, 32 * megabyte).catch(() => null);
    return record ? `${record.info.size}-${record.info.mtimeNs}` : '-';
  }
  const signature = (await Promise.all([stamp(baseRoot, 'source-cosmetics/cosmetic-manifest.json'),
    stamp(baseRoot, 'source-pov/pov-manifest.json'), stamp(meleeRoot, 'source-cosmetics/cosmetic-manifest.json')])).join('/');
  if (signature === previousSignature) return null;
  const [base, melee] = await Promise.all([
    baseRoot ? listCosmeticsAt(baseRoot, false) : { skins: [], agents: [] },
    meleeRoot ? listCosmeticsAt(meleeRoot, true) : { skins: [] },
  ]);
  const skins = [], nativeSelections = new Map();
  for (const { tuple, ...skin } of [...base.skins, ...melee.skins]) {
    const existing = tuple && nativeSelections.get(tuple);
    if (existing === undefined || !tuple) {
      if (tuple) nativeSelections.set(tuple, skins.length);
      skins.push(skin);
    } else {
      // Keep older serialized selections resolvable while listing this exact
      // authored level and colorway once, using its expanded local record.
      const previous = skins[existing];
      skins[existing] = { ...skin, aliases: [...(previous.aliases ?? []), previous.key] };
    }
  }
  return { signature, skins, agents: base.agents };
}

async function listCosmeticsAt(root, supplemental) {
  const [cosManifest, povManifest] = await Promise.all([
    inspectFile(root, 'source-cosmetics/cosmetic-manifest.json', 32 * megabyte).then(readBoundedFile).then(parseLocalJson).catch(() => null),
    supplemental ? null : inspectFile(root, 'source-pov/pov-manifest.json', 16 * megabyte).then(readBoundedFile).then(parseLocalJson).catch(() => null),
  ]);

  const skins = [];
  const seenLabels = new Set();
  const inspected = new Map();
  const preparedFiles = (file, limit) => {
    const key = `${limit}/${file}`;
    if (!inspected.has(key)) inspected.set(key, inspectFile(root, file, limit).then(record => `${record.info.size}-${record.info.mtimeNs}`, () => null));
    return inspected.get(key);
  };
  const routes = new Map((povManifest?.native_clip_routes ?? []).map(r => [`${r.weapon_code}:${r.variant_key}`, r]));
  const variants = cosManifest?.schema === 'mvm-cosmetic-rigs-1' && Array.isArray(cosManifest.variants) ? cosManifest.variants : [];
  const checkedVariants = await mapConcurrent(variants, 24, async variant => {
    const slot = weaponCodeToSlot[variant?.weapon_code];
    if (!Number.isInteger(slot) || typeof variant.key !== 'string' || !/^[a-f0-9]{16,32}$/.test(variant.key)) return null;
    if (supplemental && variant.weapon_code !== 'Melee') return null;
    if (!safeCosmeticPath(variant.rig?.file, '.glb')) return null;
    const matFiles = (variant.materials ?? []).map(cosmeticMaterial).filter(Boolean);
    if (!matFiles.length) return null;
    let animations = null;
    if (variant.weapon_code === 'Melee') {
      const files = [[`source-cosmetics/${variant.rig.file}`, 64 * megabyte],
        ...matFiles.filter(row => row.file).map(row => [`source-cosmetics/${row.file}`, 16 * megabyte])];
      if (supplemental) files.push([`source-pov/${variant.key}/pov-manifest.json`, megabyte], [`source-pov/${variant.key}/pov-animations.bin`, 32 * megabyte]);
      const available = await Promise.all(files.map(([file, limit]) => preparedFiles(file, limit)));
      if (!available.every(Boolean)) return null;
      if (supplemental) animations = available.slice(-2);
    }
    const name = cosmeticDisplayName(variant);
    const meleeType = variant.weapon_code === 'Melee' && typeof variant.melee_type === 'string' &&
      /^[\p{L}\p{N} _/-]{1,80}$/u.test(variant.melee_type) ? variant.melee_type : null;
    const source = variant.source_tuple;
    const tuple = variant.weapon_code === 'Melee' && [source?.skin, source?.level, source?.chroma].every(part => typeof part === 'string' && part.length > 0)
      ? JSON.stringify([source.skin, source.level, source.chroma]) : null;
    const hasRoute = supplemental || routes.has(`${variant.weapon_code}:${variant.key}`);
    const revision = supplemental && animations
      ? createHash('sha256').update(JSON.stringify(variant)).update(animations.join('/')).digest('hex') : undefined;
    return {
      dedupeKey: `${slot}:${variant.weapon_code === 'Melee' ? variant.key : name}`,
      skin: {
        key: supplemental ? `melee:${variant.key}` : variant.key,
        slot,
        weaponCode: variant.weapon_code,
        name,
        hasRoute,
        ...(revision && { revision }),
        melee: variant.weapon_code === 'Melee',
        ...(meleeType && { meleeType }),
        tuple,
      },
    };
  });
  for (const item of checkedVariants) {
    if (!item || seenLabels.has(item.dedupeKey)) continue;
    seenLabels.add(item.dedupeKey);
    skins.push(item.skin);
  }

  const rawAgents = povManifest?.schema === 'mvm-pov-rigs-1' && Array.isArray(povManifest.agents) ? povManifest.agents : [];
  const agents = (await Promise.all(rawAgents.map(async entry => {
    const meta = agentCatalog.find(item => item.code === entry?.code);
    if (!meta || typeof entry?.rig?.file !== 'string' || !/^agents\/[A-Za-z0-9_-]+\.glb$/.test(entry.rig.file)) return null;
    return await inspectFile(root, `source-pov/${entry.rig.file}`, 64 * megabyte).then(() => meta).catch(() => null);
  }))).filter(Boolean);

  return { skins, agents };
}

async function readCosmeticClipSlices(root, povDirectory, manifest, weaponCode, route) {
  if (!manifest || !Array.isArray(manifest.clips)) return null;
  const binInfo = await inspectFile(root, `${povDirectory}/pov-animations.bin`, 192 * megabyte).catch(() => null);
  if (!binInfo) return null;
  const binSize = Number(binInfo.info.size);
  if (binSize < 16 || binSize % 4) return null;
  if (manifest.animation_binary?.bytes !== undefined && manifest.animation_binary.bytes !== binSize) return null;

  const chosen = selectClipRanges(manifest, binSize, weaponCode, route, true);
  if (!chosen.length) return null;

  const handle = await open(binInfo.filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const header = Buffer.alloc(8);
    await handle.read(header, 0, 8, 0);
    if (header.toString('ascii') !== 'MVMPOV01') return null;
    const slices = [];
    for (const clip of chosen) {
      const buf = new Uint8Array(clip.size);
      let readOff = 0;
      while (readOff < buf.length) {
        const { bytesRead } = await handle.read(buf, readOff, buf.length - readOff, clip.start + readOff);
        if (bytesRead === 0) break;
        readOff += bytesRead;
      }
      if (readOff === buf.length) {
        slices.push({
          target: clip.target, state: clip.state, frames: clip.frames, rate: clip.rate,
          length: clip.length, bones: clip.bones, keyed: clip.keyed, reliable: clip.reliable,
          bytes: buf,
        });
      }
    }
    return slices.length ? slices : null;
  } finally {
    await handle.close();
  }
}

const cosmeticJoint = name => typeof name === 'string' && /^[A-Za-z0-9_-]{1,96}$/u.test(name);

function cosmeticMount(source) {
  const result = {};
  for (const [input, output] of [['component', 'component'], ['socket', 'socket'], ['root_bone', 'rootBone'],
    ['reference_socket_bone', 'referenceBone']]) {
    if (cosmeticJoint(source[input])) result[output] = source[input];
  }
  if (source.attach_to === 'arms' || source.attach_to === 'weapon') result.attachTo = source.attach_to;
  for (const [input, output, length] of [['translation_ue_cm', 'translation', 3], ['rotation_ue_quat', 'rotation', 4],
    ['scale', 'scale', 3], ['reference_socket_translation_ue_cm', 'referenceTranslation', 3],
    ['reference_socket_rotation_ue_quat', 'referenceRotation', 4], ['reference_socket_scale', 'referenceScale', 3]]) {
    const values = source[input];
    if (Array.isArray(values) && values.length === length && values.every(n => Number.isFinite(n) && Math.abs(n) <= 10000)) result[output] = values;
  }
  return result;
}

async function readDirectorCosmetic(documents, selection) {
  if (typeof selection !== 'string' || !/^(?:melee:)?[a-f0-9]{16,32}$/.test(selection)) throw new Error('Choose a supported weapon skin.');
  const supplemental = selection.startsWith('melee:');
  const key = supplemental ? selection.slice(6) : selection;
  const root = await (supplemental ? meleeLibraryRoot(documents) : directorAssetRoot(documents));
  const povDirectory = supplemental ? `source-pov/${key}` : 'source-pov';
  const [cosManifest, povManifest] = await Promise.all([
    inspectFile(root, 'source-cosmetics/cosmetic-manifest.json', 32 * megabyte).then(readBoundedFile).then(parseLocalJson),
    inspectFile(root, `${povDirectory}/pov-manifest.json`, supplemental ? megabyte : 16 * megabyte).then(readBoundedFile).then(parseLocalJson),
  ]);
  const variant = cosManifest?.variants?.find(entry => entry?.key === key);
  const slot = weaponCodeToSlot[variant?.weapon_code];
  if (!variant || !Number.isInteger(slot) || (supplemental && variant.weapon_code !== 'Melee') || !safeCosmeticPath(variant.rig?.file, '.glb')) {
    throw new Error('The selected weapon skin could not be found.');
  }
  const models = new Map();
  async function readModel(file, maxSize) {
    if (!safeCosmeticPath(file, '.glb')) return null;
    if (!models.has(file)) {
      const entry = await inspectFile(root, `source-cosmetics/${file}`, maxSize).catch(() => null);
      if (entry) models.set(file, (await readBoundedFile(entry)).bytes);
    }
    const bytes = models.get(file);
    return bytes?.byteLength <= maxSize ? bytes : null;
  }
  const model = await readModel(variant.rig.file, 64 * megabyte);
  if (!model) throw new Error('The selected skin is missing its prepared model.');

  const loadedTextures = new Map();
  async function loadCosmeticPng(relFile) {
    if (!safeCosmeticPath(relFile, '.png')) return null;
    if (!loadedTextures.has(relFile)) {
      const info = await inspectFile(root, `source-cosmetics/${relFile}`, 16 * megabyte).catch(() => null);
      loadedTextures.set(relFile, info ? await readBoundedFile(info) : null);
    }
    return loadedTextures.get(relFile);
  }

  async function readMaterials(rows) {
    const result = [];
    for (const source of rows ?? []) {
      const row = cosmeticMaterial(source);
      if (!row) continue;
      const { file, maskFile, maskChannel, ...material } = row;
      const texture = file && await loadCosmeticPng(file);
      const mask = maskFile && await loadCosmeticPng(maskFile);
      if (maskFile && !mask) delete material.emissive;
      if ((!file || texture) && (texture || material.baseColor || material.emissive)) {
        result.push({ ...material, ...(texture && { bytes: texture.bytes }), ...(mask && { maskBytes: mask.bytes, maskChannel }) });
      }
    }
    return result;
  }
  const materials = await readMaterials(variant.materials);
  if (!materials.length) throw new Error('The selected skin is missing its prepared materials.');

  const allowedSockets = new Set(['Magazine_Main', 'Magazine_Extra', 'Reflex', 'MuzzlePoint', 'L_WeaponPointSocket']);
  async function readMounts(source) {
    const attachments = [];
    for (const entry of (source.attachments ?? []).slice(0, 8)) {
      if (!allowedSockets.has(entry?.socket) && !(variant.weapon_code === 'Melee' && cosmeticJoint(entry?.socket) && cosmeticJoint(entry?.component))) continue;
      const bytes = await readModel(entry.rig?.file, 32 * megabyte);
      if (bytes) attachments.push({ ...cosmeticMount(entry), bytes, materials: await readMaterials(entry.materials) });
    }
    const primaryComponent = source.primary_component;
    return { attachments, ...(cosmeticJoint(primaryComponent) && { primaryComponent, primaryMount: cosmeticMount(source) }) };
  }
  const mounts = await readMounts(variant);
  const third = variant.weapon_code === 'Melee' && variant.third_person;
  const thirdModel = third && await readModel(third.rig?.file, 64 * megabyte);
  const thirdPerson = thirdModel && { model: thirdModel, materials: await readMaterials(third.materials), ...await readMounts(third) };

  const route = (povManifest?.native_clip_routes ?? []).find(r => r?.weapon_code === variant.weapon_code && r?.variant_key === key)?.states ?? null;
  const clipSlices = await readCosmeticClipSlices(root, povDirectory, povManifest, variant.weapon_code, route).catch(() => null);
  return {
    key: selection,
    slot,
    weaponCode: variant.weapon_code,
    name: cosmeticDisplayName(variant),
    model,
    materials,
    ...mounts,
    ...(thirdPerson && { thirdPerson }),
    route,
    ...(clipSlices && { clipSlices }),
    ...(supplemental && !clipSlices?.length && { animationManifest: povManifest,
      animationBytes: (await readBoundedFile(await inspectFile(root, `${povDirectory}/pov-animations.bin`, 32 * megabyte))).bytes }),
  };
}

async function readDirectorAgentHands(documents, code) {
  if (typeof code !== 'string' || !agentCatalog.some(entry => entry.code === code)) {
    throw new Error('Choose a supported agent hand rig.');
  }
  const root = await directorAssetRoot(documents);
  const povManifest = parseLocalJson(await readBoundedFile(await inspectFile(root, 'source-pov/pov-manifest.json', 16 * megabyte)));
  const agent = povManifest?.agents?.find(entry => entry?.code === code);
  if (!agent || !/^agents\/[A-Za-z0-9_-]+\.glb$/.test(agent.rig?.file ?? '')) {
    throw new Error(`Agent hand rig "${code}" is unavailable.`);
  }
  const model = await readBoundedFile(await inspectFile(root, `source-pov/${agent.rig.file}`, 64 * megabyte));
  const materials = [];
  for (const mat of agent.materials ?? []) {
    const file = mat?.base_color?.file;
    if (typeof mat?.name !== 'string' || !/^agents\/[A-Za-z0-9_.-]+\.png$/.test(file ?? '')) continue;
    const info = await inspectFile(root, `source-pov/${file}`, 16 * megabyte).catch(() => null);
    if (info) materials.push({ name: mat.name, bytes: (await readBoundedFile(info)).bytes });
  }
  if (!materials.length) throw new Error(`Agent hand rig "${code}" is missing textures.`);
  return { code, model: model.bytes, materials };
}

async function listDirectorPlayers(documents) {
  const root = await directorAssetRoot(documents).catch(() => null);
  if (!root) return { agents: [], hasClips: false };
  const manifest = await inspectFile(root, 'source-players/players-manifest.json', 2 * megabyte)
    .then(readBoundedFile).then(parseLocalJson).catch(() => null);
  if (manifest?.schema !== 'mvm-player-assets-1' || !Array.isArray(manifest.agents)) {
    return { agents: [], hasClips: false };
  }
  const agents = [];
  for (const entry of manifest.agents) {
    const code = entry?.code;
    if (!agentCatalog.some(item => item.code === code)) continue;
    if (!/^agents\/[A-Za-z0-9_-]+\.glb$/.test(entry.rig?.file ?? '') ||
        !/^agents\/[A-Za-z0-9_-]+-materials\.glb$/.test(entry.appearance?.file ?? '')) continue;
    const ok = await Promise.all([
      inspectFile(root, `source-players/${entry.rig.file}`, 32 * megabyte),
      inspectFile(root, `source-players/${entry.appearance.file}`, 32 * megabyte),
    ]).then(() => true).catch(() => false);
    if (ok) agents.push(code);
  }
  const hasClips = await Promise.all([
    inspectFile(root, 'source-players/clips-library.json', 16 * megabyte),
    inspectFile(root, 'source-players/clips-library.bin', 256 * megabyte),
  ]).then(() => true).catch(() => false);
  return { agents, hasClips };
}

async function readDirectorPlayerAgent(documents, code) {
  if (typeof code !== 'string' || !agentCatalog.some(entry => entry.code === code)) {
    throw new Error('Choose a supported 3P agent model.');
  }
  const root = await directorAssetRoot(documents);
  const manifest = parseLocalJson(await readBoundedFile(await inspectFile(root, 'source-players/players-manifest.json', 2 * megabyte)));
  if (manifest?.schema !== 'mvm-player-assets-1' || !Array.isArray(manifest.agents)) {
    throw new Error('Prepared 3P player manifest is unavailable.');
  }
  const entry = manifest.agents.find(item => item?.code === code);
  if (!entry || !/^agents\/[A-Za-z0-9_-]+\.glb$/.test(entry.rig?.file ?? '') ||
      !/^agents\/[A-Za-z0-9_-]+-materials\.glb$/.test(entry.appearance?.file ?? '')) {
    throw new Error(`3P player model "${code}" is unavailable.`);
  }
  const [rigInfo, appearanceInfo] = await Promise.all([
    inspectFile(root, `source-players/${entry.rig.file}`, 32 * megabyte),
    inspectFile(root, `source-players/${entry.appearance.file}`, 32 * megabyte),
  ]);
  const [rig, appearance] = await Promise.all([readBoundedFile(rigInfo), readBoundedFile(appearanceInfo)]);
  return { code, rig: rig.bytes, appearance: appearance.bytes };
}

async function readDirectorPlayerShared(documents) {
  const root = await directorAssetRoot(documents);
  const weaponDefs = [
    ['AK', 'source-players/weapons/AK.glb'],
    ['Revolver', 'source-players/weapons/Revolver.glb'],
    ['Melee', 'source-players/weapons/Melee.glb'],
  ];
  const weapons = {};
  for (const [key, rel] of weaponDefs) {
    const info = await inspectFile(root, rel, 16 * megabyte).catch(() => null);
    if (info) weapons[key] = (await readBoundedFile(info)).bytes;
  }

  let skeletonBones = [];
  const clips = [];
  const jsonInfo = await inspectFile(root, 'source-players/clips-library.json', 16 * megabyte).catch(() => null);
  const binInfo = await inspectFile(root, 'source-players/clips-library.bin', 256 * megabyte).catch(() => null);
  if (jsonInfo && binInfo) {
    const meta = parseLocalJson(await readBoundedFile(jsonInfo));
    if (meta?.schema === 'mvm-clip-library/1' && Array.isArray(meta.skeleton?.bones) && Array.isArray(meta.clips)) {
      skeletonBones = meta.skeleton.bones.map(b => (typeof b === 'string' ? b : b?.name)).filter(Boolean);
      const wanted = [
        ['idle', ['TP_Core_IdlePose', 'TP_Core_AK_S0_IdlePose']],
        ['idleUpper', ['TP_Core_AK_S0_IdlePose_UB']],
        ['run', ['TP_Core_RunN_LB']],
        ['crouch', ['TP_Core_CrouchIdle_LB', 'TP_Core_CrouchPose_LB', 'TP_Core_CrouchPose']],
        ['death', ['TP_Core_Death_Body_Front_SM']],
        ['deathHead', ['TP_Core_Death_Head_Front_SM']],
        ['deathHeadAlt', ['TP_Core_Death_Headshot01']],
        ['deathLeg', ['TP_Core_Death_Leg_Front_LG']],
        ['knifeIdle', ['TP_Core_Melee_S0_Idle_UB', 'TP_Core_Melee_S0_IdlePose_UB']],
        ['knifeRun', ['TP_Core_Melee_S0_RunN_UB']],
        ['knifeCrouch', ['TP_Core_Melee_S0_CrouchPose_UB']],
        ['knifeEquip', ['TP_Core_Melee_S0_Equip_UB']],
      ];
      const handle = await open(binInfo.filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const header = Buffer.alloc(32);
        await handle.read(header, 0, 32, 0);
        if (header.subarray(0, 8).toString('ascii') === 'MVMCLIPS') {
          let totalBytes = 0;
          for (const [key, names] of wanted) {
            let clip = null;
            for (const candidate of names) {
              clip = meta.clips.find(entry => entry?.name === candidate && Number.isSafeInteger(entry.byteOffset) &&
                entry.byteOffset >= 32 && Number.isSafeInteger(entry.byteLength) && entry.byteLength > 0 &&
                entry.byteLength <= megabyte && entry.byteOffset + entry.byteLength <= Number(binInfo.info.size));
              if (clip) break;
            }
            if (!clip) continue;
            totalBytes += clip.byteLength;
            if (totalBytes > 6 * megabyte) break;
            const buf = new Uint8Array(clip.byteLength);
            let readOff = 0;
            while (readOff < buf.length) {
              const { bytesRead } = await handle.read(buf, readOff, buf.length - readOff, clip.byteOffset + readOff);
              if (bytesRead === 0) break;
              readOff += bytesRead;
            }
            if (readOff === buf.length) {
              clips.push({
                key,
                name: clip.name,
                frameCount: clip.frameCount,
                duration: clip.sequenceLengthSeconds > 0 ? clip.sequenceLengthSeconds : (clip.frameCount - 1) / (clip.keyRateHz || 30),
                rate: clip.keyRateHz || 30,
                keyedBones: typeof clip.keyedBones === 'string' ? clip.keyedBones : null,
                bytes: buf.buffer,
              });
            }
          }
        }
      } finally {
        await handle.close();
      }
    }
  }
  return { skeletonBones, clips, weapons };
}

const validWeaponAudioClip = /^clips\/[a-z0-9_.-]+\.wav$/;

async function weaponAudioRoots(documents) {
  const roots = [];
  const docReal = await realpath(documents).catch(() => null);
  if (docReal) {
    const localRoot = await exactPath(path.join(await libraryFolder(docReal), 'source-weapon-audio')).catch(() => null);
    if (localRoot) roots.push(localRoot);
  }
  const preview = await directorAssetRoot(documents).catch(() => null);
  if (preview) {
    const directorRoot = await exactPath(path.join(preview, 'source-weapon-audio')).catch(() => null);
    if (directorRoot && !roots.includes(directorRoot)) roots.push(directorRoot);
  }
  return roots;
}

async function listWeaponAudio(documents) {
  const roots = await weaponAudioRoots(documents);
  const merged = {};
  // Read lower-priority roots first so local user/supplemental clips can extend or override.
  for (const root of [...roots].reverse()) {
    try {
      const catFile = await inspectFile(root, 'catalog.json', 4 * megabyte);
      const doc = parseLocalJson(await readBoundedFile(catFile));
      if (!doc?.weapons || typeof doc.weapons !== 'object') continue;
      for (const [name, entry] of Object.entries(doc.weapons)) {
        if (typeof name !== 'string' || !name || name.length > 64 || !entry || typeof entry !== 'object') continue;
        const cleanList = list => Array.isArray(list)
          ? list.filter(item => typeof item === 'string' && validWeaponAudioClip.test(item)).slice(0, 12)
          : [];
        const first = cleanList(entry.first);
        const third = cleanList(entry.third);
        const hit = cleanList(entry.hit);
        const secondary = cleanList(entry.secondary);
        const equip = cleanList(entry.equip);
        const reload = cleanList(entry.reload);
        if (!first.length && !hit.length && !equip.length && !reload.length) continue;
        const gain = Number.isFinite(entry.gain) && entry.gain > 0 && entry.gain <= 4 ? entry.gain : 1;
        merged[name] = {
          ...(merged[name] ?? {}),
          ...(first.length && { first }),
          ...(third.length && { third }),
          ...(hit.length && { hit }),
          ...(secondary.length && { secondary }),
          ...(equip.length && { equip }),
          ...(reload.length && { reload }),
          gain,
        };
      }
    } catch { /* Skip missing or malformed audio catalog */ }
  }
  return { weapons: merged };
}

async function readWeaponAudioClip(documents, relativePath) {
  if (typeof relativePath !== 'string' || !validWeaponAudioClip.test(relativePath)) {
    throw new Error('Invalid weapon audio clip path.');
  }
  const roots = await weaponAudioRoots(documents);
  for (const root of roots) {
    try {
      const inspected = await inspectFile(root, relativePath, 8 * megabyte);
      const record = await readBoundedFile(inspected);
      if (!isWavBuffer(record.bytes)) continue;
      return { relativePath, bytes: record.bytes };
    } catch { /* Try next audio root */ }
  }
  throw new Error(`Weapon audio clip unavailable: ${relativePath}`);
}

module.exports = {
  fileStillMatches, flushHashCache, locateDirectorMapArmory, useHashCache, findDirectorPack,
  listDirectorCosmetics, listDirectorMaps, listOtherMaps, listDirectorPlayers, listWeaponAudio,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorMapModels, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared, readWeaponAudioClip,
};
