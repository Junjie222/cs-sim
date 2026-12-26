// The take menu: every saved and recent take as a card with a picture, newest first. A click opens one in the editor; rename,
// copy, show in folder and delete are in the card's "…" menu. The desktop app does the file work (window.studio.takeManager).

export const TAKE_SORTS = Object.freeze([
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['name', 'Name A-Z'],
  ['longest', 'Longest first'],
  ['largest', 'Largest first'],
]);
const TAKE_KINDS = [['all', 'All'], ['saved', 'Saved'], ['recent', 'Recent']];

export function formatTakeLength(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '-';
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function formatTakeSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
}

/** When, as people say it: "today 12:46 AM", "yesterday 9:10 PM", "Monday 3:05 PM", "12 Dec", "12 Dec 2025". */
export function formatTakeWhen(modified, now = Date.now(), locale = []) {
  const then = new Date(modified), today = new Date(now);
  if (Number.isNaN(then.getTime())) return '';
  // Whole days between the two dates; noon keeps a clock change from adding or losing one.
  const noon = date => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime();
  const days = Math.round((noon(today) - noon(then)) / 86_400_000);
  const time = then.toLocaleTimeString(locale, { timeStyle: 'short' });
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  if (days > 1 && days < 7) return `${then.toLocaleDateString(locale, { weekday: 'long' })} ${time}`;
  return then.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(then.getFullYear() !== today.getFullYear() && { year: 'numeric' }) });
}

/** What a card is called: a saved take by its own name, one kept automatically by its map. */
export function takeTitle(row, mapName = id => id) {
  if (!row.recent) return row.name;
  return row.mapId ? mapName(row.mapId).replace(/ \(CS:GO\)$/, '') : row.name;
}

/** The quiet line under the title: length, kills, when. What is not known is left out. */
export function takeLine(row, now, locale) {
  if (row.valid === false) return 'This version cannot open it';
  return [Number.isFinite(row.seconds) && formatTakeLength(row.seconds), row.kills > 0 && `${row.kills} ${row.kills === 1 ? 'kill' : 'kills'}`,
    formatTakeWhen(row.modified, now, locale)].filter(Boolean).join(' · ');
}

/** Rows matching `query` (name or map name), `map` ('' = any) and `kind` ('all' | 'saved' | 'recent'). */
export function filterTakes(rows, { query = '', map = '', kind = 'all' } = {}, mapName = id => id) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (map && row.mapId !== map) return false;
    if (kind === 'saved' && row.recent) return false;
    if (kind === 'recent' && !row.recent) return false;
    const text = `${row.label ?? row.name} ${row.mapId ? mapName(row.mapId) : ''}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function sortTakes(rows, sort = 'newest') {
  const byName = (a, b) => (a.label ?? a.name).localeCompare(b.label ?? b.name, undefined, { numeric: true, sensitivity: 'base' });
  const compare = {
    newest: (a, b) => b.modified - a.modified,
    oldest: (a, b) => a.modified - b.modified,
    name: byName,
    longest: (a, b) => (b.seconds ?? -1) - (a.seconds ?? -1) || b.modified - a.modified,
    largest: (a, b) => b.size - a.size,
  }[sort] ?? ((a, b) => b.modified - a.modified);
  return [...rows].sort(compare);
}

/** Where an arrow key goes from card `index` of `count` in rows of `columns`; the same index when there is nothing that way. */
export function nextCard(code, index, count, columns) {
  const row = Math.floor(index / columns), last = Math.floor((count - 1) / columns);
  switch (code) {
    case 'ArrowRight': return Math.min(count - 1, index + 1);
    case 'ArrowLeft': return Math.max(0, index - 1);
    // Down into a shorter last row lands on its last card.
    case 'ArrowDown': return row < last ? Math.min(count - 1, index + columns) : index;
    case 'ArrowUp': return row > 0 ? index - columns : index;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return -1;
  }
}

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
};
const SVG = 'http://www.w3.org/2000/svg';
function icon(path, size = 16) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(name, value);
  const shape = document.createElementNS(SVG, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}
const DOTS = 'M3 6.6a1.4 1.4 0 100 2.8 1.4 1.4 0 000-2.8zM8 6.6a1.4 1.4 0 100 2.8 1.4 1.4 0 000-2.8zM13 6.6a1.4 1.4 0 100 2.8 1.4 1.4 0 000-2.8z';
const CROSS = 'M3.3 4.3l1-1L8 7l3.7-3.7 1 1L9 8l3.7 3.7-1 1L8 9l-3.7 3.7-1-1L7 8z';
const iconButton = (className, label, path) => {
  const button = el('button', { type: 'button', className: `tm-icon ${className}`, title: label }, icon(path));
  button.setAttribute('aria-label', label);
  return button;
};

// Pictures asked of the desktop app at the same time.
const PICTURES_AT_ONCE = 4;

/** For a shell that can only list and read takes (the Tauri one): the same menu, without what it cannot do. */
export const readOnlyTakes = ({ listTakes, readTake }) => ({
  list: async () => ({ rows: (await listTakes()).map(row => ({ ...row, id: String(row.id) })) }), read: id => readTake(Number(id)) });

/**
 * Mounts the menu on `dialog`. `open(text)` loads a take's text into the game; `mapName(id)` names a map and `mapPicture(id)` is the
 * address of the lobby's picture of it; `parseName(name)` reads { mapId, seconds } from a recent take's file name; `canOpen()` is false
 * while the game is busy; `notify(message)` reports; `emptyAction()` is the empty menu's button: { label, run }.
 */
export function createTakeManager(dialog, { api, open, mapName = id => id, mapPicture = () => null, parseName = () => null, canOpen = () => true,
  notify = () => {}, emptyAction = () => null }) {
  const state = { rows: [], query: '', map: '', kind: 'all', sort: 'newest', loading: false, at: null };
  // The cards of this opening by take id, and a number that tells answers for an earlier one apart.
  const cards = new Map();
  let run = 0;

  const search = el('input', { type: 'search', placeholder: 'Search takes', className: 'tm-search', spellcheck: false, autocomplete: 'off' });
  search.setAttribute('aria-label', 'Search takes');
  const kinds = el('div', { className: 'tm-kinds', role: 'group' }, ...TAKE_KINDS.map(([kind, textContent]) => {
    const button = el('button', { type: 'button', textContent, onclick: () => { state.kind = kind; render(); } });
    button.dataset.kind = kind;
    return button;
  }));
  kinds.setAttribute('aria-label', 'Which takes');
  const mapSelect = el('select', { className: 'tm-map' });
  mapSelect.setAttribute('aria-label', 'Map');
  const count = el('span', { className: 'tm-count', role: 'status' });
  const moreButton = iconButton('tm-menu-button', 'Sort and folder', DOTS);
  moreButton.setAttribute('aria-haspopup', 'menu');
  const closeButton = iconButton('tm-close', 'Close (Esc)', CROSS);
  const list = el('div', { className: 'tm-grid', role: 'list' });
  list.setAttribute('aria-label', 'Takes');
  const empty = el('div', { className: 'tm-empty', hidden: true });
  const scroll = el('div', { className: 'tm-scroll' }, list, empty);
  const message = el('p', { className: 'tm-message', role: 'status' });
  const menu = el('div', { className: 'tm-menu', role: 'menu', popover: 'auto' });
  const heading = el('h2', { textContent: 'Takes', id: 'take-manager-heading', tabIndex: -1 });
  dialog.replaceChildren(
    el('header', { className: 'tm-head' }, heading, search, moreButton, closeButton),
    el('div', { className: 'tm-filters' }, kinds, mapSelect, count),
    scroll, message, menu);
  // The page's own status line sits behind the dimmed backdrop, so messages show here too.
  const say = text => { message.textContent = text; notify(text); };
  const fail = error => say(String(error?.message ?? error).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''));
  async function act(work) {
    try { await work(); return true; } catch (error) { fail(error); return false; }
  }

  // ── The menus ──
  let menuOwner = null;
  function openMenu(owner, items, about, point) {
    menuOwner = owner;
    menu.replaceChildren(...(about ? [el('p', { className: 'tm-about', role: 'presentation', textContent: about })] : []), ...items.map(item => {
      if (!item) return el('hr');
      const button = el('button', { type: 'button', textContent: item.label, className: item.danger ? 'tm-danger' : '', onclick: () => { closeMenu(); item.run(); } });
      button.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
      if (item.checked !== undefined) button.setAttribute('aria-checked', String(item.checked));
      if (item.key) button.append(el('kbd', { textContent: item.key }));
      return button;
    }));
    menu.showPopover();
    const box = owner.getBoundingClientRect(), { width, height } = menu.getBoundingClientRect();
    const x = point?.x ?? box.right - width, y = point?.y ?? box.bottom + 4;
    menu.style.left = `${Math.round(Math.max(8, Math.min(x, window.innerWidth - width - 8)))}px`;
    menu.style.top = `${Math.round(y + height + 8 > window.innerHeight ? Math.max(8, (point?.y ?? box.top - 4) - height) : y)}px`;
    menu.querySelector('button')?.focus();
  }
  const closeMenu = () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
  menu.addEventListener('toggle', event => {
    menuOwner?.setAttribute('aria-expanded', String(event.newState === 'open'));
    if (event.newState === 'closed' && (menu.contains(document.activeElement) || document.activeElement === document.body)) menuOwner?.focus();
  });
  menu.addEventListener('keydown', event => {
    const items = [...menu.querySelectorAll('button')], at = items.indexOf(document.activeElement);
    const to = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.code];
    if (event.code === 'Tab') { event.preventDefault(); closeMenu(); menuOwner?.focus(); }
    if (to === undefined) return;
    event.preventDefault();
    items[to].focus();
  });
  menu.addEventListener('contextmenu', event => event.preventDefault());

  // ── A card ──
  function openTake(card) {
    const { row } = card;
    if (row.valid === false) { say(`"${row.label}" is not a take this version can open.`); return; }
    if (!canOpen()) { say('Wait for the current load to finish.'); return; }
    if (card.opening) return;
    card.opening = true;
    void act(async () => {
      const take = await api.read(row.id);
      dialog.close();
      await open(take.text);
    }).then(() => { card.opening = false; });
  }
  // Something of a card's own over its lower part: the question before deleting, or the field for a name.
  function cover(card, node) {
    uncover(card);
    card.cover = node;
    card.node.classList.add('is-covered');
    card.node.append(node);
  }
  function uncover(card, refocus = false) {
    if (!card.cover) return;
    card.cover.remove();
    card.cover = null;
    card.node.classList.remove('is-covered');
    if (refocus) card.button.focus();
  }
  function askDelete(card) {
    const { row } = card;
    const yes = el('button', { type: 'button', className: 'tm-danger', textContent: 'Move it', onclick: async () => {
      yes.disabled = true;
      if (!await act(() => api.remove(row.id))) { uncover(card, true); return; }
      const shown = [...list.children], next = shown[shown.indexOf(card.node) + 1] ?? shown[shown.indexOf(card.node) - 1];
      state.rows = state.rows.filter(other => other.id !== row.id);
      state.at = next?.dataset.take ?? null;
      forget(card);
      say(`"${row.label}" is in the Recycle Bin.`);
      render();
      focusCard();
    } });
    const ask = el('div', { className: 'tm-cover', role: 'alertdialog' }, el('p', { textContent: 'Move to the Recycle Bin?' }),
      el('div', { className: 'tm-cover-row' }, yes, el('button', { type: 'button', textContent: 'Cancel', onclick: () => uncover(card, true) })));
    ask.setAttribute('aria-label', `Move ${row.label} to the Recycle Bin?`);
    cover(card, ask);
    yes.focus();
  }
  function askName(card, mode) {
    const { row } = card, keep = mode === 'keep';
    const input = el('input', { type: 'text', value: row.recent ? `${row.label} ${formatTakeLength(row.seconds).replace(':', '-')}` : keep ? `${row.name} copy` : row.name, maxLength: 100, spellcheck: false });
    input.setAttribute('aria-label', keep ? 'Name of the copy' : 'New name');
    const done = async () => {
      const name = input.value.trim();
      if (!name || (!keep && name === row.name)) { uncover(card, true); return; }
      if (!await act(() => keep ? api.keep(row.id, name) : api.rename(row.id, name))) { input.focus(); return; }
      await load({ name });
      say(keep ? `Saved as "${name}".` : `Renamed to "${name}".`);
    };
    const form = el('form', { className: 'tm-cover', onsubmit: event => { event.preventDefault(); void done(); } }, input,
      el('div', { className: 'tm-cover-row' }, el('button', { type: 'submit', className: 'tm-main', textContent: keep ? 'Save copy' : 'Rename' }),
        el('button', { type: 'button', textContent: 'Cancel', onclick: () => uncover(card, true) })));
    cover(card, form);
    input.focus();
    input.select();
  }
  function cardMenu(card, point) {
    const { row } = card;
    openMenu(card.more, [
      { label: 'Open', key: 'Enter', run: () => openTake(card) },
      row.recent || !api.rename ? null : { label: 'Rename', key: 'F2', run: () => askName(card, 'rename') },
      api.keep && { label: 'Save a copy', ...(row.recent && { key: 'F2' }), run: () => askName(card, 'keep') },
      api.reveal && { label: 'Show in folder', run: () => { void act(() => api.reveal(row.id)); } },
      api.remove && 'line',
      api.remove && { label: 'Move to Recycle Bin', key: 'Del', danger: true, run: () => askDelete(card) },
    ].filter(Boolean).map(item => item === 'line' ? null : item), [row.mapId && mapName(row.mapId), formatTakeSize(row.size), row.recent && 'kept automatically'].filter(Boolean).join(' · '), point);
  }
  function makeCard(row) {
    const plate = el('span', { className: 'tm-plate' });
    const picture = el('span', { className: 'tm-picture' }, plate);
    const title = el('span', { className: 'tm-title' }), line = el('span', { className: 'tm-line' });
    const button = el('button', { type: 'button', className: 'tm-open', tabIndex: -1 }, picture, el('span', { className: 'tm-text' }, title, line));
    const more = iconButton('tm-more', 'Options', DOTS);
    more.setAttribute('aria-haspopup', 'menu');
    more.tabIndex = -1;
    const node = el('div', { className: 'tm-card', role: 'listitem' }, button, more);
    node.dataset.take = row.id;
    const card = { row, node, button, more, picture, plate, title, line, url: null, cover: null };
    button.onclick = () => openTake(card);
    more.onclick = () => cardMenu(card);
    fill(card);
    return card;
  }
  function fill(card) {
    const { row } = card, line = takeLine(row);
    card.title.textContent = card.title.title = row.label;
    card.line.textContent = line;
    card.plate.textContent = row.mapId ? mapName(row.mapId) : '';
    card.button.setAttribute('aria-label', [row.label, line].join(', '));
    card.more.setAttribute('aria-label', `Options for ${row.label}`);
    card.node.classList.toggle('is-bad', row.valid === false);
  }
  function forget(card) {
    seen.unobserve(card.node);
    if (card.url) URL.revokeObjectURL(card.url);
    card.node.remove();
    cards.delete(card.row.id);
  }

  // ── Pictures: a frame of the take, else its map, else the map's name. Only cards that come into sight ask for one. ──
  const waiting = [];
  let asking = 0;
  const seen = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      const card = isIntersecting && cards.get(target.dataset.take);
      if (!card) continue;
      seen.unobserve(target);
      waiting.push(card);
    }
    nextPicture();
  }, { root: scroll, rootMargin: '240px' });
  function showPicture(card, src, onMissing) {
    const image = el('img', { alt: '', decoding: 'async', draggable: false });
    image.addEventListener('error', () => { image.remove(); onMissing?.(); }, { once: true });
    image.src = src;
    card.picture.append(image);
  }
  function nextPicture() {
    while (asking < PICTURES_AT_ONCE && waiting.length) {
      const card = waiting.shift(), mine = run;
      asking++;
      Promise.resolve(api.picture?.(card.row.id)).catch(() => null).then(bytes => {
        if (mine !== run || !cards.has(card.row.id)) return;
        const fallback = () => { const src = card.row.mapId && mapPicture(card.row.mapId); if (src) showPicture(card, src); };
        if (!bytes) return fallback();
        card.url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        showPicture(card, card.url, fallback);
      }).finally(() => { asking--; nextPicture(); });
    }
  }

  // ── The list ──
  const known = row => {
    const said = row.recent ? parseName(row.name) : null;
    const full = said ? { mapId: said.mapId, seconds: said.seconds, ...row } : row;
    return { ...full, label: takeTitle(full, mapName) };
  };
  // Takes nobody read before get their length, map and kills one by one, while the menu is already there.
  async function readDetails(mine) {
    for (const { id } of sortTakes(state.rows.filter(row => row.pending))) {
      const details = await api.details(id).catch(() => null);
      if (mine !== run) return;
      const index = state.rows.findIndex(row => row.id === id);
      if (index < 0 || !details) continue;
      const row = known({ ...state.rows[index], pending: false, ...details });
      const card = cards.get(id);
      // Another .json in the take folder.
      if (row.plain && !row.valid) { state.rows.splice(index, 1); if (card) forget(card); render(); continue; }
      state.rows[index] = row;
      if (card) { card.row = row; fill(card); if (row.mapId && !card.url && !card.picture.querySelector('img')) seen.observe(card.node); }
      // What is known now may be what the filter was waiting for.
      if (state.map || state.query) render(); else renderFilters();
    }
    if (state.sort === 'longest') render();
  }
  function clear() {
    run++;
    waiting.length = 0;
    for (const card of [...cards.values()]) forget(card);
  }
  async function load({ name } = {}) {
    clear();
    const mine = run;
    state.loading = true;
    render();
    let rows = [];
    try { ({ rows } = await api.list(true)); } catch (error) { if (mine === run) fail(error); }
    if (mine !== run) return;
    state.loading = false;
    state.rows = rows.map(known);
    state.at = (name && state.rows.find(row => !row.recent && row.name === name)?.id) || null;
    render();
    if (name || !dialog.contains(document.activeElement) || document.activeElement === heading || document.activeElement === dialog) focusCard();
    void readDetails(mine);
  }
  function renderFilters() {
    for (const button of kinds.children) button.setAttribute('aria-pressed', String(button.dataset.kind === state.kind));
    const ids = [...new Set(state.rows.map(row => row.mapId).filter(Boolean))].sort((a, b) => mapName(a).localeCompare(mapName(b)));
    if (state.map && !ids.includes(state.map)) state.map = '';
    mapSelect.hidden = ids.length < 2;
    const signature = ids.join('|');
    if (mapSelect.dataset.maps !== signature) {
      mapSelect.dataset.maps = signature;
      mapSelect.replaceChildren(el('option', { value: '', textContent: 'All maps' }), ...ids.map(id => el('option', { value: id, textContent: mapName(id) })));
    }
    mapSelect.value = state.map;
  }
  function renderEmpty(shown) {
    empty.hidden = state.loading || shown > 0;
    if (empty.hidden) return;
    const none = !state.rows.length;
    const action = none ? emptyAction() : { label: 'Show all takes', run: () => { Object.assign(state, { query: '', map: '', kind: 'all' }); search.value = ''; render(); focusCard(); } };
    empty.replaceChildren(el('h3', { textContent: none ? 'No takes yet' : 'No take matches' }),
      el('p', { textContent: none ? 'Press F9 on a map to record one, or F10 to keep the last 15 seconds.' : 'Try another word or filter.' }),
      ...(action ? [el('button', { type: 'button', className: 'tm-main', textContent: action.label, onclick: () => { if (none) dialog.close(); action.run(); } })] : []));
  }
  function render() {
    renderFilters();
    const shown = sortTakes(filterTakes(state.rows, state, mapName), state.sort);
    const nodes = shown.map(row => {
      let card = cards.get(row.id);
      if (!card) { cards.set(row.id, card = makeCard(row)); seen.observe(card.node); }
      return card.node;
    });
    // Cards that stay where they are are left alone, so nothing flickers or loses the focus.
    if (nodes.length !== list.children.length || nodes.some((node, index) => node !== list.children[index])) list.replaceChildren(...nodes);
    if (!shown.some(row => row.id === state.at)) state.at = shown[0]?.id ?? null;
    markCard();
    renderEmpty(shown.length);
    count.textContent = state.loading ? 'Looking for takes…' : !shown.length ? ''
      : state.kind === 'recent' ? `${shown.length} kept automatically. Only the newest 12 stay: save a copy of one you like.`
        : `${shown.length} ${shown.length === 1 ? 'take' : 'takes'}`;
  }
  // One card at a time is on the Tab way; the arrows move it.
  function markCard() {
    for (const card of cards.values()) card.button.tabIndex = card.more.tabIndex = card.row.id === state.at ? 0 : -1;
  }
  function focusCard() {
    const button = cards.get(state.at)?.button ?? empty.querySelector('button') ?? search;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest' });
  }
  list.addEventListener('focusin', event => {
    const id = event.target.closest('.tm-card')?.dataset.take;
    if (id && id !== state.at) { state.at = id; markCard(); }
  });
  list.addEventListener('contextmenu', event => {
    const card = cards.get(event.target.closest('.tm-card')?.dataset.take);
    if (!card || card.cover) return;
    event.preventDefault();
    // The menu key has no place of its own.
    cardMenu(card, event.button === 2 ? { x: event.clientX, y: event.clientY } : undefined);
  });
  list.addEventListener('keydown', event => {
    const card = cards.get(event.target.closest('.tm-card')?.dataset.take);
    if (!card) return;
    if (card.cover) {
      if (event.code !== 'Escape') return;
      // Esc leaves the question or the name, not the menu.
      event.preventDefault();
      event.stopPropagation();
      uncover(card, true);
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const nodes = [...list.children], index = nodes.indexOf(card.node);
    const top = nodes[0].offsetTop, below = nodes.findIndex(node => node.offsetTop !== top);
    const to = nextCard(event.code, index, nodes.length, below < 0 ? nodes.length : below);
    if (to >= 0) {
      event.preventDefault();
      if (event.code === 'ArrowUp' && to === index && index < (below < 0 ? nodes.length : below)) { search.focus(); return; }
      state.at = nodes[to].dataset.take;
      markCard();
      focusCard();
    } else if (event.code === 'Delete' && api.remove) { event.preventDefault(); askDelete(card); }
    else if (event.code === 'F2' && api.keep) { event.preventDefault(); askName(card, card.row.recent ? 'keep' : 'rename'); }
    // Typing searches.
    else if (event.key.length === 1 && event.key !== ' ') search.focus();
  });

  search.addEventListener('input', () => { state.query = search.value; render(); scroll.scrollTop = 0; });
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && search.value) { event.preventDefault(); event.stopPropagation(); search.value = state.query = ''; render(); }
    if ((event.code === 'ArrowDown' || event.code === 'Enter') && list.children.length) { event.preventDefault(); state.at = list.children[0].dataset.take; markCard(); focusCard(); }
  });
  mapSelect.onchange = () => { state.map = mapSelect.value; render(); };
  moreButton.onclick = () => openMenu(moreButton, [
    ...TAKE_SORTS.map(([sort, label]) => ({ label, checked: state.sort === sort, run: () => { state.sort = sort; render(); scroll.scrollTop = 0; } })),
    null,
    ...!api.openFolder ? [] : [{ label: 'Open the take folder', run: () => { void act(() => api.openFolder()); } }],
    { label: 'Look for new takes', run: () => void load() },
  ]);
  closeButton.onclick = () => dialog.close();
  // Clicking the dimmed backdrop closes it, as Esc does; a drag that only ends there does not.
  let pressed = null;
  dialog.addEventListener('pointerdown', event => { pressed = event.target; });
  dialog.addEventListener('click', event => { if (event.target === dialog && pressed === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { closeMenu(); clear(); state.rows = []; list.replaceChildren(); });

  return {
    show() {
      message.textContent = '';
      Object.assign(state, { query: '', rows: [] });
      search.value = '';
      if (!dialog.open) dialog.showModal();
      heading.focus();
      void load();
    },
    close() { if (dialog.open) dialog.close(); },
    get open() { return dialog.open; },
  };
}
