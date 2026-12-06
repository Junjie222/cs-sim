// node:fs for the Tauri webview. Synchronous reads are served from files the
// studio preloads at startup (the hash cache and Director's install record).
import { open } from './fs-promises.mjs'

export const constants = { O_RDONLY: 0 }

const preloaded = new Map()
export function preloadFile(path, text) {
  if (typeof text === 'string') preloaded.set(path.toLowerCase(), text)
}

export function readFileSync(path, options) {
  const text = preloaded.get(String(path).toLowerCase())
  if (text === undefined) throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' })
  const encoding = typeof options === 'string' ? options : options?.encoding
  return encoding ? text : Buffer.from(text)
}

export function existsSync() { return false }

// Streams a file in 4 MiB chunks with the 'data', 'end' and 'error' events the readers use.
export function createReadStream(path) {
  const listeners = { data: [], end: [], error: [] }
  const emit = (name, value) => { for (const listener of listeners[name]) listener(value) }
  queueMicrotask(async () => {
    let handle
    try {
      handle = await open(path, 'r')
      const chunk = 4 * 1024 ** 2
      for (let position = 0; ; position += chunk) {
        const buffer = Buffer.alloc(chunk)
        const { bytesRead } = await handle.read(buffer, 0, chunk, position)
        if (bytesRead > 0) emit('data', buffer.subarray(0, bytesRead))
        if (bytesRead < chunk) break
      }
      emit('end')
    } catch (error) {
      emit('error', error)
    } finally {
      await handle?.close().catch(() => {})
    }
  })
  const stream = { on(name, listener) { listeners[name]?.push(listener); return stream } }
  return stream
}

export default { constants, readFileSync, existsSync, createReadStream, preloadFile }
