const { app, BrowserWindow, dialog, net, protocol, session, shell } = require('electron');
// Ask Windows to render the game with the discrete GPU instead of the iGPU on hybrid laptops/desktops.
app.commandLine.appendSwitch('force_high_performance_gpu');
// Unlock the compositor's refresh-rate cap; the in-app FPS overlay should show the real frame rate rather than the
// monitor's 60/75 Hz refresh. Tearing is possible on displays without adaptive sync.
app.commandLine.appendSwitch('disable-gpu-vsync');
app.commandLine.appendSwitch('disable-frame-rate-limit');
const { access, mkdir, open, rename, rm, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  fileStillMatches, flushHashCache, locateDirectorMapArmory, useHashCache,
  listDirectorCosmetics, listDirectorMaps, listDirectorPlayers, listWeaponAudio,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared, readStagedMapSceneChunk, readWeaponAudioClip,
} = require('./located-pack.cjs');
const { createCursorGuard } = require('./cursor-guard.cjs');
const { listTakeFiles, validRecentName, writeRecentTake } = require('./recent-takes.cjs');

const origin = 'sandbox://studio';
const entry = `${origin}/index.html`;
const files = new Set(['/index.html', '/src/styles.css', '/build/renderer.js', '/assets/icon.svg']);
// Read-only data assets live under their own folders rather than an arbitrary file route.
// Weapon silhouettes feed the armory panel and finish swatches feed the skin picker; both are
// shipped by electron-builder (`build.files`) and copied by tools/build-tauri-web.cjs.
const assetFolders = ['/assets/glove-skins/', '/assets/weapon-icons/', '/assets/finishes/'];
// Resolve a sandbox:// URL to a file inside the app directory, or null when the route is not allowlisted.
// The resolved path must stay inside a listed asset folder, so dot segments, backslashes and encoded
// separators cannot escape the packaged assets even on Windows.
function resolveSandboxAsset(appPath, rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.host !== 'studio') return null;
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return null; }
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const root = path.resolve(appPath);
  if (files.has(pathname)) {
    const file = path.resolve(root, pathname.slice(1));
    return file.startsWith(root + path.sep) ? file : null;
  }
  const folder = assetFolders.find(candidate => pathname.startsWith(candidate));
  if (!folder) return null;
  const base = path.resolve(root, folder.slice(1));
  const target = path.resolve(root, pathname.slice(1));
  return target.startsWith(base + path.sep) ? target : null;
}
// Automated smoke runs save into a folder instead of opening a dialog on the user's screen.
function showSaveDialog(window, options) {
  const folder = !app.isPackaged && process.env.STRAFE_SMOKE === '1' && process.env.STRAFE_SMOKE_SAVE_DIR;
  if (folder) return Promise.resolve({ canceled: false, filePath: path.join(folder, path.basename(options.defaultPath)) });
  return dialog.showSaveDialog(window, options);
}

// Renders and frames saved without asking go to Videos\cs-sim (the smoke folder in automated checks),
// never replacing an earlier file.
async function quickSavePath(name, extension) {
  const smokeFolder = !app.isPackaged && process.env.STRAFE_SMOKE === '1' && process.env.STRAFE_SMOKE_SAVE_DIR;
  const folder = smokeFolder || path.join(app.getPath('videos'), 'cs-sim');
  await mkdir(folder, { recursive: true });
  for (let copy = 1; copy < 1000; copy++) {
    const candidate = path.join(folder, `${name}${copy > 1 ? `-${copy}` : ''}.${extension}`);
    try { await access(candidate); } catch { return candidate; }
  }
  throw new Error('Too many saved files share this name.');
}

// A look preset written beside an export (look-preset.mjs): `<file>.strafe-look.json`. Never fails the export itself.
async function writeLookSidecar(filePath, sidecar) {
  if (typeof sidecar !== 'string' || !sidecar.length || sidecar.length > 512 * 1024) return;
  try {
    if (JSON.parse(sidecar)?.format !== 'strafe-look') return;
    const target = path.join(path.dirname(filePath), `${path.basename(filePath, path.extname(filePath))}.strafe-look.json`);
    await writeFile(target, sidecar);
  } catch (error) { console.warn('Look preset not written:', error.message); }
}
// Pack files the renderer may fetch as sandbox://studio/pack/<token>: each one was located and hash-checked by
// locate-director-map-armory, and is served only while the file on disk is still the one that was checked.
const packFiles = new Map();
function registerPackFile(record) {
  const token = randomUUID();
  packFiles.set(token, record);
  if (packFiles.size > 256) packFiles.delete(packFiles.keys().next().value);
  return `sandbox://studio/pack/${token}`;
}
function packFileFor(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  const match = url.host === 'studio' && /^\/pack\/([0-9a-f-]{36})$/.exec(url.pathname);
  return match ? packFiles.get(match[1]) ?? null : null;
}
const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'],
  ['csv', 'FPS log'],
  ['png', 'PNG image'],
]);
// Takes saved beside VALORANT Movie Maker projects by earlier versions stay listed in the take library.
const directorFolder = 'VALORANT Movie Maker';

async function readJsonText(filename, maxBytes) {
  const handle = await open(filename, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) throw new Error('Invalid file size.');
    const buffer = Buffer.alloc(info.size);
    const { bytesRead } = await handle.read(buffer);
    if (bytesRead !== buffer.length) throw new Error('The file changed while reading.');
    return buffer.toString('utf8').replace(/^\uFEFF/, '');
  } finally { await handle.close(); }
}

// Takes the editor kept automatically (see recent-takes.cjs); smoke runs have their own profile, so their own folder.
const recentTakeFolder = () => path.join(app.getPath('userData'), 'Recent takes');
// Writes queue, so two quick saves of one take never race on its file, and quitting waits for the last one.
let recentTakeWrites = Promise.resolve();

async function takeLibraryChoices() {
  const saved = await listTakeFiles(path.join(app.getPath('documents'), directorFolder, 'Projects'));
  const recent = (await listTakeFiles(recentTakeFolder())).map(file => ({ ...file, recent: true }));
  return [...saved, ...recent].sort((a, b) => b.modified - a.modified).slice(0, 48);
}

// supportFetchAPI lets the renderer use fetch() for packaged JSON (finish manifests, catalogs);
// XHR and <img> already work with the standard/secure privileges alone.
protocol.registerSchemesAsPrivileged([{ scheme: 'sandbox', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const ownsInstance = !app.isPackaged || app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();

app.whenReady().then(() => {
  if (!ownsInstance) return;
  protocol.handle('sandbox', async request => {
    const packFile = packFileFor(request.url);
    if (packFile) {
      if (!await fileStillMatches(packFile)) return new Response(null, { status: 409 });
      return net.fetch(pathToFileURL(packFile.filename).href).catch(() => new Response(null, { status: 404 }));
    }
    const file = resolveSandboxAsset(app.getAppPath(), request.url);
    if (!file) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).href).catch(() => new Response(null, { status: 404 }));
  });

  const sessionPolicy = session.defaultSession;
  sessionPolicy.setPermissionCheckHandler((contents, permission) =>
    contents?.getURL() === entry && permission === 'pointerLock');
  sessionPolicy.setPermissionRequestHandler((contents, permission, callback) =>
    callback(contents.getURL() === entry && permission === 'pointerLock'));

  const { ipcMain } = require('electron');
  let readingDirectorPack = false;
  let directorMapQueue = Promise.resolve();
  const stagedMapScenes = new WeakMap();
  function queueMapRead(read) {
    const result = directorMapQueue.then(read);
    // The queue owns completion only. A fulfilled read may contain several hundred MiB.
    directorMapQueue = result.then(() => {}, () => {});
    return result;
  }
  const fromStudio = event => event.senderFrame === event.sender.mainFrame && event.senderFrame?.url === entry;
  let settingsStore;
  function getSettingsStore(event) {
    if (!fromStudio(event)) throw new Error('Settings are unavailable.');
    const { SettingsStore } = require('./settings-store.cjs');
    return settingsStore ??= new SettingsStore(path.join(app.getPath('userData'), 'settings.sqlite'));
  }
  ipcMain.on('profile-settings', (event, operation, values) => {
    try {
      const store = getSettingsStore(event);
      if (operation === 'load') event.returnValue = { values: store.load(values) };
      else if (operation === 'save') {
        store.write(values);
        event.returnValue = { saved: true };
      } else throw new Error('Unknown settings operation.');
    } catch (error) {
      console.error('Profile settings:', error.message);
      event.returnValue = { error: 'The Windows settings profile could not be read or written.' };
    }
  });
  // The renderer's usual save: it never waits on this process (a synchronous save stalled whole frames whenever this
  // process was busy reading a pack). Requests are handled in the order they were sent.
  ipcMain.handle('profile-settings-save', (event, values) => {
    getSettingsStore(event).write(values);
    return true;
  });
  // The window blocks page navigation, so a renderer-requested reload goes through here.
  ipcMain.on('reload-studio', event => { if (fromStudio(event)) event.sender.reload(); });
  ipcMain.handle('save-session-loadouts', (event, sessionLoadouts) => getSettingsStore(event).write({ sessionLoadouts }));
  let takeLibrary = [];
  ipcMain.handle('list-takes', async event => {
    if (!fromStudio(event)) throw new Error('The take library is unavailable.');
    takeLibrary = await takeLibraryChoices();
    return takeLibrary.map(({ name, size, modified, recent }, id) => ({ id, name, size, modified, recent: recent === true }));
  });
  ipcMain.handle('autosave-take', (event, name, text) => {
    if (!fromStudio(event) || !validRecentName(name) || typeof text !== 'string') throw new Error('Autosave is unavailable.');
    const job = recentTakeWrites.then(() => writeRecentTake(recentTakeFolder(), name, text)).then(() => true);
    recentTakeWrites = job.catch(() => {});
    return job;
  });
  ipcMain.handle('read-take', async (event, id) => {
    const entry = Number.isInteger(id) ? takeLibrary[id] : null;
    if (!fromStudio(event) || !entry) throw new Error('Choose an available take.');
    return { name: entry.name, text: await readJsonText(entry.path, 128 * 1024 ** 2) };
  });
  ipcMain.handle('read-director-pack', async (event, includeHaven, slots) => {
    if (!fromStudio(event) || readingDirectorPack) throw new Error('Prepared files are unavailable.');
    readingDirectorPack = true;
    try {
      const options = includeHaven && typeof includeHaven === 'object'
        ? { includeHaven: includeHaven.includeHaven !== false, slots: Array.isArray(includeHaven.slots) ? includeHaven.slots : null }
        : { includeHaven: includeHaven !== false, slots: Array.isArray(slots) ? slots : null };
      return await readDirectorPack(app.getPath('documents'), options);
    }
    finally { readingDirectorPack = false; }
  });
  ipcMain.handle('list-director-maps', event => {
    if (!fromStudio(event)) throw new Error('Prepared maps are unavailable.');
    return listDirectorMaps(app.getPath('documents'));
  });
  useHashCache(path.join(app.getPath('userData'), 'pack-hashes.json'));
  app.on('before-quit', () => { void flushHashCache(); });
  // The editor saves its take as the window closes; give that write up to 3 s to land before exiting.
  let recentTakesSettled = false;
  app.on('will-quit', event => {
    if (recentTakesSettled) return;
    recentTakesSettled = true;
    event.preventDefault();
    void Promise.race([recentTakeWrites, new Promise(resolve => setTimeout(resolve, 3000))]).finally(() => app.quit());
  });
  const slotList = slots => Array.isArray(slots) && slots.length <= 64 && slots.every(Number.isInteger) ? slots : null;
  ipcMain.handle('read-director-map', async (event, id, options) => {
    if (!fromStudio(event)) throw new Error('Prepared maps are unavailable.');
    const armorySlots = slotList(options?.armorySlots);
    const stageScene = options?.streamScene === true ? scene => {
      const token = randomUUID();
      stagedMapScenes.set(event.sender, { token, scene, offset: 0, reading: false, frame: event.senderFrame });
      return token;
    } : undefined;
    return queueMapRead(() => readDirectorMap(app.getPath('documents'), id, {
      armorySlots, lightmap: options?.lightmap === 'atlas' ? 'atlas' : options?.lightmap !== false, stageScene,
    }));
  });
  ipcMain.handle('read-director-map-chunk', async (event, token, offset) => {
    const staged = stagedMapScenes.get(event.sender);
    if (!fromStudio(event) || !staged || staged.frame !== event.senderFrame || staged.token !== token ||
        staged.offset !== offset || staged.reading) throw new Error('The map scene stream is unavailable.');
    staged.reading = true;
    try {
      const bytes = await readStagedMapSceneChunk(staged.scene, offset);
      if (stagedMapScenes.get(event.sender) !== staged) throw new Error('The map scene stream was replaced.');
      staged.offset += bytes.byteLength;
      if (staged.offset === Number(staged.scene.info.size)) stagedMapScenes.delete(event.sender);
      return bytes;
    } catch (error) {
      if (stagedMapScenes.get(event.sender) === staged) stagedMapScenes.delete(event.sender);
      throw error;
    } finally {
      staged.reading = false;
    }
  });
  ipcMain.handle('locate-director-map-armory', async (event, id, slots) => {
    if (!fromStudio(event) || !slotList(slots)) throw new Error('Prepared weapons are unavailable.');
    const records = await locateDirectorMapArmory(app.getPath('documents'), id, slots);
    return records.map(({ filename, info, ...record }) => ({ ...record, size: Number(info.size), url: registerPackFile({ filename, info }) }));
  });
  ipcMain.handle('read-director-map-armory', async (event, id, slots) => {
    if (!fromStudio(event) || !slotList(slots)) throw new Error('Prepared weapons are unavailable.');
    return queueMapRead(() => readDirectorMapArmory(app.getPath('documents'), id, slots));
  });
  ipcMain.handle('list-director-cosmetics', (event, previousSignature) => {
    if (!fromStudio(event)) throw new Error('Prepared cosmetics are unavailable.');
    return listDirectorCosmetics(app.getPath('documents'), previousSignature);
  });
  ipcMain.handle('read-director-cosmetic', async (event, key) => {
    if (!fromStudio(event)) throw new Error('Prepared cosmetics are unavailable.');
    return readDirectorCosmetic(app.getPath('documents'), key);
  });
  ipcMain.handle('read-director-agent-hands', async (event, code) => {
    if (!fromStudio(event)) throw new Error('Prepared agent hands are unavailable.');
    return readDirectorAgentHands(app.getPath('documents'), code);
  });
  ipcMain.handle('list-director-players', event => {
    if (!fromStudio(event)) throw new Error('Prepared player models are unavailable.');
    return listDirectorPlayers(app.getPath('documents'));
  });
  ipcMain.handle('read-director-player-agent', async (event, code) => {
    if (!fromStudio(event)) throw new Error('Prepared player model is unavailable.');
    return readDirectorPlayerAgent(app.getPath('documents'), code);
  });
  ipcMain.handle('read-director-player-shared', event => {
    if (!fromStudio(event)) throw new Error('Prepared shared player data is unavailable.');
    return readDirectorPlayerShared(app.getPath('documents'));
  });
  ipcMain.handle('list-weapon-audio', event => {
    if (!fromStudio(event)) throw new Error('Native weapon audio is unavailable.');
    return listWeaponAudio(app.getPath('documents'));
  });
  ipcMain.handle('read-weapon-audio-clip', (event, relativePath) => {
    if (!fromStudio(event)) throw new Error('Native weapon audio is unavailable.');
    return readWeaponAudioClip(app.getPath('documents'), relativePath);
  });
  let saving = false;
  // The last file this session saved, for Show in folder. Only paths the app wrote itself are revealed.
  let lastSavedPath;
  ipcMain.handle('reveal-last-save', event => {
    if (!fromStudio(event) || !lastSavedPath) return false;
    shell.showItemInFolder(lastSavedPath);
    return true;
  });
  ipcMain.handle('save-export', async (event, exportFile) => {
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== entry || saving) {
      throw new Error('Save is unavailable.');
    }
    const { extension, name, data } = exportFile;
    const label = extension === 'json' && exportFile.kind === 'look' ? 'Look preset' : formats.get(extension);
    const bytes = (extension === 'json' || extension === 'csv') && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm' || extension === 'png') && data instanceof ArrayBuffer ? Buffer.from(data) : null;
    const validName = typeof name === 'string' && /^[a-z0-9-]{1,115}$/.test(name);
    if (!label || !validName || !bytes?.length || bytes.length > 550 * 1024 ** 2) {
      throw new Error('Invalid export data.');
    }

    saving = true;
    let temporary;
    try {
      let filePath;
      if (extension === 'png' && exportFile.quick === true) {
        filePath = await quickSavePath(name, extension);
      } else {
        const result = await showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
          title: `Save ${label.toLowerCase()}`,
          defaultPath: `${name}.${extension}`,
          filters: [{ name: label, extensions: [extension] }],
          properties: ['showOverwriteConfirmation'],
        });
        if (result.canceled) return null;
        filePath = result.filePath;
        if (path.extname(filePath).toLowerCase() !== `.${extension}`) {
          throw new Error(`Use the .${extension} extension for this export.`);
        }
      }
      temporary = path.join(path.dirname(filePath), `.cs-sim-${randomUUID()}.tmp`);
      await writeFile(temporary, bytes, { flag: 'wx' });
      await rename(temporary, filePath);
      lastSavedPath = filePath;
      if (extension !== 'json' && extension !== 'csv') await writeLookSidecar(filePath, exportFile.sidecar);
      return path.basename(filePath);
    } finally {
      saving = false;
      if (temporary) await rm(temporary, { force: true }).catch(() => {});
    }
  });

  // Rendered videos stream to a temporary file beside the destination and are renamed when complete,
  // so long or high-resolution renders never have to fit in memory.
  const videoStreams = new Map();
  const maxStreamedVideoBytes = 16 * 1024 ** 3;
  ipcMain.handle('video-stream-open', async (event, { name, extension, quick } = {}) => {
    if (!fromStudio(event) || (extension !== 'mp4' && extension !== 'webm') ||
        typeof name !== 'string' || !/^[a-z0-9-]{1,115}$/.test(name)) throw new Error('Save is unavailable.');
    const label = formats.get(extension);
    let filePath;
    if (quick === true) filePath = await quickSavePath(name, extension);
    else {
      const result = await showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
        title: `Save ${label.toLowerCase()}`, defaultPath: `${name}.${extension}`,
        filters: [{ name: label, extensions: [extension] }], properties: ['showOverwriteConfirmation'],
      });
      if (result.canceled) return null;
      filePath = result.filePath;
    }
    if (path.extname(filePath).toLowerCase() !== `.${extension}`) throw new Error(`Use the .${extension} extension for this export.`);
    const temporary = path.join(path.dirname(filePath), `.strafe-render-${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx');
    const token = randomUUID();
    videoStreams.set(token, { handle, temporary, filePath, sender: event.sender.id, size: 0 });
    return { token, filename: path.basename(filePath) };
  });
  const streamFor = (event, token) => {
    const stream = videoStreams.get(token);
    if (!fromStudio(event) || !stream || stream.sender !== event.sender.id) throw new Error('The render file is no longer open.');
    return stream;
  };
  ipcMain.handle('video-stream-write', async (event, token, position, data) => {
    const stream = streamFor(event, token);
    if (!Number.isSafeInteger(position) || position < 0 || !(data instanceof Uint8Array) ||
        position + data.byteLength > maxStreamedVideoBytes) throw new Error('Invalid render data.');
    await stream.handle.write(data, 0, data.byteLength, position);
    stream.size = Math.max(stream.size, position + data.byteLength);
  });
  ipcMain.handle('video-stream-close', async (event, token, commit, sidecar) => {
    const stream = streamFor(event, token);
    videoStreams.delete(token);
    await stream.handle.close();
    if (commit === true && stream.size > 0) {
      await rename(stream.temporary, stream.filePath);
      lastSavedPath = stream.filePath;
      await writeLookSidecar(stream.filePath, sidecar);
      return path.basename(stream.filePath);
    }
    await rm(stream.temporary, { force: true });
    return null;
  });

  // STRAFE_SMOKE=1 renders off screen in a window that can never take focus, for automated checks that
  // must not disturb whoever is using the computer. It never starts the cursor guard.
  // STRAFE_PERF=1 keeps the smoke save folder and input stubs but shows the real window at full frame rate.
  const perf = process.env.STRAFE_PERF === '1';
  const smoke = !app.isPackaged && process.env.STRAFE_SMOKE === '1' && !perf;
  // Benchmark the normal GPU canvas without focusing a window or paying for offscreen frame readback.
  const benchmark = smoke && process.env.STRAFE_BENCHMARK === '1';
  // STRAFE_SMOKE_SIZE=<w>x<h> sizes a smoke window, so benchmarks can run at a player's resolution.
  const smokeSize = smoke && /^(\d{3,4})x(\d{3,4})$/.exec(process.env.STRAFE_SMOKE_SIZE ?? '');
  const window = new BrowserWindow({
    title: `cs-sim ${app.getVersion()}`, width: smokeSize ? Number(smokeSize[1]) : 1440, height: smokeSize ? Number(smokeSize[2]) : 960,
    minWidth: 840, minHeight: 690,
    backgroundColor: '#15171a',
    ...(smoke && { show: false, focusable: false, skipTaskbar: true }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, backgroundThrottling: false,
      ...(smoke && !benchmark && { offscreen: true }) },
  });
  // Smoke windows stay silent too: their previews and music never play through the speakers.
  if (smoke) {
    if (!benchmark) window.webContents.setFrameRate(30);
    window.webContents.setAudioMuted(true);
  }
  let cursorGuard;
  if (process.platform === 'win32' && !smoke) {
    cursorGuard = createCursorGuard(window, app.isPackaged
      ? path.join(process.resourcesPath, 'StrafeCursorGuard.exe')
      : path.join(__dirname, '..', 'build', 'cursor-guard', 'StrafeCursorGuard.exe'));
    ipcMain.on('game-cursor-capture', (event, captured) => {
      if (fromStudio(event) && event.sender === window.webContents) {
        cursorGuard.setActive(captured === true && window.isFocused() && !window.isMinimized());
      }
    });
    window.on('blur', () => cursorGuard.setActive(false));
    window.on('minimize', () => cursorGuard.setActive(false));
    window.webContents.on('render-process-gone', () => cursorGuard.setActive(false));
    window.webContents.on('did-start-loading', () => cursorGuard.setActive(false));
    window.on('close', () => cursorGuard.close());
  }
  window.removeMenu();
  app.on('second-instance', () => {
    if (window.isDestroyed() || smoke) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  let escapePressedAt = -Infinity;
  window.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.code === 'Escape' && !input.isAutoRepeat && !input.isComposing) {
      escapePressedAt = performance.now();
      cursorGuard?.setActive(false);
    }
  });
  ipcMain.handle('resume-from-escape', async event => {
    if (!fromStudio(event) || event.sender !== window.webContents || !window.isFocused() ||
        performance.now() - escapePressedAt > 1000) return false;
    escapePressedAt = -Infinity;
    // Escape is delivered to the page, but Chromium excludes it from pointer-lock activation.
    await event.sender.executeJavaScript("window.dispatchEvent(new Event('studio-resume-from-escape'))", true);
    return true;
  });
  window.on('page-title-updated', event => event.preventDefault());
  window.on('focus', () => {
    if (window.webContents.getURL() === entry) {
      void window.webContents.executeJavaScript("window.dispatchEvent(new Event('studio-window-focused'))", true).catch(() => {});
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.loadURL(entry);
});

app.on('window-all-closed', () => app.quit());
