import assert from 'node:assert/strict';
import { test } from 'node:test';
import { climb, pushOff } from '../src/ladder-climb.mjs';

const U = 39.37007874;
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what}: ${a}, wanted ${b} +- ${e}`);
const S = 200 / U, D = Math.PI / 180;
const same = (got, want, what) => { for (const k of ['x', 'y', 'z']) near(got[k], want[k], 1e-9, `${what} ${k}`); };
// The ladder faces +z; the player looks at it along -z with yaw 0.
const face = more => climb({ forward: 0, strafe: 0, yaw: 0, pitch: 0, nx: 0, nz: 1, speed: S, atFoot: false, ...more });
test('straight up, straight down, sideways, standing still', () => {
  same(face({ forward: 1 }), { x: 0, y: S, z: 0 }, 'up'); same(face({ forward: -1 }), { x: 0, y: -S, z: 0 }, 'down');
  same(face({ strafe: 1 }), { x: S, y: 0, z: 0 }, 'right'); same(face({}), { x: 0, y: 0, z: 0 }, 'still');
  assert.equal(face({ forward: 1 }).leaves, false);
});
test('looking up while pushing adds the up part to what goes into the ladder', () => {
  same(face({ forward: 1, pitch: 30 * D }), { x: 0, y: S * (Math.cos(30 * D) + 0.5), z: 0 }, 'up');
  same(face({ forward: 1, pitch: -90 * D }), { x: 0, y: -S, z: 0 }, 'looking down');
});
test('a diagonal is the sum of both keys', () => {
  // 45 degrees to the left with forward and right held: both push into the ladder.
  same(face({ forward: 1, strafe: 1, yaw: 45 * D }), { x: 0, y: S * Math.SQRT2, z: 0 }, 'fast ladder');
});
test('sideways drift is a fifth when pushing mostly in, whole otherwise', () => {
  same(face({ forward: 1, yaw: 30 * D }), { x: -S * 0.5 * 0.2, y: S * Math.cos(30 * D), z: 0 }, 'mostly in');
  same(face({ forward: 1, yaw: 60 * D }), { x: -S * Math.sin(60 * D), y: S * 0.5, z: 0 }, 'mostly along');
  same(face({ forward: 1, yaw: 120 * D }), { x: -S * Math.sin(120 * D), y: -S * 0.5, z: 0 }, 'away');
});
test('any wall direction gives the same, turned', () => {
  const a = 0.7, nx = Math.sin(a), nz = Math.cos(a), v = climb({ forward: 1, strafe: -0.5, yaw: a + 0.9, pitch: 0.2, nx, nz, speed: S, atFoot: false });
  const b = face({ forward: 1, strafe: -0.5, yaw: 0.9, pitch: 0.2 });
  near(v.x * nx + v.z * nz, 0, 1e-9, 'stays on it'); near(v.y, b.y, 1e-9, 'up'); near(Math.hypot(v.x, v.z), Math.hypot(b.x, b.z), 1e-9, 'sideways');
});
test('on the floor: away walks off, down stops, up climbs', () => {
  const off = face({ forward: -1, atFoot: true }); same(off, { x: 0, y: 0, z: S }, 'off'); assert.equal(off.leaves, true);
  const slant = face({ forward: 1, yaw: 120 * D, atFoot: true }); same(slant, { x: -S * Math.sin(120 * D), y: 0, z: S }, 'slanted off');
  same(face({ forward: 1, pitch: -90 * D, atFoot: true }), { x: 0, y: 0, z: 0 }, 'down into the floor'); same(face({ forward: 1, atFoot: true }), { x: 0, y: S, z: 0 }, 'up');
});
test('a jump leaves straight out at 270', () => same(pushOff(0.6, -0.8), { x: 0.6 * 270 / U, y: 0, z: -0.8 * 270 / U }, 'jump'));
