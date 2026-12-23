// The replay editor's time: edits that bend the film carry keys, playhead and selection along, and are one named undo step each.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createPage } from './fake-dom.mjs';
import { addFreeze, applySpeedRecipe, changeHold, keepFilm } from '../src/film-time.mjs';
import { filmFromEdit, editFromFilm } from '../src/film-model.mjs';
import { filmCueTimes } from '../src/take-audio.mjs';
import { createFilmClock } from '../src/film-time.mjs';

const TAKE_SECONDS = 10;
const first = createPage();
const { createReplayEditor } = await import('../src/replay-editor.mjs');
after(() => first.restore());

function openEditor(edit, options = {}) {
  const { element, document, window } = createPage();
  globalThis.document = document;
  globalThis.window = window;
  let playhead = 0;
  const pose = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 };
  const said = [];
  element('camera').value = 'pov';
  element('ed-graph').hidden = true;
  document.body.classList.add('screen-review');
  const editor = createReplayEditor({ $: element, stage: element('stage'), cameraSelect: element('camera'), enabled: () => true, currentTime: () => playhead,
    seek: t => { playhead = t; }, duration: () => TAKE_SECONDS, view: () => ({ cameraState: () => pose, setLook() {} }), changed() {}, notify: text => said.push(text),
    subjectAt: t => ({ x: t, y: 0, z: 0, yaw: 0 }), ...options });
  editor.loadTake(edit);
  const key = (code, held = {}) => {
    document.body.dispatchEvent({ type: 'keydown', code, ...held });
    document.body.dispatchEvent({ type: 'keyup', code, ...held });
  };
  return { editor, said, key, at(t) { playhead = t; }, get time() { return playhead; }, times: () => editor.cameraKeys.map(row => Math.round(row.t * 1e4) / 1e4),
    keyAt(t, x) { playhead = t; pose.x = x; editor.resetFreeCamera(); key('KeyK'); } };
}

test('a freeze is one undo step that carries keys and playhead, and undo puts all of it back', () => {
  const page = openEditor();
  const { editor, keyAt, times, key, said } = page;
  keyAt(2, 0);
  keyAt(6, 10);
  page.at(8);
  editor.editTime('Freeze', addFreeze(undefined, 4, 1.5));
  assert.equal(editor.duration, 11.5);
  assert.deepEqual(times(), [2, 7.5]);
  assert.equal(page.time, 9.5, 'the playhead stays on its moment');
  key('KeyZ', { ctrlKey: true });
  assert.equal(said.at(-1), 'Undone: Freeze.');
  assert.deepEqual(times(), [2, 6]);
  assert.equal(page.time, 8);
  assert.equal(editor.film.time, undefined);
  assert.equal(editor.editTime('Nothing', undefined), false);
});
test('marking says what the marks were, and marking the same part again still counts', () => {
  const marked = [];
  const { editor } = openEditor(undefined, { rangeEdited: before => marked.push(before) });
  assert.equal(editor.editRange('Mark', { in: 2, out: 5 }), true);
  assert.equal(editor.editRange('Mark', { in: 2, out: 5 }), false);
  assert.equal(editor.editRange('Mark', { in: 3, out: 5 }), true);
  assert.deepEqual(marked, [null, undefined, { in: 2, out: 5 }]);
  editor.undo();
  assert.equal(marked.length, 3, 'undo is no new mark');
});
test('trimming shortens the film and says what went with it', () => {
  const page = openEditor();
  const { editor, keyAt, times } = page;
  keyAt(1, 0);
  keyAt(5, 10);
  editor.editRange('Mark', { in: 4, out: 8 });
  const { dropped } = editor.editTime('Trim', keepFilm(editor.clock, [[4, 8]]).time);
  assert.equal(dropped, 1);
  assert.equal(editor.duration, 4);
  assert.deepEqual(times(), [1]);
  assert.equal(editor.film.range, undefined);
  editor.undo();
  assert.deepEqual(times(), [1, 5]);
  assert.deepEqual(editor.film.range, { in: 4, out: 8 });
});
test('markers, the loop and the marks are named undo steps', () => {
  const { editor } = openEditor();
  editor.editMarkers('Add marker', [{ t: 3, name: 'shot' }]);
  editor.editLoop('Loop on', { on: true });
  assert.equal(editor.editLoop('Loop on', { on: true }), false, 'nothing changed, no step');
  assert.equal(editor.undoLabel, 'Loop on');
  editor.undo();
  assert.equal(editor.undoLabel, 'Add marker');
  editor.undo();
  assert.equal(editor.canUndo, false);
  assert.equal(editor.hasEdit(), false);
});
test('Ctrl+C and Ctrl+V copy keys to the playhead, Alt+arrow nudges them a tick', () => {
  const page = openEditor();
  const { editor, keyAt, times, key } = page;
  keyAt(1, 0);
  keyAt(2, 10);
  key('KeyA', { ctrlKey: true });
  key('KeyC', { ctrlKey: true });
  page.at(5);
  key('KeyV', { ctrlKey: true });
  assert.deepEqual(times(), [1, 2, 5, 6]);
  key('ArrowRight', { altKey: true });
  assert.deepEqual(times(), [1, 2, 5.0078, 6.0078]);
  key('KeyZ', { ctrlKey: true });
  key('KeyZ', { ctrlKey: true });
  assert.deepEqual(times(), [1, 2]);
});
test('the time, range, loop and markers are saved with the take and come back the same', () => {
  const { editor } = openEditor();
  editor.editTime('Dip', applySpeedRecipe(undefined, 'dip', 5, TAKE_SECONDS));
  editor.editMarkers('Add', [{ t: 3, name: 'shot' }]);
  editor.editLoop('Loop', { on: true, in: 1, out: 2 });
  editor.editRange('Mark', { in: 1, out: 6 });
  const saved = JSON.parse(JSON.stringify(editor.snapshot()));
  const again = openEditor(saved).editor;
  assert.deepEqual(again.film.time, editor.film.time);
  assert.deepEqual(again.film.markers, [{ t: 3, name: 'shot' }]);
  assert.deepEqual(again.film.loop, { on: true, in: 1, out: 2 });
  assert.deepEqual(again.film.range, { in: 1, out: 6 });
  assert.equal(again.duration, editor.duration);
  // An older take has none of it and saves none of it.
  const old = editFromFilm(filmFromEdit({ cameraKeys: [{ t: 1, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }] }));
  assert.equal(old.time, undefined);
  assert.equal(old.loop, undefined);
});
const asIs = { speed: 1, outputTimeAt: t => t };
test('a sound starts where the film shows its moment, at the film\'s speed, and twice after a rewind', () => {
  const cues = [{ t: 2 }, { t: 5 }, { t: 9 }];
  const plain = filmCueTimes(cues, createFilmClock(undefined, 10), 0, 10, asIs);
  assert.deepEqual(plain.map(row => row.film), [2, 5, 9]);
  const slow = filmCueTimes(cues, createFilmClock({ speed: [{ t: 0, v: 0.5 }] }, 10), 0, 20, asIs);
  assert.deepEqual(slow.map(row => [row.film, row.speed]), [[4, 0.5], [10, 0.5], [18, 0.5]]);
  const back = createFilmClock({ holds: [{ id: 'a', t: 5.5, kind: 'rewind', back: 1, speed: 1, again: 0.5 }] }, 10);
  const twice = filmCueTimes(cues, back, 0, back.duration, asIs).filter(row => row.cue.t === 5);
  assert.equal(twice.length, 2);
  assert.equal(twice[1].speed, 0.5);
  const cut = createFilmClock({ parts: [[4, 6]] }, 10);
  assert.deepEqual(filmCueTimes(cues, cut, 0, 2, asIs).map(row => row.film), [1]);
});
test('a freeze dragged short and long again keeps the camera keys in it apart, and Esc puts all of it back', () => {
  const page = openEditor();
  const { editor, keyAt, times, key } = page;
  editor.editTime('Freeze', addFreeze(undefined, 4, 3));
  for (const t of [4.5, 5.5, 6.5, 9]) keyAt(t, t);
  const before = times();
  const { id } = editor.film.time.holds[0];
  const long = seconds => editor.editTime('Freeze length', changeHold(editor.film.time, id, { seconds }), { gesture: 'Freeze length' });
  document.body.dispatchEvent({ type: 'pointerdown' });
  const steps = editor.steps.length;
  long(0.2);
  assert.ok(times().length < 4);
  long(3.5);
  assert.deepEqual(times(), [4.5, 5.5, 6.5, 9.5]);
  assert.equal(editor.steps.length, steps + 1, 'one step however far it went');
  key('Escape');
  assert.deepEqual(times(), before);
  assert.equal(editor.film.time.holds[0].seconds, 3);
});
test('Esc gives up a drag that has not edited anything yet, and only while it lasts', () => {
  const { editor, key, said } = openEditor();
  let gaveUp = 0;
  const done = editor.holdDrag(() => { gaveUp++; done(); });
  key('Escape');
  key('Escape');
  assert.equal(gaveUp, 1);
  const over = editor.holdDrag(() => { gaveUp++; });
  over();
  key('Escape');
  assert.equal(gaveUp, 1);
  assert.deepEqual(said, []);
});
test('a blended frame stops where a piece of the take was cut out', () => {
  const { editor } = openEditor();
  assert.deepEqual(editor.shotAround(3), [0, Infinity]);
  editor.editTime('Cut', keepFilm(editor.clock, [[0, 2], [5, 7], [8, 10]]).time);
  assert.deepEqual(editor.shotAround(1), [0, 2]);
  assert.deepEqual(editor.shotAround(2), [2, 4]);
  assert.deepEqual(editor.shotAround(5), [4, Infinity]);
});
test('pasting near the end leaves out the keys that would lie past it', () => {
  const page = openEditor();
  const { editor, keyAt, key, times, said } = page;
  keyAt(1, 0);
  keyAt(4, 10);
  key('KeyA', { ctrlKey: true });
  key('KeyC', { ctrlKey: true });
  page.at(8);
  key('KeyV', { ctrlKey: true });
  assert.deepEqual(times(), [1, 4, 8]);
  assert.equal(said.at(-1), 'Pasted 1 key at the playhead. 1 key would lie past the end of the film.');
  assert.equal(editor.undoLabel, 'Paste 1 key');
});
