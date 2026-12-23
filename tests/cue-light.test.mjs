import assert from 'node:assert/strict';
import test from 'node:test';
import { CUE_LIGHT_COLOR, cueEvents, cueName, cueShots, normalizeCues, withCueLights } from '../src/film-cues.mjs';
import { DEFAULT_LOOK, normalizeLook } from '../src/editor-look.mjs';

const light = (id, t, more = {}) => ({ id, t, kind: 'light', x: id, y: 2, z: 3, ...more });
test('a light flash keeps its own numbers inside their limits and makes no sound', () => {
  const [cue, wild] = normalizeCues([light(1, 1), light(2, 2, { color: '#FF0000', power: 99, seconds: 0, reach: 'far', silent: true })]);
  assert.deepEqual(cue, { id: 1, t: 1, kind: 'light', x: 1, y: 2, z: 3, color: CUE_LIGHT_COLOR, power: 2, seconds: 0.4, reach: 10 });
  assert.deepEqual([wild.color, wild.power, wild.seconds, wild.reach, wild.silent], ['#ff0000', 4, 0.05, 10, undefined]);
  assert.equal(cueName(cue), 'Light flash');
  assert.deepEqual([cueEvents([cue]), cueShots([cue], {})], [[], []]);
});
test('it burns on a film light that is off, and the look is untouched before and after', () => {
  const cues = normalizeCues([light(1, 1)]), look = normalizeLook({ ...DEFAULT_LOOK, light1: 1, light1X: 7 });
  for (const t of [0, 0.99, 1.4, 5]) assert.equal(withCueLights(look, cues, t), look);
  assert.equal(withCueLights(look, undefined, 1), look);
  const lit = withCueLights(look, cues, 1.03);
  assert.deepEqual([lit.light1, lit.light1X, lit.light2X, lit.light2Reach, lit.light2Color, lit.light2On], [1, 7, 1, 10, CUE_LIGHT_COLOR, 'world']);
  assert.ok(lit.light2 > 1.9 && withCueLights(look, cues, 1.2).light2 < lit.light2);
  assert.equal(look.light2, 0);
});
test('of more flashes than lamps the newest are shown', () => {
  const cues = normalizeCues([1, 2, 3, 4, 5, 6].map(id => light(id, 1 + id / 100)));
  const lit = withCueLights(DEFAULT_LOOK, cues, 1.1);
  assert.deepEqual([1, 2, 3, 4].map(n => lit[`light${n}X`]), [6, 5, 4, 3]);
});
