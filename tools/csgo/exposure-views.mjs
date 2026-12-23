// Works out for exposure.py what the game's auto exposure aims for in every place and direction of a CS:GO map: casts rays from
// each place at the map's triangles with their baked light, and asks each view how bright its bright side is.
// usage: node exposure-views.mjs <job folder>   (scene.json and *.bin in, targets.bin out: a float per place, pitch and yaw)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { exposureFor } from './bright-side.mjs';

// Somebody may be playing: a few threads, and exposure.py is run at a low priority.
const THREADS = Math.min(4, Math.max(1, os.availableParallelism() - 4));
const folder = isMainThread ? process.argv[2] : workerData.folder, job = JSON.parse(fs.readFileSync(path.join(folder, 'scene.json'), 'utf8'));
const shared = data => { const held = new data.constructor(new SharedArrayBuffer(data.byteLength)); held.set(data); return held; };
const load = (name, Type) => { const bytes = fs.readFileSync(path.join(folder, `${name}.bin`)); return new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT); };
const read = (name, Type) => isMainThread ? shared(load(name, Type)) : workerData.arrays[name];
const corners = read('corners', Float32Array), owner = read('owner', Int32Array), plain = read('plain', Float32Array), kind = read('kind', Uint8Array);
const faceMap = read('faces', Float64Array), light = read('light', Float32Array), eyes = read('eyes', Float32Array), sky = read('sky', Float32Array);
const count = owner.length;

// ── A tree of boxes over the triangles ──
function plant() {
  const order = Uint32Array.from({ length: count }, (_, i) => i), mid = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) mid[i * 3 + a] = (corners[i * 9 + a] + corners[i * 9 + 3 + a] + corners[i * 9 + 6 + a]) / 3;
  const LEAF = 4, box = [], links = [], split = [];
  function build(from, to) {
    const node = links.length;
    links.push([0, 0]);
    split.push(0);
    const low = [1e9, 1e9, 1e9], high = [-1e9, -1e9, -1e9], small = [1e9, 1e9, 1e9], large = [-1e9, -1e9, -1e9];
    for (let k = from; k < to; k++) for (let a = 0; a < 3; a++) {
      const i = order[k];
      for (let c = 0; c < 3; c++) { const v = corners[i * 9 + c * 3 + a]; if (v < low[a]) low[a] = v; if (v > high[a]) high[a] = v; }
      const m = mid[i * 3 + a]; if (m < small[a]) small[a] = m; if (m > large[a]) large[a] = m;
    }
    box.push([...low, ...high]);
    const size = large.map((v, a) => v - small[a]), axis = size.indexOf(Math.max(...size));
    if (to - from <= LEAF || size[axis] < 1e-3) { links[node] = [-1 - from, to - from]; return node; }
    let cut = (small[axis] + large[axis]) / 2, i = from, j = to - 1;
    while (i <= j) { if (mid[order[i] * 3 + axis] < cut) i++; else { const t = order[i]; order[i] = order[j]; order[j--] = t; } }
    if (i === from || i === to) i = (from + to) >> 1;
    split[node] = axis;
    const left = build(from, i), right = build(i, to);
    links[node] = [left, right];
    return node;
  }
  build(0, count);
  return { order: shared(order), boxes: shared(Float32Array.from(box.flat())), link: shared(Int32Array.from(links.flat())), across: shared(Uint8Array.from(split)) };
}
const tree = isMainThread ? plant() : workerData.tree, { order, boxes, link, across } = tree, stack = new Int32Array(128);

const hit = { at: -1, t: 0 };
// `chance` lets a ray through half of what is cut out of its texture: leaves, fences, grates.
function cast(ox, oy, oz, dx, dy, dz, chance) {
  const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
  let best = 1e9, found = -1, top = 0;
  stack[top++] = 0;
  while (top) {
    const node = stack[--top], b = node * 6;
    let a = (boxes[b] - ox) * ix, c = (boxes[b + 3] - ox) * ix, near = a < c ? a : c, far = a < c ? c : a;
    a = (boxes[b + 1] - oy) * iy; c = (boxes[b + 4] - oy) * iy;
    if (a > c) { const t = a; a = c; c = t; }
    if (a > near) near = a; if (c < far) far = c;
    a = (boxes[b + 2] - oz) * iz; c = (boxes[b + 5] - oz) * iz;
    if (a > c) { const t = a; a = c; c = t; }
    if (a > near) near = a; if (c < far) far = c;
    if (far < near || far < 0 || near > best) continue;
    const first = link[node * 2], second = link[node * 2 + 1];
    if (first >= 0) {
      // The near side first: what it hits rules most of the far side out.
      const ahead = across[node] === 0 ? dx > 0 : across[node] === 1 ? dy > 0 : dz > 0;
      stack[top++] = ahead ? second : first;
      stack[top++] = ahead ? first : second;
      continue;
    }
    for (let k = -1 - first; k < -1 - first + second; k++) {
      const i = order[k], o = i * 9;
      const e1x = corners[o + 3] - corners[o], e1y = corners[o + 4] - corners[o + 1], e1z = corners[o + 5] - corners[o + 2];
      const e2x = corners[o + 6] - corners[o], e2y = corners[o + 7] - corners[o + 1], e2z = corners[o + 8] - corners[o + 2];
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-9) continue;
      const inv = 1 / det, sx = ox - corners[o], sy = oy - corners[o + 1], sz = oz - corners[o + 2], u = (sx * px + sy * py + sz * pz) * inv;
      if (u < -1e-4 || u > 1.0001) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < -1e-4 || u + v > 1.0001) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t < 0.5 || t >= best || (kind[i] === 2 && chance < 0.5)) continue;
      best = t; found = i;
    }
  }
  hit.at = found; hit.t = best;
}

/** The light a hit sends back at exposure 1; NaN for the sky. */
function level(i, x, y, z) {
  if (kind[i] === 1) return NaN;
  if (owner[i] < 0) return plain[i];
  const f = owner[i] * 12, wide = faceMap[f + 9], high = faceMap[f + 10];
  const s = Math.floor(faceMap[f] * x + faceMap[f + 1] * y + faceMap[f + 2] * z + faceMap[f + 3]);
  const t = Math.floor(faceMap[f + 4] * x + faceMap[f + 5] * y + faceMap[f + 6] * z + faceMap[f + 7]);
  return light[faceMap[f + 8] + Math.min(high - 1, Math.max(0, t)) * wide + Math.min(wide - 1, Math.max(0, s))] * faceMap[f + 11];
}

// ── The views ──
const { azimuths: AROUND, elevations: UP, yaws, pitches, bright, target, average, halfWide, halfHigh, camera, skySize: [skyWide, skyHigh] } = job;
const rays = [];
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const top = 85 * Math.PI / 180;
for (let e = 0; e < UP; e++) for (let a = 0; a < AROUND; a++) {
  const el = -top + 2 * top * (e + 0.5) / UP, az = a * 2 * Math.PI / AROUND;
  const d = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  const u = ((-az / (2 * Math.PI)) % 1 + 1) % 1, v = Math.acos(d[2]) / Math.PI;
  rays.push({ d, chance: random(), sky: sky[Math.min(skyHigh - 1, Math.floor(v * skyHigh)) * skyWide + Math.min(skyWide - 1, Math.floor(u * skyWide))] });
}
// Which rays a view holds, and how much of the picture each stands for. A yaw is a whole number of rays, so one list serves them all.
const views = pitches.map(pitch => {
  const list = [], cp = Math.cos(pitch), sp = Math.sin(pitch);
  rays.forEach(({ d }, i) => {
    const ahead = d[0] * cp + d[2] * sp, side = d[1], over = d[2] * cp - d[0] * sp;
    if (ahead <= 0 || Math.abs(side / ahead) > halfWide || Math.abs(over / ahead) > halfHigh) return;
    list.push([i % AROUND, Math.floor(i / AROUND), Math.hypot(d[0], d[1]) / ahead ** 3]);
  });
  return { list, sum: list.reduce((total, row) => total + row[2], 0) };
});
const levels = new Float64Array(rays.length), places = eyes.length / 3, out = isMainThread ? shared(new Float32Array(places * pitches.length * yaws).fill(NaN)) : workerData.out;
const began = Date.now(), turnOf = isMainThread ? 0 : workerData.turn;
const others = isMainThread ? Array.from({ length: THREADS - 1 }, (_, i) => new Worker(new URL(import.meta.url), { workerData: { folder, tree, out, turn: i + 1,
  arrays: { corners, owner, plain, kind, faces: faceMap, light, eyes, sky } } })) : [];
const ended = Promise.all(others.map(worker => new Promise((resolve, reject) => { worker.once('error', reject); worker.once('exit', code => code ? reject(new Error(`a worker ended with ${code}`)) : resolve()); })));
for (let p = turnOf; p < places; p += THREADS) {
  const [x, y, z] = eyes.subarray(p * 3, p * 3 + 3);
  let inside = 0;
  rays.forEach(({ d, chance, sky: open }, i) => {
    cast(x, y, z, d[0], d[1], d[2], chance);
    if (hit.at < 0 || hit.t < 6) inside++;
    let found = hit.at < 0 ? NaN : level(hit.at, x + d[0] * hit.t, y + d[1] * hit.t, z + d[2] * hit.t);
    if (Number.isNaN(found) && camera) {
      // Through the sky the game shows the small model of the surroundings, which stands elsewhere in the same map.
      const [cx, cy, cz, scale] = camera, sx = cx + x / scale, sy = cy + y / scale, sz = cz + z / scale;
      cast(sx, sy, sz, d[0], d[1], d[2], chance);
      if (hit.at >= 0) found = level(hit.at, sx + d[0] * hit.t, sy + d[1] * hit.t, sz + d[2] * hit.t);
    }
    levels[i] = Number.isNaN(found) ? open : found;
  });
  // Inside a wall or a crate there is nothing to look at.
  if (inside > rays.length * 0.3) continue;
  for (let v = 0; v < pitches.length; v++) for (let w = 0; w < yaws; w++) {
    const { list, sum } = views[v], turn = w * AROUND / yaws;
    const rows = list.map(([a, e, weight]) => [levels[e * AROUND + (a + turn) % AROUND], weight]).sort((a, b) => b[0] - a[0]);
    out[(p * pitches.length + v) * yaws + w] = exposureFor(rows, sum, { bright, target, average });
  }
}
if (isMainThread) {
  await ended;
  fs.writeFileSync(path.join(folder, 'targets.bin'), out);
  console.log(`${places} places against ${count} triangles in ${((Date.now() - began) / 1000).toFixed(1)} s`);
}
