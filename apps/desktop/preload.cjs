'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vyro', {
  config: () => ipcRenderer.invoke('vyro:config'),
  perf: () => ipcRenderer.invoke('vyro:perf'),
  fullscreen: () => ipcRenderer.invoke('vyro:fullscreen'),
  quit: () => ipcRenderer.invoke('vyro:quit'),
  copyPairing: url => ipcRenderer.invoke('vyro:copy-pairing', url),
  setCameraAccess: allow => ipcRenderer.invoke('vyro:camera-access', Boolean(allow)),
  startSensing: (expressions, extended, waves) => ipcRenderer.invoke('vyro:start', expressions, extended, waves),
  sendFrame: packet => ipcRenderer.send('vyro:frame', packet),
  stopSensing: () => ipcRenderer.invoke('vyro:stop'),
  onSensing: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('vyro:sensing', listener);
    return () => ipcRenderer.removeListener('vyro:sensing', listener);
  },
});
