import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import {
  ensureNeonSchemaReady,
  getNeonDb,
  isNeonDatabaseConfigured,
} from './index.ts';
import { memories, users, type MemoryRow, type UserRow } from './schema.ts';
import {
  listLocalRecords,
  localUpdateUserMemorySetting,
  localUpsertUser,
  softDeleteLocalRecord,
  upsertLocalRecord,
  getLocalRecord,
} from './sqliteStore.ts';
import {
  buildKeywordsString,
  formatRelativeDate,
  type MemoryWriteInput,
} from '../services/memoryHelpers.ts';
import type { MemoryCategory, MemoryItem } from '../types/jarvis.ts';

function scopeForUser(userId: number): string {
  return `uid_${userId}`;
}

function recordToMemoryRow(
  userId: number,
  recordId: string,
  payload: Record<string, unknown>,
  updatedAtMs: number,
): MemoryRow {
  const createdMs = typeof payload.createdAtMs === 'number' ? payload.createdAtMs : updatedAtMs;
  return {
    id: recordId,
    userId,
    category: String(payload.category ?? 'personal'),
    title: String(payload.title ?? ''),
    content: String(payload.content ?? ''),
    sourceLabel: String(payload.sourceLabel ?? 'Local SQLite'),
    isSensitive: Boolean(payload.isSensitive),
    keywords: String(payload.keywords ?? ''),
    projectGoal: typeof payload.projectGoal === 'string' ? payload.projectGoal : null,
    projectDecisions: typeof payload.projectDecisions === 'string' ? payload.projectDecisions : null,
    projectProgress: typeof payload.projectProgress === 'string' ? payload.projectProgress : null,
    projectNextSteps: typeof payload.projectNextSteps === 'string' ? payload.projectNextSteps : null,
    confidence: typeof payload.confidence === 'number' ? payload.confidence : 1.0,
    createdAt: new Date(createdMs),
    updatedAt: new Date(updatedAtMs),
  };
}

export function serializeMemoryRow(row: MemoryRow): MemoryItem & { updatedAtMs: number; keywords: string } {
  return {
    id: row.id,
    category: row.category as MemoryCategory,
    title: row.title,
    content: row.content,
    sourceLabel: row.sourceLabel,
    updatedAt: formatRelativeDate(row.updatedAt),
    updatedAtIso: row.updatedAt.toISOString(),
    updatedAtMs: row.updatedAt.getTime(),
    keywords: row.keywords,
    isSensitive: row.isSensitive,
    projectGoal: row.projectGoal ?? undefined,
    projectDecisions: row.projectDecisions ?? undefined,
    projectProgress: row.projectProgress ?? undefined,
    projectNextSteps: row.projectNextSteps ?? undefined,
    confidence: row.confidence,
  };
}

export async function getOrCreateUser(uid: string, email: string): Promise<UserRow> {
  // Always keep local SQLite owner record up-to-date for offline resilience
  const localUser = localUpsertUser(uid, email);

  if (!isNeonDatabaseConfigured()) {
    return localUser;
  }

  try {
    const ready = await ensureNeonSchemaReady();
    if (!ready) return localUser;
    const result = await getNeonDb()
      .insert(users)
      .values({ uid, email: email || '' })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: email || '', updatedAt: new Date() },
      })
      .returning();
    return result[0] ?? localUser;
  } catch (error) {
    console.warn('Neon user upsert unavailable — continuing with local SQLite:', error instanceof Error ? error.message : 'offline');
    return localUser;
  }
}

export async function updateUserMemorySettings(
  userId: number,
  autoMemoryExtraction: boolean,
): Promise<UserRow> {
  const localUpdated = localUpdateUserMemorySetting(userId, autoMemoryExtraction);
  if (!isNeonDatabaseConfigured()) {
    if (!localUpdated) {
      throw new Error('User record not found.');
    }
    return localUpdated;
  }

  try {
    const ready = await ensureNeonSchemaReady();
    if (!ready) {
      if (localUpdated) return localUpdated;
      throw new Error('User record not found.');
    }
    const [updated] = await getNeonDb()
      .update(users)
      .set({ autoMemoryExtraction, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    if (!updated) {
      if (localUpdated) return localUpdated;
      throw new Error('User record not found.');
    }
    return updated;
  } catch (error) {
    if (localUpdated) return localUpdated;
    console.error('Failed to update user memory settings:', error);
    throw new Error('Unable to save memory preference right now.', { cause: error });
  }
}

export async function listMemoriesForUser(
  userId: number,
  options?: { category?: MemoryCategory; query?: string },
) {
  const localRows = listLocalRecords({
    scopeKey: scopeForUser(userId),
    recordType: 'memory',
    includeDeleted: false,
  })
    .map((rec) => recordToMemoryRow(userId, rec.recordId, rec.payload, rec.updatedAtMs))
    .filter((row) => !options?.category || row.category === options.category);

  let rows: MemoryRow[] = localRows;

  if (isNeonDatabaseConfigured()) {
    try {
      const ready = await ensureNeonSchemaReady();
      if (ready) {
        const conditions = [eq(memories.userId, userId)];
        if (options?.category) {
          conditions.push(eq(memories.category, options.category));
        }

        const remoteRows = await getNeonDb()
          .select()
          .from(memories)
          .where(and(...conditions))
          .orderBy(desc(memories.updatedAt));

        // Merge local + remote by ID keeping the newest updatedAt so offline records never vanish
        const merged = new Map<string, MemoryRow>();
        for (const r of remoteRows) merged.set(r.id, r);
        for (const l of localRows) {
          const existing = merged.get(l.id);
          if (!existing || l.updatedAt.getTime() >= existing.updatedAt.getTime()) {
            merged.set(l.id, l);
          }
        }
        rows = Array.from(merged.values());
      }
    } catch (error) {
      console.warn('Neon unavailable while listing memories — using local SQLite:', error instanceof Error ? error.message : 'offline');
      rows = localRows;
    }
  }

  rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

  const q = (options?.query ?? '').trim().toLowerCase();
  const filtered = q
    ? rows.filter((row) => {
        const hay = [
          row.title,
          row.content,
          row.sourceLabel,
          row.keywords,
          row.projectGoal ?? '',
          row.projectDecisions ?? '',
          row.projectProgress ?? '',
          row.projectNextSteps ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : rows;

  return filtered.map(serializeMemoryRow);
}

export async function createMemoryForUser(userId: number, input: MemoryWriteInput) {
  const now = new Date();
  const id = `mem-${crypto.randomUUID()}`;
  const keywords = buildKeywordsString([
    input.title,
    input.content,
    input.projectGoal,
    input.projectDecisions,
    input.projectProgress,
    input.projectNextSteps,
  ]);

  const localPayload: Record<string, unknown> = {
    category: input.category,
    title: input.title,
    content: input.content,
    sourceLabel: input.sourceLabel,
    isSensitive: input.isSensitive,
    keywords,
    projectGoal: input.projectGoal ?? null,
    projectDecisions: input.projectDecisions ?? null,
    projectProgress: input.projectProgress ?? null,
    projectNextSteps: input.projectNextSteps ?? null,
    confidence: input.confidence ?? 1.0,
    createdAtMs: now.getTime(),
  };

  // Write local-first to persistent SQLite immediately so data survives offline/restarts
  const savedLocal = upsertLocalRecord({
    scopeKey: scopeForUser(userId),
    recordType: 'memory',
    recordId: id,
    payload: localPayload,
    title: input.title,
    keywords,
    updatedAtMs: now.getTime(),
    syncStatus: 'pending',
  });

  if (!isNeonDatabaseConfigured()) {
    return serializeMemoryRow(
      recordToMemoryRow(userId, id, savedLocal.payload, savedLocal.updatedAtMs),
    );
  }

  try {
    const ready = await ensureNeonSchemaReady();
    if (!ready) {
      return serializeMemoryRow(
        recordToMemoryRow(userId, id, savedLocal.payload, savedLocal.updatedAtMs),
      );
    }
    const [row] = await getNeonDb()
      .insert(memories)
      .values({
        id,
        userId,
        category: input.category,
        title: input.title,
        content: input.content,
        sourceLabel: input.sourceLabel,
        isSensitive: input.isSensitive,
        keywords,
        projectGoal: input.projectGoal ?? null,
        projectDecisions: input.projectDecisions ?? null,
        projectProgress: input.projectProgress ?? null,
        projectNextSteps: input.projectNextSteps ?? null,
        confidence: input.confidence ?? 1.0,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    upsertLocalRecord({
      scopeKey: scopeForUser(userId),
      recordType: 'memory',
      recordId: id,
      payload: localPayload,
      title: input.title,
      keywords,
      version: savedLocal.version,
      updatedAtMs: now.getTime(),
      syncStatus: 'synced',
    });

    return serializeMemoryRow(row);
  } catch (error) {
    console.warn('Neon insert failed — record preserved locally in SQLite as pending:', error instanceof Error ? error.message : 'offline');
    return serializeMemoryRow(
      recordToMemoryRow(userId, id, savedLocal.payload, savedLocal.updatedAtMs),
    );
  }
}

export async function updateMemoryForUser(
  userId: number,
  memoryId: string,
  input: MemoryWriteInput,
) {
  const now = new Date();
  const keywords = buildKeywordsString([
    input.title,
    input.content,
    input.projectGoal,
    input.projectDecisions,
    input.projectProgress,
    input.projectNextSteps,
  ]);

  const existingLocal = getLocalRecord(scopeForUser(userId), 'memory', memoryId);
  const localPayload: Record<string, unknown> = {
    category: input.category,
    title: input.title,
    content: input.content,
    sourceLabel: input.sourceLabel,
    isSensitive: input.isSensitive,
    keywords,
    projectGoal: input.projectGoal ?? null,
    projectDecisions: input.projectDecisions ?? null,
    projectProgress: input.projectProgress ?? null,
    projectNextSteps: input.projectNextSteps ?? null,
    confidence: input.confidence ?? 1.0,
    createdAtMs:
      typeof existingLocal?.payload.createdAtMs === 'number'
        ? existingLocal.payload.createdAtMs
        : now.getTime(),
  };

  if (!isNeonDatabaseConfigured()) {
    if (!existingLocal || existingLocal.deleted) {
      return null;
    }
    const saved = upsertLocalRecord({
      scopeKey: scopeForUser(userId),
      recordType: 'memory',
      recordId: memoryId,
      payload: localPayload,
      title: input.title,
      keywords,
      updatedAtMs: now.getTime(),
      syncStatus: 'pending',
    });
    return serializeMemoryRow(recordToMemoryRow(userId, memoryId, saved.payload, saved.updatedAtMs));
  }

  try {
    const ready = await ensureNeonSchemaReady();
    if (!ready) {
      if (!existingLocal || existingLocal.deleted) return null;
      const saved = upsertLocalRecord({
        scopeKey: scopeForUser(userId),
        recordType: 'memory',
        recordId: memoryId,
        payload: localPayload,
        title: input.title,
        keywords,
        updatedAtMs: now.getTime(),
        syncStatus: 'pending',
      });
      return serializeMemoryRow(recordToMemoryRow(userId, memoryId, saved.payload, saved.updatedAtMs));
    }
    const [row] = await getNeonDb()
      .update(memories)
      .set({
        category: input.category,
        title: input.title,
        content: input.content,
        sourceLabel: input.sourceLabel,
        isSensitive: input.isSensitive,
        keywords,
        projectGoal: input.projectGoal ?? null,
        projectDecisions: input.projectDecisions ?? null,
        projectProgress: input.projectProgress ?? null,
        projectNextSteps: input.projectNextSteps ?? null,
        confidence: input.confidence ?? 1.0,
        updatedAt: now,
      })
      .where(and(eq(memories.id, memoryId), eq(memories.userId, userId)))
      .returning();

    if (row) {
      upsertLocalRecord({
        scopeKey: scopeForUser(userId),
        recordType: 'memory',
        recordId: memoryId,
        payload: localPayload,
        title: input.title,
        keywords,
        updatedAtMs: now.getTime(),
        syncStatus: 'synced',
      });
    }

    return row ? serializeMemoryRow(row) : null;
  } catch (error) {
    console.warn('Neon update failed — updating local SQLite as pending:', error instanceof Error ? error.message : 'offline');
    if (!existingLocal || existingLocal.deleted) return null;
    const saved = upsertLocalRecord({
      scopeKey: scopeForUser(userId),
      recordType: 'memory',
      recordId: memoryId,
      payload: localPayload,
      title: input.title,
      keywords,
      updatedAtMs: now.getTime(),
      syncStatus: 'pending',
    });
    return serializeMemoryRow(recordToMemoryRow(userId, memoryId, saved.payload, saved.updatedAtMs));
  }
}

export async function deleteMemoryForUser(userId: number, memoryId: string): Promise<boolean> {
  const localDeleted = softDeleteLocalRecord(scopeForUser(userId), 'memory', memoryId);

  if (!isNeonDatabaseConfigured()) {
    return localDeleted;
  }

  try {
    const ready = await ensureNeonSchemaReady();
    if (!ready) return localDeleted;
    const deleted = await getNeonDb()
      .delete(memories)
      .where(and(eq(memories.id, memoryId), eq(memories.userId, userId)))
      .returning({ id: memories.id });
    return deleted.length > 0 || localDeleted;
  } catch (error) {
    console.warn('Neon delete failed — marked locally for sync:', error instanceof Error ? error.message : 'offline');
    return localDeleted;
  }
}

export async function clearMemoriesForUser(userId: number): Promise<number> {
  const localRecords = listLocalRecords({
    scopeKey: scopeForUser(userId),
    recordType: 'memory',
    includeDeleted: false,
  });
  for (const rec of localRecords) {
    softDeleteLocalRecord(scopeForUser(userId), 'memory', rec.recordId);
  }

  if (!isNeonDatabaseConfigured()) {
    return localRecords.length;
  }

  try {
    const ready = await ensureNeonSchemaReady();
    if (!ready) return localRecords.length;
    const deleted = await getNeonDb()
      .delete(memories)
      .where(eq(memories.userId, userId))
      .returning({ id: memories.id });
    return Math.max(deleted.length, localRecords.length);
  } catch (error) {
    console.warn('Neon clear failed — local records marked pending deletion:', error instanceof Error ? error.message : 'offline');
    return localRecords.length;
  }
}
