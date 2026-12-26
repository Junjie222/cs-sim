import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createImpactFx } from '../src/impact-fx.mjs';
import { BULLET_MARKS, CASINGS, DEBRIS, DECAL_ATLAS, PARTICLE_ATLAS, PICTURES, TRACERS, WEAPON_SHOTS } from '../src/impact-fx-table.mjs';
import { barrelSmokeAt, buildDebris, casingAt, casingPath, DEBRIS_FLOATS, DEBRIS_SECONDS, debrisOf, MARK_SECONDS, markOf, markOpacity, seedOf, thrown, tracerAt, tracerOf,
  wispAt } from '../src/impact-motion.mjs';
import { grazeOf, IMPACT_SURFACES, nameImpactSurfaces, surfaceOfImpact } from '../src/impact-surfaces.mjs';
import { sampleReplay } from '../src/replay.mjs';
import { createShotLog, IMPACT_SECONDS, MAX_IMPACTS, shotsUntil, takeShots } from '../src/shot-log.mjs';
import { checkedTakeEvent } from '../src/take-events.mjs';
import { wallSurfaceFor } from '../src/wall-surfaces.mjs';

const wall = (x, fields = {}) => ({ pos: [x, 1.5, -6], normal: [0, 0, 1], kind: 'wall', ...fields });
const floorCast = (origin, way, reach) => way[1] < 0 && origin[1] > 0 && origin[1] <= reach ? { distance: origin[1], normal: [0, 1, 0] } : null;

test('every surface has its own mark and debris in the exported tables', () => {
  for (const [name, { decal, fx, graze }] of Object.entries(IMPACT_SURFACES)) {
    if (decal) assert.ok(BULLET_MARKS[decal]?.marks.length, `${name} has a mark`);
    if (graze) assert.ok(BULLET_MARKS[graze]?.marks.length, `${name} has a scrape`);
    assert.ok(DEBRIS[fx]?.length, `${name} throws something up`);
  }
  for (const { marks } of Object.values(BULLET_MARKS)) {
    for (const mark of marks) {
      assert.ok(mark.tile < DECAL_ATLAS.columns * DECAL_ATLAS.rows);
      assert.ok(mark.width > 0.03 && mark.width < 0.4 && mark.variance < mark.width);
    }
  }
  for (const layers of Object.values(DEBRIS)) {
    for (const layer of layers) {
      const [column, row, cells, frames] = PICTURES[layer.picture];
      assert.ok(column + cells * (frames > 1 ? frames : 1) <= PARTICLE_ATLAS.columns && row + cells <= PARTICLE_ATLAS.rows);
    }
  }
  for (const [name, { tracer, casing }] of Object.entries(WEAPON_SHOTS)) {
    assert.ok(TRACERS[tracer], `${name} has a tracer`);
    if (casing) assert.ok(CASINGS[casing], `${name} throws a casing`);
  }
});

test('what a bullet hit decides the mark, the debris and the far side', () => {
  assert.equal(debrisOf(wall(0), 'metal'), 'metal');
  assert.equal(debrisOf(wall(0), 'nothing known'), 'concrete');
  assert.equal(debrisOf({ ...wall(0), kind: 'flesh' }), 'flesh');
  assert.equal(debrisOf({ ...wall(0), kind: 'headshot' }), 'headshot');
  assert.equal(debrisOf({ ...wall(0), kind: 'headshot', surface: 'helmet' }), 'helmet');
  assert.equal(debrisOf({ ...wall(0), kind: 'blood' }), null);
  assert.equal(markOf(wall(0), 'water'), null);
  assert.equal(markOf(wall(0), 'glass').overlay, true);
  assert.equal(markOf(wall(0), 'concrete').overlay, false);
  const metal = new Set(BULLET_MARKS.metal.marks.map(mark => mark.tile)), scraped = new Set(BULLET_MARKS.metal_grazing.marks.map(mark => mark.tile));
  assert.ok(metal.has(markOf(wall(0), 'metal').tile));
  const scrape = markOf(wall(0, { graze: 1.25 }), 'metal');
  assert.ok(scraped.has(scrape.tile));
  assert.equal(scrape.spin, 1.25, 'a scrape lies along the bullet');
  const near = buildDebris(wall(3), 'metal'), far = buildDebris({ ...wall(3), kind: 'exit' }, 'metal');
  assert.ok(far.length < near.length && far.length > 0);
});

test('a map material names the surface, and a steep shot scrapes it', () => {
  assert.equal(wallSurfaceFor('materials/de_nuke/metal/corrugated_wall'), 'metalpanel');
  assert.equal(surfaceOfImpact({ pos: [0, 0, 0], surface: 'wood' }), 'wood');
  assert.equal(surfaceOfImpact({ pos: [0, 0, 0] }), 'concrete');
  assert.equal(grazeOf([0, 0, 1], [0, 0, 5], [0, 0, 0]), undefined, 'straight on');
  const along = grazeOf([0, 0, 1], [-10, 0, 1], [0, 0, 0]);
  assert.ok(Math.abs(Math.abs(along) - Math.PI / 2) < 1e-9, 'sideways along the wall');
  assert.ok(Math.abs(grazeOf([0, 0, 1], [0, -10, 1], [0, 0, 0])) < 1e-9, 'straight up it');
  const walls = { names: ['metal'], surfaces: new Uint8Array([0]), bounds: new Float32Array([-1, -1, -0.1, 1, 1, 0]), cells: new Map() };
  for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) walls.cells.set(x * 100003 + z, [0]);
  const straight = { pos: [0, 0, 0], normal: [0, 0, 1], kind: 'wall' }, scraped = { ...straight }, body = { ...straight, kind: 'flesh' };
  nameImpactSurfaces([straight, body], walls, [0, 0, 5]);
  nameImpactSurfaces([scraped], walls, [-10, 0, 1]);
  assert.deepEqual([straight.surface, straight.graze], ['metal', undefined]);
  assert.equal(scraped.surface, 'metal');
  assert.ok(Number.isFinite(scraped.graze));
  assert.equal(body.surface, undefined);
});

test('marks hold, then fade and are gone', () => {
  assert.equal(markOpacity(-0.1), 0);
  assert.equal(markOpacity(0), 1);
  assert.equal(markOpacity(38), 1);
  assert.ok(markOpacity(42) > 0 && markOpacity(42) < 1);
  assert.equal(markOpacity(MARK_SECONDS), 0);
});

test('debris is the same for the same hole, live or read back from a take', () => {
  const live = wall(1.23449), kept = wall(1.234);
  assert.equal(seedOf(live.pos), seedOf(kept.pos));
  assert.notEqual(seedOf(live.pos), seedOf(wall(1.236).pos));
  const a = buildDebris(live, 'concrete'), b = buildDebris(kept, 'concrete');
  assert.equal(a.length, b.length);
  for (let n = 0; n < a.length; n++) assert.ok(Math.abs(a[n] - b[n]) < 0.001);
  assert.notDeepEqual(buildDebris(wall(5), 'concrete'), a);
  let fastest = 0;
  for (let at = 0; at < a.length; at += DEBRIS_FLOATS) {
    assert.ok(a[at + 6] >= 0, 'nothing starts into the wall');
    assert.ok(a[at + 8] > 0 && a[at + 8] <= DEBRIS_SECONDS.concrete);
    fastest = Math.max(fastest, a[at + 6]);
  }
  assert.ok(fastest > 2);
});

test('the sparks of metal are thin tapered streaks, and a size that leans in the game leans here', () => {
  // Those of metal run to a point, and are the fourth and fifth of their row of pictures: lines, not blocks.
  const streaks = DEBRIS.metal.filter(layer => layer.picture === 'sparks');
  assert.deepEqual(streaks.map(layer => [layer.taper, layer.pick]), [[[1, 0], [3, 3]], [[1, 0], [4, 4]]]);
  const bits = buildDebris(wall(0), 'metal');
  assert.deepEqual([...bits.slice(30, 32)], [1, 0]);
  // The chips of a brick: two in three are smaller than the middle of their range, not one in two.
  const [chips] = DEBRIS.brick, [low, high, lean] = chips.radius;
  assert.equal(lean, 2);
  let small = 0, all = 0;
  for (let n = 0; n < 200; n++) {
    const thrownUp = buildDebris(wall(n * 0.37), 'brick');
    for (let bit = 0; bit < chips.count[0]; bit++, all++) {
      const radius = thrownUp[bit * DEBRIS_FLOATS + 12];
      assert.ok(radius >= low - 1e-6 && radius <= high + 1e-6);
      small += radius < (low + high) / 2;
    }
  }
  assert.ok(Math.abs(small / all - Math.SQRT1_2) < 0.03, `${small / all}`);
});

test('something thrown slows down and falls as its closed form says', () => {
  // Compared with stepping the same motion in small steps.
  let speed = 6, height = 0;
  for (let n = 0; n < 5000; n++) {
    speed += (-15 - 1.5 * speed) * 0.0002;
    height += speed * 0.0002;
  }
  assert.ok(Math.abs(thrown(6, -15, 1.5, 1) - height) < 0.01);
  assert.equal(thrown(3, 0, 0, 2), 6);
});

test('tracers fly at the speed of their gun and never reach back behind it', () => {
  const { speed, trail } = TRACERS.assrifle, far = 90;
  const early = tracerAt('assrifle', 0.05, far), late = { ...tracerAt('assrifle', 0.15, far) };
  assert.ok(Math.abs(early.head - speed * 0.05) < 1e-9);
  assert.ok(late.head - late.tail <= speed * trail[1]);
  assert.ok(late.tail > 0 && late.head < far);
  assert.equal(tracerAt('assrifle', 0.05, 5), null, 'it has arrived');
  assert.equal(tracerAt('assrifle', -0.01, far), null);
  assert.equal(tracerAt('assrifle', far / speed * 0.1, far), null, 'not seen right at the muzzle');
  for (let n = 1; n < 40; n++) {
    const now = tracerAt('pistol', n * 0.002, 40);
    if (now) assert.ok(now.tail >= 0 && now.tail <= now.head && now.alpha > 0 && now.alpha <= 1);
  }
  assert.ok(wispAt(1).radius > wispAt(0.3).radius);
  assert.equal(wispAt(2), null);
});

test('one rifle bullet in three shows a tracer, and none with a silencer on', () => {
  const shots = Array.from({ length: 3000 }, (_, n) => ({ end: [n * 0.137, 1 + n * 0.011, -20 + n * 0.003] }));
  const share = (name, fields = {}) => shots.filter(shot => tracerOf({ ...shot, ...fields }, name)).length / shots.length;
  assert.ok(Math.abs(share('AK-47') - 1 / 3) < 0.04);
  assert.equal(share('AWP'), 1);
  assert.equal(share('USP-S'), 0);
  assert.equal(share('USP-S', { unsilenced: true }), 1);
  assert.equal(share('MP5-SD'), 0);
  assert.equal(share('Vandal'), 1, 'a gun Counter-Strike does not have shows every shot');
});

test('a casing leaves to the right, bounces and comes to rest on the floor', () => {
  const shot = { start: [0, 1.5, 0], end: [0, 1.5, -20] };
  const path = casingPath(shot, 'AK-47', floorCast);
  assert.equal(path.casing, 'rifle');
  assert.ok(path.legs.length >= 3 && Number.isFinite(path.rests));
  assert.equal(casingAt(path, 0.01), null, 'not out of the gun yet');
  const at = age => { const now = casingAt(path, age, { pos: [0, 0, 0] }); return now && { ...now, pos: [...now.pos] }; };
  assert.ok(at(0.1).pos[0] > 0.2, 'to the right');
  let before = at(0.041);
  for (let age = 0.05; age < path.life; age += 0.005) {
    const now = at(age);
    assert.ok(now.pos[1] > 0, 'never through the floor');
    assert.ok(Math.hypot(...now.pos.map((v, axis) => v - before.pos[axis])) < 0.08, 'never jumps');
    before = now;
  }
  assert.equal(before.lying, 1);
  assert.deepEqual(at(1.7).pos, at(2.4).pos);
  assert.equal(at(path.delay + path.life + 0.01), null);
  // Asked for in any order it is the same.
  assert.deepEqual(at(0.4), at(0.4));
  assert.ok(casingAt(casingPath(shot, 'AK-47', floorCast, { mirrored: true }), 0.2).pos[0] < -0.2, 'a gun in the left hand throws it left');
  assert.ok(casingPath(shot, 'AWP', floorCast).delay > 0.5, 'a bolt has to be worked first');
  assert.equal(casingPath(shot, 'R8 Revolver', floorCast), null, 'a revolver keeps its casings');
  assert.equal(casingPath(shot, 'Vandal', floorCast), null);
});

test('a casing thrown at a wall comes back from it', () => {
  const beside = (origin, way, reach) => way[0] > 0.5 && 0.8 - origin[0] <= reach ? { distance: 0.8 - origin[0], normal: [-1, 0, 0] } : floorCast(origin, way, reach);
  const path = casingPath({ start: [0, 1.5, 0], end: [0, 1.5, -20] }, 'AK-47', beside);
  for (let age = 0.05; age < path.life; age += 0.01) assert.ok(casingAt(path, age).pos[0] < 0.81);
});

test('a barrel smokes after quick shots, not after slow ones', () => {
  const log = createShotLog();
  for (let n = 0; n < 9; n++) log.add({ seconds: 10 + n * 0.1, start: [0, 1, 0], end: [0, 1, -9], weapon: 0 });
  assert.equal(log.rows.findIndex(row => row.smokes), 3);
  const slow = createShotLog();
  for (let n = 0; n < 9; n++) slow.add({ seconds: n * 1.2, start: [0, 1, 0], end: [0, 1, -9], weapon: 0 });
  assert.equal(slow.rows.some(row => row.smokes), false);
  // Each shooter has a barrel of its own.
  const two = createShotLog();
  for (let n = 0; n < 6; n++) two.add({ seconds: n * 0.1, start: [0, 1, 0], end: [0, 1, -9], weapon: 0, shooter: n % 3 });
  assert.equal(two.rows.some(row => row.smokes), false);
  log.prune(100);
  assert.equal(log.rows.length, 0);

  const rows = [];
  const count = barrelSmokeAt(7, 1.5, rows);
  assert.ok(count > 5);
  assert.ok(rows[count - 1].y > rows[0].y, 'it rises');
  assert.equal(barrelSmokeAt(7, 5, rows), 0);
});

test('a take gives the same shots the live game kept', () => {
  const tracer = { start: [0, 1.5, 0], end: [0, 1.5, -20], impact: true };
  const frames = Array.from({ length: 128 }, (_, tick) => ({ weapon: 0, ...(tick % 12 === 0 && tick < 64 && { shot: true, tracer }) }));
  const live = createShotLog();
  for (let tick = 0; tick < 64; tick += 12) live.add({ ...tracer, seconds: tick / 128, weapon: 0 });
  const kept = takeShots({ frames, tickRate: 128 });
  assert.deepEqual(kept.map(row => [row.seconds, row.smokes]), live.rows.map(row => [row.seconds, row.smokes]));
  assert.equal(shotsUntil(kept, 0.5), 6);
  assert.equal(shotsUntil(kept, 0.1), 2);
  // A take from before the event channel still says when its bots fired.
  const old = takeShots({ tickRate: 128, frames: [{ bots: [[1, 0, 2, 0.5, 0, 100, true]] }, { bots: [[1, 0, 2, 0.5, 0, 100, false]] }] });
  assert.deepEqual([old.length, old[0].shooter, old[0].start, old[0].end], [1, 0, [1, 1.62, 2], undefined]);
  assert.ok(casingPath(old[0], 'AK-47', floorCast));
});

test('a mark stays in review as long as it did in play, and the newest of everybody stay', () => {
  const tickRate = 32, place = n => [Math.round(n * 13.7) / 100, 1, -6];
  const frame = tick => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, grounded: true, weapon: 0, shot: false,
    ...(tick % 8 === 0 && tick < 1600 && { shot: true, tracer: { start: [0, 1.5, 0], end: place(tick), impact: true, impacts: [{ pos: place(tick), normal: [0, 0, 1], kind: 'wall' }] } }) });
  const frames = Array.from({ length: 90 * tickRate }, (_, tick) => frame(tick));
  const rows = Array.from({ length: 200 }, (_, n) => ({ tick: n * 8 + 4, type: 'impact', pos: place(n * 8 + 4), data: { kind: 'wall', normal: [0, 0, 1], actor: 0 } }));
  const take = { mapId: 'local-mirage', tickRate, frames, events: [], takeEvents: { version: 1, rows } };
  // Live play: everything in the order it came, the oldest dropped by age and by number.
  const live = seconds => Array.from({ length: 400 }, (_, n) => n * 4 / tickRate).filter(at => at <= seconds && seconds - at < IMPACT_SECONDS).slice(-MAX_IMPACTS);
  for (const seconds of [3.04, 24.04, 31.04, 49.04, 60.04, 80.04, 89.04]) {
    const shown = (sampleReplay(take, seconds).impacts ?? []).map(ev => ev.age).sort((a, b) => b - a);
    const kept = live(seconds).map(at => seconds - at);
    assert.equal(shown.length, kept.length, `at ${seconds} s`);
    shown.forEach((age, n) => assert.ok(Math.abs(age - kept[n]) < 1e-6));
  }
});

/** Everything a picture is made of, as numbers. */
function picture(scene) {
  const out = {};
  scene.traverse(node => {
    if (!node.isMesh || !node.visible) return;
    if (node.isInstancedMesh) {
      const rows = [];
      for (let n = 0; n < node.count; n++) rows.push([...node.instanceMatrix.array.slice(n * 16, n * 16 + 16), ...(node.instanceColor?.array.slice(n * 3, n * 3 + 3) ?? [])].map(v => v.toFixed(4)).join());
      out[node.name] = rows.sort();
    } else if (node.geometry.instanceCount) {
      const { data } = Object.values(node.geometry.attributes).find(entry => entry.isInterleavedBufferAttribute);
      out[node.name] = [...data.array.slice(0, node.geometry.instanceCount * data.stride)].map(v => v.toFixed(4)).join();
      if (node.name === 'ShotDebris') out.ages = node.material.uniforms.ages.value.map(row => row.toArray().map(v => v.toFixed(4)).join()).slice(0, 1).join();
    }
  });
  return out;
}

test('the picture of a moment does not depend on what was shown before it', () => {
  const camera = new THREE.PerspectiveCamera(74, 1.7, 0.03, 400);
  camera.position.set(0, 1.6, 2);
  camera.updateMatrixWorld();
  const rows = Array.from({ length: 12 }, (_, n) => ({ seconds: 1 + n * 0.1, start: [0.18, 1.45, 1.4], end: [n * 0.2, 1.5, -6], weapon: n % 4 === 3 ? 12 : 0,
    impacts: [wall(n * 0.2, { surface: ['metal', 'wood', 'glass', 'concrete'][n % 4] })] }));
  const map = { nearbySolids: () => [] };
  const names = { 0: 'AK-47', 12: 'AWP' };
  // As sampleReplay lists it: the newest first; live play keeps the oldest first.
  const at = (time, newestFirst) => {
    const until = shotsUntil(rows, time), past = rows.slice(0, until);
    const impacts = past.flatMap(row => row.impacts.map(ev => ({ ...ev, age: time - row.seconds })));
    if (newestFirst) impacts.reverse();
    return { impacts, tracers: past.filter(row => time - row.seconds < 0.18).map(row => ({ ...row, age: time - row.seconds })), shots: { rows, until, at: time, since: 0 } };
  };
  const make = () => {
    const scene = new THREE.Scene();
    return [scene, createImpactFx(scene, { map, weaponName: slot => names[slot] })];
  };
  const [played, live] = make(), [jumped, review] = make();
  for (let time = 0.9; time < 1.84; time += 1 / 60) live.update(at(time, false), camera);
  live.update(at(1.84, false), camera);
  review.update(at(9, true), camera);
  review.update(at(1.2, true), camera);
  review.update(at(1.84, true), camera);
  const shown = picture(played);
  assert.ok(shown.ShotBulletHoles.length >= 6 && shown.ShotGlassCracks.length >= 2 && shown.ShotDebris.length > 1000 && shown['ShotCasings-rifle'].length > 3);
  assert.deepEqual(picture(jumped), shown);
  // Nothing is left once nothing is shown.
  assert.equal(review.update({}, camera), true);
  assert.deepEqual(picture(jumped), {});
  assert.equal(review.update({}, camera), false);
});

test('a cut hides the casings from before it', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const fx = createImpactFx(scene, { weaponName: () => 'AK-47', map: { nearbySolids: () => [] } });
  const rows = [{ seconds: 1, start: [0, 1.5, 0], end: [0, 1.5, -20], weapon: 0 }];
  fx.update({ shots: { rows, until: 1, at: 1.5, since: 0 } }, camera);
  assert.equal(scene.getObjectByName('ShotCasings-rifle').count, 1);
  fx.update({ shots: { rows, until: 1, at: 1.5, since: 1.2 } }, camera);
  assert.equal(scene.getObjectByName('ShotCasings-rifle').count, 0);
});

test('a map that answers for the boxes near a point is never asked for all of them', () => {
  const map = Object.defineProperty({ nearbySolids: () => [] }, 'solids', { get() { throw new Error('every box was asked for'); } });
  assert.doesNotThrow(() => createImpactFx(new THREE.Scene(), { map }));
});

test('other casings at rest are a new picture, the same ones are not', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), floor = { x: 0, y: -1, z: 0, w: 60, h: 2, d: 60 };
  const fx = createImpactFx(scene, { weaponName: () => 'AK-47', map: { nearbySolids: () => [floor] } });
  const rows = [1, 20].map((seconds, n) => ({ seconds, start: [n * 4, 1.5, 0], end: [n * 4, 1.5, -20], weapon: 0 }));
  const first = { shots: { rows, until: 1, at: 2.9, since: 0 } };
  assert.equal(fx.update(first, camera), true);
  fx.update(first, camera);
  assert.equal(fx.update(first, camera), false, 'it lies still');
  assert.equal(fx.update({ shots: { rows, until: 2, at: 21.9, since: 0 } }, camera), true);
});

test('the gun in hand takes its smoke along when it is put away', () => {
  const scene = new THREE.Scene(), hands = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const fx = createImpactFx(scene, { viewmodelScene: hands, weaponName: () => 'AK-47', map: { nearbySolids: () => [] } });
  const shots = { rows: [{ seconds: 1, start: [0, 1.5, 0], end: [0, 1.5, -20], weapon: 3, smokes: true }], until: 1, at: 2, since: 0 };
  const smokes = weapon => {
    fx.update({ shots, weapon }, camera, { ownMuzzle: target => Boolean(target.set(0.1, -0.1, -0.6)) });
    return hands.children.some(node => node.visible);
  };
  assert.equal(smokes(3), true);
  assert.equal(smokes(5), false);
  assert.equal(smokes(3), true);
});

test('a body hit is hidden from the eyes it hit, and dust thins out towards a wall beside it', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const beside = { x: 1, y: 1.5, z: 0, w: 0.6, h: 4, d: 4 };
  const fx = createImpactFx(scene, { map: { nearbySolids: () => [beside] } });
  const hit = { pos: [0, 1.5, 0], normal: [0, 0, 1], kind: 'flesh', age: 0.05 }, own = { ...hit, player: true };
  const bits = scene.getObjectByName('ShotDebris');
  fx.update({ impacts: [own] }, camera, { firstPerson: true });
  assert.equal(bits.visible, false);
  fx.update({ impacts: [own] }, camera, { firstPerson: false });
  assert.equal(bits.visible, true);
  fx.update({ impacts: [hit] }, camera, { firstPerson: true });
  assert.equal(bits.visible, true);
  const { nearA, nearB } = bits.material.uniforms;
  assert.deepEqual(nearA.value[0].toArray().map(v => Math.round(v * 1000) / 1000 || 0), [-1, 0, 0, 0.7]);
  assert.ok(nearB.value[0].w > 100, 'nothing else is near');
  // The flag is part of a take.
  assert.equal(checkedTakeEvent({ type: 'impact', pos: hit.pos, data: { kind: 'flesh', normal: hit.normal, player: true, actor: 0 } }, 4).data.player, true);
});
