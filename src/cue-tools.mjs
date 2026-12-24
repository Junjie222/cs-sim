// Cues in the editor (film-cues.mjs): an explosion, smoke, fire, a flash, gunshots or a sound, put into the scene with a click at the
// playhead. They have a lane, handles in the picture and a section on the Actors page.
import { cueLaneKeys, cueName, cueShotTimes, CUE_KINDS, CUE_LIGHT, CUE_SOUNDS, CUE_TAPES, freeCueId, MAX_CUES, MAX_SHOTS, normalizeCues, withCueLights } from './film-cues.mjs';
import { createFilmClock } from './film-time.mjs';
import { fillList, smallButton, typedSeconds } from './actor-page.mjs';
import { buttons, check, field, note, select, slider } from './editor-ui.mjs';
import { openContextMenu } from './context-menu.mjs';
import { stageThings } from './stage-gizmo.mjs';
import { sampleLookTracks } from './look-tracks.mjs';
import { formatTime } from './timecode.mjs';

const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
// How high over the clicked floor a cue goes: a grenade lies on it, a gun is held.
const LIFT = { shot: 1.4, sound: 1, light: 1.5 };
const PLACES = { he: 'where it explodes', smoke: 'where the smoke goes off', fire: 'where it burns', flash: 'where the flash goes off', decoy: 'where the decoy lies', shot: 'where the shots come from', sound: 'where the sound comes from', light: 'where the light is' };

/** `actors` is actor-tools.mjs. */
export function createCueTools({ editor, shell, host, actors }) {
  const { registry, notify } = editor;
  const film = () => editor.film;
  const now = () => editor.clock.takeAt(editor.time);
  let picked = null, lastKind = 'he';
  const cueOf = id => film().cues?.find(cue => cue.id === id);
  const put = (label, cues, options) => editor.edit(label, { cues: normalizeCues(cues) }, options);
  const change = (id, label, patch, options) => put(label, film().cues.map(cue => cue.id === id ? { ...cue, ...patch } : cue), options);
  function pick(id, { go = false } = {}) {
    picked = id;
    const cue = cueOf(id), at = cue && editor.clock.filmAt(cue.t);
    if (go && cue) { if (at === null) notify('The film leaves this moment out.'); else editor.seek(at); }
    refresh();
  }
  function place(kind) {
    if ((film().cues?.length ?? 0) >= MAX_CUES) return notify(`A film has at most ${MAX_CUES} cues.`);
    lastKind = kind;
    shell.openPage('cues');
    stageThings.pickPoint({ hint: `Click ${PLACES[kind]}`, done({ x, y, z, normal }) {
      const id = freeCueId(film()), { position } = host.camera(), flat = normal?.[1] > 0.6;
      const cue = { id, t: now(), kind, x, y: y + (flat ? LIFT[kind] ?? 0.05 : 0), z,
        ...(kind === 'shot' && { weapon: 0, count: 3, yaw: Math.atan2(position.x - x, position.z - z), pitch: 0 }) };
      // Out of a wall it points the way the wall does.
      if (kind === 'shot' && normal && !flat) cue.yaw = Math.atan2(-normal[0], -normal[2]);
      // A lamp in the wall would light nothing.
      if (kind === 'light' && normal && !flat) for (const [i, axis] of ['x', 'y', 'z'].entries()) cue[axis] += normal[i] * 0.5;
      if (!put(`Add ${CUE_KINDS[kind].toLowerCase()}`, [...(film().cues ?? []), cue])) return;
      shell.showTrack('cues');
      pick(id);
      notify(`${CUE_KINDS[kind]} at ${formatTime(editor.time)}.`);
    } });
  }
  function remove(id = picked) {
    if (!cueOf(id)) return;
    put('Remove cue', film().cues.filter(cue => cue.id !== id));
    pick(null);
  }

  // ── The lane ──
  const clockOf = next => next === film() ? editor.clock : createFilmClock(next.time, editor.clock.takeSeconds);
  let keyHost, lane;
  const menuOf = cue => [{ label: 'Go to it', run: () => pick(cue.id, { go: true }) }, { label: 'Change it', run: () => { pick(cue.id); shell.openPage('cues'); } }, null, { label: 'Remove', run: () => remove(cue.id) }];
  const near = t => (film().cues ?? []).find(cue => { const f = editor.clock.filmAt(cue.t); return f !== null && Math.abs(f - t) <= 1e-3; });
  registry.lanes.add({ id: 'cues', label: 'Cues', order: 58, tape: '#ff8a4c', keys: cueLaneKeys(clockOf), shown: next => Boolean(next.cues), count: () => String(film().cues?.length ?? ''),
    build(box) {
      const sweep = make('div', 'time-sweep');
      keyHost = make('div', 'time-keys');
      box.append(sweep, keyHost);
      lane = editor.keyLane('cues', { host: keyHost, sweepArea: sweep, markerClass: 'cue-key' });
    },
    refresh: refreshLane, menu: t => { const cue = near(t); return cue ? menuOf(cue) : []; } });
  function refreshLane() {
    const { cues } = film(), { duration, clock } = editor;
    if (!keyHost || !cues || !(duration > 0)) return;
    const chosen = editor.selection.cues?.times ?? [], drawn = [];
    for (const cue of cues) for (const { f } of clock.occurrences(cue.t)) {
      const node = make('i', `cue-key${chosen.some(t => Math.abs(t - f) <= 1e-3) ? ' is-picked' : ''}${cue.id === picked ? ' is-shown' : ''}`);
      node.style.setProperty('--tape', CUE_TAPES[cue.kind]);
      node.style.left = `${100 * f / duration}%`;
      node.title = `${cueName(cue)} at ${formatTime(f)} (click to select, drag to move, double click to change)`;
      node.addEventListener('dblclick', () => { pick(cue.id); shell.openPage('cues'); });
      lane.bind(node, f);
      drawn.push(node);
    }
    keyHost.replaceChildren(...drawn);
  }

  // ── In the picture: those around the playhead, and the picked one ──
  const shown = () => shell.showing('cues');
  stageThings.add({ id: 'cues', shown, picked: () => picked === null ? [] : [String(picked)], pick: key => pick(Number(key)),
    things() {
      if (!shown() || !film().cues) return [];
      const t = now();
      return film().cues.filter(cue => cue.who === undefined && (cue.id === picked || Math.abs(cue.t - t) < 6)).map(cue => ({ key: String(cue.id), x: cue.x, y: cue.y, z: cue.z, label: cueName(cue), tape: CUE_TAPES[cue.kind],
        ...(cue.kind === 'shot' && { yaw: cue.yaw, pitch: cue.pitch }) }));
    },
    place(moves, { gesture, label }) {
      const to = new Map(moves.map(({ key, ...rest }) => [Number(key), rest]));
      put(label, film().cues.map(cue => to.has(cue.id) ? { ...cue, ...to.get(cue.id) } : cue), { gesture });
    }, menu: key => menuOf(cueOf(Number(key))) });

  // ── The section ──
  let list, details, controls, noLight;
  /** Whether a light flash finds a film light to use at its own moment. */
  function hasLight(cue) {
    const { look, lookTracks } = film(), then = sampleLookTracks(look, lookTracks, editor.clock.filmAt(cue.t) ?? 0);
    return withCueLights(then, [cue], cue.t) !== then;
  }
  function colorRow() {
    const row = make('label', 'look ed-swatch'), input = make('input', '', { type: 'color' });
    input.setAttribute('aria-label', 'Colour of the light');
    input.addEventListener('input', () => change(picked, 'Colour of the light', { color: input.value }, { gesture: 'cue-color' }));
    row.append(make('span', '', { textContent: 'Colour' }), input);
    return { el: row, set(value, { disabled }) { input.value = value; input.disabled = disabled; } };
  }
  registry.panels.add({ id: 'cues', page: 'actors', title: 'Things that go off', order: 60,
    build(box) {
      list = make('div', 'actor-list');
      details = make('div', 'actor-clip');
      const set = (label, name, read = value => value) => value => change(picked, label, { [name]: read(value) });
      controls = {
        when: field({ label: 'At', title: 'Second of the take', commit(text) { const value = typedSeconds(text); return value === null || value < 0 ? false : change(picked, 'Move cue', { t: Math.min(value, editor.clock.takeSeconds) }); } }),
        name: select({ label: 'Sound', options: CUE_SOUNDS, change: set('Change sound', 'name') }),
        who: select({ label: 'Fired by', options: [], title: 'Somebody in the scene fires them from their own gun, where they look', change: value => change(picked, 'Change who fires', { who: value === '' ? undefined : value === 'player' ? value : Number(value) }) }),
        weapon: select({ label: 'Gun', options: [], change: set('Change gun', 'weapon', Number) }),
        count: slider({ label: 'Shots', min: 1, max: MAX_SHOTS, step: 1, value: 1, reset: 1, input: value => change(picked, 'Shots', { count: value }, { gesture: 'cue-count' }) }),
        color: colorRow(),
        ...Object.fromEntries([['power', 'Brightness', value => `${Math.round(value * 100)}%`, 'As bright as a film light of this strength'], ['seconds', 'Length', value => `${value.toFixed(2)} s`, 'How long it takes to go out, in seconds of the take'], ['reach', 'Reach', value => `${Math.round(value)} m`, 'How far its light goes']]
          .map(([name, label, format, title]) => [name, slider({ label, title, min: CUE_LIGHT[name][0], max: CUE_LIGHT[name][1], step: 0.05, value: CUE_LIGHT[name][2], reset: CUE_LIGHT[name][2], format,
            input: value => change(picked, label, { [name]: value }, { gesture: `cue-${name}` }) })])),
        silent: check({ label: 'Without sound', change: on => change(picked, 'Cue sound', { silent: on }) }),
      };
      noLight = note('All four film lights are on then, so this flash has none to use. Turn one off under Scene, Film lights.');
      details.append(...Object.values(controls).map(({ el }) => el), noLight, buttons([{ text: 'Move it here in time', run: () => { if (editor.enabled()) change(picked, 'Move cue', { t: now() }); } }, { text: 'Remove', danger: true, run: () => { if (editor.enabled()) remove(); } }], { columns: 2 }));
      box.append(buttons(Object.keys(CUE_KINDS).filter(kind => kind !== 'decoy').map(kind => ({ text: CUE_KINDS[kind], command: `cue-${kind}`, title: `Click ${PLACES[kind]}, at the moment the playhead is on` })), { columns: 2 }), list, details,
        note('They go off at the playhead, drawn and heard like the ones in the game.'));
    }, refresh: refreshSection });
  function refreshSection() {
    if (!list) return;
    const { cues = [] } = film(), disabled = !editor.enabled(), cue = cueOf(picked);
    list.hidden = !cues.length;
    list.replaceChildren(...cues.map(row => {
      const line = make('div', `actor-row${row.id === picked ? ' is-picked' : ''}`), go = make('button', 'actor-name', { type: 'button', disabled });
      const tape = make('i', 'ed-tape'), at = editor.clock.filmAt(row.t);
      tape.style.setProperty('--tape', CUE_TAPES[row.kind]);
      go.append(tape, make('span', '', { textContent: cueName(row) }), make('small', '', { textContent: at === null ? 'cut' : formatTime(at) }));
      go.addEventListener('click', () => pick(row.id === picked ? null : row.id, { go: true }));
      go.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); openContextMenu(event.clientX, event.clientY, menuOf(row)); });
      const drop = smallButton('Remove', 'Takes it out of the scene', () => remove(row.id));
      drop.disabled = disabled;
      line.append(go, drop);
      return line;
    }));
    details.hidden = !cue;
    if (!cue) return;
    const { when, name, who, weapon, count, silent } = controls, off = { disabled }, shot = cue.kind === 'shot';
    when.set(`${cue.t.toFixed(2)} s`, off);
    for (const control of [who, weapon, count]) control.el.hidden = !shot;
    name.el.hidden = cue.kind !== 'sound';
    silent.el.hidden = cue.kind === 'sound' || cue.kind === 'light';
    for (const name of ['color', ...Object.keys(CUE_LIGHT)]) { controls[name].el.hidden = cue.kind !== 'light'; if (cue.kind === 'light') controls[name].set(cue[name], off); }
    noLight.hidden = cue.kind !== 'light' || hasLight(cue);
    if (cue.kind === 'sound') name.set(cue.name, off);
    silent.set(Boolean(cue.silent), off);
    if (!shot) return;
    fillList(who.input, [['', 'Nobody, from a place'], ...actors.everybody().map(key => [actors.subjectOf(key) ?? 'player', actors.nameOf(key)])]);
    who.set(String(cue.who ?? ''), off);
    fillList(weapon.input, host.weapons(cue.weapon).filter(([, , melee]) => !melee));
    weapon.set(String(cue.weapon), off);
    count.set(cueShotTimes(cue, host.replay()?.mapId).length, off);
  }

  registry.commands.add(...Object.entries(CUE_KINDS).map(([kind, label]) => ({ id: `cue-${kind}`, label: `${label} here`, group: 'Scene', menu: 'scene', section: 'cues', keywords: 'cue effect event grenade', when: () => editor.enabled(), run: () => place(kind) })),
    { id: 'cueAgain', label: 'The last cue again', group: 'Scene', menu: 'scene', section: 'cues', keys: ['Shift+KeyX'], when: () => editor.enabled(), run: () => place(lastKind) });
  function refresh() { refreshLane(); refreshSection(); stageThings.refresh(); }
  editor.onFilm((next, before) => {
    if (!before) picked = null;
    else if (next.cues === before.cues && next.actors === before.actors && next.time === before.time) return;
    if (picked !== null && !cueOf(picked)) picked = null;
    refresh();
  });
  shell.onPage(refresh);
  return { place, pick, get picked() { return picked; } };
}
