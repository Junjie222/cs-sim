import assert from 'node:assert/strict';
import test from 'node:test';
import { filterTakes, formatTakeLength, formatTakeSize, formatTakeWhen, nextCard, readOnlyTakes, sortTakes, takeLine, takeTitle } from '../src/take-manager.mjs';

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

test('a take kept automatically is called by its map, a saved one by its own name', () => {
  const mapName = id => ({ 'local-csgo-nuke': 'Nuke (CS:GO)' })[id] ?? id;
  assert.equal(takeTitle({ name: 'local-csgo-nuke-29s-c431189e', recent: true, mapId: 'local-csgo-nuke' }, mapName), 'Nuke');
  assert.equal(takeTitle({ name: 'Scene1', mapId: 'local-csgo-nuke' }, mapName), 'Scene1');
  assert.equal(takeTitle({ name: 'odd', recent: true }, mapName), 'odd');
});

test('when a take was made is said the way people do', () => {
  const now = new Date(2026, 11, 23, 0, 46).getTime();
  const when = (...date) => formatTakeWhen(new Date(...date).getTime(), now, 'en-US').replace(/\u202f/g, ' ');
  assert.equal(when(2026, 11, 23, 0, 10), 'today 12:10 AM');
  assert.equal(when(2026, 11, 22, 23, 50), 'yesterday 11:50 PM');
  assert.equal(when(2026, 11, 18, 15, 5), 'Friday 3:05 PM');
  assert.equal(when(2026, 11, 12, 15, 5), 'Dec 12');
  assert.equal(when(2025, 11, 12, 15, 5), 'Dec 12, 2025');
  assert.equal(formatTakeWhen(NaN, now), '');
});

test('the line under a card leaves out what is not known', () => {
  const now = new Date(2026, 11, 23, 12).getTime(), modified = new Date(2025, 0, 2).getTime();
  assert.equal(takeLine({ seconds: 29.3, kills: 3, modified }, now, 'en-US'), '0:29 \u00b7 3 kills \u00b7 Jan 2, 2025');
  assert.equal(takeLine({ seconds: 61, kills: 1, modified }, now, 'en-US'), '1:01 \u00b7 1 kill \u00b7 Jan 2, 2025');
  assert.equal(takeLine({ pending: true, kills: 0, modified }, now, 'en-US'), 'Jan 2, 2025');
  assert.match(takeLine({ valid: false, modified }, now), /cannot open/);
});

test('the arrows go from card to card and stop at the edges', () => {
  // Seven cards in rows of three.
  const go = (code, from) => nextCard(code, from, 7, 3);
  assert.equal(go('ArrowRight', 2), 3);
  assert.equal(go('ArrowRight', 6), 6);
  assert.equal(go('ArrowLeft', 0), 0);
  assert.equal(go('ArrowDown', 1), 4);
  assert.equal(go('ArrowDown', 5), 6, 'a shorter last row');
  assert.equal(go('ArrowDown', 6), 6);
  assert.equal(go('ArrowUp', 1), 1);
  assert.equal(go('ArrowUp', 6), 3);
  assert.equal(go('Home', 5), 0);
  assert.equal(go('End', 0), 6);
  assert.equal(go('KeyA', 0), -1);
});

test('a shell that only lists and reads takes gets a menu without the rest', async () => {
  const api = readOnlyTakes({ listTakes: async () => [{ id: 0, name: 'Scene1', size: 5, modified: 1 }], readTake: async id => ({ text: `take ${id}` }) });
  const { rows } = await api.list(true);
  assert.deepEqual(rows, [{ id: '0', name: 'Scene1', size: 5, modified: 1 }]);
  assert.deepEqual(await api.read(rows[0].id), { text: 'take 0' });
  assert.equal(api.remove ?? api.rename ?? api.keep ?? api.reveal ?? api.openFolder, undefined);
});
