// What the timeline's ruler carries besides its numbers: a flag per marker and a bar over the part playback loops. Both are dragged there.
// Also the right-click menu of the timeline.
import { openContextMenu } from './context-menu.mjs';
import { keymap, keyName } from './editor-keys.mjs';
import { loopSpan } from './film-marks.mjs';
import { formatTime } from './timecode.mjs';

const TICK = 1 / 128;
const DRAG_PIXELS = 3;
const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className }, props);

export function createTimeRuler({ $, editor, dropMarker, minLoop }) {
  const { registry } = editor;
  const timeline = $('timeline');
  const flags = el('div', 'time-flags');
  const bar = el('div', 'time-loop', { hidden: true });
  timeline.insertBefore(bar, $('ed-snap-guide'));
  timeline.insertBefore(flags, $('ed-snap-guide'));
  const percent = t => `${100 * t / editor.duration}%`;

  /** Follows a press along the timeline: `move(seconds)` while it lasts, `end(seconds, dragged)` when it is let go. */
  function dragAlong(node, event, { from, move, end }) {
    const { width } = timeline.getBoundingClientRect();
    if (!editor.enabled() || event.button !== 0 || !(width > 0)) return;
    event.preventDefault();
    event.stopPropagation();
    try { node.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    let dragged = false, at = from;
    const onMove = moved => {
      const by = moved.clientX - event.clientX;
      if (!dragged && Math.abs(by) < DRAG_PIXELS) return;
      dragged = true;
      at = Math.min(editor.duration, Math.max(0, from + Math.round(by / width * editor.duration / TICK) * TICK));
      move(at);
    };
    const stop = () => {
      letGo();
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', finish);
      node.removeEventListener('pointercancel', giveUp);
    };
    const finish = () => { stop(); end(at, dragged); };
    const giveUp = () => { stop(); draw(); };
    const letGo = editor.holdDrag(giveUp);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', finish);
    node.addEventListener('pointercancel', giveUp);
  }

  /** The flag turns into a field you type its name in. Esc leaves the name as it was. */
  function rename(marker) {
    const input = el('input', 'time-flag-name', { type: 'text', value: marker.name, maxLength: 40, spellcheck: false, autocomplete: 'off' });
    input.setAttribute('aria-label', 'Marker name');
    input.style.left = percent(marker.t);
    let done = false;
    const close = save => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      input.remove();
      if (save && name !== marker.name) editor.editMarkers('Rename marker', editor.film.markers.map(other => other === marker ? { ...other, name } : other));
    };
    input.addEventListener('pointerdown', event => event.stopPropagation());
    input.addEventListener('contextmenu', event => event.stopPropagation());
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.code === 'Enter' || event.code === 'NumpadEnter') close(true);
      else if (event.code === 'Escape') { event.preventDefault(); close(false); }
    });
    input.addEventListener('blur', () => close(true));
    flags.append(input);
    input.focus();
    input.select();
  }
  function markerFlag(marker) {
    const flag = el('button', 'time-flag', { type: 'button', tabIndex: -1, title: `${marker.name || 'Marker'} · ${formatTime(marker.t)} (click to go, drag to move)` });
    flag.append(el('span', '', { textContent: marker.name }));
    flag.style.left = percent(marker.t);
    flag.addEventListener('pointerdown', event => dragAlong(flag, event, { from: marker.t, move: t => { flag.style.left = percent(t); },
      end(t, dragged) {
        if (!dragged) editor.seek(marker.t);
        else if (!editor.editMarkers('Move marker', editor.film.markers.map(other => other === marker ? { ...other, t } : other))) draw();
      } }));
    flag.addEventListener('contextmenu', event => {
      if (!editor.enabled()) return;
      event.preventDefault();
      event.stopPropagation();
      openContextMenu(event.clientX, event.clientY, [{ label: 'Go to marker', run: () => editor.seek(marker.t) }, { label: 'Rename…', run: () => rename(marker) }, { label: 'Remove marker', run: () => dropMarker(marker) }]);
    });
    return flag;
  }
  const loopNow = () => editor.duration > 0 ? loopSpan(editor.film.loop, editor.film.range, editor.duration) : null;
  function placeBar(start, end) {
    bar.style.left = percent(start);
    bar.style.width = percent(end - start);
  }
  function draw() {
    const loop = loopNow();
    bar.hidden = !loop;
    if (loop) {
      placeBar(loop.start, loop.end);
      bar.title = `Loop ${formatTime(loop.start)} to ${formatTime(loop.end)} (drag its ends)`;
    }
    flags.replaceChildren(...(editor.duration > 0 ? editor.film.markers : []).map(markerFlag));
  }
  for (const edge of ['in', 'out']) {
    const handle = el('i', `time-loop-end is-${edge}`);
    bar.append(handle);
    handle.addEventListener('pointerdown', event => {
      const loop = loopNow();
      if (!loop) return;
      const ends = t => edge === 'in' ? { in: Math.min(t, loop.end - minLoop), out: loop.end } : { in: loop.start, out: Math.max(t, loop.start + minLoop) };
      dragAlong(handle, event, { from: edge === 'in' ? loop.start : loop.end, move: t => { const next = ends(t); placeBar(next.in, next.out); },
        end(t, dragged) { if (!dragged || !editor.editLoop(edge === 'in' ? 'Loop start' : 'Loop end', { on: true, ...ends(t) })) draw(); } });
    });
  }
  editor.onFilm(draw);
  draw();

  // ── Right click ── (what is chosen on empty track is for that spot, so the playhead goes along)
  const command = id => {
    const row = registry.commands.get(id);
    const key = keymap.keys(id).find(Boolean);
    return { label: row.label, key: key && keyName(key), disabled: row.when?.() === false, ...(row.checked && { checked: row.checked() }), run: () => editor.keyboard.run(id) };
  };
  timeline.addEventListener('contextmenu', event => {
    const rect = timeline.getBoundingClientRect();
    if (!editor.enabled() || !(rect.width > 0)) return;
    event.preventDefault();
    const key = event.target.closest?.('[data-t]');
    if (key) {
      const t = Number(key.dataset.t);
      const lane = key.closest('.ed-lane-host')?.dataset.lane ?? (key.classList.contains('look-key-marker') ? 'effects' : 'camera');
      // A right click on a key outside the selection means that key.
      if (!key.classList.contains('is-picked')) editor.setSelection({ [lane]: { times: [t], anchor: t } });
      openContextMenu(event.clientX, event.clientY, [{ label: 'Go to keyframe', run: () => editor.seek(t) }, null, command('copyKeys'), command('duplicateKeys'),
        { label: 'Delete', key: 'Delete', run: () => editor.deleteKeys() }, null, command('nudgeBack'), command('nudgeForward'), null, ...(registry.lanes.get(lane)?.menu?.(t) ?? [])]);
      return;
    }
    const at = Math.min(editor.duration, Math.max(0, (event.clientX - rect.left) / rect.width * editor.duration));
    const here = item => ({ ...item, run() { editor.seek(at); item.run(); } });
    const press = (label, id, button) => here({ label, key: keyName(keymap.keys(id).find(Boolean)), run: () => $(button).click() });
    openContextMenu(event.clientX, event.clientY, [{ label: `Go to ${formatTime(at)}`, run: () => editor.seek(at) },
      here({ label: 'Add camera keyframe', key: keyName(keymap.keys('addKey').find(Boolean)), run: () => editor.keyboard.run('addKey') }), null,
      here(command('timeDip')), here(command('timeFreeze')), here(command('timeRewind')), null, here(command('markerAdd')), ...(registry.commands.get('cutHere') ? [here(command('cutHere')), here(command('cutPov'))] : []), here(command('loopIn')), here(command('loopOut')), null,
      press('Mark in', 'markIn', 'mark-in'), press('Mark out', 'markOut', 'mark-out'), command('trimToMarks'), null, here(command('pasteKeys')), command('selectAll')]);
  });
}
