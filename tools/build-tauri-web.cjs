// Builds the Tauri frontend into build/tauri-web: the unchanged game renderer, plus build/studio.js,
// which provides window.studio by running the pack readers over the Rust file primitives.
const esbuild = require('esbuild');
const fs = require('node:fs/promises');
const path = require('node:path');
const assetFolders = require('../src/asset-folders.json');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'build', 'tauri-web');
const shims = path.join(root, 'src', 'tauri', 'shims');
const aliases = {
  'node:fs': 'fs.mjs', fs: 'fs.mjs',
  'node:fs/promises': 'fs-promises.mjs', 'fs/promises': 'fs-promises.mjs',
  'node:path': 'path.mjs', path: 'path.mjs',
  'node:crypto': 'crypto.mjs', crypto: 'crypto.mjs',
};

const nodeShims = {
  name: 'node-shims',
  setup(build) {
    build.onResolve({ filter: /^(node:)?(fs|fs\/promises|path|crypto)$/ }, args =>
      ({ path: path.join(shims, aliases[args.path]) }));
    build.onResolve({ filter: /^node:/ }, args => ({ errors: [{ text: `${args.path} has no Tauri shim` }] }));
  },
};

// The same folders as the Electron build. One marked besideExe is too large to embed in the exe (the finishes are
// 5.9 GB): tools/package-tauri.cjs puts it beside the exe, where src-tauri/src/assets.rs serves it from. An optional
// one may be missing: without CS2's blood decals (tools/cs2/export-blood-decals.py) the game shows blood mist only.
async function copyAssetFolders(from, to) {
  for (const { folder, besideExe, optional } of assetFolders) {
    if (besideExe) continue;
    await fs.cp(path.join(from, folder), path.join(to, folder), { recursive: true }).catch(error => {
      if (!optional || error.code !== 'ENOENT') throw error;
    });
  }
}

async function main() {
  await fs.rm(out, { recursive: true, force: true });
  for (const rel of ['src/styles.css', 'assets/icon.svg']) {
    await fs.mkdir(path.dirname(path.join(out, rel)), { recursive: true });
    await fs.copyFile(path.join(root, rel), path.join(out, rel));
  }
  await copyAssetFolders(root, out);
  const html = await fs.readFile(path.join(root, 'index.html'), 'utf8');
  const tauriHtml = html
    .replace("connect-src 'self' sandbox: blob: data:", "connect-src 'self' sandbox: blob: data: ipc: http://ipc.localhost")
    .replace('<script src="build/renderer.js" defer></script>', '<script src="build/studio.js" defer></script>');
  if (tauriHtml === html || !tauriHtml.includes('build/studio.js') ||
      !tauriHtml.includes("connect-src 'self' sandbox: blob: data: ipc: http://ipc.localhost")) {
    throw new Error('index.html changed shape; update tools/build-tauri-web.cjs.');
  }
  await fs.writeFile(path.join(out, 'index.html'), tauriHtml);

  await esbuild.build({
    entryPoints: [path.join(root, 'src', 'app.mjs')], bundle: true, platform: 'browser', format: 'iife',
    outfile: path.join(out, 'build', 'renderer.js'), logLevel: 'warning',
  });
  await esbuild.build({
    entryPoints: [path.join(root, 'src', 'tauri', 'studio.mjs')], bundle: true, platform: 'browser', format: 'iife',
    outfile: path.join(out, 'build', 'studio.js'), logLevel: 'warning', plugins: [nodeShims],
    inject: [path.join(shims, 'globals.mjs')], mainFields: ['browser', 'module', 'main'],
  });
}

module.exports = { copyAssetFolders };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
