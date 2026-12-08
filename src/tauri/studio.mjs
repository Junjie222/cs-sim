// The Tauri build's window.studio. It mirrors src/preload.cjs + src/main.cjs: the same methods,
// validation and messages. The pack readers run here over the Rust file primitives; Rust owns
// settings, dialogs, process launches and the cursor guard.
import path, { setCwd } from './shims/path.mjs'
import { call } from './shims/native.mjs'
import { preloadFile } from './shims/fs.mjs'
import { process } from './shims/process.mjs'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from './shims/fs-promises.mjs'
import { createHash, randomUUID } from './shims/crypto.mjs'
import { encodePng } from './png.mjs'
import pack from '../located-pack.cjs'
import directorFiles from '../director-files.cjs'

const {
  directorCapabilities, directorLaunchEnvironment, useHashCache, directorSourceSceneManifest, findDirectorExecutable,
  findDirectorMapDemo, findSourceDirectorExecutable, inspectLocalVrfDemo, isCounterStrikeMap,
  listDirectorCosmetics, listDirectorMaps, listDirectorPlayers, listWeaponAudio,
  readDirectorAgentHands, readDirectorCosmetic, readDirectorMap, readDirectorMapArmory, readDirectorPack,
  readDirectorPlayerAgent, readDirectorPlayerShared, readStagedMapSceneChunk, readWeaponAudioClip,
} = pack
const { saveDirectorPair, saveDirectorThumbnail, sidecarFor } = directorFiles

const formats = new Map([
  ['json', 'Movement replay'], ['mp4', 'MPEG-4 video'], ['webm', 'WebM video'], ['png', 'PNG image'],
  ['mvmcine', 'Director project copy'], ['csv', 'FPS log'],
])
const directorFolder = 'VALORANT Movie Maker'
const localProject = value => typeof value === 'string' && value.length <= 1024 && path.isAbsolute(value) &&
  !value.startsWith('\\\\') && path.extname(value).toLowerCase() === '.mvmcine'

async function readJsonText(filename, maxBytes) {
  const handle = await open(filename, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) throw new Error('Invalid Director file size.')
    const buffer = Buffer.alloc(info.size)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (bytesRead !== buffer.length) throw new Error('The Director file changed while reading.')
    return buffer.toString('utf8').replace(/^﻿/, '')
  } finally { await handle.close() }
}

export function createStudio(info) {
  const { documents, appData, localAppData, userData } = info
  const projectsFolder = path.join(documents, directorFolder, 'Projects')

  async function directorProjectChoices() {
    const recents = await readJsonText(path.join(localAppData, directorFolder, 'recent-projects.json'), 1024 ** 2)
      .then(JSON.parse).catch(() => null)
    const entries = await readdir(projectsFolder, { withFileTypes: true }).catch(() => [])
    const filenames = recents?.Format === 'mvm-recent-projects-1' && Array.isArray(recents.Projects)
      ? recents.Projects.slice(0, 12).map(row => row?.Path).filter(localProject) : []
    filenames.push(...entries.filter(row => row.isFile()).map(row => path.join(projectsFolder, row.name)).filter(localProject).slice(0, 36))
    const seen = new Set()
    return filenames.filter(filename => {
      const key = path.normalize(filename).toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  async function takeLibraryChoices() {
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

  async function openInDirector(filePath, take) {
    let mapId
    try { mapId = take ? JSON.parse(take).mapId : undefined } catch { mapId = undefined }
    if (isCounterStrikeMap(mapId)) {
      const executable = await findSourceDirectorExecutable(localAppData).catch(() => null)
      if (!executable) return 'Director was not found. Start it once (launch.bat), then try again, or open the saved copy from Director.'
      try { await call('spawn_director', { executable, file: filePath, dataRoots: null }) }
      catch { return 'Director could not start. Open the saved copy from Director.' }
      return undefined
    }
    const executable = await findDirectorExecutable(documents).catch(() => null)
    if (!executable) return 'The local Director installation was unavailable. Open the saved copy from Director.'
    try {
      const env = await directorLaunchEnvironment(documents, mapId, process.env)
      await call('spawn_director', { executable, file: filePath, dataRoots: env.MVM_DATA_ROOTS ?? null })
    } catch {
      return 'Director could not start. Open the saved copy from Director.'
    }
    return undefined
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
  let recentProjects = []
  let takeLibrary = []
  let saving = false
  const pickedPaths = new WeakMap()

  const windowsReserved = new Set([
    'CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
    'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
  ])
  function sanitizeProjectFileStem(raw) {
    const cleaned = String(raw ?? '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 80).trim()
    if (!cleaned || windowsReserved.has(cleaned.split('.')[0].trim().toUpperCase())) return null
    return cleaned
  }

  async function saveExport(exportFile) {
    if (saving) throw new Error('Save is unavailable.')
    const { extension, name, data, basePath, openDirector, createNewProject } = exportFile
    const label = formats.get(extension)
    const bytes = (extension === 'json' || extension === 'mvmcine' || extension === 'csv') && typeof data === 'string' ? Buffer.from(data)
      : (extension === 'mp4' || extension === 'webm' || extension === 'png') && data instanceof ArrayBuffer ? Buffer.from(data) : null
    const forDirector = extension === 'mvmcine'
    const isNewDirector = forDirector && createNewProject === true
    const projectStem = isNewDirector ? sanitizeProjectFileStem(name) : null
    const validName = isNewDirector ? Boolean(projectStem) : (typeof name === 'string' && /^[a-z0-9-]{1,115}$/.test(name))
    if (!label || !validName || !bytes?.length || bytes.length > 550 * 1024 ** 2) throw new Error('Invalid export data.')
    if (openDirector === true && !forDirector) throw new Error('Only Director projects can be opened in Director.')
    if (openDirector === true && (typeof exportFile.take !== 'string' || !exportFile.take.length ||
        Buffer.byteLength(exportFile.take) > 128 * 1024 ** 2)) throw new Error('The movement take could not be saved for handoff.')
    if (forDirector && !isNewDirector && (typeof basePath !== 'string' || !path.isAbsolute(basePath) || path.extname(basePath).toLowerCase() !== '.mvmcine')) {
      throw new Error('Choose a saved Director project first.')
    }

    saving = true
    let temporary
    try {
      let filePath
      if (isNewDirector) {
        await mkdir(projectsFolder, { recursive: true })
        filePath = path.join(projectsFolder, projectStem + '.mvmcine')
      } else {
        filePath = forDirector && openDirector === true
          ? path.join(path.dirname(basePath), `${name}.${extension}`)
          : await call('save_dialog', {
            title: `Save ${label.toLowerCase()}`,
            defaultPath: forDirector ? path.join(path.dirname(basePath), `${name}.${extension}`) : `${name}.${extension}`,
            filterName: label, extension,
          })
        if (!filePath) return null
        if (path.extname(filePath).toLowerCase() !== `.${extension}`) throw new Error(`Use the .${extension} extension for this export.`)
        if (forDirector && (path.dirname(filePath).toLowerCase() !== path.dirname(basePath).toLowerCase() || filePath.toLowerCase() === basePath.toLowerCase())) {
          throw new Error('Save the copy beside the original project under a new name.')
        }
      }
      if (forDirector && (openDirector === true || isNewDirector)) {
        const project = isNewDirector ? JSON.parse(data) : null
        const binding = project?.Demo?.SourceTake
        if (binding) {
          if (typeof exportFile.take !== 'string' || createHash('sha256').update(exportFile.take).digest('hex') !== project.Demo.Sha256)
            throw new Error('The captured take no longer matches the Director project.')
          const manifest = await directorSourceSceneManifest(documents, binding.MapId, binding.SceneSha256)
          if (manifest) binding.ManifestHint = manifest
        }
        filePath = await saveDirectorPair(filePath, openDirector === true || binding ? exportFile.take : null, candidate => {
          if (!binding) return bytes
          project.Demo.PathHint = sidecarFor(candidate)
          const output = Buffer.from(JSON.stringify(project, null, 2))
          if (output.length > 4 * 1024 ** 2) throw new Error('The Director project exceeds 4 MiB. Trim the take and try again.')
          return output
        }, isNewDirector)
        if (isNewDirector) {
          try {
            // director-files hands over BGRA rows (Electron's bitmap order); PNG wants RGBA.
            await saveDirectorThumbnail(filePath, exportFile.thumbnail, (pixels, size) => {
              const rgba = Uint8Array.from(pixels)
              for (let i = 0; i < rgba.length; i += 4) [rgba[i], rgba[i + 2]] = [rgba[i + 2], rgba[i]]
              return Buffer.from(encodePng(rgba, size.width, size.height))
            })
          } catch (error) { console.warn('Could not write the project thumbnail.', error) }
        }
        return { filename: path.basename(filePath), filePath, launchError: await openInDirector(filePath, exportFile.take) }
      }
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
    pathForFile: file => pickedPaths.get(file) ?? '',
    readDirectorPack: async (includeHaven, slots) => {
      if (readingDirectorPack) throw new Error('Prepared Director files are unavailable.')
      readingDirectorPack = true
      try {
        const options = includeHaven && typeof includeHaven === 'object'
          ? { includeHaven: includeHaven.includeHaven !== false, slots: Array.isArray(includeHaven.slots) ? includeHaven.slots : null }
          : { includeHaven: includeHaven !== false, slots: Array.isArray(slots) ? slots : null }
        return await readDirectorPack(documents, options)
      } finally { readingDirectorPack = false }
    },
    listDirectorMaps: () => listDirectorMaps(documents),
    readDirectorMap: (id, options) => {
      const armorySlots = slotList(options?.armorySlots)
      const stageScene = options?.streamScene === true ? scene => {
        const token = randomUUID()
        staged = { token, scene, offset: 0, reading: false }
        return token
      } : undefined
      return queueMapRead(() => readDirectorMap(documents, id, { armorySlots, lightmap: options?.lightmap !== false, stageScene }))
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
      if (!slotList(slots)) throw new Error('Prepared Director weapons are unavailable.')
      return queueMapRead(() => readDirectorMapArmory(documents, id, slots))
    },
    hasDirectorScene: async (id, sha256) => Boolean(await directorSourceSceneManifest(documents, id, sha256)),
    listDirectorCosmetics: previousSignature => listDirectorCosmetics(documents, previousSignature),
    readDirectorCosmetic: key => readDirectorCosmetic(documents, key),
    readDirectorAgentHands: code => readDirectorAgentHands(documents, code),
    listDirectorPlayers: () => listDirectorPlayers(documents),
    readDirectorPlayerAgent: code => readDirectorPlayerAgent(documents, code),
    readDirectorPlayerShared: () => readDirectorPlayerShared(documents),
    listWeaponAudio: () => listWeaponAudio(documents),
    readWeaponAudioClip: relativePath => readWeaponAudioClip(documents, relativePath),
    directorStatus: async () => {
      const [exe, choices] = await Promise.all([
        findDirectorExecutable(documents).catch(() => null),
        directorProjectChoices().catch(() => []),
      ])
      return { installed: Boolean(exe), ...await directorCapabilities(exe), projectCount: choices.length }
    },
    findDirectorMapDemo: mapCode => findDirectorMapDemo(documents, appData, mapCode),
    inspectLocalVrfDemo: filePath => inspectLocalVrfDemo(filePath),
    listDirectorProjects: async () => {
      const entries = []
      for (const basePath of await directorProjectChoices()) {
        try {
          const project = JSON.parse(await readJsonText(basePath, 4 * 1024 ** 2))
          if (project?.Format !== 'mvm-cine-project-1' || !/^[a-f0-9]{64}$/.test(project.Demo?.Sha256 ?? '')) continue
          const name = typeof project.Name === 'string' ? project.Name.slice(0, 128).trim() : ''
          entries.push({ basePath, name: name || path.basename(basePath, path.extname(basePath)) })
        } catch { /* Stale projects are omitted. */ }
      }
      recentProjects = entries
      return recentProjects.map(({ name }, id) => ({ id, name }))
    },
    readDirectorProject: async id => {
      const basePath = Number.isInteger(id) ? recentProjects[id]?.basePath : null
      if (!basePath) throw new Error('Choose an available Director project.')
      return { basePath, text: await readJsonText(basePath, 4 * 1024 ** 2) }
    },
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

  // The two native file pickers need real paths (Director projects and .vrf demos). Open them
  // through Rust and hand the app a File whose path pathForFile can answer.
  async function pickFile(input, extension, label, readContents) {
    const filePath = await call('open_dialog', { filterName: label, extension }).catch(() => null)
    if (!filePath) return
    const bytes = readContents ? await readFile(filePath) : new Uint8Array(0)
    const file = new File([bytes], path.basename(filePath))
    pickedPaths.set(file, filePath)
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change'))
  }
  const nativeClick = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function () {
    if (this.id === 'director-file') return void pickFile(this, 'mvmcine', 'Director project', true)
    if (this.id === 'director-vrf-file') return void pickFile(this, 'vrf', 'Valorant replay', false)
    return nativeClick.call(this)
  }
  useHashCache(path.join(userData, 'pack-hashes.json'))
  return studio
}

async function boot() {
  const info = await call('studio_info')
  Object.assign(process.env, info.env)
  process.pid = info.pid
  setCwd(info.documents)
  for (const file of [path.join(info.userData, 'pack-hashes.json'), path.join(info.localAppData, 'Director', 'install.json')]) {
    preloadFile(file, await readFile(file, 'utf8').catch(() => undefined))
  }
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
