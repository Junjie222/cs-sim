import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPORT_PRESET_FIELDS, EXPORT_PRESETS, matchExportPreset } from '../src/export-presets.mjs';

test('every export preset sets every preset field and is recognised again', () => {
  for (const [id, preset] of Object.entries(EXPORT_PRESETS)) {
    assert.deepEqual(Object.keys(preset.values).sort(), [...EXPORT_PRESET_FIELDS].sort(), id);
    assert.equal(matchExportPreset(preset.values), id);
  }
});

test('a hand-edited control turns the preset back to custom', () => {
  const values = { ...EXPORT_PRESETS.frag.values, 'video-fps': '30' };
  assert.equal(matchExportPreset(values), 'custom');
  assert.equal(matchExportPreset({}), 'custom');
});
