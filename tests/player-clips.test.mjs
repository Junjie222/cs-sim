import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPlayerClips } from '../src/player-clips.mjs';
import { createPlayer, stepPlayer } from '../src/movement.mjs';

const hash = 'a'.repeat(64);
const panel = [-3, 0, -8, 3, 4, -8];
const pack = (walls = [panel]) => new Blob([JSON.stringify({
  version: 1, codename: 'de_test', scene: hash, walls,
})]);

test('player barriers stop players on either side of cell boundaries without changing world queries', async () => {
  const clips = await loadPlayerClips(pack(), 'de_test', hash);
  const floor = Object.freeze([{ x: 0, y: -0.5, z: -8, w: 40, h: 1, d: 40 }]);
  const nearby = clips.wrap(() => floor);
  assert.equal(nearby(0,-8,1,5,6), floor);
  assert.equal(nearby(0,-9,3,1,2).length, 2);
  for (const dir of [1,-1]) for (const x of [0, 4]) {
    const p = createPlayer({ x, y: 0, z: -8 + dir, yaw: dir === 1 ? 0 : Math.PI });
    for (let i=0; i<64; i++) stepPlayer(p, { forward: 1 }, nearby(p.x,p.z,1,-1,2));
    const distance = dir * (p.z + 8);
    assert.ok(x === 0 ? distance > .3 && distance < .35 : distance < -1);
  }
  assert.equal(floor.length, 1);
});

test('wrong map, wrong scene and malformed or oversized wall lists cannot inject player collision', async () => {
  assert.equal(await loadPlayerClips(pack(), 'other', hash), undefined);
  assert.equal(await loadPlayerClips(pack(), 'de_test', 'f'.repeat(64)), undefined);
  for (const walls of [[panel, [1]], [[0,0,0,1,-1,2]], [[-9999,0,-9999,9999,4,9999]], Array(60001).fill(panel)]) {
    assert.equal(await loadPlayerClips(pack(walls), 'de_test', hash), undefined);
  }
});
