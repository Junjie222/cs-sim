import test from 'node:test';
import assert from 'node:assert/strict';
import { removeActors } from '../src/actor-removal.mjs';
import { createFilm } from '../src/film-model.mjs';
import { freeActorId } from '../src/film-actors.mjs';

const spot = { x: 0, y: 0, z: 0, yaw: 0 };
const base = createFilm();
const film = { ...base, actors: [{ id: 1, name: 'A', spot, aim: { who: 18 } }, { id: 2, name: 'B', spot }],
  cues: [{ id: 1, t: 1, kind: 'shot', x: 0, y: 0, z: 0, who: 18 }, { id: 2, t: 2, kind: 'smoke', x: 0, y: 0, z: 0 }],
  camera: { ...base.camera, id: 1, rig: 'follow', subject: 18, bone: 'head', keys: [{ t: 0, x: 0, y: 2, z: 4, yaw: 0, pitch: 0, roll: 0, fov: 75, anchor: spot }] },
  others: [{ ...base.camera, id: 2, rig: 'watch', subject: 17, keys: [] }],
  look: { ...base.look, focusOn: 'bot:18', hide: 'bot:17,bot:18' },
  lookTracks: { focusOn: [{ t: 0, v: 'player' }, { t: 1, v: 'bot:18' }], hide: [{ t: 0, v: 'bot:18' }] } };

test('nothing in the film names an actor who is gone, so the next one starts clean', () => {
  const next = { ...film, ...removeActors(film, [2], () => ({ x: 10, y: 0, z: 0, yaw: 0 })) };
  assert.equal(freeActorId(next), 2);
  assert.doesNotMatch(JSON.stringify(next), /bot:18|"who":18|"subject":18/);
  assert.deepEqual([next.look.focusOn, next.look.hide, next.lookTracks.hide[0].v, next.lookTracks.focusOn.map(({ v }) => v)], ['distance', 'bot:17', '', ['player', 'distance']]);
  assert.deepEqual(next.cues.map(({ id }) => id), [2]);
  assert.equal(next.actors[0].aim, undefined);
});
test('the camera that followed them stays where it is seen and flies its own path', () => {
  const { camera } = removeActors(film, [2], () => ({ x: 10, y: 0, z: 0, yaw: 0 }));
  assert.equal(camera.rig, 'own');
  assert.ok(!('subject' in camera) && !('bone' in camera));
  assert.deepEqual([camera.keys[0].x, camera.keys[0].z], [10, 4]);
});
test('what does not name them stays the same object', () => {
  assert.deepEqual(Object.keys(removeActors({ ...film, look: base.look, lookTracks: {}, cues: undefined, camera: base.camera, others: undefined }, [2])), ['actors']);
  const patch = removeActors(film, [1], () => null);
  assert.equal(patch.others[0].rig, 'own');
  assert.ok(!('camera' in patch) && !('cues' in patch));
  assert.equal(patch.look.focusOn, 'bot:18');
});
