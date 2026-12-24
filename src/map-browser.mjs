// The lobby's map picker: map pictures in groups, with search, favourites, recently played maps and the keyboard.
//
// The pure half (mapGroup, mapBrowserView, moveInGrid, ...) decides what is listed and where the arrow keys go. The DOM
// half keeps one tile per map for the whole session: an update that changes nothing touches nothing, pictures load only
// when their tile is near the screen, and nothing runs while a game or the editor is open.
//
// The Valorant maps are only listed when at least one of them is installed (offeredMaps).
//
// A map row is a src/prepared-catalog.cjs entry. Its group follows from its codename, so a new map needs no entry here;
// `group` on the row overrides that. Arms race and hostage maps of both games share a group: that is how they are looked
// for, and a CS:GO tile carries its mark.

import { offeredMaps } from './game-choices.mjs';

export const MAP_GROUPS = Object.freeze([
  { id: 'active', name: 'Active duty' },
  { id: 'cs2', name: 'CS2' },
  { id: 'csgo', name: 'CS:GO' },
  { id: 'arms', name: 'Arms race' },
  { id: 'hostage', name: 'Hostage' },
  { id: 'kz', name: 'KZ and surf' },
  { id: 'other', name: 'Other' },
].map(Object.freeze));
const GROUP_ORDER = new Map(MAP_GROUPS.map((group, index) => [group.id, index]));

export const RECENT_SHOWN = 4;
const RECENT_KEPT = 12;
const FAVOURITES_KEPT = 128;

const codeOf = row => String(row?.code ?? '').toLowerCase();
/** The codename without the CS:GO pack prefix: csgo_de_cache -> de_cache. */
export const bareMapCode = row => codeOf(row).replace(/^csgo_/, '');
const isCsgo = row => codeOf(row).startsWith('csgo_');
const isValorant = row => row?.game === 'valorant';

export function mapGroup(row) {
  if (GROUP_ORDER.has(row?.group)) return row.group;
  const bare = bareMapCode(row);
  if (row?.pool === 'lj' || /^(?:kz|bkz|xc|lj|surf|bhop)_/.test(bare)) return 'kz';
  if (!row?.external) return 'other';
  if (bare.startsWith('ar_')) return 'arms';
  if (bare.startsWith('cs_')) return 'hostage';
  if (isCsgo(row)) return 'csgo';
  return row.pool === 'comp' ? 'active' : 'cs2';
}
export const mapGroupName = row => MAP_GROUPS[GROUP_ORDER.get(mapGroup(row))].name;

/** The game a map comes from, for the picture beside the Play button and the loading screen. Empty for a map the catalogue does not know. */
export function mapGameName(row) {
  if (isCsgo(row)) return 'Counter-Strike: Global Offensive';
  if (mapGroup(row) === 'kz') return row.region ?? 'KZ';
  return row?.external ? 'Counter-Strike 2' : isValorant(row) ? 'Valorant' : '';
}

/** The mark on a tile, only where a map is not a plain CS2 one. */
export function mapTag(row) {
  if (row?.pool === 'lj') return 'LJ';
  const group = mapGroup(row);
  if (group === 'kz') return bareMapCode(row).split('_')[0].toUpperCase();
  if (isCsgo(row)) return 'CS:GO';
  return isValorant(row) ? 'VAL' : '';
}

/** The bomb sites an enemy can be sent to: none on arms race, hostage and KZ maps, three on the larger Valorant ones. */
export function mapSiteLetters(row) {
  if (/^(?:ar|cs)_/.test(bareMapCode(row)) || mapGroup(row) === 'kz') return [];
  const only = /^([AB]) Site\b/.exec(row?.sites ?? ''); // wingman and demolition maps have one
  if (only) return [only[1].toLowerCase()];
  return /\bC\b|\b3 Sites\b/.test(row?.sites ?? '') ? ['a', 'b', 'c'] : ['a', 'b'];
}

// Two installed maps can share a name (CS2's Mirage and CS:GO's). The first keeps it; later ones carry their game or
// group, so automated checks and screen readers can tell them apart.
export function mapLabels(maps) {
  const seen = new Set();
  return new Map(maps.map(row => {
    const label = seen.has(row.name) ? `${row.name} (${isCsgo(row) ? 'CS:GO' : mapGroupName(row)})` : row.name;
    seen.add(row.name);
    return [row.id, label];
  }));
}

const plain = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const squash = text => text.replace(/[^a-z0-9]+/g, '');
const searchText = new WeakMap();
function searchFor(row) {
  let entry = searchText.get(row);
  if (!entry) {
    // "Dust II" is also found as "dust 2" and "dust2".
    const name = plain(row.name).replace(/\bii\b/, 'ii 2');
    const code = codeOf(row);
    const text = [name, code, bareMapCode(row), mapGroupName(row), row.region, row.sites, row.tagline].map(plain).join(' ');
    searchText.set(row, entry = { name, code: bareMapCode(row), words: name.split(/\s+/), text,
      tight: [squash(plain(row.name)), squash(plain(row.name).replace(/\bii\b/, '2')), squash(code)].join(' ') });
  }
  return entry;
}

/** How well `row` fits the query: 0 is best, null is no match. */
export function mapSearchRank(row, query) {
  const wanted = plain(query).trim();
  if (!wanted) return 0;
  const entry = searchFor(row);
  const tight = squash(wanted);
  if (!wanted.split(/\s+/).every(word => entry.text.includes(word)) && !(tight && entry.tight.includes(tight))) return null;
  if (entry.name.startsWith(wanted) || (tight && entry.tight.startsWith(tight))) return 0;
  if (entry.words.some(word => word.startsWith(wanted))) return 1;
  if (entry.code.includes(wanted.replace(/\s+/g, '_')) || (tight && entry.tight.includes(tight))) return 2;
  return 3;
}

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });
// Active duty keeps the order of the catalogue, as the game lists it; the long groups are easier to scan by name.
const sortGroup = (id, rows) => id === 'active' ? rows : [...rows].sort(byName);

const kindOf = row => isValorant(row) ? 'valorant' : isCsgo(row) ? 'csgo' : mapGroup(row) === 'kz' ? 'kz' : 'cs2';
/** The maps the lobby may name at all: with the set-up those a player has or can get in the app, and what belongs to a pack of theirs. */
function listedMaps(catalogue, installed, makes) {
  const maps = offeredMaps(catalogue, installed);
  if (!makes) return maps;
  const kinds = new Set(maps.filter(row => installed.has(row.id)).map(kindOf));
  return maps.filter(row => installed.has(row.id) || makes(row.id) || (kindOf(row) !== 'cs2' && kinds.has(kindOf(row))));
}

/**
 * What the picker lists.
 *   maps         the catalogue rows; those of a game without an installed map are left out (offeredMaps)
 *   installed    Set of the ids whose packs are on this PC
 *   showMissing  also list the maps that are not installed
 *   makes(id)    whether the set-up of the app can make a map. Then a missing map it cannot make is only listed beside installed ones of its kind
 * Returns { group, chips: [{ id, name, count }], sections: [{ id, name, maps }], first, total, empty }. A map is listed
 * once: a favourite or recent one leaves its group's section for the top. `empty` says why nothing is listed:
 * 'nothing-installed', 'other-group', 'not-installed' (`absent` are the maps that match) or 'no-match'.
 */
export function mapBrowserView({ maps: catalogue, installed, query = '', group = 'all', favourites = [], recents = [], showMissing = false, makes = null }) {
  const maps = listedMaps(catalogue, installed, makes);
  const shown = maps.filter(row => showMissing || installed.has(row.id));
  const chips = MAP_GROUPS.map(({ id, name }) => ({ id, name, count: shown.filter(row => mapGroup(row) === id).length }))
    .filter(chip => chip.count);
  const active = chips.some(chip => chip.id === group) ? group : 'all';
  const inGroup = active === 'all' ? shown : shown.filter(row => mapGroup(row) === active);
  const starred = new Set(favourites);
  const searching = Boolean(plain(query).trim());
  const sections = [];
  const add = (id, name, rows) => { if (rows.length) sections.push({ id, name, maps: rows }); };

  if (searching) {
    const ranked = inGroup.map((row, index) => ({ row, index, rank: mapSearchRank(row, query), star: starred.has(row.id) ? 0 : 1 }))
      .filter(entry => entry.rank !== null)
      .sort((a, b) => a.rank - b.rank || a.star - b.star || a.index - b.index);
    add('results', ranked.length === 1 ? '1 map' : `${ranked.length} maps`, ranked.map(entry => entry.row));
  } else {
    const byId = new Map(inGroup.map(row => [row.id, row]));
    const used = new Set();
    const take = ids => ids.map(id => byId.get(id)).filter(row => row && !used.has(row.id) && used.add(row.id));
    add('favourites', 'Favourites', take(inGroup.filter(row => starred.has(row.id)).map(row => row.id)));
    add('recent', 'Recently played', take(recents.filter(id => byId.has(id) && !used.has(id)).slice(0, RECENT_SHOWN)));
    for (const { id, name } of MAP_GROUPS) {
      add(id, name, sortGroup(id, inGroup.filter(row => mapGroup(row) === id && !used.has(row.id))));
    }
  }
  const total = sections.reduce((sum, section) => sum + section.maps.length, 0);
  let empty = '', absent = [];
  if (!total) {
    const found = rows => rows.filter(row => mapSearchRank(row, query) !== null), matches = rows => found(rows).length > 0;
    if (!installed.size && !searching) empty = 'nothing-installed';
    else if (active !== 'all' && matches(shown)) empty = 'other-group';
    else if (!showMissing && matches(maps)) { empty = 'not-installed'; absent = found(maps); }
    else empty = 'no-match';
  }
  return { group: active, chips: [{ id: 'all', name: 'All', count: shown.length }, ...chips], sections,
    first: sections[0]?.maps[0]?.id ?? null, total, empty, absent };
}

/**
 * The map an arrow, Home, End or Page key leads to from `id`. Sections start on a new row, so up and down follow the
 * tiles as they are drawn, `columns` to a row. Returns null for any other key and stays put at an edge.
 */
export function moveInGrid(sections, id, key, columns) {
  const list = sections.flatMap(section => section.maps.map(row => row.id));
  if (!list.length) return null;
  const at = list.indexOf(id);
  if (key === 'Home') return list[0];
  if (key === 'End') return list.at(-1);
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (at < 0) return list[0];
    return list[Math.min(list.length - 1, Math.max(0, at + (key === 'ArrowRight' ? 1 : -1)))];
  }
  const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -3, PageDown: 3 }[key];
  if (!step) return null;
  if (at < 0) return list[0];
  const width = Math.max(1, Math.floor(columns) || 1);
  const rows = sections.flatMap(section => {
    const ids = section.maps.map(row => row.id);
    return Array.from({ length: Math.ceil(ids.length / width) }, (_, index) => ids.slice(index * width, (index + 1) * width));
  });
  const row = rows.findIndex(ids => ids.includes(id));
  const target = rows[Math.min(rows.length - 1, Math.max(0, row + step))];
  return target === rows[row] ? id : target[Math.min(target.length - 1, rows[row].indexOf(id))];
}

const idList = (value, limit) => [...new Set((Array.isArray(value) ? value : [])
  .filter(id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)))].slice(0, limit);

/** The saved half of the picker, whatever an older or damaged settings file holds. */
export function normalizeMapBrowserState(value) {
  return {
    favourites: idList(value?.favourites, FAVOURITES_KEPT),
    recents: idList(value?.recents, RECENT_KEPT),
    group: GROUP_ORDER.has(value?.group) ? value.group : 'all',
    showMissing: value?.showMissing === true,
  };
}
export const withRecentMap = (recents, id) => [id, ...recents.filter(entry => entry !== id)].slice(0, RECENT_KEPT);

/** Your longest jump saved on a map, the best kind first: "Best LJ 268 u". */
export function jumpRecordLabel(record) {
  const kind = ['LJ', 'BHOP', 'JB', 'EB'].find(name => record?.[name] > 0);
  return kind ? `Best ${kind} ${record[kind]} u` : '';
}

// ── DOM ──

// The maps CS2 or CS:GO ships a badge for, drawn from the game files by tools/cs2/export-map-pictures.mjs. Both versions
// of a map use the badge of its bare codename, CS2's where it has one.
export const MAP_BADGES = Object.freeze(new Set(['ar_baggage', 'ar_pool_day', 'ar_shoots', 'ar_shoots_night', 'cs_italy',
  'cs_office', 'de_ancient', 'de_ancient_night', 'de_anubis', 'de_cache', 'de_cbble', 'de_debris', 'de_dust', 'de_dust2',
  'de_eldorado', 'de_inferno', 'de_mirage', 'de_nuke', 'de_overpass', 'de_poseidon', 'de_train', 'de_vertigo',
  'ar_dizzy', 'ar_lunacy', 'ar_monastery', 'cs_agency', 'cs_assault', 'cs_militia', 'de_bank', 'de_boyard', 'de_canals',
  'de_chalice', 'de_lake', 'de_safehouse', 'de_shortdust', 'de_shortnuke', 'de_stmarc', 'de_sugarcane', 'de_tuscan', 'gd_cbble']));
const PICTURES = 'assets/map-thumbs/';
export const mapPictureUrl = row => `${PICTURES}${row.code}.jpg`;
export const mapBadgeUrl = row => MAP_BADGES.has(bareMapCode(row)) ? `${PICTURES}badge-${bareMapCode(row)}.png` : null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }
function setAttr(node, name, value) { if (node.getAttribute(name) !== value) node.setAttribute(name, value); }

const SVG = 'http://www.w3.org/2000/svg';
function icon(path, size) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(SVG, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}
const STAR = 'M8 1.6l1.95 4.05 4.45.6-3.25 3.1.8 4.42L8 11.65l-3.95 2.12.8-4.42L1.6 6.25l4.45-.6z';

/** An <img> that leaves its box (and its neutral background) behind when the file is missing. */
export function mapImage(className, src, { lazy = false, onMissing } = {}) {
  const image = el('img', className);
  image.alt = '';
  image.draggable = false;
  image.decoding = 'async';
  if (lazy) image.loading = 'lazy';
  image.addEventListener('error', () => { image.remove(); onMissing?.(); }, { once: true });
  image.src = src;
  return image;
}

function makeTile(row, label) {
  const tile = el('div', 'map-tile');
  const card = el('button', 'map-tab map-card');
  card.type = 'button';
  card.tabIndex = -1;
  card.dataset.mapName = label;
  card.dataset.mapId = row.id;
  card.dataset.mapCode = row.code;
  card.title = [row.name, row.sites ?? row.region, row.tagline].filter(Boolean).join('\n');
  const picture = el('span', 'map-card-picture');
  picture.append(mapImage('map-card-thumb', mapPictureUrl(row), { lazy: true, onMissing: () => card.classList.add('no-picture') }));
  const text = el('span', 'map-card-text');
  const note = el('span', 'map-card-note');
  // The CS:GO note on the tile already says what the name says in brackets.
  text.append(el('span', 'map-card-name', row.name.replace(/ \(CS:GO\)$/, '')), note);
  card.append(picture, text);
  const star = el('button', 'map-star');
  star.type = 'button';
  star.tabIndex = -1;
  star.dataset.mapStar = row.id;
  star.append(icon(STAR, 14));
  tile.append(card, star);
  return { row, label, tile, card, star, note };
}

const EMPTY_TEXT = {
  'nothing-installed': 'No maps are installed. Each map pack is a folder in your maps folder.',
  'can-set-up': 'No maps yet. cs-sim makes them from Counter-Strike 2. Without the game it can download the files it needs from Steam.',
  'other-group': 'No map in this group matches.',
  'not-installed': 'That map is not installed.',
  'several-not-installed': 'These maps are not installed.',
  'no-match': 'No map matches this search.',
};

/**
 * Mounts the picker on the lobby's own elements.
 *   maps              catalogue rows, in order
 *   state             what normalizeMapBrowserState returns; kept up to date in place
 *   onChoose(row)     an installed map was picked        onPlay(row)      Enter or a double click on the picked map
 *   onMissing(row)    a map without a pack was picked    onChange()       favourites or filters changed: save them
 *   onOpenFolder()    show the map folder                onCheck()        look for new map packs
 *   onSetup()         make maps from the game or its files from Steam (setup-panel.mjs), offered while update() says `setup`. Which maps that can
 *                     make is update()'s `makes`, null where there is no set-up
 */
/** What the list says about folders of maps the app has no entry for. Empty without any. */
export function unknownMapsText(names) {
  if (!names?.length) return '';
  const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  return names.length === 1 ? `${shown} is in your maps folder, but cs-sim doesn't know this map, so it can't be played.`
    : `${shown} are in your maps folder, but cs-sim doesn't know these maps, so they can't be played.`;
}

export function createMapBrowser({ search, chips, missingToggle, grid, maps, state, onChoose, onPlay, onMissing, onChange, onOpenFolder, onCheck, onSetup }) {
  const labels = mapLabels(maps);
  const rows = new Map(maps.map(row => [row.id, row]));
  const tiles = new Map();
  let installed = new Set();
  let selectedId = '';
  let disabled = false;
  let visible = false;
  let setup = false;
  let makes = null;
  // The first look at a library without maps is over.
  let begun = false;
  let unknown = '';
  let query = '';
  let focusId = null;
  let view = null;
  let drawn = '';

  const tileFor = row => {
    let entry = tiles.get(row.id);
    if (!entry) tiles.set(row.id, entry = makeTile(row, labels.get(row.id)));
    return entry;
  };

  function drawChips() {
    // One group needs no filter.
    chips.hidden = view.chips.length < 3;
    const have = new Map([...chips.children].map(chip => [chip.dataset.mapFilter, chip]));
    const nodes = view.chips.map(({ id, name, count }) => {
      let chip = have.get(id);
      if (!chip) {
        chip = el('button', 'lobby-filter', name);
        chip.type = 'button';
        chip.dataset.mapFilter = id;
      }
      setAttr(chip, 'title', count === 1 ? '1 map' : `${count} maps`);
      setAttr(chip, 'aria-pressed', String(id === view.group));
      return chip;
    });
    if (nodes.length !== chips.children.length || nodes.some((node, index) => node !== chips.children[index])) chips.replaceChildren(...nodes);
    const missing = listedMaps(maps, installed, makes).filter(row => !installed.has(row.id)), canAdd = Boolean(makes) && missing.some(row => makes(row.id));
    // Without any map there is the button that makes the first one, and that lets others be picked too.
    missingToggle.hidden = !missing.length || (canAdd && !installed.size && !state.showMissing);
    setAttr(missingToggle, 'aria-pressed', String(state.showMissing));
    setText(missingToggle, canAdd ? 'Add maps' : `${missing.length} not installed`);
    missingToggle.title = state.showMissing ? 'Hide the maps that are not installed' : canAdd ? 'Also list the maps that are not installed, to add them' : 'Also list the maps that are not installed';
  }

  function emptyState() {
    const box = el('div', 'lobby-empty');
    const offer = view.empty === 'nothing-installed' && setup;
    box.append(el('p', '', EMPTY_TEXT[offer ? 'can-set-up' : view.absent.length > 1 ? 'several-not-installed' : view.empty]));
    const actions = el('div', 'lobby-empty-actions');
    const button = (text, run, className = offer ? 'quiet' : '', row = actions) => {
      const node = el('button', className, text);
      node.type = 'button';
      node.onclick = run;
      row.append(node);
    };
    if (offer) {
      const main = el('div', 'lobby-empty-actions');
      button('Set up maps', onSetup, 'primary', main);
      box.append(main);
    }
    if (view.empty === 'nothing-installed') {
      if (onOpenFolder) button('Open maps folder', onOpenFolder);
      if (onCheck) button('Check again', onCheck);
    }
    if (view.empty === 'other-group') button('Search all maps', () => { state.group = 'all'; onChange?.(); draw(); });
    if (view.empty === 'not-installed') {
      const [row] = view.absent, one = view.absent.length === 1;
      if (one && makes?.(row.id)) button(`Add ${row.name}`, () => onMissing?.(row));
      button(one ? 'Show it' : 'Show them', () => { state.showMissing = true; onChange?.(); draw(); });
    }
    if (query) button('Clear search', () => { setQuery(''); search.focus(); });
    box.append(actions);
    return box;
  }

  function patch(entry, section) {
    const { row, card, star, note } = entry;
    const chosen = row.id === selectedId;
    const absent = !installed.has(row.id);
    const starred = state.favourites.includes(row.id);
    setAttr(card, 'aria-pressed', String(chosen));
    card.classList.toggle('is-missing', absent);
    // Under its own heading a CS:GO map needs no mark.
    setText(note, absent ? makes?.(row.id) ? 'Add' : 'Not installed' : section === 'csgo' ? '' : mapTag(row));
    if (card.disabled !== disabled) card.disabled = star.disabled = disabled;
    setAttr(star, 'aria-pressed', String(starred));
    const hint = starred ? `Remove ${entry.label} from favourites` : `Add ${entry.label} to favourites`;
    if (star.title !== hint) { star.title = hint; star.setAttribute('aria-label', hint); }
    // One tile is in the tab order; the arrow keys move between tiles.
    const reach = row.id === focusId ? 0 : -1;
    if (card.tabIndex !== reach) card.tabIndex = star.tabIndex = reach;
  }

  function draw() {
    view = mapBrowserView({ maps, installed, query, group: state.group, favourites: state.favourites, recents: state.recents,
      showMissing: state.showMissing, makes });
    drawChips();
    const listed = view.sections.flatMap(section => section.maps);
    if (!listed.some(row => row.id === focusId)) focusId = listed.some(row => row.id === selectedId) ? selectedId : view.first;
    const key = JSON.stringify([view.empty, view.empty && query, view.empty && setup, unknown, view.sections.map(section => [section.name, section.maps.map(row => row.id)])]);
    if (key !== drawn) {
      drawn = key;
      const focused = grid.contains(document.activeElement) ? document.activeElement : null;
      const nodes = view.empty ? [emptyState()] : view.sections.flatMap(section => {
        return [el('h2', 'map-section', section.name), ...section.maps.map(row => tileFor(row).tile)];
      });
      if (unknown) nodes.push(el('p', 'map-unknown', unknown));
      grid.replaceChildren(...nodes);
      // Starring a map moves its tile; the keyboard stays on it.
      if (focused?.isConnected && focused !== document.activeElement) focused.focus({ preventScroll: true });
    }
    patchAll();
  }

  function patchAll() {
    for (const section of view.sections) for (const row of section.maps) patch(tileFor(row), section.id);
  }

  function setQuery(next) {
    query = next;
    if (search.value !== next) search.value = next;
    if (visible) draw();
    grid.scrollTop = 0;
  }

  function focusTile(id) {
    const entry = tiles.get(id);
    if (!entry) return;
    focusId = id;
    patchAll();
    entry.card.focus();
  }

  function choose(id, { play = false } = {}) {
    const row = rows.get(id);
    if (!row || disabled) return;
    focusId = id;
    if (!installed.has(id)) { onMissing?.(row); return; }
    if (id !== selectedId) onChoose(row);
    if (play && id === selectedId) onPlay?.(row);
  }

  grid.addEventListener('click', event => {
    const star = event.target.closest?.('.map-star');
    if (star) {
      const id = star.dataset.mapStar;
      state.favourites = state.favourites.includes(id) ? state.favourites.filter(entry => entry !== id) : [...state.favourites, id].slice(-FAVOURITES_KEPT);
      onChange?.();
      draw();
      return;
    }
    const card = event.target.closest?.('.map-card');
    if (card) choose(card.dataset.mapId);
  });
  grid.addEventListener('dblclick', event => {
    const card = event.target.closest?.('.map-card');
    if (card) choose(card.dataset.mapId, { play: true });
  });
  chips.addEventListener('click', event => {
    const chip = event.target.closest?.('[data-map-filter]');
    if (!chip) return;
    state.group = chip.dataset.mapFilter;
    onChange?.();
    draw();
    grid.scrollTop = 0;
  });
  missingToggle.addEventListener('click', () => {
    state.showMissing = !state.showMissing;
    onChange?.();
    draw();
  });
  search.addEventListener('input', () => setQuery(search.value));

  const isField = target => Boolean(target?.closest?.('input, textarea, select, [contenteditable]'));
  document.addEventListener('keydown', event => {
    if (!visible || disabled || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
      document.querySelector('dialog[open]')) return;
    const { target, key } = event;
    if (target === search) {
      if (key === 'ArrowDown' && view.first) { event.preventDefault(); focusTile(view.first); }
      else if (key === 'Escape' && query) { event.preventDefault(); setQuery(''); }
      else if (key === 'Enter' && query && view.first && !event.repeat) { event.preventDefault(); choose(view.first); focusTile(view.first); }
      return;
    }
    if (isField(target)) return;
    const card = target?.closest?.('.map-card');
    if (card && key === 'Enter') {
      // The first Enter picks the map, the next one plays it, as a double click does.
      event.preventDefault();
      if (!event.repeat) choose(card.dataset.mapId, { play: card.dataset.mapId === selectedId });
      return;
    }
    const onGrid = grid.contains(target) || target === document.body;
    if (onGrid && /^(?:Arrow|Home$|End$|Page)/.test(key)) {
      const from = target === document.body ? null : target.closest?.('.map-tile')?.querySelector('.map-card')?.dataset.mapId;
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      const next = from ? moveInGrid(view.sections, from, key, columns) : focusId;
      if (!next) return;
      event.preventDefault();
      if (from === next && key === 'ArrowUp') search.focus();
      else focusTile(next);
      return;
    }
    if (key === 'Escape' && query) { event.preventDefault(); setQuery(''); return; }
    // Typing anywhere in the lobby searches: the key press lands in the box that has just been focused.
    if (key.length === 1 && key !== ' ') search.focus();
  });

  return {
    state,
    /** Called with the lobby's state on every page refresh. Does nothing while the lobby is not on screen. */
    update(next) {
      const opened = next.visible && !visible;
      visible = next.visible;
      if (!visible) return;
      const picked = next.selectedId !== selectedId;
      ({ selectedId, installed, disabled } = next);
      setup = Boolean(next.setup && onSetup);
      makes = next.makes ?? null;
      unknown = unknownMapsText(next.unknown);
      // A player without maps finds the button that makes the first one, not the list they opened the last time.
      if (makes && !disabled && !begun) { begun = true; if (!installed.size) state.showMissing = false; }
      if (picked && !grid.contains(document.activeElement)) focusId = selectedId;
      draw();
      if (opened || picked) tiles.get(selectedId)?.card.scrollIntoView({ block: 'nearest' });
    },
    /** Lists the maps that are not installed too, and puts the keyboard on the first of them. */
    showMissing() {
      state.showMissing = true;
      state.group = 'all';
      onChange?.();
      setQuery('');
      const row = view?.sections.flatMap(section => section.maps).find(row => !installed.has(row.id));
      if (visible && row) focusTile(row.id);
    },
    /** Folds them away again: one was picked. */
    hideMissing() {
      if (!state.showMissing) return;
      state.showMissing = false;
      onChange?.();
      if (visible) draw();
    },
    /** Puts the keyboard on the maps, or on the button an empty list has. */
    focus() {
      const button = grid.querySelector('.lobby-empty button');
      if (button) button.focus();
      else if (focusId) focusTile(focusId);
    },
    played(id) {
      state.recents = withRecentMap(state.recents, id);
      onChange?.();
    },
  };
}

/** The picked map's picture, name and best jump above the Play button. */
export function createMapHero({ hero, title, about, record }) {
  let shown = null;
  return (row, best) => {
    const label = jumpRecordLabel(best);
    record.hidden = !label;
    setText(record, label);
    if (shown === row.id) return;
    shown = row.id;
    // The new picture goes below the old one, which stays until this one can be drawn, so the box never flashes empty.
    const clear = () => {
      if (shown === row.id) for (const other of hero.querySelectorAll('.lobby-hero-picture')) if (other !== picture) other.remove();
    };
    const picture = mapImage('lobby-hero-picture', mapPictureUrl(row), { onMissing: () => { clear(); if (shown === row.id) hero.hidden = true; } });
    picture.addEventListener('load', () => { clear(); if (shown === row.id) hero.hidden = false; }, { once: true });
    hero.prepend(picture);
    setText(title, row.name);
    const game = mapGameName(row), where = row.sites ?? row.region;
    setText(about, where && where !== game ? `${game}, ${where}` : game);
  };
}
