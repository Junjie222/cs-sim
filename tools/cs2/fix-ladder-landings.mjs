// Checks where the ladders of installed CS map packs lead and corrects their landings: one on the ladder's own rails, or
// that a climber holding W does not reach, is replaced by the floor behind the top (see ladder-landing.mjs) or taken out.
// Landings that work stay exactly as they are, and so does a ladder without one that a climber gets off by themselves. A ladder
// with no floor to reach is marked `open`: it holds on a little above its top, so a flick or jump there keeps its speed.
// usage: node tools/cs2/fix-ladder-landings.mjs <codename> [<codename> ...] [--from <backup folder>] [--write <backup folder>]
// --from starts from the ladders of an earlier backup where it has the pack, instead of the installed ones.
// --write copies traversal.json and map-manifest.json to the backup folder, swaps the new files in through staging files and
// pins the new sha256 in the manifest (the app drops a layer whose hash does not match). COLLISION_CACHE: see pack-grid.mjs.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { landingHasFloor, landingOnRails, loadMapTraversal } from '../../src/map-traversal.mjs';
import { climberNearTop, climbsOver, findLadderLanding } from './ladder-landing.mjs';
import { loadPackGrid } from './pack-grid.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--write');
const backup = at >= 0 ? args[at + 1] : null;
if (at >= 0 && !backup) throw new Error('--write needs a backup folder');
const fromAt = args.indexOf('--from');
const from = fromAt >= 0 ? args[fromAt + 1] : null;
const codes = args.slice(0, Math.min(...[at, fromAt, args.length].filter(index => index >= 0)));
const sha256 = data => createHash('sha256').update(data).digest('hex');

async function swapIn(file, text) {
  const staging = `${file}.staging`;
  await fs.writeFile(staging, text);
  await fs.rename(staging, file);
}

function place(ladder) {
  if (!ladder.landing) return ladder.open ? 'open' : 'none';
  const [dx, dy, dz] = ladder.landing.map((value, axis) => value - ladder.top[axis]), [nx, nz] = ladder.normal;
  return `${(dx * nx + dz * nz).toFixed(2)} out, ${(dx * nz - dz * nx).toFixed(2)} aside, ${dy.toFixed(2)} up`;
}

for (const code of codes) {
  const { pack, near, hash } = await loadPackGrid(code);
  const file = path.join(pack, 'source-traversal', 'traversal.json'), manifestFile = path.join(pack, 'map-manifest.json');
  const text = await fs.readFile(file, 'utf8');
  const data = JSON.parse(text);
  const before = JSON.stringify(data.ladders);
  if (from) data.ladders = await fs.readFile(path.join(from, code, 'traversal.json'), 'utf8').then(old => JSON.parse(old).ladders, () => data.ladders);
  // One narrower than 0.1 m is the side of a ladder brush. The app refuses the whole file for it.
  const wide = data.ladders?.filter(ladder => ladder.width >= 0.1) ?? [];
  if (wide.length < (data.ladders?.length ?? 0)) { console.log(`${code}: ${data.ladders.length - wide.length} too narrow to climb, taken out`); data.ladders = wide; }
  let changed = 0;
  for (const [index, ladder] of (data.ladders ?? []).entries()) {
    const rails = Boolean(ladder.landing) && landingOnRails(ladder, near);
    const real = Boolean(ladder.landing) && landingHasFloor(ladder.landing, near);
    const { landing, open: _, ...plain } = ladder;
    // A lip under a hatch that W alone reaches stays: it is no floor, but climbers do get off there.
    const works = !rails && climbsOver(ladder, near, null, { rails: Boolean(landing) && !real });
    let next = ladder;
    if (!works) {
      next = findLadderLanding(ladder, near);
    }
    const over = climberNearTop(plain, near) ? climbsOver(next, near) ? 'climbs over' : climbsOver(next, near, null, { rails: true })
      ? 'W ends on the rails' : 'W stays at the top: turn, strafe or jump off' : 'cannot be climbed to the top';
    const same = JSON.stringify(next) === JSON.stringify(ladder);
    console.log(`${code} #${index} ${same ? 'kept' : 'changed'}: ${place(ladder)}${rails ? ' (rails)' : ''}${same ? '' : ` -> ${place(next)}`}; ${over}`);
    if (same) continue;
    data.ladders[index] = next;
    changed++;
  }
  if (JSON.stringify(data.ladders) === before || !backup) { console.log(`${code}: ${changed} of ${data.ladders?.length ?? 0} ladders ${backup ? 'changed' : 'would change'}`); continue; }
  const out = JSON.stringify(data);
  if (!await loadMapTraversal(new Blob([out]), code, hash)) throw new Error(`${code}: the new traversal.json does not validate`);
  const manifestText = await fs.readFile(manifestFile, 'utf8');
  const manifest = JSON.parse(manifestText);
  if (manifest.scene.sha256 !== hash || await fs.readFile(file, 'utf8') !== text) throw new Error(`${code}: the pack changed meanwhile`);
  const layer = manifest.layers?.source_traversal;
  if (layer?.file !== 'source-traversal/traversal.json') throw new Error(`${code}: the manifest does not list source-traversal/traversal.json`);
  if (layer.sha256 !== sha256(text)) throw new Error(`${code}: the installed traversal.json is not the one in the manifest`);
  const kept = path.join(backup, code);
  await fs.mkdir(kept, { recursive: true });
  // An earlier backup holds the older files and stays.
  for (const [name, content] of [['traversal.json', text], ['map-manifest.json', manifestText]]) {
    await fs.writeFile(path.join(kept, name), content, { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  }
  layer.sha256 = sha256(out);
  if ('bytes' in layer) layer.bytes = Buffer.byteLength(out);
  await swapIn(file, out);
  await swapIn(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${code}: ${changed} of ${data.ladders.length} ladders changed and pinned`);
}
