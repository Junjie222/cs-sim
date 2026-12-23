// The Shots lane: which camera the film shows when, as blocks in the cameras' colours. A cut is dragged by the handle at the start of its
// block and takes part in the editor's one selection; what is in it is in film-shots.mjs.
import { cameraById, cameraName, camerasOf, cameraId, cameraTape } from './film-cameras.mjs';
import { changeShot, dropShot, shotLaneKeys, SHOT_VIEWS } from './film-shots.mjs';
import { formatTime } from './timecode.mjs';

const VIEW_TAPES = { pov: 'var(--tape-pov)', follow: 'var(--tape-follow)', wide: 'var(--tape-wide)' };
export const shotName = (film, camera) => SHOT_VIEWS[camera] ?? cameraName(cameraById(film, camera));
/** Every view of a shot: "Camera 1 | First person". */
export const shotTitle = (film, shot) => [shot.camera, ...shot.split?.with ?? []].map(camera => shotName(film, camera)).join(' | ');
export const shotTape = camera => VIEW_TAPES[camera] ?? cameraTape(camera);
/** Everything a film can cut to: [[value, name], ...], cameras first. The values are text, for a dropdown; shotCamera() turns them back. */
export const shotChoices = film => [...camerasOf(film).map(camera => [String(cameraId(camera)), cameraName(camera)]), ...Object.entries(SHOT_VIEWS)];
export const shotCamera = value => Object.hasOwn(SHOT_VIEWS, value) ? value : Number(value);

/** The registered lane (editor-registry.mjs). `openPage()` opens the cuts in the panel. */
export function createShotLane({ editor, openPage = () => {} }) {
  let blocks, keyHost, lane;
  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
  function refresh() {
    const { film, duration } = editor;
    const { shots } = film;
    if (!blocks || !shots || !(duration > 0)) return;
    const picked = editor.selection.shots?.times ?? [];
    const percent = t => `${100 * Math.min(1, t / duration)}%`;
    const drawn = [], cuts = [];
    for (const [i, shot] of shots.entries()) {
      const end = shots[i + 1]?.t ?? duration;
      if (shot.t >= duration) break;
      const name = shotTitle(film, shot);
      const block = make('div', 'shot-block');
      block.style.setProperty('--tape', shotTape(shot.camera));
      block.style.left = percent(shot.t);
      block.style.width = `${100 * (Math.min(end, duration) - shot.t) / duration}%`;
      if (shot.blend) {
        // The glide is the part of the block where both cameras are on screen.
        const glide = make('i', 'shot-glide');
        glide.style.width = `${100 * Math.min(1, shot.blend / (end - shot.t))}%`;
        block.append(glide);
      }
      block.append(make('span', '', { textContent: name }));
      drawn.push(block);
      if (!i) continue;
      const cut = make('i', `shot-cut${picked.some(t => Math.abs(t - shot.t) <= 1e-3) ? ' is-picked' : ''}`);
      cut.style.left = percent(shot.t);
      cut.title = `${shot.blend ? `Glides ${shot.blend.toFixed(2)} s` : 'Cuts'} to ${name} at ${formatTime(shot.t)} (click to select, drag to move, right click for more)`;
      cut.addEventListener('dblclick', openPage);
      lane.bind(cut, shot.t);
      cuts.push(cut);
    }
    blocks.replaceChildren(...drawn);
    keyHost.replaceChildren(...cuts);
  }
  return {
    id: 'shots', label: 'Shots', order: 5, tape: 'var(--ed-accent)', keys: shotLaneKeys(),
    shown: film => Boolean(film.shots),
    count: () => String(editor.film.shots?.length ?? ''),
    build(host) {
      blocks = make('div', 'shot-blocks');
      const sweep = make('div', 'time-sweep');
      keyHost = make('div', 'time-keys');
      host.append(blocks, sweep, keyHost);
      lane = editor.keyLane('shots', { host: keyHost, sweepArea: sweep, markerClass: 'shot-cut' });
    },
    refresh,
    menu(t) {
      const { shots } = editor.film;
      const shot = shots?.find(row => Math.abs(row.t - t) <= 1e-3);
      if (!shot) return [];
      const change = (label, patch) => editor.edit(label, { shots: changeShot(shots, shot.t, patch) });
      return [{ label: 'Cut', checked: !shot.blend, run: () => change('Cut', { blend: 0 }) },
        ...[0.3, 0.8, 1.5].map(blend => ({ label: `Glide over ${blend} s`, checked: shot.blend === blend, run: () => change('Glide', { blend }) })), null,
        ...shotChoices(editor.film).map(([value, name]) => ({ label: name, checked: shotCamera(value) === shot.camera, run: () => change('Change shot', { camera: shotCamera(value) }) })), null,
        { label: 'Remove this cut', run: () => editor.edit('Remove cut', { shots: dropShot(shots, shot.t) }) }];
    },
  };
}
