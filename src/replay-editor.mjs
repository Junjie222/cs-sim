import {
  adjustCameraFov, adjustFreeCameraSpeed, CAMERA_KEY_EASES, CAMERA_MATH, createFreeCamera, normalizeCameraPose, normalizeKeyEase,
  retimeCameraKeys, shakeCamera, stepFreeCamera,
} from './editor-camera.mjs';
import { anglesTo } from './camera-aim.mjs';
import { anchorCameraPose, CHEST_HEIGHT, keysForNewRig, normalizeCameraRig, pathCameraAt, rigStart } from './camera-rig.mjs';
import { cameraById, cameraId, cameraName, selectCamera } from './film-cameras.mjs';
import { cameraPoseAt, cutsBehind, shotAt, shotSpan, shotViewAt } from './film-shots.mjs';
import { createGlide } from './camera-glide.mjs';
import { clickKeyPick, isKeyPicked, previewSpan, targetKeyTimes } from './key-picks.mjs';
import { copyPicked, dropPicked, keepPicks, movePicked, moveRange, pasteCopied, pickAll, pickCount, picksOf, withPicks } from './film-selection.mjs';
import { cameraLaneKeys, effectLaneKeys } from './film-lanes.mjs';
import { createFilmClock } from './film-time.mjs';
import { normalizeLoop, normalizeMarkers, normalizeRange, rangeSpan } from './film-marks.mjs';
import { retimeFilm } from './film-retime.mjs';
import { formatTime as formatSeconds } from './timecode.mjs';
import { createEditorRegistry } from './editor-registry.mjs';
import { CAMERA_TRACKS, putTrackKey, trackValue } from './camera-tracks.mjs';
import { createKeyLane, laneTime } from './key-lane.mjs';
import { createFilmHistory } from './film-history.mjs';
import {
  cameraMoves, createFilm, dropCameraKeys, easeCameraKeys, editFromFilm, filmFromEdit, filmHasEdit, keyNear, KEY_SNAP_SECONDS,
  moveCameraKeys, putCameraKey, withCamera,
} from './film-model.mjs';
import { snapTargets } from './timeline-snap.mjs';
import { LOOK_FIELDS, LOOK_PRESETS, lookForPreset, normalizeLook } from './editor-look.mjs';
import { SKY_PRESETS } from './custom-sky.mjs';
import { EXTRA_COLOR_LABELS, LOOK_CHOICES, sceneSettings } from './look-extra.mjs';
import { lookPresetFile, normalizeUserLooks, parseLookPreset, saveUserLook } from './look-preset.mjs';
import { createGraphEditor } from './graph-editor.mjs';
import { createCameraGraph } from './camera-graph.mjs';
import { keyRows, removeTrackKey, sameLook, sampleLookTracks, setTrackKey, trackCount, trackKeyAt } from './look-tracks.mjs';
import { normalizeTakeEdit, normalizeTakeFinishes } from './take-edit.mjs';
import { applyTakeViewmodelPreset, normalizeTakeViewmodel, takeViewmodelFromSettings } from './editor-viewmodel.mjs';
import { normalizeRagdollTuning, RAGDOLL_TUNING_DEFAULT, RAGDOLL_TUNING_PRESETS } from './ragdoll-tuning.mjs';
import { keymap, keyName, mouseButtonCode } from './editor-keys.mjs';
import { createEditorKeyboard } from './editor-keyboard.mjs';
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
// Light and weather belong to the Scene tab; the rest of the sliders to Look.
const WORLD_GROUPS = new Set(['Light', 'Sun', 'Weather', 'Atmosphere', 'Reflections']);
const EXTRA_LABELS = { fogColor: 'Fog colour', sunColor: 'Sun colour', ambientColor: 'Ambient colour', letterbox: 'Letterbox', skybox: 'Sky', ...EXTRA_COLOR_LABELS };
const labelFor = prop => LOOK_FIELDS[prop]?.label ?? EXTRA_LABELS[prop] ?? LOOK_CHOICES[prop]?.label ?? prop;

const keyTimes = keys => keys.map(key => key.t);

/**
 * Owns the film being edited (film-model.mjs), the replay editor's camera (free cam, keyed path, tracking and handheld) and the
 * look panel. The app supplies the playhead and the view; the editor answers which camera to draw each frame. `rangeEdited()` runs
 * after somebody moved the marks (not for an undo or another take).
 *
 * Everything in here is in film seconds: the playhead, the keys, the marks. `duration` and `subjectAt` are the take's, and
 * `clock` (film-time.mjs) turns one into the other. `retimed(t)` tells the app that the playhead's moment is now at film second
 * `t`, because the film's time changed.
 */
export function createReplayEditor({ $, stage, cameraSelect, enabled, currentTime, seek, duration: takeSeconds, view, changed, notify, saveLook,
  userLooks = () => [], saveUserLooks, exportPreset, mapName, viewmodelSettings, takeWeapons = () => null, finishesChanged,
  subjectAt: takeSubjectAt, eyesAt: takeEyesAt, chaseAt: takeChaseAt, downAt: takeDownAt, retimed = seek, highlights = () => [], rangeEdited = () => {} }) {
  // Everything the take saves is in the film. The variables below it are only how the editor is looking at it right now.
  const history = createFilmHistory(createFilm());
  const film = () => history.film;
  const filmCam = () => history.film.camera;
  let free = createFreeCamera({ fov: 90 });
  let freeReady = false;
  // The keys picked on the timeline or in the list, by lane (film-selection.mjs). Only a click, a sweep or a drag picks: with none
  // picked, Delete and Key ease mean the camera key the playhead is on.
  let selection = {};
  const laneKeys = new Map();
  const cameraPicks = () => picksOf(selection, 'camera');
  let copied = null;
  const filmListeners = new Set();
  const diamonds = new Map();
  // The panels that show settings of the look (look-tools.mjs).
  const lookListeners = new Set();
  const graphs = [];
  let lastSampled = null;
  let lastLookSync = 0;
  let dragging = false;
  const lookDelta = [0, 0];
  // Whether the stage holds the pointer lock.
  let locked = false;

  // Film seconds to take seconds and back, for the film as it is now.
  let clockNow = createFilmClock(undefined, 0);
  function clock() {
    const { time } = film();
    const take = takeSeconds();
    if (clockNow.time !== time || clockNow.takeSeconds !== Math.max(0, take || 0)) clockNow = createFilmClock(time, take);
    return clockNow;
  }
  const duration = () => clock().duration;
  // Where what `camera` follows is at film second `t`: the recorded player, unless it names a bot (camera-subject.mjs).
  const subjectAt = takeSubjectAt && ((t, camera = filmCam()) => takeSubjectAt(clock().takeAt(t), camera));
  const eyesAt = takeEyesAt && (t => takeEyesAt(clock().takeAt(t)));
  // Where the game's own Follow and Wide stand at film second `t`.
  const chaseAt = takeChaseAt && ((view, t) => takeChaseAt(view, clock().takeAt(t)));
  /** What to add to a message when `subject` lies dead at film second `t`, so a picture of the ground is no surprise. */
  const bodyNote = (subject, t = currentTime(), what = 'the picture') => {
    const name = takeDownAt?.(clock().takeAt(t), subject);
    return name ? ` ${name} is dead here, so ${what} follows the body on the ground.` : '';
  };
  /** The same for what `camera` follows, which can be a place or a grenade. */
  const followNote = (camera, t) => camera.rig === 'own' || camera.point || camera.grenade !== undefined ? '' : bodyNote(camera.subject, t);
  const gameView = (view, t) => (view === 'pov' ? eyesAt?.(t) : view === 'follow' || view === 'wide' ? chaseAt?.(view, t) : null) ?? null;

  const mode = () => cameraSelect.value;
  const usesEditorCamera = () => mode() === 'free' || mode() === 'path';
  /** The film camera's pose at `t`, or undefined without keys. */
  const filmPose = t => pathCameraAt(filmCam(), t, subjectAt);
  // A film with shots is watched as it cuts, until one camera is looked through on its own.
  let solo = false;
  const cutting = () => Boolean(film().shots) && !solo;
  const shotCamera = t => { const { camera } = shotAt(film().shots, t); return typeof camera === 'number' ? camera : null; };

  // ── Edits ──
  /**
   * The one way the film changes: replaces the parts in `change` as one undo step called `label`. Changes that share a `gesture`
   * id (a slider's) are one step for as long as the pointer is down. False when nothing changed.
   */
  function edit(label, change, { gesture } = {}) {
    const before = film();
    if (Object.keys(change).every(part => change[part] === before[part]) || !history.apply(label, { ...before, ...change }, { gesture })) {
      nextSelection = null;
      return false;
    }
    showFilm(before);
    return true;
  }
  /** The same for the film's camera. `patch` comes from film-model.mjs, which answers null when there is nothing to do. */
  const editCamera = (label, patch, options) => Boolean(patch) && edit(label, { camera: withCamera(film(), patch).camera }, options);

  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  /**
   * Changes what bends the film's time (film-time.mjs has the edits). Camera keys, effect keys, markers, marks and the loop go along
   * with their moment of the take (film-retime.mjs). False when nothing changed.
   */
  function editTime(label, time, options) {
    if (same(time, film().time)) return false;
    // A slider moves everything from where it was when the drag began: a freeze pulled short and long again keeps its keys apart.
    const { film: next, dropped } = retimeFilm(history.baseOf(options?.gesture), time, takeSeconds());
    if (!edit(label, { ...next, look: film().look }, options)) return false;
    return { dropped };
  }
  const editRange = (label, range, options) => {
    const next = normalizeRange(range, duration()), before = film().range;
    // Marks that are there already are still what the render should cover now.
    if (same(next, before)) { rangeEdited(); return false; }
    if (!edit(label, { range: next }, options)) return false;
    rangeEdited(before ?? null);
    return true;
  };
  const editLoop = (label, loop, options) => {
    const next = normalizeLoop(loop);
    return !same(next, film().loop) && edit(label, { loop: next }, options);
  };
  const editMarkers = (label, markers, options) => {
    const next = normalizeMarkers(markers);
    return !same(next, film().markers) && edit(label, { markers: next }, options);
  };

  /** Brings the screen up to date with the film, for the parts that differ from `before`. Edits, undo and redo all end here. */
  let nextSelection = null;
  function showFilm(before) {
    const now = film();
    const bent = now.time !== before.time;
    if (bent) {
      // The playhead and the picked keys stay on their moment of the take.
      const then = createFilmClock(before.time, takeSeconds());
      const place = t => clock().place(then.locate(t), { near: true });
      if (!nextSelection) selection = Object.fromEntries(Object.entries(selection).map(([id, row]) => [id, { times: row.times.map(place), anchor: row.anchor === null ? null : place(row.anchor) }]));
      diamondTime = Number.NaN;
      retimed(place(currentTime()));
    }
    selection = keepPicks(nextSelection ?? selection, laneKeys, now);
    const repicked = nextSelection !== null;
    nextSelection = null;
    const keyed = bent || now.lookTracks !== before.lookTracks;
    if (keyed) lastSampled = null;
    if (now.look !== before.look) {
      view()?.setLook?.(now.look);
      refreshLook();
      saveLook?.(now.look);
    }
    if (bent || now.camera.keys !== before.camera.keys) refreshKeys();
    else if (now.camera !== before.camera) refreshCameraControls();
    if (now.shots !== before.shots || now.others !== before.others) {
      if (!now.shots) solo = false;
      refreshEnabled();
      refreshCameraControls();
    }
    if (keyed) refreshLookKeys();
    if (repicked) refreshLanes();
    if (now.viewmodel !== before.viewmodel) refreshViewmodel();
    if (now.finishes !== before.finishes) {
      refreshFinishes();
      finishesChanged?.();
    }
    if (now.ragdoll !== before.ragdoll) refreshRagdoll();
    changed();
    for (const listener of filmListeners) listener(now, before);
  }
  function stepHistory(move, done, none) {
    const before = film();
    const label = move();
    if (!label) return notify(none);
    showFilm(before);
    notify(`${done}: ${label}.`);
  }
  const undo = () => stepHistory(history.undo, 'Undone', 'Nothing to undo.');
  const redo = () => stepHistory(history.redo, 'Redone', 'Nothing to redo.');
  /** Goes back (or on) to where the first `count` steps of the history are done. */
  function goToStep(count) {
    const before = film();
    if (!history.go(count)) return;
    showFilm(before);
    notify(history.undoLabel ? `Back to: ${history.undoLabel}.` : 'Back to the start.');
  }

  // One press of the pointer is one gesture, so a slider drag is one undo step however long it takes.
  document.addEventListener('pointerdown', () => { if (enabled()) history.hold(); }, true);
  const endGesture = () => {
    // A control still held when its drag was given up shows what the pointer left on it, not the film's value.
    if (!history.release()) return;
    refreshLook();
    refreshCameraControls();
    refreshViewmodel();
    for (const listener of filmListeners) listener(film(), film());
  };
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, endGesture, true);
  // A drag that shows where it would go and edits the film when it is let go, such as a marker's: what gives it up.
  let ownDrag = null;
  function holdDrag(giveUp) {
    ownDrag = giveUp;
    return () => { if (ownDrag === giveUp) ownDrag = null; };
  }
  // Esc during a drag: keys and a sweep go back to where they were, a slider's edit is taken back whole.
  function cancelDrag() {
    if (ownDrag) return ownDrag();
    const lane = lanes.find(entry => entry.dragging);
    if (lane) return lane.cancel();
    const before = film();
    const label = history.abandon();
    if (!label) return;
    showFilm(before);
    notify(`Left as it was: ${label}.`);
  }

  // ── Which camera ──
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
      catchUp();
      // Leaving the path for the free cam keeps the view where the film has it: its pose only, never a key's ease or anchor.
      // The film may be showing first person just now: then it is seeded from what is on screen like any other view.
      if ((fromPath || cameraSelect.value === 'path') && filmCam().keys.length && !(cutting() && shotCamera(currentTime()) === null)) {
        free = { ...normalizeCameraPose(filmPose(currentTime())), speed: free.speed };
        freeReady = true;
      } else seedFree();
    }
    cameraSelect.value = next;
    cameraSelect.dispatchEvent(new Event('change'));
  }

  /** Puts the free camera at `pose` and looks through it. */
  function flyFrom(pose) {
    free = { ...normalizeCameraPose({ ...free, ...pose }), speed: free.speed };
    freeReady = true;
    glide.stop();
    if (mode() !== 'free') {
      cameraSelect.value = 'free';
      cameraSelect.dispatchEvent(new Event('change'));
    }
    refreshCameraControls();
    changed();
  }

  // ── Which of the film's cameras ──
  /** Makes camera `id` the one that keys, rig and handheld go to. It changes nothing about the film, so it is no undo step. */
  function takeCamera(id) {
    const before = film();
    const next = selectCamera(before, id);
    if (next === before) return false;
    history.sync(next);
    // Picked keys belong to the camera they were picked on.
    selection = Object.fromEntries(Object.entries(selection).filter(([lane]) => lane !== 'camera'));
    refreshKeys();
    for (const listener of filmListeners) listener(next, before);
    return true;
  }
  /** Chooses a camera and looks through it alone; one without keys yet is flown first. */
  function chooseCamera(id) {
    takeCamera(id);
    solo = Boolean(film().shots);
    if (filmCam().keys.length) setMode('path'); else setMode('free');
    refreshCameraControls();
    changed();
  }
  /** Back to the film as it cuts. */
  function watchFilm() {
    solo = false;
    setMode('path');
    refreshCameraControls();
    changed();
  }

  // ── Camera for a frame ──
  const shotContext = { cameras: id => cameraById(film(), id), subjectAt, eyesAt, chaseAt };
  /** { mode, override, cut }: what view.mjs draws, and a number that changes with every cut (film-shots.mjs). */
  function cameraFor(time, selected = mode()) {
    if (selected !== 'free' && selected !== 'path') return { mode: selected };
    ensureFree();
    if (selected === 'path' && cutting()) return shotViewAt(film().shots, time, shotContext);
    const camera = filmCam();
    if (selected === 'path' && camera.keys.length) return { mode: 'free', override: cameraPoseAt(camera, time, subjectAt), cut: cutsBehind(camera.keys, time) };
    return { mode: 'free', override: shakeCamera({ ...free }, time, camera.handheld, camera.handheldPace, camera.math, cameraId(camera)) };
  }
  /** The film seconds [from, to) around `t` without a cut in the picture, so a frame blended over time stays in its shot. */
  function shotAround(t) {
    // Where a piece of the take was cut out the picture jumps for every camera.
    const part = clock().partAround(t);
    if (mode() !== 'path') return part;
    const shot = shotSpan(cutting() ? film().shots : undefined, t, cutting() ? id => cameraById(film(), id) : () => filmCam());
    return [Math.max(part[0], shot[0]), Math.min(part[1], shot[1])];
  }
  // What the 3D path preview draws (camera-path-preview.mjs), kept until the film's camera changes.
  let pathPreview;
  let pathPreviewOf = null;
  let pathPreviewTime;
  function cameraPathPreview() {
    const camera = filmCam();
    // A camera that tracks the player flies elsewhere once the film's time changes.
    if (pathPreviewOf !== camera || pathPreviewTime !== film().time) {
      // A line through the air does not need the hand to the millimetre: `rough` spares posing a body for every point of it.
      const rough = camera.rig === 'own' ? camera : { ...camera, rough: true };
      pathPreviewOf = camera;
      pathPreviewTime = film().time;
      const { keys, interpolation, math, rig } = camera;
      pathPreview = keys.length ? { keys, interpolation, math, rig, poseAt: t => pathCameraAt(rough, t, subjectAt) } : undefined;
    }
    return pathPreview;
  }

  // ── Input ──
  // The editor's only key listener (editor-keyboard.mjs). The shell and the app register their commands with it too.
  const keyboard = createEditorKeyboard({ keymap, enabled, flying: usesEditorCamera, looking: () => dragging, startFlying: () => setMode('free'),
    screen: () => document.body.classList.contains('screen-review') });
  const flight = { forward: 0, right: 0, up: 0, roll: 0, fast: false, slow: false, lookX: 0, lookY: 0 };
  // Flying that starts and stops softly (camera-glide.mjs); off unless it is turned up.
  const glide = createGlide();
  // What listens to the camera after every step (a flight being recorded). Usually nobody.
  const stepListeners = new Set();
  const viewListeners = new Set();
  let steppedAt = Number.NaN;
  /** In the film with its shots: the camera on screen becomes the one being worked on. */
  function catchUp() {
    if (mode() !== 'path' || !cutting()) return;
    const on = shotCamera(currentTime());
    if (on !== null && on !== cameraId(filmCam())) takeCamera(on);
  }
  function step(dt) {
    // The camera being worked on is the one on screen, so its keys and controls are the ones shown.
    // While the film plays it waits: rebuilding the panels at every cut would cost frames.
    const t = currentTime();
    if (film().shots && t === steppedAt && enabled() && !history.gestureOpen && !lanes.some(entry => entry.dragging)) catchUp();
    steppedAt = t;
    const moved = stepFlight(dt);
    for (const listener of stepListeners) listener(currentTime(), free, mode());
    return moved;
  }
  function stepFlight(dt) {
    if (!enabled() || !usesEditorCamera()) {
      lookDelta[0] = lookDelta[1] = 0;
      glide.stop();
      if (!enabled() && (dragging || !keyboard.idle)) { keyboard.reset(); endDrag(); }
      return false;
    }
    keyboard.fly(flight, mode() === 'path');
    [flight.lookX, flight.lookY] = lookDelta;
    lookDelta[0] = lookDelta[1] = 0;
    // Rolling to a stop never pulls the view off the film: only your own hand does.
    if (mode() === 'path' && !flight.forward && !flight.right && !flight.up && !flight.roll && !flight.lookX && !flight.lookY) glide.stop();
    else glide.apply(flight, dt);
    if (!flight.forward && !flight.right && !flight.up && !flight.roll && !flight.lookX && !flight.lookY) {
      // On foot he still comes down to the ground when the keys are let go in the air.
      return Boolean(walk) && mode() === 'free' && freeReady && walk(free, { x: free.x, y: free.y, z: free.z }, flight, dt);
    }
    if (mode() === 'path') setMode('free', { fromPath: true });
    ensureFree();
    const from = walk && { x: free.x, y: free.y, z: free.z };
    let moved = stepFreeCamera(free, flight, dt);
    if (walk) moved = walk(free, from, flight, dt) || moved;
    if (moved) refreshCameraControls();
    return moved;
  }

  // The press leaves whatever control had the keyboard (a dropdown, a slider, a text box), so the keys fly the camera at once.
  // The press is cancelled (so it does not select or scroll), which also stops the browser moving the focus: do it here.
  const releaseFocus = () => {
    const active = document.activeElement;
    if (active && active !== document.body) active.blur?.();
  };
  // The middle and side mouse buttons are keys of the keymap (MouseMiddle, MouseBack, MouseForward): a press anywhere in the
  // editor outside a dialog runs what they are bound to, the way a key does (and is held until released, so a fly action bound
  // to one works like a key). Middle click keys the camera by default.
  document.addEventListener('mousedown', event => {
    const code = mouseButtonCode(event);
    if (!code || !enabled() || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (event.target === stage || stage.contains(event.target)) releaseFocus();
    keyboard.press({ code, shiftKey: event.shiftKey, altKey: event.altKey });
  });
  document.addEventListener('mouseup', event => {
    const code = mouseButtonCode(event);
    if (code) keyboard.release({ code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, altKey: event.altKey });
  });
  // Without this the browser scrolls on a middle press and goes back or forward on the side buttons.
  document.addEventListener('auxclick', event => { if (mouseButtonCode(event) && enabled()) event.preventDefault(); });
  stage.addEventListener('pointerdown', event => {
    if (!enabled() || event.button !== 2) return;
    releaseFocus();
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
    // Looking around starts the free cam; a right click that does not move is the menu's (stage-menu.mjs).
    if (!usesEditorCamera()) setMode('free');
    lookDelta[0] += event.movementX * LOOK_SENSITIVITY * (free.fov / 90);
    lookDelta[1] += event.movementY * LOOK_SENSITIVITY * (free.fov / 90);
  });
  stage.addEventListener('contextmenu', event => { if (enabled()) event.preventDefault(); });
  stage.addEventListener('wheel', event => {
    if (!enabled() || !usesEditorCamera()) return;
    event.preventDefault();
    if (mode() === 'path') setMode('free', { fromPath: true });
    ensureFree();
    // The wheel zooms (field of view), also while flying; fly speed has its own keys, or the wheel when it is set to that.
    const steps = Math.sign(event.deltaY);
    if (wheelSpeed) return changeFlySpeed(-steps);
    notify(`Field of view ${Math.round(adjustCameraFov(free, steps))}°`);
    refreshCameraControls();
    changed();
  }, { passive: false });
  window.addEventListener('blur', () => { keyboard.reset(); endDrag(); endGesture(); });

  let wheelSpeed = false, walk = null;
  // Fly speed has keys as well as the slider; either says what it is now.
  function changeFlySpeed(direction) {
    ensureFree();
    adjustFreeCameraSpeed(free, direction);
    refreshCameraControls();
    notify(`Fly speed ${free.speed.toFixed(free.speed < 2 ? 2 : 1)} m/s`);
  }
  function levelCamera() {
    free.roll = 0;
    refreshCameraControls();
    changed();
  }
  const registry = createEditorRegistry({ keyboard, keymap });
  registry.onAdd((kind, rows) => { if (kind === 'lane') for (const lane of rows) if (lane.keys) laneKeys.set(lane.id, lane.keys); });
  keyboard.handle({
    ...Object.fromEntries(Object.entries(CAMERA_ACTIONS).map(([command, camera]) => [command, camera === 'path' ? watchFilm : () => setMode(camera)])),
    undo, redo, cancelDrag,
    addKey: () => addKey(),
    deleteKey: () => deleteKey(),
    keyPrev: () => jumpKey(-1),
    keyNext: () => jumpKey(1),
    filmCamera: () => toggleFilmCamera(),
    rollLevel: levelCamera,
    flySlower: () => changeFlySpeed(-1),
    flyFaster: () => changeFlySpeed(1),
    graph: () => setGraphOpen(!graphOpen),
  });
  keyboard.provide({ dragging: () => ownDrag !== null || lanes.some(entry => entry.dragging) || history.gestureOpen });

  // The Camera button: look through the film's camera (the path), or fly your own. Your own starts where the path was at the playhead.
  function filmCamera() { return mode() === 'path'; }
  function toggleFilmCamera() {
    if (filmCamera()) return setMode('free', { fromPath: true });
    if (cineReady()) return setMode('path');
    notify('Key the camera with K at two moments to make a path.');
  }
  // Play Cine needs a camera path of two keys, or shots.
  function cineReady() {
    const { keys, rig } = filmCam();
    // One key is enough for a camera that somebody else moves.
    return Boolean(film().shots) || keys.length > 1 || (keys.length === 1 && rig !== 'own');
  }
  /** Where Play Cine starts and ends: the camera's keys, or the whole film when it cuts between cameras or rides along. */
  function cineSpan() {
    const { keys } = filmCam();
    return cutting() || keys.length < 2 ? { start: 0, end: duration() } : { start: keys[0].t, end: keys.at(-1).t };
  }

  // ── Keys ──
  // The key just added or updated, so its row and diamond flash once.
  let justKeyed = null;
  const targetTimes = () => targetKeyTimes(cameraPicks(), filmCam().keys, currentTime());
  function addKey() {
    const t = currentTime();
    if (mode() === 'path' && cutting() && shotCamera(t) === null) return notify('No camera of yours is on here. Pick one in the Cameras list, or fly with V.');
    catchUp();
    // Keying from first person, follow or wide keys what is on screen: the free cam starts from the view first.
    if (!usesEditorCamera()) {
      // The picture may still be the one before the playhead was put here, so the view is worked out and not read off it.
      const seen = gameView(mode(), t);
      setMode('free');
      if (seen) free = { ...normalizeCameraPose({ roll: 0, ...seen }), speed: free.speed };
    }
    // On the path the key is what the film's camera shows there, rig and all, so the shot does not change until you move it.
    const pose = (mode() === 'path' && filmPose(t)) || (ensureFree(), free);
    const updates = keyNear(filmCam().keys, t);
    justKeyed = t;
    // The playhead is on the new key, so Delete and Key ease already mean it. Picking it too would leave it picked when you move
    // on, and they would then change this key instead of the one you are looking at.
    selection = {};
    editCamera(updates ? 'Update camera key' : 'Add camera key',
      { ...putCameraKey(filmCam(), anchorCameraPose({ ...normalizeCameraPose(pose), t }, subjectAt?.(t))), ...keyedTracks(pose, t) });
    notify(`${updates ? 'Updated' : 'Added'} camera key ${filmCam().keys.indexOf(keyNear(filmCam().keys, t)) + 1} at ${formatSeconds(t)}${followNote(filmCam(), t) && `.${followNote(filmCam(), t)}`}`);
  }
  /** With a lens or roll track the keyed view's own value goes on it, where it differs from what the track has there. */
  function keyedTracks(pose, t) {
    let camera = filmCam();
    if (!camera.tracks || pose === undefined) return null;
    for (const [id, keys] of Object.entries(camera.tracks)) {
      const { read, apart } = CAMERA_TRACKS[id], is = trackValue(id, keys, t);
      let by = read(normalizeCameraPose(pose)) - is;
      if (id === 'roll') by = Math.atan2(Math.sin(by * Math.PI / 180), Math.cos(by * Math.PI / 180)) * 180 / Math.PI;
      if (Math.abs(by) > apart) camera = { ...camera, tracks: putTrackKey(camera, id, t, is + by) };
    }
    return camera === filmCam() ? null : { tracks: camera.tracks };
  }
  function deleteKey(times) {
    // Keys picked on other lanes go too, all in one step.
    const count = pickCount(selection);
    if (!times && count > cameraPicks().times.length) {
      edit(count === 1 ? 'Delete key' : `Delete ${count} keys`, dropPicked(film(), selection, laneKeys));
      return notify(`Deleted ${count === 1 ? 'the key' : `${count} keys`}. Ctrl+Z brings ${count === 1 ? 'it' : 'them'} back.`);
    }
    deleteCameraKeys(times ?? targetTimes());
  }
  function deleteCameraKeys(times) {
    const patch = dropCameraKeys(filmCam(), times);
    if (!patch) return notify('Move the playhead onto a key to delete it.');
    const count = filmCam().keys.length - patch.keys.length;
    editCamera(count === 1 ? 'Delete camera key' : `Delete ${count} camera keys`, patch);
    notify(count === 1 ? `Deleted the camera key at ${formatSeconds(times[0])}. Ctrl+Z brings it back.`
      : `Deleted ${count} camera keys. Ctrl+Z brings them back.`);
  }
  function setKeyEase(ease) {
    if (!CAMERA_KEY_EASES.includes(ease)) return;
    const times = targetTimes();
    if (!times.length) {
      refreshKeyEase();
      return notify('Select a camera key or move the playhead onto one.');
    }
    const original = filmCam().math !== CAMERA_MATH;
    if (!editCamera('Key ease', easeCameraKeys(filmCam(), times, ease))) return;
    notify(`Set ${times.length === 1 ? 'key' : `${times.length} keys`} to ${ease}.${original ? ' This film now uses the new camera motion; Ctrl+Z goes back.' : ''}`);
  }
  function retimeKeys() {
    const { keys } = filmCam();
    if (keys.length < 2) return notify('Add at least two camera keys to space them evenly.');
    const step = Number($('cam-seg-seconds')?.value);
    if (!Number.isFinite(step) || step <= 0) return notify('Enter a positive step duration in seconds.');
    const next = retimeCameraKeys(keys, step, duration());
    const times = keyTimes(next.filter((_, index) => keys[index] && isKeyPicked(cameraPicks(), keys[index].t)));
    nextSelection = times.length ? { camera: { times, anchor: times[0] } } : {};
    editCamera('Space camera keys evenly', { keys: next });
    notify(`Spaced ${next.length} camera keys evenly across ${(next.at(-1).t - next[0].t).toFixed(2)} s.`);
  }
  const previewRange = () => previewSpan(cameraPicks(), keyTimes(filmCam().keys), currentTime());
  function jumpKey(direction) {
    const t = currentTime();
    const times = keyTimes(filmCam().keys);
    const target = direction < 0 ? times.findLast(at => at < t - 1e-3) : times.find(at => at > t + 1e-3);
    if (target === undefined) return;
    // Landing on a key makes it the one Delete and Key ease mean, so keys picked somewhere else are let go.
    if (pickCount(selection)) setSelection({});
    seek(target);
  }

  // ── The selection ── (one over all lanes: whatever is picked moves, copies and goes together)
  const lanes = [];
  function refreshLanes() {
    refreshKeys();
    refreshLookKeys();
    for (const lane of registry.lanes.all) lane.refresh?.();
  }
  function setSelection(next) {
    selection = keepPicks(next, laneKeys, film());
    refreshLanes();
  }
  /** What a lane's `picks` are over the shared selection. */
  const lanePicks = (id, host) => ({
    get: () => picksOf(selection, id),
    set: (next, options) => { selection = withPicks(selection, id, next, options); },
    others: () => pickCount(selection) === picksOf(selection, id).times.length ? []
      : [...($('timeline').querySelectorAll?.('.is-picked') ?? [])].filter(el => el.dataset.t !== undefined && !host.contains(el)),
  });
  // The thin line where a drag has stuck to something.
  function snapGuide(t) {
    const line = $('ed-snap-guide');
    line.hidden = t === null;
    if (t !== null) line.style.left = `${100 * t / duration()}%`;
  }
  /** What a drag sticks to: keys, kills and highlights, markers, freezes and cuts, the marks and the playhead. */
  function snapTimes(moving) {
    const { camera, lookTracks, markers, range, shots } = film();
    const now = clock();
    const { start, end } = rangeSpan(range, now.duration);
    return snapTargets({ cameraKeys: camera.keys, lookTracks, playhead: currentTime(), trimIn: start, trimOut: end, duration: now.duration, skipTimes: moving,
      highlights: [...highlights(), ...markers.map(marker => marker.t), ...(shots?.map(shot => shot.t).filter(t => !moving?.some?.(at => Math.abs(at - t) <= 1e-3)) ?? []), ...(now.identity ? [] : now.spans.map(span => span.f0))] });
  }
  /** Moves everything picked. Returns whether anything did. */
  function moveSelection(delta, label) {
    const count = pickCount(selection);
    const result = movePicked(film(), selection, laneKeys, delta);
    if (result.film === film()) { refreshLanes(); return false; }
    nextSelection = result.picks;
    return edit(label ?? (count === 1 ? 'Move key' : `Move ${count} keys`), result.film);
  }
  /**
   * A lane of keys that shares the selection, the snapping and the guide line: createKeyLane (key-lane.mjs) with those filled in.
   * `id` is the registered lane, whose `keys` adapter says what its keys are.
   */
  function keyLane(id, { move = (times, delta, { at }) => { if (moveSelection(delta)) seek(at); }, ...options }) {
    const lane = createKeyLane({ enabled, duration, seek, label: formatSeconds, gap: KEY_SNAP_SECONDS, times: () => laneKeys.get(id)?.times(film()) ?? [],
      redraw: refreshLanes, snapTo: snapTimes, guide: snapGuide, picks: lanePicks(id, options.host), lanes: () => lanes, ...options,
      move(times, delta, info) {
        const own = picksOf(selection, id).times.length;
        if (own && pickCount(selection) > own) {
          // The lane has already moved its own picks to where they will be.
          selection = { ...selection, [id]: { times, anchor: times[0] } };
          const { min, max } = moveRange(selection, duration());
          if (moveSelection(Math.max(min, Math.min(max, delta)))) seek(info.at);
        } else {
          selection = withPicks(selection, id, { times, anchor: times[0] });
          move(times, delta, info);
        }
      } });
    lanes.push(lane);
    return lane;
  }
  function copyKeys() {
    if (!pickCount(selection)) {
      const times = targetTimes();
      if (!times.length) { notify('Select keys to copy: click one, or drag across a lane.'); return false; }
      setSelection({ camera: { times, anchor: times[0] } });
    }
    copied = copyPicked(film(), selection, laneKeys);
    return Boolean(copied);
  }
  const some = count => count === 1 ? '1 key' : `${count} keys`;
  function pasteKeys(label = 'Paste') {
    if (!copied) return notify('Nothing copied yet. Select keys and press Ctrl+C.');
    const { film: next, picks, count } = pasteCopied(film(), copied, laneKeys, currentTime(), duration());
    nextSelection = picks;
    const left = copied.count - count;
    if (edit(`${label} ${some(count)}`, next)) notify(`${label === 'Paste' ? 'Pasted' : 'Duplicated'} ${some(count)} at the playhead.${left > 0 ? ` ${some(left)} would lie past the end of the film.` : ''}`);
    else nextSelection = null;
  }
  function nudgeKeys(direction) {
    if (!pickCount(selection)) {
      const times = targetTimes();
      if (!times.length) return notify('Select keys to nudge, or move the playhead onto one.');
      selection = { camera: { times, anchor: times[0] } };
    }
    const { min, max } = moveRange(selection, duration());
    const delta = Math.max(min, Math.min(max, direction / 128));
    if (delta) moveSelection(delta, `Nudge ${some(pickCount(selection))}`);
  }

  registry.commands.add(
    { id: 'selectAll', label: 'Select all keys', group: 'Edit', menu: 'edit', keys: ['Ctrl+KeyA'], run: () => {
      setSelection(pickAll(laneKeys, film()));
      notify(pickCount(selection) ? `Selected ${some(pickCount(selection))}.` : 'No keys to select yet.');
    } },
    { id: 'copyKeys', label: 'Copy keys', group: 'Edit', menu: 'edit', keys: ['Ctrl+KeyC'], run: () => { if (copyKeys()) notify(`Copied ${some(copied.count)}. Ctrl+V puts ${copied.count === 1 ? 'it' : 'them'} in at the playhead.`); } },
    { id: 'pasteKeys', label: 'Paste keys at the playhead', group: 'Edit', menu: 'edit', keys: ['Ctrl+KeyV'], run: () => pasteKeys() },
    { id: 'duplicateKeys', label: 'Duplicate keys at the playhead', group: 'Edit', menu: 'edit', keys: ['Ctrl+KeyD'], run: () => { if (copyKeys()) pasteKeys('Duplicate'); } },
    { id: 'nudgeBack', label: 'Nudge keys back one tick', group: 'Edit', menu: 'edit', keys: ['Alt+ArrowLeft'], repeat: true, run: () => nudgeKeys(-1) },
    { id: 'nudgeForward', label: 'Nudge keys forward one tick', group: 'Edit', menu: 'edit', keys: ['Alt+ArrowRight'], repeat: true, run: () => nudgeKeys(1) },
  );

  $('cam-key-add').onclick = addKey;
  $('cam-key-delete').onclick = () => deleteKey();
  $('cam-key-clear').onclick = () => {
    if (!filmCam().keys.length) return;
    editCamera('Clear camera path', { keys: [] });
    notify('Cleared the camera path. Ctrl+Z brings it back.');
  };
  $('cam-key-ease').onchange = () => setKeyEase($('cam-key-ease').value);
  $('cam-retime').onclick = retimeKeys;
  // Follow and Wide are options of the Camera page, not rows of the camera list.
  $('cam-view').onchange = () => { if ($('cam-view').value) setMode($('cam-view').value); };
  /**
   * Changes how the camera follows, or whom or what: { rig, subject, bone, turn }. Every key keeps its picture at its own moment; what
   * changes is how the camera gets from one to the next. Eyes and Mount start with a key of their own when there is none, and so does a
   * camera that watches a place or a grenade. `aim` turns every key to it.
   */
  function follow(label, patch, { aim = false, ...options } = {}) {
    const camera = filmCam();
    // Eyes and bodies are somebody's; and whoever is chosen takes the place of a spot or a grenade.
    if (['eyes', 'mount'].includes(patch.rig ?? camera.rig) || 'subject' in patch) patch = { point: undefined, grenade: undefined, ...patch };
    const next = { ...camera, ...patch };
    let keys = keysForNewRig(camera, subjectAt, next);
    const { rig } = next;
    const target = next.point || next.grenade !== undefined, own = !keys.length && (rig === 'eyes' || rig === 'mount' || Boolean(target));
    if (aim) keys = keys.map(key => key.anchor ? { ...key, ...anglesTo(key, { ...key.anchor, y: key.anchor.y + CHEST_HEIGHT }) } : key);
    if (own) {
      const subject = subjectAt?.(currentTime(), next);
      if (target && subject) {
        ensureFree();
        const from = normalizeCameraPose(mode() === 'free' ? free : gameView(mode(), currentTime()) ?? free);
        keys = [anchorCameraPose({ ...from, roll: 0, ...anglesTo(from, { ...subject, y: subject.y + CHEST_HEIGHT }), t: currentTime() }, subject)];
      } else
      if (subject) keys = [anchorCameraPose(rigStart(rig, subject, currentTime(), free.fov), subject)];
    }
    if (!editCamera(label, { ...patch, keys, ...(['orbit', 'eyes', 'mount'].includes(rig) && { math: CAMERA_MATH }) }, options)) return false;
    if (own && keys.length) { solo = Boolean(film().shots); setMode('path'); }
    const body = followNote(next);
    if (body) notify(body.trim());
    return true;
  }
  $('cam-rig').onchange = () => {
    const rig = normalizeCameraRig($('cam-rig').value);
    if (rig === filmCam().rig) return;
    follow('Track player', { rig });
    notify({ own: 'Camera follows its own path.', watch: 'Camera turns to watch the player.', follow: 'Camera rides with the player.', orbit: 'Camera goes round the player between its keys.',
      eyes: 'Camera looks out of the eyes. Fly and key it to look somewhere else.', mount: 'Camera sits on the body. Fly and key it to move it.' }[rig] + followNote(filmCam()));
  };
  $('cam-motion-upgrade').onclick = () => {
    if (editCamera('New camera motion', { math: CAMERA_MATH })) notify('This film now uses the new camera motion. Ctrl+Z goes back.');
  };
  $('cam-handheld').oninput = () => editCamera('Handheld', { handheld: $('cam-handheld').valueAsNumber }, { gesture: 'handheld' });
  $('cam-handheld-pace').oninput = () => editCamera('Handheld pace', { handheldPace: $('cam-handheld-pace').valueAsNumber }, { gesture: 'handheld-pace' });
  $('cam-fov').oninput = () => {
    // Switching out of a path refreshes the controls. Keep the actual slider input across that refresh.
    const fov = $('cam-fov').valueAsNumber;
    // A lens with a track of its own (camera-tracks.mjs) is changed there; without one the free cam takes over from the path.
    if (mode() === 'path' && filmCam().tracks?.lens) return void editCamera('Lens', { tracks: putTrackKey(filmCam(), 'lens', currentTime(), fov) }, { gesture: 'track-lens' });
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
  // Key ease shows the key it would change: the first picked one, or the one the playhead is on. `easeKey` is the key shown.
  let easeKey = null;
  function easeTarget() {
    const { keys } = filmCam();
    if (!keys.length) return null;
    const times = targetTimes();
    return times.length ? keyNear(keys, times[0], 1e-3) ?? null : null;
  }
  function refreshKeyEase() {
    easeKey = easeTarget();
    $('cam-key-ease').value = normalizeKeyEase(easeKey?.ease, filmCam().interpolation);
  }
  function refreshCameraControls() {
    const { handheld, handheldPace, rig, math } = filmCam();
    const path = mode() === 'path' ? filmPose(currentTime()) : null;
    refreshCameraFov(path?.fov ?? free.fov);
    $('cam-speed').value = String(free.speed);
    $('cam-speed-val').textContent = `${free.speed.toFixed(free.speed < 2 ? 2 : 1)} m/s`;
    $('cam-handheld').value = String(handheld);
    $('cam-handheld-val').textContent = handheld > 0 ? `${Math.round(handheld * 100)}%` : 'Off';
    $('cam-handheld-pace').value = String(handheldPace);
    $('cam-handheld-pace-val').textContent = `${handheldPace.toFixed(2)}×`;
    $('cam-rig').value = rig;
    // Only a take filmed before the camera's motion changed has another one to offer.
    $('cam-motion-row').hidden = math === CAMERA_MATH || !cameraMoves(filmCam());
    refreshKeyEase();
    const picksLabel = $('cam-pick-count');
    if (picksLabel) picksLabel.textContent = cameraPicks().times.length ? `${cameraPicks().times.length} selected` : '';
    // The camera path is the free cam keyed, so the view strip shows Free while it plays.
    $('cam-view').value = mode() === 'path' ? 'free' : mode();
    const labels = { pov: 'First person', follow: 'Follow', wide: 'Wide', free: 'Free cam', path: pathLabel() };
    $('cam-mode-label').textContent = labels[mode()] ?? '';
    for (const listener of viewListeners) listener();
  }

  /** What the path mode shows: the film with its cuts, one camera of several, or the camera there is. */
  function pathLabel() {
    if (cutting()) return 'Film with shots';
    const several = Boolean(film().others || film().shots);
    return several ? `${cameraName(filmCam())}${film().shots ? ' alone' : ''}` : cineReady() ? 'Camera path' : 'Camera path (add keys)';
  }

  // Camera keys on the timeline: click to pick (Ctrl toggles, Shift extends) and go there, sweep the empty lane to pick several,
  // drag to retime what is picked. Drags stick to nearby keys, marks and the playhead.
  laneKeys.set('camera', cameraLaneKeys(() => subjectAt));
  laneKeys.set('effects', effectLaneKeys());
  const cameraLane = keyLane('camera', {
    host: $('cam-key-markers'), sweepArea: $('cam-key-lane'), markerClass: 'cam-key-marker',
    move(times, delta, { snapped, at }) {
      nextSelection = { camera: { times: times.map(t => t + delta), anchor: at } };
      editCamera(times.length === 1 ? 'Move camera key' : `Move ${times.length} camera keys`, moveCameraKeys(filmCam(), times, delta));
      seek(at);
      const note = snapped ? ' (snapped)' : '';
      notify(times.length > 1 ? `Moved ${times.length} keys${note}. Ctrl+Z puts them back.`
        : `Moved the key to ${formatSeconds(at)}${note}. Ctrl+Z puts it back.`);
    },
  });
  // Twice on the empty lane keys the camera there. The two clicks have put the playhead on the spot already.
  $('cam-key-lane').addEventListener?.('dblclick', event => {
    const rect = $('cam-key-lane').getBoundingClientRect();
    if (!enabled() || !(duration() > 0) || !(rect.width > 0)) return;
    seek(laneTime(event.clientX, rect, duration()));
    addKey();
  });
  function refreshKeys() {
    const { keys } = filmCam();
    $('cam-key-count').textContent = `${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`;
    const flash = justKeyed;
    justKeyed = null;
    const fresh = key => flash !== null && Math.abs(key.t - flash) <= KEY_SNAP_SECONDS;
    const list = $('cam-key-list');
    list.replaceChildren(...keys.map(key => {
      const item = document.createElement('li');
      const classes = [];
      if (fresh(key)) classes.push('is-new');
      if (isKeyPicked(cameraPicks(), key.t)) classes.push('is-picked');
      if (classes.length) item.className = classes.join(' ');
      const jump = Object.assign(document.createElement('button'), { type: 'button', textContent: formatSeconds(key.t),
        title: `Go to ${formatSeconds(key.t)} (Ctrl: toggle, Shift: range)` });
      jump.onclick = event => {
        const toggle = event.ctrlKey || event.metaKey;
        setSelection(withPicks(selection, 'camera', clickKeyPick(cameraPicks(), keyTimes(keys), key.t, { toggle, extend: event.shiftKey }),
          { adds: toggle || event.shiftKey }));
        if (!toggle && !event.shiftKey) seek(key.t);
      };
      const detail = Object.assign(document.createElement('span'), { className: 'fine-print', textContent: `FOV ${Math.round(key.fov)}°` });
      const children = [jump, detail];
      if (key.ease && key.ease !== 'smooth') {
        children.push(Object.assign(document.createElement('span'), { className: 'cam-key-ease-tag', textContent: key.ease }));
      }
      const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'icon', textContent: '×',
        title: 'Delete this key' });
      remove.onclick = () => deleteKey([key.t]);
      children.push(remove);
      item.append(...children);
      return item;
    }));
    list.querySelector('.is-new')?.scrollIntoView({ block: 'nearest' });
    const total = duration();
    $('cam-key-markers').replaceChildren(...(total > 0 ? keys.map(key => {
      const mark = document.createElement('i');
      const classes = ['cam-key-marker'];
      if (fresh(key)) classes.push('is-new');
      if (isKeyPicked(cameraPicks(), key.t)) classes.push('is-picked');
      if (key.ease === 'hold') classes.push('is-hold');
      mark.className = classes.join(' ');
      mark.style.left = `${100 * Math.min(1, key.t / total)}%`;
      const easeNote = key.ease ? ` · ${key.ease}` : '';
      mark.title = `Camera key ${formatSeconds(key.t)}${easeNote} (click to select, Ctrl/Shift multi-select, drag to move)`;
      cameraLane.bind(mark, key.t);
      return mark;
    }) : []));
    refreshCameraControls();
    refreshEnabled();
  }

  function refreshEnabled() {
    const on = enabled();
    const { keys } = filmCam();
    for (const id of ['cam-view', 'cam-rig', 'cam-fov', 'cam-speed', 'cam-handheld', 'cam-handheld-pace', 'cam-motion-upgrade', 'cam-key-add',
      'look-preset', 'look-reset', 'look-fogColor', 'look-sunColor',
      'look-ambientColor', 'look-letterbox', 'look-skybox', 'look-preset-name', 'look-preset-save',
      'look-preset-export', 'look-preset-import']) $(id).disabled = !on;
    $('look-preset-delete').disabled = !on || !film().look.preset.startsWith('user:');
    for (const button of diamonds.values()) button.disabled = !on;
    $('ed-graph-toggle').disabled = !on;
    for (const graph of graphs) graph.refresh();
    for (const id of ['cam-key-delete', 'cam-key-clear', 'cam-key-ease']) $(id).disabled = !on || !keys.length;
    $('cam-seg-seconds').disabled = $('cam-retime').disabled = !on || keys.length < 2;
    for (const { input } of sliders.values()) input.disabled = !on;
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
    const { viewmodel } = film();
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
  const setViewmodel = (next, gesture) => edit('Viewmodel', { viewmodel: next && normalizeTakeViewmodel(next) }, { gesture });
  const editableViewmodel = () => {
    const base = film().viewmodel ?? playerViewmodel();
    return { ...base, offset: [...base.offset], motion: [...base.motion] };
  };
  $('vm-take-own').addEventListener('change', event => {
    setViewmodel(event.target.checked ? playerViewmodel() : undefined);
    notify(film().viewmodel ? 'This take keeps its own viewmodel.' : 'This take shows your viewmodel settings.');
  });
  for (const [id, , write] of VIEWMODEL_SLIDERS) {
    $(id).addEventListener('input', event => {
      if (!film().viewmodel) return;
      const next = editableViewmodel();
      write(next, event.target.valueAsNumber);
      setViewmodel(next, `vm:${id}`);
    });
  }
  $('vm-take-left').addEventListener('change', event => {
    if (!film().viewmodel) return;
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
    const { finishes } = film();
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
        const next = { ...film().finishes };
        if (select.value) next[slot] = select.value;
        else delete next[slot];
        edit(`${name} finish`, { finishes: normalizeTakeFinishes(next) });
      });
      label.append(Object.assign(document.createElement('span'), { textContent: name }), select);
      return label;
    }));
  }
  $('skin-take-reset').addEventListener('click', () => {
    if (edit('Reset weapon finishes', { finishes: undefined })) notify('This take shows your own skins.');
  });
  // ── Take ragdoll ──
  const RAGDOLL_SLIDERS = [['rd-force', 'force'], ['rd-gravity', 'gravity'], ['rd-friction', 'friction'], ['rd-speed', 'speed']];
  function refreshRagdoll() {
    const on = enabled();
    const { ragdoll } = film();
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
  const setRagdoll = (next, gesture) => edit('Ragdoll', { ragdoll: normalizeRagdollTuning(next) }, { gesture });
  for (const [id, key] of RAGDOLL_SLIDERS) {
    $(id).addEventListener('input', event => setRagdoll({ ...(film().ragdoll ?? RAGDOLL_TUNING_DEFAULT), [key]: event.target.valueAsNumber }, `rd:${id}`));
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
    if (film().look.sunPlace === 'placed') return {};
    const sun = mapSunInfo();
    return { sunPlace: 'placed', sunAzimuth: Math.round(sun.azimuth * 10) / 10, sunElevation: Math.round(sun.elevation * 10) / 10 };
  }
  /** The sun as the World page shows it: the placed sun, or the map's own. */
  function shownSun() {
    const { look } = film();
    if (look.sunPlace === 'placed') return { azimuth: look.sunAzimuth, elevation: look.sunElevation, placed: true };
    const sun = mapSunInfo();
    return { azimuth: sun.azimuth, elevation: sun.elevation, placed: false };
  }
  const sunTools = Object.assign(document.createElement('div'), { className: 'sun-tools' });
  const sunCanvas = Object.assign(document.createElement('canvas'), { className: 'sun-pad' });
  const sunReadout = Object.assign(document.createElement('p'), { className: 'sun-readout' });
  const sunPad = createSunPad(sunCanvas, {
    place: ({ azimuth, elevation }) => {
      if (!enabled() || !mapSunInfo().available) return;
      updateLook('Sun placement', { sunPlace: 'placed', sunAzimuth: azimuth, sunElevation: elevation, preset: 'custom' }, 'sun-pad');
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
    updateLook(`Sun ${entry.label.toLowerCase()}`, { ...placeSunAt(side, yaw, pitch, shownSun().elevation), preset: 'custom' });
  })));
  const timeRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  timeRow.append(...Object.entries(SUN_TIMES).map(([time, entry]) => sunButton(entry.label,
    `${entry.label} light: the sun ${entry.elevation}° high, ahead and to the left of the camera`,
    () => updateLook(`${entry.label} light`, { ...sunTimeLook(time, cameraAngles().yaw), preset: 'custom' }))),
  sunButton('Reset sun', 'Back to the map\'s own sun', () => updateLook('Reset sun', { sunPlace: 'map', preset: 'custom' })));
  sunTools.append(sunCanvas, sunReadout, sideRow, timeRow);
  let sunPadTime = 0;
  /** Redraws the pad for the camera as it is now (it turns with the view). */
  function refreshSunPad(force = false) {
    const now = performance.now();
    if (!force && (now - sunPadTime < 90 || sunTools.closest('[hidden], details:not([open])') || !sunTools.isConnected)) return;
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

  // Opening the page draws no frame, so the pad would stay empty until the next one.
  if (globalThis.ResizeObserver) new ResizeObserver(() => refreshSunPad(true)).observe(sunCanvas);

  // ── Atmosphere (World page) ──
  // Height fog presets (Haze, Mist, Heavy, Clear), and a button that puts the fog layer at the
  // camera's height. Turning height fog on while its layer is still at the default puts the layer just under the camera, so
  // the fog shows up on any map whatever its floor height.
  const cameraHeight = () => {
    const y = view()?.cameraState?.()?.y;
    return Number.isFinite(y) ? Math.round((y - 1) * 2) / 2 : LOOK_FIELDS.fogHeight.value;
  };
  const fogLayer = () => film().look.fogHeight === LOOK_FIELDS.fogHeight.value ? { fogHeight: cameraHeight() } : {};
  const FOG_PRESETS = [
    ['Haze', 'A light haze in the distance', { heightFog: 0.15, fogFalloff: 0.2 }],
    ['Mist', 'Mist hanging over the ground', { heightFog: 0.4, fogFalloff: 0.45 }],
    ['Heavy', 'A thick fog bank', { heightFog: 0.8, fogFalloff: 0.3 }],
    ['Clear', 'No height fog', { heightFog: 0 }],
  ];
  const atmosphereTools = Object.assign(document.createElement('div'), { className: 'atmosphere-tools' });
  const fogRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  fogRow.append(...FOG_PRESETS.map(([text, title, values]) => sunButton(text, title,
    () => updateLook(`${text} fog`, { ...(values.heightFog > 0 ? fogLayer() : {}), ...values, preset: 'custom' }))));
  const layerRow = Object.assign(document.createElement('div'), { className: 'row ed-buttons sun-buttons' });
  layerRow.append(sunButton('Layer at camera', 'Move the fog layer to the camera\'s height', () => updateLook('Fog layer', { fogHeight: cameraHeight(), preset: 'custom' })),
    sunButton('Sunbeams', 'Light shafts through the air toward the sun, with a little haze', () => updateLook('Sunbeams', { shafts: 0.6, ...(film().look.heightFog > 0 ? {} : { ...fogLayer(), heightFog: 0.12, fogFalloff: 0.2 }), preset: 'custom' })));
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
  reflectionRow.append(...REFLECTION_PRESETS.map(([text, title, values]) => sunButton(text, title, () => updateLook(`${text} reflections`, { ...values, preset: 'custom' }))));
  reflectionTools.append(reflectionRow);

  // The sliders sit in groups, each a section of its own that editor-rooms.mjs puts in a fold ("look-colour", "look-weather").
  const lookRows = [];
  const worldRows = [];
  let lookGroup = '', groupRows = null;
  // Each group's sliders stay together, in the order the groups first appear.
  const groupOrder = [...new Set(Object.keys(LOOK_FIELDS).filter(name => !LOOK_FIELDS[name].own).map(name => LOOK_GROUPS[name] ?? 'More'))];
  const groupedFields = Object.entries(LOOK_FIELDS).filter(([, field]) => !field.own)
    .map((entry, index) => [entry, groupOrder.indexOf(LOOK_GROUPS[entry[0]] ?? 'More') * 1000 + index])
    .sort((a, b) => a[1] - b[1]).map(([entry]) => entry);
  for (const [name, field] of groupedFields) {
    const label = Object.assign(document.createElement('label'), { className: 'look', htmlFor: `look-${name}` });
    const input = Object.assign(document.createElement('input'), { type: 'range', id: `look-${name}`,
      min: field.min, max: field.max, step: field.step, value: field.value, disabled: true });
    const output = document.createElement('output');
    label.append(Object.assign(document.createElement('span'), { textContent: field.label }), input, output);
    input.oninput = () => updateLook(field.label, { ...sunPlacement(name), ...(name === 'heightFog' && film().look.heightFog === 0 ? fogLayer() : {}),
      [name]: input.valueAsNumber, preset: 'custom' }, `look-${name}`);
    input.dataset.resets = '';
    input.ondblclick = () => updateLook(`Reset ${field.label.toLowerCase()}`, SUN_ANGLES.has(name) ? sunPlacement(name) : { [name]: field.value, preset: 'custom' });
    sliders.set(name, { input, output, field });
    addDiamond(name, label);
    const group = LOOK_GROUPS[name] ?? 'More';
    const rows = WORLD_GROUPS.has(group) ? worldRows : lookRows;
    if (group !== lookGroup) {
      lookGroup = group;
      const header = Object.assign(document.createElement('div'), { className: 'ed-sec-head' });
      header.append(Object.assign(document.createElement('span'), { textContent: group }));
      groupRows = Object.assign(document.createElement('section'), { className: 'ed-sec' });
      groupRows.dataset.panel = `look-${group.toLowerCase()}`;
      groupRows.append(header);
      rows.push(groupRows);
      if (group === 'Sun') groupRows.append(sunTools);
      if (group === 'Atmosphere') groupRows.append(atmosphereTools);
      if (group === 'Reflections') groupRows.append(reflectionTools);
    }
    groupRows.append(label);
  }
  $('look-controls').replaceChildren(...lookRows);
  $('world-controls').replaceChildren(...worldRows);
  presetSelect.onchange = () => applyPreset(presetSelect.value);
  /** A preset brings its colours and styles. The film's lights, focus subject, hidden players and camera feel stay. */
  function applyPreset(id) { changeLook('Look preset', { ...presetLook(id), ...sceneSettings(film().look) }); }
  $('look-preset-save').onclick = () => {
    const name = $('look-preset-name').value;
    try {
      const { list, id } = saveUserLook(userLooks(), name, film().look);
      saveUserLooks?.(list);
      fillPresets();
      edit('Save look preset', { look: normalizeLook({ ...film().look, preset: `user:${id}` }) });
      $('look-preset-name').value = '';
      notify(`Saved the look as "${name.trim()}". It is under Saved in the preset list.`);
    } catch (error) { notify(error.message); }
  };
  $('look-preset-name').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); $('look-preset-save').click(); } };
  $('look-preset-delete').onclick = () => {
    const { look } = film();
    const saved = userLookFor(look.preset);
    if (!saved) return;
    saveUserLooks?.(normalizeUserLooks(userLooks()).filter(entry => entry.id !== saved.id));
    fillPresets();
    // Not an edit of the film: the look is the same, only the name it was saved under is gone.
    history.sync({ ...film(), look: normalizeLook({ ...look, preset: 'custom' }) });
    showLook();
    notify(`Deleted the saved look "${saved.name}". The settings stay on screen.`);
  };
  /** The preset file for the current edit; `clip` ({ start, end }) records where an export sat in the take. */
  function presetFile(clip) {
    const { look, lookTracks } = film();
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
      const animated = trackCount(parsed.lookTracks);
      edit('Import look', { look: normalizeLook(parsed.look), lookTracks: parsed.lookTracks });
      notify(`Imported "${parsed.name}"${animated ? ` with ${animated} animated effects` : ''}. Ctrl+Z puts your look back.`);
    } catch (error) { notify(error.message); }
  };
  // Reset puts every setting back to the map's look and drops the keyframes.
  $('look-reset').onclick = () => edit('Reset look', { look: normalizeLook(lookForPreset('default')), lookTracks: {} });
  for (const prop of ['sunColor', 'ambientColor', 'fogColor']) addDiamond(prop, $(`look-${prop}`).closest('label'));
  addDiamond('skybox', $('look-skybox').closest('label'));
  addDiamond('letterbox', $('look-letterbox').closest('.ed-row'));
  $('look-fogColor').oninput = () => updateLook(EXTRA_LABELS.fogColor, { fogColor: $('look-fogColor').value, preset: 'custom' }, 'fogColor');
  $('look-sunColor').oninput = () => updateLook(EXTRA_LABELS.sunColor, { sunColor: $('look-sunColor').value, preset: 'custom' }, 'sunColor');
  $('look-ambientColor').oninput = () => updateLook(EXTRA_LABELS.ambientColor, { ambientColor: $('look-ambientColor').value, preset: 'custom' }, 'ambientColor');
  $('look-letterbox').onchange = () => updateLook(EXTRA_LABELS.letterbox, { letterbox: Number($('look-letterbox').value), preset: 'custom' });
  $('look-skybox').replaceChildren(...Object.entries(SKY_PRESETS).map(([id, sky]) =>
    Object.assign(document.createElement('option'), { value: id, textContent: sky.name })));
  $('look-skybox').onchange = () => updateLook(EXTRA_LABELS.skybox, { skybox: $('look-skybox').value, preset: 'custom' });

  const updateLook = (label, values, gesture) =>
    changeLook(label, { ...film().look, ...values }, { gesture, props: Object.keys(values).filter(name => name !== 'preset') });
  /** Changes the look as one step. A setting that has keys keeps a key at the playhead: changing it there sets that key. */
  function changeLook(label, next, { gesture, props = Object.keys(film().lookTracks) } = {}) {
    const look = normalizeLook(next);
    const t = currentTime();
    const before = film().lookTracks;
    let lookTracks = before;
    for (const prop of props) if (lookTracks[prop]) lookTracks = setTrackKey(lookTracks, prop, t, look[prop], undefined, KEY_SNAP_SECONDS);
    if (lookTracks !== before) justLookKeyed = t;
    if (!edit(label, { look, lookTracks }, { gesture })) justLookKeyed = null;
  }

  // ── Effect keyframes ──
  // Every Look and World setting has its own diamond: click it to key the setting at the playhead (again to remove the
  // key). A keyed setting blends between its keys, and changing it at the playhead sets that key. The curve editor below
  // each page shapes the blend.
  let justLookKeyed = null;
  let diamondTime = Number.NaN;
  // The film's effect keys gathered by time: one diamond on the lane can hold the keys of several settings.
  let effectRows = [];
  const effectLane = keyLane('effects', {
    host: $('look-key-markers'), sweepArea: $('look-key-lane'), markerClass: 'look-key-marker',
    move(times, delta, { at }) {
      if (!moveSelection(delta, times.length === 1 ? 'Move effect key' : `Move ${times.length} effect keys`)) return;
      seek(at);
      notify(times.length === 1 ? `Moved the key to ${formatSeconds(at)}. Ctrl+Z puts it back.` : `Moved ${times.length} keys. Ctrl+Z puts them back.`);
    },
  });
  /** The look to draw at `time`. `sync` also shows it on the sliders (the playhead's frame, not an export frame). */
  function lookAt(time, { sync = false } = {}) {
    if (sync) {
      // The sun pad turns with the camera, and Key ease shows the key the playhead is on.
      refreshSunPad();
      if (easeTarget() !== easeKey) refreshKeyEase();
    }
    const { look, lookTracks } = film();
    if (!trackCount(lookTracks)) {
      // The last focus key went while the focus was on its way: the way goes with it.
      if (look.focusTo !== undefined) history.sync({ ...film(), look: normalizeLook(look) });
      return film().look;
    }
    let sampled = sampleLookTracks(look, lookTracks, time);
    if (sameLook(sampled, lastSampled)) sampled = lastSampled;
    else lastSampled = sampled;
    if (sync) {
      const now = performance.now();
      if (sampled !== look) { history.sync({ ...film(), look: sampled }); slidersStale = true; }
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
    const { look, lookTracks } = film();
    if (trackKeyAt(lookTracks[prop], t, KEY_SNAP_SECONDS)) {
      edit(`Remove ${labelFor(prop)} key`, { lookTracks: removeTrackKey(lookTracks, prop, t, KEY_SNAP_SECONDS) });
      notify(`Removed the ${labelFor(prop)} key at ${formatSeconds(t)}.`);
      return;
    }
    // Keying a sun angle while the map's sun is in use places the sun where the map has it, then keys that.
    const placing = sunPlacement(prop);
    const placed = placing.sunPlace ? normalizeLook({ ...look, ...placing, preset: 'custom' }) : look;
    justLookKeyed = t;
    edit(`Key ${labelFor(prop)}`, { look: placed, lookTracks: setTrackKey(lookTracks, prop, t, placed[prop], undefined, KEY_SNAP_SECONDS) });
    for (const graph of graphs) {
      graph.show?.(prop, t);
      graph.refresh();
    }
    const graphKey = keymap.keys('graph').find(Boolean);
    notify(`Keyed ${labelFor(prop)} at ${formatSeconds(t)}. Move the playhead and change it to key it again.${graphKey ? ` ${keyName(graphKey)} opens the Graph Editor.` : ''}`);
  }
  function refreshDiamonds(time = currentTime(), force = false) {
    if (!force && Math.abs(time - diamondTime) < 1e-4) return;
    diamondTime = time;
    const { lookTracks } = film();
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
  // `commit` marks the first change of a drag on the graph; the ones after it belong to the same step.
  let graphGesture = 0;
  const graphEdit = (lookTracks, { commit }) => {
    if (commit) graphGesture++;
    edit('Edit effect curve', { lookTracks }, { gesture: `graph-${graphGesture}` });
  };
  // The Graph Editor replaces the timeline lanes while it is open (the Graph button, or its key). It has two sides: the effects and
  // the camera.
  let graphOpen = false, graphSide = 'effects';
  const graphTabs = () => {
    const row = document.createElement('div');
    row.className = 'ge-tabs';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Graph');
    row.append(...[['effects', 'Effects'], ['camera', 'Camera']].map(([id, textContent]) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent });
      button.dataset.graph = id;
      button.onclick = () => { graphSide = id; setGraphOpen(true); };
      return button;
    }));
    return row;
  };
  graphs.push(createGraphEditor({ host: $('ed-graph'), labelFor, tracks: () => film().lookTracks, edit: graphEdit, time: currentTime, duration, seek,
    enabled, format: formatSeconds, tabs: graphTabs() }));
  graphs.push(createCameraGraph({ host: $('ed-graph-camera'), tabs: graphTabs(), camera: filmCam, subjectAt, time: currentTime, duration, seek, enabled, format: formatSeconds,
    edit: (label, patch, gesture) => editCamera(label, patch, { gesture }) }));
  filmListeners.add(graphs.at(-1).refresh);
  function setGraphOpen(open) {
    graphOpen = open;
    $('ed-graph').hidden = !open || graphSide !== 'effects';
    $('ed-graph-camera').hidden = !open || graphSide !== 'camera';
    for (const button of document.querySelectorAll('.ge-tabs button')) button.setAttribute('aria-pressed', String(button.dataset.graph === graphSide));
    $('ed-graph-toggle').setAttribute('aria-pressed', String(open));
    document.querySelector('.ed-lanes')?.classList.toggle('is-graph', open);
    for (const graph of graphs) graph.refresh();
  }
  $('ed-graph-toggle').onclick = () => setGraphOpen(!graphOpen);
  function refreshLookKeys() {
    effectRows = keyRows(film().lookTracks);
    const lane = $('look-key-count-lane');
    if (lane) lane.textContent = effectRows.length ? String(effectRows.length) : '';
    const flash = justLookKeyed;
    justLookKeyed = null;
    const fresh = row => flash !== null && Math.abs(row.t - flash) <= KEY_SNAP_SECONDS;
    const total = duration();
    $('look-key-markers').replaceChildren(...(total > 0 ? effectRows.map(row => {
      const mark = document.createElement('i');
      mark.className = `look-key-marker${fresh(row) ? ' is-new' : ''}${isKeyPicked(picksOf(selection, 'effects'), row.t) ? ' is-picked' : ''}`;
      mark.style.left = `${100 * Math.min(1, row.t / total)}%`;
      mark.title = `${formatSeconds(row.t)}: ${row.props.map(labelFor).join(', ')} (click to select, drag to move)`;
      effectLane.bind(mark, row.t);
      return mark;
    }) : []));
    refreshDiamonds(currentTime(), true);
    refreshEnabled();
  }
  /** Shows the film's look after it changed outside an edit (another take, a deleted preset). */
  function showLook() {
    view()?.setLook?.(film().look);
    refreshLook();
    changed();
  }
  function refreshLook() {
    const { look } = film();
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
    for (const listener of lookListeners) listener(look);
  }

  // ── Take edit ──
  function loadTake(saved, fallbackLook) {
    const parsed = normalizeTakeEdit(saved);
    const savedClock = createFilmClock(parsed?.time, takeSeconds());
    history.reset(filmFromEdit(saved, { look: fallbackLook, subjectAt: takeSubjectAt && ((t, camera) => takeSubjectAt(savedClock.takeAt(t), camera)) }));
    selection = {};
    solo = false;
    finishesChanged?.();
    lastSampled = null;
    freeReady = false;
    refreshViewmodel();
    showLook();
    refreshLookKeys();
    if (cameraSelect.value === 'path' && !filmCam().keys.length && !film().shots) cameraSelect.value = 'pov';
    refreshKeys();
    for (const listener of filmListeners) listener(film(), null);
    return parsed;
  }

  return {
    cameraFor, cameraPathPreview, step, loadTake, refreshEnabled, refreshKeys, refreshCameraControls, refreshCameraFov, undo, redo,
    previewRange, setKeyEase, retimeKeys,
    /** The editor's keyboard: register the commands you own with keyboard.handle({ id: run }). */
    keyboard,
    /** Keeps the film with its history, selection and cameras: call the answer to have them back after another film was on. */
    keepFilm() {
      const back = history.keep(), kept = { selection, solo, freeReady, free: { ...free }, camera: cameraSelect.value };
      return () => {
        const before = film();
        back();
        ({ selection, solo, freeReady } = kept);
        Object.assign(free, kept.free);
        cameraSelect.value = kept.camera;
        refreshKeys();
        refreshCameraControls();
        for (const listener of filmListeners) listener(film(), before);
      };
    },
    /** What the take saves; `extra` is what is not the film's ({ shading }). */
    snapshot: (extra, of = film()) => editFromFilm(of, extra),
    hasEdit: () => filmHasEdit(film()),
    /** The film being edited (film-model.mjs). Read only: every change goes through an edit. */
    get film() { return film(); },
    /** Where features put their commands, lanes, pages and panels (editor-registry.mjs). */
    registry,
    /** Film seconds to take seconds and back (film-time.mjs), for the film as it is now. */
    get clock() { return clock(); },
    get duration() { return duration(); },
    get time() { return currentTime(); },
    seek, notify, enabled, subjectAt, bodyNote,
    /** Whether something is being pulled: a key, a handle, a slider. */
    get dragging() { return ownDrag !== null || lanes.some(entry => entry.dragging) || history.gestureOpen; },
    /** Where everybody is by take seconds, for a film that is not on yet: { subjectAt(take, camera), eyesAt(take) }. */
    atTake: { subjectAt: takeSubjectAt, eyesAt: takeEyesAt },
    /** For a drag of your own: `giveUp()` runs on Esc. Returns what to call when the drag is over. */
    holdDrag,
    /** edit(label, { part: value }, { gesture }): one undo step. The others keep their part valid. */
    edit, editCamera, editTime, editRange, editLoop, editMarkers,
    /** Calls `listener(film, before)` after every edit, undo and redo, and with no `before` for a take just opened. */
    onFilm(listener) { filmListeners.add(listener); return () => filmListeners.delete(listener); },
    /** The selection over all lanes: { laneId: { times, anchor } }. */
    get selection() { return selection; },
    setSelection, moveSelection, keyLane, copyKeys, pasteKeys, deleteKeys: deleteKey, refreshLanes,
    /** The free cam's pose (a copy), for checks and the debug hook. */
    get freeCamera() { return { ...free }; },
    /** What undo and redo would do ("Move camera keys"), or null when there is nothing to do. */
    get undoLabel() { return history.undoLabel; },
    get redoLabel() { return history.redoLabel; },
    /** The labelled steps, oldest first ({ label, done }), and the way to any of them. */
    get steps() { return history.steps; },
    goToStep,
    /** What the film's own camera shows at `t`, whichever camera is looked through now; undefined while it has none. */
    filmView: t => cineReady() ? cameraFor(t, 'path') : undefined,
    get canUndo() { return history.undoLabel !== null; },
    get canRedo() { return history.redoLabel !== null; },
    get look() { return film().look; },
    lookAt,
    /** The effect keyframes: setting -> keys. Edits replace the object. */
    get lookTracks() { return film().lookTracks; },
    refreshLookKeys,
    presetFile,
    /** For panels with settings of the look: change some ({ name: value }) as one step, key one, and hear when what shows changed. */
    updateLook, addDiamond, labelFor, applyPreset,
    onLook(listener) { lookListeners.add(listener); return () => lookListeners.delete(listener); },
    /** The take's own viewmodel, or undefined while it shows the player's settings. */
    get viewmodel() { return film().viewmodel; },
    refreshViewmodel,
    /** The take's weapon finishes (slot -> paint-kit id or 'stock'), or undefined. */
    get finishes() { return film().finishes; },
    /** The take's ragdoll physics multipliers ({ force, gravity, friction, speed }), or undefined for the stock corpse. */
    get ragdoll() { return film().ragdoll; },
    refreshFinishes,
    /** The camera path's keys, interpolation, handheld pace, rig and selected key times. */
    get cameraKeys() { return filmCam().keys; },
    get interpolation() { return filmCam().interpolation; },
    get handheldPace() { return filmCam().handheldPace; },
    get cameraRig() { return filmCam().rig; },
    get pickedTimes() { return [...cameraPicks().times]; },
    applyLookTo(target) { target?.setLook?.(film().look); },
    setMode,
    toggleFilmCamera,
    get filmCamera() { return filmCamera(); },
    get cineReady() { return cineReady(); },
    get cineSpan() { return cineSpan(); },
    /** The cameras (film-cameras.mjs): choosing one looks through it alone, watching the film goes back to its shots. */
    chooseCamera, takeCamera, watchFilm, flyFrom, follow, addKey,
    get solo() { return solo; },
    get cutting() { return cutting(); },
    get mode() { return mode(); },
    get pathLabel() { return pathLabel(); },
    /** The camera being worked on at film second `t`, without its hand shake; undefined without keys. */
    filmPose, eyesAt, shotAround,
    /** What the film's camera shows at `t`, whatever is on screen: { pose, cut }. No pose for a film with neither keys nor shots. */
    pictureAt(t) {
      const camera = filmCam();
      const { mode: shown, override, cut } = cutting() ? shotViewAt(film().shots, t, shotContext)
        : { override: cameraPoseAt(camera, t, subjectAt), cut: cutsBehind(camera.keys, t) };
      return { pose: override ?? gameView(shown, t), cut };
    },
    /** First person, Follow or Wide at film second `t` as a pose, or null: the game's own views, whatever is on screen. */
    gameView,
    /** The view on screen as a plain pose, whichever camera draws it. */
    poseNow() {
      if (mode() === 'free') { ensureFree(); return normalizeCameraPose(free); }
      const { override, mode: shown } = mode() === 'path' ? cameraFor(currentTime()) : {};
      if (override) return normalizeCameraPose(override);
      const state = shown === 'pov' || mode() === 'pov' ? eyesAt?.(currentTime()) : view()?.cameraState?.();
      return state ? normalizeCameraPose({ roll: 0, ...state }) : null;
    },
    /** Calls `listener(filmSeconds, pose, mode)` after every step of the free camera, while it is set. */
    onStep(listener) { stepListeners.add(listener); return () => stepListeners.delete(listener); },
    /** Calls `listener()` when another camera is looked through or its controls changed. */
    onView(listener) { viewListeners.add(listener); return () => viewListeners.delete(listener); },
    /** How the free cam flies: { glide 0 to 1, wheel 'zoom' | 'speed', speed, walk: walkStep of camera-walk.mjs with its map, or null }. */
    setFlying({ glide: amount, wheel, speed, walk: step } = {}) {
      if (step !== undefined) walk = step;
      if (amount !== undefined) glide.amount = amount;
      if (wheel !== undefined) wheelSpeed = wheel === 'speed';
      if (speed !== undefined) { free.speed = speed; refreshCameraControls(); }
    },
    resetFreeCamera() { freeReady = false; },
  };
}
