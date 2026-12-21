import type {
  AssistantModelRequest,
  AssistantModelResponse,
  IAssistantModelService,
  MultiBrainResponseMeta,
} from './contracts';
import type { BrainId } from '../types/multiBrain';
import { authFetch, optionalAuthHeaders } from '../lib/firebase';
import { normalizeEmotion } from './chatHelpers';
import type {
  AgentCollaborationPlan,
  AutonomousTaskKind,
  AutonomousTaskRecord,
  ClientSituationalState,
  EmotionAnalysis,
  EmotionKey,
  GoalPlan,
  MemoryCategory,
  MemoryItem,
  PendingSensitiveMemory,
  ProactiveInsight,
  QualityReview,
  SelfAwarenessSnapshot,
  SelfImprovementProposal,
  TransparencyBlock,
} from '../types/jarvis';
import type {
  CredentialProviderId,
  CredentialStatusSummary,
} from './credentialVaultContract';
import type { OpenRouterModelInfo } from './modelManager';
import type { TaskCategory, UserAiPreferences } from './credentialStore';

export class AiApiError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, code = 'API_ERROR', status?: number) {
    super(message);
    this.name = 'AiApiError';
    this.code = code;
    this.status = status;
  }
}

async function getOptionalHeaders(): Promise<Record<string, string>> {
  try {
    return await optionalAuthHeaders();
  } catch {
    return {};
  }
}

function parseEmotionAnalysis(
  raw: unknown,
  fallbackEmotion: unknown,
): EmotionAnalysis | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const ea = raw as Record<string, unknown>;
  const source =
    ea.source === 'user_command' || ea.source === 'baseline' || ea.source === 'autonomous'
      ? ea.source
      : 'autonomous';
  const secondary: EmotionKey[] = Array.isArray(ea.userSecondaryEmotions)
    ? ea.userSecondaryEmotions
        .map((item) => normalizeEmotion(item, 'neutral'))
        .filter((e) => e !== 'neutral')
    : [];
  return {
    userEmotion: normalizeEmotion(ea.userEmotion, 'neutral'),
    userSecondaryEmotions: Array.from(new Set(secondary)),
    jarvisEmotion: normalizeEmotion(ea.jarvisEmotion ?? fallbackEmotion, 'neutral'),
    confidence:
      typeof ea.confidence === 'number' && Number.isFinite(ea.confidence)
        ? Math.max(0, Math.min(1, ea.confidence))
        : 0.5,
    source,
    reason: typeof ea.reason === 'string' && ea.reason.trim() ? ea.reason.trim() : undefined,
    transitionedFrom:
      typeof ea.transitionedFrom === 'string'
        ? normalizeEmotion(ea.transitionedFrom, 'neutral')
        : undefined,
    resetToAuto: ea.resetToAuto === true ? true : undefined,
  };
}

function mapPayloadToResponse(payload: Record<string, unknown>): AssistantModelResponse {
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!text) {
    throw new AiApiError(
      'Received an empty response from the AI server. Please try again.',
      'EMPTY_RESPONSE',
      502,
    );
  }

  const emotionAnalysis = parseEmotionAnalysis(payload.emotionAnalysis, payload.suggestedEmotion);
  const suggestedEmotion =
    emotionAnalysis?.jarvisEmotion ?? normalizeEmotion(payload.suggestedEmotion, 'neutral');
  const responseSource =
    payload.source === 'local' || payload.source === 'simulation'
      ? payload.source
      : 'openrouter';

  return {
    text,
    suggestedEmotion,
    emotionAnalysis,
    source: responseSource,
    model: typeof payload.model === 'string' ? payload.model : undefined,
    task: typeof payload.task === 'string' ? payload.task : undefined,
    agent: typeof payload.agent === 'string' ? payload.agent : undefined,
    usedFallback: payload.usedFallback === true ? true : undefined,
    memoriesUsed: Array.isArray(payload.memoriesUsed)
      ? (payload.memoriesUsed as Array<{ id: string; title: string; category: MemoryCategory }>)
      : undefined,
    memoriesSaved: Array.isArray(payload.memoriesSaved)
      ? (payload.memoriesSaved as MemoryItem[])
      : undefined,
    pendingSensitiveMemories: Array.isArray(payload.pendingSensitiveMemories)
      ? (payload.pendingSensitiveMemories as PendingSensitiveMemory[])
      : undefined,
    memoryStatus:
      payload.memoryStatus === 'active' ||
      payload.memoryStatus === 'disabled' ||
      payload.memoryStatus === 'unauthenticated' ||
      payload.memoryStatus === 'error'
        ? payload.memoryStatus
        : undefined,
    collaboration:
      payload.collaboration && typeof payload.collaboration === 'object'
        ? (payload.collaboration as AgentCollaborationPlan)
        : undefined,
    goalPlan:
      payload.goalPlan && typeof payload.goalPlan === 'object'
        ? (payload.goalPlan as GoalPlan)
        : undefined,
    qualityReview:
      payload.qualityReview && typeof payload.qualityReview === 'object'
        ? (payload.qualityReview as QualityReview)
        : undefined,
    transparency:
      payload.transparency && typeof payload.transparency === 'object'
        ? (payload.transparency as TransparencyBlock)
        : undefined,
    multiBrain:
      payload.multiBrain && typeof payload.multiBrain === 'object'
        ? (payload.multiBrain as MultiBrainResponseMeta)
        : undefined,
    failoverNotice:
      typeof payload.failoverNotice === 'string' && payload.failoverNotice.trim()
        ? payload.failoverNotice.trim()
        : null,
  };
}

/**
 * OpenRouter-backed client adapter implementing IAssistantModelService.
 * Never accesses API keys or external AI providers directly from the browser.
 */
export class OpenRouterAssistantService implements IAssistantModelService {
  private readonly endpoint = '/api/chat';
  private readonly streamEndpoint = '/api/chat/stream';

  async sendMessage(req: AssistantModelRequest): Promise<AssistantModelResponse> {
    const authHeaders = await getOptionalHeaders();
    let response: Response;
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          prompt: req.prompt,
          conversationId: req.conversationId,
          history: req.history,
          currentEmotion: req.currentEmotion ?? 'neutral',
          viaVoice: req.viaVoice === true,
          clientState: req.clientState,
        }),
        signal: req.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new AiApiError(
        'Network error: unable to reach the JARVIS server. Please check your connection and try again.',
        'NETWORK_ERROR',
      );
    }

    let payload: Record<string, unknown> | null = null;
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const serverMessage =
        payload && typeof payload.error === 'string' && payload.error.trim()
          ? payload.error.trim()
          : `Request failed (${response.status}). Please try again.`;
      const code = payload && typeof payload.code === 'string' ? payload.code : 'API_ERROR';
      throw new AiApiError(serverMessage, code, response.status);
    }

    return mapPayloadToResponse(payload ?? {});
  }

  async streamMessage(
    req: AssistantModelRequest,
    callbacks: {
      onDelta: (delta: string) => void;
      onMeta?: (meta: {
        task?: string;
        agent?: string;
        model?: string;
        primaryBrain?: BrainId;
        primaryBrainName?: string;
        involvedBrains?: BrainId[];
        routingReason?: string;
        capabilityGap?: string | null;
        fallbackBlockedReason?: string | null;
        fallbackModels?: string[];
      }) => void;
      onFirstToken?: (ttftMs: number, model?: string) => void;
    },
  ): Promise<AssistantModelResponse> {
    const authHeaders = await getOptionalHeaders();
    let response: Response;
    try {
      response = await fetch(this.streamEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          prompt: req.prompt,
          conversationId: req.conversationId,
          history: req.history,
          currentEmotion: req.currentEmotion ?? 'neutral',
          viaVoice: req.viaVoice === true,
          clientState: req.clientState,
          stream: true,
        }),
        signal: req.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw new AiApiError(
        'Network error: unable to reach the JARVIS server. Please check your connection.',
        'NETWORK_ERROR',
      );
    }

    if (!response.ok || !response.body) {
      let payload: Record<string, unknown> | null = null;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        payload = null;
      }
      const message =
        payload && typeof payload.error === 'string' && payload.error.trim()
          ? payload.error.trim()
          : `Streaming request failed (${response.status}).`;
      const code = payload && typeof payload.code === 'string' ? payload.code : 'API_ERROR';
      throw new AiApiError(message, code, response.status);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResponse: AssistantModelResponse | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx: number;
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        let eventName = 'message';
        let dataLine = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(dataLine) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (eventName === 'meta') {
          callbacks.onMeta?.({
            task: typeof parsed.task === 'string' ? parsed.task : undefined,
            agent: typeof parsed.agent === 'string' ? parsed.agent : undefined,
            model: typeof parsed.model === 'string' ? parsed.model : undefined,
            primaryBrain: typeof parsed.primaryBrain === 'string' ? (parsed.primaryBrain as BrainId) : undefined,
            primaryBrainName: typeof parsed.primaryBrainName === 'string' ? parsed.primaryBrainName : undefined,
            involvedBrains: Array.isArray(parsed.involvedBrains) ? (parsed.involvedBrains as BrainId[]) : undefined,
            routingReason: typeof parsed.routingReason === 'string' ? parsed.routingReason : undefined,
            capabilityGap: typeof parsed.capabilityGap === 'string' ? parsed.capabilityGap : null,
            fallbackBlockedReason:
              typeof parsed.fallbackBlockedReason === 'string' ? parsed.fallbackBlockedReason : null,
            fallbackModels: Array.isArray(parsed.fallbackModels)
              ? (parsed.fallbackModels.filter((x): x is string => typeof x === 'string'))
              : undefined,
          });
        } else if (eventName === 'first_token') {
          if (typeof parsed.ttftMs === 'number') {
            callbacks.onFirstToken?.(
              parsed.ttftMs,
              typeof parsed.model === 'string' ? parsed.model : undefined,
            );
          }
        } else if (eventName === 'delta' && typeof parsed.delta === 'string') {
          callbacks.onDelta(parsed.delta);
        } else if (eventName === 'error') {
          throw new AiApiError(
            typeof parsed.error === 'string' ? parsed.error : 'Streaming error.',
            typeof parsed.code === 'string' ? parsed.code : 'UPSTREAM_ERROR',
            typeof parsed.status === 'number' ? parsed.status : 502,
          );
        } else if (eventName === 'done') {
          finalResponse = mapPayloadToResponse(parsed);
        }
      }
    }

    if (!finalResponse) {
      throw new AiApiError('Stream ended unexpectedly without a response.', 'EMPTY_RESPONSE', 502);
    }
    return finalResponse;
  }
}

export const aiAssistantService = new OpenRouterAssistantService();

// --- Credentials, Model Catalog, Usage & Preferences API Clients ---

export interface CredentialsOverview {
  ok: boolean;
  scope: 'user' | 'local-workspace';
  authenticated: boolean;
  storage: {
    mode: string;
    encryption: string;
    keySource: string;
    desktopTarget: string;
  };
  providers: {
    openrouter: CredentialStatusSummary;
    neon?: CredentialStatusSummary;
  };
  preferences: UserAiPreferences;
  sessionUsage: {
    totalRequests: number;
    failedRequests: number;
    rateLimitHits: number;
    fallbackUses: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    lastModel: string | null;
    lastRateLimitAt: string | null;
    lastRequestAt: string | null;
  };
  openRouterBaseUrl: string;
  taskCategories: Array<{ key: TaskCategory; label: string; description: string }>;
}

export async function fetchCredentialsOverview(): Promise<CredentialsOverview> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/credentials', { headers });
  if (!res.ok) {
    throw new AiApiError('Unable to load API configuration.', 'API_ERROR', res.status);
  }
  return (await res.json()) as CredentialsOverview;
}

export async function saveProviderApiKey(
  provider: CredentialProviderId,
  apiKey: string,
  options?: { voiceId?: string; skipTest?: boolean },
): Promise<{
  ok: boolean;
  status: CredentialStatusSummary;
  verification?: { ok: boolean; info?: unknown; subscription?: unknown };
  preferences?: UserAiPreferences;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch(`/api/credentials/${provider}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      apiKey,
      voiceId: options?.voiceId,
      skipTest: options?.skipTest,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Failed to save API key.',
      typeof payload.code === 'string' ? payload.code : 'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    status: CredentialStatusSummary;
    verification?: { ok: boolean; info?: unknown; subscription?: unknown };
    preferences?: UserAiPreferences;
  };
}

export async function removeProviderApiKey(
  provider: CredentialProviderId,
): Promise<{ ok: boolean; status: CredentialStatusSummary }> {
  const headers = await getOptionalHeaders();
  const res = await fetch(`/api/credentials/${provider}`, {
    method: 'DELETE',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError('Failed to remove API key.', 'API_ERROR', res.status);
  }
  return payload as { ok: boolean; status: CredentialStatusSummary };
}

export async function testProviderConnection(
  provider: CredentialProviderId,
  apiKey?: string,
): Promise<Record<string, unknown>> {
  const headers = await getOptionalHeaders();
  const res = await fetch(`/api/credentials/${provider}/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(apiKey ? { apiKey } : {}),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Connection test failed.',
      typeof payload.code === 'string' ? payload.code : 'API_ERROR',
      res.status,
    );
  }
  return payload;
}

export async function deleteAllCredentials(): Promise<{
  ok: boolean;
  removed: string[];
  providers: CredentialsOverview['providers'];
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/credentials', {
    method: 'DELETE',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Failed to clear stored credentials.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    removed: string[];
    providers: CredentialsOverview['providers'];
  };
}

export async function exportNonSecretConfigApi(): Promise<Record<string, unknown>> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/credentials/export-config', { headers });
  if (!res.ok) {
    throw new AiApiError('Failed to export configuration.', 'API_ERROR', res.status);
  }
  return (await res.json()) as Record<string, unknown>;
}

export async function downloadDatabaseBackupApi(): Promise<Blob> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/backup', { headers });
  if (!res.ok) {
    throw new AiApiError('Failed to generate local backup export.', 'API_ERROR', res.status);
  }
  return res.blob();
}

export interface UpdatePreferencesPatch {
  primaryModel?: string;
  fallbackModel?: string;
  allowPaidFallback?: boolean;
  openRouterAppName?: string;
  openRouterSiteUrl?: string;
  taskModels?: Partial<Record<TaskCategory, string>>;
  nativeVoiceProfileId?: string;
  defaultSpeakingStyle?: string;
  skipValidation?: boolean;
}

export async function updateAiPreferencesWithWarnings(
  patch: UpdatePreferencesPatch,
): Promise<{ preferences: UserAiPreferences; validationWarnings: string[] }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(patch),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Failed to save preferences.',
      typeof payload.code === 'string' ? payload.code : 'API_ERROR',
      res.status,
    );
  }
  return {
    preferences: payload.preferences as UserAiPreferences,
    validationWarnings: Array.isArray(payload.validationWarnings)
      ? (payload.validationWarnings as string[])
      : [],
  };
}

export async function updateAiPreferences(
  patch: UpdatePreferencesPatch,
): Promise<UserAiPreferences> {
  const { preferences } = await updateAiPreferencesWithWarnings(patch);
  return preferences;
}

export async function fetchOpenRouterCatalog(params?: {
  q?: string;
  freeOnly?: boolean;
  pricing?: 'all' | 'free' | 'paid';
  vision?: boolean;
  tools?: boolean;
  reasoning?: boolean;
  json?: boolean;
  coding?: boolean;
  refresh?: boolean;
}): Promise<{
  models: OpenRouterModelInfo[];
  total: number;
  filteredTotal: number;
  cached: boolean;
  accountScoped: boolean;
}> {
  const headers = await getOptionalHeaders();
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.freeOnly) qs.set('free', '1');
  if (params?.pricing && params.pricing !== 'all') qs.set('pricing', params.pricing);
  if (params?.vision) qs.set('vision', '1');
  if (params?.tools) qs.set('tools', '1');
  if (params?.reasoning) qs.set('reasoning', '1');
  if (params?.json) qs.set('json', '1');
  if (params?.coding) qs.set('coding', '1');
  if (params?.refresh) qs.set('refresh', '1');
  const res = await fetch(`/api/openrouter/models?${qs.toString()}`, { headers });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Failed to load models.',
      'API_ERROR',
      res.status,
    );
  }
  const models = Array.isArray(payload.models) ? (payload.models as OpenRouterModelInfo[]) : [];
  return {
    models,
    total: typeof payload.total === 'number' ? payload.total : models.length,
    filteredTotal: typeof payload.filteredTotal === 'number' ? payload.filteredTotal : models.length,
    cached: payload.cached === true,
    accountScoped: payload.accountScoped === true,
  };
}

export async function fetchOpenRouterUsage(): Promise<{
  configured: boolean;
  account: {
    label?: string;
    usage?: number;
    limit?: number | null;
    limitRemaining?: number | null;
    isFreeTier?: boolean;
    rateLimit?: { requests?: number; interval?: string } | null;
  } | null;
  error?: string;
  session: CredentialsOverview['sessionUsage'];
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/openrouter/usage', { headers });
  return res.json();
}

export interface NativeVoiceEngineStatus {
  engine: 'kokoro-onnx';
  engineLabel: string;
  license: string;
  modelId: string;
  dtype: 'q8' | 'fp32' | 'q4';
  device: 'cpu' | 'cuda' | 'dml';
  gpuDetected: boolean;
  gpuNote: string;
  platform: string;
  installed: boolean;
  loaded: boolean;
  loading: boolean;
  installing: boolean;
  installProgress: number;
  installStage: string | null;
  lastError: string | null;
  modelDir: string;
  modelCacheBytes: number;
  voicesCached: string[];
  voicesMissing: string[];
  offlineReady: boolean;
  espeakNgHindiAvailable: boolean;
  phonemeEngineHindi: 'espeak-ng' | 'built-in-devanagari-g2p';
  activeRequests: number;
  totalSyntheses: number;
  rssMemoryMb: number;
  lastBenchmark: {
    measuredAtIso: string;
    dtype: string;
    device: string;
    modelInitMs: number;
    englishSynthMs: number;
    englishDurationMs: number;
    englishRtf: number;
    hindiSynthMs: number;
    hindiDurationMs: number;
    hindiRtf: number;
    hinglishSynthMs: number;
    hinglishDurationMs: number;
    hinglishRtf: number;
    rssMemoryMb: number;
  } | null;
  supportedLanguages: Array<{
    code: string;
    label: string;
    status: 'tested' | 'experimental' | 'planned';
  }>;
}

export interface CustomVoiceVaultStatus {
  storageDir: string;
  localOnly: true;
  trainingStatus: 'not_trained';
  trainingNote: string;
  fallbackVoiceId: string;
  recordings: Array<{
    id: string;
    label: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    consentStatement: string;
    rightsConfirmed: true;
    createdAtIso: string;
    sha256: string;
  }>;
  totalSizeBytes: number;
  requirements: string[];
}

export async function fetchNativeVoiceEngineStatus(): Promise<NativeVoiceEngineStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/engine/status', { headers });
  const payload = (await res.json().catch(() => ({}))) as { status?: NativeVoiceEngineStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to load native voice engine status.', 'API_ERROR', res.status);
  }
  return payload.status;
}

export async function installNativeVoiceModel(): Promise<NativeVoiceEngineStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/engine/install', { method: 'POST', headers });
  const payload = (await res.json().catch(() => ({}))) as { status?: NativeVoiceEngineStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to install local voice model.', 'API_ERROR', res.status);
  }
  return payload.status;
}

export async function warmupNativeVoiceModel(): Promise<{ status: NativeVoiceEngineStatus; initMs: number }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/engine/warmup', { method: 'POST', headers });
  const payload = (await res.json().catch(() => ({}))) as {
    status?: NativeVoiceEngineStatus;
    initMs?: number;
    error?: string;
  };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to load local voice model.', 'API_ERROR', res.status);
  }
  return { status: payload.status, initMs: payload.initMs ?? 0 };
}

export async function unloadNativeVoiceModel(): Promise<NativeVoiceEngineStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/engine/unload', { method: 'POST', headers });
  const payload = (await res.json().catch(() => ({}))) as { status?: NativeVoiceEngineStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to unload local voice model.', 'API_ERROR', res.status);
  }
  return payload.status;
}

export async function deleteNativeVoiceModelCache(): Promise<NativeVoiceEngineStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/engine/model', { method: 'DELETE', headers });
  const payload = (await res.json().catch(() => ({}))) as { status?: NativeVoiceEngineStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to remove local voice model cache.', 'API_ERROR', res.status);
  }
  return payload.status;
}

export async function runNativeVoiceBenchmark(): Promise<{
  status: NativeVoiceEngineStatus;
  benchmark: NonNullable<NativeVoiceEngineStatus['lastBenchmark']>;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/engine/benchmark', { method: 'POST', headers });
  const payload = (await res.json().catch(() => ({}))) as {
    status?: NativeVoiceEngineStatus;
    benchmark?: NonNullable<NativeVoiceEngineStatus['lastBenchmark']>;
    error?: string;
  };
  if (!res.ok || !payload.status || !payload.benchmark) {
    throw new AiApiError(payload.error ?? 'Voice benchmark failed.', 'API_ERROR', res.status);
  }
  return { status: payload.status, benchmark: payload.benchmark };
}

export interface PythonTtsBenchmark {
  measuredAtIso: string;
  engine: 'piper-python-onnx';
  modelInitMs: number;
  englishSynthMs: number;
  englishDurationMs: number;
  englishRtf: number;
  hindiSynthMs: number;
  hindiDurationMs: number;
  hindiRtf: number;
  hinglishSynthMs: number;
  hinglishDurationMs: number;
  hinglishRtf: number;
}

export interface PythonTtsEngineStatus {
  engine: 'piper-python-onnx';
  pythonBin: string | null;
  scriptPresent: boolean;
  installed: boolean;
  offlineReady: boolean;
  loaded: boolean;
  installedModels: string[];
  loadedModels: string[];
  modelCacheBytes: number;
  sampleRate: number;
  lastBenchmark: PythonTtsBenchmark | null;
  lastError: string | null;
  totalSyntheses: number;
}

export async function fetchPythonTtsStatus(): Promise<PythonTtsEngineStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/python/status', { headers });
  const data = (await res.json()) as { ok?: boolean; status?: PythonTtsEngineStatus; error?: string };
  if (!res.ok || !data.status) {
    throw new Error(data.error ?? 'Failed to fetch Python TTS status.');
  }
  return data.status;
}

export async function warmupPythonTts(): Promise<{ status: PythonTtsEngineStatus; initMs: number }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/python/warmup', { method: 'POST', headers });
  const data = (await res.json()) as {
    ok?: boolean;
    status?: PythonTtsEngineStatus;
    initMs?: number;
    error?: string;
  };
  if (!res.ok || !data.status) {
    throw new Error(data.error ?? 'Failed to warm up Python Piper models.');
  }
  return { status: data.status, initMs: data.initMs ?? 0 };
}

export async function runPythonTtsBenchmark(): Promise<{
  status: PythonTtsEngineStatus;
  benchmark: PythonTtsBenchmark;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/python/benchmark', { method: 'POST', headers });
  const data = (await res.json()) as {
    ok?: boolean;
    status?: PythonTtsEngineStatus;
    benchmark?: PythonTtsBenchmark;
    error?: string;
  };
  if (!res.ok || !data.status || !data.benchmark) {
    throw new Error(data.error ?? 'Python TTS benchmark failed.');
  }
  return { status: data.status, benchmark: data.benchmark };
}

export async function fetchCustomVoiceStatus(): Promise<CustomVoiceVaultStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/custom-voice/status', { headers });
  const payload = (await res.json().catch(() => ({}))) as { status?: CustomVoiceVaultStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to load custom voice vault.', 'API_ERROR', res.status);
  }
  return payload.status;
}

export async function uploadAuthorizedVoiceSample(params: {
  label: string;
  mimeType: string;
  audioBase64: string;
  rightsConfirmed: boolean;
  consentStatement: string;
}): Promise<CustomVoiceVaultStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/custom-voice/recordings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as { status?: CustomVoiceVaultStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to save recording.', 'API_ERROR', res.status);
  }
  return payload.status;
}

export async function deleteAuthorizedVoiceSample(id: string): Promise<CustomVoiceVaultStatus> {
  const headers = await getOptionalHeaders();
  const res = await fetch(`/api/voice/custom-voice/recordings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as { status?: CustomVoiceVaultStatus; error?: string };
  if (!res.ok || !payload.status) {
    throw new AiApiError(payload.error ?? 'Failed to delete recording.', 'API_ERROR', res.status);
  }
  return payload.status;
}

// --- Autonomous Intelligence & Background Task API Clients ---

export interface IntelligenceStatusResponse {
  ok: boolean;
  snapshot: SelfAwarenessSnapshot;
  insights: ProactiveInsight[];
  improvements: SelfImprovementProposal[];
  taskPersistenceNote: string;
}

export async function fetchIntelligenceStatus(
  clientState: ClientSituationalState,
): Promise<IntelligenceStatusResponse> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/intelligence/status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ clientState }),
  });
  if (!res.ok) {
    throw new AiApiError('Unable to load intelligence status.', 'API_ERROR', res.status);
  }
  return (await res.json()) as IntelligenceStatusResponse;
}

export async function fetchAutonomousTasks(): Promise<{
  ok: boolean;
  tasks: AutonomousTaskRecord[];
  persistenceNote: string;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/tasks', { headers });
  if (!res.ok) {
    throw new AiApiError('Unable to load background tasks.', 'API_ERROR', res.status);
  }
  return res.json();
}

export async function createAutonomousTaskApi(input: {
  title: string;
  prompt: string;
  kind: AutonomousTaskKind;
  delaySeconds?: number;
}): Promise<{ ok: boolean; task: AutonomousTaskRecord }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to create task.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; task: AutonomousTaskRecord };
}

export async function approveAutonomousTaskApi(
  taskId: string,
): Promise<{ ok: boolean; task: AutonomousTaskRecord }> {
  const headers = await getOptionalHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/approve`, {
    method: 'POST',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to approve task.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; task: AutonomousTaskRecord };
}

export async function cancelAutonomousTaskApi(
  taskId: string,
): Promise<{ ok: boolean; task: AutonomousTaskRecord }> {
  const headers = await getOptionalHeaders();
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: 'POST',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to cancel task.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; task: AutonomousTaskRecord };
}

export async function deleteAutonomousTaskApi(taskId: string): Promise<void> {
  const headers = await getOptionalHeaders();
  await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
    headers,
  });
}

// --- Database Status, Neon Credentials, Sync & Backup API Clients ---

export interface DatabaseStatusResponse {
  ok: boolean;
  local: {
    engine: 'sqlite';
    driver: 'node:sqlite';
    dbPath: string;
    persistent: boolean;
    schemaVersion: number;
    totalRecords: number;
    pendingCount: number;
    failedCount: number;
    conflictCount: number;
    syncedCount: number;
    usersCount: number;
    conversationsCount: number;
    messagesCount: number;
    memoriesCount: number;
    projectsCount: number;
    preferencesCount: number;
    attachmentsCount: number;
    learningRecordsCount?: number;
    cognitiveUpdatedAt?: string | null;
    lastSuccessfulSyncAt: string | null;
    lastSyncError: string | null;
  };
  neon: {
    configured: boolean;
    connected: boolean;
    host: string | null;
    database: string | null;
    latencyMs: number | null;
    schemaVersion: number | null;
    expectedSchemaVersion?: number;
    migrationUpToDate?: boolean;
    tablesPresent?: string[];
    tablesMissing?: string[];
    error: string | null;
    checkedAtIso: string;
    source?: 'vault' | 'env' | 'none';
  };
  neonMaskedUrl: string | null;
  autoSyncEnabled: boolean;
  accountScope?: {
    signedIn: boolean;
    uid: string;
    email: string | null;
    dataScope: string;
    firebaseProjectId: string | null;
  };
  migrationNote: string;
}

export async function fetchDatabaseStatus(): Promise<DatabaseStatusResponse> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/status', { headers });
  if (!res.ok) {
    throw new AiApiError('Unable to load database status.', 'API_ERROR', res.status);
  }
  return (await res.json()) as DatabaseStatusResponse;
}

export async function saveNeonCredentials(connectionUrl: string): Promise<{
  ok: boolean;
  neon: DatabaseStatusResponse['neon'];
  neonMaskedUrl: string | null;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/neon', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ connectionUrl }),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to save Neon credentials.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    neon: DatabaseStatusResponse['neon'];
    neonMaskedUrl: string | null;
  };
}

export async function testNeonConnection(connectionUrl?: string): Promise<{
  ok: boolean;
  neon: DatabaseStatusResponse['neon'];
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/neon/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(connectionUrl ? { connectionUrl } : {}),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Neon connection test failed.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; neon: DatabaseStatusResponse['neon'] };
}

export async function runNeonMigrationsApi(): Promise<{
  ok: boolean;
  applied: boolean;
  version: number;
  tablesPresent: string[];
  tablesMissing: string[];
  neon: DatabaseStatusResponse['neon'];
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/neon/migrate', {
    method: 'POST',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to run Neon migrations.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    applied: boolean;
    version: number;
    tablesPresent: string[];
    tablesMissing: string[];
    neon: DatabaseStatusResponse['neon'];
  };
}

export async function removeNeonCredentials(): Promise<{ ok: boolean }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/neon', { method: 'DELETE', headers });
  if (!res.ok) {
    throw new AiApiError('Unable to remove Neon credentials.', 'API_ERROR', res.status);
  }
  return res.json();
}

export async function triggerDatabaseSync(): Promise<{
  ok: boolean;
  result: {
    ok: boolean;
    pushed: number;
    pulled: number;
    conflicts: number;
    failed: number;
    skipped: number;
    error: string | null;
    syncedAtIso: string | null;
  };
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/sync', { method: 'POST', headers });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Sync failed.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    result: {
      ok: boolean;
      pushed: number;
      pulled: number;
      conflicts: number;
      failed: number;
      skipped: number;
      error: string | null;
      syncedAtIso: string | null;
    };
  };
}

export async function setDatabaseAutoSync(enabled: boolean): Promise<{ ok: boolean; autoSyncEnabled: boolean }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/auto-sync', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) {
    throw new AiApiError('Unable to update auto-sync setting.', 'API_ERROR', res.status);
  }
  return res.json();
}

export async function restoreDatabaseBackup(bundle: unknown): Promise<{
  ok: boolean;
  imported: number;
  skippedOlder: number;
  total: number;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/database/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ bundle }),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to restore backup.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; imported: number; skippedOlder: number; total: number };
}

// --- Hybrid ElevenLabs Streaming TTS & Local Audio Engine Helpers ---
export interface ElevenLabsVoiceOption {
  voiceId: string;
  name: string;
  category: string;
  description?: string | null;
  useCase?: string | null;
  age?: string | null;
  descriptive?: string | null;
  accent: string | null;
  gender: string | null;
  language: string | null;
  verifiedLanguages?: string[];
  previewUrl: string | null;
}

export interface LocalAudioEngineStatusDto {
  connected: boolean;
  wsPath: string;
  device: string | null;
  cudaAvailable: boolean;
  sttModel: string | null;
  sttReady: boolean;
  vadEngine: string | null;
  wakeEngine: string | null;
  customWakeModelLoaded: boolean;
  chunkMs: number | null;
  lastEventAtIso: string | null;
  lastWakeAtIso: string | null;
  lastBargeInMs: number | null;
  lastError: string | null;
  requiresTokenEnv: boolean;
}

export async function saveElevenLabsKey(
  apiKey: string,
  skipTest = false,
): Promise<{
  ok: boolean;
  status: CredentialStatusSummary;
  verification?: { ok: boolean; subscription?: { tier?: string | null; characterCount?: number | null; characterLimit?: number | null; latencyMs?: number } };
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/credentials/elevenlabs', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ apiKey, skipTest }),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to save ElevenLabs API key.',
      typeof payload.code === 'string' ? payload.code : 'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    status: CredentialStatusSummary;
    verification?: { ok: boolean; subscription?: { tier?: string | null; characterCount?: number | null; characterLimit?: number | null; latencyMs?: number } };
  };
}

export async function removeElevenLabsKey(): Promise<{ ok: boolean; status: CredentialStatusSummary }> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/credentials/elevenlabs', {
    method: 'DELETE',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to remove ElevenLabs API key.',
      'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; status: CredentialStatusSummary };
}

export async function testElevenLabsConnection(apiKey?: string): Promise<{
  ok: boolean;
  tier: string | null;
  characterCount: number | null;
  characterLimit: number | null;
  latencyMs: number;
  status: CredentialStatusSummary;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/elevenlabs/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(apiKey ? { apiKey } : {}),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'ElevenLabs verification failed.',
      typeof payload.code === 'string' ? payload.code : 'API_ERROR',
      res.status,
    );
  }
  return payload as {
    ok: boolean;
    tier: string | null;
    characterCount: number | null;
    characterLimit: number | null;
    latencyMs: number;
    status: CredentialStatusSummary;
  };
}

export async function fetchElevenLabsVoices(): Promise<{
  ok: boolean;
  voices: ElevenLabsVoiceOption[];
  latencyMs: number;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/elevenlabs/voices', { headers });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === 'string' ? payload.error : 'Unable to list ElevenLabs voices.',
      typeof payload.code === 'string' ? payload.code : 'API_ERROR',
      res.status,
    );
  }
  return payload as { ok: boolean; voices: ElevenLabsVoiceOption[]; latencyMs: number };
}

export async function previewElevenLabsVoice(params: {
  voiceId: string;
  text: string;
  language?: string;
  speed?: number;
  stability?: number;
  similarityBoost?: number;
  styleExaggeration?: number;
  speakerBoost?: boolean;
  regenerate?: boolean;
  signal?: AbortSignal;
}): Promise<{
  blob: Blob;
  cached: boolean;
  modelId: string;
  ttfbMs: number;
  voiceId: string;
  detectedLang: string;
}> {
  const headers = await getOptionalHeaders();
  const res = await fetch('/api/voice/elevenlabs/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      voiceId: params.voiceId,
      text: params.text,
      language: params.language ?? 'auto',
      speed: params.speed,
      stability: params.stability,
      similarityBoost: params.similarityBoost,
      styleExaggeration: params.styleExaggeration,
      speakerBoost: params.speakerBoost,
      regenerate: params.regenerate === true,
    }),
    signal: params.signal,
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new AiApiError(
      errJson.error || `ElevenLabs preview failed (HTTP ${res.status}).`,
      errJson.code || 'ELEVENLABS_UNAVAILABLE',
      res.status,
    );
  }
  const blob = await res.blob();
  return {
    blob,
    cached: res.headers.get('X-Vision-Preview-Cache') === 'hit',
    modelId: res.headers.get('X-Vision-Model') ?? '',
    ttfbMs: Number(res.headers.get('X-Vision-TTFB-Ms') ?? '0'),
    voiceId: res.headers.get('X-Vision-Voice') ?? params.voiceId,
    detectedLang: res.headers.get('X-Vision-Lang') ?? 'auto',
  };
}

export async function fetchLocalAudioEngineStatus(): Promise<LocalAudioEngineStatusDto | null> {
  try {
    const headers = await getOptionalHeaders();
    const res = await fetch('/api/voice/engine/local-status', { headers });
    if (!res.ok) return null;
    const payload = (await res.json()) as { status?: LocalAudioEngineStatusDto };
    return payload.status ?? null;
  } catch {
    return null;
  }
}

export async function triggerLocalBargeIn(): Promise<boolean> {
  try {
    const headers = await getOptionalHeaders();
    const res = await fetch('/api/voice/engine/barge-in', {
      method: 'POST',
      headers,
    });
    if (!res.ok) return false;
    const payload = (await res.json()) as { sentToLocalEngine?: boolean };
    return Boolean(payload.sentToLocalEngine);
  } catch {
    return false;
  }
}

// Re-export authFetch so unused warning doesn't happen if needed later
export { authFetch };
