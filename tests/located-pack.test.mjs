import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileStillMatches, findDirectorPack, flushHashCache, locateDirectorMapArmory, listDirectorMaps, listOtherMaps, listDirectorCosmetics, listWeaponAudio, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorMapModels, readDirectorPack, readWeaponAudioClip, useHashCache } from '../src/located-pack.cjs';

import prepared from '../src/prepared-catalog.cjs';

const project = ['projects', 'weapon-pack'];
const parts = [...project, '.local', 'preview', 'app'];
const weaponPaths = [
  'source-pov/pov-manifest.json',
  'source-pov/weapons/AK.glb',
  'source-pov/weapons/AK-AK_S0_MI.png',
  'source-pov/attachments/GN_AK_Magazine_S0_Staticmesh.glb',
  'source-pov/attachments/GN_AK_Magazine_S0_Staticmesh-AK_S0_MI.png',
  'source-pov/weapons/Revolver.glb',
  'source-pov/weapons/Revolver-Revolver_S0_MI.png',
];

async function fixture(t) {
  const documents = await mkdtemp(path.join(os.tmpdir(), 'vsource-locator-'));
  t.after(() => rm(documents, { recursive: true, force: true }));
  const root = path.join(documents, ...parts);
  await put(path.join(documents, 'Valorant-Source'), 'weapon-project.json', JSON.stringify({ project: project.join('/') }));
  return { documents, root };
}

async function put(root, relativePath, data = relativePath) {
  const filename = path.join(root, ...relativePath.split('/'));
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(filename, data);
}

test('Mirage transfers only verified weapons, first-person rigs, team models, baked lighting and its sky', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'map');
  await put(root, 'source-armory/slot-0.glb', 'ak');
  await put(root, 'source-armory/slot-0-pov.glb', 'ak pov');
  await put(root, 'source-armory/slot-12.glb', 'changed knife');
  await put(root, 'source-teams/t.glb', 't rig');
  await put(root, 'source-teams/ct.glb', 'changed ct rig');
  await put(root, 'source-lighting/irradiance.png', 'old lightmap');
  await put(root, 'source-lighting/baked-irradiance.png', 'lightmap');
  await put(root, 'source-sky/sky-panorama.png', 'sky');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('map')},
    layers: {irradiance: {file: 'source-lighting/irradiance.png', sha256: hash('old lightmap')},
      baked_lighting: {file: 'source-lighting/baked-irradiance.png', sha256: hash('lightmap')},
      sky_panorama: {file: 'source-sky/sky-panorama.png', sha256: hash('sky')}},
    teamModels: {
      t: {file: 'source-teams/t.glb', sha256: hash('t rig')},
      ct: {file: 'source-teams/ct.glb', sha256: hash('ct rig')},
    },
    armory: [{slot: 0, name: 'AK-47', file: 'source-armory/slot-0.glb', sha256: hash('ak'),
      firstPerson: {file: 'source-armory/slot-0-pov.glb', sha256: hash('ak pov')}},
      {slot: 12, name: 'Karambit', file: 'source-armory/slot-12.glb', sha256: hash('knife')},
      {slot: 1, name: 'Outside', file: '../outside.glb', sha256: hash('outside')}] }));
  assert.ok((await listDirectorMaps(documents)).includes('local-mirage'));
  const records = await readDirectorMap(documents, 'local-mirage');
  assert.deepEqual(records.filter(record => record.weaponSlot != null).map(({weaponSlot, weaponName}) => [weaponSlot, weaponName]), [[0, 'AK-47']]);
  assert.deepEqual(records.flatMap(record => record.weaponPovSlot == null ? [] : [record.weaponPovSlot]), [0]);
  assert.deepEqual(records.flatMap(record => record.teamModel ? [record.teamModel] : []), ['t']);
  assert.ok(records.some(record => record.relativePath.endsWith('/source-lighting/baked-irradiance.png')));
  assert.ok(records.some(record => record.relativePath.endsWith('/source-sky/sky-panorama.png')));
  // The older irradiance layer never lined up with the exported UVs and is not transferred.
  assert.ok(!records.some(record => record.relativePath.endsWith('/source-lighting/irradiance.png')));
});

test('CS maps leave the old baked-lighting atlas unread when the CS2-fidelity layers and environment can replace it', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_nuke');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'map');
  await put(root, 'source-lighting/baked-irradiance.png', 'lightmap');
  await put(root, 'source-baked-lighting/baked-sun-shadow.png', 'shadow');
  await put(root, 'source-baked-lighting/baked-irradiance-rgbm.png', 'rgbm');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Nuke', codename: 'de_nuke',
    scene: {file: 'scene.glb', sha256: hash('map')},
    layers: {baked_lighting: {file: 'source-lighting/baked-irradiance.png', sha256: hash('lightmap')}}}));
  const descriptor = shadowSha => JSON.stringify({schema: 'strafe-cs-baked-lighting-1', codename: 'de_nuke', scene: hash('map'),
    shadow: {file: 'source-baked-lighting/baked-sun-shadow.png', sha256: shadowSha, width: 8192, channel: 0, convention: 'occlusion'},
    irradiance: {file: 'source-baked-lighting/baked-irradiance-rgbm.png', sha256: hash('rgbm'), width: 4096, encoding: 'rgbm', range: 16}});
  await put(root, 'source-baked-lighting/baked-lighting.json', descriptor(hash('shadow')));
  const names = records => records.map(record => record.relativePath.split('/').slice(-2).join('/'));
  const atlas = 'source-lighting/baked-irradiance.png';

  // No environment layer: the renderer falls back to the atlas, so it is read.
  assert.ok(names(await readDirectorMap(documents, 'local-nuke', { armorySlots: [] })).includes(atlas));

  await put(root, 'source-environment/environment.json', JSON.stringify({schema: 'strafe-cs-environment-1', codename: 'de_nuke'}));
  const layered = names(await readDirectorMap(documents, 'local-nuke', { armorySlots: [] }));
  assert.ok(layered.includes('source-baked-lighting/baked-sun-shadow.png'));
  assert.ok(layered.includes('source-baked-lighting/baked-irradiance-rgbm.png'));
  assert.ok(!layered.includes(atlas));
  // The A/B switch asks for the atlas explicitly.
  assert.ok(names(await readDirectorMap(documents, 'local-nuke', { armorySlots: [], lightmap: 'atlas' })).includes(atlas));

  // A layer that fails its hash leaves the set incomplete, so the atlas is read again.
  await put(root, 'source-baked-lighting/baked-lighting.json', descriptor(hash('other shadow')));
  const broken = names(await readDirectorMap(documents, 'local-nuke', { armorySlots: [] }));
  assert.ok(!broken.includes('source-baked-lighting/baked-sun-shadow.png'));
  assert.ok(broken.includes(atlas));
});

test('CS maps read their stationary lights with the CS2-fidelity layers, pinned to the scene and by sha256', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_nuke');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'map');
  await put(root, 'source-baked-lighting/baked-sun-shadow.png', 'shadow');
  await put(root, 'source-baked-lighting/baked-irradiance-rgbm.png', 'rgbm');
  await put(root, 'source-baked-lighting/stationary-shadows.png', 'lamp shadows');
  await put(root, 'source-baked-lighting/stationary-cookies.png', 'cookies');
  await put(root, 'source-environment/environment.json', JSON.stringify({schema: 'strafe-cs-environment-1', codename: 'de_nuke'}));
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Nuke', codename: 'de_nuke',
    scene: {file: 'scene.glb', sha256: hash('map')}}));
  await put(root, 'source-baked-lighting/baked-lighting.json', JSON.stringify({schema: 'strafe-cs-baked-lighting-1', codename: 'de_nuke',
    scene: hash('map'),
    shadow: {file: 'source-baked-lighting/baked-sun-shadow.png', sha256: hash('shadow'), width: 8192, channel: 0, convention: 'occlusion'},
    irradiance: {file: 'source-baked-lighting/baked-irradiance-rgbm.png', sha256: hash('rgbm'), width: 4096, encoding: 'rgbm', range: 16}}));
  const lamps = (scene, shadowSha, cookieSha) => JSON.stringify({schema: 'strafe-cs-stationary-lights-1', codename: 'de_nuke', scene,
    shadows: {file: 'source-baked-lighting/stationary-shadows.png', sha256: shadowSha, width: 4096, convention: 'occlusion'},
    cookies: {file: 'source-baked-lighting/stationary-cookies.png', sha256: cookieSha, tiles: 1}, lights: []});
  const names = records => records.map(record => record.relativePath.split('/').slice(-2).join('/'));
  const read = () => readDirectorMap(documents, 'local-nuke', { armorySlots: [] }).then(names);

  await put(root, 'source-baked-lighting/stationary-lights.json', lamps(hash('map'), hash('lamp shadows'), hash('cookies')));
  const all = await read();
  for (const name of ['stationary-lights.json', 'stationary-shadows.png', 'stationary-cookies.png']) {
    assert.ok(all.includes(`source-baked-lighting/${name}`), name);
  }
  // A cookie atlas that fails its hash is dropped alone; the lights fall back to their soft edges.
  await put(root, 'source-baked-lighting/stationary-lights.json', lamps(hash('map'), hash('lamp shadows'), hash('other')));
  const noCookies = await read();
  assert.ok(noCookies.includes('source-baked-lighting/stationary-shadows.png'));
  assert.ok(!noCookies.includes('source-baked-lighting/stationary-cookies.png'));
  // Shadows that fail their hash, or a descriptor for another scene, drop the lights.
  await put(root, 'source-baked-lighting/stationary-lights.json', lamps(hash('map'), hash('other'), hash('cookies')));
  assert.ok(!(await read()).some(name => name.includes('stationary')));
  await put(root, 'source-baked-lighting/stationary-lights.json', lamps(hash('other map'), hash('lamp shadows'), hash('cookies')));
  assert.ok(!(await read()).some(name => name.includes('stationary')));
});

test('Mirage defers armory slots that are not requested and reads them later on their own', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'map');
  const armory = [];
  for (const [slot, name] of [[0, 'AK-47'], [1, 'Glock-18'], [12, 'Knife'], [32, 'M4A4']]) {
    await put(root, `source-armory/slot-${slot}.glb`, name);
    await put(root, `source-armory/slot-${slot}-pov.glb`, name + ' pov');
    armory.push({slot, name, file: `source-armory/slot-${slot}.glb`, sha256: hash(name),
      firstPerson: {file: `source-armory/slot-${slot}-pov.glb`, sha256: hash(name + ' pov')}});
  }
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('map')}, armory}));
  const slotsOf = records => records.flatMap(record => record.weaponSlot == null ? [] : [record.weaponSlot]);
  const povsOf = records => records.flatMap(record => record.weaponPovSlot == null ? [] : [record.weaponPovSlot]);

  const mapOnly = await readDirectorMap(documents, 'local-mirage', { armorySlots: [], lightmap: false });
  assert.deepEqual(slotsOf(mapOnly), []);
  assert.deepEqual(povsOf(mapOnly), []);
  const inventory = mapOnly.find(record => record.relativePath.endsWith('/armory-index.json'));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(inventory.bytes)), [[0, 'AK-47'], [1, 'Glock-18'], [12, 'Knife'], [32, 'M4A4']]);

  const initial = await readDirectorMap(documents, 'local-mirage', { armorySlots: [0, 12] });
  assert.deepEqual(slotsOf(initial), [0, 12]);
  assert.deepEqual(povsOf(initial), [0, 12]);
  assert.ok(initial.some(record => record.relativePath.endsWith('/scene.glb')));

  const rest = await readDirectorMapArmory(documents, 'local-mirage', [1, 32]);
  assert.deepEqual(slotsOf(rest), [1, 32]);
  assert.deepEqual(povsOf(rest), [1, 32]);
  assert.equal(rest.some(record => record.relativePath.endsWith('/scene.glb')), false);
  assert.deepEqual(rest.find(record => record.weaponSlot === 32).weaponName, 'M4A4');
  assert.ok(rest.every(record => record.bytes && !record.filename && !record.info));

  assert.deepEqual(slotsOf(await readDirectorMap(documents, 'local-mirage')), [0, 1, 12, 32]);
  await assert.rejects(readDirectorMapArmory(documents, '../x', [0]), /supported prepared map/);
});

test('armory weapons can be located without their bytes: hash-checked, and only while the file is unchanged', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'map');
  await put(root, 'source-armory/slot-0.glb', 'AK-47');
  await put(root, 'source-armory/slot-0-pov.glb', 'AK-47 pov');
  await put(root, 'source-armory/slot-1.glb', 'tampered');
  const armory = [
    { slot: 0, name: 'AK-47', file: 'source-armory/slot-0.glb', sha256: hash('AK-47'),
      firstPerson: { file: 'source-armory/slot-0-pov.glb', sha256: hash('AK-47 pov') } },
    { slot: 1, name: 'Glock-18', file: 'source-armory/slot-1.glb', sha256: hash('Glock-18') },
  ];
  await put(root, 'map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash('map') }, armory }));
  const located = await locateDirectorMapArmory(documents, 'local-mirage', [0, 1]);
  assert.deepEqual(located.map(record => [record.weaponSlot ?? null, record.weaponPovSlot ?? null]), [[0, null], [null, 0]],
    'the file that fails its hash is left out');
  assert.ok(located.every(record => !record.bytes && record.filename && record.info));
  assert.equal(await fileStillMatches(located[0]), true);
  await put(root, 'source-armory/slot-0.glb', 'AK-47 changed');
  assert.equal(await fileStillMatches(located[0]), false);
  await assert.rejects(locateDirectorMapArmory(documents, '../x', [0]), /supported prepared map/);
});

test('a located Counter-Strike scene is verified without its bytes and handed over by URL', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const scene = Buffer.alloc(4 * 1024 ** 2 + 3, 17);
  scene[4 * 1024 ** 2] = 32;
  const sha256 = createHash('sha256').update(scene).digest('hex');
  await put(root, 'scene.glb', scene);
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256}}));

  const located = [];
  const options = { armorySlots: [], locateFile: file => { located.push(file); return `sandbox://studio/pack/${located.length}`; } };
  const [meta] = await readDirectorMap(documents, 'local-mirage', options);
  assert.deepEqual(meta, { relativePath: 'de_mirage/scene.glb', sceneSha256: sha256, size: scene.length, url: 'sandbox://studio/pack/1' });
  assert.equal(located[0].bytes, undefined);
  assert.equal(await fileStillMatches(located[0]), true);

  await truncate(path.join(root, 'scene.glb'), 1);
  assert.equal(await fileStillMatches(located[0]), false, 'a changed scene is no longer served');
  await assert.rejects(readDirectorMap(documents, 'local-mirage', options), /does not match/);
});

test('verified pack hashes persist across launches keyed by file identity', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'cached map');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('cached map')}}));
  const cacheFile = path.join(documents, 'pack-hashes.json');
  useHashCache(cacheFile);
  t.after(() => useHashCache(null));
  await readDirectorMap(documents, 'local-mirage');
  await flushHashCache();
  const saved = JSON.parse(await readFile(cacheFile, 'utf8'));
  assert.equal(saved.version, 1);
  assert.ok(saved.entries.some(([, value]) => value === hash('cached map')));
});

test('Nuke installs as a second Counter-Strike map pack with its own armory and team models', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_nuke');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'nuke map');
  await put(root, 'source-armory/slot-0.glb', 'nuke ak');
  await put(root, 'source-teams/ct.glb', 'nuke ct');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Nuke', codename: 'de_nuke',
    scene: {file: 'scene.glb', sha256: hash('nuke map')},
    teamModels: {ct: {file: 'source-teams/ct.glb', sha256: hash('nuke ct')}},
    armory: [{slot: 0, name: 'AK-47', file: 'source-armory/slot-0.glb', sha256: hash('nuke ak')}]}));
  const nuke = prepared.standardMaps.find(map => map.id === 'local-nuke');
  assert.equal(nuke?.code, 'de_nuke');
  assert.equal(nuke.external, true);
  assert.ok((await listDirectorMaps(documents)).includes('local-nuke'));
  const records = await readDirectorMap(documents, 'local-nuke', { armorySlots: [0] });
  assert.deepEqual(records.flatMap(record => record.weaponSlot == null ? [] : [record.weaponSlot]), [0]);
  assert.deepEqual(records.flatMap(record => record.teamModel ? [record.teamModel] : []), ['ct']);
});

test('reads optional pinned glove layer sidecars beside ct-hands and rejects unpinned or unsafe ones', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const pinned = async (layer, data) => {
    const file = `source-teams/glove-${layer}.glb`;
    await put(root, file, data);
    await put(root, `source-teams/glove-${layer}.json`, JSON.stringify({ file, sha256: hash(data) }));
  };
  await put(root, 'scene.glb', 'map');
  await put(root, 'source-teams/t.glb', 't rig');
  await put(root, 'source-teams/ct-hands.glb', 'ct hands');
  await put(root, 'source-teams/ct-hands.json', JSON.stringify({ file: 'source-teams/ct-hands.glb', sha256: hash('ct hands') }));
  await pinned('slick', 'slick rig');
  await pinned('sporty', 'sporty rig');
  // Rejected sidecars: mismatched hash, wrong file path, oversized descriptor,
  // missing sidecar, missing GLB, and an unknown layer id.
  await put(root, 'source-teams/glove-specialist.glb', 'specialist rig');
  await put(root, 'source-teams/glove-specialist.json', JSON.stringify({ file: 'source-teams/glove-specialist.glb', sha256: hash('other') }));
  await put(root, 'source-teams/glove-handwrap.glb', 'handwrap rig');
  await put(root, 'source-teams/glove-handwrap.json', JSON.stringify({ file: 'source-teams/ct-hands.glb', sha256: hash('ct hands') }));
  await put(root, 'source-teams/glove-motorcycle.glb', 'motorcycle rig');
  await put(root, 'source-teams/glove-motorcycle.json', JSON.stringify({ file: '../ct-hands.glb', sha256: hash('motorcycle rig') }));
  await put(root, 'source-teams/glove-bloodhound.glb', 'bloodhound rig');
  await put(root, 'source-teams/glove-bloodhound.json', ' '.repeat(2000));
  await put(root, 'source-teams/glove-brokenfang.glb', 'brokenfang rig');
  await put(root, 'source-teams/glove-unknown.glb', 'unknown rig');
  await put(root, 'source-teams/glove-unknown.json', JSON.stringify({ file: 'source-teams/glove-unknown.glb', sha256: hash('unknown rig') }));
  await put(root, 'map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash('map') },
    teamModels: { t: { file: 'source-teams/t.glb', sha256: hash('t rig') } } }));

  const load = () => readDirectorMap(documents, 'local-mirage', { armorySlots: [], lightmap: false });
  const records = await load();
  // Existing ct-hands layer and team models are unchanged.
  const ctHands = records.find(record => record.teamModel === 'ct-hands');
  assert.equal(ctHands?.relativePath, 'de_mirage/source-teams/ct-hands.glb');
  assert.equal(Buffer.from(ctHands.bytes).toString(), 'ct hands');
  assert.deepEqual(records.flatMap(record => record.teamModel && record.teamModel !== 'ct-hands' ? [record.teamModel] : []), ['t']);
  const layers = records.filter(record => record.gloveLayer);
  assert.deepEqual(layers.map(record => [record.gloveLayer, record.gloveLayerSha256, record.relativePath, Buffer.from(record.bytes).toString()]).sort(),
    [['slick', hash('slick rig'), 'de_mirage/source-teams/glove-slick.glb', 'slick rig'],
      ['sporty', hash('sporty rig'), 'de_mirage/source-teams/glove-sporty.glb', 'sporty rig']]);

  // An oversized GLB is rejected even when the sidecar pins its hash.
  const oversized = Buffer.alloc(32 * 1024 ** 2 + 1);
  await pinned('slick', oversized);
  assert.deepEqual((await load()).filter(record => record.gloveLayer).map(record => record.gloveLayer), ['sporty']);
});

test('a map read can leave out the shared models a session holds, and they can be read later by name', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const pinned = async (name, data) => {
    await put(root, `source-teams/${name}.glb`, data);
    await put(root, `source-teams/${name}.json`, JSON.stringify({ file: `source-teams/${name}.glb`, sha256: hash(data) }));
  };
  await put(root, 'scene.glb', 'map');
  await put(root, 'source-teams/t.glb', 't rig');
  await put(root, 'source-teams/ct.glb', 'ct rig');
  await pinned('ct-hands', 'ct hands');
  await pinned('glove-slick', 'slick rig');
  await pinned('glove-sporty', 'sporty rig');
  await put(root, 'map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash('map') },
    teamModels: { t: { file: 'source-teams/t.glb', sha256: hash('t rig') }, ct: { file: 'source-teams/ct.glb', sha256: hash('ct rig') } } }));
  const names = records => records.flatMap(record => record.teamModel ?? (record.gloveLayer ? [`glove-${record.gloveLayer}`] : [])).sort();
  const map = teamModels => readDirectorMap(documents, 'local-mirage', { armorySlots: [], lightmap: false, teamModels });
  const every = ['ct', 'ct-hands', 'glove-slick', 'glove-sporty', 't'];

  assert.deepEqual(names(await map(true)), every);
  assert.deepEqual(names(await map(undefined)), every, 'a caller that does not ask gets everything, as before');
  assert.deepEqual(names(await map(false)), []);
  assert.deepEqual(names(await map([])), []);
  assert.deepEqual(names(await map(['t', 'glove-slick'])), ['glove-slick', 't'], 'only what the session is missing is read');

  const later = await readDirectorMapModels(documents, 'local-mirage', ['glove-sporty', 'ct-hands']);
  assert.deepEqual(names(later), ['ct-hands', 'glove-sporty']);
  assert.equal(Buffer.from(later.find(record => record.gloveLayer).bytes).toString(), 'sporty rig');
  // A layer the pack lacks, or a name no pack has, is left out instead of failing the others.
  assert.deepEqual(names(await readDirectorMapModels(documents, 'local-mirage', ['glove-specialist', '../t', 'ct'])), ['ct']);
  await assert.rejects(readDirectorMapModels(documents, 'local-mirage', 'ct'), /Choose the models/);

  // Like a map read, a large model reaches the desktop page as a pack URL and a small one as bytes.
  await pinned('glove-slick', Buffer.alloc(2 * 1024 ** 2, 1));
  const located = await readDirectorMapModels(documents, 'local-mirage', ['ct', 'glove-slick'],
    { locateFile: ({ filename }) => `sandbox://studio/pack/${path.basename(filename)}` });
  assert.deepEqual(located.map(record => [record.teamModel ?? record.gloveLayer, record.url, record.bytes?.byteLength]).sort(),
    [['ct', undefined, 6], ['slick', 'sandbox://studio/pack/glove-slick.glb', undefined]]);

  // A model that no longer matches the pack's hash is not handed out.
  await put(root, 'source-teams/glove-sporty.glb', 'changed rig');
  assert.deepEqual(names(await readDirectorMapModels(documents, 'local-mirage', ['glove-sporty', 't'])), ['t']);
});

test('accepts exactly the seven glove layer contracts and ignores malformed sidecars', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const sidecar = (layer, data, descriptor) => put(root, `source-teams/glove-${layer}.json`,
    JSON.stringify(descriptor ?? { file: `source-teams/glove-${layer}.glb`, sha256: hash(data) }));
  const layerIds = ['slick', 'specialist', 'handwrap', 'motorcycle', 'bloodhound', 'brokenfang', 'sporty'];
  await put(root, 'scene.glb', 'map');
  // No manifest teamModels field is required for the optional glove layers to load.
  await put(root, 'map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash('map') } }));
  for (const layer of layerIds) {
    await put(root, `source-teams/glove-${layer}.glb`, `${layer} rig`);
    await sidecar(layer, `${layer} rig`);
  }
  // Non-contract sidecars beside the valid ones: hardknuckle is ct-hands, unknown ids
  // are ignored, uppercase/short hashes are rejected, and a sidecar may only pin its
  // own exact file under source-teams/.
  await put(root, 'source-teams/glove-hardknuckle.glb', 'hardknuckle rig');
  await sidecar('hardknuckle', 'hardknuckle rig');
  await put(root, 'source-teams/glove-extra.glb', 'extra rig');
  await sidecar('extra', 'extra rig');

  const loadLayers = async () => (await readDirectorMap(documents, 'local-mirage', { armorySlots: [], lightmap: false }))
    .filter(record => record.gloveLayer);
  const all = await loadLayers();
  assert.deepEqual(all.map(record => ({
    layer: record.gloveLayer,
    hash: record.gloveLayerSha256,
    path: record.relativePath,
    bytes: Buffer.from(record.bytes).toString(),
  })).sort((a, b) => a.layer.localeCompare(b.layer)), layerIds.map(layer => ({
    layer,
    hash: hash(`${layer} rig`),
    path: `de_mirage/source-teams/glove-${layer}.glb`,
    bytes: `${layer} rig`,
  })).sort((a, b) => a.layer.localeCompare(b.layer)));

  const before = (await loadLayers()).length;
  for (const [layer, descriptor, glb = `${layer} rig`] of [
    ['specialist', { file: 'source-teams/glove-specialist.glb', sha256: hash('specialist rig').toUpperCase() }],
    ['specialist', { file: 'source-teams/glove-specialist.glb', sha256: hash('specialist rig').slice(1) }],
    ['specialist', { file: 'source-teams/glove-specialist.glb', sha256: `${hash('specialist rig')}0` }],
    ['specialist', { file: 'source-teams/glove-specialist.glb', sha256: hash('specialist rig'), extra: true, file2: 'x' }, 'tampered'],
    ['handwrap', { file: 'source-teams/glove-handwrap.glb ', sha256: hash('handwrap rig') }],
    ['handwrap', { file: 'source-teams\\glove-handwrap.glb', sha256: hash('handwrap rig') }],
    ['handwrap', { file: 'source-teams/glove-handwrap.glb', sha256: hash('handwrap rig') }, 'handwrap rig '],
    ['motorcycle', { file: 'source-teams/glove-sporty.glb', sha256: hash('sporty rig') }],
    ['bloodhound', null, 'bloodhound rig'],
    ['brokenfang', 'not-an-object', 'brokenfang rig'],
  ]) {
    const original = await readFile(path.join(root, 'source-teams', `glove-${layer}.glb`));
    if (glb !== `${layer} rig`) await put(root, `source-teams/glove-${layer}.glb`, glb);
    if (descriptor === null) await sidecar(layer, `${layer} rig`, 'null'); // JSON null descriptor
    else await sidecar(layer, `${layer} rig`, descriptor);
    const after = await loadLayers();
    assert.equal(after.length, before - 1, `${layer} rejected for ${JSON.stringify(descriptor)}`);
    assert.ok(!after.some(record => record.gloveLayer === layer));
    await put(root, `source-teams/glove-${layer}.glb`, original);
    await sidecar(layer, `${layer} rig`);
  }
});

test('keeps Director and supplemental melee keys distinct and requires the supplemental animation bank', async t => {
  const { documents, root } = await fixture(t);
  const supplemental = path.join(documents, 'Valorant-Source', 'melee');
  const key = '1234567890abcdef1234';
  const model = `library/${'a'.repeat(64)}.glb`, image = `library/${'b'.repeat(64)}.png`;
  const cosmetic = theme => ({ schema: 'mvm-cosmetic-rigs-1', variants: [{ key, weapon_code: 'Melee',
    rig: { file: model }, source_tuple: { skin: `/Game/Melee_${theme}_PrimaryAsset` },
    materials: [{ name: 'Knife', textures: { Albedo: { file: image } } }] }] });
  const pov = { schema: 'mvm-pov-rigs-1', native_clip_routes: [{ weapon_code: 'Melee', variant_key: key, states: { equip: { arms: 'Equip' } } }] };
  for (const [location, theme] of [[root, 'HypeBeast2'], [supplemental, 'SpecOps']]) {
    await put(location, 'source-cosmetics/cosmetic-manifest.json', JSON.stringify(cosmetic(theme)));
    await put(location, `source-cosmetics/${model}`, theme);
    await put(location, `source-cosmetics/${image}`);
  }
  await put(root, 'source-pov/pov-manifest.json', JSON.stringify(pov));
  await put(supplemental, `source-pov/${key}/pov-manifest.json`, JSON.stringify(pov));
  const options = async () => (await listDirectorCosmetics(documents)).skins.map(s => [s.key, s.name]);
  assert.deepEqual(await options(), [[key, 'Prime//2.0 Karambit']]);
  await put(supplemental, `source-pov/${key}/pov-animations.bin`, 'fixture');
  assert.deepEqual(await options(), [[key, 'Prime//2.0 Karambit'], [`melee:${key}`, 'Recon Balisong']]);
  const loaded = await readDirectorCosmetic(documents, `melee:${key}`);
  assert.equal(Buffer.from(loaded.model).toString(), 'SpecOps');
  assert.equal(Buffer.from(loaded.animationBytes).toString(), 'fixture');
  assert.deepEqual(loaded.route, { equip: { arms: 'Equip' } });
  assert.equal((await readDirectorCosmetic(documents, key)).animationBytes, undefined);
  await assert.rejects(readDirectorCosmetic(documents, 'melee:../example'), /supported/);
  const catalog = cosmetic('SpecOps');
  catalog.variants[0].display_name = 'Recon Balisong (Red)';
  catalog.variants[0].materials = [
    { name: 'Paint', base_color_factor: [0.8, 0.1, 0.1, 0.9], emissive_factor: [2, 0, 0] },
    { name: 'Invalid', base_color_factor: [1, 1, 1, 7] },
    { name: 'Packed', alpha_mode: 'blend', textures: { Albedo: { file: image }, AEM: { file: image } }, emissive_factor: [0, 5, 1] },
    { name: 'AuthoredMask', emissive_texture: { file: image, channel: 'g' }, emissive_factor: [0, 2, 0] },
    { name: 'IdleAura', native_parameters: { IsTranslucent: true, Scalars: { Opacity: 0, 'Inspect Opacity': 1 } } },
  ];
  const part = { socket: 'L_Clavicle', attach_to: 'arms', component: 'Offhand_L', rig: { file: model },
    materials: [], translation_ue_cm: [1, 2, 3], rotation_ue_quat: [0, 0, 0, 1], scale: [1, 1, 1] };
  Object.assign(catalog.variants[0], { primary_component: 'R_Sword', attachments: [part],
    third_person: { rig: { file: model }, materials: [], attachments: [{ ...part, socket: 'L_Elbow', translation_ue_cm: [0, -15, 0] }] } });
  await put(supplemental, 'source-cosmetics/cosmetic-manifest.json', JSON.stringify(catalog));
  assert.equal((await options()).at(-1)[1], 'Recon Balisong (Red)');
  const red = await readDirectorCosmetic(documents, `melee:${key}`);
  assert.equal(red.name, 'Recon Balisong (Red)');
  assert.equal(red.primaryComponent, 'R_Sword');
  assert.equal(red.attachments[0].component, 'Offhand_L');
  assert.equal(red.attachments[0].socket, 'L_Clavicle');
  assert.equal(red.attachments[0].attachTo, 'arms');
  assert.equal(red.thirdPerson.attachments[0].socket, 'L_Elbow');
  assert.deepEqual(red.thirdPerson.attachments[0].translation, [0, -15, 0]);
  assert.strictEqual(red.thirdPerson.model, red.attachments[0].bytes);
  const [paint, packed, mask, hidden] = red.materials;
  assert.equal(red.materials.length, 4);
  assert.deepEqual(paint, { name: 'Paint', baseColor: [0.8, 0.1, 0.1, 0.9], emissive: [2, 0, 0] });
  assert.ok(packed.bytes && !packed.emissive);
  assert.equal(packed.alphaMode, 'blend');
  assert.equal(mask.maskChannel, 'g');
  assert.ok(mask.maskBytes);
  assert.deepEqual(mask.emissive, [0, 2, 0]);
  assert.deepEqual(hidden.baseColor, [1, 1, 1, 0]);
  const priorCatalog = await listDirectorCosmetics(documents);
  const before = priorCatalog.signature;
  const priorRevision = priorCatalog.skins.find(entry => entry.key === `melee:${key}`).revision;
  assert.match(priorRevision, /^[a-f0-9]{64}$/);
  assert.equal(await listDirectorCosmetics(documents, before), null);
  const sharedTuple = { skin: '/Game/Melee/Recon', level: '/Game/Melee/Recon/Lv3', chroma: '/Game/Melee/Recon/Red' };
  catalog.variants[0].source_tuple = sharedTuple;
  const older = cosmetic('SpecOps');
  older.variants[0].source_tuple = sharedTuple;
  await put(root, 'source-cosmetics/cosmetic-manifest.json', JSON.stringify(older));
  await put(supplemental, 'source-cosmetics/cosmetic-manifest.json', JSON.stringify(catalog));
  const changed = await listDirectorCosmetics(documents, before);
  assert.notEqual(changed.skins[0].revision, priorRevision);
  assert.deepEqual(changed.skins.map(s => [s.key, s.aliases]), [[`melee:${key}`, [key]]]);
  assert.equal((await readDirectorCosmetic(documents, key)).key, key);
});

test('finds the newest prepared Haven and reads only the expected files', async t => {
  const { documents, root } = await fixture(t);
  const old = 'packs/haven-20261023/maps/Triad/scene.glb';
  const newest = 'packs/haven-20261117/maps/Triad/scene.glb';
  const manifest = 'packs/haven-20261117/maps/Triad/haven.scene.json';
  for (const relativePath of [old, newest, manifest, ...weaponPaths, 'source-pov/weapons/Unused.glb']) {
    await put(root, relativePath);
  }

  assert.equal(await findDirectorPack(documents), root);
  const records = await readDirectorPack(documents);
  assert.deepEqual(records.map(record => record.relativePath).sort(), [newest, manifest, ...weaponPaths].sort());
  for (const { relativePath, bytes } of records) {
    assert.ok(bytes instanceof ArrayBuffer);
    assert.equal(Buffer.from(bytes).toString(), relativePath);
  }
});

test('loads the shared armory without requiring or reading a Haven scene', async t => {
  const { documents, root } = await fixture(t);
  for (const name of weaponPaths) await put(root, name);
  const load = () => readDirectorPack(documents, { includeHaven: false });
  assert.deepEqual((await load()).map(row => row.relativePath), weaponPaths);
  await assert.rejects(readDirectorPack(documents), /Haven|prepared weapon pack/);
  await put(root, 'packs/haven-20261117/maps/Triad/scene.glb', 'legacy Haven');
  assert.deepEqual((await load()).map(row => row.relativePath), weaponPaths);
});

test('readDirectorPack slots filter loads only requested weapon groups for fast startup', async t => {
  const { documents, root } = await fixture(t);
  const phantom = [
    'source-pov/weapons/Carbine.glb',
    'source-pov/weapons/Carbine-Carbine_S0_MI.png',
    'source-pov/attachments/GN_Carbine_Magazine_S0_Staticmesh.glb',
    'source-pov/attachments/GN_Carbine_Magazine_S0_Staticmesh-Carbine_S0_MI.png',
  ];
  const firefly = 'source-pov/weapons/RGX-11z-Pro-Firefly.glb';
  for (const name of [...weaponPaths, ...phantom, firefly]) await put(root, name);
  const minimal = (await readDirectorPack(documents, { includeHaven: false, slots: [0, 1] })).map(r => r.relativePath);
  assert.deepEqual(minimal, weaponPaths);
  const withPhantom = (await readDirectorPack(documents, { includeHaven: false, slots: [0, 1, 13] })).map(r => r.relativePath);
  assert.ok(withPhantom.includes(phantom[0]));
  assert.ok(!withPhantom.includes(firefly));
  const full = (await readDirectorPack(documents, { includeHaven: false })).map(r => r.relativePath);
  assert.ok(full.includes(phantom[0]) && full.includes(firefly));
});

test('names the folders of maps the app has no entry for, and only those', async t => {
  const { documents } = await fixture(t);
  assert.deepEqual(await listOtherMaps(documents), []);
  const folder = path.join(documents, 'Valorant-Source', 'maps');
  // A known map, one the app keeps out on purpose, one of the player's own, an empty folder and a half-made one.
  for (const name of ['de_mirage', 'csgo_de_boyard', 'my_own_map', 'empty', '.de_nuke-new']) await mkdir(path.join(folder, name), { recursive: true });
  for (const name of ['de_mirage', 'csgo_de_boyard', 'my_own_map', '.de_nuke-new']) await writeFile(path.join(folder, name, 'map-manifest.json'), '{}');
  assert.deepEqual(await listOtherMaps(documents), ['my_own_map']);
});

test('lists and loads legacy Haven independently of the armory and returns its authored spawn manifest', async t => {
  const { documents, root } = await fixture(t);
  const directory = 'packs/haven-20261117/maps/Triad';
  await put(root, `${directory}/scene.glb`, 'legacy Haven');
  await put(root, `${directory}/haven.scene.json`, 'authored spawns');
  assert.deepEqual(await listDirectorMaps(documents), ['local-haven']);
  assert.deepEqual((await readDirectorMap(documents, 'local-haven')).map(row => row.relativePath),
    [`${directory}/scene.glb`, `${directory}/haven.scene.json`]);
});

test('lists only recognized additional map packs and pins the scene on demand', async t => {
  const { documents, root } = await fixture(t);
  const bind = 'packs/bind-20261026/maps/Duality';
  const corrode = 'packs/map-rook-pass/packs/maps/Rook';
  const bytes = Buffer.from('prepared-map-fixture');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await put(root, `${bind}/scene.glb`, bytes);
  await put(root, `${bind}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', codename: 'Duality', name: 'Bind', scene: { file: 'scene.glb', sha256 },
  }));
  await put(root, `${corrode}/scene.glb`, bytes);
  await put(root, `${corrode}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', codename: 'Rook', name: 'Wrong map', scene: { file: 'scene.glb', sha256 },
  }));
  assert.deepEqual(await listDirectorMaps(documents), ['local-bind']);
  assert.deepEqual((await readDirectorMap(documents, 'local-bind')).map(row => row.relativePath), [`${bind}/scene.glb`]);
  await assert.rejects(readDirectorMap(documents, '../anything'), /supported prepared map/);
  await put(root, `${bind}/scene.glb`, 'replaced');
  await assert.rejects(readDirectorMap(documents, 'local-bind'), /does not match/);
});

test('discovers portable map packs without Director and verifies their scene hashes on load', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps');
  const bytes = Buffer.from('scene data');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  for (const map of prepared.maps) {
    await put(root, `${map.code}/scene.glb`, bytes);
    await put(root, `${map.code}/map-manifest.json`, JSON.stringify({
      schema: 'mvm-map-pack-1', name: map.name, codename: map.code, scene: { file: 'scene.glb', sha256 },
    }));
  }
  assert.deepEqual(await listDirectorMaps(documents), prepared.maps.map(map => map.id));
  const codes = new Set(prepared.maps.map(map => map.code));
  assert.equal(codes.size, prepared.maps.length, 'every map has a codename of its own');
  assert.ok(codes.size >= 49);
  const standardCodes = new Set(['Triad', 'Duality', 'Rook', 'Jam', 'Plummet', 'Infinity',
    'Ascent', 'Foxtrot', 'Canyon', 'Port', 'Pitt', 'Bonsai', 'Juliett']);
  assert.deepEqual(new Set(prepared.standardMaps.filter(map => !map.external).map(map => map.code)), standardCodes);
  assert.equal(prepared.mapPreparationOrder.length, standardCodes.size);
  assert.deepEqual(new Set(prepared.mapPreparationOrder), standardCodes);
  assert.deepEqual(prepared.mapPreparationOrder.slice(0, 7),
    ['Ascent', 'Bonsai', 'Port', 'Infinity', 'Juliett', 'Canyon', 'Foxtrot']);
  for (const [id, code] of [['local-infinity', 'Infinity'], ['local-abyss', 'Plummet'], ['local-range', 'RangeV2'],
    ['local-district', 'HURM_Alley'], ['local-skirmish-e', 'Skirmish_E']]) {
    const [scene] = await readDirectorMap(documents, id);
    assert.equal(scene.relativePath, `${code}/scene.glb`);
  }
  await put(root, 'Port/map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Icebox',
    codename: 'Port', placeholder: true, scene: { file: 'scene.glb', sha256 } }));
  assert.ok(!(await listDirectorMaps(documents)).includes('local-icebox'));
  await put(root, 'Infinity/scene.glb', 'other scene');
  await assert.rejects(readDirectorMap(documents, 'local-infinity'), /does not match/);
});

test('loads traversal routes only for the exact installed scene and map', async t => {
  const { documents } = await fixture(t);
  const source = path.join(documents, 'Valorant-Source');
  const scene = 'fixture with two teleporter entrances';
  const sha256 = createHash('sha256').update(scene).digest('hex');
  await put(source, 'maps/Duality/scene.glb', scene);
  await put(source, 'maps/Duality/map-manifest.json', JSON.stringify({
    schema: 'mvm-map-pack-1', codename: 'Duality', name: 'Bind', scene: { file: 'scene.glb', sha256 },
  }));
  const traversal = { schema: 'valorant-source-traversal-1', codename: 'Duality', scene: sha256 };
  const load = async () => (await readDirectorMap(documents, 'local-bind')).map(row => row.relativePath);
  const save = data => put(source, `traversal/Duality/${sha256}.json`, JSON.stringify(data));
  await save({ ...traversal, codename: 'Bonsai' });
  assert.deepEqual(await load(), ['Duality/scene.glb']);
  await save({ ...traversal, scene: '0'.repeat(64) });
  assert.deepEqual(await load(), ['Duality/scene.glb']);
  await save(traversal);
  assert.deepEqual(await load(), ['Duality/scene.glb', 'Duality/source-traversal/traversal.json']);
});

test('only loads bomb sites pinned to the selected map geometry', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'Ascent');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const file = 'source-sites/sites.json';
  const scene = 'prepared Ascent fixture';
  const files = async () => (await readDirectorMap(documents, 'local-ascent')).map(row => row.relativePath);
  const save = async (embeddedHash, recordedHash) => {
    const bytes = JSON.stringify({ scene: embeddedHash, sites: [] });
    await put(root, file, bytes);
    await put(root, 'map-manifest.json', JSON.stringify({
      schema: 'mvm-map-pack-1', name: 'Ascent', codename: 'Ascent', scene: { file: 'scene.glb', sha256: hash(scene) },
      layers: { source_sites: { file, sha256: recordedHash ?? hash(bytes) } },
    }));
  };
  await put(root, 'scene.glb', scene);
  await save(hash(scene));
  assert.deepEqual(await files(), ['Ascent/scene.glb', `Ascent/${file}`]);
  await save(hash('other map'));
  assert.deepEqual(await files(), ['Ascent/scene.glb']);
  await save(hash(scene), hash('other layer'));
  assert.deepEqual(await files(), ['Ascent/scene.glb']);
});

test('accepts a scene from a versioned Director pack when the preferred pack fails verification', async t => {
  const { documents, root } = await fixture(t);
  const bytes = Buffer.from('icebox scene');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const manifest = JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Icebox', codename: 'Port', scene: { file: 'scene.glb', sha256 } });
  const local = path.join(documents, 'Valorant-Source', 'maps');
  await put(local, 'Port/scene.glb', 'modified');
  await put(local, 'Port/map-manifest.json', manifest);
  const directory = 'packs/icebox-20261125/packs/maps/Port';
  await put(root, `${directory}/scene.glb`, bytes);
  await put(root, `${directory}/map-manifest.json`, manifest);
  assert.deepEqual(await listDirectorMaps(documents), ['local-icebox']);
  assert.equal((await readDirectorMap(documents, 'local-icebox'))[0].relativePath, `${directory}/scene.glb`);
});

test('boots the canonical Haven scene with installed Director weapons and ignores linked map directories', async t => {
  const { documents, root } = await fixture(t);
  const local = path.join(documents, 'Valorant-Source', 'maps');
  const bytes = Buffer.from('map scene');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const manifest = code => JSON.stringify({ schema: 'mvm-map-pack-1', name: code, codename: code, scene: { file: 'scene.glb', sha256 } });
  for (const name of weaponPaths) await put(root, name);
  await put(local, 'Triad/scene.glb', bytes);
  await put(local, 'Triad/map-manifest.json', manifest('Triad'));
  await put(documents, 'elsewhere/scene.glb', bytes);
  await put(documents, 'elsewhere/map-manifest.json', manifest('Ascent'));
  await symlink(path.join(documents, 'elsewhere'), path.join(local, 'Ascent'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(await listDirectorMaps(documents), ['local-haven']);
  assert.equal((await readDirectorPack(documents))[0].relativePath, 'packs/maps/Triad/scene.glb');
  await put(local, 'Triad/scene.glb', 'different');
  await assert.rejects(readDirectorPack(documents), /does not match/);
  const stock = 'packs/haven-20261023/maps/Triad/scene.glb';
  await put(root, stock, 'stock Haven');
  assert.equal((await readDirectorPack(documents))[0].relativePath, stock);
});

test('lists and pins checkout-level Lotus and Summit map packs while retaining the legacy Plummet take ID', async t => {
  const { documents, root } = await fixture(t);
  const checkout = path.resolve(root, '..', '..', '..');
  const lotus = '.local/recorded-vfx-local-selection-20261109/candidate-r3/app/packs/maps/Jam';
  const abyss = '.local/plummet-environment-complete-20261109/app/packs/maps/Plummet';
  const bytes = Buffer.from('prepared-checkout-map');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await put(checkout, `${lotus}/scene.glb`, bytes);
  await put(checkout, `${lotus}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', codename: 'Jam', name: 'Lotus', scene: { file: 'scene.glb', sha256 },
  }));
  await put(checkout, `${abyss}/scene.glb`, bytes);
  await put(checkout, `${abyss}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', codename: 'Plummet', name: 'Plummet', scene: { file: 'scene.glb', sha256 },
  }));
  assert.deepEqual(await listDirectorMaps(documents), ['local-lotus', 'local-abyss']);
  assert.deepEqual((await readDirectorMap(documents, 'local-lotus')).map(row => row.relativePath), [`${lotus}/scene.glb`]);
  assert.deepEqual((await readDirectorMap(documents, 'local-abyss')).map(row => row.relativePath), [`${abyss}/scene.glb`]);
});

test('a moved Director data root can be a junction while links inside it remain invalid', async t => {
  const { documents } = await fixture(t);
  const checkout = path.join(documents, ...project);
  const data = path.join(documents, 'external-storage', 'weapon-pack', '.local');
  const root = path.join(data, 'preview', 'app');
  for (const relativePath of ['packs/haven-20261023/maps/Triad/scene.glb', ...weaponPaths]) await put(root, relativePath);
  await mkdir(checkout, { recursive: true });
  await symlink(data, path.join(checkout, '.local'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await findDirectorPack(documents), root);
  const outside = path.join(documents, 'external-storage', 'other');
  await put(outside, 'scene.glb');
  await symlink(outside, path.join(root, 'packs', 'haven-20261023', 'maps', 'Ascent'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(await listDirectorMaps(documents), ['local-haven']);
});

test('a weapon project is only looked for where the library says, inside or outside Documents', async t => {
  const { documents, root } = await fixture(t);
  for (const relativePath of ['packs/haven-20261023/maps/Triad/scene.glb', ...weaponPaths]) await put(root, relativePath);
  const library = path.join(documents, 'Valorant-Source');
  assert.equal(await findDirectorPack(documents), root);
  await put(library, 'weapon-project.json', JSON.stringify({ project: path.join(documents, ...project) }));
  assert.equal(await findDirectorPack(documents), root);
  for (const text of ['{}', '{"project": ""}', '{"project": 4}', '{"project": "elsewhere"}', 'not json']) {
    await put(library, 'weapon-project.json', text);
    assert.equal(await findDirectorPack(documents), null, text);
  }
  await rm(path.join(library, 'weapon-project.json'));
  assert.equal(await findDirectorPack(documents), null);
  assert.deepEqual(await listDirectorMaps(documents), []);
});

test('does not discover an incomplete pack or an outside directory link', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  for (const relativePath of [haven, ...weaponPaths.filter(item => !item.includes('/weapons/'))]) {
    await put(root, relativePath);
  }
  assert.equal(await findDirectorPack(documents), null);

  const other = path.join(documents, 'unrelated');
  for (const relativePath of weaponPaths.filter(item => item.includes('/weapons/'))) {
    await put(other, path.basename(relativePath));
  }
  await symlink(other, path.join(root, 'source-pov', 'weapons'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await findDirectorPack(documents), null);
  await assert.rejects(readDirectorPack(documents), /Could not find a complete prepared weapon pack\./);
});

test('compacts the selected stock animation ranges and skips an oversized optional bank', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  const animations = 'source-pov/pov-animations.bin';
  for (const relativePath of [haven, ...weaponPaths, animations]) await put(root, relativePath);
  const payload = Buffer.alloc(216);
  payload.write('MVMPOV01');
  payload.fill(17, 56, 96);
  payload.fill(33, 176);
  const makeClip = (weapon, target, offset) => ({ weapon, target, state: 'idle', byte_offset: offset, bones: ['Root'],
    frames: 1, length: 0, rate: 0, keyed: '1', reliable: '1' });
  await put(root, animations, payload);
  await put(root, 'source-pov/pov-manifest.json', JSON.stringify({ schema: 'mvm-pov-rigs-1',
    animation_binary: { file: 'pov-animations.bin', bytes: payload.length }, clips: [
      makeClip('AK', 'gun', 56), { ...makeClip('AK', 'gun', 56), state: 'fire', frames: 2, length: 0.1, rate: 10 },
      makeClip('Uninstalled', 'arms', 136), makeClip('Revolver', 'gun', 176),
    ] }));

  const validPack = await readDirectorPack(documents);
  const bank = validPack.find(record => record.relativePath === animations);
  assert.deepEqual(Buffer.from(bank.bytes), Buffer.concat([payload.subarray(0, 16), payload.subarray(56, 136), payload.subarray(176)]));
  const manifest = JSON.parse(Buffer.from(validPack.find(item => item.relativePath.endsWith('/pov-manifest.json')).bytes));
  assert.deepEqual(manifest.clips.map(clip => [clip.weapon, clip.byte_offset]), [['AK', 16], ['AK', 16], ['Revolver', 96]]);
  assert.equal(manifest.animation_binary.bytes, bank.bytes.byteLength);
  assert.equal(manifest.animation_binary.sha256, createHash('sha256').update(Buffer.from(bank.bytes)).digest('hex'));

  await truncate(path.join(root, ...animations.split('/')), 192 * 1024 ** 2 + 1);
  assert.equal(await findDirectorPack(documents), root);
  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath === animations));
});

test('only includes the exact prepared RGX Firefly GLB within its size limit', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  const firefly = 'source-pov/weapons/RGX-11z-Pro-Firefly.glb';
  const substitutes = ['source-pov/weapons/Melee.glb', 'source-pov/weapons/RGX-Firefly.glb'];
  for (const relativePath of [haven, ...weaponPaths, ...substitutes]) await put(root, relativePath);

  assert.ok(!(await readDirectorPack(documents)).some(record => [firefly, ...substitutes].includes(record.relativePath)));
  await put(root, firefly);
  const selected = (await readDirectorPack(documents)).find(record => record.relativePath === firefly);
  assert.equal(Buffer.from(selected.bytes).toString(), firefly);

  await truncate(path.join(root, ...firefly.split('/')), 64 * 1024 ** 2 + 1);
  assert.equal(await findDirectorPack(documents), root);
  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath === firefly));
});

test('includes the prepared butterfly comb only with its matching material', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  const comb = 'source-cosmetics/library/c1bb052de24be136139f1bbc84b1e7d6ba3ba7afaaaa2e30edba4db4a74afbd3.glb';
  const albedo = 'source-cosmetics/library/15b8f99620ddaa4844d917c95fe06cfaadb828894f4a5ca08402fd3caad77723.png';
  for (const relativePath of [haven, ...weaponPaths, comb]) await put(root, relativePath);

  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath === comb));
  await put(root, albedo);
  const selected = (await readDirectorPack(documents)).filter(record => [comb, albedo].includes(record.relativePath));
  assert.deepEqual(selected.map(record => record.relativePath).sort(), [comb, albedo].sort());
  for (const { relativePath, bytes } of selected) assert.equal(Buffer.from(bytes).toString(), relativePath);
});

test('reads the exact prepared Haven stone texture under its fixed transfer name', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  for (const relativePath of [haven, ...weaponPaths]) await put(root, relativePath);
  const exposedName = 'source-materials/Haven-RoughStoneTiles.png';
  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath === exposedName));

  const checkout = path.resolve(root, '..', '..', '..');
  const texture = '.local/haven-setup-20261023/map/export/map-triad-mat-029-18da52da/export/ShooterGame/Content/Environment/Triad/WorldMaterials/Stone/M1/Stone_M1_RoughStoneTiles_DF.png';
  await put(checkout, texture);
  const files = await readDirectorPack(documents);
  assert.ok(!files.some(record => record.relativePath === texture));
  const selected = files.find(record => record.relativePath === exposedName);
  assert.equal(Buffer.from(selected.bytes).toString(), texture);

  await truncate(path.join(checkout, ...texture.split('/')), 16 * 1024 ** 2 + 1);
  assert.equal(await findDirectorPack(documents), root);
  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath === exposedName));
});

test('includes only the prepared first-person hand rig and its matching texture', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  const rig = 'source-pov/agents/AggroBot.glb';
  const texture = 'source-pov/agents/AggroBot-FP_AggroBot_S0_MI.png';
  const unusedRig = 'source-pov/agents/Wushu.glb';
  for (const relativePath of [haven, ...weaponPaths, rig, unusedRig]) await put(root, relativePath);

  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath === rig));
  await put(root, texture);
  const selected = (await readDirectorPack(documents)).filter(record => record.relativePath.startsWith('source-pov/agents/'));
  assert.deepEqual(selected.map(record => record.relativePath).sort(), [rig, texture].sort());
  for (const { relativePath, bytes } of selected) assert.equal(Buffer.from(bytes).toString(), relativePath);
});

test('only includes pinned in-directory PNGs for the prepared scene colour layer', async t => {
  const { documents, root } = await fixture(t);
  const maps = 'packs/haven-20261023/maps/Triad';
  const scene = `${maps}/scene.glb`;
  const colour = 'source-colour/source-colour-bindings.json';
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('fixture')]);
  const pngHash = sha256(png);
  const good = `${pngHash.slice(0, 12)}-Wood.png`;
  const altered = `${pngHash.slice(0, 12)}-Altered.png`;
  const bind = (material, file) => ({ Material: material, File: file, Sha256: pngHash, EffectiveBlendMode: 0 });
  const bindings = JSON.stringify({ SceneSha256: sha256(scene), Bindings: [
    bind('wood', good), bind('altered', altered), bind('outside', `../${good}`),
  ] });
  const track = {
    schema: 'mvm-map-pack-1', codename: 'Triad', name: 'Haven', scene: { file: 'scene.glb', sha256: sha256(scene) },
    layers: { colour: { file: colour, sha256: sha256(bindings), count: 3 } },
  };
  for (const relativePath of [scene, ...weaponPaths]) await put(root, relativePath);
  await put(root, `${maps}/map-manifest.json`, JSON.stringify(track));
  await put(root, `${maps}/${colour}`, bindings);
  await put(root, `${maps}/source-colour/${good}`, png);
  await put(root, `${maps}/source-colour/${altered}`, Buffer.concat([png, Buffer.from('different')]));
  await put(root, `${maps}/${good}`, png);

  const layerFiles = (await readDirectorPack(documents)).filter(record => record.relativePath.includes('source-colour/'));
  assert.deepEqual(layerFiles.map(record => record.relativePath), [`${maps}/${colour}`, `${maps}/source-colour/${good}`]);
  assert.deepEqual(Buffer.from(layerFiles[1].bytes), png);

  await put(root, `${maps}/${colour}`, `${bindings} `);
  assert.equal(await findDirectorPack(documents), root);
  assert.ok(!(await readDirectorPack(documents)).some(record => record.relativePath.includes('source-colour/')));
});

test('Haven emissive masks must be pinned to the selected scene and match the manifest hash', async t => {
  const { documents, root } = await fixture(t);
  const map = 'packs/haven-20261023/maps/Triad';
  const file = 'source-emissive/emissive.json';
  const mask = 'source-emissive/Fixture-emissive-mask.png';
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const entry = { Mode: 1, Mask: path.basename(mask), MaskSha256: hash(png), Mult: [2, 1, 0], SourceTexture: 'Fixture_DF' };
  const payload = JSON.stringify({ Materials: { Fixture: entry, Unbounded: { ...entry, Mask: '../outside.png' } } });
  for (const relativePath of [`${map}/scene.glb`, ...weaponPaths]) await put(root, relativePath);
  await put(root, `${map}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', name: 'Haven', codename: 'Triad',
    scene: { file: 'scene.glb', sha256: hash(`${map}/scene.glb`) },
    layers: { emissive: { file, sha256: hash(payload) } },
  }));
  await put(root, `${map}/${file}`, payload);
  await put(root, `${map}/${mask}`, png);
  await put(root, `${map}/outside.png`, png);
  const read = async () => (await readDirectorPack(documents)).map(entry => entry.relativePath).filter(p => p.includes('/source-emissive/'));
  assert.deepEqual(await read(), [`${map}/${file}`, `${map}/${mask}`]);
  await put(root, `${map}/${mask}`, Buffer.concat([png, Buffer.from('changed')]));
  assert.deepEqual(await read(), []);
});

test('only transfers the prepared Haven sky when both files match the map manifest', async t => {
  const { documents, root } = await fixture(t);
  const maps = 'packs/haven-20261023/maps/Triad';
  const scene = `${maps}/scene.glb`;
  const mesh = 'sky/triad-sky-main.glb', texture = 'sky/Skybox_M3_DF.png';
  const sunMesh = 'sky/part-001/sun.glb', sunTexture = 'sky/part-001/sun.png';
  const glb = Buffer.from('glTFfixture');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('fixture')]);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  for (const relativePath of [scene, ...weaponPaths]) await put(root, relativePath);
  await put(root, `${maps}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', name: 'Haven', codename: 'Triad', scene: { file: 'scene.glb', sha256: hash(scene) },
    layers: { sky_dome: { mesh: { file: mesh, sha256: hash(glb) }, texture: { file: texture, sha256: hash(png) },
      additional: [{ mesh: { file: sunMesh, sha256: hash(glb) }, texture: { file: sunTexture, sha256: hash(png) },
        emissive_linear: [10, 6, 2] }] } },
  }));
  await put(root, `${maps}/${mesh}`, glb);
  await put(root, `${maps}/${texture}`, png);
  const provided = async () => (await readDirectorPack(documents)).filter(file => file.relativePath.startsWith(`${maps}/sky/`));
  assert.deepEqual((await provided()).map(file => file.relativePath), [`${maps}/${mesh}`, `${maps}/${texture}`]);
  await put(root, `${maps}/${sunMesh}`, glb);
  await put(root, `${maps}/${sunTexture}`, png);
  const withSun = await provided();
  assert.deepEqual(withSun.map(file => file.skyPart), [0, 0, 1, 1]);
  assert.deepEqual(withSun[2].skyEmission, [10, 6, 2]);
  await put(root, `${maps}/${sunTexture}`, Buffer.concat([png, Buffer.from('changed')]));
  assert.deepEqual((await provided()).map(file => file.skyPart), [0, 0]);
  await put(root, `${maps}/${texture}`, Buffer.concat([png, Buffer.from('different')]));
  assert.deepEqual(await provided(), []);
});

test('lists and reads verified Valorant and Mirage native weapon WAV audio while blocking traversal', async t => {
  const { documents, root } = await fixture(t);
  const wav = Buffer.alloc(64);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(56, 4);
  wav.write('WAVE', 8, 'ascii');

  await put(root, 'source-weapon-audio/catalog.json', JSON.stringify({
    schema: 'mvm-weapon-audio/1',
    weapons: {
      Vandal: { first: ['clips/vandal-first-0.wav', '../escape.wav'], gain: 1.0 },
    },
  }));
  await put(root, 'source-weapon-audio/clips/vandal-first-0.wav', wav);

  const localAudioRoot = path.join(documents, 'Valorant-Source', 'source-weapon-audio');
  await put(localAudioRoot, 'catalog.json', JSON.stringify({
    schema: 'valorant-source-extra-audio/1',
    weapons: {
      Melee: { first: ['clips/melee-slash-0.wav'], hit: ['clips/melee-hit-0.wav'], gain: 1.0 },
    },
  }));
  await put(localAudioRoot, 'clips/melee-slash-0.wav', wav);
  await put(localAudioRoot, 'clips/melee-hit-0.wav', wav);

  const catalog = await listWeaponAudio(documents);
  assert.deepEqual(catalog.weapons.Vandal.first, ['clips/vandal-first-0.wav']);
  assert.deepEqual(catalog.weapons.Melee.first, ['clips/melee-slash-0.wav']);
  assert.deepEqual(catalog.weapons.Melee.hit, ['clips/melee-hit-0.wav']);

  const vandalClip = await readWeaponAudioClip(documents, 'clips/vandal-first-0.wav');
  assert.equal(vandalClip.bytes.byteLength, 64);
  const meleeClip = await readWeaponAudioClip(documents, 'clips/melee-slash-0.wav');
  assert.equal(meleeClip.bytes.byteLength, 64);
  await assert.rejects(() => readWeaponAudioClip(documents, '../catalog.json'), /Invalid weapon audio clip path/);

  // External map (Mirage) armoryAudio with SHA-256 verification
  const mirageRoot = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const sceneBytes = Buffer.from('glTFmirage');
  await put(mirageRoot, 'scene.glb', sceneBytes);
  await put(mirageRoot, 'source-audio/ak47-fire-0.wav', wav);
  await put(mirageRoot, 'map-manifest.json', JSON.stringify({
    schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash(sceneBytes) },
    armoryAudio: [{
      slot: 0,
      fire: [{ file: 'source-audio/ak47-fire-0.wav', sha256: hash(wav) }],
    }],
  }));
  const records = await readDirectorMap(documents, 'local-mirage');
  const audioRecords = records.filter(r => Number.isInteger(r.audioSlot));
  assert.equal(audioRecords.length, 1);
  assert.equal(audioRecords[0].audioSlot, 0);
  assert.equal(audioRecords[0].audioAction, 'fire');
});

test('map weapon audio read in parallel keeps manifest order and drops clips that fail verification', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const wav = tag => {
    const bytes = Buffer.alloc(64 + tag);
    bytes.write('RIFF', 0, 'ascii');
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVE', 8, 'ascii');
    return bytes;
  };
  const sceneBytes = Buffer.from('glTF parallel audio');
  await put(root, 'scene.glb', sceneBytes);
  // 40 clips over two slots: more than the parallel read window, with one changed and one missing file.
  const slots = [0, 1].map(slot => ({ slot, fire: [], reload: [] }));
  const expected = [];
  for (let i = 0; i < 40; i++) {
    const entry = slots[i % 2];
    const action = i % 4 < 2 ? 'fire' : 'reload';
    if (entry[action].length >= 8) continue;
    const file = `source-audio/clip-${i}.wav`;
    const bytes = wav(i);
    entry[action].push({ file, sha256: hash(bytes) });
    if (i === 5) await put(root, file, wav(99));
    else if (i !== 9) {
      await put(root, file, bytes);
      expected.push([entry.slot, action, `clip-${i}.wav`]);
    }
  }
  await put(root, 'map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: { file: 'scene.glb', sha256: hash(sceneBytes) }, armoryAudio: slots }));
  const records = (await readDirectorMap(documents, 'local-mirage')).filter(record => Number.isInteger(record.audioSlot));
  const manifestOrder = slots.flatMap(entry => ['fire', 'reload'].flatMap(action =>
    entry[action].map(clip => [entry.slot, action, clip.file.slice('source-audio/'.length)])))
    .filter(([, , name]) => expected.some(row => row[2] === name));
  assert.deepEqual(records.map(record => [record.audioSlot, record.audioAction, record.relativePath.split('/').at(-1)]), manifestOrder);
  assert.equal(records.length, expected.length);
});

test('the pack hash cache drops its least recently used entries instead of clearing when full', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'lru map');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('lru map')}}));
  const cacheFile = path.join(documents, 'pack-hashes.json');
  const filler = Array.from({ length: 9000 }, (_, i) => [`C:\\old\\file-${i}.wav|1|${i}|64|0`, hash(`old ${i}`)]);
  await writeFile(cacheFile, JSON.stringify({ version: 1, entries: filler }));
  useHashCache(cacheFile);
  t.after(() => useHashCache(null));
  await readDirectorMap(documents, 'local-mirage');
  await flushHashCache();
  const saved = JSON.parse(await readFile(cacheFile, 'utf8')).entries;
  const keys = new Set(saved.map(([key]) => key));
  assert.equal(saved.length, 8192);
  assert.ok(saved.some(([, value]) => value === hash('lru map')));
  assert.ok(keys.has(filler.at(-1)[0]), 'recent hashes survive');
  assert.ok(!keys.has(filler[0][0]), 'the oldest hashes go first');
});

test('files that packs share through a hard link are hashed once', async t => {
  const { documents } = await fixture(t);
  const { link } = await import('node:fs/promises');
  const maps = path.join(documents, 'Valorant-Source', 'maps');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const cacheFile = path.join(documents, 'pack-hashes.json');
  await put(path.join(maps, 'de_mirage'), 'scene.glb', 'shared scene');
  await mkdir(path.join(maps, 'de_nuke'), { recursive: true });
  await link(path.join(maps, 'de_mirage', 'scene.glb'), path.join(maps, 'de_nuke', 'scene.glb'));
  for (const [code, name] of [['de_mirage', 'Mirage'], ['de_nuke', 'Nuke']]) {
    await put(path.join(maps, code), 'map-manifest.json', JSON.stringify({ schema: 'mvm-map-pack-1', name, codename: code,
      scene: { file: 'scene.glb', sha256: hash('shared scene') } }));
  }
  useHashCache(cacheFile);
  t.after(() => useHashCache(null));
  await readDirectorMap(documents, 'local-mirage');
  await readDirectorMap(documents, 'local-nuke');
  await flushHashCache();
  const saved = JSON.parse(await readFile(cacheFile, 'utf8')).entries;
  assert.equal(saved.filter(([, value]) => value === hash('shared scene')).length, 1);
});

test('the pack hash cache removes stale and failed temporary files', async t => {
  const { documents } = await fixture(t);
  const { readdir, utimes } = await import('node:fs/promises');
  const stale = path.join(documents, 'pack-hashes.json.4242.tmp');
  const fresh = path.join(documents, 'pack-hashes.json.4343.tmp');
  const unrelated = path.join(documents, 'pack-hashes.json.notes.tmp');
  for (const file of [stale, fresh, unrelated]) await writeFile(file, '{}');
  const old = new Date(Date.now() - 10 * 60_000);
  await utimes(stale, old, old);
  await utimes(unrelated, old, old);
  // A directory where the cache file should be makes the rename fail after the temporary file was written.
  const cacheFile = path.join(documents, 'pack-hashes.json');
  await mkdir(cacheFile);
  useHashCache(cacheFile);
  t.after(() => useHashCache(null));
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'tmp map');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('tmp map')}}));
  await readDirectorMap(documents, 'local-mirage');
  await flushHashCache();
  await new Promise(resolve => setTimeout(resolve, 50));
  const names = await readdir(documents);
  assert.ok(!names.includes('pack-hashes.json.4242.tmp'), 'a temporary file over a minute old is removed');
  assert.ok(names.includes('pack-hashes.json.4343.tmp'), 'a recent one may still be in flight');
  assert.ok(names.includes('pack-hashes.json.notes.tmp'), 'only <pid>.tmp names are touched');
  assert.ok(!names.includes(`pack-hashes.json.${process.pid}.tmp`), 'a failed write leaves no temporary file');
});

test('a CS map read can hand its large verified layers to the page by URL instead of in the reply', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const rig = Buffer.alloc(1024 ** 2 + 5, 7);
  await put(root, 'scene.glb', 'located map');
  await put(root, 'source-teams/t.glb', rig);
  await put(root, 'source-teams/ct.glb', 'small ct rig');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('located map')},
    teamModels: {t: {file: 'source-teams/t.glb', sha256: hash(rig)}, ct: {file: 'source-teams/ct.glb', sha256: hash('small ct rig')}}}));
  const located = [];
  const records = await readDirectorMap(documents, 'local-mirage', {
    locateFile: file => { located.push(file); return `sandbox://studio/pack/${located.length}`; } });
  const tRig = records.find(record => record.teamModel === 't');
  const ct = records.find(record => record.teamModel === 'ct');
  assert.deepEqual(tRig, { relativePath: 'de_mirage/source-teams/t.glb', teamModel: 't', size: rig.length, url: 'sandbox://studio/pack/2' });
  assert.equal(located.length, 2);
  assert.equal(located[1].filename, path.join(root, 'source-teams', 't.glb'));
  assert.ok(await fileStillMatches(located[1]), 'the located file is the one that was verified');
  assert.equal(Buffer.from(ct.bytes).toString(), 'small ct rig', 'small layers stay in the reply');
  // The verified scene is located as well, whatever its size, instead of being staged for chunked reads.
  assert.deepEqual(records[0], { relativePath: 'de_mirage/scene.glb', sceneSha256: hash('located map'),
    size: 'located map'.length, url: 'sandbox://studio/pack/1' });
  assert.equal(located[0].filename, path.join(root, 'scene.glb'));
  assert.ok(await fileStillMatches(located[0]));
  assert.ok(records.every(record => record.filename === undefined && record.info === undefined), 'no paths reach the page');
});

test('a large layer located without its bytes is still checked against its pinned hash', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_mirage');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const rig = Buffer.alloc(1024 ** 2 + 5, 7);
  const shadow = Buffer.alloc(1024 ** 2 + 9, 3);
  await put(root, 'scene.glb', 'located map');
  await put(root, 'source-teams/t.glb', rig);
  await put(root, 'source-teams/ct.glb', rig);
  await put(root, 'source-baked-lighting/baked-sun-shadow.png', shadow);
  await put(root, 'source-baked-lighting/baked-lighting.json', JSON.stringify({ schema: 'strafe-cs-baked-lighting-1',
    codename: 'de_mirage', scene: hash('located map'),
    shadow: { file: 'source-baked-lighting/baked-sun-shadow.png', sha256: hash(shadow), convention: 'occlusion' } }));
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Mirage', codename: 'de_mirage',
    scene: {file: 'scene.glb', sha256: hash('located map')},
    teamModels: {t: {file: 'source-teams/t.glb', sha256: hash(rig)}, ct: {file: 'source-teams/ct.glb', sha256: hash('another rig')}}}));
  const located = [];
  const records = await readDirectorMap(documents, 'local-mirage', {
    locateFile: file => { located.push(file); return `sandbox://studio/pack/${located.length}`; } });
  assert.deepEqual(records.find(record => record.teamModel === 't'),
    { relativePath: 'de_mirage/source-teams/t.glb', teamModel: 't', size: rig.length, url: 'sandbox://studio/pack/2' });
  assert.equal(records.find(record => record.teamModel === 'ct'), undefined, 'a rig that does not match its hash is dropped');
  const lighting = records.find(record => record.relativePath.endsWith('baked-sun-shadow.png'));
  assert.equal(lighting.size, shadow.length);
  assert.ok(lighting.url && lighting.bytes === undefined, 'a pinned lighting layer is located as well');
  assert.equal(located.length, 3, 'the scene, the rig and the shadow');

  // Without locateFile the same layers come back with their bytes.
  const read = await readDirectorMap(documents, 'local-mirage');
  assert.ok(Buffer.from(read.find(record => record.teamModel === 't').bytes).equals(rig));
  assert.equal(read.find(record => record.teamModel === 'ct'), undefined);
});

test('a CS map hands its source textures to the page as streams, pinned to the scene, the map and their hashes', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_nuke');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const contents = { 512: Buffer.alloc(1024 ** 2 + 16, 5), 1024: Buffer.alloc(1024 ** 2 + 32, 6), 2048: Buffer.alloc(1024 ** 2 + 48, 7), vertices: 'paint' };
  const fileOf = key => key === 'vertices' ? 'vertices.bin' : `textures-${key}.bin`;
  await put(root, 'scene.glb', 'map');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Nuke', codename: 'de_nuke',
    scene: {file: 'scene.glb', sha256: hash('map')}}));
  const layer = (change = () => {}) => {
    const json = { schema: 'strafe-cs-source-textures-1', map: 'de_nuke', scene: hash('map'), source: { vpk: hash('vpk'), tool: 1 },
      files: Object.fromEntries(Object.entries(contents).map(([key, data]) => [key, { file: fileOf(key), bytes: data.length, sha256: hash(data) }])),
      textures: [], materials: [] };
    change(json);
    return put(root, 'source-textures/materials.json', JSON.stringify(json));
  };
  for (const [key, data] of Object.entries(contents)) await put(root, `source-textures/${fileOf(key)}`, data);
  await layer();
  let located = [];
  const read = async (options = { worldDetail: 1024 }) => {
    located = [];
    const records = await readDirectorMap(documents, 'local-nuke', { armorySlots: [], ...options,
      locateFile: file => { located.push(file); return `sandbox://studio/pack/${located.length}`; } });
    return records.filter(record => record.relativePath.includes('/source-textures/'));
  };
  const names = records => records.map(record => record.relativePath.split('/').at(-1));

  const records = await read();
  assert.deepEqual(names(records), ['materials.json', 'vertices.bin', 'textures-512.bin', 'textures-1024.bin']);
  assert.equal(Buffer.from(records[1].bytes).toString(), 'paint');
  for (const [index, size] of [[2, 512], [3, 1024]]) {
    const { url, ...rest } = records[index];
    assert.deepEqual(rest, { relativePath: `de_nuke/source-textures/textures-${size}.bin`, size: contents[size].length, stream: true },
      'the page gets the size and a URL, never the bytes');
    const file = located[Number(url.split('/').at(-1)) - 1];
    assert.equal(file.filename, path.join(root, 'source-textures', `textures-${size}.bin`));
    assert.ok(await fileStillMatches(file));
  }
  // The detail setting decides which sizes are checked and sent.
  assert.deepEqual(names(await read({ worldDetail: 512 })), ['materials.json', 'vertices.bin', 'textures-512.bin']);
  assert.deepEqual(names(await read({ worldDetail: 2048 })), ['materials.json', 'vertices.bin', 'textures-512.bin', 'textures-1024.bin', 'textures-2048.bin']);
  // A load that does not ask for them, or that cannot take URLs, gets none.
  assert.deepEqual(await read({}), []);
  assert.ok(!(await readDirectorMap(documents, 'local-nuke', { armorySlots: [], worldDetail: 1024 })).some(record => record.relativePath.includes('source-textures')));

  // Anything that is not made for this map and scene, or is not the pinned file, leaves the map on its old textures.
  const refused = {
    'another schema': json => { json.schema = 'strafe-cs-source-textures-2'; },
    'another map': json => { json.map = 'de_mirage'; },
    'another scene': json => { json.scene = hash('repacked map'); },
    'a damaged small file': json => { json.files['512'].sha256 = hash('other'); },
    'no small file': json => { json.files['512'] = null; },
    'a hash that is none': json => { json.files['512'].sha256 = 'abc'; },
    'a file outside the folder': json => { json.files['512'].file = '../scene.glb'; },
    'another file of the folder': json => { json.files['512'].file = 'textures-1024.bin'; },
    'damaged vertices': json => { json.files.vertices.sha256 = hash('other'); },
    'no file list': json => { delete json.files; },
  };
  for (const [reason, change] of Object.entries(refused)) {
    await layer(change);
    assert.deepEqual(names(await read()), [], reason);
  }
  // A larger size that is gone or damaged only lowers the detail; the sizes above it need its mips.
  await layer(json => { json.files['1024'].sha256 = hash('other'); });
  assert.deepEqual(names(await read({ worldDetail: 2048 })), ['materials.json', 'vertices.bin', 'textures-512.bin']);
  await layer();
  await rm(path.join(root, 'source-textures', 'textures-2048.bin'));
  assert.deepEqual(names(await read({ worldDetail: 2048 })), ['materials.json', 'vertices.bin', 'textures-512.bin', 'textures-1024.bin']);

  // Over the limit of its kind.
  await truncate(path.join(root, 'source-textures', 'vertices.bin'), 64 * 1024 ** 2 + 1);
  assert.deepEqual(names(await read()), []);
  await put(root, 'source-textures/vertices.bin', contents.vertices);
  await truncate(path.join(root, 'source-textures', 'materials.json'), 8 * 1024 ** 2 + 1);
  assert.deepEqual(names(await read()), []);
  await put(root, 'source-textures/materials.json', 'not json');
  assert.deepEqual(names(await read()), []);

  // A folder that leads out of the pack is not followed, as with every other layer.
  await layer();
  assert.equal((await read()).length, 4);
  await rename(path.join(root, 'source-textures'), path.join(documents, 'elsewhere'));
  await symlink(path.join(documents, 'elsewhere'), path.join(root, 'source-textures'), 'junction');
  assert.deepEqual(names(await read()), []);
});

test('a CS map brings the scenery behind it with layers pinned to that scenery', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_nuke');
  const hash = data => createHash('sha256').update(data).digest('hex'), big = Buffer.alloc(1024 ** 2 + 16, 5);
  await put(root, 'scene.glb', 'map');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Nuke', codename: 'de_nuke', scene: {file: 'scene.glb', sha256: hash('map')}}));
  const entry = (file, data) => ({ file, bytes: data.length, sha256: hash(data) });
  const layer = (dir, map, scene) => Promise.all([put(root, `${dir}/textures-512.bin`, big), put(root, `${dir}/vertices.bin`, 'paint'),
    put(root, `${dir}/materials.json`, JSON.stringify({ schema: 'strafe-cs-source-textures-1', map, scene: hash(scene), source: { vpk: hash('vpk'), tool: 1 },
      files: { 512: entry('textures-512.bin', big), vertices: entry('vertices.bin', 'paint') }, textures: [], materials: [] }))]);
  const sky = (more = {}) => put(root, 'source-skybox/skybox.json', JSON.stringify({ schema: 'strafe-cs-source-skybox-1', map: 'de_nuke', scene: hash('map'), prefab: 'prefabs/de_nuke/sky',
    glb: entry('skybox.glb', 'hills'), origin: [0, 0, 0], scale: 16, reference: [0, 0, 0], ...more }));
  await layer('source-textures', 'de_nuke', 'map');
  await put(root, 'source-skybox/skybox.glb', 'hills');
  await layer('source-skybox/source-textures', 'prefabs/de_nuke/sky', 'hills');
  await sky();
  const read = async () => (await readDirectorMap(documents, 'local-nuke', { armorySlots: [], worldDetail: 1024, locateFile: () => 'sandbox://studio/pack/1' }))
    .map(record => record.relativePath).filter(name => /source-(textures|skybox)/.test(name)).map(name => name.slice('de_nuke/'.length));
  const map = ['source-textures/materials.json', 'source-textures/vertices.bin', 'source-textures/textures-512.bin'];
  assert.deepEqual(await read(), [...map, 'source-skybox/skybox.json', 'source-skybox/skybox.glb', ...map.map(name => `source-skybox/${name}`)]);
  // Another map's or scene's sky, or one whose scene changed, leaves the map with its panorama.
  for (const more of [{ map: 'de_mirage' }, { scene: hash('repacked') }, { prefab: 'prefabs/de_mirage/sky' }, { glb: entry('skybox.glb', 'other') }, { glb: entry('../scene.glb', 'map') }]) {
    await sky(more);
    assert.deepEqual(await read(), map, JSON.stringify(more));
  }
});

test('CS maps send their source textures as streams, up to the wanted size and pinned to the scene', async t => {
  const { documents } = await fixture(t);
  const root = path.join(documents, 'Valorant-Source', 'maps', 'de_nuke');
  const hash = data => createHash('sha256').update(data).digest('hex');
  await put(root, 'scene.glb', 'map');
  await put(root, 'map-manifest.json', JSON.stringify({schema: 'mvm-map-pack-1', name: 'Nuke', codename: 'de_nuke', scene: {file: 'scene.glb', sha256: hash('map')}}));
  const layer = change => {
    const data = {schema: 'strafe-cs-source-textures-1', map: 'de_nuke', scene: hash('map'), files: {
      512: {file: 'textures-512.bin', sha256: hash('small')}, 1024: {file: 'textures-1024.bin', sha256: hash('large')}, 2048: null, vertices: {file: 'vertices.bin', sha256: hash('paint')}}};
    change?.(data);
    return put(root, 'source-textures/materials.json', JSON.stringify(data));
  };
  await put(root, 'source-textures/textures-512.bin', 'small');
  await put(root, 'source-textures/textures-1024.bin', 'large');
  await put(root, 'source-textures/vertices.bin', 'paint');
  await layer();
  const read = async options => (await readDirectorMap(documents, 'local-nuke', { armorySlots: [], locateFile: record => record.filename, ...options }))
    .filter(record => record.relativePath.includes('/source-textures/')).map(record => `${record.relativePath.split('/').at(-1)}${record.stream ? ' stream' : ''}`);
  assert.deepEqual(await read({ worldDetail: 1024 }), ['materials.json', 'vertices.bin', 'textures-512.bin stream', 'textures-1024.bin stream']);
  assert.deepEqual(await read({ worldDetail: 512 }), ['materials.json', 'vertices.bin', 'textures-512.bin stream']);
  assert.deepEqual(await read({}), [], 'World detail Original reads nothing');
  assert.deepEqual(await read({ worldDetail: 1024, locateFile: undefined }), [], 'a caller that cannot stream gets no texture files');
  await layer(data => { data.files[1024].sha256 = hash('other'); });
  assert.deepEqual(await read({ worldDetail: 1024 }), ['materials.json', 'vertices.bin', 'textures-512.bin stream']);
  await layer(data => { data.files.vertices.sha256 = hash('other'); });
  assert.deepEqual(await read({ worldDetail: 1024 }), []);
  await layer(data => { data.scene = hash('older map'); });
  assert.deepEqual(await read({ worldDetail: 1024 }), []);
});
