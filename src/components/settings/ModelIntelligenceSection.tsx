import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Gauge,
  Loader2,
  Mail,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  fetchAiSystemStatus,
  fetchOsBridgeStatus,
  reconfigureAiSystemClient,
  runAiHealthCheckClient,
  type AiSystemStatusResponse,
} from '../../services/multiBrainClient';
import {
  clearVoiceLatencyHistory,
  getVoiceLatencySummary,
  subscribeVoiceLatency,
  type VoiceLatencySummary,
} from '../../services/voiceLatencyTracker';
import type { BrainModelAssignment } from '../../types/multiBrain';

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
        <span className="truncate max-w-[320px] font-mono text-[12px]">{value}</span>
      </span>
    </div>
  );
}

export const ModelIntelligenceSection: React.FC<{
  onCredentialsChanged?: () => void;
}> = ({ onCredentialsChanged }) => {
  const [data, setData] = useState<AiSystemStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'reconfigure' | 'health' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [voiceSummary, setVoiceSummary] = useState<VoiceLatencySummary>(() =>
    getVoiceLatencySummary(),
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [status, osBridge] = await Promise.all([
        fetchAiSystemStatus(),
        fetchOsBridgeStatus(false).catch(() => null),
      ]);
      setData(osBridge ? { ...status, osBridge } : status);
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
          'AI system reconfigured from live OpenRouter catalog.',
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

  const reg = data?.registry;
  const assignments: BrainModelAssignment[] = reg
    ? Object.values(reg.assignments)
    : [];
  const osBridge = data?.osBridge;

  return (
    <div className="space-y-6">
      {/* Primary Autonomous Status Card */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] pb-5">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-400" />
              <h2 className="text-[15px] font-semibold tracking-[0.04em] text-[#F2F2F5] uppercase">
                JARVIS AI System
              </h2>
            </div>
            <p className="mt-1.5 max-w-[60ch] text-[13px] text-[#8B8B96]">
              You only provide one OpenRouter API key. JARVIS automatically discovers live free models, assigns all 12 specialist brains, maintains backups, and monitors health.
            </p>
          </div>

          <div className="flex items-center gap-2">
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
              onClick={() => void handleReconfigure()}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-[12px] font-semibold tracking-[0.03em] text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy === 'reconfigure' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Reconfigure AI System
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

        {loading && !reg ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
            <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
            Loading autonomous AI system status…
          </div>
        ) : (
          <div className="mt-3">
            <StatusRow
              label="OpenRouter"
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
              label="Model Intelligence"
              value={
                reg?.modelIntelligenceActive
                  ? `Active (${reg.catalogFreeChatCount} free chat / ${reg.catalogTotal} total)`
                  : 'Pending discovery'
              }
              tone={reg?.modelIntelligenceActive ? 'good' : 'warn'}
            />
            <StatusRow
              label="Free-Only Policy"
              value={reg?.freeOnlyEnforced !== false ? 'Enabled (zero silent paid fallbacks)' : 'Custom'}
              tone={reg?.freeOnlyEnforced !== false ? 'good' : 'warn'}
            />
            <StatusRow
              label="Automatic Fallback"
              value={reg?.fallbackSystemActive ? 'Active (up to 2 free backups / brain)' : 'Standby'}
              tone={reg?.fallbackSystemActive ? 'good' : 'neutral'}
            />
            <StatusRow
              label="Primary Reasoning Model"
              value={reg?.primaryModel || 'Auto-assign on reconfigure'}
              tone={reg?.primaryModel ? 'neutral' : 'warn'}
            />
            <StatusRow
              label="Fast Voice Model"
              value={reg?.fastModel || 'Auto-assign on reconfigure'}
              tone={reg?.fastModel ? 'neutral' : 'warn'}
            />
            <StatusRow
              label="Vision Model"
              value={reg?.visionModel || 'No free vision model assigned yet'}
              tone={reg?.visionModel ? 'neutral' : 'warn'}
            />
            <StatusRow
              label="Last Updated"
              value={formatRelative(reg?.lastDiscoveryAt ?? reg?.lastHealthCheckAt ?? null)}
              tone="neutral"
            />
          </div>
        )}
      </section>

      {/* Expandable Diagnostics Drawer */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0B0B0F]">
        <button
          type="button"
          onClick={() => setDiagnosticsOpen((v) => !v)}
          className="flex w-full items-center justify-between px-6 py-4 text-left transition hover:bg-white/[0.02]"
        >
          <div className="flex items-center gap-2.5">
            <Cpu className="h-4 w-4 text-[#8B8B96]" />
            <span className="text-[13px] font-medium text-[#F2F2F5]">
              Advanced Diagnostics
            </span>
            <span className="text-[12px] text-[#6E6E78]">
              12 specialist brains · Failover log · Voice latency · Desktop bridges
            </span>
          </div>
          {diagnosticsOpen ? (
            <ChevronDown className="h-4 w-4 text-[#8B8B96]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[#8B8B96]" />
          )}
        </button>

        {diagnosticsOpen && (
          <div className="space-y-6 border-t border-white/[0.06] px-6 py-5">
            {/* 1. 12 Specialist Brain Assignments */}
            <div>
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#8B8B96]">
                12 Specialist Brain Assignments
              </h3>
              <div className="mt-3 overflow-x-auto rounded-lg border border-white/[0.06]">
                <table className="w-full min-w-[680px] text-left text-[12px]">
                  <thead className="border-b border-white/[0.06] bg-white/[0.02] text-[#8B8B96]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Brain</th>
                      <th className="px-3 py-2 font-medium">Primary</th>
                      <th className="px-3 py-2 font-medium">Backup 1</th>
                      <th className="px-3 py-2 font-medium">Backup 2</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {assignments.map((a) => (
                      <tr key={a.brainId} className="text-[#D1D1DA]">
                        <td className="px-3 py-2 font-medium text-[#F2F2F5]">{a.brainName}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{a.primaryModel || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#8B8B96]">{a.fallback1 || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#6E6E78]">{a.fallback2 || '—'}</td>
                        <td className="px-3 py-2">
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
            </div>

            {/* 2. Voice Latency Diagnostics */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Gauge className="h-3.5 w-3.5 text-violet-400" />
                  <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#8B8B96]">
                    Voice Latency Diagnostics ({voiceSummary.totalTurns} turns measured)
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
                <p className="mt-2 text-[12px] text-[#6E6E78]">
                  Speak to JARVIS to capture real end-to-end timing across STT, routing, first token, TTS fetch, audio decode, and playback.
                </p>
              ) : (
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <div className="text-[11px] uppercase tracking-[0.05em] text-[#8B8B96]">
                      Top 3 Bottlenecks (Avg)
                    </div>
                    <ul className="mt-2 space-y-2">
                      {voiceSummary.topBottlenecks.map((b) => (
                        <li key={b.stage} className="text-[12px]">
                          <div className="flex items-center justify-between text-[#F2F2F5]">
                            <span>{b.label}</span>
                            <span className="font-mono text-amber-300">{b.avgMs} ms</span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#6E6E78]">{b.suggestion}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <div className="text-[11px] uppercase tracking-[0.05em] text-[#8B8B96]">
                      Latest Turn Breakdown
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-[11px] text-[#D1D1DA]">
                      <span>TTFT: {voiceSummary.latest?.modelTtftMs ?? '—'} ms</span>
                      <span>Stream: {voiceSummary.latest?.modelStreamingMs ?? '—'} ms</span>
                      <span>TTS fetch: {voiceSummary.latest?.ttsFirstChunkMs ?? '—'} ms</span>
                      <span>Decode: {voiceSummary.latest?.audioDecodeMs ?? '—'} ms</span>
                      <span>First audio: {voiceSummary.latest?.timeToFirstAudioMs ?? '—'} ms</span>
                      <span>End-to-end: {voiceSummary.latest?.endToEndResponseMs ?? '—'} ms</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 3. Honest Desktop & Communication Bridges */}
            {osBridge && (
              <div>
                <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#8B8B96]">
                  Desktop, Browser & Communication Bridges
                </h3>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {[
                    { item: osBridge.windowsCompanion, icon: Monitor },
                    { item: osBridge.playwrightBrowser, icon: ShieldCheck },
                    { item: osBridge.gmailOAuth, icon: Mail },
                    { item: osBridge.whatsappBusiness, icon: WifiOff },
                  ].map(({ item, icon: Icon }) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3.5"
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
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#8B8B96]">
                        {item.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4. Recent Failover & Routing History */}
            <div>
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#8B8B96]">
                Recent Model Activity & Failovers
              </h3>
              {!data?.switchHistory?.length ? (
                <p className="mt-2 text-[12px] text-[#6E6E78]">
                  No requests recorded in this server session yet.
                </p>
              ) : (
                <div className="mt-2 divide-y divide-white/[0.04] rounded-lg border border-white/[0.06]">
                  {data.switchHistory.slice(0, 10).map((entry) => (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-medium text-[#F2F2F5]">{entry.brainId}</span>
                        <span className="mx-1.5 text-[#6E6E78]">→</span>
                        <span className="font-mono text-[#D1D1DA]">{entry.model}</span>
                        {entry.usedFallback && (
                          <span className="ml-2 text-amber-300">failover</span>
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
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
