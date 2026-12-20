import assert from 'node:assert/strict';
import test from 'node:test';
import { CS_STATIONARY_PARAMS, stationaryLightGrid } from '../src/cs-environment.mjs';

// A light with only its bounding sphere set (param 14: Source centre and radius squared), which is all the grid reads.
const light = (x, y, z, radius) => {
  const params = new Array(CS_STATIONARY_PARAMS * 4).fill(0);
  params.splice(56, 4, x, y, z, radius < 0 ? radius : radius * radius);
  return { channel: 1, cookie: 0, params };
};
const f = Math.fround;
// The shader's cell lookup in 32-bit floats: floor((p.xy - origin) * scale).
const cellOf = (grid, x, y) => [
  Math.floor(f(f(f(x) - f(grid.origin[0])) * f(grid.scale))),
  Math.floor(f(f(f(y) - f(grid.origin[1])) * f(grid.scale))),
];
const listed = (grid, x, y, index) => {
  const [cx, cy] = cellOf(grid, x, y);
  if (cx < 0 || cy < 0 || cx >= grid.width || cy >= grid.height) return false;
  return (grid.masks[(cy * grid.width + cx) * 2 + (index >> 5)] >>> (index & 31) & 1) === 1;
};
const random = (seed => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)(7);
const trainLike = count => Array.from({ length: count }, () =>
  light(-3000 + 6000 * random(), -3000 + 6000 * random(), -200 + 400 * random(), 230 + 450 * random()));

test('every point a light can reach is in a cell that lists the light', () => {
  const lights = trainLike(64);
  const grid = stationaryLightGrid(lights);
  lights.forEach(({ params }, index) => {
    const [x, y, , w] = params.slice(56, 60);
    const r = Math.sqrt(w);
    for (let k = 0; k < 4000; k++) {
      // Inside, on the edge and a hair outside (where 32-bit rounding can still let the shader's sphere test pass).
      const along = k < 1000 ? random() : k < 3000 ? 1 : 1 + 1e-5;
      const angle = 2 * Math.PI * random();
      const px = x + r * along * Math.cos(angle), py = y + r * along * Math.sin(angle);
      assert.ok(listed(grid, px, py, index), `light ${index} missing at ${px}, ${py}`);
    }
  });
});

test('cells list only lights whose sphere reaches them', () => {
  const lights = trainLike(34);
  const grid = stationaryLightGrid(lights);
  let set = 0;
  for (let cy = 0; cy < grid.height; cy++) {
    for (let cx = 0; cx < grid.width; cx++) {
      const left = grid.origin[0] + cx * grid.cellSize, low = grid.origin[1] + cy * grid.cellSize;
      lights.forEach(({ params }, index) => {
        if (!(grid.masks[(cy * grid.width + cx) * 2 + (index >> 5)] >>> (index & 31) & 1)) return;
        set++;
        const dx = Math.max(left - params[56], 0, params[56] - left - grid.cellSize);
        const dy = Math.max(low - params[57], 0, params[57] - low - grid.cellSize);
        assert.ok(Math.hypot(dx, dy) <= Math.sqrt(params[59]) + 1 + 1e-9);
      });
    }
  }
  assert.ok(set > 0);
});

test('outside the grid no light reaches', () => {
  const lights = trainLike(20);
  const grid = stationaryLightGrid(lights);
  const right = grid.origin[0] + grid.width * grid.cellSize, top = grid.origin[1] + grid.height * grid.cellSize;
  for (const [x, y] of [[grid.origin[0] - 0.5, 0], [right + 0.5, 0], [0, grid.origin[1] - 0.5], [0, top + 0.5]]) {
    for (const { params } of lights) assert.ok(Math.hypot(x - params[56], y - params[57]) > Math.sqrt(params[59]));
  }
});

test('lights 32 to 63 go in the second word, light 31 in the top bit of the first', () => {
  const lights = Array.from({ length: 41 }, () => light(10000, 10000, 0, 10));
  lights[31] = light(0, 0, 0, 100);
  lights[40] = light(0, 0, 0, 100);
  const grid = stationaryLightGrid(lights);
  const [cx, cy] = cellOf(grid, 0, 0);
  const cell = (cy * grid.width + cx) * 2;
  assert.equal(grid.masks[cell], 2 ** 31);
  assert.equal(grid.masks[cell + 1], 1 << 8);
  assert.ok(listed(grid, 0, 0, 31) && listed(grid, 0, 0, 40));
});

test('cells are 2 m wide, and grow when the lights spread too far', () => {
  const near = stationaryLightGrid([light(0, 0, 0, 400)]);
  assert.ok(Math.abs(near.cellSize - 2 / 0.0254) < 1e-9);
  assert.equal(near.width, Math.ceil(802 / near.cellSize));
  const far = stationaryLightGrid([light(0, 0, 0, 1e6)], { maxCells: 64 });
  assert.ok(far.width <= 65 && far.height <= 65);
  assert.ok(listed(far, 7e5, -7e5, 0));
});

test('lights that cannot pass the sphere test are never listed', () => {
  const grid = stationaryLightGrid([light(0, 0, 0, -1), light(0, 0, 0, 100)]);
  assert.ok(!listed(grid, 0, 0, 0) && listed(grid, 0, 0, 1));
  const none = stationaryLightGrid([light(0, 0, 0, -1)]);
  assert.deepEqual([none.width, none.height, [...none.masks]], [1, 1, [0, 0]]);
  assert.throws(() => stationaryLightGrid(trainLike(65)), RangeError);
});

test('lightmapped materials read the light lists, with one program for any number of lights', async () => {
  const { DataTexture, MeshStandardMaterial, RGIntegerFormat, ShaderLib, UniformsUtils, UnsignedIntType } = await import('three');
  const { bakeLighting, stationaryLightGridTexture } = await import('../src/local-scene.mjs');
  const texture = () => new DataTexture(new Uint8Array(4), 1, 1);
  const lamps = count => {
    const lights = trainLike(count);
    return { count, data: texture(), shadows: texture(), cookies: null, cookieTiles: 0, ...stationaryLightGridTexture(lights) };
  };
  const compiled = stationary => {
    const material = bakeLighting(new MeshStandardMaterial({ lightMap: texture() }),
      { shadowIsOcclusion: true, sunShadow: { texture: texture(), bicubic: false }, rgbmScale: 2, stationary });
    const shader = { uniforms: UniformsUtils.clone(ShaderLib.standard.uniforms), vertexShader: ShaderLib.standard.vertexShader,
      fragmentShader: ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(shader, {});
    return { key: material.customProgramCacheKey(), shader };
  };
  const few = compiled(lamps(3)), many = compiled(lamps(34));
  assert.equal(few.key, many.key);
  assert.equal(few.shader.fragmentShader, many.shader.fragmentShader);
  assert.match(few.shader.fragmentShader, /#define CS_STATIONARY_LIGHTS\n/);
  assert.match(few.shader.fragmentShader, /texelFetch\( csStationaryGrid, cell, 0 \)/);
  const { grid, gridFrame } = lamps(34);
  assert.equal(few.shader.uniforms.csStationaryGrid.value.format, RGIntegerFormat);
  assert.equal(grid.type, UnsignedIntType);
  assert.equal(grid.internalFormat, 'RG32UI');
  assert.equal(grid.image.data.length, grid.image.width * grid.image.height * 2);
  assert.ok(gridFrame.z > 0 && few.shader.uniforms.csStationaryGridFrame.value.isVector3);
});
