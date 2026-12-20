import {
  adjustCameraFov, adjustFreeCameraSpeed, createFreeCamera, handheldOffset, nearestCameraKey,
  normalizeCameraKeys, removeCameraKey, sampleCameraPath, stepFreeCamera, upsertCameraKey,
} from './editor-camera.mjs';
import { DEFAULT_LOOK, LOOK_FIELDS, LOOK_PRESETS, lookForPreset, normalizeLook } from './editor-look.mjs';
import { SKY_PRESETS } from './custom-sky.mjs';
import { lookPresetFile, normalizeUserLooks, parseLookPreset, saveUserLook } from './look-preset.mjs';
import { createGraphEditor } from './graph-editor.mjs';
import { keyRows, moveKeyTime, removeTrackKey, sameLook, sampleLookTracks, setTrackKey, trackCount, trackKeyAt } from './look-tracks.mjs';
import { normalizeTakeEdit, normalizeTakeFinishes } from './take-edit.mjs';
import { applyTakeViewmodelPreset, normalizeTakeViewmodel, takeViewmodelFromSettings } from './editor-viewmodel.mjs';
import { normalizeRagdollTuning, RAGDOLL_TUNING_DEFAULT, RAGDOLL_TUNING_PRESETS } from './ragdoll-tuning.mjs';
import { CTRL_FLIGHT_MS, ctrlChord, FLIGHT_MODIFIERS, isTypingTarget, keymap, mouseButtonCode, MOVE_AXES } from './editor-keys.mjs';
import { lockMouse } from './mouse-look.mjs';
import { createSunPad, describeSun, placeSunAt, SUN_SIDES, SUN_TIMES, sunTimeLook } from './sun-placement.mjs';

export { normalizeTakeEdit };

// Which camera each camera key picks; the keys themselves are the player's (editor-keys.mjs).
const CAMERA_ACTIONS = { cameraPov: 'pov', cameraFollow: 'follow', cameraWide: 'wide', cameraFree: 'free', cameraPath: 'path' };
const LOOK_SENSITIVITY = 0.0032;
const LOOK_GROUPS = {
  sun: 'Light', ambient: 'Light', sky: 'Light', exposure: 'Light', sunAzimuth: 'Sun', sunElevation: 'Sun', sunSoftness: 'Sun',
  fog: 'Weather', heightFog: 'Atmosphere', fogHeight: 'Atmosphere', fogFalloff: 'Atmosphere', shafts: 'Atmosphere',
  ao: 'Atmosphere', aoRadius: 'Atmosphere', reflections: 'Reflections', wetness: 'Reflections', puddles: 'Reflections',
  rain: 'Weather', snow: 'Weather', dust: 'Weather', lightning: 'Weather',
  saturation: 'Colour', contrast: 'Colour', temperature: 'Colour', tint: 'Colour', vignette: 'Lens', grain: 'Grain',
  grainSize: 'Grain', grainColor: 'Grain', sharpen: 'Lens', bloom: 'Glow', bloomSize: 'Glow', halation: 'Glow', flare: 'Glow',
  streak: 'Glow', chromatic: 'Lens', distortion: 'Lens', dof: 'Focus', focus: 'Focus',
};
// Light and weather belong to the World page; the rest of the sliders to Look.
const WORLD_GROUPS = new Set(['Light', 'Sun', 'Weather', 'Atmosphere', 'Reflections']);
const KEY_SNAP_SECONDS = 1 / 64;
const EXTRA_LABELS = { fogColor: 'Fog colour', sunColor: 'Sun colour', ambientColor: 'Ambient colour', letterbox: 'Letterbox', skybox: 'Sky' };
const labelFor = prop => LOOK_FIELDS[prop]?.label ?? EXTRA_LABELS[prop] ?? prop;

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
  // Effect keyframes (look-tracks.mjs): setting -> keys. `look` is the look at the playhead; a keyed setting's value there is
  // sampled from its keys, and changing it keys it.
  let lookTracks = {};
  const diamonds = new Map();
  const graphs = [];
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
  // The middle and side mouse buttons are keys of the keymap (MouseMiddle, MouseBack, MouseForward): a press anywhere in the
  // editor outside a dialog runs what they are bound to, through the same keydown path as the keyboard (and keyup on release,
  // so a fly action bound to one is held like a key). Middle click keys the camera by default.
  const mouseKeyEvent = (type, event, code) => new KeyboardEvent(type, { code, key: code, shiftKey: event.shiftKey, altKey: event.altKey, bubbles: true, cancelable: true });
  document.addEventListener('mousedown', event => {
    const code = mouseButtonCode(event);
    if (!code || !enabled() || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (event.target === stage || stage.contains(event.target)) releaseFocus();
    if (keymap.actionFor({ code, shiftKey: event.shiftKey }) === 'addKey' && !usesEditorCamera()) setMode('free');
    document.dispatchEvent(mouseKeyEvent('keydown', event, code));
  });
  document.addEventListener('mouseup', event => {
    const code = mouseButtonCode(event);
    if (code && enabled()) document.dispatchEvent(mouseKeyEvent('keyup', event, code));
  });
  // Without this the browser scrolls on a middle press and goes back or forward on the side buttons.
  document.addEventListener('auxclick', event => { if (mouseButtonCode(event) && enabled()) event.preventDefault(); });
  stage.addEventListener('pointerdown', event => {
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
    // The wheel zooms (field of view), also while flying; fly speed has its own keys.
    const steps = Math.sign(event.deltaY);
    notify(`Field of view ${Math.round(adjustCameraFov(free, steps))}°`);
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
      'look-ambientColor', 'look-letterbox', 'look-skybox', 'look-preset-name', 'look-preset-save',
      'look-preset-export', 'look-preset-import']) $(id).disabled = !on;
    $('look-preset-delete').disabled = !on || !look.preset.startsWith('user:');
    for (const button of diamonds.values()) button.disabled = !on;
    $('ed-graph-toggle').disabled = !on;
    for (const graph of graphs) graph.refresh();
    for (const id of ['cam-key-delete', 'cam-key-clear']) $(id).disabled = !on || !keys.length;
    for (const host of ['look-controls', 'world-controls']) for (const input of $(host).querySelectorAll('input')) input.disabled = !on;
    refreshSunPad(true);
    for (const button of [...atmosphereTools.querySelectorAll('button'), ...reflectionTools.querySelectorAll('button')]) button.disabled = !on;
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
    ...[['lat', 0, 2], ['vert', 1, 2], ['cycle', 2, 2], ['sway', 3, 2], ['lower', 4, 0]].map(([name, index, digits]) => [`vm-take-${name}`,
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
  function addDiamond(prop, row) {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'ed-diamond', disabled: true });
    button.setAttribute('aria-label', `Key ${labelFor(prop)}`);
    button.onclick = event => { event.preventDefault(); event.stopPropagation(); toggleKey(prop); };
    row.classList.add('has-key');
    row.prepend(button);
    diamonds.set(prop, button);
  }
  // ── Sun placement (World page) ──
  // A camera-relative sky pad: drag the sun around the current view, or use the side and time buttons.
  // The map's own sun stays until the sun is placed; Reset sun goes back to it.
  const SUN_ANGLES = new Set(['sunAzimuth', 'sunElevation']);
  const mapSunInfo = () => view()?.sunInfo?.() ?? { available: false, azimuth: 0, elevation: 45 };
  const cameraAngles = () => {
    const state = view()?.cameraState?.();
    return { yaw: Number.isFinite(state?.yaw) ? state.yaw : 0, pitch: Number.isFinite(state?.pitch) ? state.pitch : 0 };
  };
  /** The placement a sun angle slider starts from: placing the sun from the map's own keeps the map's other angle. */
  function sunPlacement(name) {
    if (!SUN_ANGLES.has(name)) return {};
    if (look.sunPlace === 'placed') return {};
    const sun = mapSunInfo();
    return { sunPlace: 'placed', sunAzimuth: Math.round(sun.azimuth * 10) / 10, sunElevation: Math.round(sun.elevation * 10) / 10 };
  }
  /** The sun as the World page shows it: the placed sun, or the map's own. */
  function shownSun() {
    if (look.sunPlace === 'placed') return { azimuth: look.sunAzimuth, elevation: look.sunElevation, placed: true };
    const sun = mapSunInfo();
    return { azimuth: sun.azimuth, elevation: sun.elevation, placed: false };
  }
  const sunTools = Object.assign(document.createElement('div'), { className: 'sun-tools' });
  const sunCanvas = Object.assign(document.createElement('canvas'), { className: 'sun-pad' });
  const sunReadout = Object.assign(document.createElement('p'), { className: 'sun-readout' });
  const sunPad = createSunPad(sunCanvas, {
    place: ({ azimuth, elevation }, { start }) => {
      if (!enabled() || !mapSunInfo().available) return;
      updateLook({ sunPlace: 'placed', sunAzimuth: azimuth, sunElevation: elevation, preset: 'custom' }, start ? '' : 'sun-pad');
    },
  });
  const sunButton = (text, title, onclick) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: text, title, disabled: true });
    // Sun buttons need a sun to move; the atmosphere's (built later) need only the editor.
    button.onclick = () => { if (enabled() && (!sunTools.contains(button) || mapSunInfo().available)) onclick(); };
    return button;
  };
  const sideRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  sideRow.append(...Object.entries(SUN_SIDES).map(([side, entry]) => sunButton(entry.label, entry.title, () => {
    const { yaw, pitch } = cameraAngles();
    updateLook({ ...placeSunAt(side, yaw, pitch, shownSun().elevation), preset: 'custom' });
  })));
  const timeRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  timeRow.append(...Object.entries(SUN_TIMES).map(([time, entry]) => sunButton(entry.label,
    `${entry.label} light: the sun ${entry.elevation}° high, ahead and to the left of the camera`,
    () => updateLook({ ...sunTimeLook(time, cameraAngles().yaw), preset: 'custom' }))),
  sunButton('Reset sun', 'Back to the map\'s own sun', () => updateLook({ sunPlace: 'map', preset: 'custom' })));
  sunTools.append(sunCanvas, sunReadout, sideRow, timeRow);
  let sunPadTime = 0;
  /** Redraws the pad for the camera as it is now (it turns with the view). */
  function refreshSunPad(force = false) {
    const now = performance.now();
    if (!force && (now - sunPadTime < 90 || sunTools.closest('[hidden]') || !sunTools.isConnected)) return;
    sunPadTime = now;
    const info = mapSunInfo();
    const on = enabled() && info.available;
    const sun = shownSun();
    const { yaw } = cameraAngles();
    sunPad.update({ ...sun, yaw, disabled: !on });
    sunReadout.textContent = !info.available ? 'This map has no sun to move.'
      : `${sun.placed ? 'Placed sun' : 'Map sun'} · ${describeSun(sun.azimuth, sun.elevation, yaw)}`;
    for (const button of sunTools.querySelectorAll('button')) button.disabled = !on;
  }

  // ── Atmosphere (World page) ──
  // Height fog presets (Haze, Mist, Heavy, Clear), and a button that puts the fog layer at the
  // camera's height. Turning height fog on while its layer is still at the default puts the layer just under the camera, so
  // the fog shows up on any map whatever its floor height.
  const cameraHeight = () => {
    const y = view()?.cameraState?.()?.y;
    return Number.isFinite(y) ? Math.round((y - 1) * 2) / 2 : LOOK_FIELDS.fogHeight.value;
  };
  const fogLayer = () => look.fogHeight === LOOK_FIELDS.fogHeight.value ? { fogHeight: cameraHeight() } : {};
  const FOG_PRESETS = [
    ['Haze', 'A light haze in the distance', { heightFog: 0.15, fogFalloff: 0.2 }],
    ['Mist', 'Mist hanging over the ground', { heightFog: 0.4, fogFalloff: 0.45 }],
    ['Heavy', 'A thick fog bank', { heightFog: 0.8, fogFalloff: 0.3 }],
    ['Clear', 'No height fog', { heightFog: 0 }],
  ];
  const atmosphereTools = Object.assign(document.createElement('div'), { className: 'atmosphere-tools' });
  const fogRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  fogRow.append(...FOG_PRESETS.map(([text, title, values]) => sunButton(text, title,
    () => updateLook({ ...(values.heightFog > 0 ? fogLayer() : {}), ...values, preset: 'custom' }))));
  const layerRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  layerRow.append(sunButton('Layer at camera', 'Move the fog layer to the camera\'s height', () => updateLook({ fogHeight: cameraHeight(), preset: 'custom' })),
    sunButton('Sunbeams', 'Light shafts through the air toward the sun, with a little haze', () => updateLook({ shafts: 0.6, ...(look.heightFog > 0 ? {} : { ...fogLayer(), heightFog: 0.12, fogFalloff: 0.2 }), preset: 'custom' })));
  atmosphereTools.append(fogRow, layerRow);

  // ── Reflections (World page) ──
  // Ray-traced screen-space reflections: quick looks from a dry polished floor to a storm.
  const REFLECTION_PRESETS = [
    ['Polished', 'Glossy floors that mirror the map at low angles', { reflections: 0.6, wetness: 0, puddles: 0 }],
    ['After rain', 'Soaked ground with a few puddles', { reflections: 0, wetness: 0.7, puddles: 0.35 }],
    ['Storm', 'Rain and lightning over flooded ground', { reflections: 0, wetness: 1, puddles: 0.7, rain: 0.7, lightning: 0.35 }],
    ['Dry', 'No reflections', { reflections: 0, wetness: 0, puddles: 0 }],
  ];
  const reflectionTools = Object.assign(document.createElement('div'), { className: 'atmosphere-tools' });
  const reflectionRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  reflectionRow.append(...REFLECTION_PRESETS.map(([text, title, values]) => sunButton(text, title, () => updateLook({ ...values, preset: 'custom' }))));
  reflectionTools.append(reflectionRow);

  // The sliders sit in groups; a header goes before the first slider of each group. Light and weather go on the World
  // page, the rest on the Look page.
  const lookRows = [];
  const worldRows = [];
  let lookGroup = '';
  // Each group's sliders stay together, in the order the groups first appear.
  const groupOrder = [...new Set(Object.keys(LOOK_FIELDS).map(name => LOOK_GROUPS[name] ?? 'More'))];
  const groupedFields = Object.entries(LOOK_FIELDS)
    .map((entry, index) => [entry, groupOrder.indexOf(LOOK_GROUPS[entry[0]] ?? 'More') * 1000 + index])
    .sort((a, b) => a[1] - b[1]).map(([entry]) => entry);
  for (const [name, field] of groupedFields) {
    const label = Object.assign(document.createElement('label'), { className: 'look', htmlFor: `look-${name}` });
    const input = Object.assign(document.createElement('input'), { type: 'range', id: `look-${name}`,
      min: field.min, max: field.max, step: field.step, value: field.value, disabled: true });
    const output = document.createElement('output');
    label.append(Object.assign(document.createElement('span'), { textContent: field.label }), input, output);
    input.oninput = () => updateLook({ ...sunPlacement(name), ...(name === 'heightFog' && look.heightFog === 0 ? fogLayer() : {}),
      [name]: input.valueAsNumber, preset: 'custom' }, `look-${name}`);
    input.ondblclick = () => updateLook(SUN_ANGLES.has(name) ? sunPlacement(name) : { [name]: field.value, preset: 'custom' });
    sliders.set(name, { input, output, field });
    addDiamond(name, label);
    const group = LOOK_GROUPS[name] ?? 'More';
    const rows = WORLD_GROUPS.has(group) ? worldRows : lookRows;
    if (group !== lookGroup) {
      lookGroup = group;
      const header = Object.assign(document.createElement('div'), { className: 'ed-sec-head look-group' });
      header.append(Object.assign(document.createElement('span'), { textContent: group }));
      rows.push(header);
      if (group === 'Sun') rows.push(sunTools);
      if (group === 'Atmosphere') rows.push(atmosphereTools);
      if (group === 'Reflections') rows.push(reflectionTools);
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
    return lookPresetFile({ name, map: mapName?.(), look: clip && trackCount(lookTracks) ? lookAt(clip.start) : look, lookTracks,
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
      lookTracks = parsed.lookTracks;
      lastSampled = null;
      setLook(parsed.look);
      refreshLookKeys();
      notify(`Imported "${parsed.name}"${trackCount(lookTracks) ? ` with ${trackCount(lookTracks)} animated effects` : ''}. Ctrl+Z puts your look back.`);
    } catch (error) { notify(error.message); }
  };
  // Reset puts every setting back to the map's look and drops the keyframes.
  $('look-reset').onclick = () => { remember(); lookTracks = {}; lastSampled = null; setLook(lookForPreset('default')); refreshLookKeys(); };
  for (const prop of ['sunColor', 'ambientColor', 'fogColor']) addDiamond(prop, $(`look-${prop}`).closest('label'));
  addDiamond('skybox', $('look-skybox').closest('label'));
  addDiamond('letterbox', $('look-letterbox').closest('.ed-row'));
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
    keyEdit(Object.keys(values).filter(name => name !== 'preset'));
  }
  // A setting that has keys keeps a key at the playhead: changing it there sets that key.
  function keyEdit(props = Object.keys(lookTracks)) {
    const t = currentTime();
    let next = lookTracks;
    for (const prop of props) if (next[prop]) next = setTrackKey(next, prop, t, look[prop], undefined, KEY_SNAP_SECONDS);
    if (next === lookTracks) return;
    lookTracks = next;
    lastSampled = null;
    justLookKeyed = t;
    refreshLookKeys();
  }

  // ── Effect keyframes ──
  // Every Look and World setting has its own diamond: click it to key the setting at the playhead (again to remove the
  // key). A keyed setting blends between its keys, and changing it at the playhead sets that key. The curve editor below
  // each page shapes the blend.
  let justLookKeyed = null;
  let lookMarkerHost;
  let lookRowsCache = [];
  let diamondTime = Number.NaN;
  const lookTrack = {
    host: () => lookMarkerHost,
    rows: () => lookRowsCache,
    move(row, t) { lookTracks = moveKeyTime(lookTracks, row.t, t, 1e-3); lastSampled = null; },
    refresh: () => refreshLookKeys(),
  };
  /** The look to draw at `time`. `sync` also shows it on the sliders (the playhead's frame, not an export frame). */
  function lookAt(time, { sync = false } = {}) {
    // The sun pad turns with the camera.
    if (sync) refreshSunPad();
    if (!trackCount(lookTracks)) return look;
    let sampled = sampleLookTracks(look, lookTracks, time);
    if (sameLook(sampled, lastSampled)) sampled = lastSampled;
    else lastSampled = sampled;
    if (sync) {
      const now = performance.now();
      if (sampled !== look) { look = sampled; slidersStale = true; }
      // Showing the values on the sliders is throttled; a frame skipped here is shown on the next one.
      if (slidersStale && now - lastLookSync > 90) { lastLookSync = now; slidersStale = false; refreshLook(); }
      else if (slidersStale && !staleTimer) {
        // A paused playhead draws no further frames, so the skipped update is made shortly after.
        staleTimer = setTimeout(() => {
          staleTimer = 0;
          if (!slidersStale) return;
          slidersStale = false;
          lastLookSync = performance.now();
          refreshLook();
        }, 100);
      }
      if (Math.abs(time - diamondTime) > 1e-4 && now - lastDiamondSync > 60) {
        lastDiamondSync = now;
        refreshDiamonds(time);
        for (const graph of graphs) graph.tick();
      }
    }
    return sampled;
  }
  let lastDiamondSync = 0;
  let slidersStale = false;
  let staleTimer = 0;
  function toggleKey(prop) {
    if (!enabled()) return;
    const t = currentTime();
    const keyed = trackKeyAt(lookTracks[prop], t, KEY_SNAP_SECONDS);
    remember();
    if (keyed) {
      lookTracks = removeTrackKey(lookTracks, prop, t, KEY_SNAP_SECONDS);
      notify(`Removed the ${labelFor(prop)} key at ${formatSeconds(t)}.`);
    } else {
      // Keying a sun angle while the map's sun is in use places the sun where the map has it, then keys that.
      const placing = sunPlacement(prop);
      if (placing.sunPlace) look = normalizeLook({ ...look, ...placing, preset: 'custom' });
      lookTracks = setTrackKey(lookTracks, prop, t, look[prop], undefined, KEY_SNAP_SECONDS);
      if (placing.sunPlace) { view()?.setLook?.(look); refreshLook(); saveLook?.(look); }
      justLookKeyed = t;
      for (const graph of graphs) graph.show(prop, t);
      notify(`Keyed ${labelFor(prop)} at ${formatSeconds(t)}. Move the playhead and change it to key it again. Shift+F3 opens the Graph Editor.`);
    }
    lastSampled = null;
    refreshLookKeys();
    changed();
  }
  function refreshDiamonds(time = currentTime(), force = false) {
    if (!force && Math.abs(time - diamondTime) < 1e-4) return;
    diamondTime = time;
    for (const [prop, button] of diamonds) {
      const keys = lookTracks[prop];
      const on = Boolean(trackKeyAt(keys, time, KEY_SNAP_SECONDS));
      button.classList.toggle('is-animated', Boolean(keys));
      button.classList.toggle('is-keyed', on);
      button.setAttribute('aria-pressed', String(on));
      button.title = on ? `Remove the ${labelFor(prop)} key at the playhead`
        : keys ? `Key ${labelFor(prop)} at the playhead` : `Animate ${labelFor(prop)}: key it at the playhead`;
    }
  }
  const graphEdit = (next, { commit }) => {
    if (commit) remember();
    lookTracks = next;
    lastSampled = null;
    refreshLookKeys();
    changed();
  };
  // The Graph Editor replaces the timeline lanes while it is open (the Graph button, or Shift+F3).
  graphs.push(createGraphEditor({ host: $('ed-graph'), labelFor, tracks: () => lookTracks, edit: graphEdit, time: currentTime, duration, seek,
    enabled, format: formatSeconds }));
  function setGraphOpen(open) {
    $('ed-graph').hidden = !open;
    $('ed-graph-toggle').setAttribute('aria-pressed', String(open));
    document.querySelector('.ed-lanes')?.classList.toggle('is-graph', open);
    for (const graph of graphs) graph.refresh();
  }
  $('ed-graph-toggle').onclick = () => setGraphOpen($('ed-graph').hidden);
  document.addEventListener('keydown', event => {
    if (event.key !== 'F3' || !event.shiftKey || !enabled()) return;
    event.preventDefault();
    setGraphOpen($('ed-graph').hidden);
  });
  function refreshLookKeys() {
    lookRowsCache = keyRows(lookTracks);
    const lane = $('look-key-count-lane');
    if (lane) lane.textContent = lookRowsCache.length ? String(lookRowsCache.length) : '';
    const flash = justLookKeyed;
    justLookKeyed = null;
    const fresh = row => flash !== null && Math.abs(row.t - flash) <= KEY_SNAP_SECONDS;
    lookMarkerHost ??= $('look-key-markers');
    const total = duration();
    lookMarkerHost?.replaceChildren(...(total > 0 ? lookRowsCache.map(row => {
      const mark = document.createElement('i');
      mark.className = fresh(row) ? 'look-key-marker is-new' : 'look-key-marker';
      mark.style.left = `${100 * Math.min(1, row.t / total)}%`;
      mark.title = `${formatSeconds(row.t)}: ${row.props.map(labelFor).join(', ')} (drag to move)`;
      draggableKey(mark, row, lookTrack);
      return mark;
    }) : []));
    refreshDiamonds(currentTime(), true);
    refreshEnabled();
  }
  function setLook(next, { persist = true } = {}) {
    look = normalizeLook(next);
    view()?.setLook?.(look);
    refreshLook();
    if (persist) saveLook?.(look);
    changed();
  }
  function refreshLook() {
    const sun = shownSun();
    for (const [name, { input, output, field }] of sliders) {
      // The sun angles show the map's own sun until the sun is placed.
      const value = name === 'sunAzimuth' ? sun.azimuth : name === 'sunElevation' ? sun.elevation : look[name];
      input.value = String(value);
      // Every field prints its value; one still at its default is dimmed.
      output.classList.toggle('is-default', SUN_ANGLES.has(name) ? !sun.placed : look[name] === field.value);
      output.textContent = field.unit === 'm' ? (value ? `${value} m` : 'Auto')
        : field.unit === '°' ? `${Math.round(value)}°`
          : field.min < 0 ? `${value > 0 ? '+' : ''}${Math.round(value * 100)}` : `${Math.round(value * 100)}%`;
    }
    refreshSunPad(true);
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
  const editState = () => ({ keys, interpolation, handheld, look, lookTracks, viewmodel, finishes, ragdoll });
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
    ({ keys, interpolation, handheld, lookTracks, viewmodel, finishes, ragdoll } = state);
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
    lookTracks = parsed?.lookTracks ?? {};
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
    return normalizeTakeEdit({ cameraKeys: keys, interpolation, look, handheld, lookTracks, viewmodel, finishes, ragdoll, ...trim });
  }

  function hasEdit() { return keys.length > 0 || trackCount(lookTracks) > 0 || look.preset !== 'default' || handheld > 0 || Boolean(viewmodel) || Boolean(finishes) || Boolean(ragdoll); }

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
    /** The effect keyframes: setting -> keys. Edits replace the object. */
    get lookTracks() { return lookTracks; },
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
