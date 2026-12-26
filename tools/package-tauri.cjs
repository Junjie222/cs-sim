// Builds the Tauri release (no installer) into release/tauri: cs-sim.exe with the cursor guard helper beside it. The page is
// embedded in the exe; maps, weapons and game files come from the player's library in Documents.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'release', 'tauri');

execFileSync(process.execPath, [path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--no-bundle'], { cwd: root, stdio: 'inherit' });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(root, 'src-tauri', 'target', 'release', 'cs-sim.exe'), path.join(out, 'cs-sim.exe'));
fs.copyFileSync(path.join(root, 'build', 'cursor-guard', 'StrafeCursorGuard.exe'), path.join(out, 'StrafeCursorGuard.exe'));
for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) fs.copyFileSync(path.join(root, notice), path.join(out, notice));
console.log(`Tauri build: ${path.join(out, 'cs-sim.exe')}`);
