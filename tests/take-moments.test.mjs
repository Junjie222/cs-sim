import assert from 'node:assert/strict';
import test from 'node:test';
import { clipTime } from '../src/moments-panel.mjs';
import { createFilmClock } from '../src/film-time.mjs';
import { clipSpan, FLICK_SPEED, flickSpeed, killTags, takeMoments } from '../src/take-moments.mjs';

// Bots die on the given ticks; the player turns 90 degrees in 0.1 s before `flickAt`.
function take(deaths, { seconds = 20, flickAt, grounded = true } = {}) {
  const tickRate = 128;
  const frames = Array.from({ length: seconds * tickRate + 1 }, (_, i) => ({
    x: 0, y: 0, z: 0, pitch: 0, yaw: flickAt === undefined ? 0 : Math.PI / 2 * Math.min(1, Math.max(0, (i - flickAt + 13) / 13)), weapon: 0, grounded,
    bots: deaths.map((tick, bot) => [10 + bot * 40, 0, 0, 0, 0, i >= tick ? 0 : 100]), botDeathZones: deaths.map(tick => i >= tick ? 'head' : null),
  }));
  return { tickRate, frames, events: [] };
}

test('kills close together are one run, a lone one is not', () => {
  const { kills, runs } = takeMoments(take([256, 512, 700, 2300]));
  assert.equal(kills.length, 4);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kills.length, 3);
  assert.equal(runs[0].title, 'Triple kill, all headshots');
});
test('a quick turn before the shot is a flick, a teleport is not', () => {
  const fast = take([1000], { flickAt: 1000 });
  assert.ok(flickSpeed(fast, 1000) > FLICK_SPEED);
  assert.equal(flickSpeed(take([1000]), 1000), 0);
  for (let i = 980; i <= 1000; i++) fast.frames[i].teleport = true;
  assert.ok(flickSpeed(fast, 1000) < FLICK_SPEED);
});
test('tags say what made it good: two with one shot, no scope, distance', () => {
  const { kills } = takeMoments(take([600, 600]), { scopeOnly: () => true });
  assert.deepEqual(killTags(kills[0]).slice(0, 2), ['2 with one shot', 'no scope']);
  assert.ok(killTags(kills[1]).includes('50 m'));
});
test('a clip is the stretch around its kills, slowed on the last one, whatever the film showed before', () => {
  const kills = [{ t: 5 }, { t: 7 }];
  assert.deepEqual(clipSpan(kills, 20), [3, 8.5]);
  assert.equal(createFilmClock(clipTime(undefined, kills, 20), 20).duration, 5.5);
  const slow = createFilmClock(clipTime({ parts: [[10, 12]] }, kills, 20, { slow: true }), 20);
  assert.ok(slow.duration > 5.5);
  assert.equal(slow.takeAt(0), 3);
  assert.ok(slow.speedAt(7) < 0.3);
  const own = { speed: [{ t: 7, v: 0.5 }] };
  assert.equal(clipTime(own, kills, 20, { slow: true }).speed.length, 1, 'slow motion that is there stays as it is');
});
test('a kill made alone against several is a clutch, and the shot that emptied the magazine is said', () => {
  // Two teammates (the first rows) and five enemies: the teammates fall first, then the player takes three.
  const round = take([200, 300, 900, 1100, 1300, 5000, 5000]);
  for (const tick of [900, 1100, 1300]) round.frames[tick].shot = true;
  round.frames[1100].lastRound = true;
  const { kills } = takeMoments(round);
  assert.deepEqual(kills.map(kill => [kill.bot, kill.clutch]), [[2, 5], [3, 4], [4, 3]], 'teammates who fall are no kills');
  assert.deepEqual(killTags(kills[1]).slice(0, 2), ['1v4', 'last bullet']);
  assert.equal(takeMoments(take([200, 300, 900])).kills[0].clutch, 0, 'no team, no clutch');
});
test('an enemy a teammate shot is not the player\'s kill', () => {
  const round = take([5000, 600, 900, 5000, 5000, 5000]);
  round.frames[600].bots[0][6] = true;
  assert.deepEqual(takeMoments(round).kills.map(kill => kill.t), [900 / 128]);
});
