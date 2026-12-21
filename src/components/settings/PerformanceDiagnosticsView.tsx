import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { JarvisSettings, ParticleQuality } from '../../types/jarvis';
import { clearCacheV2 } from '../../services/phase1Client';
import { AuditLogsView, LatencyProfilerView } from './Phase1SettingsViews';

interface PerformanceDiagnosticsViewProps {
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
}

interface DiagnosticsPayload {
  app?: { name: string; version: string; nodeVersion: string; processUptimeSec: number };
  system?: {
    platform: string;
    release: string;
    arch: string;
    cpuModel: string;
    cpuCores: number;
    loadAvg: number[];
    memoryTotalBytes: number;
    memoryFreeBytes: number;
    memoryUsedBytes: number;
    memoryUsedPct: number;
    processRssBytes: number;
    processHeapUsedBytes: number;
    uptimeSec: number;
  };
  gpu?: { gpuUsageAvailable: boolean; note: string };
  targetHardware?: { cpu: string; gpu: string; ram: string; os: string };
  cache?: { memoryEntries: number; sqliteEntries: number };
  previewCacheEntries?: number;
}

function fmtBytes(b?: number): string {
  if (!b || !Number.isFinite(b)) return '—';
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  return `${(b / 1024 ** 2).toFixed(0)} MB`;
}

function detectWebGlRenderer(): { renderer: string; vendor: string } {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return { renderer: 'WebGL unavailable', vendor: '—' };
    const ctx = gl as WebGLRenderingContext;
    const ext = ctx.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return { renderer: String(ctx.getParameter(ctx.RENDERER) || 'Generic WebGL'), vendor: String(ctx.getParameter(ctx.VENDOR) || '—') };
    return {
      renderer: String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) || 'Unknown'),
      vendor: String(ctx.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '—'),
    };
  } catch {
    return { renderer: 'Unavailable', vendor: '—' };
  }
}

export const PerformanceDiagnosticsView: React.FC<PerformanceDiagnosticsViewProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const [diag, setDiag] = useState<DiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [cleanNotice, setCleanNotice] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advTab, setAdvTab] = useState<'latency' | 'logs'>('latency');
  const [webgl, setWebgl] = useState<{ renderer: string; vendor: string }>({ renderer: 'Inspecting…', vendor: '—' });
  const [online, setOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/diagnostics/system');
      if (res.ok) setDiag(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    setWebgl(detectWebGlRenderer());
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [load]);

  const handleCleanup = async () => {
    setClearing(true);
    setCleanNotice(null);
    try {
      await clearCacheV2();
      await load();
      setCleanNotice('Response cache cleared and diagnostic counters refreshed.');
    } catch {
      setCleanNotice('Failed to clear cache.');
    } finally {
      setClearing(false);
    }
  };

  const QUALITY_OPTIONS: Array<{ key: ParticleQuality; label: string; desc: string }> = [
    { key: 'low', label: 'Battery', desc: 'Reduced particle count & lighter GPU load' },
    { key: 'balanced', label: 'Balanced', desc: 'Recommended for RTX 3050 laptop displays' },
    { key: 'high', label: 'High', desc: 'Sharper orbital detail & smooth transitions' },
    { key: 'ultra', label: 'Turbo', desc: 'Maximum density & glow fidelity' },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.068] pb-6">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
            Telemetry & Health
          </p>
          <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
            Performance & Diagnostics
          </h2>
          <p className="mt-1.5 max-w-2xl text-[13px] text-[#8B8B96]">
            Live server resource readings, WebGL renderer inspection, rendering quality profile, and collapsible latency diagnostics.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleCleanup()}
            disabled={clearing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101016] px-3.5 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18] disabled:opacity-50"
          >
            {clearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 text-[#8B8B96]" />}
            Clear Cache
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101016] px-3.5 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Refresh
          </button>
        </div>
      </div>

      {cleanNotice && (
        <div className="rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-4 py-2.5 text-[12px] text-[#D4D4DC]">
          {cleanNotice}
        </div>
      )}

      {/* Real system metrics */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 border-b border-white/[0.068] pb-7 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#8B8B96]">
            <Cpu className="h-3.5 w-3.5 text-[#DC2626]" /> CPU & Load
          </div>
          <div className="mt-1.5 font-mono text-[20px] font-semibold tabular-nums text-[#F2F2F5]">
            {diag?.system?.cpuCores ?? '—'} cores
          </div>
          <div className="mt-0.5 truncate text-[11px] text-[#6E6E78]" title={diag?.system?.cpuModel}>
            {diag?.system?.cpuModel || 'Loading…'}
          </div>
          {diag?.system?.loadAvg && (
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#8B8B96]">
              Load avg: {diag.system.loadAvg.join(' / ')}
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#8B8B96]">
            <HardDrive className="h-3.5 w-3.5 text-[#8B8B96]" /> System RAM
          </div>
          <div className="mt-1.5 font-mono text-[20px] font-semibold tabular-nums text-[#F2F2F5]">
            {typeof diag?.system?.memoryUsedPct === 'number' ? `${diag.system.memoryUsedPct}%` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6E6E78]">
            {fmtBytes(diag?.system?.memoryUsedBytes)} / {fmtBytes(diag?.system?.memoryTotalBytes)}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#8B8B96]">
            Node RSS: {fmtBytes(diag?.system?.processRssBytes)}
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Browser GPU Renderer</div>
          <div className="mt-1.5 text-[13px] font-medium text-[#F2F2F5] line-clamp-2">
            {webgl.renderer}
          </div>
          <div className="mt-1 text-[11px] text-[#6E6E78]">
            Live GPU % is not exposed by the browser sandbox.
          </div>
        </div>

        <div>
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#8B8B96]">
            <Wifi className="h-3.5 w-3.5 text-[#8B8B96]" /> Network & Cache
          </div>
          <div className={`mt-1.5 text-[20px] font-semibold ${online ? 'text-emerald-400' : 'text-[#EF4444]'}`}>
            {online ? 'Online' : 'Offline'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6E6E78]">
            Cache: {diag?.cache?.memoryEntries ?? 0} mem / {diag?.cache?.sqliteEntries ?? 0} disk
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#8B8B96]">
            Voice previews: {diag?.previewCacheEntries ?? 0}
          </div>
        </div>
      </div>

      {/* Rendering quality */}
      <div className="space-y-4 border-b border-white/[0.068] pb-7">
        <h3 className="text-[13px] font-medium text-[#D4D4DC]">Rendering & Sphere Performance Profile</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {QUALITY_OPTIONS.map((opt) => {
            const active = settings.particleQuality === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onUpdateSettings({ particleQuality: opt.key })}
                className={`rounded-xl border p-4 text-left transition ${
                  active
                    ? 'border-[#DC2626]/60 bg-[#DC2626]/[0.09]'
                    : 'border-white/[0.068] bg-[#0B0B0F] hover:border-white/[0.14]'
                }`}
              >
                <div className="text-[13px] font-medium text-[#F2F2F5]">{opt.label}</div>
                <div className="mt-1 text-[11px] leading-relaxed text-[#8B8B96]">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Target Hardware Profile */}
      <div className="rounded-xl border border-white/[0.068] bg-[#0B0B0F] p-5">
        <div className="text-[11px] font-medium uppercase tracking-wider text-[#8B8B96]">
          Target Hardware Reference Profile
        </div>
        <div className="mt-2 grid grid-cols-2 gap-4 text-[12px] sm:grid-cols-4">
          <div>
            <span className="text-[#6E6E78]">CPU</span>
            <div className="mt-0.5 text-[#E4E4EA]">{diag?.targetHardware?.cpu ?? 'AMD Ryzen 5 7535HS'}</div>
          </div>
          <div>
            <span className="text-[#6E6E78]">GPU</span>
            <div className="mt-0.5 text-[#E4E4EA]">{diag?.targetHardware?.gpu ?? 'NVIDIA RTX 3050 6GB'}</div>
          </div>
          <div>
            <span className="text-[#6E6E78]">Memory</span>
            <div className="mt-0.5 text-[#E4E4EA]">{diag?.targetHardware?.ram ?? '16 GB'}</div>
          </div>
          <div>
            <span className="text-[#6E6E78]">OS</span>
            <div className="mt-0.5 text-[#E4E4EA]">{diag?.targetHardware?.os ?? 'Windows 11'}</div>
          </div>
        </div>
        <p className="mt-3 text-[11px] text-[#6E6E78]">
          {diag?.gpu?.note ?? 'Live GPU utilization requires a native daemon; browser diagnostics show WebGL renderer metadata only.'}
        </p>
      </div>

      {/* Collapsible Advanced Diagnostics */}
      <div className="border-t border-white/[0.068] pt-5">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="text-[13px] font-medium text-[#D4D4DC]">
            Advanced Diagnostics (Latency Profiler & Logs)
          </span>
          {advancedOpen ? (
            <ChevronDown className="h-4 w-4 text-[#8B8B96]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[#8B8B96]" />
          )}
        </button>

        {advancedOpen && (
          <div className="mt-5 space-y-5">
            <div className="flex gap-2 border-b border-white/[0.068] pb-3">
              {([
                ['latency', 'Latency Profiler'],
                ['logs', 'System Logs'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAdvTab(key)}
                  className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                    advTab === key
                      ? 'bg-[#DC2626]/18 text-[#F2F2F5]'
                      : 'text-[#8B8B96] hover:text-[#D4D4DC]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {advTab === 'latency' ? <LatencyProfilerView /> : <AuditLogsView />}
          </div>
        )}
      </div>
    </div>
  );
};
