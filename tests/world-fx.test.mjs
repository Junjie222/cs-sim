import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWorldEffects, heightFogOpticalDepth, worldFxActive } from '../src/world-fx.mjs';

// Midpoint-rule integral of the fog density along the straight ray from the camera to the surface.
function integrateFog(cameraY, surfaceY, distance, density, fogHeight, falloff, steps = 20000) {
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const y = cameraY + (surfaceY - cameraY) * (i + 0.5) / steps;
    sum += density * Math.exp(-falloff * (y - fogHeight));
  }
  return sum * distance / steps;
}

const close = (actual, expected, relative = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= relative * Math.max(1e-12, Math.abs(expected)), `${actual} != ${expected}`);

test('the world effects run only when a look turns one on', () => {
  assert.equal(worldFxActive(undefined), false);
  assert.equal(worldFxActive({}), false);
  assert.equal(worldFxActive({ heightFog: 0, shafts: 0, ao: 0, aoRadius: 0.8, fogFalloff: 0.35 }), false);
  assert.equal(worldFxActive({ heightFog: 0.01 }), true);
  assert.equal(worldFxActive({ shafts: 0.5 }), true);
  assert.equal(worldFxActive({ ao: 1 }), true);
  assert.equal(worldFxActive({ ao: Number.NaN }), false);
});

test('a level ray takes the limit of the closed form: density at its height times its length', () => {
  close(heightFogOpticalDepth(5, 5, 100, 0.01, 0, 0.1), 0.01 * 100 * Math.exp(-0.5));
  close(heightFogOpticalDepth(-3, -3, 40, 0.02, 0, 0.3), 0.02 * 40 * Math.exp(0.9));
  // With no falloff the fog is the same at every height.
  close(heightFogOpticalDepth(0, 200, 450, 0.004, 10, 0), 0.004 * 450);
});

test('the closed form matches a numerical integration of the fog along the ray', () => {
  const cases = [
    [1.7, 0, 30, 0.01, 0, 0.066],
    [1.7, 80, 450, 0.01, 0, 0.066],
    [50, 0, 120, 0.02, 10, 0.3],
    [-20, 5, 40, 0.04, 0, 0.6],
    [2, 2.001, 100, 0.01, 0, 0.1],
    [0, 0.15, 100, 0.01, 0, 0.066],
    [0, 0.16, 100, 0.01, 0, 0.066],
    [300, 120, 400, 0.04, 250, 0.02],
  ];
  for (const values of cases) close(heightFogOpticalDepth(...values), integrateFog(...values), 1e-6);
});

test('the series near level rays joins the closed form without a step', () => {
  // falloff * height change crosses 0.01 between these two rays.
  const below = heightFogOpticalDepth(0, 0.0999999, 100, 0.01, 0, 0.1);
  const above = heightFogOpticalDepth(0, 0.1000001, 100, 0.01, 0, 0.1);
  close(below, above, 1e-6);
  close(below, integrateFog(0, 0.0999999, 100, 0.01, 0, 0.1), 1e-7);
});

test('fog is the same looking up or down the same ray, and grows with distance', () => {
  close(heightFogOpticalDepth(1.7, 30, 200, 0.01, 0, 0.1), heightFogOpticalDepth(30, 1.7, 200, 0.01, 0, 0.1), 1e-12);
  assert.ok(heightFogOpticalDepth(1.7, 0, 60, 0.01, 0, 0.1) > heightFogOpticalDepth(1.7, 0, 30, 0.01, 0, 0.1));
  assert.equal(heightFogOpticalDepth(1.7, 0, 0, 0.01, 0, 0.1), 0);
  assert.equal(heightFogOpticalDepth(1.7, 0, 30, 0, 0, 0.1), 0);
});

test('far below the layer the fog stays finite and fully opaque instead of overflowing', () => {
  const depth = heightFogOpticalDepth(-500, -500, 100, 0.04, 400, 0.6);
  assert.ok(Number.isFinite(depth));
  assert.equal(Math.exp(-depth), 0);
});

function fakeRenderer({ fail = false } = {}) {
  const calls = [];
  let target = null;
  const renderer = {
    autoClear: true,
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(next) { target = next; },
    render(scene) {
      const material = scene.children[0].material;
      calls.push({ pass: material.name, material, target, autoClear: renderer.autoClear,
        uniforms: Object.fromEntries(Object.entries(material.uniforms).map(([name, uniform]) => [name, uniform.value])) });
      if (fail) throw new Error('lost context');
    },
  };
  return { renderer, calls };
}

function frame(look, extra = {}) {
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.027, 450);
  camera.position.set(0, 1.7, 0);
  camera.lookAt(0, 1.7, -10);
  camera.updateMatrixWorld();
  const depth = new THREE.DepthTexture(1920, 1080, THREE.UnsignedInt248Type);
  return {
    color: new THREE.Texture(), depth, width: 1920, height: 1080, camera, time: 0,
    look: { heightFog: 0, fogHeight: 0, fogFalloff: 0.35, fogColor: '#9ba8b5', shafts: 0, ao: 0, aoRadius: 0.8, ...look },
    sun: { direction: new THREE.Vector3(0.2, 0.2, -1).normalize(), color: new THREE.Color(1.5, 1.3, 1), visible: true },
    ...extra,
  };
}

test('an inactive look draws nothing and touches no renderer state', () => {
  const fx = createWorldEffects();
  const renderer = new Proxy({}, { get(_, name) { throw new Error(`touched renderer.${String(name)}`); } });
  assert.equal(fx.render(renderer, frame({})), false);
  fx.dispose();
});

test('only the passes that are on run, at half resolution, and the finished image goes to the bound target', () => {
  const fx = createWorldEffects();
  const output = new THREE.WebGLRenderTarget(1920, 1080);
  const passes = look => {
    const { renderer, calls } = fakeRenderer();
    renderer.setRenderTarget(output);
    assert.equal(fx.render(renderer, frame(look)), true);
    assert.equal(renderer.getRenderTarget(), output);
    assert.equal(renderer.autoClear, true);
    assert.ok(calls.every(call => call.autoClear === false));
    const last = calls.at(-1);
    assert.equal(last.pass, 'WorldFxComposite');
    assert.equal(last.target, output);
    for (const call of calls.slice(0, -1)) assert.deepEqual([call.target.width, call.target.height], [960, 540]);
    return calls.map(call => call.pass);
  };
  assert.deepEqual(passes({ heightFog: 0.5 }), ['WorldFxComposite']);
  assert.deepEqual(passes({ ao: 0.5 }), ['WorldFxAo', 'WorldFxAoBlur', 'WorldFxAoBlur', 'WorldFxComposite']);
  assert.deepEqual(passes({ shafts: 0.8 }), ['WorldFxShaftMask', 'WorldFxShaftBlur', 'WorldFxComposite']);
  assert.deepEqual(passes({ ao: 1, heightFog: 1, shafts: 1 }),
    ['WorldFxAo', 'WorldFxAoBlur', 'WorldFxAoBlur', 'WorldFxShaftMask', 'WorldFxShaftBlur', 'WorldFxComposite']);
  fx.dispose();
});

test('shafts skip their passes when the sun is hidden or behind the camera', () => {
  const fx = createWorldEffects();
  const run = sun => {
    const { renderer, calls } = fakeRenderer();
    fx.render(renderer, frame({ shafts: 1 }, { sun }));
    return calls;
  };
  const color = new THREE.Color(1, 1, 1);
  for (const sun of [undefined, { direction: new THREE.Vector3(0, 0.2, -1).normalize(), color, visible: false },
    { direction: new THREE.Vector3(0, 0.2, 1).normalize(), color, visible: true }]) {
    const calls = run(sun);
    assert.deepEqual(calls.map(call => call.pass), ['WorldFxComposite']);
    assert.equal(calls[0].uniforms.shaftStrength, 0);
  }
  const ahead = run({ direction: new THREE.Vector3(0.1, 0.15, -1).normalize(), color, visible: true });
  assert.ok(ahead.at(-1).uniforms.shaftStrength > 0.99);
  fx.dispose();
});

test('the AO radius limit and blur scale with the frame height, and targets follow the frame size', () => {
  const fx = createWorldEffects();
  const run = (width, height) => {
    const { renderer, calls } = fakeRenderer();
    fx.render(renderer, { ...frame({ ao: 1 }), width, height });
    return calls;
  };
  const preview = run(1920, 1080);
  const exported = run(3840, 2160);
  assert.equal(exported[0].uniforms.maxRadius, preview[0].uniforms.maxRadius * 2);
  assert.equal(exported[1].uniforms.blurRadius, preview[1].uniforms.blurRadius * 2);
  assert.deepEqual([exported[0].target.width, exported[0].target.height], [1920, 1080]);
  // An odd size rounds the half-resolution target up so every pixel has a sample.
  const odd = run(1001, 563);
  assert.deepEqual([odd[0].target.width, odd[0].target.height], [501, 282]);
  fx.dispose();
});

test('the same time gives the same noise frame, and time walks it', () => {
  const fx = createWorldEffects();
  const noiseFrame = time => {
    const { renderer, calls } = fakeRenderer();
    fx.render(renderer, frame({ ao: 1 }, { time }));
    return calls[0].uniforms.frame;
  };
  assert.equal(noiseFrame(2.5), noiseFrame(2.5));
  assert.notEqual(noiseFrame(2.5), noiseFrame(2.5 + 1 / 60));
  assert.equal(noiseFrame(-1 / 60), 63);
  assert.equal(noiseFrame(Number.NaN), 0);
  fx.dispose();
});

test('heightFog 0.3 is a light haze over 100 m at the layer and 1 a thick bank', () => {
  const fx = createWorldEffects();
  const transmittance = heightFog => {
    const { renderer, calls } = fakeRenderer();
    fx.render(renderer, frame({ heightFog, fogHeight: 4 }));
    const { fogDensity, fogFalloff, fogHeight } = calls[0].uniforms;
    return Math.exp(-heightFogOpticalDepth(4, 4, 100, fogDensity, fogHeight, fogFalloff));
  };
  const haze = transmittance(0.3);
  const bank = transmittance(1);
  assert.ok(haze > 0.6 && haze < 0.8, `haze ${haze}`);
  assert.ok(bank < 0.05, `bank ${bank}`);
  fx.dispose();
});

test('fog colour goes in as linear light and falloff spans 0.02 to 0.6 per metre', () => {
  const fx = createWorldEffects();
  const uniforms = look => {
    const { renderer, calls } = fakeRenderer();
    fx.render(renderer, frame({ heightFog: 0.5, ...look }));
    return calls[0].uniforms;
  };
  const grey = uniforms({ fogColor: '#808080' }).fogColor;
  close(grey.x, 0.2158605, 1e-5);
  assert.equal(uniforms({ fogColor: '#ff0000' }).fogColor.x, 1);
  // A bad colour falls back to the default fog colour rather than black.
  assert.ok(uniforms({ fogColor: 'red' }).fogColor.x > 0.3);
  close(uniforms({ fogFalloff: 0 }).fogFalloff, 0.02);
  close(uniforms({ fogFalloff: 1 }).fogFalloff, 0.6);
  fx.dispose();
});

test('a failing draw still restores the bound target and autoClear', () => {
  const fx = createWorldEffects();
  const output = new THREE.WebGLRenderTarget(1920, 1080);
  const { renderer } = fakeRenderer({ fail: true });
  renderer.setRenderTarget(output);
  assert.throws(() => fx.render(renderer, frame({ ao: 1 })), /lost context/);
  assert.equal(renderer.getRenderTarget(), output);
  assert.equal(renderer.autoClear, true);
  fx.dispose();
});

test('every pass writes sRGB values itself and leaves depth, tone mapping and colour space alone', () => {
  const fx = createWorldEffects();
  const { renderer, calls } = fakeRenderer();
  fx.render(renderer, frame({ ao: 1, shafts: 1, heightFog: 1 }));
  assert.equal(new Set(calls.map(call => call.material)).size, 5);
  for (const { material } of calls) {
    // The output must stay sRGB-encoded like the input: three's colour space conversion would encode it twice.
    assert.doesNotMatch(material.fragmentShader, /colorspace_fragment|tonemapping_fragment/, material.name);
    assert.equal(material.toneMapped, false, material.name);
    assert.equal(material.depthTest, false, material.name);
    assert.equal(material.depthWrite, false, material.name);
  }
  // The finished image is encoded back to sRGB after the linear-light maths.
  assert.match(calls.at(-1).material.fragmentShader, /sRGBTransferOETF/);
  fx.dispose();
});

test('dispose frees every target and material it made', () => {
  const fx = createWorldEffects();
  const { renderer, calls } = fakeRenderer();
  fx.render(renderer, frame({ ao: 1, shafts: 1, heightFog: 1 }));
  const targets = new Set(calls.slice(0, -1).map(call => call.target));
  const materials = new Set(calls.map(call => call.material));
  assert.equal(targets.size, 4);
  assert.equal(materials.size, 5);
  const disposed = new Set();
  for (const item of [...targets, ...materials]) item.addEventListener('dispose', () => disposed.add(item));
  fx.dispose();
  assert.equal(disposed.size, 9);
});
