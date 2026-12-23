import assert from 'node:assert/strict';
import test from 'node:test';
import { freeMarkerName, loopSpan, markerAt, normalizeLoop, normalizeMarkers, normalizeRange, placeLoopEnd, putMarker, rangeSpan, wrapLoop } from '../src/film-marks.mjs';

test('a range keeps only the ends that were moved', () => {
  assert.equal(normalizeRange({ in: 0, out: 10 }, 10), undefined);
  assert.deepEqual(normalizeRange({ in: 2, out: 10 }, 10), { in: 2 });
  assert.deepEqual(normalizeRange({ in: 0, out: 4 }, 10), { out: 4 });
  assert.deepEqual(rangeSpan({ in: 2 }, 10), { start: 2, end: 10 });
  assert.deepEqual(rangeSpan(undefined, 10), { start: 0, end: 10 });
  assert.equal(normalizeRange({ in: 'x' }, 10), undefined);
});
test('a loop goes round the marks until it gets ends of its own', () => {
  assert.equal(normalizeLoop({ on: false }), undefined);
  assert.deepEqual(loopSpan(normalizeLoop({ on: true }), { in: 2, out: 5 }, 10), { start: 2, end: 5 });
  assert.deepEqual(loopSpan({ on: true, in: 3, out: 20 }, { in: 2, out: 5 }, 10), { start: 3, end: 10 });
  assert.equal(loopSpan({ on: false, in: 3, out: 4 }, undefined, 10), null);
});
test('setting one end of the loop keeps the other, and a crossed end swings to the film\'s', () => {
  assert.deepEqual(placeLoopEnd(undefined, 'in', 4, { in: 2, out: 6 }, 10), { on: true, in: 4, out: 6 });
  assert.deepEqual(placeLoopEnd({ on: true, in: 4, out: 6 }, 'in', 8, undefined, 10), { on: true, in: 8, out: 10 });
  assert.deepEqual(placeLoopEnd({ on: true, in: 4, out: 6 }, 'out', 1, undefined, 10), { on: true, in: 0, out: 1 });
});
test('a wrap keeps the time past the end', () => {
  assert.ok(Math.abs(wrapLoop(5.01, { start: 2, end: 5 }) - 2.01) < 1e-9);
  assert.equal(wrapLoop(4, { start: 2, end: 5 }), 4);
  assert.ok(Math.abs(wrapLoop(11.5, { start: 2, end: 5 }) - 2.5) < 1e-9);
});
test('markers are sorted, named, one to a moment', () => {
  let markers = putMarker([], 3);
  markers = putMarker(markers, 1, '  the   shot ');
  assert.deepEqual(markers, [{ t: 1, name: 'the shot' }, { t: 3, name: 'Marker 1' }]);
  assert.equal(freeMarkerName(markers), 'Marker 2');
  assert.equal(putMarker(markers, 3.001, 'end').length, 2);
  assert.equal(markerAt(markers, 1.005).name, 'the shot');
  assert.deepEqual(normalizeMarkers([{ t: NaN }, null, { t: -1 }]), []);
});
