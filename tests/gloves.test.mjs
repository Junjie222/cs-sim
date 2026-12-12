import assert from 'node:assert/strict';
import test from 'node:test';
import { Mesh, MeshStandardMaterial, Texture } from 'three';
import { applyGloveStyle, GLOVE_STYLES, gloveStyleId } from '../src/gloves.mjs';

test('only the authored gloves are offered; no invented style can darken the hands', () => {
  const gloveMap = new Texture();
  const glove = new MeshStandardMaterial({ name: 'glove_fingerless', map: gloveMap, color: 0x777777 });
  const arm = new MeshStandardMaterial({ name: 'bare_arm_133', color: 0xc79a7d });
  const mesh = new Mesh(undefined, [glove, arm]);
  const originalGlove = glove.color.getHex();
  const originalArm = arm.color.getHex();

  assert.deepEqual(GLOVE_STYLES.map(style => style.id), ['default']);
  assert.equal(gloveStyleId('hardknuckle'), 'default');
  assert.equal(gloveStyleId('fingerless'), 'default');
  assert.equal(gloveStyleId('not-a-style'), 'default');

  applyGloveStyle(mesh, 'default');
  assert.equal(mesh.material[0].map, gloveMap);
  assert.equal(mesh.material[0].color.getHex(), originalGlove);
  assert.equal(mesh.material[1].map, null);
  assert.equal(mesh.material[1].color.getHex(), originalArm);
});
