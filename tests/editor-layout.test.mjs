import assert from 'node:assert/strict';
import test from 'node:test';
import { aspectValue, EDITOR_DENSITIES, editorDensity, editorLayout, MIN_TIMELINE, rulerStep, timelineRows } from '../src/editor-layout.mjs';

const near = (actual, expected, slack = 1) =>
  assert.ok(Math.abs(actual - expected) <= slack, `${actual} should be within ${slack} of ${expected}`);

test('density follows the window size', () => {
  assert.equal(editorDensity(1920, 1080), 'regular');
  assert.equal(editorDensity(1600, 900), 'regular');
  assert.equal(editorDensity(1440, 960), 'compact');
  assert.equal(editorDensity(1280, 720), 'compact');
  assert.equal(editorDensity(1279, 960), 'tight');
  assert.equal(editorDensity(1440, 700), 'tight');
});

test('export aspect names map to ratios, with 16:9 for anything unknown', () => {
  near(aspectValue('16:9'), 1.7778, 1e-3);
  near(aspectValue('9:16'), 0.5625, 1e-6);
  near(aspectValue('4:5'), 0.8, 1e-6);
  near(aspectValue('nonsense'), 16 / 9, 1e-9);
});

test('the picture fits the export aspect and the timeline takes the height it does not need', () => {
  const full = editorLayout({ width: 1920, height: 1080, aspect: 16 / 9 });
  assert.equal(full.density, 'regular');
  assert.deepEqual([full.left, full.right, full.timeline], [280, 346, 282]);
  near(full.monitor.width, 1266);
  near(full.monitor.height, 712);
  const big = editorLayout({ width: 2560, height: 1440, aspect: 16 / 9 });
  assert.deepEqual([big.left, big.right, big.timeline], [280, 360, 290]);
  near(big.monitor.width, 1892);
  const window = editorLayout({ width: 1440, height: 960, aspect: 16 / 9 });
  assert.equal(window.density, 'compact');
  assert.deepEqual([window.left, window.right, window.timeline], [220, 280, 367]);
  near(window.monitor.width, 916);
  near(window.monitor.height, 515);
  const small = editorLayout({ width: 1280, height: 720, aspect: 16 / 9 });
  near(small.timeline, 217);
  near(small.monitor.width, 756);
});

test('a tall export shows every lane and hands spare width to the side panels, at most 120 px each', () => {
  const vertical = editorLayout({ width: 1920, height: 1080, aspect: 9 / 16 });
  assert.equal(vertical.timeline, timelineRows(EDITOR_DENSITIES.regular, 5));
  assert.ok(vertical.timeline > MIN_TIMELINE);
  assert.deepEqual([vertical.left, vertical.right], [400, 466]);
  near(vertical.monitor.width, 443);
  near(vertical.monitor.height, 788);
  const withMusic = editorLayout({ width: 1920, height: 1080, aspect: 9 / 16, lanes: 6 });
  assert.equal(withMusic.timeline, vertical.timeline + EDITOR_DENSITIES.regular.lane);
  const square = editorLayout({ width: 1366, height: 768, aspect: 4 / 3, properties: false });
  assert.equal(square.timeline, timelineRows(EDITOR_DENSITIES.compact, 5));
  assert.equal(square.right, 0);
  // A picture limited by width keeps the timeline the height it already had.
  assert.equal(editorLayout({ width: 1920, height: 1080, aspect: 16 / 9 }).timeline, 282);
});

test('the tight density turns the outliner into a drawer and full view hides every panel but the timeline', () => {
  const tight = editorLayout({ width: 1024, height: 690, aspect: 16 / 9 });
  assert.equal(tight.density, 'tight');
  assert.equal(tight.drawer, true);
  assert.equal(tight.left, 0);
  assert.equal(tight.right, 280);
  assert.equal(tight.head, 132);
  near(tight.timeline, 214);
  const minimum = editorLayout({ width: 840, height: 690, aspect: 16 / 9 });
  assert.ok(minimum.left + minimum.right <= 0.55 * 840);
  assert.ok(minimum.monitor.width > 0 && minimum.monitor.height > 0);
  const fullView = editorLayout({ width: 1920, height: 1080, aspect: 16 / 9, fullView: true });
  assert.deepEqual([fullView.top, fullView.status, fullView.left, fullView.right, fullView.pad, fullView.timeline], [0, 0, 0, 0, 0, MIN_TIMELINE]);
  const noTimeline = editorLayout({ width: 1920, height: 1080, aspect: 16 / 9, timeline: false });
  assert.equal(noTimeline.timeline, noTimeline.transport);
  const noPanels = editorLayout({ width: 1920, height: 1080, aspect: 16 / 9, outliner: false, properties: false });
  assert.deepEqual([noPanels.left, noPanels.right, noPanels.head], [0, 0, 132]);
});

test('ruler steps keep labels at least 40 px apart', () => {
  assert.deepEqual(rulerStep(100), { major: 1, minor: 0.25 });
  assert.equal(rulerStep(30).major, 2);
  assert.equal(rulerStep(10).major, 5);
  assert.equal(rulerStep(5).major, 10);
  assert.equal(rulerStep(200).major, 0.5);
  for (const pps of [1, 3, 12, 25, 41, 80, 159]) assert.ok(rulerStep(pps).major * pps >= 40 || rulerStep(pps).major === 300);
});
