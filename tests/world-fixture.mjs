// A tiny source-texture layer in the format of tools/cs2/pack-source-textures.py: three materials, a handful of textures
// and the vertex data of two primitives, all in memory.
import { blockBytes, WORLD_TEXTURES_SCHEMA, WORLD_VERTICES_MAGIC } from '../src/map-source-layer.mjs'

export const FIXTURE_SCENE = 'a'.repeat(64)
const HASH = 'b'.repeat(64)

/** Files that fill up while textures are added, like the tool writes them. */
export function layerWriter() {
  const sizes = { 512: 0, 1024: 0 }, textures = []
  return {
    textures, sizes,
    texture(use, width, height, { format = 'bc7', name = `t${textures.length}`, ...rest } = {}) {
      const mips = []
      for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
        const bytes = blockBytes(w, h)
        if (Math.max(w, h) <= 1024) {
          const tier = Math.max(w, h) <= 512 ? '512' : use === 'X' ? '2048' : '1024'
          if (sizes[tier] !== undefined) { mips.push([tier, sizes[tier], bytes, w, h]); sizes[tier] += bytes }
        }
        if (Math.min(w, h) <= 4) break
      }
      textures.push({ name, use, format, srgb: use === 'C', width, height, mean: [0.5, 0.4, 0.3, 1], mips, ...rest })
      return textures.length - 1
    },
    constant(use, value) { textures.push({ name: 'flat', use, constant: value }); return textures.length - 1 },
  }
}

export function vertexFile(records) {
  const head = 16 + records.length * 32, size = records.reduce((sum, row) => sum + (row.paint?.length ?? 0) + (row.params?.length ?? 0) + (row.uv2 ? row.uv2.length * 4 : 0), head)
  const buffer = new ArrayBuffer(size), words = new Uint32Array(buffer, 0, head / 4)
  words.set([WORLD_VERTICES_MAGIC, 1, records.length, 0])
  let at = head
  const put = array => { if (!array) return 0; const start = at; new Uint8Array(buffer, at, array.byteLength).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)); at += array.byteLength; return start }
  records.forEach((row, i) => words.set([row.mesh, row.primitive, row.count, row.hash ?? 0, put(row.paint), put(row.params), put(row.uv2), row.marks ?? 0], 4 + i * 8))
  return buffer
}

/** materials.json of the fixture, with `change(json)` applied last. */
export function fixtureLayer(change = () => {}) {
  const files = layerWriter()
  const wall = files.texture('C', 1024, 1024), wallNormal = files.texture('N', 512, 512), wallHeight = files.texture('H', 512, 256)
  const moss = files.texture('C', 512, 512), mossNormal = files.texture('N', 512, 512), mossHeight = files.texture('H', 512, 512)
  const crate = files.texture('C', 256, 256), crateNormal = files.constant('N', [128, 128, 200, 255]), crateMask = files.texture('H', 256, 256, { format: 'bc5' })
  const vertices = vertexFile([{ mesh: 1, primitive: 0, count: 4, paint: new Uint8Array(16).fill(200) }])
  const json = {
    schema: WORLD_TEXTURES_SCHEMA, map: 'de_test', scene: FIXTURE_SCENE, source: { vpk: HASH, tool: 1 },
    files: { 512: { file: 'textures-512.bin', bytes: files.sizes[512], sha256: HASH }, 1024: { file: 'textures-1024.bin', bytes: files.sizes[1024], sha256: HASH }, 2048: null,
      vertices: { file: 'vertices.bin', bytes: vertices.byteLength, sha256: HASH } },
    textures: files.textures,
    materials: [
      { shader: 'csgo_environment.vfx', family: 'E', layers: [{ color: wall, normal: wallNormal, height: wallHeight }] },
      { shader: 'csgo_environment_blend.vfx', family: 'E', tint: [0.5, 0.5, 1], layers: [{ color: wall, normal: wallNormal, height: wallHeight }, { color: moss, normal: mossNormal, height: mossHeight }],
        blend: { upper: [{ softness: 0.2 }] } },
      { shader: 'csgo_complex.vfx', family: 'G', alpha: 'mask', cutoff: 0.4, doubleSided: true, aoOnDirect: false, layers: [{ color: crate, normal: crateNormal, height: crateMask }],
        generic: { kind: 'complex', aoScale: 0, metal: 1, paintColor: true } },
      { shader: 'csgo_glass.vfx', skip: 'glass' },
      null,
    ],
  }
  change(json)
  return { json, vertices }
}
