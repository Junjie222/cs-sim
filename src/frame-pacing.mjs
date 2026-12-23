// When the render loop draws. Chromium runs requestAnimationFrame back to back here (vsync and its frame limiter are
// off, main.cjs), so without these the loop draws as fast as the CPU allows and spins even when there is nothing to draw.
//
// Four separate parts, each testable with a fake clock: the frame rate limit (createFrameLimiter), the bound on queued
// GPU work (createGpuQueue), the idle sleep (createIdleSleep) and the scheduler that asks for the next frame
// (createFrameScheduler), which is the only one that touches timers.

// Frame rate limits offered in Settings > Video; 0 is no limit.
export const FRAME_RATE_LIMITS = Object.freeze([0, 60, 120, 144, 165, 240, 360]);
// Latency modes: how many drawn frames the GPU may still be working on before the loop skips a draw. 0 is no limit.
export const GPU_QUEUE_MODES = Object.freeze([0, 1, 2]);
export const DEFAULT_GPU_QUEUE = 0;
// How long the loop sleeps between callbacks once it has had nothing to draw for IDLE_AFTER_MS (menu, pause, a paused
// editor), instead of spinning a CPU core the other programs on the PC could use. The wait before sleeping keeps
// editing at full rate between the moments a drag or scrub changes the picture.
export const IDLE_FRAME_MS = 16;
export const IDLE_AFTER_MS = 250;
// A fence still unsignalled after this long is given up on, and after this many given up in a row the bound is off until one
// answers again, so a driver that never answers cannot slow drawing down.
const FENCE_TIMEOUT_MS = 250;
const UNANSWERED_FENCES = 3;
// Frames timed before completionMs() has an answer.
const TRUSTED_FRAMES = 6;
// Fence results only change every millisecond or so (Chromium polls them), so asking more often only burns CPU.
export const GPU_POLL_MS = 1;
// Never sleep past this on a guess of when the GPU will finish: the guess can be wrong right after a scene change.
const GPU_WAIT_LIMIT_MS = 4;
// Waits shorter than this are not worth a timer: the next callback comes about as soon.
const SHORT_WAIT_MS = 0.5;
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
 * Bounds how far drawing runs ahead of the GPU, so a frame never waits behind a long queue of older ones: a high FPS counter
 * with late aim. After each drawn frame `submitted(gl, now)` places a fence; `full(gl, now, frames)` is true while a draw
 * started now would be handed over with more than `frames` frames unfinished, itself included, and the caller then skips it
 * (input and simulation still run). With no limit the caller places no fences, and `full(gl, now, 0)` retires any left.
 *
 * A draw takes a few milliseconds of CPU itself, in which the GPU goes on. So the frame that has to be done first may still be
 * at work when the draw starts, as long as it should finish before the draw is handed over, going by how long recent frames
 * and draws took. That keeps the GPU fed and the queue as short as it was asked to be. When a frame takes longer than expected
 * the queue holds one frame more than set, once; nothing else starts until its fence has really signalled.
 *
 * Fence answers only change between browser tasks and are read a few times a frame at most, so a finished frame is noticed
 * late, by up to a whole draw. Each fence therefore gives a range: unfinished at the last look before, finished at this one.
 * The estimate moves only when it falls outside that range, or the lateness of the looks would add up in it.
 *
 * `finished(ms, tag)`, when given, hears how long the GPU worked on each frame at least, with the tag `submitted` was given.
 */
export function createGpuQueue({ timeout = FENCE_TIMEOUT_MS, finished = null } = {}) {
  const fences = [];
  // From handing a frame over to it being done, and from starting a draw to handing it over, as they usually are.
  let completion = 0;
  let drawing = 0;
  let startedAt = NaN;
  let limit = 0;
  let timed = 0;
  let unanswered = 0;
  let lastDone = -Infinity;

  function retire(gl, now) {
    if (!fences.length) return;
    if (gl.isContextLost()) {
      fences.length = 0;
      return;
    }
    while (fences.length) {
      const { sync, at, seen, tag } = fences[0];
      const signalled = gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.UNSIGNALED;
      if (!signalled && now - at < timeout) {
        // They finish in order: what was handed over after this one is not done either.
        for (const fence of fences) fence.seen = now;
        return;
      }
      gl.deleteSync(sync);
      fences.shift();
      if (signalled) {
        unanswered = 0;
        completion += (Math.min(now - at, Math.max(seen - at, completion)) - completion) * 0.3;
        timed += 1;
        // Frames queue up: this one was only worked on once the one before it was done.
        finished?.(Math.max(0, seen - Math.max(at, lastDone)), tag);
      } else unanswered += 1;
      lastDone = now;
    }
  }

  // How long until the frame that has to be done first should be, less the time the draw itself takes.
  const dueIn = (now, index) => fences[index].at + completion - now - drawing;

  return {
    full(gl, now, frames) {
      limit = frames;
      retire(gl, now);
      const full = frames > 0 && unanswered < UNANSWERED_FENCES &&
        (fences.length > frames || (fences.length === frames && dueIn(now, 0) > SHORT_WAIT_MS));
      if (!full) startedAt = now;
      return full;
    },
    submitted(gl, now, tag) {
      if (gl.isContextLost()) return;
      // Quick to believe a shorter draw: starting a little late costs less than a queue one frame too long.
      if (now >= startedAt) drawing += (now - startedAt - drawing) * (now - startedAt < drawing ? 0.5 : 0.1);
      startedAt = NaN;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (sync) {
        gl.flush?.();
        fences.push({ sync, at: now, seen: now, tag });
      }
    },
    /**
     * How long until the next draw should be allowed, without asking the GPU: 0 when it is worth asking on the next callback.
     */
    waitMs(now) {
      const index = fences.length - limit;
      if (!(limit > 0) || index < 0 || unanswered >= UNANSWERED_FENCES) return 0;
      const wait = dueIn(now, index);
      return wait > SHORT_WAIT_MS ? Math.min(GPU_WAIT_LIMIT_MS, Math.max(GPU_POLL_MS, wait)) : 0;
    },
    /** The usual time from handing a frame to the GPU to it being done, in ms, or NaN before enough were timed. */
    completionMs: () => timed >= TRUSTED_FRAMES ? completion : NaN,
    get pending() { return fences.length; },
  };
}

/**
 * Runs a callback as soon as input and other waiting tasks have run, through a MessageChannel: unlike a timer it is never
 * stretched to 4 ms, and unlike requestAnimationFrame it does not wait for the compositor. Null where there is none.
 */
export function createTaskPost(Channel = globalThis.MessageChannel) {
  if (typeof Channel !== 'function') return null;
  const channel = new Channel();
  const waiting = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  return callback => {
    waiting.push(callback);
    channel.port2.postMessage(null);
  };
}

/** Says when the loop may sleep: `busy(now)` for every frame that drew or wanted to, then `sleepMs(now)` between them. */
export function createIdleSleep({ after = IDLE_AFTER_MS, sleep = IDLE_FRAME_MS } = {}) {
  let busyAt = -Infinity;
  return {
    busy(now) { busyAt = now; },
    idle: now => now - busyAt > after,
    sleepMs: now => now - busyAt > after ? sleep : 0,
  };
}

/**
 * Asks for the next frame. `run(now, age)` draws one and answers 'drew', 'blocked' (it wanted to draw, but the GPU queue
 * is full) or 'idle' (nothing to draw); anything else, a thrown error included, counts as idle, so a frame that fails
 * never ends the loop. Exactly one callback is outstanding at any time.
 *
 * The platform comes in as functions so tests can use a fake clock: `now()`, `requestFrame(callback)`,
 * `setTimer(callback, ms)` and `post(callback)`, which runs a callback as soon as input and other waiting tasks have run
 * (a MessageChannel; without one, `post` is null). `queue` is { full(now), waitMs(now) } for the current latency mode: whether
 * a draw has to wait for the GPU, which may only be asked in a task after the draw, and a guess at how long. `rateLimit()` is
 * the frame rate limit in frames a second.
 */
export function createFrameScheduler({ run, now, requestFrame, setTimer, post = null, rateLimit = () => 0, queue,
  limiter = createFrameLimiter(), idle = createIdleSleep() }) {
  let started = false;

  // Chromium stretches a timer set from a timer to 4 ms once that has happened five times over. Setting it from a posted
  // task instead keeps a short wait short.
  function sleep(ms, wake) {
    const set = () => setTimer(wake, ms);
    if (post) post(set);
    else set();
  }

  function sleepUntilFrame(ms) {
    const planned = now() + ms;
    sleep(ms, () => {
      limiter.woke(planned, now());
      requestFrame(step);
    });
  }

  // Waits for the GPU in timers. Spinning on the fence would keep a core busy for the whole of every GPU-bound frame.
  function waitForGpu(ms) {
    sleep(ms, () => {
      const at = now();
      if (queue.full(at)) waitForGpu(Math.max(GPU_POLL_MS, queue.waitMs(at)));
      else requestFrame(step);
    });
  }

  function waitForLimit(at) {
    const ms = limiter.sleepMs(at);
    if (ms >= 1) sleepUntilFrame(ms);
    // Yielding through a posted task instead of returning from an empty requestAnimationFrame, which Chromium answers
    // by delaying the next one by 16-31 ms when nothing was drawn.
    else if (post && !idle.idle(at)) post(() => step(now()));
    else requestFrame(step);
  }

  function step(callbackTime) {
    const at = now();
    if (!limiter.ready(at, rateLimit())) {
      waitForLimit(at);
      return;
    }
    let outcome = 'idle';
    try {
      // The limit and the simulation count by the real clock: callback times bunch up with the frame limiter off, and
      // mixing the two would count the same moment twice.
      outcome = run(at, at - callbackTime);
    } finally {
      if (outcome === 'blocked') limiter.skipped();
      if (outcome === 'drew' || outcome === 'blocked') {
        idle.busy(at);
        // An empty animation frame can delay the next one by a display interval, so a wait that can be foreseen is taken here.
        const wait = queue.waitMs(now());
        if (outcome === 'blocked' || wait > 0) waitForGpu(Math.max(GPU_POLL_MS, wait));
        else requestFrame(step);
      } else {
        // Nothing drawn for a while (menu, pause, a paused editor): sleep between callbacks. The first change after that
        // waits at most IDLE_FRAME_MS, and the frames that follow a draw are asked for at once.
        const ms = idle.sleepMs(at);
        if (ms > 0) sleepUntilFrame(ms);
        else requestFrame(step);
      }
    }
  }

  return {
    start() {
      if (started) return;
      started = true;
      requestFrame(step);
    },
  };
}
