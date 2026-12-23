import assert from 'node:assert/strict'
import test from 'node:test'
import { Bone, Box3, BoxGeometry, BufferAttribute, BufferGeometry, Frustum, Group, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, ShaderLib, Skeleton, SkinnedMesh, Texture, Vector3, Vector4 } from 'three'
import { bakeStaticSkins, batchStaticMap, compactSharedGeometry, foldSingletonBuckets, releaseGeometryAfterUpload } from '../src/static-map.mjs'
import { sortOpaqueDraws } from '../src/static-map-materials.mjs'

function place(parent, geometry, material, x, y = 0, z = 0) {
  const mesh = new Mesh(geometry, material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

test('tint folding ignores unused vertex colors and keeps authored masked draws separate', () => {
  const root = new Group()
  const geom = new BoxGeometry()
  geom.setAttribute('color', new BufferAttribute(new Float32Array(geom.attributes.position.count * 3), 3))
  place(root, geom, new MeshStandardMaterial({ color: 0xff0000 }), 0)
  place(root, geom, new MeshStandardMaterial({ color: 0x00ff00 }), 3)
  place(root, geom, new MeshStandardMaterial({ color: 0xff0000, alphaTest: 0.5 }), 6)
  place(root, geom, new MeshStandardMaterial({ color: 0x00ff00, alphaTest: 0.5 }), 9)
  batchStaticMap(root, { multiDraw: true, mergeStatic: true })
  assert.equal(root.children.length, 3)
  const merged = root.children.find(mesh => mesh.userData.staticMerged)
  assert.equal(merged.geometry.attributes.color.getX(0), 1)
  assert.equal(merged.geometry.attributes.color.getY(geom.attributes.position.count), 1)
})

test('camera culling tests the parts of a map-wide batch and restores visibility between views', () => {
  const root = new Group()
  const material = new MeshStandardMaterial()
  const geometry = new BoxGeometry()
  for (const x of [-100, -99, 99, 100]) place(root, geometry, material, x, 0, -5)
  const hidden = place(root, geometry, material, 0, 0, -5)
  hidden.visible = false
  const visibility = batchStaticMap(root, { multiDraw: true })
  const batch = root.children.find(mesh => mesh.isBatchedMesh)
  const camera = new PerspectiveCamera(70, 1, 0.1, 200)
  const viewAt = x => {
    camera.position.x = x
    camera.updateMatrixWorld()
    visibility.cull(new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)))
    const visible = batch.visible
    visibility.restore()
    assert.equal(batch.visible, true)
    assert.equal(hidden.visible, false)
    return visible
  }
  assert.equal(viewAt(0), false)
  assert.equal(viewAt(100), true)
  assert.equal(viewAt(-100), true)
  assert.equal(viewAt(0), false)
})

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

test('identical cloned materials share one material and one batch', () => {
  const root = new Group()
  const texture = new Texture()
  const a = new MeshStandardMaterial({ map: texture, color: 0x334455 })
  const b = a.clone()
  const different = new MeshStandardMaterial({ map: new Texture(), color: 0x665544 })
  const alsoDifferent = new MeshStandardMaterial({ map: new Texture(), color: 0x554433 })
  place(root, new BoxGeometry(), a, 1)
  place(root, new BoxGeometry(2, 1, 1), b, 4)
  place(root, new BoxGeometry(3, 1, 1), different, 8)
  place(root, new BoxGeometry(4, 1, 1), alsoDifferent, 12)
  const visibility = batchStaticMap(root, { multiDraw: true, materialGroups: true })
  const batches = root.children.filter(node => node.isBatchedMesh)
  assert.equal(visibility.deduped.merged, 1)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].instanceCount, 4)
  assert.equal(batches[0].material.map, texture)
})

test('materials sharing normal, roughness and AO share one batch with per-instance albedo', () => {
  const root = new Group()
  const normal = new Texture(), rough = new Texture(), ao = new Texture()
  const make = albedo => new MeshStandardMaterial({ map: albedo, normalMap: normal, roughnessMap: rough, aoMap: ao })
  const first = make(new Texture())
  const second = make(new Texture())
  place(root, new BoxGeometry(), first, 1)
  place(root, new BoxGeometry(2, 1, 1), second, 4)
  place(root, new BoxGeometry(3, 1, 1), make(new Texture()), 8)
  place(root, new BoxGeometry(4, 1, 1), make(new Texture()), 12)
  batchStaticMap(root, { multiDraw: true, materialGroups: true })
  const batches = root.children.filter(node => node.isBatchedMesh)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].instanceCount, 4)
  assert.equal(batches[0].material.normalMap, normal)
  assert.equal(batches[0].material.roughnessMap, rough)
  assert.equal(batches[0].material.aoMap, ao)
})

test('materials with different normal maps keep separate batches', () => {
  const root = new Group()
  const make = normal => new MeshStandardMaterial({ map: new Texture(), normalMap: normal })
  place(root, new BoxGeometry(), make(new Texture()), 1)
  place(root, new BoxGeometry(2, 1, 1), make(new Texture()), 4)
  place(root, new BoxGeometry(3, 1, 1), make(new Texture()), 8)
  place(root, new BoxGeometry(4, 1, 1), make(new Texture()), 12)
  batchStaticMap(root, { multiDraw: true, materialGroups: true })
  assert.equal(root.children.filter(node => node.isBatchedMesh).length, 0)
})

test('transparent decals batch by material and cell while glass stays individual', () => {
  const root = new Group()
  const geometry = new PlaneGeometry()
  const material = new MeshStandardMaterial({ name: 'sanddecal01', transparent: true })
  place(root, geometry, material, 1)
  place(root, geometry, material, 2)
  const glass = place(root, geometry, new MeshStandardMaterial({ transparent: true }), 3)
  batchStaticMap(root)
  const batches = root.children.filter(node => node.isBatchedMesh)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].instanceCount, 2)
  assert.equal(batches[0].sortObjects, true)
  assert.equal(glass.parent, root)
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

function sharedBufferScene() {
  // Two quads 400 m apart in one vertex buffer, plus padding no draw indexes.
  const corners = (x, z) => [x, 0, z, x + 1, 0, z, x + 1, 0, z + 1, x, 0, z + 1]
  const positions = new Float32Array([...corners(0, 0), ...corners(400, 400), ...new Array(12 * 3).fill(999)])
  const position = new BufferAttribute(positions, 3)
  const uv = new BufferAttribute(Float32Array.from({ length: positions.length / 3 * 2 }, (_, i) => i), 2)
  const piece = indices => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', position)
    geometry.setAttribute('uv', uv)
    geometry.setIndex(new BufferAttribute(new Uint16Array(indices), 1))
    return geometry
  }
  return { position, uv, near: piece([0, 1, 2, 0, 2, 3]), far: piece([4, 5, 6, 4, 6, 7]) }
}

function triangleSoup(geometry) {
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  return Array.from(geometry.index.array, vertex =>
    [position.getX(vertex), position.getY(vertex), position.getZ(vertex), uv.getX(vertex), uv.getY(vertex)])
}

test('draws sharing one vertex buffer keep only the vertices they index, with their own bounds', () => {
  const { position, near, far } = sharedBufferScene()
  const expected = [triangleSoup(near), triangleSoup(far)]
  const root = new Group()
  const material = new MeshStandardMaterial()
  place(root, near, material, 0)
  place(root, far, material, 0)

  assert.deepEqual(compactSharedGeometry(root), { compacted: 2, verticesBefore: 40, verticesAfter: 8 })

  assert.deepEqual([triangleSoup(near), triangleSoup(far)], expected)
  assert.equal(near.getAttribute('position').count, 4)
  assert.ok(far.index.array instanceof Uint16Array)
  assert.deepEqual(far.boundingBox.min.toArray(), [400, 0, 400])
  assert.deepEqual(far.boundingBox.max.toArray(), [401, 0, 401])
  assert.ok(far.boundingSphere.radius < 1)
  assert.equal(position.count, 20, 'the shared source buffer is left intact for any other user')
})

test('dense and animated geometry is left as authored', () => {
  const root = new Group()
  const material = new MeshStandardMaterial()
  const dense = new BoxGeometry()
  const densePosition = dense.getAttribute('position')
  place(root, dense, material, 0)
  const { near } = sharedBufferScene()
  near.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(20 * 4), 4))
  near.setAttribute('skinWeight', new BufferAttribute(new Float32Array(20 * 4), 4))
  const bone = new Bone()
  const rig = new SkinnedMesh(near, material)
  rig.add(bone)
  rig.bind(new Skeleton([bone]))
  root.add(rig)
  const sharedPosition = near.getAttribute('position')

  assert.equal(compactSharedGeometry(root).compacted, 0)

  assert.equal(dense.getAttribute('position'), densePosition)
  assert.equal(near.getAttribute('position'), sharedPosition)
})

test('a batch of draws from one shared buffer copies each draw once instead of the whole buffer', () => {
  const root = new Group()
  const material = new MeshStandardMaterial()
  const vertices = 6000
  const position = new BufferAttribute(Float32Array.from({ length: vertices * 3 }, (_, i) => i % 97), 3)
  const normal = new BufferAttribute(new Float32Array(vertices * 3).fill(1), 3)
  for (let piece = 0; piece < 6; piece++) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', position)
    geometry.setAttribute('normal', normal)
    geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2].map(corner => piece * 3 + corner)), 1))
    place(root, geometry, material, piece)
  }
  root.updateMatrixWorld(true)

  compactSharedGeometry(root)
  batchStaticMap(root, { multiDraw: true })

  const batches = root.children.filter(node => node.isBatchedMesh)
  assert.equal(batches.length, 1)
  assert.equal(root.children.length, 1)
  assert.equal(batches[0].instanceCount, 6)
  assert.equal(batches[0].geometry.getAttribute('position').count, 18)
})

test('static vertex arrays are dropped as the renderer uploads them, keeping what drawing still reads', () => {
  const root = new Group()
  const material = new MeshStandardMaterial()
  const box = new BoxGeometry()
  place(root, box, material, 0)
  const animated = new BoxGeometry()
  animated.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(24 * 4), 4))
  animated.setAttribute('skinWeight', new BufferAttribute(new Float32Array(24 * 4), 4))
  const bone = new Bone()
  const rig = new SkinnedMesh(animated, material)
  rig.add(bone)
  rig.bind(new Skeleton([bone]))
  root.add(rig)
  const vertexCount = box.getAttribute('position').count
  const indexCount = box.index.count

  const state = releaseGeometryAfterUpload(root)
  assert.equal(state.released, false)
  assert.ok(box.boundingSphere && box.boundingBox, 'culling bounds are settled before the arrays go')
  assert.equal(box.getAttribute('position').array.length, vertexCount * 3, 'nothing is dropped before upload')

  // The renderer calls this once per buffer, immediately after creating its GPU copy.
  for (const geometry of [box, animated]) {
    for (const attribute of [...Object.values(geometry.attributes), geometry.index]) attribute.onUploadCallback()
  }

  assert.equal(state.released, true)
  assert.equal(box.getAttribute('position').array.length, 0)
  assert.ok(box.getAttribute('position').array instanceof Float32Array)
  assert.equal(box.getAttribute('position').count, vertexCount)
  assert.equal(box.index.count, indexCount)
  assert.equal(box.index.array.BYTES_PER_ELEMENT, 2)
  assert.equal(animated.getAttribute('position').array.length, 24 * 3, 'animated rigs keep their vertex data')
})

test('mergeStatic folds tint-only material duplicates into one plain Mesh with baked vertex colors', () => {
  const root = new Group()
  const tex = new Texture()
  const red = new MeshStandardMaterial({ map: tex, color: 0xff0000 })
  const blue = new MeshStandardMaterial({ map: tex, color: 0x0000ff })
  place(root, new BoxGeometry(1, 1, 1), red, 0, 0, 0)
  place(root, new BoxGeometry(2, 1, 1), blue, 5, 0, 0)
  const vis = batchStaticMap(root, { multiDraw: true, mergeStatic: true })
  assert.equal(root.children.length, 1)
  const [merged] = root.children
  assert.equal(merged.isBatchedMesh, undefined)
  assert.equal(merged.userData.staticMerged, true)
  assert.equal(merged.material.vertexColors, true)
  assert.equal(merged.material.color.getHex(), 0xffffff)
  const col = merged.geometry.getAttribute('color')
  assert.ok(col && col.count === 48)
  assert.ok(col.getX(0) > 0.9 && col.getZ(0) < 0.01, 'first mesh retains red tint')
  assert.ok(col.getX(24) < 0.01 && col.getZ(24) > 0.9, 'second mesh retains blue tint')
  assert.equal(vis.debug.merged, 1)
})

test('lone meshes join the nearest same-material bucket within range and distant ones stay alone', () => {
  const geometry = new BoxGeometry(), material = new MeshStandardMaterial()
  const at = (x, z = 0) => { const mesh = new Mesh(geometry, material); mesh.position.set(x, 0, z); mesh.updateMatrixWorld(true); return mesh }
  const near = [at(0), at(2)], far = [at(40), at(42)]
  const loneNear = at(10), loneFar = at(200)
  const folded = foldSingletonBuckets([near, [loneNear], far, [loneFar]], 30)
  assert.equal(folded.length, 3)
  assert.ok(folded.some(bucket => bucket.length === 3 && bucket.includes(loneNear) && bucket.includes(near[0])))
  assert.ok(folded.some(bucket => bucket.length === 1 && bucket[0] === loneFar))
  assert.ok(folded.some(bucket => bucket.length === 2 && bucket.includes(far[0])))
})

test('mergeStatic keeps a low-poly material in one map-wide draw and splits a dense one into cells', () => {
  const root = new Group()
  const small = new MeshStandardMaterial({ color: 0x808080 })
  const dense = new MeshStandardMaterial({ color: 0x404040, roughness: 0.3 })
  const smallGeometry = new BoxGeometry()
  const denseGeometry = new BoxGeometry(1, 1, 1, 20, 20, 20)
  for (const x of [0, 2, 100, 102, 200, 202]) {
    place(root, smallGeometry, small, x, 0, -10)
    place(root, denseGeometry, dense, x, 3, -10)
  }
  const visibility = batchStaticMap(root, { multiDraw: true, mergeStatic: true })
  const merged = root.children.filter(mesh => mesh.userData.staticMerged)
  assert.equal(merged.filter(mesh => mesh.material === small).length, 1, 'six low-poly boxes over three cells cost one draw')
  assert.equal(merged.filter(mesh => mesh.material === dense).length, 3, 'dense geometry keeps its cells for culling')
  assert.equal(visibility.debug.merged, 4)

  // The map-wide draw is still skipped when none of its parts is in the shot.
  const wide = merged.find(mesh => mesh.material === small)
  const camera = new PerspectiveCamera(60, 1, 0.1, 60)
  const seenFrom = x => {
    camera.position.set(x, 0, 0)
    camera.updateMatrixWorld()
    visibility.cull(new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)))
    const visible = wide.visible
    visibility.restore()
    return visible
  }
  assert.equal(seenFrom(100), true)
  assert.equal(seenFrom(50), false)
})

test('the frustum pass hides exactly the draws none of whose source bounds are in the shot', () => {
  const root = new Group()
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const meshes = []
  for (let i = 0; i < 300; i += 1) {
    const size = 0.5 + random() * (i % 10 === 0 ? 30 : 4)
    const mesh = place(root, new BoxGeometry(size, 1 + random() * 3, size), new MeshStandardMaterial({ roughness: i / 300 }),
      random() * 200 - 100, random() * 20, random() * 200 - 100)
    meshes.push(mesh)
  }
  // One low-poly material scattered over the whole map: a single draw with 24 source boxes.
  const shared = new MeshStandardMaterial({ color: 0x336699 })
  const scattered = []
  for (let i = 0; i < 24; i += 1) scattered.push(place(root, new BoxGeometry(), shared, random() * 200 - 100, random() * 20, random() * 200 - 100))
  const visibility = batchStaticMap(root, { multiDraw: true, mergeStatic: true })
  const wide = root.children.find(mesh => mesh.material === shared)
  const inShot = mesh => box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld).expandByScalar(0.01) && frustum.intersectsBox(box)
  const camera = new PerspectiveCamera(74, 1.5, 0.1, 50)
  const frustum = new Frustum()
  const box = new Box3()
  const wideSeen = new Set()
  for (let view = 0; view < 40; view += 1) {
    camera.position.set(random() * 160 - 80, random() * 10, random() * 160 - 80)
    camera.rotation.set(random() - 0.5, random() * Math.PI * 2, 0, 'YXZ')
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    visibility.cull(frustum, camera.position)
    for (const mesh of meshes) assert.equal(mesh.visible, inShot(mesh))
    assert.equal(wide.visible, scattered.some(inShot))
    wideSeen.add(wide.visible)
    visibility.restore()
  }
  assert.equal(wideSeen.size, 2, 'the scattered draw was both in and out of some shots')
})

test('material dedupe ignores non-rendered vmat metadata but keeps distinct CS2 surface features separate', () => {
  const root = new Group()
  const albedo = new Texture()
  const normal = new Texture()
  const a = new MeshStandardMaterial({ map: albedo, normalMap: normal, color: 0xffffff })
  a.userData.vmat = {
    Name: 'materials/de_train/wall_01.vmat',
    ShaderName: 'csgo_environment.vfx',
    FloatParams: { g_fTextureRoughnessContrast1: 1.2, g_flTexCoordRotation: 0 },
    VectorParams: { g_vAmbientOcclusionLevels1: [0, 0.5, 1], g_vTexCoordOffset: [0, 0] },
  }
  const b = new MeshStandardMaterial({ map: albedo, normalMap: normal, color: 0xd0d0c0 })
  b.userData.vmat = {
    Name: 'materials/de_train/wall_02.vmat',
    ShaderName: 'csgo_environment.vfx',
    FloatParams: { g_fTextureRoughnessContrast1: 1.2, g_flTexCoordRotation: 90 },
    VectorParams: { g_vAmbientOcclusionLevels1: [0, 0.5, 1], g_vTexCoordOffset: [0.5, 0.25] },
  }
  const c = new MeshStandardMaterial({ map: albedo, normalMap: normal, color: 0xffffff })
  c.userData.vmat = {
    Name: 'materials/de_train/wall_03.vmat',
    ShaderName: 'csgo_environment.vfx',
    FloatParams: { g_fTextureRoughnessContrast1: 2.0 },
    VectorParams: { g_vAmbientOcclusionLevels1: [0, 0.5, 1] },
  }
  place(root, new BoxGeometry(1, 1, 1), a, 0, 0, 0)
  place(root, new BoxGeometry(1, 1, 1), b, 2, 0, 0)
  place(root, new BoxGeometry(1, 1, 1), c, 4, 0, 0)
  batchStaticMap(root, { multiDraw: true, mergeStatic: true })
  const meshes = []
  root.traverse(node => { if (node.isMesh) meshes.push(node) })
  assert.equal(meshes.length, 2, 'a and b merge via tint folding while c keeps its distinct roughness contrast')
})
