import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { OPERATOR_SLOT } from '../src/match.mjs';
import { lookForMotionBlur, lookForPreset } from '../src/editor-look.mjs';
import { createView } from '../src/view.mjs';

const start = { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0 };

function fixture() {
  const world = new THREE.Scene();
  world.name = 'World';
  const view = createView(world, { solids: [] });
  const passes = [];
  const renderer = {
    isWebGLRenderer: true,
    outputColorSpace: THREE.SRGBColorSpace,
    domElement: { width: 1280, height: 720 },
    autoClear: true,
    target: null,
    getRenderTarget() { return this.target; },
    setRenderTarget(target) { this.target = target; },
    render(scene) { passes.push({ name: scene.name, target: this.target }); },
    clearDepth() {},
  };
  function draw(pose = {}, time = 0, mode = 'pov', size) {
    passes.length = 0;
    view.draw(renderer, { ...start, ...pose }, mode, time, size);
    return passes.map(pass => [pass.name, pass.target !== null]);
  }
  return { draw, renderer, view };
}

const normal = [['World', false], ['FirstPersonViewmodels', false]];
const blurred = [['World', true], ['MotionBlurPost', false], ['FirstPersonViewmodels', false]];

test('gameplay blur uses camera history and draws the viewmodel on top', () => {
  const { draw, renderer, view } = fixture();
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60), blurred);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09 }, 2 / 60), normal);
  assert.equal(renderer.autoClear, true);
  const target = { external: true };
  renderer.setRenderTarget(target);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.12 }, 3 / 60, 'pov', { width: 160, height: 90 }),
    [['World', true], ['FirstPersonViewmodels', true]]);
  assert.equal(renderer.getRenderTarget(), target);
  view.dispose();
});

test('blur history clears after camera cuts, long stalls, disabling and resizing', () => {
  const { draw, renderer, view } = fixture();
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09, motionBlurReset: true }, 1 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.15 }, 2 / 60), blurred);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.25 }, 1), normal);
  renderer.domElement.width = 960;
  renderer.domElement.height = 540;
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.35 }, 1 + 1 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.40 }, 1 + 2 / 60), blurred);
  assert.deepEqual(draw({ yaw: 0.45 }, 1 + 3 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.50 }, 1 + 4 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.55, x: 10 }, 1 + 5 / 60), normal);
  view.dispose();
});

test('scope changes reset camera history and keep the reticle over the blurred world', () => {
  const { draw, view } = fixture();
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  const scoped = { motionBlur: 1, weapon: OPERATOR_SLOT, scopeLevel: 1 };
  assert.deepEqual(draw({ ...scoped, yaw: 0.05 }, 1 / 60), [['World', false], ['OperatorScope', false]]);
  assert.deepEqual(draw({ ...scoped, yaw: 0.09 }, 2 / 60), [
    ['World', true], ['MotionBlurPost', false], ['OperatorScope', false],
  ]);
  view.dispose();
});

test('depth of field takes over the world pass, so the editor drops it while the blur is on', () => {
  // Cinematic has depth of field. Drawn as it is, the blur never happens: that was "the motion blur stopped working".
  const cinematic = lookForPreset('cinematic');
  assert.ok(cinematic.dof > 0);
  const raw = fixture();
  raw.view.setLook(cinematic);
  raw.draw({ motionBlur: 1 });
  assert.ok(raw.draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60).every(([name]) => name !== 'MotionBlurPost'));
  raw.view.dispose();
  // With lookForMotionBlur the camera blur is drawn, in the preview and the render alike.
  const { draw, view } = fixture();
  view.setLook(lookForMotionBlur(cinematic, 1));
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60), blurred);
  // Blur off hands the depth of field back.
  view.setLook(lookForMotionBlur(cinematic, 0));
  assert.deepEqual(draw({ yaw: 0.12 }, 2 / 60).map(([name]) => name), ['World', 'DepthOfFieldPost', 'FirstPersonViewmodels']);
  view.dispose();
});

test('lookForMotionBlur leaves looks without depth of field alone and returns the same look for the same input', () => {
  const plain = lookForPreset('noir');
  assert.equal(lookForMotionBlur(plain, 1), plain);
  const cinematic = lookForPreset('cinematic');
  assert.equal(lookForMotionBlur(cinematic, 0), cinematic);
  assert.equal(lookForMotionBlur(cinematic, 0.4), lookForMotionBlur(cinematic, 1.5));
  assert.equal(lookForMotionBlur(cinematic, 1).dof, 0);
  assert.equal(lookForMotionBlur(cinematic, 1).contrast, cinematic.contrast);
  assert.equal(cinematic.dof, 0.25, 'the look itself is not changed');
});
