// The replay editor's keyboard: one keydown and one keyup listener for the whole editor, and one ordered list of rules
// (routeEditorKey) that decides what a press does. Everything the editor can do from a key is a command that its owner registers
// with handle(); nothing else in the editor acts on a key at the document, so no result depends on which listener ran first.
//
// A control with the focus answers first (menus, tabs, the graph, the sun pad): it stops the event before it reaches the document.
// The keys themselves are the player's (editor-keys.mjs); the fixed chords below are not rebindable yet.
import { CTRL_FLIGHT_MS, ctrlChord, FLIGHT_MODIFIERS, isTypingTarget, KEY_ACTIONS, MOVE_AXES } from './editor-keys.mjs';

/** Shortcuts outside the keymap, by chord. `anywhere` ones work while you type and with no take on screen. */
export const EDITOR_CHORDS = Object.freeze({
  'Ctrl+KeyK': { command: 'search', anywhere: true },
  'Ctrl+KeyS': { command: 'save', anywhere: true },
  F1: { command: 'help', anywhere: true },
  'Ctrl+Space': { command: 'previewSegment' },
  'Alt+BracketLeft': { command: 'markIn' },
  'Alt+BracketRight': { command: 'markOut' },
});
/** Held down, these run again and again; every other command runs once per press. */
export const REPEATING_COMMANDS = new Set(['stepBack', 'stepForward', 'flySlower', 'flyFaster']);

const CONTROL_CODES = /^Control(Left|Right)$/;
const PLAYBACK_COMMANDS = new Set([...KEY_ACTIONS.filter(action => action.group === 'Playback').map(action => action.id), 'previewSegment']);
// Reset the roll only means something while the camera flies.
const FLYING_COMMANDS = new Set(['rollLevel']);

export function chordOf(event) {
  return `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.code}`;
}

/**
 * What a key press does, as { command }, { hold: true, startFlying } for a key the camera flies with, { swallow: true } for one
 * that must do nothing, or null to leave it alone. First match wins; the order is the point:
 *
 *   1  nothing while another dialog is open or the editor is not on screen
 *   2  Esc: gives up the drag in progress, ends clean playback, then closes the outliner drawer
 *   3  chords that work anywhere (search, save, help)
 *   4  nothing while typing, with the action search open or without a take
 *   5  Shift, Alt and Ctrl, held to fly
 *   6  Ctrl chords (undo, redo, preview, the keymap's own, Ctrl to descend) and Alt chords
 *   7  the fly keys, and Space once something else is flying
 *   8  the keymap: cameras, keys and playback
 *
 * `state`: screen, enabled, typing, dialog (null, 'search' or 'other'), menu and select (what has the focus), flying (the editor's
 * camera is on), held (a fly key or the look button is down), ctrlHeldMs, dragging, clean (only the picture is shown), drawer.
 */
export function routeEditorKey(event, state, keymap) {
  if (!state.screen || state.dialog === 'other') return null;
  const ctrl = event.ctrlKey || event.metaKey;
  const chord = ctrl ? ctrlChord(event.code, { flying: state.flying, ctrlHeldMs: state.ctrlHeldMs, held: state.held, shift: event.shiftKey,
    moveKeys: keymap.moveKeys(), bound: Boolean(keymap.actionFor(event)) }) : null;
  const searching = state.dialog === 'search';

  if (event.code === 'Escape' && !searching) {
    if (state.dragging) return { command: 'cancelDrag' };
    if (state.clean) return { command: 'leaveClean' };
    if (state.drawer) return { command: 'closeDrawer' };
  }

  const fixed = EDITOR_CHORDS[chordOf(event)];
  if (fixed?.anywhere && chord !== 'fly' && (!searching || fixed.command === 'search')) return { command: fixed.command };

  if (searching || state.typing || !state.enabled) return null;

  if (FLIGHT_MODIFIERS.test(event.code)) return { hold: true, quiet: !state.flying || event.code.startsWith('Shift') };

  if (ctrl) {
    if (chord === 'fly') return { hold: true };
    if (chord === 'undo' || chord === 'redo') return { command: chord };
    // A chord somebody bound (Ctrl+C) is that command and nothing else.
    const bound = !fixed && keymap.actionFor(event);
    if (bound) return state.menu ? null : { command: bound };
    if (chord === 'swallow') return { swallow: true };
  }
  if (fixed) return state.menu ? null : { command: fixed.command };
  if (ctrl) return null;

  // Shift flies fast and Alt slowly: with a fly key or the look button down, Shift+K is still K.
  const flies = state.flying && state.held && (event.shiftKey || event.altKey);
  const action = (flies && keymap.actionForCode(event.code)) || keymap.actionFor(event);
  const axis = action && MOVE_AXES[action];
  // Space plays and pauses, unless the camera is already flying: then it rises.
  if (event.code === 'Space' && state.flying && state.held) return { hold: true };
  if (axis) {
    if (state.flying) return { hold: true };
    // A move key in first person (or follow or wide) starts the free cam where the view is, so flying needs no setup.
    return axis[0] !== 'roll' && !event.repeat ? { hold: true, startFlying: true } : null;
  }
  if (!action || (FLYING_COMMANDS.has(action) && !state.flying)) return null;
  // A menu, a tab or a list keeps the keys it is worked with.
  if (PLAYBACK_COMMANDS.has(action) && (state.menu || (state.select && event.code.startsWith('Arrow')))) return null;
  return { command: action };
}

/**
 * Listens for the editor. The callbacks say what is going on: `screen()` the editor is showing, `enabled()` it has a take to edit,
 * `flying()` its own camera is on, `looking()` the look button is down, `startFlying()` turns the free cam on. Commands and the
 * two drag states come from handle() and provide().
 */
export function createEditorKeyboard({ keymap, screen, enabled, flying, looking = () => false, startFlying, now = () => performance.now(),
  target = globalThis.document, dialog = () => {
    const open = target?.querySelector?.('dialog[open]');
    return !open ? null : open.id === 'ed-palette' ? 'search' : 'other';
  } }) {
  const commands = new Map();
  const repeating = new Set(REPEATING_COMMANDS);
  const states = { dragging: () => false, clean: () => false, drawer: () => false };
  const down = new Set();
  // When Ctrl went down, or null: Ctrl falls, but Ctrl+Z means undo.
  let ctrlSince = null;

  // Something other than the modifiers is flying the camera.
  function held() {
    if (looking()) return true;
    for (const code of down) if (!FLIGHT_MODIFIERS.test(code)) return true;
    return false;
  }
  // A modifier released while the window had no focus never sends its keyup: the flags on any key press set it right. A mouse
  // press leaves Ctrl out (it is no chord), so keying with a middle click while Ctrl descends does not let go of Ctrl.
  function syncModifiers(event) {
    for (const code of down) {
      if ((event.shiftKey === false && code.startsWith('Shift')) || (event.ctrlKey === false && code.startsWith('Control')) || (event.altKey === false && code.startsWith('Alt'))) down.delete(code);
    }
    if (!down.has('ControlLeft') && !down.has('ControlRight')) ctrlSince = null;
  }

  /** Runs what a press does. Returns whether the editor used it, so the caller can cancel the browser's own action. */
  function press(event) {
    // Every key of the game comes by here too: off the editor's screen nothing below matters.
    if (!screen()) return false;
    const element = event.target;
    const state = { screen: true, enabled: enabled(), typing: isTypingTarget(element), dialog: dialog(), flying: flying(), held: held(),
      menu: Boolean(element?.closest?.('.ed-menu, .ed-menu-button, [role=tab]')), select: element?.tagName === 'SELECT',
      dragging: states.dragging(), clean: states.clean(), drawer: states.drawer(), ctrlHeldMs: 0 };
    if (state.enabled && !state.typing && !state.dialog) syncModifiers(event);
    state.ctrlHeldMs = ctrlSince === null ? 0 : now() - ctrlSince;
    const route = routeEditorKey(event, state, keymap);
    if (!route) return false;
    if (route.hold) {
      if (CONTROL_CODES.test(event.code)) ctrlSince ??= now();
      if (route.startFlying) startFlying();
      down.add(event.code);
      return !route.quiet;
    }
    if (route.swallow) return true;
    const run = commands.get(route.command);
    if (!run) return false;
    // A button the mouse left focused would take Space and Enter as a click of its own.
    if (PLAYBACK_COMMANDS.has(route.command) && element?.tagName === 'BUTTON') element.blur();
    if (!event.repeat || repeating.has(route.command)) run({ shift: Boolean(event.shiftKey), repeat: Boolean(event.repeat) });
    return true;
  }
  function release(event) {
    down.delete(event.code);
    syncModifiers(event);
  }
  function reset() {
    down.clear();
    ctrlSince = null;
  }

  const onKeyDown = event => { if (press(event)) event.preventDefault(); };
  target?.addEventListener('keydown', onKeyDown);
  target?.addEventListener('keyup', release);

  return {
    /** Registers commands: { id: ({ shift, repeat }) => void }. A command has one owner. `repeat`: they run on while the key is held. */
    handle(owned, { repeat = false } = {}) {
      for (const [id, run] of Object.entries(owned)) {
        if (commands.has(id)) throw new Error(`The editor command "${id}" is already registered.`);
        commands.set(id, run);
        if (repeat) repeating.add(id);
      }
    },
    /** Says when Esc has something to do: `dragging` (cancelDrag), `clean` (leaveClean) and `drawer` (closeDrawer). */
    provide(callbacks) { Object.assign(states, callbacks); },
    press,
    release,
    reset,
    get commands() { return [...commands.keys()]; },
    /** Runs a command the way its key does. False when nobody owns it. */
    run(id, held = {}) { const run = commands.get(id); run?.({ shift: false, repeat: false, ...held }); return Boolean(run); },
    get idle() { return down.size === 0; },
    /**
     * Adds the held keys to a fly input ({ forward, right, up, roll, fast, slow }). On the camera path a bare Ctrl never pulls
     * the camera off it (`onPath`); elsewhere it descends once it is clearly held rather than the start of a shortcut.
     */
    fly(input, onPath = false) {
      input.forward = input.right = input.up = input.roll = 0;
      input.fast = down.has('ShiftLeft') || down.has('ShiftRight');
      input.slow = down.has('AltLeft') || down.has('AltRight');
      if (!down.size) return input;
      const moves = keymap.moveKeys();
      const ctrlFalls = ctrlSince !== null && (held() || (!onPath && now() - ctrlSince > CTRL_FLIGHT_MS));
      for (const code of down) {
        const control = CONTROL_CODES.test(code);
        if (control && !ctrlFalls) continue;
        // Space rises and Ctrl falls whatever the keys are bound to.
        const binding = moves[code];
        if (binding) input[binding[0]] += binding[1];
        else if (code === 'Space') input.up += 1;
        else if (control) input.up -= 1;
      }
      for (const axis of ['forward', 'right', 'up', 'roll']) input[axis] = Math.max(-1, Math.min(1, input[axis]));
      return input;
    },
    dispose() {
      target?.removeEventListener('keydown', onKeyDown);
      target?.removeEventListener('keyup', release);
      reset();
    },
  };
}
