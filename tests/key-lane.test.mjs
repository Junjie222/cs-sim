// The timeline's lanes under the pointer: a sweep over several lanes, and speed keys dragged up and down.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createPage } from './fake-dom.mjs';
import { liftedSpeed } from '../src/film-time-lane.mjs';
import { putSpeedKey, scaleSpeedKeys } from '../src/film-time.mjs';

const first = createPage();
const { createReplayEditor } = await import('../src/replay-editor.mjs');
const { createTimeLane } = await import('../src/film-time-lane.mjs');
after(() => first.restore());

function open(edit) {
  const { element, document, window } = createPage();
  Object.assign(globalThis, { document, window });
  let playhead = 0;
  element('camera').value = 'pov';
  element('ed-graph').hidden = true;
  document.body.classList.add('screen-review');
  const editor = createReplayEditor({ $: element, stage: element('stage'), cameraSelect: element('camera'), enabled: () => true, currentTime: () => playhead,
    seek: t => { playhead = t; }, duration: () => 10, view: () => ({ cameraState: () => ({ x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }), setLook() {} }), changed() {}, notify() {},
    subjectAt: t => ({ x: t, y: 0, z: 0, yaw: 0 }) });
  editor.loadTake(edit);
  return { editor, element, document };
}
const key = (t, more) => ({ t, x: t, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...more });
const boxed = (el, top, height = 20) => { el.getBoundingClientRect = () => ({ left: 0, top, width: 1000, height }); };

test('a sweep that leaves its lane picks on every lane it reaches, and Esc puts the selection back', () => {
  const { editor, element } = open({ cameraKeys: [key(1), key(3), key(7)], lookTracks: { exposure: [{ t: 2, v: 0.2 }, { t: 6, v: 0.4 }] } });
  const [camera, effects] = [element('cam-key-lane'), element('look-key-lane')];
  boxed(camera, 0);
  boxed(effects, 30);
  const drag = (type, clientX, clientY, held) => camera.dispatchEvent({ type, clientX, clientY, ...held });
  drag('pointerdown', 50, 10);
  drag('pointermove', 400, 12);
  assert.deepEqual(editor.selection.camera.times, [1, 3]);
  assert.equal(editor.selection.effects, undefined, 'only its own lane while the pointer stays there');
  drag('pointermove', 400, 40);
  assert.deepEqual(editor.selection.effects.times, [2]);
  assert.equal(element('look-key-markers').querySelectorAll('.ed-sweep-box').length, 1);
  drag('pointermove', 400, 12);
  assert.equal(editor.selection.effects?.times.length ?? 0, 0, 'back on its own lane, the other lets go');
  drag('pointermove', 400, 40);
  drag('pointerup', 400, 40);
  assert.deepEqual([editor.selection.camera.times, editor.selection.effects.times], [[1, 3], [2]]);
  assert.equal(element('look-key-markers').querySelectorAll('.ed-sweep-box').length, 0);
  // Ctrl adds on every lane; Esc in the middle puts all of it back.
  drag('pointerdown', 550, 10, { ctrlKey: true });
  drag('pointermove', 800, 40, { ctrlKey: true });
  assert.deepEqual([editor.selection.camera.times, editor.selection.effects.times], [[1, 3, 7], [2, 6]]);
  camera.dispatchEvent({ type: 'pointercancel' });
  assert.deepEqual([editor.selection.camera.times, editor.selection.effects.times], [[1, 3], [2]]);
});

test('a speed key drags up and down: one named step, scaled together with the keys picked with it', () => {
  const { editor, document } = open({ cameraKeys: [], time: { speed: [{ t: 2, v: 1 }, { t: 5, v: 0.5 }] } });
  const lane = createTimeLane({ editor });
  editor.registry.lanes.add(lane);
  const host = document.createElement('div');
  lane.build(host);
  lane.refresh();
  const marks = () => host.querySelectorAll('.time-key');
  const drag = (mark, up, end = 'pointerup') => {
    mark.dispatchEvent({ type: 'pointerdown', clientX: 100, clientY: 100 });
    mark.dispatchEvent({ type: 'pointermove', clientX: 101, clientY: 100 - up, shiftKey: true });
    mark.dispatchEvent({ type: end, clientX: 101, clientY: 100 - up });
  };
  const speeds = () => editor.film.time.speed.map(row => row.v);
  drag(marks()[1], -2.73);
  assert.deepEqual(speeds(), [1, 0.5], 'under three pixels is a click');
  drag(marks()[1], -4);
  assert.ok(speeds()[1] < 0.5 && speeds()[1] > 0.1, `slower: ${speeds()}`);
  assert.equal(editor.film.time.speed[1].t, 5, 'its moment stays');
  assert.equal(editor.undoLabel, 'Speed');
  editor.undo();
  assert.deepEqual(speeds(), [1, 0.5]);
  drag(marks()[1], -4, 'pointercancel');
  assert.deepEqual(speeds(), [1, 0.5], 'given up');
  editor.setSelection({ time: { times: lane.keys.times(editor.film), anchor: null } });
  drag(marks()[0], 4);
  assert.ok(Math.abs(speeds()[0] / speeds()[1] - 2) < 0.02 && speeds()[0] > 1, `both by as much: ${speeds()}`);
});

test('a lifted speed sticks to the usual ones unless Shift is held, and stays in range', () => {
  assert.equal(liftedSpeed(0.5, 14, 100), 1);
  assert.notEqual(liftedSpeed(0.5, 13.5, 100, { free: true }), 1);
  assert.equal(liftedSpeed(1, 1000, 30), 8);
  assert.equal(liftedSpeed(1, -1000, 30), 0.05);
  const time = scaleSpeedKeys(putSpeedKey(putSpeedKey(undefined, 1, 0.1), 2, 4), [1, 2], 4);
  assert.deepEqual(time.speed.map(row => row.v), [0.4, 8]);
});
