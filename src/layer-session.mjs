// Playing along with a take: the scene of the open film runs around the live player from the playhead on, everybody recorded and every
// actor doing what he does, and what the player does is recorded on the same clock. The recording becomes an actor of the film. app.mjs
// starts and ends one; this keeps its time, its people and what is heard and burns meanwhile. The people around him are pictures of a
// recording: bullets go through them and they do not see him.
import { botCount } from './camera-subject.mjs';
import { freeActorId, standInOf } from './film-actors.mjs';
import { MAX_PERFORMANCE_SECONDS } from './actor-performance.mjs';
import { replayDuration } from './replay.mjs';
import { createStagedScene } from './staged-scene.mjs';
import { takeEventRows } from './take-event-sources.mjs';
import { takeTimeline } from './utility.mjs';

/** Seconds to get ready in, with the scene standing still. */
export const COUNT_IN = 3;
const SHORTEST = 1;

/** The film with a stand-in for everybody recorded who has none, so all of them are there to draw. */
export function wholeCast(film, take) {
  let actors = [...(film.actors ?? [])];
  for (const of of ['player', ...Array.from({ length: botCount(take) }, (_, bot) => bot)]) {
    if (!standInOf({ actors }, of)) actors = [...actors, { id: freeActorId({ actors }), name: '', of }];
  }
  return { ...film, actors };
}

/** `start` is the take second he comes in at. Null when nothing is left of the take there. `stage` is what createStagedScene wants of the map. */
export function createLayerSession({ take, film, start, ...stage }) {
  const end = Math.min(replayDuration(take), start + MAX_PERFORMANCE_SECONDS);
  if (!(end - start >= SHORTEST)) return null;
  const cast = wholeCast(film, take);
  const scene = createStagedScene({ ...stage, replay: () => take, film: () => cast, alone: true });
  let ready = null, heard = start;
  const merged = { timeline: { effects: [], carves: [], blinds: [], version: 0 }, own: null, version: -1, begun: null };
  const session = {
    start, end, scene,
    /** The count-in runs from `now` on, a second of the running game. */
    count(now) { ready = now + COUNT_IN; heard = start; },
    /** Whole seconds until it runs, 0 when it does. */
    left: now => Math.max(0, Math.ceil(ready - now - 1e-6)),
    /** The second of the take at `now`; it stands at `start` during the count-in. */
    time: now => Math.min(end, start + Math.max(0, now - ready)),
    done: now => start + now - ready >= end - 1e-6,
    /** The stretch of the take since this was last asked, for what is heard: [from, to]. */
    passed(now) { const from = heard; heard = session.time(now); return [from, heard]; },
    /** The grenades of the take among the player's own, on the clock of the running game. Nobody but him is blinded by his. */
    utility(own) {
      if (merged.own === own && merged.version === own.version && merged.begun === ready) return merged.timeline;
      if (merged.begun !== ready) {
        const { effects, carves } = takeTimeline(takeEventRows(scene.take(take)), take.tickRate), shift = ready - start;
        merged.taken = { effects: effects.map(row => ({ ...row, at: row.at + shift, until: row.until + shift, id: -1 - row.id })), carves: carves.map(row => ({ ...row, at: row.at + shift })) };
      }
      Object.assign(merged, { own, version: own.version, begun: ready });
      const inOrder = (one, two) => one.at - two.at;
      merged.timeline = { effects: [...merged.taken.effects, ...own.effects].sort(inOrder), carves: [...merged.taken.carves, ...own.carves].sort(inOrder), blinds: own.blinds, version: merged.timeline.version + 1 };
      return merged.timeline;
    },
  };
  return session;
}

/**
 * Where he comes in: { x, y, z, yaw, pitch }. `camera` is where the editor looks from ({ x, y, z, yaw }) and `player` the recorded one;
 * the first of these that has room for a body and is in sight of where it was asked for wins, and his own place always has room.
 * `stands(point)` answers the standing place at a point or null, `floor(x, y, z)` the ground, `clear(a, b)` whether nothing is between.
 */
export function layerSpot({ camera, player, stands, floor, clear }) {
  const near = Math.hypot(camera.x - player.x, camera.z - player.z) < 1;
  const { yaw } = near ? player : camera, pitch = 0;
  if (!near) {
    const y = floor(camera.x, camera.y - 0.7, camera.z), spot = y !== null && stands({ x: camera.x, y, z: camera.z, yaw, pitch });
    if (spot) return spot;
  }
  const right = [Math.cos(player.yaw), -Math.sin(player.yaw)], back = [Math.sin(player.yaw), Math.cos(player.yaw)];
  for (const [x, z] of [right, right.map(value => -value), back]) {
    const at = { x: player.x + x * 1.2, z: player.z + z * 1.2 }, y = floor(at.x, player.y, at.z);
    if (y === null || Math.abs(y - player.y) > 0.6 || !clear([player.x, player.y + 1.4, player.z], [at.x, y + 1.4, at.z])) continue;
    const spot = stands({ ...at, y, yaw: player.yaw, pitch });
    if (spot) return spot;
  }
  return { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch };
}
