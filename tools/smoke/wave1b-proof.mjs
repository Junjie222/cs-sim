// What a take shows has to be the same however it is reached, and the same in the video. Goes over a take with grenades and something that
// breaks: scrubbing from both sides, a rewind and the kill feed in it, frame blending and motion blur in the preview against the export,
// a camera from a file, saved moves, and sound in slow motion and backwards measured from the files themselves (with ffmpeg).
// usage: node tools/smoke/wave1b-proof.mjs <take.json> <output dir> [ffmpeg]
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { differ, openKit, readPng, smallExport } from './film-kit.mjs';

const [takePath, outDir, ffmpeg] = process.argv.slice(2);
const take = JSON.parse(await fs.readFile(takePath, 'utf8'));
const of = type => take.takeEvents.rows.filter(row => row.type === type).map(row => row.tick / take.tickRate);
const only = process.env.ONLY?.split(',');
const kit = await openKit(takePath, outDir);
const { evaluate, click, go, page, row, tap, shot, command, status, sleep, total, undoAll, grab } = kit;
const check = (name, run) => !only || only.includes(name) ? kit.check(name, run) : null;
const importCamera = (name, text) => evaluate(`(() => { const input = document.querySelector('section[data-panel=motion] input[type=file]'); const data = new DataTransfer(); data.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)})); input.files = data.files; input.dispatchEvent(new Event('change')); return true; })()`);
/** Sound of a file as mono samples at 48 kHz. */
function samplesOf(file, filter) {
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-af', ['pan=mono|c0=.5*c0+.5*c1', filter].filter(Boolean).join(','), '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}
const rms = data => Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
/** The loudness of every 5 ms. */
const envelope = (data, step = 240) => Array.from({ length: Math.floor(data.length / step) }, (_, i) => rms(data.subarray(i * step, (i + 1) * step)));
function correlation(a, b, reach = 12) {
  let best = -1, at = 0;
  for (let shift = -reach; shift <= reach; shift++) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i + shift]; if (y === undefined) continue; ab += x * y; aa += x * x; bb += y * y; }
    const value = ab / Math.sqrt(aa * bb || 1);
    if (value > best) { best = value; at = shift; }
  }
  return { match: Number(best.toFixed(3)), shift: at };
}
/** The share of its energy below which half of a sound lies, in Hz, from a plain transform of its loudest part. */
function middlePitch(data) {
  const size = 8192, loud = envelope(data).reduce((best, value, i, all) => value > all[best] ? i : best, 0) * 240;
  const from = Math.min(Math.max(0, loud - 1024), Math.max(0, data.length - size)), power = [];
  for (let k = 4; k < 1600; k += 4) { let re = 0, im = 0; for (let i = 0; i < size && from + i < data.length; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size), a = 2 * Math.PI * k * i / size; re += data[from + i] * w * Math.cos(a); im += data[from + i] * w * Math.sin(a); } power.push([k * 48000 / size, re * re + im * im]); }
  const all = power.reduce((sum, [, p]) => sum + p, 0);
  let sum = 0;
  return Math.round(power.find(([, p]) => (sum += p) >= all / 2)[0]);
}

try {
  await smallExport(kit);
  await check('scrubbing', async () => {
    const rows = [];
    const moments = [[of('shot')[3] + 0.02, 'tracer'], [of('death')[1] + 0.35, 'ragdolls'], ...of('detonate').slice(0, 7).map((t, i) => [t + 0.25, `grenade${i + 1}`]), ...of('break').slice(0, 3).map((t, i) => [t + 0.05, `break${i + 1}`]), ...of('blind').slice(0, 1).map(t => [t + 0.4, 'blind'])];
    for (const mode of ['Digit1', 'Digit4']) {
      await tap(mode);
      for (const [at, name] of moments) {
        await go(Math.max(0, at - 2.5)); await go(Math.max(0, at - 0.3)); await go(at);
        const forward = await readPng(await grab(`scrub-${mode}-${name}-a`));
        await go(Math.min(await total(), at + 4)); await go(at + 0.4); await go(at);
        rows.push([mode, name, Number(at.toFixed(2)), ...Object.values(differ(forward, await readPng(await grab(`scrub-${mode}-${name}-b`))))]);
      }
    }
    const bad = rows.filter(([, , , mean, off]) => off >= 0.01 || mean > 1.5);
    kit.results.scrubRows = rows;
    assert.equal(bad.length, 0, JSON.stringify(bad));
    return `${rows.length} moments, worst ${JSON.stringify(rows.sort((a, b) => b[4] - a[4])[0])}`;
  });
  const broken = of('break')[0];
  await check('importCamera', async () => {
    // Four cameras around the thing that breaks, each from a table as another program would write it.
    const [prop] = take.mapProps ?? [];
    if (!prop) return 'nothing breaks in this take';
    const [x, y, z] = prop.keys[0].p;
    const made = [];
    for (const [dx, dz] of [[2.4, 0], [-2.4, 0], [0, 2.4], [0, -2.4]]) {
      const yaw = Math.atan2(dx, dz) * 180 / Math.PI;
      await importCamera(`Side ${dx} ${dz}.csv`, `time,x,y,z,yaw,pitch,fov\n${[broken - 2, broken, broken + 3].map(t => [t, x + dx, y + 1.3, z + dz, yaw, -22, 90].join(',')).join('\n')}`);
      made.push(await status());
      await go(broken - 0.1);
      await shot(`import-${dx}-${dz}-before`);
      const before = await readPng(await grab(`prop-${dx}-${dz}-before`));
      await go(broken + 0.6);
      const after = await readPng(await grab(`prop-${dx}-${dz}-after`));
      await go(broken - 0.1);
      const again = await readPng(await grab(`prop-${dx}-${dz}-again`));
      made.push(differ(before, after), differ(before, again));
      assert.ok(made.at(-1).off < 0.01, JSON.stringify(made));
      await undoAll();
    }
    return made;
  });
  await check('rewind', async () => {
    await tap('Digit4');
    const rows = [];
    for (const [at, back, name] of [[of('death').at(3) + 0.5, 1.2, 'kills'], [(broken ?? of('detonate')[0]) + 0.6, 1.5, 'break']]) {
      await page('export');
      await row('Kill feed', true, '#editor-export').catch(() => {});
      await go(at);
      await page('time');
      await row('Rewind length', back, 'section[data-panel=holds]');
      await tap('KeyR', 0, { shiftKey: true });
      await page('export');
      await row('Format', 'png', '#editor-export');
      const folder = await kit.render(at, at + 0.9);
      const timing = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8'));
      await fs.cp(folder, path.join(outDir, `rewind-${name}`), { recursive: true });
      const takes = timing.timing.map(entry => entry.take);
      assert.ok(takes.at(8) < takes[0], `it runs back: ${takes.slice(0, 12)}`);
      await row('Kill feed', false, '#editor-export').catch(() => {});
      const folder2 = await kit.render(at, at + 0.9);
      // The same moment of the take before the rewind, as a still.
      for (const index of [5, 9, 13]) {
        await go(takes[index]);
        rows.push([name, index, takes[index], ...Object.values(differ(await readPng(await grab(`rewind-${name}-${index}`)), await readPng(path.join(folder2, `frame_${String(index + 1).padStart(6, '0')}.png`))))]);
      }
      await row('Format', 'mp4', '#editor-export');
      await undoAll();
      await tap('Digit4');
    }
    for (const [, , , mean, off] of rows) assert.ok(off < 0.01 && mean < 1.5, JSON.stringify(rows));
    return rows;
  });
  await check('previewIsExport', async () => {
    const rows = [];
    await page('export');
    await row('Format', 'png', '#editor-export');
    const at = of('death')[1];
    for (const [name, mode, blend, blur] of [['blend', 'Digit1', '8', 0], ['blend-wide', 'Digit4', '16', 0], ['blur', 'Digit1', '1', 1]]) {
      await tap(mode);
      await kit.setValue('video-blend', blend);
      await kit.setValue('review-motion-blur', blur, 'input');
      const folder = await kit.render(at - 0.2, at + 0.3);
      const timing = JSON.parse(await fs.readFile(path.join(folder, 'timing.json'), 'utf8')).timing;
      for (const index of [4, 9]) {
        await go(timing[index].film);
        await command('framePreview');
        await sleep(1500);
        const before = new Set(await fs.readdir(kit.saveDir));
        await evaluate(`[...document.querySelectorAll('.export-preview button')].find(button => button.textContent === 'Save frame').click(), true`);
        await sleep(1200);
        const file = (await fs.readdir(kit.saveDir)).find(file => !before.has(file) && file.endsWith('.png'));
        const preview = path.join(outDir, `preview-${name}-${index}.png`);
        await fs.rename(path.join(kit.saveDir, file), preview);
        await evaluate(`document.querySelector('.export-preview').close(), true`);
        const frame = path.join(folder, `frame_${String(index + 1).padStart(6, '0')}.png`);
        await fs.copyFile(frame, path.join(outDir, `export-${name}-${index}.png`));
        rows.push([name, index, ...Object.values(differ(await readPng(preview), await readPng(frame)))]);
      }
    }
    await kit.setValue('video-blend', '1');
    await kit.setValue('review-motion-blur', 0, 'input');
    await row('Format', 'mp4', '#editor-export');
    for (const [, , mean, off] of rows) assert.ok(off < 0.01 && mean < 1.5, JSON.stringify(rows));
    return rows;
  });
  await check('cameraRoundTrip', async () => {
    // The chase cameras and the player's eyes as camera files, read back in as a path, against the views they came from.
    const rows = [];
    for (const [name, mode] of [['first', 'Digit1'], ['follow', 'Digit3'], ['wide', 'Digit4']]) {
      await tap(mode);
      await go(9); await tap('KeyI'); await go(12); await tap('KeyO');
      await go(10.5);
      const view = await readPng(await grab(`trip-${name}-view`));
      await page('shots');
      await row('Format', 'json', 'section[data-panel=motion]');
      const before = new Set(await fs.readdir(kit.saveDir));
      await command('cameraExport');
      await sleep(1500);
      const file = (await fs.readdir(kit.saveDir)).find(file => !before.has(file) && file.endsWith('.json'));
      assert.ok(file, await status());
      const text = await fs.readFile(path.join(kit.saveDir, file), 'utf8');
      await importCamera(file, text);
      await sleep(400);
      const said = await status();
      await go(10.5);
      const back = await readPng(await grab(`trip-${name}-back`));
      rows.push([name, JSON.parse(text).name, JSON.parse(text).rows.length, said, differ(view, back)]);
      await undoAll();
    }
    await go(9); await tap('KeyI'); await go(12); await tap('KeyO');
    await command('eyesPath');
    await sleep(400);
    rows.push(await status());
    await go(10.5);
    await shot('eyes-path');
    await undoAll();
    return rows;
  });
  await check('keyNumbers', async () => {
    await go(of('death')[1]);
    await command('shot-orbit');
    await go(of('death')[1] + 1);
    await tap('Digit2');
    // Flown back from the path, so its keys are in the picture.
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's', bubbles: true })), true`);
    await sleep(1200);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', key: 's', bubbles: true })), true`);
    await sleep(500);
    const numbers = await evaluate(`[...document.querySelectorAll('.ed-key-numbers span')].map(node => node.textContent)`);
    await shot('key-numbers');
    await undoAll();
    assert.ok(numbers.length > 1, JSON.stringify(numbers));
    return numbers;
  });
  await check('moveOnMap', async () => {
    // A move put on the same spot of the map at another time shows the same place.
    await go(1); await page('shots'); await command('shot-orbit'); await page('shots');
    await row('Name', 'Proof spot', 'section[data-panel=moves]');
    await evaluate(`[...document.querySelectorAll('section[data-panel=moves] button')].find(button => button.textContent.startsWith('Save camera move')).click(), true`);
    await go(await kit.seekAt());
    await grab('spot-made');
    await undoAll();
    await row('Place at', 'map', 'section[data-panel=moves]');
    await go(30);
    await evaluate(`[...document.querySelectorAll('section[data-panel=moves] .cam-move')].find(button => button.textContent === 'Proof spot').click(), true`);
    const said = await status();
    await grab('spot-used');
    await row('Place at', 'player', 'section[data-panel=moves]');
    await undoAll();
    return said;
  });
  await check('savedMove', async () => {
    await go(of('death')[1]);
    await page('shots');
    await command('shot-orbit');
    await page('shots');
    await row('Name', 'Proof orbit', 'section[data-panel=moves]');
    await evaluate(`[...document.querySelectorAll('section[data-panel=moves] button')].find(button => button.textContent.startsWith('Save camera move')).click(), true`);
    const said = [await status()];
    await undoAll();
    await go(30);
    await click('section[data-panel=moves] .cam-move');
    said.push(await status());
    await go(32);
    await shot('saved-move');
    said.push(await evaluate(`document.querySelectorAll('.ed-lanes [data-lane=camera] .keyframe, .cam-key').length`));
    await undoAll();
    return said;
  });
  await check('sound', async () => {
    assert.ok(ffmpeg, 'needs ffmpeg');
    await tap('Digit1');
    await page('export');
    const [from, to] = [of('shot')[0] - 0.3, of('shot')[7] + 1];
    const render = async (name, speed) => { await kit.setValue('video-speed', speed); const file = path.join(outDir, `sound-${name}.mp4`); await fs.copyFile(await kit.render(from, to), file); return file; };
    const normal = samplesOf(await render('normal', '1')), slowFile = await render('half', '0.5'), slow = samplesOf(slowFile), sped = samplesOf(slowFile, 'asetrate=96000,aresample=48000');
    await kit.setValue('video-speed', '1');
    const length = await total();
    await command('timeReverse');
    const file = path.join(outDir, 'sound-back.mp4');
    await fs.copyFile(await kit.render(length - to, length - from), file);
    const back = samplesOf(file).reverse();
    await undoAll();
    const result = {
      seconds: [normal, slow, back].map(data => Number((data.length / 48000).toFixed(2))),
      level: [normal, slow, back].map(data => Number((20 * Math.log10(rms(data))).toFixed(1))), peak: [normal, slow, back].map(data => Number(data.reduce((most, value) => Math.max(most, Math.abs(value)), 0).toFixed(2))),
      pitch: [normal, slow, back].map(middlePitch), slowAgainstNormal: correlation(envelope(normal), envelope(sped)), backAgainstNormal: correlation(envelope(normal), envelope(back)),
    };
    assert.ok(result.slowAgainstNormal.match > 0.9, JSON.stringify(result));
    assert.ok(result.backAgainstNormal.match > 0.8, JSON.stringify(result));
    return result;
  });
  await check('playback', async () => {
    // Played live through a rewind, with its sounds.
    await go(of('death')[3] + 0.5);
    await tap('KeyR', 0, { shiftKey: true });
    await evaluate(`document.getElementById('play').click(), true`);
    await sleep(900);
    await shot('rewind-playing');
    await sleep(2500);
    await evaluate(`document.getElementById('play').click(), true`);
    await undoAll();
  });
} finally { await kit.close(); }
