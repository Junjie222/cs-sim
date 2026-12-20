import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY_ACTIONS, KEYS_FORMAT, MOVE_AXES, captureAction, createKeymap, keyName, normalizeBindings, specFor } from '../src/editor-keys.mjs';
import { ACCENTS, accentInk, checkAccent, normalizeEditorSettings } from '../src/editor-settings.mjs';

const memory = (initial = {}) => {
  const store = { ...initial };
  return { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = String(value); }, store };
};
const press = (code, shiftKey = false) => ({ code, shiftKey });

test('the defaults bind each key to one action', () => {
  const seen = new Map();
  for (const action of KEY_ACTIONS) for (const spec of action.keys) {
    assert.ok(!seen.has(spec), `${spec} is bound to both ${seen.get(spec)} and ${action.id}`);
    seen.set(spec, action.id);
  }
});

test('N and Space both play and pause', () => {
  const keymap = createKeymap(memory());
  assert.equal(keymap.actionFor(press('KeyN')), 'play');
  assert.equal(keymap.actionFor(press('Space')), 'play');
});

test('Z rolls left and C rolls right', () => {
  const keymap = createKeymap(memory());
  assert.equal(keymap.actionFor(press('KeyZ')), 'rollLeft');
  assert.equal(keymap.actionFor(press('KeyC')), 'rollRight');
  assert.deepEqual(keymap.moveKeys().KeyZ, ['roll', 1]);
  assert.deepEqual(keymap.moveKeys().KeyC, ['roll', -1]);
  assert.deepEqual(MOVE_AXES.rollLeft, ['roll', 1]);
});

test('Play Cine is F3 and the camera toggle is V', () => {
  const keymap = createKeymap(memory());
  assert.equal(keymap.actionFor(press('F3')), 'playCine');
  assert.equal(keymap.actionFor(press('KeyV')), 'filmCamera');
});

test('K keys the camera while a shifted arrow still steps', () => {
  const keymap = createKeymap(memory());
  assert.equal(keymap.actionFor(press('KeyK')), 'addKey');
  assert.equal(keymap.actionFor(press('ArrowLeft', true)), 'stepBack');
});

test('binding a key takes it from the action that had it', () => {
  const storage = memory();
  const keymap = createKeymap(storage);
  assert.ok(keymap.set('rollLeft', 0, 'KeyC'));
  assert.equal(keymap.actionFor(press('KeyC')), 'rollLeft');
  assert.deepEqual(keymap.keys('rollRight'), [null, null]);
  assert.equal(keymap.actionFor(press('KeyZ')), null);
});

test('a binding survives a reload and reset restores the defaults', () => {
  const storage = memory();
  createKeymap(storage).set('play', 1, 'KeyP');
  const again = createKeymap(storage);
  assert.equal(again.actionFor(press('KeyP')), 'play');
  again.reset();
  assert.equal(again.actionFor(press('KeyP')), null);
  assert.equal(again.actionFor(press('KeyN')), 'play');
});

test('change listeners hear about every edit', () => {
  const keymap = createKeymap(memory());
  let calls = 0;
  const stop = keymap.onChange(() => { calls++; });
  keymap.set('play', 1, null);
  keymap.reset('play');
  stop();
  keymap.reset();
  assert.equal(calls, 2);
});

test('nonsense in storage falls back to the defaults', () => {
  assert.deepEqual(normalizeBindings('junk'), normalizeBindings(null));
  const bindings = normalizeBindings({ play: ['not a key!', 'KeyP'], bogus: ['KeyX'], rollLeft: 'KeyX' });
  assert.deepEqual(bindings.play, ['Space', 'KeyP']);
  assert.equal(bindings.bogus, undefined);
  assert.deepEqual(bindings.rollLeft, ['KeyZ', null]);
  assert.doesNotThrow(() => createKeymap({ getItem: () => '{broken', setItem() { throw new Error('full'); } }).set('play', 0, 'KeyP'));
});

test('Escape and bare modifiers cannot be bound', () => {
  const keymap = createKeymap(memory());
  assert.equal(specFor(press('Escape')), null);
  assert.equal(specFor(press('ShiftLeft', true)), null);
  assert.equal(specFor(press('ControlLeft')), null);
  assert.equal(specFor(press('KeyG', true)), 'Shift+KeyG');
  assert.equal(keymap.set('play', 0, 'Escape!'), false);
  assert.equal(keymap.set('nope', 0, 'KeyP'), false);
  assert.equal(keymap.set('play', 2, 'KeyP'), false);
});

test('keys are named for people', () => {
  assert.equal(keyName('KeyN'), 'N');
  assert.equal(keyName('Digit4'), '4');
  assert.equal(keyName('Shift+KeyK'), 'Shift+K');
  assert.equal(keyName('ArrowLeft'), '←');
  assert.equal(keyName(null), '');
});

test('the accent check refuses red, green, greys and darks', () => {
  for (const [, hex] of ACCENTS) assert.ok(checkAccent(hex).ok, `${hex} should be allowed`);
  assert.ok(!checkAccent('#ff0000').ok);
  assert.ok(!checkAccent('#22cc44').ok);
  assert.ok(!checkAccent('#888888').ok);
  assert.ok(!checkAccent('#202040').ok);
  assert.ok(!checkAccent('blue').ok);
  assert.ok(checkAccent('#FFB224').ok);
});

test('accent ink reads on the plate', () => {
  assert.equal(accentInk('#ffb224'), '#141414');
  assert.equal(accentInk('#5b3bff'), '#ffffff');
});

test('stored editor settings fall back piece by piece', () => {
  assert.deepEqual(normalizeEditorSettings(null), { size: 1, accent: '#ffb224', label: true, animations: true });
  assert.deepEqual(normalizeEditorSettings({ size: 1.25, accent: '#5B9BFF', label: false, animations: false }),
    { size: 1.25, accent: '#5b9bff', label: false, animations: false });
  assert.equal(normalizeEditorSettings({ size: 9, accent: '#ff0000' }).size, 1);
  assert.equal(normalizeEditorSettings({ accent: '#ff0000' }).accent, '#ffb224');
});

test('the removed full view, cuts and speed key have no shortcut, and stored keys for them are ignored', () => {
  const ids = KEY_ACTIONS.map(action => action.id);
  for (const gone of ['fullView', 'cameraCuts', 'addSpeedKey']) assert.ok(!ids.includes(gone), gone);
  const keymap = createKeymap(memory({ 'ed-keys': JSON.stringify({ v: KEYS_FORMAT, keys: {
    fullView: ['KeyF', null], cameraCuts: ['Digit6', null], addSpeedKey: ['Shift+KeyK', null], play: ['KeyP', null] } }) }));
  assert.equal(keymap.actionFor(press('KeyP')), 'play');
  assert.equal(keymap.actionFor(press('KeyF')), null);
  assert.equal(keymap.actionFor(press('Digit6')), null);
  assert.equal(keymap.actionFor(press('KeyK', true)), 'addKey', 'Shift+K falls back to the plain key');
  const normalized = normalizeBindings({ fullView: ['KeyF', null], play: ['KeyP', null] });
  assert.ok(!('fullView' in normalized));
});

test('rebinding: Esc cancels, Backspace and Delete clear, a bare modifier keeps waiting, a key binds and moves', () => {
  assert.deepEqual(captureAction({ code: 'Escape' }), { type: 'cancel' });
  assert.deepEqual(captureAction({ code: 'Backspace' }), { type: 'clear' });
  assert.deepEqual(captureAction({ code: 'Delete' }), { type: 'clear' });
  for (const code of ['ShiftLeft', 'ControlRight', 'AltLeft', 'MetaLeft', 'CapsLock', '']) assert.deepEqual(captureAction({ code }), { type: 'wait' }, code);
  assert.deepEqual(captureAction({ code: 'KeyJ' }), { type: 'bind', spec: 'KeyJ' });
  assert.deepEqual(captureAction({ code: 'KeyJ', shiftKey: true }), { type: 'bind', spec: 'Shift+KeyJ' });
  const keymap = createKeymap(memory());
  const apply = (id, slot, event) => {
    const action = captureAction(event);
    return action.type === 'bind' ? keymap.set(id, slot, action.spec) : action.type === 'clear' ? keymap.set(id, slot, null) : false;
  };
  assert.ok(apply('keyPrev', 0, { code: 'KeyK' }), 'binds');
  assert.equal(keymap.actionFor(press('KeyK')), 'keyPrev');
  assert.deepEqual(keymap.keys('addKey'), [null, 'MouseMiddle'], 'the key moved from the action that had it');
  assert.ok(apply('keyPrev', 0, { code: 'Backspace' }), 'clears');
  assert.deepEqual(keymap.keys('keyPrev'), [null, null]);
  assert.ok(apply('play', 1, { code: 'Digit9', shiftKey: true }));
  assert.equal(keymap.actionFor({ code: 'Digit9', shiftKey: true }), 'play');
});

test('the middle and side mouse buttons bind like keys, and middle click keys the camera by default', async () => {
  const { captureAction, createKeymap, keyName } = await import('../src/editor-keys.mjs');
  const map = createKeymap(null);
  assert.equal(map.actionFor({ code: 'MouseMiddle' }), 'addKey');
  assert.deepEqual(captureAction({ button: 1 }), { type: 'bind', spec: 'MouseMiddle' });
  assert.deepEqual(captureAction({ button: 4, shiftKey: true }), { type: 'bind', spec: 'Shift+MouseForward' });
  assert.deepEqual(captureAction({ button: 0 }), { type: 'wait' });
  assert.ok(map.set('play', 1, 'MouseMiddle'));
  assert.equal(map.actionFor({ code: 'MouseMiddle' }), 'play');
  assert.equal(map.keys('addKey')[1], null, 'the button moved to the new action');
  assert.equal(keyName('Shift+MouseBack'), 'Shift+Mouse 4');
});
