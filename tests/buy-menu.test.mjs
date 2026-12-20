import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { filterFinishes, prettyFinishName } from '../src/buy-menu.mjs';

test('paint-kit file names read as titles', () => {
  assert.equal(prettyFinishName('cu_ak47_aztec', 'AK-47'), 'Aztec');
  assert.equal(prettyFinishName('gs_ak47_gold_arabesque', 'AK-47'), 'Gold Arabesque');
  assert.equal(prettyFinishName('cu_ak_neon_rider', 'AK-47'), 'Neon Rider');
  assert.equal(prettyFinishName('hy_ak47lam_blue', 'AK-47'), 'Lam Blue');
  assert.equal(prettyFinishName('aq_ak47_cartel', 'AK-47'), 'Cartel');
  assert.equal(prettyFinishName('cu_m4a1_s_hyper_beast', 'M4A1-S'), 'Hyper Beast');
});

test('names that already read as titles are left alone', () => {
  assert.equal(prettyFinishName('Neon Rider', 'AK-47'), 'Neon Rider');
  assert.equal(prettyFinishName('Standard Vandal'), 'Standard Vandal');
  assert.equal(prettyFinishName(''), '');
  assert.equal(prettyFinishName(undefined), '');
});

test('a name with nothing left after trimming keeps its own words', () => {
  assert.equal(prettyFinishName('ak47', 'AK-47'), 'Ak47');
});

test('finish search matches every word, on the shown or the raw name', () => {
  const finishes = [
    { id: 'a', name: 'Gold Arabesque', label: 'gs_ak47_gold_arabesque' },
    { id: 'b', name: 'Neon Rider', label: 'cu_ak_neon_rider' },
    { id: 'c', name: 'Gold Rush', label: 'x' },
  ];
  assert.deepEqual(filterFinishes(finishes, '').map(f => f.id), ['a', 'b', 'c']);
  assert.deepEqual(filterFinishes(finishes, 'gold').map(f => f.id), ['a', 'c']);
  assert.deepEqual(filterFinishes(finishes, 'GOLD rush').map(f => f.id), ['c']);
  assert.deepEqual(filterFinishes(finishes, 'cu_ak').map(f => f.id), ['b']);
  assert.deepEqual(filterFinishes(finishes, 'zzz'), []);
});

test('the page mounts the menu and keeps the ids the app reads', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of ['buy', 'buy-menu', 'buy-round', 'buy-done', 'buy-agent-hands', 'skin-status']) {
    assert.equal(html.split(`id="${id}"`).length, 2, `#${id} appears once`);
  }
  assert.ok(!/armory-wheel|armory-panel|skin-menu/.test(html), 'the old wheel, grid and skin wall are gone');
});
