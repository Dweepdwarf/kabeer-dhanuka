/**
 * VISION — Global Workspace & Attention Engine.
 *
 * Prioritizes important events across cognitive subsystems without broadcasting
 * every event everywhere, prevents duplicate-event flooding, and decides
 * whether an event warrants immediate action, storage, notification, or quiet handling.
 */

import crypto from 'node:crypto';
import type {
  AttentionAction,
  CognitiveStateSnapshot,
  GlobalWorkspaceItem,
} from '../../types/cognitive.ts';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export interface WorkspacePublishInput {
  source: GlobalWorkspaceItem['source'];
  summary: string;
  priority: number;
  relevance: number;
  urgency: number;
  confidence: number;
  dedupKey?: string;
  nowMs?: number;
}

const DEDUP_WINDOW_MS = 12_000;

export function computeAttentionDecision(params: {
  priority: number;
  relevance: number;
  urgency: number;
  confidence: number;
  inStandby: boolean;
  attentionEnabled: boolean;
}): { score: number; action: AttentionAction; targets: string[] } {
  const p = clamp01(params.priority);
  const r = clamp01(params.relevance);
  const u = clamp01(params.urgency);
  const c = clamp01(params.confidence);

  // Weighted attention score
  const score = Number((p * 0.32 + r * 0.28 + u * 0.25 + c * 0.15).toFixed(3));

  if (!params.attentionEnabled) {
    return { score, action: 'quiet', targets: ['activity'] };
  }

  // Respect standby strictly — only critical errors/urgent direct requests surface
  if (params.inStandby && u < 0.9 && p < 0.9) {
    return { score, action: 'quiet', targets: ['buffer'] };
  }

  if (score >= 0.82 && u >= 0.75) {
    return { score, action: 'immediate', targets: ['core', 'emotion', 'sphere', 'planner'] };
  }
  if (score >= 0.72 && r >= 0.6 && c >= 0.5) {
    return { score, action: 'notify', targets: ['core', 'proactive', 'activity'] };
  }
  if (score >= 0.6 && c < 0.5) {
    return { score, action: 'investigate', targets: ['metacognition', 'brains'] };
  }
  if (score >= 0.55 && r >= 0.65) {
    return { score, action: 'remember', targets: ['memory', 'learning'] };
  }
  if (score >= 0.45) {
    return { score, action: 'important', targets: ['core', 'activity'] };
  }
  if (score < 0.22) {
    return { score, action: 'ignore', targets: [] };
  }
  return { score, action: 'quiet', targets: ['buffer'] };
}

export function publishToGlobalWorkspace(
  state: CognitiveStateSnapshot,
  input: WorkspacePublishInput,
): { accepted: boolean; deduplicated: boolean; item: GlobalWorkspaceItem | null } {
  const nowMs = input.nowMs ?? Date.now();
  const dedupKey =
    input.dedupKey ||
    `${input.source}:${input.summary.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 64)}`;

  // Duplicate suppression within short sliding window
  const recentDup = state.workspaceBuffer.find(
    (w) => w.dedupKey === dedupKey && nowMs - (Date.parse(w.timestamp) || 0) < DEDUP_WINDOW_MS,
  );
  if (recentDup) {
    return { accepted: false, deduplicated: true, item: recentDup };
  }

  const decision = computeAttentionDecision({
    priority: input.priority,
    relevance: input.relevance,
    urgency: input.urgency,
    confidence: input.confidence,
    inStandby: state.situational.inStandby,
    attentionEnabled: state.settings.attentionEngineEnabled,
  });

  if (decision.action === 'ignore') {
    return { accepted: false, deduplicated: false, item: null };
  }

  const item: GlobalWorkspaceItem = {
    id: makeId('gw'),
    timestamp: new Date(nowMs).toISOString(),
    source: input.source,
    summary: input.summary.slice(0, 240),
    priority: clamp01(input.priority),
    relevance: clamp01(input.relevance),
    urgency: clamp01(input.urgency),
    confidence: clamp01(input.confidence),
    score: decision.score,
    action: decision.action,
    targetSubsystems: decision.targets,
    dedupKey,
  };

  state.workspaceBuffer.unshift(item);

  // Update active focus only if this item beats or matches current focus or current focus is stale (>2 min)
  const focusAgeMs = state.lastFocus ? nowMs - (Date.parse(state.lastFocus.updatedAt) || 0) : Infinity;
  if (!state.lastFocus || item.score >= state.lastFocus.score - 0.08 || focusAgeMs > 120_000) {
    if (decision.action === 'immediate' || decision.action === 'important' || decision.action === 'investigate') {
      state.lastFocus = {
        summary: item.summary,
        action: item.action,
        score: item.score,
        updatedAt: item.timestamp,
      };
    }
  }

  return { accepted: true, deduplicated: false, item };
}

/**
 * Selects only the highest-priority workspace signals for context injection
 * instead of dumping the entire buffer into prompts.
 */
export function selectPrioritizedSignals(
  state: CognitiveStateSnapshot,
  limit = 4,
): Array<{ source: string; summary: string; priority: number }> {
  const nowMs = Date.now();
  return [...state.workspaceBuffer]
    .filter((w) => w.action !== 'ignore' && nowMs - (Date.parse(w.timestamp) || 0) < 30 * 60 * 1000)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((w) => ({
      source: w.source,
      summary: w.summary,
      priority: w.score,
    }));
}
