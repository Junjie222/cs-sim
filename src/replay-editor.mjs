import {
  adjustCameraFov, adjustFreeCameraSpeed, CAMERA_SHOTS, cameraShotKeys, createFreeCamera, handheldOffset, lookAtAngles, nearestCameraKey,
  normalizeCameraKeys, removeCameraKey, sampleCameraPath, stepFreeCamera, upsertCameraKey,
} from './editor-camera.mjs';
import { DEFAULT_LOOK, LOOK_FIELDS, LOOK_PRESETS, lookForPreset, normalizeLook } from './editor-look.mjs';
import { applySpeedRamp, applySpeedRampAt, createTimeMap, normalizeSpeedKeys, removeSpeedKey, SPEED_RAMP_CHOICES, SPEED_RAMPS, speedAt, upsertSpeedKey } from './speed-ramp.mjs';
import { normalizeTakeEdit } from './take-edit.mjs';
import { CUT_MODES, cutModeAt, cutSpans, normalizeCameraCuts, removeCameraCut, upsertCameraCut } from './camera-cuts.mjs';
import { CTRL_FLIGHT_MS, ctrlChord, FLIGHT_MODIFIERS, isTypingTarget, keymap, MOVE_AXES } from './editor-keys.mjs';
import { lockMouse } from './mouse-look.mjs';

export { normalizeTakeEdit };

// Which camera each camera key picks; the keys themselves are the player's (editor-keys.mjs).
const CAMERA_ACTIONS = { cameraPov: 'pov', cameraFollow: 'follow', cameraWide: 'wide', cameraFree: 'free', cameraPath: 'path', cameraCuts: 'cuts' };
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
export function createReplayEditor({ $, stage, cameraSelect, enabled, currentTime, seek, duration, outMark, playerPose, clearance, view, changed, notify,
  saveLook, killTimes = () => [] }) {
  const keysDown = new Set();
  let free = createFreeCamera({ fov: 90 });
  let freeReady = false;
  let keys = [];
  let speedKeys = [];
  let cuts = [];
  let interpolation = 'smooth';
  let look = normalizeLook(DEFAULT_LOOK);
  let track = false;
  let handheld = 0;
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
  function cameraFor(time, pose) {
    // The Cuts camera films each stretch of the take with the camera its cut picked.
    const selected = mode() === 'cuts' ? cutModeAt(cuts, time) : mode();
    if (selected !== 'free' && selected !== 'path') return { mode: selected };
    ensureFree();
    let camera = selected === 'path' && keys.length ? sampleCameraPath(keys, time, interpolation) : { ...free };
    if (track && pose) {
      const aim = lookAtAngles(camera, { x: pose.x, y: (pose.eyeY ?? pose.y + 1.6) - 0.45, z: pose.z });
      camera = { ...camera, ...aim };
    }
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
    if (track) input.lookX = input.lookY = 0;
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
    if (axis && axis[0] !== 'roll' && !flightMode && mode() !== 'cuts' && !event.repeat) setMode('free');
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
    } else if (action === 'addSpeedKey') {
      event.preventDefault();
      addSpeedKey();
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

  // The Camera button: look through the film's camera (the path, or the cuts), or fly your own. Your own starts
  // where the film's camera was at the playhead.
  function filmCamera() { return mode() === 'path' || mode() === 'cuts'; }
  function toggleFilmCamera() {
    if (filmCamera()) return setMode('free', { fromPath: mode() === 'path' });
    if (keys.length > 1) return setMode('path');
    if (cuts.length) return setMode('cuts');
    notify('Key the camera with K (or a middle click) at two moments, and the film\u2019s camera flies between them.');
  }
  // Play Cine needs a camera path of two keys or a cut to play.
  function cineReady() { return keys.length > 1 || cuts.length > 0; }

  // ── Keys ──
  function addKey() {
    const t = currentTime();
    // Keying from first person, follow or wide keys what is on screen: the free cam starts from the view first.
    if (!usesEditorCamera() && mode() !== 'cuts') setMode('free');
    const pose = mode() === 'path' && keys.length ? sampleCameraPath(keys, t, interpolation) : (ensureFree(), free);
    const existing = keys.some(key => Math.abs(key.t - t) <= KEY_SNAP_SECONDS);
    remember();
    keys = upsertCameraKey(keys, { ...pose, t }, KEY_SNAP_SECONDS);
    notify(existing ? `Updated the camera key at ${formatSeconds(t)}.` : `Added a camera key at ${formatSeconds(t)}.`);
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
  // Ready-made shots replace the keys between the playhead and the out mark (or the next four seconds).
  $('cam-shot').replaceChildren(...Object.entries(CAMERA_SHOTS).map(([value, label]) =>
    Object.assign(document.createElement('option'), { value, textContent: label })));
  $('cam-shot-add').onclick = () => {
    const start = currentTime();
    const out = outMark();
    const end = out - start >= 0.5 ? out : Math.min(duration(), start + 4);
    if (end - start < 0.25) return notify('Move the playhead earlier to make room for the shot.');
    const shot = $('cam-shot').value;
    const created = cameraShotKeys(shot, playerPose, start, end, { fov: free.fov, clearance });
    remember();
    keys = normalizeCameraKeys([...keys.filter(key => key.t < start - 1e-3 || key.t > end + 1e-3), ...created]);
    track = true;
    refreshKeys();
    setMode('path');
    changed();
    notify(`${CAMERA_SHOTS[shot]} from ${formatSeconds(start)} to ${formatSeconds(end)}. Adjust any key, or press Clear to start over.`);
  };
  // ── Camera cuts ──
  $('cam-cut-mode').replaceChildren(...Object.entries(CUT_MODES).map(([value, label]) =>
    Object.assign(document.createElement('option'), { value, textContent: label, selected: value === 'follow' })));
  $('cam-cut-add').onclick = () => {
    const cutMode = $('cam-cut-mode').value;
    if (!CUT_MODES[cutMode]) return;
    const t = currentTime();
    remember();
    cuts = upsertCameraCut(cuts, { t, mode: cutMode }, KEY_SNAP_SECONDS);
    refreshKeys();
    setMode('cuts');
    changed();
    notify(`Cut to ${CUT_MODES[cutMode]} at ${formatSeconds(t)}. Cuts are on: Play Cine plays the edit and a render uses it.` +
      (cutMode === 'path' && keys.length < 2 ? ' Add camera keys for the path.' : ''));
  };
  $('cam-cut-clear').onclick = () => {
    if (!cuts.length) return;
    remember();
    cuts = [];
    if (mode() === 'cuts') setMode('pov');
    refreshKeys();
    changed();
    notify('Cleared the camera cuts. Ctrl+Z brings them back.');
  };
  // ── Speed ramp ──
  const formatSpeed = speed => `${speed}×`;
  $('speed-key-value').replaceChildren(...SPEED_RAMP_CHOICES.map(speed =>
    Object.assign(document.createElement('option'), { value: String(speed), textContent: formatSpeed(speed), selected: speed === 0.25 })));
  function addSpeedKey() {
    const t = currentTime();
    const speed = Number($('speed-key-value').value) || 1;
    const existing = speedKeys.some(key => Math.abs(key.t - t) <= KEY_SNAP_SECONDS);
    remember();
    speedKeys = upsertSpeedKey(speedKeys, { t, speed }, KEY_SNAP_SECONDS);
    notify(`${existing ? 'Updated the' : 'Added a'} ${formatSpeed(speed)} speed key at ${formatSeconds(t)}.` +
      (speedKeys.length === 1 ? ' Add another key to ramp back.' : ''));
    refreshKeys();
    changed();
  }
  $('speed-key-add').onclick = addSpeedKey;
  // Ready-made ramps sit around the playhead: scrub to the flick or kill, then add one.
  $('speed-ramp-shot').replaceChildren(...Object.entries(SPEED_RAMPS).map(([value, ramp]) =>
    Object.assign(document.createElement('option'), { value, textContent: ramp.name })));
  $('speed-ramp-add').onclick = () => {
    const ramp = $('speed-ramp-shot').value;
    if (!SPEED_RAMPS[ramp]) return;
    remember();
    speedKeys = applySpeedRamp(speedKeys, ramp, currentTime(), duration());
    notify(`${SPEED_RAMPS[ramp].name} at ${formatSeconds(currentTime())}. Edit or remove its keys below.`);
    refreshKeys();
    changed();
  };
  // The same ramp on every kill in the take, for a frag clip in one click.
  $('speed-ramp-kills').onclick = () => {
    const ramp = $('speed-ramp-shot').value;
    const times = killTimes();
    if (!SPEED_RAMPS[ramp] || !times.length) return;
    remember();
    speedKeys = applySpeedRampAt(speedKeys, ramp, times, duration());
    const which = times.length === 1 ? 'the kill' : times.length === 2 ? 'both kills' : `all ${times.length} kills`;
    notify(`${SPEED_RAMPS[ramp].name} on ${which}. Ctrl+Z takes it back.`);
    refreshKeys();
    changed();
  };
  $('speed-key-clear').onclick = () => {
    if (!speedKeys.length) return;
    remember();
    speedKeys = [];
    notify('Cleared the speed ramp. Ctrl+Z brings it back.');
    refreshKeys();
    changed();
  };

  // Follow, Wide and the cuts are options of the Camera page, not rows of the camera list.
  // The switch turning off goes back to the camera you had before the cuts, however the cuts were turned on (key, menu or switch).
  let beforeCuts = 'pov';
  let lastMode = cameraSelect.value;
  cameraSelect.addEventListener('change', () => {
    if (mode() === 'cuts' && lastMode !== 'cuts') beforeCuts = lastMode === 'path' ? 'free' : lastMode;
    lastMode = mode();
  });
  $('cam-view').onchange = () => { if ($('cam-view').value) setMode($('cam-view').value); };
  $('cam-cuts-on').onchange = () => {
    if ($('cam-cuts-on').checked) {
      setMode('cuts');
      if (!cuts.length) notify('Scrub to a moment, pick a camera under Cuts and add a cut: the camera switches there.');
    } else if (mode() === 'cuts') setMode(beforeCuts);
    refreshCameraControls();
  };
  $('cam-key-prev').onclick = () => jumpKey(-1);
  $('cam-key-next').onclick = () => jumpKey(1);
  $('cam-interp').onchange = () => { remember(); interpolation = $('cam-interp').value; changed(); };
  $('cam-track').onchange = () => { remember(); track = $('cam-track').checked; changed(); };
  $('cam-handheld').oninput = () => { remember('handheld'); handheld = $('cam-handheld').valueAsNumber; refreshCameraControls(); changed(); };
  $('cam-fov').oninput = () => {
    if (mode() === 'path') setMode('free', { fromPath: true });
    ensureFree();
    free.fov = $('cam-fov').valueAsNumber;
    refreshCameraControls();
    changed();
  };
  $('cam-speed').oninput = () => { free.speed = $('cam-speed').valueAsNumber; refreshCameraControls(); };

  function refreshCameraControls() {
    $('cam-fov').value = String(Math.round(free.fov));
    $('cam-fov-val').textContent = `${Math.round(free.fov)}°`;
    $('cam-speed').value = String(free.speed);
    $('cam-speed-val').textContent = `${free.speed.toFixed(free.speed < 2 ? 2 : 1)} m/s`;
    $('cam-handheld').value = String(handheld);
    $('cam-handheld-val').textContent = handheld > 0 ? `${Math.round(handheld * 100)}%` : 'Off';
    $('cam-track').checked = track;
    $('cam-interp').value = interpolation;
    // The Camera page's view strip: the path is the free cam keyed, and the cuts have a switch of their own.
    $('cam-view').value = mode() === 'path' ? 'free' : mode();
    $('cam-cuts-on').checked = mode() === 'cuts';
    const labels = { pov: 'First person', follow: 'Follow', wide: 'Wide', free: 'Free cam', path: keys.length > 1 ? 'Camera path' : 'Camera path (add keys)',
      cuts: cuts.length ? `Cuts (${cuts.length})` : 'Cuts (add cuts)' };
    $('cam-mode-label').textContent = labels[mode()] ?? '';
  }

  let markerHost;
  // Dragging a key's marker on the timeline retimes it, kept between its neighbours and snapped to 1/128 s.
  // A click without a drag jumps to the key.
  function draggableKey(mark, kind, key) {
    mark.onpointerdown = event => {
      if (!enabled() || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const list = kind === 'camera' ? keys : kind === 'speed' ? speedKeys : cuts;
      const index = list.indexOf(key);
      const total = duration();
      const rect = markerHost.getBoundingClientRect();
      if (index < 0 || !(total > 0) || !(rect.width > 0)) return;
      const low = index > 0 ? list[index - 1].t + KEY_SNAP_SECONDS : 0;
      const high = index < list.length - 1 ? list[index + 1].t - KEY_SNAP_SECONDS : total;
      let t = key.t;
      try { mark.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have nothing to capture */ }
      const stop = () => { mark.onpointermove = mark.onpointerup = mark.onpointercancel = null; };
      mark.onpointermove = moveEvent => {
        const raw = (moveEvent.clientX - rect.left) / rect.width * total;
        t = Math.min(high, Math.max(low, Math.round(raw * 128) / 128));
        mark.style.left = `${100 * Math.min(1, t / total)}%`;
        mark.title = formatSeconds(t);
      };
      mark.onpointercancel = () => { stop(); refreshKeys(); };
      mark.onpointerup = () => {
        stop();
        if (Math.abs(t - key.t) < 1e-4) return seek(key.t);
        remember();
        if (kind === 'camera') keys = normalizeCameraKeys(keys.map(row => row === key ? { ...row, t } : row));
        else if (kind === 'speed') speedKeys = normalizeSpeedKeys(speedKeys.map(row => row === key ? { ...row, t } : row));
        else cuts = normalizeCameraCuts(cuts.map(row => row === key ? { ...row, t } : row));
        refreshKeys();
        changed();
        seek(t);
        notify(`Moved the ${kind === 'cut' ? 'cut' : `${kind} key`} to ${formatSeconds(t)}. Ctrl+Z puts it back.`);
      };
    };
  }
  function refreshKeys() {
    $('cam-key-count').textContent = `${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`;
    const list = $('cam-key-list');
    list.replaceChildren(...keys.map(key => {
      const item = document.createElement('li');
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
    $('speed-key-count').textContent = speedKeys.length ? `${speedKeys.length} ${speedKeys.length === 1 ? 'key' : 'keys'}` : 'Off';
    $('speed-key-list').replaceChildren(...speedKeys.map(key => {
      const item = document.createElement('li');
      const jump = Object.assign(document.createElement('button'), { type: 'button', textContent: formatSeconds(key.t),
        title: `Go to ${formatSeconds(key.t)}` });
      jump.onclick = () => seek(key.t);
      const detail = Object.assign(document.createElement('span'), { className: 'fine-print', textContent: formatSpeed(key.speed) });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'icon', textContent: '×',
        title: 'Delete this speed key' });
      remove.onclick = () => { remember(); speedKeys = removeSpeedKey(speedKeys, key.t, 1e-4); refreshKeys(); changed(); };
      item.append(jump, detail, remove);
      return item;
    }));
    $('cam-cut-count').textContent = cuts.length ? `${cuts.length} ${cuts.length === 1 ? 'cut' : 'cuts'}` : 'None';
    $('cam-cut-list').replaceChildren(...cuts.map(cut => {
      const item = document.createElement('li');
      const jump = Object.assign(document.createElement('button'), { type: 'button', textContent: formatSeconds(cut.t),
        title: `Go to ${formatSeconds(cut.t)}` });
      jump.onclick = () => seek(cut.t);
      const detail = Object.assign(document.createElement('span'), { className: `fine-print cut-label cut-${cut.mode}`, textContent: CUT_MODES[cut.mode] });
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'icon', textContent: '×',
        title: 'Delete this cut' });
      remove.onclick = () => { remember(); cuts = removeCameraCut(cuts, cut.t, 1e-4); refreshKeys(); changed(); };
      item.append(jump, detail, remove);
      return item;
    }));
    markerHost ??= $('cam-key-markers');
    const total = duration();
    if (markerHost) {
      const marker = (t, className, title, kind, key) => {
        const mark = document.createElement('i');
        mark.className = className;
        mark.style.left = `${100 * Math.min(1, t / total)}%`;
        mark.title = `${title} (drag to move)`;
        draggableKey(mark, kind, key);
        return mark;
      };
      // Each stretch between cuts shows as a band in its camera's colour, with a draggable flag at the cut.
      const band = ([start, end, cutMode]) => {
        const span = document.createElement('i');
        span.className = `cam-cut-band cut-${cutMode}`;
        span.style.left = `${100 * start / total}%`;
        span.style.width = `${100 * (end - start) / total}%`;
        return span;
      };
      markerHost.replaceChildren(...(total > 0 ? [
        ...cutSpans(cuts, total).map(band),
        ...cuts.map(cut => marker(cut.t, `cam-cut-marker cut-${cut.mode}`, `${CUT_MODES[cut.mode]} from ${formatSeconds(cut.t)}`, 'cut', cut)),
        ...keys.map(key => marker(key.t, 'cam-key-marker', `Camera key ${formatSeconds(key.t)}`, 'camera', key)),
        ...speedKeys.map(key => marker(key.t, 'speed-key-marker', `${formatSpeed(key.speed)} from ${formatSeconds(key.t)}`, 'speed', key)),
      ] : []));
    }
    refreshCameraControls();
    refreshEnabled();
  }

  function refreshEnabled() {
    const on = enabled();
    for (const id of ['cam-view', 'cam-cuts-on', 'cam-fov', 'cam-speed', 'cam-handheld', 'cam-track', 'cam-key-add', 'cam-interp', 'cam-shot', 'cam-shot-add',
      'look-preset', 'look-reset', 'look-fogColor', 'look-sunColor', 'look-ambientColor', 'look-letterbox', 'speed-key-value', 'speed-key-add', 'speed-ramp-shot', 'speed-ramp-add']) $(id).disabled = !on;
    for (const id of ['cam-key-delete', 'cam-key-clear', 'cam-key-prev', 'cam-key-next']) $(id).disabled = !on || !keys.length;
    $('cam-cut-mode').disabled = $('cam-cut-add').disabled = !on;
    $('cam-cut-clear').disabled = !on || !cuts.length;
    $('speed-key-clear').disabled = !on || !speedKeys.length;
    $('speed-ramp-kills').disabled = !on || !killTimes().length;
    for (const host of ['look-controls', 'world-controls']) for (const input of $(host).querySelectorAll('input')) input.disabled = !on;
    $('play-cine').disabled = !on || !cineReady();
    $('cam-toggle').disabled = !on;
    $('cam-toggle').setAttribute('aria-pressed', String(filmCamera()));
  }

  // ── Look ──
  const presetSelect = $('look-preset');
  presetSelect.replaceChildren(...Object.entries(LOOK_PRESETS).map(([id, preset]) =>
    Object.assign(document.createElement('option'), { value: id, textContent: preset.name })),
  Object.assign(document.createElement('option'), { value: 'custom', textContent: 'Custom', hidden: true }));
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
  presetSelect.onchange = () => { remember(); setLook(lookForPreset(presetSelect.value)); };
  $('look-reset').onclick = () => { remember(); setLook(lookForPreset('default')); };
  $('look-fogColor').oninput = () => updateLook({ fogColor: $('look-fogColor').value, preset: 'custom' }, 'fogColor');
  $('look-sunColor').oninput = () => updateLook({ sunColor: $('look-sunColor').value, preset: 'custom' }, 'sunColor');
  $('look-ambientColor').oninput = () => updateLook({ ambientColor: $('look-ambientColor').value, preset: 'custom' }, 'ambientColor');
  $('look-letterbox').onchange = () => updateLook({ letterbox: Number($('look-letterbox').value), preset: 'custom' });

  function updateLook(values, tag) {
    remember(tag);
    setLook({ ...look, ...values });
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
    presetSelect.value = look.preset;
    $('look-preset-label').textContent = LOOK_PRESETS[look.preset]?.name ?? 'Custom';
    $('look-fogColor').value = look.fogColor;
    $('look-sunColor').value = look.sunColor;
    $('look-ambientColor').value = look.ambientColor;
    $('look-letterbox').value = String(look.letterbox);
  }

  // ── Undo ──
  const editState = () => ({ keys, speedKeys, cuts, interpolation, track, handheld, look });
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
    ({ keys, speedKeys, cuts, interpolation, track, handheld } = state);
    lastChange = { tag: '', at: 0 };
    setLook(state.look);
    refreshKeys();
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
    speedKeys = parsed?.speedKeys ?? [];
    cuts = parsed?.cameraCuts ?? [];
    interpolation = parsed?.interpolation ?? 'smooth';
    track = parsed?.track ?? false;
    handheld = parsed?.handheld ?? 0;
    freeReady = false;
    setLook(parsed?.look ?? fallbackLook ?? DEFAULT_LOOK, { persist: false });
    if ((cameraSelect.value === 'path' && !keys.length) || (cameraSelect.value === 'cuts' && !cuts.length)) cameraSelect.value = 'pov';
    refreshKeys();
    return parsed;
  }

  function snapshot(trim) {
    return normalizeTakeEdit({ cameraKeys: keys, speedKeys, cameraCuts: cuts, interpolation, look, track, handheld, ...trim });
  }

  function hasEdit() { return keys.length > 0 || speedKeys.length > 0 || cuts.length > 0 || look.preset !== 'default' || track || handheld > 0; }

  return {
    cameraFor, step, loadTake, snapshot, hasEdit, refreshEnabled, refreshKeys, refreshCameraControls, undo, redo,
    /** Whether this Ctrl chord is a fly key (Ctrl held down in the free cam) rather than a shortcut. */
    flyChord: event => (event.ctrlKey || event.metaKey) && chordFor(event) === 'fly',
    /** The free cam's pose (a copy), for checks and the debug hook. */
    get freeCamera() { return { ...free }; },
    /** Whether there is an edit to undo or redo. */
    get canUndo() { return history.length > 0; },
    get canRedo() { return future.length > 0; },
    get look() { return look; },
    /** The current speed keys. Edits replace the array, so a changed ramp is a different object. */
    get speedKeys() { return speedKeys; },
    /** The camera path's keys and interpolation. Edits replace the key array. */
    get cameraKeys() { return keys; },
    get interpolation() { return interpolation; },
    /** The camera cuts, in time order. Edits replace the array. */
    get cameraCuts() { return cuts; },
    /** The camera filming at take time `t`: the selected one, or the cut's under the Cuts camera. */
    modeAt: t => mode() === 'cuts' ? cutModeAt(cuts, t) : mode(),
    /** The ramp's factor at take time `t` (1 without speed keys). */
    rampAt: t => speedAt(speedKeys, t, 1),
    /** Output-to-take time map for an export of [start, end] at `base` speed. */
    timeMap: (start, end, base = 1) => createTimeMap(speedKeys, start, end, base),
    applyLookTo(target) { target?.setLook?.(look); },
    setMode,
    toggleFilmCamera,
    get filmCamera() { return filmCamera(); },
    get cineReady() { return cineReady(); },
    resetFreeCamera() { freeReady = false; },
  };
}
