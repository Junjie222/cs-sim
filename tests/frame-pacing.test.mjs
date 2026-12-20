import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrameLimiter, createGpuQueue, validFrameRateLimit, validGpuQueue } from '../src/frame-pacing.mjs';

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
  assert.equal(validGpuQueue(7), 2);
  assert.equal(validGpuQueue(undefined), 2);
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
    lose: () => { lost = true; },
    deleted,
  };
}

test('the GPU queue skips draws while the set number of frames is unfinished and frees fences as they finish', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  assert.equal(queue.full(gl, 0, 2), false);
  queue.submitted(gl, 0);
  assert.equal(queue.full(gl, 1, 2), false, 'one frame in flight leaves room for a second');
  queue.submitted(gl, 1);
  assert.equal(queue.full(gl, 2, 2), true);
  assert.equal(queue.full(gl, 2, 1), true);
  gl.signal(0);
  assert.equal(queue.full(gl, 3, 2), false);
  assert.deepEqual(gl.deleted, [0]);
  assert.equal(queue.full(gl, 3, 1), true, 'a one-frame queue waits for the last frame too');
  assert.equal(queue.full(gl, 3, 0), false, 'no limit never skips');
});

test('a fence that never answers, or a lost context, cannot stop drawing', () => {
  const gl = fakeGl();
  const queue = createGpuQueue();
  queue.submitted(gl, 0);
  assert.equal(queue.full(gl, 100, 1), true);
  assert.equal(queue.full(gl, 300, 1), false, 'given up after 250 ms');
  queue.submitted(gl, 300);
  gl.lose();
  assert.equal(queue.full(gl, 301, 1), false);
  queue.submitted(gl, 302);
  assert.equal(queue.pending, 0, 'no fences are placed on a lost context');
});
