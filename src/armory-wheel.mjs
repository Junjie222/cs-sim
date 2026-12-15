// CS:GO-style radial armory category picker.
//
// This module is deliberately self-contained: it owns its markup, its styles and its
// keyboard routing, and imports nothing. `createArmoryWheel` returns a single
// HTMLElement that can be dropped straight into `#armory-wheel`. The scoped style is a
// <style> block where CSP allows one and a constructable stylesheet on the app's
// `style-src 'self'` policy, so it never reads a rule from src/styles.css.
//
// Contract:
//   createArmoryWheel({ categories, selected, onSelect }) -> HTMLElement
//   categories: six entries, each a string or { id, label, key } (missing slots fall back
//               to PISTOL / HEAVY / SMG / RIFLE / EQUIPMENT / GRENADE)
//   selected:   category id, label, key or zero-based/one-based index
//   onSelect:   onSelect(id) fires on click, pointerenter and the 1-6 number keys
//
// The six wedges form one composite group, not six unrelated tab stops: a roving
// tabindex keeps exactly one wedge in the Tab order, Arrow keys wrap clockwise and
// counter-clockwise, and Home/End jump to the first/last category. Enter, Space and the
// digits commit a category. Unselected focus draws a white dashed ring and single
// underline; selected focus switches to a solid white ring, brighter fill, accent double
// underline and accent keycap, so the two focus states differ by shape and colour, not
// only stroke width.
//
// Every sector is an inline SVG annular wedge with `data-category`. Hover and selection
// are exposed as the `is-hover` / `is-selected` classes on that wedge so the state can be
// asserted (and restyled) without depending on :hover alone.
//
// Each 1-6 keycap shares its sector's radial centreline (index * 60 + 30 degrees) with the
// label; the square cap turns with that radial so it fits between the sector edge and rim.

const SVG_NS = 'http://www.w3.org/2000/svg';

const VIEWBOX_SIZE = 720;
const CENTER = VIEWBOX_SIZE / 2;
const RIM_RADIUS = 342;
const SECTOR_OUTER_RADIUS = 306;
const SECTOR_INNER_RADIUS = 132;
const LABEL_RADIUS = 240;
const KEY_RADIUS = 324;
const SECTOR_GAP_DEGREES = 0.9;
const KEYCAP_SIZE = 28;

// Only the newest wheel in a document owns the global 1-6 shortcut. The buy screen can
// be rebuilt on every selection without leaving one document listener per old render.
const documentKeyHandlers = new WeakMap();
const adoptedWheelSheets = new WeakMap();
let wheelInstanceCount = 0;

const DEFAULT_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'pistol', label: 'PISTOL' }),
  Object.freeze({ id: 'heavy', label: 'HEAVY' }),
  Object.freeze({ id: 'smg', label: 'SMG' }),
  Object.freeze({ id: 'rifle', label: 'RIFLE' }),
  Object.freeze({ id: 'equipment', label: 'EQUIPMENT' }),
  Object.freeze({ id: 'grenade', label: 'GRENADE' }),
]);

const WHEEL_STYLE = `
.armory-wheel-root {
  --armory-wheel-ink: #f1eee7;
  --armory-wheel-ink-2: rgba(241, 238, 231, 0.66);
  --armory-wheel-ink-3: rgba(241, 238, 231, 0.43);
  --armory-wheel-line: rgba(241, 238, 231, 0.18);
  --armory-wheel-line-hi: rgba(241, 238, 231, 0.4);
  --armory-wheel-accent: var(--armory-accent, #93c4ff);
  /* Safe CT-blue fallbacks for engines without color-mix(); the @supports block below
     re-derives every fill, stroke and glow from --armory-wheel-accent so T-side amber
     states stay on the amber accent instead of flipping to blue. */
  --armory-wheel-accent-fill: rgba(147, 196, 255, 0.15);
  --armory-wheel-accent-hover-fill: rgba(147, 196, 255, 0.22);
  --armory-wheel-accent-hover-stroke: rgba(196, 224, 255, 0.92);
  --armory-wheel-accent-focus-fill: rgba(147, 196, 255, 0.28);
  --armory-wheel-accent-glow: rgba(147, 196, 255, 0.7);
  --armory-wheel-accent-glow-strong: rgba(147, 196, 255, 0.85);
  --armory-wheel-keycap-selected-fill: rgba(18, 33, 49, 0.96);
  --armory-wheel-emblem-fill: rgba(147, 196, 255, 0.07);
  --armory-wheel-focus: #ffffff;
  --armory-wheel-on-accent: #0e1114;
  --armory-wheel-font: "Bahnschrift SemiCondensed", "Bahnschrift", "Segoe UI Variable", "Segoe UI", sans-serif;
  --armory-wheel-mono: "Cascadia Mono", "Consolas", "Segoe UI Mono", monospace;
  position: relative;
  z-index: 2;
  display: block;
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  aspect-ratio: 1 / 1;
  margin: 0 auto;
  align-self: center;
  justify-self: center;
  border-radius: 50%;
  background:
    radial-gradient(circle at 50% 33%, rgba(255, 255, 255, 0.055), transparent 43%),
    radial-gradient(circle at 50% 48%, #242a30 0%, #171b20 46%, #0e1114 74%, #07090b 100%);
  box-shadow:
    0 36px 90px rgba(0, 0, 0, 0.56),
    inset 0 1px 0 rgba(255, 255, 255, 0.05),
    inset 0 0 90px rgba(0, 0, 0, 0.5);
  color: var(--armory-wheel-ink);
  font-family: var(--armory-wheel-font);
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}
@supports (color: color-mix(in srgb, red 50%, transparent)) {
  .armory-wheel-root {
    --armory-wheel-accent-fill: color-mix(in srgb, var(--armory-wheel-accent) 15%, transparent);
    --armory-wheel-accent-hover-fill: color-mix(in srgb, var(--armory-wheel-accent) 22%, transparent);
    --armory-wheel-accent-hover-stroke: color-mix(in srgb, var(--armory-wheel-accent) 62%, #ffffff);
    --armory-wheel-accent-focus-fill: color-mix(in srgb, var(--armory-wheel-accent) 28%, transparent);
    --armory-wheel-accent-glow: color-mix(in srgb, var(--armory-wheel-accent) 70%, transparent);
    --armory-wheel-accent-glow-strong: color-mix(in srgb, var(--armory-wheel-accent) 85%, transparent);
    --armory-wheel-keycap-selected-fill: color-mix(in srgb, var(--armory-wheel-accent) 16%, #07090b);
    --armory-wheel-emblem-fill: color-mix(in srgb, var(--armory-wheel-accent) 7%, transparent);
  }
}
.armory-wheel-instructions {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  border: 0;
  white-space: nowrap;
}
.armory-wheel-canvas {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.armory-wheel-rim {
  fill: none;
  stroke: rgba(241, 238, 231, 0.72);
  stroke-width: 2.2;
  pointer-events: none;
}
.armory-wheel-rim-inner {
  fill: none;
  stroke: rgba(241, 238, 231, 0.15);
  stroke-width: 1;
  pointer-events: none;
}
.armory-wheel-join-tick {
  stroke: rgba(241, 238, 231, 0.14);
  stroke-width: 1;
  pointer-events: none;
}
.armory-wheel-sector {
  fill: rgba(255, 255, 255, 0.016);
  stroke: var(--armory-wheel-line);
  stroke-width: 1.15;
  stroke-linejoin: round;
  cursor: pointer;
  outline: none;
  transition: fill 0.16s ease, stroke 0.16s ease, stroke-width 0.16s ease;
}
.armory-wheel-unit:nth-child(even) .armory-wheel-sector {
  fill: rgba(255, 255, 255, 0.032);
}
.armory-wheel-unit .armory-wheel-sector.is-hover {
  fill: rgba(255, 255, 255, 0.085);
  stroke: rgba(241, 238, 231, 0.44);
}
.armory-wheel-unit .armory-wheel-sector.is-selected {
  fill: var(--armory-wheel-accent-fill);
  stroke: var(--armory-wheel-accent);
  stroke-width: 1.7;
}
.armory-wheel-unit .armory-wheel-sector.is-selected.is-hover {
  fill: var(--armory-wheel-accent-hover-fill);
  stroke: var(--armory-wheel-accent-hover-stroke);
}
/* Focus has to survive on top of .is-selected and .is-selected.is-hover, whose accent
   stroke would otherwise hide a same-colour ring. The two focus states are different
   shapes, not the same ring at two widths:
   - unselected focus: white dashed ring, soft halo, single white label underline;
   - selected focus: solid white ring, brighter accent fill, double halo, accent double
     label underline, and an accent-filled keycap with a white border. */
.armory-wheel-unit .armory-wheel-sector:focus-visible,
.armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible {
  stroke: var(--armory-wheel-focus);
  stroke-width: 3.2;
  stroke-dasharray: 12 7;
  filter: drop-shadow(0 0 4px var(--armory-wheel-accent-glow));
}
.armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible,
.armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible {
  fill: var(--armory-wheel-accent-focus-fill);
  stroke: var(--armory-wheel-focus);
  stroke-width: 4.2;
  stroke-dasharray: none;
  filter:
    drop-shadow(0 0 2px rgba(255, 255, 255, 0.92))
    drop-shadow(0 0 8px var(--armory-wheel-accent-glow-strong));
}
.armory-wheel-sector-label {
  fill: var(--armory-wheel-ink-2);
  font-family: var(--armory-wheel-font);
  font-size: 18px;
  font-weight: 600;
  letter-spacing: 2.1px;
  text-transform: uppercase;
  text-anchor: middle;
  dominant-baseline: middle;
  pointer-events: none;
  transition: fill 0.16s ease;
}
.armory-wheel-unit .armory-wheel-sector.is-hover ~ .armory-wheel-sector-label,
.armory-wheel-unit .armory-wheel-sector.is-selected ~ .armory-wheel-sector-label,
.armory-wheel-unit .armory-wheel-sector:focus-visible ~ .armory-wheel-sector-label {
  fill: var(--armory-wheel-ink);
}
.armory-wheel-unit .armory-wheel-sector:focus-visible ~ .armory-wheel-sector-label {
  fill: var(--armory-wheel-focus);
  text-decoration: underline 2px var(--armory-wheel-focus);
  text-underline-offset: 5px;
}
.armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible ~ .armory-wheel-sector-label,
.armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible ~ .armory-wheel-sector-label {
  fill: var(--armory-wheel-focus);
  text-decoration: underline 3px var(--armory-wheel-accent);
  text-decoration-style: double;
  text-underline-offset: 6px;
}
.armory-wheel-sector-join {
  cursor: pointer;
}
.armory-wheel-sector-keycap {
  fill: rgba(7, 9, 11, 0.9);
  stroke: rgba(241, 238, 231, 0.3);
  stroke-width: 1;
  transition: fill 0.16s ease, stroke 0.16s ease;
}
.armory-wheel-sector-key {
  fill: var(--armory-wheel-ink-3);
  font-family: var(--armory-wheel-mono);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
  transition: fill 0.16s ease;
}
.armory-wheel-unit .armory-wheel-sector.is-hover ~ .armory-wheel-sector-join .armory-wheel-sector-keycap {
  fill: rgba(20, 24, 29, 0.96);
  stroke: rgba(241, 238, 231, 0.58);
}
.armory-wheel-unit .armory-wheel-sector.is-selected ~ .armory-wheel-sector-join .armory-wheel-sector-keycap {
  fill: var(--armory-wheel-keycap-selected-fill);
  stroke: var(--armory-wheel-accent);
}
.armory-wheel-unit .armory-wheel-sector.is-hover ~ .armory-wheel-sector-join .armory-wheel-sector-key,
.armory-wheel-unit .armory-wheel-sector.is-selected ~ .armory-wheel-sector-join .armory-wheel-sector-key {
  fill: var(--armory-wheel-ink);
}
.armory-wheel-unit .armory-wheel-sector:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-keycap {
  fill: rgba(20, 24, 29, 0.96);
  stroke: var(--armory-wheel-focus);
  stroke-width: 1.8;
}
.armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-keycap,
.armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-keycap {
  fill: var(--armory-wheel-accent);
  stroke: var(--armory-wheel-focus);
  stroke-width: 2.2;
}
.armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-key,
.armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-key {
  fill: var(--armory-wheel-on-accent);
}
.armory-wheel-core {
  pointer-events: none;
}
.armory-wheel-emblem-ring {
  fill: rgba(8, 10, 12, 0.94);
  stroke: rgba(241, 238, 231, 0.78);
  stroke-width: 2;
}
.armory-wheel-emblem-ring-inner {
  fill: none;
  stroke: rgba(241, 238, 231, 0.2);
  stroke-width: 1;
}
.armory-wheel-emblem-mark {
  fill: var(--armory-wheel-emblem-fill);
  stroke: rgba(241, 238, 231, 0.55);
  stroke-width: 1.2;
  stroke-linejoin: round;
}
.armory-wheel-emblem-label {
  fill: var(--armory-wheel-ink-3);
  font-family: var(--armory-wheel-font);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 2.6px;
  text-transform: uppercase;
  text-anchor: middle;
}
@media (forced-colors: active) {
  .armory-wheel-unit .armory-wheel-sector:focus-visible,
  .armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible {
    stroke: Highlight;
    stroke-width: 3;
    stroke-dasharray: 12 7;
    filter: none;
  }
  .armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible,
  .armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible {
    stroke-width: 4.4;
    stroke-dasharray: none;
  }
  .armory-wheel-unit .armory-wheel-sector:focus-visible ~ .armory-wheel-sector-label {
    fill: Highlight;
    text-decoration-color: Highlight;
  }
  .armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible ~ .armory-wheel-sector-label,
  .armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible ~ .armory-wheel-sector-label {
    text-decoration-style: double;
  }
  .armory-wheel-unit .armory-wheel-sector:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-keycap {
    fill: ButtonFace;
    stroke: Highlight;
  }
  .armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-keycap,
  .armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-keycap {
    fill: Highlight;
    stroke: HighlightText;
  }
  .armory-wheel-unit .armory-wheel-sector.is-selected:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-key,
  .armory-wheel-unit .armory-wheel-sector.is-selected.is-hover:focus-visible ~ .armory-wheel-sector-join .armory-wheel-sector-key {
    fill: HighlightText;
  }
}
@media (prefers-reduced-motion: reduce) {
  .armory-wheel-sector,
  .armory-wheel-sector-label,
  .armory-wheel-sector-keycap,
  .armory-wheel-sector-key {
    transition: none;
  }
}
`;

function createSvgNode(doc, tagName) {
  if (doc && typeof doc.createElementNS === 'function') {
    return doc.createElementNS(SVG_NS, tagName);
  }
  return doc.createElement(tagName);
}

function setAttributes(element, attributes) {
  for (const [name, value] of Object.entries(attributes)) {
    if (value != null) element.setAttribute(name, String(value));
  }
}

function appendChildren(parent, ...children) {
  if (typeof parent.append === 'function') {
    parent.append(...children);
    return;
  }
  for (const child of children) parent.appendChild(child);
}

function setClassAttribute(element, ...names) {
  const value = names.filter(Boolean).join(' ');
  element.setAttribute('class', value);
}

function toggleClass(element, name, enabled) {
  const current = (typeof element.getAttribute === 'function' ? element.getAttribute('class') : '') || '';
  const parts = new Set(String(current).split(/\s+/).filter(Boolean));
  if (enabled) parts.add(name);
  else parts.delete(name);
  element.setAttribute('class', [...parts].join(' '));
}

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

function applyWheelStyles(root, doc) {
  if (inlineStyleAllowed(doc)) {
    const style = doc.createElement('style');
    style.setAttribute('data-armory-wheel-style', '');
    style.textContent = WHEEL_STYLE;
    appendChildren(root, style);
    return;
  }
  // Electron's index.html ships `style-src 'self'`, which refuses script-injected
  // <style> elements. A constructable sheet is not subject to that rule; adopt one on
  // the wheel's document and reuse it for every later render.
  if (typeof CSSStyleSheet !== 'function') return;
  const scope = root.ownerDocument ?? doc;
  if (!scope || !('adoptedStyleSheets' in scope)) return;
  try {
    let sheet = adoptedWheelSheets.get(scope);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(WHEEL_STYLE);
      scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
      adoptedWheelSheets.set(scope, sheet);
    }
  } catch {
    // No fallback is needed for the app's current Electron engine.
  }
}

function slugify(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readLabel(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (!value || typeof value !== 'object') return '';
  for (const field of ['label', 'title', 'name', 'category']) {
    const candidate = value[field];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

function readId(value) {
  if (typeof value === 'string') return slugify(value);
  if (!value || typeof value !== 'object') return '';
  for (const field of ['id', 'key', 'slug', 'value']) {
    const candidate = value[field];
    if (typeof candidate === 'string' && candidate.trim()) return slugify(candidate);
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return String(candidate);
  }
  return '';
}

function suppliedCategories(input) {
  if (Array.isArray(input)) return input;
  if (input && typeof input === 'object') {
    if (typeof input[Symbol.iterator] === 'function') return [...input];
    return Object.entries(input).map(([id, value]) =>
      (typeof value === 'string' ? { id, label: value } : { id, ...(value && typeof value === 'object' ? value : {}) }));
  }
  return [];
}

function normalizeCategories(input) {
  const supplied = suppliedCategories(input);
  const categories = [];
  const usedIds = new Set();

  for (let index = 0; index < 6; index += 1) {
    const raw = supplied[index];
    const fallback = DEFAULT_CATEGORIES[index];
    const rawObject = raw && typeof raw === 'object' ? raw : null;
    const rawLabel = readLabel(raw);
    const rawId = readId(raw);
    const knownLabel = DEFAULT_CATEGORIES.find(category => category.id === rawId)?.label;
    const fallbackLabel = knownLabel ?? (rawObject && rawId ? rawId : fallback.label);
    const label = rawLabel || fallbackLabel;

    let id = rawObject
      ? rawId || slugify(label) || fallback.id
      : (typeof raw === 'string' && raw.trim() ? slugify(raw) : rawId || fallback.id);
    if (!id) id = fallback.id;

    let uniqueId = id;
    let suffix = 2;
    while (usedIds.has(uniqueId.toLowerCase())) {
      uniqueId = `${id}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(uniqueId.toLowerCase());

    categories.push({ id: uniqueId, label, key: String(index + 1) });
  }

  return categories;
}

function normalizeSelected(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    value = value.id ?? value.value ?? value.key ?? value.category ?? value.label ?? value.name;
  }
  return String(value ?? '').trim();
}

function matchSelected(value, categories) {
  const raw = normalizeSelected(value);
  if (!raw) return '';
  const lower = raw.toLowerCase();

  for (const category of categories) {
    if (category.id.toLowerCase() === lower) return category.id;
  }
  for (const category of categories) {
    if (category.label.toLowerCase() === lower) return category.id;
  }
  for (const category of categories) {
    if (category.key === raw) return category.id;
  }
  if (/^\d+$/.test(raw)) {
    const number = Number(raw);
    if (number >= 1 && number <= categories.length) return categories[number - 1].id;
    if (number >= 0 && number < categories.length) return categories[number].id;
  }
  return '';
}

function pointAt(radius, angleDegrees) {
  const angle = (angleDegrees * Math.PI) / 180;
  const x = CENTER + radius * Math.sin(angle);
  const y = CENTER - radius * Math.cos(angle);
  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
}

function sectorPath(startDegrees, endDegrees) {
  const [innerStartX, innerStartY] = pointAt(SECTOR_INNER_RADIUS, startDegrees);
  const [outerStartX, outerStartY] = pointAt(SECTOR_OUTER_RADIUS, startDegrees);
  const [outerEndX, outerEndY] = pointAt(SECTOR_OUTER_RADIUS, endDegrees);
  const [innerEndX, innerEndY] = pointAt(SECTOR_INNER_RADIUS, endDegrees);
  const largeArc = endDegrees - startDegrees > 180 ? 1 : 0;
  return [
    `M ${innerStartX} ${innerStartY}`,
    `L ${outerStartX} ${outerStartY}`,
    `A ${SECTOR_OUTER_RADIUS} ${SECTOR_OUTER_RADIUS} 0 ${largeArc} 1 ${outerEndX} ${outerEndY}`,
    `L ${innerEndX} ${innerEndY}`,
    `A ${SECTOR_INNER_RADIUS} ${SECTOR_INNER_RADIUS} 0 ${largeArc} 0 ${innerStartX} ${innerStartY}`,
    'Z',
  ].join(' ');
}

function digitFromEvent(event) {
  if (!event) return 0;
  const key = typeof event.key === 'string' ? event.key : '';
  if (/^[1-6]$/.test(key)) return Number(key);
  const code = typeof event.code === 'string' ? event.code : '';
  const codeMatch = /^(?:Digit|Numpad)([1-6])$/.exec(code);
  return codeMatch ? Number(codeMatch[1]) : 0;
}

function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tagName = String(target.tagName ?? '').toUpperCase();
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return true;
  return target.isContentEditable === true;
}

function sectorFromTarget(target) {
  if (!target || typeof target !== 'object') return null;
  if (typeof target.getAttribute === 'function' && target.getAttribute('data-category')) return target;
  if (typeof target.closest === 'function') return target.closest('.armory-wheel-sector');
  return null;
}

/**
 * Builds the radial category picker.
 *
 * Returns a single `<div class="armory-wheel-root">` containing its own `<style>` and
 * inline SVG. Re-render by calling again with fresh state. The returned element owns a
 * document-level 1-6 key listener which only fires while the wheel is mounted and not
 * inside a `[hidden]` overlay, so the wheel can be recreated without stealing number
 * keys from the rest of the studio.
 */
export function createArmoryWheel({ categories: categoryInput, selected, onSelect } = {}) {
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('createArmoryWheel requires a document');
  }

  const categories = normalizeCategories(categoryInput);
  wheelInstanceCount += 1;
  const instructionsId = `armory-wheel-instructions-${wheelInstanceCount}`;
  const root = doc.createElement('div');
  setClassAttribute(root, 'armory-wheel-root');
  setAttributes(root, {
    role: 'group',
    'aria-label': 'Armory categories',
    'aria-describedby': instructionsId,
  });

  applyWheelStyles(root, doc);

  // Keep the accessible name short. The old sentence-long aria-label was announced
  // every time the group was entered; a description is only read once on entry and the
  // digits are already exposed per sector through aria-keyshortcuts.
  const instructions = doc.createElement('p');
  setAttributes(instructions, { class: 'armory-wheel-instructions', id: instructionsId });
  instructions.textContent = 'Use the arrow keys, Home, or End to move between categories. Press Enter, Space, or 1 to 6 to select.';
  appendChildren(root, instructions);

  const svg = createSvgNode(doc, 'svg');
  setAttributes(svg, {
    class: 'armory-wheel-canvas',
    viewBox: `0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`,
    xmlns: SVG_NS,
    focusable: 'false',
  });
  appendChildren(root, svg);

  const rim = createSvgNode(doc, 'circle');
  setAttributes(rim, { class: 'armory-wheel-rim', cx: CENTER, cy: CENTER, r: RIM_RADIUS });
  appendChildren(svg, rim);

  const rimInner = createSvgNode(doc, 'circle');
  setAttributes(rimInner, { class: 'armory-wheel-rim-inner', cx: CENTER, cy: CENTER, r: SECTOR_OUTER_RADIUS + 8 });
  appendChildren(svg, rimInner);

  for (let index = 0; index < 6; index += 1) {
    const angle = index * 60;
    const [x1, y1] = pointAt(SECTOR_OUTER_RADIUS + 2, angle);
    const [x2, y2] = pointAt(RIM_RADIUS - 4, angle);
    const tick = createSvgNode(doc, 'line');
    setAttributes(tick, { class: 'armory-wheel-join-tick', x1, y1, x2, y2 });
    appendChildren(svg, tick);
  }

  const sectorLayer = createSvgNode(doc, 'g');
  setAttributes(sectorLayer, { class: 'armory-wheel-sectors' });
  appendChildren(svg, sectorLayer);

  const records = new Map();
  let hoverId = '';
  let tabStopId = '';

  function recordForId(id) {
    return records.get(String(id ?? '').toLowerCase()) ?? null;
  }

  // Roving tabindex: the selected wedge (or the first one when nothing is selected) is the
  // group's single tab stop. Every other wedge stays focusable through the arrow keys but
  // is removed from the document Tab sequence.
  function setTabStop(id) {
    const record = recordForId(id);
    if (!record) return false;
    tabStopId = record.id;
    for (const candidate of records.values()) {
      candidate.path.setAttribute('tabindex', candidate.id === record.id ? '0' : '-1');
    }
    return true;
  }

  function focusSector(id) {
    const record = recordForId(id);
    if (!record) return false;
    setTabStop(record.id);
    if (typeof record.path.focus === 'function') record.path.focus();
    return true;
  }

  function currentSectorId(event) {
    const sector = sectorFromTarget(event?.target);
    const id = sector && typeof sector.getAttribute === 'function'
      ? sector.getAttribute('data-category')
      : '';
    return id || tabStopId;
  }

  function moveFocusTo(index) {
    if (!categories.length) return false;
    const length = categories.length;
    const wrapped = ((index % length) + length) % length;
    return focusSector(categories[wrapped].id);
  }

  function setHover(id, enabled) {
    for (const [key, record] of records) {
      if (key === id) {
        toggleClass(record.path, 'is-hover', enabled);
      } else if (enabled && key === hoverId) {
        toggleClass(record.path, 'is-hover', false);
      }
    }
    if (enabled) hoverId = id;
    else if (hoverId === id) hoverId = '';
  }

  function renderSelection(selectedId) {
    for (const [id, record] of records) {
      const active = id === selectedId.toLowerCase() || record.id === selectedId;
      toggleClass(record.path, 'is-selected', active);
      record.path.setAttribute('aria-pressed', String(active));
      if (active) {
        root.setAttribute('data-selected', record.id);
        record.coreLabel.textContent = record.label;
        setTabStop(record.id);
      }
    }
    return selectedId;
  }

  let selectedId = matchSelected(selected, categories) || '';

  for (let index = 0; index < categories.length; index += 1) {
    const category = categories[index];
    const digit = String(index + 1);
    const unit = createSvgNode(doc, 'g');
    setAttributes(unit, { class: 'armory-wheel-unit' });

    const path = createSvgNode(doc, 'path');
    setAttributes(path, {
      class: 'armory-wheel-sector',
      d: sectorPath(index * 60 + SECTOR_GAP_DEGREES, (index + 1) * 60 - SECTOR_GAP_DEGREES),
      'data-category': category.id,
      role: 'button',
      tabindex: '-1',
      'aria-label': `${category.label}, key ${digit}`,
      'aria-keyshortcuts': digit,
      'aria-pressed': 'false',
    });

    // Label and keycap share the sector centreline (not the sector join at index * 60).
    const centerAngle = index * 60 + 30;
    const [labelX, labelY] = pointAt(LABEL_RADIUS, centerAngle);
    const label = createSvgNode(doc, 'text');
    setAttributes(label, {
      class: 'armory-wheel-sector-label',
      x: labelX,
      y: labelY,
      'text-anchor': 'middle',
      'dominant-baseline': 'middle',
      'aria-hidden': 'true',
    });
    label.textContent = category.label;

    const [keyX, keyY] = pointAt(KEY_RADIUS, centerAngle);
    // The legacy `armory-wheel-sector-join` class is kept as the keycap group's CSS/test hook.
    const keyGroup = createSvgNode(doc, 'g');
    setAttributes(keyGroup, {
      class: 'armory-wheel-sector-join',
      transform: `translate(${keyX} ${keyY})`,
      'aria-hidden': 'true',
    });
    const keycap = createSvgNode(doc, 'rect');
    setAttributes(keycap, {
      class: 'armory-wheel-sector-keycap',
      x: -KEYCAP_SIZE / 2,
      y: -KEYCAP_SIZE / 2,
      width: KEYCAP_SIZE,
      height: KEYCAP_SIZE,
      rx: 3,
      transform: `rotate(${centerAngle})`,
    });
    const keyText = createSvgNode(doc, 'text');
    setAttributes(keyText, {
      class: 'armory-wheel-sector-key',
      x: 0,
      y: 0,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    keyText.textContent = digit;
    appendChildren(keyGroup, keycap, keyText);
    appendChildren(unit, path, label, keyGroup);
    appendChildren(sectorLayer, unit);

    const record = { id: category.id, label: category.label, path, keyGroup, coreLabel: null };
    records.set(category.id.toLowerCase(), record);

    function selectCategory() {
      chooseCategory(category.id);
    }

    function hoverCategory() {
      if (hoverId === record.id.toLowerCase()) return;
      setHover(record.id.toLowerCase(), true);
      if (typeof onSelect === 'function') onSelect(category.id);
    }

    function clearHover(event) {
      const next = event && event.relatedTarget;
      if (next && typeof unit.contains === 'function' && unit.contains(next)) return;
      setHover(record.id.toLowerCase(), false);
    }

    path.onclick = selectCategory;
    path.onpointerenter = hoverCategory;
    path.onpointerleave = clearHover;
    keyGroup.onclick = selectCategory;
    keyGroup.onpointerenter = hoverCategory;
    keyGroup.onpointerleave = clearHover;
  }

  const emblem = createSvgNode(doc, 'g');
  setAttributes(emblem, { class: 'armory-wheel-core', 'aria-hidden': 'true' });
  const emblemRing = createSvgNode(doc, 'circle');
  setAttributes(emblemRing, { class: 'armory-wheel-emblem-ring', cx: CENTER, cy: CENTER, r: 118 });
  const emblemInner = createSvgNode(doc, 'circle');
  setAttributes(emblemInner, { class: 'armory-wheel-emblem-ring-inner', cx: CENTER, cy: CENTER, r: 107 });
  const emblemMark = createSvgNode(doc, 'polygon');
  setAttributes(emblemMark, {
    class: 'armory-wheel-emblem-mark',
    points: [
      [CENTER, CENTER - 48],
      [CENTER + 12, CENTER - 12],
      [CENTER + 48, CENTER],
      [CENTER + 12, CENTER + 12],
      [CENTER, CENTER + 48],
      [CENTER - 12, CENTER + 12],
      [CENTER - 48, CENTER],
      [CENTER - 12, CENTER - 12],
    ].map(([x, y]) => `${x},${y}`).join(' '),
  });
  const emblemLabel = createSvgNode(doc, 'text');
  setAttributes(emblemLabel, {
    class: 'armory-wheel-emblem-label',
    x: CENTER,
    y: CENTER + 78,
    'text-anchor': 'middle',
  });
  emblemLabel.textContent = 'ARMORY';
  appendChildren(emblem, emblemRing, emblemInner, emblemMark, emblemLabel);
  appendChildren(svg, emblem);

  for (const record of records.values()) record.coreLabel = emblemLabel;
  renderSelection(selectedId);
  setTabStop(selectedId || categories[0]?.id);
  if (selectedId) root.setAttribute('data-selected', selectedId);
  else if (typeof root.removeAttribute === 'function') root.removeAttribute('data-selected');

  // If focus is already on a wedge when selection changes (digit shortcut, keycap click),
  // carry focus to the newly selected wedge so focus, selection and the roving tab stop
  // stay on the same sector. Focus outside the wheel is never stolen.
  function focusInsideWheelElsewhere(record) {
    const active = doc.activeElement ?? null;
    if (!active) return false;
    const activeSector = sectorFromTarget(active);
    if (!activeSector || typeof root.contains !== 'function' || !root.contains(activeSector)) return false;
    return activeSector.getAttribute('data-category') !== record.id;
  }

  function chooseCategory(id) {
    const key = String(id ?? '').toLowerCase();
    const record = records.get(key);
    if (!record) return false;
    selectedId = record.id;
    const carryFocus = focusInsideWheelElsewhere(record);
    renderSelection(selectedId);
    if (carryFocus) focusSector(record.id);
    if (typeof onSelect === 'function') onSelect(record.id);
    return true;
  }

  function navigationStep(event) {
    const key = event.key;
    if (key === 'Home') return 'first';
    if (key === 'End') return 'last';
    if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'Right' || key === 'Down') return 1;
    if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'Left' || key === 'Up') return -1;
    return 0;
  }

  function keyDown(event) {
    if (!event || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (isTypingTarget(event.target)) return;

    const navigation = navigationStep(event);
    if (navigation === 'first' || navigation === 'last') {
      event.preventDefault?.();
      moveFocusTo(navigation === 'first' ? 0 : categories.length - 1);
      return;
    }
    if (navigation) {
      const index = categories.findIndex(category => category.id === currentSectorId(event));
      event.preventDefault?.();
      moveFocusTo((index < 0 ? 0 : index) + navigation);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space') {
      const sector = sectorFromTarget(event.target);
      if (!sector || typeof sector.getAttribute !== 'function') return;
      const id = sector.getAttribute('data-category');
      if (!id) return;
      event.preventDefault?.();
      chooseCategory(id);
      return;
    }

    const digit = digitFromEvent(event);
    if (!digit) return;
    const category = categories[digit - 1];
    if (!category) return;
    event.preventDefault?.();
    chooseCategory(category.id);
  }

  root.onkeydown = keyDown;
  root.onfocusin = event => {
    const id = currentSectorId(event);
    if (recordForId(id)) setTabStop(id);
  };

  let hasBeenConnected = root.isConnected === true;
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(() => {
      if (root.isConnected === true) hasBeenConnected = true;
    });
  }

  const documentKeyDown = event => {
    if (!event || event.defaultPrevented) return;
    if (root.isConnected === true) hasBeenConnected = true;
    if (hasBeenConnected && root.isConnected === false) {
      if (documentKeyHandlers.get(doc) === documentKeyDown) documentKeyHandlers.delete(doc);
      doc.removeEventListener?.('keydown', documentKeyDown);
      return;
    }
    if (typeof root.contains === 'function' && root.contains(event.target)) return;
    if (typeof root.closest === 'function' && root.closest('[hidden]')) return;
    if (root.hidden === true) return;
    if (isTypingTarget(event.target)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const digit = digitFromEvent(event);
    if (!digit) return;
    const category = categories[digit - 1];
    if (!category) return;
    event.preventDefault?.();
    chooseCategory(category.id);
  };
  if (typeof doc.addEventListener === 'function') {
    const previousHandler = documentKeyHandlers.get(doc);
    if (previousHandler && previousHandler !== documentKeyDown) {
      doc.removeEventListener?.('keydown', previousHandler);
    }
    doc.addEventListener('keydown', documentKeyDown);
    documentKeyHandlers.set(doc, documentKeyDown);
  }

  return root;
}
