import assert from 'node:assert/strict'
import test from 'node:test'
import { Group, MeshStandardMaterial, SkinnedMesh, Texture } from 'three'
import { pairGunBodies, prepareLegacyPov } from '../src/legacy-pov.mjs'

function fixture() {
  const name = 'weapon_pist_glock18.body_legacy'
  const legacy = { name: 'Weapon_' + name }
  const hd = { name: 'Weapon_weapon_pist_glock18.body_hd', mesh: 1, skin: 3 }
  const json = {
    nodes: [{ name: 'CS2_FirstPerson', children: [1, 2] }, legacy, hd],
    meshes: [{ name, primitives: [{}] }, { name: 'weapon_pist_glock18.body_hd' }],
  }
  const stock = new SkinnedMesh(undefined, new MeshStandardMaterial())
  const painted = new Group()
  const parser = { getDependency: (_, index) => [null, stock, painted][index] }
  return { json, legacy, stock, painted, parser }
}

test('stock and painted rigs switch without overlapping or loading new geometry', async () => {
  const { json, legacy, stock, painted, parser } = fixture()
  const bind = prepareLegacyPov(json, async file => ({ file, close() {} }))
  assert.equal(legacy.mesh, 0)
  assert.equal(legacy.skin, 3)
  const setPainted = await bind(parser)
  assert.ok(stock.material.map.name.includes('glock18'))
  assert.equal(stock.material.map.flipY, false)
  assert.deepEqual([stock.visible, painted.visible], [true, false])
  setPainted(true)
  assert.deepEqual([stock.visible, painted.visible], [false, true])
  setPainted(false)
  assert.deepEqual([stock.visible, painted.visible], [true, false])
})

test('a missing stock color leaves the painted body visible and closes decoded sheets', async () => {
  const { json, stock, painted, parser } = fixture()
  let open = 0
  const bind = prepareLegacyPov(json, async (_, key) => {
    if (key === 'map') throw new Error('missing sheet')
    open++
    return { close() { open-- } }
  })
  assert.equal(await bind(parser), undefined)
  assert.equal(open, 0)
  assert.deepEqual([stock.visible, painted.visible], [false, true])
})

test('ignore a template, an unrelated sibling and an already active legacy body', () => {
  for (const change of [
    nodes => { nodes[2].name = 'Template_' + nodes[2].name },
    nodes => { nodes[0].children = [2] },
    nodes => { nodes[1].mesh = 0 },
  ]) {
    const { json } = fixture()
    change(json.nodes)
    assert.equal(prepareLegacyPov(json), undefined)
  }
})

test('legacy AWP pairs body and reflective lens primitives and switches cleanly with HD', async () => {
  const name = 'weapon_snip_awp.body_legacy'
  const legacy = { name: 'Weapon_' + name }
  const hd = { name: 'Weapon_weapon_snip_awp.body_hd', mesh: 1, skin: 2 }
  const json = {
    nodes: [{ name: 'CS2_FirstPerson', children: [1, 2] }, legacy, hd],
    meshes: [{ name, primitives: [{}, {}] }, { name: 'weapon_snip_awp.body_hd' }],
  }
  const body = new SkinnedMesh(undefined, new MeshStandardMaterial())
  const lens = new SkinnedMesh(undefined, new MeshStandardMaterial())
  const stock = new Group().add(body, lens)
  const painted = new Group()
  const parser = { getDependency: (_, index) => [null, stock, painted][index] }
  const bind = prepareLegacyPov(json, async file => ({ file, close() {} }))
  assert.equal(legacy.mesh, 0)
  assert.equal(legacy.skin, 2)
  const setPainted = await bind(parser)
  assert.ok(body.material.map.name.includes('awp_stock_color'))
  assert.deepEqual([lens.material.metalness, lens.material.roughness], [1, 70 / 255], 'the glass keeps its own sheet values')
  const { createNativeWeaponLighting } = await import('../src/local-weapon.mjs')
  createNativeWeaponLighting()(stock)
  assert.ok(lens.material.envMap, 'and reflects')
  assert.deepEqual([stock.visible, painted.visible], [true, false])
  setPainted(true)
  assert.deepEqual([stock.visible, painted.visible], [false, true])
  setPainted(false)
  assert.deepEqual([stock.visible, painted.visible], [true, false])
})

// The same gun as a file of the world's and one of the hands', each with one body to show and the other's bare geometry.
function gunFile(held, present) {
  const prefix = held ? 'Weapon_' : '', gun = 'weapon_pist_glock18'
  const bodies = { old: { name: `${prefix}${gun}.body_legacy` }, new: { name: `${prefix}${gun}.body_hd` } }
  Object.assign(bodies[present], { mesh: present === 'old' ? 0 : 1, skin: 3 })
  const json = {
    nodes: [{ name: held ? 'CS2_FirstPerson' : 'gun', children: [1, 2] }, bodies.old, bodies.new],
    meshes: [{ name: `${gun}.body_legacy`, primitives: [{}] }, { name: `${gun}.body_hd`, primitives: [{}] }],
  }
  const scene = new Group()
  const old = new SkinnedMesh(undefined, new MeshStandardMaterial({ name: 'pist_glock18' }))
  const current = new SkinnedMesh(undefined, new MeshStandardMaterial({ name: 'weapon_pist_glock' }))
  scene.add(old, current)
  const parser = { getDependency: (_, index) => [null, old, current][index] }
  const bind = prepareLegacyPov(json, async file => ({ file, close() {} }))
  return { scene, old, current, async load() { this.setPainted = await bind(parser); return this } }
}

test('a gun in the world and in the hands lend each other the body one of them has no pictures for', async () => {
  const world = await gunFile(false, 'new').load(), held = await gunFile(true, 'new').load()
  assert.equal(world.old.visible, false, 'a bare body stays out of sight')
  pairGunBodies(world, held)
  assert.deepEqual([world.old.visible, world.current.visible], [false, true], 'the world keeps the body it had')
  assert.equal(world.old.material.map, held.old.material.map)
  assert.notEqual(world.old.material, held.old.material)
  world.setPainted(false)
  assert.deepEqual([world.old.visible, world.current.visible], [true, false])
  assert.equal(world.old.material.userData.painted, true)
})

test('a gun held with its old body borrows the new one, and one nobody can dress goes', async () => {
  const world = await gunFile(false, 'new').load(), held = await gunFile(true, 'old').load()
  world.current.material.map = 'the new sheet'
  pairGunBodies(world, held)
  assert.equal(held.current.material.map, 'the new sheet')
  assert.deepEqual([held.old.visible, held.current.visible], [true, false])
  const alone = await gunFile(false, 'new').load()
  pairGunBodies(alone, undefined)
  assert.equal(alone.setPainted, undefined)
  assert.deepEqual(alone.scene.children, [alone.current])
})

test('somebody in a film holds the body his finish is drawn for', async () => {
  const { paintRig } = await import('../src/weapon-finish.mjs')
  const world = await gunFile(false, 'new').load()
  pairGunBodies(world, await gunFile(true, 'new').load())
  const colorTexture = new Texture()
  const shown = () => [world.old.visible, world.current.visible]
  paintRig(world.scene, { colorTexture, normalTexture: null, oldModel: true })
  assert.deepEqual(shown(), [true, false])
  assert.equal(world.old.material.map, colorTexture)
  paintRig(world.scene, { colorTexture, normalTexture: null })
  assert.deepEqual(shown(), [false, true])
  paintRig(world.scene, undefined)
  assert.deepEqual(shown(), [false, true])
})
