import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOOK, lookForPreset, normalizeLook } from '../src/editor-look.mjs';
import { lookPresetFile, normalizeUserLooks, parseLookPreset, saveUserLook } from '../src/look-preset.mjs';

const night = lookForPreset('night');

test('an export sidecar round-trips the look and re-times its keys to the clip', () => {
  const file = lookPresetFile({ name: 'Night pull', map: 'Mirage', look: night, clipStart: 2, clipEnd: 6,
    lookTracks: { fog: [{ t: 3, v: 0.2, outType: 'linear' }, { t: 5, v: 0.9 }] } });
  assert.equal(file.format, 'strafe-look');
  const parsed = parseLookPreset(JSON.stringify(file));
  assert.equal(parsed.name, 'Night pull');
  assert.equal(parsed.look.skybox, 'night');
  assert.equal(parsed.look.preset, 'custom', 'an imported look is not mistaken for the built-in preset');
  assert.deepEqual(parsed.lookTracks.fog.map(key => key.t), [1, 3]);
  assert.equal(parsed.lookTracks.fog[1].v, 0.9);
  assert.equal(parsed.lookTracks.fog[0].outType, 'linear');
});

test('a sidecar written with whole-look keys still imports, as tracks', () => {
  const parsed = parseLookPreset(JSON.stringify({ format: 'strafe-look', look: night, clipStart: 1,
    lookKeys: [{ t: 2, look: { ...night, fog: 0 } }, { t: 4, look: { ...night, fog: 0.9 } }], lookInterpolation: 'hold' }));
  assert.deepEqual(parsed.lookTracks.fog.map(key => [key.t, key.v, key.outType]), [[1, 0, 'hold'], [3, 0.9, 'hold']]);
});

test('a saved take is a preset source too, and junk is refused with a message', () => {
  const parsed = parseLookPreset(JSON.stringify({ frames: [], edit: { look: { ...DEFAULT_LOOK, fog: 0.5 } } }));
  assert.equal(parsed.look.fog, 0.5);
  assert.deepEqual(parsed.lookTracks, {});
  assert.throws(() => parseLookPreset('not json'), /not a look preset/);
  assert.throws(() => parseLookPreset(JSON.stringify({ format: 'strafe-look' })), /no look/);
  assert.throws(() => parseLookPreset('42'), /not a look preset/);
});

test('saved looks replace by name, keep valid ids and drop junk', () => {
  let { list, id } = saveUserLook([], '  My grade ', night);
  assert.equal(list.length, 1);
  assert.match(id, /^my-grade-[a-z0-9]+$/);
  ({ list } = saveUserLook(list, 'MY GRADE', { ...night, fog: 0.7 }));
  assert.equal(list.length, 1);
  assert.equal(list[0].look.fog, 0.7);
  ({ list } = saveUserLook(list, 'Second', DEFAULT_LOOK));
  assert.equal(list.length, 2);
  assert.throws(() => saveUserLook(list, '   ', DEFAULT_LOOK), /Enter a preset name/);
  assert.deepEqual(normalizeUserLooks([{ id: 'Bad Id', name: 'x', look: {} }, { id: 'ok', name: '', look: {} }, null, 'x']), []);
  assert.equal(normalizeUserLooks('nope').length, 0);
});

test('a look may name a saved preset, but not an inherited property', () => {
  assert.equal(normalizeLook({ preset: 'user:my-grade-abc' }).preset, 'user:my-grade-abc');
  assert.equal(normalizeLook({ preset: 'toString' }).preset, 'default');
  assert.equal(normalizeLook({ preset: 'user:../x' }).preset, 'default');
});
