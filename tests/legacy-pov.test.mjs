import assert from 'node:assert/strict'
import test from 'node:test'
import { Group, MeshStandardMaterial, SkinnedMesh } from 'three'
import { prepareLegacyPov } from '../src/legacy-pov.mjs'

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
