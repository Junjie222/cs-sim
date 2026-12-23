import assert from 'node:assert/strict';
import test from 'node:test';
import { keepLayout, LAYOUT_LIMIT, normalizeLayout, normalizeLayouts, READY_LAYOUTS } from '../src/workspace-layouts.mjs';

test('the ready-made ones are arrangements like any other', () => {
  for (const row of READY_LAYOUTS) {
    const { title, ...kept } = row;
    assert.deepEqual(normalizeLayout(row), kept, row.name);
    assert.ok(title);
  }
});
test('junk is dropped and sizes stay in reach', () => {
  assert.equal(normalizeLayout({ name: ' ', panels: {} }), null);
  assert.equal(normalizeLayout({ name: 'x' }), null);
  assert.deepEqual(normalizeLayout({ name: ' My   own ', panels: { outliner: false }, sizes: { left: 5, right: 'x', timeline: 9999, top: 3 }, page: '../x', hidden: ['look', 4] }),
    { name: 'My own', panels: { outliner: false, properties: true, timeline: true }, sizes: { left: 160, timeline: 1200 }, hidden: ['look'] });
  assert.deepEqual(normalizeLayouts('x'), []);
  assert.equal(normalizeLayouts([{ name: 'A', panels: {} }, { name: 'a', panels: {} }, null]).length, 1);
});
test('a name that is there is replaced, and there is an end to it', () => {
  const row = name => normalizeLayout({ name, panels: {} });
  let rows = Array.from({ length: LAYOUT_LIMIT }, (_, i) => row(`n${i}`));
  assert.equal(keepLayout(rows, row('more')), null);
  rows = keepLayout(rows, { ...row('N3'), page: 'look' });
  assert.equal(rows.length, LAYOUT_LIMIT);
  assert.equal(rows[3].page, 'look');
});
