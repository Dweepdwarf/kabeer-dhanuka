/**
 * VISION — Unified Central OpenRouter Client.
 *
 * ONE MODEL. ONE ENDPOINT. ONE CONNECTION. ZERO SILENT SWITCHING.
 *
 * Every LLM request across all 22 specialist brains passes through this client
 * using `nvidia/nemotron-3.5-super-vl:free` on `https://openrouter.ai/api/v1/chat/completions`.
 *
 * Features:
 * - Streaming SSE with incremental <think> stripping and tool_call delta assembly
 * - Bounded FIFO request queue & concurrency limiter with AbortSignal cancellation
 * - Connection timeout & TTFT timeout
 * - Exponential backoff retry for transient 5xx/network failures (never infinite)
 * - Honest HTTP 429 rate-limit detection & reporting (no silent model switching)
 * - Multimodal input validation (JPEG/PNG/WebP/GIF data URLs or HTTPS URLs, size-capped)
 * - Real OpenAI-compatible tool-calling loop with strict argument & permission checks
 * - Response validation & sensitive-data filtering
 * - Response caching for public single-turn queries
 * - Token usage tracking & live API health monitoring
 */

import crypto from 'node:crypto';
import {
  type AiProviderId,
  getCentralModelConfig,
  getProviderRoutingPolicy,
  isAutoRouterModel,
  NVIDIA_DIRECT_CHAT_ENDPOINT,
  NVIDIA_DIRECT_DEFAULT_MODEL_ID,
  NVIDIA_DIRECT_MODELS_ENDPOINT,
  validateNvidiaModelId,
  validateOpenRouterModelId,
  VISION_OPENROUTER_CHAT_ENDPOINT,
  VISION_OPENROUTER_MODELS_ENDPOINT,
} from '../config/visionModelConfig.ts';
import {
  buildCacheKey,
  getCachedResponse,
  setCachedResponse,
} from './responseCache.ts';
import { scanForForbiddenSecrets } from './memory/piiGuard.ts';
import { logAuditEvent } from './latencyProfiler.ts';
import {
  executeVisionTool,
  getToolsForBrain,
  type OpenAiToolDefinition,
  type VisionToolExecutionResult,
} from './visionToolExecutor.ts';
import { sanitizeConversationHistory } from './responseSanitizer.ts';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'video_url'; video_url: { url: string } };

export interface VisionChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ContentPart[] | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface VisionMediaAttachment {
  kind: 'image' | 'screenshot' | 'document_image' | 'video_url';
  dataUrlOrUrl: string;
  mimeType?: string;
  label?: string;
}

export interface TokenUsageSnapshot {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ApiHealthSnapshot {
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
  usage: TokenUsageSnapshot;
  modelVerifiedAvailable: boolean | null;
  lastModelCheckAt: string | null;
}

export type VisionRequestPriority = 'high' | 'normal' | 'background';

export interface VisionRetryEvent {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  httpStatus: number;
  code: VisionApiError['code'];
  message: string;
  retryAfterMs: number | null;
  model: string;
  provider?: AiProviderId;
}

export interface VisionFailoverEvent {
  fromProvider: AiProviderId;
  fromModel: string;
  toProvider: AiProviderId;
  toModel: string;
  reason: string;
  httpStatus: number;
  code: VisionApiError['code'];
}

export interface VisionQueueSnapshot {
  activeRequests: number;
  queueDepth: number;
  byPriority: Record<VisionRequestPriority, number>;
  inFlightDedupCount: number;
  rateLimitedUntil: string | null;
}

export const NEMOTRON_BUSY_MESSAGE = 'Nemotron is temporarily busy. Retrying shortly.';
export const NEMOTRON_BUSY_EXHAUSTED_MESSAGE =
  'Nemotron is temporarily busy. Retrying shortly — automatic retries were exhausted, so please retry manually.';

export interface UnifiedCallParams {
  brainId: string;
  brainName?: string;
  task: string;
  systemPrompt: string;
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: VisionMediaAttachment[];
  apiKey?: string;
  nvidiaApiKey?: string;
  preferredProvider?: AiProviderId;
  backupProvider?: AiProviderId | null;
  allowFailover?: boolean;
  nvidiaModelId?: string;
  openrouterModelId?: string;
  temperature?: number;
  maxTokens?: number;
  isPrivate?: boolean;
  privateApproved?: boolean;
  useCache?: boolean;
  enableTools?: boolean;
  customTools?: OpenAiToolDefinition[];
  userId?: string;
  userConfirmedTools?: boolean;
  stream?: boolean;
  upstreamUrl?: string;
  nvidiaUpstreamUrl?: string;
  ttftTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  maxRetryDelayMs?: number;
  priority?: VisionRequestPriority;
  deduplicate?: boolean;
  requestId?: string;
  fetchImpl?: typeof fetch;
  onToken?: (delta: string) => void;
  onToolEvent?: (event: VisionToolExecutionResult) => void;
  onRetry?: (event: VisionRetryEvent) => void;
  onFailover?: (event: VisionFailoverEvent) => void;
  signal?: AbortSignal;
}

export interface UnifiedCallResult {
  content: string;
  model: string;
  provider: AiProviderId;
  brain: string;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  deduplicated?: boolean;
  fallbackUsed: boolean;
  failoverFrom?: { provider: AiProviderId; model: string; reason: string } | null;
  rateLimited?: boolean;
  retryAfterMs?: number | null;
  privacyBlocked?: boolean;
  usage: TokenUsageSnapshot;
  attempts: Array<{ provider?: AiProviderId; model: string; status: string; durationMs: number; attempt: number }>;
  toolResults: VisionToolExecutionResult[];
}

export class VisionApiError extends Error {
  readonly code:
    | 'MISSING_API_KEY'
    | 'AUTH_FAILED'
    | 'FORBIDDEN'
    | 'PAYMENT_REQUIRED'
    | 'RATE_LIMITED'
    | 'REQUEST_TIMEOUT'
    | 'TIMEOUT'
    | 'SERVER_ERROR'
    | 'BAD_GATEWAY'
    | 'SERVICE_UNAVAILABLE'
    | 'NETWORK_ERROR'
    | 'CANCELLED'
    | 'PRIVACY_BLOCKED'
    | 'INVALID_MEDIA'
    | 'QUEUE_FULL'
    | 'MODEL_POLICY_VIOLATION'
    | 'UPSTREAM_ERROR';
  readonly httpStatus: number;
  readonly retryAfterMs: number | null;
  readonly retryable: boolean;

  constructor(
    message: string,
    code: VisionApiError['code'],
    httpStatus = 502,
    retryAfterMs: number | null = null,
    retryable = false,
  ) {
    super(message);
    this.name = 'VisionApiError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterMs = retryAfterMs;
    this.retryable = retryable;
  }
}

// --- Central Per-Provider Health & Token Usage Telemetry ---
interface ProviderHealthState {
  consecutiveFailures: number;
  ewmaLatencyMs: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  rateLimitedUntilMs: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  rateLimitHits: number;
  timeoutHits: number;
  cancelledRequests: number;
  retryCount: number;
  cacheHits: number;
  toolCallsExecuted: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  modelVerifiedAvailable: boolean | null;
  lastModelCheckAt: string | null;
}

function createEmptyProviderHealth(): ProviderHealthState {
  return {
    consecutiveFailures: 0,
    ewmaLatencyMs: 0,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    rateLimitedUntilMs: 0,
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    rateLimitHits: 0,
    timeoutHits: 0,
    cancelledRequests: 0,
    retryCount: 0,
    cacheHits: 0,
    toolCallsExecuted: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    modelVerifiedAvailable: null,
    lastModelCheckAt: null,
  };
}

const providerHealthMap: Record<AiProviderId, ProviderHealthState> = {
  openrouter: createEmptyProviderHealth(),
  nvidia: createEmptyProviderHealth(),
};

// Backwards-compatible alias for OpenRouter health state
const healthState = providerHealthMap.openrouter;

let cachedNvidiaModels: string[] = [];

function getProviderLabel(provider: AiProviderId): string {
  return provider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter';
}

// --- Bounded Priority Request Queue (high > normal > background, FIFO within tier) ---
const PRIORITY_RANK: Record<VisionRequestPriority, number> = {
  high: 0,
  normal: 1,
  background: 2,
};

let activeCount = 0;
let queueSeq = 0;
interface QueuedJob {
  id: number;
  priority: VisionRequestPriority;
  requestId?: string;
  brainId: string;
  run: () => void;
  cancel: (err: Error) => void;
}
const requestQueue: QueuedJob[] = [];
const inFlightDedup = new Map<string, Promise<UnifiedCallResult>>();

function insertQueuedJob(job: QueuedJob): void {
  const rank = PRIORITY_RANK[job.priority];
  let insertAt = requestQueue.length;
  for (let i = 0; i < requestQueue.length; i += 1) {
    if (PRIORITY_RANK[requestQueue[i].priority] > rank) {
      insertAt = i;
      break;
    }
  }
  requestQueue.splice(insertAt, 0, job);
}

export function getQueueSnapshot(): VisionQueueSnapshot {
  const byPriority: Record<VisionRequestPriority, number> = {
    high: 0,
    normal: 0,
    background: 0,
  };
  for (const job of requestQueue) {
    byPriority[job.priority] += 1;
  }
  return {
    activeRequests: activeCount,
    queueDepth: requestQueue.length,
    byPriority,
    inFlightDedupCount: inFlightDedup.size,
    rateLimitedUntil:
      healthState.rateLimitedUntilMs > Date.now()
        ? new Date(healthState.rateLimitedUntilMs).toISOString()
        : null,
  };
}

export function cancelQueuedRequests(options?: {
  priority?: VisionRequestPriority;
  requestId?: string;
  brainId?: string;
  reason?: string;
}): number {
  const reason = options?.reason ?? 'Request cancelled while waiting in queue.';
  let cancelled = 0;
  for (let i = requestQueue.length - 1; i >= 0; i -= 1) {
    const job = requestQueue[i];
    if (options?.priority && job.priority !== options.priority) continue;
    if (options?.requestId && job.requestId !== options.requestId) continue;
    if (options?.brainId && job.brainId !== options.brainId) continue;
    requestQueue.splice(i, 1);
    healthState.cancelledRequests += 1;
    job.cancel(new VisionApiError(reason, 'CANCELLED', 499, null, false));
    cancelled += 1;
  }
  return cancelled;
}

function acquireSlot(
  signal?: AbortSignal,
  meta?: { priority?: VisionRequestPriority; requestId?: string; brainId?: string },
): Promise<() => void> {
  const cfg = getCentralModelConfig();
  if (signal?.aborted) {
    return Promise.reject(new VisionApiError('Request cancelled before dispatch.', 'CANCELLED', 499));
  }

  const priority: VisionRequestPriority = meta?.priority ?? 'normal';

  return new Promise((resolve, reject) => {
    const pumpNext = () => {
      const next = requestQueue.shift();
      if (next) next.run();
    };

    const release = () => {
      activeCount = Math.max(0, activeCount - 1);
      pumpNext();
    };

    const start = () => {
      if (signal?.aborted) {
        healthState.cancelledRequests += 1;
        reject(new VisionApiError('Request cancelled while queued.', 'CANCELLED', 499));
        pumpNext();
        return;
      }
      activeCount += 1;
      resolve(release);
    };

    if (activeCount < cfg.maxConcurrentRequests && requestQueue.length === 0) {
      start();
      return;
    }

    if (requestQueue.length >= cfg.maxQueueSize) {
      // Allow high-priority user requests to evict the lowest-priority queued background job
      if (priority === 'high') {
        let evictIdx = -1;
        for (let i = requestQueue.length - 1; i >= 0; i -= 1) {
          if (requestQueue[i].priority === 'background') {
            evictIdx = i;
            break;
          }
        }
        if (evictIdx !== -1) {
          const evicted = requestQueue.splice(evictIdx, 1)[0];
          healthState.cancelledRequests += 1;
          evicted.cancel(
            new VisionApiError(
              'Background request yielded to higher-priority user conversation.',
              'CANCELLED',
              499,
              null,
              false,
            ),
          );
        }
      }
    }

    if (requestQueue.length >= cfg.maxQueueSize) {
      reject(
        new VisionApiError(
          `Request queue is full (${cfg.maxQueueSize} waiting). Please wait a moment and try again.`,
          'QUEUE_FULL',
          429,
          2000,
          true,
        ),
      );
      return;
    }

    const onAbort = () => {
      const idx = requestQueue.indexOf(job);
      if (idx !== -1) {
        requestQueue.splice(idx, 1);
        healthState.cancelledRequests += 1;
      }
      reject(new VisionApiError('Request cancelled while waiting in queue.', 'CANCELLED', 499));
    };

    const job: QueuedJob = {
      id: ++queueSeq,
      priority,
      requestId: meta?.requestId,
      brainId: meta?.brainId ?? 'unknown',
      run: () => {
        signal?.removeEventListener('abort', onAbort);
        start();
      },
      cancel: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    insertQueuedJob(job);
  });
}

export function getProviderHealthSnapshot(
  provider: AiProviderId,
  apiKeyConfigured = true,
): ApiHealthSnapshot {
  const cfg = getCentralModelConfig();
  const policy = getProviderRoutingPolicy();
  const state = providerHealthMap[provider];
  const now = Date.now();
  let status: ApiHealthSnapshot['status'] = 'healthy';
  if (!apiKeyConfigured) {
    status = 'unconfigured';
  } else if (state.rateLimitedUntilMs > now) {
    status = 'rate_limited';
  } else if (state.consecutiveFailures >= 3) {
    status = 'unavailable';
  } else if (state.consecutiveFailures >= 1) {
    status = 'degraded';
  }

  return {
    status,
    modelId: provider === 'nvidia' ? policy.nvidiaModelId : (policy.openrouterModelId || cfg.modelId),
    endpoint: provider === 'nvidia' ? NVIDIA_DIRECT_CHAT_ENDPOINT : cfg.endpoint,
    consecutiveFailures: state.consecutiveFailures,
    ewmaLatencyMs: Number(state.ewmaLatencyMs.toFixed(1)),
    lastSuccessAt: state.lastSuccessAt,
    lastFailureAt: state.lastFailureAt,
    lastError: state.lastError,
    rateLimitedUntil: state.rateLimitedUntilMs > now ? new Date(state.rateLimitedUntilMs).toISOString() : null,
    queueDepth: requestQueue.length,
    activeRequests: activeCount,
    totalRequests: state.totalRequests,
    successfulRequests: state.successfulRequests,
    failedRequests: state.failedRequests,
    rateLimitHits: state.rateLimitHits,
    timeoutHits: state.timeoutHits,
    cancelledRequests: state.cancelledRequests,
    retryCount: state.retryCount,
    cacheHits: state.cacheHits,
    toolCallsExecuted: state.toolCallsExecuted,
    usage: {
      promptTokens: state.promptTokens,
      completionTokens: state.completionTokens,
      totalTokens: state.totalTokens,
    },
    modelVerifiedAvailable: state.modelVerifiedAvailable,
    lastModelCheckAt: state.lastModelCheckAt,
  };
}

export function getApiHealthSnapshot(apiKeyConfigured = true): ApiHealthSnapshot {
  return getProviderHealthSnapshot('openrouter', apiKeyConfigured);
}

export function resetProviderHealth(provider?: AiProviderId): void {
  const targets: AiProviderId[] = provider ? [provider] : ['openrouter', 'nvidia'];
  for (const target of targets) {
    const state = providerHealthMap[target];
    state.consecutiveFailures = 0;
    state.ewmaLatencyMs = 0;
    state.lastSuccessAt = null;
    state.lastFailureAt = null;
    state.lastError = null;
    state.rateLimitedUntilMs = 0;
    state.totalRequests = 0;
    state.successfulRequests = 0;
    state.failedRequests = 0;
    state.rateLimitHits = 0;
    state.timeoutHits = 0;
    state.cancelledRequests = 0;
    state.retryCount = 0;
    state.cacheHits = 0;
    state.toolCallsExecuted = 0;
    state.promptTokens = 0;
    state.completionTokens = 0;
    state.totalTokens = 0;
    state.modelVerifiedAvailable = null;
    state.lastModelCheckAt = null;
    if (target === 'nvidia') {
      cachedNvidiaModels = [];
    }
  }
}

export function resetApiHealthStats(): void {
  resetProviderHealth('openrouter');
}

function recordSuccess(latencyMs: number, usage: TokenUsageSnapshot, provider: AiProviderId = 'openrouter'): void {
  const state = providerHealthMap[provider];
  state.successfulRequests += 1;
  state.consecutiveFailures = 0;
  state.rateLimitedUntilMs = 0;
  state.lastSuccessAt = new Date().toISOString();
  state.lastError = null;
  if (state.ewmaLatencyMs === 0) {
    state.ewmaLatencyMs = latencyMs;
  } else {
    state.ewmaLatencyMs = state.ewmaLatencyMs * 0.7 + latencyMs * 0.3;
  }
  state.promptTokens += usage.promptTokens;
  state.completionTokens += usage.completionTokens;
  state.totalTokens += usage.totalTokens;
}

function recordFailure(err: VisionApiError, provider: AiProviderId = 'openrouter'): void {
  const state = providerHealthMap[provider];
  state.failedRequests += 1;
  state.lastFailureAt = new Date().toISOString();
  state.lastError = redactPotentialSecrets(err.message).slice(0, 240);
  if (err.code === 'CANCELLED') {
    state.cancelledRequests += 1;
    return;
  }
  state.consecutiveFailures += 1;
  if (err.code === 'RATE_LIMITED') {
    state.rateLimitHits += 1;
    const waitMs = Math.max(1000, Math.min(30_000, err.retryAfterMs ?? 5000));
    state.rateLimitedUntilMs = Date.now() + waitMs;
  } else if (err.code === 'TIMEOUT' || err.code === 'REQUEST_TIMEOUT') {
    state.timeoutHits += 1;
  }
}

export function redactPotentialSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, 'Bearer [redacted-token]')
    .replace(/\bnvapi-[A-Za-z0-9_-]{8,}\b/g, '[redacted-nvidia-key]')
    .replace(/\bsk-or-v1-[A-Za-z0-9_-]{8,}\b/g, '[redacted-openrouter-key]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[redacted-api-key]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted-google-key]')
    .replace(/\bghp_[A-Za-z0-9]{20,}\b/g, '[redacted-github-token]')
    .replace(/([?&](?:api_?key|key|token|access_token)=)[^&\s]+/gi, '$1[redacted]');
}

export function validateMultimodalAttachments(
  attachments?: VisionMediaAttachment[],
): { ok: true; parts: ContentPart[] } | { ok: false; error: string } {
  if (!attachments || attachments.length === 0) return { ok: true, parts: [] };
  const cfg = getCentralModelConfig();
  const allowedMimes = new Set(cfg.allowedImageMimeTypes);
  const parts: ContentPart[] = [];

  for (const att of attachments.slice(0, 6)) {
    const raw = (att.dataUrlOrUrl ?? '').trim();
    if (!raw) continue;

    if (att.kind === 'video_url') {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'https:') {
          return { ok: false, error: 'Only HTTPS video URLs are supported.' };
        }
        parts.push({ type: 'video_url', video_url: { url: parsed.toString() } });
      } catch {
        return { ok: false, error: 'Invalid video URL.' };
      }
      continue;
    }

    if (raw.startsWith('data:')) {
      const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(raw);
      if (!match) {
        return { ok: false, error: 'Invalid base64 image data URL format.' };
      }
      const mime = match[1].toLowerCase();
      if (!allowedMimes.has(mime)) {
        return {
          ok: false,
          error: `Unsupported image MIME type "${mime}". Allowed: ${cfg.allowedImageMimeTypes.join(', ')}.`,
        };
      }
      const approxBytes = Math.ceil((match[2].replace(/\s+/g, '').length * 3) / 4);
      if (approxBytes > cfg.maxImageBytes) {
        return {
          ok: false,
          error: `Image payload exceeds maximum allowed size (${Math.round(cfg.maxImageBytes / 1024 / 1024)} MB).`,
        };
      }
      parts.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${match[2].replace(/\s+/g, '')}` } });
    } else {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'https:') {
          return { ok: false, error: 'Only HTTPS image URLs or base64 data URLs are supported.' };
        }
        parts.push({ type: 'image_url', image_url: { url: parsed.toString() } });
      } catch {
        return { ok: false, error: 'Invalid image URL.' };
      }
    }
  }

  return { ok: true, parts };
}

function stripThinkBlocksIncremental(
  chunk: string,
  state: { inThink: boolean; carry: string },
): string {
  let buf = state.carry + chunk;
  state.carry = '';
  let out = '';

  while (buf.length > 0) {
    if (state.inThink) {
      const closeIdx = buf.indexOf('</think>');
      if (closeIdx === -1) {
        if (buf.length > 10) state.carry = buf.slice(-10);
        return out;
      }
      buf = buf.slice(closeIdx + 8);
      state.inThink = false;
    } else {
      const openIdx = buf.indexOf('<think>');
      if (openIdx === -1) {
        const partialIdx = buf.lastIndexOf('<');
        if (partialIdx !== -1 && '<think>'.startsWith(buf.slice(partialIdx))) {
          out += buf.slice(0, partialIdx);
          state.carry = buf.slice(partialIdx);
        } else {
          out += buf;
        }
        return out;
      }
      out += buf.slice(0, openIdx);
      buf = buf.slice(openIdx + 7);
      state.inThink = true;
    }
  }
  return out;
}

export function parseRetryAfterMs(
  header: string | null | undefined,
  resetHeader?: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (header && header.trim()) {
    const trimmed = header.trim();
    const asSeconds = Number(trimmed);
    if (Number.isFinite(asSeconds) && asSeconds >= 0) {
      return Math.min(30_000, Math.round(asSeconds * 1000));
    }
    const asDate = Date.parse(trimmed);
    if (Number.isFinite(asDate)) {
      return Math.max(0, Math.min(30_000, asDate - nowMs));
    }
  }
  if (resetHeader && resetHeader.trim()) {
    const raw = Number(resetHeader.trim());
    if (Number.isFinite(raw) && raw > 0) {
      // Epoch ms vs epoch seconds vs delta seconds
      const targetMs = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : nowMs + raw * 1000;
      return Math.max(0, Math.min(30_000, Math.round(targetMs - nowMs)));
    }
    const asDate = Date.parse(resetHeader.trim());
    if (Number.isFinite(asDate)) {
      return Math.max(0, Math.min(30_000, asDate - nowMs));
    }
  }
  return null;
}

export function computeRetryDelayMs(params: {
  attempt: number;
  retryAfterMs?: number | null;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio?: number;
  randomFn?: () => number;
}): number {
  const randomFn = params.randomFn ?? Math.random;
  const maxDelay = Math.max(100, params.maxDelayMs);
  const jitterRatio = params.jitterRatio ?? 0.25;
  const base =
    typeof params.retryAfterMs === 'number' && Number.isFinite(params.retryAfterMs) && params.retryAfterMs > 0
      ? params.retryAfterMs
      : params.baseDelayMs * Math.pow(2, Math.max(0, params.attempt));
  const cappedBase = Math.min(maxDelay, Math.max(0, base));
  const maxJitter = Math.max(1, Math.round(Math.min(1_000, cappedBase * jitterRatio)));
  const jitter = Math.floor(Math.max(0, Math.min(1, randomFn())) * maxJitter);
  return Math.min(maxDelay, cappedBase + jitter);
}

export function isNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name ?? '';
  const message = (err as { message?: string }).message ?? '';
  const code = (err as { code?: string; cause?: { code?: string } }).code ??
    (err as { cause?: { code?: string } }).cause?.code ?? '';
  if (name === 'AbortError') return false;
  if (
    /ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET/i.test(
      code,
    )
  ) {
    return true;
  }
  return /fetch failed|network error|failed to fetch|socket hang up|connection reset|getaddrinfo/i.test(
    message,
  );
}

export function classifyOpenRouterHttpError(params: {
  status: number;
  modelId: string;
  retryAfterMs?: number | null;
  detail?: string;
  provider?: AiProviderId;
}): VisionApiError {
  const provider: AiProviderId = params.provider ?? 'openrouter';
  const label = getProviderLabel(provider);
  const envVarName = provider === 'nvidia' ? 'NVIDIA_API_KEY' : 'OPENROUTER_API_KEY';
  const safeDetail = params.detail ? ` ${redactPotentialSecrets(params.detail).slice(0, 180)}` : '';
  switch (params.status) {
    case 429:
      return new VisionApiError(
        NEMOTRON_BUSY_MESSAGE,
        'RATE_LIMITED',
        429,
        params.retryAfterMs ?? null,
        true,
      );
    case 401:
      return new VisionApiError(
        `${label} authentication failed (HTTP 401). Verify your server-side ${envVarName}.`,
        'AUTH_FAILED',
        401,
        null,
        false,
      );
    case 402:
      return new VisionApiError(
        `${label} payment or credit limit required (HTTP 402) for ${params.modelId}. Check your ${label} account balance or plan.`,
        'PAYMENT_REQUIRED',
        402,
        null,
        false,
      );
    case 403:
      return new VisionApiError(
        `${label} denied access (HTTP 403) for ${params.modelId}. Check key permissions and account restrictions.`,
        'FORBIDDEN',
        403,
        null,
        false,
      );
    case 408:
      return new VisionApiError(
        `${label} request timed out (HTTP 408) waiting for ${params.modelId}. Retrying shortly.`,
        'REQUEST_TIMEOUT',
        408,
        params.retryAfterMs ?? null,
        true,
      );
    case 500:
      return new VisionApiError(
        `${label} encountered an internal server error (HTTP 500) for ${params.modelId}.${safeDetail}`,
        'SERVER_ERROR',
        500,
        params.retryAfterMs ?? null,
        true,
      );
    case 502:
      return new VisionApiError(
        `${label} bad gateway (HTTP 502) while reaching ${params.modelId}.${safeDetail}`,
        'BAD_GATEWAY',
        502,
        params.retryAfterMs ?? null,
        true,
      );
    case 503:
      return new VisionApiError(
        `${label} service is temporarily unavailable (HTTP 503) for ${params.modelId}.${safeDetail}`,
        'SERVICE_UNAVAILABLE',
        503,
        params.retryAfterMs ?? null,
        true,
      );
    default:
      return new VisionApiError(
        `${label} returned HTTP ${params.status} for ${params.modelId}.${safeDetail}`,
        'UPSTREAM_ERROR',
        params.status,
        params.retryAfterMs ?? null,
        params.status >= 500,
      );
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new VisionApiError('Request cancelled during retry backoff.', 'CANCELLED', 499));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new VisionApiError('Request cancelled during retry backoff.', 'CANCELLED', 499));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function estimateTokensFromText(text: string): number {
  return Math.max(0, Math.ceil(text.length / 4));
}

interface ParsedRoundResponse {
  text: string;
  toolCalls: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  usage: TokenUsageSnapshot;
  firstTokenMs: number;
}

async function executeSingleOpenRouterRound(params: {
  provider: AiProviderId;
  upstreamUrl: string;
  apiKey: string;
  modelId: string;
  messages: VisionChatMessage[];
  temperature: number;
  maxTokens?: number;
  tools?: OpenAiToolDefinition[];
  stream: boolean;
  ttftTimeoutMs: number;
  requestTimeoutMs: number;
  appName: string;
  siteUrl: string;
  fetchImpl: typeof fetch;
  onToken?: (delta: string) => void;
  signal?: AbortSignal;
  startAll: number;
}): Promise<ParsedRoundResponse> {
  const providerLabel = getProviderLabel(params.provider);
  const controller = new AbortController();
  let timedOut = false;
  let gotFirstToken = false;
  let gotStreamActivity = false;
  let firstTokenMs = 0;

  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const ttftTimer = params.stream
    ? setTimeout(() => {
        if (!gotFirstToken && !gotStreamActivity) {
          timedOut = true;
          controller.abort();
        }
      }, params.ttftTimeoutMs)
    : null;

  const totalTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, params.requestTimeoutMs);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.apiKey}`,
    'Content-Type': 'application/json',
    Accept: params.stream ? 'text/event-stream' : 'application/json',
  };
  if (params.provider === 'openrouter') {
    headers['X-Title'] = params.appName || 'VISION';
    if (params.siteUrl) {
      try {
        const u = new URL(params.siteUrl);
        if (u.protocol === 'https:' || u.protocol === 'http:') {
          headers['HTTP-Referer'] = u.toString();
        }
      } catch {
        // Ignore invalid site URL
      }
    }
  }

  const body: Record<string, unknown> = {
    model: params.modelId,
    stream: params.stream,
    temperature: params.temperature,
    messages: params.messages,
  };
  if (typeof params.maxTokens === 'number' && params.maxTokens > 0) {
    body.max_tokens = Math.round(params.maxTokens);
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = 'auto';
  }
  if (params.stream) {
    body.stream_options = { include_usage: true };
  }

  try {
    const res = await params.fetchImpl(params.upstreamUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const retryAfterMs =
        res.status === 429 || res.status === 503 || res.status === 408
          ? parseRetryAfterMs(
              res.headers.get('retry-after'),
              res.headers.get('x-ratelimit-reset'),
            )
          : null;
      let detail: string | undefined;
      if (res.status !== 401 && res.status !== 429) {
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          if (errJson?.error?.message) {
            detail = errJson.error.message;
          }
        } catch {
          // Ignore non-JSON error body
        }
      }
      throw classifyOpenRouterHttpError({
        status: res.status,
        modelId: params.modelId,
        retryAfterMs,
        detail,
        provider: params.provider,
      });
    }

    const usage: TokenUsageSnapshot = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    // Non-streaming JSON response
    if (!params.stream) {
      const payload = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | Array<{ text?: string }>;
            tool_calls?: Array<{
              id?: string;
              type?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        error?: { message?: string };
      };
      if (payload.error?.message) {
        throw new VisionApiError(payload.error.message, 'UPSTREAM_ERROR', 502, null, false);
      }
      const msg = payload.choices?.[0]?.message;
      let rawText = '';
      if (typeof msg?.content === 'string') rawText = msg.content;
      else if (Array.isArray(msg?.content)) {
        rawText = msg.content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
      }
      const thinkState = { inThink: false, carry: '' };
      const cleaned = stripThinkBlocksIncremental(rawText, thinkState) + (thinkState.inThink ? '' : thinkState.carry);
      const toolCalls = (msg?.tool_calls ?? [])
        .filter((tc) => typeof tc?.function?.name === 'string' && tc.function.name.trim())
        .map((tc, i) => ({
          id: tc.id || `call_${i}_${Date.now()}`,
          type: 'function' as const,
          function: {
            name: tc.function!.name!.trim(),
            arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : '{}',
          },
        }));

      if (payload.usage) {
        usage.promptTokens = Number(payload.usage.prompt_tokens ?? 0) || 0;
        usage.completionTokens = Number(payload.usage.completion_tokens ?? 0) || 0;
        usage.totalTokens = Number(payload.usage.total_tokens ?? usage.promptTokens + usage.completionTokens) || 0;
      } else {
        usage.promptTokens = estimateTokensFromText(JSON.stringify(params.messages));
        usage.completionTokens = estimateTokensFromText(cleaned);
        usage.totalTokens = usage.promptTokens + usage.completionTokens;
      }

      const elapsed = Number((performance.now() - params.startAll).toFixed(2));
      if (cleaned && params.onToken) params.onToken(cleaned);
      return { text: cleaned, toolCalls, usage, firstTokenMs: elapsed };
    }

    // Streaming SSE response
    if (!res.body) {
      throw new VisionApiError(`Empty streaming response body from ${providerLabel}.`, 'UPSTREAM_ERROR', 502, null, true);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let fullText = '';
    const thinkState = { inThink: false, carry: '' };
    const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const lines = sseBuffer.split(/\r?\n/);
      sseBuffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;

        let parsed: {
          choices?: Array<{
            delta?: {
              content?: string;
              reasoning?: string;
              reasoning_content?: string;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
            text?: string;
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          error?: { message?: string };
        };
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }
        if (parsed.error?.message) {
          throw new VisionApiError(parsed.error.message, 'UPSTREAM_ERROR', 502, null, false);
        }
        if (parsed.usage) {
          usage.promptTokens = Number(parsed.usage.prompt_tokens ?? 0) || 0;
          usage.completionTokens = Number(parsed.usage.completion_tokens ?? 0) || 0;
          usage.totalTokens = Number(parsed.usage.total_tokens ?? usage.promptTokens + usage.completionTokens) || 0;
        }

        const markStreamActivity = () => {
          if (!gotStreamActivity) {
            gotStreamActivity = true;
            if (ttftTimer) clearTimeout(ttftTimer);
          }
        };

        const delta = parsed.choices?.[0]?.delta;
        if (delta?.reasoning || delta?.reasoning_content) {
          markStreamActivity();
        }
        if (delta?.tool_calls && Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const existing = toolCallMap.get(idx) ?? {
              id: tc.id || `call_${idx}_${Date.now()}`,
              name: '',
              arguments: '',
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) existing.arguments += tc.function.arguments;
            toolCallMap.set(idx, existing);
          }
          markStreamActivity();
          if (!gotFirstToken) {
            gotFirstToken = true;
            firstTokenMs = Number((performance.now() - params.startAll).toFixed(2));
          }
        }

        const piece = delta?.content ?? parsed.choices?.[0]?.text ?? '';
        if (!piece) continue;
        // Disarm TTFT even while the model is streaming hidden <think>...</think> reasoning chunks.
        markStreamActivity();
        const clean = stripThinkBlocksIncremental(piece, thinkState);
        if (!clean) continue;

        if (!gotFirstToken) {
          gotFirstToken = true;
          if (ttftTimer) clearTimeout(ttftTimer);
          firstTokenMs = Number((performance.now() - params.startAll).toFixed(2));
        }
        fullText += clean;
        params.onToken?.(clean);
      }
    }

    if (thinkState.carry && !thinkState.inThink) {
      fullText += thinkState.carry;
      params.onToken?.(thinkState.carry);
    }

    const toolCalls = Array.from(toolCallMap.values())
      .filter((tc) => tc.name.trim().length > 0)
      .map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.name.trim(), arguments: tc.arguments || '{}' },
      }));

    if (usage.totalTokens === 0) {
      usage.promptTokens = estimateTokensFromText(JSON.stringify(params.messages));
      usage.completionTokens = estimateTokensFromText(fullText);
      usage.totalTokens = usage.promptTokens + usage.completionTokens;
    }

    if (firstTokenMs === 0) {
      firstTokenMs = Number((performance.now() - params.startAll).toFixed(2));
    }

    return { text: fullText, toolCalls, usage, firstTokenMs };
  } catch (err) {
    if (err instanceof VisionApiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      if (params.signal?.aborted && !timedOut) {
        throw new VisionApiError('Request cancelled by user.', 'CANCELLED', 499, null, false);
      }
      throw new VisionApiError(
        `Request timed out waiting for ${params.modelId}. VISION does not silently switch models — please retry.`,
        'TIMEOUT',
        504,
        null,
        true,
      );
    }
    if (isNetworkError(err)) {
      throw new VisionApiError(
        `Network error connecting to ${providerLabel} (${redactPotentialSecrets(err instanceof Error ? err.message : 'connection failed').slice(0, 120)}).`,
        'NETWORK_ERROR',
        0,
        null,
        true,
      );
    }
    throw new VisionApiError(
      redactPotentialSecrets(err instanceof Error ? err.message : `Upstream error calling ${providerLabel}.`).slice(0, 180),
      'UPSTREAM_ERROR',
      502,
      null,
      true,
    );
  } finally {
    if (ttftTimer) clearTimeout(ttftTimer);
    clearTimeout(totalTimer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

interface ProviderTarget {
  provider: AiProviderId;
  modelId: string;
  endpoint: string;
  apiKey: string;
}

const FAILOVER_ELIGIBLE_CODES = new Set<VisionApiError['code']>([
  'RATE_LIMITED',
  'REQUEST_TIMEOUT',
  'TIMEOUT',
  'SERVER_ERROR',
  'BAD_GATEWAY',
  'SERVICE_UNAVAILABLE',
  'NETWORK_ERROR',
  'MISSING_API_KEY',
]);

function resolveOrderedProviderTargets(params: UnifiedCallParams): {
  targets: ProviderTarget[];
  primary: ProviderTarget;
} {
  const cfg = getCentralModelConfig();
  const policy = getProviderRoutingPolicy();

  const openrouterKey = (params.apiKey ?? '').trim();
  const nvidiaKey = (params.nvidiaApiKey ?? '').trim();

  let nvidiaModelId = policy.nvidiaModelId || NVIDIA_DIRECT_DEFAULT_MODEL_ID;
  if (typeof params.nvidiaModelId === 'string' && params.nvidiaModelId.trim()) {
    const validated = validateNvidiaModelId(params.nvidiaModelId);
    if (!validated.ok) {
      throw new VisionApiError(validated.error, 'MODEL_POLICY_VIOLATION', 400);
    }
    nvidiaModelId = validated.modelId;
  }

  let openrouterModelId = policy.openrouterModelId || cfg.modelId;
  if (typeof params.openrouterModelId === 'string' && params.openrouterModelId.trim()) {
    const validated = validateOpenRouterModelId(params.openrouterModelId);
    if (!validated.ok) {
      throw new VisionApiError(validated.error, 'MODEL_POLICY_VIOLATION', 400);
    }
    openrouterModelId = validated.modelId;
  }

  const allTargets: Record<AiProviderId, ProviderTarget> = {
    openrouter: {
      provider: 'openrouter',
      modelId: openrouterModelId,
      endpoint: params.upstreamUrl ?? cfg.endpoint ?? VISION_OPENROUTER_CHAT_ENDPOINT,
      apiKey: openrouterKey,
    },
    nvidia: {
      provider: 'nvidia',
      modelId: nvidiaModelId,
      endpoint: params.nvidiaUpstreamUrl ?? NVIDIA_DIRECT_CHAT_ENDPOINT,
      apiKey: nvidiaKey,
    },
  };

  const primaryId: AiProviderId = params.preferredProvider ?? policy.primaryProvider;
  const primary = allTargets[primaryId];

  const explicitBackup = params.backupProvider !== undefined ? params.backupProvider : policy.backupProvider;
  const backupId: AiProviderId | null =
    explicitBackup && explicitBackup !== primaryId ? explicitBackup : null;

  const isEnabled = (id: AiProviderId): boolean =>
    id === 'openrouter' ? policy.openrouterEnabled : policy.nvidiaEnabled;

  const allowFailover = params.allowFailover !== false && (params.backupProvider !== undefined || policy.autoFailoverEnabled);

  const targets: ProviderTarget[] = [];
  if (isEnabled(primaryId) || primary.apiKey) {
    targets.push(primary);
  }
  if (backupId && allowFailover && isEnabled(backupId) && allTargets[backupId].apiKey) {
    targets.push(allTargets[backupId]);
  }
  if (targets.length === 0) {
    targets.push(primary);
  }

  return { targets, primary };
}

/**
 * Single entry point for ALL VISION LLM requests across all specialist brains.
 * Supports OpenRouter (default primary) and NVIDIA Direct (optional backup/primary)
 * with explicit, non-silent failover and full conversation context preservation.
 */
export async function callVisionUnifiedModel(
  params: UnifiedCallParams,
): Promise<UnifiedCallResult> {
  const startAll = performance.now();
  const cfg = getCentralModelConfig();
  const attempts: UnifiedCallResult['attempts'] = [];
  const toolResults: VisionToolExecutionResult[] = [];
  const totalUsage: TokenUsageSnapshot = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const { targets, primary } = resolveOrderedProviderTargets(params);
  providerHealthMap[primary.provider].totalRequests += 1;

  // Validate multimodal attachments early
  const validatedMedia = validateMultimodalAttachments(params.attachments);
  if (!validatedMedia.ok) {
    const err = new VisionApiError(validatedMedia.error, 'INVALID_MEDIA', 400);
    recordFailure(err, primary.provider);
    throw err;
  }

  // Privacy guard: never send confidential/secret payloads to free hosted endpoints without explicit approval
  const secretScan = scanForForbiddenSecrets(params.message);
  if ((params.isPrivate || secretScan.blocked) && !params.privateApproved) {
    logAuditEvent({
      level: 'warn',
      category: 'safety',
      message: `Blocked hosted call for ${params.brainId}: ${secretScan.blocked ? secretScan.reasons[0] : 'private payload'}.`,
      meta: { brain: params.brainId, provider: primary.provider, model: primary.modelId },
    });
    const msg = secretScan.blocked
      ? 'Security guard: this message appears to contain a sensitive credential or secret. It was blocked from being sent to the hosted AI endpoint.'
      : 'Privacy protection: this request contains private information and cannot be sent to the hosted AI endpoint without your explicit approval.';
    params.onToken?.(msg);
    const totalMs = Number((performance.now() - startAll).toFixed(2));
    return {
      content: msg,
      model: primary.modelId,
      provider: primary.provider,
      brain: params.brainId,
      firstTokenMs: totalMs,
      totalMs,
      cacheHit: false,
      cacheSource: 'none',
      fallbackUsed: false,
      privacyBlocked: true,
      usage: totalUsage,
      attempts,
      toolResults,
    };
  }

  // Response cache (only for public single-turn text calls without media or tools)
  const hasMedia = validatedMedia.parts.length > 0;
  const cacheable =
    params.useCache !== false &&
    !params.isPrivate &&
    !hasMedia &&
    !params.enableTools &&
    (!params.history || params.history.length === 0) &&
    cfg.cacheTtlMs > 0;

  const buildProviderCacheKey = (target: ProviderTarget): string =>
    buildCacheKey({
      message: params.message,
      task:
        target.provider === 'openrouter'
          ? `${target.modelId}:${params.task}`
          : `${target.provider}:${target.modelId}:${params.task}`,
      brain: params.brainId,
      systemPrompt: params.systemPrompt,
    });

  if (cacheable) {
    const cacheKey = buildProviderCacheKey(primary);
    const hit = getCachedResponse(cacheKey);
    if (hit && hit.model === primary.modelId) {
      providerHealthMap[primary.provider].cacheHits += 1;
      params.onToken?.(hit.content);
      const totalMs = Number((performance.now() - startAll).toFixed(2));
      return {
        content: hit.content,
        model: hit.model,
        provider: primary.provider,
        brain: params.brainId,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: true,
        cacheSource: hit.source,
        fallbackUsed: false,
        usage: totalUsage,
        attempts: [{ provider: primary.provider, model: primary.modelId, status: `cache:${hit.source}`, durationMs: totalMs, attempt: 0 }],
        toolResults,
      };
    }
  }

  const configuredTargets = targets.filter((t) => Boolean(t.apiKey));
  if (configuredTargets.length === 0) {
    const envVar = primary.provider === 'nvidia' ? 'NVIDIA_API_KEY' : 'OPENROUTER_API_KEY';
    const label = getProviderLabel(primary.provider);
    const err = new VisionApiError(
      `${label} API key is not configured on the server. Set ${envVar} or save it securely in Settings → Connections & Security → AI Providers.`,
      'MISSING_API_KEY',
      401,
    );
    recordFailure(err, primary.provider);
    throw err;
  }

  const priority: VisionRequestPriority = params.priority ?? (params.stream !== false ? 'high' : 'normal');
  const shouldDedup =
    params.deduplicate !== false &&
    params.stream === false &&
    !hasMedia &&
    !params.enableTools &&
    !params.onToken;

  const dedupKey = shouldDedup
    ? crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            provider: primary.provider,
            modelId: primary.modelId,
            backup: targets[1]?.provider ?? null,
            brainId: params.brainId,
            task: params.task,
            systemPrompt: params.systemPrompt,
            message: params.message,
            history: params.history ?? [],
            temperature: params.temperature ?? 0.4,
            maxTokens: params.maxTokens ?? null,
          }),
        )
        .digest('hex')
    : null;

  if (dedupKey) {
    const existingPromise = inFlightDedup.get(dedupKey);
    if (existingPromise) {
      const shared = await existingPromise;
      return { ...shared, deduplicated: true };
    }
  }

  const executeQueued = async (): Promise<UnifiedCallResult> => {
    const releaseSlot = await acquireSlot(params.signal, {
      priority,
      requestId: params.requestId,
      brainId: params.brainId,
    });
    try {
      const userContent: string | ContentPart[] = hasMedia
        ? [{ type: 'text', text: params.message }, ...validatedMedia.parts]
        : params.message;

      const cleanHistory = sanitizeConversationHistory(params.history ?? []).slice(-6);
      const baseMessages: VisionChatMessage[] = [
        { role: 'system', content: params.systemPrompt },
        ...cleanHistory.map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: userContent },
      ];

      const tools = params.enableTools
        ? (params.customTools ?? getToolsForBrain(params.brainId))
        : undefined;

      const doFetch = params.fetchImpl ?? fetch;
      const maxRetries = Math.max(0, Math.min(5, params.maxRetries ?? cfg.maxRetries));
      const retryBaseDelayMs = Math.max(50, Math.min(10_000, params.retryBaseDelayMs ?? cfg.retryBaseDelayMs));
      const maxRetryDelayMs = Math.max(retryBaseDelayMs, Math.min(30_000, params.maxRetryDelayMs ?? cfg.maxRetryDelayMs));
      const ttftTimeoutMs = Math.max(500, Math.min(60_000, params.ttftTimeoutMs ?? cfg.ttftTimeoutMs));
      const requestTimeoutMs = Math.max(1000, Math.min(120_000, params.requestTimeoutMs ?? cfg.requestTimeoutMs));
      const temperature =
        typeof params.temperature === 'number' && Number.isFinite(params.temperature)
          ? Math.max(0, Math.min(2, params.temperature))
          : 0.4;
      const maxToolRounds = tools && tools.length > 0 ? cfg.maxToolRounds : 0;

      let lastProviderErr: VisionApiError | null = null;
      let failoverFrom: UnifiedCallResult['failoverFrom'] = null;

      // If primary has no API key configured but a backup target IS configured, announce failover explicitly.
      if (!primary.apiKey && targets.length > 1 && configuredTargets.length > 0) {
        const nextTarget = configuredTargets[0];
        const reason = `${getProviderLabel(primary.provider)} API key is not configured.`;
        failoverFrom = { provider: primary.provider, model: primary.modelId, reason };
        params.onFailover?.({
          fromProvider: primary.provider,
          fromModel: primary.modelId,
          toProvider: nextTarget.provider,
          toModel: nextTarget.modelId,
          reason,
          httpStatus: 401,
          code: 'MISSING_API_KEY',
        });
      }

      for (let tIdx = 0; tIdx < configuredTargets.length; tIdx += 1) {
        const target = configuredTargets[tIdx];
        const pState = providerHealthMap[target.provider];
        if (tIdx > 0) {
          pState.totalRequests += 1;
        }

        // Preserve FULL conversation context cleanly on each provider target
        const messages: VisionChatMessage[] = baseMessages.map((m) => ({ ...m }));
        let finalText = '';
        let firstTokenMs = 0;
        let emittedTokens = 0;
        const providerToolResults: VisionToolExecutionResult[] = [];
        const providerUsage: TokenUsageSnapshot = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

        const trackedOnToken = params.onToken
          ? (delta: string) => {
              if (delta) emittedTokens += delta.length;
              params.onToken?.(delta);
            }
          : undefined;

        try {
          for (let round = 0; round <= maxToolRounds; round += 1) {
            let roundRes: ParsedRoundResponse | null = null;
            let lastErr: VisionApiError | null = null;

            for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
              const attemptStart = performance.now();
              try {
                roundRes = await executeSingleOpenRouterRound({
                  provider: target.provider,
                  upstreamUrl: target.endpoint,
                  apiKey: target.apiKey,
                  modelId: target.modelId,
                  messages,
                  temperature,
                  maxTokens: params.maxTokens,
                  tools: tools && tools.length > 0 ? tools : undefined,
                  stream: params.stream !== false,
                  ttftTimeoutMs,
                  requestTimeoutMs,
                  appName: cfg.appName,
                  siteUrl: cfg.siteUrl,
                  fetchImpl: doFetch,
                  onToken: trackedOnToken,
                  signal: params.signal,
                  startAll,
                });
                attempts.push({
                  provider: target.provider,
                  model: target.modelId,
                  status: 'ok',
                  durationMs: Number((performance.now() - attemptStart).toFixed(2)),
                  attempt,
                });
                break;
              } catch (err) {
                const label = getProviderLabel(target.provider);
                const visionErr = err instanceof VisionApiError
                  ? err
                  : isNetworkError(err)
                    ? new VisionApiError(
                        `Network error connecting to ${label}.`,
                        'NETWORK_ERROR',
                        0,
                        null,
                        true,
                      )
                    : new VisionApiError(
                        redactPotentialSecrets(err instanceof Error ? err.message : 'Unknown error').slice(0, 180),
                        'UPSTREAM_ERROR',
                        502,
                        null,
                        false,
                      );
                lastErr = visionErr;
                attempts.push({
                  provider: target.provider,
                  model: target.modelId,
                  status: visionErr.code.toLowerCase(),
                  durationMs: Number((performance.now() - attemptStart).toFixed(2)),
                  attempt,
                });

                const canRetry =
                  visionErr.retryable &&
                  attempt < maxRetries &&
                  visionErr.code !== 'CANCELLED' &&
                  emittedTokens === 0 &&
                  !params.signal?.aborted;

                if (!canRetry) {
                  const isNemotron = target.modelId.toLowerCase().includes('nemotron');
                  const finalErr =
                    visionErr.code === 'RATE_LIMITED' && attempt >= maxRetries && maxRetries > 0
                      ? new VisionApiError(
                          isNemotron
                            ? NEMOTRON_BUSY_EXHAUSTED_MESSAGE
                            : `${label} (${target.modelId}) is temporarily rate-limited. Please retry in a moment.`,
                          'RATE_LIMITED',
                          429,
                          visionErr.retryAfterMs,
                          true,
                        )
                      : visionErr;
                  recordFailure(finalErr, target.provider);
                  throw finalErr;
                }

                pState.retryCount += 1;
                if (visionErr.code === 'RATE_LIMITED') {
                  pState.rateLimitHits += 1;
                }
                const delay = computeRetryDelayMs({
                  attempt,
                  retryAfterMs: visionErr.retryAfterMs,
                  baseDelayMs: retryBaseDelayMs,
                  maxDelayMs: maxRetryDelayMs,
                });
                if (visionErr.code === 'RATE_LIMITED') {
                  pState.rateLimitedUntilMs = Date.now() + delay;
                }
                const retryMessage =
                  visionErr.code === 'RATE_LIMITED'
                    ? NEMOTRON_BUSY_MESSAGE
                    : visionErr.message;
                logAuditEvent({
                  level: 'warn',
                  category: 'stream',
                  message: `Transient failure on ${label}/${target.modelId} (${visionErr.code}, HTTP ${visionErr.httpStatus}); retrying (${attempt + 1}/${maxRetries}) in ${delay}ms.`,
                  meta: {
                    brain: params.brainId,
                    provider: target.provider,
                    round,
                    attempt: attempt + 1,
                    maxRetries,
                    httpStatus: visionErr.httpStatus,
                    delayMs: delay,
                    retryAfterMs: visionErr.retryAfterMs,
                  },
                });
                params.onRetry?.({
                  attempt: attempt + 1,
                  maxRetries,
                  delayMs: delay,
                  httpStatus: visionErr.httpStatus,
                  code: visionErr.code,
                  message: retryMessage,
                  retryAfterMs: visionErr.retryAfterMs,
                  model: target.modelId,
                  provider: target.provider,
                });
                await sleepWithAbort(delay, params.signal);
              }
            }

            if (!roundRes) {
              throw lastErr ?? new VisionApiError('Request failed with no response.', 'UPSTREAM_ERROR', 502);
            }

            providerUsage.promptTokens += roundRes.usage.promptTokens;
            providerUsage.completionTokens += roundRes.usage.completionTokens;
            providerUsage.totalTokens += roundRes.usage.totalTokens;
            if (firstTokenMs === 0) firstTokenMs = roundRes.firstTokenMs;
            if (roundRes.text) finalText += roundRes.text;

            if (!roundRes.toolCalls.length || round >= maxToolRounds) {
              break;
            }

            messages.push({
              role: 'assistant',
              content: roundRes.text || null,
              tool_calls: roundRes.toolCalls,
            });

            for (const tc of roundRes.toolCalls) {
              const execResult = await executeVisionTool({
                name: tc.function.name,
                argsRaw: tc.function.arguments,
                userId: params.userId ?? 'local_workspace',
                brainId: params.brainId,
                userConfirmed: params.userConfirmedTools,
              });
              pState.toolCallsExecuted += 1;
              providerToolResults.push(execResult);
              params.onToolEvent?.(execResult);

              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                name: tc.function.name,
                content: JSON.stringify(execResult),
              });
            }
          }

          const sanitizedText = redactPotentialSecrets(finalText);
          if (!sanitizedText.trim() && providerToolResults.length === 0) {
            const err = new VisionApiError(
              `No response tokens were returned by ${getProviderLabel(target.provider)} (${target.modelId}). Please try again.`,
              'UPSTREAM_ERROR',
              502,
            );
            recordFailure(err, target.provider);
            throw err;
          }

          const totalMs = Number((performance.now() - startAll).toFixed(2));
          totalUsage.promptTokens += providerUsage.promptTokens;
          totalUsage.completionTokens += providerUsage.completionTokens;
          totalUsage.totalTokens += providerUsage.totalTokens;
          toolResults.push(...providerToolResults);
          recordSuccess(totalMs, providerUsage, target.provider);

          if (cacheable && sanitizedText.trim()) {
            setCachedResponse({
              cacheKey: buildProviderCacheKey(target),
              task:
                target.provider === 'openrouter'
                  ? `${target.modelId}:${params.task}`
                  : `${target.provider}:${target.modelId}:${params.task}`,
              brain: params.brainId,
              model: target.modelId,
              content: sanitizedText,
              ttlMs: cfg.cacheTtlMs,
            });
          }

          return {
            content: sanitizedText,
            model: target.modelId,
            provider: target.provider,
            brain: params.brainId,
            firstTokenMs: firstTokenMs || totalMs,
            totalMs,
            cacheHit: false,
            cacheSource: 'none',
            fallbackUsed: failoverFrom !== null,
            failoverFrom,
            usage: totalUsage,
            attempts,
            toolResults,
          };
        } catch (err) {
          const visionErr = err instanceof VisionApiError
            ? err
            : new VisionApiError(
                redactPotentialSecrets(err instanceof Error ? err.message : 'Unknown error').slice(0, 180),
                'UPSTREAM_ERROR',
                502,
              );
          lastProviderErr = visionErr;

          const hasBackup = tIdx + 1 < configuredTargets.length;
          const canFailover =
            hasBackup &&
            FAILOVER_ELIGIBLE_CODES.has(visionErr.code) &&
            emittedTokens === 0 &&
            providerToolResults.length === 0 &&
            !params.signal?.aborted;

          if (!canFailover) {
            throw visionErr;
          }

          const nextTarget = configuredTargets[tIdx + 1];
          const reason = `${getProviderLabel(target.provider)} unavailable (${visionErr.code}${visionErr.httpStatus ? ` · HTTP ${visionErr.httpStatus}` : ''}). Switching to ${getProviderLabel(nextTarget.provider)}.`;
          failoverFrom = {
            provider: target.provider,
            model: target.modelId,
            reason,
          };
          logAuditEvent({
            level: 'warn',
            category: 'stream',
            message: `Failover: ${target.provider}/${target.modelId} -> ${nextTarget.provider}/${nextTarget.modelId} (${visionErr.code}, HTTP ${visionErr.httpStatus}).`,
            meta: {
              brain: params.brainId,
              fromProvider: target.provider,
              toProvider: nextTarget.provider,
              code: visionErr.code,
              httpStatus: visionErr.httpStatus,
            },
          });
          params.onFailover?.({
            fromProvider: target.provider,
            fromModel: target.modelId,
            toProvider: nextTarget.provider,
            toModel: nextTarget.modelId,
            reason,
            httpStatus: visionErr.httpStatus,
            code: visionErr.code,
          });
        }
      }

      throw lastProviderErr ?? new VisionApiError('All configured providers failed.', 'UPSTREAM_ERROR', 502);
    } finally {
      releaseSlot();
    }
  };

  if (dedupKey) {
    const promise = executeQueued().finally(() => {
      inFlightDedup.delete(dedupKey);
    });
    inFlightDedup.set(dedupKey, promise);
    return promise;
  }
  return executeQueued();
}

export function getCachedNvidiaModels(): string[] {
  return [...cachedNvidiaModels];
}

/**
 * Fetches available models from NVIDIA Direct (`https://integrate.api.nvidia.com/v1/models`).
 * Prioritizes Nemotron / VL models while keeping the full list safe and deduplicated.
 */
export async function listNvidiaDirectModels(
  apiKey: string,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; models: string[]; latencyMs: number } | { ok: false; error: string; httpStatus: number; latencyMs: number }> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, error: 'NVIDIA API key is not configured.', httpStatus: 401, latencyMs: 0 };
  }
  const doFetch = fetchImpl ?? fetch;
  const started = performance.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await doFetch(NVIDIA_DIRECT_MODELS_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Number((performance.now() - started).toFixed(1));
    if (!res.ok) {
      return {
        ok: false,
        error:
          res.status === 401
            ? 'NVIDIA Direct authentication failed (HTTP 401). Check your NVIDIA_API_KEY.'
            : `NVIDIA Direct models endpoint returned HTTP ${res.status}.`,
        httpStatus: res.status,
        latencyMs,
      };
    }
    const payload = (await res.json()) as { data?: Array<{ id?: string }> };
    const rawIds = (payload.data ?? [])
      .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
      .filter((id) => id.length > 0 && !isAutoRouterModel(id));
    const unique = Array.from(new Set(rawIds));
    unique.sort((a, b) => {
      const aScore = (a.includes('nemotron-3.5-super-vl') ? 0 : a.includes('nemotron') ? 1 : 2);
      const bScore = (b.includes('nemotron-3.5-super-vl') ? 0 : b.includes('nemotron') ? 1 : 2);
      if (aScore !== bScore) return aScore - bScore;
      return a.localeCompare(b);
    });
    if (!unique.includes(NVIDIA_DIRECT_DEFAULT_MODEL_ID)) {
      unique.unshift(NVIDIA_DIRECT_DEFAULT_MODEL_ID);
    }
    cachedNvidiaModels = unique;
    return { ok: true, models: cachedNvidiaModels, latencyMs };
  } catch (err) {
    const latencyMs = Number((performance.now() - started).toFixed(1));
    return {
      ok: false,
      error: redactPotentialSecrets(err instanceof Error ? err.message : 'Unable to reach NVIDIA Direct API.'),
      httpStatus: 0,
      latencyMs,
    };
  }
}

/**
 * Tests NVIDIA Direct authentication and checks whether the selected model is listed.
 * Records latency & health state without exposing any API key material.
 */
export async function testNvidiaDirectConnection(
  apiKey: string,
  modelId?: string,
  fetchImpl?: typeof fetch,
): Promise<{
  ok: boolean;
  provider: 'nvidia';
  modelId: string;
  modelAvailable: boolean;
  latencyMs: number;
  models: string[];
  error?: string;
  httpStatus?: number;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  const targetModel = (modelId ?? getProviderRoutingPolicy().nvidiaModelId ?? NVIDIA_DIRECT_DEFAULT_MODEL_ID).trim();
  const listed = await listNvidiaDirectModels(apiKey, fetchImpl);
  const state = providerHealthMap.nvidia;
  state.lastModelCheckAt = checkedAt;

  if (!listed.ok) {
    state.modelVerifiedAvailable = false;
    state.lastFailureAt = checkedAt;
    state.lastError = redactPotentialSecrets(listed.error).slice(0, 240);
    return {
      ok: false,
      provider: 'nvidia',
      modelId: targetModel,
      modelAvailable: false,
      latencyMs: listed.latencyMs,
      models: cachedNvidiaModels,
      error: listed.error,
      httpStatus: listed.httpStatus,
      checkedAt,
    };
  }

  const modelAvailable = listed.models.includes(targetModel);
  state.modelVerifiedAvailable = modelAvailable;
  state.lastSuccessAt = checkedAt;
  state.lastError = null;
  state.consecutiveFailures = 0;
  state.ewmaLatencyMs = state.ewmaLatencyMs === 0 ? listed.latencyMs : state.ewmaLatencyMs * 0.7 + listed.latencyMs * 0.3;

  return {
    ok: true,
    provider: 'nvidia',
    modelId: targetModel,
    modelAvailable,
    latencyMs: listed.latencyMs,
    models: listed.models,
    checkedAt,
  };
}

/**
 * Verifies whether `nvidia/nemotron-3.5-super-vl:free` is listed on OpenRouter's live catalog.
 * Read-only health probe — NEVER switches models.
 */
export async function checkCentralModelAvailability(fetchImpl?: typeof fetch): Promise<{
  ok: boolean;
  modelId: string;
  available: boolean;
  contextLength: number | null;
  pricing: { prompt: string; completion: string } | null;
  message: string;
  checkedAt: string;
}> {
  const cfg = getCentralModelConfig();
  const checkedAt = new Date().toISOString();
  const doFetch = fetchImpl ?? fetch;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await doFetch(cfg.modelsEndpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      healthState.modelVerifiedAvailable = false;
      healthState.lastModelCheckAt = checkedAt;
      return {
        ok: false,
        modelId: cfg.modelId,
        available: false,
        contextLength: null,
        pricing: null,
        message: `OpenRouter models endpoint returned HTTP ${res.status}.`,
        checkedAt,
      };
    }

    const data = (await res.json()) as {
      data?: Array<{
        id?: string;
        context_length?: number;
        pricing?: { prompt?: string; completion?: string };
      }>;
    };
    const match = (data.data ?? []).find((m) => m.id === cfg.modelId);
    const available = Boolean(match);
    healthState.modelVerifiedAvailable = available;
    healthState.lastModelCheckAt = checkedAt;

    return {
      ok: true,
      modelId: cfg.modelId,
      available,
      contextLength: typeof match?.context_length === 'number' ? match.context_length : null,
      pricing: match?.pricing
        ? {
            prompt: String(match.pricing.prompt ?? '0'),
            completion: String(match.pricing.completion ?? '0'),
          }
        : null,
      message: available
        ? `${cfg.modelId} is listed and active on OpenRouter.`
        : `${cfg.modelId} was not found in OpenRouter's current catalog. VISION will not silently switch models.`,
      checkedAt,
    };
  } catch (err) {
    healthState.lastModelCheckAt = checkedAt;
    return {
      ok: false,
      modelId: cfg.modelId,
      available: false,
      contextLength: null,
      pricing: null,
      message: err instanceof Error ? err.message : 'Unable to reach OpenRouter models catalog.',
      checkedAt,
    };
  }
}

export interface OpenRouterCatalogModel {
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

const OPENROUTER_CATALOG_TTL_MS = 10 * 60 * 1000;
let cachedOpenRouterCatalog: { models: OpenRouterCatalogModel[]; fetchedAtMs: number; fetchedAt: string } | null = null;

export function getCachedOpenRouterCatalogCount(): number {
  return cachedOpenRouterCatalog?.models.length ?? 0;
}

/**
 * Fetches the full live OpenRouter catalog (all 600+ models) from
 * `https://openrouter.ai/api/v1/models` with a 10-minute in-memory cache.
 */
export async function listOpenRouterCatalogModels(
  fetchImpl?: typeof fetch,
  forceRefresh = false,
): Promise<
  | { ok: true; models: OpenRouterCatalogModel[]; total: number; fetchedAt: string; cached: boolean }
  | { ok: false; error: string; models: OpenRouterCatalogModel[]; total: number; fetchedAt: string | null }
> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedOpenRouterCatalog &&
    now - cachedOpenRouterCatalog.fetchedAtMs < OPENROUTER_CATALOG_TTL_MS
  ) {
    return {
      ok: true,
      models: cachedOpenRouterCatalog.models,
      total: cachedOpenRouterCatalog.models.length,
      fetchedAt: cachedOpenRouterCatalog.fetchedAt,
      cached: true,
    };
  }

  const doFetch = fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await doFetch(VISION_OPENROUTER_MODELS_ENDPOINT, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        ok: false,
        error: `OpenRouter models endpoint returned HTTP ${res.status}.`,
        models: cachedOpenRouterCatalog?.models ?? [],
        total: cachedOpenRouterCatalog?.models.length ?? 0,
        fetchedAt: cachedOpenRouterCatalog?.fetchedAt ?? null,
      };
    }

    const payload = (await res.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        description?: string;
        context_length?: number;
        architecture?: { modality?: string; input_modalities?: string[] };
        pricing?: { prompt?: string; completion?: string };
      }>;
    };

    const parsed: OpenRouterCatalogModel[] = [];
    const seen = new Set<string>();
    for (const raw of payload.data ?? []) {
      const id = typeof raw?.id === 'string' ? raw.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const promptNum = Number(raw.pricing?.prompt);
      const completionNum = Number(raw.pricing?.completion);
      const promptPricePerMillion = Number.isFinite(promptNum) && promptNum >= 0 ? Number((promptNum * 1_000_000).toFixed(4)) : null;
      const completionPricePerMillion = Number.isFinite(completionNum) && completionNum >= 0 ? Number((completionNum * 1_000_000).toFixed(4)) : null;
      const isFree =
        id.endsWith(':free') ||
        id === 'openrouter/free' ||
        ((promptPricePerMillion === 0 || promptPricePerMillion === null) &&
          (completionPricePerMillion === 0 || completionPricePerMillion === null) &&
          raw.pricing?.prompt === '0' &&
          raw.pricing?.completion === '0');

      const modality = typeof raw.architecture?.modality === 'string' ? raw.architecture.modality : 'text->text';
      const inputMods = Array.isArray(raw.architecture?.input_modalities) ? raw.architecture.input_modalities : [];
      const supportsVision =
        modality.toLowerCase().includes('image') ||
        inputMods.some((m) => typeof m === 'string' && m.toLowerCase().includes('image')) ||
        /(?:-vl\b|vision|omni|gemini|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|pixtral|llava|qwen.*vl)/i.test(id);

      const slashIdx = id.indexOf('/');
      const provider = slashIdx > 0 ? id.slice(0, slashIdx) : 'other';

      parsed.push({
        id,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
        provider,
        contextLength: typeof raw.context_length === 'number' && Number.isFinite(raw.context_length) ? raw.context_length : null,
        promptPricePerMillion,
        completionPricePerMillion,
        isFree,
        supportsVision,
        modality,
        description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 220) : '',
      });
    }

    parsed.sort((a, b) => {
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      const aNem = a.id.includes('nemotron') ? 0 : 1;
      const bNem = b.id.includes('nemotron') ? 0 : 1;
      if (aNem !== bNem) return aNem - bNem;
      return a.id.localeCompare(b.id);
    });

    const fetchedAt = new Date().toISOString();
    cachedOpenRouterCatalog = { models: parsed, fetchedAtMs: now, fetchedAt };
    return { ok: true, models: parsed, total: parsed.length, fetchedAt, cached: false };
  } catch (err) {
    return {
      ok: false,
      error: redactPotentialSecrets(err instanceof Error ? err.message : 'Unable to fetch OpenRouter catalog.'),
      models: cachedOpenRouterCatalog?.models ?? [],
      total: cachedOpenRouterCatalog?.models.length ?? 0,
      fetchedAt: cachedOpenRouterCatalog?.fetchedAt ?? null,
    };
  }
}

