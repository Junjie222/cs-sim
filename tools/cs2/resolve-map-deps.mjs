// Lists the pak01 archives a CS2 map export still needs.
// usage: node resolve-map-deps.mjs <world.glb> <export.log> <entities.vents|-> <pak01 index> <csgo dir> <out filelist>
// The index lines are "NNN path" (tools in build/counter-strike-export/index-vpk.py print them).
import fs from 'node:fs';
import path from 'node:path';

const [worldGlb, exportLog, entitiesFile, indexFile, csgoDir, out] = process.argv.slice(2);
const archiveOf = new Map();
const byBasename = new Map();
for (const line of fs.readFileSync(indexFile, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^(\d{3}) (.+)$/);
  if (!match) continue;
  const archive = Number(match[1]);
  const file = match[2].toLowerCase();
  archiveOf.set(file, archive);
  const base = path.posix.basename(file);
  if (!byBasename.has(base)) byBasename.set(base, []);
  byBasename.get(base).push(archive);
}

const needed = new Set();
const reasons = { textures: 0, materials: 0, models: 0, unmatchedTextures: [] };
const want = file => {
  const archive = archiveOf.get(file.toLowerCase());
  if (archive === undefined || archive === 999 || archive === 0x7fff) return false;
  needed.add(archive);
  return true;
};

if (fs.existsSync(worldGlb)) {
  const bytes = fs.readFileSync(worldGlb);
  const document = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const base = path.dirname(worldGlb);
  for (const image of document.images ?? []) {
    if (!image.uri || fs.existsSync(path.resolve(base, decodeURIComponent(image.uri)))) continue;
    const name = path.basename(decodeURIComponent(image.uri), '.png').toLowerCase() + '.vtex_c';
    const archives = byBasename.get(name);
    if (archives?.length) { archives.forEach(archive => needed.add(archive)); reasons.textures++; }
    else reasons.unmatchedTextures.push(image.uri);
  }
}
if (fs.existsSync(exportLog)) {
  for (const match of fs.readFileSync(exportLog, 'utf8').matchAll(/Loading material: (\S+\.vmat)/g)) {
    if (want(match[1] + '_c')) reasons.materials++;
  }
}
if (entitiesFile && entitiesFile !== '-' && fs.existsSync(entitiesFile)) {
  const text = fs.readFileSync(entitiesFile, 'utf8');
  for (const match of new Set(text.match(/models\/[\w./-]+\.vmdl/gi) ?? [])) {
    const stem = match.toLowerCase().slice(0, -'.vmdl'.length);
    let found = want(stem + '.vmdl_c');
    for (const [file, archive] of archiveOf) {
      if (file.startsWith(stem + '.') || file.startsWith(stem + '_')) {
        if (archive !== 999 && archive !== 0x7fff) needed.add(archive);
        found = true;
      }
    }
    if (found) reasons.models++;
  }
}

const missing = [...needed].sort((a, b) => a - b)
  .map(archive => `pak01_${String(archive).padStart(3, '0')}.vpk`)
  .filter(file => !fs.existsSync(path.join(csgoDir, file)));
fs.writeFileSync(out, missing.map(file => `game/csgo/${file}`).join('\n') + (missing.length ? '\n' : ''));
console.log(JSON.stringify({ ...reasons, unmatchedTextures: reasons.unmatchedTextures.length, archives: needed.size, download: missing.length }));
