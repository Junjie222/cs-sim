const { app, BrowserWindow, dialog, nativeImage, net, protocol, session, shell } = require('electron');
const { access, mkdir, open, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  directorCapabilities, directorLaunchEnvironment, flushHashCache, useHashCache, directorSourceSceneManifest, findDirectorExecutable, findDirectorMapDemo, findSourceDirectorExecutable, inspectLocalVrfDemo, isCounterStrikeMap,
  listDirectorCosmetics, listDirectorMaps, listDirectorPlayers, listWeaponAudio,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared, readStagedMapSceneChunk, readWeaponAudioClip,
} = require('./located-pack.cjs');
const { saveDirectorPair, saveDirectorThumbnail, sidecarFor } = require('./director-files.cjs');
const { createCursorGuard } = require('./cursor-guard.cjs');
const { listTakeFiles, validRecentName, writeRecentTake } = require('./recent-takes.cjs');

const origin = 'sandbox://studio';
const entry = `${origin}/index.html`;
const files = new Set(['/index.html', '/src/styles.css', '/build/renderer.js', '/assets/icon.svg']);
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

const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'],
  ['mvmcine', 'Director project copy'],
  ['csv', 'FPS log'],
  ['png', 'PNG image'],
]);
const directorFolder = 'VALORANT Movie Maker';
const localProject = value => typeof value === 'string' && value.length <= 1024 && path.isAbsolute(value) &&
  !value.startsWith('\\\\') && path.extname(value).toLowerCase() === '.mvmcine';

async function readJsonText(filename, maxBytes) {
  const handle = await open(filename, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) throw new Error('Invalid Director file size.');
    const buffer = Buffer.alloc(info.size);
    const { bytesRead } = await handle.read(buffer);
    if (bytesRead !== buffer.length) throw new Error('The Director file changed while reading.');
    return buffer.toString('utf8').replace(/^\uFEFF/, '');
  } finally { await handle.close(); }
}

async function directorProjectChoices() {
  const folder = path.join(app.getPath('documents'), directorFolder, 'Projects');
  const recents = await readJsonText(path.join(path.dirname(app.getPath('appData')), 'Local', directorFolder, 'recent-projects.json'), 1024 ** 2)
    .then(JSON.parse).catch(() => null);
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const filenames = recents?.Format === 'mvm-recent-projects-1' && Array.isArray(recents.Projects)
    ? recents.Projects.slice(0, 12).map(row => row?.Path).filter(localProject) : [];
  filenames.push(...entries.filter(row => row.isFile()).map(row => path.join(folder, row.name)).filter(localProject).slice(0, 36));
  const seen = new Set();
  return filenames.filter(filename => {
    const key = path.normalize(filename).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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

protocol.registerSchemesAsPrivileged([{ scheme: 'sandbox', privileges: { standard: true, secure: true } }]);

async function openInDirector(filePath, take) {
  let mapId;
  try { mapId = take ? JSON.parse(take).mapId : undefined; } catch { mapId = undefined; }
  if (isCounterStrikeMap(mapId)) {
    // Takes open in the Director that registered itself.
    const executable = await findSourceDirectorExecutable(path.join(path.dirname(app.getPath('appData')), 'Local')).catch(() => null);
    if (!executable) return 'Director was not found. Start it once (launch.bat), then try again, or open the saved copy from Director.';
    try {
      const child = spawn(executable, [filePath], { cwd: path.dirname(executable), detached: true, stdio: 'ignore', env: process.env });
      await once(child, 'spawn');
      child.unref();
    } catch {
      return 'Director could not start. Open the saved copy from Director.';
    }
    return;
  }
  const executable = await findDirectorExecutable(app.getPath('documents')).catch(() => null);
  if (!executable) return 'The local Director installation was unavailable. Open the saved copy from Director.';
  try {
    const env = await directorLaunchEnvironment(app.getPath('documents'), mapId, process.env);
    const child = spawn(executable, [filePath], { cwd: path.dirname(executable), detached: true, stdio: 'ignore', env });
    await once(child, 'spawn');
    child.unref();
  } catch {
    return 'Director could not start. Open the saved copy from Director.';
  }
}

const ownsInstance = !app.isPackaged || app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();

app.whenReady().then(() => {
  if (!ownsInstance) return;
  protocol.handle('sandbox', request => {
    const url = new URL(request.url);
    if (url.host !== 'studio' || !files.has(url.pathname)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(path.join(app.getAppPath(), url.pathname.slice(1))).href);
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
  // The window blocks page navigation, so a renderer-requested reload goes through here.
  ipcMain.on('reload-studio', event => { if (fromStudio(event)) event.sender.reload(); });
  ipcMain.handle('save-session-loadouts', (event, sessionLoadouts) => getSettingsStore(event).write({ sessionLoadouts }));
  let recentProjects = [];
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
  ipcMain.handle('director-projects', async event => {
    if (!fromStudio(event)) throw new Error('Director projects are unavailable.');
    const choices = await directorProjectChoices();
    const entries = [];
    for (const basePath of choices) {
      try {
        const text = await readJsonText(basePath, 4 * 1024 ** 2);
        const project = JSON.parse(text);
        if (project?.Format !== 'mvm-cine-project-1' || !/^[a-f0-9]{64}$/.test(project.Demo?.Sha256 ?? '')) continue;
        const name = typeof project.Name === 'string' ? project.Name.slice(0, 128).trim() : '';
        entries.push({ basePath, name: name || path.basename(basePath, path.extname(basePath)) });
      } catch { /* Stale projects are omitted. */ }
    }
    recentProjects = entries;
    return recentProjects.map(({ name }, id) => ({ id, name }));
  });
  ipcMain.handle('read-director-project', async (event, id) => {
    const basePath = Number.isInteger(id) ? recentProjects[id]?.basePath : null;
    if (!fromStudio(event) || !basePath) throw new Error('Choose an available Director project.');
    const text = await readJsonText(basePath, 4 * 1024 ** 2);
    return { basePath, text };
  });
  ipcMain.handle('read-director-pack', async (event, includeHaven, slots) => {
    if (!fromStudio(event) || readingDirectorPack) throw new Error('Prepared Director files are unavailable.');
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
    if (!fromStudio(event)) throw new Error('Prepared Director maps are unavailable.');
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
    if (!fromStudio(event)) throw new Error('Prepared Director maps are unavailable.');
    const armorySlots = slotList(options?.armorySlots);
    const stageScene = options?.streamScene === true ? scene => {
      const token = randomUUID();
      stagedMapScenes.set(event.sender, { token, scene, offset: 0, reading: false, frame: event.senderFrame });
      return token;
    } : undefined;
    return queueMapRead(() => readDirectorMap(app.getPath('documents'), id, {
      armorySlots, lightmap: options?.lightmap !== false, stageScene,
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
  ipcMain.handle('read-director-map-armory', async (event, id, slots) => {
    if (!fromStudio(event) || !slotList(slots)) throw new Error('Prepared Director weapons are unavailable.');
    return queueMapRead(() => readDirectorMapArmory(app.getPath('documents'), id, slots));
  });
  ipcMain.handle('list-director-cosmetics', (event, previousSignature) => {
    if (!fromStudio(event)) throw new Error('Prepared Director cosmetics are unavailable.');
    return listDirectorCosmetics(app.getPath('documents'), previousSignature);
  });
  ipcMain.handle('read-director-cosmetic', async (event, key) => {
    if (!fromStudio(event)) throw new Error('Prepared Director cosmetics are unavailable.');
    return readDirectorCosmetic(app.getPath('documents'), key);
  });
  ipcMain.handle('read-director-agent-hands', async (event, code) => {
    if (!fromStudio(event)) throw new Error('Prepared Director agent hands are unavailable.');
    return readDirectorAgentHands(app.getPath('documents'), code);
  });
  ipcMain.handle('list-director-players', event => {
    if (!fromStudio(event)) throw new Error('Prepared Director player models are unavailable.');
    return listDirectorPlayers(app.getPath('documents'));
  });
  ipcMain.handle('read-director-player-agent', async (event, code) => {
    if (!fromStudio(event)) throw new Error('Prepared Director player model is unavailable.');
    return readDirectorPlayerAgent(app.getPath('documents'), code);
  });
  ipcMain.handle('read-director-player-shared', event => {
    if (!fromStudio(event)) throw new Error('Prepared Director shared player data is unavailable.');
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
  ipcMain.handle('director-status', async event => {
    if (!fromStudio(event)) return { installed: false, projectCount: 0 };
    const [exe, choices] = await Promise.all([
      findDirectorExecutable(app.getPath('documents')).catch(() => null),
      directorProjectChoices().catch(() => []),
    ]);
    return { installed: Boolean(exe), ...await directorCapabilities(exe), projectCount: choices.length };
  });
  ipcMain.handle('director-map-demo', async (event, mapCode) => {
    if (!fromStudio(event)) throw new Error('Director demos are unavailable.');
    return findDirectorMapDemo(app.getPath('documents'), app.getPath('appData'), mapCode);
  });
  ipcMain.handle('has-director-scene', async (event, id, sha256) => {
    if (!fromStudio(event)) throw new Error('Prepared Director maps are unavailable.');
    return Boolean(await directorSourceSceneManifest(app.getPath('documents'), id, sha256));
  });
  ipcMain.handle('director-inspect-vrf', async (event, filePath) => {
    if (!fromStudio(event)) throw new Error('Director demos are unavailable.');
    return inspectLocalVrfDemo(filePath);
  });
  const windowsReserved = new Set([
    'CON', 'PRN', 'AUX', 'NUL',
    'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
    'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
  ]);
  function sanitizeProjectFileStem(raw) {
    const cleaned = String(raw ?? '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.+$/, '')
      .slice(0, 80)
      .trim();
    if (!cleaned || windowsReserved.has(cleaned.split('.')[0].trim().toUpperCase())) return null;
    return cleaned;
  }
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
    const { extension, name, data, basePath, openDirector, createNewProject } = exportFile;
    const label = formats.get(extension);
    const bytes = (extension === 'json' || extension === 'mvmcine' || extension === 'csv') && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm' || extension === 'png') && data instanceof ArrayBuffer ? Buffer.from(data) : null;
    const forDirector = extension === 'mvmcine';
    const isNewDirector = forDirector && createNewProject === true;
    const projectStem = isNewDirector ? sanitizeProjectFileStem(name) : null;
    const validName = isNewDirector ? Boolean(projectStem) : (typeof name === 'string' && /^[a-z0-9-]{1,115}$/.test(name));
    if (!label || !validName || !bytes?.length || bytes.length > 550 * 1024 ** 2) {
      throw new Error('Invalid export data.');
    }
    if (openDirector === true && !forDirector) throw new Error('Only Director projects can be opened in Director.');
    if (openDirector === true && (typeof exportFile.take !== 'string' || !exportFile.take.length ||
        Buffer.byteLength(exportFile.take) > 128 * 1024 ** 2)) throw new Error('The movement take could not be saved for handoff.');
    if (forDirector && !isNewDirector && (typeof basePath !== 'string' || !path.isAbsolute(basePath) || path.extname(basePath).toLowerCase() !== '.mvmcine')) {
      throw new Error('Choose a saved Director project first.');
    }

    saving = true;
    let temporary;
    try {
      let filePath;
      if (isNewDirector) {
        const projectsFolder = path.join(app.getPath('documents'), directorFolder, 'Projects');
        await mkdir(projectsFolder, { recursive: true });
        filePath = path.join(projectsFolder, projectStem + '.mvmcine');
      } else if (extension === 'png' && exportFile.quick === true) {
        filePath = await quickSavePath(name, extension);
      } else {
        const result = forDirector && openDirector === true
          ? { canceled: false, filePath: path.join(path.dirname(basePath), `${name}.${extension}`) }
          : await showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
            title: `Save ${label.toLowerCase()}`,
            defaultPath: forDirector ? path.join(path.dirname(basePath), `${name}.${extension}`) : `${name}.${extension}`,
            filters: [{ name: label, extensions: [extension] }],
            properties: ['showOverwriteConfirmation'],
          });
        if (result.canceled) return null;
        filePath = result.filePath;
        if (path.extname(filePath).toLowerCase() !== `.${extension}`) {
          throw new Error(`Use the .${extension} extension for this export.`);
        }
        if (forDirector && (path.dirname(filePath).toLowerCase() !== path.dirname(basePath).toLowerCase() || filePath.toLowerCase() === basePath.toLowerCase())) {
          throw new Error('Save the copy beside the original project under a new name.');
        }
      }
      if (forDirector && (openDirector === true || isNewDirector)) {
        const project = isNewDirector ? JSON.parse(data) : null;
        const binding = project?.Demo?.SourceTake;
        if (binding) {
          if (typeof exportFile.take !== 'string' || createHash('sha256').update(exportFile.take).digest('hex') !== project.Demo.Sha256)
            throw new Error('The captured take no longer matches the Director project.');
          const manifest = await directorSourceSceneManifest(app.getPath('documents'), binding.MapId, binding.SceneSha256);
          if (manifest) binding.ManifestHint = manifest;
        }
        filePath = await saveDirectorPair(filePath, openDirector === true || binding ? exportFile.take : null, candidate => {
          if (!binding) return bytes;
          project.Demo.PathHint = sidecarFor(candidate);
          const output = Buffer.from(JSON.stringify(project, null, 2));
          if (output.length > 4 * 1024 ** 2) throw new Error('The Director project exceeds 4 MiB. Trim the take and try again.');
          return output;
        }, isNewDirector);
        if (isNewDirector) {
          try {
            await saveDirectorThumbnail(filePath, exportFile.thumbnail, (pixels, size) => nativeImage.createFromBitmap(pixels, size).toPNG());
          } catch (error) { console.warn('Could not write the project thumbnail.', error); }
        }
        return { filename: path.basename(filePath), filePath, launchError: await openInDirector(filePath, exportFile.take) };
      }
      temporary = path.join(path.dirname(filePath), `.cs-sim-${randomUUID()}.tmp`);
      await writeFile(temporary, bytes, { flag: 'wx' });
      await rename(temporary, filePath);
      lastSavedPath = filePath;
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
  ipcMain.handle('video-stream-close', async (event, token, commit) => {
    const stream = streamFor(event, token);
    videoStreams.delete(token);
    await stream.handle.close();
    if (commit === true && stream.size > 0) {
      await rename(stream.temporary, stream.filePath);
      lastSavedPath = stream.filePath;
      return path.basename(stream.filePath);
    }
    await rm(stream.temporary, { force: true });
    return null;
  });

  // STRAFE_SMOKE=1 renders off screen in a window that can never take focus, for automated checks that
  // must not disturb whoever is using the computer. It never starts the cursor guard.
  const smoke = !app.isPackaged && process.env.STRAFE_SMOKE === '1';
  const window = new BrowserWindow({
    title: `cs-sim ${app.getVersion()}`, width: 1440, height: 960, minWidth: 840, minHeight: 690,
    backgroundColor: '#15171a',
    ...(smoke && { show: false, focusable: false, skipTaskbar: true }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
      ...(smoke && { offscreen: true, backgroundThrottling: false }) },
  });
  // Smoke windows stay silent too: their previews and music never play through the speakers.
  if (smoke) {
    window.webContents.setFrameRate(30);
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
