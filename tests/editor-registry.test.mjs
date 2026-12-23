import assert from 'node:assert/strict';
import test from 'node:test';
import { createEditorRegistry } from '../src/editor-registry.mjs';
import { createKeymap } from '../src/editor-keys.mjs';

function setup() {
  const store = new Map();
  const keymap = createKeymap({ getItem: name => store.get(name) ?? null, setItem: (name, value) => store.set(name, value) });
  const handlers = {}, repeats = {};
  const keyboard = { handle(rows, { repeat } = {}) { Object.assign(handlers, rows); for (const id of Object.keys(rows)) repeats[id] = repeat; } };
  return { keymap, handlers, repeats, registry: createEditorRegistry({ keyboard, keymap }), store };
}

test('a command gets its key, its row in Settings and its handler from one call', () => {
  const { registry, keymap, handlers, repeats } = setup();
  let runs = 0, can = true;
  registry.commands.add({ id: 'testFreeze', label: 'Freeze', group: 'Time', keys: ['Alt+KeyF'], repeat: true, when: () => can, run: () => { runs++; } });
  assert.deepEqual(keymap.keys('testFreeze').filter(Boolean), ['Alt+KeyF']);
  assert.ok(keymap.actions.some(action => action.id === 'testFreeze'));
  assert.ok(keymap.groups.includes('Time'));
  assert.equal(repeats.testFreeze, true);
  handlers.testFreeze({});
  can = false;
  handlers.testFreeze({});
  assert.equal(runs, 1, 'a command that cannot run does nothing from its key');
});
test('ids are used once, and a command without run is refused', () => {
  const { registry } = setup();
  registry.panels.add({ id: 'speed', page: 'time' });
  assert.throws(() => registry.panels.add({ id: 'speed', page: 'time' }), /already registered/);
  assert.throws(() => registry.commands.add({ id: 'x', label: 'X' }), /run/);
  assert.throws(() => registry.panels.add({ id: 'p' }), /page/);
  assert.throws(() => registry.lanes.add({ id: '2bad' }), /id/);
});
test('rows come in order and listeners hear about later ones', () => {
  const { registry } = setup();
  const heard = [];
  registry.lanes.add({ id: 'b' }, { id: 'c', order: 5 });
  registry.onAdd((kind, rows) => heard.push([kind, rows.map(row => row.id)]));
  registry.lanes.add({ id: 'a', order: 1 });
  assert.deepEqual(registry.lanes.all.map(row => row.id), ['a', 'c', 'b']);
  assert.deepEqual(heard, [['lane', ['a']]]);
});
