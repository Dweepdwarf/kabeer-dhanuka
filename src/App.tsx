import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  Clapperboard,
  Cpu,
  Eye,
  Home,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { ActivityPanel } from './components/ActivityPanel';
import { AgentPanel } from './components/AgentPanel';
import { ChatInterface } from './components/ChatInterface';
import { CreativeStudioPanel } from './components/CreativeStudioPanel';
import { Dashboard } from './components/Dashboard';
import { FloatingAssistant } from './components/FloatingAssistant';
import { IntelligencePanel } from './components/IntelligencePanel';
import { MemoryPanel } from './components/MemoryPanel';
import { SettingsPanel, type SettingsTab } from './components/SettingsPanel';
import { SetupWizard } from './components/SetupWizard';
import { WorkspaceHubPanel } from './components/WorkspaceHubPanel';
import { LiveVisionPanel } from './components/vision/LiveVisionPanel';
import {
  HologramViewport,
  type HologramControlState,
} from './components/spatial/HologramViewport';
import { AirDrawingCanvas } from './components/spatial/AirDrawingCanvas';
import {
  HOLOGRAM_PRESETS,
  matchHologramPreset,
  type HologramPresetId,
} from './services/spatial/hologramModels';
import {
  connectLastTwoShapes,
  convertAllFreehandToDigital,
  createFlowchartTemplate,
  createGraphTemplate,
  createMindMapTemplate,
  createScientificDiagramTemplate,
  createShapeElement,
  exportDiagramToSvg,
  type DiagramElement,
} from './services/spatial/diagramEngine';
import {
  executeLocalMediaAction,
  resolveGestureAction,
} from './services/spatial/gestureActionController';
import { visionOrchestrator, type VisionState } from './services/vision/VisionOrchestrator';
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
import { interpretVoiceControlCommand } from './services/multiBrain/voiceCommandInterpreter';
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

const NAV_ITEMS: Array<{
  key: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'home', label: 'Home', icon: Home },
  { key: 'vision', label: 'Vision', icon: Eye },
  { key: 'creative', label: 'Creative Studio', icon: Clapperboard },
  { key: 'workspace', label: 'Workspace', icon: LayoutGrid },
  { key: 'conversations', label: 'Conversations', icon: MessageSquare },
  { key: 'memory', label: 'Memory', icon: Brain },
  { key: 'agents', label: 'Agents', icon: Bot },
  { key: 'intelligence', label: 'Intelligence', icon: Cpu },
  { key: 'activity', label: 'Activity', icon: Activity },
  { key: 'settings', label: 'Settings', icon: Settings },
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
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        masterMicEnabled:
          typeof parsed.masterMicEnabled === 'boolean'
            ? parsed.masterMicEnabled
            : DEFAULT_SETTINGS.masterMicEnabled,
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
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  });
  const [transportMode, setTransportMode] = useState<VoiceTransportMode>('idle');
  const [voiceCaption, setVoiceCaption] = useState('');
  const [lastAssistantReply, setLastAssistantReply] = useState<string | null>(null);
  const [replyVisible, setReplyVisible] = useState(true);
  const [openRouterConfigured, setOpenRouterConfigured] = useState<boolean | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [threads, setThreads] = useState<ConversationThread[]>(INITIAL_CONVERSATIONS);
  const [activeThreadId, setActiveThreadId] = useState<string>(INITIAL_CONVERSATIONS[0].id);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [memoryItems, setMemoryItems] = useState<MemoryItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [autoMemoryExtraction, setAutoMemoryExtraction] = useState(true);
  const [pendingSensitive, setPendingSensitive] = useState<PendingSensitiveMemory[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>(INITIAL_ACTIVITY);
  const [gestures, setGestures] = useState<GestureBinding[]>(INITIAL_GESTURES);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [visionState, setVisionState] = useState<VisionState>(() => visionOrchestrator.getState());
  const [liveTaskStatus, setLiveTaskStatus] = useState<{
    stage: string;
    brainName?: string;
    model?: string;
  } | null>(null);
  const [activeBrainCue, setActiveBrainCue] = useState<
    'reasoning' | 'research' | 'creative' | 'vision' | 'collaboration' | null
  >(null);

  const [hologramOpen, setHologramOpen] = useState(false);
  const [hologramControl, setHologramControl] = useState<HologramControlState>({
    preset: 'atom',
    selectedPart: null,
    hiddenParts: [],
    interactionMode: 'rotate',
    exploded: false,
    zoom: 1,
    rotYOffset: 0,
    rotXOffset: 0,
    paused: false,
  });
  const [airDrawingOpen, setAirDrawingOpen] = useState(false);
  const [diagramElements, setDiagramElements] = useState<DiagramElement[]>([]);

  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => visionOrchestrator.subscribe(setVisionState), []);
  useEffect(() => {
    const el = pipVideoRef.current;
    if (section === 'vision' || !el) return;
    if (visionState.primaryStream) {
      el.muted = true;
      el.playsInline = true;
      if (el.srcObject !== visionState.primaryStream) {
        el.srcObject = visionState.primaryStream;
      }
      visionOrchestrator.attachVideoElement(el);
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
      visionOrchestrator.detachVideoElement(el);
    }
    return () => {
      el.srcObject = null;
      visionOrchestrator.detachVideoElement(el);
    };
  }, [section, visionState.primaryStream, visionState.status]);
  useEffect(() => {
    return visionOrchestrator.onGesture((evt) => {
      const st = visionOrchestrator.getState();
      const dispatch = resolveGestureAction(evt, st.settings);
      if (!dispatch.handled || !dispatch.action) return;
      executeLocalMediaAction(dispatch.action);
    });
  }, []);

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

  // Track network online/offline status for minimal Home HUD
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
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
      return overview;
    } catch {
      return null;
    }
  }, []);

  // Check OpenRouter readiness + offer Setup Wizard once when not yet configured
  useEffect(() => {
    let cancelled = false;
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(WIZARD_DISMISSED_KEY) === '1';
    } catch {
      dismissed = false;
    }

    void refreshOpenRouterStatus().then((overview) => {
      if (!cancelled && overview && !overview.providers.openrouter.configured && !dismissed) {
        setWizardOpen(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshOpenRouterStatus]);

  // Escape exits compact floating mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
      options?: { viaVoice?: boolean; language?: string; keepVoiceActive?: boolean; visualContext?: string },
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
            ? 'Sleeping · Listening locally for "Jarvis".'
            : 'Sleeping · Say wake word or tap mic to resume.',
        );
        const sleepReply = canStandby
          ? 'Going to sleep. Say "Jarvis" whenever you need me.'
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
          setSection(action.section);
        } else if (action.type === 'open_settings_tab') {
          setSettingsInitialTab(action.tab as SettingsTab);
          setSection('settings');
        } else if (action.type === 'stop_speaking') {
          voiceOrchestrator.stopSpeaking();
          setSphereState('idle');
        } else if (action.type === 'take_screenshot') {
          if (visionOrchestrator.getState().status !== 'active') {
            voiceUiCmd.reply = 'The camera is not active yet. Say "turn on the camera" first.';
          } else {
            setSection('vision');
          }
        } else if (action.type === 'open_vision') {
          setSection('vision');
        } else if (action.type === 'start_camera') {
          const started = await visionOrchestrator.startCamera();
          const st = visionOrchestrator.getState();
          voiceUiCmd.reply = started
            ? 'Camera is live. Ask me what I can see or to read text anytime.'
            : st.error ||
              'I could not access your camera. Please check browser camera permission or ensure no other app is using it.';
        } else if (action.type === 'stop_camera') {
          visionOrchestrator.stopAll();
        } else if (action.type === 'analyze_camera') {
          const st = visionOrchestrator.getState();
          if (st.status !== 'active') {
            voiceUiCmd.reply =
              'Your camera is currently off. Say "turn on the camera" and I will inspect the scene for you.';
          } else {
            const wantsOcr = /\bread\b.*\btext\b|\bocr\b/i.test(text);
            let verifiedVisualContext = '';
            try {
              setLiveTaskStatus({ stage: 'Understanding', brainName: 'Vision Brain' });
              if (wantsOcr) {
                const ocr = await visionOrchestrator.runOcrSnapshot();
                if (ocr?.text?.trim()) {
                  verifiedVisualContext += `Detected OCR text: "${ocr.text.trim().slice(0, 1200)}"\n`;
                }
              }
              const analysis = await visionOrchestrator.analyzeCurrentFrameWithCloud(action.prompt);
              if (analysis?.ok && analysis.text) {
                verifiedVisualContext += `Live camera frame analysis (${analysis.model || 'vision model'}): ${analysis.text.trim()}`;
              } else if (!analysis && !verifiedVisualContext) {
                voiceUiCmd.reply =
                  visionOrchestrator.getState().cloudError ||
                  'Unable to analyze the current camera frame right now.';
              }
            } catch (err) {
              if (!verifiedVisualContext) {
                voiceUiCmd.reply =
                  err instanceof Error
                    ? err.message
                    : 'Unable to analyze the current camera frame right now.';
              }
            }
            if (verifiedVisualContext.trim()) {
              // Hand verified visual observation directly to the unified primary JARVIS brain
              return await sendMessageCore(text, {
                ...options,
                visualContext: verifiedVisualContext.trim().slice(0, 2200),
              });
            }
            // Fall through to honest local reply if vision couldn't capture or analyze
          }
        } else if (action.type === 'open_hologram') {
          if (action.askWhatToVisualize) {
            setHologramOpen(true);
            voiceUiCmd.reply =
              'Hologram workspace is open. What would you like me to visualise — an atom, solar system, human skeleton, heart, brain, neural network, or 3D diagram?';
          } else {
            const matchedPreset =
              matchHologramPreset(action.preset ?? text) ?? hologramControl.preset ?? 'atom';
            setHologramControl((prev) => ({
              ...prev,
              preset: matchedPreset,
              selectedPart: null,
              hiddenParts: [],
              exploded: false,
              paused: false,
            }));
            setHologramOpen(true);
            const meta = HOLOGRAM_PRESETS.find((p) => p.id === matchedPreset);
            voiceUiCmd.reply = `Opened the interactive ${meta?.label ?? '3D'} hologram on screen. Drag or pinch to rotate, toggle Move to grab, or say "explode it".`;
          }
        } else if (action.type === 'control_hologram') {
          if (action.op === 'explode') {
            setHologramOpen(true);
            setHologramControl((prev) => ({ ...prev, exploded: true }));
          } else if (action.op === 'reassemble') {
            setHologramControl((prev) => ({ ...prev, exploded: false }));
          } else if (action.op === 'zoom_in') {
            setHologramControl((prev) => ({ ...prev, zoom: Number(Math.min(2.2, prev.zoom + 0.25).toFixed(2)) }));
          } else if (action.op === 'zoom_out') {
            setHologramControl((prev) => ({ ...prev, zoom: Number(Math.max(0.5, prev.zoom - 0.25).toFixed(2)) }));
          } else if (action.op === 'rotate_left') {
            setHologramControl((prev) => ({ ...prev, rotYOffset: -0.7 }));
          } else if (action.op === 'rotate_right') {
            setHologramControl((prev) => ({ ...prev, rotYOffset: 0.7 }));
          } else if (action.op === 'reset') {
            setHologramControl((prev) => ({
              ...prev,
              zoom: 1,
              exploded: false,
              selectedPart: null,
              hiddenParts: [],
              paused: false,
            }));
          } else if (action.op === 'show_all_parts') {
            setHologramControl((prev) => ({ ...prev, hiddenParts: [] }));
          } else if (action.op === 'hide_part' && action.part) {
            const targetPart =
              action.part === '__selected__' ? hologramControl.selectedPart : action.part;
            if (targetPart) {
              setHologramControl((prev) => ({
                ...prev,
                hiddenParts: prev.hiddenParts.includes(targetPart)
                  ? prev.hiddenParts
                  : [...prev.hiddenParts, targetPart],
              }));
            } else {
              voiceUiCmd.reply = 'Select a hologram part first or say the part name (for example, "hide ribcage").';
            }
          } else if (action.op === 'highlight' && action.part) {
            const [impliedPreset, partId] = action.part.split(':');
            setHologramOpen(true);
            setHologramControl((prev) => ({
              ...prev,
              preset: (impliedPreset as HologramPresetId) || prev.preset,
              selectedPart: partId || null,
            }));
          }
        } else if (action.type === 'close_hologram') {
          setHologramOpen(false);
        } else if (action.type === 'start_air_drawing') {
          setAirDrawingOpen(true);
          visionOrchestrator.updateSettings({ airDrawingEnabled: true });
        } else if (action.type === 'stop_air_drawing') {
          setAirDrawingOpen(false);
        } else if (action.type === 'diagram_action') {
          setAirDrawingOpen(true);
          if (action.op === 'add_circle') {
            setDiagramElements((prev) => [...prev, createShapeElement('circle')]);
          } else if (action.op === 'add_rectangle') {
            setDiagramElements((prev) => [...prev, createShapeElement('rectangle', { text: 'Block' })]);
          } else if (action.op === 'add_arrow') {
            setDiagramElements((prev) => [...prev, createShapeElement('arrow')]);
          } else if (action.op === 'create_flowchart') {
            setDiagramElements(createFlowchartTemplate());
          } else if (action.op === 'create_mindmap') {
            setDiagramElements(createMindMapTemplate());
          } else if (action.op === 'create_graph') {
            setDiagramElements(createGraphTemplate());
          } else if (action.op === 'create_scientific') {
            setDiagramElements(createScientificDiagramTemplate());
          } else if (action.op === 'connect_last_two') {
            const conn = connectLastTwoShapes(diagramElements);
            if (conn.connected) {
              setDiagramElements(conn.elements);
            } else {
              voiceUiCmd.reply = 'Add at least two shapes to the board before connecting them.';
            }
          } else if (action.op === 'undo') {
            setDiagramElements((prev) => prev.slice(0, -1));
          } else if (action.op === 'clear') {
            setDiagramElements([]);
          } else if (action.op === 'convert') {
            const { elements: converted, convertedCount } = convertAllFreehandToDigital(diagramElements);
            setDiagramElements(converted);
            voiceUiCmd.reply =
              convertedCount > 0
                ? `Converted ${convertedCount} freehand stroke${convertedCount === 1 ? '' : 's'} into clean digital shapes.`
                : 'No freehand strokes matched a clean line, circle, or rectangle yet.';
          } else if (action.op === 'save') {
            const svg = exportDiagramToSvg(diagramElements);
            const blob = new Blob([svg], { type: 'image/svg+xml' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'jarvis-diagram.svg';
            a.click();
            URL.revokeObjectURL(url);
          }
        } else if (action.type === 'find_object') {
          const st = visionOrchestrator.getState();
          if (st.status !== 'active') {
            voiceUiCmd.reply =
              'Your camera is currently off. Say "turn on the camera" first so I can look for objects locally.';
          } else {
            const answer = visionOrchestrator.answerLocalQuestion(action.query);
            voiceUiCmd.reply =
              answer ||
              'I do not see that object in the current local detections. Hold it clearly in frame or ask me to analyze a snapshot.';
          }
        } else if (action.type === 'media_control') {
          const mapped =
            action.op === 'toggle_play'
              ? { type: 'media_toggle_play' as const, label: 'Toggle play / pause' }
              : action.op === 'seek_forward'
                ? { type: 'media_seek' as const, seconds: 10, label: 'Seek forward 10s' }
                : action.op === 'seek_back'
                  ? { type: 'media_seek' as const, seconds: -10, label: 'Seek back 10s' }
                  : action.op === 'volume_up'
                    ? { type: 'media_volume' as const, deltaPercent: 10, label: 'Volume +10%' }
                    : { type: 'media_volume' as const, deltaPercent: -10, label: 'Volume -10%' };
          const res = executeLocalMediaAction(mapped);
          voiceUiCmd.reply = res.message;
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

      setChatError(null);
      setIsGenerating(true);
      isGeneratingRef.current = true;
      setLiveTaskStatus({ stage: 'Understanding' });
      setActiveBrainCue('reasoning');

      const requestId = ++requestIdRef.current;
      const targetThreadId = activeThreadIdRef.current;
      const currentThread = threadsRef.current.find((t) => t.id === targetThreadId);

      // Build clean multi-turn context from real conversation turns (both text & voice!)
      const history = (currentThread?.messages ?? [])
        .filter((m) => !m.isError && !m.simulatedNote)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));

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
        prev.map((t) =>
          t.id === targetThreadId
            ? {
                ...t,
                updatedAt: 'Just now',
                preview: text,
                title:
                  t.messages.length <= 1 && t.title === 'New conversation'
                    ? text.slice(0, 38)
                    : t.title,
                messages: [...t.messages, userMsg],
              }
            : t,
        ),
      );

      if (settings.chimeEnabled && !options?.viaVoice) {
        playSubtleChime('soft');
      }

      setSphereState('thinking');
      setVoiceCaption(options?.viaVoice ? 'Thinking…' : 'Thinking · Streaming response…');

      // ALWAYS stream (including voice turns!) so first sentence plays immediately
      const draftAssistantId = createId('msg');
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

        const requestPayload = {
          prompt: text,
          conversationId: targetThreadId,
          history,
          currentEmotion: emotionRef.current,
          viaVoice: options?.viaVoice === true,
          language: options?.language,
          visualContext: options?.visualContext,
          clientState,
          signal: controller.signal,
        };

        const reply = draftAssistantId
          ? await aiAssistantService.streamMessage(requestPayload, {
              onMeta: (meta) => {
                if (requestId !== requestIdRef.current) return;
                if (options?.viaVoice) {
                  markVoiceBackendRouted(meta.model, meta.fastPath);
                }
                const involved = meta.involvedBrains?.length ?? 1;
                const cue =
                  involved > 1
                    ? 'collaboration'
                    : meta.primaryBrain === 'research'
                      ? 'research'
                      : meta.primaryBrain === 'writing' || meta.primaryBrain === 'communication'
                        ? 'creative'
                        : meta.primaryBrain === 'vision'
                          ? 'vision'
                          : 'reasoning';
                setActiveBrainCue(cue);
                setLiveTaskStatus({
                  stage:
                    meta.thinkingLevel === 0
                      ? 'Executing'
                      : meta.primaryBrain === 'research'
                        ? 'Searching'
                        : involved > 1
                          ? 'Thinking'
                          : meta.fastPath
                            ? 'Responding'
                            : 'Thinking',
                  brainName: meta.primaryBrainName || meta.agent,
                  model: meta.model,
                });
                if (meta.thinkingLevel === 0) {
                  setVoiceCaption('Instant reply…');
                } else if (meta.primaryBrainName) {
                  setVoiceCaption(`Thinking · ${meta.primaryBrainName}…`);
                } else if (meta.agent && meta.agent !== 'JARVIS Core') {
                  setVoiceCaption(`Thinking · ${meta.agent}…`);
                }
              },
              onFirstToken: (ttftMs, model) => {
                if (requestId !== requestIdRef.current) return;
                setLiveTaskStatus((prev) => (prev ? { ...prev, stage: 'Responding' } : { stage: 'Responding' }));
                if (options?.viaVoice) {
                  markVoiceFirstToken(ttftMs, model);
                }
              },
              onDelta: (delta) => {
                if (requestId !== requestIdRef.current) return;
                streamedText += delta;
                if (options?.viaVoice && voiceOrchestrator.isRunning) {
                  voiceOrchestrator.feedStreamingDelta(delta, options.language, emotionRef.current);
                }
                setLastAssistantReply(streamedText);
                setThreads((prev) =>
                  prev.map((t) => {
                    if (t.id !== targetThreadId) return t;
                    const exists = t.messages.some((m) => m.id === draftAssistantId);
                    if (!exists) {
                      return {
                        ...t,
                        updatedAt: 'Just now',
                        preview: streamedText,
                        messages: [
                          ...t.messages,
                          {
                            id: draftAssistantId,
                            role: 'assistant' as const,
                            content: streamedText,
                            timestamp: formatTimeShort(),
                            emotion: emotionRef.current,
                            state: 'thinking' as const,
                            source: 'openrouter' as const,
                          },
                        ],
                      };
                    }
                    return {
                      ...t,
                      updatedAt: 'Just now',
                      preview: streamedText,
                      messages: t.messages.map((m) =>
                        m.id === draftAssistantId ? { ...m, content: streamedText } : m,
                      ),
                    };
                  }),
                );
              },
            })
          : await aiAssistantService.sendMessage(requestPayload);

        if (requestId !== requestIdRef.current) return null;

        const analysis = reply.emotionAnalysis;
        const isCommand = analysis?.source === 'user_command';
        const resetToAuto = analysis?.resetToAuto === true;

        if (resetToAuto && !settings.autoExpressiveTransitions) {
          setSettings((prev) => ({ ...prev, autoExpressiveTransitions: true }));
        }

        const shouldSwitchEmotion = isCommand || resetToAuto || settings.autoExpressiveTransitions;
        const nextEmotion = shouldSwitchEmotion ? reply.suggestedEmotion : emotionRef.current;

        if (shouldSwitchEmotion && nextEmotion !== emotionRef.current) {
          setEmotion(nextEmotion);
          const nextProfile = getEmotionProfile(nextEmotion);
          const userLabel = analysis
            ? getEmotionProfile(analysis.userEmotion).label
            : nextProfile.label;
          pushActivity(
            'emotion',
            `Expression shifted to ${nextProfile.label}`,
            analysis?.reason ??
              `User state: ${userLabel} · Confidence ${Math.round((analysis?.confidence ?? 0.5) * 100)}%`,
            nextEmotion,
          );
        }

        setLastAssistantReply(reply.text);
        if (reply.failoverNotice) {
          pushActivity('agent', 'Model failover active', reply.failoverNotice, nextEmotion);
        }
        if (!options?.keepVoiceActive) {
          setSphereState('idle');
          setVoiceCaption(reply.failoverNotice || '');
        } else if (reply.failoverNotice) {
          setVoiceCaption(reply.failoverNotice);
        }
        if (settings.chimeEnabled && !options?.viaVoice) {
          playSubtleChime('reply');
        }

        const noteParts: string[] = [];
        if (reply.memoriesUsed && reply.memoriesUsed.length > 0) {
          noteParts.push(
            `Used ${reply.memoriesUsed.length} ${reply.memoriesUsed.length === 1 ? 'memory' : 'memories'}`,
          );
        }
        if (reply.memoriesSaved && reply.memoriesSaved.length > 0) {
          noteParts.push(
            `Saved ${reply.memoriesSaved.length} ${reply.memoriesSaved.length === 1 ? 'note' : 'notes'}`,
          );
          void loadMemories();
        }
        if (reply.pendingSensitiveMemories && reply.pendingSensitiveMemories.length > 0) {
          setPendingSensitive((prev) => [
            ...reply.pendingSensitiveMemories!,
            ...prev,
          ]);
        }

        const finalMsgId = draftAssistantId ?? createId('msg');
        const assistantMsg = {
          id: finalMsgId,
          role: 'assistant' as const,
          content: reply.text,
          timestamp: formatTimeShort(),
          emotion: nextEmotion,
          emotionAnalysis: analysis,
          state: options?.keepVoiceActive ? ('speaking' as const) : ('idle' as const),
          source: reply.source,
          modelLabel: reply.model ?? 'openrouter/free',
          task: reply.task,
          agent: reply.agent,
          usedFallback: reply.usedFallback,
          memoryNote: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
          viaVoice: options?.viaVoice,
          language: options?.language,
          goalPlan: reply.goalPlan,
          collaboration: reply.collaboration,
          qualityReview: reply.qualityReview,
          transparency: reply.transparency,
        };

        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== targetThreadId) return t;
            const hasDraft = draftAssistantId && t.messages.some((m) => m.id === draftAssistantId);
            return {
              ...t,
              updatedAt: 'Just now',
              preview: reply.text,
              messages: hasDraft
                ? t.messages.map((m) => (m.id === draftAssistantId ? assistantMsg : m))
                : [...t.messages, assistantMsg],
            };
          }),
        );

        pushActivity(
          options?.viaVoice ? 'voice' : 'interaction',
          options?.viaVoice ? 'Voice reply generated' : 'OpenRouter response generated',
          text.slice(0, 90),
          reply.suggestedEmotion,
        );

        return {
          reply: reply.text,
          userEmotion: analysis?.userEmotion ?? 'neutral',
          jarvisEmotion: nextEmotion,
        };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return null;
        if (requestId !== requestIdRef.current) return null;

        const message =
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'Unable to generate a response right now. Please try again.';

        setSphereState('error');
        setChatError(message);
        setVoiceCaption('OpenRouter request failed · You can retry below');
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

        pushActivity('state', 'OpenRouter request failed', message.slice(0, 110));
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
        abortControllerRef.current?.abort();
        isGeneratingRef.current = false;
        setIsGenerating(false);
        setLiveTaskStatus(null);
        pushActivity('voice', 'Speech interrupted', 'Cancelled output and returned immediately to listening.');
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
        await voiceOrchestrator.startWakeStandby(cfg, buildVoiceCallbacks());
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
      pushActivity('voice', 'Wake-word standby disabled', 'Stopped listening for "Jarvis".');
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
      pushActivity('voice', 'Wake-word standby armed', 'Will listen for "Jarvis" when this conversation ends.');
      return;
    }

    setVoiceActive(true);
    const cfg = await buildVoiceConfig();
    cfg.wakeWordEnabled = true;
    cfg.listeningMode = 'wake-word';
    pushActivity('voice', 'Wake-word standby started', 'Listening locally in this tab for "Jarvis".');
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
          ? 'Returned to local wake-word standby ("Jarvis").'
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
      preview: 'Ready for OpenRouter chat.',
      messages: [
        {
          id: createId('msg'),
          role: 'assistant',
          content:
            "Started a new conversation with JARVIS via OpenRouter. Send a message and I'll keep track of context within this thread.",
          timestamp: formatTimeShort(),
          emotion: settings.defaultEmotion,
          simulatedNote: 'Thread prompt',
        },
      ],
    };
    setThreads((prev) => [newThread, ...prev]);
    setActiveThreadId(newThread.id);
  }, [settings.defaultEmotion]);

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
    try {
      await signInWithGoogle();
      pushActivity('settings', 'Signed in with Google', 'Persistent memory connected.');
    } catch (err) {
      setMemoryError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.',
      );
    }
  }, [pushActivity]);

  const handleSignOut = useCallback(async () => {
    try {
      await logOut();
      setMemoryItems([]);
      setPendingSensitive([]);
      setMemoryError(null);
      pushActivity('settings', 'Signed out', 'Disconnected from persistent memory session.');
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Failed to sign out.');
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
    } catch {
      // Ignore
    }
  }, [stopVoiceSession]);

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
    <div className="relative flex h-full w-full overflow-hidden bg-[#050507] text-[#F2F2F5]">
      {/* Collapsible Desktop Sidebar */}
      <aside
        className={`hidden md:flex shrink-0 flex-col border-r border-white/[0.06] bg-[#07070A] transition-[width] duration-200 ease-out ${
          settings.sidebarCollapsed ? 'w-[64px]' : 'w-[228px]'
        }`}
      >
        <div
          className={`flex items-center pt-6 pb-5 ${
            settings.sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-5'
          }`}
        >
          {!settings.sidebarCollapsed && (
            <div className="min-w-0">
              <div className="text-[15px] font-medium tracking-[0.22em] text-[#F2F2F5]">
                JARVIS
              </div>
              <div className="mt-0.5 text-[10.5px] text-[#5C5C66]">
                Autonomous Sphere 2.0
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })
            }
            title={settings.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={settings.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#7A7A86] transition-colors hover:bg-white/[0.05] hover:text-[#F2F2F5]"
          >
            {settings.sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 px-2.5 space-y-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                title={settings.sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                className={`flex w-full items-center rounded-xl py-2.5 text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
                  settings.sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5'
                } ${
                  active
                    ? 'bg-[#12121A] text-[#F2F2F5]'
                    : 'text-[#8B8B96] hover:bg-white/[0.03] hover:text-[#D4D4DC]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-[var(--jarvis-accent-soft)]' : 'text-[#5C5C66]'
                  }`}
                />
                {!settings.sidebarCollapsed && (
                  <span className="flex-1 text-left">{item.label}</span>
                )}
                {item.key === 'vision' && visionState.status === 'active' && (
                  <span
                    aria-label="Camera active"
                    className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 animate-pulse"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] p-2.5 space-y-1">
          {authUser ? (
            <div
              className={`flex items-center rounded-xl py-2 text-[12px] text-[#A1A1AA] ${
                settings.sidebarCollapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3'
              }`}
            >
              {!settings.sidebarCollapsed && (
                <span className="truncate min-w-0" title={authUser.email ?? 'Signed in'}>
                  {authUser.email ?? 'Signed in'}
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                aria-label="Sign out"
                title="Sign out"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#5C5C66] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignIn()}
              disabled={authLoading}
              title={settings.sidebarCollapsed ? 'Sign in for Memory' : undefined}
              aria-label="Sign in for Memory"
              className={`flex w-full items-center rounded-xl py-2.5 text-[13px] text-[#C4C4CE] transition-colors hover:bg-white/[0.04] hover:text-[#F2F2F5] whitespace-nowrap disabled:opacity-50 ${
                settings.sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5'
              }`}
            >
              <LogIn className="h-4 w-4 shrink-0 text-[var(--jarvis-accent-soft)]" />
              {!settings.sidebarCollapsed && <span>Sign in for Memory</span>}
            </button>
          )}
          <button
            type="button"
            onClick={handleEnterFloatingMode}
            title={settings.sidebarCollapsed ? 'Floating Mode' : undefined}
            aria-label="Floating Mode"
            className={`flex w-full items-center rounded-xl py-2.5 text-[13px] text-[#8B8B96] transition-colors hover:bg-white/[0.03] hover:text-[#F2F2F5] whitespace-nowrap ${
              settings.sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5'
            }`}
          >
            <Minimize2 className="h-4 w-4 shrink-0 text-[#5C5C66]" />
            {!settings.sidebarCollapsed && <span>Floating Mode</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar & Slide Drawer */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-40 flex items-center justify-between border-b border-white/[0.06] bg-[#07070A] px-4 py-3">
        <span className="text-[14px] font-medium tracking-[0.2em] text-[#F2F2F5]">
          JARVIS
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label="Toggle navigation menu"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8B8B96] hover:text-[#F2F2F5]"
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
              const active = section === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setSection(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13px] font-medium ${
                    active ? 'bg-[#121218] text-[#F2F2F5]' : 'text-[#8B8B96]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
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
                <LogIn className="h-4 w-4 shrink-0 text-[#A78BFA]" />
                <span>Sign in for Memory</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                handleEnterFloatingMode();
              }}
              className="flex w-full items-center gap-3 px-3.5 py-2.5 text-[13px] text-[#8B8B96]"
            >
              <Minimize2 className="h-4 w-4 shrink-0" />
              <span>Floating Mode</span>
            </button>
          </nav>
        </div>
      )}

      {/* Main Content Stage */}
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
            voiceActive={voiceActive}
            micActive={micActive}
            wakeStandbyActive={wakeStandbyActive}
            conversationActive={conversationActive}
            micPrivacyInfo={micPrivacyInfo}
            transportMode={transportMode}
            voiceCaption={voiceCaption}
            openRouterConfigured={openRouterConfigured}
            isOnline={isOnline}
            visionSignal={
              visionState.settings.sphereReactionsEnabled ? visionState.sphereSignal : undefined
            }
            brainCue={activeBrainCue}
            liveTaskStatus={liveTaskStatus}
            onCancelTask={handleCancelActiveTask}
            onSendMessage={handleSendMessage}
            onToggleConversationMic={() => void handleToggleConversationMic()}
            onToggleWakeStandby={() => void handleToggleWakeStandby()}
            onToggleMasterMic={handleToggleMasterMic}
            onInterruptSpeech={handleInterruptSpeech}
            onEnterFloatingMode={handleEnterFloatingMode}
          />
        )}

        {section === 'vision' && (
          <LiveVisionPanel
            onOpenVisionSettings={() => {
              setSettingsInitialTab('vision');
              setSection('settings');
            }}
            onSaveSummaryToMemory={(summary) => {
              void handleAddMemory({
                title: 'Visual observation',
                content: summary,
                category: 'reference',
                sourceLabel: 'Live Vision (user saved)',
                sourceType: 'explicit',
              });
            }}
          />
        )}

        {section === 'creative' && <CreativeStudioPanel />}

        {section === 'workspace' && <WorkspaceHubPanel />}

        {section === 'conversations' && (
          <ChatInterface
            threads={threads}
            activeThreadId={activeThreadId}
            isGenerating={isGenerating}
            pendingSensitive={pendingSensitive}
            onApprovePending={handleApprovePending}
            onDismissPending={handleDismissPending}
            onSelectThread={(id) => {
              setChatError(null);
              setActiveThreadId(id);
            }}
            onCreateThread={handleCreateThread}
            onDeleteThread={handleDeleteThread}
            onSendMessage={handleSendMessage}
          />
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

        {section === 'agents' && (
          <AgentPanel
            agents={INITIAL_AGENTS}
            onOpenModelSettings={() => {
              setSettingsInitialTab('models');
              setSection('settings');
            }}
          />
        )}

        {section === 'intelligence' && (
          <IntelligencePanel clientState={clientSituationalState} />
        )}

        {section === 'activity' && (
          <ActivityPanel
            events={activity}
            onClearEvents={() => setActivity([])}
          />
        )}

        {section === 'settings' && (
          <SettingsPanel
            key={settingsInitialTab ?? 'default'}
            initialTab={settingsInitialTab}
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

      {/* Unified Live Camera PiP Preview (keeps camera active inside Chat/Home without forced tab switch) */}
      {section !== 'vision' && (visionState.status === 'active' || visionState.status === 'requesting' || visionState.status === 'error') && (
        <div className="fixed right-5 bottom-5 z-40 w-60 overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0B0B0F]/95 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[#F2F2F5]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  visionState.status === 'active'
                    ? 'bg-emerald-400'
                    : visionState.status === 'error'
                      ? 'bg-rose-400'
                      : 'bg-amber-400'
                }`}
              />
              {visionState.status === 'active'
                ? 'Live Vision'
                : visionState.status === 'requesting'
                  ? 'Requesting camera…'
                  : 'Camera unavailable'}
            </span>
            <button
              type="button"
              onClick={() => visionOrchestrator.stopAll()}
              className="text-[10.5px] text-[#8B8B96] hover:text-[#F2F2F5]"
            >
              Close
            </button>
          </div>
          <div className="relative aspect-video w-full bg-black">
            <video
              ref={pipVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            {visionState.status === 'error' && (
              <div className="absolute inset-0 flex items-center justify-center p-3 text-center text-[11px] text-rose-200">
                {visionState.error || 'Camera access blocked or not found.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive 3D Hologram Overlay */}
      {hologramOpen && (
        <HologramViewport
          control={hologramControl}
          spatialManipulation={visionState.snapshot.spatialManipulation}
          handControlsEnabled={visionState.settings.hologramControlsEnabled}
          onUpdateControl={(patch) =>
            setHologramControl((prev) => ({ ...prev, ...patch }))
          }
          onClose={() => setHologramOpen(false)}
        />
      )}

      {/* Interactive Air Drawing & Diagram Board Overlay */}
      {airDrawingOpen && (
        <AirDrawingCanvas
          elements={diagramElements}
          spatialManipulation={visionState.snapshot.spatialManipulation}
          handDrawingEnabled={
            visionState.status === 'active' && visionState.settings.airDrawingEnabled
          }
          onChangeElements={setDiagramElements}
          onCreateFlowchart={() => setDiagramElements(createFlowchartTemplate())}
          onClose={() => setAirDrawingOpen(false)}
        />
      )}

      {/* Compact Floating Assistant Simulation Overlay */}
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
    </div>
  );
}
