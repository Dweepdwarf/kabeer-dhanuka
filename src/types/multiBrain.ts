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
  | 'business';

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
    'vision' | 'tools' | 'reasoning' | 'structured_output' | 'image_gen' | 'web_search' | 'os_bridge' | 'communication_auth'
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
  fastModel: string | null;
  visionModel: string | null;
  catalogTotal: number;
  catalogFreeCount: number;
  catalogFreeChatCount: number;
  lastDiscoveryAt: string | null;
  lastHealthCheckAt: string | null;
  lastHealthStatus: 'healthy' | 'degraded' | 'unavailable' | 'unconfigured';
  lastHealthNote: string | null;
  assignments: Record<BrainId, BrainModelAssignment>;
  probeLatencyMs: number | null;
  probeModel: string | null;
  probeOk: boolean | null;
  probeError: string | null;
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
  category?: VoiceCommandCategory;
  safetyLevel?: VoiceSafetyLevel;
  requiresConfirmation?: boolean;
  reply?: string;
  settingsPatch?: Partial<MultiBrainPreferences>;
  uiAction?:
    | { type: 'open_vision' }
    | { type: 'start_camera' }
    | { type: 'stop_camera' }
    | { type: 'cancel_task' }
    | { type: 'open_settings_models' }
    | { type: 'compare_models'; prompt: string }
    | { type: 'analyze_camera'; prompt: string };
  brainOverride?: BrainId;
  reason?: string;
}
