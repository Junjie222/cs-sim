// Films on other maps and long ones: scrubs a take from both sides, holds a frame of its video against the still, renders its last second,
// and puts a film of each take in one video through the render list.
// usage: node tools/smoke/wave1b-maps.mjs <take.json> <output dir> [another take.json] [a third…]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir, ...others] = process.argv.slice(2);
const kit = await openKit(takePath, outDir);
const { evaluate, go, page, row, tap, shot, command, status, sleep, total, undoAll, grab, app } = kit;
const button = (text, scope = '.inspector') => evaluate(`[...document.querySelectorAll('${scope} button')].find(button => button.textContent.trim().startsWith(${JSON.stringify(text)}) && button.offsetParent).click(), true`);

async function overTake(name, file) {
  const take = JSON.parse(await fs.readFile(file, 'utf8'));
  const of = type => take.takeEvents.rows.filter(row => row.type === type).map(row => row.tick / take.tickRate);
  const end = await total();
  await kit.check(`${name}-scrub`, async () => {
    const deaths = of('death'), rows = [];
    const moments = [...new Set([deaths[0], deaths[deaths.length >> 1], deaths.at(-1), of('detonate')[0], of('break')[0], end * 0.5, end * 0.93].filter(Number.isFinite).map(at => Number(Math.min(end - 0.1, at + 0.4).toFixed(2))))];
    for (const mode of ['Digit1', 'Digit4']) {
      await tap(mode);
      for (const at of moments) {
        const before = Date.now();
        await go(Math.max(0, at - 0.5)); await go(at);
        const one = await readPng(await grab(`${name}-${mode}-${at}`));
        await go(end); await go(at);
        rows.push([mode, at, ...Object.values(differ(one, await readPng(await grab(`${name}-${mode}-${at}-again`)))), Date.now() - before]);
      }
    }
    for (const [, , mean, off] of rows) assert.ok(off < 0.01 && mean < 1.5, JSON.stringify(rows));
    return rows;
  });
  await kit.check(`${name}-export`, async () => {
    // The last second of the film, in frames, against stills of the same moments.
    await tap('Digit1');
    await page('export');
    await row('Format', 'png', '#editor-export');
    const folder = await kit.render(end - 1, end - 0.05), rows = [];
    const { timing } = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8'));
    for (const index of [6, 20]) {
      await go(timing[index].film);
      rows.push(differ(await readPng(await grab(`${name}-end-${index}`)), await readPng(path.join(folder, `frame_${String(index + 1).padStart(6, '0')}.png`))));
    }
    await row('Format', 'mp4', '#editor-export');
    await undoAll();
    for (const { mean, off } of rows) assert.ok(off < 0.01 && mean < 1.5, JSON.stringify(rows));
    return rows;
  });
  await shot(`${name}-editor`);
}
/** Marks a second of the open film and puts it on the render list. */
async function listFilm(from) {
  await tap('Digit1');
  await go(from); await tap('KeyI'); await go(from + 0.8); await tap('KeyO');
  await page('export');
  await command('renderListAdd');
  await sleep(300);
}

try {
  await smallExport(kit);
  await overTake('first', takePath);
  await listFilm(1);
  for (const [index, file] of others.entries()) {
    await app.openTake(file);
    await sleep(2500);
    await smallExport(kit);
    if (index === 0) await overTake('second', file);
    await listFilm(2);
  }
  if (others.length) await kit.check('oneVideo', async () => {
    const before = new Set(await fs.readdir(kit.saveDir)), at = await kit.seekAt(), map = await evaluate(`document.querySelector('.ed-map-name, #editor-map')?.textContent ?? ''`);
    await page('export');
    await button('Render as one video');
    await sleep(1500);
    await shot('one-rendering');
    await kit.idle(500_000, 'the render list');
    const files = (await fs.readdir(kit.saveDir)).filter(name => !before.has(name));
    assert.ok(files.some(name => name.endsWith('.mp4')), await status());
    await fs.copyFile(path.join(kit.saveDir, files.find(name => name.endsWith('.mp4'))), path.join(outDir, 'one.mp4'));
    await sleep(1500);
    await shot('one-after');
    assert.equal(await kit.seekAt(), at, 'the playhead is where it was');
    await go(5);
    await grab('one-after-frame');
    return { files, map, status: await status() };
  });
} finally { await kit.close(); }
