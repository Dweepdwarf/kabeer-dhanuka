import crypto from 'node:crypto';
import { getLocalSqliteDb } from '../db/sqliteStore.ts';

export interface LatencyRecord {
  id: string;
  timestamp: string;
  task: string;
  brain: string;
  model: string;
  routeMs: number;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  fastPath: boolean;
  fallbackUsed: boolean;
  error: string | null;
}

export interface LatencySummary {
  totalRequests: number;
  avgRouteMs: number;
  avgFirstTokenMs: number;
  avgTotalMs: number;
  p95FirstTokenMs: number;
  slowestStage: 'route' | 'first_token' | 'generation' | 'none';
  slowestStageAvgMs: number;
  cacheHitRate: number;
  fastPathCount: number;
  errorCount: number;
  recent: LatencyRecord[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: 'route' | 'stream' | 'discovery' | 'vault' | 'cache' | 'safety';
  message: string;
  meta: Record<string, string | number | boolean | null>;
}

const MAX_IN_MEMORY_LATENCY = 200;
const MAX_IN_MEMORY_LOGS = 250;

const SECRET_REDACTION_PATTERNS = [
  /sk-or-v1-[a-zA-Z0-9_-]{8,}/g,
  /sk-[a-zA-Z0-9_-]{12,}/g,
  /postgres(?:ql)?:\/\/[^\s"']+/gi,
  /Bearer\s+[a-zA-Z0-9._-]{16,}/gi,
  /ya29\.[a-zA-Z0-9._-]{12,}/g,
];

function redactSecrets(text: string): string {
  let out = text;
  for (const pat of SECRET_REDACTION_PATTERNS) {
    out = out.replace(pat, '[REDACTED]');
  }
  return out.slice(0, 400);
}

let schemasReady = false;
const memoryMetrics: LatencyRecord[] = [];
const memoryLogs: AuditLogEntry[] = [];

function ensureTables(): void {
  if (schemasReady) return;
  try {
    const db = getLocalSqliteDb();
    db.exec(`
      CREATE TABLE IF NOT EXISTS latency_metrics (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        task TEXT NOT NULL,
        brain TEXT NOT NULL,
        model TEXT NOT NULL,
        route_ms REAL NOT NULL,
        first_token_ms REAL NOT NULL,
        total_ms REAL NOT NULL,
        cache_hit INTEGER NOT NULL DEFAULT 0,
        cache_source TEXT NOT NULL DEFAULT 'none',
        fast_path INTEGER NOT NULL DEFAULT 0,
        fallback_used INTEGER NOT NULL DEFAULT 0,
        error TEXT
      );
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        category TEXT NOT NULL,
        message TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}'
      );
    `);
    schemasReady = true;
  } catch {
    // Allow memory-only operation
  }
}

export function resetProfilerSchemaFlag(): void {
  schemasReady = false;
}

export function recordLatency(input: Omit<LatencyRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): LatencyRecord {
  const entry: LatencyRecord = {
    id: input.id ?? `lat-${crypto.randomUUID().slice(0, 10)}`,
    timestamp: input.timestamp ?? new Date().toISOString(),
    task: input.task,
    brain: input.brain,
    model: input.model,
    routeMs: Number(Math.max(0, input.routeMs).toFixed(2)),
    firstTokenMs: Number(Math.max(0, input.firstTokenMs).toFixed(2)),
    totalMs: Number(Math.max(0, input.totalMs).toFixed(2)),
    cacheHit: Boolean(input.cacheHit),
    cacheSource: input.cacheSource ?? 'none',
    fastPath: Boolean(input.fastPath),
    fallbackUsed: Boolean(input.fallbackUsed),
    error: input.error ? redactSecrets(input.error) : null,
  };

  memoryMetrics.unshift(entry);
  if (memoryMetrics.length > MAX_IN_MEMORY_LATENCY) memoryMetrics.length = MAX_IN_MEMORY_LATENCY;

  ensureTables();
  try {
    const db = getLocalSqliteDb();
    db.prepare(`
      INSERT INTO latency_metrics (
        id, timestamp, task, brain, model, route_ms, first_token_ms, total_ms,
        cache_hit, cache_source, fast_path, fallback_used, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.timestamp,
      entry.task,
      entry.brain,
      entry.model,
      entry.routeMs,
      entry.firstTokenMs,
      entry.totalMs,
      entry.cacheHit ? 1 : 0,
      entry.cacheSource,
      entry.fastPath ? 1 : 0,
      entry.fallbackUsed ? 1 : 0,
      entry.error,
    );
  } catch {
    // Non-fatal
  }

  return entry;
}

export function logAuditEvent(input: {
  level: AuditLogEntry['level'];
  category: AuditLogEntry['category'];
  message: string;
  meta?: Record<string, string | number | boolean | null>;
}): AuditLogEntry {
  const safeMeta: Record<string, string | number | boolean | null> = {};
  if (input.meta) {
    for (const [k, v] of Object.entries(input.meta)) {
      if (/key|secret|token|password|dsn|connection|phrase/i.test(k)) {
        safeMeta[k] = '[REDACTED]';
      } else if (typeof v === 'string') {
        safeMeta[k] = redactSecrets(v);
      } else {
        safeMeta[k] = v;
      }
    }
  }
  const entry: AuditLogEntry = {
    id: `log-${crypto.randomUUID().slice(0, 10)}`,
    timestamp: new Date().toISOString(),
    level: input.level,
    category: input.category,
    message: redactSecrets(input.message),
    meta: safeMeta,
  };

  memoryLogs.unshift(entry);
  if (memoryLogs.length > MAX_IN_MEMORY_LOGS) memoryLogs.length = MAX_IN_MEMORY_LOGS;

  ensureTables();
  try {
    const db = getLocalSqliteDb();
    db.prepare(`
      INSERT INTO audit_logs (id, timestamp, level, category, message, meta_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(entry.id, entry.timestamp, entry.level, entry.category, entry.message, JSON.stringify(entry.meta));
  } catch {
    // Non-fatal
  }

  return entry;
}

function loadRecentLatency(limit = 100): LatencyRecord[] {
  ensureTables();
  try {
    const db = getLocalSqliteDb();
    const rows = db
      .prepare('SELECT * FROM latency_metrics ORDER BY timestamp DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
    if (rows.length > 0) {
      return rows.map((r) => ({
        id: String(r.id),
        timestamp: String(r.timestamp),
        task: String(r.task),
        brain: String(r.brain),
        model: String(r.model),
        routeMs: Number(r.route_ms),
        firstTokenMs: Number(r.first_token_ms),
        totalMs: Number(r.total_ms),
        cacheHit: Boolean(r.cache_hit),
        cacheSource: (String(r.cache_source ?? 'none') as LatencyRecord['cacheSource']),
        fastPath: Boolean(r.fast_path),
        fallbackUsed: Boolean(r.fallback_used),
        error: r.error == null ? null : String(r.error),
      }));
    }
  } catch {
    // Fallback to memory
  }
  return memoryMetrics.slice(0, limit);
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

export function getLatencySummary(limit = 50): LatencySummary {
  const rows = loadRecentLatency(Math.max(limit, 100));
  if (rows.length === 0) {
    return {
      totalRequests: 0,
      avgRouteMs: 0,
      avgFirstTokenMs: 0,
      avgTotalMs: 0,
      p95FirstTokenMs: 0,
      slowestStage: 'none',
      slowestStageAvgMs: 0,
      cacheHitRate: 0,
      fastPathCount: 0,
      errorCount: 0,
      recent: [],
    };
  }

  const count = rows.length;
  const avgRouteMs = Number((rows.reduce((s, r) => s + r.routeMs, 0) / count).toFixed(2));
  const avgFirstTokenMs = Number((rows.reduce((s, r) => s + r.firstTokenMs, 0) / count).toFixed(2));
  const avgTotalMs = Number((rows.reduce((s, r) => s + r.totalMs, 0) / count).toFixed(2));
  const avgGenerationMs = Number(
    (rows.reduce((s, r) => s + Math.max(0, r.totalMs - r.routeMs - r.firstTokenMs), 0) / count).toFixed(2),
  );

  const stagePairs: Array<{ stage: LatencySummary['slowestStage']; ms: number }> = [
    { stage: 'route', ms: avgRouteMs },
    { stage: 'first_token', ms: avgFirstTokenMs },
    { stage: 'generation', ms: avgGenerationMs },
  ];
  stagePairs.sort((a, b) => b.ms - a.ms);

  const cacheHits = rows.filter((r) => r.cacheHit).length;
  const fastPathCount = rows.filter((r) => r.fastPath).length;
  const errorCount = rows.filter((r) => r.error !== null).length;

  return {
    totalRequests: count,
    avgRouteMs,
    avgFirstTokenMs,
    avgTotalMs,
    p95FirstTokenMs: percentile(
      rows.map((r) => r.firstTokenMs),
      95,
    ),
    slowestStage: stagePairs[0].ms > 0 ? stagePairs[0].stage : 'none',
    slowestStageAvgMs: stagePairs[0].ms,
    cacheHitRate: Number(((cacheHits / count) * 100).toFixed(1)),
    fastPathCount,
    errorCount,
    recent: rows.slice(0, limit),
  };
}

export function clearLatencyMetrics(): void {
  memoryMetrics.length = 0;
  ensureTables();
  try {
    const db = getLocalSqliteDb();
    db.prepare('DELETE FROM latency_metrics').run();
  } catch {
    // Non-fatal
  }
}

export function getAuditLogs(limit = 100, category?: string): AuditLogEntry[] {
  ensureTables();
  try {
    const db = getLocalSqliteDb();
    const safeLimit = Math.max(1, Math.min(250, limit));
    const rows = (
      category
        ? db
            .prepare('SELECT * FROM audit_logs WHERE category = ? ORDER BY timestamp DESC LIMIT ?')
            .all(category, safeLimit)
        : db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?').all(safeLimit)
    ) as Array<Record<string, unknown>>;
    if (rows.length > 0) {
      return rows.map((r) => {
        let meta: Record<string, string | number | boolean | null> = {};
        try {
          meta = JSON.parse(String(r.meta_json ?? '{}')) as Record<string, string | number | boolean | null>;
        } catch {
          meta = {};
        }
        return {
          id: String(r.id),
          timestamp: String(r.timestamp),
          level: String(r.level) as AuditLogEntry['level'],
          category: String(r.category) as AuditLogEntry['category'],
          message: String(r.message),
          meta,
        };
      });
    }
  } catch {
    // Fallback to memory
  }
  const filtered = category ? memoryLogs.filter((l) => l.category === category) : memoryLogs;
  return filtered.slice(0, limit);
}

export function clearAuditLogs(): void {
  memoryLogs.length = 0;
  ensureTables();
  try {
    const db = getLocalSqliteDb();
    db.prepare('DELETE FROM audit_logs').run();
  } catch {
    // Non-fatal
  }
}
