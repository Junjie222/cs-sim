import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createSetupPanel, createSpeaker, durationText, setupLine, setupView, sizeText, spokenChange, timeLeftText } from '../src/setup-panel.mjs';
import { createPage } from './fake-dom.mjs';

const GB = 1024 ** 3;
const MAPS = [{ code: 'de_mirage', id: 'local-mirage', name: 'Mirage', installed: false }, { code: 'de_dust2', id: 'local-dust2', name: 'Dust II', installed: false }];
const INFO = { available: true, maps: MAPS, bytes: 190 * 1024 ** 2, freeBytes: 5 * GB, diskFree: 20 * GB, seconds: 1400, wanted: ['de_mirage'],
  steam: { bytes: 1.3 * GB, have: 0, raw: false, shared: true, freeBytes: 6 * GB, keptBytes: 1.5 * GB } };
const FOUND = { ok: true, folder: 'D:\\Games\\Counter-Strike Global Offensive', buildId: '7' };
const NONE = { ok: false, reason: 'no-steam', message: 'Steam was not found on this computer.' };
const job = (phase, more = {}) => ({ phase, map: null, label: '', progress: 0, secondsLeft: null, message: '', log: 'C:\\x\\setup.log', maps: { de_mirage: 'building', de_dust2: 'waiting' }, ...more });
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

test('sizes and times are short and round', () => {
  assert.equal(sizeText(190 * 1024 ** 2), '190 MB');
  assert.equal(sizeText(5.04 * GB), '5.0 GB');
  assert.equal(sizeText(1010 * 1024 ** 2), '1.0 GB');
  assert.equal(sizeText(431.7 * GB), '432 GB');
  assert.equal(sizeText(null), '');
  assert.equal(durationText(50), 'About 1 minute');
  assert.equal(durationText(700), 'About 12 minutes');
  assert.equal(durationText(1400), 'About 25 minutes');
  assert.equal(durationText(3500), 'About 1 hour');
  assert.equal(durationText(7500), 'About 2 hours 5 minutes');
  assert.equal(timeLeftText(12), 'Less than a minute left');
  assert.equal(timeLeftText(240), 'About 4 minutes left');
  assert.equal(timeLeftText(null), '');
});

test('the offer tells what it takes, for the ticked maps only', () => {
  const view = setupView({ mode: 'offer', info: INFO, found: FOUND, chosen: new Set(['de_mirage', 'de_dust2']) });
  assert.equal(view.text, `CS2 was found in ${FOUND.folder}. Nothing of the game has to be downloaded. cs-sim only reads the folder and changes nothing in it.`);
  assert.deepEqual(view.facts.map(fact => [fact.label, fact.value]), [['Download', '190 MB of free tools that make the maps'],
    ['Disk space', '5.0 GB needed, 20 GB free'], ['Time', 'About 25 minutes, longer on a slower computer']]);
  assert.deepEqual(view.maps.map(row => [row.name, row.check, row.on]), [['Mirage', true, true], ['Dust II', true, true]]);
  assert.deepEqual(view.actions.map(action => action.label), ['Set up maps', 'Choose another folder', 'Cancel']);

  const none = setupView({ mode: 'offer', info: INFO, found: FOUND, chosen: new Set() });
  assert.equal(none.actions[0].disabled, true);
  assert.equal(none.facts.length, 0);

  const short = setupView({ mode: 'offer', info: { ...INFO, diskFree: 3 * GB }, found: FOUND, chosen: new Set(['de_mirage']) });
  assert.equal(short.facts.find(fact => fact.label === 'Disk space').warn, true);
  assert.match(short.after, /Free up some space/);

  const ready = setupView({ mode: 'offer', info: { ...INFO, bytes: 0, seconds: null, diskFree: null, maps: [{ ...MAPS[0], installed: true }, MAPS[1]] }, found: FOUND, chosen: new Set(['de_dust2']) });
  assert.deepEqual(ready.facts.map(fact => fact.value), ['5.0 GB needed']);
  assert.match(ready.text, /\. Nothing has to be downloaded\./);
  assert.deepEqual([ready.title, ready.actions[0].label], ['Add Dust II', 'Add Dust II']);
  assert.deepEqual(ready.maps[0], { code: 'de_mirage', name: 'Mirage', check: false, on: false, note: 'Installed' });
});

test('without the game its files are offered from Steam, with what that takes', () => {
  const offer = (found = NONE, steam = {}, more = {}) => setupView({ mode: 'steam', info: { ...INFO, ...more, steam: { ...INFO.steam, ...steam } }, found, chosen: new Set([more.code ?? 'de_mirage']) });
  const facts = view => Object.fromEntries(view.facts.map(fact => [fact.label, fact.value]));
  const view = offer();
  assert.equal(view.title, 'Set up Mirage');
  assert.equal(view.text, "CS2 was not found on this computer. cs-sim can download the files it needs from Steam, without an account. They come from Valve's servers and stay on this PC.");
  assert.deepEqual(facts(view), { Files: 'Mirage, the common guns, one player for each side, sounds', Download: 'About 1.3 GB from Steam, and 190 MB of free tools',
    'Disk space': '6.0 GB while it works, 1.5 GB afterwards, 20 GB free', Time: 'About 25 minutes to make the map after the download, longer on a slower computer' });
  assert.deepEqual(view.actions.map(action => [action.label, Boolean(action.primary)]), [['Download from Steam', true], ['I have CS2, choose its folder', false], ['Cancel', false]]);
  const short = offer(NONE, { freeBytes: 30 * GB });
  assert.deepEqual([short.warn, short.facts[2].warn], [true, true]);

  // A game that is not ready says why, and can be looked for again.
  const half = offer({ ok: false, reason: 'updating', message: 'Counter-Strike 2 is not installed completely yet.' });
  assert.match(half.text, /^Counter-Strike 2 is not installed completely yet\. Or cs-sim can download/);
  assert.ok(half.actions.some(action => action.id === 'look'));

  const begun = offer(NONE, { have: 300 * 1024 ** 2, raw: true });
  assert.equal(facts(begun).Download, 'About 1.3 GB from Steam, 300 MB of it is here already. Also 190 MB of free tools');
  assert.deepEqual([begun.facts[1].action.id, begun.actions[0].label], ['discard', 'Continue']);
  const whole = offer(NONE, { bytes: 0, raw: true }, { bytes: 0 });
  assert.equal(facts(whole).Download, 'Nothing from Steam, the files are here already');
  const second = offer(NONE, { bytes: 825 * 1024 ** 2, shared: false }, { bytes: 0, code: 'de_dust2', maps: [{ ...MAPS[0], installed: true }, MAPS[1]] });
  assert.deepEqual([second.title, facts(second).Files, facts(second).Download], ['Add Dust II', 'Only Dust II. The guns, players and sounds are here already', 'About 825 MB from Steam']);
});

test('no text asks for a Steam name or a password, and none is ever sent', () => {
  for (const file of ['../src/setup-panel.mjs', '../src/setup-ipc.cjs', '../index.html']) assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /password|type=.email|log ?in|sign ?in/i, file);
});

test('a running, stopped and failed job say what goes on and what can be done', () => {
  const running = setupView({ mode: 'job', info: INFO, state: job('building', { label: 'Mirage: lighting', progress: 0.314, secondsLeft: 900 }) });
  assert.deepEqual(running.bar, { value: 0.314, label: 'Mirage: lighting', side: '31%, about 15 minutes left' });
  const loading = bytes => setupView({ mode: 'job', info: INFO, state: job('fetching', { label: 'Downloading from Steam', progress: 0.2, secondsLeft: 900, bytes }) }).bar;
  assert.deepEqual(loading({ done: 620 * 1024 ** 2, total: 1.3 * GB }), { value: 0.2, label: 'Downloading from Steam, 620 MB of 1.3 GB', side: '20% in all, about 15 minutes left' });
  assert.equal(loading({ done: 20 * 1024 ** 2, total: null }).label, 'Downloading from Steam, 20 MB so far');
  assert.deepEqual(running.maps.map(row => row.note), ['In progress', 'Waiting']);
  assert.deepEqual(running.actions.map(action => action.id), ['cancel'], 'there is nothing to go back to');
  assert.deepEqual(setupView({ mode: 'job', info: INFO, state: job('building'), canClose: true }).actions.map(action => action.id), ['close', 'cancel']);
  assert.equal(setupView({ mode: 'job', info: INFO, state: job('building'), waiting: 'cancel' }).actions[0].disabled, true);

  const failed = setupView({ mode: 'job', info: INFO, state: job('failed', { progress: 0.4, message: 'The drive is full.', maps: { de_mirage: 'done', de_dust2: 'building' } }) });
  assert.equal(failed.text, 'The drive is full.');
  assert.deepEqual(failed.maps.map(row => row.note), ['Ready to play', 'Not finished']);
  assert.deepEqual(failed.actions.map(action => action.label), ['Continue', 'Open log', 'Close']);
  const refused = setupView({ mode: 'job', info: INFO, state: job('failed', { reason: 'steam-refused', raw: true, message: 'Steam does not hand out the files.' }) });
  assert.deepEqual(refused.actions.map(action => [action.label, Boolean(action.primary)]), [['I have CS2, choose its folder', true], ['Try again', false], ['Open log', false], ['Delete the downloaded files', false], ['Close', false]]);
  const early = setupView({ mode: 'job', info: INFO, state: job('failed', { message: 'x', log: '' }) });
  assert.deepEqual(early.actions.map(action => action.label), ['Try again', 'Close']);

  assert.equal(setupLine({ info: INFO, state: job('building', { label: 'Dust II: textures', progress: 0.56, secondsLeft: 610 }) }).text,
    'Setting up maps. Dust II: textures, 56%, about 11 minutes left.');
  assert.equal(setupLine({ info: INFO, state: job('done', { maps: { de_mirage: 'done', de_dust2: 'done' } }) }).text, 'Mirage and Dust II are ready to play.');
  const first = setupLine({ info: { ...INFO, wanted: ['de_dust2'], steam: { bytes: 825 * 1024 ** 2 } }, state: job('done', { steam: true, maps: { de_mirage: 'done' } }) });
  assert.deepEqual([first.text, first.actions.map(action => action.label)], ['Mirage is ready to play.', ['Add Dust II (825 MB)', 'Close']]);
  assert.deepEqual(setupLine({ info: INFO, state: job('done', { maps: { de_mirage: 'done' } }) }).actions.map(action => action.label), ['Add Dust II', 'Close'], 'nothing is downloaded for it');
  assert.equal(setupLine({ info: INFO, state: job('idle', { maps: {} }) }), null);
  assert.match(setupLine({ info: { ...INFO, maps: [{ ...MAPS[0], installed: true, extras: true }] }, state: job('idle', { maps: {} }) }).text, /pictures and sounds/);
});

test('everything the panel says is plain', () => {
  const views = [{ mode: 'looking' }, { mode: 'steam', info: INFO, found: { ok: false }, chosen: new Set(['de_mirage']) }, { mode: 'offer', info: INFO, found: FOUND, chosen: new Set(['de_mirage']) },
    ...['tools', 'fetching', 'building', 'cancelled', 'failed', 'done'].map(phase => ({ mode: 'job', info: INFO, state: job(phase) }))].map(setupView);
  const words = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.entries(value).filter(([key]) => key !== 'key').flatMap(([, entry]) => words(entry)) : [];
  for (const text of views.flatMap(words)) assert.doesNotMatch(text, /[!—]|\b(?:failed|error|invalid|extract|archive|vpk|pipeline)\b/i, text);
});

test('a screen reader hears each step once, seldom, and a finished map for sure', () => {
  const step = (label, maps) => job('building', { label, ...(maps && { maps }) });
  assert.equal(spokenChange(step('A'), step('A'), INFO), null);
  assert.deepEqual(spokenChange(step('A'), step('B'), INFO), { text: 'B.', important: false });
  assert.deepEqual(spokenChange(step('A'), step('B', { de_mirage: 'done', de_dust2: 'building' }), INFO), { text: 'Mirage is ready to play.', important: true });
  assert.equal(spokenChange(job('idle', { maps: {} }), step('A', { de_mirage: 'done', de_dust2: 'waiting' }), INFO).text, 'A.', 'a map that was there is no news');

  let now = 0, due = null;
  const said = [];
  const speak = createSpeaker(text => said.push(text), { every: 5000, now: () => now, later: (run, ms) => { due = { run, at: now + ms }; } });
  speak({ text: 'one' });
  now = 1000; speak({ text: 'two' });
  now = 2000; speak({ text: 'ready', important: true });
  now = 3000; speak({ text: 'three' });
  assert.deepEqual(said, ['one']);
  assert.equal(due.at, 5000);
  now = 5000; due.run();
  assert.deepEqual(said, ['one', 'ready']);
});

/** The panel on a stand-in page, with a main process that answers what the test says. */
function lobby(t, { info = INFO, find = FOUND, state = job('idle', { maps: {} }) } = {}) {
  const page = createPage();
  t.after(page.restore);
  const calls = [];
  const main = { info, find, state, reply: { ok: true } };
  let told;
  const api = { info: async maps => { calls.push(['info', maps]); return main.info; }, find: async () => main.find, chooseFolder: async () => main.folder ?? null,
    start: async details => { calls.push(['start', details]); if (main.reply.ok) main.state = job('tools'); return main.reply; },
    cancel: async () => { calls.push(['cancel']); }, discard: async () => { calls.push(['discard']); main.state = job('idle', { maps: {} }); }, state: async () => main.state, openLog: async () => { calls.push(['log']); }, onState: run => { told = run; } };
  const [root, line, live] = ['setup', 'line', 'live'].map(id => page.element(id));
  const shown = { ready: 0, files: 0, hasMaps: false };
  const panel = createSetupPanel({ api, root, line, live, onChange: () => {}, onReady: () => { shown.ready += 1; }, onFiles: () => { shown.files += 1; },
    speaker: say => change => { if (change) say(change.text); } });
  const button = id => root.querySelectorAll('button').find(node => node.dataset.setup === id);
  const update = (hasMaps = shown.hasMaps, visible = true) => { shown.hasMaps = hasMaps; panel.update({ visible, hasMaps }); };
  return { panel, root, line, live, main, calls, shown, button, update, tell: next => told(main.state = next),
    title: () => root.querySelector('h2')?.textContent, box: code => root.querySelectorAll('input').find(node => node.dataset.setupMap === code) };
}

test('from the button to a finished map', async t => {
  const page = lobby(t);
  await page.panel.begin();
  page.update();
  assert.equal(page.panel.open, false);
  assert.equal(page.panel.offered, true);
  await page.panel.show();
  assert.equal(page.title(), 'Set up maps');
  assert.equal(page.calls.some(([name]) => name === 'start'), false, 'nothing begins by itself');
  page.box('de_dust2').checked = false;
  page.box('de_dust2').onchange();
  await settle();
  assert.deepEqual(page.calls.at(-1), ['info', ['de_mirage']], 'the costs are asked for again');
  page.button('start').click();
  await settle();
  assert.deepEqual(page.calls.at(-1), ['start', { folder: FOUND.folder, maps: ['de_mirage'] }]);
  assert.equal(page.title(), 'Setting up maps');
  assert.equal(page.panel.offered, false);
  assert.equal(page.panel.making('local-mirage'), true);
  page.tell(job('building', { label: 'Mirage: lighting', progress: 0.5 }));
  assert.equal(page.root.querySelector('div').children.length, 2);
  page.tell(job('building', { label: 'Dust II: textures', progress: 0.6, maps: { de_mirage: 'done', de_dust2: 'building' } }));
  assert.equal(page.shown.ready, 1);
  assert.equal(page.live.textContent, 'Mirage is ready to play.');
  assert.equal(page.panel.open, false, 'the maps come back');
  assert.equal(page.panel.making('local-mirage'), false);
  assert.equal(page.line.hidden, false);
  page.update(true);
  page.line.querySelector('button').click();
  assert.equal(page.title(), 'Setting up maps');
  page.button('cancel').click();
  assert.equal(page.button('cancel').textContent, 'Stopping');
  page.tell(job('cancelled', { progress: 0.6, maps: { de_mirage: 'done', de_dust2: 'building' } }));
  assert.equal(page.panel.making('local-dust2'), true, 'half a map is no map');
  page.button('continue').click();
  await settle();
  assert.deepEqual(page.calls.at(-1), ['start', { maps: ['de_mirage', 'de_dust2'] }]);
});

test('a missing game is fetched from Steam or looked for by hand, and Escape goes back', async t => {
  const page = lobby(t, { find: NONE });
  await page.panel.begin();
  page.update();
  await page.panel.show();
  assert.equal(page.title(), 'Set up Mirage');
  assert.deepEqual(page.calls.at(-1), ['info', ['de_mirage']], 'one map at a time');
  assert.equal(page.calls.some(([name]) => name === 'start'), false, 'nothing begins by itself');
  page.button('folder').click();
  await settle();
  assert.equal(page.title(), 'Set up Mirage', 'the folder window was closed again');
  page.main.folder = { ok: false, reason: 'not-cs2', message: 'This is not the Counter-Strike 2 folder.' };
  page.button('folder').click();
  await settle();
  assert.match(page.root.querySelector('p').textContent, /^This is not the Counter-Strike 2 folder\. cs-sim can download/);
  page.main.folder = FOUND;
  page.button('folder').click();
  await settle();
  assert.match(page.root.querySelector('p').textContent, /^CS2 was found in D:/);
  // The game folder is looked at again when the work starts.
  page.main.reply = { ok: false, reason: 'updating', message: 'Steam is updating the game.' };
  page.button('start').click();
  await settle();
  assert.match(page.root.querySelector('p').textContent, /^Steam is updating the game\. Or cs-sim can download/);
  page.main.reply = { ok: true };
  page.button('steam').click();
  await settle();
  assert.deepEqual(page.calls.at(-1), ['start', { steam: true, maps: ['de_mirage'] }]);
  // Steam says no: the installed game is the way out, for the same maps.
  page.tell(job('failed', { reason: 'steam-refused', raw: true, message: 'Steam does not hand out the files.', maps: { de_mirage: 'waiting' } }));
  page.button('folder').click();
  await settle();
  assert.match(page.root.querySelector('p').textContent, /^CS2 was found in D:/);
  assert.equal(page.box('de_mirage').checked, true);
  page.root.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(page.panel.open, false);
});

test('the next map is offered when the first is ready, and unwanted files can be deleted', async t => {
  const page = lobby(t, { find: NONE });
  await page.panel.begin();
  page.update(true);
  page.tell(job('building', { steam: true, maps: { de_mirage: 'building' } }));
  page.main.info = { ...INFO, maps: [{ ...MAPS[0], installed: true }, MAPS[1]], wanted: ['de_dust2'], steam: { ...INFO.steam, bytes: 825 * 1024 ** 2, shared: false } };
  page.tell(job('done', { steam: true, maps: { de_mirage: 'done' } }));
  await settle();
  const [add, close] = page.line.querySelectorAll('button');
  assert.deepEqual([add.textContent, close.textContent], ['Add Dust II (825 MB)', 'Close']);
  add.click();
  await settle();
  assert.equal(page.title(), 'Add Dust II');
  page.button('steam').click();
  await settle();
  assert.deepEqual(page.calls.findLast(([name]) => name === 'start'), ['start', { steam: true, maps: ['de_dust2'] }]);
  page.tell(job('cancelled', { progress: 0.1, raw: true, steam: true, maps: { de_dust2: 'waiting' } }));
  page.button('discard').click();
  await settle();
  assert.ok(page.calls.some(([name]) => name === 'discard'));
  assert.deepEqual([page.panel.open, page.line.hidden], [false, true]);
});

test('pictures and sounds that come after the first map are told once', async t => {
  const page = lobby(t);
  await page.panel.begin();
  page.update(true);
  const maps = (de_mirage, de_dust2) => ({ de_mirage, de_dust2 });
  const step = (map, states) => page.tell(job('building', { map, maps: states }));
  step(null, maps('waiting', 'waiting'));
  step('de_mirage', maps('building', 'waiting'));
  assert.equal(page.shown.files, 0, 'the first map brings everything');
  step(null, maps('done', 'waiting'));
  step(null, maps('done', 'waiting'));
  assert.equal(page.shown.files, 0);
  step('de_dust2', maps('done', 'building'));
  assert.equal(page.shown.files, 1);
  page.tell(job('done', { maps: maps('done', 'done') }));
  assert.equal(page.shown.files, 1);
});

test('one missing map is offered alone', async t => {
  const page = lobby(t);
  await page.panel.begin();
  page.update(true);
  assert.equal(page.panel.makes('local-dust2'), true);
  assert.equal(page.panel.makes('local-nuke'), false);
  await page.panel.show('de_dust2');
  assert.deepEqual([page.box('de_mirage').checked, page.box('de_dust2').checked], [false, true]);
});

test('a reloaded page finds the job as it is', async t => {
  const page = lobby(t, { state: job('building', { label: 'Mirage: lighting', progress: 0.3 }) });
  await page.panel.begin();
  page.update(false);
  assert.equal(page.title(), 'Setting up maps', 'with no maps it is shown whole');
  assert.equal(page.shown.ready, 0);

  const later = lobby(t, { state: job('building', { progress: 0.6, maps: { de_mirage: 'done', de_dust2: 'building' } }) });
  await later.panel.begin();
  later.update(true);
  assert.equal(later.panel.open, false, 'beside the maps it is a line');
  assert.equal(later.line.hidden, false);
  // Nothing is drawn while the player is in a game, and the line is right when they come back.
  later.update(true, false);
  later.tell(job('failed', { progress: 0.7, message: 'x', maps: { de_mirage: 'done', de_dust2: 'building' } }));
  later.update(true);
  assert.match(later.line.querySelector('span').textContent, /did not finish/);
});

test('a map left half made in an earlier run is not listed, and can be gone on with', async t => {
  const page = lobby(t, { info: { ...INFO, maps: [{ ...MAPS[0], installed: true }, { ...MAPS[1], unfinished: true }] } });
  await page.panel.begin();
  assert.deepEqual(['local-mirage', 'local-dust2'].map(page.panel.making), [false, true]);
  page.update(true);
  assert.equal(page.panel.open, false);
  assert.equal(page.line.querySelector('span').textContent, 'Dust II is not finished yet.');
  page.line.querySelector('button').click();
  await settle();
  assert.equal(page.title(), 'Add Dust II');
  assert.equal(page.box('de_dust2').checked, true);
  assert.equal(page.box('de_mirage'), undefined);

  const empty = lobby(t, { info: { ...INFO, maps: [{ ...MAPS[0], unfinished: true }, MAPS[1]] } });
  await empty.panel.begin();
  empty.update(false);
  assert.deepEqual([empty.panel.open, empty.line.hidden, empty.panel.offered], [false, true, true], 'the empty list has the button');
});

test('without the set-up nothing is offered', async t => {
  for (const info of [null, { available: false, maps: [] }]) {
    const page = lobby(t, { info });
    await page.panel.begin();
    page.update();
    await page.panel.show();
    assert.deepEqual([page.panel.open, page.panel.offered, page.panel.makes('local-mirage'), page.line.hidden], [false, false, false, true]);
  }
  const page = createPage();
  t.after(page.restore);
  const panel = createSetupPanel({ root: page.element('a'), line: page.element('b'), live: page.element('c') });
  await panel.begin();
  panel.update({ visible: true, hasMaps: false });
  assert.equal(panel.offered, false);
});
