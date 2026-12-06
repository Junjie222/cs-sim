import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, SRGBColorSpace, Texture } from 'three'
import { createLocalWorldFromModel } from '../src/local-scene.mjs'
import { restoreMirageMaterialLayers } from '../src/mirage-materials.mjs'

function diffuse(name) {
  const texture = new Texture()
  texture.name = name
  texture.colorSpace = SRGBColorSpace
  return texture
}

function blendMaterial() {
  const material = new MeshStandardMaterial({ map: diffuse('neutral.vtex') })
  material.userData.vmat = {
    ShaderName: 'csgo_lightmappedgeneric.vfx',
    IntParams: { F_LAYERS: 1, F_FANCY_BLENDING: 1 },
    TextureParams: { g_tLayer2Color: 'materials/plaster/blue.vtex' },
  }
  return material
}

function meshWithPaint(material) {
  const geometry = new BoxGeometry()
  geometry.setAttribute('_texcoord_4', new Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 4).fill(0.5), 4))
  return new Mesh(geometry, material)
}

test('Mirage uses the already-loaded color layer and Source vertex paint while keeping the original alpha', () => {
  const material = blendMaterial()
  const painted = meshWithPaint(material)
  const plain = new Mesh(new BoxGeometry(), material)
  const blue = diffuse('blue.vtex')
  const donor = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: blue }))
  restoreMirageMaterialLayers([painted, plain, donor], new Set([material, donor.material]))

  const shader = { uniforms: {}, vertexShader: '#include <uv_vertex>', fragmentShader: '#include <map_fragment>' }
  painted.material.onBeforeCompile(shader)
  assert.equal(painted.material, material)
  assert.equal(painted.material.mirageLayerMap, blue)
  assert.equal(shader.uniforms.mirageLayerMap.value, blue)
  assert.match(shader.vertexShader, /mirageLayerPaint = _texcoord_4\.x/)
  assert.match(shader.fragmentShader, /sampledDiffuseColor\.rgb = mix/)
  assert.match(shader.fragmentShader, /diffuseColor \*= sampledDiffuseColor/)
  assert.equal(plain.material.mirageLayerMap, undefined)
  assert.equal(plain.material.map, material.map)
})

test('Mirage leaves unsupported blend materials and texture transforms alone', () => {
  const donor = new MeshStandardMaterial({ map: diffuse('blue.vtex') })
  const configureUnsupported = [
    material => { material.alphaTest = 0.5 },
    material => { material.polygonOffset = true },
    material => { material.emissive.setHex(0xffff00) },
    material => { material.userData.vmat.IntParams.F_TEXTURETRANSFORMS = 1 },
    material => { material.map.offset.x = 0.25 },
    material => { material.userData.vmat.TextureParams.g_tLayer2Color = 'unavailable.vtex' },
  ]
  for (const configure of configureUnsupported) {
    const material = blendMaterial()
    configure(material)
    restoreMirageMaterialLayers([meshWithPaint(material)], new Set([material, donor]))
    assert.equal(material.mirageLayerMap, undefined)
  }
})

test('Mirage keeps its restored shader when the world batches painted meshes', () => {
  const palette = { sky: 0x87acf3 }
  const spawn = { x: 0, y: 0, z: 0 }
  for (const id of ['local-mirage', 'local-nuke']) {
    const material = blendMaterial()
    const model = new Group()
    model.add(meshWithPaint(material), meshWithPaint(material),
      new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: diffuse('blue.vtex') })))
    createLocalWorldFromModel({ id, palette, spawn }, model, { multiDraw: true, materialGroups: true })
    const batch = model.children.find(mesh => mesh.isBatchedMesh)
    assert.equal(batch?.material, material)
    assert.ok(batch.geometry.hasAttribute('_texcoord_4'))
    assert.equal(Boolean(material.mirageLayerMap), id === 'local-mirage')
  }
})
