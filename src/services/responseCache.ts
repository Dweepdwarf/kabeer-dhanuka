import crypto from 'node:crypto';
import { getLocalSqliteDb } from '../db/sqliteStore.ts';

export interface CachedResponseEntry {
  cacheKey: string;
  task: string;
  brain: string;
  model: string;
  content: string;
  createdAtMs: number;
  expiresAtMs: number;
  source: 'memory' | 'sqlite';
}

const DEFAULT_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const MAX_MEMORY_ENTRIES = 250;

const memoryCache = new Map<string, CachedResponseEntry>();
let tableReady = false;

function ensureCacheTable(): void {
  if (tableReady) return;
  try {
    const db = getLocalSqliteDb();
    db.exec(`
      CREATE TABLE IF NOT EXISTS response_cache (
        cache_key TEXT PRIMARY KEY,
        task TEXT NOT NULL,
        brain TEXT NOT NULL,
        model TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_response_cache_exp ON response_cache (expires_at_ms);
    `);
    tableReady = true;
  } catch {
    // Allow memory-only fallback if SQLite unavailable
  }
}

export function resetCacheSchemaFlag(): void {
  tableReady = false;
}

export function buildCacheKey(params: {
  message: string;
  task: string;
  brain: string;
  systemPrompt?: string;
}): string {
  const normalized = [
    params.task.trim().toLowerCase(),
    params.brain.trim().toLowerCase(),
    params.message.trim().replace(/\s+/g, ' ').toLowerCase(),
    (params.systemPrompt ?? '').slice(0, 120),
  ].join('|');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function setMemoryEntry(entry: CachedResponseEntry): void {
  if (memoryCache.has(entry.cacheKey)) {
    memoryCache.delete(entry.cacheKey);
  }
  memoryCache.set(entry.cacheKey, entry);
  while (memoryCache.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (!oldestKey) break;
    memoryCache.delete(oldestKey);
  }
}

export function getCachedResponse(cacheKey: string): CachedResponseEntry | null {
  const now = Date.now();

  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAtMs > now) {
      // Refresh LRU position
      memoryCache.delete(cacheKey);
      memoryCache.set(cacheKey, mem);
      return { ...mem, source: 'memory' };
    }
    memoryCache.delete(cacheKey);
  }

  ensureCacheTable();
  try {
    const db = getLocalSqliteDb();
    const row = db
      .prepare(
        'SELECT cache_key, task, brain, model, content, created_at_ms, expires_at_ms FROM response_cache WHERE cache_key = ?',
      )
      .get(cacheKey) as
      | {
          cache_key: string;
          task: string;
          brain: string;
          model: string;
          content: string;
          created_at_ms: number;
          expires_at_ms: number;
        }
      | undefined;
    if (!row) return null;
    if (Number(row.expires_at_ms) <= now) {
      db.prepare('DELETE FROM response_cache WHERE cache_key = ?').run(cacheKey);
      return null;
    }
    const entry: CachedResponseEntry = {
      cacheKey: String(row.cache_key),
      task: String(row.task),
      brain: String(row.brain),
      model: String(row.model),
      content: String(row.content),
      createdAtMs: Number(row.created_at_ms),
      expiresAtMs: Number(row.expires_at_ms),
      source: 'sqlite',
    };
    setMemoryEntry(entry);
    return entry;
  } catch {
    return null;
  }
}

export function setCachedResponse(input: {
  cacheKey: string;
  task: string;
  brain: string;
  model: string;
  content: string;
  ttlMs?: number;
}): void {
  const now = Date.now();
  const ttl = typeof input.ttlMs === 'number' && input.ttlMs > 0 ? input.ttlMs : DEFAULT_TTL_MS;
  const entry: CachedResponseEntry = {
    cacheKey: input.cacheKey,
    task: input.task,
    brain: input.brain,
    model: input.model,
    content: input.content,
    createdAtMs: now,
    expiresAtMs: now + ttl,
    source: 'memory',
  };
  setMemoryEntry(entry);

  ensureCacheTable();
  try {
    const db = getLocalSqliteDb();
    db.prepare(`
      INSERT INTO response_cache (cache_key, task, brain, model, content, created_at_ms, expires_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        model = excluded.model,
        content = excluded.content,
        created_at_ms = excluded.created_at_ms,
        expires_at_ms = excluded.expires_at_ms
    `).run(entry.cacheKey, entry.task, entry.brain, entry.model, entry.content, entry.createdAtMs, entry.expiresAtMs);
  } catch {
    // Non-fatal
  }
}

export function clearResponseCache(): void {
  memoryCache.clear();
  ensureCacheTable();
  try {
    const db = getLocalSqliteDb();
    db.prepare('DELETE FROM response_cache').run();
  } catch {
    // Non-fatal
  }
}

export function clearMemoryResponseCacheOnly(): void {
  memoryCache.clear();
}

export function getResponseCacheStats(): { memoryEntries: number; sqliteEntries: number } {
  ensureCacheTable();
  let sqliteEntries = 0;
  try {
    const db = getLocalSqliteDb();
    const row = db
      .prepare('SELECT COUNT(*) AS cnt FROM response_cache WHERE expires_at_ms > ?')
      .get(Date.now()) as { cnt: number } | undefined;
    sqliteEntries = Number(row?.cnt ?? 0);
  } catch {
    sqliteEntries = 0;
  }
  return { memoryEntries: memoryCache.size, sqliteEntries };
}
