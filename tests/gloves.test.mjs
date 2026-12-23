import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  Bone, BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshStandardMaterial,
  NoColorSpace, RepeatWrapping, Skeleton, SkinnedMesh, SRGBColorSpace, Texture, TextureLoader,
} from 'three';
import {
  applyGloveSkinColor,
  applyGloveSkinMaps,
  applyGloveSkinNormal,
  applyGloveStyle,
  bindTeamHands,
  bindTeamSleeves,
  GLOVE_STYLES,
  gloveRigFor,
  sleeveForStyle,
  gloveSkinColorUrl,
  gloveSkinFor,
  gloveSkinNormalUrl,
  gloveStyleId,
  onGlovePreviews,
  releaseGloveTextures,
  SPARE_GLOVE_BYTES,
} from '../src/gloves.mjs';

test('T hardknuckle uses the full CT sleeves without changing the T default', () => {
  const ct = new Group().add(new Group());
  const t = new Group();
  const map = { teamModels: new Map([['ct', { sleeves: ct }], ['t', { sleeves: t }]]) };
  assert.equal(sleeveForStyle(map, 'hardknuckle', 't'), ct);
  assert.equal(sleeveForStyle(map, 'default', 't'), t);
  assert.equal(sleeveForStyle(map, 'default', 'ct'), ct);
  ct.clear();
  assert.equal(sleeveForStyle(map, 'hardknuckle', 't'), t);
});
import {
  GLOVE_EXPORTED_LAYERS,
  GLOVE_FAMILY_MODELS,
  GLOVE_LAYER_BY_ID,
  GLOVE_MODEL_FAMILIES,
  GLOVE_MODEL_LAYERS,
  GLOVE_SKIN_BY_ID,
  GLOVE_SKINS,
  gloveLayerFor,
  gloveTargetLayer,
} from '../src/glove-skins.mjs';

test('bare hands use the support-arm skin; authored gloves remain an option', () => {
  const gloveMap = new Texture();
  const armMap = new Texture();
  const glove = new MeshStandardMaterial({ name: 'glove_fingerless', map: gloveMap, color: 0x777777 });
  const arm = new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap, color: 0xc79a7d });
  const mesh = new Mesh(undefined, [glove, arm]);
  const originalGlove = glove.color.getHex();
  const originalArm = arm.color.getHex();

  assert.deepEqual(GLOVE_STYLES.map(style => style.id), ['bare', 'default', 'hardknuckle']);
  assert.equal(gloveStyleId('hardknuckle'), 'hardknuckle');
  assert.equal(gloveStyleId('fingerless'), 'fingerless');
  assert.equal(gloveStyleId('sport-frosty'), 'sport-frosty');
  assert.equal(gloveSkinFor('sport-frosty')?.name, 'Sport Gloves | Frosty');
  assert.equal(gloveSkinFor('default'), null);
  assert.equal(gloveStyleId('not-a-style'), 'bare');

  applyGloveStyle(mesh, 'bare');
  assert.equal(mesh.material[0].map, armMap, 'the glove mesh uses the exposed skin texture');
  assert.equal(mesh.material[0].color.getHex(), 0xc79a7d);
  assert.equal(mesh.material[1].map, armMap);
  assert.equal(mesh.material[1].color.getHex(), originalArm);

  applyGloveStyle(mesh, 'default');
  assert.equal(mesh.material[0].map, gloveMap);
  assert.equal(mesh.material[0].color.getHex(), originalGlove);
  assert.equal(mesh.material[1].map, armMap);
  assert.equal(mesh.material[1].color.getHex(), originalArm);
});

test('hardknuckle binds the installed pack layer and restores authored hands without it', () => {
  const gloveMap = new Texture();
  const authored = new MeshStandardMaterial({ name: 'glove_fingerless', map: gloveMap });
  const looseMesh = new Mesh(undefined, authored);
  applyGloveStyle(looseMesh, 'bare');
  assert.notEqual(looseMesh.material.map, gloveMap);
  applyGloveStyle(looseMesh, 'hardknuckle');
  assert.equal(looseMesh.material.map, gloveMap, 'without source-teams/ct-hands.glb the authored hand is restored, not tinted');

  const targetBone = new Bone(); targetBone.name = 'hand_L';
  const target = new SkinnedMesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'glove_fingerless' }));
  const weaponRoot = new Group();
  weaponRoot.add(targetBone, target);
  target.bind(new Skeleton([targetBone]), new Matrix4());

  const layerBone = new Bone(); layerBone.name = 'hand_L';
  const layerGeometry = new BufferGeometry();
  const layerMaterial = new MeshStandardMaterial({ name: 'glove_hardknuckle_black' });
  const layerMesh = new SkinnedMesh(layerGeometry, layerMaterial);
  layerMesh.name = 'glove_hardknuckle.viewmodel';
  const layerRoot = new Group();
  layerRoot.add(layerBone, layerMesh);
  layerMesh.bind(new Skeleton([layerBone]), new Matrix4());

  assert.equal(applyGloveStyle(weaponRoot, 'hardknuckle', { scene: layerRoot }), true);
  assert.equal(target.geometry, layerGeometry);
  assert.equal(target.material, layerMaterial);
});

test('bindTeamHands maps CT hardknuckle viewmodel meshes onto the weapon skeleton by bone name', () => {
  const weaponRoot = new Group();
  const wRootBone = new Bone(); wRootBone.name = 'hand_L';
  const wTwistBone = new Bone(); wTwistBone.name = 'arm_lower_L';
  wRootBone.add(wTwistBone);
  weaponRoot.add(wRootBone);
  const tGloveMesh = new SkinnedMesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'glove_fingerless' }));
  tGloveMesh.bind(new Skeleton([wRootBone, wTwistBone]), new Matrix4());
  const tArmMesh = new SkinnedMesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'bare_arm_133' }));
  tArmMesh.bind(new Skeleton([wRootBone, wTwistBone]), new Matrix4());
  weaponRoot.add(tGloveMesh, tArmMesh);

  const ctRoot = new Group();
  const ctBoneA = new Bone(); ctBoneA.name = 'arm_lower_L_TWIST1';
  const ctBoneB = new Bone(); ctBoneB.name = 'hand_L';
  ctRoot.add(ctBoneA, ctBoneB);
  const ctGloveGeo = new BufferGeometry();
  const ctGloveMat = new MeshStandardMaterial({ name: 'glove_hardknuckle_ct' });
  const ctGloveMesh = new SkinnedMesh(ctGloveGeo, ctGloveMat);
  ctGloveMesh.name = 'ct_viewmodel_glove';
  ctGloveMesh.bind(new Skeleton([ctBoneA, ctBoneB]), new Matrix4());
  const ctArmGeo = new BufferGeometry();
  const ctArmMat = new MeshStandardMaterial({ name: 'bare_arm_ct' });
  const ctArmMesh = new SkinnedMesh(ctArmGeo, ctArmMat);
  ctArmMesh.name = 'ct_viewmodel_arm';
  ctArmMesh.bind(new Skeleton([ctBoneA, ctBoneB]), new Matrix4());
  ctRoot.add(ctGloveMesh, ctArmMesh);

  assert.equal(applyGloveStyle(weaponRoot, 'default', { scene: ctRoot }), true);
  assert.equal(tGloveMesh.geometry, ctGloveGeo);
  assert.equal(tGloveMesh.material, ctGloveMat);
  assert.equal(tArmMesh.geometry, ctArmGeo);
  assert.equal(tArmMesh.material, ctArmMat);
  assert.deepEqual(tGloveMesh.skeleton.bones, [wTwistBone, wRootBone], 'remaps bones by name including _TWIST1 fallback');
  assert.equal(tGloveMesh.frustumCulled, false);

  // Missing joint in target weapon rig fails cleanly without mutating.
  const badRoot = new Group();
  const missingBone = new Bone(); missingBone.name = 'does_not_exist';
  const badMesh = new SkinnedMesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'glove_hardknuckle_ct' }));
  badMesh.name = 'ct_viewmodel_glove';
  badMesh.bind(new Skeleton([missingBone]), new Matrix4());
  badRoot.add(missingBone, badMesh);
  assert.equal(bindTeamHands(weaponRoot, badRoot), false);
});

test('bindTeamSleeves draws the team agent sleeves on the weapon skeleton and never stacks them', () => {
  const rig = new Group();
  const upper = new Bone(); upper.name = 'arm_upper_L';
  const lower = new Bone(); lower.name = 'arm_lower_L';
  upper.add(lower);
  rig.add(upper);
  const arms = new SkinnedMesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'bare_arm_133' }));
  arms.bind(new Skeleton([upper, lower]), new Matrix4());
  rig.add(arms);

  // An agent sleeve weights an upper-arm twist joint the viewmodel rig does not have, and
  // carries an unweighted joint the rig also lacks.
  const sleeveSource = (name, jointNames) => {
    const joints = jointNames.map(jointName => Object.assign(new Bone(), { name: jointName }));
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array([0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]), 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array([0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4));
    const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial({ name: 'sleeve' }));
    mesh.name = name;
    mesh.bind(new Skeleton(joints), new Matrix4());
    return new Group().add(...joints, mesh);
  };
  const ct = sleeveSource('ctm_sasfirstperson_sleeves', ['arm_upper_L', 'arm_lower_L_TWIST1', 'pelvis']);
  assert.equal(bindTeamSleeves(rig, ct), true);
  assert.equal(bindTeamSleeves(rig, ct), true);
  const sleeves = () => { const found = []; rig.traverse(node => { if (node.userData.teamSleeve) found.push(node); }); return found; };
  assert.equal(sleeves().length, 1, 'a rebind replaces the sleeve instead of stacking another');
  assert.deepEqual(sleeves()[0].skeleton.bones.slice(0, 2), [upper, lower], 'joints resolve by name with the _TWIST1 fallback');
  assert.equal(sleeves()[0].skeleton.bones[2], upper, 'an unweighted missing joint follows the upper arm');

  const missing = sleeveSource('tm_leetfirstperson_sleeves', ['clavicle_L', 'arm_upper_L']);
  assert.equal(bindTeamSleeves(rig, missing), false, 'a weighted joint the rig lacks aborts the bind');
  assert.equal(sleeves().length, 0);
  assert.equal(bindTeamSleeves(rig, ct), true);
  assert.equal(bindTeamSleeves(rig, null), false, 'no team source clears the sleeves');
  assert.equal(sleeves().length, 0);
});

test('a paint glove skin binds its decoded colour PNG and restores the authored material', () => {
  const authoredMap = new Texture();
  const normalMap = new Texture();
  const armMap = new Texture();
  const glove = new MeshStandardMaterial({ name: 'glove_fingerless', map: authoredMap, normalMap, color: 0x8899aa });
  const arm = new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap });
  const weapon = new MeshStandardMaterial({ name: 'weapon_rif_ak47', map: new Texture() });
  const mesh = new Mesh(undefined, [glove, arm, weapon]);
  const color = new Texture();

  assert.equal(gloveSkinColorUrl('sport-frosty'), 'assets/glove-skins/sport-frosty/sport_frosty_color.png');
  assert.equal(gloveSkinColorUrl('driver-black'), null, 'kits without a colour preview have no decoded colour map');

  // Before the PNG decodes, or when a kit has no PNG, the authored glove stays.
  applyGloveStyle(mesh, 'sport-frosty');
  assert.equal(mesh.material[0].map, authoredMap);
  assert.equal(applyGloveSkinColor(mesh, 'driver-black', color), false);

  assert.equal(applyGloveSkinColor(mesh, 'sport-frosty', color), true);
  assert.equal(mesh.material[0].map, color, 'the decoded colour PNG replaces the glove colour map');
  assert.equal(mesh.material[0].color.getHex(), 0xffffff, 'no authored tint multiplies the skin colours');
  assert.equal(mesh.material[0].normalMap, normalMap, 'the authored normal map survives');
  assert.equal(mesh.material[1].map, armMap, 'the support arm is untouched');
  assert.equal(mesh.material[2], weapon, 'the weapon material is untouched');

  applyGloveStyle(mesh, 'default');
  assert.equal(mesh.material[0].map, authoredMap, 'default restores the authored glove exactly');
  assert.equal(mesh.material[0].color.getHex(), 0x8899aa);
  assert.equal(mesh.material[1].map, armMap);
});

test('paint glove previews expose real normal PNGs and colour previews only where the kit has one', () => {
  assert.equal(gloveSkinNormalUrl('sport-frosty'), 'assets/glove-skins/sport-frosty/sport_frosty_normal.png');
  assert.equal(gloveSkinNormalUrl('sport-creme-pinstripe'),
    'assets/glove-skins/sport-creme-pinstripe/sport_pinstripe_normal.png');
  assert.equal(gloveSkinNormalUrl('sport-red-racer'), 'assets/glove-skins/sport-red-racer/sport_racer_red_normal.png');
  assert.match(gloveSkinNormalUrl('sport-green'), /^assets\/glove-skins\/.+\.png$/,
    'an extracted normal preview is exposed for kits without an authored colour map');
  assert.equal(gloveSkinColorUrl('driver-black'), null, 'no colour preview URL for colour-tint kits');
  assert.match(gloveSkinNormalUrl('driver-black'), /^assets\/glove-skins\/.+\.png$/);
  assert.equal(gloveSkinNormalUrl('not-a-skin'), null);
  assert.equal(gloveSkinColorUrl('not-a-skin'), null);
});

test('applyGloveSkinNormal binds only a real normal preview, keeping authored colour intact', () => {
  const authoredMap = new Texture();
  const authoredNormal = new Texture();
  const armMap = new Texture();
  const arm = new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap });
  const glove = new MeshStandardMaterial({
    name: 'glove_hardknuckle_black',
    map: authoredMap,
    normalMap: authoredNormal,
    color: 0x8899aa,
  });
  const mesh = new Mesh(undefined, [glove, arm]);
  const normal = new Texture();

  assert.equal(applyGloveSkinNormal(mesh, 'default', normal), false, 'no skin preview URL means no normal bind');
  assert.equal(applyGloveSkinNormal(mesh, 'sport-frosty', { isTexture: false }), false);
  assert.equal(mesh.material[0].normalMap, authoredNormal);

  assert.equal(applyGloveSkinNormal(mesh, 'sport-frosty', normal), true);
  assert.equal(mesh.material[0].normalMap, normal, 'the decoded normal PNG replaces the glove normal map');
  assert.equal(mesh.material[0].map, authoredMap, 'the authored colour map survives a normal-only bind');
  assert.equal(mesh.material[0].color.getHex(), 0x8899aa, 'the authored tint survives a normal-only bind');
  assert.equal(mesh.material[1], arm, 'the support arm is untouched');

  applyGloveStyle(mesh, 'default');
  assert.equal(mesh.material[0].normalMap, authoredNormal, 'default restores the authored normal map');
  assert.equal(mesh.material[0].map, authoredMap);
});

test('applyGloveSkinMaps binds colour and normal together and keeps authored fallback per channel', () => {
  const authoredMap = new Texture();
  const authoredNormal = new Texture();
  const armMap = new Texture();
  const makeMesh = () => new Mesh(undefined, [
    new MeshStandardMaterial({
      name: 'glove_hardknuckle_black',
      map: authoredMap,
      normalMap: authoredNormal,
      color: 0x8899aa,
    }),
    new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap }),
  ]);
  const color = new Texture();
  const normal = new Texture();

  const both = makeMesh();
  assert.equal(applyGloveSkinMaps(both, 'sport-creme-pinstripe', { color, normal }), true);
  assert.equal(both.material[0].map, color);
  assert.equal(both.material[0].normalMap, normal);
  assert.equal(both.material[0].color.getHex(), 0xffffff);
  assert.equal(both.material[1].map, armMap);

  const colorOnly = makeMesh();
  assert.equal(applyGloveSkinMaps(colorOnly, 'sport-red-racer', { color }), true);
  assert.equal(colorOnly.material[0].map, color);
  assert.equal(colorOnly.material[0].normalMap, authoredNormal,
    'a missing normal preview keeps the authored normal map');

  const normalOnly = makeMesh();
  assert.equal(applyGloveSkinMaps(normalOnly, 'sport-frosty', { normal }), true);
  assert.equal(normalOnly.material[0].normalMap, normal);
  assert.equal(normalOnly.material[0].map, authoredMap, 'a missing colour preview keeps the authored colour map');
  assert.equal(normalOnly.material[0].color.getHex(), 0x8899aa, 'a missing colour preview keeps the authored tint');

  const noColorPreview = makeMesh();
  assert.equal(applyGloveSkinMaps(noColorPreview, 'driver-black', { color }), false,
    'a kit without a colour preview never binds a foreign colour texture');
  assert.equal(noColorPreview.material[0].map, authoredMap);
  assert.equal(noColorPreview.material[0].normalMap, authoredNormal);

  const normalOnlyKit = makeMesh();
  assert.equal(applyGloveSkinMaps(normalOnlyKit, 'driver-black', { color, normal }), true);
  assert.equal(normalOnlyKit.material[0].map, authoredMap, 'an absent colour preview keeps the authored colour map');
  assert.equal(normalOnlyKit.material[0].normalMap, normal, 'the real normal preview still binds');
  assert.equal(normalOnlyKit.material[0].color.getHex(), 0x8899aa);
});

test('preview maps cover the exported extra-model layer material names without touching arms', () => {
  const color = new Texture();
  const normal = new Texture();
  const models = [
    'glove_slick', 'glove_specialist', 'glove_handwrap',
    'glove_motorcycle', 'glove_bloodhound', 'glove_brokenfang',
  ];
  for (const model of models) {
    const authoredMap = new Texture();
    const authoredNormal = new Texture();
    const armMap = new Texture();
    const arm = new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap });
    const left = new MeshStandardMaterial({
      name: `${model}_left`, map: authoredMap, normalMap: authoredNormal, color: 0x8899aa,
    });
    const right = new MeshStandardMaterial({
      name: `${model}_right`, map: authoredMap, normalMap: authoredNormal, color: 0x8899aa,
    });
    const mesh = new Mesh(undefined, [left, right, arm]);

    assert.equal(applyGloveSkinMaps(mesh, 'sport-frosty', { color, normal }), true, model);
    for (const material of [mesh.material[0], mesh.material[1]]) {
      assert.equal(material.map, color, `${model} colour`);
      assert.equal(material.normalMap, normal, `${model} normal`);
      assert.equal(material.color.getHex(), 0xffffff);
    }
    assert.equal(mesh.material[2], arm, `${model} arm stays authored`);
    applyGloveStyle(mesh, 'default');
    assert.equal(mesh.material[0].map, authoredMap, `${model} restores authored colour`);
    assert.equal(mesh.material[0].normalMap, authoredNormal, `${model} restores authored normal`);
    assert.equal(mesh.material[1].map, authoredMap);
    assert.equal(mesh.material[2].map, armMap);
  }
});

test('glove layer mapping binds every model to its authored exported layer', () => {
  assert.deepEqual(GLOVE_EXPORTED_LAYERS, [
    'hardknuckle', 'fingerless', 'sporty', 'slick', 'specialist',
    'handwrap', 'motorcycle', 'bloodhound', 'brokenfang',
  ]);
  assert.deepEqual([...GLOVE_LAYER_BY_ID.keys()], [
    'hardknuckle', 'fingerless', 'sporty', 'slick', 'specialist',
    'handwrap', 'motorcycle', 'bloodhound', 'brokenfang',
  ]);
  const expected = {
    glove_slick: 'slick',
    glove_specialist: 'specialist',
    glove_handwrap: 'handwrap',
    glove_motorcycle: 'motorcycle',
    glove_bloodhound: 'bloodhound',
    glove_brokenfang: 'brokenfang',
    glove_sporty: 'sporty',
  };
  for (const [model, layer] of Object.entries(expected)) {
    assert.equal(GLOVE_MODEL_LAYERS[model], layer);
    assert.equal(GLOVE_LAYER_BY_ID.get(layer).exported, true);
    const skins = GLOVE_SKINS.filter(skin => skin.model === model);
    assert.ok(skins.length > 0, `${model} has kits`);
    for (const skin of skins) {
      assert.equal(skin.targetGlove, layer, `${skin.id} targets ${layer}`);
      assert.equal(skin.glove, layer, `${skin.id} binds its authored ${layer} layer`);
      assert.equal(gloveTargetLayer(skin.id), layer);
      assert.equal(gloveLayerFor(skin.id), layer);
      // An explicit exported-layer list still evaluates a partial launch state.
      assert.equal(gloveLayerFor(skin.id, []), 'sporty',
        `${skin.id} falls back to sporty when its layer is not in the exported list`);
      assert.equal(gloveLayerFor(skin.id, ['sporty']), 'sporty');
      assert.equal(gloveLayerFor(skin.id, new Set([layer])), layer);
    }
  }

  assert.equal(GLOVE_SKIN_BY_ID.get('driver-black').glove, 'slick');
  assert.equal(gloveLayerFor('driver-black', ['sporty']), 'sporty',
    'evaluating a partial export state leaves the frozen inventory untouched');
  assert.equal(gloveLayerFor('hydra-black-green'), 'bloodhound',
    'Hydra Gloves bind the shared bloodhound layer');
  assert.equal(GLOVE_LAYER_BY_ID.get('sporty').exported, true);
  assert.equal(GLOVE_SKIN_BY_ID.get('sport-frosty').targetGlove, 'sporty');
  assert.equal(GLOVE_SKIN_BY_ID.get('sport-frosty').glove, 'sporty');
  assert.equal(gloveLayerFor('sport-frosty'), 'sporty');
  assert.equal(gloveLayerFor('hardknuckle'), 'hardknuckle');
  assert.equal(gloveLayerFor('fingerless'), 'fingerless');
  assert.equal(gloveLayerFor('fingerless', []), 'fingerless', 'authored default hands ignore the export list');
  assert.equal(gloveLayerFor('not-a-skin'), null);
  assert.equal(gloveTargetLayer('not-a-skin'), null);

  assert.deepEqual(GLOVE_MODEL_FAMILIES.glove_slick, ['Driver Gloves']);
  assert.deepEqual(GLOVE_MODEL_FAMILIES.glove_specialist, ['Specialist Gloves']);
  assert.deepEqual(GLOVE_MODEL_FAMILIES.glove_handwrap, ['Hand Wraps']);
  assert.deepEqual(GLOVE_MODEL_FAMILIES.glove_motorcycle, ['Moto Gloves']);
  assert.deepEqual(GLOVE_MODEL_FAMILIES.glove_bloodhound, ['Bloodhound Gloves', 'Hydra Gloves']);
  assert.deepEqual(GLOVE_MODEL_FAMILIES.glove_brokenfang, ['Broken Fang Gloves']);
  assert.deepEqual(GLOVE_FAMILY_MODELS['Default'], ['glove_hardknuckle', 'glove_fingerless']);
  for (const skin of GLOVE_SKINS) {
    assert.ok(GLOVE_MODEL_FAMILIES[skin.model].includes(skin.family), `${skin.id} model->family`);
    assert.ok(GLOVE_FAMILY_MODELS[skin.family].includes(skin.model), `${skin.id} family->model`);
  }
});

test('authored fingerless and hardknuckle skin ids keep their authored materials', () => {
  const authoredMap = new Texture();
  const glove = new MeshStandardMaterial({ name: 'glove_fingerless', map: authoredMap });
  const mesh = new Mesh(undefined, glove);
  assert.equal(applyGloveStyle(mesh, 'fingerless'), true);
  assert.equal(mesh.material, glove);
  assert.equal(mesh.material.map, authoredMap);
});

test('preview loader binds staggered colour and normal channels together and retries failures', async () => {
  const delays = new Map();
  const failUrls = new Set();
  const requested = [];
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElementNS() {
      const listeners = {};
      const image = {
        complete: false,
        addEventListener(type, fn) {
          (listeners[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
          listeners[type] = (listeners[type] || []).filter(candidate => candidate !== fn);
        },
        set src(url) {
          requested.push(url);
          setTimeout(() => {
            if (failUrls.has(url)) {
              for (const fn of [...(listeners.error || [])]) fn.call(image, { type: 'error' });
              return;
            }
            image.complete = true;
            for (const fn of [...(listeners.load || [])]) fn.call(image, { type: 'load' });
          }, delays.get(url) ?? 0);
        },
      };
      return image;
    },
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const makeRig = () => {
    const authoredMap = new Texture();
    const authoredNormal = new Texture();
    const armMap = new Texture();
    const arm = new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap });
    const glove = new MeshStandardMaterial({
      name: 'glove_hardknuckle_black', map: authoredMap, normalMap: authoredNormal, color: 0x8899aa,
    });
    return { mesh: new Mesh(undefined, [glove, arm]), authoredMap, authoredNormal, armMap, arm };
  };

  try {
    // Colour decodes first and binds; the late normal preview must still reach the remembered model.
    delays.set(gloveSkinColorUrl('sport-frosty'), 5);
    delays.set(gloveSkinNormalUrl('sport-frosty'), 25);
    const staggered = makeRig();
    applyGloveStyle(staggered.mesh, 'sport-frosty');
    assert.equal(staggered.mesh.material[0].map, staggered.authoredMap);
    await sleep(12);
    assert.notEqual(staggered.mesh.material[0].map, staggered.authoredMap);
    assert.equal(staggered.mesh.material[0].normalMap, staggered.authoredNormal);
    await sleep(30);
    const map = staggered.mesh.material[0].map;
    const normalMap = staggered.mesh.material[0].normalMap;
    assert.notEqual(map, staggered.authoredMap);
    assert.notEqual(normalMap, staggered.authoredNormal, 'the late normal channel rebinds onto the model');
    assert.equal(map.colorSpace, SRGBColorSpace);
    assert.equal(normalMap.colorSpace, NoColorSpace);
    assert.equal(map.flipY, false);
    assert.equal(normalMap.flipY, false);
    assert.equal(map.wrapS, RepeatWrapping);
    assert.equal(normalMap.wrapT, RepeatWrapping);
    assert.equal(staggered.mesh.material[0].color.getHex(), 0xffffff);
    assert.equal(staggered.mesh.material[1], staggered.arm);

    // A failed normal preview keeps the authored normal, keeps the colour bind, and retries later.
    const failedNormal = gloveSkinNormalUrl('sport-creme-pinstripe');
    failUrls.add(failedNormal);
    const partial = makeRig();
    applyGloveStyle(partial.mesh, 'sport-creme-pinstripe');
    await sleep(20);
    assert.notEqual(partial.mesh.material[0].map, partial.authoredMap);
    assert.equal(partial.mesh.material[0].normalMap, partial.authoredNormal);
    failUrls.delete(failedNormal);
    applyGloveStyle(partial.mesh, 'sport-creme-pinstripe');
    await sleep(20);
    assert.notEqual(partial.mesh.material[0].normalMap, partial.authoredNormal);

    // Selecting default before decode must not let a stale waiter paint the restored model.
    delays.set(gloveSkinColorUrl('sport-red-racer'), 15);
    delays.set(gloveSkinNormalUrl('sport-red-racer'), 15);
    const abandoned = makeRig();
    applyGloveStyle(abandoned.mesh, 'sport-red-racer');
    applyGloveStyle(abandoned.mesh, 'default');
    await sleep(30);
    assert.equal(abandoned.mesh.material[0].map, abandoned.authoredMap);
    assert.equal(abandoned.mesh.material[0].normalMap, abandoned.authoredNormal);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('gloveRigFor picks each installed skin layer with sporty, ct-hands and authored fallbacks', () => {
  const makeRig = name => ({ scene: new Group(), name });
  const ctHands = makeRig('ct-hands');
  const layers = Object.fromEntries(['slick', 'specialist', 'handwrap', 'motorcycle', 'bloodhound', 'brokenfang', 'sporty']
    .map(layer => [layer, makeRig(layer)]));
  const full = { ctHands, gloveLayers: new Map(Object.entries(layers)) };
  const targets = {
    'driver-black': 'slick',
    'specialist-abstract-green': 'specialist',
    'hand-wraps-camo-grey': 'handwrap',
    'moto-basic-black': 'motorcycle',
    'bloodhound-black-silver': 'bloodhound',
    'broken-fang-floral': 'brokenfang',
    'sport-frosty': 'sporty',
  };
  for (const [skinId, layer] of Object.entries(targets)) {
    assert.equal(gloveRigFor(full, skinId, 't'), layers[layer], `${skinId} binds the installed ${layer} rig`);
    assert.equal(gloveRigFor(full, skinId, 'ct'), layers[layer]);
  }
  // Object-shaped map storage works too.
  assert.equal(gloveRigFor({ gloveLayers: layers }, 'sport-frosty', 't'), layers.sporty);

  // A missing authored layer falls back to sporty, then ct-hands, then authored hands.
  const sportyOnly = { ctHands, gloveLayers: new Map([['sporty', layers.sporty]]) };
  assert.equal(gloveRigFor(sportyOnly, 'driver-black', 't'), layers.sporty);
  assert.equal(gloveRigFor({ ctHands, gloveLayers: new Map() }, 'driver-black', 't'), ctHands);
  assert.equal(gloveRigFor({ gloveLayers: new Map() }, 'driver-black', 't'), null);
  // A kit already targeting sporty does not substitute another layer.
  const slickOnly = { ctHands, gloveLayers: new Map([['slick', layers.slick]]) };
  assert.equal(gloveRigFor(slickOnly, 'sport-frosty', 't'), ctHands);
  assert.equal(gloveRigFor({ gloveLayers: new Map([['slick', layers.slick]]) }, 'sport-frosty', 't'), null);

  assert.equal(gloveRigFor({ ctHands }, 'default', 'ct'), ctHands);
  assert.equal(gloveRigFor({ ctHands }, 'default', 't'), null);
  assert.equal(gloveRigFor({ ctHands }, 'hardknuckle', 'ct'), ctHands);
  assert.equal(gloveRigFor({ ctHands }, 'hardknuckle', 't'), ctHands);
  assert.equal(gloveRigFor(full, 'fingerless', 't'), null);
  assert.equal(gloveRigFor(full, 'bare', 'ct'), null);
  assert.equal(gloveRigFor(full, 'not-a-skin', 't'), null);
  // Descriptor-only layer entries are not bindable rigs.
  assert.equal(gloveRigFor({ gloveLayers: new Map([['sporty', { file: 'source-teams/glove-sporty.glb', sha256: 'a'.repeat(64) }]]) },
    'sport-frosty', 't'), null);
});

test('glove layer rigs bind exported multi-mesh gloves, keep preview maps, and restore authored hands', () => {
  const makeWeaponRig = () => {
    const rig = new Group();
    const hand = new Bone(); hand.name = 'hand_L';
    const lower = new Bone(); lower.name = 'arm_lower_L';
    hand.add(lower);
    rig.add(hand);
    const armGeo = new BufferGeometry();
    const armMat = new MeshStandardMaterial({ name: 'bare_arm_133' });
    const armMesh = new SkinnedMesh(armGeo, armMat);
    armMesh.name = 'weapon_arms.unnamed_1';
    armMesh.bind(new Skeleton([hand, lower]), new Matrix4());
    const gloveGeo = new BufferGeometry();
    const gloveMat = new MeshStandardMaterial({ name: 'glove_fingerless' });
    const gloveMesh = new SkinnedMesh(gloveGeo, gloveMat);
    gloveMesh.name = 'weapon_arms.unnamed_1_1';
    gloveMesh.bind(new Skeleton([hand, lower]), new Matrix4());
    rig.add(armMesh, gloveMesh);
    return { rig, hand, lower, armMesh, armMat, armGeo, gloveMesh, gloveMat, gloveGeo };
  };
  const makeLayer = model => {
    const root = new Group();
    const hand = new Bone(); hand.name = 'hand_L';
    const twist = new Bone(); twist.name = 'arm_lower_L_TWIST1';
    root.add(hand, twist);
    const skeleton = new Skeleton([hand, twist], [new Matrix4(), new Matrix4()]);
    const part = (key, name, materialName) => {
      const geometry = new BufferGeometry();
      const material = new MeshStandardMaterial({ name: materialName });
      const mesh = new SkinnedMesh(geometry, material);
      mesh.name = name;
      root.add(mesh);
      mesh.bind(skeleton, new Matrix4());
      return { key, geometry, material, mesh };
    };
    const left = part('left', `${model}.viewmodel`, `${model}_left`);
    const right = part('right', `${model}.viewmodel_1`, `${model}_right`);
    const arm = part('arm', `${model}.viewmodel_2`, 'bare_arm_133');
    return { rig: { scene: root }, root, hand, twist, left, right, arm };
  };
  const skinnedNamed = (rig, materialName) => {
    const found = [];
    rig.traverse(node => { if (node.isSkinnedMesh && node.material?.name === materialName) found.push(node); });
    return found;
  };

  const weapon = makeWeaponRig();
  const slick = makeLayer('glove_slick');
  const map = { ctHands: { scene: new Group() }, gloveLayers: new Map([['slick', slick.rig]]) };

  // Runtime map can resolve the layer directly.
  assert.equal(applyGloveStyle(weapon.rig, 'driver-black', map), true);
  assert.equal(weapon.gloveMesh.geometry, slick.left.geometry, 'target glove mesh takes the first exported glove part');
  assert.equal(weapon.gloveMesh.material, slick.left.material);
  assert.equal(weapon.armMesh.geometry, slick.arm.geometry);
  assert.equal(weapon.armMesh.material, slick.arm.material);
  assert.deepEqual(weapon.gloveMesh.skeleton.bones, [weapon.hand, weapon.lower],
    'layer skeleton is remapped onto the weapon bones including the _TWIST1 fallback');
  const right = skinnedNamed(weapon.rig, 'glove_slick_right');
  assert.equal(right.length, 1, 'the second glove mesh is mounted beside the weapon target');
  assert.equal(right[0].geometry, slick.right.geometry);
  assert.equal(right[0].material, slick.right.material);
  assert.equal(right[0].parent, weapon.gloveMesh.parent);
  assert.deepEqual(right[0].skeleton.bones, [weapon.hand, weapon.lower]);
  assert.equal(right[0].frustumCulled, false);

  // Colour + normal previews still patch every bound glove material and leave arms alone.
  const color = new Texture();
  const normal = new Texture();
  assert.equal(applyGloveSkinMaps(weapon.rig, 'sport-frosty', { color, normal }), true);
  for (const mesh of [weapon.gloveMesh, right[0]]) {
    assert.equal(mesh.material.map, color);
    assert.equal(mesh.material.normalMap, normal);
    assert.equal(mesh.material.color.getHex(), 0xffffff);
  }
  assert.equal(weapon.armMesh.material, slick.arm.material, 'the support arm keeps the layer authored material');

  // Default restores the authored weapon hands and removes mounted extras.
  assert.equal(applyGloveStyle(weapon.rig, 'default'), true);
  assert.equal(weapon.gloveMesh.geometry, weapon.gloveGeo);
  assert.equal(weapon.gloveMesh.material, weapon.gloveMat);
  assert.equal(weapon.armMesh.geometry, weapon.armGeo);
  assert.equal(weapon.armMesh.material, weapon.armMat);
  assert.equal(skinnedNamed(weapon.rig, 'glove_slick_right').length, 0);
  assert.equal(skinnedNamed(weapon.rig, 'glove_slick_left').length, 0);

  // No installed layer for the skin leaves the authored hands untouched.
  assert.equal(applyGloveStyle(weapon.rig, 'driver-black', { gloveLayers: new Map() }), true);
  assert.equal(weapon.gloveMesh.geometry, weapon.gloveGeo);
  assert.equal(weapon.gloveMesh.material, weapon.gloveMat);
  assert.equal(weapon.armMesh.material, weapon.armMat);

  // Missing authored layer falls back to an installed sporty layer.
  const sporty = makeLayer('glove_sporty');
  applyGloveStyle(weapon.rig, 'driver-black', { gloveLayers: new Map([['sporty', sporty.rig]]) });
  assert.equal(weapon.gloveMesh.geometry, sporty.left.geometry);
  assert.equal(skinnedNamed(weapon.rig, 'glove_sporty_right').length, 1);
  applyGloveStyle(weapon.rig, 'default');
  assert.equal(weapon.gloveMesh.geometry, weapon.gloveGeo);

  // An incompatible layer rig fails cleanly and keeps the authored hands.
  const broken = new Group();
  const wrongBone = new Bone(); wrongBone.name = 'does_not_exist';
  const brokenMesh = new SkinnedMesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'glove_slick_left' }));
  brokenMesh.name = 'glove_slick.viewmodel';
  broken.add(wrongBone, brokenMesh);
  brokenMesh.bind(new Skeleton([wrongBone]), new Matrix4());
  assert.equal(applyGloveStyle(weapon.rig, 'driver-black', { scene: broken }), true);
  assert.equal(weapon.gloveMesh.geometry, weapon.gloveGeo);
  assert.equal(weapon.gloveMesh.material, weapon.gloveMat);
  assert.equal(weapon.armMesh.material, weapon.armMat);
  assert.equal(skinnedNamed(weapon.rig, 'glove_slick_left').length, 0);
});

test('every installed paint layer binds through its authored kit and falls back when a layer is incompatible', () => {
  const makeWeapon = () => {
    const root = new Group();
    const hand = new Bone(); hand.name = 'hand_L';
    root.add(hand);
    const gloveGeo = new BufferGeometry();
    const gloveMat = new MeshStandardMaterial({ name: 'glove_fingerless' });
    const glove = new SkinnedMesh(gloveGeo, gloveMat);
    glove.bind(new Skeleton([hand]), new Matrix4());
    root.add(glove);
    return { root, hand, glove, gloveGeo, gloveMat };
  };
  const makeLayer = (layer, boneName = 'hand_L') => {
    const scene = new Group();
    const bone = new Bone(); bone.name = boneName;
    scene.add(bone);
    const geometry = new BufferGeometry();
    const material = new MeshStandardMaterial({ name: `glove_${layer}_left` });
    const mesh = new SkinnedMesh(geometry, material);
    mesh.name = `glove_${layer}.viewmodel`;
    scene.add(mesh);
    mesh.bind(new Skeleton([bone]), new Matrix4());
    return { scene, geometry, material };
  };
  const targets = {
    slick: 'driver-black',
    specialist: 'specialist-abstract-green',
    handwrap: 'hand-wraps-camo-grey',
    motorcycle: 'moto-basic-black',
    bloodhound: 'bloodhound-black-silver',
    brokenfang: 'broken-fang-floral',
    sporty: 'sport-frosty',
  };
  const layers = new Map(Object.keys(targets).map(layer => [layer, makeLayer(layer)]));
  const fullMap = { gloveLayers: layers };
  for (const [layer, skinId] of Object.entries(targets)) {
    const weapon = makeWeapon();
    assert.equal(applyGloveStyle(weapon.root, skinId, fullMap), true);
    assert.equal(weapon.glove.geometry, layers.get(layer).geometry, `${skinId} binds glove-${layer}.glb`);
    assert.equal(weapon.glove.material.name, layers.get(layer).material.name, `${skinId} keeps the glove-${layer} material`);
    assert.equal(gloveRigFor(fullMap, skinId, 'ct'), gloveRigFor(fullMap, skinId, 't'));
    assert.equal(gloveRigFor(fullMap, skinId, 't'), layers.get(layer));
  }

  // A loaded layer whose skeleton cannot bind this weapon rig falls through to sporty,
  // then ct-hands, and finally leaves the authored hands when nothing is installed.
  const brokenSlick = makeLayer('slick', 'missing_bone');
  const ctHands = { scene: new Group() };
  const weapon = makeWeapon();
  assert.equal(applyGloveStyle(weapon.root, 'driver-black', {
    ctHands, gloveLayers: new Map([['slick', brokenSlick], ['sporty', layers.get('sporty')]]),
  }), true);
  assert.equal(weapon.glove.geometry, layers.get('sporty').geometry, 'incompatible authored layer falls back to sporty');

  const weaponCt = makeWeapon();
  const ctBone = new Bone(); ctBone.name = 'hand_L';
  ctHands.scene.add(ctBone);
  const ctGeo = new BufferGeometry();
  const ctMesh = new SkinnedMesh(ctGeo, new MeshStandardMaterial({ name: 'glove_hardknuckle_black' }));
  ctMesh.name = 'glove_hardknuckle.viewmodel';
  ctHands.scene.add(ctMesh);
  ctMesh.bind(new Skeleton([ctBone]), new Matrix4());
  applyGloveStyle(weaponCt.root, 'driver-black', { ctHands, gloveLayers: new Map([['slick', brokenSlick]]) });
  assert.equal(weaponCt.glove.geometry, ctGeo, 'incompatible authored layer with no sporty falls back to ct-hands');

  const weaponAuthored = makeWeapon();
  applyGloveStyle(weaponAuthored.root, 'driver-black', { gloveLayers: new Map([['slick', brokenSlick]]) });
  assert.equal(weaponAuthored.glove.geometry, weaponAuthored.gloveGeo,
    'incompatible authored layer with no fallback keeps the authored hands');
  assert.equal(weaponAuthored.glove.material, weaponAuthored.gloveMat);

  // Rig entries wrapped as { rig } are accepted as well.
  const wrapped = { gloveLayers: new Map([['sporty', { rig: layers.get('sporty') }]]) };
  assert.equal(gloveRigFor(wrapped, 'sport-frosty', 't'), layers.get('sporty'));
});

test('the CS2 gloves settings section exposes the picker host and installed-layer note', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const section = html.match(/<div class="drawer-group" id="cs-gloves-group">([\s\S]*?)\n          <\/div>/);
  assert.ok(section, 'glove settings group exists');
  assert.match(section[1], /id="glove-picker"/);
  assert.match(section[1], /source-teams\/ct-hands\.glb/);
  assert.match(section[1], /id="glove-ct"/);
  assert.match(section[1], /id="glove-t"/);
});

test('glove previews nobody wears are released past a byte limit, least recently worn first', t => {
  const load = TextureLoader.prototype.load, hadDocument = 'document' in globalThis;
  const loaded = new Map(), disposed = [];
  if (!hadDocument) globalThis.document = {};
  TextureLoader.prototype.load = (url, done) => {
    const texture = new Texture({ width: 2048, height: 2048 });
    texture.addEventListener('dispose', () => disposed.push(url));
    loaded.set(url, (loaded.get(url) ?? 0) + 1);
    done(texture);
  };
  t.after(() => {
    TextureLoader.prototype.load = load;
    releaseGloveTextures([], 0);
    if (!hadDocument) delete globalThis.document;
  });
  const urls = skin => [skin.previewColorTexture, skin.previewNormalTexture];
  // Some pairs share a cloth or normal file; these five have their own, so a count of reads is a count for one pair.
  const uses = url => GLOVE_SKINS.filter(skin => urls(skin).includes(url)).length;
  const skins = GLOVE_SKINS.filter(skin => skin.kind !== 'default' && urls(skin).every(url => url && uses(url) === 1)).slice(0, 5);
  assert.equal(skins.length, 5);
  const model = new Group().add(new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'glove_sporty_left' })));
  for (const skin of skins) applyGloveStyle(model, skin.id);
  // Going back to the first pair makes it the most recent one; the last is worn.
  applyGloveStyle(model, skins[0].id);
  applyGloveStyle(model, skins[4].id);
  const pair = 2 * 2048 * 2048 * 4 * 4 / 3;
  assert.equal(Math.floor(SPARE_GLOVE_BYTES / pair), 2, 'two spare 2048 pairs fit');
  releaseGloveTextures([skins[4].id]);
  assert.deepEqual(new Set(disposed), new Set([skins[1], skins[2]].flatMap(urls)));
  assert.equal(model.children[0].material.map.image.width, 2048);
  releaseGloveTextures([skins[4].id], 0);
  assert.equal(disposed.length, 8, 'an idle lobby keeps only the worn pair');
  // A released pair decodes again when it is picked once more; the worn one was never read twice.
  applyGloveStyle(model, skins[1].id);
  assert.equal(loaded.get(skins[1].previewColorTexture), 2);
  assert.equal(loaded.get(skins[4].previewColorTexture), 1);
});

test('a preview that decodes after the gloves were put on asks for another picture', t => {
  const load = TextureLoader.prototype.load, hadDocument = 'document' in globalThis;
  const arriving = [];
  let redraws = 0;
  if (!hadDocument) globalThis.document = {};
  TextureLoader.prototype.load = (url, done) => { arriving.push(done); };
  onGlovePreviews(() => redraws++);
  t.after(() => {
    TextureLoader.prototype.load = load;
    onGlovePreviews(() => {});
    releaseGloveTextures([], 0);
    if (!hadDocument) delete globalThis.document;
  });
  const skin = GLOVE_SKINS.find(({ kind, previewColorTexture, previewNormalTexture }) => kind !== 'default' && previewColorTexture && previewNormalTexture);
  const model = new Group().add(new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'glove_sporty_left' })));
  applyGloveStyle(model, skin.id);
  assert.equal(model.children[0].material.map, null);
  const [color, normal] = [new Texture({ width: 8, height: 8 }), new Texture({ width: 8, height: 8 })];
  arriving[0](color);
  assert.equal(model.children[0].material.map, color);
  arriving[1](normal);
  assert.equal(model.children[0].material.normalMap, normal);
  assert.equal(redraws, 2, 'each arrival changes the picture');
});
