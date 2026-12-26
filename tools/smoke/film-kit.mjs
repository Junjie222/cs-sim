// Helpers for checking the replay director in an off-screen, unfocusable window (app-session.mjs): the page's controls by their label,
// frames as pixels, renders and what is in them, and checks that do not stop at the first one that fails.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { launchApp, sleep } from './app-session.mjs';
import { openPage } from './open-page.mjs';

/** 8-bit PNGs as Chromium writes them, as { width, height, channels, out }. */
export async function readPng(file) {
  const data = await fs.readFile(file);
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20), channels = { 0: 1, 2: 3, 6: 4 }[data[25]], parts = [];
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
export function differ(a, b) {
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  let sum = 0, off = 0;
  for (let i = 0; i < a.width * a.height; i++) {
    let most = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.out[i * a.channels + c] - b.out[i * b.channels + c]); sum += d; most = Math.max(most, d); }
    if (most > 24) off++;
  }
  return { mean: Number((sum / (a.width * a.height * 3)).toFixed(3)), off: Number((off / (a.width * a.height)).toFixed(5)) };
}

/** Opens the app with a take in the editor. */
export async function openKit(takePath, outDir, options) {
  await fs.mkdir(outDir, { recursive: true });
  const app = await launchApp(outDir, options);
  const { evaluate, waitFor, tap, setValue, saveDir, send } = app;
  const results = { failed: [] };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  const status = () => evaluate(`document.getElementById('status').textContent`);
  const kit = {
    ...app, app, results, click, status, sleep,
    seekAt: () => evaluate(`Number(document.getElementById('seek').value)`),
    total: () => evaluate(`Number(document.getElementById('seek').max)`),
    go: async seconds => { await setValue('seek', seconds, 'input'); await sleep(350); },
    command: id => evaluate(`(document.querySelector('.ed-menu-item[data-command="${id}"]') ?? document.querySelector('#ed-palette-extra [data-command="${id}"]') ?? document.querySelector('[data-command="${id}"]')).click(), true`),
    page: async id => { await evaluate(openPage(id)); await sleep(250); },
    /** Sets the control of the row `label` in `scope` (a selector), as a person would. */
    row: (label, value, scope = '.inspector', event) => evaluate(`(() => { const row = [...document.querySelectorAll('${scope} label')].find(label => label.textContent.trim().startsWith(${JSON.stringify(label)}) && label.offsetParent);
      if (!row) throw new Error('no row ' + ${JSON.stringify(label)}); const input = row.querySelector('select, input');
      if (input.type === 'checkbox') { if (input.checked !== ${JSON.stringify(value)}) input.click(); return input.checked; }
      input.value = ${JSON.stringify(String(value))}; input.dispatchEvent(new Event('${event ?? ''}' || (input.type === 'range' ? 'input' : 'change'), { bubbles: true })); return input.value; })()`),
    idle: (ms, what) => waitFor(`document.getElementById('progress-box').hidden && !document.getElementById('play').disabled`, ms, what),
    undoAll: async () => { for (let i = 0; i < 160 && !(await evaluate(`document.getElementById('ed-undo').disabled`)); i++) await click('#ed-undo'); },
    /** A picture of the page. The page draws on demand and a capture waits for a frame, so one is asked for. */
    async shot(name) {
      const nudge = setInterval(() => void evaluate(`window.dispatchEvent(new Event('resize')), true`).catch(() => {}), 400);
      try { await Promise.race([app.shot(name), sleep(9000).then(() => { throw new Error(`No picture for ${name}.`); })]); } catch (error) { console.warn(error.message); } finally { clearInterval(nudge); }
    },
    /** A pointer drag on the element `find` (an expression) answers. `keep` leaves the pointer down and answers `read` then. */
    drag: (find, dx, dy, { mods = {}, read = 'null', end = true, from = [0.5, 0.5] } = {}) => evaluate(`(async () => { const node = ${find}; const box = node.getBoundingClientRect(), wait = () => new Promise(done => setTimeout(done, 140));
      const at = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 11, ...${JSON.stringify(mods)}, clientX: box.left + box.width * ${from[0]}, clientY: box.top + box.height * ${from[1]} };
      node.dispatchEvent(new PointerEvent('pointerdown', at));
      for (const part of [0.2, 0.5, 0.8, 1]) node.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: at.clientX + ${dx} * part, clientY: at.clientY + ${dy} * part }));
      await wait(); const during = ${read};
      if (${end}) { (node.isConnected ? node : document.body).dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0, clientX: at.clientX + ${dx}, clientY: at.clientY + ${dy} })); await wait(); }
      return during; })()`),
    /** Saves the frame at the playhead without overlays and answers its file. */
    async grab(name) {
      const before = new Set(await fs.readdir(saveDir));
      await tap('KeyG', 0, { shiftKey: true });
      for (let i = 0; i < 160; i++) {
        await sleep(150);
        const file = (await fs.readdir(saveDir)).find(name => !before.has(name) && name.endsWith('.png'));
        if (file && await evaluate(`!document.getElementById('play').disabled`)) { const to = path.join(outDir, `${name}.png`); await fs.rename(path.join(saveDir, file), to); return to; }
      }
      throw new Error(`No frame was saved: ${await status()}`);
    },
    /** Renders [from, to] and answers the new entry in the save folder. */
    async render(from, to, ms = 240_000) {
      await kit.go(from); await tap('KeyI'); await kit.go(to); await tap('KeyO');
      const before = new Set(await fs.readdir(saveDir));
      await click('#video');
      await sleep(500);
      await kit.idle(ms, 'the render');
      const made = (await fs.readdir(saveDir)).filter(name => !before.has(name) && !name.endsWith('.strafe-look.json'));
      assert.ok(made.length, await status());
      return path.join(saveDir, made.find(name => !/-(plate|matte|depth|normal)\./.test(name)) ?? made[0]);
    },
    async check(name, run) {
      try { results[name] = await run() ?? 'ok'; } catch (error) {
        results.failed.push(name);
        results[name] = error.message.slice(0, 1500);
        await kit.shot(`failed-${name}`);
        await evaluate(`document.querySelector('dialog[open]')?.close(), true`).catch(() => {});
      }
      console.log(name, JSON.stringify(results[name])?.slice(0, 600));
    },
    async close() {
      results.errors = app.consoleErrors;
      await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 1));
      console.log('failed', JSON.stringify(results.failed), 'errors', JSON.stringify(app.consoleErrors).slice(0, 2500));
      await app.close();
    },
  };
  try {
    await app.waitForMenu();
    await sleep(1000);
    await app.openTake(takePath);
    await sleep(2500);
    await evaluate(`document.getElementById('trim-reset').click(), document.getElementById('cam-key-clear').click(), true`);
    await evaluate(`document.getElementById('video-quick-save').checked || document.getElementById('video-quick-save').click(), true`);
  } catch (error) { await app.close(); throw error; }
  return kit;
}
/** The export's size and rate for quick checks. */
export async function smallExport({ page, row, setValue }, { size = '640x360', fps = '30' } = {}) {
  await page('export');
  await setValue('video-resolution', 'custom');
  await row('Custom resolution', size, '#editor-export');
  await setValue('video-fps', fps);
  await setValue('video-blend', '1');
}
