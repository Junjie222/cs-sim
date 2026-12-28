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
      return { state: () => job.state, tidy: async () => { job.tidied = true; }, discard: async () => { calls.push(['discard']); }, hold: on => { calls.push(['hold', on]); }, add: async (slots, maps = []) => { calls.push(['add', slots, ...maps.length ? [maps] : []]); return !job.late; },
        outlook: async (maps, guns = []) => ({ shared: guns.length === 0, kept: false, seconds: maps.length * 42 + guns.length * 25, fetched: null, ...job.ahead }), cancel: async () => { calls.push(['cancel']); job.tell({ phase: 'cancelled' }); job.end?.(); },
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
  assert.deepEqual([...handlers.keys()].sort(), ['setup-cancel', 'setup-choose-folder', 'setup-discard', 'setup-find', 'setup-info', 'setup-open-log', 'setup-playing', 'setup-start', 'setup-state']);
  for (const run of handlers.values()) await assert.rejects(run({ ok: false, sender: {} }), /not available/);
});

test('an app without the set-up parts starts and offers nothing', async t => {
  const { ask, controls } = await setup(t, { load: () => { throw new Error('missing'); } });
  assert.deepEqual(await ask('setup-info'), { available: false, bytes: 0, freeBytes: 0, maps: [], weapons: [] });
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
  assert.deepEqual(info.steam, { bytes: 1000, have: 0, raw: true, other: false, shared: true, freeBytes: 402, keptBytes: 337 });
  job.ahead = { fetched: { done: 300, total: 900 } };
  assert.deepEqual([(await ask('setup-info')).steam.bytes, (await ask('setup-info')).steam.have], [1000, 300]);
  job.ahead = { kept: true, fetched: null };
  assert.equal((await ask('setup-info')).steam.bytes, 0, 'fetched already');
  job.ahead = { own: false };
  assert.deepEqual([(await ask('setup-info')).steam.other, (await ask('setup-info')).steam.freeBytes], [true, 406], 'what was fetched for another map saves no room');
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

test('without a choice only the first missing map is counted, and maps the game does not have are named', onWindows, async t => {
  const more = [...MAPS, { code: 'de_nuke', id: 'local-nuke', name: 'Nuke' }, { code: 'de_train', id: 'local-train', name: 'Train' }];
  const { ask, game } = await setup(t, { parts: { SETUP_MAPS: more } });
  assert.deepEqual((await ask('setup-info')).wanted, ['de_dust2']);
  const begun = await setup(t, { parts: { SETUP_MAPS: more, madeBySetup: () => true } });
  await mkdir(path.join(begun.documents, 'cs-sim', 'setup'), { recursive: true });
  await writeFile(path.join(begun.documents, 'cs-sim', 'setup', 'done.json'), JSON.stringify({ maps: { de_nuke: 'building' } }));
  assert.deepEqual((await begun.ask('setup-info')).wanted, ['de_nuke'], 'one that was begun comes first');
  await mkdir(path.join(game, 'game', 'csgo', 'maps'), { recursive: true });
  for (const code of ['de_mirage', 'de_dust2', 'de_nuke']) await writeFile(path.join(game, 'game', 'csgo', 'maps', `${code}.vpk`), 'x');
  assert.deepEqual((await ask('setup-find')).absent, ['de_train']);
  assert.equal((await (await setup(t, { parts: { findCs2: async () => ({ ok: false, reason: 'no-cs2', message: 'x' }) } })).ask('setup-find')).absent, undefined);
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
  assert.deepEqual(await ask('setup-start', { maps: ['de_mirage'] }), { ok: true });
  assert.equal(calls.filter(([name]) => name === 'start').length, 1);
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

const GUNS = [{ slot: 53, name: 'Galil AR', kind: 'gun', download: 55, size: 78 }, { slot: 75, name: 'Flip Knife', kind: 'knife', download: 7, size: 14 }, { slot: 46, name: 'Five-SeveN', kind: 'gun', download: 52, size: 75 }];
const withGuns = (more = {}) => ({ LATER_WEAPONS: GUNS, takesWeapons: () => true, laterInstalled: () => [46], madeBySetup: () => true, setupFreeBytes: (maps, { weapons = [] }) => maps.length * 10 + weapons.length * 3,
  steamBytes: (maps, { weapons = [] }) => ({ download: maps.length * 1000 + weapons.length * 50 }), setupKeptBytes: (maps, { weapons = [] }) => maps.length * 7 + weapons.length * 2, ...more });

test('several maps are counted one after the other, those that waited are begun, and more can join a job that runs', onWindows, async t => {
  const { ask, calls, job, documents } = await setup(t, { parts: { mapCosts: code => ({ download: 5, size: 6, seconds: code === 'de_dust2' ? 70 : 30 }) } });
  assert.deepEqual((await ask('setup-info')).maps.map(({ download, size, seconds }) => [download, size, seconds]), [[5, 6, 30], [5, 6, 70]]);
  job.ahead = { kept: true, rest: ['de_dust2'] };
  assert.equal((await ask('setup-info', ['de_mirage', 'de_dust2'])).steam.bytes, 1000, 'the files of the first are here');
  job.ahead = {};
  await mkdir(path.join(documents, 'cs-sim', 'setup'), { recursive: true });
  await writeFile(path.join(documents, 'cs-sim', 'setup', 'done.json'), JSON.stringify({ maps: { de_mirage: 'done' }, waiting: ['de_mirage', 'de_dust2'] }));
  assert.deepEqual((await ask('setup-info')).maps.map(row => row.unfinished), [false, true]);
  await ask('setup-start', { steam: true, maps: ['de_mirage'] });
  const { seconds, steam } = await ask('setup-info', ['de_dust2']);
  assert.deepEqual([seconds, steam.shared], [70, false], 'the running job makes what all maps share');
  await ask('setup-start', { maps: ['de_dust2'] });
  assert.deepEqual(calls.at(-1), ['add', [], ['de_dust2']]);
  await ask('setup-cancel');
});

test('the weapons that can be added are listed, with what the ticked ones take', onWindows, async t => {
  const { ask, documents } = await setup(t, { parts: withGuns() });
  await mkdir(path.join(documents, 'cs-sim', 'setup'), { recursive: true });
  await writeFile(path.join(documents, 'cs-sim', 'setup', 'done.json'), JSON.stringify({ weapons: [75, 46] }));
  const info = await ask('setup-info', [], [53, 75, 46, 999]);
  assert.deepEqual(info.weapons.map(row => [row.slot, row.installed, row.unfinished]), [[53, false, false], [75, false, true], [46, true, false]], 'begun and not made is unfinished');
  assert.deepEqual([info.wanted, info.guns, info.seconds, info.steam.bytes, info.freeBytes], [[], [53, 75], 50, 100, 402], 'the one that is there costs nothing');
  assert.deepEqual(info.maps.map(row => row.takes), [true, false], 'only into maps that are there');
  assert.equal((await ask('setup-info', [])).steam, null);
});

test('a library without the weapons of the set-up is offered none, and gets none', onWindows, async t => {
  const { ask, calls } = await setup(t, { parts: withGuns({ takesWeapons: () => false, laterInstalled: () => assert.fail('nothing to look at'), madeBySetup: () => false }) });
  const info = await ask('setup-info', [], [53]);
  assert.deepEqual([info.weapons, info.steam, info.maps.map(row => row.takes)], [[], null, [false, false]]);
  await assert.rejects(ask('setup-start', { steam: true, weapons: [53] }), /Set up a map first/);
  assert.equal(calls.some(([name]) => name === 'start'), false);
});

test('weapons are started like maps, and join a job that runs', onWindows, async t => {
  const { ask, calls, job, awake } = await setup(t, { parts: withGuns() });
  await assert.rejects(ask('setup-start', { steam: true, weapons: ['53', 999] }), /at least one map or weapon/);
  await ask('setup-playing', true);
  assert.equal(calls.some(([name]) => name === 'hold'), false, 'there is no job to tell yet');
  assert.deepEqual(await ask('setup-start', { steam: true, weapons: [75, 53] }), { ok: true });
  assert.deepEqual(calls.filter(([name]) => name !== 'tools'), [['hold', true], ['start', { maps: [], weapons: [53, 75] }]], 'a job that is made later knows that a map is open');
  await ask('setup-playing', 'yes');
  assert.deepEqual(calls.at(-1), ['hold', false]);
  await ask('setup-start', { weapons: [46] });
  assert.deepEqual(calls.at(-1), ['add', [46]]);
  job.tell({ held: true });
  assert.equal(awake.at(-1), false, 'nothing is done while it waits, so the computer may sleep');
  job.tell({ held: false });
  assert.equal(awake.at(-1), true);
  // The job ended in the moment the player pressed.
  job.late = true;
  await ask('setup-start', { weapons: [46] });
  assert.deepEqual(calls.at(-1), ['start', { maps: [], weapons: [46] }]);
});

test('what was not tried from start to finish is neither listed nor started, except while developing', onWindows, async t => {
  const parts = { ...withGuns(), OFFERED_MAPS: MAPS.slice(0, 1), OFFERED_WEAPONS: GUNS.slice(1, 2) };
  const seen = async ({ ask }) => { const { maps, weapons } = await ask('setup-info', [], []); return [maps.length, weapons.length]; };
  const user = await setup(t, { parts });
  assert.deepEqual(await seen(user), [1, 1]);
  await assert.rejects(user.ask('setup-start', { steam: true, maps: ['de_dust2'], weapons: [53] }), /at least one map or weapon/);
  process.env.CSSIM_SETUP_ALL = '1';
  t.after(() => { delete process.env.CSSIM_SETUP_ALL; });
  assert.deepEqual(await seen(await setup(t, { parts })), [2, 3]);
  assert.deepEqual(await seen(await setup(t, { parts, packaged: true })), [1, 1], 'not in the packaged app');
});
