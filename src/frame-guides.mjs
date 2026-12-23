// Framing guides over the editor's picture: thirds, the centre, safe areas, diagonals, and a gate that shows how the picture would be
// cut to another shape. They are lines on the page, never part of a render, and take no time while they stand.
import { check, note, select } from './editor-ui.mjs';

export const GATES = Object.freeze([['', 'Off'], ['2.39', '2.39 cinema'], ['1.85', '1.85 cinema'], ['1.7778', '16:9'], ['1.3333', '4:3'], ['1', '1:1 square'], ['0.8', '4:5 portrait'], ['0.5625', '9:16 vertical']]);
const LINES = Object.freeze({ thirds: 'Thirds', centre: 'Centre', safe: 'Safe areas', diagonals: 'Diagonals' });
const STORE = 'ed-guides';

export function normalizeGuides(stored) {
  const from = stored && typeof stored === 'object' ? stored : {};
  const guides = { on: from.on === true, gate: GATES.some(([id]) => id === String(from.gate)) ? String(from.gate) : '' };
  for (const id of Object.keys(LINES)) guides[id] = from[id] === true;
  // Guides that are on show something: the thirds, until anything else is chosen.
  if (!guides.gate && !Object.keys(LINES).some(id => guides[id])) guides.thirds = true;
  return guides;
}

/** The part of a picture of shape `aspect` that a gate of shape `gate` keeps, as shares of the picture: { x, y, w, h }. */
export function gateBox(aspect, gate) {
  if (!(gate > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  const w = Math.min(1, gate / aspect), h = Math.min(1, aspect / gate);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
/**
 * What to draw: lines [x1, y1, x2, y2] and boxes [x, y, w, h], as shares of the picture. They sit inside the gate, or without one inside
 * the look's black bars (`letterbox`, a shape or 0): that is the picture people see.
 */
export function guideShapes(guides, aspect, letterbox = 0) {
  const box = gateBox(aspect, Number(guides.gate) || letterbox);
  const x = share => box.x + share * box.w, y = share => box.y + share * box.h;
  const lines = [], boxes = [];
  if (guides.thirds) for (const third of [1 / 3, 2 / 3]) lines.push([x(third), y(0), x(third), y(1)], [x(0), y(third), x(1), y(third)]);
  if (guides.diagonals) lines.push([x(0), y(0), x(1), y(1)], [x(0), y(1), x(1), y(0)]);
  if (guides.centre) {
    // A cross whose arms are equally long on the screen.
    const arm = 0.03;
    lines.push([0.5 - arm / aspect, 0.5, 0.5 + arm / aspect, 0.5], [0.5, 0.5 - arm, 0.5, 0.5 + arm]);
  }
  // Action safe 93% and title safe 90%, as broadcasters set them for wide pictures.
  if (guides.safe) for (const share of [0.93, 0.9]) boxes.push([x((1 - share) / 2), y((1 - share) / 2), box.w * share, box.h * share]);
  return { box, lines, boxes };
}

const svg = (tag, attributes = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};

/** `aspect()` is the export's shape. Returns { refresh } for when that changes. */
export function createFrameGuides({ stage, editor, aspect }) {
  const { registry } = editor;
  const read = () => { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } };
  let guides = normalizeGuides(read());
  let drawn = '';
  const layer = svg('svg', { class: 'ed-guides', viewBox: '0 0 1 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const label = Object.assign(document.createElement('span'), { className: 'ed-guides-label', hidden: true });
  stage.append(layer, label);
  // What the panel's rows show.
  const rows = [];

  function set(patch) {
    guides = normalizeGuides({ ...guides, ...patch });
    try { localStorage.setItem(STORE, JSON.stringify(guides)); } catch { /* storage may be unavailable */ }
    refresh();
  }
  function refresh() {
    const shape = aspect(), letterbox = editor.look?.letterbox ?? 0;
    const key = JSON.stringify([guides, shape, letterbox]);
    if (key === drawn) return;
    drawn = key;
    layer.style.display = guides.on ? '' : 'none';
    label.hidden = !guides.on || !guides.gate;
    for (const sync of rows) sync();
    if (!guides.on) return layer.replaceChildren();
    const { box, lines, boxes } = guideShapes(guides, shape, letterbox);
    const nodes = [];
    if (guides.gate) {
      nodes.push(svg('path', { class: 'ed-guides-mask', 'fill-rule': 'evenodd', d: `M0 0H1V1H0ZM${box.x} ${box.y}H${box.x + box.w}V${box.y + box.h}H${box.x}Z` }));
      label.textContent = GATES.find(([id]) => id === guides.gate)[1];
      label.style.left = `${box.x * 100}%`;
      label.style.bottom = `${box.y * 100}%`;
    }
    // Every line twice: a dark one under a light one reads on any picture.
    for (const tone of ['is-dark', 'is-light']) {
      for (const [x1, y1, x2, y2] of lines) nodes.push(svg('line', { class: tone, x1, y1, x2, y2 }));
      for (const [x, y, width, height] of boxes) nodes.push(svg('rect', { class: tone, x, y, width, height }));
    }
    layer.replaceChildren(...nodes);
  }

  registry.commands.add({ id: 'guides', label: 'Framing guides', group: 'View', keys: ['Quote'], menu: 'view', section: 'picture',
    keywords: 'thirds grid safe composition overlay gate crop aspect', run: () => set({ on: !guides.on }), checked: () => guides.on });
  registry.panels.add({ id: 'guides', page: 'camera', title: 'Framing guides', order: 95, build(host) {
    const on = check({ label: 'Show guides', change: value => set({ on: value }) });
    rows.push(() => on.set(guides.on));
    host.append(on.el);
    for (const [id, text] of Object.entries(LINES)) {
      const row = check({ label: text, change: value => set({ [id]: value }) });
      rows.push(() => { row.set(guides[id]); row.el.hidden = !guides.on; });
      host.append(row.el);
    }
    const gate = select({ label: 'Gate', options: GATES, title: 'How the picture would be cut to another shape', change: value => set({ gate: value }) });
    const about = note('Only in the editor. Renders stay clean.');
    rows.push(() => { gate.set(guides.gate); gate.el.hidden = about.hidden = !guides.on; });
    host.append(gate.el, about);
    for (const sync of rows) sync();
  } });
  refresh();
  return { refresh, get on() { return guides.on; } };
}
