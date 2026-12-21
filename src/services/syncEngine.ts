import type { Pool } from 'pg';
import { createPool, sanitizeDatabaseError } from '../db/index.ts';
import { runNeonMigrations } from '../db/neonMigrations.ts';
import {
  getLocalRecord,
  listLocalRecords,
  markLocalRecordConflict,
  markLocalRecordSynced,
  markLocalRecordSyncFailure,
  setSyncMeta,
  upsertLocalRecord,
  type LocalRecordType,
  type LocalSyncRecord,
} from '../db/sqliteStore.ts';

export interface CloudSyncRecord {
  recordType: LocalRecordType;
  recordId: string;
  payload: Record<string, unknown>;
  version: number;
  updatedAtMs: number;
  deleted: boolean;
}

export interface ICloudSyncAdapter {
  ensureReady(): Promise<void>;
  fetchRecord(
    scopeKey: string,
    recordType: LocalRecordType,
    recordId: string,
  ): Promise<CloudSyncRecord | null>;
  upsertRecord(scopeKey: string, record: CloudSyncRecord): Promise<void>;
  listAllForScope(scopeKey: string): Promise<CloudSyncRecord[]>;
  updateSyncState(
    scopeKey: string,
    state: {
      lastSuccessfulSyncAt: string | null;
      status: string;
      pendingCount: number;
      failedCount: number;
      lastError: string | null;
    },
  ): Promise<void>;
}

export interface SyncRunResult {
  ok: boolean;
  pushed: number;
  pulled: number;
  conflicts: number;
  failed: number;
  skipped: number;
  error: string | null;
  syncedAtIso: string | null;
}

const MAX_SYNC_ATTEMPTS = 5;

function backoffDelayMs(attempts: number): number {
  return Math.min(30000, 500 * Math.pow(2, Math.max(0, attempts)));
}

/**
 * Real Neon PostgreSQL adapter using parameterized queries and ON CONFLICT upserts.
 */
export class NeonCloudSyncAdapter implements ICloudSyncAdapter {
  private pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async ensureReady(): Promise<void> {
    await runNeonMigrations(this.pool);
  }

  async fetchRecord(
    scopeKey: string,
    recordType: LocalRecordType,
    recordId: string,
  ): Promise<CloudSyncRecord | null> {
    const res = await this.pool.query<{
      record_type: string;
      record_id: string;
      payload: Record<string, unknown>;
      version: number;
      updated_at_ms: string;
      deleted: boolean;
    }>(
      `SELECT record_type, record_id, payload, version, updated_at_ms, deleted
       FROM neon_sync_records
       WHERE scope_key = $1 AND record_type = $2 AND record_id = $3`,
      [scopeKey, recordType, recordId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      recordType: row.record_type as LocalRecordType,
      recordId: row.record_id,
      payload: row.payload ?? {},
      version: Number(row.version),
      updatedAtMs: Number(row.updated_at_ms),
      deleted: Boolean(row.deleted),
    };
  }

  async upsertRecord(scopeKey: string, record: CloudSyncRecord): Promise<void> {
    const id = `${scopeKey}:${record.recordType}:${record.recordId}`;
    await this.pool.query(
      `INSERT INTO neon_sync_records (
         id, scope_key, record_type, record_id, payload, version, updated_at_ms, deleted, synced_at
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, NOW())
       ON CONFLICT (scope_key, record_type, record_id) DO UPDATE SET
         payload = EXCLUDED.payload,
         version = EXCLUDED.version,
         updated_at_ms = EXCLUDED.updated_at_ms,
         deleted = EXCLUDED.deleted,
         synced_at = NOW()`,
      [
        id,
        scopeKey,
        record.recordType,
        record.recordId,
        JSON.stringify(record.payload),
        record.version,
        String(record.updatedAtMs),
        record.deleted,
      ],
    );
  }

  async listAllForScope(scopeKey: string): Promise<CloudSyncRecord[]> {
    const res = await this.pool.query<{
      record_type: string;
      record_id: string;
      payload: Record<string, unknown>;
      version: number;
      updated_at_ms: string;
      deleted: boolean;
    }>(
      `SELECT record_type, record_id, payload, version, updated_at_ms, deleted
       FROM neon_sync_records
       WHERE scope_key = $1`,
      [scopeKey],
    );
    return res.rows.map((row) => ({
      recordType: row.record_type as LocalRecordType,
      recordId: row.record_id,
      payload: row.payload ?? {},
      version: Number(row.version),
      updatedAtMs: Number(row.updated_at_ms),
      deleted: Boolean(row.deleted),
    }));
  }

  async updateSyncState(
    scopeKey: string,
    state: {
      lastSuccessfulSyncAt: string | null;
      status: string;
      pendingCount: number;
      failedCount: number;
      lastError: string | null;
    },
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO sync_state (
         scope_key, last_successful_sync_at, last_sync_status, pending_count, failed_count, last_error, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (scope_key) DO UPDATE SET
         last_successful_sync_at = COALESCE(EXCLUDED.last_successful_sync_at, sync_state.last_successful_sync_at),
         last_sync_status = EXCLUDED.last_sync_status,
         pending_count = EXCLUDED.pending_count,
         failed_count = EXCLUDED.failed_count,
         last_error = EXCLUDED.last_error,
         updated_at = NOW()`,
      [
        scopeKey,
        state.lastSuccessfulSyncAt,
        state.status,
        state.pendingCount,
        state.failedCount,
        state.lastError,
      ],
    );
  }
}

function stableJson(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  const normalized: Record<string, unknown> = {};
  for (const k of keys) normalized[k] = obj[k];
  return JSON.stringify(normalized);
}

/**
 * Runs a complete bidirectional, conflict-safe synchronization cycle.
 * NEVER deletes local SQLite records when cloud synchronization fails.
 */
export async function runSyncCycle(
  scopeKey: string,
  adapter: ICloudSyncAdapter,
  options?: { retryBackoff?: boolean },
): Promise<SyncRunResult> {
  let pushed = 0;
  let pulled = 0;
  let conflicts = 0;
  let failed = 0;
  let skipped = 0;

  try {
    await adapter.ensureReady();
  } catch (err) {
    const message = sanitizeDatabaseError(err);
    setSyncMeta(scopeKey, 'last_sync_error', message);
    return {
      ok: false,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      failed: listLocalRecords({
        scopeKey,
        includeDeleted: true,
        syncStatuses: ['pending', 'failed'],
      }).length,
      skipped: 0,
      error: message,
      syncedAtIso: null,
    };
  }

  // 1. Push pending & failed local records with safe conflict checking
  const outbound: LocalSyncRecord[] = listLocalRecords({
    scopeKey,
    includeDeleted: true,
    syncStatuses: ['pending', 'failed'],
  });

  for (const localRec of outbound) {
    if (localRec.syncAttempts >= MAX_SYNC_ATTEMPTS) {
      skipped += 1;
      continue;
    }

    try {
      const remote = await adapter.fetchRecord(scopeKey, localRec.recordType, localRec.recordId);

      if (!remote) {
        await adapter.upsertRecord(scopeKey, {
          recordType: localRec.recordType,
          recordId: localRec.recordId,
          payload: localRec.payload,
          version: localRec.version,
          updatedAtMs: localRec.updatedAtMs,
          deleted: localRec.deleted,
        });
        markLocalRecordSynced(scopeKey, localRec.recordType, localRec.recordId);
        pushed += 1;
        continue;
      }

      // Duplicate/identical content check — mark synced without redundant write
      if (
        remote.updatedAtMs === localRec.updatedAtMs &&
        remote.deleted === localRec.deleted &&
        stableJson(remote.payload) === stableJson(localRec.payload)
      ) {
        markLocalRecordSynced(scopeKey, localRec.recordType, localRec.recordId);
        skipped += 1;
        continue;
      }

      // Cloud has strictly newer version: pull cloud instead of overwriting newer data
      if (remote.updatedAtMs > localRec.updatedAtMs) {
        upsertLocalRecord({
          scopeKey,
          recordType: remote.recordType,
          recordId: remote.recordId,
          payload: remote.payload,
          version: remote.version,
          updatedAtMs: remote.updatedAtMs,
          deleted: remote.deleted,
          syncStatus: 'synced',
        });
        pulled += 1;
        continue;
      }

      // Equal timestamp with divergent payload: flag conflict safely without destroying either copy
      if (remote.updatedAtMs === localRec.updatedAtMs) {
        markLocalRecordConflict(
          scopeKey,
          localRec.recordType,
          localRec.recordId,
          'Concurrent update detected with identical timestamp. Local record preserved for review.',
        );
        conflicts += 1;
        continue;
      }

      // Local is newer: push safely to Neon
      await adapter.upsertRecord(scopeKey, {
        recordType: localRec.recordType,
        recordId: localRec.recordId,
        payload: localRec.payload,
        version: Math.max(localRec.version, remote.version + 1),
        updatedAtMs: localRec.updatedAtMs,
        deleted: localRec.deleted,
      });
      markLocalRecordSynced(scopeKey, localRec.recordType, localRec.recordId);
      pushed += 1;
    } catch (err) {
      const msg = sanitizeDatabaseError(err);
      markLocalRecordSyncFailure(scopeKey, localRec.recordType, localRec.recordId, msg);
      failed += 1;
      if (options?.retryBackoff && localRec.syncAttempts === 0) {
        await new Promise((r) => setTimeout(r, backoffDelayMs(0)));
      }
    }
  }

  // 2. Pull new or newer records from Neon into local SQLite
  try {
    const remoteRecords = await adapter.listAllForScope(scopeKey);
    for (const remote of remoteRecords) {
      const existing = getLocalRecord(scopeKey, remote.recordType, remote.recordId);
      if (!existing || remote.updatedAtMs > existing.updatedAtMs) {
        upsertLocalRecord({
          scopeKey,
          recordType: remote.recordType,
          recordId: remote.recordId,
          payload: remote.payload,
          version: remote.version,
          updatedAtMs: remote.updatedAtMs,
          deleted: remote.deleted,
          syncStatus: 'synced',
        });
        pulled += 1;
      }
    }
  } catch (err) {
    const msg = sanitizeDatabaseError(err);
    setSyncMeta(scopeKey, 'last_sync_error', msg);
    return {
      ok: false,
      pushed,
      pulled,
      conflicts,
      failed: failed + 1,
      skipped,
      error: msg,
      syncedAtIso: null,
    };
  }

  const nowIso = new Date().toISOString();
  const remainingPending = listLocalRecords({
    scopeKey,
    includeDeleted: true,
    syncStatuses: ['pending'],
  }).length;
  const remainingFailed = listLocalRecords({
    scopeKey,
    includeDeleted: true,
    syncStatuses: ['failed'],
  }).length;

  const overallOk = failed === 0;
  if (overallOk) {
    setSyncMeta(scopeKey, 'last_successful_sync_at', nowIso);
    setSyncMeta(scopeKey, 'last_sync_error', '');
  } else {
    setSyncMeta(scopeKey, 'last_sync_error', `${failed} record(s) failed to synchronize and remain safely stored locally.`);
  }

  await adapter
    .updateSyncState(scopeKey, {
      lastSuccessfulSyncAt: overallOk ? nowIso : null,
      status: overallOk ? (conflicts > 0 ? 'conflict' : 'synced') : 'partial_failure',
      pendingCount: remainingPending,
      failedCount: remainingFailed,
      lastError: overallOk ? null : `${failed} failed record(s)`,
    })
    .catch(() => undefined);

  return {
    ok: overallOk,
    pushed,
    pulled,
    conflicts,
    failed,
    skipped,
    error: overallOk ? null : `${failed} record(s) failed to sync; local data kept safe.`,
    syncedAtIso: overallOk ? nowIso : null,
  };
}

const syncInFlight = new Map<string, Promise<SyncRunResult>>();

export async function syncScopeWithActiveNeon(scopeKey: string): Promise<SyncRunResult> {
  const active = syncInFlight.get(scopeKey);
  if (active) return active;
  const pool = createPool();
  if (!pool) {
    return {
      ok: false,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      failed: 0,
      skipped: 0,
      error: 'Neon PostgreSQL is not configured. Local SQLite remains active offline.',
      syncedAtIso: null,
    };
  }
  const task = runSyncCycle(scopeKey, new NeonCloudSyncAdapter(pool), { retryBackoff: false });
  syncInFlight.set(scopeKey, task);
  try {
    return await task;
  } finally {
    if (syncInFlight.get(scopeKey) === task) syncInFlight.delete(scopeKey);
  }
}

// --- Optional Automatic Sync Scheduler ---
const autoSyncTimers = new Map<string, ReturnType<typeof setInterval>>();
const AUTO_SYNC_INTERVAL_MS = 60_000;

export function isAutoSyncEnabled(scopeKey: string): boolean {
  return autoSyncTimers.has(scopeKey);
}

export function setAutoSyncEnabled(scopeKey: string, enabled: boolean): boolean {
  const existing = autoSyncTimers.get(scopeKey);
  if (existing) {
    clearInterval(existing);
    autoSyncTimers.delete(scopeKey);
  }
  if (!enabled) return false;
  // Recover immediately after an app/server restart; subsequent runs are periodic.
  void syncScopeWithActiveNeon(scopeKey).catch(() => undefined);
  const timer = setInterval(() => {
    void syncScopeWithActiveNeon(scopeKey).catch(() => undefined);
  }, AUTO_SYNC_INTERVAL_MS);
  timer.unref?.();
  autoSyncTimers.set(scopeKey, timer);
  return true;
}
