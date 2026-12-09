// The replay editor's keyboard shortcuts. Every action has up to two keys; the defaults live here and the player's own
// choices (Settings > Keys) are kept in localStorage. A key is a KeyboardEvent.code, optionally behind "Shift+".

export const KEY_GROUPS = ['Playback', 'Cameras', 'Flying'];

export const KEY_ACTIONS = [
  { id: 'play', group: 'Playback', label: 'Play or pause', keys: ['Space', 'KeyN'] },
  { id: 'playCine', group: 'Playback', label: 'Play Cine from the start', keys: ['F3'] },
  { id: 'stepBack', group: 'Playback', label: 'Step back (Shift: 1 s)', keys: ['ArrowLeft'] },
  { id: 'stepForward', group: 'Playback', label: 'Step forward (Shift: 1 s)', keys: ['ArrowRight'] },
  { id: 'toIn', group: 'Playback', label: 'Go to the in mark', keys: ['Home'] },
  { id: 'toOut', group: 'Playback', label: 'Go to the out mark', keys: ['End'] },
  { id: 'markIn', group: 'Playback', label: 'Mark in', keys: ['KeyI'] },
  { id: 'markOut', group: 'Playback', label: 'Mark out', keys: ['KeyO'] },
  { id: 'markKills', group: 'Playback', label: 'Mark around the kills', keys: ['KeyM'] },
  { id: 'highlightPrev', group: 'Playback', label: 'Previous highlight or kill', keys: ['BracketLeft'] },
  { id: 'highlightNext', group: 'Playback', label: 'Next highlight or kill', keys: ['BracketRight'] },
  { id: 'fullView', group: 'Playback', label: 'Full view', keys: ['KeyF'] },
  { id: 'cameraPov', group: 'Cameras', label: 'First person camera', keys: ['Digit1'] },
  { id: 'cameraFollow', group: 'Cameras', label: 'Follow camera', keys: ['Digit2'] },
  { id: 'cameraWide', group: 'Cameras', label: 'Wide camera', keys: ['Digit3'] },
  { id: 'cameraFree', group: 'Cameras', label: 'Free cam', keys: ['Digit4'] },
  { id: 'cameraPath', group: 'Cameras', label: 'Camera path', keys: ['Digit5'] },
  { id: 'cameraCuts', group: 'Cameras', label: 'Cuts', keys: ['Digit6'] },
  { id: 'filmCamera', group: 'Cameras', label: 'Your camera or the film’s', keys: ['KeyV'] },
  { id: 'addKey', group: 'Cameras', label: 'Key the camera at the playhead', keys: ['KeyK'] },
  { id: 'addSpeedKey', group: 'Cameras', label: 'Add a speed key at the playhead', keys: ['Shift+KeyK'] },
  { id: 'deleteKey', group: 'Cameras', label: 'Delete the key at the playhead', keys: ['Delete'] },
  { id: 'keyPrev', group: 'Cameras', label: 'Previous camera key', keys: ['Comma'] },
  { id: 'keyNext', group: 'Cameras', label: 'Next camera key', keys: ['Period'] },
  { id: 'flyForward', group: 'Flying', label: 'Fly forward', keys: ['KeyW'] },
  { id: 'flyBack', group: 'Flying', label: 'Fly back', keys: ['KeyS'] },
  { id: 'flyLeft', group: 'Flying', label: 'Fly left', keys: ['KeyA'] },
  { id: 'flyRight', group: 'Flying', label: 'Fly right', keys: ['KeyD'] },
  { id: 'flyUp', group: 'Flying', label: 'Fly up', keys: ['KeyE'] },
  { id: 'flyDown', group: 'Flying', label: 'Fly down', keys: ['KeyQ'] },
  { id: 'rollLeft', group: 'Flying', label: 'Roll left', keys: ['KeyZ'] },
  { id: 'rollRight', group: 'Flying', label: 'Roll right', keys: ['KeyC'] },
  { id: 'rollLevel', group: 'Flying', label: 'Level the camera', keys: ['KeyR'] },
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
};

/** A key's short name for display, "Shift+KeyK" -> "Shift+K". */
export function keyName(spec) {
  if (!spec) return '';
  const shift = spec.startsWith('Shift+');
  const code = shift ? spec.slice(6) : spec;
  const name = NAMES[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
  return shift ? `Shift+${name}` : name;
}

/** The binding for a key press, or null for a bare modifier and Escape (which cancels). */
export function specFor(event) {
  if (!event?.code || MODIFIER_CODES.test(event.code) || event.code === 'Escape') return null;
  return event.shiftKey ? `Shift+${event.code}` : event.code;
}

const ids = new Set(KEY_ACTIONS.map(action => action.id));
const defaults = () => Object.fromEntries(KEY_ACTIONS.map(action => [action.id, [action.keys[0] ?? null, action.keys[1] ?? null]]));
const validSpec = value => typeof value === 'string' && /^(Shift\+)?[A-Za-z0-9]{1,24}$/.test(value);

/** Stored bindings merged over the defaults; anything malformed falls back to the default. */
export function normalizeBindings(stored) {
  const result = defaults();
  if (!stored || typeof stored !== 'object') return result;
  for (const [id, value] of Object.entries(stored)) {
    if (!ids.has(id) || !Array.isArray(value)) continue;
    result[id] = [0, 1].map(slot => value[slot] === null ? null : validSpec(value[slot]) ? value[slot] : result[id][slot]);
  }
  return result;
}

/**
 * The keymap. `storage` only needs getItem and setItem; without it nothing is kept. Binding a key that another
 * action already has takes it from that action, so a key never does two things.
 */
export function createKeymap(storage = globalThis.localStorage, name = 'ed-keys') {
  let bindings;
  try { bindings = normalizeBindings(JSON.parse(storage?.getItem(name))); } catch { bindings = defaults(); }
  let version = 0;
  let lookup = null;
  const listeners = new Set();
  const save = () => {
    version++;
    lookup = null;
    try { storage?.setItem(name, JSON.stringify(bindings)); } catch { /* storage may be unavailable */ }
    for (const listener of listeners) listener();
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
    keys: id => [...(bindings[id] ?? [null, null])],
    /** The action a key press runs. Shift falls back to the plain key, so Shift+Arrow still steps by a second. */
    actionFor(event) {
      const spec = specFor(event);
      if (!spec) return null;
      return table().get(spec) ?? (event.shiftKey ? table().get(event.code) ?? null : null);
    },
    /** The action bound to a plain key code, for the keys held while flying. */
    actionForCode: code => table().get(code) ?? null,
    /** Every key code bound to the flying actions, as { code: [axis, sign] }. */
    moveKeys() {
      const keys = {};
      for (const [id, [axis, sign]] of Object.entries(MOVE_AXES)) for (const spec of bindings[id]) if (spec && !spec.startsWith('Shift+')) keys[spec] = [axis, sign];
      return keys;
    },
    set(id, slot, spec) {
      if (!ids.has(id) || (slot !== 0 && slot !== 1) || (spec !== null && !validSpec(spec))) return false;
      if (spec) for (const [other, specs] of Object.entries(bindings)) {
        for (const [index, existing] of specs.entries()) if (existing === spec && !(other === id && index === slot)) specs[index] = null;
      }
      bindings[id][slot] = spec;
      save();
      return true;
    },
    reset(id) {
      bindings = id ? { ...bindings, [id]: defaults()[id] } : defaults();
      save();
    },
  };
}

export const keymap = createKeymap();
