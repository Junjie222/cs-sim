// The Shots page: ready-made moves around somebody (shot-recipes.mjs), cutting between cameras (film-shots.mjs, shot-lane.mjs), recording a
// flight as a path (flight-path.mjs), saved moves (path-tools.mjs), and camera motion to and from other programs (camera-transfer.mjs).
// Everything it makes is an ordinary camera with ordinary keys.
import { buttons, check, field, note, select, slider } from './editor-ui.mjs';
import { fillSelect } from './camera-tools.mjs';
import { anchorCameraPose } from './camera-rig.mjs';
import { retimeTracks } from './camera-tracks.mjs';
import { addCamera, cameraById, camerasOf, cameraId, cameraName, changeCamera, freeCameraName } from './film-cameras.mjs';
import { createFilmCamera } from './film-model.mjs';
import { createFlightRecorder, fitFlight, smoothFlight } from './flight-path.mjs';
import { createShotLane, shotCamera, shotChoices, shotName } from './shot-lane.mjs';
import { addFreeze, createFilmClock } from './film-time.mjs';
import { BLEND_LIMIT, changeShot, cutTo, dropShot, placeShot, shotAt, SHOT_VIEWS, splitShot } from './film-shots.mjs';
import { freePath, normalizeSavedMoves, placePath, SAVED_MOVE_LIMIT } from './path-tools.mjs';
import { momentShot, MOMENT_SHOTS } from './moment-shots.mjs';
import { makeShot, SHOT_RECIPES, SHOT_SIDES, SHOT_SIZES } from './shot-recipes.mjs';
import { MOTION_FORMATS, MOTION_RATES, motionFile, readMotion, sampleMotion } from './camera-transfer.mjs';
import { rangeSpan } from './film-marks.mjs';
import { retimeFilm } from './film-retime.mjs';
import { formatTime } from './timecode.mjs';
import { LENSES } from './lens.mjs';

const MOVES_STORE = 'strafe-camera-moves';
const SHORTEST_FLIGHT = 0.25;
/** How a shot can be split: [layout, how many views, name]. */
const SPLITS = [['columns', 2, '2 side by side'], ['rows', 2, '2 stacked'], ['columns', 3, '3 side by side'], ['rows', 3, '3 stacked'], ['grid', 4, '4 in a grid'], ['columns', 4, '4 side by side']];
const splitKey = split => split ? `${split.layout}-${split.with.length + 1}` : '';
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

/**
 * `actors()` and `clear(from, to)` are as in camera-tools.mjs. `kills()` answers [{ t (film seconds), bot }], `playing()` and `play(on)` are
 * the transport, `playSpan(start, end)` plays a part of the film, `saveText({ extension, data, suffix })` asks where to save a file and answers its name, `output()` is { width, height }
 * of the export.
 */
export function createShotTools({ $, editor, shell, actors, clear, kills = () => [], playing = () => false, play = () => {}, playSpan = () => {}, saveText, mapName = () => undefined,
  output = () => ({ width: 1920, height: 1080 }), store = globalThis.localStorage }) {
  const { registry, notify } = editor;
  const film = () => editor.film;
  const now = () => editor.time;
  const openPage = () => shell.openPage('shots');

  /** What the film shows now, as something to cut back to. */
  function baseView() {
    if (editor.mode !== 'free' && editor.mode !== 'path') return editor.mode;
    return film().camera.keys.length ? cameraId(film().camera) : 'pov';
  }
  /** Adds a camera to `from` (the film unless given) and cuts to it for its length if asked. Null when the film is full. */
  function withShot(from, camera, start, end, cut, duration, base = baseView()) {
    const change = addCamera(from, { ...createFilmCamera(), ...camera, name: freeCameraName(from, camera.name) }, { replaceEmpty: true });
    if (!change) { notify('This film has as many cameras as it can hold.'); return null; }
    const id = cameraId(change.camera);
    return { id, change: { ...change, ...(cut && { shots: placeShot(from.shots, start, end, id, { base: base === id ? 'pov' : base, duration }) }) } };
  }
  function show(id, start, cut) {
    if (cut) { editor.watchFilm(); shell.showTrack('shots'); } else editor.chooseCamera(id);
    editor.seek(start);
  }

  // ── Recipes ──
  const wanted = { subject: undefined, side: 'auto', size: 'medium', lens: '', length: 'auto', cut: true };
  const lensWanted = () => wanted.lens === '' ? undefined : wanted.lens === 'auto' ? 'auto' : Number(wanted.lens);
  function lengthOf(recipe) {
    if (wanted.length === 'auto') return recipe.seconds;
    if (wanted.length !== 'marks') return Number(wanted.length);
    const { start, end } = rangeSpan(film().range, editor.duration);
    return end - start;
  }
  // The last move that was put in, and the view it was cut into (`base`). While nothing was changed since, choosing another one takes its place instead of adding a camera.
  let last = null;
  const stepsDone = () => editor.steps.filter(step => step.done).length;
  const untouched = () => last !== null && stepsDone() === last.steps && editor.undoLabel === last.label && editor.enabled();
  function place(id) {
    // Somewhere else on the timeline a move is one more. On the cut it ends with the next one follows it, unless playing it again stopped there.
    const swap = untouched() && now() >= last.start - 1e-3 && now() < last.end + (last.replayed ? 1 / 32 : -1e-3) && last;
    const was = now(), base = swap ? swap.base : baseView();
    if (swap) { editor.goToStep(swap.steps - 1); editor.seek(swap.at); }
    if (!(id === 'frozen' ? frozenOrbit(base) : putIn(id, SHOT_RECIPES[id], base)) && swap) { editor.keyboard.run('redo'); editor.seek(was); }
  }
  function putIn(id, recipe, base) {
    const at = now();
    const eyes = Boolean(recipe.eyes);
    const subject = eyes ? undefined : wanted.subject;
    const following = { subject, rig: 'orbit' };
    let start = wanted.length === 'marks' ? rangeSpan(film().range, editor.duration).start : recipe.ends ? now() - lengthOf(recipe) : now();
    // A whip swings to whoever is hit next, and gets there as it happens.
    const hit = id === 'whip' && kills().find(kill => kill.bot !== subject && kill.t > now() - 0.5 && kill.t < now() + 2.5);
    if (hit && wanted.length !== 'marks') start = hit.t - lengthOf(recipe) * 0.45;
    start = Math.max(0, start);
    const end = Math.min(editor.duration, start + lengthOf(recipe));
    if (end - start < 0.2) return notify(recipe.ends ? 'There is no room before this moment. Move the playhead on.' : 'There is no room after this moment. Move the playhead back.');
    const shot = makeShot(id, { start, end, side: wanted.side, size: wanted.size, lens: lensWanted(), clear, subjectAt: t => editor.subjectAt(t, following), eyesAt: editor.eyesAt,
      ...(hit && { targetAt: t => editor.subjectAt(t, { subject: hit.bot, rig: 'orbit' }) }) });
    if (!shot) return notify('This move does not fit here. Try another moment or side.');
    const { clear: free, ...camera } = shot;
    const made = withShot(film(), { ...camera, ...(subject !== undefined && { subject }) }, start, end, wanted.cut, editor.duration, base);
    if (!made || !editor.edit(recipe.name, made.change)) return;
    show(made.id, start, wanted.cut);
    last = { label: recipe.name, steps: stepsDone(), at, start, end, base };
    showReplay();
    notify(`${recipe.name} from ${formatTime(start)} to ${formatTime(end)}.${free ? '' : ' It is tight here, so the camera came closer.'} Another move takes its place while you change nothing.`);
    return true;
  }
  /** The take stops at the playhead and the camera goes round the moment. */
  function frozenOrbit(base) {
    const at = now(), seconds = wanted.length === 'auto' ? 2.5 : Math.min(10, lengthOf(SHOT_RECIPES.orbit));
    const { clock } = editor;
    const take = clock.takeAt(at);
    if (clock.locate(at).id || film().time?.holds?.some(hold => Math.abs(hold.t - take) < 1e-3)) return notify('The film already stops here. Pick another moment.');
    const still = editor.subjectAt(at, { subject: wanted.subject, rig: 'orbit' });
    const shot = still && makeShot('orbit', { start: at, end: at + seconds, side: wanted.side, size: wanted.size, lens: lensWanted(), clear, subjectAt: () => still, turn: 200 });
    if (!shot) return notify('There is nobody here to go round.');
    const time = addFreeze(film().time, take, seconds);
    const next = { ...film(), ...retimeFilm(film(), time, clock.takeSeconds).film };
    const { clear: _free, ...camera } = shot;
    const made = withShot(next, { ...camera, name: 'Frozen orbit', ...(wanted.subject !== undefined && { subject: wanted.subject }) }, at, at + seconds, true, createFilmClock(time, clock.takeSeconds).duration, base);
    if (!made || !editor.edit('Frozen orbit', { ...next, ...made.change })) return;
    shell.showTrack('time');
    show(made.id, at, true);
    last = { label: 'Frozen orbit', steps: stepsDone(), at, start: at, end: at + seconds, base };
    showReplay();
    notify(`Everything stops at ${formatTime(at)} and the camera goes round it for ${seconds} s. Another move takes its place while you change nothing.`);
    return true;
  }
  /** Makes the film a clip of `moment` (moments-panel.mjs) with a camera on it, as one step. */
  function clipMoment(kind, { moments, at, name, next }, { slow = true } = {}) {
    const { takeSeconds } = editor.clock;
    const made = momentShot(kind, film(), { moments, at, next, takeSeconds, slow, clear, ...editor.atTake });
    if (made.problem) return notify(made.problem);
    editor.edit(MOMENT_SHOTS[kind].step, made.change);
    shell.showTrack('time');
    if (made.camera === null) editor.setMode('pov'); else show(made.camera, 0, true);
    editor.seek(0);
    notify(`Made a clip ${MOMENT_SHOTS[kind].said}: ${name}, ${formatTime(editor.duration)}.${made.tight ? ' It is tight there, so the camera came closer.' : ''} Space plays it, Ctrl+Z takes it back.`);
  }
  /** Plays the move at the playhead, or the last one that was put in: its shot, or its camera from the first key to the last. */
  function moveSpan() {
    if (untouched()) return last;
    const { shots, camera } = film();
    const i = shots ? shots.indexOf(shotAt(shots, now())) : -1;
    if (i >= 0 && typeof shots[i].camera === 'number') return { start: shots[i].t, end: shots[i + 1]?.t ?? editor.duration };
    return camera.keys.length > 1 ? { start: camera.keys[0].t, end: camera.keys.at(-1).t } : null;
  }
  function replayMove() {
    const span = moveSpan();
    if (!span) return notify('Put a move in first.');
    if (span === last) last.replayed = true;
    if (film().shots) editor.watchFilm(); else editor.setMode('path');
    playSpan(span.start, span.end);
  }
  let replayButton = null;
  function showReplay() { if (replayButton) replayButton.disabled = !editor.enabled() || !moveSpan(); }
  let whom, side, size, lens, length, cutBox;
  registry.pages.add({ id: 'shots', label: 'Shots', title: 'Shots', subtitle: 'Moves, cuts and recording', tape: 'var(--ed-accent)', before: 'time' });
  registry.panels.add({ id: 'recipes', page: 'shots', title: 'Ready-made moves', order: 10,
    build(host) {
      const pick = (label, name, options, title) => select({ label, options, title, change: value => { wanted[name] = value; } });
      whom = select({ label: 'Around', options: [['', 'The player']], change: value => { wanted.subject = value === '' ? undefined : Number(value); } });
      side = pick('From', 'side', Object.entries(SHOT_SIDES).map(([id, { name }]) => [id, name]), 'Which side of the player the camera starts on');
      size = pick('Size', 'size', Object.entries(SHOT_SIZES).map(([id, { name }]) => [id, name]));
      size.set('medium');
      lens = pick('Lens', 'lens', [['', 'Standard'], ['auto', 'Suits the move'], ...LENSES.map(mm => [String(mm), `${mm} mm`])], 'A longer lens stands further back, so the player stays as large. Dolly zoom always brings its own.');
      length = pick('Length', 'length', [['auto', 'Automatic'], ...[1, 2, 3, 5, 8, 12].map(seconds => [String(seconds), `${seconds} s`]), ['marks', 'The marks']]);
      cutBox = check({ label: 'Cut to it and back', title: 'The film shows this camera while the move runs', change: on => { wanted.cut = on; } });
      cutBox.set(true);
      const again = buttons([{ text: 'Replay the move', title: 'Plays just this move', command: 'shot-replay' }]);
      replayButton = again.children[0];
      host.append(whom.el, side.el, size.el, lens.el, length.el, cutBox.el,
        buttons([...Object.entries(SHOT_RECIPES).map(([id, { name, title }]) => ({ text: name, title, command: `shot-${id}` })), { text: 'Frozen orbit', command: 'shot-frozen', title: 'Stops the take here and goes round the moment' }], { columns: 2 }), again,
        note('Starts at the playhead, on a side where nothing stands in the way.'));
    },
    refresh() {
      const off = { disabled: !editor.enabled() };
      showReplay();
      const list = actors();
      if (!list.some(({ id }) => id === wanted.subject)) wanted.subject = undefined;
      fillSelect(whom.input, list.map(({ id, name }) => [id === undefined ? '' : String(id), name]));
      whom.set(wanted.subject === undefined ? '' : String(wanted.subject), off);
      for (const [control, name] of [[side, 'side'], [size, 'size'], [lens, 'lens'], [length, 'length'], [cutBox, 'cut']]) control.set(wanted[name], off);
    } });

  // ── Cuts ──
  const shotHere = () => film().shots && shotAt(film().shots, now());
  function cutHere(camera) {
    const { shots } = film();
    if (shots && shotAt(shots, now()).camera === camera && !shotAt(shots, now()).split) return notify(`${shotName(film(), camera)} is already on here.`);
    const base = baseView();
    // Without shots or keys the film is this view already.
    if (!shots && camera === 'pov' && base === 'pov') return notify('There is no other camera to cut from yet. Key the camera first, or use a ready-made move.');
    if (typeof camera === 'number' && !cameraById(film(), camera)?.keys.length) return notify(`${shotName(film(), camera)} has no keys yet. Key it first.`);
    if (!editor.edit('Cut', { shots: cutTo(shots, now(), camera, base === camera ? 'pov' : base) })) return;
    editor.watchFilm();
    shell.showTrack('shots');
    notify(`Cuts to ${shotName(film(), camera)} at ${formatTime(now())}.`);
  }
  function removeCut() {
    const shot = shotHere();
    if (shot && film().shots.length > 1 && shot === film().shots[0]) return notify('There is no cut before this.');
    if (!shot || film().shots.length < 2) return editor.edit('Remove shots', { shots: undefined }) && notify('The film shows one camera again.');
    editor.edit('Remove cut', { shots: dropShot(film().shots, shot.t) });
  }
  function jumpCut(way) {
    const times = film().shots?.map(shot => shot.t) ?? [];
    const t = way > 0 ? times.find(at => at > now() + 1e-3) : times.findLast(at => at < now() - 1e-3);
    if (t === undefined) return notify(way > 0 ? 'No later cut.' : 'No earlier cut.');
    editor.seek(t);
  }
  // ── Several cameras at once ──
  function splitHere(choice) {
    const [layout, count] = SPLITS.find(([layout, count]) => `${layout}-${count}` === choice) ?? [];
    const { shots } = film();
    const base = baseView(), shot = shotHere();
    const first = shot?.camera ?? base;
    // What is not on yet comes first: the other cameras, then the game's own views.
    const free = shotChoices(film()).map(([value]) => shotCamera(value)).filter(camera => camera !== first && !shot?.split?.with.includes(camera) && (typeof camera === 'string' || cameraById(film(), camera).keys.length));
    const others = [...shot?.split?.with ?? [], ...free].slice(0, (count ?? 1) - 1);
    while (others.length < (count ?? 1) - 1) others.push('pov');
    if (!editor.edit(layout ? 'Split screen' : 'One picture', { shots: splitShot(shots, now(), layout && { layout, with: others }, base) })) return;
    if (!layout) return;
    editor.watchFilm();
    shell.showTrack('shots');
    notify(shots ? 'This shot shows several cameras at once.' : 'The film shows several cameras at once. Cut here to end it at the playhead.');
  }
  function splitView(index, camera) {
    const { split } = shotHere();
    editor.edit('Change split view', { shots: splitShot(film().shots, now(), { ...split, with: split.with.map((other, i) => i === index ? camera : other) }) });
  }
  let cutChoice = 'pov';
  let cutSelect, thisShot, blend, cutNote, cutButtons, splitSelect, splitViews;
  let shownCut = '';
  function showCut() {
    const on = editor.enabled(), shot = shotHere();
    const signature = JSON.stringify([on, shot, film().shots?.length, camerasOf(film()).map(camera => [cameraId(camera), camera.name])]);
    if (signature === shownCut) return;
    shownCut = signature;
    const choices = shotChoices(film());
    if (!choices.some(([value]) => value === cutChoice)) cutChoice = 'pov';
    fillSelect(cutSelect.input, choices);
    fillSelect(thisShot.input, choices);
    cutSelect.set(cutChoice, { disabled: !on });
    thisShot.set(shot ? String(shot.camera) : 'pov', { disabled: !on });
    const canBlend = shot && shot.t > 0;
    blend.set(shot?.blend ?? 0, { disabled: !on || !canBlend });
    thisShot.el.hidden = !shot;
    blend.el.hidden = !shot || Boolean(shot.split);
    splitSelect.set(splitKey(shot?.split), { disabled: !on });
    for (const [i, view] of splitViews.entries()) {
      const camera = shot?.split?.with[i];
      view.el.hidden = camera === undefined;
      if (camera === undefined) continue;
      fillSelect(view.input, choices);
      view.set(String(camera), { disabled: !on });
    }
    cutButtons.hidden = !shot;
    cutNote.textContent = shot ? `This shot starts at ${formatTime(shot.t)}. Drag a cut on the Shots track to move it.` : 'The film shows one camera. Cut to another view and a Shots track appears.';
  }
  registry.panels.add({ id: 'cuts', page: 'shots', title: 'Cuts', order: 20,
    build(host) {
      cutSelect = select({ label: 'Cut to', options: [], change: value => { cutChoice = value; } });
      const cut = buttons([{ text: 'Cut here', title: 'The film shows that camera from the playhead on', run: () => { if (editor.enabled()) cutHere(shotCamera(cutChoice)); } }]);
      thisShot = select({ label: 'This shot', options: [], change(value) {
        const shot = shotHere();
        if (shot) editor.edit('Change shot', { shots: changeShot(film().shots, shot.t, { camera: shotCamera(value) }) });
      } });
      blend = slider({ label: 'Glide in', min: 0, max: BLEND_LIMIT, step: 0.05, value: 0, reset: 0, format: value => value > 0 ? `${value.toFixed(2)} s` : 'Cut', title: 'Flies over from the shot before instead of cutting',
        input(value) {
          const shot = shotHere();
          if (shot) editor.edit('Glide', { shots: changeShot(film().shots, shot.t, { blend: value }) }, { gesture: 'shot-glide' });
        } });
      splitSelect = select({ label: 'Split screen', options: [['', 'Off'], ...SPLITS.map(([layout, count, name]) => [`${layout}-${count}`, name])], title: 'Shows up to four cameras at once for the length of this shot', change: splitHere });
      splitViews = ['Second view', 'Third view', 'Fourth view'].map((label, i) => select({ label, options: [], change: value => splitView(i, shotCamera(value)) }));
      cutNote = note('');
      cutButtons = buttons([{ text: 'Previous', command: 'cutPrev' }, { text: 'Next', command: 'cutNext' }, { text: 'Remove cut', command: 'cutRemove', danger: true, title: 'The shot before goes on instead' }]);
      host.append(cutSelect.el, cut, thisShot.el, blend.el, splitSelect.el, ...splitViews.map(view => view.el), cutButtons, cutNote);
    },
    refresh: () => { shownCut = ''; showCut(); }, tick: showCut });

  // ── Recording a flight ──
  let recorder = null, stopListening = null, wasPlaying = false, smoothing = 0.35;
  // The last flight, so its smoothing can still be changed: { samples, id, keys }.
  let flown = null;
  const badge = el('div', 'ed-rec', { hidden: true });
  $('ed-cam-label')?.parentElement?.append?.(badge);
  const flightKeys = samples => fitFlight(smoothFlight(samples, smoothing));
  function startFlight() {
    if (editor.duration - now() < SHORTEST_FLIGHT) return notify('The film ends here. Move the playhead back first.');
    if (editor.mode !== 'free') { const pose = editor.poseNow(); if (pose) editor.flyFrom(pose); else editor.setMode('free'); }
    recorder = createFlightRecorder();
    wasPlaying = false;
    badge.hidden = false;
    badge.textContent = 'REC';
    stopListening = editor.onStep((t, pose, mode) => {
      const last = recorder.samples.at(-1);
      // It ends when the film does, when it goes back (a loop, a seek), and when another camera is looked through.
      if (mode !== 'free' || (last && t < last.t - 1e-6) || (wasPlaying && !playing())) return stopFlight();
      wasPlaying ||= playing();
      recorder.add(t, pose);
      const text = `REC ${recorder.seconds.toFixed(1)} s`;
      if (badge.textContent !== text) badge.textContent = text;
    });
    play(true);
    showFlight();
    notify('Recording. Fly with the mouse and the keys; press the key again to stop.');
  }
  function stopFlight() {
    stopListening?.();
    stopListening = null;
    badge.hidden = true;
    const { samples, seconds } = recorder;
    recorder = null;
    play(false);
    if (seconds < SHORTEST_FLIGHT) { showFlight(); return notify('That was too short to keep.'); }
    const keys = flightKeys(samples);
    const made = withShot(film(), { name: 'Flight', interpolation: 'spline', rig: 'own', keys: keys.map(key => anchorCameraPose(key, editor.subjectAt(key.t, {}))) }, 0, 0, false);
    if (!made) { showFlight(); return; }
    editor.edit('Record a flight', made.change);
    flown = { samples, id: made.id, keys: film().camera.keys };
    editor.chooseCamera(made.id);
    editor.seek(keys[0].t);
    showFlight();
    notify(`Recorded ${seconds.toFixed(1)} s as ${keys.length} keys. Smoothing can still be changed on the Shots page.`);
  }
  // Another take was opened: what was flown belongs to the one before.
  editor.onFilm((_film, before) => {
    if (before) return;
    flown = null;
    if (!recorder) return;
    stopListening?.();
    stopListening = recorder = null;
    badge.hidden = true;
    showFlight();
  });
  const toggleFlight = () => recorder ? stopFlight() : startFlight();
  /** The flight that was just recorded, while its keys are as they were made. */
  const freshFlight = () => flown && cameraId(film().camera) === flown.id && film().camera.keys === flown.keys;
  function eyesPath() {
    const { start, end } = rangeSpan(film().range, editor.duration);
    const { clock } = editor;
    const samples = [], cuts = [];
    for (let i = 0, count = Math.ceil((end - start) * 60); i <= count; i++) {
      const t = Math.min(end, start + i / 60), eyes = editor.eyesAt(t);
      // A scope snaps to its zoom as a cut does, instead of sliding there.
      const before = samples.at(-1);
      if (before && (clock.cutBetween(before.t, t) || Math.abs(Math.log(Math.tan((eyes?.fov ?? before.fov) * Math.PI / 360) / Math.tan(before.fov * Math.PI / 360))) > 0.12)) cuts.push(t);
      if (eyes && t > (samples.at(-1)?.t ?? -1)) samples.push({ ...eyes, t });
    }
    if (samples.length < 2) return notify('There is no first person view to copy here.');
    const keys = fitFlight(samples, { cuts });
    const made = withShot(film(), { name: 'First person', interpolation: 'spline', rig: 'own', keys: keys.map(key => anchorCameraPose(key, editor.subjectAt(key.t, {}))) }, 0, 0, false);
    if (!made) return;
    editor.edit('First person as a path', made.change);
    editor.chooseCamera(made.id);
    notify(`First person is a camera path of ${keys.length} keys now. Change any of them.`);
  }
  let recordButton, smooth, flightNote;
  function showFlight() {
    if (!recordButton) return;
    recordButton.firstChild.textContent = recorder ? 'Stop recording' : 'Record a flight';
    recordButton.classList.toggle('is-recording', Boolean(recorder));
    smooth.set(smoothing, { disabled: !editor.enabled() });
    flightNote.textContent = freshFlight() ? `The last flight is ${film().camera.keys.length} keys. The slider still changes it.` : 'Plays the film from here while you fly. A slower preview makes it easier.';
  }
  registry.panels.add({ id: 'flight', page: 'shots', title: 'Record', order: 30,
    build(host) {
      const row = buttons([{ text: 'Record a flight', command: 'recordFlight', title: 'Flies become a path of a few keys' }]);
      [recordButton] = row.children;
      smooth = slider({ label: 'Smoothing', min: 0, max: 1, step: 0.05, value: smoothing, reset: 0.35, format: value => value > 0 ? `${Math.round(value * 100)}%` : 'Off', title: 'Takes out the shake of the hand',
        input(value) {
          smoothing = value;
          if (!freshFlight()) return;
          const keys = flightKeys(flown.samples).map(key => anchorCameraPose(key, editor.subjectAt(key.t, {})));
          if (editor.edit('Smooth the flight', changeCamera(film(), flown.id, { keys }), { gesture: 'smooth-flight' })) flown.keys = film().camera.keys;
          showFlight();
        } });
      flightNote = note('');
      host.append(row, smooth.el, flightNote, buttons([{ text: 'First person as a path', command: 'eyesPath', title: 'Copies what the player saw between the marks into a camera of its own' }]));
    },
    refresh: showFlight });

  // ── Saved moves ──
  let moves = [];
  try { moves = normalizeSavedMoves(JSON.parse(store?.getItem(MOVES_STORE) ?? '[]')); } catch { /* storage is off, or was edited by hand */ }
  function keepMoves(next) {
    moves = normalizeSavedMoves(next);
    try { store?.setItem(MOVES_STORE, JSON.stringify(moves)); } catch { notify('There is no room left to save moves.'); }
    showMoves();
  }
  function saveMove(name) {
    const { camera } = film();
    if (!camera.keys.length) { notify('This camera has no keys to save.'); return false; }
    if (moves.length >= SAVED_MOVE_LIMIT) { notify('Remove a saved move first.'); return false; }
    const move = freePath(camera, editor.subjectAt);
    keepMoves([{ ...move, name, map: mapName() }, ...moves.filter(other => other.name !== name)]);
    notify(`Saved ${name}. It can be used in any take.`);
    return true;
  }
  let onSpot = false;
  function useMove(move) {
    if (onSpot && move.map !== mapName()) return notify(`${move.name} was made on another map. Choose “Around the player”.`);
    const { keys: _keys, name, map: _map, point, ...given } = move;
    // A camera aimed at a place in the map looks there again on that spot, and at the player anywhere else.
    const rest = { ...given, ...(onSpot && point && { point }) };
    const start = now();
    const placeAt = onSpot ? null : t => editor.subjectAt(t, {});
    const keys = placePath(move, start, { placeAt }).filter(key => key.t <= editor.duration + 1e-6).map(key => anchorCameraPose(key, editor.subjectAt(key.t, rest)));
    if (!keys.length) return;
    // Like a ready-made move the film shows it while it runs; one that is a single key has no length to show.
    const end = Math.min(editor.duration, keys.at(-1).t), cut = wanted.cut && end - start > 0.05;
    const made = withShot(film(), { ...rest, name, keys, ...(rest.tracks && { tracks: retimeTracks(rest.tracks, t => t + start) }) }, start, end, cut, editor.duration);
    if (!made || !editor.edit(`Use ${name}`, made.change)) return;
    show(made.id, start, cut);
    notify(cut ? `The film cuts to ${name} here and back at ${formatTime(end)}.` : `${name} starts at the playhead.`);
  }
  let moveList, moveName, moveSpot;
  function showMoves() {
    if (!moveList) return;
    const off = !editor.enabled();
    moveName.set(cameraName(film().camera), { disabled: off });
    moveList.hidden = moveSpot.el.hidden = !moves.length;
    moveList.replaceChildren(...moves.map(move => {
      const row = el('li');
      const use = el('button', 'cam-move', { type: 'button', textContent: move.name, disabled: off, title: `${move.keys.length} keys over ${move.keys.at(-1).t.toFixed(1)} s${move.map ? `, made on ${move.map}` : ''}. Puts it in at the playhead.` });
      use.addEventListener('click', () => useMove(move));
      const remove = el('button', 'time-marker-drop', { type: 'button', textContent: '×', title: 'Forget this move' });
      remove.setAttribute('aria-label', `Forget ${move.name}`);
      remove.addEventListener('click', () => keepMoves(moves.filter(other => other !== move)));
      row.append(use, remove);
      return row;
    }));
  }
  registry.panels.add({ id: 'moves', page: 'shots', title: 'Saved moves', order: 40,
    build(host) {
      moveName = field({ label: 'Name', commit: () => {} });
      moveName.input.maxLength = 32;
      moveSpot = select({ label: 'Put it', options: [['player', 'Around the player'], ['map', 'Same spot on the map']], change: value => { onSpot = value === 'map'; } });
      moveList = el('ol', 'cam-moves');
      host.append(moveName.el, buttons([{ text: 'Save this camera’s move', title: 'Keeps the path to use again in any take', run: () => { if (editor.enabled()) saveMove(moveName.input.value.trim() || cameraName(film().camera)); } }]), moveSpot.el, moveList);
    },
    refresh: showMoves });

  // ── Other programs ──
  const motion = { format: 'py', fps: 60, at: 'own' };
  async function exportMotion() {
    const { start, end } = rangeSpan(film().range, editor.duration);
    const single = !film().shots || editor.solo;
    const sampled = sampleMotion({ start, end, fps: motion.fps, ...output(), poseAt: t => editor.pictureAt(t).pose ?? editor.gameView(editor.mode, t), cutAt: t => editor.pictureAt(t).cut, subjectAt: t => editor.subjectAt(t, {}) });
    if (!sampled) return notify('There is no camera to export. Key one first, or look through first person, Follow or Wide.');
    const { camera } = film();
    const data = motionFile(motion.format, sampled, { name: !single ? 'Film camera' : camera.keys.length ? cameraName(camera) : SHOT_VIEWS[editor.mode] ?? cameraName(camera), map: mapName(), start, ...(single && camera.keys.length && { camera }) });
    const saved = await saveText({ extension: motion.format, data, suffix: 'camera' });
    notify(saved ? `Saved ${saved}: ${sampled.rows.length} frames.` : 'Save canceled.');
  }
  function importMotion(text, filename) {
    let read;
    try { read = readMotion(text, filename); } catch (error) { return notify(error.message); }
    const { name, camera, start } = read;
    const first = motion.at === 'own' && start < editor.duration - 0.05 ? start : now();
    const shift = first - camera.keys[0].t;
    const known = actors().some(({ id }) => id === camera.subject);
    const keys = camera.keys.map(key => ({ ...key, t: key.t + shift })).filter(key => key.t <= editor.duration + 1e-6);
    if (!keys.length) return notify('That camera starts after the film ends.');
    const { id: _id, ...plain } = camera;
    const made = withShot(film(), { ...plain, ...(plain.tracks && { tracks: retimeTracks(plain.tracks, t => t + shift < 0 ? null : t + shift) }), subject: known ? camera.subject : undefined, name, keys: keys.map(key => key.anchor ? key : anchorCameraPose(key, editor.subjectAt(key.t, camera))) }, 0, 0, false);
    if (!made) return;
    editor.edit('Import camera', made.change);
    editor.chooseCamera(made.id);
    editor.seek(first);
    notify(`Imported ${name}: ${keys.length} keys from ${formatTime(first)}.`);
  }
  const file = el('input', '', { type: 'file', accept: '.json,.csv,.tsv,.txt', hidden: true });
  file.addEventListener('change', async () => {
    const [chosen] = file.files ?? [];
    file.value = '';
    if (!chosen) return;
    if (chosen.size > 40 * 1024 ** 2) return notify('That file is too large to be a camera.');
    importMotion(await chosen.text(), chosen.name);
  });
  let motionFormat, motionRate, motionAt, motionNote;
  registry.panels.add({ id: 'motion', page: 'shots', title: 'Camera for other programs', order: 50,
    build(host) {
      motionFormat = select({ label: 'For', options: Object.entries(MOTION_FORMATS).map(([id, { name }]) => [id, name]), change: value => { motion.format = value; showMotion(); } });
      motionRate = select({ label: 'Frame rate', options: MOTION_RATES.map(fps => [String(fps), `${fps} fps`]), title: 'Take the frame rate of your video', change: value => { motion.fps = Number(value); } });
      motionAt = select({ label: 'Imports go', options: [['own', 'To their own time'], ['playhead', 'To the playhead']], change: value => { motion.at = value; } });
      motionNote = note('');
      host.append(motionFormat.el, motionRate.el, buttons([{ text: 'Export…', command: 'cameraExport', title: 'The camera between the marks, one row for every frame' }, { text: 'Import…', command: 'cameraImport', title: 'A camera saved here, or a table with time, x, y, z, yaw and pitch' }]), motionAt.el, motionNote, file);
    },
    refresh: showMotion });
  function showMotion() {
    if (!motionNote) return;
    const off = { disabled: !editor.enabled() };
    motionFormat.set(motion.format, off);
    motionRate.set(String(motion.fps), off);
    motionAt.set(motion.at, off);
    motionNote.textContent = `${MOTION_FORMATS[motion.format].title}.`;
  }

  const SHOT = { group: 'Shots', menu: 'camera', section: 'cuts' };
  const RECORD = { group: 'Shots', menu: 'camera', section: 'record' };
  registry.commands.add(
    { ...SHOT, id: 'cutHere', label: 'Cut to this camera here', keys: ['KeyT'], keywords: 'switch shot angle', run: () => cutHere(film().camera.keys.length || film().shots ? cameraId(film().camera) : 'pov') },
    { ...SHOT, id: 'cutPov', label: 'Cut to first person here', keys: ['Shift+KeyV'], keywords: 'switch shot pov eyes', run: () => cutHere('pov') },
    { ...SHOT, id: 'splitScreen', label: 'Split screen: two cameras side by side', keywords: 'compare both angles picture in picture', run: () => splitHere(shotHere()?.split ? '' : 'columns-2'), checked: () => Boolean(shotHere()?.split) },
    { ...SHOT, id: 'cutPrev', label: 'Previous cut', keys: ['Ctrl+BracketLeft'], when: () => Boolean(film().shots), run: () => jumpCut(-1) },
    { ...SHOT, id: 'cutNext', label: 'Next cut', keys: ['Ctrl+BracketRight'], when: () => Boolean(film().shots), run: () => jumpCut(1) },
    { ...SHOT, id: 'cutRemove', label: 'Remove the cut before the playhead', when: () => Boolean(film().shots), run: removeCut },
    { ...RECORD, id: 'recordFlight', label: 'Record a flight', keys: ['KeyU'], keywords: 'fly capture live path', checked: () => Boolean(recorder), run: toggleFlight },
    { ...RECORD, id: 'eyesPath', label: 'First person as a path', keywords: 'pov copy eyes convert', run: eyesPath },
    { ...RECORD, id: 'cameraExport', label: 'Export the camera…', keywords: 'blender after effects csv json motion', run: () => { void exportMotion(); } },
    { ...RECORD, id: 'cameraImport', label: 'Import a camera…', keywords: 'csv json motion', run: () => file.click() },
    ...Object.entries(SHOT_RECIPES).map(([id, { name, title }]) => ({ id: `shot-${id}`, label: `${name} shot`, group: 'Shots', keywords: `recipe ready-made move ${title}`, run: () => place(id) })),
    { id: 'shot-replay', label: 'Replay the move', group: 'Shots', keywords: 'play again loop shot recipe', run: replayMove },
    { id: 'shot-frozen', label: 'Frozen orbit shot', group: 'Shots', keywords: 'recipe bullet time freeze', run: () => place('frozen') },
  );
  registry.lanes.add(createShotLane({ editor, openPage }));
  return { place, clipMoment, importMotion, exportMotion, get recording() { return Boolean(recorder); } };
}
