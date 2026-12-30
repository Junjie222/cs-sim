// The editor's panels for what a look can do beyond colours and weather: focus that follows somebody, exposure and look copying (Look page),
// styles, highlighted and hidden players, effects on kills, the lens and special effects (Effects page), film lights and the sun over time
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
import { viewmodelNotes } from './hud-page.mjs';
import { formatTime } from './timecode.mjs';

const RAD = Math.PI / 180;
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
const FOCUS_AIDS = [['0', 'Off'], ['1', 'Depth colours'], ['2', 'Focus peaking']];
const LIGHT_PLACE = ['X', 'Y', 'Z', 'Yaw', 'Pitch'];
const lightProps = n => [`light${n}`, ...[...LIGHT_PLACE, 'Reach', 'Cone', 'Color', 'On'].map(part => `light${n}${part}`)];

/**
 * `actors()` lists who is in the take, `kills()` its kills (look-cues.mjs), `camera()` the camera last drawn, `sun()` the map's own sun, `subjectAt(t, camera)` where
 * somebody is at take second `t`. `testShader(code)` compiles a shader and `meter(seconds)` draws a small picture of a film second.
 */
export function createLookTools({ $, editor, shell, actors, subjectAt, camera, sun, testShader, meter, hold, redraw, kills }) {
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
      change('Set focus', { ...lens, focusOn: hit.subject, focusBone: hit.y > 1.42 ? 'head' : hit.y > 1.1 ? 'chest' : 'hips' });
      return notify(`Focus follows ${nameOf(hit.subject)}.${bodyNote(hit.subject)}`);
    }
    // The distance a lens focuses at is measured along the view.
    const { yaw, pitch } = from;
    const metres = -Math.sin(yaw) * Math.cos(pitch) * way[0] + Math.sin(pitch) * way[1] - Math.cos(yaw) * Math.cos(pitch) * way[2];
    change('Set focus', { ...lens, focusOn: 'distance', focus: Math.max(0.3, Math.round(metres * 100) / 100) });
    notify(`Focus at ${metres.toFixed(1)} m.`);
  }
  const pickFocus = () => stageThings.pickPoint({ hint: 'Click a player or position to focus', done: focusAt });
  /** Keys the whole focus at the playhead, so moving on and choosing another subject racks between the two. */
  function keyFocus() {
    const { focusOn, focus, focusShift } = look();
    keyLook('Add focus keyframe', keyValues(editor.lookTracks, now(), { focusOn, focus, ...(focusShift ? { focusShift } : {}) }));
    notify(`Focus keyframe added at ${formatTime(now())}.${bodyNote(focusOn)}`);
  }
  const someone = value => value.startsWith('bot:') || value === 'player';
  const blurs = value => value.dof > 0;
  registry.panels.add({ id: 'focus', page: 'look', title: 'Depth of field', order: 10,
    build(host) {
      const aid = select({ label: 'Focus aid', options: FOCUS_AIDS, title: 'Shows what is in focus. Only in the editor', change: value => { focusAid = Number(value); redraw(); } });
      const whom = control('focusOn', { options: () => [['distance', 'Distance'], ...people(), ['weapon', 'Weapon']] });
      whom.addEventListener('change', () => { const { focusOn } = look(); if (someone(focusOn)) notify(`Focus follows ${nameOf(focusOn)}.${bodyNote(focusOn)}`); });
      host.append(control('dof', { label: 'Blur amount', title: 'Strength of the depth of field' }), whom,
        control('focusBone', { when: value => someone(value.focusOn) }),
        control('focus', { label: 'Focus distance', title: 'Metres from the camera. 0: centre of the frame', when: value => value.focusOn === 'distance' }),
        control('focusShift', { title: 'Moves the focus nearer or farther', when: value => value.focusOn !== 'distance' }),
        buttons([{ text: 'Click to focus', title: 'Click a player or a position in the viewport', run: () => { if (on()) pickFocus(); } },
          { text: 'Add keyframe', title: 'Keyframe at the playhead, for a rack focus', run: () => { if (on()) keyFocus(); } }]),
        control('fstop', { title: 'A lower number blurs more', when: blurs }), control('bokeh', { when: blurs }),
        control('bokehSqueeze', { title: 'Oval bokeh', when: blurs }), control('bokehGlow', { title: 'Brightness of lights that are out of focus', when: blurs }), aid.el);
    }, refresh });

  // ── Copying a look, and exposure (Look page) ──
  let copied = null;
  function copyLook() {
    const { preset: _, ...values } = look();
    copied = values;
    notify('Look copied.');
  }
  function pasteLook() {
    if (!copied) return notify('No look copied yet.');
    change('Paste look', { ...copied, ...sceneSettings(look()) });
    notify('Look pasted.');
  }
  function keyAnimated() {
    const props = Object.keys(editor.lookTracks);
    if (!props.length) return notify('No animated settings yet. Click the diamond beside a setting to add a keyframe.');
    keyLook('Keyframe all animated settings', keyValues(editor.lookTracks, now(), Object.fromEntries(props.map(prop => [prop, look()[prop]]))));
    notify(`${props.length} ${props.length === 1 ? 'keyframe' : 'keyframes'} added at ${formatTime(now())}.`);
  }
  let evenness = 0.7;
  async function evenOut() {
    const { start, end } = marks();
    if (!(end - start > 0.5)) return notify('Set Mark in and Mark out at least 0.5 s apart first.');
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
    if (!keys.length) return notify('Could not measure the brightness here.');
    let tracks = clearKeys(editor.lookTracks, ['exposure'], start, end);
    for (const { t, v } of keys) tracks = keyValues(tracks, t, { exposure: v });
    keyLook('Auto exposure', tracks);
    const values = keys.map(key => key.v);
    notify(`Auto exposure applied: ${Math.round(Math.min(...values) * 100)}% to ${Math.round(Math.max(...values) * 100)}% over ${formatTime(end - start)}.`);
  }
  registry.panels.add({ id: 'lookKeys', page: 'look', title: 'Copy and paste', order: 20,
    build(host) {
      host.append(buttons([{ text: 'Copy look', command: 'lookCopy', title: 'Copies all look settings' }, { text: 'Paste look', command: 'lookPaste', title: 'Pastes them at the playhead' }]),
        buttons([{ text: 'Keyframe all animated settings', command: 'lookKeyAll', title: 'Adds a keyframe at the playhead to every setting that has keyframes' }]));
    } });
  registry.panels.add({ id: 'autoExposure', page: 'look', title: 'Auto exposure', order: 21,
    build(host) {
      host.append(
        slider({ label: 'Auto exposure', min: 0, max: 1, step: 0.05, value: evenness, reset: 0.7, format: value => `${Math.round(value * 100)}%`, title: 'Strength of the exposure adjustment', input: value => { evenness = value; } }).el,
        buttons([{ text: 'Apply auto exposure', command: 'exposureEven', title: 'Adds exposure keyframes between Mark in and Mark out' }]));
    } });

  // ── Fade, styles (Effects page) ──
  function fade(out) {
    keyLook(out ? 'Fade out' : 'Fade in', fadeKeys(editor.lookTracks, now(), 1, out, editor.duration));
    notify(`Fade ${out ? 'out' : 'in'} added at ${formatTime(now())}.`);
  }
  const stylePresets = [['redNoir', 'Red noir'], ['dream', 'Dream'], ['vhs', 'VHS'], ['cel', 'Cel shading'], ['whiteWorld', 'White world'], ['greyWorld', 'Grey world']];
  registry.panels.add({ id: 'styles', page: 'effects', title: 'Style', order: 10,
    build(host) {
      host.append(buttons(stylePresets.map(([id, text]) => ({ text, title: `${text} preset`, run: () => { if (on()) editor.applyPreset(id); } })), { columns: 2 }),
        control('keepColor', { title: 'Everything except one colour turns grey' }), control('keepHue', { when: value => value.keepColor > 0 }), control('keepRange', { when: value => value.keepColor > 0 }),
        control('dream'), control('vhs'),
        control('cel'), control('celSteps', { when: value => value.cel > 0 }),
        control('ink'), control('inkSize', { when: value => value.ink > 0 }), control('inkColor', { when: value => value.ink > 0 }));
    } });
  registry.panels.add({ id: 'fades', page: 'effects', title: 'Fades', order: 20,
    build(host) {
      host.append(control('fade'), control('fadeColor', { when: value => value.fade > 0 || Boolean(editor.lookTracks.fade) }),
        buttons([{ text: 'Add fade in', command: 'fadeIn', title: 'One second, from the playhead' }, { text: 'Add fade out', command: 'fadeOut', title: 'One second, from the playhead' }]));
    } });

  // ── Players and the world (Effects page) ──
  const flat = value => value.worldFlat > 0 || (value.killWave > 0 && value.waveStyle === 'white');
  registry.panels.add({ id: 'cast', page: 'actors', title: 'X-ray and green screen', order: 30,
    build(host) {
      host.append(control('xray', { title: 'Shows the highlighted players through walls' }), control('xrayColor', { when: value => value.xray === 'tint' }), control('cast', { title: 'Players that keep their colours and show through walls' }), control('worldGrey'), control('worldDark'),
        control('worldFlat'), control('worldColor', { when: flat }), control('worldShade', { title: 'Amount of map light and shadow kept', when: flat }),
        control('skyFlat'), control('skyColor', { when: value => value.skyFlat > 0 }),
        buttons([{ text: 'Green screen', title: 'Only the players on a green background', run: greenScreen }, { text: 'Reset', title: 'Turns X-ray, highlight, map and sky colours off', run: plainWorld }]));
    } });
  function greenScreen() {
    if (!on()) return;
    change('Green screen', { worldFlat: 1, worldShade: 0, worldGrey: 0, worldDark: 0, worldColor: '#00b140', skyFlat: 1, skyColor: '#00b140', xray: 'full', cast: 'all',
      // Whatever would change or soften the green.
      ...Object.fromEntries(['vignette', 'grain', 'bloom', 'halation', 'flare', 'streak', 'dust', 'dream', 'vhs', 'keepColor', 'lensRain', 'fade', 'temperature', 'tint', 'saturation', 'contrast', 'dof'].map(name => [name, DEFAULT_LOOK[name]])) });
    notify('Green screen on. Grain, bloom and vignette are off.');
  }
  function plainWorld() {
    if (!on()) return;
    change('Reset map and players', Object.fromEntries(['worldFlat', 'worldShade', 'worldGrey', 'worldDark', 'worldColor', 'skyFlat', 'skyColor', 'xray', 'cast'].map(name => [name, DEFAULT_LOOK[name]])));
  }
  let hideHost, solo;
  const hidden = () => new Set(look().hide.split(',').filter(Boolean));
  const setHidden = (label, tokens) => change(label, { hide: cleanHide([...tokens].join(',')) });
  let hideShown = '';
  function refreshHide() {
    const rows = [...people(), ['weapon', 'Viewmodel'], ['effects', 'Tracers and blood']];
    const away = hidden(), off = !on();
    const { visibility } = viewmodelNotes({ hud: $('video-weapon').checked, hide: look().hide });
    const signature = JSON.stringify([rows, [...away], off, visibility]);
    if (!hideHost || signature === hideShown) return;
    hideShown = signature;
    hideHost.replaceChildren(...rows.flatMap(([token, name]) => {
      const box = check({ label: name, change: shown => { const next = hidden(); if (shown) next.delete(token); else next.add(token); setHidden(`${shown ? 'Show' : 'Hide'} ${token.startsWith('bot:') ? name : name.toLowerCase()}`, next); } });
      box.set(!away.has(token), { disabled: off });
      return token === 'weapon' && visibility ? [box.el, note(visibility)] : [box.el];
    }));
    fillOptions(solo.input, [['', 'Off'], ...people()]);
    const bodies = people().map(([id]) => id), left = bodies.filter(id => !away.has(id));
    solo.set(left.length === 1 && bodies.length > 1 ? left[0] : '', { disabled: off });
  }
  registry.panels.add({ id: 'hide', page: 'actors', title: 'Visibility', order: 40,
    build(host) {
      solo = select({ label: 'Show only', options: [], title: 'Hides all other players', change(value) {
        const next = hidden();
        for (const [id] of people()) if (value && id !== value) next.add(id); else next.delete(id);
        setHidden(value ? `Show only ${nameOf(value)}` : 'Show all players', next);
      } });
      hideHost = el('div', 'look-hide');
      host.append(solo.el, hideHost, note('To remove a player with their sounds, use Hide under Players.'));
      editor.addDiamond('hide', solo.el);
    }, refresh: refreshHide });
  editor.onLook(refreshHide);
  $('video-weapon').addEventListener('change', refreshHide);

  // ── On kills (Effects page) ──
  const waves = value => value.killWave > 0;
  let noKills;
  registry.panels.add({ id: 'kills', page: 'effects', title: 'Kill effects', order: 50,
    build(host) {
      const strike = check({ label: 'Lightning on kills', title: 'Lightning strikes with each kill', change: chosen => change('Lightning on kills', { lightningCue: chosen ? 'kills' : 'free', ...(chosen && !(look().lightning > 0) ? { lightning: 0.8 } : {}) }) });
      editor.onLook(value => strike.set(value.lightningCue === 'kills', { disabled: !on() }));
      noKills = note('This take has no kills.');
      host.append(noKills, control('killCue'), control('killFlash'), control('killFlashColor', { when: value => value.killFlash > 0 }), control('killFlashTime', { when: value => value.killFlash > 0 }),
        control('killWave', { title: 'Spreads over the map from the kill' }), control('waveStyle', { when: waves }), control('waveColor', { when: waves }),
        control('waveSpeed', { when: waves }), control('waveTime', { when: waves }),
        control('killZoom'), control('killShake'), strike.el);
    }, refresh() { noKills.hidden = kills().length > 0; } });

  // ── Lens (Effects page) ──
  const set = (label, values) => ({ text: label, run: () => { if (on()) change(label, values); } });
  registry.panels.add({ id: 'lensFx', page: 'effects', title: 'Lens rain', order: 60,
    build(host) {
      host.append(control('lensRain'), control('lensDrops', { when: value => value.lensRain > 0 }));
    } });
  const quick = (id, title, ...rows) => registry.panels.add({ id, page: 'effects', title, order: 61, build: host => { host.append(buttons(rows)); } });
  quick('flarePresets', 'Flare presets', set('Light flare', { flare: 0.3, streak: 0 }), set('Wide flare', { flare: 0.45, streak: 0.55 }), set('No flare', { flare: 0, streak: 0 }));
  quick('grainPresets', 'Grain presets', set('Fine grain', { grain: 0.14, grainSize: 1, grainColor: 0 }), set('Film grain', { grain: 0.4, grainSize: 1.7, grainColor: 0.35 }), set('No grain', { grain: 0 }));
  quick('dustPresets', 'Dust presets', set('Light dust', { dust: 0.35 }), set('Heavy dust', { dust: 0.9 }), set('No dust', { dust: 0 }));

  // ── Special effect (Look page) ──
  // A film keeps the effect's own text, so one from an older film that is not in the list still plays and can be taken off.
  const effects = Object.entries(SHADER_EXAMPLES);
  const effectOf = code => (code ? effects.find(([, effect]) => effect.code === code)?.[0] ?? 'film' : '');
  const effectControls = [];
  let effectPick, shownParams = '';
  function pickEffect(id) {
    if (!on() || id === 'film' || id === effectOf(look().shader)) return refreshEffect();
    const code = SHADER_EXAMPLES[id]?.code ?? '';
    if (code && testShader(code).length) { notify('This effect does not run on your graphics card.'); return refreshEffect(); }
    change(code ? `${SHADER_EXAMPLES[id].name} effect` : 'Remove effect', { shader: code, ...(code && shaderDefaults(code)) });
  }
  function refreshEffect(value = look()) {
    if (!effectPick) return;
    const id = effectOf(value.shader);
    fillOptions(effectPick.input, [['', 'None'], ...effects.map(([key, { name }]) => [key, name]), ...(id === 'film' ? [['film', 'Custom']] : [])]);
    effectPick.set(id, { disabled: !on() });
    const { params } = parseLookShader(value.shader);
    const signature = JSON.stringify(params);
    if (signature !== shownParams) {
      shownParams = signature;
      effectControls.forEach((row, index) => {
        row.querySelector('span').textContent = params[index]?.label ?? '';
        row.dataset.used = params[index] ? '1' : '';
        row.querySelector('input').setAttribute('aria-label', params[index]?.label ?? '');
      });
    }
    effectControls.forEach((row, index) => {
      const param = params[index];
      row.hidden = !param;
      if (param) row.querySelector('output').textContent = String(Math.round(shaderValue(param, value[`shader${index + 1}`]) * 100) / 100);
    });
  }
  registry.panels.add({ id: 'specialEffect', page: 'effects', title: 'Special effect', order: 70,
    build(host) {
      effectPick = select({ label: 'Special effect', options: [], change: pickEffect });
      for (let index = 1; index <= SHADER_VALUES; index++) effectControls.push(control(`shader${index}`));
      host.append(effectPick.el, control('shaderMix', { text: 'Effect amount', when: value => Boolean(value.shader) }), ...effectControls);
      refreshEffect();
    }, refresh: () => refreshEffect() });
  editor.onLook(refreshEffect);

  // ── Film lights (World page) ──
  let pickedLight = 1, lightList, lightRows;
  const lightNumbers = Array.from({ length: LIGHT_COUNT }, (_, index) => index + 1);
  const used = value => lightNumbers.filter(n => value[`light${n}`] > 0 || editor.lookTracks[`light${n}`]);
  function addLight(place) {
    const n = lightNumbers.find(number => !used(look()).includes(number));
    if (!n) return notify(`Light limit reached (${LIGHT_COUNT}).`);
    pickedLight = n;
    const values = Object.fromEntries(lightProps(n).map(prop => [prop, DEFAULT_LOOK[prop]]));
    change('Add light', { ...values, [`light${n}`]: 1, ...place(n) });
    shell.openPage('lights');
    notify(`Light ${n} added.`);
  }
  const step = value => Math.round(value * 100) / 100;
  const lightInPicture = () => stageThings.pickPoint({ hint: 'Click to place the light', done({ x, y, z, normal }) {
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
    notify(`Light ${n} removed.`);
  }
  function keyLight(n) {
    const values = Object.fromEntries(lightProps(n).filter(prop => !prop.endsWith('On')).map(prop => [prop, look()[prop]]));
    keyLook(`Add light ${n} keyframe`, keyValues(editor.lookTracks, now(), values));
    notify(`Light ${n} keyframe added at ${formatTime(now())}.`);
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
  registry.panels.add({ id: 'lights', page: 'world', title: 'Lights', order: 10,
    build(host) {
      lightList = el('div', 'cam-rows look-lights');
      lightRows = lightNumbers.map(n => {
        const rows = el('div');
        const cone = value => value[`light${n}Cone`] < 180;
        rows.append(control(`light${n}`, { label: 'Brightness' }), control(`light${n}Color`, { label: 'Colour' }), control(`light${n}Reach`, { label: 'Range' }),
          control(`light${n}Cone`, { label: 'Cone angle' }), control(`light${n}Yaw`, { label: 'Yaw', when: cone }), control(`light${n}Pitch`, { label: 'Pitch', when: cone }),
          control(`light${n}On`, { label: 'Attach to', also: holder => lightPlaces[holder](n) }),
          buttons([{ text: 'Add keyframe', title: 'Position, colour and brightness at the playhead', run: () => { if (on()) keyLight(n); } }, { text: 'Remove', danger: true, run: () => removeLight(n) }]));
        return rows;
      });
      host.append(buttons([{ text: 'Add light', command: 'lightAdd', title: 'Click a position in the viewport' }, { text: 'Add at camera', command: 'lightCamera', title: 'Spotlight at the camera position' }]),
        lightList, ...lightRows, control('lightBeams', { title: 'Visible light cones', when: value => used(value).length > 0 }),
        note('Lights do not affect the viewmodel.'));
      refreshLights();
    }, refresh: () => refreshLights() });
  editor.onLook(refreshLights);
  stageThings.add({ id: 'filmLights', shown: () => shell.showing('lights'),
    things(t) {
      const value = trackCount(editor.lookTracks) ? editor.lookAt(t) : look();
      return used(value).filter(n => value[`light${n}On`] === 'world').map(n => ({ key: String(n), label: `Light ${n}`, x: value[`light${n}X`], y: value[`light${n}Y`], z: value[`light${n}Z`], tape: value[`light${n}Color`],
        ...(value[`light${n}Cone`] < 180 ? { yaw: value[`light${n}Yaw`] * RAD, pitch: value[`light${n}Pitch`] * RAD } : {}) }));
    },
    picked: () => shell.showing('lights') ? [String(pickedLight)] : [],
    pick(key) { pickedLight = Number(key); refreshLights(); },
    place(moves, { gesture, label }) {
      const values = {};
      for (const { key, x, y, z, yaw, pitch } of moves) {
        for (const [part, number] of [['X', x], ['Y', y], ['Z', z]]) if (Number.isFinite(number)) values[`light${key}${part}`] = step(number);
        for (const [part, angle] of [['Yaw', yaw], ['Pitch', pitch]]) if (Number.isFinite(angle)) values[`light${key}${part}`] = Math.round(angle / RAD * 10) / 10;
      }
      change(label ?? 'Move light', values, gesture);
    },
    menu: key => [{ label: 'Add keyframe', run: () => keyLight(Number(key)) }, { label: 'Remove light', run: () => removeLight(Number(key)) }],
    open: () => shell.openPage('lights') });

  // ── The sun over time (World page) ──
  const hours = { at: 12, from: 6, to: 20 };
  const noon = () => { const own = sun(); return own?.available ? own.azimuth : 0; };
  function sunNow(value) {
    hours.at = value;
    if (on()) change('Time of day', sunAtHour(value, noon()), 'sun-hour');
  }
  function sweep() {
    const { start, end } = marks();
    if (!sun()?.available) return notify('This map has no sun.');
    if (!(end - start > 0.2)) return notify('Set Mark in and Mark out first.');
    keyLook('Time lapse', sunSweep(editor.lookTracks, { start, end, from: hours.from, to: hours.to, noon: noon() }), { sunPlace: 'placed' });
    notify(`Time lapse added: ${hourText(hours.from)} to ${hourText(hours.to)}.`);
  }
  registry.panels.add({ id: 'sunDay', page: 'world', title: 'Time of day', order: 20,
    build(host) {
      const hour = (label, name, input, title) => slider({ label, title, min: 0, max: 24, step: 0.25, value: hours[name], reset: hours[name], format: hourText, input }).el;
      host.append(hour('Time of day', 'at', sunNow), hour('Time lapse start', 'from', value => { hours.from = value; }), hour('Time lapse end', 'to', value => { hours.to = value; }),
        buttons([{ text: 'Add time lapse', command: 'sunSweep', title: 'Moves the sun from start to end between Mark in and Mark out' }]));
    } });

  // ── The feel of the first person view (with the viewmodel) ──
  registry.panels.add({ id: 'feel', page: 'viewmodel', title: 'First person', order: 60,
    build(host) {
      host.append(control('povShake'), control('povShakePace', { when: value => value.povShake > 0 }), control('aimSmooth', { title: 'Smooths the recorded aim in first person' }), control('viewKick', { title: 'How much recoil moves the first person view' }),
        control('strafeLean', { title: 'Rolls the first person view into strafes' }),
        control('jolt', { title: 'Shakes any camera close to gunfire' }));
    } });

  registry.commands.add(
    { id: 'lookCopy', label: 'Copy look', group: 'Look', menu: 'edit', section: 'look', keywords: 'grade colours settings', run: copyLook },
    { id: 'lookPaste', label: 'Paste look', group: 'Look', menu: 'edit', section: 'look', keywords: 'grade colours settings', when: () => Boolean(copied) && on(), run: pasteLook },
    { id: 'lookKeyAll', label: 'Keyframe all animated settings', group: 'Look', menu: 'edit', section: 'look', keywords: 'keyframe effects', when: on, run: keyAnimated },
    { id: 'focusPick', label: 'Click to focus', group: 'Look', keys: ['Shift+KeyF'], keywords: 'depth of field blur sharp dof', when: on, run: () => { shell.openPage('focus'); pickFocus(); } },
    { id: 'focusKey', label: 'Add focus keyframe', group: 'Look', keywords: 'rack pull depth of field dof', when: on, run: keyFocus },
    { id: 'fadeIn', label: 'Add fade in', group: 'Look', keywords: 'black white', when: on, run: () => fade(false) },
    { id: 'fadeOut', label: 'Add fade out', group: 'Look', keywords: 'black white end', when: on, run: () => fade(true) },
    { id: 'exposureEven', label: 'Apply auto exposure', group: 'Look', keywords: 'even out exposure brightness adapt', when: on, run: () => { void evenOut(); } },
    { id: 'lightAdd', label: 'Add light', group: 'Look', keywords: 'lamp spot film', when: on, run: () => { shell.openPage('lights'); lightInPicture(); } },
    { id: 'lightCamera', label: 'Add light at camera', group: 'Look', keywords: 'lamp spot torch flashlight film', when: on, run: () => { shell.openPage('lights'); lightAtCamera(); } },
    { id: 'sunSweep', label: 'Add sun time lapse', group: 'Look', keywords: 'sweep day night shadows', when: on, run: sweep },
  );
  refresh();
  return { /** What the editor draws over the picture to focus by: 0 nothing, 1 near and far, 2 sharp edges. */ get focusAid() { return focusAid; } };
}
