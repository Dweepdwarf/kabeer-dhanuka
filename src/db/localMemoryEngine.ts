import crypto from 'node:crypto';
import {
  getLocalRecord,
  listLocalRecords,
  localGetUserById,
  localUpdateUserMemoryPreferences,
  softDeleteLocalRecord,
  upsertLocalRecord,
} from './sqliteStore.ts';
import { buildKeywordsString, containsSensitiveSecret } from '../services/memoryHelpers.ts';
import type {
  ConversationSummaryRecord,
  EmotionKey,
  EmotionalContextMemoryRecord,
  EmotionalInteractionPatternRecord,
  KnowledgeMemoryRecord,
  MemoryCentreSnapshot,
  MemoryConflictRecord,
  MemoryConflictStatus,
  MemorySourceType,
  MemoryTableName,
  MemoryTimelineEntry,
  MemoryVersionRecord,
  PersonalMemoryRecord,
  ProjectMemoryRecord,
  ProjectRecord,
  ProjectTaskRecord,
  UserPreferenceRecord,
} from '../types/jarvis.ts';

function scopeKeyForUser(userId: number): string {
  return `uid_${userId}`;
}

function clampUnit(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

function assertNoSecret(fields: Array<string | null | undefined>, contextLabel: string): void {
  const combined = fields.filter(Boolean).join('\n');
  const check = containsSensitiveSecret(combined);
  if (check.hasSecret) {
    throw new Error(
      `SECRET_BLOCKED: Refused to store ${contextLabel} containing a secret. ${check.reason ?? ''}`.trim(),
    );
  }
}

export function localRecordVersion(params: {
  userId: number;
  memoryTable: MemoryTableName;
  memoryId: string;
  versionNumber: number;
  snapshot: Record<string, unknown>;
  changeReason?: string;
  changedBy?: 'user' | 'jarvis' | 'system';
}): void {
  const id = `mv-${crypto.randomUUID()}`;
  const now = Date.now();
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'memory_version',
    recordId: id,
    payload: {
      memoryTable: params.memoryTable,
      memoryId: params.memoryId,
      versionNumber: params.versionNumber,
      snapshot: params.snapshot,
      changeReason: params.changeReason ?? 'updated',
      changedBy: params.changedBy ?? 'user',
      createdAtIso: new Date(now).toISOString(),
    },
    updatedAtMs: now,
    syncStatus: 'pending',
  });
}

export function localGetMemoryVersions(
  userId: number,
  memoryTable: string,
  memoryId: string,
): MemoryVersionRecord[] {
  return listLocalRecords({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'memory_version',
    includeDeleted: false,
  })
    .filter(
      (r) =>
        String(r.payload.memoryTable) === memoryTable && String(r.payload.memoryId) === memoryId,
    )
    .sort((a, b) => Number(b.payload.versionNumber ?? 0) - Number(a.payload.versionNumber ?? 0))
    .map((r) => ({
      id: r.recordId,
      memoryTable: String(r.payload.memoryTable) as MemoryTableName,
      memoryId: String(r.payload.memoryId),
      versionNumber: Number(r.payload.versionNumber ?? 1),
      snapshot:
        r.payload.snapshot && typeof r.payload.snapshot === 'object'
          ? (r.payload.snapshot as Record<string, unknown>)
          : {},
      changeReason: String(r.payload.changeReason ?? 'updated'),
      changedBy: String(r.payload.changedBy ?? 'user'),
      createdAtIso:
        typeof r.payload.createdAtIso === 'string'
          ? r.payload.createdAtIso
          : new Date(r.updatedAtMs).toISOString(),
    }));
}

export function localRecordFeedback(params: {
  userId: number;
  memoryTable: string;
  memoryId: string;
  feedbackType: 'helpful' | 'unhelpful' | 'outdated' | 'incorrect';
  comment?: string;
}): void {
  const id = `mf-${crypto.randomUUID()}`;
  const now = Date.now();
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'memory_feedback',
    recordId: id,
    payload: {
      memoryTable: params.memoryTable,
      memoryId: params.memoryId,
      feedbackType: params.feedbackType,
      comment: params.comment ?? null,
      createdAtIso: new Date(now).toISOString(),
    },
    updatedAtMs: now,
    syncStatus: 'pending',
  });
}

export function localUpdateUserMemoryPreferencesSafe(
  userId: number,
  patch: {
    autoMemoryExtraction?: boolean;
    emotionalMemoryEnabled?: boolean;
    retentionDaysShortTerm?: number;
  },
) {
  return localUpdateUserMemoryPreferences(userId, patch);
}

// ── Personal memories ────────────────────────────────────────────────────────

function mapPersonal(recordId: string, p: Record<string, unknown>, updatedAtMs: number): PersonalMemoryRecord {
  return {
    id: recordId,
    categorySlug: String(p.categorySlug ?? 'personal'),
    title: String(p.title ?? ''),
    content: String(p.content ?? ''),
    memoryKind: (p.memoryKind as PersonalMemoryRecord['memoryKind']) || 'fact',
    isSensitive: Boolean(p.isSensitive),
    userApproved: p.userApproved !== false,
    importance: typeof p.importance === 'number' ? p.importance : 0.75,
    confidence: typeof p.confidence === 'number' ? p.confidence : 0.9,
    sourceType: (p.sourceType as MemorySourceType) || 'explicit',
    sourceLabel: String(p.sourceLabel ?? 'Local SQLite'),
    inferenceReason: typeof p.inferenceReason === 'string' ? p.inferenceReason : null,
    retrievalCount: typeof p.retrievalCount === 'number' ? p.retrievalCount : 0,
    version: typeof p.version === 'number' ? p.version : 1,
    conflictStatus: (p.conflictStatus as MemoryConflictStatus) || 'none',
    conflictingWithId: typeof p.conflictingWithId === 'string' ? p.conflictingWithId : null,
    createdAtIso:
      typeof p.createdAtIso === 'string' ? p.createdAtIso : new Date(updatedAtMs).toISOString(),
    updatedAtIso: new Date(updatedAtMs).toISOString(),
  };
}

export function localCreatePersonalMemory(params: {
  userId: number;
  title: string;
  content: string;
  categorySlug?: string;
  memoryKind?: PersonalMemoryRecord['memoryKind'];
  isSensitive?: boolean;
  userApproved?: boolean;
  importance?: number;
  confidence?: number;
  sourceType?: MemorySourceType;
  sourceLabel?: string;
  inferenceReason?: string;
  idOverride?: string;
  syncStatus?: 'pending' | 'synced';
}): PersonalMemoryRecord {
  assertNoSecret([params.title, params.content], 'personal memory');
  const now = Date.now();
  const id = params.idOverride ?? `pm-${crypto.randomUUID()}`;
  const keywords = buildKeywordsString([params.title, params.content]);
  const payload: Record<string, unknown> = {
    categorySlug: slugify(params.categorySlug || 'personal') || 'personal',
    title: params.title.trim().slice(0, 140),
    content: params.content.trim().slice(0, 2000),
    memoryKind: params.memoryKind ?? 'fact',
    isSensitive: params.isSensitive === true,
    userApproved: params.userApproved !== false,
    importance: clampUnit(params.importance, 0.75),
    confidence: clampUnit(params.confidence, 0.9),
    sourceType: params.sourceType ?? 'explicit',
    sourceLabel: params.sourceLabel?.trim().slice(0, 80) || 'Saved note',
    inferenceReason: params.inferenceReason ?? null,
    keywords,
    retrievalCount: 0,
    version: 1,
    conflictStatus: 'none',
    conflictingWithId: null,
    createdAtIso: new Date(now).toISOString(),
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'personal_memory',
    recordId: id,
    payload,
    title: String(payload.title),
    keywords,
    version: 1,
    updatedAtMs: now,
    syncStatus: params.syncStatus ?? 'pending',
  });
  localRecordVersion({
    userId: params.userId,
    memoryTable: 'personal_memories',
    memoryId: id,
    versionNumber: 1,
    snapshot: payload,
    changeReason: 'created',
    changedBy: 'user',
  });
  return mapPersonal(id, payload, now);
}

export function localUpdatePersonalMemory(
  userId: number,
  memoryId: string,
  patch: {
    title?: string;
    content?: string;
    categorySlug?: string;
    importance?: number;
    confidence?: number;
    userApproved?: boolean;
  },
): PersonalMemoryRecord | null {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'personal_memory', memoryId);
  if (!existing || existing.deleted) return null;
  const nextTitle = (patch.title ?? String(existing.payload.title ?? '')).trim().slice(0, 140);
  const nextContent = (patch.content ?? String(existing.payload.content ?? '')).trim().slice(0, 2000);
  assertNoSecret([nextTitle, nextContent], 'personal memory');
  const nextVersion = Number(existing.payload.version ?? existing.version ?? 1) + 1;
  const now = Date.now();
  const keywords = buildKeywordsString([nextTitle, nextContent]);
  const payload: Record<string, unknown> = {
    ...existing.payload,
    title: nextTitle,
    content: nextContent,
    categorySlug: patch.categorySlug
      ? slugify(patch.categorySlug) || 'personal'
      : String(existing.payload.categorySlug ?? 'personal'),
    importance:
      patch.importance !== undefined
        ? clampUnit(patch.importance, 0.75)
        : Number(existing.payload.importance ?? 0.75),
    confidence:
      patch.confidence !== undefined
        ? clampUnit(patch.confidence, 0.9)
        : Number(existing.payload.confidence ?? 0.9),
    userApproved:
      patch.userApproved !== undefined
        ? patch.userApproved
        : existing.payload.userApproved !== false,
    keywords,
    version: nextVersion,
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'personal_memory',
    recordId: memoryId,
    payload,
    title: nextTitle,
    keywords,
    version: nextVersion,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  localRecordVersion({
    userId,
    memoryTable: 'personal_memories',
    memoryId,
    versionNumber: nextVersion,
    snapshot: payload,
    changeReason: 'updated',
    changedBy: 'user',
  });
  return mapPersonal(memoryId, payload, now);
}

export function localDeletePersonalMemory(userId: number, memoryId: string): boolean {
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'personal_memory', memoryId);
}

// ── Knowledge memories ───────────────────────────────────────────────────────

function mapKnowledge(recordId: string, p: Record<string, unknown>, updatedAtMs: number): KnowledgeMemoryRecord {
  return {
    id: recordId,
    categorySlug: String(p.categorySlug ?? 'reference'),
    title: String(p.title ?? ''),
    content: String(p.content ?? ''),
    knowledgeType: (p.knowledgeType as KnowledgeMemoryRecord['knowledgeType']) || 'note',
    sourceReference: typeof p.sourceReference === 'string' ? p.sourceReference : null,
    summary: typeof p.summary === 'string' ? p.summary : null,
    importance: typeof p.importance === 'number' ? p.importance : 0.7,
    confidence: typeof p.confidence === 'number' ? p.confidence : 0.95,
    sourceType: (p.sourceType as MemorySourceType) || 'explicit',
    sourceLabel: String(p.sourceLabel ?? 'Knowledge note'),
    retrievalCount: typeof p.retrievalCount === 'number' ? p.retrievalCount : 0,
    version: typeof p.version === 'number' ? p.version : 1,
    conflictStatus: (p.conflictStatus as MemoryConflictStatus) || 'none',
    createdAtIso:
      typeof p.createdAtIso === 'string' ? p.createdAtIso : new Date(updatedAtMs).toISOString(),
    updatedAtIso: new Date(updatedAtMs).toISOString(),
  };
}

export function localCreateKnowledgeMemory(params: {
  userId: number;
  title: string;
  content: string;
  categorySlug?: string;
  knowledgeType?: KnowledgeMemoryRecord['knowledgeType'];
  sourceReference?: string;
  summary?: string;
  importance?: number;
  sourceType?: MemorySourceType;
  sourceLabel?: string;
  idOverride?: string;
  syncStatus?: 'pending' | 'synced';
}): KnowledgeMemoryRecord {
  assertNoSecret([params.title, params.content, params.summary], 'knowledge memory');
  const now = Date.now();
  const id = params.idOverride ?? `km-${crypto.randomUUID()}`;
  const keywords = buildKeywordsString([params.title, params.content, params.summary ?? '']);
  const payload: Record<string, unknown> = {
    categorySlug: slugify(params.categorySlug || 'reference') || 'reference',
    title: params.title.trim().slice(0, 140),
    content: params.content.trim().slice(0, 4000),
    knowledgeType: params.knowledgeType ?? 'note',
    sourceReference: params.sourceReference?.trim().slice(0, 260) || null,
    summary: params.summary?.trim().slice(0, 600) || null,
    importance: clampUnit(params.importance, 0.7),
    confidence: 0.95,
    sourceType: params.sourceType ?? 'explicit',
    sourceLabel: params.sourceLabel?.trim().slice(0, 80) || 'Knowledge note',
    keywords,
    retrievalCount: 0,
    version: 1,
    createdAtIso: new Date(now).toISOString(),
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'knowledge',
    recordId: id,
    payload,
    title: String(payload.title),
    keywords,
    version: 1,
    updatedAtMs: now,
    syncStatus: params.syncStatus ?? 'pending',
  });
  localRecordVersion({
    userId: params.userId,
    memoryTable: 'knowledge_memories',
    memoryId: id,
    versionNumber: 1,
    snapshot: payload,
    changeReason: 'created',
    changedBy: 'user',
  });
  return mapKnowledge(id, payload, now);
}

export function localUpdateKnowledgeMemory(
  userId: number,
  memoryId: string,
  patch: {
    title?: string;
    content?: string;
    summary?: string;
    sourceReference?: string;
    importance?: number;
  },
): KnowledgeMemoryRecord | null {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'knowledge', memoryId);
  if (!existing || existing.deleted) return null;
  const nextTitle = (patch.title ?? String(existing.payload.title ?? '')).trim().slice(0, 140);
  const nextContent = (patch.content ?? String(existing.payload.content ?? '')).trim().slice(0, 4000);
  assertNoSecret([nextTitle, nextContent, patch.summary], 'knowledge memory');
  const nextVersion = Number(existing.payload.version ?? existing.version ?? 1) + 1;
  const now = Date.now();
  const payload: Record<string, unknown> = {
    ...existing.payload,
    title: nextTitle,
    content: nextContent,
    summary: patch.summary !== undefined ? patch.summary.trim().slice(0, 600) : existing.payload.summary,
    sourceReference:
      patch.sourceReference !== undefined
        ? patch.sourceReference.trim().slice(0, 260)
        : existing.payload.sourceReference,
    importance:
      patch.importance !== undefined
        ? clampUnit(patch.importance, 0.7)
        : Number(existing.payload.importance ?? 0.7),
    keywords: buildKeywordsString([nextTitle, nextContent, String(patch.summary ?? existing.payload.summary ?? '')]),
    version: nextVersion,
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'knowledge',
    recordId: memoryId,
    payload,
    title: nextTitle,
    keywords: String(payload.keywords),
    version: nextVersion,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  return mapKnowledge(memoryId, payload, now);
}

export function localDeleteKnowledgeMemory(userId: number, memoryId: string): boolean {
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'knowledge', memoryId);
}

// ── Preferences ──────────────────────────────────────────────────────────────

function mapPreference(recordId: string, p: Record<string, unknown>, updatedAtMs: number): UserPreferenceRecord {
  return {
    id: recordId,
    preferenceKey: String(p.preferenceKey ?? recordId),
    category: (p.category as UserPreferenceRecord['category']) || 'communication',
    label: String(p.label ?? ''),
    value: String(p.value ?? ''),
    rationale: typeof p.rationale === 'string' ? p.rationale : null,
    userApproved: p.userApproved !== false,
    importance: typeof p.importance === 'number' ? p.importance : 0.85,
    confidence: typeof p.confidence === 'number' ? p.confidence : 0.95,
    sourceType: (p.sourceType as MemorySourceType) || 'explicit',
    sourceLabel: String(p.sourceLabel ?? 'User preference'),
    retrievalCount: typeof p.retrievalCount === 'number' ? p.retrievalCount : 0,
    version: typeof p.version === 'number' ? p.version : 1,
    createdAtIso:
      typeof p.createdAtIso === 'string' ? p.createdAtIso : new Date(updatedAtMs).toISOString(),
    updatedAtIso: new Date(updatedAtMs).toISOString(),
  };
}

export function localUpsertUserPreference(params: {
  userId: number;
  preferenceKey?: string;
  category?: UserPreferenceRecord['category'];
  label: string;
  value: string;
  rationale?: string;
  sourceType?: MemorySourceType;
  sourceLabel?: string;
  idOverride?: string;
  syncStatus?: 'pending' | 'synced';
}): UserPreferenceRecord {
  assertNoSecret([params.label, params.value, params.rationale], 'preference');
  const key = slugify(params.preferenceKey || params.label) || `pref_${Date.now()}`;
  const existing = listLocalRecords({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'preference',
    includeDeleted: false,
  }).find((r) => String(r.payload.preferenceKey) === key);

  const now = Date.now();
  const id = params.idOverride ?? existing?.recordId ?? `pref-${crypto.randomUUID()}`;
  const version = existing ? Number(existing.payload.version ?? existing.version ?? 1) + 1 : 1;
  const payload: Record<string, unknown> = {
    preferenceKey: key,
    category: params.category ?? 'communication',
    label: params.label.trim().slice(0, 120),
    value: params.value.trim().slice(0, 600),
    rationale: params.rationale?.trim().slice(0, 400) || null,
    userApproved: true,
    importance: 0.85,
    confidence: 0.95,
    sourceType: params.sourceType ?? 'explicit',
    sourceLabel: params.sourceLabel?.trim().slice(0, 80) || 'User preference',
    retrievalCount: Number(existing?.payload.retrievalCount ?? 0),
    version,
    createdAtIso: existing?.payload.createdAtIso ?? new Date(now).toISOString(),
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'preference',
    recordId: id,
    payload,
    version,
    updatedAtMs: now,
    syncStatus: params.syncStatus ?? 'pending',
  });
  return mapPreference(id, payload, now);
}

export function localDeleteUserPreference(userId: number, prefId: string): boolean {
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'preference', prefId);
}

// ── Projects, tasks & project memories ───────────────────────────────────────

export function localListProjects(userId: number): ProjectRecord[] {
  const scope = scopeKeyForUser(userId);
  const projRecs = listLocalRecords({ scopeKey: scope, recordType: 'project', includeDeleted: false });
  const taskRecs = listLocalRecords({ scopeKey: scope, recordType: 'project_task', includeDeleted: false });
  const memRecs = listLocalRecords({ scopeKey: scope, recordType: 'project_memory', includeDeleted: false });

  return projRecs
    .map((r) => {
      const p = r.payload;
      const tasks: ProjectTaskRecord[] = taskRecs
        .filter((t) => String(t.payload.projectId) === r.recordId)
        .map((t) => ({
          id: t.recordId,
          projectId: r.recordId,
          title: String(t.payload.title ?? ''),
          status: (t.payload.status as ProjectTaskRecord['status']) || 'pending',
          priority: (t.payload.priority as ProjectTaskRecord['priority']) || 'medium',
          notes: String(t.payload.notes ?? ''),
          completedAtIso: typeof t.payload.completedAtIso === 'string' ? t.payload.completedAtIso : null,
          createdAtIso:
            typeof t.payload.createdAtIso === 'string'
              ? t.payload.createdAtIso
              : new Date(t.updatedAtMs).toISOString(),
          updatedAtIso: new Date(t.updatedAtMs).toISOString(),
        }));

      const memories: ProjectMemoryRecord[] = memRecs
        .filter((m) => String(m.payload.projectId) === r.recordId)
        .map((m) => ({
          id: m.recordId,
          projectId: r.recordId,
          title: String(m.payload.title ?? ''),
          content: String(m.payload.content ?? ''),
          memoryType: (m.payload.memoryType as ProjectMemoryRecord['memoryType']) || 'note',
          importance: typeof m.payload.importance === 'number' ? m.payload.importance : 0.7,
          confidence: typeof m.payload.confidence === 'number' ? m.payload.confidence : 0.9,
          sourceType: (m.payload.sourceType as MemorySourceType) || 'auto_extracted',
          sourceLabel: String(m.payload.sourceLabel ?? 'Project note'),
          retrievalCount: typeof m.payload.retrievalCount === 'number' ? m.payload.retrievalCount : 0,
          version: typeof m.payload.version === 'number' ? m.payload.version : 1,
          conflictStatus: (m.payload.conflictStatus as MemoryConflictStatus) || 'none',
          createdAtIso:
            typeof m.payload.createdAtIso === 'string'
              ? m.payload.createdAtIso
              : new Date(m.updatedAtMs).toISOString(),
          updatedAtIso: new Date(m.updatedAtMs).toISOString(),
        }));

      return {
        id: r.recordId,
        name: String(p.name ?? 'Untitled project'),
        purpose: String(p.purpose ?? ''),
        requirements: String(p.requirements ?? ''),
        goals: String(p.goals ?? ''),
        decisions: String(p.decisions ?? ''),
        filesResources: Array.isArray(p.filesResources) ? (p.filesResources as string[]) : [],
        problems: String(p.problems ?? ''),
        previousAttempts: String(p.previousAttempts ?? ''),
        currentProgress: String(p.currentProgress ?? ''),
        nextSteps: String(p.nextSteps ?? ''),
        versionNumber: Number(p.versionNumber ?? r.version ?? 1),
        status: (p.status as ProjectRecord['status']) || 'active',
        lastAccessedAtIso:
          typeof p.lastAccessedAtIso === 'string'
            ? p.lastAccessedAtIso
            : new Date(r.updatedAtMs).toISOString(),
        createdAtIso:
          typeof p.createdAtIso === 'string'
            ? p.createdAtIso
            : new Date(r.updatedAtMs).toISOString(),
        updatedAtIso: new Date(r.updatedAtMs).toISOString(),
        tasks,
        memories,
      } satisfies ProjectRecord;
    })
    .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

export function localCreateProject(params: {
  userId: number;
  name: string;
  purpose?: string;
  requirements?: string;
  goals?: string;
  decisions?: string;
  filesResources?: string[];
  problems?: string;
  previousAttempts?: string;
  currentProgress?: string;
  nextSteps?: string;
  status?: ProjectRecord['status'];
  idOverride?: string;
  syncStatus?: 'pending' | 'synced';
}): ProjectRecord {
  assertNoSecret(
    [params.name, params.purpose, params.requirements, params.goals, params.decisions],
    'project',
  );
  const now = Date.now();
  const id = params.idOverride ?? `prj-${crypto.randomUUID()}`;
  const iso = new Date(now).toISOString();
  const payload: Record<string, unknown> = {
    name: params.name.trim().slice(0, 140),
    purpose: (params.purpose ?? '').trim().slice(0, 1000),
    requirements: (params.requirements ?? '').trim().slice(0, 1500),
    goals: (params.goals ?? '').trim().slice(0, 1500),
    decisions: (params.decisions ?? '').trim().slice(0, 1500),
    filesResources: Array.isArray(params.filesResources) ? params.filesResources.slice(0, 50) : [],
    problems: (params.problems ?? '').trim().slice(0, 1200),
    previousAttempts: (params.previousAttempts ?? '').trim().slice(0, 1200),
    currentProgress: (params.currentProgress ?? '').trim().slice(0, 1200),
    nextSteps: (params.nextSteps ?? '').trim().slice(0, 1200),
    versionNumber: 1,
    status: params.status ?? 'active',
    lastAccessedAtIso: iso,
    createdAtIso: iso,
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'project',
    recordId: id,
    payload,
    title: String(payload.name),
    version: 1,
    updatedAtMs: now,
    syncStatus: params.syncStatus ?? 'pending',
  });
  localRecordVersion({
    userId: params.userId,
    memoryTable: 'projects',
    memoryId: id,
    versionNumber: 1,
    snapshot: payload,
    changeReason: 'created',
    changedBy: 'user',
  });
  return localListProjects(params.userId).find((p) => p.id === id)!;
}

export function localUpdateProject(
  userId: number,
  projectId: string,
  patch: Partial<Omit<ProjectRecord, 'id' | 'tasks' | 'memories' | 'createdAtIso' | 'updatedAtIso'>>,
): ProjectRecord | null {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'project', projectId);
  if (!existing || existing.deleted) return null;
  assertNoSecret([patch.name, patch.purpose, patch.requirements, patch.goals, patch.decisions], 'project');
  const now = Date.now();
  const nextVersion = Number(existing.payload.versionNumber ?? existing.version ?? 1) + 1;
  const payload: Record<string, unknown> = {
    ...existing.payload,
    ...patch,
    versionNumber: nextVersion,
    lastAccessedAtIso: new Date(now).toISOString(),
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'project',
    recordId: projectId,
    payload,
    title: String(payload.name ?? ''),
    version: nextVersion,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  localRecordVersion({
    userId,
    memoryTable: 'projects',
    memoryId: projectId,
    versionNumber: nextVersion,
    snapshot: payload,
    changeReason: 'updated',
    changedBy: 'user',
  });
  return localListProjects(userId).find((p) => p.id === projectId) ?? null;
}

export function localDeleteProject(userId: number, projectId: string): boolean {
  const scope = scopeKeyForUser(userId);
  for (const t of listLocalRecords({ scopeKey: scope, recordType: 'project_task', includeDeleted: false })) {
    if (String(t.payload.projectId) === projectId) softDeleteLocalRecord(scope, 'project_task', t.recordId);
  }
  for (const m of listLocalRecords({ scopeKey: scope, recordType: 'project_memory', includeDeleted: false })) {
    if (String(m.payload.projectId) === projectId) softDeleteLocalRecord(scope, 'project_memory', m.recordId);
  }
  return softDeleteLocalRecord(scope, 'project', projectId);
}

export function localAddProjectTask(params: {
  userId: number;
  projectId: string;
  title: string;
  priority?: ProjectTaskRecord['priority'];
  notes?: string;
  status?: ProjectTaskRecord['status'];
  idOverride?: string;
}): ProjectTaskRecord {
  const now = Date.now();
  const id = params.idOverride ?? `pt-${crypto.randomUUID()}`;
  const iso = new Date(now).toISOString();
  const payload: Record<string, unknown> = {
    projectId: params.projectId,
    title: params.title.trim().slice(0, 200),
    status: params.status ?? 'pending',
    priority: params.priority ?? 'medium',
    notes: (params.notes ?? '').trim().slice(0, 800),
    completedAtIso: params.status === 'completed' ? iso : null,
    createdAtIso: iso,
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'project_task',
    recordId: id,
    payload,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  return {
    id,
    projectId: params.projectId,
    title: String(payload.title),
    status: payload.status as ProjectTaskRecord['status'],
    priority: payload.priority as ProjectTaskRecord['priority'],
    notes: String(payload.notes),
    completedAtIso: payload.completedAtIso as string | null,
    createdAtIso: iso,
    updatedAtIso: iso,
  };
}

export function localUpdateProjectTask(
  userId: number,
  projectId: string,
  taskId: string,
  patch: {
    title?: string;
    status?: ProjectTaskRecord['status'];
    priority?: ProjectTaskRecord['priority'];
    notes?: string;
  },
): ProjectTaskRecord | null {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'project_task', taskId);
  if (!existing || existing.deleted || String(existing.payload.projectId) !== projectId) return null;
  const now = Date.now();
  const nextStatus = patch.status ?? (existing.payload.status as ProjectTaskRecord['status']) ?? 'pending';
  const payload: Record<string, unknown> = {
    ...existing.payload,
    title: patch.title !== undefined ? patch.title.trim().slice(0, 200) : existing.payload.title,
    status: nextStatus,
    priority: patch.priority ?? existing.payload.priority ?? 'medium',
    notes: patch.notes !== undefined ? patch.notes.trim().slice(0, 800) : existing.payload.notes,
    completedAtIso:
      nextStatus === 'completed'
        ? existing.payload.completedAtIso ?? new Date(now).toISOString()
        : null,
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'project_task',
    recordId: taskId,
    payload,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  return {
    id: taskId,
    projectId,
    title: String(payload.title),
    status: nextStatus,
    priority: payload.priority as ProjectTaskRecord['priority'],
    notes: String(payload.notes),
    completedAtIso: payload.completedAtIso as string | null,
    createdAtIso: String(payload.createdAtIso ?? new Date(now).toISOString()),
    updatedAtIso: new Date(now).toISOString(),
  };
}

export function localDeleteProjectTask(userId: number, projectId: string, taskId: string): boolean {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'project_task', taskId);
  if (!existing || String(existing.payload.projectId) !== projectId) return false;
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'project_task', taskId);
}

export function localAddProjectMemoryNote(params: {
  userId: number;
  projectId: string;
  title: string;
  content: string;
  memoryType?: ProjectMemoryRecord['memoryType'];
  sourceType?: MemorySourceType;
  sourceLabel?: string;
  importance?: number;
}): ProjectMemoryRecord {
  assertNoSecret([params.title, params.content], 'project note');
  const now = Date.now();
  const id = `prjm-${crypto.randomUUID()}`;
  const iso = new Date(now).toISOString();
  const keywords = buildKeywordsString([params.title, params.content]);
  const payload: Record<string, unknown> = {
    projectId: params.projectId,
    title: params.title.trim().slice(0, 140),
    content: params.content.trim().slice(0, 2000),
    memoryType: params.memoryType ?? 'note',
    importance: clampUnit(params.importance, 0.7),
    confidence: 0.9,
    sourceType: params.sourceType ?? 'explicit',
    sourceLabel: params.sourceLabel?.trim().slice(0, 80) || 'Project note',
    keywords,
    retrievalCount: 0,
    version: 1,
    createdAtIso: iso,
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(params.userId),
    recordType: 'project_memory',
    recordId: id,
    payload,
    title: String(payload.title),
    keywords,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  return {
    id,
    projectId: params.projectId,
    title: String(payload.title),
    content: String(payload.content),
    memoryType: payload.memoryType as ProjectMemoryRecord['memoryType'],
    importance: Number(payload.importance),
    confidence: 0.9,
    sourceType: payload.sourceType as MemorySourceType,
    sourceLabel: String(payload.sourceLabel),
    retrievalCount: 0,
    version: 1,
    conflictStatus: 'none',
    createdAtIso: iso,
    updatedAtIso: iso,
  };
}

export function localDeleteProjectMemoryNote(userId: number, projectId: string, memId: string): boolean {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'project_memory', memId);
  if (!existing || String(existing.payload.projectId) !== projectId) return false;
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'project_memory', memId);
}

// ── Conversations & messages ─────────────────────────────────────────────────

export function localUpsertConversationTurn(params: {
  userId: number;
  conversationId?: string;
  userMessage: string;
  assistantMessage: string;
  userEmotion?: EmotionKey;
  jarvisEmotion?: EmotionKey;
  sphereExpression?: EmotionKey;
  modelLabel?: string;
  agent?: string;
  task?: string;
  viaVoice?: boolean;
  language?: string;
  activeGoal?: string;
  temporaryInstructions?: string;
}): string {
  const scope = scopeKeyForUser(params.userId);
  const convId = params.conversationId || `conv-${crypto.randomUUID()}`;
  const now = Date.now();
  const iso = new Date(now).toISOString();
  const existing = getLocalRecord(scope, 'conversation', convId);
  const userRow = localGetUserById(params.userId);
  const retentionDays = userRow?.retentionDaysShortTerm ?? 30;
  const expiresAtIso = new Date(now + retentionDays * 86_400_000).toISOString();

  const title = existing?.payload.title
    ? String(existing.payload.title)
    : params.userMessage.trim().slice(0, 72) || 'Conversation';

  upsertLocalRecord({
    scopeKey: scope,
    recordType: 'conversation',
    recordId: convId,
    payload: {
      title,
      summary: params.assistantMessage.trim().slice(0, 220),
      activeTask: params.task ?? existing?.payload.activeTask ?? null,
      activeGoal: params.activeGoal ?? existing?.payload.activeGoal ?? null,
      temporaryInstructions:
        params.temporaryInstructions ?? existing?.payload.temporaryInstructions ?? null,
      recentSubjects: existing?.payload.recentSubjects ?? [],
      emotionalTone: params.userEmotion ?? 'neutral',
      status: 'active',
      messageCount: Number(existing?.payload.messageCount ?? 0) + 2,
      expiresAtIso,
      createdAtIso: existing?.payload.createdAtIso ?? iso,
    },
    updatedAtMs: now,
    syncStatus: 'pending',
  });

  const userMsgId = `msg-${crypto.randomUUID()}`;
  const asstMsgId = `msg-${crypto.randomUUID()}`;
  upsertLocalRecord({
    scopeKey: scope,
    recordType: 'message',
    recordId: userMsgId,
    payload: {
      conversationId: convId,
      role: 'user',
      content: params.userMessage,
      emotion: params.userEmotion ?? 'neutral',
      userEmotion: params.userEmotion ?? 'neutral',
      viaVoice: Boolean(params.viaVoice),
      language: params.language ?? null,
      createdAtIso: iso,
    },
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  upsertLocalRecord({
    scopeKey: scope,
    recordType: 'message',
    recordId: asstMsgId,
    payload: {
      conversationId: convId,
      role: 'assistant',
      content: params.assistantMessage,
      emotion: params.jarvisEmotion ?? 'neutral',
      jarvisEmotion: params.jarvisEmotion ?? 'neutral',
      sphereExpression: params.sphereExpression ?? params.jarvisEmotion ?? 'neutral',
      modelLabel: params.modelLabel ?? null,
      agent: params.agent ?? null,
      task: params.task ?? null,
      viaVoice: Boolean(params.viaVoice),
      language: params.language ?? null,
      createdAtIso: new Date(now + 1).toISOString(),
    },
    updatedAtMs: now + 1,
    syncStatus: 'pending',
  });
  return convId;
}

export function localListConversations(userId: number): ConversationSummaryRecord[] {
  const scope = scopeKeyForUser(userId);
  const msgs = listLocalRecords({ scopeKey: scope, recordType: 'message', includeDeleted: false });
  return listLocalRecords({ scopeKey: scope, recordType: 'conversation', includeDeleted: false })
    .map((r) => {
      const count = msgs.filter((m) => String(m.payload.conversationId) === r.recordId).length;
      return {
        id: r.recordId,
        title: String(r.payload.title ?? 'Conversation'),
        summary: typeof r.payload.summary === 'string' ? r.payload.summary : null,
        activeTask: typeof r.payload.activeTask === 'string' ? r.payload.activeTask : null,
        activeGoal: typeof r.payload.activeGoal === 'string' ? r.payload.activeGoal : null,
        temporaryInstructions:
          typeof r.payload.temporaryInstructions === 'string'
            ? r.payload.temporaryInstructions
            : null,
        recentSubjects: Array.isArray(r.payload.recentSubjects)
          ? (r.payload.recentSubjects as string[])
          : [],
        emotionalTone: String(r.payload.emotionalTone ?? 'neutral'),
        status: String(r.payload.status ?? 'active'),
        messageCount: count || Number(r.payload.messageCount ?? 0),
        expiresAtIso: typeof r.payload.expiresAtIso === 'string' ? r.payload.expiresAtIso : null,
        createdAtIso:
          typeof r.payload.createdAtIso === 'string'
            ? r.payload.createdAtIso
            : new Date(r.updatedAtMs).toISOString(),
        updatedAtIso: new Date(r.updatedAtMs).toISOString(),
      };
    })
    .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

export function localDeleteConversation(userId: number, convId: string): boolean {
  const scope = scopeKeyForUser(userId);
  for (const m of listLocalRecords({ scopeKey: scope, recordType: 'message', includeDeleted: false })) {
    if (String(m.payload.conversationId) === convId) softDeleteLocalRecord(scope, 'message', m.recordId);
  }
  return softDeleteLocalRecord(scope, 'conversation', convId);
}

// ── Emotional memory ─────────────────────────────────────────────────────────

export function localListEmotionalMemories(userId: number): EmotionalContextMemoryRecord[] {
  const nowIso = new Date().toISOString();
  return listLocalRecords({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'emotional_context',
    includeDeleted: false,
  })
    .filter((r) => !r.payload.expiresAtIso || String(r.payload.expiresAtIso) > nowIso)
    .map((r) => ({
      id: r.recordId,
      conversationId: typeof r.payload.conversationId === 'string' ? r.payload.conversationId : null,
      projectId: typeof r.payload.projectId === 'string' ? r.payload.projectId : null,
      userEmotionCue: String(r.payload.userEmotionCue ?? 'neutral') as EmotionKey,
      userSecondaryEmotions: Array.isArray(r.payload.userSecondaryEmotions)
        ? (r.payload.userSecondaryEmotions as EmotionKey[])
        : [],
      responseIntention: String(r.payload.responseIntention ?? 'neutral') as EmotionKey,
      sphereExpression: String(r.payload.sphereExpression ?? 'neutral') as EmotionKey,
      contextSummary: String(r.payload.contextSummary ?? ''),
      supportStyle: typeof r.payload.supportStyle === 'string' ? r.payload.supportStyle : null,
      wasHelpful: typeof r.payload.wasHelpful === 'boolean' ? r.payload.wasHelpful : null,
      isSensitive: Boolean(r.payload.isSensitive),
      isUncertainObservation: r.payload.isUncertainObservation !== false,
      confidence: typeof r.payload.confidence === 'number' ? r.payload.confidence : 0.55,
      sourceType: (r.payload.sourceType as MemorySourceType) || 'inferred',
      expiresAtIso:
        typeof r.payload.expiresAtIso === 'string'
          ? r.payload.expiresAtIso
          : new Date(r.updatedAtMs + 7 * 86_400_000).toISOString(),
      createdAtIso:
        typeof r.payload.createdAtIso === 'string'
          ? r.payload.createdAtIso
          : new Date(r.updatedAtMs).toISOString(),
      updatedAtIso: new Date(r.updatedAtMs).toISOString(),
    }));
}

export function localDeleteEmotionalMemory(userId: number, id: string): boolean {
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'emotional_context', id);
}

export function localClearEmotionalMemories(userId: number): number {
  const scope = scopeKeyForUser(userId);
  const rows = listLocalRecords({ scopeKey: scope, recordType: 'emotional_context', includeDeleted: false });
  for (const r of rows) softDeleteLocalRecord(scope, 'emotional_context', r.recordId);
  return rows.length;
}

export function localListEmotionalPatterns(userId: number): EmotionalInteractionPatternRecord[] {
  return listLocalRecords({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'emotional_pattern',
    includeDeleted: false,
  })
    .filter((r) => !r.payload.dismissed)
    .map((r) => ({
      id: r.recordId,
      patternKey: String(r.payload.patternKey ?? r.recordId),
      observation: String(r.payload.observation ?? ''),
      preferredResponseStyle: String(r.payload.preferredResponseStyle ?? ''),
      evidenceCount: Number(r.payload.evidenceCount ?? 1),
      confidence: typeof r.payload.confidence === 'number' ? r.payload.confidence : 0.5,
      userApproved: Boolean(r.payload.userApproved),
      dismissed: Boolean(r.payload.dismissed),
      lastObservedAtIso:
        typeof r.payload.lastObservedAtIso === 'string'
          ? r.payload.lastObservedAtIso
          : new Date(r.updatedAtMs).toISOString(),
      createdAtIso:
        typeof r.payload.createdAtIso === 'string'
          ? r.payload.createdAtIso
          : new Date(r.updatedAtMs).toISOString(),
      updatedAtIso: new Date(r.updatedAtMs).toISOString(),
    }));
}

export function localUpdateEmotionalPattern(
  userId: number,
  id: string,
  patch: { userApproved?: boolean; dismissed?: boolean },
): EmotionalInteractionPatternRecord | null {
  const existing = getLocalRecord(scopeKeyForUser(userId), 'emotional_pattern', id);
  if (!existing || existing.deleted) return null;
  const now = Date.now();
  const payload = {
    ...existing.payload,
    userApproved: patch.userApproved ?? Boolean(existing.payload.userApproved),
    dismissed: patch.dismissed ?? Boolean(existing.payload.dismissed),
  };
  upsertLocalRecord({
    scopeKey: scopeKeyForUser(userId),
    recordType: 'emotional_pattern',
    recordId: id,
    payload,
    updatedAtMs: now,
    syncStatus: 'pending',
  });
  return localListEmotionalPatterns(userId).find((p) => p.id === id) ?? null;
}

export function localDeleteEmotionalPattern(userId: number, id: string): boolean {
  return softDeleteLocalRecord(scopeKeyForUser(userId), 'emotional_pattern', id);
}

// ── Bulk ops, migration, snapshot, export & import ───────────────────────────

export function localDeleteCategory(userId: number, category: string): number {
  const scope = scopeKeyForUser(userId);
  let count = 0;
  for (const r of listLocalRecords({ scopeKey: scope, recordType: 'personal_memory', includeDeleted: false })) {
    if (String(r.payload.categorySlug) === category) {
      softDeleteLocalRecord(scope, 'personal_memory', r.recordId);
      count += 1;
    }
  }
  for (const r of listLocalRecords({ scopeKey: scope, recordType: 'knowledge', includeDeleted: false })) {
    if (String(r.payload.categorySlug) === category) {
      softDeleteLocalRecord(scope, 'knowledge', r.recordId);
      count += 1;
    }
  }
  return count;
}

export function localClearAllMemoryTables(userId: number): number {
  const scope = scopeKeyForUser(userId);
  const rows = listLocalRecords({ scopeKey: scope, includeDeleted: false });
  for (const r of rows) softDeleteLocalRecord(scope, r.recordType, r.recordId);
  return rows.length;
}

export function localMigrateLegacyMemories(userId: number): {
  migratedCount: number;
  skippedCount: number;
} {
  const scope = scopeKeyForUser(userId);
  const legacyRows = listLocalRecords({ scopeKey: scope, recordType: 'memory', includeDeleted: false });
  const existingPersonalTitles = new Set(
    listLocalRecords({ scopeKey: scope, recordType: 'personal_memory', includeDeleted: false }).map((r) =>
      String(r.payload.title ?? '').toLowerCase(),
    ),
  );
  let migratedCount = 0;
  let skippedCount = 0;
  for (const rec of legacyRows) {
    const title = String(rec.payload.title ?? '');
    if (existingPersonalTitles.has(title.toLowerCase())) {
      skippedCount += 1;
      continue;
    }
    localCreatePersonalMemory({
      userId,
      title,
      content: String(rec.payload.content ?? ''),
      categorySlug: String(rec.payload.category ?? 'personal'),
      sourceLabel: String(rec.payload.sourceLabel ?? 'Migrated legacy memory'),
      isSensitive: Boolean(rec.payload.isSensitive),
    });
    migratedCount += 1;
  }
  return { migratedCount, skippedCount };
}

export function localGetMemoryCentreSnapshot(userId: number): MemoryCentreSnapshot {
  const scope = scopeKeyForUser(userId);
  const userRow = localGetUserById(userId);

  const personalMemories = listLocalRecords({
    scopeKey: scope,
    recordType: 'personal_memory',
    includeDeleted: false,
  })
    .map((r) => mapPersonal(r.recordId, r.payload, r.updatedAtMs))
    .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));

  const knowledgeMemories = listLocalRecords({
    scopeKey: scope,
    recordType: 'knowledge',
    includeDeleted: false,
  })
    .map((r) => mapKnowledge(r.recordId, r.payload, r.updatedAtMs))
    .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));

  const userPreferences = listLocalRecords({
    scopeKey: scope,
    recordType: 'preference',
    includeDeleted: false,
  })
    .map((r) => mapPreference(r.recordId, r.payload, r.updatedAtMs))
    .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));

  const projects = localListProjects(userId);
  const conversations = localListConversations(userId);
  const emotionalContextMemories = localListEmotionalMemories(userId);
  const emotionalInteractionPatterns = localListEmotionalPatterns(userId);
  const legacyRows = listLocalRecords({
    scopeKey: scope,
    recordType: 'memory',
    includeDeleted: false,
  });

  const timeline: MemoryTimelineEntry[] = [
    ...personalMemories.map((m) => ({
      id: m.id,
      memoryTable: 'personal_memories' as MemoryTableName,
      category: m.categorySlug,
      title: m.title,
      preview: m.content.slice(0, 140),
      sourceType: m.sourceType,
      sourceLabel: m.sourceLabel,
      importance: m.importance,
      retrievalCount: m.retrievalCount,
      version: m.version,
      conflictStatus: m.conflictStatus,
      createdAtIso: m.createdAtIso,
      updatedAtIso: m.updatedAtIso,
    })),
    ...knowledgeMemories.map((k) => ({
      id: k.id,
      memoryTable: 'knowledge_memories' as MemoryTableName,
      category: k.categorySlug,
      title: k.title,
      preview: (k.summary || k.content).slice(0, 140),
      sourceType: k.sourceType,
      sourceLabel: k.sourceLabel,
      importance: k.importance,
      retrievalCount: k.retrievalCount,
      version: k.version,
      conflictStatus: k.conflictStatus,
      createdAtIso: k.createdAtIso,
      updatedAtIso: k.updatedAtIso,
    })),
    ...userPreferences.map((p) => ({
      id: p.id,
      memoryTable: 'user_preferences' as MemoryTableName,
      category: p.category,
      title: p.label,
      preview: p.value.slice(0, 140),
      sourceType: p.sourceType,
      sourceLabel: p.sourceLabel,
      importance: p.importance,
      retrievalCount: p.retrievalCount,
      version: p.version,
      conflictStatus: 'none' as MemoryConflictStatus,
      createdAtIso: p.createdAtIso,
      updatedAtIso: p.updatedAtIso,
    })),
    ...projects.map((p) => ({
      id: p.id,
      memoryTable: 'projects' as MemoryTableName,
      category: 'project',
      title: p.name,
      preview: (p.purpose || p.goals || p.currentProgress).slice(0, 140),
      sourceType: 'explicit' as MemorySourceType,
      sourceLabel: 'Project workspace',
      importance: 0.85,
      retrievalCount: 0,
      version: p.versionNumber,
      conflictStatus: 'none' as MemoryConflictStatus,
      createdAtIso: p.createdAtIso,
      updatedAtIso: p.updatedAtIso,
    })),
    ...legacyRows.map((r) => {
      const iso = new Date(r.updatedAtMs).toISOString();
      return {
        id: r.recordId,
        memoryTable: 'personal_memories' as MemoryTableName,
        category: String(r.payload.category ?? 'personal'),
        title: String(r.payload.title ?? 'Memory note'),
        preview: String(r.payload.content ?? '').slice(0, 140),
        sourceType: 'explicit' as MemorySourceType,
        sourceLabel: String(r.payload.sourceLabel ?? 'Local SQLite'),
        importance: 0.7,
        retrievalCount: 0,
        version: r.version,
        conflictStatus: 'none' as MemoryConflictStatus,
        createdAtIso: iso,
        updatedAtIso: iso,
      };
    }),
  ].sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));

  const conflicts: MemoryConflictRecord[] = [];
  const pendingTasks = projects.reduce(
    (sum, p) => sum + p.tasks.filter((t) => t.status !== 'completed').length,
    0,
  );

  const catSlugs = new Set<string>();
  for (const m of personalMemories) catSlugs.add(m.categorySlug);
  for (const k of knowledgeMemories) catSlugs.add(k.categorySlug);
  for (const r of legacyRows) catSlugs.add(String(r.payload.category ?? 'personal'));
  const categories = Array.from(catSlugs).map((slug) => ({
    id: `cat-${slug}`,
    slug,
    label: slug.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    description: '',
    kind: 'memory',
    isSystem: slug === 'personal' || slug === 'reference' || slug === 'project',
  }));

  return {
    settings: {
      autoMemoryExtraction: userRow?.autoMemoryExtraction ?? true,
      emotionalMemoryEnabled: userRow?.emotionalMemoryEnabled ?? true,
      retentionDaysShortTerm: userRow?.retentionDaysShortTerm ?? 30,
    },
    counts: {
      personal: personalMemories.length,
      conversations: conversations.length,
      projects: projects.length,
      projectTasksPending: pendingTasks,
      knowledge: knowledgeMemories.length,
      preferences: userPreferences.length,
      emotionalContext: emotionalContextMemories.length,
      emotionalPatterns: emotionalInteractionPatterns.length,
      conflicts: conflicts.length,
      legacy: legacyRows.length,
    },
    personalMemories,
    knowledgeMemories,
    userPreferences,
    projects,
    conversations,
    emotionalContextMemories,
    emotionalInteractionPatterns,
    recentlyAdded: timeline.slice(0, 12),
    frequentlyRetrieved: [...timeline]
      .sort((a, b) => b.retrievalCount - a.retrievalCount)
      .slice(0, 12),
    timeline,
    conflicts,
    categories,
  };
}

export function localExportUserMemoriesJson(userId: number) {
  const snapshot = localGetMemoryCentreSnapshot(userId);
  return {
    version: '2.0',
    source: 'local-sqlite',
    exportedAtIso: new Date().toISOString(),
    ...snapshot,
  };
}

export function localImportUserMemoriesJson(
  userId: number,
  payload: unknown,
): { imported: number; skippedSecrets: number } {
  if (!payload || typeof payload !== 'object') {
    return { imported: 0, skippedSecrets: 0 };
  }
  const data = payload as Record<string, unknown>;
  let imported = 0;
  let skippedSecrets = 0;

  if (Array.isArray(data.personalMemories)) {
    for (const item of data.personalMemories) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!obj.title || !obj.content) continue;
      try {
        localCreatePersonalMemory({
          userId,
          title: String(obj.title),
          content: String(obj.content),
          categorySlug: typeof obj.categorySlug === 'string' ? obj.categorySlug : 'personal',
        });
        imported += 1;
      } catch {
        skippedSecrets += 1;
      }
    }
  }
  if (Array.isArray(data.knowledgeMemories)) {
    for (const item of data.knowledgeMemories) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!obj.title || !obj.content) continue;
      try {
        localCreateKnowledgeMemory({
          userId,
          title: String(obj.title),
          content: String(obj.content),
          summary: typeof obj.summary === 'string' ? obj.summary : undefined,
        });
        imported += 1;
      } catch {
        skippedSecrets += 1;
      }
    }
  }
  if (Array.isArray(data.userPreferences)) {
    for (const item of data.userPreferences) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!obj.label || !obj.value) continue;
      try {
        localUpsertUserPreference({
          userId,
          label: String(obj.label),
          value: String(obj.value),
        });
        imported += 1;
      } catch {
        skippedSecrets += 1;
      }
    }
  }
  if (Array.isArray(data.projects)) {
    for (const item of data.projects) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!obj.name) continue;
      try {
        localCreateProject({
          userId,
          name: String(obj.name),
          purpose: typeof obj.purpose === 'string' ? obj.purpose : '',
          goals: typeof obj.goals === 'string' ? obj.goals : '',
        });
        imported += 1;
      } catch {
        skippedSecrets += 1;
      }
    }
  }
  return { imported, skippedSecrets };
}
