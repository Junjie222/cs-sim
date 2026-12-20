import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { DEFAULT_LOOK, gradeIsNeutral, LOOK_FIELDS, lookForPreset, normalizeLook } from '../src/editor-look.mjs';
import {
  BLOOM_LEVELS, bloomLevelCount, bloomLevelSizes, bloomLevelWeights, createLookPost, DISTORTION_K1, DISTORTION_K2,
  distortionCoefficients, distortionZoom, FLARE_LEVEL, grainCellSize, grainChannelNorm, grainSeed, HALATION_WEIGHTS,
  levelWeights, lookPostIsNeutral, lookPostPlan, referenceLevel, sharpenTap, STREAK_FALLOFF, STREAK_LEVEL, STREAK_PASSES,
  STREAK_REACH, STREAK_TAPS, streakPass,
} from '../src/look-post.mjs';

const close = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

test('the post pass is neutral exactly when the old grade was', () => {
  assert.equal(lookPostIsNeutral(DEFAULT_LOOK), true);
  for (const id of ['default', 'night', 'cinematic', 'vivid', 'noir', 'neon']) {
    const look = lookForPreset(id);
    assert.equal(lookPostIsNeutral(look), gradeIsNeutral(look), id);
  }
  for (const name of ['bloom', 'halation', 'flare', 'streak', 'distortion', 'grain', 'sharpen', 'chromatic']) {
    assert.equal(lookPostIsNeutral(normalizeLook({ [name]: 0.4 })), false, name);
  }
  // Size and colour of an effect that is off draw nothing.
  assert.equal(lookPostIsNeutral(normalizeLook({ bloomSize: 0.9, grainSize: 2.5, grainColor: 1 })), true);
});

test('only the passes a look needs are planned', () => {
  const plan = lookPostPlan(DEFAULT_LOOK);
  assert.deepEqual(plan, { bloom: false, flare: false, streak: false, streakLevel: STREAK_LEVEL, flareLevel: FLARE_LEVEL,
    levels: 0, passes: 1 });
  // Sharpen, grain, distortion and the colour grade all happen in the single final pass.
  assert.equal(lookPostPlan(normalizeLook({ sharpen: 0.5, grain: 0.5, distortion: -0.4, saturation: 1.3 })).passes, 1);

  const bloom = lookPostPlan(normalizeLook({ bloom: 0.3 }));
  assert.equal(bloom.levels, BLOOM_LEVELS);
  assert.equal(bloom.bloom, true);
  assert.equal(bloom.passes, BLOOM_LEVELS * 2);
  assert.equal(lookPostPlan(normalizeLook({ halation: 0.3 })).bloom, true);

  const flare = lookPostPlan(normalizeLook({ flare: 0.5 }));
  assert.deepEqual([flare.bloom, flare.flare, flare.levels, flare.passes], [false, true, FLARE_LEVEL + 1, FLARE_LEVEL + 3]);

  const streak = lookPostPlan(normalizeLook({ streak: 0.5 }));
  assert.deepEqual([streak.bloom, streak.streak, streak.levels, streak.passes], [false, true, 1, 1 + 1 + STREAK_PASSES + 1]);

  const all = lookPostPlan(normalizeLook({ bloom: 0.3, flare: 0.5, streak: 0.5 }));
  assert.equal(all.levels, BLOOM_LEVELS);
  assert.equal(all.passes, BLOOM_LEVELS * 2 + 1 + STREAK_PASSES + 1);
  // A 4K export runs one level more and reads the flare and streak from the levels that match 1080p's.
  const big = lookPostPlan(normalizeLook({ bloom: 0.3, flare: 0.5, streak: 0.5 }), 2160);
  assert.deepEqual([big.levels, big.streakLevel, big.flareLevel], [BLOOM_LEVELS + 1, STREAK_LEVEL + 1, FLARE_LEVEL + 1]);
  assert.equal(lookPostPlan(normalizeLook({ flare: 0.5 }), 2160).levels, FLARE_LEVEL + 2);
  // A small preview reads them from its own first levels.
  const small = lookPostPlan(normalizeLook({ flare: 0.5, streak: 0.5 }), 270);
  assert.deepEqual([small.streakLevel, small.flareLevel, small.levels], [0, 0, 1]);
  // The plan object is reused, not reallocated, every frame.
  const reused = {};
  assert.equal(lookPostPlan(DEFAULT_LOOK, 1080, reused), reused);
});

test('bloom levels halve from half resolution and never reach zero', () => {
  const sizes = bloomLevelSizes(1920, 1080);
  assert.deepEqual(sizes.map(size => [size.width, size.height]),
    [[960, 540], [480, 270], [240, 135], [120, 67], [60, 33], [30, 16]]);
  const tiny = bloomLevelSizes(40, 9, 6);
  assert.deepEqual(tiny.map(size => [size.width, size.height]), [[20, 4], [10, 2], [5, 1], [2, 1], [1, 1], [1, 1]]);
  const reused = bloomLevelSizes(100, 100);
  assert.equal(bloomLevelSizes(200, 200, 3, reused), reused);
  assert.equal(reused.length, 3);
  assert.equal(reused[0].width, 100);
});

test('the chain stops where 1080p\'s does, so a 4K glow reaches as far across the frame as the preview\'s', () => {
  assert.equal(bloomLevelCount(1080), BLOOM_LEVELS);
  assert.equal(bloomLevelCount(2160), BLOOM_LEVELS + 1);
  assert.equal(bloomLevelCount(4320), BLOOM_LEVELS + 2);
  assert.equal(bloomLevelCount(540), BLOOM_LEVELS - 1);
  assert.equal(bloomLevelCount(1440), BLOOM_LEVELS + 1);
  assert.ok(bloomLevelCount(10) >= 2);
  // The last level is about as tall as 1080p's last level (16 rows) at every size.
  for (const height of [540, 720, 1080, 1440, 2160, 4320]) {
    const sizes = bloomLevelSizes(Math.round(height * 16 / 9), height);
    const last = sizes.at(-1).height;
    assert.ok(last >= 11 && last <= 23, `${height}: ${last}`);
  }
  assert.equal(referenceLevel(2, 1080), 2);
  assert.equal(referenceLevel(2, 2160), 3);
  assert.equal(referenceLevel(2, 540), 1);
  assert.equal(referenceLevel(0, 2160), 1);
  assert.equal(referenceLevel(0, 300), 0);
});

test('level weights move to the levels that blur as far as 1080p\'s and keep their sum', () => {
  const reference = bloomLevelWeights(0.5);
  assert.deepEqual(levelWeights(reference, 1080), reference);
  // 4K: every level moves one finer level down the chain; the finest level adds nothing of its own.
  const doubled = levelWeights(reference, 2160);
  assert.equal(doubled.length, BLOOM_LEVELS + 1);
  assert.equal(doubled[0], 0);
  for (let i = 0; i < BLOOM_LEVELS; i++) close(doubled[i + 1], reference[i], 1e-12);
  // Half height: the two finest 1080p levels fold into the first level.
  const halved = levelWeights(reference, 540);
  close(halved[0], reference[0] + reference[1], 1e-12);
  for (const height of [200, 540, 720, 1000, 1080, 1440, 2160, 3000]) {
    for (const weights of [reference, HALATION_WEIGHTS, bloomLevelWeights(0), bloomLevelWeights(1)]) {
      const spread = levelWeights(weights, height);
      assert.equal(spread.length, bloomLevelCount(height));
      close(spread.reduce((sum, w) => sum + w, 0), 1, 1e-12);
      assert.ok(spread.every(w => w >= 0));
    }
  }
  // In between, a weight is split between the two nearest levels by how close each is.
  const between = levelWeights([0, 0, 1, 0, 0, 0], 1080 * 2 ** 0.25);
  close(between[2], 0.75, 1e-12);
  close(between[3], 0.25, 1e-12);
  const reused = [];
  assert.equal(levelWeights(reference, 1080, reused), reused);
});

test('bloom level weights spread light without adding any, and glow size moves it outward', () => {
  for (const size of [0, 0.25, 0.5, 0.75, 1]) {
    const weights = bloomLevelWeights(size);
    assert.equal(weights.length, BLOOM_LEVELS);
    close(weights.reduce((sum, w) => sum + w, 0), 1, 1e-12);
    assert.ok(weights.every(w => w > 0));
  }
  const tight = bloomLevelWeights(0);
  const wide = bloomLevelWeights(1);
  assert.ok(tight[0] > tight[BLOOM_LEVELS - 1]);
  assert.ok(wide[BLOOM_LEVELS - 1] > wide[0]);
  // Glow size's default keeps most of the glow close to the source, like a real lens.
  const normal = bloomLevelWeights(LOOK_FIELDS.bloomSize.value);
  assert.ok(normal[0] > normal[1] && normal[1] > normal[BLOOM_LEVELS - 1]);
  // Wider levels get more of the glow as the size grows.
  let previous = -1;
  for (let size = 0; size <= 1; size += 0.1) {
    const outer = bloomLevelWeights(size).slice(3).reduce((sum, w) => sum + w, 0);
    assert.ok(outer > previous);
    previous = outer;
  }
  assert.deepEqual(bloomLevelWeights(Number.NaN), bloomLevelWeights(0.5));
  close(HALATION_WEIGHTS.reduce((sum, w) => sum + w, 0), 1, 1e-12);
  assert.equal(HALATION_WEIGHTS.length, BLOOM_LEVELS);
});

test('grain cells are measured in 1080p pixels, so a 4K export grains like the preview', () => {
  close(grainCellSize(1, 1080), 1);
  close(grainCellSize(2.5, 1080), 2.5);
  close(grainCellSize(1, 2160), 2);
  close(grainCellSize(0.5, 540), 0.25);
  close(grainCellSize(3, 720), 2);
  assert.equal(grainCellSize(undefined, 1080), 1);
  assert.ok(grainCellSize(0, 1080) > 0);
});

test('the grain pattern holds for a 24th of a second and is the same every time that frame is drawn', () => {
  assert.equal(grainSeed(0), 0);
  assert.equal(grainSeed(1 / 48), 0);
  assert.equal(grainSeed(1 / 24 + 1e-9), 1);
  assert.equal(grainSeed(1), 24);
  assert.equal(grainSeed(10.5), grainSeed(10.5));
  assert.notEqual(grainSeed(10.5), grainSeed(10.5 + 1 / 24));
  assert.ok(grainSeed(-3) >= 0);
  assert.ok(Number.isInteger(grainSeed(1e9)) && grainSeed(1e9) < 2 ** 20);
  assert.equal(grainSeed(Number.NaN), 0);
});

test('grain colour keeps every channel equally strong', () => {
  // Shared noise is the normalised sum of three independent channels; mixing it with one channel by c gives each channel
  // a variance of (shared + c)^2 + 2 shared^2, which the norm brings back to 1.
  for (const c of [0, 0.2, 0.5, 0.8, 1]) {
    const shared = (1 - c) / Math.sqrt(3);
    const variance = ((shared + c) ** 2 + 2 * shared ** 2) * grainChannelNorm(c) ** 2;
    close(variance, 1, 1e-12);
  }
  close(grainChannelNorm(0), 1);
  close(grainChannelNorm(1), 1);
  assert.ok(grainChannelNorm(0.5) > 1);
});

test('sharpen taps one 1080p pixel, never less than one real pixel', () => {
  assert.equal(sharpenTap(1080), 1);
  assert.equal(sharpenTap(2160), 2);
  assert.equal(sharpenTap(720), 1);
  assert.equal(sharpenTap(300), 1);
});

const scaleAt = (amount, x, y, aspect) => {
  const { k1, k2 } = distortionCoefficients(amount);
  const r2 = (x * x + y * y) / ((aspect * aspect + 1) / 4);
  return 1 + k1 * r2 + k2 * r2 * r2;
};

test('lens distortion zooms so no edge sample falls outside the frame', () => {
  assert.deepEqual(distortionCoefficients(0), { k1: 0, k2: 0 });
  assert.deepEqual(distortionCoefficients(1), { k1: DISTORTION_K1, k2: DISTORTION_K2 });
  assert.deepEqual(distortionCoefficients(5), distortionCoefficients(1));
  assert.equal(distortionZoom(0, 16 / 9), 1);
  // Barrel pulls the corners in, so it has to zoom in by exactly the corner's scale.
  close(distortionZoom(1, 16 / 9), 1 / (1 + DISTORTION_K1 + DISTORTION_K2), 1e-12);
  assert.ok(distortionZoom(0.6, 16 / 9) < 1);
  // Pincushion zooms out, but never so far that an edge shows past the frame.
  assert.ok(distortionZoom(-0.6, 16 / 9) > 1);
  for (const aspect of [4 / 3, 16 / 9, 2.39, 1]) {
    for (const amount of [-1, -0.6, -0.2, 0.3, 1]) {
      const zoom = distortionZoom(amount, aspect);
      let worst = 0;
      for (let i = 0; i <= 400; i++) {
        const t = i / 400;
        worst = Math.max(worst, scaleAt(amount, aspect / 2, t / 2, aspect) * zoom, scaleAt(amount, t * aspect / 2, 0.5, aspect) * zoom);
      }
      assert.ok(worst <= 1 + 1e-6, `${amount} at ${aspect}: ${worst}`);
      assert.ok(worst >= 1 - 1e-3, `${amount} at ${aspect} leaves the frame unfilled: ${worst}`);
    }
  }
  // The strongest pincushion never folds the image over: the sampled radius keeps growing outward.
  const { k1, k2 } = distortionCoefficients(-1);
  for (let r = 0; r <= 1; r += 0.01) assert.ok(1 + 3 * k1 * r * r + 5 * k2 * r ** 4 > 0);
});

test('the streak passes add up to one smooth exponential fade with no gaps', () => {
  // Multiply the passes' tap polynomials together: every whole step out to the reach is hit exactly once.
  let profile = new Map([[0, 1]]);
  let stride = 0;
  for (let pass = 0; pass < STREAK_PASSES; pass++) {
    const { stride: passStride, weights } = streakPass(pass);
    if (pass === 0) stride = passStride;
    close(passStride / stride, STREAK_TAPS ** pass, 1e-9);
    const next = new Map();
    for (const [offset, weight] of profile) {
      for (let tap = 0; tap < STREAK_TAPS; tap++) {
        const at = offset + tap * STREAK_TAPS ** pass;
        next.set(at, (next.get(at) ?? 0) + weight * weights[tap]);
      }
    }
    profile = next;
  }
  const steps = STREAK_TAPS ** STREAK_PASSES;
  assert.equal(profile.size, steps);
  close(stride * (steps - 1), STREAK_REACH, 1e-12);
  for (let step = 0; step < steps; step++) close(profile.get(step), Math.exp(-step * stride / STREAK_FALLOFF), 1e-12);
  // The tail is faint by the end of the reach, so the streak does not stop abruptly.
  assert.ok(profile.get(steps - 1) < 0.01);
  const reused = { stride: 0, weights: [0, 0, 0, 0] };
  assert.equal(streakPass(1, reused), reused);
});

test('the post pass builds without a renderer and refuses to draw without a frame copy', () => {
  const post = createLookPost();
  assert.equal(post.render({ getRenderTarget: () => null }, DEFAULT_LOOK), false);
  assert.equal(post.render({ copyFramebufferToTexture() {}, getRenderTarget: () => ({}) }, DEFAULT_LOOK), false);
  post.dispose();
  const data = new Uint8Array(4 * 2 ** 3).fill(255);
  const lut = new THREE.Data3DTexture(data, 2, 2, 2);
  const withLut = createLookPost(lut);
  assert.equal(withLut.render({ getRenderTarget: () => null }, normalizeLook({ bloom: 0.3 })), false);
  withLut.dispose();
});

// Records what the pass asks of the renderer; Node has no WebGL, so nothing is actually drawn.
function fakeRenderer(width = 1920, height = 1080) {
  const renderer = {
    autoClear: true,
    target: null,
    draws: [],
    targets: new Set(),
    copies: 0,
    throwOnDraw: -1,
    getRenderTarget() { return this.target; },
    setRenderTarget(target) {
      this.target = target;
      if (target) this.targets.add(target);
    },
    getDrawingBufferSize(out) { return out.set(width, height); },
    copyFramebufferToTexture() { this.copies++; },
    render(scene, camera) {
      if (this.draws.length === this.throwOnDraw) throw new Error('draw failed');
      assert.equal(this.autoClear, false);
      this.draws.push({ target: this.target, material: scene.children[0].material, camera });
    },
  };
  return renderer;
}

test('render runs exactly the planned passes and ends on the canvas', () => {
  const post = createLookPost();
  for (const settings of [{ saturation: 1.2 }, { bloom: 0.3 }, { flare: 0.6 }, { streak: 0.6 }, { halation: 0.4, flare: 0.2, streak: 0.3 }]) {
    for (const [width, height] of [[1920, 1080], [3840, 2160], [640, 360]]) {
      const renderer = fakeRenderer(width, height);
      const look = normalizeLook(settings);
      assert.equal(post.render(renderer, look, 2), true);
      assert.equal(renderer.copies, 1);
      assert.equal(renderer.draws.length, lookPostPlan(look, height).passes, `${JSON.stringify(settings)} at ${height}p`);
      assert.equal(renderer.draws.at(-1).target, null);
      assert.equal(renderer.target, null);
      assert.equal(renderer.autoClear, true);
      // Every intermediate image is half float, so glow sums above 1 survive.
      for (const target of renderer.targets) assert.equal(target.texture.type, THREE.HalfFloatType);
    }
  }
  post.dispose();
});

test('the bright pass reads the frame pixel by pixel, so a one-pixel highlight glows at every resolution', () => {
  const post = createLookPost();
  for (const [width, height] of [[1920, 1080], [3840, 2160], [1366, 767]]) {
    const renderer = fakeRenderer(width, height);
    post.render(renderer, normalizeLook({ bloom: 0.3 }), 0);
    const { material, target } = renderer.draws[0];
    assert.deepEqual(material.uniforms.sourceSize.value.toArray(), [width, height]);
    assert.deepEqual([target.width, target.height], [Math.floor(width / 2), Math.floor(height / 2)]);
    // Averaging pixels before the bright pass dimmed a 1-2 pixel highlight below the threshold in the 1080p preview,
    // while the same highlight, twice as many pixels wide in a 4K export, still glowed.
    assert.match(material.fragmentShader, /texelFetch\(source/);
    assert.doesNotMatch(material.fragmentShader, /texture2D\(source/);
  }
  post.dispose();
});

test('a failing draw still restores autoClear and the canvas target', () => {
  const post = createLookPost();
  const renderer = fakeRenderer();
  renderer.throwOnDraw = 3;
  assert.throws(() => post.render(renderer, normalizeLook({ bloom: 0.3 })), /draw failed/);
  assert.equal(renderer.autoClear, true);
  assert.equal(renderer.target, null);
  post.dispose();
});

test('targets are kept between frames, resized with the canvas and freed by dispose', () => {
  const post = createLookPost();
  const look = normalizeLook({ bloom: 0.3, halation: 0.3, flare: 0.5, streak: 0.5 });
  const first = fakeRenderer();
  post.render(first, look);
  const second = fakeRenderer();
  post.render(second, look);
  assert.deepEqual([...second.targets], [...first.targets]);
  const sizes = [...first.targets].map(target => `${target.width}x${target.height}`);
  assert.ok(sizes.includes('960x540') && sizes.includes('480x270'));
  // A 4K export resizes the same targets and adds the extra level.
  const big = fakeRenderer(3840, 2160);
  post.render(big, look);
  assert.ok([...big.targets].some(target => target.width === 1920 && target.height === 1080));
  const all = new Set([...first.targets, ...big.targets]);
  const freed = new Set();
  for (const target of all) target.addEventListener('dispose', () => freed.add(target));
  post.dispose();
  assert.equal(freed.size, all.size);
});
