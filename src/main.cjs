const { app, BrowserWindow, dialog, net, protocol, session } = require('electron');
const { access, copyFile, mkdir, open, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { COPYFILE_EXCL } = require('node:fs').constants;
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  directorHasActorPov, findDirectorExecutable, findDirectorMapDemo, inspectLocalVrfDemo,
  listDirectorCosmetics, listDirectorMaps, listDirectorPlayers,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared,
} = require('./located-pack.cjs');

const origin = 'sandbox://studio';
const entry = `${origin}/index.html`;
const files = new Set(['/index.html', '/src/styles.css', '/build/renderer.js', '/assets/icon.svg']);
const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'],
  ['mvmcine', 'Director project copy'],
  ['csv', 'FPS log'],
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

protocol.registerSchemesAsPrivileged([{ scheme: 'sandbox', privileges: { standard: true, secure: true } }]);

async function openInDirector(filePath) {
  const executable = await findDirectorExecutable(app.getPath('documents')).catch(() => null);
  if (!executable) return 'The local Director installation was unavailable. Open the saved copy from Director.';
  try {
    const child = spawn(executable, [filePath], { cwd: path.dirname(executable), detached: true, stdio: 'ignore' });
    await once(child, 'spawn');
    child.unref();
  } catch {
    return 'Director could not start. Open the saved copy from Director.';
  }
}

app.whenReady().then(() => {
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
  const fromStudio = event => event.senderFrame === event.sender.mainFrame && event.senderFrame?.url === entry;
  let recentProjects = [];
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
  ipcMain.handle('read-director-pack', async event => {
    if (!fromStudio(event) || readingDirectorPack) throw new Error('Prepared Director files are unavailable.');
    readingDirectorPack = true;
    try { return await readDirectorPack(app.getPath('documents')); }
    finally { readingDirectorPack = false; }
  });
  ipcMain.handle('list-director-maps', event => {
    if (!fromStudio(event)) throw new Error('Prepared Director maps are unavailable.');
    return listDirectorMaps(app.getPath('documents'));
  });
  ipcMain.handle('read-director-map', async (event, id) => {
    if (!fromStudio(event) || readingDirectorPack) throw new Error('Prepared Director maps are unavailable.');
    readingDirectorPack = true;
    try { return await readDirectorMap(app.getPath('documents'), id); }
    finally { readingDirectorPack = false; }
  });
  ipcMain.handle('list-director-cosmetics', event => {
    if (!fromStudio(event)) throw new Error('Prepared Director cosmetics are unavailable.');
    return listDirectorCosmetics(app.getPath('documents'));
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
  ipcMain.handle('director-status', async event => {
    if (!fromStudio(event)) return { installed: false, projectCount: 0 };
    const [exe, choices] = await Promise.all([
      findDirectorExecutable(app.getPath('documents')).catch(() => null),
      directorProjectChoices().catch(() => []),
    ]);
    return { installed: Boolean(exe), actorPov: await directorHasActorPov(exe), projectCount: choices.length };
  });
  ipcMain.handle('director-map-demo', async (event, mapCode) => {
    if (!fromStudio(event)) throw new Error('Director demos are unavailable.');
    return findDirectorMapDemo(app.getPath('documents'), app.getPath('appData'), mapCode);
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
  async function uniqueProjectPath(folder, stem) {
    for (let i = 1; i < 1000; i += 1) {
      const candidateName = i === 1 ? stem : `${stem} ${i}`;
      const candidatePath = path.join(folder, `${candidateName}.mvmcine`);
      const takePath = path.join(folder, `${candidateName}.take.json`);
      const occupied = await Promise.all([candidatePath, takePath].map(async file => {
        try { await access(file); return true; }
        catch (error) { if (error.code === 'ENOENT') return false; throw error; }
      }));
      if (!occupied.some(Boolean)) return candidatePath;
    }
    return path.join(folder, `${stem} ${randomUUID().slice(0, 6)}.mvmcine`);
  }
  let saving = false;
  ipcMain.handle('save-export', async (event, exportFile) => {
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== entry || saving) {
      throw new Error('Save is unavailable.');
    }
    const { extension, name, data, basePath, openDirector, createNewProject } = exportFile;
    const label = formats.get(extension);
    const bytes = (extension === 'json' || extension === 'mvmcine' || extension === 'csv') && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm') && data instanceof ArrayBuffer ? Buffer.from(data) : null;
    const forDirector = extension === 'mvmcine';
    const isNewDirector = forDirector && createNewProject === true;
    const projectStem = isNewDirector ? sanitizeProjectFileStem(name) : null;
    const validName = isNewDirector ? Boolean(projectStem) : (typeof name === 'string' && /^[a-z0-9-]{1,115}$/.test(name));
    if (!label || !validName || !bytes?.length || bytes.length > 550 * 1024 ** 2) {
      throw new Error('Invalid export data.');
    }
    if (openDirector === true && !forDirector) throw new Error('Only Director projects can be opened in Director.');
    if (openDirector === true && (typeof exportFile.take !== 'string' || !exportFile.take.length ||
        Buffer.byteLength(exportFile.take) > 32 * 1024 ** 2)) throw new Error('The movement take could not be saved for handoff.');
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
        filePath = await uniqueProjectPath(projectsFolder, projectStem);
      } else {
        const result = forDirector && openDirector === true
          ? { canceled: false, filePath: path.join(path.dirname(basePath), `${name}.${extension}`) }
          : await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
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
      temporary = path.join(path.dirname(filePath), `.cs-sim-${randomUUID()}.tmp`);
      await writeFile(temporary, bytes, { flag: 'wx' });
      if (forDirector && (openDirector === true || isNewDirector)) await copyFile(temporary, filePath, COPYFILE_EXCL);
      else await rename(temporary, filePath);
      const filename = path.basename(filePath);
      if (forDirector && (openDirector === true || isNewDirector)) {
        if (openDirector === true) {
          const takePath = filePath.slice(0, -path.extname(filePath).length) + '.take.json';
          try {
            await writeFile(temporary, exportFile.take);
            await copyFile(temporary, takePath, COPYFILE_EXCL);
          } catch {
            return { filename, filePath, launchError: 'The take could not be saved beside the project. Source is still open.' };
          }
        }
        return { filename, filePath, launchError: await openInDirector(filePath) };
      }
      return filename;
    } finally {
      saving = false;
      if (temporary) await rm(temporary, { force: true }).catch(() => {});
    }
  });

  const window = new BrowserWindow({
    title: 'cs-sim', width: 1440, height: 960, minWidth: 840, minHeight: 690,
    backgroundColor: '#171b22',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.loadURL(entry);
});

app.on('window-all-closed', () => app.quit());
