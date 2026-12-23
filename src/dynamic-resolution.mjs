import { createGpuTimer } from './gpu-timer.mjs';

// Dynamic resolution: when the GPU cannot hold the target frame time, frames are drawn at a smaller share of the screen's
// resolution until it can, and go back up when there is room. The share is drawn into part of a target that keeps its size
// (scene-target.mjs), so a change costs nothing by itself.

export const RESOLUTION_MODES = Object.freeze(['off', 'auto']);
export const MINIMUM_SCALES = Object.freeze([0.5, 0.6, 0.7, 0.8]);
export const DEFAULT_MINIMUM_SCALE = 0.7;
export const validResolutionMode = value => RESOLUTION_MODES.includes(value) ? value : 'off';
export const validMinimumScale = value => MINIMUM_SCALES.includes(Number(value)) ? Number(value) : DEFAULT_MINIMUM_SCALE;

// The scale moves in twentieths, so it settles on a value instead of creeping, which would shimmer.
const STEPS = 20;
// Without a frame rate limit, frames are held to this many a second.
export const UNLIMITED_TARGET_FPS = 120;
// The GPU's share of a frame's time: the rest is slack for the display's and other programs' own GPU work.
const GPU_SHARE = 0.9;
// Over this much of the budget is too slow; a new scale is chosen to land at AIM of it. The gap between them is what keeps the
// scale from moving back and forth.
const TOO_SLOW = 0.95;
const AIM = 0.82;
// This many slow frames in a row lower the resolution. A single long frame is another program's, and lowering would not help.
const SLOW_FRAMES = 3;
const SMOOTHING = 0.25;
// The part of a frame's GPU time that does not shrink with its pixels: geometry, the resolve, the last pass.
const FIXED_COST = 0.3;
// How long the GPU has to have room before the resolution goes up a step, and how that wait grows when a step up was too much.
const RISE_AFTER_MS = 500;
const RISE_AFTER_LIMIT_MS = 16000;
const RISE_TRIAL_MS = 3000;
// Fewer pixels do not always help: the time can go into geometry, or the GPU can be waiting for the CPU inside the frame. When a
// lowered resolution is still too slow after this many frames, as many are drawn with half as much again on each side and the two
// compared. If they take under this share of the time more pixels should have added, the resolution goes back to full and stays
// there for the hold, unless frames get much slower still. The next comparison waits as long, then twice as long, and so on.
const COMPARE_FRAMES = 16;
const COMPARE_STEP = 1.5;
const LEAST_GAIN = 0.2;
const HOLD_MS = 10000;
const HOLD_LIMIT_MS = 80000;
const NEW_LOAD = 1.5;

/** The GPU time a frame may take at this frame rate limit (0 is none), in ms. */
export const gpuBudgetMs = limit => 1000 / (limit > 0 ? limit : UNLIMITED_TARGET_FPS) * GPU_SHARE;

/** GPU time expected at `to` from the time measured at `from`. */
export function predictGpuMs(ms, from, to) {
  return ms * (FIXED_COST + (1 - FIXED_COST) * (to / from) ** 2);
}

/**
 * Chooses the scale. `sample(ms, drawnScale, { now, budgetMs, minScale })` takes one frame's GPU time and the scale it was
 * drawn at, and returns the scale for the next frame.
 */
export function createDynamicResolution() {
  let step = STEPS;
  // Of the frames since the last change: the running average that follows the load, the plain one, and how many.
  let smoothed = NaN;
  let mean = 0;
  let frames = 0;
  let slow = 0;
  // Since when a step up would have fit.
  let roomSince = 0;
  let roseAt = -Infinity;
  let riseAfter = RISE_AFTER_MS;
  // The step a comparison returns to (0 while there is none) and its average time.
  let comparedStep = 0;
  let comparedMs = 0;
  let compareAt = -Infinity;
  let holdFor = HOLD_MS;
  // Lowering is of no use before `holdUntil`, for frames that take about `heldMs`.
  let holdUntil = -Infinity;
  let heldMs = 0;

  function change(next, now) {
    step = next;
    smoothed = NaN;
    mean = frames = slow = 0;
    roomSince = now;
  }

  function finishComparison(now) {
    const low = comparedStep;
    const helps = mean - comparedMs > (predictGpuMs(comparedMs, low, step) - comparedMs) * LEAST_GAIN;
    comparedStep = 0;
    compareAt = now + holdFor;
    if (!helps) {
      holdUntil = compareAt;
      heldMs = mean;
    }
    holdFor = Math.min(HOLD_LIMIT_MS, holdFor * 2);
    change(helps ? low : STEPS, now);
  }

  return {
    get scale() { return step / STEPS; },
    sample(ms, drawnScale, { now, budgetMs, minScale = DEFAULT_MINIMUM_SCALE }) {
      const least = Math.min(STEPS, Math.ceil(minScale * STEPS - 1e-6));
      if (step < least) change(least, now);
      const scale = step / STEPS;
      // Results come a few frames late: those of the previous scale say nothing about this one.
      if (!(ms > 0) || Math.abs(drawnScale - scale) > 1e-6) return scale;
      // One frame another program held up for long hardly moves the averages; a load that stays does.
      const capped = Math.min(ms, Math.max(budgetMs * 4, smoothed * 2 || 0));
      smoothed = Number.isNaN(smoothed) ? capped : smoothed + (capped - smoothed) * SMOOTHING;
      frames += 1;
      mean += (capped - mean) / Math.min(frames, COMPARE_FRAMES);
      if (comparedStep) {
        if (frames >= COMPARE_FRAMES) finishComparison(now);
        return step / STEPS;
      }
      slow = ms > budgetMs * TOO_SLOW ? slow + 1 : 0;
      const tooSlow = smoothed > budgetMs * TOO_SLOW;
      const room = !tooSlow && slow < SLOW_FRAMES && step < STEPS && predictGpuMs(smoothed, scale, (step + 1) / STEPS) < budgetMs * AIM;
      if (!room) roomSince = now;
      const held = now < holdUntil && (frames < COMPARE_FRAMES || mean < heldMs * NEW_LOAD);
      if (slow >= SLOW_FRAMES && tooSlow && step > least && !held) {
        let next = step - 1;
        while (next > least && predictGpuMs(smoothed, scale, next / STEPS) > budgetMs * AIM) next -= 1;
        // The last step up did not last: wait longer before the next try, or the picture would keep going soft and sharp.
        riseAfter = now - roseAt < RISE_TRIAL_MS ? Math.min(RISE_AFTER_LIMIT_MS, riseAfter * 2) : riseAfter;
        change(next, now);
      } else if (step < STEPS && frames >= COMPARE_FRAMES && mean > budgetMs * TOO_SLOW && now >= compareAt) {
        comparedStep = step;
        comparedMs = mean;
        change(Math.min(STEPS, Math.round(step * COMPARE_STEP)), now);
      } else if (room && now - roomSince >= riseAfter) {
        // A step up that has held for a while clears the longer wait an earlier one earned.
        if (now - roseAt > RISE_AFTER_LIMIT_MS * 2) riseAfter = RISE_AFTER_MS;
        holdFor = HOLD_MS;
        change(step + 1, now);
        roseAt = now;
      }
      return step / STEPS;
    },
    reset() {
      change(STEPS, 0);
      roseAt = holdUntil = compareAt = -Infinity;
      riseAfter = RISE_AFTER_MS;
      holdFor = HOLD_MS;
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
  const options = { now: 0, budgetMs: 1, minScale: DEFAULT_MINIMUM_SCALE };
  let adaptive = false;
  let scale = 1;
  let gpuMs = NaN;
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
      adaptive = wanted;
      scale = adaptive ? Math.max(minScale, controller.scale) : 1;
      return scale;
    },
    /** The scale of the frame being drawn. */
    get scale() { return scale; },
    /** The GPU time of the last frame timed, in ms, or NaN while nothing is timed. */
    gpuMs: () => adaptive ? gpuMs : NaN,
    begin: gl => adaptive && timer.begin(gl, scale),
    end: () => timer.end(),
    /** True when fence times are wanted, because there is nothing better. */
    needsFences: () => adaptive && !timer.supported(),
    finished(ms, drawnScale) { if (adaptive && !timer.supported()) timed(ms, drawnScale); },
    /** Off was chosen: start again from full resolution. */
    reset: () => controller.reset(),
  };
}
