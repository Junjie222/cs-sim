import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene, Vector4 } from 'three';
import { captureThumbnail, thumbnailTime } from '../src/project-thumbnail.mjs';
import { createView } from '../src/view.mjs';

test('selects a frame from the exported trim, honoring the review playhead or a recorded highlight', () => {
  const take = { tickRate: 10, frames: Array.from({ length: 101 }, () => ({})), events: [] };
  take.frames[2].shot = true;
  assert.equal(thumbnailTime(take, 3, 8), 5.5);
  take.events = [{ type: 'bhop', tick: 42 }, { type: 'jumpbug', tick: 53 }];
  assert.ok(Math.abs(thumbnailTime(take, 3, 8, 3) - 5.4) < 1e-9);
  assert.equal(thumbnailTime(take, 3, 8, 4.9), 4.9);
  take.frames[55].shot = true;
  assert.equal(thumbnailTime(take, 3, 8, 9), 5.5);
  assert.equal(thumbnailTime(take, 5.3, 5.33), 5.33);
});

test('captures a bounded region and restores the display viewport after success and failure', t => {
  const source = { width: 1920, height: 1080 };
  const pixels = new Uint8ClampedArray(480 * 270 * 4);
  const draws = [];
  class Canvas {
    constructor(w, h) { assert.deepEqual([w, h], [480, 270]); }
    getContext() { return { drawImage: (...args) => draws.push(args), getImageData: () => ({ data: pixels }) }; }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  Object.defineProperty(globalThis, 'OffscreenCanvas', { value: Canvas, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'OffscreenCanvas', original);
    else delete globalThis.OffscreenCanvas;
  });
  const viewport = new Vector4(1, 2, 3, 4), scissor = new Vector4(5, 6, 7, 8);
  let testEnabled = false;
  const renderer = {
    domElement: source, getContext: () => ({ isContextLost: () => false }), getRenderTarget: () => null, getPixelRatio: () => 2,
    getViewport: target => target.copy(viewport), getScissor: target => target.copy(scissor), getScissorTest: () => testEnabled,
    setViewport: (...args) => args.length === 1 ? viewport.copy(args[0]) : viewport.set(...args),
    setScissor: (...args) => args.length === 1 ? scissor.copy(args[0]) : scissor.set(...args),
    setScissorTest: enabled => { testEnabled = enabled; },
  };
  const checkDraw = size => {
    assert.deepEqual(size, { width: 480, height: 270 });
    assert.equal(testEnabled, true);
    assert.deepEqual(viewport.toArray(), [0, 0, 240, 135]);
    assert.deepEqual(scissor.toArray(), [0, 0, 240, 135]);
  };
  assert.equal(captureThumbnail(renderer, checkDraw), pixels.buffer);
  assert.deepEqual(draws, [[source, 0, 810, 480, 270, 0, 0, 480, 270]]);
  assert.throws(() => captureThumbnail(renderer, size => { checkDraw(size); throw new Error('frame unavailable'); }));
  assert.equal(testEnabled, false);
  assert.deepEqual(viewport.toArray(), [1, 2, 3, 4]);
  assert.deepEqual(scissor.toArray(), [5, 6, 7, 8]);
});

test('a project preview uses its own aspect and does not bake Source bot outlines into the image', () => {
  const world = new Scene();
  const view = createView(world, { solids: [] });
  const pose = {
    x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, health: 100, weapon: 0,
    bots: [[2, 0, -4, 0.5, 0, 100, 0]],
  };
  const passes = [];
  const renderer = {
    domElement: { width: 800, height: 600 }, clearDepth() {},
    render(scene, camera) {
      if (scene === world) passes.push([camera.aspect, world.getObjectByName('FallbackBotGlow').visible]);
    },
  };
  view.draw(renderer, pose, 'pov', 1, { width: 480, height: 270 });
  view.draw(renderer, pose, 'pov', 0);
  assert.deepEqual(passes, [[16 / 9, false], [4 / 3, true]]);
});
