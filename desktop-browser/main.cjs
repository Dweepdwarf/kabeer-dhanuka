/**
 * VISION Browser — Standalone Windows Electron + Chromium Main Process.
 *
 * Security invariants:
 *   - contextIsolation: true, nodeIntegration: false, sandbox: true everywhere.
 *   - Narrow typed preload bridge (`preload.cjs`); zero raw ipcRenderer exposure.
 *   - Blocks unsafe URI schemes (javascript:, vbscript:, file:, data:, chrome:, edge:)
 *     and loopback/private/metadata hosts for untrusted tab navigations.
 *   - Strict CSP in shell.html; zero cookie/token/password leakage to AI sidebar.
 *   - Enforces per-origin permission checks synced with /api/browser/permissions.
 *   - Explicit user confirmation before saving downloads (extra warning on executables).
 *   - Kill switch / emergency stop (`Ctrl+Shift+Esc`) halts automation immediately.
 */

'use strict';

const {
  app,
  BrowserWindow,
  WebContentsView,
  BrowserView,
  Menu,
  clipboard,
  dialog,
  ipcMain,
  session,
  shell,
} = require('electron');
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createCrashLogger, initAutoUpdater } = require('./autoUpdater.cjs');

const BACKEND_URL = (process.env.VISION_BACKEND_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const CHROME_TOP_HEIGHT = 96;
const FIND_BAR_HEIGHT = 40;
const MIN_SIDE_PANEL_WIDTH = 300;
const MAX_SIDE_PANEL_WIDTH = 560;
const DEFAULT_HOME = 'about:blank';

let mainWindow = null;
let sidePanelOpen = false;
let sidePanelWidth = 372;
let findBarOpen = false;
let activeProfileId = 'prof_default';
let activeSessionId = 'sess_default';
let activeTabId = null;
let automationPaused = false;
let activeSearchEngine = 'google';
let updaterStatus = { state: 'idle', message: '' };
const lockClientId = `electron_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
let lockHeartbeatTimer = null;

/** @type {Map<string, any>} */
const tabs = new Map();
/** @type {Array<{ title: string; url: string; pinned?: boolean; groupName?: string }>} */
const closedTabs = [];
/** @type {Map<string, any>} */
const activeDownloads = new Map();
/** @type {Array<any>} */
const downloadHistory = [];

let crashLogger = null;
let autoUpdaterHandle = null;

const BLOCKED_SCHEME_RE = /^(javascript|vbscript|file|data|chrome|edge|view-source|about):/i;
const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|metadata\.google\.internal)$/i;
const EXECUTABLE_EXT_RE = /\.(exe|msi|bat|cmd|ps1|vbs|js|jse|scr|com|dll|reg|hta|wsf|jar)$/i;

const SEARCH_ENGINES = {
  google: (q, vertical) => {
    const encoded = encodeURIComponent(q);
    switch (vertical) {
      case 'images':
        return `https://www.google.com/search?tbm=isch&q=${encoded}`;
      case 'videos':
        return `https://www.google.com/search?tbm=vid&q=${encoded}`;
      case 'news':
        return `https://www.google.com/search?tbm=nws&q=${encoded}`;
      case 'maps':
        return `https://www.google.com/maps/search/${encoded}`;
      case 'shopping':
        return `https://www.google.com/search?tbm=shop&q=${encoded}`;
      default:
        return `https://www.google.com/search?q=${encoded}`;
    }
  },
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  wikipedia: (q) => `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(q)}`,
};

function safeProfileKey(profileId) {
  const cleaned = String(profileId || 'prof_default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned || 'prof_default';
}

function getPartitionName(profileId) {
  return `persist:vision_${safeProfileKey(profileId)}`;
}

function buildSearchUrl(query, engine = activeSearchEngine, vertical = 'all') {
  const trimmed = String(query || '').trim();
  if (!trimmed) return engine === 'google' ? 'https://www.google.com/' : DEFAULT_HOME;
  const builder = SEARCH_ENGINES[engine] || SEARCH_ENGINES.google;
  return builder(trimmed, vertical);
}

function sanitizeExternalUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (BLOCKED_SCHEME_RE.test(value)) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (PRIVATE_HOST_RE.test(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function resolveOmniboxToUrl(raw, vertical = 'all') {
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
  return buildSearchUrl(trimmed, activeSearchEngine, vertical);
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
    return {
      ok: false,
      status: 0,
      data: { error: err instanceof Error ? err.message : 'Backend unreachable' },
    };
  }
}

function getSessionStatePath() {
  return path.join(app.getPath('userData'), `session_${safeProfileKey(activeProfileId)}.json`);
}

function saveLocalSessionSnapshot() {
  try {
    const payload = {
      profileId: activeProfileId,
      activeSearchEngine,
      sidePanelWidth,
      savedAt: new Date().toISOString(),
      tabs: Array.from(tabs.values()).map((t) => ({
        title: t.title || 'New Tab',
        url: t.url || DEFAULT_HOME,
        pinned: Boolean(t.pinned),
        groupName: t.groupName || '',
      })),
    };
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getSessionStatePath(), JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // ignore snapshot write errors
  }
}

function loadLocalSessionSnapshot() {
  try {
    const filePath = getSessionStatePath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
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

function sortTabsForDisplay() {
  const all = Array.from(tabs.values());
  return all.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
}

function serializeTabs() {
  return sortTabsForDisplay().map((t) => ({
    id: t.id,
    title: t.title || 'New Tab',
    url: t.url || DEFAULT_HOME,
    favicon: t.favicon || '',
    loading: Boolean(t.loading),
    pinned: Boolean(t.pinned),
    groupName: t.groupName || '',
    zoomFactor: Number(t.zoomFactor || 1),
    canGoBack: Boolean(t.canGoBack),
    canGoForward: Boolean(t.canGoForward),
    active: t.id === activeTabId,
  }));
}

function getShellState() {
  return {
    tabs: serializeTabs(),
    closedCount: closedTabs.length,
    activeTabId,
    sidePanelOpen,
    sidePanelWidth,
    findBarOpen,
    profileId: activeProfileId,
    searchEngine: activeSearchEngine,
    automationPaused,
    backendUrl: BACKEND_URL,
    downloads: downloadHistory.slice(0, 30),
    updaterStatus,
    appVersion: app.getVersion(),
  };
}

function notifyShell() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('vision:tabs-updated', getShellState());
}

function layoutActiveView() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [winWidth, winHeight] = mainWindow.getContentSize();
  const topInset = CHROME_TOP_HEIGHT + (findBarOpen ? FIND_BAR_HEIGHT : 0);
  const rightInset = sidePanelOpen ? sidePanelWidth : 0;
  const bounds = {
    x: 0,
    y: topInset,
    width: Math.max(200, winWidth - rightInset),
    height: Math.max(120, winHeight - topInset),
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

const configuredSessions = new WeakSet();

function configureSessionGuards(targetSession) {
  if (configuredSessions.has(targetSession)) return;
  configuredSessions.add(targetSession);

  targetSession.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
    const mapped = mapElectronPermission(permission);
    const originUrl = (details && details.requestingUrl) || webContents.getURL() || '';
    if (!mapped) {
      callback(false);
      return;
    }

    let originHost = '';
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
    const localId = `dl_${crypto.randomBytes(5).toString('hex')}`;
    const filename = item.getFilename();
    const url = item.getURL();
    const mimeType = item.getMimeType() || 'application/octet-stream';
    const sizeBytes = item.getTotalBytes() || 0;
    const isExecutable = EXECUTABLE_EXT_RE.test(filename);

    const entry = {
      id: localId,
      backendId: null,
      filename,
      url,
      mimeType,
      totalBytes: sizeBytes,
      receivedBytes: 0,
      state: 'pending_approval',
      savePath: '',
      isExecutable,
      startedAt: new Date().toISOString(),
    };
    activeDownloads.set(localId, item);
    downloadHistory.unshift(entry);
    notifyShell();

    if (/^https?:\/\//i.test(url)) {
      const created = await fetchJson('/api/browser/downloads', {
        method: 'POST',
        body: JSON.stringify({
          profileId: activeProfileId,
          url,
          filename,
          mimeType,
          sizeBytes: sizeBytes || null,
          status: 'pending_approval',
          source: 'electron_desktop',
        }),
      });
      if (created.ok && created.data && created.data.download) {
        entry.backendId = created.data.download.id;
      }
    }

    const answer = await dialog.showMessageBox(mainWindow, {
      type: isExecutable ? 'error' : 'warning',
      buttons: ['Cancel Download', 'Save File'],
      defaultId: 0,
      cancelId: 0,
      title: isExecutable ? 'Executable Download Warning' : 'Confirm Download',
      message: isExecutable
        ? `Potentially unsafe executable "${filename}". Save anyway?`
        : `Download "${filename}"?`,
      detail: `Source: ${url.split('?')[0]}`,
    });

    if (answer.response !== 1) {
      item.cancel();
      entry.state = 'cancelled';
      activeDownloads.delete(localId);
      notifyShell();
      if (entry.backendId) {
        fetchJson(`/api/browser/downloads/${encodeURIComponent(entry.backendId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'cancelled' }),
        }).catch(() => {});
      }
      return;
    }

    entry.state = 'progressing';
    notifyShell();

    item.on('updated', () => {
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes() || entry.totalBytes;
      entry.savePath = item.getSavePath() || entry.savePath;
      notifyShell();
    });

    item.once('done', (_e, state) => {
      entry.state = state;
      entry.savePath = item.getSavePath() || entry.savePath;
      entry.receivedBytes = item.getReceivedBytes();
      activeDownloads.delete(localId);
      notifyShell();
      if (entry.backendId) {
        fetchJson(`/api/browser/downloads/${encodeURIComponent(entry.backendId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: state === 'completed' ? 'completed' : 'cancelled' }),
        }).catch(() => {});
      }
    });
  });
}

function attachWebContentsContextMenu(tab, wc) {
  wc.on('context-menu', (_event, params) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const template = [
      {
        label: 'Back',
        enabled: wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack(),
        click: () => wc.goBack(),
      },
      {
        label: 'Forward',
        enabled: wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward(),
        click: () => wc.goForward(),
      },
      {
        label: 'Reload',
        click: () => wc.reload(),
      },
      { type: 'separator' },
    ];

    if (params.linkURL) {
      const safeLink = sanitizeExternalUrl(params.linkURL);
      if (safeLink) {
        template.push(
          {
            label: 'Open Link in New Tab',
            click: () => createChromiumTab(safeLink),
          },
          {
            label: 'Copy Link Address',
            click: () => clipboard.writeText(safeLink),
          },
          { type: 'separator' },
        );
      }
    }

    if (params.selectionText && params.selectionText.trim()) {
      const snippet = params.selectionText.trim().slice(0, 600);
      template.push(
        {
          label: `Ask VISION: "${snippet.slice(0, 28)}${snippet.length > 28 ? '…' : ''}"`,
          click: () => {
            sidePanelOpen = true;
            layoutActiveView();
            notifyShell();
            mainWindow.webContents.send('vision:ask-selection', { text: snippet, url: tab.url });
          },
        },
        {
          label: 'Search Google for Selection',
          click: () => createChromiumTab(buildSearchUrl(snippet, 'google')),
        },
        { type: 'separator' },
      );
    }

    template.push(
      { label: 'Duplicate Tab', click: () => duplicateTabById(tab.id) },
      {
        label: tab.pinned ? 'Unpin Tab' : 'Pin Tab',
        click: () => {
          tab.pinned = !tab.pinned;
          saveLocalSessionSnapshot();
          notifyShell();
        },
      },
      { label: 'Close Tab', click: () => closeTab(tab.id) },
      { type: 'separator' },
      { label: 'Copy Page URL', click: () => clipboard.writeText(tab.url || '') },
    );

    Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });
}

function attachKeyboardShortcuts(targetWc) {
  targetWc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const key = String(input.key || '').toLowerCase();

    if (ctrl && input.shift && key === 'escape') {
      event.preventDefault();
      triggerEmergencyStop();
      return;
    }
    if (key === 'f11') {
      event.preventDefault();
      if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    }
    if (!ctrl) return;

    if (key === 't' && !input.shift) {
      event.preventDefault();
      createChromiumTab(DEFAULT_HOME);
    } else if (key === 't' && input.shift) {
      event.preventDefault();
      reopenClosedTab();
    } else if (key === 'w') {
      event.preventDefault();
      if (activeTabId) closeTab(activeTabId);
    } else if (key === 'l') {
      event.preventDefault();
      mainWindow?.webContents.send('vision:shortcut', { action: 'focus-omnibox' });
    } else if (key === 'f') {
      event.preventDefault();
      findBarOpen = true;
      layoutActiveView();
      notifyShell();
      mainWindow?.webContents.send('vision:shortcut', { action: 'focus-find' });
    } else if (key === 'r') {
      event.preventDefault();
      const tab = tabs.get(activeTabId);
      if (tab && tab.url !== DEFAULT_HOME) tab.view.webContents.reload();
    } else if (key === 'd') {
      event.preventDefault();
      mainWindow?.webContents.send('vision:shortcut', { action: 'bookmark-active' });
    } else if (key === 'h') {
      event.preventDefault();
      mainWindow?.webContents.send('vision:shortcut', { action: 'open-drawer', drawer: 'history' });
    } else if (key === 'j') {
      event.preventDefault();
      mainWindow?.webContents.send('vision:shortcut', { action: 'open-drawer', drawer: 'downloads' });
    } else if (key === 'tab') {
      event.preventDefault();
      const ordered = sortTabsForDisplay();
      if (ordered.length > 1) {
        const idx = ordered.findIndex((t) => t.id === activeTabId);
        const delta = input.shift ? -1 : 1;
        activeTabId = ordered[(idx + delta + ordered.length) % ordered.length].id;
        layoutActiveView();
        notifyShell();
      }
    } else if (key === '=' || key === '+') {
      event.preventDefault();
      adjustActiveZoom(0.1);
    } else if (key === '-') {
      event.preventDefault();
      adjustActiveZoom(-0.1);
    } else if (key === '0') {
      event.preventDefault();
      setActiveZoom(1);
    }
  });
}

function adjustActiveZoom(delta) {
  const tab = tabs.get(activeTabId);
  if (!tab) return;
  const next = Math.min(2.5, Math.max(0.5, Number(((tab.zoomFactor || 1) + delta).toFixed(2))));
  setActiveZoom(next);
}

function setActiveZoom(factor) {
  const tab = tabs.get(activeTabId);
  if (!tab) return;
  tab.zoomFactor = Math.min(2.5, Math.max(0.5, Number(factor) || 1));
  if (!tab.view.webContents.isDestroyed()) {
    tab.view.webContents.setZoomFactor(tab.zoomFactor);
  }
  notifyShell();
}

function triggerEmergencyStop() {
  automationPaused = true;
  fetchJson('/api/browser/automation/pause', {
    method: 'POST',
    body: JSON.stringify({ profileId: activeProfileId, paused: true, reason: 'Emergency stop hotkey' }),
  }).catch(() => {});
  fetchJson('/api/browser/agent/stop', {
    method: 'POST',
    body: JSON.stringify({ profileId: activeProfileId }),
  }).catch(() => {});
  mainWindow?.webContents.send('vision:emergency-stopped', { paused: true });
  notifyShell();
}

function createChromiumTab(initialUrl = DEFAULT_HOME, opts = {}) {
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
    title: opts.title || 'New Tab',
    url: initialUrl,
    favicon: '',
    loading: false,
    pinned: Boolean(opts.pinned),
    groupName: opts.groupName || '',
    zoomFactor: 1,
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
    saveLocalSessionSnapshot();
    notifyShell();
  });

  wc.on('page-title-updated', (_event, title) => {
    record.title = title || record.url || 'New Tab';
    notifyShell();
  });

  wc.on('page-favicon-updated', (_event, favicons) => {
    if (Array.isArray(favicons) && favicons[0] && /^https?:\/\//i.test(favicons[0])) {
      record.favicon = favicons[0];
      notifyShell();
    }
  });

  wc.on('did-navigate', (_event, url) => {
    record.url = url;
    syncHistoryFlags();
    saveLocalSessionSnapshot();
    notifyShell();
  });

  wc.on('did-navigate-in-page', (_event, url) => {
    record.url = url;
    syncHistoryFlags();
    notifyShell();
  });

  wc.on('found-in-page', (_event, result) => {
    mainWindow?.webContents.send('vision:find-result', {
      activeMatchOrdinal: result.activeMatchOrdinal,
      matches: result.matches,
    });
  });

  wc.on('render-process-gone', (_event, details) => {
    crashLogger?.record('tab_renderer_gone', details?.reason || 'unknown', {
      exitCode: String(details?.exitCode ?? ''),
    });
  });

  attachWebContentsContextMenu(record, wc);
  attachKeyboardShortcuts(wc);

  if (!opts.background) {
    activeTabId = id;
  }
  if (initialUrl !== DEFAULT_HOME) {
    const safe = resolveOmniboxToUrl(initialUrl);
    if (safe) wc.loadURL(safe).catch(() => {});
  }

  layoutActiveView();
  saveLocalSessionSnapshot();
  notifyShell();
  return id;
}

function duplicateTabById(tabId) {
  const src = tabs.get(tabId);
  if (!src) return null;
  return createChromiumTab(src.url, { title: src.title, groupName: src.groupName });
}

function reopenClosedTab() {
  const last = closedTabs.pop();
  if (!last) return null;
  return createChromiumTab(last.url || DEFAULT_HOME, {
    title: last.title,
    pinned: last.pinned,
    groupName: last.groupName,
  });
}

function closeTab(tabId) {
  const tab = tabs.get(tabId);
  if (!tab) return;
  if (tab.url && tab.url !== DEFAULT_HOME) {
    closedTabs.push({
      title: tab.title,
      url: tab.url,
      pinned: tab.pinned,
      groupName: tab.groupName,
    });
    if (closedTabs.length > 25) closedTabs.shift();
  }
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
    const remaining = sortTabsForDisplay();
    if (remaining.length > 0) {
      activeTabId = remaining[remaining.length - 1].id;
    } else {
      createChromiumTab(DEFAULT_HOME);
      return;
    }
  }
  layoutActiveView();
  saveLocalSessionSnapshot();
  notifyShell();
}

function createMainWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.jpg');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: '#050507',
    title: 'VISION Browser',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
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

  attachKeyboardShortcuts(mainWindow.webContents);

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
      if (boot.data.settings && boot.data.settings.defaultSearchEngine) {
        activeSearchEngine = boot.data.settings.defaultSearchEngine;
      }
      automationPaused = Boolean(boot.data.session && boot.data.session.automationPaused);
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
        for (const t of httpTabs.slice(0, 12)) {
          createChromiumTab(t.url, { title: t.title, pinned: t.pinned, groupName: t.groupName });
        }
        return;
      }
    }

    // Fallback to local session snapshot if backend offline
    const localSnap = loadLocalSessionSnapshot();
    if (localSnap && Array.isArray(localSnap.tabs)) {
      if (localSnap.activeSearchEngine) activeSearchEngine = localSnap.activeSearchEngine;
      if (localSnap.sidePanelWidth) {
        sidePanelWidth = Math.min(MAX_SIDE_PANEL_WIDTH, Math.max(MIN_SIDE_PANEL_WIDTH, localSnap.sidePanelWidth));
      }
      const restore = localSnap.tabs.filter((t) => t && /^https?:\/\//i.test(t.url || ''));
      if (restore.length > 0) {
        for (const t of restore.slice(0, 12)) {
          createChromiumTab(t.url, { title: t.title, pinned: t.pinned, groupName: t.groupName });
        }
        return;
      }
    }

    createChromiumTab(DEFAULT_HOME);
  });
}

function registerIpc() {
  ipcMain.handle('vision:get-state', () => getShellState());

  ipcMain.handle('vision:new-tab', (_e, url, opts) => {
    const safe = url ? resolveOmniboxToUrl(url) : DEFAULT_HOME;
    const id = createChromiumTab(safe || DEFAULT_HOME, opts || {});
    return { ok: true, id };
  });

  ipcMain.handle('vision:close-tab', (_e, tabId) => {
    closeTab(String(tabId || ''));
    return { ok: true };
  });

  ipcMain.handle('vision:duplicate-tab', (_e, tabId) => {
    const id = duplicateTabById(String(tabId || activeTabId || ''));
    return { ok: Boolean(id), id };
  });

  ipcMain.handle('vision:pin-tab', (_e, tabId, pinned) => {
    const tab = tabs.get(String(tabId || activeTabId || ''));
    if (!tab) return { ok: false };
    tab.pinned = typeof pinned === 'boolean' ? pinned : !tab.pinned;
    saveLocalSessionSnapshot();
    notifyShell();
    return { ok: true, pinned: tab.pinned };
  });

  ipcMain.handle('vision:group-tab', (_e, tabId, groupName) => {
    const tab = tabs.get(String(tabId || activeTabId || ''));
    if (!tab) return { ok: false };
    tab.groupName = String(groupName || '').trim().slice(0, 40);
    saveLocalSessionSnapshot();
    notifyShell();
    return { ok: true, groupName: tab.groupName };
  });

  ipcMain.handle('vision:reopen-closed-tab', () => {
    const id = reopenClosedTab();
    return { ok: Boolean(id), id };
  });

  ipcMain.handle('vision:select-tab', (_e, tabId) => {
    if (tabs.has(String(tabId || ''))) {
      activeTabId = String(tabId);
      layoutActiveView();
      notifyShell();
    }
    return { ok: true };
  });

  ipcMain.handle('vision:navigate', (_e, rawInput, vertical) => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false, error: 'No active tab.' };
    const resolved = resolveOmniboxToUrl(rawInput, vertical);
    if (!resolved) {
      return { ok: false, error: 'Unsafe or blocked URL rejected by VISION security policy.' };
    }
    tab.url = resolved;
    if (resolved !== DEFAULT_HOME) {
      tab.view.webContents.loadURL(resolved).catch(() => {});
    }
    layoutActiveView();
    saveLocalSessionSnapshot();
    notifyShell();
    return { ok: true, url: resolved };
  });

  ipcMain.handle('vision:go-back', () => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false };
    const wc = tab.view.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) wc.goBack();
    return { ok: true };
  });

  ipcMain.handle('vision:go-forward', () => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false };
    const wc = tab.view.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward()) wc.goForward();
    return { ok: true };
  });

  ipcMain.handle('vision:reload', () => {
    const tab = tabs.get(activeTabId);
    if (!tab || tab.url === DEFAULT_HOME) return { ok: false };
    tab.view.webContents.reload();
    return { ok: true };
  });

  ipcMain.handle('vision:stop-loading', () => {
    const tab = tabs.get(activeTabId);
    if (!tab || tab.view.webContents.isDestroyed()) return { ok: false };
    tab.view.webContents.stop();
    tab.loading = false;
    notifyShell();
    return { ok: true };
  });

  ipcMain.handle('vision:home', () => {
    const tab = tabs.get(activeTabId);
    if (!tab) return { ok: false };
    tab.url = DEFAULT_HOME;
    tab.title = 'New Tab';
    tab.favicon = '';
    layoutActiveView();
    notifyShell();
    return { ok: true };
  });

  ipcMain.handle('vision:set-zoom', (_e, factor) => {
    setActiveZoom(factor);
    return { ok: true };
  });

  ipcMain.handle('vision:toggle-fullscreen', () => {
    if (!mainWindow) return { ok: false };
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return { ok: true, fullscreen: next };
  });

  ipcMain.handle('vision:toggle-find-bar', (_e, open) => {
    findBarOpen = typeof open === 'boolean' ? open : !findBarOpen;
    if (!findBarOpen) {
      const tab = tabs.get(activeTabId);
      if (tab && !tab.view.webContents.isDestroyed()) {
        tab.view.webContents.stopFindInPage('clearSelection');
      }
    }
    layoutActiveView();
    notifyShell();
    return { ok: true, open: findBarOpen };
  });

  ipcMain.handle('vision:find-in-page', (_e, query, options) => {
    const tab = tabs.get(activeTabId);
    const q = String(query || '');
    if (!tab || !q) return { ok: false };
    tab.view.webContents.findInPage(q, {
      forward: options?.forward !== false,
      findNext: Boolean(options?.findNext),
    });
    return { ok: true };
  });

  ipcMain.handle('vision:toggle-side-panel', (_e, force) => {
    sidePanelOpen = typeof force === 'boolean' ? force : !sidePanelOpen;
    layoutActiveView();
    notifyShell();
    return { ok: true, open: sidePanelOpen };
  });

  ipcMain.handle('vision:resize-side-panel', (_e, width) => {
    sidePanelWidth = Math.min(MAX_SIDE_PANEL_WIDTH, Math.max(MIN_SIDE_PANEL_WIDTH, Number(width) || 372));
    layoutActiveView();
    saveLocalSessionSnapshot();
    notifyShell();
    return { ok: true, width: sidePanelWidth };
  });

  ipcMain.handle('vision:set-search-engine', (_e, engine) => {
    if (engine === 'google' || engine === 'duckduckgo' || engine === 'wikipedia') {
      activeSearchEngine = engine;
      saveLocalSessionSnapshot();
      notifyShell();
      return { ok: true, searchEngine: activeSearchEngine };
    }
    return { ok: false };
  });

  ipcMain.handle('vision:emergency-stop', () => {
    triggerEmergencyStop();
    return { ok: true, paused: true };
  });

  ipcMain.handle('vision:set-automation-paused', async (_e, paused) => {
    automationPaused = Boolean(paused);
    await fetchJson('/api/browser/automation/pause', {
      method: 'POST',
      body: JSON.stringify({ profileId: activeProfileId, paused: automationPaused }),
    });
    notifyShell();
    return { ok: true, paused: automationPaused };
  });

  ipcMain.handle('vision:download-action', (_e, id, action) => {
    const entry = downloadHistory.find((d) => d.id === id);
    if (!entry) return { ok: false };
    if (action === 'cancel') {
      const item = activeDownloads.get(id);
      if (item) item.cancel();
      entry.state = 'cancelled';
      activeDownloads.delete(id);
      notifyShell();
      return { ok: true };
    }
    if (action === 'open' && entry.savePath && fs.existsSync(entry.savePath)) {
      shell.openPath(entry.savePath).catch(() => {});
      return { ok: true };
    }
    if (action === 'show' && entry.savePath && fs.existsSync(entry.savePath)) {
      shell.showItemInFolder(entry.savePath);
      return { ok: true };
    }
    if (action === 'remove') {
      const idx = downloadHistory.findIndex((d) => d.id === id);
      if (idx >= 0) downloadHistory.splice(idx, 1);
      notifyShell();
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('vision:set-profile', async (_e, profileId) => {
    const nextProfileId = String(profileId || 'prof_default');
    if (nextProfileId === activeProfileId) return { ok: true, profileId: activeProfileId };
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
    const safeOrigin =
      typeof origin === 'string' && /^https?:\/\//i.test(origin.trim())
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
    // Never extract password fields, cookies, localStorage, or sessionStorage.
    const page = await tab.view.webContents.executeJavaScript(
      `(() => ({
        title: document.title || '',
        url: location.href,
        selection: (window.getSelection ? String(window.getSelection()) : '').slice(0, 2000),
        text: (document.body ? document.body.innerText : '').slice(0, 12000),
      }))()`,
      true,
    );
    return { ok: true, page };
  });

  ipcMain.handle('vision:dom-action', async (_e, action) => {
    if (automationPaused) {
      return { ok: false, error: 'Automation is paused (emergency stop active).' };
    }
    const tab = tabs.get(activeTabId);
    if (!tab || tab.url === DEFAULT_HOME) return { ok: false, error: 'No active webpage.' };
    const type = String(action?.type || '');
    const selector = String(action?.selector || '').slice(0, 300);
    const value = String(action?.value || '').slice(0, 1000);
    if (type === 'scroll') {
      const y = Number(action?.amount || 480);
      await tab.view.webContents.executeJavaScript(`window.scrollBy({ top: ${JSON.stringify(y)}, behavior: 'smooth' })`, true);
      return { ok: true };
    }
    if (!selector) return { ok: false, error: 'Missing CSS selector.' };
    if (type === 'click') {
      const res = await tab.view.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return { ok: false, error: 'Element not found' };
          el.click();
          return { ok: true };
        })()`,
        true,
      );
      return res;
    }
    if (type === 'type') {
      const res = await tab.view.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return { ok: false, error: 'Element not found' };
          if ((el.type || '').toLowerCase() === 'password') return { ok: false, error: 'Refusing to fill password input' };
          el.focus();
          el.value = ${JSON.stringify(value)};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true };
        })()`,
        true,
      );
      return res;
    }
    if (type === 'select') {
      const res = await tab.view.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el || el.tagName !== 'SELECT') return { ok: false, error: 'Select element not found' };
          el.value = ${JSON.stringify(value)};
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true };
        })()`,
        true,
      );
      return res;
    }
    return { ok: false, error: 'Unsupported DOM action.' };
  });

  ipcMain.handle('vision:check-updates', async () => {
    if (!autoUpdaterHandle) return { ok: false, reason: 'unavailable' };
    return autoUpdaterHandle.checkNow();
  });

  ipcMain.handle('vision:set-crash-logging', (_e, enabled) => {
    crashLogger?.setEnabled(Boolean(enabled));
    return { ok: true, enabled: Boolean(enabled) };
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
  crashLogger = createCrashLogger(app.getPath('userData'), {
    enabled: process.env.VISION_CRASH_LOGS === '1',
  });
  process.on('uncaughtException', (err) => crashLogger.record('uncaughtException', err));
  process.on('unhandledRejection', (reason) => crashLogger.record('unhandledRejection', reason));

  autoUpdaterHandle = initAutoUpdater({
    app,
    crashLogger,
    onStatus: (status) => {
      updaterStatus = status;
      notifyShell();
    },
  });

  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  registerIpc();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  saveLocalSessionSnapshot();
  releaseBackendProfileLock(activeProfileId).catch(() => {});
});

app.on('window-all-closed', () => {
  releaseBackendProfileLock(activeProfileId).finally(() => {
    if (process.platform !== 'darwin') app.quit();
  });
});
