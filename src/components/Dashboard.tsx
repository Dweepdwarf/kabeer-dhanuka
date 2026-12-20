import React, { useState } from 'react';
import { getSphereStateProfile } from '../controllers/SphereStateController';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type { EmotionKey, JarvisSettings, SphereState, VoiceTransportMode } from '../types/jarvis';
import type { VisionSphereSignal } from '../types/vision';
import { AtomicSphere } from './sphere/AtomicSphere';
import { VoiceInterface } from './VoiceInterface';

interface DashboardProps {
  emotion: EmotionKey;
  sphereState: SphereState;
  audioLevel: number;
  settings: JarvisSettings;
  lastAssistantReply: string | null;
  replyVisible?: boolean;
  isGenerating: boolean;
  chatError: string | null;
  voiceActive: boolean;
  micActive: boolean;
  wakeStandbyActive: boolean;
  conversationActive: boolean;
  micPrivacyInfo: MicPrivacyInfo;
  transportMode: VoiceTransportMode;
  voiceCaption: string;
  openRouterConfigured?: boolean | null;
  isOnline?: boolean;
  visionSignal?: VisionSphereSignal;
  brainCue?: 'reasoning' | 'research' | 'creative' | 'vision' | 'collaboration' | null;
  liveTaskStatus?: { stage: string; brainName?: string; model?: string } | null;
  onCancelTask?: () => void;
  onSendMessage: (text: string) => void;
  onToggleConversationMic: () => void;
  onToggleWakeStandby: () => void;
  onToggleMasterMic: () => void;
  onInterruptSpeech: () => void;
  onEnterFloatingMode: () => void;
}

const PRIVACY_TONE_CLASS: Record<MicPrivacyInfo['tone'], string> = {
  emerald: 'text-emerald-300/95',
  violet: 'text-[var(--jarvis-accent-soft)]',
  muted: 'text-[#6E6E7A]',
  danger: 'text-red-300/95',
  amber: 'text-amber-300/90',
};

export const Dashboard: React.FC<DashboardProps> = ({
  emotion,
  sphereState,
  audioLevel,
  settings,
  lastAssistantReply,
  replyVisible = true,
  isGenerating,
  chatError,
  voiceActive,
  micActive,
  wakeStandbyActive,
  conversationActive,
  micPrivacyInfo,
  transportMode,
  voiceCaption,
  openRouterConfigured = null,
  isOnline = true,
  visionSignal,
  brainCue = null,
  liveTaskStatus = null,
  onCancelTask,
  onSendMessage,
  onToggleConversationMic,
  onToggleWakeStandby,
  onToggleMasterMic,
  onInterruptSpeech,
  onEnterFloatingMode,
}) => {
  const [disintegration, setDisintegration] = useState(0);
  const stateProfile = getSphereStateProfile(sphereState);
  const appearance = settings.sphereAppearance;

  const handleResetView = () => {
    setDisintegration(0);
  };

  const connectionLabel = !isOnline
    ? 'Offline'
    : openRouterConfigured === true
      ? 'OpenRouter ready'
      : openRouterConfigured === false
        ? 'API key needed'
        : 'Online';

  const hasVisibleReply = Boolean(lastAssistantReply && replyVisible && !chatError);
  const hasCenterNotice = Boolean(chatError || lastAssistantReply);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#050507]">
      {/* Full-bleed interactive 3D sphere stage */}
      <div className="absolute inset-0 z-0">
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
          performanceMode={appearance?.performanceMode}
          particleQuality={settings.particleQuality}
          reducedMotion={settings.reducedMotion}
          mouseSensitivity={settings.mouseSensitivity}
          cursorFollow={settings.cursorFollowEnabled}
          audioLevel={audioLevel}
          disintegration={disintegration}
          interactive
          onDisintegrationChange={setDisintegration}
          onResetView={handleResetView}
          visionSignal={visionSignal}
          brainCue={brainCue}
          variant="hero"
        />
      </div>

      {/* Minimal quiet HUD strip — unboxed inline typography */}
      <header className="pointer-events-none relative z-10 flex items-center justify-between px-6 pt-5 pb-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] tracking-[0.015em] text-[#9A9AA6]">
          <span className="text-[#E4E4EA]">{stateProfile.label}</span>
          <span aria-hidden="true" className="text-[#3C3C46]">
            ·
          </span>
          <span className={!isOnline ? 'text-amber-300/80' : ''}>{connectionLabel}</span>
          <span aria-hidden="true" className="text-[#3C3C46]">
            ·
          </span>
          <span className={PRIVACY_TONE_CLASS[micPrivacyInfo.tone]}>
            {micPrivacyInfo.label}
          </span>
          {appearance?.locked && (
            <>
              <span aria-hidden="true" className="text-[#3C3C46]">
                ·
              </span>
              <span className="text-[var(--jarvis-accent-soft)]">Palette locked</span>
            </>
          )}
        </div>

        <div className="hidden sm:flex items-center gap-2 text-[11px] tracking-[0.02em] text-[#5C5C68]">
          <span>{appearance?.activePaletteName ?? 'Obsidian Violet'}</span>
        </div>
      </header>

      {/* Transparent holographic response display floating beside the sphere (desktop) */}
      {hasVisibleReply && (
        <aside
          aria-live="polite"
          className="pointer-events-auto hidden lg:flex lg:flex-col fixed right-10 top-1/2 z-20 -translate-y-1/2 max-w-[330px] max-h-[52vh] overflow-y-auto pr-1 transition-all duration-700 ease-out"
          style={{
            opacity: replyVisible ? 1 : 0,
          }}
        >
          <div className="flex gap-3.5 items-stretch">
            <div
              aria-hidden="true"
              className="w-px shrink-0 bg-gradient-to-b from-transparent via-[var(--jarvis-accent-soft)]/55 to-transparent"
            />
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                VISION
              </p>
              <p
                className="text-[13.5px] leading-[1.68] text-[#F2F2F5]/95 whitespace-pre-wrap"
                style={{
                  textShadow: '0 1px 18px rgba(5,5,7,0.95), 0 0 28px rgba(124,58,237,0.18)',
                }}
              >
                {lastAssistantReply}
              </p>
            </div>
          </div>
        </aside>
      )}

      {/* Unobstructed central space letting pointer drags reach the 3D sphere */}
      <div className="pointer-events-none relative z-10 flex flex-1 flex-col items-center justify-end pb-3 min-h-0 px-4">
        {hasCenterNotice && (
          <div className="text-center max-w-xl px-4">
            {chatError ? (
              <p
                role="alert"
                className="pointer-events-auto mb-2.5 max-w-[54ch] mx-auto rounded-xl border border-red-500/30 bg-[#1A090B]/90 px-4 py-2.5 text-[13px] leading-relaxed text-red-200 animate-fade-in"
              >
                {chatError}
              </p>
            ) : (
              lastAssistantReply && (
                <p
                  aria-live="polite"
                  className={`pointer-events-auto lg:hidden mb-2.5 max-w-[52ch] mx-auto max-h-[140px] overflow-y-auto px-3 py-1 text-[13.5px] leading-[1.62] text-[#F2F2F5]/95 whitespace-pre-wrap transition-all duration-700 ${
                    replyVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1 pointer-events-none'
                  }`}
                  style={{
                    textShadow: '0 1px 18px rgba(5,5,7,0.96), 0 0 24px rgba(124,58,237,0.2)',
                  }}
                >
                  {lastAssistantReply}
                </p>
              )
            )}
          </div>
        )}

        {liveTaskStatus && (
          <div className="pointer-events-auto mb-2.5 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-full border border-white/[0.1] bg-[#0B0B10]/90 px-3.5 py-1.5 text-[11.5px] text-[#E4E4EA] backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--jarvis-accent-soft)] animate-pulse" />
            <span>{liveTaskStatus.stage}</span>
            {liveTaskStatus.brainName && (
              <>
                <span className="text-[#3C3C46]">·</span>
                <span className="text-[#C4B5FD]">{liveTaskStatus.brainName}</span>
              </>
            )}
            {liveTaskStatus.model && (
              <>
                <span className="text-[#3C3C46]">·</span>
                <span className="font-mono text-[10.5px] text-[#8B8B96] truncate max-w-[160px]">
                  {liveTaskStatus.model}
                </span>
              </>
            )}
            {onCancelTask && (
              <button
                type="button"
                onClick={onCancelTask}
                className="ml-1 rounded-md border border-white/[0.14] px-2 py-0.5 text-[10.5px] text-[#F2F2F5] hover:bg-white/[0.08]"
              >
                Stop
              </button>
            )}
          </div>
        )}

        <p className="text-[11px] tracking-[0.015em] text-[#6E6E7A]">
          Drag to orbit · Shift-drag to move · Double-click to reset
        </p>
      </div>

      {/* Bottom Input Dock */}
      <div className="relative z-20 pb-5 pt-1">
        <VoiceInterface
          sphereState={sphereState}
          audioLevel={audioLevel}
          isGenerating={isGenerating}
          voiceActive={voiceActive}
          micActive={micActive}
          wakeStandbyActive={wakeStandbyActive}
          conversationActive={conversationActive}
          masterMicEnabled={settings.masterMicEnabled}
          wakeWordEnabled={settings.wakeWordEnabled}
          micPrivacyInfo={micPrivacyInfo}
          transportMode={transportMode}
          voiceCaption={chatError ? '' : voiceCaption}
          preferredLanguage={settings.preferredLanguage}
          emotionalVoiceDelivery={settings.emotionalVoiceDelivery}
          onSendMessage={onSendMessage}
          onToggleConversationMic={onToggleConversationMic}
          onToggleWakeStandby={onToggleWakeStandby}
          onToggleMasterMic={onToggleMasterMic}
          onInterruptSpeech={onInterruptSpeech}
          onEnterFloatingMode={onEnterFloatingMode}
        />
      </div>
    </div>
  );
};
