// The crosshair part of the settings page: the controls, the preview and the Counter-Strike share codes.

import { CROSSHAIR_STYLES, crosshairFromCode, crosshairStyle, crosshairToCode, editCrosshair, normalizeCrosshair, styleCrosshair } from './crosshair.mjs';

/** What to say about a code that was just taken over. */
export function importedCodeNote(config) {
  const style = crosshairStyle(config);
  return `Using ${config.code}.${style.approximate ? ` The "${style.label}" style is drawn here as a cross; the code keeps it for the game.` : ''}`;
}

/**
 * `control(id)` finds the inputs, `presets` are the preset buttons' settings, `stageHeight()` is the picture's height in CSS
 * pixels and `onChange(config)` runs after each change made here. `config` is always the current crosshair.
 */
export function createCrosshairSettings({ control, stored, presets, fallback, stageHeight, onChange }) {
  let config = normalizeCrosshair(stored, presets[fallback]);
  const preview = control('ch-preview');
  const color = control('ch-color');
  control('ch-style').replaceChildren(...CROSSHAIR_STYLES.map(style => new Option(style.label, String(style.id))));

  // A code can hold sizes past the sliders' ends: they make room for the value in use, so moving another one keeps it.
  function showRange(id, value, text = value) {
    const input = control(id);
    input.dataset.max ??= input.max;
    input.dataset.min ??= input.min;
    input.max = String(Math.max(Number(input.dataset.max), Math.ceil(value)));
    input.min = String(Math.min(Number(input.dataset.min), Math.floor(value)));
    input.value = String(value);
    control(`${id}-val`).textContent = String(text);
  }

  function sync() {
    const listed = [...color.options].some(option => option.value === config.color);
    color.value = listed ? config.color : 'custom';
    control('ch-custom-row').hidden = listed;
    control('ch-custom-color').value = config.color;
    control('ch-style').value = String(crosshairStyle(config).id);
    showRange('ch-length', config.length);
    showRange('ch-thickness', config.thickness);
    showRange('ch-gap', config.gap);
    showRange('ch-alpha', config.alpha ?? 255, `${Math.round((config.alpha ?? 255) / 2.55)}%`);
    showRange('ch-outline-size', config.outlineThickness ?? 1);
    control('ch-outline').checked = config.outline;
    control('ch-dot').checked = config.dot;
    control('ch-tstyle').checked = Boolean(config.tStyle);
    styleCrosshair(preview, config, { stageHeight: stageHeight(), pixelRatio: window.devicePixelRatio || 1 });
  }

  function use(next, note = '') {
    config = next;
    control('ch-code-note').textContent = note;
    sync();
    onChange(config);
  }
  const edit = change => use(editCrosshair(config, change));

  /** Takes over a share code. Returns what to tell the player; throws when it is not one. */
  function importCode(text) {
    const next = crosshairFromCode(text);
    use(next, importedCodeNote(next));
    return importedCodeNote(next);
  }
  const code = game => crosshairToCode(config, { game, stageHeight: Math.round(stageHeight()) });

  function copy(game) {
    const input = control('ch-code');
    input.value = code(game);
    input.select();
    // The app window has no clipboard permission of its own; copying the selected text needs none.
    const copied = document.execCommand('copy');
    control('ch-code-note').textContent = copied ? `Copied ${input.value}` : 'Press Ctrl+C to copy the code.';
  }

  for (const [id, field] of [['ch-length', 'length'], ['ch-thickness', 'thickness'], ['ch-gap', 'gap'], ['ch-alpha', 'alpha'], ['ch-outline-size', 'outlineThickness']]) {
    control(id).oninput = () => edit({ [field]: control(id).valueAsNumber });
  }
  for (const [id, field] of [['ch-outline', 'outline'], ['ch-dot', 'dot'], ['ch-tstyle', 'tStyle']]) {
    control(id).onchange = () => edit({ [field]: control(id).checked });
  }
  control('ch-style').onchange = () => edit({ style: Number(control('ch-style').value) });
  color.onchange = () => {
    if (color.value !== 'custom') return edit({ color: color.value });
    control('ch-custom-row').hidden = false;
    control('ch-custom-color').focus();
  };
  control('ch-custom-color').oninput = () => edit({ color: control('ch-custom-color').value });
  for (const button of document.querySelectorAll('[data-ch-preset]')) {
    const preset = presets[button.dataset.chPreset];
    if (preset) button.onclick = () => use(normalizeCrosshair(preset));
  }
  const importTyped = () => {
    try { importCode(control('ch-code').value); } catch (error) { control('ch-code-note').textContent = error.message; }
  };
  control('ch-code-import').onclick = importTyped;
  control('ch-code').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); importTyped(); } };
  control('ch-code-copy').onclick = () => copy('cs2');
  control('ch-code-copy-csgo').onclick = () => copy('csgo');
  sync();

  return { get config() { return config; }, sync, importCode, code };
}
