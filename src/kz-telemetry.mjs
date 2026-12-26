// Helpers for the movement read-outs: the longest jumps saved per map, the landing line and the speed sparkline.

import { HULL_EDGE_BONUS } from './kz-jumpstats.mjs';

const DEFAULT_SPARKLINE_SAMPLES = 96;
const BEST_KEY = /^(KZT|VNL|BHOP|SURF):(LJ|BH|MBH|WJ|JB|LAJ)$/;
// Records from before the two jump trackers became one: one number per kind, centre to centre, in whatever movement was on.
// They become KZTimer records with the hull width a jumpstat counts. The old tracker also counted drops from a height as
// jumps, so longer ones than anybody lands on the level are not records. Its edgebug distances are no jump type at all.
const OLD_KINDS = Object.freeze({ LJ: ['KZT:LJ', 300], BHOP: ['KZT:BH', 380], JB: ['KZT:JB', 380] });

/** The stored records as { mapId: { 'KZT:LJ': units } }, without anything that is not one. */
export function parseJumpPbs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [mapId, entry] of Object.entries(raw)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(mapId) || !entry || typeof entry !== 'object') continue;
    const clean = {};
    for (const [key, value] of Object.entries(entry)) {
      if (BEST_KEY.test(key) && Number.isFinite(value) && value > 0 && value < 2000) clean[key] = value;
    }
    for (const [kind, [key, limit]] of Object.entries(OLD_KINDS)) {
      const distance = Number.isFinite(entry[kind]) && entry[kind] > 0 ? entry[kind] + HULL_EDGE_BONUS : 0;
      if (distance && distance <= limit) clean[key] ??= distance;
    }
    if (Object.keys(clean).length) out[mapId] = clean;
  }
  return out;
}

/** A map's records, which the jump tracker reads and raises itself. */
export const jumpBests = (store, mapId) => store[mapId] ??= {};

/** The best jump of each kind over all movement presets, for the map page: { LJ, BHOP, JB } in whole units. */
export function jumpRecord(store, mapId) {
  const result = {};
  for (const [key, distance] of Object.entries(store[mapId] ?? {})) {
    const type = key.slice(key.indexOf(':') + 1);
    const kind = type === 'LJ' || type === 'JB' ? type : type === 'LAJ' ? null : 'BHOP';
    if (kind) result[kind] = Math.max(result[kind] ?? 0, Math.round(distance));
  }
  return result;
}

/** The two lines shown under the crosshair after a jump lands. */
export function formatJumpStats(js) {
  return {
    headline: `${js.type} ${js.distance.toFixed(1)} u`,
    detail: `PRE ${Math.round(js.pre)} · PEAK ${Math.round(js.max)} · ${Math.round(js.sync)}% SYNC · ${js.strafes.length} STR`,
    isNewPb: js.isPB,
  };
}

/** Zero-GC ring buffer for the live velocity sparkline HUD. */
export function createSpeedSparkline(capacity = DEFAULT_SPARKLINE_SAMPLES) {
  const size = Math.max(8, Math.floor(capacity));
  return {
    values: new Float32Array(size),
    head: 0,
    count: 0,
    capacity: size,
  };
}

export function resetSpeedSparkline(buf) {
  if (!buf) return;
  buf.values.fill(0);
  buf.head = 0;
  buf.count = 0;
}

export function pushSpeedSparkline(buf, unitsSpeed) {
  if (!buf) return;
  const v = Number.isFinite(unitsSpeed) && unitsSpeed > 0 ? unitsSpeed : 0;
  buf.values[buf.head] = v;
  buf.head = (buf.head + 1) % buf.capacity;
  if (buf.count < buf.capacity) buf.count += 1;
}

/** Draws the velocity curve onto a small 2D canvas without allocating arrays. */
export function drawSpeedSparkline(ctx, buf, width, height, { refSpeed = 250, peakFloor = 340 } = {}) {
  if (!ctx || !buf || width <= 0 || height <= 0) return;
  ctx.clearRect(0, 0, width, height);
  const pad = 2;
  const plotH = Math.max(4, height - pad * 2);
  let maxVal = peakFloor;
  for (let i = 0; i < buf.count; i += 1) {
    const idx = (buf.head - buf.count + i + buf.capacity) % buf.capacity;
    if (buf.values[idx] > maxVal) maxVal = buf.values[idx];
  }
  const scaleMax = maxVal * 1.08;
  // Reference 250 u/s knife-run line
  const refY = pad + plotH * (1 - refSpeed / scaleMax);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(0, refY);
  ctx.lineTo(width, refY);
  ctx.stroke();
  ctx.setLineDash([]);
  if (buf.count < 2) return;
  const stepX = width / Math.max(1, buf.capacity - 1);
  const startOffset = buf.capacity - buf.count;
  ctx.beginPath();
  for (let i = 0; i < buf.count; i += 1) {
    const idx = (buf.head - buf.count + i + buf.capacity) % buf.capacity;
    const x = (startOffset + i) * stepX;
    const y = pad + plotH * (1 - buf.values[idx] / scaleMax);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  const latestIdx = (buf.head - 1 + buf.capacity) % buf.capacity;
  const latest = buf.values[latestIdx];
  // It lies on the picture without a box, so it has a thin dark edge like the numbers above it.
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();
  const color = latest >= 300 ? '#7dff8a' : latest >= 252 ? '#5ce8d2' : latest >= 200 ? '#ffe27a' : '#e9ebee';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}
