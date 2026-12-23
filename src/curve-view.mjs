// The timing of a stretch of the camera path as a curve you drag: time runs right, the way flown runs up. Two handles bend it, like a CSS
// cubic-bezier. `change(curve, { done })` runs while a handle moves and once more when it is let go.
const NS = 'http://www.w3.org/2000/svg';
const SIZE = 100, EDGE = 8;
const clamp = value => Math.min(1, Math.max(0, value));
const X = value => EDGE + value * (SIZE * 2 - EDGE * 2), Y = value => SIZE - EDGE - value * (SIZE - EDGE * 2);
const svg = (tag, attributes) => { const el = document.createElementNS(NS, tag); for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value); return el; };

export function createCurveView({ change }) {
  const el = svg('svg', { class: 'cam-curve', viewBox: `0 0 ${SIZE * 2} ${SIZE}`, role: 'img', 'aria-label': 'Timing curve' });
  const arms = [svg('line', { class: 'cam-curve-arm' }), svg('line', { class: 'cam-curve-arm' })];
  const line = svg('path', { class: 'cam-curve-line' });
  const marker = svg('line', { class: 'cam-curve-now', y1: EDGE, y2: SIZE - EDGE });
  const handles = [0, 1].map(index => svg('circle', { class: 'cam-curve-handle', r: 5, 'data-handle': index }));
  el.append(svg('rect', { class: 'cam-curve-box', x: EDGE, y: EDGE, width: SIZE * 2 - EDGE * 2, height: SIZE - EDGE * 2 }),
    svg('line', { class: 'cam-curve-plain', x1: X(0), y1: Y(0), x2: X(1), y2: Y(1) }), marker, ...arms, line, ...handles);
  const PLAIN = [0.33, 0.33, 0.67, 0.67];
  let curve = PLAIN, own = false, disabled = false;
  function draw() {
    const [x1, y1, x2, y2] = curve;
    line.setAttribute('d', `M${X(0)} ${Y(0)}C${X(x1)} ${Y(y1)} ${X(x2)} ${Y(y2)} ${X(1)} ${Y(1)}`);
    for (const [index, [x, y, fromX, fromY]] of [[x1, y1, 0, 0], [x2, y2, 1, 1]].entries()) {
      for (const [name, value] of [['x1', X(fromX)], ['y1', Y(fromY)], ['x2', X(x)], ['y2', Y(y)]]) arms[index].setAttribute(name, value);
      handles[index].setAttribute('cx', X(x));
      handles[index].setAttribute('cy', Y(y));
    }
    el.classList.toggle('is-own', own);
    el.classList.toggle('is-disabled', disabled);
  }
  el.addEventListener('pointerdown', event => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    const at = moved => {
      const rect = el.getBoundingClientRect();
      return [clamp(((moved.clientX - rect.left) / rect.width * SIZE * 2 - EDGE) / (SIZE * 2 - EDGE * 2)), clamp(1 - ((moved.clientY - rect.top) / rect.height * SIZE - EDGE) / (SIZE - EDGE * 2))];
    };
    // The nearer handle comes along, wherever on the curve the press is.
    const [px, py] = at(event);
    const index = Math.hypot((px - curve[0]) * 2, py - curve[1]) <= Math.hypot((px - curve[2]) * 2, py - curve[3]) ? 0 : 1;
    try { el.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    const move = moved => {
      const next = [...curve];
      [next[index * 2], next[index * 2 + 1]] = at(moved);
      curve = next;
      own = true;
      draw();
      change(curve);
    };
    const stop = () => { for (const [type, run] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) el.removeEventListener(type, run); };
    for (const [type, run] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) el.addEventListener(type, run);
  });
  draw();
  return {
    el,
    /** Shows a curve, or the plain diagonal without one; `now` is how far the playhead is through the stretch. */
    set(next, { disabled: off = false, now = null } = {}) {
      own = Boolean(next);
      curve = next ?? PLAIN;
      disabled = off;
      marker.setAttribute('x1', X(now ?? 0));
      marker.setAttribute('x2', X(now ?? 0));
      marker.style.display = now === null ? 'none' : '';
      draw();
    },
  };
}
