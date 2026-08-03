const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('relay', {
  getLocalIngest: () => ipcRenderer.invoke('get-local-ingest'),
  regenerateKey: () => ipcRenderer.invoke('regenerate-local-key'),
  goLive: (destinations) => ipcRenderer.invoke('go-live', destinations),
  stopLive: () => ipcRenderer.invoke('stop-live'),
  onLog: (cb) => ipcRenderer.on('relay-log', (_e, line) => cb(line)),
  onBitrate: (cb) => ipcRenderer.on('relay-bitrate', (_e, kbps) => cb(kbps)),
  onStopped: (cb) => ipcRenderer.on('relay-stopped', (_e, code) => cb(code))
});
