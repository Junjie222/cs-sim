import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { python, pythonMissing } from './python.mjs'

const require = createRequire(import.meta.url)
const { further, mapNeeds, needsReader, setupNeeds, weaponNeeds } = require('../src/setup-needs.cjs')
const { SETUP_MAPS, setupSteps } = require('../src/setup-steps.cjs')
const { readKv3, resourceBlocks } = require('../src/kv3.cjs')
const TABLES = require('../src/setup-needs.json')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const library = path.join(root, 'no-library-here')
const all = SETUP_MAPS.map(map => map.code)

/** Made-up KeyValues3, version 4 and not packed: texts, numbers, lists and objects. */
function kv3(root) {
  const strings = [], ints = [], doubles = [], types = []
  const text = value => { if (!strings.includes(value)) strings.push(value); return strings.indexOf(value) }
  const put = value => {
    if (value === null) types.push(1)
    else if (typeof value === 'boolean') types.push(value ? 13 : 14)
    else if (typeof value === 'string') { types.push(6); ints.push(text(value)) }
    else if (Number.isInteger(value)) { types.push(11); ints.push(value) }
    else if (typeof value === 'number') { types.push(5); doubles.push(value) }
    else if (Array.isArray(value)) { types.push(8); ints.push(value.length); value.forEach(put) }
    else { types.push(9); const rows = Object.entries(value); ints.push(rows.length); for (const [name, one] of rows) { ints.push(text(name)); put(one) } }
  }
  put(root)
  const words = Buffer.alloc((ints.length + 1) * 4), wide = Buffer.alloc(doubles.length * 8)
  ;[strings.length, ...ints].forEach((value, index) => words.writeInt32LE(value, index * 4))
  doubles.forEach((value, index) => wide.writeDoubleLE(value, index * 8))
  const names = Buffer.concat([...strings.map(value => Buffer.from(`${value}\0`)), Buffer.from(types)])
  const body = Buffer.concat([words, Buffer.alloc((8 - words.length % 8) % 8), wide, names, Buffer.from([0, 0xdd, 0xee, 0xff])])
  const head = Buffer.alloc(72)
  head[0] = 4
  head.write('3VK', 1, 'latin1')
  head.writeUInt32LE(ints.length + 1, 32)
  head.writeUInt32LE(doubles.length, 36)
  head.writeUInt32LE(names.length, 40)
  head.writeUInt32LE(body.length, 48)
  return Buffer.concat([head, body])
}
/** A compiled resource of made-up blocks. */
function resource(blocks) {
  const rows = Object.entries(blocks), head = Buffer.alloc(16 + rows.length * 12)
  head.writeUInt32LE(8, 8)
  head.writeUInt32LE(rows.length, 12)
  let at = head.length
  rows.forEach(([kind, data], index) => {
    const row = 16 + index * 12
    head.write(kind, row, 'latin1')
    head.writeUInt32LE(at - row - 4, row + 4)
    head.writeUInt32LE(data.length, row + 8)
    at += data.length
  })
  head.writeUInt32LE(at, 0)
  return Buffer.concat([head, ...rows.map(row => row[1])])
}
const holds = value => resource({ DATA: kv3(value) })
/** A resource that refers to others. */
function links(...names) {
  const head = Buffer.alloc(8 + names.length * 16)
  head.writeUInt32LE(8, 0)
  head.writeUInt32LE(names.length, 4)
  let at = head.length
  names.forEach((name, index) => { const row = 8 + index * 16; head.writeUInt32LE(at - row - 8, row + 8); at += name.length + 1 })
  return resource({ RERL: Buffer.concat([head, Buffer.from(names.map(name => `${name}\0`).join(''))]) })
}
const material = (shader, textures, switches = {}) => holds({ m_shaderName: shader, m_intParams: Object.entries(switches).map(([m_name, m_nValue]) => ({ m_name, m_nValue })),
  m_textureParams: Object.entries(textures).map(([m_name, m_pValue]) => ({ m_name, m_pValue })) })
const group = more => ({ id: 'g', label: 'G', files: [], prefixes: [], maps: [], follow: true, ...more })
/** Follows the files of a made-up game to the end. */
function run(groups, game, maps = {}) {
  const reader = needsReader(groups, Object.keys(game)), asked = []
  let round = reader.first()
  for (const [code, files] of Object.entries(maps)) round.push(...reader.takeMap(code, Object.keys(files), name => files[name]))
  while (round.length) {
    asked.push(...round)
    round = round.flatMap(name => further(name) ? reader.take(name, game[name]) : [])
  }
  assert.equal(new Set(asked).size, asked.length, 'each name comes once')
  return { reader, asked: asked.sort(), missing: reader.missing() }
}

test('the made-up data of these tests reads back', () => {
  const value = { a: [1, -2, 0.5, 'x', { b: true, c: null }], text: 'x', empty: [] }
  assert.deepEqual(readKv3(resourceBlocks(holds(value)).DATA), value)
})

test('the groups name files in small letters, and every file by its whole name', () => {
  const groups = setupNeeds({ maps: all, library })
  assert.equal(new Set(groups.map(({ id }) => id)).size, groups.length)
  for (const { id, label, files, prefixes, maps, follow } of groups) {
    assert.ok(id && label && typeof follow === 'boolean')
    assert.ok(files.length + prefixes.length + maps.length, id)
    for (const name of files) assert.match(name, /^[a-z0-9_][a-z0-9_/.-]*\.(v[a-z]+_c|txt)$/)
    for (const name of prefixes) assert.match(name, /^[a-z0-9_][a-z0-9_/.*-]+$/)
  }
  assert.deepEqual(groups.flatMap(({ maps }) => maps), all)
})

test('the weapons are those the steps ask for, and a finish is never among them', () => {
  const steps = setupSteps({ game: 'g', library, work: 'w', scripts: 's', maps: all, tools: { python: 'p', s2v: 's', addon: 'a', ffmpeg: 'f' } })
  const { args } = steps.find(({ id }) => id === 'shared-sounds').commands[0], slots = args[args.indexOf('--slots') + 1].split(',')
  const weapons = setupNeeds({ maps: all, library }).filter(({ id }) => /^weapon-\d/.test(id))
  assert.deepEqual(weapons.map(({ id }) => id), slots.map(slot => `weapon-${slot}`))
  assert.ok(weapons.every(({ files, prefixes }) => ![...files, ...prefixes].some(name => name.includes('paints'))))
})

test('every weapon and any map can be had by itself', () => {
  for (const { slot, name, model } of TABLES.weapons) {
    const needs = weaponNeeds(slot)
    assert.deepEqual([needs.id, needs.label, needs.files[0]], [`weapon-${slot}`, name, `${model}.vmdl_c`])
    assert.ok(needs.prefixes.length && needs.files.some(file => file.endsWith('.vsnd_c')) || needs.sounds.events.length + needs.sounds.clips.length + (needs.sounds.weapon ? 1 : 0), name)
  }
  assert.throws(() => weaponNeeds(999), /no weapon in slot 999/)
  assert.deepEqual(mapNeeds('de_nuke', 'Nuke').map(({ id, label, maps }) => [id, label, maps]), [['de_nuke', 'Nuke', ['de_nuke']], ['de_nuke-pictures', 'Nuke: its picture and radar', []]])
})

test('steps that are done already need nothing', () => {
  const ids = steps => setupNeeds({ maps: ['de_mirage'], library, steps }).map(({ id }) => id)
  assert.deepEqual(ids(['de_mirage-light']), ['game', 'de_mirage'])
  assert.deepEqual(ids(['extras-sounds']), ['game', 'world-sounds'])
  assert.ok(ids(['shared-export']).includes('players') && !ids(['shared-export']).includes('de_mirage'))
})

test('a model brings its materials, and those the textures that are used', () => {
  const game = {
    'm/gun.vmdl_c': links('m/gun.vmat', 'm/old/body.vmat', 'm/shot.vpcf', 'm/not-there.vmat'),
    'm/gun.vmat_c': material('paint.vfx', { g_tColor: 'm/colour.vtex', g_tNormal: 'm/normal.vtex', g_tStickerWepInputs: 'm/sticker.vtex', g_tLayer2Color: 'm/second.vtex' }),
    'm/old/body.vmat_c': material('paint.vfx', { g_tColor: 'm/other.vtex' }), 'm/shot.vpcf_c': links(), 'm/colour.vtex_c': 0, 'm/normal.vtex_c': 0, 'm/sticker.vtex_c': 0, 'm/second.vtex_c': 0, 'm/other.vtex_c': 0,
  }
  const files = ['m/gun.vmdl_c']
  const found = run([group({ files, textures: 'model', bare: ['m/old/'] })], game)
  assert.deepEqual(found.asked, ['m/colour.vtex_c', 'm/gun.vmat_c', 'm/gun.vmdl_c', 'm/normal.vtex_c', 'm/old/body.vmat_c'])
  assert.deepEqual(found.missing, ['m/not-there.vmat'])
  // On a wall only colour and cover count.
  assert.ok(!run([group({ files, textures: 'decal', bare: ['m/old/'] })], game).asked.includes('m/normal.vtex_c'))
  // Without following only the file itself.
  assert.deepEqual(run([group({ files, follow: false })], game).asked, files)
})

test('a beginning of a name may leave out the name of one folder', () => {
  const game = { 'a/one/hold/x.vnmclip_c': holds({}), 'a/two/hold/y.vnmclip_c': holds({}), 'a/two/deep/hold/z.vnmclip_c': holds({}), 'a/two/other/x.vnmclip_c': holds({}) }
  const found = run([group({ prefixes: ['a/*/hold/', 'b/'], follow: false })], game)
  assert.deepEqual(found.asked, ['a/one/hold/x.vnmclip_c', 'a/two/hold/y.vnmclip_c'])
  assert.deepEqual(found.missing, ['b/'])
})

test('a movement brings its skeletons', () => {
  const game = { 'a/run.vnmclip_c': holds({ m_skeleton: 'b/body.vnmskel', m_secondaryAnimations: [{ m_skeleton: 'b/gun.vnmskel' }] }), 'b/body.vnmskel_c': links(), 'b/gun.vnmskel_c': links(), 'b/other.vnmskel_c': links() }
  assert.deepEqual(run([group({ prefixes: ['a/'], follow: false })], game).asked, ['a/run.vnmclip_c', 'b/body.vnmskel_c', 'b/gun.vnmskel_c'])
})

test('a weapon brings the sounds of its clips and shots, whichever table comes last', () => {
  const clips = 'animation/anims/viewmodel/gun/', table = 'soundevents/game_sounds_weapons.vsndevts_c', weapons = 'scripts/weapons.vdata_c'
  const game = {
    [`${clips}draw.vnmclip_c`]: holds({ m_events: [{ _class: 'CNmSoundEvent', m_name: 'Gun.Draw' }, { _class: 'CNmOther', m_name: 'Gun.Never' }] }),
    [`${clips}look.vnmclip_c`]: holds({ m_events: [{ _class: 'CNmSoundEvent', m_name: 'Gun.Look' }] }),
    [table]: holds({ 'Gun.Draw': { vsnd_files_track_01: ['sounds/draw.vsnd'] }, 'Gun.Look': { vsnd_files: 'sounds/look.vsnd' }, 'Gun.Never': { vsnd_files: 'sounds/never.vsnd' },
      'Gun.Single': { vsnd_files: ['sounds/shot1.vsnd', 'sounds/shot2.vsnd', 'sounds/lost.vsnd'] }, 'Gun.Hit': { vsnd_files: 'sounds/hit.vsnd' } }),
    [weapons]: holds({ weapon_gun: { m_aShootSounds: { SINGLE: 'Gun.Single' } }, weapon_other: { m_aShootSounds: { SINGLE: 'Gun.Never' } } }),
    ...Object.fromEntries(['draw', 'look', 'never', 'shot1', 'shot2', 'hit'].map(name => [`sounds/${name}.vsnd_c`, 0])),
  }
  const gun = group({ prefixes: [clips], files: [table, weapons], sounds: { events: ['Gun.Hit'], clips: [`${clips}draw.vnmclip_c`], weapon: 'weapon_gun' } })
  for (const back of [false, true]) {
    const reader = needsReader([gun], Object.keys(game)), names = reader.first().filter(further), late = [...names]
    for (const name of back ? late.reverse() : late) for (const more of reader.take(name, game[name])) assert.ok(!further(more))
    const missing = reader.missing()
    assert.deepEqual([...reader.of('g')].filter(name => name.startsWith('sounds/')).sort(), ['draw', 'hit', 'shot1', 'shot2'].map(name => `sounds/${name}.vsnd_c`))
    assert.deepEqual(missing, ['sounds/lost.vsnd'])
  }
})

test('sounds from far away come with those they inherit and those they start', () => {
  const game = {
    'soundevents/a.vsndevts_c': holds({ 'Gun.Far': { base: 'Gun.Base', enable_child_events: true, soundevent_01: 'Gun.Tail' }, 'Else.Far': { vsnd_files: 'sounds/else.vsnd' } }),
    'soundevents/b.vsndevts_c': holds({ 'Gun.Base': { vsnd_files: ['sounds/base.vsnd', 'sounds/null.vsnd'] }, 'Gun.Tail': { vsnd_files: 'sounds/tail.vsnd' } }),
    'sounds/base.vsnd_c': 0, 'sounds/tail.vsnd_c': 0, 'sounds/else.vsnd_c': 0, 'sounds/null.vsnd_c': 0,
  }
  const found = run([group({ prefixes: ['soundevents/'], follow: false, sounds: { events: [], patterns: ['Gun\\.Far'], clips: [], inherited: true } })], game)
  assert.deepEqual(found.asked.filter(name => name.startsWith('sounds/')), ['sounds/base.vsnd_c', 'sounds/tail.vsnd_c'])
})

test('a map brings what its walls and its entities name, but not what lies in its own archive', () => {
  const game = { 'materials/wall.vmat_c': material('paint.vfx', { g_tColor: 'materials/wall.vtex' }), 'materials/wall.vtex_c': 0, 'materials/sky.vmat_c': material('sky.vfx', {}), 'models/door.vmdl_c': links(), 'maps/m/own.vmdl_c': links(), 'models/other.vmdl_c': links() }
  const inside = { 'maps/m/world.vwnod_c': links('maps/m/own.vmdl'), 'maps/m/own.vmdl_c': links('materials\\Wall.vmat'), 'maps/m/entities/default_ents.vents_c': holds({ m_entities: [{ model: 'models/door.vmdl', skyname: 'materials/sky.vmat', message: 'any text' }] }) }
  const found = run([group({ maps: ['m'], textures: 'model' }), group({ id: 'other', files: ['models/other.vmdl_c'] })], game, { m: inside })
  assert.deepEqual([...found.reader.of('g')].sort(), ['materials/sky.vmat_c', 'materials/wall.vmat_c', 'materials/wall.vtex_c', 'models/door.vmdl_c'])
  assert.deepEqual([...found.reader.of('other')], ['models/other.vmdl_c'])
  assert.deepEqual(found.missing, [])
})

test('bullet marks come by the surfaces they are for', () => {
  const game = { 'scripts/decalgroups.vdata_c': holds({ 'Impact.Wood': { m_vecOptions: [{ m_hMaterial: 'decals/wood.vmat' }] }, 'Impact.Snow': { m_vecOptions: [{ m_hMaterial: 'decals/snow.vmat' }] } }),
    'decals/wood.vmat_c': material('decal.vfx', {}), 'decals/snow.vmat_c': material('decal.vfx', {}) }
  assert.deepEqual(run([group({ files: ['scripts/decalgroups.vdata_c'], decals: ['Wood'] })], game).asked, ['decals/wood.vmat_c', 'scripts/decalgroups.vdata_c'])
})

test('of a pixel shader only the programs of the materials are wanted', () => {
  // Three switches: programs 0 to 7, of which the shader has all but 3. Each program is 10 bytes.
  const ids = [0, 1, 2, 4, 5, 6, 7], features = holds({ m_programData: { m_staticComboArray: [{ m_szName: 'F_LAYERS' }, { m_szName: 'F_CUT' }, { m_szName: 'F_BLEND' }] } })
  const combo = (m_iFeatureIndex, m_nMax, m_nComboIndexValue) => ({ m_iFeatureIndex, m_nMin: 0, m_nMax, m_nComboIndexValue })
  const head = holds({ m_staticComboArray: [combo(1, 1, 1), combo(0, 1, 2), combo(2, 1, 4), combo(-1, 1, 8)], m_staticComboIDs: ids, m_staticComboData: ids.map((_, row) => ({ m_nByteCodeDataIdx: row })),
    m_byteCodeData: ids.map((_, row) => ({ m_nOffs: row * 10, m_nSize: 10 })) })
  const pixel = Buffer.concat([head, Buffer.alloc(70, 1)]), name = 'shaders/vfx/paint_vulkan_60_ps.vcs'
  const game = { 'a.vmat_c': material('paint.vfx', {}, { F_CUT: 1 }), 'b.vmat_c': material('paint.vfx', {}, { F_BLEND: 3 }), [name]: pixel, 'shaders/vfx/paint_vulkan_60_features.vcs': features,
    'shaders/vfx/paint_vulkan_50_features.vcs': features, 'shaders/vfx/paint_vulkan_50_ps.vcs': pixel, 'shaders/vfx/paint_pcgl_60_ps.vcs': pixel }
  const { reader, asked } = run([group({ files: ['a.vmat_c'] }), group({ id: 'h', files: ['b.vmat_c'] })], game)
  assert.deepEqual(asked, ['a.vmat_c', 'b.vmat_c', 'shaders/vfx/paint_vulkan_60_features.vcs'])
  assert.deepEqual(reader.parted(), [name])
  assert.ok(reader.of('h').has(name))
  const h = head.length, at = row => [h + row * 10, h + row * 10 + 10]
  assert.deepEqual(reader.parts(name, Buffer.alloc(0), pixel.length), { head: 4 })
  assert.deepEqual(reader.parts(name, pixel.subarray(0, 4), pixel.length), { head: h })
  // F_BLEND has more positions than the program, so both of its programs are taken.
  assert.deepEqual(reader.parts(name, pixel.subarray(0, h), pixel.length), { ranges: [[0, h], at(0), at(1), at(3)] })
  assert.deepEqual(reader.parts(name, pixel.subarray(0, h), pixel.length, 'g'), { ranges: [[0, h], at(1)] })
  // There is no program 3: one of the two switches is off then.
  const both = run([group({ files: ['c.vmat_c'] })], { ...game, 'c.vmat_c': material('paint.vfx', {}, { F_CUT: 1, F_LAYERS: 1 }) }).reader
  assert.deepEqual(both.parts(name, pixel.subarray(0, h), pixel.length), { ranges: [[0, h], at(1), at(2)] })
  // Another way of writing it, or a file that is too short: then the whole of it.
  assert.deepEqual(reader.parts(name, Buffer.alloc(90, 1), 90), { ranges: [[0, 90]] })
  assert.deepEqual(reader.parts(name, pixel.subarray(0, h), h + 5), { ranges: [[0, h + 5]] })
})

test('the table of names is the one the scripts of the steps give', { skip: pythonMissing('numpy', 'PIL') }, () => {
  const result = spawnSync(python, ['-X', 'utf8', path.join(root, 'tools/setup/needs-tables.py'), '--check'], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  assert.equal(result.status, 0, result.stderr)
})

test('for weapons that are added only their own files are wanted, and nothing of the first ones', () => {
  assert.deepEqual(setupNeeds({ maps: [], weapons: [53, 75], library }), [setupNeeds({ maps: all, library }).find(group => group.id === 'game'), weaponNeeds(53, ['weapon-53']), weaponNeeds(75, ['weapon-75'])])
  assert.deepEqual(setupNeeds({ maps: [], weapons: [53, 75], library, steps: ['weapon-75'] }).map(group => group.id), ['game', 'weapon-75'])
  const more = setupNeeds({ maps: ['de_mirage'], weapons: [53], library }), without = setupNeeds({ maps: ['de_mirage'], library })
  assert.deepEqual(more.filter(group => group.id !== 'weapon-53'), without)
  assert.equal(more.length, without.length + 1)
})
