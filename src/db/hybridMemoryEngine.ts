import {
  ensureNeonSchemaReady,
  isNeonDatabaseConfigured,
} from './index.ts';
import * as neonEngine from './memoryEngine.ts';
import * as localEngine from './localMemoryEngine.ts';
import { getLocalRecord } from './sqliteStore.ts';
import type {
  EmotionalInteractionPatternRecord,
  KnowledgeMemoryRecord,
  MemoryCentreSnapshot,
  MemoryVersionRecord,
  PersonalMemoryRecord,
  ProjectMemoryRecord,
  ProjectRecord,
  ProjectTaskRecord,
  UserPreferenceRecord,
} from '../types/jarvis.ts';

async function canUseNeon(): Promise<boolean> {
  if (!isNeonDatabaseConfigured()) return false;
  return ensureNeonSchemaReady();
}

function warnFallback(op: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'offline';
  console.warn(`[JARVIS Memory] Neon ${op} unavailable — using local SQLite:`, msg);
}

export async function recordMemoryVersion(
  params: Parameters<typeof neonEngine.recordMemoryVersion>[0],
): Promise<void> {
  localEngine.localRecordVersion({
    userId: params.userId,
    memoryTable: params.memoryTable,
    memoryId: params.memoryId,
    versionNumber: params.versionNumber,
    snapshot: params.snapshot,
    changeReason: params.changeReason,
    changedBy:
      params.changedBy === 'user' || params.changedBy === 'jarvis' || params.changedBy === 'system'
        ? params.changedBy
        : 'user',
  });
  if (await canUseNeon()) {
    try {
      await neonEngine.recordMemoryVersion(params);
    } catch (err) {
      warnFallback('recordMemoryVersion', err);
    }
  }
}

export async function getMemoryVersionsForUser(
  userId: number,
  memoryTable: string,
  memoryId: string,
): Promise<MemoryVersionRecord[]> {
  const local = localEngine.localGetMemoryVersions(userId, memoryTable, memoryId);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.getMemoryVersionsForUser(userId, memoryTable, memoryId);
      const map = new Map<string, MemoryVersionRecord>();
      for (const r of remote) map.set(`${r.versionNumber}-${r.changeReason}`, r);
      for (const l of local) {
        const key = `${l.versionNumber}-${l.changeReason}`;
        if (!map.has(key)) map.set(key, l);
      }
      return Array.from(map.values()).sort((a, b) => b.versionNumber - a.versionNumber);
    } catch (err) {
      warnFallback('getMemoryVersionsForUser', err);
    }
  }
  return local;
}

export async function recordMemoryFeedback(
  params: Parameters<typeof neonEngine.recordMemoryFeedback>[0],
): Promise<void> {
  localEngine.localRecordFeedback(params);
  if (await canUseNeon()) {
    try {
      await neonEngine.recordMemoryFeedback(params);
    } catch (err) {
      warnFallback('recordMemoryFeedback', err);
    }
  }
}

export async function logMemoryRetrievals(
  params: Parameters<typeof neonEngine.logMemoryRetrievals>[0],
): Promise<void> {
  if (await canUseNeon()) {
    try {
      await neonEngine.logMemoryRetrievals(params);
    } catch (err) {
      warnFallback('logMemoryRetrievals', err);
    }
  }
}

export async function updateUserMemoryPreferences(
  userId: number,
  patch: Parameters<typeof neonEngine.updateUserMemoryPreferences>[1],
) {
  const local = localEngine.localUpdateUserMemoryPreferencesSafe(userId, patch);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.updateUserMemoryPreferences(userId, patch);
      return remote ?? local;
    } catch (err) {
      warnFallback('updateUserMemoryPreferences', err);
    }
  }
  return local;
}

export async function upsertConversationTurn(
  params: Parameters<typeof neonEngine.upsertConversationTurn>[0],
): Promise<string | null> {
  const localConvId = localEngine.localUpsertConversationTurn({
    userId: params.userId,
    conversationId: params.conversationId ?? undefined,
    userMessage: params.userMessage,
    assistantMessage: params.assistantReply,
    userEmotion: params.userEmotion,
    jarvisEmotion: params.jarvisEmotion,
    sphereExpression: params.sphereExpression,
    modelLabel: params.modelLabel,
    agent: params.agent,
    task: params.task,
    viaVoice: params.viaVoice,
    language: params.language,
    activeGoal: params.activeGoal ?? undefined,
  });
  if (await canUseNeon()) {
    try {
      const remoteId = await neonEngine.upsertConversationTurn({
        ...params,
        conversationId: params.conversationId ?? localConvId,
      });
      return remoteId ?? localConvId;
    } catch (err) {
      warnFallback('upsertConversationTurn', err);
    }
  }
  return localConvId;
}

export async function listConversationsForUser(userId: number, limit = 40) {
  const local = localEngine.localListConversations(userId);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.listConversationsForUser(userId, limit);
      const map = new Map(remote.map((c) => [c.id, c]));
      for (const l of local) {
        const ex = map.get(l.id);
        if (!ex || l.updatedAtIso >= ex.updatedAtIso) map.set(l.id, l);
      }
      return Array.from(map.values())
        .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso))
        .slice(0, limit);
    } catch (err) {
      warnFallback('listConversationsForUser', err);
    }
  }
  return local.slice(0, limit);
}

export async function deleteConversationForUser(userId: number, conversationId: string): Promise<boolean> {
  const localOk = localEngine.localDeleteConversation(userId, conversationId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteConversationForUser(userId, conversationId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteConversationForUser', err);
    }
  }
  return localOk;
}

export async function pruneExpiredShortTermMemories(userId: number): Promise<void> {
  if (await canUseNeon()) {
    try {
      await neonEngine.pruneExpiredShortTermMemories(userId);
    } catch (err) {
      warnFallback('pruneExpiredShortTermMemories', err);
    }
  }
}

export async function createPersonalMemory(
  userId: number,
  input: Parameters<typeof neonEngine.createPersonalMemory>[1],
): Promise<PersonalMemoryRecord> {
  const local = localEngine.localCreatePersonalMemory({
    userId,
    title: input.title,
    content: input.content,
    categorySlug: input.categorySlug,
    memoryKind: input.memoryKind,
    isSensitive: input.isSensitive,
    userApproved: input.userApproved,
    importance: input.importance,
    confidence: input.confidence,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel,
    inferenceReason: input.inferenceReason ?? undefined,
  });
  if (await canUseNeon()) {
    try {
      return await neonEngine.createPersonalMemory(userId, { ...input, id: local.id });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('createPersonalMemory', err);
    }
  }
  return local;
}

export async function updatePersonalMemory(
  userId: number,
  memoryId: string,
  patch: Parameters<typeof neonEngine.updatePersonalMemory>[2],
): Promise<PersonalMemoryRecord | null> {
  const local = localEngine.localUpdatePersonalMemory(userId, memoryId, patch);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.updatePersonalMemory(userId, memoryId, patch);
      return remote ?? local;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('updatePersonalMemory', err);
    }
  }
  return local;
}

export async function deletePersonalMemory(userId: number, memoryId: string): Promise<boolean> {
  const localOk = localEngine.localDeletePersonalMemory(userId, memoryId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deletePersonalMemory(userId, memoryId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deletePersonalMemory', err);
    }
  }
  return localOk;
}

export async function createKnowledgeMemory(
  userId: number,
  input: Parameters<typeof neonEngine.createKnowledgeMemory>[1],
): Promise<KnowledgeMemoryRecord> {
  const local = localEngine.localCreateKnowledgeMemory({
    userId,
    title: input.title,
    content: input.content,
    categorySlug: input.categorySlug,
    knowledgeType: input.knowledgeType,
    sourceReference: input.sourceReference ?? undefined,
    summary: input.summary ?? undefined,
    importance: input.importance,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel,
  });
  if (await canUseNeon()) {
    try {
      return await neonEngine.createKnowledgeMemory(userId, { ...input, id: local.id });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('createKnowledgeMemory', err);
    }
  }
  return local;
}

export async function updateKnowledgeMemory(
  userId: number,
  memoryId: string,
  patch: Parameters<typeof neonEngine.updateKnowledgeMemory>[2],
): Promise<KnowledgeMemoryRecord | null> {
  const local = localEngine.localUpdateKnowledgeMemory(userId, memoryId, {
    title: patch.title,
    content: patch.content,
    summary: patch.summary ?? undefined,
    sourceReference: patch.sourceReference ?? undefined,
    importance: patch.importance,
  });
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.updateKnowledgeMemory(userId, memoryId, patch);
      return remote ?? local;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('updateKnowledgeMemory', err);
    }
  }
  return local;
}

export async function deleteKnowledgeMemory(userId: number, memoryId: string): Promise<boolean> {
  const localOk = localEngine.localDeleteKnowledgeMemory(userId, memoryId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteKnowledgeMemory(userId, memoryId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteKnowledgeMemory', err);
    }
  }
  return localOk;
}

export async function upsertUserPreference(
  userId: number,
  input: Parameters<typeof neonEngine.upsertUserPreference>[1],
): Promise<UserPreferenceRecord> {
  const local = localEngine.localUpsertUserPreference({
    userId,
    preferenceKey: input.preferenceKey,
    category: input.category,
    label: input.label,
    value: input.value,
    rationale: input.rationale ?? undefined,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel,
  });
  if (await canUseNeon()) {
    try {
      return await neonEngine.upsertUserPreference(userId, { ...input, id: local.id });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('upsertUserPreference', err);
    }
  }
  return local;
}

export async function deleteUserPreference(userId: number, prefId: string): Promise<boolean> {
  const localOk = localEngine.localDeleteUserPreference(userId, prefId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteUserPreference(userId, prefId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteUserPreference', err);
    }
  }
  return localOk;
}

export async function listProjectsForUser(userId: number): Promise<ProjectRecord[]> {
  const local = localEngine.localListProjects(userId);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.listProjectsForUser(userId);
      const map = new Map(remote.map((p) => [p.id, p]));
      for (const l of local) {
        const ex = map.get(l.id);
        if (!ex || l.updatedAtIso >= ex.updatedAtIso) map.set(l.id, l);
      }
      return Array.from(map.values()).sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
    } catch (err) {
      warnFallback('listProjectsForUser', err);
    }
  }
  return local;
}

export async function createProject(
  userId: number,
  input: Parameters<typeof neonEngine.createProject>[1],
): Promise<ProjectRecord> {
  const local = localEngine.localCreateProject({
    userId,
    name: input.name,
    purpose: input.purpose,
    requirements: input.requirements,
    goals: input.goals,
    decisions: input.decisions,
    filesResources: input.filesResources,
    problems: input.problems,
    previousAttempts: input.previousAttempts,
    currentProgress: input.currentProgress,
    nextSteps: input.nextSteps,
    status: input.status,
  });
  if (await canUseNeon()) {
    try {
      return await neonEngine.createProject(userId, { ...input, id: local.id });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('createProject', err);
    }
  }
  return local;
}

export async function updateProject(
  userId: number,
  projectId: string,
  patch: Parameters<typeof neonEngine.updateProject>[2],
): Promise<ProjectRecord | null> {
  const local = localEngine.localUpdateProject(userId, projectId, {
    name: patch.name,
    purpose: patch.purpose,
    requirements: patch.requirements,
    goals: patch.goals,
    decisions: patch.decisions,
    filesResources: patch.filesResources,
    problems: patch.problems,
    previousAttempts: patch.previousAttempts,
    currentProgress: patch.currentProgress,
    nextSteps: patch.nextSteps,
    status: patch.status,
  });
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.updateProject(userId, projectId, patch);
      return remote ?? local;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('updateProject', err);
    }
  }
  return local;
}

export async function deleteProject(userId: number, projectId: string): Promise<boolean> {
  const localOk = localEngine.localDeleteProject(userId, projectId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteProject(userId, projectId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteProject', err);
    }
  }
  return localOk;
}

export async function touchProjectAccessed(userId: number, projectId: string): Promise<void> {
  if (await canUseNeon()) {
    try {
      await neonEngine.touchProjectAccessed(userId, projectId);
    } catch (err) {
      warnFallback('touchProjectAccessed', err);
    }
  }
}

export async function addProjectTask(
  userId: number,
  projectId: string,
  input: Parameters<typeof neonEngine.addProjectTask>[2],
): Promise<ProjectTaskRecord | null> {
  const local = localEngine.localAddProjectTask({
    userId,
    projectId,
    title: input.title,
    priority: input.priority,
    notes: input.notes,
    status: input.status,
  });
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.addProjectTask(userId, projectId, { ...input, id: local.id });
      return remote ?? local;
    } catch (err) {
      warnFallback('addProjectTask', err);
    }
  }
  return local;
}

export async function updateProjectTask(
  userId: number,
  projectId: string,
  taskId: string,
  patch: Parameters<typeof neonEngine.updateProjectTask>[3],
): Promise<ProjectTaskRecord | null> {
  const local = localEngine.localUpdateProjectTask(userId, projectId, taskId, patch);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.updateProjectTask(userId, projectId, taskId, patch);
      return remote ?? local;
    } catch (err) {
      warnFallback('updateProjectTask', err);
    }
  }
  return local;
}

export async function deleteProjectTask(
  userId: number,
  projectId: string,
  taskId: string,
): Promise<boolean> {
  const localOk = localEngine.localDeleteProjectTask(userId, projectId, taskId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteProjectTask(userId, projectId, taskId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteProjectTask', err);
    }
  }
  return localOk;
}

export async function addProjectMemoryNote(
  userId: number,
  projectId: string,
  input: Parameters<typeof neonEngine.addProjectMemoryNote>[2],
): Promise<ProjectMemoryRecord | null> {
  const local = localEngine.localAddProjectMemoryNote({
    userId,
    projectId,
    title: input.title,
    content: input.content,
    memoryType: input.memoryType,
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel,
    importance: input.importance,
  });
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.addProjectMemoryNote(userId, projectId, { ...input, id: local.id });
      return remote ?? local;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECRET_BLOCKED:')) throw err;
      warnFallback('addProjectMemoryNote', err);
    }
  }
  return local;
}

export async function deleteProjectMemoryNote(
  userId: number,
  projectId: string,
  memId: string,
): Promise<boolean> {
  const localOk = localEngine.localDeleteProjectMemoryNote(userId, projectId, memId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteProjectMemoryNote(userId, projectId, memId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteProjectMemoryNote', err);
    }
  }
  return localOk;
}

export async function recordEmotionalContextMemory(
  userId: number,
  input: Parameters<typeof neonEngine.recordEmotionalContextMemory>[1],
) {
  if (await canUseNeon()) {
    try {
      return await neonEngine.recordEmotionalContextMemory(userId, input);
    } catch (err) {
      warnFallback('recordEmotionalContextMemory', err);
    }
  }
  return null;
}

export async function listActiveEmotionalMemories(userId: number, limit = 20) {
  const local = localEngine.localListEmotionalMemories(userId);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.listActiveEmotionalMemories(userId, limit);
      return remote.length > 0 ? remote : local.slice(0, limit);
    } catch (err) {
      warnFallback('listActiveEmotionalMemories', err);
    }
  }
  return local.slice(0, limit);
}

export async function deleteEmotionalContextMemory(userId: number, id: string): Promise<boolean> {
  const localOk = localEngine.localDeleteEmotionalMemory(userId, id);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteEmotionalContextMemory(userId, id);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteEmotionalContextMemory', err);
    }
  }
  return localOk;
}

export async function clearEmotionalMemoriesForUser(userId: number): Promise<number> {
  const localCount = localEngine.localClearEmotionalMemories(userId);
  if (await canUseNeon()) {
    try {
      const remoteCount = await neonEngine.clearEmotionalMemoriesForUser(userId);
      return Math.max(localCount, remoteCount);
    } catch (err) {
      warnFallback('clearEmotionalMemoriesForUser', err);
    }
  }
  return localCount;
}

export async function observeEmotionalInteractionPattern(
  userId: number,
  input: Parameters<typeof neonEngine.observeEmotionalInteractionPattern>[1],
) {
  if (await canUseNeon()) {
    try {
      return await neonEngine.observeEmotionalInteractionPattern(userId, input);
    } catch (err) {
      warnFallback('observeEmotionalInteractionPattern', err);
    }
  }
  return null;
}

export async function updateEmotionalPattern(
  userId: number,
  patternId: string,
  patch: Parameters<typeof neonEngine.updateEmotionalPattern>[2],
): Promise<EmotionalInteractionPatternRecord | null> {
  const local = localEngine.localUpdateEmotionalPattern(userId, patternId, patch);
  if (await canUseNeon()) {
    try {
      const remote = await neonEngine.updateEmotionalPattern(userId, patternId, patch);
      return remote ?? local;
    } catch (err) {
      warnFallback('updateEmotionalPattern', err);
    }
  }
  return local;
}

export async function deleteEmotionalPattern(userId: number, patternId: string): Promise<boolean> {
  const localOk = localEngine.localDeleteEmotionalPattern(userId, patternId);
  if (await canUseNeon()) {
    try {
      const remoteOk = await neonEngine.deleteEmotionalPattern(userId, patternId);
      return remoteOk || localOk;
    } catch (err) {
      warnFallback('deleteEmotionalPattern', err);
    }
  }
  return localOk;
}

export async function resolvePersonalMemoryConflict(
  userId: number,
  params: Parameters<typeof neonEngine.resolvePersonalMemoryConflict>[1],
) {
  if (await canUseNeon()) {
    try {
      return await neonEngine.resolvePersonalMemoryConflict(userId, params);
    } catch (err) {
      warnFallback('resolvePersonalMemoryConflict', err);
    }
  }
  return { ok: false };
}

export async function deleteCategoryMemoriesForUser(userId: number, category: string): Promise<number> {
  const localCount = localEngine.localDeleteCategory(userId, category);
  if (await canUseNeon()) {
    try {
      const remoteCount = await neonEngine.deleteCategoryMemoriesForUser(userId, category);
      return Math.max(localCount, remoteCount);
    } catch (err) {
      warnFallback('deleteCategoryMemoriesForUser', err);
    }
  }
  return localCount;
}

export async function clearAllMemoryTablesForUser(userId: number): Promise<number> {
  const localCount = localEngine.localClearAllMemoryTables(userId);
  if (await canUseNeon()) {
    try {
      const remoteCount = await neonEngine.clearAllMemoryTablesForUser(userId);
      return Math.max(localCount, remoteCount);
    } catch (err) {
      warnFallback('clearAllMemoryTablesForUser', err);
    }
  }
  return localCount;
}

export async function migrateLegacyMemoriesForUser(userId: number) {
  const localRes = localEngine.localMigrateLegacyMemories(userId);
  if (await canUseNeon()) {
    try {
      const remoteRes = await neonEngine.migrateLegacyMemoriesForUser(userId);
      return {
        migratedCount: Math.max(localRes.migratedCount, remoteRes.migratedCount),
        skippedCount: Math.max(localRes.skippedCount, remoteRes.skippedCount),
      };
    } catch (err) {
      warnFallback('migrateLegacyMemoriesForUser', err);
    }
  }
  return localRes;
}

function mergeById<T extends { id: string; updatedAtIso?: string }>(
  remote: T[],
  local: T[],
  deletedCheck?: (id: string) => boolean,
): T[] {
  const map = new Map<string, T>();
  for (const r of remote) {
    if (deletedCheck?.(r.id)) continue;
    map.set(r.id, r);
  }
  for (const l of local) {
    const existing = map.get(l.id);
    if (!existing) {
      map.set(l.id, l);
    } else if (l.updatedAtIso && existing.updatedAtIso && l.updatedAtIso > existing.updatedAtIso) {
      map.set(l.id, l);
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    (b.updatedAtIso ?? '').localeCompare(a.updatedAtIso ?? ''),
  );
}

/**
 * Returns a unified Memory Management Centre snapshot combining persistent local SQLite
 * and live Neon PostgreSQL records (when configured & reachable).
 */
export async function getMemoryCentreSnapshot(userId: number): Promise<MemoryCentreSnapshot> {
  const local = localEngine.localGetMemoryCentreSnapshot(userId);
  if (!(await canUseNeon())) {
    return local;
  }

  try {
    const remote = await neonEngine.getMemoryCentreSnapshot(userId);
    const scope = `uid_${userId}`;

    const personalMemories = mergeById(
      remote.personalMemories,
      local.personalMemories,
      (id) => Boolean(getLocalRecord(scope, 'personal_memory', id)?.deleted),
    );
    const knowledgeMemories = mergeById(
      remote.knowledgeMemories,
      local.knowledgeMemories,
      (id) => Boolean(getLocalRecord(scope, 'knowledge', id)?.deleted),
    );
    const userPreferences = mergeById(
      remote.userPreferences,
      local.userPreferences,
      (id) => Boolean(getLocalRecord(scope, 'preference', id)?.deleted),
    );
    const projects = mergeById(
      remote.projects,
      local.projects,
      (id) => Boolean(getLocalRecord(scope, 'project', id)?.deleted),
    );
    const conversations = mergeById(
      remote.conversations,
      local.conversations,
      (id) => Boolean(getLocalRecord(scope, 'conversation', id)?.deleted),
    );

    const timelineMap = new Map<string, MemoryCentreSnapshot['timeline'][number]>();
    for (const item of [...remote.timeline, ...local.timeline]) {
      const key = `${item.memoryTable}:${item.id}`;
      const prev = timelineMap.get(key);
      if (!prev || item.updatedAtIso >= prev.updatedAtIso) timelineMap.set(key, item);
    }
    const timeline = Array.from(timelineMap.values()).sort((a, b) =>
      b.updatedAtIso.localeCompare(a.updatedAtIso),
    );

    const pendingTasks = projects.reduce(
      (sum, p) => sum + p.tasks.filter((t) => t.status !== 'completed').length,
      0,
    );

    return {
      settings: remote.settings ?? local.settings,
      counts: {
        personal: personalMemories.length,
        conversations: conversations.length,
        projects: projects.length,
        projectTasksPending: pendingTasks,
        knowledge: knowledgeMemories.length,
        preferences: userPreferences.length,
        emotionalContext: Math.max(
          remote.emotionalContextMemories.length,
          local.emotionalContextMemories.length,
        ),
        emotionalPatterns: Math.max(
          remote.emotionalInteractionPatterns.length,
          local.emotionalInteractionPatterns.length,
        ),
        conflicts: remote.conflicts.length,
        legacy: Math.max(remote.counts.legacy, local.counts.legacy),
      },
      personalMemories,
      knowledgeMemories,
      userPreferences,
      projects,
      conversations,
      emotionalContextMemories:
        remote.emotionalContextMemories.length > 0
          ? remote.emotionalContextMemories
          : local.emotionalContextMemories,
      emotionalInteractionPatterns:
        remote.emotionalInteractionPatterns.length > 0
          ? remote.emotionalInteractionPatterns
          : local.emotionalInteractionPatterns,
      recentlyAdded: timeline.slice(0, 12),
      frequentlyRetrieved: [...timeline]
        .sort((a, b) => b.retrievalCount - a.retrievalCount)
        .slice(0, 12),
      timeline,
      conflicts: remote.conflicts,
      categories: remote.categories.length >= local.categories.length ? remote.categories : local.categories,
    };
  } catch (err) {
    warnFallback('getMemoryCentreSnapshot', err);
    return local;
  }
}

export async function exportUserMemoriesJson(userId: number) {
  if (await canUseNeon()) {
    try {
      return await neonEngine.exportUserMemoriesJson(userId);
    } catch (err) {
      warnFallback('exportUserMemoriesJson', err);
    }
  }
  return localEngine.localExportUserMemoriesJson(userId);
}

export async function importUserMemoriesJson(userId: number, payload: unknown) {
  const localRes = localEngine.localImportUserMemoriesJson(userId, payload);
  if (await canUseNeon()) {
    try {
      const remoteRes = await neonEngine.importUserMemoriesJson(userId, payload);
      return {
        imported: Math.max(localRes.imported, remoteRes.imported),
        skippedSecrets: Math.max(localRes.skippedSecrets, remoteRes.skippedSecrets),
      };
    } catch (err) {
      warnFallback('importUserMemoriesJson', err);
    }
  }
  return localRes;
}
