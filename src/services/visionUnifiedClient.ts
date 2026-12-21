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

import {
  getCentralModelConfig,
  isAutoRouterModel,
  VISION_CENTRAL_MODEL_ID,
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

export interface UnifiedCallParams {
  brainId: string;
  brainName?: string;
  task: string;
  systemPrompt: string;
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: VisionMediaAttachment[];
  apiKey?: string;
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
  ttftTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  onToken?: (delta: string) => void;
  onToolEvent?: (event: VisionToolExecutionResult) => void;
  signal?: AbortSignal;
}

export interface UnifiedCallResult {
  content: string;
  model: string;
  provider: 'openrouter';
  brain: string;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  fallbackUsed: false;
  rateLimited?: boolean;
  retryAfterMs?: number | null;
  privacyBlocked?: boolean;
  usage: TokenUsageSnapshot;
  attempts: Array<{ model: string; status: string; durationMs: number; attempt: number }>;
  toolResults: VisionToolExecutionResult[];
}

export class VisionApiError extends Error {
  readonly code:
    | 'MISSING_API_KEY'
    | 'RATE_LIMITED'
    | 'TIMEOUT'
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

// --- Central Health & Token Usage Telemetry ---
const healthState = {
  consecutiveFailures: 0,
  ewmaLatencyMs: 0,
  lastSuccessAt: null as string | null,
  lastFailureAt: null as string | null,
  lastError: null as string | null,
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
  modelVerifiedAvailable: null as boolean | null,
  lastModelCheckAt: null as string | null,
};

// --- Bounded FIFO Request Queue ---
let activeCount = 0;
interface QueuedJob {
  run: () => void;
  cancel: (err: Error) => void;
}
const requestQueue: QueuedJob[] = [];

function acquireSlot(signal?: AbortSignal): Promise<() => void> {
  const cfg = getCentralModelConfig();
  if (signal?.aborted) {
    return Promise.reject(new VisionApiError('Request cancelled before dispatch.', 'CANCELLED', 499));
  }

  return new Promise((resolve, reject) => {
    const release = () => {
      activeCount = Math.max(0, activeCount - 1);
      const next = requestQueue.shift();
      if (next) next.run();
    };

    const start = () => {
      if (signal?.aborted) {
        reject(new VisionApiError('Request cancelled while queued.', 'CANCELLED', 499));
        const next = requestQueue.shift();
        if (next) next.run();
        return;
      }
      activeCount += 1;
      resolve(release);
    };

    if (activeCount < cfg.maxConcurrentRequests) {
      start();
      return;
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
      if (idx !== -1) requestQueue.splice(idx, 1);
      reject(new VisionApiError('Request cancelled while waiting in queue.', 'CANCELLED', 499));
    };

    const job: QueuedJob = {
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
    requestQueue.push(job);
  });
}

export function getApiHealthSnapshot(apiKeyConfigured = true): ApiHealthSnapshot {
  const cfg = getCentralModelConfig();
  const now = Date.now();
  let status: ApiHealthSnapshot['status'] = 'healthy';
  if (!apiKeyConfigured) {
    status = 'unconfigured';
  } else if (healthState.rateLimitedUntilMs > now) {
    status = 'rate_limited';
  } else if (healthState.consecutiveFailures >= 3) {
    status = 'unavailable';
  } else if (healthState.consecutiveFailures >= 1) {
    status = 'degraded';
  }

  return {
    status,
    modelId: cfg.modelId,
    endpoint: cfg.endpoint,
    consecutiveFailures: healthState.consecutiveFailures,
    ewmaLatencyMs: Number(healthState.ewmaLatencyMs.toFixed(1)),
    lastSuccessAt: healthState.lastSuccessAt,
    lastFailureAt: healthState.lastFailureAt,
    lastError: healthState.lastError,
    rateLimitedUntil: healthState.rateLimitedUntilMs > now ? new Date(healthState.rateLimitedUntilMs).toISOString() : null,
    queueDepth: requestQueue.length,
    activeRequests: activeCount,
    totalRequests: healthState.totalRequests,
    successfulRequests: healthState.successfulRequests,
    failedRequests: healthState.failedRequests,
    rateLimitHits: healthState.rateLimitHits,
    timeoutHits: healthState.timeoutHits,
    cancelledRequests: healthState.cancelledRequests,
    retryCount: healthState.retryCount,
    cacheHits: healthState.cacheHits,
    toolCallsExecuted: healthState.toolCallsExecuted,
    usage: {
      promptTokens: healthState.promptTokens,
      completionTokens: healthState.completionTokens,
      totalTokens: healthState.totalTokens,
    },
    modelVerifiedAvailable: healthState.modelVerifiedAvailable,
    lastModelCheckAt: healthState.lastModelCheckAt,
  };
}

export function resetApiHealthStats(): void {
  healthState.consecutiveFailures = 0;
  healthState.ewmaLatencyMs = 0;
  healthState.lastSuccessAt = null;
  healthState.lastFailureAt = null;
  healthState.lastError = null;
  healthState.rateLimitedUntilMs = 0;
  healthState.totalRequests = 0;
  healthState.successfulRequests = 0;
  healthState.failedRequests = 0;
  healthState.rateLimitHits = 0;
  healthState.timeoutHits = 0;
  healthState.cancelledRequests = 0;
  healthState.retryCount = 0;
  healthState.cacheHits = 0;
  healthState.toolCallsExecuted = 0;
  healthState.promptTokens = 0;
  healthState.completionTokens = 0;
  healthState.totalTokens = 0;
  healthState.modelVerifiedAvailable = null;
  healthState.lastModelCheckAt = null;
}

function recordSuccess(latencyMs: number, usage: TokenUsageSnapshot): void {
  healthState.successfulRequests += 1;
  healthState.consecutiveFailures = 0;
  healthState.lastSuccessAt = new Date().toISOString();
  healthState.lastError = null;
  if (healthState.ewmaLatencyMs === 0) {
    healthState.ewmaLatencyMs = latencyMs;
  } else {
    healthState.ewmaLatencyMs = healthState.ewmaLatencyMs * 0.7 + latencyMs * 0.3;
  }
  healthState.promptTokens += usage.promptTokens;
  healthState.completionTokens += usage.completionTokens;
  healthState.totalTokens += usage.totalTokens;
}

function recordFailure(err: VisionApiError): void {
  healthState.failedRequests += 1;
  healthState.lastFailureAt = new Date().toISOString();
  healthState.lastError = err.message.slice(0, 240);
  if (err.code === 'CANCELLED') {
    healthState.cancelledRequests += 1;
    return;
  }
  healthState.consecutiveFailures += 1;
  if (err.code === 'RATE_LIMITED') {
    healthState.rateLimitHits += 1;
    const waitMs = Math.max(1000, Math.min(60_000, err.retryAfterMs ?? 5000));
    healthState.rateLimitedUntilMs = Date.now() + waitMs;
  } else if (err.code === 'TIMEOUT') {
    healthState.timeoutHits += 1;
  }
}

export function redactPotentialSecrets(text: string): string {
  return text
    .replace(/\bsk-or-v1-[A-Za-z0-9_-]{12,}\b/g, '[redacted-openrouter-key]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted-api-key]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted-google-key]')
    .replace(/\bghp_[A-Za-z0-9]{20,}\b/g, '[redacted-github-token]');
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

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const asSeconds = Number(header.trim());
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(30_000, Math.round(asSeconds * 1000));
  }
  const asDate = Date.parse(header);
  if (Number.isFinite(asDate)) {
    return Math.max(0, Math.min(30_000, asDate - Date.now()));
  }
  return null;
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
  const controller = new AbortController();
  let timedOut = false;
  let gotFirstToken = false;
  let firstTokenMs = 0;

  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const ttftTimer = setTimeout(() => {
    if (!gotFirstToken) {
      timedOut = true;
      controller.abort();
    }
  }, params.ttftTimeoutMs);

  const totalTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, params.requestTimeoutMs);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.apiKey}`,
    'Content-Type': 'application/json',
    Accept: params.stream ? 'text/event-stream' : 'application/json',
    'X-Title': params.appName || 'VISION',
  };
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

    if (res.status === 429) {
      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
      throw new VisionApiError(
        `The free ${params.modelId} endpoint is currently rate-limited (HTTP 429). VISION does not silently switch models — please retry shortly.`,
        'RATE_LIMITED',
        429,
        retryAfterMs,
        false,
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new VisionApiError(
        `OpenRouter authentication failed (HTTP ${res.status}). Verify your server-side OPENROUTER_API_KEY.`,
        'UPSTREAM_ERROR',
        res.status,
        null,
        false,
      );
    }

    if (!res.ok) {
      let detail = `OpenRouter returned HTTP ${res.status} for ${params.modelId}.`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) {
          detail = `${detail} ${errJson.error.message.slice(0, 200)}`;
        }
      } catch {
        // Ignore non-JSON error body
      }
      const retryable = res.status >= 500 || res.status === 408;
      throw new VisionApiError(detail, 'UPSTREAM_ERROR', res.status, null, retryable);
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
      throw new VisionApiError('Empty streaming response body from OpenRouter.', 'UPSTREAM_ERROR', 502, null, true);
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

        const delta = parsed.choices?.[0]?.delta;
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
          if (!gotFirstToken) {
            gotFirstToken = true;
            clearTimeout(ttftTimer);
            firstTokenMs = Number((performance.now() - params.startAll).toFixed(2));
          }
        }

        const piece = delta?.content ?? parsed.choices?.[0]?.text ?? '';
        if (!piece) continue;
        const clean = stripThinkBlocksIncremental(piece, thinkState);
        if (!clean) continue;

        if (!gotFirstToken) {
          gotFirstToken = true;
          clearTimeout(ttftTimer);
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
    throw new VisionApiError(
      err instanceof Error ? err.message : 'Network error calling OpenRouter.',
      'UPSTREAM_ERROR',
      502,
      null,
      true,
    );
  } finally {
    clearTimeout(ttftTimer);
    clearTimeout(totalTimer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Single entry point for ALL VISION LLM requests across all 22 specialist brains.
 */
export async function callVisionUnifiedModel(
  params: UnifiedCallParams,
): Promise<UnifiedCallResult> {
  const startAll = performance.now();
  const cfg = getCentralModelConfig();
  const modelId = cfg.modelId;
  const attempts: UnifiedCallResult['attempts'] = [];
  const toolResults: VisionToolExecutionResult[] = [];
  const totalUsage: TokenUsageSnapshot = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  if (isAutoRouterModel(modelId) || modelId !== VISION_CENTRAL_MODEL_ID) {
    throw new VisionApiError(
      `Model policy violation: only ${VISION_CENTRAL_MODEL_ID} is permitted.`,
      'MODEL_POLICY_VIOLATION',
      400,
    );
  }

  healthState.totalRequests += 1;

  // Validate multimodal attachments early
  const validatedMedia = validateMultimodalAttachments(params.attachments);
  if (!validatedMedia.ok) {
    const err = new VisionApiError(validatedMedia.error, 'INVALID_MEDIA', 400);
    recordFailure(err);
    throw err;
  }

  // Privacy guard: never send confidential/secret payloads to free hosted endpoint without explicit approval
  const secretScan = scanForForbiddenSecrets(params.message);
  if ((params.isPrivate || secretScan.blocked) && !params.privateApproved) {
    logAuditEvent({
      level: 'warn',
      category: 'safety',
      message: `Blocked free hosted call for ${params.brainId}: ${secretScan.blocked ? secretScan.reasons[0] : 'private payload'}.`,
      meta: { brain: params.brainId, model: modelId },
    });
    const msg = secretScan.blocked
      ? 'Security guard: this message appears to contain a sensitive credential or secret. It was blocked from being sent to the free hosted endpoint.'
      : 'Privacy protection: this request contains private information and cannot be sent to the free hosted OpenRouter endpoint without your explicit approval.';
    params.onToken?.(msg);
    const totalMs = Number((performance.now() - startAll).toFixed(2));
    return {
      content: msg,
      model: modelId,
      provider: 'openrouter',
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

  const cacheKey = buildCacheKey({
    message: params.message,
    task: `${modelId}:${params.task}`,
    brain: params.brainId,
    systemPrompt: params.systemPrompt,
  });

  if (cacheable) {
    const hit = getCachedResponse(cacheKey);
    if (hit && hit.model === modelId) {
      healthState.cacheHits += 1;
      params.onToken?.(hit.content);
      const totalMs = Number((performance.now() - startAll).toFixed(2));
      return {
        content: hit.content,
        model: hit.model,
        provider: 'openrouter',
        brain: params.brainId,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: true,
        cacheSource: hit.source,
        fallbackUsed: false,
        usage: totalUsage,
        attempts: [{ model: modelId, status: `cache:${hit.source}`, durationMs: totalMs, attempt: 0 }],
        toolResults,
      };
    }
  }

  const apiKey = (params.apiKey ?? '').trim();
  if (!apiKey) {
    const err = new VisionApiError(
      'OpenRouter API key is not configured on the server. Set OPENROUTER_API_KEY or save it securely in Settings.',
      'MISSING_API_KEY',
      401,
    );
    recordFailure(err);
    throw err;
  }

  const releaseSlot = await acquireSlot(params.signal);
  try {
    const userContent: string | ContentPart[] = hasMedia
      ? [{ type: 'text', text: params.message }, ...validatedMedia.parts]
      : params.message;

    const cleanHistory = sanitizeConversationHistory(params.history ?? []).slice(-6);
    const messages: VisionChatMessage[] = [
      { role: 'system', content: params.systemPrompt },
      ...cleanHistory.map((h) => ({ role: h.role, content: h.content })),
      { role: 'user', content: userContent },
    ];

    const tools = params.enableTools
      ? (params.customTools ?? getToolsForBrain(params.brainId))
      : undefined;

    const upstreamUrl = params.upstreamUrl ?? cfg.endpoint;
    const doFetch = params.fetchImpl ?? fetch;
    const maxRetries = Math.max(0, Math.min(4, params.maxRetries ?? cfg.maxRetries));
    const ttftTimeoutMs = Math.max(500, Math.min(60_000, params.ttftTimeoutMs ?? cfg.ttftTimeoutMs));
    const requestTimeoutMs = Math.max(1000, Math.min(120_000, params.requestTimeoutMs ?? cfg.requestTimeoutMs));
    const temperature = typeof params.temperature === 'number' && Number.isFinite(params.temperature)
      ? Math.max(0, Math.min(2, params.temperature))
      : 0.4;
    const maxToolRounds = tools && tools.length > 0 ? cfg.maxToolRounds : 0;

    let finalText = '';
    let firstTokenMs = 0;

    for (let round = 0; round <= maxToolRounds; round += 1) {
      let roundRes: ParsedRoundResponse | null = null;
      let lastErr: VisionApiError | null = null;

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const attemptStart = performance.now();
        try {
          roundRes = await executeSingleOpenRouterRound({
            upstreamUrl,
            apiKey,
            modelId,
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
            onToken: params.onToken,
            signal: params.signal,
            startAll,
          });
          attempts.push({
            model: modelId,
            status: 'ok',
            durationMs: Number((performance.now() - attemptStart).toFixed(2)),
            attempt,
          });
          break;
        } catch (err) {
          const visionErr = err instanceof VisionApiError
            ? err
            : new VisionApiError(err instanceof Error ? err.message : 'Unknown error', 'UPSTREAM_ERROR', 502, null, false);
          lastErr = visionErr;
          attempts.push({
            model: modelId,
            status: visionErr.code.toLowerCase(),
            durationMs: Number((performance.now() - attemptStart).toFixed(2)),
            attempt,
          });

          if (!visionErr.retryable || attempt >= maxRetries || visionErr.code === 'CANCELLED') {
            recordFailure(visionErr);
            throw visionErr;
          }

          healthState.retryCount += 1;
          const jitter = Math.floor(Math.random() * 120);
          const delay = Math.min(cfg.maxRetryDelayMs, cfg.retryBaseDelayMs * Math.pow(2, attempt) + jitter);
          logAuditEvent({
            level: 'warn',
            category: 'stream',
            message: `Transient failure on ${modelId} (${visionErr.code}); retrying (${attempt + 1}/${maxRetries}) in ${delay}ms.`,
            meta: { brain: params.brainId, round, attempt },
          });
          await sleepWithAbort(delay, params.signal);
        }
      }

      if (!roundRes) {
        throw lastErr ?? new VisionApiError('Request failed with no response.', 'UPSTREAM_ERROR', 502);
      }

      totalUsage.promptTokens += roundRes.usage.promptTokens;
      totalUsage.completionTokens += roundRes.usage.completionTokens;
      totalUsage.totalTokens += roundRes.usage.totalTokens;
      if (firstTokenMs === 0) firstTokenMs = roundRes.firstTokenMs;
      if (roundRes.text) finalText += roundRes.text;

      // No tool calls or reached max tool rounds — finish!
      if (!roundRes.toolCalls.length || round >= maxToolRounds) {
        break;
      }

      // Append assistant tool call request message
      messages.push({
        role: 'assistant',
        content: roundRes.text || null,
        tool_calls: roundRes.toolCalls,
      });

      // Execute each validated tool call honestly
      for (const tc of roundRes.toolCalls) {
        const execResult = await executeVisionTool({
          name: tc.function.name,
          argsRaw: tc.function.arguments,
          userId: params.userId ?? 'local_workspace',
          brainId: params.brainId,
          userConfirmed: params.userConfirmedTools,
        });
        healthState.toolCallsExecuted += 1;
        toolResults.push(execResult);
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
    if (!sanitizedText.trim() && toolResults.length === 0) {
      const err = new VisionApiError(
        `No response tokens were returned by ${modelId}. Please try again.`,
        'UPSTREAM_ERROR',
        502,
      );
      recordFailure(err);
      throw err;
    }

    const totalMs = Number((performance.now() - startAll).toFixed(2));
    recordSuccess(totalMs, totalUsage);

    if (cacheable && sanitizedText.trim()) {
      setCachedResponse({
        cacheKey,
        task: `${modelId}:${params.task}`,
        brain: params.brainId,
        model: modelId,
        content: sanitizedText,
        ttlMs: cfg.cacheTtlMs,
      });
    }

    return {
      content: sanitizedText,
      model: modelId,
      provider: 'openrouter',
      brain: params.brainId,
      firstTokenMs: firstTokenMs || totalMs,
      totalMs,
      cacheHit: false,
      cacheSource: 'none',
      fallbackUsed: false,
      usage: totalUsage,
      attempts,
      toolResults,
    };
  } finally {
    releaseSlot();
  }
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
