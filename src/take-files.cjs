const { open, readFile, rename, writeFile } = require('node:fs/promises');
const { fingerprintOf, sampledFrames, takeKeyName } = require('./take-key.cjs');

// Facts about a take file for the take manager, read without parsing the whole take at once: its map and tick rate from
// the first bytes, its length from the number of frames, and its kills and its key from the frames, a slice at a time.
const HEAD_BYTES = 4096;
const MAX_TAKE_BYTES = 128 * 1024 ** 2;

/** `{ valid, mapId, tickRate, frames, seconds }` from the text of a take (or its head when only that is known). */
function describeTakeText(text) {
  const head = text.slice(0, HEAD_BYTES);
  if (!/"format"\s*:\s*"valorant-source-replay"/.test(head)) return { valid: false };
  const mapId = /"mapId"\s*:\s*"([^"\\]{1,80})"/.exec(head)?.[1] ?? null;
  const tickRate = Number(/"tickRate"\s*:\s*(\d{1,4})/.exec(head)?.[1]) || null;
  const start = text.indexOf('"frames":[');
  if (start < 0) return { valid: true, mapId, tickRate, frames: null, seconds: null };
  const end = text.indexOf('],"events":', start);
  const body = end < 0 ? text.slice(start) : text.slice(start, end);
  // Every frame is an object that begins with its position; a frame's own objects (a boosting teammate) follow a key.
  let frames = body.startsWith('"frames":[{"x":') ? 1 : 0;
  for (let at = body.indexOf('},{"x":'); at >= 0; at = body.indexOf('},{"x":', at + 7)) frames++;
  return { valid: true, mapId, tickRate, frames, seconds: tickRate && frames ? frames / tickRate : null };
}

// The kills of a take, frame by frame, by the rule of takeKills (kill-feed.mjs), which needs the whole take.
function killCounter() {
  let health = null, kills = 0;
  return {
    add({ bots = [], practiceBots, shot }) {
      // Teammates come first, and a round has five enemies (match.mjs alliedBotCount).
      const allies = practiceBots ? 0 : Math.max(0, bots.length - 5);
      if (health && (shot || !bots.slice(0, allies).some(ally => ally[6]))) {
        for (let bot = allies; bot < bots.length; bot++) if (bots[bot][5] === 0 && health[bot] > 0) kills++;
      }
      health = bots.map(row => row[5]);
    },
    get kills() { return kills; },
  };
}

// So many frames are read between two turns of the main process, which also passes the window's input on.
const SLICE_FRAMES = 256;
/** describeTakeText with `kills` and `key` (the name of its autosave and its picture), or without them when the frames do not read. */
async function describeTake(text) {
  const facts = describeTakeText(text);
  const start = text.indexOf('"frames":['), end = text.indexOf('],"events":', start);
  if (!facts.frames || !facts.tickRate || start < 0 || end < 0) return facts;
  try {
    const wanted = sampledFrames(facts.frames), samples = [], counter = killCounter();
    let from = start + 10, at = from, count = 0, index = 0;
    while (from < end) {
      const cut = text.indexOf('},{"x":', at);
      const last = cut < 0 || cut > end;
      count++;
      at = last ? end : cut + 2;
      if (!last && count < SLICE_FRAMES) continue;
      for (const frame of JSON.parse(`[${text.slice(from, last ? end : cut + 1)}]`)) {
        for (const [slot, sampled] of wanted.entries()) if (sampled === index) samples[slot] = frame;
        counter.add(frame);
        index++;
      }
      count = 0;
      from = at;
      await new Promise(setImmediate);
    }
    const eventsAt = end + 11;
    const events = JSON.parse(text.slice(eventsAt, text.indexOf(']', eventsAt) + 1)).length;
    const key = takeKeyName(facts.mapId, (facts.frames - 1) / facts.tickRate, fingerprintOf({ ...facts, events, samples }));
    return { ...facts, kills: counter.kills, key };
  } catch { return facts; }
}

async function takeDetails(filename) {
  const handle = await open(filename, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > MAX_TAKE_BYTES) return { valid: false };
    const buffer = Buffer.alloc(info.size);
    await handle.read(buffer, 0, info.size, 0);
    return await describeTake(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } finally { await handle.close(); }
}

// Raised whenever the details say something more, so older ones are read again.
const DETAILS_VERSION = 1;
const DETAILS_LIMIT = 2000;
/**
 * The details of take files, each read once and kept in `filename` between starts: reading hundreds of takes takes a while.
 * One file is read at a time.
 */
function createTakeDetails(filename, { read = takeDetails, writeDelay = 1000 } = {}) {
  const known = new Map(), reading = new Map();
  const keyOf = file => `${file.path}|${file.size}|${file.modified}`;
  let loading = null, line = Promise.resolve(), timer = null;
  const load = () => loading ??= readFile(filename, 'utf8').then(text => {
    const { version, rows } = JSON.parse(text);
    if (version === DETAILS_VERSION && Array.isArray(rows)) for (const [key, details] of rows) if (typeof key === 'string' && details && typeof details === 'object') known.set(key, details);
  }).catch(() => {});
  async function save() {
    timer = null;
    try {
      await writeFile(`${filename}.tmp`, JSON.stringify({ version: DETAILS_VERSION, rows: [...known].slice(-DETAILS_LIMIT) }));
      await rename(`${filename}.tmp`, filename);
    } catch { /* They are read from the takes again. */ }
  }
  return {
    /** What is known already, or undefined. Call load() first. */
    peek: file => known.get(keyOf(file)),
    load,
    async of(file) {
      await load();
      const key = keyOf(file);
      if (known.has(key)) return known.get(key);
      if (!reading.has(key)) {
        const job = line.then(() => read(file.path)).then(details => {
          known.set(key, details);
          if (timer === null) { timer = setTimeout(save, writeDelay); timer.unref?.(); }
          return details;
          // A file that is locked or away for a moment is no bad take: nothing is known of it, and the next listing asks again.
        }, () => ({})).finally(() => reading.delete(key));
        line = job;
        reading.set(key, job);
      }
      return reading.get(key);
    },
  };
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
/** A take name Windows can keep as `<name>.take.json`: no path or reserved characters, no trailing dot or space. */
function validTakeName(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return trimmed.length >= 1 && trimmed.length <= 100 && !/[<>:"/\\|?*\x00-\x1f]/.test(trimmed) &&
    !/[. ]$/.test(trimmed) && !RESERVED.test(trimmed) && trimmed !== '.' && trimmed !== '..';
}

// The camera the editor can start in; the film's own cameras need nothing said.
const LAUNCH_CAMERAS = ['pov', 'free'];

/** The take the app was started with (`--open-take=<file> [--at=<seconds>] [--camera=pov|free]`), or null. */
function launchTake(argv) {
  const value = name => argv.find(word => word.startsWith(`--${name}=`))?.slice(name.length + 3);
  const file = value('open-take');
  if (!file || !/\.json$/i.test(file)) return null;
  const seconds = Number(value('at') || NaN), camera = value('camera');
  return { file, seconds: seconds >= 0 && Number.isFinite(seconds) ? seconds : null, camera: LAUNCH_CAMERAS.includes(camera) ? camera : null };
}

module.exports = { createTakeDetails, describeTake, describeTakeText, launchTake, takeDetails, validTakeName };
