import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createSetupJob, knownFailure } = require('../src/setup-job.cjs');
const { SetupError } = require('../src/setup-tools.cjs');
const onWindows = { skip: process.platform !== 'win32' && 'the set-up runs on Windows' };
const GB = 1024 ** 3;

/** A library, a game and scripts in scratch folders, with steps like the real ones: shared, then two maps. */
async function computer(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'cs-sim-job-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const at = (...parts) => path.join(root, ...parts);
  const library = at('Documents ü', 'cs-sim'), scripts = at('tools'), game = at('game folder');
  await mkdir(path.join(game, 'game', 'csgo', 'maps'), { recursive: true });
  await mkdir(scripts, { recursive: true });
  await writeFile(path.join(scripts, 'pack.py'), 'one');
  for (const name of ['pak01_dir.vpk', 'maps/de_mirage.vpk', 'maps/de_dust2.vpk']) await writeFile(path.join(game, 'game', 'csgo', name), name);
  const map = (code, name) => ({ code, name });
  const steps = ({ library: to, work, maps }) => {
    const step = (id, label, of, file, more = {}) => ({ id, label, map: of, weight: 10, freeBytes: 0, heavy: false, commands: [{ program: 'python', args: [id, file] }], outputs: [file], ...more });
    return [step('weapons', 'Weapons', null, path.join(work, 'weapons.glb')),
      ...[map('de_mirage', 'Mirage'), map('de_dust2', 'Dust II')].filter(({ code }) => maps.includes(code)).flatMap(({ code, name }) => [
        step(`${code}-export`, `${name}: export`, code, path.join(work, `${code}-export`, 'world.glb')),
        step(`${code}-light`, `${name}: lighting`, code, path.join(work, `${code}-light.png`)),
        step(`${code}-install`, `${name}: install`, code, path.join(to, 'maps', code, 'scene.glb'), { cleanup: [path.join(work, `${code}-export`)] })])];
  };
  return { root, at, library, scripts, game, steps };
}

/** Programs that only write their file: [id, file] are the arguments. `act` may do something else for an id. */
function programs(act = {}) {
  const ran = [];
  const spawn = (program, args, options) => {
    const child = Object.assign(new EventEmitter(), { pid: undefined, stdout: options.stdio[1] === 'pipe' ? new PassThrough() : null, stderr: new PassThrough(), kill() {} });
    ran.push({ program, args, options });
    const end = code => { child.stdout?.end(); child.stderr.end(); setImmediate(() => { child.emit('exit', code, null); child.emit('close', code, null); }); };
    setImmediate(async () => {
      const other = act[args[0]];
      if (other) { const code = await other({ child, args, options }); if (code !== undefined) return end(code); }
      await mkdir(path.dirname(args[1]), { recursive: true });
      await writeFile(args[1], `made by ${args[0]}`);
      end(0);
    });
    return child;
  };
  return { spawn, ran, ids: () => ran.map(({ args }) => args[0]) };
}

function job(pc, tools, more = {}) {
  const states = [];
  const made = createSetupJob({ library: pc.library, scripts: pc.scripts, node: process.execPath, steps: pc.steps, spawn: tools?.spawn, toolsBytes: () => 0, diskFree: async () => 100 * GB,
    installed: async (library, code) => existsSync(path.join(library, 'maps', code, 'scene.glb')), ours: () => true, blocking: () => null,
    prepareTools: async ({ folder }) => ({ python: path.join(folder, 'python.exe'), s2v: path.join(folder, 's2v.exe'), addon: folder, ffmpeg: path.join(folder, 'ff', 'ffmpeg.exe') }),
    onState: state => states.push(state), ...more });
  return { ...made, states };
}
const BOTH = ['de_mirage', 'de_dust2'];
const ALL = ['weapons', ...BOTH.flatMap(code => ['export', 'light', 'install'].map(name => `${code}-${name}`))];

test('the steps run in order, and the state tells how far it is', async t => {
  const pc = await computer(t), tools = programs(), setup = job(pc, tools);
  assert.deepEqual(setup.state(), { phase: 'idle', map: null, label: '', progress: 0, secondsLeft: null, message: '', reason: '', log: '', steam: false, bytes: null, raw: false, held: false, extras: false, maps: {}, weapons: {} });
  const last = await setup.start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.equal(last.phase, 'done');
  assert.equal(last.progress, 1);
  assert.deepEqual(last.maps, { de_mirage: 'done', de_dust2: 'done' });
  assert.deepEqual(tools.ids(), ALL);
  assert.ok(setup.states.every((state, index) => state.progress >= (setup.states[index - 1]?.progress ?? 0) && state.progress <= 1));
  assert.deepEqual([...new Set(setup.states.map(state => state.phase))], ['tools', 'building', 'done']);
  const middle = setup.states.find(state => state.label === 'Dust II: export');
  assert.deepEqual([middle.map, middle.maps], ['de_dust2', { de_mirage: 'done', de_dust2: 'building' }]);
  assert.ok(middle.secondsLeft > 5 && middle.secondsLeft < 40);
  const log = await readFile(last.log, 'utf8');
  assert.match(log, /de_mirage-light: finished in/);
  assert.ok(!existsSync(path.join(pc.library, 'setup', 'lock.json')));
  assert.ok(!existsSync(path.join(pc.library, 'setup', 'work', 'de_mirage-export')));
});

test('programs start without a shell or a window, in the work folder, with a clean environment', async t => {
  const pc = await computer(t), tools = programs();
  const steps = ({ work }) => [{ id: 'a', label: 'A', map: 'de_mirage', weight: 1, outputs: [path.join(work, 'a'), path.join(work, 'sub', 'b')], commands: [
    { program: 'python', args: ['one', path.join(work, 'a')], env: { path: 'mine' } }, { program: 'node', args: ['two', path.join(work, 'a')] },
    { program: 's2v', args: ['three', path.join(work, 'a')], stdout: path.join(work, 'sub', 'b'), cwd: path.join(work, 'deep', 'er') }] }];
  Object.assign(process.env, { PYTHONHOME: 'C:\\somewhere', CSSIM_LIBRARY: 'C:\\elsewhere', CSSIM_GAME_FILES: 'C:\\elsewhere' });
  t.after(() => { for (const name of ['PYTHONHOME', 'CSSIM_LIBRARY', 'CSSIM_GAME_FILES']) delete process.env[name]; });
  const setup = job(pc, tools, { steps });
  // The file for the output is opened, but these programs write nothing to it.
  assert.equal((await setup.start({ game: pc.game, buildId: '1', maps: ['de_mirage'] })).phase, 'failed');
  const [python, node, s2v] = tools.ran;
  const work = path.join(pc.library, 'setup', 'work');
  for (const { options } of tools.ran) {
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    for (const name of ['PYTHONHOME', 'CSSIM_LIBRARY', 'CSSIM_GAME_FILES']) assert.equal(options.env[name], undefined, name);
    assert.equal(options.env.TEMP, path.join(work, 'temp'));
  }
  assert.equal(python.options.cwd, work);
  assert.deepEqual(Object.entries(python.options.env).filter(([name]) => /^path$/i.test(name)), [['path', 'mine']]);
  assert.ok(node.options.env.PATH.startsWith(path.join(pc.library, 'setup', 'tools', 'ff')));
  assert.equal(node.program, process.execPath);
  assert.equal(node.options.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(python.options.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(s2v.options.cwd, path.join(work, 'deep', 'er'));
  assert.equal(typeof s2v.options.stdio[1], 'number');
});

test('after a failure the next start goes on with the step that failed', async t => {
  const pc = await computer(t);
  const first = job(pc, programs({ 'de_mirage-light': () => 1 }));
  const failed = await first.start({ game: pc.game, buildId: '1', maps: ONE });
  assert.equal(failed.phase, 'failed');
  assert.match(failed.message, /^"Mirage: lighting" did not work\./);
  const tools = programs();
  // The portable app unpacks its scripts somewhere else each time.
  const moved = pc.at('other place');
  await mkdir(moved);
  await writeFile(path.join(moved, 'pack.py'), 'one');
  const steps = folders => pc.steps(folders).map(step => ({ ...step, commands: [{ ...step.commands[0], args: [...step.commands[0].args, path.join(folders.scripts, 'pack.py')] }] }));
  await job(pc, programs({ 'de_mirage-light': () => 1 }), { steps }).start({ game: pc.game, buildId: '1', maps: ONE });
  assert.equal((await job(pc, tools, { scripts: moved, steps }).start({ game: pc.game, buildId: '1', maps: BOTH })).phase, 'done');
  assert.deepEqual(tools.ids(), ALL.slice(2));
  // Everything is there: nothing runs, not even the tools are asked for.
  const again = programs();
  assert.equal((await job(pc, again, { prepareTools: () => assert.fail('no tools are needed') }).start({ game: pc.game, buildId: '1', maps: BOTH })).phase, 'done');
  assert.deepEqual(again.ids(), []);
});

test('a finished step counts only for the same game build, the same scripts and with its files', async t => {
  const stop = { 'de_dust2-light': () => 1 };
  const second = async (change, build = '1') => {
    const pc = await computer(t);
    await job(pc, programs(stop)).start({ game: pc.game, buildId: '1', maps: BOTH });
    await change(pc);
    const tools = programs();
    assert.equal((await job(pc, tools).start({ game: pc.game, buildId: build, maps: BOTH })).phase, 'done');
    return tools.ids();
  };
  const work = (pc, name) => path.join(pc.library, 'setup', 'work', name);
  assert.deepEqual(await second(() => {}), ALL.slice(5));
  assert.deepEqual(await second(() => {}, '2'), ['weapons', ...ALL.slice(4)]);
  assert.deepEqual(await second(pc => writeFile(path.join(pc.scripts, 'pack.py'), 'two')), ['weapons', ...ALL.slice(4)]);
  assert.deepEqual(await second(pc => writeFile(work(pc, 'de_dust2-export/world.glb'), '')), ALL.slice(4));
  assert.deepEqual(await second(pc => writeFile(path.join(pc.library, 'setup', 'done.json'), '{ broken')), ['weapons', ...ALL.slice(4)]);
  // Mirage is gone from the library. Its export was cleaned away and is needed again, its lighting is still there, and Dust II goes on.
  assert.deepEqual(await second(pc => rm(path.join(pc.library, 'maps', 'de_mirage'), { recursive: true })), ['de_mirage-export', 'de_mirage-install', ...ALL.slice(5)]);
});

test('a finished map does not make the shared steps run again for the next one', async t => {
  const pc = await computer(t), marks = [], order = ['check', 'weapons', 'tidy', ...ALL.slice(1)];
  // The first step looks at the files of the maps that are asked for, so it changes with them.
  const steps = folders => [{ id: 'check', label: 'Check', map: null, weight: 1, commands: [{ program: 'python', args: ['check', path.join(folders.work, 'check'), ...folders.maps] }], outputs: [path.join(folders.work, 'check')] },
    ...pc.steps(folders).map(step => step.id === 'weapons' ? { ...step, outputs: [path.join(folders.work, 'shared', 'weapons.glb')], commands: [{ program: 'python', args: ['weapons', path.join(folders.work, 'shared', 'weapons.glb')] }] } : step),
    { id: 'tidy', label: 'Tidy', map: null, weight: 1, commands: [{ program: 'python', args: ['tidy', path.join(folders.work, 'tidy')] }], outputs: [path.join(folders.work, 'tidy')], cleanup: [path.join(folders.work, 'shared')] }].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  await job(pc, programs({ 'de_dust2-light': () => 1 }), { steps }).start({ game: pc.game, buildId: '1', maps: BOTH });
  const tools = programs();
  assert.equal((await job(pc, tools, { steps, onState: state => marks.push(state) }).start({ game: pc.game, buildId: '1', maps: BOTH })).phase, 'done');
  assert.deepEqual(tools.ids(), ALL.slice(5));
  assert.deepEqual(marks.at(-1).maps, { de_mirage: 'done', de_dust2: 'done' });
});

test('a step that clears away the files of the next one makes that one run again', async t => {
  const pc = await computer(t);
  await job(pc, programs({ 'de_dust2-install': () => 1 })).start({ game: pc.game, buildId: '1', maps: BOTH });
  const work = path.join(pc.library, 'setup', 'work');
  await rm(path.join(work, 'de_dust2-export'), { recursive: true });
  const tools = programs({ 'de_dust2-export': async () => { await rm(path.join(work, 'de_dust2-light.png')); } });
  assert.equal((await job(pc, tools).start({ game: pc.game, buildId: '1', maps: BOTH })).phase, 'done');
  assert.deepEqual(tools.ids(), ALL.slice(4));
});

test('a map that is installed already is left alone', async t => {
  const pc = await computer(t), tools = programs();
  const scene = path.join(pc.library, 'maps', 'de_mirage', 'scene.glb');
  await mkdir(path.dirname(scene), { recursive: true });
  await writeFile(scene, 'the player made this');
  const asked = [];
  const setup = job(pc, tools, { freeBytes: maps => { asked.push(maps); return 0; } });
  const last = await setup.start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.deepEqual(last.maps, { de_mirage: 'done', de_dust2: 'done' });
  assert.deepEqual(asked, [['de_dust2']]);
  assert.deepEqual(tools.ids(), ['weapons', ...ALL.slice(4)]);
  assert.equal(await readFile(scene, 'utf8'), 'the player made this');
});

test('a map this set-up began and did not finish is finished, although it looks installed', async t => {
  const pc = await computer(t);
  const steps = folders => [...pc.steps(folders), { id: 'de_mirage-ladders', label: 'Mirage: ladders', map: 'de_mirage', weight: 1, commands: [{ program: 'python', args: ['ladders', path.join(folders.work, 'ladders')] }], outputs: [path.join(folders.work, 'ladders')] }];
  const maps = ['de_mirage'];
  assert.equal((await job(pc, programs({ ladders: () => 1 }), { steps }).start({ game: pc.game, buildId: '1', maps })).phase, 'failed');
  const tools = programs();
  assert.equal((await job(pc, tools, { steps }).start({ game: pc.game, buildId: '1', maps })).phase, 'done');
  assert.deepEqual(tools.ids(), ['ladders']);
});

test('a whole map the player installed while a set-up was unfinished is left alone', async t => {
  const pc = await computer(t);
  assert.equal((await job(pc, programs({ 'de_dust2-light': () => 1 })).start({ game: pc.game, buildId: '1', maps: BOTH })).phase, 'failed');
  const scene = path.join(pc.library, 'maps', 'de_dust2', 'scene.glb');
  await mkdir(path.dirname(scene), { recursive: true });
  await writeFile(scene, 'the player made this');
  const tools = programs();
  assert.deepEqual((await job(pc, tools, { ours: () => false }).start({ game: pc.game, buildId: '1', maps: BOTH })).maps, { de_mirage: 'done', de_dust2: 'done' });
  assert.deepEqual(tools.ids(), []);
  assert.equal(await readFile(scene, 'utf8'), 'the player made this');
  assert.equal(JSON.parse(await readFile(path.join(pc.library, 'setup', 'done.json'), 'utf8')).maps.de_dust2, 'done');
});

test('a folder that is in the way, or a library in the game folder, is told before anything is made', async t => {
  const pc = await computer(t), tools = programs(), nothing = { prepareTools: () => assert.fail('nothing is downloaded') };
  const folder = path.join(pc.library, 'maps', 'de_dust2');
  const last = await job(pc, tools, { ...nothing, blocking: (_library, code) => code === 'de_dust2' ? folder : null }).start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.equal(last.message, `There is already something in this folder, but it is not a complete map: ${folder}. Move the folder somewhere else, then try again.`);
  const inGame = await job({ ...pc, library: path.join(pc.game, 'mine') }, tools, nothing).start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.match(inGame.message, /^The maps cannot be saved inside the game folder/);
  assert.ok(!existsSync(path.join(pc.game, 'mine')));
  assert.deepEqual(tools.ids(), []);
});

test('too little disk space stops it before anything is downloaded', async t => {
  const pc = await computer(t);
  const setup = job(pc, programs(), { diskFree: async () => 5 * GB, freeBytes: () => 12 * GB, prepareTools: () => assert.fail('nothing is downloaded') });
  const last = await setup.start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.equal(last.phase, 'failed');
  assert.match(last.message, /^This needs 12 GB of free space on drive [A-Z]:, but only 5 GB are free\. Make some room, then try again\.$/);
  let free = 20 * GB;
  const steps = folders => pc.steps(folders).map(step => ({ ...step, freeBytes: 2 * GB }));
  const later = job(pc, programs({ weapons: () => { free = GB; } }), { steps, diskFree: async () => free });
  assert.match((await later.start({ game: pc.game, buildId: '1', maps: BOTH })).message, /^"Mirage: export" needs 2 GB of free space, but only 1 GB are free\./);
  // What an earlier step wrote is part of what the next one was measured with.
  const next = await computer(t);
  let room = 2 * GB;
  const fills = programs({ weapons: async ({ args }) => { await mkdir(path.dirname(args[1]), { recursive: true }); await writeFile(args[1], Buffer.alloc(1 << 20)); room -= 1 << 20; return 0; } });
  assert.equal((await job(next, fills, { steps: folders => next.steps(folders).slice(0, 2).map(step => ({ ...step, freeBytes: 2 * GB })), diskFree: async () => room })
    .start({ game: next.game, buildId: '1', maps: BOTH })).phase, 'done');
});

test('known failures become plain sentences', async t => {
  const fail = (text, code = 1) => ({ child }) => { child.stderr.write(text); return code; };
  const message = async (act, more) => {
    const pc = await computer(t);
    return (await job(pc, programs({ weapons: act }), more).start({ game: pc.game, buildId: '1', maps: BOTH })).message;
  };
  assert.equal(await message(fail("Unhandled exception. System.IO.FileNotFoundException: Could not find file 'C:\\g\\csgo\\pak01_123.vpk'.")),
    'pak01_123.vpk is missing. In Steam: right-click Counter-Strike 2, Properties, Installed Files, Verify integrity.');
  assert.match(await message(fail('numpy._core._exceptions._ArrayMemoryError: Unable to allocate 2 GiB')), /ran out of memory/);
  assert.match(await message(fail('OSError: [Errno 28] No space left on device')), /^Drive [A-Z]: is full\./);
  assert.match(await message(() => { throw new Error('unused'); }, { spawn: () => { throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }); } }), /^Python could not be used\. A virus scanner may have blocked it\./);
  assert.match(await message(({ child }) => { child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })); return new Promise(() => {}); }), /^Python could not be used\./);
  assert.match(await message(undefined, { prepareTools: async () => { throw new SetupError('Check the internet connection.'); } }), /^Check the internet connection\.$/);
  // Only a mention of an archive is no missing archive, and what Python says stays in the log.
  const other = await message(fail('Traceback: KeyError reading pak01_001.vpk'));
  assert.match(other, /^"Weapons" did not work\./);
  assert.doesNotMatch(other, /KeyError|!/);
});

test('several missing archives are listed, or the text of the step is used', () => {
  assert.match(knownFailure('pak01_007.vpk, pak01_003.vpk are missing.', 1), /^pak01_003\.vpk and pak01_007\.vpk are missing\. In Steam/);
  assert.match(knownFailure('pak01_001.vpk pak01_002.vpk pak01_003.vpk pak01_004.vpk pak01_005.vpk are missing', 1), /^pak01_001\.vpk, pak01_002\.vpk, pak01_003\.vpk and 2 more are missing/);
  assert.equal(knownFailure('pak01_007.vpk is missing', 1, { missing: 'My words.' }), 'My words.');
  assert.match(knownFailure('', 0xc000012d | 0), /ran out of memory/);
  assert.equal(knownFailure('something else', 1), null);
  assert.equal(knownFailure('noise\nC:\\Müller\\maps\\de_mirage is in use. Leave the map in cs-sim, then try again.\r\n', 1), 'C:\\Müller\\maps\\de_mirage is in use. Leave the map in cs-sim, then try again.');
});

test('a command that may fail does not stop the step, a missing file does', async t => {
  const pc = await computer(t);
  const steps = ({ work }) => [{ id: 'a', label: 'A', map: 'de_mirage', weight: 1, outputs: [path.join(work, 'a')], commands: [
    { program: 'python', args: ['skippable', 'x'], allowFail: true }, { program: 'python', args: ['a', path.join(work, 'a')] }] }];
  const maps = ['de_mirage'];
  assert.equal((await job(pc, programs({ skippable: () => 3 }), { steps }).start({ game: pc.game, buildId: '1', maps })).phase, 'done');
  // Left out is left out for good, so not when only the disk or the memory was full.
  for (const [text, message] of [['OSError: [Errno 28] No space left on device', /is full/], ['MemoryError', /out of memory/]]) {
    const next = await computer(t);
    assert.match((await job(next, programs({ skippable: ({ child }) => { child.stderr.write(text); return 1; } }), { steps }).start({ game: next.game, buildId: '1', maps })).message, message);
  }
  const other = await computer(t);
  assert.equal((await job(other, programs({ 'de_mirage-light': () => 0 })).start({ game: other.game, buildId: '1', maps })).phase, 'failed');
});

test('a game that Steam updates in between stops the job', async t => {
  const pc = await computer(t);
  const update = () => writeFile(path.join(pc.game, 'game', 'csgo', 'pak01_dir.vpk'), 'a newer one');
  const last = await job(pc, programs({ weapons: update })).start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.match(last.message, /^Counter-Strike 2 was updated in the meantime\. Try again/);
  const gone = await computer(t);
  const lost = await job(gone, programs({ weapons: () => rm(gone.game, { recursive: true }) })).start({ game: gone.game, buildId: '1', maps: BOTH });
  assert.match(lost.message, /cannot be reached any more/);
});

test('only one job runs at a time, and a lock from a crash does not block', async t => {
  const pc = await computer(t), lock = path.join(pc.library, 'setup', 'lock.json');
  let open;
  const held = new Promise(resolve => { open = resolve; });
  const reached = {};
  reached.promise = new Promise(resolve => { reached.resolve = resolve; });
  const setup = job(pc, programs({ weapons: async () => { reached.resolve(); await held; } }));
  const running = setup.start({ game: pc.game, buildId: '1', maps: BOTH });
  await assert.rejects(setup.start({ game: pc.game, buildId: '1', maps: BOTH }), /being made already/);
  await reached.promise;
  assert.deepEqual(JSON.parse(await readFile(lock, 'utf8')), { pid: process.pid });
  open();
  assert.equal((await running).phase, 'done');
  // Another window: a process that is alive and renewed its lock just now.
  const next = await computer(t), other = path.join(next.library, 'setup', 'lock.json');
  await mkdir(path.dirname(other), { recursive: true });
  await writeFile(other, JSON.stringify({ pid: process.ppid }));
  assert.match((await job(next, programs()).start({ game: next.game, buildId: '1', maps: BOTH })).message, /^Another cs-sim window is already setting up maps\./);
  assert.ok(existsSync(other), 'the lock of the other window stays');
  // The same number, but nobody renewed the lock: Windows gave the number to another program.
  const old = new Date(Date.now() - 5 * 60000);
  await utimes(other, old, old);
  assert.equal((await job(next, programs()).start({ game: next.game, buildId: '1', maps: BOTH })).phase, 'done');
  // A program that is gone.
  const dead = await computer(t), left = path.join(dead.library, 'setup', 'lock.json');
  await mkdir(path.dirname(left), { recursive: true });
  await writeFile(left, JSON.stringify({ pid: 4194300 }));
  assert.equal((await job(dead, programs()).start({ game: dead.game, buildId: '1', maps: BOTH })).phase, 'done');
});

test('stopping while the tools are downloaded', async t => {
  const pc = await computer(t);
  const setup = job(pc, programs(), { toolsBytes: () => 1e6, prepareTools: ({ signal, onProgress }) => new Promise((_resolve, reject) => {
    onProgress({ file: 'Python', done: 5e5, total: 1e6, doing: 'downloading' });
    signal.addEventListener('abort', () => reject(signal.reason));
    setImmediate(() => setup.cancel());
  }) });
  const last = await setup.start({ game: pc.game, buildId: '1', maps: BOTH });
  assert.equal(last.phase, 'cancelled');
  assert.equal(last.message, 'Stopped. The next start goes on from here.');
  assert.ok(last.progress > 0 && last.progress < 0.5);
  assert.ok(setup.states.some(state => state.label === 'Downloading the tools'));
  await setup.cancel();
});

/** A real program that starts another one. Both write their number and would run for a minute. */
async function family(pc) {
  const pids = pc.at('pids');
  await mkdir(pids);
  const stay = name => `require('fs').writeFileSync(require('path').join(${JSON.stringify(pids)}, '${name}'), String(process.pid)); setTimeout(() => {}, 60000);`;
  const parent = pc.at('parent.cjs');
  await writeFile(pc.at('child.cjs'), stay('child'));
  await writeFile(parent, `require('child_process').spawn(process.execPath, [${JSON.stringify(pc.at('child.cjs'))}], { stdio: 'inherit' }); ${stay('parent')}`);
  const steps = ({ work }) => [{ id: 'long', label: 'Long', map: 'de_mirage', weight: 60, commands: [{ program: 'node', args: [parent] }], outputs: [path.join(work, 'never')] }];
  const number = async name => { for (;;) { const text = await readFile(path.join(pids, name), 'utf8').catch(() => ''); if (text) return Number(text); await new Promise(resolve => setTimeout(resolve, 20)); } };
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return { steps, both: async () => [await number('parent'), await number('child')], alive,
    gone: async pid => { for (let turn = 0; turn < 100 && alive(pid); turn++) await new Promise(resolve => setTimeout(resolve, 20)); return !alive(pid); } };
}

test('stopping ends a real program and what it started', onWindows, async t => {
  const pc = await computer(t), real = await family(pc), setup = job(pc, null, { steps: real.steps, tick: 20 });
  const running = setup.start({ game: pc.game, buildId: '1', maps: ['de_mirage'] });
  const pids = await real.both();
  assert.ok(pids.every(real.alive));
  await setup.cancel();
  assert.equal(setup.state().phase, 'cancelled');
  assert.equal((await running).phase, 'cancelled');
  for (const pid of pids) assert.ok(await real.gone(pid));
  assert.ok(!existsSync(path.join(pc.library, 'setup', 'lock.json')));
});

test('stopSync does the same before it returns, for when the app quits', onWindows, async t => {
  const pc = await computer(t), real = await family(pc), setup = job(pc, null, { steps: real.steps });
  setup.stopSync();
  const running = setup.start({ game: pc.game, buildId: '1', maps: ['de_mirage'] });
  const pids = await real.both();
  setup.stopSync();
  for (const pid of pids) assert.ok(await real.gone(pid));
  assert.ok(!existsSync(path.join(pc.library, 'setup', 'lock.json')));
  assert.equal((await running).phase, 'cancelled');
});

test('a real program: its output goes to a file or the log, and it runs with a lower priority', onWindows, async t => {
  const pc = await computer(t);
  const script = pc.at('scripts say.cjs');
  await writeFile(script, "console.log(process.argv[2]); console.error('to the log'); setTimeout(() => console.log(require('os').getPriority()), 300);");
  const steps = ({ work }) => [{ id: 'say', label: 'Say', map: 'de_mirage', weight: 1, commands: [{ program: 'node', args: [script, 'Grüße "x" & y %PATH%'], stdout: path.join(work, 'out', 'said.txt') }], outputs: [path.join(work, 'out', 'said.txt')] }];
  const last = await job(pc, null, { steps }).start({ game: pc.game, buildId: '1', maps: ['de_mirage'] });
  assert.equal(last.phase, 'done');
  assert.equal(await readFile(path.join(pc.library, 'setup', 'work', 'out', 'said.txt'), 'utf8'), 'Grüße "x" & y %PATH%\n10\n');
  assert.match(await readFile(last.log, 'utf8'), /to the log/);
});

/** Stands for steam-source.cjs: a folder with the files of build `at.build`. `at.act` may do something else in place of a fetch. */
function steam(more = {}) {
  const at = { build: '1', fetches: [], asked: 0, removed: 0, ...more };
  const file = folder => path.join(folder, 'game', 'csgo', 'pak01_dir.vpk');
  at.needs = ({ maps, weapons = [], steps }) => [{ id: [...maps, ...weapons].join(), files: steps, maps }];
  at.source = {
    version: async () => { at.asked++; if (at.no) throw at.no; return { buildId: at.build, manifestId: '7', bytes: 1 }; },
    async fetch({ folder, groups, signal, onProgress, onPlan }) {
      const key = JSON.stringify(groups), there = await readFile(path.join(folder, 'steam-game.json'), 'utf8').then(JSON.parse).catch(() => null);
      // As the real one: whole and for the same groups, nothing is asked.
      if (there?.key === key && existsSync(file(folder))) return { folder, buildId: there.buildId, files: 2, bytes: 20, missing: [] };
      at.fetches.push(groups[0]);
      await mkdir(folder, { recursive: true });
      onProgress({ phase: 'connecting', done: 0, total: 0 });
      if (at.act) await at.act({ onProgress, signal, folder });
      onProgress({ phase: 'looking', done: 10, total: 40 });
      await onPlan({ files: 2, downloadBytes: 100, haveBytes: 10, diskBytes: 5 * GB, missing: at.missing ?? [] });
      onProgress({ phase: 'downloading', done: 50, total: 100 });
      onProgress({ phase: 'writing', done: 20, total: 20 });
      await mkdir(path.dirname(file(folder)), { recursive: true });
      await writeFile(file(folder), at.build);
      await writeFile(path.join(folder, 'steam-game.json'), JSON.stringify({ key, buildId: at.build }));
      return { folder, buildId: at.build, files: 2, bytes: 20, missing: [] };
    },
    remove: async folder => { at.removed++; await rm(folder, { recursive: true, force: true }); },
  };
  return at;
}
/** The steps with what all maps share marked, and one more of that kind after the first map, as in setup-steps.cjs. */
const sharing = pc => folders => {
  const list = pc.steps(folders).map(step => step.id === 'weapons' ? { ...step, once: true, outputs: [path.join(folders.library, 'shared', 'weapons.glb')], commands: [{ program: 'python', args: ['weapons', path.join(folders.library, 'shared', 'weapons.glb'), folders.game] }] } : step);
  const icons = path.join(folders.work, 'icons.txt');
  return [...list.slice(0, 4), { id: 'icons', label: 'Icons', map: null, once: true, weight: 5, commands: [{ program: 'python', args: ['icons', icons, folders.game] }], outputs: [icons] }, ...list.slice(4)];
};
const ONE = ['de_mirage'], FIRST = [...ALL.slice(0, 4), 'icons'], SECOND = ALL.slice(4);
const raw = pc => path.join(pc.library, 'setup', 'steam');
const notes = async pc => JSON.parse(await readFile(path.join(pc.library, 'setup', 'done.json'), 'utf8'));
const steamJob = (pc, tools, from, more = {}) => job(pc, tools, { steps: sharing(pc), source: from.source, needs: from.needs, steamBytes: () => ({ download: 100, folder: 20 }), ...more });

test('without an installed game its files come from Steam, and go when the map is made', async t => {
  const pc = await computer(t), tools = programs(), from = steam(), setup = steamJob(pc, tools, from);
  const last = await setup.start({ maps: ONE });
  assert.deepEqual([last.phase, last.message, last.steam, last.raw, last.bytes], ['done', 'The map is ready.', true, false, null]);
  assert.deepEqual(from.fetches, [{ id: 'de_mirage', files: FIRST, maps: ONE }], 'only what the open steps read');
  assert.deepEqual(tools.ids(), FIRST);
  assert.equal(tools.ran[0].args[2], raw(pc), 'the steps read the small folder like a game');
  assert.equal(existsSync(raw(pc)), false);
  assert.deepEqual([...new Set(setup.states.map(state => state.phase))], ['tools', 'fetching', 'building', 'done']);
  const loading = setup.states.filter(state => state.label === 'Downloading from Steam').map(state => state.bytes);
  assert.deepEqual([loading[0], loading.at(-1)], [{ done: 10, total: null }, { done: 50, total: 100 }]);
  assert.ok(setup.states.every((state, index) => state.progress >= (setup.states[index - 1]?.progress ?? 0) && state.progress <= 1));
  const { steam: kept, fetch, maps } = await notes(pc);
  assert.deepEqual([kept, fetch, maps], [undefined, undefined, { de_mirage: 'done' }]);

  // The next map, after an update of the game: what all maps share stays, and only the files of that map come.
  from.build = '2';
  assert.deepEqual(await setup.outlook(['de_dust2']), { shared: false, kept: false, rest: [], seconds: 30, fetched: null, own: false });
  const more = programs(), second = steamJob(pc, more, from);
  assert.equal((await second.start({ maps: ['de_dust2'] })).phase, 'done');
  assert.deepEqual(from.fetches.at(-1), { id: 'de_dust2', files: SECOND, maps: ['de_dust2'] });
  assert.deepEqual(more.ids(), SECOND);
  // When a shared file is gone it is made again, all from the same version.
  await rm(path.join(pc.library, 'maps', 'de_dust2'), { recursive: true });
  await rm(path.join(pc.library, 'shared'), { recursive: true });
  assert.equal((await second.outlook(['de_dust2'])).shared, true);
  assert.equal((await second.start({ maps: ['de_dust2'] })).phase, 'done');
  assert.deepEqual([...from.fetches.at(-1).files].sort(), ['icons', 'weapons', 'de_dust2-export', 'de_dust2-install'].sort(), 'its lighting is still there');
});

test('a drive that is gone in the middle is said as that, in a step and in a download', async t => {
  const away = /cannot be reached any more: .+ Look whether its drive is connected/;
  for (const during of ['step', 'download']) {
    const pc = await computer(t), from = steam();
    // The log is still open, so what was in the folder goes, as far as the job can see.
    const gone = () => rename(path.join(pc.library, 'setup'), path.join(pc.library, 'elsewhere')).catch(() => rm(path.join(pc.library, 'setup'), { recursive: true, force: true }));
    if (during === 'download') from.act = async () => { await gone(); throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' }); };
    const setup = steamJob(pc, programs({ 'de_mirage-light': async () => { await gone(); return 1; } }), from);
    const last = await setup.start({ maps: ONE });
    assert.equal(last.phase, 'failed');
    assert.match(last.message, away, during);
  }
});

test('a stopped download is gone on with, also after a new start of the app', async t => {
  const pc = await computer(t), from = steam(), tools = programs();
  let setup;
  // cancel() waits for the job, so the fetch does not wait for cancel().
  from.act = ({ onProgress, signal }) => new Promise((_, reject) => { onProgress({ phase: 'looking', done: 30, total: 60 }); signal.addEventListener('abort', () => reject(signal.reason)); void setup.cancel(); });
  setup = steamJob(pc, tools, from);
  const last = await setup.start({ maps: ONE });
  assert.deepEqual([last.phase, last.raw, last.bytes], ['cancelled', true, null]);
  assert.deepEqual([(await notes(pc)).maps, tools.ids()], [{ de_mirage: 'building' }, []]);
  const later = steamJob(pc, tools, Object.assign(from, { act: null }));
  await later.tidy();
  assert.ok(existsSync(raw(pc)), 'it is still wanted');
  assert.deepEqual((await later.outlook(ONE)).fetched, { done: 30, total: 60 });
  assert.equal((await later.start({ maps: ONE })).phase, 'done');
  assert.equal(existsSync(raw(pc)), false);

  // Stopped before anything came: nothing is left to go on with.
  const next = await computer(t), empty = steam();
  empty.act = ({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); void setup.cancel(); });
  setup = steamJob(next, tools, empty);
  assert.equal((await setup.start({ maps: ONE })).raw, false);
  assert.deepEqual((await notes(next)).maps, {});
});

test('the fetched files stay until the map is made, whatever Steam has by then', async t => {
  const pc = await computer(t), from = steam();
  const last = await steamJob(pc, programs({ 'de_mirage-light': ({ child }) => { child.stderr.write('pak01_123.vpk is missing'); return 1; } }), from).start({ maps: ONE });
  assert.deepEqual([last.phase, last.raw], ['failed', true]);
  assert.match(last.message, /^"Mirage: lighting" did not work\./, "Steam's own check of the files would not help");
  // Before weapons could be added nothing was written about them.
  const file = path.join(pc.library, 'setup', 'done.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  delete saved.weapons;
  delete saved.steam.weapons;
  await writeFile(file, JSON.stringify(saved));
  // An update of the game, and Steam is not even asked.
  const tools = programs(), asked = from.asked, later = steamJob(pc, tools, Object.assign(from, { build: '2', no: new Error('offline') }));
  assert.deepEqual((await later.outlook(ONE)).kept, true);
  assert.equal((await later.start({ maps: ONE })).phase, 'done');
  assert.deepEqual([tools.ids(), from.asked, from.fetches.length], [FIRST.slice(2), asked, 1]);
});

test('finished steps do not run again because the small folder is gone or another one of the same game is used', async t => {
  const half = programs({ 'de_mirage-light': () => 1 });
  const again = async use => {
    const pc = await computer(t), from = steam(), tools = programs();
    await steamJob(pc, half, from).start({ maps: ONE });
    assert.equal((await use(pc, from, tools)).phase, 'done');
    assert.equal(existsSync(raw(pc)), false, 'nothing fetched is left');
    return tools.ids();
  };
  assert.deepEqual(await again(async (pc, from, tools) => {
    await rm(raw(pc), { recursive: true });
    const last = await steamJob(pc, tools, from).start({ maps: ONE });
    assert.deepEqual(from.fetches.at(-1).files, FIRST.slice(2), 'what the finished steps read is not fetched again');
    return last;
  }), FIRST.slice(2));
  // The game was installed in the meantime.
  assert.deepEqual(await again((pc, from, tools) => steamJob(pc, tools, from).start({ game: pc.game, buildId: '1', maps: ONE })), FIRST.slice(2));
  // Another version of the game: everything is made from that one.
  assert.deepEqual(await again((pc, from, tools) => steamJob(pc, tools, from).start({ game: pc.game, buildId: '2', maps: ONE })), FIRST);
});

test('an update of the game while its files come', async t => {
  const pc = await computer(t), tools = programs(), from = steam();
  // The list of files is already the one of the new version.
  from.act = () => { from.build = '2'; };
  assert.equal((await steamJob(pc, tools, from).start({ maps: ONE })).phase, 'done');
  assert.deepEqual([from.fetches.length, (await notes(pc)).shared.build, tools.ids()], [1, '2', FIRST]);
  // Pieces of the old version are gone from Steam in the middle of it.
  const next = await computer(t), other = steam();
  const changed = () => Object.assign(new SetupError('Counter-Strike 2 was updated while its files were being fetched.'), { reason: 'game-changed' });
  other.act = ({ onProgress }) => { onProgress({ phase: 'looking', done: 5, total: 9 }); if (other.fetches.length === 1) { other.build = '2'; throw changed(); } };
  assert.equal((await steamJob(next, programs(), other).start({ maps: ONE })).phase, 'done');
  assert.equal(other.fetches.length, 2);
  const never = await computer(t), busy = steam({ act: () => { throw changed(); } });
  assert.match((await steamJob(never, programs(), busy).start({ maps: ONE })).message, /is being updated right now\. Try again later/);
  assert.equal(busy.fetches.length, 3);
});

test('a no of Steam is told with its reason, before anything else is downloaded', async t => {
  const pc = await computer(t), from = steam({ no: Object.assign(new SetupError('Steam does not hand out the files.'), { reason: 'steam-refused' }) });
  const last = await steamJob(pc, programs(), from, { prepareTools: () => assert.fail('no tools are needed') }).start({ maps: ONE });
  assert.deepEqual([last.phase, last.reason, last.message, last.raw], ['failed', 'steam-refused', 'Steam does not hand out the files.', false]);
  const full = await computer(t), tools = programs();
  const short = await steamJob(full, tools, steam(), { diskFree: async () => 2 * GB }).start({ maps: ONE });
  assert.deepEqual([short.reason, short.message], ['disk-full', 'The files from Steam need 5 GB of free space, but only 2 GB are free. Make some room, then try again.']);
  assert.deepEqual(tools.ids(), []);
  await assert.rejects(job(pc, programs()).start({ maps: ONE }), /not available/);
});

test('pictures all maps share that were not finished with the first map are made at the next start', async t => {
  const pc = await computer(t), from = steam(), tools = programs();
  const last = await steamJob(pc, programs({ icons: () => 1 }), from).start({ maps: ONE });
  assert.deepEqual([last.phase, last.maps, last.raw], ['failed', { de_mirage: 'done' }, true], 'the map can be played');
  assert.deepEqual((await notes(pc)).maps, { de_mirage: 'extras' });
  const later = steamJob(pc, tools, from);
  assert.deepEqual((await later.start({ maps: ONE })).maps, { de_mirage: 'done' });
  assert.ok(later.states.every(state => state.maps.de_mirage === 'done' || state.phase === 'tools'));
  assert.deepEqual([tools.ids(), from.fetches.length, (await notes(pc)).maps, existsSync(raw(pc))], [['icons'], 1, { de_mirage: 'done' }, false]);
});

test('what was fetched for one map does not stay for another that was not finished', async t => {
  const pc = await computer(t), from = steam(), broken = programs({ 'de_mirage-light': () => 1 });
  assert.equal((await steamJob(pc, broken, from).start({ maps: ONE })).raw, true);
  // The small folder now becomes that of the next map, so there is nothing left in it for the first one.
  const last = await steamJob(pc, programs(), from).start({ maps: ['de_dust2'] });
  assert.deepEqual([last.phase, last.raw, (await notes(pc)).maps], ['done', false, { de_mirage: 'building', de_dust2: 'done' }]);

  // A next map that Steam says no to leaves the files of the first one as they are.
  const other = await computer(t), offline = steam();
  await steamJob(other, broken, offline).start({ maps: ONE });
  offline.act = () => { throw Object.assign(new SetupError('There is no internet connection.'), { reason: 'offline' }); };
  const setup = steamJob(other, programs(), offline);
  assert.equal((await setup.start({ maps: ['de_dust2'] })).raw, true);
  assert.deepEqual([(await setup.outlook(ONE)).kept, (await notes(other)).maps], [true, { de_mirage: 'building' }]);
});

test('what a crash in the middle of a download left is gone on with', async t => {
  const pc = await computer(t), from = steam();
  let left;
  // What is on the disk at the moment the program dies.
  from.act = async ({ onProgress }) => { onProgress({ phase: 'looking', done: 30, total: 60 }); left = await readFile(path.join(pc.library, 'setup', 'done.json'), 'utf8'); };
  await steamJob(pc, programs(), from).start({ maps: ONE });
  await writeFile(path.join(pc.library, 'setup', 'done.json'), left);
  await mkdir(raw(pc), { recursive: true });
  const later = steamJob(pc, programs(), from);
  await later.tidy();
  assert.ok(existsSync(raw(pc)));
  assert.equal((await later.outlook(ONE)).fetched, null, 'how much came is not known');
});

test('what was fetched goes when nothing needs it: at a new start, or when the player gives up', async t => {
  const pc = await computer(t), from = steam(), broken = programs({ 'de_dust2-light': () => 1 });
  assert.equal((await steamJob(pc, broken, from).start({ maps: BOTH })).raw, true, 'the later map still needs it');
  // The player puts a whole map there.
  await mkdir(path.join(pc.library, 'maps', 'de_dust2'), { recursive: true });
  await writeFile(path.join(pc.library, 'maps', 'de_dust2', 'scene.glb'), 'the player made this');
  assert.equal((await steamJob(pc, programs(), from, { ours: () => false }).start({ maps: ['de_dust2'] })).raw, false);
  // Left behind by a crash at the very end.
  await mkdir(raw(pc), { recursive: true });
  await steamJob(pc, programs(), from).tidy();
  assert.equal(existsSync(raw(pc)), false);

  const other = await computer(t), setup = steamJob(other, broken, from, { ours: () => false });
  await setup.start({ maps: BOTH });
  await setup.discard();
  assert.deepEqual([existsSync(raw(other)), existsSync(path.join(other.library, 'setup', 'work', 'de_dust2-export')), setup.state().phase, setup.state().raw], [false, false, 'idle', false]);
  assert.deepEqual((await notes(other)).maps, { de_mirage: 'done' });
  assert.ok(existsSync(path.join(other.library, 'maps', 'de_mirage', 'scene.glb')));
  // What all maps share was finished before that, so it is neither made nor fetched again.
  const after = programs();
  assert.equal((await steamJob(other, after, from).start({ maps: ['de_dust2'] })).phase, 'done');
  assert.deepEqual(after.ids(), SECOND.filter(id => after.ids().includes(id)));
});

/** As in setup-steps.cjs: one shared step takes the weapons from the first map that is made. */
const lending = pc => folders => sharing(pc)(folders).map(step => step.id === 'icons' ? { ...step, any: folders.maps[0], commands: [{ program: 'python', args: [...step.commands[0].args, '--map', folders.maps[0]] }] } : step);

test('a shared step is not made again because another map would lend the weapons now', async t => {
  const pc = await computer(t), tools = programs();
  await job(pc, programs(), { steps: lending(pc) }).start({ game: pc.game, buildId: '1', maps: ONE });
  const later = job(pc, tools, { steps: lending(pc) });
  assert.equal((await later.outlook(['de_dust2'])).shared, false);
  assert.equal((await later.start({ game: pc.game, buildId: '1', maps: ['de_dust2'] })).phase, 'done');
  assert.deepEqual(tools.ids(), SECOND);
});

test('the pictures and sounds the first map was left without come with the next one, and the first is finished then', async t => {
  const pc = await computer(t), tools = programs();
  await job(pc, programs({ icons: () => 1 }), { steps: lending(pc) }).start({ game: pc.game, buildId: '1', maps: ONE });
  assert.deepEqual((await notes(pc)).maps, { de_mirage: 'extras' });
  assert.equal((await job(pc, tools, { steps: lending(pc) }).start({ game: pc.game, buildId: '1', maps: ['de_dust2'] })).phase, 'done');
  assert.deepEqual([(await notes(pc)).maps, tools.ids().filter(id => id === 'icons')], [{ de_mirage: 'done', de_dust2: 'done' }, ['icons']]);
});

test('what was fetched for another map is no room and no start for this one', async t => {
  const pc = await computer(t), from = steam();
  await steamJob(pc, programs({ 'de_mirage-light': () => 1 }), from).start({ maps: ONE });
  await writeFile(path.join(raw(pc), 'large'), Buffer.alloc(4000));
  const other = steamJob(pc, programs(), from, { freeBytes: () => 5000, diskFree: async () => 4000 });
  assert.deepEqual([(await other.outlook(ONE)).own, (await other.outlook(['de_dust2'])).own], [true, false]);
  assert.match((await other.start({ maps: ['de_dust2'] })).message, /of free space on drive/);
  assert.equal((await steamJob(pc, programs(), from, { freeBytes: () => 5000, diskFree: async () => 6 * GB }).start({ maps: ['de_dust2'] })).phase, 'done');
});

test('a map Steam does not have any more is said by name, and nothing is kept of the try', async t => {
  const pc = await computer(t), tools = programs(), from = steam({ missing: ['maps/de_dust2.vpk'] });
  const last = await steamJob(pc, tools, from).start({ maps: ['de_dust2'] });
  assert.deepEqual([last.phase, last.reason, last.raw], ['failed', 'no-map', false]);
  assert.match(last.message, /does not have Dust II\./);
  assert.deepEqual([tools.ids(), (await notes(pc)).maps], [[], {}]);
});

/** Four maps, with what all of them share, in the order they are asked for. */
const FOUR = ['de_mirage', 'de_dust2', 'de_inferno', 'de_nuke'];
async function fourMaps(t) {
  const pc = await computer(t);
  for (const code of FOUR) await writeFile(path.join(pc.game, 'game', 'csgo', 'maps', `${code}.vpk`), code);
  pc.steps = ({ library: to, work, maps, weapons = [] }) => {
    const step = (id, of, file, more = {}) => ({ id, label: id, map: of, weight: 10, freeBytes: 0, heavy: false, commands: [{ program: 'python', args: [id, file] }], outputs: [file], ...more });
    return maps.length ? [step('weapons', null, path.join(to, 'shared', 'weapons.glb'), { once: true }), ...maps.flatMap((code, index) => [step(`${code}-export`, code, path.join(work, code, 'world.glb')),
      step(`${code}-install`, code, path.join(to, 'maps', code, 'scene.glb'), { cleanup: [path.join(work, code)] }), ...index ? [] : [step('icons', null, path.join(work, 'icons.txt'), { once: true, any: code })]])] : weapons.length ? arming(pc)({ library: to, work, maps, weapons }) : [];
  };
  return pc;
}
const made = (...codes) => codes.flatMap(code => [`${code}-export`, `${code}-install`]);

test('several maps from Steam are fetched and made one after the other, and nothing fetched stays', async t => {
  const pc = await fourMaps(t), from = steam(), tools = programs(), needs = [];
  const setup = job(pc, tools, { source: from.source, needs: from.needs, steamBytes: maps => ({ download: maps.length * 100, folder: 20 }), freeBytes: (maps, { shared, steam: fetched }) => { needs.push([maps, shared, fetched]); return 0; } });
  const left = [];
  from.act = async ({ folder }) => { left.push(existsSync(path.join(folder, 'game'))); };
  const last = await setup.start({ maps: FOUR });
  assert.deepEqual([last.phase, last.message, last.raw, last.maps], ['done', 'The maps are ready.', false, Object.fromEntries(FOUR.map(code => [code, 'done']))]);
  assert.deepEqual(from.fetches.map(group => group.maps), FOUR.map(code => [code]));
  assert.deepEqual(left, [false, false, false, false], 'the files of one map are gone before the next come');
  assert.deepEqual(tools.ids(), ['weapons', ...made('de_mirage'), 'icons', ...made('de_dust2', 'de_inferno', 'de_nuke')]);
  assert.deepEqual(needs[0], [FOUR, true, true], 'the room is looked at for all of them, before anything is made');
  assert.ok(setup.states.every((state, index) => state.progress >= (setup.states[index - 1]?.progress ?? 0) && state.progress <= 1));
  const second = setup.states.find(state => state.map === 'de_dust2');
  assert.ok(second.progress > 0.2 && second.progress < 0.6, `the bar is that of all maps: ${second.progress}`);
  assert.deepEqual([...new Set(setup.states.filter(state => state.extras).map(state => state.label))], ['icons'], 'the page is told when what all maps share has changed');
  assert.deepEqual((await notes(pc)).waiting, []);
});

test('a map that does not work out is left out, and the others are made', async t => {
  const pc = await fourMaps(t), tools = programs({ 'de_mirage-install': ({ child }) => { child.stderr.write('MemoryError'); return 1; }, 'de_inferno-export': () => 1 });
  const setup = job(pc, tools), last = await setup.start({ game: pc.game, buildId: '1', maps: FOUR });
  assert.deepEqual([last.phase, last.maps], ['failed', { de_mirage: 'failed', de_dust2: 'done', de_inferno: 'failed', de_nuke: 'done' }]);
  assert.equal(last.message, 'Mirage and Inferno could not be made. The log says why.');
  assert.deepEqual(tools.ids(), ['weapons', ...made('de_mirage', 'de_dust2'), 'icons', 'de_inferno-export', ...made('de_nuke')], 'the shared pictures come with the first map that is there');
  assert.ok(!existsSync(path.join(pc.library, 'setup', 'work', 'de_mirage')), 'what is left of it makes room for the others');
  assert.match(await readFile(path.join(pc.library, 'setup', 'setup.log'), 'utf8'), /de_inferno: left out/);
  const again = programs(), next = await job(pc, again).start({ game: pc.game, buildId: '1', maps: Object.keys(last.maps) });
  assert.deepEqual([next.phase, again.ids()], ['done', made('de_mirage', 'de_inferno')], 'only those are made at the next try');

  // The same with one that Steam does not have, and alone it says why.
  const other = await fourMaps(t), from = steam();
  from.act = ({ folder }) => { from.missing = from.fetches.at(-1).maps[0] === 'de_dust2' ? ['maps/de_dust2.vpk'] : []; return mkdir(folder, { recursive: true }); };
  const online = await job(other, programs(), { source: from.source, needs: from.needs }).start({ maps: FOUR });
  assert.deepEqual([online.phase, online.raw, online.maps.de_dust2, online.maps.de_nuke], ['failed', false, 'failed', 'done']);
  assert.match(online.message, /^This version of Counter-Strike 2 does not have Dust II\./);

  // What is the trouble of all of them stops it, and the others keep waiting.
  const all = await fourMaps(t), stopped = await job(all, programs({ 'de_dust2-export': ({ child }) => { child.stderr.write('pak01_044.vpk is missing'); return 1; } })).start({ game: all.game, buildId: '1', maps: FOUR });
  assert.deepEqual(stopped.maps, { de_mirage: 'done', de_dust2: 'building', de_inferno: 'waiting', de_nuke: 'waiting' });
});

test('maps that waited are remembered for the next start of the app, until other ones are begun', async t => {
  const pc = await fourMaps(t);
  let setup;
  const tools = programs({ 'de_dust2-export': async () => { void setup.cancel(); return 1; } });
  setup = job(pc, tools);
  assert.equal((await setup.start({ game: pc.game, buildId: '1', maps: FOUR })).phase, 'cancelled');
  assert.deepEqual([(await notes(pc)).waiting, (await notes(pc)).maps], [FOUR.slice(1), { de_mirage: 'done', de_dust2: 'building' }]);
  const later = job(pc, programs());
  await later.start({ game: pc.game, buildId: '1', maps: ['de_nuke'] });
  assert.deepEqual((await notes(pc)).waiting, []);
});

test('a map added while saved progress loads stays behind the initial selection', async t => {
  const pc = await fourMaps(t), tools = programs(), setup = job(pc, tools);
  const running = setup.start({ game: pc.game, buildId: '1', maps: ONE });
  assert.equal(await setup.add([], ['de_nuke']), true);
  const last = await running;
  assert.deepEqual(last.maps, { de_mirage: 'done', de_nuke: 'done' });
  assert.deepEqual(tools.ids(), ['weapons', ...made('de_mirage'), 'icons', ...made('de_nuke')]);
});

test('maps picked while something is made come after it', async t => {
  const pc = await fourMaps(t);
  let setup, added = null;
  const tools = programs({ 'de_mirage-export': () => { added ??= setup.add([], ['de_mirage', 'de_nuke', 'de_inferno']); } });
  setup = job(pc, tools);
  assert.equal(await setup.add([], ['de_nuke']), false);
  const last = await setup.start({ game: pc.game, buildId: '1', maps: ONE });
  assert.equal(await added, true);
  assert.deepEqual([last.phase, last.message, last.maps], ['done', 'The maps are ready.', { de_mirage: 'done', de_nuke: 'done', de_inferno: 'done' }]);
  assert.deepEqual(tools.ids(), ['weapons', ...made('de_mirage'), 'icons', ...made('de_nuke', 'de_inferno')]);
});

test('of several maps the one that was half fetched goes on first, and only the others count for the download', async t => {
  const pc = await fourMaps(t), from = steam(), files = { source: from.source, needs: from.needs };
  await job(pc, programs({ 'de_inferno-install': () => 1 }), files).start({ maps: ['de_inferno'] });
  const later = job(pc, programs(), files), ahead = await later.outlook(FOUR);
  assert.deepEqual([ahead.kept, ahead.own, ahead.rest, ahead.shared], [true, true, ['de_mirage', 'de_dust2', 'de_nuke'], true]);
  assert.equal((await later.start({ maps: FOUR })).phase, 'done');
  assert.deepEqual(from.fetches.map(group => group.maps[0]), ['de_inferno', 'de_mirage', 'de_dust2', 'de_nuke'], 'not twice');
});

test('a game that is updated between two maps stops the job', async t => {
  const pc = await fourMaps(t);
  const tools = programs({ icons: async () => { await writeFile(path.join(pc.game, 'game', 'csgo', 'pak01_dir.vpk'), 'a newer one'); } });
  const last = await job(pc, tools).start({ game: pc.game, buildId: '1', maps: FOUR.slice(0, 2) });
  assert.deepEqual([last.phase, last.maps], ['failed', { de_mirage: 'done', de_dust2: 'waiting' }]);
  assert.match(last.message, /was updated in the meantime/);
});

/** The same with weapons that are added one by one, after the maps. */
const GUNS = { 53: 'Galil AR', 60: 'MP9', 75: 'Flip Knife' };
const arming = pc => folders => [...folders.maps.length ? sharing(pc)(folders) : [], ...(folders.weapons ?? []).map(slot => { const file = path.join(folders.library, 'shared', `slot-${slot}.glb`), scratch = path.join(folders.work, `weapon-${slot}`);
  return { id: `weapon-${slot}`, label: `Making the ${GUNS[slot]}`, map: null, weapon: slot, weight: 10, freeBytes: 0, heavy: false, outputs: [file], cleanup: [scratch],
    commands: [{ program: 'python', args: [`export-${slot}`, path.join(scratch, 'raw')] }, { program: 'python', args: [`weapon-${slot}`, file] }] }; })];
const gunJob = (pc, tools, more = {}) => job(pc, tools, { steps: arming(pc), takes: () => true, weaponsIn: library => Object.keys(GUNS).map(Number).filter(slot => existsSync(path.join(library, 'shared', `slot-${slot}.glb`))), ...more });
const both = slot => [`export-${slot}`, `weapon-${slot}`];

test('weapons are made without a map, or after it, and are not made twice', async t => {
  const pc = await computer(t), tools = programs(), setup = gunJob(pc, tools);
  const last = await setup.start({ game: pc.game, buildId: '1', weapons: [53, 75] });
  assert.deepEqual([last.phase, last.message, last.weapons, last.maps], ['done', 'The weapons are ready.', { 53: 'done', 75: 'done' }, {}]);
  assert.deepEqual(tools.ids(), [...both(53), ...both(75)], 'nothing of a map runs');
  const middle = setup.states.find(state => state.label === 'Making the Flip Knife');
  assert.deepEqual([middle.phase, middle.map, middle.weapons], ['building', null, { 53: 'done', 75: 'building' }]);
  assert.ok(!existsSync(path.join(pc.library, 'setup', 'work', 'weapon-53')), 'nothing raw stays');
  assert.deepEqual((await notes(pc)).weapons, []);
  assert.deepEqual((await setup.outlook([], [53])).seconds, 10);
  const more = programs();
  const next = await gunJob(pc, more).start({ game: pc.game, buildId: '1', maps: ONE, weapons: [53, 60] });
  assert.deepEqual([next.phase, next.message, next.weapons, next.maps], ['done', 'The map is ready.', { 53: 'done', 60: 'done' }, { de_mirage: 'done' }]);
  assert.deepEqual(more.ids(), [...FIRST, ...both(60)]);
  const none = programs();
  assert.equal((await gunJob(pc, none, { prepareTools: () => assert.fail('no tools are needed') }).start({ game: pc.game, buildId: '2', weapons: [53] })).phase, 'done');
  assert.deepEqual(none.ids(), []);
});

test('a weapon that does not work out is left out and told, the others are made', async t => {
  const pc = await computer(t), tools = programs({ 'export-53': () => 1 });
  const last = await gunJob(pc, tools).start({ game: pc.game, buildId: '1', weapons: [53, 60] });
  assert.deepEqual([last.phase, last.weapons, last.message], ['done', { 53: 'failed', 60: 'done' }, 'Galil AR could not be made. The log says why.']);
  assert.deepEqual([(await notes(pc)).weapons, existsSync(path.join(pc.library, 'setup', 'work', 'weapon-53'))], [[], false], 'it is not begun any more');
  // When none of them works out, that is no success.
  const none = await gunJob(pc, programs({ 'export-53': () => 1, 'weapon-75': ({ child }) => { child.stderr.write('pak01_044.vpk is missing\n'); return 1; } })).start({ game: pc.game, buildId: '1', weapons: [53, 75] });
  assert.deepEqual([none.phase, none.weapons], ['failed', { 53: 'failed', 75: 'failed' }]);
  assert.match(none.message, /^Galil AR and Flip Knife could not be made\. pak01_044\.vpk is missing\./);
  // It can be tried again.
  assert.equal((await gunJob(pc, programs()).start({ game: pc.game, buildId: '1', weapons: [53] })).weapons[53], 'done');
});

test('too little memory, or a map that is open, stops all of it, and the weapons stay begun', async t => {
  for (const [said, told] of [['MemoryError', /ran out of memory/], ['Mirage is in use. Leave the map in cs-sim, then try again.', /^Mirage is in use/]]) {
    const pc = await computer(t), tools = programs({ 'weapon-53': ({ child }) => { child.stderr.write(`${said}\n`); return 1; } });
    const last = await gunJob(pc, tools).start({ game: pc.game, buildId: '1', weapons: [53, 60] });
    assert.deepEqual([last.phase, tools.ids()], ['failed', both(53)]);
    assert.match(last.message, told);
    assert.deepEqual((await notes(pc)).weapons, [53, 60]);
  }
});

test('while a map is open no weapon is made: one that was begun is stopped and made again in the lobby', async t => {
  const pc = await computer(t);
  let setup, held = 0, stopped = 0;
  const tools = programs({ 'export-53': async ({ child }) => {
    if (stopped) return;
    const killed = new Promise(resolve => { child.kill = () => resolve(1); });
    setup.hold(true);
    stopped += 1;
    return killed;
  } });
  setup = gunJob(pc, tools, { onState: state => { if (state.held) { held += 1; assert.deepEqual([state.phase, state.label, state.weapons[53]], ['building', 'Making the Galil AR', 'waiting']); setTimeout(() => setup.hold(false), 20); } } });
  const last = await setup.start({ game: pc.game, buildId: '1', weapons: [53] });
  assert.deepEqual([last.phase, last.held, last.weapons, held, stopped], ['done', false, { 53: 'done' }, 1, 1]);
  assert.deepEqual(tools.ids(), ['export-53', ...both(53)]);
});

test('a weapon stopped by a short look at a map did not fail', async t => {
  const pc = await computer(t);
  let setup, stopped = 0;
  const tools = programs({ 'export-53': async ({ child }) => {
    if (stopped) return;
    stopped += 1;
    // Back in the lobby before Windows has ended the program.
    const killed = new Promise(resolve => { child.kill = () => { setup.hold(false); resolve(1); }; });
    setup.hold(true);
    return killed;
  } });
  setup = gunJob(pc, tools);
  const last = await setup.start({ game: pc.game, buildId: '1', weapons: [53] });
  assert.deepEqual([last.phase, last.weapons, tools.ids()], ['done', { 53: 'done' }, ['export-53', ...both(53)]]);
});

test('a map is made while one is played, only the weapons wait, and waiting can be stopped', async t => {
  const pc = await computer(t), tools = programs(), setup = gunJob(pc, tools, { onState: state => { if (state.held) void setup.cancel(); } });
  setup.hold(true);
  const last = await setup.start({ game: pc.game, buildId: '1', maps: ONE, weapons: [53] });
  assert.deepEqual([last.phase, last.held, last.maps, last.weapons, tools.ids()], ['cancelled', false, { de_mirage: 'done' }, { 53: 'waiting' }, FIRST]);
  // After a new start of the app it is still known, until the player gives it up.
  assert.deepEqual((await notes(pc)).weapons, [53]);
  const later = gunJob(pc, programs());
  await later.discard();
  assert.deepEqual([(await notes(pc)).weapons, (await notes(pc)).maps], [[], { de_mirage: 'done' }]);
});

test('weapons picked while something is made come after it', async t => {
  const pc = await computer(t);
  let setup, added = null;
  const tools = programs({ 'export-53': () => { added ??= setup.add([60, 53, 75]); } });
  setup = gunJob(pc, tools);
  assert.equal(await setup.add([60]), false, 'nothing runs that could take them');
  const last = await setup.start({ game: pc.game, buildId: '1', weapons: [53] });
  assert.equal(await added, true);
  assert.deepEqual([last.phase, last.weapons, tools.ids()], ['done', { 53: 'done', 60: 'done', 75: 'done' }, [...both(53), ...both(60), ...both(75)]]);
  // Stopped before their turn, they are remembered like the others.
  const other = await computer(t), broken = programs({ 'export-53': async () => { await setup.add([60]); void setup.cancel(); return 1; } });
  setup = gunJob(other, broken);
  assert.equal((await setup.start({ game: other.game, buildId: '1', weapons: [53] })).phase, 'cancelled');
  assert.deepEqual((await notes(other)).weapons, [53, 60]);
});

test('files from Steam for weapons are only theirs, and go when the weapons are made', async t => {
  const pc = await computer(t), from = steam();
  const gunSteam = (tools, more) => gunJob(pc, tools, { source: from.source, needs: from.needs, steamBytes: () => ({ download: 100, folder: 20 }), ...more });
  await gunSteam(programs({ 'weapon-60': ({ child }) => { child.stderr.write('MemoryError\n'); return 1; } })).start({ weapons: [53, 60] });
  assert.deepEqual([from.fetches, existsSync(raw(pc)), (await notes(pc)).weapons], [[{ id: '53,60', files: ['weapon-53', 'weapon-60'], maps: [] }], true, [60]]);
  // The next start of the app keeps them for what is left, and fetches nothing.
  const next = gunSteam(programs());
  await next.tidy();
  assert.deepEqual([(await next.outlook([], [60])).kept, (await next.outlook([], [60])).own], [true, true]);
  assert.equal((await next.outlook([], [75])).own, false, 'they were not fetched for this one');
  const last = await next.start({ weapons: [60] });
  assert.deepEqual([last.phase, last.raw, from.fetches.length, existsSync(raw(pc))], ['done', false, 1, false]);
  // A failed one does not keep them either.
  await gunSteam(programs({ 'weapon-75': () => 1 })).start({ weapons: [75] });
  assert.deepEqual([from.fetches.length, existsSync(raw(pc))], [2, false]);
});

test('weapons need a library the set-up has made, and their room on the drive', async t => {
  const pc = await computer(t), tools = programs();
  const older = await gunJob(pc, tools, { takes: () => false }).start({ game: pc.game, buildId: '1', weapons: [53] });
  assert.match(older.message, /when cs-sim has made a map/);
  const asked = [], full = await gunJob(pc, tools, { diskFree: async () => GB, freeBytes: (maps, more) => { asked.push([maps, more.weapons]); return 2 * GB; } }).start({ game: pc.game, buildId: '1', weapons: [53] });
  assert.match(full.message, /^This needs 2 GB of free space/);
  assert.deepEqual([asked, tools.ids()], [[[[], [53]]], []]);
});

test('a run that was cut off when a weapon was in the library already leaves nothing behind', async t => {
  const cut = async () => {
    const pc = await computer(t), from = steam(), left = path.join(pc.library, 'setup', 'work', 'weapon-53', 'raw');
    for (const file of [path.join(pc.library, 'shared', 'slot-53.glb'), left, path.join(raw(pc), 'steam-game.json')]) { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, '{}'); }
    await writeFile(path.join(pc.library, 'setup', 'done.json'), JSON.stringify({ steps: {}, maps: {}, weapons: [53], steam: { maps: [], weapons: [53], steps: ['weapon-53'] } }));
    return { pc, left, setup: gunJob(pc, programs(), { source: from.source, needs: from.needs }) };
  };
  const start = await cut();
  await start.setup.tidy();
  assert.deepEqual([existsSync(start.left), existsSync(raw(start.pc)), (await notes(start.pc)).weapons], [false, false, []], 'when the app starts');
  const again = await cut();
  assert.equal((await again.setup.start({ weapons: [53] })).weapons[53], 'done');
  assert.deepEqual([existsSync(again.left), existsSync(raw(again.pc)), (await notes(again.pc)).weapons], [false, false, []], 'when it is asked for again');
  // Another window that is just making it is left alone.
  const other = await cut();
  await writeFile(path.join(other.pc.library, 'setup', 'lock.json'), '{}');
  await other.setup.tidy();
  assert.deepEqual([existsSync(other.left), (await notes(other.pc)).weapons], [true, [53]]);
});
