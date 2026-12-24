import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const source = readFileSync(path.join(root, 'src', 'main.cjs'), 'utf8')

// Evaluate the top of main.cjs (allowlist + resolver) with a minimal electron stub.
// The real protocol handler below it calls resolveSandboxAsset, which is what these tests exercise.
function loadResolver() {
  const cut = source.indexOf('app.whenReady()')
  assert.ok(cut > 0, 'main.cjs should still register the sandbox handler in app.whenReady()')
  const electron = {
    app: { commandLine: { appendSwitch() {}, hasSwitch: () => false }, isPackaged: false, requestSingleInstanceLock: () => true, quit() {}, setPath() {}, getPath: name => name },
    BrowserWindow: class {}, dialog: {}, net: {}, protocol: { registerSchemesAsPrivileged() {} }, session: {}, shell: {},
  }
  const fakeRequire = id => {
    if (id === 'electron') return electron
    if (['./legacy-pov-maps.json', './asset-folders.json', './app-folders.cjs'].includes(id)) return require(`../src/${id.slice(2)}`)
    if (id.startsWith('node:')) return require(id)
    return {}
  }
  const context = vm.createContext({ URL, require: fakeRequire, process: { env: {} } })
  vm.runInContext(
    `${source.slice(0, cut)}\n;globalThis.__route = { resolveSandboxAsset, servedFile, files, assetFolders, registerPackFile, packFileFor, mapLoadFiles };`,
    context,
  )
  return context.__route
}

const { resolveSandboxAsset, servedFile, files, assetFolders, registerPackFile, packFileFor, mapLoadFiles } = loadResolver()
const appRoot = path.resolve(root, 'test-app-root')

test('armory only exposes the listed local material sheets', () => {
  const base = 'sandbox://studio/assets/legacy-pov/ak47/'
  assert.equal(resolveSandboxAsset(appRoot, base + 'ak47_color_psd_1f318532.png'),
    path.join(appRoot, 'assets', 'legacy-pov', 'ak47', 'ak47_color_psd_1f318532.png'))
  assert.equal(resolveSandboxAsset(appRoot, base + 'weapon_rif_ak47.glb'), null)
  assert.equal(resolveSandboxAsset(appRoot, base + 'unknown.png'), null)
})

test('sandbox asset folders allow glove skins, weapon icons, finish swatches and blood decals', () => {
  assert.deepEqual([...assetFolders].sort(), ['/assets/audio/gokz/', '/assets/audio/steps/', '/assets/audio/world/', '/assets/blood-decals/', '/assets/finishes/', '/assets/glove-skins/', '/assets/impact-fx/', '/assets/kill-feed/', '/assets/map-thumbs/', '/assets/scaleform/', '/assets/scope/', '/assets/utility/', '/assets/weapon-icons/'])
  assert.equal(resolveSandboxAsset(appRoot, 'sandbox://studio/assets/glove-skins/sport-frosty/sport_frosty_color.png'),
    path.join(appRoot, 'assets', 'glove-skins', 'sport-frosty', 'sport_frosty_color.png'))
  assert.equal(resolveSandboxAsset(appRoot, 'sandbox://studio/assets/weapon-icons/0.svg'),
    path.join(appRoot, 'assets', 'weapon-icons', '0.svg'))
  assert.equal(resolveSandboxAsset(appRoot, 'sandbox://studio/assets/finishes/1018/swatch.png'),
    path.join(appRoot, 'assets', 'finishes', '1018', 'swatch.png'))
})

test('sandbox route keeps the original shell files and rejects other paths or hosts', () => {
  for (const file of files) assert.equal(resolveSandboxAsset(appRoot, `sandbox://studio${file}`), path.join(appRoot, file.slice(1)))
  for (const url of [
    'sandbox://studio/package.json',
    'sandbox://studio/src/main.cjs',
    'sandbox://studio/assets/finishes/../package.json',
    'sandbox://studio/assets/finishes-extra/x.png',
    'sandbox://studio/assets/other/x.png',
    'sandbox://studio/assets/finishes/',
    'sandbox://other/assets/finishes/1018/swatch.png',
    'not a url',
  ]) assert.equal(resolveSandboxAsset(appRoot, url), null, url)
})

test('sandbox asset traversal cannot escape the allowlisted folder', () => {
  for (const url of [
    'sandbox://studio/assets/finishes/..\\..\\package.json',
    'sandbox://studio/assets/finishes/..%5c..%5cpackage.json',
    'sandbox://studio/assets/finishes/%2e%2e%5c%2e%2e%5cpackage.json',
    'sandbox://studio/assets/finishes/..%2f..%2fpackage.json',
    'sandbox://studio/assets/finishes/%2e%2e/%2e%2e/package.json',
    'sandbox://studio/assets/finishes/1018/..%2f..%2f..%2fpackage.json',
    'sandbox://studio/assets/weapon-icons/..%2f..%2findex.html',
    'sandbox://studio/assets/glove-skins/%00/x.png',
  ]) assert.equal(resolveSandboxAsset(appRoot, url), null, url)
})

test('sandbox protocol handler uses the shared resolver and asks the player\'s library for game files', () => {
  assert.match(source, /protocol\.registerSchemesAsPrivileged\(\[\{ scheme: 'sandbox', privileges: \{[^}]*standard: true,[^}]*secure: true,[^}]*supportFetchAPI: true[^}]*\} \}\]\)/)
  assert.match(source, /protocol\.handle\('sandbox', async request => \{[\s\S]*?const file = await servedFile\(app\.getAppPath\(\), await gameFiles, request\.url\);\s*if \(!file\) return new Response\(null, \{ status: 404 \}\);/)
  // Pack files are served only by registered token, and only while the checked file is unchanged.
  assert.match(source, /const packFile = packFileFor\(request\.url\);\s*if \(packFile\) \{\s*if \(!await fileStillMatches\(packFile\)\) return new Response\(null, \{ status: 409 \}\);/)
  assert.match(source, /\/\^\\\/pack\\\/\(\[0-9a-f-\]\{36\}\)\$\//)
  assert.match(source, /const gameFiles = gameFilesFolder\(app\.getPath\('documents'\)\);/)
})

test('a game file is served from the library when it is there, and nothing else ever is', async t => {
  const work = mkdtempSync(path.join(tmpdir(), 'cs-sim-route-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const library = path.join(work, 'game-files')
  const put = file => { mkdirSync(path.dirname(path.join(library, file)), { recursive: true }); writeFileSync(path.join(library, file), 'x') }
  const sheet = 'assets/legacy-pov/ak47/ak47_color_psd_1f318532.png'
  for (const file of ['assets/scope/circle.png', sheet, 'assets/icon.svg', 'index.html', 'build/renderer.js']) put(file)
  const served = file => servedFile(appRoot, library, `sandbox://studio/${file}`)
  assert.equal(await served('assets/scope/circle.png'), path.join(library, 'assets', 'scope', 'circle.png'))
  assert.equal(await served(sheet), path.join(library, sheet))
  assert.equal(await served('assets/scope/lens.jpg'), path.join(appRoot, 'assets', 'scope', 'lens.jpg'), 'a missing one falls to the checkout')
  for (const own of ['assets/icon.svg', 'index.html', 'build/renderer.js']) assert.equal(await served(own), path.join(appRoot, own), 'the library cannot replace the app')
  assert.equal(await served('assets/scope/..%2f..%2findex.html'), null)
})

test('a map read keeps its own pack tokens, so armory files never push a loading map\'s layers out', () => {
  const first = new Map()
  const second = new Map()
  mapLoadFiles.unshift(first)
  const team = { filename: 'C:/packs/de_mirage/source-teams/t.glb' }
  const teamUrl = registerPackFile(team, first)
  // More armory files than the armory's own token window holds.
  const armoryUrls = Array.from({ length: 300 }, (_, i) => registerPackFile({ filename: `C:/packs/weapon-${i}.glb` }))
  assert.equal(packFileFor(teamUrl), team)
  assert.equal(packFileFor(armoryUrls[0]), null, 'the armory keeps its last 256 only')
  assert.equal(packFileFor(armoryUrls.at(-1)).filename, 'C:/packs/weapon-299.glb')
  // The next map read gets a new set; the previous one stays for fetches still in flight.
  mapLoadFiles.unshift(second)
  const gloveUrl = registerPackFile({ filename: 'C:/packs/de_train/source-teams/glove-sporty.glb' }, second)
  assert.equal(packFileFor(teamUrl), team)
  assert.ok(packFileFor(gloveUrl))
  assert.equal(packFileFor('sandbox://studio/pack/not-a-token'), null)
  assert.match(source, /mapLoadFiles\.length = Math\.min\(mapLoadFiles\.length, 2\)/)
})
