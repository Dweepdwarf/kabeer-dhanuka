import React, { useState } from 'react';
import { Camera, MessageSquare, Orbit } from 'lucide-react';
import { getSphereStateProfile } from '../controllers/SphereStateController';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type {
  ConversationThread,
  EmotionKey,
  JarvisSettings,
  PendingSensitiveMemory,
  SphereState,
  VoiceTransportMode,
} from '../types/jarvis';
import type { VisionSphereSignal } from '../types/vision';
import { AtomicSphere } from './sphere/AtomicSphere';
import { VoiceInterface } from './VoiceInterface';
import { ConversationDrawer } from './chat/ConversationDrawer';
import { MessageMarkdown } from './chat/MessageMarkdown';
import { HomescreenLearningSection } from './education/HomescreenLearningSection';
import type { EducationWorkspaceTab } from '../types/education';

interface DashboardProps {
  emotion: EmotionKey;
  sphereState: SphereState;
  audioLevel: number;
  settings: JarvisSettings;
  lastAssistantReply: string | null;
  replyVisible?: boolean;
  isGenerating: boolean;
  chatError: string | null;
  chatErrorRetryable?: boolean;
  chatErrorCode?: string | null;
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
  activeProviderInfo?: {
    provider: 'openrouter' | 'nvidia';
    model: string;
    fallbackUsed?: boolean;
    failoverReason?: string | null;
  } | null;
  threads: ConversationThread[];
  activeThreadId: string;
  drawerOpen: boolean;
  pendingSensitive?: PendingSensitiveMemory[];
  onToggleDrawer: () => void;
  onCloseDrawer: () => void;
  onSelectThread: (id: string) => void;
  onCreateThread: () => void;
  onRenameThread: (id: string, title: string) => void;
  onDeleteThread: (id: string) => void;
  onImportThread: (thread: ConversationThread) => void;
  onRegenerateLast?: () => void;
  onRetryLastError?: () => void;
  onApprovePending?: (index: number) => Promise<void>;
  onDismissPending?: (index: number) => void;
  onCancelTask?: () => void;
  onSendMessage: (text: string) => void;
  onToggleConversationMic: () => void;
  onToggleWakeStandby: () => void;
  onToggleMasterMic: () => void;
  onInterruptSpeech: () => void;
  onEnterFloatingMode: () => void;
  onOpenHologram?: () => void;
  onOpenAr?: () => void;
  onOpenEducation?: (tab?: EducationWorkspaceTab, subjectId?: string | null) => void;
  onQuickStartTeach?: (prompt: string) => void;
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
  chatErrorRetryable = true,
  chatErrorCode = null,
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
  activeProviderInfo = null,
  threads,
  activeThreadId,
  drawerOpen,
  pendingSensitive = [],
  onToggleDrawer,
  onCloseDrawer,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
  onImportThread,
  onRegenerateLast,
  onRetryLastError,
  onApprovePending,
  onDismissPending,
  onCancelTask,
  onSendMessage,
  onToggleConversationMic,
  onToggleWakeStandby,
  onToggleMasterMic,
  onInterruptSpeech,
  onEnterFloatingMode,
  onOpenHologram,
  onOpenAr,
  onOpenEducation,
  onQuickStartTeach,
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

  const hasVisibleReply = Boolean(lastAssistantReply && replyVisible && !chatError && !drawerOpen);
  const hasCenterNotice = Boolean((chatError || lastAssistantReply) && !drawerOpen);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0];

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#050507]">
      {/* Full-bleed interactive 3D sphere stage */}
      <div
        className={`absolute inset-y-0 left-0 z-0 transition-[right] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          drawerOpen ? 'right-0 lg:right-[420px]' : 'right-0'
        }`}
      >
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
          {activeProviderInfo && (
            <>
              <span aria-hidden="true" className="text-[#3C3C46]">
                ·
              </span>
              <span
                title={
                  activeProviderInfo.fallbackUsed && activeProviderInfo.failoverReason
                    ? activeProviderInfo.failoverReason
                    : `Active AI model: ${activeProviderInfo.model}`
                }
                className={
                  activeProviderInfo.fallbackUsed
                    ? 'text-amber-300/90 font-mono text-[11px]'
                    : 'text-[#8B8B96] font-mono text-[11px]'
                }
              >
                {activeProviderInfo.provider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'}
                {' · '}
                {activeProviderInfo.model.replace(/^nvidia\//, '')}
                {activeProviderInfo.fallbackUsed ? ' (backup)' : ''}
              </span>
            </>
          )}
          {appearance?.locked && (
            <>
              <span aria-hidden="true" className="text-[#3C3C46]">
                ·
              </span>
              <span className="text-[var(--jarvis-accent-soft)]">Palette locked</span>
            </>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <span className="hidden md:inline text-[11px] tracking-[0.02em] text-[#5C5C68] mr-1">
            {appearance?.activePaletteName ?? 'Obsidian Violet'}
          </span>
          {onOpenHologram && (
            <button
              type="button"
              onClick={onOpenHologram}
              title="Enter Crimson Hologram Mode"
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-red-500/28 bg-[#0e0708]/88 px-2.5 py-1.5 text-[12px] font-medium text-red-100 transition hover:border-red-500/55 hover:bg-red-950/55"
            >
              <Orbit className="h-3.5 w-3.5 text-red-400" />
              <span className="hidden sm:inline">Hologram</span>
            </button>
          )}
          {onOpenAr && (
            <button
              type="button"
              onClick={onOpenAr}
              title="Open AR Mode (WebXR or Camera Overlay)"
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/[0.08] bg-[#0B0B10]/85 px-2.5 py-1.5 text-[12px] font-medium text-[#D4D4DC] transition hover:border-red-500/40 hover:text-[#F2F2F5]"
            >
              <Camera className="h-3.5 w-3.5 text-red-400/80" />
              <span className="hidden sm:inline">AR</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleDrawer}
            aria-expanded={drawerOpen}
            title="Toggle conversations drawer (Ctrl+J)"
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition ${
              drawerOpen
                ? 'border-[#DC2626]/50 bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'border-white/[0.08] bg-[#0B0B10]/85 text-[#D4D4DC] hover:border-white/[0.16] hover:text-[#F2F2F5]'
            }`}
          >
            <MessageSquare className={`h-3.5 w-3.5 ${drawerOpen ? 'text-[#EF4444]' : 'text-[#8B8B96]'}`} />
            <span>Chats</span>
            <span className="font-mono text-[10.5px] tabular-nums text-[#787884]">
              {threads.length}
            </span>
          </button>
        </div>
      </header>

      {/* Transparent holographic response display floating beside the sphere (desktop) */}
      {hasVisibleReply && lastAssistantReply && (
        <aside
          aria-live="polite"
          className="pointer-events-auto hidden lg:flex lg:flex-col fixed right-10 top-1/2 z-20 -translate-y-1/2 max-w-[340px] max-h-[54vh] overflow-y-auto pr-1 transition-all duration-300 ease-out"
          style={{
            opacity: replyVisible ? 1 : 0,
          }}
        >
          <div className="flex gap-3.5 items-stretch">
            <div
              aria-hidden="true"
              className="w-px shrink-0 bg-gradient-to-b from-transparent via-[#DC2626]/55 to-transparent"
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-4">
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                  VISION
                </p>
                <button
                  type="button"
                  onClick={onToggleDrawer}
                  className="text-[11px] text-[#8B8B96] transition hover:text-[#EF4444]"
                >
                  Open chat
                </button>
              </div>
              <div
                style={{
                  textShadow: '0 1px 18px rgba(5,5,7,0.95)',
                }}
              >
                <MessageMarkdown content={lastAssistantReply} compact />
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Unobstructed central space letting pointer drags reach the 3D sphere */}
      <div className="pointer-events-none relative z-10 flex flex-1 flex-col items-center justify-end pb-3 min-h-0 px-4">
        {hasCenterNotice && (
          <div className="text-center max-w-xl px-4">
            {chatError ? (
              <div
                role="alert"
                className={`pointer-events-auto mb-2.5 max-w-[56ch] mx-auto rounded-xl border px-4 py-2.5 text-[13px] leading-relaxed animate-fade-in flex flex-wrap items-center justify-center gap-2.5 ${
                  chatErrorCode === 'RATE_LIMITED'
                    ? 'border-amber-500/35 bg-[#1B1206]/90 text-amber-100'
                    : 'border-red-500/30 bg-[#1A090B]/90 text-red-200'
                }`}
              >
                <span>{chatError}</span>
                {chatErrorRetryable && onRetryLastError && !isGenerating && (
                  <button
                    type="button"
                    onClick={onRetryLastError}
                    className="rounded-md border border-white/[0.18] bg-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-[#F2F2F5] transition hover:bg-white/[0.15]"
                  >
                    Retry
                  </button>
                )}
              </div>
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
      <div
        className={`relative z-20 pb-5 pt-1 transition-[padding] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          drawerOpen ? 'lg:pr-[420px]' : ''
        }`}
      >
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

      {/* Homescreen Learning section (crimson/charcoal, real stored progress only) */}
      {onOpenEducation && (
        <HomescreenLearningSection
          onOpenEducation={onOpenEducation}
          onQuickStartTeach={onQuickStartTeach ?? ((prompt) => onSendMessage(prompt))}
        />
      )}

      {/* Sliding right-side Conversations Drawer */}
      <ConversationDrawer
        open={drawerOpen}
        threads={threads}
        activeThreadId={activeThread?.id ?? activeThreadId}
        isGenerating={isGenerating}
        pendingSensitive={pendingSensitive}
        onClose={onCloseDrawer}
        onSelectThread={onSelectThread}
        onCreateThread={onCreateThread}
        onRenameThread={onRenameThread}
        onDeleteThread={onDeleteThread}
        onImportThread={onImportThread}
        onSendMessage={onSendMessage}
        onStopGeneration={onCancelTask}
        onRegenerateLast={onRegenerateLast}
        onApprovePending={onApprovePending}
        onDismissPending={onDismissPending}
        onOpenEducation={onOpenEducation ? () => onOpenEducation('lessons') : undefined}
      />
    </div>
  );
};
