import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { OPERATOR_SLOT } from '../src/match.mjs';
import { lookForMotionBlur, lookForPreset, normalizeLook } from '../src/editor-look.mjs';
import { FRAME_DEFAULTS } from '../src/frame-pipeline.mjs';
import { maxBlurRadiusPixels, motionBlurTileSize, shutterShare } from '../src/motion-blur.mjs';
import { createView } from '../src/view.mjs';
import { fakeWebGL, plainGuns } from './fake-webgl.mjs';

const start = { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0 };

function fixture() {
  const world = new THREE.Scene();
  world.name = 'World';
  const view = createView(world, { solids: [] }, { localWeapons: plainGuns() });
  const web = fakeWebGL();
  const { renderer } = web;
  // The frame's passes and where each went, then how often the multisampled surface was resolved.
  function draw(pose = {}, time = 0, mode = 'pov', size) {
    web.clearLog();
    view.draw(renderer, { ...start, ...pose }, mode, time, size);
    return web.draws();
  }
  return { draw, renderer, view, web };
}

// Everything goes to the one multisampled surface; only the finished frame reaches the canvas.
const present = ['FramePresent', 'canvas'];
const normal = [['World', 'screen'], ['FirstPersonViewmodels', 'screen'], present];
const blurPasses = [
  ['World', 'screen'],
  ['MotionBlurVelocity', 'data'],
  ['MotionBlurTileMaxH', 'data'],
  ['MotionBlurTileMaxV', 'data'],
  ['MotionBlurNeighborMax', 'data'],
  ['MotionBlurPost', 'screen'],
];
const blurred = [...blurPasses, ['FirstPersonViewmodels', 'screen'], present];

test('gameplay blur uses camera history and draws the viewmodel on top', () => {
  const { draw, renderer, view, web } = fixture();
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  assert.equal(web.resolves('color'), 1);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60), blurred);
  assert.equal(web.resolves('color'), 2, 'the world for the blur, then the finished frame');
  assert.equal(web.resolves('depth'), 1);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09 }, 2 / 60), normal);
  assert.equal(web.resolves('color'), 1);
  assert.equal(web.resolves('depth'), 0);
  assert.equal(renderer.autoClear, true);
  const target = { external: true };
  renderer.setRenderTarget(target);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.12 }, 3 / 60, 'pov', { width: 160, height: 90 }),
    [['World', 'data'], ['FirstPersonViewmodels', 'data']]);
  assert.equal(renderer.getRenderTarget(), target);
  view.dispose();
});

test('the blur of a frame goes by the clock of its camera, not by game time that a slow frame held back', () => {
  const { draw, view } = fixture();
  draw({ motionBlur: 1, cameraTime: 10 }, 0);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.02, cameraTime: 10.01 }, 0.01), blurred);
  // 20 ms went by, but the simulation ran out of time and stood still.
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.06, cameraTime: 10.03 }, 0.01), blurred);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.26, cameraTime: 10.13 }, 0.03), normal, 'a real stall is a cut');
  view.dispose();
});

test('the shutter is open for the same time however long frames take', () => {
  for (const elapsed of [0.002, 0.004, 0.0083, 0.016, 0.05]) assert.ok(Math.abs(shutterShare(0.7, elapsed) * elapsed - 0.7 / 60) < 1e-12);
});

test('blur history clears after camera cuts, long stalls, disabling and resizing', () => {
  const { draw, view, web } = fixture();
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.09, motionBlurReset: true }, 1 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.15 }, 2 / 60), blurred);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.25 }, 1), normal);
  web.resize(960, 540);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.35 }, 1 + 1 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.40 }, 1 + 2 / 60), blurred);
  assert.deepEqual(draw({ yaw: 0.45 }, 1 + 3 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.50 }, 1 + 4 / 60), normal);
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.55, x: 10 }, 1 + 5 / 60), normal);
  view.dispose();
});

test('scope changes reset camera history and keep the reticle over the blurred world', () => {
  const { draw, view, web } = fixture();
  assert.deepEqual(draw({ motionBlur: 1 }), normal);
  const scoped = { motionBlur: 1, weapon: OPERATOR_SLOT, scopeLevel: 1 };
  assert.deepEqual(draw({ ...scoped, yaw: 0.05 }, 1 / 60), [['World', 'screen'], ['OperatorScope', 'screen'], present]);
  assert.equal(web.resolves('color'), 1, 'a scoped frame is resolved once too');
  assert.deepEqual(draw({ ...scoped, yaw: 0.09 }, 2 / 60), [...blurPasses, ['OperatorScope', 'screen'], present]);
  view.dispose();
});

test('a look with the simple focus blur gives it up while motion blur is on, and focus with a lens is drawn with it', () => {
  // Cinematic has the simple depth of field. The blur has to be there: once it was not, "the motion blur stopped working".
  const cinematic = lookForPreset('cinematic');
  assert.ok(cinematic.dof > 0);
  const lens = normalizeLook({ ...cinematic, fstop: 2 });
  assert.equal(lookForMotionBlur(lens, 1), lens);
  const both = fixture();
  both.view.setLook(lens);
  both.draw({ motionBlur: 1 });
  const passes = both.draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60).map(([name]) => name);
  assert.ok(passes.includes('DepthOfFieldPost') && passes.includes('MotionBlurPost'), passes.join());
  assert.ok(passes.indexOf('DepthOfFieldPost') < passes.indexOf('MotionBlurPost'), 'what is out of focus is blurred before it moves');
  both.view.dispose();
  // With lookForMotionBlur the camera blur is drawn, in the preview and the render alike.
  const { draw, view } = fixture();
  view.setLook(lookForMotionBlur(cinematic, 1));
  // The cinematic look is graded: its last pass draws onto the canvas instead of the plain one.
  const ungraded = passes => {
    assert.deepEqual(passes.at(-1), ['LookPost', 'canvas']);
    return passes.filter(([name]) => name !== 'LookPost');
  };
  assert.deepEqual(ungraded(draw({ motionBlur: 1 })), normal.slice(0, -1));
  assert.deepEqual(ungraded(draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60)), blurred.slice(0, -1));
  // Blur off hands the depth of field back.
  view.setLook(lookForMotionBlur(cinematic, 0));
  assert.deepEqual(ungraded(draw({ yaw: 0.12 }, 2 / 60)),
    [['World', 'screen'], ['DepthOfFieldPost', 'screen'], ['FirstPersonViewmodels', 'screen']]);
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

test('blur radius and tile size scale cleanly with screen height and stay within shader bounds', () => {
  assert.equal(maxBlurRadiusPixels(720), 32.4);
  assert.equal(maxBlurRadiusPixels(1080), 48.6);
  assert.equal(maxBlurRadiusPixels(2160), 64);
  assert.ok(motionBlurTileSize(720) >= maxBlurRadiusPixels(720));
  assert.ok(motionBlurTileSize(1080) >= maxBlurRadiusPixels(1080));
  assert.ok(motionBlurTileSize(2160) >= maxBlurRadiusPixels(2160));
  assert.ok(motionBlurTileSize(2160) <= 64);
  // The velocity is stored at half size, so a tile is a whole number of its texels.
  for (const height of [360, 720, 900, 1080, 1440, 2160]) assert.equal(motionBlurTileSize(height) % 2, 0, `${height}p`);
});

test('the blur keeps no multisampled surface of its own, and its velocity is a quarter of the frame', () => {
  const { draw, view, web } = fixture();
  draw({ motionBlur: 1 });
  const surfaces = web.allocations.length;
  assert.deepEqual(web.allocations.map(({ samples, width, height }) => [samples, width, height]), [[4, 1280, 720], [4, 1280, 720]],
    'one colour and one depth buffer');
  draw({ motionBlur: 1, yaw: 0.09 }, 1 / 60);
  assert.equal(web.allocations.length, surfaces);
  const velocity = web.log.find(entry => entry.draw === 'MotionBlurVelocity').target;
  assert.deepEqual([velocity.width, velocity.height], [640, 360]);
  // Turning the blur off frees its targets; the surface belongs to the frame and goes with the view.
  let freed = false;
  velocity.addEventListener('dispose', () => { freed = true; });
  draw({ yaw: 0.1 }, 2 / 60);
  assert.equal(freed, true);
  view.dispose();
  assert.deepEqual(web.live, { framebuffers: 0, renderbuffers: 0 });
});

test('a change of the dynamic resolution keeps the blur running in the same targets', () => {
  const { draw, view, web } = fixture();
  view.setFrame(null, { ...FRAME_DEFAULTS, resolution: 1 });
  draw({ motionBlur: 1 });
  draw({ motionBlur: 1, yaw: 0.05 }, 1 / 60);
  const velocity = () => web.log.find(entry => entry.draw === 'MotionBlurVelocity')?.target;
  const first = velocity();
  view.setFrame(null, { ...FRAME_DEFAULTS, resolution: 0.75 });
  assert.deepEqual(draw({ motionBlur: 1, yaw: 0.1 }, 2 / 60).slice(0, -2), blurred.slice(0, -1), 'no frame without blur in between');
  assert.equal(velocity(), first);
  assert.deepEqual(first.viewport.toArray(), [0, 0, 480, 270]);
  assert.equal(web.allocations.length, 2);
  view.dispose();
});
