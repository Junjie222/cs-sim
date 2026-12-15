import {
  adjustCameraFov, adjustFreeCameraSpeed, createFreeCamera, handheldOffset, nearestCameraKey,
  normalizeCameraKeys, removeCameraKey, sampleCameraPath, stepFreeCamera, upsertCameraKey,
} from './editor-camera.mjs';
import { DEFAULT_LOOK, LOOK_FIELDS, LOOK_PRESETS, lookForPreset, normalizeLook } from './editor-look.mjs';
import { SKY_PRESETS } from './custom-sky.mjs';
import { lookPresetFile, normalizeUserLooks, parseLookPreset, saveUserLook } from './look-preset.mjs';
import { LOOK_INTERPOLATIONS, lookKeyAt, normalizeLookKeys, removeLookKey, sameLook, sampleLookKeys, upsertLookKey } from './look-keys.mjs';
import { normalizeTakeEdit, normalizeTakeFinishes } from './take-edit.mjs';
import { applyTakeViewmodelPreset, normalizeTakeViewmodel, takeViewmodelFromSettings } from './editor-viewmodel.mjs';
import { normalizeRagdollTuning, RAGDOLL_TUNING_DEFAULT, RAGDOLL_TUNING_PRESETS } from './ragdoll-tuning.mjs';
import { CTRL_FLIGHT_MS, ctrlChord, FLIGHT_MODIFIERS, isTypingTarget, keymap, MOVE_AXES } from './editor-keys.mjs';
import { lockMouse } from './mouse-look.mjs';

export { normalizeTakeEdit };

// Which camera each camera key picks; the keys themselves are the player's (editor-keys.mjs).
const CAMERA_ACTIONS = { cameraPov: 'pov', cameraFollow: 'follow', cameraWide: 'wide', cameraFree: 'free', cameraPath: 'path' };
const LOOK_SENSITIVITY = 0.0032;
const LOOK_GROUPS = {
  sun: 'Light', ambient: 'Light', sky: 'Light', exposure: 'Light', fog: 'Weather', rain: 'Weather', snow: 'Weather',
  saturation: 'Colour', contrast: 'Colour', temperature: 'Colour', tint: 'Colour', vignette: 'Lens', grain: 'Lens',
  sharpen: 'Lens', bloom: 'Lens', chromatic: 'Lens', dof: 'Focus', focus: 'Focus',
};
// Light and weather belong to the World page; the rest of the sliders to Look.
const WORLD_GROUPS = new Set(['Light', 'Weather']);
const KEY_SNAP_SECONDS = 1 / 64;

const CONTROL_CODES = /^Control(Left|Right)$/;
const formatSeconds = seconds => {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${(seconds - minutes * 60).toFixed(2).padStart(5, '0')}`;
};

/**
 * Owns the replay editor's camera (free cam, keyed path, tracking and handheld) and the look panel.
 * The app supplies the clock and the view; the editor answers which camera to draw each frame.
 */
export function createReplayEditor({ $, stage, cameraSelect, enabled, currentTime, seek, duration, view, changed, notify, saveLook,
  userLooks = () => [], saveUserLooks, exportPreset, mapName, viewmodelSettings, takeWeapons = () => null, finishesChanged }) {
  const keysDown = new Set();
  let free = createFreeCamera({ fov: 90 });
  let freeReady = false;
  let keys = [];
  let interpolation = 'smooth';
  let look = normalizeLook(DEFAULT_LOOK);
  // Effect keys: whole looks at moments of the take. With any keys, `look` is the look at the playhead and edits key it.
  let lookKeys = [];
  let lookInterpolation = 'linear';
  let lastSampled = null;
  let lastLookSync = 0;
  let handheld = 0;
  // The take's own viewmodel (editor-viewmodel.mjs); undefined while the take shows the player's settings.
  let viewmodel;
  // The take's weapon finishes: slot -> paint-kit id or 'stock' (take-edit.mjs normalizeTakeFinishes).
  let finishes;
  // The take's ragdoll physics multipliers (ragdoll-tuning.mjs); undefined is the stock corpse.
  let ragdoll;
  let dragging = false;
  let lookDelta = [0, 0];
  // Whether the stage holds the pointer lock, and when Ctrl went down (Ctrl falls, and Ctrl+Z then means roll).
  let locked = false;
  let ctrlSince = 0;
  // Undo history of the take edit. Slider drags on one control within a moment merge into one step.
  const history = [];
  const future = [];
  let lastChange = { tag: '', at: 0 };

  const mode = () => cameraSelect.value;
  const usesEditorCamera = () => mode() === 'free' || mode() === 'path';

  // Seeds the free camera at the camera that was last drawn: the first person view at the playhead's frame, or whichever
  // camera you were looking through.
  function seedFree() {
    const state = view()?.cameraState?.();
    if (state) free = { ...createFreeCamera({ ...state, roll: 0, fov: Math.round(state.fov) }), speed: free.speed };
    freeReady = true;
    refreshCameraControls();
  }
  function ensureFree() {
    if (!freeReady) seedFree();
  }

  function setMode(next, { fromPath = false } = {}) {
    if (cameraSelect.value === next) return;
    if (next === 'free') {
      // Leaving the path for the free cam keeps the view where the path has it.
      if ((fromPath || cameraSelect.value === 'path') && keys.length) {
        const pose = sampleCameraPath(keys, currentTime(), interpolation);
        free = { ...free, ...pose };
        freeReady = true;
      } else seedFree();
    }
    cameraSelect.value = next;
    cameraSelect.dispatchEvent(new Event('change'));
  }

  // ── Camera for a frame ──
  function cameraFor(time) {
    const selected = mode();
    if (selected !== 'free' && selected !== 'path') return { mode: selected };
    ensureFree();
    let camera = selected === 'path' && keys.length ? sampleCameraPath(keys, time, interpolation) : { ...free };
    if (handheld > 0) {
      const shake = handheldOffset(time, handheld);
      camera = { ...camera, yaw: camera.yaw + shake.yaw, pitch: camera.pitch + shake.pitch, roll: camera.roll + shake.roll };
    }
    return { mode: 'free', override: camera };
  }

  // ── Input ──
  function step(dt) {
    if (!enabled() || !usesEditorCamera()) {
      lookDelta = [0, 0];
      if (!enabled() && (keysDown.size || dragging)) { keysDown.clear(); endDrag(); }
      return false;
    }
    const input = { forward: 0, right: 0, up: 0, roll: 0, fast: keysDown.has('ShiftLeft') || keysDown.has('ShiftRight'),
      slow: keysDown.has('AltLeft') || keysDown.has('AltRight'), lookX: lookDelta[0], lookY: lookDelta[1] };
    const moves = keymap.moveKeys();
    // A tap of Ctrl is a shortcut (Ctrl+S, Ctrl+Z): it only descends once held, or while another fly key or the look button is down,
    // and a bare Ctrl never pulls the camera off the path.
    const ctrlFalls = ctrlSince && otherFlightKeysHeld() || (ctrlSince && mode() !== 'path' && performance.now() - ctrlSince > CTRL_FLIGHT_MS);
    for (const code of keysDown) {
      if (CONTROL_CODES.test(code) && !ctrlFalls) continue;
      // Space rises and Ctrl falls whatever the keys are bound to.
      const binding = moves[code] ?? (code === 'Space' ? ['up', 1] : CONTROL_CODES.test(code) ? ['up', -1] : null);
      if (binding) input[binding[0]] += binding[1];
    }
    input.forward = Math.max(-1, Math.min(1, input.forward));
    input.right = Math.max(-1, Math.min(1, input.right));
    input.up = Math.max(-1, Math.min(1, input.up));
    input.roll = Math.max(-1, Math.min(1, input.roll));
    lookDelta = [0, 0];
    const moving = input.forward || input.right || input.up || input.roll || input.lookX || input.lookY;
    if (!moving) return false;
    if (mode() === 'path') setMode('free', { fromPath: true });
    ensureFree();
    const moved = stepFreeCamera(free, input, dt);
    if (moved) refreshCameraControls();
    return moved;
  }

  // A middle click keys the camera at the playhead, from first person too: the free cam starts there.
  // The press leaves whatever control had the keyboard (a dropdown, a slider, a text box), so the keys fly the camera at once.
  // The press is cancelled (so it does not select or scroll), which also stops the browser moving the focus: do it here.
  const releaseFocus = () => {
    const active = document.activeElement;
    if (active && active !== document.body) active.blur?.();
  };
  stage.addEventListener('mousedown', event => { if (event.button === 1 && enabled()) event.preventDefault(); });
  stage.addEventListener('auxclick', event => { if (event.button === 1 && enabled()) event.preventDefault(); });
  stage.addEventListener('pointerdown', event => {
    if (enabled() && event.button === 1) {
      event.preventDefault();
      releaseFocus();
      if (!usesEditorCamera()) setMode('free');
      addKey();
      return;
    }
    if (!enabled() || event.button !== 2) return;
    releaseFocus();
    if (!usesEditorCamera()) setMode('free');
    dragging = true;
    try { stage.setPointerCapture(event.pointerId); } catch { /* synthetic or already released pointers */ }
    // A real press hides the cursor and keeps it in the window while you look; a synthetic one (tests) never locks.
    if (event.isTrusted && document.hasFocus()) lockMouse(stage, true).catch(() => { /* the pointer capture still follows the drag */ });
    stage.classList.add('free-look');
    event.preventDefault();
  });
  const endDrag = event => {
    if (!dragging) return;
    dragging = false;
    try { stage.releasePointerCapture(event?.pointerId); } catch { /* already released */ }
    if (document.pointerLockElement === stage) document.exitPointerLock();
    stage.classList.remove('free-look');
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  // The lock can arrive after the button is up, or go (Esc, another window) while it is down.
  document.addEventListener('pointerlockchange', () => {
    const holds = document.pointerLockElement === stage;
    if (holds && !dragging) document.exitPointerLock();
    if (locked && !holds && dragging) endDrag();
    locked = holds;
  });
  stage.addEventListener('pointermove', event => {
    if (!dragging) return;
    lookDelta[0] += event.movementX * LOOK_SENSITIVITY * (free.fov / 90);
    lookDelta[1] += event.movementY * LOOK_SENSITIVITY * (free.fov / 90);
  });
  stage.addEventListener('contextmenu', event => { if (enabled()) event.preventDefault(); });
  stage.addEventListener('wheel', event => {
    if (!enabled() || !usesEditorCamera()) return;
    event.preventDefault();
    if (mode() === 'path') setMode('free', { fromPath: true });
    ensureFree();
    const steps = Math.sign(event.deltaY);
    if (dragging) {
      adjustFreeCameraSpeed(free, -steps);
      notify(`Fly speed ${free.speed.toFixed(free.speed < 2 ? 2 : 1)} m/s`);
    } else adjustCameraFov(free, steps);
    refreshCameraControls();
    changed();
  }, { passive: false });

  window.addEventListener('blur', () => { keysDown.clear(); ctrlSince = 0; endDrag(); });
  // A modifier released while the window had no focus never sends its keyup: the flags on any key press set it right.
  const syncModifiers = event => {
    for (const [flag, pattern] of [[event.shiftKey, /^Shift/], [event.ctrlKey, CONTROL_CODES], [event.altKey, /^Alt/]]) {
      if (!flag) for (const code of keysDown) if (pattern.test(code)) keysDown.delete(code);
    }
    if (!keysDown.has('ControlLeft') && !keysDown.has('ControlRight')) ctrlSince = 0;
  };
  document.addEventListener('keyup', event => {
    keysDown.delete(event.code);
    syncModifiers(event);
  });
  // A move key, Space or the look button is down (the modifiers alone are not flying).
  const otherFlightKeysHeld = () => dragging || [...keysDown].some(code => !/^(Shift|Alt|Control)(Left|Right)$/.test(code));
  const flightKeysHeld = otherFlightKeysHeld;
  /** What a Ctrl chord would do right now: 'undo', 'redo', 'fly', 'swallow' or null. The shell's own Ctrl shortcuts defer to 'fly'. */
  const chordFor = event => ctrlChord(event.code, { flying: usesEditorCamera(), ctrlHeldMs: ctrlSince ? performance.now() - ctrlSince : 0,
    held: otherFlightKeysHeld(), shift: event.shiftKey, moveKeys: keymap.moveKeys() });
  document.addEventListener('keydown', event => {
    if (!enabled() || isTypingTarget(event.target) || document.querySelector('dialog[open]')) return;
    syncModifiers(event);
    const flightMode = usesEditorCamera();
    // Shift is fast, Alt is slow and Ctrl falls: they are held like the move keys.
    if (FLIGHT_MODIFIERS.test(event.code)) {
      if (CONTROL_CODES.test(event.code) && !keysDown.has('ControlLeft') && !keysDown.has('ControlRight')) ctrlSince = performance.now();
      keysDown.add(event.code);
      if (flightMode && !event.code.startsWith('Shift')) event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      const chord = chordFor(event);
      if (chord === 'undo' || chord === 'redo') {
        event.preventDefault();
        if (chord === 'redo') redo();
        else undo();
      } else if (chord === 'fly') {
        keysDown.add(event.code);
        event.preventDefault();
      } else if (chord === 'swallow') event.preventDefault();
      return;
    }
    const action = keymap.actionFor(event);
    const axis = action && MOVE_AXES[action];
    // A move key in first person (or follow or wide) starts the free cam where the view is, so flying needs no setup.
    if (axis && axis[0] !== 'roll' && !flightMode && !event.repeat) setMode('free');
    const flying = axis && usesEditorCamera();
    // Space plays and pauses unless the camera is flying (a fly key down, or Shift held for speed), when it rises.
    const spaceUp = event.code === 'Space' && usesEditorCamera() && (flightKeysHeld() || event.shiftKey);
    if (flying || spaceUp) {
      keysDown.add(event.code);
      event.preventDefault();
      return;
    }
    if (event.repeat || !action) return;
    if (CAMERA_ACTIONS[action]) {
      event.preventDefault();
      setMode(CAMERA_ACTIONS[action]);
    } else if (action === 'addKey') {
      event.preventDefault();
      addKey();
    } else if (action === 'deleteKey') {
      event.preventDefault();
      deleteKey();
    } else if (action === 'keyPrev' || action === 'keyNext') {
      event.preventDefault();
      jumpKey(action === 'keyPrev' ? -1 : 1);
    } else if (action === 'filmCamera') {
      event.preventDefault();
      toggleFilmCamera();
    } else if (action === 'rollLevel' && usesEditorCamera()) {
      event.preventDefault();
      free.roll = 0;
      refreshCameraControls();
      changed();
    }
  });
  // Fly speed has keys as well as the wheel; either says what it is now.
  document.addEventListener('keydown', event => {
    if (!enabled() || isTypingTarget(event.target) || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey) return;
    const action = keymap.actionFor(event);
    if (action !== 'flySlower' && action !== 'flyFaster') return;
    event.preventDefault();
    ensureFree();
    adjustFreeCameraSpeed(free, action === 'flyFaster' ? 1 : -1);
    refreshCameraControls();
    notify(`Fly speed ${free.speed.toFixed(free.speed < 2 ? 2 : 1)} m/s`);
  });

  // The Camera button: look through the film's camera (the path), or fly your own. Your own starts where the path was at the playhead.
  function filmCamera() { return mode() === 'path'; }
  function toggleFilmCamera() {
    if (filmCamera()) return setMode('free', { fromPath: true });
    if (keys.length > 1) return setMode('path');
    notify('Key the camera with K at two moments to make a path.');
  }
  // Play Cine needs a camera path of two keys.
  function cineReady() { return keys.length > 1; }

  // ── Keys ──
  // The key just added or updated, so its row and diamond flash once.
  let justKeyed = null;
  function addKey() {
    const t = currentTime();
    // Keying from first person, follow or wide keys what is on screen: the free cam starts from the view first.
    if (!usesEditorCamera()) setMode('free');
    const pose = mode() === 'path' && keys.length ? sampleCameraPath(keys, t, interpolation) : (ensureFree(), free);
    const existing = keys.some(key => Math.abs(key.t - t) <= KEY_SNAP_SECONDS);
    remember();
    keys = upsertCameraKey(keys, { ...pose, t }, KEY_SNAP_SECONDS);
    justKeyed = t;
    notify(`${existing ? 'Updated' : 'Added'} camera key ${keys.findIndex(key => Math.abs(key.t - t) <= KEY_SNAP_SECONDS) + 1} at ${formatSeconds(t)}`);
    refreshKeys();
    changed();
  }
  function deleteKey(t = currentTime()) {
    const key = nearestCameraKey(keys, t);
    if (!key || Math.abs(key.t - t) > 0.1) return notify('Move the playhead onto a key to delete it.');
    remember();
    keys = removeCameraKey(keys, key.t, 1e-4);
    refreshKeys();
    changed();
  }
  function jumpKey(direction) {
    const t = currentTime();
    const target = direction < 0 ? [...keys].reverse().find(key => key.t < t - 1e-3) : keys.find(key => key.t > t + 1e-3);
    if (target) seek(target.t);
  }

  $('cam-key-add').onclick = addKey;
  $('cam-key-delete').onclick = () => deleteKey();
  $('cam-key-clear').onclick = () => {
    if (!keys.length) return;
    remember();
    keys = [];
    notify('Cleared the camera path. Ctrl+Z brings it back.');
    refreshKeys();
    changed();
  };
  // Follow and Wide are options of the Camera page, not rows of the camera list.
  $('cam-view').onchange = () => { if ($('cam-view').value) setMode($('cam-view').value); };
  $('cam-handheld').oninput = () => { remember('handheld'); handheld = $('cam-handheld').valueAsNumber; refreshCameraControls(); changed(); };
  $('cam-fov').oninput = () => {
    // Switching out of a path refreshes the controls. Keep the actual slider input across that refresh.
    const fov = $('cam-fov').valueAsNumber;
    if (mode() === 'path') setMode('free', { fromPath: true });
    ensureFree();
    free.fov = fov;
    refreshCameraControls();
    changed();
  };
  $('cam-speed').oninput = () => { free.speed = $('cam-speed').valueAsNumber; refreshCameraControls(); };

  function refreshCameraFov(fov) {
    const rounded = Math.round(fov);
    if ($('cam-fov').valueAsNumber !== rounded) $('cam-fov').value = String(rounded);
    const label = `${rounded}°`;
    if ($('cam-fov-val').textContent !== label) $('cam-fov-val').textContent = label;
  }
  function refreshCameraControls() {
    const path = mode() === 'path' && keys.length ? sampleCameraPath(keys, currentTime(), interpolation) : null;
    refreshCameraFov(path?.fov ?? free.fov);
    $('cam-speed').value = String(free.speed);
    $('cam-speed-val').textContent = `${free.speed.toFixed(free.speed < 2 ? 2 : 1)} m/s`;
    $('cam-handheld').value = String(handheld);
    $('cam-handheld-val').textContent = handheld > 0 ? `${Math.round(handheld * 100)}%` : 'Off';
    // The camera path is the free cam keyed, so the view strip shows Free while it plays.
    $('cam-view').value = mode() === 'path' ? 'free' : mode();
    const labels = { pov: 'First person', follow: 'Follow', wide: 'Wide', free: 'Free cam', path: keys.length > 1 ? 'Camera path' : 'Camera path (add keys)' };
    $('cam-mode-label').textContent = labels[mode()] ?? '';
  }

  let markerHost;
  const cameraTrack = {
    host: () => markerHost,
    rows: () => keys,
    move(key, t) { keys = normalizeCameraKeys(keys.map(row => row === key ? { ...row, t } : row)); },
    refresh: () => refreshKeys(),
  };
  // Dragging a key's marker on the timeline retimes it, kept between its neighbours and snapped to 1/128 s.
  // A click without a drag jumps to the key.
  function draggableKey(mark, key, track = cameraTrack) {
    mark.onpointerdown = event => {
      const keys = track.rows(), markerHost = track.host();
      if (!enabled() || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const index = keys.indexOf(key);
      const total = duration();
      const rect = markerHost.getBoundingClientRect();
      if (index < 0 || !(total > 0) || !(rect.width > 0)) return;
      const low = index > 0 ? keys[index - 1].t + KEY_SNAP_SECONDS : 0;
      const high = index < keys.length - 1 ? keys[index + 1].t - KEY_SNAP_SECONDS : total;
      let t = key.t;
      try { mark.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have nothing to capture */ }
      const stop = () => { mark.onpointermove = mark.onpointerup = mark.onpointercancel = null; };
      mark.onpointermove = moveEvent => {
        const raw = (moveEvent.clientX - rect.left) / rect.width * total;
        t = Math.min(high, Math.max(low, Math.round(raw * 128) / 128));
        mark.style.left = `${100 * Math.min(1, t / total)}%`;
        mark.title = formatSeconds(t);
      };
      mark.onpointercancel = () => { stop(); track.refresh(); };
      mark.onpointerup = () => {
        stop();
        if (Math.abs(t - key.t) < 1e-4) return seek(key.t);
        remember();
        track.move(key, t);
        track.refresh();
        changed();
        seek(t);
        notify(`Moved the key to ${formatSeconds(t)}. Ctrl+Z puts it back.`);
      };
    };
  }
  function refreshKeys() {
    $('cam-key-count').textContent = `${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`;
    const flash = justKeyed;
    justKeyed = null;
    const fresh = key => flash !== null && Math.abs(key.t - flash) <= KEY_SNAP_SECONDS;
    const list = $('cam-key-list');
    list.replaceChildren(...keys.map(key => {
      const item = document.createElement('li');
      if (fresh(key)) item.className = 'is-new';
      const jump = Object.assign(document.createElement('button'), { type: 'button', textContent: formatSeconds(key.t),
        title: `Go to ${formatSeconds(key.t)}` });
      jump.onclick = () => seek(key.t);
      const detail = Object.assign(document.createElement('span'), { className: 'fine-print', textContent: `FOV ${Math.round(key.fov)}°` });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'icon', textContent: '×',
        title: 'Delete this key' });
      remove.onclick = () => { remember(); keys = removeCameraKey(keys, key.t, 1e-4); refreshKeys(); changed(); };
      item.append(jump, detail, remove);
      return item;
    }));
    list.querySelector('.is-new')?.scrollIntoView({ block: 'nearest' });
    markerHost ??= $('cam-key-markers');
    const total = duration();
    if (markerHost) {
      markerHost.replaceChildren(...(total > 0 ? keys.map(key => {
        const mark = document.createElement('i');
        mark.className = fresh(key) ? 'cam-key-marker is-new' : 'cam-key-marker';
        mark.style.left = `${100 * Math.min(1, key.t / total)}%`;
        mark.title = `Camera key ${formatSeconds(key.t)} (drag to move)`;
        draggableKey(mark, key);
        return mark;
      }) : []));
    }
    refreshCameraControls();
    refreshEnabled();
  }

  function refreshEnabled() {
    const on = enabled();
    for (const id of ['cam-view', 'cam-fov', 'cam-speed', 'cam-handheld', 'cam-key-add', 'look-preset', 'look-reset', 'look-fogColor', 'look-sunColor',
      'look-ambientColor', 'look-letterbox', 'look-skybox', 'look-key-add', 'look-key-interp', 'look-preset-name', 'look-preset-save',
      'look-preset-export', 'look-preset-import']) $(id).disabled = !on;
    $('look-preset-delete').disabled = !on || !look.preset.startsWith('user:');
    for (const id of ['look-key-delete', 'look-key-clear']) $(id).disabled = !on || !lookKeys.length;
    for (const id of ['cam-key-delete', 'cam-key-clear']) $(id).disabled = !on || !keys.length;
    for (const host of ['look-controls', 'world-controls']) for (const input of $(host).querySelectorAll('input')) input.disabled = !on;
    $('play-cine').disabled = !on || !cineReady();
    $('cam-toggle').disabled = !on;
    $('cam-toggle').setAttribute('aria-pressed', String(filmCamera()));
    refreshViewmodel();
  }

  // ── Take viewmodel ──
  // [control, read, write, label] over a take viewmodel; offsets are CS units, motion is DEFAULT_VIEWMODEL_MOTION's order.
  const VIEWMODEL_SLIDERS = [
    ['vm-take-fov', vm => vm.fov, (vm, value) => { vm.fov = value; }, value => `${value}°`],
    ...['x', 'y', 'z'].map((axis, index) => [`vm-take-${axis}`, vm => vm.offset[index], (vm, value) => { vm.offset[index] = value; },
      value => value.toFixed(1)]),
    ...[['lat', 0, 2], ['vert', 1, 2], ['cycle', 2, 2], ['lower', 4, 0]].map(([name, index, digits]) => [`vm-take-${name}`,
      vm => vm.motion[index], (vm, value) => { vm.motion[index] = value; }, value => value.toFixed(digits)]),
  ];
  const playerViewmodel = () => takeViewmodelFromSettings(viewmodelSettings?.() ?? {});
  function refreshViewmodel() {
    const on = enabled();
    const shown = viewmodel ?? playerViewmodel();
    $('vm-take-own').checked = Boolean(viewmodel);
    $('vm-take-own').disabled = !on;
    for (const [id, read, , label] of VIEWMODEL_SLIDERS) {
      const input = $(id);
      input.value = String(read(shown));
      input.disabled = !on || !viewmodel;
      $(`${id}-val`).textContent = label(read(shown));
    }
    $('vm-take-left').checked = shown.leftHand;
    $('vm-take-left').disabled = !on || !viewmodel;
    for (const button of document.querySelectorAll('[data-vm-take-preset]')) button.disabled = !on;
    $('vm-take-mine').disabled = !on;
    $('vm-take-reset').disabled = !on || !viewmodel;
    $('vm-take-label').textContent = viewmodel ? "This take's viewmodel" : 'Your viewmodel';
    refreshFinishes();
    refreshRagdoll();
  }
  function setViewmodel(next, tag = '') {
    remember(tag);
    viewmodel = next && normalizeTakeViewmodel(next);
    refreshViewmodel();
    changed();
  }
  const editableViewmodel = () => {
    const base = viewmodel ?? playerViewmodel();
    return { ...base, offset: [...base.offset], motion: [...base.motion] };
  };
  $('vm-take-own').addEventListener('change', event => {
    setViewmodel(event.target.checked ? playerViewmodel() : undefined);
    notify(viewmodel ? 'This take keeps its own viewmodel.' : 'This take shows your viewmodel settings.');
  });
  for (const [id, , write] of VIEWMODEL_SLIDERS) {
    $(id).addEventListener('input', event => {
      if (!viewmodel) return;
      const next = editableViewmodel();
      write(next, event.target.valueAsNumber);
      setViewmodel(next, `vm:${id}`);
    });
  }
  $('vm-take-left').addEventListener('change', event => {
    if (!viewmodel) return;
    setViewmodel({ ...editableViewmodel(), leftHand: event.target.checked });
  });
  for (const button of document.querySelectorAll('[data-vm-take-preset]')) {
    button.addEventListener('click', () => {
      setViewmodel(applyTakeViewmodelPreset(editableViewmodel(), button.dataset.vmTakePreset));
      notify(`Viewmodel: ${button.textContent} framing for this take.`);
    });
  }
  $('vm-take-mine').addEventListener('click', () => {
    setViewmodel(playerViewmodel());
    notify('Copied your viewmodel settings into this take.');
  });
  // ── Take skins ──
  // `takeWeapons()` (the app) lists the take's weapons as { slot, name, finishes: [{ id, name }] | null while loading },
  // or null when the map has no finish library.
  let finishListSignature = '';
  function refreshFinishes() {
    const on = enabled();
    const weapons = takeWeapons();
    $('skin-take-reset').disabled = !on || !finishes;
    const signature = JSON.stringify([on, finishes, weapons?.map(weapon => [weapon.slot, weapon.finishes?.length ?? -1]) ?? null]);
    if (signature === finishListSignature) return;
    finishListSignature = signature;
    $('skin-take-note').textContent = weapons === null
      ? 'Weapon finishes come with CS2 maps.'
      : 'Give each weapon in this take its own finish for playback, stills and videos.';
    $('skin-take-list').replaceChildren(...(weapons ?? []).map(({ slot, name, finishes: options }) => {
      const label = Object.assign(document.createElement('label'), { className: 'look' });
      const select = Object.assign(document.createElement('select'), { disabled: !on || !options });
      select.dataset.slot = String(slot);
      select.setAttribute('aria-label', `${name} finish`);
      const chosen = finishes?.[slot] ?? '';
      const entries = [['', 'Your skin'], ['stock', 'Stock'], ...(options ?? []).map(option => [option.id, option.name])];
      if (!options) entries.push([chosen || '__loading', 'Loading…']);
      select.replaceChildren(...entries.map(([value, text]) => Object.assign(document.createElement('option'), { value, textContent: text })));
      select.value = chosen && entries.some(([value]) => value === chosen) ? chosen : '';
      select.addEventListener('change', () => {
        remember();
        const next = { ...finishes };
        if (select.value) next[slot] = select.value;
        else delete next[slot];
        finishes = normalizeTakeFinishes(next);
        refreshFinishes();
        finishesChanged?.();
        changed();
      });
      label.append(Object.assign(document.createElement('span'), { textContent: name }), select);
      return label;
    }));
  }
  $('skin-take-reset').addEventListener('click', () => {
    if (!finishes) return;
    remember();
    finishes = undefined;
    refreshFinishes();
    finishesChanged?.();
    changed();
    notify('This take shows your own skins.');
  });
  // ── Take ragdoll ──
  const RAGDOLL_SLIDERS = [['rd-force', 'force'], ['rd-gravity', 'gravity'], ['rd-friction', 'friction'], ['rd-speed', 'speed']];
  function refreshRagdoll() {
    const on = enabled();
    const shown = ragdoll ?? RAGDOLL_TUNING_DEFAULT;
    for (const [id, key] of RAGDOLL_SLIDERS) {
      const input = $(id);
      input.value = String(shown[key]);
      input.disabled = !on;
      $(`${id}-val`).textContent = `${shown[key].toFixed(2)}×`;
    }
    for (const button of document.querySelectorAll('[data-rd-preset]')) {
      button.disabled = !on;
      const preset = RAGDOLL_TUNING_PRESETS[button.dataset.rdPreset];
      button.setAttribute('aria-pressed', String(Boolean(preset) && Object.keys(RAGDOLL_TUNING_DEFAULT).every(key => preset[key] === shown[key])));
    }
    $('rd-reset').disabled = !on || !ragdoll;
  }
  function setRagdoll(next, tag = '') {
    remember(tag);
    ragdoll = normalizeRagdollTuning(next);
    refreshRagdoll();
    changed();
  }
  for (const [id, key] of RAGDOLL_SLIDERS) {
    $(id).addEventListener('input', event => setRagdoll({ ...(ragdoll ?? RAGDOLL_TUNING_DEFAULT), [key]: event.target.valueAsNumber }, `rd:${id}`));
  }
  for (const button of document.querySelectorAll('[data-rd-preset]')) {
    button.addEventListener('click', () => {
      setRagdoll(RAGDOLL_TUNING_PRESETS[button.dataset.rdPreset]);
      notify(`Ragdoll: ${button.textContent}.`);
    });
  }
  $('rd-reset').addEventListener('click', () => {
    setRagdoll(undefined);
    notify('This take uses the stock ragdoll.');
  });
  $('vm-take-reset').addEventListener('click', () => {
    setViewmodel(undefined);
    notify('This take shows your viewmodel settings.');
  });

  // ── Look ──
  const presetSelect = $('look-preset');
  // Built-in presets, then the ones you saved.
  function fillPresets() {
    const saved = normalizeUserLooks(userLooks());
    const group = Object.assign(document.createElement('optgroup'), { label: 'Saved' });
    group.append(...saved.map(entry => Object.assign(document.createElement('option'), { value: `user:${entry.id}`, textContent: entry.name })));
    presetSelect.replaceChildren(...Object.entries(LOOK_PRESETS).map(([id, preset]) =>
      Object.assign(document.createElement('option'), { value: id, textContent: preset.name })),
    ...(saved.length ? [group] : []),
    Object.assign(document.createElement('option'), { value: 'custom', textContent: 'Custom', hidden: true }));
  }
  fillPresets();
  const userLookFor = preset => preset.startsWith('user:') ? normalizeUserLooks(userLooks()).find(entry => `user:${entry.id}` === preset) : undefined;
  const presetLook = preset => {
    const saved = userLookFor(preset);
    return saved ? { ...saved.look, preset } : lookForPreset(preset);
  };
  const sliders = new Map();
  // The sliders sit in groups; a header goes before the first slider of each group. Light and weather go on the World
  // page, the rest on the Look page.
  const lookRows = [];
  const worldRows = [];
  let lookGroup = '';
  for (const [name, field] of Object.entries(LOOK_FIELDS)) {
    const label = Object.assign(document.createElement('label'), { className: 'look', htmlFor: `look-${name}` });
    const input = Object.assign(document.createElement('input'), { type: 'range', id: `look-${name}`,
      min: field.min, max: field.max, step: field.step, value: field.value, disabled: true });
    const output = document.createElement('output');
    label.append(Object.assign(document.createElement('span'), { textContent: field.label }), input, output);
    input.oninput = () => updateLook({ [name]: input.valueAsNumber, preset: 'custom' }, `look-${name}`);
    input.ondblclick = () => updateLook({ [name]: field.value, preset: 'custom' });
    sliders.set(name, { input, output, field });
    const group = LOOK_GROUPS[name] ?? 'More';
    const rows = WORLD_GROUPS.has(group) ? worldRows : lookRows;
    if (group !== lookGroup) {
      lookGroup = group;
      const header = Object.assign(document.createElement('div'), { className: 'ed-sec-head look-group' });
      header.append(Object.assign(document.createElement('span'), { textContent: group }));
      rows.push(header);
    }
    rows.push(label);
  }
  $('look-controls').replaceChildren(...lookRows);
  $('world-controls').replaceChildren(...worldRows);
  presetSelect.onchange = () => { remember(); setLook(presetLook(presetSelect.value)); keyEdit(); };
  $('look-preset-save').onclick = () => {
    const name = $('look-preset-name').value;
    try {
      const { list, id } = saveUserLook(userLooks(), name, look);
      saveUserLooks?.(list);
      fillPresets();
      remember();
      setLook({ ...look, preset: `user:${id}` });
      $('look-preset-name').value = '';
      notify(`Saved the look as "${name.trim()}". It is under Saved in the preset list.`);
    } catch (error) { notify(error.message); }
  };
  $('look-preset-name').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); $('look-preset-save').click(); } };
  $('look-preset-delete').onclick = () => {
    const saved = userLookFor(look.preset);
    if (!saved) return;
    saveUserLooks?.(normalizeUserLooks(userLooks()).filter(entry => entry.id !== saved.id));
    fillPresets();
    setLook({ ...look, preset: 'custom' }, { persist: false });
    notify(`Deleted the saved look "${saved.name}". The settings stay on screen.`);
  };
  /** The preset file for the current edit; `clip` ({ start, end }) records where an export sat in the take. */
  function presetFile(clip) {
    const name = userLookFor(look.preset)?.name ?? LOOK_PRESETS[look.preset]?.name ?? 'Strafe look';
    return lookPresetFile({ name, map: mapName?.(), look: clip && lookKeys.length ? lookAt(clip.start) : look, lookKeys, lookInterpolation,
      clipStart: clip?.start, clipEnd: clip?.end });
  }
  $('look-preset-export').onclick = () => exportPreset?.(presetFile());
  $('look-preset-import').onclick = () => $('look-preset-file').click();
  $('look-preset-file').onchange = async () => {
    const file = $('look-preset-file').files?.[0];
    $('look-preset-file').value = '';
    if (!file) return;
    try {
      if (file.size > 8 * 1024 ** 2) throw new Error('That file is too large to be a look preset.');
      const parsed = parseLookPreset(await file.text());
      remember();
      lookKeys = parsed.lookKeys;
      lookInterpolation = parsed.lookInterpolation;
      lastSampled = null;
      setLook(lookKeys.length ? sampleLookKeys(lookKeys, currentTime(), lookInterpolation) : parsed.look);
      refreshLookKeys();
      notify(`Imported "${parsed.name}"${lookKeys.length ? ` with ${lookKeys.length} effect keys` : ''}. Ctrl+Z puts your look back.`);
    } catch (error) { notify(error.message); }
  };
  $('look-reset').onclick = () => { remember(); setLook(lookForPreset('default')); keyEdit(); };
  $('look-fogColor').oninput = () => updateLook({ fogColor: $('look-fogColor').value, preset: 'custom' }, 'fogColor');
  $('look-sunColor').oninput = () => updateLook({ sunColor: $('look-sunColor').value, preset: 'custom' }, 'sunColor');
  $('look-ambientColor').oninput = () => updateLook({ ambientColor: $('look-ambientColor').value, preset: 'custom' }, 'ambientColor');
  $('look-letterbox').onchange = () => updateLook({ letterbox: Number($('look-letterbox').value), preset: 'custom' });
  $('look-skybox').replaceChildren(...Object.entries(SKY_PRESETS).map(([id, sky]) =>
    Object.assign(document.createElement('option'), { value: id, textContent: sky.name })));
  $('look-skybox').onchange = () => updateLook({ skybox: $('look-skybox').value, preset: 'custom' });

  function updateLook(values, tag) {
    remember(tag);
    setLook({ ...look, ...values });
    keyEdit();
  }
  // Once the take has effect keys, changing the look keys it at the playhead.
  function keyEdit() {
    if (!lookKeys.length) return;
    const t = currentTime();
    const fresh = !lookKeyAt(lookKeys, t, KEY_SNAP_SECONDS);
    lookKeys = upsertLookKey(lookKeys, t, look, KEY_SNAP_SECONDS);
    lastSampled = null;
    if (fresh) justLookKeyed = t;
    refreshLookKeys();
  }

  // ── Effect keys ──
  let justLookKeyed = null;
  let lookMarkerHost;
  const lookTrack = {
    host: () => lookMarkerHost,
    rows: () => lookKeys,
    move(key, t) { lookKeys = normalizeLookKeys(lookKeys.map(row => row === key ? { ...row, t } : row)); lastSampled = null; },
    refresh: () => refreshLookKeys(),
  };
  /** The look to draw at `time`. `sync` also shows it on the sliders (the playhead's frame, not an export frame). */
  function lookAt(time, { sync = false } = {}) {
    if (!lookKeys.length) return look;
    let sampled = sampleLookKeys(lookKeys, time, lookInterpolation);
    if (sameLook(sampled, lastSampled)) sampled = lastSampled;
    else lastSampled = sampled;
    if (sync && sampled !== look) {
      look = sampled;
      const now = performance.now();
      if (now - lastLookSync > 90) { lastLookSync = now; refreshLook(); }
    }
    return sampled;
  }
  function addLookKey() {
    const t = currentTime();
    const existing = lookKeyAt(lookKeys, t, KEY_SNAP_SECONDS);
    remember();
    lookKeys = upsertLookKey(lookKeys, t, look, KEY_SNAP_SECONDS);
    lastSampled = null;
    justLookKeyed = t;
    notify(`${existing ? 'Updated' : 'Added'} effect key at ${formatSeconds(t)}. Move the playhead and change any Look or World setting to key it there.`);
    refreshLookKeys();
    changed();
  }
  function deleteLookKey(t = currentTime()) {
    let near;
    for (const key of lookKeys) if (!near || Math.abs(key.t - t) < Math.abs(near.t - t)) near = key;
    if (!near || Math.abs(near.t - t) > 0.1) return notify('Move the playhead onto an effect key to delete it.');
    remember();
    lookKeys = removeLookKey(lookKeys, near.t, 1e-4);
    lastSampled = null;
    refreshLookKeys();
    changed();
  }
  $('look-key-add').onclick = addLookKey;
  $('look-key-delete').onclick = () => deleteLookKey();
  $('look-key-clear').onclick = () => {
    if (!lookKeys.length) return;
    remember();
    lookKeys = [];
    lastSampled = null;
    notify('Cleared the effect keys; the look at the playhead stays. Ctrl+Z brings them back.');
    refreshLookKeys();
    changed();
  };
  $('look-key-interp').replaceChildren(...LOOK_INTERPOLATIONS.map(id => Object.assign(document.createElement('option'),
    { value: id, textContent: { linear: 'Linear', ease: 'Ease in/out', hold: 'Hold (cut)' }[id] })));
  $('look-key-interp').onchange = () => {
    remember();
    lookInterpolation = LOOK_INTERPOLATIONS.includes($('look-key-interp').value) ? $('look-key-interp').value : 'linear';
    lastSampled = null;
    changed();
  };
  function refreshLookKeys() {
    $('look-key-count').textContent = `${lookKeys.length} ${lookKeys.length === 1 ? 'key' : 'keys'}`;
    const lane = $('look-key-count-lane');
    if (lane) lane.textContent = lookKeys.length ? String(lookKeys.length) : '';
    $('look-key-interp').value = lookInterpolation;
    const flash = justLookKeyed;
    justLookKeyed = null;
    const fresh = key => flash !== null && Math.abs(key.t - flash) <= KEY_SNAP_SECONDS;
    $('look-key-list').replaceChildren(...lookKeys.map(key => {
      const item = document.createElement('li');
      if (fresh(key)) item.className = 'is-new';
      const jump = Object.assign(document.createElement('button'), { type: 'button', textContent: formatSeconds(key.t),
        title: `Go to ${formatSeconds(key.t)}` });
      jump.onclick = () => seek(key.t);
      const detail = Object.assign(document.createElement('span'), { className: 'fine-print', textContent: lookSummary(key.look) });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'icon', textContent: '×',
        title: 'Delete this effect key' });
      remove.onclick = () => { remember(); lookKeys = removeLookKey(lookKeys, key.t, 1e-4); lastSampled = null; refreshLookKeys(); changed(); };
      item.append(jump, detail, remove);
      return item;
    }));
    lookMarkerHost ??= $('look-key-markers');
    const total = duration();
    lookMarkerHost?.replaceChildren(...(total > 0 ? lookKeys.map(key => {
      const mark = document.createElement('i');
      mark.className = fresh(key) ? 'look-key-marker is-new' : 'look-key-marker';
      mark.style.left = `${100 * Math.min(1, key.t / total)}%`;
      mark.title = `Effect key ${formatSeconds(key.t)}: ${lookSummary(key.look)} (drag to move)`;
      draggableKey(mark, key, lookTrack);
      return mark;
    }) : []));
    refreshEnabled();
  }
  // A few words on what a key does differently from the map default, for its row and marker.
  function lookSummary(value) {
    const parts = [];
    if (value.skybox !== 'map') parts.push(SKY_PRESETS[value.skybox]?.name ?? value.skybox);
    for (const name of ['dof', 'fog', 'exposure', 'saturation', 'bloom', 'vignette', 'rain', 'snow']) {
      if (Math.abs(value[name] - LOOK_FIELDS[name].value) > 1e-3) parts.push(`${LOOK_FIELDS[name].label} ${Math.round(value[name] * 100)}%`);
    }
    return parts.slice(0, 3).join(', ') || (LOOK_PRESETS[value.preset]?.name ?? 'Custom');
  }
  function setLook(next, { persist = true } = {}) {
    look = normalizeLook(next);
    view()?.setLook?.(look);
    refreshLook();
    if (persist) saveLook?.(look);
    changed();
  }
  function refreshLook() {
    for (const [name, { input, output, field }] of sliders) {
      input.value = String(look[name]);
      // Every field prints its value; one still at its default is dimmed.
      output.classList.toggle('is-default', look[name] === field.value);
      output.textContent = field.unit === 'm' ? (look[name] ? `${look[name]} m` : 'Auto')
        : field.min < 0 ? `${look[name] > 0 ? '+' : ''}${Math.round(look[name] * 100)}` : `${Math.round(look[name] * 100)}%`;
    }
    const saved = userLookFor(look.preset);
    presetSelect.value = saved || Object.hasOwn(LOOK_PRESETS, look.preset) ? look.preset : 'custom';
    $('look-preset-label').textContent = saved?.name ?? LOOK_PRESETS[look.preset]?.name ?? 'Custom';
    $('look-preset-delete').disabled = !enabled() || !saved;
    $('look-fogColor').value = look.fogColor;
    $('look-sunColor').value = look.sunColor;
    $('look-ambientColor').value = look.ambientColor;
    $('look-letterbox').value = String(look.letterbox);
    $('look-skybox').value = look.skybox;
  }

  // ── Undo ──
  const editState = () => ({ keys, interpolation, handheld, look, lookKeys, lookInterpolation, viewmodel, finishes, ragdoll });
  function remember(tag = '') {
    const now = performance.now();
    const merge = tag && tag === lastChange.tag && now - lastChange.at < 1200;
    lastChange = { tag, at: now };
    if (merge) return;
    history.push(editState());
    if (history.length > 100) history.shift();
    future.length = 0;
  }
  function restore(state) {
    const finishesBefore = finishes;
    ({ keys, interpolation, handheld, lookKeys, lookInterpolation, viewmodel, finishes, ragdoll } = state);
    if (finishes !== finishesBefore) finishesChanged?.();
    lastChange = { tag: '', at: 0 };
    lastSampled = null;
    setLook(state.look);
    refreshKeys();
    refreshLookKeys();
    refreshViewmodel();
    changed();
  }
  function undo() {
    if (!history.length) return notify('Nothing to undo.');
    future.push(editState());
    restore(history.pop());
    notify('Undone.');
  }
  function redo() {
    if (!future.length) return notify('Nothing to redo.');
    history.push(editState());
    restore(future.pop());
    notify('Redone.');
  }

  // ── Take edit ──
  function loadTake(edit, fallbackLook) {
    history.length = future.length = 0;
    const parsed = normalizeTakeEdit(edit);
    keys = parsed?.cameraKeys ?? [];
    interpolation = parsed?.interpolation ?? 'smooth';
    handheld = parsed?.handheld ?? 0;
    lookKeys = parsed?.lookKeys ?? [];
    lookInterpolation = parsed?.lookInterpolation ?? 'linear';
    viewmodel = parsed?.viewmodel;
    finishes = parsed?.finishes;
    ragdoll = parsed?.ragdoll;
    finishesChanged?.();
    lastSampled = null;
    freeReady = false;
    refreshViewmodel();
    setLook(parsed?.look ?? fallbackLook ?? DEFAULT_LOOK, { persist: false });
    refreshLookKeys();
    if (cameraSelect.value === 'path' && !keys.length) cameraSelect.value = 'pov';
    refreshKeys();
    return parsed;
  }

  function snapshot(trim) {
    return normalizeTakeEdit({ cameraKeys: keys, interpolation, look, handheld, lookKeys, lookInterpolation, viewmodel, finishes, ragdoll, ...trim });
  }

  function hasEdit() { return keys.length > 0 || lookKeys.length > 0 || look.preset !== 'default' || handheld > 0 || Boolean(viewmodel) || Boolean(finishes) || Boolean(ragdoll); }

  return {
    cameraFor, step, loadTake, snapshot, hasEdit, refreshEnabled, refreshKeys, refreshCameraControls, refreshCameraFov, undo, redo,
    /** Whether this Ctrl chord is a fly key (Ctrl held down in the free cam) rather than a shortcut. */
    flyChord: event => (event.ctrlKey || event.metaKey) && chordFor(event) === 'fly',
    /** The free cam's pose (a copy), for checks and the debug hook. */
    get freeCamera() { return { ...free }; },
    /** Whether there is an edit to undo or redo. */
    get canUndo() { return history.length > 0; },
    get canRedo() { return future.length > 0; },
    get look() { return look; },
    lookAt,
    /** The effect keys and how they blend. Edits replace the key array. */
    get lookKeys() { return lookKeys; },
    get lookInterpolation() { return lookInterpolation; },
    refreshLookKeys,
    presetFile,
    /** The take's own viewmodel, or undefined while it shows the player's settings. */
    get viewmodel() { return viewmodel; },
    refreshViewmodel,
    /** The take's weapon finishes (slot -> paint-kit id or 'stock'), or undefined. */
    get finishes() { return finishes; },
    /** The take's ragdoll physics multipliers ({ force, gravity, friction, speed }), or undefined for the stock corpse. */
    get ragdoll() { return ragdoll; },
    refreshFinishes,
    /** The camera path's keys and interpolation. Edits replace the key array. */
    get cameraKeys() { return keys; },
    get interpolation() { return interpolation; },
    applyLookTo(target) { target?.setLook?.(look); },
    setMode,
    toggleFilmCamera,
    get filmCamera() { return filmCamera(); },
    get cineReady() { return cineReady(); },
    resetFreeCamera() { freeReady = false; },
  };
}
