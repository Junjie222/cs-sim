import assert from 'node:assert/strict';
import test from 'node:test';
import { createFilm } from '../src/film-model.mjs';
import { createFilmClock } from '../src/film-time.mjs';
import { momentShot, MOMENT_SHOTS } from '../src/moment-shots.mjs';
import { takeMovement } from '../src/take-moments.mjs';

const TAKE = 30;
// The player walks along x and looks at -z; bot 1 stands to his side.
const subjectAt = (t, camera) => camera?.subject === 1 ? { x: 8, y: 0, z: -6, yaw: 0, pitch: 0, eyeY: 1.6 } : { x: t, y: 0, z: 0, yaw: 0, pitch: 0, eyeY: 1.6 };
const context = { takeSeconds: TAKE, subjectAt, eyesAt: t => ({ x: t, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }), clear: () => Infinity };
const kill = { t: 10, bot: 0 };
const make = (kind, more = {}) => {
  const film = createFilm(), made = momentShot(kind, film, { moments: [kill], at: 10, ...context, ...more });
  return { film, made, next: { ...film, ...made.change }, clock: made.change && createFilmClock(made.change.time, TAKE) };
};

test('every clip covers the moment, and a camera is cut to and away from', () => {
  for (const kind of Object.keys(MOMENT_SHOTS)) {
    const { made, next, clock } = make(kind, { next: { t: 12, bot: 1 } });
    assert.equal(made.problem, undefined, kind);
    assert.ok(clock.filmAt(10) > 0 && clock.duration > 3, kind);
    assert.equal(next.range, undefined);
    if (kind === 'eyes') { assert.equal(next.shots, undefined); continue; }
    assert.ok(next.camera.keys.length > 1, kind);
    assert.ok(next.shots.some(shot => shot.camera === 1), kind);
    if (kind !== 'follow') assert.deepEqual([next.shots[0].camera, next.shots.at(-1).camera], ['pov', 'pov'], kind);
    for (const key of next.camera.keys) assert.ok(key.t >= 0 && key.t <= clock.duration + 1e-4, kind);
  }
});
test('a frozen orbit stops the take on the kill, and its camera has the stop for itself', () => {
  const { next, clock } = make('orbit');
  const stop = clock.spans.find(span => span.id);
  assert.deepEqual(next.time.holds.map(({ t, seconds }) => [t, seconds]), [[10, 2.5]]);
  assert.ok(Math.abs(next.shots[1].t - stop.f0) < 1e-5 && Math.abs(next.shots[2].t - stop.f1) < 1e-5);
  assert.equal(next.time.speed, undefined);
});
test('a whip lands on the next kill, which the clip then covers and slows down on', () => {
  const { next, clock } = make('whip', { next: { t: 13, bot: 1 } });
  const hit = clock.filmAt(13);
  assert.ok(next.camera.keys[0].t < hit && next.camera.keys.at(-1).t > hit);
  assert.ok(clock.speedAt(13) < 0.3);
  assert.ok(make('whip').made.problem, 'without another kill it says so');
});
test('what the film had is kept: its cameras, its look and slow motion that is there', () => {
  const film = { ...createFilm(), time: { speed: [{ t: 9.5, v: 0.5 }] } };
  film.camera = { ...film.camera, keys: [{ t: 20, x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 }] };
  const { change } = momentShot('follow', film, { moments: [kill], at: 10, ...context });
  assert.equal(change.others.length, 1);
  assert.equal(change.look, film.look);
  assert.equal(change.time.speed.length, 1);
});

/** A take of `events` [type, seconds], with the player fastest at `fast`. */
function strafes(events, fast = 4) {
  const tickRate = 128;
  return { tickRate, events: events.map(([type, t]) => ({ type, tick: Math.round(t * tickRate) })),
    frames: Array.from({ length: 30 * tickRate }, (_, i) => ({ vx: Math.abs(i / tickRate - fast) < 0.02 ? 10 : 5, vz: 0 })) };
}
test('movement close together is one run, named by what is in it, with its top speed', () => {
  const runs = takeMovement(strafes([['jump', 0.5], ['jump', 2], ['bhop', 3], ['bhop', 4], ['edgebug', 4.6], ['jumpbug', 5], ['jump', 6], ['jump', 12], ['bhop', 20]]));
  assert.deepEqual(runs.map(run => run.title), ['2 bhops, 1 jumpbug, 1 edgebug', '1 bhop']);
  assert.deepEqual([runs[0].start, runs[0].end], [2, 5], 'the jump into it counts, jumps after it do not');
  assert.equal(runs[0].top, Math.round(10 / 0.0254));
  assert.ok(Math.abs(runs[0].topAt - 4) < 0.05);
  assert.ok(Math.abs(runs[0].peak - 4.6) < 0.01, 'an edgebug is harder than a jumpbug');
});
test('a take with plain jumps, or without events, has no movement', () => {
  assert.deepEqual(takeMovement(strafes([['jump', 1], ['jump', 2]])), []);
  assert.deepEqual(takeMovement({ tickRate: 128, frames: [{}] }), []);
});
