import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { freeDisk, registerSetup } = require('../src/setup-ipc.cjs');
const MAPS = [{ code: 'de_mirage', id: 'local-mirage', name: 'Mirage' }, { code: 'de_dust2', id: 'local-dust2', name: 'Dust II' }];
const settle = ms => new Promise(resolve => setTimeout(resolve, ms ?? 5));

async function setup(t, { load, quiet = false, picked = null, packaged = false, parts = {} } = {}) {
  const documents = await mkdtemp(path.join(tmpdir(), 'cs-sim-setup-'));
  t.after(() => rm(documents, { recursive: true, force: true }));
  const game = path.join(documents, 'game folder');
  await mkdir(game);
  const handlers = new Map(), sent = [], calls = [], awake = [], made = [];
  const job = { state: { phase: 'idle', maps: {}, log: '' } };
  const given = {
    SETUP_MAPS: MAPS, findCs2: async options => { calls.push(['find', options]); return { ok: true, folder: game, buildId: '5' }; },
    checkCs2Folder: async (folder, options) => { calls.push(['check', folder, options]); return { ok: true, folder, buildId: '5' }; },
    toolsSize: folder => { calls.push(['tools', folder]); return 100; }, folderSize: async () => 4, prepareTools() {}, setupFreeBytes: maps => maps.length * 10, mapInstalled: async (_library, code) => code === 'de_mirage',
    NO_CS2: { ok: false, reason: 'no-cs2', message: 'Not installed.' }, createSteamSource: () => 'steam', setupNeeds() {}, setupSteps() {},
    steamBytes: maps => ({ download: maps.length * 1000 }), setupKeptBytes: maps => maps.length * 7,
    createSetupJob(options) {
      made.push(options);
      job.tell = next => { job.state = { ...job.state, ...next }; options.onState(job.state); };
      return { state: () => job.state, tidy: async () => { job.tidied = true; }, discard: async () => { calls.push(['discard']); }, outlook: async maps => ({ shared: true, kept: false, seconds: maps.length * 42, fetched: null, ...job.ahead }), cancel: async () => { calls.push(['cancel']); job.tell({ phase: 'cancelled' }); job.end?.(); },
        start: details => { calls.push(['start', details]); if (job.fails) return Promise.reject(new Error(job.fails)); job.tell({ phase: 'tools', log: 'C:\\x.log' }); return new Promise(resolve => { job.end = resolve; }); } };
    }, ...parts };
  const page = { isDestroyed: () => false, send: (channel, state) => sent.push([channel, state]) };
  const controls = registerSetup({ app: { isPackaged: packaged, getPath: () => documents }, ipcMain: { handle: (name, run) => handlers.set(name, run) },
    dialog: { showOpenDialog: async () => { calls.push(['dialog']); return { canceled: !picked, filePaths: picked ? [picked] : [] }; } }, shell: { openPath: async file => { calls.push(['open', file]); return ''; } },
    fromStudio: event => event.ok !== false, windowOf: () => ({}), scripts: 'C:\\app\\tools', node: 'node.exe', quiet, keepAwake: on => awake.push(on), load: load ?? (() => given) });
  const ask = (name, ...args) => handlers.get(name)({ sender: page }, ...args);
  return { ask, handlers, sent, calls, job, awake, game, documents, controls, made };
}
const onWindows = { skip: process.platform !== 'win32' && 'the set-up is for Windows' };

test('every request of another page is refused', async t => {
  const { handlers } = await setup(t);
  assert.deepEqual([...handlers.keys()].sort(), ['setup-cancel', 'setup-choose-folder', 'setup-discard', 'setup-find', 'setup-info', 'setup-open-log', 'setup-start', 'setup-state']);
  for (const run of handlers.values()) await assert.rejects(run({ ok: false, sender: {} }), /not available/);
});

test('an app without the set-up parts starts and offers nothing', async t => {
  const { ask, controls } = await setup(t, { load: () => { throw new Error('missing'); } });
  assert.deepEqual(await ask('setup-info'), { available: false, bytes: 0, freeBytes: 0, maps: [] });
  assert.equal((await ask('setup-state')).phase, 'idle');
  await assert.rejects(ask('setup-find'), /not available in this version/);
  await controls.stop();
});

test('the costs are those of the maps that are asked for', onWindows, async t => {
  const { ask, calls, documents, job } = await setup(t);
  const info = await ask('setup-info');
  assert.ok(job.tidied);
  assert.deepEqual(info.maps.map(row => row.installed), [true, false]);
  assert.deepEqual([info.wanted, info.bytes, info.freeBytes, info.seconds], [['de_dust2'], 100, 406, 42], 'the installed map costs nothing');
  assert.deepEqual(info.steam, { bytes: 1000, have: 0, raw: true, shared: true, freeBytes: 402, keptBytes: 337 });
  job.ahead = { fetched: { done: 300, total: 900 } };
  assert.deepEqual([(await ask('setup-info')).steam.bytes, (await ask('setup-info')).steam.have], [1000, 300]);
  job.ahead = { kept: true, fetched: null };
  assert.equal((await ask('setup-info')).steam.bytes, 0, 'fetched already');
  job.ahead = {};
  calls.splice(1);
  assert.ok(info.diskFree > 0);
  assert.deepEqual(calls, [['tools', path.join(documents, 'cs-sim', 'setup', 'tools')]]);
  // A map that was begun and not finished is not installed, whatever is there of it.
  await mkdir(path.join(documents, 'cs-sim', 'setup'), { recursive: true });
  await writeFile(path.join(documents, 'cs-sim', 'setup', 'done.json'), JSON.stringify({ steps: {}, maps: { de_mirage: 'building', de_dust2: 'done' } }));
  assert.deepEqual((await ask('setup-info')).maps.map(row => [row.unfinished, row.installed]), [[true, false], [false, false]]);
  // Unless the player has put a whole map of his own there since.
  const own = await setup(t, { parts: { madeBySetup: () => false } });
  await mkdir(path.join(own.documents, 'cs-sim', 'setup'), { recursive: true });
  await writeFile(path.join(own.documents, 'cs-sim', 'setup', 'done.json'), JSON.stringify({ maps: { de_mirage: 'building', de_dust2: 'building' } }));
  assert.deepEqual((await own.ask('setup-info')).maps.map(row => [row.unfinished, row.installed]), [[false, true], [true, false]]);
  const both = await ask('setup-info', ['de_mirage', 'de_dust2', 'de_other']);
  assert.deepEqual([both.freeBytes, both.seconds, both.steam.bytes], [416, 84, 2000]);
  assert.equal((await ask('setup-info', [])).freeBytes, 0);
});

test('only a folder found here, and known maps, can be started', onWindows, async t => {
  const { ask, calls, game, documents, sent, awake, job, made } = await setup(t);
  await assert.rejects(ask('setup-start', { folder: 'C:\\Windows', maps: ['de_mirage'] }), /Choose the Counter-Strike 2 folder again/);
  await assert.rejects(ask('setup-start', { maps: ['../x'] }), /at least one map/);
  await assert.rejects(ask('setup-start'), /at least one map/);
  assert.equal(calls.length, 0);
  assert.equal((await ask('setup-find')).folder, game);
  assert.deepEqual(await ask('setup-start', { folder: game.toUpperCase(), maps: ['de_dust2', 'de_mirage', 'x'] }), { ok: true });
  const [options] = made;
  assert.equal(options.library, path.join(documents, 'cs-sim'));
  assert.deepEqual([options.scripts, options.node, options.source], ['C:\\app\\tools', 'node.exe', 'steam']);
  assert.ok(calls.some(([name]) => name === 'check'), 'the folder is looked at again');
  assert.deepEqual(calls.at(-1), ['start', { game: game.toUpperCase(), buildId: '5', maps: ['de_mirage', 'de_dust2'] }], 'in the order of the list');
  assert.equal(sent.at(-1)[1].phase, 'tools');
  assert.equal(awake.at(-1), true);
  // A second press starts nothing.
  const before = calls.length;
  assert.deepEqual(await ask('setup-start', { maps: ['de_mirage'] }), { ok: true });
  assert.equal(calls.length, before);
  // A moving bar is sent a few times a second, a new step at once.
  sent.length = 0;
  for (let i = 1; i <= 50; i++) job.tell({ progress: i / 100 });
  assert.equal(sent.length, 0);
  job.tell({ label: 'Mirage: lighting' });
  assert.equal(sent.length, 1);
  job.tell({ progress: 0.9 });
  await settle(300);
  assert.equal(sent.at(-1)[1].progress, 0.9);
  await ask('setup-cancel');
  await settle();
  assert.equal(awake.at(-1), false);
  // Going on needs no folder.
  await ask('setup-start', { maps: ['de_mirage'] });
  assert.deepEqual(calls.at(-1)[1].game, game.toUpperCase());
});

test('a game that is not ready, and a job that cannot start, are told', onWindows, async t => {
  const lost = { ok: false, reason: 'updating', message: 'Steam is updating the game.' };
  const first = await setup(t, { parts: { findCs2: async () => lost } });
  assert.deepEqual(await first.ask('setup-start', { maps: ['de_mirage'] }), lost);
  assert.equal(first.made.length, 0);
  const second = await setup(t);
  second.job.fails = 'The drive is full.';
  t.mock.method(console, 'error', () => {});
  await second.ask('setup-start', { maps: ['de_mirage'] });
  assert.deepEqual([(await second.ask('setup-state')).phase, (await second.ask('setup-state')).message], ['failed', 'The drive is full.']);
});

test('the files come from Steam only when the page says so', onWindows, async t => {
  const { ask, calls, job } = await setup(t, { parts: { findCs2: async () => ({ ok: false, reason: 'no-cs2', message: 'x' }) } });
  assert.equal((await ask('setup-find')).ok, false);
  assert.equal((await ask('setup-start', { maps: ['de_mirage'] })).ok, false, 'without a game and without a word about Steam nothing begins');
  assert.equal(calls.some(([name]) => name === 'start'), false);
  assert.deepEqual(await ask('setup-start', { steam: true, maps: ['de_mirage'] }), { ok: true });
  assert.deepEqual(calls.at(-1), ['start', { maps: ['de_mirage'] }]);
  await ask('setup-discard');
  assert.notDeepEqual(calls.at(-1), ['discard'], 'not while it runs');
  job.tell({ phase: 'fetching' });
  await ask('setup-cancel');
  assert.deepEqual(calls.at(-1), ['cancel']);
  await settle();
  // Going on needs no second word.
  await ask('setup-start', { maps: ['de_mirage'] });
  assert.deepEqual(calls.at(-1), ['start', { maps: ['de_mirage'] }]);
  await ask('setup-cancel');
  await settle();
  await ask('setup-discard');
  assert.deepEqual(calls.at(-1), ['discard']);
});

test('while developing the installed game can be overlooked, in the packaged app not', onWindows, async t => {
  process.env.CSSIM_NO_CS2 = '1';
  t.after(() => { delete process.env.CSSIM_NO_CS2; });
  assert.equal((await (await setup(t)).ask('setup-find')).reason, 'no-cs2');
  assert.equal((await (await setup(t, { packaged: true })).ask('setup-find')).ok, true);
});

test('the folder window: a folder, none, and never in an automated check', onWindows, async t => {
  const none = await setup(t);
  assert.equal(await none.ask('setup-choose-folder'), null);
  const picked = await setup(t, { picked: 'E:\\Steam' });
  assert.equal((await picked.ask('setup-choose-folder')).folder, 'E:\\Steam');
  assert.deepEqual(await picked.ask('setup-start', { folder: 'E:\\Steam', maps: ['de_mirage'] }), { ok: true });
  await picked.ask('setup-open-log');
  assert.deepEqual(picked.calls.at(-1), ['open', 'C:\\x.log']);
  const quiet = await setup(t, { quiet: true, picked: 'E:\\Steam' });
  assert.equal(await quiet.ask('setup-choose-folder'), null);
  assert.equal(quiet.calls.length, 0);
});

test('quitting stops the job', onWindows, async t => {
  const { ask, calls, controls, sent } = await setup(t);
  await controls.stop();
  assert.equal(calls.length, 0);
  await ask('setup-start', { maps: ['de_mirage'] });
  const before = sent.length;
  await controls.stop();
  assert.deepEqual(calls.at(-1), ['cancel']);
  assert.equal(sent.length, before, 'the window is gone by then');
});

test('free space is known for a folder that is not there yet', async t => {
  assert.ok(await freeDisk(path.join(tmpdir(), 'no', 'such', 'folder')) > 0);
});
