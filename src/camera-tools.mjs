// The Camera page and the Camera menu: the film's cameras, whom and what a camera follows, lenses, the numbers of a key, the timing of a
// path and how the free cam flies. The pure parts are in film-cameras.mjs, path-tools.mjs, camera-curve.mjs and lens.mjs; every change of the
// film goes through the editor's edit(). Shots, recipes and recording are on the Shots page (shot-tools.mjs).
import { buttons, check, field, note, select, slider } from './editor-ui.mjs';
import { BONE_LABELS } from './camera-subject.mjs';
import { CHEST_HEIGHT } from './camera-rig.mjs';
import { aimKeys } from './camera-aim.mjs';
import { walkStep } from './camera-walk.mjs';
import { keymap, keyName } from './editor-keys.mjs';
import { HANDHELD_STYLES, handheldStyle } from './handheld-styles.mjs';
import { stageThings } from './stage-gizmo.mjs';
import { throwNear } from './take-throws.mjs';
import { CAMERA_TRACKS, dropTrackKeys, putTrackKey, retimeTracks, reverseTracks, trackKeyAt, trackValue } from './camera-tracks.mjs';
import { createCameraTrackLane, setOnTrack } from './camera-track-lanes.mjs';
import { CAMERA_MATH, normalizeCameraKeys } from './editor-camera.mjs';
import { CURVE_PRESETS, curveKeys, curvePreset, easeWholePath } from './camera-curve.mjs';
import { addCamera, cameraById, cameraId, cameraName, cameraTape, camerasOf, changeCamera, cleanCameraName, CAMERA_NAME_LENGTH, dropCamera, freeCameraName } from './film-cameras.mjs';
import { createCurveView } from './curve-view.mjs';
import { createFilmCamera, KEY_SNAP_SECONDS, keyNear, moveCameraKeys } from './film-model.mjs';
import { evenSpeed, fitPath, pathNumbers, reversePath, SHORTEST_PATH } from './path-tools.mjs';
import { fovOfLens, LENSES, lensOfFov, lensText, parseLens, verticalFov } from './lens.mjs';
import { picksOf } from './film-selection.mjs';
import { rangeSpan } from './film-marks.mjs';
import { formatTime, parseTime } from './timecode.mjs';

const RAD = Math.PI / 180;
const FLYING_STORE = 'strafe-camera-flying';
const PLACE_LIMIT = 10_000;
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
const turned = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The number fields of a key: [name, label, what one shown unit is, step of the arrow keys, digits, title]. */
export const KEY_FIELDS = Object.freeze([
  ['x', 'X', 1, 0.1, 2, 'Metres'], ['y', 'Height', 1, 0.1, 2, 'Metres'], ['z', 'Z', 1, 0.1, 2, 'Metres'],
  ['yaw', 'Turn', RAD, 1, 1, 'Degrees'], ['pitch', 'Tilt', RAD, 1, 1, 'Degrees'], ['roll', 'Roll', RAD, 1, 1, 'Degrees'],
]);
/** The keys with one number of the key at `t` changed, or null when it is not a number the camera can have. */
export function setKeyNumber(keys, t, name, shown) {
  const [, , unit] = KEY_FIELDS.find(([id]) => id === name);
  let value = Number(shown) * unit;
  if (!Number.isFinite(value) || (unit === 1 && Math.abs(value) > PLACE_LIMIT)) return null;
  if (name === 'pitch') value = Math.min(Math.PI / 2 - 0.001, Math.max(0.001 - Math.PI / 2, value));
  else if (unit === RAD) value = turned(value);
  return normalizeCameraKeys(keys.map(key => Math.abs(key.t - t) <= 1e-3 ? { ...key, [name]: value } : key));
}
/** A number typed as it is, or as a change of the one there: `12`, `+0.5`, `-=2` (a plain minus is a negative number). */
export function typedNumber(text, before) {
  const match = /^\s*([+-]=|\+)?\s*(-?\d*[.,]?\d+)\s*(?:m|°)?\s*$/.exec(text);
  if (!match) return null;
  const value = Number(match[2].replace(',', '.'));
  return match[1] ? before + (match[1] === '-=' ? -value : value) : value;
}

/**
 * `actors()` lists whoever a camera can follow: [{ id: undefined | bot, name }]. `clear(from, to)` is how many metres of that line are
 * free. `store` keeps how you like to fly.
 */
export function createCameraTools({ $, editor, shell, actors, clear, throws = () => [], store = globalThis.localStorage }) {
  const { registry, notify } = editor;
  const film = () => editor.film;
  const camera = () => editor.film.camera;
  const now = () => editor.time;
  // A film made with the original motion moves to the current one when it is given something only that one knows.
  const current = { math: CAMERA_MATH };

  // ── Cameras ──
  function newCamera() {
    const change = addCamera(film(), createFilmCamera());
    if (!change) return notify('This film has as many cameras as it can hold.');
    editor.edit('New camera', change);
    editor.chooseCamera(cameraId(change.camera));
    notify(`${cameraName(change.camera)} is ready. Fly to a view and press K to key it.`);
  }
  function duplicateCamera() {
    const change = addCamera(film(), { ...camera(), name: freeCameraName(film(), cameraName(camera())) });
    if (!change) return notify('This film has as many cameras as it can hold.');
    editor.edit('Duplicate camera', change);
    editor.chooseCamera(cameraId(change.camera));
    notify(`${cameraName(change.camera)} is a copy to try things on.`);
  }
  function removeCamera(id) {
    const name = cameraName(cameraById(film(), id));
    const change = dropCamera(film(), id);
    if (!change) return notify('A film keeps at least one camera.');
    editor.edit('Remove camera', change);
    if (editor.mode === 'path' && !camera().keys.length && !editor.cutting) editor.setMode('free');
    notify(`Removed ${name} and its shots. Ctrl+Z brings it back.`);
  }
  function nextCamera() {
    const list = camerasOf(film());
    if (list.length < 2) return notify('There is one camera. Make another on the Camera page.');
    const next = list[(list.findIndex(other => cameraId(other) === cameraId(camera())) + 1) % list.length];
    editor.chooseCamera(cameraId(next));
    notify(cameraName(next));
  }
  /** Rows for the cameras, for the Camera page and the outliner. */
  function cameraRows(className) {
    const list = el('div', className);
    return { el: list, refresh() {
      const { shots } = film();
      const rows = [];
      const row = ({ id, tape, name, sub, on, run, title }) => {
        const button = el('button', 'ed-cam-row cam-row', { type: 'button', title, disabled: !editor.enabled() });
        if (id !== undefined) button.dataset.cam = String(id);
        const mark = el('i', 'ed-tape');
        mark.style.setProperty('--tape', tape);
        button.append(mark, el('span', 'ed-cam-name', { textContent: name }), el('span', 'ed-cam-sub', { textContent: sub }));
        button.setAttribute('aria-pressed', String(on));
        button.addEventListener('click', run);
        rows.push(button);
      };
      const watching = editor.mode === 'path' && editor.cutting;
      if (shots) row({ tape: 'var(--ed-accent)', name: 'The film', sub: `${shots.length} ${shots.length === 1 ? 'shot' : 'shots'}`, on: watching,
        run: editor.watchFilm, title: 'Look at the film as it cuts between cameras' });
      for (const entry of camerasOf(film())) {
        const id = cameraId(entry), count = entry.keys.length;
        row({ id, tape: cameraTape(id), name: cameraName(entry), sub: count ? `${count} ${count === 1 ? 'key' : 'keys'}` : 'No keys yet', on: id === cameraId(camera()) && !watching,
          run: () => editor.chooseCamera(id), title: shots ? 'Look through this camera alone and work on it' : 'Work on this camera' });
      }
      list.replaceChildren(...rows);
    } };
  }
  let rows, nameField, removeButton;
  // The rows in the outliner, under First person and Free cam, once there is more than one camera to choose from.
  const outliner = cameraRows('ed-cam-rows cam-rows-outliner');
  outliner.el.hidden = true;
  document.querySelector('.ed-cam-rows')?.after?.(outliner.el);
  let shownCameras = '';
  function showCameras() {
    const on = editor.enabled();
    const list = camerasOf(film());
    const signature = JSON.stringify([on, editor.mode === 'path', editor.cutting, film().shots?.length, cameraId(camera()), list.map(entry => [cameraId(entry), entry.name, entry.keys.length])]);
    if (signature === shownCameras) return;
    shownCameras = signature;
    rows.refresh();
    outliner.refresh();
    outliner.el.hidden = list.length < 2 && !film().shots;
    nameField.set(cameraName(camera()), { disabled: !on });
    removeButton.disabled = !on || list.length < 2;
  }
  registry.panels.add({ id: 'cameras', page: 'camera', title: 'Cameras', order: 1,
    build(host) {
      rows = cameraRows('cam-rows');
      nameField = field({ label: 'Name', commit(text) {
        const name = cleanCameraName(text);
        if (name === (camera().name ?? '')) return;
        editor.edit('Rename camera', changeCamera(film(), cameraId(camera()), { name: name || undefined }));
      } });
      nameField.input.maxLength = CAMERA_NAME_LENGTH;
      const row = buttons([{ text: 'New', command: 'cameraNew', title: 'Another camera for this film' }, { text: 'Duplicate', command: 'cameraDuplicate', title: 'A copy of this camera' },
        { text: 'Remove', danger: true, title: 'Remove this camera and its shots', run: () => { if (editor.enabled()) removeCamera(cameraId(camera())); } }]);
      removeButton = row.children[2];
      host.append(rows.el, nameField.el, row);
    },
    refresh: showCameras });
  editor.onView(showCameras);

  // ── Whom and what it follows ──
  let who, part, turn, followNote;
  const throwName = ({ name, from }) => `${name} at ${formatTime(editor.clock.occurrences(from)[0]?.f ?? from)}`;
  function chooseWho(value) {
    const [kind, id] = value.split(':');
    // The list goes back to who it is until a place is clicked.
    if (kind === 'point') { followRow(); return stageThings.pickPoint({ hint: 'Click the place the camera should keep looking at', done: keepAimed }); }
    if (kind === 'throw') return watchThrow(throws().find(row => row.id === Number(id)));
    editor.follow('Follow someone else', { subject: value === '' ? undefined : Number(value) });
  }
  /** Every key of the camera turns to a place in the map and stays on it, wherever the camera is moved to later. */
  function keepAimed({ x, y, z }) {
    const { rig } = camera();
    if (editor.follow('Keep aimed at a place', { subject: undefined, bone: undefined, turn: undefined, grenade: undefined, point: [x, y, z], rig: rig === 'orbit' ? rig : 'watch' }, { aim: true })) notify('The camera keeps looking at that place. The Camera page says what it follows.');
  }
  function watchThrow(row) {
    if (!row) return notify('The player throws no grenade in this take.');
    const { rig } = camera();
    if (editor.follow('Follow a grenade', { subject: undefined, bone: undefined, turn: undefined, point: undefined, grenade: row.id, rig: ['watch', 'follow', 'orbit'].includes(rig) ? rig : 'watch' }, { aim: true })) notify(`The camera follows the ${throwName(row)} until it goes off, and then stays on that place.`);
  }
  /** Turns the picked keys, or the free cam, to a place. */
  function aimHere(point) {
    const { times } = picksOf(editor.selection, 'camera');
    if (!times.length) {
      const pose = editor.poseNow();
      if (!pose) return;
      editor.flyFrom({ ...pose, ...aimKeys([{ ...pose, t: 0 }], point)[0] });
      const key = keyName(keymap.keys('addKey').find(Boolean));
      notify(`The free cam looks there${key ? `. ${key} keys it` : ''}.`);
      return;
    }
    if (editor.editCamera(times.length === 1 ? 'Aim camera key' : 'Aim camera keys', { keys: aimKeys(camera().keys, point, times) })) notify(times.length === 1 ? 'The key looks there now.' : `${times.length} keys look there now.`);
  }
  registry.panels.add({ id: 'follow', page: 'camera', title: 'What it follows', order: 2, shown: film => film.camera.rig !== 'own',
    build(host) {
      who = select({ label: 'Who', options: [['', 'The player']], title: 'The recorded player, any bot, a grenade the player threw or a place in the map', change: chooseWho });
      part = select({ label: 'Body part', options: [['', 'Whole body']], change: value => editor.follow('Follow a body part', { bone: value || undefined }) });
      turn = check({ label: 'Turn with it', title: 'The camera turns with that part of the body, not only with where it faces', change: on => editor.follow('Turn with the body', { turn: on || undefined }) });
      followNote = note('');
      host.append(who.el, part.el, turn.el, followNote);
    },
    refresh: followRow });
  function followRow() {
      const { rig, subject, bone, turn: turns, point, grenade } = camera();
      if (rig === 'own' || !who) return;
      const place = Boolean(point), thing = grenade !== undefined, body = rig === 'eyes' || rig === 'mount';
      const off = { disabled: !editor.enabled() };
      fillSelect(who.input, [...actors().map(({ id, name }) => [id === undefined ? '' : String(id), name]), ...(body ? [] : [...throws().map(row => [`throw:${row.id}`, throwName(row)]), ['point:', place ? 'A place in the map (click another)' : 'A place in the map…'], ...(place ? [['point', 'This place']] : [])])]);
      who.set(place ? 'point' : thing ? `throw:${grenade}` : subject === undefined ? '' : String(subject), off);
      fillSelect(part.input, [...(rig === 'mount' ? [] : [['', 'Whole body']]), ...Object.entries(BONE_LABELS)]);
      part.set(bone ?? (rig === 'mount' ? 'head' : ''), off);
      part.el.hidden = rig === 'eyes' || rig === 'follow' || place || thing;
      turn.set(Boolean(turns), off);
      turn.el.hidden = rig !== 'mount';
      followNote.textContent = place ? 'Every key looks at that place. Turn a key aside and it keeps that much to the side.' : thing ? 'Goes with the grenade until it bursts, then stays on that place.' : { watch: 'Stays on its path and keeps the player in the picture.', follow: 'Keeps its place beside the player through every move and turn.', orbit: 'Swings round the player between the keys, whichever way they face.',
        eyes: 'Sees what they see. Key a different view to look aside.', mount: 'Rides on the body. Key a different view to move it.' }[rig];
  }

  // ── Lens and roll ──
  /** Keys the lens or roll on its own track at the playhead, or takes the key there away. */
  function toggleTrackKey(id) {
    const { name } = CAMERA_TRACKS[id];
    if (!camera().keys.length) return notify('Key the camera first: this goes on top of its path.');
    const key = trackKeyAt(camera(), id, now());
    if (key) { editor.editCamera(`Remove ${name.toLowerCase()} key`, { tracks: dropTrackKeys(camera(), id, [key.t]) }); return; }
    const pose = editor.mode === 'free' ? editor.poseNow() : editor.filmPose(now());
    if (!pose || !editor.editCamera(`Key the ${name.toLowerCase()}`, { tracks: putTrackKey(camera(), id, now(), id === 'lens' ? pose.fov : trackAt(id) ?? pose.roll / RAD) })) return;
    notify(`Keyed the ${name.toLowerCase()} at ${formatTime(now())}. Look through the camera, move the playhead and change it to key it again.`);
  }
  const trackAt = id => { const keys = camera().tracks?.[id]; return keys && editor.mode !== 'free' ? trackValue(id, keys, now()) : undefined; };
  const trackButtons = new Map();
  function addTrackButton(id, row) {
    const button = el('button', 'ed-diamond', { type: 'button' });
    button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (editor.enabled()) toggleTrackKey(id); });
    row.classList.add('has-key');
    row.prepend(button);
    trackButtons.set(id, button);
  }
  function showTrackButtons(on) {
    for (const [id, button] of trackButtons) {
      const track = camera().tracks?.[id], here = Boolean(trackKeyAt(camera(), id, now())), name = CAMERA_TRACKS[id].name.toLowerCase();
      button.disabled = !on || !camera().keys.length;
      button.classList.toggle('is-animated', Boolean(track));
      button.classList.toggle('is-keyed', here);
      button.setAttribute('aria-pressed', String(here));
      button.setAttribute('aria-label', `Key the ${name}`);
      button.title = here ? `Remove the ${name} key at the playhead` : track ? `Key the ${name} at the playhead` : `Give the ${name} keys of its own, apart from the path`;
    }
  }
  /** The view on screen with something changed, in the free cam. Keying it is up to you. */
  function nudgeView(change) {
    // A lens or roll with a track of its own is changed there, at the playhead.
    if (change.fov !== undefined && setOnTrack(editor, 'lens', change.fov)) return;
    if (change.roll !== undefined && setOnTrack(editor, 'roll', change.roll / RAD)) return;
    const pose = editor.poseNow();
    if (pose) editor.flyFrom({ ...pose, ...change });
  }
  let lensRow, lensField, roll;
  let shownLens = '';
  function showLens() {
    const on = editor.enabled();
    const pose = on && (editor.mode === 'free' || editor.mode === 'path') ? editor.poseNow() : null;
    const tracks = camera().tracks;
    const signature = `${on}|${pose?.fov.toFixed(1)}|${pose?.roll.toFixed(3)}|${camera().keys.length > 0}|${tracks ? [trackKeyAt(camera(), 'lens', now())?.t, trackKeyAt(camera(), 'roll', now())?.t, Boolean(tracks.lens), Boolean(tracks.roll)] : ''}`;
    if (signature === shownLens) return;
    shownLens = signature;
    showTrackButtons(on);
    const mm = pose ? lensOfFov(pose.fov) : 0;
    for (const [index, button] of [...lensRow.children].entries()) {
      button.disabled = !on;
      button.setAttribute('aria-pressed', String(Math.abs(mm - LENSES[index]) < 0.25));
    }
    lensField.set(pose ? lensText(pose.fov) : '', { disabled: !on });
    // On a track the roll counts on past a full turn; the slider shows where that ends up.
    roll.set(pose ? pose.roll / RAD : 0, { disabled: !on });
  }
  registry.panels.add({ id: 'lens', page: 'camera', title: 'Focal length and roll', order: 3,
    build(host) {
      lensRow = buttons(LENSES.map(mm => ({ text: String(mm), title: `${mm} mm lens`, run: () => { if (editor.enabled()) nudgeView({ fov: fovOfLens(mm) }); } })), { columns: LENSES.length });
      lensRow.classList.add('cam-lenses');
      lensField = field({ label: 'Lens', title: '35mm, or degrees like 75', commit(text) {
        const fov = parseLens(text);
        if (fov === null) { notify('Type a lens like 35mm, or a field of view like 75.'); return false; }
        nudgeView({ fov });
      } });
      roll = slider({ label: 'Roll', min: -180, max: 180, step: 0.5, value: 0, reset: 0, format: value => `${Math.round(value * 10) / 10}°`, title: 'Tilts the picture. Double click to level it.',
        input: value => nudgeView({ roll: value * RAD }) });
      addTrackButton('lens', lensField.el);
      addTrackButton('roll', roll.el);
      host.append(lensRow, lensField.el, roll.el);
    },
    refresh: showLens, tick: showLens });

  // ── A key in numbers ──
  const picked = () => picksOf(editor.selection, 'camera').times;
  /** The key the numbers are of: the first one picked, or the one the playhead is on. */
  function keyHere() {
    const [first] = picked();
    return first === undefined ? keyNear(camera().keys, now(), KEY_SNAP_SECONDS / 2) : keyNear(camera().keys, first, 1e-3);
  }
  const numbers = new Map();
  let keyTime, keyLens, keyNote, numberGrid;
  let shownKey = null;
  function showKey() {
    const key = keyHere();
    const signature = `${editor.enabled()}|${camera().keys.indexOf(key)}|${picked().length}`;
    if (signature === shownKey) return;
    shownKey = signature;
    const off = { disabled: !editor.enabled() || !key };
    keyTime.el.hidden = numberGrid.hidden = keyLens.el.hidden = !key;
    keyTime.set(key ? formatTime(key.t, 3) : '', off);
    for (const [name, { row, unit, digits }] of numbers) row.set(key ? (key[name] / unit).toFixed(digits) : '', off);
    keyLens.set(key ? lensText(key.fov) : '', off);
    keyNote.textContent = !key ? 'Move the playhead onto a key, or click one, to see its numbers.' : picked().length > 1 ? 'Several keys are selected; these are the first one’s.' : '';
    keyNote.hidden = !keyNote.textContent;
  }
  registry.panels.add({ id: 'keyNumbers', page: 'camera', title: 'This key', order: 10, shown: film => film.camera.keys.length > 0,
    build(host) {
      keyTime = field({ label: 'At', title: 'When the camera is there: 1:23.5, 12.25 or +0.5', commit(text) {
        const key = keyHere();
        const t = parseTime(text, { now: key?.t ?? 0 });
        if (!key || t === null) return false;
        const to = Math.min(editor.duration, Math.max(0, t));
        if (camera().keys.some(other => other !== key && Math.abs(other.t - to) < KEY_SNAP_SECONDS)) { notify('There is a key there already.'); return false; }
        editor.editCamera('Move camera key', moveCameraKeys(camera(), [key.t], to - key.t));
        editor.seek(to);
      } });
      numberGrid = el('div', 'cam-nums');
      for (const [name, label, unit, step, digits, title] of KEY_FIELDS) {
        const apply = (value, options) => {
          const key = keyHere();
          const keys = key && value !== null && setKeyNumber(camera().keys, key.t, name, value);
          if (!keys) return false;
          editor.editCamera('Key numbers', { keys }, options);
          return true;
        };
        const shownValue = () => (keyHere()?.[name] ?? 0) / unit;
        const row = field({ label, title: `${title}. Up and Down change it, Shift for ten times as much; +0.5 adds.`, commit: text => apply(typedNumber(text, shownValue())) });
        row.input.addEventListener('keydown', event => {
          const way = event.code === 'ArrowUp' ? 1 : event.code === 'ArrowDown' ? -1 : 0;
          if (!way) return;
          event.preventDefault();
          if (apply(shownValue() + way * step * (event.shiftKey ? 10 : 1), { gesture: `key-${name}` })) row.input.value = shownValue().toFixed(digits);
        });
        numbers.set(name, { row, unit, digits });
        numberGrid.append(row.el);
      }
      keyLens = field({ label: 'Lens', title: '35mm, or degrees like 75', commit(text) {
        const key = keyHere(), fov = parseLens(text);
        if (!key || fov === null) return false;
        editor.editCamera('Key lens', { keys: normalizeCameraKeys(camera().keys.map(other => other === key ? { ...other, fov } : other)) });
      } });
      keyNote = note('');
      host.append(keyTime.el, numberGrid, keyLens.el, keyNote);
    },
    refresh: () => { shownKey = null; showKey(); }, tick: showKey });

  // ── The whole path ──
  function whole(label, keys, said) {
    if (!keys) return notify('There is nothing to change on this path.');
    if (editor.editCamera(label, { keys, ...current }) && said) notify(said);
  }
  const rough = () => camera().rig === 'own' ? camera() : { ...camera(), rough: true };
  function fit(start, end, said) {
    const before = camera().keys;
    const keys = fitPath(before, start, Math.min(editor.duration, end));
    if (!keys) return notify(`A path is at least ${SHORTEST_PATH} s long.`);
    const scale = (keys.at(-1).t - keys[0].t) / (before.at(-1).t - before[0].t);
    if (editor.editCamera('Path length', { keys, ...(camera().tracks && { tracks: retimeTracks(camera().tracks, t => Math.max(0, keys[0].t + (t - before[0].t) * scale)) }) })) { editor.seek(keys[0].t); notify(said); }
  }
  let between, pathLength, pathNote;
  let measured = null;
  // Measuring walks the whole path, so it waits until the page is looked at.
  function showPath() {
    if (measured === camera() || camera().keys.length < 2 || $('editor-camera').hidden) return;
    measured = camera();
    const { metres, seconds, fastest } = pathNumbers(rough(), editor.subjectAt);
    pathNote.textContent = `${metres.toFixed(1)} m in ${seconds.toFixed(2)} s: ${(metres / seconds).toFixed(1)} m/s on average, ${fastest.toFixed(1)} at most.`;
  }
  registry.panels.add({ id: 'path', page: 'camera', title: 'Whole path', order: 20, shown: film => film.camera.keys.length > 1,
    build(host) {
      between = select({ label: 'Between keys', options: [['smooth', 'Eased curve'], ['spline', 'One smooth curve'], ['linear', 'Straight lines'], ['ease', 'Stop at every key']],
        title: 'One smooth curve never changes speed or direction with a jolt', change: value => editor.editCamera('Path', { interpolation: value, ...current }) });
      pathLength = field({ label: 'Length', title: 'How long the whole path takes, in seconds', commit(text) {
        const seconds = parseTime(text), { keys } = camera();
        if (!(seconds > 0)) return false;
        fit(keys[0].t, keys[0].t + seconds, `The path takes ${formatTime(seconds)} now.`);
      } });
      pathNote = note('');
      host.append(between.el, pathLength.el, buttons([
        { text: 'Even speed', command: 'pathEven', title: 'Moves the keys in time so the camera flies at one speed' },
        { text: 'Fit to marks', command: 'pathFit', title: 'Stretches the path from the in mark to the out mark' },
        { text: 'Ease the ends', command: 'pathEaseEnds', title: 'Starts and ends softly and keeps moving in between' },
        { text: 'Ease every key', command: 'pathEaseAll', title: 'Comes to rest at every key' },
        { text: 'Reverse', command: 'pathReverse', title: 'Flies the same path the other way' },
        { text: 'No easing', command: 'pathPlain', title: 'Takes the timing curves away' }], { columns: 2 }), pathNote);
    },
    refresh() {
      const { keys, interpolation } = camera();
      if (keys.length < 2) return;
      const off = { disabled: !editor.enabled() };
      between.set(interpolation, off);
      pathLength.set(formatTime(keys.at(-1).t - keys[0].t), off);
      showPath();
    }, tick: showPath });

  // ── The timing of a stretch ──
  /** The keys whose stretches the curve is of: the picked ones, or the stretch the playhead is in. */
  function stretches() {
    const { keys } = camera();
    const last = keys.at(-1);
    const chosen = picked().filter(t => last && Math.abs(t - last.t) > 1e-3);
    if (chosen.length) return chosen;
    const before = keys.findLast(key => key.t <= now() + 1e-3) ?? keys[0];
    return before && before !== last ? [before.t] : keys.length > 1 ? [keys.at(-2).t] : [];
  }
  const setCurve = (label, curve, options) => editor.editCamera(label, { keys: curveKeys(camera().keys, stretches(), curve), ...current }, options);
  let curveView, presets, curveNote, plainButton;
  let shownCurve = null;
  function showCurve() {
    const { keys } = camera();
    if (keys.length < 2) return;
    const times = stretches();
    const index = keys.findIndex(key => Math.abs(key.t - times[0]) <= 1e-3);
    const key = keys[index], next = keys[index + 1];
    const through = next && now() >= key.t && now() <= next.t ? (now() - key.t) / (next.t - key.t) : null;
    const signature = `${editor.enabled()}|${index}|${times.length}|${through?.toFixed(3)}`;
    if (signature === shownCurve) return;
    shownCurve = signature;
    const on = editor.enabled();
    curveView.set(key?.curve ?? null, { disabled: !on, now: through });
    const preset = curvePreset(key?.curve);
    for (const [i, id] of Object.keys(CURVE_PRESETS).entries()) {
      presets.children[i].disabled = !on;
      presets.children[i].setAttribute('aria-pressed', String(id === preset));
    }
    plainButton.disabled = !on || !key?.curve;
    curveNote.textContent = `${times.length > 1 ? `${times.length} stretches` : `Key ${index + 1} to key ${index + 2}`}${key?.curve ? '' : ', timed by the key ease'}. Drag a handle to shape it.`;
  }
  registry.panels.add({ id: 'timing', page: 'camera', title: 'Timing to the next key', order: 30, shown: film => film.camera.keys.length > 1,
    build(host) {
      curveView = createCurveView({ change: curve => setCurve('Timing curve', curve, { gesture: 'curve' }) });
      presets = buttons(Object.values(CURVE_PRESETS).map(({ name, title, curve }) => ({ text: name, title, run: () => { if (editor.enabled()) setCurve(name, curve); } })), { columns: 3 });
      plainButton = el('button', '', { type: 'button', textContent: 'Key ease', title: 'Back to the key ease chosen above' });
      plainButton.addEventListener('click', () => { if (editor.enabled()) setCurve('Timing from the ease', undefined); });
      presets.append(plainButton);
      curveNote = note('');
      host.append(curveView.el, presets, curveNote);
    },
    refresh: () => { shownCurve = null; showCurve(); }, tick: showCurve });

  // ── Flying ──
  const flying = { glide: 0, wheel: 'zoom', ...readFlying(store) };
  editor.setFlying(flying);
  // On foot is for a shot, not for good: every start of the app flies.
  let walking = false, showWalk = () => {};
  const walk = (free, before, input, dt) => walkStep(free, before, input, dt, clear);
  function setWalking(on) {
    walking = on;
    editor.setFlying({ walk: on ? walk : null });
    notify(on ? 'The free cam walks: eye height, up steps, not through walls.' : 'The free cam flies.');
  }
  const keepFlying = change => {
    Object.assign(flying, change);
    editor.setFlying(change);
    try { store?.setItem(FLYING_STORE, JSON.stringify(flying)); } catch { /* storage is off */ }
  };
  registry.panels.add({ id: 'flying', page: 'camera', title: 'Flying', order: 40,
    build(host) {
      const glide = slider({ label: 'Glide', min: 0, max: 1, step: 0.01, value: flying.glide, reset: 0, title: 'The free cam picks up speed and rolls to a stop', format: value => value > 0 ? `${Math.round(value * 100)}%` : 'Off',
        input: value => keepFlying({ glide: value }) });
      const wheel = select({ label: 'Mouse wheel', options: [['zoom', 'Zooms'], ['speed', 'Changes the fly speed']], change: value => keepFlying({ wheel: value }) });
      wheel.set(flying.wheel);
      const feet = check({ label: 'Walk on the ground', title: 'The free cam stays at eye height, climbs steps, falls off ledges and stops at walls. Record a flight on foot for a handheld shot', change: setWalking });
      showWalk = () => feet.set(walking);
      host.append(feet.el, glide.el, wheel.el, buttons([['Slow', 2], ['Normal', 6], ['Fast', 16]].map(([text, speed]) => ({ text, title: `Fly at ${speed} m/s`, run: () => editor.setFlying({ speed }) }))));
    } });

  // ── Where the camera looks ──
  function lookAt(frame) {
    const pose = editor.poseNow(), subject = editor.subjectAt(now(), { subject: camera().subject, rig: 'orbit' });
    if (!pose || !subject) return;
    const chest = [subject.x, subject.y + CHEST_HEIGHT - 0.2, subject.z];
    let away = [pose.x - chest[0], pose.y - chest[1], pose.z - chest[2]];
    // From inside him (first person) the camera steps back behind his shoulder.
    if (Math.hypot(...away) < 1) away = [Math.sin(subject.yaw) * 3, 0.8, Math.cos(subject.yaw) * 3];
    const far = Math.hypot(...away);
    let reach = far;
    // Head to feet over seven tenths of the picture's height, or as far back as the walls allow.
    if (frame || far !== Math.hypot(pose.x - chest[0], pose.y - chest[1], pose.z - chest[2])) {
      const wanted = frame ? 0.95 / (0.7 * Math.tan(verticalFov(pose.fov) / 2)) : far;
      reach = Math.min(wanted, Math.max(0.8, clear(chest, chest.map((value, i) => value + away[i] / far * (wanted + 0.2))) - 0.2));
    }
    const [x, y, z] = chest.map((value, i) => value + away[i] / far * reach);
    const dx = chest[0] - x, dy = chest[1] - y, dz = chest[2] - z;
    editor.flyFrom({ ...pose, x, y, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), roll: 0 });
  }
  /** Keys the view on screen as the next one of the path: a step after its last key, where the playhead goes along. */
  function appendKey() {
    const last = camera().keys.at(-1), pose = editor.poseNow();
    if (!last || !pose) return editor.addKey();
    const t = Math.min(editor.duration, last.t + (Number($('cam-seg-seconds')?.value) || 2));
    if (t - last.t < KEY_SNAP_SECONDS) return notify('The path already reaches the end of the film.');
    editor.flyFrom(pose);
    editor.seek(t);
    editor.addKey();
  }

  const LIST = { group: 'Cameras', menu: 'camera', section: 'cameras' };
  const VIEW = { group: 'Cameras', menu: 'camera', section: 'view' };
  const PATH = { group: 'Camera path', menu: 'camera', section: 'path', when: () => camera().keys.length > 1 };
  registry.commands.add(
    { ...VIEW, id: 'cameraWalk', label: 'Walk on the ground', keywords: 'free cam foot handheld collision eye height', checked: () => walking, run: () => { setWalking(!walking); showWalk(); } },
    { ...VIEW, id: 'cameraAimPlace', label: 'Keep aimed at a place', keywords: 'look at point fixed target watch', run: () => stageThings.pickPoint({ hint: 'Click the place the camera should keep looking at', done: keepAimed }) },
    { ...VIEW, id: 'cameraThrow', label: 'Follow a grenade', keywords: 'smoke flash molotov he throw watch projectile', when: () => throws().length > 0, run: () => watchThrow(throwNear(throws(), editor.clock.takeAt(now()))) },
    { ...LIST, id: 'cameraNew', label: 'New camera', keywords: 'add another angle', run: newCamera },
    { ...LIST, id: 'cameraDuplicate', label: 'Duplicate this camera', keywords: 'copy variant take', run: duplicateCamera },
    { ...LIST, id: 'cameraNext', label: 'Next camera', keys: ['KeyX'], keywords: 'switch cycle angle', run: nextCamera },
    { ...VIEW, id: 'lookAtSubject', label: 'Look at the player', keys: ['KeyH'], keywords: 'aim point subject target him', run: () => lookAt(false) },
    { ...VIEW, id: 'frameSubject', label: 'Frame the player head to feet', keys: ['Shift+KeyH'], keywords: 'aim fit subject him full body', run: () => lookAt(true) },
    { ...VIEW, id: 'appendKey', label: 'Key this view as the next one', keys: ['Shift+KeyK'], keywords: 'append add key path', run: appendKey },
    { ...PATH, id: 'pathEven', label: 'Even speed along the path', keywords: 'constant retime', run: () => whole('Even speed', evenSpeed(rough(), editor.subjectAt), 'The camera flies at one speed now.') },
    { ...PATH, id: 'pathFit', label: 'Fit the path to the marks', keywords: 'duration stretch length', run() {
      const { start, end } = rangeSpan(film().range, editor.duration);
      fit(start, end, `The path runs from ${formatTime(start)} to ${formatTime(end)}.`);
    } },
    { ...PATH, id: 'pathEaseEnds', label: 'Ease the ends of the path', keywords: 'soft start stop curve', run: () => whole('Ease the ends', easeWholePath(camera().keys, 'ends')) },
    { ...PATH, id: 'pathEaseAll', label: 'Ease at every key', keywords: 'soft stop curve', run: () => whole('Ease every key', easeWholePath(camera().keys, 'all')) },
    { ...PATH, id: 'pathPlain', label: 'Take the timing curves away', keywords: 'linear remove easing', run: () => whole('No easing', easeWholePath(camera().keys, 'none')) },
    { ...PATH, id: 'pathReverse', label: 'Fly the path the other way', keywords: 'reverse backwards flip', run() {
      const { keys, tracks } = camera();
      if (editor.editCamera('Reverse the path', { keys: reversePath(keys), ...current, ...(tracks && { tracks: reverseTracks(tracks, keys[0].t, keys.at(-1).t) }) })) notify('The path runs the other way.');
    } },
    { ...PATH, id: 'keyLens', label: 'Key the lens', keywords: 'zoom focal length fov track keyframe', when: () => camera().keys.length > 0, run: () => toggleTrackKey('lens') },
    { ...PATH, id: 'keyRoll', label: 'Key the roll', keywords: 'tilt dutch angle track keyframe', when: () => camera().keys.length > 0, run: () => toggleTrackKey('roll') },
  );

  registry.lanes.add(...['lens', 'roll'].map(id => createCameraTrackLane({ editor, id, openPage: () => shell?.openPage?.('camera') })));

  // The page reads top down: which camera, what it follows, its lens, its keys. The page's own sections stay between these.
  const page = $('editor-camera');
  const sections = [...(page.querySelectorAll?.('section') ?? [])];
  const mine = id => sections.find(node => node.dataset.panel === id);
  const own = sections.filter(node => !node.dataset.panel);
  if (own.length >= 3 && mine('cameras')) for (const [i, id] of ['cameras', 'follow', 'lens'].entries()) page.insertBefore(mine(id), own[i]);

  // The ways of holding the camera, over the two sliders they set.
  const slide = $('cam-handheld')?.closest?.('label');
  if (slide) {
    const style = select({ label: 'Handheld', options: [...Object.entries(HANDHELD_STYLES).map(([id, { name }]) => [id, name]), ['custom', 'Custom']], title: 'How the film camera and the free cam are held. The sliders under it fine-tune it. First person has its own under Feel',
      change(id) { const chosen = HANDHELD_STYLES[id]; if (chosen) editor.editCamera('Handheld style', { handheld: chosen.handheld, handheldPace: chosen.handheldPace }); show(); } });
    const show = () => style.set(handheldStyle(camera()), { disabled: !editor.enabled() });
    slide.before(style.el);
    editor.onFilm(show);
    editor.onView(show);
    show();
  }
  return { aimHere, keepAimed };
}

/** Fills a dropdown when its options changed, so an open one is left alone. */
export function fillSelect(list, options) {
  const signature = JSON.stringify(options);
  if (list.dataset.options === signature) return;
  list.dataset.options = signature;
  list.replaceChildren(...options.map(([value, textContent]) => el('option', '', { value, textContent })));
}
export function readFlying(store) {
  try {
    const { glide, wheel } = JSON.parse(store?.getItem(FLYING_STORE) ?? '{}') ?? {};
    return { ...(glide >= 0 && glide <= 1 && { glide }), ...(['zoom', 'speed'].includes(wheel) && { wheel }) };
  } catch { return {}; }
}
