// Controls for settings of the look in panels built by code (look-tools.mjs): a slider, a colour or a dropdown with its key diamond, made
// from what the look says about the setting (look-extra.mjs). Each shows the look at the playhead and changes it as one step to undo,
// like the sliders the editor builds itself (replay-editor.mjs).
import { LOOK_COLORS, LOOK_FIELDS } from './editor-look.mjs';
import { LOOK_CHOICES } from './look-extra.mjs';
import { formatValue } from './graph-editor.mjs';
import { select, slider } from './editor-ui.mjs';

/** The options of a dropdown, only touched when they are others than before. */
export function fillOptions(list, options) {
  const signature = JSON.stringify(options);
  if (list.dataset.options === signature) return;
  list.dataset.options = signature;
  list.replaceChildren(...options.map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
}

export function createLookControls({ editor }) {
  const rows = new Set();
  const change = (label, values, gesture) => editor.updateLook(label, { ...values, preset: 'custom' }, gesture);

  /**
   * The control of `prop`, as an element. `label`, a shorter `text` for the row and `title` are optional, `when(look)` hides the row while it has nothing to say,
   * `options(look)` gives a dropdown's choices as they are now ([[value, text]]), and `also(value, look)` returns more settings to change with it.
   */
  function control(prop, { label: own, text = own ?? editor.labelFor(prop), title = '', when, options, also = () => ({}), min, max } = {}) {
    const field = LOOK_FIELDS[prop], label = own ?? editor.labelFor(prop);
    let row, set;
    const put = (value, gesture) => { if (editor.enabled()) change(own ?? editor.labelFor(prop), { ...also(value, editor.film.look), [prop]: value }, gesture); };
    if (field) {
      const built = slider({ label, title, min: min ?? field.min, max: max ?? field.max, step: field.step, value: field.value, reset: field.value, format: value => formatValue(prop, value),
        input: value => put(value, `look-${prop}`) });
      row = built.el;
      built.input.id = `look-${prop}`;
      set = (value, off) => { built.set(value, { disabled: off }); row.querySelector('output').classList.toggle('is-default', value === field.value); };
    } else if (Object.hasOwn(LOOK_COLORS, prop)) {
      row = Object.assign(document.createElement('label'), { className: 'look ed-swatch', title });
      const input = Object.assign(document.createElement('input'), { type: 'color', id: `look-${prop}` });
      input.setAttribute('aria-label', label);
      input.addEventListener('input', () => put(input.value, prop));
      row.append(Object.assign(document.createElement('span'), { textContent: label }), input);
      set = (value, off) => { input.value = value; input.disabled = off; };
    } else {
      const choices = look => options?.(look) ?? LOOK_CHOICES[prop].options;
      const built = select({ label, title, options: [], change: value => put(value) });
      row = built.el;
      built.input.id = `look-${prop}`;
      set = (value, off, look) => { fillOptions(built.input, choices(look)); built.set(value, { disabled: off }); };
    }
    row.querySelector('span').textContent = text;
    editor.addDiamond(prop, row);
    rows.add({ prop, row, set, when });
    return row;
  }
  /** Shows the look on every control; `look` is the film's at the playhead. */
  function refresh(look = editor.film.look) {
    const off = !editor.enabled();
    for (const { prop, row, set, when } of rows) {
      set(look[prop], off, look);
      // A setting with keys shows even while the one it depends on is off.
      row.hidden = Boolean(when) && !when(look) && !editor.lookTracks[prop];
    }
  }
  editor.onLook(refresh);
  return { control, change, refresh };
}
