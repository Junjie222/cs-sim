import assert from 'node:assert/strict';
import test from 'node:test';
import { circleOfConfusion } from '../src/depth-of-field.mjs';
import { DEFAULT_LOOK, lookForPreset, normalizeLook } from '../src/editor-look.mjs';

test('the blur grows with distance from the focus plane, relative to the focus distance', () => {
  assert.equal(circleOfConfusion(5, 5), 0);
  assert.equal(circleOfConfusion(10, 5), 0.5);
  assert.equal(circleOfConfusion(1000, 5) > 0.99, true);
  assert.equal(circleOfConfusion(2.5, 5), 1);
  assert.equal(circleOfConfusion(1, 0), 0);
});

test('depth of field is off by default, clamped, and focus 0 means autofocus', () => {
  assert.equal(DEFAULT_LOOK.dof, 0);
  assert.equal(DEFAULT_LOOK.focus, 0);
  const look = normalizeLook({ dof: 3, focus: -2 });
  assert.equal(look.dof, 1);
  assert.equal(look.focus, 0);
  assert.equal(normalizeLook({ focus: 80 }).focus, 80);
  assert.equal(normalizeLook({ focus: 900 }).focus, 200);
  assert.ok(lookForPreset('cinematic').dof > 0);
});
