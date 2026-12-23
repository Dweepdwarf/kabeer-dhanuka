/**
 * JARVIS Phase 3 — Multi-Device Vector-Clock Sync Engine & Device Revocation.
 *
 * - Local SQLite is the write-first cache.
 * - Background push/pull syncs with Neon Postgres (pgvector + RLS) using
 *   vector clocks and per-field Last-Writer-Wins (LWW) conflict merging.
 * - Deletes travel as tombstones so removing a memory deletes it everywhere.
 * - Revoking a device marks it revoked AND rotates the AES-256-GCM vault key.
 */

import { Pool } from 'pg';
import {
  MEMORY_MERGEABLE_FIELDS,
  appendP3SyncLog,
  getP3Memory,
  listP3Devices,
  listP3Memories,
  markP3DeviceRevoked,
  markP3MemoryClean,
  mergeVectorClocks,
  saveMergedP3Memory,
  upsertP3Device,
  type FieldTimestamps,
  type P3Device,
  type P3Memory,
} from '../../db/phase3Store.ts';
import { getActiveNeonUrl } from '../../db/index.ts';
import { getUnlockedSecret, getVaultStatus, rotateVaultKey } from '../encryptedVault.ts';

export interface IMemorySyncAdapter {
  readonly kind: 'neon' | 'memory' | 'none';
  pullSince(userId: string, sinceMs: number): Promise<P3Memory[]>;
  push(userId: string, memories: P3Memory[]): Promise<void>;
  wipeUser(userId: string): Promise<void>;
}

export interface FieldMergeResult {
  merged: P3Memory;
  conflictsResolved: number;
  changedFields: string[];
  localChanged: boolean;
  remoteChanged: boolean;
}

/**
 * Pure, deterministic per-field Last-Writer-Wins (LWW) merge with vector clocks
 * and tombstone support.
 *
 * For each mergeable field:
 * - Compare `local.fieldTimestamps[field]` vs `remote.fieldTimestamps[field]`
 * - Higher timestamp wins
 * - On exact tie, lexicographically higher `deviceId` wins deterministically
 *   so two devices always converge to the identical record.
 */
export function mergeMemoryRecords(local: P3Memory, remote: P3Memory): FieldMergeResult {
  const mergedClock = mergeVectorClocks(local.vectorClock, remote.vectorClock);
  const mergedTs: FieldTimestamps = {};
  const merged: P3Memory = {
    ...local,
    vectorClock: mergedClock,
    fieldTimestamps: mergedTs,
    tags: [...local.tags],
  };

  let conflictsResolved = 0;
  const changedFields: string[] = [];
  let localChanged = false;
  let remoteChanged = false;

  for (const field of MEMORY_MERGEABLE_FIELDS) {
    const lTs = local.fieldTimestamps[field] ?? local.updatedAtMs ?? 0;
    const rTs = remote.fieldTimestamps[field] ?? remote.updatedAtMs ?? 0;
    const lVal = local[field];
    const rVal = remote[field];
    const valuesEqual = JSON.stringify(lVal) === JSON.stringify(rVal);

    if (valuesEqual) {
      mergedTs[field] = Math.max(lTs, rTs);
      continue;
    }

    // Both devices modified this field differently
    if (lTs > 0 && rTs > 0) {
      conflictsResolved += 1;
    }

    let pickRemote: boolean;
    if (rTs > lTs) {
      pickRemote = true;
    } else if (lTs > rTs) {
      pickRemote = false;
    } else {
      // Deterministic tie-breaker on deviceId
      pickRemote = remote.deviceId.localeCompare(local.deviceId) > 0;
    }

    if (pickRemote) {
      (merged as unknown as Record<string, unknown>)[field] = Array.isArray(rVal) ? [...rVal] : rVal;
      mergedTs[field] = rTs;
      localChanged = true;
      changedFields.push(field);
    } else {
      mergedTs[field] = lTs;
      remoteChanged = true;
      changedFields.push(field);
    }
  }

  // Tombstone always propagates if a delete happened at or after the latest edit
  if (remote.tombstone && !local.tombstone) {
    const delTs = remote.fieldTimestamps.tombstone ?? remote.updatedAtMs;
    const localDelTs = local.fieldTimestamps.tombstone ?? 0;
    if (delTs >= localDelTs) {
      merged.tombstone = true;
      mergedTs.tombstone = delTs;
      localChanged = true;
    }
  } else if (local.tombstone && !remote.tombstone) {
    const delTs = local.fieldTimestamps.tombstone ?? local.updatedAtMs;
    const remoteDelTs = remote.fieldTimestamps.tombstone ?? 0;
    if (delTs >= remoteDelTs) {
      merged.tombstone = true;
      mergedTs.tombstone = delTs;
      remoteChanged = true;
    }
  }

  merged.updatedAtMs = Math.max(local.updatedAtMs, remote.updatedAtMs);
  merged.lastMentionedAtMs = Math.max(local.lastMentionedAtMs, remote.lastMentionedAtMs);
  merged.deviceId = remote.updatedAtMs > local.updatedAtMs ? remote.deviceId : local.deviceId;

  return {
    merged,
    conflictsResolved,
    changedFields,
    localChanged,
    remoteChanged,
  };
}

/**
 * In-memory shared remote store adapter (used for multi-device testing and
 * when Neon isn't bound yet).
 */
export class InMemoryRemoteSyncAdapter implements IMemorySyncAdapter {
  readonly kind = 'memory' as const;
  private store = new Map<string, Map<string, P3Memory>>();

  private bucket(userId: string): Map<string, P3Memory> {
    let b = this.store.get(userId);
    if (!b) {
      b = new Map<string, P3Memory>();
      this.store.set(userId, b);
    }
    return b;
  }

  async pullSince(userId: string, sinceMs: number): Promise<P3Memory[]> {
    const b = this.bucket(userId);
    return Array.from(b.values())
      .filter((m) => m.updatedAtMs >= sinceMs)
      .map((m) => structuredClone(m));
  }

  async push(userId: string, memories: P3Memory[]): Promise<void> {
    const b = this.bucket(userId);
    for (const incoming of memories) {
      const existing = b.get(incoming.id);
      if (!existing) {
        b.set(incoming.id, structuredClone(incoming));
      } else {
        const { merged } = mergeMemoryRecords(existing, incoming);
        b.set(incoming.id, structuredClone(merged));
      }
    }
  }

  async wipeUser(userId: string): Promise<void> {
    this.store.delete(userId);
  }

  snapshot(userId: string): P3Memory[] {
    return Array.from(this.bucket(userId).values()).map((m) => structuredClone(m));
  }
}

/**
 * Real Neon Postgres + RLS adapter.
 * Every query sets `app.current_user_id` inside a transaction so PostgreSQL
 * Row-Level Security policies isolate every user cleanly.
 */
export class NeonMemorySyncAdapter implements IMemorySyncAdapter {
  readonly kind = 'neon' as const;
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async pullSince(userId: string, sinceMs: number): Promise<P3Memory[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
      const res = await client.query(
        `SELECT * FROM p3_memories WHERE user_id = $1 AND updated_at >= to_timestamp($2 / 1000.0) ORDER BY updated_at ASC`,
        [userId, Math.max(0, sinceMs)],
      );
      await client.query('COMMIT');
      return res.rows.map((r: Record<string, unknown>) => ({
        id: String(r.id),
        userId: String(r.user_id),
        memoryType: String(r.memory_type) as P3Memory['memoryType'],
        layer: String(r.layer ?? 'long_term') as P3Memory['layer'],
        content: String(r.content),
        summary: String(r.summary ?? ''),
        tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
        importance: Number(r.importance ?? 0.6),
        sourceConversationId: r.source_conversation_id == null ? null : String(r.source_conversation_id),
        privacyLevel: String(r.privacy_level ?? 'personal') as P3Memory['privacyLevel'],
        deviceId: String(r.device_id ?? 'remote'),
        vectorClock: (r.vector_clock ?? {}) as Record<string, number>,
        fieldTimestamps: (r.field_timestamps ?? {}) as Record<string, number>,
        tombstone: Boolean(r.tombstone),
        lastMentionedAtMs: r.last_mentioned_at ? new Date(String(r.last_mentioned_at)).getTime() : Date.now(),
        createdAtMs: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
        updatedAtMs: r.updated_at ? new Date(String(r.updated_at)).getTime() : Date.now(),
      }));
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async push(userId: string, memories: P3Memory[]): Promise<void> {
    if (memories.length === 0) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
      await client.query(
        'INSERT INTO p3_users (id, email, display_name) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
        [userId, '', 'Owner'],
      );
      for (const m of memories) {
        await client.query(
          `INSERT INTO p3_memories (
             id, user_id, memory_type, layer, content, summary, tags, importance,
             source_conversation_id, privacy_level, device_id, vector_clock,
             field_timestamps, tombstone, last_mentioned_at, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7::jsonb, $8,
             $9, $10, $11, $12::jsonb, $13::jsonb, $14,
             to_timestamp($15 / 1000.0), to_timestamp($16 / 1000.0), to_timestamp($17 / 1000.0)
           )
           ON CONFLICT (id) DO UPDATE SET
             memory_type = EXCLUDED.memory_type,
             layer = EXCLUDED.layer,
             content = EXCLUDED.content,
             summary = EXCLUDED.summary,
             tags = EXCLUDED.tags,
             importance = EXCLUDED.importance,
             privacy_level = EXCLUDED.privacy_level,
             device_id = EXCLUDED.device_id,
             vector_clock = EXCLUDED.vector_clock,
             field_timestamps = EXCLUDED.field_timestamps,
             tombstone = EXCLUDED.tombstone,
             last_mentioned_at = EXCLUDED.last_mentioned_at,
             updated_at = EXCLUDED.updated_at`,
          [
            m.id,
            userId,
            m.memoryType,
            m.layer,
            m.content,
            m.summary,
            JSON.stringify(m.tags),
            m.importance,
            m.sourceConversationId,
            m.privacyLevel,
            m.deviceId,
            JSON.stringify(m.vectorClock),
            JSON.stringify(m.fieldTimestamps),
            m.tombstone ? 1 : 0,
            m.lastMentionedAtMs,
            m.createdAtMs,
            m.updatedAtMs,
          ],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async wipeUser(userId: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
      await client.query('DELETE FROM p3_embeddings WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM p3_memories WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM p3_messages WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM p3_conversations WHERE user_id = $1', [userId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export interface SyncRunSummary {
  ok: boolean;
  adapterKind: IMemorySyncAdapter['kind'];
  pushed: number;
  pulled: number;
  conflictsResolved: number;
  tombstonesApplied: number;
  durationMs: number;
  error?: string;
}

const lastSyncCursorByUser = new Map<string, number>();

export function resolveActiveSyncAdapter(): IMemorySyncAdapter {
  const neonUrl = (
    getActiveNeonUrl() ||
    getUnlockedSecret('neonDatabaseUrl') ||
    process.env.NEON_DATABASE_URL ||
    ''
  ).trim();
  if (neonUrl && /^postgres(?:ql)?:\/\//i.test(neonUrl)) {
    return new NeonMemorySyncAdapter(neonUrl);
  }
  return {
    kind: 'none',
    pullSince: async () => [],
    push: async () => undefined,
    wipeUser: async () => undefined,
  };
}

export async function runMemorySync(input: {
  userId: string;
  deviceId?: string;
  adapter?: IMemorySyncAdapter;
  fullPull?: boolean;
}): Promise<SyncRunSummary> {
  const t0 = performance.now();
  const deviceId = input.deviceId ?? 'local-primary';
  const adapter = input.adapter ?? resolveActiveSyncAdapter();

  if (adapter.kind === 'none') {
    return {
      ok: true,
      adapterKind: 'none',
      pushed: 0,
      pulled: 0,
      conflictsResolved: 0,
      tombstonesApplied: 0,
      durationMs: Number((performance.now() - t0).toFixed(3)),
      error: 'Neon database not configured — operating cleanly on local SQLite cache.',
    };
  }

  let pushed = 0;
  let pulled = 0;
  let conflictsResolved = 0;
  let tombstonesApplied = 0;

  try {
    const sinceMs = input.fullPull ? 0 : (lastSyncCursorByUser.get(input.userId) ?? 0);
    const remoteRecords = await adapter.pullSince(input.userId, sinceMs);
    const toPush: P3Memory[] = [];

    for (const remote of remoteRecords) {
      const local = getP3Memory(input.userId, remote.id, true);
      if (!local) {
        saveMergedP3Memory(remote, false);
        pulled += 1;
        if (remote.tombstone) tombstonesApplied += 1;
      } else {
        const res = mergeMemoryRecords(local, remote);
        conflictsResolved += res.conflictsResolved;
        if (res.localChanged) {
          saveMergedP3Memory(res.merged, false);
          pulled += 1;
          if (res.merged.tombstone && !local.tombstone) tombstonesApplied += 1;
        }
        if (res.remoteChanged) {
          toPush.push(res.merged);
        } else {
          markP3MemoryClean(input.userId, local.id);
        }
      }
    }

    // Gather all locally dirty records (including tombstones)
    const dirtyLocal = listP3Memories({
      userId: input.userId,
      includeTombstoned: true,
      dirtyOnly: true,
      limit: 2000,
    });
    const pushMap = new Map<string, P3Memory>();
    for (const m of [...toPush, ...dirtyLocal]) pushMap.set(m.id, m);

    const pushBatch = Array.from(pushMap.values());
    if (pushBatch.length > 0) {
      await adapter.push(input.userId, pushBatch);
      for (const m of pushBatch) markP3MemoryClean(input.userId, m.id);
      pushed = pushBatch.length;
    }

    lastSyncCursorByUser.set(input.userId, Date.now());

    appendP3SyncLog({
      userId: input.userId,
      deviceId,
      direction: 'merge',
      tableName: 'p3_memories',
      outcome: 'ok',
      conflictsResolved,
      detail: `adapter=${adapter.kind} pushed=${pushed} pulled=${pulled} tombstones=${tombstonesApplied}`,
    });

    return {
      ok: true,
      adapterKind: adapter.kind,
      pushed,
      pulled,
      conflictsResolved,
      tombstonesApplied,
      durationMs: Number((performance.now() - t0).toFixed(3)),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appendP3SyncLog({
      userId: input.userId,
      deviceId,
      direction: 'merge',
      tableName: 'p3_memories',
      outcome: 'error',
      detail: message.slice(0, 240),
    });
    return {
      ok: false,
      adapterKind: adapter.kind,
      pushed,
      pulled,
      conflictsResolved,
      tombstonesApplied,
      durationMs: Number((performance.now() - t0).toFixed(3)),
      error: message.slice(0, 200),
    };
  }
}

export function registerCurrentDevice(userId: string, deviceId: string, name: string, platform?: string): P3Device {
  const vaultStatus = getVaultStatus();
  return upsertP3Device({
    deviceId,
    userId,
    name,
    platform,
    vaultKeyFingerprint: vaultStatus.keyFingerprint,
  });
}

export function revokeDeviceAndRotateVault(
  userId: string,
  deviceId: string,
): {
  revokedDevice: P3Device | null;
  vaultRotated: boolean;
  newKeyFingerprint: string | null;
  devices: P3Device[];
} {
  let newFingerprint: string | null = null;
  let vaultRotated = false;
  const status = getVaultStatus();

  if (status.initialized) {
    const rotated = rotateVaultKey({});
    newFingerprint = rotated.status.keyFingerprint;
    vaultRotated = true;
  } else {
    // Initialize a fresh rotated key envelope when revoking before initial setup
    const rotated = rotateVaultKey({});
    newFingerprint = rotated.status.keyFingerprint;
    vaultRotated = true;
  }

  const revokedDevice = markP3DeviceRevoked(userId, deviceId, newFingerprint);
  appendP3SyncLog({
    userId,
    deviceId,
    direction: 'revoke',
    tableName: 'p3_devices',
    recordId: deviceId,
    outcome: revokedDevice ? 'revoked_and_key_rotated' : 'not_found',
    detail: `New vault key fingerprint: ${newFingerprint ?? 'none'}`,
  });

  return {
    revokedDevice,
    vaultRotated,
    newKeyFingerprint: newFingerprint,
    devices: listP3Devices(userId),
  };
}
