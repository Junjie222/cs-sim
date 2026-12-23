// The line at the bottom of the replay editor. A message stands there until you go on working; after that the line says which keys do
// something right now, with the keys as they are set (editor-keys.mjs).
import { keyName } from './editor-keys.mjs';

/** What the line says by state, the first that is true. `[id]` stands for the action's key; a part whose key was taken away is left out. */
export const HINTS = Object.freeze([
  ['rendering', 'Rendering. The editor is back when it is done · Cancel stops it'],
  ['picking', 'Click a place in the picture · Esc cancels'],
  ['dragging', 'Shift moves it freely, without sticking · Esc puts it back'],
  ['looking', '[flyForward] [flyLeft] [flyBack] [flyRight] fly · [flyUp] / [flyDown] up and down · [rollLeft] / [rollRight] roll · Shift is faster'],
  ['recording', '[recordFlight] ends the recording · the film plays while you fly'],
  ['picked', 'Drag moves them · [nudgeBack] / [nudgeForward] one tick · [duplicateKeys] copies them to the playhead · [deleteKey] deletes'],
  ['noShots', 'Pick a ready-made move, or [cutHere] cuts to this camera here · [recordFlight] records a flight'],
  ['freeEmpty', 'Hold the right button and fly with [flyForward] [flyLeft] [flyBack] [flyRight] · [addKey] keys this view'],
  ['free', '[addKey] keys this view · [keyPrev] / [keyNext] go from key to key · [filmCamera] shows the film’s camera'],
  ['path', '[play] plays · [filmCamera] flies your own camera from here · [graph] opens the graph · [keyPrev] / [keyNext] go from key to key'],
  ['game', '[play] plays · [cameraFree] flies · [addKey] keys the camera · [markIn] / [markOut] mark · [search] searches'],
]);
/** The text for a state ({ rendering: true, ... }). `keyOf(id)` is the short name of an action's key, or ''. */
export function hintFor(state, keyOf) {
  const text = HINTS.find(([id]) => state[id])?.[1] ?? HINTS.at(-1)[1];
  return text.split(' · ').flatMap(part => {
    let missing = false;
    const said = part.replace(/\[(\w+)\]/g, (_, id) => { const key = id === 'search' ? 'Ctrl+K' : keyOf(id); missing ||= !key; return key; });
    return missing ? [] : [said];
  }).join(' · ');
}

const READ_MS = 4000;
/**
 * `status` is the element messages are written to, `hint` the one beside it. `state()` answers which of HINTS holds. A message that
 * was read for a while gives way with the next click or key, never by itself: one written while you were away is still there.
 */
export function createHintBar({ status, hint, editor, keymap, state, now = () => performance.now() }) {
  const keyOf = id => keyName(keymap.keys(id).find(Boolean));
  let since = -Infinity, waiting = false;
  function show() {
    waiting = false;
    const on = state();
    const old = !status.textContent || (!on.rendering && status.classList.contains('is-read'));
    if (hint.hidden === old) hint.hidden = !old;
    if (!old) return;
    const text = hintFor(on, keyOf);
    if (hint.textContent !== text) hint.textContent = text;
  }
  // Several things change with one press: the line is worked out once, after them.
  const soon = () => { if (!waiting && editor.enabled()) { waiting = true; setTimeout(show); } };
  new MutationObserver(() => { since = now(); status.classList.remove('is-read'); show(); }).observe(status, { childList: true, characterData: true, subtree: true });
  const worked = () => { if (now() - since > READ_MS) status.classList.add('is-read'); soon(); };
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, worked, true);
  for (const type of ['pointerup', 'keyup']) document.addEventListener(type, soon, true);
  // A drag begins with the first movement and not with the press.
  document.addEventListener('pointermove', event => { if (event.buttons) soon(); }, true);
  editor.onFilm(soon);
  editor.onView(soon);
  keymap.onChange(soon);
  show();
  return { refresh: soon };
}
