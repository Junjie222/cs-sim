const { app, BrowserWindow, dialog, net, protocol, session } = require('electron');
const { rename, rm, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readDirectorPack } = require('./located-pack.cjs');

const origin = 'sandbox://studio';
const entry = `${origin}/index.html`;
const files = new Set(['/index.html', '/src/styles.css', '/build/renderer.js', '/assets/icon.svg']);
const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'],
  ['mvmcine', 'Director project copy'],
  ['csv', 'FPS log'],
]);

protocol.registerSchemesAsPrivileged([{ scheme: 'sandbox', privileges: { standard: true, secure: true } }]);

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
  ipcMain.handle('read-director-pack', async event => {
    if (!fromStudio(event) || readingDirectorPack) throw new Error('Prepared Director files are unavailable.');
    readingDirectorPack = true;
    try { return await readDirectorPack(app.getPath('documents')); }
    finally { readingDirectorPack = false; }
  });
  let saving = false;
  ipcMain.handle('save-export', async (event, exportFile) => {
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== entry || saving) {
      throw new Error('Save is unavailable.');
    }
    const { extension, name, data, basePath } = exportFile;
    const label = formats.get(extension);
    const bytes = (extension === 'json' || extension === 'mvmcine' || extension === 'csv') && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm') && data instanceof ArrayBuffer ? Buffer.from(data) : null;
    if (!label || typeof name !== 'string' || !/^[a-z0-9-]{1,115}$/.test(name) || !bytes?.length || bytes.length > 350 * 1024 ** 2) {
      throw new Error('Invalid export data.');
    }
    const forDirector = extension === 'mvmcine';
    if (forDirector && (typeof basePath !== 'string' || !path.isAbsolute(basePath) || path.extname(basePath).toLowerCase() !== '.mvmcine')) {
      throw new Error('Choose a saved Director project first.');
    }

    saving = true;
    let temporary;
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
        title: `Save ${label.toLowerCase()}`,
        defaultPath: forDirector ? path.join(path.dirname(basePath), `${name}.${extension}`) : `${name}.${extension}`,
        filters: [{ name: label, extensions: [extension] }],
        properties: ['showOverwriteConfirmation'],
      });
      if (canceled) return null;
      if (path.extname(filePath).toLowerCase() !== `.${extension}`) {
        throw new Error(`Use the .${extension} extension for this export.`);
      }
      if (forDirector && (path.dirname(filePath).toLowerCase() !== path.dirname(basePath).toLowerCase() || filePath.toLowerCase() === basePath.toLowerCase())) {
        throw new Error('Save the copy beside the original project under a new name.');
      }
      temporary = path.join(path.dirname(filePath), `.cs-sim-${randomUUID()}.tmp`);
      await writeFile(temporary, bytes, { flag: 'wx' });
      await rename(temporary, filePath);
      return path.basename(filePath);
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
