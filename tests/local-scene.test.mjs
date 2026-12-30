import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, BufferAttribute, Color, CompressedTexture, DirectionalLight, Group, Mesh, MeshStandardMaterial, RGBA_S3TC_DXT5_Format, RepeatWrapping, Texture, Vector3 } from 'three'
import { BAKED_LIGHT_RANGE, createLocalWorld, createLocalWorldFromModel, fixCsEnvironmentVertexColors, flattenUnmappedMetal, hasValidLightmapUv, loadHavenFog, loadHavenSky, loadHavenSourceColors, loadHavenSun, loadHavenTerrainTexture, loadMapLocations, loadMapSites, parseLocalScene, setMirageColorGrade, shadeCsSurface, shadeCsWater, validateLocalGlb } from '../src/local-scene.mjs'

const floor = { x: 0, y: -1, z: 0, w: 20, h: 2, d: 20 }

test('prepared bomb sites use ordered native coordinates in metres', async () => {
  const a = { id: 'a', x: 60.79, y: 5, z: -69.27 }
  const b = { id: 'b', x: -29.42, y: -0.99, z: -76.17 }
  const sites = rows => new Blob([JSON.stringify({ sites: rows })])
  assert.deepEqual(await loadMapSites(sites([a, b])), [{ ...a, name: 'A Site' }, { ...b, name: 'B Site' }])
  for (const rows of [[b, a], [a, a], [a, { ...b, y: 10001 }], [a, { ...b, z: null }]]) {
    assert.equal(await loadMapSites(sites(rows)), undefined)
  }
})

test('training entrances work without bomb sites and are bound to their scene revision', async () => {
  const scene = 'a'.repeat(64)
  const anchor = { id: 'range', name: 'Range', x: 590.84, y: 13.54, z: -56.71 }
  const locations = checkpoints => new Blob([JSON.stringify({ scene, checkpoints })])
  assert.deepEqual(await loadMapLocations(locations([anchor]), scene), { checkpoints: [anchor] })
  for (const rows of [[anchor, anchor], [{ ...anchor, y: null }], [{ ...anchor, id: 'Range #1' }]]) {
    assert.deepEqual(await loadMapLocations(locations(rows), scene), {})
  }
  assert.deepEqual(await loadMapLocations(locations([anchor]), 'b'.repeat(64)), {})
})

test('reads lighting from a skirmish art sublevel for the matching map only', async () => {
  const light = new Blob([JSON.stringify({ Type: 'DirectionalLightComponent',
    Outer: { ObjectName: "DirectionalLight'Skirmish_A_Art_LightingA:PersistentLevel.Sun'" },
    Properties: { RelativeRotation: { Pitch: -30, Yaw: -90 }, LightColor: { R: 255, G: 240, B: 216 } } })])
  const fog = new Blob([JSON.stringify({ Type: 'ExponentialHeightFogComponent',
    Outer: { ObjectName: "ExponentialHeightFog'Skirmish_A_Art_LightingA:PersistentLevel.Fog'" },
    Properties: { FogDensity: 0.1, FogMaxOpacity: 0.5, StartDistance: 200, FogInscatteringLuminance: { Hex: '8090a0' } } })])
  assert.equal((await loadHavenSun(light, 'Skirmish_A')).color.getHexString(), 'fff0d8')
  assert.equal((await loadHavenFog(fog, 'Skirmish_A')).start, 2)
  assert.equal(await loadHavenSun(light, 'Skirmish_B'), undefined)
  assert.equal(await loadHavenFog(fog, 'Skirmish_B'), undefined)
})

test('prepared Haven sun uses the scene axes and authored color', async () => {
  const fixture = { Type: 'DirectionalLightComponent',
    Outer: { ObjectName: "DirectionalLight'Triad_Lighting:PersistentLevel.LightSource'" },
    Properties: { RelativeRotation: { Pitch: -30, Yaw: -90 }, LightColor: { R: 255, G: 240, B: 216 } } }
  const { toLight, color } = await loadHavenSun(new Blob([JSON.stringify(fixture)]))
  assert.ok(Math.abs(toLight.x) < 1e-10)
  assert.ok(Math.abs(toLight.y - 0.5) < 1e-10)
  assert.ok(Math.abs(toLight.z - Math.sqrt(3) / 2) < 1e-10)
  assert.equal(color.getHexString(), 'fff0d8')
  fixture.Properties.RelativeRotation.Yaw = -485
  const wrapped = await loadHavenSun(new Blob([JSON.stringify(fixture)]))
  fixture.Properties.RelativeRotation.Yaw = -125
  const unwrapped = await loadHavenSun(new Blob([JSON.stringify(fixture)]))
  assert.ok(wrapped.toLight.distanceTo(unwrapped.toLight) < 1e-10)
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

test('legacy Pearl placements batch when their glTF materials have no source metadata', () => {
  const model = new Group()
  const geometry = new BoxGeometry()
  const material = new MeshStandardMaterial()
  for (const x of [1, 3]) {
    const mesh = new Mesh(geometry, material)
    mesh.position.x = x
    mesh.userData.mvmSourceMap = 'ShooterGame/Content/Maps/Pitt/Pitt.umap'
    model.add(mesh)
  }
  const world = createLocalWorldFromModel(parseLocalScene(scene({ id: 'pearl' })), model)
  assert.equal(world.userData.staticScenery, true)
  assert.equal(model.children.length, 1)
  assert.equal(model.children[0].isInstancedMesh, true)
  assert.equal(model.children[0].count, 2)
  assert.equal(model.children[0].material, material)
})

test('lightmapped surfaces take baked sky light and the baked sun shadow; probe-lit props keep the shared material', () => {
  const model = new Group()
  const sun = new DirectionalLight(0xffffff, 2049)
  const geometry = new BoxGeometry()
  geometry.setAttribute('uv1', geometry.getAttribute('uv').clone())
  const shared = new MeshStandardMaterial()
  const baked = new Mesh(geometry, shared)
  const dynamic = new Mesh(new BoxGeometry(), shared)
  const irradiance = new Texture()
  model.add(sun, baked, dynamic)
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'mirage' })), model, { irradiance })
  assert.equal(sun.intensity, 4.1)
  assert.equal(baked.material.lightMap, irradiance)
  assert.equal(baked.material.isMeshStandardMaterial, true)
  // The atlas is stored relative to the sun, so the sky-to-sun balance follows the sun intensity.
  assert.equal(baked.material.lightMapIntensity, 4.1 * BAKED_LIGHT_RANGE)
  assert.equal(baked.receiveShadow, false)
  // A mesh without atlas coordinates keeps the unlit-by-atlas material it shared.
  assert.equal(dynamic.material, shared)
  assert.equal(dynamic.material.lightMap, null)
  assert.equal(dynamic.receiveShadow, true)

  // A sun exported without brightness takes the map's own, so the atlas is not scaled to black.
  const dark = new Group()
  const unlitSun = new DirectionalLight(0xffffff, 0)
  const surface = new Mesh(geometry, new MeshStandardMaterial())
  dark.add(unlitSun, surface)
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'train' })), dark, { irradiance })
  assert.equal(unlitSun.intensity, 1.9)
  assert.equal(surface.material.lightMapIntensity, 1.9 * BAKED_LIGHT_RANGE)

  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <lights_fragment_begin>\n#include <lights_fragment_maps>' }
  baked.material.onBeforeCompile(shader)
  assert.match(shader.fragmentShader, /float bakedSun = texture2D\( lightMap, vLightMapUv \)\.a;/)
  assert.match(shader.fragmentShader, /getDirectionalLightInfo\( directionalLight, directLight \);\s+directLight\.color \*= bakedSun;/)
  assert.match(shader.fragmentShader, /irradiance = lightMapIrradiance \* bakedTint;/)
  assert.equal(shader.uniforms.bakedTint.value, baked.material.userData.bakedTint)
  assert.doesNotMatch(shader.fragmentShader, /irradiance \+= lightMapIrradiance;/)
  assert.match(baked.material.customProgramCacheKey(), /:baked-lighting(:|$)/)
})

test('a CS map with a sky panorama draws it behind the world and fogs toward its horizon', () => {
  const model = new Group()
  model.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()))
  const panorama = new Texture()
  panorama.userData.horizon = new Color(0.8, 0.7, 0.6)
  const world = createLocalWorldFromModel(parseLocalScene(scene({ id: 'dust2' })), model, { skyPanorama: panorama })
  const skies = world.children.filter(node => node.name === 'Daylight sky')
  assert.equal(skies.length, 1, 'the panorama replaces the gradient dome')
  assert.equal(skies[0].material.map, panorama)
  assert.equal(skies[0].material.fog, false)
  assert.equal(skies[0].frustumCulled, false)
  // The editor's looks tint sky meshes through their material colour.
  assert.equal(skies[0].material.color.isColor, true)
  assert.ok(world.fog.color.equals(panorama.userData.horizon))
  const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <map_fragment>' }
  skies[0].material.onBeforeCompile(shader)
  assert.match(shader.vertexShader, /gl_Position\.z = gl_Position\.w;/)
  assert.match(shader.fragmentShader, /<map_fragment>\s+diffuseColor\.rgb \*= csEyeRatio;/, 'the sky follows the eye')
  assert.equal(shader.uniforms.csEyeRatio.value, 1)

  const plain = new Group()
  plain.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()))
  const gradient = createLocalWorldFromModel(parseLocalScene(scene({ id: 'dust2' })), plain)
  const dome = gradient.children.find(node => node.name === 'Daylight sky')
  assert.ok(dome.material.uniforms.horizonColor, 'without a panorama the gradient dome stays')
})

test('external map daylight keeps the imported direction and covers static geometry beyond spawn', () => {
  for (const id of ['mirage', 'nuke']) {
    const model = new Group()
    model.position.set(31, -14, 9)
    model.rotation.y = 0.4
    const sun = new DirectionalLight(0xffd8a0, 1600)
    sun.position.set(1, 2, 0)
    sun.target.position.set(3, -1, -1)
    const ground = new Mesh(new BoxGeometry(140, 1, 160), new MeshStandardMaterial())
    const overlayMaterial = new MeshStandardMaterial({ alphaTest: 0.5 })
    overlayMaterial.userData.vmat = { IntParams: { F_OVERLAY: 1 } }
    const overlay = new Mesh(new BoxGeometry(), overlayMaterial)
    const grate = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ alphaTest: 0.5 }))
    model.add(sun, sun.target, ground, overlay, grate)
    const toSun = () => sun.getWorldPosition(new Vector3()).sub(sun.target.getWorldPosition(new Vector3())).normalize()
    const incoming = toSun()

    const world = createLocalWorldFromModel(parseLocalScene(scene({ id })), model, { castShadows: false })
    world.updateMatrixWorld(true)
    assert.ok(toSun().distanceTo(incoming) < 1e-6)
    assert.equal(sun.color.getHex(), 0xffd8a0)
    assert.equal(sun.castShadow, true)
    assert.equal(sun.shadow.autoUpdate, false)
    assert.equal(sun.shadow.needsUpdate, true)
    assert.deepEqual(sun.shadow.mapSize.toArray(), [4096, 4096])
    assert.equal(ground.castShadow, true)
    assert.equal(overlay.castShadow, false)
    assert.equal(grate.castShadow, true)
    sun.shadow.updateMatrices(sun)
    for (const x of [-70, 70]) for (const z of [-80, 80]) {
      const corner = ground.localToWorld(new Vector3(x, 0, z)).project(sun.shadow.camera)
      assert.ok(corner.toArray().every(value => Math.abs(value) < 1))
    }
  }
})

test('CS map daylight adds a texture-free sky and distance haze with distinct mapside colors', () => {
  const palettes = new Map()
  for (const id of ['mirage', 'nuke']) {
    const model = new Group()
    model.add(new Mesh(new BoxGeometry(4, 1, 4), new MeshStandardMaterial()))
    const world = createLocalWorldFromModel(parseLocalScene(scene({ id })), model)
    const sky = world.getObjectByName('Daylight sky')
    assert.equal(sky?.material.isShaderMaterial, true)
    assert.equal(sky.material.depthWrite, false)
    assert.equal(sky.castShadow, false)
    assert.equal(sky.frustumCulled, false)
    assert.ok(Object.values(sky.material.uniforms).every(({ value }) => !value?.isTexture))
    assert.ok(world.fog.near >= 24 && world.fog.far > 120)
    assert.ok(world.fog.color.equals(sky.material.uniforms.horizonColor.value))
    const lighting = world.children.find(node => node.isHemisphereLight)
    const sun = world.children.find(node => node.isDirectionalLight)
    assert.ok(sun.intensity > lighting.intensity)
    palettes.set(id, sky.material.uniforms.horizonColor.value.getHex())
  }
  assert.notEqual(palettes.get('mirage'), palettes.get('nuke'))
})

test('Mirage preserves highlight color in its scenery shader without sharing Mirage uniforms with other maps', () => {
  for (const id of ['mirage', 'dust2']) {
    const model = new Group();
    const material = new MeshStandardMaterial();
    model.add(new Mesh(new BoxGeometry(4, 1, 4), material));
    const world = createLocalWorldFromModel(parseLocalScene(scene({ id })), model);
    const shader = { uniforms: {}, fragmentShader: '#include <tonemapping_fragment>\n#include <colorspace_fragment>' };
    material.onBeforeCompile(shader);
    if (id === 'mirage') {
      assert.match(shader.fragmentShader, /NeutralToneMapping/);
      assert.match(shader.fragmentShader, /#ifdef TONE_MAPPING/);
      assert.match(material.customProgramCacheKey(), /mirage-daylight/);
      assert.equal(shader.uniforms.mirageContrast.value, 1);
      assert.equal(shader.uniforms.mirageSaturation.value, 1.1);
      const version = material.version;
      setMirageColorGrade(world, 1.4, 0);
      assert.equal(shader.uniforms.mirageContrast.value, 1.4);
      assert.equal(shader.uniforms.mirageSaturation.value, 0);
      setMirageColorGrade(world, 3, 2);
      assert.equal(shader.uniforms.mirageContrast.value, 2);
      assert.equal(shader.uniforms.mirageSaturation.value, 1.6);
      assert.equal(material.version, version);
    } else {
      setMirageColorGrade(world, 1.4, 0);
      assert.deepEqual(shader.uniforms, {});
      assert.match(shader.fragmentShader, /#include <tonemapping_fragment>/);
    }
    assert.match(shader.fragmentShader, /#include <colorspace_fragment>/);
  }
});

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

test('only single-use GLBs release their input, leaving the loaded geometry intact', async () => {
  const { loadEmbeddedGlb } = await import('../src/local-scene.mjs')
  const positions = [-2, 0, -2, 2, 0, -2, 0, 0, 2]
  const bytes = glb(triangle(), Buffer.from(new Float32Array(positions).buffer))
  const originalSize = bytes.byteLength
  await loadEmbeddedGlb(bytes)
  assert.equal(bytes.byteLength, originalSize)
  const { scene } = await loadEmbeddedGlb(bytes, { discardInput: true })
  if (ArrayBuffer.prototype.transfer) assert.equal(bytes.byteLength, 0)
  assert.deepEqual([...scene.getObjectByProperty('isMesh', true).geometry.attributes.position.array], positions)
})

test('loads binary geometry without copying the full GLB body', async () => {
  const payload = Buffer.alloc(1024 * 1024)
  Buffer.from(new Float32Array([-2, 0, -2, 2, 0, -2, 0, 0, 2]).buffer).copy(payload)
  const bytes = glb(triangle({ buffers: [{ byteLength: payload.length }] }), payload)
  const copied = []
  bytes.slice = (start, end) => {
    copied.push(end - start)
    return ArrayBuffer.prototype.slice.call(bytes, start, end)
  }
  const world = await createLocalWorld(parseLocalScene(scene()), bytes)
  const mesh = world.getObjectByProperty('isMesh', true)
  assert.deepEqual(Array.from(mesh.geometry.attributes.position.array), [-2, 0, -2, 2, 0, -2, 0, 0, 2])
  assert.ok(copied.length && Math.max(...copied) <= 36, `Copied ranges: ${copied}`)
})

test('prepared map geometry starts loading while optional layers are still being read', async () => {
  const { prepareLocalMap } = await import('../src/map-load.mjs')
  const { promise: fogText, resolve: finishFog } = Promise.withResolvers()
  const model = new Blob([glb(triangle(), Buffer.alloc(36))])
  let readingModel = false
  const readModel = model.arrayBuffer.bind(model)
  model.arrayBuffer = () => {
    readingModel = true
    return readModel()
  }
  const fogFile = new Blob(['{ broken optional layer'])
  fogFile.text = () => fogText
  const loading = prepareLocalMap({ id: 'local-workshop-1', code: 'Workshop' }, scene(), model, { fogFile })
  const startedBeforeFog = readingModel
  finishFog('{ broken optional layer')
  const prepared = await loading
  assert.equal(startedBeforeFog, true)
  assert.equal(prepared.course.id, 'local-workshop-1')
  assert.equal(prepared.scene.isScene, true)
})

test('prepareLocalMap populates and reuses collision cache only for matching scene revision', async () => {
  const { prepareLocalMap } = await import('../src/map-load.mjs')
  const floorVerts = new Float32Array([
    -10, 0, -10,  10, 0, -10,  10, 0, 10,
    -10, 0, -10,  10, 0, 10,  -10, 0, 10,
  ])
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'Floor_AttackerSpawn' }],
    meshes: [{ name: 'Floor_AttackerSpawn', primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: floorVerts.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: floorVerts.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 6, type: 'VEC3', min: [-10, 0, -10], max: [10, 0, 10] }],
  }
  const raw = glb(doc, Buffer.from(floorVerts.buffer))
  const model = new Blob([raw])
  const store = new Map()
  let puts = 0
  const collisionCache = {
    async get(id) { return store.get(id) ?? null },
    async put(rec) { puts++; store.set(rec.id, rec) },
  }
  const shaA = 'a'.repeat(64), shaB = 'b'.repeat(64)
  const first = await prepareLocalMap({ id: 'local-test-cache', name: 'Test', code: 'Test' }, '', model, { sceneSha256: shaA }, false, { collisionCache })
  assert.equal(puts, 1)
  assert.equal(store.get('local-test-cache').sceneSha256, shaA)
  const second = await prepareLocalMap({ id: 'local-test-cache', name: 'Test', code: 'Test' }, '', model, { sceneSha256: shaA }, false, { collisionCache })
  assert.equal(puts, 1)
  assert.deepEqual(second.course.spawn, first.course.spawn)
  assert.deepEqual(second.course.nearbySolids(0, 0, 1), first.course.nearbySolids(0, 0, 1))
  await prepareLocalMap({ id: 'local-test-cache', name: 'Test', code: 'Test' }, '', model, { sceneSha256: shaB }, false, { collisionCache })
  assert.equal(puts, 2)
})

test('multipart native sky retains each emission and clears its private depth before the world', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => ({ width: 1, height: 1 }) })
  t.after(() => descriptor ? Object.defineProperty(globalThis, 'createImageBitmap', descriptor) : delete globalThis.createImageBitmap)
  const model = new Blob([glb(triangle(), Buffer.alloc(36))])
  const texture = new Blob([Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex')])
  const base = await loadHavenSky(model, texture)
  assert.equal(base.children[0].material.depthWrite, false)
  const sky = await loadHavenSky(model, texture, [{ model, texture }, { model, texture, emission: [10, 6, 2] }])
  const meshes = []
  sky.traverse(node => { if (node.isMesh) meshes.push(node) })
  assert.equal(meshes.length, 2)
  assert.ok(meshes.every(mesh => mesh.material.depthTest && mesh.material.depthWrite))
  assert.deepEqual(meshes[1].material.color.toArray(), [10, 6, 2])
  assert.ok(meshes[0].renderOrder < meshes[1].renderOrder)
  let clears = 0
  for (const mesh of meshes) mesh.onAfterRender({ clearDepth() { clears++ } })
  assert.equal(clears, 1)
})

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

test('recovered opaque colors replace a block compressed map', () => {
  const { model } = terrainFixture()
  const blocks = new CompressedTexture([{ data: new Uint8Array(16), width: 4, height: 4 }], 4, 4, RGBA_S3TC_DXT5_Format)
  blocks.name = 'Wood_M10_DF'
  blocks.wrapS = RepeatWrapping
  const material = new MeshStandardMaterial({ map: blocks, name: 'Wood_M10_WoodPlanks_MI' })
  material.userData.mvmSourceMaterial = 'ShooterGame/Content/Environment/Asset/WorldMaterials/Wood/M10/Wood_M10_WoodPlanks_MI.uasset'
  material.userData.mvmBlendMode = 'BLEND_Opaque'
  model.add(new Mesh(new BoxGeometry(), material))
  const preferred = new Texture({ width: 512, height: 512 })
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'haven' })), model,
    { sourceColors: new Map([['Wood_M10_WoodPlanks_MI', { imageName: 'Wood_M10_DF', texture: preferred }]]) })
  assert.equal(material.map.source, preferred.source)
  assert.ok(!material.map.isCompressedTexture && !material.map.mipmaps.length, 'the old blocks would still be drawn')
  assert.equal(material.map.format, preferred.format)
  assert.equal(material.map.generateMipmaps, true)
  assert.equal(material.map.wrapS, RepeatWrapping)
})

test('unrelated source packages do not become Haven opaque overrides', async () => {
  const payload = new File([JSON.stringify({ SceneSha256: '0'.repeat(64), Bindings: [] })], 'source-colour-bindings.json')
  Object.defineProperty(payload, 'webkitRelativePath', {
    value: 'packs/haven-20261023/maps/Triad/source-colour/source-colour-bindings.json',
  })
  assert.equal((await loadHavenSourceColors([payload])).size, 0)
})

test('cached colour layer files retain the authored texture after IndexedDB drops their directory', async t => {
  const filename = '0123456789ab-Wall_DF.png'
  const header = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex')
  const texture = new File([header], filename)
  const bindings = new File([JSON.stringify({ SceneSha256: '0'.repeat(64), Bindings: [{
    Material: 'Wall', EffectiveBlendMode: 0, IsTranslucent: false, File: filename,
    DiffuseReference: 'Wall_DF.Wall_DF', Provenance: [{ GlbAlphaMode: 'OPAQUE' }],
  }] })], 'source-colour-bindings.json')
  const original = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async blob => {
    assert.equal(blob, texture)
    return { width: 1, height: 1 }
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'createImageBitmap', original)
    else delete globalThis.createImageBitmap
  })
  assert.equal((await loadHavenSourceColors([bindings, texture], true)).get('Wall').texture.name, 'Wall_DF')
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

test('Breeze, Sunset, and universal fixture polish restores ocean water, warm sand, Spanish adobe, and glowing fixtures', () => {
  const breezeModel = new Group()
  const caustic = Object.assign(new Texture(), { name: 'Gradient_M1_CausticA_DF' })
  const smoothSand = Object.assign(new Texture(), { name: 'Sand_M6_BeachSandSmooth_DF' })
  const beachSand = Object.assign(new Texture(), { name: 'Sand_M6_BeachSand_DF' })
  const ocean = new MeshStandardMaterial({ name: 'EnvOcean_MAT', map: caustic, color: 0xffffff, transparent: true })
  const sandBlend = new MeshStandardMaterial({ name: 'Sand_M6_BeachSandBlend_MI', map: smoothSand, color: 0xffffff })
  const refSand = new MeshStandardMaterial({ name: 'Sand_Ref', map: beachSand })
  const lamp = new MeshStandardMaterial({ name: 'Mat_Emissive_Warm_MI', map: Object.assign(new Texture(), { name: 'Blank_M0_DF' }), color: 0xffffff })
  const glass = new MeshStandardMaterial({ name: 'Glass_M0_OpaqueShiny_MI', color: 0x101012, roughness: 0.9 })
  const invisibleFlag = new MeshStandardMaterial({ name: 'M_Foxtrot_Flag_Invisible', color: 0x808080 })
  for (const mat of [ocean, sandBlend, refSand, lamp, glass, invisibleFlag]) breezeModel.add(new Mesh(new BoxGeometry(), mat))

  createLocalWorldFromModel(parseLocalScene(scene({ id: 'breeze' })), breezeModel)
  assert.equal(ocean.map, null)
  assert.equal(ocean.transparent, false)
  assert.ok(ocean.color.b > ocean.color.r && ocean.roughness < 0.25)
  assert.equal(sandBlend.map.name, 'Sand_M6_BeachSand_DF')
  assert.ok(sandBlend.color.r > sandBlend.color.b && sandBlend.color.r < 0.9)
  assert.ok(lamp.emissive.getHex() !== 0 && lamp.emissiveIntensity > 0.5)
  assert.ok(glass.roughness <= 0.2)
  assert.equal(invisibleFlag.visible, false)

  const sunsetModel = new Group()
  const adobeBlue = new MeshStandardMaterial({ name: 'Adobe_M0_AdobeSpanishBlue_MI', map: Object.assign(new Texture(), { name: 'Blank_M0_DF' }), color: 0xffffff })
  const floater = new MeshStandardMaterial({ name: 'Floater_13_M0_LongBricksDestructionPatches_MI1', color: 0xffffff })
  for (const mat of [adobeBlue, floater]) sunsetModel.add(new Mesh(new BoxGeometry(), mat))

  createLocalWorldFromModel(parseLocalScene(scene({ id: 'sunset' })), sunsetModel)
  assert.ok(adobeBlue.color.b > adobeBlue.color.r)
  assert.ok(floater.color.r < 0.85)
})

test('CS2 water shades as tinted see-through gloss instead of a white sheet', () => {
  const vmat = (strength, fog) => ({ ShaderName: 'csgo_water_fancy.vfx', FloatParams: { g_flWaterFogStrength: strength },
    VectorParams: { g_vWaterFogColor: fog } })
  const shallow = new MeshStandardMaterial({ transparent: true })
  shallow.userData.vmat = vmat(0.7, [0.592157, 0.490196, 0.34902, 1])
  assert.equal(shadeCsWater(shallow), true)
  assert.ok(shallow.transparent && !shallow.depthWrite)
  assert.ok(shallow.opacity > 0.25 && shallow.opacity < 0.45)
  assert.ok(shallow.color.r < 0.5 && shallow.color.r > shallow.color.b, 'tinted by the fog colour')
  assert.ok(shallow.roughness < 0.2)
  const spill = new MeshStandardMaterial()
  spill.userData.vmat = vmat(16, [0.8, 0.44, 0.23, 1])
  shadeCsWater(spill)
  assert.equal(spill.opacity, 0.9)
  const ground = new MeshStandardMaterial()
  ground.userData.vmat = { ShaderName: 'csgo_environment.vfx' }
  assert.equal(shadeCsWater(ground), false)
  assert.equal(ground.transparent, false)
})

test('CS2 glass turns see-through, black_unlit turns black, and shared materials shade once', () => {
  const glass = new MeshStandardMaterial({ transparent: true })
  glass.name = 'inferno_glass_01'
  glass.userData.vmat = { ShaderName: 'csgo_glass.vfx', VectorParams: { GlassTintColor: [1, 1, 1, 0] } }
  assert.equal(shadeCsSurface(glass), true)
  assert.equal(shadeCsSurface(glass), false, 'a second mesh sharing the material leaves it alone')
  assert.ok(Math.abs(glass.color.r - 0.6) < 1e-6)
  assert.ok(glass.transparent && !glass.depthWrite && glass.opacity < 0.4 && glass.roughness < 0.1)
  const frosted = new MeshStandardMaterial()
  frosted.name = 'hr_glass_frosted_004'
  frosted.userData.vmat = { ShaderName: 'csgo_glass.vfx' }
  shadeCsSurface(frosted)
  assert.equal(frosted.opacity, 0.5)
  const black = new MeshStandardMaterial()
  black.userData.vmat = { ShaderName: 'csgo_black_unlit.vfx' }
  assert.equal(shadeCsSurface(black), true)
  assert.equal(black.color.getHex(), 0)
  const plain = new MeshStandardMaterial()
  plain.userData.vmat = { ShaderName: 'csgo_environment.vfx' }
  assert.equal(shadeCsSurface(plain), false)
  assert.equal(plain.color.getHex(), 0xffffff)
})

test('CS map metals render as dielectrics instead of black without an environment map', () => {
  const plain = new MeshStandardMaterial({ metalness: 1, roughness: 0.6 })
  flattenUnmappedMetal(plain)
  assert.equal(plain.metalness, 0)
  assert.equal(plain.roughness, 0.6)
  const mapped = new MeshStandardMaterial({ metalness: 1, metalnessMap: new Texture() })
  flattenUnmappedMetal(mapped)
  assert.equal(mapped.metalness, 0)
  assert.equal(mapped.metalnessMap, null)
})

test('csgo_environment clears GLTFLoader vertexColors unless g_nVertexColorMode1 is enabled', () => {
  const mask = new MeshStandardMaterial({ vertexColors: true })
  mask.userData.vmat = { ShaderName: 'csgo_environment.vfx', IntParams: {} }
  assert.equal(fixCsEnvironmentVertexColors(mask), true)
  assert.equal(mask.vertexColors, false)

  const blendMask = new MeshStandardMaterial({ vertexColors: true })
  blendMask.userData.vmat = { ShaderName: 'csgo_environment_blend.vfx', IntParams: { g_nVertexColorMode1: 0 } }
  assert.equal(fixCsEnvironmentVertexColors(blendMask), true)
  assert.equal(blendMask.vertexColors, false)

  const tinted = new MeshStandardMaterial({ vertexColors: true })
  tinted.userData.vmat = { ShaderName: 'csgo_environment_blend.vfx', IntParams: { g_nVertexColorMode1: 1 } }
  assert.equal(fixCsEnvironmentVertexColors(tinted), false)
  assert.equal(tinted.vertexColors, true)

  const fx = new MeshStandardMaterial({ vertexColors: true })
  fx.userData.vmat = { ShaderName: 'csgo_effects.vfx', IntParams: {} }
  assert.equal(fixCsEnvironmentVertexColors(fx), false)
  assert.equal(fx.vertexColors, true)
})

test('all-zero lightmap UVs fall back to scene lighting instead of sampling atlas corner (0, 0)', () => {
  const zeros = new BoxGeometry()
  zeros.setAttribute('uv1', new BufferAttribute(new Float32Array(zeros.attributes.position.count * 2), 2))
  assert.equal(hasValidLightmapUv(zeros, 'uv1'), false)

  const valid = new BoxGeometry()
  valid.setAttribute('uv1', valid.getAttribute('uv').clone())
  assert.equal(hasValidLightmapUv(valid, 'uv1'), true)

  const model = new Group()
  const sun = new DirectionalLight(0xffffff, 2)
  const unbaked = new Mesh(zeros, new MeshStandardMaterial())
  const baked = new Mesh(valid, new MeshStandardMaterial())
  const irradiance = new Texture()
  model.add(sun, unbaked, baked)
  createLocalWorldFromModel(parseLocalScene(scene({ id: 'train' })), model, { irradiance })
  assert.equal(unbaked.material.lightMap, null)
  assert.equal(unbaked.receiveShadow, true)
  assert.equal(baked.material.lightMap, irradiance)
  assert.equal(baked.receiveShadow, false)
})
