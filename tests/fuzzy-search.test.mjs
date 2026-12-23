import assert from 'node:assert/strict';
import test from 'node:test';
import { fuzzySearch } from '../src/fuzzy-search.mjs';

const rows = ['Freeze here', 'Slow motion here', 'Add marker', 'Mark in', 'Render video', 'Play the film backwards'].map(label => ({ label, extra: label.startsWith('Slow') ? 'Time dip slowmo' : 'Time' }));
const find = text => fuzzySearch(text, rows, row => row).map(row => row.label);

test('nothing typed lists everything in its own order', () => assert.deepEqual(find(''), rows.map(row => row.label)));
test('letters in order are enough, and the best match comes first', () => {
  assert.equal(find('frz')[0], 'Freeze here');
  assert.equal(find('mark')[0], 'Mark in');
  assert.equal(find('render')[0], 'Render video');
  assert.equal(find('backw')[0], 'Play the film backwards');
});
test('a keyword finds a command that is called something else', () => assert.equal(find('slowmo')[0], 'Slow motion here'));
test('no match is an empty list', () => assert.deepEqual(find('qqqq'), []));
