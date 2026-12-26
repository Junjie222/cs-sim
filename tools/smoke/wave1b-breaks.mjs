// Things that break in a take, seen from the player's eyes: before, just after and later, from both sides of the break, and in a rewind.
// usage: node tools/smoke/wave1b-breaks.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir] = process.argv.slice(2);
const take = JSON.parse(await fs.readFile(takePath, 'utf8'));
const breaks = take.takeEvents.rows.filter(row => row.type === 'break').map(row => row.tick / take.tickRate);
const kit = await openKit(takePath, outDir);
const { go, grab, page, row, tap } = kit;
const pixels = async name => readPng(await grab(name));
try {
  await smallExport(kit);
  await tap('Digit1');
  for (const [index, at] of breaks.entries()) await kit.check(`break${index + 1}`, async () => {
    const rows = {};
    for (const [name, step] of [['before', -0.05], ['during', 0.1], ['after', 0.5]]) {
      await go(Math.max(0, at - 1)); await go(at + step);
      const one = await pixels(`break${index + 1}-${name}`);
      await go(at + 3); await go(at + step);
      rows[name] = differ(one, await pixels(`break${index + 1}-${name}-again`));
      assert.ok(rows[name].off < 0.01 && rows[name].mean < 1.5, JSON.stringify(rows));
    }
    return rows;
  });
  await kit.check('rewind', async () => {
    const at = breaks[0] + 0.6, rows = [];
    await go(at);
    await page('time');
    await row('Rewind length', 1.2, 'section[data-panel=holds]');
    await tap('KeyR', 0, { shiftKey: true });
    await page('export');
    await row('Format', 'png', '#editor-export');
    const folder = await kit.render(at, at + 0.9);
    const { timing } = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8'));
    for (let index = 1; index < timing.length; index += 4) {
      await go(timing[index].take < at ? timing[index].take : 0);
      if (timing[index].take >= at) continue;
      rows.push([timing[index].take, ...Object.values(differ(await pixels(`rewind-${index}`), await readPng(path.join(folder, `frame_${String(index + 1).padStart(6, '0')}.png`))))]);
    }
    await fs.cp(folder, path.join(outDir, 'rewind'), { recursive: true });
    for (const [, mean, off] of rows) assert.ok(off < 0.01 && mean < 1.5, JSON.stringify(rows));
    return rows;
  });
} finally { await kit.close(); }
