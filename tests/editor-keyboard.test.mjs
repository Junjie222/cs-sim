import assert from 'node:assert/strict';
import test from 'node:test';
import { chordOf, createEditorKeyboard, EDITOR_CHORDS, routeEditorKey } from '../src/editor-keyboard.mjs';
import { createKeymap, KEY_ACTIONS, MOVE_AXES } from '../src/editor-keys.mjs';
import { cineStop, createReviewStop } from '../src/review-playback.mjs';

const keymap = createKeymap({ getItem: () => null, setItem() {} });
const editing = { screen: true, enabled: true, typing: false, dialog: null, menu: false, select: false, flying: false, held: false, ctrlHeldMs: 0,
  dragging: false, drawer: false };
const flying = { ...editing, flying: true };
const press = (chord, extra) => {
  const parts = chord.split('+');
  return { code: parts.at(-1), shiftKey: parts.includes('Shift'), ctrlKey: parts.includes('Ctrl'), altKey: parts.includes('Alt'), metaKey: false, repeat: false, ...extra };
};
const route = (chord, state = editing, extra) => routeEditorKey(press(chord, extra), { ...editing, ...state }, keymap);
const command = (...args) => route(...args)?.command ?? null;

test('Shift+Space and Ctrl+Space work in first person, the free cam and on the path', () => {
  for (const state of [editing, flying]) {
    assert.equal(command('Shift+Space', state), 'playCineHere');
    assert.equal(command('Ctrl+Space', state), 'previewSegment');
    assert.equal(command('Space', state), 'play');
  }
  // Ctrl held a while to fall, or Shift to fly fast, is still not a fly key: nothing is flying the camera yet.
  assert.equal(command('Ctrl+Space', { ...flying, ctrlHeldMs: 5000 }), 'previewSegment');
});

test('Space rises once a fly key or the look button flies the camera', () => {
  const held = { ...flying, held: true };
  for (const chord of ['Space', 'Shift+Space', 'Ctrl+Space']) assert.deepEqual(route(chord, held), { hold: true }, chord);
});

test('a move key flies, and starts the free cam from another camera', () => {
  assert.deepEqual(route('KeyW', flying), { hold: true });
  assert.deepEqual(route('KeyW'), { hold: true, startFlying: true });
  assert.equal(route('KeyW', editing, { repeat: true }), null);
  assert.equal(route('KeyZ'), null, 'roll means nothing in first person');
  assert.deepEqual(route('KeyZ', flying), { hold: true });
  assert.equal(command('KeyR'), null);
  assert.equal(command('KeyR', flying), 'rollLevel');
});

test('Ctrl chords are commands unless Ctrl is flying', () => {
  assert.equal(command('Ctrl+KeyZ'), 'undo');
  assert.equal(command('Ctrl+Shift+KeyZ'), 'redo');
  assert.equal(command('Ctrl+KeyY', flying), 'redo');
  assert.equal(command('Ctrl+KeyS', flying), 'save');
  assert.equal(command('Ctrl+KeyK', flying), 'search');
  assert.deepEqual(route('Ctrl+KeyS', { ...flying, ctrlHeldMs: 400 }), { hold: true });
  assert.deepEqual(route('Ctrl+KeyZ', { ...flying, held: true }), { hold: true });
  assert.deepEqual(route('Ctrl+KeyA'), { swallow: true });
  assert.equal(route('Ctrl+KeyI'), null, 'a Ctrl chord never runs the plain key');
  assert.deepEqual(route('Ctrl+ControlLeft', flying), { hold: true, quiet: false });
  assert.equal(route('Shift+ShiftLeft', flying).quiet, true);
});

test('typing, dialogs and an empty editor keep their keys', () => {
  for (const state of [{ typing: true }, { enabled: false }]) {
    assert.equal(route('KeyK', state), null);
    assert.equal(route('Space', state), null);
    assert.equal(route('Ctrl+KeyZ', state), null);
    assert.equal(command('Ctrl+KeyS', state), 'save');
    assert.equal(command('F1', state), 'help');
  }
  for (const chord of ['KeyK', 'Ctrl+KeyS', 'Escape', 'Ctrl+KeyK']) assert.equal(route(chord, { dialog: 'other', drawer: true }), null, chord);
  assert.equal(command('Ctrl+KeyK', { dialog: 'search', typing: true }), 'search');
  assert.equal(route('Ctrl+KeyS', { dialog: 'search' }), null);
  assert.equal(route('KeyK', { screen: false }), null);
});

test('a focused menu or list keeps the playback keys it uses', () => {
  assert.equal(route('Space', { menu: true }), null);
  assert.equal(route('ArrowLeft', { select: true }), null);
  assert.equal(command('Space', { select: true }), 'play');
  assert.equal(command('KeyK', { menu: true }), 'addKey');
});

test('Esc gives up a drag first, then closes the drawer, and is otherwise left alone', () => {
  assert.equal(command('Escape', { dragging: true, drawer: true }), 'cancelDrag');
  assert.equal(command('Escape', { drawer: true }), 'closeDrawer');
  assert.equal(route('Escape'), null);
});

test('no key means two things', () => {
  const defaults = KEY_ACTIONS.flatMap(action => action.keys);
  assert.equal(new Set(defaults).size, defaults.length);
  for (const chord of Object.keys(EDITOR_CHORDS)) assert.ok(!defaults.includes(chord), `${chord} is also in the keymap`);
  assert.equal(chordOf(press('Ctrl+Shift+KeyZ')), 'Ctrl+Shift+KeyZ');
});

// ── The dispatcher ──

function keyboardWith(options = {}) {
  let clock = 0;
  const calls = [];
  const target = new EventTarget();
  const state = { flying: false, looking: false, enabled: true, ...options };
  const keyboard = createEditorKeyboard({ keymap, target, screen: () => true, enabled: () => state.enabled, flying: () => state.flying, looking: () => state.looking,
    startFlying: () => { state.flying = true; calls.push('startFlying'); }, dialog: () => null, now: () => clock });
  const record = id => detail => calls.push(detail.shift ? `${id}+shift` : id);
  keyboard.handle(Object.fromEntries([...KEY_ACTIONS.map(action => action.id).filter(id => !MOVE_AXES[id]), 'undo', 'redo', 'previewSegment', 'search', 'save']
    .map(id => [id, record(id)])));
  const send = (type, chord, extra) => {
    const event = Object.assign(new Event(type, { cancelable: true }), press(chord, extra));
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { keyboard, calls, state, down: (chord, extra) => send('keydown', chord, extra), up: chord => send('keyup', chord), wait: ms => { clock += ms; } };
}
const input = keyboard => {
  const { forward, right, up, roll, fast, slow } = keyboard.fly({}, false);
  return { forward, right, up, roll, fast, slow };
};
const still = { forward: 0, right: 0, up: 0, roll: 0, fast: false, slow: false };

test('Shift+Space plays from the playhead in the free cam instead of rising', () => {
  const { keyboard, calls, down, up } = keyboardWith({ flying: true });
  down('Shift+ShiftLeft');
  assert.equal(down('Shift+Space'), true);
  assert.deepEqual(calls, ['playCineHere+shift']);
  assert.deepEqual(input(keyboard), { ...still, fast: true });
  // With W down the same keys fly up, fast.
  down('Shift+KeyW');
  down('Shift+Space');
  assert.deepEqual(input(keyboard), { ...still, forward: 1, up: 1, fast: true });
  up('Shift+Space');
  up('KeyW');
  assert.deepEqual(calls, ['playCineHere+shift']);
  assert.deepEqual(input(keyboard), still, 'the keyup without Shift lets go of a Shift released elsewhere');
});

test('Ctrl+Space previews on the path and never pulls the camera off it', () => {
  const { keyboard, calls, down, wait } = keyboardWith({ flying: true });
  down('Ctrl+ControlLeft');
  wait(1000);
  assert.equal(keyboard.fly({}, true).up, 0, 'a bare Ctrl leaves the path alone');
  assert.equal(keyboard.fly({}, false).up, -1, 'and falls in the free cam once held');
  assert.equal(down('Ctrl+Space'), true);
  assert.deepEqual(calls, ['previewSegment']);
});

test('a middle click while Ctrl descends keys the camera and lets it go on falling', () => {
  const { keyboard, calls, down } = keyboardWith({ flying: true });
  down('KeyW');
  down('Ctrl+ControlLeft');
  assert.equal(keyboard.press({ code: 'MouseMiddle', shiftKey: false, altKey: false }), true);
  keyboard.release({ code: 'MouseMiddle', shiftKey: false, ctrlKey: true, altKey: false });
  assert.deepEqual(calls, ['addKey']);
  assert.deepEqual(input(keyboard), { ...still, forward: 1, up: -1 });
});

test('off the editor\'s screen a key press asks nothing and does nothing', () => {
  const never = () => { throw new Error('asked'); };
  const keyboard = createEditorKeyboard({ keymap, target: new EventTarget(), screen: () => false, enabled: never, flying: never, looking: never, dialog: never });
  assert.equal(keyboard.press(press('KeyK')), false);
});

test('commands run once per press, except the ones that repeat', () => {
  const { calls, down } = keyboardWith();
  down('KeyK');
  assert.equal(down('KeyK', { repeat: true }), true, 'a repeat is still taken from the browser');
  down('Shift+ArrowLeft');
  down('Shift+ArrowLeft', { repeat: true });
  assert.deepEqual(calls, ['addKey', 'stepBack+shift', 'stepBack+shift']);
});

test('a move key from first person starts the free cam and keeps flying', () => {
  const { keyboard, calls, down, up } = keyboardWith();
  down('KeyD');
  assert.deepEqual(calls, ['startFlying']);
  assert.equal(input(keyboard).right, 1);
  assert.equal(keyboard.idle, false);
  up('KeyD');
  assert.equal(keyboard.idle, true);
  down('KeyA');
  keyboard.reset();
  assert.deepEqual(input(keyboard), still);
});

test('a command has one owner', () => {
  const { keyboard } = keyboardWith();
  assert.throws(() => keyboard.handle({ play: () => {} }), /already registered/);
  assert.ok(keyboard.commands.includes('playCineHere'));
  // A key whose command nobody registered is left to the browser.
  assert.equal(keyboard.press(press('F1')), false);
});

test('Esc asks whoever is dragging', () => {
  const { keyboard, calls, down } = keyboardWith();
  let dragging = true;
  keyboard.provide({ dragging: () => dragging, drawer: () => false });
  keyboard.handle({ cancelDrag: () => { dragging = false; calls.push('cancelDrag'); } });
  assert.equal(down('Escape'), true);
  assert.equal(down('Escape'), false);
  assert.deepEqual(calls, ['cancelDrag']);
});

// ── Where playback stops ──

test('a preview\'s stop belongs to its own playback', () => {
  const stop = createReviewStop();
  assert.equal(stop.end(1, 10), 10);
  stop.set(4);
  assert.equal(stop.end(1, 10), 4);
  // A segment past the out mark plays to its end.
  assert.equal(stop.end(1, 2), 4);
  // Playing again after it, or anywhere past it, never stops there.
  assert.equal(stop.end(4, 10), 10);
  assert.equal(stop.end(6, 10), 10);
  stop.clear();
  assert.equal(stop.active, false);
  assert.equal(stop.end(1, 10), 10);
});

test('Play Cine from the playhead stops at the last key, or an out mark still ahead', () => {
  assert.equal(cineStop(1, 8, 10), 8);
  assert.equal(cineStop(1, 8, 5), 5);
  assert.equal(cineStop(6, 8, 5), 8);
});

test('flying fast or slowly keeps the plain keys', () => {
  const own = createKeymap({ getItem: () => null, setItem() {} });
  own.set('play', 1, 'Shift+KeyK');
  own.set('play', 0, 'Alt+KeyR');
  const on = (chord, state) => routeEditorKey(press(chord), state, own);
  const held = { ...flying, held: true };
  assert.deepEqual(on('Shift+KeyK', held), { command: 'addKey' });
  assert.deepEqual(on('Alt+KeyR', held), { command: 'rollLevel' });
  assert.deepEqual(on('Shift+KeyW', held), { hold: true });
  // With nothing else held the chord is the chord.
  assert.deepEqual(on('Shift+KeyK', flying), { command: 'play' });
  assert.deepEqual(on('Alt+KeyR', flying), { command: 'play' });
});
