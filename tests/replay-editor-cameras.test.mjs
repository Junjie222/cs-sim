// The editor with several cameras and shots, running against a stand-in page: what choosing, watching, following and flying do.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createPage } from './fake-dom.mjs';
import { createGlide } from '../src/camera-glide.mjs';
import { addCamera } from '../src/film-cameras.mjs';
import { createFilmCamera, FILM_VERSION } from '../src/film-model.mjs';

const page = createPage();
const { createReplayEditor } = await import('../src/replay-editor.mjs');
const { readFlying, setKeyNumber, typedNumber } = await import('../src/camera-tools.mjs');
after(() => page.restore());

const close = (actual, expected, epsilon = 1e-6, what = '') => assert.ok(Math.abs(actual - expected) <= epsilon, `${what} ${actual} should be within ${epsilon} of ${expected}`);
const cameraKey = (t, x, more) => ({ t, x, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...more });
// The player runs along x; bot 0 stands at z -20 with its eyes on them.
const subjectAt = (t, camera = {}) => camera.subject === 0 ? { x: 0, y: camera.rig === 'eyes' ? 1.6 : 0, z: -20, yaw: Math.PI } : { x: 5 * t, y: camera.rig === 'eyes' ? 1.6 : 0, z: 0, yaw: 0 };
const eyesAt = t => ({ x: 5 * t, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 });

function openEditor(edit) {
  const { element, document, window } = createPage();
  Object.assign(globalThis, { document, window });
  let playhead = 0;
  const said = [];
  const select = element('camera');
  select.value = 'pov';
  element('ed-graph').hidden = true;
  document.body.classList.add('screen-review');
  const editor = createReplayEditor({ $: element, stage: element('stage'), cameraSelect: select, enabled: () => true, currentTime: () => playhead,
    seek: t => { playhead = t; editor.lookAt(t, { sync: true }); }, duration: () => 10, view: () => ({ cameraState: () => eyesAt(playhead), setLook() {} }),
    changed() {}, notify: text => said.push(text), subjectAt, eyesAt });
  editor.loadTake(edit);
  return { editor, said, select, at(t) { playhead = t; editor.lookAt(t, { sync: true }); } };
}
/** Camera 1 from x 0 to 10, a second one far to the side, and a film that shows first person, 2 and 1. */
function twoCameras() {
  const app = openEditor();
  app.editor.editCamera('Keys', { keys: [cameraKey(0, 0), cameraKey(10, 10)] });
  app.editor.edit('Side', addCamera(app.editor.film, { ...createFilmCamera(), name: 'Side', keys: [cameraKey(0, 100), cameraKey(4, 104, { ease: 'hold' }), cameraKey(6, 200)] }));
  app.editor.edit('Cuts', { shots: [{ t: 0, camera: 'pov' }, { t: 2, camera: 2 }, { t: 8, camera: 1 }] });
  return app;
}

test('the film shows its shots, and a chosen camera is looked through alone until you watch the film again', () => {
  const { editor, select, at } = twoCameras();
  editor.watchFilm();
  assert.equal(select.value, 'path');
  assert.ok(editor.cutting);
  assert.equal(editor.cameraFor(1).mode, 'pov');
  assert.ok(editor.cameraFor(3).override.x > 100);
  close(editor.cameraFor(9).override.x, 9, 0.5, 'camera 1, easing in to its last key');
  at(3);
  const steps = editor.steps.length;
  editor.chooseCamera(1);
  assert.ok(editor.solo && !editor.cutting);
  assert.ok(editor.cameraFor(3).override.x < 10, 'camera 1, though the film shows the other one now');
  editor.watchFilm();
  assert.ok(editor.cutting);
  assert.equal(editor.steps.length, steps, 'looking is no undo step');
  editor.undo();
  assert.equal(editor.film.shots, undefined);
  assert.equal(editor.solo, false);
});

test('standing still in a shot takes up its camera, so its keys are the ones you edit', () => {
  const { editor, at, said } = twoCameras();
  const still = () => { editor.step(1 / 60); editor.step(1 / 60); };
  editor.watchFilm();
  at(9);
  still();
  assert.equal(editor.film.camera.id ?? 1, 1);
  at(3);
  editor.step(1 / 60);
  assert.equal(editor.film.camera.id ?? 1, 1, 'not while the playhead is moving: the film may be playing');
  editor.step(1 / 60);
  assert.equal(editor.film.camera.id, 2);
  assert.equal(editor.cameraKeys.length, 3);
  at(1);
  still();
  editor.addKey();
  assert.equal(editor.cameraKeys.length, 3, 'first person has no camera of yours to key');
  assert.match(said.at(-1), /No camera is active here/);
});

test('every cut changes the token that clears motion blur, and a blended frame stays inside its shot', () => {
  const { editor } = twoCameras();
  editor.watchFilm();
  const cuts = [1, 3, 7, 9].map(t => editor.cameraFor(t).cut);
  assert.equal(new Set(cuts).size, 4, 'two shots, the jump inside the camera, and the last shot');
  assert.equal(editor.cameraFor(2.5).cut, editor.cameraFor(3.5).cut);
  assert.deepEqual(editor.shotAround(1), [0, 2]);
  assert.deepEqual(editor.shotAround(3), [2, 6]);
  assert.deepEqual(editor.shotAround(7), [6, 8]);
  assert.deepEqual(editor.shotAround(9), [8, Infinity]);
  editor.setMode('pov');
  assert.deepEqual(editor.shotAround(3), [0, Infinity]);
  // The film's picture is asked for whatever is on screen.
  assert.equal(editor.pictureAt(1).pose.y, 1.6, 'first person as a pose');
  assert.ok(editor.pictureAt(3).pose.x > 100);
});

test('Play Cine runs from the first key to the last, or over the whole film once it cuts or rides along', () => {
  const { editor } = openEditor();
  assert.equal(editor.cineReady, false);
  editor.editCamera('Keys', { keys: [cameraKey(2, 0)] });
  assert.equal(editor.cineReady, false, 'one key stands still');
  editor.editCamera('Keys', { keys: [cameraKey(2, 0), cameraKey(6, 4)] });
  assert.deepEqual(editor.cineSpan, { start: 2, end: 6 });
  editor.edit('Cut', { shots: [{ t: 0, camera: 'pov' }, { t: 2, camera: 1 }] });
  assert.deepEqual(editor.cineSpan, { start: 0, end: 10 });
  editor.chooseCamera(1);
  assert.deepEqual(editor.cineSpan, { start: 2, end: 6 });
});

test("a camera in a bot's eyes starts with a key of its own and is one undo step", () => {
  const { editor, select, at } = openEditor();
  at(4);
  assert.ok(editor.follow('Eyes', { rig: 'eyes', subject: 0 }));
  assert.equal(editor.cameraKeys.length, 1);
  assert.equal(select.value, 'path');
  assert.ok(editor.cineReady, 'one key is enough for a camera that somebody else moves');
  const { override } = editor.cameraFor(4);
  close(override.y, 1.6);
  close(override.z, -20, 0.2, 'at the bot');
  assert.equal(override.inside, 0, 'the view hides the head it is in');
  editor.undo();
  assert.equal(editor.cameraKeys.length, 0);
  assert.equal(editor.film.camera.rig, 'own');
});

test('changing who a camera follows keeps what each key shows', () => {
  const { editor } = openEditor();
  editor.editCamera('Keys', { keys: [cameraKey(0, 0), cameraKey(4, 10), cameraKey(8, 20)] });
  for (const patch of [{ rig: 'orbit' }, { rig: 'follow' }, { subject: 0 }, { rig: 'watch' }, { rig: 'own' }]) {
    editor.follow('Follow', patch);
    for (const [t, x] of [[0, 0], [4, 10], [8, 20]]) close(editor.cameraFor(t, 'path').override.x, x, 1e-6, JSON.stringify(patch));
  }
});

test('a take with cameras and shots comes back the same, and one without them saves neither', () => {
  const { editor } = twoCameras();
  const saved = JSON.parse(JSON.stringify(editor.snapshot()));
  const again = openEditor(saved).editor;
  assert.deepEqual(again.film.shots, editor.film.shots);
  for (const t of [1, 3, 5, 7, 9]) assert.deepEqual(again.cameraFor(t, 'path'), editor.cameraFor(t, 'path'));
  const plain = openEditor();
  plain.editor.editCamera('Keys', { keys: [cameraKey(0, 0), cameraKey(4, 10)] });
  assert.equal('shots' in plain.editor.snapshot(), false);
  assert.equal('cameras' in plain.editor.snapshot(), false);
  assert.ok(FILM_VERSION >= 4);
});

test('a flight glides to a stop off the path, but never pulls you off it', () => {
  const { editor, at, select } = openEditor();
  editor.editCamera('Keys', { keys: [cameraKey(0, 0), cameraKey(4, 10)] });
  editor.setFlying({ glide: 1 });
  editor.watchFilm();
  at(1);
  for (let i = 0; i < 10; i++) editor.step(1 / 60);
  assert.equal(select.value, 'path');
  const seen = [];
  const stop = editor.onStep((t, pose, mode) => seen.push([t, mode]));
  editor.step(1 / 60);
  stop();
  editor.step(1 / 60);
  assert.deepEqual(seen, [[1, 'path']]);
});

test('glide reaches full speed, loses none of the mouse, and leaves the input alone at 0', () => {
  const press = (more = {}) => ({ forward: 1, right: 0, up: 0, roll: 0, fast: false, slow: false, lookX: 0, lookY: 0, ...more });
  const glide = createGlide();
  assert.deepEqual(glide.apply(press({ lookX: 3 }), 1 / 60), press({ lookX: 3 }));
  glide.amount = 0.5;
  const first = glide.apply(press({ lookX: 1 }), 1 / 60);
  let turned = first.lookX, last = first;
  assert.ok(first.forward < 0.2 && first.lookX < 0.5);
  for (let i = 0; i < 300; i++) { last = glide.apply(press(), 1 / 60); turned += last.lookX; }
  close(last.forward * 2.6, 1, 1e-3, 'the editor flies 2.6 times as fast with fast on');
  close(turned, 1);
  for (let i = 0; i < 300; i++) last = glide.apply(press({ forward: 0 }), 1 / 60);
  assert.equal(last.forward, 0, 'it comes to rest');
});

test('numbers typed for a key are taken as they are or as a change, and wrong ones do nothing', () => {
  assert.equal(typedNumber('12.5', 3), 12.5);
  assert.equal(typedNumber('-4 m', 3), -4);
  assert.equal(typedNumber('+0,5', 3), 3.5);
  assert.equal(typedNumber('-=2', 3), 1);
  assert.equal(typedNumber('90°', 0), 90);
  for (const text of ['', 'abc', '1 2', '--3']) assert.equal(typedNumber(text, 3), null, text);
  const keys = [cameraKey(0, 0), cameraKey(2, 5)];
  assert.equal(setKeyNumber(keys, 2, 'x', 8)[1].x, 8);
  assert.equal(setKeyNumber(keys, 2, 'x', 8)[0].x, 0);
  close(setKeyNumber(keys, 0, 'yaw', 270)[0].yaw, -Math.PI / 2, 1e-9, 'angles stay within half a turn');
  assert.ok(setKeyNumber(keys, 0, 'pitch', 200)[0].pitch < Math.PI / 2);
  assert.equal(setKeyNumber(keys, 0, 'x', 1e9), null);
  assert.deepEqual(readFlying({ getItem: () => '{"glide":0.4,"wheel":"speed","x":1}' }), { glide: 0.4, wheel: 'speed' });
  assert.deepEqual(readFlying({ getItem: () => 'broken' }), {});
});
