import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOOK, normalizeLook } from '../src/editor-look.mjs';
import { settingsFrom } from '../src/settings-model.mjs';
import { migrateShading, NEUTRAL_SHADING, normalizeShading, settingsFromShading, shadingFromSettings, WARM_SHADING, withShading } from '../src/shading.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

const shadingOf = stored => shadingFromSettings(settingsFrom(migrateShading(stored)));

test('without a choice of the player the image is the map\'s own: no grade at all', () => {
  assert.equal(shadingOf({}), null);
  assert.equal(withShading(DEFAULT_LOOK, null), DEFAULT_LOOK);
  assert.equal(normalizeShading(NEUTRAL_SHADING), null);
  assert.equal(normalizeShading(undefined), null);
});

test('a player who had moved a shading slider keeps the picture they had', () => {
  // Only changed settings are saved, so the others were at the old warm defaults.
  assert.deepEqual(shadingOf({ shadingContrast: 1.2 }), { ...WARM_SHADING, contrast: 1.2 });
  assert.deepEqual(shadingOf(settingsFromShading(WARM_SHADING)), WARM_SHADING);
  // "Neutral" was a choice as well.
  assert.equal(shadingOf(settingsFromShading(NEUTRAL_SHADING)), null);
});

test('the shading goes over any look, and an unchanged pair gives the same object', () => {
  const look = normalizeLook({ ...DEFAULT_LOOK, contrast: 1.1, temperature: -0.1 });
  const shading = normalizeShading({ temperature: 0.24, contrast: 1.06, saturation: 1.12, exposure: 1.02 });
  const shaded = withShading(look, shading);
  assert.ok(Math.abs(shaded.contrast - 1.166) < 0.006);
  assert.ok(Math.abs(shaded.temperature - 0.14) < 0.006);
  assert.equal(withShading(look, shading), shaded);
  assert.notEqual(withShading(look, normalizeShading({ contrast: 1.5 })), shaded);
  assert.equal(look.contrast, 1.1);
});

test('an edited take saves the shading it was edited with, and older edits have none', () => {
  const edit = normalizeTakeEdit({ cameraKeys: [], shading: { ...WARM_SHADING, contrast: 'x' } });
  assert.deepEqual(edit.shading, { ...WARM_SHADING, contrast: 1 });
  assert.deepEqual(normalizeTakeEdit(JSON.parse(JSON.stringify(edit))), edit);
  assert.equal('shading' in normalizeTakeEdit({ cameraKeys: [] }), false);
  assert.equal('shading' in normalizeTakeEdit({ cameraKeys: [], shading: NEUTRAL_SHADING }), false);
});
