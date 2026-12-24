// Renders white side-view silhouettes for the installed CS2 armory.
//
//   node tools/cs2/render-weapon-icons.mjs [--map de_mirage] [--maps-dir <maps>]
//                                          [--out assets/weapon-icons] [--slots 0,1,12]
//
// Each installed `source-armory/slot-<n>.glb` is read directly from the pack. Every mesh triangle
// is transformed into the model's local scene space, projected orthographically along the thin
// axis (the side view), rasterised into an even-odd coverage mask, and traced back into a compact
// white filled SVG path. The long axis is horizontal, muzzle/blade tip points right, and the
// grip/handle sits low. One `<slot>.svg` is written per armory slot with a 128x64 viewBox.
//
// Grenades are the exception: their packed meshes fuse the canister, fuse assembly and lever into
// shapes that do not read as a side profile. Their icons are drawn here instead, one distinct
// silhouette per type (HE, flashbang, smoke, molotov, incendiary, decoy), with even-odd cut-outs
// for pins, vents, labels and speaker grilles. No textures, materials or animation data are read.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameFiles, mapsFolder } from '../library-path.mjs';

const USAGE = `Usage: node tools/cs2/render-weapon-icons.mjs [options]

  --map <name>       Installed pack to read (default de_mirage)
  --maps-dir <dir>   Directory holding the installed packs, or a library with --map shared
                     (default: the app's maps folder, tools/library-path.mjs)
  --out <dir>        Output directory (default assets/weapon-icons in the app's game-files folder)
  --slots <list>     Only render these comma-separated slots, e.g. 0,1,12,74
  --help             Show this help

Reads each installed source-armory/slot-<n>.glb and writes a white side-view silhouette to
<out>/<slot>.svg in a 128x64 viewBox. Every armory slot is rendered. Grenades use a hand-drawn
silhouette selected by name, so they do not need a readable side profile in the GLB.`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const arg = process.argv[index];
  if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
  const next = process.argv[index + 1];
  if (next == null || next.startsWith('--')) args.set(arg, true);
  else { args.set(arg, next); index += 1; }
}
if (args.has('--help')) { console.log(USAGE); process.exit(0); }
const KNOWN_OPTIONS = new Set(['--map', '--maps-dir', '--out', '--slots']);
for (const key of args.keys()) if (!KNOWN_OPTIONS.has(key)) throw new Error(`Unknown option: ${key}`);

const mapsDir = path.resolve(args.get('--maps-dir') ?? process.env.VALORANT_SOURCE_MAPS ?? mapsFolder());
const mapName = args.get('--map') ?? 'de_mirage';
const outDir = path.resolve(args.get('--out') ?? gameFiles('assets/weapon-icons'));
const slotFilter = args.has('--slots')
  ? new Set(String(args.get('--slots')).split(',').map(value => {
    const slot = Number(value.trim());
    if (!Number.isInteger(slot)) throw new Error(`Invalid --slots value: ${value}`);
    return slot;
  }))
  : null;

const packRoot = path.join(mapsDir, mapName);
// The shared/ folder of a library has the same armory list as a map: --maps-dir <library> --map shared
const manifestFile = ['map-manifest.json', 'shared.json'].map(name => path.join(packRoot, name)).find((file, index) => index || fs.existsSync(file));
if (!fs.existsSync(manifestFile)) throw new Error(`No installed pack manifest: ${manifestFile}`);
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
if (!Array.isArray(manifest.armory)) throw new Error(`Manifest has no armory list: ${manifestFile}`);

const VIEW_WIDTH = 128;
const VIEW_HEIGHT = 64;
const OUTLINE_MARGIN_X = 6;
const OUTLINE_MARGIN_Y = 5;
const SUPERSAMPLE = 4;
const MASK_WIDTH = VIEW_WIDTH * SUPERSAMPLE;
const MASK_HEIGHT = VIEW_HEIGHT * SUPERSAMPLE;
const SIMPLIFY_TOLERANCE = 1.25; // in mask pixels (0.3125 viewBox units)
const TYPE_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function main() {
  fs.mkdirSync(outDir, { recursive: true });

  const written = [];
  const failures = [...slotFilter ?? []].filter(slot => !manifest.armory.some(entry => entry.slot === slot && entry.file)).map(slot => ({ slot, message: 'not in this pack' }));
  for (const { slot, message } of failures) console.error(`FAILED slot ${slot}: ${message}`);
  for (const entry of manifest.armory) {
    if (!Number.isInteger(entry.slot) || !entry.file) continue;
    if (slotFilter && !slotFilter.has(entry.slot)) continue;
    const name = entry.name ?? `Slot ${entry.slot}`;
    const kind = weaponKind(name);
    const grenade = grenadeType(name);
    try {
      let outline;
      if (grenade) {
        // The packed grenades fuse body, fuse and lever into one mesh; draw a clean profile.
        const rings = grenadeRings(grenade);
        outline = { rings, points: rings.flat(), triangles: 0, drawn: grenade };
      } else {
        const modelFile = path.join(packRoot, entry.file);
        if (!fs.existsSync(modelFile)) throw new Error(`model is missing: ${modelFile}`);
        outline = sideOutline(modelFile);
      }
      const svg = svgFor(outline);
      const target = path.join(outDir, `${entry.slot}.svg`);
      fs.writeFileSync(`${target}.staging`, svg);
      fs.renameSync(`${target}.staging`, target);
      const bytes = Buffer.byteLength(svg);
      written.push({ slot: entry.slot, name, kind, bytes, triangles: outline.triangles, points: outline.points.length, loops: outline.rings.length, drawn: outline.drawn ?? null });
      const shape = outline.drawn
        ? `drawn ${outline.drawn}`.padEnd(23)
        : `${String(outline.triangles).padStart(6)} tri ${String(outline.points.length).padStart(4)} pts ` +
          `${String(outline.rings.length).padStart(2)} loops`;
      console.log(`${String(entry.slot).padStart(2)} ${name.padEnd(22)} ${kind.padEnd(8)} ` +
        `${shape} ${String(bytes).padStart(7)} B  ${path.relative(root, target)}`);
    } catch (error) {
      failures.push({ slot: entry.slot, name, message: error.message });
      console.error(`FAILED slot ${entry.slot} (${name}): ${error.message}`);
    }
  }

  const totalBytes = written.reduce((sum, item) => sum + item.bytes, 0);
  const count = (value, one, many) => `${value} ${value === 1 ? one : many}`;
  const summary = [
    count(written.filter(item => item.kind === 'gun').length, 'gun', 'guns'),
    count(written.filter(item => item.kind === 'knife').length, 'knife', 'knives'),
    count(written.filter(item => item.kind === 'grenade').length, 'grenade', 'grenades'),
  ].join(', ');
  const expected = manifest.armory.filter(entry => Number.isInteger(entry.slot) && entry.file &&
    (!slotFilter || slotFilter.has(entry.slot))).length;
  console.log(`\n${written.length}/${expected} SVGs (${summary}) written to ` +
    `${path.relative(root, outDir)} (${totalBytes} bytes)`);
  if (failures.length) {
    console.error(`${failures.length} failed: ${failures.map(item => item.slot).join(', ')}`);
    process.exitCode = 1;
  }
}

/** Classifies the installed display name; used only for the run summary. */
function weaponKind(name) {
  const text = String(name);
  if (grenadeType(name)) return 'grenade';
  return /knife|karambit|bayonet|daggers/i.test(text) ? 'knife' : 'gun';
}

/** Returns the drawn grenade profile for a display name, or null when it is not a grenade. */
function grenadeType(name) {
  const text = String(name);
  if (/flashbang/i.test(text)) return 'flashbang';
  if (/smoke/i.test(text)) return 'smoke';
  if (/molotov/i.test(text)) return 'molotov';
  if (/incendiary/i.test(text)) return 'incendiary';
  if (/decoy/i.test(text)) return 'decoy';
  return /(^|\b)he(\b| )|grenade/i.test(text) ? 'he' : null;
}

/**
 * Draws the six grenade silhouettes inside the 128x64 viewBox. Every body is white; holes use the
 * second and later rings of an even-odd path. Coordinates are authored directly, not extracted,
 * because a fused GLB cannot provide separate lever, pin and vent shapes cleanly.
 */
function grenadeRings(type) {
  switch (type) {
    case 'he':
      return [
        ellipseRing(58, 40, 20, 17),
        roundedRectRing(58, 22.5, 18, 9, 3),
        [[52, 18], [55, 12], [73, 8], [84, 10], [84, 13], [73, 12], [57, 20]],
        ...pinRings(90, 11, 5, 2.5),
        [[82, 10], [86, 10], [86, 12.5], [82, 12.5]],
        roundedRectRing(48, 42, 2.5, 10, 1.2),
        roundedRectRing(58, 42, 2.5, 11, 1.2),
        roundedRectRing(68, 42, 2.5, 10, 1.2),
      ];
    case 'flashbang':
      return [
        roundedRectRing(64, 36, 26, 38, 10),
        roundedRectRing(64, 16, 20, 8, 2.5),
        [[53, 15], [55, 8], [74, 6], [80, 8], [80, 11], [74, 9], [57, 17]],
        ...pinRings(88, 9, 4.5, 2),
        [[80, 7.5], [85, 7.5], [85, 10], [80, 10]],
        circleRing(59, 28, 2), circleRing(69, 28, 2),
        circleRing(59, 37, 2), circleRing(69, 37, 2),
        circleRing(59, 46, 2), circleRing(69, 46, 2),
      ];
    case 'smoke':
      return [
        roundedRectRing(64, 38, 52, 34, 9),
        roundedRectRing(64, 20, 34, 9, 3),
        [[49, 18], [52, 10], [70, 8], [79, 10], [79, 13], [70, 11], [54, 19]],
        ...pinRings(86, 12, 4.5, 2),
        [[79, 10.5], [84, 10.5], [84, 13], [79, 13]],
        roundedRectRing(50, 38, 4, 16, 2),
        roundedRectRing(64, 38, 4, 16, 2),
        roundedRectRing(78, 38, 4, 16, 2),
      ];
    case 'molotov':
      return [
        roundedRectRing(63, 44, 36, 28, 7),
        roundedRectRing(63.5, 22, 11, 18, 4),
        [[58, 14], [57, 9], [60, 11], [61, 5], [64, 9], [67, 6], [67, 11], [70, 9], [69, 14]],
        roundedRectRing(63, 40.5, 26, 5, 1.5),
        circleRing(52, 52, 2),
      ];
    case 'incendiary':
      return [
        roundedRectRing(64, 42, 40, 28, 6),
        roundedRectRing(64, 28, 28, 8, 2.5),
        [[52, 26], [54, 19], [72, 17], [80, 19], [80, 22], [73, 21], [56, 27]],
        ...pinRings(88, 20, 5, 2.5),
        [[80, 19], [84, 19], [84, 21.5], [80, 21.5]],
        [[64, 33], [67, 37], [66, 40], [70, 42], [67, 44], [66, 50], [62, 45], [63, 41], [60, 38]],
      ];
    case 'decoy':
      return [
        roundedRectRing(62, 38, 42, 32, 4),
        [[50, 22], [52, 14], [72, 14], [74, 22]],
        roundedRectRing(62, 16, 10, 3, 1.5),
        [[78, 22], [80, 21], [91, 4], [92.5, 5], [81, 22]],
        circleRing(92.5, 3.5, 2.5),
        roundedRectRing(52, 33, 14, 11, 2),
        circleRing(48, 46, 2.5),
        circleRing(57, 46, 2.5),
        roundedRectRing(70, 38, 3, 12, 1.5),
        roundedRectRing(75, 38, 3, 12, 1.5),
        roundedRectRing(80, 38, 3, 12, 1.5),
      ];
    default:
      throw new Error(`No drawn grenade profile for ${type}`);
  }
}

function circleRing(cx, cy, radius, segments = 28) {
  return ellipseRing(cx, cy, radius, radius, segments);
}

function ellipseRing(cx, cy, rx, ry, segments = 28) {
  const points = [];
  for (let index = 0; index < segments; index += 1) {
    const angle = (Math.PI * 2 * index) / segments;
    points.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
  }
  return points;
}

/** Closed rounded-rectangle polygon; radius is clamped to half the shorter side. */
function roundedRectRing(cx, cy, width, height, radius, segments = 4) {
  const x = cx - width / 2;
  const y = cy - height / 2;
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const corners = [
    [x + width - r, y + r, -Math.PI / 2, 0],
    [x + width - r, y + height - r, 0, Math.PI / 2],
    [x + r, y + height - r, Math.PI / 2, Math.PI],
    [x + r, y + r, Math.PI, Math.PI * 1.5],
  ];
  const points = [];
  for (const [cornerX, cornerY, start, end] of corners) {
    for (let index = 0; index <= segments; index += 1) {
      const angle = start + (end - start) * (index / segments);
      points.push([cornerX + Math.cos(angle) * r, cornerY + Math.sin(angle) * r]);
    }
  }
  return points;
}

/** Outer and inner rings for a hanging pull-pin. */
function pinRings(cx, cy, outerRadius, innerRadius) {
  return [circleRing(cx, cy, outerRadius), circleRing(cx, cy, innerRadius)];
}

/**
 * Reads a GLB, projects its triangles onto the side plane and returns a 2D silhouette.
 * Muzzle models use the muzzle-to-grip direction as the long axis and glTF's Y as up; melee and
 * grenade models use their two largest extents. The thinnest axis is the view axis. The mask is
 * traced back into viewBox-space contour loops.
 */
function sideOutline(file) {
  const glb = readGlb(file);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const sum = [0, 0, 0];
  let vertices = 0;
  let triangles = 0;

  sceneMeshes(glb, (node, primitive, world) => {
    const position = readAccessor(glb, primitive.attributes.POSITION);
    for (let index = 0; index < position.count; index += 1) {
      const point = transformPoint(world, position.get(index, 0), position.get(index, 1), position.get(index, 2));
      for (let axis = 0; axis < 3; axis += 1) {
        if (point[axis] < min[axis]) min[axis] = point[axis];
        if (point[axis] > max[axis]) max[axis] = point[axis];
        sum[axis] += point[axis];
      }
      vertices += 1;
    }
    if (primitive.indices == null) triangles += Math.floor(position.count / 3);
    else triangles += Math.floor(readAccessor(glb, primitive.indices).count / 3);
  });
  const { muzzle, hand } = findAnchors(glb);

  if (!Number.isFinite(min[0]) || !Number.isFinite(max[0])) throw new Error('model has no mesh vertices');
  const extents = [0, 1, 2].map(axis => max[axis] - min[axis]);
  let [longAxis, heightAxis, depthAxis] = [0, 1, 2].sort((a, b) => extents[b] - extents[a] || a - b);
  if (!(extents[longAxis] > 0) || !(extents[heightAxis] > 0)) throw new Error('model is flat');

  // A muzzle node is a stronger orientation hint than the bounding box. Dual-wield models spread
  // their two guns sideways, which can make X the longest extent even though the barrels run along
  // Z; the muzzle-to-grip vector identifies the true barrel axis, and glTF's world up axis is Y.
  if (muzzle) {
    const anchor = hand ?? [0, 0, 0];
    const direction = [0, 1, 2].map(axis => muzzle[axis] - anchor[axis]);
    const magnitudes = direction.map(Math.abs);
    longAxis = magnitudes.indexOf(Math.max(...magnitudes));
    if (longAxis !== 1) {
      heightAxis = 1;
    } else {
      heightAxis = extents[0] >= extents[2] ? 0 : 2;
    }
    depthAxis = [0, 1, 2].find(axis => axis !== longAxis && axis !== heightAxis);
  }
  if (!(extents[longAxis] > 0) || !(extents[heightAxis] > 0)) throw new Error('model is flat');

  // Put the muzzle/blade tip on the right. Firearms name a Muzzle node; knives are thin at the
  // tip, so compare the depth occupied by the two ends of the long axis.
  let horizontal = 1;
  if (muzzle) {
    horizontal = muzzle[longAxis] >= (min[longAxis] + max[longAxis]) / 2 ? 1 : -1;
  } else {
    const lowThickness = endThickness(glb, longAxis, depthAxis, min[longAxis], max[longAxis], true);
    const highThickness = endThickness(glb, longAxis, depthAxis, min[longAxis], max[longAxis], false);
    horizontal = lowThickness <= highThickness ? -1 : 1;
  }

  // Keep the grip/handle at the bottom. glTF's world up axis is Y and every CS2 held model is
  // authored Y-up, so muzzle models need no additional flip. Knives have no muzzle and are oriented
  // by which end carries the handle; grenades put their heavier mass at the bottom.
  let vertical = 1;
  if (!muzzle) {
    const middle = (min[heightAxis] + max[heightAxis]) / 2;
    const centroid = vertices ? sum[heightAxis] / vertices : middle;
    vertical = centroid > middle ? -1 : 1;
  }

  const rawMinX = Math.min(min[longAxis] * horizontal, max[longAxis] * horizontal);
  const rawMaxX = Math.max(min[longAxis] * horizontal, max[longAxis] * horizontal);
  const rawMinY = Math.min(min[heightAxis] * vertical, max[heightAxis] * vertical);
  const rawMaxY = Math.max(min[heightAxis] * vertical, max[heightAxis] * vertical);
  const width = rawMaxX - rawMinX || 1;
  const height = rawMaxY - rawMinY || 1;
  const scale = Math.min((VIEW_WIDTH - OUTLINE_MARGIN_X * 2) / width,
    (VIEW_HEIGHT - OUTLINE_MARGIN_Y * 2) / height);
  const offsetX = (VIEW_WIDTH - width * scale) / 2;
  const offsetY = (VIEW_HEIGHT - height * scale) / 2;
  const toMaskX = raw => (offsetX + (raw - rawMinX) * scale) * SUPERSAMPLE;
  const toMaskY = raw => (offsetY + (rawMaxY - raw) * scale) * SUPERSAMPLE;

  const mask = new Uint8Array(MASK_WIDTH * MASK_HEIGHT);
  sceneMeshes(glb, (node, primitive, world) => {
    forEachTriangle(glb, primitive, world, (ax, ay, az, bx, by, bz, cx, cy, cz) => {
      fillTriangle(mask,
        toMaskX(project(ax, ay, az, longAxis) * horizontal),
        toMaskY(project(ax, ay, az, heightAxis) * vertical),
        toMaskX(project(bx, by, bz, longAxis) * horizontal),
        toMaskY(project(bx, by, bz, heightAxis) * vertical),
        toMaskX(project(cx, cy, cz, longAxis) * horizontal),
        toMaskY(project(cx, cy, cz, heightAxis) * vertical));
    });
  });

  const rings = traceMask(mask).map(loop => simplifyRing(loop, SIMPLIFY_TOLERANCE))
    .filter(loop => loop.length >= 3)
    .map(loop => loop.map(([x, y]) => [round(x / SUPERSAMPLE), round(y / SUPERSAMPLE)]))
    .sort((a, b) => ringArea(b) - ringArea(a));
  const points = rings.flat();
  if (!points.length) throw new Error('projection produced an empty silhouette');
  return { rings, points, triangles };
}

function project(x, y, z, axis) {
  return axis === 0 ? x : axis === 1 ? y : z;
}

function endThickness(glb, longAxis, depthAxis, low, high, lowEnd) {
  const span = high - low;
  const cut = lowEnd ? low + span * 0.15 : high - span * 0.15;
  let min = Infinity;
  let max = -Infinity;
  sceneMeshes(glb, (node, primitive, world) => {
    const position = readAccessor(glb, primitive.attributes.POSITION);
    for (let index = 0; index < position.count; index += 1) {
      const point = transformPoint(world, position.get(index, 0), position.get(index, 1), position.get(index, 2));
      if (lowEnd ? point[longAxis] > cut : point[longAxis] < cut) continue;
      min = Math.min(min, point[depthAxis]);
      max = Math.max(max, point[depthAxis]);
    }
  });
  return max - min;
}

/** Fills one projected triangle in the coverage mask (pixel centres, all edges inclusive). */
function fillTriangle(mask, ax, ay, bx, by, cx, cy) {
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (!Number.isFinite(area) || Math.abs(area) < 1e-9) return;
  const positive = area > 0;
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
  const maxX = Math.min(MASK_WIDTH - 1, Math.ceil(Math.max(ax, bx, cx)) - 1);
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
  const maxY = Math.min(MASK_HEIGHT - 1, Math.ceil(Math.max(ay, by, cy)) - 1);
  for (let y = minY; y <= maxY; y += 1) {
    const py = y + 0.5;
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5;
      const e0 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
      const e1 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
      const e2 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      const inside = positive
        ? e0 >= 0 && e1 >= 0 && e2 >= 0
        : e0 <= 0 && e1 <= 0 && e2 <= 0;
      if (inside) mask[y * MASK_WIDTH + x] = 1;
    }
  }
}

/** Traces the binary mask's pixel-boundary edges into closed rings of mask-space points. */
function traceMask(mask) {
  const outgoing = new Map();
  const addEdge = (x0, y0, x1, y1) => {
    const from = y0 * (MASK_WIDTH + 1) + x0;
    const to = y1 * (MASK_WIDTH + 1) + x1;
    let list = outgoing.get(from);
    if (!list) outgoing.set(from, list = []);
    list.push({ from, to, used: false });
  };
  const filled = (x, y) => mask[y * MASK_WIDTH + x] === 1;

  for (let y = 0; y < MASK_HEIGHT; y += 1) {
    for (let x = 0; x < MASK_WIDTH; x += 1) {
      if (!filled(x, y)) continue;
      if (y === 0 || !filled(x, y - 1)) addEdge(x, y, x + 1, y);
      if (x === MASK_WIDTH - 1 || !filled(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      if (y === MASK_HEIGHT - 1 || !filled(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      if (x === 0 || !filled(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }

  const pointAt = id => [id % (MASK_WIDTH + 1), Math.floor(id / (MASK_WIDTH + 1))];
  const loops = [];
  for (const list of outgoing.values()) {
    for (const seed of list) {
      if (seed.used) continue;
      const start = seed.from;
      const points = [];
      let edge = seed;
      let guard = 0;
      while (true) {
        edge.used = true;
        points.push(pointAt(edge.from));
        if (edge.to === start) break;
        const nextList = outgoing.get(edge.to);
        const next = nextList && nextList.find(candidate => !candidate.used);
        if (!next) { points.length = 0; break; }
        edge = next;
        guard += 1;
        if (guard > MASK_WIDTH * MASK_HEIGHT * 4) throw new Error('contour tracing did not close');
      }
      if (points.length >= 3) loops.push(points);
    }
  }
  return loops;
}

/** Rotates a ring to its leftmost point, then Douglas-Peucker-simplifies the closed polyline. */
function simplifyRing(points, tolerance) {
  let start = 0;
  for (let index = 1; index < points.length; index += 1) {
    const [x, y] = points[index];
    const [sx, sy] = points[start];
    if (x < sx || (x === sx && y < sy)) start = index;
  }
  const ring = points.slice(start).concat(points.slice(0, start));
  ring.push(ring[0]);
  const simplified = simplifyPolyline(ring, tolerance);
  if (simplified.length > 1) {
    const first = simplified[0];
    const last = simplified[simplified.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) simplified.pop();
  }
  return simplified;
}

/** Iterative Douglas-Peucker over an open polyline. */
function simplifyPolyline(points, tolerance) {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const [x1, y1] = points[first];
    const [x2, y2] = points[last];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    let farthest = -1;
    let farthestIndex = -1;
    for (let index = first + 1; index < last; index += 1) {
      const [x, y] = points[index];
      const distance = length === 0
        ? Math.hypot(x - x1, y - y1)
        : Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / length;
      if (distance > farthest) { farthest = distance; farthestIndex = index; }
    }
    if (farthest > tolerance && farthestIndex > 0) {
      keep[farthestIndex] = 1;
      stack.push([first, farthestIndex], [farthestIndex, last]);
    }
  }
  return points.filter((point, index) => keep[index] === 1);
}

function ringArea(ring) {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const [x1, y1] = ring[index];
    const [x2, y2] = ring[(index + 1) % ring.length];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function svgFor(outline) {
  // Each ring is its own closed subpath. `fill-rule="evenodd"` turns inner rings (trigger guards,
  // knife holes, grenade pins) into cut-outs instead of filled discs.
  const path = outline.rings.map(ring => ring.map(([x, y], index) =>
    `${index ? 'L' : 'M'}${formatNumber(x)} ${formatNumber(y)}`).join(' ') + 'Z').join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}" width="${VIEW_WIDTH}" height="${VIEW_HEIGHT}"><path d="${path}" fill="#fff" fill-rule="evenodd"/></svg>\n`;
}

// The path is one subpath per contour; joins need a `Z` after every ring, not only the last.
function formatNumber(value) {
  const rounded = round(value);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** Walks every scene-reachable mesh primitive with its accumulated world matrix. */
function sceneMeshes(glb, visit) {
  const roots = glb.doc.scenes?.[glb.doc.scene ?? 0]?.nodes ?? [];
  const step = (nodeIndex, parent) => {
    const node = glb.doc.nodes[nodeIndex];
    if (!node) return;
    const world = multiply(parent, localMatrix(node));
    if (node.mesh != null && !/holster/i.test(node.name ?? '')) {
      // The Dual Berettas pack carries an `eholster` attachment; it is not part of the weapon
      // silhouette and would otherwise cover the pistol profile with a large block.
      const mesh = glb.doc.meshes[node.mesh];
      for (const primitive of mesh?.primitives ?? []) {
        if (primitive.mode != null && primitive.mode !== 4) continue;
        visit(node, primitive, world);
      }
    }
    for (const child of node.children ?? []) step(child, world);
  };
  for (const rootIndex of roots) step(rootIndex, identity());
}

/** Returns the world-space muzzle and right-hand grip positions, when the model names them. */
function findAnchors(glb) {
  let muzzle = null;
  let hand = null;
  const roots = glb.doc.scenes?.[glb.doc.scene ?? 0]?.nodes ?? [];
  const step = (nodeIndex, parent) => {
    const node = glb.doc.nodes[nodeIndex];
    if (!node) return;
    const world = multiply(parent, localMatrix(node));
    const point = [world[12], world[13], world[14]];
    if (/muzzle/i.test(node.name ?? '')) muzzle ??= point;
    if (/ag1_hand_r/i.test(node.name ?? '')) hand ??= point;
    for (const child of node.children ?? []) step(child, world);
  };
  for (const rootIndex of roots) step(rootIndex, identity());
  return { muzzle, hand };
}

function forEachTriangle(glb, primitive, world, emit) {
  const position = readAccessor(glb, primitive.attributes.POSITION);
  const indices = primitive.indices == null ? null : readAccessor(glb, primitive.indices);
  const vertex = index => transformPoint(world, position.get(index, 0), position.get(index, 1), position.get(index, 2));
  if (indices) {
    for (let index = 0; index + 2 < indices.count; index += 3) {
      const a = vertex(indices.get(index, 0));
      const b = vertex(indices.get(index + 1, 0));
      const c = vertex(indices.get(index + 2, 0));
      emit(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    }
  } else {
    for (let index = 0; index + 2 < position.count; index += 3) {
      const a = vertex(index);
      const b = vertex(index + 1);
      const c = vertex(index + 2);
      emit(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    }
  }
}

function readGlb(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.toString('utf8', 0, 4) !== 'glTF') throw new Error(`Not a GLB: ${file}`);
  if (bytes.readUInt32LE(4) !== 2) throw new Error(`Not a GLB v2: ${file}`);
  const jsonLength = bytes.readUInt32LE(12);
  const jsonEnd = 20 + jsonLength;
  if (bytes.toString('utf8', jsonEnd + 4, jsonEnd + 8) !== 'BIN\0') throw new Error(`GLB has no binary chunk: ${file}`);
  const doc = JSON.parse(bytes.toString('utf8', 20, jsonEnd).replace(/\0+$/, ''));
  if (!doc.buffers?.length || !doc.bufferViews) throw new Error(`GLB has no binary chunk: ${file}`);
  const binOffset = jsonEnd + 8;
  const bin = bytes.subarray(binOffset, binOffset + (doc.buffers[0].byteLength ?? bytes.length - binOffset));
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  return { doc, view };
}

const ACCESSOR_TYPES = {
  5120: { size: 1, get: (view, offset) => view.getInt8(offset) },
  5121: { size: 1, get: (view, offset) => view.getUint8(offset) },
  5122: { size: 2, get: (view, offset) => view.getInt16(offset, true) },
  5123: { size: 2, get: (view, offset) => view.getUint16(offset, true) },
  5125: { size: 4, get: (view, offset) => view.getUint32(offset, true) },
  5126: { size: 4, get: (view, offset) => view.getFloat32(offset, true) },
};

/** Returns a small accessor reader with `get(item, component)`; only GLB positions/indices need it. */
function readAccessor(glb, accessorIndex) {
  const accessor = glb.doc.accessors?.[accessorIndex];
  if (!accessor) throw new Error(`Missing accessor ${accessorIndex}`);
  const components = TYPE_COMPONENTS[accessor.type];
  const component = ACCESSOR_TYPES[accessor.componentType];
  if (!components || !component) throw new Error(`Unsupported accessor ${accessorIndex}`);
  if (accessor.sparse) throw new Error(`Sparse accessors are not supported (accessor ${accessorIndex})`);
  const bufferView = glb.doc.bufferViews[accessor.bufferView];
  if (!bufferView) throw new Error(`Accessor ${accessorIndex} has no bufferView`);
  const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bufferView.byteStride ?? components * component.size;
  return {
    count: accessor.count,
    get(item, part) {
      return component.get(glb.view, base + item * stride + part * component.size);
    },
  };
}

function transformPoint(matrix, x, y, z) {
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ];
}

function identity() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Column-major glTF local matrix from TRS or an explicit matrix. */
function localMatrix(node) {
  if (node.matrix) return node.matrix;
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      for (let index = 0; index < 4; index += 1) out[column * 4 + row] += a[index * 4 + row] * b[column * 4 + index];
    }
  }
  return out;
}

main();
