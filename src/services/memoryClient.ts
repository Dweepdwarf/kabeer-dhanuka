import { authFetch } from '../lib/firebase';
import type {
  EmotionalInteractionPatternRecord,
  KnowledgeMemoryRecord,
  MemoryCategory,
  MemoryCentreSnapshot,
  MemoryItem,
  MemorySettings,
  MemoryVersionRecord,
  PersonalMemoryRecord,
  ProjectMemoryRecord,
  ProjectRecord,
  ProjectTaskRecord,
  UserPreferenceRecord,
} from '../types/jarvis';
import type { IMemoryRepository, MemorySaveOptions } from './contracts';

export class MemoryApiError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly requiresConfirmation?: boolean;

  constructor(
    message: string,
    code = 'MEMORY_API_ERROR',
    status?: number,
    requiresConfirmation = false,
  ) {
    super(message);
    this.name = 'MemoryApiError';
    this.code = code;
    this.status = status;
    this.requiresConfirmation = requiresConfirmation;
  }
}

async function parseErrorResponse(response: Response): Promise<MemoryApiError> {
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }
  const message =
    payload && typeof payload.error === 'string' && payload.error.trim()
      ? payload.error.trim()
      : `Memory request failed (${response.status}).`;
  const code = payload && typeof payload.code === 'string' ? payload.code : 'MEMORY_API_ERROR';
  const requiresConfirmation = payload?.code === 'SENSITIVE_CONFIRMATION_REQUIRED';
  return new MemoryApiError(message, code, response.status, requiresConfirmation);
}

/**
 * Authenticated PostgreSQL-backed implementation of IMemoryRepository
 * plus the complete Memory Management Centre API client.
 */
export class ApiMemoryRepository implements IMemoryRepository {
  async list(params?: { category?: MemoryCategory | 'all'; query?: string }): Promise<MemoryItem[]> {
    const search = new URLSearchParams();
    if (params?.category && params.category !== 'all') search.set('category', params.category);
    if (params?.query && params.query.trim()) search.set('q', params.query.trim());
    const qs = search.toString();
    const res = await authFetch(`/api/memories${qs ? `?${qs}` : ''}`);
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as { memories?: MemoryItem[] };
    return Array.isArray(data.memories) ? data.memories : [];
  }

  async save(
    item: Omit<MemoryItem, 'id' | 'updatedAt'> & { id?: string; updatedAt?: string },
    options?: MemorySaveOptions,
  ): Promise<MemoryItem> {
    const res = await authFetch('/api/memories', {
      method: 'POST',
      body: JSON.stringify({
        category: item.category,
        title: item.title,
        content: item.content,
        sourceLabel: item.sourceLabel,
        isSensitive: item.isSensitive,
        projectGoal: item.projectGoal,
        projectDecisions: item.projectDecisions,
        projectProgress: item.projectProgress,
        projectNextSteps: item.projectNextSteps,
        confirmSensitive: options?.confirmSensitive === true,
      }),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as { memory: MemoryItem };
    return data.memory;
  }

  async update(
    id: string,
    item: Omit<MemoryItem, 'id' | 'updatedAt'>,
    options?: MemorySaveOptions,
  ): Promise<MemoryItem> {
    const res = await authFetch(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        category: item.category,
        title: item.title,
        content: item.content,
        sourceLabel: item.sourceLabel,
        isSensitive: item.isSensitive,
        projectGoal: item.projectGoal,
        projectDecisions: item.projectDecisions,
        projectProgress: item.projectProgress,
        projectNextSteps: item.projectNextSteps,
        confirmSensitive: options?.confirmSensitive === true,
      }),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as { memory: MemoryItem };
    return data.memory;
  }

  async remove(id: string): Promise<void> {
    const res = await authFetch(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async clearAll(): Promise<void> {
    const res = await authFetch('/api/memories', {
      method: 'DELETE',
      body: JSON.stringify({ confirmClear: true }),
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async getSettings(): Promise<MemorySettings> {
    const res = await authFetch('/api/memories/settings');
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as MemorySettings;
    return {
      autoMemoryExtraction: data.autoMemoryExtraction !== false,
      emotionalMemoryEnabled: data.emotionalMemoryEnabled !== false,
      retentionDaysShortTerm: data.retentionDaysShortTerm ?? 30,
    };
  }

  async updateSettings(patch: Partial<MemorySettings>): Promise<MemorySettings> {
    const res = await authFetch('/api/memories/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as MemorySettings;
    return {
      autoMemoryExtraction: data.autoMemoryExtraction !== false,
      emotionalMemoryEnabled: data.emotionalMemoryEnabled !== false,
      retentionDaysShortTerm: data.retentionDaysShortTerm ?? 30,
    };
  }

  // ── Full Memory Management Centre ──────────────────────────────────────────

  async getCentreSnapshot(): Promise<MemoryCentreSnapshot> {
    const res = await authFetch('/api/memory-centre');
    if (!res.ok) throw await parseErrorResponse(res);
    return (await res.json()) as MemoryCentreSnapshot;
  }

  async getVersions(table: string, id: string): Promise<MemoryVersionRecord[]> {
    const qs = new URLSearchParams({ table, id }).toString();
    const res = await authFetch(`/api/memories/versions?${qs}`);
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as { versions?: MemoryVersionRecord[] };
    return data.versions ?? [];
  }

  async resolveConflict(params: {
    currentId: string;
    conflictingId: string;
    action: 'keep_new' | 'keep_existing' | 'merge';
    mergedContent?: string;
  }): Promise<void> {
    const res = await authFetch('/api/memories/conflicts/resolve', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async sendFeedback(params: {
    memoryTable: string;
    memoryId: string;
    feedbackType: 'helpful' | 'unhelpful' | 'outdated' | 'incorrect';
    comment?: string;
  }): Promise<void> {
    const res = await authFetch('/api/memories/feedback', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async migrateLegacy(): Promise<{ migratedCount: number; skippedCount: number }> {
    const res = await authFetch('/api/memories/migrate-legacy', { method: 'POST' });
    if (!res.ok) throw await parseErrorResponse(res);
    return (await res.json()) as { migratedCount: number; skippedCount: number };
  }

  async deleteCategory(category: string): Promise<number> {
    const res = await authFetch(`/api/memories/category/${encodeURIComponent(category)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as { deletedCount?: number };
    return data.deletedCount ?? 0;
  }

  async exportBackup(): Promise<unknown> {
    const res = await authFetch('/api/memories/export');
    if (!res.ok) throw await parseErrorResponse(res);
    return await res.json();
  }

  async importBackup(payload: unknown): Promise<{ imported: number; skippedSecrets: number }> {
    const res = await authFetch('/api/memories/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return (await res.json()) as { imported: number; skippedSecrets: number };
  }

  // Personal memories
  async createPersonal(input: {
    title: string;
    content: string;
    categorySlug?: string;
    memoryKind?: PersonalMemoryRecord['memoryKind'];
    importance?: number;
  }): Promise<PersonalMemoryRecord> {
    const res = await authFetch('/api/personal-memories', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { memory: PersonalMemoryRecord }).memory;
  }

  async updatePersonal(
    id: string,
    patch: { title?: string; content?: string; importance?: number },
  ): Promise<PersonalMemoryRecord> {
    const res = await authFetch(`/api/personal-memories/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { memory: PersonalMemoryRecord }).memory;
  }

  async deletePersonal(id: string): Promise<void> {
    const res = await authFetch(`/api/personal-memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  // Knowledge memories
  async createKnowledge(input: {
    title: string;
    content: string;
    knowledgeType?: KnowledgeMemoryRecord['knowledgeType'];
    summary?: string;
    sourceReference?: string;
  }): Promise<KnowledgeMemoryRecord> {
    const res = await authFetch('/api/knowledge-memories', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { memory: KnowledgeMemoryRecord }).memory;
  }

  async deleteKnowledge(id: string): Promise<void> {
    const res = await authFetch(`/api/knowledge-memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  // Structured preferences
  async savePreference(input: {
    label: string;
    value: string;
    category?: UserPreferenceRecord['category'];
    rationale?: string;
  }): Promise<UserPreferenceRecord> {
    const res = await authFetch('/api/preferences-memory', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { preference: UserPreferenceRecord }).preference;
  }

  async deletePreference(id: string): Promise<void> {
    const res = await authFetch(`/api/preferences-memory/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  // Projects & tasks
  async createProject(input: Partial<ProjectRecord> & { name: string }): Promise<ProjectRecord> {
    const res = await authFetch('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { project: ProjectRecord }).project;
  }

  async updateProject(id: string, patch: Partial<ProjectRecord>): Promise<ProjectRecord> {
    const res = await authFetch(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { project: ProjectRecord }).project;
  }

  async deleteProject(id: string): Promise<void> {
    const res = await authFetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async addProjectTask(projectId: string, title: string, priority: ProjectTaskRecord['priority'] = 'medium'): Promise<ProjectTaskRecord> {
    const res = await authFetch(`/api/projects/${encodeURIComponent(projectId)}/tasks`, {
      method: 'POST',
      body: JSON.stringify({ title, priority }),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { task: ProjectTaskRecord }).task;
  }

  async updateProjectTask(projectId: string, taskId: string, patch: Partial<ProjectTaskRecord>): Promise<ProjectTaskRecord> {
    const res = await authFetch(
      `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    );
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { task: ProjectTaskRecord }).task;
  }

  async deleteProjectTask(projectId: string, taskId: string): Promise<void> {
    const res = await authFetch(
      `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async addProjectNote(projectId: string, title: string, content: string, memoryType: ProjectMemoryRecord['memoryType'] = 'note'): Promise<ProjectMemoryRecord> {
    const res = await authFetch(`/api/projects/${encodeURIComponent(projectId)}/memories`, {
      method: 'POST',
      body: JSON.stringify({ title, content, memoryType }),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { memory: ProjectMemoryRecord }).memory;
  }

  // Emotional memory
  async deleteEmotionalCue(id: string): Promise<void> {
    const res = await authFetch(`/api/emotional-memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async clearEmotionalMemory(): Promise<void> {
    const res = await authFetch('/api/emotional-memories', { method: 'DELETE' });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async updateEmotionalPattern(
    id: string,
    patch: { userApproved?: boolean; dismissed?: boolean },
  ): Promise<EmotionalInteractionPatternRecord> {
    const res = await authFetch(`/api/emotional-patterns/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    return ((await res.json()) as { pattern: EmotionalInteractionPatternRecord }).pattern;
  }

  async deleteEmotionalPattern(id: string): Promise<void> {
    const res = await authFetch(`/api/emotional-patterns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }

  async deleteConversation(id: string): Promise<void> {
    const res = await authFetch(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw await parseErrorResponse(res);
  }
}

export const memoryRepository = new ApiMemoryRepository();
