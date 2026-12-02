const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('streamtryObs', {
  connect: config => ipcRenderer.invoke('obs:connect', config),
  disconnect: () => ipcRenderer.invoke('obs:disconnect'),
  request: (type, data) => ipcRenderer.invoke('obs:request', type, data),
  getState: () => ipcRenderer.invoke('obs:get-state'),
  refresh: () => ipcRenderer.invoke('obs:refresh'),
  getSaved: () => ipcRenderer.invoke('obs:get-saved'),
  forgetSaved: () => ipcRenderer.invoke('obs:forget-saved'),
  onState: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('obs:state', listener);
    return () => ipcRenderer.removeListener('obs:state', listener);
  }
});
contextBridge.exposeInMainWorld('relay', {
  getLocalIngest: () => ipcRenderer.invoke('get-local-ingest'),
  regenerateKey: () => ipcRenderer.invoke('regenerate-local-key'),
  goLive: destinations => ipcRenderer.invoke('go-live', destinations),
  stopLive: () => ipcRenderer.invoke('stop-live'),
  onLog: cb => ipcRenderer.on('relay-log', (_e,line)=>cb(line)),
  onBitrate: cb => ipcRenderer.on('relay-bitrate', (_e,kbps)=>cb(kbps)),
  onStopped: cb => ipcRenderer.on('relay-stopped', (_e,code)=>cb(code))
});