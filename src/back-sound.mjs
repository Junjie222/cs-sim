// The take's sounds while the film runs it backwards: every sound is reversed too, so a shot swells up and ends in its crack at the
// moment it was fired. Forwards a sound is placed by where it begins; here by where it ends, and how long before that it is heard depends
// on its sample, so the engines that hold the samples (take-audio.mjs, world-sound.mjs) work out the rest with reversePlay().

/** Sounds that began this long before a stretch of take still ring in it. */
const TAIL_SECONDS = 3;
/** Live, a sound is given to the engine this long before its end: longer than nearly every sample. */
const AHEAD_SECONDS = 4;

/** The film second in `stretch` ({ f0, f1 }) where the take, running backwards, passes take second `t`. */
function passes(clock, { f0, f1 }, t) {
  let low = f0, high = f1;
  for (let i = 0; i < 32; i++) { const middle = (low + high) / 2; if (clock.takeAt(middle) > t) low = middle; else high = middle; }
  return (low + high) / 2;
}

/**
 * The cues of the stretches the film [start, end] runs backwards, in the output seconds of `timeMap` (take-audio.mjs clipTimeMap):
 * { cue, back: { from, to }, at, film, speed }. `at` is where the sound's beginning is reached, after `to` when the take turns round
 * before that; it is only heard within `back`. Sounds that last play as they do forwards ({ until }).
 */
export function backCueTimes(cues, clock, start, end, timeMap) {
  const placed = [], clip = timeMap.speed ?? 1;
  for (const stretch of clock.backward ?? []) {
    const f0 = Math.max(start, stretch.f0), f1 = Math.min(end, stretch.f1);
    if (f1 - f0 < 1e-3) continue;
    const newest = clock.takeAt(f0), oldest = clock.takeAt(f1 - 1e-9);
    const back = { from: timeMap.outputTimeAt(f0), to: timeMap.outputTimeAt(f1) };
    const pace = (newest - oldest) / (f1 - f0);
    for (const cue of cues) {
      if (cue.t >= newest || Math.max(cue.until ?? 0, cue.t + TAIL_SECONDS) <= oldest) continue;
      if (cue.until > cue.t) {
        const from = cue.until >= newest ? f0 : passes(clock, stretch, cue.until), to = cue.t <= oldest ? f1 : passes(clock, stretch, cue.t);
        if (to - from > 1e-3) placed.push({ cue, at: timeMap.outputTimeAt(from), offset: 0, film: from, speed: clip * Math.max(0.01, pace), until: timeMap.outputTimeAt(to) });
        continue;
      }
      const inside = cue.t > oldest;
      const film = inside ? passes(clock, stretch, cue.t) : f1;
      // A rewind eases in and out: its sounds keep one pitch instead of each its own.
      const rate = Math.max(0.01, inside && !stretch.eased ? Math.abs(clock.rateAt(film)) || pace : pace);
      placed.push({ cue, back, at: timeMap.outputTimeAt(film) + (inside ? 0 : (oldest - cue.t) / (rate * clip)), offset: 0, film: Math.min(film, f1), speed: clip * rate });
    }
  }
  return placed.sort((a, b) => a.at - b.at);
}

/**
 * When a reversed sample plays: { begin, skip, stop }, `skip` seconds into the reversed sample, or null when nothing of it is heard.
 * `seconds` is the sample's length, `rate` how fast it plays and `delay` how long after its cue it would begin.
 */
export function reversePlay({ at, back }, { seconds, rate, delay = 0 }) {
  const first = at - delay - seconds / rate;
  const begin = Math.max(first, back.from), stop = Math.min(at - delay, back.to);
  return stop - begin > 0.005 ? { begin, skip: (begin - first) * rate, stop } : null;
}

const turned = new WeakMap();
/** The same sample from its end to its start, made once. */
export function reversedBuffer(buffer, create = options => new AudioBuffer(options)) {
  let made = turned.get(buffer);
  if (!made) {
    made = create({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) made.getChannelData(channel).set(buffer.getChannelData(channel).slice().reverse());
    turned.set(buffer, made);
  }
  return made;
}

/** Live playback: `play(row, now)` gives one sound to the engine, `now` in the row's own seconds, and `stop()` ends what is playing. */
export function createBackPlayer({ play, stop }) {
  let on = null, rows = [], next = 0;
  function leave() {
    if (!on) return;
    on = null;
    rows = [];
    stop();
  }
  return {
    /** The film went from `from` to `to` at `rate` times its speed. */
    step(clock, cues, from, to, rate) {
      const stretch = clock.backward?.find(row => to > row.f0 && to <= row.f1);
      if (!stretch) return leave();
      if (on?.clock !== clock || on.f0 !== stretch.f0 || on.rate !== rate || Math.abs(from - on.at) > 1e-6) {
        leave();
        on = { clock, f0: stretch.f0, rate, at: from };
        const start = stretch.f0;
        rows = backCueTimes(cues, clock, start, stretch.f1, { speed: rate, outputTimeAt: f => (f - start) / rate }).filter(row => row.back);
        next = 0;
      }
      on.at = to;
      const now = (to - on.f0) / rate;
      for (; next < rows.length && rows[next].at <= now + AHEAD_SECONDS; next++) if (rows[next].at > now) play(rows[next], now);
    },
    stop: leave,
  };
}
