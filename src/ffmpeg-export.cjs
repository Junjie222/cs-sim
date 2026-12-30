// Videos in the codecs editing programs like best (ProRes, DNxHR, H.265), made by an ffmpeg that is already on the computer, or else by
// the one set-up downloaded to convert the sounds. Without either these formats say so. The page sends finished frames and picks a format by its name;
// every argument, the program and the file's place are decided here, and no shell is involved.
const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { access, readFile, readdir, rename, rm, rmdir, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const FORMATS = Object.freeze({
  prores: { label: 'ProRes 422 HQ video', extension: 'mov', encoder: 'prores_ks',
    video: ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le'], sound: ['-c:a', 'pcm_s16le'], file: ['-f', 'mov'] },
  dnxhr: { label: 'DNxHR HQ video', extension: 'mov', encoder: 'dnxhd',
    video: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p'], sound: ['-c:a', 'pcm_s16le'], file: ['-f', 'mov'] },
  hevc: { label: 'H.265 video', extension: 'mp4', encoder: 'libx265',
    video: ['-c:v', 'libx265', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'], sound: ['-c:a', 'aac', '-b:a', '320k'], file: ['-movflags', '+faststart', '-f', 'mp4'] },
});
// ffmpeg takes the tags from the frames: the options alone are written over by what the raw frames do not say.
const COLOUR = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
const MAX_SOUND_BYTES = 1024 ** 3;
const LOOK_MS = 10_000;

/** The arguments for one render: raw RGBA frames come in through the pipe, sound (a WAV file or null) beside them. */
function ffmpegArgs(format, { width, height, rate: [top, bottom], sound, out }) {
  const { video, sound: soundCodec, file } = FORMATS[format];
  return ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', `${top}/${bottom}`, '-i', 'pipe:0',
    ...(sound ? ['-i', sound, '-map', '0:v', '-map', '1:a'] : ['-an']),
    ...COLOUR, ...video, ...(sound ? soundCodec : []), ...file, out];
}
/** Which of the formats an `ffmpeg -encoders` listing covers. */
const formatsOf = listing => Object.keys(FORMATS).filter(id => new RegExp(`^\\s*V[.A-Z]{5}\\s+${FORMATS[id].encoder}\\s`, 'm').test(listing));

const there = file => access(file).then(() => true, () => false);
const program = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
/** Where an ffmpeg may be: the search path first, then where winget and the usual guides put it, last the folder of set-up's tools. */
async function* places(env = process.env, tools = null) {
  const list = folder => readdir(folder).catch(() => []);
  // Only full paths: a relative one would mean whatever folder the app was started in.
  for (const folder of (env.PATH ?? env.Path ?? '').split(path.delimiter)) if (path.isAbsolute(folder)) yield path.join(folder, program);
  if (env.LOCALAPPDATA) {
    const packages = path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    for (const name of await list(packages)) if (/ffmpeg/i.test(name)) for (const build of await list(path.join(packages, name))) yield path.join(packages, name, build, 'bin', program);
  }
  for (const root of [env.ProgramFiles, env.SystemDrive && `${env.SystemDrive}\\`]) if (root && path.isAbsolute(root)) yield path.join(root, 'ffmpeg', 'bin', program);
  if (tools) for (const name of (await list(tools)).filter(name => /^ffmpeg-\d/.test(name)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) yield path.join(tools, name, program);
}
const encodersOf = file => new Promise(resolve => execFile(file, ['-hide_banner', '-encoders'], { windowsHide: true, timeout: LOOK_MS, maxBuffer: 4 * 1024 ** 2 },
  (error, out) => resolve(error ? null : formatsOf(out))));

/**
 * `tools()` answers the folder set-up keeps its tools in, `env` is where else to look,
 * `destination(event, { name, extension, label, quick, beside })` answers { filePath, layer, folder } or null when the user cancels, `opened(temporary, on)`
 * keeps the list of unfinished files, `saved(file)` hears what Show in folder should show, `sidecar(file, text)` writes the look beside it.
 */
function registerFfmpegExport({ app, ipcMain, dialog, windowOf, fromStudio, destination, opened, saved, sidecar, tools = () => null, env = process.env }) {
  const choiceFile = () => path.join(app.getPath('userData'), 'ffmpeg.json');
  const renders = new Map();
  let looking = null;
  const chosen = async () => { try { const { file } = JSON.parse(await readFile(choiceFile(), 'utf8')); return typeof file === 'string' && path.isAbsolute(file) ? file : null; } catch { return null; } };
  async function look() {
    const own = await chosen();
    if (own && await there(own)) { const formats = await encodersOf(own); if (formats?.length) return { file: own, formats, custom: true }; }
    for await (const file of places(env, await tools())) {
      if (!await there(file)) continue;
      const formats = await encodersOf(file);
      if (formats?.length) return { file, formats, custom: false };
    }
    return null;
  }
  // Set-up may bring one while the app is open, so only what was found is kept.
  const found = async () => { const now = looking ??= look(), file = await now; if (!file && looking === now) looking = null; return file; };
  const check = event => { if (!fromStudio(event)) throw new Error('Export is unavailable.'); };
  const renderFor = (event, token) => {
    check(event);
    const render = renders.get(token);
    if (!render || render.sender !== event.sender.id) throw new Error('The render file is no longer open.');
    return render;
  };
  const why = render => new Error(render.said.trim().split('\n').at(-1)?.slice(0, 200) || 'ffmpeg stopped before the video was finished.');
  async function drop(token, render) {
    renders.delete(token);
    render.child.stdin.destroy();
    render.child.kill();
    await render.over;
    await tidy(render);
  }
  async function tidy(render) {
    await rm(render.temporary, { force: true }).catch(() => {});
    if (render.sound) await rm(render.sound, { force: true }).catch(() => {});
    if (render.folder) await rmdir(render.folder).catch(() => {}); // made for this video; it stays once something is in it
    opened(render.temporary, false);
  }

  ipcMain.handle('ffmpeg-info', async (event, action) => {
    check(event);
    if (action === 'choose') {
      const choice = await dialog.showOpenDialog(windowOf(event), { title: 'Where is ffmpeg?', properties: ['openFile'], filters: [{ name: 'ffmpeg', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }] });
      const file = choice.canceled ? null : choice.filePaths[0];
      if (file) {
        // Any other program would be run with arguments it does not know.
        if (!/^ffmpeg/i.test(path.basename(file)) || !(await encodersOf(file))?.length) throw new Error('That is not an ffmpeg that can save these videos.');
        await writeFile(choiceFile(), JSON.stringify({ file }));
      }
      looking = null;
    } else if (action === 'reset') { await rm(choiceFile(), { force: true }); looking = null; }
    return await found();
  });
  ipcMain.handle('ffmpeg-open', async (event, { name, format, width, height, rate, quick, beside, sound, takeKey } = {}) => {
    check(event);
    const whole = (value, most) => Number.isInteger(value) && value > 0 && value <= most;
    if (!Object.hasOwn(FORMATS, format) || !whole(width, 7680) || !whole(height, 7680) || width % 2 || height % 2 || !Array.isArray(rate) || rate.length !== 2 || !rate.every(value => whole(value, 1e6)) ||
      renders.size || (sound != null && !(sound instanceof Uint8Array && sound.byteLength <= MAX_SOUND_BYTES))) throw new Error('Export is unavailable.');
    const ffmpeg = await found();
    if (!ffmpeg?.formats.includes(format)) throw new Error('No ffmpeg that can save this format was found.');
    const { extension, label } = FORMATS[format];
    const goal = await destination(event, { name, extension, label, quick, beside, takeKey });
    if (!goal) return null;
    const token = randomUUID();
    const temporary = path.join(path.dirname(goal.filePath), `.strafe-render-${token}.tmp`);
    const soundFile = sound ? path.join(os.tmpdir(), `strafe-sound-${token}.wav`) : null;
    if (soundFile) await writeFile(soundFile, sound, { flag: 'wx' });
    opened(temporary, true);
    const child = spawn(ffmpeg.file, ffmpegArgs(format, { width, height, rate, sound: soundFile, out: temporary }), { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const render = { child, temporary, sound: soundFile, ...goal, sender: event.sender.id, bytes: width * height * 4, frames: 0, said: '', ended: false };
    render.over = new Promise(resolve => {
      child.on('error', error => { render.said += `\n${error.message}`; render.ended = true; resolve(-1); });
      child.on('close', code => { render.ended = true; resolve(code); });
    });
    child.stderr.on('data', text => { render.said = (render.said + text).slice(-4000); });
    // A pipe ffmpeg closed is reported by the next write or the exit code.
    child.stdin.on('error', () => {});
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it runs as it is */ }
    renders.set(token, render);
    return { token, filename: path.basename(goal.filePath) };
  });
  ipcMain.handle('ffmpeg-write', async (event, token, frame) => {
    const render = renderFor(event, token);
    if (!(frame instanceof Uint8Array) || frame.byteLength !== render.bytes) throw new Error('Invalid render data.');
    if (render.ended) throw why(render);
    render.frames++;
    // The next frame waits until this one is taken, so a slow encoder never fills the memory.
    if (!render.child.stdin.write(frame)) await Promise.race([new Promise(resolve => render.child.stdin.once('drain', resolve)), render.over]);
  });
  ipcMain.handle('ffmpeg-close', async (event, token, commit, look) => {
    const render = renderFor(event, token);
    if (commit !== true || !render.frames) { await drop(token, render); return null; }
    render.child.stdin.end();
    const code = await render.over;
    renders.delete(token);
    try {
      if (code !== 0) throw why(render);
      await rename(render.temporary, render.filePath);
      if (!render.layer) saved(render.filePath);
      await sidecar(render.filePath, look);
      return path.basename(render.filePath);
    } finally { await tidy(render); }
  });
  return {
    /** A page that reloads or crashes never closes its render. */
    abandon(senderId) { for (const [token, render] of renders) if (render.sender === senderId) void drop(token, render); },
  };
}

module.exports = { ffmpegArgs, formatsOf, FFMPEG_FORMATS: FORMATS, places, registerFfmpegExport };
