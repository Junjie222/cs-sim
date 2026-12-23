// The editor's workspace around the film: framing guides, the camera monitor, clean playback, the drawn camera path and its keys, the
// right-click menus, the history list and stepping by frames of the video. Each part is a module of its own; this puts them together
// for app.mjs, which asks it before every frame it draws.
import { createCameraMonitor } from './camera-monitor.mjs';
import { createCleanPlayback } from './clean-playback.mjs';
import { createFrameGuides } from './frame-guides.mjs';
import { createHistoryList } from './history-list.mjs';
import { createPathHandles } from './path-handles.mjs';
import { createStageGizmo } from './stage-gizmo.mjs';
import { createSliderMenu, createStageMenu } from './stage-menu.mjs';

const PATH_STORE = 'ed-path-shown';
const PLAYER_STORE = 'strafe-player-path';

/** The film second one frame of the video on or back, on the video's own grid, so stepping back lands on the same frames. */
export function videoFrameStep(t, direction, { start = 0, fps, speed = 1 }) {
  const length = speed / fps;
  const frame = (t - start) / length;
  return start + (direction > 0 ? Math.floor(frame + 1e-3) + 1 : Math.ceil(frame - 1e-3) - 1) * length;
}

/**
 * `host`: canvas, settings() (the export's), start() (where the export begins), camera() (the drawn one), playing(), togglePlay(),
 * mode(), playerPath() (player-path.mjs), drawFilmView(choice, t) and releaseFilmView(), fullScreen(on), redraw(), cast(origin, dir, far) into the map.
 */
export function createWorkspace({ $, stage, editor, host }) {
  const { registry, keyboard } = editor;
  const aspect = () => { const { width, height } = host.settings(); return width / height; };
  let pathShown = true;
  try { pathShown = localStorage.getItem(PATH_STORE) !== 'off'; } catch { /* storage may be unavailable */ }

  const guides = createFrameGuides({ stage, editor, aspect });
  const clean = createCleanPlayback({ editor, fullScreen: host.fullScreen, changed: host.redraw,
    // The film is watched through its own camera when it has one, and the view that was there comes back.
    look() {
      const before = host.mode();
      if (!editor.cineReady || before === 'path') return null;
      // The free cam has a place of its own to go back to.
      const pose = before === 'free' ? editor.freeCamera : null;
      editor.setMode('path');
      return () => pose ? editor.flyFrom(pose) : editor.setMode(before);
    },
    play: () => { if (!host.playing()) host.togglePlay(); }, stop: () => { if (host.playing()) host.togglePlay(); } });
  const monitor = createCameraMonitor({ stage, editor, choice: t => editor.filmView(t), draw: host.drawFilmView, source: host.canvas, aspect, redraw: host.redraw, released: host.releaseFilmView, clean: () => clean.on });
  registry.commands.add({ id: 'pathShown', label: 'Camera path in the picture', group: 'View', keys: ['Semicolon'], menu: 'view', section: 'picture', keywords: 'show hide keys line overlay',
    checked: () => pathShown, run() {
      pathShown = !pathShown;
      try { localStorage.setItem(PATH_STORE, pathShown ? 'on' : 'off'); } catch { /* storage may be unavailable */ }
      host.redraw();
    } });
  let playerShown = false;
  try { playerShown = localStorage.getItem(PLAYER_STORE) === 'on'; } catch { /* storage may be unavailable */ }
  registry.commands.add({ id: 'playerPathShown', label: 'Player’s path in the picture', group: 'View', menu: 'view', section: 'picture', keywords: 'show hide line trail route movement speed jumps kills',
    checked: () => playerShown, run() {
      playerShown = !playerShown;
      try { localStorage.setItem(PLAYER_STORE, playerShown ? 'on' : 'off'); } catch { /* storage may be unavailable */ }
      if (playerShown) editor.notify(`Shows where the player goes ${editor.film.range ? 'between the marks' : 'around the playhead'}: blue is slow, red is fast, red dots are kills.${['pov', 'path'].includes(host.mode()) ? ' You see it in the free cam.' : ''}`);
      host.redraw();
    } });
  const step = direction => {
    if (host.playing()) host.togglePlay();
    const { fps, speed } = host.settings();
    editor.seek(Math.min(editor.duration, Math.max(0, videoFrameStep(editor.time, direction, { start: host.start(), fps, speed }))));
  };
  registry.commands.add(
    { id: 'frameBack', label: 'One video frame back', group: 'Playback', keys: ['Alt+Comma'], menu: 'timeline', section: 'frames', keywords: 'step', run: () => step(-1), when: editor.enabled, repeat: true },
    { id: 'frameForward', label: 'One video frame on', group: 'Playback', keys: ['Alt+Period'], menu: 'timeline', section: 'frames', keywords: 'step', run: () => step(1), when: editor.enabled, repeat: true },
  );
  const path = () => pathShown && !clean.on && host.mode() === 'free' ? editor.cameraPathPreview() ?? null : null;
  const drawn = () => {
    const player = playerShown && !clean.on && !['pov', 'path'].includes(host.mode()) ? host.playerPath() : null, keys = path();
    return player ? { ...keys, player } : keys;
  };
  const handles = createPathHandles({ stage, editor, camera: host.camera, path });
  // Made after the camera keys' handles: what stands in the map is in front of them for the pointer (it listens in the capture phase).
  const gizmo = createStageGizmo({ stage, editor, camera: host.camera, cast: host.cast, playing: host.playing, visible: () => !clean.on });
  createStageMenu({ stage, editor, handles: { menu: event => gizmo.menu(event) || handles.menu(event) }, mode: host.mode, point: gizmo.pointAt, aim: host.aim, flying: () => !keyboard.idle });
  createSliderMenu({ panel: document.querySelector('.inspector'), editor });
  createHistoryList({ $, editor });

  let waiting = 0;
  return {
    /** The camera's and the player's path to draw into the picture, or null. */
    drawn,
    get clean() { return clean.on; },
    leaveClean: clean.leave,
    /** Before the editor's own frame is drawn: the monitor's small picture, when one is due. */
    beforeFrame(now, t) {
      const wait = monitor.beforeFrame(now, t, host.mode() === 'free');
      // A picture held back by the limit is drawn once it is due, even if nothing else moves.
      if (wait && !waiting) waiting = setTimeout(() => { waiting = 0; host.redraw(); }, wait);
    },
    /** After the editor's frame is drawn: the camera keys' numbers, and the tags and handles of what stands in the map (stage-gizmo.mjs). */
    afterFrame() { handles.refresh(); gizmo.refresh(); },
    /** The export's shape may have changed. */
    refresh() { guides.refresh(); monitor.refresh(); },
    /** For checks: what the monitor drew and where the camera keys are on the picture. */
    get checks() { return { monitor: monitor.stats, keys: handles.places, stage: gizmo.checks }; },
  };
}
