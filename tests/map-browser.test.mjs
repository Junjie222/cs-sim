import assert from 'node:assert/strict';
import test from 'node:test';
import prepared from '../src/prepared-catalog.cjs';
import {
  MAP_GROUPS, jumpRecordLabel, mapBadgeUrl, mapBrowserView, mapGameName, mapGroup, mapLabels, mapSearchRank, mapSiteLetters, mapTag, unknownMapsText,
  createMapBrowser, moveInGrid, normalizeMapBrowserState, withRecentMap,
} from '../src/map-browser.mjs';
import { createPage } from './fake-dom.mjs';

const map = (id, name, code, rest = {}) => ({ id, name, code, external: true, ...rest });
const MAPS = [
  { id: 'v1', name: 'Ascent', code: 'Ascent', game: 'valorant', region: 'Venice, Italy', sites: '2 Sites · Mechanical Doors' },
  map('mirage', 'Mirage', 'de_mirage', { pool: 'comp', sites: 'A / B · Mid Window', tagline: 'Window hops' }),
  map('dust2', 'Dust II', 'de_dust2', { pool: 'comp' }),
  map('cache', 'Cache', 'de_cache'),
  map('shoots', 'Shoots', 'ar_shoots'),
  map('office', 'Office', 'cs_office'),
  map('baxter', 'KZ Baxter', 'kz_baxter', { pool: 'lj', solo: true, region: 'CS:GO LJ / KZ' }),
  map('gomirage', 'Mirage', 'csgo_de_mirage'),
  map('gocbble', 'Cobblestone', 'csgo_de_cbble'),
  map('goassault', 'Assault', 'csgo_cs_assault', { sites: 'Hostage · Warehouse' }),
  map('goshoots', 'Shoots', 'csgo_ar_shoots', { region: 'CS:GO' }),
];
const all = new Set(MAPS.map(row => row.id));
const view = options => mapBrowserView({ maps: MAPS, installed: all, ...options });
const listed = result => result.sections.map(section => [section.id, section.maps.map(row => row.id)]);

test('with the set-up a missing map is listed when the app can make it or a pack of its kind is there', () => {
  const makes = id => ['mirage', 'dust2', 'office'].includes(id);
  const names = (installed, more) => listed(view({ installed: new Set(installed), showMissing: true, makes, ...more })).flatMap(([, ids]) => ids);
  assert.deepEqual(names(['mirage']), ['mirage', 'dust2', 'office']);
  assert.deepEqual(names(['mirage', 'gomirage']).filter(id => id.startsWith('go')).sort(), ['goassault', 'gocbble', 'gomirage', 'goshoots']);
  assert.equal(names(['mirage', 'gomirage']).includes('baxter'), false);
  assert.equal(names(['mirage'], { makes: null }).includes('cache'), true, 'without the set-up all of them, as before');
  assert.equal(names(['cache']).includes('cache'), true, 'an installed one is always there');
  const none = view({ installed: new Set(['mirage']), makes, query: 'office' });
  assert.deepEqual([none.empty, none.absent.map(row => row.id)], ['not-installed', ['office']]);
  assert.equal(view({ installed: new Set(['mirage']), makes, query: 'baxter' }).empty, 'no-match');
});

test('a map finds its group from its codename, and the catalogue can override it', () => {
  assert.deepEqual(MAPS.map(mapGroup), ['other', 'active', 'active', 'cs2', 'arms', 'hostage', 'kz', 'csgo', 'csgo', 'hostage', 'arms']);
  assert.equal(mapGroup(map('x', 'X', 'surf_beginner')), 'kz');
  assert.equal(mapGroup(map('x', 'X', 'csgo_kz_beginnerblock')), 'kz');
  assert.equal(mapGroup(map('x', 'X', 'de_cache', { group: 'active' })), 'active');
  assert.equal(mapGroup(map('x', 'X', 'de_cache', { group: 'nonsense' })), 'cs2');
  assert.equal(mapGroup(undefined), 'other');
});

test('every catalogue map has a group, a unique label and a codename that works as a picture name', () => {
  const groups = new Set(MAP_GROUPS.map(group => group.id));
  for (const row of prepared.standardMaps) {
    assert.ok(groups.has(mapGroup(row)), row.id);
    assert.match(row.code, /^[A-Za-z0-9_-]+$/);
  }
  const labels = [...mapLabels(prepared.standardMaps).values()];
  assert.equal(new Set(labels).size, labels.length);
  // The names the smoke tools look for (data-map-name) stay on the CS2 maps.
  for (const [id, name] of [['local-mirage', 'Mirage'], ['local-dust2', 'Dust II'], ['local-train', 'Train']]) {
    assert.equal(mapLabels(prepared.standardMaps).get(id), name);
  }
});

test('the CS:GO and CS2 versions of a map can be told apart', () => {
  assert.equal(mapLabels(MAPS).get('mirage'), 'Mirage');
  assert.equal(mapLabels(MAPS).get('gomirage'), 'Mirage (CS:GO)');
  assert.equal(mapLabels(MAPS).get('goshoots'), 'Shoots (CS:GO)');
  assert.deepEqual(MAPS.map(mapTag), ['VAL', '', '', '', '', '', 'LJ', 'CS:GO', 'CS:GO', 'CS:GO', 'CS:GO']);
  assert.equal(mapGameName(MAPS[7]), 'Counter-Strike: Global Offensive');
  assert.equal(mapGameName(MAPS[1]), 'Counter-Strike 2');
  assert.equal(mapGameName(MAPS[0]), 'Valorant');
  assert.equal(mapGameName({ name: 'Mystery', code: 'mystery' }), '', 'a map the catalogue does not know gets no guessed game');
  assert.equal(mapTag({ name: 'Mystery', code: 'mystery' }), '');
  // A CS:GO map borrows the badge of its bare codename; a map neither game knows has none.
  assert.equal(mapBadgeUrl(MAPS[7]), 'assets/map-thumbs/badge-de_mirage.png');
  assert.equal(mapBadgeUrl(MAPS[6]), null);
});

test('enemy sites follow the map', () => {
  assert.deepEqual(mapSiteLetters(MAPS[1]), ['a', 'b']);
  assert.deepEqual(mapSiteLetters(MAPS[4]), []);
  assert.deepEqual(mapSiteLetters(MAPS[5]), []);
  assert.deepEqual(mapSiteLetters(MAPS[6]), []);
  const site = id => mapSiteLetters(prepared.standardMaps.find(row => row.id === id));
  assert.deepEqual(site('local-haven'), ['a', 'b', 'c']);
  assert.deepEqual(site('local-lotus'), ['a', 'b', 'c']);
  assert.deepEqual(site('local-csgo-lake'), ['a']);
  assert.deepEqual(mapSiteLetters({ code: 'csgo_gd_cbble', sites: 'B Site · Wingman' }), ['b']);
});

test('the full list is grouped in order, with only installed maps', () => {
  assert.deepEqual(listed(view()), [['active', ['mirage', 'dust2']], ['cs2', ['cache']], ['csgo', ['gocbble', 'gomirage']],
    ['arms', ['shoots', 'goshoots']], ['hostage', ['goassault', 'office']], ['kz', ['baxter']], ['other', ['v1']]]);
  const some = view({ installed: new Set(['mirage', 'cache']) });
  assert.deepEqual(listed(some), [['active', ['mirage']], ['cs2', ['cache']]]);
  assert.deepEqual(some.chips.map(chip => [chip.id, chip.count]), [['all', 2], ['active', 1], ['cs2', 1]]);
  // The Valorant map is only listed once one of those is installed.
  assert.equal(view({ installed: new Set(['mirage']), showMissing: true }).total, MAPS.length - 1);
  assert.equal(view({ installed: new Set(['v1']), showMissing: true }).total, MAPS.length);
  const unseen = view({ installed: new Set(['mirage']), query: 'ascent' });
  assert.deepEqual([unseen.total, unseen.empty], [0, 'no-match']);
});

test('favourites and recent maps come first and are listed once', () => {
  const result = view({ favourites: ['gomirage'], recents: ['gone', 'cache', 'gomirage', 'office', 'shoots', 'baxter', 'mirage'] });
  assert.deepEqual(listed(result).slice(0, 2), [['favourites', ['gomirage']], ['recent', ['cache', 'office', 'shoots', 'baxter']]]);
  const ids = result.sections.flatMap(section => section.maps.map(row => row.id));
  assert.equal(new Set(ids).size, MAPS.length);
  assert.equal(result.first, 'gomirage');
  const active = view({ group: 'active', recents: ['cache', 'dust2'] });
  assert.deepEqual(listed(active), [['recent', ['dust2']], ['active', ['mirage']]]);
});

test('search finds maps by name, codename, spelling and group, best first', () => {
  const search = (query, options) => view({ query, ...options }).sections.flatMap(section => section.maps.map(row => row.id));
  assert.deepEqual(search('mir'), ['mirage', 'gomirage']);
  assert.deepEqual(search('mirage csgo'), ['gomirage']);
  assert.deepEqual(search('dust 2'), ['dust2']);
  assert.deepEqual(search('DUST2'), ['dust2']);
  assert.deepEqual(search('de_cbble'), ['gocbble']);
  assert.deepEqual(search('cbble'), ['gocbble']);
  assert.deepEqual(search('window'), ['mirage']);
  assert.deepEqual(search('warehouse'), ['goassault']);
  assert.deepEqual(search('hostage').sort(), ['goassault', 'office']);
  assert.deepEqual(search('shoots csgo'), ['goshoots']);
  assert.deepEqual(search('mir', { favourites: ['gomirage'] }), ['gomirage', 'mirage']);
  assert.equal(mapSearchRank(MAPS[1], 'zzz'), null);
  // A name that starts with the query beats one that only mentions it.
  assert.ok(mapSearchRank(MAPS[1], 'mir') < mapSearchRank(MAPS[1], 'window'));
});

test('an empty list says what would fill it', () => {
  assert.equal(view({ installed: new Set() }).empty, 'nothing-installed');
  assert.equal(view({ query: 'zzz' }).empty, 'no-match');
  assert.equal(view({ query: 'mirage', group: 'arms' }).empty, 'other-group');
  assert.equal(view({ query: 'cache', installed: new Set(['mirage']) }).empty, 'not-installed');
  assert.equal(view({}).empty, '');
  // A saved group whose maps are gone falls back to the full list.
  assert.equal(view({ installed: new Set(['mirage']), group: 'csgo' }).group, 'all');
});

test('arrow keys follow the tiles as they are drawn', () => {
  const sections = [{ maps: ['a', 'b', 'c', 'd', 'e'] }, { maps: ['f', 'g'] }].map(section => ({ maps: section.maps.map(id => ({ id })) }));
  const go = (id, key, columns = 3) => moveInGrid(sections, id, key, columns);
  assert.equal(go('a', 'ArrowRight'), 'b');
  assert.equal(go('e', 'ArrowRight'), 'f');
  assert.equal(go('a', 'ArrowLeft'), 'a');
  assert.equal(go('g', 'ArrowRight'), 'g');
  assert.equal(go('b', 'ArrowDown'), 'e');
  assert.equal(go('c', 'ArrowDown'), 'e', 'a short row keeps the nearest tile');
  assert.equal(go('e', 'ArrowDown'), 'g', 'the next section starts its own row');
  assert.equal(go('g', 'ArrowDown'), 'g');
  assert.equal(go('b', 'ArrowUp'), 'b');
  assert.equal(go('f', 'ArrowUp'), 'd');
  assert.equal(go('a', 'PageDown'), 'f');
  assert.equal(go('f', 'Home'), 'a');
  assert.equal(go('a', 'End'), 'g');
  assert.equal(go('gone', 'ArrowDown'), 'a');
  assert.equal(go('a', 'KeyQ'), null);
  assert.equal(moveInGrid([], 'a', 'ArrowDown', 3), null);
  assert.equal(go('a', 'ArrowDown', NaN), 'b');
});

test('folders of unknown maps are named in one plain sentence', () => {
  assert.equal(unknownMapsText([]), '');
  assert.equal(unknownMapsText(undefined), '');
  assert.match(unknownMapsText(['my_own_map']), /^my_own_map is in your maps folder, but cs-sim doesn't know this map/);
  assert.match(unknownMapsText(['a', 'b', 'c', 'd', 'e']), /^a, b, c and 2 more are in your maps folder/);
});

test('saved picker state survives old and damaged settings', () => {
  const empty = { favourites: [], recents: [], group: 'all', showMissing: false };
  for (const value of [undefined, null, 'x', 4, [], { favourites: 'x', recents: 9, group: 'gone', showMissing: 1 }]) {
    assert.deepEqual(normalizeMapBrowserState(value), empty);
  }
  assert.deepEqual(normalizeMapBrowserState({ favourites: ['a', 'a', '<b>', 3], recents: ['b'], group: 'csgo', showMissing: true }),
    { favourites: ['a'], recents: ['b'], group: 'csgo', showMissing: true });
  assert.deepEqual(withRecentMap(['a', 'b', 'c'], 'c'), ['c', 'a', 'b']);
  assert.equal(withRecentMap(Array.from({ length: 30 }, (_, i) => `m${i}`), 'new').length, 12);
});

test('the best jump of a map is named once', () => {
  assert.equal(jumpRecordLabel({ BHOP: 300, LJ: 268 }), 'Best LJ 268 u');
  assert.equal(jumpRecordLabel({ JB: 120 }), 'Best JB 120 u');
  assert.equal(jumpRecordLabel(undefined), '');
});

test('the list of maps to add closes when one is begun, and a library without maps starts with the offer', t => {
  const page = createPage();
  t.after(page.restore);
  const rows = [MAPS.find(row => row.id === 'mirage'), MAPS.find(row => row.id === 'dust2'), MAPS.find(row => row.id === 'office')];
  const mount = (installed, showMissing) => {
    const [search, chips, missingToggle, grid] = ['search', 'chips', 'toggle', 'grid'].map(name => page.element(`${name} ${installed} ${showMissing}`));
    const saves = [], state = normalizeMapBrowserState({ showMissing });
    const browser = createMapBrowser({ search, chips, missingToggle, grid, maps: rows, state, onChoose() {}, onMissing() {}, onChange: () => saves.push(state.showMissing), onSetup() {} });
    const update = more => browser.update({ visible: true, installed: new Set(installed), selectedId: 'mirage', disabled: false, setup: true, makes: () => true, ...more });
    return { browser, missingToggle, saves, state, update, tiles: () => grid.querySelectorAll('.map-card').map(node => node.dataset.mapId), notes: () => grid.querySelectorAll('.map-card-note').map(node => node.textContent),
      button: () => grid.querySelector('.primary')?.textContent };
  };
  const player = mount(['mirage'], false);
  player.update();
  assert.deepEqual([player.tiles(), player.missingToggle.textContent], [['mirage'], 'Add maps']);
  player.missingToggle.click();
  assert.deepEqual([player.tiles(), player.notes()], [['mirage', 'dust2', 'office'], ['', 'Add', 'Add']]);
  player.browser.hideMissing();
  assert.deepEqual([player.tiles(), player.saves], [['mirage'], [true, false]]);
  player.browser.hideMissing();
  assert.equal(player.saves.length, 2, 'nothing to fold');

  // Left open the last time: with maps that is the player's own choice, without any it would hide how to begin.
  const before = mount(['mirage'], true);
  before.update();
  assert.equal(before.tiles().length, 3);
  const fresh = mount([], true);
  fresh.update({ disabled: true });
  assert.equal(fresh.state.showMissing, true, 'the library is still being looked through');
  fresh.update();
  assert.deepEqual([fresh.tiles(), fresh.button(), fresh.missingToggle.hidden], [[], 'Set up maps', true]);
  fresh.browser.showMissing();
  fresh.update();
  assert.deepEqual([fresh.tiles().length, fresh.missingToggle.hidden], [3, false], 'but it opens when it is asked for, and can be closed again');
  const older = mount([], true);
  older.update({ setup: false, makes: null });
  assert.deepEqual(older.notes(), ['Not installed', 'Not installed', 'Not installed'], 'without the set-up as before');
});
