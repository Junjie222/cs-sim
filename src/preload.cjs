const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  save: details => ipcRenderer.invoke('save-export', details),
  pathForFile: file => webUtils.getPathForFile(file),
  readDirectorPack: () => ipcRenderer.invoke('read-director-pack'),
  listDirectorMaps: () => ipcRenderer.invoke('list-director-maps'),
  readDirectorMap: id => ipcRenderer.invoke('read-director-map', id),
  listDirectorProjects: () => ipcRenderer.invoke('director-projects'),
  readDirectorProject: id => ipcRenderer.invoke('read-director-project', id),
});
