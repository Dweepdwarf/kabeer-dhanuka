import React, { useRef, useState } from 'react';
import { Minimize2, RotateCcw, Sparkles } from 'lucide-react';
import {
  EMOTION_LIST,
  EMOTION_PROFILES,
  EXPRESSIVE_EMOTIONS,
  getEmotionProfile,
  PRIMARY_EMOTIONS,
} from '../controllers/EmotionController';
import { DESKTOP_ARCHITECTURE_BLUEPRINT } from '../data/seedData';
import { ACCENT_COLORS } from '../services/spherePalette';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type {
  EmotionKey,
  GestureBinding,
  JarvisSettings,
  ParticleQuality,
  SphereState,
} from '../types/jarvis';
import { ApiIntegrationsSettings } from './ApiIntegrationsSettings';
import { DatabaseSettingsSection } from './DatabaseSettingsSection';
import { HandGestureSettings } from './HandGestureSettings';
import { clearSavedFloatingPosition } from './MouseController';
import { SecuritySettingsSection } from './SecuritySettingsSection';
import { ModelIntelligenceSection } from './settings/ModelIntelligenceSection';
import { AtomicSphere } from './sphere/AtomicSphere';
import { SphereAppearanceStudio } from './SphereAppearanceStudio';
import { VisionSettingsSection } from './vision/VisionSettingsSection';
import { VoiceSettingsSection } from './VoiceSettingsSection';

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

export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'studio'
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
  | 'performance';

const TABS: Array<{ key: SettingsTab; label: string }> = [
  { key: 'general', label: 'General' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'studio', label: 'Sphere Appearance Studio' },
  { key: 'animation', label: 'Animation' },
  { key: 'vision', label: 'Vision & Camera' },
  { key: 'voice', label: 'Voice' },
  { key: 'voice-intel', label: 'Voice Intelligence' },
  { key: 'emotions', label: 'Emotional Intelligence' },
  { key: 'privacy', label: 'Privacy' },
  { key: 'models', label: 'Model Intelligence' },
  { key: 'integrations', label: 'AI Connections' },
  { key: 'database', label: 'Database' },
  { key: 'security', label: 'Security' },
  { key: 'performance', label: 'Performance' },
];

const QUALITY_OPTIONS: Array<{ key: ParticleQuality; label: string; note: string }> = [
  { key: 'low', label: 'Eco', note: '1,280 particles · Lightest GPU draw' },
  { key: 'balanced', label: 'Balanced', note: '2,320 particles · Smooth battery use' },
  { key: 'high', label: 'High', note: '3,720 particles · Tuned for RTX 3050' },
  { key: 'ultra', label: 'Ultra', note: '5,360 particles · Maximum atomic detail' },
];

const ToggleRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}> = ({ title, description, checked, onToggle }) => (
  <div className="flex items-center justify-between gap-6 py-4">
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-[#F2F2F5]">{title}</div>
      <p className="mt-0.5 text-[12px] text-[#8B8B96]">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-[var(--jarvis-accent)]' : 'bg-white/[0.12]'
      }`}
    >
      <span
        className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  emotion,
  sphereState,
  gestures,
  micActive,
  micPrivacyInfo,
  onUpdateSettings,
  onToggleMasterMic,
  onToggleGesture,
  onDisableMic,
  onEnterFloatingMode,
  onResetAll,
  onOpenSetupWizard,
  onCredentialsChanged,
  onRunSphereCommand,
  initialTab,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab ?? 'studio');
  const [previewEmotion, setPreviewEmotion] = useState<EmotionKey>(emotion);
  const [resetNote, setResetNote] = useState<string | null>(null);
  const previewCardRef = useRef<HTMLDivElement | null>(null);

  const appearance = settings.sphereAppearance;
  const currentEmo = getEmotionProfile(emotion);
  const previewEmo = getEmotionProfile(previewEmotion);

  const updateAppearance = (patch: Partial<typeof appearance>) => {
    onUpdateSettings({
      sphereAppearance: {
        ...appearance,
        ...patch,
      },
    });
  };

  const handleSelectPreview = (next: EmotionKey, scrollToCard = false) => {
    setPreviewEmotion(next);
    if (scrollToCard) {
      previewCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleResetPosition = () => {
    clearSavedFloatingPosition();
    setResetNote('Floating sphere position reset to default corner.');
    window.setTimeout(() => setResetNote(null), 2800);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[1140px]">
        <header className="border-b border-white/[0.06] pb-6">
          <h1 className="text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
            Settings Centre
          </h1>
          <p className="mt-1.5 text-[14px] text-[#8B8B96]">
            Preferences persist locally in browser state. OpenRouter remains the sole cloud AI gateway; API keys stay encrypted server-side.
          </p>
        </header>

        {/* Clean scrollable horizontal 10-section nav */}
        <nav
          aria-label="Settings sections"
          className="mt-6 flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.05] bg-[#0B0B0F] p-1"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1A1A26] text-[#F2F2F5]'
                    : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="mt-8 pb-12">
          {/* 1. GENERAL */}
          {activeTab === 'general' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-2 divide-y divide-white/[0.06]">
                <ToggleRow
                  title="Auto-fade home holographic reply"
                  description="Fades the transparent response beside the sphere after you finish reading; full history remains in Conversations."
                  checked={settings.autoFadeHomeReply}
                  onToggle={() =>
                    onUpdateSettings({ autoFadeHomeReply: !settings.autoFadeHomeReply })
                  }
                />
                <ToggleRow
                  title="Collapse sidebar by default"
                  description="Keeps the desktop navigation rail compact (64px icon mode) for maximum sphere breathing room."
                  checked={Boolean(settings.sidebarCollapsed)}
                  onToggle={() =>
                    onUpdateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })
                  }
                />
                <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-[#F2F2F5]">Interface density</div>
                    <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                      Adjust spacing across panels and settings controls.
                    </p>
                  </div>
                  <div className="flex gap-1 rounded-lg border border-white/[0.08] bg-[#050507] p-0.5 text-[12px]">
                    {(['comfortable', 'compact'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onUpdateSettings({ interfaceDensity: d })}
                        className={`rounded-md px-3 py-1 capitalize transition-colors ${
                          settings.interfaceDensity === d
                            ? 'bg-[#1B1B26] text-[#F2F2F5]'
                            : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Mouse & Floating controls preserved */}
              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-5 space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                      Compact floating mode (in-app simulation)
                    </h2>
                    <p className="mt-1 text-[12px] text-[#8B8B96]">
                      Preview the frameless draggable purple sphere. Double-click to return.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onEnterFloatingMode}
                    className="inline-flex items-center gap-2 self-start rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white whitespace-nowrap shrink-0"
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    Preview floating sphere
                  </button>
                </div>

                <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                  <ToggleRow
                    title="Follow mouse movement"
                    description="Subtle parallax tilt lets the sphere respond smoothly to cursor position."
                    checked={settings.cursorFollowEnabled}
                    onToggle={() =>
                      onUpdateSettings({ cursorFollowEnabled: !settings.cursorFollowEnabled })
                    }
                  />
                  <ToggleRow
                    title="Lock sphere position"
                    description="Prevents accidental dragging while in compact floating mode."
                    checked={settings.sphereLocked}
                    onToggle={() =>
                      onUpdateSettings({ sphereLocked: !settings.sphereLocked })
                    }
                  />
                  <ToggleRow
                    title="Remember last position"
                    description="Saves floating coordinates locally between sessions."
                    checked={settings.rememberPosition}
                    onToggle={() =>
                      onUpdateSettings({ rememberPosition: !settings.rememberPosition })
                    }
                  />
                </div>

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 border-t border-white/[0.06] pt-4">
                  <label className="block">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-[#A1A1AA]">Mouse sensitivity</span>
                      <span className="font-mono text-[#F2F2F5] tabular-nums">
                        {settings.mouseSensitivity.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={2.0}
                      step={0.05}
                      value={settings.mouseSensitivity}
                      onChange={(e) =>
                        onUpdateSettings({ mouseSensitivity: parseFloat(e.target.value) })
                      }
                      className="mt-3 w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-[#A1A1AA]">Compact sphere diameter</span>
                      <span className="font-mono text-[#F2F2F5] tabular-nums">
                        {settings.floatingCompactSize} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={116}
                      max={210}
                      step={4}
                      value={settings.floatingCompactSize}
                      onChange={(e) =>
                        onUpdateSettings({
                          floatingCompactSize: parseInt(e.target.value, 10),
                        })
                      }
                      className="mt-3 w-full"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-between border-t border-white/[0.06] pt-4">
                  <span className="text-[12px] text-[#5C5C66]">
                    {resetNote ?? 'Restore the compact sphere to its default lower-right anchor.'}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetPosition}
                    className="inline-flex items-center gap-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset position
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6">
                <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                  Planned Windows 11 desktop wrapper architecture
                </h3>
                <p className="mt-1 text-[12px] text-[#8B8B96]">
                  A browser tab cannot float above Chrome or other Windows apps. A native Tauri or Electron host is required for system-wide overlay windows.
                </p>
                <div className="mt-4 divide-y divide-white/[0.06] border-t border-white/[0.06]">
                  {DESKTOP_ARCHITECTURE_BLUEPRINT.map((row) => (
                    <div
                      key={row.layer}
                      className="py-3.5 grid grid-cols-1 gap-1 sm:grid-cols-[220px_1fr] sm:gap-4"
                    >
                      <div>
                        <div className="text-[13px] font-medium text-[#F2F2F5]">{row.layer}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--jarvis-accent-soft)]">
                          {row.tech}
                        </div>
                      </div>
                      <p className="text-[12px] leading-relaxed text-[#8B8B96]">
                        {row.responsibility}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 2. APPEARANCE */}
          {activeTab === 'appearance' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_300px]">
              <div className="space-y-6">
                <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[14px] font-medium text-[#F2F2F5]">Interface theme &amp; accent</h2>
                      <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                        Matte obsidian chrome with controlled silver typography and customizable accent highlights.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('studio')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141C] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-[var(--jarvis-accent)]/60"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--jarvis-accent-soft)]" />
                      Open Sphere Studio
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {ACCENT_COLORS.map((acc) => {
                      const selected =
                        (settings.accentColor ?? '#7C3AED').toLowerCase() === acc.hex.toLowerCase();
                      return (
                        <button
                          key={acc.key}
                          type="button"
                          onClick={() => onUpdateSettings({ accentColor: acc.hex })}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] transition-colors ${
                            selected
                              ? 'border-white/[0.28] bg-white/[0.08] text-[#F2F2F5]'
                              : 'border-white/[0.06] text-[#8B8B96] hover:border-white/[0.14]'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: acc.hex }}
                          />
                          {acc.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
                  <h2 className="text-[14px] font-medium text-[#F2F2F5]">Sphere presence &amp; luminance</h2>

                  <label className="block">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#A1A1AA]">Sphere size</span>
                      <span className="font-mono text-[#F2F2F5] tabular-nums">
                        {Math.round(settings.sphereSize * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.72}
                      max={1.28}
                      step={0.02}
                      value={settings.sphereSize}
                      onChange={(e) =>
                        onUpdateSettings({ sphereSize: parseFloat(e.target.value) })
                      }
                      className="mt-2.5 w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#A1A1AA]">Luminous brightness</span>
                      <span className="font-mono text-[#F2F2F5] tabular-nums">
                        {Math.round(settings.sphereBrightness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.55}
                      max={1.35}
                      step={0.05}
                      value={settings.sphereBrightness}
                      onChange={(e) =>
                        onUpdateSettings({ sphereBrightness: parseFloat(e.target.value) })
                      }
                      className="mt-2.5 w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#A1A1AA]">Opacity</span>
                      <span className="font-mono text-[#F2F2F5] tabular-nums">
                        {Math.round((settings.sphereOpacity ?? 1) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.45}
                      max={1.0}
                      step={0.05}
                      value={settings.sphereOpacity ?? 1}
                      onChange={(e) =>
                        onUpdateSettings({ sphereOpacity: parseFloat(e.target.value) })
                      }
                      className="mt-2.5 w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#A1A1AA]">Energy pulse</span>
                      <span className="font-mono text-[#F2F2F5] tabular-nums">
                        {(settings.sphereEnergyPulse ?? 1).toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1.8}
                      step={0.05}
                      value={settings.sphereEnergyPulse ?? 1}
                      onChange={(e) =>
                        onUpdateSettings({ sphereEnergyPulse: parseFloat(e.target.value) })
                      }
                      className="mt-2.5 w-full"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-col items-center rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 h-fit">
                <div className="w-full aspect-square max-w-[260px]">
                  <AtomicSphere
                    emotion={emotion}
                    state={sphereState}
                    sizeMultiplier={settings.sphereSize}
                    animationSpeed={settings.animationSpeed}
                    brightness={settings.sphereBrightness}
                    sphereOpacity={settings.sphereOpacity}
                    energyPulse={settings.sphereEnergyPulse}
                    colorMode={settings.sphereColorMode}
                    customPalette={settings.sphereCustomPalette}
                    appearance={appearance}
                    performanceMode={appearance.performanceMode}
                    particleQuality={settings.particleQuality}
                    reducedMotion={settings.reducedMotion}
                    cursorFollow={settings.cursorFollowEnabled}
                    mouseSensitivity={settings.mouseSensitivity}
                    variant="preview"
                  />
                </div>
                <div className="mt-2 text-center">
                  <div className="text-[13px] font-medium text-[#F2F2F5]">
                    {appearance.activePaletteName}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#5C5C66]">
                    {currentEmo.label} · {settings.particleQuality} density
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. SPHERE APPEARANCE STUDIO */}
          {activeTab === 'studio' && (
            <SphereAppearanceStudio
              settings={settings}
              liveEmotion={emotion}
              sphereState={sphereState}
              onUpdateSettings={onUpdateSettings}
              onRunSphereCommand={onRunSphereCommand}
            />
          )}

          {/* 4. ANIMATION */}
          {activeTab === 'animation' && (
            <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-6">
              <div>
                <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                  Global sphere animation &amp; dynamics
                </h2>
                <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                  Shapes orbital cadence, breathing amplitude, wave strength, glow falloff, and colour transition smoothness.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <label className="block">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#A1A1AA]">Global animation speed</span>
                    <span className="font-mono text-[#F2F2F5]">{settings.animationSpeed.toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    min={0.35}
                    max={1.85}
                    step={0.05}
                    value={settings.animationSpeed}
                    onChange={(e) =>
                      onUpdateSettings({ animationSpeed: parseFloat(e.target.value) })
                    }
                    className="mt-2.5 w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#A1A1AA]">Animation intensity</span>
                    <span className="font-mono text-[#F2F2F5]">
                      {appearance.animationIntensity.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.8}
                    step={0.05}
                    value={appearance.animationIntensity}
                    onChange={(e) =>
                      updateAppearance({ animationIntensity: parseFloat(e.target.value) })
                    }
                    className="mt-2.5 w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#A1A1AA]">Particle density</span>
                    <span className="font-mono text-[#F2F2F5]">
                      {Math.round(appearance.particleDensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={1.0}
                    step={0.05}
                    value={appearance.particleDensity}
                    onChange={(e) =>
                      updateAppearance({ particleDensity: parseFloat(e.target.value) })
                    }
                    className="mt-2.5 w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#A1A1AA]">Orbital speed</span>
                    <span className="font-mono text-[#F2F2F5]">
                      {appearance.orbitalSpeed.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={2.2}
                    step={0.05}
                    value={appearance.orbitalSpeed}
                    onChange={(e) =>
                      updateAppearance({ orbitalSpeed: parseFloat(e.target.value) })
                    }
                    className="mt-2.5 w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#A1A1AA]">Glow intensity</span>
                    <span className="font-mono text-[#F2F2F5]">
                      {appearance.glowIntensity.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={1.8}
                    step={0.05}
                    value={appearance.glowIntensity}
                    onChange={(e) =>
                      updateAppearance({ glowIntensity: parseFloat(e.target.value) })
                    }
                    className="mt-2.5 w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#A1A1AA]">Transition speed</span>
                    <span className="font-mono text-[#F2F2F5]">
                      {appearance.transitionSpeed.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.35}
                    max={2.2}
                    step={0.05}
                    value={appearance.transitionSpeed}
                    onChange={(e) =>
                      updateAppearance({ transitionSpeed: parseFloat(e.target.value) })
                    }
                    className="mt-2.5 w-full"
                  />
                </label>
              </div>

              <div className="border-t border-white/[0.06] pt-2">
                <ToggleRow
                  title="Reduced motion"
                  description="Softens particle swirl speed, wave pulses, and orbital cadence for calm viewing."
                  checked={settings.reducedMotion}
                  onToggle={() =>
                    onUpdateSettings({ reducedMotion: !settings.reducedMotion })
                  }
                />
              </div>
            </div>
          )}

          {/* VISION & CAMERA */}
          {activeTab === 'vision' && <VisionSettingsSection />}

          {/* 5. VOICE */}
          {activeTab === 'voice' && (
            <VoiceSettingsSection
              settings={settings}
              currentEmotion={emotion}
              micActive={micActive}
              micPrivacyInfo={micPrivacyInfo}
              onUpdateSettings={onUpdateSettings}
              onToggleMasterMic={onToggleMasterMic}
              onDisableMic={onDisableMic}
              onOpenEmotionSettings={() => setActiveTab('emotions')}
              onOpenIntegrations={() => setActiveTab('integrations')}
            />
          )}

          {/* 6. VOICE INTELLIGENCE */}
          {activeTab === 'voice-intel' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-5 space-y-4">
                <div>
                  <h2 className="text-[14px] font-medium text-[#F2F2F5]">Voice Intelligence status</h2>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    Clear separation between browser speech-to-text transcription and acoustic speech-emotion recognition.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 border-t border-white/[0.06] pt-4 text-[12px]">
                  <div className="rounded-xl border border-white/[0.06] bg-[#07070B] p-4">
                    <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">Speech-to-Text</div>
                    <div className="mt-1.5 text-[#F2F2F5] font-medium">Web Speech API</div>
                    <p className="mt-1 text-[11px] text-[#8B8B96]">
                      Runs in browser when you start voice mode; mic closes immediately when stopped.
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#07070B] p-4">
                    <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">Emotion Inference</div>
                    <div className="mt-1.5 text-[#F2F2F5] font-medium">Transcript sentiment</div>
                    <p className="mt-1 text-[11px] text-[#8B8B96]">
                      Inferred from spoken words only. True acoustic vocal-prosody detection is not implemented in-browser.
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#07070B] p-4">
                    <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">Speech Output</div>
                    <div className="mt-1.5 text-[#F2F2F5] font-medium">
                      {settings.voiceOutputProvider === 'elevenlabs'
                        ? 'ElevenLabs (with fallback)'
                        : settings.voiceOutputProvider === 'browser'
                          ? 'Local Browser TTS'
                          : 'Auto (ElevenLabs → Local)'}
                    </div>
                    <p className="mt-1 text-[11px] text-[#8B8B96]">
                      Optional server-side ElevenLabs synthesis falls back cleanly to browser TTS.
                    </p>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-2 divide-y divide-white/[0.06]">
                <ToggleRow
                  title="Emotional voice delivery"
                  description="Modulates TTS cadence and pitch subtly to match JARVIS’s response intention."
                  checked={settings.emotionalVoiceDelivery}
                  onToggle={() =>
                    onUpdateSettings({
                      emotionalVoiceDelivery: !settings.emotionalVoiceDelivery,
                    })
                  }
                />
                <ToggleRow
                  title="Speech interruption"
                  description="Allows interrupting active voice playback immediately when you speak or click Interrupt."
                  checked={settings.speechInterruptionEnabled}
                  onToggle={() =>
                    onUpdateSettings({
                      speechInterruptionEnabled: !settings.speechInterruptionEnabled,
                    })
                  }
                />
                <div className="py-4">
                  <label className="block">
                    <div className="flex justify-between text-[13px]">
                      <span className="text-[#F2F2F5] font-medium">Listening sensitivity</span>
                      <span className="font-mono text-[#A1A1AA]">
                        {Math.round(settings.listeningSensitivity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.0}
                      step={0.05}
                      value={settings.listeningSensitivity}
                      onChange={(e) =>
                        onUpdateSettings({ listeningSensitivity: parseFloat(e.target.value) })
                      }
                      className="mt-2.5 w-full"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* 7. EMOTIONAL INTELLIGENCE */}
          {activeTab === 'emotions' && (
            <div className="space-y-6">
              {/* 3 Independent Signals summary */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-4">
                  <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">Signal 1</div>
                  <div className="mt-1 text-[13px] font-medium text-[#F2F2F5]">User emotional context</div>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    Estimated from conversational phrasing without claiming vocal prosody analysis.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-4">
                  <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">Signal 2</div>
                  <div className="mt-1 text-[13px] font-medium text-[#F2F2F5]">JARVIS response intention</div>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    Guide tone (e.g., calm, analytical, empathetic) calibrated independently of user mood.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-4">
                  <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">Signal 3</div>
                  <div className="mt-1 text-[13px] font-medium text-[#F2F2F5]">Sphere visual expression</div>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    Maps to motion, orbital regularity, and (when unlocked in automatic mode) harmonious colours.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-2 divide-y divide-white/[0.06]">
                <ToggleRow
                  title="Autonomous emotional intelligence"
                  description="Shifts tone and sphere expression naturally from conversational context. Respects locked custom palettes."
                  checked={settings.autoExpressiveTransitions}
                  onToggle={() =>
                    onUpdateSettings({
                      autoExpressiveTransitions: !settings.autoExpressiveTransitions,
                    })
                  }
                />
                <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#F2F2F5]">Baseline idle emotion</div>
                    <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                      Default resting state used when starting fresh or resetting expression.
                    </p>
                  </div>
                  <select
                    aria-label="Baseline idle emotion"
                    value={settings.defaultEmotion}
                    onChange={(e) =>
                      onUpdateSettings({ defaultEmotion: e.target.value as EmotionKey })
                    }
                    className="rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]/60"
                  >
                    {EMOTION_LIST.map((emo) => (
                      <option key={emo.key} value={emo.key}>
                        {emo.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Isolated Live Preview + 9-part Emotional Intelligence Inspector */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[290px_1fr]">
                <div
                  ref={previewCardRef}
                  className="flex flex-col items-center rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 h-fit lg:sticky lg:top-6"
                >
                  <div className="w-full aspect-square max-w-[248px]">
                    <AtomicSphere
                      emotion={previewEmotion}
                      state={previewEmotion === 'sleepiness' ? 'sleeping' : 'idle'}
                      sizeMultiplier={settings.sphereSize}
                      animationSpeed={settings.animationSpeed}
                      brightness={settings.sphereBrightness}
                      colorMode="automatic"
                      particleQuality={settings.particleQuality}
                      reducedMotion={settings.reducedMotion}
                      cursorFollow={settings.cursorFollowEnabled}
                      mouseSensitivity={settings.mouseSensitivity}
                      variant="preview"
                    />
                  </div>
                  <div className="mt-2 text-center">
                    <div className="flex items-center justify-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: previewEmo.primary }}
                        aria-hidden="true"
                      />
                      <span>{previewEmo.label}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-[#5C5C66]">
                      Preview only · Live autonomous state: {currentEmo.label}
                    </div>
                    {previewEmotion !== emotion && (
                      <button
                        type="button"
                        onClick={() => setPreviewEmotion(emotion)}
                        className="mt-3 rounded-lg border border-white/[0.1] px-3 py-1.5 text-[11px] text-[#A1A1AA] transition-colors hover:border-white/[0.2] hover:text-[#F2F2F5]"
                      >
                        Reset preview to live state
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-[15px] font-medium text-[#F2F2F5]">{previewEmo.label}</h2>
                      <span className="text-[11px] uppercase tracking-[0.08em] text-[#5C5C66]">
                        {previewEmo.category === 'primary'
                          ? 'Primary Emotion'
                          : previewEmo.category === 'expressive'
                            ? 'Expressive State'
                            : 'Default Baseline'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#C4C4CE]">
                      {previewEmo.definition}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-white/[0.06] pt-4">
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                        Recognition conditions
                      </div>
                      <ul className="mt-2 space-y-1 text-[12px] text-[#A1A1AA] list-disc pl-4">
                        {previewEmo.recognitionConditions.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                        Behavioural characteristics
                      </div>
                      <ul className="mt-2 space-y-1 text-[12px] text-[#A1A1AA] list-disc pl-4">
                        {previewEmo.behavioralCharacteristics.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                        Conversational tone
                      </div>
                      <p className="mt-2 text-[12px] leading-relaxed text-[#A1A1AA]">
                        {previewEmo.conversationalTone}
                      </p>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                        Empathy &amp; reasoning rules
                      </div>
                      <ul className="mt-2 space-y-1 text-[12px] text-[#A1A1AA] list-disc pl-4">
                        {previewEmo.empathyAndReasoningRules.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                        Sphere colour &amp; visual behaviour
                      </div>
                      <p className="mt-2 text-[12px] leading-relaxed text-[#A1A1AA]">
                        {previewEmo.sphereVisualBehavior}
                      </p>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                        Particle &amp; orbital animation
                      </div>
                      <p className="mt-2 text-[12px] leading-relaxed text-[#A1A1AA]">
                        {previewEmo.animationCharacteristics}
                      </p>
                    </div>
                  </div>

                  <div className="border-t border-white/[0.06] pt-4">
                    <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                      Natural transition rules
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {previewEmo.transitionRules.map((rule) => {
                        const target = getEmotionProfile(rule.to);
                        return (
                          <button
                            key={rule.to}
                            type="button"
                            onClick={() => setPreviewEmotion(rule.to)}
                            className="flex flex-col rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-left transition-colors hover:border-white/[0.14]"
                          >
                            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#E4E4EA]">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: target.primary }}
                                aria-hidden="true"
                              />
                              → {target.label}
                            </span>
                            <span className="mt-0.5 text-[11px] text-[#8B8B96]">
                              {rule.condition}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border-t border-white/[0.06] pt-4">
                    <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                      Example responses
                    </div>
                    <div className="mt-2 space-y-2">
                      {previewEmo.exampleResponses.map((ex) => (
                        <blockquote
                          key={ex}
                          className="rounded-lg border-l-2 border-white/[0.14] bg-white/[0.02] px-3 py-2 text-[12px] italic text-[#C4C4CE]"
                        >
                          &ldquo;{ex}&rdquo;
                        </blockquote>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
                <div>
                  <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                    Manual emotion previews (22 states + baseline)
                  </h2>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    Isolated preview inspector — never overrides live autonomous emotions.
                  </p>
                </div>

                <div>
                  <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                    Default &amp; Six Primary Emotions
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {[EMOTION_PROFILES.neutral, ...PRIMARY_EMOTIONS].map((emo) => {
                      const active = emo.key === previewEmotion;
                      return (
                        <button
                          key={emo.key}
                          type="button"
                          onClick={() => handleSelectPreview(emo.key, true)}
                          className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                            active
                              ? 'border-white/[0.24] bg-[#16161D]'
                              : 'border-white/[0.05] hover:border-white/[0.12]'
                          }`}
                        >
                          <span
                            className="mt-1 h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: emo.primary }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[#F2F2F5]">{emo.label}</div>
                            <div className="mt-0.5 text-[11px] leading-snug text-[#5C5C66] line-clamp-2">
                              {emo.description}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[#5C5C66]">
                    Sixteen Additional Expressive States
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {EXPRESSIVE_EMOTIONS.map((emo) => {
                      const active = emo.key === previewEmotion;
                      return (
                        <button
                          key={emo.key}
                          type="button"
                          onClick={() => handleSelectPreview(emo.key, true)}
                          className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                            active
                              ? 'border-white/[0.24] bg-[#16161D]'
                              : 'border-white/[0.05] hover:border-white/[0.12]'
                          }`}
                        >
                          <span
                            className="mt-1 h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: emo.primary }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[#F2F2F5]">{emo.label}</div>
                            <div className="mt-0.5 text-[11px] leading-snug text-[#5C5C66] line-clamp-2">
                              {emo.description}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 8. PRIVACY (including Hand Gestures consent gate) */}
          {activeTab === 'privacy' && (
            <div className="space-y-6">
              <HandGestureSettings
                settings={settings}
                gestures={gestures}
                onUpdateSettings={onUpdateSettings}
                onToggleGesture={onToggleGesture}
              />

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-2 divide-y divide-white/[0.06]">
                <ToggleRow
                  title="Launch on Windows startup (future desktop option)"
                  description="Stored as a preference placeholder for the planned Tauri/Electron companion."
                  checked={settings.launchOnStartupPlaceholder}
                  onToggle={() =>
                    onUpdateSettings({
                      launchOnStartupPlaceholder: !settings.launchOnStartupPlaceholder,
                    })
                  }
                />
                <ToggleRow
                  title="Start minimised to floating sphere (future desktop option)"
                  description="When installed as a Windows app, launch directly in compact mode."
                  checked={settings.startMinimizedPlaceholder}
                  onToggle={() =>
                    onUpdateSettings({
                      startMinimizedPlaceholder: !settings.startMinimizedPlaceholder,
                    })
                  }
                />
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6">
                <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                  Privacy &amp; integration boundaries
                </h2>
                <p className="mt-1.5 max-w-[65ch] text-[13px] leading-relaxed text-[#8B8B96]">
                  Text chat and voice reasoning route through the server to OpenRouter using your configured API key (encrypted server-side with AES-256-GCM; never exposed to the browser or localStorage). Optional ElevenLabs voice synthesis runs server-side with automatic local browser TTS fallback. Standby wake-word detection stays local in the browser, microphone access only opens on explicit action with a live indicator, and raw audio is never recorded by default. Local camera vision (object detection, hand gestures, face/pose cues, OCR, QR/barcode decoding, colour analysis) runs on-device only when you start the camera and releases immediately when stopped; OpenRouter Vision receives a single snapshot only on explicit action or opt-in periodic checks. Long-term memories save offline immediately to local SQLite; connecting your own personal Neon PostgreSQL database enables optional cloud backup and sync.
                </p>
                <button
                  type="button"
                  onClick={onResetAll}
                  className="mt-5 rounded-lg border border-white/[0.1] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] transition-colors hover:border-red-500/40 hover:text-red-200"
                >
                  Reset local preferences &amp; sample data
                </button>
              </div>
            </div>
          )}

          {/* MODEL INTELLIGENCE (11-Brain Dynamic Router & Tool Registry) */}
          {activeTab === 'models' && <ModelIntelligenceSection />}

          {/* 9. AI CONNECTIONS (OpenRouter only) */}
          {activeTab === 'integrations' && (
            <ApiIntegrationsSettings
              settings={settings}
              currentEmotion={emotion}
              onUpdateSettings={onUpdateSettings}
              onOpenSetupWizard={onOpenSetupWizard}
              onCredentialsChanged={onCredentialsChanged}
            />
          )}

          {/* DATABASE (Local SQLite + Neon PostgreSQL) */}
          {activeTab === 'database' && <DatabaseSettingsSection />}

          {/* SECURITY (Vault, Masked Keys, Export & Bulk Clear) */}
          {activeTab === 'security' && (
            <SecuritySettingsSection onCredentialsChanged={onCredentialsChanged} />
          )}

          {/* 10. PERFORMANCE */}
          {activeTab === 'performance' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6">
                <h2 className="text-[14px] font-medium text-[#F2F2F5]">Particle quality profile</h2>
                <p className="mt-1 text-[12px] text-[#8B8B96]">
                  Tuned for smooth WebGL playback with zero per-frame garbage collection allocations.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {QUALITY_OPTIONS.map((opt) => {
                    const active = settings.particleQuality === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => onUpdateSettings({ particleQuality: opt.key })}
                        className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                          active
                            ? 'border-[var(--jarvis-accent)]/60 bg-[#14141D] text-[#F2F2F5]'
                            : 'border-white/[0.06] bg-transparent text-[#A1A1AA] hover:border-white/[0.14]'
                        }`}
                      >
                        <div className="text-[13px] font-medium">{opt.label}</div>
                        <div className="mt-0.5 text-[11px] text-[#6E6E7A]">{opt.note}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-2 divide-y divide-white/[0.06]">
                <ToggleRow
                  title="Performance mode"
                  description="Caps pixel ratio at 1.25×, uses balanced particle count, and disables antialiasing for lighter GPU load on laptops and battery power."
                  checked={appearance.performanceMode}
                  onToggle={() =>
                    updateAppearance({ performanceMode: !appearance.performanceMode })
                  }
                />
                <ToggleRow
                  title="Reduced motion"
                  description="Minimizes continuous swirl, wave amplitude, and auto-spin intensity."
                  checked={settings.reducedMotion}
                  onToggle={() =>
                    onUpdateSettings({ reducedMotion: !settings.reducedMotion })
                  }
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
