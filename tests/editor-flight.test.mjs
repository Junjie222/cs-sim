import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CTRL_FLIGHT_MS, FLIGHT_MODIFIERS, KEYS_FORMAT, createKeymap, ctrlChord, isTypingTarget, normalizeBindings,
} from '../src/editor-keys.mjs';

const memory = (initial = {}) => {
  const store = { ...initial };
  return { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = String(value); }, store };
};
const press = (code, shiftKey = false) => ({ code, shiftKey });

test('first person and free cam are the first two cameras', () => {
  const keymap = createKeymap(memory());
  assert.equal(keymap.actionFor(press('Digit1')), 'cameraPov');
  assert.equal(keymap.actionFor(press('Digit2')), 'cameraFree');
  assert.equal(keymap.actionFor(press('Digit3')), 'cameraFollow');
  assert.equal(keymap.actionFor(press('Digit4')), 'cameraWide');
});

test('only keys that differ from the defaults are stored, so changed defaults reach everyone', () => {
  const storage = memory();
  const keymap = createKeymap(storage);
  keymap.set('play', 1, 'KeyP');
  const stored = JSON.parse(storage.store['ed-keys']);
  assert.equal(stored.v, KEYS_FORMAT);
  assert.deepEqual(Object.keys(stored.keys), ['play']);
  // An older save that kept every key is ignored.
  const old = memory({ 'ed-keys': JSON.stringify({ cameraFree: ['Digit4', null], play: ['Space', 'KeyN'] }) });
  assert.equal(createKeymap(old).actionFor(press('Digit2')), 'cameraFree');
});

test('a key the player chose wins over a default another action has', () => {
  const bindings = normalizeBindings({ rollLeft: ['KeyV', null] });
  assert.deepEqual(bindings.rollLeft, ['KeyV', null]);
  assert.deepEqual(bindings.filmCamera, [null, null]);
});

test('only text fields count as typing', () => {
  assert.ok(isTypingTarget({ tagName: 'INPUT', type: 'text' }));
  assert.ok(isTypingTarget({ tagName: 'INPUT', type: 'number' }));
  assert.ok(isTypingTarget({ tagName: 'TEXTAREA' }));
  assert.ok(isTypingTarget({ tagName: 'DIV', isContentEditable: true }));
  for (const type of ['range', 'checkbox', 'radio', 'button', 'color']) assert.ok(!isTypingTarget({ tagName: 'INPUT', type }), type);
  assert.ok(!isTypingTarget({ tagName: 'SELECT' }));
  assert.ok(!isTypingTarget({ tagName: 'BUTTON' }));
  assert.ok(!isTypingTarget(null));
});

test('Ctrl+Z undoes, unless Ctrl has been held down to fly', () => {
  const moveKeys = createKeymap(memory()).moveKeys();
  assert.equal(ctrlChord('KeyZ', { flying: false, ctrlHeldMs: 5000, moveKeys }), 'undo');
  assert.equal(ctrlChord('KeyZ', { flying: true, ctrlHeldMs: 40, moveKeys }), 'undo');
  assert.equal(ctrlChord('KeyZ', { flying: true, ctrlHeldMs: CTRL_FLIGHT_MS + 1, moveKeys }), 'fly');
  assert.equal(ctrlChord('KeyZ', { shift: true, moveKeys }), 'redo');
  assert.equal(ctrlChord('KeyY', { moveKeys }), 'redo');
  // Another fly key (or the look button) already down means Ctrl is for flying, even a moment after it went down.
  assert.equal(ctrlChord('KeyZ', { flying: true, ctrlHeldMs: 40, held: true, moveKeys }), 'fly');
});

test('Ctrl+S saves unless Ctrl has been held down to fly', () => {
  const moveKeys = createKeymap(memory()).moveKeys();
  assert.equal(ctrlChord('KeyS', { flying: true, ctrlHeldMs: 60, moveKeys }), null, 'a quick Ctrl+S is the save shortcut, even in the free cam');
  assert.equal(ctrlChord('KeyS', { flying: false, ctrlHeldMs: 5000, moveKeys }), null);
  assert.equal(ctrlChord('KeyS', { flying: true, ctrlHeldMs: CTRL_FLIGHT_MS + 1, moveKeys }), 'fly');
  assert.equal(ctrlChord('KeyS', { flying: true, ctrlHeldMs: 60, held: true, moveKeys }), 'fly');
});

test('Ctrl+A never selects the page, and Ctrl with a fly key flies', () => {
  const moveKeys = createKeymap(memory()).moveKeys();
  assert.equal(ctrlChord('KeyA', { flying: false, moveKeys }), 'swallow');
  assert.equal(ctrlChord('KeyA', { flying: true, ctrlHeldMs: 500, moveKeys }), 'fly');
  assert.equal(ctrlChord('KeyA', { flying: true, ctrlHeldMs: 40, moveKeys }), 'swallow');
  assert.equal(ctrlChord('KeyW', { flying: true, ctrlHeldMs: 10, moveKeys }), 'fly');
  // Ctrl+Space previews a segment; Space only rises with Ctrl down once a fly key or the look button already flies the camera.
  assert.equal(ctrlChord('Space', { flying: true, moveKeys }), null);
  assert.equal(ctrlChord('Space', { flying: true, held: true, moveKeys }), 'fly');
  assert.equal(ctrlChord('KeyW', { flying: false, moveKeys }), null);
  assert.equal(ctrlChord('KeyK', { flying: true, moveKeys }), null);
});

test('the flight modifiers are Shift, Alt and Ctrl on either side', () => {
  for (const code of ['ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight']) assert.ok(FLIGHT_MODIFIERS.test(code), code);
  assert.ok(!FLIGHT_MODIFIERS.test('KeyW'));
});

test('fly speed has keys', () => {
  const keymap = createKeymap(memory());
  assert.equal(keymap.actionFor(press('Minus')), 'flySlower');
  assert.equal(keymap.actionFor(press('Equal')), 'flyFaster');
});
