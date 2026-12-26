/**
 * VISION Browser — Narrow Typed Preload Bridge.
 * Zero raw ipcRenderer exposure; contextIsolation + sandbox safe.
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  if (typeof handler !== 'function') return () => {};
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('visionBrowser', {
  getState: () => ipcRenderer.invoke('vision:get-state'),
  newTab: (url, opts) => ipcRenderer.invoke('vision:new-tab', url, opts),
  closeTab: (tabId) => ipcRenderer.invoke('vision:close-tab', tabId),
  duplicateTab: (tabId) => ipcRenderer.invoke('vision:duplicate-tab', tabId),
  pinTab: (tabId, pinned) => ipcRenderer.invoke('vision:pin-tab', tabId, pinned),
  groupTab: (tabId, groupName) => ipcRenderer.invoke('vision:group-tab', tabId, groupName),
  reopenClosedTab: () => ipcRenderer.invoke('vision:reopen-closed-tab'),
  selectTab: (tabId) => ipcRenderer.invoke('vision:select-tab', tabId),
  navigate: (input, vertical) => ipcRenderer.invoke('vision:navigate', input, vertical),
  goBack: () => ipcRenderer.invoke('vision:go-back'),
  goForward: () => ipcRenderer.invoke('vision:go-forward'),
  reload: () => ipcRenderer.invoke('vision:reload'),
  stopLoading: () => ipcRenderer.invoke('vision:stop-loading'),
  goHome: () => ipcRenderer.invoke('vision:home'),
  setZoom: (factor) => ipcRenderer.invoke('vision:set-zoom', factor),
  toggleFullscreen: () => ipcRenderer.invoke('vision:toggle-fullscreen'),
  toggleFindBar: (open) => ipcRenderer.invoke('vision:toggle-find-bar', open),
  findInPage: (query, options) => ipcRenderer.invoke('vision:find-in-page', query, options),
  toggleSidePanel: (force) => ipcRenderer.invoke('vision:toggle-side-panel', force),
  resizeSidePanel: (width) => ipcRenderer.invoke('vision:resize-side-panel', width),
  setSearchEngine: (engine) => ipcRenderer.invoke('vision:set-search-engine', engine),
  emergencyStop: () => ipcRenderer.invoke('vision:emergency-stop'),
  setAutomationPaused: (paused) => ipcRenderer.invoke('vision:set-automation-paused', paused),
  downloadAction: (id, action) => ipcRenderer.invoke('vision:download-action', id, action),
  setProfile: (profileId) => ipcRenderer.invoke('vision:set-profile', profileId),
  clearWebsiteData: (origin) => ipcRenderer.invoke('vision:clear-website-data', origin),
  extractActivePage: () => ipcRenderer.invoke('vision:extract-active-page'),
  domAction: (action) => ipcRenderer.invoke('vision:dom-action', action),
  checkUpdates: () => ipcRenderer.invoke('vision:check-updates'),
  setCrashLogging: (enabled) => ipcRenderer.invoke('vision:set-crash-logging', enabled),
  backendFetch: (route, method, body) => ipcRenderer.invoke('vision:backend-fetch', route, method, body),
  onTabsUpdated: (handler) => subscribe('vision:tabs-updated', handler),
  onShortcut: (handler) => subscribe('vision:shortcut', handler),
  onFindResult: (handler) => subscribe('vision:find-result', handler),
  onAskSelection: (handler) => subscribe('vision:ask-selection', handler),
  onEmergencyStopped: (handler) => subscribe('vision:emergency-stopped', handler),
});
