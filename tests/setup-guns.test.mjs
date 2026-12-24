import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { locateDirectorMapArmory, readDirectorMap } from '../src/located-pack.cjs'
import { python, pythonMissing } from './python.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), scripts = path.join(root, 'tools')
const NEEDS_PYTHON = { skip: pythonMissing('numpy', 'PIL') }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const put = (file, content = 'x') => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content)); return file }
const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }
const py = (script, args) => spawnSync(python, [path.join(scripts, script), ...args], { encoding: 'utf8', env })
/** Python code beside the scripts of tools/setup. */
const code = (text, ...args) => {
  const run = spawnSync(python, ['-c', `import sys; sys.path[:0] = sys.argv[1:4]\n${text}`, ...['setup', 'cs2', 'cs2/base'].map(name => path.join(scripts, name)), ...args], { encoding: 'utf8', env })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout.trim()
}
const glb = text => { const body = Buffer.from(text), head = Buffer.alloc(12); head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8); return Buffer.concat([head, body]) }
const wav = text => { const body = Buffer.alloc(64); body.write('RIFF'); body.write('WAVE', 8); body.write(text, 44); return body }

/** Rows and files of weapons as they lie in shared/ and in a map: { slot: [name, { action: { file: text } }] }. */
function weaponFiles(folder, weapons, mark = '') {
  const file = (name, bytes) => { put(path.join(folder, name), bytes); return { file: name, sha256: hash(bytes) } }
  return {
    armory: Object.entries(weapons).map(([slot, [name]]) => ({ slot: Number(slot), name, ...file(`source-armory/slot-${slot}.glb`, glb(`${name}${mark}`)), firstPerson: file(`source-armory/slot-${slot}-pov.glb`, glb(`${name} pov${mark}`)) })),
    armoryAudio: Object.entries(weapons).map(([slot, [, sounds]]) => ({ slot: Number(slot), ...Object.fromEntries(Object.entries(sounds).map(([action, clips]) => [action, Object.entries(clips).map(([name, text]) => file(`source-audio/${name}`, wav(text)))])) })),
  }
}

/** A library as the set-up leaves it, with the AK-47 and a knife in two maps, and a third map of the player's own. */
function library(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'setup-guns-')), home = path.join(folder, 'Müller & Söhne', 'cs-sim'), shared = path.join(home, 'shared')
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const lists = { ...weaponFiles(shared, { 0: ['AK-47', { fire: { 'ak47-fire-0.wav': 'ak' } }], 34: ['T Default Knife', { hit: { 'knife-hit-0.wav': 'hit' } }] }),
    teamModels: Object.fromEntries(['t', 'ct'].map(team => { const bytes = glb(team); put(path.join(shared, 'source-teams', `${team}.glb`), bytes); return [team, { file: `source-teams/${team}.glb`, sha256: hash(bytes) }] })) }
  put(path.join(shared, 'shared.json'), { schema: 'cs-sim-shared-1', ...lists })
  const map = (name, mark) => {
    const pack = path.join(home, 'maps', name)
    for (const row of [...lists.armory.flatMap(row => [row, row.firstPerson]), ...lists.armoryAudio.flatMap(({ slot, ...actions }) => Object.values(actions).flat())]) {
      mkdirSync(path.dirname(path.join(pack, row.file)), { recursive: true })
      linkSync(path.join(shared, row.file), path.join(pack, row.file))
    }
    put(path.join(pack, 'scene.glb'), name)
    put(path.join(pack, 'map-manifest.json'), JSON.stringify({ schema: 'mvm-map-pack-1', name, codename: name, scene: { file: 'scene.glb', sha256: hash(name) }, armory: lists.armory, armoryAudio: lists.armoryAudio, layers: {} }, null, 2))
    if (mark) put(path.join(pack, 'made-by-setup.json'), { made: 1 })
    return pack
  }
  return { folder, home, shared, mirage: map('de_mirage', true), dust: map('de_dust2', true), own: map('de_nuke', false) }
}

/** What build-weapon.py and build-sounds.py leave for these weapons. */
function made(folder, weapons, mark) {
  const stage = path.join(folder, 'stage'), sounds = path.join(folder, 'sounds')
  const { armoryAudio } = weaponFiles(stage, weapons, mark)
  if (existsSync(path.join(stage, 'source-audio'))) { rmSync(sounds, { recursive: true, force: true }); mkdirSync(sounds); renameSync(path.join(stage, 'source-audio'), path.join(sounds, 'wav')) }
  put(path.join(sounds, 'armoryAudio.json'), armoryAudio)
  return ['--stage', stage, '--sounds', sounds]
}
const GALIL = { 53: ['Galil AR', { fire: { 'galilar-fire-0.wav': 'bang' }, equip: { 'galilar-equip.wav': 'draw' } }] }
const M9 = { 33: ['M9 Bayonet', { equip: { 'm9-equip.wav': 'm9' }, hit: { 'knife-hit-0.wav': 'another hit' } }] }
const add = (home, ...args) => py('setup/add-weapon.py', ['--library', home, ...args])
/** Every file with its inode and time, to see what was written. */
const files = folder => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name)).sort()
  .map(file => { const { ino, mtimeMs, size } = statSync(file, { bigint: false }); return [path.relative(folder, file), [ino, mtimeMs, size].join()] }))
const slots = pack => read(path.join(pack, 'map-manifest.json')).armory.map(row => row.slot)

test('a new weapon is put into shared/ and the maps of the set-up, and the app takes it from there', NEEDS_PYTHON, async t => {
  const { folder, home, shared, mirage, dust, own } = library(t)
  const before = files(own), manifest = read(path.join(mirage, 'map-manifest.json'))
  const stage = made(folder, { ...GALIL, ...M9 }), run = add(home, '--slots', '53,33', ...stage)
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(files(own), before, 'a map without the mark is not touched')
  for (const pack of [mirage, dust]) {
    assert.deepEqual(slots(pack), [0, 33, 34, 53])
    const now = read(path.join(pack, 'map-manifest.json'))
    assert.deepEqual(now.armoryAudio.map(row => row.slot), [0, 33, 34, 53])
    for (const row of [...now.armory.flatMap(entry => [entry, entry.firstPerson]), ...now.armoryAudio.flatMap(({ slot, ...actions }) => Object.values(actions).flat())]) {
      assert.equal(hash(readFileSync(path.join(pack, row.file))), row.sha256, row.file)
      assert.equal(statSync(path.join(pack, row.file)).ino, statSync(path.join(shared, row.file)).ino, `${row.file} is a hard link to shared/`)
    }
  }
  const now = read(path.join(mirage, 'map-manifest.json'))
  assert.deepEqual({ ...now, armory: null, armoryAudio: null }, { ...manifest, armory: null, armoryAudio: null })
  // The files in shared/ are its own: the stage is cleared or written anew later.
  assert.notEqual(statSync(path.join(shared, 'source-armory/slot-53.glb')).ino, statSync(path.join(folder, 'stage/source-armory/slot-53.glb')).ino)
  // The knives share their hit sounds. What the library has stays, and the new knife is told its hash.
  assert.deepEqual(readFileSync(path.join(shared, 'source-audio/knife-hit-0.wav')), wav('hit'))

  const documents = path.dirname(home)
  const located = await locateDirectorMapArmory(documents, 'local-mirage', [33, 53])
  assert.deepEqual(located.map(row => row.weaponSlot ?? -row.weaponPovSlot), [33, -33, 53, -53])
  assert.deepEqual((await readDirectorMap(documents, 'local-mirage', { armorySlots: [] })).filter(row => row.audioSlot === 33).map(row => row.audioAction).sort(), ['equip', 'hit'])
})

test('adding a weapon a second time writes nothing', NEEDS_PYTHON, t => {
  const { folder, home } = library(t), stage = made(folder, GALIL)
  assert.equal(add(home, '--slots', '53', ...stage).status, 0)
  const before = files(home)
  for (const args of [['--slots', '53', ...stage], ['--slots', '53'], []]) {
    const run = add(home, ...args)
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(files(home), before)
  }
})

test('a file is never written through its hard links', NEEDS_PYTHON, t => {
  const { folder, home, shared, mirage } = library(t)
  assert.equal(add(home, '--slots', '53', ...made(folder, GALIL)).status, 0)
  const elsewhere = path.join(folder, 'elsewhere.glb'), old = readFileSync(path.join(mirage, 'source-armory/slot-53.glb'))
  linkSync(path.join(mirage, 'source-armory/slot-53.glb'), elsewhere)
  assert.equal(add(home, '--slots', '53', ...made(folder, GALIL, ' after an update')).status, 0)
  assert.deepEqual(readFileSync(elsewhere), old)
  const now = readFileSync(path.join(mirage, 'source-armory/slot-53.glb'))
  assert.deepEqual(now, glb('Galil AR after an update'))
  assert.equal(read(path.join(mirage, 'map-manifest.json')).armory.at(-1).sha256, hash(now))
  assert.equal(statSync(path.join(mirage, 'source-armory/slot-53.glb')).ino, statSync(path.join(shared, 'source-armory/slot-53.glb')).ino)
})

test('a run that stops anywhere leaves lists that fit their files, and the next one goes on', NEEDS_PYTHON, t => {
  // Four files and the list for shared/, then the same for each of the two maps: the renames are counted.
  for (const [renames, there] of [[2, [2, 2, 2]], [4, [2, 2, 2]], [7, [3, 2, 2]], [9, [3, 2, 2]], [14, [3, 3, 2]]]) {
    const { folder, home, shared, mirage, dust } = library(t), stage = made(folder, GALIL)
    const whole = () => [path.join(shared, 'shared.json'), ...[dust, mirage].map(pack => path.join(pack, 'map-manifest.json'))].map(file => {
      const { armory, armoryAudio } = read(file)
      for (const row of [...armory.flatMap(entry => [entry, entry.firstPerson]), ...armoryAudio.flatMap(({ slot, ...actions }) => Object.values(actions).flat())]) assert.equal(hash(readFileSync(path.join(path.dirname(file), row.file))), row.sha256, `${renames}: ${row.file}`)
      return armory.length
    })
    assert.doesNotMatch(code(`import os
from weapon_table import load
real, left = os.replace, [${renames}]
def replace(*names):
    if not left[0]:
        os._exit(0)
    left[0] -= 1
    real(*names)
os.replace = replace
tool = load('../setup/add-weapon.py')
sys.argv[1:] = sys.argv[4:]
tool.main()
print('not stopped')`, '--library', home, '--slots', '53', ...stage), /not stopped/)
    assert.deepEqual(whole(), there, `after ${renames} renames`)
    const next = add(home, '--slots', '53', ...stage)
    assert.equal(next.status, 0, next.stderr)
    assert.deepEqual(whole(), [3, 3, 3])
    assert.deepEqual(Object.keys(files(home)).filter(name => name.endsWith('.staging')), [])
  }
})

test('a map that is in use does not keep the others from the weapon, and is named', NEEDS_PYTHON, t => {
  const { folder, home, mirage, dust } = library(t)
  const said = code(`import os
import work
from weapon_table import load
work.time.sleep = lambda seconds: None
real = os.replace
def replace(source, target):
    if 'de_dust2' in str(target) and str(target).endswith('.json'):
        raise PermissionError(13, 'in use')
    real(source, target)
os.replace = replace
tool = load('../setup/add-weapon.py')
sys.argv[1:] = sys.argv[4:]
try:
    tool.main()
except SystemExit as error:
    print(error)`, '--library', home, '--slots', '53', ...made(folder, GALIL))
  assert.match(said, /de_dust2 is in use\. Leave the map in cs-sim, then try again\.$/)
  assert.deepEqual([slots(mirage), slots(dust)], [[0, 34, 53], [0, 34]])
  assert.equal(add(home).status, 0)
  assert.deepEqual(slots(dust), [0, 34, 53])
})

test('a weapon without a model or sounds is left out with the reason, and the others are added', NEEDS_PYTHON, t => {
  const { folder, home, mirage } = library(t), stage = made(folder, { ...GALIL, ...M9, 57: ['SSG 08', {}] })
  put(path.join(folder, 'sounds/armoryAudio.json'), read(path.join(folder, 'sounds/armoryAudio.json')).filter(row => row.slot !== 57))
  writeFileSync(path.join(folder, 'stage/source-armory/slot-33-pov.glb'), glb('cut off').subarray(0, 15))
  const run = add(home, '--slots', '57,33,53,60', ...stage)
  assert.equal(run.status, 3, run.stderr)
  assert.match(run.stdout, /Slot 57 \(SSG 08\) is left out: its sounds are missing/)
  assert.match(run.stdout, /Slot 33 \(M9 Bayonet\) is left out: its first-person model is damaged/)
  assert.match(run.stdout, /Slot 60 \(MP9\) is left out: it has not been made yet/)
  assert.deepEqual(slots(mirage), [0, 34, 53])
  const unknown = add(home, '--slots', '53,99', ...stage)
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /No weapon that can be added has the slot 99\./)
})

test('a library without shared/ is left as it is', NEEDS_PYTHON, t => {
  const { folder, home, shared } = library(t)
  rmSync(shared, { recursive: true })
  const before = files(home), run = add(home, '--slots', '53', ...made(folder, GALIL))
  assert.equal(run.status, 1)
  assert.match(run.stderr, /has no weapons of the set-up to add to\. Nothing was changed\./)
  assert.deepEqual(files(home), before)
})

test('a map made later gets the added weapons, and they stay when the first ones are made anew', NEEDS_PYTHON, t => {
  const { folder, home, shared } = library(t)
  assert.equal(add(home, '--slots', '53,33', ...made(folder, { ...GALIL, ...M9 })).status, 0)
  const point = { x: 1, y: 2, z: 3 }, prepared = path.join(folder, 'prepared')
  put(path.join(prepared, 'scene.glb'))
  put(path.join(prepared, 'zones.json'), { codename: 'de_inferno', teams: { t: Array(5).fill(point), ct: Array(5).fill(point) } })
  const later = py('cs2/install-cs-map.py', [prepared, '-', path.join(folder, 'maps'), 'de_inferno', 'Inferno', put(path.join(folder, 'de_inferno.vpk')), '--shared', shared])
  assert.equal(later.status, 0, later.stderr)
  assert.deepEqual(slots(path.join(folder, 'maps/de_inferno')), [0, 33, 34, 53])

  const stage = made(path.join(folder, 'anew'), { 0: ['AK-47', { fire: { 'ak47-fire-0.wav': 'ak' } }], 34: ['T Default Knife', { hit: { 'knife-hit-0.wav': 'new hit' } }] }, ' anew')
  for (const team of ['t', 'ct']) put(path.join(folder, 'players', `${team}.glb`), team)
  const run = py('cs2/base/install-base.py', [...stage, '--players', path.join(folder, 'players'), '--shared', shared, '--apply'])
  assert.equal(run.status, 0, run.stderr)
  const lists = read(path.join(shared, 'shared.json'))
  assert.deepEqual([lists.armory, lists.armoryAudio].map(rows => rows.map(row => row.slot)), [[0, 33, 34, 53], [0, 33, 34, 53]])
  for (const row of lists.armoryAudio) for (const clip of Object.entries(row).flatMap(([action, clips]) => action === 'slot' ? [] : clips)) assert.equal(hash(readFileSync(path.join(shared, clip.file))), clip.sha256, `${row.slot} ${clip.file}`)
})

test('every weapon that is not made with the maps can be added, from the files the list of the downloads has', NEEDS_PYTHON, () => {
  const rows = JSON.parse(code('import json; from weapon_table import weapons; print(json.dumps(list(weapons().values())))'))
  const known = new Map(read(path.join(root, 'src/setup-needs.json')).weapons.map(row => [row.slot, row]))
  // The guns of tools/cs2/base/slots.json are the only ones that come with the maps alone.
  assert.deepEqual([...known.keys()].filter(slot => !rows.some(row => row.slot === slot)), [0, 1, 32, 43, 44, 45])
  for (const row of rows) {
    const needs = known.get(row.slot)
    assert.deepEqual([row.name, row.kind, row.model, needs.folders.includes(row.clips)], [needs.name, needs.kind, needs.model, true], row.name)
  }
})

test('only the clips a weapon uses are read, because two of the game can share one source file', NEEDS_PYTHON, () => {
  const clips = JSON.parse(code(`import json; from weapon_table import load, weapons; build = load('../setup/build-weapon.py'); rows = weapons()
print(json.dumps({slot: build.clip_files(rows[slot]) for slot in (71, 52, 80, 42)}))`))
  const names = slot => clips[slot].map(file => path.posix.basename(file, '.vnmclip_c'))
  assert.ok(names(71).includes('lookat01_elite') && !names(71).some(name => name.startsWith('ui_')))
  assert.ok(names(52).includes('reload_silent_m4a4') && names(80).includes('heavy_hit1_push'))
  assert.ok(clips[71].every(file => file.startsWith('animation/anims/viewmodel/pistol/pistol_elite/')))
  assert.deepEqual(clips[42], ['animation/anims/viewmodel/grenade/_default_grenade/'])
})

test('a weapon that cannot be exported is left out, and nothing of an earlier try stays', NEEDS_PYTHON, t => {
  const { folder, shared } = library(t), stage = path.join(folder, 'stage')
  put(path.join(folder, 'game/csgo/pak01_dir.vpk'))
  const old = put(path.join(stage, 'source-armory/slot-53.glb'))
  const run = py('setup/build-weapon.py', ['--slots', '53', '--cs2', folder, '--s2v', path.join(folder, 'none.exe'), '--addon', folder, '--hands', shared, '--stage', stage, '--work', path.join(folder, 'work')])
  assert.equal(run.status, 3, run.stderr)
  assert.match(run.stdout, /Slot 53 \(Galil AR\) is left out: /)
  assert.ok(!existsSync(old) && !existsSync(path.join(folder, 'work/slot-53')))
  const alone = py('setup/build-weapon.py', ['--slots', '53', '--cs2', folder, '--s2v', 'x', '--addon', 'x', '--stage', stage, '--work', path.join(folder, 'work')])
  assert.equal(alone.status, 1)
  assert.match(alone.stderr, /has no first-person model to take the hands from/)
})

test('the arms come out of a first-person model as they went in', NEEDS_PYTHON, t => {
  const { folder } = library(t)
  // Arms of one bone with a mesh, as Source 2 Viewer exports them, then the weapon the assembler hangs on.
  assert.equal(code(`import json, struct
from pathlib import Path
from rig_glb import take_arms, write_glb
folder = Path(sys.argv[4])
arms = {'asset': {'version': '2.0'}, 'nodes': [{'name': 'root', 'children': [1]}, {'name': 'arms', 'mesh': 0, 'skin': 0}], 'meshes': [{'primitives': [{'attributes': {'POSITION': 0}, 'indices': 1}]}],
        'skins': [{'joints': [0]}], 'accessors': [{'bufferView': 0}, {'bufferView': 1}], 'bufferViews': [{'buffer': 0, 'byteLength': 12}, {'buffer': 0, 'byteOffset': 12, 'byteLength': 8}], 'buffers': [{'byteLength': 20}]}
whole = json.loads(json.dumps(arms))
whole['nodes'][0]['children'].append(2)
whole['nodes'] += [{'name': 'Weapon_weapon', 'mesh': 1}, {'name': 'CS2_FirstPerson', 'children': [0]}]
whole['meshes'].append({'primitives': [{'attributes': {'POSITION': 2}}]})
whole['accessors'].append({'bufferView': 2})
whole['bufferViews'].append({'buffer': 0, 'byteOffset': 20, 'byteLength': 4})
whole['animations'] = [{'name': 'idle'}]
whole['scenes'] = [{'nodes': [3]}]
write_glb(folder / 'pov.glb', whole, bytes(range(24)))
take_arms(folder / 'pov.glb', folder / 'arms.glb')
raw = (folder / 'arms.glb').read_bytes()
size = struct.unpack_from('<I', raw, 12)[0]
doc = json.loads(raw[20:20+size])
assert raw[28+size:] == bytes(range(20)), raw[28+size:]
for name in ('nodes', 'meshes', 'skins', 'accessors', 'bufferViews'):
    assert doc[name] == arms[name], (name, doc[name])
assert not doc.get('animations') and doc['scenes'] == [{'nodes': [0]}]
write_glb(folder / 'other.glb', arms, bytes(20))
try:
    take_arms(folder / 'other.glb', folder / 'x.glb')
except ValueError as error:
    print('refused', (folder / 'x.glb').exists())`, folder), 'refused False')
})

test('the sounds of some weapons are planned as in a run for all, and a small archive is enough', NEEDS_PYTHON, t => {
  const { folder } = library(t)
  code(`import re
from pathlib import Path
from types import SimpleNamespace
from weapon_table import load
audio, out = load('extract-weapon-audio.py'), Path(sys.argv[4])
names = ['Any.Shot', 'Any.Draw', 'Weapon_Knife.Swish.Light', 'Weapon_Knife.Stab', 'Weapon_Knife.Hit']
events = {name: {'name': name, 'files': [f'sounds/{name}{i}.vsnd' for i in range(2)], 'volume': 1.0, 'pitch': 1.0} for name in names}
vdata = {row['vdata']: {'sounds': {'WEAPON_SOUND_SINGLE': ['Any.Shot']}, 'silencer': None} for row in audio.SLOTS}
for clip in audio.required_clips():
    file = out / f'{clip}.vnmclip'
    file.parent.mkdir(parents=True, exist_ok=True)
    name = 'Weapon_Knife.Swish.Light' if 'light_miss' in clip else 'Any.Draw'
    file.write_text('{\\n_class = "CNmClipDocEvent_Sound"\\nm_flStartTime = 3.0\\nm_flDuration = 2.0\\nm_name = "%s"\\n}' % name)
whole = {row['slot']: row for row in audio.build_plan(events, vdata, out)}
some = audio.chosen_slots('80,53')
assert [row['slot'] for row in some] == [53, 80] and audio.chosen_slots(None) is audio.SLOTS
assert audio.required_clips(some) == ['knife/knife_push/draw_push', 'knife/knife_push/light_miss1_push', 'rifle/rifle_galilar/draw_galilar', 'rifle/rifle_galilar/reload_galilar'], audio.required_clips(some)
assert audio.build_plan(events, vdata, out, some) == [whole[53], whole[80]]
(out / 'evidence').mkdir()
for name, file in (('vpk-sounds-weapons-dir', 'sounds/weapons/a.vsnd_c'), ('vpk-viewmodel-clips-dir', 'animation/anims/viewmodel/a.vnmclip_c')):
    (out / f'evidence/{name}.txt').write_text(f'{file} crc=0x1 metadatasz=0 fnumber=1 ofs=0x0 sz=5\\n')
assert len(audio.load_or_refresh_index(out, Path('x'), Path('x'), False)) == len(audio.load_or_refresh_clip_index(out, Path('x'), Path('x'), False)) == 1
try:
    audio.chosen_slots('53,12')
except SystemExit as error:
    assert '12' in str(error)
else:
    raise AssertionError('slot 12 is not one of this tool')`, path.join(folder, 'clips'))
})

test('the picture of an added weapon is drawn from shared/, and one that is not there is reported', NEEDS_PYTHON, t => {
  const { folder, home } = library(t), out = path.join(folder, 'icons')
  assert.equal(add(home, '--slots', '42', ...made(folder, { 42: ['Decoy Grenade', { equip: { 'decoy.wav': 'x' } }] })).status, 0)
  const draw = slotList => spawnSync(process.execPath, [path.join(scripts, 'cs2/render-weapon-icons.mjs'), '--maps-dir', home, '--map', 'shared', '--out', out, '--slots', slotList], { encoding: 'utf8' })
  const run = draw('42')
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(readdirSync(out), ['42.svg'])
  const missing = draw('42,53')
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /slot 53: not in this pack/)
})

test('kill feed icons an older library has not are added to its table', t => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'setup-guns-')), name = 'assets/kill-feed/icons.json'
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  put(path.join(folder, 'made', name), { ak47: 'new', knife_kukri: 'kukri' })
  put(path.join(folder, 'library', name), { ak47: 'old' })
  const run = spawnSync(process.execPath, [path.join(scripts, 'setup/place-files.mjs'), path.join(folder, 'made'), path.join(folder, 'library')], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(read(path.join(folder, 'library', name)), { ak47: 'old', knife_kukri: 'kukri' })
})

test('the package carries what adds a weapon', () => {
  const require = createRequire(import.meta.url), { closure, stepScripts } = require('../tools/bundle-setup-tools.cjs')
  const packed = closure(stepScripts(require('../src/setup-steps.cjs')))
  for (const name of ['setup/build-weapon.py', 'setup/add-weapon.py', 'setup/weapon_table.py', 'setup/work.py', 'cs2/swap-pov-clips.py', 'cs2/assemble-weapon-pov.py', 'cs2/pack-held-model.py', 'cs2/pack-knife-model.py', 'cs2/prepare-knife-armory.py',
    'cs2/export-impact-fx.py', 'cs2/extract-weapon-audio.py', 'cs2/base/build-sounds.py', 'cs2/base/install-base.py', 'cs2/base/assemble-povs.py', 'cs2/base/add-held-motion.py', 'cs2/base/export-base.py', 'cs2/base/s2v_export.py', 'cs2/base/slots.json',
    'cs2/render-weapon-icons.mjs']) assert.ok(packed.includes(name), name)
})
