import test from 'node:test';
import assert from 'node:assert/strict';
import { CUT_MODES, cutModeAt, cutSpans, normalizeCameraCuts, removeCameraCut, upsertCameraCut } from '../src/camera-cuts.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

test('cuts keep valid cameras in time order, one per moment', () => {
  const cuts = normalizeCameraCuts([
    { t: 4, mode: 'pov' }, { t: 1, mode: 'path' }, { t: -1, mode: 'wide' }, { t: 2, mode: 'free' }, { t: 'x', mode: 'wide' },
    null, { t: 4.00001, mode: 'follow' },
  ]);
  assert.deepEqual(cuts, [{ t: 1, mode: 'path' }, { t: 4, mode: 'follow' }]);
  assert.deepEqual(normalizeCameraCuts('nope'), []);
  assert.deepEqual(Object.keys(CUT_MODES), ['pov', 'follow', 'wide', 'path']);
});

test('adding a cut near another replaces it, and removing finds it', () => {
  let cuts = upsertCameraCut([], { t: 2, mode: 'follow' }, 1 / 64);
  cuts = upsertCameraCut(cuts, { t: 5, mode: 'path' }, 1 / 64);
  cuts = upsertCameraCut(cuts, { t: 2.01, mode: 'wide' }, 1 / 64);
  assert.deepEqual(cuts, [{ t: 2.01, mode: 'wide' }, { t: 5, mode: 'path' }]);
  assert.deepEqual(removeCameraCut(cuts, 5.005, 1 / 64), [{ t: 2.01, mode: 'wide' }]);
  assert.deepEqual(removeCameraCut(cuts, 3, 1 / 64), cuts);
});

test('each moment films with the latest cut, first person before the first', () => {
  const cuts = [{ t: 2, mode: 'path' }, { t: 5, mode: 'pov' }, { t: 7, mode: 'follow' }];
  assert.equal(cutModeAt(cuts, 0), 'pov');
  assert.equal(cutModeAt(cuts, 1.999), 'pov');
  assert.equal(cutModeAt(cuts, 2), 'path');
  assert.equal(cutModeAt(cuts, 6), 'pov');
  assert.equal(cutModeAt(cuts, 30), 'follow');
  assert.equal(cutModeAt([], 3), 'pov');
});

test('cut spans cover the take for the timeline', () => {
  const cuts = [{ t: 0, mode: 'path' }, { t: 3, mode: 'pov' }, { t: 12, mode: 'wide' }];
  assert.deepEqual(cutSpans(cuts, 10), [[0, 3, 'path'], [3, 10, 'pov']]);
  assert.deepEqual(cutSpans([{ t: 4, mode: 'follow' }], 10), [[0, 4, 'pov'], [4, 10, 'follow']]);
  assert.deepEqual(cutSpans([], 10), []);
});

test('cuts travel with the take edit', () => {
  const edit = normalizeTakeEdit({ cameraCuts: [{ t: 3, mode: 'wide' }, { t: 1, mode: 'path' }, { t: 2, mode: 'bogus' }] });
  assert.deepEqual(edit.cameraCuts, [{ t: 1, mode: 'path' }, { t: 3, mode: 'wide' }]);
  assert.deepEqual(normalizeTakeEdit({}).cameraCuts, []);
});
