import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Compass,
  Cpu,
  Database,
  Eye,
  GraduationCap,
  Home,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Settings,
  Wrench,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { ActivityPanel } from './components/ActivityPanel';
import { Dashboard } from './components/Dashboard';
import { FloatingAssistant } from './components/FloatingAssistant';
import { MemoryPanel } from './components/MemoryPanel';
import { SettingsPanel, type SettingsTab } from './components/SettingsPanel';
import { SetupWizard } from './components/SetupWizard';
import { LiveVisionPanel } from './components/vision/LiveVisionPanel';
import { HologramViewport } from './components/spatial/HologramViewport';
import { ARViewport } from './components/spatial/ARViewport';
import { ChatWorkspace } from './components/workspaces/ChatWorkspace';
import { SpatialWorkspace } from './components/workspaces/SpatialWorkspace';
import { AutomationWorkspace } from './components/workspaces/AutomationWorkspace';
import { IntegrationsCentrePanel } from './components/settings/IntegrationsCentrePanel';
import { classifyEducationIntent } from './services/education/educationIntent';
import {
  getEducationSnapshot,
  getReadyUploadedDocIds,
  refreshEducationState,
} from './services/education/educationClient';
import type { EducationWorkspaceTab } from './types/education';
import { AtomicSphere } from './components/sphere/AtomicSphere';
import { visionOrchestrator, type VisionState } from './services/vision/VisionOrchestrator';
import { spatialStore, type SpatialState } from './services/spatial/spatialStore';
import {
  isLikelySpatialRequest,
  parseSpatialCommand,
  type SpatialCommandAction,
} from './services/spatial/spatialCommandParser';
import { SpatialGestureBridge } from './services/spatial/spatialGestureBridge';
import {
  matchSphereControlVoiceCommand,
  sphereControlService,
  type SphereControlState,
} from './services/spatial/sphereControlService';
import { matchObjectToHologram } from './services/spatial/objectToHologram';
import { HOLOGRAM_PRESETS, type HologramPresetId } from './services/spatial/hologramModels';
import type { SpatialManipulationState } from './types/vision';
import { getEmotionProfile } from './controllers/EmotionController';
import {
  DEFAULT_SETTINGS,
  INITIAL_ACTIVITY,
  INITIAL_AGENTS,
  INITIAL_CONVERSATIONS,
  INITIAL_GESTURES,
} from './data/seedData';
import { auth, logOut, signInWithGoogle } from './lib/firebase';
import { aiAssistantService, fetchCredentialsOverview } from './services/aiClient';
import {
  cancelMultiBrainTask,
  executeMultiBrainCollaboration,
} from './services/multiBrainClient';
import { cognitiveClient } from './services/cognitiveClient';
import { interpretVoiceControlCommand } from './services/multiBrain/voiceCommandInterpreter';
import {
  cancelQueuedRequestsV2,
  fetchProvidersV2,
  saveLastBrainInfo,
  StreamChatError,
  streamChatV2,
} from './services/phase1Client';
import {
  markVoiceBackendRouted,
  markVoiceFirstToken,
} from './services/voiceLatencyTracker';
import {
  AUTONOMOUS_THEMES,
  createDefaultLayerConfigs,
  explainCurrentSphereAppearance,
  parseAdvancedSphereCommand,
  SIGNATURE_PURPLE_PALETTE,
  syncLayersToPalette,
} from './services/colorIntelligence';
import { memoryRepository } from './services/memoryClient';
import { microphoneService } from './services/microphoneService';
import {
  getAccentPreset,
  normalizeCustomPalette,
  normalizeSphereAppearance,
} from './services/spherePalette';
import { detectSleepCommand, resolveMicPrivacyState } from './services/voiceEngine';
import { voiceOrchestrator } from './services/voiceOrchestrator';
import {
  detectLocalEmotionSignal,
  extractCleanAssistantReply,
  isVisualFollowUp,
  isVisualQuery,
  sanitizeConversationHistory,
} from './services/responseSanitizer';
import {
  createId,
  formatTimeShort,
  playSubtleChime,
} from './services/simulator';
import type {
  ActivityEvent,
  ClientSituationalState,
  ConversationThread,
  EmotionKey,
  FloatingPosition,
  GestureBinding,
  JarvisSettings,
  MemoryItem,
  MicPermissionState,
  NavSection,
  PendingSensitiveMemory,
  SphereState,
  VoiceSessionStatus,
  VoiceTransportMode,
} from './types/jarvis';

const SETTINGS_STORAGE_KEY = 'jarvis.settings.v1';
const WIZARD_DISMISSED_KEY = 'jarvis.setupWizardDismissed.v1';
const THREADS_STORAGE_KEY = 'vision.conversations.v1';

function loadInitialThreads(): { threads: ConversationThread[]; activeId: string } {
  try {
    const raw = window.localStorage.getItem(THREADS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        threads?: ConversationThread[];
        activeId?: string;
      };
      if (Array.isArray(parsed.threads) && parsed.threads.length > 0) {
        const valid = parsed.threads
          .filter(
            (t) =>
              t &&
              typeof t.id === 'string' &&
              typeof t.title === 'string' &&
              Array.isArray(t.messages),
          )
          .map((t) => ({
            ...t,
            preview: extractCleanAssistantReply(t.preview).reply || t.preview,
            messages: t.messages.map((m) =>
              m.role === 'assistant'
                ? { ...m, content: extractCleanAssistantReply(m.content).reply || m.content }
                : m,
            ),
          }));
        if (valid.length > 0) {
          const activeId =
            typeof parsed.activeId === 'string' && valid.some((t) => t.id === parsed.activeId)
              ? parsed.activeId
              : valid[0].id;
          return { threads: valid.slice(0, 60), activeId };
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return { threads: INITIAL_CONVERSATIONS, activeId: INITIAL_CONVERSATIONS[0].id };
}

const NAV_ITEMS: Array<{
  key: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}> = [
  { key: 'home', label: 'Home', icon: Home },
  { key: 'chat', label: 'Chat', icon: MessageSquare },
  { key: 'education', label: 'Education', icon: GraduationCap, badge: 'Auto' },
  { key: 'vision', label: 'Vision', icon: Eye },
  { key: 'spatial', label: 'Spatial', icon: Orbit },
  { key: 'automation', label: 'Automation', icon: Cpu },
  { key: 'integrations', label: 'Integrations', icon: PlugZap },
  { key: 'memory', label: 'Memory', icon: Database },
  { key: 'research', label: 'Research', icon: Compass },
  { key: 'tools', label: 'Tools', icon: Wrench },
  { key: 'settings', label: 'Settings', icon: Settings },
  { key: 'diagnostics', label: 'Diagnostics', icon: Activity },
];

function loadInitialSettings(): JarvisSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<JarvisSettings>;
      const customPalette = normalizeCustomPalette(
        parsed.sphereCustomPalette,
        DEFAULT_SETTINGS.sphereCustomPalette,
      );
      const migrationFlag = 'vision.primaryVoice.elevenlabs.v1';
      let migratedProvider = parsed.voiceOutputProvider ?? DEFAULT_SETTINGS.voiceOutputProvider;
      if (!window.localStorage.getItem(migrationFlag)) {
        if (migratedProvider === 'python-piper' || migratedProvider === 'native' || !migratedProvider) {
          migratedProvider = 'elevenlabs';
        }
        try {
          window.localStorage.setItem(migrationFlag, '1');
        } catch {
          // Ignore
        }
      }
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        voiceOutputProvider: migratedProvider,
        masterMicEnabled:
          typeof parsed.masterMicEnabled === 'boolean'
            ? parsed.masterMicEnabled
            : DEFAULT_SETTINGS.masterMicEnabled,
        wakePhrases:
          Array.isArray(parsed.wakePhrases) && parsed.wakePhrases.length > 0
            ? parsed.wakePhrases
            : DEFAULT_SETTINGS.wakePhrases,
        sleepCommands: Array.isArray(parsed.sleepCommands)
          ? parsed.sleepCommands
          : DEFAULT_SETTINGS.sleepCommands,
        sphereCustomPalette: customPalette,
        sphereAppearance: normalizeSphereAppearance(parsed.sphereAppearance, customPalette),
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_SETTINGS;
}

export default function App() {
  const [section, setSection] = useState<NavSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [floatingMode, setFloatingMode] = useState(false);

  const [settings, setSettings] = useState<JarvisSettings>(loadInitialSettings);
  const [emotion, setEmotion] = useState<EmotionKey>(() => loadInitialSettings().defaultEmotion);
  const [sphereState, setSphereState] = useState<SphereState>('idle');
  const [audioLevel, setAudioLevel] = useState(0);

  const [voiceActive, setVoiceActive] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [wakeStandbyActive, setWakeStandbyActive] = useState(false);
  const [conversationActive, setConversationActive] = useState(false);
  const [voiceSessionStatus, setVoiceSessionStatus] = useState<VoiceSessionStatus>('inactive');
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [sttSupported] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
      MediaRecorder?: unknown;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition || w.MediaRecorder);
  });
  const [transportMode, setTransportMode] = useState<VoiceTransportMode>('idle');
  const [voiceCaption, setVoiceCaption] = useState('');
  const [lastAssistantReply, setLastAssistantReply] = useState<string | null>(null);
  const [replyVisible, setReplyVisible] = useState(true);
  const [openRouterConfigured, setOpenRouterConfigured] = useState<boolean | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [egressStatus, setEgressStatus] = useState<{
    leavingDevice: boolean;
    privacyLevel: string;
    offline: boolean;
  }>({ leavingDevice: false, privacyLevel: 'public', offline: false });
  const [isGenerating, setIsGenerating] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatErrorCode, setChatErrorCode] = useState<string | null>(null);
  const [chatErrorRetryable, setChatErrorRetryable] = useState<boolean>(true);
  const lastFailedTurnRef = useRef<{
    text: string;
    options?: { viaVoice?: boolean; language?: string; keepVoiceActive?: boolean };
    threadId: string;
  } | null>(null);

  const [initialThreadState] = useState(() => loadInitialThreads());
  const [threads, setThreads] = useState<ConversationThread[]>(initialThreadState.threads);
  const [activeThreadId, setActiveThreadId] = useState<string>(initialThreadState.activeId);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [memoryItems, setMemoryItems] = useState<MemoryItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [autoMemoryExtraction, setAutoMemoryExtraction] = useState(true);
  const [pendingSensitive, setPendingSensitive] = useState<PendingSensitiveMemory[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>(INITIAL_ACTIVITY);
  const [gestures, setGestures] = useState<GestureBinding[]>(INITIAL_GESTURES);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [visionState, setVisionState] = useState<VisionState>(() => visionOrchestrator.getState());
  const [spatialState, setSpatialState] = useState<SpatialState>(() => spatialStore.getState());
  const [educationOpen, setEducationOpen] = useState(false);
  const [educationTab, setEducationTab] = useState<EducationWorkspaceTab>('dashboard');
  const [educationSubjectId, setEducationSubjectId] = useState<string | null>(null);
  const [educationPendingPrompt, setEducationPendingPrompt] = useState<string | null>(null);
  const [educationNotice, setEducationNotice] = useState<string | null>(null);
  const [sphereControl, setSphereControl] = useState<SphereControlState>(() => sphereControlService.getState());
  const [spatialManipulation, setSpatialManipulation] = useState<SpatialManipulationState | null>(null);
  const gestureBridgeRef = useRef<SpatialGestureBridge>(new SpatialGestureBridge(300));
  const [liveTaskStatus, setLiveTaskStatus] = useState<{
    stage: string;
    brainName?: string;
    model?: string;
  } | null>(null);
  const [activeBrainCue, setActiveBrainCue] = useState<
    'reasoning' | 'research' | 'creative' | 'vision' | 'collaboration' | null
  >(null);
  const [activeProviderInfo, setActiveProviderInfo] = useState<{
    provider: 'openrouter' | 'nvidia';
    model: string;
    fallbackUsed?: boolean;
    failoverReason?: string | null;
  } | null>(null);

  useEffect(() => visionOrchestrator.subscribe(setVisionState), []);

  const threadsRef = useRef<ConversationThread[]>(threads);
  const activeThreadIdRef = useRef<string>(activeThreadId);
  const emotionRef = useRef<EmotionKey>(emotion);
  const requestIdRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isGeneratingRef = useRef<boolean>(false);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const conversationCloudReadyRef = useRef(false);

  // Hydrate local conversation history from the local SQLite/NEON sync layer.
  // Browser storage remains a fallback and is never cleared by a cloud failure.
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const response = await fetch('/api/database/conversations', { credentials: 'include' });
        if (!response.ok) throw new Error('Conversation cloud restore is unavailable.');
        const data = await response.json() as { conversations?: ConversationThread[] };
        if (cancelled) return;
        const cloudThreads = Array.isArray(data.conversations) ? data.conversations : [];
        setThreads((current) => {
          const byId = new Map<string, ConversationThread>();
          for (const thread of [...cloudThreads, ...current]) {
            if (thread && typeof thread.id === 'string' && Array.isArray(thread.messages)) {
              const prior = byId.get(thread.id);
              const incomingTime = typeof (thread as ConversationThread & { updatedAtMs?: number }).updatedAtMs === 'number'
                ? (thread as ConversationThread & { updatedAtMs: number }).updatedAtMs : 0;
              const priorTime = prior && typeof (prior as ConversationThread & { updatedAtMs?: number }).updatedAtMs === 'number'
                ? (prior as ConversationThread & { updatedAtMs: number }).updatedAtMs : 0;
              // Prefer explicit modification time; use message count only for older records
              // that predate the timestamp field.
              if (!prior || (incomingTime && priorTime
                ? incomingTime > priorTime
                : thread.messages.length > prior.messages.length)) byId.set(thread.id, thread);
            }
          }
          return Array.from(byId.values()).sort((x, y) => y.messages.length - x.messages.length).slice(0, 60);
        });
        conversationCloudReadyRef.current = true;
      } catch {
        // Keep local browser history available when the backend or NEON is offline.
        conversationCloudReadyRef.current = true;
      }
    };
    void hydrate();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        THREADS_STORAGE_KEY,
        JSON.stringify({ threads: threads.slice(0, 60), activeId: activeThreadId }),
      );
    } catch {
      // Ignore quota errors
    }
    if (!conversationCloudReadyRef.current) return;
    const timer = window.setTimeout(() => {
      void fetch('/api/database/conversations', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversations: threads.slice(0, 60) }),
      }).catch(() => {
        // Browser/local history remains the offline fallback.
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [threads, activeThreadId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j' && section !== 'settings') {
        e.preventDefault();
        setChatDrawerOpen((v) => !v);
      } else if (e.key === 'Escape' && chatDrawerOpen) {
        setChatDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chatDrawerOpen, section]);

  useEffect(() => {
    emotionRef.current = emotion;
  }, [emotion]);

  // Persist user UI preferences locally (memories persist in local SQLite with optional Neon sync)
  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
  }, [settings]);

  // Sync selected interface accent colour to CSS variables
  useEffect(() => {
    const preset = getAccentPreset(settings.accentColor);
    const root = document.documentElement.style;
    root.setProperty('--jarvis-accent', preset.hex);
    root.setProperty('--jarvis-accent-soft', preset.soft);
    root.setProperty('--jarvis-accent-tint', preset.tint);
    root.setProperty('--jarvis-accent-glow', `${preset.hex}3d`);
  }, [settings.accentColor]);

  const loadMemories = useCallback(async () => {
    setMemoryLoading(true);
    setMemoryError(null);
    try {
      const [rows, memSettings] = await Promise.all([
        memoryRepository.list(),
        memoryRepository.getSettings(),
      ]);
      setMemoryItems(rows);
      setAutoMemoryExtraction(memSettings.autoMemoryExtraction);
    } catch (err) {
      setMemoryError(
        err instanceof Error ? err.message : 'Unable to load memories from the database.',
      );
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthLoading(false);
      void loadMemories();
    });
    return () => unsubscribe();
  }, [loadMemories]);

  // Track network online/offline status & auto-switch backend offline mode
  useEffect(() => {
    const syncNetwork = (online: boolean) => {
      setIsOnline(online);
      void fetch('/api/v2/offline/mode', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ networkOnline: online, source: 'auto_network' }),
      }).catch(() => {});
    };
    const onOnline = () => syncNetwork(true);
    const onOffline = () => syncNetwork(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const pollPrivacy = () => {
      void fetch('/api/v2/privacy/status')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.ok) {
            setEgressStatus({
              leavingDevice: Boolean(d.egress?.leavingDevice),
              privacyLevel: String(d.egress?.privacyLevel ?? 'public'),
              offline: Boolean(d.offline?.effectiveOffline),
            });
          }
        })
        .catch(() => {});
    };
    pollPrivacy();
    const timer = window.setInterval(pollPrivacy, 6000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.clearInterval(timer);
    };
  }, []);

  // Gentle auto-fade for the transparent Home holographic reply when idle
  useEffect(() => {
    if (!lastAssistantReply) {
      setReplyVisible(false);
      return undefined;
    }
    setReplyVisible(true);
    if (!settings.autoFadeHomeReply || isGenerating || sphereState === 'speaking') {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setReplyVisible(false);
    }, 11000);
    return () => window.clearTimeout(timer);
  }, [lastAssistantReply, settings.autoFadeHomeReply, isGenerating, sphereState]);

  const refreshOpenRouterStatus = useCallback(async () => {
    try {
      const overview = await fetchCredentialsOverview();
      setOpenRouterConfigured(Boolean(overview.providers.openrouter.configured));
      void fetchProvidersV2()
        .then((res) => {
          const primaryId = res.policy.primaryProvider;
          const primary = res.providers.find((p) => p.id === primaryId);
          if (primary) {
            setActiveProviderInfo({
              provider: primary.id,
              model: primary.modelId,
              fallbackUsed: false,
              failoverReason: null,
            });
          }
        })
        .catch(() => {});
      return overview;
    } catch {
      return null;
    }
  }, []);

  // Refresh provider readiness silently without auto-popping an API-key wizard on arrival
  useEffect(() => {
    void refreshOpenRouterStatus();
  }, [refreshOpenRouterStatus]);

  // Subscribe to persistent SpatialStore and isolated Exclusive Sphere Control
  useEffect(() => {
    const unsubSpatial = spatialStore.subscribe(setSpatialState);
    const unsubSphere = sphereControlService.subscribe(setSphereControl);
    return () => {
      unsubSpatial();
      unsubSphere();
    };
  }, []);

  // Process REAL MediaPipe hand landmarks from visionOrchestrator through SpatialGestureBridge.
  // Strict separation:
  //  - In Hologram mode: routes to hologram workspace when handControlsEnabled is true.
  //  - In Exclusive Sphere Control mode: routes EXCLUSIVELY to sphereControlService.
  //  - When Exclusive Sphere Control is FALSE: normal hand movements NEVER move the sphere.
  useEffect(() => {
    const wantHologram = spatialState.mode === 'hologram' && spatialState.settings.handControlsEnabled;
    const wantSphere = sphereControl.active;
    if (!wantHologram && !wantSphere) {
      setSpatialManipulation(null);
      gestureBridgeRef.current.reset();
      return;
    }
    const hands = visionState.snapshot.hands;
    const ts = visionState.snapshot.timestampMs || Date.now();
    const out = gestureBridgeRef.current.process(hands, ts, {
      enabled: wantHologram || wantSphere,
      sensitivity: spatialState.settings.handSensitivity,
      calibration: spatialState.settings.calibration,
    });
    if (wantSphere) {
      sphereControlService.applyManipulation(out.manipulation, ts);
      // Exclusive routing: do not leak hand manipulation into hologram workspace while controlling sphere
      setSpatialManipulation(null);
    } else {
      setSpatialManipulation(out.manipulation);
    }
  }, [
    visionState.snapshot.hands,
    visionState.snapshot.timestampMs,
    spatialState.mode,
    spatialState.settings.handControlsEnabled,
    spatialState.settings.handSensitivity,
    spatialState.settings.calibration,
    sphereControl.active,
  ]);

  // Escape exits compact floating mode; Ctrl+Shift+Escape triggers global kill switch
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === 'Escape') {
        e.preventDefault();
        visionOrchestrator.stopAll();
        spatialStore.emergencyShutdown();
        void fetch('/api/v2/pc/kill-switch/engage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'hotkey', reason: 'Ctrl+Shift+Escape pressed' }),
        }).catch(() => {});
        return;
      }
      if (e.key === 'Escape' && floatingMode) {
        setFloatingMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [floatingMode]);

  const stopVoiceSession = useCallback(() => {
    voiceOrchestrator.stop();
    setVoiceActive(false);
    setMicActive(false);
    setWakeStandbyActive(false);
    setConversationActive(false);
    setVoiceSessionStatus('inactive');
    setTransportMode('idle');
    setAudioLevel(0);
    setVoiceCaption('');
    if (!isGeneratingRef.current) {
      setSphereState('idle');
    }
  }, []);

  // Safe unmount cleanup + network disconnect recovery
  useEffect(() => {
    const handleOffline = () => {
      if (voiceOrchestrator.isRunning) {
        voiceOrchestrator.stop();
        setVoiceActive(false);
        setMicActive(false);
        setWakeStandbyActive(false);
        setConversationActive(false);
        setVoiceSessionStatus('offline');
        setTransportMode('idle');
        setAudioLevel(0);
        setSphereState('error');
        setVoiceCaption('Offline · Network connection lost. Voice stopped safely.');
      }
    };
    const handleOnline = () => {
      setSphereState((prev) => (prev === 'error' ? 'idle' : prev));
      setVoiceCaption((prev) => (prev.startsWith('Offline') ? 'Back online · Ready for text or voice.' : prev));
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      abortControllerRef.current?.abort();
      voiceOrchestrator.dispose();
    };
  }, []);

  const pushActivity = useCallback(
    (
      kind: ActivityEvent['kind'],
      title: string,
      detail: string,
      emo?: EmotionKey,
    ) => {
      setActivity((prev) => [
        {
          id: createId('act'),
          kind,
          title,
          detail,
          timestamp: `Today · ${formatTimeShort()}`,
          emotion: emo,
        },
        ...prev,
      ]);
    },
    [],
  );

  const handleUpdateSettings = useCallback((patch: Partial<JarvisSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (voiceOrchestrator.isRunning) {
        voiceOrchestrator.updateConfig({
          listeningMode: next.listeningMode,
          masterMicEnabled: next.masterMicEnabled,
          wakeWordEnabled: next.wakeWordEnabled,
          wakePhrases: next.wakePhrases,
          sleepCommands: next.sleepCommands,
          preferredLanguage: next.preferredLanguage,
          autoLanguageDetection: next.autoLanguageDetection,
          speechInterruptionEnabled: next.speechInterruptionEnabled,
          autoResponsePlayback: next.autoResponsePlayback,
          inactivityTimeoutSec: next.inactivityTimeoutSec,
          listeningSensitivity: next.listeningSensitivity,
          emotionalVoiceDelivery: next.emotionalVoiceDelivery,
          speechPace: next.speechPace,
          voiceVolume: next.voiceVolume,
          selectedMicId: next.selectedMicId,
          selectedVoiceUri: next.selectedVoiceUri,
          voiceEnabled: next.voiceEnabled,
          voiceOutputProvider: next.voiceOutputProvider,
          nativeVoiceProfileId: next.nativeVoiceProfileId,
          defaultSpeakingStyle: next.defaultSpeakingStyle,
          voicePitchSemitones: next.voicePitchSemitones,
          voiceExpressiveness: next.voiceExpressiveness,
          voiceIntensity: next.voiceIntensity,
          hinglishSwitching: next.hinglishSwitching,
          voiceEffects: next.voiceEffects,
        });
      }
      return next;
    });
  }, []);

  const appendTranscriptMessage = useCallback(
    (role: 'user' | 'assistant', content: string, language?: string) => {
      const targetThreadId = activeThreadIdRef.current;
      const msg = {
        id: createId('msg'),
        role,
        content,
        timestamp: formatTimeShort(),
        emotion: role === 'assistant' ? emotionRef.current : undefined,
        source: role === 'assistant' ? ('openrouter' as const) : undefined,
        viaVoice: true,
        language,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetThreadId
            ? {
                ...t,
                updatedAt: 'Just now',
                preview: content,
                title:
                  role === 'user' && t.messages.length <= 1 && t.title === 'New conversation'
                    ? content.slice(0, 38)
                    : t.title,
                messages: [...t.messages, msg],
              }
            : t,
        ),
      );
      if (role === 'assistant') {
        setLastAssistantReply(content);
      }
    },
    [],
  );

  const settingsRef = useRef<JarvisSettings>(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const applySphereCommand = useCallback(
    (prompt: string): string | null => {
      const cmd = parseAdvancedSphereCommand(prompt);
      if (!cmd) return null;

      const cur = settingsRef.current;
      const ap = cur.sphereAppearance;
      const curPalette = normalizeCustomPalette(cur.sphereCustomPalette, SIGNATURE_PURPLE_PALETTE);

      if (cmd.kind === 'explain_colors') {
        const explanation = explainCurrentSphereAppearance(ap, curPalette);
        pushActivity('settings', 'Explained sphere colours', ap.activePaletteName, emotionRef.current);
        return explanation;
      }

      if (cmd.kind === 'lock_palette') {
        setSettings((prev) => ({
          ...prev,
          sphereAppearance: {
            ...prev.sphereAppearance,
            locked: cmd.locked,
            priority: cmd.locked ? 'locked' : 'command',
          },
        }));
        pushActivity('settings', cmd.label, cmd.locked ? 'Emotions will update physics only.' : 'Unlocked for autonomous colour changes.', emotionRef.current);
        return cmd.locked
          ? `Palette locked on ${ap.activePaletteName}. Emotional transitions will continue smoothly through motion without overriding your colours.`
          : 'Palette unlocked. Sphere colours can now respond to commands and autonomous emotional transitions.';
      }

      if (cmd.kind === 'save_palette') {
        const entry = {
          id: createId('pal'),
          name: cmd.name,
          palette: { ...curPalette },
          mode: ap.mode,
          harmony: ap.harmony,
          gradientMode: ap.gradientMode,
          gradientStops: [...ap.gradientStops],
          layers: JSON.parse(JSON.stringify(ap.layers)),
          reasoning: ap.lastReasoning,
          createdAtIso: new Date().toISOString(),
        };
        setSettings((prev) => ({
          ...prev,
          savedPalettes: [entry, ...(prev.savedPalettes ?? [])],
        }));
        pushActivity('settings', cmd.label, 'Stored in Sphere Appearance Studio library.', emotionRef.current);
        return `Saved the current palette as "${cmd.name}" in your Sphere Appearance Studio library.`;
      }

      if (cmd.kind === 'restore_purple') {
        const base = { ...SIGNATURE_PURPLE_PALETTE };
        setSettings((prev) => ({
          ...prev,
          sphereColorMode: 'automatic',
          sphereCustomPalette: base,
          sphereAppearance: {
            ...prev.sphereAppearance,
            mode: 'automatic',
            locked: false,
            priority: 'default',
            activePaletteName: 'Obsidian Violet',
            harmony: 'analogous',
            gradientMode: 'radial',
            gradientStops: [...cmd.gradientStops],
            glowIntensity: 1.0,
            orbitalSpeed: 1.0,
            layers: createDefaultLayerConfigs(base),
            lastReasoning: cmd.reasoning,
          },
        }));
        pushActivity('settings', 'Restored Obsidian Violet', 'Returned to signature purple identity.', emotionRef.current);
        return 'Restored my original Obsidian Violet appearance with deep purple mantle, soft lavender core, and balanced dark-mode glow.';
      }

      if (cmd.kind === 'reset_emotion') {
        setSettings((prev) => ({
          ...prev,
          sphereColorMode: 'automatic',
          sphereAppearance: {
            ...prev.sphereAppearance,
            mode: 'automatic',
            locked: false,
            priority: 'autonomous',
            activePaletteName: 'Autonomous Emotional',
            lastReasoning: AUTONOMOUS_THEMES[0].reasoning,
          },
        }));
        pushActivity('settings', 'Sphere colours reset', 'Returned to autonomous purple-anchored emotions.', emotionRef.current);
        return 'Switched back to automatic emotional colours anchored in my Obsidian Violet baseline.';
      }

      if (cmd.kind === 'set_layer_color') {
        setSettings((prev) => {
          const prevLayers = prev.sphereAppearance.layers;
          const nextLayer = { ...prevLayers[cmd.layer], color: cmd.color };
          return {
            ...prev,
            sphereColorMode: prev.sphereColorMode === 'automatic' || prev.sphereColorMode === 'emotion' ? 'custom' : prev.sphereColorMode,
            sphereAppearance: {
              ...prev.sphereAppearance,
              mode: prev.sphereAppearance.mode === 'automatic' || prev.sphereAppearance.mode === 'emotion' ? 'custom' : prev.sphereAppearance.mode,
              priority: prev.sphereAppearance.locked ? 'locked' : 'command',
              layers: { ...prevLayers, [cmd.layer]: nextLayer },
              lastReasoning: cmd.reasoning,
            },
          };
        });
        pushActivity('settings', 'Sphere layer updated', cmd.label, emotionRef.current);
        return `Updated ${cmd.layerLabel.toLowerCase()} to ${cmd.color}.`;
      }

      if (cmd.kind === 'adjust_scalar') {
        setSettings((prev) => {
          const a = prev.sphereAppearance;
          if (cmd.target === 'brightness') {
            return { ...prev, sphereBrightness: Math.min(1.45, Math.max(0.5, Number((prev.sphereBrightness + cmd.delta).toFixed(2)))) };
          }
          if (cmd.target === 'glow') {
            return { ...prev, sphereAppearance: { ...a, glowIntensity: Math.min(1.8, Math.max(0.25, Number((a.glowIntensity + cmd.delta).toFixed(2)))) } };
          }
          if (cmd.target === 'speed') {
            return { ...prev, sphereAppearance: { ...a, orbitalSpeed: Math.min(2.2, Math.max(0.25, Number((a.orbitalSpeed + cmd.delta).toFixed(2)))) } };
          }
          if (cmd.target === 'density') {
            return { ...prev, sphereAppearance: { ...a, particleDensity: Math.min(1.0, Math.max(0.25, Number((a.particleDensity + cmd.delta).toFixed(2)))) } };
          }
          return { ...prev, sphereOpacity: Math.min(1.0, Math.max(0.4, Number(((prev.sphereOpacity ?? 1) + cmd.delta).toFixed(2)))) };
        });
        pushActivity('settings', cmd.label, 'Adjusted real-time rendering parameters.', emotionRef.current);
        return `${cmd.label}.`;
      }

      if (cmd.kind === 'set_palette') {
        setSettings((prev) => ({
          ...prev,
          sphereColorMode: cmd.mode,
          sphereCustomPalette: { ...cmd.palette },
          sphereAppearance: {
            ...prev.sphereAppearance,
            mode: cmd.mode,
            priority: prev.sphereAppearance.locked ? 'locked' : 'command',
            activePaletteName: cmd.label,
            harmony: cmd.harmony,
            gradientMode: cmd.gradientMode,
            gradientStops: [...cmd.gradientStops],
            glowIntensity: cmd.glowIntensity ?? prev.sphereAppearance.glowIntensity,
            orbitalSpeed: cmd.orbitalSpeed ?? prev.sphereAppearance.orbitalSpeed,
            layers: syncLayersToPalette(prev.sphereAppearance.layers, cmd.palette),
            lastReasoning: cmd.reasoning,
          },
        }));
        pushActivity('settings', 'Sphere colour changed', `Applied ${cmd.label}.`, emotionRef.current);
        return `Switched to ${cmd.label} (${cmd.harmony} harmony). ${cmd.reasoning}`;
      }

      return null;
    },
    [pushActivity],
  );

  const sendMessageCore = useCallback(
    async (
      rawText: string,
      options?: {
        viaVoice?: boolean;
        language?: string;
        keepVoiceActive?: boolean;
        isRetry?: boolean;
      },
    ): Promise<{ reply: string; userEmotion: EmotionKey; jarvisEmotion: EmotionKey } | null> => {
      const text = rawText.trim();
      if (!text || isGeneratingRef.current) return null;

      // Instant local handling for sleep commands (e.g. "sleep jarvis", "go to sleep")
      const sleepMatch = detectSleepCommand(text, settingsRef.current.sleepCommands);
      if (sleepMatch.matched) {
        const canStandby =
          settingsRef.current.masterMicEnabled && settingsRef.current.wakeWordEnabled;
        if (voiceOrchestrator.isConversationActive) {
          voiceOrchestrator.endConversation();
        } else if (!options?.keepVoiceActive && voiceOrchestrator.isRunning && !canStandby) {
          stopVoiceSession();
        }
        setSphereState('sleeping');
        setVoiceCaption(
          canStandby
            ? 'Sleeping · Listening locally for "Vision".'
            : 'Sleeping · Say wake word or tap mic to resume.',
        );
        const sleepReply = canStandby
          ? 'Going to sleep. Say "Vision" whenever you need me.'
          : 'Going to sleep.';
        const nowTime = formatTimeShort();
        const targetId = activeThreadIdRef.current;
        setLastAssistantReply(sleepReply);
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetId
              ? {
                  ...t,
                  updatedAt: 'Just now',
                  preview: sleepReply,
                  messages: [
                    ...t.messages,
                    { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                    { id: createId('msg'), role: 'assistant', content: sleepReply, timestamp: nowTime, emotion: emotionRef.current, source: 'local', viaVoice: options?.viaVoice },
                  ],
                }
              : t,
          ),
        );
        pushActivity('voice', 'Entered sleep standby', `Matched "${sleepMatch.phrase}".`, emotionRef.current);
        return { reply: sleepReply, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
      }

      if (!options?.keepVoiceActive && voiceOrchestrator.isRunning) {
        stopVoiceSession();
      }

      // Instant local handling for advanced sphere colour, layer, scalar, lock & explain commands
      const sphereReply = applySphereCommand(text);
      if (sphereReply) {
        const nowTime = formatTimeShort();
        const targetId = activeThreadIdRef.current;
        setLastAssistantReply(sphereReply);
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetId
              ? {
                  ...t,
                  updatedAt: 'Just now',
                  preview: sphereReply,
                  messages: [
                    ...t.messages,
                    { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                    { id: createId('msg'), role: 'assistant', content: sphereReply, timestamp: nowTime, emotion: emotionRef.current, source: 'local', viaVoice: options?.viaVoice },
                  ],
                }
              : t,
          ),
        );
        return { reply: sphereReply, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
      }

      // Instant local handling for Spatial Hologram / AR voice & text commands
      const applySpatialAction = (act: SpatialCommandAction, conceptText?: string) => {
        const cur = spatialStore.getState();
        switch (act.type) {
          case 'enter_hologram':
            spatialStore.setMode('hologram', 'Hologram Mode activated');
            break;
          case 'enter_ar':
            spatialStore.setMode('ar', 'AR Mode activated');
            break;
          case 'exit_spatial':
            spatialStore.setMode('off');
            break;
          case 'emergency_shutdown':
            visionOrchestrator.stopAll();
            spatialStore.emergencyShutdown();
            break;
          case 'show_preset':
            spatialStore.clearCustomGltf();
            spatialStore.updateObject({
              preset: act.preset,
              exploded: Boolean(act.explode),
              selectedPart: null,
              hiddenParts: [],
            });
            spatialStore.setConceptSummary({
              title: act.conceptTitle || act.preset.replace(/_/g, ' '),
              explanation: conceptText || `Interactive 3D visualization loaded for ${act.preset.replace(/_/g, ' ')}. Toggle Explode to inspect internal layers.`,
              preset: act.preset,
            });
            if (cur.mode === 'off') spatialStore.setMode('hologram');
            break;
          case 'rotate':
            spatialStore.updateObject({
              rotXOffset: cur.object.rotXOffset + (act.dx ?? 0),
              rotYOffset: cur.object.rotYOffset + (act.dy ?? 0),
            });
            break;
          case 'zoom':
            spatialStore.updateObject({
              zoom:
                act.direction === 'reset'
                  ? 1.0
                  : cur.object.zoom + (act.direction === 'in' ? 1 : -1) * (act.amount ?? 0.25),
            });
            break;
          case 'move':
            spatialStore.updateObject({
              posX: cur.object.posX + (act.dx ?? 0),
              posY: cur.object.posY + (act.dy ?? 0),
            });
            break;
          case 'explode':
            spatialStore.updateObject({ exploded: act.value });
            break;
          case 'reset_object':
            spatialStore.resetObject();
            break;
          case 'pause':
            spatialStore.updateObject({ paused: act.value });
            break;
          case 'set_material':
            spatialStore.updateSettings({ materialMode: act.material });
            break;
          case 'set_lighting':
            spatialStore.updateSettings({ lightingPreset: act.lighting });
            break;
          case 'toggle_grid':
            spatialStore.updateSettings({
              gridVisible: act.value !== undefined ? act.value : !cur.settings.gridVisible,
            });
            break;
          case 'toggle_panel':
            spatialStore.togglePanelKind(act.kind, act.visible);
            break;
          case 'hide_all_panels':
            cur.panels.forEach((p) => {
              if (p.visible) spatialStore.dismissPanel(p.id);
            });
            break;
          case 'set_hand_controls':
            spatialStore.updateSettings({ handControlsEnabled: act.enabled });
            break;
          case 'start_vision_camera':
            visionOrchestrator.setPreviewVisible(false);
            void visionOrchestrator.startCamera(visionOrchestrator.getState().settings.camera.primaryDeviceId || undefined);
            break;
          case 'stop_vision_camera':
            visionOrchestrator.stopAll();
            break;
          case 'pause_perception':
            visionOrchestrator.pauseCamera();
            break;
          case 'resume_perception':
            visionOrchestrator.resumeCamera();
            break;
          case 'set_camera_preview':
            visionOrchestrator.setPreviewVisible(act.visible);
            break;
          case 'highlight_part': {
            const presetMeta = HOLOGRAM_PRESETS.find((p) => p.id === cur.object.preset);
            const q = act.query.toLowerCase();
            const matchPart = presetMeta?.parts.find(
              (pt) =>
                pt.id.toLowerCase().includes(q) ||
                pt.label.toLowerCase().includes(q) ||
                pt.description.toLowerCase().includes(q),
            );
            if (matchPart) {
              spatialStore.updateObject({ selectedPart: matchPart.id, exploded: true });
              spatialStore.setNotice(`Highlighted: ${matchPart.label}`);
              if (cur.mode === 'off') spatialStore.setMode('hologram');
            } else {
              spatialStore.setNotice(`No part matching "${act.query}" on current model.`);
            }
            break;
          }
          case 'hologram_from_detected': {
            const vsSnap = visionOrchestrator.getState().snapshot;
            const candidate = vsSnap.animals[0]?.species || vsSnap.objects[0]?.label || '';
            const mapped = candidate ? matchObjectToHologram(candidate) : null;
            if (mapped) {
              spatialStore.clearCustomGltf();
              spatialStore.updateObject({
                preset: mapped.preset,
                exploded: false,
                selectedPart: null,
                hiddenParts: [],
              });
              spatialStore.setConceptSummary({
                title: `${mapped.title} (from ${mapped.detectedLabel})`,
                explanation: mapped.explanation,
                preset: mapped.preset,
              });
              spatialStore.setMode('hologram', `Matched "${candidate}" -> ${mapped.title}`);
            } else {
              spatialStore.setNotice('No matching detected object in camera view. Start VISION Camera first.');
            }
            break;
          }
        }
      };

      // Strictly isolated Exclusive Sphere Hand-Control Mode voice activation / release
      const sphereCtrlCmd = matchSphereControlVoiceCommand(text);
      if (sphereCtrlCmd.matched && sphereCtrlCmd.action) {
        if (sphereCtrlCmd.action === 'activate') {
          sphereControlService.activate();
          if (visionOrchestrator.getState().status !== 'active') {
            void visionOrchestrator.startCamera(visionOrchestrator.getState().settings.camera.primaryDeviceId || undefined);
          }
        } else {
          // Release sphere control ONLY — leaves background camera perception running uninterrupted!
          sphereControlService.release();
        }
        const replyText = sphereCtrlCmd.reply || 'Sphere control updated.';
        const nowTime = formatTimeShort();
        const targetId = activeThreadIdRef.current;
        setLastAssistantReply(replyText);
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetId
              ? {
                  ...t,
                  updatedAt: 'Just now',
                  preview: replyText,
                  messages: [
                    ...t.messages,
                    { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                    { id: createId('msg'), role: 'assistant', content: replyText, timestamp: nowTime, emotion: emotionRef.current, source: 'local', viaVoice: options?.viaVoice },
                  ],
                }
              : t,
          ),
        );
        return { reply: replyText, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
      }

      const spatialCmd = parseSpatialCommand(text);
      if (spatialCmd.matched && spatialCmd.action) {
        applySpatialAction(spatialCmd.action);
        const replyText = spatialCmd.reply || 'Spatial command executed.';
        const nowTime = formatTimeShort();
        const targetId = activeThreadIdRef.current;
        setLastAssistantReply(replyText);
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetId
              ? {
                  ...t,
                  updatedAt: 'Just now',
                  preview: replyText,
                  messages: [
                    ...t.messages,
                    { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                    { id: createId('msg'), role: 'assistant', content: replyText, timestamp: nowTime, emotion: emotionRef.current, source: 'local', viaVoice: options?.viaVoice },
                  ],
                }
              : t,
          ),
        );
        return { reply: replyText, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
      }

      // Ambiguous natural-language spatial request -> ask Nemotron via /api/v2/spatial/interpret
      if (isLikelySpatialRequest(text) && isOnline) {
        try {
          const sr = await fetch('/api/v2/spatial/interpret', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command: text }),
            signal: AbortSignal.timeout(7000),
          });
          if (sr.ok) {
            const sj = await sr.json();
            if (sj?.rateLimited === true) {
              const targetId = activeThreadIdRef.current;
              const busyMsg =
                'Nemotron is temporarily busy. Retrying shortly.';
              lastFailedTurnRef.current = {
                text,
                options: {
                  viaVoice: options?.viaVoice,
                  language: options?.language,
                  keepVoiceActive: options?.keepVoiceActive,
                },
                threadId: targetId,
              };
              setChatError(busyMsg);
              setChatErrorCode('RATE_LIMITED');
              setChatErrorRetryable(true);
              setSphereState('error');
              setVoiceCaption('Nemotron is temporarily busy · Tap Retry when ready');
              return null;
            }
            const r = sj?.result;
            if (r && typeof r.action === 'string' && r.action !== 'none') {
              if (r.action === 'show_preset' && r.preset) {
                applySpatialAction(
                  {
                    type: 'show_preset',
                    preset: r.preset as HologramPresetId,
                    explode: Boolean(r.explode),
                    conceptTitle: typeof r.conceptTitle === 'string' ? r.conceptTitle : undefined,
                  },
                  typeof r.explanation === 'string' ? r.explanation : undefined,
                );
              } else if (r.action === 'enter_hologram' || r.action === 'enter_ar' || r.action === 'exit_spatial' || r.action === 'reset_object') {
                applySpatialAction({ type: r.action });
              } else if (r.action === 'explode') {
                applySpatialAction({ type: 'explode', value: r.explode !== false });
              }
              const replyText =
                typeof r.spokenReply === 'string' && r.spokenReply.trim()
                  ? r.spokenReply.trim()
                  : typeof r.explanation === 'string' && r.explanation.trim()
                    ? r.explanation.trim()
                    : 'Updated spatial workspace.';
              const nowTime = formatTimeShort();
              const targetId = activeThreadIdRef.current;
              setLastAssistantReply(replyText);
              setThreads((prev) =>
                prev.map((t) =>
                  t.id === targetId
                    ? {
                        ...t,
                        updatedAt: 'Just now',
                        preview: replyText,
                        messages: [
                          ...t.messages,
                          { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                          { id: createId('msg'), role: 'assistant', content: replyText, timestamp: nowTime, emotion: emotionRef.current, source: 'openrouter', viaVoice: options?.viaVoice },
                        ],
                      }
                    : t,
                ),
              );
              return { reply: replyText, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
            }
          }
        } catch {
          // Gracefully continue to standard chat flow
        }
      }

      // Instant client-side UI actions for safe Multi-Brain voice & text commands
      const voiceUiCmd = interpretVoiceControlCommand(text);
      if (voiceUiCmd.matched && voiceUiCmd.uiAction && !voiceUiCmd.requiresConfirmation) {
        const action = voiceUiCmd.uiAction;
        if (action.type === 'cancel_task') {
          abortControllerRef.current?.abort();
          requestIdRef.current += 1;
          isGeneratingRef.current = false;
          setIsGenerating(false);
          setLiveTaskStatus(null);
          setActiveBrainCue(null);
          void cancelMultiBrainTask();
        } else if (action.type === 'navigate') {
          setSection(action.section === 'settings' ? 'settings' : 'home');
        } else if (action.type === 'open_settings_tab') {
          setSettingsInitialTab(action.tab as SettingsTab);
          setSection('settings');
        } else if (action.type === 'stop_speaking') {
          voiceOrchestrator.stopSpeaking();
          setSphereState('idle');
        } else if (action.type === 'take_screenshot' || action.type === 'open_vision' || action.type === 'analyze_camera' || action.type === 'start_camera') {
          setSettingsInitialTab('camera-vision');
          setSection('settings');
          if (action.type === 'start_camera') {
            void visionOrchestrator.startCamera();
          }
        } else if (action.type === 'stop_camera') {
          visionOrchestrator.stopAll();
        } else if (action.type === 'open_settings_models') {
          setSettingsInitialTab('models');
          setSection('settings');
        } else if (action.type === 'compare_models') {
          setChatError(null);
          setIsGenerating(true);
          isGeneratingRef.current = true;
          setActiveBrainCue('collaboration');
          setLiveTaskStatus({ stage: 'Comparing two models', brainName: 'Multi-Brain Core' });
          setSphereState('thinking');
          const nowTime = formatTimeShort();
          const targetId = activeThreadIdRef.current;
          try {
            const cmp = await executeMultiBrainCollaboration({
              prompt: action.prompt,
              compareTwoModels: true,
            });
            setLastAssistantReply(cmp.text);
            setThreads((prev) =>
              prev.map((t) =>
                t.id === targetId
                  ? {
                      ...t,
                      updatedAt: 'Just now',
                      preview: cmp.text,
                      messages: [
                        ...t.messages,
                        { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                        { id: createId('msg'), role: 'assistant', content: cmp.text, timestamp: nowTime, emotion: emotionRef.current, source: 'openrouter', modelLabel: cmp.trace.selectedModel, viaVoice: options?.viaVoice },
                      ],
                    }
                  : t,
              ),
            );
            setLiveTaskStatus(null);
            setActiveBrainCue(null);
            setSphereState('idle');
            return { reply: cmp.text, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Two-model comparison failed.';
            setChatError(msg);
            setLiveTaskStatus(null);
            setActiveBrainCue(null);
            setSphereState('error');
            return null;
          } finally {
            isGeneratingRef.current = false;
            setIsGenerating(false);
          }
        }

        if (
          action.type !== 'cancel_task' &&
          voiceUiCmd.reply
        ) {
          const nowTime = formatTimeShort();
          const targetId = activeThreadIdRef.current;
          setLastAssistantReply(voiceUiCmd.reply);
          setThreads((prev) =>
            prev.map((t) =>
              t.id === targetId
                ? {
                    ...t,
                    updatedAt: 'Just now',
                    preview: voiceUiCmd.reply!,
                    messages: [
                      ...t.messages,
                      { id: createId('msg'), role: 'user', content: text, timestamp: nowTime, viaVoice: options?.viaVoice },
                      { id: createId('msg'), role: 'assistant', content: voiceUiCmd.reply!, timestamp: nowTime, emotion: emotionRef.current, source: 'local', viaVoice: options?.viaVoice },
                    ],
                  }
                : t,
            ),
          );
          pushActivity('settings', 'Voice control action', voiceUiCmd.reply, emotionRef.current);
          return { reply: voiceUiCmd.reply, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
        }
        if (action.type === 'cancel_task') {
          const replyText = 'Stopped the current task.';
          setLastAssistantReply(replyText);
          setSphereState('idle');
          return { reply: replyText, userEmotion: 'neutral', jarvisEmotion: emotionRef.current };
        }
      }

      // Education Mode auto-switch intent routing (respects persisted autoSwitch toggle)
      if (!options?.isRetry) {
        const eduSnap = getEducationSnapshot();
        const readyDocs = getReadyUploadedDocIds();
        const eduIntent = classifyEducationIntent(text, {
          hasAttachedAcademicDoc: readyDocs.length > 0,
          inEducationMode: educationOpen,
          autoSwitchEnabled: eduSnap.settings.autoSwitch,
        });
        if (eduIntent.intent === 'enter_education' || eduIntent.intent === 'continue_lesson') {
          void refreshEducationState();
          setEducationTab('lessons');
          if (eduIntent.intent === 'continue_lesson' && eduSnap.activeSubjectId) {
            setEducationSubjectId(eduSnap.activeSubjectId);
            setEducationPendingPrompt(null);
          } else {
            setEducationSubjectId(null);
            setEducationPendingPrompt(text);
          }
          setEducationOpen(true);
          setSection('chat');
          setEducationNotice(
            eduIntent.intent === 'continue_lesson'
              ? 'Resuming your saved lesson inside Chat.'
              : `Switched to Learning${eduIntent.detectedTopic ? ` · ${eduIntent.detectedTopic}` : ''}.`,
          );
          window.setTimeout(() => setEducationNotice(null), 4000);
          return {
            reply:
              eduIntent.intent === 'continue_lesson'
                ? 'Resuming your lesson inside Chat.'
                : `Opening Learning inside Chat to teach you${eduIntent.detectedTopic ? ` ${eduIntent.detectedTopic}` : ''}.`,
            userEmotion: 'neutral',
            jarvisEmotion: 'calmness',
          };
        }
        if (eduIntent.intent === 'exit_education' && educationOpen) {
          setEducationOpen(false);
          return { reply: 'Paused your lesson and returned to conversation.', userEmotion: 'neutral', jarvisEmotion: 'calmness' };
        }
      }

      setChatError(null);
      setChatErrorCode(null);
      setChatErrorRetryable(true);
      setIsGenerating(true);
      isGeneratingRef.current = true;
      setLiveTaskStatus({ stage: 'Understanding request' });
      setActiveBrainCue('reasoning');

      const requestId = ++requestIdRef.current;
      const targetThreadId = activeThreadIdRef.current;
      const currentThread = threadsRef.current.find((t) => t.id === targetThreadId);

      // Build clean multi-turn context from real conversation turns (scrubbing any legacy JSON).
      // When retrying the last failed user turn, drop that trailing user message from history
      // because the API call sends `text` as the current user turn.
      const baseMessages = (currentThread?.messages ?? []).filter(
        (m) => !m.isError && !m.simulatedNote,
      );
      const contextMessages =
        options?.isRetry &&
        baseMessages.length > 0 &&
        baseMessages[baseMessages.length - 1].role === 'user' &&
        baseMessages[baseMessages.length - 1].content.trim() === text
          ? baseMessages.slice(0, -1)
          : baseMessages;
      const history = sanitizeConversationHistory(
        contextMessages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      );

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const nowStr = formatTimeShort();
      const userMsg = {
        id: createId('msg'),
        role: 'user' as const,
        content: text,
        timestamp: nowStr,
        viaVoice: options?.viaVoice,
        language: options?.language,
      };

      setThreads((prev) =>
        prev.map((t) => {
          if (t.id !== targetThreadId) return t;
          if (options?.isRetry) {
            // Remove trailing error bubble without duplicating the user message
            const cleaned = t.messages.filter((m, idx) =>
              !(idx === t.messages.length - 1 && m.role === 'assistant' && m.isError),
            );
            return {
              ...t,
              updatedAt: 'Just now',
              preview: text,
              messages: cleaned,
            };
          }
          return {
            ...t,
            updatedAt: 'Just now',
            preview: text,
            title:
              t.messages.length <= 1 && t.title === 'New conversation'
                ? text.slice(0, 38)
                : t.title,
            messages: [...t.messages, userMsg],
          };
        }),
      );

      if (settings.chimeEnabled && !options?.viaVoice) {
        playSubtleChime('soft');
      }

      setSphereState('thinking');
      setVoiceCaption('Thinking · Generating response via OpenRouter…');

      const draftAssistantId = !options?.viaVoice ? createId('msg') : null;
      let streamedText = '';

      try {
        const liveMicPrivacy = resolveMicPrivacyState({
          masterMicEnabled: settingsRef.current.masterMicEnabled,
          wakeStandbyActive: voiceOrchestrator.isWakeStandbyActive,
          conversationActive: voiceOrchestrator.isConversationActive,
          micPermission,
          sttSupported,
          voiceStatus: voiceSessionStatus,
        });
        const clientState: ClientSituationalState = {
          online: isOnline,
          activeSection: section,
          activeThreadTitle: currentThread?.title ?? null,
          micPrivacyState: liveMicPrivacy.state,
          micActive,
          wakeStandbyActive,
          masterMicEnabled: settingsRef.current.masterMicEnabled,
          sphereState,
          emotion: emotionRef.current,
        };

        // Unified fast low-latency V2 pipeline for both text & voice turns
        {
          const isExplicitVisual = isVisualQuery(text);
          const hasRecentVisual = visionOrchestrator.hasRecentVisualContext(180_000);
          const isFollowUpVisual = isVisualFollowUp(text, hasRecentVisual);
          const shouldCheckVision = isExplicitVisual || isFollowUpVisual;
          const visionCtx = shouldCheckVision
            ? visionOrchestrator.captureVisionContextForChat({
                maxWidth: 640,
                quality: 0.72,
                skipIfFreshMs: 1500,
              })
            : null;

          // Honest instant reply when user asks to see something right now while camera is OFF
          if (
            isExplicitVisual &&
            visionCtx &&
            visionCtx.cameraState !== 'active' &&
            !isFollowUpVisual
          ) {
            const camReply =
              visionCtx.cameraState === 'paused'
                ? 'Your camera is paused right now. Resume Live Vision so I can see what you’re showing me.'
                : visionCtx.cameraState === 'error'
                  ? 'I couldn’t access your camera just now. Check camera permissions in Settings → Vision & Spatial Interface and try again.'
                  : 'Your camera isn’t active right now. Turn on Live Vision so I can see what you’re showing me.';
            const assistantMsgId = draftAssistantId ?? createId('msg');
            setLastAssistantReply(camReply);
            setThreads((prev) =>
              prev.map((t) =>
                t.id === targetThreadId
                  ? {
                      ...t,
                      updatedAt: 'Just now',
                      preview: camReply,
                      messages: [
                        ...t.messages,
                        {
                          id: assistantMsgId,
                          role: 'assistant' as const,
                          content: camReply,
                          timestamp: formatTimeShort(),
                          emotion: 'calmness',
                          source: 'local' as const,
                          viaVoice: options?.viaVoice,
                        },
                      ],
                    }
                  : t,
              ),
            );
            setLiveTaskStatus(null);
            setActiveBrainCue(null);
            if (!options?.keepVoiceActive) {
              setSphereState('idle');
              setVoiceCaption('');
            }
            if (settings.chimeEnabled && !options?.viaVoice) {
              playSubtleChime('reply');
            }
            return {
              reply: camReply,
              userEmotion: 'curiosity',
              jarvisEmotion: 'calmness',
            };
          }

          const localEmo = detectLocalEmotionSignal(text, emotionRef.current);
          const hasAttachedFrame = Boolean(visionCtx?.imageDataUrl);
          const assistantMsgId = draftAssistantId ?? createId('msg');
          let v2RouteBrain = 'fast_chat';
          let v2RouteTask = 'chat';
          let v2RouteMs = 0;
          let flushRafId: number | null = null;
          let gotFirstV2Token = false;

          const flushDraftToUi = (finalState?: 'idle' | 'thinking') => {
            if (flushRafId !== null) {
              cancelAnimationFrame(flushRafId);
              flushRafId = null;
            }
            const snapshot = streamedText;
            setLastAssistantReply(snapshot);
            setThreads((prev) =>
              prev.map((t) => {
                if (t.id !== targetThreadId) return t;
                const exists = t.messages.some((m) => m.id === assistantMsgId);
                if (!exists) {
                  return {
                    ...t,
                    updatedAt: 'Just now',
                    preview: snapshot,
                    messages: [
                      ...t.messages,
                      {
                        id: assistantMsgId,
                        role: 'assistant' as const,
                        content: snapshot,
                        timestamp: formatTimeShort(),
                        emotion: localEmo.sphereExpression,
                        state: finalState ?? 'thinking',
                        source: 'openrouter' as const,
                        viaVoice: options?.viaVoice,
                      },
                    ],
                  };
                }
                return {
                  ...t,
                  updatedAt: 'Just now',
                  preview: snapshot,
                  messages: t.messages.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          content: snapshot,
                          ...(finalState ? { state: finalState } : {}),
                        }
                      : m,
                  ),
                };
              }),
            );
          };

          let v2Res: Awaited<ReturnType<typeof streamChatV2>>;
          try {
            v2Res = await streamChatV2(
            {
              message: text,
              history: history.slice(-6),
              viaVoice: options?.viaVoice === true,
              language: options?.language,
              detectedUserEmotion: localEmo.userEmotion,
              conversationalIntention: localEmo.jarvisEmotion,
              sphereExpression: localEmo.sphereExpression,
              cameraState: visionCtx?.cameraState,
              localVisionContext: visionCtx?.localContext || undefined,
              visualContextAgeMs: visionCtx?.visualContextAgeMs ?? null,
              activeDetectors: visionCtx?.activeDetectors,
              attachments: hasAttachedFrame
                ? [
                    {
                      kind: 'image',
                      dataUrlOrUrl: visionCtx!.imageDataUrl!,
                      mimeType: 'image/jpeg',
                      label: 'live-camera-frame',
                    },
                  ]
                : undefined,
              privateApproved: hasAttachedFrame ? true : undefined,
              signal: controller.signal,
            },
            {
              onRoute: (meta) => {
                if (requestId !== requestIdRef.current) return;
                v2RouteBrain = meta.brain;
                v2RouteTask = meta.task;
                v2RouteMs = meta.routeMs;
                if (options?.viaVoice) {
                  markVoiceBackendRouted(meta.model || 'nvidia/nemotron-3.5-super-vl:free');
                }
                // Keep brain name strictly out of the Home UI (shown in Settings only)
                setLiveTaskStatus({
                  stage: hasAttachedFrame
                    ? 'Looking at camera'
                    : meta.fastPath
                      ? 'Fast path'
                      : 'Responding',
                });
                setActiveBrainCue(hasAttachedFrame ? 'vision' : null);

                if (meta.action) {
                  if (meta.action.type === 'sphere_color' && meta.action.colors?.length) {
                    applySphereCommand(
                      meta.action.isGradient
                        ? `gradient ${meta.action.colors.join(' ')}`
                        : `color ${meta.action.colors[0]}`,
                    );
                  } else if (meta.action.type === 'sphere_reset') {
                    applySphereCommand('reset to original obsidian violet');
                  } else if (meta.action.type === 'sphere_state' && meta.action.state) {
                    if (meta.action.state === 'offline') setSphereState('sleeping');
                    else if (meta.action.state === 'idle') setSphereState('idle');
                    else if (meta.action.state === 'error') setSphereState('error');
                  } else if (meta.action.type === 'sphere_zoom') {
                    window.dispatchEvent(
                      new CustomEvent('jarvis:sphere-zoom', {
                        detail: { direction: meta.action.direction, amount: meta.action.amount ?? 0.22 },
                      }),
                    );
                  }
                }
              },
              onFailover: (failoverMeta) => {
                if (requestId !== requestIdRef.current) return;
                const toLabel = failoverMeta.toProvider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter';
                const notice = `${failoverMeta.reason} Now using ${toLabel} (${failoverMeta.toModel}).`;
                setActiveProviderInfo({
                  provider: failoverMeta.toProvider,
                  model: failoverMeta.toModel,
                  fallbackUsed: true,
                  failoverReason: failoverMeta.reason,
                });
                setLiveTaskStatus({ stage: notice });
                setVoiceCaption(notice);
              },
              onRetry: (retryMeta) => {
                if (requestId !== requestIdRef.current) return;
                const waitSec = Math.max(1, Math.round(retryMeta.delayMs / 1000));
                const stage =
                  retryMeta.httpStatus === 429 || retryMeta.code === 'RATE_LIMITED'
                    ? `Nemotron is temporarily busy. Retrying shortly. (Attempt ${retryMeta.attempt}/${retryMeta.maxRetries} · ~${waitSec}s)`
                    : `Temporary issue (HTTP ${retryMeta.httpStatus}). Retrying (${retryMeta.attempt}/${retryMeta.maxRetries} · ~${waitSec}s)…`;
                setLiveTaskStatus({ stage });
                setVoiceCaption(stage);
              },
              onToken: (delta) => {
                if (requestId !== requestIdRef.current) return;
                if (!gotFirstV2Token) {
                  gotFirstV2Token = true;
                  setLiveTaskStatus({ stage: 'Responding' });
                  if (options?.viaVoice) {
                    markVoiceFirstToken(0, activeProviderInfo?.model ?? 'nvidia/nemotron-3.5-super-vl:free');
                  }
                }
                streamedText += delta;
                if (options?.viaVoice && voiceOrchestrator.isRunning) {
                  voiceOrchestrator.feedStreamingDelta(
                    delta,
                    options.language,
                    localEmo.jarvisEmotion,
                  );
                }
                if (flushRafId === null) {
                  flushRafId = requestAnimationFrame(() => flushDraftToUi('thinking'));
                }
              },
              onDone: (meta) => {
                lastFailedTurnRef.current = null;
                if (meta.provider && meta.model) {
                  setActiveProviderInfo({
                    provider: meta.provider,
                    model: meta.model,
                    fallbackUsed: Boolean(meta.fallbackUsed),
                    failoverReason: meta.failoverFrom?.reason ?? null,
                  });
                }
                saveLastBrainInfo({
                  brain: meta.brain || v2RouteBrain,
                  brainName: meta.brainName,
                  model: meta.model,
                  task: meta.task || v2RouteTask,
                  routeMs: meta.routeMs ?? v2RouteMs,
                  firstTokenMs: meta.firstTokenMs,
                  totalMs: meta.totalMs,
                  fastPath: meta.fastPath,
                  cacheHit: meta.cacheHit,
                  timestamp: new Date().toISOString(),
                });
              },
            },
            );
          } finally {
            if (flushRafId !== null) {
              cancelAnimationFrame(flushRafId);
              flushRafId = null;
            }
          }

          if (requestId !== requestIdRef.current) return null;
          const finalCleanReply = extractCleanAssistantReply(v2Res.text || streamedText).reply;
          streamedText = finalCleanReply || streamedText;
          flushDraftToUi('idle');

          // Update sphere expression internally from separated emotion metadata (never shown in chat)
          const doneEmo = v2Res.doneMeta?.emotionState;
          const nextUserEmo = (doneEmo?.detectedUserEmotion || localEmo.userEmotion) as EmotionKey;
          const nextJarvisEmo = (doneEmo?.conversationalIntention || localEmo.jarvisEmotion) as EmotionKey;
          if (settings.autoExpressiveTransitions && nextJarvisEmo && nextJarvisEmo !== emotionRef.current) {
            setEmotion(nextJarvisEmo);
          }

          if (!options?.keepVoiceActive) {
            if (v2Res.doneMeta?.action?.type === 'sphere_state' && v2Res.doneMeta.action.state === 'offline') {
              setSphereState('sleeping');
            } else {
              setSphereState('idle');
            }
            setVoiceCaption('');
          }
          if (settings.chimeEnabled && !options?.viaVoice) {
            playSubtleChime('reply');
          }
          return {
            reply: finalCleanReply,
            userEmotion: nextUserEmo,
            jarvisEmotion: nextJarvisEmo,
          };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return null;
        if (requestId !== requestIdRef.current) return null;

        const isStreamErr = err instanceof StreamChatError;
        const errCode = isStreamErr ? err.code : 'NETWORK_ERROR';
        const isRetryable = isStreamErr
          ? err.retryable || err.code === 'RATE_LIMITED' || err.httpStatus >= 500 || err.httpStatus === 408
          : true;
        const rawMsg =
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'Unable to generate a response right now. Please try again.';
        const providerLabel =
          activeProviderInfo?.provider === 'openrouter' ? 'OpenRouter' : 'NVIDIA Direct';
        const message =
          errCode === 'RATE_LIMITED'
            ? rawMsg.includes('Nemotron is temporarily busy')
              ? rawMsg
              : 'Nemotron is temporarily busy. Retrying shortly.'
            : errCode === 'PAYMENT_REQUIRED'
              ? `${providerLabel} returned HTTP 402 (credits/plan required). Please check your account.`
              : errCode === 'FORBIDDEN'
                ? `${providerLabel} returned HTTP 403 (access forbidden). Check your API key permissions.`
                : errCode === 'REQUEST_TIMEOUT'
                  ? `${providerLabel} request timed out (HTTP 408). Please retry.`
                  : errCode === 'SERVICE_UNAVAILABLE'
                    ? `${providerLabel} is temporarily unavailable (HTTP 503). Please retry shortly.`
                    : errCode === 'BAD_GATEWAY'
                      ? `${providerLabel} gateway error (HTTP 502). Please retry.`
                      : errCode === 'SERVER_ERROR'
                        ? `${providerLabel} encountered a server error (HTTP 500). Please retry.`
                        : rawMsg;

        lastFailedTurnRef.current = {
          text,
          options: {
            viaVoice: options?.viaVoice,
            language: options?.language,
            keepVoiceActive: options?.keepVoiceActive,
          },
          threadId: targetThreadId,
        };

        setSphereState('error');
        setChatError(message);
        setChatErrorCode(errCode);
        setChatErrorRetryable(isRetryable);
        setVoiceCaption(
          errCode === 'RATE_LIMITED'
            ? 'Nemotron is temporarily busy · You can retry below'
            : `${providerLabel} request failed · You can retry below`,
        );
        setLastAssistantReply(null);

        const errorMsg = {
          id: draftAssistantId ?? createId('msg'),
          role: 'assistant' as const,
          content: message,
          timestamp: formatTimeShort(),
          state: 'error' as const,
          isError: true,
        };

        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThreadId) return t;
            const hasDraft = draftAssistantId && t.messages.some((m) => m.id === draftAssistantId);
            return {
              ...t,
              updatedAt: 'Just now',
              messages: hasDraft
                ? t.messages.map((m) => (m.id === draftAssistantId ? errorMsg : m))
                : [...t.messages, errorMsg],
            };
          }),
        );

        pushActivity('state', `${providerLabel} request failed`, message.slice(0, 110));
        return null;
      } finally {
        if (requestId === requestIdRef.current) {
          isGeneratingRef.current = false;
          setIsGenerating(false);
          setLiveTaskStatus(null);
          setActiveBrainCue(null);
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
        }
      }
    },
    [
      isOnline,
      loadMemories,
      micActive,
      micPermission,
      pushActivity,
      section,
      settings.autoExpressiveTransitions,
      settings.chimeEnabled,
      sphereState,
      stopVoiceSession,
      sttSupported,
      voiceSessionStatus,
      wakeStandbyActive,
    ],
  );

  const handleSendMessage = useCallback(
    (rawText: string) => {
      void sendMessageCore(rawText);
    },
    [sendMessageCore],
  );

  const handleCancelActiveTask = useCallback(() => {
    abortControllerRef.current?.abort();
    requestIdRef.current += 1;
    isGeneratingRef.current = false;
    setIsGenerating(false);
    setLiveTaskStatus(null);
    setActiveBrainCue(null);
    setSphereState('idle');
    setVoiceCaption('Task cancelled.');
    void cancelMultiBrainTask();
    void cancelQueuedRequestsV2('background');
  }, []);

  const buildVoiceCallbacks = useCallback(
    () => ({
      onStatusChange: (status: VoiceSessionStatus, caption: string) => {
        setVoiceSessionStatus(status);
        setVoiceCaption(caption);
        if (status === 'standby-wake') {
          setSphereState('sleeping');
        } else if (status === 'listening') {
          setSphereState('listening');
        } else if (status === 'thinking' || status === 'connecting') {
          setSphereState('thinking');
        } else if (status === 'speaking') {
          setSphereState('speaking');
        } else if (status === 'interrupted') {
          setSphereState('interrupted');
        } else if (status === 'error' || status === 'offline') {
          setSphereState('error');
        } else {
          setSphereState('idle');
        }
      },
      onTransportChange: (mode: VoiceTransportMode) => {
        setTransportMode(mode);
      },
      onAudioLevel: (lvl: number) => {
        setAudioLevel(lvl);
      },
      onTranscriptMessage: (role: 'user' | 'assistant', text: string, language?: string) => {
        appendTranscriptMessage(role, text, language);
      },
      onFallbackUserUtterance: async (text: string, language: string) => {
        return await sendMessageCore(text, {
          viaVoice: true,
          language,
          keepVoiceActive: true,
        });
      },
      onError: (message: string, code: string) => {
        if (code === 'MIC_PERMISSION_DENIED') {
          setMicPermission('denied');
        } else if (code === 'MIC_NOT_FOUND' || code === 'STT_UNSUPPORTED') {
          setMicPermission('unsupported');
        }
        setChatError(message);
        pushActivity('voice', 'Voice error', message.slice(0, 120));
      },
      onMicStateChange: (active: boolean) => {
        setMicActive(active);
        if (active) {
          setMicPermission('granted');
        }
      },
      onConversationStateChange: (active: boolean) => {
        setConversationActive(active);
      },
      onWakeStandbyChange: (active: boolean) => {
        setWakeStandbyActive(active);
      },
      onInterrupted: () => {
        pushActivity('voice', 'Speech interrupted', 'Returned immediately to listening.');
      },
      onSessionStopped: () => {
        setVoiceActive(false);
        setMicActive(false);
        setWakeStandbyActive(false);
        setConversationActive(false);
        setVoiceSessionStatus('inactive');
        setTransportMode('idle');
        setAudioLevel(0);
      },
    }),
    [appendTranscriptMessage, pushActivity, sendMessageCore],
  );

  const buildVoiceConfig = useCallback(async () => {
    const cur = settingsRef.current;
    const activeThread = threadsRef.current.find((t) => t.id === activeThreadIdRef.current);
    const history = (activeThread?.messages ?? [])
      .filter((m) => !m.isError && !m.simulatedNote)
      .map((m) => ({ role: m.role, content: m.content }));
    const authToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;

    return {
      listeningMode: cur.listeningMode,
      masterMicEnabled: cur.masterMicEnabled,
      wakeWordEnabled: cur.wakeWordEnabled,
      wakePhrases: cur.wakePhrases,
      sleepCommands: cur.sleepCommands,
      preferredLanguage: cur.preferredLanguage,
      autoLanguageDetection: cur.autoLanguageDetection,
      speechInterruptionEnabled: cur.speechInterruptionEnabled,
      autoResponsePlayback: cur.autoResponsePlayback,
      inactivityTimeoutSec: cur.inactivityTimeoutSec,
      listeningSensitivity: cur.listeningSensitivity,
      emotionalVoiceDelivery: cur.emotionalVoiceDelivery,
      speechPace: cur.speechPace,
      voiceVolume: cur.voiceVolume,
      selectedMicId: cur.selectedMicId,
      selectedVoiceUri: cur.selectedVoiceUri,
      voiceEnabled: cur.voiceEnabled,
      voiceOutputProvider: cur.voiceOutputProvider,
      nativeVoiceProfileId: cur.nativeVoiceProfileId,
      defaultSpeakingStyle: cur.defaultSpeakingStyle,
      voicePitchSemitones: cur.voicePitchSemitones,
      voiceExpressiveness: cur.voiceExpressiveness,
      voiceIntensity: cur.voiceIntensity,
      hinglishSwitching: cur.hinglishSwitching,
      voiceEffects: cur.voiceEffects,
      currentEmotion: emotionRef.current,
      history,
      authToken,
    };
  }, []);

  // Check microphone permission on mount (never calls getUserMedia unprompted!)
  // Auto-arms wake-word standby ONLY if permission is already granted & master switch is ON.
  useEffect(() => {
    let cancelled = false;
    void microphoneService.checkPermissionStatus().then(async (perm) => {
      if (cancelled) return;
      setMicPermission(perm);
      const cur = settingsRef.current;
      if (
        perm === 'granted' &&
        cur.masterMicEnabled &&
        cur.wakeWordEnabled &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false &&
        !voiceOrchestrator.isRunning
      ) {
        const cfg = await buildVoiceConfig();
        if (cancelled) return;
        setVoiceActive(true);
        await voiceOrchestrator.startWakeStandby(cfg, buildVoiceCallbacks(), {
          suppressInitialError: true,
        });
      }
    });
    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleMasterMic = useCallback(() => {
    const nextEnabled = !settingsRef.current.masterMicEnabled;
    if (!nextEnabled) {
      voiceOrchestrator.setMasterMicEnabled(false);
      stopVoiceSession();
      setVoiceCaption('Microphone disabled · Master privacy switch is OFF.');
      pushActivity('voice', 'Master microphone disabled', 'Blocked all listening including wake-word standby.');
    } else {
      setVoiceCaption('Master microphone enabled · Enable wake word or mic to listen.');
      pushActivity('voice', 'Master microphone enabled', 'Listening remains off until explicitly started.');
    }
    handleUpdateSettings({ masterMicEnabled: nextEnabled });
  }, [handleUpdateSettings, pushActivity, stopVoiceSession]);

  const handleToggleWakeStandby = useCallback(async () => {
    const cur = settingsRef.current;
    if (!cur.masterMicEnabled) {
      setVoiceCaption('Master microphone privacy switch is OFF. Turn it ON in Voice & Privacy first.');
      return;
    }

    // Turning wake-word standby OFF does NOT kill an active conversation
    if (cur.wakeWordEnabled && (wakeStandbyActive || voiceOrchestrator.isWakeStandbyActive)) {
      handleUpdateSettings({ wakeWordEnabled: false });
      stopVoiceSession();
      pushActivity('voice', 'Wake-word standby disabled', 'Stopped listening for "Vision".');
      return;
    }

    if (cur.wakeWordEnabled && conversationActive) {
      handleUpdateSettings({ wakeWordEnabled: false });
      pushActivity('voice', 'Wake-word standby disarmed', 'Current conversation stays active until you end it.');
      return;
    }

    setChatError(null);
    handleUpdateSettings({ wakeWordEnabled: true, listeningMode: 'wake-word' });

    if (conversationActive) {
      pushActivity('voice', 'Wake-word standby armed', 'Will listen for "Vision" when this conversation ends.');
      return;
    }

    setVoiceActive(true);
    const cfg = await buildVoiceConfig();
    cfg.wakeWordEnabled = true;
    cfg.listeningMode = 'wake-word';
    pushActivity('voice', 'Wake-word standby started', 'Listening locally in this tab for "Vision".');
    await voiceOrchestrator.startWakeStandby(cfg, buildVoiceCallbacks());
  }, [
    buildVoiceCallbacks,
    buildVoiceConfig,
    conversationActive,
    handleUpdateSettings,
    pushActivity,
    stopVoiceSession,
    wakeStandbyActive,
  ]);

  const handleWakeVision = useCallback(async () => {
    const cur = settingsRef.current;
    const primaryWake = (cur.wakePhrases?.[0] || 'vision').trim();
    if (!cur.masterMicEnabled) {
      handleUpdateSettings({ masterMicEnabled: true, wakeWordEnabled: true, listeningMode: 'wake-word' });
    } else if (!cur.wakeWordEnabled) {
      handleUpdateSettings({ wakeWordEnabled: true, listeningMode: 'wake-word' });
    }
    setChatError(null);
    setSphereState('idle');
    setVoiceActive(true);
    const cfg = await buildVoiceConfig();
    cfg.masterMicEnabled = true;
    cfg.wakeWordEnabled = true;
    cfg.listeningMode = 'wake-word';
    cfg.wakePhrases = cur.wakePhrases?.length ? cur.wakePhrases : ['vision', 'hey vision'];
    pushActivity('voice', 'VISION Wake Armed', `Listening locally for "${primaryWake}".`);
    await voiceOrchestrator.startWakeStandby(cfg, buildVoiceCallbacks());
  }, [buildVoiceCallbacks, buildVoiceConfig, handleUpdateSettings, pushActivity]);

  const handleSleepVision = useCallback(() => {
    voiceOrchestrator.interruptPlayback();
    const cur = settingsRef.current;
    const primaryWake = (cur.wakePhrases?.[0] || 'vision').trim();
    if (conversationActive || voiceOrchestrator.isConversationActive) {
      voiceOrchestrator.endConversation(`Sleeping · Say "${primaryWake}" to wake.`);
    } else {
      stopVoiceSession();
      setVoiceCaption(`Sleeping · Click Wake or say "${primaryWake}" to listen.`);
    }
    setSphereState('sleeping');
    pushActivity('voice', 'VISION Sleep', 'Sphere entered sleep mode.');
  }, [conversationActive, pushActivity, stopVoiceSession]);

  const handleToggleConversationMic = useCallback(async () => {
    const cur = settingsRef.current;
    if (!cur.masterMicEnabled) {
      setVoiceCaption('Master microphone privacy switch is OFF. Turn it ON in Voice & Privacy first.');
      return;
    }

    // Turning conversation mic OFF preserves wake-word standby if enabled!
    if (conversationActive || voiceOrchestrator.isConversationActive) {
      voiceOrchestrator.endConversation();
      pushActivity(
        'voice',
        'Conversation mic turned off',
        cur.wakeWordEnabled
          ? 'Returned to local wake-word standby ("Vision").'
          : 'Microphone released.',
      );
      return;
    }

    setChatError(null);
    setVoiceActive(true);
    if (cur.chimeEnabled) {
      playSubtleChime('wake');
    }

    const cfg = await buildVoiceConfig();
    pushActivity(
      'voice',
      'Conversation mic started',
      `Language: ${cur.preferredLanguage}`,
    );
    await voiceOrchestrator.startConversation(cfg, buildVoiceCallbacks());
  }, [
    buildVoiceCallbacks,
    buildVoiceConfig,
    conversationActive,
    pushActivity,
  ]);

  const micPrivacyInfo = resolveMicPrivacyState({
    masterMicEnabled: settings.masterMicEnabled,
    wakeStandbyActive,
    conversationActive,
    micPermission,
    sttSupported,
    voiceStatus: voiceSessionStatus,
  });

  const activeThreadTitle =
    threads.find((t) => t.id === activeThreadId)?.title ?? null;

  const clientSituationalState = useMemo<ClientSituationalState>(
    () => ({
      online: isOnline,
      activeSection: section,
      activeThreadTitle,
      micPrivacyState: micPrivacyInfo.state,
      micActive,
      wakeStandbyActive,
      masterMicEnabled: settings.masterMicEnabled,
      sphereState,
      emotion,
    }),
    [
      activeThreadTitle,
      emotion,
      isOnline,
      micActive,
      micPrivacyInfo.state,
      section,
      settings.masterMicEnabled,
      sphereState,
      wakeStandbyActive,
    ],
  );

  const handleInterruptSpeech = useCallback(() => {
    voiceOrchestrator.interruptPlayback();
  }, []);

  const handleEnterFloatingMode = useCallback(() => {
    setFloatingMode(true);
    pushActivity(
      'floating',
      'Entered compact floating preview',
      'Draggable frameless sphere active inside this window.',
    );
  }, [pushActivity]);

  const handleCreateThread = useCallback(() => {
    setChatError(null);
    const newThread: ConversationThread = {
      id: createId('thread'),
      title: 'New conversation',
      updatedAt: 'Just now',
      preview: 'Ready when you are.',
      messages: [
        {
          id: createId('msg'),
          role: 'assistant',
          content: "Started a new chat. What's on your mind?",
          timestamp: formatTimeShort(),
          emotion: settings.defaultEmotion,
        },
      ],
    };
    setThreads((prev) => [newThread, ...prev].slice(0, 60));
    setActiveThreadId(newThread.id);
  }, [settings.defaultEmotion]);

  const handleRenameThread = useCallback((id: string, title: string) => {
    const cleaned = title.trim().slice(0, 80);
    if (!cleaned) return;
    setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, title: cleaned } : t)));
  }, []);

  const handleImportThread = useCallback((thread: ConversationThread) => {
    setThreads((prev) => [thread, ...prev.filter((t) => t.id !== thread.id)].slice(0, 60));
    setActiveThreadId(thread.id);
  }, []);

  const handleRegenerateLast = useCallback(() => {
    if (isGeneratingRef.current) return;
    const failed = lastFailedTurnRef.current;
    if (failed && failed.threadId === activeThreadIdRef.current) {
      void sendMessageCore(failed.text, { ...failed.options, isRetry: true });
      return;
    }
    const current = threadsRef.current.find((t) => t.id === activeThreadIdRef.current);
    if (!current) return;
    const lastUser = [...current.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser?.content?.trim()) return;
    void sendMessageCore(lastUser.content, { isRetry: true });
  }, [sendMessageCore]);

  const handleDeleteThread = useCallback(
    (id: string) => {
      setThreads((prev) => {
        const next = prev.filter((t) => t.id !== id);
        if (next.length > 0 && activeThreadId === id) {
          setActiveThreadId(next[0].id);
        }
        return next;
      });
    },
    [activeThreadId],
  );

  const handleSignIn = useCallback(async () => {
    setAuthError(null);
    setMemoryError(null);
    try {
      await signInWithGoogle();
      pushActivity('settings', 'Signed in with Google', 'Persistent memory connected.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setAuthError(msg);
      setMemoryError(msg);
    }
  }, [pushActivity]);

  const handleSignOut = useCallback(async () => {
    try {
      await logOut();
      setMemoryItems([]);
      setPendingSensitive([]);
      setMemoryError(null);
      setAuthError(null);
      pushActivity('settings', 'Signed out', 'Disconnected from persistent memory session.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sign out.';
      setAuthError(msg);
      setMemoryError(msg);
    }
  }, [pushActivity]);

  const handleAddMemory = useCallback(
    async (
      entry: Omit<MemoryItem, 'id' | 'updatedAt'>,
      options?: { confirmSensitive?: boolean },
    ) => {
      const saved = await memoryRepository.save(
        { ...entry, id: '', updatedAt: '' },
        options,
      );
      setMemoryItems((prev) => [saved, ...prev]);
      pushActivity('settings', 'Saved persistent memory', saved.title);
    },
    [pushActivity],
  );

  const handleUpdateMemory = useCallback(
    async (
      id: string,
      entry: Omit<MemoryItem, 'id' | 'updatedAt'>,
      options?: { confirmSensitive?: boolean },
    ) => {
      const updated = await memoryRepository.update(id, entry, options);
      setMemoryItems((prev) => prev.map((m) => (m.id === id ? updated : m)));
      pushActivity('settings', 'Updated persistent memory', updated.title);
    },
    [pushActivity],
  );

  const handleRemoveMemory = useCallback(
    async (id: string) => {
      await memoryRepository.remove(id);
      setMemoryItems((prev) => prev.filter((m) => m.id !== id));
      pushActivity('settings', 'Deleted persistent memory', id);
    },
    [pushActivity],
  );

  const handleClearAllMemories = useCallback(async () => {
    await memoryRepository.clearAll();
    setMemoryItems([]);
    setPendingSensitive([]);
    pushActivity('settings', 'Cleared all persistent memories', 'Marked removed in local SQLite and queued for Neon sync.');
  }, [pushActivity]);

  const handleToggleAutoExtraction = useCallback(
    async (next: boolean) => {
      try {
        const updated = await memoryRepository.updateSettings({
          autoMemoryExtraction: next,
        });
        setAutoMemoryExtraction(updated.autoMemoryExtraction);
        pushActivity(
          'settings',
          `Auto memory extraction ${updated.autoMemoryExtraction ? 'enabled' : 'paused'}`,
          'Preference saved to your account.',
        );
      } catch (err) {
        setMemoryError(
          err instanceof Error ? err.message : 'Unable to update memory preference.',
        );
      }
    },
    [pushActivity],
  );

  const handleApprovePending = useCallback(
    async (index: number) => {
      const cand = pendingSensitive[index];
      if (!cand) return;
      try {
        const saved = await memoryRepository.save(
          {
            id: '',
            updatedAt: '',
            category: cand.category,
            title: cand.title,
            content: cand.content,
            sourceLabel: 'Approved from chat',
            isSensitive: true,
            projectGoal: cand.projectGoal,
            projectDecisions: cand.projectDecisions,
            projectProgress: cand.projectProgress,
            projectNextSteps: cand.projectNextSteps,
          },
          { confirmSensitive: true },
        );
        setMemoryItems((prev) => [saved, ...prev]);
        setPendingSensitive((prev) => prev.filter((_, i) => i !== index));
        pushActivity('settings', 'Approved sensitive memory', saved.title);
      } catch (err) {
        setMemoryError(
          err instanceof Error ? err.message : 'Unable to save sensitive memory.',
        );
      }
    },
    [pendingSensitive, pushActivity],
  );

  const handleDismissPending = useCallback((index: number) => {
    setPendingSensitive((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleToggleGesture = useCallback((id: string) => {
    setGestures((prev) =>
      prev.map((g) => (g.id === id ? { ...g, enabled: !g.enabled } : g)),
    );
  }, []);

  const handleResetAll = useCallback(() => {
    abortControllerRef.current?.abort();
    requestIdRef.current += 1;
    isGeneratingRef.current = false;
    setIsGenerating(false);
    setChatError(null);
    stopVoiceSession();
    setSettings(DEFAULT_SETTINGS);
    setEmotion(DEFAULT_SETTINGS.defaultEmotion);
    setSphereState('idle');
    setThreads(INITIAL_CONVERSATIONS);
    setActiveThreadId(INITIAL_CONVERSATIONS[0].id);
    setGestures(INITIAL_GESTURES);
    setActivity(INITIAL_ACTIVITY);
    setLastAssistantReply(null);
    setVoiceCaption('');
    try {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
      window.localStorage.removeItem(THREADS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }, [stopVoiceSession]);

  // Event-driven sync of workspace/camera/mic/standby state to the Cognitive Core (zero polling)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void cognitiveClient.syncContext({
        workspace: section,
        cameraState: visionState.status === 'active' ? 'active' : 'inactive',
        micActive,
        inStandby: wakeStandbyActive && !micActive,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [section, visionState.status, micActive, wakeStandbyActive]);

  const handlePositionSaved = useCallback(
    (pos: FloatingPosition) => {
      pushActivity(
        'floating',
        'Floating sphere position saved',
        `Coordinates stored locally (${Math.round(pos.x)}, ${Math.round(pos.y)}).`,
      );
    },
    [pushActivity],
  );

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[#030208] text-[#F4F3F8]">
      {/* Desktop Sidebar Rail */}
      <aside
        className={`relative hidden md:flex shrink-0 flex-col overflow-hidden border-r border-red-500/15 bg-[#060309] transition-[width] duration-200 ease-out ${
          settings.sidebarCollapsed ? 'w-[68px]' : 'w-[228px]'
        }`}
      >
        {/* Subtle crimson ambient edge glow matching VISION desktop reference */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 140% 45% at 0% 8%, rgba(220,38,38,0.16), transparent 65%), radial-gradient(ellipse 130% 40% at 0% 96%, rgba(220,38,38,0.14), transparent 62%)',
          }}
        />

        {/* Brand Mark */}
        <div
          className={`relative z-10 flex items-center pt-5 pb-4 ${
            settings.sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              if (spatialState.mode !== 'off') spatialStore.setMode('off');
              setSection('home');
            }}
            className="flex min-w-0 items-center gap-3 text-left"
          >
            {/* 4-point crimson star mark */}
            <svg
              width="28"
              height="28"
              viewBox="0 0 32 32"
              aria-hidden="true"
              className="shrink-0 drop-shadow-[0_0_12px_rgba(239,68,68,0.65)]"
            >
              <path
                d="M16 1 C17.5 11.5 20.5 14.5 31 16 C20.5 17.5 17.5 20.5 16 31 C14.5 20.5 11.5 17.5 1 16 C11.5 14.5 14.5 11.5 16 1 Z"
                fill="url(#visionStarGrad)"
              />
              <defs>
                <linearGradient id="visionStarGrad" x1="0" y1="0" x2="32" y2="32">
                  <stop offset="0%" stopColor="#FF5F6D" />
                  <stop offset="55%" stopColor="#EF4444" />
                  <stop offset="100%" stopColor="#B91C1C" />
                </linearGradient>
              </defs>
            </svg>
            {!settings.sidebarCollapsed && (
              <div className="min-w-0">
                <div className="font-[var(--font-display)] text-[17px] font-medium tracking-[0.2em] text-white leading-none">
                  VISION
                </div>
                <div className="mt-1 truncate text-[10px] text-[#A29BB8]">
                  Your Spatial AI Assistant
                </div>
              </div>
            )}
          </button>
          {!settings.sidebarCollapsed && (
            <button
              type="button"
              onClick={() =>
                handleUpdateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })
              }
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#7D7794] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {settings.sidebarCollapsed && (
          <div className="relative z-10 flex justify-center pb-2">
            <button
              type="button"
              onClick={() => handleUpdateSettings({ sidebarCollapsed: false })}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#7D7794] hover:bg-white/[0.06] hover:text-white"
            >
              <PanelLeftOpen className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 12-Item Desktop Navigation */}
        <nav className="relative z-10 flex-1 overflow-y-auto px-2.5 py-1 space-y-0.5" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              section === item.key ||
              (item.key === 'chat' && section === 'conversations' && !educationOpen) ||
              (item.key === 'education' && section === 'chat' && educationOpen);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  if (item.key === 'spatial') {
                    if (spatialState.mode === 'off') {
                      spatialStore.setMode('hologram', 'Spatial Studio opened');
                    }
                    setSection('spatial');
                  } else {
                    if (spatialState.mode !== 'off') {
                      spatialStore.setMode('off');
                    }
                    if (item.key === 'education') {
                      setEducationTab('dashboard');
                      setEducationOpen(true);
                      setSection('education');
                    } else if (item.key === 'chat') {
                      setEducationOpen(false);
                      setSection('chat');
                    } else if (item.key === 'research') {
                      setEducationOpen(false);
                      setSection('research');
                    } else if (item.key === 'diagnostics') {
                      setSettingsInitialTab('performance');
                      setSection('diagnostics');
                    } else if (item.key === 'settings') {
                      setSettingsInitialTab('appearance');
                      setSection('settings');
                    } else {
                      setSection(item.key);
                    }
                  }
                }}
                title={settings.sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`group relative flex w-full items-center rounded-xl py-2.5 text-[13px] font-medium transition-all duration-150 whitespace-nowrap ${
                  settings.sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3'
                } ${
                  active
                    ? 'border border-red-500/55 bg-gradient-to-r from-[#DC2626]/38 via-[#991B1B]/18 to-transparent text-white shadow-[0_0_20px_rgba(220,38,38,0.2)]'
                    : 'border border-transparent text-[#A8A1BF] hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition ${
                    active ? 'text-white' : 'text-[#847D9B] group-hover:text-white'
                  }`}
                />
                {!settings.sidebarCollapsed && (
                  <>
                    <span className="flex-1 text-left truncate">{item.label}</span>
                    {item.badge && (
                      <span className="rounded-md bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Workspace Profile + Readiness */}
        <div className="relative z-10 space-y-2 border-t border-white/[0.07] p-2.5">
          {authUser ? (
            <div
              className={`flex items-center rounded-xl border border-white/[0.08] bg-[#0D0814]/85 p-2 text-[12px] ${
                settings.sidebarCollapsed ? 'justify-center' : 'justify-between gap-2'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/15 bg-gradient-to-br from-violet-500/35 to-red-500/30 text-[12px] font-semibold text-white">
                  {(authUser.displayName || authUser.email || 'U').slice(0, 1).toUpperCase()}
                </span>
                {!settings.sidebarCollapsed && (
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-white">
                      {authUser.displayName || authUser.email?.split('@')[0] || 'Signed in'}
                    </div>
                    <div className="truncate text-[10px] text-[#8E87A5]">
                      {authUser.email || 'Google Account'}
                    </div>
                  </div>
                )}
              </div>
              {!settings.sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  aria-label="Sign out"
                  title="Sign out"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#7D7794] hover:bg-white/[0.08] hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignIn()}
              disabled={authLoading}
              title={settings.sidebarCollapsed ? 'Sign in' : undefined}
              className={`flex w-full items-center rounded-xl border border-white/[0.08] bg-[#0D0814]/85 p-2 text-left text-[12px] text-[#E4DFF2] transition hover:border-violet-400/40 hover:bg-[#140D20] disabled:opacity-50 ${
                settings.sidebarCollapsed ? 'justify-center' : 'gap-2.5'
              }`}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/15 bg-gradient-to-br from-violet-500/30 to-red-500/25 text-white">
                <LogIn className="h-3.5 w-3.5" />
              </span>
              {!settings.sidebarCollapsed && (
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-white">Local Workspace</div>
                  <div className="truncate text-[10px] text-[#8E87A5]">Sign in for cloud sync</div>
                </div>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSettingsInitialTab('performance');
              setSection('diagnostics');
            }}
            className={`flex w-full items-center rounded-xl border border-emerald-500/20 bg-[#08120F]/75 py-2 text-[11px] transition hover:border-emerald-400/40 ${
              settings.sidebarCollapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  egressStatus.offline ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
              />
              {!settings.sidebarCollapsed && (
                <div className="min-w-0 text-left leading-tight">
                  <div className="truncate font-medium text-emerald-300">
                    {egressStatus.offline ? 'Local Mode' : 'System Ready'}
                  </div>
                  <div className="truncate text-[9.5px] text-[#84968F]">
                    {egressStatus.offline ? 'Offline SQLite' : 'v3.0 Desktop UI'}
                  </div>
                </div>
              )}
            </div>
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar & Slide Drawer */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-40 flex items-center justify-between border-b border-white/[0.08] bg-[#060309]/95 px-4 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-2.5">
          <svg width="20" height="20" viewBox="0 0 32 32" aria-hidden="true">
            <path
              d="M16 1 C17.5 11.5 20.5 14.5 31 16 C20.5 17.5 17.5 20.5 16 31 C14.5 20.5 11.5 17.5 1 16 C11.5 14.5 14.5 11.5 16 1 Z"
              fill="#EF4444"
            />
          </svg>
          <span className="font-[var(--font-display)] text-[15px] font-medium tracking-[0.2em] text-white">
            VISION
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label="Toggle navigation menu"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A8A1BF] hover:text-white"
        >
          {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {mobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/70 pt-14"
          onClick={() => setMobileMenuOpen(false)}
        >
          <nav
            className="w-60 h-full border-r border-white/[0.06] bg-[#07070A] p-3 space-y-1"
            onClick={(e) => e.stopPropagation()}
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                section === item.key ||
                (item.key === 'chat' && section === 'conversations');
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.key === 'spatial') {
                      if (spatialState.mode === 'off') {
                        spatialStore.setMode('hologram', 'Spatial Studio opened');
                      }
                    } else if (spatialState.mode !== 'off') {
                      spatialStore.setMode('off');
                    }
                    setSection(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-[13px] font-medium ${
                    active ? 'bg-[#DC2626]/14 text-[#F2F2F5]' : 'text-[#8B8B96]'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#EF4444]' : ''}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
            {authUser ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignOut();
                }}
                className="mt-4 flex w-full items-center gap-3 border-t border-white/[0.06] px-3.5 pt-4 pb-2 text-[13px] text-[#8B8B96]"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span className="truncate">Sign out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleSignIn();
                }}
                className="mt-4 flex w-full items-center gap-3 border-t border-white/[0.06] px-3.5 pt-4 pb-2 text-[13px] text-[#C4C4CE]"
              >
                <LogIn className="h-4 w-4 shrink-0 text-[#EF4444]" />
                <span>Sign in for Memory</span>
              </button>
            )}
          </nav>
        </div>
      )}

      {/* Main Content Stage — 9 Dedicated Workspaces */}
      <main className="flex-1 min-w-0 h-full pt-[53px] md:pt-0">
        {section === 'home' && (
          <Dashboard
            emotion={emotion}
            sphereState={sphereState}
            audioLevel={audioLevel}
            settings={settings}
            lastAssistantReply={lastAssistantReply}
            replyVisible={replyVisible}
            isGenerating={isGenerating}
            chatError={chatError}
            chatErrorCode={chatErrorCode}
            chatErrorRetryable={chatErrorRetryable}
            voiceActive={voiceActive}
            micActive={micActive}
            wakeStandbyActive={wakeStandbyActive}
            conversationActive={conversationActive}
            micPrivacyInfo={micPrivacyInfo}
            transportMode={transportMode}
            voiceCaption={voiceCaption}
            openRouterConfigured={openRouterConfigured}
            isOnline={isOnline}
            cameraActive={visionState.status === 'active'}
            cameraStateLabel={visionState.continuousState}
            userDisplayName={authUser?.displayName || authUser?.email || null}
            visionSignal={visionState.sphereSignal}
            brainCue={null}
            liveTaskStatus={liveTaskStatus ? { stage: liveTaskStatus.stage } : null}
            activeProviderInfo={activeProviderInfo}
            threads={threads}
            activeThreadId={activeThreadId}
            drawerOpen={chatDrawerOpen}
            pendingSensitive={pendingSensitive}
            onToggleDrawer={() => setChatDrawerOpen((v) => !v)}
            onCloseDrawer={() => setChatDrawerOpen(false)}
            onSelectThread={(id) => {
              setActiveThreadId(id);
              setChatError(null);
              setChatErrorCode(null);
            }}
            onCreateThread={handleCreateThread}
            onRenameThread={handleRenameThread}
            onDeleteThread={handleDeleteThread}
            onImportThread={handleImportThread}
            onRegenerateLast={handleRegenerateLast}
            onRetryLastError={handleRegenerateLast}
            onApprovePending={handleApprovePending}
            onDismissPending={handleDismissPending}
            onCancelTask={handleCancelActiveTask}
            onSendMessage={handleSendMessage}
            onToggleConversationMic={() => void handleToggleConversationMic()}
            onToggleWakeStandby={() => void handleToggleWakeStandby()}
            onWakeVision={() => void handleWakeVision()}
            onSleepVision={handleSleepVision}
            onToggleMasterMic={handleToggleMasterMic}
            onUpdateSettings={handleUpdateSettings}
            onInterruptSpeech={handleInterruptSpeech}
            onEnterFloatingMode={handleEnterFloatingMode}
            onNavigate={(next) => {
              if (next === 'spatial' && spatialState.mode === 'off') {
                spatialStore.setMode('hologram', 'Spatial Studio opened');
              } else if (next !== 'spatial' && spatialState.mode !== 'off') {
                spatialStore.setMode('off');
              }
              if (next === 'diagnostics') {
                setSettingsInitialTab('performance');
              } else if (next === 'education') {
                setEducationTab('dashboard');
                setEducationOpen(true);
              } else if (next === 'chat' || next === 'research') {
                setEducationOpen(false);
              }
              setSection(next);
            }}
            onOpenDiagnostics={() => {
              setSettingsInitialTab('performance');
              setSection('diagnostics');
            }}
            onToggleCamera={() => {
              if (visionState.status === 'active') {
                visionOrchestrator.stopAll();
              } else {
                void visionOrchestrator.startCamera(
                  visionState.settings.camera.primaryDeviceId || undefined,
                );
              }
            }}
            onOpenHologram={() => {
              spatialStore.setMode('hologram', 'Hologram Mode activated');
              setSection('spatial');
            }}
            onOpenAr={() => {
              spatialStore.setMode('ar', 'AR Mode activated');
              setSection('spatial');
            }}
            onOpenEducation={(nextTab = 'dashboard', subjId = null) => {
              setEducationTab(nextTab);
              setEducationSubjectId(subjId);
              setEducationOpen(true);
              setSection('education');
            }}
            onQuickStartTeach={(prompt) => {
              setEducationTab('lessons');
              setEducationSubjectId(null);
              setEducationPendingPrompt(prompt);
              setEducationOpen(true);
              setSection('education');
            }}
          />
        )}

        {(section === 'chat' || section === 'conversations' || section === 'education' || section === 'research') && (
          <ChatWorkspace
            mode={section === 'education' || educationOpen ? 'learning' : 'chat'}
            onModeChange={(nextMode) => {
              setEducationOpen(nextMode === 'learning');
              setSection(nextMode === 'learning' ? 'education' : 'chat');
            }}
            threads={threads}
            activeThreadId={activeThreadId}
            isGenerating={isGenerating}
            pendingSensitive={pendingSensitive}
            onApprovePending={handleApprovePending}
            onDismissPending={handleDismissPending}
            onSelectThread={(id) => {
              setActiveThreadId(id);
              setChatError(null);
              setChatErrorCode(null);
            }}
            onCreateThread={handleCreateThread}
            onRenameThread={handleRenameThread}
            onDeleteThread={handleDeleteThread}
            onSendMessage={handleSendMessage}
            onStopGeneration={handleCancelActiveTask}
            onRegenerateLast={handleRegenerateLast}
            onOpenSettings={() => {
              setSettingsInitialTab('ai');
              setSection('settings');
            }}
            activeProviderLabel={
              activeProviderInfo
                ? `${activeProviderInfo.provider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'} · ${activeProviderInfo.model.replace(/^nvidia\//, '')}`
                : null
            }
            educationTab={educationTab}
            educationSubjectId={educationSubjectId}
            educationPendingPrompt={educationPendingPrompt}
            onConsumeEducationPrompt={() => setEducationPendingPrompt(null)}
          />
        )}

        {section === 'vision' && (
          <LiveVisionPanel
            onSaveSummaryToMemory={(summary) => {
              void handleAddMemory({
                category: 'reference',
                title: 'Visual observation',
                content: summary,
                sourceLabel: 'Live Vision',
              });
            }}
            onOpenVisionSettings={() => {
              setSettingsInitialTab('vision');
              setSection('settings');
            }}
          />
        )}

        {section === 'spatial' && (
          <SpatialWorkspace
            spatial={spatialState}
            spatialManipulation={spatialManipulation}
            visionSnapshot={visionState.snapshot}
            cameraStream={visionState.primaryStream}
            cameraActive={visionState.status === 'active'}
            onStartCamera={async () => {
              await visionOrchestrator.startCamera(
                visionState.settings.camera.primaryDeviceId || undefined,
              );
            }}
            onStopCamera={() => visionOrchestrator.stopAll()}
            onEmergencyShutdown={() => {
              visionOrchestrator.stopAll();
              spatialStore.emergencyShutdown();
            }}
          />
        )}

        {(section === 'automation' || section === 'tools') && (
          <AutomationWorkspace
            onOpenIntegrations={() => setSection('integrations')}
          />
        )}

        {section === 'integrations' && (
          <div className="h-full overflow-y-auto bg-[#030208] px-6 py-8 md:px-10">
            <div className="mx-auto max-w-5xl">
              <IntegrationsCentrePanel
                onOpenKeyVault={() => {
                  setSettingsInitialTab('security');
                  setSection('settings');
                }}
              />
            </div>
          </div>
        )}

        {section === 'memory' && (
          <MemoryPanel
            items={memoryItems}
            isAuthenticated={Boolean(authUser)}
            authLoading={authLoading}
            userEmail={authUser?.email ?? null}
            loading={memoryLoading}
            error={memoryError}
            autoExtraction={autoMemoryExtraction}
            pendingSensitive={pendingSensitive}
            onSignIn={handleSignIn}
            onAddItem={handleAddMemory}
            onUpdateItem={handleUpdateMemory}
            onRemoveItem={handleRemoveMemory}
            onClearAll={handleClearAllMemories}
            onToggleAutoExtraction={handleToggleAutoExtraction}
            onApprovePending={handleApprovePending}
            onDismissPending={handleDismissPending}
            onRefresh={loadMemories}
          />
        )}

        {section === 'activity' && (
          <ActivityPanel
            events={activity}
            onClearEvents={() => setActivity([])}
          />
        )}

        {(section === 'settings' || section === 'diagnostics') && (
          <SettingsPanel
            key={section === 'diagnostics' ? 'diagnostics' : (settingsInitialTab ?? 'default')}
            initialTab={section === 'diagnostics' ? 'performance' : settingsInitialTab}
            settings={settings}
            emotion={emotion}
            sphereState={sphereState}
            gestures={gestures}
            micActive={micActive}
            micPrivacyInfo={micPrivacyInfo}
            onUpdateSettings={handleUpdateSettings}
            onToggleMasterMic={handleToggleMasterMic}
            onToggleGesture={handleToggleGesture}
            onDisableMic={stopVoiceSession}
            onEnterFloatingMode={handleEnterFloatingMode}
            onResetAll={handleResetAll}
            onOpenSetupWizard={() => setWizardOpen(true)}
            onRunSphereCommand={applySphereCommand}
            onCredentialsChanged={() => {
              void refreshOpenRouterStatus();
              pushActivity('settings', 'AI provider settings updated', 'API credentials or model preferences changed.');
            }}
          />
        )}
      </main>

      {/* Compact Floating Assistant Simulation Overlay (strictly opt-in) */}
      {floatingMode && (
        <FloatingAssistant
          emotion={emotion}
          sphereState={sphereState}
          audioLevel={audioLevel}
          settings={settings}
          onExpand={() => setFloatingMode(false)}
          onToggleLock={() =>
            handleUpdateSettings({ sphereLocked: !settings.sphereLocked })
          }
          onTriggerVoice={() => void handleToggleConversationMic()}
          onPositionSaved={handlePositionSaved}
        />
      )}

      {/* Fullscreen Spatial Overlay only when triggered outside Spatial Studio */}
      {section !== 'spatial' && spatialState.mode === 'hologram' && (
        <>
          <HologramViewport
            spatial={spatialState}
            spatialManipulation={spatialManipulation}
            visionSnapshot={visionState.snapshot}
            cameraActive={visionState.status === 'active'}
            onToggleCamera={() => {
              if (visionState.status === 'active') {
                visionOrchestrator.stopAll();
              } else {
                void visionOrchestrator.startCamera(visionState.settings.camera.primaryDeviceId || undefined);
              }
            }}
            onOpenAr={() => spatialStore.setMode('ar', 'Switched to AR Mode')}
            onEmergencyShutdown={() => {
              visionOrchestrator.stopAll();
              spatialStore.emergencyShutdown();
            }}
            onClose={() => spatialStore.setMode('off')}
          />
          {/* Smoothly docked crimson particle AtomicSphere companion */}
          <div
            title="VISION Core — Click to exit Hologram Mode"
            onClick={() => spatialStore.setMode('off')}
            className="fixed bottom-4 left-4 z-50 h-20 w-20 cursor-pointer overflow-hidden rounded-full border border-red-500/35 bg-[#050507]/85 shadow-[0_8px_28px_rgba(220,38,38,0.22)] transition-transform hover:scale-105"
          >
            <AtomicSphere
              emotion={emotion}
              state={sphereState}
              sizeMultiplier={0.95}
              animationSpeed={settings.animationSpeed}
              brightness={settings.sphereBrightness}
              sphereOpacity={settings.sphereOpacity}
              energyPulse={settings.sphereEnergyPulse}
              colorMode={settings.sphereColorMode}
              customPalette={settings.sphereCustomPalette}
              appearance={settings.sphereAppearance}
              particleQuality="low"
              reducedMotion={settings.reducedMotion}
              audioLevel={audioLevel}
              interactive={false}
              visionSignal={visionState.sphereSignal}
              variant="compact"
            />
          </div>
        </>
      )}

      {/* Separate WebXR / Camera-Overlay AR Mode when triggered outside Spatial Studio */}
      {section !== 'spatial' && spatialState.mode === 'ar' && (
        <ARViewport
          spatial={spatialState}
          cameraStream={visionState.primaryStream}
          cameraActive={visionState.status === 'active'}
          onStartCamera={async () => {
            await visionOrchestrator.startCamera(visionState.settings.camera.primaryDeviceId || undefined);
          }}
          onStopCamera={() => visionOrchestrator.stopAll()}
          onBackToHologram={() => spatialStore.setMode('hologram', 'Returned to Hologram Mode')}
          onEmergencyShutdown={() => {
            visionOrchestrator.stopAll();
            spatialStore.emergencyShutdown();
          }}
          onClose={() => spatialStore.setMode('off')}
        />
      )}

      {/* Subtle non-pulsating background perception / exclusive sphere control HUD badges */}
      {(visionState.continuousState !== 'OFF' || sphereControl.active) && (
        <div className="fixed right-4 top-3 z-[60] flex items-center gap-2 pointer-events-auto">
          {visionState.continuousState !== 'OFF' && (
            <button
              type="button"
              onClick={() => visionOrchestrator.setPreviewVisible(!visionState.settings.camera.previewVisible)}
              className="rounded border border-red-500/40 bg-[#0b0708]/95 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-red-100 hover:border-red-400"
              title="Toggle hidden camera preview (perception continues regardless)"
            >
              CAM: {visionState.continuousState}
              {visionState.snapshot.objects.length > 0 ? ` · ${visionState.snapshot.objects.length} obj` : ''}
              {visionState.snapshot.animals.length > 0 ? ` · ${visionState.snapshot.animals.length} ani` : ''}
            </button>
          )}
          {sphereControl.active && (
            <button
              type="button"
              onClick={() => sphereControlService.release()}
              className="rounded border border-red-500/70 bg-red-950/90 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-white hover:bg-red-900"
              title="Click or say 'Jarvis, release sphere control.' to return control"
            >
              SPHERE HAND CONTROL
            </button>
          )}
        </div>
      )}

      {/* Optional toggleable Camera Preview (HIDDEN by default while background perception runs) */}
      {visionState.status === 'active' && visionState.settings.camera.previewVisible && (
        <div className="fixed bottom-4 right-4 z-[65] w-64 overflow-hidden rounded-xl border border-red-500/35 bg-black/95 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/[0.08] px-2.5 py-1.5 text-[10px] font-mono text-zinc-300">
            <span>VISION CAMERA ({visionState.continuousState})</span>
            <button
              type="button"
              onClick={() => visionOrchestrator.setPreviewVisible(false)}
              className="text-zinc-400 hover:text-white"
            >
              Hide
            </button>
          </div>
          <video
            autoPlay
            muted
            playsInline
            ref={(el) => {
              if (el && el.srcObject !== visionState.primaryStream) {
                el.srcObject = visionState.primaryStream;
              }
            }}
            className={`aspect-video w-full object-cover ${visionState.settings.camera.mirror ? 'scale-x-[-1]' : ''}`}
          />
        </div>
      )}

      {/* Optional First-Time Setup Wizard */}
      <SetupWizard
        open={wizardOpen}
        settings={settings}
        currentEmotion={emotion}
        onUpdateSettings={handleUpdateSettings}
        onClose={(dismissed) => {
          setWizardOpen(false);
          if (dismissed) {
            try {
              window.localStorage.setItem(WIZARD_DISMISSED_KEY, '1');
            } catch {
              // Ignore
            }
          }
        }}
        onComplete={() => {
          setWizardOpen(false);
          try {
            window.localStorage.setItem(WIZARD_DISMISSED_KEY, '1');
          } catch {
            // Ignore
          }
          pushActivity('settings', 'Setup wizard completed', 'Provider configuration saved.');
        }}
      />

      {/* Subtle non-blocking Learning auto-switch notice */}
      {educationNotice && (
        <div
          role="status"
          className="fixed top-4 left-1/2 z-[70] -translate-x-1/2 rounded-lg border border-[#DC2626]/40 bg-[#14080A]/95 px-4 py-2 text-[12px] font-medium text-red-100 shadow-xl"
        >
          {educationNotice}
        </div>
      )}

      {/* Visible dismissible Google Sign-In error banner */}
      {authError && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 z-[80] flex max-w-xl w-[calc(100%-2rem)] -translate-x-1/2 items-start justify-between gap-3 rounded-lg border border-red-400/35 bg-[#16090B]/95 px-4 py-3 text-[12.5px] leading-relaxed text-red-100 shadow-2xl"
        >
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => setAuthError(null)}
            aria-label="Dismiss sign-in error"
            className="shrink-0 rounded p-0.5 text-red-200/80 hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
