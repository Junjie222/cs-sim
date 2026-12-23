// The seams between the editor's panels: drag one to make a panel wider or the timeline taller, double-click it for the size the
// editor would pick. The sizes themselves are laid out and clamped by editor-layout.mjs and kept by the shell.

const DRAG_PIXELS = 3;
/** What moving the pointer by `dx`, `dy` makes of a panel that was `size`: the right panel and the timeline grow the other way. */
export const seamSize = (panel, size, dx, dy) => Math.round(panel === 'left' ? size + dx : panel === 'right' ? size - dx : size - dy);

const SEAMS = [['left', 'Outliner width'], ['right', 'Properties width'], ['timeline', 'Timeline height']];

/**
 * `size(panel)` is what it measures now, `resize(panel, px)` lays the editor out with it (null: automatic again) and `keep()` stores
 * the sizes once a drag is over.
 */
export function createSeams({ parent, size, resize, keep }) {
  for (const [panel, label] of SEAMS) {
    const seam = Object.assign(document.createElement('div'), { className: `ed-seam is-${panel}`, title: `${label}: drag, or double-click for automatic` });
    seam.setAttribute('role', 'separator');
    seam.setAttribute('aria-label', label);
    seam.setAttribute('aria-orientation', panel === 'timeline' ? 'horizontal' : 'vertical');
    seam.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      try { seam.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
      const from = size(panel);
      let dragged = false;
      const move = moved => {
        const dx = moved.clientX - event.clientX, dy = moved.clientY - event.clientY;
        if (!dragged && Math.hypot(dx, dy) < DRAG_PIXELS) return;
        dragged = true;
        seam.classList.add('is-dragged');
        resize(panel, seamSize(panel, from, dx, dy));
      };
      const end = () => {
        seam.removeEventListener('pointermove', move);
        seam.removeEventListener('pointerup', end);
        seam.removeEventListener('pointercancel', end);
        seam.classList.remove('is-dragged');
        if (dragged) keep();
      };
      seam.addEventListener('pointermove', move);
      seam.addEventListener('pointerup', end);
      seam.addEventListener('pointercancel', end);
    });
    seam.addEventListener('dblclick', () => { resize(panel, null); keep(); });
    parent.append(seam);
  }
}
