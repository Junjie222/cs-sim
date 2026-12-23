// The replay editor's frame: top-bar menus and the action search, the cameras and moments, the rooms of settings, the panel
// toggles and the timeline's ruler, playhead and lanes. It owns no edit state: every control it adds triggers an
// existing control (by id) or reads what the editor and the app already show.
import { aspectValue, editorLayout, rulerStep } from './editor-layout.mjs';
import { newlyKeyedTracks, normalizeHiddenTracks, soloTrack, storedTracks, TRACK_IDS, trackLayout, withTrack } from './editor-tracks.mjs';
import { openContextMenu } from './context-menu.mjs';
import { createRegistryView } from './editor-registry-view.mjs';
import { placeOf } from './editor-rooms.mjs';
import { createRoomsView } from './editor-rooms-view.mjs';
import { createSeams } from './editor-seams.mjs';
import { fuzzySearch } from './fuzzy-search.mjs';
import { formatTime as formatSeconds } from './timecode.mjs';

const readStore = (name, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(name));
    return value ?? fallback;
  } catch { return fallback; }
};
const writeStore = (name, value) => {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* storage may be unavailable */ }
};

// Labels for the segmented strips built from selects.
const SEGMENT_LABELS = {
  rate: { 0.1: '0.1×', 0.25: '0.25×', 0.5: '0.5×', 1: '1×', 2: '2×', 4: '4×', 8: '8×' },
  'look-letterbox': { 0: 'Off', 1.85: '1.85', 2: '2', 2.39: '2.39' },
  'cam-view': { pov: 'First', free: 'Free', follow: 'Follow', wide: 'Wide' },
};
const CAMERA_NAMES = { pov: 'First person', follow: 'Follow', wide: 'Wide', free: 'Free cam', path: 'Camera path' };

/**
 * Wires the editor's frame. `editor` is the replay editor (undo, redo, setMode, keyboard), `seek` moves the playhead and
 * `jumpToEvent(±1)` steps between highlights, `foldNotes()` answers what the headers of the export page say and `redraw()` asks the app for a fresh frame after the layout
 * changes. Call `update()` whenever the timeline changes.
 */
export function createEditorShell({ $, editor, seek, jumpToEvent, foldNotes = () => ({}), playCineFromHere = () => {}, previewSegment = () => {}, redraw = () => {}, aspect: exportAspect }) {
  const body = document.body;
  const panels = { outliner: true, properties: true, timeline: true, ...readStore('ed-panels', {}) };
  const folds = readStore('ed-folds', {});
  // Panel sizes somebody dragged (editor-seams.mjs); the others follow the window.
  let sizes = readStore('ed-sizes', {});
  let shownSizes = {};
  // The tab of last time; one of the old editor's pages is in one of today's rooms.
  const lastTab = placeOf(readStore('ed-tab', 'camera'))?.room ?? 'camera';
  let tab = '';
  // The room to go back to from the export page.
  let room = lastTab === 'export' ? 'camera' : lastTab;
  let drawerOpen = false;
  let layoutKey = '';
  let rulerKey = '';
  let lastCamera = '';
  let highlightRows = [];
  const cache = new Map();
  const setText = (element, text) => { if (element && element.textContent !== text) element.textContent = text; };
  const setVar = (element, name, value) => {
    const key = `${name}`;
    if (cache.get(element)?.[key] === value) return;
    if (!cache.has(element)) cache.set(element, {});
    cache.get(element)[key] = value;
    element.style.setProperty(name, value);
  };
  const inEditor = () => body.classList.contains('screen-review');

  // ── Tracks: each timeline track (and its outliner list) can be hidden ──
  let registered = null;
  const trackIds = () => [...TRACK_IDS, ...(registered?.laneIds ?? [])];
  const shownIds = () => [...TRACK_IDS, ...(registered?.usedLanes() ?? [])];
  let hiddenTracks = normalizeHiddenTracks(readStore('ed-tracks', null));
  let tracks = trackLayout(hiddenTracks);
  function applyTracks() {
    tracks = trackLayout(hiddenTracks, shownIds());
    registered?.placeLanes(tracks.index);
    body.dataset.edHide = tracks.hidden.join(' ');
    setText($('ed-tracks-hidden'), tracks.hidden.length ? `${tracks.hidden.length} hidden` : '');
    setVar(body, '--ed-lanes', String(tracks.count));
    for (const id of TRACK_IDS) setVar(body, `--ed-i-${id}`, String(tracks.index[id]));
    for (const button of document.querySelectorAll('.ed-lane-eye[data-track]')) button.setAttribute('aria-pressed', String(!hiddenTracks.has(button.dataset.track)));
    layout();
  }
  function setTracks(hidden) {
    hiddenTracks = hidden;
    writeStore('ed-tracks', storedTracks(hiddenTracks, trackIds()));
    applyTracks();
    update();
  }
  const setTrack = (id, visible) => setTracks(withTrack(hiddenTracks, id, visible, trackIds()));
  const soloed = id => !hiddenTracks.has(id) && shownIds().length > 1 && shownIds().every(other => other === id || hiddenTracks.has(other));
  // Right-click on a track's header; Alt and a click on its eye shows that track alone, and again shows all.
  document.querySelector('.ed-lane-heads').addEventListener('contextmenu', event => {
    event.preventDefault();
    const id = event.target.closest?.('.ed-lane-head[data-lane]')?.dataset.lane;
    openContextMenu(event.clientX, event.clientY, [
      ...(id ? [{ label: soloed(id) ? 'Show every track' : 'Show only this track', key: 'Alt+click the eye', run: () => setTracks(soloTrack(hiddenTracks, id, shownIds())) },
        { label: 'Hide this track', run: () => setTrack(id, false) }, null] : []),
      { label: 'Show all tracks', disabled: !tracks.hidden.length, run: () => setTracks(new Set()) },
    ]);
  });

  // A dropdown or slider the mouse just used gives the keyboard back, so the editor's keys work right away.
  let byKeyboard = false;
  document.addEventListener('keydown', () => { byKeyboard = true; }, true);
  document.addEventListener('pointerdown', () => { byKeyboard = false; }, true);
  document.addEventListener('change', event => { if (inEditor() && !byKeyboard && event.target.matches?.('select')) event.target.blur(); });
  document.addEventListener('pointerup', event => { if (inEditor() && event.target.matches?.('input[type=range]')) event.target.blur(); }, true);

  // ── Panels and layout ──
  function layout() {
    const aspect = exportAspect?.() || aspectValue($('video-aspect').value);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const lanes = tracks.count;
    const key = `${width}x${height}|${aspect}|${panels.outliner}${panels.properties}${panels.timeline}|${drawerOpen}|${lanes}|${sizes.left}|${sizes.right}|${sizes.timeline}`;
    if (key === layoutKey) return;
    layoutKey = key;
    const result = editorLayout({ width, height, aspect, lanes, ...panels, sizes });
    shownSizes = result;
    body.dataset.edDensity = result.density;
    body.dataset.edLeft = panels.outliner ? (result.drawer ? (drawerOpen ? 'drawer' : 'off') : 'on') : 'off';
    body.dataset.edRight = panels.properties ? 'on' : 'off';
    body.dataset.edTimeline = panels.timeline ? 'on' : 'off';
    for (const [name, value] of [['--ed-top', result.top], ['--ed-status', result.status], ['--ed-left', result.left],
      ['--ed-right', result.right], ['--ed-timeline', result.timeline], ['--ed-pad', result.pad], ['--ed-head', result.head],
      ['--ed-transport-h', result.transport], ['--ed-ruler-h', result.ruler], ['--ed-lane-h', result.lane]]) setVar(body, name, `${value}px`);
    setVar(body, '--aspect', aspect.toFixed(4));
    for (const [id, on] of [['ed-toggle-left', panels.outliner && (!result.drawer || drawerOpen)], ['ed-toggle-right', panels.properties],
      ['ed-toggle-timeline', panels.timeline]]) $(id).setAttribute('aria-pressed', String(on));
    rulerKey = '';
    // The canvas follows the monitor through the app's ResizeObserver; draw again once the new size has settled.
    redraw();
    setTimeout(redraw, 300);
  }
  function togglePanel(name) {
    if (name === 'outliner' && body.dataset.edDensity === 'tight') {
      drawerOpen = !drawerOpen;
      panels.outliner = true;
    } else panels[name] = !panels[name];
    writeStore('ed-panels', panels);
    layout();
    syncExportButton();
    update();
    if (name === 'properties') pageChanged();
  }
  $('ed-toggle-left').onclick = () => togglePanel('outliner');
  $('ed-toggle-right').onclick = () => togglePanel('properties');
  $('ed-toggle-timeline').onclick = () => togglePanel('timeline');
  window.addEventListener('resize', () => { layout(); update(); });
  createSeams({ parent: body, size: panel => shownSizes[panel],
    resize(panel, px) { sizes = { ...sizes, [panel]: px ?? undefined }; layout(); update(); },
    // What is kept is the size that was shown, not how far past its limit the pointer went.
    keep() {
      for (const panel of ['left', 'right', 'timeline']) if (sizes[panel]) sizes[panel] = shownSizes[panel] || sizes[panel];
      writeStore('ed-sizes', sizes);
    } });
  editor.registry.commands.add({ id: 'panelSizes', label: 'Reset panel sizes', group: 'View', menu: 'view', section: 'panels', keywords: 'layout workspace width',
    run() { sizes = {}; writeStore('ed-sizes', sizes); layout(); update(); }, when: () => Object.values(sizes).some(Boolean) });
  // The tight density's outliner drawer closes on Escape or a click outside it.
  function closeDrawer() {
    drawerOpen = false;
    layout();
  }
  document.addEventListener('pointerdown', event => {
    // Menus, the action search and anything that toggles the outliner handle the drawer themselves.
    if (!drawerOpen || event.target.closest?.('.ed-outliner, #ed-toggle-left, .ed-menu, .ed-palette, [data-proxy=ed-toggle-left]')) return;
    closeDrawer();
  });

  // ── Rooms: four tabs of folds, and the export page that takes their place ──
  const pageListeners = new Set();
  const pageChanged = () => { for (const listener of pageListeners) listener(tab); };
  const rooms = createRoomsView({ $, stored: readStore('ed-room-folds', {}), keep: state => writeStore('ed-room-folds', state), changed: () => { pageChanged(); syncSegments(); } });
  const tabButtons = [...document.querySelectorAll('.ed-tabs [role=tab]')];
  const pagesHost = document.querySelector('.ed-pages');
  const scrolled = {};
  function showTab(id, { focus = false } = {}) {
    const next = placeOf(id)?.room;
    if (!next) return;
    const changed = next !== tab;
    if (changed && tab) scrolled[tab] = pagesHost.scrollTop;
    tab = next;
    if (tab !== 'export') { room = tab; writeStore('ed-tab', tab); }
    document.querySelector('.inspector').classList.toggle('is-export', tab === 'export');
    for (const button of tabButtons) {
      const chosen = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(chosen));
      button.tabIndex = chosen ? 0 : -1;
      if (chosen && focus) button.focus();
    }
    for (const page of document.querySelectorAll('.ed-page')) {
      const shown = page.dataset.page === tab;
      page.hidden = !shown;
      if (shown && changed) {
        page.classList.remove('ed-page-in');
        void page.offsetWidth;
        page.classList.add('ed-page-in');
        pagesHost.scrollTop = scrolled[tab] ?? 0;
      }
    }
    placeTabPlate();
    syncExportButton();
    if (changed) pageChanged();
  }
  function placeTabPlate() {
    const chosen = tabButtons.find(button => button.dataset.tab === tab);
    const plate = document.querySelector('.ed-tab-plate');
    if (!chosen || !plate || !chosen.offsetWidth) return;
    plate.style.width = `${chosen.offsetWidth}px`;
    plate.style.transform = `translateX(${chosen.offsetLeft}px)`;
  }
  for (const button of tabButtons) {
    button.addEventListener('click', () => showTab(button.dataset.tab));
    button.addEventListener('keydown', event => {
      const step = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      const at = tabButtons.findIndex(other => other.dataset.tab === tab);
      showTab(tabButtons[(at + step + tabButtons.length) % tabButtons.length].dataset.tab, { focus: true });
    });
  }
  new ResizeObserver(placeTabPlate).observe(document.querySelector('.ed-tabs'));
  /** Opens a room, or the fold or section of that name in it. */
  function openPage(id) {
    if (!panels.properties) togglePanel('properties');
    const place = placeOf(id);
    if (!place) return;
    const found = rooms.open(id);
    showTab(place.room);
    found?.node?.scrollIntoView({ block: 'nearest' });
  }
  /** Shows a control the search found: its fold opens and its row lights up for a moment. */
  function reveal({ row, fold }) {
    // The keyboard goes to the setting, not back to where the search was opened from.
    paletteOpener = null;
    openPage(fold);
    row.closest('.ed-more')?.setAttribute('open', '');
    row.scrollIntoView({ block: 'center' });
    row.classList.remove('ed-flash');
    void row.offsetWidth;
    row.classList.add('ed-flash');
    row.addEventListener('animationend', () => row.classList.remove('ed-flash'), { once: true });
    row.querySelector('input, select, button:not(.ed-diamond)')?.focus({ preventScroll: true });
  }
  const exporting = () => panels.properties && tab === 'export';
  function syncExportButton() { $('ed-export').setAttribute('aria-pressed', String(exporting())); }
  function toggleExport() { if (exporting()) showTab(room); else openPage('export'); update(); }
  $('ed-export').onclick = toggleExport;
  $('ed-export-back').onclick = () => { showTab(room); update(); };
  editor.registry.commands.add({ id: 'exportPage', label: 'Export: make the video', group: 'Export', keys: ['Ctrl+KeyE'], menu: 'file', section: 'export', keywords: 'render save video mp4', run: toggleExport });

  // ── The folds of the left side ──
  for (const section of document.querySelectorAll('.ed-ol-section[data-fold]')) {
    const name = section.dataset.fold;
    if (typeof folds[name] === 'boolean') section.open = folds[name];
    section.addEventListener('toggle', () => { folds[name] = section.open; writeStore('ed-folds', folds); });
  }

  // ── Segmented strips: one button per option of a select, which stays the source of truth ──
  const segments = [...document.querySelectorAll('.ed-seg[data-seg-for]')].map(strip => {
    const select = $(strip.dataset.segFor);
    const labels = SEGMENT_LABELS[select.id] ?? {};
    const plate = Object.assign(document.createElement('i'), { className: 'ed-seg-plate' });
    plate.setAttribute('aria-hidden', 'true');
    const buttons = [...select.options].map(option => {
      const button = Object.assign(document.createElement('button'), { type: 'button',
        textContent: labels[option.value] ?? option.textContent, title: option.textContent });
      button.dataset.value = option.value;
      button.setAttribute('role', 'radio');
      button.onclick = () => {
        // The camera path is the free cam keyed, so the strip shows Free while it plays: pressing Free leaves the path.
        const leavesPath = select.id === 'cam-view' && option.value === 'free' && $('camera').value === 'path';
        if (select.disabled || (select.value === option.value && !leavesPath)) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        syncSegments();
      };
      return button;
    });
    strip.replaceChildren(plate, ...buttons);
    select.addEventListener('change', () => syncSegments());
    return { strip, select, buttons, plate };
  });
  function positionSegment({ plate, chosen }) {
    if (chosen?.offsetWidth) {
      plate.style.width = `${chosen.offsetWidth}px`;
      plate.style.transform = `translateX(${chosen.offsetLeft}px)`;
      plate.hidden = false;
    } else plate.hidden = !chosen;
  }
  const segmentResize = new ResizeObserver(entries => {
    for (const entry of entries) positionSegment(segments.find(segment => segment.strip === entry.target));
  });
  for (const { strip } of segments) segmentResize.observe(strip);
  function syncSegments() {
    for (const segment of segments) {
      const { strip, select, buttons } = segment;
      if (segment.value === select.value && segment.disabled === select.disabled) continue;
      segment.value = select.value;
      segment.disabled = select.disabled;
      segment.chosen = null;
      for (const button of buttons) {
        const on = button.dataset.value === segment.value;
        if (on) segment.chosen = button;
        button.setAttribute('aria-checked', String(on));
        button.disabled = select.disabled;
      }
      strip.classList.toggle('is-disabled', select.disabled);
      positionSegment(segment);
    }
  }

  // ── Range rows show how far along each slider is ──
  function syncRanges() {
    for (const input of document.querySelectorAll('.inspector input[type=range]')) {
      const min = Number(input.min) || 0;
      const max = Number(input.max) || 1;
      const fill = max > min ? (input.valueAsNumber - min) / (max - min) : 0;
      setVar(input, '--ed-fill', Math.min(1, Math.max(0, fill)).toFixed(4));
    }
  }
  document.addEventListener('input', event => { if (event.target.type === 'range') syncRanges(); }, true);

  // ── Proxies: menu items, outliner buttons and palette rows trigger the real controls ──
  function targetOf(item) {
    if (item.dataset.proxy) return $(item.dataset.proxy);
    if (item.dataset.set) return $(item.dataset.set.split(':')[0]);
    if (item.dataset.camera) return $('camera');
    return null;
  }
  function itemState(item) {
    const target = targetOf(item);
    let disabled = Boolean(target?.disabled);
    let hidden = Boolean(target?.hidden);
    let checked = null;
    if (item.dataset.proxy && target) {
      if (target.type === 'checkbox') checked = target.checked;
      else if (target.hasAttribute('aria-pressed')) checked = target.getAttribute('aria-pressed') === 'true';
    } else if (item.dataset.set) {
      checked = target.value === item.dataset.set.split(':')[1];
    } else if (item.dataset.camera) {
      checked = target.value === item.dataset.camera;
    } else if (item.dataset.tab) {
      checked = tab === item.dataset.tab;
      disabled = false;
    } else if (item.dataset.track) {
      checked = !hiddenTracks.has(item.dataset.track);
      disabled = false;
    } else if (item.dataset.action) {
      disabled = $('play').disabled;
    } else if (item.dataset.command) {
      const command = registered?.command(item.dataset.command);
      disabled = $('play').disabled || command?.when?.() === false;
      if (command?.checked) checked = Boolean(command.checked());
    }
    if (item.id) {
      // A real control in a menu (Load take, Back to sandbox, Main menu) keeps its own state.
      disabled = item.disabled;
      hidden = item.hidden;
    }
    return { disabled, hidden, checked };
  }
  function syncItem(item) {
    if (item.id) return;
    const { disabled, hidden, checked } = itemState(item);
    item.disabled = disabled;
    item.hidden = hidden;
    if (checked !== null && item.getAttribute('role')?.startsWith('menuitem')) item.setAttribute('aria-checked', String(checked));
  }
  function runItem(item, alt = false) {
    if (item.dataset.proxy) {
      const target = $(item.dataset.proxy);
      if (target && !target.disabled) target.click();
    } else if (item.dataset.set) {
      const [id, value] = item.dataset.set.split(':');
      const select = $(id);
      if (!select.disabled && select.value !== value) {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        syncSegments();
      }
    } else if (item.dataset.camera) {
      if (!$('camera').disabled) { if (item.dataset.camera === 'path') editor.watchFilm(); else editor.setMode(item.dataset.camera); }
      update();
    } else if (item.dataset.tab) {
      openPage(item.dataset.tab);
    } else if (item.dataset.track) {
      const { track } = item.dataset;
      if (alt && item.classList.contains('ed-lane-eye')) setTracks(soloTrack(hiddenTracks, track, shownIds()));
      else setTrack(track, hiddenTracks.has(track));
    } else if (item.dataset.command) {
      if (!$('play').disabled) editor.keyboard.run(item.dataset.command);
    } else if (item.dataset.action === 'highlight-prev' || item.dataset.action === 'highlight-next') {
      if (!$('play').disabled) jumpToEvent(item.dataset.action === 'highlight-next' ? 1 : -1);
    } else if (item.dataset.action === 'cine-here') {
      if (!$('play').disabled) playCineFromHere();
    } else if (item.dataset.action === 'preview-segment') {
      if (!$('play').disabled) previewSegment();
    }
  }
  document.addEventListener('click', event => {
    const menuItem = event.target.closest?.('.ed-menu .ed-menu-item');
    const item = event.target.closest?.('[data-proxy], [data-set], [data-camera], [data-tab]:not([role=tab]), [data-action], [data-track], [data-command]');
    if (item && !item.closest('.ed-seg')) {
      // A button inside a section header must not fold the section.
      if (item.closest('summary')) event.preventDefault();
      runItem(item, event.altKey);
    }
    const menu = menuItem?.closest('.ed-menu');
    if (menu?.matches(':popover-open')) menu.hidePopover();
    if (item || menuItem) update();
  });

  // ── Menus ──
  const menuButtons = [...document.querySelectorAll('.ed-menu-button')];
  const menus = menuButtons.map(button => $(button.dataset.menu));
  let menuByKeyboard = false;
  for (const [index, menu] of menus.entries()) {
    const button = menuButtons[index];
    menu.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return;
      const rect = button.getBoundingClientRect();
      menu.style.left = `${Math.round(rect.left)}px`;
      menu.style.top = `${Math.round(rect.bottom + 3)}px`;
      for (const item of menu.querySelectorAll('.ed-menu-item')) syncItem(item);
    });
    menu.addEventListener('toggle', event => {
      button.classList.toggle('is-open', event.newState === 'open');
      if (event.newState === 'open' && menuByKeyboard) menu.querySelector('.ed-menu-item:not(:disabled):not([hidden])')?.focus();
      if (event.newState === 'closed' && menu.contains(document.activeElement)) button.focus();
      menuByKeyboard = false;
    });
    button.addEventListener('keydown', event => {
      if (['Enter', 'Space', 'ArrowDown'].includes(event.code)) menuByKeyboard = true;
      if (event.code === 'ArrowDown' && !menu.matches(':popover-open')) {
        event.preventDefault();
        menu.showPopover();
      }
    });
    // Menu-bar behaviour: with one menu open, pointing at another opens that one instead.
    button.addEventListener('pointerenter', () => {
      if (menus.some(other => other !== menu && other.matches(':popover-open'))) menu.showPopover();
    });
    menu.addEventListener('keydown', event => {
      const items = [...menu.querySelectorAll('.ed-menu-item:not(:disabled):not([hidden])')];
      const at = items.indexOf(document.activeElement);
      if (event.code === 'ArrowDown' || event.code === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const step = event.code === 'ArrowDown' ? 1 : -1;
        items[(at + step + items.length) % items.length]?.focus();
      } else if (event.code === 'ArrowRight' || event.code === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        const next = menus[(index + (event.code === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length];
        menuByKeyboard = true;
        next.showPopover();
      } else if (event.code === 'Tab') {
        event.preventDefault();
        const step = event.shiftKey ? -1 : 1;
        items[(at + step + items.length) % items.length]?.focus();
      }
    });
  }

  // The Tracks menu opens upward from the timeline's header.
  const tracksMenu = $('ed-menu-tracks');
  tracksMenu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const rect = $('ed-tracks-button').getBoundingClientRect();
    tracksMenu.style.left = `${Math.round(rect.left)}px`;
    tracksMenu.style.top = 'auto';
    tracksMenu.style.bottom = `${Math.round(window.innerHeight - rect.top + 3)}px`;
    for (const item of tracksMenu.querySelectorAll('.ed-menu-item')) syncItem(item);
  });

  // ── Action search ──
  const palette = $('ed-palette');
  const paletteInput = $('ed-palette-input');
  const paletteList = $('ed-palette-list');
  let paletteRows = [];
  let paletteChoice = 0;
  let paletteOpener = null;
  // Things of the moment that are found by their name (saved views): functions that answer { label, group, words, key, item: { disabled, click() } }.
  const searchRows = new Set();
  const actionItems = () => [...menus, $('ed-palette-extra')].flatMap(menu => [...menu.querySelectorAll('.ed-menu-item')].map(item => ({
    item, group: item.dataset.group ?? menu.getAttribute('aria-label'), words: item.dataset.words ?? '',
    label: [...item.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim(),
    key: item.querySelector('kbd')?.textContent ?? '',
  })));
  function renderPalette() {
    const rows = actionItems().filter(row => {
      syncItem(row.item);
      return !row.item.hidden;
    });
    for (const more of searchRows) rows.push(...more());
    // The settings themselves, once something is typed: a list of all of them would bury the actions.
    if (paletteInput.value.trim()) rows.push(...rooms.controls().map(found => ({ label: found.label, group: found.group, words: 'setting', key: '', item: { disabled: false, click: () => reveal(found) } })));
    paletteRows = fuzzySearch(paletteInput.value, rows, row => ({ label: row.label, extra: `${row.group} ${row.words}` }));
    paletteChoice = Math.min(paletteChoice, Math.max(0, paletteRows.length - 1));
    paletteList.replaceChildren(...paletteRows.map((row, index) => {
      const option = document.createElement('div');
      option.className = 'ed-palette-row';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === paletteChoice));
      option.setAttribute('aria-disabled', String(row.item.disabled));
      option.append(Object.assign(document.createElement('span'), { className: 'ed-palette-label', textContent: row.label }),
        Object.assign(document.createElement('span'), { className: 'ed-palette-group', textContent: row.group }));
      if (row.key) option.append(Object.assign(document.createElement('kbd'), { textContent: row.key }));
      option.onpointermove = () => { if (paletteChoice !== index) { paletteChoice = index; markChoice(); } };
      option.onclick = () => runPalette(index);
      return option;
    }));
    if (!paletteRows.length) {
      paletteList.append(Object.assign(document.createElement('p'), { className: 'ed-palette-empty', textContent: 'No action matches.' }));
    }
  }
  function markChoice() {
    for (const [index, option] of [...paletteList.children].entries()) {
      option.setAttribute('aria-selected', String(index === paletteChoice));
      if (index === paletteChoice) option.scrollIntoView({ block: 'nearest' });
    }
  }
  function runPalette(index) {
    const row = paletteRows[index];
    if (!row || row.item.disabled) return;
    palette.close();
    row.item.click();
  }
  function openPalette() {
    if (palette.open || !inEditor()) return;
    for (const menu of menus) if (menu.matches(':popover-open')) menu.hidePopover();
    paletteOpener = document.activeElement;
    paletteInput.value = '';
    paletteChoice = 0;
    renderPalette();
    palette.showModal();
    paletteInput.focus();
  }
  palette.addEventListener('close', () => { if (paletteOpener?.isConnected) paletteOpener.focus?.(); paletteOpener = null; });
  palette.addEventListener('click', event => { if (event.target === palette) palette.close(); });
  paletteInput.addEventListener('input', () => { paletteChoice = 0; renderPalette(); });
  paletteInput.addEventListener('keydown', event => {
    if (event.code === 'ArrowDown' || event.code === 'ArrowUp') {
      event.preventDefault();
      if (!paletteRows.length) return;
      paletteChoice = (paletteChoice + (event.code === 'ArrowDown' ? 1 : -1) + paletteRows.length) % paletteRows.length;
      markChoice();
    } else if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      event.preventDefault();
      runPalette(paletteChoice);
    }
  });
  $('ed-search').onclick = openPalette;

  // ── Keys ── (editor-keyboard.mjs decides what a press does; these are the shell's commands)
  editor.keyboard.handle({
    search: openPalette,
    // Ctrl+S saves the take with its edit.
    save: () => { if (!$('review-save').disabled) $('review-save').click(); },
    help: () => $('ed-menu-help').togglePopover(),
    closeDrawer,
  });
  editor.keyboard.provide({ drawer: () => drawerOpen });

  // ── Undo and redo ── (the buttons name the step they would take back or put back)
  const setTitle = (element, title) => { if (element.title !== title) element.title = title; };
  $('ed-undo').onclick = () => { editor.undo(); update(); };
  $('ed-redo').onclick = () => { editor.redo(); update(); };

  // ── Outliner camera rows mirror the camera select ──
  for (const row of document.querySelectorAll('.ed-cam-row')) row.setAttribute('aria-pressed', 'false');
  $('camera').addEventListener('change', () => update());

  // ── Highlights: one row per movement event, built when a take loads. Kills are in the rows for the jumps and the snapping, and
  // in the list of moments (moments-panel.mjs), so they are not listed twice. ──
  function setHighlights(rows) {
    highlightRows = rows;
    const list = $('ed-highlights');
    const listed = rows.filter(row => !row.type.startsWith('kill'));
    list.replaceChildren(...listed.map(row => {
      const item = document.createElement('li');
      const button = Object.assign(document.createElement('button'), { type: 'button', className: `ed-ol-row ed-hl ed-hl-${row.type}`,
        title: `Go to ${formatSeconds(row.t)}` });
      button.append(Object.assign(document.createElement('i'), { className: 'ed-hl-glyph' }),
        Object.assign(document.createElement('span'), { className: 'ed-hl-name', textContent: row.label }),
        Object.assign(document.createElement('span'), { className: 'ed-ol-time', textContent: formatSeconds(row.t) }));
      button.onclick = () => seek(row.t);
      item.append(button);
      return item;
    }));
    const kills = rows.length - listed.length;
    setText($('ed-kill-count'), kills ? String(kills) : '');
    setText($('ed-highlight-count'), listed.length ? String(listed.length) : '');
    rulerKey = '';
  }

  // ── Ruler: labelled ticks spaced for the timeline's width ──
  let timelineWidth = 0;
  function refreshRuler(duration) {
    const ruler = $('ed-ruler');
    const width = timelineWidth;
    const key = `${duration}|${width}`;
    if (key === rulerKey) return;
    rulerKey = key;
    if (!(duration > 0) || !(width > 0)) {
      ruler.replaceChildren();
      return;
    }
    const { major, minor } = rulerStep(width / duration);
    setVar(ruler, '--ed-major', `${(width * major / duration).toFixed(3)}px`);
    setVar(ruler, '--ed-minor', `${(width * minor / duration).toFixed(3)}px`);
    const labels = [];
    for (let i = 0, t = 0; t <= duration + 1e-6 && labels.length < 2000; t = ++i * major) {
      const label = document.createElement('span');
      label.textContent = major < 1 ? `${t.toFixed(major === 0.5 || major === 0.1 ? 1 : 2)} s` : t >= 60 && major >= 60 ? `${Math.round(t / 60)} min` : `${Math.round(t)} s`;
      label.style.left = `${(100 * t / duration).toFixed(4)}%`;
      labels.push(label);
    }
    ruler.replaceChildren(...labels);
  }
  // Reading clientWidth after moving the playhead forced layout of the whole editor every refresh.
  // The ruler, path and seek markers all use the same usable width, excluding the track gutters.
  new ResizeObserver(([entry]) => {
    timelineWidth = entry.contentRect.width;
    update();
  }).observe($('timeline'));

  // ── Timeline zoom: the wheel over the timeline zooms around the pointer (the toolbar's - / + / Fit too), Shift+wheel or a
  // sideways swipe pans a zoomed timeline, and playback keeps the playhead in view. The track area is `--ed-zoom` times the column wide and everything on it is placed in % of its width, so the
  // marks, keys, handles and ruler follow (the ruler picks finer steps from the wider width it measures).
  const trackCol = document.querySelector('.ed-track-col');
  const TIMELINE_ZOOM = { min: 1, max: 64, step: 1.25 };
  let timelineZoom = 1;
  let trackColWidth = 0;
  new ResizeObserver(([entry]) => { trackColWidth = entry.contentRect.width; }).observe(trackCol);
  function setTimelineZoom(next, clientX) {
    const zoom = Math.min(TIMELINE_ZOOM.max, Math.max(TIMELINE_ZOOM.min, next));
    if (Math.abs(zoom - timelineZoom) < 1e-6) return;
    const area = $('timeline');
    const colRect = trackCol.getBoundingClientRect();
    const areaRect = area.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(trackCol).paddingLeft) || 0;
    const x = clientX ?? colRect.left + pad + trackColWidth / 2;
    const at = Math.min(1, Math.max(0, (x - areaRect.left) / Math.max(1, areaRect.width)));
    timelineZoom = zoom;
    setVar(area, '--ed-zoom', String(zoom));
    trackCol.classList.toggle('is-zoomed', zoom > 1);
    setText($('ed-zoom-val'), `${zoom < 10 ? Math.round(zoom * 10) / 10 : Math.round(zoom)}×`);
    $('ed-zoom-out').disabled = $('ed-zoom-fit').disabled = zoom <= TIMELINE_ZOOM.min || !lastTimeline.hasTake;
    $('ed-zoom-in').disabled = zoom >= TIMELINE_ZOOM.max || !lastTimeline.hasTake;
    // Keep the moment under the pointer where it was.
    const width = area.getBoundingClientRect().width;
    trackCol.scrollLeft = zoom > 1 ? at * width - (x - colRect.left - pad) : 0;
  }
  trackCol.addEventListener('wheel', event => {
    if (!inEditor() || !lastTimeline.hasTake) return;
    const sideways = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
    event.preventDefault();
    if (sideways) trackCol.scrollLeft += event.deltaX || event.deltaY;
    else if (event.deltaY) setTimelineZoom(timelineZoom * TIMELINE_ZOOM.step ** -Math.sign(event.deltaY), event.clientX);
  }, { passive: false });
  // The buttons zoom around the playhead.
  const playheadX = () => {
    const rect = $('timeline').getBoundingClientRect();
    const { time, duration } = lastTimeline;
    return rect.left + (duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0) * rect.width;
  };
  $('ed-zoom-in').onclick = () => setTimelineZoom(timelineZoom * 2, playheadX());
  $('ed-zoom-out').onclick = () => setTimelineZoom(timelineZoom / 2, playheadX());
  $('ed-zoom-fit').onclick = () => setTimelineZoom(1);
  // While it plays, a zoomed timeline turns the page when the playhead reaches the edge of the view.
  function followPlayhead(fraction) {
    if (timelineZoom <= 1 || !lastTimeline.playing || !(timelineWidth > 0) || !(trackColWidth > 0)) return;
    const x = fraction * timelineWidth;
    const left = trackCol.scrollLeft;
    if (x < left || x > left + trackColWidth - 8) trackCol.scrollLeft = x - trackColWidth * 0.1;
  }

  // ── Every refresh: what the frame shows of the editor's state ──
  let lastTimeline = { time: 0, duration: 0, trimIn: 0, trimOut: 0, playing: false, hasTake: false };
  function movePlayhead(time) {
    lastTimeline.time = time;
    const { duration, hasTake } = lastTimeline;
    const fraction = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
    setVar($('timeline'), '--ed-t', String(fraction));
    followPlayhead(fraction);
    registered?.tick(time);
    const current = formatSeconds(time);
    for (const item of $('cam-key-list').children) {
      item.classList.toggle('is-current', hasTake && item.firstElementChild?.textContent === current);
    }
  }
  function syncCameraName() {
    const camera = $('camera').value;
    setText($('ed-cam-label').querySelector('.ed-cam-label-name'), camera === 'path' ? editor.pathLabel : CAMERA_NAMES[camera] ?? camera);
  }
  function syncCameraFov() {
    const camera = $('camera').value;
    const fov = camera === 'free' || camera === 'path' ? `${$('cam-fov-val').textContent} field of view` : '';
    setText($('ed-cam-label').querySelector('.ed-cam-label-fov'), fov);
  }
  function update(state = lastTimeline) {
    lastTimeline = state;
    if (!inEditor()) return;
    layout();
    const { time, duration, hasTake } = state;
    const area = $('timeline');
    movePlayhead(time);
    area.classList.toggle('has-take', hasTake);
    refreshRuler(hasTake ? duration : 0);
    if (!hasTake && timelineZoom > 1) setTimelineZoom(1);
    $('ed-zoom-out').disabled = $('ed-zoom-fit').disabled = !hasTake || timelineZoom <= TIMELINE_ZOOM.min;
    $('ed-zoom-in').disabled = !hasTake || timelineZoom >= TIMELINE_ZOOM.max;
    // Cameras: the selected row, the body's camera colour and the label on the picture.
    const camera = $('camera').value;
    // The camera path is the free cam keyed, so the Free cam row stays lit while you look through it, unless the film's cameras have rows.
    const lit = camera === 'path' && !editor.film.others && !editor.film.shots ? 'free' : camera;
    if (`${camera} ${lit}` !== lastCamera) {
      lastCamera = `${camera} ${lit}`;
      body.dataset.edCam = camera;
      for (const row of document.querySelectorAll('.ed-cam-row[data-camera]')) {
        row.setAttribute('aria-pressed', String(row.dataset.camera === lit));
      }
    }
    for (const row of document.querySelectorAll('.ed-cam-row')) row.disabled = $('camera').disabled;
    $('ed-cam-label').hidden = !hasTake;
    syncCameraName();
    syncCameraFov();
    $('ed-undo').disabled = $('ed-redo').disabled = $('play').disabled;
    if (!$('play').disabled) {
      $('ed-undo').disabled = !editor.canUndo;
      $('ed-redo').disabled = !editor.canRedo;
    }
    setTitle($('ed-undo'), editor.undoLabel ? `Undo: ${editor.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)');
    setTitle($('ed-redo'), editor.redoLabel ? `Redo: ${editor.redoLabel} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)');
    // A line in the camera path lane from the first key to the last.
    const lanes = document.querySelector('.ed-lane-bg');
    const lefts = [...$('cam-key-markers').querySelectorAll('.cam-key-marker')].map(mark => parseFloat(mark.style.left)).filter(Number.isFinite);
    const low = Math.min(...lefts);
    const high = Math.max(...lefts);
    const spanned = hasTake && lefts.length > 1;
    setVar(lanes, '--span-a', spanned ? `${(low / 100 * timelineWidth).toFixed(1)}px` : '0px');
    setVar(lanes, '--span-w', spanned ? `${((high - low) / 100 * timelineWidth).toFixed(1)}px` : '0px');
    registered?.syncButtons($('play').disabled);
    rooms.values(editor.film, { view: $('cam-mode-label').textContent, lens: $('cam-fov-val').textContent, preset: $('look-preset-label').textContent, ...foldNotes() });
    syncSegments();
    syncRanges();
  }

  // Going from one of the film's cameras to its shots is no change of view: the label follows at once.
  editor.onView(syncCameraName);
  // A camera key is never put on a track nobody can see: the track it went to comes back.
  editor.onFilm((film, before) => { for (const id of newlyKeyedTracks(before, film)) if (hiddenTracks.has(id)) setTrack(id, true); });
  // What features registered: menu items, pages, panels and lanes.
  registered = createRegistryView({ $, editor, rooms, trackHidden: id => hiddenTracks.has(id),
    lanesChanged() {
      hiddenTracks = normalizeHiddenTracks(readStore('ed-tracks', null), trackIds());
      applyTracks();
      update();
    } });
  hiddenTracks = normalizeHiddenTracks(readStore('ed-tracks', null), trackIds());

  // Edits made by code (presets, undo, loading a take) change values without events: catch up now and then.
  setInterval(() => { if (inEditor() && !document.hidden) update(); }, 300);
  showTab(room);
  applyTracks();
  registered.refresh();

  return { update, movePlayhead, setHighlights, syncCameraFov, syncSegments, showTab, setTimelineZoom, searchRows,
    /** The export's shape changed: the monitor takes it. */
    refreshLayout: () => { if (inEditor()) layout(); },
    /** Shows a room, or the fold or section of that name, opening the panel first when it is closed. */
    openPage,
    /** Whether the fold with that name (or the fold that section is in) is open on screen. */
    showing: id => panels.properties && inEditor() && rooms.showing(id),
    /** The window as it is arranged, and a way to arrange it (workspace-layouts.mjs). What an arrangement leaves out stays. */
    get arrangement() { return { panels: { ...panels }, sizes: { ...sizes }, page: tab, hidden: [...hiddenTracks] }; },
    arrange({ panels: open, sizes: wanted, page, hidden }) {
      Object.assign(panels, open);
      sizes = { ...wanted };
      drawerOpen = false;
      writeStore('ed-panels', panels);
      writeStore('ed-sizes', sizes);
      if (page) showTab(page);
      syncExportButton();
      if (hidden) setTracks(normalizeHiddenTracks({ hidden }, trackIds())); else { layout(); update(); }
      pageChanged();
    },
    /** Shows a track that was hidden, for a feature that has just put something on it. */
    showTrack(id) { if (hiddenTracks.has(id)) setTrack(id, true); },
    /** The room that is open, and `listener(id)` whenever another one is, or a fold opens or closes. */
    get page() { return tab; },
    onPage(listener) { pageListeners.add(listener); return () => pageListeners.delete(listener); },
    get timelineZoom() { return timelineZoom; }, get highlights() { return highlightRows; } };
}
