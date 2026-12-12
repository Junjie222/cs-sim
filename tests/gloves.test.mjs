import assert from 'node:assert/strict';
import test from 'node:test';
import { Mesh, MeshStandardMaterial, Texture } from 'three';
import { applyGloveStyle, GLOVE_STYLES, gloveStyleId } from '../src/gloves.mjs';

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
