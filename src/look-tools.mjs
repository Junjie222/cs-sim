// The editor's panels for what a look can do beyond colours and weather: focus that follows somebody, exposure and look copying (Look page),
// styles, highlighted and hidden players, effects on kills, the lens and look shaders (Effects page), film lights and the sun over time
// (World page) and the feel of the camera (Camera page). Every setting is one of the look's (look-extra.mjs), so it has a key diamond, a
// graph and a place in presets; the ready-made movements are in look-moves.mjs.
import { buttons, check, note, select, slider } from './editor-ui.mjs';
import { createLookControls, fillOptions } from './look-controls.mjs';
import { DEFAULT_LOOK, normalizeLook } from './editor-look.mjs';
import { LIGHT_COUNT, SHADER_VALUES, cleanHide, sceneSettings } from './look-extra.mjs';
import { clearKeys, evenExposure, fadeKeys, hourText, keyValues, pictureLevel, sunAtHour, sunSweep } from './look-moves.mjs';
import { trackCount } from './look-tracks.mjs';
import { parseLookShader, SHADER_EXAMPLES, shaderDefaults, shaderValue } from './look-shader.mjs';
import { rangeSpan } from './film-marks.mjs';
import { stageThings } from './stage-gizmo.mjs';
import { formatTime } from './timecode.mjs';

const RAD = Math.PI / 180;
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
const FOCUS_AIDS = [['0', 'Off'], ['1', 'Near red, far blue'], ['2', 'Sharp edges green']];
const LIGHT_PLACE = ['X', 'Y', 'Z', 'Yaw', 'Pitch'];
const lightProps = n => [`light${n}`, ...[...LIGHT_PLACE, 'Reach', 'Cone', 'Color', 'On'].map(part => `light${n}${part}`)];

/**
 * `actors()` lists who is in the take, `kills()` its kills (look-cues.mjs), `camera()` the camera last drawn, `sun()` the map's own sun, `subjectAt(t, camera)` where
 * somebody is at take second `t`. `testShader(code)` compiles a shader and `meter(seconds)` draws a small picture of a film second.
 */
export function createLookTools({ editor, shell, actors, subjectAt, camera, sun, testShader, meter, hold, redraw, kills }) {
  const { registry, notify } = editor;
  const look = () => editor.film.look;
  const now = () => editor.time;
  const { control, change, refresh } = createLookControls({ editor });
  const on = () => editor.enabled();
  const keyLook = (label, lookTracks, more = {}) => { if (editor.edit(label, { look: normalizeLook({ ...look(), ...more, preset: 'custom' }), lookTracks })) shell.showTrack('effects'); };
  const people = () => actors().map(({ id, name }) => [id === undefined ? 'player' : `bot:${id}`, name]);
  const nameOf = subject => subject === 'player' ? 'the player' : people().find(([id]) => id === subject)?.[1] ?? 'somebody';
  /** Added to a message about focus on somebody who is dead at the playhead. */
  const bodyNote = subject => subject === 'player' || subject.startsWith('bot:') ? editor.bodyNote(subject === 'player' ? undefined : Number(subject.slice(4)), now(), 'the focus') : '';
  const marks = () => rangeSpan(editor.film.range, editor.duration);
  /** Opens a page at one of its panels. */
  const reveal = (page, panel) => { shell.openPage(page); document.querySelector(`.ed-page[data-page="${page}"] [data-panel="${panel}"]`)?.scrollIntoView({ block: 'nearest' }); };
  let focusAid = 0;

  // ── Focus (Look page) ──
  /** Puts the focus on a point of the map, or on whoever stands in the way of it. */
  function focusAt(point) {
    const from = camera();
    if (!from) return;
    const way = [point.x - from.x, point.y - from.y, point.z - from.z], length = Math.hypot(...way) || 1;
    const seconds = editor.clock.takeAt(now());
    let hit = null;
    for (const [subject] of people()) {
      const at = subjectAt(seconds, { subject: subject === 'player' ? undefined : Number(subject.slice(4)), rig: 'watch' });
      if (!at || (subject === 'player' && editor.mode === 'pov')) continue;
      // The body stands from the feet up; the click counts within half a metre of it.
      const along = Math.max(0, (way[0] * (at.x - from.x) + way[2] * (at.z - from.z)) / Math.max(1e-6, way[0] ** 2 + way[2] ** 2));
      if (along > 1.05 || along * length < 0.4) continue;
      const x = from.x + way[0] * along - at.x, z = from.z + way[2] * along - at.z, y = from.y + way[1] * along - at.y;
      if (Math.hypot(x, z) < 0.5 && y > -0.2 && y < 2 && !(hit?.along < along)) hit = { subject, along, y };
    }
    const lens = look().dof > 0 ? {} : { dof: 0.5, fstop: look().fstop || 2 };
    if (hit) {
      change('Focus on somebody', { ...lens, focusOn: hit.subject, focusBone: hit.y > 1.42 ? 'head' : hit.y > 1.1 ? 'chest' : 'hips' });
      return notify(`Focus follows ${nameOf(hit.subject)}.${bodyNote(hit.subject)}`);
    }
    // The distance a lens focuses at is measured along the view.
    const { yaw, pitch } = from;
    const metres = -Math.sin(yaw) * Math.cos(pitch) * way[0] + Math.sin(pitch) * way[1] - Math.cos(yaw) * Math.cos(pitch) * way[2];
    change('Focus here', { ...lens, focusOn: 'distance', focus: Math.max(0.3, Math.round(metres * 100) / 100) });
    notify(`Focus at ${metres.toFixed(1)} m.`);
  }
  const pickFocus = () => stageThings.pickPoint({ hint: 'Click what should be sharp', done: focusAt });
  /** Keys the whole focus at the playhead, so moving on and choosing another subject racks between the two. */
  function keyFocus() {
    const { focusOn, focus, focusShift } = look();
    keyLook('Key focus', keyValues(editor.lookTracks, now(), { focusOn, focus, ...(focusShift ? { focusShift } : {}) }));
    notify(`Focus keyed at ${formatTime(now())}. Move on, choose what comes next and press Key focus again.${bodyNote(focusOn)}`);
  }
  const someone = value => value.startsWith('bot:') || value === 'player';
  const blurs = value => value.dof > 0;
  registry.panels.add({ id: 'focus', page: 'look', title: 'Focus', order: 10,
    build(host) {
      const aid = select({ label: 'Focus aid', options: FOCUS_AIDS, title: 'Shows on the picture what is sharp. Only in the editor, never in a render.', change: value => { focusAid = Number(value); redraw(); } });
      const whom = control('focusOn', { options: () => [['distance', 'A distance'], ...people(), ['weapon', 'The gun']] });
      whom.addEventListener('change', () => { const { focusOn } = look(); if (someone(focusOn)) notify(`Focus follows ${nameOf(focusOn)}.${bodyNote(focusOn)}`); });
      host.append(control('dof', { label: 'Blur', title: 'How strong the depth of field is' }), whom,
        control('focusBone', { when: value => someone(value.focusOn) }),
        control('focus', { label: 'Distance', title: 'Metres from the camera. At 0 the middle of the picture is sharp.', when: value => value.focusOn === 'distance' }),
        control('focusShift', { title: 'Moves the focus nearer or farther than what it is on', when: value => value.focusOn !== 'distance' }),
        buttons([{ text: 'Click to focus', title: 'Click a player or a place in the picture', run: () => { if (on()) pickFocus(); } },
          { text: 'Key focus', title: 'Key what is in focus at the playhead, for a rack to the next key', run: () => { if (on()) keyFocus(); } }]),
        control('fstop', { title: 'Blurs like a real lens: a low number blurs more, and so does a longer lens', when: blurs }), control('bokeh', { text: 'Bokeh', when: blurs }),
        control('bokehSqueeze', { title: 'Tall ovals, as an anamorphic lens makes them', when: blurs }), control('bokehGlow', { text: 'Highlights', title: 'Lights out of focus stay bright', when: blurs }), aid.el);
    }, refresh });

  // ── Copying a look, and exposure (Look page) ──
  let copied = null;
  function copyLook() {
    const { preset: _, ...values } = look();
    copied = values;
    notify('Copied the look at the playhead. Paste it at another moment or in another film.');
  }
  function pasteLook() {
    if (!copied) return notify('Copy a look first.');
    change('Paste look', { ...copied, ...sceneSettings(look()) });
    notify(trackCount(editor.lookTracks) ? 'Pasted the look. Settings with keys were keyed here.' : 'Pasted the look.');
  }
  function keyAnimated() {
    const props = Object.keys(editor.lookTracks);
    if (!props.length) return notify('No setting of the look has keys yet. Click the diamond beside one.');
    keyLook('Key all animated settings', keyValues(editor.lookTracks, now(), Object.fromEntries(props.map(prop => [prop, look()[prop]]))));
    notify(`Keyed ${props.length} ${props.length === 1 ? 'setting' : 'settings'} at ${formatTime(now())}.`);
  }
  let evenness = 0.7;
  async function evenOut() {
    const { start, end } = marks();
    if (!(end - start > 0.5)) return notify('Mark at least half a second of film first.');
    const count = Math.min(56, Math.max(6, Math.ceil((end - start) * 3)));
    const samples = [];
    await hold(async () => {
      for (let index = 0; index <= count; index++) {
        const t = start + (end - start) * index / count, picture = meter(t);
        const { exposure, fade } = editor.lookAt(t);
        if (picture && !(fade > 0.05)) samples.push({ t, level: pictureLevel(picture.data, picture.width, picture.height), exposure });
      }
    });
    redraw();
    const keys = evenExposure(samples, { strength: evenness });
    if (!keys.length) return notify('Could not measure the film here.');
    let tracks = clearKeys(editor.lookTracks, ['exposure'], start, end);
    for (const { t, v } of keys) tracks = keyValues(tracks, t, { exposure: v });
    keyLook('Even out exposure', tracks);
    const values = keys.map(key => key.v);
    notify(`Exposure keyed from ${Math.round(Math.min(...values) * 100)}% to ${Math.round(Math.max(...values) * 100)}% over ${formatTime(end - start)}. Ctrl+Z takes it back.`);
  }
  registry.panels.add({ id: 'lookKeys', page: 'look', title: 'Copy and even out', order: 20,
    build(host) {
      host.append(buttons([{ text: 'Copy look', command: 'lookCopy', title: 'Every setting of the look at the playhead' }, { text: 'Paste look', command: 'lookPaste', title: 'Here, in this film or another' }]),
        buttons([{ text: 'Key all animated', command: 'lookKeyAll', title: 'A key at the playhead on every setting that already has keys' }]),
        slider({ label: 'Even exposure', min: 0, max: 1, step: 0.05, value: evenness, reset: 0.7, format: value => `${Math.round(value * 100)}%`, title: 'How much of the changes in brightness is taken out', input: value => { evenness = value; } }).el,
        buttons([{ text: 'Even out the marked part', command: 'exposureEven', title: 'Measures the film between the marks and keys the exposure' }]));
    } });

  // ── Fade, styles (Effects page) ──
  registry.pages.add({ id: 'effects', label: 'Effects', title: 'Effects', subtitle: 'Styles, players, kills and shaders', tape: 'var(--tape-effects)', before: 'world' });
  function fade(out) {
    keyLook(out ? 'Fade out' : 'Fade in', fadeKeys(editor.lookTracks, now(), 1, out, editor.duration));
    notify(`Fades ${out ? 'out' : 'in'} over a second from ${formatTime(now())}. Move its keys on the Effects track.`);
  }
  const stylePresets = [['redNoir', 'Noir'], ['dream', 'Dream'], ['vhs', 'VHS'], ['cel', 'Cel shade'], ['whiteWorld', 'White world'], ['greyWorld', 'Grey world']];
  registry.panels.add({ id: 'styles', page: 'effects', title: 'Style', order: 10,
    build(host) {
      host.append(buttons(stylePresets.map(([id, text]) => ({ text, title: `Starts from the ${text} look`, run: () => { if (on()) editor.applyPreset(id); } })), { columns: 2 }),
        control('keepColor', { text: 'One colour', title: 'Everything but one colour turns grey' }), control('keepHue', { when: value => value.keepColor > 0 }), control('keepRange', { text: 'Range', title: 'How far from that colour still counts', when: value => value.keepColor > 0 }),
        control('dream', { title: 'Soft light and soft edges' }), control('vhs', { title: 'Smeared colour, shaking lines and noise' }),
        control('cel', { title: 'Light in steps, like a drawn picture' }), control('celSteps', { text: 'Steps', when: value => value.cel > 0 }),
        control('ink', { title: 'Lines round everything in the world' }), control('inkSize', { text: 'Line width', when: value => value.ink > 0 }), control('inkColor', { text: 'Line colour', when: value => value.ink > 0 }));
    } });
  registry.panels.add({ id: 'fades', page: 'effects', title: 'Fade and brightness', order: 20,
    build(host) {
      host.append(control('fade', { title: 'How far the picture is into the fade colour' }), control('fadeColor', { when: value => value.fade > 0 || Boolean(editor.lookTracks.fade) }),
        buttons([{ text: 'Fade in here', command: 'fadeIn' }, { text: 'Fade out here', command: 'fadeOut' }]), control('brightness'));
    } });

  // ── Players and the world (Effects page) ──
  const flat = value => value.worldFlat > 0 || (value.killWave > 0 && value.waveStyle === 'white');
  registry.panels.add({ id: 'cast', page: 'effects', title: 'Players and world', order: 30,
    build(host) {
      host.append(control('cast', { title: 'Who keeps their colours and shows through walls' }), control('worldGrey', { title: 'Takes the colour out of everything around them' }), control('worldDark'),
        control('worldFlat', { text: 'Paint map', title: 'Paints the map in one colour' }), control('worldColor', { text: 'Map colour', when: flat }), control('worldShade', { text: 'Shading', title: 'How much of the map\'s light and shadow stays', when: flat }),
        control('skyFlat', { text: 'Paint sky', title: 'Paints the sky in one colour' }), control('skyColor', { when: value => value.skyFlat > 0 }),
        control('xray', { text: 'X-ray', title: 'Shows the highlighted players through walls' }), control('xrayColor', { text: 'X-ray tint', when: value => value.xray === 'tint' }),
        buttons([{ text: 'Green screen', title: 'The players alone on green, to cut out in a video editor', run: greenScreen }, { text: 'World as it is', title: 'Turns all of this off', run: plainWorld }]));
    } });
  function greenScreen() {
    if (!on()) return;
    change('Green screen', { worldFlat: 1, worldShade: 0, worldGrey: 0, worldDark: 0, worldColor: '#00b140', skyFlat: 1, skyColor: '#00b140', xray: 'full', cast: 'all',
      // Whatever would change or soften the green.
      ...Object.fromEntries(['vignette', 'grain', 'bloom', 'halation', 'flare', 'streak', 'dust', 'dream', 'vhs', 'keepColor', 'lensRain', 'fade', 'temperature', 'tint', 'saturation', 'contrast', 'dof'].map(name => [name, DEFAULT_LOOK[name]])) });
    notify('The players are alone on green, without grain, glow or vignette. Ctrl+Z brings the look back.');
  }
  function plainWorld() {
    if (!on()) return;
    change('World as it is', Object.fromEntries(['worldFlat', 'worldShade', 'worldGrey', 'worldDark', 'worldColor', 'skyFlat', 'skyColor', 'xray', 'cast'].map(name => [name, DEFAULT_LOOK[name]])));
  }
  let hideHost, solo;
  const hidden = () => new Set(look().hide.split(',').filter(Boolean));
  const setHidden = (label, tokens) => change(label, { hide: cleanHide([...tokens].join(',')) });
  let hideShown = '';
  function refreshHide() {
    const rows = [...people(), ['weapon', 'Gun in hand'], ['effects', 'Shots and blood']];
    const away = hidden(), off = !on();
    const signature = JSON.stringify([rows, [...away], off]);
    if (!hideHost || signature === hideShown) return;
    hideShown = signature;
    hideHost.replaceChildren(...rows.map(([token, name]) => {
      const box = check({ label: name, change: shown => { const next = hidden(); if (shown) next.delete(token); else next.add(token); setHidden(`${shown ? 'Show' : 'Hide'} ${token.startsWith('bot:') ? name : name.toLowerCase()}`, next); } });
      box.set(!away.has(token), { disabled: off });
      return box.el;
    }));
    fillOptions(solo.input, [['', 'Everyone'], ...people()]);
    const bodies = people().map(([id]) => id), left = bodies.filter(id => !away.has(id));
    solo.set(left.length === 1 && bodies.length > 1 ? left[0] : '', { disabled: off });
  }
  registry.panels.add({ id: 'hide', page: 'effects', title: 'Show and hide', order: 40,
    build(host) {
      solo = select({ label: 'Show only', options: [], title: 'Hides every other player', change(value) {
        const next = hidden();
        for (const [id] of people()) if (value && id !== value) next.add(id); else next.delete(id);
        setHidden(value ? `Show only ${nameOf(value)}` : 'Show everyone', next);
      } });
      hideHost = el('div', 'look-hide');
      host.append(solo.el, hideHost, note('This can have keys. The Hide buttons on the Actors page take somebody out of the whole film, with their sounds.'), buttons([{ text: 'Open Actors', title: 'Hide somebody for the whole film', run: () => reveal('actors', 'actor-people') }]));
      editor.addDiamond('hide', solo.el);
    }, refresh: refreshHide });
  editor.onLook(refreshHide);

  // ── On kills (Effects page) ──
  const waves = value => value.killWave > 0;
  let noKills;
  registry.panels.add({ id: 'kills', page: 'effects', title: 'On kills', order: 50,
    build(host) {
      const strike = check({ label: 'Lightning on kills', title: 'Strikes with each kill instead of at random', change: chosen => change('Lightning on kills', { lightningCue: chosen ? 'kills' : 'free', ...(chosen && !(look().lightning > 0) ? { lightning: 0.8 } : {}) }) });
      editor.onLook(value => strike.set(value.lightningCue === 'kills', { disabled: !on() }));
      noKills = note('This take has no kills.');
      host.append(noKills, control('killCue'), control('killFlash', { title: 'The picture flashes with the kill' }), control('killFlashColor', { when: value => value.killFlash > 0 }), control('killFlashTime', { when: value => value.killFlash > 0 }),
        control('killWave', { title: 'Something spreads over the map from where the kill was' }), control('waveStyle', { when: waves }), control('waveColor', { title: 'The bright edge of the wave', when: waves }),
        control('waveSpeed', { when: waves }), control('waveTime', { title: 'How long a wave stays before it goes', when: waves }),
        control('killZoom', { title: 'Every camera zooms in with the kill and back out, in half a second' }), control('killShake', { title: 'Every camera shakes with the kill' }), strike.el);
    }, refresh() { noKills.hidden = kills().length > 0; } });

  // ── Lens (Effects page) ──
  const set = (label, values) => ({ text: label, run: () => { if (on()) change(label, values); } });
  registry.panels.add({ id: 'lensFx', page: 'effects', title: 'Lens and air', order: 60,
    build(host) {
      host.append(control('lensRain', { text: 'Rain', title: 'Drops on the lens that run down' }), control('lensDrops', { when: value => value.lensRain > 0 }),
        buttons([set('Light flare', { flare: 0.3, streak: 0 }), set('Wide flare', { flare: 0.45, streak: 0.55 }), set('No flare', { flare: 0, streak: 0 })]),
        buttons([set('Fine grain', { grain: 0.14, grainSize: 1, grainColor: 0 }), set('Film grain', { grain: 0.4, grainSize: 1.7, grainColor: 0.35 }), set('No grain', { grain: 0 })]),
        buttons([set('Some dust', { dust: 0.35 }), set('Thick dust', { dust: 0.9 }), set('No dust', { dust: 0 })]),
        note('Their sliders are on the Look and World pages.'));
    } });

  // ── Shader (Effects page) ──
  let codeBox, codeNote, valueHost, applyTimer = 0, session = 0, typing = false;
  const shaderControls = [];
  const say = errors => {
    codeNote.replaceChildren(...errors.slice(0, 5).map(({ line, text }) => {
      const row = el('button', 'look-shader-error', { type: 'button', textContent: `Line ${line}: ${text}`, title: 'Go to that line' });
      row.addEventListener('click', () => {
        const lines = codeBox.value.split('\n'), start = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
        codeBox.focus();
        codeBox.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
      });
      return row;
    }));
  };
  /** Puts the typed code on the picture once it compiles. Until then the last version that worked stays, with what is wrong under the code. */
  function applyShader(label = 'Edit look shader') {
    clearTimeout(applyTimer);
    applyTimer = 0;
    const code = codeBox.value;
    if (code.trim() === '') {
      say([]);
      if (look().shader) change('Remove look shader', { shader: '' }, `shader-${session}`);
      return true;
    }
    const errors = testShader(code);
    say(errors);
    if (errors.length) return false;
    if (code === look().shader) return true;
    // Settings that are still there keep their value; new ones start at their own.
    const before = parseLookShader(look().shader).params, start = shaderDefaults(code), values = {};
    parseLookShader(code).params.forEach(({ id }, index) => { const was = before.findIndex(param => param.id === id); values[`shader${index + 1}`] = was < 0 ? start[`shader${index + 1}`] : look()[`shader${was + 1}`]; });
    change(label, { shader: code, ...values }, `shader-${session}`);
    return true;
  }
  let shownParams = '';
  function refreshShader(value = look()) {
    if (!codeBox) return;
    codeBox.disabled = !on();
    if (!typing && codeBox.value !== value.shader) { codeBox.value = value.shader; say([]); }
    const { params } = parseLookShader(value.shader);
    const signature = JSON.stringify(params);
    if (signature !== shownParams) {
      shownParams = signature;
      shaderControls.forEach((row, index) => {
        row.querySelector('span').textContent = params[index]?.label ?? '';
        row.dataset.used = params[index] ? '1' : '';
      });
    }
    shaderControls.forEach((row, index) => {
      const param = params[index];
      row.hidden = !param;
      if (param) row.querySelector('output').textContent = String(Math.round(shaderValue(param, value[`shader${index + 1}`]) * 100) / 100);
    });
  }
  function loadShader(code, label) {
    session += 1;
    typing = false;
    codeBox.value = code;
    return applyShader(label);
  }
  registry.panels.add({ id: 'shader', page: 'effects', title: 'Shader', order: 70,
    build(host) {
      const start = select({ label: 'Start from', options: [['', 'Your own code'], ...Object.entries(SHADER_EXAMPLES).map(([id, { name }]) => [id, name])], change(id) { if (id && on()) loadShader(SHADER_EXAMPLES[id].code, `${SHADER_EXAMPLES[id].name} shader`); start.set(''); } });
      codeBox = el('textarea', 'look-shader-code', { rows: 9, spellcheck: false, placeholder: 'vec3 final(vec2 uv) {\n  return scene(uv);\n}' });
      codeBox.setAttribute('aria-label', 'Shader code');
      codeBox.addEventListener('focus', () => { session += 1; typing = true; });
      codeBox.addEventListener('blur', () => { if (applyTimer) applyShader(); typing = false; });
      codeBox.addEventListener('input', () => { clearTimeout(applyTimer); applyTimer = setTimeout(applyShader, 350); });
      codeBox.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); codeBox.blur(); }
        if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); codeBox.setRangeText('  ', codeBox.selectionStart, codeBox.selectionEnd, 'end'); codeBox.dispatchEvent(new Event('input')); }
      });
      codeNote = el('div', 'look-shader-errors');
      valueHost = el('div');
      for (let index = 1; index <= SHADER_VALUES; index++) { const row = control(`shader${index}`); shaderControls.push(row); valueHost.append(row); }
      const file = el('input', '', { type: 'file', accept: '.glsl,.frag,.txt', hidden: true });
      file.addEventListener('change', async () => {
        const picked = file.files?.[0];
        file.value = '';
        if (!picked) return;
        if (picked.size > 64 * 1024) return notify('That file is too long to be a look shader.');
        if (loadShader(await picked.text(), 'Open look shader')) notify(`Opened ${picked.name}.`);
        else notify(`${picked.name} has a mistake in it. It is shown under the code.`);
      });
      host.append(start.el, codeBox, codeNote, control('shaderMix', { text: 'Amount', when: value => Boolean(value.shader) }), valueHost,
        buttons([{ text: 'Open file', title: 'A .glsl file', run: () => { if (on()) file.click(); } }, { text: 'Remove', run: () => { if (on()) { loadShader(''); } } }]), file,
        note('The picture follows as you type. final(uv) changes the finished picture, world(uv) the map and players. scene, depth, worldPos, normal, noise, uTime, uTake and uKill are there to use. A line like // @param size "Size" 4 1 9 makes a slider.'));
      refreshShader();
    }, refresh: () => refreshShader() });
  editor.onLook(refreshShader);

  // ── Film lights (World page) ──
  let pickedLight = 1, lightList, lightRows;
  const lightNumbers = Array.from({ length: LIGHT_COUNT }, (_, index) => index + 1);
  const used = value => lightNumbers.filter(n => value[`light${n}`] > 0 || editor.lookTracks[`light${n}`]);
  function addLight(place) {
    const n = lightNumbers.find(number => !used(look()).includes(number));
    if (!n) return notify(`A film can have ${LIGHT_COUNT} lights.`);
    pickedLight = n;
    const values = Object.fromEntries(lightProps(n).map(prop => [prop, DEFAULT_LOOK[prop]]));
    change('Add light', { ...values, [`light${n}`]: 1, ...place(n) });
    reveal('world', 'lights');
    notify(`Light ${n} is on. Drag it in the picture, or key it to move it.`);
  }
  const step = value => Math.round(value * 100) / 100;
  const lightInPicture = () => stageThings.pickPoint({ hint: 'Click where the light goes', done({ x, y, z, normal }) {
    // Off the wall or the floor it was put on, so it lights that too.
    const [nx, ny, nz] = Array.isArray(normal) ? normal : normal ? [normal.x, normal.y, normal.z] : [0, 1, 0];
    addLight(n => ({ [`light${n}X`]: step(x + nx * 0.8), [`light${n}Y`]: step(y + ny * 0.8 + (ny > 0.5 ? 1 : 0)), [`light${n}Z`]: step(z + nz * 0.8) }));
  } });
  function lightAtCamera() {
    const from = camera();
    if (!from) return;
    addLight(n => ({ [`light${n}X`]: step(from.x), [`light${n}Y`]: step(from.y), [`light${n}Z`]: step(from.z), [`light${n}Cone`]: 60, [`light${n}Reach`]: 16,
      [`light${n}Yaw`]: Math.round(from.yaw / RAD), [`light${n}Pitch`]: Math.round(from.pitch / RAD) }));
  }
  /** What a light moves with changes what its place is measured from; it starts beside the new holder. */
  const lightPlaces = {
    camera: n => ({ [`light${n}X`]: 0.6, [`light${n}Y`]: 0.4, [`light${n}Z`]: 0, [`light${n}Yaw`]: 0, [`light${n}Pitch`]: 0 }),
    player: n => ({ [`light${n}X`]: 1.2, [`light${n}Y`]: 2.4, [`light${n}Z`]: -1.2, [`light${n}Yaw`]: 135, [`light${n}Pitch`]: -40 }),
    world: n => { const at = camera() ?? { x: 0, y: 2, z: 0 }; return { [`light${n}X`]: step(at.x), [`light${n}Y`]: step(at.y), [`light${n}Z`]: step(at.z) }; },
  };
  function removeLight(n) {
    if (!on() || !used(look()).includes(n)) return;
    const tracks = { ...editor.lookTracks };
    for (const prop of lightProps(n)) delete tracks[prop];
    editor.edit('Remove light', { look: normalizeLook({ ...look(), ...Object.fromEntries(lightProps(n).map(prop => [prop, DEFAULT_LOOK[prop]])), preset: 'custom' }), lookTracks: tracks });
    notify(`Removed light ${n}. Ctrl+Z brings it back.`);
  }
  function keyLight(n) {
    const values = Object.fromEntries(lightProps(n).filter(prop => !prop.endsWith('On')).map(prop => [prop, look()[prop]]));
    keyLook(`Key light ${n}`, keyValues(editor.lookTracks, now(), values));
    notify(`Light ${n} keyed at ${formatTime(now())}. Move on, move or change it, and it goes there.`);
  }
  let shownLights = '';
  function refreshLights(value = look()) {
    if (!lightList) return;
    const list = used(value);
    if (list.length && !list.includes(pickedLight)) pickedLight = list[0];
    const signature = JSON.stringify([list, pickedLight, list.map(n => value[`light${n}Color`]), on()]);
    if (signature === shownLights) return;
    shownLights = signature;
    lightList.replaceChildren(...list.map(n => {
      const button = el('button', 'ed-cam-row cam-row', { type: 'button', disabled: !on() });
      const tape = el('i', 'ed-tape');
      tape.style.setProperty('--tape', value[`light${n}Color`]);
      button.append(tape, el('span', 'ed-cam-name', { textContent: `Light ${n}` }));
      button.setAttribute('aria-pressed', String(n === pickedLight));
      button.addEventListener('click', () => { pickedLight = n; refreshLights(); stageThings.refresh(); });
      return button;
    }));
    lightRows.forEach((rows, index) => { rows.hidden = !list.includes(index + 1) || pickedLight !== index + 1; });
  }
  registry.panels.add({ id: 'lights', page: 'world', title: 'Film lights', order: 10,
    build(host) {
      lightList = el('div', 'cam-rows look-lights');
      lightRows = lightNumbers.map(n => {
        const rows = el('div');
        const cone = value => value[`light${n}Cone`] < 180;
        rows.append(control(`light${n}`, { label: 'Brightness' }), control(`light${n}Color`, { label: 'Colour' }), control(`light${n}Reach`, { label: 'Reach', title: 'How far its light goes' }),
          control(`light${n}Cone`, { label: 'Cone', title: 'All round like a bulb, or a beam this wide' }), control(`light${n}Yaw`, { label: 'Turn', when: cone }), control(`light${n}Pitch`, { label: 'Tilt', when: cone }),
          control(`light${n}On`, { label: 'Moves with', also: holder => lightPlaces[holder](n) }),
          buttons([{ text: 'Key this light', title: 'Its place, colour and strength at the playhead', run: () => { if (on()) keyLight(n); } }, { text: 'Remove', danger: true, run: () => removeLight(n) }]));
        return rows;
      });
      host.append(buttons([{ text: 'Add in the picture', command: 'lightAdd', title: 'Click where the light goes' }, { text: 'Add at the camera', command: 'lightCamera', title: 'A spotlight where you are, facing what you see' }]),
        lightList, ...lightRows, control('lightBeams', { text: 'Beams', title: 'The light shows in the air', when: value => used(value).length > 0 }),
        note('Lights shine on the map and the players, not on the gun in your hand. Something outside the picture casts no shadow.'));
      refreshLights();
    }, refresh: () => refreshLights() });
  editor.onLook(refreshLights);
  const pageOpen = id => Boolean(document.querySelector(`.ed-page[data-page="${id}"]:not([hidden])`));
  stageThings.add({ id: 'filmLights', shown: () => pageOpen('world'),
    things(t) {
      const value = trackCount(editor.lookTracks) ? editor.lookAt(t) : look();
      return used(value).filter(n => value[`light${n}On`] === 'world').map(n => ({ key: String(n), label: `Light ${n}`, x: value[`light${n}X`], y: value[`light${n}Y`], z: value[`light${n}Z`], tape: value[`light${n}Color`],
        ...(value[`light${n}Cone`] < 180 ? { yaw: value[`light${n}Yaw`] * RAD, pitch: value[`light${n}Pitch`] * RAD } : {}) }));
    },
    picked: () => pageOpen('world') ? [String(pickedLight)] : [],
    pick(key) { pickedLight = Number(key); refreshLights(); },
    place(moves, { gesture, label }) {
      const values = {};
      for (const { key, x, y, z, yaw, pitch } of moves) {
        for (const [part, number] of [['X', x], ['Y', y], ['Z', z]]) if (Number.isFinite(number)) values[`light${key}${part}`] = step(number);
        for (const [part, angle] of [['Yaw', yaw], ['Pitch', pitch]]) if (Number.isFinite(angle)) values[`light${key}${part}`] = Math.round(angle / RAD * 10) / 10;
      }
      change(label ?? 'Move light', values, gesture);
    },
    menu: key => [{ label: 'Key this light', run: () => keyLight(Number(key)) }, { label: 'Remove light', run: () => removeLight(Number(key)) }],
    open: () => reveal('world', 'lights') });

  // ── The sun over time (World page) ──
  const hours = { at: 12, from: 6, to: 20 };
  const noon = () => { const own = sun(); return own?.available ? own.azimuth : 0; };
  function sunNow(value) {
    hours.at = value;
    if (on()) change('Time of day', sunAtHour(value, noon()), 'sun-hour');
  }
  function sweep() {
    const { start, end } = marks();
    if (!sun()?.available) return notify('This map has no sun to move.');
    if (!(end - start > 0.2)) return notify('Mark a part of the film first.');
    keyLook('Sun over the marks', sunSweep(editor.lookTracks, { start, end, from: hours.from, to: hours.to, noon: noon() }), { sunPlace: 'placed' });
    notify(`The sun goes from ${hourText(hours.from)} to ${hourText(hours.to)} between the marks.`);
  }
  registry.panels.add({ id: 'sunDay', page: 'world', title: 'Sun over time', order: 20,
    build(host) {
      const hour = (label, name, input, title) => slider({ label, title, min: 0, max: 24, step: 0.25, value: hours[name], reset: hours[name], format: hourText, input }).el;
      host.append(hour('Time of day', 'at', sunNow, 'Puts the sun where it stands at this hour'), hour('Sweep from', 'from', value => { hours.from = value; }), hour('Sweep to', 'to', value => { hours.to = value; }),
        buttons([{ text: 'Sweep over the marks', command: 'sunSweep', title: 'Keys the sun from the first hour to the second between the in and out marks' }]));
    } });

  // ── The feel of the camera (Camera page) ──
  registry.panels.add({ id: 'feel', page: 'camera', title: 'Feel', order: 60,
    build(host) {
      host.append(control('aimSmooth', { text: 'Smooth aim', title: 'Takes the small corrections out of the recorded aim, in first person' }), control('viewKick', { text: 'View recoil', title: 'How much of the gun\'s recoil shows on the view, in first person' }),
        control('strafeLean', { text: 'Strafe lean', title: 'The first-person view rolls into strafes' }), control('povShake', { text: 'Hand shake', title: 'The first-person view is held in the hands. The free cam and the camera path have Handheld, further up' }), control('povShakePace', { text: 'Shake pace', when: value => value.povShake > 0 }),
        control('jolt', { text: 'Shot shake', title: 'Any camera jolts when somebody shoots close to it' }));
    } });

  registry.commands.add(
    { id: 'lookCopy', label: 'Copy look', group: 'Look', menu: 'edit', section: 'look', keywords: 'grade colours settings', run: copyLook },
    { id: 'lookPaste', label: 'Paste look', group: 'Look', menu: 'edit', section: 'look', keywords: 'grade colours settings', when: () => Boolean(copied) && on(), run: pasteLook },
    { id: 'lookKeyAll', label: 'Key all animated settings', group: 'Look', menu: 'edit', section: 'look', keywords: 'keyframe effects', when: on, run: keyAnimated },
    { id: 'focusPick', label: 'Click to focus', group: 'Look', keys: ['Shift+KeyF'], keywords: 'depth of field blur sharp dof', when: on, run: () => { reveal('look', 'focus'); pickFocus(); } },
    { id: 'focusKey', label: 'Key focus', group: 'Look', keywords: 'rack pull depth of field dof', when: on, run: keyFocus },
    { id: 'fadeIn', label: 'Fade in here', group: 'Look', keywords: 'black white', when: on, run: () => fade(false) },
    { id: 'fadeOut', label: 'Fade out here', group: 'Look', keywords: 'black white end', when: on, run: () => fade(true) },
    { id: 'exposureEven', label: 'Even out exposure', group: 'Look', keywords: 'auto brightness adapt', when: on, run: () => { void evenOut(); } },
    { id: 'lightAdd', label: 'Add light in the picture', group: 'Look', keywords: 'lamp spot film', when: on, run: () => { reveal('world', 'lights'); lightInPicture(); } },
    { id: 'lightCamera', label: 'Add light at the camera', group: 'Look', keywords: 'lamp spot torch flashlight film', when: on, run: () => { shell.openPage('world'); lightAtCamera(); } },
    { id: 'sunSweep', label: 'Sun sweep over the marks', group: 'Look', keywords: 'time lapse day night shadows', when: on, run: sweep },
  );
  refresh();
  return { /** What the editor draws over the picture to focus by: 0 nothing, 1 near and far, 2 sharp edges. */ get focusAid() { return focusAid; } };
}
