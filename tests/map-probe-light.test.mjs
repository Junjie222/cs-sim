import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { adoptProbeLight, probeLightAtEye, probeLightShader, probeLightSource, releaseProbeLight, sunAtEye, useProbeLight } from '../src/map-probe-light.mjs'

const standard = THREE.ShaderLib.standard.fragmentShader
const compile = material => { const shader = { uniforms: {}, fragmentShader: standard, vertexShader: '' }; material.onBeforeCompile(shader); return shader }
const source = () => probeLightSource({ native: { probes: new THREE.Data3DTexture(), grid: new THREE.Data3DTexture(), frame: new THREE.Vector4(1, 2, 3, 4), lastVolume: 5 },
  table: new THREE.DataTexture(), volumeRows: 7, ambient: { value: new THREE.Color(0.5, 1, 2) } })

test('materials stay as they are until a map with light volumes is loaded', () => {
  const material = new THREE.MeshStandardMaterial(), key = material.customProgramCacheKey(), version = material.version
  useProbeLight(undefined)
  adoptProbeLight(material)
  assert.equal(material.customProgramCacheKey(), key)
  assert.equal(material.version, version)
  assert.equal(probeLightSource({ native: undefined }), undefined)
  assert.equal(probeLightSource({ native: { probes: {} } }), undefined, 'probes without a grid cannot be found')
})

test('a map with light volumes lights the materials its view adopts, and gives them back when it goes', () => {
  const map = source(), material = new THREE.MeshStandardMaterial()
  material.onBeforeCompile = shader => { shader.uniforms.own = { value: 1 } }
  useProbeLight(map)
  adoptProbeLight(material)
  const version = material.version, key = material.customProgramCacheKey()
  adoptProbeLight(material)
  assert.equal(material.version, version, 'adopting twice changes nothing')
  assert.match(key, /:probes$/)
  const shader = compile(material)
  assert.equal(shader.uniforms.own.value, 1, 'the material keeps its own patch')
  assert.match(shader.fragmentShader, /worldProbeIrradiance\( probeAt/)
  assert.equal(shader.uniforms.csProbeShare.value, 1)
  assert.equal(shader.uniforms.worldVolumeRows.value, 7)
  assert.equal(shader.uniforms.worldVolumeLast.value, 5)
  assert.equal(shader.uniforms.worldProbes.value, map.probes)
  assert.equal(shader.uniforms.worldAmbient.value, map.ambient.value, 'the look changes the ambient in place')
  releaseProbeLight({})
  assert.equal(shader.uniforms.csProbeShare.value, 1, 'another map leaving changes nothing')
  releaseProbeLight(map)
  assert.equal(shader.uniforms.csProbeShare.value, 0)
  assert.notEqual(shader.uniforms.worldProbes.value, map.probes, 'nothing points at the disposed texture')
  assert.ok(shader.uniforms.worldProbes.value.isData3DTexture && shader.uniforms.worldTable.value.isDataTexture)
})

test('a shader is patched once, and one without the light chunks is left alone', () => {
  const once = probeLightShader(standard)
  assert.equal(probeLightShader(once), once)
  assert.equal(probeLightShader('void main() {}'), 'void main() {}')
})

test('the first-person pass samples at the eye, turned with the camera', () => {
  const map = source(), material = new THREE.MeshStandardMaterial()
  useProbeLight(map); adoptProbeLight(material)
  const { uniforms } = compile(material), camera = new THREE.PerspectiveCamera()
  camera.position.set(3, 4, 5); camera.rotation.y = Math.PI / 2; camera.updateMatrixWorld()
  probeLightAtEye(camera)
  assert.deepEqual(uniforms.csProbeEye.value.toArray(), [3, 4, 5, 1])
  // A normal facing the camera (+Z in view space) points along +X once the camera looks along -X.
  const normal = new THREE.Vector3(0, 0, 1).applyMatrix3(uniforms.csProbeTurn.value)
  assert.ok(normal.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-6)
  probeLightAtEye(null)
  assert.equal(uniforms.csProbeEye.value.w, 0)
  releaseProbeLight(map)
})

test('the weapon reads the world\'s sun shadow only while the first-person pass runs', () => {
  const map = source(), material = new THREE.MeshStandardMaterial(), sun = new THREE.DirectionalLight()
  useProbeLight(map); adoptProbeLight(material)
  const { uniforms, fragmentShader } = compile(material)
  assert.match(fragmentShader, /directLight\.color \*= csSunAt\(/)
  assert.doesNotMatch(fragmentShader, /#include <lights_fragment_begin>/)
  assert.equal(sunAtEye(sun), false, 'a sun without a shadow map shades nothing')
  sun.castShadow = true
  sun.shadow.map = { depthTexture: new THREE.DepthTexture(4, 4) }
  assert.equal(sunAtEye(sun), true)
  assert.equal(uniforms.csSunMap.value, sun.shadow.map.depthTexture)
  assert.equal(uniforms.csSunFrame.value.w, 1)
  sunAtEye(null)
  assert.deepEqual([uniforms.csSunMap.value, uniforms.csSunFrame.value.w], [null, 0], 'nothing holds the map\'s texture afterwards')
  releaseProbeLight(map)
})

test('reflections take the light around the player instead of a fixed grey', () => {
  const shader = probeLightShader(standard)
  assert.match(shader, /iblIrradiance \*= 1\.0 - around\.a/)
  assert.match(shader, /radiance = mix\( radiance, around\.rgb \* worldAmbient \* picture, around\.a \)/)
})

test('CS2 models are toned down on a map lit for CS:GO\'s, and only there', () => {
  const map = { ...source(), assetLight: 0.4 }, material = new THREE.MeshStandardMaterial()
  useProbeLight(map); adoptProbeLight(material)
  const { uniforms, fragmentShader } = compile(material)
  assert.equal(uniforms.csAssetLight.value, 0.4)
  assert.match(fragmentShader, /reflectedLight\.directSpecular \*= csAssetLight/)
  useProbeLight(source())
  assert.equal(uniforms.csAssetLight.value, 1, 'a CS2 map lights them as they are')
  useProbeLight(undefined)
  assert.equal(uniforms.csAssetLight.value, 1)
})

test('the first map of a session without light volumes still binds textures of the right type and shades the weapon', async () => {
  // A module of its own: no map with volumes came before.
  const fresh = await import('../src/map-probe-light.mjs?first-map'), material = new THREE.MeshStandardMaterial()
  fresh.shadeWithSun(); fresh.useProbeLight(undefined); fresh.adoptProbeLight(material)
  const { uniforms } = compile(material)
  assert.ok(uniforms.worldTable.value?.isDataTexture, 'an unbound integer sampler makes WebGL drop the draw')
  assert.equal(uniforms.worldTable.value.internalFormat, 'RGBA32UI')
  assert.equal(uniforms.worldVolumeGrid.value.internalFormat, 'RGBA8UI')
  assert.ok(uniforms.worldProbes.value.isData3DTexture)
  assert.equal(uniforms.csProbeShare.value, 0)
  fresh.probeLightAtEye(new THREE.PerspectiveCamera())
  assert.equal(uniforms.csProbeEye.value.w, 1, 'the sun\'s shadow is read at the player')
  fresh.probeLightAtEye(null)
})
