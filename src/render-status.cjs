// What Windows shows of a render while you are in another program: how far it is on the taskbar button, and a silent note when it is over.
// Nothing here ever raises or focuses the window. "Open video" plays the last video that was saved.
const path = require('node:path');
const { NAME } = require('./app-folders.cjs');

const VIDEOS = new Set(['.mp4', '.webm', '.mov', '.mkv']);

/**
 * `lastSaved()` is the file saved last, `quiet` an automated check: it has no taskbar button and opens and shows nothing on the desktop.
 */
function registerRenderStatus({ ipcMain, shell, Notification, windowOf, fromStudio, lastSaved, quiet }) {
  ipcMain.handle('render-status', (event, { progress, done } = {}) => {
    const window = fromStudio(event) ? windowOf(event) : null;
    if (!window || window.isDestroyed()) return false;
    window.setProgressBar(Number.isFinite(progress) && progress >= 0 ? Math.min(1, progress) : -1);
    if (typeof done !== 'string' || !done || quiet || window.isFocused() || !Notification.isSupported()) return false;
    new Notification({ title: NAME, body: done.slice(0, 200), silent: true }).show();
    return true;
  });
  ipcMain.handle('open-last-video', async event => {
    const file = fromStudio(event) ? lastSaved() : null;
    if (!file || !VIDEOS.has(path.extname(file).toLowerCase())) return false;
    if (quiet) return true;
    const problem = await shell.openPath(file);
    if (problem) throw new Error(problem);
    return true;
  });
}

module.exports = { registerRenderStatus };
