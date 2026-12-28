// Nobody without a prepared Valorant pack ever reads a Valorant name in the app, and nothing drawn in code stands in for a gun, a player
// or hands. Checked twice: every list, preset and message as it is with an empty library and with a Counter-Strike-only one, and every
// text in the shipped code against a list of what may stay.
import assert from 'node:assert/strict';
import test from 'node:test';
import { lobbyMaps, hasPlayers, hasValorantMaps, hudStyleFor, movementFor, offeredHudStyles, offeredMaps, offerValorant, VALORANT_CHOICES } from '../src/game-choices.mjs';
import { HUD_STYLES } from '../src/hud-style.mjs';
import { weaponIconId } from '../src/kill-notice.mjs';
import { CROSSHAIR_PRESETS } from '../src/kz-tools.mjs';
import { mapBrowserView, mapGameName, mapTag } from '../src/map-browser.mjs';
import { LOAD_STEPS, mapProblem, missingPartsText, missingTakeMapText } from '../src/map-loading.mjs';
import { createPracticeLoadout, equipWeapon, weaponFor, WEAPONS } from '../src/match.mjs';
import { MOVEMENT_PRESETS } from '../src/movement.mjs';
import prepared from '../src/prepared-catalog.cjs';
import { scaleformEquipmentIconId } from '../src/scaleform-hud.mjs';
import { VIEWMODEL_PRESETS } from '../src/viewmodel-motion.mjs';
import { pageTexts, readShipped, scriptStrings, shippedScripts } from './shipped-strings.mjs';

// Names that only Valorant or this project's earlier versions have. Plain words that are also a Valorant name (Classic, Ghost, Fade)
// are caught by the lists below, which are compared as wholes.
const FOREIGN = new RegExp(`valorant|riot games|strafe.?studio|radianite|\\b(?:${[
  'haven', 'icebox', 'ascent', 'corrode', 'abyss', 'lotus',
  'vandal', 'sheriff', 'phantom', 'spectre', 'marshal', 'bucky', 'shorty', 'outlaw', 'stinger', 'bulldog', 'odin', 'ares', 'frenzy',
  'kestrel', 'firefly', 'rgx', 'reaver', 'spike', 'creds',
  'wushu', 'jett', 'reyna', 'sova', 'kay.?o', 'killjoy', 'brimstone', 'cypher', 'skye', 'yoru', 'gekko', 'deadlock', 'clove', 'vyse', 'tejo', 'waylay',
].join('|')})\\b`, 'i');

const counterStrikeIds = prepared.standardMaps.filter(row => row.external).map(row => row.id);
const LIBRARIES = { 'an empty library': new Set(), 'a Counter-Strike-only library': new Set(counterStrikeIds) };
const clean = (texts, where) => { for (const text of texts) if (text) assert.doesNotMatch(String(text), FOREIGN, where); };

test('legacy packs cannot enable foreign maps, movement or HUD in the lobby', () => {
  const maps = lobbyMaps(prepared.standardMaps);
  const installed = new Set(prepared.maps.map(row => row.id));
  const enabled = hasValorantMaps(maps, installed);
  assert.deepEqual(maps.map(row => row.id), counterStrikeIds);
  assert.equal(enabled, false);
  assert.equal(movementFor('valorant', enabled), 'csgo-kz');
  assert.equal(hudStyleFor('valorant', enabled), 'csgo');
  assert.ok(!offeredHudStyles(enabled).includes('valorant'));
});

for (const [name, installed] of Object.entries(LIBRARIES)) {
  test(`with ${name} no list, preset or message names anything of Valorant`, () => {
    const valorant = hasValorantMaps(prepared.maps, installed);
    assert.equal(valorant, false);
    const foreign = prepared.maps.filter(row => row.game === 'valorant');
    assert.ok(foreign.length > 10);
    for (const maps of [prepared.maps, prepared.standardMaps]) {
      assert.ok(offeredMaps(maps, installed).every(row => row.external));
      for (const query of ['', ...foreign.map(row => row.name), 'valorant', 'val']) for (const showMissing of [false, true]) {
        const view = mapBrowserView({ maps, installed, query, showMissing, favourites: foreign.map(row => row.id), recents: foreign.map(row => row.id) });
        const rows = view.sections.flatMap(section => section.maps);
        assert.ok(rows.every(row => row.external), query);
        clean(rows.flatMap(row => [row.name, row.code, row.region, row.sites, row.tagline, mapGameName(row), mapTag(row)]), query);
        clean([...view.chips, ...view.sections].map(entry => entry.name), query);
      }
    }
    for (const id of installed) {
      WEAPONS.forEach((_, slot) => {
        if (slot > 1 && slot !== 12 && slot < prepared.p250Slot) return;
        const { name: gun } = weaponFor({ id }, slot);
        clean([gun], `${id} ${slot}`);
        assert.ok(gun, `${id} ${slot}`);
      });
    }
    clean(WEAPONS.filter((_, slot) => [0, 1, 12].includes(slot)).map(spec => spec.name), 'the default weapons');
    // The HUD styles, movement, viewmodel and crosshair presets the menus have.
    assert.ok(!offeredHudStyles(valorant).includes('valorant'));
    for (const saved of [...HUD_STYLES, undefined, 'nonsense']) assert.notEqual(hudStyleFor(saved, valorant), 'valorant');
    for (const saved of Object.keys(MOVEMENT_PRESETS)) clean([movementFor(saved, valorant), MOVEMENT_PRESETS[movementFor(saved, valorant)].name], 'movement');
    clean(Object.entries(VIEWMODEL_PRESETS).filter(([id]) => id !== 'valorant').flatMap(([id, preset]) => [id, preset.name]), 'viewmodel');
    clean(Object.entries(CROSSHAIR_PRESETS).flatMap(([id, preset]) => [id, preset.name]), 'crosshair');
    // What the app says while it loads, and when something is missing or fails.
    clean(LOAD_STEPS.map(step => step.label), 'loading');
    for (const guns of [true, false]) for (const players of [true, false]) clean([missingPartsText({ guns, players })], 'missing parts');
    for (const row of prepared.maps) {
      for (const text of [`Replay map "${row.id}" is unavailable.`, `Load map "${row.id}"`]) {
        const said = missingTakeMapText(new Error(text), prepared.maps);
        if (!row.external) assert.doesNotMatch(said, new RegExp(`\\b${row.name.replace(/[()]/g, '.')}\\b`));
        clean([said], row.id);
      }
    }
    for (const row of prepared.maps.filter(entry => installed.has(entry.id)).slice(0, 3)) {
      for (const text of ['not installed', 'A map file changed while loading.', 'does not match its manifest', 'Failed to fetch', 'Array buffer allocation failed', 'Something odd.']) {
        const { title, text: about } = mapProblem(new Error(text), row);
        clean([title, about], text);
      }
    }
  });
}

test('a Counter-Strike map never hands out a Valorant gun, a guessed icon or somebody without a model', () => {
  const map = { id: 'local-mirage' };
  const loadout = Object.assign(createPracticeLoadout(map), { map });
  for (let slot = 2; slot < prepared.p250Slot; slot += 1) {
    if (slot === 12) continue;
    const before = loadout.weapon;
    assert.ok(!equipWeapon(loadout, slot), `slot ${slot}`);
    assert.equal(loadout.weapon, before);
  }
  for (const name of ['Vandal', 'Mystery', '', undefined]) {
    assert.equal(weaponIconId(name), null);
    assert.equal(scaleformEquipmentIconId(name), null);
  }
  for (const side of ['t', 'ct']) {
    assert.equal(hasPlayers(map, side, true), false);
    assert.equal(hasPlayers({ ...map, teamModels: new Map([['t', {}]]) }, side, false), side === 't');
  }
});

test('with a prepared Valorant map its choices are all there, and they go again with it', () => {
  const installed = new Set(['local-mirage', 'local-haven']);
  assert.equal(hasValorantMaps(prepared.maps, installed), true);
  assert.equal(offeredMaps(prepared.maps, installed).length, prepared.maps.length);
  assert.ok(offeredHudStyles(true).includes('valorant'));
  // Just enough of a page: each menu keeps what is put into it.
  const menus = new Map(VALORANT_CHOICES.map(({ menu }) => {
    const entries = [];
    return [menu, { entries, querySelector: query => query === '[data-game="valorant"]' ? entries[0] ?? null : null,
      insertBefore: entry => { entry.remove = () => { entries.length = 0; }; entries.push(entry); } }];
  }));
  const root = { querySelector: menu => menus.get(menu), createElement: tag => ({ tag, dataset: {}, setAttribute() {} }) };
  const pressed = [];
  for (let again = 0; again < 2; again += 1) offerValorant(root, true, (kind, value) => pressed.push([kind, value]));
  for (const [menu, { entries }] of menus) {
    assert.equal(entries.length, 1, menu);
    assert.match(entries[0].textContent, /^Valorant/);
    if (entries[0].tag === 'button') entries[0].onclick(); else assert.equal(entries[0].value, 'valorant');
  }
  assert.deepEqual(pressed, [['physicsPreset', 'valorant'], ['vmPreset', 'valorant']]);
  offerValorant(root, false, () => {});
  for (const [menu, { entries }] of menus) assert.equal(entries.length, 0, menu);
});

// Texts that may stay, with the reason. A sentence is never on this list unless it can only be read with the pack installed.
const ALLOWED = [
  { file: 'src/prepared-catalog.cjs', reason: 'the catalogue of prepared Valorant packs; nothing of it is listed without one' },
  { file: 'src/app-folders.cjs', texts: ['Valorant-Source', 'Strafe Studio', 'valorant-source', 'VALORANT Movie Maker'], reason: 'folders older versions made' },
  { file: 'src/game-choices.mjs', texts: ['valorant', 'Valorant Authentic', 'Valorant match', 'Valorant', '[data-game="valorant"]'], reason: 'the entries added with the pack' },
  { file: 'src/hud-style.mjs', texts: ['valorant'], reason: 'the id in saved settings' },
  { file: 'src/map-browser.mjs', texts: ['valorant', 'Valorant'], reason: 'the game of a prepared Valorant map' },
  { file: 'src/map-loading.mjs', texts: ['The prepared Valorant pack does not hold them.', 'Valorant maps need a prepared Valorant weapon pack.'], reason: 'said about a Valorant map' },
  { file: 'src/movement.mjs', texts: ['valorant', 'Valorant Authentic', 'True Valorant run speed & grounded feel for believable match clips.'], reason: 'the preset added with the pack' },
  { file: 'src/viewmodel-motion.mjs', texts: ['Valorant Default', 'Shorty', 'Bucky', 'Marshal', 'Outlaw', 'Sheriff'], reason: 'the preset and guns of the pack' },
  { file: 'src/match.mjs', texts: ['Wushu', 'Vandal', 'Sheriff', 'RGX 11z Pro Firefly', 'Phantom', 'Spectre', 'Kestrel Bolt', 'local-haven', 'local-corrode', 'local-lotus'], reason: 'the guns of a Valorant map' },
  { file: 'src/view.mjs', texts: ['Phantom', 'Spectre', 'Wushu'], reason: 'the rigs of the pack' },
  { file: 'src/director-weapons.mjs', texts: ['Vandal', 'Sheriff', 'Phantom', 'Spectre', 'RGX-11z-Pro-Firefly.glb'], reason: 'the models in the pack' },
  { file: 'src/app.mjs', texts: ['Wushu', 'valorant', 'play-haven', 'haven-status', 'source-materials/Haven-RoughStoneTiles.png', 'haven.scene.json', 'source-pov/weapons/RGX-11z-Pro-Firefly.glb'], reason: 'ids and files of the pack' },
  { file: 'src/local-scene.mjs', texts: [':prepared-haven-fog', ':prepared-haven-emissive', ':prepared-haven-grass', 'local-haven', 'local-corrode', 'local-lotus', 'local-abyss', 'local-ascent', 'local-icebox'], reason: 'ids of the prepared maps' },
  { file: 'src/located-pack.cjs', texts: ['source-pov/weapons/RGX-11z-Pro-Firefly.glb', '.local/haven-setup-20261023/map/export/map-triad-mat-029-18da52da/export', 'source-materials/Haven-RoughStoneTiles.png', '/haven.scene.json', 'valorant-source-map-props-1', 'valorant-source-traversal-1'], reason: 'files and formats of the packs' },
  { file: 'src/kz-tools.mjs', texts: ['valorant-source-route'], reason: 'the format of saved routes' },
  { file: 'src/local-library.mjs', texts: ['valorant-source-local-library'], reason: 'the format of the library' },
  { file: 'src/map-props.mjs', texts: ['valorant-source-map-props-1'], reason: 'the format of a pack' },
  { file: 'src/map-traversal.mjs', texts: ['valorant-source-traversal-1'], reason: 'the format of a pack' },
  { file: 'src/replay.mjs', texts: ['valorant-source-replay'], reason: 'the format of saved takes' },
  { file: 'index.html', texts: ['play-haven', 'haven-status'], reason: 'element ids' },
];

test('no other text in the shipped code names Valorant or an earlier name of this project', async () => {
  const files = new Map(await Promise.all(shippedScripts().map(async file => [file, await scriptStrings(file)])));
  files.set('index.html', pageTexts());
  assert.ok(files.size > 100 && [...files.values()].flat().length > 20000, 'the reader found the texts');
  const rules = new Map(ALLOWED.map(rule => [rule.file, rule]));
  for (const [file, texts] of files) {
    const rule = rules.get(file);
    rules.delete(file);
    if (rule && !rule.texts) continue;
    const found = [...new Set(texts.filter(text => FOREIGN.test(text)))].sort();
    assert.deepEqual(found, [...rule?.texts ?? []].sort(), file);
  }
  assert.deepEqual([...rules.keys()], [], 'every rule is for a file that is there');
});

test('the reader sees texts and passes over comments, expressions and module names', async () => {
  const strings = await scriptStrings('src/game-choices.mjs');
  assert.ok(strings.includes('Valorant match') && !strings.some(text => text.includes('hud-style.mjs')));
  assert.ok(pageTexts().includes('cs-sim') || pageTexts().some(text => text.includes('cs-sim')));
});

test('the names on screen come from the guns of the map that is played, and no gun, player or hand is drawn from code', () => {
  const app = readShipped('src/app.mjs');
  assert.ok(!/WEAPONS\[[^\]]+\]\??\.name/.test(app), 'a name from the plain table is wrong on a map of the other game');
  const solids = /\b(?:Box|Capsule|Cylinder|Cone|Sphere|Icosahedron|Torus|Extrude|RoundedBox)Geometry\(/;
  for (const file of ['src/view.mjs', 'src/staged-actors.mjs', 'src/player-model.mjs', 'src/hands.mjs', 'src/director-players.mjs', 'src/director-weapons.mjs']
    .filter(file => shippedScripts().includes(file))) assert.ok(!solids.test(readShipped(file)), file);
});
