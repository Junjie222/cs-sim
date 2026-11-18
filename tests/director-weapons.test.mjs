import assert from 'node:assert/strict';
import test from 'node:test';
import { directorButterflyName, loadDirectorWeapon, resolveDirectorWeaponFiles } from '../src/director-weapons.mjs';

function file(path, contents = '') {
  const result = new File([contents], path.split('/').at(-1));
  Object.defineProperty(result, 'webkitRelativePath', { value: path });
  return result;
}

const material = (name, path) => ({ name, base_color: { file: path } });
const rifle = {
  code: 'AK', rig: { file: 'weapons/AK.glb' },
  materials: [material('AK_S0_MI', 'weapons/AK.png')],
  attachments: [
    { socket: 'Magazine_Main', rig: { file: 'attachments/AKMag.glb' }, materials: [material('AK_S0_MI', 'attachments/AKMag.png')] },
    { socket: 'Magazine_Extra', rig: { file: 'attachments/spare.glb' } },
  ],
};
const pistol = {
  code: 'Revolver', rig: { file: 'weapons/Revolver.glb' },
  materials: [material('Revolver_S0_MI', 'weapons/Revolver.png')],
  attachments: [{ socket: 'Magazine_Extra', rig: { file: 'attachments/spare.glb' } }],
};

test('recognizes the two prepared Director weapons, their textures, and only the mounted magazine', async () => {
  const paths = ['weapons/AK.glb', 'weapons/AK.png', 'weapons/Revolver.glb', 'weapons/Revolver.png', 'attachments/AKMag.glb', 'attachments/AKMag.png'];
  const files = paths.map(path => file(`Director/source-pov/${path}`));
  files.push(file('Director/source-pov/pov-manifest.json', JSON.stringify({ schema: 'mvm-pov-rigs-1', weapons: [pistol, rifle] })));
  const [vandal, sheriff] = await resolveDirectorWeaponFiles(files);
  assert.deepEqual([vandal.slot, sheriff.slot], [0, 1]);
  assert.deepEqual(vandal, { slot: 0, filename: 'AK.glb', kind: 'director', model: files[0], texture: files[1], magazine: files[4], magazineTexture: files[5] });
  assert.deepEqual(sheriff, { slot: 1, filename: 'Revolver.glb', kind: 'director', model: files[2], texture: files[3] });
});

test('requires selected files under the manifest directory and rejects a traversing path', async () => {
  const manifest = entry => file('source-pov/pov-manifest.json', JSON.stringify({ schema: 'mvm-pov-rigs-1', weapons: [entry] }));
  await assert.rejects(resolveDirectorWeaponFiles([manifest(rifle), file('different/weapons/AK.glb')]), /AK\.glb/);
  await assert.rejects(resolveDirectorWeaponFiles([manifest({ ...rifle, rig: { file: '../weapons/AK.glb' } })]), /relative path/);
});

test('uses a reload copy only when the prepared weapon identifies the same model on its extra socket', async () => {
  const weapon = { ...rifle, attachments: [rifle.attachments[0], { ...rifle.attachments[0], socket: 'Magazine_Extra' }] };
  const files = [file('source-pov/pov-manifest.json', JSON.stringify({ schema: 'mvm-pov-rigs-1', weapons: [weapon] })),
    ...['weapons/AK.glb', 'weapons/AK.png', 'attachments/AKMag.glb', 'attachments/AKMag.png'].map(path => file('source-pov/' + path))];
  const [ready] = await resolveDirectorWeaponFiles(files);
  assert.equal(ready.reloadMagazine, true);
});

test('loads supplemental weapon records from their own manifest while sharing the base hands', async () => {
  const base = 'source-pov/';
  const manifest = (directory, weapons) => file(`${directory}pov-manifest.json`, JSON.stringify({ schema: 'mvm-pov-rigs-1', weapons }));
  const textures = ['weapons/AK.glb', 'weapons/AK.png', 'attachments/AKMag.glb', 'attachments/AKMag.png',
    'agents/AggroBot.glb', 'agents/AggroBot-FP_AggroBot_S0_MI.png'].map(path => file(base + path));
  const bandit = {
    code: 'AutoPistol', rig: { file: 'weapons/AutoPistol.glb' },
    materials: [material('AutoPistol_S0_MI', 'weapons/AutoPistol-AutoPistol_S0_MI.png')],
  };
  const model = file(`${base}local/weapons/AutoPistol.glb`);
  const image = file(`${base}local/weapons/AutoPistol-AutoPistol_S0_MI.png`);
  const files = [manifest(base, [rifle]), manifest(`${base}local/`, [bandit]), ...textures, model, image];
  const records = await resolveDirectorWeaponFiles(files);
  assert.deepEqual(records.map(row => row.slot), [0, 26]);
  assert.equal(records[1].model, model);
  assert.equal(records[1].handsModel, textures[4]);
  assert.deepEqual((await resolveDirectorWeaponFiles(files.filter(item => item !== image))).map(row => row.slot), [0]);
});

test('recognizes the exact prepared Yoru butterfly as an optional melee slot', async () => {
  const manifest = file('Director/source-pov/pov-manifest.json', JSON.stringify({ schema: 'mvm-pov-rigs-1', weapons: [] }));
  const model = file('Director/source-cosmetics/library/c1bb052de24be136139f1bbc84b1e7d6ba3ba7afaaaa2e30edba4db4a74afbd3.glb');
  const texture = file('Director/source-cosmetics/library/15b8f99620ddaa4844d917c95fe06cfaadb828894f4a5ca08402fd3caad77723.png');
  await assert.rejects(resolveDirectorWeaponFiles([manifest, model]), /no prepared/);
  const records = await resolveDirectorWeaponFiles([manifest, model, texture]);
  assert.deepEqual(records, [{ slot: 12, filename: directorButterflyName, kind: 'director', model, texture }]);
});

test('rejects unrecognized records and non-PNG or oversized texture dimensions before decoding', async () => {
  await assert.rejects(loadDirectorWeapon({ slot: 2 }), /supported Director weapon slot/);
  const png = new Uint8Array(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const widthAndHeight = new DataView(png.buffer);
  widthAndHeight.setUint32(16, 32768);
  widthAndHeight.setUint32(20, 32768);
  for (const texture of [new Blob(['wrong image data']), new Blob([png])]) {
    await assert.rejects(loadDirectorWeapon({ slot: 0, model: new Blob(), texture }), /PNG/);
  }
});
