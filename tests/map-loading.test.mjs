import assert from 'node:assert/strict';
import test from 'node:test';
import { LOAD_STEPS, createLoadProgress, mapProblem, missingPartsText, missingTakeMapText } from '../src/map-loading.mjs';

const MB = 1048576;

test('the bar follows the bytes that arrived, then the phases that ended', () => {
  const load = createLoadProgress();
  assert.deepEqual(load.state(), { fraction: 0, label: 'Reading map files', detail: '' });
  load.expect(100 * MB);
  load.expect(100 * MB);
  load.arrived(100 * MB);
  const half = load.state();
  assert.equal(half.detail, '100 of 200 MB');
  assert.ok(half.fraction > 0.05 && half.fraction < 0.15);
  load.finish('read-pack');
  assert.equal(load.state().label, 'Building the world');
  assert.equal(load.state().detail, '');
  // The agents finish before the world does: the label stays on the step that is still running.
  load.finish('native-assets');
  assert.equal(load.state().label, 'Building the world');
  load.finish('scene glb');
  load.finish('prepare-scene');
  assert.equal(load.state().label, 'Loading players and weapons', 'the saved loadout is still on its way');
  load.finish('saved-weapons');
  assert.equal(load.state().label, 'Preparing graphics');
  for (const part of ['prewarm', 'first-draw', 'weapon-graphics']) load.finish(part);
  assert.ok(Math.abs(load.state().fraction - 1) < 1e-9);
});

test('progress never moves back and only counts known phases', () => {
  const load = createLoadProgress();
  load.expect(10 * MB);
  load.arrived(10 * MB);
  const before = load.state().fraction;
  // More files turn up: the share that arrived shrinks, the bar does not.
  load.expect(90 * MB);
  assert.equal(load.state().fraction, before);
  assert.equal(load.finish('weapon-build 1'), false);
  assert.equal(load.finish('saved-weapons 0,1'), false);
  assert.equal(load.state().fraction, before);
});

test('a map without baked layers and a map still in memory skip what they do not need', () => {
  const plain = createLoadProgress();
  plain.finish('read-pack');
  plain.finish('prepare-scene');
  assert.equal(plain.state().label, 'Loading players and weapons');
  const resident = createLoadProgress({ resident: true });
  assert.equal(resident.state().label, 'Loading players and weapons');
  assert.ok(resident.state().fraction > 0.4);
  // Every step is named and ends with a real phase.
  for (const step of LOAD_STEPS) assert.ok(step.label && step.parts.every(([, weight]) => weight > 0));
});

test('a load error says what the player can do', () => {
  const row = { name: 'Cache', code: 'de_cache' };
  const remote = "Error invoking remote method 'read-director-map': Error: No prepared Cache pack was found.";
  assert.deepEqual(mapProblem(new Error(remote), row), { title: 'Cache is not installed',
    text: 'Its map pack is the folder de_cache in your maps folder.', actions: ['folder', 'check'] });
  assert.equal(mapProblem('not installed', row).title, 'Cache is not installed');
  assert.deepEqual(mapProblem(new Error('A map file changed while loading. Try again.'), row).actions, ['retry']);
  assert.deepEqual(mapProblem(new Error('The prepared file changed during loading: scene.glb. Try again.'), row).actions, ['retry']);
  const damaged = mapProblem(new Error('The prepared Cache scene does not match its manifest.'), row);
  assert.match(damaged.title, /cannot be used/);
  assert.match(damaged.text, /does not match its manifest/);
  for (const unread of ['Failed to fetch', "EACCES: permission denied, open 'C:/maps/scene.glb'"]) {
    const problem = mapProblem(new Error(unread), row);
    assert.match(problem.text, /could not be read/);
    assert.deepEqual(problem.actions, ['retry', 'folder']);
  }
  assert.match(mapProblem(new RangeError('Array buffer allocation failed'), row).title, /Not enough memory/);
  assert.match(mapProblem(new Error('Vandal model'), row).title, /weapons for Cache/);
  const other = mapProblem(new Error('Something odd.'), row);
  assert.deepEqual(other, { title: 'Cache did not load', text: 'Something odd.', actions: ['retry'] });
  assert.equal(mapProblem(undefined, row).text, 'No reason was given.');
});

test('a map without guns or players says so in one line', () => {
  assert.equal(missingPartsText({ guns: true, players: true }), '');
  assert.equal(missingPartsText({ guns: false, players: true }), 'This map has no guns in it. Set up the maps again to add them.');
  assert.equal(missingPartsText({ guns: false, players: false }),
    'This map has no guns or players in it, so there are no bots. Set up the maps again to add them.');
  assert.match(missingPartsText({ guns: true, players: false, valorant: true }), /prepared Valorant pack/);
});

test('a take of a map that is not here names it only when it is a Counter-Strike map', () => {
  const maps = [{ id: 'local-nuke', name: 'Nuke', external: true }, { id: 'local-haven', name: 'Haven', game: 'valorant' }];
  assert.equal(missingTakeMapText(new Error('Replay map "local-nuke" is unavailable.'), maps), 'This take was made on Nuke, which is not installed.');
  for (const id of ['local-haven', 'local-other']) {
    assert.equal(missingTakeMapText(new Error(`Replay map "${id}" is unavailable.`), maps, 'route'), 'This route was made on a map that is not installed.');
  }
  assert.equal(missingTakeMapText(new Error('Unsupported replay format or version.'), maps), null);
});
