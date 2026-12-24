import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { GLOVE_SKIN_BY_ID, GLOVE_SKINS } from '../src/glove-skins.mjs';
import { gameFile } from './game-files.mjs';

// The decoded pictures are made from the games' files and are not in the repository.
const NEEDS_PICTURES = { skip: gameFile('assets/glove-skins') ? false : 'the decoded glove pictures (assets/glove-skins) are not on this PC' };

// The five sets extracted by the glove-skins worker. The preview PNGs are decoded from the
// exact .vtex inputs below; the module keeps those depot paths in colorTexture/normalTexture.
const SAMPLE = [
  {
    id: 'hardknuckle',
    color: 'characters/models/shared/arms/glove_hardknuckle/materials/glove_hardknuckle_black_color_psd_8f00aa00.vtex',
    normal: 'characters/models/shared/arms/glove_hardknuckle/materials/glove_hardknuckle_normal_tga_a8df881b.vtex',
  },
  {
    id: 'fingerless',
    color: 'characters/models/shared/arms/glove_fingerless/materials/glove_fingerless_color_psd_19aa3701.vtex',
    normal: 'characters/models/shared/arms/glove_fingerless/materials/glove_fingerless_normal_tga_5acd72d3.vtex',
  },
  {
    id: 'sport-frosty',
    color: 'items/assets/paintkits/volatile_02/patterns/camo_winter_fleck_color_psd_874224ae.vtex',
    normal: 'characters/models/shared/arms/glove_sporty/materials/sporty_glove_normal_tga_78a7ad1a.vtex',
  },
  {
    id: 'sport-creme-pinstripe',
    color: 'items/assets/paintkits/volatile_02/patterns/glove_sport_pinstripe_color_psd_402a050b.vtex',
    normal: 'items/assets/paintkits/volatile_02/glove_sport_smooth_back_normal_psd_4ee349d5.vtex',
  },
  {
    id: 'sport-red-racer',
    color: 'items/assets/paintkits/volatile_02/patterns/racer_80_color_psd_7a103f47.vtex',
    normal: 'items/assets/paintkits/volatile_02/glove_sport_smooth_back_racer_80_normal_psd_3ad47f72.vtex',
  },
];

function pngSize(relativePath) {
  const file = gameFile(relativePath);
  assert.ok(file, `${relativePath} is missing`);
  const bytes = readFileSync(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length };
}

test('five glove sets keep their exact depot texture paths', () => {
  for (const sample of SAMPLE) {
    const skin = GLOVE_SKIN_BY_ID.get(sample.id);
    assert.ok(skin, `missing ${sample.id}`);
    assert.equal(skin.colorTexture, sample.color, `${sample.id} colour source`);
    assert.equal(skin.normalTexture, sample.normal, `${sample.id} normal source`);
    for (const key of ['previewColorTexture', 'previewNormalTexture']) {
      assert.match(skin[key], /^assets\/glove-skins\/.+\.png$/, `${sample.id} ${key}`);
    }
  }
});

test('the five glove sets have decoded 2K previews', NEEDS_PICTURES, () => {
  for (const { id } of SAMPLE) {
    const skin = GLOVE_SKIN_BY_ID.get(id);
    for (const key of ['previewColorTexture', 'previewNormalTexture']) {
      const png = pngSize(skin[key]);
      assert.ok(png.width >= 1024 && png.height >= 1024, `${id} ${key} is ${png.width}x${png.height}`);
      assert.ok(png.bytes > 100 * 1024, `${id} ${key} looks like a placeholder`);
    }
  }
});

test('every glove kit preview is named after its recorded depot texture', () => {
  const shared = (vtex) => `assets/glove-skins/textures/${vtex.replace(/\.vtex$/, '').replaceAll('/', '_')}.png`;
  const counts = { color: 0, normal: 0 };
  for (const skin of GLOVE_SKINS) {
    assert.ok(skin.previewNormalTexture, `${skin.id} missing normal preview`);
    assert.match(skin.previewNormalTexture, /^assets\/glove-skins\/.+\.png$/, `${skin.id} normal preview path`);
    for (const [key, sourceKey, kind] of [
      ['previewColorTexture', 'colorTexture', 'color'],
      ['previewNormalTexture', 'normalTexture', 'normal'],
    ]) {
      const preview = skin[key];
      if (!preview) {
        assert.equal(skin[sourceKey], null, `${skin.id} ${key} missing without a source texture`);
        continue;
      }
      counts[kind]++;
      if (preview.startsWith('assets/glove-skins/textures/')) {
        assert.equal(preview, shared(skin[sourceKey]), `${skin.id} ${key} names its recorded vtex decode`);
      }
    }
    assert.equal(Boolean(skin.previewColorTexture), skin.colorTexture !== null,
      `${skin.id} colour preview matches colour source presence`);
  }
  assert.deepEqual(counts, { color: 79, normal: 96 });
});

test('every glove kit preview is a real decoded PNG', NEEDS_PICTURES, () => {
  for (const skin of GLOVE_SKINS) {
    for (const key of ['previewColorTexture', 'previewNormalTexture']) {
      if (!skin[key]) continue;
      const png = pngSize(skin[key]);
      assert.ok(png.width >= 256 && png.height >= 256, `${skin.id} ${key} is ${png.width}x${png.height}`);
      assert.ok(png.bytes > 10 * 1024, `${skin.id} ${key} looks like a placeholder`);
    }
  }

  const textures = gameFile('assets/glove-skins/textures');
  assert.ok(textures, 'assets/glove-skins/textures is missing');
  const sharedFiles = readdirSync(textures).filter(name => name.endsWith('.png')).sort();
  assert.equal(sharedFiles.length, 88, 'one shared decode per unique paint-kit colour/normal vtex');
  for (const name of sharedFiles) {
    const png = pngSize(`assets/glove-skins/textures/${name}`);
    assert.ok(png.width >= 256 && png.height >= 256, `${name} is ${png.width}x${png.height}`);
    assert.ok(png.bytes > 10 * 1024, `${name} looks like a placeholder`);
  }
});
