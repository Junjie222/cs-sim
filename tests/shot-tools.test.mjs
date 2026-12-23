// The Shots page and the saved views at work on the editor itself, against a stand-in page (fake-dom.mjs).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createPage } from './fake-dom.mjs';

const first = createPage();
const { createReplayEditor } = await import('../src/replay-editor.mjs');
const { createShotTools } = await import('../src/shot-tools.mjs');
const { createCameraPlaces } = await import('../src/camera-places.mjs');
after(() => first.restore());

const memory = () => { const kept = new Map(); return { getItem: name => kept.get(name) ?? null, setItem: (name, text) => kept.set(name, text), removeItem: name => kept.delete(name) }; };
const shell = { openPage() {}, showTrack() {}, searchRows: { add() {} } };

/** An editor of a ten second take with the Shots page on it. */
function openShots() {
  const page = createPage(), { element, document } = page, said = [], pose = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 };
  let playhead = 0;
  const camera = element('camera');
  camera.value = 'pov';
  element('ed-graph').hidden = true;
  document.body.classList.add('screen-review');
  const editor = createReplayEditor({ $: element, stage: element('stage'), cameraSelect: camera, enabled: () => true, currentTime: () => playhead,
    seek: t => { playhead = t; editor.lookAt(playhead, { sync: true }); }, duration: () => 10, view: () => ({ cameraState: () => pose, setLook() {} }),
    changed() {}, notify: text => said.push(text), subjectAt: t => ({ x: 5 * t, y: 1, z: -2 * t, yaw: 0.4 }) });
  editor.loadTake();
  const tools = createShotTools({ $: element, editor, shell, actors: () => [{ id: undefined, name: 'The player' }], clear: () => 1, store: memory() });
  return { editor, tools, said, pose, at(t) { playhead = t; editor.lookAt(t, { sync: true }); }, now: () => playhead,
    key() { document.body.dispatchEvent({ type: 'keydown', code: 'KeyK' }); document.body.dispatchEvent({ type: 'keyup', code: 'KeyK' }); } };
}
const views = editor => editor.film.shots.map(shot => shot.camera);

test('another ready-made move takes the place of an untouched one, and the film goes back to the view it was cut from', () => {
  const { editor, tools, at, key, said } = openShots();
  at(1);
  key();
  assert.equal(editor.film.camera.keys.length, 1);
  editor.setMode('pov');
  at(3);
  tools.place('orbit');
  assert.deepEqual([views(editor)[0], views(editor).at(-1)], ['pov', 'pov']);
  const steps = editor.steps.length, cameras = editor.film.others?.length;
  tools.place('push');
  assert.deepEqual([views(editor)[0], views(editor).at(-1)], ['pov', 'pov'], 'not the camera that happens to have keys');
  assert.deepEqual([editor.steps.length, editor.film.others?.length], [steps, cameras]);
  tools.place('frozen');
  assert.equal(editor.steps.length, steps, said.at(-1));
  assert.equal(editor.film.time.holds.length, 1);
  tools.place('orbit');
  assert.equal(editor.steps.length, steps);
  assert.equal(editor.film.time, undefined, 'the stop went with the frozen orbit');
  assert.deepEqual([views(editor)[0], views(editor).at(-1)], ['pov', 'pov']);
});

test('on the cut where a move ends the next one follows it, but after playing it again it takes its place', () => {
  const { editor, tools, at } = openShots();
  at(1);
  tools.place('push');
  const end = editor.film.shots.at(-1).t;
  at(end);
  tools.place('pull');
  assert.deepEqual(views(editor).map(camera => typeof camera), ['string', 'number', 'number', 'string']);
  const steps = editor.steps.length;
  editor.registry.commands.get('shot-replay').run();
  at(editor.film.shots.at(-1).t);
  tools.place('orbit');
  assert.equal(editor.steps.length, steps);
  assert.equal(editor.film.shots.length, 4);
});

test('a view saved again under its name goes to the new place, and can be forgotten', () => {
  const page = createPage(), notes = [], flown = [], store = memory();
  let pose = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, roll: 0, fov: 90 }, panel;
  const editor = { enabled: () => true, poseNow: () => pose, flyFrom: at => flown.push(at.x), notify: text => notes.push(text), registry: { panels: { add: given => { panel = given; } }, commands: { add() {} } } };
  const places = createCameraPlaces({ editor, shell, mapName: () => 'nuke', store });
  const host = page.document.createElement('div');
  panel.build(host);
  panel.refresh();
  places.save('Ramp');
  pose = { ...pose, x: 40 };
  places.save('Ramp');
  assert.equal(places.rows.length, 1);
  host.querySelector('.cam-move').click();
  assert.deepEqual(flown, [40]);
  host.querySelector('.time-marker-drop').click();
  assert.equal(places.rows.length, 0);
  assert.equal(host.querySelector('.cam-move'), null);
  page.restore();
});
