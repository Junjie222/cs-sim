import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial, NoColorSpace, SRGBColorSpace, Texture } from 'three';
import { createNativeAssets, LOW_MEMORY_ASSET_BUDGET } from '../src/native-assets.mjs';
import { addToTimeline, createTimeline, groundedBodies, SMOKE } from '../src/utility.mjs';
import { applyWeaponFinish } from '../src/weapon-finish.mjs';

function makeTexture(colorSpace = NoColorSpace) {
  const texture = new Texture();
  texture.colorSpace = colorSpace;
  return texture;
}

function meshWith(material, name = '') {
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.name = name;
  return mesh;
}

test('authored materials are untouched and the paint surface is a clone', () => {
  const authoredMap = makeTexture(SRGBColorSpace);
  const authoredNormal = makeTexture();
  const authored = new MeshStandardMaterial({
    name: 'weapon_ak47',
    color: 0x3f6f4a,
    roughness: 0.35,
    metalness: 0.65,
    map: authoredMap,
    normalMap: authoredNormal,
  });
  const root = new Group();
  root.add(meshWith(authored, 'ak47'));
  const colorTexture = makeTexture();
  const normalTexture = makeTexture(SRGBColorSpace);

  const result = applyWeaponFinish(root, { colorTexture, normalTexture });

  assert.equal(result.applied, true);
  assert.equal(result.materialCount, 1);
  assert.equal(result.materials.length, 1);
  assert.equal(Object.isFrozen(result.materials), true);

  const painted = root.children[0].material;
  assert.notEqual(painted, authored, 'the authored material is never rewired');
  assert.equal(painted.map, colorTexture);
  assert.equal(painted.normalMap, normalTexture);
  assert.equal(painted.color.getHex(), authored.color.getHex(), 'the authored colour survives the copy');
  assert.equal(painted.roughness, authored.roughness);
  assert.equal(painted.metalness, authored.metalness);
  assert.equal(result.materials[0], painted);

  assert.equal(authored.map, authoredMap, 'the authored colour map is untouched');
  assert.equal(authored.normalMap, authoredNormal, 'the authored normal map is untouched');
  assert.equal(authored.color.getHex(), 0x3f6f4a);
  assert.equal(authored.roughness, 0.35);
  assert.equal(authored.metalness, 0.65);
  assert.equal(authoredMap.colorSpace, SRGBColorSpace);
  assert.equal(authoredNormal.colorSpace, NoColorSpace);

  assert.equal(colorTexture.colorSpace, SRGBColorSpace, 'the finish colour is tagged as colour data');
  assert.equal(normalTexture.colorSpace, NoColorSpace, 'the finish normal is tagged as normal data');

  assert.equal(result.restore(), 1);
  assert.equal(root.children[0].material, authored);
  assert.equal(result.restore(), 0, 'restore is idempotent');
});

test('apply swaps colour and normal on weapon_* materials only', () => {
  const authoredMap = makeTexture(SRGBColorSpace);
  const weapon = new MeshStandardMaterial({ name: 'weapon_m4a1', map: authoredMap, normalMap: makeTexture() });
  const untexturedPaint = new MeshStandardMaterial({ name: 'weapon_receiver', color: 0x222222 });
  const railMap = makeTexture(SRGBColorSpace);
  const rail = new MeshStandardMaterial({ name: 'metal_rail', map: railMap });
  const root = new Group();
  root.add(meshWith(weapon), meshWith(untexturedPaint), meshWith(rail));
  const colorTexture = makeTexture();
  const normalTexture = makeTexture();

  const result = applyWeaponFinish(root, { colorTexture, normalTexture });

  assert.equal(result.applied, true);
  assert.equal(result.materialCount, 2);
  assert.equal(root.children[0].material.map, colorTexture);
  assert.equal(root.children[0].material.normalMap, normalTexture);
  assert.equal(root.children[1].material.map, colorTexture, 'a named weapon_* surface is patched even without an authored map');
  assert.equal(root.children[1].material.normalMap, normalTexture);
  assert.equal(root.children[1].material.color.getHex(), 0x222222);
  assert.equal(root.children[2].material, rail, 'a non-weapon material is not patched while a named paint surface exists');
  assert.equal(rail.map, railMap);

  assert.equal(result.restore(), 2);
  assert.equal(root.children[0].material, weapon);
  assert.equal(root.children[1].material, untexturedPaint);
  assert.equal(root.children[2].material, rail);
});

test('arms, gloves, sleeves, stickers, decals, lenses and bullets keep authored materials', () => {
  const painted = new MeshStandardMaterial({ name: 'weapon_awp', map: makeTexture(SRGBColorSpace) });
  const skippedMaterials = [
    'bare_arm_133',
    'glove_fingerless',
    'sleeve_upper',
    'sticker_sheet_01',
    'decal_scorch',
    'lens_glass',
    'bullet_shell',
    'weapon_glove_layer',
  ].map(name => new MeshStandardMaterial({ name, map: makeTexture(SRGBColorSpace) }));
  const skippedMaps = skippedMaterials.map(material => material.map);

  const comboWeapon = new MeshStandardMaterial({ name: 'weapon_knife', map: makeTexture(SRGBColorSpace) });
  const comboArm = new MeshStandardMaterial({ name: 'bare_arm_knife', map: makeTexture(SRGBColorSpace) });
  const combo = meshWith([comboWeapon, comboArm], 'viewmodel');

  const root = new Group();
  root.add(meshWith(painted, 'awp'));
  for (const material of skippedMaterials) root.add(meshWith(material));
  root.add(combo);
  const colorTexture = makeTexture();
  const normalTexture = makeTexture();

  const result = applyWeaponFinish(root, { colorTexture, normalTexture });

  assert.equal(result.applied, true);
  assert.equal(result.materialCount, 2, 'only the two weapon_* paint materials are cloned');
  assert.equal(root.children[0].material.map, colorTexture);
  skippedMaterials.forEach((material, index) => {
    assert.equal(root.children[index + 1].material, material, `${material.name} keeps its authored material`);
    assert.equal(material.map, skippedMaps[index], `${material.name} keeps its authored map`);
  });
  assert.equal(combo.material[0].map, colorTexture);
  assert.equal(combo.material[1], comboArm, 'the arm slot in a material array is left alone');

  assert.equal(result.restore(), 2);
  assert.equal(root.children[0].material, painted);
  assert.equal(combo.material[0], comboWeapon);
  assert.equal(combo.material[1], comboArm);
  skippedMaterials.forEach((material, index) => {
    assert.equal(root.children[index + 1].material, material);
  });
});

test('applying a second finish replaces the first instead of accumulating it', () => {
  const authoredMap = makeTexture(SRGBColorSpace);
  const authoredNormal = makeTexture();
  const authored = new MeshStandardMaterial({
    name: 'weapon_m4a4',
    color: 0x205040,
    roughness: 0.5,
    metalness: 0.25,
    map: authoredMap,
    normalMap: authoredNormal,
  });
  const firstMesh = meshWith(authored);
  const secondMesh = meshWith(authored);
  const root = new Group();
  root.add(firstMesh, secondMesh);

  const colorA = makeTexture();
  const normalA = makeTexture();
  const firstApply = applyWeaponFinish(root, { colorTexture: colorA, normalTexture: normalA });
  assert.equal(firstApply.materialCount, 1);
  assert.equal(firstMesh.material, secondMesh.material, 'a shared authored material gets one clone');
  assert.equal(firstMesh.material.map, colorA);
  assert.equal(firstMesh.material.normalMap, normalA);

  const colorB = makeTexture();
  const normalB = makeTexture();
  const secondApply = applyWeaponFinish(root, { colorTexture: colorB, normalTexture: normalB });

  assert.equal(secondApply.materialCount, 1);
  assert.equal(secondApply.materials[0], firstApply.materials[0], 'the cached clone is reused, not duplicated');
  assert.equal(secondMesh.material.map, colorB);
  assert.equal(secondMesh.material.normalMap, normalB);
  assert.equal(secondMesh.material.map === colorA, false, 'the first finish does not linger on the map');
  assert.equal(secondMesh.material.normalMap === normalA, false);
  assert.equal(secondMesh.material.color.getHex(), 0x205040, 'the second apply starts from the authored material');
  assert.equal(secondMesh.material.roughness, 0.5);
  assert.equal(secondMesh.material.metalness, 0.25);

  // A finish with no normal map is paint on the gun's own surface, and never on the previous finish's.
  const colorC = makeTexture();
  const thirdApply = applyWeaponFinish(root, { colorTexture: colorC });
  assert.equal(thirdApply.materialCount, 1);
  assert.equal(secondMesh.material.map, colorC);
  assert.equal(secondMesh.material.normalMap, authoredNormal);

  assert.equal(thirdApply.restore(), 2);
  assert.equal(firstMesh.material, authored);
  assert.equal(secondMesh.material, authored);
  assert.equal(authored.map, authoredMap);
  assert.equal(authored.normalMap, authoredNormal);
});

test('restore() returns the authored materials and is inert after a newer apply', () => {
  const authoredMap = makeTexture(SRGBColorSpace);
  const authoredNormal = makeTexture();
  const authored = new MeshStandardMaterial({
    name: 'weapon_usp_s',
    map: authoredMap,
    normalMap: authoredNormal,
  });
  const mesh = meshWith(authored);
  const root = new Group();
  root.add(mesh);

  const older = applyWeaponFinish(root, { colorTexture: makeTexture(), normalTexture: makeTexture() });
  const colorNew = makeTexture();
  const normalNew = makeTexture();
  const newer = applyWeaponFinish(root, { colorTexture: colorNew, normalTexture: normalNew });

  assert.equal(older.restore(), 0, 'the older handle cannot undo the newer finish');
  assert.equal(mesh.material.map, colorNew);
  assert.equal(mesh.material.normalMap, normalNew);
  assert.equal(older.restore(), 0);

  assert.equal(newer.restore(), 1);
  assert.equal(mesh.material, authored);
  assert.equal(mesh.material.map, authoredMap);
  assert.equal(mesh.material.normalMap, authoredNormal);

  assert.equal(newer.restore(), 0);
  assert.equal(mesh.material, authored);
});

test('a custom GLB without weapon_* paint names falls back to textured standard materials', () => {
  const bodyMap = makeTexture(SRGBColorSpace);
  const body = new MeshStandardMaterial({ name: 'custom_body', map: bodyMap });
  const trim = new MeshStandardMaterial({ name: 'custom_trim', color: 0x888888 });
  const glove = new MeshStandardMaterial({ name: 'custom_glove', map: makeTexture(SRGBColorSpace) });
  const root = new Group();
  root.add(meshWith(body), meshWith(trim), meshWith(glove));
  const colorTexture = makeTexture();
  const normalTexture = makeTexture();

  const result = applyWeaponFinish(root, { colorTexture, normalTexture });

  assert.equal(result.applied, true);
  assert.equal(result.materialCount, 1);
  assert.equal(root.children[0].material.map, colorTexture);
  assert.equal(root.children[0].material.normalMap, normalTexture);
  assert.equal(root.children[1].material, trim, 'untextured custom materials are not selected');
  assert.equal(root.children[2].material, glove, 'non-painted tokens still win over the fallback');
  assert.equal(body.map, bodyMap);

  assert.equal(result.restore(), 1);
  assert.equal(root.children[0].material, body);
});

test('trimming a native armory weapon restores its finish before disposing the asset', async () => {
  const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const extract = signature => {
    const start = source.indexOf(signature);
    assert.notEqual(start, -1, `expected ${signature} in src/app.mjs`);
    return source.slice(start, source.indexOf('\n}', start) + 2);
  };

  const events = [], worns = [];
  const finishHandles = new Map();
  const course = { id: 'local-mirage', nativeArmory: { pending: new Map(), sharedRigs: new Map([[90, 44]]) }, weapons: new Map() };
  const context = vm.createContext({
    map: course,
    maps: new Map([[course.id, course]]),
    reviewing: false,
    replay: { slots: [73] },
    takeArmorySlots: () => [73],
    actorHost: { slots: () => [] },
    layer: null,
    overlay: null,
    armoryFocusedSlot: 74,
    csKnifeSlot: 12,
    lastWeaponSlot: -1,
    thrownGrenades: [{ slot: 34 }],
    utility: { timeline: createTimeline() },
    simulated: 20,
    groundedBodies,
    match: null,
    liveReturnSnapshot: null,
    practiceLoadout: { weapon: 0, primaryWeapon: 0, sidearmWeapon: 90, meleeWeapon: 12, grenadeWeapon: -1 },
    viewFor: () => ({ releaseWeaponAsset: asset => events.push(`release:${asset.slot}`) }),
    gloveStylesForView: () => ({ ct: 'default', t: 'sport-green' }),
    releaseGloveTextures: worn => worns.push([...worn]),
    weaponFinishHandles: finishHandles,
    restoreWeaponFinish: slot => {
      events.push(`restore:${slot}`);
      finishHandles.delete(slot);
      return 1;
    },
  });
  vm.runInContext(`${extract('function detachNativeWeapon(')}\n${extract('function trimNativeMapWeapons()')}`, context);
  const nativeAssets = createNativeAssets({
    freeMemory: () => 0,
    detachWeapon: context.detachNativeWeapon,
    dispose: asset => events.push(`dispose:${asset.slot}`),
  });
  context.nativeAssets = nativeAssets;
  // Each model fills half of the low-memory budget, so no spare fits beside the loadout.
  const scene = new Group().add(new Mesh(new BufferGeometry().setAttribute('position',
    new BufferAttribute(new Uint8Array(LOW_MEMORY_ASSET_BUDGET / 4), 4))));
  const load = async slot => course.weapons.set(slot, await nativeAssets.loadWeapon(slot, async () => ({ slot, scene, animations: [] })));
  for (const slot of [70, 0, 12, 34, 44]) await load(slot);
  finishHandles.set(70, { asset: course.weapons.get(70) });
  finishHandles.set(0, { asset: course.weapons.get(0) });
  vm.runInContext('trimNativeMapWeapons();', context);

  assert.deepEqual(events, ['restore:70', 'release:70', 'dispose:70']);
  assert.deepEqual(worns, [['default', 'sport-green']], 'the chosen gloves keep their previews');
  assert.deepEqual([...finishHandles.keys()], [0], 'the stale finish handle is removed with the asset');
  assert.deepEqual([...course.weapons.keys()], [0, 12, 34, 44], 'the loadout, thrown grenades and the rig another slot draws are untouched');

  // A reviewed take and the open armory card keep their weapons too, and give them up when they close.
  events.length = 0;
  for (const slot of [73, 74]) await load(slot);
  Object.assign(context, { reviewing: true, overlay: 'buy' });
  vm.runInContext('trimNativeMapWeapons();', context);
  assert.deepEqual(events, []);
  Object.assign(context, { reviewing: false, overlay: null });
  vm.runInContext('trimNativeMapWeapons();', context);
  assert.deepEqual(events, ['release:73', 'dispose:73', 'release:74', 'dispose:74']);

  // A smoke that went off has left the flying grenades, but its body lies there until the smoke is gone.
  events.length = 0;
  await load(SMOKE);
  addToTimeline(context.utility.timeline, { type: 'detonate', pos: [0, 0, 0], data: { id: 1, slot: SMOKE, seed: 1 } }, 19);
  vm.runInContext('trimNativeMapWeapons();', context);
  assert.deepEqual(events, []);
  context.simulated = 60;
  vm.runInContext('trimNativeMapWeapons();', context);
  assert.deepEqual(events, [`release:${SMOKE}`, `dispose:${SMOKE}`]);
});
