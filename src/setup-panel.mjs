// The lobby's panel that makes maps from Counter-Strike 2, the installed one or its files from Steam: where the game was found, what it takes,
// how far it is and what went wrong. Nothing is downloaded before the player presses a button that says so. The work itself is a job of the main process (setup-ipc.cjs), so this only asks and shows: a reloaded page finds
// the job as it is. The pure half (the texts and setupView) decides what is said; the DOM half draws it in the lobby's map column, and
// as one line above the maps while the job runs and the panel is closed.

const MB = 1024 ** 2;
const GB = 1024 ** 3;
export const SPEAK_EVERY_MS = 5000;

export const isRunning = state => ['tools', 'fetching', 'building'].includes(state?.phase);
const isStopped = state => state?.phase === 'cancelled' || state?.phase === 'failed';

export function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes >= 10 * GB) return `${Math.round(bytes / GB)} GB`;
  // Below 1 GB in words as Windows does: 0.98 GB would read as less than it is.
  return bytes >= 1000 * MB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`;
}
/** "About 25 minutes": rounded up, in fives from 20 minutes on. */
export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  let minutes = Math.ceil(seconds / 60);
  if (minutes >= 20) minutes = Math.ceil(minutes / 5) * 5;
  if (minutes < 60) return minutes === 1 ? 'About 1 minute' : `About ${minutes} minutes`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `About ${hours} ${hours === 1 ? 'hour' : 'hours'}${rest ? ` ${rest} minutes` : ''}`;
}
export const timeLeftText = seconds => !Number.isFinite(seconds) || seconds < 0 ? ''
  : seconds < 60 ? 'Less than a minute left' : `${durationText(seconds)} left`;

const listText = names => names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const cleanMessage = error => String(error?.message ?? error ?? '')
  .replace(/^Error invoking remote method '[^']+': /, '').replace(/^(?:[A-Z]\w*)?Error: /, '').trim();
/** "31%, about 16 minutes left" */
const progressText = (percent, left) => left ? `${percent}, ${left[0].toLowerCase()}${left.slice(1)}` : percent;
const fraction = state => Math.min(1, Math.max(0, Number(state?.progress) || 0));
const stepText = state => state.label || ({ tools: 'Downloading the tools', fetching: 'Downloading from Steam' }[state.phase] ?? 'Getting ready');
/** "Downloading from Steam, 620 MB of 1.3 GB". The total is not known at first. */
const stepDetail = state => state.bytes ? `${stepText(state)}, ${sizeText(state.bytes.done)} ${state.bytes.total ? `of ${sizeText(state.bytes.total)}` : 'so far'}` : stepText(state);
/** The first map that is still missing. */
const nextMap = (info, state) => info?.maps.find(row => !row.installed && state?.maps?.[row.code] !== 'done');
const nameOf = (info, code) => info?.maps.find(row => row.code === code)?.name ?? code;
const readyNames = (info, state) => Object.keys(state?.maps ?? {}).filter(code => state.maps[code] === 'done').map(code => nameOf(info, code));
// Maps that were waited for and are there now. One that was there from the start is no news.
const newlyReady = (before, after) => Object.keys(after?.maps ?? {}).filter(code => after.maps[code] === 'done' && (before?.maps?.[code] ?? 'done') !== 'done');
const MAP_WORDS = { waiting: 'Waiting', building: 'In progress', done: 'Ready to play' };

/**
 * What the open panel says.
 *   mode      'looking' (for the game), 'offer' (it was found), 'steam' (it was not: its files can be downloaded), 'job' (running, stopped or done)
 *   info      what window.studio.setup.info() answered for the chosen maps
 *   found     the finder's last answer: { ok, folder } or { ok: false, reason, message }
 *   chosen    Set of the ticked map codes
 *   state     the job's state
 *   waiting   'start' or 'cancel' while the main process has not answered yet
 *   canClose  the maps behind the panel are worth going back to
 * Returns { key, title, text, facts: [{ label, value, action, warn }], maps: [{ code, name, note, check, on }], bar, after, actions }.
 * `key` changes when the panel has other parts, not only other words.
 */
export function setupView({ mode, info, found, chosen = new Set(), state, waiting = '', canClose = false }) {
  if (mode === 'looking') return { key: 'looking', title: 'Looking for Counter-Strike 2', text: 'This takes a moment.', actions: [{ id: 'close', label: 'Cancel' }] };
  const adding = info?.maps.some(row => row.installed), only = chosen.size === 1 && nameOf(info, [...chosen][0]);
  const offerTitle = only ? `${adding ? 'Add' : 'Set up'} ${only}` : 'Set up maps';
  const room = Number.isFinite(info?.diskFree) ? `, ${sizeText(info.diskFree)} free` : '';
  const later = 'If you close cs-sim, the work stops, and you can go on later.';
  const noRoom = 'There may not be enough room on this drive. Free up some space first.';
  if (mode === 'steam') {
    const { bytes = 0, have = 0, raw = false, shared = true, freeBytes, keptBytes } = info.steam ?? {}, row = info.maps.find(({ code }) => chosen.has(code));
    const short = Number.isFinite(info.diskFree) && freeBytes > info.diskFree;
    const why = ['no-steam', 'no-cs2'].includes(found?.reason) || !found?.message ? 'CS2 was not found on this computer.' : found.message;
    const from = bytes > 0 ? `About ${sizeText(bytes)} from Steam${have > 0 ? `, ${sizeText(have)} of it is here already` : ''}` : 'Nothing from Steam, the files are here already';
    const facts = [
      { label: 'Files', value: row?.extras ? 'The pictures and sounds that are still missing' : shared ? `${only}, the common guns, one player for each side, sounds` : `Only ${only}. The guns, players and sounds are here already` },
      { label: 'Download', value: `${from}${info.bytes > 0 ? `${have > 0 || !bytes ? '.' : ','} ${have > 0 || !bytes ? 'Also' : 'and'} ${sizeText(info.bytes)} of free tools` : ''}`, ...(raw && { action: { id: 'discard', label: 'Delete what is here' } }) },
      { label: 'Disk space', value: freeBytes >= 0 ? `${sizeText(freeBytes)} while it works, ${sizeText(keptBytes)} afterwards${room}` : '', warn: short },
      { label: 'Time', value: info.seconds > 0 ? `${durationText(info.seconds)} to make the map${bytes > 0 ? ' after the download' : ''}, longer on a slower computer` : '' },
    ].filter(fact => fact.value);
    // Steam may have it ready soon, or its drive only has to be connected.
    const again = ['updating', 'missing-files', 'away'].includes(found?.reason);
    return { key: `steam ${facts.map(fact => fact.label)} ${raw} ${again}`, title: offerTitle,
      text: `${why} ${again ? 'Or ' : ''}cs-sim can download the files it needs from Steam, without an account. They come from Valve's servers and stay on this PC.`, facts,
      after: short ? noRoom : later, warn: short,
      actions: [{ id: 'steam', label: waiting === 'start' ? 'Starting' : raw ? 'Continue' : 'Download from Steam', primary: true, disabled: !chosen.size || waiting === 'start' },
        { id: 'folder', label: 'I have CS2, choose its folder' }, ...(again ? [{ id: 'look', label: 'Look again' }] : []), { id: 'close', label: 'Cancel' }] };
  }
  if (mode === 'offer') {
    const maps = info.maps.map(({ code, name, installed }) => ({ code, name, check: !installed, on: chosen.has(code), note: installed ? 'Installed' : '' }));
    const none = !chosen.size;
    const short = !none && Number.isFinite(info.diskFree) && info.freeBytes > info.diskFree;
    const facts = none ? [] : [
      { label: 'Download', value: info.bytes > 0 ? `${sizeText(info.bytes)} of free tools that make the maps` : '' },
      { label: 'Disk space', value: `${sizeText(info.freeBytes)} needed${room}`, warn: short },
      { label: 'Time', value: info.seconds > 0 ? `${durationText(info.seconds)}, longer on a slower computer` : '' },
    ].filter(fact => fact.value);
    return { key: `offer ${facts.map(fact => fact.label)} ${maps.map(row => row.check)}`, title: offerTitle,
      text: `CS2 was found in ${found.folder}. ${info.bytes > 0 ? 'Nothing of the game' : 'Nothing'} has to be downloaded. cs-sim only reads the folder and changes nothing in it.`,
      facts, maps,
      after: short ? noRoom : `You can play a map as soon as it is ready. ${later}`, warn: short,
      actions: [{ id: 'start', label: waiting === 'start' ? 'Starting' : offerTitle, primary: true, disabled: none || waiting === 'start' },
        { id: 'folder', label: 'Choose another folder' }, { id: 'close', label: 'Cancel' }] };
  }
  const maps = Object.entries(state.maps ?? {}).map(([code, step]) => ({ code, name: nameOf(info, code),
    note: step === 'done' ? MAP_WORDS.done : isRunning(state) ? MAP_WORDS[step] ?? '' : 'Not finished' }));
  const close = canClose ? [{ id: 'close', label: 'Back to the maps' }] : [];
  if (isRunning(state)) {
    return { key: `job ${maps.map(row => row.code)} ${canClose}`, title: 'Setting up maps', text: state.message || '', maps,
      // While it downloads, the MB are those of the download and the bar is that of the whole work.
      bar: { value: fraction(state), label: stepDetail(state), side: progressText(`${Math.floor(fraction(state) * 100)}${state.phase === 'fetching' ? '% in all' : '%'}`, timeLeftText(state.secondsLeft)) },
      after: `You can play a map as soon as it is ready. ${later}`,
      actions: [...close, { id: 'cancel', label: waiting === 'cancel' ? 'Stopping' : 'Cancel', disabled: waiting === 'cancel' }] };
  }
  if (isStopped(state)) {
    const failed = state.phase === 'failed';
    // Stopped before the first step: there is nothing to go on from.
    const begun = fraction(state) > 0;
    // Without Steam only an installed game helps.
    const refused = failed && state.reason === 'steam-refused';
    const again = { id: 'continue', label: waiting === 'start' ? 'Starting' : begun && !refused ? 'Continue' : 'Try again', primary: !refused, disabled: waiting === 'start' };
    return { key: `stopped ${maps.map(row => row.code)} ${Boolean(state.log)} ${canClose} ${refused} ${Boolean(state.raw)}`, title: failed ? 'Setting up maps did not finish' : 'Setting up maps was stopped',
      text: (failed && state.message) || '', maps, after: begun ? 'What is finished is kept. Continue goes on from there.' : '',
      actions: [...(refused ? [{ id: 'folder', label: 'I have CS2, choose its folder', primary: true }] : []), again,
        ...(state.log ? [{ id: 'log', label: 'Open log' }] : []), ...(state.raw ? [{ id: 'discard', label: 'Delete the downloaded files' }] : []), { id: 'close', label: canClose ? 'Back to the maps' : 'Close' }] };
  }
  return { key: 'done', title: 'The maps are ready', text: listText(readyNames(info, state)), actions: [{ id: 'close', label: 'Back to the maps' }] };
}

/** The line above the maps while the panel is closed, or null: { text, actions }. */
export function setupLine({ info, state }) {
  // Begun before the app was started again.
  const half = state?.phase === 'idle' ? (info?.maps ?? []).filter(row => row.unfinished).map(row => row.name) : [];
  if (half.length) return { text: `${listText(half)} ${half.length > 1 ? 'are' : 'is'} not finished yet.`, actions: [{ id: 'resume', label: 'Continue' }] };
  if (state?.phase === 'idle' && info?.maps.some(row => row.extras)) return { text: 'Some pictures and sounds of the maps are not finished yet.', actions: [{ id: 'resume', label: 'Continue' }] };
  const ready = listText(readyNames(info, state));
  if (isRunning(state)) {
    return { text: `Setting up maps. ${stepText(state)}, ${progressText(`${Math.floor(fraction(state) * 100)}%`, timeLeftText(state.secondsLeft))}.`, actions: [{ id: 'show', label: 'Show' }] };
  }
  if (isStopped(state)) return { text: state.phase === 'failed' ? 'Setting up maps did not finish.' : 'Setting up maps was stopped.', actions: [{ id: 'show', label: 'Show' }] };
  if (state?.phase !== 'done' || !ready) return null;
  const next = nextMap(info, state), size = next && state.steam && info.wanted?.join() === next.code ? ` (${sizeText(info.steam?.bytes)})` : '';
  return { text: `${ready} ${readyNames(info, state).length > 1 ? 'are' : 'is'} ready to play.`, actions: [...(next ? [{ id: 'add', label: `Add ${next.name}${size}` }] : []), { id: 'dismiss', label: 'Close' }] };
}

/** What a screen reader is told between two states: a finished map or an end comes before a mere step. */
export function spokenChange(before, after, info) {
  const news = newlyReady(before, after);
  if (news.length) return { text: `${listText(news.map(code => nameOf(info, code)))} ${news.length > 1 ? 'are' : 'is'} ready to play.`, important: true };
  if (isStopped(after) && before?.phase !== after.phase) {
    return { text: after.phase === 'failed' ? `Setting up maps did not finish. ${after.message ?? ''}`.trim() : 'Setting up maps was stopped.', important: true };
  }
  if (isRunning(after) && (stepText(after) !== (isRunning(before) ? stepText(before) : null))) return { text: `${stepText(after)}.`, important: false };
  return null;
}

/** Says at most one thing every `every` ms: the newest, but an important one is not replaced by a step. */
export function createSpeaker(say, { every = SPEAK_EVERY_MS, now = () => performance.now(), later = setTimeout } = {}) {
  let last = -Infinity;
  let pending = null;
  let timer = false;
  const flush = () => {
    timer = false;
    if (!pending) return;
    last = now();
    say(pending.text);
    pending = null;
  };
  return change => {
    if (!change || (pending?.important && !change.important)) return;
    pending = change;
    const wait = last + every - now();
    if (wait <= 0) flush();
    else if (!timer) { timer = true; later(flush, wait); }
  };
}

// ── DOM ──

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/**
 * Mounts the panel on the lobby's elements.
 *   api          window.studio.setup, or undefined where there is none (then nothing is ever shown)
 *   root, line   the panel's and the line's box; `live` is a role=status element only a screen reader notices
 *   onChange()   the panel opened or closed, or the job began or ended: lay the lobby out again
 *   onLeave()    the panel closed with the keyboard on it: put it on the maps
 *   onReady()    a map has just been finished: look for it
 *   onFiles()    pictures and sounds every map shares were added after the first map
 */
export function createSetupPanel({ api, root, line, live, onChange = () => {}, onLeave = () => {}, onReady = () => {}, onFiles = () => {}, speaker = createSpeaker }) {
  let info = null;
  let state = { phase: 'idle', maps: {} };
  let mode = null;
  let found = null;
  let chosen = new Set();
  let waiting = '';
  let visible = false;
  let hasMaps = false;
  let dismissed = true;
  // Answers of an earlier look or an earlier choice of maps are dropped.
  let run = 0;
  let asked = 0;
  let drawnKey = '';
  let parts = null;
  const speak = speaker(text => { live.textContent = text; });
  const lineText = el('span'), lineButtons = [1, 2].map(() => {
    const node = el('button', 'setup-link');
    node.type = 'button';
    node.onclick = () => void actions[node.dataset.setup]();
    return node;
  });
  line.append(lineText, ...lineButtons);

  function build(view) {
    const nodes = [];
    parts = { facts: new Map(), checks: new Map(), notes: new Map(), actions: new Map() };
    const button = ({ id, label, primary }, className = '') => {
      const node = el('button', primary ? 'primary' : className, label);
      node.type = 'button';
      node.dataset.setup = id;
      node.onclick = () => void actions[id]();
      parts.actions.set(id, node);
      return node;
    };
    parts.title = el('h2', 'setup-title');
    parts.title.tabIndex = -1;
    nodes.push(parts.title, parts.text = el('p', 'setup-text'));
    if (view.bar) {
      const row = el('div', 'setup-step');
      row.append(parts.step = el('span'), parts.left = el('span'));
      parts.bar = el('div', 'loading-bar');
      for (const [name, value] of Object.entries({ role: 'progressbar', 'aria-label': 'Setting up maps', 'aria-valuemin': '0', 'aria-valuemax': '100' })) parts.bar.setAttribute(name, value);
      parts.bar.append(parts.fill = el('span'));
      nodes.push(row, parts.bar);
    }
    if (view.maps?.length) {
      const list = el('ul', 'setup-maps');
      list.setAttribute('aria-label', 'Maps');
      for (const { code, name, check } of view.maps) {
        const item = el('li');
        const label = el(check ? 'label' : 'span', 'setup-map');
        if (check) {
          const box = el('input');
          box.type = 'checkbox';
          box.dataset.setupMap = code;
          box.onchange = () => {
            if (box.checked) chosen.add(code); else chosen.delete(code);
            draw();
            void count();
          };
          parts.checks.set(code, box);
          label.append(box);
        }
        label.append(el('span', '', name));
        const note = el('span', 'setup-note');
        parts.notes.set(code, note);
        item.append(label, note);
        list.append(item);
      }
      nodes.push(list);
    }
    if (view.facts) {
      const list = el('dl', 'setup-facts');
      for (const { label, action } of view.facts) {
        const value = el('dd');
        const words = el('span');
        value.append(words);
        if (action) value.append(button(action, 'setup-link'));
        parts.facts.set(label, { value, words });
        list.append(el('dt', '', label), value);
      }
      nodes.push(list);
    }
    nodes.push(parts.after = el('p', 'setup-text'));
    const row = el('div', 'setup-actions');
    row.append(...view.actions.map(action => button(action)));
    nodes.push(row);
    root.replaceChildren(...nodes);
  }

  function patch(view) {
    setText(parts.title, view.title);
    for (const [node, text] of [[parts.text, view.text], [parts.after, view.after]]) {
      setText(node, text ?? '');
      node.hidden = !text;
    }
    parts.after.classList.toggle('setup-warn', Boolean(view.warn));
    if (view.bar) {
      const percent = Math.floor(view.bar.value * 100);
      setText(parts.step, view.bar.label);
      setText(parts.left, view.bar.side);
      parts.fill.style.transform = `scaleX(${view.bar.value.toFixed(4)})`;
      parts.bar.setAttribute('aria-valuenow', String(percent));
      parts.bar.setAttribute('aria-valuetext', `${view.bar.label}. ${view.bar.side}`);
    }
    for (const { code, note, check, on } of view.maps ?? []) {
      setText(parts.notes.get(code), note);
      if (check) parts.checks.get(code).checked = on;
    }
    for (const { label, value, warn } of view.facts ?? []) {
      const fact = parts.facts.get(label);
      setText(fact.words, value);
      fact.value.classList.toggle('setup-warn', Boolean(warn));
    }
    for (const { id, label, disabled } of view.actions) {
      const node = parts.actions.get(id);
      setText(node, label);
      node.disabled = Boolean(disabled);
    }
  }

  function draw() {
    if (!visible) return;
    root.hidden = !mode;
    if (mode) {
      const view = setupView({ mode, info, found, chosen, state, waiting, canClose: hasMaps });
      if (view.key !== drawnKey) {
        const inside = root.contains(document.activeElement);
        drawnKey = view.key;
        build(view);
        patch(view);
        // The pressed button is gone: the keyboard goes on from the new panel's title.
        if (inside) parts.title.focus({ preventScroll: true });
      } else patch(view);
    }
    // An empty list has the button that goes on.
    const short = mode || (dismissed && !isRunning(state)) || (state.phase === 'idle' && !hasMaps) ? null : setupLine({ info, state });
    line.hidden = !short;
    if (short) {
      setText(lineText, short.text);
      lineButtons.forEach((node, index) => {
        const action = short.actions[index];
        node.hidden = !action;
        setText(node, action?.label ?? '');
        node.dataset.setup = action?.id ?? '';
      });
    }
  }

  function show(next) {
    const turned = Boolean(next) !== Boolean(mode);
    const inside = root.contains(document.activeElement);
    mode = next;
    if (turned) onChange();
    draw();
    if (visible && inside && !mode) onLeave();
  }
  const focusTitle = () => { if (visible && mode) parts.title.focus({ preventScroll: true }); };

  // What it takes for the ticked maps, or for those that are missing.
  async function count(maps = [...chosen]) {
    const mine = ++asked;
    const next = await api.info(maps ?? undefined).catch(() => null);
    if (mine === asked && next?.available) { info = next; draw(); }
  }
  /** The game was found or not. From Steam it is one map at a time: the next one is offered when the first is ready. */
  async function decide(next, still = () => true) {
    found = next;
    if (!next.ok) chosen = new Set([...chosen].slice(0, 1));
    await count();
    if (still() && mode) show(next.ok ? 'offer' : 'steam');
  }
  async function answer(ask) {
    const mine = ++run;
    let next;
    try { next = await ask(); } catch (error) { next = { ok: false, message: cleanMessage(error) }; }
    if (mine !== run || !mode || !next) return;
    // From a job that stopped, it goes on with its maps.
    if (mode === 'job') chosen = new Set(unmade());
    await decide(next, () => mine === run);
  }
  const unmade = () => Object.keys(state.maps ?? {}).filter(code => state.maps[code] !== 'done');
  const look = () => { show('looking'); return answer(() => api.find()); };
  async function start(details) {
    if (waiting) return;
    waiting = 'start';
    draw();
    try {
      const reply = await api.start(details);
      if (reply && !reply.ok) { waiting = ''; if (mode === 'job') chosen = new Set(unmade()); await decide(reply); }
      else {
        take(await api.state());
        dismissed = false;
        if (!isRunning(state)) show(isStopped(state) ? 'job' : null);
        if (state.phase === 'done') onReady();
      }
    } catch (error) {
      waiting = '';
      await decide({ ok: false, message: cleanMessage(error) });
    } finally { waiting = ''; draw(); }
  }

  /** A state of the job, from the main process. */
  function take(next) {
    if (!next) return;
    const before = state;
    state = next;
    const began = isRunning(state) && !isRunning(before);
    const ended = isRunning(before) && !isRunning(state);
    const made = newlyReady(before, state).length > 0;
    if (began) { dismissed = false; if (waiting === 'start') waiting = ''; }
    if (ended) waiting = '';
    if (began && mode && mode !== 'job') { run += 1; mode = 'job'; }
    speak(spokenChange(before, state, info));
    // A finished map makes way for itself: the maps come back, and the line tells about the rest.
    if ((made && mode === 'job') || (ended && state.phase === 'done')) show(null);
    if (began || ended) onChange();
    // What is installed now, and what the next map takes.
    if (ended && state.phase === 'done') void count(null);
    draw();
    if (made) onReady();
    // Steps that belong to no map come before the first one, which brings everything, or between two maps.
    if (before.phase === 'building' && !before.map && (state.map || state.phase === 'done') && Object.values(before.maps).includes('done')) onFiles();
  }

  const actions = {
    close() { run += 1; if (!isRunning(state)) dismissed = true; show(null); },
    folder: () => answer(async () => {
      const next = await api.chooseFolder();
      // Nothing was picked: what stood there stays.
      return next ?? null;
    }),
    look,
    start: () => start({ folder: found.folder, maps: [...chosen] }),
    steam: () => start({ steam: true, maps: [...chosen] }),
    continue: () => start({ maps: Object.keys(state.maps ?? {}).length ? Object.keys(state.maps) : [...chosen] }),
    cancel() { waiting = 'cancel'; draw(); api.cancel().catch(() => { waiting = ''; draw(); }); },
    log: () => api.openLog().catch(error => { live.textContent = cleanMessage(error); }),
    show() { show('job'); focusTitle(); },
    resume: () => open(row => row.unfinished || row.extras),
    add() { const next = nextMap(info, state); if (next) return open(row => row === next); },
    async discard() {
      try {
        await api.discard();
        state = await api.state();
        if (mode === 'job') { dismissed = true; show(null); }
        await count(mode ? undefined : null);
        onChange();
      } catch (error) { live.textContent = cleanMessage(error); }
    },
    dismiss() { dismissed = true; draw(); },
  };
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !(mode === 'job' ? hasMaps : mode)) return;
    event.preventDefault();
    event.stopPropagation();
    actions.close();
  });

  async function open(wanted) {
    if (!info) return;
    if (isRunning(state)) { show('job'); focusTitle(); return; }
    chosen = new Set(info.maps.filter(row => (!row.installed || row.extras) && wanted(row)).map(row => row.code));
    const looked = look();
    focusTitle();
    await looked;
  }
  return {
    /** Asks what can be made and how far a running job is. */
    async begin() {
      if (!api) return;
      info = await api.info().catch(() => null);
      if (!info?.available) { info = null; return; }
      api.onState(take);
      state = await api.state().catch(() => state);
      dismissed = state.phase === 'idle' && !info.maps.some(row => row.unfinished || row.extras);
    },
    get open() { return Boolean(mode); },
    /** The button that starts it belongs in the empty list: it is possible here, and not already under way. */
    get offered() { return Boolean(info) && !isRunning(state); },
    /** A map is being made, or was when the job stopped: its pack is not whole yet. `id` is the catalogue's. */
    making: id => (info?.maps ?? []).some(row => row.id === id && (state.maps?.[row.code] ?? (row.unfinished ? 'building' : 'done')) !== 'done'),
    makes: id => (info?.maps ?? []).some(row => row.id === id),
    /** Opens the panel, for one map code or for every map that is missing. */
    show: code => open(row => !code || row.code === code),
    /** Called with the lobby's state on every page refresh. */
    update(next) {
      const opened = next.visible && !visible;
      ({ visible, hasMaps } = next);
      // With nothing else to see, a running or stopped job is shown whole.
      if (opened && !mode && !hasMaps && !dismissed && state.phase !== 'idle') mode = 'job';
      draw();
    },
  };
}
