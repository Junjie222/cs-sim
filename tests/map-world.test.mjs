import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { DEFAULT_WORLD_DETAIL, normalizeWorldDetail, openWorld, worldDetailPixels, worldLayerFiles, worldPartOf, worldStreamFile, worldUsage } from '../src/map-world.mjs'
import { batchStaticMap } from '../src/static-map.mjs'
import { validateWorldMaterials } from '../src/map-source-layer.mjs'
import { fixtureLayer, FIXTURE_SCENE } from './world-fixture.mjs'

const open = change => validateWorldMaterials(fixtureLayer(change).json, 'de_test', FIXTURE_SCENE)
const plane = () => new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial())

test('the setting falls back to its default, and a map without the layer takes the old path', async () => {
  assert.equal(normalizeWorldDetail('ultra'), 'ultra')
  assert.equal(normalizeWorldDetail('toString'), DEFAULT_WORLD_DETAIL)
  assert.equal(await openWorld({ files: undefined }, { renderer: {} }), undefined)
  assert.equal(await openWorld({ files: { materials: {} } }, { renderer: {}, detail: 'original' }), undefined)
  assert.deepEqual(['original', 'medium', 'high', 'ultra'].map(worldDetailPixels), [0, 512, 1024, 2048])
  globalThis.strafeMapBatches = false
  try { assert.equal(await openWorld({ files: { materials: {} } }, { renderer: {}, detail: 'high' }), undefined); assert.equal(worldDetailPixels('high'), 0) } finally { delete globalThis.strafeMapBatches }
})

test('usage counts the triangles of placed meshes and keeps the colour factors', () => {
  const pack = open(), json = { accessors: [{ count: 30 }, { count: 9 }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 1, 1] } }, {}, {}, {}],
    meshes: [{ primitives: [{ material: 0, indices: 0, attributes: { POSITION: 1 } }, { material: 1, attributes: { POSITION: 1 } }] }, { primitives: [{ material: 3, indices: 0, attributes: {} }] }, { primitives: [{ material: 0, indices: 0, attributes: {} }] }],
    nodes: [{ mesh: 0 }, { mesh: 0 }, { mesh: 1 }] }
  const { triangles, factors } = worldUsage(json, pack)
  assert.deepEqual([...triangles], [20, 6, 0, 0])
  assert.deepEqual(factors[0], [0.5, 1, 1])
})

test('a mesh brings its paint, its tint and its lightmap coordinates', () => {
  const pack = open(), node = plane(), set = (name, size, values) => node.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(values ?? 4 * size), size))
  set('uv1', 2); set('_texcoord_4', 4); set('color', 4, Array(16).fill(1))
  const side = { count: 4, paint: new Uint8Array(16).fill(7) }
  const part = worldPartOf(node, pack.materials[1], side, 'uv1')
  assert.equal(part.paint.array, side.paint); assert.equal(part.light.count, 4)
  assert.equal(part.color, undefined, 'white vertex colours cost nothing')
  assert.equal(worldPartOf(node, pack.materials[1], undefined, 'uv1').paint.array, node.geometry.getAttribute('_texcoord_4').array)
  assert.equal(worldPartOf(node, pack.materials[0], side, undefined).paint, undefined)
  node.geometry.getAttribute('color').setX(2, 0.5)
  assert.ok(worldPartOf(node, pack.materials[1], side).color)
})

test('a trim that keeps its size is scaled along the axis the material names', () => {
  const pack = open(json => { json.materials[2].scaleUv = [1, 3] }), node = plane()
  node.scale.set(2, 3, 5); node.updateMatrixWorld()
  assert.deepEqual(worldPartOf(node, pack.materials[2]).uvScale, [5, 3])
  assert.equal(worldPartOf(node, pack.materials[0]).uvScale, undefined)
})

test('the batches take part in the culling of the static map', () => {
  const model = new THREE.Group(); model.add(plane()); model.updateMatrixWorld(true)
  const box = (x, z) => ({ mesh: { visible: true, frustumCulled: true }, boxes: [new THREE.Box3(new THREE.Vector3(x, -1, z), new THREE.Vector3(x + 1, 1, z + 1))], unionBox: null, groups: null })
  const ahead = box(0, -10), behind = box(0, 10), calls = []
  const extra = { entries: [ahead, behind], onCulled: camera => calls.push(camera), onRestored: () => calls.push('restored'), dispose: () => calls.push('disposed') }
  const result = batchStaticMap(model, { mergeCells: false, multiDraw: false, extra })
  const visibility = result.visibility ?? result, camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100)
  camera.updateMatrixWorld()
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
  visibility.cull(frustum, camera.position, Infinity, undefined, camera)
  assert.deepEqual([ahead.mesh.visible, behind.mesh.visible], [true, false])
  assert.equal(calls[0], camera)
  visibility.restore()
  assert.equal(behind.mesh.visible, true)
  visibility.dispose()
  assert.deepEqual(calls.slice(1), ['restored', 'disposed'])
})

test('the pack records of the layer are found by name, and its texture files are streams', async () => {
  const record = (name, extra) => worldStreamFile({ relativePath: `de_test/${name}`, bytes: new TextEncoder().encode(name).buffer, ...extra })
  const files = ['source-textures/materials.json', 'source-textures/vertices.bin', 'source-textures/textures-512.bin', 'source-light/light.json', 'source-light/irradiance.bin'].map(name => record(name))
  const { worldFiles, worldLightFiles } = worldLayerFiles(files, 'de_test/')
  assert.deepEqual([worldFiles.materials, worldFiles.vertices, worldFiles[512], worldFiles[1024]], [files[0], files[1], files[2], undefined])
  assert.deepEqual([worldLightFiles.descriptor, worldLightFiles.irradiance, worldLightFiles.cubemaps], [files[3], files[4], undefined])
  assert.equal(await new Response(await files[2].stream()).text(), 'source-textures/textures-512.bin')
  assert.deepEqual(worldLayerFiles(files.slice(1), 'de_test/'), {})
  assert.equal(worldStreamFile({ relativePath: 'a/b.bin', url: 'x:', size: 9 }).size, 9)
})
