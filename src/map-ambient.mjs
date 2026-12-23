// The ambient cubes of a CS:GO map (tools/csgo/ambient.py), which the game lights players, held weapons and dropped ones
// with. They become one light volume of the kind CS2 maps bring, so map-probe-light.mjs reads both the same way.
import * as THREE from 'three'
import { buildVolumeGrid, packWorldVolumes, VOLUME_TEXELS } from './map-native-light.mjs'

const MAX_CELLS = 1_000_000
// Light fades back to the map's average over this distance at the edge of the grid (Source units).
const EDGE = 96
// Weapons, hands and players are CS2's models, and CS2 paints the same parts brighter than CS:GO did, for its own light.
// Linear means of the game's sheets: bare_arm_133 0.283 against 0.111, glove_fingerless 0.058 against 0.016, the painted parts
// of 22 guns 2.65 times brighter (median). CS:GO's light on them is divided by that, so they sit in its maps as its own did.
const CS2_ASSET_LIGHT = 1 / 2.6
const list = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite)

/** The cubes of an environment layer's `ambient`, checked and unpacked: { size, origin, step, range, bytes }. Undefined without them. */
export async function readAmbientCubes(environment) {
  const row = environment?.ambient
  if (!row || !list(row.size, 3) || !row.size.every(value => Number.isInteger(value) && value >= 2) || !list(row.origin, 3) || !list(row.step, 3) ||
      !row.step.every(value => value > 0) || !(row.range > 0) || typeof row.cubes !== 'string') return undefined
  const bytes = row.size.reduce((cells, value) => cells * value, 18)
  if (bytes > MAX_CELLS * 18) return undefined
  const packed = Uint8Array.from(atob(row.cubes), char => char.charCodeAt(0))
  const data = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  return data.length === bytes ? { size: row.size, origin: row.origin, step: row.step, range: row.range, bytes: data } : undefined
}

/**
 * Reads the cubes on the CPU, for what is lit as a whole (smoke). `look(x, y, z, sky, ground)` adds the light a white surface facing up
 * and one facing down get at a place in metres to two colours, a quarter of each from the sides; false outside the grid.
 */
export function ambientLookup({ size: [wide, deep, tall], origin, step, range, bytes }) {
  const cells = wide * deep * tall, light = Float32Array.from({ length: 256 }, (_, value) => (value / 254) ** 2 * range)
  return (x, y, z, sky, ground) => {
    // Source's x, y and z are the scene's z, x and y; the scene is in metres.
    const at = [z, x, y].map((value, axis) => (value / 0.0254 - origin[axis]) / step[axis] - 0.5)
    if (at.some((value, axis) => value < -0.5 || value > [wide, deep, tall][axis] - 0.5)) return false
    const [i, j, k] = at.map((value, axis) => Math.min([wide, deep, tall][axis] - 1, Math.max(0, Math.round(value))))
    const cell = (k * deep + j) * wide + i, read = (face, channel) => light[bytes[(face * cells + cell) * 3 + channel]]
    for (const [channel, name] of ['r', 'g', 'b'].entries()) {
      const sides = (read(0, channel) + read(1, channel) + read(3, channel) + read(4, channel)) / 4
      sky[name] += read(2, channel) * 0.75 + sides * 0.25
      ground[name] += read(5, channel) * 0.75 + sides * 0.25
    }
    return true
  }
}

/** What useProbeLight reads the cubes from, with the textures to release with the map. */
export function ambientProbeSource(cubes) {
  const [width, height, slices] = cubes.size, depth = slices * 6, texels = new Uint16Array(width * height * depth * 4)
  const light = Uint16Array.from({ length: 256 }, (_, value) => THREE.DataUtils.toHalfFloat((value / 254) ** 2 * cubes.range)), one = THREE.DataUtils.toHalfFloat(1)
  for (let from = 0, to = 0; from < cubes.bytes.length; from += 3, to += 4) {
    texels[to] = light[cubes.bytes[from]]; texels[to + 1] = light[cubes.bytes[from + 1]]; texels[to + 2] = light[cubes.bytes[from + 2]]; texels[to + 3] = one
  }
  const probes = new THREE.Data3DTexture(texels, width, height, depth)
  Object.assign(probes, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true })
  const mins = cubes.origin, maxs = mins.map((value, i) => value + cubes.size[i] * cubes.step[i])
  const volumes = [{ worldToLocal: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], mins, maxs, boxMins: mins, boxMaxs: maxs, edgeFade: [EDGE, EDGE, EDGE],
    probes: { offset: [0, 0, 0], size: cubes.size }, cube: -1, sh: [0, 0, 0, 0] }]
  const rows = new Uint32Array(VOLUME_TEXELS * 4)
  packWorldVolumes(volumes, { width, height, depth }, rows, VOLUME_TEXELS, 0)
  const table = new THREE.DataTexture(rows, VOLUME_TEXELS, 1, THREE.RGBAIntegerFormat, THREE.UnsignedIntType)
  Object.assign(table, { internalFormat: 'RGBA32UI', needsUpdate: true })
  // One cell is enough for one volume.
  const cells = buildVolumeGrid(volumes, { min: mins, max: maxs }, Math.max(...maxs.map((value, i) => value - mins[i])) + 1)
  const grid = new THREE.Data3DTexture(cells.data, ...cells.size)
  Object.assign(grid, { format: THREE.RGBAIntegerFormat, type: THREE.UnsignedByteType, internalFormat: 'RGBA8UI', unpackAlignment: 1, needsUpdate: true })
  return { source: { table, grid, frame: new THREE.Vector4(...cells.origin, 1 / cells.cell), rows: 0, probes, ambient: { value: new THREE.Color(1, 1, 1) }, assetLight: CS2_ASSET_LIGHT, look: ambientLookup(cubes) },
    textures: [table, grid, probes] }
}
