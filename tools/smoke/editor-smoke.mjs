// Drives the replay editor in an off-screen, unfocusable Electron window (STRAFE_SMOKE=1). It never takes
// pointer lock, starts the cursor guard or shows a window: input is dispatched inside the page only.
// usage: node tools/smoke/editor-smoke.mjs <take.json> <output dir> [--render]
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const [takePath, outDir] = process.argv.slice(2);
const render = process.argv.includes('--render');
const port = 9300 + Math.floor(Math.random() * 400);
await fs.mkdir(outDir, { recursive: true });
const saveDir = path.resolve(outDir, 'saved');
await fs.mkdir(saveDir, { recursive: true });
const profile = path.resolve(outDir, 'profile');
const electron = path.resolve('node_modules/electron/dist/electron.exe');
const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`], {
  env: { ...process.env, STRAFE_SMOKE: '1', STRAFE_SMOKE_SAVE_DIR: saveDir }, stdio: ['ignore', 'pipe', 'pipe'],
});
const log = [];
child.stdout.on('data', data => log.push(String(data)));
child.stderr.on('data', data => log.push(String(data)));
const results = {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connect() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const rows = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const target = rows.find(row => row.type === 'page' && /index\.html/.test(row.url));
      if (target) return target;
    } catch { /* starting */ }
    await sleep(500);
  }
  throw new Error('The app did not open a debuggable page.');
}

const target = await connect();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
let id = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text);
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    consoleErrors.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '));
  }
  const waiter = pending.get(message.id);
  if (!waiter) return;
  pending.delete(message.id);
  if (message.error) waiter.reject(new Error(message.error.message));
  else waiter.resolve(message.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const n = ++id;
  pending.set(n, { resolve, reject });
  ws.send(JSON.stringify({ id: n, method, params }));
});
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};
const waitFor = async (expression, timeoutMs = 120_000, label = expression) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await evaluate(expression).catch(() => false)) return Date.now() - started;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}`);
};
const shot = async name => {
  const image = await send('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(outDir, `${name}.png`), Buffer.from(image.data, 'base64'));
};
const key = (code, type = 'keydown', extra = '') => evaluate(`document.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${code}', bubbles: true ${extra} })), true`);
const tap = async (code, holdMs = 0) => { await key(code); if (holdMs) await sleep(holdMs); await key(code, 'keyup'); };

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');
  // The file input ignores takes while the local library is still restoring.
  const bootMs = await waitFor(`/^Play /.test(document.getElementById('play-sub').textContent)`, 180_000, 'boot');
  results.bootMs = bootMs;
  await sleep(1500);
  await shot('01-menu');

  // Load the take through the real file input.
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#take-file' });
  const openStarted = Date.now();
  await send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(takePath)] });
  await waitFor(`!document.getElementById('take-ready').hidden && !document.getElementById('review-take').disabled`, 60_000, 'take ready');
  results.openTakeMs = Date.now() - openStarted;
  await evaluate(`document.getElementById('review-take').click(), true`);
  await waitFor(`document.body.className.includes('screen-review') || document.querySelector('.screen-review') !== null || !document.getElementById('play').disabled`, 30_000, 'editor');
  await sleep(2500);
  results.editorOpenMs = Date.now() - openStarted;
  await shot('02-editor-pov');

  // Free cam: switch with the hotkey, fly forward and look around with in-page events.
  await tap('Digit4');
  await sleep(400);
  results.freeMode = await evaluate(`document.getElementById('camera').value`);
  const before = await evaluate(`document.getElementById('cam-fov').value`);
  await tap('KeyS', 600);
  await tap('KeyE', 300);
  await evaluate(`(() => {
    const stage = document.getElementById('stage');
    stage.dispatchEvent(new PointerEvent('pointerdown', { button: 2, pointerId: 7, bubbles: true }));
    for (let i = 0; i < 10; i++) stage.dispatchEvent(new PointerEvent('pointermove', { movementX: -12, movementY: 3, pointerId: 7, bubbles: true }));
    stage.dispatchEvent(new PointerEvent('pointerup', { button: 2, pointerId: 7, bubbles: true }));
    return true;
  })()`);
  await sleep(500);
  await shot('03-free-cam');
  results.freeFovBefore = before;

  // Two camera keys a second apart, then preview the path.
  await tap('KeyK');
  await evaluate(`(() => { const seek = document.getElementById('seek'); seek.value = String(Math.min(Number(seek.max), 1.5)); seek.dispatchEvent(new Event('input')); return true; })()`);
  await tap('KeyD', 700);
  await tap('KeyK');
  results.cameraKeys = await evaluate(`document.getElementById('cam-key-count').textContent`);
  await tap('Digit5');
  await evaluate(`(() => { const seek = document.getElementById('seek'); seek.value = '0.75'; seek.dispatchEvent(new Event('input')); return true; })()`);
  await sleep(600);
  results.pathMode = await evaluate(`document.getElementById('camera').value`);
  await shot('04-camera-path');

  // Night look with the aim-at-player and handheld controls.
  await evaluate(`(() => { const s = document.getElementById('look-preset'); s.value = 'night'; s.dispatchEvent(new Event('change')); return true; })()`);
  await evaluate(`(() => { const c = document.getElementById('cam-track'); c.checked = true; c.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(800);
  await shot('05-night-path');
  await evaluate(`(() => { const s = document.getElementById('look-preset'); s.value = 'fog'; s.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(800);
  await shot('06-fog');
  await evaluate(`(() => { const s = document.getElementById('look-preset'); s.value = 'cinematic'; s.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(800);
  await shot('07-cinematic');
  results.lookLabel = await evaluate(`document.getElementById('look-preset-label').textContent`);

  // Transport shortcuts.
  await tap('Home');
  const home = await evaluate(`Number(document.getElementById('seek').value)`);
  await tap('ArrowRight');
  const stepped = await evaluate(`Number(document.getElementById('seek').value)`);
  results.tickStep = stepped - home;
  await tap('KeyL');
  results.loop = await evaluate(`document.getElementById('loop').getAttribute('aria-pressed')`);

  // Save the take with its edit.
  await evaluate(`document.getElementById('review-save').click(), true`);
  await waitFor(`/Saved/.test(document.getElementById('status').textContent)`, 20_000, 'take save');
  const saved = (await fs.readdir(saveDir)).filter(name => name.endsWith('.json'));
  const take = JSON.parse(await fs.readFile(path.join(saveDir, saved.at(-1)), 'utf8'));
  results.savedEdit = { keys: take.edit?.cameraKeys?.length, look: take.edit?.look?.preset, track: take.edit?.track };

  await evaluate(`document.getElementById('video-still').click(), true`);
  await waitFor(`/Saved .*\\.png/.test(document.getElementById('status').textContent)`, 20_000, 'frame save');
  results.still = (await fs.readdir(saveDir)).filter(name => name.endsWith('.png'));

  if (render) {
    // A short vertical clip with the speed counter, streamed to disk.
    await evaluate(`(() => {
      const set = (id, value) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change')); };
      set('video-aspect', '9:16'); set('video-resolution', '720'); set('video-fps', '30'); set('video-speed', '0.5');
      const speedo = document.getElementById('video-speedo'); speedo.checked = true; speedo.dispatchEvent(new Event('change'));
      const seek = document.getElementById('seek'); seek.value = '2.5'; seek.dispatchEvent(new Event('input'));
      document.getElementById('mark-out').click();
      seek.value = '0.5'; seek.dispatchEvent(new Event('input'));
      document.getElementById('mark-in').click();
      return true;
    })()`);
    await shot('08-vertical-guide');
    const renderStarted = Date.now();
    await evaluate(`document.getElementById('video').click(), true`);
    await waitFor(`/Saved|canceled|Error|failed|exceeds|No video/i.test(document.getElementById('status').textContent) && document.getElementById('progress-box').hidden`, 600_000, 'render');
    results.renderMs = Date.now() - renderStarted;
    results.renderStatus = await evaluate(`document.getElementById('status').textContent`);
    const videos = (await fs.readdir(saveDir)).filter(name => /\.(mp4|webm)$/.test(name));
    results.videos = await Promise.all(videos.map(async name => ({ name, bytes: (await fs.stat(path.join(saveDir, name))).size })));
  }
  results.status = await evaluate(`document.getElementById('status').textContent`);
} catch (error) {
  results.error = error.message;
  results.statuses = await evaluate(`({ status: document.getElementById('status')?.textContent, haven: document.getElementById('haven-status')?.textContent,
    take: document.getElementById('take-status')?.textContent, body: document.body.className, mapCount: document.querySelectorAll('[data-map-id]').length })`).catch(e => e.message);
  await shot('zz-failure').catch(() => {});
} finally {
  results.consoleErrors = consoleErrors.slice(0, 20);
  await fs.writeFile(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  await fs.writeFile(path.join(outDir, 'app.log'), log.join(''));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
  child.kill();
}
