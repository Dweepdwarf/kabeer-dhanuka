/**
 * Multi-Provider Hybrid Intelligence — Shared Types, Constants & Deprecated Model Denylist.
 *
 * Initial provider pool:
 *   1. gemini     — Primary general intelligence & multimodal capabilities (@google/genai server SDK)
 *   2. groq       — Ultra-fast LPU inference (OpenAI-compatible SSE)
 *   3. cerebras   — High-speed wafer-scale inference (OpenAI-compatible SSE)
 *   4. openrouter — Specialist model discovery & fallback gateway
 *   5. ollama     — Local private & offline Qwen/LLM inference (zero network egress)
 *
 * ElevenLabs voice pipeline remains completely independent of this layer.
 */

export type ProviderId = 'gemini' | 'groq' | 'cerebras' | 'openrouter' | 'ollama';

export const ALL_PROVIDER_IDS: readonly ProviderId[] = [
  'gemini',
  'groq',
  'cerebras',
  'openrouter',
  'ollama',
] as const;

export const PROVIDER_DISPLAY_META: Record<
  ProviderId,
  { name: string; role: string; isLocal: boolean; keySource: 'env_secret' | 'vault' | 'none' }
> = {
  gemini: {
    name: 'Gemini API',
    role: 'Primary general intelligence & multimodal (server env key)',
    isLocal: false,
    keySource: 'env_secret',
  },
  groq: {
    name: 'Groq',
    role: 'Ultra-fast LPU inference & low-latency chat/routing',
    isLocal: false,
    keySource: 'vault',
  },
  cerebras: {
    name: 'Cerebras',
    role: 'High-speed wafer-scale inference & rapid drafting',
    isLocal: false,
    keySource: 'vault',
  },
  openrouter: {
    name: 'OpenRouter',
    role: 'Specialist model discovery & free-tier fallback pool',
    isLocal: false,
    keySource: 'vault',
  },
  ollama: {
    name: 'Ollama / Qwen',
    role: 'Local private & offline intelligence (zero egress)',
    isLocal: true,
    keySource: 'none',
  },
};

export type RoutingPriorityMode =
  | 'balanced'
  | 'fastest'
  | 'quality'
  | 'privacy_first'
  | 'local_only';

export type ProviderHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'cooldown'
  | 'rate_limited'
  | 'auth_error'
  | 'offline'
  | 'unconfigured';

export type FailureCategory =
  | 'rate_limit'
  | 'daily_quota'
  | 'auth_error'
  | 'timeout'
  | 'outage'
  | 'model_missing'
  | 'cancelled'
  | 'other';

export type TaskKind =
  | 'chat'
  | 'reasoning'
  | 'coding'
  | 'debugging'
  | 'vision'
  | 'research'
  | 'writing'
  | 'planning'
  | 'translation'
  | 'summarization'
  | 'routing'
  | 'math'
  | 'private';

export type PrivacyTier = 'public' | 'personal' | 'private' | 'local_only';

/** Approximate USD -> INR exchange rate used strictly for displaying estimated spend caps. */
export const USD_TO_INR_ESTIMATE = 84.0;

/**
 * Strict deprecated/retired model denylist.
 * Models matching these patterns are NEVER discovered, verified, or assigned to any brain.
 */
export const DEPRECATED_MODEL_PATTERNS: readonly RegExp[] = [
  /^gemini-1\.5-flash/i,
  /^gemini-1\.5-pro/i,
  /^gemini-pro(?:-vision)?$/i,
  /^gemini-2\.0-flash/i,
  /^gemini-2\.0-pro/i,
  /^gemini-2\.0-flash-thinking/i,
  /^lyria-realtime-exp/i,
  /\b(embedding|embed|rerank|moderation|whisper|tts|audio-only)\b/i,
  /~/, // alias duplicates in OpenRouter catalog
];

/** Gemini models known to require a paid API key — hard-blocked under default ₹0 spend limit. */
export const PAID_ONLY_GEMINI_MODELS = new Set<string>([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-4',
  'lyria-3.5',
  'lyria-3-clip-preview',
]);

/** Approved non-deprecated Gemini text/multimodal models. */
export const GEMINI_APPROVED_MODELS: ReadonlyArray<{
  modelId: string;
  displayName: string;
  contextLength: number;
  isFreeTierEligible: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  supportsTools: boolean;
  qualityTier: number;
  promptPricePerM: number;
  completionPricePerM: number;
}> = [
  {
    modelId: 'gemini-helium',
    displayName: 'Gemini Helium (Flash)',
    contextLength: 1_000_000,
    isFreeTierEligible: true,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
    qualityTier: 17,
    promptPricePerM: 0,
    completionPricePerM: 0,
  },
  {
    modelId: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash Lite',
    contextLength: 1_000_000,
    isFreeTierEligible: true,
    supportsVision: true,
    supportsReasoning: false,
    supportsTools: true,
    qualityTier: 13,
    promptPricePerM: 0,
    completionPricePerM: 0,
  },
  {
    modelId: 'gemini-4-neon',
    displayName: 'Gemini 4 Neon (Paid)',
    contextLength: 1_000_000,
    isFreeTierEligible: false,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
    qualityTier: 20,
    promptPricePerM: 2.5,
    completionPricePerM: 10.0,
  },
  {
    modelId: 'gemini-4-carbon',
    displayName: 'Gemini 4 Carbon (Paid)',
    contextLength: 1_000_000,
    isFreeTierEligible: false,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
    qualityTier: 20,
    promptPricePerM: 5.0,
    completionPricePerM: 20.0,
  },
];

export function isDeprecatedModel(modelId: string): boolean {
  const clean = modelId.trim();
  if (!clean) return true;
  return DEPRECATED_MODEL_PATTERNS.some((re) => re.test(clean));
}

export function isPaidOnlyGeminiModel(modelId: string): boolean {
  return PAID_ONLY_GEMINI_MODELS.has(modelId.trim().toLowerCase());
}

export interface ProviderModelDescriptor {
  providerId: ProviderId;
  modelId: string;
  displayName: string;
  contextLength: number;
  supportsText: boolean;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  supportsStreaming: boolean;
  supportsStructuredOutput: boolean;
  promptPricePerM: number;
  completionPricePerM: number;
  isFree: boolean;
  qualityTier: number; // 1..20
  speedHint: number; // 1..25 (updated by real EWMA TTFT when measured)
  verified: boolean;
  deprecated: boolean;
  lastCheckedAt: string;
  verificationNote?: string | null;
}

export interface ProviderHealthSnapshot {
  providerId: ProviderId;
  modelId: string; // '__provider__' for aggregate provider-level record
  status: ProviderHealthStatus;
  attempts: number;
  successes: number;
  failures: number;
  rateLimitHits: number;
  dailyQuotaHits: number;
  authErrors: number;
  timeoutErrors: number;
  outageErrors: number;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  lastTtftMs: number | null;
  lastTotalMs: number | null;
  quotaRemaining: number | null;
  quotaResetAtIso: string | null;
  cooldownUntilMs: number | null;
  cooldownReason: string | null;
  lastSuccessAtIso: string | null;
  lastErrorAtIso: string | null;
  lastErrorMessage: string | null;
}

export interface BrainProviderOverride {
  providerId?: ProviderId;
  modelId?: string;
}

export interface ProviderPolicy {
  spendCapInr: number; // Default: 0 (₹0 strict free/local cap)
  allowPaidInference: boolean; // Default: false
  routingMode: RoutingPriorityMode; // Default: 'balanced'
  enabledProviders: Record<ProviderId, boolean>;
  providerWeights: Record<ProviderId, number>; // -15..+25 scoring nudge
  ollamaBaseUrl: string;
  localOnlyWhenPrivate: boolean; // Default: true
  brainOverrides: Record<string, BrainProviderOverride>;
  updatedAtIso: string;
}

export const DEFAULT_PROVIDER_POLICY: ProviderPolicy = {
  spendCapInr: 0,
  allowPaidInference: false,
  routingMode: 'balanced',
  enabledProviders: {
    gemini: true,
    groq: true,
    cerebras: true,
    openrouter: true,
    ollama: true,
  },
  providerWeights: {
    gemini: 4,
    groq: 4,
    cerebras: 3,
    openrouter: 0,
    ollama: 0,
  },
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  localOnlyWhenPrivate: true,
  brainOverrides: {},
  updatedAtIso: new Date(0).toISOString(),
};

export interface ScoringBreakdown {
  providerId: ProviderId;
  modelId: string;
  taskFit: number; // 0..35
  latency: number; // 0..25
  quality: number; // 0..20
  contextHeadroom: number; // 0..10
  healthQuota: number; // 0..10
  priorityBonus: number;
  weightNudge: number;
  totalScore: number;
  isFree: boolean;
  reason: string;
}

export interface ProviderChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface OrchestratorRequest {
  scopeKey: string;
  brainId: string;
  task: TaskKind;
  prompt: string;
  systemInstruction: string;
  history?: ProviderChatMessage[];
  privacy?: PrivacyTier;
  privateApproved?: boolean;
  paidApproved?: boolean;
  requireVision?: boolean;
  imageDataUrl?: string;
  requireTools?: boolean;
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  stream?: boolean;
  signal?: AbortSignal;
  parallelGroupId?: string;
  preferredProvider?: ProviderId;
  preferredModel?: string;
  onDelta?: (delta: string) => void;
  onFirstToken?: (ttftMs: number, providerId: ProviderId, modelId: string) => void;
  onFailover?: (from: { providerId: ProviderId; modelId: string }, to: { providerId: ProviderId; modelId: string }, reason: string) => void;
}

export interface AdapterCallResult {
  ok: boolean;
  text: string;
  providerId: ProviderId;
  modelId: string;
  ttftMs: number | null;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  statusCode?: number;
  errorCategory?: FailureCategory;
  errorMessage?: string;
  retryAfterMs?: number | null;
  quotaRemaining?: number | null;
  quotaResetAtIso?: string | null;
  emittedAnyToken?: boolean;
}

export interface DiagnosticsLedgerEntry {
  id: string;
  timestampIso: string;
  brainId: string;
  task: TaskKind;
  providerId: ProviderId;
  modelId: string;
  ok: boolean;
  ttftMs: number | null;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
  failoverChain: string[];
  failoverReason: string | null;
  privacyGate: string;
  parallelGroupId: string | null;
  errorMessage: string | null;
}

export interface OrchestratorResponse {
  ok: boolean;
  text: string;
  providerId: ProviderId | null;
  modelId: string | null;
  ttftMs: number | null;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
  usedFailover: boolean;
  failoverChain: string[];
  failoverReason: string | null;
  privacyBlocked: boolean;
  budgetBlocked: boolean;
  scoreBreakdown: ScoringBreakdown | null;
  errorCode?: string;
  errorMessage?: string;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  isConfigured(scopeKey: string, policy: ProviderPolicy): boolean;
  discoverModels(scopeKey: string, policy: ProviderPolicy, timeoutMs?: number): Promise<{
    ok: boolean;
    models: ProviderModelDescriptor[];
    latencyMs: number;
    error?: string;
    errorCategory?: FailureCategory;
  }>;
  invoke(params: {
    scopeKey: string;
    policy: ProviderPolicy;
    model: ProviderModelDescriptor;
    request: OrchestratorRequest;
  }): Promise<AdapterCallResult>;
}
