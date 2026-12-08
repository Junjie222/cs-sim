import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeMusic, GAME_VOLUMES, mixClipAudio, peakBetween, MUSIC_DECLICK_SECONDS, MUSIC_VOLUMES, musicPreviewRate, normalizeMusicOffset,
  normalizeVolume, softLimit,
} from '../src/clip-music.mjs';

const constant = (length, value) => new Float32Array(length).fill(value);

test('music settings fall back to safe values', () => {
  assert.equal(normalizeMusicOffset('12.345'), 12.35);
  assert.equal(normalizeMusicOffset(-3), 0);
  assert.equal(normalizeMusicOffset('x'), 0);
  assert.equal(normalizeMusicOffset(1e9), 3600);
  assert.equal(normalizeVolume('0.75', MUSIC_VOLUMES), 0.75);
  assert.equal(normalizeVolume(0.3, MUSIC_VOLUMES), 1);
  assert.equal(normalizeVolume(undefined, GAME_VOLUMES, 0.5), 0.5);
  assert.equal(describeMusic('drop.mp3', 191.6), 'drop.mp3 · 3:12');
  assert.equal(describeMusic('short.wav', 4), 'short.wav · 0:04');
});

test('the preview plays the song at the clip pace', () => {
  assert.equal(musicPreviewRate(1, 1), 1);
  // Rendering at 0.5x slow motion while previewing at 1x shows the clip twice as fast.
  assert.equal(musicPreviewRate(1, 0.5), 2);
  assert.equal(musicPreviewRate(0.25, 0.25), 1);
  assert.equal(musicPreviewRate(1, 0.1), null);
  assert.equal(musicPreviewRate(0.1, 1), null);
});

test('the timeline waveform takes the loudest sample of each stretch', () => {
  const quiet = constant(1000, 0.1);
  const loud = constant(1000, 0.1);
  loud[600] = -0.8;
  assert.ok(Math.abs(peakBetween([quiet, loud], 1000, 0.5, 0.7, 1) - 0.8) < 1e-6);
  assert.ok(Math.abs(peakBetween([quiet, loud], 1000, 0, 0.5, 1) - 0.1) < 1e-6);
  // Past the end of the song, or without one, the column is silent.
  assert.equal(peakBetween([quiet], 1000, 2, 3), 0);
  assert.equal(peakBetween(null, 1000, 0, 1), 0);
  assert.ok(peakBetween([constant(10, 3)], 1000, 0, 1) <= 1);
});

test('soft limiting leaves quiet samples alone and never passes full scale', () => {
  assert.equal(softLimit(0.5), 0.5);
  assert.equal(softLimit(-0.9), -0.9);
  assert.ok(softLimit(1.2) > 0.9 && softLimit(1.2) < 1);
  assert.ok(softLimit(-40) >= -1);
  assert.ok(softLimit(0.95) < softLimit(1.05));
});

test('music mixes under game sound from its start offset', () => {
  const sampleRate = 1000;
  const length = 2000;
  // A song that counts up so every sample shows where it came from.
  const song = Float32Array.from({ length: 5000 }, (_, index) => index / 10000);
  const game = [constant(length, 0.1), constant(length, 0.2)];
  const mixed = mixClipAudio({ length, sampleRate, game, music: [song], offset: 1, musicVolume: 0.5, gameVolume: 0.5 });
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].length, length);
  // Mono music plays on both sides; one second into the song at half volume, plus half the game sound.
  const ramp = Math.round(MUSIC_DECLICK_SECONDS * sampleRate);
  for (const index of [ramp, 700, 1500]) {
    assert.ok(Math.abs(mixed[0][index] - (0.05 + song[1000 + index] * 0.5)) < 1e-6, `left ${index}`);
    assert.ok(Math.abs(mixed[1][index] - (0.1 + song[1000 + index] * 0.5)) < 1e-6, `right ${index}`);
  }
  // Joined mid-song, the first samples ramp in; the song carries on past the clip, so it ramps out.
  assert.ok(Math.abs(mixed[0][0] - 0.05) < 1e-6);
  assert.ok(Math.abs(mixed[0][length - 1] - 0.05) < 1e-6);
});

test('a short song ends in silence and a song from its start does not ramp', () => {
  const sampleRate = 1000;
  const song = [constant(500, 0.4), constant(500, 0.4)];
  const mixed = mixClipAudio({ length: 1000, sampleRate, music: song });
  assert.ok(Math.abs(mixed[0][0] - 0.4) < 1e-6);
  assert.ok(Math.abs(mixed[1][499] - 0.4) < 1e-6);
  assert.equal(mixed[0][500], 0);
  assert.equal(mixed[1][999], 0);
});

test('nothing to hear gives no sound track', () => {
  const song = [constant(100, 0.4)];
  assert.equal(mixClipAudio({ length: 100, sampleRate: 100 }), null);
  assert.equal(mixClipAudio({ length: 100, sampleRate: 100, music: song, offset: 2 }), null);
  assert.equal(mixClipAudio({ length: 100, sampleRate: 100, music: song, musicVolume: 0 }), null);
  // Game sound alone still comes through, at its volume.
  const gameOnly = mixClipAudio({ length: 4, sampleRate: 100, game: [constant(10, 0.8)], gameVolume: 0.25 });
  assert.ok(gameOnly[1].every(sample => Math.abs(sample - 0.2) < 1e-6));
  // Loud overlaps bend under full scale instead of clipping.
  const loud = mixClipAudio({ length: 10, sampleRate: 100, game: [constant(10, 0.9)], music: [constant(10, 0.9)] });
  assert.ok(loud[0].every(sample => sample < 1 && sample > 0.9));
});
