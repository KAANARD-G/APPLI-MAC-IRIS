'use strict';

/* Pont minimal et explicite entre la fenêtre (sandbox) et le processus principal. */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iris', {
  getInfo: () => ipcRenderer.invoke('iris:getInfo'),
  setSettings: (partial) => ipcRenderer.invoke('iris:setSettings', partial),
  retryLyrics: () => ipcRenderer.send('iris:retryLyrics'),
  openAutomationSettings: () => ipcRenderer.send('iris:openAutomationSettings'),
  onEvent(callback) {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('iris:event', handler);
    return () => ipcRenderer.removeListener('iris:event', handler);
  },
});
