import assert from 'node:assert/strict';
import test from 'node:test';
import prepared from '../src/prepared-catalog.cjs';
import { mapSiteLetters } from '../src/map-browser.mjs';
import { attachMapLocations, createPlaceFinder, parseMapLocations } from '../src/map-locations.mjs';
import { bombSites, MAP_SITES } from '../src/match.mjs';

const scene = 'a'.repeat(64);
const site = (id, x = 0) => ({ id, x, y: 1, z: 2 });
const zone = { min: [-1, 0, -1], max: [1, 2, 1] };
const spawns = count => Array.from({ length: count }, (_, i) => ({ x: i, y: 0, z: 0, yaw: 0 }));

test('a pack can have one, two or three bomb sites, or none', () => {
  for (const ids of ['a', 'ab', 'abc']) {
    const { sites } = parseMapLocations({ scene, sites: [...ids].map(id => site(id)) }, scene);
    assert.deepEqual(sites.map(row => [row.id, row.name]), [...ids].map(id => [id, `${id.toUpperCase()} Site`]));
  }
  assert.deepEqual(parseMapLocations({ scene, sites: [] }, scene), {});
  assert.deepEqual(parseMapLocations({ scene, sites: [site('b'), site('a')] }, scene), {});
  assert.deepEqual(parseMapLocations({ scene, sites: [site('a')] }, 'b'.repeat(64)), {});
  assert.deepEqual(parseMapLocations(null), {});
  assert.deepEqual(parseMapLocations({ sites: [{ ...site('a'), box: zone }] }).sites[0].box, zone);
  assert.equal('box' in parseMapLocations({ sites: [{ ...site('a'), box: { min: [1], max: [2] } }] }).sites[0], false);
});

test('objectives stand in only where a map has no bomb sites', () => {
  const objectives = [{ ...site('a'), name: 'Hostages (Garage)', kind: 'hostage' }, { ...site('b', 20), name: 'Middle', kind: 'odd' }];
  assert.deepEqual(parseMapLocations({ objectives }).objectives.map(row => [row.name, row.kind]), [['Hostages (Garage)', 'hostage'], ['Middle', 'area']]);
  assert.deepEqual(Object.keys(parseMapLocations({ objectives, sites: [site('a')] })), ['sites']);
  assert.deepEqual(parseMapLocations({ objectives: [{ ...site('a') }] }), {});
});

test('a damaged part is left out and the rest still loads', () => {
  const good = { teams: { t: spawns(5), ct: spawns(5) }, hostages: [{ x: 1, y: 2, z: 3, yaw: 1 }], rescue: [zone], buy: { t: [zone], ct: [] },
    deathmatch: spawns(3), places: [{ name: 'TSpawn', box: [0, 0, 0, 10, 10, 10] }] };
  assert.deepEqual(Object.keys(parseMapLocations(good)).sort(), ['buy', 'deathmatch', 'hostages', 'places', 'rescue', 'teams']);
  assert.deepEqual(parseMapLocations(good).buy, { t: [zone] });
  for (const [key, value] of Object.entries({ teams: { t: spawns(4), ct: spawns(5) }, hostages: [{ x: 'a' }], rescue: [{ min: [0, 0, 0] }], buy: { t: 4 },
    deathmatch: [null], places: [{ name: '', box: [0, 0, 0, 1, 1, 1] }] })) {
    const parts = Object.keys(parseMapLocations({ ...good, [key]: value }));
    assert.equal(parts.includes(key), false, key);
    assert.equal(parts.length, 5, key);
  }
});

test('places are found in Source units, on the right floor', () => {
  const unit = 0.0254;
  // Scene (x, y, z) is Source (y, z, x).
  const at = (sx, sy, sz) => ({ x: sy * unit, y: sz * unit, z: sx * unit });
  const hull = { name: 'BombsiteA', planes: [[1, 0, 0, 100], [-1, 0, 0, 0], [0, 1, 0, 50], [0, -1, 0, 0], [0, 0, 1, 100], [0, 0, -1, 0]] };
  const place = createPlaceFinder([hull, { name: 'LowerHall', box: [200, 0, -24, 300, 100, 160] }, { name: 'UpperHall', box: [200, 0, 104, 300, 100, 300] }]);
  assert.equal(place(at(50, 25, 10)), 'Bombsite A');
  assert.equal(place(at(25, 60, 10)), '');
  assert.equal(place(at(250, 50, 0)), 'Lower Hall');
  assert.equal(place(at(250, 50, 128)), 'Upper Hall');
  assert.equal(createPlaceFinder([])(at(0, 0, 0)), '');
});

test('a course keeps what its pack has, and older packs keep the built-in sites', () => {
  const own = attachMapLocations({ id: 'local-dust2' }, parseMapLocations({ sites: [site('a', 5)] }));
  assert.equal(bombSites(own)[0].x, 5);
  assert.equal(bombSites(attachMapLocations({ id: 'local-dust2' }, {})), MAP_SITES['local-dust2']);
  assert.deepEqual(attachMapLocations({ id: 'x' }, {}), { id: 'x' });
  const office = attachMapLocations({ id: 'local-office' }, parseMapLocations({ objectives: [{ ...site('a'), name: 'Hostages', kind: 'hostage' }], rescue: [zone] }));
  assert.deepEqual(bombSites(office), []);
  assert.deepEqual(office.zones, { hostages: [], rescue: [zone], buy: { t: [], ct: [] } });
  assert.deepEqual(bombSites({ id: 'unknown' }), []);
});

test('the twelve added CS2 maps are in the catalogue under the id their pack is installed with', () => {
  const codes = ['de_cache', 'de_cbble', 'cs_office', 'cs_italy', 'de_ancient_night', 'de_debris', 'de_eldorado', 'de_poseidon',
    'ar_shoots', 'ar_baggage', 'ar_pool_day', 'ar_shoots_night'];
  for (const code of codes) {
    const row = prepared.standardMaps.find(map => map.code === code);
    // tools/cs2/build-cs-maps.sh derives the same id.
    assert.equal(row?.id, `local-${code.slice(code.indexOf('_') + 1)}`, code);
    assert.equal(row.external, true);
    for (const key of ['name', 'region', 'sites', 'pool', 'tagline']) assert.ok(row[key], `${code} ${key}`);
    assert.match(row.accent, /^#[0-9a-f]{6}$/);
  }
  const ids = prepared.standardMaps.map(map => map.id);
  assert.equal(new Set(ids).size, ids.length);
  const letters = code => mapSiteLetters(prepared.standardMaps.find(map => map.code === code));
  assert.deepEqual(letters('de_cache'), ['a', 'b']);
  assert.deepEqual(letters('de_poseidon'), ['a']);
  assert.deepEqual(letters('cs_office'), []);
});
