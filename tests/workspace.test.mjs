import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { gateBox, guideShapes, normalizeGuides } from '../src/frame-guides.mjs';
import { monitorWait, MONITOR_WIDTHS, normalizeMonitor } from '../src/camera-monitor.mjs';
import { dragInView, numberedPoints, pointUnder, projectPoint, viewProjection } from '../src/path-handles.mjs';
import { cameraFrame } from '../src/camera-path-preview.mjs';
import { verticalFov } from '../src/lens.mjs';
import { historyRows } from '../src/history-list.mjs';
import { isTap, shownScale } from '../src/stage-menu.mjs';
import { videoFrameStep } from '../src/workspace.mjs';
import { soloTrack } from '../src/editor-tracks.mjs';
import { createFilmHistory } from '../src/film-history.mjs';
import { createCleanPlayback } from '../src/clean-playback.mjs';
import { createKeymap, KEY_ACTIONS } from '../src/editor-keys.mjs';
import { routeEditorKey } from '../src/editor-keyboard.mjs';
import { editorLayout } from '../src/editor-layout.mjs';

const near = (actual, expected, within = 1e-6) => assert.ok(Math.abs(actual - expected) < within, `${actual} is not ${expected}`);
const camera = ({ x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0, fov = 90 } = {}, aspect = 16 / 9) => {
  const lens = new THREE.PerspectiveCamera(verticalFov(fov) * 180 / Math.PI, aspect, 0.01, 500);
  lens.position.set(x, y, z);
  lens.rotation.set(pitch, yaw, roll, 'YXZ');
  lens.updateMatrixWorld(true);
  return lens;
};

test('a gate keeps the middle of the picture and guides stay inside it', () => {
  assert.deepEqual(gateBox(16 / 9, 0), { x: 0, y: 0, w: 1, h: 1 });
  const wide = gateBox(16 / 9, 2.39);
  near(wide.w, 1);
  near(wide.h, (16 / 9) / 2.39);
  near(wide.y * 2 + wide.h, 1);
  const tall = gateBox(16 / 9, 0.5625);
  near(tall.w * (16 / 9) / tall.h, 0.5625);
  const { lines, boxes } = guideShapes(normalizeGuides({ on: true, thirds: true, safe: true, gate: '0.5625' }), 16 / 9);
  assert.equal(lines.length, 4);
  assert.equal(boxes.length, 2);
  // Without a gate they keep to the picture between the look's black bars.
  near(guideShapes(normalizeGuides({ on: true, thirds: true }), 16 / 9, 2.39).box.h, wide.h);
  for (const [x1, , x2] of lines) assert.ok(Math.min(x1, x2) >= tall.x - 1e-9 && Math.max(x1, x2) <= tall.x + tall.w + 1e-9);
});

test('stored guides are checked, and guides that are on always show something', () => {
  assert.deepEqual(normalizeGuides(null), { on: false, gate: '', thirds: true, centre: false, safe: false, diagonals: false });
  assert.equal(normalizeGuides({ on: true, gate: '7' }).gate, '');
  assert.equal(normalizeGuides({ on: true, gate: '1' }).thirds, false);
});

test('the monitor is held to ten pictures a second and an eighth of the time', () => {
  assert.equal(monitorWait({ now: 1000, last: -Infinity, cost: 0 }), 0);
  assert.equal(monitorWait({ now: 1040, last: 1000, cost: 2 }), 60);
  assert.equal(monitorWait({ now: 1100, last: 1000, cost: 2 }), 0);
  assert.equal(monitorWait({ now: 1100, last: 1000, cost: 30 }), 140);
  assert.deepEqual(normalizeMonitor({ on: true, width: 9999 }), { on: true, width: MONITOR_WIDTHS.max });
  assert.deepEqual(normalizeMonitor('x'), { on: false, width: MONITOR_WIDTHS.start });
});

test('a point of the map is found under the pointer where three.js draws it, and dragging moves it with the pointer', () => {
  const lens = camera({ x: 3, y: 2, z: 5, yaw: 0.7, pitch: -0.2, roll: 0.1, fov: 74 });
  const point = new THREE.Vector3(0.4, 0.3, -6).applyMatrix4(lens.matrixWorld);
  const place = at => { const ndc = at.clone().project(lens); return { x: (ndc.x + 1) / 2 * 1280, y: (1 - ndc.y) / 2 * 720 }; };
  const shown = projectPoint(viewProjection(lens), point, 1280, 720);
  near(shown.x, place(point).x, 1e-3);
  near(shown.y, place(point).y, 1e-3);
  near(shown.depth, 6, 1e-3);
  assert.equal(projectPoint(viewProjection(lens), new THREE.Vector3(0, 0, 3).applyMatrix4(lens.matrixWorld), 1280, 720), null);
  const by = dragInView(lens.matrixWorld.elements, shown.depth, 40, -25, 720, 1 / lens.projectionMatrix.elements[5]);
  const moved = place(point.clone().add(by));
  near(moved.x, shown.x + 40, 1e-2);
  near(moved.y, shown.y - 25, 1e-2);
});

test('the nearest key within reach is taken, the closer one of two in one place', () => {
  const points = [{ x: 100, y: 100, depth: 9 }, null, { x: 101, y: 100, depth: 3 }, { x: 140, y: 100, depth: 1 }];
  assert.equal(pointUnder(points, 100, 101), 2);
  assert.equal(pointUnder(points, 133, 100), 3);
  assert.equal(pointUnder(points, 300, 100), -1);
});

test('the frame drawn at a key is the picture that key takes', () => {
  const pose = { x: 1, y: 2, z: 3, yaw: -0.9, pitch: 0.35, roll: 0.4, fov: 60 };
  const lens = camera(pose);
  const lines = cameraFrame(pose);
  assert.equal(lines.length % 6, 0);
  // The far ends of the four edges from the lens are the corners: top left, top right, bottom right, bottom left.
  const corners = [0, 1, 2, 3].map(index => new THREE.Vector3(...lines.slice(index * 12 + 3, index * 12 + 6)).project(lens));
  [[-1, 1], [1, 1], [1, -1], [-1, -1]].forEach(([x, y], index) => { near(corners[index].x, x, 1e-4); near(corners[index].y, y, 1e-4); });
});

test('the history list has every step, newest first, and goes to any of them', () => {
  const history = createFilmHistory({ value: 0 });
  assert.deepEqual(historyRows(history.steps), [{ label: 'As it was opened', count: 0, state: 'now' }]);
  for (const [index, label] of ['Add camera key', 'Exposure', 'Trim'].entries()) history.apply(label, { value: index + 1 });
  history.go(1);
  assert.equal(history.film.value, 1);
  assert.deepEqual(historyRows(history.steps).map(row => row.state), ['undone', 'undone', 'now', 'done']);
  history.go(3);
  assert.equal(history.film.value, 3);
  assert.deepEqual(historyRows(history.steps).map(row => row.label), ['Trim', 'Exposure', 'Add camera key', 'As it was opened']);
});

test('only a short press that stays put is a click for the menu', () => {
  assert.equal(isTap({ ms: 90, moved: 1 }), true);
  assert.equal(isTap({ ms: 90, moved: 12 }), false);
  assert.equal(isTap({ ms: 600, moved: 0 }), false);
});

test('a typed value counts in what the slider shows', () => {
  assert.equal(shownScale('135%', 1.35, 2), 100);
  assert.equal(shownScale('0%', 0, 1), 100);
  assert.equal(shownScale('50%', 50, 100), 1);
  assert.equal(shownScale('6.0 m/s', 6, 40), 1);
  assert.equal(shownScale('', 1, 2), 1);
});

test('stepping by video frames stays on the grid of the video', () => {
  const grid = { start: 1.5, fps: 60, speed: 1 };
  let t = 1.5;
  for (let index = 0; index < 10; index++) t = videoFrameStep(t, 1, grid);
  near(t, 1.5 + 10 / 60);
  for (let index = 0; index < 4; index++) t = videoFrameStep(t, -1, grid);
  near(t, 1.5 + 6 / 60);
  // Between two frames it goes to the one on that side.
  near(videoFrameStep(1.51, 1, grid), 1.5 + 1 / 60);
  near(videoFrameStep(1.51, -1, grid), 1.5);
  // A quarter-speed video shows a quarter of the film per frame.
  near(videoFrameStep(1.5, 1, { ...grid, speed: 0.25 }), 1.5 + 0.25 / 60);
});

test('solo leaves one track and a second time shows them all', () => {
  const ids = ['highlights', 'kills', 'path'];
  const alone = soloTrack(new Set(['time']), 'kills', ids);
  assert.deepEqual([...alone].sort(), ['highlights', 'path', 'time']);
  assert.deepEqual([...soloTrack(alone, 'kills', ids)], ['time']);
  assert.deepEqual([...soloTrack(new Set(['kills']), 'kills', ids)].sort(), ['highlights', 'path']);
});

test('clean playback shows the film camera, plays, and puts everything back', async () => {
  const calls = [];
  const commands = {};
  let state;
  const listeners = [];
  const editor = { enabled: () => true, onFilm: listener => listeners.push(listener), registry: { commands: { add: row => { commands[row.id] = row; } } },
    keyboard: { provide: callbacks => { state = callbacks; }, handle: owned => Object.assign(commands, owned) } };
  const body = { dataset: {} };
  createCleanPlayback({ editor, body, play: () => calls.push('play'), stop: () => calls.push('stop'), look: () => { calls.push('film'); return () => calls.push('back'); },
    fullScreen: async on => { calls.push(`full ${on}`); return true; } });
  commands.cleanPlayback.run();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(body.dataset.edClean, 'on');
  assert.equal(state.clean(), true);
  commands.leaveClean();
  assert.equal(body.dataset.edClean, undefined);
  assert.deepEqual(calls, ['film', 'full true', 'play', 'full false', 'stop', 'back']);
  // Another take opened under it ends it as well.
  commands.cleanPlayback.run();
  listeners[0]({}, null);
  assert.equal(state.clean(), false);
});

test('Esc ends clean playback before it closes the outliner', () => {
  const keymap = createKeymap(null);
  const escape = { code: 'Escape' };
  const state = { screen: true, enabled: true, dialog: null };
  assert.deepEqual(routeEditorKey(escape, { ...state, clean: true, drawer: true }, keymap), { command: 'leaveClean' });
  assert.deepEqual(routeEditorKey(escape, { ...state, drawer: true }, keymap), { command: 'closeDrawer' });
});

test('a key says who has it, and resetting one action takes its own keys back', () => {
  const keymap = createKeymap(null);
  assert.equal(keymap.owner('KeyM'), 'markKills');
  assert.equal(keymap.isChanged('markCine'), false);
  keymap.set('markCine', 0, 'KeyM');
  assert.equal(keymap.owner('KeyM'), 'markCine');
  assert.deepEqual(keymap.keys('markKills'), [null, null]);
  assert.equal(keymap.isChanged('markKills'), true);
  keymap.reset('markKills');
  assert.deepEqual(keymap.keys('markKills'), ['KeyM', null]);
  assert.deepEqual(keymap.keys('markCine'), [null, null]);
});

test('no two actions of the editor start with the same key', () => {
  const owners = new Map(KEY_ACTIONS.flatMap(({ id, keys }) => keys.map(key => [key, id])));
  const src = new URL('../src/', import.meta.url);
  const twice = [];
  // Features register theirs in code (editor-registry.mjs), so their defaults are read from there; its own header has an example.
  for (const name of fs.readdirSync(src).filter(file => file.endsWith('.mjs') && !['editor-keys.mjs', 'editor-registry.mjs'].includes(file))) {
    for (const [, id, keys] of fs.readFileSync(new URL(name, src), 'utf8').matchAll(/\bid: '(\w+)', label: [^\n]*?keys: \[([^\]]*)\]/g)) {
      for (const [, key] of keys.matchAll(/'([^']+)'/g)) {
        if (owners.has(key)) twice.push(`${key}: ${owners.get(key)} and ${id}`);
        owners.set(key, id);
      }
    }
  }
  assert.ok(owners.has('F11'), 'registered commands are found');
  assert.deepEqual(twice, []);
});

test('dragged panel sizes are kept inside what the window has room for', () => {
  const window = { width: 1920, height: 1080, aspect: 16 / 9, lanes: 3, outliner: true, properties: true, timeline: true };
  const plain = editorLayout(window);
  const wide = editorLayout({ ...window, sizes: { left: 360 } });
  assert.equal(wide.left, 360);
  assert.equal(wide.right, plain.right);
  // However far a panel is dragged, the other one keeps its width.
  const far = editorLayout({ ...window, sizes: { left: 5000 } });
  assert.ok(far.right >= 340, `the properties shrank to ${far.right}`);
  assert.ok(far.left + far.right <= window.width * 0.55 + 1);
});

test('camera keys are numbered where there is room, the selected one always', () => {
  const box = { width: 800, height: 450 };
  const points = [{ x: 100, y: 100 }, { x: 108, y: 104 }, null, { x: 300, y: 100 }, { x: 900, y: 100 }];
  assert.deepEqual(numberedPoints(points, box), [0, 3]);
  assert.deepEqual(numberedPoints(points, box, 1), [1, 3]);
  assert.deepEqual(numberedPoints([], box), []);
});
