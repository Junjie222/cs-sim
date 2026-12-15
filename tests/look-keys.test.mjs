import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOOK, lookForPreset } from '../src/editor-look.mjs';
import { lookKeyAt, normalizeLookKeys, removeLookKey, sameLook, sampleLookKeys, upsertLookKey } from '../src/look-keys.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

const clear = { ...DEFAULT_LOOK, fog: 0, dof: 0, fogColor: '#000000', skybox: 'map' };
const foggy = { ...DEFAULT_LOOK, fog: 0.8, dof: 0.5, focus: 10, fogColor: '#ffffff', skybox: 'storm', letterbox: 2.39 };

test('effect keys blend sliders and colours and switch the sky at the next key', () => {
  const keys = normalizeLookKeys([{ t: 4, look: foggy }, { t: 2, look: clear }]);
  assert.deepEqual(keys.map(key => key.t), [2, 4]);
  const mid = sampleLookKeys(keys, 3);
  assert.ok(Math.abs(mid.fog - 0.4) < 1e-9);
  assert.ok(Math.abs(mid.dof - 0.25) < 1e-9);
  assert.equal(mid.fogColor, '#808080');
  assert.equal(mid.skybox, 'map');
  assert.equal(mid.letterbox, 0);
  assert.equal(sampleLookKeys(keys, 0).fog, 0, 'before the first key holds it');
  assert.equal(sampleLookKeys(keys, 9).skybox, 'storm', 'after the last key holds it');
  assert.equal(sampleLookKeys(keys, 3, 'hold').fog, 0);
  const eased = sampleLookKeys(keys, 2.5, 'ease').fog;
  assert.ok(eased < 0.2 && eased > 0, 'ease starts slower than linear');
  assert.equal(sampleLookKeys([], 1), undefined);
});

test('effect keys upsert, snap, delete and drop junk', () => {
  let keys = upsertLookKey([], 1, clear);
  keys = upsertLookKey(keys, 1.001, foggy);
  assert.equal(keys.length, 1);
  assert.equal(keys[0].look.fog, 0.8);
  keys = upsertLookKey(keys, 3, clear);
  assert.equal(lookKeyAt(keys, 3).t, 3);
  assert.equal(removeLookKey(keys, 3).length, 1);
  assert.deepEqual(normalizeLookKeys([{ t: -1, look: clear }, { t: 1 }, null, { t: 'x', look: clear }]), []);
  assert.equal(normalizeLookKeys([{ t: 1, look: { fog: 9 } }])[0].look.fog, 1, 'values are clamped like any look');
});

test('sameLook ignores the preset name but not a value', () => {
  assert.ok(sameLook({ ...clear, preset: 'custom' }, clear));
  assert.ok(!sameLook({ ...clear, fog: 0.01 }, clear));
  assert.ok(!sameLook({ ...clear, skybox: 'night' }, clear));
});

test('effect keys travel with the take edit and plain edits stay unchanged', () => {
  const edit = normalizeTakeEdit({ look: lookForPreset('night'), lookKeys: [{ t: 1, look: clear }, { t: 2, look: foggy }], lookInterpolation: 'ease' });
  assert.equal(edit.lookKeys.length, 2);
  assert.equal(edit.lookInterpolation, 'ease');
  assert.deepEqual(normalizeTakeEdit(JSON.parse(JSON.stringify(edit))), edit);
  const plain = normalizeTakeEdit({ look: clear });
  assert.equal('lookKeys' in plain, false);
  assert.equal(normalizeTakeEdit({ lookKeys: [{ t: 1, look: clear }], lookInterpolation: 'bogus' }).lookInterpolation, 'linear');
});
