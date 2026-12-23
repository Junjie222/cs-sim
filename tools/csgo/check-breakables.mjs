// Loads an installed CS:GO pack as the app does and shoots at everything in it that breaks: each prop must be cut from the
// scene, stop a player, break after the damage the game gives it, and leave its opening free until the next round.
// usage: node tools/csgo/check-breakables.mjs <codename> [--props <props.json>] [--walk <prop id> ...]
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import prepared from '../../src/prepared-catalog.cjs';
import { loadEmbeddedGlb, loadMapLocations } from '../../src/local-scene.mjs';
import { collectPieces } from '../../src/map-breakables.mjs';
import { attachMapProps, prepareMapProps } from '../../src/map-props.mjs';
import { createPracticeRange, stepPracticeRange, tracePracticeShot, weaponFor } from '../../src/match.mjs';
import { deriveMeshCollision } from '../../src/mesh-collision.mjs';
import { createPlayer, MOVEMENT_PRESETS, stepPlayer } from '../../src/movement.mjs';
import { loadPlayerClips } from '../../src/player-clips.mjs';
import { takeSceneCollision } from '../../src/scene-collision.mjs';
import { deriveWallSurfaces } from '../../src/wall-surfaces.mjs';

const [code, ...rest] = process.argv.slice(2);
const option = name => { const at = rest.indexOf(name); return at < 0 ? undefined : rest[at + 1]; };
const walks = rest.includes('--walk') ? rest.slice(rest.indexOf('--walk') + 1) : [];
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });

// A pack that is held back from the map list is checked the same way.
const definition = prepared.standardMaps.find(map => map.code === code) ?? { id: `local-csgo-${code.slice(8)}`, name: code };
const pack = path.join(homedir(), 'Documents', 'cs-sim', 'maps', code);
const read = name => readFile(path.join(pack, name));
const hash = JSON.parse(await read('map-manifest.json')).scene.sha256;
const bytes = await read('scene.glb');
if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('the scene is not the manifest\'s');
const propFile = new File([await (option('--props') ? readFile(option('--props')) : read('source-props/props.json'))], 'props.json');
const triangles = root => { let sum = 0; root.traverse(node => { if (node.isMesh) sum += node.geometry.index.count / 3; }); return sum; };

const { scene } = await loadEmbeddedGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const before = triangles(scene);
const props = await prepareMapProps([propFile], code, hash, scene);
if (!props) throw new Error('props.json was refused');
const cut = props.definitions.reduce((sum, { parts }) => sum + parts.reduce((count, part) => count + (part.triangles ?? []).reduce((n, [, length]) => n + length, 0), 0), 0);
const solid = takeSceneCollision(scene);
const left = triangles(scene) + (solid ? triangles(solid) : 0);
const locations = await loadMapLocations(new Blob([await read('source-sites/sites.json')]), hash);
const clips = await loadPlayerClips(new Blob([await read('source-clips/player.json').catch(() => '')]), code, hash).catch(() => undefined);
const grid = deriveMeshCollision(solid ?? scene, locations.sites ?? locations.objectives, locations.checkpoints, definition.id, clips);
const map = { id: definition.id, name: definition.name, spawn: grid.spawn, checkpoints: grid.checkpoints, nearbySolids: grid.nearbySolids, wallSurfaces: deriveWallSurfaces(scene) };
scene.userData.mapPieces = collectPieces(scene);
attachMapProps(map, scene, props);
const near = clips ? clips.wrap(map.nearbySolids) : map.nearbySolids;
console.log(`${code}: ${props.definitions.length} breakables, ${scene.userData.mapPieces.size} drawn; ${before} triangles in the scene, ${cut} cut by run, ` +
  `${left} left with the pieces`);

const eyeHeight = 1.62;
const stands = id => map.mapProps.snapshot().find(pose => pose.id === id)?.visible ?? true;
/** A place to shoot a prop from: the first thing on the way is the prop. */
function shooter({ id, base: { p }, bounds: { max: half }, solids }) {
  const axes = [0, 2, 1].sort((a, b) => half[a] - half[b]);
  // Its middle and the places around that, then the middle of each of its boxes: a window frame is empty in the middle.
  const targets = axes.flatMap(axis => {
    const [one, two] = [0, 1, 2].filter(other => other !== axis);
    return [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].map(([u, v]) => {
      const target = [...p];
      target[one] += half[one] * u; target[two] += half[two] * v;
      return { target, axis, depth: half[axis] };
    });
  });
  for (const box of solids) for (const axis of axes) targets.push({ target: [0, 1, 2].map(at => (box[at] + box[at + 3]) / 2), axis, depth: (box[axis + 3] - box[axis]) / 2 });
  for (const distance of [1.5, 0.8, 3, 0.4, 0.1]) for (const { target, axis, depth } of targets) for (const side of [1, -1]) {
    const from = [...target];
    from[axis] += side * (depth + distance);
    const way = target.map((value, at) => value - from[at]), length = Math.hypot(...way);
    const pose = { x: from[0], y: from[1] - eyeHeight, z: from[2], yaw: Math.atan2(-way[0], -way[2]), pitch: Math.asin(way[1] / length) };
    // Two props may stand in one place (Assault's skylight has a whole and a cracked pane in each frame).
    const entries = map.mapProps.along(from, way.map(value => value / length), 10);
    const first = entries.find(entry => entry.row.def.id === id);
    if (!first || first.enter > entries[0].enter + 0.01) continue;
    const trace = tracePracticeShot({ nearbySolids: grid.nearbySolids }, pose, 10);
    if (Math.hypot(...trace.to.map((value, at) => value - from[at])) > first.enter - 0.02) return pose;
  }
  return null;
}
/** Whether a player walks (or crouches, `crouch`) through a prop's place, from whichever side has a floor to start on. */
function walk(def) {
  const [at, across] = def.bounds.max[0] < def.bounds.max[2] ? [0, 'x'] : [2, 'z'], low = def.base.p[1] - def.bounds.max[1];
  const { physics } = MOVEMENT_PRESETS['csgo-standard'], tries = [];
  for (const side of [1, -1]) for (const crouch of [false, true]) {
    const body = createPlayer({ x: def.base.p[0], y: low + 0.05, z: def.base.p[2] });
    body[across] += side * (def.bounds.max[at] + 0.55);
    // Forward is -z at yaw 0 and -x at a quarter turn.
    const yaw = across === 'z' ? (side > 0 ? 0 : Math.PI) : side * Math.PI / 2, start = body[across];
    for (let tick = 0; tick < 192; tick += 1) stepPlayer(body, { forward: 1, yaw, crouch }, near(body.x, body.z, 1.2, body.y - 2.6, body.y + 3.6), { physics });
    tries.push({ from: side > 0 ? `+${across}` : `-${across}`, crouch, through: (body[across] - def.base.p[at]) * side < 0, moved: +Math.abs(body[across] - start).toFixed(2), y: +body.y.toFixed(2) });
  }
  return tries;
}

let broke = 0, refused = 0;
const failed = [];
for (const def of props.definitions) {
  if (def.trigger) { refused += 1; continue; }
  map.mapProps.reset();
  const pose = shooter(def);
  if (!pose) { failed.push(`${def.id}: nowhere to shoot it from`); continue; }
  const closed = walks.includes(def.id) ? walk(def) : null;
  // A map in the list has the CS guns by its id.
  const loadout = createPracticeRange({ ...map, id: 'local-csgo-mirage' });
  let shots = 0;
  const damage = weaponFor(loadout, loadout.weapon).damage;
  while (stands(def.id) && shots < 40) {
    loadout.shot = false;
    for (let tick = 0; tick < 128 && !loadout.shot; tick += 1) stepPracticeRange(loadout, pose, { fire: tick === 40, firePressed: tick === 40 }, false, { playerInvulnerable: true });
    if (!loadout.shot) break;
    shots += 1;
  }
  const open = !near(...[def.base.p[0], def.base.p[2]], Math.max(def.bounds.max[0], def.bounds.max[2]), def.base.p[1] - def.bounds.max[1], def.base.p[1] + def.bounds.max[1])
    .some(box => box.propId === def.id);
  if (stands(def.id) || !open) { failed.push(`${def.id}: ${shots} shots of ${damage} at ${def.hp} health, ${stands(def.id) ? 'still there' : 'still solid'}`); continue; }
  broke += 1;
  if (!closed) continue;
  const opened = walk(def);
  const show = tries => tries.map(row => `\n    ${row.from}${row.crouch ? ' crouched' : ''}: ${row.through ? 'THROUGH' : 'stopped'}, ${row.moved} m, y ${row.y}`).join('');
  console.log(`${def.id} (${def.hp} health) broke after ${shots} shot(s) of ${damage}\n  walking into it whole:${show(closed)}\n  walking into it broken:${show(opened)}`);
  map.mapProps.reset();
  const again = walk(def);
  console.log(`  next round: ${stands(def.id) ? 'whole again' : 'STILL BROKEN'}, walking into it: ${again.some(row => row.through) ? 'THROUGH' : 'stopped from every side'}`);
}
console.log(`${broke} broke, ${refused} break only with another, ${failed.length} did not${failed.map(line => `\n  ${line}`).join('')}`);
process.exitCode = failed.length ? 1 : 0;
