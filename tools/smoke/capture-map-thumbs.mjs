// Photographs installed maps for the lobby and the loading screen: assets/map-thumbs/<code>.jpg, 1280 x 720.
//
//   npm run build && node tools/smoke/capture-map-thumbs.mjs [options] [code ...]
//
// Without codes it does every installed map that has no picture yet. CS2's own maps have the game's own screenshots
// (tools/cs2/export-map-pictures.mjs), so in practice this is for CS:GO, KZ and Valorant maps.
//   --all            every installed map, replacing the pictures there are
//   --limit <n>      stop after n maps (each map is one app run)
//   --pick <n>       use shot n of the last capture instead of the best one (one code only; the app is not started)
//
// The camera has no weapon or HUD. It looks at a bomb site from around it, or along a route where a map has no site;
// the views with the most open space in front are drawn, and the one with the most to see is kept. All of them are in
// build/thumb-capture/<code>/, with a numbered contact sheet in build/thumb-capture/<code>-sheet.jpg to pick another from.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gameFiles } from '../library-path.mjs';
import { launchApp, sleep } from './app-session.mjs';

const require = createRequire(import.meta.url);
const { standardMaps } = require('../../src/prepared-catalog.cjs');
const { listDirectorMaps } = require('../../src/located-pack.cjs');

const args = process.argv.slice(2);
const flag = name => {
  const at = args.indexOf(name);
  return at < 0 ? null : args.splice(at, 2)[1];
};
const limit = Number(flag('--limit') ?? Infinity);
const pick = flag('--pick');
const all = args.includes('--all');
const codes = args.filter(arg => !arg.startsWith('--'));
// Without this, a mistyped option would start photographing every map.
const unknown = args.find(arg => arg.startsWith('--') && arg !== '--all');
if (unknown) throw new Error(`Unknown option ${unknown}: the options are --all, --limit <n> and --pick <n>.`);

const thumbDir = gameFiles('assets/map-thumbs');
const outDir = path.resolve('build/thumb-capture');
await fs.mkdir(thumbDir, { recursive: true });
await fs.mkdir(outDir, { recursive: true });

const installed = new Set(await listDirectorMaps(path.join(os.homedir(), 'Documents')));
const have = new Set((await fs.readdir(thumbDir)).filter(name => name.endsWith('.jpg')).map(name => name.slice(0, -4)));
const wanted = standardMaps.filter(row => installed.has(row.id) && (codes.length ? codes.includes(row.code) : all || !have.has(row.code)));
for (const code of codes) if (!wanted.some(row => row.code === code)) console.error('NOT INSTALLED', code);
if (pick !== null) {
  if (codes.length !== 1) throw new Error('--pick needs exactly one map code.');
  await fs.copyFile(path.join(outDir, codes[0], `${Number(pick)}.jpg`), path.join(thumbDir, `${codes[0]}.jpg`));
  console.log('PICKED', codes[0], 'shot', Number(pick));
  process.exit();
}

// Runs in the page with the map live: ranks camera positions, draws the best ones and returns the pictures and the best one's number.
async function photograph() {
  const perf = window.__strafePerf();
  const { course, nav, sites, render } = perf.mapSweep();
  const EYE = 1.6256;
  const RANGE = 45;
  const solids = (x, y, z, reach) => course.nearbySolids(x, z, reach, y - reach, y + reach);
  const blocked = (x, y, z, margin) => solids(x, y, z, margin + 0.05).some(box =>
    Math.abs(x - box.x) < box.w / 2 + margin && Math.abs(y - box.y) < box.h / 2 + margin && Math.abs(z - box.z) < box.d / 2 + margin);
  // Metres of clear view from a point along a direction, by stepping through the collision boxes.
  const clear = (x, y, z, yaw, pitch) => {
    const [dx, dy, dz] = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    for (let distance = 0.4; distance < RANGE; distance += distance < 6 ? 0.4 : 1) {
      if (blocked(x + dx * distance, y + dy * distance, z + dz * distance, 0.02)) return distance;
    }
    return RANGE;
  };

  const spots = [];
  const spread = (list, gap) => {
    const kept = [];
    for (const point of list) if (kept.every(other => Math.hypot(point.x - other.x, point.y - other.y, point.z - other.z) >= gap)) kept.push(point);
    return kept;
  };
  const nodes = nav?.nodes?.filter(node => node.edges.length >= 2) ?? [];
  const add = (point, yaw, pitch, lift, weight) => {
    const eyeY = point.y + EYE + lift;
    if (!Number.isFinite(point.x + eyeY + point.z + yaw) || blocked(point.x, eyeY, point.z, 0.35)) return;
    if (lift && clear(point.x, point.y + EYE, point.z, yaw, Math.PI / 2 - 0.01) < lift + 0.4) return;
    const ahead = clear(point.x, eyeY, point.z, yaw, pitch);
    if (ahead < 7) return;
    const sides = [-0.62, -0.3, 0.3, 0.62].map(turn => clear(point.x, eyeY, point.z, yaw + turn, pitch));
    if (Math.min(...sides) < 2) return;
    const open = (Math.min(ahead, 30) * 2 + sides.reduce((sum, value) => sum + Math.min(value, 30), 0)) / 6;
    spots.push({ x: point.x, y: point.y, z: point.z, eyeY, yaw, pitch, open: open * weight });
  };
  for (const site of sites) {
    const around = nodes.filter(node => {
      const distance = Math.hypot(node.x - site.x, node.z - site.z);
      return distance > 8 && distance < 24 && Math.abs(node.y - site.y) < 6;
    });
    for (const node of spread(around, 4)) {
      const distance = Math.hypot(node.x - site.x, node.z - site.z);
      const yaw = Math.atan2(node.x - site.x, node.z - site.z);
      for (const lift of [0, 2]) add(node, yaw, Math.atan2(site.y + 1.2 - (node.y + EYE + lift), distance), lift, 1.35);
    }
  }
  const starts = [course.spawn, ...(course.checkpoints ?? []), ...(course.teamSpawns?.t?.slice(0, 1) ?? []), ...(course.teamSpawns?.ct?.slice(0, 1) ?? []),
    ...(course.traversal?.portals ?? []).map(({ destination: [x, y, z] }) => ({ x, y, z }))].filter(point => point && Number.isFinite(point.x + point.y + point.z));
  for (const point of [...spread(starts, 3), ...spread(nodes, 11).slice(0, 60)]) {
    for (let turn = 0; turn < 8; turn++) for (const lift of [0, 2]) add(point, turn * Math.PI / 4, lift ? -0.16 : -0.04, lift, 1);
  }

  // The most open views, no two of them alike.
  spots.sort((a, b) => b.open - a.open);
  const shots = [];
  for (const spot of spots) {
    const turn = other => Math.abs(Math.atan2(Math.sin(spot.yaw - other.yaw), Math.cos(spot.yaw - other.yaw)));
    if (shots.every(other => Math.hypot(spot.x - other.x, spot.z - other.z) > 6 || turn(other) > 0.7)) shots.push(spot);
    if (shots.length === 20) break;
  }
  if (!shots.length) throw new Error('No open viewpoint was found.');

  const source = perf.renderer.domElement;
  const cover = (context, width, height) => {
    const scale = Math.max(width / source.width, height / source.height);
    context.drawImage(source, (width - source.width * scale) / 2, (height - source.height * scale) / 2, source.width * scale, source.height * scale);
  };
  const small = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
  const pixels = small.getContext('2d', { willReadFrequently: true });
  // Rewards detail all over the picture, some sky or plain surface, several colours and a normal exposure.
  const judge = () => {
    cover(pixels, 160, 90);
    const { data } = pixels.getImageData(0, 0, 160, 90);
    const light = new Float32Array(160 * 90);
    const hues = new Map();
    let sum = 0, dark = 0, burnt = 0;
    for (let i = 0; i < light.length; i++) {
      const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      light[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += light[i];
      if (light[i] < 14) dark++;
      if (light[i] > 249) burnt++;
      const key = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5;
      hues.set(key, (hues.get(key) ?? 0) + 1);
    }
    let busy = 0;
    for (let cy = 0; cy < 9; cy++) for (let cx = 0; cx < 16; cx++) {
      let edges = 0;
      for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) {
        const at = (cy * 10 + y) * 160 + cx * 10 + x;
        edges += Math.abs(light[at] - light[at + 1]) + Math.abs(light[at] - light[at + 160]);
      }
      if (edges / 162 > 3.5) busy++;
    }
    const detail = busy / 144;
    const mean = sum / light.length;
    const colours = [...hues.values()].filter(count => count > 50).length;
    const exposure = 1 - Math.min(1, Math.abs(mean - 118) / 118);
    return (1 - Math.abs(detail - 0.72)) * 2 + Math.min(1, colours / 26) + exposure - 2.5 * dark / light.length - 2 * burnt / light.length;
  };
  const best = Math.max(...shots.map(shot => shot.open));
  const draw = shot => { for (let pass = 0; pass < 2; pass++) render({ x: shot.x, y: shot.y, z: shot.z, eyeY: shot.eyeY, yaw: shot.yaw, pitch: shot.pitch, grounded: true }); };
  const [cellWidth, cellHeight] = [384, 216];
  const picture = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
  const large = picture.getContext('2d');
  large.imageSmoothingQuality = 'high';
  const encode = (canvas, quality) => canvas.toDataURL('image/jpeg', quality).split(',')[1];
  const pictures = [];
  const sheet = Object.assign(document.createElement('canvas'), { width: cellWidth * 4, height: cellHeight * Math.ceil(shots.length / 4) });
  const cells = sheet.getContext('2d');
  cells.font = 'bold 26px sans-serif';
  for (const [index, shot] of shots.entries()) {
    draw(shot);
    shot.score = judge() + 0.6 * shot.open / best;
    cover(large, 1280, 720);
    pictures.push(encode(picture, 0.84));
    cells.save();
    cells.translate(index % 4 * cellWidth, Math.floor(index / 4) * cellHeight);
    cells.beginPath();
    cells.rect(0, 0, cellWidth, cellHeight);
    cells.clip();
    cover(cells, cellWidth, cellHeight);
    cells.fillStyle = '#000';
    cells.fillRect(0, 0, 116, 32);
    cells.fillStyle = '#fff';
    cells.fillText(`${index} ${shot.score.toFixed(2)}`, 6, 25);
    cells.restore();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  const chosen = shots.indexOf(shots.reduce((a, b) => b.score > a.score ? b : a));
  return { chosen, considered: spots.length, pictures, sheet: encode(sheet, 0.8) };
}

let done = 0;
for (const row of wanted.slice(0, limit)) {
  // One app run per map: the pictures do not need two maps in memory.
  const app = await launchApp(path.join(outDir, 'session'), { size: '1280x720', benchmark: true });
  try {
    await app.waitForMenu();
    await app.setValue('render-scale', '1');
    await app.setValue('map-choice', row.id);
    if (await app.evaluate(`document.getElementById('map-choice').value`) !== row.id) throw new Error('The lobby does not offer this map.');
    await app.setValue('lobby-mode', row.solo ? 'practice' : 'match');
    await app.evaluate(`document.getElementById('play-haven').click(), true`);
    // A failed load goes back to a lobby with a problem box instead of a picture of nothing.
    await app.waitFor(`document.body.classList.contains('screen-live') || !document.getElementById('lobby-problem').hidden`, 420_000, 'the map');
    if (!await app.evaluate(`document.body.classList.contains('screen-live')`)) {
      throw new Error(await app.evaluate(`document.getElementById('lobby-problem').innerText.replace(/\\s+/g, ' ')`));
    }
    await sleep(1500);
    const result = await app.evaluate(`(${photograph})()`);
    await fs.mkdir(path.join(outDir, row.code), { recursive: true });
    for (const [index, picture] of result.pictures.entries()) await fs.writeFile(path.join(outDir, row.code, `${index}.jpg`), Buffer.from(picture, 'base64'));
    await fs.writeFile(path.join(outDir, `${row.code}-sheet.jpg`), Buffer.from(result.sheet, 'base64'));
    const file = path.join(thumbDir, `${row.code}.jpg`);
    await fs.copyFile(path.join(outDir, row.code, `${result.chosen}.jpg`), file);
    done++;
    console.log('CAPTURED', row.code, `shot ${result.chosen} of ${result.pictures.length} (${result.considered} viewpoints)`, `${Math.round((await fs.stat(file)).size / 1024)} KB`);
  } catch (error) {
    console.error('FAILED', row.code, error.message);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}
console.log(`${done} of ${wanted.length} maps photographed.`);

// An app that is slow to die would otherwise keep this process, and the app lock, waiting on its output pipes.
process.exit();
