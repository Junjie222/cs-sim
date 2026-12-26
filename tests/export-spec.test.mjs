import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBand, exportBlocked, exportSpan, memoryWarning, fpsRatio, frameCount, frameFile, normalizeExportMore, parseFps, parseSize, progressText, sizeText, stillDraws,
  stillPlan, timingFile, weave } from '../src/export-spec.mjs';

test('settings from older versions and junk come out plain: one MP4 of the marks', () => {
  const plain = normalizeExportMore(undefined);
  assert.deepEqual(plain, { format: 'mp4', range: 'marks', fps: 60, width: 1920, height: 1080, layers: [], depthFar: 60, centerShutter: false, stillScale: 1,
    hudPlace: 'middle', hudSize: 1, hudPlain: false, hudJump: false });
  assert.deepEqual(normalizeExportMore({ format: 'exr', range: 9, fps: -4, width: 'x', layers: ['fog', 'depth'], stillScale: 5 }), { ...plain, layers: ['depth'] });
  assert.deepEqual(normalizeExportMore({ width: 1001, height: 99999 }), { ...plain, width: 1002, height: 7680 });
});

test('any size and rate can be typed', () => {
  assert.deepEqual(parseSize('1920x1080'), { width: 1920, height: 1080 });
  assert.deepEqual(parseSize(' 1081 × 1351 '), { width: 1082, height: 1352 });
  assert.equal(parseSize('wide'), null);
  assert.equal(parseFps('60'), 60);
  assert.equal(parseFps('59,94 fps'), 59.94);
  assert.equal(parseFps('60000/1001'), 59.94);
  assert.equal(parseFps('0'), null);
  assert.equal(parseFps('5000'), null);
  assert.deepEqual([fpsRatio(60), fpsRatio(59.94), fpsRatio(23.976), fpsRatio(12.5)], [[60, 1], [60000, 1001], [24000, 1001], [12500, 1000]]);
});

test('the range is the marks, the film, the camera path or the loop, or says why not', () => {
  const film = { range: { in: 2, out: 8 }, duration: 20 };
  assert.deepEqual(exportSpan('marks', film), { start: 2, end: 8 });
  assert.deepEqual(exportSpan('film', film), { start: 0, end: 20 });
  assert.match(exportSpan('path', film).error, /two keyframes/);
  assert.deepEqual(exportSpan('path', { ...film, camera: { keys: [{ t: 3 }, { t: 5 }, { t: 25 }] } }), { start: 3, end: 20 });
  assert.match(exportSpan('loop', film).error, /Loop/);
  assert.deepEqual(exportSpan('loop', { ...film, loop: { on: true } }), { start: 2, end: 8 });
  assert.match(exportSpan('film', { duration: 0 }).error, /take/);
});

test('a blocked export says why', () => {
  const spec = { format: 'png', width: 1920, height: 1080, fps: 60, seconds: 10, layers: [] };
  assert.equal(exportBlocked(spec, { sequence: true, freeBytes: 1e12 }), null);
  assert.match(exportBlocked(spec, { sequence: false }), /MP4 only/);
  assert.match(exportBlocked(spec, { freeBytes: 1e8 }), /Not enough disk space: about 2\.0 GB needed, 100 MB free/);
  assert.equal(exportBlocked(spec, { freeBytes: null }), null, 'a disk nobody could measure stops nothing');
  assert.match(exportBlocked({ ...spec, format: 'mp4', bytes: 6e7 }, { freeBytes: 5e7 }), /about 60 MB needed/);
  assert.match(exportBlocked({ ...spec, format: 'mp4', bytes: 6e7, layers: ['matte'] }, { freeBytes: 1e8 }), /about 120 MB needed/);
  assert.equal(exportBlocked({ ...spec, format: 'mp4', bytes: 6e7 }, { freeBytes: 1e8 }), null);
  assert.match(exportBlocked({ ...spec, seconds: 0 }), /Mark in or Mark out/);
  assert.match(exportBlocked({ ...spec, seconds: 1000, fps: 1000 }), /Too many frames/);
  assert.match(exportBlocked({ ...spec, format: 'mp4', seconds: 1000 }), /15 minutes/);
  assert.match(exportBlocked({ ...spec, width: 9000 }, { maxSize: 8192 }), /8192/);
  assert.equal(exportBlocked({ ...spec, error: 'Turn the loop on first.' }), 'Turn the loop on first.');
  assert.equal(sizeText(12.4e9), '12 GB');
});

test('frames are numbered from 1 and layers have their own folder', () => {
  assert.equal(frameFile(0), 'frame_000001.png');
  assert.equal(frameFile(1233, 'depth'), 'depth/depth_001234.png');
  assert.equal(frameCount(1, 60), 60);
  assert.equal(frameCount(0.1 + 0.2, 10), 3, 'rounding does not add a frame');
});

test('a large still is drawn in parts whose pixels are woven back in place', () => {
  assert.deepEqual(stillPlan(1920, 1080, 2), { width: 3840, height: 2160, base: { width: 3840, height: 2160 }, parts: 1 });
  assert.deepEqual(stillPlan(1920, 1080, 4), { width: 7680, height: 4320, base: { width: 3840, height: 2160 }, parts: 2 });
  assert.deepEqual(stillPlan(3840, 2160, 3), { width: 11520, height: 6480, base: { width: 3840, height: 2160 }, parts: 3 });
  assert.match(stillPlan(3840, 2160, 4).error, /too large/);
  assert.match(stillPlan(3840, 2160, 3, { freeMemory: 3e8 }).error, /memory/);
  const draws = stillDraws(2, 4);
  assert.equal(draws.length, 4);
  const all = draws.flatMap(draw => draw.offsets);
  assert.ok(Math.abs(all.reduce((sum, offset) => sum + offset.x, 0)) < 1e-9, 'the picture is not shifted as a whole');
  for (const draw of draws) for (const { x, y } of draw.offsets) {
    assert.ok(x > draw.column / 2 - 0.5 && x < (draw.column + 1) / 2 - 0.5, 'samples stay in their cell');
    assert.ok(y > draw.row / 2 - 0.5 && y < (draw.row + 1) / 2 - 0.5);
  }
  // A 2×1 picture drawn at half size: each part gives every second pixel.
  const into = new Uint8Array(4 * 2 * 3);
  for (const { column, row } of draws) weave(into, Uint8Array.from([column * 10 + row, 0, 0, 255, 100 + column * 10 + row, 0, 0, 255]), { width: 2, height: 1 }, 2, column, row);
  assert.deepEqual([...into].filter((_, i) => i % 3 === 0), [0, 10, 100, 110, 1, 11, 101, 111]);
});

test('the timing file says where every frame is in the film and in the take', () => {
  const file = timingFile({ name: 'clip', map: 'de_mirage', width: 1280, height: 720, fps: 59.94, start: 1, end: 2, speed: 0.5, blend: { samples: 8, shutter: 0.5 },
    layers: ['depth'], depthFar: 80, sound: true, events: [{ kind: 'kill', seconds: 0.5 }],
    rows: [{ film: 1, take: 11, camera: [1, 2, 3, 0, 0, 0, 90] }, { film: 1.1, take: 11.05, camera: [1, 2, 3.1234567, 0, 0, 0, 90] }] });
  assert.equal(file.rate, '60000/1001');
  assert.deepEqual(file.shutter, { samples: 8, degrees: 180 });
  assert.deepEqual(file.files, { frame: 'frame_%06d.png', depth: 'depth/depth_%06d.png', sound: 'sound.wav' });
  assert.equal(file.depth.far, 80);
  assert.equal(file.events[0].frame, 30);
  assert.deepEqual(file.timing[1], { frame: 2, seconds: 0.01668, film: 1.1, take: 11.05, camera: [1, 2, 3.12346, 0, 0, 0, 90] });
});

test('progress counts every layer', () => {
  const clock = seconds => `${Math.round(seconds)}s`;
  assert.equal(progressText({ frame: 30, frames: 120, elapsed: 10 }, clock), 'Frame 30 of 120 · 25% · 3.0 fps · 30s left');
  assert.equal(progressText({ frame: 60, frames: 100, pass: 2, passes: 2, layer: 'Depth', elapsed: 0 }, clock), 'Depth (2 of 2) · Frame 60 of 100 · 80%');
});
test('low memory names one setting to lower, the one that helps most first', () => {
  const spec = { width: 3840, height: 2160, supersample: 2, layers: ['depth'] };
  assert.equal(memoryWarning(spec, 16e9), null);
  assert.equal(memoryWarning(spec, 0), null, 'nothing is known about the memory');
  const first = memoryWarning(spec, 2e9);
  assert.match(first.text, /Memory is low: about 2\.\d GB needed, 2\.0 GB free/);
  assert.deepEqual(first.patch, { supersample: 1.5 });
  const second = memoryWarning({ ...spec, supersample: 1 }, 1e9);
  assert.deepEqual([second.label, second.patch.size], ['Use 1440p', { lines: 1440, width: 2560, height: 1440 }]);
  assert.deepEqual(memoryWarning({ width: 2160, height: 3840, layers: [] }, 1e9).patch.size, { lines: 1440, width: 1440, height: 2560 });
  assert.deepEqual(memoryWarning({ width: 1920, height: 1080, supersample: 1, layers: ['depth'] }, 0.4e9).patch, { layers: [] });
  const last = memoryWarning({ width: 1920, height: 1080, supersample: 1, layers: [] }, 0.4e9);
  assert.equal(last.patch, undefined);
  assert.match(last.text, /Close other programs/);
});
test('the timeline shows what a render covers when that is not simply the marks', () => {
  const span = { start: 2, end: 3.5 };
  assert.equal(exportBand('marks', span), null, 'the marks show themselves');
  assert.deepEqual(exportBand('marks', span, { open: true }), { start: 2, end: 3.5, label: 'In to out · 1.50 s' });
  assert.deepEqual(exportBand('path', span), { start: 2, end: 3.5, label: 'Camera path · 1.50 s' });
  assert.equal(exportBand('path', span, { speed: 0.5 }).label, 'Camera path · 3.00 s', 'a slowed down video is longer');
  assert.equal(exportBand('path', { start: 0, end: 0, error: 'The camera path needs two keys.' }), null);
});
