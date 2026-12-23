// What the camera tools ask the app for: who is in the take, where their body parts are drawn, and how far a line through the map is free.
import { botCount, BONE_NAMES, createCameraSubjects } from './camera-subject.mjs';
import { chaseCamera, chaseReach, fovFromVertical, WIDE_VERTICAL_FOV } from './chase-camera.mjs';
import { defaultEyeY } from './crouch-view.mjs';
import { sampleReplay } from './replay.mjs';
import { worldCast } from './match.mjs';

/**
 * `replay()`, `view()` and `map()` are the ones on screen, `ragdoll()` the take's own, `fov()` the first-person field of view (the width of
 * a 4:3 picture) and `botName(index)` a bot's name in this take. `actors()` is the film's scene (actor-host.mjs), once it is there.
 */
export function createCameraHost({ replay, view, map, ragdoll = () => undefined, fov = () => 90, botName = index => `Bot ${index + 1}`, actors = () => null }) {
  // A frame asks for one or two parts of one body, often the same twice (the picture, then the sound): the last answer is kept.
  let last = { take: null, seconds: Number.NaN, subject: null, bone: null, place: null };
  function boneAt(subject, bone, seconds) {
    const take = replay(), drawn = view();
    if (!take || !drawn?.bodyPart) return null;
    if (last.take === take && lastView?.deref() === drawn && last.film === actors()?.scene.film() && last.seconds === seconds && last.subject === subject && last.bone === bone && last.place) return last.place;
    const pose = Object.assign(sampleReplay(take, seconds, { smooth: true }), { ragdoll: ragdoll() });
    const staged = actors()?.scene;
    if (staged?.active()) staged.frame(pose, seconds);
    if (lastView?.deref() !== drawn) lastView = new WeakRef(drawn);
    last = { take, film: staged?.film(), seconds, subject, bone, place: drawn.bodyPart(pose, subject, BONE_NAMES[bone], seconds) };
    return last.place;
  }
  const subjects = createCameraSubjects({ take: replay, boneAt, fov, staged: (subject, seconds) => actors()?.placeOf(subject, seconds) });
  let listed = { take: null, rows: [] };
  const casts = new WeakMap();   // a map that was left is let go
  let lastView = null;           // weak as well: a view holds its map
  return {
    subjectAt: subjects.at, eyesAt: subjects.eyesAt,
    /** The name of `subject` when they lie dead at take second `seconds`, or null. */
    downAt(seconds, subject) { return subjects.downAt(seconds, subject) ? this.actors().find(({ id }) => id === subject)?.name ?? 'That player' : null; },
    /** Where the game's Follow or Wide camera is at take second `seconds`, as a camera pose: what view.mjs draws. */
    chaseAt(mode, seconds) {
      const now = map(), take = replay();
      if (!take?.frames?.length || !now) return null;
      const pose = sampleReplay(take, seconds, { smooth: true });
      const fallen = pose.health === 0 ? Math.min(1, Math.max(0, (pose.deathAge ?? Infinity) / 0.48)) : 0;
      const spot = chaseCamera(mode, { ...pose, eye: pose.eyeY ?? defaultEyeY(pose), stance: pose.stanceBlend ?? Number(Boolean(pose.crouched)), fall: fallen * fallen * (3 - 2 * fallen) },
        now.nearbySolids?.(pose.x, pose.z, chaseReach(mode) + 1) ?? now.solids ?? []);
      return { ...spot, roll: 0, fov: mode === 'wide' ? fovFromVertical(WIDE_VERTICAL_FOV) : fov() };
    },
    /** [{ id, name }]: the recorded player (no id), every bot and the film's actors. */
    actors() {
      const take = replay();
      if (listed.take !== take) listed = { take, rows: [{ id: undefined, name: 'The player' }, ...Array.from({ length: botCount(take) }, (_, id) => ({ id, name: botName(id) || `Bot ${id + 1}` }))] };
      const more = actors()?.people() ?? [];
      return more.length ? [...listed.rows, ...more] : listed.rows;
    },
    /** How many metres from `from` towards `to` are free of walls, at most their distance. */
    clear(from, to) {
      const vector = to.map((value, axis) => value - from[axis]);
      const length = Math.hypot(...vector);
      const now = map();
      if (!now || length < 1e-6) return length;
      if (!casts.has(now)) casts.set(now, worldCast(now));
      return casts.get(now)(from, vector.map(value => value / length), length)?.distance ?? length;
    },
  };
}
