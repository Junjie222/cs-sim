// The camera keys in the picture as things to work with: click one to select it and go there, drag it to move it across the view, right-
// click it for more. The keys themselves are drawn in the map (camera-path-preview.mjs); this finds the one under the pointer.
import { openContextMenu } from './context-menu.mjs';

export const REACH_PIXELS = 14;
const DRAG_PIXELS = 4;
/** Rigs whose keys are places in the map. The others are measured from the player, so a drag in the map means nothing to them. */
const PLACED_RIGS = new Set(['own', 'watch']);

/** Where a point of the world is on a picture of `width` × `height`, or null behind the camera. `matrix` is projection × view, by column. */
export function projectPoint(matrix, { x, y, z }, width, height) {
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  if (!(w > 1e-4)) return null;
  return { x: ((matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / w + 1) / 2 * width,
    y: (1 - (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / w) / 2 * height, depth: w };
}
/** The point nearest to (x, y) within reach, or -1. Of two in the same place it is the one closer to the camera. */
export function pointUnder(points, x, y, reach = REACH_PIXELS) {
  let best = -1, bestDistance = Infinity;
  points.forEach((point, index) => {
    const distance = point ? Math.hypot(point.x - x, point.y - y) : Infinity;
    if (distance > reach) return;
    if (best < 0 || distance < bestDistance - 2 || (distance < bestDistance + 2 && point.depth < points[best].depth)) { best = index; bestDistance = distance; }
  });
  return best;
}
/** How far a drag of (dx, dy) pixels moves a point `depth` away, in the plane the camera faces. `axes` is the camera's world matrix. */
export function dragInView(axes, depth, dx, dy, height, tanHalfFov) {
  const scale = 2 * depth * tanHalfFov / height;
  return { x: (axes[0] * dx - axes[4] * dy) * scale, y: (axes[1] * dx - axes[5] * dy) * scale, z: (axes[2] * dx - axes[6] * dy) * scale };
}
/** projection × view of a three.js camera, as `projectPoint` wants it. */
export function viewProjection({ projectionMatrix: { elements: p }, matrixWorldInverse: { elements: v } }) {
  return Array.from({ length: 16 }, (_, index) => {
    const row = index % 4, column = index - row;
    return p[row] * v[column] + p[row + 4] * v[column + 1] + p[row + 8] * v[column + 2] + p[row + 12] * v[column + 3];
  });
}

/** Which of `points` get their number: `first` always, then in order each that is on the picture and not on top of one that has it. */
export function numberedPoints(points, { width, height }, first = -1, gap = 20) {
  const shown = [];
  const order = first >= 0 ? [first, ...points.keys()] : points.keys();
  for (const index of order) {
    const point = points[index];
    if (!point || shown.includes(index) || point.x < 0 || point.y < 0 || point.x > width || point.y > height) continue;
    if (shown.every(other => Math.hypot(points[other].x - point.x, points[other].y - point.y) >= gap)) shown.push(index);
  }
  return shown.sort((a, b) => a - b);
}

/** `camera()` is the camera the picture was last drawn with, `path()` the drawn path ({ keys, rig, poseAt }) or null while it is not shown. */
export function createPathHandles({ stage, editor, camera, path }) {
  let hovered = -1;
  /** Where the keys of the shown path are on the picture, in its own pixels; null for one behind the camera. */
  function places(shown, box) {
    const view = viewProjection(camera());
    return shown.keys.map(key => projectPoint(view, shown.poseAt(key.t), box.width, box.height));
  }
  /** The key under the pointer: { key, index, point, rig, height }, or null. */
  function keyAt(event) {
    // Not over a control on the picture (the camera monitor, a menu).
    if (event.target?.closest?.('button, .ed-monitor')) return null;
    const shown = editor.enabled() ? path() : null;
    if (!shown?.keys?.length) return null;
    const box = stage.getBoundingClientRect();
    if (!(box.width > 0)) return null;
    const points = places(shown, box);
    const index = pointUnder(points, event.clientX - box.left, event.clientY - box.top);
    return index < 0 ? null : { key: shown.keys[index], index, point: points[index], rig: shown.rig ?? 'own', height: box.height };
  }
  // The keys' numbers beside them, as in the key's own panel. They are the page's, so no still or video ever has them.
  let numbers = null, written = '';
  function refresh() {
    const shown = editor.enabled() ? path() : null;
    if (!shown?.keys?.length) { if (written) { numbers.replaceChildren(); written = ''; } return; }
    const box = stage.getBoundingClientRect(), points = places(shown, box);
    const at = editor.selection.camera?.anchor;
    const picked = at === undefined ? -1 : shown.keys.findIndex(key => Math.abs(key.t - at) < 1e-6);
    const rows = numberedPoints(points, box, picked).map(index => [index, Math.round(points[index].x), Math.round(points[index].y)]);
    const text = `${picked}|${rows.join(';')}`;
    if (text === written) return;
    written = text;
    if (!numbers) { numbers = Object.assign(document.createElement('div'), { className: 'ed-key-numbers' }); numbers.setAttribute('aria-hidden', 'true'); stage.append(numbers); }
    numbers.replaceChildren(...rows.map(([index, x, y]) => {
      const label = Object.assign(document.createElement('span'), { className: index === picked ? 'is-picked' : '', textContent: String(index + 1) });
      label.style.transform = `translate(${x + 9}px, ${y - 18}px)`;
      return label;
    }));
  }
  const select = t => editor.setSelection({ camera: { times: [t], anchor: t } });
  const goTo = key => { select(key.t); editor.seek(key.t); };
  function hover(found) {
    const index = found?.index ?? -1;
    if (index === hovered) return;
    hovered = index;
    stage.classList.toggle('on-path-key', Boolean(found));
    if (found) stage.title = `Camera key ${index + 1} at ${found.key.t.toFixed(2)} s`;
    else stage.removeAttribute('title');
  }

  stage.addEventListener('pointermove', event => { if (event.buttons === 0) hover(keyAt(event)); });
  stage.addEventListener('pointerleave', () => hover(null));
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const found = keyAt(event);
    if (!found) return;
    event.preventDefault();
    try { stage.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    const { t, x, y, z } = found.key;
    let dragged = false;
    const parts = [['pointermove', move], ['pointerup', end], ['pointercancel', end]];
    function move(moved) {
      const dx = moved.clientX - event.clientX, dy = moved.clientY - event.clientY;
      if (!dragged) {
        if (!PLACED_RIGS.has(found.rig) || Math.hypot(dx, dy) < DRAG_PIXELS) return;
        dragged = true;
        select(t);
      }
      const lens = camera();
      const by = dragInView(lens.matrixWorld.elements, found.point.depth, dx, dy, found.height, 1 / lens.projectionMatrix.elements[5]);
      editor.editCamera('Move a camera key in the picture', { keys: editor.cameraKeys.map(key => key.t === t ? { ...key, x: x + by.x, y: y + by.y, z: z + by.z } : key) }, { gesture: 'path-drag' });
    }
    function end(up) {
      for (const [type, run] of parts) stage.removeEventListener(type, run);
      if (!dragged && up.type === 'pointerup') goTo(found.key);
    }
    for (const [type, run] of parts) stage.addEventListener(type, run);
  });

  return {
    /** After a frame of the editor was drawn: the numbers follow the camera. */
    refresh,
    /** For checks: the places of the keys on the picture. */
    get places() { const shown = path(); return shown ? places(shown, stage.getBoundingClientRect()) : []; },
    /** Opens the menu of the key under the pointer. False when there is none. */
    menu(event) {
      const found = keyAt(event);
      if (!found) return false;
      const { key } = found;
      openContextMenu(event.clientX, event.clientY, [
        { label: 'Go to keyframe', run: () => goTo(key) },
        { label: 'Look from keyframe', run() { goTo(key); editor.flyFrom(path().poseAt(key.t)); } },
        null,
        { label: 'Delete keyframe', run() { select(key.t); editor.deleteKeys(); } },
      ]);
      return true;
    },
  };
}
