import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_IDS, normalizeHiddenTracks, storedTracks, trackLayout, withTrack } from '../src/editor-tracks.mjs';

test('the tracks run in timeline order', () => {
  assert.deepEqual(TRACK_IDS, ['highlights', 'kills', 'path', 'effects']);
});

test('every track starts shown', () => {
  const hidden = normalizeHiddenTracks(null);
  assert.equal(hidden.size, 0);
  assert.deepEqual(trackLayout(hidden).index, { highlights: 0, kills: 1, path: 2, effects: 3 });
  assert.equal(trackLayout(hidden).count, 4);
});

test('hidden tracks close the gap they leave', () => {
  const layout = trackLayout(new Set(['highlights', 'kills']));
  assert.equal(layout.count, 2);
  assert.equal(layout.index.path, 0);
  assert.equal(layout.index.effects, 1);
  assert.deepEqual(layout.hidden, ['highlights', 'kills']);
});

test('every track can go, leaving the ruler alone', () => {
  assert.equal(trackLayout(new Set(TRACK_IDS)).count, 0);
});

test('a choice survives storage and nonsense falls back', () => {
  const hidden = withTrack(normalizeHiddenTracks(null), 'highlights', false);
  const stored = JSON.parse(JSON.stringify(storedTracks(hidden)));
  assert.deepEqual([...normalizeHiddenTracks(stored)], ['highlights']);
  assert.deepEqual([...normalizeHiddenTracks({ hidden: ['nope', 'kills'] })], ['kills']);
  assert.deepEqual([...normalizeHiddenTracks('junk')], []);
  assert.deepEqual([...normalizeHiddenTracks({ hidden: 'kills' })], []);
});

test('the removed cuts and speed tracks in a stored choice are ignored', () => {
  assert.deepEqual([...normalizeHiddenTracks({ hidden: ['kills', 'cuts', 'speed'] })], ['kills']);
});

test('showing and hiding a track leaves the original alone', () => {
  const start = new Set(['kills']);
  assert.ok(!withTrack(start, 'kills', true).has('kills'));
  assert.ok(withTrack(start, 'path', false).has('path'));
  assert.ok(start.has('kills') && !start.has('path'));
  assert.deepEqual([...withTrack(start, 'bogus', false)], ['kills']);
});
