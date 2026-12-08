import assert from 'node:assert/strict';
import test from 'node:test';
import { cuesBetween, exportCueTimes, takeSoundCues } from '../src/take-audio.mjs';

const frame = (fields = {}) => ({ weapon: 0, shot: false, reloading: false, ...fields });
const take = frames => ({ tickRate: 128, frames });

test('take sound cues follow shots, reloads, equips and scope changes', () => {
  const cues = takeSoundCues(take([
    frame(),
    frame({ shot: true }),
    frame(),
    frame({ shot: true }),
    frame({ reloading: true }),
    frame({ reloading: true }),
    frame(),
    frame({ weapon: 43, equip: true }),
    frame({ weapon: 43, scoped: true }),
    frame({ weapon: 43, scoped: true, scopeLevel: 2 }),
    frame({ weapon: 43, shot: true }),
    frame({ weapon: 12, secondaryShot: true, shot: true }),
  ]));
  assert.deepEqual(cues.map(({ action, slot, index }) => [action, slot, index]), [
    ['fire', 0, 0], ['fire', 0, 1], ['reload', 0, 0],
    ['equip', 43, 0], ['zoomIn', 43, 0], ['zoomIn', 43, 1], ['zoomOut', 43, 0], ['fire', 43, 0],
    ['equip', 12, 0], ['secondary', 12, 0],
  ]);
  assert.equal(cues[0].t, 1 / 128);
});

test('a weapon swap while scoped plays the unzoom of the old weapon', () => {
  const cues = takeSoundCues(take([frame({ weapon: 43, scoped: true }), frame({ weapon: 0 })]));
  assert.deepEqual(cues.map(({ action, slot }) => [action, slot]), [['zoomOut', 43], ['equip', 0]]);
});

test('the first frame never plays a sound', () => {
  assert.deepEqual(takeSoundCues(take([frame({ shot: true, reloading: true, equip: true })])), []);
  assert.deepEqual(takeSoundCues({ tickRate: 128, frames: [] }), []);
});

test('cuesBetween returns the cues in a half-open playback step', () => {
  const cues = [0.1, 0.2, 0.2, 0.5].map(t => ({ t }));
  assert.deepEqual(cuesBetween(cues, 0.1, 0.2).map(cue => cue.t), [0.2, 0.2]);
  assert.deepEqual(cuesBetween(cues, 0, 0.1).map(cue => cue.t), [0.1]);
  assert.deepEqual(cuesBetween(cues, 0.2, 0.2), []);
  assert.deepEqual(cuesBetween(cues, 0.5, 0.4), []);
});

test('export cue times follow the in mark and slow motion', () => {
  const cues = [{ t: 0.5 }, { t: 2 }, { t: 3 }, { t: 4.5 }].map((cue, index) => ({ ...cue, index }));
  const placed = exportCueTimes(cues, 2.5, 4, 0.5);
  // A sound that began before the in mark plays from its middle.
  assert.deepEqual(placed.map(({ cue, at, offset }) => [cue.t, at, offset]), [[0.5, 0, 2], [2, 0, 0.5], [3, 1, 0]]);
  // Sounds from more than three seconds before the in mark are already over.
  assert.equal(exportCueTimes(cues, 4, 5).some(({ cue }) => cue.t === 0.5), false);
});
