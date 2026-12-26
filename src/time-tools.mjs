// Everything the replay editor offers about time: slow motion, freezes, rewinds, cuts, the loop, markers and typed times. The commands,
// the Speed lane and the Time page are registered here (editor-registry.mjs); what they do to the film is in film-time.mjs, the ruler's
// flags and loop bar are in time-ruler.mjs.
import { buttons, check, field, note, select, slider } from './editor-ui.mjs';
import { keymap, keyName } from './editor-keys.mjs';
import { freeMarkerName, loopSpan, markerAt, MARK_GAP, placeLoopEnd, putMarker, rangeSpan } from './film-marks.mjs';
import {
  addFreeze, addRewind, applySpeedRecipe, changeHold, dropHold, dropSpeedKeys, easeSpeedKey, keepFilm, putSpeedKey, REWIND_RANGE, slowMotionAround,
  SPEED_RANGE, SPEED_RECIPES, takeLeftOut, toggleReverse, wholeTake,
} from './film-time.mjs';
import { createTimeLane } from './film-time-lane.mjs';
import { createTimeRuler } from './time-ruler.mjs';
import { formatTime, parseTime, speedText } from './timecode.mjs';

const TICK = 1 / 128;
// How close to a speed key the playhead has to be to change that key instead of adding one.
const ON = 1 / 64;
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

/**
 * `clips(what)` answers the stretches of film around the 'kills' or the 'movement', [[from, to], ...]. `rate` is the preview speed's select, `soundMode` and `backMode` the
 * setting for sound in slow motion.
 */
export function createTimeTools({ $, editor, shell, clips, rate, soundMode, backMode }) {
  const { registry, notify } = editor;
  const time = () => editor.film.time;
  const now = () => editor.time;
  const takeNow = () => editor.clock.takeAt(now());
  /** "Shift+B turns it off." for the key that command has now, or nothing when it has none. */
  const hint = (id, what) => { const key = keymap.keys(id).find(Boolean); return key ? ` ${keyName(key)} ${what}.` : ''; };

  const wentToo = ({ dropped }) => dropped ? ` ${dropped} ${dropped === 1 ? 'keyframe or marker' : 'keyframes and markers'} removed.` : '';
  /** Applies a change of time and brings its lane on screen. `said` is told, with what went with a cut; as a function it is asked after the edit. */
  function bend(label, next, said, options) {
    const done = editor.editTime(label, next, options);
    if (!done) return false;
    if (next) shell.showTrack('time');
    if (said) notify(`${typeof said === 'function' ? said() : said}${wentToo(done)}`);
    return done;
  }
  /** The freeze or rewind the playhead is in, or at either end of: a freeze made shorter leaves the playhead at its end. */
  function holdHere() {
    const holds = time()?.holds;
    if (!holds?.length) return undefined;
    const { clock } = editor;
    const { id } = clock.locate(now());
    return holds.find(hold => id ? hold.id === id : [false, true].some(after => Math.abs((clock.filmAt(hold.t, after) ?? Infinity) - now()) < ON));
  }
  function speedKeyHere() {
    const { clock } = editor;
    return time()?.speed?.find(key => Math.abs((clock.filmAt(key.t) ?? Infinity) - now()) <= ON);
  }

  // ── Speed ──
  function recipe(id) {
    const { label } = SPEED_RECIPES[id];
    bend(label, applySpeedRecipe(time(), id, takeNow(), editor.clock.takeSeconds), () => `${label} at ${formatTime(now())}.${hint('timeClear', 'resets it')}`);
  }
  function setSpeed(v) {
    const key = speedKeyHere();
    bend(key ? 'Speed' : 'Add speed keyframe', putSpeedKey(time(), key?.t ?? takeNow(), v), '', { gesture: 'speed' });
  }
  let freezeSeconds = 1;
  const rewind = { back: 1, speed: 2, again: 1 };
  function freezeHere() {
    if (holdHere()) { shell.openPage('holds'); return notify('There is already a freeze here.'); }
    const at = formatTime(now());
    bend('Freeze', addFreeze(time(), takeNow(), freezeSeconds), `Freeze frame at ${at}, ${freezeSeconds.toFixed(2)} s.`);
  }
  function rewindHere() {
    if (holdHere()) { shell.openPage('holds'); return notify('There is already a freeze or rewind here.'); }
    if (takeNow() < REWIND_RANGE.back[0]) return notify('There is nothing to rewind here.');
    const at = formatTime(now());
    bend('Rewind', addRewind(time(), takeNow(), rewind), `Rewind at ${at}, ${rewind.back.toFixed(1)} s.`);
  }
  /** The freeze or rewind under the playhead goes, else the speed keys that make the slow motion around it. */
  function clearHere() {
    const hold = holdHere();
    if (hold) return bend(`Remove ${hold.kind}`, dropHold(time(), hold.id), `Removed the ${hold.kind}.`);
    const around = slowMotionAround(time(), takeNow());
    if (!around.length) return notify('The speed is already normal here.');
    bend('Reset speed', dropSpeedKeys(time(), around), 'Speed reset.');
  }

  // ── Length ──
  const marks = () => rangeSpan(editor.film.range, editor.duration);
  function keep(label, ranges, said) {
    const result = keepFilm(editor.clock, ranges);
    if (!result) return notify('Nothing would be left of the video.');
    const before = editor.duration;
    const done = bend(label, result.time);
    if (!done) return notify('There is nothing to trim.');
    notify(`${said}${wentToo(done)} Length: ${formatTime(editor.duration)}, was ${formatTime(before)}.`);
  }
  const needMarks = () => {
    if (editor.film.range) return true;
    notify('Set Mark in and Mark out first.');
    return false;
  };
  function trimToMarks() {
    const { start, end } = marks();
    if (needMarks()) keep('Trim to in/out', [[start, end]], 'Trimmed.');
  }
  function cutMarks() {
    const { start, end } = marks();
    if (needMarks()) keep('Cut in to out', [[0, start], [end, editor.duration]].filter(([from, to]) => to - from > TICK), 'Cut.');
  }
  function onlyKills() {
    const ranges = clips('kills');
    if (!ranges.length) return notify('There are no kills in this video.');
    keep('Keep only kills', ranges, 'Kept only kills.');
  }
  function onlyMovement() {
    const ranges = clips('movement');
    if (!ranges.length) return notify('There are no bhops, jumpbugs or edgebugs in this video.');
    keep('Keep only movement', ranges, 'Kept only movement.');
  }

  // ── Loop, markers, typed times, preview speed ──
  const loopNow = () => loopSpan(editor.film.loop, editor.film.range, editor.duration);
  function toggleLoop() {
    const { loop } = editor.film;
    editor.editLoop(loop?.on ? 'Loop off' : 'Loop on', { ...loop, on: !loop?.on });
    const ends = loopNow();
    notify(ends ? `Looping ${formatTime(ends.start)} to ${formatTime(ends.end)}.` : 'Loop off.');
  }
  function setLoopEnd(edge, t) {
    editor.editLoop(edge === 'in' ? 'Loop start' : 'Loop end', placeLoopEnd(editor.film.loop, edge, t, editor.film.range, editor.duration));
    const { start, end } = loopNow();
    notify(`Looping ${formatTime(start)} to ${formatTime(end)}.${hint('loopToggle', 'turns it off')}`);
  }
  function addMarker() {
    const { markers } = editor.film;
    if (markerAt(markers, now())) return notify('There is already a marker here.');
    const name = freeMarkerName(markers);
    if (editor.editMarkers('Add marker', putMarker(markers, now(), name))) notify(`${name} at ${formatTime(now())}.`);
  }
  const dropMarker = marker => editor.editMarkers('Remove marker', editor.film.markers.filter(other => other !== marker));
  function jumpMarker(direction) {
    const times = editor.film.markers.map(marker => marker.t);
    const next = direction > 0 ? times.find(t => t > now() + 1e-3) : times.findLast(t => t < now() - 1e-3);
    if (next === undefined) return notify(times.length ? `No ${direction > 0 ? 'next' : 'previous'} marker.` : `No markers.${hint('markerAdd', 'adds one')}`);
    editor.seek(next);
  }
  function stepRate(direction) {
    const values = [...rate.options].map(option => Number(option.value)).sort((a, b) => a - b);
    const next = values[values.indexOf(Number(rate.value)) + direction];
    if (next === undefined) return notify(`This is the ${direction > 0 ? 'fastest' : 'slowest'} playback speed.`);
    rate.value = String(next);
    rate.dispatchEvent(new Event('change', { bubbles: true }));
    notify(`Playback speed ${next}×.`);
  }
  /** The film second a typed time means, inside the film, or null after saying what can be typed. */
  function typed(text) {
    const t = parseTime(text, { now: now(), atTick: tick => editor.clock.filmAt(tick * TICK) });
    if (t === null) { notify('Enter a time like 1:23.5, 12.25, +1.5, -0.25 or t1234 (tick).'); return null; }
    return Math.min(editor.duration, Math.max(0, t));
  }
  /** The timecode turns into a field you type in. */
  function typeTime() {
    const box = $('clock');
    if (!editor.enabled() || box.querySelector('input')) return;
    const input = el('input', 'ed-tc-input', { type: 'text', value: formatTime(now(), 3), spellcheck: false, autocomplete: 'off' });
    input.setAttribute('aria-label', 'Go to time');
    let done = false;
    const close = go => {
      if (done) return;
      done = true;
      const { value } = input;
      input.remove();
      const t = go ? typed(value) : null;
      if (t !== null) editor.seek(t);
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.code !== 'Escape' && event.code !== 'Enter' && event.code !== 'NumpadEnter') return;
      event.preventDefault();
      close(event.code !== 'Escape');
    });
    input.addEventListener('blur', () => close(false));
    box.append(input);
    input.focus();
    input.select();
  }
  $('clock').title = 'Go to time';
  $('clock').addEventListener('click', event => { if (event.target.tagName !== 'INPUT') typeTime(); });

  const SPEED = { group: 'Time', menu: 'time', section: 'speed' };
  const HOLD = { group: 'Time', menu: 'time', section: 'hold' };
  const LENGTH = { group: 'Time', menu: 'time', section: 'length' };
  const LOOP = { group: 'Time', menu: 'time', section: 'loop' };
  const MARKERS = { group: 'Time', menu: 'time', section: 'markers' };
  registry.commands.add(
    { ...SPEED, id: 'timeDip', label: SPEED_RECIPES.dip.label, keys: ['KeyB'], keywords: 'dip slowmo slow-mo ramp', run: () => recipe('dip') },
    { ...SPEED, id: 'timeSnap', label: SPEED_RECIPES.snap.label, keywords: 'recipe ramp', run: () => recipe('snap') },
    { ...SPEED, id: 'timeSlam', label: SPEED_RECIPES.slam.label, keywords: 'recipe ramp stop', run: () => recipe('slam') },
    { ...SPEED, id: 'timeDrift', label: SPEED_RECIPES.drift.label, keywords: 'recipe ramp ease', run: () => recipe('drift') },
    { ...SPEED, id: 'timeVelocity', label: SPEED_RECIPES.velocity.label, keywords: 'recipe fast slow edit', run: () => recipe('velocity') },
    { ...SPEED, id: 'timeEnding', label: SPEED_RECIPES.ending.label, keywords: 'recipe ramp outro', run: () => recipe('ending') },
    { ...HOLD, id: 'timeFreeze', label: 'Freeze frame', keys: ['KeyF'], keywords: 'frozen moment pause stop hold bullet time', run: freezeHere },
    { ...HOLD, id: 'timeRewind', label: 'Rewind', keys: ['Shift+KeyR'], keywords: 'reverse back replay again', run: rewindHere },
    { ...HOLD, id: 'timeReverse', label: 'Reverse video', keywords: 'reverse', checked: () => Boolean(time()?.reverse),
      run: () => bend(time()?.reverse ? 'Reverse off' : 'Reverse on', toggleReverse(time()), time()?.reverse ? 'Reverse off.' : 'Reverse on.') },
    { ...HOLD, id: 'timeClear', label: 'Reset speed', keys: ['Shift+KeyB'], keywords: 'remove clear slow motion freeze', when: () => Boolean(time()), run: clearHere },
    { ...LENGTH, id: 'trimToMarks', label: 'Trim to in/out', keys: ['Shift+KeyT'], keywords: 'crop shorten in out', run: trimToMarks },
    { ...LENGTH, id: 'cutMarks', label: 'Cut in to out', keywords: 'remove delete ripple in out', run: cutMarks },
    { ...LENGTH, id: 'onlyKills', label: 'Keep only kills', keywords: 'frags montage cut', run: onlyKills },
    { ...LENGTH, id: 'onlyMovement', label: 'Keep only movement', keywords: 'bhop bunny hop jumpbug edgebug strafe montage cut', run: onlyMovement },
    { ...LENGTH, id: 'wholeTake', label: 'Restore full take', keywords: 'untrim restore', when: () => Boolean(time()?.parts), run: () => bend('Full take', wholeTake(time()), 'Full take restored.') },
    { ...LOOP, id: 'loopToggle', label: 'Loop playback', keys: ['KeyL'], keywords: 'repeat', checked: () => Boolean(editor.film.loop?.on), run: toggleLoop },
    { ...LOOP, id: 'loopIn', label: 'Set loop start', keys: ['Shift+BracketLeft'], run: () => setLoopEnd('in', now()) },
    { ...LOOP, id: 'loopOut', label: 'Set loop end', keys: ['Shift+BracketRight'], run: () => setLoopEnd('out', now()) },
    { ...MARKERS, id: 'markerAdd', label: 'Add marker', keys: ['Shift+KeyM'], keywords: 'flag note', run: addMarker },
    { ...MARKERS, id: 'markerPrev', label: 'Previous marker', keys: ['Ctrl+ArrowLeft'], run: () => jumpMarker(-1) },
    { ...MARKERS, id: 'markerNext', label: 'Next marker', keys: ['Ctrl+ArrowRight'], run: () => jumpMarker(1) },
    { ...MARKERS, id: 'goToTime', label: 'Go to time…', keys: ['KeyG'], keywords: 'timecode jump tick', run: typeTime },
    { id: 'previewSlower', label: 'Slower playback', group: 'Playback', keys: ['Shift+Comma'], keywords: 'preview speed', run: () => stepRate(-1) },
    { id: 'previewFaster', label: 'Faster playback', group: 'Playback', keys: ['Shift+Period'], keywords: 'preview speed 8x 4x', run: () => stepRate(1) },
  );

  registry.lanes.add(createTimeLane({ editor, openPage: fold => shell.openPage(fold) }));

  // ── The Time page ── (what depends on the playhead is only written again when it changed)
  let speed, ease, removeSpeed;
  let shownSpeed = '';
  const log = Math.log2;
  function showSpeed() {
    const on = editor.enabled();
    const key = speedKeyHere();
    const v = key?.v ?? editor.clock.speedAt(takeNow());
    const count = time()?.speed?.length ?? 0;
    const signature = `${on}|${key?.t}|${key?.ease}|${v.toFixed(3)}|${count}`;
    if (signature === shownSpeed) return;
    shownSpeed = signature;
    speed.set(log(v), { disabled: !on });
    ease.set(key?.ease ?? 'smooth', { disabled: !on || !key });
    removeSpeed.disabled = !on || !key;
  }
  registry.panels.add({ id: 'speed', page: 'time', title: 'Speed', order: 10,
    build(host) {
      speed = slider({ label: 'Speed', min: log(SPEED_RANGE.min), max: log(SPEED_RANGE.max), step: 0.01, value: 0, reset: 0, title: 'Adds a speed keyframe at the playhead. Double click for normal speed.',
        format: value => speedText(2 ** value), typed: { show: value => 2 ** value, read: log }, input: value => setSpeed(Math.abs(value) < 0.03 ? 1 : Math.round(2 ** value * 1000) / 1000) });
      ease = select({ label: 'Easing', options: [['smooth', 'Smooth'], ['linear', 'Linear'], ['hold', 'Hold']], change(value) {
        const key = speedKeyHere();
        if (key) bend('Speed easing', easeSpeedKey(time(), key.t, value));
      } });
      const remove = buttons([{ text: 'Delete keyframe', danger: true, title: 'Delete the speed keyframe at the playhead', run() {
        const key = speedKeyHere();
        if (key) bend('Delete speed keyframe', dropSpeedKeys(time(), [key.t]), 'Deleted the speed keyframe.');
      } }]);
      [removeSpeed] = remove.children;
      host.append(speed.el, ease.el, remove, buttons([{ text: 'Reset speed', command: 'timeClear', title: 'Remove slow motion, freeze or rewind at the playhead' }]));
    },
    // The film may be the same and the slider not, after a drag that was given up.
    refresh: () => { shownSpeed = ''; showSpeed(); }, tick: showSpeed });
  registry.panels.add({ id: 'speedPresets', page: 'time', title: 'Slow motion', order: 15,
    build(host) {
      const presets = Object.entries(SPEED_RECIPES).map(([id, { name, title }]) => ({ text: name, title, run: () => { if (editor.enabled()) recipe(id); } }));
      host.append(buttons(presets.slice(0, 4), { columns: 4 }), buttons(presets.slice(4), { columns: 2 }));
    } });

  let freeze, back, backSpeed, again, holdNote;
  let shownHold = '';
  function showHold() {
    const on = editor.enabled();
    const hold = holdHere();
    const signature = `${on}|${hold ? JSON.stringify(hold) : ''}`;
    if (signature === shownHold) return;
    shownHold = signature;
    freeze.set(hold?.kind === 'freeze' ? hold.seconds : freezeSeconds, { disabled: !on });
    const shown = hold?.kind === 'rewind' ? hold : rewind;
    back.set(shown.back, { disabled: !on });
    backSpeed.set(shown.speed, { disabled: !on });
    again.set(shown.again, { disabled: !on });
    holdNote.textContent = hold ? `Editing the ${hold.kind} at the playhead` : '';
  }
  function holdChange(kind, label, change) {
    const hold = holdHere();
    if (hold?.kind === kind) bend(label, changeHold(time(), hold.id, change), '', { gesture: label });
  }
  registry.panels.add({ id: 'holds', page: 'time', title: 'Freeze and rewind', order: 20,
    build(host) {
      const seconds = value => `${value.toFixed(2)} s`;
      const rewindSlider = (label, name, title, options) => slider({ label, ...options, value: rewind[name], reset: rewind[name],
        input: value => { rewind[name] = value; holdChange('rewind', title, { [name]: value }); } });
      freeze = slider({ label: 'Freeze duration', min: 0.1, max: 10, step: 0.05, value: freezeSeconds, reset: 1, format: seconds,
        input: value => { freezeSeconds = value; holdChange('freeze', 'Freeze duration', { seconds: value }); } });
      back = rewindSlider('Rewind length', 'back', 'Rewind length', { min: 0.2, max: 8, step: 0.1, format: seconds });
      backSpeed = rewindSlider('Rewind speed', 'speed', 'Rewind speed', { min: 0.25, max: 8, step: 0.25, format: speedText });
      again = rewindSlider('Replay speed', 'again', 'Replay speed', { min: 0.1, max: 2, step: 0.05, format: speedText });
      holdNote = note('');
      host.append(buttons([{ text: 'Freeze', command: 'timeFreeze', title: 'Freeze the take; the camera keeps moving' },
        { text: 'Rewind', command: 'timeRewind', title: 'Play back in reverse, then again' }]), freeze.el, back.el, backSpeed.el, again.el,
        buttons([{ text: 'Reverse video', command: 'timeReverse' }]), holdNote);
    },
    refresh: () => { shownHold = ''; showHold(); }, tick: showHold });

  let lengthNote, inField, outField, lengthField;
  registry.panels.add({ id: 'length', page: 'time', title: 'Trim', order: 30,
    build(host) {
      const setMarks = (label, start, end) => {
        if (end - start < TICK - 1e-9) { notify('The end has to come after the start.'); return false; }
        editor.editRange(label, { in: start, out: end });
        return true;
      };
      const mark = (label, read, write) => field({ label, title: '1:23.5, 12.25, +1.5 or t1234', commit(text) {
        const t = read(text);
        return t !== null && write(t);
      } });
      inField = mark('In', typed, t => setMarks('Mark in', t, marks().end));
      outField = mark('Out', typed, t => setMarks('Mark out', marks().start, t));
      lengthField = mark('Duration', text => parseTime(text), t => setMarks('Duration', marks().start, Math.min(editor.duration, marks().start + t)));
      lengthNote = note('');
      host.append(inField.el, outField.el, lengthField.el, buttons([{ text: 'Trim to in/out', command: 'trimToMarks', title: 'Keep only the part between Mark in and Mark out' },
        { text: 'Cut in to out', command: 'cutMarks', title: 'Remove the part between Mark in and Mark out' }, { text: 'Only kills', command: 'onlyKills', title: 'Keep only the parts around kills' },
        { text: 'Only movement', command: 'onlyMovement', title: 'Keep only the parts with bhops, jumpbugs and edgebugs' },
        { text: 'Full take', command: 'wholeTake', title: 'Undo all trims' }], { columns: 2 }), lengthNote);
    },
    refresh() {
      const off = { disabled: !editor.enabled() };
      const { start, end } = marks();
      inField.set(formatTime(start), off);
      outField.set(formatTime(end), off);
      lengthField.set(formatTime(end - start), off);
      const { duration, clock } = editor;
      const left = takeLeftOut(time(), clock.takeSeconds);
      lengthNote.textContent = `Video ${formatTime(duration)}, take ${formatTime(clock.takeSeconds)}`;
    } });

  let loopBox, loopIn, loopOut;
  registry.panels.add({ id: 'loop', page: 'time', title: 'Loop', order: 40,
    build(host) {
      loopBox = check({ label: 'Loop playback', change: on => { if (on !== Boolean(editor.film.loop?.on)) toggleLoop(); }, title: 'Loop between Mark in and Mark out, or its own start and end' });
      const end = (label, edge) => field({ label, commit(text) {
        const t = typed(text);
        if (t === null) return false;
        setLoopEnd(edge, t);
        return true;
      } });
      loopIn = end('Loop start', 'in');
      loopOut = end('Loop end', 'out');
      host.append(loopBox.el, loopIn.el, loopOut.el, buttons([{ text: 'Set start', command: 'loopIn' }, { text: 'Set end', command: 'loopOut' },
        { text: 'Use in/out', title: 'Loop between Mark in and Mark out', run: () => { if (editor.enabled()) editor.editLoop('Loop in/out', { on: true }); } }]));
    },
    refresh() {
      const off = { disabled: !editor.enabled() };
      const { loop, range } = editor.film;
      const { start, end } = loopSpan({ ...loop, on: true }, range, editor.duration);
      loopBox.set(Boolean(loop?.on), off);
      loopIn.set(formatTime(start), off);
      loopOut.set(formatTime(end), off);
    } });

  let markerList;
  registry.panels.add({ id: 'markers', page: 'time', title: 'Markers', order: 50,
    build(host) {
      markerList = el('ol', 'time-markers');
      host.append(buttons([{ text: 'Add marker', command: 'markerAdd' }]), markerList);
    },
    refresh() {
      markerList.replaceChildren(...editor.film.markers.map(marker => {
        const row = el('li');
        const go = el('button', 'time-marker-go', { type: 'button', textContent: formatTime(marker.t), title: 'Go to marker' });
        go.addEventListener('click', () => editor.seek(marker.t));
        const name = el('input', '', { type: 'text', value: marker.name, maxLength: 40, spellcheck: false });
        name.setAttribute('aria-label', 'Marker name');
        name.addEventListener('change', () => editor.editMarkers('Rename marker', editor.film.markers.map(other => other === marker ? { ...other, name: name.value } : other)));
        name.addEventListener('keydown', event => { event.stopPropagation(); if (event.code === 'Enter' || event.code === 'Escape') name.blur(); });
        const remove = el('button', 'time-marker-drop', { type: 'button', textContent: '×', title: 'Remove marker' });
        remove.setAttribute('aria-label', `Remove ${marker.name || 'marker'}`);
        remove.addEventListener('click', () => dropMarker(marker));
        row.append(go, name, remove);
        return row;
      }));
    } });

  let sound, backwards;
  registry.panels.add({ id: 'sound', page: 'time', title: 'Sound', order: 60,
    build(host) {
      sound = select({ label: 'Slow motion sound', options: [...soundMode.options].map(option => [option.value, option.textContent]), title: 'Sound of the take in slow motion',
        change(value) {
          soundMode.value = value;
          soundMode.dispatchEvent(new Event('change', { bubbles: true }));
        } });
      backwards = select({ label: 'Reverse sound', options: [...backMode.options].map(option => [option.value, option.textContent]), title: 'Sound of the take in reverse',
        change(value) {
          backMode.value = value;
          backMode.dispatchEvent(new Event('change', { bubbles: true }));
        } });
      host.append(sound.el, backwards.el);
    },
    refresh() { sound.set(soundMode.value); backwards.set(backMode.value); } });
  soundMode.addEventListener('change', () => sound.set(soundMode.value));
  backMode.addEventListener('change', () => backwards.set(backMode.value));

  createTimeRuler({ $, editor, openPage: () => shell.openPage('markers'), dropMarker, minLoop: MARK_GAP * 4 });
}
