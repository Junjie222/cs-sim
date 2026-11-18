import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrameLog } from '../src/frame-log.mjs';

const frame = { nowMs: 1000, frameMs: 20, simulationMs: 1, renderMs: 5, ticks: 2,
  draws: 400, triangles: 600000, width: 1224, height: 816, scale: 0.85, mode: 'practice', graphics: 'WebGL: ANGLE (GPU, driver)' };

test('logs frame pacing separately from CPU submission and simulation', () => {
  const log = createFrameLog({ windowMs: 40 });
  log.addFrame(frame);
  assert.equal(log.latest(), undefined);
  log.addFrame({ ...frame, nowMs: 1030, frameMs: 30, renderMs: 9, ticks: 4 });
  const row = log.latest();
  assert.equal(row.fps, 40);
  assert.equal(row.p95FrameMs, 30);
  assert.equal(row.meanRenderCpuMs, 7);
  assert.equal(row.meanSimulationCpuMs, 1);
  assert.equal(row.worstSimulationTicks, 4);
  assert.equal(row.meanDrawCalls, 400);
  assert.match(log.csv(), /fps,p95_frame_ms/);
  assert.match(log.csv(), /"WebGL: ANGLE \(GPU, driver\)"/);
});

test('keeps different resolutions apart, flushes at pause, and bounds stored rows', () => {
  const log = createFrameLog({ windowMs: 1000, maxRows: 2 });
  log.addFrame(frame);
  log.addFrame({ ...frame, nowMs: 1020, width: 936, height: 624, scale: 0.65 });
  assert.equal(log.latest().width, 1224);
  log.pause();
  assert.equal(log.latest().scale, 0.65);
  log.addFrame({ ...frame, ...{ nowMs: 2000, mode: 'match' } });
  log.pause();
  const rows = log.csv().trim().split('\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[2].split(',')[1], 'match');
});
