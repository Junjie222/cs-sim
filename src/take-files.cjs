const { open } = require('node:fs/promises');

// Facts about a take file for the take manager, read without parsing the whole take: its map and tick rate from
// the first bytes, and its length from the number of frames.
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

async function takeDetails(filename) {
  const handle = await open(filename, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > MAX_TAKE_BYTES) return { valid: false };
    const buffer = Buffer.alloc(info.size);
    await handle.read(buffer, 0, info.size, 0);
    return describeTakeText(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } finally { await handle.close(); }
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

module.exports = { describeTakeText, launchTake, takeDetails, validTakeName };
