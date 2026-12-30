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

test('Overpass Creative clears the two projecting clip ends but keeps their backs and the perimeter', async () => {
  const walls = [
    [24.4856, 13.462, -44.9072, 33.7312, 18.6944, -44.704],
    [-13.6144, 9.7536, -54.61, 1.2954, 18.6944, -54.5084],
    [33.6296, 8.9408, -52.0192, 33.7312, 21.9456, -43.8912],
  ];
  const codename = 'csgo_de_overpass';
  const clips = await loadPlayerClips(new Blob([JSON.stringify({ version: 1, codename, scene: hash, walls })]), codename, hash);
  const original = clips.wrap(() => []);
  const creative = clips.wrap(() => [], true);
  for (const [x, z] of [[33.31, -44.8], [0.97, -54.56]]) {
    assert.equal(original(x, z, 0.1).length, 1);
    assert.equal(creative(x, z, 0.1).length, 0);
    assert.equal(creative(x - 2, z, 0.1).length, 1);
  }
  assert.equal(creative(33.68, -46, 0.1).length, 1);
});
