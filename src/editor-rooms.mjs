// Where everything in the properties panel is: four rooms (tabs) of folding sections, and the export page. Features say what a section
// is called (`panels.add({ id })`, or `data-panel` in the page) and this table says where it goes, so nothing gets a tab of its own.
// A closed fold still says what it is set to (foldValue).
import { DEFAULT_LOOK, LOOK_FIELDS } from './editor-look.mjs';

/**
 * rooms: { id, label, folds: [{ id, title, open, parts, plain }] }. `parts` are the ids of the sections in it, in order. `open` folds
 * start open. The first section of a fold shows no title of its own, unless the fold is a mixed bag (`mixed`). A `plain` one has no header.
 */
export const ROOMS = Object.freeze([
  { id: 'camera', label: 'Camera', folds: [
    { id: 'view', title: 'View', open: true, parts: ['view', 'follow'] },
    { id: 'lens', title: 'Lens', open: true, parts: ['lensView', 'lens'] },
    { id: 'keys', title: 'Keys', open: true, parts: ['keys', 'keyList', 'keyNumbers', 'timing'] },
    { id: 'path', title: 'Whole path', parts: ['path'] },
    { id: 'moves', title: 'Ready-made moves', parts: ['recipes', 'moves'] },
    { id: 'cuts', title: 'Cuts and split screen', parts: ['cuts'] },
    { id: 'hand', title: 'Handheld and feel', parts: ['handheld', 'feel'] },
    { id: 'fly', title: 'Flying and recording', parts: ['flySpeed', 'flying', 'flight'] },
    { id: 'cameraMore', title: 'More', mixed: true, parts: ['cameras', 'places', 'guides', 'motion'] },
  ] },
  { id: 'scene', label: 'Scene', folds: [
    { id: 'people', title: 'People', open: true, parts: ['actor-people', 'actor-imports', 'actor-person', 'actor-clips', 'actor-route'] },
    { id: 'cues', title: 'Things that go off', parts: ['cues'] },
    { id: 'sky', title: 'Sky and light', parts: ['sky', 'look-light', 'look-sun', 'lightColour', 'sunDay'] },
    { id: 'weather', title: 'Weather', parts: ['look-weather', 'look-atmosphere', 'look-reflections'] },
    { id: 'lights', title: 'Film lights', parts: ['lights'] },
    { id: 'hide', title: 'Show and hide', parts: ['hide'] },
    { id: 'weapon', title: 'Weapon in hand', parts: ['weapon', 'weaponFraming', 'weaponSkins', 'weaponMovement'] },
    { id: 'ragdoll', title: 'How bodies fall', parts: ['ragdoll'] },
  ] },
  { id: 'look', label: 'Look', folds: [
    { id: 'preset', title: 'Preset', open: true, parts: ['preset', 'takeShading'] },
    { id: 'blur', title: 'Motion blur', open: true, parts: ['motionBlur'] },
    { id: 'colour', title: 'Colour', open: true, parts: ['look-colour'] },
    { id: 'styles', title: 'Style', parts: ['styles'] },
    { id: 'focus', title: 'Focus', parts: ['look-focus', 'focus'] },
    { id: 'glow', title: 'Glow', parts: ['look-glow'] },
    { id: 'glass', title: 'Lens and grain', parts: ['look-lens', 'look-grain', 'lensFx'] },
    { id: 'frame', title: 'Frame and fades', parts: ['letterbox', 'fades'] },
    { id: 'cast', title: 'Players and world', parts: ['cast'] },
    { id: 'kills', title: 'On kills', parts: ['kills'] },
    { id: 'lookMore', title: 'More', mixed: true, parts: ['look-more', 'lookKeys', 'specialEffect'] },
  ] },
  { id: 'time', label: 'Time', folds: [
    { id: 'speed', title: 'Speed', open: true, parts: ['speed'] },
    { id: 'holds', title: 'Freeze and rewind', parts: ['holds'] },
    { id: 'length', title: 'Length and loop', parts: ['length', 'loop'] },
    { id: 'markers', title: 'Markers and highlights', parts: ['markers', 'highlightList'] },
    { id: 'sound', title: 'Sound', parts: ['sound'] },
    { id: 'versions', title: 'Versions', parts: ['versions'] },
  ] },
  { id: 'export', label: 'Export', tab: false, folds: [
    { id: 'exportForm', plain: true, parts: ['exportRange', 'exportPicture'] },
    { id: 'exportOverlays', title: 'HUD, overlays and sound', open: true, parts: ['exportOverlays', 'exportSound'] },
    { id: 'exportSaving', title: 'Name and folder', parts: ['exportSaving'] },
    { id: 'exportMotion', title: 'Blur and fades', parts: ['exportMotion'] },
    { id: 'exportMore', title: 'More', mixed: true, parts: ['exportFormat', 'exportLayers', 'exportStill', 'renderList'] },
  ] },
]);

// Pages the editor used to have: saved layouts and features still name them.
const OLD_PAGES = Object.freeze({ shots: 'moves', actors: 'people', effects: 'styles', world: 'sky', viewmodel: 'weapon' });

const folds = new Map(ROOMS.flatMap(room => room.folds.map(fold => [fold.id, { room: room.id, fold: fold.id }])));
const parts = new Map(ROOMS.flatMap(room => room.folds.flatMap(fold => fold.parts.map(part => [part, { room: room.id, fold: fold.id, part }]))));

/** Where a room, a fold, a section or a page of the old editor is: { room, fold, part }, or null for something unknown. */
export function placeOf(id) {
  if (ROOMS.some(room => room.id === id)) return { room: id };
  return parts.get(id) ?? folds.get(id) ?? (Object.hasOwn(OLD_PAGES, id) ? folds.get(OLD_PAGES[id]) : null);
}
/** The fold a feature's section goes in. One this table does not know goes in the last fold of the room it asks for. */
export function foldFor(part, page) {
  const known = parts.get(part);
  if (known) return known;
  const room = ROOMS.find(row => row.id === (placeOf(page)?.room ?? 'camera'));
  return { room: room.id, fold: room.folds.at(-1).id, part };
}

const plural = (count, one, more = `${one}s`) => count ? `${count} ${count === 1 ? one : more}` : '';
// The settings that turn something on, per fold: what differs from the map's own look is named on the closed header.
const LOOK_NAMES = {
  sky: ['sun', 'ambient', 'sky', 'exposure', 'sunSoftness'],
  weather: ['rain', 'snow', 'fog', 'heightFog', 'lightning', 'dust', 'shafts', 'ao', 'reflections', 'wetness', 'puddles'],
  colour: ['saturation', 'contrast', 'temperature', 'tint'],
  styles: ['keepColor', 'dream', 'vhs', 'cel', 'ink'],
  glow: ['bloom', 'halation', 'flare', 'streak'],
  glass: ['vignette', 'sharpen', 'chromatic', 'distortion', 'grain', 'lensRain'],
  frame: ['brightness', 'fade'],
  cast: ['worldGrey', 'worldDark', 'worldFlat', 'skyFlat'],
  kills: ['killFlash', 'killWave', 'killZoom', 'killShake'],
  hand: ['povShake', 'aimSmooth', 'strafeLean', 'jolt'],
};
const sentence = names => names.map((name, index) => index ? name.toLowerCase() : name).join(', ');

/** What a fold holds now, in a word or two for its header; '' when it is all as it was. */
export function foldValue(id, film) {
  const { camera, look, lookTracks = {} } = film;
  const changed = (LOOK_NAMES[id] ?? []).filter(name => look[name] !== DEFAULT_LOOK[name] || lookTracks[name]?.length).map(name => LOOK_FIELDS[name].label);
  switch (id) {
    case 'keys': return plural(camera.keys.length, 'key');
    case 'path': return camera.keys.length > 1 ? `${(camera.keys.at(-1).t - camera.keys[0].t).toFixed(1)} s` : '';
    case 'cuts': return plural(film.shots?.length ?? 0, 'cut');
    case 'hand': if (camera.handheld > 0) changed.unshift(`Handheld ${Math.round(camera.handheld * 100)}%`); break;
    case 'people': {
      const actors = film.actors ?? [], added = actors.filter(actor => actor.of === undefined).length, hidden = actors.filter(actor => actor.hidden).length;
      return [plural(added, 'actor'), hidden && `${hidden} hidden`].filter(Boolean).join(', ');
    }
    case 'cues': return plural(film.cues?.length ?? 0, 'cue');
    case 'sky': if (look.sunPlace === 'placed') changed.unshift('Placed sun'); if (look.skybox !== 'map') changed.unshift('Other sky'); break;
    case 'lights': { const on = [1, 2, 3, 4].filter(n => look[`light${n}`] > 0 || lookTracks[`light${n}`]?.length).length; return on ? `${on} on` : ''; }
    case 'hide': { const hidden = look.hide ? look.hide.split(',').length : 0; return hidden ? `${hidden} hidden` : ''; }
    case 'weapon': return film.viewmodel || film.finishes ? 'Its own' : '';
    case 'ragdoll': return film.ragdoll ? 'Changed' : '';
    case 'focus': return look.dof > 0 || lookTracks.dof?.length ? look.fstop > 0 ? `f/${Math.round(look.fstop * 10) / 10}` : 'On' : '';
    case 'frame': if (look.letterbox) changed.unshift(`${look.letterbox}:1`); break;
    case 'cast': if (look.xray !== 'off') changed.push('Through walls'); break;
    case 'lookMore': if (look.shader) changed.push('Special effect'); break;
    case 'speed': return plural(film.time?.speed?.length ?? 0, 'key');
    case 'holds': return plural(film.time?.holds?.length ?? 0, 'stop');
    case 'length': return film.loop ? 'Loops' : '';
    case 'markers': return plural(film.markers?.length ?? 0, 'marker');
    case 'versions': return plural(film.versions?.length ?? 0, 'version');
    default:
  }
  return sentence(changed);
}
