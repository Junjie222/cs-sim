// From a kill or a run of movement to a finished clip in one step: the film cut down to it, its slow motion, and a camera on it. It puts
// together what the Time and Shots pages do one at a time, and what it makes is changed there afterwards. Pure functions over the film.
import { addCamera, cameraId, freeCameraName } from './film-cameras.mjs';
import { createFilmCamera } from './film-model.mjs';
import { retimeFilm } from './film-retime.mjs';
import { placeShot } from './film-shots.mjs';
import { addFreeze, applySpeedRecipe, createFilmClock, normalizeFilmTime } from './film-time.mjs';
import { makeShot, SHOT_RECIPES } from './shot-recipes.mjs';
import { clipSpan } from './take-moments.mjs';

/** Two kills further apart than this are not one shot. */
export const WHIP_GAP_SECONDS = 8;
const FREEZE_SECONDS = 2.5;

/**
 * The film's time as a clip of `moments` ([{ t }], take seconds): only that stretch of the take, `slow` with a Snap at `at` (the last of
 * them unless given), unless the time is bent there already.
 */
export function clipTime(time, moments, takeSeconds, { slow = false, at = moments.at(-1).t } = {}) {
  const [from, to] = clipSpan(moments, takeSeconds);
  const clip = normalizeFilmTime({ ...time, parts: [[from, to]] });
  if (!slow || (time?.speed ?? []).some(key => key.t > from && key.t < to)) return clip;
  return applySpeedRecipe(clip, 'snap', at, takeSeconds);
}

export const MOMENT_SHOTS = Object.freeze({
  eyes: { label: 'Clip in first person', step: 'Clip in first person', said: 'in first person' },
  orbit: { label: 'Clip with frozen orbit', step: 'Clip with frozen orbit', said: 'that stops and goes round the moment' },
  whip: { label: 'Clip with whip to the next kill', step: 'Clip with whip', said: 'with a whip to the next kill' },
  follow: { label: 'Clip following the player', step: 'Clip following the player', said: 'with a camera that runs along' },
});

/**
 * `film` made into a clip of `moments` with the camera `kind` of MOMENT_SHOTS: { change, camera, start, tight }, where `camera` is the id
 * of the camera it made and `start` the film second its shot begins, or { problem } to say. `at` is the moment itself, `next` the kill a
 * whip goes to ({ t, bot }), `subjectAt(take, camera)` and `eyesAt(take)` where everybody is, in take seconds, and `clear` as in makeShot.
 */
export function momentShot(kind, film, { moments, at, next, takeSeconds, slow = true, subjectAt, eyesAt, clear }) {
  if (kind === 'whip' && !next) return { problem: 'There is no kill soon after this one.' };
  // The orbit goes round a stopped moment: slow motion in front of the stop would only make it late.
  let time = clipTime(film.time, kind === 'whip' ? [...moments, next] : moments, takeSeconds, { slow: slow && kind !== 'orbit', at: kind === 'whip' ? next.t : at });
  if (kind === 'orbit' && !time.holds?.some(hold => Math.abs(hold.t - at) < 1e-3)) time = addFreeze(time, at, FREEZE_SECONDS);
  const bent = retimeFilm(film, time, takeSeconds).film;
  const clip = { ...bent, look: film.look, shots: undefined, range: undefined, loop: undefined };
  if (kind === 'eyes') return { change: clip, camera: null, start: 0, tight: false };
  const clock = createFilmClock(time, takeSeconds), { duration } = clock;
  const following = { subject: undefined, rig: 'orbit' };
  const context = { clear, eyesAt: t => eyesAt(clock.takeAt(t)), subjectAt: t => subjectAt(clock.takeAt(t), following) };
  let start = 0, end = duration, shot = null;
  if (kind === 'orbit') {
    const stop = clock.spans.find(span => span.id && Math.abs(span.from - at) < 1e-3), still = stop && subjectAt(at, following);
    if (still) { start = stop.f0; end = stop.f1; shot = makeShot('orbit', { ...context, start, end, turn: 200, subjectAt: () => still }); }
  } else if (kind === 'whip') {
    const hit = clock.filmAt(next.t), { seconds } = SHOT_RECIPES.whip;
    start = Math.max(0, hit - seconds * 0.45);
    end = Math.min(duration, start + seconds);
    shot = makeShot('whip', { ...context, start, end, targetAt: t => subjectAt(clock.takeAt(t), { subject: next.bot, rig: 'orbit' }) });
  } else shot = makeShot('track', { ...context, start, end });
  if (!shot) return { problem: 'No camera fits here. Clip in first person works everywhere.' };
  const { clear: free, ...camera } = shot;
  const added = addCamera(clip, { ...createFilmCamera(), ...camera, name: freeCameraName(clip, kind === 'orbit' ? 'Frozen orbit' : camera.name) }, { replaceEmpty: true });
  if (!added) return { problem: 'This film has as many cameras as it can hold.' };
  const id = cameraId(added.camera);
  return { change: { ...clip, ...added, shots: placeShot(undefined, start, end, id, { base: 'pov', duration }) }, camera: id, start, tight: !free };
}
