import assert from 'node:assert/strict';
import test from 'node:test';
import { Mesh, MeshStandardMaterial, Texture } from 'three';
import { applyGloveStyle, GLOVE_STYLES, gloveStyleId } from '../src/gloves.mjs';

test('glove styles recolour both hands and Default restores the authored material', () => {
  const gloveMap = new Texture();
  const glove = new MeshStandardMaterial({ name: 'glove_fingerless', map: gloveMap, color: 0x777777 });
  const arm = new MeshStandardMaterial({ name: 'bare_arm_133', color: 0xc79a7d });
  const mesh = new Mesh(undefined, [glove, arm]);
  const originalGlove = glove.color.getHex();
  const originalArm = arm.color.getHex();

  applyGloveStyle(mesh, 'sport-black');
  assert.equal(gloveStyleId('sport-black'), 'sport-black');
  assert.equal(mesh.material[0].color.getHex(), 0x15191d);
  assert.equal(mesh.material[0].map, null);
  assert.equal(mesh.material[1].color.getHex(), 0x15191d, 'the bare support hand is tinted too');

  applyGloveStyle(mesh, 'default');
  assert.equal(mesh.material[0].color.getHex(), originalGlove);
  assert.equal(mesh.material[0].map, gloveMap);
  assert.equal(mesh.material[1].color.getHex(), originalArm);
  assert.equal(new Set(GLOVE_STYLES.map(style => style.id)).size, GLOVE_STYLES.length);
  assert.equal(gloveStyleId('not-a-style'), 'default');
});
