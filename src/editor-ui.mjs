// The rows of the properties panel as code, for panels that are built by a feature (editor-registry.mjs) instead of written in the page.
// They use the page's own classes, so they look and behave like the rest. Each returns { el, set } unless said otherwise; `set` shows a
// value without running the control's callback.

const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);

export const note = text => make('p', 'fine-print', { textContent: text });

/** A row of buttons: [{ text, title, run, id, danger, primary }]. `el.children` are the buttons, in order. */
export function buttons(rows, { columns } = {}) {
  const el = make('div', 'row ed-buttons');
  if (columns) { el.style.gridAutoFlow = 'row'; el.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`; }
  el.append(...rows.map(({ text, title = '', run, command, danger }) => {
    const button = make('button', danger ? 'ed-remove' : '', { type: 'button', textContent: text, title });
    // A button of a command runs it like its key, and shows that key (editor-settings.mjs fills it in).
    if (command) {
      button.dataset.command = command;
      button.append(make('kbd'));
    } else button.addEventListener('click', run);
    return button;
  }));
  return el;
}

/**
 * A slider with its value on it. Double click puts `reset` back. `typed` is for one that does not hold the number it says:
 * `show` turns what it holds into that number and `read` turns a typed one back (stage-menu.mjs).
 */
export function slider({ label, min, max, step, value = min, format = String, input, reset, typed, title = '' }) {
  const el = make('label', 'look', { title });
  const range = make('input', '', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  range.setAttribute('aria-label', label);
  if (typed) range.typedValue = typed;
  const output = make('output');
  const show = () => { output.textContent = format(range.valueAsNumber); };
  range.addEventListener('input', () => { show(); input(range.valueAsNumber); });
  if (reset !== undefined) {
    // What the right-click menu asks (stage-menu.mjs).
    range.dataset.resets = '';
    range.addEventListener('dblclick', () => { range.value = String(reset); show(); input(reset); });
  }
  el.append(make('span', '', { textContent: label }), range, output);
  show();
  return { el, input: range, set(next, { disabled = false } = {}) { range.value = String(next); range.disabled = disabled; show(); } };
}

/** A dropdown: options [[value, text], ...]. */
export function select({ label, options, change, title = '' }) {
  const el = make('label', 'look', { title });
  const list = make('select');
  list.setAttribute('aria-label', label);
  list.append(...options.map(([value, textContent]) => make('option', '', { value, textContent })));
  list.addEventListener('change', () => change(list.value));
  el.append(make('span', '', { textContent: label }), list);
  return { el, input: list, set(value, { disabled = false } = {}) { list.value = value; list.disabled = disabled; } };
}

export function check({ label, change, title = '' }) {
  const el = make('label', 'check', { title });
  const box = make('input', '', { type: 'checkbox' });
  box.addEventListener('change', () => change(box.checked));
  el.append(box, ` ${label}`);
  return { el, input: box, set(on, { disabled = false } = {}) { box.checked = on; box.disabled = disabled; } };
}

/** A field you type in. `commit(text)` runs on Enter and when you leave it, and answers false to refuse: the old text comes back. */
export function field({ label, commit, title = '', placeholder = '' }) {
  const el = make('label', 'look ed-typed', { title });
  const input = make('input', '', { type: 'text', spellcheck: false, autocomplete: 'off', placeholder });
  input.setAttribute('aria-label', label);
  let shown = '';
  const put = () => {
    if (input.value === shown) return;
    if (commit(input.value) === false) input.value = shown;
  };
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', put);
  input.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.code === 'Enter' || event.code === 'NumpadEnter') { event.preventDefault(); input.blur(); }
    if (event.code === 'Escape') { event.preventDefault(); input.value = shown; input.blur(); }
  });
  el.append(make('span', '', { textContent: label }), input);
  return { el, input, set(text, { disabled = false } = {}) { shown = text; if (document.activeElement !== input) input.value = text; input.disabled = disabled; } };
}
