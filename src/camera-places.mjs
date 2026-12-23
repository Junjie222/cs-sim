// Saved views: places of the free cam that are used again and again on a map, kept in this browser profile like saved moves. A view is a
// pose with a name; it belongs to the map it was made on and to no film.
import { normalizeCameraPose } from './editor-camera.mjs';
import { CAMERA_NAME_LENGTH, cleanCameraName } from './film-cameras.mjs';
import { buttons, field, note } from './editor-ui.mjs';

export const PLACE_LIMIT = 200;
const STORE = 'strafe-camera-places';

/** The list as it can be used, whatever was stored. */
export function normalizePlaces(list) {
  const rows = [];
  for (const row of Array.isArray(list) ? list : []) {
    const name = cleanCameraName(row?.name), pose = row?.pose;
    if (!name || typeof row.map !== 'string' || !row.map || !pose || ![pose.x, pose.y, pose.z, pose.yaw, pose.pitch].every(Number.isFinite) || rows.length >= PLACE_LIMIT) continue;
    if (rows.some(other => other.map === row.map && other.name === name)) continue;
    const { x, y, z, yaw, pitch, roll, fov } = normalizeCameraPose(pose);
    rows.push({ map: row.map, name, pose: { x, y, z, yaw, pitch, roll, fov } });
  }
  return rows;
}
/** The list with a view added in front, in place of one of that name on the map. */
export const putPlace = (list, place) => normalizePlaces([place, ...list]);
/** "View 3": a name the map has not used. */
export function freePlaceName(list, map) {
  const names = new Set(list.filter(row => row.map === map).map(row => row.name));
  let n = 1;
  while (names.has(`View ${n}`)) n++;
  return `View ${n}`;
}

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), className ? { className } : {}, props);
/** `mapName()` is the id of the map on screen. The views are on the Camera page and in the search (Ctrl+K). */
export function createCameraPlaces({ editor, shell, mapName, store = globalThis.localStorage }) {
  const { registry, notify } = editor;
  let places = [];
  try { places = normalizePlaces(JSON.parse(store?.getItem(STORE) ?? '[]')); } catch { /* storage is off, or was edited by hand */ }
  const here = () => places.filter(row => row.map === mapName());
  function keep(next) {
    places = next;
    try { store?.setItem(STORE, JSON.stringify(places)); } catch { notify('There is no room left to save views.'); }
    show();
  }
  function save(text) {
    const pose = editor.enabled() && editor.poseNow();
    if (!pose) return;
    const name = cleanCameraName(text) || freePlaceName(places, mapName());
    keep(putPlace(places, { map: mapName(), name, pose }));
    notify(`Saved ${name}. Ctrl+K finds it by its name.`);
  }
  function go({ name, pose }) {
    editor.flyFrom(pose);
    notify(`${name}. Key it, or fly on from here.`);
  }
  let list, nameField, shown = '';
  function show() {
    if (!list) return;
    const rows = here(), off = !editor.enabled(), signature = JSON.stringify([off, mapName(), rows]);
    if (signature === shown) return;
    shown = signature;
    nameField.set('', { disabled: off });
    nameField.input.placeholder = freePlaceName(places, mapName());
    list.hidden = !rows.length;
    list.replaceChildren(...rows.map(row => {
      const item = el('li'), use = el('button', 'cam-move', { type: 'button', textContent: row.name, disabled: off, title: 'Puts the free cam there' });
      use.addEventListener('click', () => go(row));
      const remove = el('button', 'time-marker-drop', { type: 'button', textContent: '×', title: 'Forget this view' });
      remove.setAttribute('aria-label', `Forget ${row.name}`);
      remove.addEventListener('click', () => keep(places.filter(other => other.map !== row.map || other.name !== row.name)));
      item.append(use, remove);
      return item;
    }));
  }
  registry.panels.add({ id: 'places', page: 'camera', title: 'Saved views', order: 70,
    build(host) {
      nameField = field({ label: 'Name', commit: () => {} });
      nameField.input.maxLength = CAMERA_NAME_LENGTH;
      list = el('ol', 'cam-moves');
      host.append(nameField.el, buttons([{ text: 'Save this view', title: 'Keeps where the camera is now, for every take on this map', run: () => { save(nameField.input.value); nameField.input.value = ''; } }]), list, note('Kept for this map. They are not part of the film.'));
    }, refresh: show });
  registry.commands.add({ id: 'placeSave', label: 'Save this view', group: 'Cameras', menu: 'camera', section: 'view', keywords: 'bookmark camera place spot remember', run: () => save('') });
  shell.searchRows.add(() => editor.enabled() ? here().map(row => ({ label: row.name, group: 'Saved view', words: 'camera place bookmark', key: '', item: { disabled: false, click: () => go(row) } })) : []);
  return { save, get rows() { return here(); } };
}
