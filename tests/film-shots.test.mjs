import assert from 'node:assert/strict';
import test from 'node:test';
import { addCamera, cameraById, cameraName, camerasOf, changeCamera, dropCamera, freeCameraName, normalizeCameras, selectCamera } from '../src/film-cameras.mjs';
import { cameraPoseAt, changeShot, cutTo, dropShot, mixPoses, normalizeShots, placeShot, shotAt, shotLaneKeys, shotViewAt } from '../src/film-shots.mjs';
import { createFilm, createFilmCamera, editFromFilm, filmFromEdit, filmHasEdit } from '../src/film-model.mjs';
import { retimeFilm } from '../src/film-retime.mjs';
import { addFreeze } from '../src/film-time.mjs';

const key = (t, x) => ({ t, x, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 });
const camera = (name, ...keys) => ({ ...createFilmCamera(), name, keys });
const near = (a, b, within = 1e-6) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);
function film() {
  const first = { ...createFilm(), camera: { ...createFilmCamera(), keys: [key(0, 0), key(4, 4)] } };
  return { ...first, ...addCamera(first, camera('Orbit', key(0, 100), key(4, 104))) };
}

test('a film has one camera until another is added, and choosing one changes nothing else', () => {
  const one = createFilm();
  assert.deepEqual(camerasOf(one).map(cameraName), ['Camera 1']);
  assert.equal(filmHasEdit(one), false);
  const two = film();
  assert.deepEqual(camerasOf(two).map(cameraName), ['Camera 1', 'Orbit']);
  assert.equal(two.camera.name, 'Orbit');
  const back = selectCamera(two, 1);
  assert.equal(back.camera.keys[1].x, 4);
  assert.deepEqual(camerasOf(back), camerasOf(two));
  assert.equal(selectCamera(two, 9), two);
  assert.equal(freeCameraName(two, 'Orbit'), 'Orbit 2');
});

test('an untouched first camera is replaced by a ready-made one', () => {
  const next = { ...createFilm(), ...addCamera(createFilm(), camera('Push in', key(0, 1)), { replaceEmpty: true }) };
  assert.equal(camerasOf(next).length, 1);
  assert.equal(next.camera.name, 'Push in');
});

test('removing a camera takes its shots along, and the last one stays', () => {
  const two = { ...film(), shots: normalizeShots([{ t: 0, camera: 1 }, { t: 1, camera: 2 }, { t: 2, camera: 'pov' }]) };
  const change = dropCamera(two, 2);
  assert.equal(change.others, undefined);
  assert.deepEqual(change.shots, [{ t: 0, camera: 1 }, { t: 2, camera: 'pov' }]);
  assert.equal(dropCamera({ ...two, ...change }, 1), null);
  assert.equal(cameraById({ ...two, ...changeCamera(two, 1, { name: 'Wide' }) }, 1).name, 'Wide');
});

test('shots are cut in, replaced, given a glide and taken out', () => {
  let shots = cutTo(undefined, 2, 2, 'pov');
  assert.deepEqual(shots, [{ t: 0, camera: 'pov' }, { t: 2, camera: 2 }]);
  shots = placeShot(shots, 3, 4, 1);
  assert.deepEqual(shots.map(shot => [shot.t, shot.camera]), [[0, 'pov'], [2, 2], [3, 1], [4, 2]]);
  assert.equal(shotAt(shots, 3.5).camera, 1);
  shots = changeShot(shots, 3, { blend: 0.5 });
  assert.equal(shotAt(shots, 3).blend, 0.5);
  assert.deepEqual(dropShot(shots, 3).map(shot => shot.t), [0, 2], 'a cut from a camera to itself is none');
  assert.equal(dropShot(shots, 9), shots);
  assert.equal(dropShot([{ t: 0, camera: 'pov' }, { t: 2, camera: 1 }], 2), undefined, 'without its last cut the film is the camera you look through');
  assert.equal(normalizeShots([{ t: 0, camera: 7 }], id => id < 3), undefined);
  assert.equal(normalizeShots('no'), undefined);
  assert.deepEqual(placeShot(undefined, 0, 5, 2, { duration: 5 }), [{ t: 0, camera: 2 }]);
});

test('the shots lane moves, drops and pastes cuts but never the start of the film', () => {
  const adapter = shotLaneKeys();
  const base = { ...film(), shots: normalizeShots([{ t: 0, camera: 1 }, { t: 1, camera: 2 }, { t: 2, camera: 'pov' }]) };
  assert.deepEqual(adapter.times(base), [1, 2]);
  assert.deepEqual(adapter.move(base, [1], 0.5).change.shots.map(shot => shot.t), [0, 1.5, 2]);
  assert.deepEqual(adapter.drop(base, [0, 2]).shots.map(shot => shot.t), [0, 1]);
  assert.deepEqual(adapter.paste(base, adapter.copy(base, [1]), 2).change.shots.at(-1), { t: 3, camera: 2 });
  assert.deepEqual(adapter.times(createFilm()), []);
});

test('the film shows the camera of its shot, and a glide ends where the next one is', () => {
  const shots = normalizeShots([{ t: 0, camera: 'pov' }, { t: 1, camera: 1 }, { t: 2, camera: 2, blend: 1 }, { t: 3.5, camera: 'wide' }]);
  const cameras = id => cameraById(film(), id);
  const at = t => shotViewAt(shots, t, { cameras });
  assert.deepEqual([at(0.5).mode, at(0.5).override], ['pov', undefined]);
  const own = (id, t) => cameraPoseAt(cameras(id), t).x;
  near(at(1).override.x, own(1, 1));
  near(at(2).override.x, own(1, 2), 1e-6);
  near(at(3).override.x, own(2, 3), 1e-6);
  assert.ok(at(2.5).override.x > 40 && at(2.5).override.x < 70);
  assert.equal(at(3.6).mode, 'wide');
  assert.equal(new Set([0.5, 1, 2, 3.5].map(t => at(t).cut)).size, 4);
  const u = mixPoses({ x: 0, y: 0, z: 0, yaw: 3.1, pitch: 0, roll: 0, fov: 40 }, { x: 2, y: 0, z: 0, yaw: -3.1, pitch: 0, roll: 0, fov: 100 }, 0.5);
  near(Math.abs(u.yaw), Math.PI, 1e-6);
  assert.ok(u.fov > 60 && u.fov < 70);
});

test('a shot of a camera without keys shows first person', () => {
  const cameras = () => createFilmCamera();
  assert.equal(shotViewAt([{ t: 0, camera: 1 }], 1, { cameras }).mode, 'pov');
});

test('cameras and shots survive a save, and a film without them saves as it always did', () => {
  const plain = { ...createFilm(), camera: { ...createFilmCamera(), keys: [key(0, 0), key(4, 4)] } };
  const flat = JSON.parse(JSON.stringify(editFromFilm(plain)));
  for (const name of ['cameras', 'shots', 'cameraInfo']) assert.equal(Object.hasOwn(flat, name) && flat[name] !== undefined, false, name);
  const two = { ...film(), shots: normalizeShots([{ t: 0, camera: 1 }, { t: 1, camera: 2, blend: 0.3 }]) };
  const back = filmFromEdit(JSON.parse(JSON.stringify(editFromFilm(two))));
  assert.deepEqual(camerasOf(back).map(cameraName), ['Camera 1', 'Orbit']);
  assert.deepEqual(back.shots, two.shots);
  assert.equal(back.camera.keys[0].x, 100);
  assert.equal(normalizeCameras([{ id: 2, keys: [] }, { id: 2, keys: [] }, null], 1).length, 1);
});

test('shots and the other cameras move along when the film’s time changes', () => {
  const two = { ...film(), shots: normalizeShots([{ t: 0, camera: 1 }, { t: 3, camera: 2 }]) };
  const { film: next } = retimeFilm(two, addFreeze(undefined, 2, 1), 10);
  assert.equal(next.shots[1].t, 4);
  near(next.others[0].keys[1].t, 5);
});
test('a glide into the head of a bot hides it only once the camera is there', () => {
  const own = { ...createFilmCamera(), keys: [key(0, 0)] };
  const eyes = { ...createFilmCamera(), id: 2, rig: 'eyes', subject: 0, keys: [{ ...key(0, 0), y: 0, anchor: undefined }] };
  const context = { cameras: id => id === 2 ? eyes : own, subjectAt: () => ({ x: 10, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, eye: 1.6, eyes: { x: 10, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0 } }) };
  const shots = [{ t: 0, camera: 1 }, { t: 2, camera: 2, blend: 1 }];
  const seen = t => shotViewAt(shots, t, context).override;
  assert.equal(seen(3.1).inside, 0);
  assert.equal(seen(2.5).inside, undefined);
  assert.equal(seen(2.999).inside, 0);
});
test('the playhead on a cut shows the shot that starts there, though the cut was rounded past it', () => {
  const at = 14.4453125;
  assert.equal(shotAt(placeShot(undefined, at, at + 3, 2), at).camera, 2);
  assert.equal(shotAt(cutTo(undefined, at, 2), at).camera, 2);
  assert.equal(shotAt(cutTo(undefined, at, 2), at - 1 / 1000).camera, 'pov');
});
