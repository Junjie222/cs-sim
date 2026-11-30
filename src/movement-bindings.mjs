const defaults = Object.freeze({
  forward: 'KeyW', backward: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: 'Control', walk: 'ShiftLeft',
  jumpbug: 'KeyQ', edgebug: 'Mouse5', edgejump: 'AltLeft', inspect: 'KeyF', noclip: 'KeyV', pixelSurf: 'KeyX',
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

export function mouseButtonInput(button) {
  return Number.isInteger(button) ? mouseInputs[button] ?? null : null;
}

export function wheelInput(deltaY) {
  if (!Number.isFinite(deltaY)) return null;
  if (deltaY < 0) return 'WheelUp';
  if (deltaY > 0) return 'WheelDown';
  return null;
}

export function matchesMovementKey(binding, code) {
  return binding === code || (binding === 'Control' && (code === 'ControlLeft' || code === 'ControlRight'));
}

export function movementKeyPressed(keys, binding, pulses) {
  if (binding === 'Control') {
    return keys.has('ControlLeft') || keys.has('ControlRight') || Boolean(pulses?.has('ControlLeft') || pulses?.has('ControlRight'));
  }
  return keys.has(binding) || Boolean(pulses?.has(binding));
}

export function movementActionForInput(bindings, input) {
  return actions.find(action => matchesMovementKey(bindings[action], input));
}

export function movementKeyLabel(code) {
  if (Object.hasOwn(keyLabels, code)) return keyLabels[code];
  return code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ').replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function rebindMovementKey(bindings, action, code) {
  if (!Object.hasOwn(defaults, action) || typeof code !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(code) || fixedKeys.has(code)) return null;
  if (/^(Mouse|Wheel)/.test(code) && !pointerInputs.has(code)) return null;
  const conflicts = actions.filter(other => other !== action &&
    (matchesMovementKey(bindings[other], code) || matchesMovementKey(code, bindings[other])));
  if (conflicts.length > 1) return null;
  const [exchanged = null] = conflicts;
  const updated = { ...bindings, [action]: code };
  if (exchanged) updated[exchanged] = bindings[action];
  return { bindings: updated, exchanged };
}

export function loadMovementBindings(stored = {}, initial = defaults) {
  let bindings = { ...initial };
  for (const action of actions) {
    const update = rebindMovementKey(bindings, action, stored[action]);
    if (update) bindings = update.bindings;
  }
  return bindings;
}
