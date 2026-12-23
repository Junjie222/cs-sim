import assert from 'node:assert/strict';
import test from 'node:test';
import { Texture, TextureLoader } from 'three';
import { decodeFinish, disposeFinishTextures, loadFinishLibrary, releaseFinishTextures, SPARE_FINISH_BYTES, SPARE_FINISH_TEXTURES } from '../src/finish-library.mjs';

test('finish textures nothing uses are released beyond a few recent spares, in least recently requested order', async t => {
  const loads = [];
  const loadAsync = TextureLoader.prototype.loadAsync;
  TextureLoader.prototype.loadAsync = async url => { loads.push(url); return new Texture(); };
  t.after(() => {
    TextureLoader.prototype.loadAsync = loadAsync;
    disposeFinishTextures();
  });
  const kits = Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: `Kit ${i}`, colorUrl: `textures/${i}/color.png` }));
  await loadFinishLibrary({ weaponsDir: 'https://strafe.test/finishes/', manifest: { slots: { 0: kits } }, readText: async () => null });
  const decoded = [];
  for (const kit of kits) decoded.push((await decodeFinish(0, kit.id)).colorTexture);
  const disposed = new Set();
  for (const texture of decoded) texture.addEventListener('dispose', () => disposed.add(texture));
  // Kit 0 is worn; kit 1 is asked for again, which makes it recent.
  assert.equal((await decodeFinish(0, '1')).colorTexture, decoded[1]);
  releaseFinishTextures([decoded[0]]);
  const kept = decoded.filter(texture => !disposed.has(texture));
  assert.equal(kept.length, 1 + SPARE_FINISH_TEXTURES);
  assert.ok(kept.includes(decoded[0]), 'a worn finish stays');
  assert.ok(kept.includes(decoded[1]), 'a recently requested finish stays');
  assert.deepEqual(disposed, new Set(decoded.slice(2, 5)), 'the least recently requested go first');
  // A released kit decodes again when it is picked once more.
  const again = (await decodeFinish(0, '2')).colorTexture;
  assert.notEqual(again, decoded[2]);
  assert.equal(loads.filter(url => url.endsWith('/2/color.png')).length, 2);
});

test('spare finishes also fit a byte limit, and an idle lobby keeps only the worn ones', async t => {
  const loadAsync = TextureLoader.prototype.loadAsync;
  TextureLoader.prototype.loadAsync = async () => new Texture({ width: 4096, height: 4096 });
  t.after(() => {
    TextureLoader.prototype.loadAsync = loadAsync;
    disposeFinishTextures();
  });
  const kits = Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: `Kit ${i}`, colorUrl: `textures/${i}/color.png` }));
  await loadFinishLibrary({ weaponsDir: 'https://strafe.test/finishes/', manifest: { slots: { 0: kits } }, readText: async () => null });
  const disposed = [];
  const decoded = [];
  for (const kit of kits) {
    const { colorTexture } = await decodeFinish(0, kit.id);
    colorTexture.addEventListener('dispose', () => disposed.push(kit.id));
    decoded.push(colorTexture);
  }
  const kitBytes = 4096 * 4096 * 4 * 4 / 3;
  assert.ok(kitBytes * SPARE_FINISH_TEXTURES > SPARE_FINISH_BYTES);
  releaseFinishTextures([decoded[0]]);
  assert.deepEqual(disposed, ['2', '1'], 'three fit beside the worn one; the least recently requested go');
  releaseFinishTextures([decoded[0]], 0);
  assert.deepEqual(new Set(disposed), new Set(['1', '2', '3', '4', '5']));
});
