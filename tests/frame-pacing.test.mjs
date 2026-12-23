import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFrameLimiter, createFrameScheduler, createGpuQueue, createIdleSleep, createTaskPost, GPU_POLL_MS, IDLE_AFTER_MS,
  IDLE_FRAME_MS, validFrameRateLimit, validGpuQueue,
} from '../src/frame-pacing.mjs';

test('a frame rate limit runs frames at its rate from back-to-back callbacks, and no limit runs every one', () => {
  const limiter = createFrameLimiter();
  let frames = 0;
  // Callbacks every 0.3 ms for one second, as Chromium gives them with its frame limiter off.
  for (let now = 0; now < 1000; now += 0.3) if (limiter.ready(now, 144)) frames++;
  assert.ok(Math.abs(frames - 144) <= 1, `${frames} frames at a 144 limit`);
  frames = 0;
  for (let now = 1000; now < 1100; now += 0.3) if (limiter.ready(now, 0)) frames++;
  assert.equal(frames, 334);
});

test('a long frame does not make the limiter run a burst of frames to catch up', () => {
  const limiter = createFrameLimiter();
  assert.equal(limiter.ready(0, 100), true);
  assert.equal(limiter.ready(5, 100), false);
  assert.equal(limiter.ready(80, 100), true, 'a 70 ms stall');
  assert.equal(limiter.ready(81, 100), false, 'the next frame waits a whole interval again');
  assert.equal(limiter.ready(90, 100), true);
  limiter.skipped();
  assert.equal(limiter.ready(91, 100), true, 'a frame the GPU queue skipped is tried again on the next callback');
  assert.equal(limiter.ready(92, 100), false);
});

test('the limiter only sleeps in timers once they have proved punctual', () => {
  const limiter = createFrameLimiter();
  limiter.ready(0, 60);
  assert.ok(limiter.sleepMs(1) > 10, 'with millisecond timers most of the wait is slept');
  // Windows timers firing 15 ms late: sleeping would miss the frame, so the loop asks on each callback instead.
  limiter.woke(0, 15);
  assert.equal(limiter.sleepMs(1), 0);
  for (let i = 0; i < 400; i++) limiter.woke(0, 0.5);
  assert.ok(limiter.sleepMs(1) > 10, 'and trusts them again after a long run of punctual ones');
});

test('settings outside the offered choices fall back to no limit and the default queue', () => {
  assert.equal(validFrameRateLimit('144'), 144);
  assert.equal(validFrameRateLimit(143), 0);
  assert.equal(validFrameRateLimit(undefined), 0);
  assert.equal(validGpuQueue('1'), 1);
  assert.equal(validGpuQueue(0), 0);
  assert.equal(validGpuQueue(7), 0);
  assert.equal(validGpuQueue(undefined), 0);
});

function fakeGl() {
  const signalled = new Set();
  const deleted = [];
  let next = 0;
  let lost = false;
  return {
    SYNC_STATUS: 1, SIGNALED: 2, UNSIGNALED: 3, SYNC_GPU_COMMANDS_COMPLETE: 4,
    fenceSync: () => ({ id: next++ }),
    getSyncParameter: sync => signalled.has(sync.id) ? 2 : 3,
    deleteSync: sync => deleted.push(sync.id),
    isContextLost: () => lost,
    signal: id => signalled.add(id),
    signalAll: () => { for (let id = 0; id < next; id++) signalled.add(id); },
    lose: () => { lost = true; },
    deleted,
  };
}

test('the GPU queue skips draws while the set number of frames is unfinished and frees fences as they finish', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  learn(queue, gl, 20, 40, -800);
  gl.deleted.length = 0;
  assert.equal(queue.full(gl, 0, 2), false);
  queue.submitted(gl, 0);
  assert.equal(queue.full(gl, 1, 2), false, 'one frame in flight leaves room for a second');
  queue.submitted(gl, 1);
  assert.equal(queue.full(gl, 2, 2), true);
  assert.equal(queue.full(gl, 2, 1), true);
  gl.signal(20);
  assert.equal(queue.full(gl, 3, 2), false);
  assert.deepEqual(gl.deleted, [20]);
  assert.equal(queue.full(gl, 3, 1), true, 'a one-frame queue waits for the last frame too');
  assert.equal(queue.full(gl, 3, 0), false, 'no limit never skips');
});

test('a fence that never answers, or a lost context, cannot stop drawing', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  let now = learn(queue, gl, 20, 40);
  queue.submitted(gl, now);
  assert.equal(queue.full(gl, now + 1, 1), true);
  assert.equal(queue.full(gl, now + 300, 1), false, 'given up after 250 ms');
  for (let i = 0; i < 2; i++) {
    queue.submitted(gl, now += 300);
    queue.full(gl, now + 300, 1);
  }
  queue.submitted(gl, now += 300);
  assert.equal(queue.full(gl, now + 1, 1), false, 'three in a row: this driver does not answer');
  assert.equal(queue.waitMs(now + 1), 0);
  gl.signalAll();
  queue.full(gl, now + 2, 1);
  queue.submitted(gl, now + 2);
  assert.equal(queue.full(gl, now + 3, 1), true, 'and the bound is back as soon as it does');
  gl.lose();
  assert.equal(queue.full(gl, now + 4, 1), false);
  queue.submitted(gl, now + 5);
  assert.equal(queue.pending, 0, 'no fences are placed on a lost context');
});

// Draws `count` frames that take no CPU and whose fences are seen to finish `ms` after they were placed, looked at just
// before and just after, so the queue learns the GPU's pace.
function learn(queue, gl, count, ms, start = 0) {
  let now = start;
  for (let i = 0; i < count; i++) {
    queue.full(gl, now, 2);
    queue.submitted(gl, now);
    queue.full(gl, now + ms - 0.01, 2);
    gl.signalAll();
    now += ms;
    queue.full(gl, now, 2);
  }
  return now;
}

test('a slow GPU keeps the queue bounded: fences wait for their real signal, not for 4.2 ms', () => {
  // GPU frames of 12 ms. The old limit dropped every fence after 4.2 ms, so "2 frames" queued as many as the CPU could draw.
  const gl = fakeGl();
  const queue = createGpuQueue();
  const now = learn(queue, gl, 30, 12);
  assert.ok(Math.abs(queue.completionMs() - 12) < 0.1);
  queue.submitted(gl, now);
  queue.submitted(gl, now + 1);
  for (const later of [2, 4.2, 5, 11]) assert.equal(queue.full(gl, now + later, 2), true, `${later} ms later`);
  // Due by now, so one draw may start; after it nothing does until the overdue frame has really finished.
  assert.equal(queue.full(gl, now + 12, 2), false);
  queue.submitted(gl, now + 12);
  for (const later of [13, 40, 200]) assert.equal(queue.full(gl, now + later, 2), true, `${later} ms later`);
  assert.equal(queue.pending, 3, 'no fence is dropped');
  gl.signalAll();
  assert.equal(queue.full(gl, now + 201, 2), false);
  assert.equal(queue.pending, 0);
});

test('a draw starts as soon as the frame it waits for will be done by the time the draw is', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  let now = learn(queue, gl, 30, 10);
  // Draws that take the CPU 6 ms.
  for (let i = 0; i < 60; i++) {
    queue.full(gl, now, 2);
    queue.submitted(gl, now += 6);
    gl.signalAll();
    queue.full(gl, now += 10, 2);
  }
  queue.submitted(gl, now += 6);
  assert.equal(queue.full(gl, now + 1, 1), true);
  assert.ok(Math.abs(queue.waitMs(now + 1) - 3) < 0.2, `${queue.waitMs(now + 1)}`);
  assert.equal(queue.full(gl, now + 4, 1), false, 'six milliseconds before it is done');
});

test('looking at the fences only once a long draw does not make the GPU seem slow', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  let now = learn(queue, gl, 30, 5);
  // The GPU still takes 5 ms, but each answer is first read 20 ms later.
  for (let i = 0; i < 40; i++) {
    queue.full(gl, now, 1);
    queue.submitted(gl, now += 18);
    queue.full(gl, now + 1, 1);
    gl.signalAll();
    now += 2;
  }
  assert.ok(queue.completionMs() < 5.1, `${queue.completionMs()}`);
  // And one that did become slow is noticed.
  now = learn(queue, gl, 10, 20, now);
  assert.ok(queue.completionMs() > 18, `${queue.completionMs()}`);
});

test('fences tell how long the GPU worked on each frame at least, not how long it waited in the queue', () => {
  const gl = fakeGl();
  const times = [];
  const queue = createGpuQueue({ finished: (ms, tag) => times.push([ms, tag]) });
  queue.submitted(gl, 0, 'a');
  queue.submitted(gl, 1, 'b');
  queue.full(gl, 7, 2);
  gl.signal(0);
  queue.full(gl, 8, 2);
  queue.full(gl, 16, 2);
  gl.signal(1);
  queue.full(gl, 17, 2);
  assert.deepEqual(times, [[7, 'a'], [8, 'b']]);
  queue.submitted(gl, 100, 'c');
  assert.equal(queue.full(gl, 351, 1), false);
  assert.equal(times.length, 2, 'a frame given up on has no time');
});

test('the queue says how long a wait is worth, without asking the GPU', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  assert.equal(queue.waitMs(0), 0, 'nothing drawn');
  const now = learn(queue, gl, 40, 3);
  queue.submitted(gl, now);
  assert.equal(queue.waitMs(now), 0, 'there is room for a second');
  queue.full(gl, now, 1);
  assert.ok(Math.abs(queue.waitMs(now) - 3) < 0.1, 'until the frame should be done');
  assert.ok(Math.abs(queue.waitMs(now + 1) - 2) < 0.1);
  assert.equal(queue.waitMs(now + 2.2), GPU_POLL_MS, 'never shorter than Chromium looks');
  assert.equal(queue.waitMs(now + 9), 0, 'overdue: worth asking');
  queue.full(gl, now, 0);
  assert.equal(queue.waitMs(now), 0, 'no limit');
  const slow = createGpuQueue();
  const later = learn(slow, gl, 10, 30);
  slow.submitted(gl, later);
  slow.full(gl, later, 1);
  assert.equal(slow.waitMs(later), 4, 'a long guess is checked on the way');
});

test('the idle sleep starts only after a quarter second with nothing to draw', () => {
  const idle = createIdleSleep();
  assert.equal(idle.sleepMs(0), IDLE_FRAME_MS, 'nothing drawn yet');
  idle.busy(1000);
  assert.equal(idle.sleepMs(1000 + IDLE_AFTER_MS), 0);
  assert.equal(idle.sleepMs(1001 + IDLE_AFTER_MS), IDLE_FRAME_MS);
  assert.equal(idle.idle(1001 + IDLE_AFTER_MS), true);
  idle.busy(2000);
  assert.equal(idle.sleepMs(2100), 0);
});

// A browser in miniature: animation frames, timers and posted tasks on one fake clock. Counts what the loop asks for.
function platform({ frameMs = 0.2 } = {}) {
  let clock = 0;
  let order = 0;
  const tasks = [];
  const counts = { frames: 0, timers: 0, posts: 0 };
  const add = (at, run) => tasks.push({ at, order: order++, run });
  const self = {
    counts,
    task: 0,
    now: () => clock,
    spend(ms) { clock += ms; },
    requestFrame(callback) { counts.frames++; add(clock + frameMs, () => callback(clock)); },
    setTimer(callback, ms) { counts.timers++; add(clock + ms, callback); },
    post(callback) { counts.posts++; add(clock, callback); },
    get outstanding() { return tasks.length; },
    runUntil(end) {
      for (;;) {
        tasks.sort((a, b) => a.at - b.at || a.order - b.order);
        if (!tasks.length || tasks[0].at > end) break;
        assert.equal(tasks.length, 1, 'one callback outstanding at a time');
        const next = tasks.shift();
        clock = Math.max(clock, next.at);
        self.task++;
        next.run();
      }
      clock = Math.max(clock, end);
    },
  };
  return self;
}

/**
 * Runs the loop for a second with a CPU and a GPU that take this long a frame. The GPU takes the frames one after another, and
 * the answer about one is `report` ms late and, as in Chromium, only changes between tasks. Timers land half a millisecond late.
 */
function play({ cpu, gpu, limit, report = 0.5, gpuAt = () => gpu }) {
  const browser = platform();
  const gl = fakeGl();
  const queue = createGpuQueue();
  const done = [];
  const answers = new Map();
  let free = 0;
  const ages = [];
  const result = { drawn: 0, worst: 0, late: 0, age: 0, counts: browser.counts };
  gl.getSyncParameter = ({ id }) => {
    const known = answers.get(id);
    if (known?.task !== browser.task && known?.value !== 2) answers.set(id, { task: browser.task, value: done[id] + report <= browser.now() ? 2 : 3 });
    return answers.get(id).value;
  };
  const bounded = { full: now => queue.full(gl, now, limit), waitMs: now => queue.waitMs(now) };
  const scheduler = createFrameScheduler({ now: browser.now, requestFrame: browser.requestFrame,
    setTimer: (callback, ms) => browser.setTimer(callback, ms + 0.5), post: browser.post, queue: bounded, run() {
      if (bounded.full(browser.now())) return 'blocked';
      const started = browser.now();
      browser.spend(cpu);
      result.drawn++;
      const now = browser.now();
      done.push(free = Math.max(free, now) + gpuAt(now));
      if (limit > 0) queue.submitted(gl, now);
      if (now > 100) {
        result.worst = Math.max(result.worst, done.filter(at => at > now).length);
        // From reading the input to the picture being done: what the player feels.
        ages.push(free - started);
      }
      return 'drew';
    } });
  scheduler.start();
  scheduler.start();
  browser.runUntil(1000);
  ages.sort((a, b) => a - b);
  result.age = ages[ages.length >> 1];
  result.late = ages[Math.floor(ages.length * 0.95)];
  return result;
}

test('when the CPU is the slow part, bounding the queue costs nothing', () => {
  const free = play({ cpu: 9, gpu: 6, limit: 0 }).drawn;
  // However late the answers about the fences come.
  for (const limit of [1, 2]) for (const report of [0.5, 2]) {
    const { drawn, worst, counts } = play({ cpu: 9, gpu: 6, limit, report });
    assert.ok(drawn >= free - 2, `${drawn} of ${free} frames with a queue of ${limit}`);
    assert.ok(worst <= limit);
    assert.ok(counts.timers < 10, `${counts.timers} waits`);
  }
});

test('when the GPU is the slow part, it stays busy and a frame waits behind no more than the set number', () => {
  for (const [cpu, gpu] of [[2, 10], [4, 12], [6, 8]]) for (const limit of [1, 2]) {
    const { drawn, worst, age, late, counts } = play({ cpu, gpu, limit });
    const what = `queue of ${limit}, CPU ${cpu} ms, GPU ${gpu} ms`;
    assert.ok(drawn >= 1000 / gpu * (limit === 1 ? 0.85 : 0.98), `${drawn} frames, ${what}`);
    assert.ok(worst <= limit + 1, `${worst} queued, ${what}`);
    // From reading the input to the finished picture: the draw, then as many GPU frames as are allowed.
    assert.ok(age <= cpu + limit * gpu + 1.5 && late <= cpu + limit * gpu + 6, `${age} ms, at worst ${late}, ${what}`);
    // The old loop posted a task about every 20 microseconds while it waited: some 40000 a second.
    assert.ok(counts.timers < 1000 && counts.posts <= counts.timers + 1, `${counts.timers} timers, ${counts.posts} posts`);
  }
  const free = play({ cpu: 2, gpu: 10, limit: 0 });
  assert.ok(free.age > 500, 'without a limit the picture falls ever further behind');
});

test('a GPU that turns slow lets the queue run one frame over at most', () => {
  const { worst } = play({ cpu: 3, limit: 2, gpuAt: now => now < 500 ? 4 : 25 });
  assert.equal(worst, 3);
});

test('with no latency limit the scheduler never waits, and an idle loop sleeps until something changes', () => {
  const browser = platform();
  let drawing = true;
  let runs = 0;
  const scheduler = createFrameScheduler({ now: browser.now, requestFrame: browser.requestFrame, setTimer: browser.setTimer,
    post: browser.post, queue: { full: () => false, waitMs: () => 0 }, run() { runs++; return drawing ? 'drew' : 'idle'; } });
  scheduler.start();
  browser.runUntil(100);
  assert.equal(browser.counts.timers, 0);
  assert.ok(runs >= 499, `${runs} runs in 100 ms`);
  drawing = false;
  browser.runUntil(100 + IDLE_AFTER_MS + 1);
  runs = 0;
  browser.runUntil(1351);
  assert.ok(runs >= 55 && runs <= 64, `${runs} runs in an idle second`);
  drawing = true;
  browser.runUntil(1351 + IDLE_FRAME_MS + 1);
  runs = 0;
  browser.runUntil(1351 + IDLE_FRAME_MS + 11);
  assert.ok(runs >= 45, 'full rate again within one idle sleep');
});

test('the frame rate limit holds through the scheduler, sleeping in timers rather than spinning', () => {
  const browser = platform();
  let drawn = 0;
  const limiter = createFrameLimiter();
  for (let i = 0; i < 400; i++) limiter.woke(0, 0.2);
  const scheduler = createFrameScheduler({ now: browser.now, requestFrame: browser.requestFrame, setTimer: browser.setTimer,
    post: null, limiter, rateLimit: () => 100, queue: { full: () => false, waitMs: () => 0 }, run() { drawn++; return 'drew'; } });
  scheduler.start();
  browser.runUntil(1000);
  assert.ok(Math.abs(drawn - 100) <= 2, `${drawn} frames`);
  assert.ok(browser.counts.timers >= 90, 'one sleep a frame');
});

test('a frame that throws or skips does not end the loop', () => {
  const browser = platform();
  let runs = 0;
  const scheduler = createFrameScheduler({ now: browser.now, requestFrame: browser.requestFrame, setTimer: browser.setTimer,
    post: browser.post, queue: { full: () => false, waitMs: () => 0 }, run() {
      runs++;
      if (runs === 2) throw new Error('one bad frame');
      return runs === 3 ? undefined : 'drew';
    } });
  scheduler.start();
  assert.throws(() => browser.runUntil(10), /one bad frame/);
  assert.equal(browser.outstanding, 1, 'the next frame was asked for before the error left');
  browser.runUntil(50);
  assert.ok(runs > 10);
});

test('posted tasks run in order, and there are none without a MessageChannel', () => {
  const sent = [];
  class Channel {
    constructor() {
      this.port1 = { onmessage: null };
      this.port2 = { postMessage: () => sent.push(() => this.port1.onmessage()) };
    }
  }
  const post = createTaskPost(Channel);
  const ran = [];
  post(() => ran.push('a'));
  post(() => ran.push('b'));
  for (const deliver of sent) deliver();
  assert.deepEqual(ran, ['a', 'b']);
  assert.equal(createTaskPost(null), null);
});
