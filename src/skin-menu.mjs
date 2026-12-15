// Full-screen weapon finish picker.
//
// The module owns its whole look with a scoped style block, every selector of which is under
// `.skin-menu`, so it renders correctly in the Electron and Tauri shells without any rule from
// styles.css. The shell allows an inline <style> where its CSP permits one; the live Electron
// shell ships `style-src 'self'`, so there it adopts a constructable stylesheet instead. It
// deliberately has no imports: the caller supplies the finish records and receives picks and
// closes through callbacks.
//
// Finish records are read permissively so the picker can sit in front of the finish library, the
// glove library or a test fixture without a translation layer:
//   { id, name, previewUrl, swatchUrl }          previewUrl wins for grid thumbnails
//   { id, name, image }                          legacy preferred shape
//   { id, label, thumbnail: { src } }            common aliases
//   { id, name, previewColorTexture }            glove-skin records
//   { id, name, kind: 'stock', iconUrl }         Default tile (silhouette or DEFAULT card)
// `selectedId` is compared as a string, so numeric slot ids work as well as paint-kit keys.

const STYLE = `
.skin-menu,
.skin-menu * {
  box-sizing: border-box;
}
.skin-menu {
  --skin-menu-ink: #eceef1;
  --skin-menu-muted: #9aa1aa;
  --skin-menu-faint: #707883;
  --skin-menu-line: rgba(236, 238, 241, 0.1);
  --skin-menu-line-hi: rgba(236, 238, 241, 0.24);
  --skin-menu-accent: #7db8ff;
  --skin-menu-surface: #171b20;
  --skin-menu-surface-hi: #20252c;
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: stretch;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background:
    radial-gradient(120% 80% at 50% 0%, rgba(52, 68, 86, 0.28), transparent 62%),
    rgba(8, 10, 13, 0.94);
  color: var(--skin-menu-ink);
  font-family: 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.skin-menu[hidden] {
  display: none !important;
}
.skin-menu:focus {
  outline: none;
}
.skin-menu [hidden] {
  display: none !important;
}
.skin-menu-shell {
  display: flex;
  flex-direction: column;
  width: min(1160px, 100%);
  height: 100%;
  min-height: 0;
  padding: clamp(20px, 3.2vh, 36px) clamp(20px, 3.6vw, 48px) clamp(16px, 2.4vh, 28px);
}
.skin-menu-header {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 0 0 clamp(16px, 2.4vh, 24px);
  border-bottom: 1px solid var(--skin-menu-line);
}
.skin-menu-heading {
  min-width: 0;
}
.skin-menu-eyebrow {
  margin: 0 0 8px;
  color: var(--skin-menu-faint);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.skin-menu-title {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--skin-menu-ink);
  font-family: Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif;
  font-size: clamp(28px, 3vw, 38px);
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.05;
}
.skin-menu-count {
  margin: 9px 0 0;
  color: var(--skin-menu-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.skin-menu-close {
  flex: 0 0 auto;
  min-height: 34px;
  padding: 0 15px;
  border: 1px solid var(--skin-menu-line);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.03);
  color: var(--skin-menu-muted);
  font: 500 12px/1.2 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}
.skin-menu-close:hover {
  border-color: var(--skin-menu-line-hi);
  background: var(--skin-menu-surface-hi);
  color: var(--skin-menu-ink);
}
.skin-menu-close:focus-visible {
  outline: 2px solid var(--skin-menu-accent);
  outline-offset: 2px;
}
.skin-menu-grid {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  align-content: start;
  gap: clamp(12px, 1.6vw, 20px);
  min-height: 0;
  overflow-y: auto;
  padding: clamp(18px, 2.8vh, 28px) 4px 40px;
  scrollbar-color: rgba(236, 238, 241, 0.22) transparent;
  scrollbar-width: thin;
}
.skin-menu-grid[hidden] {
  display: none !important;
}
.skin-menu-grid::-webkit-scrollbar {
  width: 10px;
}
.skin-menu-grid::-webkit-scrollbar-track {
  background: transparent;
}
.skin-menu-grid::-webkit-scrollbar-thumb {
  border: 3px solid transparent;
  border-radius: 8px;
  background: rgba(236, 238, 241, 0.22);
  background-clip: content-box;
}
.skin-menu-swatch {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  appearance: none;
}
/* styles.css paints every pressed button with the app accent. The swatch is a
   transparent tile whose ring lives on the frame, so keep that host rule out. */
.skin-menu .skin-menu-swatch,
.skin-menu .skin-menu-swatch:hover:not(:disabled),
.skin-menu .skin-menu-swatch[aria-selected="true"] {
  border-color: transparent;
  background: transparent;
  color: inherit;
}
.skin-menu-swatch:focus-visible {
  outline: 2px solid var(--skin-menu-accent);
  outline-offset: 4px;
}
.skin-menu-swatch-frame {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 1 / 1;
  overflow: hidden;
  border-radius: 6px;
  background: linear-gradient(145deg, var(--skin-menu-swatch-color, var(--skin-menu-surface-hi)), var(--skin-menu-surface));
  box-shadow: inset 0 0 0 1px var(--skin-menu-line);
  transition: box-shadow 0.16s ease, transform 0.16s ease;
}
.skin-menu-swatch:hover .skin-menu-swatch-frame {
  transform: translateY(-2px);
  box-shadow: inset 0 0 0 1px var(--skin-menu-line-hi), 0 10px 26px rgba(0, 0, 0, 0.35);
}
.skin-menu-swatch.is-selected .skin-menu-swatch-frame {
  box-shadow: 0 0 0 2px var(--skin-menu-accent), 0 10px 26px rgba(0, 0, 0, 0.3);
}
.skin-menu-swatch-image {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.skin-menu-swatch-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: linear-gradient(145deg, var(--skin-menu-swatch-color, var(--skin-menu-surface-hi)), var(--skin-menu-surface));
  color: var(--skin-menu-faint);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-align: center;
  text-transform: uppercase;
}
/* Stock/default option: a quiet neutral plate with the weapon silhouette when supplied,
   and a tracked DEFAULT wordmark so it never reads as a missing preview. */
.skin-menu-swatch.is-default .skin-menu-swatch-frame {
  background:
    radial-gradient(110% 82% at 50% 0%, rgba(236, 238, 241, 0.075), transparent 64%),
    linear-gradient(155deg, var(--skin-menu-surface-hi), var(--skin-menu-surface));
}
.skin-menu-default-card {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 16px;
  color: var(--skin-menu-muted);
  text-align: center;
  transition: color 0.16s ease;
}
.skin-menu-swatch:hover .skin-menu-default-card,
.skin-menu-swatch.is-selected .skin-menu-default-card {
  color: var(--skin-menu-ink);
}
.skin-menu-default-icon {
  display: block;
  width: 62%;
  max-height: 38%;
  object-fit: contain;
  opacity: 0.78;
  transition: opacity 0.16s ease;
}
.skin-menu-swatch:hover .skin-menu-default-icon,
.skin-menu-swatch.is-selected .skin-menu-default-icon {
  opacity: 1;
}
.skin-menu-default-word {
  position: relative;
  padding-left: 0.2em;
  font-family: Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.2em;
  line-height: 1;
  text-transform: uppercase;
}
.skin-menu-default-word::after {
  position: absolute;
  left: 50%;
  bottom: -11px;
  width: 18px;
  height: 1px;
  margin-left: -9px;
  background: currentColor;
  opacity: 0.38;
  content: '';
}
.skin-menu-swatch-name {
  display: -webkit-box;
  overflow: hidden;
  min-height: 2.6em;
  overflow-wrap: anywhere;
  color: var(--skin-menu-muted);
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.3;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.skin-menu-swatch.is-selected .skin-menu-swatch-name {
  color: var(--skin-menu-ink);
}
.skin-menu-empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px;
  text-align: center;
}
.skin-menu-empty[hidden] {
  display: none !important;
}
.skin-menu-empty-title {
  margin: 0;
  color: var(--skin-menu-ink);
  font-family: Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif;
  font-size: 18px;
  font-weight: 600;
}
.skin-menu-empty-note {
  max-width: 36ch;
  margin: 0;
  color: var(--skin-menu-muted);
  font-size: 12.5px;
  line-height: 1.5;
}
@media (prefers-reduced-motion: reduce) {
  .skin-menu-close,
  .skin-menu-swatch-frame,
  .skin-menu-default-card,
  .skin-menu-default-icon {
    transition: none;
  }
  .skin-menu-swatch:hover .skin-menu-swatch-frame,
  .skin-menu-swatch.is-selected .skin-menu-swatch-frame {
    transform: none;
  }
}
`;

const ADOPTED_SHEETS = new WeakMap();
let menuSequence = 0;
const COLOR_VALUE = /^(?:#[\da-f]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/]+\)|[a-z]{3,20})$/i;

function inlineStyleAllowed(documentRef) {
  let metas = null;
  try {
    metas = documentRef?.querySelectorAll?.('meta[http-equiv]') ?? null;
  } catch {
    return true;
  }
  if (!metas?.length) return true;
  for (const meta of metas) {
    const header = String(meta.getAttribute?.('http-equiv') ?? meta.httpEquiv ?? '').toLowerCase();
    if (header !== 'content-security-policy') continue;
    const content = String(meta.getAttribute?.('content') ?? meta.content ?? '').toLowerCase();
    const directives = content.split(';').map(part => part.trim()).filter(Boolean);
    const styleSource = directives.find(part => part.startsWith('style-src-elem'))
      ?? directives.find(part => part.startsWith('style-src'))
      ?? directives.find(part => part.startsWith('default-src'));
    if (!styleSource) continue;
    if (!styleSource.split(/\s+/).includes("'unsafe-inline'")) return false;
  }
  return true;
}

function applyStyles(root, doc) {
  if (inlineStyleAllowed(doc)) {
    const style = doc.createElement('style');
    style.setAttribute('data-skin-menu', '');
    style.textContent = STYLE;
    root.append(style);
    return;
  }
  // Electron's index.html ships `style-src 'self'`, which refuses script-injected
  // <style> elements. A constructable sheet is not subject to that rule; adopt it on
  // the picker's document and reuse it for every later instance.
  if (typeof CSSStyleSheet !== 'function') return;
  const scope = root.ownerDocument ?? doc;
  if (!scope || !('adoptedStyleSheets' in scope)) return;
  try {
    let sheet = ADOPTED_SHEETS.get(scope);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(STYLE);
      scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
      ADOPTED_SHEETS.set(scope, sheet);
    }
  } catch {
    // A non-supporting engine can still fall back to the host's stylesheet if one exists.
  }
}

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function finishIdentity(entry, index) {
  if (!entry || typeof entry !== 'object') {
    return asText(entry) || String(index);
  }
  for (const key of ['id', 'finishId', 'skinId', 'key', 'slug']) {
    const value = entry[key];
    if (value != null && value !== '') return value;
  }
  return asText(entry.name) || asText(entry.label) || String(index);
}

function finishLabel(entry, index) {
  if (!entry || typeof entry !== 'object') return asText(entry) || `Finish ${index + 1}`;
  for (const key of ['name', 'label', 'title', 'displayName', 'kitName']) {
    const value = asText(entry[key]);
    if (value) return value;
  }
  return `Finish ${index + 1}`;
}

const PREVIEW_SOURCE_KEYS = [
  'previewUrl',
  'preview',
  'previewImage',
  'previewImageUrl',
  'previewColorTexture',
];
const IMAGE_SOURCE_KEYS = [
  'image',
  'imageUrl',
  'imageSrc',
  'swatchUrl',
  'swatch',
  'swatchPng',
  'thumbnail',
  'thumbnailUrl',
  'colorUrl',
  'colorPng',
];
const FINISH_SOURCE_KEYS = [...PREVIEW_SOURCE_KEYS, ...IMAGE_SOURCE_KEYS];
const GRID_SOURCE_KEYS = [...FINISH_SOURCE_KEYS, 'icon'];
const ICON_SOURCE_KEYS = ['iconUrl', 'icon'];

function readSource(entry, key) {
  const value = entry[key];
  const direct = asText(value);
  if (direct) return direct;
  if (value && typeof value === 'object') {
    return asText(value.src) || asText(value.url) || asText(value.href);
  }
  return '';
}

function firstSource(entry, keys) {
  if (!entry || typeof entry !== 'object') return '';
  for (const key of keys) {
    const source = readSource(entry, key);
    if (source) return source;
  }
  return '';
}

// Grid images take the 256px preview when the catalogue supplies one; upscaling a 96px
// swatch across a tile is visibly soft. Swatch/color aliases remain the fallback for
// catalogues and glove records that predate previewUrl.
function imageSource(entry) {
  return firstSource(entry, GRID_SOURCE_KEYS);
}

// The designed Default tile can show the weapon silhouette when the caller provides one.
function defaultIconSource(entry) {
  return firstSource(entry, ICON_SOURCE_KEYS);
}

function finishColor(entry) {
  if (!entry || typeof entry !== 'object') return '';
  const firstTint = Array.isArray(entry.colorTints) ? entry.colorTints.find(value => asText(value)) : '';
  for (const value of [entry.swatchColor, entry.color, entry.tint, entry.accent, firstTint]) {
    const text = asText(value);
    if (text && COLOR_VALUE.test(text)) return text;
  }
  return '';
}

// Armory "keep the model as authored" options arrive as `kind: 'stock'`; a prepared catalogue
// may use `kind: 'prepared'`, and a permissive caller may only send `id: 'stock'`. With no
// finish image or tint such an entry is the Default option rather than a finish: when it is
// the only entry a slot has, show the empty state; in a mixed list render it as a designed
// Default tile and report it separately from the finish count.
const PLACEHOLDER_KINDS = new Set(['stock', 'prepared']);

function isPlaceholderFinish(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (finishColor(entry)) return false;
  // `iconUrl`/`icon` only decorate the Default tile; they do not make it a finish thumbnail.
  if (firstSource(entry, FINISH_SOURCE_KEYS)) return false;
  return PLACEHOLDER_KINDS.has(asText(entry.kind).toLowerCase()) ||
    asText(entry.id).toLowerCase() === 'stock';
}

function selectedMatch(id, selectedId) {
  if (selectedId == null) return false;
  return String(id) === String(selectedId);
}

function clearChildren(element) {
  if (typeof element.replaceChildren === 'function') {
    element.replaceChildren();
    return;
  }
  while (element.firstChild) element.removeChild(element.firstChild);
}

function setClassFlag(node, className, enabled) {
  if (node.classList && typeof node.classList.toggle === 'function') {
    node.classList.toggle(className, enabled);
    return;
  }
  const names = new Set(String(node.className ?? '').split(/\s+/).filter(Boolean));
  if (enabled) names.add(className);
  else names.delete(className);
  node.className = [...names].join(' ');
}

function setColorVariable(node, value) {
  if (!node.style || !value) return;
  if (typeof node.style.setProperty === 'function') {
    node.style.setProperty('--skin-menu-swatch-color', value);
    return;
  }
  node.style['--skin-menu-swatch-color'] = value;
}

function focusSafely(target) {
  if (!target || typeof target.focus !== 'function') return;
  try {
    target.focus({ preventScroll: true });
  } catch {
    try { target.focus(); } catch { /* focus is optional */ }
  }
}

/**
 * Builds the full-screen finish picker.
 *
 * `onPick(finish, id, index)` runs after a swatch is chosen; the menu stays open so the user can
 * keep browsing. `onClose()` runs once whenever the open picker closes, whether by Escape, the
 * close button, the dark backdrop or a programmatic `close()`.
 *
 * `element` is detached until the caller mounts it. If it has no parent when `open()` runs, the
 * picker mounts itself on `document.body`, so a host that only wires the callbacks still works.
 *
 * @param {{
 *   onPick?: (finish: unknown, id: unknown, index: number) => void,
 *   onClose?: () => void,
 * }} [callbacks]
 * @returns {{
 *   element: HTMLElement,
 *   open: (state?: { weaponName?: string, finishes?: unknown[], selectedId?: unknown }) => void,
 *   close: () => void,
 * }}
 */
export function createSkinMenu(callbacks = {}) {
  const doc = globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('createSkinMenu needs a DOM document.');
  }
  const onPick = typeof callbacks?.onPick === 'function' ? callbacks.onPick : null;
  const onClose = typeof callbacks?.onClose === 'function' ? callbacks.onClose : null;
  const titleId = `skin-menu-title-${++menuSequence}`;

  const root = doc.createElement('section');
  root.className = 'skin-menu';
  root.hidden = true;
  root.tabIndex = -1;
  // The visible weapon heading is the only accessible name source; an aria-label alongside
  // aria-labelledby is ignored by assistive technology and drifts out of sync with the title.
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', titleId);
  root.setAttribute('data-empty', 'true');

  applyStyles(root, doc);

  const shell = doc.createElement('div');
  shell.className = 'skin-menu-shell';
  const header = doc.createElement('header');
  header.className = 'skin-menu-header';
  const heading = doc.createElement('div');
  heading.className = 'skin-menu-heading';
  const eyebrow = doc.createElement('p');
  eyebrow.className = 'skin-menu-eyebrow';
  eyebrow.textContent = 'Skins';
  const title = doc.createElement('h2');
  title.className = 'skin-menu-title';
  title.id = titleId;
  title.textContent = 'Weapon';
  const count = doc.createElement('p');
  count.className = 'skin-menu-count';
  count.textContent = '';
  heading.append(eyebrow, title, count);

  const closeButton = doc.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'skin-menu-close';
  closeButton.textContent = 'Close';
  closeButton.title = 'Close finish picker (Esc)';
  closeButton.setAttribute('aria-keyshortcuts', 'Escape');
  closeButton.onclick = () => close();

  header.append(heading, closeButton);

  const grid = doc.createElement('div');
  grid.className = 'skin-menu-grid';
  grid.setAttribute('role', 'listbox');
  grid.setAttribute('aria-label', 'Weapon finishes');

  const empty = doc.createElement('div');
  empty.className = 'skin-menu-empty';
  empty.hidden = true;
  const emptyTitle = doc.createElement('p');
  emptyTitle.className = 'skin-menu-empty-title';
  emptyTitle.textContent = 'No finishes available.';
  const emptyNote = doc.createElement('p');
  emptyNote.className = 'skin-menu-empty-note';
  emptyNote.textContent = 'This weapon has no installed finish textures. Pick another weapon in the armory.';
  empty.append(emptyTitle, emptyNote);

  shell.append(header, grid, empty);
  root.append(shell);

  let open = false;
  let weaponName = 'Weapon';
  let finishes = [];
  let selectedId = null;
  let swatches = [];
  let activeIndex = 0;
  let lastFocus = null;
  let trapBound = false;
  let redirectingFocus = false;

  function applyRoving() {
    for (let index = 0; index < swatches.length; index += 1) {
      swatches[index].button.tabIndex = index === activeIndex ? 0 : -1;
    }
  }

  function applySelection() {
    for (const swatch of swatches) {
      const selected = selectedMatch(swatch.id, selectedId);
      setClassFlag(swatch.button, 'is-selected', selected);
      swatch.button.setAttribute('aria-selected', String(selected));
    }
    applyRoving();
  }

  function createDefaultTile(entry) {
    const card = doc.createElement('span');
    card.className = 'skin-menu-default-card';
    card.setAttribute('aria-hidden', 'true');
    const iconSource = defaultIconSource(entry);
    if (iconSource) {
      const icon = doc.createElement('img');
      icon.className = 'skin-menu-default-icon';
      icon.alt = '';
      icon.decoding = 'async';
      icon.loading = 'lazy';
      icon.draggable = false;
      icon.onerror = () => { icon.remove(); };
      icon.src = iconSource;
      icon.setAttribute('src', iconSource);
      card.append(icon);
    }
    const word = doc.createElement('span');
    word.className = 'skin-menu-default-word';
    word.textContent = 'Default';
    card.append(word);
    return card;
  }

  function createSwatch(entry, index) {
    const id = finishIdentity(entry, index);
    const isDefault = isPlaceholderFinish(entry);
    const name = isDefault ? 'Default' : finishLabel(entry, index);
    const source = isDefault ? '' : imageSource(entry);
    const color = isDefault ? '' : finishColor(entry);

    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'skin-menu-swatch';
    button.tabIndex = -1;
    button.setAttribute('role', 'option');
    button.setAttribute('data-finish-id', String(id));
    button.setAttribute('data-id', String(id));
    button.setAttribute('aria-selected', 'false');
    button.title = name;

    const frame = doc.createElement('span');
    frame.className = 'skin-menu-swatch-frame';
    setColorVariable(frame, color);

    if (isDefault) {
      button.setAttribute('data-default', 'true');
      setClassFlag(button, 'is-default', true);
      frame.append(createDefaultTile(entry));
    } else {
      const fallback = doc.createElement('span');
      fallback.className = 'skin-menu-swatch-fallback';
      fallback.setAttribute('aria-hidden', 'true');
      fallback.textContent = source ? '' : 'No preview';
      frame.append(fallback);

      if (source) {
        const image = doc.createElement('img');
        image.className = 'skin-menu-swatch-image';
        image.alt = '';
        image.decoding = 'async';
        image.loading = 'lazy';
        image.draggable = false;
        image.onerror = () => {
          image.remove();
          fallback.textContent = 'No preview';
        };
        image.src = source;
        image.setAttribute('src', source);
        frame.append(image);
      }
    }

    const label = doc.createElement('span');
    label.className = 'skin-menu-swatch-name';
    label.textContent = name;

    button.append(frame, label);
    button.onclick = () => {
      selectedId = id;
      const picked = swatches.findIndex(swatch => swatch.button === button);
      if (picked >= 0) activeIndex = picked;
      applySelection();
      if (onPick) onPick(entry, id, index);
    };
    button.onkeydown = event => handleSwatchKeydown(event, index);

    return { id, button };
  }

  function containsNode(container, node) {
    let current = node;
    while (current) {
      if (current === container) return true;
      current = current.parentNode ?? null;
    }
    return false;
  }

  // Roving tabindex keeps a single swatch in the tab order. Arrow keys move focus (and the
  // roving stop) without picking, so browsing never triggers finish decoding; Enter/Space or a
  // click activates the native button and reports the pick.
  function handleSwatchKeydown(event, index) {
    if (!open || !event) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    const code = event.keyCode;
    let next = null;
    if (key === 'ArrowRight' || key === 'ArrowDown' || code === 39 || code === 40) next = index + 1;
    else if (key === 'ArrowLeft' || key === 'ArrowUp' || code === 37 || code === 38) next = index - 1;
    else if (key === 'Home' || code === 36) next = 0;
    else if (key === 'End' || code === 35) next = swatches.length - 1;
    if (next == null || !swatches.length) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
    const count = swatches.length;
    const wrapped = ((next % count) + count) % count;
    activeIndex = wrapped;
    applyRoving();
    focusSafely(swatches[wrapped].button);
  }

  function focusTargets() {
    const targets = [];
    if (!closeButton.hidden && !closeButton.disabled) targets.push(closeButton);
    for (const swatch of swatches) {
      const button = swatch.button;
      if (button.tabIndex >= 0 && !button.hidden && !button.disabled) targets.push(button);
    }
    return targets;
  }

  function handleKeydown(event) {
    if (!open) return;
    if (event.key === 'Escape' || event.key === 'Esc' || event.keyCode === 27) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab' && event.keyCode !== 9) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    const targets = focusTargets();
    if (!targets.length) {
      focusSafely(root);
      return;
    }
    const current = doc.activeElement ?? null;
    const index = current ? targets.indexOf(current) : -1;
    let nextIndex;
    if (index === -1) nextIndex = event.shiftKey ? targets.length - 1 : 0;
    else nextIndex = (index + (event.shiftKey ? -1 : 1) + targets.length) % targets.length;
    focusSafely(targets[nextIndex]);
  }

  function handleFocusIn(event) {
    if (!open || redirectingFocus) return;
    const target = event?.target ?? null;
    if (target && containsNode(root, target)) return;
    const fallback = swatches[activeIndex]?.button ?? closeButton;
    redirectingFocus = true;
    try {
      focusSafely(fallback);
    } finally {
      redirectingFocus = false;
    }
  }

  function bindTrap() {
    if (trapBound || typeof doc.addEventListener !== 'function') return;
    doc.addEventListener('keydown', handleKeydown, true);
    doc.addEventListener('focusin', handleFocusIn, true);
    trapBound = true;
  }

  function unbindTrap() {
    if (!trapBound) return;
    if (typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('keydown', handleKeydown, true);
      doc.removeEventListener('focusin', handleFocusIn, true);
    }
    trapBound = false;
  }

  function mount() {
    if (root.parentNode || !doc.body || typeof doc.body.append !== 'function') return;
    doc.body.append(root);
  }

  function openMenu(state = {}) {
    const options = state && typeof state === 'object' ? state : {};
    if (!open) lastFocus = doc.activeElement ?? null;

    weaponName = asText(options.weaponName) || 'Weapon';
    finishes = Array.isArray(options.finishes)
      ? options.finishes.filter(entry => entry != null && !Array.isArray(entry))
      : [];
    selectedId = options.selectedId ?? null;

    // A slot with only a stock/prepared placeholder has no decoded CS2 finishes to show, so
    // present the empty state instead. Mixed stock + finish lists keep the stock entry as a
    // designed Default tile and report it separately from the finish count.
    const realFinishes = finishes.filter(entry => !isPlaceholderFinish(entry));
    const defaultCount = finishes.length - realFinishes.length;
    const stockOnly = finishes.length > 0 && realFinishes.length === 0;
    const showEmpty = finishes.length === 0 || stockOnly;
    if (stockOnly) {
      emptyTitle.textContent = 'No CS2 finishes extracted for this weapon yet.';
      emptyNote.textContent = 'This weapon\'s paint kits will appear here once they are decoded into the finish library.';
    } else {
      emptyTitle.textContent = 'No finishes available.';
      emptyNote.textContent = 'This weapon has no installed finish textures. Pick another weapon in the armory.';
    }

    title.textContent = weaponName;
    root.setAttribute('data-weapon', weaponName);
    root.setAttribute('data-empty', String(showEmpty));
    grid.setAttribute('aria-label', `${weaponName} finishes`);
    if (showEmpty) {
      count.textContent = '';
      count.hidden = true;
    } else {
      const finishText = realFinishes.length === 1 ? '1 finish' : `${realFinishes.length} finishes`;
      const defaultText = defaultCount === 1 ? 'Default' : `${defaultCount} defaults`;
      count.textContent = defaultCount > 0 ? `${finishText} · ${defaultText}` : finishText;
      count.hidden = false;
    }
    grid.hidden = showEmpty;
    empty.hidden = !showEmpty;

    clearChildren(grid);
    swatches = showEmpty
      ? []
      : finishes.map((entry, index) => createSwatch(entry, index));
    for (const swatch of swatches) grid.append(swatch.button);
    const selectedIndex = swatches.findIndex(swatch => selectedMatch(swatch.id, selectedId));
    activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
    applySelection();

    open = true;
    mount();
    root.hidden = false;
    grid.scrollTop = 0;
    bindTrap();

    // Open focus lands on the selected tile, or on the close button when nothing is selected
    // (and in the empty state). Tab from there reaches the roving swatch stop.
    const selected = selectedIndex >= 0 ? swatches[selectedIndex] : null;
    focusSafely(selected?.button ?? closeButton);
  }

  function close() {
    if (!open) return;
    open = false;
    unbindTrap();
    root.hidden = true;
    const target = lastFocus;
    lastFocus = null;
    if (target && target !== root && !containsNode(root, target) && target.isConnected !== false) {
      focusSafely(target);
    }
    if (onClose) onClose();
  }

  if (typeof root.addEventListener === 'function') {
    root.addEventListener('click', event => {
      if (event.target === root) close();
    });
  }

  return { element: root, open: openMenu, close };
}
