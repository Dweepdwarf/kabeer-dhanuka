import React, { useState } from 'react';
import {
  Activity,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Ear,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Shield,
  ShieldOff,
  Square,
} from 'lucide-react';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type { SphereState, VoiceTransportMode } from '../types/jarvis';

interface VoiceInterfaceProps {
  sphereState: SphereState;
  audioLevel: number;
  isGenerating?: boolean;
  voiceActive: boolean;
  micActive?: boolean;
  wakeStandbyActive?: boolean;
  conversationActive?: boolean;
  masterMicEnabled?: boolean;
  wakeWordEnabled?: boolean;
  micPrivacyInfo: MicPrivacyInfo;
  transportMode?: VoiceTransportMode;
  voiceCaption: string;
  preferredLanguage?: string;
  emotionalVoiceDelivery?: boolean;
  onSendMessage: (text: string) => void;
  onToggleConversationMic: () => void;
  onToggleWakeStandby: () => void;
  onToggleMasterMic: () => void;
  onInterruptSpeech?: () => void;
  onEnterFloatingMode: () => void;
}

const TONE_DOT: Record<MicPrivacyInfo['tone'], string> = {
  emerald: 'bg-emerald-400',
  violet: 'bg-[var(--jarvis-accent-soft)]',
  muted: 'bg-[#4E4E58]',
  danger: 'bg-red-400',
  amber: 'bg-amber-400',
};

export const VoiceInterface: React.FC<VoiceInterfaceProps> = ({
  sphereState,
  audioLevel,
  isGenerating = false,
  voiceActive,
  micActive = false,
  wakeStandbyActive = false,
  conversationActive = false,
  masterMicEnabled = true,
  wakeWordEnabled = true,
  micPrivacyInfo,
  transportMode = 'idle',
  voiceCaption,
  preferredLanguage = 'auto',
  emotionalVoiceDelivery = true,
  onSendMessage,
  onToggleConversationMic,
  onToggleWakeStandby,
  onToggleMasterMic,
  onInterruptSpeech,
  onEnterFloatingMode,
}) => {
  const [draft, setDraft] = useState('');
  const [intelOpen, setIntelOpen] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || isGenerating) return;
    onSendMessage(clean);
    setDraft('');
  };

  const bars = [0.35, 0.72, 1.0, 0.65, 0.4];
  const isSpeaking = sphereState === 'speaking';
  const isListening = sphereState === 'listening' || sphereState === 'interrupted';
  const isProcessing = sphereState === 'thinking' || sphereState === 'processing' || isGenerating;
  const showWarning =
    micPrivacyInfo.state === 'permission-denied' || micPrivacyInfo.state === 'unavailable';

  return (
    <div className="w-full max-w-[680px] mx-auto px-4">
      {/* Subtle active voice status or explicit permission/unavailable notice */}
      {(voiceCaption || conversationActive || wakeStandbyActive || isProcessing || showWarning || !masterMicEnabled) && (
        <div
          className={`mb-2.5 flex items-center justify-center gap-2.5 text-[12px] tracking-[0.01em] ${
            micPrivacyInfo.state === 'permission-denied' || sphereState === 'error'
              ? 'text-red-300/90'
              : micPrivacyInfo.state === 'unavailable'
                ? 'text-amber-300/85'
                : wakeStandbyActive && !conversationActive
                  ? 'text-[var(--jarvis-accent-soft)]/90'
                  : 'text-[#B2B2BE]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE_DOT[micPrivacyInfo.tone]}`}
            aria-hidden="true"
          />
          {isProcessing && (
            <Loader2
              className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--jarvis-accent-soft)]"
              aria-hidden="true"
            />
          )}
          {(conversationActive || isSpeaking) && (
            <span className="flex items-end gap-[2px] h-3" aria-hidden="true">
              {bars.map((mult, idx) => {
                const h = Math.max(2, Math.round(2 + audioLevel * mult * 11));
                return (
                  <span
                    key={idx}
                    className={`w-[2px] rounded-full transition-all duration-75 ${
                      micActive && isListening
                        ? 'bg-emerald-300/90'
                        : 'bg-[var(--jarvis-accent-soft)]/90'
                    }`}
                    style={{ height: `${h}px` }}
                  />
                );
              })}
            </span>
          )}
          <span className="truncate max-w-[82%]">
            {voiceCaption ||
              (isProcessing
                ? 'Processing…'
                : micPrivacyInfo.state === 'permission-denied'
                  ? 'Microphone permission denied — allow access in browser & Windows Settings'
                  : micPrivacyInfo.state === 'unavailable'
                    ? 'Microphone unavailable in this browser'
                    : !masterMicEnabled
                      ? 'Microphone disabled · Master privacy switch is OFF'
                      : wakeStandbyActive
                        ? 'Wake-word standby · Say "Vision"'
                        : micPrivacyInfo.label)}
          </span>
          {voiceActive && isSpeaking && onInterruptSpeech && (
            <button
              type="button"
              onClick={onInterruptSpeech}
              className="shrink-0 rounded-md border border-white/[0.12] px-2 py-0.5 text-[11px] text-[#E4E4EA] hover:border-white/[0.28]"
            >
              Interrupt
            </button>
          )}
        </div>
      )}

      {/* Expandable Voice Intelligence & Privacy Panel (collapsed by default) */}
      {intelOpen && (
        <div className="mb-2.5 rounded-xl border border-white/[0.08] bg-[#0B0B10]/94 px-4 py-3.5 text-[12px] text-[#B8B8C4] animate-fade-in space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[#F2F2F5]">
              <Activity className="h-3.5 w-3.5 text-[var(--jarvis-accent-soft)]" />
              <span className="font-medium">Voice &amp; Privacy</span>
              <span aria-hidden="true" className="text-[#40404A]">
                ·
              </span>
              <span className="text-[11px] text-[#9A9AA6]">{micPrivacyInfo.label}</span>
            </div>
            <span className="text-[11px] text-[#6E6E7A]">
              {transportMode === 'browser-voice' ? 'Browser prototype' : 'Standby'}
            </span>
          </div>

          <p className="text-[11px] leading-relaxed text-[#8B8B96]">
            {micPrivacyInfo.detail}
          </p>

          {/* Independent Controls: Master Switch, Wake-Word Standby, Conversation Mic */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={onToggleMasterMic}
              aria-pressed={masterMicEnabled}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-[11px] transition-colors ${
                masterMicEnabled
                  ? 'border-white/[0.1] bg-white/[0.03] text-[#E4E4EA] hover:border-white/[0.2]'
                  : 'border-red-500/35 bg-red-950/25 text-red-200 hover:bg-red-950/40'
              }`}
            >
              <span className="font-medium">Master Mic</span>
              <span className="inline-flex items-center gap-1">
                {masterMicEnabled ? (
                  <>
                    <Shield className="h-3 w-3 text-emerald-300" /> On
                  </>
                ) : (
                  <>
                    <ShieldOff className="h-3 w-3 text-red-300" /> Off
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleWakeStandby}
              disabled={!masterMicEnabled}
              aria-pressed={wakeStandbyActive}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-[11px] transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                wakeStandbyActive
                  ? 'border-[var(--jarvis-accent)]/50 bg-[var(--jarvis-accent)]/12 text-[#EDE9FE]'
                  : 'border-white/[0.08] bg-white/[0.02] text-[#A1A1AA] hover:border-white/[0.18]'
              }`}
            >
              <span className="font-medium">Wake Word</span>
              <span>{wakeStandbyActive ? 'Listening' : wakeWordEnabled ? 'Armed' : 'Off'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleConversationMic}
              disabled={!masterMicEnabled}
              aria-pressed={conversationActive}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-[11px] transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                conversationActive
                  ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                  : 'border-white/[0.08] bg-white/[0.02] text-[#A1A1AA] hover:border-white/[0.18]'
              }`}
            >
              <span className="font-medium">Conversation</span>
              <span>{conversationActive ? 'Active' : 'Off'}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3 text-[11px] border-t border-white/[0.06] pt-2.5">
            <div>
              <p className="text-[#6E6E7A]">Input level</p>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full rounded-full bg-[var(--jarvis-accent-soft)] transition-all duration-100"
                  style={{ width: `${micActive || isSpeaking ? Math.min(100, Math.round(audioLevel * 100)) : 0}%` }}
                />
              </div>
            </div>
            <div>
              <p className="text-[#6E6E7A]">Language</p>
              <p className="mt-1 text-[#E4E4EA]">{preferredLanguage === 'auto' ? 'Auto-detect' : preferredLanguage}</p>
            </div>
            <div>
              <p className="text-[#6E6E7A]">Delivery tone</p>
              <p className="mt-1 text-[#E4E4EA]">{emotionalVoiceDelivery ? 'Adaptive' : 'Neutral'}</p>
            </div>
          </div>

          <p className="text-[10.5px] leading-relaxed text-[#6E6E7A]">
            Browser prototype only: wake-word detection works while this tab is open. Standby audio is never uploaded to OpenRouter or saved. Closed-browser / minimized Windows listening, tray mode, and startup require the future native Windows companion.
          </p>
        </div>
      )}

      {/* Main matte obsidian command dock */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0B0B0F]/92 px-2.5 py-2 transition-colors duration-200 focus-within:border-[var(--jarvis-accent)]/50"
      >
        {/* B. Conversation Microphone toggle (independent of Wake-Word Standby) */}
        <button
          type="button"
          onClick={onToggleConversationMic}
          disabled={!masterMicEnabled}
          title={
            !masterMicEnabled
              ? 'Master microphone privacy switch is OFF'
              : conversationActive
                ? 'End conversation mic (keeps wake-word standby if enabled)'
                : 'Start conversation microphone'
          }
          aria-label={
            conversationActive ? 'Turn conversation microphone off' : 'Turn conversation microphone on'
          }
          aria-pressed={conversationActive}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${
            conversationActive
              ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35 hover:bg-emerald-500/30'
              : 'text-[#8B8B96] hover:bg-white/[0.05] hover:text-[#F2F2F5]'
          }`}
        >
          {!masterMicEnabled ? (
            <ShieldOff className="h-4 w-4 text-red-300/80" />
          ) : conversationActive ? (
            <MicOff className="h-4 w-4" />
          ) : (
            <Mic className="h-4 w-4" />
          )}
        </button>

        {/* A. Independent Wake-Word Standby toggle ("Vision") */}
        <button
          type="button"
          onClick={onToggleWakeStandby}
          disabled={!masterMicEnabled}
          title={
            !masterMicEnabled
              ? 'Master microphone privacy switch is OFF'
              : wakeStandbyActive
                ? 'Wake-word standby active ("Vision") — click to disable'
                : 'Enable local wake-word standby ("Vision")'
          }
          aria-label={
            wakeStandbyActive
              ? 'Disable wake-word standby'
              : 'Enable wake-word standby'
          }
          aria-pressed={wakeStandbyActive}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${
            wakeStandbyActive
              ? 'bg-[var(--jarvis-accent)]/20 text-[var(--jarvis-accent-soft)] ring-1 ring-[var(--jarvis-accent)]/40 hover:bg-[var(--jarvis-accent)]/30'
              : wakeWordEnabled && conversationActive
                ? 'text-[var(--jarvis-accent-soft)]/70 hover:bg-white/[0.05]'
                : 'text-[#6E6E7A] hover:bg-white/[0.05] hover:text-[#D4D4DC]'
          }`}
        >
          <Ear className="h-4 w-4" />
        </button>

        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={isGenerating}
          placeholder={
            isGenerating
              ? 'VISION is thinking…'
              : conversationActive
                ? 'Listening… or say "Goodbye Vision"'
                : wakeStandbyActive
                  ? 'Say "Vision" or type a message…'
                  : 'Message VISION or adjust sphere colours…'
          }
          aria-label="Message VISION"
          className="h-9 min-w-0 flex-1 bg-transparent px-1 text-[14px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none disabled:opacity-60"
        />

        <div className="flex shrink-0 items-center gap-1">
          {conversationActive && (
            <button
              type="button"
              onClick={onToggleConversationMic}
              title="End conversation (return to wake-word standby if enabled)"
              aria-label="End active conversation"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-red-300 transition-colors duration-150 hover:bg-red-500/15"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setIntelOpen((v) => !v)}
            title="Toggle Voice & Privacy controls"
            aria-label="Toggle Voice and Privacy controls"
            aria-expanded={intelOpen}
            className={`flex h-9 items-center gap-0.5 rounded-xl px-2 text-[#8B8B96] transition-colors duration-150 hover:bg-white/[0.05] hover:text-[#F2F2F5] ${
              intelOpen ? 'text-[var(--jarvis-accent-soft)] bg-white/[0.04]' : ''
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            {intelOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={onEnterFloatingMode}
            title="Preview compact floating sphere"
            aria-label="Enter compact floating mode"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[#8B8B96] transition-colors duration-150 hover:bg-white/[0.05] hover:text-[#F2F2F5]"
          >
            <Minimize2 className="h-4 w-4" />
          </button>

          <button
            type="submit"
            disabled={!draft.trim() || isGenerating}
            aria-label={isGenerating ? 'Generating response' : 'Send message'}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F2F5] text-[#050507] transition-all duration-150 hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
          >
            {isGenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowUp className="h-4 w-4" />
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
