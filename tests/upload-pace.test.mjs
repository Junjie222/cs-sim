import assert from 'node:assert/strict';
import test from 'node:test';
import { createUploadPace } from '../src/upload-pace.mjs';

const texture = side => ({ image: { width: side, height: side } });
const compressed = side => ({ isCompressedTexture: true, image: {}, mipmaps: [{ width: side, height: side }] });

/** Uploads everything and returns how long each frame spent on it. */
function run(textures, { budget = 4, msPerMegapixel = 5 } = {}) {
  let clock = 0;
  const frames = [0];
  const pace = createUploadPace({ budget: () => budget, now: () => clock });
  for (const entry of textures) {
    if (pace.full(entry)) { frames.push(0); clock += 6; pace.nextFrame(); }
    pace.upload(entry, ({ image, mipmaps }) => {
      const ms = (image.width ?? mipmaps[0].width) ** 2 / 1024 ** 2 * msPerMegapixel;
      clock += ms;
      frames[frames.length - 1] += ms;
    });
  }
  return frames;
}

test('a large texture never joins a frame that already uploaded something', () => {
  const frames = run([texture(512), texture(1024), texture(1024), texture(512), texture(1024)]);
  assert.ok(Math.max(...frames) <= 5, JSON.stringify(frames));
});

test('small textures share a frame up to the budget', () => {
  const frames = run(Array.from({ length: 40 }, () => texture(256)));
  assert.ok(frames.length < 15 && Math.max(...frames) <= 4, JSON.stringify(frames));
});

test('a frame always takes at least one texture, however small the budget', () => {
  assert.equal(run([texture(2048), texture(2048), texture(2048)], { budget: 0 }).length, 3);
});

test('the guess follows what uploads really take', () => {
  // Twice as slow as assumed: once that has shown, two 512s that would have fitted no longer go together.
  const slow = run(Array.from({ length: 24 }, () => texture(512)), { msPerMegapixel: 12 });
  assert.ok(slow.slice(-4).every(ms => ms <= 4), JSON.stringify(slow));
  const quick = run(Array.from({ length: 24 }, () => compressed(1024)), { msPerMegapixel: 0.5 });
  assert.ok(quick.length < 8, JSON.stringify(quick));
});
