import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { cubeTexture, maskTexture, nearestCube, patchWindow, readWindows, windowKey, windowMaterials } from '../src/cs-windows.mjs'
import { patchCsSurface } from '../src/cs-surface.mjs'
import { patchCsDebugViews } from '../src/cs-look.mjs'
import { bakeLighting } from '../src/local-scene.mjs'
import { lightFromVertices } from '../src/cs-source1.mjs'
import { source1Light } from '../src/source1-world.mjs'
import { dedupeStaticMaterials } from '../src/static-map.mjs'

const vmat = (ShaderName, IntParams) => ({ vmat: { Source1: 1, ShaderName, ...(IntParams && { IntParams }) } })
const glass = (name, shader = 'csgo_lightmappedgeneric.vfx', base = 'glass__a') => {
  const map = new THREE.Texture()
  map.name = base
  return Object.assign(new THREE.MeshStandardMaterial({ map, transparent: true }), { name, userData: vmat(shader) })
}
const env = { tint: [1, 0.5, 0.25], contrast: 0, saturation: 1, fresnel: [0.3, 0.7, 4], light: [1, 0, 300], clamp: 1 }
const entry = {
  cubes: [[4, 2, 'cube'], [4, 1, 'cube']], masks: ['mask', 'glow'],
  materials: {
    'pane|world|glass__a': { env, mask: 0, blend: 1, spots: [[0, 0, 0, 0], [1000, 0, 0, 1]] },
    'row|model|window': { env: { tint: [1, 1, 1], contrast: 0, saturation: 1 }, glow: { mask: 1, tint: [1.3, 1.57, 2.3] }, spots: [[0, 0, 0, 1]] },
    'broken|world|x': { env: { ...env, tint: 'red' }, spots: [[0, 0, 0, 0]] },
  },
}
const decode = async text => text === 'cube' ? { width: 4, height: 24, data: new Uint8ClampedArray(4 * 24 * 4).fill(255) }
  : { width: 2, height: 1, data: new Uint8ClampedArray([10, 10, 10, 255, 200, 200, 200, 255]) }
const compile = material => {
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} }
  material.onBeforeCompile(shader, null)
  return shader
}
const mesh = (material, x = 0) => {
  const node = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), material)
  node.position.x = x
  return node
}

test('the pictures come back as light in the game\'s units and as masks', async () => {
  const windows = await readWindows({ windows: entry }, decode)
  assert.equal(windows.rows.length, 2, 'a material with numbers that make no sense is left out')
  assert.deepEqual([windows.cubes.length, windows.masks.length, windows.textures.length], [2, 2, 4])
  const { data } = windows.cubes[0].image[5].image
  assert.equal(THREE.DataUtils.fromHalfFloat(data[0]), 2)
  assert.deepEqual([...windows.masks[0].image.data], [10, 200])
  assert.throws(() => cubeTexture({ width: 4, height: 8, data: [] }, 4, 1))
  assert.equal(maskTexture({ width: 1, height: 1, data: [7, 7, 7, 255] }).wrapS, THREE.RepeatWrapping)
})

test('a pack without the entry, or with a broken one, is drawn as before', async () => {
  for (const windows of [undefined, null, {}, { cubes: [], masks: [], materials: {} }, { ...entry, cubes: [[4, -1, 'cube']] }, { ...entry, masks: [3] },
    { ...entry, materials: { 'pane|world|glass__a': { env, spots: [[0, 0, 0, 9]] } } }]) assert.equal(await readWindows({ windows }, decode), undefined)
  const plain = glass('pane')
  assert.equal(patchWindow(plain, undefined), false)
  assert.equal(patchWindow(plain, await readWindows({ windows: entry }, decode)), false, 'a material nobody listed')
})

test('world, prop and overlay materials of one name are told apart', () => {
  assert.equal(windowKey(glass('pane')), 'pane|world|glass__a')
  assert.equal(windowKey(glass('pane', 'csgo_vertexlitgeneric.vfx')), 'pane|model|glass__a')
  assert.equal(windowKey(Object.assign(glass('pane'), { userData: vmat('csgo_lightmappedgeneric.vfx', { F_OVERLAY: 1 }) })), '')
  assert.equal(windowKey(Object.assign(glass('pane'), { userData: { vmat: { ShaderName: 'csgo_glass.vfx' } } })), '')
})

test('each pane shows the cube map nearest to it, and panes with the same one share a material', async () => {
  const windows = await readWindows({ windows: entry }, decode), material = windowMaterials(windows), source = glass('pane')
  const near = material(mesh(source, 1), source), far = material(mesh(source, 90), source)
  assert.equal(near.userData.csWindow, '0:0')
  assert.equal(far.userData.csWindow, '0:1')
  assert.equal(material(mesh(source, 2), source), near)
  assert.equal(material(mesh(source), glass('other')).userData.csWindow, undefined)
  assert.equal(nearestCube([[0, 0, 0, 5], [100, 0, 0, 6]], { x: 6, y: 0, z: 0 }), 6)
})

test('glass that mirrors other places stays apart in the batches', async () => {
  const windows = await readWindows({ windows: entry }, decode), material = windowMaterials(windows), source = glass('pane')
  source.transparent = false
  const root = new THREE.Group(), a = mesh(source, 1), b = mesh(source, 90)
  for (const node of [a, b]) { node.material = material(node, source); root.add(node) }
  dedupeStaticMaterials(root)
  assert.notEqual(a.material, b.material)
  assert.equal(source1Light(a), undefined, 'the texture arrays do not know the cube maps')
})

for (const [name, kind, light] of [['pane', 'world', source => bakeLighting(source.clone(), { shadowIsOcclusion: true })],
  ['row', 'model', source => lightFromVertices(source.clone(), { value: 0 })]]) {
  test(`the ${kind} shader keeps its other patches and gets the reflection and the glow`, async () => {
    const windows = await readWindows({ windows: entry }, decode)
    const source = kind === 'world' ? glass(name) : glass(name, 'csgo_vertexlitgeneric.vfx', 'window')
    source.transparent = kind === 'world'
    const lit = light(windowMaterials(windows)(mesh(source), source))
    patchCsSurface(lit, { minRoughness: 0.5 })
    assert.equal(patchWindow(lit, windows), true)
    assert.equal(patchWindow(lit, windows), false, 'once')
    patchCsDebugViews(lit)
    const { fragmentShader, uniforms } = compile(lit)
    for (const part of ['material.diffuseContribution = vec3( 1.0 );', 'reflectedLight.indirectDiffuse *= csWindowAlbedo;', 'textureCube( csWindowCube, csAround )', 'vec3 windowTone(',
      'float csBehind', 'float csCover', 'csDebugView == 5']) assert.equal(fragmentShader.split(part).length, 2, part)
    assert.equal(uniforms.csWindowTint.value, windows.tint)
    if (kind === 'world') {
      assert.match(fragmentShader, /#define CS_WINDOW_CUBE\n#define CS_WINDOW_MASK\n#define CS_WINDOW_LIGHT\n#define CS_WINDOW_WALL true\n#define CS_WINDOW_BLEND/)
      assert.deepEqual(uniforms.csWindowScale.value.toArray(), [1, 0, 300])
      assert.deepEqual([lit.blending, lit.blendSrc, lit.blendDst], [THREE.CustomBlending, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor])
    } else {
      assert.match(fragmentShader, /#define CS_WINDOW_GLOW\n#define CS_WINDOW_CUBE\n#define CS_WINDOW_WALL false\n/)
      assert.doesNotMatch(fragmentShader, /#define CS_WINDOW_(BLEND|LIGHT)/)
      assert.deepEqual(uniforms.csWindowGlow.value.toArray(), [1.3, 1.57, 2.3])
      assert.equal(uniforms.csWindowGlowMask.value, windows.masks[1])
      assert.equal(lit.blending, THREE.NormalBlending)
    }
  })
}

test('the rim of $phong glass has three stops', async () => {
  const material = { env: { tint: [0.8, 0.8, 0.8], contrast: 0, saturation: 1, rim: [0.3, 0.6, 4] }, spots: [[0, 0, 0, 0]] }
  for (const [rim, defined] of [[material.env.rim, true], [['a', 1, 2], false]]) {
    const windows = await readWindows({ windows: { ...entry, materials: { 'car|model|car': { ...material, env: { ...material.env, rim } } } } }, decode)
    const source = glass('car', 'csgo_vertexlitgeneric.vfx', 'car'), copy = windowMaterials(windows)(mesh(source), source)
    assert.equal(patchWindow(copy, windows), true)
    const { fragmentShader, uniforms } = compile(copy)
    assert.equal(fragmentShader.includes('#define CS_WINDOW_RANGES'), defined)
    assert.deepEqual(uniforms.csWindowRim.value.toArray(), defined ? [0.3, 0.6, 4] : [1, 0, 1])
  }
})
