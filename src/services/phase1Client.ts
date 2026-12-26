import { authFetch } from '../lib/firebase';
import type { ChatRichResult } from '../types/jarvis';
import type { EncryptedVaultBundle, VaultStatusSummary } from './encryptedVault';
import { createStreamingReplyFilter, extractCleanAssistantReply } from './responseSanitizer';

export interface BrainSpecDto {
  id: string;
  index: number;
  name: string;
  role: string;
  isExtra?: boolean;
  phase1Active: boolean;
  privacy: 'local_only' | 'hosted_ok_public' | 'ask_before_private';
  localOnly: boolean;
  allowPaid: boolean;
  temperature: number;
  ttftTimeoutMs: number;
  primaryModel: string;
  fallbackModels: string[];
  localFallback: string | null;
  systemPrompt: string;
  dataPolicyNote?: string;
  discoveredFree?: boolean;
}

export interface DiscoverySnapshotDto {
  lastCheckedAt: string | null;
  nextDueAt: string | null;
  sourceUrl: string;
  totalCatalogModels: number;
  freeModelCount: number;
  freeModels: Array<{
    id: string;
    name: string;
    provider: string;
    contextLength: number;
    dataPolicyNote: string;
    verifiedAt: string;
  }>;
  error: string | null;
  spendCapUsd: number;
}

export interface BrainsV2Response {
  ok: boolean;
  version: number;
  spendCapUsd: number;
  updatedAt: string;
  discovery: DiscoverySnapshotDto;
  brains: BrainSpecDto[];
  cache: { memoryEntries: number; sqliteEntries: number };
}

export interface LatencyRecordDto {
  id: string;
  timestamp: string;
  task: string;
  brain: string;
  model: string;
  routeMs: number;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  fastPath: boolean;
  fallbackUsed: boolean;
  error: string | null;
}

export interface LatencySummaryDto {
  totalRequests: number;
  avgRouteMs: number;
  avgFirstTokenMs: number;
  avgTotalMs: number;
  p95FirstTokenMs: number;
  slowestStage: 'route' | 'first_token' | 'generation' | 'none';
  slowestStageAvgMs: number;
  cacheHitRate: number;
  fastPathCount: number;
  errorCount: number;
  recent: LatencyRecordDto[];
}

export interface AuditLogDto {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: string;
  message: string;
  meta: Record<string, string | number | boolean | null>;
}

export interface StreamMetaEvent {
  task: string;
  brain: string;
  brainName?: string;
  confidence?: number;
  fallback?: string;
  fastPath: boolean;
  routeMs: number;
  method?: string;
  model?: string;
  provider?: 'openrouter' | 'nvidia';
  firstTokenMs?: number;
  totalMs?: number;
  cacheHit?: boolean;
  cacheSource?: string;
  fallbackUsed?: boolean;
  failoverFrom?: { provider: string; model: string; reason: string } | null;
  action?: {
    type: string;
    colors?: string[];
    label?: string;
    isGradient?: boolean;
    direction?: 'in' | 'out' | 'reset';
    amount?: number;
    state?: string;
    text?: string;
  } | null;
  emotionState?: {
    detectedUserEmotion?: string;
    conversationalIntention?: string;
    sphereExpression?: string;
    secondaryEmotions?: string[];
    confidence?: number;
    reason?: string;
  };
  sources?: Array<{
    title: string;
    url: string;
    domain: string;
    snippet?: string;
    publishedAt?: string | null;
    sourceEngine?: string;
    recency?: 'recent' | 'older' | 'undated';
  }>;
  searchNotice?: string | null;
  richResult?: ChatRichResult | null;
}

export interface StreamSearchEvent {
  status: 'searching' | 'reading' | 'verifying' | 'done' | 'unavailable';
  stage?: string;
  intentKind?: string;
  query?: string;
  provider?: string;
  count?: number;
  errorCode?: string;
  notice?: string | null;
  sources?: Array<{
    title: string;
    url: string;
    domain: string;
    snippet?: string;
    publishedAt?: string | null;
    sourceEngine?: string;
    recency?: 'recent' | 'older' | 'undated';
  }>;
  richResult?: ChatRichResult | null;
}

export interface StreamRetryEvent {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  httpStatus: number;
  code: string;
  message: string;
  retryAfterMs: number | null;
  model?: string;
  provider?: 'openrouter' | 'nvidia';
}

export interface StreamFailoverEvent {
  fromProvider: 'openrouter' | 'nvidia';
  fromModel: string;
  toProvider: 'openrouter' | 'nvidia';
  toModel: string;
  reason: string;
  httpStatus: number;
  code: string;
}

export interface ProviderHealthDto {
  status: 'healthy' | 'degraded' | 'rate_limited' | 'unavailable' | 'unconfigured';
  modelId: string;
  endpoint: string;
  consecutiveFailures: number;
  ewmaLatencyMs: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  rateLimitedUntil: string | null;
  queueDepth: number;
  activeRequests: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  rateLimitHits: number;
  timeoutHits: number;
  cancelledRequests: number;
  retryCount: number;
  cacheHits: number;
  toolCallsExecuted: number;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  modelVerifiedAvailable: boolean | null;
  lastModelCheckAt: string | null;
}

export interface ProviderInfoDto {
  id: 'openrouter' | 'nvidia';
  name: string;
  baseUrl: string;
  configured: boolean;
  source: 'vault' | 'env' | 'none';
  maskedKey: string | null;
  verified: boolean;
  lastVerifiedAt: string | null;
  role: 'primary' | 'backup' | 'standby';
  enabled: boolean;
  modelId: string;
  availableModels: string[];
  catalogCount?: number;
  health: ProviderHealthDto;
}

export interface ProviderRoutingPolicyDto {
  primaryProvider: 'openrouter' | 'nvidia';
  backupProvider: 'openrouter' | 'nvidia' | null;
  autoFailoverEnabled: boolean;
  openrouterEnabled: boolean;
  nvidiaEnabled: boolean;
  nvidiaModelId: string;
  openrouterModelId: string;
  updatedAt: string;
}

export interface ProvidersOverviewResponse {
  ok: boolean;
  policy: ProviderRoutingPolicyDto;
  providers: ProviderInfoDto[];
  error?: string;
}

export interface OpenRouterCatalogModelDto {
  id: string;
  name: string;
  provider: string;
  contextLength: number | null;
  promptPricePerMillion: number | null;
  completionPricePerMillion: number | null;
  isFree: boolean;
  supportsVision: boolean;
  modality: string;
  description: string;
}

export interface OpenRouterCatalogResponse {
  ok: boolean;
  models: OpenRouterCatalogModelDto[];
  total: number;
  fetchedAt: string | null;
  cached?: boolean;
  selectedModelId?: string;
  error?: string;
}

export class StreamChatError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly retryAfterMs: number | null;
  readonly retryable: boolean;

  constructor(
    message: string,
    opts?: {
      code?: string;
      httpStatus?: number;
      retryAfterMs?: number | null;
      retryable?: boolean;
    },
  ) {
    super(message);
    this.name = 'StreamChatError';
    this.code = opts?.code ?? 'UPSTREAM_ERROR';
    this.httpStatus = opts?.httpStatus ?? 502;
    this.retryAfterMs = opts?.retryAfterMs ?? null;
    this.retryable = opts?.retryable ?? false;
  }
}

export async function cancelQueuedRequestsV2(priority: 'background' | 'normal' | 'high' = 'background'): Promise<number> {
  try {
    const res = await authFetch('/api/v2/queue/cancel', {
      method: 'POST',
      body: JSON.stringify({ priority }),
    });
    if (!res.ok) return 0;
    const data = (await res.json()) as { cancelled?: number };
    return typeof data.cancelled === 'number' ? data.cancelled : 0;
  } catch {
    return 0;
  }
}

export async function fetchBrainsV2(): Promise<BrainsV2Response> {
  const res = await authFetch('/api/v2/brains');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as BrainsV2Response;
}

export async function updateBrainV2(
  id: string,
  patch: Partial<Pick<BrainSpecDto, 'primaryModel' | 'fallbackModels' | 'temperature' | 'ttftTimeoutMs' | 'allowPaid' | 'localOnly' | 'systemPrompt'>>,
): Promise<BrainSpecDto> {
  const res = await authFetch(`/api/v2/brains/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as { ok: boolean; brain?: BrainSpecDto; error?: string };
  if (!res.ok || !data.ok || !data.brain) throw new Error(data.error || `HTTP ${res.status}`);
  return data.brain;
}

export async function triggerBrainDiscoveryV2(): Promise<{ ok: boolean; discovery: DiscoverySnapshotDto }> {
  const res = await authFetch('/api/v2/brains/discover', { method: 'POST' });
  return (await res.json()) as { ok: boolean; discovery: DiscoverySnapshotDto };
}

export async function fetchLatencyV2(limit = 40): Promise<{ summary: LatencySummaryDto; cache: { memoryEntries: number; sqliteEntries: number } }> {
  const res = await authFetch(`/api/v2/latency?limit=${limit}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    ok: boolean;
    summary: LatencySummaryDto;
    cache: { memoryEntries: number; sqliteEntries: number };
  };
  return { summary: data.summary, cache: data.cache };
}

export async function clearLatencyV2(): Promise<void> {
  await authFetch('/api/v2/latency', { method: 'DELETE' });
}

export async function clearCacheV2(): Promise<void> {
  await authFetch('/api/v2/cache', { method: 'DELETE' });
}

export async function fetchLogsV2(limit = 100, category?: string): Promise<AuditLogDto[]> {
  const q = category ? `&category=${encodeURIComponent(category)}` : '';
  const res = await authFetch(`/api/v2/logs?limit=${limit}${q}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { ok: boolean; logs: AuditLogDto[] };
  return data.logs ?? [];
}

export async function testOpenRouterKeyV2(apiKey?: string): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const res = await authFetch('/api/v2/openrouter/test', {
    method: 'POST',
    body: JSON.stringify({ apiKey: apiKey ?? '' }),
  });
  return (await res.json()) as { ok: boolean; message: string; latencyMs: number };
}

export async function fetchProvidersV2(): Promise<ProvidersOverviewResponse> {
  const res = await authFetch('/api/v2/providers');
  const data = (await res.json()) as ProvidersOverviewResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function fetchOpenRouterCatalogV2(refresh = false): Promise<OpenRouterCatalogResponse> {
  const q = refresh ? '?refresh=1' : '';
  const res = await authFetch(`/api/v2/providers/openrouter/models${q}`);
  const data = (await res.json()) as OpenRouterCatalogResponse;
  if (!res.ok && (!data.models || data.models.length === 0)) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function updateProviderPolicyV2(
  patch: Partial<Omit<ProviderRoutingPolicyDto, 'updatedAt'>>,
): Promise<ProvidersOverviewResponse> {
  const res = await authFetch('/api/v2/providers/policy', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as ProvidersOverviewResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function testNvidiaProviderV2(apiKey?: string, modelId?: string): Promise<{
  ok: boolean;
  provider: 'nvidia';
  modelId: string;
  modelAvailable: boolean;
  latencyMs: number;
  models: string[];
  error?: string;
  policy?: ProviderRoutingPolicyDto;
  providers?: ProviderInfoDto[];
}> {
  const res = await authFetch('/api/v2/providers/nvidia/test', {
    method: 'POST',
    body: JSON.stringify({ apiKey: apiKey ?? '', modelId }),
  });
  return (await res.json()) as {
    ok: boolean;
    provider: 'nvidia';
    modelId: string;
    modelAvailable: boolean;
    latencyMs: number;
    models: string[];
    error?: string;
    policy?: ProviderRoutingPolicyDto;
    providers?: ProviderInfoDto[];
  };
}

export async function disconnectNvidiaProviderV2(): Promise<ProvidersOverviewResponse> {
  const res = await authFetch('/api/v2/providers/nvidia/disconnect', {
    method: 'POST',
  });
  const data = (await res.json()) as ProvidersOverviewResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function saveProviderCredentialV2(
  provider: 'openrouter' | 'nvidia',
  apiKey: string,
  skipTest = false,
): Promise<{ ok: boolean; error?: string; verification?: Record<string, unknown> }> {
  const res = await authFetch(`/api/credentials/${provider}`, {
    method: 'PUT',
    body: JSON.stringify({ apiKey, skipTest }),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string; verification?: Record<string, unknown> };
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `HTTP ${res.status}` };
  }
  return { ok: true, verification: data.verification };
}

export async function deleteProviderCredentialV2(provider: 'openrouter' | 'nvidia'): Promise<void> {
  const res = await authFetch(`/api/credentials/${provider}`, { method: 'DELETE' });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
}

export async function fetchVaultStatusV2(): Promise<VaultStatusSummary> {
  const res = await authFetch('/api/v2/vault/status');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { ok: boolean; vault: VaultStatusSummary };
  return data.vault;
}

export async function initVaultV2(input: {
  openRouterApiKey: string;
  neonDatabaseUrl: string;
}): Promise<{ vault: VaultStatusSummary; recoveryPhrase: string; encryptedBundle: EncryptedVaultBundle }> {
  const res = await authFetch('/api/v2/vault/init', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    ok: boolean;
    vault?: VaultStatusSummary;
    recoveryPhrase?: string;
    encryptedBundle?: EncryptedVaultBundle;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.vault || !data.recoveryPhrase || !data.encryptedBundle) {
    throw new Error(data.error || 'Vault initialization failed.');
  }
  return { vault: data.vault, recoveryPhrase: data.recoveryPhrase, encryptedBundle: data.encryptedBundle };
}

export async function exportEncryptedVaultV2(): Promise<EncryptedVaultBundle> {
  const res = await authFetch('/api/v2/vault/encrypt-export', { method: 'POST' });
  const data = (await res.json()) as { ok: boolean; encryptedBundle?: EncryptedVaultBundle; error?: string };
  if (!res.ok || !data.ok || !data.encryptedBundle) {
    throw new Error(data.error || 'Vault export failed.');
  }
  return data.encryptedBundle;
}

export async function restoreVaultV2(input: {
  recoveryPhrase: string;
  encryptedBundle?: EncryptedVaultBundle;
}): Promise<VaultStatusSummary> {
  const res = await authFetch('/api/v2/vault/restore', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as { ok: boolean; vault?: VaultStatusSummary; error?: string };
  if (!res.ok || !data.ok || !data.vault) {
    throw new Error(data.error || 'Vault restore failed.');
  }
  return data.vault;
}

export async function rotateVaultV2(input: {
  openRouterApiKey?: string;
  neonDatabaseUrl?: string;
  recoveryPhrase?: string;
}): Promise<{ vault: VaultStatusSummary; recoveryPhrase: string; encryptedBundle: EncryptedVaultBundle }> {
  const res = await authFetch('/api/v2/vault/rotate', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    ok: boolean;
    vault?: VaultStatusSummary;
    recoveryPhrase?: string;
    encryptedBundle?: EncryptedVaultBundle;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.vault || !data.recoveryPhrase || !data.encryptedBundle) {
    throw new Error(data.error || 'Key rotation failed.');
  }
  return { vault: data.vault, recoveryPhrase: data.recoveryPhrase, encryptedBundle: data.encryptedBundle };
}

export async function streamChatV2(
  input: {
    message: string;
    conversationId?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    isPrivate?: boolean;
    privateApproved?: boolean;
    useLlmRouter?: boolean;
    useCache?: boolean;
    viaVoice?: boolean;
    language?: string;
    detectedUserEmotion?: string;
    conversationalIntention?: string;
    sphereExpression?: string;
    cameraState?: 'active' | 'inactive' | 'paused' | 'error' | 'unknown';
    localVisionContext?: string;
    visualContextAgeMs?: number | null;
    activeDetectors?: string[];
    attachments?: Array<{
      kind: 'image' | 'screenshot' | 'document_image' | 'video_url';
      dataUrlOrUrl: string;
      mimeType?: string;
      label?: string;
    }>;
    signal?: AbortSignal;
  },
  callbacks: {
    onRoute?: (meta: StreamMetaEvent) => void;
    onSearch?: (meta: StreamSearchEvent) => void;
    onBrowserOpen?: (meta: { tabId?: string; url: string; title: string; action?: string }) => void;
    onToken: (delta: string) => void;
    onRetry?: (meta: StreamRetryEvent) => void;
    onFailover?: (meta: StreamFailoverEvent) => void;
    onDone?: (meta: StreamMetaEvent) => void;
  },
): Promise<{ text: string; doneMeta: StreamMetaEvent | null }> {
  const res = await authFetch('/api/v2/chat/stream', {
    method: 'POST',
    body: JSON.stringify({
      message: input.message,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      history: input.history,
      isPrivate: input.isPrivate,
      privateApproved: input.privateApproved,
      useLlmRouter: input.useLlmRouter,
      useCache: input.useCache,
      viaVoice: input.viaVoice,
      language: input.language,
      detectedUserEmotion: input.detectedUserEmotion,
      conversationalIntention: input.conversationalIntention,
      sphereExpression: input.sphereExpression,
      cameraState: input.cameraState,
      localVisionContext: input.localVisionContext,
      visualContextAgeMs: input.visualContextAgeMs,
      activeDetectors: input.activeDetectors,
      attachments: input.attachments,
    }),
    signal: input.signal,
  });

  if (!res.ok) {
    const retryAfterHeader = res.headers.get('retry-after');
    const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec >= 0
      ? Math.min(30_000, Math.round(retryAfterSec * 1000))
      : null;
    if (res.status === 429) {
      throw new StreamChatError('Nemotron is temporarily busy. Retrying shortly.', {
        code: 'RATE_LIMITED',
        httpStatus: 429,
        retryAfterMs,
        retryable: true,
      });
    }
    throw new StreamChatError(`Streaming endpoint failed (HTTP ${res.status}).`, {
      code: res.status === 402 ? 'PAYMENT_REQUIRED' : res.status === 403 ? 'FORBIDDEN' : res.status === 408 ? 'REQUEST_TIMEOUT' : res.status === 503 ? 'SERVICE_UNAVAILABLE' : 'UPSTREAM_ERROR',
      httpStatus: res.status,
      retryAfterMs,
      retryable: res.status === 408 || res.status >= 500,
    });
  }
  if (!res.body) {
    throw new StreamChatError('Streaming response body was empty.', {
      code: 'UPSTREAM_ERROR',
      httpStatus: 502,
      retryable: true,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const filter = createStreamingReplyFilter();
  let buffer = '';
  let currentEvent = 'message';
  let fullText = '';
  let doneMeta: StreamMetaEvent | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      let dataLine = '';
      currentEvent = 'message';
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(dataLine) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (currentEvent === 'route') {
        callbacks.onRoute?.(parsed as unknown as StreamMetaEvent);
      } else if (currentEvent === 'search') {
        callbacks.onSearch?.(parsed as unknown as StreamSearchEvent);
      } else if (currentEvent === 'browser_open') {
        callbacks.onBrowserOpen?.(parsed as unknown as { tabId?: string; url: string; title: string; action?: string });
      } else if (currentEvent === 'token') {
        const rawDelta = typeof parsed.delta === 'string' ? parsed.delta : '';
        if (rawDelta) {
          const cleanDelta = filter.push(rawDelta);
          if (cleanDelta) {
            fullText += cleanDelta;
            callbacks.onToken(cleanDelta);
          }
        }
      } else if (currentEvent === 'done') {
        const tail = filter.flush();
        if (tail) {
          fullText += tail;
          callbacks.onToken(tail);
        }
        doneMeta = parsed as unknown as StreamMetaEvent;
        callbacks.onDone?.(doneMeta);
      } else if (currentEvent === 'failover') {
        const fromP = parsed.fromProvider === 'nvidia' ? 'nvidia' : 'openrouter';
        const toP = parsed.toProvider === 'nvidia' ? 'nvidia' : 'openrouter';
        callbacks.onFailover?.({
          fromProvider: fromP,
          fromModel: typeof parsed.fromModel === 'string' ? parsed.fromModel : '',
          toProvider: toP,
          toModel: typeof parsed.toModel === 'string' ? parsed.toModel : '',
          reason: typeof parsed.reason === 'string' ? parsed.reason : 'Primary provider unavailable.',
          httpStatus: typeof parsed.httpStatus === 'number' ? parsed.httpStatus : 0,
          code: typeof parsed.code === 'string' ? parsed.code : 'UPSTREAM_ERROR',
        });
      } else if (currentEvent === 'retry') {
        callbacks.onRetry?.({
          attempt: typeof parsed.attempt === 'number' ? parsed.attempt : 1,
          maxRetries: typeof parsed.maxRetries === 'number' ? parsed.maxRetries : 3,
          delayMs: typeof parsed.delayMs === 'number' ? parsed.delayMs : 1000,
          httpStatus: typeof parsed.httpStatus === 'number' ? parsed.httpStatus : 429,
          code: typeof parsed.code === 'string' ? parsed.code : 'RATE_LIMITED',
          message:
            typeof parsed.message === 'string' && parsed.message.trim()
              ? parsed.message.trim()
              : 'Nemotron is temporarily busy. Retrying shortly.',
          retryAfterMs: typeof parsed.retryAfterMs === 'number' ? parsed.retryAfterMs : null,
          model: typeof parsed.model === 'string' ? parsed.model : undefined,
          provider: parsed.provider === 'nvidia' ? 'nvidia' : parsed.provider === 'openrouter' ? 'openrouter' : undefined,
        });
      } else if (currentEvent === 'error') {
        throw new StreamChatError(
          typeof parsed.error === 'string' ? parsed.error : 'Streaming error.',
          {
            code: typeof parsed.code === 'string' ? parsed.code : 'UPSTREAM_ERROR',
            httpStatus: typeof parsed.httpStatus === 'number' ? parsed.httpStatus : 502,
            retryAfterMs: typeof parsed.retryAfterMs === 'number' ? parsed.retryAfterMs : null,
            retryable: typeof parsed.retryable === 'boolean' ? parsed.retryable : false,
          },
        );
      }
    }
  }

  const tail = filter.flush();
  if (tail) {
    fullText += tail;
    callbacks.onToken(tail);
  }
  const finalClean = extractCleanAssistantReply(fullText).reply;
  return { text: finalClean || fullText, doneMeta };
}

export const LAST_BRAIN_STORAGE_KEY = 'jarvis.lastBrain.v1';

export function saveLastBrainInfo(info: {
  brain: string;
  brainName?: string;
  model?: string;
  task: string;
  routeMs: number;
  firstTokenMs?: number;
  totalMs?: number;
  fastPath: boolean;
  cacheHit?: boolean;
  timestamp: string;
}): void {
  try {
    window.localStorage.setItem(LAST_BRAIN_STORAGE_KEY, JSON.stringify(info));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastBrainInfo(): {
  brain: string;
  brainName?: string;
  model?: string;
  task: string;
  routeMs: number;
  firstTokenMs?: number;
  totalMs?: number;
  fastPath: boolean;
  cacheHit?: boolean;
  timestamp: string;
} | null {
  try {
    const raw = window.localStorage.getItem(LAST_BRAIN_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
