/**
 * JARVIS Phase 3 — Local SQLite Mirror Store (write-first cache).
 *
 * Mirrors the Neon Postgres + pgvector schema (`003_phase3_memory_pgvector.sql`):
 *   p3_users, p3_devices, p3_conversations, p3_messages, p3_memories,
 *   p3_embeddings, p3_settings, p3_sync_log, p3_audit_log
 *
 * Every query is parameterized. Deletes propagate as tombstones so multi-device
 * sync removes records everywhere.
 */

import crypto from 'node:crypto';
import { getLocalSqliteDb } from './sqliteStore.ts';

export type MemoryType = 'fact' | 'preference' | 'contact' | 'episode' | 'task';
export type MemoryLayer = 'short_term' | 'long_term' | 'episodic' | 'task';
export type PrivacyLevel = 'public' | 'personal' | 'private';
export type VectorClock = Record<string, number>;
export type FieldTimestamps = Record<string, number>;

export interface P3User {
  id: string;
  email: string;
  displayName: string;
  privateMode: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface P3Device {
  deviceId: string;
  userId: string;
  name: string;
  platform: string;
  vaultKeyFingerprint: string | null;
  revoked: boolean;
  revokedAtMs: number | null;
  lastSeenAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface P3Conversation {
  id: string;
  userId: string;
  title: string;
  rollingSummary: string;
  summaryTurnCount: number;
  privacyLevel: PrivacyLevel;
  vectorClock: VectorClock;
  tombstone: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface P3Message {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  brainId: string | null;
  privacyLevel: PrivacyLevel;
  tokenEstimate: number;
  vectorClock: VectorClock;
  tombstone: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface P3Memory {
  id: string;
  userId: string;
  memoryType: MemoryType;
  layer: MemoryLayer;
  content: string;
  summary: string;
  tags: string[];
  importance: number;
  sourceConversationId: string | null;
  privacyLevel: PrivacyLevel;
  deviceId: string;
  vectorClock: VectorClock;
  fieldTimestamps: FieldTimestamps;
  tombstone: boolean;
  lastMentionedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface P3Embedding {
  memoryId: string;
  userId: string;
  modelName: string;
  dimensions: number;
  vector: number[];
  updatedAtMs: number;
}

export interface P3SyncLogEntry {
  id: number;
  userId: string;
  deviceId: string;
  direction: 'push' | 'pull' | 'merge' | 'wipe' | 'revoke';
  tableName: string;
  recordId: string | null;
  outcome: string;
  conflictsResolved: number;
  detail: string | null;
  createdAtMs: number;
}

export interface P3AuditLogEntry {
  id: number;
  userId: string;
  deviceId: string;
  eventType: string;
  privacyLevel: PrivacyLevel;
  destination: string | null;
  blocked: boolean;
  detail: string | null;
  createdAtMs: number;
}

export const MEMORY_MERGEABLE_FIELDS = [
  'memoryType',
  'layer',
  'content',
  'summary',
  'tags',
  'importance',
  'privacyLevel',
  'tombstone',
] as const;

let schemaReadyForDb: object | null = null;

export function ensurePhase3Schema(): void {
  const db = getLocalSqliteDb();
  if (schemaReadyForDb === db) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS p3_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      private_mode INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS p3_devices (
      device_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'desktop',
      vault_key_fingerprint TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      revoked_at_ms INTEGER,
      last_seen_at_ms INTEGER NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_devices_user ON p3_devices (user_id, revoked);

    CREATE TABLE IF NOT EXISTS p3_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'Jarvis Conversation',
      rolling_summary TEXT NOT NULL DEFAULT '',
      summary_turn_count INTEGER NOT NULL DEFAULT 0,
      privacy_level TEXT NOT NULL DEFAULT 'personal',
      vector_clock_json TEXT NOT NULL DEFAULT '{}',
      tombstone INTEGER NOT NULL DEFAULT 0,
      dirty INTEGER NOT NULL DEFAULT 1,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_conv_user ON p3_conversations (user_id, updated_at_ms DESC);

    CREATE TABLE IF NOT EXISTS p3_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      brain_id TEXT,
      privacy_level TEXT NOT NULL DEFAULT 'personal',
      token_estimate INTEGER NOT NULL DEFAULT 0,
      vector_clock_json TEXT NOT NULL DEFAULT '{}',
      tombstone INTEGER NOT NULL DEFAULT 0,
      dirty INTEGER NOT NULL DEFAULT 1,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_msg_conv ON p3_messages (conversation_id, created_at_ms ASC);

    CREATE TABLE IF NOT EXISTS p3_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      memory_type TEXT NOT NULL CHECK (memory_type IN ('fact', 'preference', 'contact', 'episode', 'task')),
      layer TEXT NOT NULL DEFAULT 'long_term' CHECK (layer IN ('short_term', 'long_term', 'episodic', 'task')),
      content TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      importance REAL NOT NULL DEFAULT 0.6,
      source_conversation_id TEXT,
      privacy_level TEXT NOT NULL DEFAULT 'personal' CHECK (privacy_level IN ('public', 'personal', 'private')),
      device_id TEXT NOT NULL DEFAULT 'local-primary',
      vector_clock_json TEXT NOT NULL DEFAULT '{}',
      field_timestamps_json TEXT NOT NULL DEFAULT '{}',
      tombstone INTEGER NOT NULL DEFAULT 0,
      dirty INTEGER NOT NULL DEFAULT 1,
      last_mentioned_at_ms INTEGER NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_mem_user ON p3_memories (user_id, tombstone, updated_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_mem_mentioned ON p3_memories (user_id, tombstone, last_mentioned_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_mem_dirty ON p3_memories (user_id, dirty);

    CREATE TABLE IF NOT EXISTS p3_embeddings (
      memory_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      model_name TEXT NOT NULL DEFAULT 'local-hash-ngram-384',
      dimensions INTEGER NOT NULL DEFAULT 384,
      vector_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_emb_user ON p3_embeddings (user_id);

    CREATE TABLE IF NOT EXISTS p3_settings (
      user_id TEXT NOT NULL,
      setting_key TEXT NOT NULL,
      setting_value_json TEXT NOT NULL DEFAULT '{}',
      device_id TEXT NOT NULL DEFAULT 'local-primary',
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (user_id, setting_key)
    );

    CREATE TABLE IF NOT EXISTS p3_sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      table_name TEXT NOT NULL,
      record_id TEXT,
      outcome TEXT NOT NULL,
      conflicts_resolved INTEGER NOT NULL DEFAULT 0,
      detail TEXT,
      created_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_synclog_user ON p3_sync_log (user_id, created_at_ms DESC);

    CREATE TABLE IF NOT EXISTS p3_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      device_id TEXT NOT NULL DEFAULT 'local-primary',
      event_type TEXT NOT NULL,
      privacy_level TEXT NOT NULL DEFAULT 'personal',
      destination TEXT,
      blocked INTEGER NOT NULL DEFAULT 0,
      detail TEXT,
      created_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_p3_sqlite_audit_user ON p3_audit_log (user_id, created_at_ms DESC);
  `);

  schemaReadyForDb = db;
}

export function resetPhase3SchemaMemo(): void {
  schemaReadyForDb = null;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    if (typeof raw !== 'string') return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function incrementVectorClock(clock: VectorClock, deviceId: string): VectorClock {
  return { ...clock, [deviceId]: (clock[deviceId] ?? 0) + 1 };
}

export function mergeVectorClocks(a: VectorClock, b: VectorClock): VectorClock {
  const merged: VectorClock = { ...a };
  for (const [k, v] of Object.entries(b)) {
    merged[k] = Math.max(merged[k] ?? 0, v);
  }
  return merged;
}

// --- Users ---

export function ensureP3User(userId: string, email = '', displayName = ''): P3User {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM p3_users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!existing) {
    db.prepare(
      'INSERT INTO p3_users (id, email, display_name, private_mode, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 0, ?, ?)',
    ).run(userId, email, displayName || 'Owner', now, now);
  }
  const row = db.prepare('SELECT * FROM p3_users WHERE id = ?').get(userId) as Record<string, unknown>;
  return {
    id: String(row.id),
    email: String(row.email ?? ''),
    displayName: String(row.display_name ?? ''),
    privateMode: Boolean(row.private_mode),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function setP3PrivateMode(userId: string, enabled: boolean): P3User {
  ensureP3User(userId);
  const db = getLocalSqliteDb();
  db.prepare('UPDATE p3_users SET private_mode = ?, updated_at_ms = ? WHERE id = ?').run(
    enabled ? 1 : 0,
    Date.now(),
    userId,
  );
  return ensureP3User(userId);
}

export function getP3PrivateMode(userId: string): boolean {
  return ensureP3User(userId).privateMode;
}

// --- Devices ---

export function upsertP3Device(input: {
  deviceId: string;
  userId: string;
  name: string;
  platform?: string;
  vaultKeyFingerprint?: string | null;
}): P3Device {
  ensureP3User(input.userId);
  const db = getLocalSqliteDb();
  const now = Date.now();
  db.prepare(`
    INSERT INTO p3_devices (
      device_id, user_id, name, platform, vault_key_fingerprint,
      revoked, revoked_at_ms, last_seen_at_ms, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      name = excluded.name,
      platform = excluded.platform,
      vault_key_fingerprint = COALESCE(excluded.vault_key_fingerprint, p3_devices.vault_key_fingerprint),
      last_seen_at_ms = excluded.last_seen_at_ms,
      updated_at_ms = excluded.updated_at_ms
  `).run(
    input.deviceId,
    input.userId,
    input.name.slice(0, 120),
    (input.platform ?? process.platform).slice(0, 40),
    input.vaultKeyFingerprint ?? null,
    now,
    now,
    now,
  );
  const row = db.prepare('SELECT * FROM p3_devices WHERE device_id = ?').get(input.deviceId) as Record<string, unknown>;
  return mapDeviceRow(row);
}

function mapDeviceRow(row: Record<string, unknown>): P3Device {
  return {
    deviceId: String(row.device_id),
    userId: String(row.user_id),
    name: String(row.name),
    platform: String(row.platform),
    vaultKeyFingerprint: row.vault_key_fingerprint == null ? null : String(row.vault_key_fingerprint),
    revoked: Boolean(row.revoked),
    revokedAtMs: row.revoked_at_ms == null ? null : Number(row.revoked_at_ms),
    lastSeenAtMs: Number(row.last_seen_at_ms),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function listP3Devices(userId: string): P3Device[] {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const rows = db
    .prepare('SELECT * FROM p3_devices WHERE user_id = ? ORDER BY revoked ASC, last_seen_at_ms DESC')
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map(mapDeviceRow);
}

export function markP3DeviceRevoked(
  userId: string,
  deviceId: string,
  newVaultKeyFingerprint?: string | null,
): P3Device | null {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const now = Date.now();
  const res = db
    .prepare(
      'UPDATE p3_devices SET revoked = 1, revoked_at_ms = ?, updated_at_ms = ? WHERE user_id = ? AND device_id = ?',
    )
    .run(now, now, userId, deviceId);
  if (Number(res.changes ?? 0) === 0) return null;
  if (newVaultKeyFingerprint) {
    db.prepare(
      'UPDATE p3_devices SET vault_key_fingerprint = ?, updated_at_ms = ? WHERE user_id = ? AND revoked = 0',
    ).run(newVaultKeyFingerprint, now, userId);
  }
  const row = db
    .prepare('SELECT * FROM p3_devices WHERE user_id = ? AND device_id = ?')
    .get(userId, deviceId) as Record<string, unknown> | undefined;
  return row ? mapDeviceRow(row) : null;
}

// --- Conversations & Messages ---

function mapConversationRow(row: Record<string, unknown>): P3Conversation {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    rollingSummary: String(row.rolling_summary ?? ''),
    summaryTurnCount: Number(row.summary_turn_count ?? 0),
    privacyLevel: String(row.privacy_level ?? 'personal') as PrivacyLevel,
    vectorClock: safeJsonParse<VectorClock>(row.vector_clock_json, {}),
    tombstone: Boolean(row.tombstone),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function ensureP3Conversation(userId: string, conversationId: string, title = 'Jarvis Conversation'): P3Conversation {
  ensureP3User(userId);
  const db = getLocalSqliteDb();
  const existing = db
    .prepare('SELECT * FROM p3_conversations WHERE id = ? AND user_id = ?')
    .get(conversationId, userId) as Record<string, unknown> | undefined;
  if (existing) return mapConversationRow(existing);
  const now = Date.now();
  db.prepare(`
    INSERT INTO p3_conversations (
      id, user_id, title, rolling_summary, summary_turn_count,
      privacy_level, vector_clock_json, tombstone, dirty, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, '', 0, 'personal', '{}', 0, 1, ?, ?)
  `).run(conversationId, userId, title.slice(0, 120), now, now);
  const row = db.prepare('SELECT * FROM p3_conversations WHERE id = ?').get(conversationId) as Record<string, unknown>;
  return mapConversationRow(row);
}

export function updateP3ConversationSummary(
  userId: string,
  conversationId: string,
  rollingSummary: string,
  summaryTurnCount: number,
  deviceId = 'local-primary',
): P3Conversation {
  const conv = ensureP3Conversation(userId, conversationId);
  const db = getLocalSqliteDb();
  const nextClock = incrementVectorClock(conv.vectorClock, deviceId);
  db.prepare(`
    UPDATE p3_conversations
    SET rolling_summary = ?, summary_turn_count = ?, vector_clock_json = ?, dirty = 1, updated_at_ms = ?
    WHERE id = ? AND user_id = ?
  `).run(rollingSummary, summaryTurnCount, JSON.stringify(nextClock), Date.now(), conversationId, userId);
  const row = db.prepare('SELECT * FROM p3_conversations WHERE id = ?').get(conversationId) as Record<string, unknown>;
  return mapConversationRow(row);
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function appendP3Message(input: {
  id?: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  brainId?: string | null;
  privacyLevel?: PrivacyLevel;
  deviceId?: string;
  createdAtMs?: number;
}): P3Message {
  ensureP3Conversation(input.userId, input.conversationId);
  const db = getLocalSqliteDb();
  const id = input.id ?? `msg-${crypto.randomUUID()}`;
  const now = input.createdAtMs ?? Date.now();
  const tokenEstimate = estimateTokens(input.content);
  const clock: VectorClock = { [input.deviceId ?? 'local-primary']: 1 };
  db.prepare(`
    INSERT INTO p3_messages (
      id, conversation_id, user_id, role, content, brain_id, privacy_level,
      token_estimate, vector_clock_json, tombstone, dirty, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
  `).run(
    id,
    input.conversationId,
    input.userId,
    input.role,
    input.content,
    input.brainId ?? null,
    input.privacyLevel ?? 'personal',
    tokenEstimate,
    JSON.stringify(clock),
    now,
    now,
  );
  return {
    id,
    conversationId: input.conversationId,
    userId: input.userId,
    role: input.role,
    content: input.content,
    brainId: input.brainId ?? null,
    privacyLevel: input.privacyLevel ?? 'personal',
    tokenEstimate,
    vectorClock: clock,
    tombstone: false,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export function listP3Messages(userId: string, conversationId: string, limit = 40): P3Message[] {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT * FROM p3_messages
         WHERE user_id = ? AND conversation_id = ? AND tombstone = 0
         ORDER BY created_at_ms DESC
         LIMIT ?
       ) ORDER BY created_at_ms ASC`,
    )
    .all(userId, conversationId, Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    conversationId: String(row.conversation_id),
    userId: String(row.user_id),
    role: String(row.role) as 'user' | 'assistant' | 'system',
    content: String(row.content),
    brainId: row.brain_id == null ? null : String(row.brain_id),
    privacyLevel: String(row.privacy_level ?? 'personal') as PrivacyLevel,
    tokenEstimate: Number(row.token_estimate ?? 0),
    vectorClock: safeJsonParse<VectorClock>(row.vector_clock_json, {}),
    tombstone: Boolean(row.tombstone),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  }));
}

// --- Memories ---

function mapMemoryRow(row: Record<string, unknown>): P3Memory {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    memoryType: String(row.memory_type) as MemoryType,
    layer: String(row.layer ?? 'long_term') as MemoryLayer,
    content: String(row.content),
    summary: String(row.summary ?? ''),
    tags: safeJsonParse<string[]>(row.tags_json, []),
    importance: Number(row.importance ?? 0.6),
    sourceConversationId: row.source_conversation_id == null ? null : String(row.source_conversation_id),
    privacyLevel: String(row.privacy_level ?? 'personal') as PrivacyLevel,
    deviceId: String(row.device_id ?? 'local-primary'),
    vectorClock: safeJsonParse<VectorClock>(row.vector_clock_json, {}),
    fieldTimestamps: safeJsonParse<FieldTimestamps>(row.field_timestamps_json, {}),
    tombstone: Boolean(row.tombstone),
    lastMentionedAtMs: Number(row.last_mentioned_at_ms),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function createP3Memory(input: {
  id?: string;
  userId: string;
  memoryType: MemoryType;
  layer?: MemoryLayer;
  content: string;
  summary?: string;
  tags?: string[];
  importance?: number;
  sourceConversationId?: string | null;
  privacyLevel?: PrivacyLevel;
  deviceId?: string;
  nowMs?: number;
}): P3Memory {
  ensureP3User(input.userId);
  const db = getLocalSqliteDb();
  const id = input.id ?? `mem-${crypto.randomUUID()}`;
  const now = input.nowMs ?? Date.now();
  const deviceId = input.deviceId ?? 'local-primary';
  const layer =
    input.layer ??
    (input.memoryType === 'episode' ? 'episodic' : input.memoryType === 'task' ? 'task' : 'long_term');
  const summary = (input.summary ?? input.content).slice(0, 220);
  const tags = Array.isArray(input.tags) ? input.tags.map((t) => String(t).slice(0, 40)).slice(0, 12) : [];
  const importance = Math.max(0.1, Math.min(1, Number(input.importance ?? 0.65)));
  const privacyLevel = input.privacyLevel ?? 'personal';
  const vectorClock: VectorClock = { [deviceId]: 1 };
  const fieldTimestamps: FieldTimestamps = {
    memoryType: now,
    layer: now,
    content: now,
    summary: now,
    tags: now,
    importance: now,
    privacyLevel: now,
    tombstone: now,
  };

  db.prepare(`
    INSERT INTO p3_memories (
      id, user_id, memory_type, layer, content, summary, tags_json, importance,
      source_conversation_id, privacy_level, device_id, vector_clock_json,
      field_timestamps_json, tombstone, dirty, last_mentioned_at_ms, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)
  `).run(
    id,
    input.userId,
    input.memoryType,
    layer,
    input.content.trim(),
    summary,
    JSON.stringify(tags),
    importance,
    input.sourceConversationId ?? null,
    privacyLevel,
    deviceId,
    JSON.stringify(vectorClock),
    JSON.stringify(fieldTimestamps),
    now,
    now,
    now,
  );

  const row = db.prepare('SELECT * FROM p3_memories WHERE id = ?').get(id) as Record<string, unknown>;
  return mapMemoryRow(row);
}

export function getP3Memory(userId: string, memoryId: string, includeTombstoned = false): P3Memory | null {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const row = db
    .prepare(
      includeTombstoned
        ? 'SELECT * FROM p3_memories WHERE id = ? AND user_id = ?'
        : 'SELECT * FROM p3_memories WHERE id = ? AND user_id = ? AND tombstone = 0',
    )
    .get(memoryId, userId) as Record<string, unknown> | undefined;
  return row ? mapMemoryRow(row) : null;
}

export function listP3Memories(params: {
  userId: string;
  memoryType?: MemoryType;
  layer?: MemoryLayer;
  query?: string;
  includeTombstoned?: boolean;
  dirtyOnly?: boolean;
  limit?: number;
}): P3Memory[] {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const where: string[] = ['user_id = ?'];
  const values: Array<string | number> = [params.userId];
  if (!params.includeTombstoned) where.push('tombstone = 0');
  if (params.dirtyOnly) where.push('dirty = 1');
  if (params.memoryType) {
    where.push('memory_type = ?');
    values.push(params.memoryType);
  }
  if (params.layer) {
    where.push('layer = ?');
    values.push(params.layer);
  }
  if (params.query && params.query.trim()) {
    where.push('(content LIKE ? OR summary LIKE ? OR tags_json LIKE ?)');
    const like = `%${params.query.trim()}%`;
    values.push(like, like, like);
  }
  const limit = Math.max(1, Math.min(2000, params.limit ?? 300));
  values.push(limit);
  const rows = db
    .prepare(`SELECT * FROM p3_memories WHERE ${where.join(' AND ')} ORDER BY updated_at_ms DESC LIMIT ?`)
    .all(...values) as Array<Record<string, unknown>>;
  return rows.map(mapMemoryRow);
}

export function updateP3Memory(
  userId: string,
  memoryId: string,
  patch: {
    memoryType?: MemoryType;
    layer?: MemoryLayer;
    content?: string;
    summary?: string;
    tags?: string[];
    importance?: number;
    privacyLevel?: PrivacyLevel;
  },
  deviceId = 'local-primary',
  nowMs = Date.now(),
): P3Memory | null {
  const existing = getP3Memory(userId, memoryId, true);
  if (!existing) return null;

  const nextFieldTs: FieldTimestamps = { ...existing.fieldTimestamps };
  const next: P3Memory = { ...existing };

  if (patch.memoryType !== undefined) {
    next.memoryType = patch.memoryType;
    nextFieldTs.memoryType = nowMs;
  }
  if (patch.layer !== undefined) {
    next.layer = patch.layer;
    nextFieldTs.layer = nowMs;
  }
  if (patch.content !== undefined) {
    next.content = patch.content.trim();
    nextFieldTs.content = nowMs;
    if (patch.summary === undefined) {
      next.summary = next.content.slice(0, 220);
      nextFieldTs.summary = nowMs;
    }
  }
  if (patch.summary !== undefined) {
    next.summary = patch.summary.slice(0, 220);
    nextFieldTs.summary = nowMs;
  }
  if (patch.tags !== undefined) {
    next.tags = patch.tags.map((t) => String(t).slice(0, 40)).slice(0, 12);
    nextFieldTs.tags = nowMs;
  }
  if (patch.importance !== undefined) {
    next.importance = Math.max(0.1, Math.min(1, Number(patch.importance)));
    nextFieldTs.importance = nowMs;
  }
  if (patch.privacyLevel !== undefined) {
    next.privacyLevel = patch.privacyLevel;
    nextFieldTs.privacyLevel = nowMs;
  }

  const nextClock = incrementVectorClock(existing.vectorClock, deviceId);
  const db = getLocalSqliteDb();
  db.prepare(`
    UPDATE p3_memories
    SET memory_type = ?, layer = ?, content = ?, summary = ?, tags_json = ?,
        importance = ?, privacy_level = ?, device_id = ?, vector_clock_json = ?,
        field_timestamps_json = ?, dirty = 1, last_mentioned_at_ms = ?, updated_at_ms = ?
    WHERE id = ? AND user_id = ?
  `).run(
    next.memoryType,
    next.layer,
    next.content,
    next.summary,
    JSON.stringify(next.tags),
    next.importance,
    next.privacyLevel,
    deviceId,
    JSON.stringify(nextClock),
    JSON.stringify(nextFieldTs),
    nowMs,
    nowMs,
    memoryId,
    userId,
  );

  return getP3Memory(userId, memoryId, true);
}

export function touchP3MemoryMention(userId: string, memoryId: string): void {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  db.prepare('UPDATE p3_memories SET last_mentioned_at_ms = ? WHERE id = ? AND user_id = ?').run(
    Date.now(),
    memoryId,
    userId,
  );
}

export function tombstoneP3Memory(
  userId: string,
  memoryId: string,
  deviceId = 'local-primary',
  nowMs = Date.now(),
): P3Memory | null {
  const existing = getP3Memory(userId, memoryId, true);
  if (!existing) return null;
  const nextClock = incrementVectorClock(existing.vectorClock, deviceId);
  const nextFieldTs: FieldTimestamps = { ...existing.fieldTimestamps, tombstone: nowMs };
  const db = getLocalSqliteDb();
  db.prepare(`
    UPDATE p3_memories
    SET tombstone = 1, device_id = ?, vector_clock_json = ?, field_timestamps_json = ?,
        dirty = 1, updated_at_ms = ?
    WHERE id = ? AND user_id = ?
  `).run(deviceId, JSON.stringify(nextClock), JSON.stringify(nextFieldTs), nowMs, memoryId, userId);
  db.prepare('DELETE FROM p3_embeddings WHERE memory_id = ? AND user_id = ?').run(memoryId, userId);
  return getP3Memory(userId, memoryId, true);
}

export function getLastMentionedP3Memory(userId: string): P3Memory | null {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const row = db
    .prepare(
      'SELECT * FROM p3_memories WHERE user_id = ? AND tombstone = 0 ORDER BY last_mentioned_at_ms DESC, updated_at_ms DESC LIMIT 1',
    )
    .get(userId) as Record<string, unknown> | undefined;
  return row ? mapMemoryRow(row) : null;
}

export function saveMergedP3Memory(memory: P3Memory, dirty: boolean): void {
  ensureP3User(memory.userId);
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO p3_memories (
      id, user_id, memory_type, layer, content, summary, tags_json, importance,
      source_conversation_id, privacy_level, device_id, vector_clock_json,
      field_timestamps_json, tombstone, dirty, last_mentioned_at_ms, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      memory_type = excluded.memory_type,
      layer = excluded.layer,
      content = excluded.content,
      summary = excluded.summary,
      tags_json = excluded.tags_json,
      importance = excluded.importance,
      privacy_level = excluded.privacy_level,
      device_id = excluded.device_id,
      vector_clock_json = excluded.vector_clock_json,
      field_timestamps_json = excluded.field_timestamps_json,
      tombstone = excluded.tombstone,
      dirty = excluded.dirty,
      last_mentioned_at_ms = excluded.last_mentioned_at_ms,
      updated_at_ms = excluded.updated_at_ms
  `).run(
    memory.id,
    memory.userId,
    memory.memoryType,
    memory.layer,
    memory.content,
    memory.summary,
    JSON.stringify(memory.tags),
    memory.importance,
    memory.sourceConversationId,
    memory.privacyLevel,
    memory.deviceId,
    JSON.stringify(memory.vectorClock),
    JSON.stringify(memory.fieldTimestamps),
    memory.tombstone ? 1 : 0,
    dirty ? 1 : 0,
    memory.lastMentionedAtMs,
    memory.createdAtMs,
    memory.updatedAtMs,
  );
  if (memory.tombstone) {
    db.prepare('DELETE FROM p3_embeddings WHERE memory_id = ? AND user_id = ?').run(memory.id, memory.userId);
  }
}

export function markP3MemoryClean(userId: string, memoryId: string): void {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  db.prepare('UPDATE p3_memories SET dirty = 0 WHERE id = ? AND user_id = ?').run(memoryId, userId);
}

// --- Embeddings ---

export function upsertP3Embedding(input: {
  memoryId: string;
  userId: string;
  modelName: string;
  vector: number[];
}): void {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO p3_embeddings (memory_id, user_id, model_name, dimensions, vector_json, updated_at_ms)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(memory_id) DO UPDATE SET
      model_name = excluded.model_name,
      dimensions = excluded.dimensions,
      vector_json = excluded.vector_json,
      updated_at_ms = excluded.updated_at_ms
  `).run(
    input.memoryId,
    input.userId,
    input.modelName,
    input.vector.length,
    JSON.stringify(input.vector),
    Date.now(),
  );
}

export function listP3Embeddings(userId: string): P3Embedding[] {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const rows = db
    .prepare(
      `SELECT e.* FROM p3_embeddings e
       INNER JOIN p3_memories m ON m.id = e.memory_id AND m.tombstone = 0
       WHERE e.user_id = ?`,
    )
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    memoryId: String(row.memory_id),
    userId: String(row.user_id),
    modelName: String(row.model_name),
    dimensions: Number(row.dimensions),
    vector: safeJsonParse<number[]>(row.vector_json, []),
    updatedAtMs: Number(row.updated_at_ms),
  }));
}

// --- Settings ---

export function getP3Setting<T>(userId: string, key: string, fallback: T): T {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const row = db
    .prepare('SELECT setting_value_json FROM p3_settings WHERE user_id = ? AND setting_key = ?')
    .get(userId, key) as { setting_value_json: string } | undefined;
  return row ? safeJsonParse<T>(row.setting_value_json, fallback) : fallback;
}

export function setP3Setting(userId: string, key: string, value: unknown, deviceId = 'local-primary'): void {
  ensureP3User(userId);
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO p3_settings (user_id, setting_key, setting_value_json, device_id, updated_at_ms)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, setting_key) DO UPDATE SET
      setting_value_json = excluded.setting_value_json,
      device_id = excluded.device_id,
      updated_at_ms = excluded.updated_at_ms
  `).run(userId, key, JSON.stringify(value), deviceId, Date.now());
}

// --- Sync Log & Audit Log ---

export function appendP3SyncLog(input: {
  userId: string;
  deviceId: string;
  direction: 'push' | 'pull' | 'merge' | 'wipe' | 'revoke';
  tableName: string;
  recordId?: string | null;
  outcome: string;
  conflictsResolved?: number;
  detail?: string | null;
}): void {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO p3_sync_log (user_id, device_id, direction, table_name, record_id, outcome, conflicts_resolved, detail, created_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.userId,
    input.deviceId,
    input.direction,
    input.tableName,
    input.recordId ?? null,
    input.outcome,
    input.conflictsResolved ?? 0,
    input.detail ? input.detail.slice(0, 400) : null,
    Date.now(),
  );
}

export function listP3SyncLog(userId: string, limit = 50): P3SyncLogEntry[] {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const rows = db
    .prepare('SELECT * FROM p3_sync_log WHERE user_id = ? ORDER BY created_at_ms DESC LIMIT ?')
    .all(userId, Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    deviceId: String(row.device_id),
    direction: String(row.direction) as P3SyncLogEntry['direction'],
    tableName: String(row.table_name),
    recordId: row.record_id == null ? null : String(row.record_id),
    outcome: String(row.outcome),
    conflictsResolved: Number(row.conflicts_resolved ?? 0),
    detail: row.detail == null ? null : String(row.detail),
    createdAtMs: Number(row.created_at_ms),
  }));
}

export function appendP3AuditLog(input: {
  userId: string;
  deviceId?: string;
  eventType: string;
  privacyLevel?: PrivacyLevel;
  destination?: string | null;
  blocked?: boolean;
  detail?: string | null;
}): void {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO p3_audit_log (user_id, device_id, event_type, privacy_level, destination, blocked, detail, created_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.userId,
    input.deviceId ?? 'local-primary',
    input.eventType.slice(0, 80),
    input.privacyLevel ?? 'personal',
    input.destination ? input.destination.slice(0, 120) : null,
    input.blocked ? 1 : 0,
    input.detail ? input.detail.slice(0, 400) : null,
    Date.now(),
  );
}

export function listP3AuditLog(userId: string, limit = 80): P3AuditLogEntry[] {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const rows = db
    .prepare('SELECT * FROM p3_audit_log WHERE user_id = ? ORDER BY created_at_ms DESC LIMIT ?')
    .all(userId, Math.max(1, Math.min(250, limit))) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    deviceId: String(row.device_id),
    eventType: String(row.event_type),
    privacyLevel: String(row.privacy_level ?? 'personal') as PrivacyLevel,
    destination: row.destination == null ? null : String(row.destination),
    blocked: Boolean(row.blocked),
    detail: row.detail == null ? null : String(row.detail),
    createdAtMs: Number(row.created_at_ms),
  }));
}

// --- Export & Wipe ---

export function exportP3UserData(userId: string) {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  return {
    format: 'jarvis-phase3-export',
    exportedAtIso: new Date().toISOString(),
    userId,
    user: ensureP3User(userId),
    devices: listP3Devices(userId),
    conversations: (
      db.prepare('SELECT * FROM p3_conversations WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>
    ).map(mapConversationRow),
    messages: (
      db.prepare('SELECT * FROM p3_messages WHERE user_id = ? ORDER BY created_at_ms ASC').all(userId) as Array<
        Record<string, unknown>
      >
    ).map((r) => ({
      id: String(r.id),
      conversationId: String(r.conversation_id),
      role: String(r.role),
      content: String(r.content),
      privacyLevel: String(r.privacy_level),
      createdAtMs: Number(r.created_at_ms),
      tombstone: Boolean(r.tombstone),
    })),
    memories: listP3Memories({ userId, includeTombstoned: true, limit: 2000 }),
    embeddingsCount: listP3Embeddings(userId).length,
    syncLog: listP3SyncLog(userId, 200),
    auditLog: listP3AuditLog(userId, 200),
  };
}

export function wipeP3UserData(userId: string, deviceId = 'local-primary'): {
  memoriesDeleted: number;
  embeddingsDeleted: number;
  messagesDeleted: number;
  conversationsDeleted: number;
} {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const embRes = db.prepare('DELETE FROM p3_embeddings WHERE user_id = ?').run(userId);
  const memRes = db.prepare('DELETE FROM p3_memories WHERE user_id = ?').run(userId);
  const msgRes = db.prepare('DELETE FROM p3_messages WHERE user_id = ?').run(userId);
  const convRes = db.prepare('DELETE FROM p3_conversations WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM p3_settings WHERE user_id = ?').run(userId);

  appendP3SyncLog({
    userId,
    deviceId,
    direction: 'wipe',
    tableName: 'all',
    outcome: 'ok',
    detail: `Wiped ${Number(memRes.changes ?? 0)} memories, ${Number(msgRes.changes ?? 0)} messages`,
  });
  appendP3AuditLog({
    userId,
    deviceId,
    eventType: 'wipe_everything',
    privacyLevel: 'private',
    destination: 'local_sqlite',
    blocked: false,
    detail: `Deleted ${Number(memRes.changes ?? 0)} memories, ${Number(convRes.changes ?? 0)} conversations`,
  });

  return {
    memoriesDeleted: Number(memRes.changes ?? 0),
    embeddingsDeleted: Number(embRes.changes ?? 0),
    messagesDeleted: Number(msgRes.changes ?? 0),
    conversationsDeleted: Number(convRes.changes ?? 0),
  };
}

export function getP3Counts(userId: string): {
  activeMemories: number;
  tombstonedMemories: number;
  dirtyMemories: number;
  embeddings: number;
  conversations: number;
  messages: number;
  devices: number;
} {
  ensurePhase3Schema();
  const db = getLocalSqliteDb();
  const count = (sql: string, ...args: Array<string | number>) =>
    Number((db.prepare(sql).get(...args) as { cnt: number } | undefined)?.cnt ?? 0);
  return {
    activeMemories: count('SELECT COUNT(*) AS cnt FROM p3_memories WHERE user_id = ? AND tombstone = 0', userId),
    tombstonedMemories: count('SELECT COUNT(*) AS cnt FROM p3_memories WHERE user_id = ? AND tombstone = 1', userId),
    dirtyMemories: count('SELECT COUNT(*) AS cnt FROM p3_memories WHERE user_id = ? AND dirty = 1', userId),
    embeddings: count('SELECT COUNT(*) AS cnt FROM p3_embeddings WHERE user_id = ?', userId),
    conversations: count('SELECT COUNT(*) AS cnt FROM p3_conversations WHERE user_id = ? AND tombstone = 0', userId),
    messages: count('SELECT COUNT(*) AS cnt FROM p3_messages WHERE user_id = ? AND tombstone = 0', userId),
    devices: count('SELECT COUNT(*) AS cnt FROM p3_devices WHERE user_id = ? AND revoked = 0', userId),
  };
}
