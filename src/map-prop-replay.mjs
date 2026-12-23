import { Quaternion } from 'three';
import { MAX_MAP_PROPS } from './map-breakables.mjs';

const digest = /^[a-f0-9]{64}$/;
const propId = /^[a-zA-Z0-9_-]{1,80}$/;
const vector = (v, length, bound) => Array.isArray(v) && v.length === length &&
  v.every(n => Number.isFinite(n) && Math.abs(n) <= bound);
const equal = (a, b) => a.every((n, i) => n === b[i]);

export function checkedMapProps(tracks, frameCount) {
  if (tracks === undefined) return undefined;
  if (!Array.isArray(tracks) || tracks.length > MAX_MAP_PROPS) throw new Error('Invalid recorded map prop count.');
  const seen = new Set();
  return tracks.map(track => {
    if (!track || typeof track.id !== 'string' || !propId.test(track.id) || seen.has(track.id) || !digest.test(track.meshSha256) ||
        !Array.isArray(track.keys) || !track.keys.length || track.keys.length > frameCount) {
      throw new Error('Invalid recorded map prop.');
    }
    seen.add(track.id);
    let previous = -1;
    const keys = track.keys.map(({ tick, p, q, s, visible }) => {
      if (!Number.isInteger(tick) || tick >= frameCount || tick <= previous || (previous === -1 && tick !== 0) ||
          !vector(p, 3, 10000) || !vector(q, 4, 1.001) || Math.abs(Math.hypot(...q) - 1) > .001 ||
          !vector(s, 3, 100) || s.some(n => Math.abs(n) < .00001) || typeof visible !== 'boolean') {
        throw new Error('Invalid recorded map prop pose.');
      }
      previous = tick;
      return { tick, p, q, s, visible };
    });
    return { id: track.id, meshSha256: track.meshSha256, keys };
  });
}

function poseAt(a, b, tick) {
  if (a === b || tick <= a.tick) return a;
  if (tick >= b.tick) return b;
  const t = (tick - a.tick) / (b.tick - a.tick);
  const lerp = (from, to) => from.map((n, i) => n + t * (to[i] - n));
  const q = [];
  Quaternion.slerpFlat(q, 0, a.q, 0, b.q, 0, t);
  return { p: lerp(a.p, b.p), q, s: lerp(a.s, b.s), visible: a.visible };
}

export function sampledMapProps(tracks, tick) {
  return tracks?.map(({ id, meshSha256, keys }) => {
    let low = 0, high = keys.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (keys[mid].tick <= tick) low = mid;
      else high = mid - 1;
    }
    return { id, meshSha256, ...poseAt(keys[low], keys[low + 1] ?? keys[low], tick) };
  });
}

// Remove intermediate samples only if interpolation reproduces the entire
// interval within 3 mm of translation, 0.1 degree and 0.001 of scale.
function simplify(keys) {
  if (keys.length < 3) return keys;
  const keep = new Set([0, keys.length - 1]);
  const pending = [[0, keys.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop();
    let worst = 1, split = -1;
    for (let i = start + 1; i < end; i++) {
      const actual = keys[i], predicted = poseAt(keys[start], keys[end], actual.tick);
      const gap = (a, b) => Math.hypot(...a.map((n, j) => n - b[j]));
      const dot = Math.min(1, Math.abs(actual.q.reduce((sum, n, j) => sum + n * predicted.q[j], 0)));
      const error = predicted.visible !== actual.visible ? Infinity :
        Math.max(gap(actual.p, predicted.p) / .003, 2 * Math.acos(dot) / (.1 * Math.PI / 180), gap(actual.s, predicted.s) / .001);
      if (error > worst) { worst = error; split = i; }
    }
    if (split >= 0) {
      keep.add(split);
      pending.push([start, split], [split, end]);
    }
  }
  return [...keep].sort((a, b) => a - b).map(i => keys[i]);
}

export function createMapPropRecorder(snapshot) {
  if (!snapshot) return undefined;
  const tracks = new Map();
  // The JSON length of every track and key captured so far: an upper bound on what finish() writes, since simplify
  // only drops keys. A long recording counts it against its take size limit.
  let textLength = 0;
  let firstTick;
  const push = (track, key) => {
    track.keys.push(key);
    textLength += JSON.stringify(key).length + 1;
  };
  return {
    get textLength() {
      return textLength;
    },
    capture(tick) {
      firstTick ??= tick;
      for (const { id, meshSha256, p, q, s, visible } of snapshot()) {
        let track = tracks.get(id);
        if (!track) {
          track = { id, meshSha256, keys: [] };
          textLength += JSON.stringify({ ...track, keys: 0 }).length + 1;
          // A map tells of its breakables only once they broke (map-props.mjs snapshot): until now this one was whole.
          if (tick > firstTick) push(track, { tick: firstTick, p: [...p], q: [...q], s: [...s], visible: true });
        }
        const previous = track.keys.at(-1);
        if (previous && previous.visible === visible && equal(previous.p, p) && equal(previous.q, q) && equal(previous.s, s)) continue;
        if (previous && previous.tick < tick - 1) push(track, { ...previous, tick: tick - 1 });
        push(track, { tick, p: [...p], q: [...q], s: [...s], visible });
        tracks.set(id, track);
      }
    },
    finish() {
      return [...tracks.values()].map(track => ({ ...track, keys: simplify(track.keys) }));
    },
  };
}
