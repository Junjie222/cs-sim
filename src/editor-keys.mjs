// The replay editor's keyboard shortcuts. Every action has up to two keys; the defaults live here and the player's own
// choices (Settings > Keys) are kept in localStorage. A key is a KeyboardEvent.code, optionally behind "Shift+"; the middle
// and side mouse buttons bind as the codes MouseMiddle, MouseBack and MouseForward.

export const KEY_GROUPS = ['Playback', 'Cameras', 'Flying'];

export const KEY_ACTIONS = [
  { id: 'play', group: 'Playback', label: 'Play or pause', keys: ['Space', 'KeyN'] },
  { id: 'playCine', group: 'Playback', label: 'Play Cine from its first camera key', keys: ['F3'] },
  { id: 'playCineHere', group: 'Playback', label: 'Play Cine from the playhead', keys: ['Shift+Space'] },
  { id: 'stepBack', group: 'Playback', label: 'Step back (Shift: 1 s)', keys: ['ArrowLeft'] },
  { id: 'stepForward', group: 'Playback', label: 'Step forward (Shift: 1 s)', keys: ['ArrowRight'] },
  { id: 'toIn', group: 'Playback', label: 'Go to the in mark', keys: ['Home'] },
  { id: 'toOut', group: 'Playback', label: 'Go to the out mark', keys: ['End'] },
  { id: 'markIn', group: 'Playback', label: 'Mark in', keys: ['KeyI'] },
  { id: 'markOut', group: 'Playback', label: 'Mark out', keys: ['KeyO'] },
  { id: 'markKills', group: 'Playback', label: 'Mark around the kills', keys: ['KeyM'] },
  { id: 'markCine', group: 'Playback', label: 'Mark the camera keys (render just the camera path)', keys: ['KeyJ'] },
  { id: 'highlightPrev', group: 'Playback', label: 'Previous highlight or kill', keys: ['BracketLeft'] },
  { id: 'highlightNext', group: 'Playback', label: 'Next highlight or kill', keys: ['BracketRight'] },
  { id: 'graph', group: 'Playback', label: 'Graph Editor', keys: ['Shift+F3'] },
  { id: 'cameraPov', group: 'Cameras', label: 'First person camera', keys: ['Digit1'] },
  { id: 'cameraFree', group: 'Cameras', label: 'Free cam', keys: ['Digit2'] },
  { id: 'cameraFollow', group: 'Cameras', label: 'Follow camera', keys: ['Digit3'] },
  { id: 'cameraWide', group: 'Cameras', label: 'Wide camera', keys: ['Digit4'] },
  { id: 'cameraPath', group: 'Cameras', label: 'Camera path', keys: ['Digit5'] },
  { id: 'filmCamera', group: 'Cameras', label: 'Your camera or the film’s', keys: ['KeyV'] },
  { id: 'addKey', group: 'Cameras', label: 'Key the camera at the playhead', keys: ['KeyK', 'MouseMiddle'] },
  { id: 'deleteKey', group: 'Cameras', label: 'Delete the key at the playhead', keys: ['Delete'] },
  { id: 'keyPrev', group: 'Cameras', label: 'Previous camera key', keys: ['Comma'] },
  { id: 'keyNext', group: 'Cameras', label: 'Next camera key', keys: ['Period'] },
  { id: 'flyForward', group: 'Flying', label: 'Fly forward', keys: ['KeyW'] },
  { id: 'flyBack', group: 'Flying', label: 'Fly back', keys: ['KeyS'] },
  { id: 'flyLeft', group: 'Flying', label: 'Fly left', keys: ['KeyA'] },
  { id: 'flyRight', group: 'Flying', label: 'Fly right', keys: ['KeyD'] },
  { id: 'flyUp', group: 'Flying', label: 'Fly up (Space also rises)', keys: ['KeyE'] },
  { id: 'flyDown', group: 'Flying', label: 'Fly down (Ctrl also falls)', keys: ['KeyQ'] },
  { id: 'rollLeft', group: 'Flying', label: 'Roll left', keys: ['KeyZ'] },
  { id: 'rollRight', group: 'Flying', label: 'Roll right', keys: ['KeyC'] },
  { id: 'rollLevel', group: 'Flying', label: 'Level the camera', keys: ['KeyR'] },
  { id: 'flySlower', group: 'Flying', label: 'Fly slower', keys: ['Minus'] },
  { id: 'flyFaster', group: 'Flying', label: 'Fly faster', keys: ['Equal'] },
];

// What each flying action does to the free camera: an input axis and its sign.
export const MOVE_AXES = {
  flyForward: ['forward', 1], flyBack: ['forward', -1], flyRight: ['right', 1], flyLeft: ['right', -1],
  flyUp: ['up', 1], flyDown: ['up', -1], rollLeft: ['roll', 1], rollRight: ['roll', -1],
};

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$|^(CapsLock|ContextMenu)$/;
const NAMES = {
  Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Comma: ',', Period: '.',
  BracketLeft: '[', BracketRight: ']', Backquote: '`', Minus: '-', Equal: '=', Semicolon: ';', Quote: '\'', Slash: '/',
  Backslash: '\\', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn', Escape: 'Esc',
  MouseMiddle: 'Middle mouse', MouseBack: 'Mouse 4', MouseForward: 'Mouse 5',
};

/** The bindable mouse buttons (MouseEvent.button -> code). Left and right stay the editor's own: select, and look while flying. */
export const MOUSE_BUTTON_CODES = Object.freeze({ 1: 'MouseMiddle', 3: 'MouseBack', 4: 'MouseForward' });
/** The key code a mouse press binds as, or null for a button that is not bindable. */
export const mouseButtonCode = event => MOUSE_BUTTON_CODES[event?.button] ?? null;

/** A key's short name for display, "Shift+KeyK" -> "Shift+K". */
export function keyName(spec) {
  if (!spec) return '';
  const at = spec.lastIndexOf('+') + 1;
  const code = spec.slice(at);
  return spec.slice(0, at) + (NAMES[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num '));
}

/** The binding for a key press ("Ctrl+Shift+KeyK"), or null for a bare modifier and Escape (which cancels). */
export function specFor(event) {
  if (!event?.code || MODIFIER_CODES.test(event.code) || event.code === 'Escape') return null;
  return `${event.ctrlKey || event.metaKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.code}`;
}
/** Chords the editor keeps for itself (undo, redo, save, search and the two fixed ones): a key set to one would never run. */
export const RESERVED = new Set(['Ctrl+KeyZ', 'Ctrl+Shift+KeyZ', 'Ctrl+KeyY', 'Ctrl+KeyS', 'Ctrl+KeyK', 'Ctrl+Space', 'F1', 'Alt+BracketLeft', 'Alt+BracketRight']);

/**
 * What a key press means while Settings > Keys waits for a new key: Esc cancels, Backspace or Delete take the key away,
 * a bare modifier keeps waiting (it may be the start of Shift+K) and anything else is the new binding.
 */
export function captureAction(event) {
  if (!event?.code && Number.isInteger(event?.button)) {
    const code = mouseButtonCode(event);
    return code ? { type: 'bind', spec: event.shiftKey ? `Shift+${code}` : code } : { type: 'wait' };
  }
  if (event?.code === 'Escape') return { type: 'cancel' };
  if (event?.code === 'Backspace' || event?.code === 'Delete') return { type: 'clear' };
  const spec = specFor(event);
  return spec ? { type: 'bind', spec } : { type: 'wait' };
}

/** Fields where typing is typing, so the editor's shortcuts stay out. Buttons, sliders, checkboxes and dropdowns are not. */
const TEXT_INPUT_TYPES = /^(text|search|number|email|url|tel|password|date|time|datetime-local|month|week)$/;
export function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  return target.tagName === 'INPUT' && TEXT_INPUT_TYPES.test(target.type ?? 'text');
}

/** Keys the free cam reads while they are held besides the moves: Shift is fast, Alt is slow, Ctrl falls. */
export const FLIGHT_MODIFIERS = /^(Shift|Alt|Control)(Left|Right)$/;
/** Ctrl held this long before another key means the player is flying with it, not chording. */
export const CTRL_FLIGHT_MS = 220;

const COMMAND_KEYS = new Set(['KeyZ', 'KeyY', 'KeyS', 'KeyA']);
/**
 * What a Ctrl (or Cmd) chord does while the editor has the keyboard. In the free cam Ctrl descends, so Ctrl with a fly key
 * flies. The keys that are also commands (Ctrl+Z undo, Ctrl+Y redo, Ctrl+S save, Ctrl+A select all) only fly once Ctrl has been
 * held past CTRL_FLIGHT_MS or another fly key or the look button is already down; a quick tap of them is the command.
 * Ctrl+Space previews the selected keys, so Space only flies with Ctrl while something else is already flying.
 * Ctrl+A never selects the page. `bound`: the keymap has a command on this chord, so it is one of those keys too.
 * Returns 'undo', 'redo', 'fly', 'swallow' or null (leave the chord alone).
 */
export function ctrlChord(code, { flying = false, ctrlHeldMs = 0, held = false, shift = false, moveKeys = {}, bound = false } = {}) {
  const flies = flying && (code === 'Space' ? held : Boolean(moveKeys[code]) && (!(bound || COMMAND_KEYS.has(code)) || ctrlHeldMs > CTRL_FLIGHT_MS || held));
  if ((code === 'KeyZ' || code === 'KeyY') && !flies) return code === 'KeyY' || shift ? 'redo' : 'undo';
  if (flies) return 'fly';
  return code === 'KeyA' ? 'swallow' : null;
}

const defaults = (actions = KEY_ACTIONS) => Object.fromEntries(actions.map(action => [action.id, [action.keys?.[0] ?? null, action.keys?.[1] ?? null]]));
const validSpec = value => typeof value === 'string' && /^(Ctrl\+)?(Alt\+)?(Shift\+)?[A-Za-z0-9]{1,24}$/.test(value) && !RESERVED.has(value);

/**
 * Bindings (id -> [first, second]) merged over the defaults; anything malformed falls back to the default. A key the player
 * chose wins over a default another action has, so a new default never takes a key somebody uses.
 */
export function normalizeBindings(stored, actions = KEY_ACTIONS) {
  const result = defaults(actions);
  const ids = Object.keys(result);
  if (!stored || typeof stored !== 'object') return result;
  const chosen = [];
  for (const [id, value] of Object.entries(stored)) {
    if (!ids.includes(id) || !Array.isArray(value)) continue;
    result[id] = [0, 1].map(slot => value[slot] === null ? null : validSpec(value[slot]) ? value[slot] : result[id][slot]);
    chosen.push(id);
  }
  const taken = new Set(chosen.flatMap(id => result[id].filter(Boolean)));
  for (const id of ids) if (!chosen.includes(id)) result[id] = result[id].map(spec => spec && taken.has(spec) ? null : spec);
  return result;
}

/** What is kept: the format version and only the actions whose keys differ from the defaults, so changed defaults reach everyone. */
export const KEYS_FORMAT = 2;
export function storedBindings(bindings, actions = KEY_ACTIONS) {
  const base = defaults(actions);
  const keys = {};
  for (const { id } of actions) if (bindings[id].some((spec, slot) => spec !== base[id][slot])) keys[id] = bindings[id];
  return { v: KEYS_FORMAT, keys };
}
/** The bindings inside a stored value, or null for an older format (which kept every key and so froze the defaults). */
export const readStoredBindings = stored => stored?.v === KEYS_FORMAT && stored.keys && typeof stored.keys === 'object' ? stored.keys : null;

/**
 * The keymap. `storage` only needs getItem and setItem; without it nothing is kept. Binding a key that another
 * action already has takes it from that action, so a key never does two things.
 */
export function createKeymap(storage = globalThis.localStorage, name = 'ed-keys') {
  const actions = [...KEY_ACTIONS];
  const groups = [...KEY_GROUPS];
  let stored = null;
  try { stored = readStoredBindings(JSON.parse(storage?.getItem(name))); } catch { /* nothing kept, or not ours */ }
  let bindings = normalizeBindings(stored, actions);
  let version = 0;
  let lookup = null;
  let moves = null;
  const listeners = new Set();
  const has = id => Object.hasOwn(bindings, id);
  const changed = () => {
    version++;
    lookup = moves = null;
    for (const listener of listeners) listener();
  };
  const save = () => {
    // A key of an action that is not registered in this build is kept for when it is.
    const others = Object.fromEntries(Object.entries(stored ?? {}).filter(([id]) => !has(id)));
    const kept = storedBindings(bindings, actions);
    stored = { ...others, ...kept.keys };
    try { storage?.setItem(name, JSON.stringify({ ...kept, keys: stored })); } catch { /* storage may be unavailable */ }
    changed();
  };
  function table() {
    if (lookup) return lookup;
    lookup = new Map();
    for (const [id, specs] of Object.entries(bindings)) for (const spec of specs) if (spec && !lookup.has(spec)) lookup.set(spec, id);
    return lookup;
  }
  return {
    get version() { return version; },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /** Every action with its default keys, and the groups in the order Settings > Keys lists them. */
    get actions() { return actions; },
    get groups() { return groups; },
    /**
     * Adds actions ({ id, group, label, keys }) that are not built in (editor-registry.mjs). The player's own keys for them come
     * back. One that was added before (an editor built again) stays as it is.
     */
    extend(rows) {
      if (rows.some(row => KEY_ACTIONS.some(action => action.id === row.id))) throw new Error('A built-in key action cannot be registered again.');
      const added = rows.filter(row => !has(row.id));
      if (!added.length) return;
      for (const action of added) {
        actions.push(action);
        bindings[action.id] = [null, null];
        if (!groups.includes(action.group)) groups.push(action.group);
      }
      bindings = normalizeBindings({ ...storedBindings(bindings, actions.slice(0, actions.length - added.length)).keys, ...stored }, actions);
      changed();
    },
    keys: id => [...(bindings[id] ?? [null, null])],
    /** The action that has this key now, or null. */
    owner: spec => table().get(spec) ?? null,
    /** Whether the player gave an action other keys than its own. */
    isChanged: id => has(id) && defaults(actions)[id].some((spec, slot) => spec !== bindings[id][slot]),
    /**
     * The action a key press runs. Shift falls back to the plain key, so Shift+Arrow still steps by a second, and so does Alt,
     * which flies slowly. A Ctrl chord is only ever itself.
     */
    actionFor(event) {
      const spec = specFor(event);
      if (!spec) return null;
      const exact = table().get(spec);
      if (exact || event.ctrlKey || event.metaKey) return exact ?? null;
      return (event.altKey && event.shiftKey ? table().get(`Shift+${event.code}`) : null) ?? (event.shiftKey || event.altKey ? table().get(event.code) ?? null : null);
    },
    /** The action bound to a plain key code, for the keys held while flying. */
    actionForCode: code => table().get(code) ?? null,
    /** Every key code bound to the flying actions, as { code: [axis, sign] }. Read each frame while flying, so it is kept. */
    moveKeys() {
      if (moves) return moves;
      moves = {};
      for (const [id, [axis, sign]] of Object.entries(MOVE_AXES)) for (const spec of bindings[id]) if (spec && !spec.includes('+')) moves[spec] = [axis, sign];
      return moves;
    },
    set(id, slot, spec) {
      if (!has(id) || (slot !== 0 && slot !== 1) || (spec !== null && !validSpec(spec))) return false;
      if (spec) for (const [other, specs] of Object.entries(bindings)) {
        for (const [index, existing] of specs.entries()) if (existing === spec && !(other === id && index === slot)) specs[index] = null;
      }
      bindings[id][slot] = spec;
      save();
      return true;
    },
    reset(id) {
      if (!id) { bindings = defaults(actions); return save(); }
      if (!has(id)) return;
      // Its own keys come back to it, away from whatever took them.
      const own = defaults(actions)[id];
      for (const [other, specs] of Object.entries(bindings)) if (other !== id) for (const [slot, spec] of specs.entries()) if (spec && own.includes(spec)) specs[slot] = null;
      bindings[id] = own;
      save();
    },
  };
}

export const keymap = createKeymap();
