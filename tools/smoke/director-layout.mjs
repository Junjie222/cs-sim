// Looks at every page of the replay editor's panel and the timeline with every lane at one window size, off-screen and unfocusable
// (see app-session.mjs), and lists text that does not fit. usage: node tools/smoke/director-layout.mjs <take.json> <output dir> <w>x<h>
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir, size] = process.argv.slice(2);
const app = await launchApp(outDir, { size });
const { evaluate, shot, tap, setValue } = app;
const results = { size, pages: {} };
const command = id => evaluate(`(document.querySelector('.ed-menu-item[data-command="${id}"]') ?? document.querySelector('#ed-palette-extra [data-command="${id}"]')).click(), true`);
const go = async seconds => { await setValue('seek', seconds, 'input'); await sleep(300); };
/** Labels, buttons and notes on screen that are cut off or stick out of their panel. */
const misfits = root => evaluate(`(() => { const root = document.querySelector(${JSON.stringify(root)}); if (!root) return ['missing']; const edge = root.getBoundingClientRect();
  return [...root.querySelectorAll('button, span, p, output, label, select')].filter(node => node.offsetWidth && node.textContent.trim()).filter(node => { const box = node.getBoundingClientRect();
    return box.right > edge.right + 1 || box.left < edge.left - 1 || (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline' && getComputedStyle(node).overflowX !== 'visible'); })
    .map(node => node.tagName.toLowerCase() + '.' + node.className + ': ' + node.textContent.trim().slice(0, 50)).slice(0, 20); })()`);
try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  results.window = await evaluate('[innerWidth, innerHeight]');
  await evaluate(`document.querySelector('.moments-row .moments-go').click(), true`);
  await sleep(300);
  const kill = await evaluate(`Number(document.getElementById('seek').value)`) + 2;
  await go(kill - 2); await command('shot-orbit');
  await go(kill + 3); await command('shot-push');
  await go(kill); await tap('KeyB'); await tap('KeyF'); await tap('KeyM', 0, { shiftKey: true });
  for (const tab of [...await evaluate(`[...document.querySelectorAll('.ed-tabs [role=tab]')].map(tab => tab.dataset.tab)`), 'export']) {
    await evaluate(openPage(tab));
    await sleep(500);
    results.pages[tab] = await misfits('.inspector');
    await shot(`${size}-${tab}`);
  }
  results.outliner = await misfits('.ed-outliner');
  results.top = await misfits('.ed-topbar, header');
  results.menus = {};
  for (const name of await evaluate(`[...document.querySelectorAll('.ed-menu-button')].map(button => button.dataset.menu)`)) {
    results.menus[name] = await evaluate(`(async () => { const menu = document.getElementById('${name}'); menu.showPopover(); await new Promise(done => setTimeout(done, 80)); const box = menu.getBoundingClientRect(); const fits = box.bottom <= innerHeight + 1 && box.right <= innerWidth + 1 || menu.scrollHeight > menu.clientHeight && box.bottom <= innerHeight + 1; menu.hidePopover(); return [fits, Math.round(box.bottom), menu.scrollHeight, menu.clientHeight]; })()`);
  }
  await evaluate(`document.getElementById('ed-menu-camera').showPopover(), true`);
  await sleep(300);
  await shot(`${size}-camera-menu`);
  results.lanes = await evaluate(`[...document.querySelectorAll('.ed-lane-head:not([hidden])')].map(head => { const box = head.getBoundingClientRect(); return [head.dataset.lane, Math.round(box.top), Math.round(box.bottom), innerHeight]; })`);
} catch (error) {
  results.error = error.stack;
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, `layout-${size}.json`), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1));
  await app.close();
  if (results.error || results.consoleErrors.length) process.exitCode = 1;
}
