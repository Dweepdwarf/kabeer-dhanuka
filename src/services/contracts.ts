import type {
  AgentCollaborationPlan,
  ClientSituationalState,
  EmotionAnalysis,
  EmotionKey,
  GoalPlan,
  MemoryCategory,
  MemoryItem,
  MemorySettings,
  PendingSensitiveMemory,
  QualityReview,
  TransparencyBlock,
} from '../types/jarvis';
import type {
  AdaptiveThinkingLevel,
  BrainId,
  LocalIntentCategory,
  PipelineTimingMetrics,
} from '../types/multiBrain';

/**
 * Architectural integration contracts.
 * IAssistantModelService connects to the central server-side JARVIS orchestrator
 * powered by OpenRouter (/api/chat and /api/chat/stream).
 * IMemoryRepository connects to PostgreSQL (with in-memory dev fallback) via /api/memories.
 * Voice uses a local-first pipeline: Browser STT -> OpenRouter -> Local Kokoro-82M Native TTS (with optional Browser TTS mode).
 * All other service contracts remain boundaries for future desktop and connector stages.
 */

export interface AssistantModelRequest {
  prompt: string;
  conversationId: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentEmotion?: EmotionKey;
  viaVoice?: boolean;
  language?: string;
  visualContext?: string;
  clientState?: ClientSituationalState;
  signal?: AbortSignal;
}

export interface MultiBrainResponseMeta {
  primaryBrain: BrainId;
  primaryBrainName: string;
  involvedBrains: BrainId[];
  routingReason: string;
  capabilityGap: string | null;
  fallbackBlockedReason: string | null;
  selectedIsFree: boolean;
}

export interface AssistantModelResponse {
  text: string;
  suggestedEmotion: EmotionKey;
  emotionAnalysis?: EmotionAnalysis;
  source: 'simulation' | 'openrouter' | 'local' | 'gemini-live' | 'qwen-local';
  model?: string;
  task?: string;
  agent?: string;
  usedFallback?: boolean;
  memoriesUsed?: Array<{ id: string; title: string; category: MemoryCategory }>;
  memoriesSaved?: MemoryItem[];
  pendingSensitiveMemories?: PendingSensitiveMemory[];
  memoryStatus?: 'active' | 'disabled' | 'unauthenticated' | 'error';
  collaboration?: AgentCollaborationPlan;
  goalPlan?: GoalPlan;
  qualityReview?: QualityReview;
  transparency?: TransparencyBlock;
  multiBrain?: MultiBrainResponseMeta;
  failoverNotice?: string | null;
  thinkingLevel?: AdaptiveThinkingLevel;
  intentCategory?: LocalIntentCategory;
  timing?: PipelineTimingMetrics;
}

export interface IAssistantModelService {
  sendMessage(req: AssistantModelRequest): Promise<AssistantModelResponse>;
}

export interface SpeechRecognitionCallbacks {
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (error: string) => void;
  onEnd?: () => void;
}

export interface ISpeechRecognitionService {
  isSupported(): boolean;
  startWakeWordListener(
    keyword: string,
    onDetected: (trailingCommand: string) => void,
    options?: { lang?: string; onInterim?: (text: string) => void; onError?: (err: string) => void },
  ): void;
  startCommandCapture(callbacks: SpeechRecognitionCallbacks, options?: { lang?: string }): void;
  stop(): void;
}

export interface ISpeechSynthesisService {
  speak(
    text: string,
    options?: {
      rate?: number;
      pitch?: number;
      volume?: number;
      lang?: string;
      voiceUri?: string;
      onStart?: () => void;
      onAmplitude?: (level: number) => void;
    },
  ): Promise<void>;
  cancel(): void;
}

/**
 * Contract for the future native Windows 11 desktop companion (Tauri / Electron).
 * Browsers cannot maintain always-on background wake-word detection when minimized or closed;
 * this interface documents the exact IPC boundary once wrapped natively.
 */
export interface INativeCompanionVoiceContract {
  isNativeHostAvailable: () => boolean;
  setBackgroundWakeWord: (enabled: boolean, keyword: string) => Promise<void>;
  registerGlobalPushToTalkHotkey: (accelerator: string) => Promise<void>;
  onWakeWordEvent: (handler: (payload: { keyword: string; timestampMs: number }) => void) => () => void;
  onAudioLevelEvent: (handler: (rms: number) => void) => () => void;
}

export interface DesktopWakeWordCompanionStatus {
  nativeHostConnected: boolean;
  backgroundListeningSupported: boolean;
  systemTrayAvailable: boolean;
  launchAtStartupEnabled: boolean;
  engine: 'browser-prototype' | 'native-local-engine';
  limitationNote: string;
}

/**
 * Planned IPC bridge for the native Windows background wake-word companion (Tauri / Electron).
 *
 * IMPORTANT: NOT implemented in the browser prototype. A browser tab cannot reliably
 * listen when minimized or closed, manage a Windows system tray icon, or launch at Windows startup.
 */
export interface IDesktopWakeWordBridge {
  isAvailable: () => boolean;
  getCompanionStatus: () => Promise<DesktopWakeWordCompanionStatus>;
  startBackgroundStandby: (options: { keyword: string; masterMicEnabled: boolean }) => Promise<void>;
  stopBackgroundStandby: () => Promise<void>;
  restoreWindowFromTray: () => Promise<void>;
  setSystemTrayEnabled: (enabled: boolean) => Promise<void>;
  setLaunchAtStartup: (enabled: boolean) => Promise<void>;
  onWakeWordDetected: (
    handler: (payload: { keyword: string; confidence: number; timestampMs: number }) => void,
  ) => () => void;
}

export interface MemorySaveOptions {
  confirmSensitive?: boolean;
}

export interface IMemoryRepository {
  list(params?: { category?: MemoryCategory | 'all'; query?: string }): Promise<MemoryItem[]>;
  save(item: MemoryItem, options?: MemorySaveOptions): Promise<MemoryItem>;
  remove(id: string): Promise<void>;
  update(id: string, item: Omit<MemoryItem, 'id' | 'updatedAt'>, options?: MemorySaveOptions): Promise<MemoryItem>;
  clearAll(): Promise<void>;
  getSettings(): Promise<MemorySettings>;
  updateSettings(patch: Partial<MemorySettings>): Promise<MemorySettings>;
}

export interface IExternalConnectorPlaceholder {
  name:
    | 'gmail'
    | 'whatsapp'
    | 'browser'
    | 'youtube'
    | 'windows-shell'
    | 'calendar'
    | 'camera-vision'
    | 'mediapipe-hands';
  connected: false;
  plannedStage: string;
  summary: string;
}

export interface IDesktopBridgeContract {
  isDesktopRuntime: () => boolean;
  setAlwaysOnTop: (enabled: boolean) => Promise<void>;
  setWindowMode: (mode: 'compact' | 'expanded') => Promise<void>;
  savePosition: (x: number, y: number) => Promise<void>;
  setClickThrough: (enabled: boolean) => Promise<void>;
}

export const FUTURE_INTEGRATION_CATALOG: IExternalConnectorPlaceholder[] = [
  {
    name: 'gmail',
    connected: false,
    plannedStage: 'Stage 3',
    summary: 'Read, summarise, and draft Gmail messages via OAuth.',
  },
  {
    name: 'whatsapp',
    connected: false,
    plannedStage: 'Stage 3',
    summary: 'Message summaries and quick reply drafting.',
  },
  {
    name: 'browser',
    connected: false,
    plannedStage: 'Stage 3',
    summary: 'Chrome tab orchestration and guided navigation.',
  },
  {
    name: 'youtube',
    connected: false,
    plannedStage: 'Stage 3',
    summary: 'Voice-led search and media playback controls.',
  },
  {
    name: 'windows-shell',
    connected: false,
    plannedStage: 'Stage 4',
    summary: 'Windows 11 app launching, files, and Tauri/Electron overlay.',
  },
  {
    name: 'calendar',
    connected: false,
    plannedStage: 'Stage 3',
    summary: 'Daily schedule briefings and quiet reminders.',
  },
  {
    name: 'camera-vision',
    connected: false,
    plannedStage: 'Stage 5',
    summary: 'Opt-in local frame understanding and enrolled user presence.',
  },
  {
    name: 'mediapipe-hands',
    connected: false,
    plannedStage: 'Stage 5',
    summary: 'On-device hand landmark recognition for sphere control.',
  },
];
