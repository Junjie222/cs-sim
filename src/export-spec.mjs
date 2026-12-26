// What an export is made of, worked out before anything is drawn: its size, rate, range, layers, file names and the reason it
// cannot run. Pure functions, shared by the export page, the preview, the stills and the render itself.
import { HUD_PLACES, HUD_SIZES } from './clip-hud.mjs';
import { rangeSpan, loopSpan } from './film-marks.mjs';

export const EXPORT_FORMATS = Object.freeze({ mp4: 'MP4 video', png: 'PNG frames', prores: 'ProRes 422 HQ', dnxhr: 'DNxHR HQ', hevc: 'H.265 10-bit' });
/** Formats an installed ffmpeg makes (ffmpeg-export.cjs), and about how many bits each takes per pixel. */
export const FFMPEG_FORMATS = Object.freeze({ prores: 3.5, dnxhr: 3.5, hevc: 0.35 });
export const isFfmpeg = format => Object.hasOwn(FFMPEG_FORMATS, format);
export const EXPORT_RANGES = Object.freeze({ marks: 'In to out', film: 'Whole film', path: 'Camera path', loop: 'Loop' });
export const EXPORT_LAYERS = Object.freeze({
  plate: { label: 'Clean plate', about: 'The map without players or weapons' },
  matte: { label: 'Player matte', about: 'Players and their weapons white, the rest black' },
  depth: { label: 'Depth', about: 'Near is black, far is white' },
  normal: { label: 'Normals', about: 'Which way every surface faces, for relighting: red right, green up, blue towards the camera' },
});
export const STILL_SCALES = Object.freeze([1, 2, 3, 4]);
export const FPS_LIMITS = Object.freeze([1, 1000]);
export const SIZE_LIMITS = Object.freeze([64, 7680]);
/** The largest still. Its pixels are held in memory once as red, green and blue. */
const MAX_STILL_PIXELS = 76e6;
/** A still over this many pixels is drawn as several offset frames whose pixels are woven together. */
const MAX_STILL_DRAW = 16.6e6;
/** MP4 renders stream to disk up to this length (video.mjs). A folder of frames stops at a count instead. */
const MAX_VIDEO_SECONDS = 900;
const MAX_FRAMES = 200_000;

const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));
const number = (value, fallback, limits) => {
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : value;
  return Number.isFinite(n) && n > 0 ? clamp(n, limits) : fallback;
};
const even = value => Math.max(2, Math.round(value / 2) * 2);

/** The export page's own settings beside its first controls, with junk dropped. Off and plain until changed. */
export function normalizeExportMore(more) {
  const from = more && typeof more === 'object' ? more : {};
  return {
    format: Object.hasOwn(EXPORT_FORMATS, from.format) ? from.format : 'mp4',
    range: Object.hasOwn(EXPORT_RANGES, from.range) ? from.range : 'marks',
    fps: Math.round(number(from.fps, 60, FPS_LIMITS) * 1000) / 1000,
    width: even(number(from.width, 1920, SIZE_LIMITS)),
    height: even(number(from.height, 1080, SIZE_LIMITS)),
    layers: Object.keys(EXPORT_LAYERS).filter(id => Array.isArray(from.layers) && from.layers.includes(id)),
    depthFar: Math.round(number(from.depthFar, 60, [2, 400])),
    centerShutter: from.centerShutter === true,
    stillScale: STILL_SCALES.includes(from.stillScale) ? from.stillScale : 1,
    // How the speed, the held binds and the last jump are drawn over the picture (clip-hud.mjs).
    hudPlace: Object.hasOwn(HUD_PLACES, from.hudPlace) ? from.hudPlace : 'middle',
    hudSize: HUD_SIZES.includes(from.hudSize) ? from.hudSize : 1,
    hudPlain: from.hudPlain === true,
    hudJump: from.hudJump === true,
  };
}

/** Reads "1920x1080", "1920 1080" or "1920 by 1080" into an even size, or null. */
export function parseSize(text) {
  const match = /^\s*(\d{2,5})\s*(?:x|×|by|,|\s)\s*(\d{2,5})\s*$/i.exec(String(text));
  if (!match) return null;
  return { width: even(clamp(Number(match[1]), SIZE_LIMITS)), height: even(clamp(Number(match[2]), SIZE_LIMITS)) };
}
/** Reads a frame rate such as 60, 59.94 or 60000/1001, or null. */
export function parseFps(text) {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*(?:fps)?\s*$/i.exec(String(text));
  if (!match) return null;
  const fps = Number(match[1].replace(',', '.')) / (match[2] ? Number(match[2]) : 1);
  return fps >= FPS_LIMITS[0] && fps <= FPS_LIMITS[1] ? Math.round(fps * 1000) / 1000 : null;
}
/** The rate as a pair of whole numbers for a timing file: 59.94 is 60000/1001. */
export function fpsRatio(fps) {
  if (Number.isInteger(fps)) return [fps, 1];
  const ntsc = Math.round(fps) * 1000;
  if (Math.abs(ntsc / 1001 - fps) < 0.006) return [ntsc, 1001];
  return [Math.round(fps * 1000), 1000];
}

/**
 * The film seconds an export of a film ({ range, loop, camera: { keys } }) covers: the marks, the whole film, from the first to the last
 * camera key, or the loop.
 * `error` says why there is nothing to cover.
 */
export function exportSpan(choice, { range, loop, camera, duration }) {
  if (!(duration > 0)) return { start: 0, end: 0, error: 'Open a take first.' };
  if (choice === 'film') return { start: 0, end: duration };
  if (choice === 'path') {
    const keys = camera?.keys ?? [];
    if (keys.length < 2) return { start: 0, end: 0, error: 'The camera path needs two keys.' };
    return { start: Math.max(0, keys[0].t), end: Math.min(duration, keys.at(-1).t) };
  }
  if (choice === 'loop') {
    const span = loopSpan(loop, range, duration);
    return span ?? { start: 0, end: 0, error: 'Turn the loop on first.' };
  }
  return rangeSpan(range, duration);
}

/**
 * What the timeline marks as the part that will be rendered: { start, end, label } in film seconds, or null when there is nothing to
 * add to the marks. The marks themselves are only named while the export page is open.
 */
export function exportBand(choice, span, { open = false, speed = 1 } = {}) {
  if (span.error || !(span.end > span.start) || (choice === 'marks' && !open)) return null;
  return { start: span.start, end: span.end, label: `${EXPORT_RANGES[choice]} · ${((span.end - span.start) / speed).toFixed(2)} s` };
}

/** Roughly the bytes of a video an ffmpeg format makes. */
export const ffmpegBytes = (format, width, height, frames) => frames * width * height * FFMPEG_FORMATS[format] / 8;
export const frameCount = (seconds, fps) => Math.max(1, Math.ceil(seconds * fps - 1e-6));

/** A frame's file in a folder of frames: `frame_000001.png`, or `depth/depth_000001.png` for a layer. Counted from 1. */
export function frameFile(index, layer = 'frame') {
  const name = `${layer}_${String(index + 1).padStart(6, '0')}.png`;
  return layer === 'frame' ? name : `${layer}/${name}`;
}

/** Roughly the bytes a PNG of a rendered frame takes; measured on Mirage and Inferno frames at 1080p. */
export const sequenceBytes = (width, height, frames, layers = []) =>
  frames * width * height * (1.6 + layers.reduce((sum, id) => sum + (id === 'plate' ? 1.6 : id === 'depth' ? 0.5 : id === 'normal' ? 1 : 0.03), 0));

export function sizeText(bytes) {
  if (!(bytes > 0)) return '0 MB';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * Why this export cannot run, or null. `spec`: { format, width, height, fps, seconds, error, layers, bytes (of an MP4) }, `can`: what this build and
 * computer offer: { sequence, layers, maxSize, freeBytes }.
 */
export function exportBlocked(spec, can = {}) {
  if (spec.error) return spec.error;
  if (!(spec.seconds > 0)) return 'Nothing to render: move the in or out mark.';
  if (can.maxSize && Math.max(spec.width, spec.height) > can.maxSize) return `This graphics card draws at most ${can.maxSize} pixels a side.`;
  const frames = frameCount(spec.seconds, spec.fps);
  const full = bytes => Number.isFinite(can.freeBytes) && bytes > can.freeBytes ? `Not enough disk space: about ${sizeText(bytes)} needed, ${sizeText(can.freeBytes)} free.` : null;
  if (spec.format === 'png') {
    if (can.sequence === false) return 'This build saves MP4 only.';
    if (frames > MAX_FRAMES) return `Too many frames (${frames.toLocaleString('en-US')}). Mark a shorter range.`;
    const short = full(sequenceBytes(spec.width, spec.height, frames, spec.layers));
    if (short) return short;
  } else if (isFfmpeg(spec.format)) {
    if (can.ffmpeg === undefined) return 'Looking for ffmpeg…';
    if (!can.ffmpeg) return `${EXPORT_FORMATS[spec.format]} needs ffmpeg, which was not found on this computer.`;
    if (!can.ffmpeg.formats.includes(spec.format)) return `This ffmpeg cannot save ${EXPORT_FORMATS[spec.format]}.`;
    if (spec.format === 'dnxhr' && (spec.width < 256 || spec.height < 120)) return 'DNxHR starts at 256×120 pixels.';
    if (frames > MAX_FRAMES) return `Too many frames (${frames.toLocaleString('en-US')}). Mark a shorter range.`;
  } else if (spec.seconds > MAX_VIDEO_SECONDS) return 'A video can be 15 minutes at most. Mark a shorter range.';
  if (spec.layers?.length && can.layers === false) return 'This build cannot save layers.';
  // Every layer of a video is a video of its own.
  return spec.format === 'png' ? null : full((spec.bytes ?? 0) * (1 + (spec.layers?.length ?? 0)));
}

/** Roughly the memory a render takes beside the open map: the picture's buffers at their drawn size, frames on their way out, and layers. */
export const renderMemory = ({ width, height, supersample = 1, layers = [] }) =>
  250e6 + width * height * (supersample ** 2 * 64 + 24 + layers.length * 8);
const STEPS_DOWN = { 3: 2, 2: 1.5, 1.5: 1 };
/**
 * Whether a render may run short of memory: null, or { text, label, patch } with the setting that helps most, one step lower. `free` is
 * what the computer has left. A guess, so it warns and stops nothing.
 */
export function memoryWarning(spec, free) {
  if (!(free > 0) || renderMemory(spec) <= free * 0.85) return null;
  const text = `Memory is low: about ${sizeText(renderMemory(spec))} needed, ${sizeText(free)} free. The render may fail or be slow.`;
  if (STEPS_DOWN[spec.supersample]) { const to = STEPS_DOWN[spec.supersample]; return { text, label: to === 1 ? 'Turn supersampling off' : `Use ${to}× supersampling`, patch: { supersample: to } }; }
  if (spec.height > 1080 && spec.width > 1080) {
    const k = spec.height > 1440 && spec.width > 1440 ? 1440 : 1080, by = k / Math.min(spec.width, spec.height);
    return { text, label: `Use ${k}p`, patch: { size: { lines: k, width: even(spec.width * by), height: even(spec.height * by) } } };
  }
  if (spec.layers?.length) return { text, label: 'Leave the layers out', patch: { layers: [] } };
  return { text: `${text} Close other programs first.` };
}

/**
 * How a still of `scale` times the export's size is drawn: { width, height, base: { width, height }, parts }. With parts over 1 the
 * frame is drawn parts² times, each shifted by a share of a pixel, and the pixels are woven together. Every draw is the whole
 * picture, so bloom, vignette and focus have no seams. `error` says why it is too large.
 */
export function stillPlan(width, height, scale = 1, { maxSize = 16384, freeMemory = Infinity } = {}) {
  const fullWidth = width * scale, fullHeight = height * scale;
  let parts = 1;
  while (fullWidth * fullHeight / parts ** 2 > MAX_STILL_DRAW || Math.max(fullWidth, fullHeight) / parts > maxSize) parts++;
  const base = { width: Math.round(fullWidth / parts), height: Math.round(fullHeight / parts) };
  const plan = { width: base.width * parts, height: base.height * parts, base, parts };
  const pixels = plan.width * plan.height;
  if (pixels > MAX_STILL_PIXELS) plan.error = `${plan.width}×${plan.height} is too large. Choose a smaller still.`;
  // The woven picture, the base frame's targets and the PNG on its way out.
  else if (parts > 1 && pixels * 4 + base.width * base.height * 24 > freeMemory * 0.8) plan.error = 'Not enough free memory for a still this large.';
  return plan;
}
/** The sub-pixel offsets of a still drawn in parts: per draw the cell it fills and up to four samples inside that cell. */
export function stillDraws(parts, samples = 4) {
  // A turned square of four, so both upright and level edges get four steps.
  const inside = samples === 4 ? [[-0.125, -0.375], [0.375, -0.125], [-0.375, 0.125], [0.125, 0.375]] : [[0, 0]];
  const draws = [];
  for (let row = 0; row < parts; row++) for (let column = 0; column < parts; column++) {
    draws.push({ column, row, offsets: inside.map(([x, y]) => ({
      x: (column + 0.5 + x) / parts - 0.5,
      y: (row + 0.5 + y) / parts - 0.5,
    })) });
  }
  return draws;
}
/**
 * Puts one drawn frame's pixels into their cells of the large picture. `pixels` is RGBA, top row first; `into` RGB. `row` counts
 * from the top.
 */
export function weave(into, pixels, { width, height }, parts, column, row) {
  const stride = width * parts * 3;
  for (let y = 0; y < height; y++) {
    let from = y * width * 4;
    let to = (y * parts + row) * stride + column * 3;
    for (let x = 0; x < width; x++, from += 4, to += parts * 3) {
      into[to] = pixels[from];
      into[to + 1] = pixels[from + 1];
      into[to + 2] = pixels[from + 2];
    }
  }
}

/**
 * The timing file beside a folder of frames: what an editor needs to line the frames up again. `rows` has one entry per frame:
 * { film, take, camera: [x, y, z, yaw, pitch, roll, fov] }.
 */
export function timingFile({ name, map, width, height, fps, start, end, speed, blend, layers = [], depthFar, sound = false, events = [], parts, rows }) {
  const [top, bottom] = fpsRatio(fps);
  const round = value => Math.round(value * 1e5) / 1e5;
  return {
    format: 'strafe-frames', version: 1, name, map, width, height,
    fps, rate: `${top}/${bottom}`, frames: rows.length, seconds: round(rows.length / fps),
    film: { start: round(start), end: round(end), speed },
    ...(parts && { parts: parts.map(part => ({ ...part, start: round(part.start), end: round(part.end) })) }),
    shutter: blend?.samples > 1 ? { samples: blend.samples, degrees: Math.round(blend.shutter * 360) } : null,
    files: Object.fromEntries([['frame', 'frame_%06d.png'], ...layers.map(id => [id, `${id}/${id}_%06d.png`]), ...(sound ? [['sound', 'sound.wav']] : [])]),
    ...(layers.includes('depth') && { depth: { near: 0, far: depthFar, unit: 'metres', bits: 16 } }),
    events: events.map(event => ({ ...event, frame: Math.floor(event.seconds * fps + 1e-6) + 1, seconds: round(event.seconds) })),
    camera: { columns: ['x', 'y', 'z', 'yaw', 'pitch', 'roll', 'fov'], unit: 'metres, radians, fov in degrees (4:3 horizontal)' },
    timing: rows.map((row, index) => ({ frame: index + 1, seconds: round(index / fps), film: round(row.film), take: round(row.take), camera: row.camera.map(round) })),
  };
}

/** Progress in words: "Frame 120 of 600 · 20% · 8.4 fps · 0:42 left". `pass` and `passes` when the export has layers,
 * `clip` and `clips` when several films are rendered. */
export function progressText({ frame, frames, pass = 1, passes = 1, layer = '', elapsed = 0, clip = 1, clips = 1 }, clock) {
  const done = (pass - 1) * frames + frame;
  const all = passes * frames;
  const rate = elapsed > 0.5 ? done / elapsed : 0;
  return [clips > 1 && `Film ${clip} of ${clips}`, passes > 1 && `${layer} (${pass} of ${passes})`, `Frame ${frame} of ${frames}`, `${Math.round(100 * done / all)}%`,
    rate && `${rate.toFixed(rate < 10 ? 1 : 0)} fps`, rate && `${clock((all - done) / rate)} left`].filter(Boolean).join(' · ');
}
