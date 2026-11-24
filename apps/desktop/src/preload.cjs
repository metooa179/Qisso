const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('kathaDesktop', {
  platform: process.platform,
  version: process.versions.electron,
});
