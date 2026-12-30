// The right-click menus of the picture and of the sliders beside it. Over the picture the right button also looks around, so the menu
// belongs to a short press that did not move.
import { openContextMenu } from './context-menu.mjs';
import { keymap, keyName } from './editor-keys.mjs';

const TAP_MS = 350;
const TAP_PIXELS = 4;
/** Whether a press of the right button was a click for the menu and not a look around. */
export const isTap = ({ ms, moved }) => ms <= TAP_MS && moved <= TAP_PIXELS;

const CAMERAS = [['pov', 'First person', 'cameraPov'], ['free', 'Free cam', 'cameraFree'], ['follow', 'Third person', 'cameraFollow'], ['wide', 'Wide', 'cameraWide'], ['path', 'Camera path', 'cameraPath']];
const keyOf = id => keyName(keymap.keys(id).find(Boolean));

/** `handles` answers first when a camera key is under the pointer (path-handles.mjs); `mode()` is the camera shown. */
export function createStageMenu({ stage, editor, handles, mode, point = () => null, aim = null, flying = () => false }) {
  const { registry, keyboard } = editor;
  /** A registered command as a menu item, or nothing when this build does not have it. */
  const command = id => {
    const row = registry.commands.get(id);
    return row && { label: row.label, key: keyOf(id), disabled: row.when?.() === false, ...(row.checked && { checked: row.checked() }), run: () => keyboard.run(id) };
  };
  function open(event) {
    if (handles.menu(event)) return;
    const spot = aim && point(event), keys = editor.selection.camera?.times.length ?? 0;
    openContextMenu(event.clientX, event.clientY, [
      { label: 'Add camera keyframe', key: keyOf('addKey'), run: () => keyboard.run('addKey') },
      // Over the sky there is no position to look at.
      ...(spot ? [{ label: keys > 1 ? `Aim ${keys} selected keyframes here` : keys ? 'Aim selected keyframe here' : 'Aim camera here', run: () => aim.aimHere(spot) }, { label: 'Set as camera target', run: () => aim.keepAimed(spot) }] : []), null,
      ...CAMERAS.map(([id, label, action]) => ({ label, key: keyOf(action), checked: mode() === id, disabled: id === 'path' && !editor.cineReady, run: () => keyboard.run(action) })), null,
      command('monitor'), command('pathShown'), command('guides'), command('cleanPlayback'), null,
      command('framePreview'), command('frameGrab'), command('frameCopy'),
    ].filter(item => item !== undefined));
  }
  let press = null;
  stage.addEventListener('pointerdown', event => {
    press = event.button === 2 && editor.enabled() ? { at: performance.now(), clientX: event.clientX, clientY: event.clientY, target: event.target, moved: 0 } : null;
  });
  stage.addEventListener('pointermove', event => { if (press) press.moved += Math.hypot(event.movementX, event.movementY); });
  stage.addEventListener('pointerup', event => {
    if (event.button !== 2 || !press) return;
    // Where the button went down: a locked pointer has no place of its own.
    const from = press;
    press = null;
    // With a fly key held the button is part of flying, however short.
    if (isTap({ ms: performance.now() - from.at, moved: from.moved }) && !flying() && editor.enabled()) open(from);
  });
}

/**
 * What a typed value is counted in: 100 for a slider that says "135%" and holds 1.35, otherwise 1. `text` is what it says.
 */
export const shownScale = (text, value, max) => {
  const shown = Number.parseFloat(text);
  return /%\s*$/.test(text) && Number(max) <= 10 && Math.abs(shown - value * 100) <= 1 ? 100 : 1;
};

const ROW = 'label, .look, .ed-row';
/**
 * Right-click on a slider of the properties panel: type its value, put it back, key it. A slider that takes more than numbers has
 * `typedText(text)`, and one with values of its own to choose from has `menuRows()`.
 */
export function createSliderMenu({ panel, editor }) {
  function type(range) {
    const { left, top, width, height } = range.getBoundingClientRect();
    const input = Object.assign(document.createElement('input'), { type: range.typedText ? 'text' : 'number', className: 'ed-type-value', step: 'any' });
    const scale = shownScale(range.closest(ROW).querySelector('output')?.textContent ?? '', range.valueAsNumber, range.max);
    const { show, read } = range.typedValue ?? { show: value => value * scale, read: value => value / scale };
    const shown = value => String(Number(show(Number(value)).toFixed(4)));
    input.value = shown(range.value);
    input.setAttribute('aria-label', 'Value');
    input.title = `${shown(range.min)} to ${shown(range.max)}${scale === 100 ? ' %' : ''}`;
    let done = false;
    // A scroll that leaves the slider where it was is the tail of one before the menu.
    const scrolled = () => { if (Math.abs(range.getBoundingClientRect().top - top) > 1) close(true); };
    const close = commit => {
      if (done) return;
      done = true;
      panel.removeEventListener('scroll', scrolled, true);
      input.remove();
      if (range.typedText) { if (commit && input.value !== shown(range.value)) range.typedText(input.value); return; }
      const value = read(Number(input.value));
      if (!commit || input.value === '' || !Number.isFinite(value)) return;
      const before = range.value;
      // The slider holds it to its own limits and steps.
      range.value = String(value);
      if (range.value !== before) for (const event of ['input', 'change']) range.dispatchEvent(new Event(event, { bubbles: true }));
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Escape') { event.preventDefault(); close(event.code !== 'Escape'); }
    });
    input.addEventListener('blur', () => close(true));
    // Over the slider itself, in the window's own place so no row or page lays it out; scrolling the page takes it.
    Object.assign(input.style, { left: `${left}px`, top: `${top + height / 2}px`, width: `${width}px` });
    panel.append(input);
    panel.addEventListener('scroll', scrolled, true);
    input.focus({ preventScroll: true });
    input.select();
  }
  panel.addEventListener('contextmenu', event => {
    const row = event.target.closest?.(ROW);
    const range = row?.querySelector('input[type=range]');
    if (!range || range.disabled || !editor.enabled()) return;
    event.preventDefault();
    const diamond = row.querySelector('.ed-diamond');
    openContextMenu(event.clientX, event.clientY, [
      { label: 'Enter value…', run: () => type(range) },
      ...(range.dataset.resets === undefined ? [] : [{ label: 'Reset', key: 'Double click', run: () => range.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) }]),
      ...(range.menuRows ? [null, ...range.menuRows()] : []),
      ...(diamond && !diamond.disabled ? [null, { label: diamond.getAttribute('aria-pressed') === 'true' ? 'Delete keyframe' : 'Add keyframe', run: () => diamond.click() }] : []),
    ]);
  });
}
