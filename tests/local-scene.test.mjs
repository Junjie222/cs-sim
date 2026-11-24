import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three'
import { createLocalWorld, createLocalWorldFromModel, loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, parseLocalScene, validateLocalGlb } from '../src/local-scene.mjs'

const floor = { x: 0, y: -1, z: 0, w: 20, h: 2, d: 20 }

test('prepared Haven sun uses the scene axes and authored color', async () => {
  const fixture = { Type: 'DirectionalLightComponent',
    Outer: { ObjectName: "DirectionalLight'Triad_Lighting:PersistentLevel.LightSource'" },
    Properties: { RelativeRotation: { Pitch: -30, Yaw: -90 }, LightColor: { R: 255, G: 240, B: 216 } } }
  const { toLight, color } = await loadHavenSun(new Blob([JSON.stringify(fixture)]))
  assert.ok(Math.abs(toLight.x) < 1e-10)
  assert.ok(Math.abs(toLight.y - 0.5) < 1e-10)
  assert.ok(Math.abs(toLight.z - Math.sqrt(3) / 2) < 1e-10)
  assert.equal(color.getHexString(), 'fff0d8')
  fixture.Properties.RelativeRotation.Pitch = 30
  assert.equal(await loadHavenSun(new Blob([JSON.stringify(fixture)])), undefined)
})

function scene(overrides = {}) {
  return JSON.stringify({
    version: 1,
    id: 'workshop-1',
    name: 'Workshop',
    spawn: { x: 0, y: 0, z: 4 },
    solids: [floor],
    ...overrides,
  })
}

function glb(document, binary = null) {
  const json = Buffer.from(JSON.stringify(document))
  const jsonSize = Math.ceil(json.length / 4) * 4
  const binarySize = binary ? Math.ceil(binary.length / 4) * 4 : 0
  const output = Buffer.alloc(20 + jsonSize + (binary ? 8 + binarySize : 0))
  output.write('glTF', 0)
  output.writeUInt32LE(2, 4)
  output.writeUInt32LE(output.length, 8)
  output.writeUInt32LE(jsonSize, 12)
  output.write('JSON', 16)
  output.fill(0x20, 20, 20 + jsonSize)
  json.copy(output, 20)
  if (binary) {
    output.writeUInt32LE(binarySize, 20 + jsonSize)
    output.write('BIN\0', 24 + jsonSize)
    binary.copy(output, 28 + jsonSize)
  }
  return output.buffer.slice(output.byteOffset, output.byteOffset + output.length)
}

function triangle(overrides = {}) {
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-2, 0, -2], max: [2, 0, 2] }],
    ...overrides,
  }
}

test('sidecar normalizes the local map and retains user spawn angles', () => {
  const map = parseLocalScene(scene({
    sky: '#416478',
    spawn: { x: 0, y: 0, z: 4, yaw: Math.PI, pitch: -0.2 },
    checkpoints: [{ id: 'ledge', name: 'Ledge', x: 1, y: 0, z: -3 }],
  }))
  assert.equal(map.kind, 'local')
  assert.equal(map.id, 'local-workshop-1')
  assert.equal(map.palette.sky, '#416478')
  assert.equal(map.spawn.yaw, Math.PI)
  assert.equal(map.spawn.pitch, -0.2)
  assert.deepEqual(map.solids, [floor])
  assert.deepEqual(map.checkpoints.map(point => point.id), ['spawn', 'ledge'])
})

test('sidecar rejects invalid geometry, embedded spawns and repeated checkpoint ids', () => {
  assert.throws(() => parseLocalScene(scene({ id: '../elsewhere' })), /id/)
  assert.throws(() => parseLocalScene(scene({ solids: [{ ...floor, w: -2 }] })), /width|w, h, and d/)
  assert.throws(() => parseLocalScene(scene({ spawn: { x: 0, y: -1, z: 4 } })), /intersects/)
  assert.throws(() => parseLocalScene(scene({ spawn: { x: 0, y: 1, z: 4 } })), /stand on/)
  assert.throws(() => parseLocalScene(scene({
    checkpoints: [{ id: 'spawn', name: 'Conflicting ID', x: 1, y: 0, z: 1 }],
  })), /duplicate|reserved/)
})

test('sidecar accepts correctly sized optional teams and rejects duplicate bot positions', () => {
  const sides = [
    [-3, -2, -1, 1].map(x => ({ x, y: 0, z: 5 })),
    [-3, -2, -1, 1, 2].map(x => ({ x, y: 0, z: -5, yaw: Math.PI })),
  ]
  const map = parseLocalScene(scene({ matchSpawns: sides }))
  assert.deepEqual(map.matchSpawns.map(side => side.length), [4, 5])
  sides[0][2] = { ...sides[0][0] }
  assert.throws(() => parseLocalScene(scene({ matchSpawns: sides })), /overlap/)
})

test('GLB validation blocks external resources and malformed headers and buffer bounds', () => {
  assert.throws(() => validateLocalGlb(new ArrayBuffer(20)), /GLB/)
  assert.throws(() => validateLocalGlb(glb(triangle({ buffers: [{ byteLength: 36, uri: '../mesh.bin' }] }))), /embedded/)
  assert.throws(() => validateLocalGlb(glb(triangle({ images: [{ uri: 'https://example.com/texture.png' }] }), Buffer.alloc(36))), /embedded/)
  assert.throws(() => validateLocalGlb(glb(triangle(), Buffer.alloc(8))), /BIN/)
  assert.throws(() => validateLocalGlb(glb(triangle({ nodes: [{ children: [0] }] }), Buffer.alloc(36))), /cycle/)
})

test('loads an actual self-contained triangle with shadows and offline lighting', async () => {
  const vertices = new Float32Array([-2, 0, -2, 2, 0, -2, 0, 0, 2])
  const world = await createLocalWorld(parseLocalScene(scene()), glb(triangle(), Buffer.from(vertices.buffer)))
  const meshes = []
  world.traverse(node => {
    if (node.isMesh) meshes.push(node)
  })
  assert.equal(meshes.length, 1)
  assert.equal(meshes[0].geometry.getAttribute('position').count, 3)
  assert.equal(meshes[0].receiveShadow, true)
  assert.ok(world.children.some(child => child.isDirectionalLight && child.castShadow))
})

function terrainFixture() {
  const model = new Group()
  const texture = name => Object.assign(new Texture(), { name })
  const terrain = new MeshStandardMaterial({
    name: 'Stone_M1_RoughStoneTilesGrassBlend_MI',
    map: texture('Grass_M0_Triad_DF'),
  })
  terrain.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Triad/WorldMaterials/Stone/M1/Stone_M1_RoughStoneTilesGrassBlend_MI.uasset'
  const tile = texture('Stone_M8_StoneTileWalkway_DF')
  const foliage = new MeshStandardMaterial({ name: 'Tree_1_M2_ConiferC_MI', map: texture('leaf'), alphaTest: 0.3333 })
  foliage.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Asset/WorldMaterials/Tree/M2/Tree_1_M2_ConiferC_MI.uasset'
  const ordinary = new MeshStandardMaterial({ name: foliage.name, map: foliage.map, alphaTest: foliage.alphaTest })
  for (const material of [terrain, foliage, ordinary, new MeshStandardMaterial({ map: tile })]) {
    model.add(new Mesh(new BoxGeometry(), material))
  }
  return { model, terrain, tile, foliage, ordinary }
}

test('Haven blends prepared underlay into grass coverage and lifts masked foliage without altering its cutoff', () => {
  const { model, terrain, tile, foliage, ordinary } = terrainFixture()
  const authoredStone = new Texture()
  const world = createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model, {
    castShadows: false,
    terrainBase: authoredStone,
  })
  const shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' }
  terrain.onBeforeCompile(shader)
  assert.equal(shader.uniforms.havenTerrainBase.value, authoredStone)
  assert.match(shader.fragmentShader, /sampledDiffuseColor\.a/)
  assert.equal(terrain.transparent, false)
  assert.equal(foliage.emissiveMap, foliage.map)
  assert.ok(foliage.emissiveIntensity > 0)
  assert.equal(foliage.alphaTest, 0.3333)
  assert.equal(ordinary.emissiveMap, null)
  assert.notEqual(terrain.map, tile)
  const directional = world.children.find(item => item.isDirectionalLight)
  assert.equal(directional.shadow.autoUpdate, false)
  assert.equal(directional.shadow.needsUpdate, true)
  assert.ok(model.children.every(item => item.castShadow && item.receiveShadow))
})

test('Haven terrain can use embedded stone when the prepared companion is absent', () => {
  const { model, terrain, tile } = terrainFixture()
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model)
  const shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' }
  terrain.onBeforeCompile(shader)
  assert.equal(shader.uniforms.havenTerrainBase.value, tile)
})

test('Haven grass uses recovered stone RGB when the fallback map has a source-color binding', () => {
  const { model, terrain } = terrainFixture()
  const material = model.children.at(-1).material
  material.name = 'Stone_M5_DirtBlend_MI'
  material.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Triad/WorldMaterials/Stone/M5/Stone_M5_DirtBlend_MI.uasset'
  material.userData.mvmBlendMode = 'BLEND_Opaque'
  const recovered = new Texture({ width: 512, height: 512 })
  const sourceColors = new Map([[material.name, { imageName: material.map.name, texture: recovered }]])
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model, { sourceColors })
  const shader = { uniforms: {}, fragmentShader: '#include <map_fragment>' }
  terrain.onBeforeCompile(shader)
  assert.equal(shader.uniforms.havenTerrainBase.value.source, recovered.source)
})

test('rejects malformed and oversized prepared terrain before decoding', async () => {
  await assert.rejects(loadHavenTerrainTexture(new Blob(['not a PNG'])), /invalid/i)
  const header = Buffer.from('89504e470d0a1a0a0000000d494844520000100100000001', 'hex')
  await assert.rejects(loadHavenTerrainTexture(new Blob([header])), /dimensions/)
})

test('matches recovered opaque colors by authored material and image without changing the GLB sampler', () => {
  const { model } = terrainFixture()
  const original = new Texture()
  original.name = 'Wood_M10_DF'
  original.channel = 1
  original.repeat.set(2, 3)
  original.flipY = false
  const material = new MeshStandardMaterial({ map: original, name: 'Wood_M10_WoodPlanks_MI' })
  const cutout = material.clone()
  cutout.alphaTest = 0.4
  const opaqueWithoutSource = material.clone()
  for (const current of [material, cutout]) {
    current.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Asset/WorldMaterials/Wood/M10/Wood_M10_WoodPlanks_MI.uasset'
    current.userData.mvmBlendMode = 'BLEND_Opaque'
  }
  for (const current of [material, cutout, opaqueWithoutSource]) model.add(new Mesh(new BoxGeometry(), current))

  const preferred = new Texture({ width: 512, height: 512 })
  const sourceColors = new Map([['Wood_M10_WoodPlanks_MI', { imageName: 'Wood_M10_DF', texture: preferred }]])
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model, { sourceColors })

  assert.equal(material.map.source, preferred.source)
  assert.equal(material.map.name, original.name)
  assert.equal(material.map.channel, 1)
  assert.deepEqual(material.map.repeat.toArray(), [2, 3])
  assert.equal(material.map.flipY, false)
  assert.equal(cutout.map, original)
  assert.equal(opaqueWithoutSource.map, original)
})

test('unrelated source packages do not become Haven opaque overrides', async () => {
  const payload = new File([JSON.stringify({ SceneSha256: '0'.repeat(64), Bindings: [] })], 'source-colour-bindings.json')
  Object.defineProperty(payload, 'webkitRelativePath', {
    value: 'packs/haven-20261023/maps/Triad/source-colour/source-colour-bindings.json',
  })
  assert.equal((await loadHavenSourceColors([payload])).size, 0)
})

test('Bind material polish replaces white sand-mask floor textures and tints with authored concrete and sand', () => {
  const model = new Group()
  const whiteMask = Object.assign(new Texture(), { name: 'Sand_M2_SandWhispyCurvesLow_DF' })
  const concreteTex = Object.assign(new Texture(), { name: 'Concrete_M2_LargeSquareTiles_DF' })
  const spawnFloor = new MeshStandardMaterial({ name: 'Concrete_M2_LargeSquareTilesC_MI', map: whiteMask, color: 0xffffff })
  const sandFloor = new MeshStandardMaterial({ name: 'Sand_M2_SandWhispyCurves_MI', map: whiteMask, color: 0xffffff })
  const refConcrete = new MeshStandardMaterial({ name: 'Concrete_Ref', map: concreteTex })
  for (const mat of [spawnFloor, sandFloor, refConcrete]) model.add(new Mesh(new BoxGeometry(), mat))

  createLocalWorldFromModel(parseLocalScene(scene({ id: 'bind' })), model)
  assert.equal(spawnFloor.map.name, 'Concrete_M2_LargeSquareTiles_DF')
  assert.ok(spawnFloor.color.r < 0.9 && spawnFloor.color.b < 0.7)
  assert.ok(sandFloor.color.r < 0.9 && sandFloor.color.g < 0.7 && sandFloor.color.b < 0.5)
})

test('Haven lighting stays at bright baseline and Haven brick materials are not darkened', () => {
  const model = new Group()
  const brickTex = Object.assign(new Texture(), { name: 'Brick_M10_LongBricks_DF' })
  const brickMat = new MeshStandardMaterial({ name: 'Brick_M0_LongBrickBlendPlasterRed_MI', map: brickTex, color: 0xffffff })
  model.add(new Mesh(new BoxGeometry(), brickMat))

  const world = createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model)
  const hemi = world.children.find(child => child.isHemisphereLight)
  const dir = world.children.find(child => child.isDirectionalLight)
  assert.equal(hemi.intensity, 1.75)
  assert.equal(dir.intensity, 2.1)
  assert.equal(brickMat.color.r, 1)
  assert.equal(brickMat.color.g, 1)
  assert.equal(brickMat.color.b, 1)
})

test('foliage white-mask leaves are tinted green and emissive preserves material color instead of blowing out to white', () => {
  const model = new Group()
  const leafMask = Object.assign(new Texture(), { name: 'Foliage_1_M0_VegetationLeaves_DF' })
  const bushMask = Object.assign(new Texture(), { name: 'Foliage_0_M0_SmallBush_DF' })
  const whiteLeaves = new MeshStandardMaterial({ name: 'Foliage_1_M0_VegetationLeaves_MI', map: leafMask, alphaTest: 0.33, color: 0xffffff })
  whiteLeaves.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Triad/Foliage/Foliage_1_M0_VegetationLeaves_MI.uasset'
  const greenBush = new MeshStandardMaterial({ name: 'Foliage_0_M0_SmallBush_MI', map: bushMask, alphaTest: 0.33, color: 0x244214 })
  greenBush.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Triad/Foliage/Foliage_0_M0_SmallBush_MI.uasset'
  model.add(new Mesh(new BoxGeometry(), whiteLeaves), new Mesh(new BoxGeometry(), greenBush))

  createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model)
  // White leaf mask must be tinted green (green channel > red and blue, never pure white)
  assert.ok(whiteLeaves.color.g > whiteLeaves.color.r && whiteLeaves.color.g > whiteLeaves.color.b)
  assert.ok(whiteLeaves.color.r < 0.7 && whiteLeaves.color.b < 0.5)
  // Emissive fill must copy the green tint rather than adding 0xffffff pure white!
  assert.ok(Math.abs(whiteLeaves.emissive.r - whiteLeaves.color.r) < 1e-6)
  assert.ok(Math.abs(greenBush.emissive.g - greenBush.color.g) < 1e-6)
  assert.ok(greenBush.emissive.r < 0.3 && greenBush.emissive.b < 0.2)
})
