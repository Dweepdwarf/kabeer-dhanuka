import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Command,
  ExternalLink,
  GraduationCap,
  Laptop,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PlugZap,
  RotateCcw,
  Search,
  Send,
  Settings,
  Square,
  VolumeX,
  X,
} from 'lucide-react';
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
import type { EducationWorkspaceTab } from '../types/education';
import { getEmotionProfile } from '../controllers/EmotionController';
import { resolveLiveSpherePalette } from '../services/colorIntelligence';
import { AtomicSphere } from './sphere/AtomicSphere';
import { ConversationDrawer } from './chat/ConversationDrawer';
import { MessageMarkdown } from './chat/MessageMarkdown';
import { VoiceInterface } from './VoiceInterface';

interface DashboardProps {
  emotion: EmotionKey;
  secondaryEmotion?: EmotionKey | null;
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
  userDisplayName?: string | null;
  connectedServicesCount?: number;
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
  onWakeVision?: () => void;
  onSleepVision?: () => void;
  onToggleMasterMic: () => void;
  onUpdateSettings?: (patch: Partial<JarvisSettings>) => void;
  onInterruptSpeech: () => void;
  onEnterFloatingMode: () => void;
  onNavigate?: (section: NavSection) => void;
  onOpenEducation?: (tab?: EducationWorkspaceTab, subjectId?: string | null) => void;
  onQuickStartTeach?: (prompt: string) => void;
  onOpenDiagnostics?: () => void;
}

interface QuickAppEntry {
  id: string;
  label: string;
  keywords: string[];
  desktopApp: string;
  webUrl?: string;
  category: 'app' | 'workspace';
  navTarget?: NavSection;
}

const QUICK_APPS: QuickAppEntry[] = [
  { id: 'spotify', label: 'Spotify', keywords: ['music', 'song', 'spotify', 'audio'], desktopApp: 'Spotify', webUrl: 'https://open.spotify.com', category: 'app' },
  { id: 'vscode', label: 'VS Code', keywords: ['code', 'vscode', 'vs code', 'editor'], desktopApp: 'Visual Studio Code', category: 'app' },
  { id: 'chrome', label: 'Chrome', keywords: ['browser', 'chrome', 'web'], desktopApp: 'Google Chrome', webUrl: 'https://www.google.com', category: 'app' },
  { id: 'notepad', label: 'Notepad', keywords: ['notes', 'notepad', 'text'], desktopApp: 'Notepad', category: 'app' },
  { id: 'whatsapp', label: 'WhatsApp', keywords: ['whatsapp', 'chat', 'message'], desktopApp: 'WhatsApp', webUrl: 'https://web.whatsapp.com', category: 'app' },
  { id: 'discord', label: 'Discord', keywords: ['discord', 'voice', 'server'], desktopApp: 'Discord', webUrl: 'https://discord.com/app', category: 'app' },
  { id: 'telegram', label: 'Telegram', keywords: ['telegram', 'tg'], desktopApp: 'Telegram', webUrl: 'https://web.telegram.org', category: 'app' },
  { id: 'gmail', label: 'Gmail', keywords: ['gmail', 'email', 'mail', 'inbox'], desktopApp: 'Gmail', webUrl: 'https://mail.google.com', category: 'app' },
  { id: 'youtube', label: 'YouTube', keywords: ['youtube', 'video', 'watch'], desktopApp: 'YouTube', webUrl: 'https://www.youtube.com', category: 'app' },
  { id: 'github', label: 'GitHub', keywords: ['github', 'repo', 'git'], desktopApp: 'GitHub', webUrl: 'https://github.com', category: 'app' },
  { id: 'notion', label: 'Notion', keywords: ['notion', 'docs', 'wiki'], desktopApp: 'Notion', webUrl: 'https://www.notion.so', category: 'app' },
  { id: 'instagram', label: 'Instagram', keywords: ['instagram', 'ig'], desktopApp: 'Instagram', webUrl: 'https://www.instagram.com', category: 'app' },
  { id: 'x', label: 'X', keywords: ['twitter', 'x'], desktopApp: 'X', webUrl: 'https://x.com', category: 'app' },
  { id: 'nav-chat', label: 'Open Chat', keywords: ['chat', 'conversation', 'ask'], desktopApp: '', category: 'workspace', navTarget: 'chat' },
  { id: 'nav-education', label: 'Open Education', keywords: ['study', 'learn', 'education', 'tutor'], desktopApp: '', category: 'workspace', navTarget: 'education' },
  { id: 'nav-integrations', label: 'Open Integrations', keywords: ['integrations', 'apps', 'pc agent', 'pair'], desktopApp: '', category: 'workspace', navTarget: 'integrations' },
  { id: 'nav-memory', label: 'Open Memory', keywords: ['memory', 'saved', 'recall'], desktopApp: '', category: 'workspace', navTarget: 'memory' },
  { id: 'nav-settings', label: 'Open Settings', keywords: ['settings', 'preferences', 'neon', 'voice'], desktopApp: '', category: 'workspace', navTarget: 'settings' },
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function matchQuickAppFromCommand(text: string): QuickAppEntry | null {
  const cleaned = text.trim().toLowerCase();
  const match = /^(?:open|launch|start)\s+(.+)$/.exec(cleaned);
  if (!match) return null;
  const target = match[1].replace(/[.,!?]+$/, '').trim();
  return (
    QUICK_APPS.find(
      (app) =>
        app.category === 'app' &&
        (app.label.toLowerCase() === target ||
          app.desktopApp.toLowerCase() === target ||
          app.keywords.includes(target)),
    ) ?? null
  );
}

export const Dashboard: React.FC<DashboardProps> = (p) => {
  const [inputText, setInputText] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [pcAgentOnline, setPcAgentOnline] = useState<boolean>(false);
  const [dbModeLabel, setDbModeLabel] = useState<string>('Local SQLite');
  const [launchFeedback, setLaunchFeedback] = useState<{
    ok: boolean;
    text: string;
    webUrl?: string;
    label?: string;
  } | null>(null);
  const [voiceDockOpen, setVoiceDockOpen] = useState(false);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);

  // One-shot lightweight status check for PC Agent & database mode
  useEffect(() => {
    let active = true;
    void fetch('/api/database/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setDbModeLabel(data.neon?.connected ? 'Neon Cloud' : 'Local SQLite');
      })
      .catch(() => {});

    void fetch('/api/integrations/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setPcAgentOnline(Boolean(data.pcAgent?.online));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Global Ctrl/Cmd + K command & app launcher palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape' && paletteOpen) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen]);

  useEffect(() => {
    if (paletteOpen) {
      setPaletteQuery('');
      window.setTimeout(() => paletteInputRef.current?.focus(), 20);
    }
  }, [paletteOpen]);

  const launchApp = useCallback(
    async (entry: QuickAppEntry) => {
      if (entry.category === 'workspace' && entry.navTarget) {
        setPaletteOpen(false);
        p.onNavigate?.(entry.navTarget);
        return;
      }

      setLaunchFeedback({ ok: true, text: `Launching ${entry.label}...` });
      try {
        const res = await fetch('/api/v2/pc/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actionId: 'window.open_app',
            inputs: { app: entry.desktopApp },
            source: 'user',
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          backend?: string;
          resultSummary?: string;
        };
        if (res.ok && data.ok && data.backend === 'windows_daemon') {
          setLaunchFeedback({
            ok: true,
            text: data.resultSummary || `Sent open command for ${entry.label} to your Windows PC Agent.`,
          });
          setPaletteOpen(false);
          return;
        }
      } catch {
        // Fall back to web link notice below
      }

      if (entry.webUrl) {
        setLaunchFeedback({
          ok: true,
          text: `PC Agent is offline in web mode. Open ${entry.label} in a new tab:`,
          webUrl: entry.webUrl,
          label: `Open ${entry.label}`,
        });
      } else {
        setLaunchFeedback({
          ok: false,
          text: `${entry.label} requires the Windows PC Agent running locally (pair it in Integrations).`,
        });
      }
      setPaletteOpen(false);
    },
    [p],
  );

  const handleSubmit = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const text = inputText.trim();
      if (!text) return;
      setInputText('');

      const quickApp = matchQuickAppFromCommand(text);
      if (quickApp) {
        void launchApp(quickApp);
        return;
      }
      p.onSendMessage(text);
    },
    [inputText, launchApp, p],
  );

  const filteredPalette = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return QUICK_APPS;
    return QUICK_APPS.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.keywords.some((k) => k.includes(q)),
    );
  }, [paletteQuery]);

  const firstName = p.userDisplayName
    ? p.userDisplayName.split(/[\s@]/)[0]
    : null;

  const providerLabel = p.activeProviderInfo
    ? p.activeProviderInfo.provider === 'nvidia'
      ? 'NVIDIA Direct'
      : 'OpenRouter'
    : p.openRouterConfigured
      ? 'AI Ready'
      : 'No AI Key';

  const statusMeta = [
    providerLabel,
    dbModeLabel,
    pcAgentOnline ? 'PC Agent Connected' : 'Web Mode',
  ].join(' · ');

  const isSpeaking = p.sphereState === 'speaking' || p.voiceActive;

  const emotionProfile = useMemo(() => getEmotionProfile(p.emotion), [p.emotion]);
  const livePalette = useMemo(
    () =>
      resolveLiveSpherePalette({
        mode: p.settings.sphereAppearance?.mode ?? p.settings.sphereColorMode,
        emotion: p.emotion,
        customPalette: p.settings.sphereCustomPalette,
        appearance: p.settings.sphereAppearance,
        emotionFallback: {
          primary: emotionProfile.primary,
          secondary: emotionProfile.secondary,
          highlight: emotionProfile.highlight,
          core: emotionProfile.core,
          orbit: emotionProfile.orbit,
        },
        blendEmotion: p.secondaryEmotion ?? null,
        blendAmount: p.settings.sphereAppearance?.blendAmount ?? 0.28,
      }),
    [
      p.emotion,
      p.secondaryEmotion,
      p.settings.sphereAppearance,
      p.settings.sphereColorMode,
      p.settings.sphereCustomPalette,
      emotionProfile,
    ],
  );

  const hexToRgba = (hex: string, alpha: number) => {
    const clean = hex.replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = parseInt(full, 16);
    if (Number.isNaN(num)) return `rgba(124,58,237,${alpha})`;
    return `rgba(${(num >> 16) & 255},${(num >> 8) & 255},${num & 255},${alpha})`;
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#050508] text-[#F4F3F8]">
      {/* Subtle radial studio lighting synced live to sphere color */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-all duration-700 ease-out"
        style={{
          background: `radial-gradient(circle 540px at 50% 42%, ${hexToRgba(livePalette.primary, 0.16)}, transparent 68%), radial-gradient(circle 340px at 50% 44%, ${hexToRgba(livePalette.core, 0.09)}, transparent 70%)`,
        }}
      />

      {/* Minimal Top Bar */}
      <header className="relative z-10 flex h-14 shrink-0 items-center justify-between gap-6 border-b border-white/[0.06] px-6">
        <div className="flex min-w-0 items-center gap-3 text-[12.5px] text-[#9893AB]">
          <span className="truncate font-medium text-[#F4F3F8]">
            {getGreeting()}{firstName ? `, ${firstName}` : ''}
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-[#524E63]">·</span>
          <span className="hidden truncate sm:inline">{statusMeta}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3.5 text-[12.5px] font-medium text-[#E4E1EE] transition-colors hover:bg-white/[0.07] whitespace-nowrap shrink-0"
          >
            <Command className="h-3.5 w-3.5 transition-colors duration-500" style={{ color: livePalette.core }} />
            <span>Commands</span>
            <span className="hidden font-mono text-[11px] text-[#7D7794] sm:inline">Ctrl+K</span>
          </button>
          <button
            type="button"
            onClick={p.onEnterFloatingMode}
            title="Minimize to floating assistant"
            aria-label="Minimize to floating assistant"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-[#9893AB] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <Minimize2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Centered Stage */}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-between overflow-y-auto px-6 py-8">
        <div className="flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-6">
          {/* Dominant Hero: Living 3D Atomic Sphere */}
          <div className="relative flex h-[280px] w-[280px] sm:h-[330px] sm:w-[330px] items-center justify-center">
            <AtomicSphere
              emotion={p.emotion}
              blendEmotion={p.secondaryEmotion ?? undefined}
              state={p.sphereState}
              sizeMultiplier={p.settings.sphereSize}
              animationSpeed={p.settings.animationSpeed}
              brightness={p.settings.sphereBrightness}
              sphereOpacity={p.settings.sphereOpacity}
              energyPulse={p.settings.sphereEnergyPulse}
              colorMode={p.settings.sphereColorMode}
              customPalette={p.settings.sphereCustomPalette}
              appearance={p.settings.sphereAppearance}
              particleQuality={p.settings.particleQuality}
              reducedMotion={p.settings.reducedMotion}
              audioLevel={p.audioLevel}
              interactive
            />
          </div>

          {/* Live Emotion Color Cue + Status Caption */}
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex items-center gap-2 text-[11.5px] font-medium tracking-wide text-[#9893AB]">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full transition-colors duration-700"
                style={{ backgroundColor: livePalette.core }}
              />
              <span>
                {p.settings.sphereAppearance?.locked
                  ? `${p.settings.sphereAppearance.activePaletteName} · Locked`
                  : emotionProfile.label}
              </span>
            </div>
            <div className="min-h-[22px] text-[13px] text-[#9893AB]">
              {p.isGenerating
                ? p.liveTaskStatus?.stage || 'Thinking...'
                : p.voiceCaption || (p.micActive ? 'Listening...' : p.wakeStandbyActive ? 'Wake standby active' : 'Ask anything or type "open Spotify"')}
            </div>
          </div>

          {/* Error Notice */}
          {p.chatError && (
            <div
              role="alert"
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-red-500/25 bg-red-950/20 px-4 py-3 text-[13px] text-red-200"
            >
              <span className="min-w-0 flex-1">{p.chatError}</span>
              {p.chatErrorRetryable && p.onRetryLastError && (
                <button
                  type="button"
                  onClick={p.onRetryLastError}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-400/30 px-3 py-1.5 text-[12px] font-medium text-red-100 hover:bg-red-500/15 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Launch Feedback (Iframe-safe link instead of window.open) */}
          {launchFeedback && (
            <div
              className={`flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[13px] ${
                launchFeedback.ok
                  ? 'border-white/[0.1] bg-[#0F0E16] text-[#E4E1EE]'
                  : 'border-amber-500/25 bg-amber-950/20 text-amber-200'
              }`}
            >
              <span className="min-w-0 flex-1">{launchFeedback.text}</span>
              <div className="flex items-center gap-2 shrink-0">
                {launchFeedback.webUrl && (
                  <a
                    href={launchFeedback.webUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-3 py-1.5 text-[12px] font-medium text-[#09080E] hover:bg-white whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {launchFeedback.label || 'Open Link'}
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setLaunchFeedback(null)}
                  aria-label="Dismiss notice"
                  className="rounded-lg p-1 text-[#7D7794] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Assistant Reply Preview */}
          {p.replyVisible !== false && p.lastAssistantReply && (
            <div className="w-full max-h-[200px] overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0C0B12] px-5 py-4">
              <div className="prose prose-invert max-w-none text-[14px] leading-relaxed text-[#E4E1EE]">
                <MessageMarkdown content={p.lastAssistantReply} />
              </div>
              <div className="mt-3 flex items-center gap-4 text-[12px] text-[#8B86A0]">
                <button
                  type="button"
                  onClick={() => p.onNavigate?.('chat')}
                  className="inline-flex items-center gap-1 hover:text-white transition-colors"
                >
                  Continue in Chat
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                {p.onRegenerateLast && !p.isGenerating && (
                  <button
                    type="button"
                    onClick={p.onRegenerateLast}
                    className="inline-flex items-center gap-1 hover:text-white transition-colors"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Regenerate
                  </button>
                )}
                {isSpeaking && (
                  <button
                    type="button"
                    onClick={p.onInterruptSpeech}
                    className="inline-flex items-center gap-1 text-red-300 hover:text-red-200 transition-colors"
                  >
                    <VolumeX className="h-3.5 w-3.5" />
                    Stop Voice
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Pending Sensitive Memory Approvals */}
          {p.pendingSensitive && p.pendingSensitive.length > 0 && (
            <div className="w-full space-y-2">
              {p.pendingSensitive.map((item, idx) => (
                <div
                  key={`${item.title}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-950/15 px-4 py-3 text-[12.5px] text-amber-100"
                >
                  <span className="min-w-0 flex-1 truncate">
                    Save memory: {item.title}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void p.onApprovePending?.(idx)}
                      className="rounded-lg bg-white px-3 py-1 text-[12px] font-medium text-[#09080E]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => p.onDismissPending?.(idx)}
                      className="rounded-lg border border-white/[0.14] px-3 py-1 text-[12px] text-[#E4E1EE]"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Single Unified AI Command & Voice Bar */}
          <form onSubmit={handleSubmit} className="w-full">
            <div className="flex items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#0D0C14] p-2 transition-colors focus-within:border-white/[0.26]">
              <button
                type="button"
                onClick={p.onToggleConversationMic}
                aria-label={p.micActive ? 'Stop microphone' : 'Start voice input'}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                  p.micActive
                    ? 'bg-red-600 text-white hover:bg-red-500'
                    : 'text-[#9893AB] hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {p.micActive ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask VISION anything, or try &quot;open Spotify&quot;..."
                aria-label="Command or message"
                className="min-w-0 flex-1 bg-transparent px-2 text-[14.5px] text-[#F4F3F8] placeholder-[#6F6A82] outline-none"
              />

              {p.isGenerating ? (
                <button
                  type="button"
                  onClick={p.onCancelTask}
                  aria-label="Stop generation"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-red-600 px-4 text-[13px] font-medium text-white hover:bg-red-500 whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!inputText.trim()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#F4F3F8] px-4 text-[13px] font-medium text-[#09080E] transition-colors hover:bg-white disabled:bg-white/[0.08] disabled:text-[#635E75] whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              )}
            </div>
          </form>

          {/* Clean Quick Actions Row */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void launchApp(QUICK_APPS[0])}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3.5 text-[12.5px] text-[#C8C3D9] transition-colors hover:border-white/[0.18] hover:text-white whitespace-nowrap"
            >
              <Laptop className="h-3.5 w-3.5" />
              Open Spotify
            </button>
            <button
              type="button"
              onClick={() => void launchApp(QUICK_APPS[7])}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3.5 text-[12.5px] text-[#C8C3D9] transition-colors hover:border-white/[0.18] hover:text-white whitespace-nowrap"
            >
              <Mail className="h-3.5 w-3.5" />
              Open Gmail
            </button>
            <button
              type="button"
              onClick={() => p.onOpenEducation?.('dashboard')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3.5 text-[12.5px] text-[#C8C3D9] transition-colors hover:border-white/[0.18] hover:text-white whitespace-nowrap"
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Resume Study
            </button>
            <button
              type="button"
              onClick={() => p.onNavigate?.('integrations')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3.5 text-[12.5px] text-[#C8C3D9] transition-colors hover:border-white/[0.18] hover:text-white whitespace-nowrap"
            >
              <PlugZap className="h-3.5 w-3.5" />
              Integrations
            </button>
            <button
              type="button"
              onClick={() => setVoiceDockOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3.5 text-[12.5px] text-[#C8C3D9] transition-colors hover:border-white/[0.18] hover:text-white whitespace-nowrap"
            >
              <Mic className="h-3.5 w-3.5" />
              Voice Controls
            </button>
          </div>
        </div>

        {/* Optional Collapsible Voice Controls */}
        {voiceDockOpen && (
          <div className="mt-6 w-full max-w-2xl rounded-2xl border border-white/[0.08] bg-[#0C0B12] p-4">
            <VoiceInterface
              sphereState={p.sphereState}
              audioLevel={p.audioLevel}
              micActive={p.micActive}
              wakeStandbyActive={p.wakeStandbyActive}
              conversationActive={p.conversationActive}
              voiceActive={p.voiceActive}
              isGenerating={p.isGenerating}
              micPrivacyInfo={p.micPrivacyInfo}
              transportMode={p.transportMode}
              voiceCaption={p.voiceCaption}
              onSendMessage={p.onSendMessage}
              onToggleConversationMic={p.onToggleConversationMic}
              onToggleWakeStandby={p.onToggleWakeStandby}
              onToggleMasterMic={p.onToggleMasterMic}
              onInterruptSpeech={p.onInterruptSpeech}
              onEnterFloatingMode={p.onEnterFloatingMode}
            />
          </div>
        )}
      </div>

      {/* Conversation Drawer (preserved) */}
      <ConversationDrawer
        open={p.drawerOpen}
        threads={p.threads}
        activeThreadId={p.activeThreadId}
        isGenerating={p.isGenerating}
        pendingSensitive={p.pendingSensitive}
        onClose={p.onCloseDrawer}
        onSelectThread={p.onSelectThread}
        onCreateThread={p.onCreateThread}
        onRenameThread={p.onRenameThread}
        onDeleteThread={p.onDeleteThread}
        onImportThread={p.onImportThread}
        onSendMessage={p.onSendMessage}
        onStopGeneration={p.onCancelTask}
        onRegenerateLast={p.onRegenerateLast}
        onApprovePending={p.onApprovePending}
        onDismissPending={p.onDismissPending}
        onOpenEducation={p.onOpenEducation ? () => p.onOpenEducation?.() : undefined}
      />

      {/* Command & App Launcher Palette (Ctrl+K) */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[12vh] backdrop-blur-sm"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0C0B12] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-[#8B86A0]" />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filteredPalette.length > 0) {
                    e.preventDefault();
                    void launchApp(filteredPalette[0]);
                  }
                }}
                placeholder="Launch an app or jump to a section..."
                className="min-w-0 flex-1 bg-transparent text-[14px] text-[#F4F3F8] placeholder-[#6F6A82] outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="rounded-lg p-1 text-[#7D7794] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[340px] overflow-y-auto p-2">
              {filteredPalette.length === 0 ? (
                <div className="px-3 py-6 text-center text-[13px] text-[#7D7794]">
                  No matching app or command. Press Enter to ask in chat.
                </div>
              ) : (
                filteredPalette.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void launchApp(item)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left text-[13.5px] text-[#E4E1EE] transition-colors hover:bg-white/[0.06]"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {item.category === 'app' ? (
                        <Laptop className="h-4 w-4 shrink-0 text-[#9893AB]" />
                      ) : item.navTarget === 'settings' ? (
                        <Settings className="h-4 w-4 shrink-0 text-[#9893AB]" />
                      ) : (
                        <MessageSquare className="h-4 w-4 shrink-0 text-[#9893AB]" />
                      )}
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="shrink-0 text-[11.5px] text-[#7D7794]">
                      {item.category === 'app'
                        ? pcAgentOnline
                          ? 'Desktop App'
                          : item.webUrl
                            ? 'Web Link'
                            : 'Needs PC Agent'
                        : 'Navigate'}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
