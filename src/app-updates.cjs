const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { copyFile, mkdir, rm } = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');

const repo = 'Junjie222/cs-sim';
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest';
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

function releaseFor(current, release) {
  const version = release.tag_name?.slice(1);
  if (release.draft || release.prerelease || !release.tag_name?.startsWith('v') ||
      !versionPattern.test(version) || !versionPattern.test(current)) return null;
  const installed = current.split('.').map(Number);
  const difference = version.split('.').map((n, i) => Number(n) - installed[i]).find(n => n !== 0);
  if (!(difference > 0)) return null;
  const name = 'cs-sim-' + version + '-Windows-x64.exe';
  const asset = release.assets?.find(row => row.name === name);
  const url = 'https://github.com/' + repo + '/releases/download/v' + version + '/' + name;
  if (asset?.browser_download_url !== url || asset.state !== 'uploaded' ||
      !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 512 * 1024 ** 2 ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) throw new Error('Missing verified Windows release');
  return { version, url, size: asset.size, hash: asset.digest.slice(7) };
}

async function check(current) {
  const response = await fetch(latest, { redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cs-sim/' + current } });
  if (!response.ok) throw new Error('Release check failed');
  return releaseFor(current, await response.json());
}

async function download(release, file, signal, progress, request = fetch) {
  const response = await request(release.url, { signal });
  if (!response.ok || !response.body) throw new Error('Download failed');
  const hash = createHash('sha256');
  let bytes = 0, last = -1;
  await pipeline(response.body, async function* (source) {
    for await (const chunk of source) {
      bytes += chunk.length;
      if (bytes > release.size) throw new Error('Unexpected update size');
      hash.update(chunk);
      const percent = Math.floor(100 * bytes / release.size);
      if (percent !== last) progress(last = percent);
      yield chunk;
    }
  }, createWriteStream(file, { flags: 'wx' }), { signal });
  if (bytes !== release.size || hash.digest('hex') !== release.hash) throw new Error('Update verification failed');
}

function registerUpdates({ app, ipcMain, fromStudio, setup }) {
  const target = process.env.PORTABLE_EXECUTABLE_FILE;
  const available = app.isPackaged && process.platform === 'win32' && process.arch === 'x64' &&
    target && path.isAbsolute(target) && path.extname(target).toLowerCase() === '.exe';
  let offer, checking, pending, cleanup;
  ipcMain.handle('update-check', async event => {
    if (!available || !fromStudio(event)) return null;
    const current = app.getVersion();
    if (pending) return { current, version: offer.version };
    try {
      checking ??= check(current).finally(() => { checking = null; });
      offer = await checking;
      return { current, version: offer?.version };
    } catch { return { current, failed: true }; }
  });
  ipcMain.on('update-cancel', event => {
    if (fromStudio(event)) pending?.abort();
  });
  ipcMain.handle('update-install', async event => {
    if (!available || !fromStudio(event) || !offer || pending) return 'unavailable';
    if (setup.busy()) return 'busy';
    const controller = pending = new AbortController();
    let settled;
    cleanup = new Promise(resolve => { settled = resolve; });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60 * 1000)]);
    const file = path.join(path.dirname(target), '.cs-sim-' + randomUUID() + '.part');
    let handedOff = false;
    try {
      await download(offer, file, signal, percent => event.sender.send('update-progress', percent));
      // The portable launcher removes its unpacked resources when the app exits.
      const folder = path.join(app.getPath('userData'), 'updater');
      await mkdir(folder, { recursive: true });
      const helper = path.join(folder, 'Update.exe');
      await copyFile(path.join(process.resourcesPath, 'Update.exe'), helper);
      if (setup.busy()) return 'busy';
      signal.throwIfAborted();
      if (event.sender.isDestroyed()) return 'cancelled';
      const child = spawn(helper, [String(process.pid), target, file, offer.hash], {
        cwd: folder, windowsHide: true, detached: true, stdio: 'ignore',
      });
      await once(child, 'spawn');
      child.unref();
      handedOff = true;
      app.quit();
      return 'restarting';
    } catch (error) {
      if (controller.signal.aborted) return 'cancelled';
      return ['EPERM', 'EACCES'].includes(error.code) ? 'permission' : 'failed';
    } finally {
      if (!handedOff) {
        await rm(file, { force: true }).catch(() => {});
        pending = null;
      }
      settled();
    }
  });
  return { stop() { pending?.abort(); return cleanup; } };
}

module.exports = { registerUpdates, releaseFor, check, download };
