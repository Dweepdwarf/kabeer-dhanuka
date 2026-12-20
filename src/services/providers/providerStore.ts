/**
 * Additive SQLite Persistence Store for Multi-Provider Hybrid Intelligence.
 *
 * Uses a dedicated `.data/providers.db` (Node built-in `node:sqlite`) so existing
 * conversations, memory, Phase 5, and Phase 6 databases remain completely untouched.
 *
 * Tables:
 *   - provider_policy      (₹0 default spend cap, allowPaidInference=false, weights, overrides)
 *   - provider_models      (live discovered & verified models across all 5 providers)
 *   - provider_health      (independent per provider/model latency, quota & cooldown tracking)
 *   - provider_diagnostics (rolling latest 500 inference diagnostics entries)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ALL_PROVIDER_IDS,
  DEFAULT_PROVIDER_POLICY,
  type BrainProviderOverride,
  type DiagnosticsLedgerEntry,
  type FailureCategory,
  type ProviderHealthSnapshot,
  type ProviderHealthStatus,
  type ProviderId,
  type ProviderModelDescriptor,
  type ProviderPolicy,
  type RoutingPriorityMode,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'providers.db');

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_policy (
      scope_key TEXT PRIMARY KEY,
      policy_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_models (
      scope_key TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      descriptor_json TEXT NOT NULL,
      last_checked_at TEXT NOT NULL,
      PRIMARY KEY (scope_key, provider_id, model_id)
    );

    CREATE TABLE IF NOT EXISTS provider_health (
      scope_key TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      successes INTEGER NOT NULL DEFAULT 0,
      failures INTEGER NOT NULL DEFAULT 0,
      rate_limit_hits INTEGER NOT NULL DEFAULT 0,
      daily_quota_hits INTEGER NOT NULL DEFAULT 0,
      auth_errors INTEGER NOT NULL DEFAULT 0,
      timeout_errors INTEGER NOT NULL DEFAULT 0,
      outage_errors INTEGER NOT NULL DEFAULT 0,
      avg_ttft_ms REAL,
      avg_total_ms REAL,
      last_ttft_ms REAL,
      last_total_ms REAL,
      quota_remaining INTEGER,
      quota_reset_at_iso TEXT,
      cooldown_until_ms INTEGER,
      cooldown_reason TEXT,
      last_success_at_iso TEXT,
      last_error_at_iso TEXT,
      last_error_message TEXT,
      PRIMARY KEY (scope_key, provider_id, model_id)
    );

    CREATE TABLE IF NOT EXISTS provider_diagnostics (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      timestamp_ms INTEGER NOT NULL,
      entry_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_provider_diag_scope_ts
      ON provider_diagnostics (scope_key, timestamp_ms DESC);
  `);
  dbInstance = db;
  return db;
}

function cloneDefaultPolicy(): ProviderPolicy {
  return {
    ...DEFAULT_PROVIDER_POLICY,
    enabledProviders: { ...DEFAULT_PROVIDER_POLICY.enabledProviders },
    providerWeights: { ...DEFAULT_PROVIDER_POLICY.providerWeights },
    brainOverrides: {},
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || DEFAULT_PROVIDER_POLICY.ollamaBaseUrl).replace(/\/+$/, ''),
    updatedAtIso: new Date().toISOString(),
  };
}

export function getProviderPolicy(scopeKey: string): ProviderPolicy {
  const db = getDb();
  const row = db
    .prepare('SELECT policy_json FROM provider_policy WHERE scope_key = ?')
    .get(scopeKey) as { policy_json: string } | undefined;
  if (!row) return cloneDefaultPolicy();
  try {
    const parsed = JSON.parse(row.policy_json) as Partial<ProviderPolicy>;
    const base = cloneDefaultPolicy();
    return {
      spendCapInr:
        typeof parsed.spendCapInr === 'number' && Number.isFinite(parsed.spendCapInr) && parsed.spendCapInr >= 0
          ? parsed.spendCapInr
          : 0,
      allowPaidInference: parsed.allowPaidInference === true,
      routingMode: isValidRoutingMode(parsed.routingMode) ? parsed.routingMode : 'balanced',
      enabledProviders: {
        ...base.enabledProviders,
        ...(parsed.enabledProviders ?? {}),
      },
      providerWeights: {
        ...base.providerWeights,
        ...(parsed.providerWeights ?? {}),
      },
      ollamaBaseUrl:
        typeof parsed.ollamaBaseUrl === 'string' && parsed.ollamaBaseUrl.trim()
          ? parsed.ollamaBaseUrl.trim().replace(/\/+$/, '')
          : base.ollamaBaseUrl,
      localOnlyWhenPrivate: parsed.localOnlyWhenPrivate !== false,
      brainOverrides:
        parsed.brainOverrides && typeof parsed.brainOverrides === 'object'
          ? (parsed.brainOverrides as Record<string, BrainProviderOverride>)
          : {},
      updatedAtIso: typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : base.updatedAtIso,
    };
  } catch {
    return cloneDefaultPolicy();
  }
}

function isValidRoutingMode(v: unknown): v is RoutingPriorityMode {
  return (
    v === 'balanced' ||
    v === 'fastest' ||
    v === 'quality' ||
    v === 'privacy_first' ||
    v === 'local_only'
  );
}

export function saveProviderPolicy(
  scopeKey: string,
  patch: Partial<ProviderPolicy>,
): ProviderPolicy {
  const current = getProviderPolicy(scopeKey);
  const nextSpend =
    typeof patch.spendCapInr === 'number' && Number.isFinite(patch.spendCapInr)
      ? Math.max(0, Math.min(100_000, Number(patch.spendCapInr.toFixed(2))))
      : current.spendCapInr;

  const nextWeights = { ...current.providerWeights };
  if (patch.providerWeights && typeof patch.providerWeights === 'object') {
    for (const id of ALL_PROVIDER_IDS) {
      const w = patch.providerWeights[id];
      if (typeof w === 'number' && Number.isFinite(w)) {
        nextWeights[id] = Math.max(-15, Math.min(25, Math.round(w)));
      }
    }
  }

  const nextEnabled = { ...current.enabledProviders };
  if (patch.enabledProviders && typeof patch.enabledProviders === 'object') {
    for (const id of ALL_PROVIDER_IDS) {
      if (typeof patch.enabledProviders[id] === 'boolean') {
        nextEnabled[id] = patch.enabledProviders[id];
      }
    }
  }

  let nextOllamaUrl = current.ollamaBaseUrl;
  if (typeof patch.ollamaBaseUrl === 'string' && patch.ollamaBaseUrl.trim()) {
    try {
      const u = new URL(patch.ollamaBaseUrl.trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        nextOllamaUrl = u.toString().replace(/\/+$/, '');
      }
    } catch {
      // Keep previous valid URL
    }
  }

  const nextOverrides = { ...current.brainOverrides };
  if (patch.brainOverrides && typeof patch.brainOverrides === 'object') {
    for (const [brainId, ov] of Object.entries(patch.brainOverrides)) {
      if (!ov || (!ov.providerId && !ov.modelId)) {
        delete nextOverrides[brainId];
      } else {
        nextOverrides[brainId] = {
          providerId:
            ov.providerId && ALL_PROVIDER_IDS.includes(ov.providerId) ? ov.providerId : undefined,
          modelId: typeof ov.modelId === 'string' && ov.modelId.trim() ? ov.modelId.trim() : undefined,
        };
      }
    }
  }

  const updated: ProviderPolicy = {
    spendCapInr: nextSpend,
    // Paid inference requires BOTH explicit allowPaidInference=true AND spendCapInr > 0
    allowPaidInference:
      typeof patch.allowPaidInference === 'boolean'
        ? patch.allowPaidInference
        : current.allowPaidInference,
    routingMode: isValidRoutingMode(patch.routingMode) ? patch.routingMode : current.routingMode,
    enabledProviders: nextEnabled,
    providerWeights: nextWeights,
    ollamaBaseUrl: nextOllamaUrl,
    localOnlyWhenPrivate:
      typeof patch.localOnlyWhenPrivate === 'boolean'
        ? patch.localOnlyWhenPrivate
        : current.localOnlyWhenPrivate,
    brainOverrides: nextOverrides,
    updatedAtIso: new Date().toISOString(),
  };

  getDb()
    .prepare(
      `INSERT INTO provider_policy (scope_key, policy_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         policy_json = excluded.policy_json,
         updated_at = excluded.updated_at`,
    )
    .run(scopeKey, JSON.stringify(updated), updated.updatedAtIso);

  return updated;
}

export function replaceProviderModels(
  scopeKey: string,
  providerId: ProviderId,
  models: ProviderModelDescriptor[],
): void {
  const db = getDb();
  const del = db.prepare('DELETE FROM provider_models WHERE scope_key = ? AND provider_id = ?');
  const ins = db.prepare(
    `INSERT INTO provider_models (scope_key, provider_id, model_id, descriptor_json, last_checked_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  db.exec('BEGIN');
  try {
    del.run(scopeKey, providerId);
    for (const m of models) {
      ins.run(scopeKey, providerId, m.modelId, JSON.stringify(m), m.lastCheckedAt);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listDiscoveredModels(
  scopeKey: string,
  providerId?: ProviderId,
): ProviderModelDescriptor[] {
  const db = getDb();
  const rows = providerId
    ? (db
        .prepare('SELECT descriptor_json FROM provider_models WHERE scope_key = ? AND provider_id = ?')
        .all(scopeKey, providerId) as Array<{ descriptor_json: string }>)
    : (db
        .prepare('SELECT descriptor_json FROM provider_models WHERE scope_key = ?')
        .all(scopeKey) as Array<{ descriptor_json: string }>);
  const out: ProviderModelDescriptor[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.descriptor_json) as ProviderModelDescriptor);
    } catch {
      // Skip malformed entry
    }
  }
  return out;
}

function emptyHealth(providerId: ProviderId, modelId = '__provider__'): ProviderHealthSnapshot {
  return {
    providerId,
    modelId,
    status: 'unconfigured',
    attempts: 0,
    successes: 0,
    failures: 0,
    rateLimitHits: 0,
    dailyQuotaHits: 0,
    authErrors: 0,
    timeoutErrors: 0,
    outageErrors: 0,
    avgTtftMs: null,
    avgTotalMs: null,
    lastTtftMs: null,
    lastTotalMs: null,
    quotaRemaining: null,
    quotaResetAtIso: null,
    cooldownUntilMs: null,
    cooldownReason: null,
    lastSuccessAtIso: null,
    lastErrorAtIso: null,
    lastErrorMessage: null,
  };
}

function rowToHealth(row: Record<string, unknown>, nowMs: number): ProviderHealthSnapshot {
  const cooldownUntilMs =
    typeof row.cooldown_until_ms === 'number' ? row.cooldown_until_ms : null;
  let status = String(row.status ?? 'healthy') as ProviderHealthStatus;
  let cooldownReason =
    typeof row.cooldown_reason === 'string' ? row.cooldown_reason : null;
  let activeCooldown = cooldownUntilMs;

  if (activeCooldown !== null && activeCooldown <= nowMs) {
    activeCooldown = null;
    cooldownReason = null;
    if (status === 'cooldown' || status === 'rate_limited') {
      status = 'healthy';
    }
  }

  return {
    providerId: row.provider_id as ProviderId,
    modelId: String(row.model_id),
    status,
    attempts: Number(row.attempts ?? 0),
    successes: Number(row.successes ?? 0),
    failures: Number(row.failures ?? 0),
    rateLimitHits: Number(row.rate_limit_hits ?? 0),
    dailyQuotaHits: Number(row.daily_quota_hits ?? 0),
    authErrors: Number(row.auth_errors ?? 0),
    timeoutErrors: Number(row.timeout_errors ?? 0),
    outageErrors: Number(row.outage_errors ?? 0),
    avgTtftMs: typeof row.avg_ttft_ms === 'number' ? Math.round(row.avg_ttft_ms) : null,
    avgTotalMs: typeof row.avg_total_ms === 'number' ? Math.round(row.avg_total_ms) : null,
    lastTtftMs: typeof row.last_ttft_ms === 'number' ? Math.round(row.last_ttft_ms) : null,
    lastTotalMs: typeof row.last_total_ms === 'number' ? Math.round(row.last_total_ms) : null,
    quotaRemaining: typeof row.quota_remaining === 'number' ? row.quota_remaining : null,
    quotaResetAtIso:
      typeof row.quota_reset_at_iso === 'string' ? row.quota_reset_at_iso : null,
    cooldownUntilMs: activeCooldown,
    cooldownReason,
    lastSuccessAtIso:
      typeof row.last_success_at_iso === 'string' ? row.last_success_at_iso : null,
    lastErrorAtIso:
      typeof row.last_error_at_iso === 'string' ? row.last_error_at_iso : null,
    lastErrorMessage:
      typeof row.last_error_message === 'string' ? row.last_error_message : null,
  };
}

export function getHealthSnapshot(
  scopeKey: string,
  providerId: ProviderId,
  modelId = '__provider__',
  nowMs = Date.now(),
): ProviderHealthSnapshot {
  const row = getDb()
    .prepare(
      'SELECT * FROM provider_health WHERE scope_key = ? AND provider_id = ? AND model_id = ?',
    )
    .get(scopeKey, providerId, modelId) as Record<string, unknown> | undefined;
  return row ? rowToHealth(row, nowMs) : emptyHealth(providerId, modelId);
}

export function listAllHealthSnapshots(
  scopeKey: string,
  nowMs = Date.now(),
): ProviderHealthSnapshot[] {
  const rows = getDb()
    .prepare('SELECT * FROM provider_health WHERE scope_key = ?')
    .all(scopeKey) as Array<Record<string, unknown>>;
  return rows.map((r) => rowToHealth(r, nowMs));
}

function upsertHealth(scopeKey: string, snap: ProviderHealthSnapshot): void {
  getDb()
    .prepare(
      `INSERT INTO provider_health (
        scope_key, provider_id, model_id, status,
        attempts, successes, failures,
        rate_limit_hits, daily_quota_hits, auth_errors, timeout_errors, outage_errors,
        avg_ttft_ms, avg_total_ms, last_ttft_ms, last_total_ms,
        quota_remaining, quota_reset_at_iso, cooldown_until_ms, cooldown_reason,
        last_success_at_iso, last_error_at_iso, last_error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scope_key, provider_id, model_id) DO UPDATE SET
        status = excluded.status,
        attempts = excluded.attempts,
        successes = excluded.successes,
        failures = excluded.failures,
        rate_limit_hits = excluded.rate_limit_hits,
        daily_quota_hits = excluded.daily_quota_hits,
        auth_errors = excluded.auth_errors,
        timeout_errors = excluded.timeout_errors,
        outage_errors = excluded.outage_errors,
        avg_ttft_ms = excluded.avg_ttft_ms,
        avg_total_ms = excluded.avg_total_ms,
        last_ttft_ms = excluded.last_ttft_ms,
        last_total_ms = excluded.last_total_ms,
        quota_remaining = excluded.quota_remaining,
        quota_reset_at_iso = excluded.quota_reset_at_iso,
        cooldown_until_ms = excluded.cooldown_until_ms,
        cooldown_reason = excluded.cooldown_reason,
        last_success_at_iso = excluded.last_success_at_iso,
        last_error_at_iso = excluded.last_error_at_iso,
        last_error_message = excluded.last_error_message`,
    )
    .run(
      scopeKey,
      snap.providerId,
      snap.modelId,
      snap.status,
      snap.attempts,
      snap.successes,
      snap.failures,
      snap.rateLimitHits,
      snap.dailyQuotaHits,
      snap.authErrors,
      snap.timeoutErrors,
      snap.outageErrors,
      snap.avgTtftMs,
      snap.avgTotalMs,
      snap.lastTtftMs,
      snap.lastTotalMs,
      snap.quotaRemaining,
      snap.quotaResetAtIso,
      snap.cooldownUntilMs,
      snap.cooldownReason,
      snap.lastSuccessAtIso,
      snap.lastErrorAtIso,
      snap.lastErrorMessage,
    );
}

export function recordHealthSuccess(params: {
  scopeKey: string;
  providerId: ProviderId;
  modelId: string;
  ttftMs: number | null;
  totalMs: number;
  quotaRemaining?: number | null;
  quotaResetAtIso?: string | null;
  nowMs?: number;
}): void {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  for (const targetModel of [params.modelId, '__provider__']) {
    const prev = getHealthSnapshot(params.scopeKey, params.providerId, targetModel, nowMs);
    const next: ProviderHealthSnapshot = {
      ...prev,
      status: 'healthy',
      attempts: prev.attempts + 1,
      successes: prev.successes + 1,
      lastTotalMs: Math.round(params.totalMs),
      avgTotalMs:
        prev.avgTotalMs === null
          ? Math.round(params.totalMs)
          : Math.round(prev.avgTotalMs * 0.7 + params.totalMs * 0.3),
      lastTtftMs:
        params.ttftMs !== null && Number.isFinite(params.ttftMs)
          ? Math.round(params.ttftMs)
          : prev.lastTtftMs,
      avgTtftMs:
        params.ttftMs !== null && Number.isFinite(params.ttftMs)
          ? prev.avgTtftMs === null
            ? Math.round(params.ttftMs)
            : Math.round(prev.avgTtftMs * 0.7 + params.ttftMs * 0.3)
          : prev.avgTtftMs,
      quotaRemaining:
        typeof params.quotaRemaining === 'number' ? params.quotaRemaining : prev.quotaRemaining,
      quotaResetAtIso: params.quotaResetAtIso ?? prev.quotaResetAtIso,
      cooldownUntilMs: null,
      cooldownReason: null,
      lastSuccessAtIso: nowIso,
      lastErrorMessage: null,
    };
    upsertHealth(params.scopeKey, next);
  }
}

export function recordHealthFailure(params: {
  scopeKey: string;
  providerId: ProviderId;
  modelId: string;
  category: FailureCategory;
  errorMessage: string;
  totalMs: number;
  retryAfterMs?: number | null;
  quotaRemaining?: number | null;
  quotaResetAtIso?: string | null;
  nowMs?: number;
}): void {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (params.category === 'cancelled') return;

  // Auth errors (401/403) pause the whole provider until key changes
  const targets =
    params.category === 'auth_error'
      ? [params.modelId, '__provider__']
      : params.category === 'outage' && params.providerId === 'ollama'
        ? [params.modelId, '__provider__']
        : [params.modelId];

  for (const targetModel of targets) {
    const prev = getHealthSnapshot(params.scopeKey, params.providerId, targetModel, nowMs);
    const next = { ...prev };
    next.attempts += 1;
    next.failures += 1;
    next.lastTotalMs = Math.round(params.totalMs);
    next.lastErrorAtIso = nowIso;
    next.lastErrorMessage = params.errorMessage.slice(0, 260);
    if (typeof params.quotaRemaining === 'number') next.quotaRemaining = params.quotaRemaining;
    if (params.quotaResetAtIso) next.quotaResetAtIso = params.quotaResetAtIso;

    if (params.category === 'rate_limit') {
      next.rateLimitHits += 1;
      const baseMs = Math.min(5 * 60_000, 15_000 * Math.pow(2, Math.min(4, prev.rateLimitHits)));
      const waitMs =
        params.retryAfterMs && params.retryAfterMs > 0
          ? Math.min(10 * 60_000, Math.max(5_000, params.retryAfterMs))
          : baseMs;
      next.status = 'rate_limited';
      next.cooldownUntilMs = nowMs + waitMs;
      next.cooldownReason = `429 burst rate limit (cooldown ${Math.ceil(waitMs / 1000)}s)`;
    } else if (params.category === 'daily_quota') {
      next.dailyQuotaHits += 1;
      const waitMs =
        params.retryAfterMs && params.retryAfterMs > 0
          ? Math.min(24 * 60 * 60_000, params.retryAfterMs)
          : 60 * 60_000;
      next.status = 'rate_limited';
      next.cooldownUntilMs = nowMs + waitMs;
      next.cooldownReason = 'Daily quota exhausted';
    } else if (params.category === 'auth_error') {
      next.authErrors += 1;
      next.status = 'auth_error';
      next.cooldownUntilMs = nowMs + 6 * 60 * 60_000;
      next.cooldownReason = 'Authentication/permission rejected (401/403) — update key to resume';
    } else if (params.category === 'timeout') {
      next.timeoutErrors += 1;
      const waitMs = Math.min(3 * 60_000, 30_000 * Math.pow(2, Math.min(2, prev.timeoutErrors)));
      next.status = 'cooldown';
      next.cooldownUntilMs = nowMs + waitMs;
      next.cooldownReason = 'Upstream request timed out';
    } else if (params.category === 'outage') {
      next.outageErrors += 1;
      const waitMs = Math.min(5 * 60_000, 45_000 * Math.pow(2, Math.min(2, prev.outageErrors)));
      next.status = params.providerId === 'ollama' ? 'offline' : 'cooldown';
      next.cooldownUntilMs = nowMs + waitMs;
      next.cooldownReason = params.providerId === 'ollama' ? 'Ollama unreachable locally' : 'Provider outage (5xx)';
    } else if (params.category === 'model_missing') {
      next.status = 'degraded';
      next.cooldownUntilMs = nowMs + 30 * 60_000;
      next.cooldownReason = 'Model unavailable (404)';
    } else {
      next.status = 'degraded';
    }

    upsertHealth(params.scopeKey, next);
  }
}

export function clearProviderCooldowns(scopeKey: string, providerId?: ProviderId): void {
  const db = getDb();
  if (providerId) {
    db.prepare(
      `UPDATE provider_health
       SET status = 'healthy', cooldown_until_ms = NULL, cooldown_reason = NULL
       WHERE scope_key = ? AND provider_id = ?`,
    ).run(scopeKey, providerId);
  } else {
    db.prepare(
      `UPDATE provider_health
       SET status = 'healthy', cooldown_until_ms = NULL, cooldown_reason = NULL
       WHERE scope_key = ?`,
    ).run(scopeKey);
  }
}

export function recordDiagnosticEntry(
  scopeKey: string,
  entry: Omit<DiagnosticsLedgerEntry, 'id' | 'timestampIso'>,
): DiagnosticsLedgerEntry {
  const full: DiagnosticsLedgerEntry = {
    ...entry,
    id: crypto.randomUUID(),
    timestampIso: new Date().toISOString(),
  };
  const db = getDb();
  db.prepare(
    'INSERT INTO provider_diagnostics (id, scope_key, timestamp_ms, entry_json) VALUES (?, ?, ?, ?)',
  ).run(full.id, scopeKey, Date.now(), JSON.stringify(full));

  // Keep rolling latest 500 entries per scope
  db.prepare(
    `DELETE FROM provider_diagnostics
     WHERE scope_key = ? AND id NOT IN (
       SELECT id FROM provider_diagnostics WHERE scope_key = ? ORDER BY timestamp_ms DESC LIMIT 500
     )`,
  ).run(scopeKey, scopeKey);

  return full;
}

export function listDiagnosticEntries(scopeKey: string, limit = 50): DiagnosticsLedgerEntry[] {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const rows = getDb()
    .prepare(
      'SELECT entry_json FROM provider_diagnostics WHERE scope_key = ? ORDER BY timestamp_ms DESC LIMIT ?',
    )
    .all(scopeKey, safeLimit) as Array<{ entry_json: string }>;
  const out: DiagnosticsLedgerEntry[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.entry_json) as DiagnosticsLedgerEntry);
    } catch {
      // Skip malformed entry
    }
  }
  return out;
}

export function clearDiagnosticEntries(scopeKey: string): void {
  getDb().prepare('DELETE FROM provider_diagnostics WHERE scope_key = ?').run(scopeKey);
}

export function getSpendTotalsInr(scopeKey: string, sinceMs: number): {
  totalInr: number;
  totalUsd: number;
  paidCalls: number;
} {
  const rows = getDb()
    .prepare(
      'SELECT entry_json FROM provider_diagnostics WHERE scope_key = ? AND timestamp_ms >= ?',
    )
    .all(scopeKey, sinceMs) as Array<{ entry_json: string }>;
  let totalInr = 0;
  let totalUsd = 0;
  let paidCalls = 0;
  for (const r of rows) {
    try {
      const e = JSON.parse(r.entry_json) as DiagnosticsLedgerEntry;
      if (e.estimatedCostInr > 0) {
        totalInr += e.estimatedCostInr;
        totalUsd += e.estimatedCostUsd;
        paidCalls += 1;
      }
    } catch {
      // ignore
    }
  }
  return {
    totalInr: Number(totalInr.toFixed(4)),
    totalUsd: Number(totalUsd.toFixed(6)),
    paidCalls,
  };
}
