import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { throwGrenade } from '../src/movement.mjs';
import { addToTimeline, createTimeline, predictFlight, DECOY, FLASH, HE, INCENDIARY, MOLOTOV, SMOKE } from '../src/utility.mjs';
import { createUtilityFx, SMOKE_QUALITY } from '../src/utility-fx.mjs';
import { createSpriteList, listSprites, MAX_SPRITES, SPRITE_FLOATS } from '../src/utility-particles.mjs';
import { bakeSmokeVolume, fillSmoke, smokeBaking, smokeFilling } from '../src/utility-smoke.mjs';
import { SPRITE_COLUMNS, SPRITE_ROWS, SPRITES } from '../src/utility-sprites.mjs';

const map = { solids: [{ x: 0, y: -0.5, z: 0, w: 60, h: 1, d: 60 }, { x: 2.2, y: 1.5, z: 0, w: 0.3, h: 3, d: 8 }] };
const timelineOf = (...rows) => {
  const timeline = createTimeline();
  rows.forEach(([slot, seconds, x = 0, z = 0], id) => addToTimeline(timeline, { type: 'detonate', pos: [x, 0.05, z], data: { id, slot, seed: 900 + id * 31, weapon: 0 } }, seconds));
  return timeline;
};
const sprites = (timeline, time, flat) => {
  const list = createSpriteList(), count = listSprites(list, map, timeline, time, flat);
  return list.data.slice(0, count * SPRITE_FLOATS);
};
const everything = () => timelineOf([HE, 1], [FLASH, 1.1, 3], [SMOKE, 1.2, -4], [MOLOTOV, 1.3, 0, 5], [INCENDIARY, 1.4, 5, -5], [DECOY, 1.5, -6, 6]);

test('the sprites of a moment are the same whichever moments were drawn before it', () => {
  const played = everything(), scrubbed = everything(), times = [1.05, 1.3, 2, 4.4, 9, 16.8, 20];
  const forward = times.map(time => sprites(played, time, true));
  const backward = times.toReversed().map(time => sprites(scrubbed, time, true)).toReversed();
  assert.deepEqual(forward, backward);
  assert.ok(forward[2].length > 0);
});

test('sprites stay in their pool, are finite and point at pictures that exist', () => {
  const crowd = timelineOf(...Array.from({ length: 12 }, (_, n) => [n % 2 ? MOLOTOV : SMOKE, 1 + n * 0.1, (n % 4) * 5 - 8, Math.floor(n / 4) * 5 - 5]));
  for (const timeline of [everything(), crowd]) for (let time = 0.9; time < 22; time += 0.37) {
    const data = sprites(timeline, time, true);
    assert.ok(data.length <= MAX_SPRITES * SPRITE_FLOATS);
    for (let at = 0; at < data.length; at += SPRITE_FLOATS) {
      for (let n = 0; n < SPRITE_FLOATS; n++) assert.ok(Number.isFinite(data[at + n]), `${time} ${n}`);
      assert.ok(data[at + 4] >= 0 && data[at + 5] < SPRITE_COLUMNS * SPRITE_ROWS && data[at + 6] >= 0 && data[at + 6] <= 1);
      assert.ok(data[at + 3] > 0 && data[at + 11] > 0 && data[at + 11] <= 1.0001);
    }
  }
  assert.equal(sprites(everything(), 0.5).length, 0, 'nothing before anything went off');
  assert.equal(sprites(everything(), 60).length, 0, 'and nothing long after');
  assert.ok(Object.values(SPRITES).every(cell => cell < SPRITE_COLUMNS * SPRITE_ROWS));
});

test('a smoke is drawn with puffs only at the low setting', () => {
  const timeline = timelineOf([SMOKE, 1]);
  assert.equal(sprites(timeline, 6).length, 0);
  assert.ok(sprites(timeline, 6, true).length > 30 * SPRITE_FLOATS);
  assert.equal(SMOKE_QUALITY.low, null);
  const { medium, high, ultra } = SMOKE_QUALITY;
  assert.ok(medium.steps < high.steps && high.steps < ultra.steps && medium.fineStep > high.fineStep && high.fineStep > ultra.fineStep);
});

test('a smoke worked out in small steps is the same as one worked out at once', () => {
  const drain = steps => { let step, count = 0; do { step = steps.next(); count++; } while (!step.done); return [step.value, count]; };
  const at = { x: 0, y: 0, z: 0 }, [fill, steps] = drain(smokeFilling(map, at));
  assert.ok(steps > 4, 'in more than a few steps');
  assert.deepEqual(fill, fillSmoke(map, at));
  const sun = { x: 0.5, y: 0.8, z: 0.33 }, half = x => x > 0 ? 1 : 0;
  assert.deepEqual(drain(smokeBaking(fill, sun, half))[0], bakeSmokeVolume(fill, sun, half));
});

test('smoke under a roof holds no sun, also not in the empty cells its edge is blended with', () => {
  const fill = fillSmoke(map, { x: 0, y: 0, z: 0 }), sun = { x: 0.5, y: 0.8, z: 0.33 };
  const light = bakeSmokeVolume(fill, sun, () => 0).filter((_, i) => i % 4 === 2);
  assert.ok(bakeSmokeVolume(fill, sun).some((value, i) => i % 4 === 2 && value > 100));
  assert.ok(light.every(value => value < 3), `${Math.max(...light)}`);
});

test('a frame without grenade effects costs no draw, target or camera move', () => {
  const scene = new THREE.Scene(), fx = createUtilityFx({ map, scene }), camera = new THREE.PerspectiveCamera();
  const renderer = new Proxy({}, { get(_, name) { throw new Error(`the renderer was asked for ${String(name)}`); } });
  const flying = [{ id: 1, slot: HE, x: 0, y: 1, z: 0, age: 0.4 }];
  // Long enough for the targets of earlier effects to be given back.
  for (let n = 0; n < 1300; n++) fx.begin(renderer, camera, { utility: { timeline: createTimeline() }, utilityTime: n, weapon: 0 });
  for (const utility of [undefined, { timeline: null }, { timeline: createTimeline(), quality: 'high' }, { timeline: timelineOf([SMOKE, 1]), quality: 'high' }]) {
    const pose = { utility, utilityTime: 40, thrownGrenades: flying, weapon: 0 };
    assert.equal(fx.active(pose), false);
    fx.render(renderer, camera, pose);
    fx.whiteOut(renderer, camera, pose, () => assert.fail('nothing to show'));
    assert.equal(fx.showHelpers(pose, 100, 100), false);
    assert.equal(fx.grenades(pose), flying);
  }
  assert.equal(scene.children.length, 0);
  fx.dispose();
});

test('an HE shakes the camera of the frame and leaves it where it was', () => {
  const fx = createUtilityFx({ map, scene: new THREE.Scene() }), camera = new THREE.PerspectiveCamera();
  camera.position.set(2, 1.6, 0);
  camera.rotation.set(0.1, 0.4, 0);
  const before = [...camera.position.toArray(), ...camera.quaternion.toArray()];
  const pose = { utility: { timeline: timelineOf([HE, 1]), quality: 'high' }, utilityTime: 1.05, weapon: 0 };
  fx.begin(null, camera, pose);
  const moved = camera.position.toArray();
  assert.ok(Math.hypot(...moved.map((value, axis) => value - before[axis])) > 0.002, 'it moves');
  fx.end(camera);
  [...camera.position.toArray(), ...camera.quaternion.toArray()].forEach((value, n) => assert.ok(Math.abs(value - before[n]) < 1e-9));
  camera.position.set(200, 1.6, 0);
  fx.begin(null, camera, pose);
  assert.equal(camera.position.x, 200, 'not from far away');
  fx.dispose();
});

test('the canister of a smoke and a decoy are drawn while they work', () => {
  const fx = createUtilityFx({ map, scene: new THREE.Scene() }), utility = { timeline: timelineOf([SMOKE, 1], [DECOY, 1, 3], [HE, 1, 6]), quality: 'high' };
  const at = utilityTime => fx.grenades({ utility, utilityTime }).map(({ slot }) => slot);
  assert.deepEqual(at(5), [SMOKE, DECOY]);
  assert.deepEqual(at(0.5), []);
  assert.deepEqual(at(17), [SMOKE], 'the decoy has blown up');
});

test('the path of a held grenade and the marks of thrown ones are in the world only while they are asked for', () => {
  const scene = new THREE.Scene(), fx = createUtilityFx({ map, scene });
  const still = { x: -10, y: 0, z: 6, vx: 0, vy: 0, vz: 0 };
  const preview = predictFlight(map, throwGrenade(map, -1, SMOKE, still, 1.62, { yaw: 0.4, pitch: 0.15 }, 0.5), { every: 4 });
  const marks = [{ slot: HE, x: 1, y: 0, z: 1 }, { slot: MOLOTOV, x: -3, y: 0, z: 2 }];
  assert.equal(fx.showHelpers({ utility: { preview, marks }, weapon: SMOKE }, 1920, 1080), true);
  const group = scene.children[0], [line, rings] = group.children;
  assert.equal(line.geometry.drawRange.count, (preview.points.length / 3 - 1) * 6);
  assert.equal(rings.count, 1 + Math.min(12, preview.bounces.length) + marks.length);
  assert.ok(line.geometry.attributes.position.array.every(Number.isFinite) && line.geometry.attributes.toward.array.every(Number.isFinite));
  const drawn = [...line.geometry.attributes.position.array.slice((preview.points.length / 3 - 1) * 6, preview.points.length * 2)].slice(0, 3);
  [preview.end.x, preview.end.y, preview.end.z].forEach((value, axis) => assert.ok(Math.abs(drawn[axis] - value) < 1e-3, 'it ends where the grenade does'));
  assert.equal(fx.showHelpers({ utility: { preview, marks }, weapon: SMOKE }, 1920, 1080), false, 'the same picture as before');
  assert.equal(fx.showHelpers({ utility: { preview, marks }, weapon: SMOKE }, 1280, 720), true, 'the line is as wide as the picture asks for');
  assert.equal(fx.showHelpers({ utility: { marks }, weapon: 0 }, 1920, 1080), true);
  assert.equal(line.visible, false);
  assert.equal(rings.count, marks.length);
  assert.equal(fx.showHelpers({ utility: { marks }, weapon: 0 }, 1920, 1080), false, 'marks alone do not change the picture');
  marks.push({ slot: HE, x: 4, y: 0, z: 4 });
  assert.equal(fx.showHelpers({ utility: { marks }, weapon: 0 }, 1920, 1080), true);
  assert.equal(rings.count, marks.length);
  assert.equal(fx.showHelpers({ utility: {}, weapon: 0 }, 1920, 1080), true, 'the picture changes once more');
  assert.equal(group.visible, false);
  assert.equal(fx.showHelpers({ utility: {}, weapon: 0 }, 1920, 1080), false);
  fx.dispose();
  assert.equal(scene.children.length, 0);
});
