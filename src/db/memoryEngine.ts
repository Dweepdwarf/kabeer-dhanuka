import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { getNeonDb, isNeonDatabaseConfigured } from './index.ts';

const db = new Proxy({} as ReturnType<typeof getNeonDb>, {
  get(_target, prop) {
    const active = getNeonDb() as unknown as Record<PropertyKey, unknown>;
    const val = active[prop];
    return typeof val === 'function' ? val.bind(active) : val;
  },
});
import {
  conversations,
  emotionalContextMemories,
  emotionalInteractionPatterns,
  knowledgeMemories,
  memories,
  memoryCategories,
  memoryFeedback,
  memoryRetrievalLogs,
  memoryVersions,
  messages,
  personalMemories,
  projectMemories,
  projects,
  projectTasks,
  userPreferences,
  users,
  type ConversationRow,
  type EmotionalContextMemoryRow,
  type EmotionalInteractionPatternRow,
  type KnowledgeMemoryRow,
  type PersonalMemoryRow,
  type ProjectMemoryRow,
  type ProjectRow,
  type ProjectTaskRow,
  type UserPreferenceRow,
  type UserRow,
} from './schema.ts';
import {
  buildKeywordsString,
  containsSensitiveSecret,
  extractSearchTerms,
} from '../services/memoryHelpers.ts';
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

// ─────────────────────────────────────────────────────────────────────────────
// Helpers & Serialization
// ─────────────────────────────────────────────────────────────────────────────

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

function serializePersonal(row: PersonalMemoryRow): PersonalMemoryRecord {
  return {
    id: row.id,
    categorySlug: row.categorySlug,
    title: row.title,
    content: row.content,
    memoryKind: (row.memoryKind as PersonalMemoryRecord['memoryKind']) || 'fact',
    isSensitive: row.isSensitive,
    userApproved: row.userApproved,
    importance: row.importance,
    confidence: row.confidence,
    sourceType: (row.sourceType as MemorySourceType) || 'explicit',
    sourceLabel: row.sourceLabel,
    inferenceReason: row.inferenceReason,
    retrievalCount: row.retrievalCount,
    version: row.version,
    conflictStatus: (row.conflictStatus as MemoryConflictStatus) || 'none',
    conflictingWithId: row.conflictingWithId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializeKnowledge(row: KnowledgeMemoryRow): KnowledgeMemoryRecord {
  return {
    id: row.id,
    categorySlug: row.categorySlug,
    title: row.title,
    content: row.content,
    knowledgeType: (row.knowledgeType as KnowledgeMemoryRecord['knowledgeType']) || 'note',
    sourceReference: row.sourceReference,
    summary: row.summary,
    importance: row.importance,
    confidence: row.confidence,
    sourceType: (row.sourceType as MemorySourceType) || 'explicit',
    sourceLabel: row.sourceLabel,
    retrievalCount: row.retrievalCount,
    version: row.version,
    conflictStatus: (row.conflictStatus as MemoryConflictStatus) || 'none',
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializePreference(row: UserPreferenceRow): UserPreferenceRecord {
  return {
    id: row.id,
    preferenceKey: row.preferenceKey,
    category: (row.category as UserPreferenceRecord['category']) || 'communication',
    label: row.label,
    value: row.value,
    rationale: row.rationale,
    userApproved: row.userApproved,
    importance: row.importance,
    confidence: row.confidence,
    sourceType: (row.sourceType as MemorySourceType) || 'explicit',
    sourceLabel: row.sourceLabel,
    retrievalCount: row.retrievalCount,
    version: row.version,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializeProjectTask(row: ProjectTaskRow): ProjectTaskRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    status: (row.status as ProjectTaskRecord['status']) || 'pending',
    priority: (row.priority as ProjectTaskRecord['priority']) || 'medium',
    notes: row.notes,
    completedAtIso: row.completedAt ? row.completedAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializeProjectMemory(row: ProjectMemoryRow): ProjectMemoryRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    content: row.content,
    memoryType: (row.memoryType as ProjectMemoryRecord['memoryType']) || 'note',
    importance: row.importance,
    confidence: row.confidence,
    sourceType: (row.sourceType as MemorySourceType) || 'auto_extracted',
    sourceLabel: row.sourceLabel,
    retrievalCount: row.retrievalCount,
    version: row.version,
    conflictStatus: (row.conflictStatus as MemoryConflictStatus) || 'none',
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializeProject(
  row: ProjectRow,
  tasks: ProjectTaskRecord[],
  projMemories: ProjectMemoryRecord[],
): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    purpose: row.purpose,
    requirements: row.requirements,
    goals: row.goals,
    decisions: row.decisions,
    filesResources: Array.isArray(row.filesResources) ? row.filesResources : [],
    problems: row.problems,
    previousAttempts: row.previousAttempts,
    currentProgress: row.currentProgress,
    nextSteps: row.nextSteps,
    versionNumber: row.versionNumber,
    status: (row.status as ProjectRecord['status']) || 'active',
    lastAccessedAtIso: row.lastAccessedAt.toISOString(),
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
    tasks,
    memories: projMemories,
  };
}

function serializeEmotionalContext(row: EmotionalContextMemoryRow): EmotionalContextMemoryRecord {
  return {
    id: row.id,
    conversationId: row.conversationId,
    projectId: row.projectId,
    userEmotionCue: (row.userEmotionCue as EmotionKey) || 'neutral',
    userSecondaryEmotions: Array.isArray(row.userSecondaryEmotions)
      ? (row.userSecondaryEmotions as EmotionKey[])
      : [],
    responseIntention: (row.responseIntention as EmotionKey) || 'neutral',
    sphereExpression: (row.sphereExpression as EmotionKey) || 'neutral',
    contextSummary: row.contextSummary,
    supportStyle: row.supportStyle,
    wasHelpful: row.wasHelpful,
    isSensitive: row.isSensitive,
    isUncertainObservation: row.isUncertainObservation,
    confidence: row.confidence,
    sourceType: (row.sourceType as MemorySourceType) || 'inferred',
    expiresAtIso: row.expiresAt.toISOString(),
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializeEmotionalPattern(
  row: EmotionalInteractionPatternRow,
): EmotionalInteractionPatternRecord {
  return {
    id: row.id,
    patternKey: row.patternKey,
    observation: row.observation,
    preferredResponseStyle: row.preferredResponseStyle,
    evidenceCount: row.evidenceCount,
    confidence: row.confidence,
    userApproved: row.userApproved,
    dismissed: row.dismissed,
    lastObservedAtIso: row.lastObservedAt.toISOString(),
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function serializeConversation(row: ConversationRow, messageCount: number): ConversationSummaryRecord {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    activeTask: row.activeTask,
    activeGoal: row.activeGoal,
    temporaryInstructions: row.temporaryInstructions,
    recentSubjects: Array.isArray(row.recentSubjects) ? row.recentSubjects : [],
    emotionalTone: row.emotionalTone,
    status: row.status,
    messageCount,
    expiresAtIso: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Version History & Feedback
// ─────────────────────────────────────────────────────────────────────────────

export async function recordMemoryVersion(params: {
  userId: number;
  memoryTable: MemoryTableName;
  memoryId: string;
  versionNumber: number;
  snapshot: Record<string, unknown>;
  changeReason: string;
  changedBy?: string;
}): Promise<void> {
  if (!isNeonDatabaseConfigured()) return;
  await db.insert(memoryVersions).values({
    id: `ver-${crypto.randomUUID()}`,
    userId: params.userId,
    memoryTable: params.memoryTable,
    memoryId: params.memoryId,
    versionNumber: params.versionNumber,
    snapshot: params.snapshot,
    changeReason: params.changeReason.slice(0, 160),
    changedBy: (params.changedBy ?? 'user').slice(0, 40),
  });
}

export async function getMemoryVersionsForUser(
  userId: number,
  memoryTable: string,
  memoryId: string,
): Promise<MemoryVersionRecord[]> {
  if (!isNeonDatabaseConfigured()) return [];
  const rows = await db
    .select()
    .from(memoryVersions)
    .where(
      and(
        eq(memoryVersions.userId, userId),
        eq(memoryVersions.memoryTable, memoryTable),
        eq(memoryVersions.memoryId, memoryId),
      ),
    )
    .orderBy(desc(memoryVersions.versionNumber), desc(memoryVersions.createdAt))
    .limit(50);

  return rows.map((r) => ({
    id: r.id,
    memoryTable: r.memoryTable,
    memoryId: r.memoryId,
    versionNumber: r.versionNumber,
    snapshot: r.snapshot,
    changeReason: r.changeReason,
    changedBy: r.changedBy,
    createdAtIso: r.createdAt.toISOString(),
  }));
}

export async function recordMemoryFeedback(params: {
  userId: number;
  memoryTable: string;
  memoryId: string;
  feedbackType: 'helpful' | 'unhelpful' | 'outdated' | 'incorrect';
  comment?: string;
}): Promise<void> {
  if (!isNeonDatabaseConfigured()) return;
  assertNoSecret([params.comment], 'memory feedback');
  await db.insert(memoryFeedback).values({
    id: `fb-${crypto.randomUUID()}`,
    userId: params.userId,
    memoryTable: params.memoryTable.slice(0, 60),
    memoryId: params.memoryId.slice(0, 120),
    feedbackType: params.feedbackType,
    comment: params.comment ? params.comment.trim().slice(0, 400) : null,
  });
}

export async function logMemoryRetrievals(params: {
  userId: number;
  conversationId?: string | null;
  queryText: string;
  items: Array<{
    memoryTable: MemoryTableName;
    memoryId: string;
    relevanceScore: number;
    retrievalReason: string;
  }>;
}): Promise<void> {
  if (!isNeonDatabaseConfigured() || params.items.length === 0) return;
  const safeQuery = containsSensitiveSecret(params.queryText).hasSecret
    ? '[redacted query]'
    : params.queryText.trim().slice(0, 240);

  await db.insert(memoryRetrievalLogs).values(
    params.items.map((item) => ({
      id: `ret-${crypto.randomUUID()}`,
      userId: params.userId,
      conversationId: params.conversationId ?? null,
      queryText: safeQuery,
      memoryTable: item.memoryTable,
      memoryId: item.memoryId,
      relevanceScore: item.relevanceScore,
      retrievalReason: item.retrievalReason.slice(0, 80),
      metadata: {},
    })),
  );

  // Increment retrieval counters cleanly per table
  const now = new Date();
  for (const item of params.items) {
    if (item.memoryTable === 'personal_memories') {
      await db
        .update(personalMemories)
        .set({
          retrievalCount: sql`${personalMemories.retrievalCount} + 1`,
          lastRetrievedAt: now,
        })
        .where(and(eq(personalMemories.id, item.memoryId), eq(personalMemories.userId, params.userId)));
    } else if (item.memoryTable === 'knowledge_memories') {
      await db
        .update(knowledgeMemories)
        .set({
          retrievalCount: sql`${knowledgeMemories.retrievalCount} + 1`,
          lastRetrievedAt: now,
        })
        .where(and(eq(knowledgeMemories.id, item.memoryId), eq(knowledgeMemories.userId, params.userId)));
    } else if (item.memoryTable === 'user_preferences') {
      await db
        .update(userPreferences)
        .set({
          retrievalCount: sql`${userPreferences.retrievalCount} + 1`,
          lastRetrievedAt: now,
        })
        .where(and(eq(userPreferences.id, item.memoryId), eq(userPreferences.userId, params.userId)));
    } else if (item.memoryTable === 'project_memories') {
      await db
        .update(projectMemories)
        .set({
          retrievalCount: sql`${projectMemories.retrievalCount} + 1`,
          lastRetrievedAt: now,
        })
        .where(and(eq(projectMemories.id, item.memoryId), eq(projectMemories.userId, params.userId)));
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// User Memory Settings
// ─────────────────────────────────────────────────────────────────────────────

export async function updateUserMemoryPreferences(
  userId: number,
  patch: {
    autoMemoryExtraction?: boolean;
    emotionalMemoryEnabled?: boolean;
    retentionDaysShortTerm?: number;
  },
): Promise<UserRow | null> {
  if (!isNeonDatabaseConfigured()) return null;
  const setPayload: Partial<typeof users.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (typeof patch.autoMemoryExtraction === 'boolean') {
    setPayload.autoMemoryExtraction = patch.autoMemoryExtraction;
  }
  if (typeof patch.emotionalMemoryEnabled === 'boolean') {
    setPayload.emotionalMemoryEnabled = patch.emotionalMemoryEnabled;
  }
  if (
    typeof patch.retentionDaysShortTerm === 'number' &&
    Number.isFinite(patch.retentionDaysShortTerm)
  ) {
    setPayload.retentionDaysShortTerm = Math.min(365, Math.max(1, Math.round(patch.retentionDaysShortTerm)));
  }

  const [updated] = await db
    .update(users)
    .set(setPayload)
    .where(eq(users.id, userId))
    .returning();
  return updated ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Short-Term Memory: Conversations & Messages
// ─────────────────────────────────────────────────────────────────────────────

export async function upsertConversationTurn(params: {
  userId: number;
  conversationId?: string | null;
  retentionDays?: number;
  userMessage: string;
  assistantReply: string;
  userEmotion?: EmotionKey;
  jarvisEmotion?: EmotionKey;
  sphereExpression?: EmotionKey;
  modelLabel?: string;
  agent?: string;
  task?: string;
  viaVoice?: boolean;
  language?: string;
  activeTask?: string | null;
  activeGoal?: string | null;
}): Promise<string | null> {
  if (!isNeonDatabaseConfigured()) return null;
  const now = new Date();
  const days = Math.min(365, Math.max(1, params.retentionDays ?? 30));
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const convId =
    params.conversationId && params.conversationId.trim().length >= 4
      ? params.conversationId.trim().slice(0, 120)
      : `conv-${crypto.randomUUID()}`;

  const safeTitle = containsSensitiveSecret(params.userMessage).hasSecret
    ? 'Conversation'
    : params.userMessage.trim().slice(0, 72) || 'Conversation';

  const recentSubjects = extractSearchTerms(params.userMessage).slice(0, 6);

  const [existing] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, convId), eq(conversations.userId, params.userId)))
    .limit(1);

  if (!existing) {
    await db.insert(conversations).values({
      id: convId,
      userId: params.userId,
      title: safeTitle,
      summary: safeTitle,
      activeTask: params.activeTask ?? params.task ?? null,
      activeGoal: params.activeGoal ?? null,
      recentSubjects,
      emotionalTone: params.userEmotion ?? 'neutral',
      status: 'active',
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });
  } else {
    const mergedSubjects = Array.from(
      new Set([...(existing.recentSubjects ?? []), ...recentSubjects]),
    ).slice(-12);
    await db
      .update(conversations)
      .set({
        activeTask: params.activeTask ?? params.task ?? existing.activeTask,
        activeGoal: params.activeGoal ?? existing.activeGoal,
        recentSubjects: mergedSubjects,
        emotionalTone: params.userEmotion ?? existing.emotionalTone,
        expiresAt,
        updatedAt: now,
      })
      .where(and(eq(conversations.id, convId), eq(conversations.userId, params.userId)));
  }

  // Never store raw secret strings verbatim in conversation history table
  const userSecret = containsSensitiveSecret(params.userMessage).hasSecret;
  const assistantSecret = containsSensitiveSecret(params.assistantReply).hasSecret;

  await db.insert(messages).values([
    {
      id: `msg-${crypto.randomUUID()}`,
      conversationId: convId,
      userId: params.userId,
      role: 'user',
      content: userSecret ? '[Sensitive credential redacted from memory storage]' : params.userMessage.slice(0, 6000),
      emotion: params.userEmotion ?? 'neutral',
      userEmotion: params.userEmotion ?? 'neutral',
      jarvisEmotion: params.jarvisEmotion ?? 'neutral',
      sphereExpression: params.sphereExpression ?? 'neutral',
      task: params.task ?? null,
      viaVoice: Boolean(params.viaVoice),
      language: params.language ?? null,
      metadata: {},
      createdAt: now,
    },
    {
      id: `msg-${crypto.randomUUID()}`,
      conversationId: convId,
      userId: params.userId,
      role: 'assistant',
      content: assistantSecret
        ? '[Sensitive credential redacted from memory storage]'
        : params.assistantReply.slice(0, 8000),
      emotion: params.jarvisEmotion ?? 'neutral',
      userEmotion: params.userEmotion ?? 'neutral',
      jarvisEmotion: params.jarvisEmotion ?? 'neutral',
      sphereExpression: params.sphereExpression ?? 'neutral',
      modelLabel: params.modelLabel ?? null,
      agent: params.agent ?? null,
      task: params.task ?? null,
      viaVoice: Boolean(params.viaVoice),
      language: params.language ?? null,
      metadata: {},
      createdAt: new Date(now.getTime() + 10),
    },
  ]);

  return convId;
}

export async function listConversationsForUser(
  userId: number,
  limit = 40,
): Promise<ConversationSummaryRecord[]> {
  if (!isNeonDatabaseConfigured()) return [];
  const rows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(limit);

  if (rows.length === 0) return [];

  const countRows = await db
    .select({
      conversationId: messages.conversationId,
      count: sql<number>`count(*)::int`,
    })
    .from(messages)
    .where(eq(messages.userId, userId))
    .groupBy(messages.conversationId);

  const countMap = new Map(countRows.map((r) => [r.conversationId, r.count]));
  return rows.map((row) => serializeConversation(row, countMap.get(row.id) ?? 0));
}

export async function deleteConversationForUser(
  userId: number,
  conversationId: string,
): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
    .returning({ id: conversations.id });
  return deleted.length > 0;
}

export async function pruneExpiredShortTermMemories(userId: number): Promise<void> {
  if (!isNeonDatabaseConfigured()) return;
  const now = new Date();
  await db
    .delete(conversations)
    .where(and(eq(conversations.userId, userId), lte(conversations.expiresAt, now)));
  await db
    .delete(emotionalContextMemories)
    .where(
      and(
        eq(emotionalContextMemories.userId, userId),
        lte(emotionalContextMemories.expiresAt, now),
      ),
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// Personal Memories CRUD + Conflict Detection
// ─────────────────────────────────────────────────────────────────────────────

export async function createPersonalMemory(
  userId: number,
  input: {
    id?: string;
    categorySlug?: string;
    title: string;
    content: string;
    memoryKind?: PersonalMemoryRecord['memoryKind'];
    isSensitive?: boolean;
    userApproved?: boolean;
    importance?: number;
    confidence?: number;
    sourceType?: MemorySourceType;
    sourceLabel?: string;
    inferenceReason?: string | null;
    allowConflictFlag?: boolean;
  },
): Promise<PersonalMemoryRecord> {
  assertNoSecret([input.title, input.content], 'personal memory');
  const now = new Date();
  const id = input.id?.trim() || `pm-${crypto.randomUUID()}`;
  const title = input.title.trim().slice(0, 140);
  const content = input.content.trim().slice(0, 1600);
  const keywords = buildKeywordsString([title, content, input.categorySlug]);

  let conflictStatus: MemoryConflictStatus = 'none';
  let conflictingWithId: string | null = null;

  if (input.allowConflictFlag !== false) {
    const existingRows = await db
      .select()
      .from(personalMemories)
      .where(and(eq(personalMemories.userId, userId), eq(personalMemories.isArchived, false)));
    const titleLower = title.toLowerCase();
    const match = existingRows.find(
      (r) =>
        r.title.trim().toLowerCase() === titleLower &&
        r.content.trim().toLowerCase() !== content.toLowerCase(),
    );
    if (match) {
      conflictStatus = 'conflict';
      conflictingWithId = match.id;
    }
  }

  const [created] = await db
    .insert(personalMemories)
    .values({
      id,
      userId,
      categorySlug: slugify(input.categorySlug ?? 'personal') || 'personal',
      title,
      content,
      memoryKind: input.memoryKind ?? 'fact',
      isSensitive: Boolean(input.isSensitive),
      userApproved: input.userApproved ?? true,
      importance: clampUnit(input.importance, 0.75),
      confidence: clampUnit(input.confidence, 0.9),
      sourceType: input.sourceType ?? 'explicit',
      sourceLabel: (input.sourceLabel ?? 'Saved note').slice(0, 80),
      inferenceReason: input.inferenceReason ? input.inferenceReason.slice(0, 240) : null,
      keywords,
      version: 1,
      conflictStatus,
      conflictingWithId,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordMemoryVersion({
    userId,
    memoryTable: 'personal_memories',
    memoryId: created.id,
    versionNumber: 1,
    snapshot: serializePersonal(created) as unknown as Record<string, unknown>,
    changeReason: 'created',
    changedBy: created.sourceType === 'explicit' ? 'user' : 'openrouter_extractor',
  });

  return serializePersonal(created);
}

export async function updatePersonalMemory(
  userId: number,
  memoryId: string,
  patch: {
    title?: string;
    content?: string;
    categorySlug?: string;
    memoryKind?: PersonalMemoryRecord['memoryKind'];
    importance?: number;
    confidence?: number;
    isSensitive?: boolean;
    userApproved?: boolean;
    sourceLabel?: string;
    conflictStatus?: MemoryConflictStatus;
    conflictingWithId?: string | null;
    changeReason?: string;
    changedBy?: string;
  },
): Promise<PersonalMemoryRecord | null> {
  assertNoSecret([patch.title, patch.content], 'personal memory update');
  const [existing] = await db
    .select()
    .from(personalMemories)
    .where(and(eq(personalMemories.id, memoryId), eq(personalMemories.userId, userId)))
    .limit(1);
  if (!existing) return null;

  const title = patch.title !== undefined ? patch.title.trim().slice(0, 140) : existing.title;
  const content = patch.content !== undefined ? patch.content.trim().slice(0, 1600) : existing.content;
  const nextVersion = existing.version + 1;

  const [updated] = await db
    .update(personalMemories)
    .set({
      title,
      content,
      categorySlug: patch.categorySlug ? slugify(patch.categorySlug) : existing.categorySlug,
      memoryKind: patch.memoryKind ?? existing.memoryKind,
      importance: patch.importance !== undefined ? clampUnit(patch.importance, existing.importance) : existing.importance,
      confidence: patch.confidence !== undefined ? clampUnit(patch.confidence, existing.confidence) : existing.confidence,
      isSensitive: patch.isSensitive ?? existing.isSensitive,
      userApproved: patch.userApproved ?? existing.userApproved,
      sourceLabel: patch.sourceLabel ? patch.sourceLabel.slice(0, 80) : existing.sourceLabel,
      conflictStatus: patch.conflictStatus ?? existing.conflictStatus,
      conflictingWithId:
        patch.conflictingWithId !== undefined ? patch.conflictingWithId : existing.conflictingWithId,
      keywords: buildKeywordsString([title, content, patch.categorySlug ?? existing.categorySlug]),
      version: nextVersion,
      updatedAt: new Date(),
    })
    .where(and(eq(personalMemories.id, memoryId), eq(personalMemories.userId, userId)))
    .returning();

  if (!updated) return null;

  await recordMemoryVersion({
    userId,
    memoryTable: 'personal_memories',
    memoryId: updated.id,
    versionNumber: nextVersion,
    snapshot: serializePersonal(updated) as unknown as Record<string, unknown>,
    changeReason: patch.changeReason ?? 'updated',
    changedBy: patch.changedBy ?? 'user',
  });

  return serializePersonal(updated);
}

export async function deletePersonalMemory(userId: number, memoryId: string): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(personalMemories)
    .where(and(eq(personalMemories.id, memoryId), eq(personalMemories.userId, userId)))
    .returning({ id: personalMemories.id });
  return deleted.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Knowledge Memories CRUD
// ─────────────────────────────────────────────────────────────────────────────

export async function createKnowledgeMemory(
  userId: number,
  input: {
    id?: string;
    categorySlug?: string;
    title: string;
    content: string;
    knowledgeType?: KnowledgeMemoryRecord['knowledgeType'];
    sourceReference?: string | null;
    summary?: string | null;
    importance?: number;
    confidence?: number;
    sourceType?: MemorySourceType;
    sourceLabel?: string;
  },
): Promise<KnowledgeMemoryRecord> {
  assertNoSecret([input.title, input.content, input.summary, input.sourceReference], 'knowledge memory');
  const now = new Date();
  const title = input.title.trim().slice(0, 140);
  const content = input.content.trim().slice(0, 4000);
  const [created] = await db
    .insert(knowledgeMemories)
    .values({
      id: input.id?.trim() || `km-${crypto.randomUUID()}`,
      userId,
      categorySlug: slugify(input.categorySlug ?? 'reference') || 'reference',
      title,
      content,
      knowledgeType: input.knowledgeType ?? 'note',
      sourceReference: input.sourceReference ? input.sourceReference.trim().slice(0, 300) : null,
      summary: input.summary ? input.summary.trim().slice(0, 500) : null,
      importance: clampUnit(input.importance, 0.7),
      confidence: clampUnit(input.confidence, 0.95),
      sourceType: input.sourceType ?? 'explicit',
      sourceLabel: (input.sourceLabel ?? 'Knowledge note').slice(0, 80),
      keywords: buildKeywordsString([title, content, input.summary, input.categorySlug]),
      version: 1,
      conflictStatus: 'none',
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordMemoryVersion({
    userId,
    memoryTable: 'knowledge_memories',
    memoryId: created.id,
    versionNumber: 1,
    snapshot: serializeKnowledge(created) as unknown as Record<string, unknown>,
    changeReason: 'created',
    changedBy: created.sourceType === 'explicit' ? 'user' : 'openrouter_extractor',
  });

  return serializeKnowledge(created);
}

export async function updateKnowledgeMemory(
  userId: number,
  memoryId: string,
  patch: {
    title?: string;
    content?: string;
    categorySlug?: string;
    knowledgeType?: KnowledgeMemoryRecord['knowledgeType'];
    sourceReference?: string | null;
    summary?: string | null;
    importance?: number;
  },
): Promise<KnowledgeMemoryRecord | null> {
  assertNoSecret([patch.title, patch.content, patch.summary], 'knowledge memory update');
  const [existing] = await db
    .select()
    .from(knowledgeMemories)
    .where(and(eq(knowledgeMemories.id, memoryId), eq(knowledgeMemories.userId, userId)))
    .limit(1);
  if (!existing) return null;

  const title = patch.title !== undefined ? patch.title.trim().slice(0, 140) : existing.title;
  const content = patch.content !== undefined ? patch.content.trim().slice(0, 4000) : existing.content;
  const nextVersion = existing.version + 1;

  const [updated] = await db
    .update(knowledgeMemories)
    .set({
      title,
      content,
      categorySlug: patch.categorySlug ? slugify(patch.categorySlug) : existing.categorySlug,
      knowledgeType: patch.knowledgeType ?? existing.knowledgeType,
      sourceReference:
        patch.sourceReference !== undefined ? patch.sourceReference : existing.sourceReference,
      summary: patch.summary !== undefined ? patch.summary : existing.summary,
      importance: patch.importance !== undefined ? clampUnit(patch.importance, existing.importance) : existing.importance,
      keywords: buildKeywordsString([title, content, patch.summary ?? existing.summary]),
      version: nextVersion,
      updatedAt: new Date(),
    })
    .where(and(eq(knowledgeMemories.id, memoryId), eq(knowledgeMemories.userId, userId)))
    .returning();

  if (!updated) return null;
  await recordMemoryVersion({
    userId,
    memoryTable: 'knowledge_memories',
    memoryId: updated.id,
    versionNumber: nextVersion,
    snapshot: serializeKnowledge(updated) as unknown as Record<string, unknown>,
    changeReason: 'updated',
    changedBy: 'user',
  });
  return serializeKnowledge(updated);
}

export async function deleteKnowledgeMemory(userId: number, memoryId: string): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(knowledgeMemories)
    .where(and(eq(knowledgeMemories.id, memoryId), eq(knowledgeMemories.userId, userId)))
    .returning({ id: knowledgeMemories.id });
  return deleted.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// User Preferences CRUD
// ─────────────────────────────────────────────────────────────────────────────

export async function upsertUserPreference(
  userId: number,
  input: {
    id?: string;
    preferenceKey?: string;
    category?: UserPreferenceRecord['category'];
    label: string;
    value: string;
    rationale?: string | null;
    userApproved?: boolean;
    importance?: number;
    confidence?: number;
    sourceType?: MemorySourceType;
    sourceLabel?: string;
  },
): Promise<UserPreferenceRecord> {
  assertNoSecret([input.label, input.value, input.rationale], 'user preference');
  const now = new Date();
  const label = input.label.trim().slice(0, 120);
  const value = input.value.trim().slice(0, 800);
  const prefKey = slugify(input.preferenceKey || label) || `pref_${crypto.randomUUID().slice(0, 8)}`;

  const [existing] = await db
    .select()
    .from(userPreferences)
    .where(and(eq(userPreferences.userId, userId), eq(userPreferences.preferenceKey, prefKey)))
    .limit(1);

  if (existing) {
    const nextVersion = existing.version + 1;
    const [updated] = await db
      .update(userPreferences)
      .set({
        category: input.category ?? existing.category,
        label,
        value,
        rationale: input.rationale !== undefined ? input.rationale : existing.rationale,
        userApproved: input.userApproved ?? existing.userApproved,
        importance: clampUnit(input.importance, existing.importance),
        confidence: clampUnit(input.confidence, existing.confidence),
        sourceType: input.sourceType ?? existing.sourceType,
        sourceLabel: (input.sourceLabel ?? existing.sourceLabel).slice(0, 80),
        version: nextVersion,
        updatedAt: now,
      })
      .where(and(eq(userPreferences.id, existing.id), eq(userPreferences.userId, userId)))
      .returning();

    await recordMemoryVersion({
      userId,
      memoryTable: 'user_preferences',
      memoryId: updated.id,
      versionNumber: nextVersion,
      snapshot: serializePreference(updated) as unknown as Record<string, unknown>,
      changeReason: 'updated',
      changedBy: input.sourceType === 'explicit' ? 'user' : 'openrouter_extractor',
    });

    return serializePreference(updated);
  }

  const [created] = await db
    .insert(userPreferences)
    .values({
      id: input.id?.trim() || `pref-${crypto.randomUUID()}`,
      userId,
      preferenceKey: prefKey,
      category: input.category ?? 'communication',
      label,
      value,
      rationale: input.rationale ? input.rationale.trim().slice(0, 300) : null,
      userApproved: input.userApproved ?? true,
      importance: clampUnit(input.importance, 0.85),
      confidence: clampUnit(input.confidence, 0.95),
      sourceType: input.sourceType ?? 'explicit',
      sourceLabel: (input.sourceLabel ?? 'User preference').slice(0, 80),
      version: 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordMemoryVersion({
    userId,
    memoryTable: 'user_preferences',
    memoryId: created.id,
    versionNumber: 1,
    snapshot: serializePreference(created) as unknown as Record<string, unknown>,
    changeReason: 'created',
    changedBy: created.sourceType === 'explicit' ? 'user' : 'openrouter_extractor',
  });

  return serializePreference(created);
}

export async function deleteUserPreference(userId: number, prefId: string): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(userPreferences)
    .where(and(eq(userPreferences.id, prefId), eq(userPreferences.userId, userId)))
    .returning({ id: userPreferences.id });
  return deleted.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Projects, Project Tasks & Project Memories CRUD
// ─────────────────────────────────────────────────────────────────────────────

export async function listProjectsForUser(userId: number): Promise<ProjectRecord[]> {
  if (!isNeonDatabaseConfigured()) return [];
  const projRows = await db
    .select()
    .from(projects)
    .where(eq(projects.userId, userId))
    .orderBy(desc(projects.lastAccessedAt), desc(projects.updatedAt));

  if (projRows.length === 0) return [];

  const [taskRows, memRows] = await Promise.all([
    db
      .select()
      .from(projectTasks)
      .where(eq(projectTasks.userId, userId))
      .orderBy(desc(projectTasks.updatedAt)),
    db
      .select()
      .from(projectMemories)
      .where(and(eq(projectMemories.userId, userId), eq(projectMemories.isArchived, false)))
      .orderBy(desc(projectMemories.updatedAt)),
  ]);

  const tasksByProject = new Map<string, ProjectTaskRecord[]>();
  for (const t of taskRows) {
    const arr = tasksByProject.get(t.projectId) ?? [];
    arr.push(serializeProjectTask(t));
    tasksByProject.set(t.projectId, arr);
  }

  const memsByProject = new Map<string, ProjectMemoryRecord[]>();
  for (const m of memRows) {
    const arr = memsByProject.get(m.projectId) ?? [];
    arr.push(serializeProjectMemory(m));
    memsByProject.set(m.projectId, arr);
  }

  return projRows.map((p) =>
    serializeProject(p, tasksByProject.get(p.id) ?? [], memsByProject.get(p.id) ?? []),
  );
}

export async function createProject(
  userId: number,
  input: {
    id?: string;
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
  },
): Promise<ProjectRecord> {
  assertNoSecret(
    [
      input.name,
      input.purpose,
      input.requirements,
      input.goals,
      input.decisions,
      input.problems,
      input.previousAttempts,
      input.currentProgress,
      input.nextSteps,
    ],
    'project',
  );
  const now = new Date();
  const name = input.name.trim().slice(0, 120);
  const [created] = await db
    .insert(projects)
    .values({
      id: input.id?.trim() || `proj-${crypto.randomUUID()}`,
      userId,
      name,
      purpose: (input.purpose ?? '').trim().slice(0, 1000),
      requirements: (input.requirements ?? '').trim().slice(0, 1500),
      goals: (input.goals ?? '').trim().slice(0, 1000),
      decisions: (input.decisions ?? '').trim().slice(0, 1500),
      filesResources: Array.isArray(input.filesResources)
        ? input.filesResources.map((s) => String(s).trim().slice(0, 200)).filter(Boolean).slice(0, 40)
        : [],
      problems: (input.problems ?? '').trim().slice(0, 1000),
      previousAttempts: (input.previousAttempts ?? '').trim().slice(0, 1000),
      currentProgress: (input.currentProgress ?? '').trim().slice(0, 1000),
      nextSteps: (input.nextSteps ?? '').trim().slice(0, 1000),
      versionNumber: 1,
      status: input.status ?? 'active',
      keywords: buildKeywordsString([
        name,
        input.purpose,
        input.requirements,
        input.goals,
        input.currentProgress,
      ]),
      lastAccessedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  const serialized = serializeProject(created, [], []);
  await recordMemoryVersion({
    userId,
    memoryTable: 'projects',
    memoryId: created.id,
    versionNumber: 1,
    snapshot: serialized as unknown as Record<string, unknown>,
    changeReason: 'created',
    changedBy: 'user',
  });
  return serialized;
}

export async function updateProject(
  userId: number,
  projectId: string,
  patch: Partial<{
    name: string;
    purpose: string;
    requirements: string;
    goals: string;
    decisions: string;
    filesResources: string[];
    problems: string;
    previousAttempts: string;
    currentProgress: string;
    nextSteps: string;
    status: ProjectRecord['status'];
    changeReason: string;
    changedBy: string;
  }>,
): Promise<ProjectRecord | null> {
  assertNoSecret(
    [
      patch.name,
      patch.purpose,
      patch.requirements,
      patch.goals,
      patch.decisions,
      patch.problems,
      patch.previousAttempts,
      patch.currentProgress,
      patch.nextSteps,
    ],
    'project update',
  );
  const [existing] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!existing) return null;

  const nextVersion = existing.versionNumber + 1;
  const name = patch.name !== undefined ? patch.name.trim().slice(0, 120) : existing.name;
  const purpose = patch.purpose !== undefined ? patch.purpose.trim().slice(0, 1000) : existing.purpose;
  const goals = patch.goals !== undefined ? patch.goals.trim().slice(0, 1000) : existing.goals;
  const currentProgress =
    patch.currentProgress !== undefined
      ? patch.currentProgress.trim().slice(0, 1000)
      : existing.currentProgress;

  const [updated] = await db
    .update(projects)
    .set({
      name,
      purpose,
      requirements:
        patch.requirements !== undefined ? patch.requirements.trim().slice(0, 1500) : existing.requirements,
      goals,
      decisions: patch.decisions !== undefined ? patch.decisions.trim().slice(0, 1500) : existing.decisions,
      filesResources: Array.isArray(patch.filesResources)
        ? patch.filesResources.map((s) => String(s).trim().slice(0, 200)).filter(Boolean).slice(0, 40)
        : existing.filesResources,
      problems: patch.problems !== undefined ? patch.problems.trim().slice(0, 1000) : existing.problems,
      previousAttempts:
        patch.previousAttempts !== undefined
          ? patch.previousAttempts.trim().slice(0, 1000)
          : existing.previousAttempts,
      currentProgress,
      nextSteps: patch.nextSteps !== undefined ? patch.nextSteps.trim().slice(0, 1000) : existing.nextSteps,
      status: patch.status ?? existing.status,
      versionNumber: nextVersion,
      keywords: buildKeywordsString([name, purpose, goals, currentProgress, patch.requirements ?? existing.requirements]),
      lastAccessedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning();

  if (!updated) return null;
  const [taskRows, memRows] = await Promise.all([
    db.select().from(projectTasks).where(and(eq(projectTasks.projectId, projectId), eq(projectTasks.userId, userId))),
    db.select().from(projectMemories).where(and(eq(projectMemories.projectId, projectId), eq(projectMemories.userId, userId))),
  ]);

  const serialized = serializeProject(
    updated,
    taskRows.map(serializeProjectTask),
    memRows.map(serializeProjectMemory),
  );
  await recordMemoryVersion({
    userId,
    memoryTable: 'projects',
    memoryId: updated.id,
    versionNumber: nextVersion,
    snapshot: {
      name: updated.name,
      purpose: updated.purpose,
      requirements: updated.requirements,
      goals: updated.goals,
      decisions: updated.decisions,
      problems: updated.problems,
      currentProgress: updated.currentProgress,
      nextSteps: updated.nextSteps,
      versionNumber: updated.versionNumber,
      status: updated.status,
    },
    changeReason: patch.changeReason ?? 'updated',
    changedBy: patch.changedBy ?? 'user',
  });
  return serialized;
}

export async function deleteProject(userId: number, projectId: string): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning({ id: projects.id });
  return deleted.length > 0;
}

export async function touchProjectAccessed(userId: number, projectId: string): Promise<void> {
  if (!isNeonDatabaseConfigured()) return;
  await db
    .update(projects)
    .set({ lastAccessedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
}

export async function addProjectTask(
  userId: number,
  projectId: string,
  input: {
    id?: string;
    title: string;
    status?: ProjectTaskRecord['status'];
    priority?: ProjectTaskRecord['priority'];
    notes?: string;
  },
): Promise<ProjectTaskRecord | null> {
  assertNoSecret([input.title, input.notes], 'project task');
  const [proj] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!proj) return null;

  const now = new Date();
  const status = input.status ?? 'pending';
  const [created] = await db
    .insert(projectTasks)
    .values({
      id: input.id?.trim() || `pt-${crypto.randomUUID()}`,
      projectId,
      userId,
      title: input.title.trim().slice(0, 180),
      status,
      priority: input.priority ?? 'medium',
      notes: (input.notes ?? '').trim().slice(0, 600),
      completedAt: status === 'completed' ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await touchProjectAccessed(userId, projectId);
  return serializeProjectTask(created);
}

export async function updateProjectTask(
  userId: number,
  projectId: string,
  taskId: string,
  patch: Partial<{
    title: string;
    status: ProjectTaskRecord['status'];
    priority: ProjectTaskRecord['priority'];
    notes: string;
  }>,
): Promise<ProjectTaskRecord | null> {
  assertNoSecret([patch.title, patch.notes], 'project task update');
  const [existing] = await db
    .select()
    .from(projectTasks)
    .where(
      and(
        eq(projectTasks.id, taskId),
        eq(projectTasks.projectId, projectId),
        eq(projectTasks.userId, userId),
      ),
    )
    .limit(1);
  if (!existing) return null;

  const nextStatus = patch.status ?? existing.status;
  const completedAt =
    nextStatus === 'completed' ? existing.completedAt ?? new Date() : null;

  const [updated] = await db
    .update(projectTasks)
    .set({
      title: patch.title !== undefined ? patch.title.trim().slice(0, 180) : existing.title,
      status: nextStatus,
      priority: patch.priority ?? existing.priority,
      notes: patch.notes !== undefined ? patch.notes.trim().slice(0, 600) : existing.notes,
      completedAt,
      updatedAt: new Date(),
    })
    .where(and(eq(projectTasks.id, taskId), eq(projectTasks.userId, userId)))
    .returning();
  return updated ? serializeProjectTask(updated) : null;
}

export async function deleteProjectTask(
  userId: number,
  projectId: string,
  taskId: string,
): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(projectTasks)
    .where(
      and(
        eq(projectTasks.id, taskId),
        eq(projectTasks.projectId, projectId),
        eq(projectTasks.userId, userId),
      ),
    )
    .returning({ id: projectTasks.id });
  return deleted.length > 0;
}

export async function addProjectMemoryNote(
  userId: number,
  projectId: string,
  input: {
    id?: string;
    title: string;
    content: string;
    memoryType?: ProjectMemoryRecord['memoryType'];
    importance?: number;
    confidence?: number;
    sourceType?: MemorySourceType;
    sourceLabel?: string;
  },
): Promise<ProjectMemoryRecord | null> {
  assertNoSecret([input.title, input.content], 'project memory');
  const [proj] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!proj) return null;

  const now = new Date();
  const title = input.title.trim().slice(0, 140);
  const content = input.content.trim().slice(0, 1600);
  const [created] = await db
    .insert(projectMemories)
    .values({
      id: input.id?.trim() || `pmem-${crypto.randomUUID()}`,
      projectId,
      userId,
      title,
      content,
      memoryType: input.memoryType ?? 'note',
      importance: clampUnit(input.importance, 0.75),
      confidence: clampUnit(input.confidence, 0.9),
      sourceType: input.sourceType ?? 'auto_extracted',
      sourceLabel: (input.sourceLabel ?? 'Project conversation').slice(0, 80),
      keywords: buildKeywordsString([title, content, input.memoryType]),
      version: 1,
      conflictStatus: 'none',
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await touchProjectAccessed(userId, projectId);
  return serializeProjectMemory(created);
}

export async function deleteProjectMemoryNote(
  userId: number,
  projectId: string,
  memId: string,
): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(projectMemories)
    .where(
      and(
        eq(projectMemories.id, memId),
        eq(projectMemories.projectId, projectId),
        eq(projectMemories.userId, userId),
      ),
    )
    .returning({ id: projectMemories.id });
  return deleted.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Emotional Intelligence Memory (temporary uncertain cues + evidence patterns)
// ─────────────────────────────────────────────────────────────────────────────

export async function recordEmotionalContextMemory(
  userId: number,
  input: {
    conversationId?: string | null;
    projectId?: string | null;
    userEmotionCue: EmotionKey;
    userSecondaryEmotions?: EmotionKey[];
    responseIntention: EmotionKey;
    sphereExpression: EmotionKey;
    contextSummary: string;
    supportStyle?: string | null;
    wasHelpful?: boolean | null;
    isSensitive?: boolean;
    confidence?: number;
    ttlDays?: number;
  },
): Promise<EmotionalContextMemoryRecord | null> {
  if (!isNeonDatabaseConfigured()) return null;
  assertNoSecret([input.contextSummary, input.supportStyle], 'emotional context');

  const now = new Date();
  const ttlDays = Math.min(30, Math.max(1, input.ttlDays ?? 14));
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);

  const [created] = await db
    .insert(emotionalContextMemories)
    .values({
      id: `emo-${crypto.randomUUID()}`,
      userId,
      conversationId: input.conversationId ?? null,
      projectId: input.projectId ?? null,
      userEmotionCue: input.userEmotionCue,
      userSecondaryEmotions: (input.userSecondaryEmotions ?? []).slice(0, 3),
      responseIntention: input.responseIntention,
      sphereExpression: input.sphereExpression,
      contextSummary: input.contextSummary.trim().slice(0, 400),
      supportStyle: input.supportStyle ? input.supportStyle.trim().slice(0, 120) : null,
      wasHelpful: input.wasHelpful ?? null,
      isSensitive: Boolean(input.isSensitive),
      isUncertainObservation: true,
      confidence: clampUnit(input.confidence, 0.55),
      sourceType: 'inferred',
      expiresAt,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return serializeEmotionalContext(created);
}

export async function listActiveEmotionalMemories(
  userId: number,
  limit = 20,
): Promise<EmotionalContextMemoryRecord[]> {
  if (!isNeonDatabaseConfigured()) return [];
  const now = new Date();
  const rows = await db
    .select()
    .from(emotionalContextMemories)
    .where(
      and(
        eq(emotionalContextMemories.userId, userId),
        gt(emotionalContextMemories.expiresAt, now),
      ),
    )
    .orderBy(desc(emotionalContextMemories.createdAt))
    .limit(limit);
  return rows.map(serializeEmotionalContext);
}

export async function deleteEmotionalContextMemory(
  userId: number,
  id: string,
): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(emotionalContextMemories)
    .where(and(eq(emotionalContextMemories.id, id), eq(emotionalContextMemories.userId, userId)))
    .returning({ id: emotionalContextMemories.id });
  return deleted.length > 0;
}

export async function clearEmotionalMemoriesForUser(userId: number): Promise<number> {
  if (!isNeonDatabaseConfigured()) return 0;
  const delCtx = await db
    .delete(emotionalContextMemories)
    .where(eq(emotionalContextMemories.userId, userId))
    .returning({ id: emotionalContextMemories.id });
  const delPat = await db
    .delete(emotionalInteractionPatterns)
    .where(eq(emotionalInteractionPatterns.userId, userId))
    .returning({ id: emotionalInteractionPatterns.id });
  return delCtx.length + delPat.length;
}

export async function observeEmotionalInteractionPattern(
  userId: number,
  input: {
    patternKey: string;
    observation: string;
    preferredResponseStyle: string;
    confidence?: number;
    userApproved?: boolean;
  },
): Promise<EmotionalInteractionPatternRecord | null> {
  if (!isNeonDatabaseConfigured()) return null;
  assertNoSecret([input.observation, input.preferredResponseStyle], 'emotional pattern');
  const key = slugify(input.patternKey) || 'general_style';
  const now = new Date();

  const [existing] = await db
    .select()
    .from(emotionalInteractionPatterns)
    .where(
      and(
        eq(emotionalInteractionPatterns.userId, userId),
        eq(emotionalInteractionPatterns.patternKey, key),
      ),
    )
    .limit(1);

  if (existing) {
    if (existing.dismissed) return serializeEmotionalPattern(existing);
    const nextEvidence = existing.evidenceCount + 1;
    const nextConfidence = Math.min(0.95, Math.max(existing.confidence, 0.4 + nextEvidence * 0.1));
    const [updated] = await db
      .update(emotionalInteractionPatterns)
      .set({
        observation: input.observation.trim().slice(0, 320),
        preferredResponseStyle: input.preferredResponseStyle.trim().slice(0, 200),
        evidenceCount: nextEvidence,
        confidence: input.confidence !== undefined ? clampUnit(input.confidence, nextConfidence) : nextConfidence,
        userApproved: input.userApproved ?? existing.userApproved,
        lastObservedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(emotionalInteractionPatterns.id, existing.id),
          eq(emotionalInteractionPatterns.userId, userId),
        ),
      )
      .returning();
    return updated ? serializeEmotionalPattern(updated) : null;
  }

  const [created] = await db
    .insert(emotionalInteractionPatterns)
    .values({
      id: `epat-${crypto.randomUUID()}`,
      userId,
      patternKey: key,
      observation: input.observation.trim().slice(0, 320),
      preferredResponseStyle: input.preferredResponseStyle.trim().slice(0, 200),
      evidenceCount: 1,
      confidence: clampUnit(input.confidence, 0.45),
      userApproved: Boolean(input.userApproved),
      dismissed: false,
      lastObservedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return serializeEmotionalPattern(created);
}

export async function updateEmotionalPattern(
  userId: number,
  patternId: string,
  patch: { userApproved?: boolean; dismissed?: boolean; preferredResponseStyle?: string },
): Promise<EmotionalInteractionPatternRecord | null> {
  if (!isNeonDatabaseConfigured()) return null;
  assertNoSecret([patch.preferredResponseStyle], 'emotional pattern update');
  const setPayload: Partial<typeof emotionalInteractionPatterns.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (typeof patch.userApproved === 'boolean') setPayload.userApproved = patch.userApproved;
  if (typeof patch.dismissed === 'boolean') setPayload.dismissed = patch.dismissed;
  if (typeof patch.preferredResponseStyle === 'string' && patch.preferredResponseStyle.trim()) {
    setPayload.preferredResponseStyle = patch.preferredResponseStyle.trim().slice(0, 200);
  }
  const [updated] = await db
    .update(emotionalInteractionPatterns)
    .set(setPayload)
    .where(
      and(
        eq(emotionalInteractionPatterns.id, patternId),
        eq(emotionalInteractionPatterns.userId, userId),
      ),
    )
    .returning();
  return updated ? serializeEmotionalPattern(updated) : null;
}

export async function deleteEmotionalPattern(userId: number, patternId: string): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  const deleted = await db
    .delete(emotionalInteractionPatterns)
    .where(
      and(
        eq(emotionalInteractionPatterns.id, patternId),
        eq(emotionalInteractionPatterns.userId, userId),
      ),
    )
    .returning({ id: emotionalInteractionPatterns.id });
  return deleted.length > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Conflict Resolution
// ─────────────────────────────────────────────────────────────────────────────

export async function resolvePersonalMemoryConflict(
  userId: number,
  params: {
    currentId: string;
    conflictingId: string;
    action: 'keep_new' | 'keep_existing' | 'merge';
    mergedContent?: string;
  },
): Promise<{ ok: boolean; keptId?: string }> {
  if (!isNeonDatabaseConfigured()) return { ok: false };
  const [current] = await db
    .select()
    .from(personalMemories)
    .where(and(eq(personalMemories.id, params.currentId), eq(personalMemories.userId, userId)))
    .limit(1);
  const [older] = await db
    .select()
    .from(personalMemories)
    .where(and(eq(personalMemories.id, params.conflictingId), eq(personalMemories.userId, userId)))
    .limit(1);
  if (!current || !older) return { ok: false };

  if (params.action === 'keep_new') {
    await db
      .update(personalMemories)
      .set({ isArchived: true, conflictStatus: 'resolved', updatedAt: new Date() })
      .where(and(eq(personalMemories.id, older.id), eq(personalMemories.userId, userId)));
    await updatePersonalMemory(userId, current.id, {
      conflictStatus: 'resolved',
      conflictingWithId: null,
      changeReason: 'conflict_resolved_keep_new',
    });
    return { ok: true, keptId: current.id };
  }

  if (params.action === 'keep_existing') {
    await db
      .update(personalMemories)
      .set({ isArchived: true, conflictStatus: 'resolved', updatedAt: new Date() })
      .where(and(eq(personalMemories.id, current.id), eq(personalMemories.userId, userId)));
    await updatePersonalMemory(userId, older.id, {
      conflictStatus: 'resolved',
      conflictingWithId: null,
      changeReason: 'conflict_resolved_keep_existing',
    });
    return { ok: true, keptId: older.id };
  }

  const merged = (params.mergedContent || `${older.content}\n\nUpdated: ${current.content}`).trim();
  assertNoSecret([merged], 'merged memory');
  await updatePersonalMemory(userId, current.id, {
    content: merged,
    conflictStatus: 'resolved',
    conflictingWithId: null,
    changeReason: 'conflict_resolved_merged',
  });
  await db
    .update(personalMemories)
    .set({ isArchived: true, conflictStatus: 'resolved', updatedAt: new Date() })
    .where(and(eq(personalMemories.id, older.id), eq(personalMemories.userId, userId)));
  return { ok: true, keptId: current.id };
}

// ─────────────────────────────────────────────────────────────────────────────
// Category deletion
// ─────────────────────────────────────────────────────────────────────────────

export async function deleteCategoryMemoriesForUser(
  userId: number,
  category: string,
): Promise<number> {
  if (!isNeonDatabaseConfigured()) return 0;
  const cat = category.trim().toLowerCase();
  if (cat === 'personal' || cat === 'tasks') {
    const r = await db
      .delete(personalMemories)
      .where(and(eq(personalMemories.userId, userId), eq(personalMemories.categorySlug, cat)))
      .returning({ id: personalMemories.id });
    return r.length;
  }
  if (cat === 'knowledge' || cat === 'reference' || cat === 'research' || cat === 'learning') {
    const r = await db
      .delete(knowledgeMemories)
      .where(eq(knowledgeMemories.userId, userId))
      .returning({ id: knowledgeMemories.id });
    return r.length;
  }
  if (cat === 'preferences') {
    const r = await db
      .delete(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .returning({ id: userPreferences.id });
    return r.length;
  }
  if (cat === 'projects') {
    const r = await db
      .delete(projects)
      .where(eq(projects.userId, userId))
      .returning({ id: projects.id });
    return r.length;
  }
  if (cat === 'conversations') {
    const r = await db
      .delete(conversations)
      .where(eq(conversations.userId, userId))
      .returning({ id: conversations.id });
    return r.length;
  }
  if (cat === 'emotional') {
    return clearEmotionalMemoriesForUser(userId);
  }
  return 0;
}

export async function clearAllMemoryTablesForUser(userId: number): Promise<number> {
  if (!isNeonDatabaseConfigured()) return 0;
  const [p, k, pr, proj, conv, emo, epat, leg, logs, fb, ver] = await Promise.all([
    db.delete(personalMemories).where(eq(personalMemories.userId, userId)).returning({ id: personalMemories.id }),
    db.delete(knowledgeMemories).where(eq(knowledgeMemories.userId, userId)).returning({ id: knowledgeMemories.id }),
    db.delete(userPreferences).where(eq(userPreferences.userId, userId)).returning({ id: userPreferences.id }),
    db.delete(projects).where(eq(projects.userId, userId)).returning({ id: projects.id }),
    db.delete(conversations).where(eq(conversations.userId, userId)).returning({ id: conversations.id }),
    db.delete(emotionalContextMemories).where(eq(emotionalContextMemories.userId, userId)).returning({ id: emotionalContextMemories.id }),
    db.delete(emotionalInteractionPatterns).where(eq(emotionalInteractionPatterns.userId, userId)).returning({ id: emotionalInteractionPatterns.id }),
    db.delete(memories).where(eq(memories.userId, userId)).returning({ id: memories.id }),
    db.delete(memoryRetrievalLogs).where(eq(memoryRetrievalLogs.userId, userId)).returning({ id: memoryRetrievalLogs.id }),
    db.delete(memoryFeedback).where(eq(memoryFeedback.userId, userId)).returning({ id: memoryFeedback.id }),
    db.delete(memoryVersions).where(eq(memoryVersions.userId, userId)).returning({ id: memoryVersions.id }),
  ]);
  return p.length + k.length + pr.length + proj.length + conv.length + emo.length + epat.length + leg.length + logs.length + fb.length + ver.length;
}

// ─────────────────────────────────────────────────────────────────────────────
// Non-Destructive Migration from legacy `memories` table
// ─────────────────────────────────────────────────────────────────────────────

export async function migrateLegacyMemoriesForUser(userId: number): Promise<{
  migratedCount: number;
  skippedCount: number;
}> {
  if (!isNeonDatabaseConfigured()) return { migratedCount: 0, skippedCount: 0 };
  const legacyRows = await db
    .select()
    .from(memories)
    .where(eq(memories.userId, userId));

  let migratedCount = 0;
  let skippedCount = 0;

  for (const row of legacyRows) {
    const markerId = `legacy-${row.id}`;
    if (containsSensitiveSecret(`${row.title}\n${row.content}`).hasSecret) {
      skippedCount++;
      continue;
    }

    if (row.category === 'projects') {
      const [exists] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, markerId), eq(projects.userId, userId)))
        .limit(1);
      if (exists) {
        skippedCount++;
        continue;
      }
      await db.insert(projects).values({
        id: markerId,
        userId,
        name: row.title.slice(0, 120),
        purpose: row.content.slice(0, 1000),
        goals: (row.projectGoal ?? '').slice(0, 1000),
        decisions: (row.projectDecisions ?? '').slice(0, 1500),
        currentProgress: (row.projectProgress ?? '').slice(0, 1000),
        nextSteps: (row.projectNextSteps ?? '').slice(0, 1000),
        keywords: row.keywords,
        status: 'active',
        versionNumber: 1,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        lastAccessedAt: row.updatedAt,
      });
      migratedCount++;
    } else if (row.category === 'preferences') {
      const prefKey = slugify(row.title) || markerId;
      const [exists] = await db
        .select({ id: userPreferences.id })
        .from(userPreferences)
        .where(and(eq(userPreferences.userId, userId), eq(userPreferences.preferenceKey, prefKey)))
        .limit(1);
      if (exists) {
        skippedCount++;
        continue;
      }
      await db.insert(userPreferences).values({
        id: markerId,
        userId,
        preferenceKey: prefKey,
        category: 'communication',
        label: row.title.slice(0, 120),
        value: row.content.slice(0, 800),
        userApproved: true,
        importance: 0.85,
        confidence: row.confidence,
        sourceType: 'migrated',
        sourceLabel: row.sourceLabel,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      migratedCount++;
    } else if (row.category === 'reference') {
      const [exists] = await db
        .select({ id: knowledgeMemories.id })
        .from(knowledgeMemories)
        .where(and(eq(knowledgeMemories.id, markerId), eq(knowledgeMemories.userId, userId)))
        .limit(1);
      if (exists) {
        skippedCount++;
        continue;
      }
      await db.insert(knowledgeMemories).values({
        id: markerId,
        userId,
        categorySlug: 'reference',
        title: row.title.slice(0, 140),
        content: row.content.slice(0, 4000),
        knowledgeType: 'reference',
        importance: 0.7,
        confidence: row.confidence,
        sourceType: 'migrated',
        sourceLabel: row.sourceLabel,
        keywords: row.keywords,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      migratedCount++;
    } else {
      const [exists] = await db
        .select({ id: personalMemories.id })
        .from(personalMemories)
        .where(and(eq(personalMemories.id, markerId), eq(personalMemories.userId, userId)))
        .limit(1);
      if (exists) {
        skippedCount++;
        continue;
      }
      await db.insert(personalMemories).values({
        id: markerId,
        userId,
        categorySlug: row.category === 'tasks' ? 'tasks' : 'personal',
        title: row.title.slice(0, 140),
        content: row.content.slice(0, 1600),
        memoryKind: row.category === 'tasks' ? 'goal' : 'fact',
        isSensitive: row.isSensitive,
        userApproved: true,
        importance: 0.75,
        confidence: row.confidence,
        sourceType: 'migrated',
        sourceLabel: row.sourceLabel,
        keywords: row.keywords,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      migratedCount++;
    }
  }

  return { migratedCount, skippedCount };
}

// ─────────────────────────────────────────────────────────────────────────────
// Full Memory Management Centre Snapshot
// ─────────────────────────────────────────────────────────────────────────────

export async function getMemoryCentreSnapshot(userId: number): Promise<MemoryCentreSnapshot> {
  if (!isNeonDatabaseConfigured()) {
    return {
      settings: {
        autoMemoryExtraction: true,
        emotionalMemoryEnabled: true,
        retentionDaysShortTerm: 30,
      },
      counts: {
        personal: 0,
        conversations: 0,
        projects: 0,
        projectTasksPending: 0,
        knowledge: 0,
        preferences: 0,
        emotionalContext: 0,
        emotionalPatterns: 0,
        conflicts: 0,
        legacy: 0,
      },
      personalMemories: [],
      knowledgeMemories: [],
      userPreferences: [],
      projects: [],
      conversations: [],
      emotionalContextMemories: [],
      emotionalInteractionPatterns: [],
      recentlyAdded: [],
      frequentlyRetrieved: [],
      timeline: [],
      conflicts: [],
      categories: [],
    };
  }

  const now = new Date();
  const [
    userRows,
    personalRows,
    knowledgeRows,
    prefRows,
    projList,
    convList,
    emoCtxRows,
    emoPatRows,
    catRows,
    legacyCountRows,
  ] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db
      .select()
      .from(personalMemories)
      .where(and(eq(personalMemories.userId, userId), eq(personalMemories.isArchived, false)))
      .orderBy(desc(personalMemories.updatedAt)),
    db
      .select()
      .from(knowledgeMemories)
      .where(and(eq(knowledgeMemories.userId, userId), eq(knowledgeMemories.isArchived, false)))
      .orderBy(desc(knowledgeMemories.updatedAt)),
    db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .orderBy(desc(userPreferences.updatedAt)),
    listProjectsForUser(userId),
    listConversationsForUser(userId, 30),
    db
      .select()
      .from(emotionalContextMemories)
      .where(
        and(
          eq(emotionalContextMemories.userId, userId),
          gt(emotionalContextMemories.expiresAt, now),
        ),
      )
      .orderBy(desc(emotionalContextMemories.createdAt))
      .limit(40),
    db
      .select()
      .from(emotionalInteractionPatterns)
      .where(
        and(
          eq(emotionalInteractionPatterns.userId, userId),
          eq(emotionalInteractionPatterns.dismissed, false),
        ),
      )
      .orderBy(desc(emotionalInteractionPatterns.lastObservedAt))
      .limit(30),
    db
      .select()
      .from(memoryCategories)
      .where(or(isNull(memoryCategories.userId), eq(memoryCategories.userId, userId))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(eq(memories.userId, userId)),
  ]);

  const user = userRows[0];
  const personal = personalRows.map(serializePersonal);
  const knowledge = knowledgeRows.map(serializeKnowledge);
  const prefs = prefRows.map(serializePreference);
  const emotionalCtx = emoCtxRows.map(serializeEmotionalContext);
  const emotionalPat = emoPatRows.map(serializeEmotionalPattern);

  // Build unified timeline entries
  const entries: MemoryTimelineEntry[] = [];
  for (const p of personal) {
    entries.push({
      id: p.id,
      memoryTable: 'personal_memories',
      category: p.categorySlug,
      title: p.title,
      preview: p.content.slice(0, 180),
      sourceType: p.sourceType,
      sourceLabel: p.sourceLabel,
      importance: p.importance,
      retrievalCount: p.retrievalCount,
      version: p.version,
      conflictStatus: p.conflictStatus,
      createdAtIso: p.createdAtIso,
      updatedAtIso: p.updatedAtIso,
    });
  }
  for (const k of knowledge) {
    entries.push({
      id: k.id,
      memoryTable: 'knowledge_memories',
      category: k.categorySlug,
      title: k.title,
      preview: (k.summary || k.content).slice(0, 180),
      sourceType: k.sourceType,
      sourceLabel: k.sourceLabel,
      importance: k.importance,
      retrievalCount: k.retrievalCount,
      version: k.version,
      conflictStatus: k.conflictStatus,
      createdAtIso: k.createdAtIso,
      updatedAtIso: k.updatedAtIso,
    });
  }
  for (const pr of prefs) {
    entries.push({
      id: pr.id,
      memoryTable: 'user_preferences',
      category: 'preferences',
      title: pr.label,
      preview: pr.value.slice(0, 180),
      sourceType: pr.sourceType,
      sourceLabel: pr.sourceLabel,
      importance: pr.importance,
      retrievalCount: pr.retrievalCount,
      version: pr.version,
      conflictStatus: 'none',
      createdAtIso: pr.createdAtIso,
      updatedAtIso: pr.updatedAtIso,
    });
  }
  for (const proj of projList) {
    entries.push({
      id: proj.id,
      memoryTable: 'projects',
      category: 'projects',
      title: proj.name,
      preview: (proj.currentProgress || proj.purpose || proj.goals || 'Active project').slice(0, 180),
      sourceType: 'explicit',
      sourceLabel: `Project v${proj.versionNumber}`,
      importance: 0.9,
      retrievalCount: proj.memories.reduce((sum, m) => sum + m.retrievalCount, 0),
      version: proj.versionNumber,
      conflictStatus: 'none',
      createdAtIso: proj.createdAtIso,
      updatedAtIso: proj.updatedAtIso,
    });
  }

  const timeline = [...entries].sort(
    (a, b) => new Date(b.updatedAtIso).getTime() - new Date(a.updatedAtIso).getTime(),
  );
  const recentlyAdded = [...entries]
    .sort((a, b) => new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime())
    .slice(0, 20);
  const frequentlyRetrieved = [...entries]
    .filter((e) => e.retrievalCount > 0)
    .sort((a, b) => b.retrievalCount - a.retrievalCount)
    .slice(0, 20);

  // Build conflicts list
  const personalById = new Map(personal.map((p) => [p.id, p]));
  const conflicts: MemoryConflictRecord[] = [];
  for (const p of personal) {
    if (p.conflictStatus === 'conflict' && p.conflictingWithId) {
      const other = personalById.get(p.conflictingWithId);
      if (other) {
        conflicts.push({
          memoryTable: 'personal_memories',
          currentId: p.id,
          currentTitle: p.title,
          currentContent: p.content,
          currentUpdatedAtIso: p.updatedAtIso,
          conflictingId: other.id,
          conflictingTitle: other.title,
          conflictingContent: other.content,
          conflictingUpdatedAtIso: other.updatedAtIso,
        });
      }
    }
  }

  const pendingTasks = projList.reduce(
    (sum, p) => sum + p.tasks.filter((t) => t.status !== 'completed').length,
    0,
  );

  return {
    settings: {
      autoMemoryExtraction: user?.autoMemoryExtraction ?? true,
      emotionalMemoryEnabled: user?.emotionalMemoryEnabled ?? true,
      retentionDaysShortTerm: user?.retentionDaysShortTerm ?? 30,
    },
    counts: {
      personal: personal.length,
      conversations: convList.length,
      projects: projList.length,
      projectTasksPending: pendingTasks,
      knowledge: knowledge.length,
      preferences: prefs.length,
      emotionalContext: emotionalCtx.length,
      emotionalPatterns: emotionalPat.length,
      conflicts: conflicts.length,
      legacy: legacyCountRows[0]?.count ?? 0,
    },
    personalMemories: personal,
    knowledgeMemories: knowledge,
    userPreferences: prefs,
    projects: projList,
    conversations: convList,
    emotionalContextMemories: emotionalCtx,
    emotionalInteractionPatterns: emotionalPat,
    recentlyAdded,
    frequentlyRetrieved,
    timeline: timeline.slice(0, 100),
    conflicts,
    categories: catRows.map((c) => ({
      id: c.id,
      slug: c.slug,
      label: c.label,
      description: c.description,
      kind: c.kind,
      isSystem: c.isSystem,
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Export / Import Backup (strictly user-scoped & secret-blocked)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportUserMemoriesJson(userId: number) {
  const snapshot = await getMemoryCentreSnapshot(userId);
  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    settings: snapshot.settings,
    personalMemories: snapshot.personalMemories,
    knowledgeMemories: snapshot.knowledgeMemories,
    userPreferences: snapshot.userPreferences,
    projects: snapshot.projects,
    emotionalInteractionPatterns: snapshot.emotionalInteractionPatterns,
  };
}

export async function importUserMemoriesJson(
  userId: number,
  payload: unknown,
): Promise<{ imported: number; skippedSecrets: number }> {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid backup payload.');
  }
  const data = payload as Record<string, unknown>;
  let imported = 0;
  let skippedSecrets = 0;

  if (Array.isArray(data.personalMemories)) {
    for (const raw of data.personalMemories.slice(0, 200)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (!title || !content) continue;
      if (containsSensitiveSecret(`${title}\n${content}`).hasSecret) {
        skippedSecrets++;
        continue;
      }
      await createPersonalMemory(userId, {
        title,
        content,
        categorySlug: typeof item.categorySlug === 'string' ? item.categorySlug : 'personal',
        sourceType: 'imported',
        sourceLabel: 'Imported backup',
        importance: typeof item.importance === 'number' ? item.importance : 0.75,
        isSensitive: item.isSensitive === true,
        userApproved: true,
        allowConflictFlag: false,
      });
      imported++;
    }
  }

  if (Array.isArray(data.knowledgeMemories)) {
    for (const raw of data.knowledgeMemories.slice(0, 200)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (!title || !content) continue;
      if (containsSensitiveSecret(`${title}\n${content}`).hasSecret) {
        skippedSecrets++;
        continue;
      }
      await createKnowledgeMemory(userId, {
        title,
        content,
        categorySlug: typeof item.categorySlug === 'string' ? item.categorySlug : 'reference',
        summary: typeof item.summary === 'string' ? item.summary : null,
        sourceReference: typeof item.sourceReference === 'string' ? item.sourceReference : null,
        sourceType: 'imported',
        sourceLabel: 'Imported backup',
      });
      imported++;
    }
  }

  if (Array.isArray(data.userPreferences)) {
    for (const raw of data.userPreferences.slice(0, 100)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const label = typeof item.label === 'string' ? item.label.trim() : '';
      const value = typeof item.value === 'string' ? item.value.trim() : '';
      if (!label || !value) continue;
      if (containsSensitiveSecret(`${label}\n${value}`).hasSecret) {
        skippedSecrets++;
        continue;
      }
      await upsertUserPreference(userId, {
        preferenceKey: typeof item.preferenceKey === 'string' ? item.preferenceKey : undefined,
        label,
        value,
        sourceType: 'imported',
        sourceLabel: 'Imported backup',
      });
      imported++;
    }
  }

  if (Array.isArray(data.projects)) {
    for (const raw of data.projects.slice(0, 50)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name) continue;
      const joined = JSON.stringify(item);
      if (containsSensitiveSecret(joined).hasSecret) {
        skippedSecrets++;
        continue;
      }
      const created = await createProject(userId, {
        name,
        purpose: typeof item.purpose === 'string' ? item.purpose : '',
        requirements: typeof item.requirements === 'string' ? item.requirements : '',
        goals: typeof item.goals === 'string' ? item.goals : '',
        decisions: typeof item.decisions === 'string' ? item.decisions : '',
        problems: typeof item.problems === 'string' ? item.problems : '',
        previousAttempts: typeof item.previousAttempts === 'string' ? item.previousAttempts : '',
        currentProgress: typeof item.currentProgress === 'string' ? item.currentProgress : '',
        nextSteps: typeof item.nextSteps === 'string' ? item.nextSteps : '',
      });
      if (Array.isArray(item.tasks)) {
        for (const t of item.tasks.slice(0, 40)) {
          if (!t || typeof t !== 'object') continue;
          const task = t as Record<string, unknown>;
          if (typeof task.title !== 'string' || !task.title.trim()) continue;
          await addProjectTask(userId, created.id, {
            title: task.title,
            status:
              task.status === 'completed' || task.status === 'in_progress'
                ? task.status
                : 'pending',
            notes: typeof task.notes === 'string' ? task.notes : '',
          });
        }
      }
      imported++;
    }
  }

  return { imported, skippedSecrets };
}
