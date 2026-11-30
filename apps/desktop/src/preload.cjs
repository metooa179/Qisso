const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qissoDesktop', {
  platform: process.platform,
  version: process.versions.electron,
  /** Mirrors the bell count onto the dock icon. */
  setBadge: (count) => ipcRenderer.invoke('qisso:badge', count),
});
