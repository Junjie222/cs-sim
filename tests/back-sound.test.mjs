// The take's sounds while the film runs it backwards.
import assert from 'node:assert/strict';
import test from 'node:test';
import { backCueTimes, createBackPlayer, reversedBuffer, reversePlay } from '../src/back-sound.mjs';
import { addRewind, createFilmClock } from '../src/film-time.mjs';
import { clipTimeMap, filmCueTimes } from '../src/take-audio.mjs';

const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-3, `${message ?? ''} ${a} is not ${b}`);
const rewind = createFilmClock(addRewind(undefined, 6, { back: 2, speed: 2 }), 10);

test('a rewind plays its sounds backwards and then forwards again', () => {
  const cue = { t: 5, action: 'fire' };
  const map = clipTimeMap(0, rewind.duration, 1);
  const forward = filmCueTimes([cue], rewind, 0, rewind.duration, map), back = backCueTimes([cue], rewind, 0, rewind.duration, map);
  assert.equal(forward.length, 2);
  assert.equal(back.length, 1);
  near(back[0].at, 6.5, 'half way through a second of rewind');
  assert.deepEqual(back[0].back, { from: 6, to: 7 });
  near(back[0].speed, 2, 'the pace it runs back at');
  const play = reversePlay(back[0], { seconds: 0.6, rate: 2 });
  near(play.begin, 6.2);
  near(play.stop, 6.5, 'it ends where the shot was fired');
  assert.equal(play.skip, 0);
});
test('a sound is cut by both ends of the stretch', () => {
  const map = clipTimeMap(0, rewind.duration, 1);
  const [early, late] = backCueTimes([{ t: 3.8 }, { t: 5.9 }], rewind, 0, rewind.duration, map).sort((a, b) => a.cue.t - b.cue.t);
  const tail = reversePlay(early, { seconds: 1, rate: 2 });
  near(early.at, 7.1, 'its beginning lies behind the turn');
  near(tail.stop, 7, 'so only its tail is heard, up to the turn');
  near(tail.begin, 6.6);
  const cut = reversePlay(late, { seconds: 2, rate: 2 });
  near(cut.begin, 6, 'what had not been heard yet is left out');
  near(cut.skip, 2 - (late.at - 6) * 2);
  assert.ok(late.at > 6 && late.at < 6.4);
  assert.equal(reversePlay(early, { seconds: 0.1, rate: 2 }), null, 'a short one is over before the stretch reaches it');
});
test('a film that runs backwards has all its sounds, in slow motion too, and an untouched one has none', () => {
  const clock = createFilmClock({ reverse: true }, 10);
  const map = clipTimeMap(0, 10, 0.5);
  const rows = backCueTimes([{ t: 2 }, { t: 9 }], clock, 0, 10, map);
  near(rows[0].at, 2, 'one second in, at half speed');
  near(rows[1].at, 16);
  near(rows[0].speed, 0.5);
  assert.deepEqual(backCueTimes([{ t: 2 }], createFilmClock(undefined, 10), 0, 10, map), []);
  const [fire] = backCueTimes([{ t: 2, until: 6 }], clock, 0, 10, clipTimeMap(0, 10, 1));
  assert.equal(fire.back, undefined);
  near(fire.at, 4);
  near(fire.until, 8);
});
test('a reversed sample is made once', () => {
  const buffer = { length: 3, numberOfChannels: 1, sampleRate: 48000, getChannelData: () => Float32Array.of(1, 2, 3) };
  let made = 0;
  const create = ({ length }) => { made++; const data = new Float32Array(length); return { getChannelData: () => data }; };
  const back = reversedBuffer(buffer, create);
  assert.deepEqual([...back.getChannelData(0)], [3, 2, 1]);
  assert.equal(reversedBuffer(buffer, create), back);
  assert.equal(made, 1);
  assert.deepEqual([...buffer.getChannelData(0)], [1, 2, 3]);
});
test('live, each is given to the engine once, a jump starts afresh and leaving the stretch ends them', () => {
  const clock = createFilmClock({ reverse: true }, 20);
  const played = [];
  let stopped = 0;
  const player = createBackPlayer({ play: ({ cue }) => played.push(cue.t), stop: () => stopped++ });
  const cues = [{ t: 3 }, { t: 12 }, { t: 19 }];
  for (let f = 0; f < 5; f += 0.1) player.step(clock, cues, f, f + 0.1, 1);
  assert.deepEqual(played, [19, 12]);
  player.step(clock, cues, 9, 9.1, 1);
  assert.equal(stopped, 1);
  assert.deepEqual(played, [19, 12], 'what is behind the playhead stays silent');
  player.step(clock, cues, 9.1, 13.2, 1);
  assert.deepEqual(played, [19, 12, 3]);
  player.stop();
  player.stop();
  assert.equal(stopped, 2);
});
