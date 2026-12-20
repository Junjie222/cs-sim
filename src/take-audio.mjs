// Game sound for take playback and video export. A take records weapon state per tick (slot, shots,
// reloads, equips and scope level); the sounds the live game played are rebuilt from those changes.

const MAX_LEAD_SECONDS = 3;

/**
 * Sound cues in take seconds: { t, action, slot, index }. Actions are fire, secondary, equip, reload,
 * zoomIn and zoomOut, mirroring what the live game plays. `index` counts cues per bank so variations
 * alternate the same way on every render.
 */
export function takeSoundCues(take) {
  const frames = take?.frames;
  if (!Array.isArray(frames) || !frames.length) return [];
  const tickRate = take.tickRate;
  const cues = [];
  const counts = new Map();
  const push = (tick, action, slot) => {
    const bank = `${slot}:${action}`;
    const index = counts.get(bank) ?? 0;
    counts.set(bank, index + 1);
    cues.push({ t: tick / tickRate, action, slot, index });
  };
  let weapon = frames[0].weapon;
  let reloading = Boolean(frames[0].reloading);
  let scope = scopeOf(frames[0]);
  for (let tick = 1; tick < frames.length; tick++) {
    const frame = frames[tick];
    if (!Number.isInteger(frame.weapon)) continue;
    const level = scopeOf(frame);
    if (frame.weapon !== weapon || frame.equip) {
      if (scope && frame.weapon !== weapon) push(tick, 'zoomOut', weapon);
      weapon = frame.weapon;
      push(tick, 'equip', weapon);
      reloading = false;
    } else if (level !== scope) {
      push(tick, level > scope ? 'zoomIn' : 'zoomOut', weapon);
    }
    scope = level;
    if (frame.shot) push(tick, frame.secondaryShot ? 'secondary' : 'fire', weapon);
    if (frame.reloading && !reloading) push(tick, 'reload', weapon);
    reloading = Boolean(frame.reloading);
  }
  return cues;
}

function scopeOf(frame) {
  return frame.scoped ? frame.scopeLevel ?? 1 : 0;
}

/** Cues whose sound starts in (from, to], for live playback. Cues are sorted by time. */
export function cuesBetween(cues, from, to) {
  if (!(to > from)) return [];
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (cues[mid].t <= from) low = mid + 1;
    else high = mid;
  }
  const result = [];
  for (let i = low; i < cues.length && cues[i].t <= to; i++) result.push(cues[i]);
  return result;
}

/**
 * Maps output (video) seconds to take seconds for an export of [start, end] played at `speed`, and back; 0.25 makes the clip
 * four times as long.
 */
export function clipTimeMap(start, end, speed = 1) {
  return {
    speed,
    duration: Math.max(0, end - start) / speed,
    replayTimeAt: seconds => Math.min(end, start + Math.max(0, seconds) * speed),
    outputTimeAt: t => (t - start) / speed,
  };
}

/**
 * Where each cue lands in an export of [start, end] played at `speed`: { cue, at, offset } in output
 * seconds. A sound that began shortly before the in mark plays from its middle (offset into the clip).
 * Sounds follow the speed: at 0.5 they play half as fast and an octave lower (the caller scales each clip's rate by the time map's `speed`).
 */
export function exportCueTimes(cues, start, end, speed = 1) {
  // `speed` is a constant speed or a time map (clipTimeMap).
  const outputTimeAt = typeof speed === 'number' ? t => (t - start) / speed : speed.outputTimeAt;
  const placed = [];
  for (const cue of cues) {
    if (cue.t > end || cue.t < start - MAX_LEAD_SECONDS) continue;
    placed.push(cue.t >= start ? { cue, at: outputTimeAt(cue.t), offset: 0 } : { cue, at: 0, offset: start - cue.t });
  }
  return placed;
}

/**
 * Mixes the placed cues into a stereo AudioBuffer of `duration` seconds. `clipFor(cue)` returns
 * { buffer, gain, rate } or null for a cue without a loaded sound. Returns null when nothing is audible.
 */
export async function mixTakeAudio(placed, duration, clipFor, { sampleRate = 48000 } = {}) {
  const length = Math.max(1, Math.round(duration * sampleRate));
  const context = new OfflineAudioContext(2, length, sampleRate);
  // A gentle limiter keeps overlapping shots from clipping.
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 4;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  limiter.connect(context.destination);
  let audible = 0;
  for (const { cue, at, offset } of placed) {
    const clip = clipFor(cue);
    if (!clip?.buffer || offset >= clip.buffer.duration) continue;
    const source = context.createBufferSource();
    source.buffer = clip.buffer;
    if (clip.rate && clip.rate !== 1) source.playbackRate.value = clip.rate;
    const gain = context.createGain();
    gain.gain.value = clip.gain ?? 1;
    source.connect(gain).connect(limiter);
    source.start(at, offset);
    audible++;
  }
  if (!audible) return null;
  return context.startRendering();
}
