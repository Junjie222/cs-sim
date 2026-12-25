// Where everything in the properties panel is (editor-rooms.mjs): nothing may be left without a place, and old names still lead somewhere.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_LOOK } from '../src/editor-look.mjs';
import { foldFor, foldValue, placeOf, ROOMS } from '../src/editor-rooms.mjs';
import { createFilm } from '../src/film-model.mjs';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = new URL('../src/', import.meta.url);
const code = readdirSync(source).filter(name => name.endsWith('.mjs')).map(name => readFileSync(new URL(name, source), 'utf8')).join('\n');
const folds = ROOMS.flatMap(room => room.folds), parts = folds.flatMap(fold => fold.parts);

test('there are four tabs, and every section has exactly one place', () => {
  assert.deepEqual(ROOMS.filter(room => room.tab !== false).map(room => room.label), ['Camera', 'Scene', 'Look', 'Time']);
  assert.equal(new Set(parts).size, parts.length);
  assert.equal(new Set(folds.map(fold => fold.id)).size, folds.length);
  // One name for a fold and a section means the same place.
  for (const fold of folds) if (parts.includes(fold.id)) assert.ok(fold.parts.includes(fold.id), fold.id);
});
test('every section of the page and of the features is in the table, and the table names nothing that is gone', () => {
  const written = [...page.matchAll(/data-panel="([^"]+)"/g)].map(match => match[1]);
  const registered = [...code.matchAll(/panels\.add\(\{ id: '([\w-]+)', page:/g)].map(match => match[1]);
  const people = [...code.matchAll(/^ {2}panel\('(\w+)', '/gm)].map(match => `actor-${match[1]}`);
  const forms = [...code.matchAll(/^ {2}section\('(\w+)', /gm)].map(match => match[1]);
  const sliders = [...new Set(Object.values(Function(`return ${/const LOOK_GROUPS = (\{[\s\S]*?\});/.exec(code)[1]}`)()))].map(name => `look-${name.toLowerCase()}`);
  const all = [...written, ...registered, ...people, ...forms, ...sliders];
  assert.ok(registered.length > 25 && people.length === 5 && forms.length === 3);
  assert.deepEqual(all.filter(id => !parts.includes(id)), []);
  // Sliders without a group of their own would be in "look-more".
  assert.deepEqual(parts.filter(id => !all.includes(id)), ['look-more']);
});
test('the tabs, pages and the export page of the table are in the page', () => {
  for (const room of ROOMS) {
    assert.ok(page.includes(`id="editor-${room.id}" data-page="${room.id}"`), room.id);
    assert.equal(page.includes(`id="ed-tab-${room.id}"`), room.tab !== false, room.id);
  }
});
test('every name a feature or a saved layout opens leads somewhere', () => {
  for (const id of ['camera', 'look', 'world', 'viewmodel', 'export', 'shots', 'actors', 'time', 'effects']) assert.ok(placeOf(id), id);
  for (const [, id] of code.matchAll(/(?:openPage|showing)(?:\?\.)?\('([\w-]+)'\)/g)) assert.ok(placeOf(id), id);
  assert.deepEqual(placeOf('world'), { room: 'scene', fold: 'sky' });
  assert.equal(placeOf('nowhere'), null);
  assert.equal(placeOf('toString'), null);
  assert.deepEqual(foldFor('somethingNew', 'effects'), { room: 'look', fold: 'lookMore', part: 'somethingNew' });
});
test('an untouched film has nothing to say on its headers, a changed one says what', () => {
  const film = createFilm();
  for (const fold of folds) assert.equal(foldValue(fold.id, film), '', fold.id);
  const look = { ...DEFAULT_LOOK, contrast: 1.2, tint: 0.1, rain: 0.5, light2: 1, hide: 'bot:1,weapon', letterbox: 2.39, dof: 0.4, fstop: 2.8 };
  const busy = { ...film, look, lookTracks: { exposure: [{ t: 0, v: 1 }] }, camera: { ...film.camera, keys: [{ t: 1 }, { t: 2.5 }], handheld: 0.3 } };
  const said = Object.fromEntries(['colour', 'weather', 'lights', 'hide', 'frame', 'focus', 'sky', 'keys', 'path', 'hand'].map(id => [id, foldValue(id, busy)]));
  assert.equal(foldValue('people', { ...film, actors: [{ id: 1, of: 2, hidden: true }, { id: 2 }] }), '1 actor, 1 hidden', 'somebody of the take who is hidden is no added actor');
  assert.deepEqual(said, { colour: 'Contrast, tint', weather: 'Rain', lights: '1 on', hide: '2 hidden', frame: '2.39:1', focus: 'f/2.8', sky: 'Exposure', keys: '2 keys', path: '1.5 s', hand: 'Handheld 30%' });
});
test('motion blur has a section of its own that is open near the top of the Look tab, and nothing asks for code', () => {
  const look = ROOMS.find(room => room.id === 'look').folds;
  assert.deepEqual(look.slice(0, 2).map(({ title, open }) => [title, open]), [['Preset', true], ['Motion blur', true]]);
  assert.deepEqual(placeOf('motionBlur'), { room: 'look', fold: 'blur', part: 'motionBlur' });
  assert.ok(!/Your own code|look-shader-code|\.glsl/.test(code + page));
});
