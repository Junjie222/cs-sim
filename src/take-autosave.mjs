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

/**
 * Debounces autosaves: `schedule(name, build)` writes `build()` under `name` once edits pause for `delay` ms,
 * `flush()` writes a pending save now (before the take is closed), and a save for another name flushes the
 * previous one first. `build` returning null skips the write. Write failures go to `onError`.
 */
export function createAutosaver(write, { delay = AUTOSAVE_DELAY_MS, onError = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer = null;
  let pending = null;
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
    schedule(name, build) {
      if (pending && pending.name !== name) void flush();
      pending = { name, build };
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => { void flush(); }, delay);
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
