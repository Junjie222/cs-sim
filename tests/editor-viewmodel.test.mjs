import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyTakeViewmodelPreset, normalizeTakeViewmodel, sameTakeViewmodel, TAKE_VIEWMODEL_PRESETS, takeViewmodelFromSettings, takeViewmodelPose,
} from '../src/editor-viewmodel.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';
import { csgoOffsetToMeters, DEFAULT_VIEWMODEL_MOTION } from '../src/viewmodel-motion.mjs';

test('a take viewmodel is clamped to the editor limits and fills missing values', () => {
  assert.equal(normalizeTakeViewmodel(null), undefined);
  assert.equal(normalizeTakeViewmodel('wide'), undefined);
  const vm = normalizeTakeViewmodel({ fov: 300, offset: [12, -20, 1.234], leftHand: 'yes', motion: [5, -1] });
  assert.deepEqual(vm, { fov: 110, offset: [8, -8, 1.2], leftHand: false, motion: [2, 0, ...DEFAULT_VIEWMODEL_MOTION.slice(2)] });
  assert.deepEqual(normalizeTakeViewmodel({}), { fov: 68, offset: [0, 0, 0], leftHand: false, motion: [...DEFAULT_VIEWMODEL_MOTION] });
});

test('a take viewmodel copies the player settings in CS units and sets the view past CS2 limits', () => {
  const vm = takeViewmodelFromSettings({ fov: 64, offset: csgoOffsetToMeters(2.5, 1, -1.5), motion: [0.3, 0.2, 1, 0.5, 10], leftHand: true });
  assert.deepEqual(vm, { fov: 64, offset: [2.5, 1, -1.5], leftHand: true, motion: [0.3, 0.2, 1, 0.5, 10] });
  const pose = takeViewmodelPose({ ...vm, fov: 95, offset: [6, 0, -4] });
  assert.equal(pose.viewmodelFov, 95);
  assert.equal(pose.viewmodelFree, true);
  assert.equal(pose.leftHand, true);
  for (const [axis, value] of csgoOffsetToMeters(6, 0, -4).entries()) assert.ok(Math.abs(pose.viewmodelOffset[axis] - value) < 1e-12);
  assert.equal(takeViewmodelPose(undefined), null);
});

test('presets set the framing and keep the hand', () => {
  const start = normalizeTakeViewmodel({ fov: 100, offset: [5, 5, 5], leftHand: true, motion: [1, 1, 1, 1, 1] });
  const desktop = applyTakeViewmodelPreset(start, 'cs-desktop');
  assert.equal(desktop.fov, TAKE_VIEWMODEL_PRESETS['cs-desktop'].fov);
  assert.deepEqual(desktop.offset, [1, 1, -1]);
  assert.equal(desktop.leftHand, true);
  assert.deepEqual(desktop.motion, [1, 1, 1, 1, 1]);
  const lowBob = applyTakeViewmodelPreset(start, 'minimal');
  assert.deepEqual(lowBob.motion, [0.1, 0.1, 0.98, 0.15, 5]);
  assert.ok(sameTakeViewmodel(applyTakeViewmodelPreset(start, 'nope'), start));
});

test('Low idle moves the rig closer and down while keeping the horizontal offset and FOV', () => {
  const vm = normalizeTakeViewmodel({ fov: 68, offset: [2, 2, -1.7], leftHand: true });
  const low = applyTakeViewmodelPreset(vm, 'low-idle');
  assert.equal(low.fov, 68);
  assert.equal(low.leftHand, true);
  assert.deepEqual(low.offset, [2, 0, -2]);
  assert.deepEqual(low.motion, [0.1, 0.1, 0.98, 0.15, 5]);
  assert.deepEqual(takeViewmodelPose(vm).viewmodelOffset, csgoOffsetToMeters(2, 2, -1.7));
});

test('the take edit keeps a viewmodel only when one is set', () => {
  assert.equal('viewmodel' in normalizeTakeEdit({ cameraKeys: [] }), false);
  const edit = normalizeTakeEdit({ cameraKeys: [], viewmodel: { fov: 90, offset: [3, 0, -2], leftHand: true } });
  assert.deepEqual(edit.viewmodel, { fov: 90, offset: [3, 0, -2], leftHand: true, motion: [...DEFAULT_VIEWMODEL_MOTION] });
  assert.deepEqual(normalizeTakeEdit(JSON.parse(JSON.stringify(edit))).viewmodel, edit.viewmodel);
});

test('the Close preset is the saved framing: FOV 64 at right 2.5, forward -1.6, up -0.4', () => {
  const close = applyTakeViewmodelPreset(normalizeTakeViewmodel({ fov: 68, offset: [0, 0, 0], leftHand: false }), 'close');
  assert.equal(close.fov, 64);
  assert.deepEqual(close.offset, [2.5, -1.6, -0.4]);
  assert.equal(close.leftHand, false);
});

test('Custom 68 and Couch preserve the requested CS framing in takes', () => {
  const custom = applyTakeViewmodelPreset({}, 'cs-custom-68');
  assert.equal(custom.fov, 68);
  assert.deepEqual(custom.offset, [2, 2, -1.7]);
  assert.deepEqual(custom.motion, [0.1, 0.1, 0.98, 1, 5]);
  const couch = applyTakeViewmodelPreset(custom, 'cs-couch');
  assert.equal(couch.fov, 54);
  assert.deepEqual(couch.offset, [0, 0, 0]);
});
