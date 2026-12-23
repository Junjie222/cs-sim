// The editor's Settings window (Settings > General and Settings > Keys), the shortcut hints beside the controls and the
// Help menu's key list. Everything here is the player's own choice, kept in localStorage.
import { captureAction, keyName, RESERVED } from './editor-keys.mjs';
import { fuzzySearch } from './fuzzy-search.mjs';

export const ACCENTS = [
  ['Amber', '#ffb224'], ['Orange', '#ff7a3d'], ['Rose', '#ff6fb5'], ['Violet', '#a98bff'], ['Blue', '#5b9bff'], ['Cyan', '#3cc8e0'],
];
export const EDITOR_SIZES = [0.75, 0.9, 1, 1.1, 1.25, 1.5];
export const DEFAULT_EDITOR_SETTINGS = Object.freeze({ size: 1, accent: ACCENTS[0][1], label: true, animations: true });

const HEX = /^#[0-9a-f]{6}$/i;

const channels = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
const linear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** Relative luminance of #RRGGBB, 0 (black) to 1 (white). */
export function luminance(hex) {
  const [r, g, b] = channels(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Hue in degrees and saturation 0..1 of #RRGGBB. */
export function hueSaturation(hex) {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const span = max - min;
  if (!span) return { hue: 0, saturation: 0 };
  const hue = max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return { hue: (hue * 60 + 360) % 360, saturation: span / max };
}

/**
 * Whether a colour reads as the editor's accent. Red means record and remove and green means go, so those hues are
 * refused, as are colours too close to the greys or too dark to see on them.
 */
export function checkAccent(value) {
  if (!HEX.test(value)) return { ok: false, note: 'Type a colour as #RRGGBB.' };
  const hex = value.toLowerCase();
  const { hue, saturation } = hueSaturation(hex);
  if (luminance(hex) < 0.12) return { ok: false, note: 'Too dark to read on the editor’s greys.' };
  if (saturation < 0.3) return { ok: false, note: 'Too close to the greys.' };
  if (hue >= 350 || hue <= 12) return { ok: false, note: 'Too close to the red of record and remove.' };
  if (hue >= 95 && hue <= 160) return { ok: false, note: 'Too close to the green of go.' };
  return { ok: true, note: '' };
}

/** The text colour that reads on an accent-coloured plate. */
export const accentInk = hex => luminance(hex) > 0.3 ? '#141414' : '#ffffff';

/** Stored settings merged over the defaults; anything malformed falls back. */
export function normalizeEditorSettings(stored) {
  const value = stored && typeof stored === 'object' ? stored : {};
  return {
    size: EDITOR_SIZES.includes(value.size) ? value.size : DEFAULT_EDITOR_SETTINGS.size,
    accent: typeof value.accent === 'string' && checkAccent(value.accent).ok ? value.accent.toLowerCase() : DEFAULT_EDITOR_SETTINGS.accent,
    label: value.label !== false,
    animations: value.animations !== false,
  };
}

// Which control shows which action's key beside it.
const HINTS = [
  ['[data-proxy="play"]', 'play'], ['#play-cine', 'playCine'], ['[data-proxy="play-cine"]', 'playCine'],
  ['[data-action="cine-here"]', 'playCineHere'],
  ['#cam-toggle', 'filmCamera'], ['[data-proxy="cam-toggle"]', 'filmCamera'],
  ['#cam-key-add', 'addKey'], ['[data-proxy="cam-key-add"]', 'addKey'], ['#cam-key-delete', 'deleteKey'], ['[data-proxy="cam-key-delete"]', 'deleteKey'],
  ['#mark-in', 'markIn'], ['[data-proxy="mark-in"]', 'markIn'], ['#mark-out', 'markOut'], ['[data-proxy="mark-out"]', 'markOut'],
  ['#trim-kills', 'markKills'], ['[data-proxy="trim-kills"]', 'markKills'],
  ['#trim-cine', 'markCine'], ['[data-proxy="trim-cine"]', 'markCine'],
  ['[data-proxy="ed-to-in"]', 'toIn'], ['[data-proxy="ed-to-out"]', 'toOut'],
  ['[data-proxy="ed-step-back"]', 'stepBack'], ['[data-proxy="ed-step-fwd"]', 'stepForward'],
  ['[data-action="highlight-prev"]', 'highlightPrev'], ['[data-action="highlight-next"]', 'highlightNext'],
  ['[data-camera="pov"]', 'cameraPov'], ['[data-camera="follow"]', 'cameraFollow'], ['[data-camera="wide"]', 'cameraWide'],
  ['[data-camera="free"]', 'cameraFree'], ['[data-camera="path"]', 'cameraPath'],
];

const read = () => {
  try { return JSON.parse(localStorage.getItem('ed-settings')); } catch { return null; }
};
const write = value => {
  try { localStorage.setItem('ed-settings', JSON.stringify(value)); } catch { /* storage may be unavailable */ }
};

/** Wires the Settings window and applies the saved editor settings. `keymap` is editor-keys.mjs's, `registry` the editor's. */
export function createEditorSettings({ $, keymap, registry, zoom = factor => window.studio?.setEditorZoom?.(factor) }) {
  const body = document.body;
  const dialog = $('ed-settings');
  let settings = normalizeEditorSettings(read());
  let capturing = null;
  const canZoom = typeof window.studio?.setEditorZoom === 'function';

  // ── Editor settings ──
  function apply() {
    body.style.setProperty('--ed-accent', settings.accent);
    body.style.setProperty('--ed-accent-ink', accentInk(settings.accent));
    body.dataset.edAnimations = settings.animations ? 'on' : 'off';
    body.dataset.edLabel = settings.label ? 'on' : 'off';
    syncZoom();
  }
  let zoomed = 1;
  function syncZoom() {
    const factor = canZoom && body.classList.contains('screen-review') ? settings.size : 1;
    if (factor === zoomed) return;
    zoomed = factor;
    zoom(factor);
  }
  new MutationObserver(syncZoom).observe(body, { attributes: true, attributeFilter: ['class'] });
  function change(values) {
    settings = normalizeEditorSettings({ ...settings, ...values });
    write(settings);
    apply();
    renderEditor();
  }

  const sizeStrip = $('ed-set-size');
  const accentStrip = $('ed-set-accent');
  const accentHex = $('ed-set-accent-hex');
  $('ed-set-size-row').hidden = !canZoom;
  sizeStrip.replaceChildren(...EDITOR_SIZES.map(size => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: `${Math.round(size * 100)}%` });
    button.setAttribute('role', 'radio');
    button.onclick = () => change({ size });
    button.dataset.value = String(size);
    return button;
  }));
  accentStrip.replaceChildren(...ACCENTS.map(([name, hex]) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', title: name });
    button.style.setProperty('--swatch', hex);
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-label', name);
    button.dataset.value = hex;
    button.onclick = () => change({ accent: hex });
    return button;
  }));
  const hexInput = () => {
    const value = accentHex.value.trim().startsWith('#') ? accentHex.value.trim() : `#${accentHex.value.trim()}`;
    const result = checkAccent(value);
    $('ed-set-accent-note').textContent = result.ok || !accentHex.value.trim() ? '' : result.note;
    if (result.ok) change({ accent: value.toLowerCase() });
  };
  accentHex.oninput = hexInput;
  $('ed-set-label').onchange = () => change({ label: $('ed-set-label').checked });
  $('ed-set-anim').onchange = () => change({ animations: $('ed-set-anim').checked });
  function renderEditor() {
    for (const button of sizeStrip.children) button.setAttribute('aria-checked', String(Number(button.dataset.value) === settings.size));
    for (const button of accentStrip.children) button.setAttribute('aria-checked', String(button.dataset.value === settings.accent));
    if (document.activeElement !== accentHex) accentHex.value = ACCENTS.some(([, hex]) => hex === settings.accent) ? '' : settings.accent;
    $('ed-set-label').checked = settings.label;
    $('ed-set-anim').checked = settings.animations;
  }

  // ── Keys ──
  const keyList = $('ed-set-keys');
  const keyFind = Object.assign(document.createElement('input'), { type: 'search', className: 'ed-set-keys-find', placeholder: 'Find an action or a key', spellcheck: false });
  keyFind.setAttribute('aria-label', 'Find an action or a key');
  const keyNote = Object.assign(document.createElement('p'), { className: 'fine-print ed-set-keys-note' });
  keyNote.setAttribute('role', 'status');
  keyList.before(keyFind, keyNote);
  keyFind.addEventListener('input', () => { capturing = null; renderKeys(); });
  /** Gives an action a key and says what had it, or why it cannot be taken. */
  function bind(id, slot, spec) {
    const label = action => keymap.actions.find(row => row.id === action)?.label ?? '';
    const before = spec && keymap.owner(spec);
    keyNote.textContent = '';
    if (!keymap.set(id, slot, spec)) keyNote.textContent = spec && RESERVED.has(spec) ? `${keyName(spec)} belongs to the editor and cannot be changed.` : '';
    else if (before && before !== id) keyNote.textContent = `${keyName(spec)} was "${label(before)}", which ${keymap.keys(before).some(Boolean) ? 'keeps its other key' : 'has no key now'}.`;
    renderKeys();
  }
  /** The actions the search leaves: by name, group or key. */
  function foundActions() {
    const query = keyFind.value.trim();
    if (!query) return null;
    const byKey = keymap.actions.filter(action => keymap.keys(action.id).some(spec => spec && keyName(spec).toLowerCase() === query.toLowerCase()));
    return new Set([...byKey, ...fuzzySearch(query, keymap.actions, action => ({ label: action.label, extra: action.group }))].map(action => action.id));
  }
  function renderKeys() {
    const rows = [];
    const found = foundActions();
    for (const group of keymap.groups) {
      const actions = keymap.actions.filter(item => item.group === group && (!found || found.has(item.id)));
      if (!actions.length) continue;
      const head = Object.assign(document.createElement('div'), { className: 'ed-sec-head' });
      head.append(Object.assign(document.createElement('span'), { textContent: group }));
      rows.push(head);
      for (const action of actions) {
        const row = Object.assign(document.createElement('div'), { className: 'ed-set-key-row' });
        row.append(Object.assign(document.createElement('span'), { className: 'ed-set-key-label', textContent: action.label }));
        const slots = Object.assign(document.createElement('div'), { className: 'ed-set-key-slots' });
        for (const slot of [0, 1]) {
          const spec = keymap.keys(action.id)[slot];
          const waiting = capturing?.id === action.id && capturing.slot === slot;
          const cell = Object.assign(document.createElement('span'), { className: 'ed-set-key-cell' });
          const key = Object.assign(document.createElement('button'), { type: 'button',
            className: `ed-set-key${waiting ? ' is-waiting' : ''}`, textContent: waiting ? 'Press a key or mouse button…' : spec ? keyName(spec) : '—' });
          key.title = `Change ${action.label.toLowerCase()}`;
          key.onclick = () => { capturing = waiting ? null : { id: action.id, slot }; renderKeys(); };
          cell.append(key);
          if (spec) {
            const clear = Object.assign(document.createElement('button'), { type: 'button', className: 'ed-set-key-clear', textContent: '×' });
            clear.title = 'Take this key away';
            clear.setAttribute('aria-label', `Remove ${keyName(spec)} from ${action.label}`);
            clear.onclick = () => { capturing = null; keymap.set(action.id, slot, null); };
            cell.append(clear);
          }
          slots.append(cell);
        }
        const reset = Object.assign(document.createElement('button'), { type: 'button', className: 'ed-set-key-reset', textContent: 'Reset', title: 'Back to its own keys' });
        reset.style.visibility = keymap.isChanged(action.id) ? '' : 'hidden';
        reset.setAttribute('aria-label', `Reset the keys of ${action.label}`);
        reset.onclick = () => { capturing = null; keyNote.textContent = ''; keymap.reset(action.id); };
        slots.append(reset);
        row.append(slots);
        rows.push(row);
      }
    }
    if (!rows.length) rows.push(Object.assign(document.createElement('p'), { className: 'fine-print', textContent: 'No action or key like that.' }));
    keyList.replaceChildren(...rows);
  }
  // A key pressed while a slot waits becomes its binding. This runs first on the window, before anything else can use the key.
  const stopWaiting = () => { if (!capturing) return; capturing = null; renderKeys(); };
  window.addEventListener('keydown', event => {
    if (!capturing || !dialog.open) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const action = captureAction(event);
    if (action.type === 'wait') return;
    const { id, slot } = capturing;
    capturing = null;
    if (action.type === 'cancel') renderKeys();
    else bind(id, slot, action.type === 'clear' ? null : action.spec);
  }, true);
  // The middle and side mouse buttons bind too (left and right click stay clicks).
  window.addEventListener('mousedown', event => {
    if (!capturing || !dialog.open) return;
    const action = captureAction({ button: event.button, shiftKey: event.shiftKey });
    if (action.type !== 'bind') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const { id, slot } = capturing;
    capturing = null;
    bind(id, slot, action.spec);
  }, true);
  // Clicking anywhere but a key, the window closing or the window losing the keyboard gives up the wait too.
  dialog.addEventListener('click', event => { if (!event.target.closest?.('.ed-set-key')) stopWaiting(); });
  window.addEventListener('blur', stopWaiting);
  dialog.addEventListener('cancel', event => { if (capturing) { event.preventDefault(); stopWaiting(); } });
  $('ed-set-keys-reset').onclick = () => { capturing = null; keyNote.textContent = ''; keymap.reset(); };

  // ── The window ──
  function showPage(name) {
    for (const tab of dialog.querySelectorAll('[data-settings-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.settingsTab === name));
    for (const page of dialog.querySelectorAll('[data-settings-page]')) page.hidden = page.dataset.settingsPage !== name;
  }
  for (const tab of dialog.querySelectorAll('[data-settings-tab]')) tab.onclick = () => showPage(tab.dataset.settingsTab);
  document.addEventListener('click', event => {
    const item = event.target.closest?.('[data-settings]');
    if (!item) return;
    keyFind.value = keyNote.textContent = '';
    renderEditor();
    renderKeys();
    showPage(item.dataset.settings);
    if (!dialog.open) dialog.showModal();
  });
  $('ed-settings-close').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { capturing = null; });

  // ── Key hints beside the controls, and the Help menu's list ──
  function syncHints() {
    for (const [selector, id] of HINTS) {
      const text = keyName(keymap.keys(id)[0]);
      for (const hint of document.querySelectorAll(`${selector} > kbd, ${selector} kbd`)) {
        if (hint.textContent !== text) hint.textContent = text;
      }
    }
    // Menu items and buttons of registered commands name theirs.
    for (const hint of document.querySelectorAll('[data-command] > kbd')) {
      const text = keyName(keymap.keys(hint.parentElement.dataset.command).find(Boolean));
      if (hint.textContent !== text) hint.textContent = text;
    }
    // The camera rows in the outliner show their number.
    for (const row of document.querySelectorAll('.ed-cam-row[data-camera]')) {
      const id = { pov: 'cameraPov', free: 'cameraFree', follow: 'cameraFollow', wide: 'cameraWide', path: 'cameraPath' }[row.dataset.camera];
      const hint = row.querySelector('.ed-cam-key');
      if (id && hint) hint.textContent = keyName(keymap.keys(id)[0]);
    }
    const list = $('ed-help-keys');
    const rows = [];
    for (const action of keymap.actions) {
      const keys = keymap.keys(action.id).filter(Boolean);
      if (!keys.length) continue;
      const term = document.createElement('dt');
      keys.forEach((spec, index) => {
        if (index) term.append(' ');
        term.append(Object.assign(document.createElement('kbd'), { textContent: keyName(spec) }));
      });
      rows.push(term, Object.assign(document.createElement('dd'), { textContent: action.label }));
    }
    for (const [chord, text] of [['Ctrl+Z', 'Undo (Ctrl+Shift+Z redoes)'], ['Ctrl+S', 'Save the take with its edit'], ['Ctrl+K', 'Search actions'],
      ['Ctrl+Space', 'Preview the selected camera keys'],
      ['F1', 'This list'], ['Shift / Alt', 'Fly fast / slow'], ['Space / Ctrl', 'Fly up / down']]) {
      rows.push(Object.assign(document.createElement('dt'), { innerHTML: `<kbd>${chord}</kbd>` }), Object.assign(document.createElement('dd'), { textContent: text }));
    }
    list.replaceChildren(...rows);
  }
  keymap.onChange(() => { syncHints(); if (dialog.open) renderKeys(); });
  registry?.onAdd(() => queueMicrotask(syncHints));

  apply();
  renderEditor();
  renderKeys();
  syncHints();
  return { get settings() { return settings; }, syncHints };
}
