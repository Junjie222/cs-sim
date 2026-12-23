// Game sound for take playback and video export. A take records weapon state per tick (slot, shots,
// reloads, equips and scope level); the sounds the live game played are rebuilt from those changes. The player's feet
// come from the take's events (take-events.mjs), or from its movement when it was recorded before there were any.
import { reversedBuffer, reversePlay } from './back-sound.mjs';
import { softLimit } from './clip-music.mjs';
import { LADDER_STEP_SECONDS, stepBank } from './step-sounds.mjs';
import { takeEventRows } from './take-event-sources.mjs';
import { worldTakeCues } from './world-sound-cues.mjs';

const MAX_LEAD_SECONDS = 3;
const STEP_KINDS = new Set(['step', 'land', 'jump', 'ladder']);

/**
 * Sound cues in take seconds, sorted. Weapons: { t, action, slot, index }, with the actions fire, secondary, equip,
 * reload, zoomIn and zoomOut, mirroring what the live game plays. The player's feet: { t, kind, surface, gain, index },
 * with the kinds step, land, jump and ladder. `index` counts cues per bank so variations alternate the same way on every
 * render. `surfaces` is the map's surface index, used for takes that did not record what they stepped on.
 *
 * With `world` (the options of createWorldCueReader) the list also has everything else in the take that makes a sound
 * (world-sound-cues.mjs), and the player's own cues say where he was (`pos`), for a camera that is somewhere else. The
 * array then carries the cues that last as `loops`.
 */
export function takeSoundCues(take, { surfaces = null, world = null } = {}) {
  const frames = take?.frames;
  if (!Array.isArray(frames) || !frames.length) return [];
  const tickRate = take.tickRate;
  const cues = [];
  const counts = new Map();
  const push = (tick, action, slot) => {
    const bank = `${slot}:${action}`;
    const index = counts.get(bank) ?? 0;
    counts.set(bank, index + 1);
    cues.push({ t: tick / tickRate, action, slot, index, ...(world && { pos: gunPlace(frames[tick]) }) });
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
  const rows = pacedRungs(takeEventRows(take, surfaces), tickRate);
  const steps = stepCues(rows, tickRate, Boolean(world));
  if (!world) return steps.length ? [...cues, ...steps].sort((a, b) => a.t - b.t) : cues;
  const others = worldTakeCues(take, rows, world);
  const all = cues.concat(steps, others).sort((a, b) => a.t - b.t);
  all.loops = others.filter(cue => cue.what === 'loop');
  return all;
}

const gunPlace = frame => [frame.x, frame.eyeY ?? frame.y + (frame.crouched ? 1.18 : 1.62), frame.z];

// Takes from before 2026-12-22 recorded about nine rungs a second for whoever was on a ladder. They keep those events, but
// everybody on a ladder sounds at the game's pace.
function pacedRungs(rows, tickRate) {
  const last = new Map();
  return rows.filter(({ tick, type, data }) => {
    if (type !== 'ladder') return true;
    if (tick - (last.get(data?.actor) ?? -Infinity) < LADDER_STEP_SECONDS * tickRate - 1) return false;
    last.set(data?.actor, tick);
    return true;
  });
}

/** The recorded player's own steps, landings, jumps and rungs. The bots' are world cues. */
function stepCues(rows, tickRate, placed) {
  const cues = [];
  const counts = new Map();
  for (const { tick, type, pos, data } of rows) {
    if (!STEP_KINDS.has(type) || data?.actor !== undefined) continue;
    const surface = data?.surface ?? 'concrete';
    const bank = stepBank(type, surface);
    const index = counts.get(bank) ?? 0;
    counts.set(bank, index + 1);
    cues.push({ t: tick / tickRate, kind: type, surface, gain: data?.gain ?? 0.8, index, ...(placed && { pos }) });
  }
  return cues;
}

/**
 * Plays, loads and mixes cues with the engine each belongs to: weapons with `sfx` (sfx.mjs), feet with `steps`
 * (createStepPlayer), and with `world` (world-sound.mjs) the sounds of the world and, once the camera has left the
 * player's head, his own. `weapon(slot)` answers what a slot holds, `stepsOn()` whether feet are heard at all and
 * `stepVolume()` how loud they play. An export has them at full volume, like the weapons.
 */
export function createCueSounds({ sfx, steps, weapon, stepsOn, stepVolume, world = null }) {
  const isStep = cue => cue.kind !== undefined;
  return {
    async load(cues) {
      const own = cues.filter(cue => !cue.world);
      await Promise.all([sfx.loadCueClips(own.filter(cue => !isStep(cue)), weapon), stepsOn() ? steps.load(own.filter(isStep)) : undefined]);
    },
    play(cue, speed = 1) {
      if (world?.owns(cue)) { world.play(cue, speed); return; }
      if (cue.world) return;
      const rate = world ? world.rateFor(speed) : speed;
      if (!rate) return;
      if (isStep(cue)) { if (stepsOn()) steps.play(cue, stepVolume(), rate); }
      else sfx.playCue(cue, weapon(cue.slot), rate);
    },
    /** Plays a cue the take runs backwards through: `row` is one of backCueTimes', `now` where playback is in its seconds. */
    playBack(row, now) {
      if (!world) return;
      if (row.cue.world || world.owns(row.cue)) return world.playBack(row, now);
      const clip = this.clipFor(row.cue);
      if (clip) world.playBack(row, now, { clip, group: isStep(row.cue) ? 'steps' : 'weapons' });
    },
    /** The clip a cue plays in an export, or null. */
    clipFor: cue => cue.world ? null : !isStep(cue) ? sfx.clipForCue(cue, weapon(cue.slot)) : stepsOn() ? steps.clipFor(cue) : null,
  };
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
    // A sound that lasts (a fire) counts for as long as it goes on.
    if (cue.t > end || Math.max(cue.until ?? 0, cue.t + MAX_LEAD_SECONDS) < start) continue;
    placed.push(cue.t >= start ? { cue, at: outputTimeAt(cue.t), offset: 0 } : { cue, at: 0, offset: start - cue.t });
  }
  return placed;
}

/**
 * exportCueTimes for a film whose time was changed (backCueTimes in back-sound.mjs has what it plays backwards): `clock` (film-time.mjs) says where each moment of the take is in the film, and
 * `start`, `end` and `timeMap` are in film seconds. A sound is heard every time the film plays its moment forwards, at the speed the
 * take runs then ({ speed }: 0.1 in a dip); frozen and running backwards there is none. A sound that lasts is cut into the stretches
 * the film plays of it ({ until } in output seconds). `film` is the film second a row is heard from.
 */
export function filmCueTimes(cues, clock, start, end, timeMap) {
  const placed = [];
  const clip = timeMap.speed ?? 1;
  const plays = clock.time?.reverse ? [] : clock.spans.filter(span => span.kind === 'play' && span.f1 > start && span.f0 < end);
  for (const cue of cues) {
    if (cue.until > cue.t) {
      for (const span of plays) {
        const from = Math.max(cue.t, span.from), to = Math.min(cue.until, span.to);
        if (to <= from) continue;
        const f0 = Math.max(start, from === span.from ? span.f0 : clock.filmAt(from)), f1 = Math.min(end, to === span.to ? span.f1 : clock.filmAt(to));
        if (f1 - f0 < 1e-3) continue;
        const a = clock.takeAt(f0), b = clock.takeAt(f1 - 1e-9);
        placed.push({ cue, at: timeMap.outputTimeAt(f0), offset: Math.max(0, a - cue.t), film: f0, speed: clip * Math.max(0.01, (b - a) / (f1 - f0)), until: timeMap.outputTimeAt(f1) });
      }
      continue;
    }
    for (const { f, rate } of clock.occurrences(cue.t)) {
      if (f > end) continue;
      const offset = Math.max(0, start - f) * rate;
      if (offset > MAX_LEAD_SECONDS) continue;
      placed.push({ cue, at: timeMap.outputTimeAt(Math.max(f, start)), offset, film: Math.max(f, start), speed: clip * rate });
    }
  }
  return placed.sort((a, b) => a.at - b.at);
}

/**
 * Mixes the placed cues into a stereo AudioBuffer of `duration` seconds. `clipFor(cue)` returns
 * { buffer, gain, rate } or null for a cue without a loaded sound. `world` is what createWorldSound's prepareMix returned:
 * it puts its own sounds in, around the camera. `speed` is the clip's: a cue's offset is in seconds of the take. A row with its own
 * `speed` (filmCueTimes) goes by that, and `clipFor` gets the row too. Returns null when nothing is audible.
 */
export async function mixTakeAudio(placed, duration, clipFor, { sampleRate = 48000, world = null, speed = 1 } = {}) {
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
  let audible = world?.schedule(context, limiter, duration) ?? 0;
  for (const row of placed) {
    const { cue, at, offset } = row;
    if (world?.takes(cue)) continue;
    const clip = clipFor(cue, row);
    const from = offset / (row.speed ?? speed) * (clip?.rate ?? 1);
    if (!clip?.buffer || from >= clip.buffer.duration) continue;
    const turned = row.back && reversePlay(row, { seconds: clip.buffer.duration, rate: clip.rate ?? 1 });
    if (row.back && !turned) continue;
    const source = context.createBufferSource();
    source.buffer = turned ? reversedBuffer(clip.buffer) : clip.buffer;
    if (clip.rate && clip.rate !== 1) source.playbackRate.value = clip.rate;
    const gain = context.createGain();
    gain.gain.value = clip.gain ?? 1;
    source.connect(gain).connect(limiter);
    if (turned) { source.start(turned.begin, turned.skip); source.stop(turned.stop); } else source.start(at, from);
    audible++;
  }
  if (!audible) return null;
  const mix = await context.startRendering();
  // The limiter lets the start of a loud shot through; in a firefight those would clip in the file.
  for (let channel = 0; channel < mix.numberOfChannels; channel++) {
    const data = mix.getChannelData(channel);
    for (let i = 0; i < data.length; i++) if (data[i] > 0.9 || data[i] < -0.9) data[i] = softLimit(data[i]);
  }
  return mix;
}
