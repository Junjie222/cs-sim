import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addFreeze, addRewind, applySpeedRecipe, changeHold, createFilmClock, dropHold, dropSpeedKeys, keepFilm, moveSpeedKey, normalizeFilmTime, putSpeedKey,
  SPEED_RECIPES, takeLeftOut, toggleReverse, wholeTake,
} from '../src/film-time.mjs';
import { retimeFilm } from '../src/film-retime.mjs';
import { createFilm } from '../src/film-model.mjs';

const TAKE = 20;
const close = (actual, expected, epsilon = 1e-9, what = '') =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${what} ${actual} should be within ${epsilon} of ${expected}`);
/** The take second reached by adding the speed up in tiny steps: what the closed form has to agree with. */
function integrate(clock, to, from = 0) {
  const steps = 40000, h = (to - from) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += clock.rateAt(from + (i + 0.5) * h) * h;
  return clock.takeAt(from) + sum;
}

test('without time effects the film is the take, and costs one shared clock', () => {
  const clock = createFilmClock(undefined, TAKE);
  assert.ok(clock.identity);
  assert.equal(clock.duration, TAKE);
  assert.equal(clock.takeAt(7.123456789), 7.123456789);
  assert.equal(clock.filmAt(7), 7);
  assert.equal(createFilmClock(undefined, TAKE), clock);
  assert.deepEqual(clock.forward(1, 2), [[1, 2, 1]]);
});

test('nonsense is dropped and values are kept in range', () => {
  assert.equal(normalizeFilmTime(null), undefined);
  assert.equal(normalizeFilmTime({ speed: [], holds: 'x', parts: [[3, 1]], reverse: 1 }), undefined);
  const time = normalizeFilmTime({ speed: [{ t: 2, v: 2 }, { t: 1.9999, v: 99 }, { t: 1, v: 0.001, ease: 'hold' }, { t: 1.9995, v: 2 }, { t: -1, v: 1 }, { t: 3, v: 0 }],
    holds: [{ t: 4, kind: 'freeze', seconds: 500 }, { t: 1, kind: 'rewind', back: 2 }, { t: 1, kind: 'spin' }, { t: 5, kind: 'freeze', seconds: 0 }],
    parts: [[5, 8], [1, 3], [2.5, 4]] });
  assert.deepEqual(time.speed, [{ t: 1, v: 0.05, ease: 'hold' }, { t: 2, v: 2 }]);
  assert.deepEqual(time.holds, [{ id: 'h2', t: 1, kind: 'rewind', back: 2, speed: 2, again: 1 }, { id: 'h1', t: 4, kind: 'freeze', seconds: 60 }]);
  assert.deepEqual(time.parts, [[1, 4], [5, 8]]);
  assert.deepEqual(normalizeFilmTime(JSON.parse(JSON.stringify(time))), time, 'saving and loading changes nothing');
});

test('a constant speed stretches the film exactly', () => {
  const clock = createFilmClock({ speed: [{ t: 0, v: 0.25 }] }, TAKE);
  assert.equal(clock.duration, 80);
  assert.equal(clock.takeAt(40), 10);
  assert.equal(clock.filmAt(10), 40);
});

test('ramps hit their keys exactly and agree with adding the speed up', () => {
  const time = { speed: [{ t: 2, v: 1 }, { t: 3, v: 0.1 }, { t: 5, v: 0.1, ease: 'linear' }, { t: 6, v: 4, ease: 'hold' }, { t: 9, v: 1 }] };
  const clock = createFilmClock(time, TAKE);
  // 2 s as recorded, then a ramp over 1 s of take at a mean speed of 0.55.
  close(clock.filmAt(3), 2 + 1 / 0.55, 1e-12);
  close(clock.filmAt(5), 2 + 1 / 0.55 + 20, 1e-12);
  close(clock.filmAt(6), 2 + 1 / 0.55 + 20 + 1 / 2.05, 1e-12);
  close(clock.filmAt(9), 2 + 1 / 0.55 + 20 + 1 / 2.05 + 0.75, 1e-12);
  close(clock.duration, 2 + 1 / 0.55 + 20 + 1 / 2.05 + 0.75 + 11, 1e-12);
  for (const at of [2.6, 3.4, 12, 24.1, 24.6, 30]) close(clock.takeAt(at), integrate(clock, at), 2e-4, `at ${at}`);
  for (const [t, v] of [[2, 1], [3, 0.1], [5, 0.1], [6, 4], [9, 1]]) close(clock.speedAt(t), v, 1e-9, `speed at ${t}`);
});

test('film to take to film comes back to the same moment, and never runs backwards', () => {
  const time = { speed: [{ t: 1, v: 1 }, { t: 1.17, v: 0.05 }, { t: 4, v: 8 }, { t: 9, v: 0.3, ease: 'linear' }, { t: 12, v: 1 }] };
  const clock = createFilmClock(time, TAKE);
  let last = -1;
  for (let i = 0; i <= 5000; i++) {
    const f = clock.duration * i / 5000, t = clock.takeAt(f);
    assert.ok(t >= last - 1e-12);
    last = t;
    close(clock.filmAt(t), f, 1e-8);
  }
  assert.equal(clock.takeAt(-5), 0);
  assert.equal(clock.takeAt(1e9), TAKE);
});

test('a freeze stands still for its length and the take goes on from there', () => {
  const time = addFreeze({ speed: [{ t: 0, v: 0.5 }] }, 4, 3);
  const clock = createFilmClock(time, TAKE);
  assert.equal(clock.duration, 43);
  for (const f of [8, 9.5, 10.999]) { assert.equal(clock.takeAt(f), 4); if (f > 8) assert.equal(clock.rateAt(f), 0); }
  close(clock.takeAt(12), 4.5);
  assert.equal(clock.filmAt(4), 8);
  assert.equal(clock.filmAt(4, true), 11);
  assert.deepEqual(clock.spans.map(span => span.kind), ['play', 'freeze', 'play']);
  assert.equal(createFilmClock(changeHold(time, 'h1', { seconds: 1 }), TAKE).duration, 41);
  assert.deepEqual(dropHold(time, 'h1'), { speed: time.speed });
});

test('a freeze in the middle of a ramp leaves the ramp alone', () => {
  const plain = createFilmClock({ speed: [{ t: 2, v: 1 }, { t: 6, v: 0.2 }] }, TAKE);
  const frozen = createFilmClock({ speed: [{ t: 2, v: 1 }, { t: 6, v: 0.2 }], holds: [{ id: 'h1', t: 4, kind: 'freeze', seconds: 2 }] }, TAKE);
  const at = plain.filmAt(4);
  for (const f of [0.5, 1, at - 0.01]) assert.equal(frozen.takeAt(f), plain.takeAt(f));
  for (const f of [at + 0.01, at + 2, 12]) close(frozen.takeAt(f + 2), plain.takeAt(f), 1e-9);
});

test('a rewind goes back, shows it again and carries on where it was', () => {
  const clock = createFilmClock(addRewind(undefined, 6, { back: 2, speed: 4, again: 0.5 }), TAKE);
  close(clock.duration, TAKE + 0.5 + 4);
  close(clock.takeAt(6), 6);
  close(clock.takeAt(6.25), 5);
  close(clock.takeAt(6.5), 4);
  close(clock.takeAt(8.5), 5);
  close(clock.takeAt(10.5), 6);
  close(clock.takeAt(11.5), 7);
  assert.ok(clock.rateAt(6.2) < 0);
  assert.equal(clock.rateAt(8), 0.5);
  close(clock.takeAt(6.4), integrate(clock, 6.4, 6), 1e-4);
  // A shot at 5 s of take is heard twice, the second time slowly; nothing sounds while it runs back.
  assert.deepEqual(clock.occurrences(5), [{ f: 5, rate: 1 }, { f: 8.5, rate: 0.5 }]);
  assert.deepEqual(clock.forward(6, 6.5), []);
  // It never goes back past the start of what the film shows.
  close(createFilmClock(addRewind(undefined, 1, { back: 5, speed: 1, again: 1 }), TAKE).takeAt(2), 0);
});

test('reverse is the same film backwards', () => {
  const time = { speed: [{ t: 3, v: 1 }, { t: 5, v: 0.2 }], holds: [{ id: 'h1', t: 4, kind: 'freeze', seconds: 1 }] };
  const forwards = createFilmClock(time, TAKE), backwards = createFilmClock(toggleReverse(time), TAKE);
  assert.equal(backwards.duration, forwards.duration);
  for (const f of [0, 2, 3.3, 4.4, 9, 40]) close(backwards.takeAt(f), forwards.takeAt(forwards.duration - f), 1e-12);
  assert.ok(backwards.rateAt(1) < 0);
  close(backwards.filmAt(10), forwards.duration - forwards.filmAt(10));
  assert.deepEqual(backwards.forward(0, 5), []);
  assert.deepEqual(toggleReverse(toggleReverse(time)), normalizeFilmTime(time));
});

test('sounds follow the forward stretches of a frame, across a cut and after a freeze', () => {
  const clock = createFilmClock({ parts: [[2, 4], [10, 12]], holds: [{ id: 'h1', t: 3, kind: 'freeze', seconds: 1 }] }, TAKE);
  assert.equal(clock.duration, 5);
  assert.deepEqual(clock.forward(0.5, 2.5).map(row => row.slice(0, 2)), [[2.5, 3], [3, 3.5]]);
  assert.deepEqual(clock.forward(2.9, 3.1).map(row => row.map(value => Math.round(value * 1e6) / 1e6)), [[3.9, 4, 1], [10, 10.1, 1]]);
  assert.deepEqual(clock.occurrences(3), [{ f: 1, rate: 1 }], 'a shot on the freeze is heard once');
  assert.deepEqual(clock.occurrences(10), [{ f: 3, rate: 1 }]);
  assert.deepEqual(clock.occurrences(7), []);
  assert.ok(clock.cutBetween(2.99, 3.01));
  assert.ok(!clock.cutBetween(0, 2.9) && !clock.cutBetween(3, 5));
});

test('trimming keeps the marked film and closes the rest', () => {
  const start = createFilmClock(addFreeze(undefined, 5, 4), TAKE);
  // From inside the freeze (2 s of it left) to take second 8.
  const { time } = keepFilm(start, [[7, 12]]);
  const clock = createFilmClock(time, TAKE);
  close(clock.duration, 5);
  assert.equal(clock.takeAt(1.9), 5);
  close(clock.takeAt(5), 8);
  for (const f of [0, 1, 2.5, 4, 5]) close(clock.takeAt(f), start.takeAt(7 + f), 1e-6);
  close(takeLeftOut(time, TAKE), 17);
  // The whole take is back when asked for, with what is left of the freeze.
  assert.equal(createFilmClock(wholeTake(time), TAKE).duration, 22);
  assert.equal(keepFilm(start, [[3, 3.001]]), null);
});

test('cutting a piece out joins what is around it', () => {
  const base = createFilmClock({ speed: [{ t: 0, v: 2 }] }, TAKE);
  const { time } = keepFilm(base, [[0, 2], [6, base.duration]]);
  assert.deepEqual(time.parts, [[0, 4], [12, 20]]);
  const clock = createFilmClock(time, TAKE);
  assert.equal(clock.duration, 6);
  assert.equal(clock.takeAt(2.5), 13);
  assert.equal(clock.filmAt(8), null);
  // A second cut on the shortened film, and one that leaves everything in.
  assert.deepEqual(keepFilm(clock, [[1, 6]]).time.parts, [[2, 4], [12, 20]]);
  assert.equal(keepFilm(base, [[0, base.duration]]).time.parts, undefined);
  // Backwards films trim by what they show, not by the take's order.
  const back = keepFilm(createFilmClock({ reverse: true }, TAKE), [[0, 5]]);
  assert.deepEqual(back.time, { parts: [[15, 20]], reverse: true });
});

test('every recipe lands on its moment and gives back the speed around it', () => {
  for (const id of Object.keys(SPEED_RECIPES)) {
    const clock = createFilmClock(applySpeedRecipe(undefined, id, 10, TAKE), TAKE);
    assert.equal(clock.speedAt(5), 1, id);
    if (id !== 'ending') assert.equal(clock.speedAt(19), 1, id);
    assert.ok(clock.duration > TAKE, id);
  }
  const half = { speed: [{ t: 0, v: 0.5 }] };
  const dip = applySpeedRecipe(half, 'dip', 10, TAKE);
  assert.deepEqual(dip.speed, [{ t: 0, v: 0.5 }, { t: 9.5, v: 0.5 }, { t: 10, v: 0.1 }, { t: 10.5, v: 0.5 }]);
  assert.deepEqual(applySpeedRecipe(dip, 'dip', 10, TAKE), dip, 'the same recipe twice is one');
  assert.equal(applySpeedRecipe(undefined, 'nope', 10, TAKE), undefined);
  assert.deepEqual(applySpeedRecipe(undefined, 'dip', 0, TAKE).speed.map(key => key.t), [0, 0.5], 'keys outside the take are left off');
});

test('speed keys can be added, moved and removed one by one', () => {
  let time = putSpeedKey(undefined, 4, 0.5);
  time = putSpeedKey(time, 4.001, 0.25, 'linear');
  assert.deepEqual(time.speed, [{ t: 4, v: 0.25, ease: 'linear' }]);
  time = moveSpeedKey(putSpeedKey(time, 8, 1), 4, 5, 2);
  assert.deepEqual(time.speed, [{ t: 5, v: 2, ease: 'linear' }, { t: 8, v: 1 }]);
  assert.equal(dropSpeedKeys(time, [5, 8]), undefined);
});

const filmWith = keys => { const film = createFilm(); return { ...film, camera: { ...film.camera, keys: keys.map(t => ({ t, x: t, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 })) } }; };

test('keys, markers and marks stay on their moment when the time around them changes', () => {
  const film = { ...filmWith([2, 6, 10]), lookTracks: { exposure: [{ t: 3, v: 0.5 }, { t: 9, v: 1 }] }, markers: [{ t: 10, name: 'Ace' }], range: { in: 4 }, loop: { on: true, in: 8, out: 12 } };
  const { film: next, before, after, dropped } = retimeFilm(film, addFreeze(applySpeedRecipe(undefined, 'slam', 5, TAKE), 6, 3), TAKE);
  assert.equal(dropped, 0);
  const moment = (one, two, what) => close(after.takeAt(two), before.takeAt(one), 1e-6, what);
  next.camera.keys.forEach((key, i) => moment(film.camera.keys[i].t, key.t, `key ${i}`));
  moment(3, next.lookTracks.exposure[0].t); moment(10, next.markers[0].t); moment(4, next.range.in); moment(12, next.loop.out);
  assert.equal(next.range.out, undefined, 'an out mark on the end stays there');
  assert.equal(next.camera.keys[0].t, 2, 'what comes before is not touched');
  close(next.camera.keys[1].t, after.filmAt(6), 1e-9, 'a key on the freeze is at its start');
  assert.deepEqual(film.camera.keys.map(key => key.t), [2, 6, 10], 'the old film is not changed');
});

test('a key inside a freeze keeps its place in it, and goes when its stretch is cut out', () => {
  const time = addFreeze(undefined, 5, 4);
  const film = { ...filmWith([1, 7, 15]), time };
  const slower = retimeFilm(film, putSpeedKey(time, 0, 0.5), TAKE).film;
  assert.deepEqual(slower.camera.keys.map(key => key.t), [2, 12, 26]);
  const { film: cut, dropped } = retimeFilm(film, keepFilm(createFilmClock(time, TAKE), [[5, 12]]).time, TAKE);
  assert.equal(dropped, 2);
  close(cut.camera.keys[0].t, 2);
  const gone = retimeFilm(film, undefined, TAKE).film;
  assert.deepEqual(gone.camera.keys.map(key => key.t), [1, 5, 11]);
  const back = retimeFilm(filmWith([1, 4]), { reverse: true }, TAKE).film;
  assert.deepEqual(back.camera.keys.map(key => [key.t, key.x]), [[16, 4], [19, 1]]);
});
