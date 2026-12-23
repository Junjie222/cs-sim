// The film's scene as the app runs it: the staged scene of the open take (staged-scene.mjs) on the map that is loaded, with the guns and
// finishes its people hold loaded when somebody first needs them, and the answers the cameras and the tools ask for.
import { createStagedScene } from './staged-scene.mjs';
import { traceBulletSurface, worldCast } from './match.mjs';
import { nameImpactSurfaces } from './impact-surfaces.mjs';
import { ACTOR_SUBJECT } from './film-actors.mjs';

const FALL_SECONDS = 0.6;

/** What the map answers a scene: bullets, the floor and lines of sight. `map()` is the map that is loaded. */
export function createMapProbe(map) {
  // Weak, so a map that was left is not kept (it is some hundred megabytes) until somebody asks for a line again.
  const casts = new WeakMap();
  const line = (from, vector, far) => {
    const now = map();
    if (!now) return null;
    if (!casts.has(now)) casts.set(now, worldCast(now));
    return casts.get(now)(from, vector, far);
  };
  return {
    cast: line,
    trace({ x, y, z }, yaw, pitch) {
      const now = map();
      const { from, to, impact, impacts } = traceBulletSurface(now, { x, y, z, eyeY: y, yaw, pitch });
      nameImpactSurfaces(impacts, now.wallSurfaces, from);
      return { to, impact, impacts };
    },
    /** The ground at or under a point, from a step above it; null where there is none within three metres. */
    floor(x, y, z) {
      const hit = line([x, y + 0.7, z], [0, -1, 0], 3.7);
      return hit ? y + 0.7 - hit.distance : null;
    },
  };
}

/**
 * `replay()`, `film()` and `map()` are the ones on screen. `loadWeapon(slot)` loads a gun of the map's armory, `loadFinish(slot, id)`
 * decodes a paint, both answering a promise, and `ready()` is called when something arrived and the picture has to be drawn again.
 */
export function createActorHost({ replay, film, map, loadWeapon, loadFinish, ready }) {
  const probe = createMapProbe(map);
  const scene = createStagedScene({ replay, film, scene: map, trace: (from, yaw, pitch) => probe.trace(from, yaw, pitch), floor: probe.floor });
  const paints = new Map(), asked = new Set();
  let checked = null;
  const paintKey = (slot, id) => `${slot}|${id}`;

  /** Asks for what the scene's people hold; cheap when the film's people are the ones it was last asked about. */
  function load(guns = scene.guns()) {
    const now = map();
    for (const { slot, finish } of guns) {
      const key = `${now?.id}|${slot}`;
      if (now?.nativeArmory && !now.weapons.has(slot) && !asked.has(key)) {
        asked.add(key);
        void loadWeapon(slot).catch(() => false).then(() => { asked.delete(key); ready(); });
      }
      if (finish === undefined || finish === 'stock' || paints.has(paintKey(slot, finish))) continue;
      paints.set(paintKey(slot, finish), undefined);
      void loadFinish(slot, finish).then(paint => { paints.set(paintKey(slot, finish), paint ?? null); ready(); }, () => { paints.set(paintKey(slot, finish), null); });
    }
  }
  const viewed = new WeakSet();
  return {
    scene, probe,
    get active() { return scene.active(); },
    /** For finishFramePose: the scene while it has anything in it. */
    staged(view) {
      if (!scene.active()) return checked = null;
      const { actors, cues, actorTakes } = film();
      if (!checked || checked.actors !== actors || checked.cues !== cues || checked.actorTakes !== actorTakes || checked.map !== map()) {
        checked = { actors, cues, actorTakes, map: map() };
        load();
      }
      this.dress(view);
      return scene;
    },
    /** Tells a view where the paints are. */
    dress(view) { if (view?.setStagedFinishes && !viewed.has(view)) { viewed.add(view); view.setStagedFinishes((slot, id) => paints.get(paintKey(slot, id))); } },
    load,
    /** The armory slots that stay loaded, and the textures that stay decoded. */
    slots: () => scene.active() ? [...new Set(scene.guns().map(({ slot }) => slot))] : [],
    paints: () => [...paints.values()].filter(Boolean),
    /** Lets go of paints that nobody wears any more; the caller releases their textures. */
    trimPaints() {
      const wanted = new Set(scene.active() ? scene.guns().map(({ slot, finish }) => paintKey(slot, finish)) : []);
      for (const [key, paint] of paints) if (paint !== undefined && !wanted.has(key)) paints.delete(key);
    },
    /** For the cameras: whoever stands in for `subject` or is an actor, as { x, y, z, yaw, pitch, eyeY, fallen }; undefined when that is somebody of the take. */
    placeOf(subject, seconds) {
      if (!film()?.actors) return subject >= ACTOR_SUBJECT ? null : undefined;
      const person = scene.subjectAt(subject, seconds);
      if (!person) return person === null || subject >= ACTOR_SUBJECT ? null : undefined;
      const part = person.health === 0 ? Math.min(1, Math.max(0, person.deathAge) / FALL_SECONDS) : 0;
      return { x: person.x, y: person.y, z: person.z, yaw: person.yaw, pitch: person.pitch ?? 0, eyeY: person.eyeY, fallen: part * part * (3 - 2 * part) };
    },
    /** Actors a camera can follow besides everybody recorded: [{ id, name }]. */
    people: () => (film()?.actors ?? []).filter(({ of }) => of === undefined).map(({ id, name }) => ({ id: ACTOR_SUBJECT + id, name })),
  };
}
