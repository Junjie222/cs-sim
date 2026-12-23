import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  UPSCALERS, UPSCALE_QUALITIES, createUpscaler, haltonJitter, historyWeightLimit, internalSize, jitterCamera, motionPenalty, rcasStops, rebuildStrength,
  upscalePasses,
} from '../src/upscale.mjs';

const close = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

test('the upscalers and quality presets are the ones the settings offer', () => {
  assert.deepEqual(Object.keys(UPSCALERS), ['off', 'fsr1', 'temporal']);
  assert.equal(UPSCALERS.fsr1.label, 'FSR 1 (spatial)');
  assert.ok(Object.isFrozen(UPSCALERS) && Object.isFrozen(UPSCALE_QUALITIES));
  assert.deepEqual(Object.keys(UPSCALE_QUALITIES), ['native', 'ultraQuality', 'quality', 'balanced', 'performance', 'ultraPerformance']);
  assert.equal(UPSCALE_QUALITIES.native.scale, 1);
  assert.equal(UPSCALE_QUALITIES.quality.scale, 1 / 1.5);
  assert.equal(UPSCALE_QUALITIES.performance.scale, 0.5);
  assert.equal(UPSCALE_QUALITIES.ultraPerformance.scale, 1 / 3);
});

test('internal sizes round to whole pixels, never drop below one, and may supersample', () => {
  assert.deepEqual(internalSize(1920, 1080, 1), { width: 1920, height: 1080 });
  assert.deepEqual(internalSize(1920, 1080, UPSCALE_QUALITIES.quality.scale), { width: 1280, height: 720 });
  assert.deepEqual(internalSize(3840, 2160, UPSCALE_QUALITIES.ultraPerformance.scale), { width: 1280, height: 720 });
  assert.deepEqual(internalSize(1920, 1080, UPSCALE_QUALITIES.ultraQuality.scale), { width: 1477, height: 831 });
  assert.deepEqual(internalSize(1920, 1080, 2), { width: 3840, height: 2160 });
  assert.deepEqual(internalSize(3, 2, 0.01), { width: 1, height: 1 });
  // A broken scale draws at the output size rather than at NaN.
  assert.deepEqual(internalSize(640, 480, NaN), { width: 640, height: 480 });
});

test('the jitter walks Halton (2, 3) from index 1 and repeats every `phases` frames', () => {
  assert.deepEqual(haltonJitter(0), { x: 0, y: 1 / 3 - 0.5 });
  close(haltonJitter(1).x, 0.25 - 0.5);
  close(haltonJitter(1).y, 2 / 3 - 0.5);
  close(haltonJitter(2).x, 0.75 - 0.5);
  close(haltonJitter(2).y, 1 / 9 - 0.5);
  const seen = new Set();
  let sumX = 0, sumY = 0;
  for (let i = 0; i < 8; i++) {
    const { x, y } = haltonJitter(i);
    assert.ok(x >= -0.5 && x < 0.5 && y >= -0.5 && y < 0.5);
    assert.ok(x !== 0 || y !== 0, 'no phase sits on the pixel corner');
    seen.add(`${x},${y}`);
    sumX += x;
    sumY += y;
    assert.deepEqual(haltonJitter(i + 8), haltonJitter(i));
    assert.deepEqual(haltonJitter(i - 8), haltonJitter(i));
  }
  assert.equal(seen.size, 8);
  // Eight phases average out to almost the pixel centre.
  assert.ok(Math.abs(sumX / 8) < 0.07 && Math.abs(sumY / 8) < 0.07);
  assert.deepEqual(haltonJitter(5, 4), haltonJitter(1, 4));
  assert.deepEqual(haltonJitter(3, 1), haltonJitter(0, 1));
  const target = { x: 9, y: 9 };
  assert.equal(haltonJitter(3, 8, target), target);
  assert.deepEqual(target, haltonJitter(3));
});

function testCamera() {
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
  camera.position.set(2, 1.5, 4);
  camera.lookAt(0, 0.5, -3);
  camera.updateMatrixWorld();
  return camera;
}

// Where a world point lands on a width x height screen, in gl_FragCoord pixels (x right, y up).
function pixelOf(point, camera, width, height) {
  const ndc = point.clone().project(camera);
  return { x: (ndc.x + 1) / 2 * width, y: (ndc.y + 1) / 2 * height, z: ndc.z };
}

test('a jittered camera moves every point right and up by the jitter in internal pixels, at any depth', () => {
  const camera = testCamera();
  const width = 1280, height = 720;
  const jitter = { x: 0.375, y: -0.2 };
  const points = [new THREE.Vector3(0, 0.5, -3), new THREE.Vector3(-4, 2, -40), new THREE.Vector3(1.5, 0.2, 1)];
  const before = points.map(point => pixelOf(point, camera, width, height));
  const restore = jitterCamera(camera, jitter, width, height);
  points.forEach((point, index) => {
    const after = pixelOf(point, camera, width, height);
    close(after.x - before[index].x, jitter.x, 1e-6);
    close(after.y - before[index].y, jitter.y, 1e-6);
    // Depth is untouched: the same depth buffer serves the unjittered reprojection.
    close(after.z, before[index].z, 1e-9);
    // The inverse is shifted too: unprojecting with the jittered camera finds the same world point.
    const back = point.clone().project(camera).unproject(camera);
    assert.ok(back.distanceTo(point) < 1e-6 * Math.max(1, point.distanceTo(camera.position)));
  });
  restore();
  points.forEach((point, index) => {
    const after = pixelOf(point, camera, width, height);
    assert.equal(after.x, before[index].x);
    assert.equal(after.y, before[index].y);
  });
});

test('restoring puts both projection matrices back exactly, even after jittering twice', () => {
  const camera = testCamera();
  camera.setViewOffset(1920, 1080, 100, 50, 1600, 900);
  const projection = camera.projectionMatrix.toArray();
  const inverse = camera.projectionMatrixInverse.toArray();
  jitterCamera(camera, { x: 0.3, y: 0.1 }, 800, 600);
  const restore = jitterCamera(camera, { x: -0.4, y: 0.45 }, 800, 600);
  // The second jitter starts from the clean matrices, not on top of the first.
  const shifted = camera.projectionMatrix.elements;
  close(shifted[8], projection[8] - 2 * -0.4 / 800, 1e-12);
  close(shifted[9], projection[9] - 2 * 0.45 / 600, 1e-12);
  const identity = camera.projectionMatrix.clone().multiply(camera.projectionMatrixInverse).toArray();
  identity.forEach((value, index) => close(value, index % 5 === 0 ? 1 : 0, 1e-9));
  restore();
  assert.deepEqual(camera.projectionMatrix.toArray(), projection);
  assert.deepEqual(camera.projectionMatrixInverse.toArray(), inverse);
  restore();
  assert.deepEqual(camera.projectionMatrix.toArray(), projection);
});

test('a missing frame size keeps the jittered projection finite instead of NaN', () => {
  const camera = testCamera();
  const restore = jitterCamera(camera, { x: 0.25, y: -0.25 }, undefined, NaN);
  assert.ok(camera.projectionMatrix.elements.every(Number.isFinite));
  assert.ok(camera.projectionMatrixInverse.elements.every(Number.isFinite));
  restore();
});

test('jittering anything but a perspective camera does nothing', () => {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const projection = camera.projectionMatrix.toArray();
  const restore = jitterCamera(camera, { x: 0.5, y: 0.5 }, 100, 100);
  assert.equal(typeof restore, 'function');
  assert.deepEqual(camera.projectionMatrix.toArray(), projection);
  restore();
  assert.equal(typeof jitterCamera(null, { x: 0.1, y: 0.1 }, 10, 10), 'function');
});

test('sharpness 0-1 maps linearly onto RCAS stops 2-0', () => {
  assert.equal(rcasStops(1), 0);
  assert.equal(rcasStops(0), 2);
  assert.equal(rcasStops(0.5), 1);
  assert.equal(rcasStops(0.25), 1.5);
  assert.equal(rcasStops(4), 0);
  assert.equal(rcasStops(-1), 2);
  assert.equal(rcasStops(undefined), 2);
});

test('a rebuilt frame is sharpened as much as it lost', () => {
  assert.equal(rebuildStrength(1, 1), 0, 'nothing at full size');
  for (const [less, more] of [[1, 0.95], [0.95, 0.85], [0.85, 0.7]]) assert.ok(rebuildStrength(less, 1) < rebuildStrength(more, 1));
  close(rebuildStrength(0.5, 1), rebuildStrength(0.7, 1));
  assert.ok(rebuildStrength(0.7, 1) < 0.7, 'the full strength of RCAS makes edges crisper than they were');
  close(rebuildStrength(0.8, 0), rebuildStrength(0.8, 1) / 2, 1e-12);
});

test('each mode picks the right passes for upscaling, native and supersampled frames', () => {
  const frame = (mode, width, height, sharpness = 0) => upscalePasses({ mode, width, height, outputWidth: 1920, outputHeight: 1080, sharpness });
  assert.deepEqual(frame('off', 960, 540), { fxaa: false, temporal: false, spatial: 'bilinear', rcas: false });
  assert.deepEqual(frame('fsr1', 960, 540, 0.35), { fxaa: true, temporal: false, spatial: 'easu', rcas: true });
  assert.deepEqual(frame('temporal', 960, 540, 0.35), { fxaa: false, temporal: true, spatial: 'none', rcas: true });
  assert.deepEqual(frame('rebuild', 1344, 756), { fxaa: false, temporal: false, spatial: 'easu', rcas: true });
  // At or above the output size nothing is stretched: a copy, or an area filter in linear light.
  assert.deepEqual(frame('off', 1920, 1080), { fxaa: false, temporal: false, spatial: 'copy', rcas: false });
  assert.deepEqual(frame('off', 3840, 2160), { fxaa: false, temporal: false, spatial: 'downsample', rcas: false });
  assert.deepEqual(frame('fsr1', 1920, 1080, 0.5), { fxaa: true, temporal: false, spatial: 'copy', rcas: true });
  assert.deepEqual(frame('fsr1', 2880, 1620), { fxaa: true, temporal: false, spatial: 'downsample', rcas: false });
  // Temporal anti-aliasing still runs at native size; supersampled frames are filtered down before the resolve.
  assert.deepEqual(frame('temporal', 1920, 1080), { fxaa: false, temporal: true, spatial: 'none', rcas: false });
  assert.deepEqual(frame('temporal', 2880, 1620), { fxaa: false, temporal: true, spatial: 'downsample', rcas: false });
  // Unknown modes stretch like 'off'.
  assert.equal(frame('dlss', 960, 540).spatial, 'bilinear');
  const out = {};
  assert.equal(upscalePasses({ mode: 'off', width: 1, height: 1, outputWidth: 2, outputHeight: 2 }, out), out);
});

test('history trust under motion depends on how far across the screen a pixel moved, not on the resolution', () => {
  assert.equal(historyWeightLimit(0, 1080), 12);
  close(motionPenalty(1080), 0.25);
  // The same camera move covers twice the pixels in a 4K export: it must trust its history exactly as the preview does.
  close(historyWeightLimit(8, 1080), historyWeightLimit(16, 2160), 1e-12);
  close(historyWeightLimit(8, 1080), historyWeightLimit(4, 540), 1e-12);
  assert.ok(historyWeightLimit(20, 1080) < historyWeightLimit(5, 1080));
  assert.ok(Number.isFinite(motionPenalty(NaN)) && Number.isFinite(motionPenalty(0)));
});

// Records every pass the upscaler draws: its material, target and a copy of its uniforms at draw time.
function fakeRenderer({ fail = false } = {}) {
  const calls = [];
  let target = null;
  const snapshot = value => (value?.isTexture ? value : value?.clone ? value.clone() : value);
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(next) { target = next; },
    render(scene) {
      const material = scene.children[0].material;
      calls.push({ pass: material.name, material, target, autoClear: renderer.autoClear,
        uniforms: Object.fromEntries(Object.entries(material.uniforms).map(([name, uniform]) => [name, snapshot(uniform.value)])) });
      if (fail) throw new Error('lost context');
    },
  };
  return { renderer, calls };
}

function frameOptions(mode, width, height, extra = {}) {
  return { mode, color: new THREE.Texture(), width, height, depth: null, viewmodelDepth: null, camera: null, jitter: { x: 0, y: 0 },
    outputWidth: 1920, outputHeight: 1080, sharpness: 0, reset: false, ...extra };
}

test('each mode draws its passes in order, ends in the bound target and leaves the renderer as it found it', () => {
  const upscaler = createUpscaler();
  const output = new THREE.WebGLRenderTarget(1920, 1080);
  const passes = (mode, width, height, sharpness = 0) => {
    const { renderer, calls } = fakeRenderer();
    renderer.setRenderTarget(output);
    upscaler.render(renderer, frameOptions(mode, width, height, { sharpness }));
    assert.equal(renderer.getRenderTarget(), output);
    assert.equal(renderer.autoClear, true);
    assert.ok(calls.every(call => call.autoClear === false));
    assert.equal(calls.at(-1).target, output);
    for (const call of calls) {
      // No pass samples a texture of the target it draws into (a feedback loop).
      const sampled = Object.values(call.uniforms).filter(value => value?.isTexture);
      assert.ok(!sampled.includes(call.target?.texture) && !sampled.includes(call.target?.depthTexture), call.pass);
    }
    return calls;
  };
  const names = calls => calls.map(call => call.pass);
  assert.deepEqual(names(passes('off', 960, 540)), ['UpscalePresent']);
  const fsr1 = passes('fsr1', 960, 540, 0.35);
  assert.deepEqual(names(fsr1), ['UpscaleFxaa', 'UpscaleEasu', 'UpscaleRcas']);
  assert.deepEqual([fsr1[0].target.width, fsr1[0].target.height], [960, 540]);
  assert.deepEqual([fsr1[1].target.width, fsr1[1].target.height], [1920, 1080]);
  assert.equal(fsr1[2].uniforms.image, fsr1[1].target.texture);
  close(fsr1[2].uniforms.strength, 2 ** -rcasStops(0.35));
  // A frame at the output size goes straight to RCAS, without a copy first.
  assert.deepEqual(names(passes('fsr1', 1920, 1080, 0.5)), ['UpscaleFxaa', 'UpscaleRcas']);
  assert.deepEqual(names(passes('off', 1920, 1080, 0.5)), ['UpscaleRcas']);
  assert.deepEqual(names(passes('off', 1920, 1080)), ['UpscalePresent']);
  assert.deepEqual(names(passes('off', 3840, 2160)), ['UpscaleDownsample']);
  const taa = passes('temporal', 960, 540);
  assert.deepEqual(names(taa), ['UpscaleTemporal', 'UpscalePresent']);
  assert.equal(taa[0].target.texture.type, THREE.HalfFloatType);
  assert.equal(taa[1].uniforms.inputLinear, 1);
  const supersampled = passes('temporal', 2880, 1620, 0.35);
  assert.deepEqual(names(supersampled), ['UpscaleDownsample', 'UpscaleTemporal', 'UpscaleRcas']);
  assert.equal(supersampled[2].uniforms.inputLinear, 1);
  upscaler.dispose();
});

test('the temporal history ping-pongs, and is dropped on reset and when the output size changes', () => {
  const upscaler = createUpscaler();
  const run = extra => {
    const { renderer, calls } = fakeRenderer();
    upscaler.render(renderer, frameOptions('temporal', 960, 540, extra));
    return calls.find(call => call.pass === 'UpscaleTemporal');
  };
  const first = run({ reset: true });
  assert.equal(first.uniforms.hasHistory, 0);
  const second = run();
  assert.equal(second.uniforms.hasHistory, 1);
  assert.equal(second.uniforms.historyColor, first.target.texture);
  assert.notEqual(second.target, first.target);
  assert.equal(run().uniforms.historyColor, second.target.texture);
  assert.equal(run({ reset: true }).uniforms.hasHistory, 0);
  assert.equal(run().uniforms.hasHistory, 1);
  const resized = run({ outputWidth: 1280, outputHeight: 720 });
  assert.equal(resized.uniforms.hasHistory, 0);
  close(resized.uniforms.motionPenalty, motionPenalty(720));
  upscaler.dispose();
});

test('the temporal resolve reprojects this frame\'s view space into last frame\'s clip space, sky by direction alone', () => {
  const upscaler = createUpscaler();
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.027, 450);
  const depth = new THREE.DepthTexture(960, 540, THREE.UnsignedInt248Type);
  const pose = (x, yaw) => {
    camera.position.set(x, 1.7, 80);
    camera.rotation.set(0, yaw, 0);
    camera.updateMatrixWorld();
  };
  const run = () => {
    const { renderer, calls } = fakeRenderer();
    upscaler.render(renderer, frameOptions('temporal', 960, 540, { depth, camera, jitter: { x: 0.25, y: -0.125 } }));
    return calls.find(call => call.pass === 'UpscaleTemporal').uniforms;
  };
  pose(60, 0.1);
  const previous = camera.clone();
  const first = run();
  assert.equal(first.hasDepth, 1);
  // With no last frame the history stays where it is.
  const ndc = new THREE.Vector3(0.3, -0.2, 0.9);
  const stay = ndc.clone().applyMatrix4(first.inverseProjection).applyMatrix4(first.viewToPreviousClip);
  close(stay.x, ndc.x, 1e-6);
  close(stay.y, ndc.y, 1e-6);
  pose(60.4, 0.13);
  const uniforms = run();
  // The jitter is handed over in depth texels (here the internal pixels themselves).
  assert.deepEqual(uniforms.depthJitter.toArray(), [0.25, -0.125]);
  for (const point of [new THREE.Vector3(58, 1.2, 70), new THREE.Vector3(66, 3, 40), new THREE.Vector3(61, 0.4, 77)]) {
    const current = point.clone().project(camera);
    // What the shader does: unproject with this frame's inverse projection, then one matrix to last frame's clip space.
    const view = new THREE.Vector4(current.x, current.y, current.z, 1).applyMatrix4(uniforms.inverseProjection);
    view.divideScalar(view.w).setW(1);
    const clip = view.applyMatrix4(uniforms.viewToPreviousClip);
    const expected = point.clone().project(previous);
    close(clip.x / clip.w, expected.x, 1e-6);
    close(clip.y / clip.w, expected.y, 1e-6);
  }
  // A sky texel (depth 1) is a direction: last frame's camera position must not move it.
  const direction = new THREE.Vector3(-0.2, 0.1, -1).normalize();
  const sky = camera.position.clone().addScaledVector(direction, 1e6).project(camera);
  const far = new THREE.Vector4(sky.x, sky.y, 1, 1).applyMatrix4(uniforms.inverseProjection);
  far.divideScalar(far.w).setW(0);
  const skyClip = far.applyMatrix4(uniforms.viewToPreviousClip);
  const skyExpected = previous.position.clone().addScaledVector(direction, 1e6).project(previous);
  close(skyClip.x / skyClip.w, skyExpected.x, 1e-6);
  close(skyClip.y / skyClip.w, skyExpected.y, 1e-6);
  upscaler.dispose();
});

test('a failing draw still restores the bound target and autoClear', () => {
  const upscaler = createUpscaler();
  const { renderer } = fakeRenderer({ fail: true });
  const output = new THREE.WebGLRenderTarget(1920, 1080);
  renderer.setRenderTarget(output);
  assert.throws(() => upscaler.render(renderer, frameOptions('fsr1', 960, 540, { sharpness: 0.5 })), /lost context/);
  assert.equal(renderer.getRenderTarget(), output);
  assert.equal(renderer.autoClear, true);
  upscaler.dispose();
});

test('dispose frees every target and material the upscaler made; unused targets go as soon as a mode stops needing them', () => {
  const upscaler = createUpscaler();
  const disposed = new Set();
  const watch = object => object.addEventListener('dispose', () => disposed.add(object));
  const seen = new Set();
  const run = (mode, width, sharpness) => {
    const { renderer, calls } = fakeRenderer();
    upscaler.render(renderer, frameOptions(mode, width, width * 9 / 16, { sharpness }));
    for (const call of calls) {
      for (const object of [call.target, call.material]) if (object && !seen.has(object)) { seen.add(object); watch(object); }
    }
  };
  run('temporal', 960, 0.5);
  run('temporal', 960, 0.5);
  run('fsr1', 960, 0.5);
  // Leaving the temporal mode frees both half-float history targets at once.
  const histories = [...seen].filter(object => object.texture?.type === THREE.HalfFloatType);
  assert.equal(histories.length, 2);
  assert.ok(histories.every(target => disposed.has(target)));
  run('off', 3840, 0);
  run('off', 960, 0);
  assert.equal([...seen].filter(object => object.isShaderMaterial).length, 6);
  upscaler.dispose();
  assert.ok([...seen].every(object => disposed.has(object)));
});

test('an upscaler can be made and disposed without a GPU', () => {
  const upscaler = createUpscaler();
  assert.equal(typeof upscaler.render, 'function');
  upscaler.dispose();
});
