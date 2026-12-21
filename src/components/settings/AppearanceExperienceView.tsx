import React from 'react';
import { Bell, Clock, Gauge, Sparkles, Volume2 } from 'lucide-react';
import type { EmotionKey, JarvisSettings, SphereState } from '../../types/jarvis';
import { SphereAppearanceStudio } from '../SphereAppearanceStudio';

interface AppearanceExperienceViewProps {
  settings: JarvisSettings;
  emotion: EmotionKey;
  sphereState: SphereState;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onRunSphereCommand?: (prompt: string) => string | null;
}

const ACCENT_PRESETS = [
  { label: 'Crimson', hex: '#DC2626' },
  { label: 'Ember', hex: '#E11D48' },
  { label: 'Signal Violet', hex: '#7C3AED' },
  { label: 'Graphite', hex: '#71717A' },
];

export const AppearanceExperienceView: React.FC<AppearanceExperienceViewProps> = ({
  settings,
  emotion,
  sphereState,
  onUpdateSettings,
  onRunSphereCommand,
}) => {
  return (
    <div className="space-y-8">
      <div className="border-b border-white/[0.068] pb-6">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
          Visual System
        </p>
        <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
          Appearance & Experience
        </h2>
        <p className="mt-1.5 max-w-2xl text-[13px] text-[#8B8B96]">
          Configure the obsidian interface theme, motion preferences, audio feedback, and the live Three.js atomic particle sphere.
        </p>
      </div>

      {/* Theme, Density & Motion */}
      <div className="grid grid-cols-1 gap-8 border-b border-white/[0.068] pb-8 lg:grid-cols-2">
        <div className="space-y-5">
          <div>
            <h3 className="text-[13px] font-medium text-[#D4D4DC]">Primary Accent</h3>
            <p className="mt-0.5 text-[12px] text-[#6E6E78]">
              Settings uses Crimson by default. Accent updates apply to controls and highlights.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {ACCENT_PRESETS.map((preset) => {
                const active = settings.accentColor?.toLowerCase() === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => onUpdateSettings({ accentColor: preset.hex })}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] transition ${
                      active
                        ? 'border-white/[0.28] bg-white/[0.08] text-[#F2F2F5]'
                        : 'border-white/[0.08] bg-[#0B0B0F] text-[#A1A1AA] hover:border-white/[0.16]'
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.hex }} />
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h3 className="text-[13px] font-medium text-[#D4D4DC]">Interface Density & Typography Scale</h3>
            <div className="mt-2.5 flex gap-2">
              {(['comfortable', 'compact'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onUpdateSettings({ interfaceDensity: d })}
                  className={`rounded-lg border px-3.5 py-1.5 text-[12px] capitalize transition ${
                    settings.interfaceDensity === d
                      ? 'border-[#DC2626]/60 bg-[#DC2626]/15 text-[#F2F2F5]'
                      : 'border-white/[0.08] bg-[#0B0B0F] text-[#8B8B96] hover:text-[#E4E4EA]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="inline-flex items-center gap-1.5 text-[#D4D4DC]">
                <Gauge className="h-3.5 w-3.5 text-[#8B8B96]" /> Animation Intensity
              </span>
              <span className="font-mono tabular-nums text-[#8B8B96]">
                {settings.animationSpeed.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={0.4}
              max={1.8}
              step={0.05}
              value={settings.animationSpeed}
              onChange={(e) => onUpdateSettings({ animationSpeed: Number(e.target.value) })}
              className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.08] accent-[#DC2626]"
            />
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-[13px] font-medium text-[#D4D4DC]">Motion, Sound & Notifications</h3>
          <ToggleRow
            icon={Sparkles}
            label="Reduced Motion"
            description="Minimizes particle velocity and interface transitions"
            checked={settings.reducedMotion}
            onChange={(v) => onUpdateSettings({ reducedMotion: v })}
          />
          <ToggleRow
            icon={Volume2}
            label="Sound Effects & Chimes"
            description="Play subtle audio cues on wake and state transitions"
            checked={settings.chimeEnabled}
            onChange={(v) => onUpdateSettings({ chimeEnabled: v })}
          />
          <ToggleRow
            icon={Bell}
            label="Auto-fade Home Reply Notifications"
            description="Quietly fade short assistant confirmations on Home"
            checked={settings.autoFadeHomeReply}
            onChange={(v) => onUpdateSettings({ autoFadeHomeReply: v })}
          />
          <ToggleRow
            icon={Clock}
            label="Show Clock on Home"
            description="Display live time and date beside the atomic sphere"
            checked={settings.showClockOnHome}
            onChange={(v) => onUpdateSettings({ showClockOnHome: v })}
          />
          {settings.showClockOnHome && (
            <div className="flex flex-wrap gap-2 pl-7 pt-1">
              {(['12h', '24h'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => onUpdateSettings({ clockFormat: fmt })}
                  className={`rounded-md border px-2.5 py-1 font-mono text-[11px] ${
                    settings.clockFormat === fmt
                      ? 'border-[#DC2626]/60 bg-[#DC2626]/15 text-[#F2F2F5]'
                      : 'border-white/[0.08] text-[#8B8B96]'
                  }`}
                >
                  {fmt}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onUpdateSettings({ clockShowSeconds: !settings.clockShowSeconds })}
                className={`rounded-md border px-2.5 py-1 text-[11px] ${
                  settings.clockShowSeconds
                    ? 'border-[#DC2626]/60 bg-[#DC2626]/15 text-[#F2F2F5]'
                    : 'border-white/[0.08] text-[#8B8B96]'
                }`}
              >
                Seconds
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ clockShowDate: !settings.clockShowDate })}
                className={`rounded-md border px-2.5 py-1 text-[11px] ${
                  settings.clockShowDate
                    ? 'border-[#DC2626]/60 bg-[#DC2626]/15 text-[#F2F2F5]'
                    : 'border-white/[0.08] text-[#8B8B96]'
                }`}
              >
                Date
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Preserved Live Three.js Atomic Particle Sphere Studio */}
      <div className="space-y-4">
        <div>
          <h3 className="text-[15px] font-medium text-[#F2F2F5]">Atomic Particle Sphere Studio</h3>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">
            Live Three.js preview with particle density, orbital layers, gradient palettes, responsiveness, and emotion blending.
          </p>
        </div>
        <SphereAppearanceStudio
          settings={settings}
          liveEmotion={emotion}
          sphereState={sphereState}
          onUpdateSettings={onUpdateSettings}
          onRunSphereCommand={onRunSphereCommand}
        />
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}> = ({ icon: Icon, label, description, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="flex w-full items-center justify-between gap-4 py-2 text-left"
  >
    <div className="flex items-start gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#8B8B96]" />
      <div>
        <div className="text-[13px] text-[#F2F2F5]">{label}</div>
        <div className="text-[11px] text-[#6E6E78]">{description}</div>
      </div>
    </div>
    <span
      role="switch"
      aria-checked={checked}
      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition ${
        checked ? 'bg-[#DC2626]' : 'bg-white/[0.12]'
      }`}
    >
      <span
        className={`mt-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-4.5' : 'translate-x-0.5'
        }`}
      />
    </span>
  </button>
);
