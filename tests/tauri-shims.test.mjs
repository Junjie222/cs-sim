import assert from 'node:assert/strict'
import { createHash as nodeHash } from 'node:crypto'
import nodePath from 'node:path'
import test from 'node:test'
import path, { setCwd } from '../src/tauri/shims/path.mjs'
import { createHash } from '../src/tauri/shims/crypto.mjs'
import { setInvoke } from '../src/tauri/shims/native.mjs'
import { open, readdir, stat } from '../src/tauri/shims/fs-promises.mjs'

const win = nodePath.win32
const samples = [
  'C:\\Users\\me\\Documents', 'C:\\Users\\me\\Documents\\', 'C:/Users/me/Documents/maps', 'C:\\', 'C:', 'C:\\a\\..\\b\\.\\c',
  'C:\\a\\b\\..\\..\\..', 'relative\\file.glb', 'relative/../x', '..\\up', '.', '', '\\\\server\\share\\dir\\file.txt',
  '\\\\server\\share', 'C:\\Users\\me\\Valorant-Source\\maps\\mirage\\scene.glb', 'C:\\x\\.hidden', 'C:\\x\\name.',
  'C:\\x\\archive.tar.gz', 'C:\\x\\Project.MVMCINE', '/leading/slash', 'C:\\a\\\\double\\\\sep',
]

test('Windows path shim matches Node path.win32 for the calls the pack readers make', () => {
  setCwd('C:\\Work')
  for (const value of samples) {
    if (value) assert.equal(path.normalize(value), win.normalize(value), `normalize ${value}`)
    assert.equal(path.isAbsolute(value), win.isAbsolute(value), `isAbsolute ${value}`)
    assert.equal(path.dirname(value), win.dirname(value), `dirname ${value}`)
    assert.equal(path.basename(value), win.basename(value), `basename ${value}`)
    assert.equal(path.extname(value), win.extname(value), `extname ${value}`)
    assert.equal(path.basename(value, path.extname(value)), win.basename(value, win.extname(value)), `basename ext ${value}`)
  }
  const joins = [
    ['C:\\Users\\me', 'Documents', 'VALORANT Movie Maker', 'Projects'], ['C:\\root\\', 'a/b', '..', 'c.glb'],
    ['C:\\root', ''], ['a', 'b'], ['C:\\root', 'source-pov/agents/AggroBot.glb'], ['\\\\server\\share', 'x'],
  ]
  for (const parts of joins) assert.equal(path.join(...parts), win.join(...parts), `join ${parts}`)
  const absolute = samples.filter(value => /^[a-zA-Z]:\\/.test(value))
  for (const value of absolute) assert.equal(path.resolve(value), win.resolve(value), `resolve ${value}`)
  for (const from of absolute) {
    for (const to of absolute) assert.equal(path.relative(from, to), win.relative(from, to), `relative ${from} -> ${to}`)
  }
  assert.equal(path.relative('C:\\Users\\Me\\Docs', 'c:\\users\\me\\docs'), '')
  for (const value of ['source-pov/weapons/ak.glb', 'a/b/', 'file', '/x/y']) {
    assert.equal(path.posix.dirname(value), nodePath.posix.dirname(value), `posix dirname ${value}`)
  }
})

test('SHA-256 shim matches Node for strings, buffers and chunked updates', () => {
  const big = Buffer.alloc(1_000_003)
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 7)) & 255
  const cases = ['', 'abc', 'é unicode ✓', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), big]
  for (const value of cases) {
    assert.equal(createHash('sha256').update(value).digest('hex'), nodeHash('sha256').update(value).digest('hex'))
  }
  const chunked = createHash('sha256')
  for (let start = 0; start < big.length; start += 4093) chunked.update(big.subarray(start, start + 4093))
  assert.equal(chunked.digest('hex'), nodeHash('sha256').update(big).digest('hex'))
  assert.equal(createHash('sha256').update('x').update('y').digest('hex'), nodeHash('sha256').update('xy').digest('hex'))
})

test('fs shim maps Rust results to Node-shaped stats, entries, reads and error codes', async (t) => {
  const calls = []
  const file = Buffer.from('0123456789')
  setInvoke(async (command, args) => {
    calls.push([command, args])
    if (command === 'fs_stat') {
      if (args.path.endsWith('missing')) throw 'ENOENT: no such file'
      return { kind: 'file', size: '10', dev: '7', ino: '18446744073709551615', mtimeNs: '1700000000123456789', mtimeMs: 1700000000123.4568 }
    }
    if (command === 'fs_readdir') return [{ name: 'maps', kind: 'dir' }, { name: 'a.glb', kind: 'file' }]
    if (command === 'fs_open') return 3
    if (command === 'fs_read') return file.buffer.slice(file.byteOffset + args.position, file.byteOffset + Math.min(file.length, args.position + args.length))
    if (command === 'fs_close') return null
    throw new Error('unexpected ' + command)
  })
  t.after(() => setInvoke((command, args, options) => globalThis.__TAURI_INTERNALS__.invoke(command, args, options)))

  const big = await stat('C:\\x', { bigint: true })
  assert.equal(big.ino, 18446744073709551615n)
  assert.equal(big.mtimeNs, 1700000000123456789n)
  assert.equal(big.size, 10n)
  assert.ok(big.isFile() && !big.isDirectory())
  const small = await stat('C:\\x')
  assert.equal(small.size, 10)
  assert.equal(small.mtimeNs, undefined)
  await assert.rejects(stat('C:\\missing'), error => error.code === 'ENOENT')

  const entries = await readdir('C:\\x', { withFileTypes: true })
  assert.deepEqual(entries.filter(entry => entry.isDirectory()).map(entry => entry.name), ['maps'])
  assert.deepEqual(await readdir('C:\\x'), ['maps', 'a.glb'])

  const handle = await open('C:\\x', 0)
  const target = Buffer.alloc(8, 0x2d)
  const { bytesRead } = await handle.read(target, 2, 6, 7)
  assert.equal(bytesRead, 3)
  assert.equal(target.toString(), '--789---')
  await handle.close()
  assert.deepEqual(calls.find(([command]) => command === 'fs_read')[1], { fd: 3, position: 7, length: 6 })
})
