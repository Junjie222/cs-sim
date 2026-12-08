import assert from 'node:assert/strict';
import test from 'node:test';
import { blendOffsets, fadeAudio, fadeLevel, normalizeBlend } from '../src/export-effects.mjs';

test('frame blending spreads sub-frames over the open shutter from the frame time', () => {
  assert.deepEqual(blendOffsets(1, 60), [0]);
  assert.deepEqual(blendOffsets(4, 50, 1), [0, 0.005, 0.01, 0.015]);
  assert.deepEqual(blendOffsets(4, 50, 0.5), [0, 0.0025, 0.005, 0.0075]);
  const offsets = blendOffsets(32, 240);
  assert.equal(offsets.length, 32);
  assert.ok(offsets.at(-1) < 1 / 240, 'the last sub-frame stays before the next frame');
  assert.deepEqual(blendOffsets(7, 60), [0], 'unsupported sample counts render one frame');
});

test('blend settings fall back to off and a full shutter', () => {
  assert.deepEqual(normalizeBlend(8, 0.5), { samples: 8, shutter: 0.5 });
  assert.deepEqual(normalizeBlend(NaN, 3), { samples: 1, shutter: 1 });
});

test('fades darken the start and end of the clip and never overlap past black', () => {
  assert.equal(fadeLevel(0, 10), 1);
  assert.equal(fadeLevel(0, 10, 1, 0), 0);
  assert.equal(fadeLevel(0.5, 10, 1, 0), 0.5);
  assert.equal(fadeLevel(5, 10, 1, 1), 1);
  assert.equal(fadeLevel(9.75, 10, 0, 0.5), 0.5);
  assert.equal(fadeLevel(10, 10, 0, 0.5), 0);
  // A clip shorter than both fades peaks below full brightness instead of jumping.
  assert.equal(fadeLevel(0.5, 1, 1, 1), 0.5);
});

test('audio fades follow the picture', () => {
  const sampleRate = 10;
  const channels = [new Float32Array(20).fill(1), new Float32Array(20).fill(-1)];
  const audio = { length: 20, sampleRate, numberOfChannels: 2, getChannelData: channel => channels[channel] };
  fadeAudio(audio, 0.5, 1);
  assert.equal(channels[0][0], 0);
  assert.ok(Math.abs(channels[0][2] - 0.4) < 1e-6);
  assert.equal(channels[0][10], 1);
  assert.ok(Math.abs(channels[1][15] + 0.5) < 1e-6);
  assert.equal(fadeAudio(null, 1, 1), null);
});
