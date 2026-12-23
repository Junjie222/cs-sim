import { createGpuTimer } from './gpu-timer.mjs';

// Dynamic resolution: when the GPU cannot hold the target frame time, frames are drawn at a smaller share of the screen's
// resolution until it can, and go back up when there is room. The share is drawn into part of a target that keeps its size
// (scene-target.mjs), so a change costs nothing by itself, and is rebuilt at full size (upscale.mjs 'rebuild').
//
// Full resolution is worth more than a few frames, so three things must be true before it is given up: the GPU itself is what
// holds the frames back (not the CPU, whose share fewer pixels would not shorten), it has been for a whole window of frames (not a
// smoke going up, a texture arriving or another game's turn on the GPU), and a short trial at fewer pixels really was faster.

export const RESOLUTION_MODES = Object.freeze(['off', 'auto']);
export const MINIMUM_SCALES = Object.freeze([0.5, 0.6, 0.7, 0.8]);
export const DEFAULT_MINIMUM_SCALE = 0.7;
export const validResolutionMode = value => RESOLUTION_MODES.includes(value) ? value : 'off';
export const validMinimumScale = value => MINIMUM_SCALES.includes(Number(value)) ? Number(value) : DEFAULT_MINIMUM_SCALE;

// The scale moves in twentieths, so it settles on a value instead of creeping, which would shimmer.
const STEPS = 20;
// Without a frame rate limit, frames are held to this many a second. A higher limit is a ceiling, not a need: the picture is not
// made softer for frames past this.
export const UNLIMITED_TARGET_FPS = 120;
// The GPU's share of a frame's time: the rest is slack for the display's and other programs' own GPU work.
const GPU_SHARE = 0.9;
// Over this much of the budget is too slow; a new scale is chosen to land at AIM of it. The gap between them is what keeps the
// scale from moving back and forth.
const TOO_SLOW = 0.95;
const AIM = 0.82;
// Decisions are made over this many frames at one resolution, and looked at again every few. A GPU that is far too slow need not
// draw all of them: after this long a few will do.
const WINDOW = 24;
const LOOK_EVERY = 6;
const WINDOW_MS = 400;
const FEW_FRAMES = 6;
// A timer query counts the time another program had the GPU in the middle of the frame. It never has it in every frame, so the
// quicker ones among the window say what the frame costs by itself.
const OWN_TIME = 0.3;
// Frames come this much slower than the target before anything is done, and the GPU works for at least this share of them: under
// it, it waits for the CPU, and the resolution goes back up as far as it stays under it.
const LATE = 1.05;
const GPU_BOUND = 0.7;
const GPU_IDLE = 0.6;
// The part of a frame's GPU time that does not shrink with its pixels (geometry, the resolve, the last pass), until a trial has
// measured it.
const FIXED_COST = 0.3;
// How long the GPU has to have room before the resolution goes up, and how that wait grows when going up was too much.
const RISE_AFTER_MS = 500;
const RISE_AFTER_LIMIT_MS = 16000;
const RISE_TRIAL_MS = 3000;
// Fewer pixels do not always help: the time can go into geometry, or the GPU can be waiting for the CPU inside the frame. So a
// window is drawn at this scale and compared with full size. If it saves under this share of the time the pixels left out should
// have, the resolution goes back to full and stays there for the hold, unless frames get much slower still. The lowest resolution
// is compared with half as much again on each side the same way while it is not enough. Each hold is twice as long as the last.
const TRIAL_STEP = 16;
const COMPARE_STEP = 1.5;
const LEAST_GAIN = 0.3;
const HOLD_MS = 20000;
const HOLD_LIMIT_MS = 320000;
const NEW_LOAD = 1.5;
// Play that starts again after this long starts at full resolution.
const FORGET_MS = 2000;

/** The GPU time a frame may take at this frame rate limit (0 is none), in ms. */
export const gpuBudgetMs = limit => 1000 / (limit > 0 ? Math.min(limit, UNLIMITED_TARGET_FPS) : UNLIMITED_TARGET_FPS) * GPU_SHARE;

/** GPU time expected at `to` from the time measured at `from`; `fixed` is the share of a full frame's that never shrinks. */
export function predictGpuMs(ms, from, to, fixed = FIXED_COST) {
  return ms * (fixed + (1 - fixed) * to * to) / (fixed + (1 - fixed) * from * from);
}

/**
 * Chooses the scale. `sample(ms, drawnScale, { now, budgetMs, minScale, frameMs })` takes one frame's GPU time and the scale it
 * was drawn at, and returns the scale for the next frame. `frameMs` is the time from one drawn frame to the next, which says
 * whether the GPU is what they wait for; without it that is taken for granted.
 */
export function createDynamicResolution() {
  let step = STEPS;
  // The last frames since the resolution changed, and how many there were.
  const times = new Float64Array(WINDOW), waits = new Float64Array(WINDOW), sorted = new Float64Array(WINDOW);
  let frames = 0;
  let firstAt = 0;
  // Since when there has been room for more.
  let roomSince = 0;
  let roseAt = -Infinity;
  let riseAfter = RISE_AFTER_MS;
  let fixed = FIXED_COST;
  // The step the running comparison started from (0 while there is none) and its time.
  let comparedStep = 0;
  let comparedMs = 0;
  let compareAt = -Infinity;
  let holdFor = HOLD_MS;
  // Lowering is of no use before `holdUntil`, for frames that take about `heldMs`.
  let holdUntil = -Infinity;
  let heldMs = 0;

  function change(next, now) {
    step = next;
    frames = 0;
    roomSince = now;
  }

  function middle(list, part) {
    const count = Math.min(frames, WINDOW), seen = count < WINDOW ? sorted.subarray(0, count) : sorted;
    for (let i = 0; i < count; i++) seen[i] = list[i];
    seen.sort();
    return seen[Math.floor(count * part)];
  }

  /** The highest step up to `most` whose frames should take no longer than `ms`. */
  function stepWithin(ms, own, least, most = STEPS) {
    let next = most;
    while (next > least && predictGpuMs(own, step / STEPS, next / STEPS, fixed) > ms) next -= 1;
    return next;
  }

  function compare(other, own, now) {
    comparedStep = step;
    comparedMs = own;
    change(other, now);
  }

  function finishComparison(own, { now, budgetMs }, least) {
    const down = step < comparedStep;
    const low = Math.min(step, comparedStep) / STEPS, high = Math.max(step, comparedStep) / STEPS;
    const lowMs = down ? own : comparedMs, highMs = down ? comparedMs : own;
    comparedStep = 0;
    compareAt = now + holdFor;
    if (highMs - lowMs > (predictGpuMs(lowMs, low, high) - lowMs) * LEAST_GAIN) {
      const perPixel = (highMs - lowMs) / (high * high - low * low), rest = Math.max(0, lowMs - perPixel * low * low);
      fixed = Math.min(0.9, rest / (rest + perPixel));
      change(stepWithin(budgetMs * AIM, own, least), now);
    } else {
      holdUntil = compareAt;
      heldMs = own;
      change(STEPS, now);
    }
    holdFor = Math.min(HOLD_LIMIT_MS, holdFor * 2);
  }

  return {
    get scale() { return step / STEPS; },
    sample(ms, drawnScale, options) {
      const { now, budgetMs, minScale = DEFAULT_MINIMUM_SCALE, frameMs } = options;
      const least = Math.min(STEPS, Math.ceil(minScale * STEPS - 1e-6));
      if (step < least) change(least, now);
      const scale = step / STEPS;
      // Results come a few frames late: those of the previous scale say nothing about this one.
      if (!(ms > 0) || Math.abs(drawnScale - scale) > 1e-6) return scale;
      if (!frames) firstAt = now;
      times[frames % WINDOW] = ms;
      waits[frames % WINDOW] = frameMs > 0 ? frameMs : 0;
      frames += 1;
      if (frames < WINDOW ? frames < FEW_FRAMES || now - firstAt < WINDOW_MS : (frames - WINDOW) % LOOK_EVERY) return scale;
      const own = middle(times, OWN_TIME);
      if (comparedStep) {
        finishComparison(own, options, least);
        return step / STEPS;
      }
      const wait = middle(waits, 0.5);
      const waitsForGpu = !wait || (wait > budgetMs / GPU_SHARE * LATE && own > wait * GPU_BOUND);
      if (own > budgetMs * TOO_SLOW && waitsForGpu) {
        roomSince = now;
        if (step === STEPS) {
          if (least < STEPS && (now >= holdUntil || own > heldMs * NEW_LOAD)) {
            // The last step up did not last: wait longer before the next try, or the picture would keep changing.
            if (now - roseAt < RISE_TRIAL_MS) riseAfter = Math.min(RISE_AFTER_LIMIT_MS, riseAfter * 2);
            compare(Math.max(least, TRIAL_STEP), own, now);
          }
        } else if (step > least) {
          if (now - roseAt < RISE_TRIAL_MS) riseAfter = Math.min(RISE_AFTER_LIMIT_MS, riseAfter * 2);
          change(stepWithin(budgetMs * AIM, own, least, step - 1), now);
        } else if (now >= compareAt) compare(Math.min(STEPS, Math.round(step * COMPARE_STEP)), own, now);
        return step / STEPS;
      }
      if (step === STEPS) return scale;
      const next = stepWithin(Math.max(budgetMs * AIM, wait * GPU_IDLE), own, step);
      if (next === step) roomSince = now;
      else if (now - roomSince >= riseAfter) {
        // Going up and staying there for a while clears the longer wait an earlier one earned.
        if (now - roseAt > RISE_AFTER_LIMIT_MS * 2) riseAfter = RISE_AFTER_MS;
        holdFor = HOLD_MS;
        change(next, now);
        roseAt = now;
      }
      return step / STEPS;
    },
    reset() {
      change(STEPS, 0);
      roseAt = holdUntil = compareAt = -Infinity;
      riseAfter = RISE_AFTER_MS;
      holdFor = HOLD_MS;
      fixed = FIXED_COST;
      comparedStep = 0;
    },
  };
}

/**
 * The controller fed by the GPU's own timing. Each frame: `next(now, options)` gives the scale to draw at (1 unless
 * options.adaptive), then `begin(gl)` before drawing and `end()` after. Where the driver has no timer queries, the
 * completion times of the GPU queue's fences (frame-pacing.mjs) come in through `finished(ms, scale, now)` instead.
 */
export function createLiveResolution({ timer = createGpuTimer(), controller = createDynamicResolution() } = {}) {
  const options = { now: 0, budgetMs: 1, minScale: DEFAULT_MINIMUM_SCALE, frameMs: 0 };
  let drawnAt = -Infinity;
  let wantedAt = -Infinity;
  let adaptive = false;
  let scale = 1;
  let gpuMs = NaN;
  let held = 0;
  const timed = (ms, drawnScale) => {
    gpuMs = ms;
    controller.sample(ms, drawnScale, options);
  };
  return {
    next(now, { adaptive: wanted, limit = 0, minScale = DEFAULT_MINIMUM_SCALE }) {
      options.now = now;
      options.budgetMs = gpuBudgetMs(limit);
      options.minScale = minScale;
      timer.poll(timed);
      if (wanted) {
        if (now - wantedAt > FORGET_MS) controller.reset();
        wantedAt = now;
      }
      adaptive = wanted;
      scale = held || (adaptive ? Math.max(minScale, controller.scale) : 1);
      return scale;
    },
    /** The scale of the frame being drawn. */
    get scale() { return scale; },
    /** The GPU time of the last frame timed, in ms, or NaN while nothing is timed. */
    gpuMs: () => adaptive ? gpuMs : NaN,
    begin(gl) {
      if (!adaptive) return false;
      const waited = options.now - drawnAt;
      drawnAt = options.now;
      // The first frame after a pause waited for the player.
      if (waited < FORGET_MS) options.frameMs = waited;
      return timer.begin(gl, scale);
    },
    end: () => timer.end(),
    /** True when fence times are wanted, because there is nothing better. */
    needsFences: () => adaptive && !timer.supported(),
    finished(ms, drawnScale) { if (adaptive && !timer.supported()) timed(ms, drawnScale); },
    /** Dev: every frame at this scale until it is called with nothing (picture checks). */
    hold: (value = 0) => { held = value; },
    /** Off was chosen: start again from full resolution. */
    reset: () => controller.reset(),
  };
}
