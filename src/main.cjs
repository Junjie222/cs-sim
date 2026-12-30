const { app, BrowserWindow, clipboard, dialog, nativeImage, net, Notification, powerSaveBlocker, protocol, session, shell } = require('electron');
// Ask Windows to render the game with the discrete GPU instead of the iGPU on hybrid laptops/desktops.
app.commandLine.appendSwitch('force_high_performance_gpu');
// Unlock the compositor's refresh-rate cap; the in-app FPS overlay should show the real frame rate rather than the
// monitor's 60/75 Hz refresh. Tearing is possible on displays without adaptive sync.
app.commandLine.appendSwitch('disable-gpu-vsync');
// STRAFE_FRAME_LIMITER=1 keeps Chromium's frame limiter, so frames start on the display's refresh (presents still
// skip the vblank wait): a check of whether the uncapped loop is behind late aim, beside the in-app FPS limit.
if (process.env.STRAFE_FRAME_LIMITER !== '1') app.commandLine.appendSwitch('disable-frame-rate-limit');
const { access, appendFile, constants: fsConstants, copyFile, mkdir, open, readdir, readFile, rename, rm, rmdir, stat, writeFile } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  fileStillMatches, flushHashCache, locateDirectorMapArmory, useHashCache,
  listDirectorCosmetics, listDirectorMaps, listOtherMaps, listDirectorPlayers, listWeaponAudio,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorMapModels, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared, readWeaponAudioClip,
} = require('./located-pack.cjs');
const { createCursorGuard } = require('./cursor-guard.cjs');
const { listTakeFiles, validRecentName, writeRecentTake } = require('./recent-takes.cjs');
const { createTakeDetails, launchTake, validTakeName } = require('./take-files.cjs');
const { readPicture, removePicture, savePicture } = require('./take-pictures.cjs');
const { folderForVideo, outputFolder, registerExportFiles } = require('./export-files.cjs');
const { validExportName } = require('./export-name.cjs');
const { registerFfmpegExport } = require('./ffmpeg-export.cjs');
const { registerRenderStatus } = require('./render-status.cjs');
const { registerSetup } = require('./setup-ipc.cjs');
const { NAME, gameFilesFolder, libraryFolder, profileFolder, takesFolder } = require('./app-folders.cjs');

const origin = 'sandbox://studio';
const entry = `${origin}/index.html`;
const files = new Set(['/index.html', '/src/styles.css', '/build/renderer.js', '/assets/icon.svg']);
// The stock weapon sheets are served by name (legacy-pov-maps.json); their folder is not an open route.
const legacySheetFolder = '/assets/legacy-pov/';
for (const file of Object.values(require('./legacy-pov-maps.json')).flat().flatMap(Object.values)) files.add(legacySheetFolder + file);
// The player's own game files (gameFilesFolder) live under their own folders rather than an arbitrary file route. asset-folders.json
// is the one list of them: this route, the Tauri build (assets.rs) and tests/packaged-assets.test.mjs share it.
const assetFolders = require('./asset-folders.json').map(({ folder }) => `/${folder}/`).filter(folder => folder !== legacySheetFolder);
const isGameFile = pathname => assetFolders.some(folder => pathname.startsWith(folder)) || pathname.startsWith(legacySheetFolder);
// Resolve a sandbox:// URL to a file inside `appPath`, or null when the route is not allowlisted.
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
// Game files come from the player's library; a checkout may still hold some of its own.
async function servedFile(appPath, gameFiles, rawUrl) {
  const file = resolveSandboxAsset(appPath, rawUrl);
  if (!file || !isGameFile(new URL(rawUrl).pathname)) return file;
  const own = resolveSandboxAsset(gameFiles, rawUrl);
  return await access(own).then(() => true, () => false) ? own : file;
}
const smokeSaveFolder = () => !app.isPackaged && process.env.STRAFE_SMOKE === '1' && process.env.STRAFE_SMOKE_SAVE_DIR;
// Automated smoke runs save into a folder instead of opening a dialog on the user's screen.
async function showSaveDialog(window, options) {
  const folder = smokeSaveFolder();
  if (folder) { const { name, ext } = path.parse(options.defaultPath); return { canceled: false, filePath: await freePath(folder, name, ext.slice(1)) }; }
  return dialog.showSaveDialog(window, options);
}

// Renders and frames saved without asking go to the output folder (export-files.cjs: a folder in Videos until another is
// chosen, the smoke folder in automated checks), never replacing an earlier file.
async function quickSavePath(name, extension) {
  const folder = await outputFolder(app);
  await mkdir(folder, { recursive: true });
  return freePath(folder, name, extension);
}
// The name, with a number when the folder already has a file of that name.
async function freePath(folder, name, extension) {
  for (let copy = 1; copy < 1000; copy++) {
    const candidate = path.join(folder, `${name}${copy > 1 ? ` (${copy})` : ''}.${extension}`);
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
// locate-director-map-armory or read-director-map, and is served only while the file on disk is still the one that was
// checked.
// The armory's files share the last 256 tokens. read-director-map's large layers get a set per map read instead (see
// mapLoadFiles), so the armory can never push a loading map's files out before the page has fetched them.
const packFiles = new Map();
// The newest map read's token set first, then the one before it, kept for fetches still in flight.
const mapLoadFiles = [];
function registerPackFile(record, files = packFiles) {
  const token = randomUUID();
  files.set(token, record);
  if (files === packFiles && packFiles.size > 256) packFiles.delete(packFiles.keys().next().value);
  return `sandbox://studio/pack/${token}`;
}
function packFileFor(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  const match = url.host === 'studio' && /^\/pack\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (!match) return null;
  return packFiles.get(match[1]) ?? mapLoadFiles.find(files => files.has(match[1]))?.get(match[1]) ?? null;
}
const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'],
  ['csv', 'FPS log'], ['py', 'Blender script'], ['jsx', 'After Effects script'],
  ['png', 'PNG image'],
]);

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

// What the take menu knows of each take file, and a small picture of each (take-files.cjs, take-pictures.cjs).
let takeFacts;
const takeDetails = () => takeFacts ??= createTakeDetails(path.join(app.getPath('userData'), 'take-details.json'));
const takePictureFolder = () => path.join(app.getPath('userData'), 'Take pictures');
let takePictureWrites = Promise.resolve();

// Saved takes live here; Load take and Save take open their dialogs in it, so saves show up in the take library.
// Automated smoke runs list, rename and delete only what they saved themselves.
const takeFolder = () => smokeSaveFolder() || takesFolder(app.getPath('documents'), existsSync);

// Crashes of the page or the GPU process go to crash.log in the app's data folder, one line each, so a lost frame or a
// blank window can be traced afterwards. Kept to the last few hundred kB.
const crashLogFile = () => path.join(app.getPath('userData'), 'crash.log');
function logCrash(kind, details) {
  const line = `${new Date().toISOString()} ${kind} ${JSON.stringify(details)}\n`;
  console.error(line.trimEnd());
  void appendFile(crashLogFile(), line).catch(() => {});
}
async function trimCrashLog() {
  const info = await stat(crashLogFile()).catch(() => null);
  if (info && info.size > 512 * 1024) {
    const text = await readFile(crashLogFile(), 'utf8');
    await writeFile(crashLogFile(), text.slice(-256 * 1024).replace(/^[^\n]*\n/, ''));
  }
}

// Removes a leftover temporary file unless something wrote it in the last two minutes (another copy of the app
// started from source may still be using it).
async function removeStale(file) {
  const info = await stat(file).catch(() => null);
  if (info?.isFile() && Date.now() - info.mtimeMs > 120_000) await rm(file, { force: true }).catch(() => {});
}
// Render temporaries (`.strafe-render-<id>.tmp`, beside wherever a render goes) are listed here while they are open,
// so one left by a crash or a closed window mid-render is removed at the next start instead of staying for good.
const openRenderFile = () => path.join(app.getPath('userData'), 'open-renders.json');
// Returns the listed temporaries it left in place, which stay listed so a later start checks them again.
async function removeOrphanRenders() {
  let listed = [];
  try { listed = JSON.parse(await readFile(openRenderFile(), 'utf8')); } catch { return []; }
  const temporaries = Array.isArray(listed) ? listed.filter(file => typeof file === 'string' &&
    path.isAbsolute(file) && /^\.strafe-render-[0-9a-f-]{36}\.tmp$/.test(path.basename(file))) : [];
  // A packaged app holds the single-instance lock, so every render listed from an earlier run is over, however recent.
  if (app.isPackaged) {
    await Promise.all(temporaries.map(file => rm(file, { force: true }).catch(() => {})));
    return [];
  }
  // Copies started from source share this folder and can run side by side; a render still open in one of them keeps
  // writing its file, so only one untouched for two minutes is removed.
  await Promise.all(temporaries.map(removeStale));
  const left = await Promise.all(temporaries.map(file => stat(file).then(() => file, () => null)));
  return left.filter(Boolean);
}
// Recent takes are written through `<name>.take.json.<id>.tmp`; one an exit cut short is removed at the next start.
async function removeOrphanTakeWrites() {
  const folder = recentTakeFolder();
  const names = await readdir(folder).catch(() => []);
  await Promise.all(names.filter(name => /\.take\.json\.[0-9a-f-]{36}\.tmp$/i.test(name))
    .map(name => removeStale(path.join(folder, name))));
}

const allTakeFiles = async () => [...await listTakeFiles(takeFolder(), { anyJson: true }),
  ...(await listTakeFiles(recentTakeFolder())).map(file => ({ ...file, recent: true }))];
// Another .json in the take folder is nobody's take.
const isTakeFile = async file => !file.plain || (await takeDetails().of(file)).valid;

// Pictures go with the last take that has them: a saved copy keeps the picture of its recording.
async function dropLonePictures(keys) {
  const used = new Set();
  for (const file of await allTakeFiles()) used.add(file.recent ? file.name : (await takeDetails().of(file)).key);
  await Promise.all(keys.filter(key => validRecentName(key) && !used.has(key)).map(key => removePicture(takePictureFolder(), key)));
}

async function takeLibraryChoices() {
  const files = await allTakeFiles();
  const takes = await Promise.all(files.map(isTakeFile));
  return files.filter((_, index) => takes[index]).sort((a, b) => b.modified - a.modified).slice(0, 48);
}

// supportFetchAPI lets the renderer use fetch() for packaged JSON (finish manifests, catalogs);
// XHR and <img> already work with the standard/secure privileges alone.
protocol.registerSchemesAsPrivileged([{ scheme: 'sandbox', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Settings, takes and the page's own storage: the profile that is already there, whatever it was called. Everything below uses it, the
// lock included. --user-data-dir (automated checks) wins.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', profileFolder(app.getPath('appData'), existsSync));

// Automated checks can start with an empty library of their own: CSSIM_DOCUMENTS stands in for the Documents folder.
if (!app.isPackaged && process.env.STRAFE_SMOKE === '1' && process.env.CSSIM_DOCUMENTS) app.setPath('documents', path.resolve(process.env.CSSIM_DOCUMENTS));

const ownsInstance = !app.isPackaged || app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();

app.whenReady().then(() => {
  if (!ownsInstance) return;
  const gameFiles = gameFilesFolder(app.getPath('documents'));
  protocol.handle('sandbox', async request => {
    const packFile = packFileFor(request.url);
    if (packFile) {
      if (!await fileStillMatches(packFile)) return new Response(null, { status: 409 });
      return net.fetch(pathToFileURL(packFile.filename).href).catch(() => new Response(null, { status: 404 }));
    }
    const file = await servedFile(app.getAppPath(), await gameFiles, request.url);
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
    const job = recentTakeWrites.then(() => writeRecentTake(recentTakeFolder(), name, text, undefined, keys => { void dropLonePictures(keys).catch(() => {}); })).then(() => true);
    recentTakeWrites = job.catch(() => {});
    return job;
  });
  ipcMain.handle('take-picture-save', (event, name, bytes, replace) => {
    if (!fromStudio(event) || !validRecentName(name) || !(bytes instanceof Uint8Array)) throw new Error('Take pictures are unavailable.');
    const job = takePictureWrites.then(() => savePicture(takePictureFolder(), name, bytes, { replace: replace === true }));
    takePictureWrites = job.catch(() => {});
    return job;
  });
  // Started with a take to go on with; asked once, so a reloaded page does not open it again.
  let startTake = launchTake(process.argv);
  ipcMain.handle('launch-take', async event => {
    if (!fromStudio(event) || !startTake) return null;
    const { file, seconds, camera } = startTake;
    startTake = null;
    return { text: await readJsonText(path.resolve(file), 128 * 1024 ** 2), seconds, camera };
  });
  ipcMain.handle('open-take', async event => {
    if (!fromStudio(event)) throw new Error('The take library is unavailable.');
    const folder = takeFolder();
    await mkdir(folder, { recursive: true });
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Load take', defaultPath: folder, properties: ['openFile'],
      filters: [{ name: 'Movement replay', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    return { name: path.basename(file), text: await readJsonText(file, 128 * 1024 ** 2) };
  });
  ipcMain.handle('read-take', async (event, id) => {
    const entry = Number.isInteger(id) ? takeLibrary[id] : null;
    if (!fromStudio(event) || !entry) throw new Error('Choose an available take.');
    return { name: entry.name, text: await readJsonText(entry.path, 128 * 1024 ** 2) };
  });
  // The take manager: every take in the take folder and every recent take, with its map and length. The page only
  // ever sees one-use ids for the files, never their paths.
  // A list asked for while another is still being read must not end the ids of that one: the last few lists all count.
  let managedTakes = [];
  const managed = (event, id) => {
    const entry = fromStudio(event) && typeof id === 'string' ? managedTakes.find(list => list.has(id))?.get(id) : null;
    if (!entry) throw new Error('That take is no longer there. Refresh the list.');
    return entry;
  };
  // `quick` answers at once with what is known already: the rest are `pending` and asked for one by one.
  ipcMain.handle('take-manager-list', async (event, quick) => {
    if (!fromStudio(event)) throw new Error('The take manager is unavailable.');
    await takeDetails().load();
    const listed = [];
    for (const file of await allTakeFiles()) {
      const details = takeDetails().peek(file) ?? (quick === true ? { pending: true } : await takeDetails().of(file));
      if (file.plain && !details.pending && !details.valid) continue;
      listed.push([randomUUID(), file, details]);
    }
    managedTakes = [new Map(listed.map(([id, file]) => [id, file])), ...managedTakes].slice(0, 6);
    return { folder: takeFolder(), rows: listed.map(([id, file, details]) =>
      ({ id, name: file.name, size: file.size, modified: file.modified, recent: file.recent === true, ...(file.plain && { plain: true }), ...details })) };
  });
  ipcMain.handle('take-manager-details', (event, id) => takeDetails().of(managed(event, id)));
  ipcMain.handle('take-manager-picture', async (event, id) => {
    const entry = managed(event, id);
    const key = entry.recent ? entry.name : (await takeDetails().of(entry)).key;
    return validRecentName(key) ? readPicture(takePictureFolder(), key) : null;
  });
  ipcMain.handle('take-manager-read', async (event, id) => {
    const entry = managed(event, id);
    return { name: entry.name, text: await readJsonText(entry.path, 128 * 1024 ** 2) };
  });
  ipcMain.handle('take-manager-rename', async (event, id, name) => {
    const entry = managed(event, id);
    if (entry.recent) throw new Error('Keep this recent take first, then rename it.');
    if (!validTakeName(name)) throw new Error('Use a name without \\ / : * ? " < > | and not ending in a dot or space.');
    const target = path.join(path.dirname(entry.path), `${name.trim()}${entry.plain ? '' : '.take'}.json`);
    if (target === entry.path) return true;
    // A case-only rename is the same file on Windows; any other existing take keeps its name.
    if (target.toLowerCase() !== entry.path.toLowerCase() && await access(target).then(() => true, () => false)) {
      throw new Error(`A take named "${name.trim()}" already exists.`);
    }
    await rename(entry.path, target);
    return true;
  });
  ipcMain.handle('take-manager-keep', async (event, id, name) => {
    const entry = managed(event, id);
    if (!validTakeName(name)) throw new Error('Use a name without \\ / : * ? " < > | and not ending in a dot or space.');
    await mkdir(takeFolder(), { recursive: true });
    const target = path.join(takeFolder(), `${name.trim()}.take.json`);
    try { await copyFile(entry.path, target, fsConstants.COPYFILE_EXCL); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error(`A take named "${name.trim()}" already exists.`);
      throw error;
    }
    return true;
  });
  // Deleting moves the take to the Recycle Bin, so a wrong click can be undone there.
  ipcMain.handle('take-manager-delete', async (event, id) => {
    const entry = managed(event, id);
    const key = entry.recent ? entry.name : takeDetails().peek(entry)?.key;
    await shell.trashItem(entry.path);
    for (const list of managedTakes) list.delete(id);
    if (key) void dropLonePictures([key]).catch(() => {});
    return true;
  });
  ipcMain.handle('take-manager-reveal', (event, id) => {
    shell.showItemInFolder(managed(event, id).path);
    return true;
  });
  ipcMain.handle('take-manager-folder', async event => {
    if (!fromStudio(event)) throw new Error('The take manager is unavailable.');
    await mkdir(takeFolder(), { recursive: true });
    const failure = await shell.openPath(takeFolder());
    if (failure) throw new Error(failure);
    return true;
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
  ipcMain.handle('list-other-maps', event => {
    if (!fromStudio(event)) throw new Error('Prepared maps are unavailable.');
    return listOtherMaps(app.getPath('documents'));
  });
  // Where map packs are installed, for the lobby's "not installed" message. Automated checks never open Explorer.
  ipcMain.handle('open-maps-folder', async event => {
    if (!fromStudio(event)) throw new Error('Prepared maps are unavailable.');
    const folder = path.join(await libraryFolder(app.getPath('documents')), 'maps');
    await mkdir(folder, { recursive: true });
    if (!app.isPackaged && process.env.STRAFE_SMOKE === '1') return folder;
    const failure = await shell.openPath(folder);
    if (failure) throw new Error(failure);
    return folder;
  });
  let awake = null;
  const setup = registerSetup({ app, ipcMain, dialog, shell, fromStudio, windowOf: event => BrowserWindow.fromWebContents(event.sender),
    scripts: app.isPackaged ? path.join(process.resourcesPath, 'tools') : path.join(__dirname, '..', 'tools'),
    quiet: !app.isPackaged && process.env.STRAFE_SMOKE === '1',
    // Automated checks can stand in for the finder and the job, so the panel is seen in every state without making a map.
    ...(!app.isPackaged && process.env.STRAFE_SMOKE === '1' && process.env.CSSIM_SETUP_PARTS && { load: () => require(path.resolve(process.env.CSSIM_SETUP_PARTS)) }),
    // Making maps takes a while without a key being pressed: the computer stays awake for it, the screen may still go dark.
    keepAwake(on) {
      if (on === (awake !== null)) return;
      if (on) awake = powerSaveBlocker.start('prevent-app-suspension');
      else { powerSaveBlocker.stop(awake); awake = null; }
    } });
  useHashCache(path.join(app.getPath('userData'), 'pack-hashes.json'));
  void trimCrashLog().catch(() => {});
  void removeOrphanTakeWrites();
  // The GPU process restarting (a driver reset, often with another game on the GPU) is logged; Chromium restarts it.
  app.on('child-process-gone', (_event, details) => logCrash('child-process-gone', details));
  const updates = require('./app-updates.cjs').registerUpdates({ app, ipcMain, fromStudio, setup });
  // The editor saves its take as the window closes, the pack hash cache may still hold its last second of new hashes, and
  // maps may still be in the making; give the writes and the stop up to 3 s before exiting.
  let recentTakesSettled = false;
  app.on('will-quit', event => {
    if (recentTakesSettled) return;
    recentTakesSettled = true;
    event.preventDefault();
    void Promise.race([Promise.all([recentTakeWrites, flushHashCache(), updates.stop(), setup.stop().catch(() => {})]), new Promise(resolve => setTimeout(resolve, 3000))])
      .finally(() => app.quit());
  });
  const slotList = slots => Array.isArray(slots) && slots.length <= 64 && slots.every(Number.isInteger) ? slots : null;
  // Agents, hands and glove layers by name; the page asks only for those it does not hold yet.
  const modelList = names => Array.isArray(names) && names.length <= 16 && names.every(name => typeof name === 'string') ? names : null;
  ipcMain.handle('read-director-map', async (event, id, options) => {
    if (!fromStudio(event)) throw new Error('Prepared maps are unavailable.');
    const armorySlots = slotList(options?.armorySlots);
    return queueMapRead(() => {
      // locateLarge: the scene and layers of 1 MiB or more come back as pack URLs the page fetches, not as bytes in
      // this reply.
      const files = options?.locateLarge === true ? new Map() : null;
      if (files) {
        mapLoadFiles.unshift(files);
        mapLoadFiles.length = Math.min(mapLoadFiles.length, 2);
      }
      return readDirectorMap(app.getPath('documents'), id, {
        armorySlots, lightmap: options?.lightmap === 'atlas' ? 'atlas' : options?.lightmap !== false,
        armoryAudio: options?.armoryAudio !== false,
        teamModels: modelList(options?.teamModels) ?? options?.teamModels !== false,
        worldDetail: [512, 1024, 2048].includes(options?.worldDetail) ? options.worldDetail : 0,
        locateFile: files ? record => registerPackFile(record, files) : undefined,
      });
    });
  });
  ipcMain.handle('locate-director-map-armory', async (event, id, slots) => {
    if (!fromStudio(event) || !slotList(slots)) throw new Error('Prepared weapons are unavailable.');
    const records = await locateDirectorMapArmory(app.getPath('documents'), id, slots);
    return records.map(({ filename, info, ...record }) => ({ ...record, size: Number(info.size), url: registerPackFile({ filename, info }) }));
  });
  ipcMain.handle('read-director-map-models', async (event, id, names) => {
    if (!fromStudio(event) || !modelList(names)) throw new Error('Prepared models are unavailable.');
    return readDirectorMapModels(app.getPath('documents'), id, names, { locateFile: record => registerPackFile(record) });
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
  const exportFiles = registerExportFiles({ app, ipcMain, dialog, clipboard, nativeImage, fromStudio,
    windowOf: event => BrowserWindow.fromWebContents(event.sender), saved: file => { lastSavedPath = file; } });
  registerRenderStatus({ ipcMain, shell, Notification, fromStudio, windowOf: event => BrowserWindow.fromWebContents(event.sender), lastSaved: () => lastSavedPath,
    quiet: !app.isPackaged && process.env.STRAFE_SMOKE === '1' });
  ipcMain.handle('save-export', async (event, exportFile) => {
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== entry || saving) {
      throw new Error('Save is unavailable.');
    }
    const { extension, name, data } = exportFile;
    const label = exportFile.kind === 'camera' ? 'Camera motion' : extension === 'json' && exportFile.kind === 'look' ? 'Look preset' : formats.get(extension);
    const textFile = ['json', 'csv', 'py', 'jsx'].includes(extension);
    const bytes = textFile && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm' || extension === 'png') && data instanceof ArrayBuffer ? Buffer.from(data) : null;
    const validName = validExportName(name);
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
        const take = extension === 'json' && !['look', 'camera'].includes(exportFile.kind);
        if (take) await mkdir(takeFolder(), { recursive: true });
        const result = await showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
          title: `Save ${label.toLowerCase()}`,
          defaultPath: take ? await freePath(takeFolder(), name, extension) : `${name}.${extension}`,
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
      if (!textFile) await writeLookSidecar(filePath, exportFile.sidecar);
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
  const orphanRendersRemoved = removeOrphanRenders();
  let renderListWrites = Promise.resolve();
  const ffmpegFiles = new Set();
  function listOpenRenders() {
    const open = [...[...videoStreams.values()].map(stream => stream.temporary), ...ffmpegFiles];
    renderListWrites = renderListWrites.then(() => orphanRendersRemoved)
      .then(left => [...left, ...open])
      .then(temporaries => temporaries.length ? writeFile(openRenderFile(), JSON.stringify(temporaries)) : rm(openRenderFile(), { force: true }))
      .catch(() => {});
  }
  async function dropStream({ temporary, folder }) {
    await rm(temporary, { force: true });
    if (folder) await rmdir(folder).catch(() => {});
  }
  // A page that reloads or crashes mid-render never closes its stream: close it here and drop the half-written file.
  function abandonRenders(senderId) {
    exportFiles.abandon(senderId);
    ffmpegExport.abandon(senderId);
    let abandoned = false;
    for (const [token, stream] of videoStreams) {
      if (stream.sender !== senderId) continue;
      videoStreams.delete(token);
      abandoned = true;
      void stream.handle.close().catch(() => {}).then(() => dropStream(stream)).catch(() => {});
    }
    if (abandoned) listOpenRenders();
  }
  // `beside` names a layer (depth, matte, plate) of the video that was just saved: it goes next to it as <video>-<layer>. `folder` in the
  // answer was made for this video alone, and goes again (while empty) when nothing is saved.
  async function renderDestination(event, { name, extension, label, quick, beside, takeKey }) {
    if (!validExportName(name)) throw new Error('Save is unavailable.');
    let filePath, made;
    if (beside !== undefined) {
      if (typeof beside !== 'string' || !/^[a-z]{3,12}$/.test(beside) || path.extname(lastSavedPath ?? '').toLowerCase() !== `.${extension}`) throw new Error('Save is unavailable.');
      const base = lastSavedPath.slice(0, -extension.length - 1);
      for (let copy = 1; !filePath && copy < 1000; copy++) {
        const candidate = `${base}-${beside}${copy > 1 ? `-${copy}` : ''}.${extension}`;
        try { await access(candidate); } catch { filePath = candidate; }
      }
      if (!filePath) throw new Error('Too many saved files share this name.');
    } else if (quick === true) {
      made = await folderForVideo(app, await outputFolder(app), name, extension, takeKey);
      filePath = made?.filePath ?? await quickSavePath(name, extension);
    } else {
      const result = await showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
        title: `Save ${label.toLowerCase()}`, defaultPath: path.join(await outputFolder(app), `${name}.${extension}`),
        filters: [{ name: label, extensions: [extension] }], properties: ['showOverwriteConfirmation'],
      });
      if (result.canceled) return null;
      filePath = result.filePath;
    }
    if (path.extname(filePath).toLowerCase() !== `.${extension}`) throw new Error(`Use the .${extension} extension for this export.`);
    if (beside === undefined && quick !== true) {
      made = await folderForVideo(app, path.dirname(filePath), path.basename(filePath, path.extname(filePath)), extension, takeKey);
      filePath = made?.filePath ?? filePath;
    }
    return { filePath, folder: made?.folder, layer: beside !== undefined };
  }
  const ffmpegExport = registerFfmpegExport({ app, ipcMain, dialog, fromStudio, destination: renderDestination, sidecar: writeLookSidecar,
    windowOf: event => BrowserWindow.fromWebContents(event.sender), saved: file => { lastSavedPath = file; },
    tools: async () => path.join(await libraryFolder(app.getPath('documents')), 'setup', 'tools'),
    opened(file, on) { ffmpegFiles[on ? 'add' : 'delete'](file); listOpenRenders(); } });
  ipcMain.handle('video-stream-open', async (event, { name, extension, quick, beside, takeKey } = {}) => {
    if (!fromStudio(event) || (extension !== 'mp4' && extension !== 'webm')) throw new Error('Save is unavailable.');
    const goal = await renderDestination(event, { name, extension, label: formats.get(extension), quick, beside, takeKey });
    if (!goal) return null;
    const { filePath, layer, folder } = goal;
    const temporary = path.join(path.dirname(filePath), `.strafe-render-${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx');
    const token = randomUUID();
    videoStreams.set(token, { handle, temporary, filePath, folder, sender: event.sender.id, size: 0, layer });
    listOpenRenders();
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
  // Clean playback fills the screen. Only the window the user is in goes full screen, never an automated check's.
  ipcMain.handle('window-fullscreen', (event, on) => {
    const target = fromStudio(event) ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!target || (on === true && (!target.isFocused() || (process.env.STRAFE_SMOKE === '1' && !app.isPackaged)))) return false;
    target.setFullScreen(on === true);
    return true;
  });
  ipcMain.handle('video-stream-close', async (event, token, commit, sidecar) => {
    const stream = streamFor(event, token);
    videoStreams.delete(token);
    listOpenRenders();
    await stream.handle.close();
    if (commit === true && stream.size > 0) {
      await rename(stream.temporary, stream.filePath);
      if (!stream.layer) lastSavedPath = stream.filePath;
      await writeLookSidecar(stream.filePath, sidecar);
      return path.basename(stream.filePath);
    }
    await dropStream(stream);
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
    title: `${NAME} ${app.getVersion()}`, width: smokeSize ? Number(smokeSize[1]) : 1440, height: smokeSize ? Number(smokeSize[2]) : 960,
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
  // A crashed page reloads instead of leaving a blank window (an edited take is already under Recent takes), at most
  // twice a minute so a page that crashes as it starts cannot loop. Automated checks only log it.
  const pageId = window.webContents.id;
  let crashReloads = [];
  window.webContents.on('render-process-gone', (_event, details) => {
    logCrash('render-process-gone', details);
    abandonRenders(pageId);
    if (!window.isDestroyed()) window.setProgressBar(-1);
    if (smoke || details.reason === 'clean-exit' || window.isDestroyed()) return;
    const now = Date.now();
    crashReloads = crashReloads.filter(at => now - at < 60_000);
    if (crashReloads.length >= 2) return;
    crashReloads.push(now);
    window.webContents.reload();
  });
  window.webContents.on('did-start-loading', () => { abandonRenders(pageId); window.setProgressBar(-1); });
  window.on('unresponsive', () => logCrash('unresponsive', { url: window.webContents.getURL() }));
  window.on('responsive', () => logCrash('responsive', {}));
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
