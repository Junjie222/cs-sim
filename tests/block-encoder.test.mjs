import assert from 'node:assert/strict';
import test from 'node:test';
import { blockLevelData, blockLevels, blockTextureSize } from '../src/block-encoder.mjs';

test('block textures take the nearest power of two size and keep every mip level valid', () => {
  assert.equal(blockTextureSize(1203), 1024);
  assert.equal(blockTextureSize(1500), 2048);
  assert.equal(blockTextureSize(2048), 2048);
  assert.equal(blockTextureSize(3), 4);
  assert.deepEqual(blockLevels(16, 8), [[16, 8], [8, 4], [4, 2], [2, 1], [1, 1]]);
  assert.equal(blockLevels(2048, 1024).length, 12);
  // 12 -> 6 is not a valid level, so the chain stops; sizes off the block grid have no levels.
  assert.deepEqual(blockLevels(12, 12), [[12, 12]]);
  assert.deepEqual(blockLevels(6, 4), []);
});

test('read back blocks split into levels, and solid alpha keeps only the BC1 colour halves', () => {
  const levels = [[8, 8], [4, 4], [2, 2], [1, 1]];
  // Rows: two block rows for level 0, then one each; the target is two blocks wide.
  const words = new Uint32Array(2 * 5 * 4);
  for (let block = 0; block < 10; block++) words.set([0xffff | (block << 16), block, 0x1000 + block, 0x2000 + block], block * 4);
  const opaque = blockLevelData(words, levels, 2);
  assert.equal(opaque.alpha, false);
  assert.deepEqual(opaque.levels.map(l => [l.width, l.height, l.data.length]), [[8, 8, 32], [4, 4, 8], [2, 2, 8], [1, 1, 8]]);
  assert.deepEqual([...new Uint32Array(opaque.levels[0].data.buffer)], [0x1000, 0x2000, 0x1001, 0x2001, 0x1002, 0x2002, 0x1003, 0x2003]);
  // Level 1 starts on the third row (block 4); the second block of that row is past the level's width.
  assert.deepEqual([...new Uint32Array(opaque.levels[1].data.buffer)], [0x1004, 0x2004]);
  words[4 * 3] = 0x00ff; // one block with an alpha value below 255
  const alpha = blockLevelData(words, levels, 2);
  assert.equal(alpha.alpha, true);
  assert.equal(alpha.levels[0].data.length, 64);
  assert.deepEqual([...new Uint32Array(alpha.levels[2].data.buffer)], [0xffff | (6 << 16), 6, 0x1006, 0x2006]);
});
