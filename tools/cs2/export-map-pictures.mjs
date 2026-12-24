// Writes the lobby's pictures and badges of the games' own maps from the Counter-Strike files on this PC.
//
//   node tools/cs2/export-map-pictures.mjs [--s2v <Source2Viewer-CLI.exe>] [--cs2 <CS2 folder> | --vpk <CS2 pak01_dir.vpk>] [--csgo <CS:GO pak01_dir.vpk>] [code ...]
//
// Both games' map selection shows a screenshot and a vector badge per map (panorama/images/map_icons in pak01).
// Source2Viewer exports them from the installed game, and an off-screen window of the app, the only
// image encoder this project has, shrinks them to assets/map-thumbs/<code>.jpg (1280 x 720) and badge-<code>.png.
// CS:GO maps (csgo_<map> in the catalogue) are done only with --csgo; a map in both games keeps CS2's badge.
// Maps without a picture in either game are photographed in the app instead: tools/smoke/capture-map-thumbs.mjs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_BADGES } from '../../src/map-browser.mjs';
import { gameFiles } from '../library-path.mjs';
import { launchApp } from '../smoke/app-session.mjs';
import { gameVpk } from './cs2-game.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const options = new Map();
const wanted = [];
for (let index = 2; index < process.argv.length; index++) {
  const value = process.argv[index];
  if (value.startsWith('--')) options.set(value, process.argv[++index]);
  else wanted.push(value);
}
const s2v = options.get('--s2v') ?? path.join(root, 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe');
const vpk = options.get('--vpk') ?? gameVpk(options.get('--cs2'));
const csgoVpk = options.get('--csgo') && path.resolve(options.get('--csgo'));
const { standardMaps } = createRequire(import.meta.url)('../../src/prepared-catalog.cjs');
const csgoCodes = standardMaps.map(row => row.code).filter(code => code.startsWith('csgo_'));
const cs2Codes = [...MAP_BADGES].filter(code => !csgoCodes.includes(`csgo_${code}`) || standardMaps.some(row => row.code === code));
const codes = [...cs2Codes, ...csgoVpk ? csgoCodes : []].filter(code => !wanted.length || wanted.includes(code));
const BADGE = 96;
const PICTURE = [1280, 720];

const work = mkdtempSync(path.join(tmpdir(), 'strafe-map-pictures-'));
// Source2Viewer leaves an exceptions file in its working folder when it cannot read something, so it runs in `work`.
const exportFile = async (inside, extension) => {
  try { execFileSync(s2v, ['-i', vpk, '-f', `${inside}_c`, '-d', '-o', work], { cwd: work, stdio: 'ignore' }); } catch { return null; }
  return fs.readFile(path.join(work, inside.replace(/\.\w+$/, extension))).catch(() => null);
};
// CS:GO keeps plain .png and .svg files, which only need copying out.
const csgoFile = async inside => {
  try { execFileSync(s2v, ['-i', csgoVpk, '-f', inside, '-o', work], { cwd: work, stdio: 'ignore' }); } catch { return null; }
  return fs.readFile(path.join(work, inside)).catch(() => null);
};
const csgoIcons = 'materials/panorama/images/map_icons';
async function picturesOf(code) {
  if (code.startsWith('csgo_')) {
    const map = code.slice(5);
    // The wingman half of Cobblestone has no screenshot of its own.
    const picture = await csgoFile(`${csgoIcons}/screenshots/1080p/${map}.png`) ?? await csgoFile(`${csgoIcons}/screenshots/1080p/${map.replace(/^gd_/, 'de_')}.png`);
    return { picture, badge: cs2Codes.includes(map) ? null : await csgoFile(`${csgoIcons}/map_icon_${map}.svg`), badgeCode: map };
  }
  // Not every map has both sizes.
  let picture = null;
  for (const size of ['720p', '1080p']) picture ??= await exportFile(`panorama/images/map_icons/screenshots/${size}/${code}_png.vtex`, '.png');
  return { picture, badge: await exportFile(`panorama/images/map_icons/map_icon_${code}.vsvg`, '.svg'), badgeCode: code };
}

// Runs in the page: draws an image at a size and returns it encoded, as base64.
async function encodeImage(source, mime, width, height, type, quality) {
  const image = new Image();
  image.src = `data:${mime};base64,${source}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL(type, quality).split(',')[1];
}

const target = gameFiles('assets/map-thumbs');
await fs.mkdir(target, { recursive: true });
const app = await launchApp(path.join(root, 'build/map-pictures'), { size: '1280x720' });
const encode = async (bytes, mime, width, height, type, quality) => Buffer.from(await app.evaluate(
  `(${encodeImage})(${[bytes.toString('base64'), mime, width, height, type, quality].map(value => JSON.stringify(value)).join(',')})`), 'base64');
try {
  for (const code of codes) {
    const { picture, badge, badgeCode } = await picturesOf(code);
    if (picture) await fs.writeFile(path.join(target, `${code}.jpg`), await encode(picture, 'image/png', ...PICTURE, 'image/jpeg', 0.84));
    if (badge) {
      // Without a size of its own an SVG image draws at 300 x 150. The rest of the tag and the lines above it stay: some
      // badges name their XML namespaces there.
      const text = badge.toString('utf8').replace(/<svg\b[^>]*>/, tag => {
        const size = ` width="${BADGE}" height="${BADGE}"`;
        const missing = [['xmlns', 'http://www.w3.org/2000/svg'], ['xmlns:xlink', 'http://www.w3.org/1999/xlink'], ['viewBox', '0 0 32 32']]
          .filter(([name]) => !new RegExp(`\\s${name}\\s*=`).test(tag)).map(([name, value]) => ` ${name}="${value}"`).join('');
        return tag.replace(/\s(?:width|height)\s*=\s*"[^"]*"/g, '').replace('<svg', `<svg${size}${missing}`);
      });
      await fs.writeFile(path.join(target, `badge-${badgeCode}.png`), await encode(Buffer.from(text), 'image/svg+xml', BADGE, BADGE, 'image/png'));
    }
    console.log(code, picture ? 'picture' : 'NO PICTURE', badge ? 'badge' : badgeCode !== code && MAP_BADGES.has(badgeCode) && cs2Codes.includes(badgeCode) ? "CS2's badge" : 'NO BADGE');
    if (!picture && !badge) process.exitCode = 1;
  }
} finally {
  await app.close();
  await fs.rm(work, { recursive: true, force: true });
}

// An app that is slow to die would otherwise keep this process, and the app lock, waiting on its output pipes.
process.exit();
