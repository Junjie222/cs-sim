import test from 'node:test';
import assert from 'node:assert/strict';
import { cutPerformance, gaitSpeed, normalizePacked, openPerformance, packPerformance, performanceOf, performanceSeconds, routePerformance } from '../src/actor-performance.mjs';
import { normalizeActors, normalizeActorTakes, PLAYER_ENTRY } from '../src/film-actors.mjs';
import { cueLaneKeys, cueShotTimes, normalizeCues } from '../src/film-cues.mjs';
import { createFilm, editFromFilm, filmFromEdit, filmHasEdit } from '../src/film-model.mjs';
import { createFilmClock } from '../src/film-time.mjs';
import { finishFramePose } from '../src/frame-pose.mjs';
import { sampleReplay } from '../src/replay.mjs';
import { createStagedScene } from '../src/staged-scene.mjs';
import { takeSoundCues } from '../src/take-audio.mjs';
import { takeTimeline } from '../src/utility.mjs';
import { WEAPONS } from '../src/match.mjs';

const RATE = 64;
// Four seconds: the player walks along -z and shoots at 1 s; bot 0 walks along +x, shoots at 2 s and dies at 3 s.
function takeWith(more = {}) {
  const frames = Array.from({ length: RATE * 4 + 1 }, (_, tick) => {
    const t = tick / RATE;
    const dead = t >= 3;
    return { x: 0, y: 0, z: -t * 3, vx: 0, vy: 0, vz: -3, yaw: 0, pitch: 0, grounded: true, crouched: false, keys: 0, weapon: 0, health: 100, eyeY: 1.62, stanceBlend: 0,
      shot: tick === RATE, ...(tick === RATE && { tracer: { start: [0, 1.62, -3], end: [0, 1.62, -23], impact: true, impacts: [{ pos: [0, 1.62, -23], normal: [0, 0, 1], kind: 'wall' }] } }),
      bots: [[Math.min(t, 3) * 2, 0, 5, 1.2, 0, dead ? 0 : 100, tick === RATE * 2], [10, 0, 10, 0, 0, 100, false]], practiceBots: true, botCrouch: 0 };
  });
  const rows = [{ tick: 20, type: 'step', pos: [0, 0, -1], data: { surface: 'wood', gain: 0.8 } }, { tick: 30, type: 'step', pos: [1, 0, 5], data: { surface: 'wood', gain: 0.8, actor: 0 } },
    { tick: RATE * 2, type: 'shot', pos: [4, 1.62, 5], data: { actor: 0, to: [4, 1.62, 25], impact: true, weapon: 0 } },
    { tick: RATE * 2, type: 'impact', pos: [4, 1.62, 25], data: { actor: 0, kind: 'wall', normal: [0, 0, -1] } },
    { tick: RATE * 3, type: 'death', pos: [6, 0, 5], data: { actor: 0, zone: 'body' } }];
  return { mapId: 'x', tickRate: RATE, frames, events: [], takeEvents: { version: 1, rows }, steadyAir: true, team: 't', ...more };
}
const near = (a, b, reach = 1e-3) => assert.ok(Math.abs(a - b) <= reach, `${a} is not ${b}`);
function stageOf(take, parts, more) {
  const film = { ...createFilm(), ...parts };
  film.actorTakes = normalizeActorTakes(film.actorTakes, film.actors);
  film.actors = normalizeActors(film.actors, film.actorTakes);
  film.cues = normalizeCues(film.cues);
  const stage = createStagedScene({ replay: () => take, film: () => film, ...more });
  const at = t => finishFramePose(sampleReplay(take, t, { smooth: true }), 'still', { staged: stage }, { time: t });
  return { stage, at, film };
}

test('a performance packs into the film and comes back the same', () => {
  const take = takeWith();
  const own = performanceOf(take), bot = performanceOf(take, 0);
  assert.equal(performanceOf(take), own);
  assert.equal(performanceOf(take, 5), null);
  for (const performance of [own, bot]) {
    const packed = normalizePacked(JSON.parse(JSON.stringify(packPerformance(performance))));
    const back = openPerformance(packed);
    assert.equal(normalizePacked(packed), packed);
    assert.equal(performanceSeconds(back), 4);
    for (const t of [0.4, 1.01, 2.02, 3.6]) {
      const a = sampleReplay(performance, t, { smooth: true }), b = sampleReplay(back, t, { smooth: true });
      for (const name of ['x', 'y', 'z']) near(a[name], b[name]);
      near(a.yaw, b.yaw, 2e-4);
      near(a.anim.fwd, b.anim.fwd, 0.02);
      assert.equal(a.weapon, b.weapon);
      assert.equal(a.health, b.health);
      near(Math.min(9, a.fireAge), Math.min(9, b.fireAge));
    }
    assert.equal(back.takeEvents.rows.length, performance.takeEvents.rows.length);
  }
  assert.equal(normalizePacked({ rate: 64, count: 4, data: 'AAAA' }), null);
  assert.equal(performanceSeconds(cutPerformance(own, 32, 96)), 1);
});

test('a route goes at the speed of its gait, stops where it waits and is heard', () => {
  const route = routePerformance({ points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -12, gait: 'walk', wait: 1 }, { x: 6, y: 0, z: -12 }] });
  const fast = Math.max(...route.frames.map(({ vz }) => -vz));
  near(fast, gaitSpeed('run'), 0.05);
  assert.ok(route.takeEvents.rows.some(({ type }) => type === 'step'));
  const still = route.frames.filter(({ vx, vz }) => Math.hypot(vx, vz) < 1e-6).length / route.tickRate;
  assert.ok(still >= 1 && still < 1.3, `${still}`);
  const last = route.frames.at(-1);
  near(last.x, 6, 0.01); near(last.z, -12, 0.01);
  assert.ok(Math.max(...route.frames.map(({ vx }) => vx)) <= gaitSpeed('walk') + 0.05);
});

test('an actor plays somebody else\'s run at another time and place, with his shots and steps', () => {
  const take = takeWith();
  const { stage, at } = stageOf(take, { actors: [{ id: 1, name: 'A', team: 'ct', move: { x: 5, y: 1, z: 0, turn: 0 }, blocks: [{ t: 1, in: 0, len: 2, own: 'player' }] }] });
  assert.equal(at(0.5).staged.list[0].z, 0);
  const pose = at(2.02);
  const [actor] = pose.staged.list;
  near(actor.x, 5); near(actor.y, 1); near(actor.z, -3.06, 0.01); near(actor.eyeY, 2.62);
  assert.ok(actor.fireAge < 0.05);
  const shot = pose.tracers.find(({ shooter }) => shooter === 17);
  assert.deepEqual(shot.start, [5, 2.62, -3]);
  assert.equal(pose.impacts.length, 3, 'the marks of the player, the bot and the actor');
  // After his stretch he stands where it left him.
  const after = at(3.5).staged.list[0];
  near(after.z, -6); assert.equal(after.vz, 0); assert.equal(after.anim.speed, 0);
  const heard = stage.take(take);
  assert.equal(stage.take(take), heard);
  assert.notEqual(heard, take);
  const step = heard.takeEvents.rows.find(({ type, data }) => type === 'step' && data.actor === 17);
  near(step.tick / RATE, 1 + 20 / RATE);
  assert.deepEqual(step.pos, [5, 1, -1]);
  const cues = takeSoundCues(heard, { world: { weapon: slot => WEAPONS[slot] } });
  assert.ok(cues.some(cue => cue.what === 'gun' && cue.actor === 17 && Math.abs(cue.t - 2) < 0.01));
  assert.ok(cues.some(cue => cue.action === 'fire' && cue.t === 1), 'the player is still heard');
});

test('a stand-in takes a bot\'s place; without changes nothing else differs', () => {
  const take = takeWith();
  const looks = stageOf(take, { actors: [{ id: 1, name: 'A', of: 0, team: 'ct', finish: 'stock' }] });
  const pose = looks.at(2.02);
  assert.equal(pose.hiddenBots, 1);
  assert.equal(pose.staged.list[0].index, 0);
  assert.equal(looks.stage.take(take), take);
  assert.equal(pose.tracers.length, 1);
  const hidden = stageOf(take, { actors: [{ id: 1, name: 'A', of: 0, hidden: true }] });
  const gone = hidden.at(2.02);
  assert.equal(gone.staged, undefined);
  assert.equal(gone.hiddenBots, 1);
  assert.equal(gone.tracers.length, 0);
  assert.equal(gone.impacts.length, 1);
  assert.ok(!hidden.stage.take(take).takeEvents.rows.some(({ data }) => data?.actor === 0));
  // Moved, he falls where he is now.
  const moved = stageOf(take, { actors: [{ id: 1, name: 'A', of: 0, move: { x: 0, y: 0, z: 2, turn: 0 } }] });
  const [corpse] = moved.at(3.5).staged.list;
  assert.equal(corpse.health, 0); near(corpse.deathAge, 0.5); near(corpse.z, 7);
  assert.deepEqual(moved.stage.take(take).takeEvents.rows.find(({ type }) => type === 'death').pos, [6, 0, 7]);
});

test('the player with a stand-in is heard from where he is now, and silent when he is hidden', () => {
  const take = takeWith();
  const moved = stageOf(take, { actors: [{ id: 1, name: 'A', of: 'player', move: { x: 3, y: 0, z: 0, turn: 0 } }] }, { trace: (from, yaw, pitch) => ({ to: [9, 9, 9], impact: true, impacts: [{ pos: [9, 9, 9], normal: [0, 1, 0], kind: 'wall' }] }) });
  const heard = moved.stage.take(take);
  near(heard.frames[64].x, 3);
  assert.deepEqual(heard.frames[64].tracer.end, [9, 9, 9]);
  const pose = moved.at(1.01);
  assert.equal(pose.hidePlayer, true);
  assert.equal(pose.tracers.length, 1);
  assert.equal(pose.tracers[0].shooter, PLAYER_ENTRY);
  const hidden = stageOf(take, { actors: [{ id: 1, name: 'A', of: 'player', hidden: true }] }).stage.take(take);
  assert.ok(!takeSoundCues(hidden, { world: { weapon: slot => WEAPONS[slot] } }).some(cue => cue.action || (cue.kind === 'step' && !cue.world)));
});

test('an actor looks at a point or at somebody while his feet go on', () => {
  const take = takeWith();
  const { at } = stageOf(take, { actors: [{ id: 1, name: 'A', blocks: [{ t: 0, in: 0, len: 4, own: 'player' }], aim: { x: 100, y: 1.62, z: -3 } }, { id: 2, name: 'B', spot: { x: 0, y: 0, z: 20, yaw: 1 }, aim: { who: 17 } }] });
  const [a, b] = at(1).staged.list;
  near(a.yaw, -Math.PI / 2, 0.01);
  near(a.anim.left, 3, 0.1); near(a.anim.fwd, 0, 0.1);
  near(b.yaw, 0, 0.01);
});

test('cues go off as the take\'s own effects do, and shots come from a place or out of somebody\'s gun', () => {
  const take = takeWith();
  const trace = (from, yaw) => ({ to: [from.x - Math.sin(yaw) * 10, from.y, from.z - Math.cos(yaw) * 10], impact: true, impacts: [{ pos: [0, 0, 0], normal: [0, 1, 0], kind: 'wall' }] });
  const { stage, at } = stageOf(take, { cues: [{ id: 1, t: 1, kind: 'smoke', x: 1, y: 0, z: 1 }, { id: 2, t: 2, kind: 'shot', x: 0, y: 1, z: 0, yaw: 0, pitch: 0, weapon: 0, count: 3 },
    { id: 3, t: 0.5, kind: 'shot', x: 0, y: 0, z: 0, who: 1, weapon: 0 }, { id: 4, t: 3, kind: 'sound', x: 0, y: 0, z: 0, name: 'Glass.Break' }] }, { trace });
  const heard = stage.take(take);
  assert.equal(takeTimeline(heard.takeEvents.rows, RATE).effects.filter(({ kind }) => kind === 'smoke').length, 1);
  assert.equal(cueShotTimes({ t: 2, count: 3, weapon: 0 }).length, 3);
  const pose = at(2.01);
  assert.equal(pose.staged.flashes.length, 1);
  assert.ok(pose.tracers.some(({ shooter }) => shooter === 102));
  assert.ok(at(0.51).tracers.some(({ shooter }) => shooter === 1));
  const cues = takeSoundCues(heard, { world: { weapon: slot => WEAPONS[slot] } });
  assert.ok(cues.some(({ name }) => name === 'Glass.Break'));
  assert.ok(cues.some(({ name }) => name === 'BaseSmokeEffect.Sound'));
});

test('actors and cues are saved with the take; a film without them has none', () => {
  const take = takeWith();
  const film = { ...createFilm(), actorTakes: [{ id: 1, name: 'Run', packed: packPerformance(performanceOf(take)) }, { id: 2, name: 'Unused', packed: packPerformance(performanceOf(take)) }],
    actors: [{ id: 3, name: 'A', team: 't', blocks: [{ t: 0, in: 0, len: 2, take: 1 }] }], cues: [{ id: 1, t: 1, kind: 'he', x: 0, y: 0, z: 0 }] };
  const back = filmFromEdit(JSON.parse(JSON.stringify(editFromFilm(film))));
  assert.equal(back.actors[0].name, 'A');
  assert.deepEqual(back.actorTakes.map(({ id }) => id), [1]);
  assert.equal(back.cues[0].kind, 'he');
  assert.ok(filmHasEdit(back));
  assert.equal(filmHasEdit(createFilm()), false);
  assert.equal(editFromFilm(createFilm()).actors, undefined);
});

test('cues move, copy and go with the selection, on the film\'s clock', () => {
  const clock = createFilmClock(undefined, 4), keys = cueLaneKeys(() => clock);
  const film = { cues: normalizeCues([{ id: 1, t: 1, kind: 'he', x: 0, y: 0, z: 0 }, { id: 2, t: 2, kind: 'smoke', x: 0, y: 0, z: 0 }]) };
  assert.deepEqual(keys.times(film), [1, 2]);
  const { change } = keys.move(film, [1], 0.5);
  near(change.cues[0].t, 1.5);
  const pasted = keys.paste(film, keys.copy(film, [2]), 1).change.cues;
  assert.equal(pasted.length, 3); assert.equal(pasted[2].id, 3);
  assert.equal(keys.drop(film, [1, 2]).cues, undefined);
});

test('first person goes where the player was put', () => {
  const take = takeWith();
  const { at } = stageOf(take, { actors: [{ id: 1, name: 'Moved', of: 'player', move: { x: 10, y: 1, z: 0, turn: 0 } }] });
  const pose = at(2);
  near(pose.x, 10);
  near(pose.z, -6);
  near(pose.eyeY, 2.62);
  assert.equal(pose.hidePlayer, true);
  const other = stageOf(take, { actors: [{ id: 1, name: 'Other', of: 'player', blocks: [{ t: 0, in: 0, len: 4, own: 0 }] }] }).at(3.5);
  near(other.x, 6);
  assert.equal(other.health, 0);
  const looks = stageOf(take, { actors: [{ id: 1, name: 'Dressed', of: 'player', team: 'ct' }] }).at(2);
  near(looks.x, 0);
});
