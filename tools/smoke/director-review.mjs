// Tries to break the replay director in an off-screen, unfocusable window (see app-session.mjs): the picture at a moment reached from
// before and from behind, exported frames against stills in slow motion, a freeze, a rewind and a film played backwards, Esc in every
// kind of drag, a camera deleted while shots use it, a canceled render, another take opened while a flight is recorded, and memory.
// usage: node tools/smoke/director-review.mjs <take.json> <output dir>
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

const [takePath, outDir] = process.argv.slice(2);
const app = await launchApp(outDir);
const { evaluate, waitFor, shot, tap, key, setValue, saveDir, send } = app;
const results = { failed: [] };
const status = () => evaluate(`document.getElementById('status').textContent`);
const seekAt = () => evaluate(`Number(document.getElementById('seek').value)`);
const total = () => evaluate(`Number(document.getElementById('seek').max)`);
const go = async seconds => { await setValue('seek', seconds, 'input'); await sleep(350); };
const command = id => evaluate(`(document.querySelector('.ed-menu-item[data-command="${id}"]') ?? document.querySelector('#ed-palette-extra [data-command="${id}"]')).click(), true`);
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
const idle = (ms, what) => waitFor(`document.getElementById('progress-box').hidden && !document.getElementById('play').disabled`, ms, what);
const row = (label, value, event = 'change') => evaluate(`(() => { const row = [...document.querySelectorAll('#editor-export label')].find(label => label.textContent.trim().startsWith(${JSON.stringify(label)}));
  const input = row.querySelector('select, input'); input.value = ${JSON.stringify(String(value))}; input.dispatchEvent(new Event('${event}')); return true; })()`);
const undoAll = async () => { for (let i = 0; i < 120 && !(await evaluate(`document.getElementById('ed-undo').disabled`)); i++) await click('#ed-undo'); };
// One failed check must not hide the ones after it.
async function check(name, run) {
  try { results[name] = await run() ?? 'ok'; } catch (error) {
    results.failed.push(name);
    results[name] = error.message;
    await shot(`failed-${name}`).catch(() => {});
    await evaluate(`document.querySelector('dialog[open]')?.close(), true`).catch(() => {});
  }
}

// 8-bit PNGs as Chromium writes them.
async function readPng(file) {
  const data = await fs.readFile(file);
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20), channels = data[25] === 6 ? 4 : 3, parts = [];
  for (let at = 8; at < data.length;) { const size = data.readUInt32BE(at); if (data.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(data.subarray(at + 8, at + 8 + size)); at += size + 12; }
  const raw = zlib.inflateSync(Buffer.concat(parts)), stride = width * channels, out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= channels && y ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[y * stride + x] = raw[y * (stride + 1) + 1 + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
    }
  }
  return { width, height, channels, out };
}
/** { mean, off }: the average difference of a channel (0 to 255) and the share of pixels that differ by more than 24. */
async function differ(one, two) {
  const [a, b] = await Promise.all([readPng(one), readPng(two)]);
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  let sum = 0, off = 0;
  for (let i = 0; i < a.width * a.height; i++) {
    let most = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.out[i * a.channels + c] - b.out[i * b.channels + c]); sum += d; most = Math.max(most, d); }
    if (most > 24) off++;
  }
  return { mean: Number((sum / (a.width * a.height * 3)).toFixed(3)), off: Number((off / (a.width * a.height)).toFixed(5)) };
}
let grabbed = 0;
async function grab() {
  const before = new Set(await fs.readdir(saveDir));
  await tap('KeyG', 0, { shiftKey: true });
  for (let i = 0; i < 120; i++) {
    await sleep(150);
    const file = (await fs.readdir(saveDir)).find(name => !before.has(name) && name.endsWith('.png'));
    if (file && await evaluate(`!document.getElementById('play').disabled`)) { const to = path.join(outDir, `grab-${++grabbed}.png`); await fs.rename(path.join(saveDir, file), to); return to; }
  }
  throw new Error('No frame was saved.');
}
/** Renders [from, to] as PNG frames and answers its timing file and folder. */
async function frames(from, to) {
  await go(from);
  await tap('KeyI');
  await go(to);
  await tap('KeyO');
  const before = new Set(await fs.readdir(saveDir));
  await click('#video');
  await sleep(500);
  await idle(200_000, 'frames');
  const folder = (await fs.readdir(saveDir)).find(name => !before.has(name));
  assert.ok(folder, await status());
  const timing = JSON.parse(await fs.readFile(path.join(saveDir, folder, 'timing.json'), 'utf8'));
  return { timing, file: index => path.join(saveDir, folder, `frame_${String(index + 1).padStart(6, '0')}.png`) };
}
async function exportMatches(name, from, to, picks) {
  const { timing, file } = await frames(from, to);
  const rows = [];
  for (const share of picks) {
    const index = Math.round((timing.timing.length - 1) * share), row = timing.timing[index];
    await go(row.film ?? row.seconds);
    rows.push({ index, film: row.film, take: row.take, ...await differ(await grab(), file(index)) });
  }
  results[`${name}Frames`] = rows;
  for (const { off, mean } of rows) assert.ok(off < 0.01 && mean < 1.5, `${name}: ${JSON.stringify(rows)}`);
  return rows;
}
/** A synthetic press, moves and Esc on the element `find` answers. Returns what `read` says before, during and after. */
const escDrag = (find, dx, read) => evaluate(`(async () => { const node = ${find}; const box = node.getBoundingClientRect(), read = () => ${read}, wait = () => new Promise(done => setTimeout(done, 120));
  const at = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 11, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  const before = read(); node.dispatchEvent(new PointerEvent('pointerdown', at));
  for (const part of [0.3, 0.7, 1]) node.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * part }));
  await wait(); const during = read();
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true })); await wait();
  const live = node.isConnected ? node : document.body;
  live.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * 1.3 })); live.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); await wait();
  return { before, during, after: read() }; })()`);
const held = ({ before, during, after }) => { assert.notDeepEqual(during, before, 'the drag showed something'); assert.deepEqual(after, before, 'Esc put it back'); return { before, during }; };

try {
  await app.waitForMenu();
  await sleep(1000);
  await app.openTake(takePath);
  await sleep(2500);
  await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), true`);
  await evaluate(`document.getElementById('video-quick-save').checked || document.getElementById('video-quick-save').click(), true`);
  await evaluate(openPage('export'));
  await setValue('video-resolution', 'custom');
  await row('Custom resolution', '640x360');
  await setValue('video-fps', '60');
  await setValue('video-blend', '1');
  const length = await total();
  await click('.moments-row .moments-go');
  const kill = await seekAt() + 2;
  results.kill = kill;

  await check('scrubbing', async () => {
    const rows = [];
    for (const mode of ['Digit1', 'Digit3']) {
      await tap(mode);
      for (const at of [kill + 0.05, kill + 0.6, kill + 2]) {
        await go(at - 1.5); await go(at - 0.3); await go(at);
        const forward = await grab();
        await go(Math.min(length, at + 3)); await go(at + 0.4); await go(at);
        const back = await grab();
        rows.push({ mode, at: at - kill, ...await differ(forward, back) });
      }
    }
    results.scrubbingRows = rows;
    for (const { off } of rows) assert.ok(off < 0.01, JSON.stringify(rows));
    return rows;
  });

  await tap('Digit3');
  await row('Format', 'png');
  await check('exportPlain', () => exportMatches('exportPlain', kill - 0.1, kill + 0.1, [0, 0.5, 1]));
  await go(kill);
  await tap('KeyB');
  await check('exportRamp', () => exportMatches('exportRamp', kill - 0.2, kill + 0.6, [0.25, 0.5, 0.9]));
  await go(kill + 0.41);
  await check('exportFreeze', async () => {
    await tap('KeyF');
    await shot('01-dip-and-freeze');
    return exportMatches('exportFreeze', kill + 0.3, kill + 1.1, [0.1, 0.5, 0.9]);
  });
  await go(kill + 3);
  await check('exportRewind', async () => {
    await tap('KeyR', 0, { shiftKey: true });
    return exportMatches('exportRewind', kill + 3, kill + 4, [0.1, 0.3, 0.8]);
  });
  await command('timeReverse');
  await check('exportBackwards', async () => {
    const at = await total() - kill;
    return exportMatches('exportBackwards', at - 0.4, at + 0.1, [0.1, 0.6, 0.95]);
  });
  await undoAll();
  await check('undoAfterTime', async () => { assert.ok(Math.abs(await total() - length) < 1e-6); });

  // Esc in every drag.
  await go(kill);
  await tap('KeyF');
  await tap('KeyM', 0, { shiftKey: true });
  await go(kill - 1); await tap('BracketLeft', 0, { shiftKey: true });
  await go(kill + 2); await tap('BracketRight', 0, { shiftKey: true });
  await go(kill + 0.5);
  await evaluate(openPage('time'));
  await sleep(300);
  await shot('02-before-esc');
  await check('escFreezeGrip', async () => held(await escDrag(`document.querySelector('.time-grip')`, -20, `[document.querySelector('.time-block').style.width, document.getElementById('seek').max]`)));
  await check('escMarker', async () => held(await escDrag(`document.querySelector('.time-flag')`, 40, `document.querySelector('.time-flag').style.left`)));
  await check('escLoop', async () => held(await escDrag(`document.querySelector('.time-loop-end.is-out')`, 40, `document.querySelector('.time-loop').style.width`)));
  const sliderDrag = (panel, name, value) => evaluate(`(async () => { const wait = () => new Promise(done => setTimeout(done, 120));
    const range = [...document.querySelectorAll('section[data-panel=${panel}] label')].find(row => row.firstElementChild?.textContent === '${name}').querySelector('input'), read = () => [Number(range.value).toFixed(3), document.getElementById('seek').max];
    const before = read(); range.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    range.value = '${value}'; range.dispatchEvent(new Event('input', { bubbles: true })); await wait(); const during = read();
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true })); await wait();
    range.value = '${value}'; range.dispatchEvent(new Event('input', { bubbles: true }));
    range.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })); await wait();
    return { before, during, after: read() }; })()`);
  await check('escFreezeSlider', async () => held(await sliderDrag('holds', 'Freeze duration', 3)));
  await check('escSpeedSlider', async () => { await go(kill + 1.5); return held(await sliderDrag('speed', 'Speed', -2)); });
  await check('typedSpeed', async () => {
    const said = await evaluate(`(async () => { const range = document.querySelector('section[data-panel=speed] input[type=range]'), box = range.getBoundingClientRect();
      range.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + 5 })); await new Promise(done => setTimeout(done, 150));
      [...document.querySelectorAll('#ed-context-menu .ed-menu-item')].find(item => item.textContent.startsWith('Enter value')).click(); await new Promise(done => setTimeout(done, 150));
      const input = document.querySelector('.ed-type-value'), first = input.value; input.value = '0.5'; input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
      await new Promise(done => setTimeout(done, 150)); return [first, range.closest('label').querySelector('output').textContent]; })()`);
    assert.equal(said[1], '0.5×', said.join(' '));
    return said;
  });
  await undoAll();

  // Cameras: a frozen orbit whose freeze goes again, and a camera deleted while shots use it.
  await check('unfreezeOrbit', async () => {
    await go(kill);
    await command('shot-frozen');
    await go(kill + 1.2);
    await sleep(700);
    await shot('03-frozen-orbit');
    await tap('KeyB', 0, { shiftKey: true });
    const said = await status();
    await go(kill + 0.1);
    await sleep(700);
    await shot('04-orbit-after-unfreeze');
    assert.ok(Math.abs(await total() - length) < 0.01, said);
    return said;
  });
  await undoAll();
  await check('deleteCameraInShots', async () => {
    const lanes = () => evaluate(`[...document.querySelectorAll('.shot-block')].map(block => block.textContent)`);
    await go(kill - 2); await command('shot-orbit');
    await go(kill + 3); await command('shot-push');
    const before = await lanes();
    await evaluate(openPage('camera'));
    await sleep(300);
    await shot('05-two-cameras');
    await evaluate(`[...document.querySelectorAll('#editor-camera button')].find(button => button.title === 'Remove this camera and its cuts').click(), true`);
    const after = await lanes();
    await go(kill + 3.4);
    await sleep(300);
    await shot('06-camera-deleted');
    await click('#ed-undo');
    assert.deepEqual(await lanes(), before);
    assert.ok(after.length < before.length);
    return { before, after };
  });
  await undoAll();
  await check('cutWithoutCamera', async () => { await evaluate(`document.getElementById('cam-key-clear').click(), true`); await tap('Digit1'); await tap('KeyT'); assert.equal(await evaluate(`document.querySelector('.ed-lane-head[data-lane=shots]').hidden`), true); return status(); });

  // Clean playback comes back to where the free cam was.
  await check('cleanPlayback', async () => {
    await go(kill - 2); await command('shot-orbit'); await go(kill - 3);
    await tap('Digit2'); await key('KeyS'); await sleep(700); await key('KeyS', 'keyup'); await sleep(400);
    const stage = `document.getElementById('ed-cam-label').textContent`;
    const camera = () => evaluate(`document.getElementById('camera').value`);
    const before = await grab(), named = await evaluate(stage), seconds = await seekAt();
    await command('cleanPlayback'); await sleep(700);
    await shot('07-clean');
    await key('Escape'); await sleep(500);
    if (await evaluate(`document.getElementById('play').getAttribute('aria-pressed') === 'true'`)) await tap('Space');
    assert.equal(await camera(), 'free');
    await go(seconds);
    const same = await differ(before, await grab());
    assert.ok(same.off < 0.01, JSON.stringify(same));
    return { named, same };
  });
  await undoAll();

  // A canceled MP4 leaves nothing.
  await evaluate(openPage('export'));
  await row('Format', 'mp4');
  await setValue('video-resolution', '1080');
  await row('Range', 'film');
  await check('cancelVideo', async () => {
    const before = await fs.readdir(saveDir);
    await click('#video'); await sleep(3000);
    await shot('08-rendering');
    await click('#cancel'); await click('#cancel');
    await idle(60_000, 'cancel');
    const said = await status();
    await sleep(500);
    assert.deepEqual(await fs.readdir(saveDir), before);
    assert.match(said, /canceled/);
    return said;
  });

  // Memory over many edits with the monitor on.
  await check('memory', async () => {
    await undoAll();
    await go(kill - 2); await command('shot-orbit'); await tap('Digit2');
    const heap = async () => { await send('HeapProfiler.collectGarbage'); return Math.round((await send('Runtime.getHeapUsage')).usedSize / 1e6); };
    const round = async () => { for (let i = 0; i < 25; i++) { await setValue('seek', kill - 2 + i / 10, 'input'); await tap('KeyB'); await tap('KeyM', 0, { shiftKey: true }); await tap('KeyZ', 0, { ctrlKey: true }); await tap('KeyZ', 0, { ctrlKey: true }); } };
    await round();
    const start = await heap(), seen = [start];
    await command('monitor');
    for (let i = 0; i < 3; i++) { await round(); await sleep(400); seen.push(await heap()); }
    await sleep(500);
    await shot('09-monitor');
    await command('monitor');
    assert.ok(seen.at(-1) - seen[1] < 12, `MB: ${seen}`);
    return seen;
  });
  await undoAll();

  // Another take while a flight is recorded.
  await check('recordingAcrossTakes', async () => {
    await go(1); await tap('KeyU'); await key('KeyW'); await sleep(900); await key('KeyW', 'keyup');
    assert.equal(await evaluate(`document.querySelector('.ed-rec').hidden`), false);
    await app.openTake(takePath);
    await sleep(1500);
    assert.equal(await evaluate(`document.querySelector('.ed-rec').hidden`), true);
    assert.equal(await evaluate(`document.getElementById('ed-undo').disabled`), true, 'the new take has no edit from the old one');
  });
} catch (error) {
  results.error = error.stack;
  results.statuses = await app.statuses?.();
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = app.consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  await app.close();
  if (results.error || results.failed.length || results.consoleErrors.length) process.exitCode = 1;
}
