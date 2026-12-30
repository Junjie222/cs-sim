// The files an export writes besides one video or picture: the folder renders go to, a folder of numbered frames, and a frame on the
// clipboard. The page only ever names files inside a folder opened here; where that folder is, is the user's choice or the default.
const { randomUUID } = require('node:crypto');
const { lstat, mkdir, readFile, rm, rmdir, stat, statfs, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { videosFolder } = require('./app-folders.cjs');
const { validExportName } = require('./export-name.cjs');

const FILE = /^(?:([a-z]{1,16})\/)?[a-z0-9_-]{1,64}\.(?:png|json|wav)$/;
const MAX_FILE_BYTES = 550 * 1024 ** 2;
const MAX_OPEN_FOLDERS = 2;

/** True for a frame, layer, sound or timing file inside an export's folder: one level of layer folders, no other path. */
const validFrameFile = file => typeof file === 'string' && FILE.test(file);

const smokeFolder = app => !app.isPackaged && process.env.STRAFE_SMOKE === '1' && process.env.STRAFE_SMOKE_SAVE_DIR;
const choiceFile = app => path.join(app.getPath('userData'), 'output-folder.json');
const standardFolder = app => smokeFolder(app) || videosFolder(app.getPath('videos'));

// What the user chose: { folder, separate }, either of them left out while it is as it comes.
async function choices(app) {
  try { return JSON.parse(await readFile(choiceFile(app), 'utf8')) ?? {}; } catch { return {}; }
}
const choose = async (app, change) => writeFile(choiceFile(app), JSON.stringify({ ...await choices(app), ...change }));
async function chosenFolder(app) {
  try {
    const { folder } = await choices(app);
    return typeof folder === 'string' && path.isAbsolute(folder) && (await stat(folder)).isDirectory() ? folder : null;
  } catch { return null; }
}
/** Where renders and frames saved without asking go: the folder the user chose, while it is there, else the app's own in Videos. */
async function outputFolder(app) {
  return smokeFolder(app) || await chosenFolder(app) || standardFolder(app);
}
// Use the recording's stable autosave key, independent of scene name and trim.
async function takeFolder(app, parent, key) {
  if (!key || !(await choices(app)).byTake) return null;
  if (typeof key !== 'string' || !/^[a-z0-9-]{1,96}-[0-9]+s-[0-9a-f]{8}$/.test(key)) throw new Error('Invalid take name.');
  const folder = path.basename(parent) === key ? parent : path.join(parent, key);
  await mkdir(folder, { recursive: true });
  if (!(await lstat(folder)).isDirectory()) throw new Error('Invalid take folder.');
  return folder;
}

/** Makes a new folder for one export, never one that exists. */
async function newFolder(parent, name) {
  await mkdir(parent, { recursive: true });
  for (let copy = 1; copy < 1000; copy++) {
    const folder = path.join(parent, `${name}${copy > 1 ? `-${copy}` : ''}`);
    try { await mkdir(folder); return folder; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('Too many saved folders share this name.');
}

/**
 * With "Make a folder for each video" on, makes the folder of a video that would be `parent`/`name`.`extension` and answers
 * { filePath, folder }: the video is named like its folder, and its look and layers go in beside it. Null while it is off.
 */
async function folderForVideo(app, parent, name, extension, takeKey) {
  const grouped = await takeFolder(app, parent, takeKey);
  if (grouped) {
    for (let i = 1; i < 1000; i++) {
      const filePath = path.join(grouped, name + (i === 1 ? '' : ' (' + i + ')') + '.' + extension);
      try { await lstat(filePath); } catch (error) {
        if (error.code === 'ENOENT') return { filePath };
        throw error;
      }
    }
    throw new Error('Too many saved files share this name.');
  }
  if ((await choices(app)).separate !== true) return null;
  const folder = await newFolder(parent, name);
  return { filePath: path.join(folder, `${path.basename(folder)}.${extension}`), folder };
}

/** Registers the page's calls. `fromStudio(event)` checks the caller and `saved(file)` hears what Show in folder should show. */
function registerExportFiles({ app, ipcMain, dialog, clipboard, nativeImage, windowOf, fromStudio, saved }) {
  const folders = new Map();
  const check = event => { if (!fromStudio(event)) throw new Error('Export is unavailable.'); };
  const folderFor = (event, token) => {
    const open = folders.get(token);
    check(event);
    if (!open || open.sender !== event.sender.id) throw new Error('The export folder is no longer open.');
    return open;
  };
  // Takes away exactly what was written, so nothing a user put there meanwhile is lost.
  async function drop(open) {
    for (const file of open.files) await rm(path.join(open.folder, file), { force: true }).catch(() => {});
    for (const layer of open.layers.keys()) await rmdir(path.join(open.folder, layer)).catch(() => {});
    await rmdir(open.folder).catch(() => {});
  }

  ipcMain.handle('export-folder-open', async (event, { name, quick, takeKey } = {}) => {
    check(event);
    if (!validExportName(name) || folders.size >= MAX_OPEN_FOLDERS) throw new Error('Export is unavailable.');
    let parent = await outputFolder(app);
    if (quick !== true && !smokeFolder(app)) {
      await mkdir(parent, { recursive: true });
      const choice = await dialog.showOpenDialog(windowOf(event), { title: 'Choose where the folder of frames goes', defaultPath: parent, buttonLabel: 'Save here',
        properties: ['openDirectory', 'createDirectory'] });
      if (choice.canceled || !choice.filePaths[0]) return null;
      parent = choice.filePaths[0];
    }
    const folder = await newFolder(await takeFolder(app, parent, takeKey) ?? parent, name);
    const token = randomUUID();
    folders.set(token, { folder, sender: event.sender.id, files: new Set(), layers: new Map() });
    return { token, folder: path.basename(folder) };
  });
  ipcMain.handle('export-folder-write', async (event, token, file, data) => {
    const open = folderFor(event, token);
    const bytes = typeof data === 'string' ? Buffer.from(data) : data instanceof ArrayBuffer ? Buffer.from(data)
      : data instanceof Uint8Array ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!validFrameFile(file) || !bytes?.length || bytes.length > MAX_FILE_BYTES) throw new Error('Invalid export data.');
    const layer = path.posix.dirname(file);
    // Several frames are written at once: they all wait for the folder the first one makes.
    if (layer !== '.') {
      if (!open.layers.has(layer)) open.layers.set(layer, mkdir(path.join(open.folder, layer), { recursive: true }));
      await open.layers.get(layer);
    }
    open.files.add(file);
    await writeFile(path.join(open.folder, file), bytes);
  });
  ipcMain.handle('export-folder-close', async (event, token, commit) => {
    const open = folderFor(event, token);
    folders.delete(token);
    if (commit !== true || !open.files.size) { await drop(open); return null; }
    saved(path.join(open.folder, open.files.values().next().value));
    return path.basename(open.folder);
  });

  // The folder renders go to, and whether each video gets a folder of its own there. The page sees the path, to show it, and how much
  // room is left.
  ipcMain.handle('export-output-folder', async (event, action) => {
    check(event);
    if (action === 'choose' && !smokeFolder(app)) {
      const choice = await dialog.showOpenDialog(windowOf(event), { title: 'Choose the output folder', defaultPath: await outputFolder(app),
        properties: ['openDirectory', 'createDirectory'] });
      if (!choice.canceled && choice.filePaths[0]) await choose(app, { folder: choice.filePaths[0] });
    } else if (action === 'reset') await choose(app, { folder: undefined });
    else if (action === 'separate' || action === 'together' || action === 'byTake') await choose(app, { separate: action === 'separate', byTake: action === 'byTake' });
    const folder = await outputFolder(app);
    // The folder itself may not be made yet: ask the drive.
    const disk = await statfs(folder).catch(() => statfs(path.parse(folder).root)).catch(() => null);
    return { folder, byTake: (await choices(app)).byTake === true, custom: folder !== await standardFolder(app), separate: (await choices(app)).separate === true, freeBytes: disk ? disk.bavail * disk.bsize : null };
  });

  ipcMain.handle('export-copy-image', (event, data) => {
    check(event);
    const image = data instanceof ArrayBuffer && data.byteLength <= MAX_FILE_BYTES ? nativeImage.createFromBuffer(Buffer.from(data)) : null;
    if (!image || image.isEmpty()) throw new Error('This frame cannot be copied.');
    clipboard.writeImage(image);
    return true;
  });

  return {
    /** A page that reloads or crashes never closes its folder: drop what it had written. */
    abandon(senderId) {
      for (const [token, open] of folders) {
        if (open.sender !== senderId) continue;
        folders.delete(token);
        void drop(open);
      }
    },
  };
}

module.exports = { folderForVideo, outputFolder, registerExportFiles, validFrameFile };
