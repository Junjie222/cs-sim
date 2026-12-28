const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  updates: {
    check: () => ipcRenderer.invoke('update-check'),
    install: () => ipcRenderer.invoke('update-install'),
    cancel: () => ipcRenderer.send('update-cancel'),
    onProgress: callback => ipcRenderer.on('update-progress', (_, percent) => callback(percent)),
  },
  setEditorZoom: factor => { if (Number.isFinite(factor) && factor >= 0.5 && factor <= 2) webFrame.setZoomFactor(factor); },
  loadSettings: legacy => ipcRenderer.sendSync('profile-settings', 'load', legacy),
  saveSettings: changes => ipcRenderer.sendSync('profile-settings', 'save', changes),
  saveSettingsAsync: changes => ipcRenderer.invoke('profile-settings-save', changes),
  saveSessionLoadouts: loadouts => ipcRenderer.invoke('save-session-loadouts', loadouts),
  resumeFromEscape: () => ipcRenderer.invoke('resume-from-escape'),
  reload: () => ipcRenderer.send('reload-studio'),
  setCursorCaptured: captured => ipcRenderer.send('game-cursor-capture', captured),
  save: details => ipcRenderer.invoke('save-export', details),
  openVideoStream: details => ipcRenderer.invoke('video-stream-open', details),
  writeVideoStream: (token, position, data) => ipcRenderer.invoke('video-stream-write', token, position, data),
  closeVideoStream: (token, commit, sidecar) => ipcRenderer.invoke('video-stream-close', token, commit, sidecar),
  revealLastSave: () => ipcRenderer.invoke('reveal-last-save'),
  // How far a render is ({ progress } 0 to 1 on the taskbar, nothing to end it, { done } what it saved), and the last video (render-status.cjs).
  renderStatus: state => ipcRenderer.invoke('render-status', state),
  openLastVideo: () => ipcRenderer.invoke('open-last-video'),
  // A folder of numbered frames, the folder renders go to, a frame on the clipboard (export-files.cjs).
  exportFolder: {
    open: details => ipcRenderer.invoke('export-folder-open', details),
    write: (token, file, data) => ipcRenderer.invoke('export-folder-write', token, file, data),
    close: (token, commit) => ipcRenderer.invoke('export-folder-close', token, commit),
  },
  // Videos made by an ffmpeg that is installed (ffmpeg-export.cjs): get, choose or reset where it is; then frames as RGBA, top row first.
  ffmpeg: {
    info: action => ipcRenderer.invoke('ffmpeg-info', action),
    open: details => ipcRenderer.invoke('ffmpeg-open', details),
    write: (token, frame) => ipcRenderer.invoke('ffmpeg-write', token, frame),
    close: (token, commit, sidecar) => ipcRenderer.invoke('ffmpeg-close', token, commit, sidecar),
  },
  outputFolder: action => ipcRenderer.invoke('export-output-folder', action),
  copyImage: data => ipcRenderer.invoke('export-copy-image', data),
  setFullScreen: on => ipcRenderer.invoke('window-fullscreen', on),
  readDirectorPack: (includeHaven, slots) => ipcRenderer.invoke('read-director-pack', includeHaven, slots),
  listDirectorMaps: () => ipcRenderer.invoke('list-director-maps'),
  listOtherMaps: () => ipcRenderer.invoke('list-other-maps'),
  openMapsFolder: () => ipcRenderer.invoke('open-maps-folder'),
  // Making maps and weapons from Counter-Strike 2, the installed one or its files from Steam (setup-ipc.cjs). `maps` are codes such as de_mirage, `weapons`
  // slots; onState returns a way to stop listening.
  setup: {
    info: (maps, weapons) => ipcRenderer.invoke('setup-info', maps, weapons),
    find: maps => ipcRenderer.invoke('setup-find', maps),
    chooseFolder: maps => ipcRenderer.invoke('setup-choose-folder', maps),
    start: details => ipcRenderer.invoke('setup-start', details),
    cancel: () => ipcRenderer.invoke('setup-cancel'),
    discard: () => ipcRenderer.invoke('setup-discard'),
    state: () => ipcRenderer.invoke('setup-state'),
    // Whether the player is out of the lobby. Weapons are made in the lobby only.
    playing: on => ipcRenderer.invoke('setup-playing', on),
    openLog: () => ipcRenderer.invoke('setup-open-log'),
    onState: callback => {
      const told = (_event, state) => callback(state);
      ipcRenderer.on('setup-state', told);
      return () => ipcRenderer.removeListener('setup-state', told);
    },
  },
  readDirectorMap: (id, options) => ipcRenderer.invoke('read-director-map', id, options),
  readDirectorMapArmory: (id, slots) => ipcRenderer.invoke('read-director-map-armory', id, slots),
  locateDirectorMapArmory: (id, slots) => ipcRenderer.invoke('locate-director-map-armory', id, slots),
  readDirectorMapModels: (id, names) => ipcRenderer.invoke('read-director-map-models', id, names),
  // Bytes of RAM the whole computer has free: the lobby gives models back when other programs are short of it.
  freeMemory: () => process.getSystemMemoryInfo().free * 1024,
  listDirectorCosmetics: previousSignature => ipcRenderer.invoke('list-director-cosmetics', previousSignature),
  readDirectorCosmetic: key => ipcRenderer.invoke('read-director-cosmetic', key),
  readDirectorAgentHands: code => ipcRenderer.invoke('read-director-agent-hands', code),
  listDirectorPlayers: () => ipcRenderer.invoke('list-director-players'),
  readDirectorPlayerAgent: code => ipcRenderer.invoke('read-director-player-agent', code),
  readDirectorPlayerShared: () => ipcRenderer.invoke('read-director-player-shared'),
  listWeaponAudio: () => ipcRenderer.invoke('list-weapon-audio'),
  readWeaponAudioClip: relativePath => ipcRenderer.invoke('read-weapon-audio-clip', relativePath),
  listTakes: () => ipcRenderer.invoke('list-takes'),
  readTake: id => ipcRenderer.invoke('read-take', id),
  openTake: () => ipcRenderer.invoke('open-take'),
  launchTake: () => ipcRenderer.invoke('launch-take'),
  takeManager: {
    // `quick` answers at once: a take not read before is `pending` and its details() are asked for one by one.
    list: quick => ipcRenderer.invoke('take-manager-list', quick === true),
    details: id => ipcRenderer.invoke('take-manager-details', id),
    picture: id => ipcRenderer.invoke('take-manager-picture', id),
    read: id => ipcRenderer.invoke('take-manager-read', id),
    rename: (id, name) => ipcRenderer.invoke('take-manager-rename', id, name),
    keep: (id, name) => ipcRenderer.invoke('take-manager-keep', id, name),
    remove: id => ipcRenderer.invoke('take-manager-delete', id),
    reveal: id => ipcRenderer.invoke('take-manager-reveal', id),
    openFolder: () => ipcRenderer.invoke('take-manager-folder'),
  },
  autosaveTake: (name, text) => ipcRenderer.invoke('autosave-take', name, text),
  saveTakePicture: (name, bytes, replace) => ipcRenderer.invoke('take-picture-save', name, bytes, replace === true),
});
