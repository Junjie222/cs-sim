import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import * as THREE from 'three'
import { ambientLookup, ambientProbeSource, readAmbientCubes } from '../src/map-ambient.mjs'
import { VOLUME_NONE } from '../src/map-native-light.mjs'

const size = [3, 2, 4], bytes = Uint8Array.from({ length: 3 * 2 * 4 * 18 }, (_, i) => i % 255)
const row = (over = {}) => ({ ambient: { size, origin: [-64, 0, 32], step: [64, 64, 48], range: 2, cubes: gzipSync(bytes).toString('base64'), ...over } })

test('the cubes of a pack are unpacked, and anything that does not fit is left out', async () => {
  const cubes = await readAmbientCubes(row())
  assert.deepEqual(cubes.size, size)
  assert.deepEqual([...cubes.bytes], [...bytes])
  assert.equal(await readAmbientCubes({}), undefined, 'a pack from before the cubes')
  for (const bad of [{ size: [3, 2] }, { size: [3, 2, 5] }, { step: [64, 0, 48] }, { range: 0 }, { cubes: 7 }, { size: [2000, 2000, 2] }]) assert.equal(await readAmbientCubes(row(bad)), undefined)
})

test('they become one light volume in the layout the probe shader reads', async () => {
  const { source, textures } = ambientProbeSource(await readAmbientCubes(row()))
  assert.deepEqual([source.probes.image.width, source.probes.image.height, source.probes.image.depth], [3, 2, 24], 'six faces above each other')
  assert.ok(textures.includes(source.probes) && textures.includes(source.grid) && textures.includes(source.table))
  const light = THREE.DataUtils.fromHalfFloat(source.probes.image.data[4 * 5])
  assert.ok(Math.abs(light - (bytes[15] / 254) ** 2 * 2) < 1e-3)
  assert.deepEqual([...source.grid.image.data], [0, VOLUME_NONE, VOLUME_NONE, VOLUME_NONE])
  assert.deepEqual(source.frame.toArray().slice(0, 3), [-64, 0, 32])
  const table = new Float32Array(source.table.image.data.buffer)
  assert.deepEqual([...table.subarray(12, 16)], [-64, 0, 32, 1], 'the volume starts at the grid and has probes')
  assert.ok(Math.abs(table[16] - 1 / 192) < 1e-7)
})

test('the light of a place is read on the CPU for smoke, in the scene\'s axes', () => {
  // Two cells along Source's y: only the second has light, white from above and red from below.
  const cubes = { size: [2, 2, 2], origin: [0, 0, 0], step: [100, 100, 100], range: 1, bytes: new Uint8Array(2 * 2 * 2 * 18) }
  const put = (face, x, y, z, rgb) => cubes.bytes.set(rgb, (((face * 2 + z) * 2 + y) * 2 + x) * 3)
  put(2, 0, 1, 0, [254, 254, 254])
  put(5, 0, 1, 0, [254, 0, 0])
  const look = ambientLookup(cubes), sky = new THREE.Color(0, 0, 0), ground = new THREE.Color(0, 0, 0), unit = 0.0254
  assert.equal(look(150 * unit, 50 * unit, 50 * unit, sky, ground), true, 'Source y is the scene\'s x')
  assert.deepEqual([sky.r, sky.g, ground.r, ground.g].map(value => +value.toFixed(3)), [0.75, 0.75, 0.75, 0])
  look(50 * unit, 50 * unit, 50 * unit, sky.setRGB(0, 0, 0), ground)
  assert.equal(sky.r, 0)
  assert.equal(look(0, 50, 0, sky, ground), false, 'outside the grid')
})
