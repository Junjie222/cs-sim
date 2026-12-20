// Every take opened in the editor is kept, with its latest edit, under Recent takes, so leaving the editor,
// opening another take or closing the app never loses a recording or a camera path that was not saved.

export const AUTOSAVE_DELAY_MS = 1500;

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const rounded = value => Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : null;

/**
 * Eight hex digits that name a take's recording: the same however often it is edited, saved or reloaded,
 * because only the map, the tick count, the events and a few sampled positions go into it.
 */
export function takeFingerprint(take) {
  const frames = Array.isArray(take?.frames) ? take.frames : [];
  const samples = frames.length ? [0, 1, 2, 3, 4].map(step => {
    const frame = frames[Math.round(step / 4 * (frames.length - 1))];
    return [frame?.x, frame?.y, frame?.z, frame?.yaw].map(rounded);
  }) : [];
  const events = Array.isArray(take?.events) ? take.events.length : 0;
  return fnv1a(JSON.stringify([take?.mapId ?? '', take?.tickRate ?? 0, frames.length, events, samples]));
}

/** The file name (without `.take.json`) a take autosaves under, such as `local-mirage-27s-1a2b3c4d`. */
export function autosaveName(take, seconds) {
  const map = String(take?.mapId ?? 'take').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'take';
  const length = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  return `${map}-${length}s-${takeFingerprint(take)}`;
}

/** The map id and length an autosave name records, or null for any other name. */
export function parseAutosaveName(name) {
  const match = /^([a-z0-9-]+)-(\d+)s-([0-9a-f]{8})$/.exec(String(name ?? ''));
  return match ? { mapId: match[1], seconds: Number(match[2]), fingerprint: match[3] } : null;
}

// How often a save whose text is still being written checks again.
export const AUTOSAVE_READY_POLL_MS = 100;

/**
 * Debounces autosaves: `schedule(name, build, { ready })` writes `build()` under `name` once edits pause for `delay`
 * ms and `ready()` (when given) is true, `flush()` writes a pending save now whether or not it is ready (before the
 * take is closed), and a save for another name flushes the previous one first. `build` returning null skips the
 * write. Write failures go to `onError`.
 */
export function createAutosaver(write, { delay = AUTOSAVE_DELAY_MS, onError = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer = null;
  let pending = null;
  function arm(wait) {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(fire, wait);
  }
  function fire() {
    timer = null;
    let waiting;
    // A ready() that throws is left to build(), which reports the error through onError.
    try { waiting = Boolean(pending?.ready) && !pending.ready(); } catch { waiting = false; }
    // The take's text is still being written between frames: building it now would finish that in one long task.
    if (waiting) arm(AUTOSAVE_READY_POLL_MS);
    else void flush();
  }
  function flush() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const job = pending;
    pending = null;
    if (!job) return Promise.resolve(false);
    let text;
    try { text = job.build(); } catch (error) { onError(error); return Promise.resolve(false); }
    if (typeof text !== 'string' || !text.length) return Promise.resolve(false);
    return Promise.resolve().then(() => write(job.name, text)).then(() => true, error => { onError(error); return false; });
  }
  return {
    schedule(name, build, { ready } = {}) {
      if (pending && pending.name !== name) void flush();
      pending = { name, build, ready };
      arm(delay);
    },
    flush,
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending = null;
    },
    get pending() { return pending !== null; },
  };
}

/**
 * The text of a take with an edit, as `JSON.stringify({ ...take, edit })` writes it (or of the take alone when `edit`
 * is undefined), built from `body`, the JSON of the take without its edit. A loaded take's edit is its last key and a
 * recording has none, so the result is the same text either way.
 */
export function takeTextWithEdit(body, edit) {
  if (edit === undefined) return body;
  return `${body.slice(0, -1)},"edit":${JSON.stringify(edit)}}`;
}

// The take without its edit, with its frames array written as `framesJson`.
function takeBody(take, framesJson) {
  const { edit: _edit, ...plain } = take;
  // Only identifiers and numbers come before the frames, so the first `"frames":0` is the frames key.
  const shell = JSON.stringify({ ...plain, frames: 0 });
  const at = shell.indexOf('"frames":0');
  return `${shell.slice(0, at + 9)}${framesJson}${shell.slice(at + 10)}`;
}

// Chromium stretches a setTimeout(0) that a timer callback sets, after a few in a row, to at least 4 ms, which would
// add 4 ms of waiting to every slice. scheduler.postTask (in Electron's Chromium) queues a task without that delay, at
// normal priority rather than background, so the slices keep running between frames even when frames are heavy.
const nextTask = typeof globalThis.scheduler?.postTask === 'function'
  ? fn => { void globalThis.scheduler.postTask(fn); }
  : fn => setTimeout(fn, 0);

/**
 * Keeps each open take's JSON, without its edit, so an autosave after an edit writes only the edit's own JSON
 * instead of stringifying every frame again (0.1-0.15 s per minute of take on the main thread).
 * `prepare(take)` writes the frames in slices of about `budgetMs` between other work (a slice can run longer when
 * garbage collection lands in it) and returns true once they are all written; `text(take, edit)` returns the full
 * text at once, finishing any slices still to do. `framesJson(take)` may already know the frames' text (a recorder
 * that kept it); it is asked once per take.
 */
export function createTakeTextCache({ framesJson = () => undefined, budgetMs = 4, sliceFrames = 32,
  queueTask = nextTask, now = () => performance.now() } = {}) {
  const states = new WeakMap();

  function stateFor(take) {
    let state = states.get(take);
    if (!state) {
      const known = framesJson(take);
      state = known === undefined ? { parts: [], next: 0, queued: false, body: null } : { body: takeBody(take, known) };
      states.set(take, state);
    }
    return state;
  }

  // Writes frames until the budget runs out (or all of them, without a budget). True once every frame is written.
  function writeFrames(take, state, budget) {
    const { frames } = take;
    const start = now();
    while (state.next < frames.length) {
      const end = Math.min(frames.length, state.next + sliceFrames);
      state.parts.push(JSON.stringify(frames.slice(state.next, end)).slice(1, -1));
      state.next = end;
      if (now() - start >= budget) break;
    }
    if (state.next < frames.length) return false;
    state.body = takeBody(take, `[${state.parts.join(',')}]`);
    state.parts = null;
    return true;
  }

  function slice(take, state) {
    state.queued = false;
    if (state.body !== null || writeFrames(take, state, budgetMs)) return;
    state.queued = true;
    queueTask(() => slice(take, state));
  }

  return {
    prepare(take) {
      if (!take?.frames) return true;
      const state = stateFor(take);
      if (state.body === null && !state.queued) slice(take, state);
      return state.body !== null;
    },
    text(take, edit) {
      const state = stateFor(take);
      if (state.body === null) writeFrames(take, state, Infinity);
      return takeTextWithEdit(state.body, edit);
    },
  };
}
