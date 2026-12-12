const { contextBridge, ipcRenderer } = require('electron');
const on = (ch, cb) => { const h = (_e, ...a) => cb(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };
contextBridge.exposeInMainWorld('api', {
  info: () => ipcRenderer.invoke('app:info'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  getAuth: () => ipcRenderer.invoke('auth:get'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (p) => ipcRenderer.invoke('settings:set', p),
  getLog: () => ipcRenderer.invoke('log:all'),
  clearLog: () => ipcRenderer.send('log:clear'),
  exportLog: (t) => ipcRenderer.invoke('log:export', t),
  setLayout: (b) => ipcRenderer.send('layout:set', b),
  nav: (c, a) => ipcRenderer.send('nav', c, a),
  onLogAdd: (cb) => on('log:add', cb), onLogUpdate: (cb) => on('log:update', cb), onLogClear: (cb) => on('log:clear', cb),
  onNav: (cb) => on('nav:state', cb)
});
