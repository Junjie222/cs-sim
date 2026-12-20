import assert from 'node:assert/strict';
import * as THREE from 'three';
import test from 'node:test';
import {
  createFramePipeline, IDLE_RELEASE_FRAMES, MAX_SUPERSAMPLE_PIXELS, needsPipeline, normalizeFrameSettings, safeFrameScale,
} from '../src/frame-pipeline.mjs';
import { isScreenTarget, onScreen, screenSize } from '../src/screen-target.mjs';
import { DEFAULT_LOOK, worldFxIsNeutral } from '../src/editor-look.mjs';

test('frame settings drop junk and clamp to the supported ranges', () => {
  assert.deepEqual(normalizeFrameSettings(undefined), { mode: 'off', scale: 1, sharpness: 0 });
  assert.deepEqual(normalizeFrameSettings({ mode: 'dlss', scale: 'x', sharpness: NaN }), { mode: 'off', scale: 1, sharpness: 0 });
  assert.deepEqual(normalizeFrameSettings({ mode: 'temporal', scale: 0.1, sharpness: 4 }), { mode: 'temporal', scale: 0.25, sharpness: 1 });
  assert.deepEqual(normalizeFrameSettings({ mode: 'fsr1', scale: 9, sharpness: 0.35 }), { mode: 'fsr1', scale: 2, sharpness: 0.35 });
});

test('the pipeline only runs for upscaling, supersampling or world atmosphere', () => {
  const off = { mode: 'off', scale: 1, sharpness: 0 };
  assert.equal(needsPipeline(off, DEFAULT_LOOK), false);
  assert.equal(needsPipeline(off, null), false);
  assert.equal(needsPipeline({ ...off, mode: 'fsr1' }, DEFAULT_LOOK), true);
  assert.equal(needsPipeline({ ...off, scale: 1.5 }, DEFAULT_LOOK), true);
  for (const field of ['heightFog', 'shafts', 'ao', 'reflections', 'wetness', 'puddles']) {
    assert.equal(needsPipeline(off, { ...DEFAULT_LOOK, [field]: 0.5 }), true, field);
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

test('the finished frame can go to a texture for the LUT pass, leaving the canvas bound', () => {
  const camera = new THREE.PerspectiveCamera();
  const renderer = fakeRenderer();
  const pipeline = createFramePipeline();
  pipeline.begin(renderer, { mode: 'fsr1', scale: 0.5, sharpness: 0 });
  assert.equal(pipeline.end(renderer, { camera }), null);
  assert.equal(renderer.draws.at(-1).target, null, 'by default the frame resolves onto the canvas');

  pipeline.begin(renderer, { mode: 'fsr1', scale: 0.5, sharpness: 0 });
  const texture = pipeline.end(renderer, { camera, toTexture: true });
  const output = renderer.draws.at(-1).target;
  assert.ok(output && output.texture === texture);
  assert.deepEqual([output.width, output.height], [1600, 900], 'the output size, not the internal size');
  assert.equal(isScreenTarget(output), true, 'encoded exactly as the canvas would be');
  assert.equal(texture.minFilter, THREE.NearestFilter);
  assert.equal(renderer.target, null);
  pipeline.dispose();
});

test('the screen targets are freed after a run of frames drawn without the pipeline, or at once after an export', () => {
  const renderer = fakeRenderer();
  const pipeline = createFramePipeline();
  const disposed = [];
  pipeline.begin(renderer, { mode: 'off', scale: 2, sharpness: 0 });
  const world = renderer.target;
  world.addEventListener('dispose', () => disposed.push('world'));
  world.depthTexture.addEventListener('dispose', () => disposed.push('depth'));
  pipeline.end(renderer, { camera: null });
  for (let frame = 1; frame < IDLE_RELEASE_FRAMES; frame++) pipeline.idle();
  assert.deepEqual(disposed, [], 'a short break keeps them');
  pipeline.begin(renderer, { mode: 'off', scale: 2, sharpness: 0 });
  assert.equal(renderer.target, world, 'and a frame that needs them again reuses them');
  pipeline.end(renderer, { camera: null });
  for (let frame = 0; frame < IDLE_RELEASE_FRAMES; frame++) pipeline.idle();
  assert.deepEqual(disposed.sort(), ['depth', 'world']);
  pipeline.begin(renderer, { mode: 'off', scale: 1.5, sharpness: 0 });
  const next = renderer.target;
  assert.notEqual(next, world, 'the next piped frame allocates afresh');
  pipeline.end(renderer, { camera: null });
  let freed = false;
  next.addEventListener('dispose', () => { freed = true; });
  pipeline.release();
  assert.equal(freed, true);
  pipeline.dispose();
});
