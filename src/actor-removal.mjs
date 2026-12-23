// Taking an actor out of a film with everything that names them. An actor's number can be given out again, so a camera, a focus key, a
// hidden body or a cue left pointing at it would land on whoever comes next.
import { ACTOR_SUBJECT, withoutActors } from './film-actors.mjs';
import { keysForNewRig } from './camera-rig.mjs';
import { cleanHide } from './look-extra.mjs';

const mapKeys = (keys, change) => keys && (keys.some(key => change(key.v) !== key.v) ? keys.map(key => change(key.v) === key.v ? key : { ...key, v: change(key.v) }) : keys);

/**
 * The parts of the film without the actors `ids`: whoever looked at them looks ahead again, their own gunshots go, the focus falls back to
 * the distance. A camera that followed one keeps every key as it looks now (`subjectAt(t, camera)` in film seconds, as camera-rig.mjs asks
 * it) and flies its own path. Only parts that change are in the answer.
 */
export function removeActors(film, ids, subjectAt) {
  const gone = new Set(ids.map(id => ACTOR_SUBJECT + id)), tokens = new Set([...gone].map(who => `bot:${who}`));
  const patch = withoutActors(film, ids);
  if (patch.actors?.some(({ aim }) => gone.has(aim?.who))) patch.actors = patch.actors.map(actor => { const { aim, ...rest } = actor; return gone.has(aim?.who) ? rest : actor; });
  if (film.cues?.some(({ who }) => gone.has(who))) { const cues = film.cues.filter(({ who }) => !gone.has(who)); patch.cues = cues.length ? cues : undefined; }

  const free = camera => {
    if (!gone.has(camera.subject)) return camera;
    const { subject, bone, turn, ...rest } = camera, next = { ...rest, rig: 'own' };
    return { ...next, keys: keysForNewRig(camera, subjectAt, next) };
  };
  if (gone.has(film.camera.subject)) patch.camera = free(film.camera);
  if (film.others?.some(({ subject }) => gone.has(subject))) patch.others = film.others.map(free);

  const focus = value => tokens.has(value) ? 'distance' : value;
  const hide = value => value?.split(',').some(token => tokens.has(token)) ? cleanHide(value.split(',').filter(token => !tokens.has(token)).join(',')) : value;
  const { look, lookTracks } = film;
  if (focus(look.focusOn) !== look.focusOn || hide(look.hide) !== look.hide) patch.look = { ...look, focusOn: focus(look.focusOn), hide: hide(look.hide) };
  const focusOn = mapKeys(lookTracks?.focusOn, focus), hidden = mapKeys(lookTracks?.hide, hide);
  if (focusOn !== lookTracks?.focusOn || hidden !== lookTracks?.hide) patch.lookTracks = { ...lookTracks, ...(focusOn && { focusOn }), ...(hidden && { hide: hidden }) };
  return patch;
}
