'use strict';

/* Pont minimal et explicite entre la fenêtre (sandbox) et le processus principal. */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iris', {
  getInfo: () => ipcRenderer.invoke('iris:getInfo'),
  setSettings: (partial) => ipcRenderer.invoke('iris:setSettings', partial),
  retryLyrics: () => ipcRenderer.send('iris:retryLyrics'),
  cycleLyrics: () => ipcRenderer.send('iris:cycleLyrics'),
  copyText: (text) => ipcRenderer.send('iris:copyText', String(text).slice(0, 600)),
  openAutomationSettings: () => ipcRenderer.send('iris:openAutomationSettings'),
  installUpdate: () => ipcRenderer.send('iris:installUpdate'),
  openReleases: () => ipcRenderer.send('iris:openReleases'),
  onEvent(callback) {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('iris:event', handler);
    return () => ipcRenderer.removeListener('iris:event', handler);
  },
});
