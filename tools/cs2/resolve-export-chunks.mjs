// Resolves the CS2 depot chunks that Source 2 Viewer needs to export weapon models.
//
// The weapon chunk list only covers the models and their own materials. Exporting also reads
// shared assets (surface property scripts, shared textures, physics) that live in other archives,
// and Source 2 Viewer stops the export when one is missing. This script reads the archives named
// in its exception log and downloads exactly those, so the export can be retried.
//
// Usage:
//   node tools/cs2/resolve-export-chunks.mjs --depot <weapon-depot2> --filelist <chunks.txt>
//     [--exceptions <source2viewer-cli/exceptions.txt>] [--downloader <DepotDownloader.exe>]
//     [--depot-id 2347770] [--rounds 30]
//
// It prints the archives it added each round and exits non-zero if a round adds nothing.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);

const required = ['depot', 'filelist'];
for (const key of required) {
  if (!args.has(key)) {
    console.error(`Missing --${key}`);
    process.exit(2);
  }
}

const depot = path.resolve(args.get('depot'));
const filelist = path.resolve(args.get('filelist'));
const exceptions = path.resolve(args.get('exceptions') ?? 'build/counter-strike-export/source2viewer-cli/exceptions.txt');
const downloader = path.resolve(args.get('downloader') ?? 'build/counter-strike-export/depot-downloader/DepotDownloader.exe');
const depotId = args.get('depot-id') ?? '2347770';
const rounds = Number(args.get('rounds') ?? 30);
const gameDir = path.join(depot, 'game', 'csgo');

function present(name) {
  return fs.existsSync(path.join(gameDir, name));
}

function listed() {
  return fs.readFileSync(filelist, 'utf8')
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map(line => line.replace(/^game\/csgo\//, ''));
}

function wantedChunks() {
  if (!fs.existsSync(exceptions)) return [];
  const text = fs.readFileSync(exceptions, 'utf8');
  const names = new Set();
  for (const match of text.matchAll(/pak01_(\d+)\.vpk/g)) names.add(`pak01_${match[1].padStart(3, '0')}.vpk`);
  return [...names].filter(name => !present(name));
}

for (let round = 1; round <= rounds; round++) {
  const missing = wantedChunks();
  if (!missing.length) {
    console.log('No missing archives named by the exporter.');
    process.exit(0);
  }
  const known = new Set(listed());
  const added = missing.filter(name => !known.has(name));
  if (!added.length) {
    console.error(`Round ${round}: ${missing.length} archive(s) still missing but already in the file list:`, missing.join(', '));
    process.exit(1);
  }
  fs.appendFileSync(filelist, added.map(name => `game/csgo/${name}\n`).join(''));
  console.log(`Round ${round}: downloading ${added.length} archive(s): ${added.join(', ')}`);
  const run = spawnSync(downloader, [
    '-app', '730', '-depot', depotId, '-filelist', filelist, '-dir', depot,
  ], { stdio: 'inherit' });
  if (run.status !== 0) {
    console.error(`DepotDownloader exited with ${run.status}`);
    process.exit(run.status ?? 1);
  }
  // Clear the handled entries so the next round only reports new ones.
  fs.writeFileSync(exceptions, '');
}
console.error('Gave up after the round limit.');
process.exit(1);
