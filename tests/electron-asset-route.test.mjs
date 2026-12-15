import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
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
    app: { commandLine: { appendSwitch() {} }, isPackaged: false, requestSingleInstanceLock: () => true, quit() {} },
    BrowserWindow: class {}, dialog: {}, net: {}, protocol: { registerSchemesAsPrivileged() {} }, session: {}, shell: {},
  }
  const fakeRequire = id => {
    if (id === 'electron') return electron
    if (id.startsWith('node:')) return require(id)
    return {}
  }
  const context = vm.createContext({ URL, require: fakeRequire })
  vm.runInContext(
    `${source.slice(0, cut)}\n;globalThis.__route = { resolveSandboxAsset, files, assetFolders };`,
    context,
  )
  return context.__route
}

const { resolveSandboxAsset, files, assetFolders } = loadResolver()
const appRoot = path.resolve(root, 'test-app-root')

test('sandbox asset folders allow glove skins, weapon icons and finish swatches', () => {
  assert.deepEqual([...assetFolders].sort(), ['/assets/finishes/', '/assets/glove-skins/', '/assets/weapon-icons/'])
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

test('sandbox protocol handler uses the shared resolver and packaged builds include every asset folder', () => {
  assert.match(source, /protocol\.registerSchemesAsPrivileged\(\[\{ scheme: 'sandbox', privileges: \{[^}]*standard: true,[^}]*secure: true,[^}]*supportFetchAPI: true[^}]*\} \}\]\)/)
  assert.match(source, /protocol\.handle\('sandbox', async request => \{[\s\S]*?const file = resolveSandboxAsset\(app\.getAppPath\(\), request\.url\);\s*if \(!file\) return new Response\(null, \{ status: 404 \}\);/)
  // Pack files are served only by registered token, and only while the checked file is unchanged.
  assert.match(source, /const packFile = packFileFor\(request\.url\);\s*if \(packFile\) \{\s*if \(!await fileStillMatches\(packFile\)\) return new Response\(null, \{ status: 409 \}\);/)
  assert.match(source, /\/\^\\\/pack\\\/\(\[0-9a-f-\]\{36\}\)\$\//)
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  for (const glob of ['assets/glove-skins/**/*.png', 'assets/finishes/**/*.png', 'assets/weapon-icons/**/*.svg']) {
    assert.ok(pkg.build.files.includes(glob), `package.json build.files includes ${glob}`)
  }
  const tauriWeb = readFileSync(path.join(root, 'tools', 'build-tauri-web.cjs'), 'utf8')
  for (const folder of ['glove-skins', 'finishes', 'weapon-icons']) {
    assert.match(tauriWeb, new RegExp(`fs\\.cp\\(path\\.join\\(root, 'assets', '${folder}'\\)`))
  }
})
