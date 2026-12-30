// Where everything in the properties panel is: five rooms (tabs) of folding sections, and the export page. Features say what a section
// is called (`panels.add({ id })`, or `data-panel` in the page) and this table says where it goes, so nothing gets a tab of its own.
// A room starts with what a shot needs, always in view, and keeps the rest in a few folds: a new feature joins one of them instead of adding
// another. Every fold is closed when the editor opens. Two rules for the names: the word players, HLAE or a video editor already use, and a setting sits where somebody looks for it first.
// A closed fold still says what it is set to (foldValue). Other words a setting is found by are in editor-words.mjs.
import { DEFAULT_LOOK, LOOK_FIELDS } from './editor-look.mjs';

/**
 * rooms: { id, label, folds: [{ id, title, parts, plain }] }. `parts` are the ids of the sections in it, in order. The first part shows
 * no title of its own under the fold's. A `plain` fold has no header and cannot be closed.
 */
export const ROOMS = Object.freeze([
  { id: 'camera', label: 'Camera', folds: [
    { id: 'cameraMain', plain: true, parts: ['cameraTitle', 'lensView', 'cameraRoll', 'flySpeed', 'keyEase', 'rig', 'follow', 'handheld'] },
    { id: 'path', title: 'Camera path', parts: ['path', 'timing', 'keyNumbers', 'keys'] },
    { id: 'moves', title: 'Camera moves', parts: ['recipes', 'moves'] },
    { id: 'fly', title: 'Free cam', parts: ['flying', 'flight', 'places'] },
  ] },
  { id: 'scene', label: 'Scene', folds: [
    { id: 'people', title: 'Players', parts: ['actor-people', 'actor-imports', 'actor-person', 'actor-clips', 'actor-route', 'ragdoll'] },
    { id: 'cues', title: 'Effects', parts: ['cues'] },
    { id: 'sky', title: 'Sky and lighting', parts: ['sky', 'look-sun', 'sunDay', 'look-light', 'lightColour', 'lights'] },
    { id: 'weather', title: 'Weather', parts: ['look-weather', 'dustPresets', 'look-atmosphere', 'look-reflections'] },
    { id: 'hide', title: 'Visibility', parts: ['hide', 'cast'] },
    { id: 'weapon', title: 'Viewmodel', parts: ['weapon', 'weaponFraming', 'weaponSkins', 'weaponMovement', 'feel'] },
  ] },
  { id: 'hud', label: 'HUD', folds: [
    { id: 'hud', plain: true, parts: ['hud'] },
  ] },
  { id: 'look', label: 'Look', folds: [
    { id: 'lookMain', plain: true, parts: ['lookPreset', 'takeShading', 'motionBlur', 'look-colour', 'autoExposure'] },
    { id: 'focus', title: 'Depth of field', parts: ['focus'] },
    { id: 'glow', title: 'Bloom and lens', parts: ['look-glow', 'flarePresets', 'look-lens', 'lensFx', 'look-grain', 'grainPresets'] },
    { id: 'frame', title: 'Letterbox and fades', parts: ['letterbox', 'fades', 'guides'] },
    { id: 'styles', title: 'Stylize', parts: ['styles', 'specialEffect'] },
    { id: 'kills', title: 'Kill effects', parts: ['kills'] },
    { id: 'preset', title: 'Saved looks', parts: ['presetFiles', 'lookKeys'] },
  ] },
  { id: 'time', label: 'Time', folds: [
    { id: 'speed', plain: true, parts: ['speed', 'speedPresets', 'sound'] },
    { id: 'holds', title: 'Freeze and rewind', parts: ['holds'] },
    { id: 'cuts', title: 'Cuts', parts: ['cuts'] },
    { id: 'versions', title: 'Versions', parts: ['versions'] },
  ] },
  { id: 'export', label: 'Export', tab: false, folds: [
    { id: 'exportForm', title: 'Range and video', plain: true, parts: ['exportRange', 'exportPicture', 'exportHud'] },
    { id: 'exportSaving', title: 'File name and folder', parts: ['exportSaving'] },
    { id: 'exportMotion', title: 'Motion blur', parts: ['exportMotion'] },
    { id: 'exportFades', title: 'Fades', parts: ['exportFades'] },
    { id: 'exportLayers', title: 'Render layers', parts: ['exportLayers'] },
    { id: 'exportStill', title: 'Screenshot', parts: ['exportStill'] },
    { id: 'cameraFile', title: 'Import / export camera', parts: ['motion'] },
    { id: 'renderList', title: 'Render queue', parts: ['renderList'] },
  ] },
]);

// Pages and folds the editor used to have: saved layouts and features still name them.
const OLD_PAGES = Object.freeze({ shots: 'moves', actors: 'people', effects: 'styles', world: 'sky', viewmodel: 'weapon', cameraMore: 'cameraMain', lookMore: 'preset',
  view: 'cameraMain', cameras: 'cameraMain', lens: 'cameraMain', hand: 'cameraMain',
  exportOverlays: 'hud', exportSound: 'exportForm', exportFormat: 'exportForm', exportMore: 'exportLayers' });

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
  sky: ['sun', 'ambient', 'sky', 'sunSoftness'],
  hide: ['worldGrey', 'worldDark', 'worldFlat', 'skyFlat'],
  weapon: ['povShake', 'aimSmooth', 'strafeLean', 'jolt'],
  weather: ['rain', 'snow', 'fog', 'heightFog', 'lightning', 'dust', 'shafts', 'ao', 'reflections', 'wetness', 'puddles'],
  styles: ['keepColor', 'dream', 'vhs', 'cel', 'ink'],
  glow: ['bloom', 'halation', 'flare', 'streak', 'vignette', 'sharpen', 'chromatic', 'distortion', 'grain', 'lensRain'],
  frame: ['fade'],
  kills: ['killFlash', 'killWave', 'killZoom', 'killShake'],
};
const sentence = names => names.map((name, index) => index ? name.toLowerCase() : name).join(', ');

/** What a fold holds now, in a word or two for its header; '' when it is all as it was. */
export function foldValue(id, film) {
  const { camera, look, lookTracks = {} } = film;
  const changed = (LOOK_NAMES[id] ?? []).filter(name => look[name] !== DEFAULT_LOOK[name] || lookTracks[name]?.length).map(name => LOOK_FIELDS[name].label);
  switch (id) {
    case 'path': return [plural(camera.keys.length, 'keyframe'), camera.keys.length > 1 && `${(camera.keys.at(-1).t - camera.keys[0].t).toFixed(1)} s`].filter(Boolean).join(', ');
    case 'cuts': return plural(film.shots?.length ?? 0, 'cut');
    case 'people': {
      const actors = film.actors ?? [], added = actors.filter(actor => actor.of === undefined).length, hidden = actors.filter(actor => actor.hidden).length;
      return [plural(added, 'actor'), hidden && `${hidden} hidden`, film.ragdoll && 'custom ragdolls'].filter(Boolean).join(', ');
    }
    case 'cues': return plural(film.cues?.length ?? 0, 'effect');
    case 'sky': {
      const lights = [1, 2, 3, 4].filter(n => look[`light${n}`] > 0 || lookTracks[`light${n}`]?.length).length;
      if (look.sunPlace === 'placed') changed.unshift('Custom sun');
      if (look.skybox !== 'map') changed.unshift('Custom sky');
      if (lights) changed.push(plural(lights, 'light'));
      break;
    }
    case 'hide': {
      if (look.xray !== 'off') changed.push('X-ray');
      if (look.hide) changed.unshift(`${look.hide.split(',').length} hidden`);
      break;
    }
    case 'weapon': if (film.viewmodel || film.finishes) changed.unshift('Custom'); break;
    case 'focus': return look.dof > 0 || lookTracks.dof?.length ? look.fstop > 0 ? `f/${Math.round(look.fstop * 10) / 10}` : 'On' : '';
    case 'frame': if (look.letterbox) changed.unshift(`${look.letterbox}:1`); break;
    case 'styles': if (look.shader) changed.push('Special effect'); break;
    case 'holds': {
      const holds = film.time?.holds ?? [], rewinds = holds.filter(hold => hold.back !== undefined).length;
      return [plural(holds.length - rewinds, 'freeze'), plural(rewinds, 'rewind')].filter(Boolean).join(', ');
    }
    case 'versions': return plural(film.versions?.length ?? 0, 'version');
    default:
  }
  return sentence(changed);
}
