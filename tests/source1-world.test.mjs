import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { layerSize, openSource1World, packTable, planPictures, readArrays, repeatBlocks, source1Key, source1Light } from '../src/source1-world.mjs'

function picture(width, height = width, format = THREE.RGB_S3TC_DXT1_Format) {
  const levels = []
  for (let w = width, h = height; w >= 1 && h >= 1; w >>= 1, h >>= 1) levels.push({ width: w, height: h, data: new Uint8Array(8) })
  const texture = new THREE.CompressedTexture(levels, width, height, format)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  return texture
}
const material = more => {
  const made = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, map: picture(512), ...more })
  made.userData.vmat = { Source1: 1, ShaderName: 'csgo_vertexlitgeneric.vfx' }
  return made
}
function prop(surface, names = ['_bakedlight']) {
  const geometry = new THREE.PlaneGeometry(1, 1)
  for (const name of names) geometry.setAttribute(name, new THREE.BufferAttribute(new Uint8Array(16), 4, true))
  return new THREE.Mesh(geometry, surface)
}

test('takes lit opaque and cut-out CS:GO surfaces, leaves the rest', () => {
  assert.equal(source1Light(prop(material())), 'vertex')
  assert.equal(source1Light(prop(material({ alphaTest: 0.5 }))), 'vertex')
  const lightMap = new THREE.Texture()
  lightMap.channel = 1
  const wall = prop(material({ lightMap }), [])
  assert.equal(source1Light(wall), undefined, 'no lightmap coordinates')
  wall.geometry.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(8), 2))
  assert.equal(source1Light(wall), 'map')
  assert.equal(source1Light(prop(material(), [])), undefined, 'lit by nothing the batches know')
  assert.equal(source1Light(prop(material({ transparent: true }))), undefined)
  assert.equal(source1Light(prop(material({ polygonOffset: true }))), undefined)
  const overlay = material({ transparent: true, polygonOffset: true, depthWrite: false })
  overlay.userData.vmat.IntParams = { F_OVERLAY: 1 }
  assert.equal(source1Light(prop(overlay)), 'vertex')
  overlay.blending = THREE.AdditiveBlending
  assert.equal(source1Light(prop(overlay)), undefined)
  assert.equal(source1Light(prop(material({ emissiveMap: picture(64) }))), undefined)
  assert.equal(source1Light(prop(material({ map: new THREE.Texture() }))), undefined, 'a picture that is not compressed')
  const cs2 = material()
  delete cs2.userData.vmat.Source1
  assert.equal(source1Light(prop(cs2)), undefined)
  const shaded = prop(material())
  shaded.receiveShadow = true
  assert.equal(source1Light(shaded), undefined)
})

test('materials share a batch when only pictures, tint and cut-out alpha differ', () => {
  const key = source1Key(material())
  assert.equal(source1Key(material({ map: picture(256), color: 0x808080, vertexColors: true })), key)
  assert.equal(source1Key(material({ alphaTest: 0.3 })), source1Key(material({ alphaTest: 0.5 })))
  for (const more of [{ alphaTest: 0.3 }, { normalMap: picture(64) }, { side: THREE.DoubleSide }, { roughness: 0.5 }, { lightMap: new THREE.Texture() }]) {
    assert.notEqual(source1Key(material(more)), key)
  }
  const patched = material()
  patched.customProgramCacheKey = () => 'vertex-light'
  assert.notEqual(source1Key(patched), key)
})

test('gives every picture one layer and says how much of it one turn takes', () => {
  assert.equal(layerSize([picture(64)]), 512)
  assert.equal(layerSize([picture(256, 1024)]), 1024)
  const shared = picture(256, 512), first = material({ map: shared }), second = material({ map: shared.clone(), color: 0xff0000 })
  const big = material({ map: picture(1024), normalMap: picture(512) }), cutout = material({ map: picture(512, 512, THREE.RGBA_S3TC_DXT5_Format), alphaTest: 0.25 })
  const blend = material({ map: picture(512) })
  blend.mirageLayerMap = picture(1024, 256)
  const { arrays, rows } = planPictures([first, second, big, cutout, blend])
  assert.deepEqual(arrays.map(({ family, format, size, pictures }) => [family, format, size, pictures.length]),
    [['color', 'bc1', 512, 1], ['color', 'bc1', 1024, 3], ['normal', 'bc1', 512, 1], ['color', 'bc3', 512, 1]])
  assert.deepEqual(rows.get(first).base, { array: 0, layer: 0, repeat: [0.5, 1] })
  assert.deepEqual(rows.get(second).base, rows.get(first).base)
  assert.equal(rows.get(second).key, rows.get(first).key)
  assert.notEqual(rows.get(big).key, rows.get(first).key)
  assert.deepEqual([rows.get(blend).base, rows.get(blend).layer], [{ array: 1, layer: 1, repeat: [0.5, 0.5] }, { array: 1, layer: 2, repeat: [1, 0.25] }])
  const table = packTable(rows), row = id => [...table.slice(id * 16, id * 16 + 16)]
  assert.deepEqual(row(1), [0, 0.5, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(row(2).slice(0, 7), [0, 1, 1, 0, 0, 1, 1])
  assert.equal(row(3)[3], 0.25)
  assert.deepEqual(row(4).slice(12, 15), [2, 1, 0.25])
})

test('repeats a small picture over its layer block by block', () => {
  const source = Uint8Array.from({ length: 16 }, (_, i) => i)
  assert.equal(repeatBlocks(source, 8, 4, 8, 8).length, 32)
  assert.deepEqual([...repeatBlocks(source, 8, 4, 8, 8)], [...source, ...source])
  assert.deepEqual([...repeatBlocks(source, 4, 8, 8, 8)], [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 8, 9, 10, 11, 12, 13, 14, 15])
  assert.equal(repeatBlocks(source, 4, 8, 4, 16).length, 16)
})

test('every read of a picture goes to the arrays', () => {
  const read = (source, normals) => readArrays({ vertexShader: source.vertexShader, fragmentShader: source.fragmentShader }, normals)
  const surface = read(THREE.ShaderLib.standard, true)
  assert.match(surface.vertexShader, /vCsRow = worldId\.x;/)
  assert.match(surface.fragmentShader, /sampledDiffuseColor = csColor\( 0, vMapUv \)/)
  assert.match(surface.fragmentShader, /mapN = csNormal\( vNormalMapUv \)/)
  assert.match(surface.fragmentShader, /diffuseColor\.rgb \*= csRow\( 2 \)\.rgb/)
  assert.match(surface.fragmentShader, /diffuseColor\.a < csRow\( 0 \)\.w/)
  assert.doesNotMatch(surface.fragmentShader, /texture2D\( (map|normalMap),/)
  const depth = read(THREE.ShaderLib.depth, false)
  assert.match(depth.vertexShader, /vCsRow = worldId\.x;/)
  assert.match(depth.fragmentShader, /csColor\( 0, vMapUv \)/)
  assert.doesNotMatch(depth.fragmentShader, /csNormalLayers/)
})

test('other maps and graphics cards without the formats keep their meshes', () => {
  assert.equal(openSource1World('de_dust2', {}), undefined)
  assert.equal(openSource1World('csgo_de_dust2', undefined), undefined)
  assert.equal(openSource1World('csgo_de_dust2', { getContext: () => ({}) }), undefined)
})
