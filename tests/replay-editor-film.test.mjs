// The replay editor itself, running against a stand-in page (fake-dom.mjs): what a press, a drag or an undo does to the film.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createPage } from './fake-dom.mjs';
import { ORIGINAL_CAMERA_MATH } from '../src/editor-camera.mjs';
import { dragRange, laneTime } from '../src/key-lane.mjs';
import { previewSpan, targetKeyTimes } from '../src/key-picks.mjs';

const TAKE_SECONDS = 10;
const page = createPage();
const { createReplayEditor } = await import('../src/replay-editor.mjs');
after(() => page.restore());

const close = (actual, expected, epsilon = 1e-6, what = '') =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${what} ${actual} should be within ${epsilon} of ${expected}`);
const subjectAt = t => ({ x: 5 * t, y: 1, z: -2 * t, yaw: 0.4 * t });

/** An editor on a fresh page, with a take open. `at(t)` moves the playhead, `pose` is where the free cam is. */
function openEditor(edit) {
  Object.assign(page, createPageParts());
  const { element, document } = page;
  let playhead = 0;
  const pose = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 };
  const said = [];
  const looks = [];
  const camera = element('camera');
  camera.value = 'pov';
  element('ed-graph').hidden = true;
  document.body.classList.add('screen-review');
  const editor = createReplayEditor({ $: element, stage: element('stage'), cameraSelect: camera, enabled: () => true, currentTime: () => playhead,
    seek: t => { playhead = t; editor.lookAt(playhead, { sync: true }); }, duration: () => TAKE_SECONDS, view: () => ({ cameraState: () => pose, setLook: look => looks.push(look) }),
    changed() {}, notify: text => said.push(text), subjectAt });
  editor.loadTake(edit);
  const key = (code, held = {}) => {
    document.body.dispatchEvent({ type: 'keydown', code, ...held });
    document.body.dispatchEvent({ type: 'keyup', code, ...held });
  };
  return { editor, element, pose, said, looks, key, camera,
    at(t) { playhead = t; editor.lookAt(t, { sync: true }); },
    get time() { return playhead; },
    /** Keys the camera at `t`, x metres along. */
    keyAt(t, x) { playhead = t; pose.x = x; editor.resetFreeCamera(); key('KeyK'); },
    times: () => editor.cameraKeys.map(row => row.t),
    marks: () => element('cam-key-markers').children,
    drag(target, from, to, { release = true, ...held } = {}) {
      target.dispatchEvent({ type: 'pointerdown', clientX: from, ...held });
      target.dispatchEvent({ type: 'pointermove', clientX: to, ...held });
      if (release) target.dispatchEvent({ type: 'pointerup', clientX: to, ...held });
    } };
}
// Each test gets its own page, so listeners of an earlier editor are gone.
function createPageParts() {
  const next = createPage();
  globalThis.document = next.document;
  globalThis.window = next.window;
  return { element: next.element, document: next.document, window: next.window };
}

test('add, add, jump back, delete: the key under the playhead goes, not the newest one', () => {
  const { editor, key, keyAt, times, said, ...page } = openEditor();
  keyAt(1, 0);
  keyAt(5, 20);
  assert.deepEqual(editor.pickedTimes, [], 'a new key is not left picked');
  key('Comma');
  key('Delete');
  assert.deepEqual(times(), [5]);
  assert.match(said.at(-1), /Deleted the camera keyframe at 00:01\.00/);
  key('KeyZ', { ctrlKey: true });
  assert.deepEqual(times(), [1, 5]);
  assert.equal(said.at(-1), 'Undone: Delete camera keyframe.');
  page.at(3);
  key('Delete');
  assert.deepEqual(times(), [1, 5], 'nowhere near a key, Delete changes nothing');
  // The key just added can go again at once.
  keyAt(8, 30);
  key('Delete');
  assert.deepEqual(times(), [1, 5]);
});

test('Key ease changes the key the playhead is on, and shows it as the playhead moves', () => {
  const { editor, element, keyAt, at, key } = openEditor();
  keyAt(1, 0);
  keyAt(5, 20);
  key('Comma');
  const ease = element('cam-key-ease');
  ease.value = 'hold';
  ease.dispatchEvent({ type: 'change' });
  assert.equal(editor.cameraKeys[0].ease, 'hold');
  assert.equal(editor.cameraKeys[1].ease, undefined);
  at(3);
  assert.equal(ease.value, 'smooth');
  at(1);
  assert.equal(ease.value, 'hold');
});

test('a sweep on the empty key lane picks keys, a click drops them and moves the playhead', () => {
  const view = openEditor();
  const { editor, element, key, keyAt, times, drag, marks } = view;
  keyAt(1, 0);
  keyAt(3, 10);
  keyAt(6, 20);
  const lane = element('cam-key-lane');
  drag(lane, 50, 400);
  assert.deepEqual(editor.pickedTimes, [1, 3]);
  assert.ok(marks()[0].classList.contains('is-picked') && !marks()[2].classList.contains('is-picked'));
  drag(lane, 550, 700, { shiftKey: true });
  assert.deepEqual(editor.pickedTimes, [1, 3, 6]);
  assert.deepEqual(editor.previewRange(), { start: 1, end: 6 });
  drag(lane, 200, 201);
  assert.deepEqual(editor.pickedTimes, []);
  close(view.time, 2);
  drag(lane, 250, 700);
  key('Delete');
  assert.deepEqual(times(), [1]);
  assert.equal(editor.undoLabel, 'Delete 2 camera keyframes');
  // Jumping to a key lets go of what was picked elsewhere, so Delete means the key you landed on.
  editor.undo();
  drag(lane, 550, 700);
  key('Comma');
  assert.deepEqual(editor.pickedTimes, []);
});

test('dragging a key retimes it as one step, and Esc in the middle puts it back', () => {
  const { editor, key, keyAt, times, drag, marks } = openEditor();
  keyAt(1, 0);
  keyAt(5, 20);
  drag(marks()[1], 500, 700, { shiftKey: true, release: false });
  key('Escape');
  assert.deepEqual(times(), [1, 5]);
  assert.equal(marks()[1].style.left, '50%');
  assert.equal(editor.undoLabel, 'Add camera keyframe');
  drag(marks()[1], 500, 700, { shiftKey: true });
  assert.deepEqual(times(), [1, 7]);
  assert.equal(editor.undoLabel, 'Move camera keyframe');
});

test('an undo in the middle of a key drag ends the drag with the diamond it was on', () => {
  const { editor, key, keyAt, times, drag, marks } = openEditor();
  keyAt(1, 0);
  keyAt(5, 20);
  const mark = marks()[1];
  drag(mark, 500, 700, { shiftKey: true, release: false });
  assert.equal(editor.keyboard.press({ code: 'Escape' }), true);
  drag(marks()[1], 500, 700, { shiftKey: true, release: false });
  const held = marks()[1];
  key('KeyZ', { ctrlKey: true });
  Object.defineProperty(held, 'isConnected', { value: false });
  assert.deepEqual(times(), [1]);
  assert.equal(editor.keyboard.press({ code: 'Escape' }), false, 'nothing is being dragged any more');
});

test('a slider drag is one undo step, and Esc takes it back whole', () => {
  const { editor, element, key, said } = openEditor();
  const exposure = element('look-controls').querySelectorAll('input').concat(element('world-controls').querySelectorAll('input')).find(input => input.id === 'look-exposure');
  const start = editor.look.exposure;
  const slide = value => { exposure.value = String(value); exposure.dispatchEvent({ type: 'input' }); };
  exposure.dispatchEvent({ type: 'pointerdown' });
  slide(1.2);
  slide(1.4);
  exposure.dispatchEvent({ type: 'pointerup' });
  assert.equal(editor.look.exposure, 1.4);
  assert.equal(editor.undoLabel, 'Exposure');
  exposure.dispatchEvent({ type: 'pointerdown' });
  slide(0.7);
  key('Escape');
  slide(0.6);
  assert.equal(editor.look.exposure, 1.4, 'the rest of the drag is ignored');
  exposure.dispatchEvent({ type: 'pointerup' });
  assert.equal(exposure.value, '1.4', 'and the slider shows the film again');
  assert.equal(said.at(-1), 'Canceled: Exposure.');
  editor.undo();
  assert.equal(editor.look.exposure, start);
  editor.redo();
  assert.equal(editor.look.exposure, 1.4);
});

test('a middle click keys the camera at the playhead, from first person too', () => {
  const { editor, element, camera, times, at } = openEditor();
  const click = (type, button) => element('stage').dispatchEvent({ type, button });
  at(2);
  click('mousedown', 1);
  click('mouseup', 1);
  assert.equal(camera.value, 'free', 'it hands over to the free cam');
  assert.deepEqual(times(), [2]);
  assert.equal(editor.keyboard.idle, true);
  click('mousedown', 0);
  assert.deepEqual(times(), [2]);
});

test('handheld is a labelled step and shakes the picture', () => {
  const { editor, element } = openEditor();
  editor.setMode('free');
  const slider = element('cam-handheld');
  slider.value = '0.5';
  slider.dispatchEvent({ type: 'input' });
  assert.equal(editor.undoLabel, 'Shake amount');
  assert.notEqual(editor.cameraFor(1.3).override.yaw, editor.freeCamera.yaw);
  editor.undo();
  assert.equal(editor.cameraFor(1.3).override.yaw, editor.freeCamera.yaw);
});

test('leaving the path takes the camera\'s pose with it and nothing of the key', () => {
  const { editor, keyAt, at, element } = openEditor();
  keyAt(1, 0);
  keyAt(5, 20);
  at(1);
  const ease = element('cam-key-ease');
  ease.value = 'hold';
  ease.dispatchEvent({ type: 'change' });
  editor.setMode('path');
  at(1);
  editor.toggleFilmCamera();
  assert.equal(editor.filmCamera, false);
  assert.deepEqual(Object.keys(editor.freeCamera).sort(), ['fov', 'pitch', 'roll', 'speed', 'x', 'y', 'yaw', 'z']);
  // So the next key made from the free cam has no ease or anchor of the key it came from.
  at(8);
  editor.keyboard.press({ code: 'KeyK' });
  assert.equal(editor.cameraKeys[2].ease, undefined);
  close(editor.cameraKeys[2].anchor.x, subjectAt(8).x);
});

test('on a rigged path the picture, the free cam, a new key and the 3D path agree', () => {
  const { editor, element, keyAt, at, camera } = openEditor();
  keyAt(1, 0);
  keyAt(5, 25);
  const rig = element('cam-rig');
  rig.value = 'follow';
  rig.dispatchEvent({ type: 'change' });
  assert.equal(editor.undoLabel, 'Follow');
  editor.setMode('path');
  at(2.5);
  const shown = editor.cameraFor(2.5).override;
  for (const field of ['x', 'y', 'z', 'yaw', 'pitch', 'fov']) close(editor.cameraPathPreview().poseAt(2.5)[field], shown[field], 1e-9, field);
  assert.equal(editor.cameraPathPreview(), editor.cameraPathPreview(), 'the preview is only rebuilt when the film changes');
  editor.keyboard.press({ code: 'KeyK' });
  assert.equal(editor.cameraKeys.length, 3);
  for (const field of ['x', 'z', 'yaw', 'fov']) close(editor.cameraFor(2.5).override[field], shown[field], 1e-9, `keyed ${field}`);
  editor.undo();
  editor.toggleFilmCamera();
  assert.equal(camera.value, 'free');
  for (const field of ['x', 'y', 'z', 'yaw', 'fov']) close(editor.freeCamera[field], shown[field], 1e-9, `free ${field}`);
});

test('an old take opens, plays, edits and saves with its original camera motion until you choose the new one', () => {
  const old = { cameraKeys: [{ t: 0, x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }, { t: 4, x: 40, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }], interpolation: 'smooth' };
  const { editor, element, keyAt } = openEditor(old);
  editor.setMode('path');
  close(editor.cameraFor(1).override.x, 10, 1e-9);
  assert.equal(element('cam-motion-row').hidden, false);
  editor.setMode('free');
  keyAt(8, 80);
  assert.equal(editor.snapshot().cameraMath, ORIGINAL_CAMERA_MATH);
  close(openEditor(editor.snapshot()).editor.cameraPathPreview().poseAt(1).x, 10, 1e-9);
  element('cam-motion-upgrade').click();
  assert.equal(element('cam-motion-row').hidden, true);
  assert.notEqual(editor.snapshot().cameraMath, ORIGINAL_CAMERA_MATH);
  editor.undo();
  assert.equal(editor.film.camera.math, ORIGINAL_CAMERA_MATH);
  assert.equal(element('cam-motion-row').hidden, false);
});

test('a take nobody edited has nothing to save, and undo starts empty with each take', () => {
  const { editor, keyAt } = openEditor();
  assert.equal(editor.hasEdit(), false);
  assert.equal(editor.canUndo, false);
  keyAt(1, 0);
  assert.equal(editor.hasEdit(), true);
  assert.equal(editor.canUndo, true);
  editor.loadTake(undefined);
  assert.equal(editor.canUndo || editor.hasEdit(), false);
});

test('keying an effect and changing it are named steps', () => {
  const { editor, element, at } = openEditor();
  at(2);
  const exposure = element('look-controls').querySelectorAll('input').concat(element('world-controls').querySelectorAll('input')).find(input => input.id === 'look-exposure');
  const diamond = exposure.parentNode.querySelector('.ed-diamond');
  diamond.click();
  assert.equal(editor.undoLabel, 'Add Exposure keyframe');
  assert.equal(editor.lookTracks.exposure.length, 1);
  at(6);
  exposure.value = '1.5';
  exposure.dispatchEvent({ type: 'input' });
  assert.deepEqual(editor.lookTracks.exposure.map(key => key.t), [2, 6]);
  assert.equal(element('look-key-markers').children.length, 2);
  editor.undo();
  assert.equal(editor.lookTracks.exposure.length, 1);
  editor.undo();
  assert.equal(editor.lookTracks.exposure, undefined);
});

// ── The lane's and the selection's own rules ──

test('dragged keys stop short of the keys that stay and inside the take', () => {
  assert.deepEqual(dragRange([3, 4], [1, 6], 10, 0.5), { min: -1.5, max: 1.5 });
  assert.deepEqual(dragRange([0, 10], [], 10, 0.5), { min: -0, max: 0 });
  // Keys already closer than the gap are not pushed apart.
  assert.deepEqual(dragRange([3], [2.9], 10, 0.5), { min: 0, max: 7 });
  assert.equal(laneTime(150, { left: 100, width: 200 }, 10), 2.5);
  assert.equal(laneTime(50, { left: 100, width: 200 }, 10), 0);
});

test('an edit means the picked keys, or the key under the playhead', () => {
  const keys = [{ t: 1 }, { t: 1.08 }, { t: 5 }];
  assert.deepEqual(targetKeyTimes({ times: [5] }, keys, 1), [5]);
  assert.deepEqual(targetKeyTimes({ times: [] }, keys, 1.07), [1.08]);
  assert.deepEqual(targetKeyTimes({ times: [] }, keys, 3), []);
});

test('a preview plays the picked keys, around one picked key, or the segment at the playhead', () => {
  const times = [1, 3, 6];
  assert.deepEqual(previewSpan({ times: [1, 6] }, times, 0), { start: 1, end: 6 });
  assert.deepEqual(previewSpan({ times: [3] }, times, 0), { start: 1, end: 6 });
  assert.deepEqual(previewSpan({ times: [1] }, times, 9), { start: 1, end: 3 });
  assert.deepEqual(previewSpan({ times: [] }, times, 4), { start: 3, end: 6 });
  assert.deepEqual(previewSpan({ times: [] }, times, 9), { start: 1, end: 6 });
  assert.equal(previewSpan({ times: [] }, [1], 1), null);
});
