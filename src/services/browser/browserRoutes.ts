/**
 * VISION — Universal AI Browser Express API Routes (`/api/browser/*`).
 *
 * Shared identically by:
 *   - Chat-Native Embedded Browser Panel (`BrowserWorkspace.tsx` inside Chat)
 *   - Standalone Windows Electron + Chromium Browser (`desktop-browser/`)
 *
 * Security invariants:
 *   - Every user scope receives ONE persistent isolated default profile.
 *   - Cross-user access to profiles, sessions, tabs, locks, bookmarks, history,
 *     downloads, permissions, or audit logs is rejected with HTTP 403/404.
 *   - Safe profile locking prevents dual live Chromium processes from mutating
 *     the same persistent profile directory simultaneously (HTTP 409 conflict).
 *   - Clear-data / revoke-sessions never read, log, or expose cookies/passwords.
 */

import type express from 'express';
import { optionalAuth, type AuthRequest } from '../../middleware/auth.ts';
import { resolveScopeKey } from '../credentialStore.ts';
import {
  acknowledgePartitionCleared,
  acquireProfileLock,
  activateTab,
  addBookmark,
  clearHistory,
  clearWebsiteData,
  createProfile,
  createSession,
  createTab,
  deleteBookmark,
  deleteDownload,
  deleteHistoryEntries,
  deleteHistoryEntry,
  deletePermission,
  deleteProfile,
  deleteTab,
  duplicateTab,
  ensureDefaultProfileForScope,
  getBrowserSettings,
  getProfile,
  getProfileLock,
  getSession,
  getTab,
  isProfileOwnedByScope,
  listBookmarks,
  listBrowserAudit,
  listClosedTabs,
  listDownloads,
  listHistory,
  listPermissions,
  listProfiles,
  listSessions,
  listTabs,
  recordDownload,
  releaseProfileLock,
  renewProfileLock,
  reopenLastClosedTab,
  restoreSessionState,
  revokeProfileSessions,
  setAutomationPaused,
  updateBookmark,
  updateBrowserSettings,
  updateDownloadStatus,
  updateTabState,
  upsertPermission,
  VISION_HOME_URL,
} from './browserStore.ts';
import {
  answerQuestionAboutPage,
  buildGroundedPageSummary,
  executeBrowserAutomationAction,
  getBrowserRuntimeStatus,
  navigateTab,
  stepTabHistory,
} from './browserEngine.ts';
import {
  compareOpenTabs,
  requestCartAction,
  runAutonomousResearch,
  runShoppingComparison,
} from './browserResearch.ts';
import {
  listBrowserAgentTasks,
  runBrowserAgentTask,
  stopBrowserAgentTask,
} from './browserAgent.ts';
import type {
  BrowserAutomationAction,
  BrowserDownloadEntry,
  BrowserPermissionKind,
  BrowserPermissionPolicy,
  BrowserProfileLock,
} from './browserTypes.ts';

export interface BrowserRouteDeps {
  askAi?: (req: AuthRequest, params: { systemPrompt: string; userPrompt: string }) => Promise<string | null>;
}

const VALID_PERMISSIONS = new Set<BrowserPermissionKind>([
  'camera',
  'microphone',
  'geolocation',
  'notifications',
  'downloads',
  'automation',
  'clipboard',
]);

const VALID_POLICIES = new Set<BrowserPermissionPolicy>(['allow', 'ask', 'block']);
const VALID_LOCK_KINDS = new Set<BrowserProfileLock['ownerKind']>([
  'integrated',
  'electron_desktop',
  'playwright_chromium',
]);

function resolveAuthorizedProfile(
  scopeKey: string,
  requestedProfileId?: unknown,
): { ok: true; profileId: string } | { ok: false; status: number; error: string } {
  const raw = typeof requestedProfileId === 'string' ? requestedProfileId.trim() : '';
  if (!raw) {
    const { profile } = ensureDefaultProfileForScope(scopeKey);
    return { ok: true, profileId: profile.id };
  }
  const existing = getProfile(raw);
  if (!existing) {
    return { ok: false, status: 404, error: 'Profile not found.' };
  }
  if ((existing.ownerScopeKey || 'local_workspace') !== scopeKey) {
    return { ok: false, status: 403, error: 'Access denied: profile belongs to another account.' };
  }
  return { ok: true, profileId: existing.id };
}

function resolveAuthorizedSession(
  scopeKey: string,
  requestedSessionId?: unknown,
): { ok: true; sessionId: string; profileId: string } | { ok: false; status: number; error: string } {
  const raw = typeof requestedSessionId === 'string' ? requestedSessionId.trim() : '';
  if (!raw) {
    const { profile, session } = ensureDefaultProfileForScope(scopeKey);
    return { ok: true, sessionId: session.id, profileId: profile.id };
  }
  const sess = getSession(raw);
  if (!sess) {
    return { ok: false, status: 404, error: 'Session not found.' };
  }
  if (!isProfileOwnedByScope(sess.profileId, scopeKey)) {
    return { ok: false, status: 403, error: 'Access denied: session belongs to another account.' };
  }
  return { ok: true, sessionId: sess.id, profileId: sess.profileId };
}

function resolveAuthorizedTab(
  scopeKey: string,
  tabId: string,
): { ok: true; tab: NonNullable<ReturnType<typeof getTab>> } | { ok: false; status: number; error: string } {
  const tab = getTab(tabId);
  if (!tab) {
    return { ok: false, status: 404, error: 'Tab not found.' };
  }
  if (!isProfileOwnedByScope(tab.profileId, scopeKey)) {
    return { ok: false, status: 403, error: 'Access denied: tab belongs to another account.' };
  }
  return { ok: true, tab };
}

export function mountBrowserRoutes(app: express.Express, deps?: BrowserRouteDeps): void {
  app.get('/api/browser/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    res.json({ ok: true, status: getBrowserRuntimeStatus(scopeKey) });
  });

  // One-shot bootstrap for the Chat-native browser & desktop shell
  app.get('/api/browser/bootstrap', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const { profile, session } = ensureDefaultProfileForScope(scopeKey);
    const restored = restoreSessionState(session.id);
    res.json({
      ok: true,
      profile,
      session,
      profiles: listProfiles(scopeKey),
      tabs: restored.tabs,
      activeTabId: restored.activeTabId,
      closedTabs: restored.closedTabs,
      lock: getProfileLock(profile.id),
      status: getBrowserRuntimeStatus(scopeKey),
    });
  });

  // Profiles
  app.get('/api/browser/profiles', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    ensureDefaultProfileForScope(scopeKey);
    res.json({ ok: true, profiles: listProfiles(scopeKey) });
  });

  app.post('/api/browser/profiles', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = String(body.name ?? '').trim();
    if (!name) {
      res.status(400).json({ ok: false, error: 'Profile name is required.' });
      return;
    }
    const profile = createProfile({
      name,
      ownerScopeKey: scopeKey,
      accentColor: typeof body.accentColor === 'string' ? body.accentColor : undefined,
      defaultSearchEngine:
        body.defaultSearchEngine === 'duckduckgo' || body.defaultSearchEngine === 'wikipedia'
          ? body.defaultSearchEngine
          : 'google',
    });
    res.status(201).json({ ok: true, profile });
  });

  app.delete('/api/browser/profiles/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const removed = deleteProfile(String(req.params.id ?? ''), scopeKey);
    res
      .status(removed ? 200 : 400)
      .json({ ok: removed, error: removed ? undefined : 'Cannot remove default, unauthorized, or missing profile.' });
  });

  // Sessions
  app.get('/api/browser/sessions', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, sessions: listSessions(auth.profileId) });
  });

  app.post('/api/browser/sessions', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const session = createSession({
      profileId: auth.profileId,
      name: String(body.name ?? 'Session'),
    });
    res.status(201).json({ ok: true, session });
  });

  // Safe Profile Locking (prevents simultaneous dual-Chromium profile corruption)
  app.get('/api/browser/profile-lock', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, profileId: auth.profileId, lock: getProfileLock(auth.profileId) });
  });

  app.post('/api/browser/profile-lock/acquire', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const ownerClientId = String(body.ownerClientId ?? '').trim();
    if (!ownerClientId) {
      res.status(400).json({ ok: false, error: 'ownerClientId is required.' });
      return;
    }
    const rawKind = String(body.ownerKind ?? 'integrated') as BrowserProfileLock['ownerKind'];
    const ownerKind = VALID_LOCK_KINDS.has(rawKind) ? rawKind : 'integrated';
    const result = acquireProfileLock({
      profileId: auth.profileId,
      ownerClientId,
      ownerKind,
      pid: typeof body.pid === 'number' ? body.pid : null,
      ttlSeconds: typeof body.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
    });
    if (!result.ok) {
      res.status(409).json({
        ok: false,
        error: `Profile is currently locked by another active browser (${result.conflict.ownerKind}). Close the other browser window first to protect your login sessions.`,
        conflict: result.conflict,
      });
      return;
    }
    res.json({ ok: true, lock: result.lock });
  });

  app.post('/api/browser/profile-lock/renew', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const out = renewProfileLock({
      profileId: auth.profileId,
      ownerClientId: String(body.ownerClientId ?? ''),
      ttlSeconds: typeof body.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
    });
    res.status(out.ok ? 200 : 409).json(out);
  });

  app.post('/api/browser/profile-lock/release', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const released = releaseProfileLock({
      profileId: auth.profileId,
      ownerClientId: String(body.ownerClientId ?? ''),
    });
    res.json({ ok: true, released });
  });

  // Automation Pause / Resume (manual control handoff)
  app.post('/api/browser/automation/pause', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const profile = setAutomationPaused(auth.profileId, true);
    res.json({ ok: true, automationPaused: true, profile });
  });

  app.post('/api/browser/automation/resume', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const profile = setAutomationPaused(auth.profileId, false);
    res.json({ ok: true, automationPaused: false, profile });
  });

  // Clear Website Data & Revoke Sessions (zero cookie/password exposure)
  app.post('/api/browser/sessions/:id/clear-data', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedSession(scopeKey, req.params.id);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const origin = typeof body.origin === 'string' && body.origin.trim() ? body.origin.trim() : undefined;
    const out = clearWebsiteData(auth.profileId, origin);
    res.json({
      ...out,
      message: origin
        ? `Cleared saved history and cached snapshot for ${origin}. Persistent Chromium cookie/storage wipe queued for next sync.`
        : 'Cleared history and cached snapshots for this profile. Persistent Chromium cookie/storage wipe queued for next sync.',
    });
  });

  app.post('/api/browser/profiles/:id/revoke-sessions', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.params.id);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const out = revokeProfileSessions(auth.profileId);
    res.json({
      ...out,
      message:
        'Revoked active browser sessions, paused automation, released profile locks, cleared cached data, and queued Chromium storage wipe.',
    });
  });

  app.post('/api/browser/profiles/:id/ack-partition-cleared', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.params.id);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: acknowledgePartitionCleared(auth.profileId) });
  });

  // Tabs & Recently Closed Tabs
  app.get('/api/browser/tabs', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedSession(scopeKey, req.query.sessionId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, tabs: listTabs(auth.sessionId), closedTabs: listClosedTabs(auth.sessionId, 15) });
  });

  app.get('/api/browser/tabs/closed', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedSession(scopeKey, req.query.sessionId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, closedTabs: listClosedTabs(auth.sessionId, 20) });
  });

  app.post('/api/browser/tabs/reopen', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedSession(scopeKey, body.sessionId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const tab = reopenLastClosedTab(
      auth.sessionId,
      typeof body.keyword === 'string' ? body.keyword : undefined,
    );
    if (!tab) {
      res.status(404).json({ ok: false, error: 'No recently closed tabs available to reopen.' });
      return;
    }
    if (tab.url !== VISION_HOME_URL) {
      const nav = await navigateTab(tab.id, tab.url, { scopeKey, pushHistory: false });
      res.json({ ok: true, tab: nav.tab ?? tab, closedTabs: listClosedTabs(auth.sessionId, 15) });
      return;
    }
    res.json({ ok: true, tab, closedTabs: listClosedTabs(auth.sessionId, 15) });
  });

  app.post('/api/browser/tabs', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = body.sessionId
      ? resolveAuthorizedSession(scopeKey, body.sessionId)
      : (() => {
          const pAuth = resolveAuthorizedProfile(scopeKey, body.profileId);
          if (!pAuth.ok) return pAuth;
          const sessions = listSessions(pAuth.profileId);
          const sess = sessions[0] ?? createSession({ profileId: pAuth.profileId, name: 'Main Session' });
          return { ok: true as const, sessionId: sess.id, profileId: pAuth.profileId };
        })();
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const tab = createTab({
      sessionId: auth.sessionId,
      profileId: auth.profileId,
      url: typeof body.url === 'string' && body.url.trim() ? body.url.trim() : VISION_HOME_URL,
      title: typeof body.title === 'string' ? body.title : 'New Tab',
      groupName: typeof body.groupName === 'string' ? body.groupName : null,
    });
    if (tab.url !== VISION_HOME_URL) {
      const nav = await navigateTab(tab.id, tab.url, { scopeKey, pushHistory: false });
      res.status(201).json({ ok: nav.ok, tab: nav.tab ?? tab, error: nav.error });
      return;
    }
    res.status(201).json({ ok: true, tab });
  });

  app.post('/api/browser/tabs/:id/activate', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const tab = activateTab(auth.tab.id);
    res.json({ ok: true, tab });
  });

  app.patch('/api/browser/tabs/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = updateTabState(auth.tab.id, {
      pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
      groupName: body.groupName === null || typeof body.groupName === 'string' ? body.groupName : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
    });
    res.json({ ok: true, tab: updated });
  });

  app.delete('/api/browser/tabs/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const ok = deleteTab(auth.tab.id);
    res.status(ok ? 200 : 404).json({ ok, closedTabs: listClosedTabs(auth.tab.sessionId, 15) });
  });

  // Navigation & history stack
  app.post('/api/browser/navigate', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tabId = String(body.tabId ?? '').trim();
    const input = String(body.input ?? body.url ?? '').trim();
    if (!tabId) {
      res.status(400).json({ ok: false, error: 'tabId is required.' });
      return;
    }
    const auth = resolveAuthorizedTab(scopeKey, tabId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const nav = await navigateTab(auth.tab.id, input, { scopeKey });
    res.status(nav.blocked ? 403 : nav.ok ? 200 : 400).json(nav);
  });

  app.post('/api/browser/tabs/:id/back', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const out = await stepTabHistory(auth.tab.id, 'back', scopeKey);
    res.status(out.ok ? 200 : 404).json(out);
  });

  app.post('/api/browser/tabs/:id/forward', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const out = await stepTabHistory(auth.tab.id, 'forward', scopeKey);
    res.status(out.ok ? 200 : 404).json(out);
  });

  app.post('/api/browser/tabs/:id/reload', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const out = await stepTabHistory(auth.tab.id, 'reload', scopeKey);
    res.status(out.ok ? 200 : 404).json(out);
  });

  // Autonomous Web Intelligence (Summarize + Ask about this page + Automation)
  app.post('/api/browser/tabs/:id/summarize', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json(buildGroundedPageSummary(auth.tab));
  });

  app.post('/api/browser/tabs/:id/ask', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const question = String(body.question ?? '').trim();
    const out = await answerQuestionAboutPage(
      auth.tab,
      question,
      deps?.askAi ? (params) => deps.askAi!(req, params) : undefined,
    );
    res.status(out.ok ? 200 : 400).json(out);
  });

  app.post('/api/browser/tabs/:id/action', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = String(body.action ?? '') as BrowserAutomationAction;
    if (!['click', 'type', 'scroll', 'submit', 'screenshot', 'extract'].includes(action)) {
      res.status(400).json({ ok: false, error: 'Unsupported browser automation action.' });
      return;
    }
    const out = await executeBrowserAutomationAction({
      tabId: auth.tab.id,
      action,
      selector: typeof body.selector === 'string' ? body.selector : undefined,
      value: typeof body.value === 'string' ? body.value : undefined,
      userConfirmed: body.userConfirmed === true,
    });
    res.status(out.ok ? 200 : out.status === 'requires_confirmation' ? 409 : out.status === 'blocked' ? 403 : 200).json(out);
  });

  // Bookmarks
  app.get('/api/browser/bookmarks', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, bookmarks: listBookmarks(auth.profileId) });
  });

  app.post('/api/browser/bookmarks', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const url = String(body.url ?? '').trim();
    if (!url) {
      res.status(400).json({ ok: false, error: 'URL is required.' });
      return;
    }
    const bookmark = addBookmark({
      profileId: auth.profileId,
      url,
      title: String(body.title ?? url),
      folder: typeof body.folder === 'string' ? body.folder : 'General',
    });
    res.status(201).json({ ok: true, bookmark });
  });

  app.patch('/api/browser/bookmarks/:id', optionalAuth, (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = updateBookmark(String(req.params.id ?? ''), {
      title: typeof body.title === 'string' ? body.title : undefined,
      folder: typeof body.folder === 'string' ? body.folder : undefined,
      url: typeof body.url === 'string' ? body.url : undefined,
    });
    res.status(updated ? 200 : 404).json({ ok: Boolean(updated), bookmark: updated });
  });

  app.delete('/api/browser/bookmarks/:id', optionalAuth, (req: AuthRequest, res) => {
    const ok = deleteBookmark(String(req.params.id ?? ''));
    res.status(ok ? 200 : 404).json({ ok });
  });

  app.post('/api/browser/tabs/:id/duplicate', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedTab(scopeKey, String(req.params.id ?? ''));
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const tab = duplicateTab(auth.tab.id);
    res.status(tab ? 201 : 404).json({ ok: Boolean(tab), tab });
  });

  // History
  app.get('/api/browser/history', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const limit = Number(req.query.limit ?? 80);
    res.json({ ok: true, history: listHistory(auth.profileId, Number.isFinite(limit) ? limit : 80, q) });
  });

  app.post('/api/browser/history/delete-selected', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const ids = Array.isArray(body.ids) ? body.ids.map((x) => String(x)).filter(Boolean) : [];
    const removed = deleteHistoryEntries(auth.profileId, ids);
    res.json({ ok: true, removed });
  });

  app.delete('/api/browser/history/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const ok = deleteHistoryEntry(auth.profileId, String(req.params.id ?? ''));
    res.status(ok ? 200 : 404).json({ ok });
  });

  app.delete('/api/browser/history', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const removed = clearHistory(auth.profileId);
    res.json({ ok: true, removed });
  });

  // Permissions
  app.get('/api/browser/permissions', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, permissions: listPermissions(auth.profileId) });
  });

  app.put('/api/browser/permissions', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const origin = String(body.origin ?? '').trim();
    const permission = String(body.permission ?? '') as BrowserPermissionKind;
    const policy = String(body.policy ?? '') as BrowserPermissionPolicy;
    if (!origin || !VALID_PERMISSIONS.has(permission) || !VALID_POLICIES.has(policy)) {
      res.status(400).json({ ok: false, error: 'Valid origin, permission, and policy are required.' });
      return;
    }
    const rule = upsertPermission({
      profileId: auth.profileId,
      origin,
      permission,
      policy,
    });
    res.json({ ok: true, rule });
  });

  app.delete('/api/browser/permissions/:id', optionalAuth, (req: AuthRequest, res) => {
    const ok = deletePermission(String(req.params.id ?? ''));
    res.status(ok ? 200 : 404).json({ ok });
  });

  // Audit Log
  app.get('/api/browser/audit', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, entries: listBrowserAudit(auth.profileId, 50) });
  });

  // Session Restoration
  app.get('/api/browser/sessions/:id/restore', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedSession(scopeKey, req.params.id);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const state = restoreSessionState(auth.sessionId);
    res.json({ ok: true, ...state });
  });

  // Persistent Browser Settings
  app.get('/api/browser/settings', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, settings: getBrowserSettings(auth.profileId) });
  });

  app.put('/api/browser/settings', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const settings = updateBrowserSettings(auth.profileId, {
      defaultSearchEngine:
        body.defaultSearchEngine === 'google' ||
        body.defaultSearchEngine === 'duckduckgo' ||
        body.defaultSearchEngine === 'wikipedia'
          ? body.defaultSearchEngine
          : undefined,
      homepageUrl: typeof body.homepageUrl === 'string' ? body.homepageUrl : undefined,
      restoreSessionsOnStartup:
        typeof body.restoreSessionsOnStartup === 'boolean' ? body.restoreSessionsOnStartup : undefined,
      sidebarDefaultOpen: typeof body.sidebarDefaultOpen === 'boolean' ? body.sidebarDefaultOpen : undefined,
      downloadDirectoryLabel:
        typeof body.downloadDirectoryLabel === 'string' ? body.downloadDirectoryLabel : undefined,
      allowAddToCart: typeof body.allowAddToCart === 'boolean' ? body.allowAddToCart : undefined,
      zoomPercent: typeof body.zoomPercent === 'number' ? body.zoomPercent : undefined,
    });
    res.json({ ok: true, settings });
  });

  // Downloads tracking (synced between integrated & standalone Electron browser)
  app.get('/api/browser/downloads', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, downloads: listDownloads(auth.profileId, 50) });
  });

  app.post('/api/browser/downloads', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const url = String(body.url ?? '').trim();
    const filename = String(body.filename ?? 'download').trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      res.status(400).json({ ok: false, error: 'Valid HTTP(S) download URL is required.' });
      return;
    }
    const statusRaw = String(body.status ?? 'pending_approval');
    const validStatus: BrowserDownloadEntry['status'] =
      statusRaw === 'completed' || statusRaw === 'cancelled' || statusRaw === 'blocked'
        ? statusRaw
        : 'pending_approval';
    const entry = recordDownload({
      profileId: auth.profileId,
      url,
      filename,
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
      sizeBytes: typeof body.sizeBytes === 'number' ? body.sizeBytes : null,
      status: validStatus,
      source: body.source === 'electron_desktop' ? 'electron_desktop' : 'integrated',
    });
    res.status(201).json({ ok: true, download: entry });
  });

  app.patch('/api/browser/downloads/:id', optionalAuth, (req: AuthRequest, res) => {
    const statusRaw = String((req.body as { status?: string } | undefined)?.status ?? '');
    if (!['pending_approval', 'completed', 'cancelled', 'blocked'].includes(statusRaw)) {
      res.status(400).json({ ok: false, error: 'Invalid download status.' });
      return;
    }
    const ok = updateDownloadStatus(String(req.params.id ?? ''), statusRaw as BrowserDownloadEntry['status']);
    res.status(ok ? 200 : 404).json({ ok });
  });

  app.delete('/api/browser/downloads/:id', optionalAuth, (req: AuthRequest, res) => {
    const ok = deleteDownload(String(req.params.id ?? ''));
    res.status(ok ? 200 : 404).json({ ok });
  });

  // Cross-tab Comparison
  app.post('/api/browser/compare', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as { tabIds?: unknown; question?: unknown };
    const tabIds = Array.isArray(body.tabIds)
      ? body.tabIds
          .map((id) => String(id))
          .filter((id) => {
            const tab = getTab(id);
            return Boolean(tab && isProfileOwnedByScope(tab.profileId, scopeKey));
          })
      : [];
    const out = await compareOpenTabs({
      tabIds,
      question: typeof body.question === 'string' ? body.question : undefined,
      askAi: deps?.askAi ? (params) => deps.askAi!(req, params) : undefined,
    });
    res.status(out.ok ? 200 : 400).json(out);
  });

  // Autonomous Multi-Tab Web Research
  app.post('/api/browser/research', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pAuth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!pAuth.ok) {
      res.status(pAuth.status).json({ ok: false, error: pAuth.error });
      return;
    }
    const sessAuth = body.sessionId
      ? resolveAuthorizedSession(scopeKey, body.sessionId)
      : (() => {
          const sessions = listSessions(pAuth.profileId);
          const sess = sessions[0] ?? createSession({ profileId: pAuth.profileId, name: 'Main Session' });
          return { ok: true as const, sessionId: sess.id, profileId: pAuth.profileId };
        })();
    if (!sessAuth.ok) {
      res.status(sessAuth.status).json({ ok: false, error: sessAuth.error });
      return;
    }
    const objective = String(body.objective ?? '').trim();
    const out = await runAutonomousResearch({
      profileId: pAuth.profileId,
      sessionId: sessAuth.sessionId,
      scopeKey,
      objective,
      maxTabs: typeof body.maxTabs === 'number' ? body.maxTabs : 3,
      askAi: deps?.askAi ? (params) => deps.askAi!(req, params) : undefined,
    });
    res.status(out.ok ? 200 : 400).json(out);
  });

  // Shopping Comparison & Cart/Checkout Gating
  app.post('/api/browser/shopping/compare', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const items = Array.isArray(body.items) ? body.items.map((i) => String(i)) : [];
    const out = await runShoppingComparison({
      profileId: auth.profileId,
      scopeKey,
      items,
      marketplace: typeof body.marketplace === 'string' ? body.marketplace : 'amazon.in',
    });
    res.status(out.ok ? 200 : 400).json(out);
  });

  app.post('/api/browser/shopping/cart', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tabAuth = resolveAuthorizedTab(scopeKey, String(body.tabId ?? ''));
    if (!tabAuth.ok) {
      res.status(tabAuth.status).json({ ok: false, error: tabAuth.error });
      return;
    }
    const action = body.action === 'checkout' ? 'checkout' : 'add_to_cart';
    const out = await requestCartAction({
      profileId: tabAuth.tab.profileId,
      tabId: tabAuth.tab.id,
      action,
      userConfirmed: body.userConfirmed === true,
    });
    res
      .status(out.ok ? 200 : out.status === 'requires_confirmation' ? 409 : out.status === 'blocked' ? 403 : 200)
      .json(out);
  });

  // Autonomous Comet-style Browser Agent
  app.get('/api/browser/agent/tasks', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const auth = resolveAuthorizedProfile(scopeKey, req.query.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    res.json({ ok: true, tasks: listBrowserAgentTasks(auth.profileId) });
  });

  app.post('/api/browser/agent/run', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pAuth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!pAuth.ok) {
      res.status(pAuth.status).json({ ok: false, error: pAuth.error });
      return;
    }
    const sessAuth = body.sessionId
      ? resolveAuthorizedSession(scopeKey, body.sessionId)
      : (() => {
          const sessions = listSessions(pAuth.profileId);
          const sess = sessions[0] ?? createSession({ profileId: pAuth.profileId, name: 'Main Session' });
          return { ok: true as const, sessionId: sess.id, profileId: pAuth.profileId };
        })();
    if (!sessAuth.ok) {
      res.status(sessAuth.status).json({ ok: false, error: sessAuth.error });
      return;
    }
    const task = await runBrowserAgentTask({
      profileId: pAuth.profileId,
      sessionId: sessAuth.sessionId,
      scopeKey,
      objective: String(body.objective ?? body.prompt ?? ''),
      activeTabId: typeof body.activeTabId === 'string' ? body.activeTabId : null,
      selectedText: typeof body.selectedText === 'string' ? body.selectedText : null,
      userConfirmed: body.userConfirmed === true,
      askAi: deps?.askAi ? (params) => deps.askAi!(req, params) : undefined,
    });
    res.status(task.status === 'requires_confirmation' ? 409 : task.status === 'blocked' ? 403 : 200).json({ ok: task.status === 'completed', task });
  });

  app.post('/api/browser/agent/stop', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const auth = resolveAuthorizedProfile(scopeKey, body.profileId);
    if (!auth.ok) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }
    const taskId = String(body.taskId ?? '').trim();
    if (!taskId) {
      const running = listBrowserAgentTasks(auth.profileId).filter((t) => t.status === 'running');
      const stopped = running.map((t) => stopBrowserAgentTask(t.id, auth.profileId)).filter(Boolean);
      res.json({ ok: true, stoppedCount: stopped.length, tasks: stopped });
      return;
    }
    const task = stopBrowserAgentTask(taskId, auth.profileId);
    res.status(task ? 200 : 404).json({ ok: Boolean(task), task });
  });
}
