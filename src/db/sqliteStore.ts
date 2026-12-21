import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const LOCAL_SQLITE_SCHEMA_VERSION = 1;

export type LocalSyncStatus = 'pending' | 'synced' | 'failed' | 'conflict';

export type LocalRecordType =
  | 'memory'
  | 'personal_memory'
  | 'conversation'
  | 'message'
  | 'preference'
  | 'project'
  | 'project_task'
  | 'project_memory'
  | 'knowledge'
  | 'emotional_context'
  | 'emotional_pattern'
  | 'memory_version'
  | 'memory_feedback'
  | 'attachment'
  | 'cognitive_state';

export interface LocalSyncRecord {
  scopeKey: string;
  recordType: LocalRecordType;
  recordId: string;
  payload: Record<string, unknown>;
  version: number;
  updatedAtMs: number;
  deleted: boolean;
  syncStatus: LocalSyncStatus;
  syncAttempts: number;
  lastError: string | null;
  syncedAtMs: number | null;
}

export interface LocalBackupBundle {
  format: 'jarvis-local-backup';
  schemaVersion: number;
  exportedAtIso: string;
  scopeKey: string;
  records: Array<{
    recordType: LocalRecordType;
    recordId: string;
    payload: Record<string, unknown>;
    version: number;
    updatedAtMs: number;
    deleted: boolean;
  }>;
  knowledgeIndex: Array<{
    recordId: string;
    title: string;
    keywords: string;
    updatedAtMs: number;
  }>;
}

export interface LocalStatusSummary {
  engine: 'sqlite';
  driver: 'node:sqlite';
  dbPath: string;
  persistent: boolean;
  schemaVersion: number;
  totalRecords: number;
  pendingCount: number;
  failedCount: number;
  conflictCount: number;
  syncedCount: number;
  usersCount: number;
  conversationsCount: number;
  messagesCount: number;
  memoriesCount: number;
  projectsCount: number;
  preferencesCount: number;
  attachmentsCount: number;
  learningRecordsCount: number;
  cognitiveUpdatedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastSyncError: string | null;
}

interface SqliteState {
  db: DatabaseSync;
  dbPath: string;
}

declare global {
  var _jarvisSqliteState: SqliteState | undefined;
}

export function resolveSqliteDbPath(): string {
  const override = (process.env.SQLITE_DB_PATH ?? '').trim();
  if (override) {
    return override === ':memory:' ? ':memory:' : path.resolve(override);
  }
  return path.resolve(process.cwd(), '.data', 'jarvis-local.sqlite');
}

function initSchema(db: DatabaseSync): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL DEFAULT '',
      auto_memory_extraction INTEGER NOT NULL DEFAULT 1,
      emotional_memory_enabled INTEGER NOT NULL DEFAULT 1,
      retention_days_short_term INTEGER NOT NULL DEFAULT 30,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_sync_records (
      scope_key TEXT NOT NULL,
      record_type TEXT NOT NULL,
      record_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at_ms INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      synced_at_ms INTEGER,
      PRIMARY KEY (scope_key, record_type, record_id)
    );

    CREATE INDEX IF NOT EXISTS idx_local_sync_status
      ON local_sync_records (scope_key, sync_status, updated_at_ms);

    CREATE INDEX IF NOT EXISTS idx_local_sync_type
      ON local_sync_records (scope_key, record_type, deleted, updated_at_ms DESC);

    CREATE TABLE IF NOT EXISTS local_knowledge_index (
      scope_key TEXT NOT NULL,
      record_id TEXT NOT NULL,
      title TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '',
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (scope_key, record_id)
    );

    CREATE TABLE IF NOT EXISTS local_attachments_meta (
      scope_key TEXT NOT NULL,
      attachment_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      storage_ref TEXT NOT NULL,
      sha256 TEXT,
      related_record_id TEXT,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (scope_key, attachment_id)
    );

    CREATE TABLE IF NOT EXISTS sync_meta (
      scope_key TEXT NOT NULL,
      meta_key TEXT NOT NULL,
      meta_value TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (scope_key, meta_key)
    );
  `);

  const upsertVer = db.prepare(`
    INSERT INTO schema_version (id, version, updated_at_ms)
    VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET version = excluded.version, updated_at_ms = excluded.updated_at_ms
  `);
  upsertVer.run(LOCAL_SQLITE_SCHEMA_VERSION, Date.now());
}

export function getLocalSqliteDb(customPath?: string): DatabaseSync {
  const targetPath = customPath
    ? customPath === ':memory:'
      ? ':memory:'
      : path.resolve(customPath)
    : resolveSqliteDbPath();

  if (global._jarvisSqliteState && global._jarvisSqliteState.dbPath === targetPath) {
    return global._jarvisSqliteState.db;
  }

  if (global._jarvisSqliteState) {
    try {
      global._jarvisSqliteState.db.close();
    } catch {
      // Ignore close error on rebind
    }
    global._jarvisSqliteState = undefined;
  }

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }

  const db = new DatabaseSync(targetPath);
  initSchema(db);
  global._jarvisSqliteState = { db, dbPath: targetPath };
  return db;
}

export function closeLocalSqliteDb(): void {
  if (global._jarvisSqliteState) {
    try {
      global._jarvisSqliteState.db.close();
    } catch {
      // Ignore
    }
    global._jarvisSqliteState = undefined;
  }
}

// --- Local User Storage (offline-capable owner rows) ---

export interface LocalUserRow {
  id: number;
  uid: string;
  email: string;
  autoMemoryExtraction: boolean;
  emotionalMemoryEnabled: boolean;
  retentionDaysShortTerm: number;
  createdAt: Date;
  updatedAt: Date;
}

function mapLocalUser(row: Record<string, unknown>): LocalUserRow {
  return {
    id: Number(row.id),
    uid: String(row.uid),
    email: String(row.email ?? ''),
    autoMemoryExtraction: Boolean(row.auto_memory_extraction),
    emotionalMemoryEnabled: Boolean(row.emotional_memory_enabled),
    retentionDaysShortTerm: Number(row.retention_days_short_term ?? 30),
    createdAt: new Date(Number(row.created_at_ms)),
    updatedAt: new Date(Number(row.updated_at_ms)),
  };
}

export function localUpsertUser(uid: string, email: string): LocalUserRow {
  const db = getLocalSqliteDb();
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM local_users WHERE uid = ?').get(uid) as
    | Record<string, unknown>
    | undefined;
  if (existing) {
    db.prepare('UPDATE local_users SET email = ?, updated_at_ms = ? WHERE uid = ?').run(
      email || String(existing.email ?? ''),
      now,
      uid,
    );
    const refreshed = db.prepare('SELECT * FROM local_users WHERE uid = ?').get(uid) as Record<
      string,
      unknown
    >;
    return mapLocalUser(refreshed);
  }
  db.prepare(
    `INSERT INTO local_users (uid, email, auto_memory_extraction, emotional_memory_enabled, retention_days_short_term, created_at_ms, updated_at_ms)
     VALUES (?, ?, 1, 1, 30, ?, ?)`,
  ).run(uid, email || '', now, now);
  const created = db.prepare('SELECT * FROM local_users WHERE uid = ?').get(uid) as Record<
    string,
    unknown
  >;
  return mapLocalUser(created);
}

export function localUpdateUserMemorySetting(
  userId: number,
  autoMemoryExtraction: boolean,
): LocalUserRow | null {
  return localUpdateUserMemoryPreferences(userId, { autoMemoryExtraction });
}

export function localUpdateUserMemoryPreferences(
  userId: number,
  patch: {
    autoMemoryExtraction?: boolean;
    emotionalMemoryEnabled?: boolean;
    retentionDaysShortTerm?: number;
  },
): LocalUserRow | null {
  const db = getLocalSqliteDb();
  const existing = db.prepare('SELECT * FROM local_users WHERE id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;
  const now = Date.now();
  const nextAuto =
    typeof patch.autoMemoryExtraction === 'boolean'
      ? patch.autoMemoryExtraction
      : Boolean(existing.auto_memory_extraction);
  const nextEmotional =
    typeof patch.emotionalMemoryEnabled === 'boolean'
      ? patch.emotionalMemoryEnabled
      : Boolean(existing.emotional_memory_enabled);
  const nextRetention =
    typeof patch.retentionDaysShortTerm === 'number' &&
    Number.isFinite(patch.retentionDaysShortTerm)
      ? Math.max(1, Math.min(365, Math.round(patch.retentionDaysShortTerm)))
      : Number(existing.retention_days_short_term ?? 30);

  db.prepare(
    `UPDATE local_users
     SET auto_memory_extraction = ?,
         emotional_memory_enabled = ?,
         retention_days_short_term = ?,
         updated_at_ms = ?
     WHERE id = ?`,
  ).run(nextAuto ? 1 : 0, nextEmotional ? 1 : 0, nextRetention, now, userId);

  const row = db.prepare('SELECT * FROM local_users WHERE id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapLocalUser(row) : null;
}

export function localGetUserById(userId: number): LocalUserRow | null {
  const db = getLocalSqliteDb();
  const row = db.prepare('SELECT * FROM local_users WHERE id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapLocalUser(row) : null;
}

// --- Unified Local-First Sync Record CRUD ---

function mapSyncRow(row: Record<string, unknown>): LocalSyncRecord {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.payload_json ?? '{}'));
    if (parsed && typeof parsed === 'object') {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }
  return {
    scopeKey: String(row.scope_key),
    recordType: String(row.record_type) as LocalRecordType,
    recordId: String(row.record_id),
    payload,
    version: Number(row.version ?? 1),
    updatedAtMs: Number(row.updated_at_ms ?? Date.now()),
    deleted: Boolean(row.deleted),
    syncStatus: String(row.sync_status ?? 'pending') as LocalSyncStatus,
    syncAttempts: Number(row.sync_attempts ?? 0),
    lastError: row.last_error == null ? null : String(row.last_error),
    syncedAtMs: row.synced_at_ms == null ? null : Number(row.synced_at_ms),
  };
}

export function upsertLocalRecord(input: {
  scopeKey: string;
  recordType: LocalRecordType;
  recordId: string;
  payload: Record<string, unknown>;
  version?: number;
  updatedAtMs?: number;
  deleted?: boolean;
  syncStatus?: LocalSyncStatus;
  keywords?: string;
  title?: string;
}): LocalSyncRecord {
  const db = getLocalSqliteDb();
  const now = input.updatedAtMs ?? Date.now();
  const existing = db
    .prepare(
      'SELECT version, updated_at_ms FROM local_sync_records WHERE scope_key = ? AND record_type = ? AND record_id = ?',
    )
    .get(input.scopeKey, input.recordType, input.recordId) as
    | { version: number; updated_at_ms: number }
    | undefined;

  const nextVersion = input.version ?? (existing ? Number(existing.version) + 1 : 1);
  const syncStatus = input.syncStatus ?? 'pending';

  db.prepare(`
    INSERT INTO local_sync_records (
      scope_key, record_type, record_id, payload_json, version, updated_at_ms,
      deleted, sync_status, sync_attempts, last_error, synced_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)
    ON CONFLICT(scope_key, record_type, record_id) DO UPDATE SET
      payload_json = excluded.payload_json,
      version = excluded.version,
      updated_at_ms = excluded.updated_at_ms,
      deleted = excluded.deleted,
      sync_status = excluded.sync_status,
      sync_attempts = CASE WHEN excluded.sync_status = 'synced' THEN 0 ELSE local_sync_records.sync_attempts END,
      last_error = CASE WHEN excluded.sync_status = 'synced' THEN NULL ELSE local_sync_records.last_error END,
      synced_at_ms = CASE WHEN excluded.sync_status = 'synced' THEN excluded.synced_at_ms ELSE local_sync_records.synced_at_ms END
  `).run(
    input.scopeKey,
    input.recordType,
    input.recordId,
    JSON.stringify(input.payload),
    nextVersion,
    now,
    input.deleted ? 1 : 0,
    syncStatus,
    syncStatus === 'synced' ? now : null,
  );

  const indexableTypes = new Set<LocalRecordType>([
    'memory',
    'personal_memory',
    'knowledge',
    'project_memory',
  ]);
  if (indexableTypes.has(input.recordType) && !input.deleted) {
    const title = input.title ?? String(input.payload.title ?? '');
    const keywords = input.keywords ?? String(input.payload.keywords ?? '');
    db.prepare(`
      INSERT INTO local_knowledge_index (scope_key, record_id, title, keywords, updated_at_ms)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(scope_key, record_id) DO UPDATE SET
        title = excluded.title,
        keywords = excluded.keywords,
        updated_at_ms = excluded.updated_at_ms
    `).run(input.scopeKey, input.recordId, title, keywords, now);
  } else if (input.deleted) {
    db.prepare('DELETE FROM local_knowledge_index WHERE scope_key = ? AND record_id = ?').run(
      input.scopeKey,
      input.recordId,
    );
  }

  const saved = db
    .prepare(
      'SELECT * FROM local_sync_records WHERE scope_key = ? AND record_type = ? AND record_id = ?',
    )
    .get(input.scopeKey, input.recordType, input.recordId) as Record<string, unknown>;
  return mapSyncRow(saved);
}

export function getLocalRecord(
  scopeKey: string,
  recordType: LocalRecordType,
  recordId: string,
): LocalSyncRecord | null {
  const db = getLocalSqliteDb();
  const row = db
    .prepare(
      'SELECT * FROM local_sync_records WHERE scope_key = ? AND record_type = ? AND record_id = ?',
    )
    .get(scopeKey, recordType, recordId) as Record<string, unknown> | undefined;
  return row ? mapSyncRow(row) : null;
}

export function listLocalRecords(params: {
  scopeKey: string;
  recordType?: LocalRecordType;
  includeDeleted?: boolean;
  syncStatuses?: LocalSyncStatus[];
}): LocalSyncRecord[] {
  const db = getLocalSqliteDb();
  const where: string[] = ['scope_key = ?'];
  const values: Array<string | number> = [params.scopeKey];

  if (params.recordType) {
    where.push('record_type = ?');
    values.push(params.recordType);
  }
  if (!params.includeDeleted) {
    where.push('deleted = 0');
  }
  if (params.syncStatuses && params.syncStatuses.length > 0) {
    where.push(`sync_status IN (${params.syncStatuses.map(() => '?').join(', ')})`);
    values.push(...params.syncStatuses);
  }

  const sql = `SELECT * FROM local_sync_records WHERE ${where.join(' AND ')} ORDER BY updated_at_ms DESC`;
  const rows = db.prepare(sql).all(...values) as Array<Record<string, unknown>>;
  return rows.map(mapSyncRow);
}

export function markLocalRecordSynced(
  scopeKey: string,
  recordType: LocalRecordType,
  recordId: string,
  syncedAtMs = Date.now(),
): void {
  const db = getLocalSqliteDb();
  db.prepare(`
    UPDATE local_sync_records
    SET sync_status = 'synced', sync_attempts = 0, last_error = NULL, synced_at_ms = ?
    WHERE scope_key = ? AND record_type = ? AND record_id = ?
  `).run(syncedAtMs, scopeKey, recordType, recordId);
}

export function markLocalRecordSyncFailure(
  scopeKey: string,
  recordType: LocalRecordType,
  recordId: string,
  errorMessage: string,
): void {
  const db = getLocalSqliteDb();
  db.prepare(`
    UPDATE local_sync_records
    SET sync_status = 'failed',
        sync_attempts = sync_attempts + 1,
        last_error = ?
    WHERE scope_key = ? AND record_type = ? AND record_id = ?
  `).run(errorMessage.slice(0, 240), scopeKey, recordType, recordId);
}

export function markLocalRecordConflict(
  scopeKey: string,
  recordType: LocalRecordType,
  recordId: string,
  note: string,
): void {
  const db = getLocalSqliteDb();
  db.prepare(`
    UPDATE local_sync_records
    SET sync_status = 'conflict',
        last_error = ?
    WHERE scope_key = ? AND record_type = ? AND record_id = ?
  `).run(note.slice(0, 240), scopeKey, recordType, recordId);
}

export function softDeleteLocalRecord(
  scopeKey: string,
  recordType: LocalRecordType,
  recordId: string,
): boolean {
  const existing = getLocalRecord(scopeKey, recordType, recordId);
  if (!existing || existing.deleted) return false;
  upsertLocalRecord({
    scopeKey,
    recordType,
    recordId,
    payload: existing.payload,
    version: existing.version + 1,
    updatedAtMs: Date.now(),
    deleted: true,
    syncStatus: 'pending',
  });
  return true;
}

// --- Sync Metadata ---

export function getSyncMeta(scopeKey: string, key: string): string | null {
  const db = getLocalSqliteDb();
  const row = db
    .prepare('SELECT meta_value FROM sync_meta WHERE scope_key = ? AND meta_key = ?')
    .get(scopeKey, key) as { meta_value: string } | undefined;
  return row ? String(row.meta_value) : null;
}

export function setSyncMeta(scopeKey: string, key: string, value: string): void {
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO sync_meta (scope_key, meta_key, meta_value, updated_at_ms)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(scope_key, meta_key) DO UPDATE SET
      meta_value = excluded.meta_value,
      updated_at_ms = excluded.updated_at_ms
  `).run(scopeKey, key, value, Date.now());
}

// --- Local Status Summary ---

export function getLocalSqliteStatus(scopeKey: string): LocalStatusSummary {
  const db = getLocalSqliteDb();
  const dbPath = global._jarvisSqliteState?.dbPath ?? resolveSqliteDbPath();

  const statusRows = db
    .prepare(
      'SELECT sync_status, COUNT(*) AS cnt FROM local_sync_records WHERE scope_key = ? GROUP BY sync_status',
    )
    .all(scopeKey) as Array<{ sync_status: string; cnt: number }>;

  const statusMap: Record<string, number> = {};
  for (const r of statusRows) statusMap[r.sync_status] = Number(r.cnt);

  const typeRows = db
    .prepare(
      'SELECT record_type, COUNT(*) AS cnt FROM local_sync_records WHERE scope_key = ? AND deleted = 0 GROUP BY record_type',
    )
    .all(scopeKey) as Array<{ record_type: string; cnt: number }>;

  const typeMap: Record<string, number> = {};
  for (const r of typeRows) typeMap[r.record_type] = Number(r.cnt);

  const usersRow = db.prepare('SELECT COUNT(*) AS cnt FROM local_users').get() as { cnt: number };
  const attRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM local_attachments_meta WHERE scope_key = ?')
    .get(scopeKey) as { cnt: number };
  const verRow = db.prepare('SELECT version FROM schema_version WHERE id = 1').get() as
    | { version: number }
    | undefined;

  const totalRecords =
    (statusMap.pending ?? 0) +
    (statusMap.synced ?? 0) +
    (statusMap.failed ?? 0) +
    (statusMap.conflict ?? 0);

  const cognitiveRow = db
    .prepare(
      `SELECT payload_json, updated_at_ms FROM local_sync_records
       WHERE scope_key = ? AND record_type = 'cognitive_state' AND deleted = 0
       ORDER BY updated_at_ms DESC LIMIT 1`,
    )
    .get(scopeKey) as { payload_json: string; updated_at_ms: number } | undefined;

  let learningRecordsCount = 0;
  let cognitiveUpdatedAt: string | null = null;
  if (cognitiveRow) {
    cognitiveUpdatedAt = new Date(Number(cognitiveRow.updated_at_ms)).toISOString();
    try {
      const parsed = JSON.parse(String(cognitiveRow.payload_json ?? '{}')) as {
        learningRecords?: unknown[];
        goals?: unknown[];
      };
      if (Array.isArray(parsed.learningRecords)) {
        learningRecordsCount = parsed.learningRecords.length;
      }
    } catch {
      learningRecordsCount = 0;
    }
  }

  return {
    engine: 'sqlite',
    driver: 'node:sqlite',
    dbPath,
    persistent: dbPath !== ':memory:',
    schemaVersion: verRow ? Number(verRow.version) : LOCAL_SQLITE_SCHEMA_VERSION,
    totalRecords,
    pendingCount: statusMap.pending ?? 0,
    failedCount: statusMap.failed ?? 0,
    conflictCount: statusMap.conflict ?? 0,
    syncedCount: statusMap.synced ?? 0,
    usersCount: Number(usersRow?.cnt ?? 0),
    conversationsCount: typeMap.conversation ?? 0,
    messagesCount: typeMap.message ?? 0,
    memoriesCount:
      (typeMap.memory ?? 0) +
      (typeMap.personal_memory ?? 0) +
      (typeMap.knowledge ?? 0) +
      (typeMap.project_memory ?? 0),
    projectsCount: typeMap.project ?? 0,
    preferencesCount: typeMap.preference ?? 0,
    attachmentsCount: Number(attRow?.cnt ?? 0),
    learningRecordsCount,
    cognitiveUpdatedAt,
    lastSuccessfulSyncAt: getSyncMeta(scopeKey, 'last_successful_sync_at'),
    lastSyncError: getSyncMeta(scopeKey, 'last_sync_error'),
  };
}

// --- Safe Backup & Conflict-Safe Restore ---

export function exportLocalBackup(scopeKey: string): LocalBackupBundle {
  const db = getLocalSqliteDb();
  const records = listLocalRecords({ scopeKey, includeDeleted: true }).map((r) => ({
    recordType: r.recordType,
    recordId: r.recordId,
    payload: r.payload,
    version: r.version,
    updatedAtMs: r.updatedAtMs,
    deleted: r.deleted,
  }));
  const knowledgeIndex = db
    .prepare(
      'SELECT record_id AS recordId, title, keywords, updated_at_ms AS updatedAtMs FROM local_knowledge_index WHERE scope_key = ?',
    )
    .all(scopeKey) as Array<{
    recordId: string;
    title: string;
    keywords: string;
    updatedAtMs: number;
  }>;

  return {
    format: 'jarvis-local-backup',
    schemaVersion: LOCAL_SQLITE_SCHEMA_VERSION,
    exportedAtIso: new Date().toISOString(),
    scopeKey,
    records,
    knowledgeIndex,
  };
}

export function restoreLocalBackup(
  scopeKey: string,
  bundle: unknown,
): { imported: number; skippedOlder: number; total: number } {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('Invalid backup file format.');
  }
  const obj = bundle as Partial<LocalBackupBundle>;
  if (obj.format !== 'jarvis-local-backup' || !Array.isArray(obj.records)) {
    throw new Error('Backup file must be a JARVIS local backup JSON export.');
  }

  const allowedTypes = new Set<LocalRecordType>([
    'memory',
    'personal_memory',
    'conversation',
    'message',
    'preference',
    'project',
    'project_task',
    'project_memory',
    'knowledge',
    'emotional_context',
    'emotional_pattern',
    'memory_version',
    'memory_feedback',
    'attachment',
    'cognitive_state',
  ]);

  let imported = 0;
  let skippedOlder = 0;

  for (const item of obj.records) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.recordId !== 'string' ||
      !allowedTypes.has(item.recordType as LocalRecordType) ||
      !item.payload ||
      typeof item.payload !== 'object'
    ) {
      continue;
    }

    const incomingUpdated =
      typeof item.updatedAtMs === 'number' && Number.isFinite(item.updatedAtMs)
        ? item.updatedAtMs
        : Date.now();
    const existing = getLocalRecord(scopeKey, item.recordType as LocalRecordType, item.recordId);
    if (existing && existing.updatedAtMs > incomingUpdated) {
      skippedOlder += 1;
      continue;
    }

    upsertLocalRecord({
      scopeKey,
      recordType: item.recordType as LocalRecordType,
      recordId: item.recordId.slice(0, 160),
      payload: item.payload as Record<string, unknown>,
      version:
        typeof item.version === 'number' && Number.isFinite(item.version) && item.version >= 1
          ? Math.floor(item.version)
          : 1,
      updatedAtMs: incomingUpdated,
      deleted: Boolean(item.deleted),
      syncStatus: 'pending',
    });
    imported += 1;
  }

  return { imported, skippedOlder, total: obj.records.length };
}

export function createAttachmentMetadata(params: {
  scopeKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageRef: string;
  sha256?: string;
  relatedRecordId?: string;
}) {
  const db = getLocalSqliteDb();
  const id = `att-${crypto.randomUUID()}`;
  const now = Date.now();
  db.prepare(`
    INSERT INTO local_attachments_meta (
      scope_key, attachment_id, file_name, mime_type, size_bytes,
      storage_ref, sha256, related_record_id, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.scopeKey,
    id,
    params.fileName.slice(0, 200),
    params.mimeType.slice(0, 120),
    Math.max(0, Math.floor(params.sizeBytes)),
    params.storageRef.slice(0, 500),
    params.sha256 ?? null,
    params.relatedRecordId ?? null,
    now,
    now,
  );
  upsertLocalRecord({
    scopeKey: params.scopeKey,
    recordType: 'attachment',
    recordId: id,
    payload: {
      attachmentId: id,
      fileName: params.fileName.slice(0, 200),
      mimeType: params.mimeType.slice(0, 120),
      sizeBytes: Math.max(0, Math.floor(params.sizeBytes)),
      storageRef: params.storageRef.slice(0, 500),
      sha256: params.sha256 ?? null,
      relatedRecordId: params.relatedRecordId ?? null,
    },
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  return id;
}
