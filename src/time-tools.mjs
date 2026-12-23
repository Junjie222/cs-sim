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
  const openPage = () => shell.openPage('time');
  /** "Shift+B turns it off." for the key that command has now, or nothing when it has none. */
  const hint = (id, what) => { const key = keymap.keys(id).find(Boolean); return key ? ` ${keyName(key)} ${what}.` : ''; };

  const wentToo = ({ dropped }) => dropped ? ` ${dropped} ${dropped === 1 ? 'key or marker' : 'keys and markers'} in the part that left went with it.` : '';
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
    const { name } = SPEED_RECIPES[id];
    bend(`${name} slow motion`, applySpeedRecipe(time(), id, takeNow(), editor.clock.takeSeconds), () => `${name} at ${formatTime(now())}.${hint('timeClear', 'takes it away')}`);
  }
  function setSpeed(v) {
    const key = speedKeyHere();
    bend(key ? 'Speed' : 'Add speed key', putSpeedKey(time(), key?.t ?? takeNow(), v), '', { gesture: 'speed' });
  }
  let freezeSeconds = 1;
  const rewind = { back: 1, speed: 2, again: 1 };
  function freezeHere() {
    if (holdHere()) { openPage(); return notify('The film already stops here. Set for how long on the Time page.'); }
    const at = formatTime(now());
    bend('Freeze', addFreeze(time(), takeNow(), freezeSeconds), `Frozen for ${freezeSeconds.toFixed(2)} s from ${at}. Key the camera at both ends to fly around the moment.`);
  }
  function rewindHere() {
    if (holdHere()) { openPage(); return notify('The film already stops here. Pick another moment to rewind from.'); }
    if (takeNow() < REWIND_RANGE.back[0]) return notify('There is nothing before this to rewind to.');
    const at = formatTime(now());
    bend('Rewind', addRewind(time(), takeNow(), rewind), `Rewinds ${rewind.back.toFixed(1)} s from ${at}, then plays it again.`);
  }
  /** The freeze or rewind under the playhead goes, else the speed keys that make the slow motion around it. */
  function clearHere() {
    const hold = holdHere();
    if (hold) return bend(`Remove ${hold.kind}`, dropHold(time(), hold.id), `Removed the ${hold.kind}.`);
    const around = slowMotionAround(time(), takeNow());
    if (!around.length) return notify('The film runs at normal speed here.');
    bend('Remove slow motion', dropSpeedKeys(time(), around), 'Back to normal speed here.');
  }

  // ── Length ──
  const marks = () => rangeSpan(editor.film.range, editor.duration);
  function keep(label, ranges, said) {
    const result = keepFilm(editor.clock, ranges);
    if (!result) return notify('Nothing would be left of the film.');
    const before = editor.duration;
    const done = bend(label, result.time);
    if (!done) return notify('The film already is just that.');
    notify(`${said}${wentToo(done)} The film is ${formatTime(editor.duration)} long now, was ${formatTime(before)}. Undo puts it back.`);
  }
  const needMarks = what => {
    if (editor.film.range) return true;
    notify(`Mark the part to ${what} first:${hint('markIn', 'at its start')}${hint('markOut', 'at its end')}`);
    return false;
  };
  function trimToMarks() {
    const { start, end } = marks();
    if (needMarks('keep')) keep('Trim to the marks', [[start, end]], 'Trimmed to the marks.');
  }
  function cutMarks() {
    const { start, end } = marks();
    if (needMarks('cut out')) keep('Cut out the marked part', [[0, start], [end, editor.duration]].filter(([from, to]) => to - from > TICK), 'Cut out the marked part.');
  }
  function onlyKills() {
    const ranges = clips('kills');
    if (!ranges.length) return notify(clips('movement').length ? 'No kills in this film. Only the movement keeps its bhops and bugs.' : 'No kills in this film.');
    keep('Keep only the kills', ranges, 'Kept the parts around the kills.');
  }
  function onlyMovement() {
    const ranges = clips('movement');
    if (!ranges.length) return notify('No bhops, jumpbugs or edgebugs in this film.');
    keep('Keep only the movement', ranges, 'Kept the parts with bhops, jumpbugs and edgebugs.');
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
    if (markerAt(markers, now())) return notify('There is a marker here already. Rename it on the Time page.');
    const name = freeMarkerName(markers);
    if (editor.editMarkers('Add marker', putMarker(markers, now(), name))) notify(`${name} at ${formatTime(now())}. Name it on the Time page.`);
  }
  const dropMarker = marker => editor.editMarkers('Remove marker', editor.film.markers.filter(other => other !== marker));
  function jumpMarker(direction) {
    const times = editor.film.markers.map(marker => marker.t);
    const next = direction > 0 ? times.find(t => t > now() + 1e-3) : times.findLast(t => t < now() - 1e-3);
    if (next === undefined) return notify(times.length ? `No ${direction > 0 ? 'later' : 'earlier'} marker.` : `No markers yet.${hint('markerAdd', 'puts one at the playhead')}`);
    editor.seek(next);
  }
  function stepRate(direction) {
    const values = [...rate.options].map(option => Number(option.value)).sort((a, b) => a - b);
    const next = values[values.indexOf(Number(rate.value)) + direction];
    if (next === undefined) return notify(`That is the ${direction > 0 ? 'fastest' : 'slowest'} preview.`);
    rate.value = String(next);
    rate.dispatchEvent(new Event('change', { bubbles: true }));
    notify(`Preview speed ${next}×.`);
  }
  /** The film second a typed time means, inside the film, or null after saying what can be typed. */
  function typed(text) {
    const t = parseTime(text, { now: now(), atTick: tick => editor.clock.filmAt(tick * TICK) });
    if (t === null) { notify('Type a time like 1:23.5, 12.25, +1.5, -0.25 or t1234 (a tick of the take).'); return null; }
    return Math.min(editor.duration, Math.max(0, t));
  }
  /** The timecode turns into a field you type in. */
  function typeTime() {
    const box = $('clock');
    if (!editor.enabled() || box.querySelector('input')) return;
    const input = el('input', 'ed-tc-input', { type: 'text', value: formatTime(now(), 3), spellcheck: false, autocomplete: 'off' });
    input.setAttribute('aria-label', 'Go to a time');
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
  $('clock').title = 'Click to type a time';
  $('clock').addEventListener('click', event => { if (event.target.tagName !== 'INPUT') typeTime(); });

  const SPEED = { group: 'Time', menu: 'time', section: 'speed' };
  const HOLD = { group: 'Time', menu: 'time', section: 'hold' };
  const LENGTH = { group: 'Time', menu: 'time', section: 'length' };
  const LOOP = { group: 'Timeline', menu: 'time', section: 'loop' };
  const MARKERS = { group: 'Timeline', menu: 'time', section: 'markers' };
  registry.commands.add(
    { ...SPEED, id: 'timeDip', label: 'Slow motion here', keys: ['KeyB'], keywords: 'dip slowmo slow-mo ramp', run: () => recipe('dip') },
    { ...SPEED, id: 'timeSnap', label: 'Snap slow motion', keywords: 'recipe ramp', run: () => recipe('snap') },
    { ...SPEED, id: 'timeSlam', label: 'Slam slow motion', keywords: 'recipe ramp stop', run: () => recipe('slam') },
    { ...SPEED, id: 'timeDrift', label: 'Drift slow motion', keywords: 'recipe ramp ease', run: () => recipe('drift') },
    { ...SPEED, id: 'timeVelocity', label: 'Velocity ramp here', keywords: 'recipe fast slow edit', run: () => recipe('velocity') },
    { ...SPEED, id: 'timeEnding', label: 'Slow ending from here', keywords: 'recipe ramp outro', run: () => recipe('ending') },
    { ...HOLD, id: 'timeFreeze', label: 'Freeze here', keys: ['KeyF'], keywords: 'frozen moment pause stop hold bullet time', run: freezeHere },
    { ...HOLD, id: 'timeRewind', label: 'Rewind from here', keys: ['Shift+KeyR'], keywords: 'reverse back replay again', run: rewindHere },
    { ...HOLD, id: 'timeReverse', label: 'Play the film backwards', keywords: 'reverse', checked: () => Boolean(time()?.reverse),
      run: () => bend(time()?.reverse ? 'Play forwards' : 'Play backwards', toggleReverse(time()), time()?.reverse ? 'The film plays forwards again.' : 'The film plays backwards.') },
    { ...HOLD, id: 'timeClear', label: 'Normal speed here', keys: ['Shift+KeyB'], keywords: 'remove clear slow motion freeze', when: () => Boolean(time()), run: clearHere },
    { ...LENGTH, id: 'trimToMarks', label: 'Trim the film to the marks', keys: ['Shift+KeyT'], keywords: 'crop shorten in out', run: trimToMarks },
    { ...LENGTH, id: 'cutMarks', label: 'Cut out the marked part', keywords: 'remove delete ripple in out', run: cutMarks },
    { ...LENGTH, id: 'onlyKills', label: 'Keep only the kills', keywords: 'frags montage cut', run: onlyKills },
    { ...LENGTH, id: 'onlyMovement', label: 'Keep only the movement', keywords: 'bhop bunny hop jumpbug edgebug strafe montage cut', run: onlyMovement },
    { ...LENGTH, id: 'wholeTake', label: 'Bring back the whole take', keywords: 'untrim restore', when: () => Boolean(time()?.parts), run: () => bend('Whole take', wholeTake(time()), 'The whole take is back.') },
    { ...LOOP, id: 'loopToggle', label: 'Loop playback', keys: ['KeyL'], keywords: 'repeat', checked: () => Boolean(editor.film.loop?.on), run: toggleLoop },
    { ...LOOP, id: 'loopIn', label: 'Loop from here', keys: ['Shift+BracketLeft'], run: () => setLoopEnd('in', now()) },
    { ...LOOP, id: 'loopOut', label: 'Loop to here', keys: ['Shift+BracketRight'], run: () => setLoopEnd('out', now()) },
    { ...MARKERS, id: 'markerAdd', label: 'Add marker', keys: ['Shift+KeyM'], keywords: 'flag note', run: addMarker },
    { ...MARKERS, id: 'markerPrev', label: 'Previous marker', keys: ['Ctrl+ArrowLeft'], run: () => jumpMarker(-1) },
    { ...MARKERS, id: 'markerNext', label: 'Next marker', keys: ['Ctrl+ArrowRight'], run: () => jumpMarker(1) },
    { ...MARKERS, id: 'goToTime', label: 'Go to a time…', keys: ['KeyG'], keywords: 'timecode jump tick', run: typeTime },
    { id: 'previewSlower', label: 'Slower preview', group: 'Timeline', keys: ['Shift+Comma'], keywords: 'playback speed', run: () => stepRate(-1) },
    { id: 'previewFaster', label: 'Faster preview', group: 'Timeline', keys: ['Shift+Period'], keywords: 'playback speed 8x 4x', run: () => stepRate(1) },
  );

  registry.lanes.add(createTimeLane({ editor, openPage }));
  registry.pages.add({ id: 'time', label: 'Time', title: 'Time', subtitle: 'Speed, freezes and length', tape: 'var(--tape-time)', before: 'look' });

  // ── The Time page ── (what depends on the playhead is only written again when it changed)
  let speed, ease, speedNote, removeSpeed;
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
    speedNote.textContent = count === 1 ? 'With one key the whole film runs at its speed. Key another moment to ramp between them.'
      : key ? 'The playhead is on a speed key.' : count ? 'Moving the slider adds a key here.' : 'A recipe slows the moment under the playhead.';
  }
  registry.panels.add({ id: 'speed', page: 'time', title: 'Speed at the playhead', order: 10,
    build(host) {
      speed = slider({ label: 'Speed', min: log(SPEED_RANGE.min), max: log(SPEED_RANGE.max), step: 0.01, value: 0, reset: 0, title: 'Keys the speed at the playhead. Double click for normal speed.',
        format: value => speedText(2 ** value), typed: { show: value => 2 ** value, read: log }, input: value => setSpeed(Math.abs(value) < 0.03 ? 1 : Math.round(2 ** value * 1000) / 1000) });
      ease = select({ label: 'To the next key', options: [['smooth', 'Eased'], ['linear', 'Even ramp'], ['hold', 'Jump at the next key']], change(value) {
        const key = speedKeyHere();
        if (key) bend('Speed ease', easeSpeedKey(time(), key.t, value));
      } });
      speedNote = note('');
      const recipes = buttons(Object.entries(SPEED_RECIPES).map(([id, { name, title }]) => ({ text: name, title, run: () => { if (editor.enabled()) recipe(id); } })), { columns: 3 });
      const remove = buttons([{ text: 'Remove key', danger: true, title: 'Remove the speed key at the playhead', run() {
        const key = speedKeyHere();
        if (key) bend('Remove speed key', dropSpeedKeys(time(), [key.t]), 'Removed the speed key.');
      } }]);
      [removeSpeed] = remove.children;
      host.append(speed.el, ease.el, remove, recipes, buttons([{ text: 'Normal speed here', command: 'timeClear', title: 'Takes the slow motion, freeze or rewind at the playhead away' }]), speedNote);
    },
    // The film may be the same and the slider not, after a drag that was given up.
    refresh: () => { shownSpeed = ''; showSpeed(); }, tick: showSpeed });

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
    holdNote.textContent = hold ? `The sliders change the ${hold.kind} at the playhead.` : 'During a freeze the take stands still and the camera keeps moving.';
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
      freeze = slider({ label: 'Freeze for', min: 0.1, max: 10, step: 0.05, value: freezeSeconds, reset: 1, format: seconds,
        input: value => { freezeSeconds = value; holdChange('freeze', 'Freeze length', { seconds: value }); } });
      back = rewindSlider('Rewind by', 'back', 'Rewind length', { min: 0.2, max: 8, step: 0.1, format: seconds });
      backSpeed = rewindSlider('Rewind speed', 'speed', 'Rewind speed', { min: 0.25, max: 8, step: 0.25, format: speedText });
      again = rewindSlider('Then play at', 'again', 'Speed after the rewind', { min: 0.1, max: 2, step: 0.05, format: speedText });
      holdNote = note('');
      host.append(buttons([{ text: 'Freeze', command: 'timeFreeze', title: 'The take stands still, the camera keeps moving' },
        { text: 'Rewind', command: 'timeRewind', title: 'Run back from here and show it again' }]), freeze.el, back.el, backSpeed.el, again.el,
        buttons([{ text: 'Whole film backwards', command: 'timeReverse' }]), holdNote);
    },
    refresh: () => { shownHold = ''; showHold(); }, tick: showHold });

  let lengthNote, inField, outField, lengthField;
  registry.panels.add({ id: 'length', page: 'time', title: 'Length', order: 30,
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
      lengthField = mark('Marked length', text => parseTime(text), t => setMarks('Marked length', marks().start, Math.min(editor.duration, marks().start + t)));
      lengthNote = note('');
      host.append(inField.el, outField.el, lengthField.el, buttons([{ text: 'Trim to marks', command: 'trimToMarks', title: 'Shortens the film to the part between the marks' },
        { text: 'Cut out marks', command: 'cutMarks', title: 'Takes the part between the marks out of the film' }, { text: 'Only the kills', command: 'onlyKills', title: 'Keeps the parts around the kills' },
        { text: 'Only the movement', command: 'onlyMovement', title: 'Keeps the parts with bhops, jumpbugs and edgebugs' },
        { text: 'Whole take', command: 'wholeTake', title: 'Brings back everything that was trimmed or cut' }], { columns: 2 }), lengthNote);
    },
    refresh() {
      const off = { disabled: !editor.enabled() };
      const { start, end } = marks();
      inField.set(formatTime(start), off);
      outField.set(formatTime(end), off);
      lengthField.set(formatTime(end - start), off);
      const { duration, clock } = editor;
      const left = takeLeftOut(time(), clock.takeSeconds);
      lengthNote.textContent = `The film is ${formatTime(duration)} long, from a take of ${formatTime(clock.takeSeconds)}.${left > 0.005 ? ` ${formatTime(left)} of the take is left out.` : ''}`;
    } });

  let loopBox, loopIn, loopOut;
  registry.panels.add({ id: 'loop', page: 'time', title: 'Loop', order: 40,
    build(host) {
      loopBox = check({ label: 'Loop playback', change: on => { if (on !== Boolean(editor.film.loop?.on)) toggleLoop(); }, title: 'Goes round the marks, or its own start and end' });
      const end = (label, edge) => field({ label, commit(text) {
        const t = typed(text);
        if (t === null) return false;
        setLoopEnd(edge, t);
        return true;
      } });
      loopIn = end('Loop start', 'in');
      loopOut = end('Loop end', 'out');
      host.append(loopBox.el, loopIn.el, loopOut.el, buttons([{ text: 'From here', command: 'loopIn' }, { text: 'To here', command: 'loopOut' },
        { text: 'Use the marks', title: 'The loop goes round the in and out marks again', run: () => { if (editor.enabled()) editor.editLoop('Loop the marks', { on: true }); } }]));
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
        const go = el('button', 'time-marker-go', { type: 'button', textContent: formatTime(marker.t), title: 'Go to this marker' });
        go.addEventListener('click', () => editor.seek(marker.t));
        const name = el('input', '', { type: 'text', value: marker.name, maxLength: 40, spellcheck: false });
        name.setAttribute('aria-label', 'Marker name');
        name.addEventListener('change', () => editor.editMarkers('Rename marker', editor.film.markers.map(other => other === marker ? { ...other, name: name.value } : other)));
        name.addEventListener('keydown', event => { event.stopPropagation(); if (event.code === 'Enter' || event.code === 'Escape') name.blur(); });
        const remove = el('button', 'time-marker-drop', { type: 'button', textContent: '×', title: 'Remove this marker' });
        remove.setAttribute('aria-label', `Remove ${marker.name || 'marker'}`);
        remove.addEventListener('click', () => dropMarker(marker));
        row.append(go, name, remove);
        return row;
      }));
    } });

  let sound, backwards;
  registry.panels.add({ id: 'sound', page: 'time', title: 'Sound', order: 60,
    build(host) {
      sound = select({ label: 'In slow motion', options: [...soundMode.options].map(option => [option.value, option.textContent]), title: 'For playback and the video. While it stands still the take is silent.',
        change(value) {
          soundMode.value = value;
          soundMode.dispatchEvent(new Event('change', { bubbles: true }));
        } });
      backwards = select({ label: 'Backwards', options: [...backMode.options].map(option => [option.value, option.textContent]), title: 'What a rewind or a film played backwards sounds like',
        change(value) {
          backMode.value = value;
          backMode.dispatchEvent(new Event('change', { bubbles: true }));
        } });
      host.append(sound.el, backwards.el);
    },
    refresh() { sound.set(soundMode.value); backwards.set(backMode.value); } });
  soundMode.addEventListener('change', () => sound.set(soundMode.value));
  backMode.addEventListener('change', () => backwards.set(backMode.value));

  createTimeRuler({ $, editor, openPage, dropMarker, minLoop: MARK_GAP * 4 });
}
