import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buyNote, createSetupPanel, createSpeaker, durationText, setupLine, setupView, sizeText, spokenChange, timeLeftText } from '../src/setup-panel.mjs';
import { createPage } from './fake-dom.mjs';

const GB = 1024 ** 3;
const MAPS = [{ code: 'de_mirage', id: 'local-mirage', name: 'Mirage', download: 489 * 1024 ** 2, size: 220 * 1024 ** 2, seconds: 193, installed: false },
  { code: 'de_dust2', id: 'local-dust2', name: 'Dust II', download: 825 * 1024 ** 2, size: 450 * 1024 ** 2, seconds: 512, installed: false }];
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
  const view = setupView({ mode: 'offer', info: INFO, found: FOUND, chosen: new Set(['de_mirage', 'de_dust2']), unfolded: true });
  assert.equal(view.text, `CS2 was found in ${FOUND.folder}. Nothing of the game has to be downloaded. cs-sim only reads the folder and changes nothing in it. Beside each map is the room it takes and about how long it takes to make.`);
  assert.deepEqual(view.facts.map(fact => [fact.label, fact.value]), [['Maps', 'Mirage and Dust II, the common guns, one player for each side, sounds'], ['Download', '190 MB of free tools that make the maps'],
    ['Disk space', '5.0 GB needed, 20 GB free'], ['Time', 'About 25 minutes, longer on a slower computer']]);
  assert.deepEqual(rowsOf(view).map(row => [row.name, row.on, row.note]), [['Mirage', true, '220 MB, 4 min'], ['Dust II', true, '450 MB, 9 min']]);
  assert.deepEqual(view.actions.map(action => action.label), ['Set up maps', 'Choose another folder', 'Cancel']);

  const none = setupView({ mode: 'offer', info: INFO, found: FOUND, chosen: new Set() });
  assert.equal(none.actions[0].disabled, true);
  assert.deepEqual(none.facts.map(fact => [fact.value, linksOf(fact)]), [['None chosen', ['more']]], 'the list can still be opened');

  const short = setupView({ mode: 'offer', info: { ...INFO, diskFree: 3 * GB }, found: FOUND, chosen: new Set(['de_mirage']) });
  assert.equal(short.facts.find(fact => fact.label === 'Disk space').warn, true);
  assert.match(short.after, /Free up some space/);

  const ready = setupView({ mode: 'offer', info: { ...INFO, bytes: 0, seconds: null, diskFree: null, steam: { shared: false }, maps: [{ ...MAPS[0], installed: true }, MAPS[1]] }, found: FOUND, chosen: new Set(['de_dust2']) });
  assert.deepEqual(ready.facts.map(fact => fact.value), ['Dust II', '5.0 GB needed']);
  assert.match(ready.text, /\. Nothing has to be downloaded\./);
  assert.deepEqual([ready.title, ready.actions[0].label], ['Add Dust II', 'Add Dust II']);
  assert.deepEqual([ready.groups, linksOf(ready.facts[0])], [undefined, []], 'what is installed is not offered again');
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
  assert.deepEqual([linksOf(begun.facts[1]), begun.actions[0].label], [['discard'], 'Continue']);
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

const rowsOf = view => (view.groups ?? []).flatMap(group => group.rows);
const linksOf = fact => (fact.links ?? []).map(link => link.id);

/** The panel on a stand-in page, with a main process that answers what the test says. */
function lobby(t, { info = INFO, find = FOUND, state = job('idle', { maps: {} }) } = {}) {
  const page = createPage();
  t.after(page.restore);
  const calls = [], lists = [];
  const main = { info, find, state, reply: { ok: true } };
  let told;
  const api = { info: async (maps, guns) => { calls.push(['info', maps, ...guns ? [guns] : []]); return main.info; }, playing: async on => { calls.push(['playing', on]); }, find: async () => main.find, chooseFolder: async () => main.folder ?? null,
    start: async details => { calls.push(['start', details]); if (main.reply.ok) main.state = job('tools'); return main.reply; },
    cancel: async () => { calls.push(['cancel']); }, discard: async () => { calls.push(['discard']); main.state = job('idle', { maps: {} }); }, state: async () => main.state, openLog: async () => { calls.push(['log']); }, onState: run => { told = run; } };
  const [root, line, live] = ['setup', 'line', 'live'].map(id => page.element(id));
  const shown = { begun: 0, ready: 0, files: 0, hasMaps: false };
  const panel = createSetupPanel({ api, root, line, live, onChange: () => {}, onBegin: () => { shown.begun += 1; }, onReady: () => { shown.ready += 1; }, onFiles: () => { shown.files += 1; }, onList: () => { lists.push(1); },
    kinds: KINDS, speaker: say => change => { if (change) say(change.text); } });
  const button = id => root.querySelectorAll('button').find(node => node.dataset.setup === id);
  const update = (hasMaps = shown.hasMaps, visible = true) => { shown.hasMaps = hasMaps; panel.update({ visible, hasMaps }); };
  return { element: id => page.element(id), panel, root, line, live, main, calls, lists, shown, button, update, tell: next => told(main.state = next),
    title: () => root.querySelector('h2')?.textContent, box: code => root.querySelectorAll('input').find(node => node.dataset.setupMap === code) };
}

test('from the button to a finished map', async t => {
  const page = lobby(t);
  await page.panel.begin();
  page.update();
  assert.equal(page.panel.open, false);
  assert.equal(page.panel.offered, true);
  await page.panel.show();
  assert.equal(page.title(), 'Set up Mirage', 'a small set to begin with');
  assert.equal(page.calls.some(([name]) => name === 'start'), false, 'nothing begins by itself');
  assert.equal(page.box('de_dust2'), undefined, 'the other maps are folded away');
  page.button('more').click();
  assert.deepEqual([page.box('de_mirage').checked, page.box('de_dust2').checked, page.button('more').textContent], [true, false, 'Hide the list']);
  const tick = on => { page.box('de_dust2').checked = on; page.box('de_dust2').onchange(); };
  tick(true);
  await settle();
  assert.deepEqual([page.title(), page.calls.at(-1)], ['Set up maps', ['info', ['de_mirage', 'de_dust2']]], 'the costs are asked for again');
  tick(false);
  await settle();
  assert.deepEqual(page.calls.at(-1), ['info', ['de_mirage']]);
  page.button('start').click();
  await settle();
  assert.deepEqual(page.calls.at(-1), ['start', { folder: FOUND.folder, maps: ['de_mirage'] }]);
  assert.equal(page.title(), 'Setting up maps');
  assert.equal(page.shown.begun, 1, 'the list of maps to add can close');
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
  assert.deepEqual(page.calls.at(-1), ['info', ['de_mirage']], 'a small set to begin with');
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
  assert.equal(page.title(), 'Set up Mirage');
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

const MANY = ['Mirage', 'Dust II', 'Nuke', 'Office', 'Train', 'Cache'].map((name, index) => ({ code: `m${index}`, id: `local-${index}`, name, installed: false }));
const many = (...installed) => ({ ...INFO, maps: MANY.map(row => ({ ...row, installed: installed.includes(row.code) })) });

test('after the second map no other one is pushed, but one can be picked from the list', async t => {
  const line = info => setupLine({ info, state: job('done', { maps: { m0: 'done' } }) }).actions.map(action => action.label);
  assert.deepEqual(line(many('m0')), ['Add Dust II', 'Close']);
  assert.deepEqual(line(many('m0', 'm1')), ['Add another map', 'Close']);
  assert.deepEqual(line(many(...MANY.map(row => row.code))), ['Close']);
  assert.deepEqual(setupLine({ info: many('m0', 'm2'), state: job('done', { maps: { m2: 'done' } }) }).actions[0].label, 'Add another map', 'Mirage was there before');
  const page = lobby(t, { info: many('m0', 'm1') });
  await page.panel.begin();
  page.update(true);
  page.tell(job('building', { maps: { m1: 'building' } }));
  page.tell(job('done', { maps: { m1: 'done' } }));
  await settle();
  page.line.querySelector('button').click();
  assert.deepEqual([page.lists.length, page.line.hidden, page.panel.open], [1, true, false]);
});

test('maps this version of the game does not have are not offered, and a picked one is named', async t => {
  const offer = chosen => setupView({ mode: 'offer', info: many('m0'), found: { ...FOUND, absent: ['m4', 'm5'] }, chosen: new Set(chosen), unfolded: true });
  assert.deepEqual(rowsOf(offer(['m1'])).map(row => [row.name, row.on, row.disabled, row.note]), [['Mirage', true, true, 'Installed'], ['Dust II', true, false, ''], ['Nuke', false, false, ''], ['Office', false, false, '']]);
  const lost = offer(['m5']);
  assert.match(lost.text, /but this version of it does not have Cache\. Beside/);
  assert.deepEqual([lost.actions[0].disabled, lost.facts.map(fact => fact.value)], [true, ['None chosen']]);
  const page = lobby(t, { info: many('m0'), find: { ...FOUND, absent: ['m5'] } });
  await page.panel.begin();
  page.update(true);
  await page.panel.show('m5');
  page.button('more').click();
  page.box('m2').checked = true;
  page.box('m2').onchange();
  await settle();
  page.button('start').click();
  await settle();
  assert.deepEqual(page.calls.findLast(([name]) => name === 'start')[1].maps, ['m2']);
  const gone = setupView({ mode: 'job', info: many('m0'), state: job('failed', { reason: 'no-map', progress: 0.1, message: 'x', maps: { m5: 'waiting' } }) });
  assert.deepEqual([gone.actions[0].label, gone.after], ['Choose another map', '']);
});

test('several maps are named, many are counted, and the shared things only when they have to be made', () => {
  const maps = (chosen, shared) => setupView({ mode: 'offer', info: { ...many('m0'), steam: { ...INFO.steam, shared } }, found: FOUND, chosen: new Set(chosen) }).facts[0].value;
  assert.equal(maps(['m1', 'm2'], false), 'Dust II and Nuke');
  assert.equal(maps(['m1', 'm2', 'm3', 'm4'], false), '4 maps');
  assert.equal(maps(['m1'], true), 'Dust II, the common guns, one player for each side, sounds');
});

test('from Steam another map is picked from the list, and what came for one is not taken for another', async t => {
  const page = lobby(t, { find: NONE, info: { ...many('m0'), steam: { ...INFO.steam, raw: true, other: true, shared: false } } });
  await page.panel.begin();
  page.update(true);
  await page.panel.show('m2');
  assert.deepEqual([page.title(), page.button('steam').textContent, page.button('discard').textContent], ['Add Nuke', 'Download from Steam', 'Delete it now']);
  assert.equal(page.root.querySelectorAll('input').length, 0, 'the list is folded');
  page.button('more').click();
  assert.deepEqual(page.root.querySelectorAll('input').map(box => [box.dataset.setupMap, box.checked, box.disabled]), [['m0', true, true], ['m1', false, false], ['m2', true, false], ['m3', false, false], ['m4', false, false], ['m5', false, false]]);
  for (const [code, on] of [['m3', true], ['m2', false], ['m5', true]]) { page.box(code).checked = on; page.box(code).onchange(); }
  await settle();
  page.button('steam').click();
  await settle();
  assert.deepEqual(page.calls.findLast(([name]) => name === 'start'), ['start', { steam: true, maps: ['m3', 'm5'] }]);
});

test('all maps are a list with what each takes, and the ticked ones are summed', async t => {
  const info = { ...INFO, maps: [{ ...MAPS[0], installed: true }, MAPS[1], { code: 'ar_shoots', id: 'local-shoots', name: 'Shoots', download: GB, size: 400 * 1024 ** 2, seconds: 606, installed: false }], bytes: 0, steam: { ...INFO.steam, shared: false } };
  const view = setupView({ mode: 'steam', info, found: NONE, chosen: new Set(['de_dust2', 'ar_shoots']), unfolded: true });
  assert.deepEqual(view.groups.map(group => [group.label, group.rows.map(row => [row.name, row.note, row.on, row.disabled])]), [['Maps', [['Mirage', 'Installed', true, true], ['Dust II', '825 MB, 9 min', true, false]]], ['Arms race', [['Shoots', '1.0 GB, 11 min', true, false]]]]);
  assert.match(view.text, /Beside each map is its download/);
  assert.deepEqual(view.facts.map(fact => fact.value), ['Dust II and Shoots. The guns, players and sounds are here already', 'About 1.3 GB from Steam', '6.0 GB while it works, 1.5 GB afterwards, 20 GB free', 'About 25 minutes to make the maps, and the downloads on top, longer on a slower computer']);
  assert.match(view.after, /^You can play a map as soon as it is ready\./);

  const page = lobby(t, { info, find: NONE });
  await page.panel.begin();
  page.update(true);
  await page.panel.show('de_dust2');
  assert.equal(page.panel.picking, true);
  page.button('more').click();
  assert.equal(page.button('all').textContent, 'Pick all');
  page.button('all').click();
  await settle();
  assert.deepEqual([page.button('all').textContent, document.activeElement, page.calls.at(-1)], ['Pick none', page.button('all'), ['info', ['de_dust2', 'ar_shoots']]]);
  page.button('all').click();
  await settle();
  assert.deepEqual([page.button('steam').disabled, page.root.querySelectorAll('input').filter(box => box.checked).map(box => box.dataset.setupMap)], [true, ['de_mirage']]);
  // The first tick brings the sums back. The keyboard stays on its box.
  page.box('ar_shoots').focus();
  page.box('ar_shoots').checked = true;
  page.box('ar_shoots').onchange();
  assert.equal(document.activeElement, page.box('ar_shoots'));
  assert.equal(page.title(), 'Add Shoots');
});

test('while maps are made another one can be added to them', async t => {
  const running = (maps, more) => job('building', { steam: true, label: 'Dust II: textures', progress: 0.3, maps, ...more });
  const page = lobby(t, { info: many('m0'), state: running({ m0: 'done', m1: 'building', m2: 'waiting' }) });
  await page.panel.begin();
  page.update(true);
  await page.panel.show('m2');
  assert.equal(page.title(), 'Setting up maps', 'it is among them already');
  await page.panel.show('m4');
  assert.deepEqual([page.title(), page.root.querySelectorAll('button').map(node => node.textContent)], ['Add Train', ['More maps', 'Add it too', 'Back to the maps']]);
  page.button('queue').click();
  await settle();
  assert.deepEqual(page.calls.findLast(([name]) => name === 'start'), ['start', { maps: ['m4'] }]);
  page.tell(running({ m0: 'done', m1: 'building', m2: 'waiting', m4: 'waiting' }));
  await page.panel.show('m4');
  page.button('maps').click();
  await settle();
  assert.deepEqual(page.root.querySelectorAll('input').map(box => [box.dataset.setupMap, box.checked, box.disabled]), [['m0', true, true], ['m1', true, true], ['m2', true, true], ['m3', false, false], ['m4', true, true], ['m5', false, false]]);
  // The work ends while they are still being picked: then it is a new one.
  page.box('m5').checked = true;
  page.box('m5').onchange();
  page.tell(job('failed', { progress: 0.9, message: 'x', maps: { m0: 'done', m1: 'failed', m2: 'done', m4: 'done' } }));
  await settle();
  assert.deepEqual([page.title(), page.box('m5').checked, page.button('start').disabled], ['Add Cache', true, false]);
});

test('a map that was left out is named, and only what did not work out is tried again', () => {
  const view = setupView({ mode: 'job', info: many('m0'), state: job('failed', { progress: 0.9, message: 'x', maps: { m0: 'done', m1: 'failed', m2: 'done' } }), canClose: true });
  assert.deepEqual([view.maps.map(row => row.note), view.actions[0].label, view.after], [['Ready to play', 'Not made', 'Ready to play'], 'Try again', '']);
  const waiting = setupView({ mode: 'job', info: many('m0'), state: job('cancelled', { progress: 0.9, maps: { m0: 'done', m1: 'failed', m2: 'waiting' } }) });
  assert.deepEqual([waiting.actions[0].label, waiting.maps.at(-1).note], ['Continue', 'Not finished']);
  const line = info => setupLine({ info, state: job('idle', { maps: {} }) }).text;
  const open = (...codes) => ({ ...many('m0'), maps: many('m0').maps.map(row => ({ ...row, unfinished: codes.includes(row.code) })) });
  assert.deepEqual([line(open('m1', 'm2')), line(open('m1', 'm2', 'm3', 'm4'))], ['Dust II and Nuke are not finished yet.', '4 maps are not finished yet.']);
  assert.equal(setupLine({ info: many(), state: job('done', { maps: Object.fromEntries(MANY.map(row => [row.code, 'done'])) }) }).text, '6 maps are ready to play.');
});

test('pictures and sounds that come after the first map are told once', async t => {
  const page = lobby(t);
  await page.panel.begin();
  page.update(true);
  const maps = (de_mirage, de_dust2) => ({ de_mirage, de_dust2 });
  const step = (map, states, extras = false) => page.tell(job('building', { map, maps: states, extras }));
  step(null, maps('waiting', 'waiting'));
  step('de_mirage', maps('building', 'waiting'));
  assert.equal(page.shown.files, 0, 'the first map brings everything');
  step(null, maps('done', 'waiting'), true);
  step(null, maps('done', 'waiting'), true);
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
  assert.equal(page.title(), 'Set up Dust II');
  page.button('more').click();
  assert.deepEqual([page.box('de_mirage').checked, page.box('de_dust2').checked], [false, true]);
  page.panel.show('de_mirage');
  await settle();
  assert.equal(page.box('de_mirage'), undefined, 'folded again');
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
  assert.equal(page.button('more'), undefined, 'there is no other one to tick');

  const empty = lobby(t, { info: { ...INFO, maps: [{ ...MAPS[0], unfinished: true }, MAPS[1]] } });
  await empty.panel.begin();
  empty.update(false);
  assert.deepEqual([empty.panel.open, empty.line.hidden, empty.panel.offered], [false, true, true], 'the empty list has the button');
  // Which goes on with what was begun, not with the first of the list.
  const other = lobby(t, { find: NONE, info: { ...many(), maps: many().maps.map(row => ({ ...row, unfinished: row.code === 'm2' })) } });
  await other.panel.begin();
  other.update(false);
  await other.panel.show();
  assert.deepEqual([other.title(), other.calls.at(-1)], ['Set up Nuke', ['info', ['m2']]]);
  const several = lobby(t, { find: NONE, info: { ...many(), maps: many().maps.map(row => ({ ...row, unfinished: ['m2', 'm4'].includes(row.code) })) } });
  await several.panel.begin();
  several.update(false);
  await several.panel.show();
  assert.deepEqual(several.calls.at(-1), ['info', ['m2', 'm4']], 'with all that were begun');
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

const MB = 1024 ** 2;
const KINDS = [{ label: 'Rifles', has: slot => slot === 53 }, { label: 'SMGs', has: slot => slot === 60 }, { label: 'Knives', has: slot => slot === 75 || slot === 80 }, { label: 'Grenades', has: () => false }];
const GUNS = [[53, 'Galil AR', 55, 78], [60, 'MP9', 47, 66], [75, 'Flip Knife', 7, 14], [80, 'Falchion Knife', 8, 20]].map(([slot, name, download, size]) => ({ slot, name, kind: slot < 74 ? 'gun' : 'knife', download: download * MB, size: size * MB, installed: false, unfinished: false }));
const HAVE = { ...INFO, bytes: 0, maps: [{ ...MAPS[0], installed: true, takes: true }, { ...MAPS[1], takes: false }], weapons: GUNS, seconds: 70,
  steam: { bytes: 114 * MB, have: 0, raw: false, other: false, shared: false, freeBytes: 1.1 * GB, keptBytes: 144 * MB }, freeBytes: 0.9 * GB };
const armed = (phase, weapons, more = {}) => job(phase, { maps: {}, weapons, ...more });
const facts = view => Object.fromEntries(view.facts.filter(fact => fact.value).map(fact => [fact.label, fact.value]));
const list = (more = {}) => setupView({ mode: 'weapons', info: HAVE, found: NONE, state: armed('idle', {}), kinds: KINDS, ...more });

test('the weapons that are not there are a list, each with what it takes', () => {
  const view = list();
  assert.deepEqual(view.groups.map(group => [group.label, group.rows.map(row => [row.name, row.note, row.on])]), [['Rifles', [['Galil AR', '55 MB', false]]], ['SMGs', [['MP9', '47 MB', false]]],
    ['Knives', [['Flip Knife', '7 MB', false], ['Falchion Knife', '8 MB', false]]]], 'an empty group is not named');
  assert.equal(view.text, 'CS2 was not found on this computer. cs-sim can download the files it needs from Steam, without an account. The sizes are the downloads.');
  assert.deepEqual([facts(view), view.actions[0].disabled], [{}, true], 'nothing is ticked, so nothing can begin');
  const two = list({ guns: new Set([53, 60]), inBuy: true });
  assert.deepEqual(facts(two), { Weapons: 'Galil AR and MP9', Download: 'About 114 MB from Steam', 'Disk space': '1.1 GB while it works, 144 MB afterwards, 20 GB free', Time: 'About 2 minutes to make them, longer on a slower computer' });
  assert.equal(two.after, 'The download starts now and goes on while you play. The weapons are made when you are back in the lobby, so that nothing slows the round down.');
  assert.deepEqual(two.actions.map(action => action.label), ['Download from Steam', 'I have CS2, choose its folder', 'Back to your weapons']);
  assert.equal(two.key, list({ inBuy: true }).key, 'a tick does not draw the list anew');
  const four = list({ guns: new Set(GUNS.map(row => row.slot)) });
  assert.equal(facts(four).Weapons, '4 weapons');
  assert.match(four.after, /^They are in the buy menu when they are ready\. No weapon is made while you play\.$/);
  // From the installed game nothing is downloaded, and the sizes are those on the drive.
  const own = list({ found: FOUND, guns: new Set([75]) });
  assert.equal(own.text, `They are made from CS2 in ${FOUND.folder}. Nothing of the game has to be downloaded. The sizes are the room each takes on this drive.`);
  assert.deepEqual([own.groups[0].rows[0].note, facts(own).Download, own.actions[0].label, own.actions.length], ['78 MB', undefined, 'Add Flip Knife', 2]);
  const short = list({ info: { ...HAVE, diskFree: GB }, guns: new Set([53]) });
  assert.deepEqual([short.warn, short.after], [true, 'There may not be enough room on this drive. Free up some space first.']);
  // The answer about the ticked ones takes a moment.
  const early = list({ info: { ...HAVE, guns: [], steam: null, freeBytes: 0 }, guns: new Set([53]) }), next = list({ info: { ...HAVE, guns: [53] }, guns: new Set([53, 60]) });
  assert.deepEqual([facts(early), early.actions[0].disabled, early.after], [{ Weapons: 'Galil AR' }, true, '']);
  assert.deepEqual([facts(next)['Disk space'] !== undefined, next.actions[0].disabled, list({ info: { ...HAVE, guns: [60, 53] }, guns: new Set([53, 60]) }).actions[0].disabled], [true, true, false]);
  const begun = list({ info: { ...HAVE, steam: { ...HAVE.steam, have: 20 * MB, raw: true } }, guns: new Set([53]) });
  assert.deepEqual([begun.actions[0].label, begun.facts[1].links[0].id, facts(begun).Download], ['Continue', 'discard', 'About 114 MB from Steam, 20 MB of it is here already']);
});

test('while something is made more weapons can be ticked, and those that wait are shown as such', () => {
  const view = list({ state: armed('fetching', { 53: 'waiting' }, { steam: true }), found: null, guns: new Set([75]) });
  assert.deepEqual(view.groups.flatMap(group => group.rows).map(row => [row.name, row.note, row.on, row.disabled]), [['Galil AR', 'Waiting', true, true], ['MP9', '47 MB', false, false], ['Flip Knife', '7 MB', true, false], ['Falchion Knife', '8 MB', false, false]]);
  assert.deepEqual([view.text, view.after, view.actions.map(action => action.label)], ['The sizes are the downloads.', 'It comes after what is being made now.', ['Add it too', 'Back to the maps']]);
});

test('a job for weapons says so, that it waits, and what came of it', () => {
  const show = (state, more) => setupView({ mode: 'job', info: HAVE, state, canClose: true, ...more });
  const making = show(armed('building', { 53: 'building', 60: 'waiting' }, { label: 'Making the Galil AR', progress: 0.5 }));
  assert.deepEqual([making.title, making.maps.map(row => [row.name, row.note]), making.bar.label], ['Adding weapons', [['Galil AR', 'In progress'], ['MP9', 'Waiting']], 'Making the Galil AR']);
  assert.match(making.after, /^No weapon is made while you play\./);
  const held = show(armed('building', { 53: 'waiting' }, { label: 'Making the Galil AR', held: true }), { inBuy: true });
  assert.equal(held.bar.label, 'Waiting until you are back in the lobby');
  assert.match(show(armed('fetching', { 53: 'waiting' }), { inBuy: true }).text, /^The download goes on while you play\. The weapons are made when you are back/);
  assert.equal(show(job('building', { weapons: { 53: 'waiting' } })).title, 'Setting up maps', 'a map comes first');
  const stopped = show(armed('cancelled', { 53: 'done', 60: 'waiting' }, { progress: 0.5 }));
  assert.deepEqual([stopped.title, stopped.maps.map(row => row.note), stopped.actions[0].label], ['Adding weapons was stopped', ['Ready', 'Not finished'], 'Continue']);
  const lost = show(armed('failed', { 53: 'failed' }, { progress: 0.9, message: 'Galil AR could not be made. The log says why.' }));
  assert.deepEqual([lost.title, lost.text, lost.maps[0].note, lost.actions[0].label, lost.after], ['Adding weapons did not finish', 'Galil AR could not be made. The log says why.', 'Not made', 'Try again', '']);

  const line = state => setupLine({ info: HAVE, state });
  assert.equal(line(armed('building', { 53: 'building' }, { label: 'Making the Galil AR', progress: 0.5 })).text, 'Adding weapons. Making the Galil AR, 50%.');
  assert.deepEqual([line(armed('done', { 53: 'done', 60: 'done' })).text, line(armed('done', { 53: 'done', 60: 'done' })).actions.map(action => action.label)], ['Galil AR and MP9 are in the buy menu now.', ['Close']]);
  const part = line(armed('done', { 53: 'failed', 60: 'done' }, { message: 'Galil AR could not be made. The log says why.' }));
  assert.deepEqual([part.text, part.actions.map(action => action.label)], ['MP9 is in the buy menu now. Galil AR could not be made. The log says why.', ['Open log', 'Close']]);
  assert.equal(line(job('done', { maps: { de_mirage: 'done' }, weapons: { 53: 'done' } })).text, 'Mirage is ready to play. Galil AR is in the buy menu now.');
  assert.equal(setupLine({ info: { ...HAVE, weapons: GUNS.map(row => ({ ...row, unfinished: row.slot === 53 })) }, state: armed('idle', {}) }).text, 'Galil AR is not finished yet.');

  const note = state => buyNote({ info: HAVE, state });
  assert.equal(note(armed('idle', {})), '');
  assert.equal(note(armed('fetching', { 53: 'waiting' }, { label: 'Downloading from Steam', progress: 0.31, bytes: { done: 20 * MB, total: 60 * MB } })), 'Downloading from Steam, 20 MB of 60 MB, 31%.');
  assert.equal(note(armed('building', { 53: 'waiting' }, { held: true })), 'Galil AR: made when you are back in the lobby.');
  assert.equal(note(armed('failed', { 53: 'waiting' })), 'Adding weapons did not finish.');
  assert.equal(note(job('building')), '', 'a map is no news in the buy menu');
  assert.deepEqual(spokenChange(armed('building', { 53: 'building' }), armed('building', { 53: 'done' }), HAVE), { text: 'Galil AR is ready.', important: true });
});

test('what is said about weapons is plain, and promises no finishes', () => {
  const states = [{}, { held: true }].flatMap(more => ['fetching', 'building', 'cancelled', 'failed', 'done'].map(phase => armed(phase, { 53: 'waiting', 60: 'failed', 75: 'done' }, more)));
  const views = [true, false].flatMap(inBuy => [list({ inBuy, guns: new Set([53]) }), list({ inBuy, found: FOUND, guns: new Set([53, 60]) }), ...states.flatMap(state => [setupView({ mode: 'job', info: HAVE, state, inBuy }), list({ state, inBuy }), { note: buyNote({ info: HAVE, state }), line: setupLine({ info: HAVE, state }) }])]);
  const words = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.entries(value).filter(([key]) => key !== 'key').flatMap(([, entry]) => words(entry)) : [];
  for (const text of views.flatMap(words)) assert.doesNotMatch(text, /[!\u2014]|\b(?:failed|error|invalid|extract|archive|vpk|pipeline|finish(?:es)|skins?|valorant)\b|undefined|NaN/i, text);
});

/** The buy menu's places beside the lobby. */
function buyMenu(page) {
  const [row, button, note, host] = ['row', 'more', 'note', 'host'].map(page.element);
  const opened = [];
  page.panel.attachBuy({ row, button, note, host, open: on => opened.push(on) });
  const inside = id => host.querySelectorAll('button').find(node => node.dataset.setup === id);
  return { row, button, note, host, opened, inside, tick: slot => { const box = host.querySelectorAll('input').find(node => node.dataset.setupWeapon === String(slot)); box.checked = true; box.onchange(); } };
}

test('from the buy menu to a weapon: nothing begins by itself, and the page starts again once, in the lobby', async t => {
  const page = lobby(t, { info: HAVE, find: NONE });
  await page.panel.begin();
  const buy = buyMenu(page);
  page.panel.update({ visible: false, hasMaps: true, playing: true });
  assert.deepEqual(page.calls.at(-1), ['playing', true]);
  page.panel.updateBuy('local-mirage');
  assert.deepEqual([buy.row.hidden, buy.note.textContent, buy.host.children.length], [false, '', 0], 'one line, folded');
  buy.button.click();
  await settle();
  assert.deepEqual([buy.opened, buy.host.querySelector('h2').textContent, buy.row.hidden, page.panel.open], [[true], 'More weapons', true, false]);
  buy.tick(53);
  buy.tick(60);
  await settle();
  assert.deepEqual(page.calls.at(-1), ['info', [], [53, 60]], 'the costs are asked for again');
  assert.equal(page.calls.some(([name]) => name === 'start'), false, 'nothing begins by itself');
  buy.inside('guns').click();
  await settle();
  assert.deepEqual(page.calls.filter(([name]) => name === 'start'), [['start', { steam: true, weapons: [53, 60] }]]);
  page.tell(armed('fetching', { 53: 'waiting', 60: 'waiting' }, { label: 'Downloading from Steam', progress: 0.3 }));
  assert.equal(buy.host.querySelector('h2').textContent, 'Adding weapons');
  buy.inside('close').click();
  assert.deepEqual([buy.opened.at(-1), buy.host.children.length, buy.row.hidden, buy.note.textContent, document.activeElement], [false, 0, false, 'Downloading from Steam, 30%.', buy.button]);
  page.tell(armed('building', { 53: 'waiting', 60: 'waiting' }, { held: true }));
  assert.match(buy.note.textContent, /back in the lobby/);
  page.panel.update({ visible: true, hasMaps: true, playing: false });
  assert.deepEqual(page.calls.at(-1), ['playing', false]);
  page.tell(armed('building', { 53: 'done', 60: 'building' }));
  assert.equal(page.shown.files, 0, 'not for each of them');
  page.tell(armed('done', { 53: 'done', 60: 'done' }));
  assert.deepEqual([page.shown.files, page.line.querySelector('span').textContent], [1, 'Galil AR and MP9 are in the buy menu now.']);
  page.panel.update({ visible: false, hasMaps: true, playing: true });
  page.panel.update({ visible: true, hasMaps: true, playing: false });
  assert.equal(page.shown.files, 1);
});

test('on a map the set-up did not make, or when nothing is missing, the buy menu stays as it is', async t => {
  const page = lobby(t, { info: HAVE });
  await page.panel.begin();
  const buy = buyMenu(page);
  for (const id of ['local-dust2', 'some-other-map', null]) { page.panel.updateBuy(id); assert.equal(buy.row.hidden, true, String(id)); }
  const full = lobby(t, { info: { ...HAVE, weapons: GUNS.map(row => ({ ...row, installed: true })) } });
  await full.panel.begin();
  const whole = buyMenu(full);
  full.panel.updateBuy('local-mirage');
  assert.equal(whole.row.hidden, true);
  const older = lobby(t, { info: { ...HAVE, weapons: [] } });
  await older.panel.begin();
  await older.panel.show('de_dust2');
  assert.equal(older.button('weapons'), undefined, 'and the lobby does not offer any');
});

test('closing the buy menu closes the list, and the job is found again behind the same button', async t => {
  const page = lobby(t, { info: HAVE });
  await page.panel.begin();
  const buy = buyMenu(page);
  page.panel.updateBuy('local-mirage');
  buy.button.click();
  await settle();
  page.panel.closeBuy();
  assert.deepEqual([buy.opened, buy.host.children.length], [[true, false], 0]);
  page.panel.closeBuy();
  assert.equal(buy.opened.length, 2, 'once is enough');
  page.tell(armed('building', { 53: 'waiting' }, { held: true }));
  buy.button.click();
  assert.equal(buy.host.querySelector('h2').textContent, 'Adding weapons');
  buy.inside('weapons').click();
  await settle();
  buy.tick(75);
  buy.inside('guns').click();
  await settle();
  assert.deepEqual(page.calls.findLast(([name]) => name === 'start'), ['start', { weapons: [75] }], 'it goes to the job that runs');
  assert.deepEqual([page.panel.escapeBuy(), buy.opened.at(-1), document.activeElement], [true, false, buy.button], 'Escape leaves the list, not the buy menu');
  assert.equal(page.panel.escapeBuy(), false, 'the next one is for the buy menu');
  // The page hears every key before the list does (it listens in the capture phase), so it has to ask.
  assert.match(readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8'), /if \(overlay === 'buy'\) \{ event\.preventDefault\(\); if \(setupPanel\.escapeBuy\(\)\) return;/);
});

test('the keyboard stays where it is in the list of weapons', async t => {
  const page = lobby(t, { info: HAVE, find: NONE });
  await page.panel.begin();
  const buy = buyMenu(page);
  page.panel.updateBuy('local-mirage');
  buy.button.click();
  await settle();
  const box = slot => buy.host.querySelectorAll('input').find(node => node.dataset.setupWeapon === String(slot));
  box(60).focus();
  buy.tick(60);
  // What was downloaded before is not for these any more, so the panel has another button.
  page.main.info = { ...HAVE, steam: { ...HAVE.steam, raw: true, other: true } };
  buy.tick(53);
  await settle();
  assert.ok(buy.inside('discard'));
  assert.equal(document.activeElement, box(60));
  // Another category was picked with its number.
  page.panel.closeBuy();
  assert.equal(document.activeElement, buy.button);
});

test('weapons that were begun together with a map are named again when the map is ready', () => {
  const begun = { ...HAVE, weapons: GUNS.map(row => ({ ...row, unfinished: row.slot === 53 })) };
  const line = setupLine({ info: begun, state: job('done', { maps: { de_dust2: 'done' } }) });
  assert.deepEqual([line.text, line.actions.map(action => action.id)], ['Dust II is ready to play. Galil AR is not finished yet.', ['resume', 'dismiss']]);
  assert.equal(setupLine({ info: begun, state: job('done', { maps: { de_dust2: 'done' }, weapons: { 53: 'done' } }) }).text, 'Dust II is ready to play. Galil AR is in the buy menu now.');
});

test('the lobby has a way to the same list, and what was begun can be gone on with', async t => {
  const page = lobby(t, { info: HAVE });
  await page.panel.begin();
  page.update(true);
  await page.panel.show('de_dust2');
  page.button('weapons').click();
  await settle();
  assert.deepEqual([page.title(), page.panel.open], ['More weapons', true]);
  const again = lobby(t, { info: { ...HAVE, weapons: GUNS.map(row => ({ ...row, unfinished: row.slot === 75 })) } });
  await again.panel.begin();
  again.update(true);
  assert.equal(again.line.querySelector('span').textContent, 'Flip Knife is not finished yet.');
  again.line.querySelector('button').click();
  await settle();
  const boxes = again.root.querySelectorAll('input').filter(node => node.checked).map(node => node.dataset.setupWeapon);
  assert.deepEqual([again.title(), boxes], ['More weapons', ['75']]);
  assert.equal(again.calls.some(([name]) => name === 'start'), false);
});
