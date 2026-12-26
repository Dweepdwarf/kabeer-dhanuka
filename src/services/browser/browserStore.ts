/**
 * VISION — Universal AI Browser: Shared SQLite Persistence Store.
 *
 * Single source of truth for profiles, sessions, tabs (with real back/forward
 * history stacks), bookmarks, browsing history, per-origin permissions, and
 * secret-redacted browser audit logs. Shared identically between the Integrated
 * VISION Browser and the Standalone Windows Electron Browser.
 */

import crypto from 'node:crypto';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import type {
  BrowserAuditEntry,
  BrowserBookmark,
  BrowserClosedTab,
  BrowserDownloadEntry,
  BrowserEngineMode,
  BrowserHistoryEntry,
  BrowserPageSnapshot,
  BrowserPermissionKind,
  BrowserPermissionPolicy,
  BrowserPermissionRule,
  BrowserProfile,
  BrowserProfileLock,
  BrowserSession,
  BrowserSettings,
  BrowserTab,
} from './browserTypes.ts';

export const VISION_HOME_URL = 'vision://newtab';
export const DEFAULT_PROFILE_ID = 'prof_default';
export const DEFAULT_SESSION_ID = 'sess_default';

let readyDb: object | null = null;

function ensureTables(): void {
  const db = getLocalSqliteDb();
  if (readyDb === db) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS browser_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      default_search_engine TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_sessions (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      name TEXT NOT NULL,
      active_tab_id TEXT,
      updated_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_tabs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      pinned INTEGER NOT NULL,
      group_name TEXT,
      history_stack_json TEXT NOT NULL,
      history_index INTEGER NOT NULL,
      engine_mode TEXT NOT NULL,
      snapshot_json TEXT,
      last_accessed_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_bookmarks (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      folder TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_history (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      engine_mode TEXT NOT NULL,
      visited_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_permissions (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      origin TEXT NOT NULL,
      permission TEXT NOT NULL,
      policy TEXT NOT NULL,
      updated_at_iso TEXT NOT NULL,
      UNIQUE(profile_id, origin, permission)
    );
    CREATE TABLE IF NOT EXISTS browser_audit_log (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_settings (
      profile_id TEXT PRIMARY KEY,
      default_search_engine TEXT NOT NULL,
      homepage_url TEXT NOT NULL,
      restore_sessions INTEGER NOT NULL,
      sidebar_default_open INTEGER NOT NULL,
      download_dir_label TEXT NOT NULL,
      allow_add_to_cart INTEGER NOT NULL,
      zoom_percent INTEGER NOT NULL,
      updated_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_downloads (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      url TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER,
      status TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_closed_tabs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      group_name TEXT,
      closed_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS browser_profile_locks (
      profile_id TEXT PRIMARY KEY,
      owner_client_id TEXT NOT NULL,
      owner_kind TEXT NOT NULL,
      pid INTEGER,
      acquired_at_iso TEXT NOT NULL,
      expires_at_iso TEXT NOT NULL
    );
  `);

  // Safe migrations for existing browser_profiles tables
  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(browser_profiles)').all() as unknown as Array<{ name: string }>).map(
      (c) => c.name,
    ),
  );
  if (!existingCols.has('owner_scope_key')) {
    db.exec(`ALTER TABLE browser_profiles ADD COLUMN owner_scope_key TEXT NOT NULL DEFAULT 'local_workspace'`);
  }
  if (!existingCols.has('is_default')) {
    db.exec(`ALTER TABLE browser_profiles ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingCols.has('automation_paused')) {
    db.exec(`ALTER TABLE browser_profiles ADD COLUMN automation_paused INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingCols.has('clear_partition_requested_at')) {
    db.exec(`ALTER TABLE browser_profiles ADD COLUMN clear_partition_requested_at TEXT`);
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO browser_profiles
     (id, name, accent_color, default_search_engine, owner_scope_key, is_default, automation_paused, clear_partition_requested_at, created_at_iso)
     VALUES (?, 'Personal', '#8B5CF6', 'google', 'local_workspace', 1, 0, NULL, ?)`,
  ).run(DEFAULT_PROFILE_ID, nowIso);
  db.prepare(
    `UPDATE browser_profiles SET is_default = 1 WHERE id = ? AND owner_scope_key = 'local_workspace'`,
  ).run(DEFAULT_PROFILE_ID);
  // Migrate any legacy 'freesearch' default rows cleanly to 'google'
  db.exec(`UPDATE browser_profiles SET default_search_engine = 'google' WHERE default_search_engine = 'freesearch'`);
  db.exec(`UPDATE browser_settings SET default_search_engine = 'google' WHERE default_search_engine = 'freesearch'`);

  db.prepare(
    `INSERT OR IGNORE INTO browser_sessions (id, profile_id, name, active_tab_id, updated_at_iso)
     VALUES (?, ?, 'Main Session', NULL, ?)`,
  ).run(DEFAULT_SESSION_ID, DEFAULT_PROFILE_ID, nowIso);

  const tabCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM browser_tabs WHERE session_id = ?')
    .get(DEFAULT_SESSION_ID) as unknown as { cnt: number };

  if (tabCount.cnt === 0) {
    const initialTabId = 'tab_home_default';
    db.prepare(
      `INSERT OR IGNORE INTO browser_tabs
       (id, session_id, profile_id, url, title, pinned, group_name, history_stack_json, history_index, engine_mode, snapshot_json, last_accessed_iso)
       VALUES (?, ?, ?, ?, 'New Tab', 0, NULL, ?, 0, 'safe_reader_fallback', NULL, ?)`,
    ).run(initialTabId, DEFAULT_SESSION_ID, DEFAULT_PROFILE_ID, VISION_HOME_URL, JSON.stringify([VISION_HOME_URL]), nowIso);
    db.prepare('UPDATE browser_sessions SET active_tab_id = ? WHERE id = ?').run(initialTabId, DEFAULT_SESSION_ID);
  }

  readyDb = db;
}

export function normalizeOrigin(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.origin.toLowerCase();
    }
    return `${u.protocol}//`;
  } catch {
    return rawUrl.trim().toLowerCase().slice(0, 160);
  }
}

function hydrateProfileRow(r: Record<string, unknown>): BrowserProfile {
  return {
    id: String(r.id),
    name: String(r.name),
    accentColor: String(r.accentColor ?? r.accent_color ?? '#8B5CF6'),
    defaultSearchEngine:
      (r.defaultSearchEngine ?? r.default_search_engine) === 'duckduckgo' ||
      (r.defaultSearchEngine ?? r.default_search_engine) === 'wikipedia'
        ? ((r.defaultSearchEngine ?? r.default_search_engine) as BrowserProfile['defaultSearchEngine'])
        : 'google',
    ownerScopeKey: String(r.ownerScopeKey ?? r.owner_scope_key ?? 'local_workspace'),
    isDefault: Boolean(r.isDefault ?? r.is_default),
    automationPaused: Boolean(r.automationPaused ?? r.automation_paused),
    clearPartitionRequestedAt:
      r.clearPartitionRequestedAt || r.clear_partition_requested_at
        ? String(r.clearPartitionRequestedAt ?? r.clear_partition_requested_at)
        : null,
    createdAtIso: String(r.createdAtIso ?? r.created_at_iso),
  };
}

function safeScopeHash(scopeKey: string): string {
  return crypto.createHash('sha256').update(scopeKey).digest('hex').slice(0, 12);
}

export function getProfile(profileId: string): BrowserProfile | null {
  ensureTables();
  const row = getLocalSqliteDb()
    .prepare(
      `SELECT id, name, accent_color, default_search_engine, owner_scope_key, is_default,
              automation_paused, clear_partition_requested_at, created_at_iso
       FROM browser_profiles WHERE id = ?`,
    )
    .get(profileId) as unknown as Record<string, unknown> | undefined;
  return row ? hydrateProfileRow(row) : null;
}

export function isProfileOwnedByScope(profileId: string, scopeKey: string): boolean {
  const profile = getProfile(profileId);
  if (!profile) return false;
  return (profile.ownerScopeKey || 'local_workspace') === scopeKey;
}

export function ensureDefaultProfileForScope(rawScopeKey?: string | null): {
  profile: BrowserProfile;
  session: BrowserSession;
} {
  ensureTables();
  const scopeKey = rawScopeKey && rawScopeKey.trim() ? rawScopeKey.trim() : 'local_workspace';
  const db = getLocalSqliteDb();

  let profileRow = db
    .prepare(
      `SELECT id, name, accent_color, default_search_engine, owner_scope_key, is_default,
              automation_paused, clear_partition_requested_at, created_at_iso
       FROM browser_profiles WHERE owner_scope_key = ? AND is_default = 1 LIMIT 1`,
    )
    .get(scopeKey) as unknown as Record<string, unknown> | undefined;

  if (!profileRow) {
    // Backwards compatibility for local_workspace reusing prof_default
    if (scopeKey === 'local_workspace') {
      profileRow = db
        .prepare(
          `SELECT id, name, accent_color, default_search_engine, owner_scope_key, is_default,
                  automation_paused, clear_partition_requested_at, created_at_iso
           FROM browser_profiles WHERE id = ? LIMIT 1`,
        )
        .get(DEFAULT_PROFILE_ID) as unknown as Record<string, unknown> | undefined;
    }
  }

  let profile: BrowserProfile;
  if (profileRow) {
    profile = hydrateProfileRow(profileRow);
  } else {
    const hash = safeScopeHash(scopeKey);
    const id = scopeKey === 'local_workspace' ? DEFAULT_PROFILE_ID : `prof_u_${hash}`;
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO browser_profiles
       (id, name, accent_color, default_search_engine, owner_scope_key, is_default, automation_paused, clear_partition_requested_at, created_at_iso)
       VALUES (?, 'Personal', '#8B5CF6', 'google', ?, 1, 0, NULL, ?)`,
    ).run(id, scopeKey, nowIso);
    profile = getProfile(id)!;
  }

  let session = db
    .prepare(
      `SELECT id, profile_id AS profileId, name, active_tab_id AS activeTabId, updated_at_iso AS updatedAtIso
       FROM browser_sessions WHERE profile_id = ? ORDER BY updated_at_iso DESC LIMIT 1`,
    )
    .get(profile.id) as unknown as BrowserSession | undefined;

  if (!session) {
    const sessId = profile.id === DEFAULT_PROFILE_ID ? DEFAULT_SESSION_ID : `sess_u_${safeScopeHash(scopeKey)}`;
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO browser_sessions (id, profile_id, name, active_tab_id, updated_at_iso)
       VALUES (?, ?, 'Main Session', NULL, ?)`,
    ).run(sessId, profile.id, nowIso);
    const existingTabs = listTabs(sessId);
    if (existingTabs.length === 0) {
      createTab({ sessionId: sessId, profileId: profile.id, url: VISION_HOME_URL, title: 'New Tab' });
    }
    session = getSession(sessId)!;
  }

  return { profile, session };
}

export function listProfiles(ownerScopeKey?: string): BrowserProfile[] {
  ensureTables();
  const db = getLocalSqliteDb();
  const rows = ownerScopeKey
    ? (db
        .prepare(
          `SELECT id, name, accent_color, default_search_engine, owner_scope_key, is_default,
                  automation_paused, clear_partition_requested_at, created_at_iso
           FROM browser_profiles WHERE owner_scope_key = ? ORDER BY is_default DESC, created_at_iso ASC`,
        )
        .all(ownerScopeKey) as unknown as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT id, name, accent_color, default_search_engine, owner_scope_key, is_default,
                  automation_paused, clear_partition_requested_at, created_at_iso
           FROM browser_profiles ORDER BY is_default DESC, created_at_iso ASC`,
        )
        .all() as unknown as Array<Record<string, unknown>>);
  return rows.map(hydrateProfileRow);
}

export function createProfile(input: {
  name: string;
  accentColor?: string;
  defaultSearchEngine?: BrowserProfile['defaultSearchEngine'];
  ownerScopeKey?: string;
}): BrowserProfile {
  ensureTables();
  const id = `prof_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const name = input.name.trim().slice(0, 48) || 'Profile';
  const accentColor = /^#[0-9a-fA-F]{6}$/.test(input.accentColor ?? '') ? String(input.accentColor) : '#8B5CF6';
  const engine: BrowserProfile['defaultSearchEngine'] =
    input.defaultSearchEngine === 'duckduckgo' || input.defaultSearchEngine === 'wikipedia'
      ? input.defaultSearchEngine
      : 'google';
  const ownerScopeKey = input.ownerScopeKey?.trim() || 'local_workspace';
  const createdAtIso = new Date().toISOString();

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_profiles
       (id, name, accent_color, default_search_engine, owner_scope_key, is_default, automation_paused, clear_partition_requested_at, created_at_iso)
       VALUES (?, ?, ?, ?, ?, 0, 0, NULL, ?)`,
    )
    .run(id, name, accentColor, engine, ownerScopeKey, createdAtIso);

  // Provision a default session + home tab for this profile
  createSession({ profileId: id, name: `${name} Session` });

  return {
    id,
    name,
    accentColor,
    defaultSearchEngine: engine,
    ownerScopeKey,
    isDefault: false,
    automationPaused: false,
    clearPartitionRequestedAt: null,
    createdAtIso,
  };
}

export function deleteProfile(profileId: string, ownerScopeKey?: string): boolean {
  ensureTables();
  const profile = getProfile(profileId);
  if (!profile) return false;
  if (profileId === DEFAULT_PROFILE_ID || profile.isDefault) return false;
  if (ownerScopeKey && profile.ownerScopeKey !== ownerScopeKey) return false;
  const db = getLocalSqliteDb();
  const info = db.prepare('DELETE FROM browser_profiles WHERE id = ?').run(profileId);
  if (Number(info.changes) > 0) {
    db.prepare('DELETE FROM browser_sessions WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_tabs WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_closed_tabs WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_profile_locks WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_bookmarks WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_history WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_permissions WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_settings WHERE profile_id = ?').run(profileId);
    db.prepare('DELETE FROM browser_downloads WHERE profile_id = ?').run(profileId);
    return true;
  }
  return false;
}

export function getSession(sessionId: string): BrowserSession | null {
  ensureTables();
  const row = getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, name, active_tab_id AS activeTabId, updated_at_iso AS updatedAtIso
       FROM browser_sessions WHERE id = ?`,
    )
    .get(sessionId) as unknown as BrowserSession | undefined;
  return row ?? null;
}

export function listSessions(profileId = DEFAULT_PROFILE_ID): BrowserSession[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, name, active_tab_id AS activeTabId, updated_at_iso AS updatedAtIso
       FROM browser_sessions WHERE profile_id = ? ORDER BY updated_at_iso DESC`,
    )
    .all(profileId) as unknown as BrowserSession[];
}

export function createSession(input: { profileId?: string; name: string }): BrowserSession {
  ensureTables();
  const id = `sess_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const profileId = input.profileId?.trim() || DEFAULT_PROFILE_ID;
  const name = input.name.trim().slice(0, 64) || 'Session';
  const nowIso = new Date().toISOString();

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_sessions (id, profile_id, name, active_tab_id, updated_at_iso)
       VALUES (?, ?, ?, NULL, ?)`,
    )
    .run(id, profileId, name, nowIso);

  const tab = createTab({ sessionId: id, profileId, url: VISION_HOME_URL, title: 'New Tab' });
  return { id, profileId, name, activeTabId: tab.id, updatedAtIso: nowIso };
}

function hydrateTabRow(r: Record<string, unknown>): BrowserTab {
  const stack = JSON.parse(String(r.history_stack_json || '[]')) as string[];
  const idx = Number(r.history_index ?? 0);
  return {
    id: String(r.id),
    sessionId: String(r.session_id),
    profileId: String(r.profile_id),
    url: String(r.url),
    title: String(r.title),
    pinned: Boolean(r.pinned),
    groupName: r.group_name ? String(r.group_name) : null,
    historyStack: stack,
    historyIndex: idx,
    canGoBack: idx > 0,
    canGoForward: idx < stack.length - 1,
    engineMode: String(r.engine_mode) as BrowserEngineMode,
    snapshot: r.snapshot_json ? (JSON.parse(String(r.snapshot_json)) as BrowserPageSnapshot) : null,
    lastAccessedIso: String(r.last_accessed_iso),
  };
}

export function listTabs(sessionId = DEFAULT_SESSION_ID): BrowserTab[] {
  ensureTables();
  const rows = getLocalSqliteDb()
    .prepare('SELECT * FROM browser_tabs WHERE session_id = ? ORDER BY pinned DESC, rowid ASC')
    .all(sessionId) as unknown as Array<Record<string, unknown>>;
  return rows.map(hydrateTabRow);
}

export function getTab(tabId: string): BrowserTab | null {
  ensureTables();
  const row = getLocalSqliteDb()
    .prepare('SELECT * FROM browser_tabs WHERE id = ?')
    .get(tabId) as unknown as Record<string, unknown> | undefined;
  return row ? hydrateTabRow(row) : null;
}

export function createTab(input: {
  sessionId?: string;
  profileId?: string;
  url?: string;
  title?: string;
  pinned?: boolean;
  groupName?: string | null;
  engineMode?: BrowserEngineMode;
}): BrowserTab {
  ensureTables();
  const id = `tab_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const sessionId = input.sessionId?.trim() || DEFAULT_SESSION_ID;
  const profileId = input.profileId?.trim() || DEFAULT_PROFILE_ID;
  const url = input.url?.trim() || VISION_HOME_URL;
  const title = input.title?.trim().slice(0, 140) || 'New Tab';
  const engineMode: BrowserEngineMode = input.engineMode ?? 'safe_reader_fallback';
  const nowIso = new Date().toISOString();
  const stack = [url];

  const db = getLocalSqliteDb();
  db.prepare(
    `INSERT INTO browser_tabs
     (id, session_id, profile_id, url, title, pinned, group_name, history_stack_json, history_index, engine_mode, snapshot_json, last_accessed_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)`,
  ).run(id, sessionId, profileId, url, title, input.pinned ? 1 : 0, input.groupName ?? null, JSON.stringify(stack), engineMode, nowIso);

  db.prepare('UPDATE browser_sessions SET active_tab_id = ?, updated_at_iso = ? WHERE id = ?').run(id, nowIso, sessionId);

  return {
    id,
    sessionId,
    profileId,
    url,
    title,
    pinned: Boolean(input.pinned),
    groupName: input.groupName ?? null,
    historyStack: stack,
    historyIndex: 0,
    canGoBack: false,
    canGoForward: false,
    engineMode,
    snapshot: null,
    lastAccessedIso: nowIso,
  };
}

export function updateTabState(
  tabId: string,
  patch: {
    url?: string;
    title?: string;
    pinned?: boolean;
    groupName?: string | null;
    historyStack?: string[];
    historyIndex?: number;
    engineMode?: BrowserEngineMode;
    snapshot?: BrowserPageSnapshot | null;
  },
): BrowserTab | null {
  const existing = getTab(tabId);
  if (!existing) return null;

  const url = patch.url ?? existing.url;
  const title = (patch.title ?? existing.title).slice(0, 160);
  const pinned = patch.pinned ?? existing.pinned;
  const groupName = patch.groupName !== undefined ? patch.groupName : existing.groupName;
  const historyStack = (patch.historyStack ?? existing.historyStack).slice(-50);
  const historyIndex = Math.max(0, Math.min(historyStack.length - 1, patch.historyIndex ?? existing.historyIndex));
  const engineMode = patch.engineMode ?? existing.engineMode;
  const snapshot = patch.snapshot !== undefined ? patch.snapshot : existing.snapshot;
  const nowIso = new Date().toISOString();

  const db = getLocalSqliteDb();
  db.prepare(
    `UPDATE browser_tabs
     SET url = ?, title = ?, pinned = ?, group_name = ?, history_stack_json = ?, history_index = ?, engine_mode = ?, snapshot_json = ?, last_accessed_iso = ?
     WHERE id = ?`,
  ).run(
    url,
    title,
    pinned ? 1 : 0,
    groupName,
    JSON.stringify(historyStack),
    historyIndex,
    engineMode,
    snapshot ? JSON.stringify(snapshot) : null,
    nowIso,
    tabId,
  );
  db.prepare('UPDATE browser_sessions SET active_tab_id = ?, updated_at_iso = ? WHERE id = ?').run(tabId, nowIso, existing.sessionId);

  return getTab(tabId);
}

export function activateTab(tabId: string): BrowserTab | null {
  ensureTables();
  const existing = getTab(tabId);
  if (!existing) return null;
  const nowIso = new Date().toISOString();
  const db = getLocalSqliteDb();
  db.prepare('UPDATE browser_tabs SET last_accessed_iso = ? WHERE id = ?').run(nowIso, tabId);
  db.prepare('UPDATE browser_sessions SET active_tab_id = ?, updated_at_iso = ? WHERE id = ?').run(
    tabId,
    nowIso,
    existing.sessionId,
  );
  return getTab(tabId);
}

export function findTabBySiteOrTitle(sessionId: string, keyword: string): BrowserTab | null {
  const q = keyword.trim().toLowerCase();
  if (!q) return null;
  const tabs = listTabs(sessionId);
  return (
    tabs.find((t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)) ?? null
  );
}

export function listClosedTabs(sessionId: string, limit = 15): BrowserClosedTab[] {
  ensureTables();
  const cap = Math.max(1, Math.min(50, Math.round(limit)));
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, session_id AS sessionId, profile_id AS profileId, url, title, group_name AS groupName, closed_at_iso AS closedAtIso
       FROM browser_closed_tabs WHERE session_id = ? ORDER BY closed_at_iso DESC, rowid DESC LIMIT ?`,
    )
    .all(sessionId, cap) as unknown as BrowserClosedTab[];
}

export function reopenLastClosedTab(sessionId: string, matchKeyword?: string): BrowserTab | null {
  ensureTables();
  const closed = listClosedTabs(sessionId, 30);
  if (closed.length === 0) return null;
  const q = matchKeyword?.trim().toLowerCase();
  const target = q
    ? closed.find((c) => c.title.toLowerCase().includes(q) || c.url.toLowerCase().includes(q)) ?? null
    : closed[0];
  if (!target) return null;
  getLocalSqliteDb().prepare('DELETE FROM browser_closed_tabs WHERE id = ?').run(target.id);
  return createTab({
    sessionId: target.sessionId,
    profileId: target.profileId,
    url: target.url,
    title: target.title,
    groupName: target.groupName,
  });
}

export function deleteTab(tabId: string, options?: { recordClosed?: boolean }): boolean {
  ensureTables();
  const existing = getTab(tabId);
  if (!existing) return false;
  const db = getLocalSqliteDb();
  const shouldRecord = options?.recordClosed !== false && existing.url !== VISION_HOME_URL;
  if (shouldRecord) {
    const cid = `ct_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(
      `INSERT INTO browser_closed_tabs (id, session_id, profile_id, url, title, group_name, closed_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(cid, existing.sessionId, existing.profileId, existing.url, existing.title, existing.groupName, new Date().toISOString());
    // Keep only the latest 30 closed tabs per session
    db.prepare(
      `DELETE FROM browser_closed_tabs
       WHERE session_id = ? AND id NOT IN (
         SELECT id FROM browser_closed_tabs WHERE session_id = ? ORDER BY closed_at_iso DESC, rowid DESC LIMIT 30
       )`,
    ).run(existing.sessionId, existing.sessionId);
  }
  db.prepare('DELETE FROM browser_tabs WHERE id = ?').run(tabId);
  const remaining = listTabs(existing.sessionId);
  if (remaining.length === 0) {
    createTab({ sessionId: existing.sessionId, profileId: existing.profileId, url: VISION_HOME_URL, title: 'New Tab' });
  } else {
    db.prepare('UPDATE browser_sessions SET active_tab_id = ?, updated_at_iso = ? WHERE id = ?').run(
      remaining[remaining.length - 1].id,
      new Date().toISOString(),
      existing.sessionId,
    );
  }
  return true;
}

export function listBookmarks(profileId = DEFAULT_PROFILE_ID): BrowserBookmark[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, url, title, folder, created_at_iso AS createdAtIso
       FROM browser_bookmarks WHERE profile_id = ? ORDER BY created_at_iso DESC LIMIT 200`,
    )
    .all(profileId) as unknown as BrowserBookmark[];
}

export function addBookmark(input: { profileId?: string; url: string; title: string; folder?: string }): BrowserBookmark {
  ensureTables();
  const profileId = input.profileId?.trim() || DEFAULT_PROFILE_ID;
  const url = input.url.trim().slice(0, 1000);
  const title = input.title.trim().slice(0, 160) || url;
  const folder = input.folder?.trim().slice(0, 60) || 'General';
  const id = `bm_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const createdAtIso = new Date().toISOString();

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_bookmarks (id, profile_id, url, title, folder, created_at_iso)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, profileId, url, title, folder, createdAtIso);

  return { id, profileId, url, title, folder, createdAtIso };
}

export function deleteBookmark(id: string): boolean {
  ensureTables();
  return getLocalSqliteDb().prepare('DELETE FROM browser_bookmarks WHERE id = ?').run(id).changes > 0;
}

export function updateBookmark(
  id: string,
  patch: { title?: string; folder?: string; url?: string },
): BrowserBookmark | null {
  ensureTables();
  const db = getLocalSqliteDb();
  const existing = db
    .prepare(
      `SELECT id, profile_id AS profileId, url, title, folder, created_at_iso AS createdAtIso
       FROM browser_bookmarks WHERE id = ?`,
    )
    .get(id) as unknown as BrowserBookmark | undefined;
  if (!existing) return null;
  const nextUrl =
    typeof patch.url === 'string' && /^https?:\/\//i.test(patch.url.trim())
      ? patch.url.trim().slice(0, 1000)
      : existing.url;
  const nextTitle =
    typeof patch.title === 'string' && patch.title.trim()
      ? patch.title.trim().slice(0, 160)
      : existing.title;
  const nextFolder =
    typeof patch.folder === 'string' && patch.folder.trim()
      ? patch.folder.trim().slice(0, 60)
      : existing.folder;
  db.prepare(
    `UPDATE browser_bookmarks SET url = ?, title = ?, folder = ? WHERE id = ?`,
  ).run(nextUrl, nextTitle, nextFolder, id);
  return { ...existing, url: nextUrl, title: nextTitle, folder: nextFolder };
}

export function duplicateTab(tabId: string): BrowserTab | null {
  ensureTables();
  const existing = getTab(tabId);
  if (!existing) return null;
  const dup = createTab({
    sessionId: existing.sessionId,
    profileId: existing.profileId,
    url: existing.url,
    title: existing.title,
    groupName: existing.groupName,
  });
  if (existing.snapshot) {
    return updateTabState(dup.id, {
      url: existing.url,
      title: existing.title,
      snapshot: existing.snapshot,
      engineMode: existing.engineMode,
    });
  }
  return dup;
}

export function recordHistory(input: {
  profileId?: string;
  url: string;
  title: string;
  engineMode: BrowserEngineMode;
}): void {
  if (!input.url || input.url === VISION_HOME_URL) return;
  ensureTables();
  const id = `bh_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_history (id, profile_id, url, title, engine_mode, visited_at_iso)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, input.profileId?.trim() || DEFAULT_PROFILE_ID, input.url.slice(0, 1000), input.title.slice(0, 180), input.engineMode, new Date().toISOString());
}

export function listHistory(profileId = DEFAULT_PROFILE_ID, limit = 80, query?: string): BrowserHistoryEntry[] {
  ensureTables();
  const cap = Math.max(1, Math.min(200, Math.round(limit)));
  const q = query?.trim().toLowerCase();
  const rows = getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, url, title, engine_mode AS engineMode, visited_at_iso AS visitedAtIso
       FROM browser_history WHERE profile_id = ? ORDER BY visited_at_iso DESC LIMIT ?`,
    )
    .all(profileId, cap) as unknown as BrowserHistoryEntry[];
  if (!q) return rows;
  return rows.filter((r) => r.url.toLowerCase().includes(q) || r.title.toLowerCase().includes(q));
}

export function deleteHistoryEntry(profileId: string, id: string): boolean {
  ensureTables();
  return (
    getLocalSqliteDb()
      .prepare('DELETE FROM browser_history WHERE profile_id = ? AND id = ?')
      .run(profileId, id).changes > 0
  );
}

export function deleteHistoryEntries(profileId: string, ids: string[]): number {
  ensureTables();
  if (!ids.length) return 0;
  const db = getLocalSqliteDb();
  let total = 0;
  const stmt = db.prepare('DELETE FROM browser_history WHERE profile_id = ? AND id = ?');
  for (const id of ids.slice(0, 100)) {
    total += Number(stmt.run(profileId, id).changes);
  }
  return total;
}

export function clearHistory(profileId = DEFAULT_PROFILE_ID): number {
  ensureTables();
  return Number(getLocalSqliteDb().prepare('DELETE FROM browser_history WHERE profile_id = ?').run(profileId).changes);
}

export function listPermissions(profileId = DEFAULT_PROFILE_ID): BrowserPermissionRule[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, origin, permission, policy, updated_at_iso AS updatedAtIso
       FROM browser_permissions WHERE profile_id = ? ORDER BY origin, permission`,
    )
    .all(profileId) as unknown as BrowserPermissionRule[];
}

export function upsertPermission(input: {
  profileId?: string;
  origin: string;
  permission: BrowserPermissionKind;
  policy: BrowserPermissionPolicy;
}): BrowserPermissionRule {
  ensureTables();
  const profileId = input.profileId?.trim() || DEFAULT_PROFILE_ID;
  const origin = normalizeOrigin(input.origin);
  const id = `bp_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const updatedAtIso = new Date().toISOString();

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_permissions (id, profile_id, origin, permission, policy, updated_at_iso)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id, origin, permission)
       DO UPDATE SET policy = excluded.policy, updated_at_iso = excluded.updated_at_iso`,
    )
    .run(id, profileId, origin, input.permission, input.policy, updatedAtIso);

  const row = getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, origin, permission, policy, updated_at_iso AS updatedAtIso
       FROM browser_permissions WHERE profile_id = ? AND origin = ? AND permission = ?`,
    )
    .get(profileId, origin, input.permission) as unknown as BrowserPermissionRule;
  return row;
}

export function deletePermission(id: string): boolean {
  ensureTables();
  return getLocalSqliteDb().prepare('DELETE FROM browser_permissions WHERE id = ?').run(id).changes > 0;
}

export function getEffectivePermission(
  profileId: string,
  url: string,
  permission: BrowserPermissionKind,
): BrowserPermissionPolicy {
  const origin = normalizeOrigin(url);
  const rule = listPermissions(profileId).find((r) => r.origin === origin && r.permission === permission);
  if (rule) return rule.policy;
  // Safe default posture: sensitive capabilities ask by default
  return 'ask';
}

export function appendBrowserAudit(input: {
  profileId?: string;
  action: string;
  target: string;
  status: BrowserAuditEntry['status'];
  detail: string;
}): void {
  ensureTables();
  const id = `ba_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const safeDetail = input.detail
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/(sk-[A-Za-z0-9_-]{8,}|nvapi-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,})/g, '[redacted-key]')
    .slice(0, 320);
  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_audit_log (id, profile_id, action, target, status, detail, created_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, input.profileId?.trim() || DEFAULT_PROFILE_ID, input.action.slice(0, 60), input.target.slice(0, 240), input.status, safeDetail, new Date().toISOString());
}

export function listBrowserAudit(profileId = DEFAULT_PROFILE_ID, limit = 50): BrowserAuditEntry[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, action, target, status, detail, created_at_iso AS createdAtIso
       FROM browser_audit_log WHERE profile_id = ? ORDER BY created_at_iso DESC LIMIT ?`,
    )
    .all(profileId, Math.max(1, Math.min(200, Math.round(limit)))) as unknown as BrowserAuditEntry[];
}

export function getBrowserSettings(profileId = DEFAULT_PROFILE_ID): BrowserSettings {
  ensureTables();
  const row = getLocalSqliteDb()
    .prepare(
      `SELECT profile_id AS profileId, default_search_engine AS defaultSearchEngine, homepage_url AS homepageUrl,
              restore_sessions AS restoreSessionsOnStartup, sidebar_default_open AS sidebarDefaultOpen,
              download_dir_label AS downloadDirectoryLabel, allow_add_to_cart AS allowAddToCart,
              zoom_percent AS zoomPercent, updated_at_iso AS updatedAtIso
       FROM browser_settings WHERE profile_id = ?`,
    )
    .get(profileId) as unknown as Record<string, unknown> | undefined;

  if (!row) {
    return {
      profileId,
      defaultSearchEngine: 'google',
      homepageUrl: VISION_HOME_URL,
      restoreSessionsOnStartup: true,
      sidebarDefaultOpen: true,
      downloadDirectoryLabel: 'Downloads',
      allowAddToCart: false,
      zoomPercent: 100,
      updatedAtIso: new Date().toISOString(),
    };
  }
  return {
    profileId: String(row.profileId),
    defaultSearchEngine:
      row.defaultSearchEngine === 'duckduckgo' || row.defaultSearchEngine === 'wikipedia'
        ? row.defaultSearchEngine
        : 'google',
    homepageUrl: String(row.homepageUrl || VISION_HOME_URL),
    restoreSessionsOnStartup: Boolean(row.restoreSessionsOnStartup),
    sidebarDefaultOpen: Boolean(row.sidebarDefaultOpen),
    downloadDirectoryLabel: String(row.downloadDirectoryLabel || 'Downloads'),
    allowAddToCart: Boolean(row.allowAddToCart),
    zoomPercent: Math.max(75, Math.min(150, Number(row.zoomPercent ?? 100))),
    updatedAtIso: String(row.updatedAtIso),
  };
}

export function updateBrowserSettings(
  profileId = DEFAULT_PROFILE_ID,
  patch: Partial<Omit<BrowserSettings, 'profileId' | 'updatedAtIso'>>,
): BrowserSettings {
  ensureTables();
  const cur = getBrowserSettings(profileId);
  const nextHomepage = (() => {
    const raw = typeof patch.homepageUrl === 'string' ? patch.homepageUrl.trim() : cur.homepageUrl;
    if (!raw || raw === VISION_HOME_URL) return VISION_HOME_URL;
    if (/^https?:\/\//i.test(raw)) return raw.slice(0, 300);
    return cur.homepageUrl;
  })();
  const next: BrowserSettings = {
    profileId,
    defaultSearchEngine:
      patch.defaultSearchEngine === 'google' ||
      patch.defaultSearchEngine === 'duckduckgo' ||
      patch.defaultSearchEngine === 'wikipedia'
        ? patch.defaultSearchEngine
        : cur.defaultSearchEngine,
    homepageUrl: nextHomepage,
    restoreSessionsOnStartup:
      typeof patch.restoreSessionsOnStartup === 'boolean'
        ? patch.restoreSessionsOnStartup
        : cur.restoreSessionsOnStartup,
    sidebarDefaultOpen:
      typeof patch.sidebarDefaultOpen === 'boolean' ? patch.sidebarDefaultOpen : cur.sidebarDefaultOpen,
    downloadDirectoryLabel:
      typeof patch.downloadDirectoryLabel === 'string' && patch.downloadDirectoryLabel.trim()
        ? patch.downloadDirectoryLabel.trim().slice(0, 80)
        : cur.downloadDirectoryLabel,
    allowAddToCart: typeof patch.allowAddToCart === 'boolean' ? patch.allowAddToCart : cur.allowAddToCart,
    zoomPercent:
      typeof patch.zoomPercent === 'number' && Number.isFinite(patch.zoomPercent)
        ? Math.max(75, Math.min(150, Math.round(patch.zoomPercent)))
        : cur.zoomPercent,
    updatedAtIso: new Date().toISOString(),
  };

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_settings
       (profile_id, default_search_engine, homepage_url, restore_sessions, sidebar_default_open, download_dir_label, allow_add_to_cart, zoom_percent, updated_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         default_search_engine = excluded.default_search_engine,
         homepage_url = excluded.homepage_url,
         restore_sessions = excluded.restore_sessions,
         sidebar_default_open = excluded.sidebar_default_open,
         download_dir_label = excluded.download_dir_label,
         allow_add_to_cart = excluded.allow_add_to_cart,
         zoom_percent = excluded.zoom_percent,
         updated_at_iso = excluded.updated_at_iso`,
    )
    .run(
      next.profileId,
      next.defaultSearchEngine,
      next.homepageUrl,
      next.restoreSessionsOnStartup ? 1 : 0,
      next.sidebarDefaultOpen ? 1 : 0,
      next.downloadDirectoryLabel,
      next.allowAddToCart ? 1 : 0,
      next.zoomPercent,
      next.updatedAtIso,
    );
  return next;
}

export function recordDownload(input: {
  profileId?: string;
  url: string;
  filename: string;
  mimeType?: string;
  sizeBytes?: number | null;
  status?: BrowserDownloadEntry['status'];
  source?: BrowserDownloadEntry['source'];
}): BrowserDownloadEntry {
  ensureTables();
  const id = `dl_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const entry: BrowserDownloadEntry = {
    id,
    profileId: input.profileId?.trim() || DEFAULT_PROFILE_ID,
    url: input.url.slice(0, 800),
    filename: input.filename.replace(/[\\/:*?"<>|]/g, '_').slice(0, 160) || 'download',
    mimeType: (input.mimeType || 'application/octet-stream').slice(0, 80),
    sizeBytes: typeof input.sizeBytes === 'number' && Number.isFinite(input.sizeBytes) ? Math.max(0, Math.round(input.sizeBytes)) : null,
    status: input.status ?? 'pending_approval',
    source: input.source ?? 'integrated',
    createdAtIso: new Date().toISOString(),
  };
  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_downloads (id, profile_id, url, filename, mime_type, size_bytes, status, source, created_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(entry.id, entry.profileId, entry.url, entry.filename, entry.mimeType, entry.sizeBytes, entry.status, entry.source, entry.createdAtIso);
  return entry;
}

export function listDownloads(profileId = DEFAULT_PROFILE_ID, limit = 50): BrowserDownloadEntry[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, profile_id AS profileId, url, filename, mime_type AS mimeType, size_bytes AS sizeBytes,
              status, source, created_at_iso AS createdAtIso
       FROM browser_downloads WHERE profile_id = ? ORDER BY created_at_iso DESC LIMIT ?`,
    )
    .all(profileId, Math.max(1, Math.min(200, Math.round(limit)))) as unknown as BrowserDownloadEntry[];
}

export function updateDownloadStatus(id: string, status: BrowserDownloadEntry['status']): boolean {
  ensureTables();
  return Number(getLocalSqliteDb().prepare('UPDATE browser_downloads SET status = ? WHERE id = ?').run(status, id).changes) > 0;
}

export function deleteDownload(id: string): boolean {
  ensureTables();
  return Number(getLocalSqliteDb().prepare('DELETE FROM browser_downloads WHERE id = ?').run(id).changes) > 0;
}

export function restoreSessionState(sessionId = DEFAULT_SESSION_ID): {
  sessionId: string;
  activeTabId: string | null;
  tabs: BrowserTab[];
  closedTabs: BrowserClosedTab[];
} {
  ensureTables();
  const sess = getLocalSqliteDb()
    .prepare('SELECT active_tab_id AS activeTabId FROM browser_sessions WHERE id = ?')
    .get(sessionId) as unknown as { activeTabId: string | null } | undefined;
  const tabs = listTabs(sessionId);
  return {
    sessionId,
    activeTabId: sess?.activeTabId ?? tabs[0]?.id ?? null,
    tabs,
    closedTabs: listClosedTabs(sessionId, 15),
  };
}

// --- Automation Pause / Resume ---

export function isAutomationPaused(profileId: string): boolean {
  const profile = getProfile(profileId);
  return Boolean(profile?.automationPaused);
}

export function setAutomationPaused(profileId: string, paused: boolean): BrowserProfile | null {
  ensureTables();
  const profile = getProfile(profileId);
  if (!profile) return null;
  getLocalSqliteDb()
    .prepare('UPDATE browser_profiles SET automation_paused = ? WHERE id = ?')
    .run(paused ? 1 : 0, profileId);
  appendBrowserAudit({
    profileId,
    action: paused ? 'automation_paused' : 'automation_resumed',
    target: profileId,
    status: 'ok',
    detail: paused
      ? 'Automation paused; manual browsing control active.'
      : 'Automation resumed for this profile.',
  });
  return getProfile(profileId);
}

// --- Clear Website Data & Session Revocation (never reads or exposes cookies/passwords) ---

export function clearWebsiteData(
  profileId: string,
  origin?: string,
): { ok: boolean; historyRemoved: number; tabsCleared: number; clearPartitionRequestedAt: string } {
  ensureTables();
  const db = getLocalSqliteDb();
  const nowIso = new Date().toISOString();
  const normalized = origin && origin.trim() ? normalizeOrigin(origin.trim()) : null;

  let historyRemoved = 0;
  let tabsCleared = 0;

  if (normalized) {
    const histRows = listHistory(profileId, 200);
    for (const h of histRows) {
      if (normalizeOrigin(h.url) === normalized) {
        historyRemoved += Number(db.prepare('DELETE FROM browser_history WHERE id = ?').run(h.id).changes);
      }
    }
    const tabRows = db
      .prepare('SELECT id, url FROM browser_tabs WHERE profile_id = ?')
      .all(profileId) as unknown as Array<{ id: string; url: string }>;
    for (const t of tabRows) {
      if (normalizeOrigin(t.url) === normalized) {
        tabsCleared += Number(
          db.prepare('UPDATE browser_tabs SET snapshot_json = NULL WHERE id = ?').run(t.id).changes,
        );
      }
    }
  } else {
    historyRemoved = Number(db.prepare('DELETE FROM browser_history WHERE profile_id = ?').run(profileId).changes);
    tabsCleared = Number(
      db.prepare('UPDATE browser_tabs SET snapshot_json = NULL WHERE profile_id = ?').run(profileId).changes,
    );
  }

  db.prepare('UPDATE browser_profiles SET clear_partition_requested_at = ? WHERE id = ?').run(nowIso, profileId);

  appendBrowserAudit({
    profileId,
    action: normalized ? 'clear_site_data' : 'clear_all_website_data',
    target: normalized ?? 'all_origins',
    status: 'ok',
    detail: `Cleared ${historyRemoved} history item(s) and ${tabsCleared} cached tab snapshot(s); flagged persistent Chromium partition wipe.`,
  });

  return { ok: true, historyRemoved, tabsCleared, clearPartitionRequestedAt: nowIso };
}

export function revokeProfileSessions(profileId: string): {
  ok: boolean;
  historyRemoved: number;
  tabsReset: number;
  clearPartitionRequestedAt: string;
} {
  ensureTables();
  const db = getLocalSqliteDb();
  const nowIso = new Date().toISOString();
  const historyRemoved = Number(db.prepare('DELETE FROM browser_history WHERE profile_id = ?').run(profileId).changes);
  const tabsReset = Number(
    db.prepare('UPDATE browser_tabs SET snapshot_json = NULL WHERE profile_id = ?').run(profileId).changes,
  );
  db.prepare('DELETE FROM browser_closed_tabs WHERE profile_id = ?').run(profileId);
  db.prepare('DELETE FROM browser_profile_locks WHERE profile_id = ?').run(profileId);
  db.prepare('UPDATE browser_profiles SET clear_partition_requested_at = ?, automation_paused = 1 WHERE id = ?').run(
    nowIso,
    profileId,
  );
  appendBrowserAudit({
    profileId,
    action: 'revoke_sessions',
    target: profileId,
    status: 'ok',
    detail: `Revoked browser sessions, cleared ${historyRemoved} history item(s), released locks, paused automation, and requested Chromium cookie/storage wipe.`,
  });
  return { ok: true, historyRemoved, tabsReset, clearPartitionRequestedAt: nowIso };
}

export function acknowledgePartitionCleared(profileId: string): boolean {
  ensureTables();
  return (
    Number(
      getLocalSqliteDb()
        .prepare('UPDATE browser_profiles SET clear_partition_requested_at = NULL WHERE id = ?')
        .run(profileId).changes,
    ) > 0
  );
}

// --- Safe Profile Locking (prevents simultaneous dual-Chromium corruption) ---

const DEFAULT_LOCK_TTL_SECONDS = 60;

export function getProfileLock(profileId: string): BrowserProfileLock | null {
  ensureTables();
  const db = getLocalSqliteDb();
  const row = db
    .prepare(
      `SELECT profile_id AS profileId, owner_client_id AS ownerClientId, owner_kind AS ownerKind,
              pid, acquired_at_iso AS acquiredAtIso, expires_at_iso AS expiresAtIso
       FROM browser_profile_locks WHERE profile_id = ?`,
    )
    .get(profileId) as unknown as BrowserProfileLock | undefined;
  if (!row) return null;
  if (Date.parse(row.expiresAtIso) <= Date.now()) {
    db.prepare('DELETE FROM browser_profile_locks WHERE profile_id = ?').run(profileId);
    return null;
  }
  return row;
}

export function acquireProfileLock(input: {
  profileId: string;
  ownerClientId: string;
  ownerKind: BrowserProfileLock['ownerKind'];
  pid?: number | null;
  ttlSeconds?: number;
}): { ok: true; lock: BrowserProfileLock } | { ok: false; conflict: BrowserProfileLock } {
  ensureTables();
  const clientId = input.ownerClientId.trim().slice(0, 120);
  const ttlSec = Math.max(10, Math.min(300, Math.round(input.ttlSeconds ?? DEFAULT_LOCK_TTL_SECONDS)));
  const existing = getProfileLock(input.profileId);

  if (existing && existing.ownerClientId !== clientId) {
    return { ok: false, conflict: existing };
  }

  const now = Date.now();
  const lock: BrowserProfileLock = {
    profileId: input.profileId,
    ownerClientId: clientId,
    ownerKind: input.ownerKind,
    pid: typeof input.pid === 'number' && Number.isFinite(input.pid) ? Math.round(input.pid) : null,
    acquiredAtIso: existing ? existing.acquiredAtIso : new Date(now).toISOString(),
    expiresAtIso: new Date(now + ttlSec * 1000).toISOString(),
  };

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO browser_profile_locks (profile_id, owner_client_id, owner_kind, pid, acquired_at_iso, expires_at_iso)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id) DO UPDATE SET
         owner_client_id = excluded.owner_client_id,
         owner_kind = excluded.owner_kind,
         pid = excluded.pid,
         expires_at_iso = excluded.expires_at_iso`,
    )
    .run(lock.profileId, lock.ownerClientId, lock.ownerKind, lock.pid, lock.acquiredAtIso, lock.expiresAtIso);

  return { ok: true, lock };
}

export function renewProfileLock(input: {
  profileId: string;
  ownerClientId: string;
  ttlSeconds?: number;
}): { ok: boolean; lock: BrowserProfileLock | null } {
  ensureTables();
  const existing = getProfileLock(input.profileId);
  if (!existing || existing.ownerClientId !== input.ownerClientId.trim()) {
    return { ok: false, lock: existing };
  }
  const ttlSec = Math.max(10, Math.min(300, Math.round(input.ttlSeconds ?? DEFAULT_LOCK_TTL_SECONDS)));
  const nextExpiry = new Date(Date.now() + ttlSec * 1000).toISOString();
  getLocalSqliteDb()
    .prepare('UPDATE browser_profile_locks SET expires_at_iso = ? WHERE profile_id = ? AND owner_client_id = ?')
    .run(nextExpiry, input.profileId, existing.ownerClientId);
  return { ok: true, lock: { ...existing, expiresAtIso: nextExpiry } };
}

export function releaseProfileLock(input: { profileId: string; ownerClientId: string }): boolean {
  ensureTables();
  return (
    Number(
      getLocalSqliteDb()
        .prepare('DELETE FROM browser_profile_locks WHERE profile_id = ? AND owner_client_id = ?')
        .run(input.profileId, input.ownerClientId.trim()).changes,
    ) > 0
  );
}

