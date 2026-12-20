import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Compass,
  Cpu,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  DiagnosticsLedgerEntry,
  PrivacyTier,
  ProviderHealthStatus,
  ProviderId,
  ProviderPolicy,
  RoutingPriorityMode,
  ScoringBreakdown,
  TaskKind,
} from '../../services/providers/types';

interface ProviderCardData {
  id: ProviderId;
  name: string;
  role: string;
  isLocal: boolean;
  keySource: 'env_secret' | 'vault' | 'none';
  configured: boolean;
  enabled: boolean;
  weight: number;
  status: ProviderHealthStatus;
  discoveredCount: number;
  freeCount: number;
  paidCount: number;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  attempts: number;
  successes: number;
  failures: number;
  rateLimitHits: number;
  dailyQuotaHits: number;
  authErrors: number;
  quotaRemaining: number | null;
  cooldownUntilMs: number | null;
  cooldownReason: string | null;
  lastErrorMessage: string | null;
}

interface ProviderStatusPayload {
  ok: boolean;
  policy: ProviderPolicy;
  spendToday: { totalInr: number; totalUsd: number; calls: number };
  providers: ProviderCardData[];
  totalVerifiedModels: number;
  recentDiagnostics: DiagnosticsLedgerEntry[];
}

interface RoutePreviewRow {
  providerId: ProviderId;
  modelId: string;
  displayName: string;
  isFree: boolean;
  contextLength: number;
  score: ScoringBreakdown;
}

interface RoutePreviewPayload {
  ok: boolean;
  privacyBlocked: boolean;
  budgetBlocked: boolean;
  blockedReason: string | null;
  ranked: RoutePreviewRow[];
}

const ROUTING_MODES: Array<{ id: RoutingPriorityMode; label: string; desc: string }> = [
  { id: 'balanced', label: 'Balanced', desc: 'Task fit, latency, quality & health' },
  { id: 'fastest', label: 'Fastest', desc: 'Prioritize lowest measured TTFT' },
  { id: 'quality', label: 'Quality', desc: 'Favor highest capability tiers' },
  { id: 'privacy_first', label: 'Privacy First', desc: 'Boost local Ollama when available' },
  { id: 'local_only', label: 'Local Only', desc: 'Zero cloud egress (Ollama only)' },
];

const TASK_OPTIONS: TaskKind[] = [
  'chat',
  'reasoning',
  'coding',
  'debugging',
  'vision',
  'research',
  'writing',
  'planning',
  'translation',
  'summarization',
  'math',
  'private',
];

const PRIVACY_OPTIONS: PrivacyTier[] = ['public', 'personal', 'private', 'local_only'];

function statusVisual(status: ProviderHealthStatus): {
  label: string;
  dot: string;
  text: string;
} {
  switch (status) {
    case 'healthy':
      return { label: 'Healthy', dot: 'bg-emerald-400', text: 'text-emerald-300' };
    case 'degraded':
      return { label: 'Needs discovery', dot: 'bg-amber-400', text: 'text-amber-300' };
    case 'rate_limited':
      return { label: 'Rate limited', dot: 'bg-amber-400', text: 'text-amber-300' };
    case 'cooldown':
      return { label: 'Cooldown', dot: 'bg-amber-400', text: 'text-amber-300' };
    case 'auth_error':
      return { label: 'Auth error', dot: 'bg-rose-400', text: 'text-rose-300' };
    case 'offline':
      return { label: 'Offline', dot: 'bg-rose-400', text: 'text-rose-300' };
    case 'unconfigured':
    default:
      return { label: 'Unconfigured', dot: 'bg-white/25', text: 'text-[#8B8B96]' };
  }
}

function formatCooldownRemaining(cooldownUntilMs: number | null): string | null {
  if (!cooldownUntilMs) return null;
  const sec = Math.ceil((cooldownUntilMs - Date.now()) / 1000);
  if (sec <= 0) return null;
  if (sec < 60) return `${sec}s`;
  return `${Math.ceil(sec / 60)}m`;
}

export const MultiProviderPanel: React.FC<{
  onUpdated?: () => void;
}> = ({ onUpdated }) => {
  const [status, setStatus] = useState<ProviderStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'discover' | 'health' | 'policy' | 'preview' | 'clear' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [ollamaUrlDraft, setOllamaUrlDraft] = useState('http://127.0.0.1:11434');
  const [spendCapDraft, setSpendCapDraft] = useState('0');

  const [previewTask, setPreviewTask] = useState<TaskKind>('chat');
  const [previewPrivacy, setPreviewPrivacy] = useState<PrivacyTier>('public');
  const [previewPrompt, setPreviewPrompt] = useState('Summarize my upcoming sprint plan concisely.');
  const [previewResult, setPreviewResult] = useState<RoutePreviewPayload | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/providers/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ProviderStatusPayload;
      setStatus(json);
      setOllamaUrlDraft(json.policy.ollamaBaseUrl || 'http://127.0.0.1:11434');
      setSpendCapDraft(String(json.policy.spendCapInr ?? 0));
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to load multi-provider status.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const updatePolicy = async (patch: Partial<ProviderPolicy>, message?: string) => {
    setBusy('policy');
    setNotice(null);
    try {
      const res = await fetch('/api/providers/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ProviderStatusPayload;
      setStatus(json);
      setSpendCapDraft(String(json.policy.spendCapInr ?? 0));
      setOllamaUrlDraft(json.policy.ollamaBaseUrl || 'http://127.0.0.1:11434');
      if (message) setNotice({ ok: true, text: message });
      onUpdated?.();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update routing policy.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDiscover = async (healthCheck = false) => {
    setBusy(healthCheck ? 'health' : 'discover');
    setNotice(null);
    try {
      const res = await fetch(
        healthCheck ? '/api/providers/health-check' : '/api/providers/discover',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clearCooldowns: true, forceClearCooldowns: healthCheck }),
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ProviderStatusPayload & {
        discovery?: { totalVerifiedModels?: number };
      };
      setStatus(json);
      const count = json.totalVerifiedModels ?? json.discovery?.totalVerifiedModels ?? 0;
      setNotice({
        ok: count > 0,
        text:
          count > 0
            ? `Verified ${count} non-deprecated model${count === 1 ? '' : 's'} across configured providers.`
            : 'No verified models discovered yet. Add GEMINI_API_KEY in Secrets, Groq/Cerebras/OpenRouter keys in API Keys & Secrets, or start local Ollama.',
      });
      onUpdated?.();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Model discovery failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handlePreview = async () => {
    setBusy('preview');
    setNotice(null);
    try {
      const res = await fetch('/api/providers/route-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: previewTask,
          privacy: previewPrivacy,
          prompt: previewPrompt,
          requireVision: previewTask === 'vision',
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as RoutePreviewPayload;
      setPreviewResult(json);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Route preview failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleClearDiagnostics = async () => {
    setBusy('clear');
    try {
      await fetch('/api/providers/diagnostics', { method: 'DELETE' });
      await loadStatus();
    } finally {
      setBusy(null);
    }
  };

  const policy = status?.policy;
  const providers = status?.providers ?? [];
  const diagnostics = status?.recentDiagnostics ?? [];
  const spendTodayInr = status?.spendToday?.totalInr ?? 0;

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] pb-5">
        <div>
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-emerald-400" />
            <h2 className="text-[15px] font-semibold tracking-[0.04em] text-[#F2F2F5] uppercase">
              Multi-Provider Hybrid Orchestration
            </h2>
          </div>
          <p className="mt-1.5 max-w-[68ch] text-[13px] text-[#8B8B96]">
            Dynamic multi-factor scoring across Gemini, Groq, Cerebras, OpenRouter, and local Ollama/Qwen. Enforces a ₹0 default spend cap, privacy-first local routing, deprecated model blocking, and independent ElevenLabs voice synthesis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDiscover(true)}
            disabled={busy !== null || loading}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-[12px] font-medium text-[#D1D1DA] transition hover:bg-white/[0.07] disabled:opacity-50"
          >
            {busy === 'health' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Activity className="h-3.5 w-3.5" />
            )}
            Health Check
          </button>
          <button
            type="button"
            onClick={() => void handleDiscover(false)}
            disabled={busy !== null || loading}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-[12px] font-semibold tracking-[0.02em] text-white transition hover:bg-emerald-500 disabled:opacity-50"
          >
            {busy === 'discover' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Discover &amp; Verify
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[12px] ${
            notice.ok
              ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
              : 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200'
          }`}
        >
          {notice.ok ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Provider Pool Cards */}
      {loading && !status ? (
        <div className="flex items-center gap-2 py-6 text-[13px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
          Inspecting multi-provider pool…
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {providers.map((p) => {
            const vis = statusVisual(p.status);
            const cooldownStr = formatCooldownRemaining(p.cooldownUntilMs);
            return (
              <div
                key={p.id}
                className={`rounded-xl border p-4 transition ${
                  p.enabled
                    ? 'border-white/[0.08] bg-[#08080B]'
                    : 'border-white/[0.04] bg-[#08080B]/60 opacity-70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {p.isLocal ? (
                        <HardDrive className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Cpu className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                      )}
                      <span className="truncate text-[13px] font-semibold text-[#F2F2F5]">
                        {p.name}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-[#8B8B96]">{p.role}</p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#8B8B96] shrink-0">
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      disabled={busy === 'policy'}
                      onChange={(e) => {
                        if (!policy) return;
                        void updatePolicy(
                          {
                            enabledProviders: {
                              ...policy.enabledProviders,
                              [p.id]: e.target.checked,
                            },
                          },
                          `${p.name} ${e.target.checked ? 'enabled' : 'disabled'} in routing pool.`,
                        );
                      }}
                      className="h-3.5 w-3.5 accent-emerald-500"
                    />
                  </label>
                </div>

                {/* Health & Model counts */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px]">
                  <span className={`inline-flex items-center gap-1.5 font-medium ${vis.text}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${vis.dot}`} />
                    {vis.label}
                    {cooldownStr ? ` (${cooldownStr})` : ''}
                  </span>
                  <span className="font-mono text-[#A1A1AA]">
                    {p.freeCount} free{p.paidCount > 0 ? ` · ${p.paidCount} paid` : ''}
                  </span>
                </div>

                {/* Latency & Errors */}
                <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[10.5px] text-[#8B8B96]">
                  <div>
                    <div className="text-[#6E6E78]">TTFT</div>
                    <div className="text-[#D1D1DA]">
                      {p.avgTtftMs != null ? `${Math.round(p.avgTtftMs)} ms` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6E6E78]">OK / Fail</div>
                    <div className="text-[#D1D1DA]">
                      {p.successes} / {p.failures}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6E6E78]">429 Hits</div>
                    <div className={p.rateLimitHits > 0 ? 'text-amber-300' : 'text-[#D1D1DA]'}>
                      {p.rateLimitHits}
                    </div>
                  </div>
                </div>

                {/* Weight Nudge Slider */}
                <div className="mt-3 flex items-center gap-2 text-[10.5px] text-[#8B8B96]">
                  <span className="shrink-0">Score weight</span>
                  <input
                    type="range"
                    min={-15}
                    max={25}
                    step={1}
                    value={p.weight}
                    disabled={busy === 'policy'}
                    onChange={(e) => {
                      if (!policy) return;
                      const val = Number(e.target.value);
                      void updatePolicy({
                        providerWeights: {
                          ...policy.providerWeights,
                          [p.id]: val,
                        },
                      });
                    }}
                    className="h-1 flex-1 accent-violet-500"
                  />
                  <span className="w-8 text-right font-mono text-[#D1D1DA]">
                    {p.weight > 0 ? `+${p.weight}` : p.weight}
                  </span>
                </div>

                {/* Key source notice — NO API key input for Gemini */}
                <div className="mt-2.5 text-[10.5px] text-[#6E6E78]">
                  {p.keySource === 'env_secret' ? (
                    <span className="inline-flex items-center gap-1">
                      <Lock className="h-3 w-3" />
                      {p.configured
                        ? 'GEMINI_API_KEY detected in server environment'
                        : 'Set GEMINI_API_KEY in platform Secrets (server-only)'}
                    </span>
                  ) : p.keySource === 'vault' ? (
                    <span>
                      {p.configured
                        ? 'Key stored encrypted in API Keys & Secrets'
                        : 'Add key in Settings → API Keys & Secrets'}
                    </span>
                  ) : (
                    <span>Local loopback endpoint · zero egress</span>
                  )}
                </div>

                {p.lastErrorMessage && p.status !== 'healthy' && (
                  <div className="mt-2 truncate font-mono text-[10px] text-amber-300/80" title={p.lastErrorMessage}>
                    {p.lastErrorMessage}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Routing Mode, ₹0 Spend Guard & Privacy Lock */}
      {policy && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-3 lg:col-span-2">
            <div className="flex items-center gap-2 text-[12px] font-medium text-[#F2F2F5]">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              Routing Priority Mode
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {ROUTING_MODES.map((m) => {
                const active = policy.routingMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={busy === 'policy'}
                    onClick={() =>
                      void updatePolicy(
                        { routingMode: m.id },
                        `Routing mode set to ${m.label}.`,
                      )
                    }
                    className={`rounded-lg border px-2.5 py-2 text-left transition ${
                      active
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/[0.08] bg-white/[0.02] text-[#A1A1AA] hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="text-[11.5px] font-medium">{m.label}</div>
                    <div className="mt-0.5 text-[10px] leading-tight text-[#8B8B96]">{m.desc}</div>
                  </button>
                );
              })}
            </div>

            {/* Ollama Local Base URL */}
            <div className="flex flex-wrap items-end gap-2 border-t border-white/[0.06] pt-3">
              <div className="min-w-[220px] flex-1">
                <label htmlFor="ollama-base-url" className="block text-[11px] text-[#8B8B96]">
                  Local Ollama Base URL
                </label>
                <input
                  id="ollama-base-url"
                  type="text"
                  value={ollamaUrlDraft}
                  onChange={(e) => setOllamaUrlDraft(e.target.value)}
                  placeholder="http://127.0.0.1:11434"
                  className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#0F0F15] px-3 py-1.5 font-mono text-[11.5px] text-[#F2F2F5] focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={busy === 'policy'}
                onClick={() =>
                  void updatePolicy(
                    { ollamaBaseUrl: ollamaUrlDraft.trim() || 'http://127.0.0.1:11434' },
                    'Local Ollama endpoint updated.',
                  )
                }
                className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[11.5px] font-medium text-[#D1D1DA] transition hover:bg-white/[0.08] disabled:opacity-50"
              >
                Save URL
              </button>
            </div>
          </div>

          {/* Budget & Privacy Locks */}
          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-[#F2F2F5]">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                Budget &amp; Privacy Guards
              </div>
              <span className="font-mono text-[11px] text-emerald-300">
                ₹{spendTodayInr.toFixed(2)} / ₹{policy.spendCapInr}
              </span>
            </div>

            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label htmlFor="spend-cap-inr" className="block text-[11px] text-[#8B8B96]">
                  Daily Spend Cap (₹)
                </label>
                <input
                  id="spend-cap-inr"
                  type="number"
                  min={0}
                  step={10}
                  value={spendCapDraft}
                  onChange={(e) => setSpendCapDraft(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#0F0F15] px-2.5 py-1.5 font-mono text-[12px] text-[#F2F2F5] focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={busy === 'policy'}
                onClick={() => {
                  const parsed = Math.max(0, Number(spendCapDraft) || 0);
                  void updatePolicy(
                    {
                      spendCapInr: parsed,
                      allowPaidInference: parsed > 0 ? policy.allowPaidInference : false,
                    },
                    parsed === 0
                      ? 'Spend cap locked to ₹0. Paid inference disabled.'
                      : `Daily spend cap updated to ₹${parsed}.`,
                  );
                }}
                className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[11.5px] font-medium text-[#D1D1DA] hover:bg-white/[0.08] disabled:opacity-50"
              >
                Apply
              </button>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11.5px] text-[#D1D1DA]">
              <span>Allow Paid Inference</span>
              <input
                type="checkbox"
                checked={policy.allowPaidInference}
                disabled={busy === 'policy'}
                onChange={(e) =>
                  void updatePolicy(
                    {
                      allowPaidInference: e.target.checked,
                      spendCapInr:
                        e.target.checked && policy.spendCapInr === 0 ? 50 : policy.spendCapInr,
                    },
                    e.target.checked
                      ? 'Paid inference explicitly permitted up to daily ₹ cap.'
                      : 'Paid inference disabled — strictly free & local.',
                  )
                }
                className="h-3.5 w-3.5 accent-amber-500"
              />
            </label>

            {policy.allowPaidInference && (
              <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-2.5 py-1.5 text-[10.5px] text-amber-200">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>Paid models may run up to ₹{policy.spendCapInr}/day.</span>
              </div>
            )}

            <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11.5px] text-[#D1D1DA]">
              <span>Local-Only When Private</span>
              <input
                type="checkbox"
                checked={policy.localOnlyWhenPrivate}
                disabled={busy === 'policy'}
                onChange={(e) =>
                  void updatePolicy(
                    { localOnlyWhenPrivate: e.target.checked },
                    e.target.checked
                      ? 'Private turns locked to local Ollama.'
                      : 'Private turns may use cloud providers (use with care).',
                  )
                }
                className="h-3.5 w-3.5 accent-emerald-500"
              />
            </label>
          </div>
        </div>
      )}

      {/* Live Route Preview */}
      <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-medium text-[#F2F2F5]">
            Dynamic Route Preview (No LLM Call)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={previewTask}
              onChange={(e) => setPreviewTask(e.target.value as TaskKind)}
              className="rounded-lg border border-white/[0.1] bg-[#0F0F15] px-2.5 py-1 text-[11.5px] text-[#F2F2F5]"
            >
              {TASK_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  task: {t}
                </option>
              ))}
            </select>
            <select
              value={previewPrivacy}
              onChange={(e) => setPreviewPrivacy(e.target.value as PrivacyTier)}
              className="rounded-lg border border-white/[0.1] bg-[#0F0F15] px-2.5 py-1 text-[11.5px] text-[#F2F2F5]"
            >
              {PRIVACY_OPTIONS.map((pr) => (
                <option key={pr} value={pr}>
                  privacy: {pr}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handlePreview()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1 text-[11.5px] font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
            >
              {busy === 'preview' && <Loader2 className="h-3 w-3 animate-spin" />}
              Preview Ranking
            </button>
          </div>
        </div>
        <input
          type="text"
          value={previewPrompt}
          onChange={(e) => setPreviewPrompt(e.target.value)}
          placeholder="Sample prompt to inspect candidate scoring…"
          className="w-full rounded-lg border border-white/[0.08] bg-[#0F0F15] px-3 py-1.5 text-[12px] text-[#D1D1DA] focus:border-violet-500 focus:outline-none"
        />

        {previewResult && (
          <div className="pt-1">
            {previewResult.blockedReason ? (
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11.5px] text-amber-200">
                {previewResult.blockedReason}
              </div>
            ) : previewResult.ranked.length === 0 ? (
              <div className="text-[11.5px] text-[#6E6E78]">
                No eligible verified models matched this task. Run Discover &amp; Verify first.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-white/[0.06]">
                <table className="w-full min-w-[680px] text-left text-[11px]">
                  <thead className="border-b border-white/[0.06] bg-white/[0.02] text-[#8B8B96]">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">#</th>
                      <th className="px-3 py-1.5 font-medium">Provider</th>
                      <th className="px-3 py-1.5 font-medium">Model</th>
                      <th className="px-3 py-1.5 font-medium">Tier</th>
                      <th className="px-3 py-1.5 font-medium">Breakdown</th>
                      <th className="px-3 py-1.5 text-right font-medium">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {previewResult.ranked.slice(0, 6).map((row, idx) => (
                      <tr key={`${row.providerId}:${row.modelId}`} className="text-[#D1D1DA]">
                        <td className="px-3 py-1.5 font-mono text-[#8B8B96]">{idx + 1}</td>
                        <td className="px-3 py-1.5 font-medium text-[#F2F2F5]">{row.providerId}</td>
                        <td className="px-3 py-1.5 font-mono">{row.modelId}</td>
                        <td className="px-3 py-1.5 text-[#A1A1AA]">
                          {row.isFree ? 'free' : 'paid'}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-[10.5px] text-[#8B8B96]">
                          {row.score.reason}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-medium text-emerald-300">
                          {row.score.totalScore.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Diagnostics Ledger */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-[#F2F2F5]">
            Multi-Provider Diagnostics ({diagnostics.length})
          </h3>
          {diagnostics.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearDiagnostics()}
              disabled={busy === 'clear'}
              className="inline-flex items-center gap-1 text-[11px] text-[#8B8B96] hover:text-[#F2F2F5]"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          )}
        </div>
        {diagnostics.length === 0 ? (
          <p className="text-[12px] text-[#6E6E78]">
            No multi-provider calls recorded yet. Real provider, model, TTFT, total latency, failover chain, and ₹ cost will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.06]">
            <table className="w-full min-w-[760px] text-left text-[11px]">
              <thead className="border-b border-white/[0.06] bg-white/[0.02] text-[#8B8B96]">
                <tr>
                  <th className="px-3 py-2 font-medium">Brain / Task</th>
                  <th className="px-3 py-2 font-medium">Provider</th>
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">TTFT</th>
                  <th className="px-3 py-2 font-medium">Total</th>
                  <th className="px-3 py-2 font-medium">Est. Cost</th>
                  <th className="px-3 py-2 font-medium">Privacy</th>
                  <th className="px-3 py-2 font-medium">Status / Failover</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {diagnostics.map((d) => (
                  <tr key={d.id} className="text-[#D1D1DA]">
                    <td className="px-3 py-1.5">
                      <span className="font-medium text-[#F2F2F5]">{d.brainId}</span>
                      <span className="ml-1.5 text-[#6E6E78]">{d.task}</span>
                    </td>
                    <td className="px-3 py-1.5 font-medium">{d.providerId}</td>
                    <td className="px-3 py-1.5 font-mono text-[10.5px]">{d.modelId}</td>
                    <td className="px-3 py-1.5 font-mono">
                      {d.ttftMs != null ? `${Math.round(d.ttftMs)} ms` : '—'}
                    </td>
                    <td className="px-3 py-1.5 font-mono">{Math.round(d.totalMs)} ms</td>
                    <td className="px-3 py-1.5 font-mono text-emerald-300">
                      ₹{d.estimatedCostInr.toFixed(2)}
                    </td>
                    <td className="px-3 py-1.5 text-[#8B8B96]">{d.privacyGate}</td>
                    <td className="px-3 py-1.5">
                      {d.ok ? (
                        <span className="text-emerald-300">
                          ok
                          {d.failoverChain.length > 1
                            ? ` (${d.failoverChain.length} tried)`
                            : ''}
                        </span>
                      ) : (
                        <span className="text-rose-300" title={d.errorMessage || undefined}>
                          failed
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
