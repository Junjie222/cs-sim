// The second half of the director's first wave in the real app: tags on kills, speed keys dragged up, a box over several lanes, lens and
// roll tracks, moves with a lens, several cameras at once, versions, layouts, key numbers, normals, the render list and ffmpeg.
// usage: node tools/smoke/wave1b-features.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir] = process.argv.slice(2);
const kit = await openKit(takePath, outDir);
const { evaluate, click, go, page, row, tap, check, shot, command, status, sleep, saveDir, total, seekAt, undoAll, grab } = kit;
const shots = () => evaluate(`[...document.querySelectorAll('.shot-block')].map(block => block.textContent)`);
const laneRows = () => evaluate(`[...document.querySelectorAll('.ed-lane-head')].filter(head => !head.hidden && head.offsetParent).map(head => head.textContent.trim().replace(/\\s+/g, ' ').slice(0, 24))`);

try {
  await smallExport(kit);
  await click('.moments-row .moments-go');
  const kill = await seekAt() + 2;
  kit.results.kill = kill;
  await check('moments', async () => {
    const tags = await evaluate(`[...document.querySelectorAll('.moments-row')].map(row => row.innerText.replace(/\\s+/g, ' ').trim()).slice(0, 14)`);
    await shot('01-moments');
    return tags;
  });
  await check('speedKeys', async () => {
    await go(kill);
    await tap('KeyB');
    await page('time');
    const count = await evaluate(`document.querySelectorAll('.time-key').length`);
    assert.ok(count >= 2, `${count} speed keys`);
    const during = await kit.drag(`document.querySelectorAll('.time-key')[1]`, 0, -22, { read: `[...document.querySelectorAll('.time-key')].map(key => key.dataset.speed ?? '')`, end: false });
    await shot('02-speed-drag');
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true })), true`);
    await evaluate(`document.querySelectorAll('.time-key')[1].dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 11 })), true`);
    return during;
  });
  await check('orbitWithLens', async () => {
    await page('shots');
    await row('Lens', 'auto', 'section[data-panel=recipes]');
    await go(kill - 1);
    await command('shot-orbit');
    const at = await seekAt();
    await go(at + 1);
    await shot('03-orbit-24mm');
    return [await status(), await shots()];
  });
  await check('lensTrack', async () => {
    await page('camera');
    await click('#editor-camera .cam-row:last-of-type').catch(() => {});
    await command('keyLens');
    await go(await seekAt() + 1.2);
    await row('Focal length', '30', 'section[data-panel=lens]').catch(error => console.log(error.message));
    await command('keyRoll');
    await go(await seekAt() + 0.6);
    await command('keyRoll');
    await shot('04-lens-roll-lanes');
    return { lanes: await laneRows(), tracks: await evaluate(`JSON.stringify(window.strafeDebug?.film?.camera?.tracks ?? null)`) };
  });
  await check('sweep', async () => {
    const box = await evaluate(`(() => { const lanes = [...document.querySelectorAll('.time-sweep')].filter(node => node.offsetParent).map(node => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }); return lanes; })()`);
    const height = box.at(-1)[1] - box[0][1] + 6;
    const during = await kit.drag(`[...document.querySelectorAll('.time-sweep')].find(node => node.offsetParent)`, box[0][2] * 0.9, height,
      { from: [0.005, 0.3], end: false, read: `document.querySelectorAll('.is-picked, .is-selected').length` });
    await shot('05-sweep');
    await evaluate(`[...document.querySelectorAll('.time-sweep')].find(node => node.offsetParent).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 11 })), true`);
    return { lanes: box.length, picked: during, after: await evaluate(`document.querySelectorAll('.ed-lanes .is-picked, .ed-lanes .is-selected').length`) };
  });
  await check('keyNumbers', async () => {
    await go(kill);
    await tap('Digit2');
    // Fly back from the path, so its keys are in the picture.
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's', bubbles: true })), true`);
    await sleep(1500);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', key: 's', bubbles: true })), true`);
    await sleep(500);
    const numbers = await evaluate(`[...document.querySelectorAll('.ed-key-numbers span')].map(node => node.textContent)`);
    await shot('06-key-numbers');
    return numbers;
  });
  await check('split', async () => {
    await page('shots');
    await go(kill + 0.4);
    const rows = {};
    for (const layout of ['columns-2', 'rows-2', 'columns-3', 'grid-4']) {
      await row('Split screen', layout, 'section[data-panel=cuts]');
      await sleep(700);
      await shot(`07-split-${layout}`);
      rows[layout] = [await shots(), await status()];
      const still = await grab(`split-${layout}`);
      rows[layout].push((await readPng(still)).width);
    }
    return rows;
  });
  await check('splitExport', async () => {
    await page('export');
    await row('Format', 'png', '#editor-export');
    const folder = await kit.render(kill + 0.3, kill + 0.5);
    const timing = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8'));
    const picked = timing.timing[3];
    await go(picked.film);
    const { off, mean } = differ(await readPng(await grab('split-still')), await readPng(path.join(folder, 'frame_000004.png')));
    await fs.copyFile(path.join(folder, 'frame_000004.png'), path.join(outDir, 'split-frame.png'));
    assert.ok(off < 0.01 && mean < 1.5, `${off} ${mean}`);
    await row('Format', 'mp4', '#editor-export');
    return { off, mean };
  });
  await check('layers', async () => {
    await row('Split screen', '', 'section[data-panel=cuts]').catch(async () => { await page('shots'); await row('Split screen', '', 'section[data-panel=cuts]'); });
    await page('export');
    await command('framePreview');
    await sleep(1200);
    for (const layer of ['normal', 'depth', 'matte']) {
      await evaluate(`(() => { const select = document.querySelector('.export-preview select'); select.value = '${layer}'; select.dispatchEvent(new Event('change')); return true; })()`);
      await sleep(1500);
      await shot(`08-layer-${layer}`);
    }
    await evaluate(`document.querySelector('.export-preview').close(), true`);
  });
  await check('versions', async () => {
    await page('time');
    const before = await shots();
    await command('versionNew');
    await undoAll().catch(() => {});
    await tap('KeyZ', 0, { ctrlKey: true, shiftKey: true });
    await command('versionNew');
    const names = () => evaluate(`[...document.querySelectorAll('.film-versions li')].map(row => row.querySelector('button').textContent + ' ' + row.querySelector('input').value)`);
    const made = await names();
    await shot('09-versions');
    await command('versionNext');
    const next = await names();
    return { before, made, next, after: await shots(), status: await status() };
  });
  await check('layouts', async () => {
    await command('layouts');
    await sleep(300);
    await shot('10-layouts');
    await evaluate(`document.getElementById('ed-layouts').hidePopover(), true`);
    for (const [i, name] of ['standard', 'camera', 'timing', 'look', 'picture'].entries()) if (i) { await command(`layout-${i + 1}`); await sleep(700); await shot(`10-layout-${name}`); }
    await command('layout-1');
    return evaluate(`localStorage.getItem('ed-panels')`);
  });
  await check('renderList', async () => {
    await page('export');
    await go(kill); await tap('KeyI'); await go(kill + 0.5); await tap('KeyO');
    await command('renderListAdd');
    await go(kill + 1); await tap('KeyI'); await go(kill + 1.6); await tap('KeyO');
    await command('renderListAdd');
    await evaluate(`document.querySelector('section[data-panel=renderList]').scrollIntoView(), true`);
    await sleep(400);
    await shot('11-render-list');
    const undo = await evaluate(`document.getElementById('ed-undo').title`);
    const before = new Set(await fs.readdir(saveDir));
    await click('.ed-menu-item[data-command=renderListOne]');
    await sleep(600);
    await kit.idle(120_000, 'one');
    const one = await status();
    await click('.ed-menu-item[data-command=renderListEach]');
    await sleep(600);
    await kit.idle(120_000, 'each');
    return { one, each: await status(), files: (await fs.readdir(saveDir)).filter(name => !before.has(name)), undo, undoAfter: await evaluate(`document.getElementById('ed-undo').title`), at: await seekAt(), left: await evaluate(`document.querySelectorAll('.render-list li').length`) };
  });
  await check('ffmpeg', async () => {
    const made = {};
    for (const format of ['prores', 'dnxhr', 'hevc']) {
      await row('Format', format, '#editor-export');
      await sleep(1500);
      if (format === 'prores') { await evaluate(`[...document.querySelectorAll('#editor-export label')].find(label => label.textContent.startsWith('Format')).scrollIntoView(), true`); await shot('12-ffmpeg'); }
      const file = await kit.render(kill, kill + 0.5);
      await fs.copyFile(file, path.join(outDir, `ffmpeg-${format}${path.extname(file)}`));
      made[format] = [path.basename(file), (await fs.stat(file)).size, await status()];
    }
    await row('Format', 'mp4', '#editor-export');
    return made;
  });
  kit.results.length = await total();
} finally { await kit.close(); }
