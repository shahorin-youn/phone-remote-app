const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  info: () => ipcRenderer.invoke('info'),
  newPin: () => ipcRenderer.invoke('new-pin'),
  autostart: v => ipcRenderer.invoke('autostart', v),
});
