// The render list on paper: its rows as text for the next start of the app, and back. A row keeps the edit and the settings it was added
// with, and only says which take it belongs to: `ref` { key, map, frames }, where `key` is the name the take keeps itself under
// (take-autosave.mjs autosaveName), the same however often the take is saved or renamed. Pure functions.
import { EXPORT_FORMATS, EXPORT_LAYERS, normalizeExportMore } from './export-spec.mjs';
import { normalizeBlend } from './export-effects.mjs';
import { cleanHudLook } from './hud-style.mjs';

export const RENDER_LIST_LIMIT = 50;
/** How two films meet when the list becomes one video. The value is what the choice is kept as. */
export const JOINTS = Object.freeze({
  0: { name: 'Cut' },
  0.5: { name: 'Through black', fall: 0.25, rise: 0.25 },
  1: { name: 'Slowly through black', fall: 0.5, rise: 0.5 },
  flash: { name: 'White flash', fall: 0.08, rise: 0.35, color: '#ffffff', sound: false },
});
/** The order they are offered in: an object puts its whole numbers first. */
export const JOINT_ORDER = Object.freeze(['0', '0.5', '1', 'flash']);
export const jointOf = id => JOINTS[id] ?? JOINTS[0];

const number = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const plain = value => value && typeof value === 'object' && !Array.isArray(value);

/** Settings that a render can go by, whatever was stored. */
export function cleanSettings(from) {
  if (!plain(from)) return null;
  const { hud } = from, more = normalizeExportMore({ ...from, ...(plain(hud) && { hudPlace: hud.place, hudSize: hud.size, hudPlain: hud.plain }) });
  const { caption, blend, ...rest } = from;
  return { ...rest, fps: more.fps, width: more.width, height: more.height, format: Object.hasOwn(EXPORT_FORMATS, from.format) ? from.format : 'mp4',
    layers: Object.keys(EXPORT_LAYERS).filter(id => from.layers?.includes?.(id)), depthFar: more.depthFar, centerShutter: more.centerShutter,
    ...(from.playerHudLook !== undefined && { playerHudLook: cleanHudLook(from.playerHudLook) }),
    jump: from.jump === true, hud: { place: more.hudPlace, size: more.hudSize, plain: more.hudPlain },
    speed: number(from.speed, 1, 0.05, 4), supersample: number(from.supersample, 1, 1, 3), fadeIn: number(from.fadeIn, 0, 0, 10), fadeOut: number(from.fadeOut, 0, 0, 10),
    quality: typeof from.quality === 'string' ? from.quality : 'high', blend: normalizeBlend(blend?.samples, blend?.shutter),
    caption: { text: '', place: 'lower-left', timing: 'clip', ...(plain(caption) && caption) } };
}

/** The list as text: everything of a row but the take itself. */
export function packRows(rows, joint = '0') {
  return JSON.stringify({ version: 1, joint, rows: rows.map(({ name, ref, edit, span, settings, camera, pose }) => ({ name, ref, edit, span, settings, camera, pose })) });
}
/** { joint, rows } from text; what cannot be read is left out. */
export function readRows(text) {
  let saved;
  try { saved = JSON.parse(text ?? 'null'); } catch { /* cut off or edited by hand */ }
  const rows = Array.isArray(saved?.rows) ? saved.rows : [];
  return { joint: Object.hasOwn(JOINTS, saved?.joint) ? String(saved.joint) : '0', rows: rows.slice(0, RENDER_LIST_LIMIT).flatMap(row => {
    const { ref, span } = row ?? {}, settings = cleanSettings(row?.settings);
    if (!settings || typeof ref?.key !== 'string' || !/^[a-z0-9-]{1,80}$/.test(ref.key) || !(span?.end > span?.start) || !(span.start >= 0)) return [];
    return [{ name: String(row.name ?? 'Film').slice(0, 40), ref: { key: ref.key, map: String(ref.map ?? ''), frames: Number(ref.frames) || 0 }, edit: plain(row.edit) ? row.edit : undefined,
      span: { start: span.start, end: span.end }, settings, camera: ['pov', 'follow', 'wide', 'free', 'path'].includes(row.camera) ? row.camera : undefined, pose: plain(row.pose) ? row.pose : undefined }];
  }) };
}

/** The files `rows` (the take manager's list) that can be the take of `ref`, the likeliest first: its own copy, then takes as long on that map. */
export function takeFilesOf(ref, rows) {
  const own = rows.filter(row => row.recent && row.name === ref.key);
  return [...own, ...rows.filter(row => !own.includes(row) && row.valid !== false && row.mapId === ref.map && row.frames === ref.frames)];
}
