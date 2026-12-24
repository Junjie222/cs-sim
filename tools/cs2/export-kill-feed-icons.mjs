// Writes assets/kill-feed/icons.json in the app's game-files folder from the Counter-Strike 2 files on this PC.
//
//   node tools/cs2/export-kill-feed-icons.mjs [--s2v <Source2Viewer-CLI.exe>] [--cs2 <CS2 folder> | --vpk <pak01_dir.vpk>]
//
// The kill feed draws Valve's own death-notice icons (weapons, headshot, wallbang, no-scope, ...). They are vector art
// inside CS2's pak01, so they are exported with Source2Viewer-CLI (a local program), minified, and
// written as one table: name -> { width, height, svg }, white vector icons drawn at 24 px tall. Without it the kill feed
// writes the weapon's name (src/notice-icons.mjs).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameFiles } from '../library-path.mjs';
import { gameVpk } from './cs2-game.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index], process.argv[index + 1]);
const s2v = args.get('--s2v') ?? join(root, 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe');
const vpk = args.get('--vpk') ?? gameVpk(args.get('--cs2'));

// Every weapon a kill can be made with, plus the marks Panorama's death notice adds around it.
const EQUIPMENT = [
  'ak47', 'aug', 'awp', 'bizon', 'cz75a', 'deagle', 'elite', 'famas', 'fiveseven', 'g3sg1', 'galilar', 'glock',
  'm249', 'm4a1', 'm4a1_silencer', 'mac10', 'mag7', 'mp5sd', 'mp7', 'mp9', 'negev', 'nova', 'p250', 'p90',
  'revolver', 'sawedoff', 'scar20', 'sg556', 'ssg08', 'tec9', 'ump45', 'usp_silencer', 'xm1014', 'hkp2000',
  'knife', 'knife_t', 'bayonet', 'knife_butterfly', 'knife_karambit', 'knife_m9_bayonet', 'knife_flip', 'knife_gut',
  'knife_tactical', 'knife_falchion', 'knife_push', 'knife_survival_bowie', 'knife_ursus',
  'knife_gypsy_jackknife', 'knife_stiletto', 'knife_widowmaker', 'knife_css', 'knife_cord', 'knife_canis', 'knife_outdoor', 'knife_skeleton',
  'knife_kukri',
  'hegrenade', 'flashbang', 'smokegrenade', 'decoy', 'inferno', 'taser', 'world', 'planted_c4', 'c4', 'flashbang_assist',
];
const NOTICE = ['icon_headshot', 'penetrate', 'noscope', 'smoke_kill', 'blind_kill', 'inairkill', 'icon_suicide', 'revenge', 'domination'];

const work = mkdtempSync(join(tmpdir(), 'kill-feed-icons-'));
try {
  for (const prefix of ['panorama/images/icons/equipment/', 'panorama/images/hud/deathnotice/']) {
    execFileSync(s2v, ['-i', vpk, '-f', prefix, '-d', '-o', work, '-q'], { stdio: 'ignore' });
  }
  const read = path => readFileSync(join(work, 'panorama/images', path), 'utf8');
  const icons = {};
  const missing = [];
  for (const [folder, names] of [['icons/equipment', EQUIPMENT], ['hud/deathnotice', NOTICE]]) {
    for (const name of names) {
      try { icons[name] = minify(read(`${folder}/${name}.svg`)); } catch { missing.push(`${folder}/${name}`); }
    }
  }
  if (missing.length) console.warn(`not in this install: ${missing.join(', ')}`);
  const target = gameFiles('assets/kill-feed/icons.json');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(icons));
  console.log(`wrote ${Object.keys(icons).length} icons to ${target}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

/** One icon's `{ width, height, svg }` with the editor boilerplate stripped. */
function minify(text) {
  const open = text.match(/<svg\b[^>]*>/s)?.[0];
  if (!open) throw new Error('no svg element');
  const viewBox = open.match(/viewBox="([^"]+)"/)?.[1];
  const [, , width, height] = viewBox.split(/\s+/).map(Number);
  const body = text.slice(text.indexOf(open) + open.length, text.lastIndexOf('</svg>'))
    .replace(/<!--.*?-->/gs, '')
    .replace(/\s+id="[^"]*"/g, '')
    .replace(/\s+enable-background="[^"]*"/g, '')
    .replace(/\s+xml:space="[^"]*"/g, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/>\s+</g, '><')
    .trim();
  return { width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>` };
}
