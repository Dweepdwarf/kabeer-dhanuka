/**
 * VISION Browser — Narrow Typed Preload Bridge.
 * Zero raw ipcRenderer exposure; contextIsolation + sandbox safe.
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('visionBrowser', {
  getState: () => ipcRenderer.invoke('vision:get-state'),
  newTab: (url) => ipcRenderer.invoke('vision:new-tab', url),
  closeTab: (tabId) => ipcRenderer.invoke('vision:close-tab', tabId),
  selectTab: (tabId) => ipcRenderer.invoke('vision:select-tab', tabId),
  navigate: (input) => ipcRenderer.invoke('vision:navigate', input),
  goBack: () => ipcRenderer.invoke('vision:go-back'),
  goForward: () => ipcRenderer.invoke('vision:go-forward'),
  reload: () => ipcRenderer.invoke('vision:reload'),
  toggleSidePanel: (force) => ipcRenderer.invoke('vision:toggle-side-panel', force),
  setProfile: (profileId) => ipcRenderer.invoke('vision:set-profile', profileId),
  clearWebsiteData: (origin) => ipcRenderer.invoke('vision:clear-website-data', origin),
  extractActivePage: () => ipcRenderer.invoke('vision:extract-active-page'),
  backendFetch: (route, method, body) => ipcRenderer.invoke('vision:backend-fetch', route, method, body),
  onTabsUpdated: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('vision:tabs-updated', listener);
    return () => ipcRenderer.removeListener('vision:tabs-updated', listener);
  },
});
