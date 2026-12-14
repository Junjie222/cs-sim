import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, BufferGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, Texture } from 'three';
import { applyGloveStyle, bindTeamHands, GLOVE_STYLES, gloveStyleId } from '../src/gloves.mjs';

test('bare hands use the support-arm skin; authored gloves remain an option', () => {
  const gloveMap = new Texture();
  const armMap = new Texture();
  const glove = new MeshStandardMaterial({ name: 'glove_fingerless', map: gloveMap, color: 0x777777 });
  const arm = new MeshStandardMaterial({ name: 'bare_arm_133', map: armMap, color: 0xc79a7d });
  const mesh = new Mesh(undefined, [glove, arm]);
  const originalGlove = glove.color.getHex();
  const originalArm = arm.color.getHex();

  assert.deepEqual(GLOVE_STYLES.map(style => style.id), ['bare', 'default']);
  assert.equal(gloveStyleId('hardknuckle'), 'bare');
  assert.equal(gloveStyleId('fingerless'), 'bare');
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
