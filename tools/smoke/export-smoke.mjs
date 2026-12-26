// Drives the export page in an off-screen, unfocusable window (see app-session.mjs): typed sizes and rates, a folder of frames with
// layers, sound and timing file, an MP4 with a matte beside it, a large still, thumbnail layers, the preview of the finished frame,
// a cancel, and what blocks a render.
// usage: node tools/smoke/export-smoke.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir] = process.argv.slice(2);
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, setValue, saveDir } = app;
const results = {};
const status = () => evaluate(`document.getElementById('status').textContent`);
const go = seconds => setValue('seek', seconds, 'input');
const command = id => evaluate(`(document.querySelector('.ed-menu-item[data-command=${id}]') ?? document.querySelector('#ed-palette-extra [data-command=${id}]')).click(), true`);
// A row built by export-page.mjs, by its label.
const range = name => evaluate(`[...document.querySelectorAll('.ed-choice')].find(button => button.textContent.startsWith(${JSON.stringify(name)})).click(), true`);
const row = (label, value, event = 'change') => evaluate(`(() => { const row = [...document.querySelectorAll('#editor-export label')].find(label => label.textContent.trim().startsWith(${JSON.stringify(label)}));
  const input = row.querySelector('select, input'); if (input.type === 'checkbox') { if (input.checked !== ${JSON.stringify(value)}) input.click(); } else { input.value = ${JSON.stringify(String(value))}; input.dispatchEvent(new Event('${event}')); } return row.hidden; })()`);
const idle = (ms, what) => waitFor(`document.getElementById('progress-box').hidden && !document.getElementById('play').disabled`, ms, what);
const size = async file => (await fs.stat(path.join(saveDir, file))).size;

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), ${openPage('export')}`);
  await evaluate(`document.getElementById('video-quick-save').checked || document.getElementById('video-quick-save').click(), true`);
  await sleep(500);
  await shot('01-export-page');
  results.summaryPlain = await evaluate(`document.getElementById('video-summary').textContent`);

  // The first kill, from outside: the follow camera shows the player, so there is something to matte.
  await evaluate(`document.querySelector('.moments-row .moments-go').click(), true`);
  await sleep(300);
  const kill = await evaluate(`Number(document.getElementById('seek').value)`) + 2;
  await tap('Digit3');
  await go(kill - 0.1);
  await tap('KeyI');
  await go(kill + 0.1);
  await tap('KeyO');

  await setValue('video-resolution', 'custom');
  await setValue('video-fps', 'custom');
  await row('Custom resolution', '640x362');
  await row('Custom frame rate', '59.94');
  await row('Format', 'png');
  for (const layer of ['Clean plate', 'Player matte', 'Depth']) await row(layer, true);
  await setValue('video-blend', '4');
  await setValue('video-shutter', '0.75');
  await evaluate(`document.getElementById('video-speedo').checked || document.getElementById('video-speedo').click(), true`);
  await sleep(400);
  results.summary = await evaluate(`document.getElementById('video-summary').textContent`);
  await shot('02-frames-setup');
  await evaluate(`document.querySelector('.ed-pages').scrollTop = 700, true`);
  await shot('03-frames-setup-lower');
  await evaluate(`document.getElementById('video').click(), true`);
  await sleep(700);
  results.progress = await evaluate(`document.getElementById('progress-eta').textContent`);
  await idle(200_000, 'frames');
  results.framesStatus = await status();
  assert.match(results.framesStatus, /Saved/);
  const folder = (await fs.readdir(saveDir)).find(name => /[- ]frames\b/.test(name) && !name.includes('.'));
  const timing = JSON.parse(await fs.readFile(path.join(saveDir, folder, 'timing.json'), 'utf8'));
  results.timing = { ...timing, timing: [timing.timing[0], timing.timing.at(-1)] };
  results.folder = await Promise.all((await fs.readdir(path.join(saveDir, folder))).map(async name => name));
  assert.equal((await fs.readdir(path.join(saveDir, folder, 'depth'))).length, timing.frames);

  // MP4 with the matte beside it, at a rate no list offers.
  await row('Format', 'mp4');
  await row('Clean plate', false);
  await row('Depth', false);
  await evaluate(`document.getElementById('video').click(), true`);
  await sleep(500);
  await idle(200_000, 'video');
  results.videoStatus = await status();
  assert.match(results.videoStatus, /Saved .*mp4\. Player matte beside it/);
  results.videos = (await fs.readdir(saveDir)).filter(name => name.endsWith('.mp4'));
  assert.equal(results.videos.length, 2);

  // The finished frame, as a picture and as its matte.
  await go(kill);
  await tap('KeyP');
  await waitFor(`/ at /.test(document.querySelector('.export-preview-title').textContent)`, 60_000, 'preview');
  await shot('04-preview');
  await evaluate(`(() => { const list = document.querySelector('.export-preview select'); list.value = 'matte'; list.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(1500);
  await shot('05-preview-matte');
  await evaluate(`document.querySelector('.export-preview').close(), true`);

  // Stills: the same frame plain and four times as large, and the parts of a thumbnail.
  await setValue('video-resolution', '1080');
  await tap('KeyG', 0, { shiftKey: true });
  await waitFor(`/Saved .*frame.*png \\(1920/.test(document.getElementById('status').textContent)`, 60_000, 'grab');
  results.grab = await status();
  await evaluate(`[...document.querySelectorAll('[data-panel=exportStill] label')].filter(label => label.textContent.trim().startsWith('Resolution')).forEach(row => { const list = row.querySelector('select'); if (list) { list.value = '4'; list.dispatchEvent(new Event('change')); } }), true`);
  results.stillNote = await evaluate(`[...document.querySelectorAll('#editor-export .fine-print')].map(note => note.textContent).find(text => /passes/.test(text))`);
  const began = Date.now();
  await evaluate(`document.getElementById('video-still').click(), true`);
  await sleep(300);
  await idle(200_000, 'large still');
  results.large = [await status(), (Date.now() - began) / 1000];
  assert.match(results.large[0], /7680×4320/);
  await command('frameLayers');
  await sleep(300);
  await idle(120_000, 'thumbnail layers');
  results.layers = await status();

  // A cancel takes the folder away; a loop that is off cannot be chosen.
  await row('Format', 'png');
  await range('Full video');
  const before = await fs.readdir(saveDir);
  await evaluate(`document.getElementById('video').click(), true`);
  await sleep(2500);
  results.cancelProgress = await evaluate(`document.getElementById('progress-eta').textContent`);
  await evaluate(`document.getElementById('cancel').click(), true`);
  results.cancelAsk = await evaluate(`document.getElementById('cancel').textContent`);
  await evaluate(`document.getElementById('cancel').click(), true`);
  await idle(60_000, 'cancel');
  results.cancelStatus = await status();
  assert.deepEqual(await fs.readdir(saveDir), before, 'nothing is left of a canceled render');
  // The loop is off here: it says so and cannot be chosen.
  results.loopOff = await evaluate(`[...document.querySelectorAll('.ed-choice')].filter(button => button.disabled).map(button => button.textContent)`);
  assert.ok(results.loopOff.includes('LoopNone'));
  await range('In to out');

  // The seams between the panels.
  const width = () => evaluate(`document.querySelector('.inspector').getBoundingClientRect().width`);
  const was = await width();
  await evaluate(`(() => { const seam = document.querySelector('.ed-seam.is-right'), box = seam.getBoundingClientRect(), at = { bubbles: true, button: 0, pointerId: 9, clientX: box.left + 3, clientY: 400 };
    seam.dispatchEvent(new PointerEvent('pointerdown', at)); seam.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX - 90 })); seam.dispatchEvent(new PointerEvent('pointerup', at)); return true; })()`);
  await sleep(500);
  results.seam = [was, await width()];
  assert.equal(results.seam[1], was + 90);
  await shot('06-wide-panel');
  await command('panelSizes');
  assert.equal(await width(), was);
  results.files = await Promise.all((await fs.readdir(saveDir)).map(async name => [name, await size(name)]));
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
