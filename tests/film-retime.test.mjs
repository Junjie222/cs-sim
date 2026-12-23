import assert from 'node:assert/strict';
import test from 'node:test';
import { createFilm } from '../src/film-model.mjs';
import { sampleCameraPath } from '../src/editor-camera.mjs';
import { retimeFilm } from '../src/film-retime.mjs';
import { addFreeze, applySpeedRecipe, createFilmClock, keepFilm, slowMotionAround, toggleReverse, wholeTake } from '../src/film-time.mjs';

const key = t => ({ t, x: t, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 });
const filmWith = (keys, more) => { const film = createFilm(); return { ...film, camera: { ...film.camera, keys: keys.map(key) }, ...more }; };
const at = film => film.camera.keys.map(row => Math.round(row.t * 1e6) / 1e6);

test('a freeze pushes what comes after it and leaves what comes before', () => {
  const { film, moved, dropped } = retimeFilm(filmWith([1, 4, 6], { markers: [{ t: 5, name: 'a' }], range: { in: 2, out: 8 } }), addFreeze(undefined, 4.5, 2), 10);
  assert.deepEqual(at(film), [1, 4, 8]);
  assert.equal(film.markers[0].t, 7);
  assert.deepEqual(film.range, { in: 2, out: 10 });
  assert.equal(moved, 2);
  assert.equal(dropped, 0);
});
test('a camera key stays on its moment of the take through a dip', () => {
  const time = applySpeedRecipe(undefined, 'snap', 5, 10);
  const { film } = retimeFilm(filmWith([5, 9]), time, 10);
  const clock = createFilmClock(time, 10);
  assert.ok(Math.abs(clock.takeAt(film.camera.keys[0].t) - 5) < 1e-6);
  assert.ok(Math.abs(clock.takeAt(film.camera.keys[1].t) - 9) < 1e-6);
  assert.ok(film.camera.keys[1].t > 10);
});
test('a key inside a freeze keeps its place in it, and goes back with it', () => {
  const frozen = addFreeze(undefined, 4, 2);
  const start = filmWith([5], { time: frozen });
  const moved = retimeFilm(start, addFreeze(frozen, 1, 1), 10).film;
  assert.deepEqual(at(moved), [6]);
});
test('trimming drops what it cuts and pulls the rest forward', () => {
  const { time } = keepFilm(createFilmClock(undefined, 10), [[3, 7]]);
  const { film, dropped } = retimeFilm(filmWith([1, 4, 6, 9], { range: { in: 3, out: 7 }, loop: { on: true, in: 1, out: 2 } }), time, 10);
  assert.deepEqual(at(film), [1, 3]);
  assert.equal(dropped, 2);
  assert.equal(film.range, undefined);
  // The loop was in the part that left: it goes round the film again.
  assert.deepEqual(film.loop, { on: true });
  const back = retimeFilm(film, wholeTake(film.time), 10).film;
  assert.deepEqual(at(back), [4, 6]);
});
test('reversing turns the keys round in order', () => {
  const { film } = retimeFilm(filmWith([1, 4, 6]), toggleReverse(undefined), 10);
  assert.deepEqual(at(film), [4, 6, 9]);
  assert.deepEqual(film.camera.keys.map(row => row.x), [6, 4, 1]);
});
test('an effect key and nothing else: untouched parts keep their identity', () => {
  const film = filmWith([1]);
  const next = retimeFilm(film, addFreeze(undefined, 5, 1), 10).film;
  assert.equal(next.camera, film.camera);
  assert.equal(next.lookTracks, film.lookTracks);
});
test('the keys of one slow motion are found from inside it, and only those', () => {
  let time = applySpeedRecipe(undefined, 'dip', 3, 20);
  time = applySpeedRecipe(time, 'snap', 10, 20);
  assert.equal(slowMotionAround(time, 3.1).length, 3);
  assert.equal(slowMotionAround(time, 10).length, 4);
  assert.deepEqual(slowMotionAround(time, 6), []);
  assert.deepEqual(slowMotionAround(time, 1), []);
  assert.deepEqual(slowMotionAround(undefined, 1), []);
  assert.equal(slowMotionAround({ speed: [{ t: 0, v: 0.5 }] }, 8).length, 1);
});
test('the keys of a freeze that goes leave one key, and the path stays a path', () => {
  const start = filmWith([1, 4, 4.5, 5, 6, 8], { time: addFreeze(undefined, 4, 2) });
  const { film, dropped } = retimeFilm(start, undefined, 10);
  assert.deepEqual(at(film), [1, 4, 6]);
  assert.equal(film.camera.keys[1].x, 4, 'the key that was on the moment before it froze');
  assert.equal(dropped, 3);
  for (const way of ['spline', 'smooth', 'linear']) for (let t = 0; t < 9; t += 0.05) assert.ok(Number.isFinite(sampleCameraPath(film.camera.keys, t, way).x), `${way} at ${t}`);
});
