import assert from 'node:assert/strict';
import test from 'node:test';
import { clipTimeMap, cuesBetween, exportCueTimes, takeSoundCues } from '../src/take-audio.mjs';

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

test('the export time map stretches the clip by its slow motion and places sounds on it', () => {
  const normal = clipTimeMap(2, 6);
  assert.equal(normal.duration, 4);
  assert.equal(normal.replayTimeAt(1.5), 3.5);
  assert.equal(normal.replayTimeAt(99), 6, 'never past the out mark');
  assert.equal(normal.replayTimeAt(-1), 2);
  const slow = clipTimeMap(2, 6, 0.25);
  assert.equal(slow.duration, 16);
  assert.equal(slow.replayTimeAt(4), 3);
  assert.equal(slow.outputTimeAt(3), 4);
  const cues = [{ t: 3, slot: 0 }];
  assert.deepEqual(exportCueTimes(cues, 2, 6, slow).map(row => row.at), [4]);
  assert.deepEqual(exportCueTimes(cues, 2, 6, 0.25).map(row => row.at), [4]);
});

test('the clip time map reports its speed so weapon sounds can follow the timescale', async () => {
  const { clipTimeMap } = await import('../src/take-audio.mjs');
  assert.equal(clipTimeMap(2, 6, 0.25).speed, 0.25);
  assert.equal(clipTimeMap(2, 6).speed, 1);
});
