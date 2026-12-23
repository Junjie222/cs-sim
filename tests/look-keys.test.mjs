import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOOK, lookForPreset } from '../src/editor-look.mjs';
import { lookKeysToTracks, normalizeLookKeys } from '../src/look-keys.mjs';
import {
  applyKeyPreset, editKeys, keyRows, moveKeyTime, normalizeLookTracks, presetFields, removeTrackKey, sameLook, sampleLookTracks, sampleTrack, setTrackKey,
  trackKeyAt,
} from '../src/look-tracks.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

const clear = { ...DEFAULT_LOOK, fog: 0, dof: 0, fogColor: '#000000', skybox: 'map' };
const foggy = { ...DEFAULT_LOOK, fog: 0.8, dof: 0.5, focus: 10, fogColor: '#ffffff', skybox: 'storm', letterbox: 2.39 };

test('a setting blends between its keys like After Effects keyframes', () => {
  // Linear keys are a straight line.
  let tracks = setTrackKey({}, 'fog', 2, 0, presetFields('linear'));
  tracks = setTrackKey(tracks, 'fog', 4, 0.8, presetFields('linear'));
  assert.ok(Math.abs(sampleTrack('fog', tracks.fog, 3) - 0.4) < 1e-6);
  assert.ok(Math.abs(sampleTrack('fog', tracks.fog, 2.5) - 0.2) < 1e-6);
  assert.equal(sampleTrack('fog', tracks.fog, 0), 0, 'before the first key holds it');
  assert.equal(sampleTrack('fog', tracks.fog, 9), 0.8, 'after the last key holds it');
  // Easy Ease starts and ends slowly and crosses the middle on time.
  tracks = applyKeyPreset(tracks, [{ prop: 'fog', t: 2 }, { prop: 'fog', t: 4 }], 'easy');
  const slow = sampleTrack('fog', tracks.fog, 2.25);
  assert.ok(slow > 0 && slow < 0.1, `eases out of the first key (${slow})`);
  assert.ok(Math.abs(sampleTrack('fog', tracks.fog, 3) - 0.4) < 1e-6, 'symmetric easy ease is at the midpoint at the midpoint');
  // Hold keeps the value until the next key.
  tracks = applyKeyPreset(tracks, [{ prop: 'fog', t: 2 }], 'hold');
  assert.equal(sampleTrack('fog', tracks.fog, 3.9), 0);
  assert.equal(sampleTrack('fog', tracks.fog, 4), 0.8);
});

test('speed and influence shape the curve and a new key is an Auto Bezier', () => {
  let tracks = setTrackKey({}, 'fog', 0, 0);
  tracks = setTrackKey(tracks, 'fog', 2, 1);
  tracks = setTrackKey(tracks, 'fog', 4, 0);
  assert.equal(tracks.fog[1].auto, true);
  assert.ok(Math.abs(sampleTrack('fog', tracks.fog, 2) - 1) < 1e-9);
  const peak = sampleTrack('fog', tracks.fog, 1.9);
  assert.ok(peak <= 1 && peak > 0.9, 'a peak does not overshoot');
  // A steep out-handle on the first key makes the curve rise faster than linear early on.
  const steep = editKeys(tracks, [{ prop: 'fog', at: 0, changes: { outSpd: 2, outInf: 0.5 } }]);
  assert.equal(steep.fog[0].auto, false, 'editing a handle leaves Auto Bezier');
  assert.ok(sampleTrack('fog', steep.fog, 0.5) > sampleTrack('fog', tracks.fog, 0.5));
  for (let t = 0; t <= 4; t += 0.25) {
    const value = sampleTrack('fog', steep.fog, t);
    assert.ok(value >= 0 && value <= 1, 'values stay inside the setting\'s range');
  }
  // Keys with a handle survive a save and reload unchanged.
  assert.deepEqual(normalizeLookTracks(JSON.parse(JSON.stringify(steep))), steep);
});

test('colours blend and the sky and letterbox switch at the next key', () => {
  let tracks = setTrackKey({}, 'fogColor', 2, '#000000', presetFields('linear'));
  tracks = setTrackKey(tracks, 'fogColor', 4, '#fefefe', presetFields('linear'));
  tracks = setTrackKey(tracks, 'skybox', 2, 'map');
  tracks = setTrackKey(tracks, 'skybox', 4, 'storm');
  // Halfway to the eye, which is darker than halfway between the numbers.
  assert.equal(sampleTrack('fogColor', tracks.fogColor, 3), '#636363');
  // Colour keys from before that blend as they did.
  const old = normalizeLookTracks({ fogColor: tracks.fogColor.map(({ lab: _, ...key }) => key) });
  assert.equal(sampleTrack('fogColor', old.fogColor, 3), '#7f7f7f');
  assert.equal(sampleTrack('skybox', tracks.skybox, 3), 'map');
  assert.equal(sampleTrack('skybox', tracks.skybox, 4), 'storm');
});

test('only keyed settings change; the rest of the look is left alone', () => {
  const tracks = setTrackKey(setTrackKey({}, 'dof', 1, 0), 'dof', 3, 1);
  const base = { ...DEFAULT_LOOK, fog: 0.3, preset: 'night' };
  const look = sampleLookTracks(base, tracks, 2);
  assert.ok(Math.abs(look.dof - 0.5) < 1e-6);
  assert.equal(look.fog, 0.3);
  assert.equal(sampleLookTracks(base, {}, 2), base, 'no keys returns the same look');
});

test('keys snap, replace, move, delete and drop junk', () => {
  let tracks = setTrackKey({}, 'fog', 1, 0.2);
  tracks = setTrackKey(tracks, 'fog', 1.004, 0.6);
  assert.equal(tracks.fog.length, 1);
  assert.equal(tracks.fog[0].v, 0.6);
  tracks = setTrackKey(tracks, 'dof', 1, 0.5);
  assert.deepEqual(keyRows(tracks), [{ t: 1, props: ['fog', 'dof'] }]);
  tracks = moveKeyTime(tracks, 1, 2.5);
  assert.deepEqual(keyRows(tracks).map(row => row.t), [2.5]);
  assert.equal(trackKeyAt(tracks.fog, 2.5).v, 0.6);
  assert.deepEqual(Object.keys(removeTrackKey(tracks, 'dof', 2.5)), ['fog'], 'a track with no keys left is dropped');
  assert.deepEqual(normalizeLookTracks({ fog: [{ t: -1, v: 0.5 }, { t: 1, v: 'x' }, null], bogus: [{ t: 1, v: 1 }], skybox: [{ t: 1, v: 'nope' }] }), {});
  assert.equal(normalizeLookTracks({ fog: [{ t: 1, v: 9 }] }).fog[0].v, 1, 'values are clamped like any look');
});

test('sameLook ignores the preset name but not a value', () => {
  assert.ok(sameLook({ ...clear, preset: 'custom' }, clear));
  assert.ok(!sameLook({ ...clear, fog: 0.01 }, clear));
  assert.ok(!sameLook({ ...clear, skybox: 'night' }, clear));
});

test('old whole-look effect keys become per-setting tracks', () => {
  const keys = normalizeLookKeys([{ t: 4, look: foggy }, { t: 2, look: clear }]);
  assert.deepEqual(keys.map(key => key.t), [2, 4]);
  const tracks = lookKeysToTracks(keys, 'ease');
  assert.deepEqual(tracks.fog.map(key => [key.t, key.v, key.inType, key.outInf, key.outSpd]), [[2, 0, 'bezier', 0.333333, 0], [4, 0.8, 'bezier', 0.333333, 0]]);
  assert.equal(tracks.skybox[1].v, 'storm');
  assert.equal('exposure' in tracks, false, 'a setting that never leaves its default gets no track');
  assert.equal(lookKeysToTracks(keys, 'hold').fog[0].outType, 'hold');
  assert.equal(lookKeysToTracks(keys, 'linear').fog[1].inType, 'linear');
  assert.deepEqual(lookKeysToTracks([], 'linear'), {});
  assert.equal(lookKeysToTracks(keys, 'linear', 2).fog[0].t, 0, 'keys shift back by a clip offset');
});

test('effect keyframes travel with the take edit, and old keys are migrated', () => {
  const edit = normalizeTakeEdit({ look: lookForPreset('night'), lookTracks: { fog: [{ t: 1, v: 0 }, { t: 2, v: 0.8, inType: 'linear' }] } });
  assert.equal(edit.lookTracks.fog.length, 2);
  assert.deepEqual(normalizeTakeEdit(JSON.parse(JSON.stringify(edit))), edit);
  assert.equal('lookTracks' in normalizeTakeEdit({ look: clear }), false);
  const old = normalizeTakeEdit({ look: clear, lookKeys: [{ t: 1, look: clear }, { t: 2, look: foggy }], lookInterpolation: 'ease' });
  assert.equal(old.lookTracks.fog[1].v, 0.8);
  assert.equal('lookKeys' in old, false);
});
