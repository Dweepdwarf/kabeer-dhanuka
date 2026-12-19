import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Info,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import {
  approveAutonomousTaskApi,
  cancelAutonomousTaskApi,
  createAutonomousTaskApi,
  deleteAutonomousTaskApi,
  fetchAutonomousTasks,
  fetchIntelligenceStatus,
} from '../services/aiClient';
import type {
  AutonomousTaskKind,
  AutonomousTaskRecord,
  ClientSituationalState,
  ProactiveInsight,
  SelfAwarenessSnapshot,
  SelfImprovementProposal,
} from '../types/jarvis';

interface IntelligencePanelProps {
  clientState: ClientSituationalState;
}

const TASK_KIND_OPTIONS: Array<{ value: AutonomousTaskKind; label: string }> = [
  { value: 'research', label: 'Research Brief' },
  { value: 'planning', label: 'Project Plan' },
  { value: 'analysis', label: 'Trade-off Analysis' },
  { value: 'document', label: 'Draft Document' },
  { value: 'project_review', label: 'Project Review' },
  { value: 'quality_check', label: 'Quality Check' },
  { value: 'reminder', label: 'Session Reminder' },
];

function formatTaskStatus(status: AutonomousTaskRecord['status']): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'awaiting_approval':
      return 'Awaiting approval';
    case 'running':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}

export const IntelligencePanel: React.FC<IntelligencePanelProps> = ({ clientState }) => {
  const [snapshot, setSnapshot] = useState<SelfAwarenessSnapshot | null>(null);
  const [insights, setInsights] = useState<ProactiveInsight[]>([]);
  const [improvements, setImprovements] = useState<SelfImprovementProposal[]>([]);
  const [tasks, setTasks] = useState<AutonomousTaskRecord[]>([]);
  const [persistenceNote, setPersistenceNote] = useState(
    'Runs inside the active JARVIS server session only; tasks do not continue after server shutdown.',
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<AutonomousTaskKind>('research');
  const [delaySeconds, setDelaySeconds] = useState(60);
  const [creating, setCreating] = useState(false);

  const refreshAll = useCallback(async () => {
    setError(null);
    try {
      const [statusRes, tasksRes] = await Promise.all([
        fetchIntelligenceStatus(clientState),
        fetchAutonomousTasks(),
      ]);
      setSnapshot(statusRes.snapshot);
      setInsights(statusRes.insights);
      setImprovements(statusRes.improvements);
      setTasks(tasksRes.tasks);
      if (statusRes.taskPersistenceNote) {
        setPersistenceNote(statusRes.taskPersistenceNote);
      } else if (tasksRes.persistenceNote) {
        setPersistenceNote(tasksRes.persistenceNote);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh intelligence status.');
    } finally {
      setLoading(false);
    }
  }, [clientState]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Poll only while at least one task is actively running or queued
  useEffect(() => {
    const hasActive = tasks.some((t) => t.status === 'running' || t.status === 'queued');
    if (!hasActive) return undefined;
    const timer = window.setInterval(() => {
      void refreshAll();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [tasks, refreshAll]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!title.trim() && !prompt.trim()) || creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await createAutonomousTaskApi({
        title: title.trim() || prompt.trim().slice(0, 80),
        prompt: prompt.trim() || title.trim(),
        kind,
        delaySeconds: kind === 'reminder' ? Math.max(5, Math.min(86400, delaySeconds)) : undefined,
      });
      setTitle('');
      setPrompt('');
      setExpandedTaskId(res.task.id);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create task.');
    } finally {
      setCreating(false);
    }
  };

  const handleApprove = async (taskId: string) => {
    setBusyTaskId(taskId);
    setError(null);
    try {
      await approveAutonomousTaskApi(taskId);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve task.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleCancel = async (taskId: string) => {
    setBusyTaskId(taskId);
    setError(null);
    try {
      await cancelAutonomousTaskApi(taskId);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel task.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDelete = async (taskId: string) => {
    setBusyTaskId(taskId);
    setError(null);
    try {
      await deleteAutonomousTaskApi(taskId);
      if (expandedTaskId === taskId) setExpandedTaskId(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete task.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const availableTools = snapshot?.availableTools.filter((t) => t.available) ?? [];
  const unavailableTools = snapshot?.availableTools.filter((t) => !t.available) ?? [];

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[1040px] space-y-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] pb-6">
          <div>
            <h1 className="text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
              Intelligence
            </h1>
            <p className="mt-1.5 max-w-[68ch] text-[14px] text-[#8B8B96]">
              Live functional self-awareness, approval-gated background tasks, proactive checks, and evidence-backed improvement notes. Functional orchestration only—no claimed consciousness.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0B0B0F] px-3.5 py-2 text-[13px] text-[#D4D4DC] transition-colors hover:border-white/[0.15] hover:text-[#F2F2F5] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </header>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-950/20 px-4 py-3 text-[13px] text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Section 1: Self-Awareness Snapshot */}
        <section className="space-y-4">
          <h2 className="text-[15px] font-medium text-[#F2F2F5]">Self-awareness snapshot</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-4">
              <div className="text-[11.5px] text-[#6B6B76]">Network &amp; gateway</div>
              <div className="mt-1 text-[14px] font-medium text-[#F2F2F5]">
                {snapshot ? (snapshot.online ? 'Online' : 'Offline') : 'Checking…'}
              </div>
              <div className="mt-1 truncate text-[12px] text-[#8B8B96]">
                {snapshot
                  ? snapshot.openRouterConfigured
                    ? `OpenRouter · ${snapshot.connectedModel}`
                    : 'OpenRouter key missing'
                  : 'Loading provider status'}
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-4">
              <div className="text-[11.5px] text-[#6B6B76]">Microphone &amp; wake-word</div>
              <div className="mt-1 text-[14px] font-medium text-[#F2F2F5]">
                {snapshot ? snapshot.micPrivacyState : clientState.micPrivacyState}
              </div>
              <div className="mt-1 text-[12px] text-[#8B8B96]">
                Master {clientState.masterMicEnabled ? 'ON' : 'OFF'} · Standby{' '}
                {clientState.wakeStandbyActive ? 'active' : 'off'} · Mic{' '}
                {clientState.micActive ? 'open' : 'closed'}
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-4">
              <div className="text-[11.5px] text-[#6B6B76]">Sphere &amp; tasks</div>
              <div className="mt-1 text-[14px] font-medium text-[#F2F2F5]">
                {clientState.sphereState} · {clientState.emotion}
              </div>
              <div className="mt-1 text-[12px] text-[#8B8B96]">
                {snapshot
                  ? `${snapshot.runningTasksCount} active · ${snapshot.awaitingApprovalCount} awaiting approval · ${snapshot.failedTasksCount} failed`
                  : 'Checking task queue'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-5">
              <div className="text-[13px] font-medium text-[#F2F2F5]">Available tools</div>
              <div className="mt-3 space-y-2.5">
                {availableTools.map((tool) => (
                  <div key={tool.key} className="flex items-start gap-2.5 text-[12.5px]">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--jarvis-accent-soft)]" />
                    <div className="min-w-0">
                      <div className="text-[#D4D4DC]">{tool.label}</div>
                      <div className="text-[11.5px] text-[#6B6B76]">{tool.detail}</div>
                    </div>
                  </div>
                ))}
                {!loading && availableTools.length === 0 && (
                  <div className="text-[12.5px] text-[#6B6B76]">No active tools reported.</div>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-5">
              <div className="text-[13px] font-medium text-[#F2F2F5]">
                Unavailable &amp; operational limits
              </div>
              <div className="mt-3 space-y-2.5">
                {unavailableTools.map((tool) => (
                  <div key={tool.key} className="flex items-start gap-2.5 text-[12.5px]">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6B6B76]" />
                    <div className="min-w-0">
                      <div className="text-[#A1A1AA]">{tool.label}</div>
                      <div className="text-[11.5px] text-[#5C5C66]">{tool.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
              {snapshot && snapshot.limitations.length > 0 && (
                <ul className="mt-4 space-y-1.5 border-t border-white/[0.06] pt-3 text-[11.5px] text-[#6B6B76]">
                  {snapshot.limitations.map((lim) => (
                    <li key={lim}>· {lim}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* Section 2: Proactive Insights */}
        {insights.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-[15px] font-medium text-[#F2F2F5]">Proactive insights</h2>
            <div className="space-y-2.5">
              {insights.map((ins) => (
                <div
                  key={ins.id}
                  className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 ${
                    ins.requiresApproval
                      ? 'border-amber-500/25 bg-amber-950/15'
                      : 'border-white/[0.06] bg-[#0B0B0F]'
                  }`}
                >
                  {ins.requiresApproval ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  ) : (
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--jarvis-accent-soft)]" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#F2F2F5]">{ins.title}</div>
                    <p className="mt-0.5 text-[12.5px] text-[#8B8B96]">{ins.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Section 3: Background Tasks */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-medium text-[#F2F2F5]">Background tasks</h2>
            <span className="text-[11.5px] text-[#6B6B76]">{persistenceNote}</span>
          </div>

          <form
            onSubmit={handleCreateTask}
            className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-5 space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Task title (e.g. Compare desktop shells)"
                aria-label="Task title"
                className="sm:col-span-2 rounded-xl border border-white/[0.08] bg-[#050507] px-3.5 py-2 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/50"
              />
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as AutonomousTaskKind)}
                aria-label="Task type"
                className="rounded-xl border border-white/[0.08] bg-[#050507] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/50"
              >
                {TASK_KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                kind === 'reminder'
                  ? 'Reminder message…'
                  : 'Task objective, scope, and constraints… (risky/external requests pause for approval)'
              }
              aria-label="Task instructions"
              className="w-full rounded-xl border border-white/[0.08] bg-[#050507] px-3.5 py-2 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/50"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              {kind === 'reminder' ? (
                <label className="inline-flex items-center gap-2 text-[12px] text-[#8B8B96]">
                  <Clock className="h-3.5 w-3.5" />
                  Trigger after
                  <input
                    type="number"
                    min={5}
                    max={86400}
                    value={delaySeconds}
                    onChange={(e) => setDelaySeconds(Number(e.target.value) || 60)}
                    className="w-20 rounded-lg border border-white/[0.08] bg-[#050507] px-2 py-1 text-[12px] text-[#F2F2F5] tabular-nums outline-none"
                  />
                  seconds
                </label>
              ) : (
                <span className="text-[11.5px] text-[#5C5C66]">
                  Executed via OpenRouter under JARVIS Core quality checks.
                </span>
              )}

              <button
                type="submit"
                disabled={creating || (!title.trim() && !prompt.trim())}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F5] px-4 py-2 text-[12.5px] font-medium text-[#050507] transition-colors hover:bg-white disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
              >
                {creating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Queue task
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {tasks.map((task) => {
              const expanded = expandedTaskId === task.id;
              const isTerminal =
                task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled';
              const isBusy = busyTaskId === task.id;

              return (
                <div
                  key={task.id}
                  className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium text-[#F2F2F5]">
                        <span>{task.title}</span>
                        <span className="text-[11.5px] font-normal text-[#6B6B76]">
                          · {formatTaskStatus(task.status)} · {task.kind.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-[#8B8B96]">{task.progressNote}</p>
                      {task.requiresApproval && task.approvalReason && (
                        <p className="mt-1 text-[12px] text-amber-300">{task.approvalReason}</p>
                      )}
                      {task.error && (
                        <p className="mt-1 text-[12px] text-red-300">{task.error}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {task.status === 'awaiting_approval' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApprove(task.id)}
                          className="rounded-lg bg-[#F2F2F5] px-2.5 py-1.5 text-[11.5px] font-medium text-[#050507] hover:bg-white disabled:opacity-50"
                        >
                          Approve
                        </button>
                      )}
                      {(task.status === 'running' || task.status === 'queued' || task.status === 'awaiting_approval') && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCancel(task.id)}
                          aria-label={`Cancel ${task.title}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[11.5px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-50"
                        >
                          <Square className="h-3 w-3" />
                          Cancel
                        </button>
                      )}
                      {isTerminal && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(task.id)}
                          aria-label={`Delete ${task.title}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#6B6B76] hover:bg-white/[0.05] hover:text-red-300 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(expanded ? null : task.id)}
                        aria-expanded={expanded}
                        aria-label={`Toggle details for ${task.title}`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[#6B6B76] hover:bg-white/[0.05] hover:text-[#F2F2F5]"
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-3.5 space-y-3 border-t border-white/[0.06] pt-3.5 text-[12.5px]">
                      <div className="text-[#6B6B76]">
                        Agents: <span className="text-[#A1A1AA]">{task.collaborators.join(' → ')}</span>
                        {task.executionModel && (
                          <span> · Model: {task.executionModel}</span>
                        )}
                      </div>
                      {task.resultSummary && (
                        <div className="whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-[#050507] p-3.5 text-[#D4D4DC] leading-relaxed">
                          {task.resultSummary}
                        </div>
                      )}
                      {task.qualityReview && (
                        <div className="rounded-xl border border-white/[0.06] bg-[#08080C] p-3 space-y-1.5 text-[12px]">
                          <div className="font-medium text-[#D4D4DC]">
                            Quality review · Relevance: {task.qualityReview.relevant} · Grounding:{' '}
                            {task.qualityReview.groundedInCapabilities} · Complete:{' '}
                            {task.qualityReview.taskComplete}
                          </div>
                          <div className="text-[#8B8B96]">{task.qualityReview.improvementNote}</div>
                          {task.qualityReview.missedRequirements.length > 0 && (
                            <div className="text-amber-300">
                              Notes: {task.qualityReview.missedRequirements.join(' · ')}
                            </div>
                          )}
                          {task.qualityReview.errorsDetected.length > 0 && (
                            <div className="text-red-300">
                              Warnings: {task.qualityReview.errorsDetected.join(' · ')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {!loading && tasks.length === 0 && (
              <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] px-5 py-6 text-center text-[13px] text-[#6B6B76]">
                No background tasks queued in this server session.
              </div>
            )}
          </div>
        </section>

        {/* Section 4: Evidence-Backed Self-Improvement Proposals */}
        <section className="space-y-3">
          <h2 className="text-[15px] font-medium text-[#F2F2F5]">
            Self-improvement proposals
          </h2>
          {improvements.length > 0 ? (
            <div className="space-y-2.5">
              {improvements.map((prop) => (
                <div
                  key={prop.id}
                  className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-4 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13.5px] font-medium text-[#F2F2F5]">{prop.title}</div>
                    <span className="text-[11px] text-[#8B8B96]">
                      Requires user approval + backup &amp; tests
                    </span>
                  </div>
                  <div className="text-[12px] text-[#8B8B96]">Evidence: {prop.evidence}</div>
                  <div className="text-[12.5px] text-[#D4D4DC]">{prop.recommendation}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] px-5 py-4 text-[13px] text-[#6B6B76]">
              No failure-backed improvement proposals recorded yet in this session.
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
