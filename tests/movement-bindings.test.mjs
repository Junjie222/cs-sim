import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bindingKeys, createNullingState, loadMovementBindings, matchesMovementKey, mouseButtonInput,
  movementActionForInput, movementActionsForInput, movementKeyLabel,
  movementKeyPressed, noteNullingPress, rebindMovementKey, resolveNulledAxis, wheelInput,
} from '../src/movement-bindings.mjs';

test('loads legacy assists alongside the movement defaults', () => {
  const bindings = loadMovementBindings({ jumpbug: 'KeyJ', edgebug: 'KeyK', autoHop: false });
  assert.deepEqual(bindings, {
    forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: 'Control', walk: 'ShiftLeft',
    jumpbug: 'KeyJ', edgebug: 'KeyK', edgejump: 'AltLeft', inspect: 'KeyF', noclip: 'KeyZ', aimToggle: 'KeyV', pixelSurf: 'KeyX',
  });
});

test('allows sharing a physical key across multiple actions without stealing the existing bind', () => {
  const bindings = loadMovementBindings({ forward: 'KeyF' });
  assert.equal(bindings.forward, 'KeyF');
  assert.equal(bindings.inspect, 'KeyF');
  assert.deepEqual(movementActionsForInput(bindings, 'KeyF'), ['forward', 'inspect']);
});

test('partial profiles retain saved bindings and inherit the configured defaults for missing actions', () => {
  const defaults = loadMovementBindings({ pixelSurf: 'Mouse4', noclip: 'KeyZ' });
  const restored = loadMovementBindings({ jump: 'WheelDown' }, defaults);
  assert.equal(restored.jump, 'WheelDown');
  assert.equal(restored.pixelSurf, 'Mouse4');
  assert.equal(restored.noclip, 'KeyZ');
});

test('rebind supports shared buttons across two actions AND up to two keys per action', () => {
  const original = loadMovementBindings();
  // Share Mouse5 on both edgebug and edgejump without stealing edgebug
  const shared = rebindMovementKey(original, 'edgejump', 'Mouse5');
  assert.deepEqual(shared.sharedWith, ['edgebug']);
  assert.equal(shared.bindings.edgejump, 'Mouse5');
  assert.equal(shared.bindings.edgebug, 'Mouse5');
  assert.deepEqual(movementActionsForInput(shared.bindings, 'Mouse5'), ['edgebug', 'edgejump']);

  // Add a second (alternate) key to jump: Space + WheelDown
  const dual = rebindMovementKey(shared.bindings, 'jump', 'WheelDown', { slot: 1 });
  assert.deepEqual(dual.bindings.jump, ['Space', 'WheelDown']);
  assert.deepEqual(bindingKeys(dual.bindings.jump), ['Space', 'WheelDown']);
  assert.ok(movementKeyPressed(new Set(['Space']), dual.bindings.jump));
  assert.ok(movementKeyPressed(new Set(), dual.bindings.jump, new Set(['WheelDown'])));
  assert.deepEqual(loadMovementBindings(JSON.parse(JSON.stringify(dual.bindings))), dual.bindings);

  // Clear alternate slot cleanly
  const cleared = rebindMovementKey(dual.bindings, 'jump', null, { slot: 1 });
  assert.equal(cleared.bindings.jump, 'Space');
});

test('preserves both Ctrl keys by default and honors a specifically rebound side', () => {
  const original = loadMovementBindings();
  assert.ok(movementKeyPressed(new Set(['ControlRight']), original.crouch));
  assert.ok(movementKeyPressed(new Set(['ControlLeft']), original.crouch));
  assert.ok(movementKeyPressed(new Set(), original.crouch, new Set(['ControlRight'])));
  const { bindings } = rebindMovementKey(original, 'crouch', 'ControlLeft');
  assert.equal(bindings.crouch, 'ControlLeft');
  assert.equal(movementKeyPressed(new Set(['ControlRight']), bindings.crouch), false);
  assert.ok(matchesMovementKey(bindings.crouch, 'ControlLeft'));
  const shared = rebindMovementKey(original, 'jump', 'ControlRight');
  assert.deepEqual(shared.sharedWith, ['crouch']);
  assert.equal(shared.bindings.crouch, 'Control');
  assert.equal(shared.bindings.jump, 'ControlRight');
});

test('protects game shortcuts and labels arrow and modifier assignments clearly', () => {
  const original = loadMovementBindings({ jumpbug: 'F9', edgebug: 'No such key' });
  assert.equal(original.jumpbug, 'KeyQ');
  assert.equal(original.edgebug, 'Mouse5');
  assert.equal(rebindMovementKey(original, 'forward', 'KeyR'), null);
  assert.equal(rebindMovementKey(original, 'forward', 'Escape'), null);
  assert.equal(rebindMovementKey(original, 'forward', ''), null);
  assert.equal(movementKeyLabel('ArrowUp'), 'Up arrow');
  assert.equal(movementKeyLabel('ControlRight'), 'Right Ctrl');
  assert.equal(movementKeyLabel('Numpad5'), 'Num 5');
});

test('assigns and persists all five mouse buttons and both wheel directions', () => {
  const mouse = ['MouseLeft', 'MouseMiddle', 'MouseRight', 'Mouse4', 'Mouse5'];
  assert.deepEqual([0, 1, 2, 3, 4].map(mouseButtonInput), mouse);
  assert.equal(mouseButtonInput(6), null);
  assert.equal(wheelInput(-0.5), 'WheelUp');
  assert.equal(wheelInput(120), 'WheelDown');
  assert.equal(wheelInput(0), null);
  assert.equal(wheelInput(NaN), null);
  const inputs = [...mouse, 'WheelUp', 'WheelDown'];
  const actions = ['forward', 'backward', 'left', 'right', 'jump', 'inspect', 'crouch'];
  let bindings = loadMovementBindings();
  inputs.forEach((code, index) => { bindings = rebindMovementKey(bindings, actions[index], code).bindings; });
  assert.deepEqual(loadMovementBindings(JSON.parse(JSON.stringify(bindings))), bindings);
  assert.equal(movementKeyLabel('Mouse4'), 'Mouse 4');
  assert.equal(movementKeyLabel('WheelUp'), 'Wheel up');
  assert.equal(rebindMovementKey(bindings, 'jump', 'WheelLeft'), null);
});

test('routes shared clicks and wheel directions to all bound actions', () => {
  const defaults = loadMovementBindings();
  assert.equal(movementActionForInput(defaults, 'MouseLeft'), undefined);
  assert.equal(movementActionForInput(defaults, 'WheelDown'), undefined);
  const mouse = rebindMovementKey(defaults, 'jump', 'MouseLeft').bindings;
  const mouseAndWheel = rebindMovementKey(mouse, 'inspect', 'WheelUp').bindings;
  const { bindings, sharedWith } = rebindMovementKey(mouseAndWheel, 'inspect', 'MouseLeft');
  assert.deepEqual(sharedWith, ['jump']);
  assert.deepEqual(movementActionsForInput(bindings, 'MouseLeft'), ['jump', 'inspect']);
  assert.equal(movementActionForInput(bindings, 'WheelUp'), undefined);
  const dualJump = rebindMovementKey(bindings, 'jump', 'WheelUp', { slot: 1 }).bindings;
  const pulses = new Set(['WheelUp']);
  assert.ok(movementKeyPressed(new Set(), dualJump.jump, pulses));
  pulses.clear();
  assert.equal(movementKeyPressed(new Set(), dualJump.jump, pulses), false);
});

test('nulling (SOCD last-key-wins) resolves A+D and W+S overlap cleanly', () => {
  const bindings = loadMovementBindings();
  const state = createNullingState();

  // Hold A -> -1
  noteNullingPress(state, bindings, 'KeyA');
  assert.equal(resolveNulledAxis(false, true, true, state, 'right', 'left'), -1);

  // Press D while still holding A: without nulling -> 0 (overlap); with nulling -> +1 (D wins)
  noteNullingPress(state, bindings, 'KeyD');
  assert.equal(resolveNulledAxis(true, true, false, state, 'right', 'left'), 0);
  assert.equal(resolveNulledAxis(true, true, true, state, 'right', 'left'), 1);

  // Release D while A is still held -> snaps straight back to -1 (A)
  assert.equal(resolveNulledAxis(false, true, true, state, 'right', 'left'), -1);

  // Hold W, press S -> -1 (S wins) when W/S nulling enabled
  noteNullingPress(state, bindings, 'KeyW');
  noteNullingPress(state, bindings, 'KeyS');
  assert.equal(resolveNulledAxis(true, true, true, state, 'forward', 'backward'), -1);
});

test('aim assist can move off V and keeps legacy V assignments intact', () => {
  const old = loadMovementBindings({ noclip: 'KeyV' });
  assert.deepEqual(movementActionsForInput(old, 'KeyV'), ['noclip']);
  const changed = rebindMovementKey(loadMovementBindings(), 'aimToggle', 'Mouse4');
  const saved = loadMovementBindings(changed.bindings);
  assert.deepEqual(movementActionsForInput(saved, 'KeyV'), []);
  assert.deepEqual(movementActionsForInput(saved, 'Mouse4'), ['aimToggle']);
});
