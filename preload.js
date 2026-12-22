const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  onCommand: (cb) => ipcRenderer.on('command', (_e, name, arg) => cb(name, arg)),
  setEditing: (on) => ipcRenderer.send('ui:editing', !!on),

  displays: {
    list: () => ipcRenderer.invoke('displays:list'),
    moveTo: (id) => ipcRenderer.invoke('window:moveToDisplay', id),
  },
  setOpacity: (v) => ipcRenderer.send('window:setOpacity', v),
  win: {
    underCamera: (width, height) => ipcRenderer.invoke('window:underCamera', width, height),
    getBounds: () => ipcRenderer.invoke('window:getBounds'),
    setBounds: (b) => ipcRenderer.invoke('window:setBounds', b),
  },

  script: {
    openFile: () => ipcRenderer.invoke('script:openFile'),
    builtin: () => ipcRenderer.invoke('script:builtin'),
  },

  bindings: {
    get: () => ipcRenderer.invoke('bindings:get'),
    // accel: string = assign, null = clear, '__default__' = back to default
    set: (id, accel) => ipcRenderer.invoke('bindings:set', id, accel),
    resetAll: () => ipcRenderer.invoke('bindings:resetAll'),
    capture: (on) => ipcRenderer.invoke('bindings:capture', !!on),
  },

  stt: {
    start: (opts) => ipcRenderer.invoke('stt:start', opts || {}),
    stop: () => ipcRenderer.invoke('stt:stop'),
    send: (u8) => ipcRenderer.send('stt:chunk', u8),
    onEvent: (cb) => ipcRenderer.on('stt:event', (_e, ev) => cb(ev)),
  },

  claude: {
    ask: (lines) => ipcRenderer.send('claude:ask', lines),
    onEvent: (cb) => ipcRenderer.on('claude:event', (_e, ev) => cb(ev)),
  },
});
