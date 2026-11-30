import assert from 'node:assert/strict'
import test from 'node:test'
import { Bone, BoxGeometry, BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial, ShaderLib, Skeleton, SkinnedMesh, Texture, Vector3, Vector4 } from 'three'
import { bakeStaticSkins, batchStaticMap } from '../src/static-map.mjs'
import { sortOpaqueDraws } from '../src/static-map-materials.mjs'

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

test('multi-draw combines a small group of distinct shapes sharing one material', () => {
  const root = new Group()
  const material = new MeshStandardMaterial()
  place(root, new BoxGeometry(), material, 1)
  place(root, new BoxGeometry(2, 1, 1), material, 4)
  batchStaticMap(root, { multiDraw: true })
  const [batch] = root.children
  assert.equal(root.children.length, 1)
  assert.equal(batch.instanceCount, 2)
  assert.equal(batch.material, material)
  assert.ok(batch.perObjectFrustumCulled)
})

test('compatible opaque maps keep independent GPU samplers and native tints in the same batch', () => {
  const root = new Group()
  const geometry = new BoxGeometry()
  const materials = Array.from({ length: 5 }, (_, i) => new MeshStandardMaterial({
    map: new Texture(), color: 0x223344 + i * 0x110011,
  }))
  for (const [i, material] of materials.entries()) place(root, geometry, material, i)
  const masked = place(root, geometry, new MeshStandardMaterial({ map: new Texture(), alphaTest: 0.5 }), 5)
  const offsetMaterial = new MeshStandardMaterial({ map: new Texture() })
  offsetMaterial.map.offset.set(0.25, 0.5)
  const offset = place(root, geometry, offsetMaterial, 6)
  batchStaticMap(root, { multiDraw: true, materialGroups: true })
  const batch = root.children.find(node => node.isBatchedMesh)
  assert.equal(batch.instanceCount, 5)
  assert.equal(offset.parent, root)
  assert.equal(masked.parent, root)
  const shader = { ...ShaderLib.standard, uniforms: { ...ShaderLib.standard.uniforms } }
  batch.material.onBeforeCompile(shader, {})
  assert.equal(batch.material.map, materials[0].map)
  for (const [i, material] of materials.entries()) {
    if (i) assert.equal(shader.uniforms['staticMap' + i].value, material.map)
    const actual = batch.getColorAt(i, new Vector4())
    assert.equal(actual.w, i)
    assert.ok(actual.toArray().slice(0, 3).every((v, j) => Math.abs(v - material.color.toArray()[j]) < 1e-6))
  }
})

test('the normal map renderer keeps individual materials', () => {
  const root = new Group(), geometry = new BoxGeometry()
  const sources = Array.from({ length: 5 }, (_, i) =>
    place(root, geometry, new MeshStandardMaterial({ map: new Texture() }), i))
  batchStaticMap(root, { multiDraw: true })
  assert.deepEqual(root.children, sources)
})

test('a native masked mural keeps its draw between opaque map groups', () => {
  const root = new Group(), geometry = new BoxGeometry()
  const make = () => new MeshStandardMaterial({ map: new Texture() })
  const before = Array.from({ length: 4 }, make)
  const mural = make()
  mural.alphaTest = 0.5
  const after = Array.from({ length: 4 }, make)
  // The order of placement in the exported scene can differ from material order.
  for (const material of [...after, mural, ...before]) place(root, geometry, material, 0)
  batchStaticMap(root, { multiDraw: true, materialGroups: true })
  const items = root.children.map(object => ({
    groupOrder: 0, renderOrder: 0, materialVariant: 0, z: 0, material: object.material, id: object.id,
  }))
  assert.deepEqual(items.sort(sortOpaqueDraws).map(item => item.material.map), [before[0].map, mural.map, after[0].map])
})

test('a wall under a nearly coplanar authored mural retains its original projection path', () => {
  const root = new Group(), wall = new BoxGeometry(6, 4, 0.1)
  const plaster = new MeshStandardMaterial({ map: new Texture() })
  const support = place(root, wall, plaster, 0)
  const mural = new MeshStandardMaterial({ name: 'Decal_1_M0_AtkSpawnMural_MI', map: new Texture(), alphaTest: 0.5 })
  place(root, new BoxGeometry(4, 3, 0.001), mural, 0, 0, 0.0504)
  for (let i = 0; i < 5; i++) place(root, wall, new MeshStandardMaterial({ map: new Texture() }), 15 + i)
  batchStaticMap(root, { multiDraw: true, materialGroups: true })
  assert.equal(support.parent, root)
  assert.equal(support.material, plaster)
  assert.ok(root.children.some(node => node.isBatchedMesh))
})

function skinnedBox(material, weights = 1) {
  const geometry = new BoxGeometry()
  const count = geometry.getAttribute('position').count
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(count * 4), 4))
  geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(count * 4).map((_, i) => i % 4 === 0 ? weights : 0), 4))
  const mesh = new SkinnedMesh(geometry, material)
  const bone = new Bone()
  bone.position.set(2, 0, 1)
  bone.rotation.y = 0.6
  mesh.add(bone)
  mesh.position.set(-3, 1, 4)
  mesh.updateMatrixWorld(true)
  mesh.bind(new Skeleton([bone]))
  bone.position.set(5, 2, -1)
  bone.rotation.z = 0.25
  return mesh
}

function skinnedCorners(mesh) {
  const position = mesh.geometry.getAttribute('position')
  return Array.from({ length: position.count }, (_, i) =>
    mesh.applyBoneTransform(i, new Vector3().fromBufferAttribute(position, i)).applyMatrix4(mesh.matrixWorld))
}

test('single-bone static props become plain meshes in their posed world position', () => {
  const root = new Group()
  root.position.set(1, 0, -2)
  const material = new MeshStandardMaterial()
  const prop = skinnedBox(material)
  prop.castShadow = true
  prop.name = 'claypot'
  root.add(prop)
  root.updateMatrixWorld(true)
  const expected = skinnedCorners(prop)

  assert.equal(bakeStaticSkins(root), 1)
  root.updateMatrixWorld(true)
  const meshes = []
  root.traverse(node => { if (node.isMesh) meshes.push(node) })
  assert.equal(meshes.length, 1)
  const [baked] = meshes
  assert.equal(baked.isSkinnedMesh, undefined)
  assert.equal(baked.material, material)
  assert.equal(baked.name, 'claypot')
  assert.equal(baked.castShadow, true)
  assert.equal(baked.geometry.hasAttribute('skinIndex'), false)
  const position = baked.geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const actual = new Vector3().fromBufferAttribute(position, i).applyMatrix4(baked.matrixWorld)
    assert.ok(actual.distanceTo(expected[i]) < 1e-5, `vertex ${i}`)
  }
})

test('rigs with several bones or unweighted vertices keep their skinning', () => {
  const root = new Group()
  const multi = skinnedBox(new MeshStandardMaterial())
  const extra = new Bone()
  multi.add(extra)
  multi.skeleton = new Skeleton([...multi.skeleton.bones, extra])
  root.add(multi)
  root.add(skinnedBox(new MeshStandardMaterial(), 0))
  assert.equal(bakeStaticSkins(root), 0)
  let skinned = 0
  root.traverse(node => { if (node.isSkinnedMesh) skinned++ })
  assert.equal(skinned, 2)
})
