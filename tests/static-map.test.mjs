import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial } from 'three'
import { batchStaticMap } from '../src/static-map.mjs'

function place(parent, geometry, material, x, y = 0, z = 0) {
  const mesh = new Mesh(geometry, material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

test('near opaque copies share one draw while retaining their world transforms and material', () => {
  const root = new Group()
  root.position.set(6, 1, -2)
  root.rotation.y = 0.32
  const parent = new Group()
  parent.position.y = 3
  root.add(parent)
  const geometry = new BoxGeometry()
  const material = new MeshStandardMaterial({ alphaTest: 0.3333 })
  const a = place(parent, geometry, material, 1)
  const b = place(parent, geometry, material, 2, 1)
  b.rotation.y = 0.42
  b.scale.set(1.5, 2, 0.7)
  root.updateMatrixWorld(true)
  const expected = [a.matrixWorld.clone(), b.matrixWorld.clone()]

  batchStaticMap(root)
  root.updateMatrixWorld(true)
  const [batch] = root.children
  assert.equal(root.children.length, 1)
  assert.equal(batch.isInstancedMesh, true)
  assert.equal(batch.count, 2)
  assert.equal(batch.material, material)
  assert.equal(batch.geometry, geometry)
  assert.equal(batch.castShadow, true)
  assert.equal(batch.receiveShadow, true)
  assert.ok(batch.boundingSphere.radius > 1)
  assert.equal(root.matrixAutoUpdate, false)
  assert.equal(batch.matrixWorldAutoUpdate, false)
  for (const [index, matrix] of expected.entries()) {
    const actual = new Matrix4()
    batch.getMatrixAt(index, actual)
    actual.premultiply(batch.matrixWorld)
    assert.ok(actual.elements.every((entry, i) => Math.abs(entry - matrix.elements[i]) < 1e-6))
  }
})

test('distant repeats stay in separate cullable batches and sorted or reflected meshes stay untouched', () => {
  const root = new Group()
  const geometry = new BoxGeometry()
  const material = new MeshStandardMaterial()
  const glass = new MeshStandardMaterial({ transparent: true })
  for (const x of [1, 2, 51, 52]) place(root, geometry, material, x)
  const mirror = place(root, geometry, material, 3)
  mirror.scale.x = -1
  const glassMeshes = [place(root, geometry, glass, 3.4), place(root, geometry, glass, 3.8)]
  batchStaticMap(root)
  const batches = root.children.filter(node => node.isInstancedMesh)
  assert.equal(batches.length, 2)
  assert.deepEqual(batches.map(node => node.count), [2, 2])
  assert.equal(mirror.parent, root)
  assert.ok(glassMeshes.every(node => node.parent === root))
  assert.ok([mirror, ...glassMeshes].every(node => !node.matrixAutoUpdate && !node.matrixWorldAutoUpdate))
  assert.ok(batches.every(node => node.boundingSphere.radius < 2))
})

test('multi-draw batches distinct opaque shapes without discarding instance culling or mixing vertex layouts', () => {
  const root = new Group()
  const geometry = new BoxGeometry()
  const other = new BoxGeometry(3, 2, 1)
  const material = new MeshStandardMaterial({ alphaTest: 0.33 })
  const locations = [1, 5, 20, 40]
  for (const [i, x] of locations.entries()) place(root, i % 2 ? geometry : other, material, x)
  const withoutUVs = geometry.clone().deleteAttribute('uv')
  const outlier = place(root, withoutUVs, material, 2)

  batchStaticMap(root, { multiDraw: true })
  const batch = root.children.find(node => node.isBatchedMesh)
  assert.ok(batch?.perObjectFrustumCulled)
  assert.equal(batch.material, material)
  assert.equal(outlier.parent, root)
  for (const [index, x] of locations.entries()) {
    const transform = new Matrix4()
    batch.getMatrixAt(index, transform)
    assert.equal(transform.elements[12], x)
  }
})
