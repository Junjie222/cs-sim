// The name of a recording, the same in the page and in the main process: autosaves and take pictures are filed under it.

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const rounded = value => Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : null;

/** The five frames of `count` whose positions go into the fingerprint. */
const sampledFrames = count => count ? [0, 1, 2, 3, 4].map(step => Math.round(step / 4 * (count - 1))) : [];

/** Eight hex digits from what is known of a take: `samples` are its sampledFrames. */
function fingerprintOf({ mapId, tickRate, frames, events, samples }) {
  return fnv1a(JSON.stringify([mapId ?? '', tickRate ?? 0, frames, events,
    samples.map(frame => [frame?.x, frame?.y, frame?.z, frame?.yaw].map(rounded))]));
}

/** The file name (without `.take.json`) of a map, a length in seconds and a fingerprint, such as `local-mirage-27s-1a2b3c4d`. */
function takeKeyName(mapId, seconds, fingerprint) {
  const map = String(mapId ?? 'take').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'take';
  return `${map}-${Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0}s-${fingerprint}`;
}

module.exports = { fingerprintOf, sampledFrames, takeKeyName };
