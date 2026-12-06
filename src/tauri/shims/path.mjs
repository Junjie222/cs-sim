// The subset of Node's path.win32 that the pack readers use, for the Tauri webview.
// tests/tauri-shims.test.mjs checks it against Node's own implementation.
const isSep = char => char === '\\' || char === '/'
const UNC = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)(?:[\\/]|$)/

// Length of the root prefix as written: "C:\", "C:", "\\server\share\", "\" or nothing.
function rootLength(value) {
  if (/^[a-zA-Z]:/.test(value)) return isSep(value[2]) ? 3 : 2
  if (isSep(value[0]) && isSep(value[1])) {
    const unc = UNC.exec(value)
    if (unc) return unc[0].length
  }
  return isSep(value[0]) ? 1 : 0
}

// The root in canonical form (backslashes, UNC with a trailing separator) and the remainder.
function splitRoot(value) {
  const length = rootLength(value)
  const unc = isSep(value[0]) && isSep(value[1]) ? UNC.exec(value) : null
  const root = unc ? `\\\\${unc[1]}\\${unc[2]}\\` : value.slice(0, length).replaceAll('/', '\\')
  return [root, value.slice(length)]
}

export function normalize(value) {
  if (value === '') return '.'
  const [root, rest] = splitRoot(value)
  const rooted = root.endsWith('\\')
  const segments = []
  for (const segment of rest.split(/[\\/]+/)) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length && segments.at(-1) !== '..') segments.pop()
      else if (!rooted) segments.push('..')
      continue
    }
    segments.push(segment)
  }
  let body = segments.join('\\')
  if (!body && !rooted) body = '.'
  if (body && isSep(value.at(-1))) body += '\\'
  return root + body
}

export function isAbsolute(value) {
  return /^[a-zA-Z]:[\\/]/.test(value) || isSep(value[0])
}

export function join(...parts) {
  const joined = parts.filter(part => part !== '').join('\\')
  return joined ? normalize(joined) : '.'
}

function trimTrailing(value) {
  const length = rootLength(value)
  let end = value.length
  while (end > length && isSep(value[end - 1])) end--
  return value.slice(0, end)
}

const fullyQualified = value => /^[a-zA-Z]:[\\/]/.test(value) || /^[\\/]{2}[^\\/]/.test(value)

export function resolve(...parts) {
  let resolved = ''
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (!part) continue
    resolved = resolved ? `${part}\\${resolved}` : part
    if (fullyQualified(part)) break
  }
  if (!fullyQualified(resolved)) resolved = `${cwd()}\\${resolved}`
  return trimTrailing(normalize(resolved))
}

export function dirname(value) {
  if (!value) return '.'
  const length = rootLength(value)
  const root = value.slice(0, length)
  const trimmed = value.slice(length).replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  if (index < 0) return root || '.'
  return index === 0 ? root : root + trimmed.slice(0, index)
}

export function basename(value, extension) {
  // Like Node, only a drive letter is skipped; a UNC share name is a valid basename.
  const rest = value.slice(/^[a-zA-Z]:/.test(value) ? 2 : 0).replace(/[\\/]+$/, '')
  const base = rest.slice(Math.max(rest.lastIndexOf('\\'), rest.lastIndexOf('/')) + 1)
  return extension && base !== extension && base.endsWith(extension) ? base.slice(0, -extension.length) : base
}

export function extname(value) {
  const base = basename(value)
  const index = base.lastIndexOf('.')
  return index <= 0 || base === '..' ? '' : base.slice(index)
}

export function relative(from, to) {
  const a = resolve(from), b = resolve(to)
  if (a.toLowerCase() === b.toLowerCase()) return ''
  const [rootA] = splitRoot(a), [rootB] = splitRoot(b)
  if (rootA.toLowerCase() !== rootB.toLowerCase()) return b
  const left = a.slice(rootLength(a)).split('\\').filter(Boolean)
  const right = b.slice(rootLength(b)).split('\\').filter(Boolean)
  let common = 0
  while (common < left.length && common < right.length && left[common].toLowerCase() === right[common].toLowerCase()) common++
  return [...left.slice(common).map(() => '..'), ...right.slice(common)].join('\\')
}

let currentDirectory = 'C:\\'
export function cwd() { return currentDirectory }
export function setCwd(value) { currentDirectory = trimTrailing(normalize(value)) }

export const sep = '\\'
export const delimiter = ';'

export const posix = {
  sep: '/',
  dirname(value) {
    const trimmed = value.replace(/\/+$/, '')
    const index = trimmed.lastIndexOf('/')
    if (index < 0) return value.startsWith('/') ? '/' : '.'
    return trimmed.slice(0, index).replace(/\/+$/, '') || '/'
  },
  basename(value) { return value.replace(/\/+$/, '').split('/').at(-1) },
  join(...parts) { return parts.filter(Boolean).join('/').replace(/\/{2,}/g, '/') || '.' },
}

const path = { normalize, isAbsolute, join, resolve, dirname, basename, extname, relative, sep, delimiter, posix, cwd }
path.win32 = path
export const win32 = path
export default path
