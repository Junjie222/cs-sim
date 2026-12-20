// When the render loop draws. Chromium runs requestAnimationFrame back to back here (vsync and its frame limiter are
// off, main.cjs), so without these the loop draws as fast as the CPU allows and spins even when there is nothing to draw.

// Frame rate limits offered in Settings > Video; 0 is no limit.
export const FRAME_RATE_LIMITS = Object.freeze([0, 60, 120, 144, 165, 240, 360]);
// Latency modes: how many drawn frames the GPU may still be working on before the loop skips a draw. 0 is no limit.
export const GPU_QUEUE_MODES = Object.freeze([0, 1, 2]);
export const DEFAULT_GPU_QUEUE = 2;
// How long the loop sleeps between callbacks once it has had nothing to draw for IDLE_AFTER_MS (menu, pause, a paused
// editor), instead of spinning a CPU core the other programs on the PC could use. The wait before sleeping keeps
// editing at full rate between the moments a drag or scrub changes the picture.
export const IDLE_FRAME_MS = 16;
export const IDLE_AFTER_MS = 250;
// A fence still unsignalled after this long is given up on, so a driver that never answers cannot stop drawing.
const FENCE_TIMEOUT_MS = 250;
// Callbacks land on Chromium's own grid; a frame this close to due runs now rather than one callback late.
const EARLY_MS = 0.25;

export const validFrameRateLimit = value => FRAME_RATE_LIMITS.includes(Number(value)) ? Number(value) : 0;
export const validGpuQueue = value => GPU_QUEUE_MODES.includes(Number(value)) ? Number(value) : DEFAULT_GPU_QUEUE;

/**
 * Paces frames to a frame rate limit by the real clock. `ready(now, limit)` says whether a frame runs now;
 * `sleepMs(now)` how long the loop may sleep in a timer before asking again, which stays 0 (ask on the next callback)
 * unless the timers have proved punctual enough to wake before the frame is due (Windows timers can be 15.6 ms
 * coarse); `woke(plannedAt, now)` tells it how late a timer fired.
 */
export function createFrameLimiter() {
  let due = -Infinity;
  let previousDue = -Infinity;
  let lateness = 4;
  return {
    ready(now, limit) {
      if (!(limit > 0)) {
        due = previousDue = -Infinity;
        return true;
      }
      if (now < due - EARLY_MS) return false;
      const interval = 1000 / limit;
      previousDue = due;
      // Keep the cadence when a frame runs a little late, but never bank time to catch up after a long one.
      due = now - due > interval ? now + interval : due + interval;
      return true;
    },
    // The frame that was ready did not draw (the GPU queue was full): the next callback may try again.
    skipped() {
      due = previousDue;
    },
    sleepMs(now) {
      const wait = due - now - lateness - 1;
      return wait >= 1 ? wait : 0;
    },
    woke(plannedAt, now) {
      // The worst recent lateness, decaying slowly, so one late timer keeps the limiter cautious for a while.
      lateness = Math.max(Math.max(0, now - plannedAt), lateness * 0.98);
    },
  };
}

/**
 * Bounds how far drawing runs ahead of the GPU. After each drawn frame `submitted(gl, now)` places a fence;
 * `full(gl, now, frames)` is true while `frames` of them are unfinished, and the caller then skips this draw (input
 * and simulation still run), so a frame never waits behind a long queue of older ones: a high FPS counter with late
 * aim. Fence status is only read on a later callback, as WebGL 2 allows. With no limit the caller places no fences,
 * and `full(gl, now, 0)` retires any left from before.
 */
export function createGpuQueue() {
  const fences = [];
  function retire(gl, now) {
    while (fences.length) {
      const { sync, at } = fences[0];
      const status = gl.isContextLost() ? null : gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED && now - at < FENCE_TIMEOUT_MS) return;
      gl.deleteSync(sync);
      fences.shift();
    }
  }
  return {
    full(gl, now, frames) {
      retire(gl, now);
      return frames > 0 && fences.length >= frames;
    },
    submitted(gl, now) {
      if (gl.isContextLost()) return;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) fences.push({ sync, at: now });
    },
    get pending() { return fences.length; },
  };
}
