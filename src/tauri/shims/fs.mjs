// node:fs for the Tauri webview. Synchronous reads are served from files the
// studio preloads at startup (the pack hash cache).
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

export default { constants, readFileSync, existsSync, preloadFile }
