// Builds the rooms of the properties panel (editor-rooms.mjs): a page per room, its folds, and every section put where the table says.
// Which folds are open is kept in the browser. editor-shell.mjs owns the tabs and calls this.
import { foldFor, foldValue, placeOf, ROOMS } from './editor-rooms.mjs';
import { FOLD_WORDS, SETTING_WORDS } from './editor-words.mjs';

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

/** Whether `node` or something around it inside `box` is taken away for now. */
const hiddenIn = (node, box) => { const away = node.closest('[hidden]'); return away !== null && away !== box && box.contains(away); };

/** `stored` is what was open last time ({ fold id: open }), `keep(state)` saves it, `changed()` runs when a fold opened or closed. */
export function createRoomsView({ $, stored, keep, changed }) {
  const state = { ...stored };
  const folds = new Map();
  const pages = new Map();
  for (const room of ROOMS) {
    const page = $(`editor-${room.id}`);
    const foot = page.querySelector('.ed-export-foot');
    pages.set(room.id, page);
    for (const { id, title, open = false, plain = false, parts } of room.folds) {
      const node = el(plain ? 'div' : 'details', plain ? 'ed-fold is-plain' : 'ed-fold');
      node.dataset.foldId = id;
      const body = el('div', 'ed-fold-body');
      const value = el('output', 'ed-fold-value');
      if (!plain) {
        const head = el('summary');
        head.append(el('span', 'ed-fold-title', { textContent: title }), value);
        node.append(head);
        node.open = state[id] ?? open;
        node.addEventListener('toggle', () => {
          if (state[id] !== node.open && (id in state || node.open !== open)) { state[id] = node.open; keep(state); }
          changed(id);
        });
        // The mouse leaves the keyboard to the editor: Space plays, it does not fold.
        head.addEventListener('pointerup', () => head.blur());
      }
      node.append(body);
      page.insertBefore(node, foot);
      folds.set(id, { id, room: room.id, node, body, value, parts, plain, title });
    }
  }

  /** Puts a section in its fold, in the table's order. */
  function put(section, page) {
    const { fold: id, part } = foldFor(section.dataset.panel, page);
    const { body, parts } = folds.get(id);
    const at = name => { const index = parts.indexOf(name); return index < 0 ? parts.length : index; };
    body.insertBefore(section, [...body.children].find(other => at(other.dataset.panel) > at(part)) ?? null);
  }
  for (const section of document.querySelectorAll('.inspector [data-panel]')) put(section);
  $('ed-sections')?.remove();
  // The fog's colour stands with the fog; the other light colours stay together.
  $('look-fog')?.closest('label').after($('look-fogColor').closest('label'));

  /** After a section came, went or was hidden: a fold's own section needs no title under the fold's, and an empty fold is away. */
  function tidy() {
    for (const { node, body, parts, plain, title } of folds.values()) {
      let first = true;
      for (const section of body.children) {
        // Sections of an open list keep their titles (Range and Video of the Export page).
        const lead = !section.hidden && first && !(plain && title) && section.dataset.panel === parts[0];
        if (!section.hidden) first = false;
        section.classList.toggle('is-lead', lead);
      }
      node.hidden = first;
    }
  }
  let shown = null;
  /** The words on the headers. `more` are those the film does not know ({ fold id: text }). */
  function values(film, more) {
    const key = JSON.stringify(more);
    if (shown?.film === film && shown.key === key) return;
    shown = { film, key };
    for (const { id, value, plain } of folds.values()) {
      if (plain) continue;
      const text = more[id] ?? foldValue(id, film);
      if (value.textContent !== text) { value.textContent = text; value.title = text; }
    }
  }
  /** Opens the fold a section, a fold or an old page is in, and answers its room and the element to bring in view. */
  function open(id) {
    const place = placeOf(id);
    if (!place) return null;
    const fold = place.fold && folds.get(place.fold);
    if (fold && !fold.plain) fold.node.open = true;
    const section = place.part && fold.body.querySelector(`[data-panel="${place.part}"]`);
    return { room: place.room, node: section && !section.classList.contains('is-lead') ? section : fold?.node ?? null };
  }
  tidy();
  return { put, tidy, values, open,
    /** Whether somebody looking at the panel sees this fold open. */
    showing: id => { const fold = folds.get(placeOf(id)?.fold); return Boolean(fold && !pages.get(fold.room).hidden && !fold.node.hidden && (fold.plain || fold.node.open)); },
    /** Every tab, section and control with a name that is there to be used, for the search: { label, group, words, row, fold }. */
    controls() {
      const rows = [];
      for (const room of ROOMS) {
        rows.push({ label: room.label, group: room.tab === false ? 'Page' : 'Tab', words: FOLD_WORDS[room.id] ?? '', fold: room.id });
        for (const { id, title } of room.folds) {
          const fold = folds.get(id);
          if (fold.node.hidden) continue;
          if (!fold.plain) rows.push({ label: title, group: room.label, words: FOLD_WORDS[id] ?? '', row: fold.node, fold: id });
          const group = [room.label, !fold.plain && title].filter(Boolean).join(' › ');
          for (const section of fold.body.children) {
            if (section.hidden) continue;
            const head = section.querySelector('.ed-sec-head > span')?.textContent;
            if (head && !section.classList.contains('is-lead') && head !== title && section.dataset.panel !== 'exportHud') rows.push({ label: head, group, words: FOLD_WORDS[head] ?? '', row: section, fold: id });
            for (const row of section.querySelectorAll('.look, .check, .ed-row, .ed-buttons > button')) {
              // A setting that can have keyframes has its diamond before the name; a small text beside a name is not part of it.
              const label = row.matches('button') ? row.dataset.command ? '' : row.textContent.trim()
                : row.matches('.check') ? (row.querySelector('.ed-check-text')?.firstChild ?? row).textContent.trim() : [...row.querySelectorAll('span')].map(node => node.textContent.trim()).find(Boolean);
              if (label && !hiddenIn(row, fold.body)) rows.push({ label, group, words: SETTING_WORDS[label] ?? '', row, fold: id });
            }
          }
        }
      }
      return rows;
    } };
}
