const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agesDesktop', {
  isElectron: true,
  platform: process.platform,
  openOverlay: (opts) => ipcRenderer.invoke('ages:open-overlay', opts || null),
  closeOverlay: () => ipcRenderer.invoke('ages:close-overlay'),
  toggleNotch: () => ipcRenderer.invoke('ages:toggle-notch'),
  setNotchExpanded: (expanded) => ipcRenderer.invoke('ages:set-notch-expanded', Boolean(expanded)),
  syncNotchRegion: (rect) => ipcRenderer.invoke('ages:sync-notch-region', rect),
  setNotchIgnoreMouse: (ignore) => ipcRenderer.invoke('ages:set-notch-ignore-mouse', Boolean(ignore)),
  setNotchStyle: (style) => ipcRenderer.invoke('ages:set-notch-style', style),
  triggerGlow: (payload) => ipcRenderer.invoke('ages:trigger-glow', payload),
  trayCommand: (command) => ipcRenderer.invoke('ages:tray-command', command),
  onVoiceShortcut: (cb) => {
    const handler = (_evt, mode) => cb(mode);
    ipcRenderer.on('ages:voice-shortcut', handler);
    return () => ipcRenderer.removeListener('ages:voice-shortcut', handler);
  },
  onPttState: (cb) => {
    const handler = (_evt, state) => cb(state);
    ipcRenderer.on('ages:ptt-state', handler);
    return () => ipcRenderer.removeListener('ages:ptt-state', handler);
  },
  onVoiceEvent: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:voice-event', handler);
    return () => ipcRenderer.removeListener('ages:voice-event', handler);
  },
  onGlowUpdate: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:glow-update', handler);
    return () => ipcRenderer.removeListener('ages:glow-update', handler);
  },
  onNotchStyleChanged: (cb) => {
    const handler = (_evt, style) => cb(style);
    ipcRenderer.on('ages:notch-style-changed', handler);
    return () => ipcRenderer.removeListener('ages:notch-style-changed', handler);
  },
  onNotchHover: (cb) => {
    const handler = (_evt, hovered) => cb(Boolean(hovered));
    ipcRenderer.on('ages:notch-hover', handler);
    return () => ipcRenderer.removeListener('ages:notch-hover', handler);
  },
  showMainWindow: (tab) => ipcRenderer.invoke('ages:show-main', tab || null),
  windowControl: (action) => ipcRenderer.invoke('ages:window-control', action),
  captureScreen: () => ipcRenderer.invoke('ages:capture-screen'),
  setOverlayPointerState: (state) => ipcRenderer.invoke('ages:overlay-pointer-state', state || {}),
  updateFallbackHotkey: (accelerator) => ipcRenderer.invoke('ages:set-fallback-hotkey', accelerator),
  onOverlayCaptured: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:overlay-captured', handler);
    return () => ipcRenderer.removeListener('ages:overlay-captured', handler);
  },
  onOverlayHotkey: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:overlay-hotkey', handler);
    return () => ipcRenderer.removeListener('ages:overlay-hotkey', handler);
  },
  onOverlayVoiceCommand: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:overlay-voice-command', handler);
    return () => ipcRenderer.removeListener('ages:overlay-voice-command', handler);
  },
  onOverlayReset: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('ages:overlay-reset', handler);
    return () => ipcRenderer.removeListener('ages:overlay-reset', handler);
  },
  onNavigateTab: (cb) => {
    const handler = (_evt, tab) => cb(tab);
    ipcRenderer.on('ages:navigate-tab', handler);
    return () => ipcRenderer.removeListener('ages:navigate-tab', handler);
  },
  setCursorPhase: (payload) => ipcRenderer.invoke('ages:set-cursor-phase', payload || { phase: 'standby' }),
  setCursorColor: (color) => ipcRenderer.invoke('ages:set-cursor-color', color),
  setLoginItem: (openAtLogin) => ipcRenderer.invoke('ages:set-login-item', Boolean(openAtLogin)),
  onCursorColor: (cb) => {
    const handler = (_evt, color) => cb(color);
    ipcRenderer.on('ages:cursor-color', handler);
    return () => ipcRenderer.removeListener('ages:cursor-color', handler);
  },
  onCursorPhase: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:cursor-phase', handler);
    return () => ipcRenderer.removeListener('ages:cursor-phase', handler);
  },
  onCursorMotion: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:cursor-motion', handler);
    return () => ipcRenderer.removeListener('ages:cursor-motion', handler);
  },
  onCursorClick: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('ages:cursor-click', handler);
    return () => ipcRenderer.removeListener('ages:cursor-click', handler);
  },
});
