import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Film,
  Gauge,
  Loader2,
  Mail,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  clearAiTelemetryClient,
  fetchAiSystemStatus,
  fetchOsBridgeStatus,
  reconfigureAiSystemClient,
  restoreRecommendedAiSystemClient,
  runAiHealthCheckClient,
  selectPrimaryModelClient,
  type AiSystemStatusResponse,
} from '../../services/multiBrainClient';
import {
  clearVoiceLatencyHistory,
  getVoiceLatencySummary,
  subscribeVoiceLatency,
  type VoiceLatencySummary,
} from '../../services/voiceLatencyTracker';
import type { BrainModelAssignment, ModelRuntimeMetrics } from '../../types/multiBrain';

function formatRelative(iso: string | null): string {
  if (!iso) return 'Not yet checked';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.round(diffSec / 3600)}h ago`;
  return d.toLocaleDateString();
}

function formatCooldown(cooldownUntilMs: number | null): string {
  if (!cooldownUntilMs) return 'None';
  const remainingSec = Math.ceil((cooldownUntilMs - Date.now()) / 1000);
  if (remainingSec <= 0) return 'None';
  if (remainingSec < 60) return `${remainingSec}s`;
  return `${Math.ceil(remainingSec / 60)}m`;
}

function StatusRow({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}) {
  const dot =
    tone === 'good'
      ? 'bg-emerald-400'
      : tone === 'warn'
        ? 'bg-amber-400'
        : tone === 'bad'
          ? 'bg-rose-400'
          : 'bg-white/25';

  const text =
    tone === 'good'
      ? 'text-emerald-300'
      : tone === 'warn'
        ? 'text-amber-300'
        : tone === 'bad'
          ? 'text-rose-300'
          : 'text-[#F2F2F5]';

  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] py-3 last:border-b-0">
      <span className="text-[13px] text-[#8B8B96]">{label}</span>
      <span className={`inline-flex items-center gap-2 text-[13px] font-medium ${text}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
        <span className="truncate max-w-[340px] font-mono text-[12px]">{value}</span>
      </span>
    </div>
  );
}

function MetricTile({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}) {
  const valClass =
    tone === 'good'
      ? 'text-emerald-300'
      : tone === 'warn'
        ? 'text-amber-300'
        : tone === 'bad'
          ? 'text-rose-300'
          : 'text-[#F2F2F5]';
  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5">
      <div className="text-[11px] text-[#8B8B96]">{label}</div>
      <div className={`mt-1 font-mono text-[15px] font-medium ${valClass}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[10.5px] text-[#6E6E78] truncate">{sub}</div>}
    </div>
  );
}

export const ModelIntelligenceSection: React.FC<{
  onCredentialsChanged?: () => void;
}> = ({ onCredentialsChanged }) => {
  const [data, setData] = useState<AiSystemStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'reconfigure' | 'health' | 'restore' | 'select' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [selectedOverride, setSelectedOverride] = useState('');
  const [availableFreeModels, setAvailableFreeModels] = useState<Array<{ id: string; name: string; isFree: boolean }>>([]);
  const [voiceSummary, setVoiceSummary] = useState<VoiceLatencySummary>(() =>
    getVoiceLatencySummary(),
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [status, osBridge, modelsRes] = await Promise.all([
        fetchAiSystemStatus(),
        fetchOsBridgeStatus(false).catch(() => null),
        fetch('/api/openrouter/models').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      setData(osBridge ? { ...status, osBridge } : status);
      if (status.registry?.primaryModel) {
        setSelectedOverride(status.registry.manualPrimaryOverride || status.registry.primaryModel);
      }
      if (modelsRes && Array.isArray(modelsRes.models)) {
        const freeOnly = status.registry?.freeOnlyEnforced !== false;
        const filtered = (modelsRes.models as Array<{ id: string; name: string; isFree: boolean; isAlias?: boolean; supportsTextOutput?: boolean }>)
          .filter((m) => !m.isAlias && m.supportsTextOutput !== false && (!freeOnly || m.isFree))
          .filter((m) => !/\b(lyria|whisper|tts|embedding|embed|rerank|moderation)\b/i.test(m.id))
          .map((m) => ({ id: m.id, name: m.name, isFree: m.isFree }));
        setAvailableFreeModels(filtered);
      }
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to load AI system status.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return subscribeVoiceLatency((summary) => setVoiceSummary(summary));
  }, [load]);

  const handleReconfigure = async () => {
    setBusy('reconfigure');
    setNotice(null);
    try {
      const res = await reconfigureAiSystemClient(true);
      await load();
      onCredentialsChanged?.();
      setNotice({
        ok: res.registry.openRouterConnected && res.registry.modelIntelligenceActive,
        text:
          res.registry.lastHealthNote ||
          'JARVIS AI system reconfigured from live OpenRouter catalog.',
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Autonomous reconfiguration failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleHealthCheck = async () => {
    setBusy('health');
    setNotice(null);
    try {
      const res = await runAiHealthCheckClient();
      await load();
      setNotice({
        ok: res.registry.lastHealthStatus === 'healthy',
        text: res.registry.lastHealthNote || 'Health check complete.',
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Health check failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreRecommended = async () => {
    setBusy('restore');
    setNotice(null);
    try {
      const res = await restoreRecommendedAiSystemClient();
      await load();
      onCredentialsChanged?.();
      setNotice({
        ok: true,
        text: `Restored recommended configuration (INTELLECT-4 priority, Free-Only locked ON). Primary: ${res.registry.primaryModel || '—'}.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to restore recommended configuration.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSelectModel = async () => {
    if (!selectedOverride.trim()) return;
    setBusy('select');
    setNotice(null);
    try {
      const res = await selectPrimaryModelClient(selectedOverride.trim());
      await load();
      onCredentialsChanged?.();
      setNotice({
        ok: true,
        text: `Primary reasoning model set to ${res.registry.primaryModel}. Free-Only protection remains enforced.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update primary model.',
      });
    } finally {
      setBusy(null);
    }
  };

  const reg = data?.registry;
  const nm = data?.neuralManager;
  const assignments: BrainModelAssignment[] = reg
    ? Object.values(reg.assignments)
    : [];
  const runtimeModels: ModelRuntimeMetrics[] = nm?.models ?? [];
  const osBridge = data?.osBridge;
  const media = reg?.mediaCapabilities;

  const totalAttempts = runtimeModels.reduce((acc, m) => acc + m.attempts, 0);
  const totalFailures = runtimeModels.reduce((acc, m) => acc + m.failures, 0);
  const failureRatePct =
    totalAttempts > 0 ? `${Math.round((totalFailures / totalAttempts) * 100)}%` : '—';

  return (
    <div className="space-y-6">
      {/* Account-wide quota breaker banner */}
      {nm?.accountQuotaActive && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3 text-[12px] text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <div className="font-medium">
              {nm.accountQuotaReason || 'Account-wide free quota temporarily exhausted.'}
            </div>
            {nm.accountQuotaUntilMs && (
              <div className="mt-0.5 text-[11px] text-rose-200/75">
                Retry storm paused · cooldown remaining {formatCooldown(nm.accountQuotaUntilMs)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Failover transparency banner when active */}
      {nm?.lastFailoverNotice && !nm?.accountQuotaActive && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-[12px] text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <div className="font-medium">{nm.lastFailoverNotice}</div>
            {nm.lastFailoverAtIso && (
              <div className="mt-0.5 text-[11px] text-amber-200/70">
                Last switch {formatRelative(nm.lastFailoverAtIso)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Primary Autonomous Status Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] pb-5">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-400" />
              <h2 className="text-[15px] font-semibold tracking-[0.04em] text-[#F2F2F5] uppercase">
                Model Intelligence Centre
              </h2>
            </div>
            <p className="mt-1.5 max-w-[64ch] text-[13px] text-[#8B8B96]">
              Central OpenRouter request manager with INTELLECT-4 free as preferred primary reasoning brain, automatic rate-limit failover across verified free models, and strict Free-Only protection.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleHealthCheck()}
              disabled={busy !== null || loading}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-[12px] font-medium text-[#D1D1DA] transition hover:bg-white/[0.07] disabled:opacity-50"
            >
              {busy === 'health' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              Check Health
            </button>
            <button
              type="button"
              onClick={() => void handleRestoreRecommended()}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-[12px] font-medium text-[#D1D1DA] transition hover:bg-white/[0.07] disabled:opacity-50"
            >
              {busy === 'restore' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Restore Recommended
            </button>
            <button
              type="button"
              onClick={() => void handleReconfigure()}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-[12px] font-semibold tracking-[0.03em] text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy === 'reconfigure' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Reconfigure
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[12px] ${
              notice.ok
                ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
                : 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200'
            }`}
          >
            {notice.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Real-time Central Request Manager Telemetry Tiles */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <MetricTile
            label="Request Queue"
            value={`${nm?.queueDepth ?? 0} queued`}
            sub={`${nm?.inFlight ?? 0}/${nm?.maxConcurrency ?? 3} active`}
            tone={(nm?.queueDepth ?? 0) > 0 ? 'warn' : 'good'}
          />
          <MetricTile
            label="Total Requests"
            value={String(nm?.totalRequests ?? 0)}
            sub={`${nm?.deduplicatedRequests ?? 0} dedup · ${nm?.cacheHits ?? 0} cache`}
          />
          <MetricTile
            label="Auto Failovers"
            value={String(nm?.totalFailovers ?? 0)}
            sub={`${nm?.paidRejections ?? 0} paid blocked`}
            tone={(nm?.totalFailovers ?? 0) > 0 ? 'warn' : 'neutral'}
          />
          <MetricTile
            label="Failure Rate"
            value={failureRatePct}
            sub={totalAttempts > 0 ? `${totalFailures}/${totalAttempts} attempts` : 'No traffic yet'}
            tone={
              totalAttempts === 0
                ? 'neutral'
                : totalFailures / totalAttempts > 0.35
                  ? 'bad'
                  : 'good'
            }
          />
          <MetricTile
            label="Active Model"
            value={nm?.currentlyActiveModel ? nm.currentlyActiveModel.split('/').pop() || nm.currentlyActiveModel : '—'}
            sub={nm?.currentlyActiveModel || 'Awaiting first call'}
          />
          <MetricTile
            label="Free-Only Lock"
            value={reg?.freeOnlyEnforced !== false ? 'ON' : 'Custom'}
            sub="Paid fallback disabled"
            tone={reg?.freeOnlyEnforced !== false ? 'good' : 'warn'}
          />
        </div>

        {/* Manual Primary Model Override (validated against catalog & Free-Only lock) */}
        <div className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
          <div className="min-w-[260px] flex-1">
            <label
              htmlFor="manual-primary-model"
              className="block text-[11px] font-medium text-[#8B8B96]"
            >
              Primary Reasoning Model Override ({reg?.freeOnlyEnforced !== false ? 'Verified Free Models Only' : 'Live Catalog'})
            </label>
            <select
              id="manual-primary-model"
              value={selectedOverride}
              onChange={(e) => setSelectedOverride(e.target.value)}
              disabled={busy !== null || availableFreeModels.length === 0}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#0F0F15] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] focus:border-violet-500 focus:outline-none disabled:opacity-50"
            >
              {availableFreeModels.length === 0 ? (
                <option value="">Discover models via Reconfigure…</option>
              ) : (
                availableFreeModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} ({m.isFree ? 'free' : 'paid'})
                  </option>
                ))
              )}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void handleSelectModel()}
            disabled={busy !== null || !selectedOverride}
            className="inline-flex items-center gap-2 rounded-lg border border-violet-500/40 bg-violet-500/15 px-4 py-2 text-[12px] font-medium text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
          >
            {busy === 'select' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Apply Primary
          </button>
        </div>

        {loading && !reg ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
            <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
            Loading JARVIS Core intelligence status…
          </div>
        ) : (
          <div className="mt-3">
            <StatusRow
              label="OpenRouter Gateway"
              value={
                reg?.openRouterConnected
                  ? reg.apiKeyValid === false
                    ? 'Key rejected'
                    : 'Connected'
                  : 'Not connected'
              }
              tone={
                reg?.openRouterConnected
                  ? reg.apiKeyValid === false
                    ? 'bad'
                    : 'good'
                  : 'warn'
              }
            />
            <StatusRow
              label="Primary Reasoning Brain"
              value={
                reg?.primaryModel
                  ? `${reg.primaryModel}${reg.manualPrimaryOverride ? ' (manual)' : ' (recommended)'}`
                  : 'Auto-assign on reconfigure'
              }
              tone={reg?.primaryModel ? 'good' : 'warn'}
            />
            <StatusRow
              label="Fast Fallback Brain"
              value={reg?.fastModel || 'Auto-assign on reconfigure'}
              tone={reg?.fastModel ? 'good' : 'warn'}
            />
            <StatusRow
              label="Coding Brain"
              value={reg?.codingModel || reg?.assignments?.coding?.primaryModel || 'Auto-assign on reconfigure'}
              tone={reg?.codingModel || reg?.assignments?.coding?.primaryModel ? 'neutral' : 'warn'}
            />
            <StatusRow
              label="Vision Brain (Image Input)"
              value={reg?.visionModel || 'No free vision model assigned yet'}
              tone={reg?.visionModel ? 'good' : 'warn'}
            />
            <StatusRow
              label="Local FFmpeg Editor"
              value={media?.ffmpegAvailable ? `Available (${media.ffmpegVersion || 'ready'})` : 'Not detected'}
              tone={media?.ffmpegAvailable ? 'good' : 'warn'}
            />
            <StatusRow
              label="Last Model Error"
              value={nm?.lastErrorMessage || reg?.probeError || 'None'}
              tone={nm?.lastErrorMessage || reg?.probeError ? 'warn' : 'good'}
            />
            <StatusRow
              label="Catalog & Probe"
              value={`${reg?.catalogFreeChatCount ?? 0} free chat / ${reg?.catalogTotal ?? 0} total${
                reg?.probeLatencyMs != null ? ` · probe ${reg.probeLatencyMs} ms` : ''
              }`}
              tone={reg?.modelIntelligenceActive ? 'neutral' : 'warn'}
            />
            <StatusRow
              label="Last Discovery"
              value={formatRelative(reg?.lastDiscoveryAt ?? reg?.lastHealthCheckAt ?? null)}
              tone="neutral"
            />
          </div>
        )}
      </section>

      {/* Real-Time Pipeline Performance Dashboard (actual measured timings only) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-4">
        {(() => {
          const tel = data?.telemetry ?? nm?.telemetry;
          const fmtMs = (v: number | null | undefined) => (v != null ? `${v} ms` : '—');
          const fmtTps = (v: number | null | undefined) => (v != null ? `${v} tok/s` : '—');
          const fmtPct = (v: number | null | undefined) => (v != null ? `${v}%` : '—');
          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Gauge className="h-4 w-4 text-emerald-400" />
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                    Real-Time Performance Telemetry ({tel?.sampleCount ?? 0} measured turns)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void clearAiTelemetryClient().then(() => load());
                  }}
                  className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#A1A1AA] transition hover:bg-white/[0.07] hover:text-[#F2F2F5]"
                >
                  Reset Metrics
                </button>
              </div>
              <p className="text-[12px] text-[#8B8B96]">
                Actual measured durations only (no estimates). Separates local processing, network/model time, and tool execution.
              </p>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <MetricTile
                  label="Intent Recognition"
                  value={fmtMs(tel?.avgIntentRecognitionMs)}
                  sub="Local router"
                  tone={tel?.avgIntentRecognitionMs != null && tel.avgIntentRecognitionMs < 20 ? 'good' : 'neutral'}
                />
                <MetricTile
                  label="Context Preparation"
                  value={fmtMs(tel?.avgContextPrepMs)}
                  sub="Local dedup + memory"
                  tone={tel?.avgContextPrepMs != null && tel.avgContextPrepMs < 50 ? 'good' : 'neutral'}
                />
                <MetricTile
                  label="Model TTFT"
                  value={fmtMs(tel?.avgModelTtftMs)}
                  sub="First streamed token"
                  tone={tel?.avgModelTtftMs != null && tel.avgModelTtftMs <= 1800 ? 'good' : tel?.avgModelTtftMs != null && tel.avgModelTtftMs > 4000 ? 'warn' : 'neutral'}
                />
                <MetricTile
                  label="Generation Speed"
                  value={fmtTps(tel?.avgTokensPerSec)}
                  sub="Measured tokens/sec"
                  tone={tel?.avgTokensPerSec != null && tel.avgTokensPerSec >= 30 ? 'good' : 'neutral'}
                />
                <MetricTile
                  label="Total Response Time"
                  value={fmtMs(tel?.avgTotalResponseMs)}
                  sub="End-to-end turn"
                />
                <MetricTile
                  label="Tool Execution"
                  value={fmtMs(tel?.avgToolExecMs)}
                  sub="Local deterministic"
                />
                <MetricTile
                  label="Failover Delay"
                  value={fmtMs(tel?.avgFailoverDelayMs)}
                  sub="Switch overhead"
                  tone={tel?.avgFailoverDelayMs != null && tel.avgFailoverDelayMs > 1500 ? 'warn' : 'neutral'}
                />
                <MetricTile
                  label="Cache Hit Rate"
                  value={fmtPct(tel?.cacheHitRatePct)}
                  sub={`${tel?.cacheHitCount ?? 0} cache hits · ${nm?.deduplicatedRequests ?? 0} deduped`}
                  tone={tel?.cacheHitRatePct != null && tel.cacheHitRatePct > 0 ? 'good' : 'neutral'}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5 text-[12px]">
                  <div className="text-[11px] text-[#8B8B96]">Separated Time Breakdown</div>
                  <div className="mt-2 space-y-1.5 font-mono text-[11.5px]">
                    <div className="flex justify-between">
                      <span className="text-[#A1A1AA]">Local processing</span>
                      <span className="text-emerald-300">{fmtMs(tel?.avgLocalProcessingMs)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#A1A1AA]">Network / Model</span>
                      <span className="text-[#F2F2F5]">{fmtMs(tel?.avgNetworkModelMs)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#A1A1AA]">Tool execution</span>
                      <span className="text-[#F2F2F5]">{fmtMs(tel?.avgToolExecMs)}</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5 text-[12px]">
                  <div className="text-[11px] text-[#8B8B96]">Adaptive Thinking Distribution</div>
                  <div className="mt-2 grid grid-cols-4 gap-2 text-center font-mono text-[11px]">
                    <div className="rounded-lg bg-white/[0.03] px-2 py-1.5">
                      <div className="text-[10px] text-emerald-300">L0</div>
                      <div className="text-[#F2F2F5]">{tel?.levelCounts?.['0'] ?? 0}</div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-2 py-1.5">
                      <div className="text-[10px] text-sky-300">L1</div>
                      <div className="text-[#F2F2F5]">{tel?.levelCounts?.['1'] ?? 0}</div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-2 py-1.5">
                      <div className="text-[10px] text-violet-300">L2</div>
                      <div className="text-[#F2F2F5]">{tel?.levelCounts?.['2'] ?? 0}</div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-2 py-1.5">
                      <div className="text-[10px] text-amber-300">L3</div>
                      <div className="text-[#F2F2F5]">{tel?.levelCounts?.['3'] ?? 0}</div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          );
        })()}
      </section>

      {/* Per-Model Live Health, Latency, TTFT & Cooldown Table */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-violet-400" />
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">
            Live Model Health &amp; Cooldowns ({runtimeModels.length})
          </h3>
        </div>
        {runtimeModels.length === 0 ? (
          <p className="text-[12px] text-[#6E6E78]">
            No model calls recorded in this server session yet. Real latency, TTFT, tok/s, failure rate, and rate-limit cooldowns will appear here after requests run.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.06]">
            <table className="w-full min-w-[920px] text-left text-[11.5px]">
              <thead className="border-b border-white/[0.06] bg-white/[0.02] text-[#8B8B96]">
                <tr>
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">Tier / Provider</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Score</th>
                  <th className="px-3 py-2 font-medium">Cooldown</th>
                  <th className="px-3 py-2 font-medium">TTFT</th>
                  <th className="px-3 py-2 font-medium">Speed</th>
                  <th className="px-3 py-2 font-medium">Full Resp.</th>
                  <th className="px-3 py-2 font-medium">Fail Rate</th>
                  <th className="px-3 py-2 font-medium">Last Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {runtimeModels.map((m) => {
                  const rate =
                    m.attempts > 0 ? `${Math.round((m.failures / m.attempts) * 100)}%` : '—';
                  const statusTone =
                    m.status === 'available'
                      ? 'text-emerald-300'
                      : m.status === 'cooldown'
                        ? 'text-amber-300'
                        : 'text-rose-300';
                  return (
                    <tr key={m.model} className="text-[#D1D1DA]">
                      <td className="px-3 py-2 font-mono text-[11px] text-[#F2F2F5]">{m.model}</td>
                      <td className="px-3 py-2 text-[#A1A1AA]">
                        {m.isFree === true ? 'free' : m.isFree === false ? 'paid' : '—'} · {m.provider}
                      </td>
                      <td className={`px-3 py-2 font-medium ${statusTone}`}>{m.status}</td>
                      <td className="px-3 py-2 font-mono text-[#F2F2F5]">
                        {m.performanceScore != null ? `${m.performanceScore}` : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#A1A1AA]">{formatCooldown(m.cooldownUntilMs)}</td>
                      <td className="px-3 py-2 font-mono text-[#A1A1AA]">
                        {m.lastTtftMs != null ? `${m.lastTtftMs} ms` : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#A1A1AA]">
                        {m.lastTokensPerSec != null ? `${m.lastTokensPerSec} tok/s` : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#A1A1AA]">
                        {m.lastFullResponseMs != null ? `${m.lastFullResponseMs} ms` : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#A1A1AA]">
                        {rate} ({m.failures}/{m.attempts})
                      </td>
                      <td className="px-3 py-2 max-w-[200px] truncate text-[#8B8B96]">
                        {m.lastErrorCode || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Specialist Brain Network */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-violet-400" />
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">
            Specialist Brain Assignments ({assignments.length})
          </h3>
        </div>
        <div className="overflow-x-auto rounded-xl border border-white/[0.06]">
          <table className="w-full min-w-[760px] text-left text-[12px]">
            <thead className="border-b border-white/[0.06] bg-white/[0.02] text-[#8B8B96]">
              <tr>
                <th className="px-3.5 py-2.5 font-medium">Brain</th>
                <th className="px-3.5 py-2.5 font-medium">Assigned Model</th>
                <th className="px-3.5 py-2.5 font-medium">Backups</th>
                <th className="px-3.5 py-2.5 font-medium">Capabilities</th>
                <th className="px-3.5 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {assignments.map((a) => (
                <tr key={a.brainId} className="text-[#D1D1DA]">
                  <td className="px-3.5 py-2.5 font-medium text-[#F2F2F5]">{a.brainName}</td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px]">{a.primaryModel || '—'}</td>
                  <td className="px-3.5 py-2.5 font-mono text-[10.5px] text-[#6E6E78]">
                    {[a.fallback1, a.fallback2].filter(Boolean).join(' → ') || '—'}
                  </td>
                  <td className="px-3.5 py-2.5 text-[11px] text-[#A1A1AA]">
                    {[
                      a.isFree ? 'free' : 'paid',
                      a.supportsVision && 'vision',
                      a.supportsTools && 'tools',
                      a.supportsReasoning && 'reasoning',
                      a.supportsStructuredOutput && 'json',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={
                        a.status === 'configured'
                          ? 'text-emerald-300'
                          : a.status === 'partial'
                            ? 'text-amber-300'
                            : 'text-rose-300'
                      }
                    >
                      {a.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Media Output Capabilities */}
      {media && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-violet-400" />
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">
              Creative Media Model Discovery (OpenRouter Output Modalities)
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-[12px]">
            <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
              <div className="text-[#8B8B96]">Image Generation Models</div>
              <div className="mt-1 font-mono text-[14px] text-[#F2F2F5]">
                {media.imageModels.filter((m) => m.isFree).length} free · {media.imageModels.length} total
              </div>
              <div className="mt-1 text-[11px] text-[#6E6E78]">
                {media.imageModels.length === 0 ? 'None discovered' : 'Blocked by Free-Only lock if paid.'}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
              <div className="text-[#8B8B96]">Video Generation Models</div>
              <div className="mt-1 font-mono text-[14px] text-[#F2F2F5]">
                {media.videoModels.filter((m) => m.isFree).length} free · {media.videoModels.length} total
              </div>
              <div className="mt-1 text-[11px] text-[#6E6E78]">
                Local FFmpeg handles real video editing &amp; verification.
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
              <div className="text-[#8B8B96]">Audio Output Models</div>
              <div className="mt-1 font-mono text-[14px] text-[#F2F2F5]">
                {media.audioModels.filter((m) => m.isFree).length} free · {media.audioModels.length} total
              </div>
              <div className="mt-1 text-[11px] text-[#6E6E78]">
                Speech synthesis runs locally via Kokoro-82M ONNX.
              </div>
            </div>
          </div>
          {media.missingRequestedIds.length > 0 && (
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.05] px-4 py-3 text-[11.5px] text-amber-200/90">
              <div className="font-medium">Requested media model IDs absent from OpenRouter&apos;s live catalog:</div>
              <div className="mt-1 font-mono text-[11px] text-[#C4C4CE]">
                {media.missingRequestedIds.map((m) => `${m.id} (${m.modality})`).join(' · ')}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Voice Latency Dashboard & Recent Routing Log */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-violet-400" />
              <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                Voice Latency ({voiceSummary.totalTurns} turns)
              </h3>
            </div>
            {voiceSummary.totalTurns > 0 && (
              <button
                type="button"
                onClick={() => clearVoiceLatencyHistory()}
                className="text-[11px] text-[#6E6E78] hover:text-[#D1D1DA]"
              >
                Clear
              </button>
            )}
          </div>
          {voiceSummary.totalTurns === 0 ? (
            <p className="text-[12px] text-[#6E6E78]">
              Speak to JARVIS to record real timings across STT, routing, TTFT, TTS fetch, audio decode, and playback.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-white/[0.06] bg-[#08080B] p-4 font-mono text-[11.5px] text-[#D1D1DA]">
              <span>TTFT: {voiceSummary.latest?.modelTtftMs ?? '—'} ms</span>
              <span>Stream: {voiceSummary.latest?.modelStreamingMs ?? '—'} ms</span>
              <span>TTS fetch: {voiceSummary.latest?.ttsFirstChunkMs ?? '—'} ms</span>
              <span>Decode: {voiceSummary.latest?.audioDecodeMs ?? '—'} ms</span>
              <span>First audio: {voiceSummary.latest?.timeToFirstAudioMs ?? '—'} ms</span>
              <span>End-to-end: {voiceSummary.latest?.endToEndResponseMs ?? '—'} ms</span>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-3">
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">
            Recent Routing &amp; Failover Log
          </h3>
          {!data?.switchHistory?.length ? (
            <p className="text-[12px] text-[#6E6E78]">
              No requests recorded in this server session yet.
            </p>
          ) : (
            <div className="max-h-[220px] overflow-y-auto divide-y divide-white/[0.04] rounded-xl border border-white/[0.06]">
              {data.switchHistory.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[11px]"
                >
                  <div className="min-w-0 truncate">
                    {entry.complexityLevel != null && (
                      <span className="mr-1.5 font-mono text-violet-300">L{entry.complexityLevel}</span>
                    )}
                    <span className="font-medium text-[#F2F2F5]">{entry.brainId}</span>
                    <span className="mx-1.5 text-[#6E6E78]">→</span>
                    <span className="font-mono text-[#D1D1DA]">{entry.model}</span>
                    {entry.usedFallback && (
                      <span className="ml-2 text-amber-300">fallback</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[#8B8B96]">
                    <span>{entry.elapsedMs} ms</span>
                    <span className={entry.ok ? 'text-emerald-300' : 'text-rose-300'}>
                      {entry.ok ? 'ok' : entry.errorCode || 'error'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Honest External Bridges */}
      {osBridge && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-4">
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">
            Desktop, Browser &amp; Communication Bridges
          </h3>
          <div className="grid gap-3 md:grid-cols-2">
            {[
              { item: osBridge.windowsCompanion, icon: Monitor },
              { item: osBridge.playwrightBrowser, icon: ShieldCheck },
              { item: osBridge.gmailOAuth, icon: Mail },
              { item: osBridge.whatsappBusiness, icon: WifiOff },
            ].map(({ item, icon: Icon }) => (
              <div
                key={item.id}
                className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[12px] font-medium text-[#F2F2F5]">
                    <Icon className="h-3.5 w-3.5 text-[#8B8B96]" />
                    {item.label}
                  </div>
                  <span
                    className={`text-[11px] font-medium ${
                      item.connected ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {item.connected ? 'Connected' : 'Not connected'}
                  </span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#8B8B96]">
                  {item.detail}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
