import assert from 'node:assert/strict';
import test from 'node:test';
import { bloodImpacts, bloodRandom, decalFrame } from '../src/blood.mjs';
import { bloodOpacity } from '../src/blood-decals.mjs';

// A room: floor at y = 0 everywhere, a wall whose face is at x = 3 (solid beyond it).
function room({ wallX = 3, floor = 0, edgeZ = Infinity } = {}) {
  return (origin, dir, max) => {
    let best = null;
    const consider = (distance, normal) => {
      if (distance > 0.005 && distance <= max && (!best || distance < best.distance)) best = { distance, normal };
    };
    if (dir[1] < 0 && origin[1] > floor) {
      const d = (floor - origin[1]) / dir[1];
      const z = origin[2] + dir[2] * d;
      if (z < edgeZ) consider(d, [0, 1, 0]);
    }
    if (dir[0] > 0 && origin[0] < wallX) {
      const d = (wallX - origin[0]) / dir[0];
      const y = origin[1] + dir[1] * d;
      if (y > floor) consider(d, [-1, 0, 0]);
    }
    return best;
  };
}

test('a body hit sprays blood on the floor past the victim and on the wall behind', () => {
  const impacts = bloodImpacts({ hit: [1.5, 1.3, 0], vector: [1, 0, 0], damage: 30, zone: 'chest', cast: room() });
  const floor = impacts.filter(ev => ev.kind === 'bloodfloor');
  const wall = impacts.filter(ev => ev.kind === 'blood');
  assert.equal(floor.length, 1);
  assert.ok(Math.abs(floor[0].pos[1]) < 1e-9, 'on the floor');
  assert.ok(floor[0].pos[0] > 1.5 && floor[0].pos[0] < 3, 'past the victim and short of the wall');
  assert.ok(floor[0].delay >= 0.5 && floor[0].delay <= 0.75);
  assert.ok(floor[0].life >= 5 && floor[0].life <= 20);
  assert.ok(wall.length >= 1 && wall.length <= 4);
  for (const ev of wall) {
    assert.ok(Math.abs(ev.pos[0] - 3) < 1e-9, 'on the wall face');
    assert.deepEqual(ev.normal, [-1, 0, 0]);
    assert.ok(ev.tile >= 8 && ev.tile < 62);
  }
});

test('the same hit always bleeds the same way, and weak hits bleed less', () => {
  const args = { hit: [1.5, 1.3, 0], vector: [1, 0, 0], damage: 30, zone: 'head', cast: room() };
  assert.deepEqual(bloodImpacts(args), bloodImpacts(args));
  const weak = bloodImpacts({ ...args, damage: 8 }).filter(ev => ev.kind === 'blood');
  assert.ok(weak.length <= 1);
  assert.deepEqual(bloodImpacts({ ...args, damage: 0 }), []);
});

test('blood never lands beyond a wall and never hangs off a ledge', () => {
  const near = bloodImpacts({ hit: [2.7, 1.3, 0], vector: [1, 0, 0], damage: 30, zone: 'leg', cast: room() });
  for (const ev of near.filter(e => e.kind === 'bloodfloor')) assert.ok(ev.pos[0] < 3);
  // The floor ends 5 cm past where the drop lands: any floor decal must have shrunk or gone.
  const ledge = room({ wallX: 50, edgeZ: 0.05 });
  for (const ev of bloodImpacts({ hit: [0, 1.3, 0], vector: [1, 0, 0], damage: 30, zone: 'chest', cast: ledge })) {
    if (ev.kind === 'bloodfloor') assert.ok(ev.size * 0.34 <= 0.1, `size ${ev.size}`);
  }
});

test('decal axes form a right-handed frame whose top follows the spin', () => {
  for (const n of [[0, 1, 0], [-1, 0, 0], [0, 0, 1], [0.6, 0.8, 0]]) {
    const { right, up, normal } = decalFrame(n, 0.7);
    const crossed = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
    crossed.forEach((v, i) => assert.ok(Math.abs(v - normal[i]) < 1e-9));
  }
  assert.ok(decalFrame([-1, 0, 0], 0).up[1] > 0.99, 'wall decals stand upright at spin 0');
});

test('floor blood fades in after it lands and out at the end of its life; wall blood fades like a hole', () => {
  const floor = { kind: 'bloodfloor', tile: 6, delay: 0.6, life: 8 };
  assert.equal(bloodOpacity({ ...floor, age: 0.5 }), 0);
  assert.ok(bloodOpacity({ ...floor, age: 0.67 }) > 0.4 && bloodOpacity({ ...floor, age: 0.67 }) < 0.6);
  assert.equal(bloodOpacity({ ...floor, age: 4 }), 1);
  assert.equal(bloodOpacity({ ...floor, age: 8.7 }), 0);
  assert.equal(bloodOpacity({ kind: 'blood', age: 10 }), 1);
  assert.equal(bloodOpacity({ kind: 'blood', age: 46 }), 0);
  assert.notEqual(bloodRandom(1, 2, 3)(), bloodRandom(1, 2, 4)());
});
