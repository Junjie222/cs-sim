import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { openSkybox, SKYBOX_SCHEMA, skyboxPosition, skyboxProjection, validateSkybox } from '../src/map-skybox.mjs'
import { placedVolume, worldLayerFiles } from '../src/map-world.mjs'
import { buildVolumeGrid } from '../src/map-native-light.mjs'

const SCENE = 'a'.repeat(64), place = { origin: [5208, -968, 44.5], scale: 16, reference: [10, 20, 30] }
const sky = more => ({ schema: SKYBOX_SCHEMA, map: 'de_test', scene: SCENE, prefab: 'prefabs/de_test/sky', glb: { file: 'skybox.glb', bytes: 9, sha256: 'c'.repeat(64) }, ...place, ...more })
// Where a point of the sky's own space seems to stand.
const placed = p => p.map((value, i) => (value - place.origin[i]) * place.scale + place.reference[i])

test('a 3D sky belongs to one map and one scene', () => {
  assert.deepEqual(validateSkybox(sky(), 'de_test', SCENE).place, place)
  assert.throws(() => validateSkybox(sky(), 'de_other', SCENE), /another map or scene/)
  assert.throws(() => validateSkybox(sky(), 'de_test', 'b'.repeat(64)), /another map or scene/)
  for (const bad of [{ scale: 0 }, { scale: '16' }, { origin: [1, 2] }, { reference: [1, 2, NaN] }, { glb: {} }, { prefab: undefined }]) assert.throws(() => validateSkybox(sky(bad), 'de_test', SCENE), /not valid/)
})

test('the scenery is scaled up around its own origin', () => {
  const root = new THREE.Group()
  root.scale.setScalar(place.scale); root.position.fromArray(skyboxPosition(place)); root.updateMatrixWorld()
  const point = [5300, -900, 100], at = new THREE.Vector3(point[1], point[2], point[0]).multiplyScalar(0.0254).applyMatrix4(root.matrixWorld)
  const want = placed(point).map(value => value * 0.0254)
  for (const [got, expected] of [[at.x, want[1]], [at.y, want[2]], [at.z, want[0]]]) assert.ok(Math.abs(got - expected) < 1e-6)
})

test('its light volumes answer for the scaled-up space as they did for its own', () => {
  const m = [0.6, 0.8, 0, 5, -0.8, 0.6, 0, -7, 0, 0, 1, 9], moved = placedVolume(m, place)
  const local = (t, p) => [0, 1, 2].map(axis => t[axis * 4] * p[0] + t[axis * 4 + 1] * p[1] + t[axis * 4 + 2] * p[2] + t[axis * 4 + 3])
  for (const point of [[0, 0, 0], [5208, -968, 44.5], [-3000, 1200, 700]]) {
    const own = local(m, point), far = local(moved, placed(point))
    own.forEach((value, i) => assert.ok(Math.abs(value - far[i]) < 1e-6))
  }
})

test('a scaled volume reaches as many cells of the grid as its size in the map', () => {
  const row = { mins: [0, 0, 0], maxs: [100, 100, 100], edgeFade: [0, 0, 0], probes: {}, cube: -1, worldToLocal: placedVolume([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], { origin: [0, 0, 0], scale: 16, reference: [0, 0, 0] }) }
  const grid = buildVolumeGrid([row], { min: [-400, -400, -400], max: [2000, 2000, 2000] }, 80), held = grid.data.filter((value, i) => i % 4 === 0 && value === 0).length
  // 1600 units are 20 cells, and one more on every side that the cell's own size reaches.
  assert.ok(held >= 20 ** 3 && held <= 22 ** 3, String(held))
})

test('the scenery keeps the picture of the camera and takes a depth range of its own', () => {
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.05, 900), target = new THREE.Matrix4()
  camera.setViewOffset(1920, 1080, 0.3, -0.2, 1920, 1080)
  skyboxProjection(target, camera.projectionMatrix)
  const own = new THREE.Vector4(300, 200, -5000, 1).applyMatrix4(target), usual = new THREE.Vector4(300, 200, -5000, 1).applyMatrix4(camera.projectionMatrix)
  assert.ok(Math.abs(own.x / own.w - usual.x / usual.w) < 1e-9 && Math.abs(own.y / own.w - usual.y / usual.w) < 1e-9)
  assert.ok(usual.z / usual.w > 1 && own.z / own.w < 1 && own.z / own.w > -1)
  assert.notEqual(camera.projectionMatrix.elements[10], target.elements[10])
})

test('a pack hands the sky over with its own two layers, and Original draws none', async () => {
  const file = name => ({ webkitRelativePath: `de_test/${name}`, text: async () => JSON.stringify(sky()) })
  const names = ['source-textures/materials.json', 'source-skybox/skybox.json', 'source-skybox/skybox.glb', 'source-skybox/source-textures/materials.json', 'source-skybox/source-light/light.json']
  const files = names.map(file), { skyboxFiles } = worldLayerFiles(files, 'de_test/')
  assert.deepEqual([skyboxFiles.descriptor, skyboxFiles.scene, skyboxFiles.worldFiles.materials, skyboxFiles.worldLightFiles.descriptor], files.slice(1))
  assert.equal(worldLayerFiles(files.slice(0, 1), 'de_test/').skyboxFiles, undefined)
  const options = { renderer: {}, mapCode: 'de_test', sceneSha256: SCENE, detail: 'original' }
  assert.equal(await openSkybox(skyboxFiles, options), undefined)
  await assert.rejects(openSkybox(skyboxFiles, { ...options, mapCode: 'de_other' }), /another map/)
  // Without its light layer the scenery would be black.
  assert.equal(await openSkybox({ ...skyboxFiles, worldLightFiles: undefined }, { ...options, detail: 'high' }), undefined)
})
