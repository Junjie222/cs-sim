// Drives the editor's workspace in an off-screen, unfocusable window (see app-session.mjs): framing guides, the camera monitor, the drawn
// path and its keys, the right-click menus, the history list, solo, clean playback, video-frame steps and the key list. Pointer events are
// sent to the page's own elements; the mouse is never touched.
// usage: node tools/smoke/workspace-smoke.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';

const [takePath, outDir] = process.argv.slice(2);
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, setValue, drag } = app;
const results = {};
const status = () => evaluate(`document.getElementById('status').textContent`);
const go = seconds => setValue('seek', seconds, 'input');
const now = () => evaluate(`Number(document.getElementById('seek').value)`);
const checks = () => evaluate(`JSON.parse(JSON.stringify(window.strafeEditorWorkspace()))`);
const menuItems = () => evaluate(`document.querySelector('#ed-context-menu:popover-open') ? [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].map(item => item.firstChild.textContent + (item.getAttribute('aria-checked') === 'true' ? ' *' : '')) : null`);
const pick = label => evaluate(`(() => { const item = [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.firstChild.textContent === ${JSON.stringify(label)}); item.click(); return true; })()`);
// Presses and releases a button on the picture, at a place of its own (px), moving by `by` in between.
const onStage = ({ x, y }, button = 0, by = null) => evaluate(`(() => {
  const stage = document.getElementById('stage'), box = stage.getBoundingClientRect(), at = { bubbles: true, button: ${button}, buttons: 1, pointerId: 11, clientX: box.left + ${x}, clientY: box.top + ${y} };
  const send = (type, more = {}) => stage.dispatchEvent(new PointerEvent(type, { ...at, ...more }));
  send('pointermove', { buttons: 0, button: -1 });
  send('pointerdown');
  const by = ${JSON.stringify(by)};
  if (by) for (let step = 1; step <= 5; step++) send('pointermove', { clientX: at.clientX + by.x * step / 5, clientY: at.clientY + by.y * step / 5 });
  send('pointerup', by ? { clientX: at.clientX + by.x, clientY: at.clientY + by.y } : {});
  return true;
})()`);

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), document.getElementById('ed-tab-camera').click(), true`);
  await evaluate(`document.querySelector('.moments-row .moments-go').click(), true`);
  await sleep(300);
  const start = await now();

  // A path of three keys, then off to the side to see it.
  await tap('Digit2');
  await sleep(400);
  await tap('KeyS', 500);
  await tap('KeyK');
  await go(start + 1);
  await tap('KeyD', 500);
  await drag(-30, 0);
  await sleep(300);
  await tap('KeyK');
  await go(start + 2);
  await tap('KeyD', 500);
  await drag(-30, 4);
  await sleep(300);
  await tap('KeyK');
  await tap('KeyS', 900);
  await sleep(300);
  await tap('Quote');
  await setValue('video-aspect', await evaluate(`document.getElementById('video-aspect').value`));
  await tap('KeyY');
  await go(start + 1.4);
  await sleep(900);
  results.first = await checks();
  results.monitorShown = await evaluate(`(() => { const canvas = document.querySelector('.ed-monitor canvas'); return canvas && !canvas.parentElement.hidden && [canvas.width, canvas.height]; })()`);
  assert.ok(results.monitorShown, 'the monitor is shown');
  await shot('01-path-guides-monitor');

  // While it plays: how often the small picture is drawn, and what it costs. Beside another program this is no benchmark.
  await go(start);
  const before = (await checks()).monitor.drawn;
  await evaluate(`window.__strafeTrace = [], document.getElementById('play').click(), true`);
  await sleep(2000);
  await evaluate(`document.getElementById('play').click(), true`);
  const after = await checks();
  results.playing = { small: after.monitor.drawn - before, cost: after.monitor.cost, frames: await evaluate(`window.__strafeTrace.length`),
    renderMs: await evaluate(`window.__strafeTrace.reduce((sum, row) => sum + row.renderMs, 0) / window.__strafeTrace.length`) };
  await evaluate(`delete window.__strafeTrace`);
  assert.ok(results.playing.small <= 21, 'at most ten a second');
  // Nothing moves: nothing is drawn.
  await sleep(700);
  const still = (await checks()).monitor.drawn;
  await sleep(700);
  assert.equal((await checks()).monitor.drawn, still);

  // Keys in the picture: click one, drag it, open its menu.
  const { keys } = await checks();
  results.keys = keys;
  const index = keys.findIndex((point, at) => point && point.x > 10 && point.y > 10 && (at === 1 || !keys[1]));
  const key = keys[index];
  await onStage(key);
  await sleep(300);
  results.wentTo = [await now(), start + index];
  assert.ok(Math.abs(results.wentTo[0] - results.wentTo[1]) < 0.05);
  await onStage(key, 0, { x: 60, y: -40 });
  await sleep(400);
  const moved = (await checks()).keys[index];
  results.dragged = [key, moved];
  assert.ok(Math.hypot(moved.x - key.x - 60, moved.y - key.y + 40) < 3, 'the key followed the pointer');
  await onStage(moved, 2);
  results.keyMenu = await menuItems();
  assert.ok(results.keyMenu.includes('Delete this key'));
  await shot('02-key-menu');
  await pick('Go to this key');
  await onStage({ x: 40, y: 60 }, 2);
  results.stageMenu = await menuItems();
  assert.ok(results.stageMenu.includes('Framing guides *'));
  await shot('03-stage-menu');
  await evaluate(`document.getElementById('ed-context-menu').hidePopover(), true`);

  // Guides with a gate.
  await evaluate(`(() => { const rows = [...document.querySelectorAll('[data-panel=guides] label')]; const list = rows.find(row => row.textContent.startsWith('Gate')).querySelector('select');
    list.value = '0.5625'; list.dispatchEvent(new Event('change')); for (const name of ['Safe areas', 'Centre']) rows.find(row => row.textContent.trim() === name).querySelector('input').click();
    list.scrollIntoView(); return true; })()`);
  await sleep(300);
  await shot('04-gate');

  // A slider's own menu: a typed value, which the small picture shows too.
  const monitorLight = () => evaluate(`(() => { const canvas = document.querySelector('.ed-monitor canvas'), { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height); let sum = 0; for (let at = 0; at < data.length; at += 4) sum += data[at + 1]; return sum / (data.length / 4); })()`);
  const lightBefore = await monitorLight();
  await evaluate(`document.getElementById('ed-tab-' + document.getElementById('look-exposure').closest('.ed-page').dataset.page).click(), true`);
  await sleep(400);
  results.sliderBefore = await evaluate(`(() => { const range = document.getElementById('look-exposure'); range.scrollIntoView({ block: 'center' }); range.closest('label, .look, .ed-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1500, clientY: 400 })); return range.value; })()`);
  results.sliderMenu = await menuItems();
  await pick('Type a value…');
  await sleep(300);
  await shot('05-typed-value');
  results.typedOver = await evaluate(`(() => { const input = document.querySelector('.ed-type-value').getBoundingClientRect(), range = document.getElementById('look-exposure').getBoundingClientRect(); return [input.left - range.left, input.width - range.width, document.querySelector('.ed-pages').scrollLeft]; })()`);
  assert.deepEqual(results.typedOver, [0, 0, 0]);
  await evaluate(`(() => { const input = document.querySelector('.ed-type-value'); input.value = '135'; input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); return true; })()`);
  results.sliderAfter = await evaluate(`document.getElementById('look-exposure').value`);
  assert.equal(Number(results.sliderAfter), 1.35);
  await sleep(600);
  results.monitorLight = [lightBefore, await monitorLight()];
  assert.ok(results.monitorLight[1] > results.monitorLight[0] * 1.1, 'the monitor follows the look');

  // The history: back to the first key and on again.
  await tap('Backslash');
  results.history = await evaluate(`[...document.querySelectorAll('#ed-history .ed-menu-item')].map(row => row.textContent)`);
  await evaluate(`[...document.querySelectorAll('#ed-history .ed-menu-item')].at(-3).click(), true`);
  results.stepKeys = (await checks()).keys.length;
  await shot('06-history');
  await evaluate(`document.querySelector('#ed-history .ed-menu-item').click(), document.getElementById('ed-history').hidePopover(), true`);
  assert.equal((await checks()).keys.length, 3);

  // Solo, by the eye and by the menu.
  await evaluate(`document.querySelector('.ed-lane-eye[data-track=path]').dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })), true`);
  results.solo = await evaluate(`document.body.dataset.edHide`);
  await evaluate(`document.querySelector('.ed-lane-head[data-lane=path]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 900 })), true`);
  results.laneMenu = await menuItems();
  await shot('07-solo');
  await pick('Show every track');
  assert.equal(await evaluate(`document.body.dataset.edHide`), '');

  // Frames of the video.
  await setValue('video-fps', '30');
  await tap('Comma', 0, { altKey: true });
  const [a, , b] = [await now(), await tap('Period', 0, { altKey: true }), await now()];
  results.step = b - a;

  // Clean playback through the film's camera, and back.
  await go(start);
  await tap('F11');
  await sleep(900);
  results.clean = await evaluate(`({ mode: document.getElementById('camera').value, stage: document.getElementById('stage').getBoundingClientRect().toJSON(), window: [innerWidth, innerHeight], playing: document.getElementById('play').classList.contains('is-playing'),
    top: document.elementFromPoint(innerWidth / 2, 5)?.closest('#stage, .stage-column')?.className })`);
  await shot('08-clean');
  await tap('Escape');
  await sleep(300);
  results.back = await evaluate(`({ mode: document.getElementById('camera').value, clean: document.body.dataset.edClean ?? null, playing: document.getElementById('play').classList.contains('is-playing') })`);
  assert.deepEqual(results.back, { mode: 'free', clean: null, playing: false });

  // A click on the monitor looks through the film's camera.
  await evaluate(`document.querySelector('.ed-monitor canvas').click(), true`);
  await sleep(300);
  assert.equal(await evaluate(`document.getElementById('camera').value`), 'path');
  assert.equal(await evaluate(`document.querySelector('.ed-monitor').hidden`), true);

  // Keys: find one, give it another's.
  await evaluate(`document.querySelector('[data-settings=keys]').click(), true`);
  await evaluate(`(() => { const find = document.querySelector('.ed-set-keys-find'); find.value = 'framing'; find.dispatchEvent(new Event('input')); document.querySelector('.ed-set-key').click(); return true; })()`);
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', cancelable: true })), true`);
  results.conflict = await evaluate(`document.querySelector('.ed-set-keys-note').textContent`);
  await shot('09-keys');
  assert.match(results.conflict, /Camera monitor/);
  await evaluate(`document.getElementById('ed-set-keys-reset').click(), true`);
  results.status = await status();
} catch (error) {
  results.error = error.stack;
  results.statuses = await app.statuses();
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  await app.close();
}
process.exit(results.error || results.consoleErrors.length ? 1 : 0);
