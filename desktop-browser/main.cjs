/**
 * VISION Browser — Standalone Windows Electron + Chromium Main Process.
 *
 * Security invariants:
 *   - contextIsolation: true, nodeIntegration: false, sandbox: true everywhere.
 *   - Narrow typed preload bridge (`preload.cjs`); zero raw ipcRenderer exposure.
 *   - Blocks unsafe URI schemes (javascript:, vbscript:, file:, data:, chrome:, edge:).
 *   - Enforces per-origin permission checks synced with VISION backend (/api/browser/permissions).
 *   - Prompts user before saving downloads or running sensitive actions.
 */

'use strict';

const {
  app,
  BrowserWindow,
  WebContentsView,
  BrowserView,
  dialog,
  ipcMain,
  session,
  shell,
} = require('electron');
const path = require('node:path');
const crypto = require('node:crypto');

const BACKEND_URL = (process.env.VISION_BACKEND_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const CHROME_TOP_HEIGHT = 96;
const SIDE_PANEL_WIDTH = 360;
const DEFAULT_HOME = 'about:blank';

let mainWindow = null;
let sidePanelOpen = false;
let activeProfileId = 'prof_default';
let activeSessionId = 'sess_default';
let activeTabId = null;
const lockClientId = `electron_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
let lockHeartbeatTimer = null;

/** @type {Map<string, { id: string; title: string; url: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; view: any }>} */
const tabs = new Map();

const BLOCKED_SCHEME_RE = /^(javascript|vbscript|file|data|chrome|edge):/i;

function safeProfileKey(profileId) {
  const cleaned = String(profileId || 'prof_default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned || 'prof_default';
}

function getPartitionName(profileId) {
  return `persist:vision_${safeProfileKey(profileId)}`;
}

async function acquireBackendProfileLock(profileId) {
  const res = await fetchJson('/api/browser/profile-lock/acquire', {
    method: 'POST',
    body: JSON.stringify({
      profileId,
      ownerClientId: lockClientId,
      ownerKind: 'electron_desktop',
      pid: process.pid,
      ttlSeconds: 60,
    }),
  });
  // If backend is offline (status 0), allow local standalone launch safely
  if (res.status === 0) return { ok: true, offline: true };
  if (res.status === 409) {
    return {
      ok: false,
      error:
        (res.data && res.data.error) ||
        'This browser profile is currently locked by another running browser window. Close the other window first.',
    };
  }
  if (res.ok) {
    startLockHeartbeat(profileId);
    return { ok: true };
  }
  return { ok: true, offline: true };
}

function startLockHeartbeat(profileId) {
  if (lockHeartbeatTimer) clearInterval(lockHeartbeatTimer);
  lockHeartbeatTimer = setInterval(() => {
    fetchJson('/api/browser/profile-lock/renew', {
      method: 'POST',
      body: JSON.stringify({
        profileId,
        ownerClientId: lockClientId,
        ttlSeconds: 60,
      }),
    }).catch(() => {});
  }, 25_000);
}

async function releaseBackendProfileLock(profileId) {
  if (lockHeartbeatTimer) {
    clearInterval(lockHeartbeatTimer);
    lockHeartbeatTimer = null;
  }
  await fetchJson('/api/browser/profile-lock/release', {
    method: 'POST',
    body: JSON.stringify({ profileId, ownerClientId: lockClientId }),
  }).catch(() => {});
}

async function wipePersistentPartition(profileId, origin) {
  const targetSession = session.fromPartition(getPartitionName(profileId));
  const opts = origin ? { origin } : {};
  await targetSession.clearStorageData(opts);
  if (!origin) {
    await targetSession.clearCache();
  }
}

async function checkAndApplyPendingPartitionWipe(profile) {
  if (!profile || !profile.clearPartitionRequestedAt) return;
  try {
    await wipePersistentPartition(profile.id);
    await fetchJson(`/api/browser/profiles/${encodeURIComponent(profile.id)}/ack-partition-cleared`, {
      method: 'POST',
    });
  } catch {
    // Retry on next launch
  }
}

function sanitizeExternalUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (BLOCKED_SCHEME_RE.test(value)) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function resolveOmniboxToUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === 'vision://newtab' || trimmed === 'about:blank') {
    return DEFAULT_HOME;
  }
  if (BLOCKED_SCHEME_RE.test(trimmed)) {
    return null;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return sanitizeExternalUrl(trimmed);
  }
  if (!/\s/.test(trimmed) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(?:\/.*)?$/i.test(trimmed)) {
    return sanitizeExternalUrl(`https://${trimmed}`);
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

async function fetchJson(route, init) {
  try {
    const res = await fetch(`${BACKEND_URL}${route}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init && init.headers ? init.headers : {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, data: { error: err instanceof Error ? err.message : 'Backend unreachable' } };
  }
}

function serializeTabs() {
  return Array.from(tabs.values()).map((t) => ({
    id: t.id,
    title: t.title || 'New Tab',
    url: t.url || 'vision://newtab',
    loading: Boolean(t.loading),
    canGoBack: Boolean(t.canGoBack),
    canGoForward: Boolean(t.canGoForward),
    active: t.id === activeTabId,
  }));
}

function notifyShell() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('vision:tabs-updated', {
    tabs: serializeTabs(),
    activeTabId,
    sidePanelOpen,
    profileId: activeProfileId,
    backendUrl: BACKEND_URL,
  });
}

function layoutActiveView() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [winWidth, winHeight] = mainWindow.getContentSize();
  const rightInset = sidePanelOpen ? SIDE_PANEL_WIDTH : 0;
  const bounds = {
    x: 0,
    y: CHROME_TOP_HEIGHT,
    width: Math.max(200, winWidth - rightInset),
    height: Math.max(120, winHeight - CHROME_TOP_HEIGHT),
  };

  for (const [id, tab] of tabs.entries()) {
    const isActive = id === activeTabId && tab.url !== DEFAULT_HOME;
    if (typeof tab.view.setVisible === 'function') {
      tab.view.setVisible(isActive);
      if (isActive) tab.view.setBounds(bounds);
    } else if (mainWindow.setBrowserView) {
      if (isActive) {
        mainWindow.setBrowserView(tab.view);
        tab.view.setBounds(bounds);
      } else if (mainWindow.getBrowserView && mainWindow.getBrowserView() === tab.view) {
        mainWindow.setBrowserView(null);
      }
    }
  }
}

function mapElectronPermission(permission) {
  switch (permission) {
    case 'media':
      return 'camera';
    case 'geolocation':
      return 'geolocation';
    case 'notifications':
      return 'notifications';
    case 'clipboard-read':
    case 'clipboard-sanitized-write':
      return 'clipboard';
    default:
      return null;
  }
}

function configureSessionGuards(targetSession) {
  targetSession.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
    const mapped = mapElectronPermission(permission);
    const originUrl = (details && details.requestingUrl) || webContents.getURL() || '';
    if (!mapped) {
      callback(false);
      return;
    }

    let originHost = originUrl;
    try {
      originHost = new URL(originUrl).origin;
    } catch {
      callback(false);
      return;
    }

    const permsRes = await fetchJson(`/api/browser/permissions?profileId=${encodeURIComponent(activeProfileId)}`);
    if (permsRes.ok && Array.isArray(permsRes.data.permissions)) {
      const rule = permsRes.data.permissions.find(
        (r) => r.permission === mapped && (r.origin === originHost || r.origin === '*'),
      );
      if (rule && rule.policy === 'allow') {
        callback(true);
        return;
      }
      if (rule && rule.policy === 'block') {
        callback(false);
        return;
      }
    }

    if (!mainWindow || mainWindow.isDestroyed()) {
      callback(false);
      return;
    }
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Deny', 'Allow Once'],
      defaultId: 0,
      cancelId: 0,
      title: 'Permission Request',
      message: `${originHost} is requesting "${mapped}" access.`,
      detail: 'Denied by default unless you approve.',
    });
    callback(answer.response === 1);
  });

  targetSession.on('will-download', async (_event, item) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      item.cancel();
      return;
    }
    const filename = item.getFilename();
    const url = item.getURL();
    const mimeType = item.getMimeType() || 'application/octet-stream';
    const sizeBytes = item.getTotalBytes() || null;

    let downloadRecordId = null;
    if (/^https?:\/\//i.test(url)) {
      const created = await fetchJson('/api/browser/downloads', {
        method: 'POST',
        body: JSON.stringify({
          profileId: activeProfileId,
          url,
          filename,
          mimeType,
          sizeBytes,
          status: 'pending_approval',
          source: 'electron_desktop',
        }),
      });
      if (created.ok && created.data && created.data.download) {
        downloadRecordId = created.data.download.id;
      }
    }

    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Cancel Download', 'Save File'],
      defaultId: 0,
      cancelId: 0,
      title: 'Confirm Download',
      message: `Download "${filename}"?`,
      detail: `Source: ${url}`,
    });
    if (answer.response !== 1) {
      item.cancel();
      if (downloadRecordId) {
        fetchJson(`/api/browser/downloads/${encodeURIComponent(downloadRecordId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'cancelled' }),
        }).catch(() => {});
      }
      return;
    }
    item.once('done', (_e, state) => {
      if (!downloadRecordId) return;
      fetchJson(`/api/browser/downloads/${encodeURIComponent(downloadRecordId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: state === 'completed' ? 'completed' : 'cancelled' }),
      }).catch(() => {});
    });
  });
}

function createChromiumTab(initialUrl = DEFAULT_HOME) {
  const id = `etab_${crypto.randomBytes(6).toString('hex')}`;
  const webPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: true,
    partition: getPartitionName(activeProfileId),
  };

  const view = WebContentsView
    ? new WebContentsView({ webPreferences })
    : new BrowserView({ webPreferences });

  const wc = view.webContents;
  configureSessionGuards(wc.session);

  if (mainWindow && mainWindow.contentView && WebContentsView) {
    mainWindow.contentView.addChildView(view);
  }

  const record = {
    id,
    title: 'New Tab',
    url: initialUrl,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    view,
  };
  tabs.set(id, record);

  const syncHistoryFlags = () => {
    if (wc.isDestroyed()) return;
    record.canGoBack = wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack();
    record.canGoForward = wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward();
  };

  wc.setWindowOpenHandler(({ url }) => {
    const safe = sanitizeExternalUrl(url);
    if (!safe) return { action: 'deny' };
    createChromiumTab(safe);
    return { action: 'deny' };
  });

  wc.on('will-navigate', (event, targetUrl) => {
    if (targetUrl === DEFAULT_HOME) return;
    if (!sanitizeExternalUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  wc.on('did-start-loading', () => {
    record.loading = true;
    notifyShell();
  });

  wc.on('did-stop-loading', () => {
    record.loading = false;
    syncHistoryFlags();
    notifyShell();
  });

  wc.on('page-title-updated', (_event, title) => {
    record.title = title || record.url || 'New Tab';
    notifyShell();
  });

  wc.on('did-navigate', (_event, url) => {
    record.url = url;
    syncHistoryFlags();
    notifyShell();
  });

  wc.on('did-navigate-in-page', (_event, url) => {
    record.url = url;
    syncHistoryFlags();
    notifyShell();
  });

  activeTabId = id;
  if (initialUrl !== DEFAULT_HOME) {
    const safe = resolveOmniboxToUrl(initialUrl);
    if (safe) wc.loadURL(safe).catch(() => {});
  }

  layoutActiveView();
  notifyShell();
  return id;
}

function closeTab(tabId) {
  const tab = tabs.get(tabId);
  if (!tab) return;
  if (mainWindow && mainWindow.contentView && WebContentsView) {
    try {
      mainWindow.contentView.removeChildView(tab.view);
    } catch {
      // ignore
    }
  }
  try {
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  } catch {
    // ignore
  }
  tabs.delete(tabId);

  if (activeTabId === tabId) {
    const remaining = Array.from(tabs.keys());
    if (remaining.length > 0) {
      activeTabId = remaining[remaining.length - 1];
    } else {
      createChromiumTab(DEFAULT_HOME);
      return;
    }
  }
  layoutActiveView();
  notifyShell();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#050507',
    title: 'VISION Browser',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const safe = sanitizeExternalUrl(url);
    if (safe) shell.openExternal(safe).catch(() => {});
    return { action: 'deny' };
  });

  mainWindow.on('resize', layoutActiveView);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(__dirname, 'shell.html')).then(async () => {
    const boot = await fetchJson('/api/browser/bootstrap');
    if (boot.ok && boot.data && boot.data.profile) {
      activeProfileId = boot.data.profile.id || activeProfileId;
      if (boot.data.session && boot.data.session.id) {
        activeSessionId = boot.data.session.id;
      }
      await checkAndApplyPendingPartitionWipe(boot.data.profile);
      const lockRes = await acquireBackendProfileLock(activeProfileId);
      if (!lockRes.ok && mainWindow && !mainWindow.isDestroyed()) {
        await dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: 'Profile Already Active',
          message: lockRes.error || 'Profile is already locked by another browser process.',
          detail: 'To prevent corrupting your saved login sessions, close the other browser window and relaunch.',
        });
        app.quit();
        return;
      }
      const savedTabs = Array.isArray(boot.data.tabs) ? boot.data.tabs : [];
      const httpTabs = savedTabs.filter((t) => t && typeof t.url === 'string' && /^https?:\/\//i.test(t.url));
      if (httpTabs.length > 0) {
        for (const t of httpTabs.slice(0, 8)) {
          createChromiumTab(t.url);
        }
        return;
      }
    }
    createChromiumTab(DEFAULT_HOME);
  });
}

function registerIpc() {
  ipcMain.handle('vision:get-state', () => ({
    tabs: serializeTabs(),
    activeTabId,
    sidePanelOpen,
    profileId: activeProfileId,
    backendUrl: BACKEND_URL,
  }));

  ipcMain.handle('vision:new-tab', (_e, url) => {
    const safe = url ? resolveOmniboxToUrl(url) : DEFAULT_HOME;
    const id = createChromiumTab(safe || DEFAULT_HOME);
    return { ok: true, id };
  });

  ipcMain.handle('vision:close-tab', (_e, tabId) => {
    closeTab(String(tabId || ''));
    return { ok: true };
  });

  ipcMain.handle('vision:select-tab', (_e, tabId) => {
    if (tabs.has(String(tabId || ''))) {
      activeTabId = String(tabId);
      layoutActiveView();
      notifyShell();
    }
    return { ok: true };
  });

  ipcMain.handle('vision:navigate', (_e, rawInput) => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false, error: 'No active tab.' };
    const resolved = resolveOmniboxToUrl(rawInput);
    if (!resolved) {
      return { ok: false, error: 'Unsafe URI scheme blocked by VISION security policy.' };
    }
    tab.url = resolved;
    if (resolved !== DEFAULT_HOME) {
      tab.view.webContents.loadURL(resolved).catch(() => {});
    }
    layoutActiveView();
    notifyShell();
    return { ok: true, url: resolved };
  });

  ipcMain.handle('vision:go-back', () => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false };
    const wc = tab.view.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) {
      wc.goBack();
    }
    return { ok: true };
  });

  ipcMain.handle('vision:go-forward', () => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false };
    const wc = tab.view.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward()) {
      wc.goForward();
    }
    return { ok: true };
  });

  ipcMain.handle('vision:reload', () => {
    const tab = tabs.get(activeTabId);
    if (!tab || tab.url === DEFAULT_HOME) return { ok: false };
    tab.view.webContents.reload();
    return { ok: true };
  });

  ipcMain.handle('vision:toggle-side-panel', (_e, force) => {
    sidePanelOpen = typeof force === 'boolean' ? force : !sidePanelOpen;
    layoutActiveView();
    notifyShell();
    return { ok: true, open: sidePanelOpen };
  });

  ipcMain.handle('vision:set-profile', async (_e, profileId) => {
    const nextProfileId = String(profileId || 'prof_default');
    if (nextProfileId === activeProfileId) {
      return { ok: true, profileId: activeProfileId };
    }
    const lockRes = await acquireBackendProfileLock(nextProfileId);
    if (!lockRes.ok) {
      return { ok: false, error: lockRes.error || 'Profile is locked by another browser process.' };
    }
    await releaseBackendProfileLock(activeProfileId);
    activeProfileId = nextProfileId;
    notifyShell();
    return { ok: true, profileId: activeProfileId };
  });

  ipcMain.handle('vision:clear-website-data', async (_e, origin) => {
    const safeOrigin = typeof origin === 'string' && /^https?:\/\//i.test(origin.trim())
      ? new URL(origin.trim()).origin
      : undefined;
    try {
      await wipePersistentPartition(activeProfileId, safeOrigin);
      await fetchJson(`/api/browser/sessions/${encodeURIComponent(activeSessionId)}/clear-data`, {
        method: 'POST',
        body: JSON.stringify({ origin: safeOrigin }),
      });
      if (!safeOrigin) {
        await fetchJson(`/api/browser/profiles/${encodeURIComponent(activeProfileId)}/ack-partition-cleared`, {
          method: 'POST',
        });
      }
      return { ok: true, origin: safeOrigin || null };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to clear site data.' };
    }
  });

  ipcMain.handle('vision:extract-active-page', async () => {
    const tab = tabs.get(activeTabId);
    if (!tab || tab.url === DEFAULT_HOME) return { ok: false, error: 'Open a webpage first.' };
    const text = await tab.view.webContents.executeJavaScript(
      `(() => ({
        title: document.title || '',
        url: location.href,
        text: (document.body ? document.body.innerText : '').slice(0, 12000),
      }))()`,
      true,
    );
    return { ok: true, page: text };
  });

  ipcMain.handle('vision:backend-fetch', async (_e, route, method, body) => {
    const safeRoute = String(route || '');
    if (!safeRoute.startsWith('/api/browser/')) {
      return { ok: false, status: 403, data: { error: 'Route outside /api/browser/ denied.' } };
    }
    return fetchJson(safeRoute, {
      method: method || 'GET',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  registerIpc();
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  releaseBackendProfileLock(activeProfileId).catch(() => {});
});

app.on('window-all-closed', () => {
  releaseBackendProfileLock(activeProfileId).finally(() => {
    if (process.platform !== 'darwin') app.quit();
  });
});
