import assert from 'node:assert/strict';
import test from 'node:test';
import { createFilm } from '../src/film-model.mjs';
import { cameraLaneKeys, effectLaneKeys } from '../src/film-lanes.mjs';
import { copyPicked, dropPicked, keepPicks, movePicked, moveRange, pasteCopied, pickAll, pickCount, pickedTimes } from '../src/film-selection.mjs';
import { applySpeedRecipe, createFilmClock } from '../src/film-time.mjs';
import { speedCurvePoints, speedHeight, timeLaneKeys } from '../src/film-time-lane.mjs';
import { setTrackKey } from '../src/look-tracks.mjs';

const TAKE = 20;
const lanes = new Map([['camera', cameraLaneKeys()], ['effects', effectLaneKeys()], ['time', timeLaneKeys(() => TAKE)]]);
const key = t => ({ t, x: t, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 90 });
function film(extra) {
  const base = createFilm();
  return { ...base, camera: { ...base.camera, keys: [2, 5].map(key) }, lookTracks: setTrackKey({}, 'exposure', 3, 1.2), ...extra };
}
const round = list => list.map(t => Math.round(t * 1000) / 1000);

test('everything picked moves together, whichever lane it is on', () => {
  const start = film();
  const picks = pickAll(lanes, start);
  assert.equal(pickCount(picks), 3);
  assert.deepEqual(round(pickedTimes(picks).sort((a, b) => a - b)), [2, 3, 5]);
  const { film: next, picks: after } = movePicked(start, picks, lanes, 1);
  assert.deepEqual(round(next.camera.keys.map(row => row.t)), [3, 6]);
  assert.deepEqual(round(next.lookTracks.exposure.map(row => row.t)), [4]);
  assert.equal(pickCount(keepPicks(after, lanes, next)), 3);
  assert.equal(start.camera.keys[0].t, 2, 'the old film is not touched');
  assert.equal(moveRange(picks, 6).min, -2);
  assert.equal(moveRange(picks, 6).max, 1);
});
test('keys are copied, pasted at the playhead and dropped over several lanes', () => {
  const start = film();
  const picks = pickAll(lanes, start);
  const copied = copyPicked(start, picks, lanes);
  const { film: pasted, picks: fresh } = pasteCopied(start, copied, lanes, 10);
  assert.deepEqual(round(pasted.camera.keys.map(row => row.t)), [2, 5, 10, 13]);
  assert.deepEqual(round(pasted.lookTracks.exposure.map(row => row.t)), [3, 11]);
  assert.equal(pickCount(fresh), 3);
  const dropped = dropPicked(pasted, fresh, lanes);
  assert.deepEqual(round((dropped.film ?? dropped).camera.keys.map(row => row.t)), [2, 5]);
});
test('a speed key dragged along the lane lands under the pointer, though it changes the time it is dragged in', () => {
  const adapter = lanes.get('time');
  const start = film({ time: { speed: [{ t: 4, v: 1 }, { t: 6, v: 0.25 }, { t: 9, v: 1 }] } });
  const times = adapter.times(start);
  for (const [index, delta] of [[1, 0.6], [1, -0.8], [2, 2], [0, -1.5]]) {
    const { change, times: landed } = adapter.move(start, [times[index]], delta);
    const f = createFilmClock(change.time, TAKE).filmAt(change.time.speed[index].t);
    assert.ok(Math.abs(f - (times[index] + delta)) < 1e-3, `key ${index} by ${delta}: ${f} for ${times[index] + delta}`);
    assert.ok(Math.abs(landed[0] - f) < 1e-4);
  }
  // It never passes its neighbour.
  const { change } = adapter.move(start, [times[1]], 30);
  assert.ok(change.time.speed[1].t < 9);
  assert.equal(change.time.speed.length, 3);
});
test('a freeze is dragged, copied with a dip, and dropped', () => {
  const adapter = lanes.get('time');
  const start = film({ time: { holds: [{ t: 4, kind: 'freeze', seconds: 1 }] } });
  const moved = adapter.move(start, adapter.times(start), 2).change.time;
  assert.ok(Math.abs(moved.holds[0].t - 6) < 1e-3);
  const dip = film({ time: applySpeedRecipe(undefined, 'dip', 5, TAKE) });
  const items = adapter.copy(dip, adapter.times(dip));
  assert.equal(items.length, 3);
  const pasted = adapter.paste(dip, items, 8).change.time;
  assert.equal(pasted.speed.length, 6);
  assert.ok(Math.abs(pasted.speed[5].t - pasted.speed[3].t - 1) < 1e-6, 'it covers as much of the take as it did');
  assert.equal(adapter.drop(dip, adapter.times(dip)).time, undefined);
});
test('the speed curve starts and ends with the film, touches the bottom in a freeze and never leaves the lane', () => {
  const clock = createFilmClock({ speed: [{ t: 4, v: 1 }, { t: 6, v: 0.1 }, { t: 9, v: 4 }], holds: [{ id: 'a', t: 6, kind: 'freeze', seconds: 1 }] }, TAKE);
  const points = speedCurvePoints(clock);
  assert.ok(points[0][0] < 1e-3 && points.at(-1)[0] > 0.999);
  for (let i = 1; i < points.length; i++) assert.ok(points[i][0] >= points[i - 1][0] - 1e-9);
  assert.ok(points.every(([, y]) => y >= 0 && y <= 1));
  assert.ok(points.some(([, y]) => y === 0));
  assert.ok(speedHeight(1) > 0 && speedHeight(1) < 1);
});
