import assert from 'node:assert/strict'
import test from 'node:test'
import { AnimationMixer, Group, Mesh, MeshStandardMaterial, Texture } from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { createNativeWeaponLighting, loadLocalWeapon, MAX_LOCAL_WEAPON_GLB_BYTES } from '../src/local-weapon.mjs'

function weaponGlb({ uri, positions = [-0.05, 0, 0, 0.05, 0, 0, 0, 0.03, -0.4], orphan = false } = {}) {
  const binary = Buffer.from(new Float32Array([...positions, 0, 1, 0, 0, 0, 0.08, 0, 0]).buffer)
  const document = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    // Source 2 exports leave the agents' first-person sleeves outside every scene.
    nodes: [{ mesh: 0 }, ...(orphan ? [{ name: 'ctm_sas.firstperson_sleeves', mesh: 0 }, { name: 'ctm_sas.defusekit', mesh: 0 }] : [])],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: binary.length, uri }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 8 },
      { buffer: 0, byteOffset: 44, byteLength: 24 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.05, 0, -0.4], max: [0.05, 0.03, 0] },
      { bufferView: 1, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 2, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    animations: [{
      name: 'Reload',
      channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      samplers: [{ input: 1, output: 2, interpolation: 'LINEAR' }],
    }],
  }
  const json = Buffer.from(JSON.stringify(document))
  const size = Math.ceil(json.length / 4) * 4
  const output = Buffer.alloc(28 + size + binary.length)
  output.write('glTF', 0)
  output.writeUInt32LE(2, 4)
  output.writeUInt32LE(output.length, 8)
  output.writeUInt32LE(size, 12)
  output.write('JSON', 16)
  output.fill(0x20, 20, size + 20)
  json.copy(output, 20)
  output.writeUInt32LE(binary.length, size + 20)
  output.write('BIN\0', size + 24)
  binary.copy(output, size + 28)
  return output.buffer.slice(output.byteOffset, output.byteOffset + output.length)
}

test('loads an embedded meter-scale weapon and retains the authored clip and geometry', async () => {
  const model = await loadLocalWeapon(weaponGlb())
  const mesh = model.scene.children[0]
  assert.equal(mesh.isMesh, true)
  assert.ok(Math.abs(mesh.geometry.getAttribute('position').getZ(2) + 0.4) < 1e-7)
  assert.deepEqual(mesh.position.toArray(), [0, 0, 0])
  assert.deepEqual(model.animations.map(clip => clip.name), ['Reload'])
})

test('loads only the requested meshes that no glTF scene references, outside the scene', async () => {
  const plain = await loadLocalWeapon(weaponGlb({ orphan: true }))
  assert.equal(plain.extras, undefined)
  const model = await loadLocalWeapon(weaponGlb({ orphan: true }), { orphanNodes: /firstperson_sleeves/i })
  assert.deepEqual(model.extras.children.map(node => node.name), ['ctm_sasfirstperson_sleeves'])
  assert.equal(model.extras.children[0].isMesh, true)
  let inScene = 0
  model.scene.traverse(node => { if (/sleeves|defusekit/.test(node.name)) inScene++ })
  assert.equal(inScene, 0, 'actor clones of the scene never copy the sleeves')
})

test('clones animate independently, including GLB nodes without authored names', async () => {
  const model = await loadLocalWeapon(weaponGlb())
  const a = clone(model.scene)
  const b = clone(model.scene)
  const mixer = new AnimationMixer(a)
  mixer.clipAction(model.animations[0]).play()
  mixer.update(0.5)
  assert.ok(Math.abs(a.children[0].position.x - 0.04) < 1e-7)
  assert.equal(b.children[0].position.x, 0)
  assert.equal(model.scene.children[0].position.x, 0)
  assert.equal(a.children[0].geometry, b.children[0].geometry)
})

test('rejects external resources and malformed, oversized, or empty weapon geometry', async () => {
  await assert.rejects(loadLocalWeapon(weaponGlb({ uri: '../weapon.bin' })), /embedded/)
  await assert.rejects(loadLocalWeapon(new ArrayBuffer(64)), /GLB/)
  await assert.rejects(loadLocalWeapon(new ArrayBuffer(MAX_LOCAL_WEAPON_GLB_BYTES + 1)), /64 MiB/)
  await assert.rejects(loadLocalWeapon(weaponGlb({ positions: Array(9).fill(0) })), /visible|empty/)
  await assert.rejects(loadLocalWeapon(weaponGlb({ positions: [-0.05, 0, 0, Infinity, 0, 0, 0, 0.03, -0.4] })), /finite/)
})

test('worn metal on a mostly painted gun takes the colour of its texture, and a painted legacy receiver reflects less than bare steel', () => {
  const part = (body, metalShare, slots = 1) => {
    const map = new Texture()
    const material = new MeshStandardMaterial({ roughnessMap: map, metalnessMap: map, metalness: 1 })
    Object.assign(material.userData, { cs2RoughMetal: true, cs2MetalShare: metalShare })
    // The loader keeps a mesh of one part as the node itself, and puts more parts below it.
    const mesh = Object.assign(new Mesh(undefined, material), { name: slots > 1 ? 'mesh_1' : body })
    const node = slots > 1 ? Object.assign(new Group(), { name: body }).add(mesh) : mesh
    return { material, node }
  }
  const worn = part('Weapon_weapon_rif_ak47body_hd', 0.063), painted = part('Weapon_weapon_pist_p250body_hd', 0)
  const steel = part('Weapon_weapon_pist_deaglebody_hd', 0.79)
  const receiver = part('Weapon_weapon_rif_ak47body_legacy', 0.81)
  receiver.material.userData.painted = true
  const old = [part('Weapon_weapon_rif_ak47body_legacy', 0.063), part('weapon_rif_ak47body_legacy_1', 0.063, 2)]
  createNativeWeaponLighting()(new Group().add(...[worn, painted, steel, receiver, ...old].map(row => row.node)))
  assert.deepEqual([worn.material.metalness, worn.material.envMap], [0, null])
  assert.deepEqual([painted.material.metalness, painted.material.envMap], [1, null])
  assert.equal(receiver.material.envMap, steel.material.envMap)
  assert.equal(steel.material.envMapIntensity, 1)
  assert.ok(receiver.material.envMapIntensity > 0 && receiver.material.envMapIntensity < 1)
  assert.equal(steel.material.metalness, 1)
  assert.ok(steel.material.envMap, 'a gun of bare metal reflects')
  for (const { material } of old) assert.deepEqual([material.metalness, material.envMap], [1, null])
})
