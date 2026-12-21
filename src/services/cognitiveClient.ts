/**
 * VISION — Frontend Client for `/api/v2/cognitive/*`.
 * Lightweight event-driven requests — zero periodic LLM polling.
 */

import type {
  CognitivePublicSnapshot,
  CognitiveSettings,
  GoalRecord,
  ImprovementProposal,
  LearningRecord,
  LearningType,
  ReflectionCycleRecord,
} from '../types/cognitive';

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const cognitiveClient = {
  async getState(): Promise<CognitivePublicSnapshot> {
    const res = await jsonRequest<{ ok: true; state: CognitivePublicSnapshot }>('/api/v2/cognitive/state');
    return res.state;
  },

  async getSettings(): Promise<{ settings: CognitiveSettings; nonWeightTrainingNotice: string }> {
    return jsonRequest<{ ok: true; settings: CognitiveSettings; nonWeightTrainingNotice: string }>(
      '/api/v2/cognitive/settings',
    );
  },

  async updateSettings(patch: Partial<CognitiveSettings>): Promise<CognitiveSettings> {
    const res = await jsonRequest<{ ok: true; settings: CognitiveSettings }>('/api/v2/cognitive/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return res.settings;
  },

  async syncContext(patch: {
    workspace?: string;
    cameraState?: 'active' | 'inactive' | 'unknown';
    micActive?: boolean;
    inStandby?: boolean;
    visualContextSummary?: string | null;
  }): Promise<{ sphereMapping: { sphereState: string; emotionKey: string; description: string } } | null> {
    try {
      const res = await fetch('/api/v2/cognitive/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return null;
      return (await res.json()) as { sphereMapping: { sphereState: string; emotionKey: string; description: string } };
    } catch {
      return null;
    }
  },

  async addLearning(input: {
    type: LearningType;
    content: string;
    verified?: boolean;
    tags?: string[];
  }): Promise<void> {
    await jsonRequest('/api/v2/cognitive/learning', {
      method: 'POST',
      body: JSON.stringify({ ...input, source: 'explicit_feedback', approvedByUser: true }),
    });
  },

  async updateLearning(id: string, patch: { active?: boolean; approvedByUser?: boolean; content?: string }): Promise<LearningRecord> {
    const res = await jsonRequest<{ ok: true; record: LearningRecord }>(`/api/v2/cognitive/learning/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return res.record;
  },

  async deleteLearning(id: string): Promise<void> {
    await jsonRequest(`/api/v2/cognitive/learning/${id}`, { method: 'DELETE' });
  },

  async createGoal(input: {
    title: string;
    description?: string;
    priority?: GoalRecord['priority'];
    nextStep?: string | null;
  }): Promise<GoalRecord> {
    const res = await jsonRequest<{ ok: true; goal: GoalRecord }>('/api/v2/cognitive/goals', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.goal;
  },

  async updateGoal(id: string, patch: Partial<GoalRecord>): Promise<GoalRecord> {
    const res = await jsonRequest<{ ok: true; goal: GoalRecord }>(`/api/v2/cognitive/goals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return res.goal;
  },

  async deleteGoal(id: string): Promise<void> {
    await jsonRequest(`/api/v2/cognitive/goals/${id}`, { method: 'DELETE' });
  },

  async triggerReflection(): Promise<{ cycle: ReflectionCycleRecord; proposals: ImprovementProposal[] }> {
    return jsonRequest<{ ok: true; cycle: ReflectionCycleRecord; proposals: ImprovementProposal[] }>(
      '/api/v2/cognitive/reflect',
      { method: 'POST' },
    );
  },

  async approveProposal(id: string): Promise<ImprovementProposal> {
    const res = await jsonRequest<{ ok: true; proposal: ImprovementProposal }>(
      `/api/v2/cognitive/proposals/${id}/approve`,
      { method: 'POST' },
    );
    return res.proposal;
  },

  async dismissProposal(id: string): Promise<void> {
    await jsonRequest(`/api/v2/cognitive/proposals/${id}/dismiss`, { method: 'POST' });
  },

  async dismissProactive(id: string): Promise<void> {
    await jsonRequest(`/api/v2/cognitive/proactive/${id}/dismiss`, { method: 'POST' });
  },

  async resolveIssue(id: string): Promise<void> {
    await jsonRequest(`/api/v2/cognitive/issues/${id}/resolve`, { method: 'POST' });
  },

  async cancelTask(id: string): Promise<void> {
    await jsonRequest(`/api/v2/cognitive/tasks/${id}/cancel`, { method: 'POST' });
  },

  async clearActivity(): Promise<void> {
    await jsonRequest('/api/v2/cognitive/activity/clear', { method: 'POST' });
  },
};
