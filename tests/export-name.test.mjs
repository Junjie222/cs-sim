import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { cleanExportName, exportNameFor, validExportName } = require('../src/export-name.cjs');
const { registerRenderStatus } = require('../src/render-status.cjs');

test('a typed name keeps its words and loses what Windows forbids', () => {
  assert.equal(cleanExportName('  Mirage: ACE?  <final>.. '), 'Mirage ACE final');
  assert.equal(cleanExportName('..\\..\\evil/name'), 'evil name');
  assert.equal(cleanExportName('con'), 'con clip');
  assert.equal(cleanExportName('...'), '');
  assert.equal(cleanExportName('ä'.repeat(200)).length, 80);
  for (const text of ['Mirage: ACE?', 'nul.txt', '..\\a', 'x'.repeat(300), 'cliché 3k']) assert.equal(validExportName(cleanExportName(text)), true, text);
  for (const name of ['', '../a', 'a/b', 'a\\b', 'con', 'a.', ' a', 'a:b', 'x'.repeat(116), null, 'a\u0000']) assert.equal(validExportName(name), false, String(name));
});
test('without one the name says the map, what happens and the day', () => {
  const date = new Date(2026, 11, 22);
  assert.equal(exportNameFor({ map: 'csgo_de_mirage', kills: 3, movement: '5 bhops', date }), 'mirage 3k 2026-12-22');
  assert.equal(exportNameFor({ map: 'local-mirage', kills: 5, date }), 'mirage ace 2026-12-22');
  assert.equal(exportNameFor({ map: 'kz_baxter', movement: '5 bhops', date }), 'baxter 5 bhops 2026-12-22');
  assert.equal(exportNameFor({ date }), '2026-12-22');
});

function setup({ focused = false, quiet = false, file = 'C:/x/clip.mp4' } = {}) {
  const calls = new Map(), told = [], bar = [], opened = [];
  class Notification { static isSupported() { return true; } constructor(options) { this.options = options; } show() { told.push(this.options); } }
  const window = { isDestroyed: () => false, isFocused: () => focused, setProgressBar: value => bar.push(value) };
  registerRenderStatus({ ipcMain: { handle: (name, run) => calls.set(name, run) }, shell: { openPath: async path => { opened.push(path); return ''; } }, Notification, windowOf: () => window, fromStudio: event => event.ok, lastSaved: () => file, quiet });
  return { told, bar, opened, call: (name, value, ok = true) => calls.get(name)({ ok }, value) };
}
test('the taskbar fills up, and a silent note comes only while another program is in front', () => {
  const away = setup();
  away.call('render-status', { progress: 0.4 });
  away.call('render-status', { progress: 7 });
  away.call('render-status', { done: 'Saved clip.mp4.' });
  away.call('render-status', { progress: 0.4 }, false);
  assert.deepEqual(away.bar, [0.4, 1, -1]);
  assert.deepEqual(away.told, [{ title: 'cs-sim', body: 'Saved clip.mp4.', silent: true }]);
  for (const quiet of [setup({ focused: true }), setup({ quiet: true })]) { quiet.call('render-status', { done: 'Saved.' }); assert.deepEqual([quiet.told, quiet.bar], [[], [-1]]); }
});
test('only the video saved last is opened', async () => {
  const one = setup();
  assert.equal(await one.call('open-last-video'), true);
  assert.deepEqual(one.opened, ['C:/x/clip.mp4']);
  for (const other of [setup({ file: 'C:/x/run.exe' }), setup({ file: null, quiet: true }), setup({ file: 'C:/x/frame.png' })]) assert.equal(await other.call('open-last-video'), other.opened.length > 0);
  assert.equal(await one.call('open-last-video', null, false), false);
});
