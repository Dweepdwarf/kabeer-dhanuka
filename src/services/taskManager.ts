import crypto from 'node:crypto';
import type {
  AutonomousTaskKind,
  AutonomousTaskRecord,
} from '../types/jarvis.ts';
import {
  credentialVault,
  getUserAiPreferences,
} from './credentialStore.ts';
import {
  analyzeUserIntent,
  buildAdaptivePersonalityInstruction,
  buildAgentCollaborationPlan,
  runQualityReview,
} from './intelligenceEngine.ts';
import { buildModelRoutingPlan, classifyPromptTask } from './modelManager.ts';
import { neuralRequestManager } from './multiBrain/neuralRequestManager.ts';

interface RuntimeTaskEntry {
  record: AutonomousTaskRecord;
  scopeKey: string;
  abortController?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}

const MAX_TASKS_PER_SCOPE = 40;
const tasksById = new Map<string, RuntimeTaskEntry>();

function pruneScope(scopeKey: string) {
  const entries = Array.from(tasksById.values())
    .filter((e) => e.scopeKey === scopeKey)
    .sort((a, b) => b.record.createdAtIso.localeCompare(a.record.createdAtIso));
  for (const old of entries.slice(MAX_TASKS_PER_SCOPE)) {
    if (old.record.status === 'completed' || old.record.status === 'cancelled' || old.record.status === 'failed') {
      tasksById.delete(old.record.id);
    }
  }
}

export function listTasksForScope(scopeKey: string): AutonomousTaskRecord[] {
  return Array.from(tasksById.values())
    .filter((entry) => entry.scopeKey === scopeKey)
    .map((entry) => ({ ...entry.record }))
    .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
}

export function getTaskForScope(scopeKey: string, taskId: string): AutonomousTaskRecord | null {
  const entry = tasksById.get(taskId);
  if (!entry || entry.scopeKey !== scopeKey) return null;
  return { ...entry.record };
}

function buildTaskSystemPrompt(kind: AutonomousTaskKind, collaborators: string[]): string {
  const personality = buildAdaptivePersonalityInstruction({ isBroadGoal: kind === 'planning' });
  const roleLabel: Record<AutonomousTaskKind, string> = {
    research: 'Conduct a concise, structured research brief. Clearly distinguish facts from uncertainties; never fabricate sources or links.',
    planning: 'Create an actionable, phased execution plan with clear milestones, prerequisites, and approval checkpoints.',
    analysis: 'Analyse trade-offs, risks, and assumptions rigorously.',
    document: 'Draft a crisp, structured document ready for review.',
    project_review: 'Review project progress, spot incomplete steps or risks, and recommend practical improvements.',
    quality_check: 'Perform a quality review checking completeness, clarity, edge cases, and verification steps.',
    reminder: 'Confirm the reminder concisely.',
  };
  return [
    personality,
    `Coordinated background task (${kind}) led by JARVIS Core with perspectives: ${collaborators.join(' → ')}.`,
    roleLabel[kind],
    'Respond in clean, readable plain text (no JSON wrapper).',
  ].join('\n\n');
}

function startTaskExecution(entry: RuntimeTaskEntry): void {
  const { record, scopeKey } = entry;
  const nowIso = new Date().toISOString();
  record.status = 'running';
  record.startedAtIso = nowIso;

  if (record.kind === 'reminder') {
    const delayMs = Math.max(1000, Math.min(86_400_000, (record.delaySeconds ?? 60) * 1000));
    record.dueAtIso = new Date(Date.now() + delayMs).toISOString();
    record.progressNote = `Scheduled for ${record.dueAtIso} (active server session only).`;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (record.status !== 'running') return;
      record.status = 'completed';
      record.finishedAtIso = new Date().toISOString();
      record.progressNote = 'Reminder due.';
      record.resultSummary = `Reminder triggered: ${record.title}`;
      record.qualityReview = runQualityReview({
        prompt: record.prompt,
        replyText: record.resultSummary,
        intent: analyzeUserIntent(record.prompt),
        toolsExecuted: ['reminder_scheduler'],
        source: 'local',
      });
    }, delayMs);
    return;
  }

  const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
  if (!apiKey) {
    record.status = 'failed';
    record.finishedAtIso = new Date().toISOString();
    record.progressNote = 'Failed — OpenRouter key missing.';
    record.error =
      'No OpenRouter API key is configured. Add one in Settings → AI Connections to execute AI background tasks.';
    return;
  }

  const prefs = getUserAiPreferences(scopeKey);
  const taskCat = classifyPromptTask(record.prompt, false);
  const routing = buildModelRoutingPlan(taskCat, prefs);
  const controller = new AbortController();
  entry.abortController = controller;
  record.executionModel = routing.primary;
  record.progressNote = `Executing via OpenRouter (${routing.primary})…`;

  void (async () => {
    try {
      const completion = await neuralRequestManager.execute({
        mode: 'chat',
        scopeKey,
        brainId: 'planning',
        apiKey,
        freeOnly: prefs.multiBrain.freeOnly !== false && !prefs.multiBrain.allowPaidFallback,
        allowPaidFallback: Boolean(prefs.multiBrain.allowPaidFallback) && prefs.multiBrain.freeOnly === false,
        candidateModels: [routing.primary, routing.fallback].filter((id): id is string => Boolean(id)),
        systemInstruction: buildTaskSystemPrompt(record.kind, record.collaborators),
        prompt: record.prompt,
        history: [],
        signal: controller.signal,
        jsonMode: false,
        purpose: 'background_task',
      });

      if (record.status !== 'running' || controller.signal.aborted) {
        return;
      }

      if (!completion.ok) {
        record.status = 'failed';
        record.finishedAtIso = new Date().toISOString();
        record.progressNote = 'Execution failed.';
        record.error = completion.error.message;
        return;
      }

      const resultText = completion.text.trim();
      const review = runQualityReview({
        prompt: record.prompt,
        replyText: resultText,
        intent: analyzeUserIntent(record.prompt),
        toolsExecuted: ['openrouter_chat', 'background_task_runner', 'quality_reviewer'],
        source: 'openrouter',
      });

      record.status = 'completed';
      record.finishedAtIso = new Date().toISOString();
      record.executionModel = completion.model;
      record.resultSummary = resultText;
      record.qualityReview = review;
      record.progressNote =
        review.errorsDetected.length > 0 || review.missedRequirements.length > 0
          ? 'Completed with quality-review notes.'
          : 'Completed and passed quality checks.';
    } catch (err) {
      if (record.status !== 'running') return;
      record.status = 'failed';
      record.finishedAtIso = new Date().toISOString();
      record.progressNote = 'Execution interrupted.';
      record.error = err instanceof Error ? err.message : 'Unexpected task execution failure.';
    } finally {
      entry.abortController = undefined;
    }
  })();
}

export interface CreateTaskInput {
  scopeKey: string;
  title: string;
  prompt: string;
  kind: AutonomousTaskKind;
  delaySeconds?: number;
}

export function createAutonomousTask(input: CreateTaskInput): AutonomousTaskRecord {
  const cleanTitle = input.title.trim().slice(0, 120) || 'Untitled task';
  const cleanPrompt = input.prompt.trim().slice(0, 2000) || cleanTitle;
  const intent = analyzeUserIntent(`${cleanTitle}. ${cleanPrompt}`);
  const primaryTask = classifyPromptTask(cleanPrompt, false);
  const collab = buildAgentCollaborationPlan(cleanPrompt, primaryTask, 'JARVIS Core');
  const collaborators = collab.collaborators.map((c) => c.agent);

  const id = `task_${crypto.randomBytes(6).toString('hex')}`;
  const nowIso = new Date().toISOString();

  const record: AutonomousTaskRecord = {
    id,
    title: cleanTitle,
    prompt: cleanPrompt,
    kind: input.kind,
    status: intent.approval.requiresApproval ? 'awaiting_approval' : 'queued',
    progressNote: intent.approval.requiresApproval
      ? 'Paused — explicit user approval required before execution.'
      : 'Queued for execution.',
    agent: 'JARVIS Core',
    collaborators,
    requiresApproval: intent.approval.requiresApproval,
    approvalReason: intent.approval.reason,
    riskLevel: intent.approval.riskLevel,
    delaySeconds: input.kind === 'reminder' ? Math.max(5, Math.min(86400, input.delaySeconds ?? 60)) : undefined,
    createdAtIso: nowIso,
  };

  const entry: RuntimeTaskEntry = { record, scopeKey: input.scopeKey };
  tasksById.set(id, entry);
  pruneScope(input.scopeKey);

  if (!record.requiresApproval) {
    startTaskExecution(entry);
  }

  return { ...record };
}

export function approveAutonomousTask(
  scopeKey: string,
  taskId: string,
): { ok: true; task: AutonomousTaskRecord } | { ok: false; error: string; status: number } {
  const entry = tasksById.get(taskId);
  if (!entry || entry.scopeKey !== scopeKey) {
    return { ok: false, error: 'Task not found.', status: 404 };
  }
  if (entry.record.status !== 'awaiting_approval') {
    return { ok: false, error: 'Task is not awaiting approval.', status: 400 };
  }
  entry.record.requiresApproval = false;
  startTaskExecution(entry);
  return { ok: true, task: { ...entry.record } };
}

export function cancelAutonomousTask(
  scopeKey: string,
  taskId: string,
): { ok: true; task: AutonomousTaskRecord } | { ok: false; error: string; status: number } {
  const entry = tasksById.get(taskId);
  if (!entry || entry.scopeKey !== scopeKey) {
    return { ok: false, error: 'Task not found.', status: 404 };
  }
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
  }
  if (entry.abortController) {
    entry.abortController.abort();
    entry.abortController = undefined;
  }
  if (entry.record.status === 'completed' || entry.record.status === 'failed') {
    return { ok: true, task: { ...entry.record } };
  }
  entry.record.status = 'cancelled';
  entry.record.cancelledByUser = true;
  entry.record.finishedAtIso = new Date().toISOString();
  entry.record.progressNote = 'Cancelled by user.';
  return { ok: true, task: { ...entry.record } };
}

export function deleteAutonomousTask(scopeKey: string, taskId: string): boolean {
  const entry = tasksById.get(taskId);
  if (!entry || entry.scopeKey !== scopeKey) return false;
  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  if (entry.abortController) {
    entry.abortController.abort();
  }
  tasksById.delete(taskId);
  return true;
}
