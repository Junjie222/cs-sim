import assert from 'node:assert/strict';
import test from 'node:test';
import { ClampToEdgeWrapping, Group, Mesh, MeshStandardMaterial, SRGBColorSpace, Texture } from 'three';
import { createTexturePool, isPooledTexture } from '../src/asset-textures.mjs';
import { disposeLocalWeapon } from '../src/local-weapon.mjs';

function image(width = 1024, height = 1024) {
  const bitmap = { width, height, closes: 0, close() { bitmap.closes++; bitmap.width = bitmap.height = 0; } };
  return bitmap;
}
function texture(contentKey, bitmap = image(), changes = {}) {
  const made = Object.assign(new Texture(bitmap), changes);
  made.userData = contentKey ? { contentKey } : {};
  made.needsUpdate = true;
  return made;
}
const model = maps => new Group().add(new Mesh(undefined, new MeshStandardMaterial(maps)));
const material = root => root.children[0].material;
const MB = 4 * 1024 * 1024 * 4 / 3;

test('models that embed the same image share one texture, closed and disposed with the last of them', () => {
  const pool = createTexturePool();
  const arms = [texture('arm'), texture('arm')];
  const bitmaps = arms.map(arm => arm.image);
  const disposed = [];
  for (const arm of arms) arm.addEventListener('dispose', () => disposed.push(arm));
  const ak = model({ map: arms[0] }), awp = model({ map: arms[1] });
  const first = pool.adopt([ak]), second = pool.adopt([awp]);
  assert.equal(material(awp).map, arms[0]);
  assert.deepEqual(bitmaps.map(bitmap => bitmap.closes), [0, 1], 'the second decoded copy is closed at once');
  assert.equal(pool.bytes, Math.round(MB));
  first.release();
  first.release();
  assert.ok(!disposed.includes(arms[0]), 'the other weapon still draws it, however often the first is released');
  second.release();
  assert.ok(disposed.includes(arms[0]));
  assert.equal(bitmaps[0].closes, 1);
  assert.equal(pool.bytes, 0);
});

test('only images that show the same and are sampled the same are shared', () => {
  const pool = createTexturePool();
  const base = model({ map: texture('sheet') });
  const resized = model({ map: texture('sheet', image(512, 512)) });
  const repacked = model({ roughnessMap: texture('sheet') });
  material(repacked).roughnessMap.userData.variant = 'cs2-rough';
  const unknown = [model({ map: texture() }), model({ map: texture() })];
  const srgb = model({ map: texture('sheet', image(), { colorSpace: SRGBColorSpace, wrapS: ClampToEdgeWrapping }) });
  for (const root of [base, resized, repacked, ...unknown, srgb]) pool.adopt([root]);
  const textures = [base, resized, repacked, ...unknown].map(root => material(root).map ?? material(root).roughnessMap);
  assert.equal(new Set(textures).size, 5);
  assert.equal(new Set(textures.map(entry => entry.source)).size, 5);
  // Another colour space needs its own texture, but not its own decoded copy.
  assert.notEqual(material(srgb).map, material(base).map);
  assert.equal(material(srgb).map.source, material(base).map.source);
});

test('a decoded copy closes once every texture showing it is uploaded, and later models still share the GPU copy', async () => {
  const pool = createTexturePool();
  const uploaded = new Set();
  const isUploaded = entry => uploaded.has(entry);
  const ak = model({ map: texture('arm'), normalMap: texture('arm-normal') });
  const { map, normalMap } = material(ak);
  const [mapImage, normalImage] = [map.image, normalMap.image];
  pool.adopt([ak]);
  uploaded.add(map);
  assert.equal(pool.sourcesReleased, false);
  assert.equal(await pool.closeUploaded(isUploaded), 1);
  assert.deepEqual([mapImage.closes, normalImage.closes], [1, 0]);
  assert.equal(pool.sourcesReleased, true, 'a lost graphics context now needs a reload');
  assert.equal(await pool.closeUploaded(isUploaded), 0);

  const awp = model({ map: texture('arm') });
  const fresh = material(awp).map.image;
  pool.adopt([awp]);
  assert.equal(material(awp).map, map);
  assert.equal(fresh.closes, 1);
  // Sampled another way the uploaded copy does not serve it, and there are no pixels left to upload: it keeps its own.
  const other = model({ map: texture('arm', image(), { colorSpace: SRGBColorSpace }) });
  const kept = material(other).map;
  pool.adopt([other]);
  assert.equal(material(other).map, kept);
  assert.equal(kept.image.closes, 0);
  assert.notEqual(kept.source, map.source);
});

test('images no material samples close at once; reflection maps are left to their owner', () => {
  const pool = createTexturePool();
  const reflection = texture('panorama');
  const root = model({ map: texture('sheet'), envMap: reflection });
  const unused = image(), used = material(root).map.image;
  pool.adopt([root, null], [unused, used]);
  assert.deepEqual([unused.closes, used.closes, reflection.image.closes], [1, 0, 0]);
  assert.equal(isPooledTexture(reflection), false);
  assert.equal(isPooledTexture(material(root).map), true);
});

test('disposing one weapon leaves the textures it shares to the others', () => {
  const pool = createTexturePool();
  const own = texture('body'), shared = texture('arm');
  const ak = model({ map: shared }), awp = model({ map: texture('arm'), normalMap: own });
  const first = { scene: ak, textures: pool.adopt([ak]) }, second = { scene: awp, textures: pool.adopt([awp]) };
  const disposed = [];
  for (const entry of [own, shared]) entry.addEventListener('dispose', () => disposed.push(entry));
  disposeLocalWeapon(second);
  assert.deepEqual(disposed, [own]);
  disposeLocalWeapon(first);
  assert.deepEqual(disposed, [own, shared]);
});
