// The lobby's map picker, off screen: what it lists, search, favourites, the keyboard and its empty and error states.
// node tools/smoke/lobby.mjs [--play <map code>]     Run after npm run build. Pictures land in build/lobby-smoke.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { launchApp, sleep } from './app-session.mjs';

const outDir = path.resolve('build/lobby-smoke');
const play = process.argv.includes('--play') ? process.argv[process.argv.indexOf('--play') + 1] : null;
// A fresh profile, so an earlier run's favourites and filters do not count.
await fs.rm(path.join(outDir, 'profile'), { recursive: true, force: true });
const app = await launchApp(outDir, { size: '1440x900' });
const { evaluate, shot } = app;
const press = key => evaluate(`(() => { const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true })); return true; })()`);
const type = text => app.setValue('lobby-map-search', text, 'input');
const names = () => evaluate(`[...document.querySelectorAll('#map-cards .map-card')].map(card => card.dataset.mapName)`);
const sections = () => evaluate(`[...document.querySelectorAll('#map-cards .map-section')].map(head => head.firstChild.data)`);
const focused = () => evaluate(`document.activeElement?.dataset?.mapName ?? document.activeElement?.id ?? ''`);
const picked = () => evaluate(`[...document.querySelectorAll('.map-card[aria-pressed=true]')].map(card => card.dataset.mapName)`);
try {
  await app.waitForMenu();
  await app.waitFor(`document.querySelectorAll('#map-cards .map-card').length > 0`, 60_000, 'tiles');
  await sleep(1500);
  await shot('lobby');
  const listed = await names();
  console.log('maps', listed.length, 'sections', await sections(), 'pills', await evaluate(`[...document.querySelectorAll('[data-map-filter]')].map(pill => pill.textContent)`));
  assert.equal(new Set(listed).size, listed.length, 'a map is listed twice');
  assert.deepEqual(await picked(), ['Mirage']);
  const missingPictures = await evaluate(`[...document.querySelectorAll('.map-card')].filter(card => !card.querySelector('.map-card-thumb')).map(card => card.dataset.mapCode)`);
  console.log('without a picture', missingPictures);

  // Search, best match first; Enter picks it; Escape clears.
  await evaluate(`document.getElementById('lobby-map-search').focus(), true`);
  await type('nuk');
  assert.equal((await names())[0], 'Nuke');
  await shot('search');
  await press('Enter');
  assert.deepEqual(await picked(), ['Nuke']);
  assert.equal(await evaluate(`document.getElementById('map-choice').value`), 'local-nuke');
  assert.equal(await evaluate(`document.getElementById('play-sub').textContent`), 'Play Nuke');
  await press('Escape');
  assert.equal((await names()).length, listed.length);

  // How long the picker blocks the page, layout included: one search and one press on "Not installed" (the longest list).
  console.log('ms to redraw', await evaluate(`(() => {
    const search = document.getElementById('lobby-map-search'), missing = document.getElementById('lobby-map-missing');
    const time = run => { const start = performance.now(); run(); void document.getElementById('map-cards').scrollHeight; return +(performance.now() - start).toFixed(1); };
    const query = text => () => { search.value = text; search.dispatchEvent(new Event('input')); };
    return { search: time(query('de')), clear: time(query('')), ...(missing.hidden ? {} : { all: time(() => missing.click()), installed: time(() => missing.click()) }) };
  })()`));
  assert.equal(await evaluate(`document.documentElement.scrollHeight <= innerHeight`), true, 'the lobby is taller than the window');

  // The arrow keys move the focus, not the choice.
  await press('Home');
  assert.equal(await focused(), listed[0]);
  await press('ArrowRight');
  assert.equal(await focused(), listed[1]);
  await press('ArrowLeft');
  await press('ArrowUp');
  assert.equal(await focused(), 'lobby-map-search');
  await press('ArrowDown');
  assert.equal(await focused(), listed[0]);
  assert.deepEqual(await picked(), ['Nuke']);
  await shot('keyboard');

  // Favourites rise to the top and are saved.
  await evaluate(`document.querySelector('[data-map-star="local-train"]').click(), true`);
  assert.equal((await sections())[0], 'Favourites');
  assert.equal((await names())[0], 'Train');
  await sleep(300);

  // Empty states.
  await type('zzzz');
  assert.match(await evaluate(`document.querySelector('.lobby-empty').innerText`), /No map matches/);
  await shot('no-match');
  await evaluate(`document.querySelector('.lobby-empty button').click(), true`);
  assert.equal((await names()).length, listed.length);
  if (!await evaluate(`document.getElementById('lobby-map-missing').hidden`)) {
    await evaluate(`document.getElementById('lobby-map-missing').click(), true`);
    const absent = await evaluate(`document.querySelector('.map-card.is-missing')?.dataset.mapName ?? null`);
    console.log('not installed, first', absent);
    await evaluate(`document.querySelector('.map-card.is-missing').click(), true`);
    assert.match(await evaluate(`document.getElementById('lobby-problem').innerText`), new RegExp(`${absent} is not installed`));
    assert.deepEqual(await picked(), ['Nuke'], 'a map that is not installed cannot be picked');
    await shot('not-installed');
    await evaluate(`document.getElementById('lobby-map-missing').click(), true`);
  }

  // A small window: one column, nothing cut off at the side.
  await app.send('Emulation.setDeviceMetricsOverride', { width: 820, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  await shot('narrow');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, 'the lobby is wider than a small window');
  await app.send('Emulation.clearDeviceMetricsOverride');
  await sleep(300);

  if (play) {
    const id = await evaluate(`document.querySelector('[data-map-code="${play}"]').dataset.mapId`);
    await evaluate(`document.querySelector('[data-map-code="${play}"]').click(), true`);
    await sleep(300);
    await shot('picked');
    // A pack that cannot be read: the lobby says so and stays usable, and Try again starts the map once it can.
    const packs = readable => app.send('Network.setBlockedURLs', { urls: readable ? [] : ['*/pack/*'] });
    const problem = () => evaluate(`document.getElementById('lobby-problem').innerText`);
    const tryAgain = () => evaluate(`[...document.querySelectorAll('#lobby-problem button')].find(button => button.textContent === 'Try again').click(), true`);
    await app.send('Network.enable');
    await packs(false);
    await evaluate(`document.getElementById('play-haven').click(), true`);
    await app.waitFor(`!document.getElementById('lobby-problem').hidden && document.getElementById('loading-screen').hidden`, 60_000, 'the problem box');
    assert.match(await problem(), /did not load[^]*could not be read/);
    assert.equal(await evaluate(`document.getElementById('play-haven').disabled`), false);
    await shot('load-failed');
    await packs(true);
    await evaluate(`window.__steps = [], new MutationObserver(() => {
      const root = document.getElementById('loading-screen');
      const text = root.querySelector('.loading-step').innerText.replace(/\\s+/g, ' ') + ' | ' + root.querySelector('.loading-bar').getAttribute('aria-valuenow');
      if (window.__steps.at(-1) !== text) window.__steps.push(text);
    }).observe(document.getElementById('loading-screen'), { subtree: true, childList: true, characterData: true, attributes: true }), true`);
    const started = Date.now();
    await tryAgain();
    assert.equal(await evaluate(`document.getElementById('loading-screen').hidden`), false, 'no loading screen');
    for (let index = 0; index < 4; index++) {
      await sleep(1500);
      if (!await evaluate(`document.getElementById('loading-screen').hidden`)) await shot(`loading-${index}`);
    }
    await app.waitFor(`document.body.classList.contains('screen-live') && document.getElementById('loading-screen').hidden`, 420_000, 'the map');
    console.log('live after', Date.now() - started, 'ms');
    console.log((await evaluate(`window.__steps`)).join('\n'));
    await sleep(500);
    await shot('live');
    // The pause menu's own map list, opened in the page.
    await app.send('Runtime.evaluate', { expression: `document.getElementById('live-map-switch').showPicker()`, userGesture: true });
    await sleep(300);
    await shot('live-maps');
    await evaluate(`document.getElementById('live-map-switch').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
    await evaluate(`document.getElementById('return-menu').click(), true`);
    await app.waitFor(`document.body.classList.contains('screen-menu')`, 60_000, 'menu');
    await sleep(500);
    console.log('sections after a game', await sections());
    assert.equal(await evaluate(`document.getElementById('map-choice').value`), id);
    await shot('back');
    // The heading above the picked map is in view with it.
    assert.equal(await evaluate(`(() => { const grid = document.getElementById('map-cards').getBoundingClientRect();
      const tile = document.querySelector('.map-card[aria-pressed=true]').closest('.map-tile');
      let head = tile; while (!head.matches('.map-section')) head = head.previousElementSibling;
      return head.getBoundingClientRect().top >= grid.top - 1 && tile.getBoundingClientRect().bottom <= grid.bottom + 1; })()`), true, 'the picked map is cut off');
    // A map change that fails in the pause menu ends in the lobby; Try again is about the map that failed.
    await evaluate(`document.getElementById('play-haven').click(), true`);
    await app.waitFor(`document.body.classList.contains('screen-live') && document.getElementById('loading-screen').hidden`, 420_000, 'the map again');
    const other = await evaluate(`[...document.querySelectorAll('#live-map-switch option')].find(option => option.value !== ${JSON.stringify(id)}).value`);
    await packs(false);
    await app.setValue('live-map-switch', other);
    await app.waitFor(`document.body.classList.contains('screen-menu') && !document.getElementById('lobby-problem').hidden`, 60_000, 'the lobby after a failed map change');
    await shot('switch-failed');
    await tryAgain();
    await app.waitFor(`!document.getElementById('lobby-problem').hidden && document.getElementById('loading-screen').hidden`, 60_000, 'the second failure');
    assert.equal(await evaluate(`document.getElementById('map-choice').value`), other, 'Try again started another map');
    await packs(true);
  }
  const errors = app.consoleErrors.slice(0, 5);
  console.log('console errors', errors);
  assert.equal(errors.length, 0);
  console.log('lobby ok');
} catch (error) {
  console.error(error.message, await app.statuses());
  await shot('failed').catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}

// An app that is slow to die would otherwise keep this process, and the app lock, waiting on its output pipes.
process.exit();
