const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  save: details => ipcRenderer.invoke('save-export', details),
  pathForFile: file => webUtils.getPathForFile(file),
  readDirectorPack: () => ipcRenderer.invoke('read-director-pack'),
  listDirectorMaps: () => ipcRenderer.invoke('list-director-maps'),
  readDirectorMap: id => ipcRenderer.invoke('read-director-map', id),
  listDirectorCosmetics: () => ipcRenderer.invoke('list-director-cosmetics'),
  readDirectorCosmetic: key => ipcRenderer.invoke('read-director-cosmetic', key),
  readDirectorAgentHands: code => ipcRenderer.invoke('read-director-agent-hands', code),
  listDirectorPlayers: () => ipcRenderer.invoke('list-director-players'),
  readDirectorPlayerAgent: code => ipcRenderer.invoke('read-director-player-agent', code),
  readDirectorPlayerShared: () => ipcRenderer.invoke('read-director-player-shared'),
  directorStatus: () => ipcRenderer.invoke('director-status'),
  findDirectorMapDemo: mapCode => ipcRenderer.invoke('director-map-demo', mapCode),
  inspectLocalVrfDemo: filePath => ipcRenderer.invoke('director-inspect-vrf', filePath),
  listDirectorProjects: () => ipcRenderer.invoke('director-projects'),
  readDirectorProject: id => ipcRenderer.invoke('read-director-project', id),
});
