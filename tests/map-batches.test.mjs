import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { attributeView, batchableMesh, createScratch, mergeRanges, normalMatrixOf, planWorldBatches, sortNearest, worldRenderingProblem, writeIndices, writeVertices } from '../src/map-batches.mjs'

function partOf(geometry, { key = 'a', matrix = new THREE.Matrix4(), castShadow = true, ...rest } = {}) {
  return { key, matrix: matrix.elements.slice(), mirrored: matrix.determinant() < 0, castShadow, material: 3, position: attributeView(geometry.getAttribute('position')), normal: attributeView(geometry.getAttribute('normal')),
    uv: attributeView(geometry.getAttribute('uv')), index: geometry.index?.array, indices: geometry.index ? geometry.index.count : geometry.getAttribute('position').count, ...rest }
}
function build(batch) {
  const scratch = createScratch(Math.max(...batch.parts.map(part => part.position.count))), indices = new Uint32Array(batch.indices).fill(0xffffffff), n = batch.vertices
  const stage = { position: new Float32Array(n * 3), normal: new Int8Array(n * 4), uv: new Float32Array(n * 2), worldId: new Uint16Array(n * 2), worldLight: new Float32Array(n * 2), worldPaint: new Uint8Array(n * 4), worldColor: new Uint8Array(n * 4) }
  let first = 0
  for (const part of batch.parts) { writeVertices(part, writeIndices(part, batch, first, scratch, indices), 0, part.used, stage, first); first += part.used }
  return { indices, stage }
}
const corner = (stage, v) => [0, 1, 2].map(i => Math.round(stage.position[v * 3 + i] * 100) / 100)
/** The triangles as sorted text, each with its winding kept. */
const triangles = (count, at) => Array.from({ length: count / 3 }, (_, t) => {
  const three = [0, 1, 2].map(i => at(t * 3 + i).join(',')), low = three.indexOf([...three].sort()[0])
  return [...three.slice(low), ...three.slice(0, low)].join(' ')
}).sort()
const sourceTriangles = (geometry, matrix) => triangles(geometry.index.count, i => new THREE.Vector3().fromBufferAttribute(geometry.getAttribute('position'), geometry.index.getX(i)).applyMatrix4(matrix).toArray().map(value => Math.round(Math.fround(value) * 100) / 100))

test('every triangle lands in the range of its cell, once, in world space', () => {
  const plane = new THREE.PlaneGeometry(100, 40, 25, 10), moved = new THREE.Matrix4().makeTranslation(500, 3, -200).multiply(new THREE.Matrix4().makeRotationY(1))
  const box = new THREE.BoxGeometry(2, 2, 2)
  const plans = planWorldBatches([partOf(plane, { matrix: moved }), partOf(box), partOf(box, { key: 'b' })])
  assert.deepEqual(plans.map(plan => plan.id), ['a', 'b'])
  const [batch] = plans, { indices, stage } = build(batch)
  assert.deepEqual(triangles(indices.length, i => corner(stage, indices[i])), [...sourceTriangles(plane, moved), ...sourceTriangles(box, new THREE.Matrix4())].sort())
  assert.ok(batch.ranges.length > 6)
  let next = 0
  for (const range of batch.ranges) {
    assert.equal(range.start, next); next += range.count
    for (let i = range.start; i < range.start + range.count; i += 1) corner(stage, indices[i]).forEach((value, axis) => assert.ok(value >= range.box[axis] - 0.01 && value <= range.box[axis + 3] + 0.01))
  }
  assert.equal(next, batch.indices)
})

test('wide open ground with few triangles is cut into few ranges', () => {
  const flat = new THREE.Matrix4().makeRotationX(-Math.PI / 2), ground = new THREE.PlaneGeometry(1600, 1600, 250, 250), floor = new THREE.PlaneGeometry(96, 96, 300, 300)
  const [batch] = planWorldBatches([partOf(ground, { matrix: flat })])
  assert.ok(batch.ranges.length <= 600, `${batch.ranges.length} ranges for ${batch.indices / 3} triangles`)
  assert.ok(batch.ranges.length > 100, 'most of it is still left out when it is not in sight')
  const { indices, stage } = build(batch)
  assert.deepEqual(triangles(indices.length, i => corner(stage, indices[i])), sourceTriangles(ground, flat))
  let next = 0
  for (const range of batch.ranges) {
    assert.equal(range.start, next); next += range.count
    for (let i = range.start; i < range.start + range.count; i += 1) corner(stage, indices[i]).forEach((value, axis) => assert.ok(value >= range.box[axis] - 0.01 && value <= range.box[axis + 3] + 0.01))
  }
  assert.equal(next, batch.indices)
  // A piece that is full of triangles keeps its cell, also next to thin ground.
  const mixed = planWorldBatches([partOf(floor, { matrix: flat }), partOf(ground, { matrix: flat })])[0]
  const full = mixed.ranges.filter(range => range.count > 512 * 3)
  assert.ok(full.length >= 25 && full.every(({ box }) => box[3] - box[0] < 34 && box[5] - box[2] < 34))
})

test('shadow casters are one run at the front, and unused vertices are dropped', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1), far = new THREE.Matrix4().makeTranslation(66, 3, 6)
  geometry.setIndex([...geometry.index.array].slice(0, 6))
  const [batch] = planWorldBatches([partOf(geometry, { castShadow: false, matrix: new THREE.Matrix4().makeTranslation(6, 3, 6) }), partOf(geometry, { matrix: far })])
  assert.deepEqual(batch.ranges.map(range => range.castShadow), [true, false])
  assert.equal(batch.casters, 6); assert.equal(batch.vertices, 8)
  assert.ok(batch.ranges[0].box[0] > 50)
})

test('a mirrored placement keeps its faces and normals pointing outwards', () => {
  const box = new THREE.BoxGeometry(2, 4, 6), matrix = new THREE.Matrix4().makeScale(-1, 2, 1)
  const [batch] = planWorldBatches([partOf(box, { matrix })]), { indices, stage } = build(batch)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), normal = new THREE.Vector3()
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(stage.position, indices[i] * 3); b.fromArray(stage.position, indices[i + 1] * 3); c.fromArray(stage.position, indices[i + 2] * 3)
    normal.fromArray(stage.normal, indices[i] * 4)
    const face = b.clone().sub(a).cross(c.clone().sub(a))
    assert.ok(face.dot(a) > 0, 'faces point away from the centre')
    assert.ok(face.normalize().dot(normal.normalize()) > 0.99)
  }
  const m = normalMatrixOf(new THREE.Matrix4().makeScale(2, 1, 4).elements), expected = new THREE.Matrix3().getNormalMatrix(new THREE.Matrix4().makeScale(2, 1, 4)).elements
  m.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-9))
})

test('material number, lightmap UV, paint, tint and trim scale reach the vertices', () => {
  const geometry = new THREE.PlaneGeometry(1, 1), light = new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Uint16Array([0, 0, 65535, 0, 0, 65535, 65535, 65535]), 2), 2, 0, true)
  const paint = { array: new Uint8Array([10, 20, 30, 40, 10, 20, 30, 40, 10, 20, 30, 40, 10, 20, 30, 40]), stride: 4, offset: 0, size: 4, count: 4, scale: 1 / 255 }
  const [batch] = planWorldBatches([partOf(geometry, { light: attributeView(light), paint, castShadow: false, depthBias: true, uvScale: [3, 1] }), partOf(geometry, { material: 9 })])
  const { stage } = build(batch), at = 0
  assert.deepEqual([stage.worldId[at], stage.worldId[at + 1], stage.worldId[8], stage.worldId[9]], [3, 2, 9, 1])
  assert.equal(Math.max(...stage.uv.slice(0, 8)), 3)
  assert.equal(Math.max(...stage.worldLight.slice(0, 8)), 1)
  assert.deepEqual([...stage.worldPaint.slice(0, 4)], [10, 20, 30, 40])
  assert.deepEqual([...stage.worldPaint.slice(16, 20)], [0, 0, 0, 255], 'without paint only the first layer shows, as in the old shader')
  assert.deepEqual([...stage.worldColor.slice(0, 4)], [255, 255, 255, 255])
})

test('visible neighbours are drawn in one run', () => {
  const ranges = [3, 6, 9, 3].map((count, i, all) => ({ start: all.slice(0, i).reduce((sum, value) => sum + value, 0), count }))
  const starts = new Int32Array(4), counts = new Int32Array(4)
  assert.equal(mergeRanges(ranges, (_, i) => i !== 2, starts, counts), 2)
  assert.deepEqual([...starts.slice(0, 2), ...counts.slice(0, 2)], [0, 18, 9, 3])
  assert.equal(mergeRanges(ranges, () => false, starts, counts), 0)
  assert.equal(mergeRanges(ranges, () => true, starts, counts, [2, 3, 0, 1]), 2, 'neighbours still join in another order')
  assert.deepEqual([starts[0], starts[1]], [ranges[2].start, ranges[0].start])
})

test('only plain meshes are batched, and only with WebGL 2', () => {
  const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  assert.equal(batchableMesh(mesh()), true)
  const uvless = mesh(); uvless.geometry.deleteAttribute('uv')
  const parent = mesh(); parent.add(new THREE.Object3D())
  const custom = mesh(); custom.onBeforeRender = () => {}
  for (const node of [uvless, parent, custom, new THREE.InstancedMesh(new THREE.BoxGeometry(), undefined, 2), new THREE.Group(), undefined]) assert.equal(batchableMesh(node), false)
  assert.equal(worldRenderingProblem({ getContext: () => ({}) }), 'no WebGL 2')
})

test('the pieces of a batch are drawn from near to far', () => {
  const box = x => new THREE.Box3(new THREE.Vector3(x, 0, 0), new THREE.Vector3(x + 10, 1, 1)), boxes = [box(100), box(0), box(50), box(-200)]
  const order = [0, 1, 2, 3], keys = new Float64Array(4)
  sortNearest(order, keys, boxes, new THREE.Vector3(5, 0, 0))
  assert.deepEqual(order, [1, 2, 0, 3])
  assert.equal(keys[1], 0, 'the eye stands in this one')
  // A piece out of sight keeps its last distance until it is seen again.
  sortNearest(order, keys, boxes, new THREE.Vector3(-190, 0, 0), (_, i) => i !== 3)
  assert.deepEqual(order, [1, 3, 2, 0])
  sortNearest(order, keys, boxes, new THREE.Vector3(-190, 0, 0))
  assert.deepEqual(order, [3, 1, 2, 0])
})
