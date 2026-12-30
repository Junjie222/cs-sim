// The menus of Director: every fold is closed when it opens, what the Camera tab, the camera list and a right click do, and a picture of
// each tab, closed and with all its folds open. Off-screen (see app-session.mjs). usage: node tools/smoke/director-menus.mjs <take.json> <output dir>
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir] = process.argv.slice(2);
// Saved moves of an earlier run would still be in its profile.
await fs.rm(path.join(outDir, 'profile'), { recursive: true, force: true });
const app = await launchApp(outDir, { size: '1920x1080' });
const { evaluate, shot, send } = app;
const results = {};
const open = () => evaluate(`[...document.querySelectorAll('details.ed-fold[open], details.ed-ol-section[open]')].map(fold => fold.dataset.foldId ?? fold.id)`);
const rightClick = selector => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}), box = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.top + 8 }));
  return [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].map(item => item.firstChild.textContent); })()`);
const choose = label => evaluate(`(() => { const item = [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.firstChild.textContent === ${JSON.stringify(label)}); item.click(); return true; })()`);
const lens = () => evaluate(`document.getElementById('cam-fov-val').textContent + ' ' + document.getElementById('cam-lens-val').textContent`);
const cameras = () => evaluate(`[...document.querySelectorAll('.cam-rows-outliner:not([hidden]) .cam-row .ed-cam-name')].map(name => name.textContent)`);
const keys = () => evaluate(`document.querySelectorAll('#cam-key-markers .cam-key-marker').length`);
const press = text => evaluate(`(() => { const button = [...document.querySelectorAll('.ed-page:not([hidden]) button')].find(button => button.firstChild?.textContent === ${JSON.stringify(text)} && button.offsetWidth); if (!button || button.disabled) return false; button.click(); return true; })()`);
try {
  await app.waitForMenu();
  await app.openTake(takePath);
  await sleep(1200);
  results.openAtFirst = await open();
  assert.deepEqual(results.openAtFirst, []);
  for (const tab of ['camera', 'scene', 'hud', 'look', 'time']) {
    await evaluate(`document.getElementById('ed-tab-${tab}').click(), true`);
    await sleep(250);
    await shot(`closed-${tab}`);
  }
  await evaluate(`document.getElementById('ed-tab-camera').click(), true`);
  await app.tap('Digit2');
  await sleep(300);
  results.lensMenu = await rightClick('#cam-fov');
  await choose('35 mm');
  await sleep(200);
  results.lens35 = await lens();
  assert.match(results.lens35, /^\d+° 35 mm$/);
  await rightClick('#cam-fov');
  await choose('Enter value…');
  await evaluate(`(() => { const input = document.querySelector('.ed-type-value'); input.value = '50mm'; input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); return true; })()`);
  await sleep(200);
  results.lens50 = await lens();
  assert.match(results.lens50, / 50 mm$/);
  // The camera list: + and a right click.
  await app.tap('KeyK');
  await sleep(150);
  results.keyed = await keys();
  await evaluate(`document.querySelector('.ed-outliner [data-command=cameraNew]').click(), true`);
  await sleep(250);
  results.cameras = await cameras();
  assert.equal(results.cameras.length, 2);
  await shot('two-cameras');
  results.cameraMenu = await rightClick('.cam-rows-outliner .cam-row:last-child');
  await choose('Remove camera');
  await sleep(250);
  results.camerasAfter = await cameras();
  assert.equal(results.camerasAfter.length, 0);
  // A move from the list, saved under a name of its own twice.
  await evaluate(openPage('camera'));
  await sleep(200);
  assert.ok(await press('Add move'));
  await sleep(700);
  results.afterMove = await cameras();
  assert.ok(results.afterMove.includes('Orbit'));
  await press('Save camera path');
  await press('Save camera path');
  await sleep(200);
  results.saved = await evaluate(`[...document.querySelectorAll('.cam-moves .cam-move')].map(row => row.textContent)`);
  assert.deepEqual(results.saved.slice(0, 2), ['Orbit 2', 'Orbit']);
  // A marker is named on the timeline.
  await app.tap('KeyM', 0, { shiftKey: true });
  await sleep(200);
  await evaluate(`(() => { const flag = document.querySelector('.time-flag'), box = flag.getBoundingClientRect(); flag.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 3, clientY: box.top + 3 })); [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.textContent.startsWith('Rename')).click(); return true; })()`);
  await evaluate(`document.querySelector('.time-flag-name').value = 'Peek', true`);
  await shot('marker-name');
  await evaluate(`document.querySelector('.time-flag-name').dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', bubbles: true })), true`);
  await sleep(200);
  results.markers = await evaluate(`[...document.querySelectorAll('.time-flag')].map(flag => flag.textContent)`);
  assert.deepEqual(results.markers, ['Peek']);
  assert.equal(await evaluate(`document.querySelector('.time-flag-name')`), null);
  // Everything open, a screen of the panel at a time.
  results.misfits = {};
  for (const tab of ['camera', 'scene', 'look', 'time', 'export']) {
    await evaluate(openPage(tab));
    await sleep(350);
    results.misfits[tab] = await evaluate(`(() => { const edge = document.querySelector('.inspector').getBoundingClientRect(); return [...document.querySelectorAll('.ed-page:not([hidden]) :is(button, span, p, output, small)')].filter(node => node.offsetWidth && !node.closest('.ed-seg') && node.textContent.trim())
      .filter(node => node.getBoundingClientRect().right > edge.right + 1 || (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline' && !node.matches('.ed-fold-value'))).map(node => node.textContent.trim().slice(0, 40)).slice(0, 12); })()`);
    const { box, screens } = await evaluate(`(() => { const host = document.querySelector('.ed-pages'), box = host.getBoundingClientRect(); host.scrollTop = 0; return { box: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 }, screens: Math.ceil(host.scrollHeight / box.height) }; })()`);
    for (let i = 0; i < Math.min(screens, 6); i++) {
      await evaluate(`document.querySelector('.ed-pages').scrollTop = ${Math.floor(box.height * i)}, true`);
      await sleep(60);
      const image = await send('Page.captureScreenshot', { format: 'png', clip: box });
      await fs.writeFile(path.join(outDir, `open-${tab}-${i}.png`), Buffer.from(image.data, 'base64'));
    }
  }
  assert.ok((await open()).length > 5);
  // Out of Director and in again.
  await evaluate(`document.getElementById('review-menu').click(), true`);
  await app.waitFor(`document.body.classList.contains('screen-menu')`, 30_000, 'menu');
  await app.openTake(takePath);
  await sleep(500);
  results.openAgain = await open();
  assert.deepEqual(results.openAgain, []);
  assert.deepEqual(app.consoleErrors, []);
} catch (error) {
  results.error = error.stack;
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 10);
  console.log(JSON.stringify(results, null, 1));
  await app.close();
  if (results.error) process.exitCode = 1;
}
