import assert from 'node:assert/strict';
import test from 'node:test';
import { stepViewmodelSway, viewmodelMotion } from '../src/viewmodel-motion.mjs';

test('bob and sway controls can zero the viewmodel motion without editing aim', () => {
  const sway = [0, 0];
  stepViewmodelSway(sway, 0.2 - Math.PI * 2, 0.1, 1 / 128);
  assert.ok(sway[0] > 0 && sway[1] > 0);
  const pose = { yaw: 1.2, grounded: true, vx: 6.25, sway };
  const motion = viewmodelMotion(pose, 0.2);
  assert.ok(motion.x > 0 && motion.y > 0 && motion.yaw < 0);
  const disabled = viewmodelMotion({ ...pose, viewmodelMotion: [0, 0, 0.78, 0] }, 0.2);
  assert.ok(Object.values(disabled).every(value => value === 0));
  assert.equal(pose.yaw, 1.2);
  for (let i = 0; i < 128; i++) stepViewmodelSway(sway, 0, 0, 1 / 128);
  assert.deepEqual(sway, [0, 0]);
});
