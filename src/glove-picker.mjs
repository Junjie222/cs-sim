// Compact inline glove style + skin chooser for the armory drawer.
//
// The module is self-contained: it renders its own <style> block, every selector
// is scoped under `.glove-picker`, and it only uses `document.createElement` at
// call time, so the same component runs in Electron and the Tauri shell.
//
// The inventory comes from glove-skins.mjs. The default families are the exported
// first-person hand layers (GLOVE_LAYERS, in order), one tab per layer:
//   - Hardknuckle (CT default, 1 authored hand)
//   - Fingerless  (T default,  1 authored hand)
//   - Sport       (sporty layer, 19 authored Sport Gloves)
//   - Driver      (slick layer, 20 authored Driver Gloves)
//   - Specialist  (specialist layer, 19 authored Specialist Gloves)
//   - Hand Wraps  (handwrap layer, 12 authored Hand Wraps)
//   - Moto        (motorcycle layer, 12 authored Moto Gloves)
//   - Bloodhound  (bloodhound layer, 4 Bloodhound + 4 Hydra Gloves)
//   - Broken Fang (brokenfang layer, 4 authored Broken Fang Gloves)
// Callers can pass any other GLOVE_SKINS family through `styles`.
//
// createGlovePicker({ styles, selected, onSelect }) -> HTMLElement
//   styles    optional family list. Accepts:
//               - built-in layer ids: 'hardknuckle' | 'fingerless' | 'sporty' |
//                 'slick' | 'specialist' | 'handwrap' | 'motorcycle' |
//                 'bloodhound' | 'brokenfang'
//               - layer names and authored family names, e.g. 'Driver Gloves'
//               - GLOVE_SKINS family names, e.g. 'Hydra Gloves'
//               - records: { id, name, glove } or { id, name, model } or { id, name, family }
//               - records with an explicit `skins` list of ids or skin records
//             Omit it for the defaults above. An empty array renders an empty state.
//   selected  optional selected skin id ('sport-frosty'), or an object with
//             `skin`/`skinId` plus an optional `family`/`style` id (layer id,
//             layer name or authored family name).
//   onSelect  optional (skinId, skin, family) callback fired by a skin tile.
//             Browsing family tabs does not change the selection.

import { GLOVE_LAYERS, GLOVE_SKIN_BY_ID, GLOVE_SKINS } from './glove-skins.mjs';

const FAMILY_META = Object.freeze({
  hardknuckle: Object.freeze({ name: 'Hardknuckle', hint: 'CT default', family: 'Default' }),
  fingerless: Object.freeze({ name: 'Fingerless', hint: 'T default', family: 'Default' }),
  sporty: Object.freeze({ name: 'Sport', hint: 'Sport Gloves layer', family: 'Sport Gloves' }),
  slick: Object.freeze({ name: 'Driver', hint: 'Driver Gloves layer', family: 'Driver Gloves' }),
  specialist: Object.freeze({ name: 'Specialist', hint: 'Specialist Gloves layer', family: 'Specialist Gloves' }),
  handwrap: Object.freeze({ name: 'Hand Wraps', hint: 'Hand Wraps layer', family: 'Hand Wraps' }),
  motorcycle: Object.freeze({ name: 'Moto', hint: 'Moto Gloves layer', family: 'Moto Gloves' }),
  bloodhound: Object.freeze({ name: 'Bloodhound', hint: 'Bloodhound and Hydra Gloves layer', family: 'Bloodhound Gloves' }),
  brokenfang: Object.freeze({ name: 'Broken Fang', hint: 'Broken Fang Gloves layer', family: 'Broken Fang Gloves' }),
});

const FAMILY_SPECS = Object.freeze(GLOVE_LAYERS
  .filter(layer => layer.exported && FAMILY_META[layer.id])
  .map(layer => Object.freeze({
    id: layer.id,
    ...FAMILY_META[layer.id],
    glove: layer.id,
    model: layer.model,
  })));

/** The exported-layer families the picker shows when `styles` is omitted. */
export const GLOVE_PICKER_FAMILIES = Object.freeze(FAMILY_SPECS.map(spec => {
  const skins = GLOVE_SKINS.filter(skin => (skin.glove ?? skin.model) === (spec.glove ?? spec.model));
  // The layer's authored family comes first; kits from other models follow if a
  // future export falls back onto this layer.
  const authored = skins.filter(skin => skin.model === spec.model);
  const bound = skins.filter(skin => skin.model !== spec.model);
  return Object.freeze({ ...spec, skins: Object.freeze([...authored, ...bound]) });
}));

const GLOVE_PICKER_CSS = `
.glove-picker {
  --glove-picker-ink: var(--ink, #e9ebee);
  --glove-picker-muted: var(--muted, #9ca3ad);
  --glove-picker-line: var(--border, rgba(226, 232, 240, 0.12));
  --glove-picker-line-hi: var(--border-hi, rgba(226, 232, 240, 0.24));
  --glove-picker-accent: var(--armory-accent, var(--accent-ink, #7db8ff));
  display: grid;
  gap: 9px;
  min-width: 0;
  padding: 10px 12px 12px;
  border: 1px solid var(--glove-picker-line);
  border-radius: 6px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.035), rgba(255, 255, 255, 0.012));
  color: var(--glove-picker-ink);
  font: 12px/1.35 var(--font-ui, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif);
  container-type: inline-size;
}
.glove-picker *,
.glove-picker *::before,
.glove-picker *::after { box-sizing: border-box; }
.glove-picker-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.glove-picker-title {
  flex: none;
  color: var(--glove-picker-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.glove-picker-selected {
  min-width: 0;
  overflow: hidden;
  color: var(--glove-picker-ink);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.glove-picker-selected[data-empty="true"] { color: var(--glove-picker-muted); }
.glove-picker-tabs {
  display: flex;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--glove-picker-line);
  scrollbar-width: none;
}
.glove-picker-tabs::-webkit-scrollbar { display: none; }
.glove-picker-tab {
  flex: none;
  margin: 0 0 -1px;
  padding: 7px 8px 8px;
  min-height: 0;
  border: 0;
  border-radius: 4px 4px 0 0;
  background: transparent;
  color: var(--glove-picker-muted);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: color 140ms ease, background-color 140ms ease;
}
.glove-picker-tab:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.05);
  color: var(--glove-picker-ink);
}
.glove-picker-tab[aria-selected="true"] {
  color: #fff;
  box-shadow: inset 0 -2px var(--glove-picker-accent);
}
.glove-picker-tab:focus-visible {
  outline: 2px solid var(--glove-picker-accent);
  outline-offset: -2px;
}
.glove-picker-tab-count {
  margin-left: 5px;
  color: var(--glove-picker-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.glove-picker-panel { min-width: 0; outline: none; }
.glove-picker-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
  gap: 4px;
  max-height: 228px;
  overflow-x: hidden;
  overflow-y: auto;
  padding-right: 2px;
  scrollbar-color: var(--glove-picker-line-hi) transparent;
  scrollbar-width: thin;
  animation: glove-picker-in 160ms ease-out;
}
.glove-picker-grid::-webkit-scrollbar { width: 8px; }
.glove-picker-grid::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 4px;
  background: var(--glove-picker-line-hi);
  background-clip: padding-box;
}
.glove-picker-skin {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 0;
  margin: 0;
  padding: 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.025);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.glove-picker-skin:hover:not(:disabled) {
  border-color: var(--glove-picker-line);
  background: rgba(255, 255, 255, 0.075);
}
.glove-picker-skin:focus-visible {
  outline: 2px solid var(--glove-picker-accent);
  outline-offset: -2px;
}
.glove-picker-skin[aria-pressed="true"] {
  border-color: rgba(125, 184, 255, 0.42);
  border-color: color-mix(in srgb, var(--glove-picker-accent) 42%, transparent);
  background: rgba(125, 184, 255, 0.14);
  background: color-mix(in srgb, var(--glove-picker-accent) 14%, transparent);
  box-shadow: inset 2px 0 var(--glove-picker-accent);
}
.glove-picker-swatch {
  position: relative;
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 4px;
  background: #24282d;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
}
.glove-picker-swatch-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.glove-picker-skin-text {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.glove-picker-skin-name {
  overflow: hidden;
  color: var(--glove-picker-ink);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.glove-picker-skin-meta {
  color: var(--glove-picker-muted);
  font-size: 12px;
  line-height: 1.2;
}
.glove-picker-empty {
  margin: 0;
  padding: 14px 2px;
  color: var(--glove-picker-muted);
  font-size: 12px;
}
@keyframes glove-picker-in {
  from { opacity: 0; transform: translateY(3px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .glove-picker-grid { animation: none; }
  .glove-picker-tab,
  .glove-picker-skin { transition: none; }
}
@container (max-width: 319px) {
  .glove-picker-tab { padding-inline: 6px; }
  .glove-picker-tab-count { display: none; }
}
`;

let instanceCounter = 0;

/** CSP hash of GLOVE_PICKER_CSS; mirror it in index.html's style-src so Electron allows the injected <style>. */
export const GLOVE_PICKER_STYLE_HASH = 'sha256-FWmydjLcW1Ld3tc7CiXMGhCjUW9hNV3YXa7z3cQNos4=';

const ADOPTED_SHEETS = new WeakMap();

function inlineStyleAllowed(documentRef) {
  let metas = null;
  try {
    metas = documentRef?.querySelectorAll?.('meta[http-equiv]') ?? null;
  } catch {
    return true;
  }
  if (!metas?.length) return true;
  for (const meta of metas) {
    const header = String(meta.getAttribute?.('http-equiv') ?? '').toLowerCase();
    if (header !== 'content-security-policy') continue;
    const content = String(meta.getAttribute?.('content') ?? meta.content ?? '');
    const directives = content.split(';').map(part => part.trim()).filter(Boolean);
    const styleSource = directives.find(part => /^style-src-elem\b/i.test(part))
      ?? directives.find(part => /^style-src\b/i.test(part))
      ?? directives.find(part => /^default-src\b/i.test(part));
    if (!styleSource) continue;
    const tokens = styleSource.split(/\s+/).slice(1);
    if (tokens.some(token => token.toLowerCase() === "'unsafe-inline'")) continue;
    if (tokens.includes(`'${GLOVE_PICKER_STYLE_HASH}'`)) continue;
    return false;
  }
  return true;
}

function applyStyles(root) {
  const doc = root.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (inlineStyleAllowed(doc)) {
    const style = document.createElement('style');
    style.setAttribute('data-glove-picker', '');
    style.textContent = GLOVE_PICKER_CSS;
    root.append(style);
    return;
  }
  // A host CSP without our hash (for example a build that keeps `style-src 'self'`)
  // refuses injected <style> elements. A constructable sheet is not subject to that
  // rule; adopt it once per document and reuse it for every later instance.
  if (typeof CSSStyleSheet !== 'function') return;
  if (!doc || !('adoptedStyleSheets' in doc)) return;
  try {
    let sheet = ADOPTED_SHEETS.get(doc);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(GLOVE_PICKER_CSS);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      ADOPTED_SHEETS.set(doc, sheet);
    }
  } catch {
    // Engines without constructable stylesheets cannot apply styles under that CSP.
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function slug(value) {
  return text(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function element(tagName, className, content) {
  const node = document.createElement(tagName);
  node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

function familyMatches(family, value) {
  const key = text(value).toLowerCase();
  if (!key) return false;
  return [family.id, family.name, family.glove, family.model, family.family]
    .some(candidate => typeof candidate === 'string' && candidate.toLowerCase() === key);
}

function builtInFamily(value) {
  return GLOVE_PICKER_FAMILIES.find(family => familyMatches(family, value)) ?? null;
}

function skinMetadata(skins) {
  const gloves = new Set(skins.map(skin => skin.glove).filter(value => typeof value === 'string'));
  const models = new Set(skins.map(skin => skin.model).filter(value => typeof value === 'string'));
  const metadata = {};
  if (gloves.size === 1) metadata.glove = [...gloves][0];
  if (models.size === 1) metadata.model = [...models][0];
  return metadata;
}

function skinRecords(value) {
  if (!Array.isArray(value)) return null;
  const skins = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const known = GLOVE_SKIN_BY_ID.get(item);
      if (known) skins.push(known);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const known = typeof item.id === 'string' ? GLOVE_SKIN_BY_ID.get(item.id) : null;
    if (known) skins.push(known);
    else if (typeof item.id === 'string' && typeof item.name === 'string') skins.push(item);
  }
  return skins;
}

function normalizeStyles(styles) {
  if (styles == null) return GLOVE_PICKER_FAMILIES;
  const rawList = Array.isArray(styles) ? styles : [styles];
  const families = [];
  const seen = new Set();

  for (const raw of rawList) {
    let family = null;

    if (typeof raw === 'string') {
      family = builtInFamily(raw);
      if (!family) {
        const name = text(raw);
        const skins = GLOVE_SKINS.filter(skin => skin.family === name);
        if (skins.length) family = { id: slug(name), name, family: name, ...skinMetadata(skins), skins };
      }
    } else if (raw && typeof raw === 'object') {
      const id = text(raw.id ?? raw.key ?? raw.slug);
      const name = text(raw.name ?? raw.label ?? raw.title) || id;
      const explicit = skinRecords(raw.skins);
      const glove = text(raw.glove);
      const model = text(raw.model);
      const familyName = text(raw.family);
      let skins = explicit ?? [];

      if (!explicit) {
        if (glove) skins = GLOVE_SKINS.filter(skin => skin.glove === glove);
        else if (model) skins = GLOVE_SKINS.filter(skin => skin.model === model);
        else if (familyName) skins = GLOVE_SKINS.filter(skin => skin.family === familyName);
        else if (id) skins = builtInFamily(id)?.skins ?? [];
      }

      if (name) family = { id: id || slug(name), name, ...skinMetadata(skins), skins };
      if (family && glove) family.glove = glove;
      if (family && model) family.model = model;
      if (family && familyName) family.family = familyName;
    }

    if (!family || !family.id || seen.has(family.id)) continue;
    seen.add(family.id);
    families.push(family);
  }

  return families;
}

function selectionValue(selected) {
  if (typeof selected === 'string') return selected;
  if (!selected || typeof selected !== 'object') return '';
  for (const key of ['skin', 'skinId', 'id']) {
    if (typeof selected[key] === 'string') return selected[key];
  }
  return '';
}

function selectionFamily(selected) {
  if (!selected || typeof selected !== 'object') return '';
  for (const key of ['family', 'style', 'familyId']) {
    if (typeof selected[key] === 'string') return selected[key];
  }
  return '';
}

function shortSkinName(skin) {
  const name = text(skin.name) || text(skin.id) || 'Glove skin';
  const pipe = name.lastIndexOf('|');
  if (pipe >= 0) return name.slice(pipe + 1).trim() || name;
  if (skin.kind === 'default') {
    if (/hardknuckle/i.test(skin.model ?? '')) return 'CT default';
    if (/fingerless/i.test(skin.model ?? '')) return 'T default';
  }
  return name.replace(/\s+gloves?\b/i, '').trim() || name;
}

function skinMeta(skin, family) {
  if (skin.kind === 'default') return 'Default';
  const authoredFamily = text(skin.family);
  const layerFamily = text(family?.family);
  const layerModel = text(family?.model);
  // A layer can host more than its primary authored family (the bloodhound layer
  // carries both Bloodhound Gloves and Hydra Gloves), so mark the odd family out.
  const crossFamily = layerFamily ? authoredFamily !== layerFamily
    : layerModel ? skin.model !== layerModel : false;
  if (crossFamily) return authoredFamily.replace(/\s+gloves$/i, '') || 'Paint kit';
  return 'Paint kit';
}

function tintGradient(skin) {
  const tints = Array.isArray(skin.colorTints)
    ? skin.colorTints.filter(tint => typeof tint === 'string' && /^#[0-9a-f]{3,8}$/i.test(tint))
    : [];
  if (!tints.length) return 'linear-gradient(135deg, #33383f, #1d2025)';
  if (tints.length === 1) return tints[0];
  const stops = tints.slice(0, 4);
  return `linear-gradient(135deg, ${stops.map((tint, index) =>
    `${tint} ${Math.round(index * 100 / (stops.length - 1))}%`).join(', ')})`;
}

function skinSwatch(skin) {
  const swatch = element('span', 'glove-picker-swatch');
  swatch.setAttribute('aria-hidden', 'true');
  swatch.style.background = tintGradient(skin);
  const preview = text(skin.previewColorTexture);
  if (!preview) return swatch;

  const image = document.createElement('img');
  image.className = 'glove-picker-swatch-img';
  image.alt = '';
  image.draggable = false;
  image.decoding = 'async';
  image.loading = 'lazy';
  image.onerror = () => {
    image.remove();
  };
  image.src = preview;
  swatch.append(image);
  return swatch;
}

/**
 * Builds the inline glove style + skin chooser. Returns the section element;
 * re-render by calling again with fresh `selected` state.
 *
 * @param {{
 *   styles?: Array<string|object>,
 *   selected?: string|{ skin?: string, skinId?: string, family?: string, style?: string },
 *   onSelect?: (skinId: string, skin: object, family: object) => void,
 * }} [options]
 * @returns {HTMLElement}
 */
export function createGlovePicker({ styles, selected, onSelect } = {}) {
  const families = normalizeStyles(styles);
  const requestedSkin = selectionValue(selected);
  const selectedSkin = families.flatMap(family => family.skins).find(skin => skin.id === requestedSkin)
    ?? GLOVE_SKIN_BY_ID.get(requestedSkin)
    ?? null;
  const selectedSkinShown = selectedSkin && families.some(family =>
    family.skins.some(skin => skin.id === selectedSkin.id));
  const requestedFamily = selectionFamily(selected);
  const initialFamily = (selectedSkinShown
    ? families.find(family => family.skins.some(skin => skin.id === selectedSkin.id))
    : null)
    ?? families.find(family => familyMatches(family, requestedFamily))
    ?? families[0]
    ?? null;

  const instance = ++instanceCounter;
  const state = {
    activeFamilyId: initialFamily?.id ?? null,
    selectedSkinId: selectedSkinShown ? selectedSkin.id : '',
  };

  const root = element('section', 'glove-picker');
  root.setAttribute('aria-label', 'Glove styles and skins');
  root.setAttribute('data-family', state.activeFamilyId ?? '');
  applyStyles(root);

  if (!families.length) {
    root.setAttribute('data-empty', 'true');
    root.append(element('p', 'glove-picker-empty', 'No glove styles available.'));
    return root;
  }

  const head = element('div', 'glove-picker-head');
  head.append(element('span', 'glove-picker-title', 'Gloves'));
  const selectedLabel = element('span', 'glove-picker-selected');
  selectedLabel.setAttribute('aria-live', 'polite');
  head.append(selectedLabel);

  const tabList = element('div', 'glove-picker-tabs');
  tabList.setAttribute('role', 'tablist');
  tabList.setAttribute('aria-label', 'Glove families');

  const panel = element('div', 'glove-picker-panel');
  const panelId = `glove-picker-panel-${instance}`;
  panel.id = panelId;
  panel.setAttribute('role', 'tabpanel');

  const tabs = [];
  let activeButtons = [];

  function shownSkin(id) {
    return families.flatMap(family => family.skins).find(skin => skin.id === id) ?? null;
  }

  function updateSummary() {
    const skin = shownSkin(state.selectedSkinId);
    selectedLabel.textContent = skin ? skin.name : 'No skin selected';
    selectedLabel.setAttribute('data-empty', skin ? 'false' : 'true');
  }

  function createSkinButton(skin, family) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'glove-picker-skin';
    button.setAttribute('aria-pressed', String(skin.id === state.selectedSkinId));
    button.setAttribute('aria-label', skin.name);
    button.setAttribute('data-skin', skin.id);
    button.title = skin.name;

    const body = element('span', 'glove-picker-skin-text');
    body.append(
      element('span', 'glove-picker-skin-name', shortSkinName(skin)),
      element('span', 'glove-picker-skin-meta', skinMeta(skin, family)),
    );
    button.append(skinSwatch(skin), body);
    button.onclick = () => {
      state.selectedSkinId = skin.id;
      for (const candidate of activeButtons) {
        candidate.setAttribute('aria-pressed', String(candidate.getAttribute('data-skin') === skin.id));
      }
      updateSummary();
      if (typeof onSelect === 'function') onSelect(skin.id, skin, family);
    };
    return button;
  }

  function renderPanel(family) {
    activeButtons = [];
    if (!family.skins.length) {
      panel.replaceChildren(element('p', 'glove-picker-empty', 'No skins in this family.'));
      return;
    }
    const grid = element('div', 'glove-picker-grid');
    for (const skin of family.skins) {
      const button = createSkinButton(skin, family);
      activeButtons.push(button);
      grid.append(button);
    }
    panel.replaceChildren(grid);

    // A long layer can open above the current selection. Wait one frame
    // so the caller has appended the root, then bring the pressed tile into view.
    const selectedButton = activeButtons.find(button => button.getAttribute('aria-pressed') === 'true');
    if (selectedButton && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (!root.isConnected || typeof selectedButton.scrollIntoView !== 'function') return;
        selectedButton.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    }
  }

  function activateFamily(familyId, focusTab) {
    const entry = tabs.find(item => item.family.id === familyId);
    if (!entry) return;
    state.activeFamilyId = familyId;
    for (const item of tabs) {
      const active = item.family.id === familyId;
      item.tab.setAttribute('aria-selected', String(active));
      item.tab.tabIndex = active ? 0 : -1;
    }
    panel.setAttribute('aria-labelledby', entry.tab.id);
    root.setAttribute('data-family', familyId);
    renderPanel(entry.family);
    if (focusTab) entry.tab.focus?.();
  }

  for (const [index, family] of families.entries()) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'glove-picker-tab';
    tab.id = `glove-picker-tab-${instance}-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panelId);
    tab.setAttribute('aria-label', `${family.name}, ${family.skins.length} ${family.skins.length === 1 ? 'skin' : 'skins'}`);
    tab.setAttribute('aria-selected', String(family.id === state.activeFamilyId));
    if (family.hint) tab.title = family.hint;
    tab.tabIndex = family.id === state.activeFamilyId ? 0 : -1;
    tab.append(
      element('span', 'glove-picker-tab-name', family.name),
      element('span', 'glove-picker-tab-count', String(family.skins.length)),
    );
    tab.onclick = () => activateFamily(family.id, false);
    tab.onkeydown = event => {
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next == null) return;
      event.preventDefault();
      activateFamily(tabs[next].family.id, true);
    };
    const entry = { family, tab };
    tabs.push(entry);
    tabList.append(tab);
    if (family.id === state.activeFamilyId) panel.setAttribute('aria-labelledby', tab.id);
  }

  root.append(head, tabList, panel);
  updateSummary();
  if (initialFamily) renderPanel(initialFamily);
  return root;
}
