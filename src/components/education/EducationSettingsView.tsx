/**
 * VISION Education Mode — Real Persisted Settings Panel.
 * Every toggle immediately persists to `/api/v2/education/settings` and governs
 * runtime behavior (auto-switch, auto-teaching, style, depth, level, sources,
 * citations, difficulty, revision frequency, voice speed, 3D visuals, web research).
 */

import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import {
  TEACHING_STYLES,
  type AcademicLevel,
  type AssessmentDifficulty,
  type CitationFormat,
  type EducationSettings,
  type LearningDepth,
  type RevisionFrequency,
  type SourcePreference,
  type TeachingStyle,
} from '../../types/education';
import {
  refreshEducationState,
  subscribeEducationState,
  updateEducationSettings,
} from '../../services/education/educationClient';

interface EducationSettingsViewProps {
  onSaveStateChange?: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
}

export const EducationSettingsView: React.FC<EducationSettingsViewProps> = ({
  onSaveStateChange,
}) => {
  const [settings, setSettings] = useState<EducationSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeEducationState((s) => setSettings(s.settings));
    void refreshEducationState();
    return unsub;
  }, []);

  const patch = async (partial: Partial<EducationSettings>) => {
    setSaving(true);
    onSaveStateChange?.('saving');
    try {
      const updated = await updateEducationSettings(partial);
      setSettings(updated);
      setNotice('Saved');
      onSaveStateChange?.('saved');
      window.setTimeout(() => setNotice(null), 1800);
    } catch {
      setNotice('Failed to save');
      onSaveStateChange?.('error');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
        <Loader2 className="h-4 w-4 animate-spin text-[#EF4444]" />
        <span>Loading Education preferences…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 border-b border-white/[0.068] pb-4">
        <div>
          <h3 className="text-[18px] font-semibold text-[#F2F2F5]">Education Preferences</h3>
          <p className="mt-1 text-[12.5px] text-[#8B8B96]">
            Controls how VISION teaches, automatically enters Education Mode, cites sources, schedules revision, and speaks lessons.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11.5px] text-[#8B8B96] shrink-0">
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EF4444]" />
          ) : notice === 'Saved' ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : null}
          <span>{saving ? 'Saving…' : notice || 'Persisted'}</span>
        </div>
      </div>

      {/* Mode & Auto-Switch Toggles */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <ToggleRow
          label="Auto-teaching"
          description="Build course maps, check understanding, and track weak concepts automatically."
          checked={settings.autoTeaching}
          onChange={(v) => void patch({ autoTeaching: v })}
        />
        <ToggleRow
          label="Auto-switch into Education Mode"
          description="Switch automatically when you say 'teach me', 'I wanna learn', or upload notes to study. Turn off to require manual switching."
          checked={settings.autoSwitch}
          onChange={(v) => void patch({ autoSwitch: v })}
        />
        <ToggleRow
          label="Automatic web & scholarly research"
          description="Fetch verified OpenAlex / Wikipedia / search API references when research or citations are needed."
          checked={settings.autoWebResearch}
          onChange={(v) => void patch({ autoWebResearch: v })}
        />
        <ToggleRow
          label="3D hologram visual suggestions"
          description="Link concepts like brain, neuron, atom, or solar system directly into VISION's existing 3D Hologram viewport."
          checked={settings.visualsEnabled}
          onChange={(v) => void patch({ visualsEnabled: v })}
        />
        <ToggleRow
          label="Spoken lessons via ElevenLabs"
          description="Enable one-click spoken lesson playback and oral viva delivery using your existing ElevenLabs voice."
          checked={settings.voiceEnabled}
          onChange={(v) => void patch({ voiceEnabled: v })}
        />
      </div>

      {/* Pedagogy Selectors */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <SelectField
          label="Default teaching style"
          value={settings.defaultStyle}
          onChange={(v) => void patch({ defaultStyle: v as TeachingStyle })}
          options={TEACHING_STYLES.map((s) => ({ value: s.id, label: s.label }))}
        />
        <SelectField
          label="Explanation depth"
          value={settings.depth}
          onChange={(v) => void patch({ depth: v as LearningDepth })}
          options={[
            { value: 'concise', label: 'Concise' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'thorough', label: 'Thorough' },
            { value: 'rigorous', label: 'Rigorous (Seminar)' },
          ]}
        />
        <SelectField
          label="Academic level"
          value={settings.academicLevel}
          onChange={(v) => void patch({ academicLevel: v as AcademicLevel })}
          options={[
            { value: 'school', label: 'High school' },
            { value: 'undergraduate', label: 'Undergraduate' },
            { value: 'postgraduate', label: 'Postgraduate / Masters' },
            { value: 'research', label: 'Doctoral / Research' },
            { value: 'self_learner', label: 'Self-directed learner' },
          ]}
        />
        <SelectField
          label="Source preference"
          value={settings.sourcePreference}
          onChange={(v) => void patch({ sourcePreference: v as SourcePreference })}
          options={[
            { value: 'docs_first', label: 'Uploaded documents first' },
            { value: 'balanced', label: 'Balanced blend' },
            { value: 'research_heavy', label: 'Research-heavy' },
          ]}
        />
        <SelectField
          label="Citation format"
          value={settings.citationFormat}
          onChange={(v) => void patch({ citationFormat: v as CitationFormat })}
          options={[
            { value: 'APA', label: 'APA' },
            { value: 'MLA', label: 'MLA' },
            { value: 'Chicago', label: 'Chicago' },
            { value: 'Harvard', label: 'Harvard' },
            { value: 'InlinePage', label: 'Inline [File, p. X]' },
          ]}
        />
        <SelectField
          label="Assessment difficulty"
          value={settings.assessmentDifficulty}
          onChange={(v) => void patch({ assessmentDifficulty: v as AssessmentDifficulty })}
          options={[
            { value: 'foundational', label: 'Foundational' },
            { value: 'standard', label: 'Standard' },
            { value: 'university', label: 'University' },
            { value: 'exam_hard', label: 'Exam-hard' },
          ]}
        />
        <SelectField
          label="Revision frequency"
          value={settings.revisionFrequency}
          onChange={(v) => void patch({ revisionFrequency: v as RevisionFrequency })}
          options={[
            { value: 'light', label: 'Light (longer intervals)' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'intensive', label: 'Intensive' },
            { value: 'exam_sprint', label: 'Exam sprint' },
          ]}
        />
        <div className="space-y-1.5">
          <label className="block text-[12px] font-medium text-[#D4D4DC]">
            Preferred language
          </label>
          <input
            type="text"
            value={settings.language}
            onChange={(e) => setSettings({ ...settings, language: e.target.value })}
            onBlur={(e) => void patch({ language: e.target.value.trim() || 'English' })}
            className="w-full rounded-lg border border-white/[0.09] bg-[#0D0D12] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/55"
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[12px]">
            <label className="font-medium text-[#D4D4DC]">Voice lesson speed</label>
            <span className="font-mono tabular-nums text-[#8B8B96]">
              {settings.voiceSpeed.toFixed(2)}×
            </span>
          </div>
          <input
            type="range"
            min={0.7}
            max={1.4}
            step={0.05}
            value={settings.voiceSpeed}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSettings({ ...settings, voiceSpeed: v });
              void patch({ voiceSpeed: v });
            }}
            className="w-full accent-[#DC2626]"
          />
        </div>
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex items-start justify-between gap-4 rounded-xl border border-white/[0.075] bg-[#0D0D12] p-3.5 text-left transition hover:border-white/[0.16]"
  >
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-[#F2F2F5]">{label}</div>
      <div className="mt-0.5 text-[11.5px] leading-snug text-[#8B8B96]">{description}</div>
    </div>
    <span
      className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
        checked ? 'bg-[#DC2626] justify-end' : 'bg-white/[0.14] justify-start'
      }`}
    >
      <span className="h-4 w-4 rounded-full bg-white" />
    </span>
  </button>
);

const SelectField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}> = ({ label, value, onChange, options }) => (
  <div className="space-y-1.5">
    <label className="block text-[12px] font-medium text-[#D4D4DC]">{label}</label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-lg border border-white/[0.09] bg-[#0D0D12] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/55"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  </div>
);
