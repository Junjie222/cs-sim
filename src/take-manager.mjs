// The take manager: every saved and recent take in one list, with its map, length and date, to open, rename, keep,
// show in its folder or move to the Recycle Bin. The desktop app does the file work (window.studio.takeManager).

export const TAKE_SORTS = Object.freeze([
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['name', 'Name A-Z'],
  ['longest', 'Longest first'],
  ['largest', 'Largest first'],
]);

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

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
};

/**
 * Mounts the manager on `dialog`. `open(text)` loads a take's text into the game; `mapName(id)` names a map;
 * `recentLabel(row)` names a recent take; `canOpen()` is false while the game is busy; `notify(message)` reports.
 */
export function createTakeManager(dialog, { api, open, mapName = id => id, recentLabel = row => row.name, canOpen = () => true, notify = () => {} }) {
  const state = { rows: [], query: '', map: '', kind: 'all', sort: 'newest', editing: null, confirming: null, loading: false, folder: '' };
  const search = el('input', { type: 'search', placeholder: 'Search takes', className: 'tm-search', spellcheck: false });
  search.setAttribute('aria-label', 'Search takes');
  const mapSelect = el('select', { className: 'tm-filter', title: 'Map' });
  mapSelect.setAttribute('aria-label', 'Map');
  const kindSelect = el('select', { className: 'tm-filter', title: 'Which takes' },
    el('option', { value: 'all', textContent: 'Saved and recent' }),
    el('option', { value: 'saved', textContent: 'Saved' }),
    el('option', { value: 'recent', textContent: 'Recent' }));
  kindSelect.setAttribute('aria-label', 'Which takes');
  const sortSelect = el('select', { className: 'tm-filter', title: 'Sort' },
    ...TAKE_SORTS.map(([value, textContent]) => el('option', { value, textContent })));
  sortSelect.setAttribute('aria-label', 'Sort');
  const refreshButton = el('button', { type: 'button', textContent: 'Refresh', title: 'Read the take folders again' });
  const folderButton = el('button', { type: 'button', textContent: 'Open folder', title: 'Open the take folder in Explorer' });
  const closeButton = el('button', { type: 'button', className: 'tm-close', textContent: 'Close', title: 'Close (Esc)' });
  const summary = el('span', { className: 'tm-summary' });
  const list = el('div', { className: 'tm-list', role: 'list' });
  const foot = el('p', { className: 'tm-foot' });
  const message = el('p', { className: 'tm-message', role: 'status' });
  // The page's own status line sits behind the dimmed backdrop, so messages show here too.
  const say = text => { message.textContent = text; notify(text); };
  dialog.replaceChildren(
    el('header', { className: 'tm-head' }, el('h2', { textContent: 'Takes' }), summary, closeButton),
    el('div', { className: 'tm-tools' }, search, mapSelect, kindSelect, sortSelect, refreshButton, folderButton),
    el('div', { className: 'tm-columns', ariaHidden: 'true' },
      el('span', { textContent: 'Name' }), el('span', { textContent: 'Map' }), el('span', { textContent: 'Length' }),
      el('span', { textContent: 'Saved' }), el('span', { textContent: 'Size' }), el('span')),
    list, message, foot);

  const rowLabel = row => row.recent ? recentLabel(row) : row.name;
  const fail = error => say(error?.message ?? String(error));

  async function load() {
    state.loading = true;
    render();
    try {
      const { rows, folder } = await api.list();
      state.rows = rows.map(row => ({ ...row, label: rowLabel(row) }));
      state.folder = folder;
    } catch (error) {
      state.rows = [];
      fail(error);
    } finally {
      state.loading = false;
      state.editing = state.confirming = null;
      render();
    }
  }

  function renderMaps() {
    const ids = [...new Set(state.rows.map(row => row.mapId).filter(Boolean))]
      .sort((a, b) => mapName(a).localeCompare(mapName(b)));
    if (state.map && !ids.includes(state.map)) state.map = '';
    mapSelect.replaceChildren(el('option', { value: '', textContent: 'All maps' }),
      ...ids.map(id => el('option', { value: id, textContent: mapName(id) })));
    mapSelect.value = state.map;
  }

  async function act(work, button) {
    if (button) button.disabled = true;
    try { await work(); }
    catch (error) { fail(error); if (button?.isConnected) button.disabled = false; }
  }

  function nameEditor(row, mode) {
    const input = el('input', { type: 'text', className: 'tm-name-input', value: mode === 'keep' ? row.label : row.name, maxLength: 100, spellcheck: false });
    input.setAttribute('aria-label', mode === 'keep' ? 'Name to keep this take as' : 'New name');
    const confirm = async () => {
      const name = input.value.trim();
      if (!name || (mode === 'rename' && name === row.name)) { state.editing = null; render(); return; }
      await act(async () => {
        if (mode === 'keep') await api.keep(row.id, name);
        else await api.rename(row.id, name);
        say(mode === 'keep' ? `Kept as "${name}".` : `Renamed to "${name}".`);
        await load();
      });
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); void confirm(); }
      if (event.key === 'Escape') { event.preventDefault(); state.editing = null; render(); }
    });
    queueMicrotask(() => { input.focus(); input.select(); });
    return el('span', { className: 'tm-edit' }, input,
      el('button', { type: 'button', className: 'primary', textContent: mode === 'keep' ? 'Keep' : 'Rename', onclick: confirm }),
      el('button', { type: 'button', textContent: 'Cancel', onclick: () => { state.editing = null; render(); } }));
  }

  function rowNode(row) {
    const editing = state.editing?.id === row.id ? state.editing.mode : null;
    const confirming = state.confirming === row.id;
    const when = new Date(row.modified);
    const openRow = button => act(async () => {
      if (!canOpen()) { say('Wait for the current load to finish.'); return; }
      const take = await api.read(row.id);
      dialog.close();
      await open(take.text);
    }, button);
    const name = editing ? nameEditor(row, editing) : el('span', { className: 'tm-name' },
      el('span', { className: 'tm-title', textContent: row.label, title: row.recent ? `Recent take (${row.name})` : row.name }),
      row.recent ? el('span', { className: 'tm-badge', textContent: 'Recent', title: 'Kept automatically with its latest edit; only the newest 12 stay. Keep it to save it for good.' }) : null,
      row.valid === false ? el('span', { className: 'tm-badge tm-bad', textContent: 'Unreadable', title: 'This file is not a take this version can open.' }) : null);
    const actions = confirming
      ? el('span', { className: 'tm-actions tm-confirm' }, el('span', { textContent: 'Move to Recycle Bin?' }),
          el('button', { type: 'button', className: 'tm-danger', textContent: 'Delete', onclick: event => act(async () => {
            await api.remove(row.id);
            say(`"${row.label}" moved to the Recycle Bin.`);
            state.rows = state.rows.filter(other => other.id !== row.id);
            state.confirming = null;
            render();
          }, event.currentTarget) }),
          el('button', { type: 'button', textContent: 'Cancel', onclick: () => { state.confirming = null; render(); } }))
      : el('span', { className: 'tm-actions' },
          el('button', { type: 'button', className: 'primary', textContent: 'Open', disabled: row.valid === false, onclick: event => openRow(event.currentTarget) }),
          row.recent
            ? el('button', { type: 'button', textContent: 'Keep', title: 'Save a copy in the take folder for good', onclick: () => { state.editing = { id: row.id, mode: 'keep' }; state.confirming = null; render(); } })
            : el('button', { type: 'button', textContent: 'Rename', onclick: () => { state.editing = { id: row.id, mode: 'rename' }; state.confirming = null; render(); } }),
          el('button', { type: 'button', textContent: 'Show', title: 'Show the file in Explorer', onclick: () => act(() => api.reveal(row.id)) }),
          el('button', { type: 'button', className: 'tm-danger', textContent: 'Delete', title: 'Move to the Recycle Bin', onclick: () => { state.confirming = row.id; state.editing = null; render(); } }));
    const node = el('div', { className: 'tm-row', role: 'listitem' }, name,
      el('span', { className: 'tm-map', textContent: row.mapId ? mapName(row.mapId) : '-' }),
      el('span', { className: 'tm-num', textContent: formatTakeLength(row.seconds) }),
      el('span', { className: 'tm-when', textContent: when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }),
      el('span', { className: 'tm-num', textContent: formatTakeSize(row.size) }),
      actions);
    if (row.recent) node.classList.add('recent');
    node.addEventListener('dblclick', event => {
      if (editing || confirming || row.valid === false || event.target.closest('button, input')) return;
      void openRow();
    });
    return node;
  }

  function render() {
    renderMaps();
    const shown = sortTakes(filterTakes(state.rows, state, mapName), state.sort);
    const total = state.rows.reduce((sum, row) => sum + row.size, 0);
    const saved = state.rows.filter(row => !row.recent).length;
    summary.textContent = state.loading ? 'Reading takes...'
      : `${saved} saved · ${state.rows.length - saved} recent · ${formatTakeSize(total)}`;
    if (state.loading && !state.rows.length) list.replaceChildren(el('p', { className: 'tm-empty', textContent: 'Reading takes...' }));
    else if (!state.rows.length) list.replaceChildren(el('p', { className: 'tm-empty', textContent: 'No takes yet. Record one with F9, then save it from the editor.' }));
    else if (!shown.length) list.replaceChildren(el('p', { className: 'tm-empty', textContent: 'No takes match.' }));
    else list.replaceChildren(...shown.map(rowNode));
    foot.textContent = `${shown.length === state.rows.length ? '' : `Showing ${shown.length} of ${state.rows.length}. `}` +
      `Saved takes live in ${state.folder || 'the take folder'}. Delete moves a take to the Recycle Bin.`;
  }

  search.addEventListener('input', () => { state.query = search.value; render(); });
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && search.value) { event.preventDefault(); event.stopPropagation(); search.value = state.query = ''; render(); }
  });
  mapSelect.onchange = () => { state.map = mapSelect.value; render(); };
  kindSelect.onchange = () => { state.kind = kindSelect.value; render(); };
  sortSelect.onchange = () => { state.sort = sortSelect.value; render(); };
  refreshButton.onclick = () => void load();
  folderButton.onclick = () => act(() => api.openFolder());
  closeButton.onclick = () => dialog.close();
  // Clicking the dimmed backdrop closes it, as Esc does.
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });

  return {
    show() {
      message.textContent = '';
      if (!dialog.open) dialog.showModal();
      search.focus();
      void load();
    },
    close() { if (dialog.open) dialog.close(); },
    get open() { return dialog.open; },
  };
}
