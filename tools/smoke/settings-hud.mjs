// The settings page, the console, the scoreboard and the radar in the real app, off screen.
// Run after npm run build: node tools/smoke/settings-hud.mjs [settings] [match] [floors]. Without a name every part runs.
// Pictures land in build/settings-hud-smoke.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';

const CSGO_CODE = 'CSGO-O4Jsi-V36wY-rTMGK-9w7qF-jQ8WB';
const outDir = path.resolve('build/settings-hud-smoke');
const parts = process.argv.slice(2);
const wanted = part => !parts.length || parts.includes(part);
// A fresh profile, so the shipped defaults are what is checked.
await fs.rm(path.join(outDir, 'profile'), { recursive: true, force: true });
const app = await launchApp(outDir, { size: '1600x900' });
const { evaluate, shot, setValue } = app;
const value = id => evaluate(`document.getElementById(${JSON.stringify(id)}).value`);
const text = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
const saved = () => evaluate(`window.studio.loadSettings({}).values`);
const resume = () => evaluate('window.__strafePerf().playWithoutLock(true)');
const say = async line => {
  await evaluate(`(() => { const input = document.getElementById('dev-console-input'); input.value = ${JSON.stringify(line)};
    document.getElementById('dev-console-form').requestSubmit(); return true; })()`);
  return (await text('#dev-console-log')).split('\n');
};
const radar = async () => {
  const clip = await evaluate(`(() => { const { x, y, width, height } = document.getElementById('sf-radar').getBoundingClientRect(); return { x, y, width, height, scale: 1 }; })()`);
  return (await app.send('Page.captureScreenshot', { format: 'png', clip })).data;
};

async function play(name, mode) {
  await app.waitFor(`[...document.querySelectorAll('.map-card')].some(card => card.dataset.mapName === ${JSON.stringify(name)})`, 30_000, name);
  await evaluate(`[...document.querySelectorAll('.map-card')].find(card => card.dataset.mapName === ${JSON.stringify(name)}).click(), true`);
  await click(`[data-lobby-mode="${mode}"]`);
  await sleep(300);
  await click('#play-haven');
  await app.waitFor(`document.body.classList.contains('screen-live')`, 240_000, `${name} live`);
  await resume();
  await app.waitFor(`!document.getElementById('csgo-hud').hidden`, 20_000, 'HUD');
  await sleep(1500);
}
async function leave() {
  await click('#return-menu');
  await app.waitFor(`document.body.classList.contains('screen-menu')`, 60_000, 'menu');
  await app.waitForMenu();
}

async function shadingSaved() {
  const stored = async () => Object.keys(await saved()).filter(key => key.startsWith('shading')).length;
  assert.equal(await stored(), 0);
  await shot('shading-default');
  await click('#shading-reset');
  await sleep(700);
  assert.equal(await stored(), 4);
  await shot('shading-warm');
  await click('#shading-neutral');
  await sleep(700);
  await shot('shading-neutral');
}

// Every step runs, so one run shows everything that is wrong.
const failures = [];
async function step(name, run) {
  try { await run(); console.log('ok  ', name); } catch (error) {
    failures.push(name);
    console.log('FAIL', name, '-', error.message);
    await shot(`failed-${failures.length}`).catch(() => {});
  }
}

try {
  await app.waitForMenu();
  await step('the lobby menus keep showing what is active', async () => {
    for (const preset of ['valorant', 'csgo-surf', 'csgo-standard']) {
      await setValue('lobby-physics', preset);
      assert.equal(await value('lobby-physics'), preset);
    }
    await setValue('lobby-hud-style', 'valorant');
    assert.equal(await value('lobby-hud-style'), 'valorant');
    await setValue('lobby-hud-style', 'csgo');
    assert.equal(await value('hud-style'), 'csgo');
  });

  if (wanted('settings')) {
    await play('Mirage', 'practice');
    await shot('practice');
    await step('no extra grade by default', async () => assert.equal(await value('shading-temp'), '0'));

    await step('crosshair page and share codes', async () => {
      await app.tap('Escape');
      await app.waitFor(`!document.getElementById('pause').hidden`, 5000, 'settings');
      await click('[data-settings-page="hud"]');
      await sleep(400);
      await shot('crosshair-settings');
      await setValue('ch-code', CSGO_CODE, 'input');
      await click('#ch-code-import');
      await sleep(200);
      await shot('crosshair-imported');
      await click('#ch-code-copy-csgo');
      assert.equal(await value('ch-code'), CSGO_CODE, 'an untouched import gives the same code back');
      await click('#ch-code-copy');
      const cs2 = await value('ch-code');
      assert.match(cs2, /^CS\w{44}$/);
      await click('#ch-code-import');
      assert.equal(await text('#ch-code-note'), `Using ${cs2}.`);
      await setValue('ch-code', 'CSGO-AAAAA-AAAAA-AAAAA-AAAAA-AAAAB', 'input');
      await click('#ch-code-import');
      assert.match(await text('#ch-code-note'), /checksum/);
    });

    // No tick runs while the console is open, so its answers must not wait for one.
    await step('console commands', async () => {
      await resume();
      await app.tap('Backquote');
      await app.waitFor(`!document.getElementById('dev-console').hidden`, 5000, 'console');
      assert.ok((await say('help')).some(line => line.includes('noclip')));
      assert.match((await say('pause')).at(-1), /Pause works on movement maps/);
      assert.match((await say('noclip')).at(-1), /ON/);
      assert.match((await say('noclip')).at(-1), /OFF/);
      assert.match((await say('crosshair')).at(-1), /^CS\w{44}$/);
      assert.match((await say('status')).at(-1), /^map: Mirage \| mode: .* \| tickrate: 128 /);
      assert.match((await say('banana')).at(-1), /Unknown command/);
      await shot('console');
    });
    await evaluate(`document.getElementById('dev-console').hidden || document.getElementById('dev-console-close').click(), true`);
    await resume();

    await step('Tab holds the scoreboard open', async () => {
      await app.key('Tab');
      await app.waitFor(`!document.getElementById('scoreboard').hidden`, 5000, 'scoreboard');
      await shot('scoreboard-practice');
      await app.key('Tab', 'keyup');
      await app.waitFor(`document.getElementById('scoreboard').hidden`, 5000, 'scoreboard closed');
    });

    await step('the test kill shows a reward and leaves the saved money alone', async () => {
      const money = await value('fake-money');
      await click('#trigger-fake-kill');
      await app.waitFor(`document.getElementById('sf-delta').textContent.startsWith('+')`, 5000, 'reward');
      assert.equal(await value('fake-money'), money);
    });

    await step('shading is saved only once it is used, and then all of it', shadingSaved);
    await leave();
  }

  // The board has both sides and a score, and enemies stay off the radar until they are seen.
  if (wanted('match')) {
    await step('scoreboard in a match', async () => {
      await play('Nuke', 'match');
      await app.key('Tab');
      await sleep(500);
      await shot('scoreboard-match');
      const board = await text('#scoreboard');
      const rows = await evaluate(`document.querySelectorAll('#scoreboard tr').length`);
      await app.key('Tab', 'keyup');
      assert.match(board, /Round 1/);
      assert.match(board, /Counter-Terrorists/);
      assert.equal(rows, 8, 'two heads, the player and five bots');
      await sleep(5000);
      await shot('match-later');
    });
    await leave();
  }

  // Two floors: the radar picture changes when the player goes down.
  if (wanted('floors')) {
    await step('radar floors on Nuke', async () => {
      await play('Nuke', 'practice');
      if (!wanted('settings')) await step('shading is saved only once it is used, and then all of it', shadingSaved);
      await shot('nuke-upper');
      const upper = await radar();
      await app.tap('Backquote');
      await say('noclip');
      await click('#dev-console-close');
      await resume();
      await app.key('ControlLeft');
      await sleep(2500);
      await app.key('ControlLeft', 'keyup');
      await sleep(700);
      await shot('nuke-lower');
      assert.notEqual(await radar(), upper);
    });
  }

  await step('no errors in the console', async () => assert.deepEqual(app.consoleErrors, []));
} finally {
  await app.close();
}
if (failures.length) {
  console.log(`settings-hud failed: ${failures.join('; ')}`);
  process.exitCode = 1;
} else console.log('settings-hud passed');
process.exit();
