import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cognitiveClient } from '../../services/cognitiveClient';
import type { CognitiveSettings, ProactiveActivityLevel } from '../../types/cognitive';

interface CognitiveSettingsViewProps {
  onSaveStateChange?: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
}

const PROACTIVE_LEVELS: Array<{ value: ProactiveActivityLevel; label: string; hint: string }> = [
  { value: 'passive', label: 'Passive', hint: 'Only respond when directly asked.' },
  { value: 'context_aware', label: 'Context-aware', hint: 'Flag unresolved issues inside the dashboard.' },
  { value: 'proactive', label: 'Proactive', hint: 'Offer helpful resume suggestions for unfinished lessons or goals.' },
  { value: 'autonomous_assist', label: 'Advanced assist', hint: 'Highest suggestion initiative (still respects quiet hours & permissions).' },
];

export const CognitiveSettingsView: React.FC<CognitiveSettingsViewProps> = ({ onSaveStateChange }) => {
  const [settings, setSettings] = useState<CognitiveSettings | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    cognitiveClient
      .getSettings()
      .then((res) => {
        setSettings(res.settings);
        setNotice(res.nonWeightTrainingNotice);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load cognitive settings.'));
  }, []);

  const patch = async (next: Partial<CognitiveSettings>) => {
    if (!settings) return;
    setSettings({ ...settings, ...next });
    onSaveStateChange?.('saving');
    setError(null);
    try {
      const updated = await cognitiveClient.updateSettings(next);
      setSettings(updated);
      onSaveStateChange?.('saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save setting.');
      onSaveStateChange?.('error');
    }
  };

  if (!settings) {
    return (
      <div className="flex items-center py-12 text-[13px] text-[#8B8B96]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#EF4444]" />
        {error || 'Loading cognitive preferences…'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.068] pb-5">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
          Internal Architecture
        </p>
        <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
          Cognitive Intelligence
        </h2>
        <p className="mt-1.5 text-[13px] text-[#8B8B96]">
          Configure self-awareness, emotional expression, continuous learning, self-reflection, proactive limits, and privacy boundaries.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-[12.5px] text-red-200">
          {error}
        </div>
      )}

      {/* Awareness & Metacognition */}
      <Group title="Awareness & Metacognition">
        <Toggle
          label="Self-awareness model"
          description="Expose accurate active model, sensor state, capabilities, and limitations to VISION."
          checked={settings.selfAwarenessEnabled}
          onChange={(v) => void patch({ selfAwarenessEnabled: v })}
        />
        <Toggle
          label="Situational awareness"
          description="Track workspace, active task, camera/mic state, goals, and prioritized context."
          checked={settings.situationalAwarenessEnabled}
          onChange={(v) => void patch({ situationalAwarenessEnabled: v })}
        />
        <Toggle
          label="Attention prioritization"
          description="Filter duplicate events and prioritize relevant signals across subsystems."
          checked={settings.attentionEngineEnabled}
          onChange={(v) => void patch({ attentionEngineEnabled: v })}
        />
        <Toggle
          label="Metacognition checks"
          description="Assess ambiguity, missing context, and verification needs before complex replies."
          checked={settings.metacognitionEnabled}
          onChange={(v) => void patch({ metacognitionEnabled: v })}
        />
      </Group>

      {/* Emotional Intelligence */}
      <Group title="Emotional Intelligence">
        <Toggle
          label="Emotional intelligence engine"
          description="Maintain separate user emotion estimate, assistant expression, and cognitive state."
          checked={settings.emotionalIntelligenceEnabled}
          onChange={(v) => void patch({ emotionalIntelligenceEnabled: v })}
        />
        <Toggle
          label="Expressive tone & sphere mapping"
          description="Allow assistant expression to subtly guide conversational tone and AtomicSphere motion."
          checked={settings.emotionalExpressionEnabled}
          onChange={(v) => void patch({ emotionalExpressionEnabled: v })}
        />
        <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[13px] font-medium text-[#F2F2F5]">Emotion intensity</p>
            <p className="text-[12px] text-[#8B8B96]">Scales expressive modulation without overriding factual accuracy.</p>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.emotionIntensity}
              onChange={(e) => void patch({ emotionIntensity: Number(e.target.value) })}
              className="w-36 accent-[#DC2626]"
            />
            <span className="w-10 text-right text-[12px] text-[#D4D4D8]">
              {Math.round(settings.emotionIntensity * 100)}%
            </span>
          </div>
        </div>
        <Toggle
          label="Emotional pattern memory (opt-in)"
          description="Remember recurring high-confidence interaction patterns locally. Never diagnoses mental health."
          checked={settings.emotionalMemoryEnabled}
          onChange={(v) => void patch({ emotionalMemoryEnabled: v })}
        />
      </Group>

      {/* Learning & Self-Improvement */}
      <Group title="Learning, Memory & Self-Improvement">
        <Toggle
          label="Continuous learning"
          description="Learn preferences, corrections, and successful workflows via persistent structured records."
          checked={settings.continuousLearningEnabled}
          onChange={(v) => void patch({ continuousLearningEnabled: v })}
        />
        <Toggle
          label="Selective memory only"
          description="Do not store routine temporary turns as durable memory."
          checked={settings.selectiveMemoryOnly}
          onChange={(v) => void patch({ selectiveMemoryOnly: v })}
        />
        <Toggle
          label="Memory sync link"
          description="Connect validated learning updates with VISION’s long-term memory system."
          checked={settings.memorySyncEnabled}
          onChange={(v) => void patch({ memorySyncEnabled: v })}
        />
        <Toggle
          label="Periodic self-reflection"
          description="Review completed tasks locally every 10 turns (zero background LLM calls)."
          checked={settings.selfReflectionEnabled}
          onChange={(v) => void patch({ selfReflectionEnabled: v })}
        />
        <Toggle
          label="Safe autonomous adjustments"
          description="Allow retrieval priority and non-sensitive style tuning only. Code, security, keys & permissions stay locked."
          checked={settings.autonomousSafeImprovements}
          onChange={(v) => void patch({ autonomousSafeImprovements: v })}
        />
        {notice && <p className="pt-2 text-[11.5px] text-[#7A7A86]">{notice}</p>}
      </Group>

      {/* Proactive Assistance */}
      <Group title="Proactive Assistance">
        <div className="grid gap-2 py-2 sm:grid-cols-2">
          {PROACTIVE_LEVELS.map((lvl) => {
            const active = settings.proactiveLevel === lvl.value;
            return (
              <button
                key={lvl.value}
                type="button"
                onClick={() => void patch({ proactiveLevel: lvl.value })}
                className={`rounded-lg border px-3 py-2.5 text-left transition ${
                  active
                    ? 'border-[#DC2626]/50 bg-[#DC2626]/12 text-[#F2F2F5]'
                    : 'border-white/[0.06] bg-[#0E0E13] text-[#A1A1AA] hover:border-white/[0.15]'
                }`}
              >
                <p className="text-[12.5px] font-medium">{lvl.label}</p>
                <p className="mt-0.5 text-[11px] text-[#8B8B96]">{lvl.hint}</p>
              </button>
            );
          })}
        </div>
        <Toggle
          label="Quiet hours"
          description="Suppress proactive suggestions during your resting hours."
          checked={settings.quietHoursEnabled}
          onChange={(v) => void patch({ quietHoursEnabled: v })}
        />
        {settings.quietHoursEnabled && (
          <div className="flex flex-wrap items-center gap-4 py-2 text-[12px] text-[#D4D4D8]">
            <label className="flex items-center gap-2">
              Start
              <input
                type="time"
                value={settings.quietHoursStart}
                onChange={(e) => void patch({ quietHoursStart: e.target.value })}
                className="rounded border border-white/[0.1] bg-[#0E0E13] px-2 py-1 text-[#F2F2F5]"
              />
            </label>
            <label className="flex items-center gap-2">
              End
              <input
                type="time"
                value={settings.quietHoursEnd}
                onChange={(e) => void patch({ quietHoursEnd: e.target.value })}
                className="rounded border border-white/[0.1] bg-[#0E0E13] px-2 py-1 text-[#F2F2F5]"
              />
            </label>
          </div>
        )}
      </Group>

      {/* Activity, Resources & Privacy */}
      <Group title="Visibility, Background Processing & Privacy">
        <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[13px] font-medium text-[#F2F2F5]">Cognitive activity visibility</p>
            <p className="text-[12px] text-[#8B8B96]">Controls operational event detail (never exposes hidden reasoning).</p>
          </div>
          <select
            value={settings.activityVisibility}
            onChange={(e) => void patch({ activityVisibility: e.target.value as CognitiveSettings['activityVisibility'] })}
            className="rounded-lg border border-white/[0.1] bg-[#0E0E13] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
          >
            <option value="summary">Summary</option>
            <option value="detailed">Detailed</option>
            <option value="hidden">Hidden</option>
          </select>
        </div>
        <Toggle
          label="Local event-driven background updates"
          description="Lightweight local state tracking and emotion decay. Zero periodic LLM API polling."
          checked={settings.backgroundProcessingEnabled}
          onChange={(v) => void patch({ backgroundProcessingEnabled: v })}
        />
        <Toggle
          label="Strict standby privacy"
          description="Keep camera, microphone, and proactive nudges paused whenever standby is active."
          checked={settings.standbyStrictPrivacy}
          onChange={(v) => void patch({ standbyStrictPrivacy: v })}
        />
      </Group>
    </div>
  );
};

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="rounded-xl border border-white/[0.06] bg-[#0A0A0E] px-5 py-4">
    <h3 className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">{title}</h3>
    <div className="divide-y divide-white/[0.05]">{children}</div>
  </section>
);

const Toggle: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-3">
    <div>
      <p className="text-[13px] font-medium text-[#F2F2F5]">{label}</p>
      <p className="mt-0.5 text-[12px] text-[#8B8B96]">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${
        checked ? 'bg-[#DC2626]' : 'bg-white/[0.14]'
      }`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
          checked ? 'left-[18px]' : 'left-0.5'
        }`}
      />
    </button>
  </div>
);
