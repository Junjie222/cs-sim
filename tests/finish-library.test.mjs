import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { finishSlotForWeapon, loadFinishLibrary } from '../src/finish-library.mjs';
import { gameFile } from './game-files.mjs';

const BASE = 'https://strafe.test/build/finishes/';
const FILE_BASE = 'file:///C:/proj/build/finishes/';
const ROOT = fileURLToPath(new URL('../', import.meta.url));

function readFiles(files = {}) {
  return async url => (Object.hasOwn(files, url) ? files[url] : null);
}

function libraryFrom(manifest, { base = BASE, files = {}, ...options } = {}) {
  return loadFinishLibrary({
    weaponsDir: base,
    manifest,
    readText: readFiles(files),
    ...options,
  });
}

test('finishSlotForWeapon maps CS2 entities and aliases to the stable armory slots', () => {
  const expected = {
    weapon_ak47: 0,
    weapon_glock: 1,
    weapon_knife_karambit: 12,
    weapon_p250: 32,
    weapon_knife_m9_bayonet: 33,
    weapon_knife_m9: 33,
    weapon_knife_t: 34,
    weapon_knife_default_t: 34,
    weapon_knife: 34,
    weapon_knife_ct: 35,
    weapon_knife_default_ct: 35,
    weapon_knife_butterfly: 36,
    weapon_awp: 43,
    weapon_deagle: 44,
    weapon_usp_silencer: 45,
    weapon_fiveseven: 46,
    weapon_tec9: 47,
    weapon_cz75a: 48,
    weapon_hkp2000: 49,
    weapon_revolver: 50,
    weapon_m4a1: 51,
    weapon_m4a1_silencer: 52,
    weapon_galilar: 53,
    weapon_famas: 54,
    weapon_sg556: 55,
    weapon_aug: 56,
    weapon_ssg08: 57,
    weapon_g3sg1: 58,
    weapon_scar20: 59,
    weapon_mp9: 60,
    weapon_mac10: 61,
    weapon_mp7: 62,
    weapon_mp5sd: 63,
    weapon_ump45: 64,
    weapon_p90: 65,
    weapon_bizon: 66,
    weapon_nova: 67,
    weapon_xm1014: 68,
    weapon_sawedoff: 69,
    weapon_mag7: 70,
    weapon_elite: 71,
    weapon_m249: 72,
    weapon_negev: 73,
    weapon_knife_bayonet: 74,
    weapon_knife_flip: 75,
    weapon_knife_gut: 76,
    weapon_knife_tactical: 77,
    weapon_knife_falchion: 78,
    weapon_knife_bowie: 79,
    weapon_knife_survival_bowie: 79,
    weapon_knife_push: 80,
    weapon_knife_ursus: 81,
    weapon_knife_navaja: 82,
    weapon_knife_gypsy_jackknife: 82,
    weapon_knife_stiletto: 83,
    weapon_knife_widowmaker: 84,
    weapon_knife_talon: 84,
    weapon_knife_css: 85,
    weapon_knife_cord: 86,
    weapon_knife_canis: 87,
    weapon_knife_outdoor: 88,
    weapon_knife_skeleton: 89,
    weapon_knife_kukri: 90,
  };
  for (const [weapon, slot] of Object.entries(expected)) {
    assert.equal(finishSlotForWeapon(weapon), slot, weapon);
  }
  assert.equal(finishSlotForWeapon(' WEAPON_AWP '), 43);
  assert.equal(finishSlotForWeapon('Weapon_M4A1_Silencer'), 52);
  for (const invalid of [null, undefined, 0, {}, [], 'weapon_taser', 'ak47', '']) {
    assert.equal(finishSlotForWeapon(invalid), null, String(invalid));
  }
});

test('v2 slots manifest resolves URLs against weaponsDir and returns frozen sorted slots', async () => {
  const library = await libraryFrom({
    schemaVersion: 2,
    generatedAt: '2026-12-14T07:15:19+00:00',
    slots: {
      53: [{
        id: '1147',
        name: 'Destroyer',
        kitName: 'cu_galil_destroyer',
        weapon: 'weapon_galilar',
        swatchUrl: '../../assets/finishes/1147/swatch.png',
        colorUrl: 'textures/1147-cu_galil_destroyer/color.png',
        normalUrl: 'textures/1147-cu_galil_destroyer/normal.png',
      }],
      0: [
        {
          id: '836',
          name: 'Aztec',
          kitName: 'cu_ak47_aztec',
          weapon: 'weapon_ak47',
          swatchUrl: 'textures/836-cu_ak47_aztec/swatch.png',
          colorUrl: 'textures/836-cu_ak47_aztec/color.png',
          normalUrl: 'textures/836-cu_ak47_aztec/normal.png',
        },
        {
          id: '1001',
          name: 'Zulu',
          kitName: 'cu_ak47_zulu',
          weapon: 'weapon_ak47',
          colorUrl: 'textures/1001-cu_ak47_zulu/color.png',
        },
      ],
    },
  });

  assert.equal(library.slotCount, 2);
  assert.equal(library.size, 2);
  assert.equal(library.finishCount, 3);
  assert.equal(library.skipped, 0);
  assert.deepEqual(library.warnings, []);
  assert.deepEqual(Object.keys(library.slots), ['0', '53']);
  assert.deepEqual(library.get(0).map(finish => finish.id), ['836', '1001']);

  const [aztec, zulu] = library.get(0);
  assert.deepEqual(aztec, {
    id: '836',
    name: 'Aztec',
    kitName: 'cu_ak47_aztec',
    swatchUrl: `${BASE}textures/836-cu_ak47_aztec/swatch.png`,
    previewUrl: `${BASE}textures/836-cu_ak47_aztec/swatch.png`,
    colorUrl: `${BASE}textures/836-cu_ak47_aztec/color.png`,
    normalUrl: `${BASE}textures/836-cu_ak47_aztec/normal.png`,
  });
  assert.equal(zulu.colorUrl, `${BASE}textures/1001-cu_ak47_zulu/color.png`);
  assert.equal(zulu.normalUrl, null);
  assert.equal(zulu.swatchUrl, zulu.colorUrl, 'missing swatch falls back to color');
  assert.equal(zulu.previewUrl, zulu.swatchUrl, 'missing preview falls back to swatchUrl');
  assert.equal(library.get(53)[0].swatchUrl, 'https://strafe.test/assets/finishes/1147/swatch.png');
  assert.equal(library.get(53)[0].previewUrl, library.get(53)[0].swatchUrl);
  assert.equal(library.get(53)[0].colorUrl, `${BASE}textures/1147-cu_galil_destroyer/color.png`);

  assert.equal(library.manifest.schemaVersion, 2);
  assert.equal(library.manifest.generatedAt, '2026-12-14T07:15:19+00:00');
  assert.equal(library.manifest.kitsUrl, `${BASE}kits.json`);
  assert.equal(library.manifest.texturesUrl, `${BASE}textures/manifest.json`);
  assert.equal(library.manifest.swatchesUrl, null);

  assert.equal(Object.isFrozen(library), true);
  assert.equal(Object.isFrozen(library.slots), true);
  assert.equal(Object.isFrozen(library.get(0)), true);
  assert.equal(Object.isFrozen(aztec), true);
  assert.deepEqual(Object.keys(aztec), ['id', 'name', 'kitName', 'swatchUrl', 'previewUrl', 'colorUrl', 'normalUrl']);
  assert.equal(aztec.image, aztec.swatchUrl);
  assert.equal(Object.getOwnPropertyDescriptor(aztec, 'image').enumerable, false);

  assert.equal(library[0], library.get(0));
  assert.equal(library[53], library.get('53'));
  assert.equal(library.finishesFor('53'), library.get(53));
  assert.equal(library.has(0), true);
  assert.equal(library.has('53'), true);
  assert.equal(library.has(99), false);
  assert.deepEqual([...library.keys()], [0, 53]);
  assert.deepEqual([...library.values()].map(list => list.length), [2, 1]);
  assert.deepEqual([...library].map(([slot, list]) => [slot, list.length]), [[0, 2], [53, 1]]);
  assert.deepEqual(library.get(99), []);
  assert.equal(Object.isFrozen(library.get(99)), true);
});

test('explicit slot and slots fields win over the weapon table and v2 slots may be an array of groups', async () => {
  const library = await libraryFrom({
    slots: [{
      slot: 0,
      finishes: [
        { id: 'from-group', name: 'From Group', weapon: 'weapon_awp', colorUrl: 'textures/from-group.png' },
        { id: 'explicit-one', name: 'Explicit One', weapon: 'weapon_ak47', slot: 43, colorUrl: 'textures/explicit-one.png' },
        { id: 'multi', name: 'Multi', weapon: 'weapon_awp', slots: ['0', 53], colorUrl: 'textures/multi.png' },
      ],
    }],
  });

  assert.deepEqual(library.get(0).map(finish => finish.id), ['from-group', 'multi']);
  assert.deepEqual(library.get(43).map(finish => finish.id), ['explicit-one']);
  assert.equal(library.get(53)[0].id, 'multi');
  assert.equal(library.manifest.schemaVersion, null);
});

test('flat kit-id manifest maps weapons, honours explicit slot, and resolves root-relative URLs', async () => {
  const library = await libraryFrom({
    836: {
      name: 'Aztec',
      kitName: 'cu_ak47_aztec',
      weapon: 'weapon_ak47',
      swatchUrl: 'textures/836/swatch.png',
      colorUrl: 'textures/836/color.png',
      normalUrl: 'textures/836/normal.png',
    },
    900: {
      name: 'AWP Thing',
      weapon: 'weapon_awp',
      colorUrl: 'textures/900/color.png',
    },
    901: {
      id: '901',
      name: 'Explicit',
      weapon: 'weapon_ak47',
      slot: 43,
      colorUrl: '/served/901/color.png',
      swatchUrl: '',
    },
  });

  assert.equal(library.slotCount, 2);
  assert.deepEqual(library.get(0).map(finish => [finish.id, finish.name]), [['836', 'Aztec']]);
  assert.deepEqual(library.get(43).map(finish => finish.id), ['900', '901']);

  const aztec = library.get(0)[0];
  assert.equal(aztec.colorUrl, `${BASE}textures/836/color.png`);
  assert.equal(aztec.normalUrl, `${BASE}textures/836/normal.png`);
  assert.equal(aztec.swatchUrl, `${BASE}textures/836/swatch.png`);

  const awp = library.get(43).find(finish => finish.id === '900');
  assert.equal(awp.colorUrl, `${BASE}textures/900/color.png`);
  assert.equal(awp.normalUrl, null);
  assert.equal(awp.swatchUrl, awp.colorUrl, 'omitted swatch falls back to color');

  const explicit = library.get(43).find(finish => finish.id === '901');
  assert.equal(explicit.colorUrl, 'https://strafe.test/served/901/color.png');
  assert.equal(explicit.swatchUrl, explicit.colorUrl, 'empty swatch falls back to color');
});

test('compact kits.json normalizes against decoded textures/manifest.json records', async () => {
  const library = await libraryFrom(
    {
      836: {
        name: 'cu_ak47_aztec',
        weapon: 'weapon_ak47',
        files: { color: 'materials/models/weapons/customization/paints/ak47_aztec.vtex', normal: null },
      },
      837: {
        name: 'cu_ak47_jaguar',
        weapon: 'weapon_ak47',
        files: {
          color: 'materials/models/weapons/customization/paints/ak_jaguar.vtex',
          normal: 'materials/models/weapons/customization/paints/ak_jaguar_normal.vtex',
        },
      },
    },
    {
      textureManifest: {
        schemaVersion: 1,
        results: [
          {
            kitIndex: '836',
            name: 'cu_ak47_aztec',
            folder: 'C:\\finishes\\textures\\836-cu_ak47_aztec',
            textures: {
              color: [{
                vtex: 'materials/models/weapons/customization/paints/ak47_aztec.vtex_c',
                png: 'C:\\finishes\\textures\\836-cu_ak47_aztec\\color.png',
              }],
            },
            status: 'color-only',
          },
          {
            kitIndex: '837',
            name: 'cu_ak47_jaguar',
            textures: {
              color: [{ png: 'textures/837/color.png' }],
              normal: [{ png: 'textures/837/normal.png' }],
            },
            status: 'both',
          },
        ],
      },
    },
  );

  assert.equal(library.finishCount, 2);
  assert.deepEqual(library.get(0).map(finish => finish.id), ['836', '837']);
  const [aztec, jaguar] = library.get(0);
  assert.equal(aztec.colorUrl, 'file:///C:/finishes/textures/836-cu_ak47_aztec/color.png');
  assert.equal(aztec.normalUrl, null);
  assert.equal(aztec.swatchUrl, aztec.colorUrl);
  assert.equal(jaguar.colorUrl, `${BASE}textures/837/color.png`);
  assert.equal(jaguar.normalUrl, `${BASE}textures/837/normal.png`);
  assert.equal(jaguar.swatchUrl, jaguar.colorUrl);
});

test('fallback swatch prefers explicit and report swatches and otherwise uses colorUrl', async () => {
  const report = JSON.stringify({
    schemaVersion: 1,
    textures: 'build\\finishes\\textures',
    out: 'assets\\finishes',
    kits: [
      { kitId: '836', swatch: 'assets\\finishes\\836\\swatch.png', preview: 'assets/finishes/836/preview.png' },
      { kitId: '900', preview: 'assets\\finishes\\900\\preview.png' },
      { kitId: '901', swatch: 'assets\\finishes\\report\\901.png' },
    ],
  });
  const library = await libraryFrom(
    {
      slots: {
        0: [
          { id: '836', name: 'Aztec', colorUrl: 'textures/836/color.png' },
          { id: '900', name: 'Report Preview', colorUrl: 'textures/900/color.png' },
          { id: '901', name: 'Explicit', colorUrl: 'textures/901/color.png', swatchUrl: '../../assets/finishes/901/swatch.png' },
          { id: '902', name: 'Source Swatch', colorUrl: 'textures/902/color.png', swatchUrl: 'materials/902.vmat_c?x=1' },
          { id: '903', name: 'Color Only', colorUrl: 'textures/903/color.png' },
        ],
      },
    },
    { files: { [`${BASE}swatches-report.json`]: report } },
  );

  const byId = new Map(library.get(0).map(finish => [finish.id, finish]));
  assert.equal(library.manifest.swatchesUrl, `${BASE}swatches-report.json`);
  assert.equal(byId.get('836').swatchUrl, 'https://strafe.test/assets/finishes/836/swatch.png');
  assert.equal(byId.get('900').swatchUrl, 'https://strafe.test/assets/finishes/900/preview.png');
  assert.equal(byId.get('901').swatchUrl, 'https://strafe.test/assets/finishes/901/swatch.png', 'explicit swatch wins over report');
  assert.equal(byId.get('902').swatchUrl, byId.get('902').colorUrl, '.vmat swatch falls back to color');
  assert.equal(byId.get('903').swatchUrl, byId.get('903').colorUrl);
});

test('previewUrl prefers manifest preview fields then report preview then swatchUrl', async () => {
  const report = JSON.stringify({
    schemaVersion: 1,
    textures: 'build\\finishes\\textures',
    out: 'assets\\finishes',
    kits: [
      { kitId: '836', swatch: 'assets\\finishes\\836\\swatch.png', preview: 'assets\\finishes\\836\\preview.png' },
      { kitId: '900', preview: 'assets/finishes/900/preview.png' },
      { kitId: '901', swatch: 'assets/finishes/901/swatch.png', preview: 'assets/finishes/901/preview.png' },
      { kitId: '902', swatch: 'assets/finishes/902/swatch.png', preview: 'assets/finishes/902/preview.png' },
      { kitId: '903', swatch: 'assets/finishes/903/swatch.png' },
      { kitId: '906', swatch: 'assets/finishes/906/swatch.png', preview: 'assets/finishes/906/report-preview.png' },
    ],
  });
  const textureManifest = {
    results: [
      {
        kitIndex: '906',
        name: 'cu_ak47_row',
        previewUrl: 'textures/906/row-preview.png',
        textures: { color: [{ png: 'textures/906/color.png' }] },
      },
    ],
  };
  const library = await libraryFrom(
    {
      schemaVersion: 2,
      slots: {
        0: [
          {
            id: '836',
            name: 'Aztec',
            kitName: 'cu_ak47_aztec',
            swatchUrl: '../../assets/finishes/836/swatch.png',
            previewUrl: '../../assets/finishes/836/hero-preview.png',
            colorUrl: 'textures/836/color.png',
            normalUrl: 'textures/836/normal.png',
          },
          { id: '900', name: 'Report Preview Only', colorUrl: 'textures/900/color.png' },
          {
            id: '901',
            name: 'Nested Preview Object',
            preview: { preview: 'textures/901/preview.png' },
            colorUrl: 'textures/901/color.png',
          },
          {
            id: '902',
            name: 'Preview String',
            preview: 'textures/902/manifest-preview.png',
            swatchUrl: 'textures/902/swatch.png',
            colorUrl: 'textures/902/color.png',
          },
          {
            id: '903',
            name: 'Swatch Only',
            swatchUrl: '../../assets/finishes/903/swatch.png',
            colorUrl: 'textures/903/color.png',
          },
          { id: '904', name: 'No Art', colorUrl: 'textures/904/color.png' },
          {
            id: '905',
            name: 'Source Preview Ignored',
            previewUrl: 'materials/models/905.vtex_c',
            swatchUrl: '../../assets/finishes/905/swatch.png',
            colorUrl: 'textures/905/color.png',
          },
          { id: '906', name: 'Row Preview', colorUrl: 'textures/906/color.png' },
        ],
      },
    },
    {
      files: { [`${BASE}swatches-report.json`]: report },
      textureManifest,
    },
  );

  const byId = new Map(library.get(0).map(finish => [finish.id, finish]));
  assert.equal(byId.get('836').previewUrl, 'https://strafe.test/assets/finishes/836/hero-preview.png');
  assert.equal(byId.get('836').swatchUrl, 'https://strafe.test/assets/finishes/836/swatch.png');
  assert.equal(byId.get('836').colorUrl, `${BASE}textures/836/color.png`);
  assert.equal(byId.get('836').normalUrl, `${BASE}textures/836/normal.png`);

  assert.equal(byId.get('900').previewUrl, 'https://strafe.test/assets/finishes/900/preview.png');
  assert.equal(byId.get('900').swatchUrl, 'https://strafe.test/assets/finishes/900/preview.png');

  assert.equal(byId.get('901').previewUrl, `${BASE}textures/901/preview.png`);
  assert.equal(byId.get('901').swatchUrl, 'https://strafe.test/assets/finishes/901/swatch.png');

  assert.equal(byId.get('902').previewUrl, `${BASE}textures/902/manifest-preview.png`);
  assert.equal(byId.get('902').swatchUrl, `${BASE}textures/902/swatch.png`);

  assert.equal(byId.get('903').swatchUrl, 'https://strafe.test/assets/finishes/903/swatch.png');
  assert.equal(byId.get('903').previewUrl, byId.get('903').swatchUrl);

  assert.equal(byId.get('904').swatchUrl, `${BASE}textures/904/color.png`);
  assert.equal(byId.get('904').previewUrl, byId.get('904').swatchUrl);

  assert.equal(byId.get('905').previewUrl, 'https://strafe.test/assets/finishes/905/swatch.png');

  assert.equal(byId.get('906').previewUrl, `${BASE}textures/906/row-preview.png`);
  assert.equal(byId.get('906').swatchUrl, 'https://strafe.test/assets/finishes/906/swatch.png');
});

test('display names prefer explicit manifest labels over internal kit tokens', async () => {
  const library = await libraryFrom(
    {
      schemaVersion: 2,
      slots: {
        0: [
          {
            id: '14',
            name: 'Lamination',
            kitName: 'hy_ak47lam',
            preview: { name: 'hy_ak47lam', preview: 'textures/14/preview.png' },
            colorUrl: 'textures/14/color.png',
          },
          {
            id: '106',
            name: 'm4a1s_vaporwave',
            displayName: 'Vaporwave',
            kitName: 'm4a1s_vaporwave',
            colorUrl: 'textures/106/color.png',
          },
          {
            id: '118',
            name: 'm4a4_fusion',
            label: 'Fusion',
            kitName: 'm4a4_fusion',
            colorUrl: 'textures/118/color.png',
          },
          {
            id: '836',
            name: 'Aztec',
            kitName: 'cu_ak47_aztec',
            display: '#PaintKit_Internal_Token',
            colorUrl: 'textures/836/color.png',
          },
          {
            id: '837',
            name: 'cu_ak47_jaguar',
            kitName: 'cu_ak47_jaguar',
            display: '#PaintKit_Jaguar',
            colorUrl: 'textures/837/color.png',
          },
          {
            id: '838',
            kitName: 'cu_ak47_redline',
            colorUrl: 'textures/838/color.png',
          },
          {
            id: '839',
            name: 'Redline',
            label: 'cu_ak47_redline',
            kitName: 'cu_ak47_redline',
            colorUrl: 'textures/839/color.png',
          },
        ],
      },
    },
    {
      files: {
        [`${BASE}textures/manifest.json`]: JSON.stringify({
          results: [{ kitIndex: '14', name: 'hy_ak47lam' }],
        }),
        [`${BASE}swatches-report.json`]: JSON.stringify({
          out: 'assets/finishes',
          kits: [{ kitId: '14', name: 'hy_ak47lam', preview: 'assets/finishes/14/preview.png' }],
        }),
      },
    },
  );

  const byId = new Map(library.get(0).map(finish => [finish.id, finish]));
  assert.equal(byId.get('14').name, 'Lamination');
  assert.equal(byId.get('14').kitName, 'hy_ak47lam');
  assert.equal(byId.get('106').name, 'Vaporwave');
  assert.equal(byId.get('118').name, 'Fusion');
  assert.equal(byId.get('836').name, 'Aztec');
  assert.equal(byId.get('837').name, 'Jaguar');
  assert.equal(byId.get('838').name, 'cu_ak47_redline');
  assert.equal(byId.get('839').name, 'Redline');
  assert.deepEqual(
    library.get(0).map(finish => finish.name),
    ['Aztec', 'cu_ak47_redline', 'Fusion', 'Jaguar', 'Lamination', 'Redline', 'Vaporwave'],
  );
});

test('invalid rows are skipped with warnings while valid rows still load', async () => {
  const library = await libraryFrom({
    ok: { id: 'ok', name: 'Valid', weapon: 'weapon_ak47', colorUrl: 'textures/ok.png' },
    'null-row': null,
    'string-row': 'not a finish',
    'array-row': [],
    'empty-row': {},
    'source-only': {
      name: 'SourceOnly',
      weapon: 'weapon_ak47',
      colorUrl: 'materials/models/x.vtex',
      files: { color: 'materials/models/x.vtex_c' },
    },
    'no-slot': { name: 'NoSlot', weapon: 'weapon_taser', colorUrl: 'textures/no-slot.png' },
    'bad-slot': { name: 'BadSlot', weapon: 'weapon_unknown', slot: -2, colorUrl: 'textures/bad-slot.png' },
    'bad-normal': {
      name: 'BadNormal',
      weapon: 'weapon_awp',
      colorUrl: 'textures/bad-normal.png',
      normalUrl: 42,
      swatchUrl: {},
    },
  });

  assert.equal(library.finishCount, 2);
  assert.equal(library.skipped, 4);
  assert.deepEqual(library.get(0).map(finish => finish.id), ['ok']);
  assert.deepEqual(library.get(43).map(finish => finish.id), ['bad-normal']);
  assert.equal(library.get(43)[0].normalUrl, null);
  assert.equal(library.get(43)[0].swatchUrl, library.get(43)[0].colorUrl);
  assert.deepEqual(library.warnings, [
    'empty-row (empty-row): no decoded color PNG; finish skipped.',
    'SourceOnly (source-only): no decoded color PNG; finish skipped.',
    'NoSlot (no-slot): no app slot for weapon weapon_taser; finish skipped.',
    'BadSlot (bad-slot): no app slot for weapon weapon_unknown; finish skipped.',
  ]);

  const empty = await libraryFrom({
    bad: { name: 'Bad', weapon: 'weapon_ak47', colorUrl: 'materials/models/a.vtex' },
  });
  assert.equal(empty.finishCount, 0);
  assert.equal(empty.slotCount, 0);
  assert.match(empty.warnings.at(-1), /No decoded finishes were found/);
});

test('duplicate ids within a slot collapse to one finish and fill a missing normal', async () => {
  const library = await libraryFrom({
    slots: {
      0: [
        {
          id: '836',
          name: 'First',
          kitName: 'cu_ak47_aztec',
          swatchUrl: 'textures/836/swatch.png',
          colorUrl: 'textures/836/color.png',
        },
        {
          id: '836',
          name: 'Second',
          kitName: 'cu_ak47_aztec_alt',
          colorUrl: 'textures/other/color.png',
          normalUrl: 'textures/836/normal.png',
        },
        {
          id: '836',
          name: 'Other Slot',
          slot: 43,
          colorUrl: 'textures/awp/color.png',
        },
      ],
    },
  });

  assert.equal(library.finishCount, 2);
  assert.equal(library.get(0).length, 1);
  const finish = library.get(0)[0];
  assert.equal(finish.name, 'First');
  assert.equal(finish.colorUrl, `${BASE}textures/836/color.png`);
  assert.equal(finish.normalUrl, `${BASE}textures/836/normal.png`);
  assert.equal(finish.swatchUrl, `${BASE}textures/836/swatch.png`);
  assert.equal(library.get(43)[0].colorUrl, `${BASE}textures/awp/color.png`);
});

test('path safety: source textures are ignored and Windows/UNC paths become encoded file URLs', async () => {
  const library = await libraryFrom(
    {
      slots: {
        0: [
          {
            id: 'win',
            name: 'Win',
            colorUrl: 'C:\\Art Dir\\kit#1?.png',
            normalUrl: '\\\\server\\share\\kit normal.png',
            swatchUrl: 'textures\\swatch dir\\kit 1.png',
          },
          {
            id: 'rel',
            name: 'Rel',
            colorUrl: 'textures\\kit 1\\color.png',
            normalUrl: 'materials/models/X.VTEX_C?cache=1',
            swatchUrl: '..\\..\\assets\\finishes\\836\\swatch.png',
          },
          {
            id: 'data',
            name: 'Data',
            colorUrl: 'data:image/png;base64,AAAA',
            swatchUrl: 'blob:https://strafe.test/123',
          },
          {
            id: 'folder',
            name: 'Folder',
            folder: 'C:\\Art Dir\\Kit 1',
            colorUrl: 'color.png',
            swatchUrl: 'swatch.png',
          },
        ],
      },
    },
    { base: FILE_BASE },
  );

  const byId = new Map(library.get(0).map(finish => [finish.id, finish]));
  assert.equal(byId.get('win').colorUrl, 'file:///C:/Art%20Dir/kit%231%3F.png');
  assert.equal(byId.get('win').normalUrl, 'file://server/share/kit%20normal.png');
  assert.equal(byId.get('win').swatchUrl, 'file:///C:/proj/build/finishes/textures/swatch%20dir/kit%201.png');
  assert.equal(byId.get('rel').colorUrl, 'file:///C:/proj/build/finishes/textures/kit%201/color.png');
  assert.equal(byId.get('rel').normalUrl, null, '.vtex_c source path is not exposed');
  assert.equal(byId.get('rel').swatchUrl, 'file:///C:/proj/assets/finishes/836/swatch.png');
  assert.equal(byId.get('data').colorUrl, 'data:image/png;base64,AAAA');
  assert.equal(byId.get('data').swatchUrl, 'blob:https://strafe.test/123');
  assert.equal(byId.get('folder').colorUrl, 'file:///C:/Art%20Dir/Kit%201/color.png');
  assert.equal(byId.get('folder').normalUrl, null);
  assert.equal(byId.get('folder').swatchUrl, 'file:///C:/Art%20Dir/Kit%201/swatch.png');
});

test('missing files fall back to manifest.json only for the default kits.json read', async () => {
  await assert.rejects(
    loadFinishLibrary(),
    error => error instanceof TypeError && /requires weaponsDir/.test(error.message),
  );

  const fallbackUrl = `${BASE}manifest.json`;
  const fallback = await libraryFrom(undefined, {
    files: {
      [fallbackUrl]: JSON.stringify({
        schemaVersion: 2,
        slots: {
          0: [{ id: 'f', name: 'Fallback', weapon: 'weapon_ak47', colorUrl: 'textures/f.png' }],
        },
      }),
    },
  });
  assert.equal(fallback.finishCount, 1);
  assert.equal(fallback.get(0)[0].colorUrl, `${BASE}textures/f.png`);
  assert.equal(fallback.manifest.schemaVersion, 2);

  await assert.rejects(
    libraryFrom(undefined, { files: {} }),
    error => error.status === 404 && /Finish manifest not found: .*\/manifest\.json/.test(error.message),
  );

  await assert.rejects(
    loadFinishLibrary({
      manifestUrl: `${BASE}kits.json`,
      readText: readFiles({ [fallbackUrl]: JSON.stringify({ slots: {} }) }),
    }),
    error => error.status === 404 && error.message.includes('/kits.json'),
    'an explicit manifestUrl does not fall back',
  );

  await assert.rejects(
    libraryFrom(
      { slots: { 0: [{ id: 'x', name: 'X', weapon: 'weapon_ak47', colorUrl: 'textures/x.png' }] } },
      { textureManifestUrl: `${BASE}textures/explicit.json` },
    ),
    error => error.status === 404 && /Finish texture manifest not found: .*explicit\.json/.test(error.message),
  );

  await assert.rejects(
    loadFinishLibrary({ manifest: '{' }),
    /finish manifest string is not valid JSON/i,
  );

  const missingDir = pathToFileURL(path.join(ROOT, 'tests', '__missing_finish_fixture__')).href + '/';
  await assert.rejects(
    loadFinishLibrary({ weaponsDir: missingDir }),
    error => error.status === 404 && error.message.includes(`${missingDir}manifest.json`),
  );
});

test('build/finishes kits.json and textures/manifest.json load with existing PNGs', async t => {
  const finishDir = path.join(ROOT, 'build', 'finishes');
  const kitsPath = path.join(finishDir, 'kits.json');
  const texturesPath = path.join(finishDir, 'textures', 'manifest.json');
  if (!existsSync(kitsPath) || !existsSync(texturesPath)) {
    return t.skip('build/finishes workspace is not present');
  }
  const kits = JSON.parse(readFileSync(kitsPath, 'utf8'));
  const textures = JSON.parse(readFileSync(texturesPath, 'utf8'));
  const decodedIds = new Set(
    (textures.results ?? [])
      .filter(row => Array.isArray(row?.textures?.color) && row.textures.color.some(item => typeof item?.png === 'string' && item.png))
      .map(row => String(row.kitIndex)),
  );
  if (!decodedIds.size) return t.skip('textures/manifest.json has no decoded colour PNGs');

  const library = await loadFinishLibrary({ weaponsDir: pathToFileURL(finishDir).href });
  assert.equal(fileURLToPath(library.manifest.kitsUrl), kitsPath);
  assert.equal(fileURLToPath(library.manifest.texturesUrl), texturesPath);
  assert.ok(library.finishCount > 0, 'at least one decoded finish loads');

  const swatchesPath = path.join(finishDir, 'swatches-report.json');
  if (existsSync(swatchesPath)) {
    assert.equal(fileURLToPath(library.manifest.swatchesUrl), swatchesPath);
  }

  // The workspace names its swatches in assets/finishes, which the player's library holds.
  const onDisk = url => existsSync(fileURLToPath(url)) || Boolean(gameFile(path.relative(ROOT, fileURLToPath(url)).replaceAll('\\', '/')));
  const loadedIds = new Set();
  for (const [slot, finishes] of library) {
    for (const finish of finishes) {
      loadedIds.add(finish.id);
      const kit = kits[finish.id];
      assert.ok(kit, `kit ${finish.id} exists in kits.json`);
      assert.equal(slot, finishSlotForWeapon(kit.weapon), `kit ${finish.id} slot`);
      assert.equal(finish.colorUrl.startsWith('file:'), true);
      assert.equal(existsSync(fileURLToPath(finish.colorUrl)), true, `colour PNG exists for ${finish.id}`);
      if (finish.normalUrl) {
        assert.equal(existsSync(fileURLToPath(finish.normalUrl)), true, `normal PNG exists for ${finish.id}`);
      }
      assert.equal(onDisk(finish.swatchUrl), true, `swatch exists for ${finish.id}`);
      assert.equal(onDisk(finish.previewUrl), true, `preview exists for ${finish.id}`);
      assert.equal(finish.image, finish.swatchUrl);
    }
  }
  for (const id of loadedIds) {
    assert.equal(decodedIds.has(id), true, `loaded finish ${id} comes from decoded results`);
  }
});
