const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('streamTryOBS', {
  getSettings: () => ipcRenderer.invoke('obs:get-settings'),
  getSnapshot: () => ipcRenderer.invoke('obs:get-snapshot'),
  connect: (settings) => ipcRenderer.invoke('obs:connect', settings),
  disconnect: () => ipcRenderer.invoke('obs:disconnect'),
  perform: (action, payload) => ipcRenderer.invoke('obs:perform', action, payload),
  onUpdate: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('obs:update', listener);
    return () => ipcRenderer.removeListener('obs:update', listener);
  }
});
