// The loading screen (the map's picture and name, what is being done and how far it is) and the words for a map that did
// not load. Progress is what has really finished: the bytes of the pack that have arrived, then the load phases the app
// already measures (`load:*` performance entries, see measureLoad). Nothing moves the bar on a timer.

import { mapBadgeUrl, mapGameName, mapImage, mapPictureUrl } from './map-browser.mjs';

// Each step ends with its last part. A weight is about the seconds that part took on Mirage (tools/smoke/load-time.mjs),
// so the bar moves evenly; it says nothing about how long is left.
export const LOAD_STEPS = Object.freeze([
  { label: 'Reading map files', parts: [['read-pack', 3.4]] },
  { label: 'Building the world', parts: [['scene glb', 5.8], ['scene baked-lighting', 0.6], ['scene sky', 0.4], ['scene world', 0.8], ['prepare-scene', 1]] },
  { label: 'Loading players and weapons', parts: [['native-assets', 1], ['saved-weapons', 0.6]] },
  { label: 'Preparing graphics', parts: [['prewarm', 2.6], ['first-draw', 1.8], ['weapon-graphics', 0.4]] },
]);

/**
 * How far a map load is. `resident` starts after the world is built: the map was still in memory.
 * finish(part) marks a measured phase as done; expect(bytes) and arrived(bytes) count the pack's files.
 */
export function createLoadProgress({ resident = false } = {}) {
  const done = new Set();
  let expected = 0;
  let received = 0;
  let best = 0;
  const total = LOAD_STEPS.reduce((sum, step) => sum + step.parts.reduce((part, [, weight]) => part + weight, 0), 0);
  const closeUpTo = index => { for (const step of LOAD_STEPS.slice(0, index)) for (const [name] of step.parts) done.add(name); };
  if (resident) closeUpTo(2);
  return {
    expect: bytes => { expected += bytes; },
    arrived: bytes => { received += bytes; },
    finish(name) {
      const index = LOAD_STEPS.findIndex(step => step.parts.some(([part]) => part === name));
      if (index < 0) return false;
      done.add(name);
      // The last part of a step ends it: a Valorant map has no baked lighting to wait for.
      if (LOAD_STEPS[index].parts.at(-1)[0] === name) closeUpTo(index + 1);
      return true;
    },
    state() {
      const reading = !done.has('read-pack') && expected > 0;
      let weight = reading ? LOAD_STEPS[0].parts[0][1] * Math.min(1, received / expected) : 0;
      for (const step of LOAD_STEPS) for (const [name, value] of step.parts) if (done.has(name)) weight += value;
      best = Math.max(best, Math.min(1, weight / total));
      const step = LOAD_STEPS.find(entry => entry.parts.some(([name]) => !done.has(name))) ?? LOAD_STEPS.at(-1);
      return { fraction: best, label: step.label,
        detail: reading ? `${Math.floor(received / 1048576)} of ${Math.ceil(expected / 1048576)} MB` : '' };
    },
  };
}

const cleanMessage = error => String(error?.message ?? error ?? '')
  .replace(/^Error invoking remote method '[^']+': /, '').replace(/^(?:[A-Z]\w*)?Error: /, '').trim();

/**
 * What to say when a map plays without its guns, its players or both; empty when nothing is missing. `valorant` is for a map that
 * plays with the prepared Valorant pack.
 */
export function missingPartsText({ guns, players, valorant = false }) {
  const missing = [!guns && 'guns', !players && 'players'].filter(Boolean).join(' or ');
  if (!missing) return '';
  return `This map has no ${missing} in it${players ? '' : ', so there are no bots'}. ` +
    (valorant ? 'The prepared Valorant pack does not hold them.' : 'Set up the maps again to add them.');
}

/** What to say about a take whose map is not on this computer, or null for any other error. A Valorant map is not named: it is not there. */
export function missingTakeMapText(error, maps, what = 'take') {
  const id = /^(?:Replay|Load) map "([^"]+)"/.exec(cleanMessage(error))?.[1];
  if (!id) return null;
  const row = maps.find(map => map.id === id && map.external);
  return row ? `This ${what} was made on ${row.name}, which is not installed.` : `This ${what} was made on a map that is not installed.`;
}

/** What went wrong with `row` and what the player can do: { title, text, actions } of 'retry', 'folder' and 'check'. */
export function mapProblem(error, row) {
  const message = cleanMessage(error);
  if (/^No prepared .+ pack was found/.test(message) || message === 'not installed') {
    return { title: `${row.name} is not installed`, text: `Its map pack is the folder ${row.code} in your maps folder.`, actions: ['folder', 'check'] };
  }
  if (/changed (?:while|during) loading|changed during loading/.test(message)) {
    return { title: `${row.name} changed while it was loading`,
      text: 'Another program is writing to the map pack. Try again when it has finished.', actions: ['retry'] };
  }
  if (/does not match its manifest|^Invalid .+ map pack|scene could not be found|Invalid prepared file size|must fit within/.test(message)) {
    return { title: `The ${row.name} map pack cannot be used`,
      text: `${message} Install the pack again, then try again.`, actions: ['retry', 'folder'] };
  }
  if (/^Failed to fetch|\bE(?:NOENT|ACCES|PERM|IO|BUSY|NODEV)\b/.test(message)) {
    return { title: `${row.name} did not load`,
      text: 'A file of its map pack could not be read. Check that the drive it is on is connected, then try again.', actions: ['retry', 'folder'] };
  }
  if (/out of memory|allocation failed|could not allocate|invalid array (?:buffer )?length/i.test(message)) {
    return { title: `Not enough memory for ${row.name}`, text: 'Close other programs, then try again.', actions: ['retry'] };
  }
  if (/weapon pack| model$/.test(message)) {
    return { title: `The weapons for ${row.name} are missing`,
      text: 'Valorant maps need a prepared Valorant weapon pack.', actions: ['retry'] };
  }
  return { title: `${row.name} did not load`, text: message || 'No reason was given.', actions: ['retry'] };
}

const ACTION_TEXT = { retry: 'Try again', folder: 'Open maps folder', check: 'Check again' };

/** The box under the Play button. `handlers` holds a function per action; an action without one gets no button. */
export function createProblemBox(root, handlers) {
  let shown = '';
  return problem => {
    const key = problem ? JSON.stringify([problem.title, problem.text, problem.actions]) : '';
    if (key === shown) return;
    shown = key;
    root.hidden = !problem;
    if (!problem) { root.replaceChildren(); return; }
    const nodes = [];
    if (problem.title) nodes.push(Object.assign(document.createElement('strong'), { textContent: problem.title }));
    nodes.push(Object.assign(document.createElement('p'), { textContent: problem.text }));
    const buttons = (problem.actions ?? []).filter(action => handlers[action]).map(action =>
      Object.assign(document.createElement('button'), { type: 'button', textContent: ACTION_TEXT[action], onclick: handlers[action] }));
    if (buttons.length) {
      const actions = Object.assign(document.createElement('div'), { className: 'lobby-problem-actions' });
      actions.append(...buttons);
      nodes.push(actions);
    }
    root.replaceChildren(...nodes);
  };
}

/** The full-window loading screen. Its elements exist once in index.html; it costs nothing while hidden. */
export function createLoadingScreen(root) {
  const part = name => root.querySelector(`[data-loading="${name}"]`);
  const [title, game, label, detail, bar] = ['title', 'game', 'label', 'detail', 'bar'].map(part);
  let progress = null;
  let observer = null;
  let row = null;

  function paint() {
    if (!progress) return;
    const state = progress.state();
    if (label.textContent !== state.label) label.textContent = state.label;
    if (detail.textContent !== state.detail) detail.textContent = state.detail;
    bar.firstElementChild.style.transform = `scaleX(${state.fraction.toFixed(4)})`;
    bar.setAttribute('aria-valuenow', String(Math.round(state.fraction * 100)));
  }

  return {
    get active() { return progress !== null; },
    /** Shows `definition` loading. Returns false when a load is already on screen: whoever began it ends it. */
    begin(definition, { mode = '', resident = false } = {}) {
      if (progress) return false;
      progress = createLoadProgress({ resident });
      if (row !== definition) {
        row = definition;
        for (const old of root.querySelectorAll('.loading-picture, .loading-badge')) old.remove();
        root.prepend(mapImage('loading-picture', mapPictureUrl(definition)));
        const badge = mapBadgeUrl(definition);
        if (badge) title.parentElement.before(mapImage('loading-badge', badge));
        title.textContent = definition.name;
      }
      game.textContent = [mapGameName(definition), mode].filter(Boolean).join(' · ');
      observer = new PerformanceObserver(list => {
        let moved = false;
        for (const entry of list.getEntries()) if (entry.name.startsWith('load:') && progress?.finish(entry.name.slice(5))) moved = true;
        if (moved) paint();
      });
      observer.observe({ type: 'measure' });
      paint();
      root.hidden = false;
      return true;
    },
    /** A file of the pack is on its way; call the result when it is here. */
    file(bytes) {
      if (!progress) return () => {};
      const mine = progress;
      mine.expect(bytes);
      return () => { mine.arrived(bytes); if (mine === progress) paint(); };
    },
    end() {
      observer?.disconnect();
      observer = progress = null;
      root.hidden = true;
    },
  };
}
