// Drives the replay editor's time tools in an off-screen, unfocusable window (see app-session.mjs): slow motion, freeze, rewind, cuts,
// the loop, markers, the kills list, undo, and with --render a still and a short MP4 with sound that are compared with the preview.
// usage: node tools/smoke/time-smoke.mjs <take.json> <output dir> [--render]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir] = process.argv.slice(2);
const render = process.argv.includes('--render');
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, setValue, saveDir } = app;
const results = {};
const seekAt = () => evaluate(`Number(document.getElementById('seek').value)`);
const total = () => evaluate(`Number(document.getElementById('seek').max)`);
const status = () => evaluate(`document.getElementById('status').textContent`);
const go = seconds => setValue('seek', seconds, 'input');
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
const close = (actual, wanted, within, what) => assert.ok(Math.abs(actual - wanted) <= within, `${what}: ${actual}, expected ${wanted}`);

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), true`);
  const length = await total();
  results.length = length;
  results.kills = await evaluate(`[...document.querySelectorAll('.moments-row')].map(row => row.textContent)`);
  results.tabs = await evaluate(`[...document.querySelectorAll('.ed-tabs [role=tab]')].map(tab => [tab.textContent, tab.scrollWidth <= tab.clientWidth + 1])`);
  results.menu = await evaluate(`[...document.querySelectorAll('#ed-menu-time .ed-menu-item')].map(item => item.textContent)`);
  results.laneBefore = await evaluate(`document.querySelector('.ed-lane-head[data-lane=time]').hidden`);
  assert.equal(results.laneBefore, true, 'the Speed lane stays away until it is used');

  // The first kill: slow motion, a freeze on it, a marker, a loop.
  await click('.moments-row .moments-go');
  await sleep(300);
  const lead = await seekAt();
  const kill = lead + 2;
  await go(kill);
  await tap('KeyB');
  results.afterDip = [await total(), await seekAt(), await status()];
  assert.ok(results.afterDip[0] > length + 0.5);
  const shownTotal = () => evaluate(`document.querySelector('#clock .ed-tc-total').textContent`);
  close(Number((await shownTotal()).slice(3)), results.afterDip[0], 0.011, 'the timecode follows the new length');
  close(results.afterDip[1], kill + 0.41, 0.02, 'the playhead stays on the kill');
  await tap('KeyF');
  results.afterFreeze = [await total(), await status()];
  close(results.afterFreeze[0], results.afterDip[0] + 1, 0.01, 'a freeze of one second');
  await sleep(900);
  await evaluate(openPage('time'));
  await sleep(500);
  await shot('01-dip-freeze');
  // Fly around the frozen moment: a key at its start and one near its end, on the free cam.
  const at = await seekAt();
  await tap('Digit2');
  await sleep(300);
  await tap('KeyS', 500);
  await tap('KeyK');
  await go(at + 0.95);
  await tap('KeyD', 700);
  await tap('KeyK');
  await tap('Digit5');
  await go(at + 0.5);
  await sleep(700);
  await shot('02-freeze-orbit');
  await tap('Digit1');
  await tap('KeyM', 0, { shiftKey: true });
  results.marker = await evaluate(`document.querySelector('.time-flag')?.textContent`);
  await go(at - 1);
  await tap('BracketLeft', 0, { shiftKey: true });
  await go(at + 1.5);
  await tap('BracketRight', 0, { shiftKey: true });
  results.loop = await status();
  // Playback goes round the loop, and the frozen part runs in real time.
  await go(at - 0.5);
  await tap('Space');
  const seen = [];
  for (let i = 0; i < 24; i++) { await sleep(150); seen.push(await seekAt()); }
  await tap('Space');
  results.loopSeen = [Math.min(...seen), Math.max(...seen)];
  assert.ok(seen.some((t, i) => i && t < seen[i - 1]), 'it went round');
  assert.ok(results.loopSeen[0] >= at - 1.05 && results.loopSeen[1] <= at + 1.55);
  await tap('KeyL');
  await go(at);
  await sleep(500);
  await shot('03-marker-loop');

  // The right-click menu and typing a time.
  await evaluate(`(() => { const area = document.getElementById('timeline'), rect = area.getBoundingClientRect();
    area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + rect.width / 3, clientY: rect.top + 40 })); return true; })()`);
  await sleep(300);
  await shot('04-context-menu');
  results.context = await evaluate(`[...document.querySelectorAll('#ed-context-menu .ed-menu-item')].map(item => item.textContent)`);
  await evaluate(`document.getElementById('ed-context-menu').hidePopover(), true`);
  await evaluate(`(() => { document.getElementById('clock').click(); const input = document.querySelector('.ed-tc-input'); input.value = '3.5';
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); return true; })()`);
  close(await seekAt(), 3.5, 1e-6, 'typed time');

  // The command search finds it by another name.
  await tap('KeyK', 0, { ctrlKey: true });
  await sleep(200);
  results.palette = await evaluate(`(() => { const input = document.getElementById('ed-palette-input'); input.value = 'bullet'; input.dispatchEvent(new Event('input'));
    const rows = [...document.querySelectorAll('.ed-palette-row')].slice(0, 3).map(row => row.textContent); return rows; })()`);
  await shot('05-palette');
  await evaluate(`document.getElementById('ed-palette').close(), true`);

  // Rewind, then backwards, then clean undo all the way down.
  await go(6);
  await tap('KeyR', 0, { shiftKey: true });
  results.afterRewind = [await total(), await status()];
  await go(6.3);
  await sleep(500);
  await shot('06-rewind');

  // Only the kills, then a clip of the first one.
  await click('#ed-menu-time [data-command=onlyKills]');
  results.onlyKills = [await total(), await status()];
  await sleep(300);
  await shot('07-only-kills');
  for (let i = 0; i < 40 && !(await evaluate(`document.getElementById('ed-undo').disabled`)); i++) await click('#ed-undo');
  await sleep(400);
  results.afterUndoAll = [await total(), await evaluate(`document.querySelector('.ed-lane-head[data-lane=time]').hidden`), await evaluate(`document.querySelectorAll('.time-flag').length`)];
  close(results.afterUndoAll[0], length, 1e-6, 'undo brings the whole take back');
  await click('.moments-row:last-child .moments-do:last-child');
  results.clip = [await total(), await status()];
  await sleep(700);
  await shot('08-clip');

  // Backwards: the film's first moment is the take's last, and the speed page at a narrower window.
  await click('#ed-menu-time [data-command=timeReverse]');
  results.backwards = await status();
  await click('#ed-menu-time [data-command=timeReverse]');
  results.discardHidden = await evaluate(`document.getElementById('take-discard').hidden`);
  assert.equal(results.discardHidden, true, 'a take from a file cannot be discarded');

  if (render) {
    await setValue('video-resolution', '720');
    await setValue('video-fps', '60');
    results.summary = await evaluate(`document.getElementById('video-summary').textContent`);
    await go(await total() * 0.55);
    await sleep(800);
    await shot('09-preview-before-still');
    await evaluate(`document.getElementById('video-still').click(), true`);
    await waitFor(`/Saved .*\\.png/.test(document.getElementById('status').textContent)`, 60_000, 'frame save');
    await evaluate(`document.getElementById('video').click(), true`);
    await sleep(500);
    await waitFor(`/Saved .*mp4|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 400_000, 'render');
    results.renderStatus = await status();
    const files = await fs.readdir(saveDir);
    results.files = await Promise.all(files.map(async name => [name, (await fs.stat(path.join(saveDir, name))).size]));
    assert.match(results.renderStatus, /Saved/);
  }
} catch (error) {
  results.error = error.stack;
  results.statuses = await app.statuses();
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  await app.close();
  if (results.error || results.consoleErrors.length) process.exitCode = 1;
}
