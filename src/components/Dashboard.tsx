import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Camera,
  ChevronRight,
  Cpu,
  FolderOpen,
  Globe,
  HardDrive,
  LayoutGrid,
  Mail,
  Minus,
  Moon,
  Orbit,
  Play,
  Search,
  Sparkles,
  Square,
  X,
  Zap,
  MessageSquare,
  Compass,
  CalendarCheck,
  Chrome,
  Youtube,
  Music2,
  MessageCircle,
  Brain,
  Hand,
  Mic,
  MicOff,
  MousePointer2,
  RotateCcw,
  SlidersHorizontal,
  Sun,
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
import type { VisionSphereSignal } from '../types/vision';
import type { EducationWorkspaceTab } from '../types/education';
import { getEducationSnapshot } from '../services/education/educationClient';
import { sphereControlService, type SphereControlState } from '../services/spatial/sphereControlService';
import { AtomicSphere } from './sphere/AtomicSphere';
import { ConversationDrawer } from './chat/ConversationDrawer';
import { MessageMarkdown } from './chat/MessageMarkdown';
import { VoiceInterface } from './VoiceInterface';

import heroBackdropImg from '../assets/images/hero_cosmic_backdrop_1797882695379.jpg';
import cardEducationImg from '../assets/images/card_education_1797882693548.jpg';
import cardVisionImg from '../assets/images/card_vision_1797882693460.jpg';
import cardAutomationImg from '../assets/images/card_automation_1797882693713.jpg';
import cardSpatialImg from '../assets/images/card_spatial_1797882694240.jpg';
import cardIntegrationsImg from '../assets/images/card_integrations_1797882694074.jpg';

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
  userDisplayName?: string | null;
  connectedServicesCount?: number;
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
  onWakeVision?: () => void;
  onSleepVision?: () => void;
  onToggleMasterMic: () => void;
  onUpdateSettings?: (patch: Partial<JarvisSettings>) => void;
  onInterruptSpeech: () => void;
  onEnterFloatingMode: () => void;
  onNavigate?: (section: NavSection) => void;
  onOpenHologram?: () => void;
  onOpenAr?: () => void;
  onOpenEducation?: (tab?: EducationWorkspaceTab, subjectId?: string | null) => void;
  onQuickStartTeach?: (prompt: string) => void;
  onOpenDiagnostics?: () => void;
  onToggleCamera?: () => void;
}

interface SystemMetricsSnapshot {
  cpuPct: number;
  ramPct: number;
  usedRamGb: number;
  totalRamGb: number;
  cpuCores: number;
  uptimeHours: number;
  platform: string;
}

interface CredStatusMap {
  [key: string]: { configured?: boolean } | undefined;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

const RingGauge: React.FC<{
  value: number;
  label: string;
  sublabel?: string;
  strokeColor: string;
  glowColor: string;
}> = ({ value, label, sublabel, strokeColor, glowColor }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const r = 29;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-[74px] w-[74px] items-center justify-center">
        <svg className="h-full w-full -rotate-90" viewBox="0 0 74 74" aria-hidden="true">
          <circle
            cx="37"
            cy="37"
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="5"
          />
          <circle
            cx="37"
            cy="37"
            r={r}
            fill="none"
            stroke={strokeColor}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            style={{ filter: `drop-shadow(0 0 6px ${glowColor})` }}
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-[var(--font-display)] text-[17px] font-semibold tracking-tight text-white tabular-nums">
            {clamped}%
          </span>
        </div>
      </div>
      <span className="mt-1.5 text-[11px] font-medium text-[#C8C3D9]">{label}</span>
      {sublabel && (
        <span className="text-[10px] text-[#7D7794] tabular-nums">{sublabel}</span>
      )}
    </div>
  );
};

export const Dashboard: React.FC<DashboardProps> = (p) => {
  const [disintegration, setDisintegration] = useState(0);
  const [metrics, setMetrics] = useState<SystemMetricsSnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [configuredMap, setConfiguredMap] = useState<CredStatusMap>({});
  const [pcAgentOnline, setPcAgentOnline] = useState<boolean>(false);
  const [actionToast, setActionToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showVoiceDock, setShowVoiceDock] = useState(false);
  const [showSphereControls, setShowSphereControls] = useState(false);
  const [sphereHandCtrl, setSphereHandCtrl] = useState<SphereControlState>(() =>
    sphereControlService.getState(),
  );

  useEffect(() => sphereControlService.subscribe(setSphereHandCtrl), []);

  const primaryWakePhrase = useMemo(
    () => (p.settings.wakePhrases?.[0] || 'vision').trim(),
    [p.settings.wakePhrases],
  );

  const patchAppearance = useCallback(
    (patch: Partial<JarvisSettings['sphereAppearance']>) => {
      p.onUpdateSettings?.({
        sphereAppearance: {
          ...p.settings.sphereAppearance,
          ...patch,
        },
      });
    },
    [p],
  );

  const handleResetSpherePhysics = useCallback(() => {
    setDisintegration(0);
    sphereControlService.release();
    p.onUpdateSettings?.({
      sphereSize: 1.0,
      animationSpeed: 1.0,
      sphereBrightness: 1.05,
      sphereEnergyPulse: 1.0,
      cursorFollowEnabled: true,
      reducedMotion: false,
      sphereColorMode: 'automatic',
      sphereAppearance: {
        ...p.settings.sphereAppearance,
        orbitalSpeed: 1.0,
        particleDensity: 0.85,
        glowIntensity: 1.0,
      },
    });
  }, [p]);

  const eduSnapshot = useMemo(() => {
    try {
      return getEducationSnapshot();
    } catch {
      return null;
    }
  }, []);

  const firstName = useMemo(() => {
    const raw = (p.userDisplayName ?? '').trim();
    if (!raw) return '';
    return raw.split(/\s+/)[0].replace(/[^a-zA-Z0-9'-]/g, '');
  }, [p.userDisplayName]);

  const loadTelemetry = useCallback(async () => {
    try {
      const [diagRes, credRes, healthRes] = await Promise.all([
        fetch('/api/v2/pc/system/diagnose').catch(() => null),
        fetch('/api/credentials').catch(() => null),
        fetch('/api/integrations/health').catch(() => null),
      ]);

      if (diagRes?.ok) {
        const d = (await diagRes.json()) as {
          metrics?: {
            cpuBusyPctEstimate?: number;
            ramUsedPct?: number;
            usedRamGb?: number;
            totalRamGb?: number;
            cpuCores?: number;
            uptimeHours?: number;
            platform?: string;
          };
        };
        if (d.metrics) {
          const cpu = Math.max(0, Math.min(100, Math.round(d.metrics.cpuBusyPctEstimate ?? 0)));
          const ram = Math.max(0, Math.min(100, Math.round(d.metrics.ramUsedPct ?? 0)));
          setMetrics({
            cpuPct: cpu,
            ramPct: ram,
            usedRamGb: Number((d.metrics.usedRamGb ?? 0).toFixed(1)),
            totalRamGb: Number((d.metrics.totalRamGb ?? 0).toFixed(1)),
            cpuCores: d.metrics.cpuCores ?? 0,
            uptimeHours: Number((d.metrics.uptimeHours ?? 0).toFixed(1)),
            platform: d.metrics.platform ?? 'Desktop',
          });
          setCpuHistory((prev) => [...prev.slice(-15), cpu]);
        }
      }

      if (credRes?.ok) {
        const c = (await credRes.json()) as { providers?: CredStatusMap };
        if (c.providers) setConfiguredMap(c.providers);
      }

      if (healthRes?.ok) {
        const h = (await healthRes.json()) as { items?: Array<{ id?: string; state?: string }> };
        const pc = h.items?.find((it) => it.id === 'pc_agent');
        setPcAgentOnline(pc?.state === 'connected');
      }
    } catch {
      // Quietly keep last valid snapshot
    }
  }, []);

  useEffect(() => {
    void loadTelemetry();
    const id = window.setInterval(() => void loadTelemetry(), 10000);
    return () => window.clearInterval(id);
  }, [loadTelemetry]);

  useEffect(() => {
    if (!actionToast) return;
    const t = window.setTimeout(() => setActionToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [actionToast]);

  const runDesktopAction = useCallback(
    async (label: string, actionId: string, inputs: Record<string, unknown>) => {
      setBusyAction(label);
      try {
        const res = await fetch('/api/v2/pc/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actionId, inputs }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          resultSummary?: string;
          error?: string;
        };
        setActionToast({
          ok: Boolean(data.ok),
          text:
            data.resultSummary ||
            data.error ||
            (data.ok ? `${label} executed.` : `PC Agent offline — start pc_agent/daemon.py to run ${label}.`),
        });
      } catch {
        setActionToast({
          ok: false,
          text: 'Could not reach desktop control service.',
        });
      } finally {
        setBusyAction(null);
      }
    },
    [],
  );

  const go = (section: NavSection) => p.onNavigate?.(section);

  const activeThread = p.threads.find((t) => t.id === p.activeThreadId) ?? p.threads[0];
  const connectedCount = useMemo(() => {
    if (typeof p.connectedServicesCount === 'number') return p.connectedServicesCount;
    return Object.values(configuredMap).filter((v) => v?.configured).length;
  }, [configuredMap, p.connectedServicesCount]);

  // Real learning summary from Education snapshot
  const learningSummary = useMemo(() => {
    const subjects = eduSnapshot?.subjects ?? [];
    const primarySubject =
      subjects.find((s) => s.id === eduSnapshot?.activeSubjectId) ?? subjects[0] ?? null;
    const subjectLessons = primarySubject
      ? primarySubject.units.flatMap((u) => u.lessons)
      : subjects.flatMap((s) => s.units.flatMap((u) => u.lessons));
    if (subjectLessons.length > 0) {
      const doneLessons = subjectLessons.filter(
        (l) => l.status === 'understood' || Boolean(l.completedAt),
      ).length;
      const pct = Math.round((doneLessons / subjectLessons.length) * 100);
      return {
        pct,
        doneLessons,
        totalLessons: subjectLessons.length,
        activeSubject: primarySubject?.title ?? 'No active course yet',
      };
    }
    const planItems = eduSnapshot?.studyPlan ?? [];
    const totalLessons = planItems.length;
    const doneLessons = planItems.filter((item) => item.completed).length;
    const pct = totalLessons > 0 ? Math.round((doneLessons / totalLessons) * 100) : 0;
    const activeSubject = primarySubject?.title ?? 'No active course yet';
    return { pct, doneLessons, totalLessons, activeSubject };
  }, [eduSnapshot]);

  const serviceTiles = [
    {
      id: 'gmail',
      label: 'Gmail',
      icon: Mail,
      color: '#EF4444',
      active: Boolean(p.userDisplayName),
      onClick: () => go('integrations'),
    },
    {
      id: 'drive',
      label: 'Drive',
      icon: HardDrive,
      color: '#60A5FA',
      active: Boolean(p.userDisplayName),
      onClick: () => go('integrations'),
    },
    {
      id: 'youtube',
      label: 'YouTube',
      icon: Youtube,
      color: '#F43F5E',
      active: Boolean(configuredMap.youtube_api?.configured),
      onClick: () => go('integrations'),
    },
    {
      id: 'spotify',
      label: 'Spotify',
      icon: Music2,
      color: '#22C55E',
      active: Boolean(configuredMap.spotify_client_id?.configured),
      onClick: () => go('integrations'),
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      icon: MessageCircle,
      color: '#4ADE80',
      active: Boolean(configuredMap.whatsapp_token?.configured),
      onClick: () => go('integrations'),
    },
    {
      id: 'chrome',
      label: 'Chrome',
      icon: Chrome,
      color: '#A78BFA',
      active: pcAgentOnline,
      onClick: () => void runDesktopAction('Open Chrome', 'window.open_app', { app: 'Chrome' }),
    },
  ];

  const featureCards = [
    {
      id: 'education',
      title: 'Education',
      subtitle: 'Learn. Understand. Master.',
      image: cardEducationImg,
      accent: 'hover:border-blue-400/50 hover:shadow-[0_0_24px_rgba(59,130,246,0.18)]',
      onClick: () => p.onOpenEducation?.('dashboard'),
    },
    {
      id: 'vision',
      title: 'Vision',
      subtitle: 'See. Recognise. Analyse.',
      image: cardVisionImg,
      accent: 'hover:border-violet-400/50 hover:shadow-[0_0_24px_rgba(168,85,247,0.2)]',
      onClick: () => go('vision'),
    },
    {
      id: 'automation',
      title: 'Automation',
      subtitle: 'Control. Organise. Simplify.',
      image: cardAutomationImg,
      accent: 'hover:border-sky-400/50 hover:shadow-[0_0_24px_rgba(56,189,248,0.18)]',
      onClick: () => go('automation'),
    },
    {
      id: 'spatial',
      title: 'Spatial',
      subtitle: 'Interact. Explore. Experience.',
      image: cardSpatialImg,
      accent: 'hover:border-fuchsia-400/50 hover:shadow-[0_0_24px_rgba(217,70,239,0.2)]',
      onClick: () => p.onOpenHologram?.(),
    },
    {
      id: 'integrations',
      title: 'Integrations',
      subtitle: 'Connect. Sync. Perform.',
      image: cardIntegrationsImg,
      accent: 'hover:border-rose-400/50 hover:shadow-[0_0_24px_rgba(244,63,94,0.2)]',
      onClick: () => go('integrations'),
    },
  ];

  const quickActions = [
    {
      id: 'chrome',
      label: 'Open Chrome',
      icon: Chrome,
      color: 'text-sky-400',
      onClick: () => void runDesktopAction('Open Chrome', 'window.open_app', { app: 'Chrome' }),
    },
    {
      id: 'spotify',
      label: 'Play Spotify',
      icon: Play,
      color: 'text-emerald-400',
      onClick: () => void runDesktopAction('Open Spotify', 'window.open_app', { app: 'Spotify' }),
    },
    {
      id: 'gmail',
      label: 'Check Gmail',
      icon: Mail,
      color: 'text-rose-400',
      onClick: () => go('integrations'),
    },
    {
      id: 'lesson',
      label: 'Start a Lesson',
      icon: BookOpen,
      color: 'text-violet-400',
      onClick: () => p.onOpenEducation?.('lessons'),
    },
    {
      id: 'screenshot',
      label: 'Take Screenshot',
      icon: Camera,
      color: 'text-fuchsia-400',
      onClick: () => void runDesktopAction('Take Screenshot', 'system.screenshot', { target: 'full' }),
    },
    {
      id: 'files',
      label: 'Open Files',
      icon: FolderOpen,
      color: 'text-blue-400',
      onClick: () => void runDesktopAction('Open File Explorer', 'window.open_app', { app: 'File Explorer' }),
    },
  ];

  const sparklinePoints = useMemo(() => {
    const pts = cpuHistory.length >= 2 ? cpuHistory : [metrics?.cpuPct ?? 12, metrics?.cpuPct ?? 12];
    const max = Math.max(40, ...pts);
    return pts
      .map((val, idx) => {
        const x = (idx / Math.max(1, pts.length - 1)) * 64;
        const y = 20 - (val / max) * 18;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [cpuHistory, metrics?.cpuPct]);

  const cpuPct = metrics?.cpuPct ?? 0;
  const ramPct = metrics?.ramPct ?? 0;
  const loadRingPct = metrics ? Math.min(100, Math.round((cpuPct + ramPct) / 2)) : 0;

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#030208] text-[#F4F3F8]">
      {/* Cosmic Backdrop Layer (crimson left waves + soft violet nebula) */}
      <img
        src={heroBackdropImg}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-80"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 52% 48% at 44% 46%, rgba(139,92,246,0.18), transparent 72%), radial-gradient(ellipse 38% 58% at 2% 52%, rgba(220,38,38,0.16), transparent 68%), linear-gradient(180deg, rgba(3,2,8,0.38) 0%, rgba(3,2,8,0.18) 45%, rgba(3,2,8,0.88) 100%)',
        }}
      />

      {/* TOP HUD BAR */}
      <header className="relative z-20 flex h-[68px] shrink-0 items-center justify-between gap-4 border-b border-white/[0.06] bg-[#06030D]/55 px-5 backdrop-blur-xl lg:px-7">
        {/* Left: Waveform Trigger + Greeting */}
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            onClick={p.onToggleConversationMic}
            title={p.micActive ? 'Mute voice input' : 'Talk to VISION'}
            aria-label={p.micActive ? 'Mute voice input' : 'Talk to VISION'}
            className={`group flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition ${
              p.micActive
                ? 'border-red-500/80 bg-red-500/20 shadow-[0_0_22px_rgba(239,68,68,0.4)]'
                : 'border-red-500/45 bg-red-500/10 hover:border-red-400 hover:bg-red-500/20'
            }`}
          >
            <div className="flex items-center gap-[3px]">
              {[0.45, 0.9, 0.6, 1, 0.55].map((h, i) => (
                <span
                  key={i}
                  className={`w-[2.5px] rounded-full bg-red-400 transition-transform ${
                    p.micActive || p.isGenerating ? 'animate-pulse' : ''
                  }`}
                  style={{ height: `${Math.round(h * 16 + p.audioLevel * 6)}px` }}
                />
              ))}
            </div>
          </button>

          <div className="min-w-0">
            <h1 className="truncate font-[var(--font-display)] text-[19px] font-medium tracking-tight text-white">
              {getGreeting()}
              {firstName ? `, ${firstName}` : ''}
            </h1>
            <p className="truncate text-[12px] text-[#A29BB8]">
              {p.isGenerating
                ? 'Thinking through your request…'
                : 'What shall we explore today?'}
            </p>
          </div>
        </div>

        {/* Right: Live Status Controls + Window Actions */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => (p.onToggleCamera ? p.onToggleCamera() : go('vision'))}
            className="hidden items-center gap-2.5 rounded-xl border border-white/[0.09] bg-[#0B0715]/80 px-3 py-2 text-left transition hover:border-emerald-400/40 xl:flex whitespace-nowrap shrink-0"
          >
            <span
              className={`grid h-7 w-7 place-items-center rounded-lg ${
                p.cameraActive
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-white/[0.06] text-[#9E97B4]'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
            </span>
            <span className="leading-tight">
              <span className="block text-[11px] font-medium text-white">VISION Camera</span>
              <span
                className={`block text-[10px] ${
                  p.cameraActive ? 'text-emerald-400' : 'text-[#847D9B]'
                }`}
              >
                {p.cameraActive ? 'Active' : 'Standby'}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => go('integrations')}
            className="hidden items-center gap-2.5 rounded-xl border border-white/[0.09] bg-[#0B0715]/80 px-3 py-2 text-left transition hover:border-violet-400/45 lg:flex whitespace-nowrap shrink-0"
          >
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-500/15 text-violet-300">
              <Globe className="h-3.5 w-3.5" />
            </span>
            <span className="leading-tight">
              <span className="block text-[11px] font-medium text-white">Connected</span>
              <span className="block text-[10px] text-violet-300 tabular-nums">
                {connectedCount} {connectedCount === 1 ? 'Service' : 'Services'}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => (p.onOpenDiagnostics ? p.onOpenDiagnostics() : go('diagnostics'))}
            className="hidden items-center gap-3 rounded-xl border border-white/[0.09] bg-[#0B0715]/80 px-3.5 py-2 text-left transition hover:border-fuchsia-400/40 md:flex whitespace-nowrap shrink-0"
            title="Open live diagnostics"
          >
            <div className="space-y-0.5 text-[10.5px] tabular-nums">
              <div className="flex items-center gap-2 text-[#A8A1BF]">
                <span>CPU</span>
                <span className="font-mono text-white">{metrics ? `${cpuPct}%` : '—'}</span>
              </div>
              <div className="flex items-center gap-2 text-[#A8A1BF]">
                <span>RAM</span>
                <span className="font-mono text-white">{metrics ? `${ramPct}%` : '—'}</span>
              </div>
            </div>
            <svg width="64" height="22" viewBox="0 0 64 22" className="hidden xl:block" aria-hidden="true">
              <polyline
                fill="none"
                stroke="#A855F7"
                strokeWidth="1.75"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={sparklinePoints}
              />
            </svg>
          </button>

          <div className="flex items-center gap-1.5 pl-1">
            <button
              type="button"
              onClick={() => go('chat')}
              aria-label="Search conversations"
              className="grid h-9 w-9 place-items-center rounded-full border border-white/[0.09] bg-[#0B0715]/80 text-[#C8C3D9] transition hover:border-white/25 hover:text-white"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => go('activity')}
              aria-label="Notifications and activity"
              className="grid h-9 w-9 place-items-center rounded-full border border-white/[0.09] bg-[#0B0715]/80 text-[#C8C3D9] transition hover:border-white/25 hover:text-white"
            >
              <Bell className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={p.onEnterFloatingMode}
              title="Float mini sphere"
              aria-label="Float mini sphere"
              className="hidden h-8 w-8 place-items-center rounded-full border border-white/[0.09] bg-[#0B0715]/80 text-[#B3ACC7] transition hover:border-white/25 hover:text-white sm:grid"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowVoiceDock((v) => !v)}
              title="Toggle voice input bar"
              aria-label="Toggle voice input bar"
              className={`hidden h-8 w-8 place-items-center rounded-full border bg-[#0B0715]/80 transition sm:grid ${
                showVoiceDock
                  ? 'border-violet-400/60 text-violet-300'
                  : 'border-white/[0.09] text-[#B3ACC7] hover:border-white/25 hover:text-white'
              }`}
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={p.onToggleDrawer}
              title="Open quick chat drawer"
              aria-label="Open quick chat drawer"
              className="hidden h-8 w-8 place-items-center rounded-full border border-red-500/50 bg-red-500/15 text-red-300 transition hover:bg-red-500/30 hover:text-white sm:grid"
            >
              <MessageSquare className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Action Feedback Toast */}
      {actionToast && (
        <div
          role="status"
          className={`fixed right-6 top-[78px] z-50 flex max-w-sm items-start justify-between gap-3 rounded-xl border px-4 py-3 text-[12px] shadow-2xl backdrop-blur-xl ${
            actionToast.ok
              ? 'border-emerald-400/40 bg-[#061812]/90 text-emerald-100'
              : 'border-amber-400/35 bg-[#19110A]/92 text-amber-100'
          }`}
        >
          <span>{actionToast.text}</span>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
            aria-label="Dismiss message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* MAIN DESKTOP CANVAS */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-4 pt-3 lg:px-7">
        <div className="mx-auto grid w-full max-w-[1600px] flex-1 gap-4 xl:grid-cols-[minmax(0,1fr)_316px]">
          {/* CENTER COLUMN: Hero Orb Stage + 5 Feature Cards + Utility Dock */}
          <div className="flex min-h-0 flex-col gap-4">
            {/* Hero Orb Stage */}
            <section className="relative min-h-[380px] flex-1 overflow-hidden rounded-2xl border border-white/[0.06]">
              {/* Interactive 3D AtomicSphere */}
              <div className="absolute inset-0 md:left-[18%]">
                <AtomicSphere
                  emotion={p.emotion}
                  state={p.sphereState}
                  sizeMultiplier={Math.max(1.02, p.settings.sphereSize)}
                  animationSpeed={p.settings.animationSpeed}
                  brightness={p.settings.sphereBrightness}
                  sphereOpacity={p.settings.sphereOpacity}
                  energyPulse={p.settings.sphereEnergyPulse}
                  colorMode={p.settings.sphereColorMode}
                  customPalette={p.settings.sphereCustomPalette}
                  appearance={p.settings.sphereAppearance}
                  performanceMode={p.settings.sphereAppearance?.performanceMode}
                  particleQuality={p.settings.particleQuality}
                  reducedMotion={p.settings.reducedMotion}
                  mouseSensitivity={p.settings.mouseSensitivity}
                  cursorFollow={p.settings.cursorFollowEnabled}
                  audioLevel={p.audioLevel}
                  disintegration={disintegration}
                  interactive
                  onDisintegrationChange={setDisintegration}
                  onResetView={handleResetSpherePhysics}
                  visionSignal={p.visionSignal}
                  brainCue={p.brainCue}
                  variant="hero"
                />
              </div>

              {/* Top-Right Sphere & Physics Toggle */}
              <div className="absolute right-3.5 top-3.5 z-30 flex items-center gap-2">
                {sphereHandCtrl.active && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-[#051711]/85 px-2.5 py-1 text-[10.5px] font-medium text-emerald-300 backdrop-blur-xl">
                    <Hand className="h-3 w-3" />
                    Hand Control
                  </span>
                )}
                {disintegration > 0.02 && (
                  <button
                    type="button"
                    onClick={() => setDisintegration(0)}
                    className="inline-flex items-center gap-1 rounded-full border border-violet-400/35 bg-[#120A1E]/85 px-2.5 py-1 text-[10.5px] text-violet-200 backdrop-blur-xl transition hover:border-violet-300/60"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reassemble ({Math.round(disintegration * 100)}%)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSphereControls((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11.5px] font-medium backdrop-blur-xl transition ${
                    showSphereControls
                      ? 'border-red-500/70 bg-[#220B16]/90 text-white shadow-[0_0_16px_rgba(239,68,68,0.28)]'
                      : 'border-white/[0.14] bg-[#0B0615]/80 text-[#E4DDF5] hover:border-violet-400/50 hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-red-400" />
                  Sphere Physics
                </button>
              </div>

              {/* Collapsible Sphere & Physics Control Drawer */}
              {showSphereControls && (
                <div className="absolute right-3.5 top-14 z-30 w-[276px] max-w-[calc(100%-28px)] max-h-[calc(100%-68px)] overflow-y-auto rounded-2xl border border-violet-400/25 bg-[#080412]/92 p-4 shadow-2xl backdrop-blur-2xl">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                    <div>
                      <h3 className="text-[12.5px] font-semibold text-white">Sphere &amp; Physics</h3>
                      <p className="text-[10px] text-[#9891AF]">
                        Drag to orbit · Scroll to scatter
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleResetSpherePhysics}
                        title="Reset sphere physics"
                        aria-label="Reset sphere physics"
                        className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-1.5 text-[#C4BED6] hover:border-white/[0.2] hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSphereControls(false)}
                        aria-label="Close sphere controls"
                        className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-1.5 text-[#C4BED6] hover:border-white/[0.2] hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Quick Control Buttons */}
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        sphereHandCtrl.active
                          ? sphereControlService.release()
                          : sphereControlService.activate()
                      }
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        sphereHandCtrl.active
                          ? 'border-emerald-400/55 bg-emerald-500/20 text-emerald-200'
                          : 'border-white/[0.1] bg-white/[0.03] text-[#D4CEE5] hover:border-white/[0.22]'
                      }`}
                    >
                      <Hand className="h-3.5 w-3.5" />
                      {sphereHandCtrl.active ? 'Release Hand' : 'Hand Control'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        p.onUpdateSettings?.({
                          cursorFollowEnabled: !p.settings.cursorFollowEnabled,
                        })
                      }
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        p.settings.cursorFollowEnabled
                          ? 'border-violet-400/55 bg-violet-500/20 text-violet-100'
                          : 'border-white/[0.1] bg-white/[0.03] text-[#D4CEE5] hover:border-white/[0.22]'
                      }`}
                    >
                      <MousePointer2 className="h-3.5 w-3.5" />
                      Cursor Follow
                    </button>
                  </div>

                  {/* Color Mode Toggle */}
                  <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-black/35 p-0.5 text-[10.5px]">
                    {([
                      ['gradient', 'Gradient'],
                      ['automatic', 'Auto Emotion'],
                    ] as const).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => p.onUpdateSettings?.({ sphereColorMode: mode })}
                        className={`rounded-md py-1 font-medium transition ${
                          p.settings.sphereColorMode === mode
                            ? 'bg-red-500/25 text-white'
                            : 'text-[#9891AF] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Physics Sliders */}
                  <div className="mt-3.5 space-y-2.5">
                    {[
                      {
                        label: 'Scatter / Disintegration',
                        value: `${Math.round(disintegration * 100)}%`,
                        min: 0,
                        max: 1,
                        step: 0.02,
                        raw: disintegration,
                        onChange: (v: number) => setDisintegration(v),
                      },
                      {
                        label: 'Sphere Size',
                        value: `${p.settings.sphereSize.toFixed(2)}×`,
                        min: 0.7,
                        max: 1.35,
                        step: 0.05,
                        raw: p.settings.sphereSize,
                        onChange: (v: number) => p.onUpdateSettings?.({ sphereSize: v }),
                      },
                      {
                        label: 'Animation Speed',
                        value: `${p.settings.animationSpeed.toFixed(2)}×`,
                        min: 0.4,
                        max: 1.8,
                        step: 0.05,
                        raw: p.settings.animationSpeed,
                        onChange: (v: number) => p.onUpdateSettings?.({ animationSpeed: v }),
                      },
                      {
                        label: 'Orbital Speed',
                        value: `${(p.settings.sphereAppearance?.orbitalSpeed ?? 1).toFixed(2)}×`,
                        min: 0.2,
                        max: 2.5,
                        step: 0.05,
                        raw: p.settings.sphereAppearance?.orbitalSpeed ?? 1,
                        onChange: (v: number) => patchAppearance({ orbitalSpeed: v }),
                      },
                      {
                        label: 'Particle Density',
                        value: `${Math.round((p.settings.sphereAppearance?.particleDensity ?? 0.85) * 100)}%`,
                        min: 0.2,
                        max: 1,
                        step: 0.05,
                        raw: p.settings.sphereAppearance?.particleDensity ?? 0.85,
                        onChange: (v: number) => patchAppearance({ particleDensity: v }),
                      },
                      {
                        label: 'Energy Pulse',
                        value: `${p.settings.sphereEnergyPulse.toFixed(2)}×`,
                        min: 0.3,
                        max: 1.8,
                        step: 0.05,
                        raw: p.settings.sphereEnergyPulse,
                        onChange: (v: number) => p.onUpdateSettings?.({ sphereEnergyPulse: v }),
                      },
                      {
                        label: 'Glow Intensity',
                        value: `${(p.settings.sphereAppearance?.glowIntensity ?? 1).toFixed(2)}×`,
                        min: 0.2,
                        max: 2.0,
                        step: 0.05,
                        raw: p.settings.sphereAppearance?.glowIntensity ?? 1,
                        onChange: (v: number) => patchAppearance({ glowIntensity: v }),
                      },
                      {
                        label: 'Brightness',
                        value: `${p.settings.sphereBrightness.toFixed(2)}×`,
                        min: 0.55,
                        max: 1.35,
                        step: 0.05,
                        raw: p.settings.sphereBrightness,
                        onChange: (v: number) => p.onUpdateSettings?.({ sphereBrightness: v }),
                      },
                    ].map((item) => (
                      <div key={item.label}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#C8C3D9]">{item.label}</span>
                          <span className="font-mono tabular-nums text-[#9891AF]">{item.value}</span>
                        </div>
                        <input
                          type="range"
                          min={item.min}
                          max={item.max}
                          step={item.step}
                          value={item.raw}
                          onChange={(e) => item.onChange(Number(e.target.value))}
                          className="mt-1 h-1 w-full cursor-pointer appearance-none rounded-full bg-white/[0.12] accent-[#DC2626]"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Reduced Motion Toggle */}
                  <button
                    type="button"
                    onClick={() =>
                      p.onUpdateSettings?.({ reducedMotion: !p.settings.reducedMotion })
                    }
                    className="mt-3 flex w-full items-center justify-between border-t border-white/[0.08] pt-2.5 text-[11px] text-[#C8C3D9]"
                  >
                    <span>Reduced Motion</span>
                    <span
                      className={`h-4 w-7 rounded-full transition ${
                        p.settings.reducedMotion ? 'bg-red-500' : 'bg-white/[0.15]'
                      } relative inline-flex items-center`}
                    >
                      <span
                        className={`h-3 w-3 rounded-full bg-white transition-transform ${
                          p.settings.reducedMotion ? 'translate-x-3.5' : 'translate-x-0.5'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              )}

              {/* Left Brand Typography Overlay + Direct Voice Rec / Wake / Sleep Controls */}
              <div className="pointer-events-none relative z-20 flex h-full flex-col justify-center px-3 py-6 sm:px-6 md:max-w-[390px]">
                <h2 className="font-[var(--font-display)] text-[clamp(2.4rem,4.1vw,3.6rem)] font-light tracking-[0.24em] text-white drop-shadow-[0_0_24px_rgba(168,85,247,0.28)]">
                  VISION
                </h2>
                <p className="mt-1 font-[var(--font-display)] text-[12px] font-medium tracking-[0.36em] text-[#DDD6FE]">
                  THINK <span className="text-red-400">·</span> SEE{' '}
                  <span className="text-red-400">·</span> ACT
                </p>
                <p className="mt-3 max-w-[260px] text-[13px] leading-relaxed text-[#C4BED6]">
                  Your intelligent companion for a smarter, more connected life.
                </p>

                {/* Voice Recognition + Wake ("vision") + Sleep Controls */}
                <div className="pointer-events-auto mt-5 flex flex-wrap items-center gap-2">
                  {/* Voice Rec (Talk / Stop Mic) */}
                  <button
                    type="button"
                    onClick={p.onToggleConversationMic}
                    className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-[11.5px] font-medium backdrop-blur-xl transition ${
                      p.conversationActive
                        ? 'border-red-400/80 bg-red-600/35 text-white shadow-[0_0_20px_rgba(239,68,68,0.45)]'
                        : !p.settings.masterMicEnabled
                          ? 'border-white/[0.1] bg-[#140B14]/70 text-[#8D86A3]'
                          : 'border-red-500/50 bg-[#1B0912]/80 text-white hover:border-red-400/80 hover:bg-red-600/25'
                    }`}
                  >
                    {p.conversationActive ? (
                      <Mic className="h-3.5 w-3.5 animate-pulse text-red-300" />
                    ) : !p.settings.masterMicEnabled ? (
                      <MicOff className="h-3.5 w-3.5 text-[#8D86A3]" />
                    ) : (
                      <Mic className="h-3.5 w-3.5 text-red-400" />
                    )}
                    {p.conversationActive ? 'Listening…' : 'Voice Rec'}
                  </button>

                  {/* Wake Button ("vision") */}
                  <button
                    type="button"
                    onClick={() => (p.onWakeVision ? p.onWakeVision() : p.onToggleWakeStandby())}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-[11.5px] font-medium backdrop-blur-xl transition ${
                      p.wakeStandbyActive && p.sphereState !== 'sleeping'
                        ? 'border-emerald-400/65 bg-emerald-950/65 text-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.28)]'
                        : 'border-violet-400/40 bg-[#100A1D]/80 text-[#E5E0F5] hover:border-violet-300/70 hover:text-white'
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5 text-emerald-400" />
                    Wake &ldquo;{primaryWakePhrase}&rdquo;
                  </button>

                  {/* Sleep Button */}
                  <button
                    type="button"
                    onClick={() => (p.onSleepVision ? p.onSleepVision() : p.onToggleWakeStandby())}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-[11.5px] font-medium backdrop-blur-xl transition ${
                      p.sphereState === 'sleeping'
                        ? 'border-violet-400/70 bg-violet-900/45 text-violet-100 shadow-[0_0_16px_rgba(139,92,246,0.3)]'
                        : 'border-white/[0.14] bg-[#0B0615]/80 text-[#C4BED6] hover:border-violet-400/50 hover:text-white'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5 text-violet-300" />
                    Sleep
                  </button>
                </div>

                {/* Live Voice Recognition Status Line */}
                <div className="pointer-events-auto mt-2.5 flex items-center gap-2 text-[11px] text-[#B8B1CC]">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      p.conversationActive
                        ? 'animate-pulse bg-red-400'
                        : p.sphereState === 'sleeping'
                          ? 'bg-violet-400'
                          : p.wakeStandbyActive
                            ? 'bg-emerald-400'
                            : 'bg-[#6E6884]'
                    }`}
                  />
                  <span className="truncate">
                    {!p.settings.masterMicEnabled
                      ? 'Mic muted · Click Wake to enable'
                      : p.voiceCaption ||
                        (p.sphereState === 'sleeping'
                          ? `Sleeping · Say "${primaryWakePhrase}" or click Wake`
                          : p.wakeStandbyActive
                            ? `Awake on "${primaryWakePhrase}" · Listening locally`
                            : `Ready · Wake phrase: "${primaryWakePhrase}"`)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowVoiceDock((v) => !v)}
                    className="ml-auto shrink-0 text-[10.5px] text-violet-300 hover:text-white hover:underline"
                  >
                    {showVoiceDock ? 'Hide bar' : 'Prompt bar'}
                  </button>
                </div>
              </div>

              {/* Subtle Assistant Reply Preview */}
              {p.lastAssistantReply && p.replyVisible && !p.chatError && !p.drawerOpen && !showSphereControls && (
                <div className="absolute bottom-4 right-4 z-20 hidden max-h-32 max-w-[300px] overflow-hidden rounded-xl border border-violet-400/25 bg-[#080512]/85 p-3 text-xs text-zinc-100 backdrop-blur-xl lg:block">
                  <MessageMarkdown content={p.lastAssistantReply} compact />
                </div>
              )}
            </section>

            {/* 5 Feature Cards Row */}
            <section
              aria-label="Primary workspaces"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
            >
              {featureCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={card.onClick}
                  className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-white/[0.09] bg-[#07040F]/85 p-3 text-left backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 ${card.accent}`}
                >
                  <div className="relative h-[86px] w-full overflow-hidden rounded-xl bg-[#030208]">
                    <img
                      src={card.image}
                      alt={card.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#07040F]/80 via-transparent to-transparent"
                    />
                  </div>
                  <div className="mt-2.5 flex items-end justify-between gap-2 px-0.5">
                    <div className="min-w-0">
                      <h3 className="truncate font-[var(--font-display)] text-[14px] font-medium text-white">
                        {card.title}
                      </h3>
                      <p className="mt-0.5 truncate text-[10.5px] text-[#9891AF]">
                        {card.subtitle}
                      </p>
                    </div>
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/[0.12] bg-white/[0.03] text-[#C8C3D9] transition group-hover:border-white/30 group-hover:text-white">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              ))}
            </section>

            {/* Bottom Horizontal Utility Dock */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#0A0614]/82 px-3 py-2 backdrop-blur-xl">
              {[
                { label: 'Quick Actions', icon: Sparkles, onClick: () => go('automation') },
                { label: 'Multimodal AI', icon: Brain, onClick: () => go('chat') },
                { label: '3D Holograms', icon: Orbit, onClick: () => p.onOpenHologram?.() },
                { label: 'Research', icon: Compass, onClick: () => go('research') },
                { label: 'Study Planner', icon: CalendarCheck, onClick: () => p.onOpenEducation?.('planner') },
                { label: 'More Tools', icon: LayoutGrid, onClick: () => go('tools') },
              ].map((item, idx, arr) => (
                <React.Fragment key={item.label}>
                  <button
                    type="button"
                    onClick={item.onClick}
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl px-2.5 py-2 text-[12px] font-medium text-[#D5D0E6] transition hover:bg-white/[0.05] hover:text-white whitespace-nowrap shrink-0"
                  >
                    <item.icon className={`h-3.5 w-3.5 ${idx === 0 ? 'text-red-400' : 'text-[#A29BB8]'}`} />
                    <span>{item.label}</span>
                  </button>
                  {idx < arr.length - 1 && (
                    <span aria-hidden="true" className="hidden h-4 w-px bg-white/[0.08] lg:block" />
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* RIGHT RAIL: System Overview, Active Services, Learning Progress, Quick Actions */}
          <aside className="flex flex-col gap-3.5">
            {/* 1. System Overview */}
            <section className="rounded-2xl border border-white/[0.09] bg-[#090614]/82 p-4 backdrop-blur-xl">
              <div className="mb-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-sky-400" />
                  <h3 className="font-[var(--font-display)] text-[14px] font-medium text-white">
                    System Overview
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => (p.onOpenDiagnostics ? p.onOpenDiagnostics() : go('diagnostics'))}
                  className="text-[11px] text-[#A29BB8] transition hover:text-white whitespace-nowrap"
                >
                  View Details →
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <RingGauge
                  value={cpuPct}
                  label="CPU"
                  sublabel={metrics?.cpuCores ? `${metrics.cpuCores} cores` : undefined}
                  strokeColor="#38BDF8"
                  glowColor="rgba(56,189,248,0.45)"
                />
                <RingGauge
                  value={ramPct}
                  label="RAM"
                  sublabel={
                    metrics?.totalRamGb
                      ? `${metrics.usedRamGb}/${metrics.totalRamGb}G`
                      : undefined
                  }
                  strokeColor="#A855F7"
                  glowColor="rgba(168,85,247,0.45)"
                />
                <RingGauge
                  value={loadRingPct}
                  label="Load"
                  sublabel={metrics ? `${metrics.uptimeHours}h up` : undefined}
                  strokeColor="#F43F5E"
                  glowColor="rgba(244,63,94,0.45)"
                />
              </div>
            </section>

            {/* 2. Active Services */}
            <section className="rounded-2xl border border-white/[0.09] bg-[#090614]/82 p-4 backdrop-blur-xl">
              <div className="mb-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-emerald-400" />
                  <h3 className="font-[var(--font-display)] text-[14px] font-medium text-white">
                    Active Services
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => go('integrations')}
                  className="text-[11px] font-medium text-emerald-400/90 transition hover:text-emerald-300 whitespace-nowrap"
                >
                  {connectedCount > 0 ? `${connectedCount} Connected` : 'Manage'}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {serviceTiles.map((svc) => {
                  const Icon = svc.icon;
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={svc.onClick}
                      className="group flex flex-col items-center justify-center gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2 py-2.5 transition hover:border-white/20 hover:bg-white/[0.05]"
                    >
                      <Icon
                        className={`h-5 w-5 transition ${
                          svc.active ? 'opacity-100' : 'opacity-65 group-hover:opacity-100'
                        }`}
                        style={{ color: svc.color }}
                      />
                      <span className="text-[11px] text-[#CFC9E0]">{svc.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 3. Learning Progress */}
            <section className="rounded-2xl border border-white/[0.09] bg-[#090614]/82 p-4 backdrop-blur-xl">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-violet-400" />
                  <h3 className="font-[var(--font-display)] text-[14px] font-medium text-white">
                    Learning Progress
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => p.onOpenEducation?.('dashboard')}
                  className="text-[11px] text-[#A29BB8] transition hover:text-white whitespace-nowrap"
                >
                  View Details →
                </button>
              </div>
              <div className="flex items-center gap-3.5">
                <RingGauge
                  value={learningSummary.pct}
                  label=""
                  strokeColor="#A855F7"
                  glowColor="rgba(168,85,247,0.45)"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-[var(--font-display)] text-[14px] font-medium text-white">
                    {learningSummary.activeSubject}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#9891AF] tabular-nums">
                    {learningSummary.totalLessons > 0
                      ? `${learningSummary.doneLessons} / ${learningSummary.totalLessons} Lessons Complete`
                      : 'Start a lesson to track mastery'}
                  </p>
                </div>
              </div>
            </section>

            {/* 4. Quick Actions */}
            <section className="flex-1 rounded-2xl border border-red-500/35 bg-gradient-to-b from-[#130712]/88 to-[#0B0510]/90 p-4 shadow-[0_0_28px_rgba(220,38,38,0.1)] backdrop-blur-xl">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Zap className="h-4 w-4 text-red-400" />
                  <h3 className="font-[var(--font-display)] text-[14px] font-medium text-white">
                    Quick Actions
                  </h3>
                </div>
                <span className="text-[10.5px] text-[#9E97B4]">
                  {pcAgentOnline ? 'PC Ready' : 'Desktop'}
                </span>
              </div>
              <div className="space-y-1">
                {quickActions.map((qa) => {
                  const Icon = qa.icon;
                  const isBusy = busyAction === qa.label;
                  return (
                    <button
                      key={qa.id}
                      type="button"
                      disabled={isBusy}
                      onClick={qa.onClick}
                      className="group flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] text-[#E4DFF2] transition hover:bg-white/[0.06] disabled:opacity-50"
                    >
                      <span className="flex items-center gap-3">
                        <Icon className={`h-4 w-4 shrink-0 ${qa.color}`} />
                        <span>{isBusy ? `${qa.label}…` : qa.label}</span>
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 text-[#7D7794] transition group-hover:translate-x-0.5 group-hover:text-white" />
                    </button>
                  );
                })}
              </div>
            </section>
          </aside>
        </div>

        {p.chatError && (
          <div
            role="alert"
            className="mx-auto mt-3 w-full max-w-[1600px] rounded-xl border border-red-500/35 bg-red-950/35 px-4 py-2.5 text-xs text-red-200"
          >
            {p.chatError}
            {p.chatErrorRetryable && (
              <button onClick={p.onRetryLastError} className="ml-3 underline hover:text-white">
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* Expandable Voice / Prompt Input Bar */}
      {showVoiceDock && (
        <div className="relative z-20 shrink-0 border-t border-white/[0.07] bg-[#07040F]/95 px-4 pb-3 pt-2 backdrop-blur-xl">
          <VoiceInterface
            sphereState={p.sphereState}
            audioLevel={p.audioLevel}
            isGenerating={p.isGenerating}
            voiceActive={p.voiceActive}
            micActive={p.micActive}
            wakeStandbyActive={p.wakeStandbyActive}
            conversationActive={p.conversationActive}
            masterMicEnabled={p.settings.masterMicEnabled}
            wakeWordEnabled={p.settings.wakeWordEnabled}
            micPrivacyInfo={p.micPrivacyInfo}
            transportMode={p.transportMode}
            voiceCaption={p.voiceCaption}
            preferredLanguage={p.settings.preferredLanguage}
            emotionalVoiceDelivery={p.settings.emotionalVoiceDelivery}
            onSendMessage={p.onSendMessage}
            onToggleConversationMic={p.onToggleConversationMic}
            onToggleWakeStandby={p.onToggleWakeStandby}
            onToggleMasterMic={p.onToggleMasterMic}
            onInterruptSpeech={p.onInterruptSpeech}
            onEnterFloatingMode={p.onEnterFloatingMode}
          />
        </div>
      )}

      <ConversationDrawer
        open={p.drawerOpen}
        threads={p.threads}
        activeThreadId={activeThread?.id ?? p.activeThreadId}
        isGenerating={p.isGenerating}
        pendingSensitive={p.pendingSensitive ?? []}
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
        onOpenEducation={p.onOpenEducation ? () => p.onOpenEducation?.('lessons') : undefined}
      />
    </div>
  );
};
