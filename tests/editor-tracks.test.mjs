import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_HIDDEN_TRACKS, TRACK_IDS, normalizeHiddenTracks, storedTracks, trackLayout, withTrack } from '../src/editor-tracks.mjs';

test('the tracks run in timeline order', () => {
  assert.deepEqual(TRACK_IDS, ['highlights', 'kills', 'path', 'cuts', 'speed']);
});

test('cuts start hidden, everything else shown', () => {
  const hidden = normalizeHiddenTracks(null);
  assert.deepEqual([...hidden], [...DEFAULT_HIDDEN_TRACKS]);
  assert.deepEqual(trackLayout(hidden).index, { highlights: 0, kills: 1, path: 2, cuts: 0, speed: 3 });
  assert.equal(trackLayout(hidden).count, 4);
});

test('hidden tracks close the gap they leave', () => {
  const layout = trackLayout(new Set(['highlights', 'path']));
  assert.equal(layout.count, 3);
  assert.equal(layout.index.kills, 0);
  assert.equal(layout.index.cuts, 1);
  assert.equal(layout.index.speed, 2);
  assert.deepEqual(layout.hidden, ['highlights', 'path']);
});

test('every track can go, leaving the ruler alone', () => {
  assert.equal(trackLayout(new Set(TRACK_IDS)).count, 0);
});

test('a choice survives storage and nonsense falls back', () => {
  const hidden = withTrack(normalizeHiddenTracks(null), 'highlights', false);
  const stored = JSON.parse(JSON.stringify(storedTracks(hidden)));
  assert.deepEqual([...normalizeHiddenTracks(stored)], ['highlights', 'cuts']);
  assert.deepEqual([...normalizeHiddenTracks({ hidden: ['nope', 'kills'] })], ['kills']);
  assert.deepEqual([...normalizeHiddenTracks('junk')], ['cuts']);
  assert.deepEqual([...normalizeHiddenTracks({ hidden: 'kills' })], ['cuts']);
});

test('showing and hiding a track leaves the original alone', () => {
  const start = new Set(['cuts']);
  assert.ok(!withTrack(start, 'cuts', true).has('cuts'));
  assert.ok(withTrack(start, 'kills', false).has('kills'));
  assert.ok(start.has('cuts') && !start.has('kills'));
  assert.deepEqual([...withTrack(start, 'bogus', false)], ['cuts']);
});
