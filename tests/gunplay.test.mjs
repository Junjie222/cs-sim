import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { AWP_SLOT, createPracticeRange, equipWeapon, OPERATOR_SLOT, setInfiniteAmmo, shotAim, stepPracticeRange, USP_SLOT, WEAPONS, weaponReadySeconds } from '../src/match.mjs';
import { altFireText, createGunplayOptions, createScopeResume, crosshairBloom, scopeFov, scopeMagnification, scopeOnlyAim, scopeSensitivity } from '../src/gunplay.mjs';
import { createRigHitboxes, findSilencer, fitPairMuzzle, fitSpeedloader, poseSilencer, showSpeedloader, speedloaderOf } from '../src/weapon-rig-extras.mjs';
import { CS2_HITBOXES } from '../src/cs2-hitbox-data.mjs';
import { HITBOX_FLOATS, stanceHitboxes } from '../src/cs2-hitboxes.mjs';
import { createBotEsp } from '../src/bot-esp.mjs';

const slotOf = name => WEAPONS.findIndex(weapon => weapon.cs2 === name || weapon.name === name);
const AUG = slotOf('AUG'), SG = slotOf('SG 553'), SSG = slotOf('SSG 08'), SCAR = slotOf('SCAR-20'), G3 = slotOf('G3SG1'), FAMAS = slotOf('FAMAS');
const ground = { x: 0, y: -0.5, z: 0, w: 400, h: 1, d: 400 };
const csMap = () => ({ id: 'local-mirage', spawn: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, solids: [ground],
  weapons: new Map([...Array(91).keys()].filter(slot => slot >= 32).map(slot => [slot, {}])) });
const still = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, eyeY: 1.62, vx: 0, vy: 0, vz: 0, grounded: true, crouched: false };

test('scopes have the CS2 fields of view and slow the mouse by them, times the ratio', () => {
  assert.deepEqual([1, 2].map(level => scopeFov(AWP_SLOT, level)), [40, 10]);
  assert.deepEqual([1, 2].map(level => scopeFov(SSG, level)), [40, 15]);
  assert.deepEqual([scopeFov(AUG, 1), scopeFov(SG, 1), scopeFov(AWP_SLOT, 0), scopeFov(OPERATOR_SLOT, 1)], [45, 45, 0, 0]);
  assert.ok(Math.abs(scopeSensitivity(AWP_SLOT, 1) - 40 / 90) < 1e-12);
  assert.ok(Math.abs(scopeSensitivity(AWP_SLOT, 2, 0.8) - 8 / 90) < 1e-12);
  assert.equal(scopeSensitivity(AWP_SLOT, 0, 0.8), 1, 'the ratio is for scopes only');
  assert.ok(Math.abs(scopeMagnification(AWP_SLOT, 1) - 1 / Math.tan(Math.PI / 9)) < 1e-12);
});

test('Valorant scopes keep their zoom and mouse speed', () => {
  WEAPONS[OPERATOR_SLOT].zoom.forEach((zoom, index) => {
    assert.equal(scopeMagnification(OPERATOR_SLOT, index + 1), zoom);
    assert.equal(scopeSensitivity(OPERATOR_SLOT, index + 1, 2), 1 / zoom);
  });
  assert.equal(scopeOnlyAim(OPERATOR_SLOT), true);
});

test('only snipers lose the crosshair when they are not scoped', () => {
  for (const slot of [AWP_SLOT, SSG, SCAR, G3]) assert.equal(scopeOnlyAim(slot), true, WEAPONS[slot].name);
  for (const slot of [AUG, SG, USP_SLOT, 0]) assert.equal(scopeOnlyAim(slot), false, WEAPONS[slot].name);
});

// Scopes in, fires once and steps the way the app does, until the scope is back or `ticks` ran out.
function boltShot(slot, { ticks = 400, each } = {}) {
  setInfiniteAmmo(false);
  const range = createPracticeRange(csMap());
  assert.ok(equipWeapon(range, slot));
  range.tick = 1000;
  const resume = createScopeResume();
  let level = 1, firedAt = 0, droppedFor = 0;
  for (let i = 0; i < ticks; i += 1) {
    const back = resume.due(range);
    if (back) return { level: back, ticks: range.tick - firedAt, droppedFor };
    each?.(range, i);
    stepPracticeRange(range, { ...still, scoped: level > 0, scopeLevel: level }, { fire: i === 0, firePressed: i === 0 }, false, { accuracy: 'pinpoint' });
    if (range.shot) firedAt = range.tick;
    if (range.shot && WEAPONS[slot].unzoomOnShot) { resume.dropped(slot, level); level = 0; }
    if (!level) droppedFor += 1;
  }
  return { level, ticks: null, droppedFor };
}

test('the AWP and SSG 08 go back into the scope when the bolt is home; other scoped guns never leave it', () => {
  for (const [slot, seconds] of [[AWP_SLOT, 1.455], [SSG, 1.25]]) {
    const shot = boltShot(slot);
    assert.equal(shot.level, 1);
    assert.ok(Math.abs(shot.ticks / 128 - seconds) <= 2 / 128, `${WEAPONS[slot].name} was back after ${shot.ticks} ticks`);
  }
  for (const slot of [AUG, SG, SCAR, G3]) assert.deepEqual([boltShot(slot).level, boltShot(slot).droppedFor], [1, 0], WEAPONS[slot].name);
});

test('another gun, a reload, death or an empty magazine keeps the scope down', () => {
  const after = change => boltShot(AWP_SLOT, { each: (range, i) => { if (i === 20) change(range); } }).ticks;
  assert.ok(after(() => {}) > 0);
  assert.equal(after(range => { range.inventory[range.weapon].ammo = 0; }), null);
  assert.equal(after(range => { equipWeapon(range, USP_SLOT); }), null);
  assert.equal(after(range => { range.health = 0; }), null);
  const resume = createScopeResume();
  resume.dropped(OPERATOR_SLOT, 1);
  assert.equal(resume.due({ weapon: OPERATOR_SLOT, tick: 1e6, health: 100, inventory: { [OPERATOR_SLOT]: { ammo: 5, ready: 0 } } }), 0, 'Valorant snipers do not');
});

test('the dynamic crosshair opens with the real error of the gun and closes again', () => {
  setInfiniteAmmo(true);
  const range = createPracticeRange(csMap());
  const step = (pose, fire = false) => stepPracticeRange(range, { ...still, ...pose }, { fire, firePressed: fire }, false);
  for (let i = 0; i < 64; i += 1) step({});
  assert.ok(crosshairBloom(range, 1080) < 0.01, 'a standing gun has its closed crosshair');
  step({}, true);
  step({});
  const fired = crosshairBloom(range, 1080);
  assert.ok(fired > 1 && fired < 20, `one AK bullet opens it ${fired} px`);
  for (let i = 0; i < 128; i += 1) step({ vx: 5.4 });
  const running = crosshairBloom(range, 1080);
  assert.ok(running > 60, `running opens it ${running} px`);
  assert.ok(Math.abs(crosshairBloom(range, 540) * 2 - running) < 1e-9);
  const valorant = createPracticeRange({ ...csMap(), id: 'local-haven', weapons: undefined });
  stepPracticeRange(valorant, still, {}, false);
  assert.equal(crosshairBloom(valorant, 1080), undefined);
  setInfiniteAmmo(false);
});

test('right click says what it changed', () => {
  const range = createPracticeRange(csMap());
  const click = slot => {
    if (range.weapon !== slot) assert.ok(equipWeapon(range, slot));
    for (let i = 0; i < 260; i += 1) stepPracticeRange(range, still, { secondaryAttack: false }, false);
    stepPracticeRange(range, still, { secondaryAttack: true }, false);
    return altFireText(range);
  };
  assert.deepEqual([click(FAMAS), click(FAMAS)], ['Burst fire', 'Semi-automatic']);
  assert.deepEqual([click(USP_SLOT), click(USP_SLOT)], ['Silencer off', 'Silencer on']);
  stepPracticeRange(range, still, {}, false);
  assert.equal(altFireText(range), null);
});

test('the match options follow the settings, and each loadout has one seed of its own', () => {
  const prefs = { shotAccuracy: 'cs2', csWalls: 'all' };
  const pose = () => null;
  const options = createGunplayOptions(prefs, pose);
  const one = {}, two = {};
  const { shotSeed } = options(one);
  assert.equal(options(one).shotSeed, shotSeed);
  assert.equal(options(one).hitboxPose, pose);
  prefs.shotAccuracy = 'pinpoint'; prefs.csWalls = 'materials';
  assert.deepEqual([options(one).accuracy, options(one).penetration], ['pinpoint', 'materials']);
  const seeds = new Set([shotSeed, ...Array.from({ length: 4 }, () => options({}).shotSeed), options(two).shotSeed]);
  assert.ok(seeds.size > 1);
});

test('a gun is ready when its CS2 draw is over', () => {
  const range = createPracticeRange(csMap());
  assert.equal(weaponReadySeconds(1, range), 1, 'the Glock-18 in the slot of a Valorant pistol');
  assert.equal(weaponReadySeconds(1, { id: 'local-haven' }), 0.75);
  assert.ok(weaponReadySeconds(AWP_SLOT) > 1.2 && weaponReadySeconds(AWP_SLOT) < 1.3);
});

function rig() {
  const model = new THREE.Group(), skeleton = new THREE.Group();
  model.add(skeleton);
  for (const { bone } of CS2_HITBOXES) {
    if (skeleton.getObjectByName(bone)) continue;
    const node = new THREE.Bone();
    node.name = bone;
    node.position.set(0, 1, 0);
    skeleton.add(node);
  }
  model.updateMatrixWorld(true);
  return { model, skeleton };
}

test('a drawn rig gives its capsules, only while it is drawn and only to the game that draws it', () => {
  const store = createRigHitboxes();
  const { model, skeleton } = rig();
  assert.equal(store.read(model), null);
  store.drawn(model, skeleton, [0, 0, 0, 0], true);
  const ends = store.read(model, true);
  assert.equal(ends.length, HITBOX_FLOATS);
  const before = Float32Array.from(ends);
  skeleton.position.y = 0.5;
  model.updateMatrixWorld(true);
  assert.deepEqual(store.read(model, true), before, 'a pose is read once');
  store.drawn(model, skeleton, [0, 0, 0, 0], true);
  assert.ok(Math.abs(store.read(model, true)[1] - before[1] - 0.5) < 1e-5);
  store.drawn(model, skeleton, [0, 0, 0, 0], false);
  assert.equal(store.read(model, true), null, 'a watched take is not the live game');
  assert.ok(store.read(model));
  store.skipped(model);
  assert.equal(store.read(model), null);
  const bare = new THREE.Group();
  store.drawn(model, bare, [0, 0, 0, 0], true);
  assert.equal(store.read(model), null, 'a rig without the bones has no capsules');
});

test('taking the silencer off hides its bone and moves the flash to the barrel', () => {
  const gun = new THREE.Group(), barrel = new THREE.Bone(), silencer = new THREE.Bone(), muzzle = new THREE.Group(), flash = new THREE.Group();
  silencer.name = 'Weapon_silencer';
  silencer.position.set(0, 0.1, -0.3);
  gun.add(barrel); barrel.add(silencer, muzzle); muzzle.add(flash);
  const found = findSilencer(gun, muzzle, flash);
  poseSilencer(found, false);
  assert.equal(flash.parent, muzzle);
  poseSilencer(found, true);
  assert.ok(silencer.scale.x < 1e-3);
  assert.equal(flash.parent, barrel);
  assert.deepEqual(flash.position.toArray(), silencer.position.toArray());
  poseSilencer(found, false);
  assert.equal(silencer.scale.x, 1);
  assert.equal(flash.parent, muzzle);
  assert.equal(findSilencer(new THREE.Group(), muzzle, flash), null);
  assert.doesNotThrow(() => poseSilencer(null, true));
});

test('the overlay box encloses the capsules of the agent, crouched ones lower', () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 500);
  camera.position.set(0, 1.6, 0);
  camera.updateProjectionMatrix();
  let drawn;
  const renderer = { domElement: { width: 1280, height: 720 }, autoClear: true, getDrawingBufferSize: out => out.set(1280, 720), render(scene) {
    const { array } = scene.children[0].geometry.attributes.position, { count } = scene.children[0].geometry.drawRange;
    const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
    for (let i = 0; i < count; i += 1) {
      box.left = Math.min(box.left, array[i * 3]); box.right = Math.max(box.right, array[i * 3]);
      box.bottom = Math.min(box.bottom, array[i * 3 + 1]); box.top = Math.max(box.top, array[i * 3 + 1]);
    }
    drawn = box;
  } };
  const esp = createBotEsp();
  const pose = { weapon: 0, bots: [[0, 0, -8, 0.7, 0, 100, false]] };
  const boxes = [0, 1].map(crouch => {
    drawn = null;
    esp.draw(renderer, camera, pose, () => stanceHitboxes(crouch));
    return drawn;
  });
  const screenY = y => new THREE.Vector3(0, y, -8).project(camera).y;
  assert.ok(boxes[0].top > screenY(1.65) && boxes[0].top < screenY(1.95), 'a standing head');
  assert.ok(boxes[1].top < screenY(1.5) && boxes[1].top > screenY(1.1), 'a crouched head');
  for (const box of boxes) assert.ok(box.bottom < screenY(0.1) && box.bottom > screenY(-0.25), 'the feet');
  assert.ok(boxes[0].left < 0 && boxes[0].right > 0);
  esp.dispose();
});

// How far the bullets of a gun land off the aim (radians), fired standing, running, jumping and crouched, first shots and sprays.
function misses(slot, accuracy, { map = csMap(), aimAssist } = {}) {
  setInfiniteAmmo(true);
  const range = createPracticeRange(map);
  assert.ok(equipWeapon(range, slot));
  range.tick = 1000;
  const off = [];
  const poses = [still, { ...still, vx: 5 }, { ...still, vy: 3, vx: 6, grounded: false }, { ...still, crouched: true }];
  for (let i = 0; i < 1200; i += 1) {
    const pose = { ...poses[Math.floor(i / 300)], yaw: 0.4, pitch: 0.05 };
    stepPracticeRange(range, pose, { fire: i % 300 > 20, firePressed: i % 40 === 0 }, false, { accuracy, aimAssist, shotSeed: 7 });
    if (!range.shot) continue;
    // Without a bot to hit, the app aims a Valorant gun itself.
    if (!range.shotTrace) { const aim = shotAim(pose, range); off.push(Math.hypot(aim.yaw - 0.4, aim.pitch - 0.05)); continue; }
    const { from, to } = range.shotTrace;
    const [x, y, z] = to.map((value, axis) => value - from[axis]);
    off.push(Math.hypot(Math.atan2(-x, -z) - 0.4, Math.atan2(y, Math.hypot(x, z)) - 0.05));
  }
  setInfiniteAmmo(false);
  return off;
}

test('exact shots go through the crosshair with every gun: first, spraying, running, jumping, unscoped', () => {
  for (const name of ['AK-47', 'M4A4', 'AWP', 'SSG 08', 'Desert Eagle', 'Glock-18', 'MP9', 'Negev', 'USP-S']) {
    const slot = { 'AK-47': 0, 'Glock-18': 1 }[name] ?? slotOf(name); // they stand in slots older takes know as other guns
    const exact = misses(slot, 'exact');
    assert.ok(exact.length > 2, `${name} fired`);
    assert.ok(Math.max(...exact) < 1e-6, `${name} missed by ${Math.max(...exact)}`);
    assert.ok(Math.max(...misses(slot, 'cs2')) > 0.002, `${name} has its own error in the game's rules`);
    assert.ok(Math.max(...misses(slot, 'pinpoint')) > 0.002, `${name} is exact only for the first standing shot`);
  }
  // The Valorant guns' own spread, too.
  const haven = { ...csMap(), id: 'haven', weapons: undefined };
  assert.ok(Math.max(...misses(0, 'exact', { map: haven })) < 1e-6);
  assert.ok(Math.max(...misses(0, 'cs2', { map: haven })) > 0.01);
  // Aim assist's magnetism changes nothing while there is nobody to pull to.
  const magnet = { enabled: true, magnet: true, fov: 3, strength: 0.05, target: 'auto' };
  assert.ok(Math.max(...misses(0, 'exact', { aimAssist: magnet })) < 1e-6);
});

test("the R8's speedloader only shows while it reloads, and its flash is at the barrel", () => {
  for (const prefix of ['', 'Weapon_']) {
    // The bones as a pack has them: the loader ahead of and under the barrel, with the measured muzzle on it.
    const gun = new THREE.Group(), weapon = new THREE.Bone(), loader = new THREE.Bone(), muzzle = new THREE.Object3D();
    weapon.name = `${prefix}weapon`; loader.name = `${prefix}loader_handle`; muzzle.name = 'Muzzle';
    gun.rotation.y = Math.PI;
    weapon.position.set(0, 0.067, 0.076);
    weapon.rotation.y = -Math.PI / 2;
    loader.position.set(0.273, 0, -0.094);
    gun.add(weapon); weapon.add(loader);
    if (prefix) { weapon.add(muzzle); muzzle.position.set(0.297, 0, -0.094); } else { gun.add(muzzle); muzzle.position.set(0, -0.027, 0.373); }
    assert.equal(fitSpeedloader(gun), true);
    gun.updateMatrixWorld(true);
    const tip = weapon.worldToLocal(muzzle.getWorldPosition(new THREE.Vector3()));
    assert.ok(tip.distanceTo(new THREE.Vector3(0.1866, 0, 0.0405)) < 1e-6, tip.toArray().join());
    assert.equal(speedloaderOf(gun), loader);
    assert.ok(loader.scale.x < 0.001);
    showSpeedloader(loader, true);
    assert.equal(loader.scale.x, 1);
    showSpeedloader(loader, false);
    assert.ok(loader.scale.x < 0.001);
  }
  // A shotgun's `loader` is something else, and a gun without either keeps its muzzle.
  const nova = new THREE.Group(), pump = new THREE.Bone(), muzzle = new THREE.Object3D();
  pump.name = 'Weapon_loader'; muzzle.name = 'Muzzle'; muzzle.position.set(0, 0, -0.5);
  nova.add(pump, muzzle);
  assert.equal(fitSpeedloader(nova), false);
  assert.equal(speedloaderOf(nova), null);
  assert.deepEqual([pump.scale.x, muzzle.position.z], [1, -0.5]);
  showSpeedloader(null, true);
});

test('in first person the Dual Berettas flash at the tip of the right pistol, wherever the hands take it', () => {
  const pose = () => {
    const gun = new THREE.Group(), weapon = new THREE.Bone(), right = new THREE.Bone(), left = new THREE.Bone(), muzzle = new THREE.Object3D();
    weapon.name = 'Weapon_weapon'; right.name = 'Weapon_weapon_r'; left.name = 'Weapon_weapon_l'; muzzle.name = 'Muzzle';
    muzzle.position.set(0.2187, 0.0092, 0.0968);
    gun.add(weapon, right, left); weapon.add(muzzle);
    return { gun, right, left, muzzle };
  };
  const { gun, right, muzzle } = pose();
  assert.equal(fitPairMuzzle(gun), true);
  right.position.set(0.08, -0.15, -0.52);
  right.rotation.y = Math.PI / 2;
  gun.updateMatrixWorld(true);
  assert.ok(muzzle.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0.1047, -0.15, -0.689)) < 1e-6);
  // Every other gun has one weapon bone, and the Shadow Daggers have no muzzle.
  const single = pose();
  single.left.removeFromParent();
  assert.equal(fitPairMuzzle(single.gun), false);
  assert.equal(single.muzzle.parent.name, 'Weapon_weapon');
  const daggers = pose();
  daggers.muzzle.removeFromParent();
  assert.equal(fitPairMuzzle(daggers.gun), false);
});
