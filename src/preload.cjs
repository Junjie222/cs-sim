const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  save: details => ipcRenderer.invoke('save-export', details),
  pathForFile: file => webUtils.getPathForFile(file),
  readDirectorPack: () => ipcRenderer.invoke('read-director-pack'),
});
