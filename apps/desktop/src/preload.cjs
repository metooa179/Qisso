const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('qissoDesktop', {
  platform: process.platform,
  version: process.versions.electron,
});
