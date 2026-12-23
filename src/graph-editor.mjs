import { LOOK_FIELDS } from './editor-look.mjs';
import { SKY_PRESETS } from './custom-sky.mjs';
import { LOOK_CHOICES } from './look-extra.mjs';
import {
  LOOK_TRACK_PROPS, applyKeyPreset, editKeys, isColorProp, isNumericProp, keySides, removeTrackKey, sampleTrack, setTrackKey, trackKeyAt,
} from './look-tracks.mjs';

// The Graph Editor for effect keyframes, laid out like After Effects': the animated settings on the left, a toolbar of
// keyframe types, and one plot of value over time. Keys are squares; a selected key shows its two bezier handles (the
// handle's length is the influence, its slope the speed). Drag keys for time and value, drag handles for the curve,
// F9 / Shift+F9 / Ctrl+Shift+F9 for Easy Ease, scroll to zoom the value axis. It draws SVG and edits through callbacks, so the
// replay editor keeps the undo history, the playhead and the render.
const NS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#f2b24b', '#5fb3f5', '#7fd36b', '#ee6f9f', '#b891f2', '#4fd1c4', '#f26b5e', '#c8d65a', '#8ea2ff', '#f09a5a', '#6fd6a0', '#d98bd9'];
const MARGIN = { left: 68, top: 24, right: 16, bottom: 10 };
const STRIP = 20;
const TOOLS = [
  ['easy', 'Easy Ease', 'Easy Ease (F9): ease in and out of the key'],
  ['easyIn', 'Ease In', 'Easy Ease In (Shift+F9)'],
  ['easyOut', 'Ease Out', 'Easy Ease Out (Ctrl+Shift+F9)'],
  ['auto', 'Auto Bezier', 'Auto Bezier: smooth through the neighbouring keys'],
  ['linear', 'Linear', 'Linear: a steady rate through the key'],
  ['hold', 'Hold', 'Hold: keep the value until the next key, then cut'],
];
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
};
const html = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const colourOf = prop => PALETTE[LOOK_TRACK_PROPS.indexOf(prop) % PALETTE.length];

/** How a setting's value reads, like its slider. */
export function formatValue(prop, value) {
  if (isNumericProp(prop)) {
    const field = LOOK_FIELDS[prop];
    if (field.text) return field.text(value);
    if (field.unit === 'm') return value ? `${Math.round(value * 100) / 100} m` : 'Auto';
    return field.min < 0 ? `${value > 0 ? '+' : ''}${Math.round(value * 100)}` : `${Math.round(value * 100)}%`;
  }
  if (prop === 'skybox') return SKY_PRESETS[value]?.name ?? String(value);
  if (prop === 'letterbox') return value ? `${value}:1` : 'Off';
  if (prop === 'shader') return value ? 'Shader' : 'None';
  if (LOOK_CHOICES[prop]?.options) return LOOK_CHOICES[prop].options.find(([id]) => id === value)?.[1] ?? String(value).replace(/^bot:(\d)$/, (_, index) => `Bot ${Number(index) + 1}`);
  return String(value);
}

const NICE = [1, 2, 2.5, 5, 10];
function niceStep(span, count) {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  return (NICE.find(step => step * power >= raw) ?? 10) * power;
}

/**
 * @param host      the panel element (empty; the editor fills it)
 * @param labelFor  setting -> display name
 * @param tracks    () => the current { setting: keys }
 * @param tabs      what is over the list
 * @param edit      (nextTracks, { commit }) => void; `commit` is true on the first change of a gesture, when undo is saved
 */
export function createGraphEditor({ host, labelFor, tracks, edit, time, duration, seek, enabled, format = formatTime, tabs = 'Graph Editor' }) {
  let shown = new Set();      // settings whose curves are drawn
  let known = new Set();      // settings the list has already seen (so one you hid stays hidden)
  let sel = [];               // selected keys: { prop, t }
  let view = { lo: 0, hi: 1 }; // the value axis, in 0-1 of each setting's own range
  let autoFit = true;
  let drag = null;
  let geometry = null;

  const side = html('div', { className: 'ge-side' });
  const list = html('ul', { className: 'ge-props' });
  const empty = html('p', { className: 'ge-empty', textContent: 'Click the ◆ beside an effect to key it. Its curve appears here.' });
  side.append(html('div', { className: 'ge-side-head' }, tabs), list, empty);
  const toolButtons = new Map(TOOLS.map(([preset, label, title]) => [preset, html('button', { type: 'button', textContent: label, title })]));
  const fitButton = html('button', { type: 'button', textContent: 'Fit', title: 'Fit the value axis to the keys on show' });
  const deleteButton = html('button', { type: 'button', className: 'ed-remove', textContent: 'Delete', title: 'Delete the selected keys (Delete)' });
  const readout = html('output', { className: 'ge-readout' });
  const toolbar = html('div', { className: 'ge-toolbar' }, ...toolButtons.values(), html('i', { className: 'ge-sep' }), fitButton, deleteButton, readout);
  const svg = el('svg', { class: 'ge-plot', role: 'img', 'aria-label': 'Effect keyframe graph' });
  const wrap = html('div', { className: 'ge-plot-wrap' }, svg);
  host.tabIndex = 0;
  host.replaceChildren(side, html('div', { className: 'ge-main' }, toolbar, wrap));

  const animated = () => LOOK_TRACK_PROPS.filter(prop => tracks()[prop]?.length);
  const keysOf = prop => tracks()[prop] ?? [];
  const range = prop => isNumericProp(prop) ? LOOK_FIELDS[prop].max - LOOK_FIELDS[prop].min : 1;
  const normal = (prop, value) => isNumericProp(prop) ? (value - LOOK_FIELDS[prop].min) / range(prop) : 0.5;
  const denormal = (prop, n) => LOOK_FIELDS[prop].min + n * range(prop);
  const curves = () => [...shown].filter(prop => isNumericProp(prop) && keysOf(prop).length);
  const strips = () => LOOK_TRACK_PROPS.filter(prop => shown.has(prop) && !isNumericProp(prop) && keysOf(prop).length);

  function syncShown() {
    const now = new Set(animated());
    for (const prop of now) if (!known.has(prop)) shown.add(prop);
    for (const prop of [...shown]) if (!now.has(prop)) shown.delete(prop);
    known = now;
    sel = sel.filter(key => shown.has(key.prop) && trackKeyAt(keysOf(key.prop), key.t, 1e-3));
  }

  function fit() {
    const values = curves().flatMap(prop => keysOf(prop).map(key => normal(prop, key.v)));
    if (!values.length) return (view = { lo: 0, hi: 1 });
    let lo = Math.min(...values), hi = Math.max(...values);
    const pad = Math.max(hi - lo, 0.15) * 0.18;
    if (hi - lo < 0.15) { const mid = (hi + lo) / 2; lo = mid - 0.075; hi = mid + 0.075; }
    return (view = { lo: lo - pad, hi: hi + pad });
  }

  function layout() {
    const width = wrap.clientWidth, height = wrap.clientHeight;
    const stripH = strips().length * STRIP + (strips().length ? 6 : 0);
    const plotH = Math.max(20, height - MARGIN.top - MARGIN.bottom - stripH);
    const plotW = Math.max(20, width - MARGIN.left - MARGIN.right);
    return { width, height, plotW, plotH, stripTop: MARGIN.top + plotH + 6 };
  }
  const total = () => Math.max(duration(), 1e-3);
  const px = t => MARGIN.left + clamp(t / total(), 0, 1) * geometry.plotW;
  const py = n => MARGIN.top + (1 - (n - view.lo) / (view.hi - view.lo)) * geometry.plotH;
  const timeAt = x => clamp((x - MARGIN.left) / geometry.plotW * total(), 0, total());
  const normalAt = y => view.lo + (1 - (y - MARGIN.top) / geometry.plotH) * (view.hi - view.lo);
  const local = event => { const rect = svg.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
  const isSelected = (prop, key) => sel.some(entry => entry.prop === prop && Math.abs(entry.t - key.t) < 1e-3);

  let playheadLine = null, playheadCap = null;
  function draw() {
    syncShown();
    empty.hidden = animated().length > 0;
    list.replaceChildren(...animated().map(prop => {
      const row = html('button', { type: 'button', className: shown.has(prop) ? 'ge-prop is-on' : 'ge-prop' },
        html('i', { className: 'ge-swatch' }), html('span', { textContent: labelFor(prop) }), html('output', { textContent: String(keysOf(prop).length) }));
      row.firstChild.style.background = colourOf(prop);
      row.title = 'Show only this setting (Shift-click adds or removes it)';
      row.onclick = event => {
        if (event.shiftKey || event.ctrlKey || event.metaKey) { if (shown.has(prop)) shown.delete(prop); else shown.add(prop); }
        else shown = new Set([prop]);
        if (autoFit) fit();
        draw();
      };
      return row;
    }));
    for (const button of toolButtons.values()) button.disabled = !enabled() || !sel.length;
    deleteButton.disabled = !enabled() || !sel.length;
    fitButton.disabled = !curves().length;
    readout.textContent = readoutText();
    if (wrap.clientWidth < 40 || wrap.clientHeight < 40) return;
    if (autoFit && !drag) fit();
    geometry = layout();
    svg.setAttribute('width', geometry.width);
    svg.setAttribute('height', geometry.height);
    svg.setAttribute('viewBox', `0 0 ${geometry.width} ${geometry.height}`);
    svg.replaceChildren();
    drawGrid();
    for (const prop of curves()) drawCurve(prop);
    strips().forEach((prop, row) => drawStrip(prop, row));
    for (const prop of [...curves(), ...strips()]) drawKeys(prop);
    const now = px(time());
    playheadLine = el('line', { class: 'ge-playhead', x1: now, x2: now, y1: MARGIN.top - 4, y2: geometry.height - 2 });
    playheadCap = el('path', { class: 'ge-playcap', d: `M${now - 5} ${MARGIN.top - 12}h10l-5 8z` });
    svg.append(playheadLine, playheadCap);
  }

  function drawGrid() {
    const { plotW, plotH, width } = geometry;
    svg.append(el('rect', { class: 'ge-bg', x: MARGIN.left, y: MARGIN.top, width: plotW, height: plotH }));
    // Time ruler.
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120, 300];
    const step = steps.find(value => value / total() * plotW >= 64) ?? 600;
    for (let t = 0; t <= total() + 1e-6; t += step) {
      const x = px(t);
      svg.append(el('line', { class: 'ge-grid', x1: x, x2: x, y1: MARGIN.top - 4, y2: MARGIN.top + plotH }));
      if (x < width - 56) svg.append(el('text', { class: 'ge-tick', x: x + 3, y: MARGIN.top - 8 }, format(t)));
    }
    // Value axis: real units for one setting, percent of each setting's range for several.
    const single = curves().length === 1 ? curves()[0] : null;
    const scale = single ? range(single) : 100;
    const offset = single ? LOOK_FIELDS[single].min : 0;
    const toDisplay = n => offset + n * scale, toNormal = value => (value - offset) / scale;
    const stepV = niceStep((view.hi - view.lo) * scale, 4);
    for (let value = Math.ceil(toDisplay(view.lo) / stepV) * stepV; value <= toDisplay(view.hi) + 1e-9; value += stepV) {
      const y = py(toNormal(value));
      if (y < MARGIN.top - 1 || y > MARGIN.top + plotH + 1) continue;
      svg.append(el('line', { class: 'ge-grid', x1: MARGIN.left, x2: width - MARGIN.right, y1: y, y2: y }),
        el('text', { class: 'ge-tick ge-tick-v', x: MARGIN.left - 6, y: y + 3 }, single ? formatValue(single, Math.round(value * 1e4) / 1e4) : `${Math.round(value)}%`));
    }
  }

  function drawCurve(prop) {
    const keys = keysOf(prop), colour = colourOf(prop);
    let d = `M${MARGIN.left} ${py(normal(prop, keys[0].v)).toFixed(1)}L${px(keys[0].t).toFixed(1)} ${py(normal(prop, keys[0].v)).toFixed(1)}`;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const a = keys[i], b = keys[i + 1];
      if (a.outType === 'hold') {
        d += `L${px(b.t).toFixed(1)} ${py(normal(prop, a.v)).toFixed(1)}L${px(b.t).toFixed(1)} ${py(normal(prop, b.v)).toFixed(1)}`;
        continue;
      }
      const count = Math.max(6, Math.ceil((px(b.t) - px(a.t)) / 4));
      for (let s = 1; s <= count; s += 1) {
        const t = a.t + (b.t - a.t) * s / count;
        d += `L${px(t).toFixed(1)} ${py(normal(prop, sampleTrack(prop, keys, t))).toFixed(1)}`;
      }
    }
    const last = keys.at(-1);
    d += `L${px(total()).toFixed(1)} ${py(normal(prop, last.v)).toFixed(1)}`;
    svg.append(el('path', { class: 'ge-curve', d, stroke: colour }));
  }

  function drawStrip(prop, row) {
    const y = geometry.stripTop + row * STRIP + STRIP / 2;
    const keys = keysOf(prop);
    svg.append(el('line', { class: 'ge-grid', x1: MARGIN.left, x2: geometry.width - MARGIN.right, y1: y, y2: y }),
      el('text', { class: 'ge-tick ge-tick-v', x: MARGIN.left - 6, y: y + 3 }, labelFor(prop)));
    for (let i = 0; i < keys.length - 1; i += 1) {
      const a = keys[i], b = keys[i + 1];
      svg.append(el('rect', { class: 'ge-band', x: px(a.t), y: y - 3, width: Math.max(1, px(b.t) - px(a.t)), height: 6, fill: isColorProp(prop) ? a.v : colourOf(prop),
        opacity: a.outType === 'hold' || !isColorProp(prop) ? 0.5 : 1 }));
    }
  }

  function keyPosition(prop, key) {
    if (isNumericProp(prop)) return { x: px(key.t), y: py(normal(prop, key.v)) };
    return { x: px(key.t), y: geometry.stripTop + strips().indexOf(prop) * STRIP + STRIP / 2 };
  }

  function drawKeys(prop) {
    const keys = keysOf(prop), colour = colourOf(prop);
    keys.forEach((key, index) => {
      const { x, y } = keyPosition(prop, key);
      const picked = isSelected(prop, key);
      if (picked && isNumericProp(prop)) {
        const sides = keySides(prop, keys, index);
        const prev = keys[index - 1], next = keys[index + 1];
        const handles = [];
        if (prev && key.inType === 'bezier') handles.push(['in', key.t - sides.inInf * (key.t - prev.t), key.v - sides.inSpd * sides.inInf * (key.t - prev.t)]);
        if (next && key.outType === 'bezier') handles.push(['out', key.t + sides.outInf * (next.t - key.t), key.v + sides.outSpd * sides.outInf * (next.t - key.t)]);
        for (const [kind, ht, hv] of handles) {
          const hx = px(ht), hy = py(normal(prop, hv));
          const dot = el('circle', { class: 'ge-handle', cx: hx, cy: hy, r: 4.5, fill: colour });
          dot.dataset.prop = prop;
          dot.dataset.index = String(index);
          dot.dataset.handle = kind;
          svg.append(el('line', { class: 'ge-arm', x1: x, y1: y, x2: hx, y2: hy, stroke: colour }), dot);
        }
      }
      const mark = el(isNumericProp(prop) ? 'rect' : 'path', isNumericProp(prop)
        ? { class: picked ? 'ge-key is-picked' : 'ge-key', x: x - 4, y: y - 4, width: 8, height: 8, stroke: colour, fill: picked ? colour : '' }
        : { class: picked ? 'ge-key is-picked' : 'ge-key', d: `M${x} ${y - 6}l6 6l-6 6l-6 -6z`, stroke: colour, fill: isColorProp(prop) ? key.v : picked ? colour : '' });
      mark.dataset.prop = prop;
      mark.dataset.index = String(index);
      mark.append(el('title', {}, `${labelFor(prop)} ${format(key.t)}: ${formatValue(prop, key.v)}`));
      svg.append(mark);
    });
  }

  function readoutText() {
    if (!sel.length) return '';
    if (sel.length > 1) return `${sel.length} keys`;
    const { prop, t } = sel[0];
    const key = trackKeyAt(keysOf(prop), t, 1e-3);
    return key ? `${labelFor(prop)} · ${format(key.t)} · ${formatValue(prop, key.v)}` : '';
  }

  // ── Interaction ──
  const select = (prop, index, add) => {
    const key = keysOf(prop)[index];
    if (!key) return;
    const at = { prop, t: key.t };
    const present = sel.findIndex(entry => entry.prop === prop && Math.abs(entry.t - key.t) < 1e-3);
    if (add) { if (present >= 0) sel.splice(present, 1); else sel.push(at); }
    else if (present < 0) sel = [at];
  };

  svg.onpointerdown = event => {
    if (!geometry) return;
    host.focus({ preventScroll: true });
    const { x, y } = local(event);
    const target = event.target;
    if (event.button === 1) {
      event.preventDefault();
      drag = { mode: 'pan', y0: y, lo: view.lo, hi: view.hi };
      autoFit = false;
    } else if (event.button !== 0) return;
    else if (target.dataset?.handle && enabled()) {
      const prop = target.dataset.prop, index = Number(target.dataset.index);
      drag = { mode: 'handle', prop, at: keysOf(prop)[index].t, side: target.dataset.handle, moved: false };
    } else if (target.dataset?.index !== undefined) {
      const prop = target.dataset.prop, index = Number(target.dataset.index);
      select(prop, index, event.shiftKey);
      if (!enabled()) { draw(); return; }
      drag = { mode: 'keys', x0: x, y0: y, start: tracks(), moved: false,
        origin: sel.map(entry => ({ ...entry, v: trackKeyAt(keysOf(entry.prop), entry.t, 1e-3).v })) };
    } else {
      // Empty plot or the ruler: scrub the playhead and drop the selection.
      if (!event.shiftKey) sel = [];
      drag = { mode: 'scrub' };
      seek(timeAt(x));
    }
    try { svg.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have nothing to capture */ }
    event.preventDefault();
    draw();
  };

  svg.onpointermove = event => {
    if (!drag || !geometry) return;
    const { x, y } = local(event);
    if (drag.mode === 'scrub') return seek(timeAt(x));
    if (drag.mode === 'pan') {
      const shift = (y - drag.y0) / geometry.plotH * (drag.hi - drag.lo);
      view = { lo: drag.lo + shift, hi: drag.hi + shift };
      return draw();
    }
    if (drag.mode === 'keys') {
      const dt = (x - drag.x0) / geometry.plotW * total();
      const dn = -(y - drag.y0) / geometry.plotH * (view.hi - view.lo);
      const edits = drag.origin.map(({ prop, t, v }) => ({ prop, at: t, changes: {
        t: clamp(Math.round((t + dt) * 128) / 128, 0, total()),
        v: isNumericProp(prop) ? clamp(denormal(prop, normal(prop, v) + dn), LOOK_FIELDS[prop].min, LOOK_FIELDS[prop].max) : v } }));
      sel = edits.map(({ prop, changes }) => ({ prop, t: Math.round(changes.t * 1e4) / 1e4 }));
      // Edits are measured from where the drag began, so they never accumulate.
      edit(editKeys(drag.start, edits, 1e-3), { commit: !drag.moved });
      drag.moved = true;
      return draw();
    }
    if (drag.mode === 'handle') {
      const keys = keysOf(drag.prop), index = keys.findIndex(key => Math.abs(key.t - drag.at) < 1e-3);
      const key = keys[index], neighbour = drag.side === 'out' ? keys[index + 1] : keys[index - 1];
      if (!key || !neighbour) return;
      const t = timeAt(x), v = denormal(drag.prop, normalAt(y));
      const dt = Math.max(drag.side === 'out' ? t - key.t : key.t - t, 1e-3);
      const inf = clamp(dt / Math.abs(neighbour.t - key.t), 0.01, 1);
      const spd = (drag.side === 'out' ? v - key.v : key.v - v) / dt;
      // Handles stay continuous (one slope through the key) unless Alt is held.
      const changes = drag.side === 'out' ? { outType: 'bezier', outInf: inf, outSpd: spd, ...(!event.altKey && { inSpd: spd }) }
        : { inType: 'bezier', inInf: inf, inSpd: spd, ...(!event.altKey && { outSpd: spd }) };
      edit(editKeys(tracks(), [{ prop: drag.prop, at: drag.at, changes }], 1e-3), { commit: !drag.moved });
      drag.moved = true;
      return draw();
    }
  };

  svg.onpointerup = svg.onpointercancel = () => {
    const moved = drag?.moved;
    drag = null;
    if (moved && autoFit) fit();
    draw();
  };

  // The wheel zooms the value axis around the pointer.
  svg.addEventListener('wheel', event => {
    if (!geometry || !curves().length) return;
    event.preventDefault();
    const { y } = local(event);
    const anchor = normalAt(y), scale = Math.exp(clamp(event.deltaY, -240, 240) * 0.0015);
    view = { lo: anchor - (anchor - view.lo) * scale, hi: anchor + (view.hi - anchor) * scale };
    autoFit = false;
    draw();
  }, { passive: false });

  // Double-click a curve to key it there without changing its shape.
  svg.ondblclick = event => {
    if (!geometry || !enabled() || event.target.dataset?.index !== undefined) return;
    const { x, y } = local(event);
    const t = Math.round(timeAt(x) * 128) / 128;
    let best = null;
    for (const prop of curves()) {
      const distance = Math.abs(py(normal(prop, sampleTrack(prop, keysOf(prop), t))) - y);
      if (distance < 10 && (!best || distance < best.distance)) best = { prop, distance };
    }
    if (!best) return;
    edit(setTrackKey(tracks(), best.prop, t, sampleTrack(best.prop, keysOf(best.prop), t)), { commit: true });
    sel = [{ prop: best.prop, t }];
    draw();
  };

  function applyPreset(preset) {
    if (!sel.length || !enabled()) return;
    edit(applyKeyPreset(tracks(), sel, preset), { commit: true });
    draw();
  }
  for (const [preset, button] of toolButtons) button.onclick = () => applyPreset(preset);
  fitButton.onclick = () => { autoFit = true; fit(); draw(); };
  function deleteSelected() {
    if (!sel.length || !enabled()) return;
    let next = tracks();
    for (const { prop, t } of sel) next = removeTrackKey(next, prop, t, 1e-3);
    sel = [];
    edit(next, { commit: true });
    draw();
  }
  deleteButton.onclick = deleteSelected;

  host.addEventListener('keydown', event => {
    if (event.key === 'F9') applyPreset(event.shiftKey && event.ctrlKey ? 'easyOut' : event.shiftKey ? 'easyIn' : 'easy');
    else if ((event.key === 'Delete' || event.key === 'Backspace') && sel.length) deleteSelected();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (!drag) draw(); }).observe(wrap);

  return {
    refresh: draw,
    /** Moves the playhead without redrawing the plot. */
    tick() {
      if (!playheadLine?.isConnected || !geometry) return;
      const now = px(time());
      playheadLine.setAttribute('x1', now);
      playheadLine.setAttribute('x2', now);
      playheadCap.setAttribute('d', `M${now - 5} ${MARGIN.top - 12}h10l-5 8z`);
    },
    /** Shows a setting and picks its key at `t` (after its diamond was clicked). */
    show(prop, t) {
      shown.add(prop);
      known.add(prop);
      sel = Number.isFinite(t) ? [{ prop, t }] : sel;
      if (autoFit) fit();
    },
  };
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return minutes ? `${minutes}:${rest.toFixed(1).padStart(4, '0')}` : `${rest.toFixed(rest % 1 ? 2 : 0)}s`;
}
