import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sizeText } from '../src/setup-panel.mjs'
import { python, pythonMissing } from './python.mjs'

const { LATER_WEAPONS, NODE_SCRIPTS, OFFERED_MAPS, OFFERED_WEAPONS, SETUP_MAPS, laterInstalled, madeBySetup, mapCosts, mapInTheWay, mapInstalled, setupFreeBytes, setupKeptBytes, setupSteps, steamBytes, takesWeapons } = createRequire(import.meta.url)('../src/setup-steps.cjs')
const { standardMaps } = createRequire(import.meta.url)('../src/prepared-catalog.cjs')
const scripts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools')
const NEEDS_PYTHON = { skip: pythonMissing() }
const codes = SETUP_MAPS.map(map => map.code)

test('the app offers only maps and weapons that were made for real', () => {
  assert.equal(OFFERED_MAPS[0].code, 'de_mirage', 'a new player begins with it')
  assert.equal(new Set(OFFERED_MAPS).size, OFFERED_MAPS.length)
  assert.deepEqual(new Set(OFFERED_WEAPONS.map(row => row.kind)), new Set(['knife', 'grenade']))
  assert.ok(OFFERED_MAPS.every(map => SETUP_MAPS.includes(map)) && OFFERED_WEAPONS.every(row => LATER_WEAPONS.includes(row)))
})


function scratch(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'setup-steps-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}
const put = (file, content = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content)); return file }
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const inside = (folder, file) => { const way = path.relative(folder, file); return way !== '' && !way.startsWith('..') && !path.isAbsolute(way) }
const list = (library, maps = codes, weapons = undefined) => setupSteps({ game: path.join(library, 'game'), library, work: path.join(library, 'setup', 'work'), scripts, maps, weapons,
  tools: { python: 'C:/t/python.exe', s2v: 'C:/t/s2v.exe', addon: 'C:/t/addon', ffmpeg: 'C:/t/ffmpeg.exe' } })
const py = (script, args, env = {}) => spawnSync(python, [path.join(scripts, script), ...args], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env } })

test('every map of the game in the list can be made, but for the three the game has only half of', () => {
  assert.deepEqual(codes.slice(0, 2), ['de_mirage', 'de_dust2'])
  const listed = standardMaps.filter(map => map.external && /^(de|cs|ar)_/.test(map.code))
  assert.deepEqual(listed.map(map => map.code).filter(code => !codes.includes(code)).sort(), ['de_debris', 'de_eldorado', 'de_poseidon'])
  for (const map of SETUP_MAPS) assert.deepEqual(map, { code: map.code, id: standardMaps.find(row => row.code === map.code).id, name: standardMaps.find(row => row.code === map.code).name })
})

test('each map says what it takes itself, and a large one more than Mirage', () => {
  const alone = { shared: false }, sizes = codes.map(code => [steamBytes([code], alone), setupFreeBytes([code], alone), setupKeptBytes([code], alone)])
  for (const [index, [steam, free, kept]] of sizes.entries()) {
    assert.ok([steam.download, steam.pieces, steam.folder, free, kept].every(bytes => Number.isFinite(bytes) && bytes > 0), codes[index])
    assert.ok(steam.pieces > steam.download && free > kept && setupFreeBytes([codes[index]], { ...alone, steam: true }) > free, codes[index])
  }
  assert.equal(new Set(sizes.map(([steam]) => steam.download)).size, codes.length, 'none has the size of another')
  assert.ok(setupFreeBytes(['de_cache'], alone) > setupFreeBytes(['de_mirage'], alone))
})

test('one map says the same in the list as in the sum', () => {
  for (const code of codes) {
    const { download, size, seconds } = mapCosts(code)
    assert.deepEqual([download, size], [steamBytes([code], { shared: false }).download, setupKeptBytes([code], { shared: false })], code)
    assert.equal(seconds, setupSteps({ game: 'g', library: 'l', work: 'w', scripts, maps: [code], tools: {} }).filter(step => step.map || step.id === 'check').reduce((sum, step) => sum + step.weight, 0), code)
  }
})

test('the README says the same about each map', () => {
  const text = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  // Mirage is there as the first map, with what all maps share.
  for (const { code, name } of OFFERED_MAPS.slice(1)) {
    const { download, size, seconds } = mapCosts(code)
    const row = `| ${[name, sizeText(download), sizeText(setupFreeBytes([code], { shared: false, steam: true })), sizeText(size), `${Math.ceil(seconds / 60)} minutes`].join(' | ')} |`
    assert.ok(text.includes(row), `README.md needs this row: ${row}`)
  }
  for (const { code, name } of SETUP_MAPS) if (!OFFERED_MAPS.some(map => map.code === code)) assert.ok(!text.includes(`| ${name} |`), `${name} is not offered`)
})

test('several maps from Steam need the room of the largest one while they are made, not that of all files', () => {
  const alone = { shared: false, steam: true }, all = setupFreeBytes(codes, alone)
  assert.ok(all >= Math.max(...codes.map(code => setupFreeBytes([code], alone))))
  assert.ok(all < setupKeptBytes(codes, alone) + Math.max(...codes.map(code => setupFreeBytes([code], alone))))
  assert.ok(all < steamBytes(codes, alone).pieces / 1.5)
  // What is here of the first one saves nothing for the second.
  assert.ok(setupFreeBytes(['de_mirage', 'de_cache'], { ...alone, kept: true }) > setupFreeBytes(['de_cache'], alone))
})

test('Mirage comes first, on weapons and players all maps share', t => {
  const steps = list(path.join(scratch(t), 'Müller & Söhne'))
  const ids = steps.map(step => step.id)
  assert.equal(new Set(ids).size, ids.length)
  const at = id => { assert.ok(ids.includes(id), id); return ids.indexOf(id) }
  assert.ok(at('shared-install') < at('de_mirage-read'))
  assert.ok(at('de_mirage-install') < at('extras-hud'))
  assert.ok(at('extras-sounds') < at('de_dust2-read'))
  assert.equal(ids.filter(id => id.startsWith('shared-') || id.startsWith('extras-')).length, 8)
})

test('every step says what it is, what it leaves and where, and works only in its own folders', t => {
  const library = scratch(t), work = path.join(library, 'setup', 'work')
  for (const step of list(library)) {
    assert.match(step.label, /^[A-Z][\w :,-]+$/, step.id)
    assert.ok(step.weight > 0 && step.weight <= 700 && Number.isFinite(step.freeBytes) && typeof step.heavy === 'boolean', step.id)
    assert.ok(step.map === null || codes.includes(step.map), step.id)
    assert.ok(step.outputs.length && step.outputs.every(file => path.isAbsolute(file) && inside(library, file)), step.id)
    for (const folder of step.cleanup ?? []) assert.ok(inside(work, folder), step.id)
    for (const { program, args, stdout } of step.commands) {
      assert.ok(['python', 'node', 's2v'].includes(program))
      assert.ok(args.every(arg => typeof arg === 'string' && !arg.includes('undefined')), `${step.id}: ${args.join(' ')}`)
      if (stdout) assert.ok(inside(work, stdout))
      if (program !== 's2v') assert.ok(existsSync(args[0]), args[0])
    }
  }
})

test('the package is told about every Node script the steps run', t => {
  const used = list(scratch(t)).flatMap(step => step.commands).filter(command => command.program === 'node').map(({ args }) => path.relative(scripts, args[0]).replaceAll('\\', '/'))
  assert.deepEqual([...new Set(used)].sort(), [...NODE_SCRIPTS].sort())
})

test('the weapons cover what both teams and the bots start with', t => {
  const step = list(scratch(t)).find(step => step.id === 'shared-weapons')
  const slots = step.outputs.map(file => Number(/slot-(\d+)\.glb$/.exec(file)[1]))
  // match.mjs: the AK-47 for everybody, Glock-18 or USP-S, the knife of the team; the menu offers the rest.
  for (const slot of [0, 1, 45, 34, 35, 32, 43, 44, 37, 38, 39, 40, 41]) assert.ok(slots.includes(slot), `slot ${slot}`)
  const { slots: known } = read(path.join(scripts, 'cs2/base/slots.json'))
  assert.ok(slots.every(slot => known.some(row => row.slot === slot)))
})

test('a library from before the set-up keeps its Mirage and gives its weapons to the next map', t => {
  const library = scratch(t), mirage = path.join(library, 'maps', 'de_mirage')
  put(path.join(mirage, 'scene.glb'))
  put(path.join(mirage, 'map-manifest.json'), { scene: { file: 'scene.glb' }, armory: [{ slot: 0 }], teamModels: { t: {}, ct: {} } })
  assert.equal(mapInstalled(library, 'de_mirage'), true)
  assert.equal(mapInstalled(library, 'de_dust2'), false)
  const steps = list(library, ['de_dust2'])
  assert.ok(steps.every(step => step.id === 'check' || step.map === 'de_dust2'))
  const install = steps.find(step => step.id === 'de_dust2-install').commands.find(({ args }) => args[0].endsWith('install-cs-map.py'))
  assert.equal(install.args.at(-1), mirage)
  // One the set-up made takes them from shared/, and makes them again when that is gone.
  put(path.join(mirage, 'made-by-setup.json'), {})
  assert.ok(list(library, ['de_dust2']).some(step => step.id === 'shared-weapons'))
})

test('what all maps share is marked, and stays as it is when a map is added', t => {
  const library = scratch(t), both = list(library)
  assert.deepEqual(both.filter(step => step.once).map(step => step.id), both.filter(step => /^(shared|extras)-/.test(step.id)).map(step => step.id))
  const mirage = path.join(library, 'maps', 'de_mirage')
  put(path.join(library, 'shared', 'shared.json'), {})
  for (const [name, content] of [['scene.glb', 'x'], ['made-by-setup.json', {}], ['map-manifest.json', { scene: { file: 'scene.glb' }, armory: [{ slot: 0 }], teamModels: {} }]]) put(path.join(mirage, name), content)
  const later = list(library, ['de_dust2'])
  // The pictures of the weapons are taken from any map: that one is named, so the job can leave it out when it looks whether they were made.
  const same = step => step.any ? { ...step, any: '', commands: JSON.stringify(step.commands).replaceAll(JSON.stringify(step.any), '') } : step
  for (const step of both.filter(step => step.once)) assert.deepEqual(same(later.find(other => other.id === step.id)), same(step), step.id)
  assert.deepEqual(both.filter(step => step.any).map(step => [step.id, step.any]), [['extras-hud', 'de_mirage']])
})

test('the files from Steam count for the space, until they are there', () => {
  const one = ['de_mirage'], next = { shared: false }
  assert.ok(steamBytes(one).download > steamBytes(one, next).download)
  assert.equal(steamBytes(['de_mirage', 'de_dust2']).download, steamBytes(one).download + steamBytes(['de_dust2'], next).download, 'the weapons come once')
  assert.ok(setupFreeBytes(one, { steam: true }) >= steamBytes(one).pieces + steamBytes(one).folder)
  assert.equal(setupFreeBytes(one, { steam: true, kept: true }), setupFreeBytes(one))
  assert.ok(setupFreeBytes(['de_dust2'], next) < setupFreeBytes(['de_dust2']))
  assert.ok(setupKeptBytes(one) < setupFreeBytes(one) && setupKeptBytes(['de_dust2'], next) < setupKeptBytes(['de_dust2']))
})

test('a folder is in the way when neither the set-up made it nor a whole map is in it', t => {
  const library = scratch(t), pack = path.join(library, 'maps', 'de_dust2')
  const seen = () => [mapInstalled(library, 'de_dust2'), madeBySetup(library, 'de_dust2'), mapInTheWay(library, 'de_dust2')]
  assert.deepEqual(seen(), [false, false, null])
  mkdirSync(pack, { recursive: true })
  assert.deepEqual(seen(), [false, false, null])
  put(path.join(pack, 'scene.glb'))
  assert.deepEqual(seen(), [false, false, pack])
  put(path.join(pack, 'map-manifest.json'), { scene: { file: 'scene.glb' } })
  assert.deepEqual(seen(), [true, false, null])
  rmSync(path.join(pack, 'scene.glb'))
  put(path.join(pack, 'made-by-setup.json'), {})
  assert.deepEqual(seen(), [false, true, null])
})

test('a step clears its own scratch folder before a program that would use what is left there', t => {
  const library = scratch(t), work = path.join(library, 'setup', 'work')
  for (const step of list(library)) {
    const cleared = []
    for (const { args, cwd } of step.commands) {
      if (args[1] === 'clear') { cleared.push(...args.slice(3)); continue }
      for (const [index, name] of args.entries()) {
        if (!['--work', '--cache'].includes(name)) continue
        // The packed pictures are written under another name first, so what is there is whole.
        if (path.basename(args[index + 1]) === 'textures') continue
        assert.ok(cleared.some(folder => folder === args[index + 1] || inside(folder, args[index + 1])), `${step.id}: ${path.relative(work, args[index + 1])}`)
      }
      if (cwd && cwd !== work) assert.ok(inside(work, cwd))
    }
  }
})

test('the disk space grows with the maps and covers every step', t => {
  assert.ok(setupFreeBytes(['de_mirage']) <= setupFreeBytes(codes))
  for (const step of list(scratch(t))) assert.ok(step.freeBytes < setupFreeBytes([step.map ?? 'de_mirage']), step.id)
})

test('a finished map moves into the library, and one the player installed is left alone', NEEDS_PYTHON, t => {
  const library = scratch(t), maps = path.join(library, 'maps')
  const build = name => { put(path.join(library, 'work', 'de_mirage', 'map-manifest.json'), { armory: [{ slot: 0 }], name }); return path.join(library, 'work', 'de_mirage') }
  const place = () => py('setup/work.py', ['place', path.join(library, 'work', 'de_mirage'), maps])
  build('first')
  assert.equal(place().status, 0)
  assert.equal(read(path.join(maps, 'de_mirage', 'map-manifest.json')).name, 'first')
  build('second')
  assert.equal(place().status, 0)
  assert.equal(read(path.join(maps, 'de_mirage', 'map-manifest.json')).name, 'second')
  rmSync(path.join(maps, 'de_mirage', 'made-by-setup.json'))
  build('third')
  const refused = place()
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /was not made by the set-up/)
  assert.equal(read(path.join(maps, 'de_mirage', 'map-manifest.json')).name, 'second')
})

test('only files of the work folder are ever cleared', NEEDS_PYTHON, t => {
  const folder = scratch(t), work = path.join(folder, 'work')
  const [old, file, other] = [path.join(work, 'old', 'a.txt'), path.join(work, 'b.txt'), path.join(folder, 'other', 'c.txt')].map(name => put(name))
  assert.equal(py('setup/work.py', ['clear', work, path.dirname(old), file, path.join(work, 'not-there')]).status, 0)
  assert.ok(!existsSync(old) && !existsSync(file))
  for (const target of [path.dirname(other), work, path.join(work, '..', 'other')]) assert.equal(py('setup/work.py', ['clear', work, target]).status, 1)
  assert.ok(existsSync(other))
})

test('pictures are added to the library, never replaced, and left out when the game has moved them', t => {
  const folder = scratch(t), made = path.join(folder, 'made'), library = path.join(folder, 'library')
  const overviews = 'assets/scaleform/overviews/overviews.json'
  put(path.join(made, 'assets/scope/circle.png'), 'new')
  put(path.join(made, 'assets/utility/noise.png'))
  put(path.join(made, 'assets/blood-decals/blood-atlas.png'))
  put(path.join(made, overviews), { de_mirage: { scale: 9 }, de_dust2: { scale: 4.4 } })
  put(path.join(library, 'assets/scope/circle.png'), 'mine')
  put(path.join(library, overviews), { de_mirage: { scale: 5 } })
  const table = put(path.join(folder, 'utility.mjs'), 'export const SPRITES = { fire: 3 }, SPRITE_COLUMNS = 16, SPRITE_ROWS = 14, SPRITE_FRAMES = 16;')
  const run = spawnSync(process.execPath, [path.join(scripts, 'setup/place-files.mjs'), made, library, '--table', `utility=${table}`,
    '--table', `blood-decals=${path.join(scripts, '../src/blood-decal-table.mjs')}`], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(readFileSync(path.join(library, 'assets/scope/circle.png'), 'utf8'), 'mine')
  assert.ok(!existsSync(path.join(library, 'assets/utility')))
  assert.ok(existsSync(path.join(library, 'assets/blood-decals/blood-atlas.png')))
  assert.deepEqual(read(path.join(library, overviews)), { de_mirage: { scale: 5 }, de_dust2: { scale: 4.4 } })
})

test('a map takes its weapons and players from the shared folder, and without one from Mirage', NEEDS_PYTHON, t => {
  const folder = scratch(t), maps = path.join(folder, 'maps'), prepared = path.join(folder, 'prepared')
  const point = { x: 1, y: 2, z: 3 }
  put(path.join(prepared, 'scene.glb'))
  put(path.join(prepared, 'zones.json'), { codename: 'de_dust2', teams: { t: Array(5).fill(point), ct: Array(5).fill(point) } })
  const vpk = put(path.join(folder, 'de_dust2.vpk'))
  const source = (root, name) => {
    for (const file of ['source-armory/slot-0.glb', 'source-armory/slot-0-pov.glb', 'source-audio/ak47.wav', 'source-teams/t.glb', 'source-teams/ct.glb']) put(path.join(root, file), `${name} ${file}`)
    return { armory: [{ slot: 0, name, file: 'source-armory/slot-0.glb', firstPerson: { file: 'source-armory/slot-0-pov.glb' } }],
      armoryAudio: [{ slot: 0, fire: [{ file: 'source-audio/ak47.wav' }] }], teamModels: { t: { file: 'source-teams/t.glb' }, ct: { file: 'source-teams/ct.glb' } } }
  }
  const install = (...more) => {
    const run = py('cs2/install-cs-map.py', [prepared, '-', maps, 'de_dust2', 'Dust II', vpk, ...more])
    return run.status ? run.stderr : read(path.join(maps, 'de_dust2', 'map-manifest.json')).armory[0].name
  }
  assert.match(install(), /Build them first/)
  const shared = path.join(folder, 'shared')
  put(path.join(shared, 'shared.json'), source(shared, 'shared'))
  assert.equal(install(), 'shared')
  assert.equal(statSync(path.join(maps, 'de_dust2', 'source-teams', 'ct.glb')).ino, statSync(path.join(shared, 'source-teams', 'ct.glb')).ino)
  put(path.join(maps, 'de_mirage', 'map-manifest.json'), source(path.join(maps, 'de_mirage'), 'mirage'))
  assert.equal(install(), 'mirage')
  assert.equal(install('--shared', shared), 'shared')
})

test('the shared folder gets no sounds of a weapon that could not be made', NEEDS_PYTHON, t => {
  const folder = scratch(t), stage = path.join(folder, 'stage'), sounds = path.join(folder, 'sounds'), players = path.join(folder, 'players'), shared = path.join(folder, 'shared')
  for (const name of ['slot-0', 'slot-0-pov', 'slot-52', 'slot-52-pov']) put(path.join(stage, 'source-armory', `${name}.glb`), name)
  for (const team of ['t', 'ct']) put(path.join(players, `${team}.glb`), team)
  const clip = name => {
    const bytes = readFileSync(put(path.join(sounds, 'wav', name), name))
    return { file: `source-audio/${name}`, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  put(path.join(sounds, 'armoryAudio.json'), [0, 51, 52].map(slot => ({ slot, fire: [clip(`${slot}-fire.wav`)] })))
  const run = py('cs2/base/install-base.py', ['--stage', stage, '--sounds', sounds, '--players', players, '--also', '51:M4A4,52:M4A1-S', '--shared', shared, '--apply'])
  assert.equal(run.status, 0, run.stderr)
  const { schema, armory, armoryAudio, teamModels } = read(path.join(shared, 'shared.json'))
  assert.equal(schema, 'cs-sim-shared-1')
  assert.deepEqual(armory.map(row => row.slot), [0, 52])
  assert.deepEqual(armoryAudio.map(row => row.slot), [0, 52])
  assert.ok(!existsSync(path.join(shared, 'source-audio', '51-fire.wav')))
  assert.ok(existsSync(path.join(shared, teamModels.ct.file)))
})

test('a weapon that is added is one step, without those of a map, and the same after them', t => {
  const library = scratch(t), work = path.join(library, 'setup', 'work')
  const [gun, knife, ...rest] = list(library, [], [53, 75])
  assert.deepEqual([rest.length, gun.id, gun.label, gun.weapon, gun.map, gun.heavy, knife.id, knife.heavy], [0, 'weapon-53', 'Making the Galil AR', 53, null, true, 'weapon-75', false])
  assert.ok(gun.freeBytes > knife.freeBytes && gun.weight > knife.weight)
  assert.deepEqual(gun.outputs, ['slot-53.glb', 'slot-53-pov.glb'].map(name => path.join(library, 'shared', 'source-armory', name)))
  assert.deepEqual(gun.cleanup, [path.join(work, 'weapon-53')], 'its scratch files go')
  for (const command of gun.commands) assert.ok(command.program === 'python' || command.program === 'node')
  const used = gun.commands.map(command => path.relative(scripts, command.args[0]).replaceAll('\\', '/'))
  assert.deepEqual(used, ['setup/work.py', 'setup/build-weapon.py', 'cs2/base/build-sounds.py', 'setup/add-weapon.py', 'cs2/render-weapon-icons.mjs'])
  for (const name of used) assert.ok(existsSync(path.join(scripts, name)), name)
  assert.deepEqual(gun.commands.map(command => Boolean(command.allowFail)), [false, false, false, false, true], 'only its picture may be missing')
  assert.ok(gun.commands.slice(1).every(command => command.args[command.args.indexOf('--slots') + 1] === '53'))
  assert.deepEqual(list(library, ['de_mirage'], [53]), [...list(library, ['de_mirage']), gun])
  assert.deepEqual(list(library, ['de_mirage'], []), list(library, ['de_mirage']))
})

test('every weapon the scripts can add can be picked, and says what it takes', { skip: pythonMissing('numpy', 'PIL') }, () => {
  const table = spawnSync(python, ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); from weapon_table import weapons; print(json.dumps([[row["slot"], row["name"], row["kind"]] for row in weapons().values()]))', path.join(scripts, 'setup')],
    { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' } })
  assert.equal(table.status, 0, table.stderr)
  const first = new Set([34, 35, 37, 38, 39, 40, 41, 43, 44, 45]), later = JSON.parse(table.stdout).filter(([slot]) => !first.has(slot)).sort((a, b) => a[0] - b[0])
  assert.deepEqual(LATER_WEAPONS.map(({ slot, name, kind }) => [slot, name, kind]).sort((a, b) => a[0] - b[0]), later)
  for (const { slot, download, size } of LATER_WEAPONS) assert.ok(download > 2 << 20 && size > 10 << 20 && size < 100 << 20, slot)
})

test('weapons count for the download and the room, with what all of them need only once', () => {
  const alone = { shared: false }, sum = (...slots) => steamBytes([], { ...alone, weapons: slots }).download, MB = 1024 ** 2
  assert.deepEqual([sum(), sum(53), sum(53, 60)], [0, (12 + 55) * MB, (12 + 55 + 47) * MB])
  assert.deepEqual([setupKeptBytes([], { ...alone, weapons: [53, 60] }), setupKeptBytes(['de_mirage'], { ...alone, weapons: [60] })], [(78 + 66) * MB, (220 + 66) * MB])
  assert.ok(setupFreeBytes([], { ...alone, weapons: [53] }) < 1024 ** 3, 'one gun does not need the room of a map')
  assert.ok(setupFreeBytes([], { ...alone, weapons: [53, 60] }) > setupFreeBytes([], { ...alone, weapons: [53] }))
  assert.ok(setupFreeBytes([], { ...alone, weapons: [53], steam: true }) > setupFreeBytes([], { ...alone, weapons: [53] }))
})

test('a weapon is there when every map of the set-up has it, and an older library takes none', t => {
  const library = scratch(t), rows = (...slots) => ({ armory: slots.map(slot => ({ slot })) })
  const map = (code, slots, own = true) => { put(path.join(library, 'maps', code, 'map-manifest.json'), rows(...slots)); if (own) put(path.join(library, 'maps', code, 'made-by-setup.json'), '{}') }
  map('de_other', [0], false)
  assert.deepEqual([takesWeapons(library), laterInstalled(library)], [false, []], 'made without the set-up')
  put(path.join(library, 'shared', 'shared.json'), rows(0, 53, 60))
  map('de_mirage', [0, 53, 60])
  map('de_dust2', [0, 53])
  assert.deepEqual([takesWeapons(library), laterInstalled(library)], [true, [0, 53]], 'one that did not reach all maps can be picked again')
  assert.deepEqual(laterInstalled(path.join(library, 'nothing')), [])
})
