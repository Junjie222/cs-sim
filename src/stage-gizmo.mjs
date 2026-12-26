// Things that stand in the map and can be worked with in the picture: actors, cues and film lights. This draws their tags and the handles
// that move and turn the picked one, and lets a tool ask for a point of the map by clicking it. It is all lines on the page, over the
// picture and never in a render, and it costs nothing until something is there to show.
//
// A feature says what it has, once, from anywhere (the gizmo itself is made by app.mjs):
//
//   import { stageThings } from './stage-gizmo.mjs';
//   stageThings.add({
//     id: 'lights',
//     shown: () => true,                    // whether its tags are on the picture now (its page is open, say); a picked thing always is
//     things: t => [{ key, x, y, z, label, // what there is at film second `t`. `key` is a string, unique within the source
//       yaw, pitch,                         // radians as the camera has them (forward = -sin yaw cos pitch, sin pitch, -cos yaw cos pitch).
//                                           // Without `yaw` it cannot be turned, without `pitch` it only turns on the ground
//       tape, tall, ground }],              // its CSS colour; how high it stands over (x, y, z), so a body can be clicked anywhere;
//                                           // `ground: true` puts it on the floor when it is dragged over the map
//     picked: () => [key],                  // which are picked: these get the handles and move together
//     pick(key, { add }) {},                // clicked; `add` with Ctrl or Shift
//     place(moves, { gesture, label }) {},  // [{ key, x, y, z, yaw, pitch }]: where they are now, absolute, only what changed. One edit:
//                                           // editor.edit(label, { lights: next }, { gesture })
//     menu: key => [{ label, run }],        // optional, the right-click menu (context-menu.mjs items)
//     open: key => {},                      // optional, a double click
//   });
//   stageThings.refresh();                  // after something changed outside an edit
//   stageThings.pickPoint({ hint: 'Click where the light goes', done: ({ x, y, z, normal }) => {} });
import { pointUnder, projectPoint, viewProjection } from './path-handles.mjs';
import { openContextMenu } from './context-menu.mjs';

const AXES = Object.freeze({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
const REACH = 11;
const DRAG_PIXELS = 3;
const FAR = 400;
const TURN_PER_PIXEL = Math.PI / 360;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const add = (a, b, scale = 1) => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The way something with this yaw and pitch faces. */
export const facing = (yaw, pitch = 0) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

/** The ray through a point of a picture of `width` × `height` drawn by a three.js camera: { origin, dir }. */
export function pointerRay({ projectionMatrix: { elements: p }, matrixWorld: { elements: m } }, x, y, width, height) {
  const cx = ((2 * x) / width - 1 + p[8]) / p[0], cy = (1 - (2 * y) / height + p[9]) / p[5];
  const dir = [0, 1, 2].map(row => m[row] * cx + m[4 + row] * cy - m[8 + row]);
  const length = Math.hypot(...dir);
  return { origin: [m[12], m[13], m[14]], dir: dir.map(value => value / length) };
}
/** How far along `axis` from `point` the ray passes closest, or null when it runs along the axis and says nothing. */
export function alongAxis({ origin, dir }, point, axis) {
  const across = dot(dir, axis), rest = 1 - across * across;
  if (rest < 0.004) return null;
  const from = sub(origin, point);
  return (dot(from, axis) - dot(from, dir) * across) / rest;
}
/** Where the ray meets the level plane at height `y`, or null when it does not within reach. */
export function onLevel({ origin, dir }, y, far = FAR) {
  if (Math.abs(dir[1]) < 1e-4) return null;
  const distance = (y - origin[1]) / dir[1];
  return distance > 0 && distance <= far ? add(origin, dir, distance) : null;
}
/** Metres of a handle that looks the same size near and far. */
export const handleSize = distance => Math.min(3, Math.max(0.22, distance * 0.13));
const toStep = (value, step) => Math.round(value / step) * step;

/** Heights for tags whose text would lie over each other: nearest the bottom stays, one above it moves up. `rows` are { x, y, width }. */
export function spreadTags(rows, height = 21) {
  const placed = [];
  for (const row of [...rows].sort((a, b) => b.y - a.y)) {
    let { y } = row;
    for (const other of placed) if (row.x < other.x + other.width && other.x < row.x + row.width && y > other.y - height && y < other.y + height) y = other.y - height;
    // `placed` runs from the bottom up, so moving over one only ever meets the ones after it.
    placed.push({ x: row.x, y, width: row.width, row });
    placed.sort((a, b) => b.y - a.y);
  }
  const result = new Map(placed.map(({ row, y }) => [row, y]));
  return rows.map(row => result.get(row));
}

/** Where the features put their things, before there is a picture to show them on. */
export function createStageThings() {
  const sources = [];
  const waiting = new Set();
  let picker = null;
  const tell = () => { for (const listener of waiting) listener(); };
  function stopPicking() {
    const was = picker;
    if (!was) return;
    picker = null;
    tell();
    was.ended?.();
  }
  return {
    get sources() { return sources; },
    add(source) {
      if (!source?.id || typeof source.things !== 'function') throw new Error('Things on the picture need an id and things().');
      if (sources.some(other => other.id === source.id)) throw new Error(`The things "${source.id}" are already there.`);
      sources.push(source);
      tell();
      return () => { sources.splice(sources.indexOf(source), 1); tell(); };
    },
    refresh: tell,
    onChange(listener) { waiting.add(listener); return () => waiting.delete(listener); },
    /**
     * Asks for a point of the map: the next click on the picture answers `done({ x, y, z, normal })`. With `many` every click does, until Esc,
     * a double click or a right click. `moved(point | null)` follows the pointer, and `ended()` runs once when the asking is over, whichever
     * way. Returns what gives it up.
     */
    pickPoint(request) {
      stopPicking();
      picker = request;
      tell();
      return () => { if (picker === request) stopPicking(); };
    },
    stopPicking,
    get picker() { return picker; },
  };
}
/** The one list of the app. */
export const stageThings = createStageThings();

const svg = (tag, attributes = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};
const line = (points, className) => svg('path', { class: className, d: points.map((point, i) => `${i ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join('') });

/**
 * `camera()` is the camera the picture was last drawn with, `cast(origin, dir, far)` the map along a ray ({ distance, normal } or null),
 * `visible()` whether the picture is one to work in (not clean playback) and `playing()` hides the handles while the film runs.
 */
export function createStageGizmo({ stage, editor, camera, cast, visible = () => true, playing = () => false, things = stageThings }) {
  let layer = null, tags = null, hint = null;
  // The last picture's things and handles, for the pointer: { source, thing, at, top } and { kind, axis, points }.
  let shown = [], handles = [], hot = null, drag = null, ghost = null, drawn = '';

  const box = () => stage.getBoundingClientRect();
  const wanted = () => editor.enabled() && visible() && (things.sources.length > 0 || things.picker !== null);
  function build() {
    if (layer) return;
    layer = svg('svg', { class: 'ed-gizmo', 'aria-hidden': 'true' });
    tags = Object.assign(document.createElement('div'), { className: 'ed-gizmo-tags' });
    hint = Object.assign(document.createElement('p'), { className: 'ed-gizmo-hint', hidden: true });
    stage.append(layer, tags, hint);
  }

  /** Reads what there is at the playhead: [{ source, thing, picked }]. */
  function collect() {
    const rows = [];
    for (const source of things.sources) {
      const picked = source.picked?.() ?? [];
      const on = source.shown?.() !== false;
      if (!on && !picked.length) continue;
      for (const thing of source.things(editor.time) ?? []) {
        const is = picked.includes(thing.key);
        if (on || is) rows.push({ source, thing, picked: is });
      }
    }
    return rows;
  }
  function clear() {
    if (!layer || drawn === '') return;
    drawn = '';
    shown = [];
    handles = [];
    layer.replaceChildren();
    tags.replaceChildren();
    hint.hidden = true;
    hover(null);
  }

  /** Draws the tags and handles for the picture just drawn. Called after every frame of the editor, so it does nothing without things. */
  function refresh() {
    if (!wanted()) return clear();
    const { picker } = things;
    const rows = collect();
    if (!rows.length && !picker) return clear();
    build();
    const { width, height } = box();
    if (!(width > 0)) return;
    const lens = camera();
    const matrix = viewProjection(lens);
    const at = point => projectPoint(matrix, point, width, height);
    const eye = lens.matrixWorld.elements;
    // Nothing moved and nothing changed: the page already shows this.
    const key = [width, height, hot, picker?.hint, playing(), ghost && ghost.join(), ...matrix.map(value => value.toFixed(4)),
      ...rows.map(({ thing, picked, source }) => `${source.id}:${thing.key}:${thing.x.toFixed(3)},${thing.y.toFixed(3)},${thing.z.toFixed(3)},${(thing.yaw ?? 0).toFixed(3)},${(thing.pitch ?? 0).toFixed(3)},${thing.label},${picked}`)].join('|');
    if (key === drawn) return;
    drawn = key;
    shown = rows.map(row => {
      const { thing } = row;
      const foot = at(thing), top = thing.tall ? at({ x: thing.x, y: thing.y + thing.tall, z: thing.z }) : foot;
      return { ...row, at: foot, top };
    }).filter(row => row.at || row.top);
    handles = [];
    const nodes = [];
    const lead = shown.findLast(row => row.picked);
    for (const row of shown) if (row.picked) nodes.push(...ground(row.thing, at));
    if (lead && !playing() && !picker) nodes.push(...gizmo(lead.thing, at, [eye[12], eye[13], eye[14]]));
    if (ghost) nodes.push(...ground({ x: ghost[0], y: ghost[1], z: ghost[2] }, at));
    layer.setAttribute('viewBox', `0 0 ${width} ${height}`);
    layer.replaceChildren(...nodes);
    const seen = shown.map(row => ({ ...row, place: row.top ?? row.at })).filter(({ place }) => !(place.x < 0 || place.y < 0 || place.x > width || place.y > height));
    // About as wide as the text is drawn; measuring it would lay the page out in every frame.
    const heights = spreadTags(seen.map(({ thing, place }) => ({ x: place.x, y: place.y, width: 16 + 6.5 * (thing.label ?? '').length })));
    tags.replaceChildren(...seen.map(({ thing, picked, place }, i) => {
      const tag = Object.assign(document.createElement('span'), { className: `ed-gizmo-tag${picked ? ' is-picked' : ''}`, textContent: thing.label ?? '' });
      tag.style.transform = `translate(${place.x.toFixed(1)}px, ${heights[i].toFixed(1)}px)`;
      if (thing.tape) tag.style.setProperty('--tape', thing.tape);
      return tag;
    }));
    hint.hidden = !picker;
    if (picker) hint.textContent = `${picker.hint}. ${picker.many ? 'Right click or Esc ends.' : 'Esc cancels.'}`;
  }

  /** A ring on the floor under a thing, with a tick the way it faces. */
  function ground({ x, y, z, yaw }, at) {
    const ring = [];
    for (let i = 0; i <= 40; i++) {
      const angle = i / 40 * Math.PI * 2;
      const point = at({ x: x + Math.cos(angle) * 0.45, y: y + 0.02, z: z + Math.sin(angle) * 0.45 });
      if (!point) return [];
      ring.push(point);
    }
    const nodes = [line(ring, 'gizmo-ring')];
    if (yaw !== undefined) {
      const way = facing(yaw);
      const from = at({ x: x + way[0] * 0.45, y: y + 0.02, z: z + way[2] * 0.45 }), to = at({ x: x + way[0] * 0.85, y: y + 0.02, z: z + way[2] * 0.85 });
      if (from && to) nodes.push(line([from, to], 'gizmo-ring'));
    }
    return nodes;
  }

  /** The handles of a picked thing: three arrows, a square that slides it over the ground, a ring that turns it and a knob that aims it. */
  function gizmo(thing, at, eye) {
    const centre = [thing.x, thing.y + (thing.tall ? thing.tall / 2 : 0), thing.z];
    const middle = at({ x: centre[0], y: centre[1], z: centre[2] });
    if (!middle) return [];
    const size = handleSize(Math.hypot(...sub(centre, eye)));
    const project = point => at({ x: point[0], y: point[1], z: point[2] });
    const nodes = [];
    const put = (kind, points, className, extra = {}) => {
      handles.push({ kind, points, thing, ...extra });
      nodes.push(line(points, `${className}${hot === kind ? ' is-hot' : ''}`));
    };
    if (thing.yaw !== undefined) {
      const ring = [];
      for (let i = 0; i <= 48; i++) {
        const angle = i / 48 * Math.PI * 2;
        const point = project([centre[0] + Math.cos(angle) * size * 0.78, thing.tall ? thing.y + 0.03 : centre[1], centre[2] + Math.sin(angle) * size * 0.78]);
        if (point) ring.push(point);
      }
      if (ring.length > 4) put('turn', ring, 'gizmo-turn');
    }
    if (thing.pitch !== undefined) {
      const knob = project(add(centre, facing(thing.yaw ?? 0, thing.pitch), size * 1.5));
      if (knob) {
        put('aim', [middle, knob], 'gizmo-aim');
        nodes.push(svg('circle', { class: `gizmo-knob${hot === 'aim' ? ' is-hot' : ''}`, cx: knob.x, cy: knob.y, r: 6 }));
      }
    }
    for (const [name, axis] of Object.entries(AXES)) {
      const from = project(add(centre, axis, size * 0.16)), tip = project(add(centre, axis, size));
      // An arrow that points at the camera is too short to pull.
      if (!from || !tip || Math.hypot(tip.x - middle.x, tip.y - middle.y) < 14) continue;
      put(name, [from, tip], `gizmo-axis is-${name}`, { axis });
      const angle = Math.atan2(tip.y - from.y, tip.x - from.x) * 180 / Math.PI;
      nodes.push(svg('path', { class: `gizmo-head is-${name}${hot === name ? ' is-hot' : ''}`, d: 'M7 0L-5 5V-5Z', transform: `translate(${tip.x.toFixed(1)} ${tip.y.toFixed(1)}) rotate(${angle.toFixed(1)})` }));
    }
    handles.push({ kind: 'slide', points: [middle, middle], thing });
    nodes.push(svg('rect', { class: `gizmo-slide${hot === 'slide' ? ' is-hot' : ''}`, x: middle.x - 6, y: middle.y - 6, width: 12, height: 12, rx: 2 }));
    return nodes;
  }

  // ── The pointer ──
  const pixel = event => { const { left, top, width, height } = box(); return { x: event.clientX - left, y: event.clientY - top, width, height }; };
  const ray = event => { const { x, y, width, height } = pixel(event); return pointerRay(camera(), x, y, width, height); };
  const overControl = event => Boolean(event.target?.closest?.('button, .ed-monitor, input'));
  /** The handle under the pointer: the middle square first, then the arrows, then the rest. */
  function handleAt({ x, y }) {
    let best = null, reach = REACH;
    for (const kind of ['slide', 'x', 'y', 'z', 'aim', 'turn']) {
      const handle = handles.find(row => row.kind === kind);
      if (!handle) continue;
      const distance = distanceTo(handle.points, x, y);
      if (distance < reach - (best ? 2 : 0)) { best = handle; reach = distance; if (kind === 'slide') break; }
    }
    return best;
  }
  function thingAt({ x, y }) {
    const bodies = shown.map(row => {
      if (!row.at || !row.top || !row.thing.tall) return row.at ?? row.top;
      // Anywhere on a body: the nearest point of the line from its feet to its head, as wide as it stands.
      const near = nearestOn(row.at, row.top, x, y);
      const half = Math.max(0, Math.hypot(row.top.x - row.at.x, row.top.y - row.at.y) * 0.16 - 4);
      const away = Math.hypot(near.x - x, near.y - y);
      const share = away > 0 ? Math.max(0, away - half) / away : 0;
      return { x: x + (near.x - x) * share, y: y + (near.y - y) * share, depth: row.at.depth };
    });
    const index = pointUnder(bodies, x, y, REACH);
    return index < 0 ? null : shown[index];
  }
  function hover(kind) {
    if (hot === kind) return;
    hot = kind;
    stage.classList.toggle('on-gizmo', Boolean(kind));
  }
  /** The point of the map under the pointer, or null in the sky. */
  function mapPoint(event) {
    const { origin, dir } = ray(event);
    const hit = cast?.(origin, dir, FAR);
    if (!hit) return null;
    const [x, y, z] = add(origin, dir, hit.distance);
    return { x, y, z, normal: hit.normal ?? [0, 1, 0] };
  }
  // Esc while a handle is held takes the whole pull back: every step of it goes to the film under one gesture (film-history.mjs).
  /** The floor under a point, looked for from a little above it so steps and kerbs are climbed; the point's own height without one. */
  function floorUnder([x, y, z]) {
    const hit = cast?.([x, y + 1.1, z], [0, -1, 0], 30);
    return hit ? y + 1.1 - hit.distance : y;
  }

  function begin(handle, event) {
    const lead = handle.thing;
    const source = shown.find(row => row.thing === lead).source;
    const moving = shown.filter(row => row.picked && row.source === source).map(row => ({ ...row.thing }));
    const centre = [lead.x, lead.y + (lead.tall ? lead.tall / 2 : 0), lead.z];
    const start = ray(event);
    const level = onLevel(start, handle.kind === 'turn' && lead.tall ? lead.y : centre[1]);
    drag = { handle, source, moving, lead, centre, start, level, x: event.clientX, y: event.clientY, turned: 0, last: level && Math.atan2(level[2] - centre[2], level[0] - centre[0]), moved: false,
      axisAt: handle.axis && alongAxis(start, centre, handle.axis) };
  }
  function pull(event) {
    const { handle: { kind, axis }, source, moving, lead, centre } = drag;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_PIXELS) return;
    drag.moved = true;
    const now = ray(event);
    const fine = event.shiftKey ? 0.2 : 1;
    let label, moves;
    if (kind === 'turn' || kind === 'aim') {
      let yaw = 0, pitch = 0;
      if (kind === 'turn') {
        const level = onLevel(now, lead.tall ? lead.y : centre[1]);
        if (level && drag.last !== null) {
          const angle = Math.atan2(level[2] - centre[2], level[0] - centre[0]);
          drag.turned -= wrap(angle - drag.last) * fine;
          drag.last = angle;
        // Seen from the side the ring is a line: then the pointer turns it as it goes across.
        } else drag.turned = (drag.x - event.clientX) * TURN_PER_PIXEL * 2 * fine;
        yaw = event.ctrlKey ? toStep(drag.turned, Math.PI / 36) : drag.turned;
      } else {
        yaw = (drag.x - event.clientX) * TURN_PER_PIXEL * fine;
        pitch = (drag.y - event.clientY) * TURN_PER_PIXEL * fine;
      }
      label = 'Rotate';
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      moves = moving.map(thing => {
        // Several turn together around the one whose ring is held.
        const dx = thing.x - lead.x, dz = thing.z - lead.z;
        return { key: thing.key, ...(moving.length > 1 && kind === 'turn' && { x: lead.x + dx * cos + dz * sin, y: thing.y, z: lead.z - dx * sin + dz * cos }),
          ...(thing.yaw !== undefined && { yaw: wrap(thing.yaw + yaw) }),
          ...(kind === 'aim' && thing.pitch !== undefined && { pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, thing.pitch + pitch)) }) };
      });
    } else {
      let by;
      if (axis) {
        const along = alongAxis(now, centre, axis);
        if (along === null || drag.axisAt === null) return;
        const amount = (along - drag.axisAt) * fine;
        by = axis.map(value => value * (event.ctrlKey ? toStep(amount, 0.25) : amount));
      } else {
        const level = onLevel(now, centre[1]);
        if (!level || !drag.level) return;
        by = sub(level, drag.level).map(value => value * fine);
      }
      label = 'Move';
      moves = moving.map(thing => {
        const [x, y, z] = add([thing.x, thing.y, thing.z], by);
        return { key: thing.key, x, y: thing.ground && axis !== AXES.y ? floorUnder([x, y, z]) : y, z };
      });
    }
    source.place(moves, { gesture: `gizmo-${source.id}`, label: `${label} ${moves.length > 1 ? `${moves.length} things` : lead.label ?? 'it'}` });
  }

  // In the capture phase and ahead of the camera keys: a press on a handle is this and nothing else.
  stage.addEventListener('pointerdown', event => {
    if (!wanted() || overControl(event)) return;
    const { picker } = things;
    if (picker) {
      if (event.button === 2) { things.stopPicking(); event.stopImmediatePropagation(); return; }
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.detail > 1 && picker.many) return things.stopPicking();
      const point = mapPoint(event);
      if (!point) return editor.notify('Click a position on the map.');
      if (!picker.many) things.stopPicking();
      picker.done(point);
      return;
    }
    if (event.button !== 0) return;
    const where = pixel(event);
    const handle = playing() ? null : handleAt(where);
    const found = handle ? null : thingAt(where);
    if (!handle && !found) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (found) {
      found.source.pick?.(found.thing.key, { add: event.ctrlKey || event.shiftKey });
      if (event.detail > 1) found.source.open?.(found.thing.key);
      things.refresh();
      return;
    }
    try { stage.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    begin(handle, event);
    const parts = [['pointermove', move], ['pointerup', stopDrag], ['pointercancel', stopDrag]];
    function move(moved) { moved.stopImmediatePropagation(); if (drag) pull(moved); }
    function stopDrag() {
      for (const [type, run] of parts) stage.removeEventListener(type, run, true);
      drag = null;
      things.refresh();
    }
    for (const [type, run] of parts) stage.addEventListener(type, run, true);
  }, true);
  stage.addEventListener('pointermove', event => {
    if (event.buttons !== 0 || !layer || !wanted()) return;
    const { picker } = things;
    if (picker) {
      const point = overControl(event) ? null : mapPoint(event);
      ghost = point && [point.x, point.y, point.z];
      picker.moved?.(point);
      stage.classList.add('is-picking');
      return refresh();
    }
    if (!shown.length) return;
    const where = pixel(event);
    const handle = playing() || overControl(event) ? null : handleAt(where);
    const before = hot;
    hover(handle?.kind ?? (thingAt(where) ? 'thing' : null));
    if (hot !== before) refresh();
  });

  let release = null;
  things.onChange(() => {
    if (things.picker && !release) release = editor.holdDrag(() => { const { many } = things.picker; things.stopPicking(); if (!many) editor.notify('Canceled.'); });
    else if (!things.picker && release) {
      release();
      release = null;
      ghost = null;
      stage.classList.remove('is-picking');
    }
    refresh();
  });

  return {
    /** After every frame of the editor. */
    refresh,
    /** Opens the menu of the thing under the pointer. False when there is none. */
    menu(event) {
      if (!wanted() || overControl(event)) return false;
      const found = thingAt(pixel(event));
      const items = found?.source.menu?.(found.thing.key);
      if (!items?.length) return false;
      found.source.pick?.(found.thing.key, { add: false });
      openContextMenu(event.clientX, event.clientY, items);
      return true;
    },
    /** The place in the map under the pointer: { x, y, z, normal }, or null in the sky. */
    pointAt: event => mapPoint(event),
    /** For checks: where the tags and the handles are on the picture. */
    get checks() {
      return { things: shown.map(({ source, thing, at, picked }) => ({ source: source.id, key: thing.key, picked, x: at?.x, y: at?.y })),
        handles: Object.fromEntries(handles.map(({ kind, points }) => [kind, { from: points[0], to: points.at(-1), mid: points[Math.floor(points.length / 2)] }])) };
    },
  };
}

function nearestOn(a, b, x, y) {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const share = length > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0;
  return { x: a.x + dx * share, y: a.y + dy * share };
}
/** Pixels from (x, y) to a line through `points`. */
export function distanceTo(points, x, y) {
  let best = Infinity;
  for (let i = 0; i < Math.max(1, points.length - 1); i++) {
    const near = nearestOn(points[i], points[i + 1] ?? points[i], x, y);
    best = Math.min(best, Math.hypot(near.x - x, near.y - y));
  }
  return best;
}
