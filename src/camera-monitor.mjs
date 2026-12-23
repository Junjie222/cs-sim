// The camera monitor: a small picture of what the film shows, in a corner of the free cam's view, so a path can be judged while flying
// around it. It is a second, smaller frame of the same scene, so it is limited: at most ten a second, never more than about an eighth of
// the time, and none at all while nothing in it changed.

export const MONITOR_WIDTHS = Object.freeze({ min: 180, start: 300, max: 760 });
const FASTEST_MS = 100;
/** The pause after a small picture is this many times what it cost. */
const SHARE = 8;
const STORE = 'ed-monitor';

/** How long until the next small picture may be drawn (0: now). `cost` is what the last one took in ms. */
export const monitorWait = ({ now, last, cost }) => Math.max(0, last + Math.max(FASTEST_MS, cost * SHARE) - now);

export function normalizeMonitor(stored) {
  const width = Number(stored?.width);
  return { on: stored?.on === true, width: Number.isFinite(width) && width > 0 ? Math.round(Math.min(MONITOR_WIDTHS.max, Math.max(MONITOR_WIDTHS.min, width))) : MONITOR_WIDTHS.start };
}

/**
 * `choice(t)` is the film's camera at film second `t` (undefined while it has none), `draw(choice, t)` draws it on `source`, the app's
 * canvas (false: not ready yet), `aspect()` is the picture's shape, `redraw()` asks the app for a frame and `released()` hears that
 * the monitor was switched off, so what it drew with can go.
 */
export function createCameraMonitor({ stage, editor, choice, draw, source, aspect, redraw, clean = () => false, released = () => {} }) {
  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className }, props);
  const read = () => { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } };
  let state = normalizeMonitor(read());
  let box, canvas, context;
  let shape = 0, last = -Infinity, cost = 0, shownFilm = null, shownTime = NaN, stale = true, hidden = true, drawn = 0;

  function set(patch) {
    state = normalizeMonitor({ ...state, ...patch });
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage may be unavailable */ }
    stale = true;
    if (box) box.style.width = `${state.width}px`;
    if (!state.on) { show(false); released(); }
    redraw();
  }
  function show(on) {
    if (hidden === !on) return;
    hidden = !on;
    if (on) { stale = true; if (!box) build(); }
    box.hidden = hidden;
  }
  function size() {
    shape = aspect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(state.width * ratio), height = Math.max(1, Math.round(state.width / shape * ratio));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
  function build() {
    box = make('div', 'ed-monitor');
    box.style.width = `${state.width}px`;
    canvas = make('canvas', '', { title: 'What the film shows. Click to look through it.' });
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'What the film shows');
    context = canvas.getContext('2d', { alpha: false });
    const corner = make('i', 'ed-monitor-corner', { title: 'Drag to resize' });
    const close = make('button', 'ed-monitor-close', { type: 'button', textContent: '×', title: 'Close the camera monitor' });
    close.setAttribute('aria-label', 'Close the camera monitor');
    box.append(canvas, make('span', 'ed-monitor-label', { textContent: 'Film' }), corner, close);
    close.addEventListener('click', () => set({ on: false }));
    canvas.addEventListener('click', () => editor.setMode('path'));
    // The picture underneath must not take these presses for its own.
    box.addEventListener('pointerdown', event => { if (event.button === 0) event.stopPropagation(); });
    corner.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      try { corner.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
      const from = state.width;
      const parts = [['pointermove', moved => set({ width: from + event.clientX - moved.clientX })], ['pointerup', end], ['pointercancel', end]];
      function end() { for (const [type, run] of parts) corner.removeEventListener(type, run); }
      for (const [type, run] of parts) corner.addEventListener(type, run);
    });
    stage.append(box);
  }

  editor.registry.commands.add({ id: 'monitor', label: 'Camera monitor', group: 'View', keys: ['KeyY'], menu: 'view', section: 'picture',
    keywords: 'picture in picture preview second camera', checked: () => state.on, when: editor.enabled,
    run() {
      set({ on: !state.on });
      if (state.on && !choice(editor.time)) editor.notify('Key the camera (K) and the monitor shows what the film sees while you fly.');
    } });

  return {
    get on() { return state.on; },
    /**
     * Called before the app draws a frame at film second `t`, `flying` while its free cam is on. Draws the small picture on the canvas
     * and copies it off when one is due; the app's own frame then goes over it. Returns ms to wait for one held back, or 0.
     */
    beforeFrame(now, t, flying) {
      const film = state.on && flying && !clean() ? choice(t) : undefined;
      show(Boolean(film));
      if (!film || (!stale && t === shownTime && editor.film === shownFilm)) return 0;
      const wait = monitorWait({ now, last, cost });
      if (wait) return wait;
      const began = performance.now();
      if (stale) size();
      if (draw(film, t) === false) return FASTEST_MS;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      cost = performance.now() - began;
      last = now;
      stale = false;
      shownTime = t;
      shownFilm = editor.film;
      drawn += 1;
      return 0;
    },
    /** The picture's shape may have changed. */
    refresh() { if (state.on && aspect() !== shape) stale = true; },
    /** For checks: small pictures drawn and what the last one took. */
    get stats() { return { drawn, cost }; },
  };
}
