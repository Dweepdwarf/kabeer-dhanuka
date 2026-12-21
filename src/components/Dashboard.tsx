import React, { useState } from 'react';
import {
  Camera,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Orbit,
  SlidersHorizontal,
} from 'lucide-react';
import { getSphereStateProfile } from '../controllers/SphereStateController';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type {
  ConversationThread,
  EmotionKey,
  JarvisSettings,
  NavSection,
  PendingSensitiveMemory,
  SphereState,
  VoiceTransportMode,
} from '../types/jarvis';
import type { VisionSphereSignal } from '../types/vision';
import { AtomicSphere } from './sphere/AtomicSphere';
import { VoiceInterface } from './VoiceInterface';
import { ConversationDrawer } from './chat/ConversationDrawer';
import { MessageMarkdown } from './chat/MessageMarkdown';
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
  cameraActive?: boolean;
  cameraStateLabel?: string;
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
  onNavigate?: (section: NavSection) => void;
  onOpenHologram?: () => void;
  onOpenAr?: () => void;
  onOpenEducation?: (tab?: EducationWorkspaceTab, subjectId?: string | null) => void;
  onQuickStartTeach?: (prompt: string) => void;
}

const PRIVACY_TONE_CLASS: Record<MicPrivacyInfo['tone'], string> = {
  emerald: 'text-emerald-300',
  violet: 'text-[var(--jarvis-accent-soft)]',
  muted: 'text-[#787886]',
  danger: 'text-red-300',
  amber: 'text-amber-300',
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
  cameraActive = false,
  cameraStateLabel,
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
  onNavigate,
  onOpenHologram,
  onOpenEducation,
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
      ? 'Connected'
      : openRouterConfigured === false
        ? 'API key needed'
        : 'Checking';

  const hasVisibleReply = Boolean(lastAssistantReply && replyVisible && !chatError && !drawerOpen);
  const hasCenterNotice = Boolean((chatError || lastAssistantReply) && !drawerOpen);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0];

  const standbyDescription = !settings.masterMicEnabled
    ? 'Mic muted'
    : wakeStandbyActive
      ? 'Listening for "Vision"'
      : settings.wakeWordEnabled
        ? 'Armed (waiting)'
        : 'Off';

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#050507]">
      {/* Subtle obsidian + crimson ambient backdrop behind the preserved AtomicSphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 68% 58% at 50% 48%, rgba(124, 58, 237, 0.085) 0%, rgba(5, 5, 7, 0) 70%), radial-gradient(ellipse 46% 36% at 8% 12%, rgba(220, 38, 38, 0.08) 0%, rgba(5, 5, 7, 0) 68%)',
        }}
      />

      {/* Preserved full-bleed interactive 3D AtomicSphere */}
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

      {/* Minimal Top Status Bar — clean unboxed typography */}
      <header className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/[0.05] bg-[#050507]/45 px-5 backdrop-blur-md md:px-7">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[#9A9AA6]">
          <span className="inline-flex items-center gap-2 font-medium tracking-[0.14em] text-[#F2F2F5]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#DC2626]" />
            VISION
          </span>
          <span aria-hidden="true" className="text-[#3C3C46]">
            ·
          </span>
          <span className="text-[#E4E4EA]">{stateProfile.label}</span>
          <span aria-hidden="true" className="text-[#3C3C46]">
            ·
          </span>
          <span className={!isOnline ? 'text-amber-300' : openRouterConfigured === false ? 'text-amber-300' : ''}>
            {connectionLabel}
          </span>
          {activeProviderInfo && (
            <>
              <span aria-hidden="true" className="hidden text-[#3C3C46] sm:inline">
                ·
              </span>
              <span
                title={`Active AI model: ${activeProviderInfo.model}`}
                className="hidden font-mono text-[11px] text-[#8B8B96] sm:inline"
              >
                {activeProviderInfo.provider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'}
                {' / '}
                {activeProviderInfo.model.replace(/^nvidia\//, '')}
              </span>
            </>
          )}
          <span aria-hidden="true" className="hidden text-[#3C3C46] md:inline">
            ·
          </span>
          <span className={`hidden md:inline ${PRIVACY_TONE_CLASS[micPrivacyInfo.tone]}`}>
            {micPrivacyInfo.label}
          </span>
          {cameraActive && (
            <>
              <span aria-hidden="true" className="text-[#3C3C46]">
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-red-300">
                <Camera className="h-3 w-3" />
                {cameraStateLabel || 'Camera active'}
              </span>
            </>
          )}
          <span aria-hidden="true" className="hidden text-[#3C3C46] xl:inline">
            ·
          </span>
          <span className="hidden text-[11px] text-[#6E6E7A] xl:inline">
            {appearance?.activePaletteName ?? 'Obsidian Violet'}
          </span>
        </div>

        {/* Quiet quick workspace links */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => (onNavigate ? onNavigate('chat') : onToggleDrawer())}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#0B0B10]/70 px-3 py-1.5 text-[12px] font-medium text-[#D4D4DC] transition hover:border-white/[0.18] hover:text-[#F2F2F5]"
          >
            <MessageSquare className="h-3.5 w-3.5 text-[#8B8B96]" />
            <span className="hidden sm:inline">Chat</span>
          </button>
          <button
            type="button"
            onClick={() => (onNavigate ? onNavigate('spatial') : onOpenHologram?.())}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#0B0B10]/70 px-3 py-1.5 text-[12px] font-medium text-[#D4D4DC] transition hover:border-[#DC2626]/40 hover:text-[#F2F2F5]"
          >
            <Orbit className="h-3.5 w-3.5 text-[#EF4444]/85" />
            <span className="hidden sm:inline">Spatial</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate?.('settings')}
            title="Open Settings"
            aria-label="Open Settings"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0B0B10]/70 text-[#8B8B96] transition hover:border-white/[0.18] hover:text-[#F2F2F5]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Left subtle identity + Standby Mode control (desktop) */}
      <div className="pointer-events-none hidden lg:flex absolute left-7 top-1/2 z-10 -translate-y-1/2 flex-col gap-5 transition-all">
        <div
          className="space-y-2 transition-opacity duration-300"
          style={{ opacity: settings.sidebarCollapsed ? 0.95 : 0.92 }}
        >
          <p className="text-[11px] font-medium uppercase tracking-[0.26em] text-[#EF4444]/80">
            Think · See · Act
          </p>
          <h1 className="text-[36px] font-light tracking-[0.18em] text-[#F2F2F5]">
            VISION
          </h1>
          <p className="max-w-[230px] text-[12.5px] leading-relaxed text-[#7E7E8B]">
            Your spatial AI operating environment. Speak naturally or use the command dock below.
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleWakeStandby}
          disabled={!settings.masterMicEnabled}
          className={`pointer-events-auto inline-flex w-fit items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition disabled:opacity-50 ${
            wakeStandbyActive
              ? 'border-[#DC2626]/55 bg-[#16080A]/85 text-[#F2F2F5]'
              : 'border-white/[0.09] bg-[#0A0A0F]/80 text-[#C4C4CE] hover:border-[#DC2626]/35 hover:text-[#F2F2F5]'
          }`}
        >
          <span
            className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
              wakeStandbyActive
                ? 'border-[#DC2626]/40 bg-[#DC2626]/15 text-[#EF4444]'
                : 'border-white/[0.08] bg-white/[0.03] text-[#8B8B96]'
            }`}
          >
            {settings.masterMicEnabled ? (
              <Moon className="h-4 w-4" />
            ) : (
              <MicOff className="h-4 w-4" />
            )}
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-[12px] font-medium">
              Standby Mode
            </span>
            <span className="mt-0.5 text-[11px] text-[#8B8B96]">
              {standbyDescription}
            </span>
          </span>
        </button>
      </div>

      {/* Contextual assistant reply beside the sphere (only shown when replying, unboxed) */}
      {hasVisibleReply && lastAssistantReply && (
        <aside
          aria-live="polite"
          className="pointer-events-auto hidden lg:flex lg:flex-col fixed right-10 top-1/2 z-20 -translate-y-1/2 max-w-[330px] max-h-[54vh] overflow-y-auto pr-1"
        >
          <div className="space-y-2.5 border-l border-[#DC2626]/45 pl-4">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                Response
              </span>
              <button
                type="button"
                onClick={() => (onNavigate ? onNavigate('chat') : onToggleDrawer())}
                className="text-[11px] text-[#8B8B96] transition hover:text-[#EF4444]"
              >
                Continue in Chat
              </button>
            </div>
            <div style={{ textShadow: '0 1px 18px rgba(5,5,7,0.95)' }}>
              <MessageMarkdown content={lastAssistantReply} compact />
            </div>
          </div>
        </aside>
      )}

      {/* Unobstructed central stage allowing pointer drag / orbit on the 3D sphere */}
      <div className="pointer-events-none relative z-10 flex flex-1 flex-col items-center justify-end pb-3 min-h-0 px-4">
        {/* Compact mobile standby trigger */}
        <button
          type="button"
          onClick={onToggleWakeStandby}
          disabled={!settings.masterMicEnabled}
          className={`pointer-events-auto lg:hidden mb-3 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11.5px] transition disabled:opacity-50 ${
            wakeStandbyActive
              ? 'border-[#DC2626]/55 bg-[#16080A]/85 text-red-100'
              : 'border-white/[0.1] bg-[#0B0B10]/80 text-[#A1A1AA]'
          }`}
        >
          {settings.masterMicEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          <span>Standby: {standbyDescription}</span>
        </button>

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
                    textShadow: '0 1px 18px rgba(5,5,7,0.96)',
                  }}
                >
                  {lastAssistantReply}
                </p>
              )
            )}
          </div>
        )}

        {liveTaskStatus && (
          <div className="pointer-events-auto mb-2.5 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-lg border border-white/[0.1] bg-[#0B0B10]/90 px-3.5 py-1.5 text-[11.5px] text-[#E4E4EA] backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
            <span>{liveTaskStatus.stage}</span>
            {liveTaskStatus.brainName && (
              <>
                <span className="text-[#3C3C46]">·</span>
                <span className="text-[#C4B5FD]">{liveTaskStatus.brainName}</span>
              </>
            )}
            {onCancelTask && (
              <button
                type="button"
                onClick={onCancelTask}
                className="ml-1 rounded border border-white/[0.14] px-2 py-0.5 text-[10.5px] text-[#F2F2F5] hover:bg-white/[0.08]"
              >
                Stop
              </button>
            )}
          </div>
        )}

        <p className="text-[11px] tracking-[0.015em] text-[#5C5C68]">
          Drag to orbit · Shift-drag to move · Double-click to reset
        </p>
      </div>

      {/* Bottom Command Dock */}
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

      {/* Optional Sliding Quick Chat Drawer */}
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
