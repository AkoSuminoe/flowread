const { contextBridge, ipcRenderer } = require('electron');

const checking = process.argv.includes('--flowread-probe');
let bindingsLoaded = false;
if (checking) {
  const fail = () => ipcRenderer.send('startup:error');
  window.addEventListener('error', fail, true);
  window.addEventListener('unhandledrejection', fail);
}

// Every on*() returns an unsubscribe function.
const event = (channel) => (cb) => {
  const fn = (_e, ev) => cb(ev);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('overlay', {
  getConfig: async () => {
    const config = await ipcRenderer.invoke('config:get');
    // boot() ends with startAudio(), which requests config after refreshBindings().
    if (checking && bindingsLoaded) setTimeout(() => ipcRenderer.send('startup:booted'), 0);
    return config;
  },
  updates: {
    get: () => ipcRenderer.invoke('updates:get'),
    check: () => ipcRenderer.invoke('updates:check'),
    download: () => ipcRenderer.invoke('updates:download'),
    cancel: () => ipcRenderer.invoke('updates:cancel'),
    retry: () => ipcRenderer.invoke('updates:retry'),
    install: () => ipcRenderer.invoke('updates:install'),
    reveal: () => ipcRenderer.invoke('updates:reveal'),
    openReleases: () => ipcRenderer.invoke('updates:openReleases'),
    whatsNew: () => ipcRenderer.invoke('updates:whatsNew'),
    dismissWhatsNew: () => ipcRenderer.invoke('updates:dismissWhatsNew'),
    changelog: () => ipcRenderer.invoke('updates:changelog'),
    setPrefs: partial => ipcRenderer.invoke('updates:setPrefs', partial),
    onStatus: event('updates:status'),
    busy: value => ipcRenderer.send('updates:busy', !!value),
    setBusy: value => ipcRenderer.send('updates:busy', !!value),
  },
  onCommand: (cb) => {
    const fn = (_e, name, arg) => cb(name, arg);
    ipcRenderer.on('command', fn);
    return () => ipcRenderer.removeListener('command', fn);
  },
  setEditing: (on) => ipcRenderer.send('ui:editing', !!on),

  displays: {
    list: () => ipcRenderer.invoke('displays:list'),
    moveTo: (id) => ipcRenderer.invoke('window:moveToDisplay', id),
  },
  // Background opacity (0.2–1). Text opacity is renderer-only.
  setOpacity: (v) => ipcRenderer.send('window:setOpacity', v),
  win: {
    underCamera: (width, height) => ipcRenderer.invoke('window:underCamera', width, height),
    // Reading size and place, also while the window is temporarily enlarged.
    getBounds: () => ipcRenderer.invoke('window:getBounds'),
    setBounds: (b) => ipcRenderer.invoke('window:setBounds', b),
    // Temporarily grow to at least w×h (settings/editor); restore() returns to the previous bounds.
    expand: (w, h) => ipcRenderer.invoke('window:expand', w, h),
    restore: () => ipcRenderer.invoke('window:restore'),
  },
  ghost: {
    set: (on) => ipcRenderer.send('ghost:set', !!on),
    // While the pointer is over the exit button in click-through mode, accept clicks again.
    hover: (over) => ipcRenderer.send('ghost:hover', !!over),
  },
  capture: {
    get: () => ipcRenderer.invoke('capture:get'),
    set: (on) => ipcRenderer.invoke('capture:set', !!on),
    onStatus: event('capture:status'),
  },
  wheel: {
    get: () => ipcRenderer.invoke('wheel:get'),
    set: (key) => ipcRenderer.invoke('wheel:set', key),
  },
  keys: {
    // Never returns key values, only where each one comes from.
    status: () => ipcRenderer.invoke('keys:status'),
    set: (name, value) => ipcRenderer.invoke('keys:set', name, value),
  },

  script: {
    openFile: () => ipcRenderer.invoke('script:openFile'),
    builtin: () => ipcRenderer.invoke('script:builtin'),
  },

  bindings: {
    get: async () => {
      const info = await ipcRenderer.invoke('bindings:get');
      bindingsLoaded = true;
      return info;
    },
    // accel: string = assign, null = clear, '__default__' = back to default
    set: (id, accel) => ipcRenderer.invoke('bindings:set', id, accel),
    resetAll: () => ipcRenderer.invoke('bindings:resetAll'),
    capture: (on) => ipcRenderer.invoke('bindings:capture', !!on),
  },

  stt: {
    start: (opts) => ipcRenderer.invoke('stt:start', opts || {}),
    stop: () => ipcRenderer.invoke('stt:stop'),
    send: (u8) => ipcRenderer.send('stt:chunk', u8),
    onEvent: event('stt:event'),
  },

  claude: {
    ask: (lines, id) => ipcRenderer.send('claude:ask', lines, id),
    cancel: () => ipcRenderer.send('claude:cancel'),
    onEvent: event('claude:event'),
  },
});
