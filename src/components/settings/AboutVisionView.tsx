import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react';
import type { JarvisSettings } from '../../types/jarvis';

interface AboutVisionViewProps {
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onResetAll: () => void;
  onOpenSetupWizard: () => void;
}

interface SystemSummary {
  app?: { name: string; version: string; nodeVersion: string };
  system?: { platform: string; arch: string; cpuModel: string; cpuCores: number };
}

export const AboutVisionView: React.FC<AboutVisionViewProps> = ({
  settings,
  onUpdateSettings,
  onResetAll,
  onOpenSetupWizard,
}) => {
  const [info, setInfo] = useState<SystemSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/api/diagnostics/system')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setInfo(j))
      .catch(() => {});
  }, []);

  const handleExport = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/settings/export');
      if (!res.ok) throw new Error('Failed to export server settings.');
      const serverPayload = await res.json();
      const combined = {
        ...serverPayload,
        interfacePreferences: {
          accentColor: settings.accentColor,
          interfaceDensity: settings.interfaceDensity,
          reducedMotion: settings.reducedMotion,
          chimeEnabled: settings.chimeEnabled,
          showClockOnHome: settings.showClockOnHome,
          clockFormat: settings.clockFormat,
          clockShowSeconds: settings.clockShowSeconds,
          clockShowDate: settings.clockShowDate,
          particleQuality: settings.particleQuality,
          sphereSize: settings.sphereSize,
          animationSpeed: settings.animationSpeed,
          sphereBrightness: settings.sphereBrightness,
          sphereOpacity: settings.sphereOpacity,
          sphereEnergyPulse: settings.sphereEnergyPulse,
          sphereColorMode: settings.sphereColorMode,
          sphereCustomPalette: settings.sphereCustomPalette,
          autoFadeHomeReply: settings.autoFadeHomeReply,
        },
      };
      const blob = new Blob([JSON.stringify(combined, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vision-config-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ ok: true, text: 'Exported non-secret configuration JSON. API keys are never included.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Export failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as {
        voiceSettings?: Record<string, unknown>;
        interfacePreferences?: Partial<JarvisSettings>;
      };
      if (parsed.voiceSettings && typeof parsed.voiceSettings === 'object') {
        const res = await fetch('/api/v2/voice/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.voiceSettings),
        });
        if (!res.ok) throw new Error('Failed to import voice and personality settings.');
      }
      if (parsed.interfacePreferences && typeof parsed.interfacePreferences === 'object') {
        const safePatch: Partial<JarvisSettings> = {};
        const src = parsed.interfacePreferences;
        if (src.interfaceDensity === 'comfortable' || src.interfaceDensity === 'compact') {
          safePatch.interfaceDensity = src.interfaceDensity;
        }
        if (typeof src.reducedMotion === 'boolean') safePatch.reducedMotion = src.reducedMotion;
        if (typeof src.chimeEnabled === 'boolean') safePatch.chimeEnabled = src.chimeEnabled;
        if (typeof src.showClockOnHome === 'boolean') safePatch.showClockOnHome = src.showClockOnHome;
        if (src.clockFormat === '12h' || src.clockFormat === '24h') safePatch.clockFormat = src.clockFormat;
        if (typeof src.clockShowSeconds === 'boolean') safePatch.clockShowSeconds = src.clockShowSeconds;
        if (typeof src.clockShowDate === 'boolean') safePatch.clockShowDate = src.clockShowDate;
        if (typeof src.sphereSize === 'number') safePatch.sphereSize = src.sphereSize;
        if (typeof src.animationSpeed === 'number') safePatch.animationSpeed = src.animationSpeed;
        if (typeof src.sphereBrightness === 'number') safePatch.sphereBrightness = src.sphereBrightness;
        if (typeof src.sphereOpacity === 'number') safePatch.sphereOpacity = src.sphereOpacity;
        if (typeof src.sphereEnergyPulse === 'number') safePatch.sphereEnergyPulse = src.sphereEnergyPulse;
        if (typeof src.autoFadeHomeReply === 'boolean') safePatch.autoFadeHomeReply = src.autoFadeHomeReply;
        if (typeof src.accentColor === 'string') safePatch.accentColor = src.accentColor;
        onUpdateSettings(safePatch);
      }
      setNotice({ ok: true, text: 'Imported safe configuration settings successfully.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Invalid configuration JSON file.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-white/[0.068] pb-6">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
          System Identity
        </p>
        <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
          About VISION
        </h2>
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-[#8B8B96]">
          Unified multimodal assistant combining a single central NVIDIA Nemotron 3.5 Super VL model, ElevenLabs speech synthesis, local SQLite memory, and MediaPipe spatial vision.
        </p>
      </div>

      {/* Build summary */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 border-b border-white/[0.068] pb-7 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Version</div>
          <div className="mt-1 font-mono text-[16px] font-medium tabular-nums text-[#F2F2F5]">
            v{info?.app?.version || '1.0.0'}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Runtime</div>
          <div className="mt-1 font-mono text-[16px] font-medium tabular-nums text-[#F2F2F5]">
            Node {info?.app?.nodeVersion || '—'}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Platform</div>
          <div className="mt-1 font-mono text-[16px] font-medium text-[#F2F2F5]">
            {info?.system ? `${info.system.platform} · ${info.system.arch}` : '—'}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Update Status</div>
          <div className="mt-1 text-[13px] text-[#D4D4DC]">Manual updates only</div>
          <div className="text-[11px] text-[#6E6E78]">No auto-updater channel configured</div>
        </div>
      </div>

      {/* Configuration Portability */}
      <div className="space-y-4">
        <h3 className="text-[13px] font-medium text-[#D4D4DC]">Configuration Backup</h3>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-4 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18] disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5 text-[#EF4444]" />}
            Export Config (JSON)
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-4 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-[#8B8B96]" />
            Import Config
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={onOpenSetupWizard}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-4 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18]"
          >
            Run Setup Wizard
          </button>
        </div>
        <p className="text-[12px] text-[#6E6E78]">
          Exports include voice tuning, personality traits, sphere customization, and interface preferences. API keys are strictly excluded.
        </p>

        {notice && (
          <div
            className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-[12px] ${
              notice.ok
                ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-300'
                : 'border-[#DC2626]/35 bg-[#DC2626]/[0.08] text-red-300'
            }`}
          >
            {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
            <span>{notice.text}</span>
          </div>
        )}
      </div>

      {/* Credits & Licences */}
      <div className="space-y-3 border-t border-white/[0.068] pt-6">
        <h3 className="text-[13px] font-medium text-[#D4D4DC]">Credits & Open-Source Components</h3>
        <div className="divide-y divide-white/[0.055] text-[12px]">
          {[
            ['NVIDIA Nemotron 3.5 Super VL', 'Central LLM & multimodal intelligence via OpenRouter'],
            ['ElevenLabs', 'Exclusive text-to-speech synthesis and voice library'],
            ['Three.js', 'WebGL atomic particle sphere rendering (MIT Licence)'],
            ['MediaPipe Tasks Vision', 'Client-side hand, face, and pose tracking (Apache-2.0)'],
            ['React, Vite & Tailwind CSS', 'Frontend application stack (MIT Licence)'],
            ['Express & better-sqlite3', 'Local backend API and persistent store (MIT Licence)'],
            ['Lucide Icons', 'Interface iconography (ISC Licence)'],
          ].map(([name, desc]) => (
            <div key={name} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
              <span className="font-medium text-[#E4E4EA]">{name}</span>
              <span className="text-[#6E6E78]">{desc}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Reset defaults */}
      <div className="border-t border-white/[0.068] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-[13px] font-medium text-[#F2F2F5]">Reset Defaults</h3>
            <p className="mt-0.5 text-[12px] text-[#8B8B96]">
              Restores appearance, sphere, and interface preferences to factory defaults. Vault API keys stay intact.
            </p>
          </div>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/[0.08] px-3.5 py-2 text-[12px] font-medium text-red-300 transition hover:bg-[#DC2626]/18"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetAll();
                  setConfirmReset(false);
                  setNotice({ ok: true, text: 'Interface settings restored to defaults.' });
                }}
                className="rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#EF4444]"
              >
                Confirm Reset
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
