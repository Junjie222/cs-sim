import assert from 'node:assert/strict';
import test from 'node:test';
import { CAMERA_MATH, normalizeCameraKeys, ORIGINAL_CAMERA_MATH, sampleCameraPath, shakeCamera } from '../src/editor-camera.mjs';
import {
  cameraMoves, createFilm, dropCameraKeys, easeCameraKeys, editFromFilm, FILM_VERSION, filmFromEdit, filmHasEdit, moveCameraKeys,
  putCameraKey, withCamera,
} from '../src/film-model.mjs';
import { createFilmHistory } from '../src/film-history.mjs';
import { pathCameraAt } from '../src/camera-rig.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';

const close = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);
const key = (t, x, extra) => ({ t, x, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...extra });
const twoKeys = () => normalizeCameraKeys([key(0, 0), key(4, 40, { yaw: 1, pitch: 0.2, fov: 60 })]);
const threeKeys = () => normalizeCameraKeys([key(0, 0), key(4, 40), key(8, 80)]);

// ── The two camera motions ──
// The numbers of the original motion were taken from the code that first shipped it.

test('the original camera motion is kept exactly as old takes were filmed', () => {
  const smooth = sampleCameraPath(twoKeys(), 1, 'smooth', ORIGINAL_CAMERA_MATH);
  close(smooth.x, 10, 1e-12);
  close(smooth.yaw, 0.25, 1e-12);
  close(smooth.pitch, 0.05, 1e-12);
  close(smooth.fov, 82.5, 1e-12);
  close(sampleCameraPath(twoKeys(), 0.5, 'smooth', ORIGINAL_CAMERA_MATH).x, 5, 1e-12);
  const ease = sampleCameraPath(twoKeys(), 1, 'ease', ORIGINAL_CAMERA_MATH);
  close(ease.x, 6.25, 1e-12);
  close(ease.yaw, 0.15625, 1e-12);
  close(ease.fov, 85.3125, 1e-12);
  close(sampleCameraPath(twoKeys(), 1, 'linear', ORIGINAL_CAMERA_MATH).x, 10, 1e-12);
  // A run through three keys keeps its speed at the ends.
  close(sampleCameraPath(threeKeys(), 7, 'smooth', ORIGINAL_CAMERA_MATH).x, 70, 1e-9);
});

test('the original handheld only turned the camera, with its own shake', () => {
  const still = key(0, 5);
  const shaken = shakeCamera(still, 1.25, 0.6, 1, ORIGINAL_CAMERA_MATH);
  close(shaken.yaw, -0.0004527929946342274, 1e-15);
  close(shaken.pitch, -0.0030117935851356765, 1e-15);
  close(shaken.roll, 0.0015960236701433772, 1e-15);
  assert.deepEqual([shaken.x, shaken.y, shaken.z], [5, 2, 0]);
  // The new shake moves the camera too, and is another one.
  const now = shakeCamera(still, 1.25, 0.6, 1, CAMERA_MATH);
  assert.ok(now.x !== 5 || now.y !== 2 || now.z !== 0);
  assert.notEqual(now.yaw, shaken.yaw);
  // No shake leaves the pose alone in both.
  for (const math of [ORIGINAL_CAMERA_MATH, CAMERA_MATH]) assert.equal(shakeCamera(still, 1.25, 0, 1, math).yaw, 0);
});

test('the new camera motion starts and ends a path gently', () => {
  close(sampleCameraPath(twoKeys(), 0.5).x, 3.36, 0.01);
  close(sampleCameraPath(twoKeys(), 1).x, 8.13, 0.01);
  close(sampleCameraPath(threeKeys(), 7).x, 72.81, 0.01);
  assert.equal(sampleCameraPath(twoKeys(), 1).x, sampleCameraPath(twoKeys(), 1, 'smooth', CAMERA_MATH).x);
});

test('a path pose carries the pose only, never a key\'s time, ease or anchor', () => {
  const keys = normalizeCameraKeys([key(0, 0, { ease: 'hold', anchor: { x: 1, y: 2, z: 3, yaw: 0 } })]);
  for (const math of [ORIGINAL_CAMERA_MATH, CAMERA_MATH]) {
    assert.deepEqual(Object.keys(sampleCameraPath(keys, 0, 'smooth', math)).sort(), ['fov', 'pitch', 'roll', 'x', 'y', 'yaw', 'z']);
  }
});

// ── Which motion a take plays with ──

const oldEdit = () => ({ cameraKeys: twoKeys(), interpolation: 'smooth', look: { preset: 'default' }, handheld: 0.4 });

test('a take saved without a motion version plays with the original motion', () => {
  const film = filmFromEdit(oldEdit());
  assert.equal(film.camera.math, ORIGINAL_CAMERA_MATH);
  close(pathCameraAt(film.camera, 1).x, 10, 1e-12);
  assert.equal(filmFromEdit({ handheld: 0.4 }).camera.math, ORIGINAL_CAMERA_MATH, 'a shaking hand without a path is an old move too');
});

test('an old take keeps the original motion through edits, saving and opening again', () => {
  let film = filmFromEdit(JSON.parse(JSON.stringify(oldEdit())));
  film = withCamera(film, putCameraKey(film.camera, key(6, 50)));
  film = withCamera(film, moveCameraKeys(film.camera, [6], 1));
  film = withCamera(film, { handheld: 0.2 });
  const saved = JSON.parse(JSON.stringify(editFromFilm(film, { trimIn: 1 })));
  assert.equal(saved.cameraMath, ORIGINAL_CAMERA_MATH);
  assert.equal(saved.version, FILM_VERSION);
  assert.equal(saved.trimIn, 1);
  const again = filmFromEdit(saved);
  assert.equal(again.camera.math, ORIGINAL_CAMERA_MATH);
  assert.deepEqual(again.camera, film.camera);
});

test('a new film uses the current motion, and says so in the saved take', () => {
  let film = filmFromEdit(undefined);
  assert.equal(film.camera.math, CAMERA_MATH);
  film = withCamera(film, putCameraKey(film.camera, key(0, 0)));
  film = withCamera(film, putCameraKey(film.camera, key(4, 40)));
  const saved = JSON.parse(JSON.stringify(editFromFilm(film)));
  assert.equal(saved.cameraMath, CAMERA_MATH);
  close(pathCameraAt(filmFromEdit(saved).camera, 1).x, 8.13, 0.01);
});

test('an old take whose camera never moved has no old motion to keep', () => {
  const film = filmFromEdit({ look: { preset: 'default' }, viewmodel: undefined });
  assert.equal(film.camera.math, CAMERA_MATH);
  // Clearing an old path and filming a new one starts afresh as well.
  const old = filmFromEdit({ ...oldEdit(), handheld: 0 });
  const cleared = withCamera(old, { keys: [] });
  assert.equal(withCamera(cleared, putCameraKey(cleared.camera, key(1, 0))).camera.math, CAMERA_MATH);
});

test('an old take\'s handheld keeps its own shake when the slider passes through Off', () => {
  let film = filmFromEdit({ handheld: 0.4 });
  for (const handheld of [0.2, 0, 0.3]) film = withCamera(film, { handheld });
  assert.equal(film.camera.math, ORIGINAL_CAMERA_MATH);
});

test('a take that uses what only the new motion has is read as new', () => {
  assert.equal(normalizeTakeEdit({ ...oldEdit(), cameraKeys: [key(0, 0, { ease: 'hold' }), key(4, 40)] }).cameraMath, CAMERA_MATH);
  assert.equal(normalizeTakeEdit({ ...oldEdit(), handheldPace: 2 }).cameraMath, CAMERA_MATH);
  assert.equal(normalizeTakeEdit(oldEdit()).cameraMath, undefined, 'an old edit is not stamped with anything');
  assert.equal(normalizeTakeEdit({ ...oldEdit(), cameraMath: 1, handheldPace: 2 }).cameraMath, 1, 'a saved version always wins');
});

test('choosing a key ease moves an old film to the new motion', () => {
  const film = filmFromEdit(oldEdit());
  const eased = easeCameraKeys(film.camera, [0], 'hold');
  assert.equal(eased.math, CAMERA_MATH);
  assert.equal(eased.keys[0].ease, 'hold');
  assert.equal(easeCameraKeys(film.camera, [0], 'smooth'), null, 'the ease it already has changes nothing');
  // Back to the path's own ease leaves no trace on the key.
  assert.equal('ease' in easeCameraKeys({ ...film.camera, ...eased }, [0], 'smooth').keys[0], false);
});

// ── The film ──

test('the film is plain data: it survives JSON, and an untouched one is not an edit', () => {
  const film = createFilm();
  assert.equal(filmHasEdit(film), false);
  assert.equal(cameraMoves(film.camera), false);
  const round = JSON.parse(JSON.stringify(film));
  assert.deepEqual(round.camera, film.camera);
  assert.equal(round.version, FILM_VERSION);
  assert.equal(filmHasEdit(withCamera(film, putCameraKey(film.camera, key(1, 0)))), true);
  assert.equal(filmHasEdit({ ...film, ragdoll: { force: 2, gravity: 1, friction: 1, speed: 1 } }), true);
});

test('keying near a key updates it and keeps its ease', () => {
  const camera = { ...createFilm().camera, keys: normalizeCameraKeys([key(1, 0, { ease: 'linear' })]) };
  const { keys } = putCameraKey(camera, key(1.01, 9));
  assert.equal(keys.length, 1);
  assert.equal(keys[0].x, 9);
  assert.equal(keys[0].ease, 'linear');
  assert.equal(putCameraKey(camera, key(1.5, 9)).keys.length, 2);
});

test('key edits only touch the keys they name', () => {
  const camera = { ...createFilm().camera, keys: threeKeys() };
  assert.deepEqual(dropCameraKeys(camera, [4]).keys.map(k => k.t), [0, 8]);
  assert.equal(dropCameraKeys(camera, [5]), null);
  assert.deepEqual(moveCameraKeys(camera, [4, 8], 1).keys.map(k => k.t), [0, 5, 9]);
  assert.equal(moveCameraKeys(camera, [], 1), null);
  assert.equal(moveCameraKeys(camera, [5], 1), null, 'a key that is gone cannot move');
  assert.deepEqual(camera.keys.map(k => k.t), [0, 4, 8], 'the camera itself is never changed');
});

// ── Undo ──

function track() {
  let clock = 0;
  const history = createFilmHistory({ n: 0 }, { limit: 3, idleMs: 1000, now: () => clock });
  return { history, wait: ms => { clock += ms; } };
}

test('undo and redo walk the labelled steps', () => {
  const { history } = track();
  assert.equal(history.undo(), null);
  history.apply('One', { n: 1 });
  history.apply('Two', { n: 2 });
  assert.equal(history.undoLabel, 'Two');
  assert.equal(history.undo(), 'Two');
  assert.deepEqual(history.film, { n: 1 });
  assert.equal(history.undoLabel, 'One');
  assert.equal(history.redoLabel, 'Two');
  assert.equal(history.redo(), 'Two');
  assert.deepEqual(history.film, { n: 2 });
  history.undo();
  history.apply('Three', { n: 3 });
  assert.equal(history.redoLabel, null, 'a new edit drops what redo had');
  assert.equal(history.apply('Nothing', history.film), false);
});

test('a held slider is one step however long it rests, and letting go ends it', () => {
  const { history, wait } = track();
  history.hold();
  history.apply('Exposure', { n: 1 }, { gesture: 'exposure' });
  wait(60000);
  history.apply('Exposure', { n: 2 }, { gesture: 'exposure' });
  history.release();
  history.hold();
  history.apply('Exposure', { n: 3 }, { gesture: 'exposure' });
  history.release();
  assert.equal(history.undo(), 'Exposure');
  assert.deepEqual(history.film, { n: 2 });
  history.undo();
  assert.deepEqual(history.film, { n: 0 });
});

test('small changes without a pointer join while they follow each other closely', () => {
  const { history, wait } = track();
  history.apply('Zoom', { n: 1 }, { gesture: 'zoom' });
  wait(500);
  history.apply('Zoom', { n: 2 }, { gesture: 'zoom' });
  wait(500);
  history.apply('Other', { n: 3 }, { gesture: 'other' });
  wait(1500);
  history.apply('Other', { n: 4 }, { gesture: 'other' });
  assert.equal(history.undo(), 'Other');
  assert.deepEqual(history.film, { n: 3 });
  history.undo();
  assert.deepEqual(history.film, { n: 2 });
  history.undo();
  assert.deepEqual(history.film, { n: 0 });
});

test('a drag given up goes back whole, gives redo back what it had and ignores the rest of the drag', () => {
  const { history } = track();
  history.apply('Keep', { n: 1 });
  history.apply('Redo me', { n: 2 });
  history.undo();
  history.hold();
  assert.equal(history.gestureOpen, false);
  history.apply('Exposure', { n: 5 }, { gesture: 'exposure' });
  assert.equal(history.gestureOpen, true);
  assert.equal(history.abandon(), 'Exposure');
  assert.deepEqual(history.film, { n: 1 });
  assert.equal(history.apply('Exposure', { n: 6 }, { gesture: 'exposure' }), false);
  assert.equal(history.release(), true);
  assert.equal(history.redo(), 'Redo me');
  assert.equal(history.apply('Exposure', { n: 7 }, { gesture: 'exposure' }), true);
  assert.equal(history.release(), false);
});

test('the oldest steps go first, and showing a keyed look is no step', () => {
  const { history } = track();
  for (let n = 1; n <= 5; n++) history.apply(`Step ${n}`, { n });
  history.sync({ n: 5, shown: true });
  const labels = [];
  for (let label = history.undo(); label; label = history.undo()) labels.push(label);
  assert.deepEqual(labels, ['Step 5', 'Step 4', 'Step 3']);
  history.reset({ n: 9 });
  assert.equal(history.undoLabel ?? history.redoLabel, null);
});
