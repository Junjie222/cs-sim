import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gameFolder, gameVpk } from '../tools/cs2/cs2-game.mjs'
import { documentsFolder, libraryFolder, mapsFolder } from '../tools/library-path.mjs'
import { python, pythonMissing } from './python.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NEEDS_PYTHON = { skip: pythonMissing() }

function scratch(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'tool-folders-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

/** Runs one line of Python with the tools' folders on the path; `env` replaces CS2_DIR. */
function py(line, env = {}) {
  const { CS2_DIR: _, ...rest } = process.env
  const head = `import sys; sys.dont_write_bytecode = True; sys.path[:0] = ${JSON.stringify([path.join(root, 'tools'), path.join(root, 'tools/cs2')])}`
  return spawnSync(python, ['-c', `${head}; ${line}`], { encoding: 'utf8', env: { ...rest, ...env } })
}

test('the Python tools find the same library folder as the others', NEEDS_PYTHON, t => {
  const documents = scratch(t)
  const maps = () => py(`from library_path import maps_folder; print(maps_folder(${JSON.stringify(documents)}))`).stdout.trim()
  assert.equal(maps(), mapsFolder(documents))
  mkdirSync(path.join(documents, 'Valorant-Source'))
  assert.equal(maps(), mapsFolder(documents))
})

test('the tools ask Windows where Documents is, so a moved folder is found', NEEDS_PYTHON, t => {
  const moved = path.join(scratch(t), 'OneDrive - Jörg', 'Документы'), utf8 = { PYTHONUTF8: '1' }
  mkdirSync(moved, { recursive: true })
  assert.equal(documentsFolder(() => moved), moved)
  assert.equal(libraryFolder(documentsFolder(() => moved)), path.join(moved, 'cs-sim'))
  const answer = line => py(`from library_path import *; print(${line})`, utf8).stdout.trim()
  assert.equal(answer(`library_folder(documents_folder(lambda: ${JSON.stringify(moved)}))`), path.join(moved, 'cs-sim'))
  // Both get the real answer of Windows, and it is the same one.
  assert.equal(answer('documents_folder()'), documentsFolder())
  // Without an answer it is the folder below the user's own.
  const plain = path.join(process.env.USERPROFILE || os.homedir(), 'Documents')
  assert.equal(documentsFolder(() => ''), plain)
  assert.equal(answer("documents_folder(lambda: '')"), plain)
})

test('no script puts Documents together by itself', () => {
  const allowed = new Set(['tools/library-path.mjs', 'tools/library_path.py'])
  for (const folder of ['tools', 'tools/cs2', 'tools/cs2/base', 'tools/csgo', 'tools/setup', 'tools/smoke']) for (const name of readdirSync(path.join(root, folder))) {
    const file = `${folder}/${name}`
    if (/\.(?:py|mjs|cjs|sh|ps1|md)$/.test(name) && !allowed.has(file)) assert.doesNotMatch(readFileSync(path.join(root, file), 'utf8'), /(?:USERPROFILE|homedir\(\)|Path\.home\(\)).{0,12}Documents/, file)
  }
})

test('CSSIM_LIBRARY names the library for both kinds of tools', NEEDS_PYTHON, t => {
  const library = path.join(scratch(t), 'Library')
  const env = { CSSIM_LIBRARY: library, CSSIM_GAME_FILES: '' }
  assert.equal(py('from library_path import maps_folder; print(maps_folder())', env).stdout.trim(), path.join(library, 'maps'))
  assert.equal(py("from library_path import game_files; print(game_files('assets'))", env).stdout.trim(), path.join(library, 'game-files', 'assets'))
  const line = `import { gameFiles, mapsFolder } from ${JSON.stringify(pathToFileURL(path.join(root, 'tools/library-path.mjs')).href)}; console.log(mapsFolder() + '|' + gameFiles('assets'))`
  const node = spawnSync(process.execPath, ['--input-type=module', '-e', line], { encoding: 'utf8', env: { ...process.env, ...env } })
  assert.equal(node.stdout.trim(), `${path.join(library, 'maps')}|${path.join(library, 'game-files', 'assets')}`)
})

test('the game is taken from its folder or from game/csgo, and a wrong folder is refused', t => {
  const game = scratch(t), csgo = path.join(game, 'game', 'csgo')
  mkdirSync(csgo, { recursive: true })
  assert.throws(() => gameFolder(game), /holds no game\/csgo\/pak01_dir\.vpk/)
  writeFileSync(path.join(csgo, 'pak01_dir.vpk'), '')
  assert.equal(gameFolder(game), csgo)
  assert.equal(gameFolder(csgo), csgo)
  assert.equal(gameVpk(game), path.join(csgo, 'pak01_dir.vpk'))
})

test('the Python tools stop with what to do when the game or an archive is missing', NEEDS_PYTHON, t => {
  const game = scratch(t), csgo = path.join(game, 'game', 'csgo')
  mkdirSync(csgo, { recursive: true })
  for (const name of ['pak01_dir.vpk', 'pak01_007.vpk']) writeFileSync(path.join(csgo, name), '')
  assert.match(py('from cs2_game import game_folder; game_folder()').stderr, /CS2_DIR/)
  const check = numbers => py(`from cs2_game import game_folder, need_archives; need_archives(game_folder(), ${numbers})`, { CS2_DIR: game })
  assert.equal(check('[7, 0x7fff]').status, 0)
  const missing = check('[7, 123]')
  assert.equal(missing.status, 1)
  assert.equal(missing.stderr.trim(), 'pak01_123.vpk is missing. Verify the game files in Steam.')
})

test('the scripts of the set-up work in folders with any letters', () => {
  const require = createRequire(import.meta.url)
  const { closure, stepScripts } = require('../tools/bundle-setup-tools.cjs')
  for (const name of closure(stepScripts(require('../src/setup-steps.cjs'))).filter(file => file.endsWith('.py'))) {
    const text = readFileSync(path.join(root, 'tools', name), 'utf8')
    // OpenCV opens files by the Windows code page, and Source 2 Viewer prints paths in the one of the console.
    // EXR imdecode reopens a temp file. Only the HDR reader may read a bare
    // filename after Python has entered the directory (see test_hdr_image.py).
    const safeRead = /os\.chdir\(path\.parent\)\s+return cv2\.imread\(path\.name, cv2\.IMREAD_UNCHANGED\)/
    const hdr = name === 'cs2/hdr_image.py'
    if (hdr) assert.match(text, safeRead)
    assert.doesNotMatch(hdr ? text.replace(safeRead, '') : text, /cv2\.im(?:read|write|decode)\(/, name)
    for (const [call] of text.matchAll(/text=True[^)]*/g)) assert.match(call, /errors=/, name)
  }
})

test('no tool writes game files into the repository, or names a folder of one computer', () => {
  const folders = ['tools', 'tools/cs2', 'tools/cs2/base', 'tools/csgo', 'tools/setup', 'tools/smoke']
  for (const folder of folders) for (const name of readdirSync(path.join(root, folder))) {
    if (!/\.(?:py|mjs|cjs|sh)$/.test(name)) continue
    const text = readFileSync(path.join(root, folder, name), 'utf8')
    assert.doesNotMatch(text, /(?:ROOT|REPO|parents\[\d\])\s*\/\s*['"]assets\b|path\.(?:join\(root, |resolve\()'assets\b(?!\/icon)/, `${folder}/${name}`)
    assert.doesNotMatch(text, /[A-Z]:[\\/]+Users[\\/]|\/c\/Users\//, `${folder}/${name}`)
  }
})

test('every weapon of the base scripts has what they need', () => {
  const { slots } = JSON.parse(readFileSync(path.join(root, 'tools/cs2/base/slots.json'), 'utf8'))
  assert.deepEqual(slots.map(row => row.slot), [0, 1, 12, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45])
  for (const row of slots) {
    assert.match(row.model, /^weapons\/models\/[\w/]+\.glb$/, row.name)
    assert.ok(['plain', 'animated', 'adapted'].includes(row.export), row.name)
    assert.equal(Array.isArray(row.muzzle), row.kind === 'gun', row.name)
    for (const clip of ['idle', 'equip', 'fire', 'inspect']) assert.ok(row.clips[clip], `${row.name} ${clip}`)
  }
})
