export type BrainId =
  | 'reasoning'
  | 'fast'
  | 'research'
  | 'coding'
  | 'vision'
  | 'writing'
  | 'planning'
  | 'computer'
  | 'communication'
  | 'memory'
  | 'teaching'
  | 'business'
  | 'creative'
  | 'audio';

/**
 * JARVIS 3.0 Complexity Routing Levels:
 * L0 = Local deterministic command (zero LLM call)
 * L1 = Fast Primary Brain only (low-latency everyday turn)
 * L2 = Single specialist brain
 * L3 = Primary Brain + selected specialist(s)
 * L4 = Multi-brain orchestrated project workflow
 */
export type ComplexityLevel = 0 | 1 | 2 | 3 | 4;

/**
 * Adaptive Thinking Engine execution levels:
 * 0 = INSTANT (local deterministic, zero cloud inference)
 * 1 = QUICK THINKING (fastest verified free model, compact context)
 * 2 = DEEP THINKING (INTELLECT-4 preferred reasoning brain)
 * 3 = EXPERT THINKING (INTELLECT-4 + selected specialist when necessary)
 */
export type AdaptiveThinkingLevel = 0 | 1 | 2 | 3;

export type LocalIntentCategory =
  | 'command'
  | 'question'
  | 'conversation'
  | 'research'
  | 'creative'
  | 'computer'
  | 'camera'
  | 'memory'
  | 'agent'
  | 'follow_up'
  | 'math_or_time';

export interface PipelineTimingMetrics {
  turnId: string;
  recordedAtIso: string;
  thinkingLevel: AdaptiveThinkingLevel;
  intentCategory: LocalIntentCategory;
  model: string;
  source: 'local' | 'openrouter' | 'gemini-live' | 'qwen-local';
  intentRecognitionMs: number;
  contextPrepMs: number;
  modelTtftMs: number | null;
  tokensPerSec: number | null;
  totalResponseMs: number;
  toolExecMs: number;
  failoverDelayMs: number;
  localProcessingMs: number;
  networkModelMs: number;
  cacheHit: boolean;
  historyTurnsSent: number;
  historyTurnsDropped: number;
  historySummarized: boolean;
  usedFallback: boolean;
}

export interface PerformanceTelemetrySnapshot {
  sampleCount: number;
  cacheHitCount: number;
  cacheHitRatePct: number | null;
  avgIntentRecognitionMs: number | null;
  avgContextPrepMs: number | null;
  avgModelTtftMs: number | null;
  avgTokensPerSec: number | null;
  avgTotalResponseMs: number | null;
  avgToolExecMs: number | null;
  avgFailoverDelayMs: number | null;
  avgLocalProcessingMs: number | null;
  avgNetworkModelMs: number | null;
  levelCounts: Record<'0' | '1' | '2' | '3', number>;
  recentTurns: PipelineTimingMetrics[];
}

export interface MediaModelEntry {
  id: string;
  name: string;
  isFree: boolean;
  outputModalities: string[];
}

export interface MediaCapabilitySummary {
  imageModels: MediaModelEntry[];
  videoModels: MediaModelEntry[];
  audioModels: MediaModelEntry[];
  missingRequestedIds: Array<{
    id: string;
    modality: 'image' | 'video' | 'audio';
    reason: string;
  }>;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
}

export type RoutingMode = 'auto' | 'manual';

export type RoutingPriority = 'balanced' | 'quality' | 'speed' | 'cost' | 'free';

export type BrainStatus = 'live' | 'partial' | 'requires-config';

export type ToolCategory =
  | 'vision'
  | 'creative'
  | 'development'
  | 'research'
  | 'computer'
  | 'communication'
  | 'memory';

export type OrchestrationStage =
  | 'understanding'
  | 'selecting-brain'
  | 'selecting-model'
  | 'researching'
  | 'analyzing'
  | 'creating'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'error';

export type VoiceCommandCategory =
  | 'navigation'
  | 'model_switching'
  | 'agent_selection'
  | 'task_execution'
  | 'project_management'
  | 'camera_control'
  | 'creative_generation'
  | 'memory_retrieval'
  | 'computer_operations'
  | 'settings_change'
  | 'task_cancellation'
  | 'model_info'
  | 'system_status';

export type VoiceSafetyLevel =
  | 'info'
  | 'reversible'
  | 'external_communication'
  | 'destructive'
  | 'financial_or_security';

export interface BrainDefinition {
  id: BrainId;
  name: string;
  role: string;
  description: string;
  taskCategory:
    | 'general'
    | 'reasoning'
    | 'research'
    | 'creative'
    | 'coding'
    | 'quick'
    | 'emotion'
    | 'agent';
  requiredCapabilities: Array<
    'vision' | 'tools' | 'reasoning' | 'structured_output' | 'image_gen' | 'audio_gen' | 'video_gen' | 'web_search' | 'os_bridge' | 'communication_auth'
  >;
  preferredKeywords: string[];
  /** Soft candidate hints validated live against OpenRouter catalog — never hardcoded blindly. */
  preferredCandidateHints: string[];
  toolIds: string[];
  status: BrainStatus;
  availabilityNote: string;
  systemPrompt: string;
}

export interface BrainModelAssignment {
  brainId: BrainId;
  brainName: string;
  primaryModel: string | null;
  fallback1: string | null;
  fallback2: string | null;
  requiredCapabilities: string[];
  minContextLength: number;
  status: 'configured' | 'partial' | 'unavailable';
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  supportsStructuredOutput: boolean;
  isFree: boolean;
  selectionReason: string;
  lastValidatedAt: string | null;
}

export interface AiSystemRegistry {
  version: 2;
  openRouterConnected: boolean;
  apiKeyValid: boolean | null;
  modelIntelligenceActive: boolean;
  freeOnlyEnforced: boolean;
  fallbackSystemActive: boolean;
  primaryModel: string | null;
  reasoningModel?: string | null;
  fastModel: string | null;
  codingModel?: string | null;
  visionModel: string | null;
  catalogTotal: number;
  catalogFreeCount: number;
  catalogFreeChatCount: number;
  lastDiscoveryAt: string | null;
  lastHealthCheckAt: string | null;
  lastHealthStatus: 'healthy' | 'degraded' | 'unavailable' | 'unconfigured';
  lastHealthNote: string | null;
  assignments: Record<BrainId, BrainModelAssignment>;
  mediaCapabilities?: MediaCapabilitySummary;
  manualPrimaryOverride?: string | null;
  probeLatencyMs: number | null;
  probeModel: string | null;
  probeOk: boolean | null;
  probeError: string | null;
}

export type FailureKind =
  | 'rate_limit'
  | 'daily_quota'
  | 'provider_outage'
  | 'timeout'
  | 'stream_error'
  | 'model_unavailable'
  | 'invalid_key'
  | 'cancelled'
  | 'paid_blocked'
  | 'other';

export interface ModelRuntimeMetrics {
  model: string;
  provider: string;
  isFree: boolean | null;
  attempts: number;
  successes: number;
  failures: number;
  rateLimits: number;
  dailyQuotaHits: number;
  failoversFrom: number;
  failoversTo: number;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  avgTtftMs: number | null;
  lastTtftMs: number | null;
  lastFullResponseMs: number | null;
  avgTokensPerSec?: number | null;
  lastTokensPerSec?: number | null;
  lastFailoverDelayMs?: number | null;
  toolCallsTotal?: number;
  toolCallsSucceeded?: number;
  performanceScore?: number;
  lastSuccessAtIso: string | null;
  lastErrorAtIso: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  cooldownUntilMs: number | null;
  cooldownReason: FailureKind | null;
  status: 'available' | 'cooldown' | 'daily_quota' | 'unavailable';
}

export interface NeuralManagerSnapshot {
  primaryModel: string | null;
  currentlyActiveModel: string | null;
  queueDepth: number;
  inFlight: number;
  maxConcurrency: number;
  totalRequests: number;
  succeededRequests: number;
  failedRequests: number;
  deduplicatedRequests: number;
  cacheHits: number;
  totalFailovers: number;
  paidRejections: number;
  accountQuotaActive?: boolean;
  accountQuotaUntilMs?: number | null;
  accountQuotaReason?: string | null;
  lastFailoverNotice: string | null;
  lastFailoverAtIso: string | null;
  lastErrorMessage: string | null;
  models: ModelRuntimeMetrics[];
  telemetry?: PerformanceTelemetrySnapshot;
}

export interface ToolDefinition {
  id: string;
  name: string;
  category: ToolCategory;
  purpose: string;
  requiredPermissions: string[];
  inputSummary: string;
  outputSummary: string;
  dependencies: string[];
  available: boolean;
  requiresConfirmation: boolean;
  statusNote: string;
}

export interface MultiBrainPreferences {
  autoRouting: boolean;
  routingMode: RoutingMode;
  routingPriority: RoutingPriority;
  freeOnly: boolean;
  allowPaidFallback: boolean;
  maxInputPricePerMillion: number | null;
  preferredProviders: string[];
  brainModels: Partial<Record<BrainId, string>>;
  compareModelsEnabled: boolean;
  maxRetries: number;
  maxCollaborationSteps: number;
}

export const DEFAULT_MULTI_BRAIN_PREFERENCES: MultiBrainPreferences = {
  autoRouting: true,
  routingMode: 'auto',
  routingPriority: 'free',
  freeOnly: true,
  allowPaidFallback: false,
  maxInputPricePerMillion: null,
  preferredProviders: [],
  brainModels: {},
  compareModelsEnabled: false,
  maxRetries: 2,
  maxCollaborationSteps: 4,
};

export interface ModelScoreBreakdown {
  suitability: number;
  capabilities: number;
  pricing: number;
  context: number;
  quality: number;
  speed: number;
  reliability: number;
  userPreference: number;
  total: number;
}

export interface ScoredModelCandidate {
  id: string;
  name: string;
  provider: string;
  isFree: boolean;
  contextLength: number;
  promptPricePerMillion: number | null;
  completionPricePerMillion: number | null;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  supportsStructuredOutput: boolean;
  score: ModelScoreBreakdown;
  disqualifiedReason?: string;
}

export interface DynamicRoutingDecision {
  primaryBrain: BrainId;
  collaboratingBrains: BrainId[];
  multiBrain: boolean;
  complexityLevel?: ComplexityLevel;
  thinkingLevel?: AdaptiveThinkingLevel;
  intentCategory?: LocalIntentCategory;
  selectedModel: string | null;
  fallbackModel: string | null;
  fallbackModels?: string[];
  fallbackBlockedReason: string | null;
  selectedIsFree: boolean;
  routingReason: string;
  capabilityGap: string | null;
  candidates: ScoredModelCandidate[];
  requiresImageProvider?: boolean;
  requiresWebSearch?: boolean;
  requiresOsBridge?: boolean;
  requiresVisionModel?: boolean;
}

export interface BrainTaskEnvelope {
  taskId: string;
  brainId: BrainId;
  brainName: string;
  taskDescription: string;
  requiredCapabilities: string[];
  assignedModel: string;
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled';
  confidence: number;
  summary: string;
  resultText?: string;
  error?: string;
  elapsedMs: number;
  usedFallback: boolean;
  followUpBrains?: BrainId[];
}

export interface SwitchHistoryEntry {
  id: string;
  timestampIso: string;
  brainId: BrainId;
  model: string;
  previousModel: string | null;
  reason: string;
  usedFallback: boolean;
  elapsedMs: number;
  ok: boolean;
  complexityLevel?: ComplexityLevel;
  promptTokens?: number;
  completionTokens?: number;
  estimatedCostUsd?: number | null;
  errorCode?: string;
}

export interface MultiBrainTrace {
  requestId: string;
  timestampIso: string;
  primaryBrain: BrainId;
  primaryBrainName: string;
  involvedBrains: BrainId[];
  selectedModel: string;
  routingReason: string;
  stage: OrchestrationStage;
  envelopes: BrainTaskEnvelope[];
  usedFallback: boolean;
  fallbackEvents: string[];
  totalElapsedMs: number;
  estimatedCostUsd: number | null;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
  blockedNote?: string | null;
}

export interface VoiceCommandResult {
  matched: boolean;
  complexityLevel?: ComplexityLevel;
  category?: VoiceCommandCategory;
  safetyLevel?: VoiceSafetyLevel;
  requiresConfirmation?: boolean;
  reply?: string;
  settingsPatch?: Partial<MultiBrainPreferences>;
  uiAction?:
    | { type: 'navigate'; section: 'home' | 'vision' | 'creative' | 'conversations' | 'memory' | 'agents' | 'intelligence' | 'activity' | 'settings' }
    | { type: 'open_settings_tab'; tab: string }
    | { type: 'open_vision' }
    | { type: 'start_camera' }
    | { type: 'stop_camera' }
    | { type: 'take_screenshot' }
    | { type: 'stop_speaking' }
    | { type: 'cancel_task' }
    | { type: 'open_settings_models' }
    | { type: 'compare_models'; prompt: string }
    | { type: 'analyze_camera'; prompt: string }
    | { type: 'open_hologram'; preset?: string; askWhatToVisualize?: boolean }
    | { type: 'control_hologram'; op: 'explode' | 'reassemble' | 'zoom_in' | 'zoom_out' | 'rotate_left' | 'rotate_right' | 'reset' | 'pause' | 'resume' | 'highlight' | 'hide_part' | 'show_all_parts'; part?: string }
    | { type: 'close_hologram' }
    | { type: 'start_air_drawing' }
    | { type: 'stop_air_drawing' }
    | { type: 'diagram_action'; op: 'add_circle' | 'add_rectangle' | 'add_arrow' | 'add_label' | 'create_flowchart' | 'create_mindmap' | 'create_graph' | 'create_scientific' | 'connect_last_two' | 'undo' | 'clear' | 'convert' | 'save'; text?: string }
    | { type: 'find_object'; query: string }
    | { type: 'media_control'; op: 'toggle_play' | 'seek_forward' | 'seek_back' | 'volume_up' | 'volume_down' };
  brainOverride?: BrainId;
  reason?: string;
}
