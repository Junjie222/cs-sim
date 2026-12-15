// Right-hand column of the buy menu: the selected category's weapon silhouettes above a
// CS:GO-style price list. The panel carries its own scoped CSS — an inline <style>, or a
// constructable sheet when the shell's CSP refuses inline styles — so it renders in either
// shell without needing styles.css.

function entrySlot(entry) {
  return entry.slot ?? entry.id ?? null;
}

function entryName(entry) {
  for (const value of [entry.name, entry.label, entry.title]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  const slot = entrySlot(entry);
  return slot == null ? 'Unnamed weapon' : `Slot ${slot}`;
}

function categoryTitle(category, entries) {
  if (typeof category === 'string' && category.trim()) return category.trim();
  if (category && typeof category === 'object') {
    for (const value of [category.title, category.label, category.name]) {
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  const first = entries[0]?.category;
  if (typeof first === 'string' && first.trim()) return first.trim();
  return 'Weapons';
}

function categoryKey(category) {
  if (typeof category === 'string') return category.trim();
  if (!category || typeof category !== 'object') return '';
  for (const value of [category.id, category.key, category.slug, category.name]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function priceText(entry) {
  const value = [entry.priceLabel, entry.price, entry.cost].find(candidate =>
    candidate != null && candidate !== '' && !(typeof candidate === 'string' && !candidate.trim()));
  if (typeof value === 'number' && Number.isFinite(value)) return `$${Math.round(value)}`;
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text) return '';
  if (text.startsWith('$')) return text;
  if (/^\d[\d,.]*$/.test(text)) return `$${text}`;
  return text;
}

function iconSource(entry) {
  for (const value of [entry.icon, entry.iconUrl, entry.silhouette, entry.silhouetteUrl, entry.image]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (value && typeof value.src === 'string' && value.src.trim()) return value.src.trim();
  }
  return '';
}

function isSelected(entry, selectedSlot) {
  if (selectedSlot == null) return false;
  const slot = entrySlot(entry);
  return slot != null && String(slot) === String(selectedSlot);
}

function hasEquippedMarker(entry) {
  for (const value of [entry.name, entry.label, entry.title]) {
    if (typeof value === 'string' && /(?:^|\s·\s*)equipped knife\s*$/i.test(value.trim())) return true;
  }
  return false;
}

function isEquipped(entry, selectedSlot) {
  if (entry.equipped === true) return true;
  if (isSelected(entry, selectedSlot)) return true;
  // Armory records track the melee slot separately from the active weapon and mark the
  // equipped knife in its label; honour that marker so its tile and purchase row highlight too.
  return hasEquippedMarker(entry);
}

function iconSlot(entry, boxClass, imageClass) {
  const box = document.createElement('span');
  box.className = boxClass;
  box.setAttribute('aria-hidden', 'true');
  const source = iconSource(entry);
  if (!source) {
    box.classList.add(`${boxClass}--empty`);
    return box;
  }
  const image = document.createElement('img');
  image.className = imageClass;
  image.alt = '';
  image.draggable = false;
  image.decoding = 'async';
  image.onerror = () => {
    image.remove();
    box.classList.add(`${boxClass}--empty`);
  };
  image.src = source;
  box.append(image);
  return box;
}

function createEquippedBadge() {
  const badge = document.createElement('span');
  badge.className = 'armory-panel__badge armory-panel__badge--row';
  badge.textContent = 'Equipped';
  badge.setAttribute('aria-hidden', 'true');
  return badge;
}

function createWeaponButton(entry, equipped, onSelect) {
  const slot = entrySlot(entry);
  const name = entryName(entry);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `armory-panel__weapon${equipped ? ' is-selected' : ''}`;
  button.setAttribute('aria-pressed', String(equipped));
  button.setAttribute('aria-label', name);
  button.title = name;
  if (slot != null) button.setAttribute('data-slot', String(slot));
  if (equipped) button.setAttribute('data-equipped', 'true');
  button.append(iconSlot(entry, 'armory-panel__silhouette', 'armory-panel__silhouette-img'));
  button.onclick = () => {
    if (typeof onSelect === 'function') onSelect(slot, entry);
  };
  return button;
}

function createPurchaseRow(entry, equipped, onSelect) {
  const slot = entrySlot(entry);
  const name = entryName(entry);
  const price = priceText(entry);
  const label = price ? `${name}, ${price}` : name;
  const row = document.createElement('button');
  row.type = 'button';
  row.className = `armory-panel__row${equipped ? ' is-selected' : ''}`;
  row.setAttribute('aria-pressed', String(equipped));
  row.setAttribute('aria-label', label);
  if (slot != null) row.setAttribute('data-slot', String(slot));
  if (equipped) row.setAttribute('data-equipped', 'true');

  const nameLabel = document.createElement('span');
  nameLabel.className = 'armory-panel__row-name';
  nameLabel.textContent = name;

  const priceLabel = document.createElement('span');
  priceLabel.className = `armory-panel__row-price${price ? '' : ' armory-panel__row-price--empty'}`;
  priceLabel.textContent = price;

  const tail = document.createElement('span');
  tail.className = 'armory-panel__row-tail';
  if (equipped) tail.append(createEquippedBadge());
  tail.append(priceLabel);

  row.append(
    iconSlot(entry, 'armory-panel__row-icon', 'armory-panel__row-icon-img'),
    nameLabel,
    tail,
  );
  row.onclick = () => {
    if (typeof onSelect === 'function') onSelect(slot, entry);
  };
  return row;
}

const PANEL_STYLES = `
.armory-panel {
  --armory-panel-ink: #f2efe9;
  --armory-panel-ink-2: rgba(242, 239, 233, 0.64);
  --armory-panel-ink-3: rgba(242, 239, 233, 0.43);
  --armory-panel-line: rgba(242, 239, 233, 0.14);
  --armory-panel-accent: #7db8ff;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 440px;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--armory-panel-line);
  border-radius: 3px;
  background: linear-gradient(180deg, rgba(30, 34, 39, 0.8), rgba(15, 17, 20, 0.88));
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  color: var(--armory-panel-ink);
  font-family: var(--font-ui, 'Segoe UI', system-ui, sans-serif);
}
.armory-panel *, .armory-panel *::before, .armory-panel *::after { box-sizing: border-box; }
.armory-panel__header {
  flex: none;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  min-height: 52px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--armory-panel-line);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.04), transparent);
}
.armory-panel__title {
  margin: 0;
  overflow: hidden;
  color: #fff;
  font: 600 17px / 1.1 var(--font-display, 'Segoe UI', system-ui, sans-serif);
  letter-spacing: 0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.armory-panel__body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
}
.armory-panel__list {
  flex: none;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
  align-content: start;
  gap: 2px;
  margin: 0;
  padding: 8px 8px 10px;
  overflow: visible;
  list-style: none;
}
.armory-panel__item { min-width: 0; margin: 0; padding: 0; }
.armory-panel__weapon {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 78px;
  min-width: 0;
  margin: 0;
  padding: 8px 6px;
  overflow: hidden;
  border: 0;
  border-radius: 2px;
  background-color: transparent;
  color: var(--armory-panel-ink-2);
  font: inherit;
  cursor: pointer;
  transition: background-color 0.14s ease, box-shadow 0.14s ease;
}
.armory-panel__item:nth-child(odd) .armory-panel__weapon { background-color: rgba(255, 255, 255, 0.025); }
.armory-panel__weapon:hover:not(:disabled),
.armory-panel__weapon:focus-visible { background-color: rgba(255, 255, 255, 0.09); }
.armory-panel__weapon.is-selected,
.armory-panel__weapon[aria-pressed=true] {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0.08));
  box-shadow: inset 0 0 0 1px rgba(242, 239, 233, 0.5);
}
.armory-panel__weapon:focus-visible {
  outline: 2px solid var(--armory-panel-accent);
  outline-offset: -2px;
}
.armory-panel__weapon:disabled { opacity: 0.45; cursor: default; }
.armory-panel__silhouette {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 54px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.armory-panel__silhouette-img {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: contain;
  filter: brightness(0) invert(1);
  opacity: 0.5;
  pointer-events: none;
  transition: opacity 0.16s ease;
}
.armory-panel__weapon:hover .armory-panel__silhouette-img,
.armory-panel__weapon:focus-visible .armory-panel__silhouette-img,
.armory-panel__weapon.is-selected .armory-panel__silhouette-img { opacity: 0.95; }
.armory-panel__silhouette--empty::before {
  content: '';
  width: 34px;
  height: 20px;
  border: 1px solid rgba(242, 239, 233, 0.18);
  border-radius: 2px;
  transform: skewX(-16deg);
  opacity: 0.8;
}
.armory-panel__badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  padding: 2px 6px;
  border: 1px solid rgba(242, 239, 233, 0.2);
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(242, 239, 233, 0.82);
  font: 500 11px / 1 var(--font-ui, 'Segoe UI', system-ui, sans-serif);
  letter-spacing: 0.02em;
  white-space: nowrap;
  pointer-events: none;
}
.armory-panel__purchases {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding: 5px 6px 8px;
  overflow: visible;
  border-top: 1px solid var(--armory-panel-line);
  background: rgba(0, 0, 0, 0.22);
}
.armory-panel__row {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  min-height: 31px;
  margin: 0;
  padding: 3px 9px;
  border: 0;
  border-radius: 2px;
  background-color: transparent;
  color: var(--armory-panel-ink-2);
  text-align: left;
  font: 500 12.5px / 1.2 var(--font-ui, 'Segoe UI', system-ui, sans-serif);
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.armory-panel__row:nth-child(odd) { background-color: rgba(255, 255, 255, 0.028); }
.armory-panel__row:hover:not(:disabled),
.armory-panel__row:focus-visible { background-color: rgba(255, 255, 255, 0.09); color: #fff; }
.armory-panel__row.is-selected,
.armory-panel__row[aria-pressed=true] {
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.17), rgba(255, 255, 255, 0.065));
  color: #fff;
  box-shadow: inset 3px 0 0 rgba(242, 239, 233, 0.9);
}
.armory-panel__row:focus-visible {
  outline: 2px solid var(--armory-panel-accent);
  outline-offset: -2px;
}
.armory-panel__row:disabled { opacity: 0.45; cursor: default; }
.armory-panel__row-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 22px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.armory-panel__row-icon-img {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: contain;
  filter: brightness(0) invert(1);
  opacity: 0.48;
  pointer-events: none;
  transition: opacity 0.16s ease;
}
.armory-panel__row:hover .armory-panel__row-icon-img,
.armory-panel__row:focus-visible .armory-panel__row-icon-img,
.armory-panel__row.is-selected .armory-panel__row-icon-img { opacity: 0.95; }
.armory-panel__row-icon--empty::before {
  content: '';
  width: 22px;
  height: 2px;
  border-radius: 1px;
  background: rgba(242, 239, 233, 0.2);
}
.armory-panel__row-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.armory-panel__row-tail {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}
.armory-panel__row-price {
  justify-self: end;
  font: 500 11.5px / 1 var(--font-mono, ui-monospace, 'Cascadia Mono', Consolas, monospace);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.armory-panel__row-price--empty { color: var(--armory-panel-ink-3); }
.armory-panel__empty {
  margin: auto;
  padding: 28px 18px;
  color: var(--armory-panel-ink-3);
  font: 400 12px / 1.5 var(--font-ui, 'Segoe UI', system-ui, sans-serif);
  text-align: center;
}
.armory-panel--empty .armory-panel__header { border-bottom: 0; }
@media (prefers-reduced-motion: reduce) {
  .armory-panel__weapon, .armory-panel__row,
  .armory-panel__silhouette-img, .armory-panel__row-icon-img { transition: none; }
}
@media (max-width: 740px) {
  .armory-panel { max-width: none; height: 500px; }
}
`;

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

const ADOPTED_SHEETS = new WeakMap();

function applyPanelStyles(root) {
  if (inlineStyleAllowed(document)) {
    const style = document.createElement('style');
    style.setAttribute('data-armory-panel-style', '');
    style.textContent = PANEL_STYLES;
    root.append(style);
    return;
  }
  // Electron's index.html ships `style-src 'self'`, which refuses script-injected
  // <style> elements. A constructable sheet is not subject to that rule; adopt it on
  // the panel's document and reuse it for every later panel.
  if (typeof CSSStyleSheet !== 'function') return;
  const scope = root.ownerDocument ?? document;
  if (!scope || !('adoptedStyleSheets' in scope)) return;
  try {
    let sheet = ADOPTED_SHEETS.get(scope);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(PANEL_STYLES);
      scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
      ADOPTED_SHEETS.set(scope, sheet);
    }
  } catch {
    // styles.css still carries the same .armory-panel rules for older engines.
  }
}

/**
 * Builds the buy menu's right-hand column.
 *
 * `category` is a display string or `{ id, label }`; `entries` are the weapons for that
 * category as `{ slot, name, price, icon, equipped? }` records. `selectedSlot` marks the
 * equipped or highlighted weapon, and an entry may also set `equipped: true`.
 * `onSelect(slot, entry)` runs when a silhouette or price row is pressed. Returns the
 * panel element with its own scoped style block; re-render by calling again with fresh state.
 */
export function createArmoryPanel({ category, entries, selectedSlot, onSelect } = {}) {
  const list = Array.isArray(entries)
    ? entries.filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry))
    : [];
  const title = categoryTitle(category, list);
  const root = document.createElement('section');
  root.className = list.length ? 'armory-panel' : 'armory-panel armory-panel--empty';
  root.setAttribute('aria-label', `${title} buy menu`);
  const key = categoryKey(category);
  if (key) root.setAttribute('data-category', key);
  applyPanelStyles(root);

  const header = document.createElement('header');
  header.className = 'armory-panel__header';
  const heading = document.createElement('h2');
  heading.className = 'armory-panel__title';
  heading.textContent = title;
  header.append(heading);
  root.append(header);

  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'armory-panel__empty';
    empty.textContent = 'No weapons in this category.';
    root.append(empty);
    return root;
  }

  const body = document.createElement('div');
  body.className = 'armory-panel__body';

  const listElement = document.createElement('ul');
  listElement.className = 'armory-panel__list';
  listElement.setAttribute('aria-label', `${title} weapons`);
  for (const entry of list) {
    const item = document.createElement('li');
    item.className = 'armory-panel__item';
    item.append(createWeaponButton(entry, isEquipped(entry, selectedSlot), onSelect));
    listElement.append(item);
  }
  body.append(listElement);

  const purchases = document.createElement('div');
  purchases.className = 'armory-panel__purchases';
  purchases.setAttribute('role', 'group');
  purchases.setAttribute('aria-label', `${title} prices`);
  for (const entry of list) {
    purchases.append(createPurchaseRow(entry, isEquipped(entry, selectedSlot), onSelect));
  }
  body.append(purchases);
  root.append(body);

  return root;
}
