// The Camera side of the graph editor: where the camera is, which way it looks and its lens over time, drawn from the path it really
// flies (rig, tracks and all), and how fast it goes. A key's square is dragged up and down for its value, or sideways for its time. What a
// drag does is what flying to the new place and pressing K does, so there is no second kind of camera key.
import { CAMERA_TRACKS, putTrackKey, trackKeyAt } from './camera-tracks.mjs';
import { anchorCameraPose, pathCameraAt } from './camera-rig.mjs';
import { FREE_CAMERA_FOV, limitCameraPose } from './editor-camera.mjs';
import { moveCameraKeys, putCameraKey } from './film-model.mjs';

const DEG = 180 / Math.PI;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const metres = value => `${(Math.round(value * 100) / 100).toFixed(2)} m`;
const degrees = value => `${Math.round(value * 10) / 10}°`;
const angle = (prop, more) => ({ read: pose => pose[prop] * DEG, write: value => ({ [prop]: wrap(value / DEG) }), turns: true, text: degrees, least: 4, ...more });
/**
 * What the graph shows: `read(pose)` in the unit people read, `write(value)` the part of a pose it is, `least` the smallest stretch the
 * axis covers, so a still camera is a level line. `turns`: past half a turn the line goes on instead of jumping.
 */
export const CAMERA_CHANNELS = Object.freeze({
  x: { name: 'X', color: '#f26b5e', read: pose => pose.x, write: x => ({ x }), text: metres, least: 0.5 },
  y: { name: 'Y (height)', color: '#7fd36b', read: pose => pose.y, write: y => ({ y }), text: metres, least: 0.5 },
  z: { name: 'Z', color: '#5fb3f5', read: pose => pose.z, write: z => ({ z }), text: metres, least: 0.5 },
  yaw: angle('yaw', { name: 'Turn', color: '#f2b24b' }),
  pitch: angle('pitch', { name: 'Tilt', color: '#b891f2', write: value => ({ pitch: value / DEG }), turns: false }),
  roll: angle('roll', { name: 'Roll', color: '#4fd1c4', track: 'roll' }),
  fov: { name: 'Lens', color: '#ee6f9f', track: 'lens', read: pose => pose.fov, write: value => ({ fov: Math.min(FREE_CAMERA_FOV.max, Math.max(FREE_CAMERA_FOV.min, value)) }), text: degrees, least: 4 },
});
const IDS = Object.keys(CAMERA_CHANNELS);

/**
 * The path between its first and last key in `count` steps: { t, values: { x: [...], ... }, speed } with the speed in metres a film
 * second. A held key's cut is no speed. Null without keys.
 */
export function sampleCameraPath(camera, subjectAt, count = 240) {
  const { keys } = camera;
  if (!keys.length) return null;
  const first = keys[0].t, last = keys.at(-1).t;
  // Every key is a step of its own, so the line goes through the squares.
  const t = [...new Set([...Array.from({ length: count + 1 }, (_, i) => first + (last - first) * i / count), ...keys.map(key => key.t)])].sort((a, b) => a - b);
  const values = Object.fromEntries(IDS.map(id => [id, []])), speed = [];
  let before = null, at = 0;
  for (const seconds of t) {
    const pose = pathCameraAt(camera, seconds, subjectAt);
    for (const id of IDS) {
      let value = CAMERA_CHANNELS[id].read(pose);
      const last = values[id].at(-1);
      if (CAMERA_CHANNELS[id].turns && last !== undefined) value = last + wrap((value - last) / DEG) * DEG;
      values[id].push(value);
    }
    while (keys[at + 1]?.t <= seconds) at++;
    const cut = before && keys.some((key, i) => key.ease === 'hold' && keys[i + 1] && keys[i + 1].t > before.t && keys[i + 1].t <= seconds + 1e-9);
    speed.push(!before || seconds - before.t < 1e-6 ? 0 : cut ? 0 : Math.hypot(pose.x - before.pose.x, pose.y - before.pose.y, pose.z - before.pose.z) / (seconds - before.t));
    before = { t: seconds, pose };
  }
  if (speed.length > 1) speed[0] = speed[1];
  return { t, values, speed };
}
/** The keys a channel's squares stand on: the path's, or those of its own track (camera-tracks.mjs) while it has one. */
export const channelKeys = (camera, id) => camera.tracks?.[CAMERA_CHANNELS[id].track] ?? camera.keys;

/** The patch that gives the key at `t` the value `value` in channel `id`, with everything else of it as it is. Null when there is no key. */
export function setCameraChannel(camera, id, t, value, subjectAt) {
  const { track, write } = CAMERA_CHANNELS[id];
  if (track && camera.tracks?.[track]) {
    const { min, max } = CAMERA_TRACKS[track];
    return trackKeyAt(camera, track, t) ? { tracks: putTrackKey(camera, track, t, Math.min(max, Math.max(min, value))) } : null;
  }
  const key = camera.keys.find(row => Math.abs(row.t - t) < 1e-3);
  if (!key) return null;
  // The tracks lie over the path: what they say must not get into its keys.
  const { tracks: _tracks, ...path } = camera;
  const pose = limitCameraPose({ ...pathCameraAt(path, key.t, subjectAt), ...write(value) });
  return putCameraKey(camera, anchorCameraPose({ ...pose, t: key.t }, subjectAt?.(key.t)));
}

/** Where the key at `t` lands when it is pulled to `to`: between its neighbours, a step of the timeline apart, or where it is when they leave no room. */
export function keyTimeBetween(keys, t, to, end) {
  const i = keys.findIndex(key => Math.abs(key.t - t) < 1e-3), gap = 1 / 32;
  const least = Math.min(t, Math.max(0, (keys[i - 1]?.t ?? -gap) + gap)), most = Math.max(t, Math.min(end, (keys[i + 1]?.t ?? Infinity) - gap));
  return clamp(Math.round(to * 128) / 128, least, most);
}

const NS = 'http://www.w3.org/2000/svg';
const MARGIN = { left: 68, top: 24, right: 16, bottom: 10 };
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
};
const html = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * `tabs` goes over the list. `camera()` is the one being worked on and `edit(label, patch, gesture)` changes it. Esc gives a drag up: its
 * edits are one gesture, which the editor takes back whole.
 */
export function createCameraGraph({ host, tabs, camera, subjectAt, edit, time, duration, seek, enabled, format }) {
  let hidden = new Set(), drag = null, geometry = null, path = null, made = null, gesture = 0, picked = null;
  const list = html('ul', { className: 'ge-props' });
  const empty = html('p', { className: 'ge-empty', textContent: 'This camera has no keys yet. Key it (K) and its path is drawn here.' });
  const readout = html('output', { className: 'ge-readout' });
  const all = html('button', { type: 'button', textContent: 'Show all', title: 'Every line again' });
  const svg = el('svg', { class: 'ge-plot', role: 'img', 'aria-label': 'Camera graph' });
  const wrapper = html('div', { className: 'ge-plot-wrap' }, svg);
  host.replaceChildren(html('div', { className: 'ge-side' }, html('div', { className: 'ge-side-head' }, tabs), list, empty),
    html('div', { className: 'ge-main' }, html('div', { className: 'ge-toolbar' }, all, html('span', { className: 'ge-hint', textContent: 'Drag a key up and down for its value, sideways for its time' }), readout), wrapper));
  all.onclick = () => { hidden = new Set(); draw(); };

  const total = () => Math.max(duration(), 1e-3);
  // The plot is as long as the path and some room beside it, so a move of five seconds in a long take fills it. A drag keeps its stretch.
  let from = 0, to = 1;
  function stretch(now) {
    if (drag) return;
    const a = now.keys[0].t, b = now.keys.at(-1).t, room = Math.max(1, (b - a) * 0.15);
    from = Math.max(0, a - room);
    to = Math.max(from + 0.5, Math.min(total(), b + room));
  }
  const px = t => MARGIN.left + clamp((t - from) / (to - from), 0, 1) * geometry.plotW;
  const timeAt = x => clamp(from + (x - MARGIN.left) / geometry.plotW * (to - from), 0, total());
  const local = event => { const box = svg.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  const shown = () => IDS.filter(id => !hidden.has(id));
  /** The stretch of values a line fills: its own, a little more, and never next to nothing. A drag keeps the one it began with. */
  function scaleOf(id) {
    if (drag?.scales) return drag.scales[id];
    const values = path.values[id];
    let lo = Infinity, hi = -Infinity;
    for (const value of values) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
    const short = CAMERA_CHANNELS[id].least - (hi - lo);
    if (short > 0) { lo -= short / 2; hi += short / 2; }
    const pad = (hi - lo) * 0.12;
    return { lo: lo - pad, hi: hi + pad };
  }
  const py = (value, { lo, hi }) => MARGIN.top + (1 - (value - lo) / (hi - lo)) * geometry.plotH;
  const valueAt = (id, t) => {
    const { t: times } = path;
    let i = times.findIndex(at => at >= t - 1e-9);
    if (i < 0) i = times.length - 1;
    const u = i && times[i] > times[i - 1] ? clamp((t - times[i - 1]) / (times[i] - times[i - 1]), 0, 1) : 1, line = id === 'speed' ? path.speed : path.values[id];
    return i ? line[i - 1] + (line[i] - line[i - 1]) * u : line[0];
  };

  let line = null, cap = null;
  const rows = new Map();
  function draw() {
    if (host.hidden) return;
    const now = camera(), any = now.keys.length > 0;
    empty.hidden = any;
    if (!any) { list.replaceChildren(); rows.clear(); svg.replaceChildren(); path = made = null; readout.textContent = ''; all.disabled = true; return; }
    if (made !== now) { path = sampleCameraPath(now, subjectAt); made = now; }
    stretch(now);
    all.disabled = !hidden.size;
    rows.clear();
    list.replaceChildren(...[...IDS, 'speed'].map(id => {
      const { name, color } = id === 'speed' ? { name: 'Speed', color: 'var(--ed-text-dim)' } : CAMERA_CHANNELS[id];
      const value = html('output'), swatch = html('i', { className: 'ge-swatch' });
      const row = html('button', { type: 'button', className: hidden.has(id) ? 'ge-prop' : 'ge-prop is-on', title: 'Show only this line. Click its colour, or Shift-click, to hide or show it' }, swatch, html('span', { textContent: name }), value);
      row.setAttribute('aria-pressed', String(!hidden.has(id)));
      swatch.style.background = color;
      row.onclick = event => {
        if (event.shiftKey || event.ctrlKey || event.target === swatch) { if (!hidden.delete(id)) hidden.add(id); }
        else hidden = new Set([...IDS, 'speed'].filter(other => other !== id));
        draw();
      };
      rows.set(id, value);
      return row;
    }));
    const width = wrapper.clientWidth, height = wrapper.clientHeight;
    if (width < 40 || height < 40) return;
    geometry = { width, height, plotW: Math.max(20, width - MARGIN.left - MARGIN.right), plotH: Math.max(20, height - MARGIN.top - MARGIN.bottom) };
    for (const [name, value] of [['width', width], ['height', height], ['viewBox', `0 0 ${width} ${height}`]]) svg.setAttribute(name, value);
    svg.replaceChildren();
    grid();
    if (!hidden.has('speed')) speedLine();
    for (const id of shown()) curve(id);
    for (const id of shown()) squares(now, id);
    line = el('line', { class: 'ge-playhead', y1: MARGIN.top - 4, y2: height - 2 });
    cap = el('path', { class: 'ge-playcap' });
    svg.append(line, cap);
    tick();
  }
  function grid() {
    const { plotW, plotH, width } = geometry, one = shown();
    svg.append(el('rect', { class: 'ge-bg', x: MARGIN.left, y: MARGIN.top, width: plotW, height: plotH }));
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120, 300].find(value => value / (to - from) * plotW >= 64) ?? 600;
    for (let t = Math.ceil(from / step - 1e-6) * step; t <= to + 1e-6; t += step) {
      const x = px(t);
      svg.append(el('line', { class: 'ge-grid', x1: x, x2: x, y1: MARGIN.top - 4, y2: MARGIN.top + plotH }));
      if (x < width - 56) svg.append(el('text', { class: 'ge-tick', x: x + 3, y: MARGIN.top - 8 }, format(t)));
    }
    // Every line has a scale of its own; the numbers beside the plot are there while they can only mean one of them.
    if (one.length !== 1) return;
    const [id] = one, scale = scaleOf(id);
    for (const part of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const value = scale.lo + (scale.hi - scale.lo) * part, y = py(value, scale);
      svg.append(el('line', { class: 'ge-grid', x1: MARGIN.left, x2: width - MARGIN.right, y1: y, y2: y }), el('text', { class: 'ge-tick ge-tick-v', x: MARGIN.left - 6, y: y + 3 }, CAMERA_CHANNELS[id].text(value)));
    }
  }
  function speedLine() {
    const floor = MARGIN.top + geometry.plotH, most = Math.max(0.5, ...path.speed);
    // The speed fills the lower third, so it lies under the lines and not across them.
    const points = path.t.map((t, i) => `${px(t).toFixed(1)} ${(floor - path.speed[i] / most * geometry.plotH * 0.34).toFixed(1)}`);
    svg.append(el('path', { class: 'ge-speed', d: `M${px(path.t[0]).toFixed(1)} ${floor}L${points.join('L')}L${px(path.t.at(-1)).toFixed(1)} ${floor}Z` }, el('title', {}, `Up to ${most.toFixed(1)} m/s`)));
  }
  function curve(id) {
    const scale = scaleOf(id), values = path.values[id];
    let d = `M${MARGIN.left} ${py(values[0], scale).toFixed(1)}`;
    path.t.forEach((t, i) => { d += `L${px(t).toFixed(1)} ${py(values[i], scale).toFixed(1)}`; });
    svg.append(el('path', { class: 'ge-curve', d: `${d}L${px(to).toFixed(1)} ${py(values.at(-1), scale).toFixed(1)}`, stroke: CAMERA_CHANNELS[id].color }));
  }
  function squares(now, id) {
    const { color, name, text } = CAMERA_CHANNELS[id], scale = scaleOf(id);
    for (const key of channelKeys(now, id)) {
      const value = valueAt(id, key.t), on = picked?.id === id && Math.abs(picked.t - key.t) < 1e-3;
      const mark = el('rect', { class: on ? 'ge-key is-picked' : 'ge-key', x: px(key.t) - 4, y: py(value, scale) - 4, width: 8, height: 8, stroke: color, fill: on ? color : '' }, el('title', {}, `${name} ${format(key.t)}: ${text(value)}`));
      mark.dataset.channel = id;
      mark.dataset.t = String(key.t);
      svg.append(mark);
    }
  }
  /** Moves the playhead and says what every line is there. */
  function tick() {
    if (host.hidden || !path || !line?.isConnected) return;
    const t = time(), x = px(t);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    cap.setAttribute('d', `M${x - 5} ${MARGIN.top - 12}h10l-5 8z`);
    const at = clamp(t, path.t[0], path.t.at(-1));
    for (const [id, node] of rows) { const text = id === 'speed' ? `${valueAt('speed', at).toFixed(1)} m/s` : CAMERA_CHANNELS[id].text(valueAt(id, at)); if (node.textContent !== text) node.textContent = text; }
    const text = picked && CAMERA_CHANNELS[picked.id] && channelKeys(camera(), picked.id).some(key => Math.abs(key.t - picked.t) < 1e-3)
      ? `${CAMERA_CHANNELS[picked.id].name} · ${format(picked.t)} · ${CAMERA_CHANNELS[picked.id].text(valueAt(picked.id, picked.t))}` : '';
    if (readout.textContent !== text) readout.textContent = text;
  }

  const drop = () => { drag = null; draw(); };
  svg.onpointerdown = event => {
    if (!geometry || !path || event.button !== 0) return;
    const { x, y } = local(event), { channel, t } = event.target.dataset ?? {};
    if (channel && enabled()) {
      picked = { id: channel, t: Number(t) };
      const scales = Object.fromEntries(IDS.map(id => [id, scaleOf(id)]));
      drag = { x, y, id: channel, t: Number(t), value: valueAt(channel, Number(t)), from: camera(), scales, gesture: `camera-graph-${++gesture}`, way: null };
    } else {
      picked = null;
      drag = { scrub: true };
      seek(timeAt(x));
    }
    try { svg.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have nothing to capture */ }
    event.preventDefault();
    draw();
  };
  svg.onpointermove = event => {
    if (!drag || !geometry) return;
    const { x, y } = local(event);
    if (drag.scrub) return seek(timeAt(x));
    const dx = x - drag.x, dy = y - drag.y;
    if (!drag.way && Math.hypot(dx, dy) < 4) return;
    drag.way ??= Math.abs(dy) >= Math.abs(dx) ? 'value' : 'time';
    const { id, t, value, from: start, scales } = drag, own = CAMERA_CHANNELS[id].track && start.tracks?.[CAMERA_CHANNELS[id].track];
    let patch;
    if (drag.way === 'value') patch = setCameraChannel(start, id, t, value - dy / geometry.plotH * (scales[id].hi - scales[id].lo), subjectAt);
    else {
      // Passing a neighbour would take it away.
      const later = keyTimeBetween(own ?? start.keys, t, t + dx / geometry.plotW * (to - from), total());
      const { track } = CAMERA_CHANNELS[id];
      patch = own ? { tracks: { ...start.tracks, [track]: own.map(key => Math.abs(key.t - t) < 1e-3 ? { ...key, t: later } : key) } } : moveCameraKeys(start, [t], later - t);
      picked = { id, t: patch ? later : t };
    }
    if (patch) edit(drag.way === 'value' ? `Change ${CAMERA_CHANNELS[id].name.toLowerCase()} of a camera key` : 'Move camera key', patch, drag.gesture);
    draw();
  };
  svg.onpointerup = svg.onpointercancel = drop;
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (!drag) draw(); }).observe(wrapper);
  return { /** The path is flown again: the film changed, or where its people are. */ refresh() { made = null; draw(); }, tick };
}
