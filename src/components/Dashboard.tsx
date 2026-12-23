import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Command,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Laptop,
  Mail,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Moon,
  Newspaper,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  VolumeX,
  X,
} from 'lucide-react';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type {
  ActivityEvent,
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
import { getWorkspaceAccessToken } from '../lib/firebase';
import { AtomicSphere } from './sphere/AtomicSphere';
import { EmotionalWaves } from './sphere/EmotionalWaves';
import { ConversationDrawer } from './chat/ConversationDrawer';
import { MessageMarkdown } from './chat/MessageMarkdown';
import { ChatSourcesList } from './chat/ChatSourcesList';
import { RichResultCards } from './chat/RichResultCards';
import { VoiceInterface } from './VoiceInterface';

interface SystemMetricsPayload {
  platform?: string;
  hostname?: string;
  uptimeHours?: number;
  cpuCores?: number;
  loadAvg1m?: number;
  cpuBusyPctEstimate?: number;
  totalRamGb?: number;
  usedRamGb?: number;
  ramUsedPct?: number;
  alerts?: string[];
}

interface NewsItem {
  id: string;
  title: string;
  link: string;
  source: string;
  topic: 'ai' | 'tech' | 'science' | 'world';
  publishedAt: string | null;
  summary?: string;
  classification?: string;
  credibility?: string;
  clusterSize?: number;
}

interface SavedFeedEntry {
  id: string;
  title: string;
  url: string;
  publisherOrVenue: string;
  kind: string;
  publishedAt: string | null;
}

interface RecentInvestigationEntry {
  id: string;
  question: string;
  mode: string;
  citationsCount: number;
  createdAt: string;
}

interface NotificationSummaryPayload {
  totalUnread: number;
  unreadBySource: Record<string, number>;
  spokenSummary: string;
}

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
  aiEngineStatus?: {
    mode: 'online' | 'offline' | 'auto';
    offlineLock?: boolean;
    model: string;
    provider: string;
    connected: boolean;
    phase: 'idle' | 'online' | 'offline' | 'switching';
  } | null;
  threads: ConversationThread[];
  activeThreadId: string;
  drawerOpen: boolean;
  pendingSensitive?: PendingSensitiveMemory[];
  activityEvents?: ActivityEvent[];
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
  onOpenAiEngine?: () => void;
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
  { id: 'nav-connect', label: 'Open Connect', keywords: ['connect', 'browser', 'whatsapp', 'instagram', 'gmail'], desktopApp: '', category: 'workspace', navTarget: 'connect' },
  { id: 'nav-alerts', label: 'Open Alerts', keywords: ['alerts', 'notifications', 'unread', 'bell'], desktopApp: '', category: 'workspace', navTarget: 'notifications' },
  { id: 'nav-chat', label: 'Open Chat', keywords: ['chat', 'conversation', 'ask', 'search', 'news', 'web'], desktopApp: '', category: 'workspace', navTarget: 'chat' },
  { id: 'nav-education', label: 'Open Education', keywords: ['study', 'learn', 'education', 'tutor'], desktopApp: '', category: 'workspace', navTarget: 'education' },
  { id: 'nav-integrations', label: 'Open Integrations', keywords: ['integrations', 'apps', 'pc agent', 'pair'], desktopApp: '', category: 'workspace', navTarget: 'integrations' },
  { id: 'nav-memory', label: 'Open Memory', keywords: ['memory', 'saved', 'recall'], desktopApp: '', category: 'workspace', navTarget: 'memory' },
  { id: 'nav-settings', label: 'Open Settings', keywords: ['settings', 'preferences', 'neon', 'voice'], desktopApp: '', category: 'workspace', navTarget: 'settings' },
];

const NEWS_TOPICS: Array<{ key: 'breaking' | 'ai_tech' | 'india' | 'assam' | 'science' | 'world'; label: string }> = [
  { key: 'breaking', label: 'Top' },
  { key: 'ai_tech', label: 'AI' },
  { key: 'india', label: 'India' },
  { key: 'assam', label: 'Assam' },
  { key: 'science', label: 'Science' },
  { key: 'world', label: 'World' },
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms) || ms < 0) return '';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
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

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(124,58,237,${alpha})`;
  return `rgba(${(num >> 16) & 255},${(num >> 8) & 255},${num & 255},${alpha})`;
}

/** Lightweight 2D canvas audio waveform reactive to audioLevel + sphereState + palette. */
const LiveWaveformCanvas: React.FC<{
  audioLevel: number;
  sphereState: SphereState;
  primaryHex: string;
  highlightHex: string;
  reducedMotion: boolean;
}> = ({ audioLevel, sphereState, primaryHex, highlightHex, reducedMotion }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveRef = useRef({ audioLevel, sphereState, primaryHex, highlightHex, reducedMotion });
  liveRef.current = { audioLevel, sphereState, primaryHex, highlightHex, reducedMotion };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let phase = 0;
    let smoothed = 0;
    let disposed = false;

    const draw = () => {
      if (disposed) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 220;
      const h = canvas.clientHeight || 36;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const { audioLevel: al, sphereState: st, primaryHex: pHex, highlightHex: hHex, reducedMotion: rm } = liveRef.current;
      const baseIdle = st === 'speaking' ? 0.42 : st === 'listening' ? 0.28 : st === 'thinking' ? 0.22 : 0.08;
      const targetAmp = Math.min(1, Math.max(al, baseIdle));
      smoothed += (targetAmp - smoothed) * 0.16;
      phase += rm ? 0.015 : st === 'speaking' ? 0.14 : st === 'thinking' ? 0.09 : 0.045;

      const bars = 28;
      const gap = 3;
      const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
      const midY = h / 2;

      for (let i = 0; i < bars; i += 1) {
        const norm = i / (bars - 1);
        const envelope = Math.sin(norm * Math.PI);
        const wave = 0.55 + 0.45 * Math.sin(phase + i * 0.45);
        const barH = Math.max(3, envelope * smoothed * h * 0.88 * wave);
        ctx.fillStyle = i % 3 === 0 ? hHex : pHex;
        ctx.globalAlpha = 0.45 + envelope * 0.5;
        ctx.fillRect(i * (barW + gap), midY - barH / 2, barW, barH);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
    };
  }, []);

  return <canvas ref={canvasRef} className="h-9 w-full block" aria-hidden="true" />;
};

export const Dashboard: React.FC<DashboardProps> = (p) => {
  const [inputText, setInputText] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [pcAgentOnline, setPcAgentOnline] = useState<boolean>(false);
  const [dbModeLabel, setDbModeLabel] = useState<string>('Local SQLite');
  const [metrics, setMetrics] = useState<SystemMetricsPayload | null>(null);
  const [newsTopic, setNewsTopic] = useState<'breaking' | 'ai_tech' | 'india' | 'assam' | 'science' | 'world'>('breaking');
  const [newsItems, setNewsItems] = useState<NewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [feedView, setFeedView] = useState<'feed' | 'saved' | 'recent'>('feed');
  const [expandedNewsId, setExpandedNewsId] = useState<string | null>(null);
  const [savedFeedItems, setSavedFeedItems] = useState<SavedFeedEntry[]>([]);
  const [recentInvestigations, setRecentInvestigations] = useState<RecentInvestigationEntry[]>([]);
  const [savedUrls, setSavedUrls] = useState<Set<string>>(new Set());
  const [notifSummary, setNotifSummary] = useState<NotificationSummaryPayload | null>(null);
  const [leftDockOpen, setLeftDockOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('jarvis.hud.leftDock') !== '0';
    } catch {
      return true;
    }
  });
  const [rightDockOpen, setRightDockOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('jarvis.hud.rightDock') !== '0';
    } catch {
      return true;
    }
  });
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [launchFeedback, setLaunchFeedback] = useState<{
    ok: boolean;
    text: string;
    webUrl?: string;
    label?: string;
  } | null>(null);
  const [voiceDockOpen, setVoiceDockOpen] = useState(false);
  const [liveChatOpen, setLiveChatOpen] = useState(true);
  const [liveChatExpanded, setLiveChatExpanded] = useState(false);
  const [disintegration, setDisintegration] = useState(0);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);
  const liveChatEndRef = useRef<HTMLDivElement | null>(null);

  const googleConnected = Boolean(getWorkspaceAccessToken());

  const activeThread = useMemo(
    () => p.threads.find((t) => t.id === p.activeThreadId) ?? p.threads[0] ?? null,
    [p.threads, p.activeThreadId],
  );
  const liveMessages = useMemo(
    () => (activeThread?.messages ?? []).slice(-30),
    [activeThread],
  );
  const lastLiveMsgContent = liveMessages[liveMessages.length - 1]?.content ?? '';

  // Auto-open Live Chat when a new reply arrives or generation starts
  useEffect(() => {
    if (p.lastAssistantReply || p.isGenerating) {
      setLiveChatOpen(true);
    }
  }, [p.lastAssistantReply, p.isGenerating]);

  // Keep Live Chat scrolled to the latest message
  useEffect(() => {
    if (!liveChatOpen) return;
    liveChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [liveChatOpen, liveMessages.length, lastLiveMsgContent, p.isGenerating]);

  const toggleLeftDock = useCallback(() => {
    setLeftDockOpen((v) => {
      const next = !v;
      try {
        window.localStorage.setItem('jarvis.hud.leftDock', next ? '1' : '0');
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const toggleRightDock = useCallback(() => {
    setRightDockOpen((v) => {
      const next = !v;
      try {
        window.localStorage.setItem('jarvis.hud.rightDock', next ? '1' : '0');
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  // Poll lightweight system telemetry & status
  const fetchSystemData = useCallback(async () => {
    try {
      const [dbRes, healthRes, metricsRes, notifRes] = await Promise.all([
        fetch('/api/database/status').catch(() => null),
        fetch('/api/integrations/health').catch(() => null),
        fetch('/api/v2/pc/system/metrics').catch(() => null),
        fetch(`/api/v2/notifications/summary?gmailConnected=${googleConnected ? '1' : '0'}&calendarConnected=${googleConnected ? '1' : '0'}&whatsappConnected=0&instagramConnected=0`).catch(() => null),
      ]);
      if (dbRes?.ok) {
        const d = await dbRes.json();
        setDbModeLabel(d.neon?.connected ? 'Neon Cloud' : 'Local SQLite');
      }
      if (healthRes?.ok) {
        const h = await healthRes.json();
        setPcAgentOnline(Boolean(h.pcAgent?.online));
      }
      if (metricsRes?.ok) {
        const m = await metricsRes.json();
        setMetrics(m.metrics ?? m);
      }
      if (notifRes?.ok) {
        const n = await notifRes.json();
        setNotifSummary(n);
      }
    } catch {
      // Keep previous state cleanly
    }
  }, [googleConnected]);

  useEffect(() => {
    void fetchSystemData();
    const timer = window.setInterval(() => void fetchSystemData(), 15000);
    return () => window.clearInterval(timer);
  }, [fetchSystemData]);

  // Live intelligence news feed (clustered RSS via Research Engine)
  const fetchNews = useCallback(async (topic: 'breaking' | 'ai_tech' | 'india' | 'assam' | 'science' | 'world', refresh = false) => {
    setNewsLoading(true);
    setNewsError(null);
    try {
      const res = await fetch(`/api/v2/research/news?category=${topic}${refresh ? '&refresh=1' : ''}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.items) {
        setNewsError(data?.error || 'Live feed unavailable.');
        setNewsItems([]);
      } else {
        setNewsItems(
          (data.items as Array<{
            id: string;
            title: string;
            url?: string;
            link?: string;
            publisher?: string;
            source?: string;
            summary?: string;
            publishedAt: string | null;
            classification?: string;
            credibility?: string;
            clusterSize?: number;
          }>).slice(0, 6).map((n) => ({
            id: n.id,
            title: n.title,
            link: n.url || n.link || '#',
            source: n.publisher || n.source || 'News',
            topic: 'world',
            publishedAt: n.publishedAt,
            summary: n.summary || '',
            classification: n.classification,
            credibility: n.credibility,
            clusterSize: n.clusterSize,
          })) as NewsItem[],
        );
      }
    } catch {
      setNewsError('Unable to reach news feed.');
    } finally {
      setNewsLoading(false);
    }
  }, []);

  const fetchResearchVaultPreview = useCallback(async () => {
    try {
      const res = await fetch('/api/v2/research/vault');
      if (!res.ok) return;
      const data = (await res.json()) as {
        sources?: Array<{ id: string; title: string; url: string; publisherOrVenue: string; kind: string; publishedAt: string | null }>;
        recentInvestigations?: Array<{ id: string; question: string; mode: string; citations?: unknown[]; createdAt: string }>;
      };
      const srcs = Array.isArray(data.sources) ? data.sources : [];
      setSavedFeedItems(srcs.slice(0, 5));
      setSavedUrls(new Set(srcs.map((s) => s.url.toLowerCase())));
      setRecentInvestigations(
        (Array.isArray(data.recentInvestigations) ? data.recentInvestigations : []).slice(0, 5).map((r) => ({
          id: r.id,
          question: r.question,
          mode: r.mode,
          citationsCount: Array.isArray(r.citations) ? r.citations.length : 0,
          createdAt: r.createdAt,
        })),
      );
    } catch {
      // Non-fatal preview
    }
  }, []);

  const saveFeedItem = useCallback(async (item: NewsItem) => {
    try {
      const res = await fetch('/api/v2/research/vault/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'article',
          title: item.title,
          url: item.link,
          publisherOrVenue: item.source,
          publishedAt: item.publishedAt,
          summary: item.summary || '',
          credibility: item.credibility,
        }),
      });
      if (res.ok) {
        setSavedUrls((prev) => new Set([...prev, item.link.toLowerCase()]));
        void fetchResearchVaultPreview();
      }
    } catch {
      // Ignore save failure silently
    }
  }, [fetchResearchVaultPreview]);

  useEffect(() => {
    void fetchNews(newsTopic, false);
  }, [newsTopic, fetchNews]);

  useEffect(() => {
    void fetchResearchVaultPreview();
  }, [fetchResearchVaultPreview, feedView]);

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
      setLiveChatOpen(true);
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

  const firstName = p.userDisplayName ? p.userDisplayName.split(/[\s@]/)[0] : null;
  const providerLabel = p.activeProviderInfo
    ? p.activeProviderInfo.provider === 'nvidia'
      ? 'NVIDIA Direct'
      : 'OpenRouter'
    : p.openRouterConfigured
      ? 'AI Ready'
      : 'No AI Key';

  const statusMeta = [providerLabel, dbModeLabel, pcAgentOnline ? 'PC Agent Online' : 'Web Mode'].join(' · ');
  const isSpeaking = p.sphereState === 'speaking' || p.voiceActive;
  const effectivePerfMode = Boolean(p.settings.sphereAppearance?.performanceMode);

  const emotionProfile = useMemo(() => getEmotionProfile(p.emotion), [p.emotion]);
  const secondaryProfile = useMemo(
    () => (p.secondaryEmotion ? getEmotionProfile(p.secondaryEmotion) : null),
    [p.secondaryEmotion],
  );
  const aiEnginePhase = p.aiEngineStatus?.phase ?? 'idle';
  const effectiveDisintegration =
    aiEnginePhase === 'switching' ? Math.max(disintegration, 0.42) : disintegration;
  const shortEngineModel = p.aiEngineStatus?.model
    ? (p.aiEngineStatus.model.split('/').pop() ?? p.aiEngineStatus.model).slice(0, 22)
    : 'Not set';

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

  const recentEvents = (p.activityEvents ?? []).slice(0, 5);
  const unreadTotal = notifSummary?.totalUnread ?? 0;
  const showLeft = !focusMode && leftDockOpen;
  const showRight = !focusMode && rightDockOpen;

  const cpuPct = typeof metrics?.cpuBusyPctEstimate === 'number' ? Math.max(0, Math.min(100, Math.round(metrics.cpuBusyPctEstimate))) : null;
  const ramPct = typeof metrics?.ramUsedPct === 'number' ? Math.max(0, Math.min(100, Math.round(metrics.ramUsedPct))) : null;

  const isSleeping = p.sphereState === 'sleeping';
  const stateAmbientPrimary =
    isSleeping
      ? 0.05
      : p.sphereState === 'speaking'
        ? 0.36
        : p.sphereState === 'thinking' || p.sphereState === 'processing'
          ? 0.34
          : p.sphereState === 'listening'
            ? 0.3
            : p.sphereState === 'error'
              ? 0.28
              : 0.23;
  const stateAmbientCore =
    isSleeping
      ? 0.03
      : p.sphereState === 'speaking'
        ? 0.28
        : p.sphereState === 'thinking' || p.sphereState === 'processing'
          ? 0.26
          : p.sphereState === 'listening'
            ? 0.22
            : 0.16;
  const audioGlowBoost = isSleeping ? 0 : Math.min(0.14, p.audioLevel * 0.24);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#050508] text-[#F4F3F8]">
      {/* Layer 0: Subtle ambient radial studio lighting synced live to sphere palette & state */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-all duration-700 ease-out"
        style={{
          background: `radial-gradient(circle ${isSleeping ? '520px' : '760px'} at 50% 42%, ${hexToRgba(livePalette.primary, stateAmbientPrimary + audioGlowBoost)}, transparent 70%), radial-gradient(circle ${isSleeping ? '260px' : '420px'} at 50% 42%, ${hexToRgba(livePalette.core, stateAmbientCore + audioGlowBoost * 0.8)}, transparent 72%)`,
        }}
      />

      {/* Layer 1: Full-screen Emotional Environmental WebGL Waves */}
      <div className="pointer-events-none absolute inset-0 z-[1]">
        <EmotionalWaves
          palette={livePalette}
          emotion={p.emotion}
          audioLevel={p.audioLevel}
          sphereState={p.sphereState}
          disintegration={disintegration}
          reducedMotion={p.settings.reducedMotion}
          performanceMode={effectivePerfMode}
        />
      </div>

      {/* Layer 2: Full-screen Interactive Three.js Atomic Neural Sphere */}
      <div className="absolute inset-0 z-[2]">
        <AtomicSphere
          state={p.sphereState}
          emotion={p.emotion}
          blendEmotion={p.secondaryEmotion ?? null}
          blendAmount={p.settings.sphereAppearance?.blendAmount ?? 0.28}
          colorMode={p.settings.sphereAppearance?.mode ?? p.settings.sphereColorMode}
          customPalette={p.settings.sphereCustomPalette}
          appearance={p.settings.sphereAppearance}
          brightness={p.settings.sphereBrightness}
          sizeMultiplier={p.settings.sphereSize}
          animationSpeed={p.settings.animationSpeed}
          cursorFollow={p.settings.cursorFollowEnabled}
          mouseSensitivity={p.settings.mouseSensitivity}
          particleQuality={p.settings.particleQuality}
          disintegration={effectiveDisintegration}
          onDisintegrationChange={setDisintegration}
          sphereOpacity={p.settings.sphereOpacity}
          reducedMotion={p.settings.reducedMotion}
          performanceMode={effectivePerfMode}
          audioLevel={p.audioLevel}
          brainCue={p.brainCue ?? null}
          interactive
          variant="hero"
          className="h-full w-full"
        />
      </div>

      {/* Layer 3: Matte translucent Command Centre HUD (no backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute inset-0 z-[10] flex flex-col justify-between">
        {/* Top Bar */}
        <header className="pointer-events-auto flex items-center justify-between gap-4 px-5 py-3.5">
          <div className="min-w-0">
            <h1 className="truncate text-[16px] font-semibold tracking-tight text-[#F4F3F8]">
              {getGreeting()}
              {firstName ? `, ${firstName}` : ''}
            </h1>
            <p className="mt-0.5 truncate text-[11px] font-medium text-[#9B97AD]">
              {statusMeta}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {p.aiEngineStatus && (
              <button
                type="button"
                onClick={() => p.onOpenAiEngine?.()}
                title={`AI Engine: ${p.aiEngineStatus.mode.toUpperCase()} · ${p.aiEngineStatus.provider} · ${p.aiEngineStatus.model} (Click to configure)`}
                className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition ${
                  p.aiEngineStatus.phase === 'switching'
                    ? 'border-violet-400/60 bg-violet-500/20 text-violet-100'
                    : p.aiEngineStatus.mode === 'offline' || p.aiEngineStatus.offlineLock
                      ? 'border-emerald-500/35 bg-[#09080F]/90 text-emerald-200 hover:border-emerald-400/55'
                      : 'border-white/[0.1] bg-[#09080F]/90 text-[#D4D0E6] hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    p.aiEngineStatus.phase === 'switching'
                      ? 'animate-pulse bg-violet-300'
                      : p.aiEngineStatus.connected
                        ? p.aiEngineStatus.mode === 'offline' || p.aiEngineStatus.offlineLock
                          ? 'bg-emerald-400'
                          : 'bg-violet-400'
                        : 'bg-amber-400'
                  }`}
                />
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wide">
                  {p.aiEngineStatus.phase === 'switching'
                    ? 'Switching'
                    : p.aiEngineStatus.offlineLock
                      ? 'Offline Lock'
                      : p.aiEngineStatus.mode}
                </span>
                <span className="hidden text-[#8E8A9E] xl:inline">·</span>
                <span className="hidden max-w-[130px] truncate font-mono text-[10px] text-[#C8C3DA] xl:inline">
                  {shortEngineModel}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFocusMode((v) => !v)}
              title={focusMode ? 'Show command panels' : 'Focus mode (full sphere)'}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#09080F]/86 px-2.5 text-[11px] font-medium text-[#C8C3DA] transition hover:border-white/[0.16] hover:text-white"
            >
              {focusMode ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{focusMode ? 'Panels' : 'Focus'}</span>
            </button>
            <button
              type="button"
              onClick={() => p.onNavigate?.('connect')}
              title="Open JARVIS Connect"
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#09080F]/86 px-2.5 text-[11px] font-medium text-[#C8C3DA] transition hover:border-white/[0.16] hover:text-white sm:flex"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Connect</span>
            </button>
            <button
              type="button"
              onClick={() => p.onNavigate?.('notifications')}
              title="Open Notification Centre"
              className="relative flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#09080F]/86 px-2.5 text-[11px] font-medium text-[#C8C3DA] transition hover:border-white/[0.16] hover:text-white"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadTotal > 0 && (
                <span className="font-mono text-[10px] font-semibold text-violet-300">
                  {unreadTotal}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#09080F]/86 px-2.5 text-[11px] font-medium text-[#C8C3DA] transition hover:border-white/[0.16] hover:text-white"
              title="Open Command & App Launcher (Ctrl+K)"
            >
              <Command className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Ctrl+K</span>
            </button>
            <button
              type="button"
              onClick={p.onEnterFloatingMode}
              title="Minimize to floating assistant"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#09080F]/86 text-[#9B97AD] transition hover:border-white/[0.16] hover:text-white"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Middle Edge Docks (leaving huge open interactive centre for the sphere!) */}
        <div className="relative flex min-h-0 flex-1 items-center justify-between px-4 py-2">
          {/* Left Dock Toggle + Panels */}
          <div className="pointer-events-auto hidden h-full max-h-[540px] items-center gap-2 lg:flex">
            {showLeft ? (
              <aside className="flex h-full w-[268px] flex-col gap-2.5 overflow-y-auto pr-1">
                {/* A. Neural Core */}
                <section className="rounded-xl border border-white/[0.08] bg-[#09080F]/86 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                      Neural Core
                    </span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full border transition-all duration-500 ${
                        isSleeping
                          ? 'border-white/15 bg-zinc-600'
                          : 'border-white/35'
                      }`}
                      style={
                        isSleeping
                          ? undefined
                          : {
                              backgroundColor: livePalette.primary,
                              boxShadow: `0 0 10px ${hexToRgba(livePalette.primary, 0.85)}`,
                            }
                      }
                      title={`Active palette: ${livePalette.primary}`}
                    />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <p className="text-[15px] font-semibold tracking-tight text-white">
                      {emotionProfile.label}
                    </p>
                    <span
                      className={`text-[11px] font-medium capitalize ${
                        isSleeping ? 'text-[#7E7A90]' : 'text-[#C4B5FD]'
                      }`}
                    >
                      {p.liveTaskStatus?.stage || (p.sphereState === 'idle' ? 'Awake' : p.sphereState)}
                    </span>
                  </div>
                  {secondaryProfile && (
                    <p className="mt-0.5 text-[11px] text-[#8E8A9E]">
                      Blending with {secondaryProfile.label}
                    </p>
                  )}
                  <div className="mt-2.5 rounded-lg border border-white/[0.06] bg-black/35 px-2.5 py-1.5">
                    <LiveWaveformCanvas
                      audioLevel={p.audioLevel}
                      sphereState={p.sphereState}
                      primaryHex={livePalette.primary}
                      highlightHex={livePalette.highlight}
                      reducedMotion={Boolean(p.settings.reducedMotion)}
                    />
                  </div>
                  {(p.onWakeVision || p.onSleepVision) && (
                    <div className="mt-2.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => (isSleeping ? p.onWakeVision?.() : p.onSleepVision?.())}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          isSleeping
                            ? 'border-violet-400/45 bg-violet-500/20 text-violet-100 hover:bg-violet-500/30'
                            : 'border-white/[0.1] bg-white/[0.04] text-[#C8C3DA] hover:border-white/[0.18] hover:text-white'
                        }`}
                      >
                        {isSleeping ? (
                          <>
                            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                            <span>Wake Sphere</span>
                          </>
                        ) : (
                          <>
                            <Moon className="h-3.5 w-3.5 text-[#9B97AD]" />
                            <span>Sleep Sphere</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </section>

                {/* B. System Monitor (honest metrics from /api/v2/pc/system/metrics) */}
                <section className="rounded-xl border border-white/[0.08] bg-[#09080F]/86 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                      <Cpu className="h-3 w-3" />
                      System Monitor
                    </span>
                    <span className="text-[10px] font-mono text-[#7E7A90]">
                      {metrics?.cpuCores ? `${metrics.cpuCores}c` : 'Host'}
                    </span>
                  </div>

                  <div className="mt-2.5 space-y-2.5">
                    <div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#A8A3BA]">CPU</span>
                        <span className="font-mono text-[#F4F3F8]">
                          {cpuPct !== null ? `${cpuPct}%` : 'Unavailable'}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${cpuPct ?? 0}%`,
                            backgroundColor: livePalette.primary,
                          }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#A8A3BA]">Memory</span>
                        <span className="font-mono text-[#F4F3F8]">
                          {ramPct !== null
                            ? `${metrics?.usedRamGb?.toFixed(1) ?? '?'} / ${metrics?.totalRamGb?.toFixed(1) ?? '?'} GB`
                            : 'Unavailable'}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-violet-400/90 transition-all duration-500"
                          style={{ width: `${ramPct ?? 0}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px] text-[#7F7B91]">
                      <div className="rounded-md bg-white/[0.03] px-2 py-1">
                        GPU: <span className="text-[#9E99B2]">N/A on host</span>
                      </div>
                      <div className="rounded-md bg-white/[0.03] px-2 py-1">
                        Temp: <span className="text-[#9E99B2]">N/A on host</span>
                      </div>
                      <div className="rounded-md bg-white/[0.03] px-2 py-1">
                        Uptime:{' '}
                        <span className="font-mono text-[#C8C3DA]">
                          {typeof metrics?.uptimeHours === 'number'
                            ? `${metrics.uptimeHours.toFixed(1)}h`
                            : '—'}
                        </span>
                      </div>
                      <div className="rounded-md bg-white/[0.03] px-2 py-1">
                        Net/Disk: <span className="text-[#9E99B2]">PC Agent</span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* F. Activity Timeline */}
                <section className="rounded-xl border border-white/[0.08] bg-[#09080F]/86 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                      <Activity className="h-3 w-3" />
                      Activity
                    </span>
                    <button
                      type="button"
                      onClick={() => p.onNavigate?.('memory')}
                      className="text-[10px] text-[#A78BFA] hover:text-[#C4B5FD]"
                    >
                      Memory
                    </button>
                  </div>
                  {recentEvents.length === 0 ? (
                    <p className="mt-2 text-[11px] text-[#7F7B91]">
                      No recent events recorded in this session yet.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-1.5">
                      {recentEvents.map((ev) => (
                        <li
                          key={ev.id}
                          className="flex items-start justify-between gap-2 text-[11px]"
                        >
                          <span className="truncate text-[#C8C3DA]">{ev.title}</span>
                          <span className="shrink-0 font-mono text-[10px] text-[#777389]">
                            {formatRelativeTime(ev.timestamp)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </aside>
            ) : null}

            {!focusMode && (
              <button
                type="button"
                onClick={toggleLeftDock}
                title={leftDockOpen ? 'Collapse left dock' : 'Expand left dock'}
                className="flex h-12 w-5 items-center justify-center rounded-md border border-white/[0.06] bg-[#09080F]/80 text-[#8E8A9E] transition hover:border-white/[0.15] hover:text-white"
              >
                {leftDockOpen ? <ChevronLeft className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>

          {/* Right Dock Toggle + Panels */}
          <div className="pointer-events-auto hidden h-full max-h-[540px] items-center gap-2 lg:flex">
            {!focusMode && (
              <button
                type="button"
                onClick={toggleRightDock}
                title={rightDockOpen ? 'Collapse right dock' : 'Expand right dock'}
                className="flex h-12 w-5 items-center justify-center rounded-md border border-white/[0.06] bg-[#09080F]/80 text-[#8E8A9E] transition hover:border-white/[0.15] hover:text-white"
              >
                {rightDockOpen ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
              </button>
            )}

            {showRight ? (
              <aside className="flex h-full w-[284px] flex-col gap-2.5 overflow-y-auto pl-1">
                {/* C. Intelligence Feed */}
                <section className="rounded-xl border border-white/[0.08] bg-[#09080F]/86 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                      <Newspaper className="h-3 w-3" />
                      Intelligence Feed
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void fetchNews(newsTopic, true)}
                        disabled={newsLoading}
                        title="Refresh live headlines"
                        className="text-[#8E8A9E] transition hover:text-white disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${newsLoading ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex items-center gap-1 border-b border-white/[0.06] pb-1.5">
                    {(
                      [
                        { key: 'feed', label: 'Top Stories' },
                        { key: 'saved', label: `Saved (${savedFeedItems.length})` },
                        { key: 'recent', label: `Recent (${recentInvestigations.length})` },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.key}
                        type="button"
                        onClick={() => setFeedView(v.key)}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          feedView === v.key
                            ? 'bg-white/[0.1] text-white'
                            : 'text-[#8E8A9E] hover:text-[#D5D0E6]'
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>

                  {feedView === 'feed' && (
                    <>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {NEWS_TOPICS.map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => setNewsTopic(t.key)}
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium transition ${
                              newsTopic === t.key
                                ? 'bg-violet-500/25 text-violet-200'
                                : 'text-[#8E8A9E] hover:bg-white/[0.05] hover:text-[#E4E0F0]'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>

                      {newsError ? (
                        <p className="mt-2 text-[11px] text-[#9E99B2]">{newsError}</p>
                      ) : newsItems.length === 0 && !newsLoading ? (
                        <p className="mt-2 text-[11px] text-[#7F7B91]">No headlines available right now.</p>
                      ) : (
                        <ul className="mt-2.5 space-y-1.5">
                          {newsItems.slice(0, 5).map((item) => {
                            const expanded = expandedNewsId === item.id;
                            const isSaved = savedUrls.has(item.link.toLowerCase());
                            const classLabel =
                              item.classification === 'breaking'
                                ? 'Breaking'
                                : item.classification === 'opinion'
                                  ? 'Opinion'
                                  : item.classification === 'confirmed'
                                    ? 'Confirmed'
                                    : item.classification === 'developing'
                                      ? 'Developing'
                                      : null;
                            return (
                              <li key={item.id} className="rounded-md border border-transparent transition hover:border-white/[0.06] hover:bg-white/[0.03]">
                                <button
                                  type="button"
                                  onClick={() => setExpandedNewsId(expanded ? null : item.id)}
                                  className="flex w-full items-start justify-between gap-1.5 px-1.5 py-1.5 text-left"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="line-clamp-2 text-[11px] font-medium leading-snug text-[#DDD8EA]">
                                      {item.title}
                                    </p>
                                    <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-[#7E7A90]">
                                      <span>{item.source}</span>
                                      {item.publishedAt && <span>· {formatRelativeTime(item.publishedAt)}</span>}
                                      {classLabel && (
                                        <span className={item.classification === 'breaking' ? 'text-rose-300' : item.classification === 'opinion' ? 'text-amber-300' : 'text-emerald-300/80'}>
                                          · {classLabel}
                                        </span>
                                      )}
                                      {(item.clusterSize ?? 1) > 1 && <span>· {item.clusterSize} outlets</span>}
                                    </p>
                                  </div>
                                  <ChevronDown className={`mt-0.5 h-3 w-3 shrink-0 text-[#7E7A90] transition ${expanded ? 'rotate-180' : ''}`} />
                                </button>
                                {expanded && (
                                  <div className="border-t border-white/[0.06] px-2 pb-2 pt-1.5 text-[10px] text-[#B8B2CC]">
                                    {item.summary && (
                                      <p className="mb-1.5 leading-relaxed">{item.summary}</p>
                                    )}
                                    <div className="flex items-center justify-between gap-2">
                                      <a
                                        href={item.link}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-[#A78BFA] hover:text-[#C4B5FD]"
                                      >
                                        Original <ExternalLink className="h-2.5 w-2.5" />
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() => void saveFeedItem(item)}
                                        className="inline-flex items-center gap-1 text-[#9E99B2] hover:text-white"
                                      >
                                        {isSaved ? <BookmarkCheck className="h-3 w-3 text-emerald-300" /> : <Bookmark className="h-3 w-3" />}
                                        {isSaved ? 'Saved' : 'Save'}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </>
                  )}

                  {feedView === 'saved' && (
                    savedFeedItems.length === 0 ? (
                      <p className="mt-2.5 text-[11px] text-[#7F7B91]">No saved articles or papers yet. Save any headline or academic result.</p>
                    ) : (
                      <ul className="mt-2.5 space-y-1.5">
                        {savedFeedItems.map((s) => (
                          <li key={s.id}>
                            <a
                              href={s.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block rounded-md px-1.5 py-1 transition hover:bg-white/[0.04]"
                            >
                              <p className="line-clamp-2 text-[11px] font-medium leading-snug text-[#DDD8EA]">{s.title}</p>
                              <p className="mt-0.5 text-[10px] text-[#7E7A90]">
                                {s.publisherOrVenue} · {s.kind === 'paper' ? 'Paper' : 'Saved'}
                              </p>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )
                  )}

                  {feedView === 'recent' && (
                    recentInvestigations.length === 0 ? (
                      <p className="mt-2.5 text-[11px] text-[#7F7B91]">No recent searches yet. Ask VISION in chat for live news or web search.</p>
                    ) : (
                      <ul className="mt-2.5 space-y-1.5">
                        {recentInvestigations.map((r) => (
                          <li key={r.id}>
                            <button
                              type="button"
                              onClick={() => {
                                p.onNavigate?.('chat');
                              }}
                              className="block w-full rounded-md px-1.5 py-1 text-left transition hover:bg-white/[0.04]"
                            >
                              <p className="line-clamp-2 text-[11px] font-medium leading-snug text-[#DDD8EA]">{r.question}</p>
                              <p className="mt-0.5 text-[10px] text-[#7E7A90]">
                                {r.mode === 'offline' ? 'Offline' : 'Live'} · {r.citationsCount} sources · {formatRelativeTime(r.createdAt)}
                              </p>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )
                  )}
                </section>

                {/* D. Communication Overview */}
                <section className="rounded-xl border border-white/[0.08] bg-[#09080F]/86 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                      <Mail className="h-3 w-3" />
                      Communications
                    </span>
                    <button
                      type="button"
                      onClick={() => p.onNavigate?.('connect')}
                      className="text-[10px] text-[#A78BFA] hover:text-[#C4B5FD]"
                    >
                      Open Connect
                    </button>
                  </div>

                  <div className="mt-2.5 space-y-1.5 text-[11px]">
                    {[
                      {
                        label: 'Gmail',
                        connected: googleConnected,
                        unread: notifSummary?.unreadBySource?.gmail ?? 0,
                        note: googleConnected ? 'OAuth active' : 'Sign in via Connect',
                      },
                      {
                        label: 'WhatsApp',
                        connected: false,
                        unread: notifSummary?.unreadBySource?.whatsapp ?? 0,
                        note: 'Desktop WebView2',
                      },
                      {
                        label: 'Instagram',
                        connected: false,
                        unread: notifSummary?.unreadBySource?.instagram ?? 0,
                        note: 'Desktop WebView2',
                      },
                    ].map((svc) => (
                      <div
                        key={svc.label}
                        className="flex items-center justify-between rounded-md bg-white/[0.03] px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-[#E4E0F0]">{svc.label}</span>
                          <span className="ml-2 text-[10px] text-[#7F7B91]">{svc.note}</span>
                        </div>
                        <span className={`font-mono text-[10px] ${svc.connected ? 'text-violet-300' : 'text-[#7F7B91]'}`}>
                          {svc.unread > 0 ? svc.unread : svc.connected ? '0' : 'Off'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* E. Personal Briefing */}
                <section className="rounded-xl border border-white/[0.08] bg-[#09080F]/86 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                      <Bell className="h-3 w-3" />
                      Personal Briefing
                    </span>
                    <button
                      type="button"
                      onClick={() => p.onNavigate?.('notifications')}
                      className="text-[10px] text-[#A78BFA] hover:text-[#C4B5FD]"
                    >
                      All Alerts
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-[#C8C3DA]">
                    {notifSummary?.spokenSummary || 'All quiet right now. No unread alerts logged.'}
                  </p>
                  {metrics?.alerts && metrics.alerts.length > 0 && (
                    <p className="mt-1.5 text-[10px] text-amber-300/90">
                      {metrics.alerts[0]}
                    </p>
                  )}
                </section>
              </aside>
            ) : null}
          </div>
        </div>

        {/* Bottom Centre Controls: Live Chat + Minimal Disintegration Slider + Command Bar */}
        <footer className="pointer-events-auto mx-auto flex w-full max-w-[680px] flex-col items-center gap-2 px-4 pb-4">
          {/* Inline Live Chat panel inside Home (matte translucent, no backdrop-filter over WebGL) */}
          {!focusMode && liveChatOpen && (liveMessages.length > 0 || p.isGenerating || p.conversationActive) ? (
            <div className="flex w-full flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#09080F]/84">
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      isSleeping
                        ? 'bg-zinc-600'
                        : p.isGenerating || p.sphereState === 'listening' || p.sphereState === 'speaking'
                          ? 'animate-pulse'
                          : ''
                    }`}
                    style={
                      isSleeping
                        ? undefined
                        : {
                            backgroundColor: livePalette.primary,
                            boxShadow: `0 0 8px ${hexToRgba(livePalette.primary, 0.8)}`,
                          }
                    }
                  />
                  <span className="truncate text-[11px] font-semibold tracking-wide text-[#ECE9F5]">
                    Live Chat
                  </span>
                  {activeThread?.title && (
                    <span className="hidden truncate text-[11px] text-[#8E8A9E] sm:inline">
                      · {activeThread.title}
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#A78BFA]">
                    {p.isGenerating
                      ? p.liveTaskStatus?.stage || 'Thinking'
                      : p.sphereState === 'idle'
                        ? 'Awake'
                        : p.sphereState}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {isSpeaking && (
                    <button
                      type="button"
                      onClick={p.onInterruptSpeech}
                      className="rounded-md p-1 text-[#9B97AD] transition hover:bg-white/[0.07] hover:text-white"
                      title="Stop speaking"
                    >
                      <VolumeX className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setLiveChatExpanded((v) => !v)}
                    className="rounded-md p-1 text-[#9B97AD] transition hover:bg-white/[0.07] hover:text-white"
                    title={liveChatExpanded ? 'Compact live chat' : 'Expand live chat'}
                  >
                    {liveChatExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={p.onToggleDrawer}
                    className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[#A8A3BA] transition hover:bg-white/[0.07] hover:text-white"
                    title="Open full conversation history"
                  >
                    History
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveChatOpen(false)}
                    className="rounded-md p-1 text-[#8E8A9E] transition hover:bg-white/[0.07] hover:text-white"
                    title="Hide live chat"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div
                className={`flex flex-col gap-2 overflow-y-auto px-3.5 py-2.5 transition-[max-height] duration-200 ${
                  liveChatExpanded ? 'max-h-[268px]' : 'max-h-[156px]'
                }`}
              >
                {liveMessages.length === 0 && !p.isGenerating && (
                  <p className="py-2 text-center text-[11px] text-[#8E8A9E]">
                    {p.conversationActive
                      ? 'Listening live — speak or type below to start chatting.'
                      : 'Start a message or speak to chat live with VISION.'}
                  </p>
                )}

                {liveMessages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[82%] rounded-xl border border-violet-400/20 bg-violet-500/15 px-3 py-1.5 text-[12px] leading-relaxed text-[#F4F3F8]">
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="flex justify-start">
                      <div
                        className={`max-w-[90%] rounded-xl border px-3 py-2 text-[12px] leading-relaxed ${
                          msg.isError
                            ? 'border-red-400/25 bg-red-950/45 text-red-100'
                            : 'border-white/[0.07] bg-white/[0.03] text-[#ECE9F5]'
                        }`}
                      >
                        <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#A78BFA]">
                          <span>VISION</span>
                          {msg.emotion && (
                            <span className="font-normal normal-case tracking-normal text-[#8E8A9E]">
                              · {msg.emotion}
                            </span>
                          )}
                          {msg.viaVoice && (
                            <Mic className="h-2.5 w-2.5 text-[#A78BFA]" />
                          )}
                        </div>
                        <MessageMarkdown content={msg.content} />
                        {msg.richResult && (
                          <div className="mt-2">
                            <RichResultCards
                              richResult={msg.richResult}
                              compact
                              onFollowUpPrompt={p.onSendMessage}
                            />
                          </div>
                        )}
                        {(() => {
                          const hasFullRichCards = Boolean(
                            msg.richResult?.news ||
                            msg.richResult?.shopping ||
                            msg.richResult?.academic ||
                            msg.richResult?.paperDetail,
                          );
                          return ((!hasFullRichCards && msg.sources?.length) || msg.searchNotice) ? (
                            <ChatSourcesList
                              sources={hasFullRichCards ? undefined : msg.sources}
                              searchNotice={msg.searchNotice}
                              compact
                            />
                          ) : null;
                        })()}
                      </div>
                    </div>
                  ),
                )}

                {p.isGenerating && (
                  <div className="flex justify-start">
                    <div className="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] text-[#C8C3DA]">
                      <span className="inline-flex gap-1">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-400" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-400/70 [animation-delay:150ms]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-400/50 [animation-delay:300ms]" />
                      </span>
                      <span>{p.liveTaskStatus?.stage || 'Thinking...'}</span>
                    </div>
                  </div>
                )}

                <div ref={liveChatEndRef} />
              </div>
            </div>
          ) : !focusMode && liveMessages.length > 0 ? (
            <button
              type="button"
              onClick={() => setLiveChatOpen(true)}
              className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-[#09080F]/78 px-3 py-1 text-[11px] font-medium text-[#C8C3DA] transition hover:border-violet-400/40 hover:text-white"
            >
              <MessageSquare className="h-3 w-3 text-[#A78BFA]" />
              <span>Show Live Chat ({liveMessages.length})</span>
            </button>
          ) : null}

          {/* Launch / Error Feedback */}
          {launchFeedback && (
            <div className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.1] bg-[#0D0C14]/94 px-3 py-2 text-[12px] text-[#DEDAE8]">
              <div className="flex flex-wrap items-center gap-2">
                <span>{launchFeedback.text}</span>
                {launchFeedback.webUrl && (
                  <a
                    href={launchFeedback.webUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-violet-300 underline hover:text-violet-200"
                  >
                    {launchFeedback.label || 'Open link'}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLaunchFeedback(null)}
                className="text-[#8E8A9E] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {p.chatError && (
            <div className="flex w-full items-center justify-between gap-2 rounded-lg border border-red-400/25 bg-red-950/55 px-3 py-2 text-[12px] text-red-100">
              <span className="truncate">{p.chatError}</span>
              {p.chatErrorRetryable && p.onRetryLastError && (
                <button
                  type="button"
                  onClick={p.onRetryLastError}
                  className="shrink-0 font-medium underline hover:text-white"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Translucent Minimal Atomic Disintegration Slider — brightens on hover / focus */}
          <div className="group flex w-full max-w-[360px] items-center gap-2.5 rounded-full border border-white/[0.08] bg-[#09080F]/68 px-3.5 py-1.5 opacity-45 transition-opacity duration-300 hover:opacity-100 focus-within:opacity-100">
            <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#A9A4BC]">
              Atom Scatter
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={disintegration}
              onChange={(e) => setDisintegration(Number(e.target.value))}
              aria-label="Atomic sphere disintegration"
              className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-white/[0.14] accent-violet-400"
            />
            <span className="w-8 text-right font-mono text-[10px] text-[#DEDAE8]">
              {Math.round(disintegration * 100)}%
            </span>
            {disintegration > 0.01 && (
              <button
                type="button"
                onClick={() => setDisintegration(0)}
                title="Reform sphere"
                className="text-[#A9A4BC] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Primary Command & Voice Bar */}
          <form
            onSubmit={handleSubmit}
            className="flex w-full items-center gap-2 rounded-2xl border border-white/[0.1] bg-[#09080F]/90 px-2.5 py-2"
          >
            <button
              type="button"
              onClick={() => {
                if (!p.settings.masterMicEnabled || p.micActive) {
                  p.onToggleMasterMic();
                } else {
                  p.onToggleConversationMic();
                }
              }}
              title={p.micActive ? 'Mute microphone' : 'Turn microphone on'}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                p.micActive
                  ? 'bg-violet-500/20 text-violet-200 hover:bg-violet-500/30'
                  : 'bg-white/[0.04] text-[#8E8A9E] hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {p.micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder='Ask VISION anything, "search the web for...", or "open spotify"...'
              className="min-w-0 flex-1 bg-transparent px-2 text-[13px] text-[#F4F3F8] placeholder:text-[#7E7A90] focus:outline-none"
            />

            {isSpeaking && (
              <button
                type="button"
                onClick={p.onInterruptSpeech}
                title="Stop speech"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-[#C8C3DA] transition hover:bg-white/[0.1] hover:text-white"
              >
                <VolumeX className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setVoiceDockOpen((v) => !v)}
              title="Voice controls"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                voiceDockOpen || p.conversationActive
                  ? 'bg-violet-500/25 text-violet-200'
                  : 'bg-white/[0.04] text-[#8E8A9E] hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>

            {(p.onWakeVision || p.onSleepVision) && (
              <button
                type="button"
                onClick={() => (isSleeping ? p.onWakeVision?.() : p.onSleepVision?.())}
                title={isSleeping ? 'Wake sphere' : 'Sleep sphere'}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition lg:hidden ${
                  isSleeping
                    ? 'bg-violet-500/20 text-violet-200 hover:bg-violet-500/30'
                    : 'bg-white/[0.04] text-[#9B97AD] hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                {isSleeping ? <Sparkles className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            )}

            <button
              type="button"
              onClick={p.onToggleDrawer}
              title="Toggle conversation drawer"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                p.drawerOpen
                  ? 'bg-violet-500/25 text-violet-200'
                  : 'bg-white/[0.04] text-[#8E8A9E] hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
            </button>

            {p.isGenerating ? (
              <button
                type="button"
                onClick={p.onCancelTask}
                title="Stop generating"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.12] text-white transition hover:bg-white/[0.18]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!inputText.trim()}
                title="Send command"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white transition hover:bg-violet-500 disabled:bg-white/[0.06] disabled:text-[#6E6A80]"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </form>
        </footer>
      </div>

      {/* Expandable Voice Interface Dock */}
      {voiceDockOpen && (
        <div className="fixed bottom-24 right-5 z-[40] w-[300px] rounded-2xl border border-white/[0.1] bg-[#0B0A12]/96 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A8A3BA]">
              Voice Engine
            </span>
            <button
              type="button"
              onClick={() => setVoiceDockOpen(false)}
              className="text-[#8E8A9E] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <VoiceInterface
            voiceActive={p.voiceActive}
            micActive={p.micActive}
            wakeStandbyActive={p.wakeStandbyActive}
            conversationActive={p.conversationActive}
            micPrivacyInfo={p.micPrivacyInfo}
            transportMode={p.transportMode}
            voiceCaption={p.voiceCaption}
            sphereState={p.sphereState}
            audioLevel={p.audioLevel}
            onSendMessage={p.onSendMessage}
            onToggleMasterMic={p.onToggleMasterMic}
            onToggleConversationMic={p.onToggleConversationMic}
            onToggleWakeStandby={p.onToggleWakeStandby}
            onInterruptSpeech={p.onInterruptSpeech}
            onEnterFloatingMode={p.onEnterFloatingMode}
          />
        </div>
      )}

      {/* Conversation Drawer */}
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
        onRegenerateLast={p.onRegenerateLast}
        onApprovePending={p.onApprovePending}
        onDismissPending={p.onDismissPending}
      />

      {/* Global Ctrl+K Command & App Launcher Palette */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-start justify-center bg-black/72 px-4 pt-24"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-[520px] overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0B0A12]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-4 py-3">
              <Search className="h-4 w-4 text-[#8E8A9E]" />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Search desktop apps, Connect, alerts, or workspaces..."
                className="flex-1 bg-transparent text-[13px] text-white placeholder:text-[#7E7A90] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="text-[#8E8A9E] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[340px] overflow-y-auto p-2">
              {filteredPalette.length === 0 ? (
                <p className="px-3 py-6 text-center text-[12px] text-[#7F7B91]">
                  No matching apps or workspaces.
                </p>
              ) : (
                filteredPalette.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => void launchApp(entry)}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] text-[#E4E0F0] transition hover:bg-white/[0.06]"
                  >
                    <span className="flex items-center gap-2.5">
                      {entry.category === 'app' ? (
                        <Laptop className="h-4 w-4 text-violet-300" />
                      ) : entry.navTarget === 'connect' ? (
                        <Globe className="h-4 w-4 text-violet-300" />
                      ) : entry.navTarget === 'notifications' ? (
                        <Bell className="h-4 w-4 text-violet-300" />
                      ) : entry.navTarget === 'settings' ? (
                        <Settings className="h-4 w-4 text-violet-300" />
                      ) : entry.navTarget === 'integrations' ? (
                        <PlugZap className="h-4 w-4 text-violet-300" />
                      ) : (
                        <ArrowRight className="h-4 w-4 text-violet-300" />
                      )}
                      <span>{entry.label}</span>
                    </span>
                    <span className="text-[10px] text-[#7E7A90]">
                      {entry.category === 'app' ? (pcAgentOnline ? 'PC Agent' : 'Web / Agent') : 'Workspace'}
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
