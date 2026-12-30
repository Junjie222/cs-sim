// The buy menu: category tabs, the weapons as cards and, beside them, the finishes of the selected
// weapon. It replaces the category wheel, the silhouette grid, the duplicate price list and the
// full-screen skin wall, so there is one place to look and one click per decision.
//
// The module draws no style of its own (src/styles.css owns `.buy-menu*`) and keeps its DOM
// small: rows are reused between renders, a render that changes nothing touches nothing, and a
// single delegated listener handles every click and arrow key.
//
// update({ categories, category, entries, skins }) takes plain data:
//   categories  [{ id, label, key, count }]
//   entries     [{ slot, name, icon, equipped, selected, loading, tag }]
//   skins       { key, title, finishes: [{ id, name, swatchUrl, kind }], selectedId, token, busy }
//
// `more` are the places for the weapons the library does not have: a line below the cards and a list that takes their place.
// setup-panel.mjs fills them. The line stays hidden where nothing can be added.

const SKIN_SEARCH_FROM = 14;
const FINISH_PREFIX = /^(?:aq|am|an|aa|cu|gs|hy|so|sp|gv|ar|ae|aw|ak)(?=_)/;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const titleCase = word => word ? word[0].toUpperCase() + word.slice(1) : word;

/**
 * CS2 paint kits are stored under file names such as `cu_ak47_aztec` or `gs_ak47_gold_arabesque`.
 * Show "Aztec" and "Gold Arabesque". A name that already reads like a title is returned as is.
 */
export function prettyFinishName(raw, weapon = '') {
  const name = String(raw ?? '').trim();
  if (!name) return '';
  if (!/^[a-z0-9_\-]+$/.test(name)) return name;
  const token = String(weapon).toLowerCase().replace(/[^a-z0-9]/g, '');
  let words = name.split(/[_\-]+/).filter(Boolean);
  if (words.length > 2 && FINISH_PREFIX.test(`${words[0]}_`)) words = words.slice(1);
  else if (words.length > 1 && words[0].length <= 2) words = words.slice(1);
  if (token) {
    // Leading words that spell the weapon ("ak", "m4a1 s") are dropped, and a word that merely
    // starts with it ("ak47lam") keeps its remainder.
    let spelled = '';
    while (words.length > 1 && token.startsWith(spelled + words[0])) spelled += words.shift();
    words = words.map(word => word === token ? '' : word.startsWith(token) && word.length > token.length ? word.slice(token.length) : word)
      .filter(Boolean);
  }
  return words.length ? words.map(titleCase).join(' ') : titleCase(name);
}

/** The finishes whose displayed name contains every word of `query`. */
export function filterFinishes(finishes, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return finishes;
  return finishes.filter(finish => {
    const text = `${finish.name} ${finish.label ?? ''}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function setAttr(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

/**
 * Where an arrow, Home or End key leads from entry `at` of a grid of `count` entries, `columns` to a row.
 * -1 is out of the grid on the left, `count` out of it on the right; any other key gives null.
 */
export function gridStep(count, at, key, columns) {
  const width = Math.max(1, Math.floor(columns) || 1);
  switch (key) {
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'ArrowLeft': return at % width ? at - 1 : -1;
    case 'ArrowRight': return at % width === width - 1 || at === count - 1 ? count : at + 1;
    case 'ArrowUp': return at < width ? at : at - width;
    case 'ArrowDown':
      if (at + width < count) return at + width;
      // A short last row is reached from any column above it.
      return Math.floor(at / width) < Math.floor((count - 1) / width) ? count - 1 : at;
    default: return null;
  }
}
const columnsOf = grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length;

function weaponIcon(src, fallback) {
  const box = el('span', 'buy-menu__icon');
  box.setAttribute('aria-hidden', 'true');
  if (src) {
    const image = el('img');
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.onerror = () => {
      if (fallback && fallback !== src) {
        image.src = fallback;
        fallback = null;
        return;
      }
      image.remove();
      box.classList.add('is-empty');
    };
    image.src = src;
    box.append(image);
  } else {
    box.classList.add('is-empty');
  }
  return box;
}

function makeWeaponRow(entry) {
  const row = el('button', 'buy-menu__weapon');
  row.type = 'button';
  row.dataset.slot = String(entry.slot);
  row.append(weaponIcon(entry.icon, entry.fallbackIcon), el('span', 'buy-menu__name'), el('span', 'buy-menu__tag'));
  return row;
}

function patchWeaponRow(row, entry) {
  const [, name, tag] = row.children;
  setText(name, entry.name);
  setText(tag, entry.loading ? 'Loading…' : entry.tag ?? '');
  const pressed = String(Boolean(entry.equipped));
  setAttr(row, 'aria-pressed', pressed);
  row.classList.toggle('is-focused', Boolean(entry.selected));
  row.disabled = Boolean(entry.loading);
  setAttr(row, 'aria-label', entry.name);
}

function makeFinishRow(finish) {
  const row = el('button', 'buy-menu__finish');
  row.type = 'button';
  row.dataset.finish = String(finish.id);
  const swatch = el('span', 'buy-menu__swatch');
  swatch.setAttribute('aria-hidden', 'true');
  const source = finish.swatchUrl || finish.previewUrl || finish.iconUrl;
  if (source) {
    const image = el('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.draggable = false;
    if (finish.kind === 'stock') image.className = 'is-silhouette';
    image.onerror = () => image.remove();
    image.src = source;
    swatch.append(image);
  }
  row.append(swatch, el('span', 'buy-menu__name'));
  return row;
}

export function createBuyMenu({ onCategory, onEquip, onFinish } = {}) {
  const root = el('div', 'buy-menu');
  const tabs = el('nav', 'buy-menu__tabs');
  tabs.setAttribute('aria-label', 'Categories');
  const weapons = el('div', 'buy-menu__weapons');
  weapons.setAttribute('role', 'group');
  const skins = el('section', 'buy-menu__skins');
  const skinHead = el('div', 'buy-menu__skins-head');
  const skinTitle = el('h3', 'buy-menu__skins-title');
  const skinCount = el('span', 'buy-menu__skins-count');
  skinHead.append(skinTitle, skinCount);
  const search = el('input', 'buy-menu__search');
  search.type = 'search';
  search.placeholder = 'Search';
  search.autocomplete = 'off';
  search.setAttribute('aria-label', 'Search finishes');
  search.hidden = true;
  const skinList = el('div', 'buy-menu__finishes');
  skinList.setAttribute('role', 'group');
  const skinNote = el('p', 'buy-menu__note');
  skinNote.hidden = true;
  skins.append(skinHead, search, skinList, skinNote);
  const columns = el('div', 'buy-menu__columns');
  columns.append(weapons, skins);
  const moreRow = el('div', 'buy-menu__more');
  const moreButton = el('button', 'setup-link', 'More weapons');
  moreButton.type = 'button';
  const moreNote = el('span');
  moreRow.append(moreButton, moreNote);
  moreRow.hidden = true;
  const moreList = el('div', 'buy-menu__add');
  moreList.setAttribute('role', 'group');
  moreList.setAttribute('aria-label', 'More weapons');
  moreList.hidden = true;
  root.append(tabs, columns, moreList, moreRow);

  const tabNodes = new Map();
  const weaponRows = new Map();
  let weaponOrder = '';
  let skinState = null;
  let finishRows = new Map();
  let finishKey = '';
  let queryText = '';
  let lastFinishes = [];
  let lastKey = null;

  function renderTabs(categories, category) {
    for (const item of categories) {
      let tab = tabNodes.get(item.id);
      if (!tab) {
        tab = el('button', 'buy-menu__tab');
        tab.type = 'button';
        tab.dataset.category = item.id;
        tab.append(el('kbd', 'buy-menu__key'), el('span'));
        tabs.append(tab);
        tabNodes.set(item.id, tab);
      }
      setText(tab.firstChild, String(item.key ?? ''));
      setText(tab.lastChild, item.label);
      tab.hidden = Boolean(item.hidden);
      tab.disabled = item.count === 0;
      setAttr(tab, 'aria-pressed', String(item.id === category));
      setAttr(tab, 'aria-label', `${item.label}${item.key ? `, key ${item.key}` : ''}`);
    }
  }

  function renderWeapons(entries, label) {
    setAttr(weapons, 'aria-label', `${label} weapons`);
    const order = entries.map(entry => entry.slot).join(',');
    if (order !== weaponOrder) {
      weaponOrder = order;
      const keep = new Set(entries.map(entry => String(entry.slot)));
      for (const [slot, row] of weaponRows) {
        if (!keep.has(slot)) { row.remove(); weaponRows.delete(slot); }
      }
      const nodes = entries.map(entry => {
        const key = String(entry.slot);
        let row = weaponRows.get(key);
        if (!row) { row = makeWeaponRow(entry); weaponRows.set(key, row); }
        return row;
      });
      weapons.replaceChildren(...nodes);
      if (!entries.length) {
        const empty = el('p', 'buy-menu__note', 'No weapons in this category.');
        weapons.append(empty);
      }
    }
    for (const entry of entries) patchWeaponRow(weaponRows.get(String(entry.slot)), entry);
  }

  function renderFinishes() {
    const state = skinState;
    if (!state) return;
    const visible = filterFinishes(lastFinishes, queryText);
    const key = `${state.key}|${lastFinishes.length}|${queryText}`;
    if (key !== finishKey) {
      finishKey = key;
      const keep = new Set(visible.map(finish => String(finish.id)));
      for (const [id, row] of finishRows) if (!keep.has(id)) finishRows.delete(id);
      const nodes = visible.map(finish => {
        const id = String(finish.id);
        let row = finishRows.get(id);
        if (!row) { row = makeFinishRow(finish); finishRows.set(id, row); }
        const nameNode = row.children[1];
        setText(nameNode, finish.name);
        setAttr(row, 'title', finish.name);
        return row;
      });
      skinList.replaceChildren(...nodes);
    }
    const wanted = state.selectedId == null ? '' : String(state.selectedId);
    for (const row of skinList.children) {
      const on = row.dataset.finish === wanted;
      setAttr(row, 'aria-pressed', String(on));
    }
    skinNote.hidden = visible.length > 0 || Boolean(state.busy);
    if (!skinNote.hidden) setText(skinNote, lastFinishes.length ? 'No finish matches that search.' : 'This weapon has no finishes.');
  }

  function renderSkins(next) {
    skinState = next ?? null;
    skins.hidden = !next;
    if (!next) return;
    const source = next.finishes ?? [];
    const changed = next.key !== lastKey || source.length !== lastFinishes.length ||
      source.some((finish, index) => finish.id !== lastFinishes[index]?.id);
    if (changed) {
      lastFinishes = source.map(finish => ({
        ...finish,
        label: finish.name,
        name: finish.kind === 'finish' ? prettyFinishName(finish.name, next.token) : finish.name,
      }));
      finishKey = '';
      finishRows = new Map();
      if (next.key !== lastKey) { queryText = ''; search.value = ''; }
      lastKey = next.key;
    }
    setText(skinTitle, next.title ?? 'Finishes');
    const count = lastFinishes.length > 1 ? lastFinishes.length - 1 : 0;
    setText(skinCount, next.busy ? 'Loading…' : count ? String(count) : '');
    search.hidden = lastFinishes.length < SKIN_SEARCH_FROM;
    renderFinishes();
  }

  function update(state) {
    const { categories = [], category, entries = [], skins: skinInput } = state;
    renderTabs(categories, category);
    renderWeapons(entries, categories.find(item => item.id === category)?.label ?? 'Weapons');
    renderSkins(skinInput);
  }

  search.addEventListener('input', () => {
    queryText = search.value;
    renderFinishes();
  });

  root.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (!target || !root.contains(target) || target.disabled) return;
    if (target.dataset.category !== undefined) onCategory?.(target.dataset.category);
    else if (target.dataset.slot !== undefined) onEquip?.(Number(target.dataset.slot));
    else if (target.dataset.finish !== undefined) {
      const finish = lastFinishes.find(item => String(item.id) === target.dataset.finish);
      if (finish) onFinish?.(finish);
    }
  });

  // Arrow keys move over the cards, and from the edge of the weapons to the finishes and back.
  root.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (!target) return;
    const column = target.closest('.buy-menu__weapons, .buy-menu__finishes');
    if (!column) return;
    const cards = [...column.querySelectorAll('button')];
    const to = gridStep(cards.length, cards.indexOf(target), event.code, columnsOf(column));
    if (to === null) return;
    let next = cards[to];
    if (to === cards.length && column === weapons) {
      next = skinList.querySelector('button[aria-pressed="true"]') ?? skinList.querySelector('button');
    } else if (to === -1 && column === skinList) {
      next = weapons.querySelector('.is-focused') ?? weapons.querySelector('button');
    }
    if (!next || next.disabled) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    next.scrollIntoView?.({ block: 'nearest' });
  });

  return {
    element: root,
    update,
    more: { row: moreRow, button: moreButton, note: moreNote, host: moreList, open(on) { tabs.hidden = columns.hidden = on; moreList.hidden = !on; } },
    /** The control focus should land on when the menu opens. */
    focusTarget: () => (moreList.hidden ? null : moreList.querySelector('h2')) ?? weapons.querySelector('.is-focused') ?? weapons.querySelector('button:not(:disabled)') ?? tabs.querySelector('button'),
  };
}
