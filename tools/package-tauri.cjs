// Builds the Tauri release (no installer) into release/tauri: cs-sim.exe with the
// cursor guard helper and the asset folders too large to embed beside it. The rest of the frontend is embedded in the
// exe; maps still come from Documents.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assetFolders = require('../src/asset-folders.json');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'release', 'tauri');
const cli = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');

// Hard links where the drive allows them, so a build does not write the 5.9 GB of finishes again.
function linkTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) linkTree(source, target);
    else if (entry.isFile()) {
      try { fs.linkSync(source, target); } catch { fs.copyFileSync(source, target); }
    }
  }
}

// The folders tools/build-tauri-web.cjs leaves out of the exe; src-tauri/src/assets.rs serves them from here.
function placeFoldersBesideExe(from, to) {
  for (const { folder, besideExe } of assetFolders) {
    if (!besideExe) continue;
    fs.rmSync(path.join(to, folder), { recursive: true, force: true });
    linkTree(path.join(from, folder), path.join(to, folder));
  }
}

module.exports = { placeFoldersBesideExe };
if (require.main === module) {
  execFileSync(process.execPath, [cli, 'build', '--no-bundle'], { cwd: root, stdio: 'inherit' });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(path.join(root, 'src-tauri', 'target', 'release', 'cs-sim.exe'), path.join(out, 'cs-sim.exe'));
  fs.copyFileSync(path.join(root, 'build', 'cursor-guard', 'StrafeCursorGuard.exe'), path.join(out, 'StrafeCursorGuard.exe'));
  placeFoldersBesideExe(root, out);
  console.log(`Tauri build: ${path.join(out, 'cs-sim.exe')}`);
}
