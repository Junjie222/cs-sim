import assert from 'node:assert/strict';
import test from 'node:test';
import { createScopeBlur, SCOPE_BLUR_MAX, scopeBlurHalfWidth, stepScopeBlur } from '../src/scope-blur.mjs';
import { AWP_SLOT, scopedSpread, sniperSpread, WEAPONS } from '../src/match.mjs';
import { sourceVerticalFov } from '../src/viewmodel-motion.mjs';

test('the scope blur reaches as far as the sniper error does at each zoom level', () => {
  const [first, second] = WEAPONS[AWP_SLOT].zoomFov.map(fov => sourceVerticalFov(fov));
  const standing = { grounded: true, vx: 0, vz: 0, scopeLevel: 1 };
  const running = { grounded: true, vx: 5, vz: 0, scopeLevel: 1 };
  const jumping = { grounded: false, vx: 5, vz: 0, scopeLevel: 1 };
  assert.equal(scopeBlurHalfWidth(scopedSpread(standing, AWP_SLOT), first), 0);
  const run = scopeBlurHalfWidth(scopedSpread(running, AWP_SLOT), first);
  const air = scopeBlurHalfWidth(scopedSpread(jumping, AWP_SLOT), first);
  assert.ok(run > 0.04 && run < 0.12, `running ${run}`);
  assert.ok(air > run * 1.8 && air <= SCOPE_BLUR_MAX, `air ${air}`);
  // The second zoom magnifies the same error.
  assert.ok(scopeBlurHalfWidth(scopedSpread(running, AWP_SLOT), second) > run * 2);
  assert.equal(scopeBlurHalfWidth(1, second), SCOPE_BLUR_MAX);
});

test('the sniper error the scope shows is the one its shots use', () => {
  const pose = { grounded: true, vx: 3, vz: 1, scopeLevel: 1 };
  assert.equal(scopedSpread(pose, AWP_SLOT), sniperSpread(pose));
  assert.equal(sniperSpread({ ...pose, scopeLevel: 0 }), 0.065 + Math.hypot(3, 1) / 6.25 * 0.033);
});

test('the scope blur jumps up at once, recovers over a fraction of a second, and snaps after a cut', () => {
  const blur = createScopeBlur();
  assert.equal(stepScopeBlur(blur, 0.2, 10), 0.2);
  const later = stepScopeBlur(blur, 0, 10.1);
  assert.ok(later > 0.05 && later < 0.15, `recovering ${later}`);
  assert.equal(stepScopeBlur(blur, 0, 10.1), later);
  assert.ok(stepScopeBlur(blur, 0, 10.6) < 0.01);
  stepScopeBlur(blur, 0.2, 11);
  assert.equal(stepScopeBlur(blur, 0, 5), 0);
  stepScopeBlur(blur, 0.2, 6);
  assert.equal(stepScopeBlur(blur, 0, 7), 0);
});
