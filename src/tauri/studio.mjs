// The Tauri build's window.studio. It mirrors src/preload.cjs + src/main.cjs: the same methods,
// validation and messages. The pack readers run here over the Rust file primitives; Rust owns
// settings, dialogs and the cursor guard.
import path, { setCwd } from './shims/path.mjs'
import { call } from './shims/native.mjs'
import { preloadFile } from './shims/fs.mjs'
import { process } from './shims/process.mjs'
import { open, readdir, readFile, rename, rm, stat, writeFile } from './shims/fs-promises.mjs'
import { randomUUID } from './shims/crypto.mjs'
import pack from '../located-pack.cjs'
import folders from '../app-folders.cjs'
import { validExportName } from '../export-name.cjs'

const {
  useHashCache, listDirectorCosmetics, listDirectorMaps, listOtherMaps, listDirectorPlayers, listWeaponAudio,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorMapModels, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared, readStagedMapSceneChunk, readWeaponAudioClip,
} = pack

const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'], ['png', 'PNG image'],
  ['csv', 'FPS log'], ['py', 'Blender script'], ['jsx', 'After Effects script'],
])

async function readJsonText(filename, maxBytes) {
  const handle = await open(filename, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) throw new Error('Invalid file size.')
    const buffer = Buffer.alloc(info.size)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (bytesRead !== buffer.length) throw new Error('The file changed while reading.')
    return buffer.toString('utf8').replace(/^﻿/, '')
  } finally { await handle.close() }
}

export function createStudio(info) {
  const { documents, userData } = info

  async function takeLibraryChoices() {
    const earlier = await stat(path.join(documents, folders.EARLIER.takes)).then(found => found.isDirectory(), () => false)
    const projectsFolder = folders.takesFolder(documents, () => earlier)
    const entries = await readdir(projectsFolder, { withFileTypes: true }).catch(() => [])
    const files = []
    for (const entry of entries) {
      if (!entry.isFile() || !/\.take\.json$/i.test(entry.name)) continue
      const filePath = path.join(projectsFolder, entry.name)
      try {
        const fileInfo = await stat(filePath)
        if (!fileInfo.isFile() || fileInfo.size === 0 || fileInfo.size > 128 * 1024 ** 2) continue
        files.push({ path: filePath, name: entry.name.replace(/\.take\.json$/i, ''), size: fileInfo.size, modified: fileInfo.mtimeMs })
      } catch { /* Skip unreadable takes. */ }
    }
    return files.sort((a, b) => b.modified - a.modified).slice(0, 48)
  }

  // Settings are loaded before the renderer starts, so loadSettings can answer synchronously.
  // Writes are queued in order; reload waits for them.
  let settingsQueue = Promise.resolve()
  const queueSettings = values => {
    const write = settingsQueue.then(() => call('settings_write', { values }))
    settingsQueue = write.catch(error => console.error('Profile settings:', error.message))
    return write
  }

  let readingDirectorPack = false
  let directorMapQueue = Promise.resolve()
  let staged = null
  const queueMapRead = read => {
    const result = directorMapQueue.then(read)
    directorMapQueue = result.then(() => {}, () => {})
    return result
  }
  const slotList = slots => Array.isArray(slots) && slots.length <= 64 && slots.every(Number.isInteger) ? slots : null
  const modelList = names => Array.isArray(names) && names.length <= 16 && names.every(name => typeof name === 'string') ? names : null
  let takeLibrary = []
  let saving = false

  async function saveExport(exportFile) {
    if (saving) throw new Error('Save is unavailable.')
    const { extension, name, data } = exportFile
    const label = exportFile.kind === 'camera' ? 'Camera motion' : formats.get(extension)
    const bytes = ['json', 'csv', 'py', 'jsx'].includes(extension) && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm' || extension === 'png') && data instanceof ArrayBuffer ? Buffer.from(data) : null
    const validName = validExportName(name)
    if (!label || !validName || !bytes?.length || bytes.length > 550 * 1024 ** 2) throw new Error('Invalid export data.')

    saving = true
    let temporary
    try {
      const filePath = await call('save_dialog', {
        title: `Save ${label.toLowerCase()}`, defaultPath: `${name}.${extension}`, filterName: label, extension,
      })
      if (!filePath) return null
      if (path.extname(filePath).toLowerCase() !== `.${extension}`) throw new Error(`Use the .${extension} extension for this export.`)
      temporary = path.join(path.dirname(filePath), `.cs-sim-${randomUUID()}.tmp`)
      await writeFile(temporary, bytes, { flag: 'wx' })
      await rename(temporary, filePath)
      temporary = undefined
      return path.basename(filePath)
    } finally {
      saving = false
      if (temporary) await rm(temporary, { force: true }).catch(() => {})
    }
  }

  const studio = {
    loadSettings: () => info.settings ? { values: info.settings } : { error: 'The Windows settings profile could not be read or written.' },
    saveSettings: changes => {
      try { JSON.stringify(changes) } catch { return { error: 'The Windows settings profile could not be read or written.' } }
      void queueSettings(changes)
      return { saved: true }
    },
    saveSessionLoadouts: sessionLoadouts => queueSettings({ sessionLoadouts }),
    // Escape is not a pointer-lock activation in Chromium, so the native side re-dispatches the
    // resume event with a user gesture while Escape is held (as Electron's main process does).
    resumeFromEscape: () => call('resume_from_escape'),
    setCursorCaptured: captured => { void call('cursor_capture', { active: captured === true && document.hasFocus() }).catch(() => {}) },
    save: details => saveExport(details),
    readDirectorPack: async (includeHaven, slots) => {
      if (readingDirectorPack) throw new Error('Prepared files are unavailable.')
      readingDirectorPack = true
      try {
        const options = includeHaven && typeof includeHaven === 'object'
          ? { includeHaven: includeHaven.includeHaven !== false, slots: Array.isArray(includeHaven.slots) ? includeHaven.slots : null }
          : { includeHaven: includeHaven !== false, slots: Array.isArray(slots) ? slots : null }
        return await readDirectorPack(documents, options)
      } finally { readingDirectorPack = false }
    },
    listDirectorMaps: () => listDirectorMaps(documents),
    listOtherMaps: () => listOtherMaps(documents),
    readDirectorMap: (id, options) => {
      const armorySlots = slotList(options?.armorySlots)
      const stageScene = options?.streamScene === true ? scene => {
        const token = randomUUID()
        staged = { token, scene, offset: 0, reading: false }
        return token
      } : undefined
      return queueMapRead(() => readDirectorMap(documents, id, { armorySlots, lightmap: options?.lightmap === 'atlas' ? 'atlas' : options?.lightmap !== false,
        armoryAudio: options?.armoryAudio !== false, teamModels: modelList(options?.teamModels) ?? options?.teamModels !== false, stageScene }))
    },
    readDirectorMapChunk: async (token, offset) => {
      const current = staged
      if (!current || current.token !== token || current.offset !== offset || current.reading) throw new Error('The map scene stream is unavailable.')
      current.reading = true
      try {
        const bytes = await readStagedMapSceneChunk(current.scene, offset)
        if (staged !== current) throw new Error('The map scene stream was replaced.')
        current.offset += bytes.byteLength
        if (current.offset === Number(current.scene.info.size)) staged = null
        return bytes
      } catch (error) {
        if (staged === current) staged = null
        throw error
      } finally { current.reading = false }
    },
    readDirectorMapArmory: async (id, slots) => {
      if (!slotList(slots)) throw new Error('Prepared weapons are unavailable.')
      return queueMapRead(() => readDirectorMapArmory(documents, id, slots))
    },
    readDirectorMapModels: async (id, names) => {
      if (!modelList(names)) throw new Error('Prepared models are unavailable.')
      return readDirectorMapModels(documents, id, names)
    },
    listDirectorCosmetics: previousSignature => listDirectorCosmetics(documents, previousSignature),
    readDirectorCosmetic: key => readDirectorCosmetic(documents, key),
    readDirectorAgentHands: code => readDirectorAgentHands(documents, code),
    listDirectorPlayers: () => listDirectorPlayers(documents),
    readDirectorPlayerAgent: code => readDirectorPlayerAgent(documents, code),
    readDirectorPlayerShared: () => readDirectorPlayerShared(documents),
    listWeaponAudio: () => listWeaponAudio(documents),
    readWeaponAudioClip: relativePath => readWeaponAudioClip(documents, relativePath),
    listTakes: async () => {
      takeLibrary = await takeLibraryChoices()
      return takeLibrary.map(({ name, size, modified }, id) => ({ id, name, size, modified }))
    },
    readTake: async id => {
      const entry = Number.isInteger(id) ? takeLibrary[id] : null
      if (!entry) throw new Error('Choose an available take.')
      return { name: entry.name, text: await readJsonText(entry.path, 128 * 1024 ** 2) }
    },
    reload: () => { void settingsQueue.then(() => location.reload()) },
  }

  useHashCache(path.join(userData, 'pack-hashes.json'))
  return studio
}

async function boot() {
  const info = await call('studio_info')
  Object.assign(process.env, info.env)
  process.pid = info.pid
  setCwd(info.documents)
  const hashCache = path.join(info.userData, 'pack-hashes.json')
  preloadFile(hashCache, await readFile(hashCache, 'utf8').catch(() => undefined))
  let legacy = {}
  try { legacy = JSON.parse(localStorage.getItem('settings') ?? '{}') ?? {} } catch { /* Defaults. */ }
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) legacy = {}
  info.settings = await call('settings_load', { legacy }).catch(error => { console.error('Profile settings:', error.message); return null })
  window.studio = Object.freeze(createStudio(info))
  // Escape releases the cursor guard immediately, as Electron's before-input-event did.
  window.addEventListener('keydown', event => {
    if (event.code === 'Escape' && !event.repeat) void call('cursor_capture', { active: false }).catch(() => {})
  }, true)
  const script = document.createElement('script')
  script.src = 'build/renderer.js'
  document.head.append(script)
}

boot().catch(error => {
  document.body.textContent = `cs-sim could not start: ${error.message}`
  console.error(error)
})
