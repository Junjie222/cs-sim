// Builds the Tauri release (no installer) into release/tauri: cs-sim.exe with the
// cursor guard helper beside it. The frontend is embedded in the exe; maps still come from Documents.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'release', 'tauri');
const cli = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');

execFileSync(process.execPath, [cli, 'build', '--no-bundle'], { cwd: root, stdio: 'inherit' });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(root, 'src-tauri', 'target', 'release', 'cs-sim.exe'), path.join(out, 'cs-sim.exe'));
fs.copyFileSync(path.join(root, 'build', 'cursor-guard', 'StrafeCursorGuard.exe'), path.join(out, 'StrafeCursorGuard.exe'));
console.log(`Tauri build: ${path.join(out, 'cs-sim.exe')}`);
