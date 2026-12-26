// The Actors page: the list of everybody in the scene, who the picked one is, what he does, his route, and the takes to bring in. What the
// controls do is in actor-tools.mjs, which hands itself over as `tools`.
import { blockEnd, blockSeconds, slideBlock, sourceSeconds, speedBlock, trimBlock } from './film-actors.mjs';
import { GAITS, MAX_PERFORMANCE_SECONDS } from './actor-performance.mjs';
import { openContextMenu } from './context-menu.mjs';
import { buttons, check, field, note, select, slider } from './editor-ui.mjs';
import { stageThings } from './stage-gizmo.mjs';
import { formatTime } from './timecode.mjs';

const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
/** Puts options in a dropdown when they are others than before. */
export function fillList(list, rows) {
  const key = JSON.stringify(rows);
  if (list.dataset.rows === key) return;
  list.dataset.rows = key;
  const { value } = list;
  list.replaceChildren(...rows.map(([id, textContent]) => make('option', '', { value: String(id), textContent })));
  list.value = value;
}
/** Seconds somebody typed, or null. */
export function typedSeconds(text) {
  const value = Number(String(text).trim().replace(',', '.').replace(/\s*s$/, ''));
  return String(text).trim() && Number.isFinite(value) ? value : null;
}
export const smallButton = (textContent, title, run) => {
  const button = make('button', 'actor-act', { type: 'button', textContent, title });
  button.addEventListener('click', event => { event.stopPropagation(); run(button); });
  return button;
};

export function createActorPage(tools) {
  const { editor, host, film, now, pick, everybody, actorOf, whoOf, subjectOf, nameOf, recordedName, tapeOf, placeOf, standIn, sampleOf, change, clipHere, clipName, setBlocks, routeHere } = tools;
  const { registry, notify } = editor;
  const off = () => ({ disabled: !editor.enabled() });
  const bodies = {};
  // A section that is about the picked one is not there without him.
  const showSection = (name, on) => { const section = bodies[name]?.closest('section'); if (section && section.hidden === on) section.hidden = !on; };
  const panel = (id, title, order, build, more) => registry.panels.add({ id: `actor-${id}`, page: 'actors', title, order, build(box) { bodies[id] = box; build(box); }, ...more });

  // ── Everybody ──
  let list, shownList = '', lastPicked = null;
  function refreshList() {
    if (!list) return;
    const { picked } = tools, t = now();
    const rows = everybody().map(key => {
      const actor = actorOf(key), own = whoOf(key) !== undefined;
      return { key, name: nameOf(key), tape: tapeOf(key), hidden: Boolean(actor?.hidden), note: actor?.hidden ? 'Hidden' : !placeOf(key, t) ? 'Not in scene' : own ? actor ? 'Changed' : 'Recorded' : actor.blocks ? `${actor.blocks.length} ${actor.blocks.length === 1 ? 'clip' : 'clips'}` : 'Idle' };
    });
    const state = JSON.stringify([picked, editor.enabled(), rows]);
    if (state === shownList) return;
    shownList = state;
    list.replaceChildren(...rows.map(({ key, name, tape, hidden, note: detail }) => {
      const row = make('div', `actor-row${key === picked ? ' is-picked' : ''}${hidden ? ' is-hidden' : ''}`);
      const go = make('button', 'actor-name', { type: 'button', ...off() });
      go.setAttribute('role', 'option');
      go.setAttribute('aria-selected', String(key === picked));
      const mark = make('i', 'ed-tape');
      mark.style.setProperty('--tape', tape);
      go.append(mark, make('span', '', { textContent: name }), make('small', '', { textContent: detail }));
      go.addEventListener('click', () => pick(key === tools.picked ? null : key));
      go.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); pick(key); openContextMenu(event.clientX, event.clientY, tools.personMenu(key)); });
      const eye = smallButton(hidden ? 'Show' : 'Hide', hidden ? 'Show in the scene' : 'Hide in the whole video. To hide with keyframes, use Visibility', () => tools.hide(key));
      eye.disabled = !editor.enabled();
      row.append(go, eye);
      return row;
    }));
    // Picked in the picture he may be further down the list.
    if (picked !== lastPicked) list.querySelector('.is-picked')?.scrollIntoView({ block: 'nearest' });
    lastPicked = picked;
  }
  panel('people', 'Players', 10, box => {
    list = make('div', 'actor-list');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Players in the scene');
    box.append(list, buttons([{ text: 'Add actor', command: 'actorAdd', title: 'Add a player where you click' }, { text: 'Duplicate', command: 'actorDuplicate', title: 'Copy this player' },
      { text: 'Record actor', command: 'actorLayer', title: 'Play in the scene; your run is added as an actor' }, { text: 'Import take', command: 'actorImport', title: 'Add the players of another take on this map' }], { columns: 2 }));
  }, { refresh: refreshList, tick: refreshList });

  // ── Saved takes ──
  let importsOpen = false;
  panel('imports', 'Saved takes', 15, box => { box.append(make('div', 'actor-list')); }, { refresh: () => showSection('imports', importsOpen) });
  function closeImports() { importsOpen = false; showSection('imports', false); }
  async function openImports() {
    const [box] = bodies.imports.children;
    importsOpen = true;
    showSection('imports', true);
    box.replaceChildren(note('Loading takes'));
    let takes;
    try { takes = await host.takes(); } catch (error) { box.replaceChildren(note(error.message)); return; }
    if (!importsOpen) return;
    box.replaceChildren(...(takes.length ? takes.map(({ name, detail, open }) => {
      const row = make('div', 'actor-row'), text = make('span', 'actor-name', { title: name });
      text.append(make('span', '', { textContent: name }), make('small', '', { textContent: detail }));
      const add = (label, title, whos) => smallButton(label, title, async button => {
        if (!editor.enabled()) return;
        button.disabled = true;
        try {
          const take = await open();
          if (take.mapId !== host.replay()?.mapId) return notify('This take is on another map.');
          const made = tools.importPeople(take, whos(take), { name });
          if (made && !made.count) return notify('No more actors can be added. Remove some first.');
          notify(!made ? 'This take has no players.' : `${made.count === 1 ? 'One actor' : `${made.count} actors`} imported from ${name}.${made.cut ? ` Only the first ${MAX_PERFORMANCE_SECONDS / 60} minutes.` : ''}${made?.full ? ' The others did not fit.' : ''}`);
        } catch (error) { notify(error.message); } finally { button.disabled = false; }
      });
      row.append(text, add('Player', 'Add the recorded player', () => ['player']),
        add('All', 'Add the player and the bots', take => ['player', ...Array.from({ length: take.frames.reduce((most, { bots }) => Math.max(most, bots?.length ?? 0), 0) }, (_, bot) => bot)]));
      return row;
    }) : [note('No other takes on this map.')]), buttons([{ text: 'Close', run: closeImports }]));
    // It opens under the list of people, which can fill the panel.
    box.closest('section')?.scrollIntoView({ block: 'nearest' });
  }

  // ── The picked person ──
  let named, team, weapon, finish, agent, aim, crouch, away, ends;
  panel('person', 'Selected player', 20, box => {
    // An empty choice leaves it as it was recorded.
    const set = (label, name, read = value => value) => value => change(tools.picked, label, ({ [name]: _old, ...actor }) => value === '' ? actor : { ...actor, [name]: read(value) });
    named = field({ label: 'Name', commit: text => change(tools.picked, 'Rename', actor => ({ ...actor, name: text })) });
    team = select({ label: 'Team', options: [], change: set('Change team', 'team') });
    agent = select({ label: 'Agent', options: [], change: set('Change agent', 'agent') });
    weapon = select({ label: 'Weapon', options: [], change: value => change(tools.picked, 'Change weapon', ({ weapon: _w, finish: _f, ...actor }) => value === '' ? actor : { ...actor, weapon: Number(value) }) });
    finish = select({ label: 'Skin', options: [], change: set('Change skin', 'finish') });
    aim = select({ label: 'Look at', options: [], title: 'Where the player looks and shoots', change(value) {
      const key = tools.picked;
      if (value !== 'point') return change(key, 'Look at', ({ aim: _old, ...actor }) => value === '' ? actor : { ...actor, aim: { who: value === 'player' ? value : Number(value) } });
      stageThings.pickPoint({ hint: 'Click the position to look at', done: ({ x, y, z }) => change(key, 'Look at', actor => ({ ...actor, aim: { x, y, z } })), ended: refreshPerson });
    } });
    crouch = check({ label: 'Crouch', change: on => change(tools.picked, 'Crouch', ({ crouch: _old, ...actor }) => on ? { ...actor, crouch: true } : actor) });
    away = check({ label: 'Only during clips', title: 'Hide the player before and after their clips', change: on => change(tools.picked, 'Only during clips', ({ away: _old, ...actor }) => on ? { ...actor, away: true } : actor) });
    ends = buttons([{ text: 'Set position', command: 'actorPlace' }, { text: 'Reset', command: 'actorRemove', danger: true }], { columns: 2 });
    box.append(named.el, team.el, agent.el, weapon.el, finish.el, aim.el, crouch.el, away.el, ends);
  }, { refresh: refreshPerson });
  function refreshPerson() {
    if (!team) return;
    const { picked } = tools;
    showSection('person', Boolean(picked));
    if (!picked) return;
    const actor = standIn(picked), own = whoOf(picked) !== undefined, cs = host.teams();
    named.set(nameOf(picked), off());
    team.el.hidden = !cs;
    agent.el.hidden = cs;
    if (cs) fillList(team.input, [...(own ? [['', 'Recorded']] : []), ['t', 'Terrorist'], ['ct', 'Counter-Terrorist']]);
    else fillList(agent.input, [['', own ? 'Recorded' : 'Automatic'], ...host.agents()]);
    team.set(actor.team ?? (own ? '' : 't'), off());
    agent.set(actor.agent ?? '', off());
    fillList(weapon.input, [['', own || actor.blocks ? 'Recorded' : 'Default'], ...host.weapons(actor.weapon)]);
    weapon.set(String(actor.weapon ?? ''), off());
    const slot = actor.weapon ?? sampleOf(picked)?.weapon, finishes = Number.isInteger(slot) ? host.finishes(slot) : null;
    finish.el.hidden = !finishes?.length;
    if (finishes?.length) fillList(finish.input, [['', 'Default'], ['stock', 'Stock'], ...finishes.map(({ id, name }) => [id, name])]);
    finish.set(actor.finish ?? '', off());
    fillList(aim.input, [['', own || actor.blocks ? 'Recorded' : 'Forward'], ['point', 'Position on the map…'], ...everybody().filter(key => key !== picked).map(key => [subjectOf(key) ?? 'player', nameOf(key)])]);
    aim.set(!actor.aim ? '' : actor.aim.who === undefined ? 'point' : String(actor.aim.who), off());
    crouch.el.hidden = own || Boolean(actor.blocks);
    crouch.set(Boolean(actor.crouch), off());
    away.el.hidden = !actor.blocks;
    away.set(Boolean(actor.away), off());
    ends.lastElementChild.firstChild.textContent = own ? 'Reset' : 'Remove';
  }

  // ── Their clips ──
  let source, about, clip, starts, from, lasts, speed, shownClip = '';
  panel('clips', 'Clips', 30, box => {
    about = note('');
    const typed = (label, title, run) => field({ label, title, commit(text) {
      const value = typedSeconds(text), here = clipHere();
      return value === null || !here ? false : setBlocks(tools.picked, 'Change clip', run(value, here));
    } });
    starts = typed('Start time', 'Start in the take, in seconds', (value, { blocks, index }) => slideBlock(blocks, index, value));
    from = typed('Clip in', 'Start in the recording, in seconds', (value, { blocks, index, block }) =>
      blocks.map((row, i) => i === index ? { ...row, in: Math.max(0, Math.min(sourceSeconds(block, tools.context()) - block.len, value)) } : row));
    lasts = typed('Duration', 'Duration in seconds', (value, { blocks, index, block }) => trimBlock(blocks, index, 'end', block.t + value, sourceSeconds(block, tools.context())));
    speed = slider({ label: 'Speed', min: -3, max: 2, step: 0.01, value: 0, reset: 0, format: value => `${(2 ** value).toFixed(2)}×`, input(value) {
      const here = clipHere();
      if (here) setBlocks(tools.picked, 'Clip speed', speedBlock(here.blocks, here.index, 2 ** value), { gesture: 'actor-speed' });
    } });
    clip = make('div', 'actor-clip');
    clip.append(starts.el, from.el, lasts.el, speed.el);
    source = select({ label: 'Add clip', options: [], change(value) {
      source.input.value = '';
      const [kind, id] = value.split(':');
      if (value && tools.picked && !tools.addClip(kind === 'own' ? { own: id === 'player' ? id : Number(id) } : { take: Number(id) })) notify('That clip ends before the playhead.');
    } });
    box.append(about, clip, buttons([{ text: 'Split', command: 'actorSplit' }, { text: 'Freeze 1 s', command: 'actorFreeze', title: 'Freeze the player for 1 s' },
      { text: 'Reverse', command: 'actorReverse' }, { text: 'Remove clip', command: 'actorDropClip', danger: true }], { columns: 2 }), source.el,
    buttons([{ text: 'Draw route', command: 'actorRoute', title: 'Move through the points you click' }]));
  }, { refresh: refreshClips, tick: refreshClips });
  function refreshClips() {
    if (!about) return;
    const { picked } = tools;
    showSection('clips', Boolean(picked));
    if (!picked) { shownClip = ''; return; }
    const actor = standIn(picked), here = clipHere(), { actorTakes } = film();
    const state = JSON.stringify([picked, editor.enabled(), here && { ...here.block, route: null, index: here.index, count: here.blocks.length }, Boolean(actor.blocks), actorTakes?.map(({ id, name }) => [id, name])]);
    if (state === shownClip) return;
    shownClip = state;
    fillList(source.input, [['', 'Select a recording'], ['own:player', 'Player'], ...Array.from({ length: host.botCount() }, (_, bot) => [`own:${bot}`, recordedName(bot)]), ...(actorTakes ?? []).map(({ id, name }) => [`take:${id}`, name])]);
    source.set('', off());
    clip.hidden = clip.nextElementSibling.hidden = !actor.blocks;
    if (!here) { about.textContent = 'No clips.'; return; }
    const { block, blocks, index } = here;
    about.textContent = !actor.blocks ? ''
      : `${blocks.length > 1 ? `Clip ${index + 1} of ${blocks.length}: ` : ''}${clipName(block)}${block.hold ? ', frozen' : block.reverse ? ', reversed' : ''}. ${formatTime(block.t)} to ${formatTime(blockEnd(block))}`;
    starts.set(`${block.t.toFixed(2)} s`, off());
    from.el.hidden = Boolean(block.route || block.hold);
    from.set(`${block.in.toFixed(2)} s`, off());
    lasts.set(`${blockSeconds(block).toFixed(2)} s`, off());
    speed.el.hidden = Boolean(block.hold);
    speed.set(Math.log2(block.speed ?? 1), off());
  }

  // ── Their route ──
  let points, shownRoute = '';
  panel('route', 'Route', 40, box => {
    points = make('div', 'actor-points');
    box.append(points, buttons([{ text: 'Add points', command: 'actorRoute' }]), note('Drag the numbers in the viewport to move the points.'));
  }, { refresh: refreshRoute, tick: refreshRoute });
  function refreshRoute() {
    if (!points) return;
    const here = routeHere();
    showSection('route', Boolean(here));
    const state = here ? JSON.stringify([tools.picked, here.index, here.block.route.points.map(({ gait, wait }) => [gait, wait]), tools.point, editor.enabled()]) : '';
    if (state === shownRoute) return;
    shownRoute = state;
    if (!here) return;
    const { points: rows } = here.block.route;
    points.replaceChildren(...rows.map((row, i) => {
      const line = make('div', `actor-point${i === tools.point ? ' is-picked' : ''}`), last = i === rows.length - 1;
      const gait = make('select', '', { title: 'Movement from this point on', disabled: !editor.enabled() || last });
      gait.setAttribute('aria-label', `Gait from point ${i + 1}`);
      gait.append(...[...(i ? [['', 'Same']] : []), ...Object.entries(GAITS)].map(([value, textContent]) => make('option', '', { value, textContent })));
      gait.value = row.gait ?? (i ? '' : 'run');
      gait.addEventListener('change', () => tools.changePoint(i, { gait: gait.value || undefined }));
      const wait = field({ label: 'Wait', title: 'Wait at this point, in seconds', commit(text) {
        const value = typedSeconds(text);
        if (value === null || value < 0) return false;
        tools.changePoint(i, { wait: value || undefined });
        return true;
      } });
      wait.set(`${row.wait ?? 0} s`, { disabled: !editor.enabled() || last });
      line.append(make('span', '', { textContent: String(i + 1) }), gait, wait.el, smallButton('Remove', 'Remove this point', () => tools.dropPoint(i)));
      return line;
    }));
  }

  return { openImports, closeImports, refresh() { refreshList(); refreshPerson(); refreshClips(); refreshRoute(); } };
}
