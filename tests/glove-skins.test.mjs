import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GLOVE_EXPORTED_LAYERS,
  GLOVE_SKIN_BY_ID,
  GLOVE_SKINS,
  gloveLayerFor,
} from '../src/glove-skins.mjs';

test('glove-skin inventory covers every glove paint kit in the depot', () => {
  const paints = GLOVE_SKINS.filter(skin => skin.kind === 'paint');
  const defaults = GLOVE_SKINS.filter(skin => skin.kind === 'default');
  assert.equal(paints.length, 94);
  assert.equal(defaults.length, 2);
  assert.equal(paints.filter(skin => skin.kitId.startsWith('glove_')).length, 22, '22 Dead Hand paint kits');
  assert.equal(paints.filter(skin => !skin.kitId.startsWith('glove_')).length, 72, '72 legacy paint kits');
  assert.deepEqual(Object.fromEntries([...new Set(paints.map(skin => skin.family))].map(family =>
    [family, paints.filter(skin => skin.family === family).length])), {
    'Bloodhound Gloves': 4,
    'Broken Fang Gloves': 4,
    'Driver Gloves': 20,
    'Hand Wraps': 12,
    'Hydra Gloves': 4,
    'Moto Gloves': 12,
    'Specialist Gloves': 19,
    'Sport Gloves': 19,
  });
});

test('every glove skin binds to its authored exported hand layer', () => {
  const exported = ['hardknuckle', 'fingerless', 'sporty', 'slick', 'specialist',
    'handwrap', 'motorcycle', 'bloodhound', 'brokenfang'];
  assert.deepEqual(GLOVE_EXPORTED_LAYERS, exported);
  const allowed = new Set(exported);
  const counts = {};
  for (const skin of GLOVE_SKINS) {
    assert.ok(allowed.has(skin.glove), `${skin.id} has glove ${JSON.stringify(skin.glove)}`);
    counts[skin.glove] = (counts[skin.glove] ?? 0) + 1;
    assert.equal(skin.glove, skin.targetGlove, `${skin.id} binds its authored ${skin.targetGlove} layer`);
    assert.equal(gloveLayerFor(skin.id), skin.targetGlove, `${skin.id} resolves ${skin.targetGlove} by default`);
    if (skin.kind === 'paint') {
      assert.equal(gloveLayerFor(skin.id, []), 'sporty',
        `${skin.id} still falls back to sporty when no paint layer is exported`);
    }
  }
  assert.deepEqual(counts, {
    hardknuckle: 1,
    fingerless: 1,
    sporty: 19,
    slick: 20,
    specialist: 19,
    handwrap: 12,
    motorcycle: 12,
    bloodhound: 8,
    brokenfang: 4,
  });
  const paint = GLOVE_SKINS.filter(skin => skin.kind === 'paint');
  assert.deepEqual(Object.fromEntries([...new Set(paint.map(skin => skin.targetGlove))].map(layer =>
    [layer, paint.filter(skin => skin.targetGlove === layer).length])), {
    sporty: 19,
    slick: 20,
    specialist: 19,
    handwrap: 12,
    motorcycle: 12,
    bloodhound: 8,
    brokenfang: 4,
  });
  assert.equal(GLOVE_SKIN_BY_ID.get('hardknuckle').model, 'glove_hardknuckle');
  assert.equal(GLOVE_SKIN_BY_ID.get('fingerless').model, 'glove_fingerless');
  assert.equal(GLOVE_SKIN_BY_ID.get('driver-black').glove, 'slick');
  assert.equal(GLOVE_SKIN_BY_ID.get('hydra-black-green').glove, 'bloodhound',
    'Hydra Gloves share the exported bloodhound layer');
});

test('glove-skin entries expose the required fields and real depot paths', () => {
  assert.equal(GLOVE_SKIN_BY_ID.size, GLOVE_SKINS.length);
  const ids = new Set();
  const kitIds = new Set();
  for (const skin of GLOVE_SKINS) {
    assert.equal(typeof skin.id, 'string');
    assert.ok(skin.id.length > 0);
    assert.ok(!ids.has(skin.id), `duplicate ${skin.id}`);
    ids.add(skin.id);
    assert.equal(typeof skin.name, 'string');
    assert.ok(skin.name.length > 0);
    assert.ok('colorTexture' in skin);
    assert.ok('glove' in skin);
    assert.ok(skin.colorTexture === null || /\.vtex$/.test(skin.colorTexture));
    assert.ok(skin.colorTextureCompiled === null || /\.vtex_c$/.test(skin.colorTextureCompiled));
    assert.match(skin.normalTexture, /\.vtex$/);
    assert.match(skin.normalTextureCompiled, /\.vtex_c$/);
    assert.match(skin.sourcePath, /\.vmat_c$/);
    assert.equal(GLOVE_SKIN_BY_ID.get(skin.id), skin);
    if (skin.kind === 'paint') {
      assert.ok(skin.kitId && !kitIds.has(skin.kitId), `duplicate ${skin.kitId}`);
      kitIds.add(skin.kitId);
      assert.match(skin.compositePath, /\.vcompmat_c$/);
      assert.ok(skin.colorTexture !== null || skin.colorTints.length > 0,
        `${skin.id} needs a colour map or authored tints`);
    } else {
      assert.equal(skin.kitId, null);
      assert.equal(skin.compositePath, null);
    }
  }
});

test('the three proxy glove kits name their real source material', () => {
  const proxies = GLOVE_SKINS.filter(skin => skin.proxy);
  assert.deepEqual(proxies.map(skin => skin.kitId).sort(), [
    'glove_driver_brocade_flower_red',
    'glove_driver_dragon_scale_red',
    'sporty_jaguar',
  ]);
  assert.equal(GLOVE_SKIN_BY_ID.get('driver-brocade-flower-red').sourcePath,
    'items/assets/paintkits/volatile_02/glove_driver_brocade_flower_blue.vmat_c');
  assert.equal(GLOVE_SKIN_BY_ID.get('driver-dragon-scale-red').sourcePath,
    'items/assets/paintkits/volatile_02/glove_driver_snakeskin_red.vmat_c');
  assert.equal(GLOVE_SKIN_BY_ID.get('sport-jaguar').sourcePath,
    'gloves/textiles/sporty_jaguar.vmat_c');
});
