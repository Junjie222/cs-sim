// Several films of one take: each keeps everything the editor changes, and switching loses nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { addVersion, dropVersion, renameVersion, switchVersion, versionIndex, versionsOf, VERSION_LIMIT } from '../src/film-versions.mjs';
import { createFilm, createFilmCamera, editFromFilm, filmFromEdit, filmHasEdit } from '../src/film-model.mjs';

const key = (t, x) => ({ t, x, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 });
const names = film => versionsOf(film).map(row => row.name + (row.edit ? '' : '*'));
const made = () => ({ ...createFilm(), camera: { ...createFilmCamera(), keys: [key(0, 1), key(2, 5)] }, time: { speed: [{ t: 1, v: 0.5 }] }, markers: [{ t: 1, name: 'Kill' }] });

test('a new version is a copy, and going back finds the first exactly as it was', () => {
  const first = made();
  assert.deepEqual(names(first), ['Version 1*']);
  const second = { ...first, ...addVersion(first) };
  assert.deepEqual(names(second), ['Version 1', 'Version 2*']);
  assert.equal(second.camera, first.camera);
  const changed = { ...second, camera: { ...second.camera, keys: [key(0, 50)] }, time: undefined };
  const back = { ...changed, ...switchVersion(changed, 0) };
  assert.deepEqual(names(back), ['Version 1*', 'Version 2']);
  assert.deepEqual({ ...editFromFilm(back), versions: undefined }, { ...editFromFilm(first), versions: undefined });
  const again = { ...back, ...switchVersion(back, 1) };
  assert.equal(again.camera.keys[0].x, 50);
  assert.equal(again.time, undefined);
  assert.equal(switchVersion(again, 1), null, 'it is on already');
});
test('versions are saved with the take; an old take and a broken list have none', () => {
  const film = { ...made(), ...addVersion(made(), 'Short') };
  const back = filmFromEdit(JSON.parse(JSON.stringify(editFromFilm(film))));
  assert.deepEqual(names(back), ['Version 1', 'Short*']);
  assert.deepEqual(back.versions, film.versions);
  assert.equal(filmHasEdit({ ...createFilm(), ...addVersion(createFilm()) }), true);
  for (const versions of [undefined, [], 'x', [{ name: 'only' }], [{ edit: {} }, { edit: {} }]]) assert.equal(filmFromEdit({ cameraKeys: [], versions }).versions, undefined);
});
test('renaming and removing: the one on screen gives way to the one before it, and the last one is just the film', () => {
  let film = made();
  film = { ...film, ...addVersion(film) };
  film = { ...film, camera: { ...film.camera, keys: [key(0, 50)] } };
  film = { ...film, ...renameVersion(film, 1, '  For   shorts ') };
  assert.deepEqual(names(film), ['Version 1', 'For shorts*']);
  assert.equal(renameVersion(film, 1, ' '), null);
  assert.equal(dropVersion(film, 0).versions, undefined, 'the other one goes, the film stays');
  const left = { ...film, ...dropVersion(film, 1) };
  assert.equal(left.versions, undefined);
  assert.equal(left.camera.keys[0].x, 1);
  assert.equal(dropVersion(left, 0), null);
});
test('there is an end to it', () => {
  let film = made();
  for (let i = 1; i < VERSION_LIMIT; i++) film = { ...film, ...addVersion(film) };
  assert.equal(addVersion(film), null);
  assert.equal(versionIndex(film), VERSION_LIMIT - 1);
  assert.equal(new Set(versionsOf(film).map(row => row.name)).size, VERSION_LIMIT);
});
