const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { link, lstat, mkdtemp, open, rmdir, unlink } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const sidecarFor = project => path.join(path.dirname(project), path.basename(project, path.extname(project)) + '.take.json');

async function exists(filename) {
  try { await lstat(filename); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function stageFile(filename, bytes) {
  const handle = await open(filename, 'wx');
  try {
    await handle.writeFile(bytes);
    await handle.sync();
    return await handle.stat({ bigint: true });
  } finally { await handle.close(); }
}

async function publishFile(staged, destination) {
  try { await link(staged, destination); }
  catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'ENOSYS', 'ENOTSUP', 'EINVAL'].includes(error.code)) throw error;
    // Some Windows volumes cannot hard-link. File.Move without overwrite performs
    // a same-volume rename and refuses any existing destination.
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const command = "try { [IO.File]::Move($env:VS_STAGE_PATH,$env:VS_DEST_PATH) } catch { if ([IO.File]::Exists($env:VS_DEST_PATH) -or [IO.Directory]::Exists($env:VS_DEST_PATH)) { exit 17 }; exit 1 }";
    try {
      await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
        windowsHide: true, env: { ...process.env, VS_STAGE_PATH: staged, VS_DEST_PATH: destination },
      });
    } catch (moveError) {
      if (moveError.code === 17) error.code = 'EEXIST';
      throw error;
    }
  }
}

async function rollbackSidecar(filename, staged) {
  let actual;
  try { actual = await lstat(filename, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (actual.isFile() && actual.dev === staged.dev && actual.ino === staged.ino &&
      actual.size === staged.size && actual.mtimeNs === staged.mtimeNs) await unlink(filename);
}

async function publishDirectorPair(project, projectBytes, take) {
  const staging = await mkdtemp(path.join(path.dirname(project), '.cs-sim-'));
  const stagedProject = path.join(staging, 'project'), stagedTake = path.join(staging, 'take');
  const sidecar = sidecarFor(project);
  let ownedTake;
  try {
    await stageFile(stagedProject, projectBytes);
    if (take !== null) {
      const identity = await stageFile(stagedTake, take);
      await publishFile(stagedTake, sidecar);
      ownedTake = identity;
    }
    try { await publishFile(stagedProject, project); }
    catch (error) {
      if (ownedTake) await rollbackSidecar(sidecar, ownedTake);
      throw error;
    }
  } finally {
    for (const file of [stagedProject, stagedTake]) {
      try { await unlink(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    await rmdir(staging);
  }
}

// Electron's Windows bitmap format is top-down BGRA. Accept only one fixed-size
// frame from the renderer and encode the PNG here, beside the published project.
async function saveDirectorThumbnail(project, rgba, encode) {
  const width = 480, height = 270;
  if (!(rgba instanceof ArrayBuffer) || rgba.byteLength !== width * height * 4) return false;
  const pixels = Buffer.from(rgba);
  const [r, g, b] = pixels;
  let varied = false;
  for (let i = 0; i < pixels.length; i += 4) {
    const red = pixels[i], blue = pixels[i + 2];
    varied ||= red !== r || pixels[i + 1] !== g || blue !== b;
    pixels[i] = blue;
    pixels[i + 2] = red;
    pixels[i + 3] = 255;
  }
  if (!varied) return false;
  const png = encode(pixels, { width, height });
  const temporary = path.join(path.dirname(project), `.cs-sim-${randomUUID()}.png.partial`);
  try {
    await stageFile(temporary, png);
    await publishFile(temporary, project + '.png');
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    try { await unlink(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

async function saveDirectorPair(requested, take, projectBytesFor, unique = false) {
  const folder = path.dirname(requested), stem = path.basename(requested, path.extname(requested));
  for (let suffix = 1; ; suffix++) {
    const name = suffix < 1000 ? suffix : randomUUID().slice(0, 6);
    const candidate = suffix === 1 ? requested : path.join(folder, `${stem} ${name}.mvmcine`);
    if (unique && (await exists(candidate) || await exists(sidecarFor(candidate)) || await exists(candidate + '.png'))) continue;
    const projectBytes = await projectBytesFor(candidate);
    try { await publishDirectorPair(candidate, projectBytes, take); return candidate; }
    catch (error) { if (!unique || error.code !== 'EEXIST') throw error; }
  }
}

module.exports = { saveDirectorPair, saveDirectorThumbnail, sidecarFor };
