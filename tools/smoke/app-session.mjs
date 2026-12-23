// Starts cs-sim in an off-screen, unfocusable Electron window (STRAFE_SMOKE=1) and drives it over the
// Chrome DevTools Protocol. It never takes pointer lock, starts the cursor guard or shows a window: every input
// is dispatched inside the page.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function launchApp(outDir, { perf = false, benchmark = false, size = process.env.STRAFE_SMOKE_SIZE, extraArgs = [] } = {}) {
  const port = 9300 + Math.floor(Math.random() * 400);
  await fs.mkdir(outDir, { recursive: true });
  const saveDir = path.resolve(outDir, 'saved');
  await fs.mkdir(saveDir, { recursive: true });
  const electron = path.resolve('node_modules/electron/dist/electron.exe');
  const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${path.resolve(outDir, 'profile')}`, ...extraArgs], {
    env: { ...process.env, STRAFE_SMOKE: '1', STRAFE_SMOKE_SAVE_DIR: saveDir,
      STRAFE_PERF: perf ? '1' : '0', STRAFE_BENCHMARK: benchmark ? '1' : '0', STRAFE_SMOKE_SIZE: size ?? '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', data => log.push(String(data)));
  child.stderr.on('data', data => log.push(String(data)));

  let target;
  for (let attempt = 0; attempt < 120 && !target; attempt++) {
    try {
      const rows = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = rows.find(row => row.type === 'page' && /index\.html/.test(row.url));
    } catch { /* starting */ }
    if (!target) await sleep(500);
  }
  if (!target) {
    child.kill();
    throw new Error('The app did not open a debuggable page.');
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  const session = {};
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) session.onEvent?.(message.method, message.params);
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
  const key = (code, type = 'keydown', modifiers = {}) =>
    evaluate(`document.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${code}', bubbles: true, cancelable: true, ...${JSON.stringify(modifiers)} })), true`);
  const tap = async (code, holdMs = 0, modifiers = {}) => {
    await key(code, 'keydown', modifiers);
    if (holdMs) await sleep(holdMs);
    await key(code, 'keyup', modifiers);
  };
  const setValue = (id, value, event = 'change') =>
    evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('${event}')); return true; })()`);
  const drag = (dx, dy, steps = 10) => evaluate(`(() => {
    const stage = document.getElementById('stage');
    stage.dispatchEvent(new PointerEvent('pointerdown', { button: 2, pointerId: 7, bubbles: true }));
    for (let i = 0; i < ${steps}; i++) stage.dispatchEvent(new PointerEvent('pointermove', { movementX: ${dx}, movementY: ${dy}, pointerId: 7, bubbles: true }));
    stage.dispatchEvent(new PointerEvent('pointerup', { button: 2, pointerId: 7, bubbles: true }));
    return true;
  })()`);

  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');

  // The file input ignores takes while the local library is still restoring.
  const waitForMenu = () => waitFor(`/^Play /.test(document.getElementById('play-sub').textContent)`, 180_000, 'boot');
  const openTake = async takePath => {
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#take-file' });
    const started = Date.now();
    await send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(takePath)] });
    await waitFor(`!document.getElementById('take-ready').hidden && !document.getElementById('review-take').disabled`, 180_000, 'take ready');
    const readyMs = Date.now() - started;
    await evaluate(`document.getElementById('review-take').click(), true`);
    await waitFor(`!document.getElementById('play').disabled`, 30_000, 'editor');
    return readyMs;
  };
  const statuses = () => evaluate(`({ status: document.getElementById('status')?.textContent,
    take: document.getElementById('take-status')?.textContent, body: document.body.className })`).catch(error => error.message);
  const close = async () => {
    await fs.writeFile(path.join(outDir, 'app.log'), log.join(''));
    ws.close();
    // The GPU process can outlive the window by minutes, and the next run would then share the machine with it: end the
    // whole tree and wait for it.
    const gone = child.exitCode !== null || new Promise(resolve => child.once('exit', resolve));
    if (process.platform === 'win32') await new Promise(resolve => execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => resolve()));
    child.kill();
    await Promise.race([gone, sleep(15_000)]);
  };
  // `onEvent(method, params)` may be set to receive every CDP event (tracing, for example).
  return Object.assign(session, { pid: child.pid, port, saveDir, send, evaluate, waitFor, shot, key, tap, setValue, drag, waitForMenu, openTake, statuses, consoleErrors, close });
}
