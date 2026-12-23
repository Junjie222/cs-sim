import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNT_IN, createLayerSession, layerSpot, wholeCast } from '../src/layer-session.mjs';
import { filmStretches } from '../src/actor-lane.mjs';
import { typedSeconds } from '../src/actor-page.mjs';
import { createFilm } from '../src/film-model.mjs';
import { createFilmClock } from '../src/film-time.mjs';
import { createTimeline, SMOKE } from '../src/utility.mjs';

const RATE = 64;
const frames = Array.from({ length: RATE * 6 + 1 }, (_, tick) => ({ x: 0, y: 0, z: -tick / RATE, vx: 0, vy: 0, vz: -1, yaw: 0, pitch: 0, grounded: true, crouched: false, keys: 0, weapon: 0, health: 100,
  bots: [[4, 0, 0, 0, 0, 100, false], [8, 0, 0, 0, 0, 100, false]], practiceBots: true }));
const rows = [{ tick: RATE * 3, type: 'detonate', pos: [2, 0, 2], data: { id: 4, slot: SMOKE, seed: 7 } }];
const take = { mapId: 'x', tickRate: RATE, frames, events: [], takeEvents: { version: 1, rows }, steadyAir: true, team: 't' };

test('everybody recorded gets a place in the cast, and who has one keeps it', () => {
  const film = { ...createFilm(), actors: [{ id: 3, name: 'Twin', of: 1, hidden: true }] };
  const { actors } = wholeCast(film, take);
  assert.deepEqual(actors.map(({ of }) => of), [1, 'player', 0]);
  assert.equal(new Set(actors.map(({ id }) => id)).size, 3);
  assert.equal(film.actors.length, 1);
});

test('the scene waits for the count-in and then runs with the game', () => {
  const session = createLayerSession({ take, film: createFilm(), start: 2 });
  session.count(100);
  assert.equal(session.left(100), COUNT_IN);
  assert.equal(session.time(101), 2);
  assert.equal(session.left(100 + COUNT_IN), 0);
  const now = 100 + COUNT_IN;
  assert.deepEqual(session.passed(now + 0.5), [2, 2.5]);
  assert.deepEqual(session.passed(now + 0.75), [2.5, 2.75]);
  assert.equal(session.done(now + 3.9), false);
  assert.equal(session.done(now + 4), true);
  const pose = { x: 0, y: 0, z: 0 };
  session.scene.frame(pose, session.time(now + 1));
  assert.equal(pose.staged.list.length, 3, 'the player he plays along with is there too');
  assert.equal(pose.hidePlayer, undefined);
  assert.equal(pose.hiddenBots, undefined);
  // Again from the beginning.
  session.count(200);
  assert.equal(session.time(200), 2);
  assert.deepEqual(session.passed(200 + COUNT_IN + 0.25), [2, 2.25]);
  assert.equal(createLayerSession({ take, film: createFilm(), start: 5.5 }), null);
});

test('grenades of the take burn on the clock of the game beside the player\'s own', () => {
  const session = createLayerSession({ take, film: createFilm(), start: 2 }), own = createTimeline();
  session.count(100);
  const merged = session.utility(own);
  assert.equal(session.utility(own), merged, 'the same until something changes');
  assert.equal(merged.effects.length, rows.length);
  assert.equal(merged.effects[0].at, 100 + COUNT_IN + 1);
  own.effects.push({ id: 9, at: 101, until: 110 });
  own.version++;
  assert.deepEqual(session.utility(own).effects.map(({ id }) => id > 0), [true, false]);
});

test('he comes in at the camera when there is room, else beside the recorded player', () => {
  const player = { x: 0, y: 0, z: 0, yaw: 0 }, floor = () => 0, stands = at => at, clear = () => true;
  const spot = layerSpot({ camera: { x: 5, y: 1.6, z: 5, yaw: 1 }, player, floor, stands, clear });
  assert.deepEqual([spot.x, spot.z, spot.yaw], [5, 5, 1]);
  const beside = layerSpot({ camera: { x: 0, y: 1.6, z: 0, yaw: 0 }, player, floor, stands, clear });
  assert.ok(Math.abs(beside.x - 1.2) < 1e-9);
  const walls = layerSpot({ camera: { x: 5, y: 1.6, z: 5, yaw: 1 }, player, floor, stands: () => null, clear });
  assert.deepEqual([walls.x, walls.z], [0, 0]);
  assert.equal(layerSpot({ camera: { x: 0, y: 1.6, z: 0, yaw: 0 }, player, floor, stands, clear: () => false }).x, 0);
});

test('a clip on take time is where the film shows it', () => {
  const plain = createFilmClock(undefined, 6);
  assert.deepEqual(filmStretches(plain, 1, 3), [[1, 3]]);
  const clock = createFilmClock({ speed: [{ t: 0, v: 0.5 }] }, 6);
  const [[from, to]] = filmStretches(clock, 1, 3);
  assert.ok(Math.abs(from - 2) < 1e-3 && Math.abs(to - 6) < 1e-3);
});

test('typed seconds', () => {
  assert.equal(typedSeconds('1,5 s'), 1.5);
  assert.equal(typedSeconds(''), null);
  assert.equal(typedSeconds('soon'), null);
});
