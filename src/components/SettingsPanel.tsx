import React, { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type {
  EmotionKey,
  GestureBinding,
  JarvisSettings,
  SphereState,
} from '../types/jarvis';
import { SphereAppearanceStudio } from './SphereAppearanceStudio';
import {
  AuditLogsView,
  BrainsRoutingView,
  KeysVaultView,
  LatencyProfilerView,
  PerformanceModeView,
} from './settings/Phase1SettingsViews';
import { VoicePhase2Panel } from './settings/VoicePhase2Panel';
import { MemorySyncPanel } from './settings/MemorySyncPanel';
import { PcControlPanel } from './settings/PcControlPanel';
import { ApiSecretsPanel } from './settings/ApiSecretsPanel';
import { Phase5ConnectionsPanel } from './settings/Phase5ConnectionsPanel';
import { WorkflowsPanel } from './settings/WorkflowsPanel';
import { Phase6VisionPanel } from './settings/Phase6VisionPanel';

interface SettingsPanelProps {
  settings: JarvisSettings;
  emotion: EmotionKey;
  sphereState: SphereState;
  gestures: GestureBinding[];
  micActive: boolean;
  micPrivacyInfo?: MicPrivacyInfo;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onToggleMasterMic?: () => void;
  onToggleGesture: (id: string) => void;
  onDisableMic: () => void;
  onEnterFloatingMode: () => void;
  onResetAll: () => void;
  onOpenSetupWizard: () => void;
  onCredentialsChanged?: () => void;
  onRunSphereCommand?: (prompt: string) => string | null;
  initialTab?: SettingsTab;
}

// Preserved union type so existing callers compile cleanly
export type SettingsTab =
  | 'brains'
  | 'vault'
  | 'studio'
  | 'performance'
  | 'latency'
  | 'logs'
  | 'general'
  | 'appearance'
  | 'animation'
  | 'vision'
  | 'voice'
  | 'voice-intel'
  | 'emotions'
  | 'privacy'
  | 'models'
  | 'integrations'
  | 'database'
  | 'security'
  | 'connections'
  | 'workflows'
  | 'api-secrets'
  | 'camera-vision';

type ActivePhase1Tab =
  | 'brains'
  | 'memory'
  | 'voice'
  | 'camera-vision'
  | 'connections'
  | 'workflows'
  | 'api-secrets'
  | 'pc'
  | 'vault'
  | 'studio'
  | 'performance'
  | 'latency'
  | 'logs';

const TABS: Array<{ key: ActivePhase1Tab; label: string }> = [
  { key: 'brains', label: 'Brains & routing' },
  { key: 'camera-vision', label: 'Camera & gestures' },
  { key: 'connections', label: 'Google & accounts' },
  { key: 'workflows', label: 'Workflows' },
  { key: 'api-secrets', label: 'API keys & secrets' },
  { key: 'memory', label: 'Memory & sync' },
  { key: 'voice', label: 'Voice & DSP' },
  { key: 'pc', label: 'PC control & audit' },
  { key: 'vault', label: 'Keys & vault' },
  { key: 'studio', label: 'Sphere appearance' },
  { key: 'performance', label: 'Performance mode' },
  { key: 'latency', label: 'Latency panel' },
  { key: 'logs', label: 'Logs' },
];

function mapInitialTab(initial?: SettingsTab): ActivePhase1Tab {
  if (!initial) return 'brains';
  if (initial === 'vision' || initial === 'camera-vision') return 'camera-vision';
  if (initial === 'connections') return 'connections';
  if (initial === 'workflows') return 'workflows';
  if (initial === 'api-secrets' || initial === 'integrations') return 'api-secrets';
  if (initial === 'database' || initial === 'privacy') return 'memory';
  if (initial === 'voice' || initial === 'voice-intel') return 'voice';
  if (initial === 'security') return 'pc';
  if (initial === 'vault') return 'vault';
  if (initial === 'studio' || initial === 'appearance' || initial === 'animation') return 'studio';
  if (initial === 'performance') return 'performance';
  if (initial === 'latency') return 'latency';
  if (initial === 'logs') return 'logs';
  return 'brains';
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  emotion,
  sphereState,
  onUpdateSettings,
  onResetAll,
  onOpenSetupWizard,
  onCredentialsChanged,
  onRunSphereCommand,
  initialTab,
}) => {
  const [tab, setTab] = useState<ActivePhase1Tab>(() => mapInitialTab(initialTab));
  const [colorInput, setColorInput] = useState('');
  const [colorNote, setColorNote] = useState<string | null>(null);

  const activeLabel = useMemo(
    () => TABS.find((t) => t.key === tab)?.label ?? 'Brains & routing',
    [tab],
  );

  const handleApplyColor = (e: React.FormEvent) => {
    e.preventDefault();
    const q = colorInput.trim();
    if (!q || !onRunSphereCommand) return;
    const msg = onRunSphereCommand(`color ${q}`);
    setColorNote(msg ?? `Requested sphere color shift to "${q}".`);
    setColorInput('');
  };

  return (
    <div className="flex h-full flex-col bg-[#050507] text-[#F2F2F5]">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] px-6 py-4 md:px-8">
        <div>
          <h1 className="text-[18px] font-medium tracking-tight text-[#F2F2F5]">Settings</h1>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">{activeLabel}</p>
        </div>
        <button
          type="button"
          onClick={onResetAll}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:bg-white/[0.07] hover:text-[#F2F2F5]"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/[0.06] px-4 py-3 md:w-56 md:flex-col md:border-r md:border-b-0 md:px-3 md:py-4"
        >
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`shrink-0 rounded-lg px-3.5 py-2 text-left text-[13px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#12121A] text-[#F2F2F5]'
                    : 'text-[#8B8B96] hover:bg-white/[0.03] hover:text-[#D4D4DC]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </nav>

        <section className="min-h-0 flex-1 overflow-y-auto px-6 py-6 md:px-8">
          <div className="mx-auto max-w-4xl">
            {tab === 'brains' && <BrainsRoutingView />}
            {tab === 'camera-vision' && <Phase6VisionPanel />}
            {tab === 'connections' && <Phase5ConnectionsPanel />}
            {tab === 'workflows' && <WorkflowsPanel />}
            {tab === 'api-secrets' && (
              <ApiSecretsPanel onCredentialsChanged={onCredentialsChanged} />
            )}
            {tab === 'memory' && <MemorySyncPanel />}
            {tab === 'voice' && <VoicePhase2Panel />}
            {tab === 'pc' && <PcControlPanel />}
            {tab === 'vault' && (
              <KeysVaultView
                onOpenSetupWizard={onOpenSetupWizard}
                onCredentialsChanged={onCredentialsChanged}
              />
            )}
            {tab === 'studio' && (
              <div className="space-y-6">
                <form
                  onSubmit={handleApplyColor}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4"
                >
                  <input
                    type="text"
                    value={colorInput}
                    onChange={(e) => setColorInput(e.target.value)}
                    placeholder="CSS color name, hex, rgb, or gradient (e.g. crimson, #DC143C, teal to violet)"
                    className="min-w-[240px] flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[var(--jarvis-accent)] px-3.5 py-2 text-[12px] font-medium text-white hover:opacity-90"
                  >
                    Apply Color
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const msg = onRunSphereCommand?.('reset to original obsidian violet');
                      setColorNote(msg ?? 'Sphere appearance reset to default.');
                    }}
                    className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12px] text-[#D4D4DC] hover:bg-white/[0.08]"
                  >
                    Reset
                  </button>
                  {colorNote && (
                    <p className="w-full text-[11px] text-[#A1A1AA]">{colorNote}</p>
                  )}
                </form>

                <SphereAppearanceStudio
                  settings={settings}
                  liveEmotion={emotion}
                  sphereState={sphereState}
                  onUpdateSettings={onUpdateSettings}
                  onRunSphereCommand={onRunSphereCommand}
                />
              </div>
            )}
            {tab === 'performance' && (
              <PerformanceModeView settings={settings} onUpdateSettings={onUpdateSettings} />
            )}
            {tab === 'latency' && <LatencyProfilerView />}
            {tab === 'logs' && <AuditLogsView />}
          </div>
        </section>
      </div>
    </div>
  );
};
