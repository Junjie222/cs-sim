import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { directorArmBone, directorHandsAnchor } from '../src/director-clips.mjs';
import { createView } from '../src/view.mjs';
import { sourceVerticalFov } from '../src/viewmodel-motion.mjs';
import { plainGuns } from './fake-webgl.mjs';
import { AWP_SLOT, BOT_FALL_SECONDS, FIREFLY_SLOT, OPERATOR_SLOT, USP_SLOT } from '../src/match.mjs';

const map = { solids: [] };
const pose = { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0 };
const renderer = {
  domElement: { width: 1280, height: 720 },
  render(scene) { if (scene.name === 'FirstPersonViewmodels') this.viewmodels = scene; scene.updateMatrixWorld(true); },
  clearDepth() {},
};

test('prewarm finishes ready shader bindings before the first frame and respects cancellation', async () => {
  const view = createView(new THREE.Scene(), map);
  const events = [];
  const gpu = {
    async compileAsync() { events.push('compile'); },
    info: { programs: [
      { isReady: () => false, getUniforms: () => assert.fail('still compiling') },
      { isReady: () => true, getUniforms: () => events.push('bindings') },
    ] },
  };
  assert.equal(await view.prewarm(gpu, { uploadTextures: false }), true);
  assert.deepEqual(events, ['compile', 'bindings']);
  events.length = 0;
  assert.equal(await view.prewarm(gpu, { cancelled: () => true }), false);
  assert.deepEqual(events, ['compile']);
  view.dispose();
});

test('the optional bot overlay draws living AI after the viewmodel and skips thumbnails', () => {
  const world = new THREE.Scene();
  const view = createView(world, map, { localWeapons: plainGuns() });
  const draws = [];
  const spy = { ...renderer, autoClear: true, render(scene) { draws.push(scene.name); } };
  const live = [0, 0, -8, 0, 0, 70, false];
  view.draw(spy, { ...pose, botEsp: true, bots: [live] }, 'pov', 0);
  assert.deepEqual(draws.slice(-2), ['FirstPersonViewmodels', 'Bot ESP']);
  assert.equal(spy.autoClear, true);
  draws.length = 0;
  view.draw(spy, { ...pose, botEsp: true, bots: [[...live.slice(0, 5), 0, false]] }, 'pov', 0);
  view.draw(spy, { ...pose, botEsp: true, bots: [live] }, 'pov', 0, { width: 320, height: 180 });
  view.draw(spy, { ...pose, botEsp: false, bots: [live] }, 'pov', 0);
  assert.ok(!draws.includes('Bot ESP'));
  assert.ok(!world.getObjectByName('BotHealthBar'), 'the legacy world-space health bar is absent');
  view.dispose();
});

test('hotbar warm-up renders only equipped assets offscreen once and restores the render target', async () => {
  const world = new THREE.Scene();
  const course = { ...map, weapons: new Map([[0, localWeapon('warm-primary')], [1, localWeapon('warm-sidearm')],
    [FIREFLY_SLOT, localWeapon('warm-knife')], [4, localWeapon('unselected')]]) };
  const view = createView(world, course);
  let target = null;
  const prepared = [];
  const compiled = [];
  const spy = { ...renderer, isWebGLRenderer: true, info: {}, autoClear: false,
    getRenderTarget() { return target; }, setRenderTarget(next) { target = next; },
    properties: { get: () => ({}) }, initTexture() {},
    // Programs compile on the display shader path before the one warm-up draw.
    compileAsync(object, camera, scene) {
      assert.ok(target?.isXRRenderTarget);
      assert.equal(scene.name, 'FirstPersonViewmodels');
      compiled.push(object.name);
      return Promise.resolve(object);
    },
    render(scene) {
      assert.equal(scene.name, 'FirstPersonViewmodels');
      assert.ok(target?.isXRRenderTarget);
      prepared.push(['warm-primary', 'warm-sidearm', 'warm-knife', 'unselected'].filter(name => scene.getObjectByName(name)));
    },
  };
  await Promise.all([view.warmHotbar(spy, [0, 1, FIREFLY_SLOT]), view.warmHotbar(spy, [0, 1, FIREFLY_SLOT])]);
  assert.deepEqual(prepared, [['warm-primary'], ['warm-sidearm'], ['warm-knife']]);
  assert.equal(compiled.length, 3);
  assert.equal(target, null);
  assert.equal(spy.autoClear, false);
  view.dispose();
});

test('a runboost teammate uses the friendly native rig without drawing a bot overlay', () => {
  const world = new THREE.Scene();
  const course = { ...map, teamModels: new Map([['t', { ...localWeapon('t-model'), native: true }],
    ['ct', { ...localWeapon('ct-model'), native: true }]]) };
  const view = createView(world, course);
  const boostTeammate = { x: 2, y: 1, z: -4, yaw: 0.5, speed: 0, crouched: true };
  view.draw(renderer, { ...pose, boostTeammate, team: 'ct' }, 'pov', 0);
  const actor = world.getObjectByName('RunboostTeammate');
  assert.deepEqual(actor.position.toArray(), [2, 1, -4]);
  assert.ok(actor.getObjectByName('ct-model'));
  assert.equal(actor.getObjectByName('t-model'), undefined);
  view.draw(renderer, pose, 'pov', 1);
  assert.equal(actor.visible, false);
  view.dispose();
  assert.equal(world.children.length, 0);
});

test('Mirage uses opposing team models and its own first-person rig with a Director library present', () => {
  const world = new THREE.Scene();
  const source = { ...localWeapon('map-weapon'), firstPerson: localWeapon('map-arms'), cameraSpace: true };
  const course = { ...map, teamModels: new Map([['t', { ...localWeapon('t-model'), native: true }],
    ['ct', { ...localWeapon('ct-model'), native: true }]]), weapons: new Map([[0, source]]) };
  const view = createView(world, course, { localPlayers: new Map([['Wushu', localWeapon('director-agent')]]) });
  const bots = [[0, 0, -3, 0, 0, 100]];
  view.draw(renderer, { ...pose, bots, team: 'ct', weaponAsset: localWeapon('foreign-weapon') }, 'pov', 0);
  assert.ok(world.getObjectByName('t-model'));
  assert.equal(world.getObjectByName('director-agent'), undefined);
  assert.ok(renderer.viewmodels.getObjectByName('map-arms'));
  view.draw(renderer, { ...pose, bots, team: 't' }, 'pov', 1);
  assert.ok(world.getObjectByName('ct-model'));
  assert.equal(world.getObjectByName('t-model'), undefined);
});

test('recorded knives render in POV and on the real third-person hand, independently of the armory', () => {
  const world = new THREE.Scene();
  const active = localWeapon('live-loadout-knife'), recorded = localWeapon('recorded-knife');
  recorded.offhandSocketModel = new THREE.Group();
  recorded.offhandSocketModel.name = 'left-blade';
  const model = new THREE.Group(), socket = new THREE.Group(), gun = new THREE.Group();
  const offhand = new THREE.Group();
  offhand.name = 'ThirdPersonOffhandSocket';
  socket.name = 'ThirdPersonWeaponSocket';
  gun.name = 'prepared-rifle';
  socket.add(gun);
  model.add(socket, offhand);
  const loadout = new Map([[FIREFLY_SLOT, active]]);
  const view = createView(world, map, { localWeapons: loadout, localPlayers: new Map([['Wushu', { scene: model }]]) });
  const sample = { ...pose, weapon: FIREFLY_SLOT, weaponAsset: recorded };
  view.draw(renderer, sample, 'pov', 0);
  assert.ok(renderer.viewmodels.getObjectByName('recorded-knife'));
  view.draw(renderer, sample, 'chase', 0.5);
  const hand = world.getObjectByName('ThirdPersonWeaponSocket');
  assert.ok(hand.getObjectByName('recorded-knife'));
  assert.ok(world.getObjectByName('ThirdPersonOffhandSocket').getObjectByName('left-blade'));
  assert.equal(hand.getObjectByName('prepared-rifle').visible, false);
  view.draw(renderer, pose, 'chase', 1);
  assert.equal(hand.getObjectByName('recorded-knife'), undefined);
  assert.equal(world.getObjectByName('left-blade'), undefined);
  assert.equal(hand.getObjectByName('prepared-rifle').visible, true);
  assert.equal(loadout.get(FIREFLY_SLOT), active);
});

test('chase playback uses its third-person mesh and relocates component accessories to the recorded actor joints', () => {
  const world = new THREE.Scene(), actor = new THREE.Group(), socket = new THREE.Group(), elbow = new THREE.Bone();
  socket.name = 'ThirdPersonKnifeSocket'; elbow.name = 'L_Elbow'; actor.add(socket, elbow);
  const asset = localWeapon('first-person-knife');
  asset.socketModel = new THREE.Group(); asset.socketModel.name = 'third-person-knife';
  const gauntlet = new THREE.Group(); gauntlet.name = 'left-gauntlet';
  asset.actorParts = [{ socket: 'L_Elbow', model: gauntlet, translation: [0, -14.737947, 0] }];
  const view = createView(world, map, { localPlayers: new Map([['Wushu', { scene: actor }]]) });
  view.draw(renderer, { ...pose, weapon: FIREFLY_SLOT, weaponAsset: asset }, 'chase', 0);
  assert.ok(world.getObjectByName('ThirdPersonKnifeSocket').getObjectByName('third-person-knife'));
  assert.equal(world.getObjectByName('first-person-knife'), undefined);
  const left = world.getObjectByName('L_Elbow').getObjectByName('left-gauntlet');
  assert.ok(Math.abs(left.parent.matrix.elements[14] + .14737947) < 1e-6);
  view.draw(renderer, pose, 'chase', 1);
  assert.equal(world.getObjectByName('left-gauntlet'), undefined);
  assert.equal(world.getObjectByName('third-person-knife'), undefined);
});

test('renders Operator zoom in the world camera with the scope mask and without the held model', () => {
  const scene = new THREE.Scene();
  const view = createView(scene, map, { localWeapons: plainGuns() });
  const passes = [];
  const spy = { ...renderer, autoClear: true, render(layer, camera) { passes.push([layer.name, camera.fov, camera.far]); } };
  view.draw(spy, { ...pose, weapon: OPERATOR_SLOT, scoped: true, reducedDistance: true }, 'pov', 0);
  assert.deepEqual(passes.map(row => row[0]), ['', 'OperatorScope']);
  assert.ok(Math.abs(Math.tan(31 * Math.PI / 180) / Math.tan(passes[0][1] * Math.PI / 360) - 2.5) < 1e-10);
  assert.equal(passes[0][2], 95);
  assert.equal(spy.autoClear, true);
  passes.length = 0;
  view.draw(spy, { ...pose, weapon: OPERATOR_SLOT }, 'pov', 0.1);
  assert.deepEqual(passes.map(row => row[0]), ['', 'FirstPersonViewmodels']);
  assert.deepEqual(passes[0].slice(1), [62, 450]);
});

test('a recorded second Operator zoom magnifies the base camera by five', () => {
  const world = new THREE.Scene();
  const fovs = [];
  const spy = { ...renderer, render(scene, camera) { if (scene === world) fovs.push(camera.fov); } };
  const view = createView(world, map);
  view.draw(spy, { ...pose, weapon: OPERATOR_SLOT, scopeLevel: 2, scoped: true }, 'pov', 0);
  assert.ok(Math.abs(Math.tan(31 * Math.PI / 180) / Math.tan(fovs[0] * Math.PI / 360) - 5) < 1e-10);
});

test('AWP uses the CS2 40 and 10 degree scope fields of view and CS:GO scope shader with movement blur', () => {
  const world = new THREE.Scene();
  const fovs = [];
  let scopeUniforms;
  const spy = { ...renderer, render(scene, camera) {
    if (scene === world) fovs.push(camera.fov);
    if (scene.name === 'OperatorScope') scopeUniforms = { ...scene.children[0].material.uniforms };
  } };
  const view = createView(world, map);
  view.draw(spy, { ...pose, weapon: AWP_SLOT, scopeLevel: 1, scoped: true, grounded: true, vx: 0, vz: 0 }, 'pov', 0);
  assert.equal(scopeUniforms.csgo.value, 1);
  assert.equal(scopeUniforms.blur.value, 0);
  view.draw(spy, { ...pose, weapon: AWP_SLOT, scopeLevel: 2, scoped: true, grounded: true, vx: 4.2, vz: 0 }, 'pov', 0);
  assert.equal(scopeUniforms.csgo.value, 1);
  // The blur is half the band in screen heights: running at the second zoom spreads it to the widest smear.
  assert.ok(scopeUniforms.blur.value > 0.2, 'moving while scoped with AWP blurs the CS:GO scope lines');
  assert.ok(Math.abs(fovs[0] - sourceVerticalFov(40)) < 1e-10);
  assert.ok(Math.abs(fovs[1] - sourceVerticalFov(10)) < 1e-10);
});

test('surface impacts leave persistent normal-aligned marks and throw up debris and blood that goes', () => {
  const world = new THREE.Scene();
  const view = createView(world, map);
  view.draw(renderer, {
    ...pose,
    impacts: [
      { pos: [0, 1.5, -6], normal: [0, 0, 1], kind: 'wall', age: 0.04 },
      { pos: [0, 1.5, -7], normal: [0, 0, -1], kind: 'exit', age: 0.04 },
      { pos: [0, 1.7, -9], normal: [0, 0, 1], kind: 'headshot', age: 0.04 },
    ],
  }, 'pov', 1);
  const holes = world.getObjectByName('ShotBulletHoles');
  assert.equal(holes.count, 2);
  assert.equal(holes.visible, true);
  const matrix = new THREE.Matrix4();
  holes.getMatrixAt(0, matrix);
  const out = new THREE.Vector3().setFromMatrixColumn(matrix, 2);
  assert.ok(Math.abs(out.z) > 0.999, 'a mark lies flat on its wall');
  const debris = world.getObjectByName('ShotDebris');
  assert.equal(debris.visible, true);
  assert.ok(debris.geometry.instanceCount > 25, 'dust and chips from both sides of the wall and blood from the head');
  // Marks persist long after sparks and dust have dissipated.
  view.draw(renderer, {
    ...pose,
    impacts: [{ pos: [0, 1.5, -6], normal: [0, 0, 1], kind: 'wall', age: 12 }],
  }, 'pov', 13);
  assert.equal(holes.count, 1);
  assert.equal(debris.visible, false);
  assert.equal(debris.geometry.instanceCount, 0);
});

function localWeapon(name) {
  const scene = new THREE.Group();
  scene.name = name;
  const bolt = new THREE.Group();
  bolt.name = 'fixture-bolt';
  const light = new THREE.PointLight();
  light.name = 'fixture-light';
  scene.add(bolt, light);
  const animations = [
    new THREE.AnimationClip('Viewmodel_Idle', 1, [new THREE.NumberKeyframeTrack('fixture-bolt.position[x]', [0, 1], [0, 1])]),
    new THREE.AnimationClip('Viewmodel_Fire', 1, [new THREE.NumberKeyframeTrack('fixture-bolt.position[x]', [0, 1], [3, 4])]),
    new THREE.AnimationClip('Viewmodel_Reload', 1, [new THREE.NumberKeyframeTrack('fixture-bolt.position[x]', [0, 1], [6, 7])]),
    new THREE.AnimationClip('Viewmodel_Draw', 1, [new THREE.NumberKeyframeTrack('fixture-bolt.position[x]', [0, 1], [9, 10])]),
    new THREE.AnimationClip('Viewmodel_Inspect', 1, [new THREE.NumberKeyframeTrack('fixture-bolt.position[x]', [0, 1], [12, 13])]),
    new THREE.AnimationClip('secondary', 1, [new THREE.NumberKeyframeTrack('fixture-bolt.position[x]', [0, 1], [15, 16])]),
  ];
  return { scene, animations };
}

test('evicting one native armory asset detaches its cached viewmodel clone without rebuilding the view', () => {
  const world = new THREE.Scene();
  const old = localWeapon('old-native-armory-rig');
  const current = localWeapon('current-native-armory-rig');
  const course = { ...map, weapons: new Map([[0, old], [1, current]]) };
  const view = createView(world, course);
  view.draw(renderer, pose, 'pov', 0);
  const clone = renderer.viewmodels.getObjectByName(old.scene.name);
  assert.ok(clone);
  view.draw(renderer, { ...pose, weapon: 1 }, 'pov', 0.5);
  view.releaseWeaponAsset(old);
  course.weapons.delete(0);
  assert.equal(clone.parent, null);
  assert.ok(renderer.viewmodels.getObjectByName(current.scene.name));
  view.dispose();
});

test('evicting a grenade takes its body out of the world instead of drawing released buffers', () => {
  const world = new THREE.Scene();
  const smoke = localWeapon('smoke-body');
  const course = { ...map, weapons: new Map([[39, smoke]]) };
  const view = createView(world, course);
  const thrown = { ...pose, thrownGrenades: [{ id: 1, slot: 39, age: 0.5, x: 0, y: 1, z: 0 }] };
  view.draw(renderer, thrown, 'pov', 0);
  assert.ok(world.getObjectByName('smoke-body'));
  course.weapons.delete(39);
  view.releaseWeaponAsset(smoke);
  assert.equal(world.getObjectByName('smoke-body'), undefined);
  view.draw(renderer, thrown, 'pov', 0.1);
  assert.equal(world.getObjectByName('smoke-body'), undefined);
  view.dispose();
});

test('evicting a map releases its textures and buffers once while its armory can be drawn on another map', () => {
  const world = new THREE.Scene();
  world.userData.staticScenery = true;
  const texture = new THREE.Texture();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: texture }));
  world.add(floor, floor.clone());
  const weapon = localWeapon('shared-armory-rig');
  const sharedMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: new THREE.Texture() }));
  weapon.scene.add(sharedMesh);
  const localWeapons = new Map([[0, weapon]]);
  const view = createView(world, map, { localWeapons });
  let stillFrame;
  const spy = { ...renderer, info: {}, getRenderTarget: () => null, copyFramebufferToTexture(t) { stillFrame = t; } };
  view.draw(spy, pose, 'pov', 0);
  view.draw(spy, pose, 'pov', 0.1);
  assert.ok(stillFrame);
  const disposed = [];
  for (const asset of [texture, floor.geometry, floor.material, stillFrame, sharedMesh.geometry, sharedMesh.material, sharedMesh.material.map]) {
    asset.addEventListener('dispose', () => disposed.push(asset));
  }
  view.dispose();
  assert.equal(disposed.length, 4);
  assert.deepEqual(new Set(disposed), new Set([floor.geometry, floor.material, texture, stillFrame]));
  assert.equal(world.children.length, 0);
  const next = createView(new THREE.Scene(), map, { localWeapons });
  next.draw(spy, pose, 'pov', 0);
  assert.ok(spy.viewmodels.getObjectByName(weapon.scene.name));
  next.dispose();
  assert.equal(disposed.length, 4);
});

test('local weapons replace the selected slot in live views and can be removed', () => {
  const world = new THREE.Scene();
  const localWeapons = new Map();
  const view = createView(world, map, { localWeapons });
  const first = localWeapon('fixture-local-vandal');
  const second = localWeapon('fixture-local-sheriff');
  localWeapons.set(0, first);
  localWeapons.set(1, second);

  view.draw(renderer, pose, 'pov', 0);
  const imported = renderer.viewmodels.getObjectByName('fixture-local-vandal');
  assert.ok(imported);
  assert.notEqual(imported, first.scene);
  assert.equal(imported.parent.parent, renderer.viewmodels);
  assert.equal(first.scene.parent, null);
  assert.equal(imported.getObjectByName('fixture-light').visible, false);
  assert.equal(first.scene.getObjectByName('fixture-light').visible, true);

  view.draw(renderer, { ...pose, weapon: 1 }, 'pov', 0);
  assert.ok(renderer.viewmodels.getObjectByName('fixture-local-sheriff'));
  assert.equal(renderer.viewmodels.getObjectByName('fixture-local-vandal'), undefined);
  view.draw(renderer, pose, 'pov', 0);
  assert.equal(renderer.viewmodels.getObjectByName('fixture-local-vandal'), imported);

  localWeapons.delete(0);
  view.draw(renderer, pose, 'pov', 0);
  assert.equal(renderer.viewmodels.getObjectByName('fixture-local-vandal'), undefined);
  assert.equal(imported.parent, null);

  localWeapons.set(0, localWeapon('fixture-replacement'));
  view.draw(renderer, pose, 'pov', 0);
  assert.ok(renderer.viewmodels.getObjectByName('fixture-replacement'));
});

test('local weapon clips scrub at pose time without touching the source rig', () => {
  const world = new THREE.Scene();
  const asset = localWeapon('fixture-animated-rig');
  const view = createView(world, map, { localWeapons: new Map([[0, asset]]) });
  view.draw(renderer, { ...pose, reloadAge: 0.75 }, 'pov', 4);
  const bolt = renderer.viewmodels.getObjectByName('fixture-bolt');
  assert.equal(bolt.position.x, 6.75);

  view.draw(renderer, { ...pose, fireAge: 0.5 }, 'pov', 1);
  assert.equal(bolt.position.x, 3.5);

  view.draw(renderer, { ...pose, equipAge: 0.5 }, 'pov', 0.5);
  assert.equal(bolt.position.x, 9.5);

  view.draw(renderer, { ...pose, inspectAge: 0.25, fireAge: 0.15 }, 'pov', 1);
  assert.equal(bolt.position.x, 12.25);

  view.draw(renderer, pose, 'pov', 2.25);
  assert.equal(bolt.position.x, 0.25);
  assert.equal(asset.scene.getObjectByName('fixture-bolt').position.x, 0);
});

test('uses the faster draw timeline for live play and new takes while keeping legacy timing', () => {
  const asset = localWeapon('fixture-draw');
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[0, asset]]) });
  const equipAge = 0.325;
  view.draw(renderer, { ...pose, equipAge, quickEquip: true }, 'pov', 1);
  const bolt = renderer.viewmodels.getObjectByName('fixture-bolt');
  assert.equal(bolt.position.x, 9.5);

  view.draw(renderer, { ...pose, equipAge: 0.66, quickEquip: true }, 'pov', 1);
  assert.equal(bolt.position.x, 0);

  view.draw(renderer, { ...pose, equipAge }, 'pov', 1);
  assert.equal(bolt.position.x, 9 + equipAge);
});

test('draw tail blends into idle regardless of replay seek order', () => {
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[0, localWeapon('fixture-draw')]]) });
  const xAt = age => {
    view.draw(renderer, { ...pose, equipAge: age }, 'pov', 0.2);
    return renderer.viewmodels.getObjectByName('fixture-bolt').position.x;
  };
  const end = xAt(0.99);
  assert.ok(end > 0.2 && end < 2);
  assert.equal(xAt(1), 0.2);
  assert.equal(xAt(0.5), 9.5);
  assert.equal(xAt(0.99), end);
});

test('a local weapon without an authored inspect can turn the whole viewmodel and return to idle', () => {
  const asset = localWeapon('fallback-inspect-rig');
  asset.animations = asset.animations.filter(clip => !clip.name.includes('Inspect'));
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[0, asset]]) });
  view.draw(renderer, { ...pose, inspectAge: 0.5 }, 'pov', 1);
  const rig = renderer.viewmodels.getObjectByName('fallback-inspect-rig').parent;
  assert.ok(rig.rotation.y < -0.2 && rig.rotation.z > 0.1);
  view.draw(renderer, { ...pose, inspectAge: Infinity }, 'pov', 2);
  assert.ok(rig.rotation.y === 0);
  assert.equal(rig.rotation.z, 0);
});

test('without a body file nobody is drawn, and no gun floats in the air', () => {
  const world = new THREE.Scene();
  const asset = localWeapon('fixture-third-person-rig');
  const view = createView(world, map, { localWeapons: new Map([[0, asset]]) });
  const bots = [[2, 0, -4, 0, 0, 100, false], [3, 0, -4, 0, 0, 0, false]];
  view.draw(renderer, { ...pose, bots, botDeathAges: [null, 0.3], boostTeammate: { x: 1, y: 0, z: -3, yaw: 0, speed: 1 }, fireAge: 0 }, 'follow', 1);
  for (const actor of world.children.filter(child => child.userData.actor)) {
    let parts = 0;
    actor.traverse(node => { if (node.isMesh || node.isSprite || node.isLight || node.name) parts += Number(node !== actor); });
    assert.equal(parts, 0);
  }
});

test('without a gun file the hand is empty: no viewmodel at all', () => {
  const world = new THREE.Scene();
  const passes = [];
  const view = createView(world, map);
  view.draw({ ...renderer, render(scene) { passes.push(scene.name); } }, { ...pose, shot: true, fireAge: 0 }, 'pov', 1);
  for (const slot of [0, 1, FIREFLY_SLOT, 17, OPERATOR_SLOT, USP_SLOT]) view.draw({ ...renderer, render(scene) { passes.push(scene.name); } }, { ...pose, weapon: slot }, 'pov', 2);
  assert.equal(passes.includes('FirstPersonViewmodels'), false);
});

test('uses the distinct secondary knife animation and preserves the primary attack', () => {
  const asset = localWeapon('fixture-knife');
  const weapon = FIREFLY_SLOT;
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[weapon, asset]]) });
  const attack = { ...pose, weapon, shot: true, fireAge: 0.25 };
  view.draw(renderer, { ...attack, secondaryShot: true }, 'pov', 1);
  const bolt = renderer.viewmodels.getObjectByName('fixture-bolt');
  assert.equal(bolt.position.x, 15.25);
  view.draw(renderer, attack, 'pov', 1);
  assert.equal(bolt.position.x, 3.25);
});

test('draws travelling tracers in the world, including after weapon switches', () => {
  const world = new THREE.Scene();
  const view = createView(world, { ...map, id: 'local-skirmish-a' });
  const tracer = { start: [0, 1.4, -1], end: [0, 1.6, -61], age: 0.04, impact: true };
  view.draw(renderer, { ...pose, shot: true, tracers: [tracer] }, 'pov', 1);
  const beam = world.getObjectByName('ShotTracers');
  assert.equal(beam.visible, true);
  assert.equal(beam.geometry.instanceCount, 1);
  const head = () => new THREE.Vector3().fromBufferAttribute(beam.geometry.attributes.head, 0);
  const first = head();
  // On the line between the gun and the wall, and past the gun.
  assert.ok(Math.abs(first.y - (1.4 + 0.2 * (-1 - first.z) / 60)) < 1e-3);
  assert.ok(first.z < -10 && first.z > -61);
  const afterSwitch = { ...pose, weapon: FIREFLY_SLOT, tracers: [{ ...tracer, age: 0.08 }] };
  view.draw(renderer, afterSwitch, 'pov', 1.04);
  assert.equal(beam.geometry.instanceCount, 1);
  assert.ok(head().z < first.z - 10, 'it has flown on');
  assert.equal(renderer.viewmodels.getObjectByName('ShotTracers'), undefined);
  // It is gone the moment it arrives.
  view.draw(renderer, { ...afterSwitch, tracers: [{ ...tracer, age: 0.17 }] }, 'pov', 1.13);
  assert.equal(beam.visible, false);
  assert.equal(beam.geometry.instanceCount, 0);
});

test('firearm flash is mounted on the native muzzle and clears before the shot animation ends', () => {
  const asset = localWeapon('fixture-muzzle-rig');
  const socket = new THREE.Bone();
  socket.name = 'Muzzle';
  asset.scene.add(socket);
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[0, asset]]) });
  view.draw(renderer, { ...pose, shot: true, fireAge: 0.015 }, 'pov', 1);
  const flash = renderer.viewmodels.getObjectByName('LocalMuzzleFlash');
  assert.equal(flash?.parent.name, 'Muzzle');
  assert.equal(flash.visible, true);
  view.draw(renderer, { ...pose, shot: true, fireAge: 0.06 }, 'pov', 1.045);
  assert.equal(flash.visible, false);
});

test('firearm shots blend smoothly into and out of idle and apply physical kickback', () => {
  const asset = localWeapon('fixture-fire-blend');
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[0, asset]]) });
  view.draw(renderer, { ...pose, fireAge: 0.008 }, 'pov', 0.2);
  const bolt = renderer.viewmodels.getObjectByName('fixture-bolt');
  const holder = renderer.viewmodels.getObjectByName('fixture-fire-blend').parent;
  assert.ok(bolt.position.x > 0.2 && bolt.position.x < 3.008);
  assert.ok(holder.position.z > -0.41 && holder.rotation.x > 0);
  view.draw(renderer, { ...pose, fireAge: 0.99 }, 'pov', 0.2);
  assert.ok(bolt.position.x > 0.2 && bolt.position.x < 2);
});

test('reloading followed by rapid overlapping shots cleanly replays every shot animation', () => {
  const asset = localWeapon('fixture-rapid-fire');
  const view = createView(new THREE.Scene(), map, { localWeapons: new Map([[1, asset]]) });
  const sheriffPose = { ...pose, weapon: 1 };
  // Finish reload through its settle tail, then fire 6 overlapping shots (including inside fire tailWindow).
  view.draw(renderer, { ...sheriffPose, reloadAge: 0.97 }, 'pov', 1.0);
  const bolt = renderer.viewmodels.getObjectByName('fixture-bolt');
  assert.ok(bolt.position.x > 0.5);
  for (let shot = 0; shot < 6; shot += 1) {
    const baseT = 2 + shot * 0.35;
    view.draw(renderer, { ...sheriffPose, fireAge: 0.004 }, 'pov', baseT);
    view.draw(renderer, { ...sheriffPose, fireAge: 0.1 }, 'pov', baseT + 0.096);
    assert.equal(bolt.position.x, 3.1);
    view.draw(renderer, { ...sheriffPose, fireAge: 0.96 }, 'pov', baseT + 0.3);
  }
});

test('reuses the displayed static world across weapon swaps and invalidates it for moving shots or cameras', () => {
  const world = new THREE.Scene();
  world.userData.staticScenery = true;
  const view = createView(world, map);
  let worldPasses = 0;
  let copies = 0;
  const spy = {
    ...renderer,
    render(scene) { if (scene === world) worldPasses++; },
    copyFramebufferToTexture() { copies++; },
    getRenderTarget() { return null; },
  };
  view.draw(spy, pose, 'pov', 0);
  view.draw(spy, pose, 'pov', 0.1);
  view.draw(spy, { ...pose, weapon: 1, equipAge: 0 }, 'pov', 0.2);
  assert.equal(worldPasses, 2);
  assert.equal(copies, 1);

  view.draw(spy, { ...pose, tracers: [{ start: [0, 1, -1], end: [0, 1, -5], age: 0.01 }] }, 'pov', 0.3);
  view.draw(spy, { ...pose, yaw: 0.02 }, 'pov', 0.4);
  assert.equal(worldPasses, 4);
  assert.equal(copies, 1);
});

test('redraws a stationary Mirage world after changing its color grade', () => {
  const world = new THREE.Scene();
  world.userData.staticScenery = true;
  world.userData.mirageColorGrade = { mirageContrast: { value: 1 }, mirageSaturation: { value: 1.1 } };
  const view = createView(world, { ...map, id: 'local-mirage' });
  let worldPasses = 0;
  const spy = {
    ...renderer,
    render(scene) { if (scene === world) worldPasses++; },
    copyFramebufferToTexture() {},
    getRenderTarget() { return null; },
  };
  for (let frame = 0; frame < 3; frame++) view.draw(spy, pose, 'pov', frame / 10);
  assert.equal(worldPasses, 2);
  view.setMirageColorGrade(1.4, 0.85);
  view.draw(spy, pose, 'pov', 0.3);
  assert.equal(worldPasses, 3);
  view.dispose();
});

test('calculated route previews invalidate the still frame and stay out of thumbnails and unmarked takes', () => {
  const world = new THREE.Scene();
  world.userData.staticScenery = true;
  const view = createView(world, map);
  const rendered = [];
  const spy = {
    ...renderer,
    render(scene) { if (scene === world) rendered.push(Boolean(scene.getObjectByName('Calculated Route Preview'))); },
    copyFramebufferToTexture() {},
    getRenderTarget() { return null; },
  };
  view.draw(spy, pose, 'pov', 0);
  view.draw(spy, pose, 'pov', 0.1);

  const points = [{ x: 2, y: 0, z: -3 }];
  const poses = [pose, { x: 1, y: 0.5, z: -2, grounded: false }, points[0]];
  view.draw(spy, { ...pose, routePreview: { points, poses } }, 'pov', 0.2);
  const preview = world.getObjectByName('Calculated Route Preview');
  const path = preview?.getObjectByName('Calculated Route Path');
  assert.ok(path?.geometry);
  let disposed = false;
  path.geometry.addEventListener('dispose', () => { disposed = true; });
  view.draw(spy, { ...pose, routePreview: { points, poses } }, 'pov', 0.3);
  assert.equal(world.getObjectByName('Calculated Route Path'), path);

  view.draw(spy, { ...pose, routePreview: { points, poses } }, 'pov', 0.4, { width: 320, height: 180 });
  view.draw(spy, pose, 'pov', 0.5);
  assert.ok(disposed);
  assert.equal(world.getObjectByName('Calculated Route Preview'), undefined);
  assert.deepEqual(rendered, [false, false, true, true, false, false]);
  view.dispose();
});

test('first-person models render in a dedicated lit pass and preserve map fog and background', () => {
  const world = new THREE.Scene();
  const background = new THREE.Color(0x204060);
  const fog = new THREE.Fog(0x204060, 1, 15);
  world.background = background;
  world.fog = fog;
  const asset = localWeapon('fixture-camera-rig');
  const view = createView(world, map, { localWeapons: new Map([[0, asset]]) });
  const frames = [];
  const tracker = {
    ...renderer,
    autoClear: true,
    render(scene, camera) { frames.push([scene, scene.background, scene.fog, camera, this.autoClear]); },
    clearDepth() { frames.push('clearDepth'); },
  };
  view.draw(tracker, pose, 'pov', 0);
  assert.equal(frames.length, 3);
  assert.deepEqual(frames[0].slice(0, 3), [world, background, fog]);
  assert.equal(frames[1], 'clearDepth');
  const [viewmodels, viewBackground, viewFog, viewCamera, viewClears] = frames[2];
  assert.notEqual(viewmodels, world);
  assert.equal(frames[0][3].fov, 62);
  assert.equal(viewCamera.fov, 54);
  assert.deepEqual([viewBackground, viewFog, viewClears], [null, null, false]);
  assert.ok(viewCamera.position.lengthSq() === 0);
  assert.equal(world.background, background);
  assert.equal(world.fog, fog);
  assert.equal(tracker.autoClear, true);
  assert.ok(viewmodels.getObjectByName('fixture-camera-rig'));
  assert.equal(world.getObjectByName('fixture-camera-rig'), undefined);
  view.draw(tracker, { ...pose, viewmodelFov: 65, eyeY: 1.25 }, 'pov', 1);
  assert.equal(frames[3][3].position.y, 1.25);
  assert.equal(frames[3][3].fov, 62);
  assert.equal(frames[5][3].fov, 65);
});

test('legacy USP-S follows the animated hand without the baked cant or a change to the source pack', () => {
  const asset = localWeapon('usp');
  const socket = new THREE.Group(), held = new THREE.Group(), mesh = new THREE.Group();
  socket.name = 'wpn';
  socket.rotation.z = 0.32;
  held.name = 'Weapon_HeldModel';
  held.rotation.x = 0.24;
  held.position.set(0, -0.014, -0.012);
  mesh.name = 'Weapon_weapon_pist_usp_silencer';
  socket.add(held);
  held.add(mesh);
  asset.firstPerson = { scene: socket, animations: [] };
  asset.cameraSpace = true;
  const view = createView(new THREE.Scene(), { ...map, id: 'local-mirage', weapons: new Map([[USP_SLOT, asset]]) });
  view.draw(renderer, { ...pose, weapon: USP_SLOT }, 'pov', 0);
  const copy = renderer.viewmodels.getObjectByName(held.name);
  assert.ok(copy.quaternion.equals(new THREE.Quaternion()));
  assert.equal(copy.position.length(), 0);
  assert.ok(copy.parent.quaternion.equals(socket.quaternion));
  assert.equal(held.rotation.x, 0.24);
  view.dispose();
});

test('Counter-Strike uses separate Source world and weapon lenses and restores the camera-space rig origin', () => {
  const world = new THREE.Scene();
  const hemisphere = new THREE.HemisphereLight(0xcfe5ff, 0x9c714a, 1.8);
  const sun = new THREE.DirectionalLight(0xffdfb0, 4);
  sun.position.set(5, 5, 0);
  sun.castShadow = true;
  world.add(hemisphere, sun, sun.target);
  const asset = localWeapon('counter-strike-native-viewmodel');
  const source = new THREE.Group();
  source.name = 'CS2_FirstPerson';
  source.position.set(0, -0.1, -0.09);
  const anchor = new THREE.Object3D();
  anchor.name = 'viewmodel-probe';
  anchor.position.z = -1;
  source.add(anchor);
  asset.firstPerson = { scene: source, animations: [] };
  asset.cameraSpace = true;
  const view = createView(world, { ...map, id: 'local-mirage', weapons: new Map([[0, asset]]) });
  const cameras = new Map();
  const tracker = {
    ...renderer,
    domElement: { width: 1920, height: 1080 },
    render(scene, camera) {
      scene.updateMatrixWorld(true);
      cameras.set(scene, camera);
    },
  };
  const weaponOffset = [0.0635, -0.0381, 0.0254];
  view.draw(tracker, { ...pose, viewmodelFov: 68, viewmodelOffset: weaponOffset }, 'pov', 0);
  const worldCamera = cameras.get(world);
  const [weaponScene, weaponCamera] = [...cameras.entries()].find(([scene]) => scene.name === 'FirstPersonViewmodels');
  const hFov = (fov, aspect) => 2 * Math.atan(Math.tan(fov * Math.PI / 360) * aspect) * 180 / Math.PI;
  assert.ok(Math.abs(hFov(worldCamera.fov, 4 / 3) - 90) < 1e-12);
  assert.ok(Math.abs(hFov(worldCamera.fov, 16 / 9) - 106.26020470831196) < 1e-12);
  assert.ok(Math.abs(hFov(weaponCamera.fov, 4 / 3) - 68) < 1e-12);
  assert.equal(weaponCamera.position.z, 0);
  assert.equal(weaponCamera.view.offsetX, 0);
  const installedAnchor = weaponScene.getObjectByName(anchor.name);
  const position = installedAnchor.getWorldPosition(new THREE.Vector3());
  assert.ok(position.distanceTo(new THREE.Vector3(0.0635, -0.0381, -1.0254)) < 1e-12);
  const weaponSun = weaponScene.children.find(object => object.isDirectionalLight);
  const weaponFill = weaponScene.children.find(object => object.isHemisphereLight);
  assert.ok(weaponFill.groundColor.equals(hemisphere.groundColor));
  assert.ok(weaponSun.color.equals(sun.color));
  const firstSunDirection = weaponSun.position.clone();

  view.draw(tracker, { ...pose, yaw: Math.PI / 2, viewmodelFov: 54, viewmodelOffset: [-0.1, 0.1, 0.1] }, 'pov', 0);
  assert.ok(Math.abs(hFov(weaponCamera.fov, 4 / 3) - 54) < 1e-12);
  assert.ok(installedAnchor.getWorldPosition(position).distanceTo(new THREE.Vector3(-0.0508, 0.0508, -1.0508)) < 1e-12);
  assert.ok(weaponSun.position.distanceTo(firstSunDirection) > 0.5);
  // Once sway settles, looking down preserves the authored camera-space framing.
  for (const viewmodelFree of [false, true]) {
    view.draw(tracker, { ...pose, pitch: -Math.PI / 4, viewmodelFree,
      viewmodelOffset: [0.0508, -0.04318, 0.0508], viewmodelFov: 68 }, 'pov', 1);
    const expected = new THREE.Vector3(0.0508, -0.04318, -1.0508);
    assert.ok(installedAnchor.getWorldPosition(position).distanceTo(expected) < 1e-10);
  }
  // A legacy packing translation must not orbit the camera during recoil.
  view.draw(tracker, { ...pose, recoilPitch: 0.15, recoilYaw: 0.08, viewmodelOffset: weaponOffset }, 'pov', 2);
  const wrapper = installedAnchor.parent;
  assert.ok(wrapper.parent.quaternion.angleTo(new THREE.Quaternion()) > 0.001);
  assert.ok(wrapper.getWorldPosition(position).distanceTo(wrapper.parent.getWorldPosition(new THREE.Vector3())) < 1e-10);
  assert.equal(source.position.y, -0.1, 'never modify the shared authored source');
});

test('prepared hands follow their camera in POV and stay outside the world pass', () => {
  const world = new THREE.Scene();
  const asset = localWeapon('fixture-world-rig');
  const source = new THREE.Group();
  source.name = directorHandsAnchor;
  source.matrixAutoUpdate = false;
  const cameraBone = new THREE.Bone();
  cameraBone.name = directorArmBone('Camera');
  cameraBone.position.set(0, 1.75, 0);
  source.add(cameraBone);
  const tracks = [new THREE.NumberKeyframeTrack(`${cameraBone.name}.position[y]`, [0, 1], [1.75, 2.25])];
  asset.firstPerson = { scene: source, animations: [new THREE.AnimationClip('inspect', 1, tracks)] };
  const view = createView(world, map, { localWeapons: new Map([[0, asset]]) });

  view.draw(renderer, { ...pose, inspectAge: 0.5 }, 'pov', 0.5);
  const animated = renderer.viewmodels.getObjectByName(cameraBone.name);
  assert.equal(animated.position.y, 2);
  assert.ok(animated.getWorldPosition(new THREE.Vector3()).length() < 1e-6);
  assert.equal(world.getObjectByName(cameraBone.name), undefined);
  assert.equal(cameraBone.position.y, 1.75);

  view.draw(renderer, { ...pose, viewmodelOffset: [0.12, -0.07, 0.2] }, 'pov', 0.5);
  assert.ok(animated.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0.12, -0.07, -0.2)) < 1e-6);
  view.draw(renderer, pose, 'pov', 0.5);
  assert.ok(animated.getWorldPosition(new THREE.Vector3()).length() < 1e-6);
});

test('refreshes static world shadows only when the active renderer changes', () => {
  const world = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.shadow.autoUpdate = false;
  world.add(sun);
  const view = createView(world, map);
  view.draw(renderer, pose, 'pov', 0);
  assert.equal(sun.shadow.needsUpdate, true);
  sun.shadow.needsUpdate = false;
  view.draw(renderer, pose, 'pov', 1);
  assert.equal(sun.shadow.needsUpdate, false);
  view.draw({ ...renderer }, pose, 'pov', 2);
  assert.equal(sun.shadow.needsUpdate, true);
});

test('draws the world directly before the mirrored viewmodel even for older poses', () => {
  const world = new THREE.Scene();
  const view = createView(world, map, { localWeapons: plainGuns() });
  const passes = [];
  const spy = {
    ...renderer,
    autoClear: true,
    getRenderTarget() { return null; },
    setRenderTarget() { assert.fail('unexpected offscreen render'); },
    clear() {},
    render(scene) { passes.push([scene.name, scene.scale.x]); },
  };
  view.draw(spy, { ...pose, leftHand: true, motionBlur: 0.65 }, 'pov', 0.5);
  assert.deepEqual(passes, [['', 1], ['FirstPersonViewmodels', -1]]);
  assert.equal(world.getObjectByName('GhostRunner'), undefined);
  assert.equal(world.getObjectByName('GhostTrail'), undefined);
});

test('mounts real 3P player models on bots and third-person player', () => {
  const world = new THREE.Scene();
  const agentRoot = new THREE.Group();
  agentRoot.name = 'DirectorPlayer_Wushu';
  agentRoot.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.8, 0.4), new THREE.MeshStandardMaterial()));
  const localPlayers = new Map([
    ['Wushu', { code: 'Wushu', scene: agentRoot, skinned: false, animations: {} }],
  ]);
  const view = createView(world, map, { localPlayers });
  view.draw(renderer, {
    ...pose,
    agentCode: 'Wushu',
    bots: [[2, 0, -4, 0.5, 0, 100, 0]],
  }, 'follow', 1.2);
  let clonedActors = 0;
  world.traverse(obj => {
    if (obj.name === 'DirectorPlayer_Wushu' && obj !== agentRoot) clonedActors++;
  });
  assert.equal(clonedActors, 2);
});

test('bot death poses stay visible, scrub backward, and reset when the bot returns', () => {
  const native = new THREE.Group();
  const head = new THREE.Bone();
  head.name = 'Head';
  native.add(head);
  const clip = (name, heights) => new THREE.AnimationClip(name, 1, [
    new THREE.NumberKeyframeTrack('Head.position[y]', [0, 1], heights),
  ]);
  const asset = { scene: native, skinned: true, animations: { idle: clip('idle', [1.6, 1.6]), death: clip('death', [1.6, 0.15]) } };
  {
    const localPlayers = new Map([['Wushu', asset]]);
    const world = new THREE.Scene();
    const view = createView(world, map, { localPlayers });
    const draw = (hp, age, time) => view.draw(renderer, {
      ...pose, bots: [[2, 1, -4, 0.5, 0, hp, true]], botDeathAges: [age],
    }, 'pov', time);
    draw(100, null, 0);
    const bot = world.children.find(child => child.visible && child.userData.actor);
    const height = () => bot.getObjectByName('Head').getWorldPosition(new THREE.Vector3()).y;
    const standing = height();
    draw(0, BOT_FALL_SECONDS, 50);
    assert.equal(bot.visible, true);
    const fallen = height();
    assert.ok(fallen >= 1 && fallen < 1.3);
    draw(0, 0.2, 0.3);
    assert.ok(height() > fallen && height() < standing);
    draw(0, BOT_FALL_SECONDS, 90);
    assert.equal(height(), fallen);
    draw(100, null, 0);
    assert.equal(height(), standing);
    view.draw(renderer, pose, 'pov', 0);
    assert.equal(bot.visible, false);
  }
});
