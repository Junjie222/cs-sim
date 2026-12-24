// Copies the pictures and sounds the set-up made for the HUD into the library's game-files folder. Nothing that is there is replaced.
//   node tools/setup/place-files.mjs <made game-files> <library game-files> [--table <folder>=<made table .mjs> ...]
// The app draws blood, grenades and bullet impacts by tables of its own (src/*-table.mjs) that say where each picture is. When a game
// update has moved them, the pictures would show wrong, so the folder is left out and the app draws its plain effects.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as blood from '../../src/blood-decal-table.mjs';
import * as impact from '../../src/impact-fx-table.mjs';
import * as utility from '../../src/utility-sprites.mjs';

const TABLES = {
  'blood-decals': table => [table.BLOOD_ATLAS_GRID, Object.values(table.BLOOD_SPRAY_DECALS ?? {}).map(row => [row.name, row.tile]), table.BLOOD_WALL_DECALS?.map(row => [row.name, row.tile])],
  utility: table => [table.SPRITES, table.SPRITE_COLUMNS, table.SPRITE_ROWS, table.SPRITE_FRAMES],
  'impact-fx': table => [table.DECAL_ATLAS, table.PARTICLE_ATLAS, table.PICTURES, Object.keys(table.CASINGS ?? {}),
    Object.entries(table.BULLET_MARKS ?? {}).map(([surface, row]) => [surface, row.marks.map(mark => mark.tile)])],
};
const OURS = { 'blood-decals': blood, utility, 'impact-fx': impact };
// Tables with a row per map or weapon: the rows that are missing are added.
const MERGED = ['assets/scaleform/overviews/overviews.json', 'assets/kill-feed/icons.json'];

const [from, to, ...rest] = process.argv.slice(2);
if (!from || !to) throw new Error('usage: node tools/setup/place-files.mjs <made game-files> <library game-files> [--table <folder>=<table.mjs> ...]');
const left = new Set();
const made = new Map(rest.filter(arg => arg !== '--table').map(arg => [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]));
for (const [name, layout] of Object.entries(TABLES)) {
  if (!existsSync(path.join(from, 'assets', name))) continue;
  const file = made.get(name);
  const same = file && existsSync(file) && JSON.stringify(layout(await import(pathToFileURL(path.resolve(file)).href))) === JSON.stringify(layout(OURS[name]));
  if (same) continue;
  left.add(path.join('assets', name));
  console.log(`assets/${name}: this version of the game has other pictures than the app knows, so they are left out`);
}

const write = (target, action) => {
  mkdirSync(path.dirname(target), { recursive: true });
  action(`${target}.staging`);
  renameSync(`${target}.staging`, target);
};
let placed = 0, kept = 0;
for (const entry of existsSync(from) ? readdirSync(from, { recursive: true, withFileTypes: true }) : []) {
  if (!entry.isFile()) continue;
  const source = path.join(entry.parentPath, entry.name), name = path.relative(from, source), target = path.join(to, name);
  if ([...left].some(folder => name.startsWith(folder + path.sep))) continue;
  if (!existsSync(target)) { write(target, staged => copyFileSync(source, staged)); placed++; continue; }
  kept++;
  if (!MERGED.includes(name.replaceAll('\\', '/'))) continue;
  const [old, fresh] = [target, source].map(file => JSON.parse(readFileSync(file, 'utf8')));
  if (Object.keys(fresh).some(key => !(key in old))) write(target, staged => writeFileSync(staged, JSON.stringify({ ...fresh, ...old }, null, 2)));
}
console.log(`${placed} files placed, ${kept} were there already`);
