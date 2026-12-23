// Several cameras at once: where the panels go, and what a split shot is in the film.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cutTo, dropShotsOf, normalizeShots, placeShot, shotLaneKeys, shotViewAt, splitShot } from '../src/film-shots.mjs';
import { splitPanels } from '../src/split-view.mjs';

test('panels cover the whole picture in every layout and are all the same size', () => {
  for (const [layout, count] of [['columns', 2], ['rows', 2], ['columns', 3], ['rows', 3], ['grid', 4], ['columns', 4]]) for (const [width, height] of [[1920, 1080], [1081, 607], [320, 640]]) {
    const { width: w, height: h, places, seams } = splitPanels(layout, count, width, height);
    assert.equal(places.length, count);
    for (const { x, y } of places) assert.ok(x >= 0 && y >= 0 && x + w <= width + 1 && y + h <= height + 1, `${layout} ${count}`);
    for (let px = 0; px < width; px += 7) for (const py of [0, height >> 1, height - 1]) assert.ok(places.some(({ x, y }) => px >= x && px < x + w && py >= y && py < y + h), `${layout} ${count} at ${px},${py}`);
    assert.equal(seams.length, layout === 'grid' ? 2 : count - 1);
  }
  assert.deepEqual(splitPanels('grid', 4, 200, 100).places, [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 50 }, { x: 100, y: 50 }]);
});
test('a film without cuts can be split, and is one camera again afterwards', () => {
  const shots = splitShot(undefined, 3, { layout: 'columns', with: ['wide'] }, 1);
  assert.deepEqual(shots, [{ t: 0, camera: 1, split: { layout: 'columns', with: ['wide'] } }]);
  assert.equal(splitShot(shots, 0, undefined), undefined);
});
test('a split ends at the next cut and survives what is done around it', () => {
  const split = { layout: 'rows', with: [2] };
  let shots = splitShot([{ t: 0, camera: 'pov' }, { t: 4, camera: 1 }], 5, split);
  assert.deepEqual(shots[1], { t: 4, camera: 1, split });
  shots = cutTo(shots, 6, 1);
  assert.deepEqual(shots[2], { t: 6, camera: 1 }, 'the same camera alone is another shot');
  assert.deepEqual(placeShot(shots, 4.5, 5, 'wide').find(shot => shot.t === 5), { t: 5, camera: 1, split }, 'it comes back whole');
  assert.deepEqual(dropShotsOf(shots, 2), [{ t: 0, camera: 'pov' }, { t: 4, camera: 1 }], 'without its only other view it is an ordinary shot');
  const lane = shotLaneKeys(), film = { shots };
  assert.deepEqual(lane.paste(film, lane.copy(film, [4]), 4).change.shots.at(-1), { t: 8, camera: 1, split });
});
test('junk in a split is dropped', () => {
  const one = split => normalizeShots([{ t: 0, camera: 'pov', split }], id => id < 3)[0].split;
  assert.equal(one({ layout: 'rows', with: [7, 'x'] }), undefined);
  assert.equal(one('rows'), undefined);
  assert.deepEqual(one({ layout: 'grid', with: [1, 2] }), { layout: 'columns', with: [1, 2] });
  assert.equal(one({ layout: 'grid', with: [1, 2, 'wide', 'follow'] }).with.length, 3);
});
test('every view is what its camera shows at that moment', () => {
  const shots = [{ t: 0, camera: 'pov', split: { layout: 'columns', with: [1, 'wide'] } }];
  const camera = { id: 1, keys: [{ t: 0, x: 3, y: 2, z: 1, yaw: 0, pitch: 0, roll: 0, fov: 90 }], interpolation: 'linear', math: 1, handheld: 0, rig: 'own' };
  const { mode, split } = shotViewAt(shots, 1, { cameras: id => id === 1 ? camera : null });
  assert.equal(mode, 'pov');
  assert.deepEqual(split.views.map(view => view.mode), ['pov', 'free', 'wide']);
  assert.equal(split.views[1].override.x, 3);
});
