// The rows of a search result, and the search field in the head of the panel: it finds a setting by its name, by an older name or by a
// word for it (editor-words.mjs), and opens the place it is in. The search of everything (Ctrl+K) is editor-shell.mjs's.
import { fuzzySearch } from './fuzzy-search.mjs';

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
/** The panel shows this many: more is a list to read, not an answer. */
export const FOUND_LIMIT = 24;

/** The settings that fit `query`, best first. Rows are { label, group, words }. */
export const findSettings = (query, rows) => fuzzySearch(query, rows, row => ({ label: row.label, extra: `${row.group} ${row.words}` })).slice(0, FOUND_LIMIT);

/** Fills `list` with result rows. `run(index)` picks one, `point(index)` marks the one under the pointer. */
export function showResults(list, rows, { choice, run, point }) {
  list.replaceChildren(...rows.map((row, index) => {
    const option = el('div', 'ed-palette-row');
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(index === choice));
    option.setAttribute('aria-disabled', String(Boolean(row.item?.disabled)));
    option.append(el('span', 'ed-palette-label', { textContent: row.label }), el('span', 'ed-palette-group', { textContent: row.group }));
    if (row.key) option.append(el('kbd', '', { textContent: row.key }));
    option.onpointermove = () => point(index);
    option.onclick = () => run(index);
    return option;
  }));
  if (!rows.length) list.append(el('p', 'ed-palette-empty', { textContent: 'No results.' }));
}
export function markResult(list, choice) {
  for (const [index, option] of [...list.children].entries()) {
    option.setAttribute('aria-selected', String(index === choice));
    if (index === choice) option.scrollIntoView({ block: 'nearest' });
  }
}

/** `rows()` are the settings there are now, `reveal(row)` shows one. The pages give way to the results while something is typed. */
export function createFind({ $, rows, reveal }) {
  const input = $('ed-find'), list = $('ed-find-list'), clearButton = $('ed-find-clear'), pages = list.parentElement.querySelector('.ed-pages');
  let found = [], choice = 0;
  function render() {
    const query = input.value.trim();
    clearButton.hidden = !input.value;
    list.hidden = !query;
    pages.hidden = Boolean(query);
    if (!query) { found = []; list.replaceChildren(); return; }
    found = findSettings(query, rows());
    choice = 0;
    showResults(list, found, { choice, run, point: index => { if (choice !== index) { choice = index; markResult(list, choice); } } });
  }
  function clear() {
    if (!input.value) return;
    input.value = '';
    render();
  }
  function run(index) {
    const row = found[index];
    if (!row) return;
    clear();
    // The keyboard belongs to what was found, or to the editor again.
    input.blur();
    reveal(row);
  }
  input.addEventListener('input', render);
  input.addEventListener('keydown', event => {
    if (event.code === 'ArrowDown' || event.code === 'ArrowUp') {
      event.preventDefault();
      if (!found.length) return;
      choice = (choice + (event.code === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
      markResult(list, choice);
    } else if (event.code === 'Enter' || event.code === 'NumpadEnter') { event.preventDefault(); run(choice); }
    else if (event.code === 'Escape') {
      // Esc is the editor's too: here it only ends the search.
      event.preventDefault();
      event.stopPropagation();
      clear();
      input.blur();
    }
  });
  clearButton.addEventListener('click', () => { clear(); input.focus(); });
  return { clear };
}
