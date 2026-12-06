// node:fs/promises over the Rust file primitives. Only the calls the pack readers make.
import { call, callBytes, callWithBody } from './native.mjs'

export function makeStats(raw, bigint = false) {
  const number = value => (bigint ? BigInt(value) : Number(value))
  const stats = {
    dev: number(raw.dev), ino: number(raw.ino), size: number(raw.size),
    mtimeMs: bigint ? BigInt(raw.mtimeNs) / 1000000n : raw.mtimeMs,
    mtime: new Date(raw.mtimeMs),
    isFile: () => raw.kind === 'file',
    isDirectory: () => raw.kind === 'dir',
    isSymbolicLink: () => raw.kind === 'symlink',
  }
  if (bigint) stats.mtimeNs = BigInt(raw.mtimeNs)
  return stats
}

const bytesOf = data => typeof data === 'string' ? new TextEncoder().encode(data)
  : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)

class FileHandle {
  constructor(fd) { this.fd = fd; this.position = 0 }

  async read(buffer, offset = 0, length = buffer.byteLength - offset, position = null) {
    if (buffer && !ArrayBuffer.isView(buffer)) ({ buffer, offset = 0, length = buffer.byteLength - offset, position = null } = buffer)
    const start = position ?? this.position
    const bytes = length > 0 ? await callBytes('fs_read', { fd: this.fd, position: start, length }) : new Uint8Array(0)
    new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).set(bytes, offset)
    if (position === null || position === undefined) this.position += bytes.length
    return { bytesRead: bytes.length, buffer }
  }

  async writeFile(data) {
    const bytes = bytesOf(data)
    const chunk = 32 * 1024 ** 2
    for (let start = 0; start < bytes.length || start === 0; start += chunk) {
      await callWithBody('fs_write', bytes.subarray(start, start + chunk), { fd: this.fd })
      if (bytes.length === 0) break
    }
  }

  async stat(options) { return makeStats(await call('fs_fstat', { fd: this.fd }), options?.bigint === true) }
  async sync() { await call('fs_sync', { fd: this.fd }) }
  async close() { await call('fs_close', { fd: this.fd }) }
}

export async function open(path, flags = 'r') {
  const mode = typeof flags === 'number' || flags === 'r' ? 'r' : flags
  if (mode !== 'r' && mode !== 'wx' && mode !== 'w') throw Object.assign(new Error(`EINVAL: unsupported open flags ${flags}`), { code: 'EINVAL' })
  return new FileHandle(await call('fs_open', { path, flags: mode }))
}

export async function stat(path, options) { return makeStats(await call('fs_stat', { path, follow: true }), options?.bigint === true) }
export async function lstat(path, options) { return makeStats(await call('fs_stat', { path, follow: false }), options?.bigint === true) }
export async function realpath(path) { return call('fs_realpath', { path }) }

export async function readdir(path, options) {
  const entries = await call('fs_readdir', { path })
  if (!options?.withFileTypes) return entries.map(entry => entry.name)
  return entries.map(({ name, kind }) => ({
    name, isFile: () => kind === 'file', isDirectory: () => kind === 'dir', isSymbolicLink: () => kind === 'symlink',
  }))
}

export async function readFile(path, options) {
  const bytes = Buffer.from(await callBytes('fs_read_file', { path }))
  const encoding = typeof options === 'string' ? options : options?.encoding
  return encoding ? bytes.toString(encoding) : bytes
}

export async function writeFile(path, data, options) {
  const handle = await open(path, options?.flag === 'wx' ? 'wx' : 'w')
  try { await handle.writeFile(data) } finally { await handle.close() }
}

export async function rename(from, to) { await call('fs_rename', { from, to }) }
export async function link(from, to) { await call('fs_link', { from, to }) }
export async function unlink(path) { await call('fs_unlink', { path }) }
export async function rmdir(path) { await call('fs_rmdir', { path }) }
export async function mkdir(path, options) { await call('fs_mkdir', { path, recursive: options?.recursive === true }) }
export async function mkdtemp(prefix) { return call('fs_mkdtemp', { prefix }) }
export async function rm(path, options) {
  try { await call('fs_unlink', { path }) }
  catch (error) { if (!(options?.force && error.code === 'ENOENT')) throw error }
}

export default { open, stat, lstat, realpath, readdir, readFile, writeFile, rename, link, unlink, rmdir, mkdir, mkdtemp, rm }
