import assert from 'node:assert/strict';
import test from 'node:test';
import { filterTakes, formatTakeLength, formatTakeSize, sortTakes } from '../src/take-manager.mjs';

const rows = [
  { id: 'a', name: 'Sample take', mapId: 'local-mirage', size: 6e6, modified: 3, seconds: 118 },
  { id: 'b', name: 'local-nuke-274s-aeb8f2b9', label: 'Nuke take · 4:34', recent: true, mapId: 'local-nuke', size: 14e6, modified: 5, seconds: 274 },
  { id: 'c', name: 'clip 10', mapId: 'local-mirage', size: 2e6, modified: 1, seconds: null },
  { id: 'd', name: 'clip 9', mapId: 'haven', size: 3e6, modified: 2, seconds: 61 },
];
const names = { 'local-mirage': 'Mirage', 'local-nuke': 'Nuke', haven: 'Haven' };

test('takes filter by words in their name or map, by map and by kind', () => {
  const ids = (options) => filterTakes(rows, options, id => names[id]).map(row => row.id);
  assert.deepEqual(ids({ query: 'mirage' }), ['a', 'c']);
  assert.deepEqual(ids({ query: 'nuke take' }), ['b']);
  assert.deepEqual(ids({ map: 'haven' }), ['d']);
  assert.deepEqual(ids({ kind: 'recent' }), ['b']);
  assert.deepEqual(ids({ kind: 'saved', query: 'clip' }), ['c', 'd']);
});

test('takes sort by date, natural name, length and size', () => {
  const ids = sort => sortTakes(rows, sort).map(row => row.id);
  assert.deepEqual(ids('newest'), ['b', 'a', 'd', 'c']);
  assert.deepEqual(ids('oldest'), ['c', 'd', 'a', 'b']);
  assert.deepEqual(ids('name'), ['d', 'c', 'a', 'b']);
  assert.deepEqual(ids('longest'), ['b', 'a', 'd', 'c']);
  assert.deepEqual(ids('largest'), ['b', 'a', 'd', 'c']);
});

test('lengths and sizes read plainly', () => {
  assert.equal(formatTakeLength(274.3), '4:34');
  assert.equal(formatTakeLength(null), '-');
  assert.equal(formatTakeSize(2048), '2 KB');
  assert.equal(formatTakeSize(6391525), '6.1 MB');
  assert.equal(formatTakeSize(14.2e6), '14 MB');
});
