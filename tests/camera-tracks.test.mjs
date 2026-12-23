// Lens and roll on tracks of their own, over a camera's path.
import assert from 'node:assert/strict';
import test from 'node:test';
import { changeTrackKeys, dropTrackKeys, normalizeCameraTracks, putTrackKey, retimeTracks, reverseTracks, trackLaneKeys, trackValue } from '../src/camera-tracks.mjs';
import { liftedValue, trackRange } from '../src/camera-track-lanes.mjs';
import { pathCameraAt } from '../src/camera-rig.mjs';
import { createFilm, createFilmCamera, editFromFilm, filmFromEdit } from '../src/film-model.mjs';
import { retimeFilm } from '../src/film-retime.mjs';
import { addFreeze } from '../src/film-time.mjs';
import { fovOfLens } from '../src/lens.mjs';
import { freePath, normalizeSavedMoves } from '../src/path-tools.mjs';

const near = (a, b, within = 1e-3) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);
const key = (t, more) => ({ t, x: t, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90, ...more });
const camera = more => ({ ...createFilmCamera(), keys: [key(0), key(4)], ...more });

test('a track takes over lens and roll, and leaves where the camera is alone', () => {
  const plain = camera(), own = camera({ tracks: normalizeCameraTracks({ lens: [{ t: 1, v: 90 }, { t: 2, v: 30 }], roll: [{ t: 0, v: 0 }, { t: 4, v: 20 }] }) });
  for (const t of [0, 0.7, 1.5, 3, 4]) {
    const a = pathCameraAt(plain, t), b = pathCameraAt(own, t);
    for (const name of ['x', 'y', 'z', 'yaw', 'pitch']) near(a[name], b[name], 1e-12);
  }
  near(pathCameraAt(own, 0.5).fov, 90);
  near(pathCameraAt(own, 3).fov, 30);
  // Half way, things are as many times larger than at the start as they still have to grow.
  const tan = fov => Math.tan(fov * Math.PI / 360);
  near(tan(pathCameraAt(own, 1.5).fov) ** 2, tan(90) * tan(30));
  near(pathCameraAt(own, 4).roll, 20 * Math.PI / 180);
});
test('a smooth track never swings past its keys; straight and held ones are what they say', () => {
  const keys = normalizeCameraTracks({ roll: [{ t: 0, v: 0 }, { t: 1, v: 10 }, { t: 2, v: 10 }, { t: 3, v: 40 }, { t: 3.2, v: 0 }] }).roll;
  let before = 0;
  for (let i = 0; i <= 300; i++) { const v = trackValue('roll', keys, i / 100); assert.ok(v >= before - 1e-9 && v <= 40 + 1e-9, `${i}: ${v}`); before = v; }
  assert.equal(trackValue('roll', [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 10 }], 0.25), 2.5);
  assert.equal(trackValue('roll', [{ t: 0, v: 3, ease: 'hold' }, { t: 1, v: 10 }], 0.99), 3);
});
test('a new track keeps the zoom the path had; a path without one starts with a single key', () => {
  assert.deepEqual(putTrackKey(camera(), 'lens', 2, 50), { lens: [{ t: 2, v: 50 }] });
  const zoomed = camera({ keys: [key(0), key(2, { fov: 60, ease: 'hold' }), key(4, { fov: 40 })] });
  const tracks = putTrackKey(zoomed, 'lens', 1, 20);
  assert.deepEqual(tracks.lens, [{ t: 0, v: 90 }, { t: 1, v: 20 }, { t: 2, v: 60, ease: 'hold' }, { t: 4, v: 40 }]);
  assert.deepEqual(putTrackKey({ ...zoomed, tracks }, 'lens', 1.005, 25).lens[1], { t: 1, v: 25 }, 'close to a key it is that key');
  const round = camera({ keys: [key(0, { roll: 3 }), key(2, { roll: -3 })] });
  assert.ok(putTrackKey(round, 'roll', 4, 0).roll[1].v > 180, 'the roll goes on round instead of back');
  assert.equal(dropTrackKeys({ tracks: { lens: [{ t: 2, v: 50 }] } }, 'lens', [2]), undefined, 'without keys there is no track');
  assert.equal(changeTrackKeys({ tracks }, 'lens', [1], () => ({ ease: 'linear' })).lens[1].ease, 'linear');
});
test('tracks are saved with the take, for every camera, and follow the film\'s time', () => {
  const film = { ...createFilm(), camera: camera({ tracks: { lens: [{ t: 1, v: 50 }, { t: 3, v: 20 }] } }), others: [camera({ id: 2, tracks: { roll: [{ t: 2, v: 5 }] } })] };
  const back = filmFromEdit(JSON.parse(JSON.stringify(editFromFilm(film))));
  assert.deepEqual(back.camera.tracks, film.camera.tracks);
  assert.deepEqual(back.others[0].tracks, film.others[0].tracks);
  assert.equal(filmFromEdit({ cameraKeys: [key(0)] }).camera.tracks, undefined, 'older takes have none');
  const { film: bent } = retimeFilm(film, addFreeze(undefined, 2, 1), 10);
  assert.deepEqual(bent.camera.tracks.lens.map(row => row.t), [1, 4]);
});
test('a path that is stretched, turned round or kept as a move takes them along', () => {
  const tracks = { lens: [{ t: 1, v: 50, ease: 'hold' }, { t: 3, v: 20 }] };
  assert.deepEqual(retimeTracks(tracks, t => t * 2).lens.map(row => row.t), [2, 6]);
  assert.deepEqual(reverseTracks(tracks, 0, 4).lens, [{ t: 1, v: 20, ease: 'hold' }, { t: 3, v: 50 }]);
  const move = freePath(camera({ keys: [key(1), key(4)], tracks }), () => ({ x: 0, y: 0, z: 0, yaw: 0 }));
  assert.deepEqual(normalizeSavedMoves([{ ...move, name: 'Zoom' }])[0].tracks.lens.map(row => row.t), [0, 2]);
});
test('the lanes hold their keys as every other lane does, and a lift goes by whole millimetres', () => {
  const lane = trackLaneKeys('lens');
  const film = { ...createFilm(), camera: camera({ tracks: { lens: [{ t: 1, v: 50 }, { t: 3, v: 20 }], roll: [{ t: 0, v: 4 }] } }) };
  const moved = lane.move(film, [1], 0.5);
  assert.deepEqual(moved.change.camera.tracks.lens.map(row => row.t), [1.5, 3]);
  const pasted = lane.paste(film, lane.copy(film, [1, 3]), 4);
  assert.deepEqual(pasted.change.camera.tracks.lens.map(row => row.t), [1, 3, 5, 7]);
  assert.deepEqual(lane.drop(film, [1, 3]).camera.tracks, { roll: [{ t: 0, v: 4 }] });
  const range = trackRange('lens', film.camera.tracks.lens);
  const mm = v => 13.5 / Math.tan(v * Math.PI / 360);
  const lifted = liftedValue('lens', fovOfLens(35), 5, 30, range);
  near(mm(lifted), Math.round(mm(lifted)), 1e-6);
  assert.ok(mm(lifted) > 35);
});
