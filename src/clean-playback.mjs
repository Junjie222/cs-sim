// Clean playback: the picture alone in the whole window, without panels, labels, guides or the drawn camera path, for watching the film.
// Esc or its own key ends it and brings the editor back as it was. In the desktop app the window goes full screen with it.

/**
 * `play()` starts playback when it stands and `stop()` ends it, `look()` picks the camera to watch and returns how to put the old one
 * back (or null), `fullScreen(on)` asks the window and answers whether it did. `changed(on)` hears both ends.
 */
export function createCleanPlayback({ editor, body = document.body, play, stop, look, fullScreen = async () => false, changed = () => {} }) {
  let on = false;
  let back = null;
  let filled = false;

  function enter() {
    if (on || !editor.enabled()) return;
    on = true;
    back = look?.() ?? null;
    body.dataset.edClean = 'on';
    void Promise.resolve(fullScreen(true)).then(done => {
      // It may have ended before the window answered.
      if (done && !on) return fullScreen(false);
      filled = Boolean(done);
    }).catch(() => {});
    changed(true);
    play();
  }
  function leave() {
    if (!on) return;
    on = false;
    delete body.dataset.edClean;
    if (filled) void Promise.resolve(fullScreen(false)).catch(() => {});
    filled = false;
    stop();
    back?.();
    back = null;
    changed(false);
  }
  editor.registry.commands.add({ id: 'cleanPlayback', label: 'Full screen playback', group: 'Playback', keys: ['F11'], menu: 'view', section: 'picture',
    keywords: 'full screen fullscreen watch cinema present', run: () => on ? leave() : enter(), checked: () => on, when: () => on || editor.enabled() });
  // Another take opened under it.
  editor.onFilm((film, before) => { if (!before) leave(); });
  // Esc (editor-keyboard.mjs asks `clean`).
  editor.keyboard.provide({ clean: () => on });
  editor.keyboard.handle({ leaveClean: leave });
  return { enter, leave, get on() { return on; } };
}
