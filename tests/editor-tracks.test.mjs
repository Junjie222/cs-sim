import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_IDS, newlyKeyedTracks, normalizeHiddenTracks, storedTracks, trackLayout, withTrack } from '../src/editor-tracks.mjs';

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

test('a choice from the old editor shows the camera path again, a choice made now is kept', () => {
  assert.deepEqual([...normalizeHiddenTracks({ hidden: ['path', 'cuts', 'speed'] })], []);
  assert.deepEqual([...normalizeHiddenTracks({ hidden: ['kills', 'path', 'cuts'] })], ['kills']);
  assert.deepEqual([...normalizeHiddenTracks({ hidden: ['path'] })], ['path']);
});

test('a new camera key names the track it is on', () => {
  const key = t => ({ t });
  const film = (keys, more = {}, others) => ({ camera: { id: 1, keys: keys.map(key), ...more }, ...(others && { others }) });
  assert.deepEqual(newlyKeyedTracks(film([]), film([1])), ['path']);
  assert.deepEqual(newlyKeyedTracks(film([1]), film([1], { tracks: { lens: [key(1)] } })), ['lens']);
  assert.deepEqual(newlyKeyedTracks(film([1]), film([1], { tracks: { roll: [key(1)] } })), ['roll']);
  // A camera that comes with keys, as a preset does.
  assert.deepEqual(newlyKeyedTracks(film([]), { camera: { id: 2, keys: [key(1), key(2)] }, others: [film([]).camera] }), ['path']);
});

test('nothing comes back for a key that moved or went, another camera or a film just opened', () => {
  const one = { id: 1, keys: [{ t: 1 }] }, two = { id: 2, keys: [{ t: 1 }, { t: 2 }] };
  assert.deepEqual(newlyKeyedTracks({ camera: one }, { camera: { id: 1, keys: [{ t: 3 }] } }), []);
  assert.deepEqual(newlyKeyedTracks({ camera: two }, { camera: { id: 2, keys: [{ t: 1 }] } }), []);
  assert.deepEqual(newlyKeyedTracks({ camera: one, others: [two] }, { camera: two, others: [one] }), []);
  assert.deepEqual(newlyKeyedTracks(null, { camera: two }), []);
});
