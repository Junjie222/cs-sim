const { constants, createReadStream } = require('node:fs');
const { open, readdir, realpath, stat } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { maps, addedFirearms, weaponCodeToSlot, agentCatalog, skinDisplayNames, meleeDisplayNames } = require('./prepared-catalog.cjs');

const directorProject = ['Director'];
const directorPreview = ['.local', 'preview', 'app'];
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

async function optionalWeaponAssets(root, supplemental) {
  const directory = supplemental ? 'source-pov/local' : 'source-pov';
  const source = await inspectFile(root, `${directory}/pov-manifest.json`, 16 * megabyte);
  const manifest = parseLocalJson(await readBoundedFile(source));
  if (manifest?.schema !== 'mvm-pov-rigs-1' || !Array.isArray(manifest.weapons)) return [];
  const files = new Map();
  for (const { code, material, optics, suppressed } of addedFirearms.filter(gun => Boolean(gun.supplemental) === supplemental)) {
    const gun = manifest.weapons.find(gun => gun?.code === code);
    const texture = gun?.materials?.find(row => row.name === material)?.base_color?.file;
    if (gun?.rig?.file !== `weapons/${code}.glb` || texture !== `weapons/${code}-${material}.png`) continue;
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
    const group = await Promise.all(expected.map(([file, limit]) => inspectFile(root, `${directory}/${file}`, limit))).catch(() => []);
    for (const file of group) files.set(file.relativePath, file);
  }
  if (supplemental && files.size) {
    const bank = await inspectFile(root, `${directory}/pov-animations.bin`, 192 * megabyte);
    return [source, bank, ...files.values()];
  }
  return [...files.values()];
}

async function locatePack(documents) {
  try {
    const checkout = await exactPath(path.join(await realpath(documents), ...directorProject));
    const root = await exactPath(path.join(checkout, ...directorPreview));
    const packs = await exactPath(path.join(root, 'packs'));
    const versions = (await readdir(packs, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && /^haven-\d{8}$/.test(entry.name))
      .map(entry => entry.name)
      .sort()
      .reverse();
    for (const version of versions) {
      const directory = `packs/${version}/maps/Triad`;
      const scene = await inspectFile(root, `${directory}/scene.glb`, 256 * megabyte).catch(() => null);
      if (!scene) continue;

      const weaponAssets = await Promise.all(weaponFiles.map(([relativePath, limit]) => inspectFile(root, relativePath, limit)));
      const optionalAssets = await Promise.all([
        inspectFile(root, `${directory}/haven.scene.json`, megabyte).catch(() => null),
        inspectFile(root, animationsFile, 192 * megabyte).catch(() => null),
        inspectFile(root, fireflyFile, 64 * megabyte).catch(() => null),
        inspectFile(checkout, havenStoneFile, 16 * megabyte)
          .then(file => ({ ...file, relativePath: havenStoneTransferName }))
          .catch(() => null),
      ]);
      const pairedAssets = await Promise.all([butterflyCombFiles, firstPersonHandFiles, ...extraWeaponFiles].map(group =>
        Promise.all(group.map(([relativePath, limit]) => inspectFile(root, relativePath, limit))).catch(() => [])));
      const expansion = await Promise.all([false, true].map(supplemental => optionalWeaponAssets(root, supplemental).catch(() => [])));
      return { root, files: [scene, ...weaponAssets, ...optionalAssets.filter(Boolean), ...pairedAssets.flat(), ...expansion.flat()] };
    }
  } catch {
    // The detected shortcut is optional. Users can select a different prepared folder.
  }
  return null;
}

async function findAdditionalMap(root, map) {
  const scene = await inspectFile(root, `${map.directory}/scene.glb`, 256 * megabyte);
  const { manifest } = await readMapManifest(root, scene.relativePath, map);
  return { scene, manifest };
}

async function directorCheckoutRoot(documents) {
  return exactPath(path.join(await realpath(documents), ...directorProject));
}

async function directorAssetRoot(documents) {
  return exactPath(path.join(await directorCheckoutRoot(documents), ...directorPreview));
}

async function listDirectorMaps(documents) {
  const [checkout, root] = await Promise.all([
    directorCheckoutRoot(documents).catch(() => null),
    directorAssetRoot(documents).catch(() => null),
  ]);
  if (!checkout && !root) return [];
  const choices = await Promise.all(maps.filter(map => map.directory).map(async map => {
    const base = map.fromCheckout ? checkout : root;
    if (!base) return null;
    const found = await findAdditionalMap(base, map).catch(() => null);
    return found ? map.id : null;
  }));
  return choices.filter(Boolean);
}

async function readDirectorMap(documents, id) {
  const map = maps.find(row => row.directory && row.id === id);
  if (!map) throw new Error('Choose a supported prepared map.');
  const base = map.fromCheckout ? await directorCheckoutRoot(documents) : await directorAssetRoot(documents);
  const located = await findAdditionalMap(base, map);
  const scene = await readBoundedFile(located.scene);
  const layers = await readPreparedMapLayers(base, scene, map, located.manifest);
  return [scene, ...layers];
}

async function findDirectorPack(documents) {
  return (await locatePack(documents))?.root ?? null;
}

async function findDirectorExecutable(documents) {
  const root = await realpath(documents);
  const preview = path.join(root, ...directorProject, ...directorPreview);
  return (await inspectFile(preview, 'Director.exe', 128 * megabyte)).filename;
}

function sameFile(expected, current) {
  return current.isFile() && expected.dev === current.dev && expected.ino === current.ino
    && expected.size === current.size && expected.mtimeNs === current.mtimeNs;
}

async function directorHasActorPov(executable) {
  if (!executable) return false;
  try {
    const dll = await inspectFile(path.dirname(executable), 'Director.dll', 64 * megabyte);
    const { bytes } = await readBoundedFile(dll);
    const metadata = Buffer.from(bytes);
    return metadata.includes('ActorPovAt\0') && metadata.includes('ActorAirborne\0')
      && metadata.includes('ActorMotionTrack\0') && metadata.includes('ActorShotTracer\0');
  } catch { return false; }
}

async function readBoundedFile({ filename, relativePath, info }) {
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const changed = () => new Error(`The prepared file changed during loading: ${relativePath}. Try again.`);
    if (!sameFile(info, await handle.stat({ bigint: true }))) throw changed();
    const buffer = new Uint8Array(Number(info.size));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) throw changed();
      offset += bytesRead;
    }
    if (!sameFile(info, await handle.stat({ bigint: true }))) throw changed();
    return { relativePath, bytes: buffer.buffer };
  } finally {
    await handle.close();
  }
}

function sha256(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

function parseLocalJson({ bytes }) {
  return JSON.parse(Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/, ''));
}

async function readMapManifest(root, scenePath, map, suppliedManifest) {
  const mapDirectory = path.posix.dirname(scenePath);
  const read = async (file, limit) => readBoundedFile(await inspectFile(root, `${mapDirectory}/${file}`, limit));
  const manifest = suppliedManifest ?? parseLocalJson(await read('map-manifest.json', 256 * 1024));
  if (manifest?.schema !== 'mvm-map-pack-1' || manifest.codename !== map.code || manifest.name !== (map.manifestName ?? map.name) ||
      manifest.scene?.file !== 'scene.glb' || !/^[0-9a-f]{64}$/.test(manifest.scene.sha256)) throw new Error(`Invalid ${map.name} map pack.`);
  return { manifest, read };
}

async function readPreparedMapLayers(root, scene, map = maps[0], suppliedManifest) {
  const { manifest, read } = await readMapManifest(root, scene.relativePath, map, suppliedManifest);
  const sceneHash = sha256(scene.bytes);
  if (manifest.scene.sha256 !== sceneHash) throw new Error(`The prepared ${map.name} scene does not match its manifest.`);
  const isHaven = map === maps[0];
  const fog = manifest.layers?.fog;
  const sun = manifest.layers?.sun?.sun;
  const sky = manifest.layers?.sky_dome;
  const [colors, skyAssets, fogAsset, emissive, sunAsset] = await Promise.all([
    readColourLayer(read, manifest.layers?.colour, sceneHash).catch(() => []),
    readSkyLayer(read, sky, isHaven).catch(() => []),
    readPinnedLayer(read, fog, isHaven ? fogFile : /^source-fog\/[A-Za-z0-9_.-]+\.json$/).catch(() => []),
    readEmissiveLayer(read, manifest.layers?.emissive).catch(() => []),
    readPinnedLayer(read, sun, isHaven ? sunFile : /^source-lighting\/[A-Za-z0-9_.-]+\.json$/).catch(() => []),
  ]);
  return [...colors, ...skyAssets, ...fogAsset, ...emissive, ...sunAsset];
}

async function readPinnedLayer(read, layer, fileName) {
  if (typeof layer?.file !== 'string' || (typeof fileName === 'string' ? layer.file !== fileName : !fileName.test(layer.file))) return [];
  const file = await read(layer.file, 32 * 1024);
  return sha256(file.bytes) === layer.sha256 ? [file] : [];
}

async function readEmissiveLayer(read, emissive) {
  if (emissive?.file !== emissiveFile) return [];
  const file = await read(emissiveFile, 32 * 1024);
  if (sha256(file.bytes) !== emissive.sha256) return [];
  const { Materials } = parseLocalJson(file);
  if (!Materials || Array.isArray(Materials) || typeof Materials !== 'object' || Object.keys(Materials).length > 32) return [];
  const masks = new Map();
  let bytes = file.bytes.byteLength;
  for (const { Mode, Mask, MaskSha256 } of Object.values(Materials).filter(Boolean)) {
    if (Mode !== 1 || typeof Mask !== 'string' || !/^[a-z0-9_-]{1,120}-emissive-mask\.png$/i.test(Mask) ||
        typeof MaskSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(MaskSha256) || masks.has(Mask)) continue;
    const mask = await read(`source-emissive/${Mask}`, megabyte).catch(() => null);
    if (!mask || sha256(mask.bytes) !== MaskSha256 || !Buffer.from(mask.bytes).subarray(0, 8).equals(pngSignature)) continue;
    bytes += mask.bytes.byteLength;
    if (bytes > 2 * megabyte) break;
    masks.set(Mask, mask);
  }
  return masks.size ? [file, ...masks.values()] : [];
}

async function readColourLayer(read, colour, sceneHash) {
  if (colour?.file !== colourBindingsFile
    || !Number.isInteger(colour.count) || colour.count < 1 || colour.count > 256) return [];

  const bindingsFile = await read(colourBindingsFile, 512 * 1024);
  if (sha256(bindingsFile.bytes) !== colour.sha256) return [];
  const bindings = parseLocalJson(bindingsFile);
  if (bindings?.SceneSha256 !== sceneHash
    || !Array.isArray(bindings.Bindings) || bindings.Bindings.length !== colour.count) return [];

  const textures = [];
  const seen = new Set();
  let totalBytes = bindingsFile.bytes.byteLength;
  for (const binding of bindings.Bindings) {
    const { File, Sha256, EffectiveBlendMode } = binding ?? {};
    if (EffectiveBlendMode !== 0 || typeof File !== 'string' || typeof Sha256 !== 'string'
      || !/^[a-f0-9]{64}$/.test(Sha256) || !/^[a-f0-9]{12}-[A-Za-z0-9_-][A-Za-z0-9_.-]{0,150}\.png$/.test(File)
      || !File.startsWith(`${Sha256.slice(0, 12)}-`) || seen.has(File)) continue;
    const file = await read(`source-colour/${File}`, 2 * megabyte).catch(() => null);
    if (!file || sha256(file.bytes) !== Sha256 || !Buffer.from(file.bytes).subarray(0, 8).equals(pngSignature)) continue;
    if (totalBytes + file.bytes.byteLength > 40 * megabyte) break;
    seen.add(File);
    totalBytes += file.bytes.byteLength;
    textures.push(file);
  }
  return textures.length ? [bindingsFile, ...textures] : [];
}

async function readSkyLayer(read, sky, isHaven) {
  const meshPath = sky?.mesh?.file;
  const texturePath = sky?.texture?.file;
  if (isHaven ? meshPath !== skyMeshFile || texturePath !== skyTextureFile :
    !/^sky\/(?:part-[0-9]{3}\/)?[A-Za-z0-9_-]+\.glb$/.test(meshPath ?? '') ||
    !/^sky\/(?:part-[0-9]{3}\/)?[A-Za-z0-9_-]+\.png$/.test(texturePath ?? '')) return [];
  const [mesh, texture] = await Promise.all([read(meshPath, 2 * megabyte), read(texturePath, 2 * megabyte)]);
  if (sha256(mesh.bytes) !== sky.mesh.sha256 || sha256(texture.bytes) !== sky.texture.sha256 ||
      Buffer.from(mesh.bytes).subarray(0, 4).toString() !== 'glTF' ||
      !Buffer.from(texture.bytes).subarray(0, 8).equals(pngSignature)) return [];
  return [mesh, texture];
}

async function readDirectorPack(documents) {
  const pack = await locatePack(documents);
  if (!pack) throw new Error('Could not find a complete prepared Director pack.');
  const files = [];
  for (const item of pack.files) files.push(await readBoundedFile(item));
  const mapLayers = await readPreparedMapLayers(pack.root, files[0]).catch(() => []);
  return [...files, ...mapLayers];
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

async function meleeLibraryRoot(documents) {
  return exactPath(path.join(await realpath(documents), 'cs-sim', 'melee'));
}

async function listDirectorCosmetics(documents) {
  const [base, melee] = await Promise.all([
    directorAssetRoot(documents).then(root => listCosmeticsAt(root, false)).catch(() => ({ skins: [], agents: [] })),
    meleeLibraryRoot(documents).then(root => listCosmeticsAt(root, true)).catch(() => ({ skins: [] })),
  ]);
  return { skins: [...base.skins, ...melee.skins], agents: base.agents };
}

async function listCosmeticsAt(root, supplemental) {
  const [cosManifest, povManifest] = await Promise.all([
    inspectFile(root, 'source-cosmetics/cosmetic-manifest.json', 32 * megabyte).then(readBoundedFile).then(parseLocalJson).catch(() => null),
    supplemental ? null : inspectFile(root, 'source-pov/pov-manifest.json', 16 * megabyte).then(readBoundedFile).then(parseLocalJson).catch(() => null),
  ]);

  const skins = [];
  const seenLabels = new Set();
  const routes = new Map((povManifest?.native_clip_routes ?? []).map(r => [`${r.weapon_code}:${r.variant_key}`, r]));
  if (cosManifest?.schema === 'mvm-cosmetic-rigs-1' && Array.isArray(cosManifest.variants)) {
    for (const variant of cosManifest.variants) {
      const slot = weaponCodeToSlot[variant?.weapon_code];
      if (!Number.isInteger(slot) || typeof variant.key !== 'string' || !/^[a-f0-9]{16,32}$/.test(variant.key)) continue;
      if (supplemental && variant.weapon_code !== 'Melee') continue;
      if (!safeCosmeticPath(variant.rig?.file, '.glb')) continue;
      const matFiles = (variant.materials ?? [])
        .map(mat => ({ name: mat?.name, file: pickCosmeticDiffuse(mat?.textures) }))
        .filter(row => typeof row.name === 'string' && safeCosmeticPath(row.file, '.png'));
      if (!matFiles.length) continue;
      if (variant.weapon_code === 'Melee') {
        const files = [[`source-cosmetics/${variant.rig.file}`, 64 * megabyte],
          ...matFiles.map(row => [`source-cosmetics/${row.file}`, 16 * megabyte])];
        if (supplemental) files.push([`source-pov/${variant.key}/pov-manifest.json`, megabyte], [`source-pov/${variant.key}/pov-animations.bin`, 32 * megabyte]);
        const available = await Promise.all(files.map(([file, limit]) => inspectFile(root, file, limit))).catch(() => null);
        if (!available) continue;
      }
      const name = skinLabelFromTuple(variant.source_tuple, variant.weapon_code);
      const dedupeKey = `${slot}:${name}`;
      if (seenLabels.has(dedupeKey)) continue;
      seenLabels.add(dedupeKey);
      const hasRoute = supplemental || routes.has(`${variant.weapon_code}:${variant.key}`);
      skins.push({
        key: supplemental ? `melee:${variant.key}` : variant.key,
        slot,
        weaponCode: variant.weapon_code,
        name,
        hasRoute,
        melee: variant.weapon_code === 'Melee',
      });
    }
  }

  const agents = [];
  if (povManifest?.schema === 'mvm-pov-rigs-1' && Array.isArray(povManifest.agents)) {
    for (const entry of povManifest.agents) {
      const meta = agentCatalog.find(item => item.code === entry?.code);
      if (!meta || typeof entry?.rig?.file !== 'string' || !/^agents\/[A-Za-z0-9_-]+\.glb$/.test(entry.rig.file)) continue;
      const valid = await inspectFile(root, `source-pov/${entry.rig.file}`, 64 * megabyte).then(() => true).catch(() => false);
      if (valid) agents.push(meta);
    }
  }

  return { skins, agents };
}

const cosmeticRouteMap = [
  ['idle', ['idle']],
  ['equip', ['equip', 'fast_equip']],
  ['fire', ['attack1', 'fire']],
  ['secondary', ['attack_alt', 'fire_alt']],
  ['reload', ['reload']],
  ['inspect', ['inspect']],
];
const cosmeticClipStates = new Set(['equip', 'fire', 'secondary', 'reload', 'inspect']);

async function readCosmeticClipSlices(root, povDirectory, manifest, weaponCode, route) {
  if (!manifest || !Array.isArray(manifest.clips)) return null;
  const binInfo = await inspectFile(root, `${povDirectory}/pov-animations.bin`, 192 * megabyte).catch(() => null);
  if (!binInfo) return null;
  const binSize = Number(binInfo.info.size);
  if (binSize < 16 || binSize % 4) return null;
  if (manifest.animation_binary?.bytes !== undefined && manifest.animation_binary.bytes !== binSize) return null;

  const available = manifest.clips;
  const stockInspect = available.find(clip => clip?.target === 'arms' && clip.weapon === weaponCode &&
    typeof clip.source_path === 'string' && clip.source_path.endsWith(`/S0/1P/Anims/FP_Core_${weaponCode}_S0_Inspect.uasset`));
  const routeEntries = route ? cosmeticRouteMap.flatMap(([state, sourceStates]) =>
    ['arms', 'gun'].flatMap(target => {
      const targetPrefs = target === 'gun' ? ['gun', 'gun_core'] : ['arms'];
      for (const sourceState of sourceStates) {
        for (const routeTarget of targetPrefs) {
          const name = route[sourceState]?.[routeTarget];
          if (typeof name !== 'string') continue;
          const entry = available.find(clip => clip?.target === routeTarget && clip.weapon === weaponCode && clip.name === name);
          if (entry) return [{ ...entry, state, target }];
        }
      }
      return [];
    })) : [];
  const candidates = route
    ? [...routeEntries, ...(weaponCode === 'Melee' ? [] : available), ...(stockInspect ? [{ ...stockInspect, state: 'inspect' }] : [])]
    : [...available, ...(stockInspect ? [{ ...stockInspect, state: 'inspect' }] : [])];

  const chosen = [];
  const seen = new Set();
  for (const entry of candidates) {
    if (!entry || entry.weapon !== weaponCode) continue;
    const { target, state, frames, rate, length, bones, keyed, reliable, byte_offset: start } = entry;
    const key = `${state}:${target}`;
    if (seen.has(key) || (!cosmeticClipStates.has(state) && key !== 'idle:arms') || !['arms', 'gun'].includes(target)) continue;
    if (!Array.isArray(bones) || !bones.length || bones.length > 256 || !Number.isSafeInteger(frames) || frames < 1 || frames > 8192) continue;
    const size = frames * bones.length * 40;
    if (size <= 0 || size > 4 * megabyte || !Number.isSafeInteger(start) || start < 16 || start % 4 || start + size > binSize) continue;
    seen.add(key);
    chosen.push({ target, state, frames, rate, length, bones, keyed, reliable, start, size });
  }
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
  const rigInfo = await inspectFile(root, `source-cosmetics/${variant.rig.file}`, 64 * megabyte);
  const model = await readBoundedFile(rigInfo);

  const materials = [];
  const loadedTextures = new Map();
  async function loadCosmeticPng(relFile) {
    if (!safeCosmeticPath(relFile, '.png')) return null;
    if (!loadedTextures.has(relFile)) {
      const info = await inspectFile(root, `source-cosmetics/${relFile}`, 16 * megabyte).catch(() => null);
      loadedTextures.set(relFile, info ? await readBoundedFile(info) : null);
    }
    return loadedTextures.get(relFile);
  }

  for (const mat of variant.materials ?? []) {
    const file = pickCosmeticDiffuse(mat?.textures);
    const texture = await loadCosmeticPng(file);
    if (texture && typeof mat?.name === 'string') materials.push({ name: mat.name, bytes: texture.bytes });
  }
  if (!materials.length) throw new Error('The selected skin is missing its prepared textures.');

  const attachments = [];
  const allowedSockets = new Set(['Magazine_Main', 'Magazine_Extra', 'Reflex', 'MuzzlePoint', 'L_WeaponPointSocket']);
  for (const attachment of variant.attachments ?? []) {
    if (!allowedSockets.has(attachment?.socket) || !safeCosmeticPath(attachment?.rig?.file, '.glb')) continue;
    const attInfo = await inspectFile(root, `source-cosmetics/${attachment.rig.file}`, 32 * megabyte).catch(() => null);
    if (!attInfo) continue;
    const attModel = await readBoundedFile(attInfo);
    const attMats = [];
    for (const mat of attachment.materials ?? []) {
      const file = pickCosmeticDiffuse(mat?.textures);
      const texture = await loadCosmeticPng(file);
      if (texture && typeof mat?.name === 'string') attMats.push({ name: mat.name, bytes: texture.bytes });
    }
    attachments.push({ socket: attachment.socket, rootBone: attachment.root_bone ?? null, bytes: attModel.bytes, materials: attMats });
  }

  const route = (povManifest?.native_clip_routes ?? []).find(r => r?.weapon_code === variant.weapon_code && r?.variant_key === key)?.states ?? null;
  const clipSlices = await readCosmeticClipSlices(root, povDirectory, povManifest, variant.weapon_code, route).catch(() => null);
  return {
    key: selection,
    slot,
    weaponCode: variant.weapon_code,
    name: skinLabelFromTuple(variant.source_tuple, variant.weapon_code),
    model: model.bytes,
    materials,
    attachments,
    route,
    ...(clipSlices && { clipSlices }),
    ...(supplemental && { animationManifest: povManifest,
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
        ['crouch', ['TP_Core_CrouchIdle_LB', 'TP_Core_CrouchPose']],
        ['death', ['TP_Core_Death_Body_Front_SM']],
        ['deathHead', ['TP_Core_Death_Head_Front_SM']],
        ['deathHeadAlt', ['TP_Core_Death_Headshot01']],
        ['deathLeg', ['TP_Core_Death_Leg_Front_LG']],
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
              clip = meta.clips.find(entry => entry?.name === candidate);
              if (clip) break;
            }
            if (!clip || !Number.isSafeInteger(clip.byteOffset) || !Number.isSafeInteger(clip.byteLength) ||
                clip.byteOffset < 32 || clip.byteLength <= 0 || clip.byteLength > 1024 ** 2 ||
                clip.byteOffset + clip.byteLength > Number(binInfo.info.size)) continue;
            totalBytes += clip.byteLength;
            if (totalBytes > 4 * megabyte) break;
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

const vrfHashCache = new Map();
const MAX_VRF_BYTES = 256 * megabyte;

async function detectVrfMapCode(filename) {
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 64 || info.size > MAX_VRF_BYTES) return null;
    const len = Math.min(65536, info.size);
    const buf = Buffer.alloc(len);
    const { bytesRead } = await handle.read(buf, 0, len, 0);
    const header = buf.subarray(0, bytesRead).toString('latin1');
    const pathMatch = header.match(/\/Game\/Maps\/([A-Za-z0-9_]+)\/[A-Za-z0-9_]+/i);
    if (pathMatch) return pathMatch[1];
    const codeMatch = header.match(/\b(Triad|Duality|Rook|Jam|Plummet|Ascent|Bonsai|Foxtrot|Canyon|Pitt|Huron|Infinity)\b/);
    return codeMatch ? codeMatch[1] : null;
  } finally {
    await handle.close();
  }
}

async function hashFileStreaming(filename, info) {
  const key = `${filename.toLowerCase()}|${info.size}|${info.mtimeMs}`;
  if (vrfHashCache.has(key)) return vrfHashCache.get(key);
  const digest = await new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filename);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
  vrfHashCache.set(key, digest);
  return digest;
}

async function collectVrfCandidates(dir, maxDepth, out = []) {
  if (maxDepth < 0) return out;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.vrf')) {
      out.push(full);
    } else if (entry.isDirectory() && maxDepth > 0) {
      await collectVrfCandidates(full, maxDepth - 1, out);
    }
  }
  return out;
}

async function inspectLocalVrfDemo(filePath) {
  if (typeof filePath !== 'string' || !filePath || filePath.length > 1024 ||
      !path.isAbsolute(filePath) || filePath.startsWith('\\\\') ||
      path.extname(filePath).toLowerCase() !== '.vrf') {
    throw new Error('Choose a local Valorant .vrf replay file.');
  }
  const resolved = await exactPath(filePath);
  const info = await stat(resolved);
  if (!info.isFile() || info.size < 64 || info.size > MAX_VRF_BYTES) {
    throw new Error('The selected .vrf replay file is empty or exceeds 256 MiB.');
  }
  const mapCode = await detectVrfMapCode(resolved);
  const sha256 = await hashFileStreaming(resolved, info);
  return { path: resolved, sha256, mapCode: mapCode ?? '', filename: path.basename(resolved) };
}

async function findDirectorMapDemo(documents, appData, mapCode) {
  const target = typeof mapCode === 'string' ? mapCode.trim().toLowerCase() : '';
  const roots = [];
  const previewRoot = await directorAssetRoot(documents).catch(() => null);
  if (previewRoot) roots.push({ dir: path.join(previewRoot, 'packs'), depth: 4, source: 'Director pack' });
  if (typeof appData === 'string' && appData) {
    roots.push({
      dir: path.join(path.dirname(appData), 'Local', 'VALORANT', 'Saved', 'Demos'),
      depth: 1,
      source: 'VALORANT Saved Demos',
    });
  }

  const seenPaths = new Set();
  const available = [];
  for (const root of roots) {
    const files = await collectVrfCandidates(root.dir, root.depth);
    for (const file of files) {
      const key = path.normalize(file).toLowerCase();
      if (seenPaths.has(key)) continue;
      seenPaths.add(key);
      try {
        const resolved = await exactPath(file);
        const info = await stat(resolved);
        if (!info.isFile() || info.size < 64 || info.size > MAX_VRF_BYTES) continue;
        const detected = await detectVrfMapCode(resolved);
        if (!detected) continue;
        if (target && detected.toLowerCase() === target) {
          const sha256 = await hashFileStreaming(resolved, info);
          return {
            found: true,
            mapCode: detected,
            sha256,
            path: resolved,
            source: root.source,
            filename: path.basename(resolved),
          };
        }
        available.push({ mapCode: detected, path: resolved, source: root.source });
      } catch {
        // Skip unreadable or symlinked files
      }
    }
  }
  return { found: false, mapCode, availableMaps: [...new Set(available.map(row => row.mapCode))] };
}

module.exports = {
  directorHasActorPov, findDirectorExecutable, findDirectorMapDemo, findDirectorPack, inspectLocalVrfDemo,
  listDirectorCosmetics, listDirectorMaps, listDirectorPlayers,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared,
};
