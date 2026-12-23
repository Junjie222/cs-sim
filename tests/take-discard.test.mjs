import assert from 'node:assert/strict';
import test from 'node:test';
import { pressTwice, removeKeptTake } from '../src/take-discard.mjs';

test('only the automatically kept copy of that take is removed', async () => {
  const removed = [];
  const api = { list: async () => ({ rows: [{ id: 'a', name: 'nuke-5s-1', recent: false }, { id: 'b', name: 'nuke-5s-1', recent: true }, { id: 'c', name: 'nuke-6s-2', recent: true }] }), remove: async id => removed.push(id) };
  assert.equal(await removeKeptTake(api, 'nuke-5s-1'), true);
  assert.deepEqual(removed, ['b']);
  assert.equal(await removeKeptTake(api, 'other'), false);
  assert.equal(await removeKeptTake(api, null), false);
  assert.equal(await removeKeptTake(undefined, 'x'), false);
});
test('the button asks before it runs and forgets the first press after a while', () => {
  const listeners = {};
  let late, runs = 0;
  const button = { textContent: 'Discard take', addEventListener: (name, fn) => { listeners[name] = fn; } };
  pressTwice(button, 'Discard it?', () => runs++, { setTimer: fn => { late = fn; return 1; }, clearTimer() {} });
  listeners.click();
  assert.equal(button.textContent, 'Discard it?');
  late();
  assert.equal(button.textContent, 'Discard take');
  listeners.click();
  assert.equal(runs, 0);
  listeners.click();
  assert.equal(runs, 1);
  assert.equal(button.textContent, 'Discard take');
});
