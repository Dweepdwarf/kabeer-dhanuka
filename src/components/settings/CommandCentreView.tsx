import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Brain,
  Camera,
  CheckCircle2,
  Cpu,
  Database,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Volume2,
  XCircle,
} from 'lucide-react';
import { visionOrchestrator } from '../../services/vision/VisionOrchestrator';
import type { SettingsSectionId } from './settingsRegistry';

interface CommandCentreProps {
  micActive: boolean;
  onNavigate: (section: SettingsSectionId, subTab?: string) => void;
}

interface CredStatusEntry {
  configured: boolean;
  source: string;
  masked?: string | null;
  lastVerifiedAt?: string | null;
  lastError?: string | null;
}

interface SystemDiag {
  system?: {
    cpuModel: string;
    cpuCores: number;
    memoryTotalBytes: number;
    memoryUsedBytes: number;
    memoryUsedPct: number;
    uptimeSec: number;
  };
  app?: {
    version: string;
    nodeVersion: string;
    processUptimeSec: number;
  };
}

interface VoiceStatusSnap {
  fallbackChain?: string[];
  elevenLabsVoiceId?: string;
  localEngine?: { connected?: boolean };
}

interface MemorySnap {
  total?: number;
  privateMode?: boolean;
}

interface KillSwitchSnap {
  engaged?: boolean;
  reason?: string | null;
}

function formatGb(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  return `${(bytes / (1024 ** 3)).toFixed(1)} GB`;
}

function formatUptime(sec?: number): string {
  if (!sec || sec < 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const CommandCentreView: React.FC<CommandCentreProps> = ({ micActive, onNavigate }) => {
  const [loading, setLoading] = useState(true);
  const [creds, setCreds] = useState<Record<string, CredStatusEntry>>({});
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatusSnap | null>(null);
  const [memorySnap, setMemorySnap] = useState<MemorySnap | null>(null);
  const [killSwitch, setKillSwitch] = useState<KillSwitchSnap | null>(null);
  const [sysDiag, setSysDiag] = useState<SystemDiag | null>(null);
  const [cameraCount, setCameraCount] = useState<number | null>(null);
  const [cameraActive, setCameraActive] = useState(false);

  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Live microphone test state
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);

  const stopMicTest = useCallback(() => {
    if (micRafRef.current !== null) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    void micCtxRef.current?.close().catch(() => {});
    micCtxRef.current = null;
    setMicTesting(false);
    setMicLevel(0);
  }, []);

  useEffect(() => () => stopMicTest(), [stopMicTest]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [credRes, voiceRes, memRes, ksRes, diagRes] = await Promise.all([
        fetch('/api/credentials').catch(() => null),
        fetch('/api/voice/status').catch(() => null),
        fetch('/api/v2/memory?limit=1').catch(() => null),
        fetch('/api/v2/pc/kill-switch').catch(() => null),
        fetch('/api/diagnostics/system').catch(() => null),
      ]);

      if (credRes?.ok) {
        const j = await credRes.json().catch(() => null);
        setCreds(j?.providers ?? {});
      }
      if (voiceRes?.ok) {
        const j = await voiceRes.json().catch(() => null);
        setVoiceStatus(j ?? null);
      }
      if (memRes?.ok) {
        const j = await memRes.json().catch(() => null);
        setMemorySnap({
          total: typeof j?.total === 'number' ? j.total : Array.isArray(j?.memories) ? j.memories.length : undefined,
          privateMode: Boolean(j?.privateMode),
        });
      }
      if (ksRes?.ok) {
        const j = await ksRes.json().catch(() => null);
        setKillSwitch(j?.state ?? j ?? null);
      }
      if (diagRes?.ok) {
        const j = await diagRes.json().catch(() => null);
        setSysDiag(j ?? null);
      }

      try {
        const vState = visionOrchestrator.getState();
        setCameraActive(vState.status === 'active' || Boolean(vState.primaryStream));
      } catch {
        setCameraActive(false);
      }

      if (navigator.mediaDevices?.enumerateDevices) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          setCameraCount(devices.filter((d) => d.kind === 'videoinput').length);
        } catch {
          setCameraCount(null);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleTestAi = async () => {
    setActionBusy('ai');
    setActionFeedback(null);
    try {
      const res = await fetch('/api/credentials/openrouter/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string; latencyMs?: number };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'OpenRouter verification failed.');
      }
      setActionFeedback({
        ok: true,
        text: `Nemotron / OpenRouter verified${json.latencyMs ? ` in ${Math.round(json.latencyMs)} ms` : ''}.`,
      });
      await loadOverview();
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'AI connection test failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleTestVoice = async () => {
    setActionBusy('voice');
    setActionFeedback(null);
    try {
      const res = await fetch('/api/voice/elevenlabs/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        tier?: string | null;
        latencyMs?: number;
      };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'ElevenLabs is not configured or unreachable.');
      }
      setActionFeedback({
        ok: true,
        text: `ElevenLabs verified${json.tier ? ` (${json.tier})` : ''}${json.latencyMs ? ` in ${Math.round(json.latencyMs)} ms` : ''}.`,
      });
      await loadOverview();
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Voice test failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleMicTest = async () => {
    if (micTesting) {
      stopMicTest();
      return;
    }
    setActionFeedback(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setActionFeedback({ ok: false, text: 'Microphone API is unavailable in this browser.' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      micCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      setMicTesting(true);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        setMicLevel(Math.min(100, Math.round((avg / 128) * 100)));
        micRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      stopMicTest();
      setActionFeedback({
        ok: false,
        text: err instanceof Error ? `Microphone denied: ${err.message}` : 'Unable to access microphone.',
      });
    }
  };

  const openRouterOk = Boolean(creds.openrouter?.configured);
  const elevenLabsOk = Boolean(creds.elevenlabs?.configured);
  const killSwitchEngaged = Boolean(killSwitch?.engaged);
  const overallState = openRouterOk && elevenLabsOk && !killSwitchEngaged
    ? { label: 'All core services configured', tone: 'text-emerald-400', dot: 'bg-emerald-400' }
    : openRouterOk
      ? { label: elevenLabsOk ? 'Active — PC kill switch engaged' : 'Partial — Voice API key required', tone: 'text-amber-300', dot: 'bg-amber-400' }
      : { label: 'Setup required — AI key missing', tone: 'text-[#EF4444]', dot: 'bg-[#EF4444]' };

  const activeIntegrationsCount = [openRouterOk, elevenLabsOk].filter(Boolean).length;

  return (
    <div className="space-y-8">
      {/* Header summary */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.068] pb-6">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
            Operational Overview
          </p>
          <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
            Command Centre
          </h2>
          <div className="mt-2 flex items-center gap-2 text-[13px]">
            <span className={`h-2 w-2 rounded-full ${overallState.dot}`} />
            <span className={overallState.tone}>{overallState.label}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-3.5 py-2 text-[12px] font-medium text-[#D4D4DC] transition hover:border-white/[0.16] hover:text-[#F2F2F5] disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Refresh Status
        </button>
      </div>

      {/* Primary KPI row (single elevation hairline) */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 border-b border-white/[0.068] pb-7 sm:grid-cols-2 lg:grid-cols-3">
        <StatusMetric
          icon={Brain}
          label="AI Intelligence"
          value={openRouterOk ? 'Connected' : 'Missing Key'}
          tone={openRouterOk ? 'emerald' : 'crimson'}
          detail="Nemotron 3.5 Super VL · OpenRouter"
          onClick={() => onNavigate('intelligence')}
        />
        <StatusMetric
          icon={Volume2}
          label="Voice Synthesis"
          value={elevenLabsOk ? 'Configured' : 'Needs Key'}
          tone={elevenLabsOk ? 'emerald' : 'amber'}
          detail={`ElevenLabs · ${voiceStatus?.elevenLabsVoiceId ? `ID ${voiceStatus.elevenLabsVoiceId.slice(0, 8)}…` : 'Voice ID pending'}`}
          onClick={() => onNavigate('voice', 'library')}
        />
        <StatusMetric
          icon={Camera}
          label="Camera & Spatial"
          value={cameraActive ? 'Streaming' : cameraCount === null ? 'Check browser' : cameraCount > 0 ? `${cameraCount} detected` : 'No camera'}
          tone={cameraActive ? 'emerald' : cameraCount && cameraCount > 0 ? 'neutral' : 'amber'}
          detail={micActive ? 'Microphone active' : 'Microphone idle'}
          onClick={() => onNavigate('vision')}
        />
        <StatusMetric
          icon={Database}
          label="Memory Store"
          value={memorySnap?.privateMode ? 'Private Mode' : typeof memorySnap?.total === 'number' ? `${memorySnap.total} records` : 'Local SQLite'}
          tone={memorySnap?.privateMode ? 'amber' : 'neutral'}
          detail={memorySnap?.privateMode ? 'Persistence paused' : 'Local-first storage'}
          onClick={() => onNavigate('memory')}
        />
        <StatusMetric
          icon={Terminal}
          label="PC Operator"
          value={killSwitchEngaged ? 'Halted' : 'Armed'}
          tone={killSwitchEngaged ? 'crimson' : 'neutral'}
          detail={killSwitchEngaged ? 'Emergency kill switch engaged' : 'Policy-gated execution'}
          onClick={() => onNavigate('pc')}
        />
        <StatusMetric
          icon={ShieldCheck}
          label="Active Integrations"
          value={`${activeIntegrationsCount} / 2`}
          tone={activeIntegrationsCount === 2 ? 'emerald' : activeIntegrationsCount === 1 ? 'amber' : 'crimson'}
          detail="OpenRouter + ElevenLabs only"
          onClick={() => onNavigate('security')}
        />
      </div>

      {/* System resource strip */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-medium text-[#D4D4DC]">System Resources</h3>
          <button
            type="button"
            onClick={() => onNavigate('diagnostics')}
            className="inline-flex items-center gap-1 text-[12px] text-[#8B8B96] transition hover:text-[#EF4444]"
          >
            Full diagnostics <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-white/[0.068] bg-[#0B0B0F] p-5 sm:grid-cols-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#8B8B96]">
              <Cpu className="h-3.5 w-3.5 text-[#DC2626]" /> Processor
            </div>
            <div className="mt-1.5 font-mono text-[16px] font-medium tabular-nums text-[#F2F2F5]">
              {sysDiag?.system?.cpuCores ? `${sysDiag.system.cpuCores} cores` : '—'}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-[#6E6E78]" title={sysDiag?.system?.cpuModel}>
              {sysDiag?.system?.cpuModel || 'Loading…'}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Memory</div>
            <div className="mt-1.5 font-mono text-[16px] font-medium tabular-nums text-[#F2F2F5]">
              {typeof sysDiag?.system?.memoryUsedPct === 'number' ? `${sysDiag.system.memoryUsedPct}%` : '—'}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-[#6E6E78]">
              {formatGb(sysDiag?.system?.memoryUsedBytes)} / {formatGb(sysDiag?.system?.memoryTotalBytes)}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Runtime</div>
            <div className="mt-1.5 font-mono text-[16px] font-medium tabular-nums text-[#F2F2F5]">
              {sysDiag?.app?.nodeVersion || '—'}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-[#6E6E78]">
              App v{sysDiag?.app?.version || '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Uptime</div>
            <div className="mt-1.5 font-mono text-[16px] font-medium tabular-nums text-[#F2F2F5]">
              {formatUptime(sysDiag?.app?.processUptimeSec)}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-[#6E6E78]">
              Host {formatUptime(sysDiag?.system?.uptimeSec)}
            </div>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="space-y-4">
        <h3 className="text-[13px] font-medium text-[#D4D4DC]">Quick Actions</h3>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => void handleTestAi()}
            disabled={actionBusy !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/12 px-4 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-[#DC2626]/20 disabled:opacity-50"
          >
            {actionBusy === 'ai' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Brain className="h-3.5 w-3.5 text-[#EF4444]" />}
            Test AI Connection
          </button>
          <button
            type="button"
            onClick={() => void handleTestVoice()}
            disabled={actionBusy !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-4 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.16] disabled:opacity-50"
          >
            {actionBusy === 'voice' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5 text-[#8B8B96]" />}
            Test Voice
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMicTest()}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-[12px] font-medium transition ${
              micTesting
                ? 'border-[#DC2626]/60 bg-[#DC2626]/18 text-[#F2F2F5]'
                : 'border-white/[0.09] bg-[#101016] text-[#E4E4EA] hover:border-white/[0.16]'
            }`}
          >
            {micTesting ? <MicOff className="h-3.5 w-3.5 text-[#EF4444]" /> : <Mic className="h-3.5 w-3.5 text-[#8B8B96]" />}
            {micTesting ? 'Stop Mic Test' : 'Test Microphone'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('vision')}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-4 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.16]"
          >
            <Camera className="h-3.5 w-3.5 text-[#8B8B96]" />
            Open Camera Preview
          </button>
          <button
            type="button"
            onClick={() => onNavigate('diagnostics')}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-4 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.16]"
          >
            <Activity className="h-3.5 w-3.5 text-[#8B8B96]" />
            Open Diagnostics
          </button>
        </div>

        {micTesting && (
          <div className="rounded-lg border border-white/[0.068] bg-[#0B0B0F] p-4">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#D4D4DC]">Live Microphone Input</span>
              <span className="font-mono tabular-nums text-[#8B8B96]">{micLevel}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-[#DC2626] transition-[width] duration-75"
                style={{ width: `${micLevel}%` }}
              />
            </div>
          </div>
        )}

        {actionFeedback && (
          <div
            className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-[12px] ${
              actionFeedback.ok
                ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-300'
                : 'border-[#DC2626]/35 bg-[#DC2626]/[0.08] text-red-300'
            }`}
          >
            {actionFeedback.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{actionFeedback.text}</span>
          </div>
        )}
      </div>

      {/* Honest provider architecture note */}
      <div className="border-t border-white/[0.068] pt-5 text-[12px] text-[#6E6E78]">
        Active architecture uses exactly two external integrations: OpenRouter for NVIDIA Nemotron 3.5 Super VL and ElevenLabs for speech synthesis. All camera frames, wake-word controls, and memory records remain local-first.
      </div>
    </div>
  );
};

interface StatusMetricProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  detail: string;
  tone: 'emerald' | 'amber' | 'crimson' | 'neutral';
  onClick: () => void;
}

const StatusMetric: React.FC<StatusMetricProps> = ({ icon: Icon, label, value, detail, tone, onClick }) => {
  const toneClass =
    tone === 'emerald'
      ? 'text-emerald-400'
      : tone === 'amber'
        ? 'text-amber-300'
        : tone === 'crimson'
          ? 'text-[#EF4444]'
          : 'text-[#F2F2F5]';
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col items-start text-left transition"
    >
      <div className="flex w-full items-center justify-between text-[11px] uppercase tracking-[0.09em] text-[#8B8B96]">
        <span className="inline-flex items-center gap-1.5">
          <Icon className="h-3.5 w-3.5 text-[#6E6E78] transition group-hover:text-[#EF4444]" />
          {label}
        </span>
        <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100 text-[#EF4444]" />
      </div>
      <div className={`mt-1.5 text-[20px] font-semibold tracking-[-0.02em] tabular-nums ${toneClass}`}>
        {value}
      </div>
      <div className="mt-0.5 text-[12px] text-[#6E6E78]">{detail}</div>
    </button>
  );
};
