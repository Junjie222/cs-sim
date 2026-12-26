import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, BoxGeometry, BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three'
import { breakEvent, breakImpacts } from '../src/break-fx.mjs'
import { collectPieces, cutGeometry, mergedPieces, takePieces } from '../src/map-breakables.mjs'
import { planWorldBatches, attributeView, createScratch, writeIndices } from '../src/map-batches.mjs'
import { attachMapProps, createMapProps, prepareMapProps } from '../src/map-props.mjs'
import { createPracticeRange, equipWeapon, placePracticeBot, stepPracticeRange } from '../src/match.mjs'
import { createPlayer, stepPlayer, stepThrownGrenade } from '../src/movement.mjs'
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs'
import { createLiveUtility } from '../src/utility-live.mjs'
import { createWorldCueReader } from '../src/world-sound-cues.mjs'

const scene = 'b'.repeat(64), sha = digit => digit.repeat(64)
const floor = { x: 0, y: -0.1, z: 0, w: 40, h: 0.2, d: 40 }
const row = (id, digit, [x0, y0, z0, x1, y1, z1], rest = {}) => ({ id, kind: 'break', hp: 1, meshSha256: sha(digit),
  base: { p: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], q: [0, 0, 0, 1], s: [1, 1, 1] },
  bounds: { min: [(x0 - x1) / 2, (y0 - y1) / 2, (z0 - z1) / 2], max: [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2] },
  parts: [], solids: [[x0, y0, z0, x1, y1, z1]], ...rest })

/** A corridor along z shut by a vent (a brush and a model tied to it), then a wall mesh with a pane cut from its middle, then a pot. */
async function room(change = props => props) {
  const geometry = new Group()
  const wall = new Mesh(new PlaneGeometry(6, 3, 3, 1), new MeshBasicMaterial())
  wall.name = 'wall'; wall.position.set(0, 1.5, -2)
  const cover = new Mesh(new BoxGeometry(1.2, 2.4, 0.05), wall.material)
  cover.name = 'cover'; cover.position.set(0, 1.2, 0)
  const pot = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), wall.material)
  pot.name = 'pot'; pot.position.set(4, 0.15, 0)
  const hull = new Mesh(new BoxGeometry(6, 3, 0.05), wall.material)
  hull.name = 'collision_prop'; hull.userData.collision = 'only'
  geometry.add(wall, cover, pot, hull)
  const props = change([
    row('brush-1', '1', [-0.6, 0, -0.03, 0.6, 2.4, 0.03], { breaks: ['prop-1'], surface: 'metal', sound: 'Breakable.MatMetal' }),
    row('prop-1', '2', [-0.55, 0, -0.02, 0.55, 2.4, 0.02], { breaks: ['brush-1'], parts: [{ node: 1, name: 'cover' }, { node: 3, name: 'collision_prop' }] }),
    row('pane', '3', [-1, 0, -2.02, 1, 3, -1.98], { hp: 60, damage: [0.5, 1, 1], surface: 'glass', parts: [{ node: 0, name: 'wall', triangles: [[2, 2]] }] }),
    row('pot', '4', [3.85, 0, -0.15, 4.15, 0.3, 0.15], { hp: 20, debris: true, parts: [{ node: 2, name: 'pot' }] }),
  ])
  const file = new File([JSON.stringify({ schema: 'valorant-source-map-props-1', codename: 'csgo_test', scene, assets: [], props })], 'props.json')
  const prepared = await prepareMapProps([file], 'csgo_test', scene, geometry)
  const map = { id: 'local-csgo-mirage', nearbySolids: () => [floor] }
  if (prepared) {
    geometry.userData.mapPieces = collectPieces(geometry)
    attachMapProps(map, geometry, prepared)
  }
  return { geometry, prepared, map, props: map.mapProps }
}
const near = map => map.nearbySolids(0, 0, 10, -1, 4).filter(solid => solid.propId)
const pose = { x: 0, y: 0, z: 3, yaw: 0, pitch: 0 }
/** One shot (or knife swing) of a player at `from`, on a range that may have bots. */
function fire(map, from = pose, { range = createPracticeRange(map), weapon } = {}) {
  if (weapon !== undefined) equipWeapon(range, weapon)
  for (let tick = 0; tick < 256; tick += 1) {
    stepPracticeRange(range, from, { fire: tick === 128, firePressed: tick === 128 }, false, { playerInvulnerable: true })
    if (range.shot) return range
  }
  throw new Error('no shot')
}

test('a map scene gives up the pieces of what breaks and keeps the rest', async () => {
  const { geometry, prepared } = await room()
  const drawn = geometry.children.filter(node => node.isMesh)
  assert.deepEqual(drawn.map(node => [node.name, node.userData.mapProp, node.geometry.index.count / 3]),
    [['wall', undefined, 4], ['cover', 'prop-1', 12], ['pot', 'pot', 12], ['wall', 'pane', 2]])
  assert.match(prepared.staticExclusions[0], /^parts [a-f0-9]{64}$/)
  const pane = drawn[3]
  assert.equal(pane.geometry.getAttribute('position').count, 4)
  pane.geometry.computeBoundingBox()
  assert.ok(Math.abs(pane.geometry.boundingBox.max.x - 1) < 1e-6 && Math.abs(pane.geometry.boundingBox.min.x + 1) < 1e-6)
})

test('data that does not fit the scene leaves the scene as it is and the map without breakables', async t => {
  t.mock.method(console, 'warn', () => {})
  for (const parts of [[{ node: 1, name: 'other' }], [{ node: 0, name: 'wall', triangles: [[5, 2]] }], [{ node: 9, name: 'wall' }]]) {
    const { geometry, prepared } = await room(props => [...props.slice(0, 3), { ...props[3], parts }])
    assert.equal(prepared, undefined)
    assert.equal(geometry.children.length, 4)
    assert.ok(geometry.children.every(node => !node.userData.mapProp))
    assert.equal(geometry.children[0].geometry.index.count, 18)
  }
  assert.equal((await room(props => [{ ...props[0], solids: [] }])).prepared, undefined)
})

test('models that a pack has turned the wrong way are put right, drawn and solid, also on a map where nothing breaks', async t => {
  t.mock.method(console, 'warn', () => {})
  const half = Math.SQRT1_2, pose = { node: 0, name: 'cone', p: [1, 2, 3], q: [0, half, 0, half] }
  const load = async (poses, props = []) => {
    const geometry = new Group(), cone = new Mesh(new BoxGeometry(4, 1, 1), new MeshBasicMaterial())
    cone.name = 'cone'
    geometry.add(cone)
    const file = new File([JSON.stringify({ schema: 'valorant-source-map-props-1', codename: 'csgo_test', scene, assets: [], props, poses })], 'props.json')
    return { cone, prepared: await prepareMapProps([file], 'csgo_test', scene, geometry), geometry }
  }
  const { cone, prepared, geometry } = await load([pose])
  const box = new Box3().setFromObject(cone, true)
  assert.deepEqual([box.min, box.max].map(at => at.toArray().map(n => Math.round(n * 100) / 100)), [[0.5, 1.5, 1], [1.5, 2.5, 5]])
  assert.match(prepared.staticExclusions[0], /^parts /)
  const map = { nearbySolids: () => [floor] }
  attachMapProps(map, geometry, prepared)
  assert.equal(map.mapProps, undefined)
  for (const bad of [{ ...pose, name: 'cube' }, { ...pose, node: 4 }, { ...pose, q: [0, 0, 0, 0] }, { ...pose, p: [0, NaN, 0] }]) {
    const { cone: left, prepared: none } = await load([pose, bad])
    assert.equal(none, undefined)
    assert.deepEqual(left.position.toArray(), [0, 0, 0])
  }
})

test('a rifle shot opens a vent: brush and model go together, a player walks through, and a new round shuts it', async () => {
  const { map, props } = await room()
  const walk = () => {
    const player = createPlayer({ x: 0, y: 0, z: 1 })
    for (let tick = 0; tick < 128; tick += 1) stepPlayer(player, { forward: 1, yaw: 0 }, map.nearbySolids(player.x, player.z, 1, player.y - 1, player.y + 3))
    return player.z
  }
  assert.ok(walk() > 0.3)
  assert.deepEqual(props.snapshot(), [], 'whole breakables are not told of')
  fire(map)
  assert.ok(near(map).every(({ propId }) => propId === 'pane'))
  assert.deepEqual(props.snapshot().map(({ id, visible }) => [id, visible]), [['brush-1', false], ['prop-1', false]])
  assert.deepEqual(props.takeBroken().map(({ def }) => def.id), ['brush-1', 'prop-1'])
  assert.equal(props.takeBroken().length, 0)
  assert.ok(walk() < -1)
  props.reset()
  assert.ok(walk() > 0.3)
  assert.ok(props.snapshot().every(({ visible }) => visible))
  assert.deepEqual(props.standing(), [[], []], 'the bots keep the ways they have')
})

test('bullets go on through what they break, with the share of damage the material takes', async () => {
  const { map, props } = await room()
  const range = createPracticeRange(map)
  let shots = 0
  while (near(map).some(({ propId }) => propId === 'pane') && shots < 20) { fire(map, pose, { range }); shots += 1 }
  // 60 health, bullets do half of an AK-47's 36: the first shot already reaches it through the thin vent cover.
  assert.ok(shots >= 4 && shots <= 6, `${shots} shots`)
})

test('a shot that hits somebody behind a cover still breaks the cover, and no damage breaks nothing', async () => {
  const { map, props } = await room()
  const range = createPracticeRange(map)
  placePracticeBot(range, { x: 0, y: 0, z: -1 })
  fire(map, pose, { range })
  assert.equal(range.shotTrace.hit, true)
  assert.equal(props.snapshot().find(({ id }) => id === 'prop-1')?.visible, false)
  props.reset()
  props.strike(props.owner({ propId: 'brush-1' }), 0)
  assert.equal(near(map).length, 3)
})

test('a knife breaks what is in its reach and nothing past it', async () => {
  const { map, props } = await room()
  const slot = createPracticeRange(map).meleeWeapon
  fire(map, { ...pose, z: 3 }, { weapon: slot })
  assert.equal(props.snapshot().length, 0)
  fire(map, { ...pose, z: 0.8 }, { weapon: slot })
  assert.equal(props.snapshot().length, 2)
})

test('debris does not stop a player but takes bullets', async () => {
  const { map, props } = await room()
  assert.ok(!map.nearbySolids(4, 0, 1, -1, 2).some(({ propId }) => propId === 'pot'))
  fire(map, { x: 4, y: 0, z: 1.5, yaw: 0, pitch: -Math.atan2(1.62 - 0.15, 1.5) })
  assert.deepEqual(props.snapshot().map(({ id }) => id), ['pot'])
})

test('a grenade goes through a pane it can break, slower, and its preview flies the same way without breaking it', async () => {
  const flight = async (hp, breaks) => {
    const { map, props } = await room(rows => [{ ...rows[2], hp, damage: undefined, solids: [[-3, 0, -2.02, 3, 3, -1.98]] }])
    const grenade = { x: 0, y: 1.5, z: 0, vx: 0, vy: 2, vz: -12, radius: 0.05, fuse: 5 }
    for (let tick = 0; tick < 40; tick += 1) stepThrownGrenade(grenade, map, { breaks })
    return { grenade, whole: props.snapshot().length === 0 }
  }
  const thrown = await flight(1, true), preview = await flight(1, false), solid = await flight(60, true)
  assert.equal(thrown.whole, false)
  assert.ok(thrown.grenade.z < -2.1, `z ${thrown.grenade.z}`)
  assert.equal(preview.whole, true)
  assert.ok(Math.abs(preview.grenade.z - thrown.grenade.z) < 1e-9)
  assert.equal(solid.whole, true)
  assert.ok(solid.grenade.z > -2)
})

test('an HE grenade breaks what it reaches in the open and not what a wall hides', async () => {
  const { map, props } = await room(rows => [...rows.slice(0, 2), { ...rows[2], hp: 60 }, { ...rows[3], solids: [[3.85, 0, 8, 4.15, 0.3, 8.3]], hp: 1 }])
  const wall = { x: 4, y: 1.5, z: 7, w: 6, h: 3, d: 0.4 }, bare = map.nearbySolids
  map.nearbySolids = (...query) => [...bare(...query), wall]
  const range = createPracticeRange(map), utility = createLiveUtility(), grenades = []
  utility.enter(map, range, 0, grenades)
  utility.throw(grenades, 37, { player: { x: 0, y: 0, z: 2, vx: 0, vy: 0, vz: 0 }, eyeY: 0.6, aim: { yaw: 0, pitch: -1.4 }, strength: 0 })
  for (let seconds = 1 / 128; seconds < 4; seconds += 1 / 128) {
    utility.enter(map, range, seconds, grenades)
    for (const grenade of grenades) stepThrownGrenade(grenade, map, { breaks: true })
    utility.step({ grenades, seconds })
  }
  assert.deepEqual(props.takeBroken().map(({ def }) => def.id).sort(), ['brush-1', 'prop-1'], 'the pane stands behind the vent, the pot behind the wall')
})

test('a recording keeps only what broke, whole until its tick, and a take without breakables shows all of them', async () => {
  const { map, props } = await room()
  const recorder = createRecorder({ mapId: 'local-csgo-mirage', sceneSha256: scene, tickRate: 128, readMapProps: props.snapshot })
  const player = createPlayer(pose)
  for (let tick = 0; tick <= 100; tick += 1) {
    if (tick === 60) fire(map)
    recorder.capture(player)
  }
  const take = parseReplay(JSON.stringify(recorder.finish()), ['local-csgo-mirage'])
  assert.deepEqual(take.mapProps.map(({ id, keys }) => [id, keys.length <= 4]), [['brush-1', true], ['prop-1', true]])
  const at = tick => sampleReplay(take, tick / 128).mapProps.map(({ visible }) => visible)
  assert.deepEqual([at(0), at(59), at(60), at(100), at(10)], [[true, true], [true, true], [false, false], [false, false], [true, true]])
  assert.equal(props.show(sampleReplay(take, 80 / 128).mapProps), true)
  assert.equal(props.show([]), true, 'an old take: everything stands')
  assert.equal(props.show([]), false)
  assert.equal(props.show(), true, 'back in the game it is as broken as it was')
})

test('a merged mesh empties and refills the triangles of one prop', () => {
  const plane = new PlaneGeometry(1, 1), sources = [{ geometry: plane, userData: {} }, { geometry: plane, userData: { mapProp: 'pane' } }, { geometry: plane, userData: {} }]
  const merged = new Mesh(plane.clone())
  const whole = [...plane.index.array, ...[...plane.index.array].map(i => i + 4), ...[...plane.index.array].map(i => i + 8)]
  merged.geometry.setIndex(new BufferAttribute(new Uint16Array(whole), 1))
  const [[id, show]] = mergedPieces(merged, sources)
  assert.equal(id, 'pane')
  show(false)
  assert.deepEqual([...merged.geometry.index.array], [...whole.slice(0, 6), 0, 0, 0, 0, 0, 0, ...whole.slice(12)])
  assert.deepEqual(merged.geometry.index.updateRanges, [{ start: 6, count: 6 }])
  show(true)
  assert.deepEqual([...merged.geometry.index.array], whole)
  assert.deepEqual(mergedPieces(merged, [sources[0]]), [])
})

test('a world batch knows where every triangle of a prop went', () => {
  const partOf = (geometry, prop) => ({ key: 'a', matrix: new Mesh().matrixWorld.elements.slice(), mirrored: false, castShadow: true, material: 0,
    position: attributeView(geometry.getAttribute('position')), normal: attributeView(geometry.getAttribute('normal')), uv: attributeView(geometry.getAttribute('uv')),
    index: geometry.index.array, indices: geometry.index.count, prop })
  // Wide enough to be spread over several cells of the batch.
  const [batch] = planWorldBatches([partOf(new BoxGeometry(2, 2, 2)), partOf(new PlaneGeometry(200, 3, 40, 1), 'pane'), partOf(new BoxGeometry(1, 1, 1))])
  const scratch = createScratch(4096), indices = new Uint32Array(batch.indices)
  let first = 0
  for (const part of batch.parts) { writeIndices(part, batch, first, scratch, indices); part.from = first; first += part.used }
  const pane = batch.parts.find(part => part.prop), inside = new Set()
  assert.ok(pane.runs.length > 1)
  assert.equal(pane.runs.reduce((sum, { count }) => sum + count, 0), pane.indices)
  for (const { start, count } of pane.runs) for (let i = start; i < start + count; i += 1) inside.add(i)
  indices.forEach((vertex, i) => assert.equal(inside.has(i), vertex >= pane.from && vertex < pane.from + pane.used))
  assert.ok(batch.parts.filter(part => !part.prop).every(part => !part.runs))
})

test('cutting keeps every attribute of the picked triangles', () => {
  const box = new BoxGeometry(1, 2, 3), cut = cutGeometry(box, [[4, 2], [8, 1]])
  assert.equal(cut.index.count, 9)
  for (const name of ['position', 'normal', 'uv']) {
    for (let i = 0; i < 9; i += 1) {
      const from = box.index.getX(i < 6 ? 12 + i : 24 + i - 6)
      for (const axis of ['getX', 'getY']) assert.equal(cut.getAttribute(name)[axis](cut.index.getX(i)), box.getAttribute(name)[axis](from))
    }
  }
  assert.throws(() => takePieces(new Group(), [{ id: 'x', parts: [{ node: 0, name: 'a' }] }]), /The map has no a/)
})

test('what broke is told once, seen as bits of its material and heard as the game has it', async () => {
  const { map, props } = await room()
  fire(map)
  const [brush, model] = props.takeBroken().map(breakEvent)
  assert.equal(brush.type, 'break')
  assert.deepEqual([brush.data.sound, brush.data.surface, brush.data.size], ['Breakable.MatMetal', 'metal', undefined], 'the brush is not drawn')
  assert.equal(model, null, 'its model has neither material nor sound of its own here')
  assert.deepEqual(breakImpacts(brush), [])
  const bits = breakImpacts(breakEvent({ def: { ...row('w', '5', [0, 0, 0, 1, 2, 0.02], { surface: 'glass' }), parts: [{}] }, pos: [0.5, 1, 0.01], size: [1, 2, 0.02] }))
  assert.ok(bits.length >= 4 && bits.length <= 16)
  assert.ok(bits.every(({ surface, normal, pos }) => surface === 'glass' && Math.abs(normal[2]) === 1 && pos[0] > 0 && pos[0] < 1 && pos[1] > 0 && pos[1] < 2))
  const cues = createWorldCueReader()
  assert.equal(cues.read([{ type: 'break', pos: brush.pos, data: brush.data }], 1)[0].name, 'Breakable.MatMetal')
})

test('the bits of a turned vent cover stay on the cover, so its marks go with it', () => {
  // Mirage's cover in the Window room: thin along x in its model, a quarter turn in the map.
  const id = 'turned-vent', meshSha256 = 'c'.repeat(64)
  const definition = { id, meshSha256, kind: 'break', hp: 1, surface: 'metal', sound: 'Breakable.MatMetal',
    base: { p: [-24.7, -3.3, -33.9], q: [0, -Math.SQRT1_2, 0, Math.SQRT1_2], s: [1, 1, 1] },
    bounds: { min: [-0.06, -0.95, -0.98], max: [0.06, 0.95, 0.98] } }
  const props = createMapProps([definition], new Map([[meshSha256, new Group()]]), () => [])
  const [struck] = props.along([-24.7, -3.3, -30], [0, 0, -1], 10)
  assert.ok(props.strike(struck.row, 50))
  const bits = breakImpacts(breakEvent(props.takeBroken()[0]))
  assert.ok(bits.length > 4)
  for (const { pos, normal } of bits) {
    assert.ok(Math.abs(pos[2] + 33.9) < 0.07, `beside the cover at ${pos}`)
    assert.equal(Math.abs(normal[2]), 1)
    assert.equal(props.markedAt(pos), struck.row)
  }
})
