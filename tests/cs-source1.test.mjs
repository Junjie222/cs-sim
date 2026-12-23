import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { addGlow, addSource1Fog, beachFoam, hasVertexLight, liftOverlay, lightFromVertices, mirrorSky, skyboxFog, skyboxMaterial, source1Fog } from '../src/cs-source1.mjs'
import { CS_EFFECT_TIME } from '../src/cs-effects.mjs'
import { installWorldFog } from '../src/map-fog.mjs'
import { takeSceneCollision } from '../src/scene-collision.mjs'

const compile = material => {
  const shader = { uniforms: {}, ...THREE.ShaderLib.standard }
  shader.uniforms = {}
  material.onBeforeCompile(shader, null)
  return shader
}

const fogAt = (values, metres) => Math.min(1, Math.max(0, (metres / 0.0254 - values[4]) * values[5])) ** values[6] * values[1]

test('fog is the square of the distance share, cut at the maximum density of the map, as in the game\'s shaders', () => {
  const fog = source1Fog({ color: [255, 0, 0], start: 10, end: 110, maxDensity: 0.4 }, 2)
  assert.equal(fog[0], 1)
  assert.equal(fogAt(fog, 5), 0)
  assert.ok(Math.abs(fogAt(fog, 30) - 0.2 ** 2) < 1e-4)
  assert.ok(Math.abs(fogAt(fog, 500) - 0.4 ** 2) < 1e-4)
  assert.deepEqual([...fog.slice(12, 15)], [0.5, 0, 0], 'the exposure that follows brings the colour back')
  for (const bad of [undefined, {}, { color: [0, 0, 0], start: 5, end: 5, maxDensity: 1 }, { color: [0, 0, 300], start: 0, end: 5, maxDensity: 1 },
    { color: [0, 0, 0], start: 0, end: 5, maxDensity: 0 }]) assert.equal(source1Fog(bad), null)
})

test('a map is fogged by its own fog, its 3D skybox by the other one', () => {
  installWorldFog()
  const clear = new THREE.Scene()
  assert.equal(addSource1Fog(clear, {}, 1), false)
  assert.equal(clear.fog, null)
  const skyFog = { color: [0, 0, 255], start: 0, end: 100, maxDensity: 1 }
  const scene = new THREE.Scene()
  assert.equal(addSource1Fog(scene, { skyFog }, 1), true)
  assert.ok(scene.fog)
  assert.deepEqual([scene.userData.csFog[0], scene.userData.csFog[1]], [1, 0], 'switched on, but nothing for the map itself')
  assert.equal(skyboxFog({}, 1), null)
  assert.deepEqual([...skyboxFog({ skyFog: { ...skyFog, maxDensity: 0 } }, 1).slice(0, 3)], [1, 0, 0], 'a skybox outside the map\'s fog')
  const values = source1Fog(skyFog), source = new THREE.MeshStandardMaterial()
  source.onBeforeCompile = shader => { shader.fragmentShader = `// patched\n${shader.fragmentShader}` }
  const material = skyboxMaterial(source, values)
  source.onBeforeCompile = () => assert.fail('patches the source gets later are not the copy\'s')
  const shader = compile(material)
  assert.equal(shader.uniforms.csSkyFog.value, values)
  assert.match(shader.fragmentShader, /^\/\/ patched/)
  assert.match(shader.fragmentShader, /mix\( color, csSkyFog\[ 3 \]\.rgb, a \* csSkyFog\[ 0 \]\.y \)/)
  assert.doesNotMatch(shader.fragmentShader, /csFog\[ [123] \]/)
  assert.notEqual(material.customProgramCacheKey(), source.customProgramCacheKey())
})

test('only CS:GO overlays are lifted off their wall', () => {
  const material = vmat => Object.assign(new THREE.MeshStandardMaterial(), { userData: { vmat } })
  const decal = material({ Source1: 1, IntParams: { F_OVERLAY: 1 } })
  assert.equal(liftOverlay(decal), true)
  assert.ok(decal.polygonOffset && decal.polygonOffsetUnits < 0)
  assert.equal(liftOverlay(material({ IntParams: { F_OVERLAY: 1 } })), false)
  assert.equal(liftOverlay(material({ Source1: 1 })), false)
})

test('additive CS:GO materials add their light and are not fogged over', () => {
  const material = Object.assign(new THREE.MeshStandardMaterial(), { userData: { vmat: { Source1: 1, IntParams: { F_ADDITIVE: 1 } } } })
  assert.equal(addGlow(material), true)
  assert.deepEqual([material.blending, material.transparent, material.depthWrite, material.fog], [THREE.AdditiveBlending, true, false, false])
  assert.equal(addGlow(new THREE.MeshStandardMaterial()), false)
})

test('vertex-lit props read their light and sun share from the vertices', () => {
  const geometry = new THREE.BufferGeometry()
  assert.equal(hasVertexLight(geometry), false)
  geometry.setAttribute('_bakedlight', new THREE.BufferAttribute(new Uint8Array(12), 4, true))
  assert.equal(hasVertexLight(geometry), true)
  const relight = { value: 0 }
  const material = lightFromVertices(new THREE.MeshStandardMaterial(), relight)
  const shader = compile(material)
  assert.equal(shader.uniforms.csSunRelight, relight)
  assert.match(shader.vertexShader, /attribute vec4 _bakedlight/)
  assert.match(shader.fragmentShader, /directLight\.color \*= csVertexSun/)
  assert.match(material.customProgramCacheKey(), /vertex-light$/)
})

test('CS:GO water mirrors the panorama, other materials are left alone', () => {
  const sky = new THREE.Texture()
  const water = () => Object.assign(new THREE.MeshStandardMaterial({ transparent: true }), { userData: { vmat: { Source1: 1,
    ShaderName: 'csgo_water_fancy.vfx', VectorParams: { g_vReflectTint: [0.5, 0.5, 0.5] } } } })
  const material = water()
  assert.equal(mirrorSky(material, sky, 2), true)
  assert.equal(mirrorSky(material, sky, 2), true, 'a shared material is only patched once')
  const shader = compile(material)
  assert.equal(shader.uniforms.csWaterPanorama.value, sky)
  assert.equal(shader.uniforms.csWaterTint.value.r, 0.25)
  assert.equal(shader.fragmentShader.match(/csWaterMirror = /g).length, 1)
  assert.doesNotMatch(shader.fragmentShader, /#define CS_WATER_SOLID/, 'water of an older pack lets its bed through')
  assert.equal(mirrorSky(water(), undefined), false)
  const solid = water()
  Object.assign(solid.userData.vmat, { IntParams: { F_REFRACT: 0 }, FloatParams: { g_flWaterOpacity: 0.9 } })
  assert.equal(mirrorSky(solid, sky, 2), true)
  assert.equal(solid.opacity, 0.9)
  assert.match(compile(solid).fragmentShader, /#define CS_WATER_SOLID/)
  assert.notEqual(solid.customProgramCacheKey(), material.customProgramCacheKey())
  const cs2 = water()
  delete cs2.userData.vmat.Source1
  assert.equal(mirrorSky(cs2, sky), false)
})

test('beach foam reads its picture as masks and moves with the effect clock', () => {
  const foam = () => Object.assign(new THREE.MeshStandardMaterial({ emissiveMap: new THREE.Texture() }),
    { userData: { vmat: { Source1: 1, IntParams: { F_ADDITIVE: 1, F_BEACHFOAM: 1 } } } })
  const material = foam(), plain = material.customProgramCacheKey()
  assert.equal(beachFoam(material, true), true)
  assert.equal(beachFoam(material, true), true, 'a shared material is only patched once')
  assert.notEqual(material.customProgramCacheKey(), plain)
  const shader = compile(material)
  assert.equal(shader.uniforms.csEffectTime, CS_EFFECT_TIME)
  assert.equal(shader.fragmentShader.match(/float foamWash\(/g).length, 1)
  assert.match(shader.fragmentShader, /totalEmissiveRadiance \*= foamWash\( emissiveMap, vEmissiveMapUv, csEffectTime \);/)
  assert.doesNotMatch(shader.fragmentShader, /#include <emissivemap_fragment>/, 'its masks are never shown as colours')
  const glow = foam()
  assert.equal(beachFoam(glow), true)
  assert.deepEqual([glow.visible, glow.customProgramCacheKey()], [false, plain], 'hidden until it is switched on')
  delete glow.userData.vmat.IntParams.F_BEACHFOAM
  assert.equal(beachFoam(glow), false)
  assert.equal(beachFoam(new THREE.MeshStandardMaterial()), false)
})

test('collision-only nodes leave the drawn scene and keep their place', () => {
  const scene = new THREE.Group()
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  hull.position.set(3, 0, 0)
  hull.userData.collision = 'only'
  scene.add(wall, hull)
  const solids = takeSceneCollision(scene)
  assert.deepEqual(scene.children, [wall])
  assert.equal(solids.children.length, 1)
  solids.updateMatrixWorld(true)
  assert.equal(new THREE.Vector3().setFromMatrixPosition(solids.children[0].matrixWorld).x, 3)
  assert.equal(takeSceneCollision(new THREE.Group().add(new THREE.Mesh())), undefined, 'a pack without them keeps using its scene')
})
