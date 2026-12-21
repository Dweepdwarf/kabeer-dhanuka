import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  Heart,
  Lightbulb,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { getEmotionProfile } from '../../controllers/EmotionController';
import { cognitiveClient } from '../../services/cognitiveClient';
import type { CognitivePublicSnapshot, GoalRecord, LearningType } from '../../types/cognitive';

type CogTab = 'self' | 'emotion' | 'attention' | 'learning' | 'improvement' | 'activity';

const TABS: Array<{ id: CogTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'self', label: 'Self-Awareness', icon: Brain },
  { id: 'emotion', label: 'Emotion Engine', icon: Heart },
  { id: 'attention', label: 'Attention & Goals', icon: Target },
  { id: 'learning', label: 'Learning', icon: Lightbulb },
  { id: 'improvement', label: 'Self-Improvement', icon: Sparkles },
  { id: 'activity', label: 'Cognitive Activity', icon: Activity },
];

export const CognitiveDashboard: React.FC = () => {
  const [tab, setTab] = useState<CogTab>('self');
  const [snap, setSnap] = useState<CognitivePublicSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Goal form
  const [goalTitle, setGoalTitle] = useState('');
  const [goalNextStep, setGoalNextStep] = useState('');
  const [goalPriority, setGoalPriority] = useState<GoalRecord['priority']>('medium');

  // Learning form
  const [learnType, setLearnType] = useState<LearningType>('preference');
  const [learnText, setLearnText] = useState('');
  const [learnFilter, setLearnFilter] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await cognitiveClient.getState();
      setSnap(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cognitive state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await load();
      if (okMsg) setNotice(okMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-[13px] text-[#8B8B96]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#EF4444]" />
        Loading cognitive state…
      </div>
    );
  }

  if (!snap) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-[13px] text-red-200">
        {error || 'Cognitive state unavailable.'}
      </div>
    );
  }

  const assistantProfile = getEmotionProfile(snap.emotion.assistantExpression.category);
  const userProfile = getEmotionProfile(snap.emotion.userEmotionEstimate.primary);
  const filteredLearning = snap.learningRecords.filter((r) => {
    const q = learnFilter.trim().toLowerCase();
    if (!q) return true;
    return r.content.toLowerCase().includes(q) || r.type.toLowerCase().includes(q) || r.tags.some((t) => t.toLowerCase().includes(q));
  });

  const distributionEntries = Object.entries(snap.emotion.distribution).sort((a, b) => b[1] - a[1]);
  const totalDist = distributionEntries.reduce((s, [, v]) => s + v, 0) || 1;
  const openIssues = snap.unresolvedIssues.filter((i) => !i.resolved);
  const runningTasks = snap.activeTasks.filter((t) => t.status === 'running');
  const activeProactive = snap.proactiveSuggestions.filter((p) => !p.dismissed);

  return (
    <div className="space-y-6">
      {/* Header row + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[12.5px] text-[#8B8B96]">
            Functional state derived strictly from live backend telemetry, memory, and completed tasks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#D4D4D8] transition hover:border-[#DC2626]/45 hover:text-[#F2F2F5]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-[12.5px] text-red-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[12.5px] text-emerald-200">
          {notice}
        </div>
      )}

      {/* Proactive suggestions strip (real state only) */}
      {activeProactive.length > 0 && (
        <div className="space-y-2">
          {activeProactive.slice(0, 2).map((p) => (
            <div
              key={p.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/[0.06] px-4 py-3"
            >
              <div>
                <p className="text-[12.5px] font-medium text-[#F2F2F5]">{p.title}</p>
                <p className="mt-0.5 text-[12px] text-[#A1A1AA]">{p.detail}</p>
              </div>
              <button
                type="button"
                aria-label="Dismiss suggestion"
                onClick={() => void runAction(() => cognitiveClient.dismissProactive(p.id))}
                className="text-[#8B8B96] hover:text-[#F2F2F5]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Segmented sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/[0.06] pb-3">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition ${
                active
                  ? 'border-[#DC2626]/50 bg-[#DC2626]/12 text-[#F2F2F5]'
                  : 'border-white/[0.06] bg-[#0A0A0E] text-[#8B8B96] hover:border-white/[0.14] hover:text-[#F2F2F5]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. Self-Awareness */}
      {tab === 'self' && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard label="Internal state" value={snap.selfModel.internalState} />
            <MetricCard label="Primary provider" value={snap.selfModel.activeProvider} sub={snap.selfModel.activeModel.replace(/^nvidia\//, '')} />
            <MetricCard label="Confidence est." value={`${Math.round(snap.selfModel.responseConfidence * 100)}%`} />
            <MetricCard
              label="Memory & learning"
              value={`${snap.selfModel.memoryState.totalMemories} / ${snap.selfModel.memoryState.learningRecords}`}
              sub={snap.selfModel.memoryState.privateMode ? 'Private mode ON' : 'Active'}
            />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Operational state</h3>
              <dl className="mt-3 space-y-2 text-[12.5px]">
                <Row label="Identity" value={snap.selfModel.identity} />
                <Row label="Personality" value={snap.selfModel.personalitySummary} />
                <Row label="Backup model" value={`${snap.selfModel.backupProvider} · ${snap.selfModel.backupModel}`} />
                <Row label="Sensors" value={`Mic ${snap.selfModel.listening ? 'Listening' : 'Off'} · Standby ${snap.selfModel.inStandby ? 'On' : 'Off'} · Camera ${snap.selfModel.cameraActive ? 'Active' : 'Off'}`} />
                <Row label="Current task" value={snap.selfModel.currentTask || 'Idle'} />
                <Row label="Sphere mapping" value={`${snap.emotion.sphereMapping.sphereState} · ${snap.emotion.sphereMapping.emotionKey}`} />
                <Row label="Continuity" value={`${snap.continuity.turnCount} turns · ${snap.continuity.sessionRestarts} restarts`} />
              </dl>
            </section>

            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Boundaries & limitations</h3>
              <ul className="mt-3 space-y-2 text-[12.5px] text-[#B4B4BE]">
                {snap.selfModel.limitations.map((lim, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EF4444]/80" />
                    <span>{lim}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Active capabilities</h3>
              <ul className="mt-3 space-y-1.5 text-[12.5px] text-[#D4D4D8]">
                {snap.selfModel.capabilities.map((cap, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
                    <span>{cap}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">
                Active tasks & unresolved issues ({runningTasks.length + openIssues.length})
              </h3>
              {runningTasks.length === 0 && openIssues.length === 0 ? (
                <p className="mt-3 text-[12.5px] text-[#6E6E7A]">No active tasks or unresolved errors.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {runningTasks.map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0E0E13] px-3 py-2 text-[12px]">
                      <span className="truncate text-[#F2F2F5]">{t.title}</span>
                      <button
                        type="button"
                        onClick={() => void runAction(() => cognitiveClient.cancelTask(t.id), 'Task cancelled.')}
                        className="text-[11px] text-[#EF4444] hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                  {openIssues.map((iss) => (
                    <div key={iss.id} className="flex items-start justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[12px]">
                      <div>
                        <p className="text-amber-200">{iss.summary}</p>
                        <p className="text-[11px] text-[#8B8B96]">{iss.source}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runAction(() => cognitiveClient.resolveIssue(iss.id), 'Issue marked resolved.')}
                        className="shrink-0 text-[11px] text-emerald-400 hover:underline"
                      >
                        Resolve
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 2. Emotion Engine (3 strictly separated lanes) */}
      {tab === 'emotion' && (
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Lane 1 · User Emotion Estimate</p>
              <p className="mt-2 flex items-center gap-2 text-[18px] font-medium text-[#F2F2F5]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: userProfile.core }} />
                {userProfile.label}
              </p>
              <p className="mt-1 text-[12px] text-[#A1A1AA]">
                Confidence: {Math.round(snap.emotion.userEmotionEstimate.confidence * 100)}%
              </p>
              <p className="mt-1.5 text-[11.5px] text-[#7A7A86]">{snap.emotion.userEmotionEstimate.evidenceNote}</p>
            </div>

            <div className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Lane 2 · Assistant Expression</p>
              <p className="mt-2 flex items-center gap-2 text-[18px] font-medium text-[#F2F2F5]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: assistantProfile.core }} />
                {assistantProfile.label}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.round(snap.emotion.assistantExpression.intensity * 100)}%`,
                    backgroundColor: assistantProfile.core,
                  }}
                />
              </div>
              <p className="mt-1.5 text-[11.5px] text-[#A1A1AA]">
                Intensity {Math.round(snap.emotion.assistantExpression.intensity * 100)}% · Blend:{' '}
                {snap.emotion.assistantExpression.blended
                  .map((b) => `${getEmotionProfile(b.emotion).label} ${Math.round(b.weight * 100)}%`)
                  .join(' + ')}
              </p>
              <p className="mt-1 text-[11px] text-[#6E6E7A]">{snap.emotion.assistantExpression.transitionReason}</p>
            </div>

            <div className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Lane 3 · Cognitive State</p>
              <p className="mt-2 text-[18px] font-medium capitalize text-[#F2F2F5]">
                {snap.emotion.internalCognitiveState}
              </p>
              <p className="mt-1 text-[12px] text-[#A1A1AA]">
                Sphere visual: {snap.emotion.sphereMapping.sphereState} ({snap.emotion.sphereMapping.emotionKey})
              </p>
              <p className="mt-1.5 text-[11.5px] text-[#6E6E7A]">{snap.emotion.sphereMapping.description}</p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Expression distribution</h3>
              <div className="mt-3 space-y-2.5">
                {distributionEntries.slice(0, 8).map(([key, count]) => {
                  const pct = Math.round((count / totalDist) * 100);
                  const prof = getEmotionProfile(key as typeof snap.emotion.assistantExpression.category);
                  return (
                    <div key={key}>
                      <div className="flex justify-between text-[12px] text-[#D4D4D8]">
                        <span>{prof.label}</span>
                        <span className="text-[#8B8B96]">{count} ({pct}%)</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: prof.core }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Transition history</h3>
              {snap.emotion.history.length === 0 ? (
                <p className="mt-3 text-[12.5px] text-[#6E6E7A]">No emotional transitions recorded yet.</p>
              ) : (
                <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
                  {snap.emotion.history.slice(0, 20).map((h) => (
                    <div key={h.id} className="rounded-lg border border-white/[0.05] bg-[#0E0E13] px-3 py-2 text-[12px]">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#F2F2F5]">
                          {h.lane === 'user' ? 'User cue' : 'Assistant'}: {h.from} → {h.to}
                        </span>
                        <span className="text-[10.5px] text-[#6E6E7A]">{new Date(h.timestamp).toLocaleTimeString()}</span>
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-[#8B8B96]">{h.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 3. Attention & Goals */}
      {tab === 'attention' && (
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Current attention focus</h3>
              {snap.lastFocus ? (
                <div className="mt-3">
                  <p className="text-[14px] font-medium text-[#F2F2F5]">{snap.lastFocus.summary}</p>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    Action: {snap.lastFocus.action} · Priority score: {Math.round(snap.lastFocus.score * 100)}%
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-[12.5px] text-[#6E6E7A]">No high-priority focus item active.</p>
              )}
              <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-3">
                <p className="text-[11px] uppercase tracking-[0.12em] text-[#6E6E7A]">Global Workspace signals</p>
                {snap.workspaceBuffer.length === 0 ? (
                  <p className="text-[12px] text-[#6E6E7A]">Workspace buffer is empty.</p>
                ) : (
                  snap.workspaceBuffer.slice(0, 6).map((w) => (
                    <div key={w.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="truncate text-[#D4D4D8]">{w.summary}</span>
                      <span className="shrink-0 rounded border border-white/[0.08] px-1.5 py-0.5 text-[10.5px] text-[#A1A1AA]">
                        {w.action} · {Math.round(w.score * 100)}%
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Goal management</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!goalTitle.trim()) return;
                  void runAction(async () => {
                    await cognitiveClient.createGoal({
                      title: goalTitle.trim(),
                      priority: goalPriority,
                      nextStep: goalNextStep.trim() || null,
                    });
                    setGoalTitle('');
                    setGoalNextStep('');
                  }, 'Goal added.');
                }}
                className="mt-3 flex flex-col gap-2"
              >
                <div className="flex gap-2">
                  <input
                    value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="New goal title…"
                    className="flex-1 rounded-lg border border-white/[0.08] bg-[#0E0E13] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#DC2626]/55"
                  />
                  <select
                    value={goalPriority}
                    onChange={(e) => setGoalPriority(e.target.value as GoalRecord['priority'])}
                    className="rounded-lg border border-white/[0.08] bg-[#0E0E13] px-2 py-1.5 text-[12px] text-[#D4D4D8] outline-none"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <input
                    value={goalNextStep}
                    onChange={(e) => setGoalNextStep(e.target.value)}
                    placeholder="Next step (optional)"
                    className="flex-1 rounded-lg border border-white/[0.08] bg-[#0E0E13] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#DC2626]/55"
                  />
                  <button
                    type="submit"
                    disabled={busy || !goalTitle.trim()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DC2626]/50 bg-[#DC2626]/15 px-3 py-1.5 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-[#DC2626]/25 disabled:opacity-45"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </form>

              <div className="mt-4 space-y-2">
                {snap.goals.length === 0 ? (
                  <p className="text-[12.5px] text-[#6E6E7A]">No tracked goals yet.</p>
                ) : (
                  snap.goals.map((g) => (
                    <div key={g.id} className="rounded-lg border border-white/[0.06] bg-[#0E0E13] p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[13px] font-medium text-[#F2F2F5]">{g.title}</p>
                          <p className="text-[11px] text-[#8B8B96]">
                            {g.priority} · {g.status} · {g.progress}%
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {g.status !== 'completed' && (
                            <button
                              type="button"
                              aria-label="Mark goal complete"
                              onClick={() => void runAction(() => cognitiveClient.updateGoal(g.id, { status: 'completed', progress: 100 }))}
                              className="text-emerald-400/80 hover:text-emerald-300"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Delete goal"
                            onClick={() => void runAction(() => cognitiveClient.deleteGoal(g.id))}
                            className="text-[#6E6E7A] hover:text-[#EF4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {g.status !== 'completed' && (
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={g.progress}
                          onChange={(e) => void runAction(() => cognitiveClient.updateGoal(g.id, { progress: Number(e.target.value) }))}
                          className="mt-2 w-full accent-[#DC2626]"
                        />
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* 4. Continuous Learning */}
      {tab === 'learning' && (
        <div className="space-y-4">
          <p className="rounded-lg border border-white/[0.06] bg-[#0A0A0E] px-3.5 py-2.5 text-[12px] text-[#A1A1AA]">
            {snap.nonWeightTrainingNotice}
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!learnText.trim()) return;
              void runAction(async () => {
                await cognitiveClient.addLearning({ type: learnType, content: learnText.trim(), verified: true });
                setLearnText('');
              }, 'Learning record saved.');
            }}
            className="flex flex-wrap gap-2"
          >
            <select
              value={learnType}
              onChange={(e) => setLearnType(e.target.value as LearningType)}
              className="rounded-lg border border-white/[0.08] bg-[#0A0A0E] px-2.5 py-2 text-[12px] text-[#D4D4D8] outline-none"
            >
              <option value="preference">Preference</option>
              <option value="procedural">Procedural</option>
              <option value="knowledge">Knowledge</option>
              <option value="error">Correction</option>
              <option value="behavioral">Behavioral</option>
              <option value="tool">Tool note</option>
            </select>
            <input
              value={learnText}
              onChange={(e) => setLearnText(e.target.value)}
              placeholder="Record a preference, correction, or verified fact…"
              className="min-w-[220px] flex-1 rounded-lg border border-white/[0.08] bg-[#0A0A0E] px-3 py-2 text-[12.5px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#DC2626]/55"
            />
            <button
              type="submit"
              disabled={busy || !learnText.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DC2626]/50 bg-[#DC2626]/15 px-3 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-[#DC2626]/25 disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
              Save
            </button>
          </form>

          <input
            value={learnFilter}
            onChange={(e) => setLearnFilter(e.target.value)}
            placeholder="Filter learning records…"
            className="w-full max-w-sm rounded-lg border border-white/[0.08] bg-[#0A0A0E] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#DC2626]/55"
          />

          {filteredLearning.length === 0 ? (
            <p className="py-6 text-[12.5px] text-[#6E6E7A]">No learning records match.</p>
          ) : (
            <div className="space-y-2">
              {filteredLearning.map((r) => (
                <div
                  key={r.id}
                  className={`rounded-xl border p-3.5 ${
                    r.contradictionWithId
                      ? 'border-amber-500/35 bg-amber-500/[0.05]'
                      : 'border-white/[0.06] bg-[#0A0A0E]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[13px] text-[#F2F2F5]">{r.content}</p>
                      <p className="mt-1 text-[11px] text-[#8B8B96]">
                        {r.type} · stage: {r.stage} · confidence {Math.round(r.confidence * 100)}% · evidence {r.evidenceCount} · hits {r.retrievalHits}
                      </p>
                      {r.contradictionNote && (
                        <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {r.contradictionNote}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {r.contradictionWithId && (
                        <button
                          type="button"
                          onClick={() => void runAction(() => cognitiveClient.updateLearning(r.id, { approvedByUser: true }), 'Contradiction approved.')}
                          className="text-[11px] text-emerald-400 hover:underline"
                        >
                          Approve
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Delete learning record"
                        onClick={() => void runAction(() => cognitiveClient.deleteLearning(r.id))}
                        className="text-[#6E6E7A] hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. Self-Improvement */}
      {tab === 'improvement' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
            <div>
              <p className="text-[13.5px] font-medium text-[#F2F2F5]">Bounded Reflection Cycle</p>
              <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                Reviews {snap.performanceHistory.length} real task records. Cannot modify source code, credentials, security policies, or permissions.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction(async () => {
                await cognitiveClient.triggerReflection();
              }, 'Reflection cycle completed.')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/50 bg-[#DC2626]/15 px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-[#DC2626]/25 disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Run reflection
            </button>
          </div>

          {snap.reflectionHistory.length > 0 && (
            <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
              <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">Latest reflection</h3>
              <ul className="mt-2.5 space-y-1.5 text-[12.5px] text-[#D4D4D8]">
                {snap.reflectionHistory[0].findings.map((f, i) => (
                  <li key={i}>• {f}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-2.5">
            <h3 className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#8B8B96]">
              Improvement proposals ({snap.improvementProposals.length})
            </h3>
            {snap.improvementProposals.length === 0 ? (
              <p className="text-[12.5px] text-[#6E6E7A]">No improvement proposals generated yet.</p>
            ) : (
              snap.improvementProposals.map((p) => (
                <div key={p.id} className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-medium text-[#F2F2F5]">{p.title}</p>
                      <p className="mt-1 text-[12px] text-[#A1A1AA]">{p.rationale}</p>
                      <p className="mt-1 text-[11px] text-[#6E6E7A]">
                        Category: {p.category} · Status: {p.status} · {p.safeAutonomous ? 'Safe autonomous zone' : 'Requires explicit approval'}
                      </p>
                    </div>
                    {p.status === 'pending' && (
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => void runAction(() => cognitiveClient.approveProposal(p.id), 'Proposal approved.')}
                          className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void runAction(() => cognitiveClient.dismissProposal(p.id))}
                          className="rounded-md border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#A1A1AA]"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* 6. Cognitive Activity */}
      {tab === 'activity' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-[12px] text-[#8B8B96]">
              Structured operational events only — private reasoning traces are never exposed.
            </p>
            {snap.activity.length > 0 && (
              <button
                type="button"
                onClick={() => void runAction(() => cognitiveClient.clearActivity(), 'Cognitive activity cleared.')}
                className="text-[12px] text-[#8B8B96] hover:text-[#EF4444]"
              >
                Clear
              </button>
            )}
          </div>
          {snap.activity.length === 0 ? (
            <p className="py-6 text-[12.5px] text-[#6E6E7A]">No cognitive activity events recorded yet.</p>
          ) : (
            <div className="space-y-1.5">
              {snap.activity.slice(0, 60).map((ev) => (
                <div key={ev.id} className="flex items-start justify-between gap-3 rounded-lg border border-white/[0.05] bg-[#0A0A0E] px-3.5 py-2.5 text-[12px]">
                  <div>
                    <span className="font-medium text-[#F2F2F5]">{ev.title}</span>
                    <span className="ml-2 text-[10.5px] uppercase tracking-wide text-[#EF4444]/75">{ev.kind.replace(/_/g, ' ')}</span>
                    <p className="mt-0.5 text-[11.5px] text-[#8B8B96]">{ev.detail}</p>
                  </div>
                  <span className="shrink-0 text-[10.5px] text-[#5C5C66]">{new Date(ev.timestamp).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const MetricCard: React.FC<{ label: string; value: string; sub?: string }> = ({ label, value, sub }) => (
  <div className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] px-4 py-3">
    <p className="text-[11px] uppercase tracking-[0.12em] text-[#6E6E7A]">{label}</p>
    <p className="mt-1 truncate text-[16px] font-medium capitalize text-[#F2F2F5]">{value}</p>
    {sub && <p className="mt-0.5 truncate text-[11px] text-[#8B8B96]">{sub}</p>}
  </div>
);

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex justify-between gap-4 border-b border-white/[0.04] pb-1.5 last:border-b-0 last:pb-0">
    <dt className="shrink-0 text-[#6E6E7A]">{label}</dt>
    <dd className="text-right text-[#D4D4D8]">{value}</dd>
  </div>
);
