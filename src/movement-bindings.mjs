const defaults = Object.freeze({
  forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: 'Control', walk: 'ShiftLeft',
  jumpbug: 'KeyQ', edgebug: 'Mouse5', edgejump: 'AltLeft', inspect: 'KeyF', noclip: 'KeyZ', aimToggle: 'KeyV', pixelSurf: 'KeyX',
});
const actions = Object.keys(defaults);
const mouseInputs = ['MouseLeft', 'MouseMiddle', 'MouseRight', 'Mouse4', 'Mouse5'];
const pointerInputs = new Set([...mouseInputs, 'WheelUp', 'WheelDown']);

const fixedKeys = new Set([
  'Escape', 'Tab', 'Enter', 'KeyR', 'KeyB', 'Digit1', 'Digit2', 'Digit3', 'F9',
  'Unidentified', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'Power', 'WakeUp',
]);

const keyLabels = {
  Control: 'Ctrl', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', AltLeft: 'Left Alt', AltRight: 'Right Alt',
  ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow',
  MouseLeft: 'Left mouse', MouseMiddle: 'Middle mouse', MouseRight: 'Right mouse',
  Mouse4: 'Mouse 4', Mouse5: 'Mouse 5', WheelUp: 'Wheel up', WheelDown: 'Wheel down',
};

function isValidCode(code) {
  if (typeof code !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(code) || fixedKeys.has(code)) return false;
  if (/^(Mouse|Wheel)/.test(code) && !pointerInputs.has(code)) return false;
  return true;
}

export function bindingKeys(binding) {
  if (typeof binding === 'string') return binding ? [binding] : [];
  if (Array.isArray(binding)) return binding.filter(code => typeof code === 'string' && code).slice(0, 2);
  return [];
}

function packBinding(keys) {
  const unique = [];
  for (const code of keys) {
    if (isValidCode(code) && !unique.includes(code)) unique.push(code);
    if (unique.length === 2) break;
  }
  if (!unique.length) return null;
  return unique.length === 1 ? unique[0] : unique;
}

export function mouseButtonInput(button) {
  return Number.isInteger(button) ? mouseInputs[button] ?? null : null;
}

export function wheelInput(deltaY) {
  if (!Number.isFinite(deltaY)) return null;
  if (deltaY < 0) return 'WheelUp';
  if (deltaY > 0) return 'WheelDown';
  return null;
}

function singleKeyMatches(bound, code) {
  return bound === code || (bound === 'Control' && (code === 'ControlLeft' || code === 'ControlRight'));
}

export function matchesMovementKey(binding, code) {
  return bindingKeys(binding).some(bound => singleKeyMatches(bound, code));
}

export function movementKeyPressed(keys, binding, pulses) {
  for (const bound of bindingKeys(binding)) {
    if (bound === 'Control') {
      if (keys.has('ControlLeft') || keys.has('ControlRight') || Boolean(pulses?.has('ControlLeft') || pulses?.has('ControlRight'))) {
        return true;
      }
    } else if (keys.has(bound) || Boolean(pulses?.has(bound))) {
      return true;
    }
  }
  return false;
}

const NULLING_ACTIONS = Object.freeze(['forward', 'backward', 'left', 'right']);

export function createNullingState() {
  return { seq: 0, order: new Map() };
}

export function noteNullingPress(state, bindings, code) {
  if (!state || !bindings || !code) return;
  for (const action of NULLING_ACTIONS) {
    if (matchesMovementKey(bindings[action], code)) {
      state.order.set(action, ++state.seq);
    }
  }
}

export function resolveNulledAxis(posHeld, negHeld, nulling, state, posAction, negAction) {
  if (posHeld && !negHeld) return 1;
  if (negHeld && !posHeld) return -1;
  if (!posHeld && !negHeld) return 0;
  if (!nulling || !state) return 0;
  const posOrd = state.order.get(posAction) ?? 0;
  const negOrd = state.order.get(negAction) ?? 0;
  if (posOrd === negOrd) return 0;
  return posOrd > negOrd ? 1 : -1;
}

export function movementActionsForInput(bindings, input) {
  return actions.filter(action => matchesMovementKey(bindings[action], input));
}

export function movementActionForInput(bindings, input) {
  return actions.find(action => matchesMovementKey(bindings[action], input));
}

export function movementKeyLabel(code) {
  if (!code) return '+';
  if (Object.hasOwn(keyLabels, code)) return keyLabels[code];
  return code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ').replace(/([a-z])([A-Z])/g, '$1 $2');
}

/**
 * Bind a key to an action's primary (slot 0) or alternate (slot 1) bind slot.
 * Multiple actions are allowed to share the same physical button (e.g. Edgebug + Edgejump
 * on Mouse5, or Jump + Edgejump on Space), and each action can hold up to 2 keys.
 */
export function rebindMovementKey(bindings, action, code, { slot = 0 } = {}) {
  if (!Object.hasOwn(defaults, action)) return null;
  const current = bindingKeys(bindings[action]);
  if (code === null) {
    // Allow clearing the alternate bind slot (slot 1) cleanly.
    if (slot !== 1 || current.length < 2) return null;
    return { bindings: { ...bindings, [action]: current[0] }, sharedWith: [] };
  }
  if (!isValidCode(code)) return null;
  const nextKeys = [...current];
  if (slot === 1) {
    if (nextKeys.length === 0) nextKeys.push(code);
    else if (singleKeyMatches(nextKeys[0], code)) nextKeys.length = 1;
    else nextKeys[1] = code;
  } else {
    nextKeys[0] = code;
    if (nextKeys.length > 1 && singleKeyMatches(nextKeys[1], code)) nextKeys.length = 1;
  }
  const packed = packBinding(nextKeys);
  if (!packed) return null;
  const sharedWith = actions.filter(other => other !== action &&
    (matchesMovementKey(bindings[other], code) || bindingKeys(bindings[other]).some(k => singleKeyMatches(code, k))));
  return { bindings: { ...bindings, [action]: packed }, sharedWith };
}

export function loadMovementBindings(stored = {}, initial = defaults) {
  const bindings = { ...initial };
  for (const action of actions) {
    const raw = stored?.[action];
    if (typeof raw === 'string') {
      if (isValidCode(raw)) bindings[action] = raw;
    } else if (Array.isArray(raw)) {
      const packed = packBinding(raw);
      if (packed) bindings[action] = packed;
    }
  }
  // Existing profiles may already use the new shortcut for another action.
  if (stored?.aimToggle === null || (stored?.aimToggle === undefined &&
      actions.some(other => other !== 'aimToggle' && matchesMovementKey(bindings[other], bindings.aimToggle)))) {
    bindings.aimToggle = null;
  }
  return bindings;
}
