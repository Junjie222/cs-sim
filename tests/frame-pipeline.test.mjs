import assert from 'node:assert/strict';
import * as THREE from 'three';
import test from 'node:test';
import {
  createFramePipeline, IDLE_RELEASE_FRAMES, MAX_SUPERSAMPLE_PIXELS, needsInternalSize, normalizeFrameSettings, safeFrameScale,
} from '../src/frame-pipeline.mjs';
import { canvasSide } from '../src/scene-target.mjs';
import { isScreenTarget, onScreen, screenSize } from '../src/screen-target.mjs';
import { DEFAULT_LOOK, worldFxIsNeutral } from '../src/editor-look.mjs';
import { FRAME_UNIFORMS } from '../src/frame-uniforms.mjs';
import { fakeWebGL } from './fake-webgl.mjs';

test('frame settings drop junk and clamp to the supported ranges', () => {
  const rest = { samples: 4, resolution: 1 };
  assert.deepEqual(normalizeFrameSettings(undefined), { mode: 'off', scale: 1, sharpness: 0, ...rest });
  assert.deepEqual(normalizeFrameSettings({ mode: 'dlss', scale: 'x', sharpness: NaN }), { mode: 'off', scale: 1, sharpness: 0, ...rest });
  assert.deepEqual(normalizeFrameSettings({ mode: 'temporal', scale: 0.1, sharpness: 4 }), { mode: 'temporal', scale: 0.25, sharpness: 1, ...rest });
  assert.deepEqual(normalizeFrameSettings({ mode: 'fsr1', scale: 9, sharpness: 0.35 }), { mode: 'fsr1', scale: 2, sharpness: 0.35, ...rest });
  assert.equal(normalizeFrameSettings({ samples: 0 }).samples, 0);
  assert.equal(normalizeFrameSettings({ samples: 3 }).samples, 4);
  assert.equal(normalizeFrameSettings({ resolution: 0.8 }).resolution, 0.8);
  assert.equal(normalizeFrameSettings({ resolution: 1.5 }).resolution, 1);
  assert.equal(normalizeFrameSettings({ resolution: NaN }).resolution, 1);
});

test('only upscaling and supersampling leave the normal path; world atmosphere draws on it', () => {
  const off = { mode: 'off', scale: 1, sharpness: 0 };
  assert.equal(needsInternalSize(off), false);
  assert.equal(needsInternalSize({ ...off, mode: 'fsr1' }), true);
  assert.equal(needsInternalSize({ ...off, mode: 'temporal' }), true, 'temporal anti-aliasing at full size as well');
  assert.equal(needsInternalSize({ ...off, scale: 1.5 }), true);
  for (const field of ['heightFog', 'shafts', 'ao', 'reflections', 'wetness', 'puddles']) {
    assert.equal(worldFxIsNeutral({ ...DEFAULT_LOOK, [field]: 0.5 }), false, field);
  }
  assert.equal(worldFxIsNeutral(DEFAULT_LOOK), true);
});

test('supersampling stays inside the texture size and the pixel budget', () => {
  // 1080p at 3x is under budget and under 16k textures.
  assert.equal(safeFrameScale(3, 1920, 1080, 16384), 3);
  // 4K at 3x is cut to the budget, never below native.
  const fourK = safeFrameScale(3, 3840, 2160, 16384);
  assert.ok(fourK < 3 && fourK > 2, `4K scale ${fourK}`);
  assert.ok(3840 * fourK * 2160 * fourK <= MAX_SUPERSAMPLE_PIXELS * 1.0001);
  // The GPU's texture limit wins over everything.
  assert.equal(safeFrameScale(2, 1920, 1080, 2048), 2048 / 1920);
  // Upscaling (scale under 1) is untouched by the budget, even for huge outputs.
  assert.equal(safeFrameScale(0.5, 7680, 4320, 16384), 0.5);
  assert.equal(safeFrameScale(1, 8000, 8000, 16384), 1);
});

test('screen targets: the canvas and pipeline targets count, other targets do not', () => {
  const pipelineTarget = { width: 960, height: 540, userData: { screen: true } };
  const offscreen = { width: 256, height: 256, userData: {} };
  assert.equal(isScreenTarget(null), true);
  assert.equal(isScreenTarget(pipelineTarget), true);
  assert.equal(isScreenTarget(offscreen), false);
  const renderer = { target: null, domElement: { width: 1920, height: 1080 }, getRenderTarget() { return this.target; } };
  assert.equal(onScreen(renderer), true);
  assert.deepEqual(screenSize(renderer), { width: 1920, height: 1080 });
  renderer.target = pipelineTarget;
  assert.equal(onScreen(renderer), true);
  assert.deepEqual(screenSize(renderer), { width: 960, height: 540 });
  // Dynamic resolution draws into part of a target that keeps its size.
  renderer.target = { ...pipelineTarget, viewport: new THREE.Vector4(0, 0, 720, 405) };
  assert.deepEqual(screenSize(renderer), { width: 720, height: 405 });
  renderer.target = offscreen;
  assert.equal(onScreen(renderer), false);
  assert.deepEqual(screenSize(renderer), { width: 1920, height: 1080 });
});

test('a frame draws the world into a flagged screen target at the internal size', () => {
  const renderer = {
    target: null, outputColorSpace: 'srgb', capabilities: { maxTextureSize: 8192 },
    getDrawingBufferSize(out) { return out.set(1600, 900); },
    setRenderTarget(target) { this.target = target; },
    getRenderTarget() { return this.target; },
  };
  const pipeline = createFramePipeline();
  const size = pipeline.begin(renderer, { mode: 'fsr1', scale: 0.5, sharpness: 0 });
  assert.deepEqual(size, { width: 800, height: 450 });
  assert.ok(renderer.target, 'the world target is bound');
  assert.equal(isScreenTarget(renderer.target), true);
  assert.equal(onScreen(renderer), true);
  assert.deepEqual(screenSize(renderer), { width: 800, height: 450 });
  pipeline.dispose();
});

function fakeRenderer() {
  return {
    target: null, outputColorSpace: 'srgb', capabilities: { maxTextureSize: 8192 }, autoClear: true, draws: [],
    getDrawingBufferSize(out) { return out.set(1600, 900); },
    setRenderTarget(target) { this.target = target; },
    getRenderTarget() { return this.target; },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    clear() {},
    render(scene) { this.draws.push({ target: this.target, material: scene.children[0]?.material }); },
  };
}

test('without a screen-space pass the overlays draw straight over the world; temporal frames keep them apart', () => {
  const camera = new THREE.PerspectiveCamera();
  const renderer = fakeRenderer();
  const pipeline = createFramePipeline();
  pipeline.begin(renderer, { mode: 'fsr1', scale: 0.5, sharpness: 0 });
  const world = renderer.target;
  pipeline.afterWorld(renderer, { camera, look: DEFAULT_LOOK });
  assert.equal(renderer.target, world, 'the scope and viewmodel draw into the world target');
  assert.equal(renderer.draws.length, 0, 'no full-frame copy');
  pipeline.end(renderer, { camera });
  assert.equal(renderer.draws[0].material.uniforms.image.value, world.texture, 'the upscaler reads the world target');

  renderer.draws.length = 0;
  pipeline.begin(renderer, { mode: 'temporal', scale: 0.5, sharpness: 0 });
  pipeline.afterWorld(renderer, { camera, look: DEFAULT_LOOK });
  assert.notEqual(renderer.target, world, 'the temporal resolve finds the viewmodel by the overlay depth');
  assert.equal(isScreenTarget(renderer.target), true);
  assert.equal(renderer.draws.length, 1, 'the world is copied under the overlays');
  pipeline.dispose();
});

test('the rebuilt frame can go to a texture for the last pass, leaving the canvas bound', () => {
  const camera = new THREE.PerspectiveCamera();
  const renderer = fakeRenderer();
  const pipeline = createFramePipeline();
  pipeline.begin(renderer, { mode: 'fsr1', scale: 0.5, sharpness: 0 });
  assert.equal(pipeline.end(renderer, { camera }), null);
  assert.equal(renderer.draws.at(-1).target, null, 'by default the frame resolves onto the canvas');

  pipeline.begin(renderer, { mode: 'fsr1', scale: 0.5, sharpness: 0 });
  const image = pipeline.end(renderer, { camera, toTexture: true });
  const output = renderer.draws.at(-1).target;
  assert.ok(output && output.texture === image.texture);
  assert.deepEqual([output.width, output.height], [1600, 900], 'the output size, not the internal size');
  assert.deepEqual([image.width, image.height, image.targetWidth, image.targetHeight], [1600, 900, 1600, 900]);
  assert.equal(isScreenTarget(output), true, 'encoded exactly as the canvas would be');
  assert.equal(image.texture.minFilter, THREE.LinearFilter, 'the grade reads between its pixels');
  assert.equal(renderer.target, null);
  pipeline.dispose();
});

test('the internal targets are freed after a run of frames on the normal path, or at once after an export', () => {
  const renderer = fakeRenderer();
  const pipeline = createFramePipeline();
  const disposed = [];
  pipeline.begin(renderer, { mode: 'off', scale: 2, sharpness: 0 });
  const world = renderer.target;
  world.addEventListener('dispose', () => disposed.push('world'));
  world.depthTexture.addEventListener('dispose', () => disposed.push('depth'));
  pipeline.end(renderer, { camera: null });
  const normalFrames = count => {
    for (let frame = 0; frame < count; frame++) {
      pipeline.begin(renderer, { mode: 'off', scale: 1 });
      pipeline.end(renderer, { camera: null });
    }
  };
  normalFrames(IDLE_RELEASE_FRAMES - 1);
  assert.deepEqual(disposed, [], 'a short break keeps them');
  pipeline.begin(renderer, { mode: 'off', scale: 2, sharpness: 0 });
  assert.equal(renderer.target, world, 'and a frame that needs them again reuses them');
  pipeline.end(renderer, { camera: null });
  normalFrames(IDLE_RELEASE_FRAMES);
  assert.deepEqual(disposed.sort(), ['depth', 'world']);
  pipeline.begin(renderer, { mode: 'off', scale: 1.5, sharpness: 0 });
  const next = renderer.target;
  assert.notEqual(next, world, 'the next supersampled frame allocates afresh');
  pipeline.end(renderer, { camera: null });
  let freed = false;
  next.addEventListener('dispose', () => { freed = true; });
  pipeline.release();
  assert.equal(freed, true);
  pipeline.dispose();
});

test('a normal frame draws everything into one surface and resolves it once', () => {
  const web = fakeWebGL({ width: 1600, height: 900 });
  const { renderer } = web;
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createFramePipeline();
  const overlays = [new THREE.Scene(), new THREE.Scene(), new THREE.Scene()];
  const size = pipeline.begin(renderer, { look: DEFAULT_LOOK });
  assert.deepEqual(size, { width: 1600, height: 900 });
  assert.equal(pipeline.native(), true);
  const surface = renderer.getRenderTarget();
  assert.equal(isScreenTarget(surface), true);
  assert.equal(surface.samples, 0, 'three must not resolve it after every render');
  renderer.render(new THREE.Scene());
  pipeline.afterWorld(renderer, { camera, look: DEFAULT_LOOK });
  for (const scene of overlays) {
    assert.equal(renderer.getRenderTarget(), surface, 'the scope, the viewmodel and the overlays');
    renderer.render(scene);
  }
  assert.equal(web.resolves('color'), 0);
  const image = pipeline.end(renderer, { camera });
  assert.equal(web.resolves('color'), 1);
  assert.equal(web.resolves('depth'), 0);
  assert.equal(pipeline.resolves, 1);
  assert.equal(pipeline.samples, 4);
  assert.equal(renderer.getRenderTarget(), null, 'the canvas is bound for the last pass');
  assert.deepEqual([image.width, image.height, image.targetWidth, image.targetHeight], [1600, 900, 1600, 900]);
  assert.notEqual(image.texture, surface.texture);
  assert.equal(web.log.find(entry => entry.blit).from, renderer.properties.get(surface).__webglFramebuffer);
  pipeline.dispose();
  assert.deepEqual(web.live, { framebuffers: 0, renderbuffers: 0 });
});

test('dynamic resolution changes the viewport and never the surface, and leaves atmosphere looks at full size', () => {
  const web = fakeWebGL({ width: 1600, height: 900 });
  const { renderer } = web;
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createFramePipeline();
  const allocated = () => web.allocations.length;
  let texture;
  for (const resolution of [1, 0.95, 0.7, 0.85, 1]) {
    const size = pipeline.begin(renderer, { resolution });
    assert.deepEqual(size, { width: 1600 * resolution, height: 900 * resolution });
    assert.deepEqual(screenSize(renderer), size, 'weather and overlays size themselves by what is drawn');
    assert.equal(FRAME_UNIFORMS.frameScale.value, resolution);
    const image = pipeline.end(renderer, { camera, toTexture: true });
    assert.deepEqual([image.width, image.height, image.targetWidth, image.targetHeight], [1600, 900, 1600, 900], 'the last pass gets a full frame');
    if (resolution === 1) texture ??= image.texture;
    assert.equal(image.texture === texture, resolution === 1, 'a full frame is handed over as it was drawn');
    assert.equal(allocated(), 2, 'one colour and one depth buffer, once');
  }
  // A blit of a multisampled surface may not be scaled, and always covers all of it.
  assert.ok(web.log.filter(entry => entry.blit).every(entry => entry.same && entry.size[0] === 1600 && entry.size[1] === 900));
  assert.deepEqual(pipeline.begin(renderer, { resolution: 0.7, look: { ...DEFAULT_LOOK, ao: 0.5 } }), { width: 1600, height: 900 });
  pipeline.end(renderer, { camera });
  web.resize(1280, 720);
  pipeline.begin(renderer, {});
  pipeline.end(renderer, { camera });
  assert.equal(allocated(), 4, 'a new canvas size does allocate');
  assert.deepEqual(web.live, { framebuffers: 1, renderbuffers: 2 }, 'and frees the old surface');
  pipeline.dispose();
});

test('a frame drawn at a lower dynamic resolution is rebuilt at full size; a full one costs no pass more', () => {
  const web = fakeWebGL({ width: 1600, height: 900 });
  const { renderer } = web;
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createFramePipeline();
  const drawn = (request, options) => {
    web.clearLog();
    pipeline.begin(renderer, request);
    const image = pipeline.end(renderer, { camera, ...options });
    assert.equal(renderer.getRenderTarget(), null);
    return { image, passes: web.draws() };
  };
  assert.deepEqual(drawn({ resolution: 1, sharpness: 1 }).passes, [], 'only the resolve');
  const straight = drawn({ resolution: 0.7, sharpness: 1 });
  assert.deepEqual(straight.passes, [['UpscalePost', 'data'], ['UpscalePost', 'canvas']]);
  assert.equal(straight.image, null, 'with no last pass it is on the canvas already');
  const graded = drawn({ resolution: 0.7 }, { toTexture: true });
  assert.deepEqual(graded.passes, [['UpscalePost', 'data'], ['UpscalePost', 'screen']]);
  assert.equal(graded.image.width, 1600);
  let freed = 0;
  graded.image.texture.addEventListener('dispose', () => { freed += 1; });
  const target = web.log.findLast(entry => entry.on === 'screen').target;
  target.addEventListener('dispose', () => { freed += 1; });
  for (let i = 0; i < IDLE_RELEASE_FRAMES; i++) drawn({ resolution: 1 }, { toTexture: true });
  assert.equal(freed, 1, 'its target goes once frames have been full for a while');
  // The camera monitor's picture is drawn, and shown, at a third of the size.
  const small = drawn({ resolution: 0.35 });
  assert.deepEqual(small.passes, []);
  assert.equal(small.image.width, 560);
  pipeline.dispose();
});

test('the canvas covers the stage in whole screen pixels at every Windows scaling', () => {
  const pixels = (client, device, ratio) => Math.floor(canvasSide(client, device, ratio) * ratio);
  for (const ratio of [1, 1.1, 1.25, 1.5, 1.75, 2]) {
    for (const device of [1920, 1919, 1080, 1030, 1367]) {
      assert.equal(pixels(Math.round(device / ratio), device, ratio), device, `${device} at ${ratio}`);
    }
  }
  assert.equal(canvasSide(1920, 1920, 1), 1920);
  assert.equal(canvasSide(1097, undefined, 1.75), 1097);
  assert.equal(canvasSide(800, 1920, 1), 800, 'a measure from before the last layout does not fit');
});

test('the sample count follows the setting, the GPU and the size of the frame', () => {
  const web = fakeWebGL({ width: 1600, height: 900, maxSamples: 4 });
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createFramePipeline();
  const drawn = samples => {
    pipeline.begin(web.renderer, { samples });
    pipeline.end(web.renderer, { camera });
    return pipeline.samples;
  };
  assert.equal(drawn(4), 4);
  assert.equal(drawn(0), 0);
  assert.equal(drawn(2), 2);
  assert.equal(drawn(8), 4, 'the GPU offers no more');
  web.resize(7680, 4320);
  assert.equal(drawn(4), 0, 'an 8K export is drawn without');
  pipeline.dispose();
});

test('atmosphere on the normal path resolves the world once more, colour and depth, and draws back into the surface', () => {
  const web = fakeWebGL({ width: 1600, height: 900 });
  const { renderer } = web;
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createFramePipeline();
  const look = { ...DEFAULT_LOOK, heightFog: 0.5, reflections: 0.4 };
  pipeline.begin(renderer, { look });
  const surface = renderer.getRenderTarget();
  renderer.render(new THREE.Scene());
  web.clearLog();
  pipeline.afterWorld(renderer, { camera, look });
  assert.equal(renderer.getRenderTarget(), surface);
  assert.equal(web.log.filter(entry => entry.draw).at(-1).target, surface);
  assert.deepEqual([web.resolves('color'), web.resolves('depth')], [1, 1]);
  pipeline.end(renderer, { camera });
  assert.deepEqual([web.resolves('color'), web.resolves('depth')], [2, 1]);
  pipeline.dispose();
});

test('a restored WebGL context gets a new surface without touching the lost one', () => {
  const web = fakeWebGL();
  const camera = new THREE.PerspectiveCamera();
  const pipeline = createFramePipeline();
  pipeline.begin(web.renderer, {});
  pipeline.end(web.renderer, { camera });
  // three makes a new info object, and forgets every property, when it sets itself up again.
  web.renderer.info = {};
  const { live } = web;
  const before = { ...live };
  pipeline.begin(web.renderer, {});
  pipeline.end(web.renderer, { camera });
  assert.equal(web.allocations.length, 4);
  assert.deepEqual(live, { framebuffers: before.framebuffers + 1, renderbuffers: before.renderbuffers + 2 }, 'nothing of the old context is deleted');
  pipeline.dispose();
});

test('the frame uniforms and hooks tell the world renderer what is being drawn', () => {
  const web = fakeWebGL({ width: 1000, height: 500 });
  const { renderer } = web;
  const camera = new THREE.PerspectiveCamera(60, 2, 0.1, 100);
  const pipeline = createFramePipeline();
  const calls = [];
  const removeBefore = pipeline.onBeforeWorld((r, details) => calls.push(['before', r.getRenderTarget() !== null, details.width, details.time]));
  pipeline.onAfterWorld((r, details) => calls.push(['after', r.getRenderTarget() !== null, details.camera === camera]));
  const draw = (options, time) => {
    pipeline.begin(renderer, options);
    pipeline.beforeWorld(renderer, { camera, time });
    renderer.render(new THREE.Scene());
    pipeline.worldDrawn(renderer, { camera, time });
    pipeline.afterWorld(renderer, { camera, look: null, time });
    pipeline.end(renderer, { camera });
  };
  const { frameSize, frameMipBias, frameTime, frameViewProjection, framePreviousViewProjection } = FRAME_UNIFORMS;
  draw({}, 1);
  assert.deepEqual(calls, [['before', true, 1000, 1], ['after', true, true]]);
  assert.deepEqual(frameSize.value.toArray(), [1000, 500]);
  assert.equal(frameTime.value, 1);
  assert.equal(frameMipBias.value, 0);
  assert.deepEqual(framePreviousViewProjection.value.elements, frameViewProjection.value.elements, 'the first frame has no motion');
  const first = [...frameViewProjection.value.elements];
  camera.position.x = 2;
  draw({}, 2);
  assert.deepEqual(framePreviousViewProjection.value.elements, first);
  assert.notDeepEqual(frameViewProjection.value.elements, first);
  camera.position.x = 9;
  draw({ reset: true }, 3);
  assert.deepEqual(framePreviousViewProjection.value.elements, frameViewProjection.value.elements, 'nor does a cut');
  removeBefore();
  calls.length = 0;
  draw({ mode: 'fsr1', scale: 0.5 }, 4);
  assert.deepEqual(calls, [['after', true, true]]);
  assert.equal(frameMipBias.value, -1, 'an upscaler wants the textures of the full size');
  pipeline.dispose();
});
