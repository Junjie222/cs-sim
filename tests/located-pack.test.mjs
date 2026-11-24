import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findDirectorExecutable, findDirectorPack, listDirectorMaps, listDirectorCosmetics, readDirectorCosmetic, readDirectorMap, readDirectorPack } from '../src/located-pack.cjs';

const parts = ['Director', '.local', 'preview', 'app'];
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
  return { documents, root };
}

async function put(root, relativePath, data = relativePath) {
  const filename = path.join(root, ...relativePath.split('/'));
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(filename, data);
}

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

test('Director launcher resolves only the known local preview executable', async t => {
  const { documents, root } = await fixture(t);
  await put(root, 'Director-Trial.exe');
  await assert.rejects(findDirectorExecutable(documents));
  await put(root, 'Director.exe');
  assert.equal(await findDirectorExecutable(documents), path.join(root, 'Director.exe'));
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

test('lists and pins checkout-level Lotus and Abyss map packs with manifest alias', async t => {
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
  await assert.rejects(readDirectorPack(documents), /complete prepared Director pack/);
});

test('includes the optional animation bank only if it fits the prepared file limit', async t => {
  const { documents, root } = await fixture(t);
  const haven = 'packs/haven-20261023/maps/Triad/scene.glb';
  const animations = 'source-pov/pov-animations.bin';
  for (const relativePath of [haven, ...weaponPaths, animations]) await put(root, relativePath);

  const validPack = await readDirectorPack(documents);
  const bank = validPack.find(record => record.relativePath === animations);
  assert.equal(Buffer.from(bank.bytes).toString(), animations);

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
  const glb = Buffer.from('glTFfixture');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('fixture')]);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  for (const relativePath of [scene, ...weaponPaths]) await put(root, relativePath);
  await put(root, `${maps}/map-manifest.json`, JSON.stringify({
    schema: 'mvm-map-pack-1', name: 'Haven', codename: 'Triad', scene: { file: 'scene.glb', sha256: hash(scene) },
    layers: { sky_dome: { mesh: { file: mesh, sha256: hash(glb) }, texture: { file: texture, sha256: hash(png) } } },
  }));
  await put(root, `${maps}/${mesh}`, glb);
  await put(root, `${maps}/${texture}`, png);
  const provided = async () => (await readDirectorPack(documents)).filter(file => file.relativePath.startsWith(`${maps}/sky/`));
  assert.deepEqual((await provided()).map(file => file.relativePath), [`${maps}/${mesh}`, `${maps}/${texture}`]);
  await put(root, `${maps}/${texture}`, Buffer.concat([png, Buffer.from('different')]));
  assert.deepEqual(await provided(), []);
});
