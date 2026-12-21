/**
 * Five Normalized Provider Adapters for VISION's Multi-Provider Intelligence Layer:
 *   1. Gemini API  (@google/genai SDK via ai.interactions.create, server env GEMINI_API_KEY only)
 *   2. Groq        (OpenAI-compatible SSE at https://api.groq.com/openai/v1)
 *   3. Cerebras    (OpenAI-compatible SSE at https://api.cerebras.ai/v1)
 *   4. OpenRouter  (OpenAI-compatible SSE at https://openrouter.ai/api/v1)
 *   5. Ollama/Qwen (Local HTTP /api/tags & /api/chat NDJSON streaming — zero egress)
 *
 * Supports custom `fetchImpl`, base URL overrides, and Gemini client factory strictly for
 * deterministic unit/loopback testing without touching external services.
 */

import { GoogleGenAI } from '@google/genai';
import { credentialVault } from '../credentialStore.ts';
import {
  GEMINI_APPROVED_MODELS,
  isDeprecatedModel,
  isPaidOnlyGeminiModel,
  type AdapterCallResult,
  type FailureCategory,
  type OrchestratorRequest,
  type ProviderAdapter,
  type ProviderId,
  type ProviderModelDescriptor,
  type ProviderPolicy,
} from './types.ts';

export interface AdapterRuntimeOverrides {
  fetchImpl?: typeof fetch;
  groqBaseUrl?: string;
  cerebrasBaseUrl?: string;
  openRouterBaseUrl?: string;
  geminiKeyOverride?: string;
  groqApiKeyOverride?: string;
  cerebrasApiKeyOverride?: string;
  geminiClientFactory?: (apiKey: string) => GoogleGenAI;
}

const DEFAULT_GROQ_BASE = 'https://api.groq.com/openai/v1';
const DEFAULT_CEREBRAS_BASE = 'https://api.cerebras.ai/v1';
const DEFAULT_OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

function scrubSecretText(text: string): string {
  return text
    .replace(/\bsk-or-v1-[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bgsk_[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bcsk-[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{15,}\b/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{15,}/gi, 'Bearer [REDACTED]');
}

function parseRetryAfterMs(headers: Headers): number | null {
  const ra = headers.get('retry-after');
  if (ra) {
    const secs = Number(ra);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(10 * 60_000, Math.round(secs * 1000));
    }
    const dt = Date.parse(ra);
    if (Number.isFinite(dt)) {
      const delta = dt - Date.now();
      if (delta > 0) return Math.min(10 * 60_000, delta);
    }
  }
  const reset = headers.get('x-ratelimit-reset-requests') || headers.get('x-ratelimit-reset');
  if (reset) {
    const sMatch = /^(\d+(?:\.\d+)?)s$/i.exec(reset.trim());
    if (sMatch) return Math.min(10 * 60_000, Math.round(Number(sMatch[1]) * 1000));
    const num = Number(reset);
    if (Number.isFinite(num) && num > 0) {
      const targetMs = num > 1e12 ? num : num * 1000;
      const delta = targetMs - Date.now();
      if (delta > 0) return Math.min(10 * 60_000, delta);
    }
  }
  return null;
}

function parseQuotaHeaders(headers: Headers): {
  quotaRemaining: number | null;
  quotaResetAtIso: string | null;
} {
  const remRaw =
    headers.get('x-ratelimit-remaining-requests') ??
    headers.get('x-ratelimit-remaining') ??
    null;
  const quotaRemaining =
    remRaw !== null && remRaw.trim() !== '' && Number.isFinite(Number(remRaw))
      ? Number(remRaw)
      : null;

  const resetRaw = headers.get('x-ratelimit-reset-requests') ?? headers.get('x-ratelimit-reset');
  let quotaResetAtIso: string | null = null;
  if (resetRaw) {
    const num = Number(resetRaw);
    if (Number.isFinite(num) && num > 0) {
      const targetMs = num > 1e12 ? num : num * 1000;
      quotaResetAtIso = new Date(targetMs).toISOString();
    }
  }
  return { quotaRemaining, quotaResetAtIso };
}

function classifyHttpStatus(status: number, bodyText: string): FailureCategory {
  const lower = bodyText.toLowerCase();
  if (status === 401 || status === 403 || /api_key_invalid|permission_denied|unauthorized|invalid api key/.test(lower)) {
    return 'auth_error';
  }
  if (status === 429 || /rate limit|too many requests|resource_exhausted|quota/.test(lower)) {
    if (/per[- ]day|daily|free-models-per-day|quota exhausted|billing/.test(lower)) {
      return 'daily_quota';
    }
    return 'rate_limit';
  }
  if (status === 404 || /not found|model.*does not exist|decommissioned/.test(lower)) {
    return 'model_missing';
  }
  if (status === 408 || status === 504 || /timeout|timed out/.test(lower)) {
    return 'timeout';
  }
  if (status >= 500) {
    return 'outage';
  }
  return 'other';
}

function estimateTokensApprox(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function inferModelAttributes(providerId: ProviderId, modelId: string, rawCtx?: number): {
  contextLength: number;
  supportsVision: boolean;
  supportsReasoning: boolean;
  supportsTools: boolean;
  qualityTier: number;
  speedHint: number;
} {
  const l = modelId.toLowerCase();
  const supportsVision = /\b(vl|vision|omni|scout|maverick|gemma-4|gemini|multimodal)\b/.test(l);
  const supportsReasoning = /\b(r1|reason|think|intellect|ultra|gpt-oss|70b|120b|glm-5|qwen3|qwen-3|gemini-helium|gemini-4)\b/.test(l);
  const supportsTools = !/\b(preview-tts|audio|image|whisper)\b/.test(l);

  let qualityTier = 12;
  if (/intellect-4|ultra|120b|405b|70b|glm-5\.3|qwen-3\.8-27b|gemini-4/.test(l)) qualityTier = 18;
  else if (/31b|27b|30b|32b|flint|qwen2\.5:14b|gemini-helium/.test(l)) qualityTier = 16;
  else if (/26b|14b|8b|7b|qwen2\.5:7b|flash-lite/.test(l)) qualityTier = 13;
  else if (/3b|1\.7b|1\.5b|mini|nano|instant/.test(l)) qualityTier = 10;

  let speedHint = 14;
  if (providerId === 'groq') speedHint = /8b|instant/.test(l) ? 25 : 22;
  else if (providerId === 'cerebras') speedHint = 24;
  else if (providerId === 'gemini') speedHint = /flash-lite/.test(l) ? 22 : /helium/.test(l) ? 20 : 15;
  else if (providerId === 'openrouter') speedHint = /lightning|flash|mini/.test(l) ? 16 : 11;
  else if (providerId === 'ollama') speedHint = /1\.5b|3b/.test(l) ? 14 : /7b/.test(l) ? 11 : 8;

  const contextLength =
    typeof rawCtx === 'number' && Number.isFinite(rawCtx) && rawCtx > 0
      ? rawCtx
      : providerId === 'groq' || providerId === 'cerebras'
        ? 128_000
        : providerId === 'ollama'
          ? 32_768
          : 64_000;

  return { contextLength, supportsVision, supportsReasoning, supportsTools, qualityTier, speedHint };
}

function buildOpenAiMessages(req: OrchestratorRequest): Array<{
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}> {
  const out: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
  }> = [];

  if (req.systemInstruction.trim()) {
    out.push({ role: 'system', content: req.systemInstruction.trim() });
  }
  for (const h of (req.history ?? []).slice(-16)) {
    if (!h?.content?.trim()) continue;
    out.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content });
  }
  if (req.imageDataUrl && req.requireVision) {
    out.push({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: req.imageDataUrl } },
        { type: 'text', text: req.prompt },
      ],
    });
  } else {
    out.push({ role: 'user', content: req.prompt });
  }
  return out;
}

function stripReasoningIncremental(chunk: string, state: { inThink: boolean; carry: string }): string {
  let buf = state.carry + chunk;
  state.carry = '';
  let out = '';
  while (buf.length > 0) {
    if (state.inThink) {
      const end = buf.indexOf('</think>');
      if (end === -1) {
        if (buf.length > 8) state.carry = buf.slice(-8);
        return out;
      }
      buf = buf.slice(end + 8);
      state.inThink = false;
    } else {
      const start = buf.indexOf('<think>');
      if (start === -1) {
        const partial = buf.lastIndexOf('<');
        if (partial >= 0 && '<think>'.startsWith(buf.slice(partial))) {
          out += buf.slice(0, partial);
          state.carry = buf.slice(partial);
          return out;
        }
        return out + buf;
      }
      out += buf.slice(0, start);
      buf = buf.slice(start + 7);
      state.inThink = true;
    }
  }
  return out;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  callerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  callerSignal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onAbort);
  }
}

async function invokeOpenAiCompat(params: {
  providerId: ProviderId;
  baseUrl: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
  model: ProviderModelDescriptor;
  request: OrchestratorRequest;
  fetchImpl: typeof fetch;
}): Promise<AdapterCallResult> {
  const startMs = performance.now();
  const { providerId, baseUrl, apiKey, extraHeaders, model, request, fetchImpl } = params;
  const timeoutMs = request.timeoutMs ?? 20_000;
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const wantsStream = Boolean(request.stream && request.onDelta);

  const payload: Record<string, unknown> = {
    model: model.modelId,
    messages: buildOpenAiMessages(request),
    stream: wantsStream,
  };
  if (typeof request.temperature === 'number') payload.temperature = request.temperature;
  if (typeof request.maxTokens === 'number') payload.max_tokens = request.maxTokens;
  if (request.jsonMode) payload.response_format = { type: 'json_object' };

  let emittedAnyToken = false;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: wantsStream ? 'text/event-stream' : 'application/json',
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
      },
      timeoutMs,
      request.signal,
    );

    const retryAfterMs = parseRetryAfterMs(res.headers);
    const quota = parseQuotaHeaders(res.headers);

    if (!res.ok) {
      const errText = scrubSecretText((await res.text().catch(() => '')).slice(0, 400));
      return {
        ok: false,
        text: '',
        providerId,
        modelId: model.modelId,
        ttftMs: null,
        totalMs: Number((performance.now() - startMs).toFixed(1)),
        promptTokens: 0,
        completionTokens: 0,
        statusCode: res.status,
        errorCategory: classifyHttpStatus(res.status, errText),
        errorMessage: errText || `${providerId} HTTP ${res.status}`,
        retryAfterMs,
        ...quota,
        emittedAnyToken: false,
      };
    }

    if (!wantsStream) {
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const rawText = json.choices?.[0]?.message?.content ?? '';
      const text = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      const totalMs = Number((performance.now() - startMs).toFixed(1));
      if (!text) {
        return {
          ok: false,
          text: '',
          providerId,
          modelId: model.modelId,
          ttftMs: null,
          totalMs,
          promptTokens: 0,
          completionTokens: 0,
          errorCategory: 'outage',
          errorMessage: `${providerId} returned empty response.`,
          ...quota,
        };
      }
      return {
        ok: true,
        text,
        providerId,
        modelId: model.modelId,
        ttftMs: totalMs,
        totalMs,
        promptTokens: Number(json.usage?.prompt_tokens ?? estimateTokensApprox(request.prompt)),
        completionTokens: Number(json.usage?.completion_tokens ?? estimateTokensApprox(text)),
        ...quota,
        emittedAnyToken: false,
      };
    }

    if (!res.body) {
      return {
        ok: false,
        text: '',
        providerId,
        modelId: model.modelId,
        ttftMs: null,
        totalMs: Number((performance.now() - startMs).toFixed(1)),
        promptTokens: 0,
        completionTokens: 0,
        errorCategory: 'outage',
        errorMessage: `${providerId} stream body missing.`,
        ...quota,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let ttftMs: number | null = null;
    const thinkState = { inThink: false, carry: '' };
    let promptTokens = 0;
    let completionTokens = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;
        let parsed: {
          choices?: Array<{ delta?: { content?: string }; text?: string }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          error?: { message?: string };
        };
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }
        if (parsed.error?.message) {
          throw new Error(parsed.error.message);
        }
        if (parsed.usage) {
          promptTokens = Number(parsed.usage.prompt_tokens ?? promptTokens);
          completionTokens = Number(parsed.usage.completion_tokens ?? completionTokens);
        }
        const piece = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text ?? '';
        if (!piece) continue;
        const clean = stripReasoningIncremental(piece, thinkState);
        if (!clean) continue;
        if (ttftMs === null) {
          ttftMs = Number((performance.now() - startMs).toFixed(1));
          request.onFirstToken?.(ttftMs, providerId, model.modelId);
        }
        emittedAnyToken = true;
        fullText += clean;
        request.onDelta?.(clean);
      }
    }
    if (thinkState.carry && !thinkState.inThink) {
      fullText += thinkState.carry;
      emittedAnyToken = true;
      request.onDelta?.(thinkState.carry);
    }

    const totalMs = Number((performance.now() - startMs).toFixed(1));
    if (!fullText.trim()) {
      return {
        ok: false,
        text: '',
        providerId,
        modelId: model.modelId,
        ttftMs,
        totalMs,
        promptTokens: 0,
        completionTokens: 0,
        errorCategory: 'outage',
        errorMessage: `${providerId} emitted no text tokens.`,
        ...quota,
        emittedAnyToken,
      };
    }

    return {
      ok: true,
      text: fullText,
      providerId,
      modelId: model.modelId,
      ttftMs: ttftMs ?? totalMs,
      totalMs,
      promptTokens: promptTokens || estimateTokensApprox(request.prompt),
      completionTokens: completionTokens || estimateTokensApprox(fullText),
      ...quota,
      emittedAnyToken,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const userCancelled = Boolean(request.signal?.aborted);
    return {
      ok: false,
      text: '',
      providerId,
      modelId: model.modelId,
      ttftMs: null,
      totalMs: Number((performance.now() - startMs).toFixed(1)),
      promptTokens: 0,
      completionTokens: 0,
      errorCategory: userCancelled ? 'cancelled' : isAbort ? 'timeout' : 'outage',
      errorMessage: userCancelled
        ? 'Request cancelled.'
        : isAbort
          ? `${providerId} request timed out after ${timeoutMs}ms.`
          : scrubSecretText(err instanceof Error ? err.message : `${providerId} network error.`),
      emittedAnyToken,
    };
  }
}

async function discoverOpenAiCompatModels(params: {
  providerId: ProviderId;
  baseUrl: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  parsePricing?: (raw: Record<string, unknown>) => { promptPricePerM: number; completionPricePerM: number; isFree: boolean };
}): Promise<{
  ok: boolean;
  models: ProviderModelDescriptor[];
  latencyMs: number;
  error?: string;
  errorCategory?: FailureCategory;
}> {
  const startMs = performance.now();
  const { providerId, baseUrl, apiKey, extraHeaders, fetchImpl, timeoutMs, parsePricing } = params;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl.replace(/\/+$/, '')}/models`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          ...extraHeaders,
        },
      },
      timeoutMs,
    );
    const latencyMs = Number((performance.now() - startMs).toFixed(1));
    if (!res.ok) {
      const errText = scrubSecretText((await res.text().catch(() => '')).slice(0, 300));
      return {
        ok: false,
        models: [],
        latencyMs,
        error: errText || `${providerId} /models returned HTTP ${res.status}`,
        errorCategory: classifyHttpStatus(res.status, errText),
      };
    }
    const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
    const nowIso = new Date().toISOString();
    const models: ProviderModelDescriptor[] = [];
    for (const raw of json.data ?? []) {
      const modelId = typeof raw.id === 'string' ? raw.id.trim() : '';
      if (!modelId || isDeprecatedModel(modelId)) continue;
      if (raw.active === false) continue;

      const ctxRaw =
        typeof raw.context_window === 'number'
          ? raw.context_window
          : typeof raw.context_length === 'number'
            ? raw.context_length
            : undefined;
      const pricing = parsePricing
        ? parsePricing(raw)
        : { promptPricePerM: 0, completionPricePerM: 0, isFree: true };
      const attrs = inferModelAttributes(providerId, modelId, ctxRaw);

      models.push({
        providerId,
        modelId,
        displayName: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : modelId,
        contextLength: attrs.contextLength,
        supportsText: true,
        supportsVision: attrs.supportsVision,
        supportsTools: attrs.supportsTools,
        supportsReasoning: attrs.supportsReasoning,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        promptPricePerM: pricing.promptPricePerM,
        completionPricePerM: pricing.completionPricePerM,
        isFree: pricing.isFree,
        qualityTier: attrs.qualityTier,
        speedHint: attrs.speedHint,
        verified: true,
        deprecated: false,
        lastCheckedAt: nowIso,
        verificationNote: 'Discovered live via /models endpoint.',
      });
    }
    return { ok: true, models, latencyMs };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      models: [],
      latencyMs: Number((performance.now() - startMs).toFixed(1)),
      error: scrubSecretText(err instanceof Error ? err.message : `${providerId} discovery failed.`),
      errorCategory: isAbort ? 'timeout' : 'outage',
    };
  }
}

export function createDefaultAdapters(overrides?: AdapterRuntimeOverrides): Record<ProviderId, ProviderAdapter> {
  const fetchImpl = overrides?.fetchImpl ?? fetch;

  const geminiAdapter: ProviderAdapter = {
    id: 'gemini',
    isConfigured: () => Boolean((overrides?.geminiKeyOverride ?? process.env.GEMINI_API_KEY ?? '').trim()),
    async discoverModels(_scopeKey, _policy, _timeoutMs) {
      const apiKey = (overrides?.geminiKeyOverride ?? process.env.GEMINI_API_KEY ?? '').trim();
      if (!apiKey) {
        return {
          ok: false,
          models: [],
          latencyMs: 0,
          error: 'GEMINI_API_KEY is not set in server environment / AI Studio Settings > Secrets.',
          errorCategory: 'auth_error',
        };
      }
      const nowIso = new Date().toISOString();
      const models: ProviderModelDescriptor[] = GEMINI_APPROVED_MODELS.filter(
        (m) => !isDeprecatedModel(m.modelId),
      ).map((m) => ({
        providerId: 'gemini',
        modelId: m.modelId,
        displayName: m.displayName,
        contextLength: m.contextLength,
        supportsText: true,
        supportsVision: m.supportsVision,
        supportsTools: m.supportsTools,
        supportsReasoning: m.supportsReasoning,
        supportsStreaming: true,
        supportsStructuredOutput: true,
        promptPricePerM: m.promptPricePerM,
        completionPricePerM: m.completionPricePerM,
        isFree: m.isFreeTierEligible && !isPaidOnlyGeminiModel(m.modelId),
        qualityTier: m.qualityTier,
        speedHint: m.modelId === 'gemini-3.5-flash-lite' ? 22 : m.modelId === 'gemini-helium' ? 20 : 15,
        verified: true,
        deprecated: false,
        lastCheckedAt: nowIso,
        verificationNote: isPaidOnlyGeminiModel(m.modelId)
          ? 'Approved paid-only model (blocked under ₹0 cap).'
          : 'Approved free-tier capable Gemini model (server env key).',
      }));
      return { ok: true, models, latencyMs: 1 };
    },
    async invoke({ model, request }) {
      const apiKey = (overrides?.geminiKeyOverride ?? process.env.GEMINI_API_KEY ?? '').trim();
      if (!apiKey) {
        return {
          ok: false,
          text: '',
          providerId: 'gemini',
          modelId: model.modelId,
          ttftMs: null,
          totalMs: 0,
          promptTokens: 0,
          completionTokens: 0,
          errorCategory: 'auth_error',
          errorMessage: 'GEMINI_API_KEY is not configured in server environment / Secrets.',
        };
      }
      if (isDeprecatedModel(model.modelId)) {
        return {
          ok: false,
          text: '',
          providerId: 'gemini',
          modelId: model.modelId,
          ttftMs: null,
          totalMs: 0,
          promptTokens: 0,
          completionTokens: 0,
          errorCategory: 'model_missing',
          errorMessage: `Blocked deprecated Gemini model "${model.modelId}".`,
        };
      }

      const startMs = performance.now();
      let emittedAnyToken = false;
      try {
        const ai = overrides?.geminiClientFactory
          ? overrides.geminiClientFactory(apiKey)
          : new GoogleGenAI({
              apiKey,
              httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
            });

        // Build stateless multi-turn input preserving full context across provider switches
        const history = (request.history ?? []).filter((h) => h?.content?.trim()).slice(-16);
        let inputPayload: unknown;
        if (request.imageDataUrl && request.requireVision) {
          const match = /^data:([^;]+);base64,(.+)$/.exec(request.imageDataUrl);
          if (match) {
            inputPayload = [
              { type: 'image', mime_type: match[1], data: match[2] },
              { type: 'text', text: request.prompt },
            ];
          } else {
            inputPayload = request.prompt;
          }
        } else if (history.length > 0) {
          inputPayload = [
            ...history.map((h) => ({
              type: h.role === 'assistant' ? 'model_output' : 'user_input',
              content: [{ type: 'text', text: h.content }],
            })),
            {
              type: 'user_input',
              content: [{ type: 'text', text: request.prompt }],
            },
          ];
        } else {
          inputPayload = request.prompt;
        }

        const baseArgs: Record<string, unknown> = {
          model: model.modelId,
          input: inputPayload,
          system_instruction: request.systemInstruction || undefined,
          store: false,
        };
        if (request.jsonMode) {
          baseArgs.response_format = { type: 'text', mime_type: 'application/json' };
        }

        if (request.stream && request.onDelta) {
          const stream = await ai.interactions.create({
            ...(baseArgs as Parameters<typeof ai.interactions.create>[0]),
            stream: true,
          });
          let fullText = '';
          let ttftMs: number | null = null;
          for await (const event of stream as AsyncIterable<{
            event_type?: string;
            delta?: { type?: string; text?: string };
          }>) {
            if (request.signal?.aborted) {
              return {
                ok: false,
                text: '',
                providerId: 'gemini',
                modelId: model.modelId,
                ttftMs,
                totalMs: Number((performance.now() - startMs).toFixed(1)),
                promptTokens: 0,
                completionTokens: 0,
                errorCategory: 'cancelled',
                errorMessage: 'Request cancelled.',
                emittedAnyToken,
              };
            }
            if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
              if (ttftMs === null) {
                ttftMs = Number((performance.now() - startMs).toFixed(1));
                request.onFirstToken?.(ttftMs, 'gemini', model.modelId);
              }
              emittedAnyToken = true;
              fullText += event.delta.text;
              request.onDelta(event.delta.text);
            }
          }
          const totalMs = Number((performance.now() - startMs).toFixed(1));
          if (!fullText.trim()) {
            return {
              ok: false,
              text: '',
              providerId: 'gemini',
              modelId: model.modelId,
              ttftMs,
              totalMs,
              promptTokens: 0,
              completionTokens: 0,
              errorCategory: 'outage',
              errorMessage: 'Gemini returned empty stream.',
              emittedAnyToken,
            };
          }
          return {
            ok: true,
            text: fullText,
            providerId: 'gemini',
            modelId: model.modelId,
            ttftMs: ttftMs ?? totalMs,
            totalMs,
            promptTokens: estimateTokensApprox(request.prompt),
            completionTokens: estimateTokensApprox(fullText),
            emittedAnyToken,
          };
        }

        const interaction = (await ai.interactions.create(
          baseArgs as Parameters<typeof ai.interactions.create>[0],
        )) as { output_text?: string };
        const text = (interaction.output_text ?? '').trim();
        const totalMs = Number((performance.now() - startMs).toFixed(1));
        if (!text) {
          return {
            ok: false,
            text: '',
            providerId: 'gemini',
            modelId: model.modelId,
            ttftMs: null,
            totalMs,
            promptTokens: 0,
            completionTokens: 0,
            errorCategory: 'outage',
            errorMessage: 'Gemini returned empty output.',
          };
        }
        return {
          ok: true,
          text,
          providerId: 'gemini',
          modelId: model.modelId,
          ttftMs: totalMs,
          totalMs,
          promptTokens: estimateTokensApprox(request.prompt),
          completionTokens: estimateTokensApprox(text),
        };
      } catch (err) {
        const msg = scrubSecretText(err instanceof Error ? err.message : 'Gemini API error.');
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : /429|RESOURCE_EXHAUSTED/i.test(msg)
              ? 429
              : /401|403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)
                ? 403
                : /404|NOT_FOUND/i.test(msg)
                  ? 404
                  : /timeout/i.test(msg)
                    ? 504
                    : 500;
        return {
          ok: false,
          text: '',
          providerId: 'gemini',
          modelId: model.modelId,
          ttftMs: null,
          totalMs: Number((performance.now() - startMs).toFixed(1)),
          promptTokens: 0,
          completionTokens: 0,
          statusCode: status,
          errorCategory: classifyHttpStatus(status, msg),
          errorMessage: msg,
          emittedAnyToken,
        };
      }
    },
  };

  const getGroqKey = () =>
    (overrides?.groqApiKeyOverride ?? process.env.GROQ_API_KEY ?? '').trim();
  const getCerebrasKey = () =>
    (overrides?.cerebrasApiKeyOverride ?? process.env.CEREBRAS_API_KEY ?? '').trim();

  const groqAdapter: ProviderAdapter = {
    id: 'groq',
    isConfigured: () => Boolean(getGroqKey()),
    async discoverModels(_scopeKey, _policy, timeoutMs = 8_000) {
      const apiKey = getGroqKey();
      if (!apiKey) {
        return { ok: false, models: [], latencyMs: 0, error: 'Groq API key not configured.', errorCategory: 'auth_error' };
      }
      return discoverOpenAiCompatModels({
        providerId: 'groq',
        baseUrl: overrides?.groqBaseUrl ?? DEFAULT_GROQ_BASE,
        apiKey,
        fetchImpl,
        timeoutMs,
      });
    },
    async invoke({ model, request }) {
      const apiKey = getGroqKey();
      if (!apiKey) {
        return { ok: false, text: '', providerId: 'groq', modelId: model.modelId, ttftMs: null, totalMs: 0, promptTokens: 0, completionTokens: 0, errorCategory: 'auth_error', errorMessage: 'Groq API key not configured.' };
      }
      return invokeOpenAiCompat({
        providerId: 'groq',
        baseUrl: overrides?.groqBaseUrl ?? DEFAULT_GROQ_BASE,
        apiKey,
        model,
        request,
        fetchImpl,
      });
    },
  };

  const cerebrasAdapter: ProviderAdapter = {
    id: 'cerebras',
    isConfigured: () => Boolean(getCerebrasKey()),
    async discoverModels(_scopeKey, _policy, timeoutMs = 8_000) {
      const apiKey = getCerebrasKey();
      if (!apiKey) {
        return { ok: false, models: [], latencyMs: 0, error: 'Cerebras API key not configured.', errorCategory: 'auth_error' };
      }
      return discoverOpenAiCompatModels({
        providerId: 'cerebras',
        baseUrl: overrides?.cerebrasBaseUrl ?? DEFAULT_CEREBRAS_BASE,
        apiKey,
        fetchImpl,
        timeoutMs,
      });
    },
    async invoke({ model, request }) {
      const apiKey = getCerebrasKey();
      if (!apiKey) {
        return { ok: false, text: '', providerId: 'cerebras', modelId: model.modelId, ttftMs: null, totalMs: 0, promptTokens: 0, completionTokens: 0, errorCategory: 'auth_error', errorMessage: 'Cerebras API key not configured.' };
      }
      return invokeOpenAiCompat({
        providerId: 'cerebras',
        baseUrl: overrides?.cerebrasBaseUrl ?? DEFAULT_CEREBRAS_BASE,
        apiKey,
        model,
        request,
        fetchImpl,
      });
    },
  };

  const openRouterAdapter: ProviderAdapter = {
    id: 'openrouter',
    isConfigured: (scopeKey) => {
      const k = credentialVault.getSecret(scopeKey, 'openrouter');
      return Boolean(k && /^sk-or-/i.test(k));
    },
    async discoverModels(scopeKey, _policy, timeoutMs = 10_000) {
      const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
      if (!apiKey || !/^sk-or-/i.test(apiKey)) {
        return { ok: false, models: [], latencyMs: 0, error: 'OpenRouter API key (sk-or-...) not configured.', errorCategory: 'auth_error' };
      }
      return discoverOpenAiCompatModels({
        providerId: 'openrouter',
        baseUrl: overrides?.openRouterBaseUrl ?? DEFAULT_OPENROUTER_BASE,
        apiKey,
        extraHeaders: { 'X-Title': 'VISION' },
        fetchImpl,
        timeoutMs,
        parsePricing: (raw) => {
          const id = String(raw.id ?? '');
          const p = (raw.pricing ?? {}) as { prompt?: unknown; completion?: unknown };
          const promptPerTok = Number(p.prompt ?? NaN);
          const compPerTok = Number(p.completion ?? NaN);
          const promptPricePerM = Number.isFinite(promptPerTok) ? promptPerTok * 1_000_000 : id.endsWith(':free') ? 0 : 1;
          const completionPricePerM = Number.isFinite(compPerTok) ? compPerTok * 1_000_000 : id.endsWith(':free') ? 0 : 1;
          const isFree = id === 'openrouter/free' || id.endsWith(':free') || (promptPricePerM === 0 && completionPricePerM === 0);
          return { promptPricePerM, completionPricePerM, isFree };
        },
      });
    },
    async invoke({ scopeKey, model, request }) {
      const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
      if (!apiKey || !/^sk-or-/i.test(apiKey)) {
        return { ok: false, text: '', providerId: 'openrouter', modelId: model.modelId, ttftMs: null, totalMs: 0, promptTokens: 0, completionTokens: 0, errorCategory: 'auth_error', errorMessage: 'OpenRouter API key (sk-or-...) not configured.' };
      }
      return invokeOpenAiCompat({
        providerId: 'openrouter',
        baseUrl: overrides?.openRouterBaseUrl ?? DEFAULT_OPENROUTER_BASE,
        apiKey,
        extraHeaders: { 'X-Title': 'VISION' },
        model,
        request,
        fetchImpl,
      });
    },
  };

  const ollamaAdapter: ProviderAdapter = {
    id: 'ollama',
    isConfigured: (_scopeKey, policy) => Boolean(policy.ollamaBaseUrl),
    async discoverModels(_scopeKey, policy, timeoutMs = 1_200) {
      const startMs = performance.now();
      const base = (policy.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      try {
        const res = await fetchWithTimeout(fetchImpl, `${base}/api/tags`, { method: 'GET' }, timeoutMs);
        const latencyMs = Number((performance.now() - startMs).toFixed(1));
        if (!res.ok) {
          return { ok: false, models: [], latencyMs, error: `Ollama returned HTTP ${res.status}`, errorCategory: 'outage' };
        }
        const json = (await res.json()) as { models?: Array<{ name?: string; size?: number }> };
        const nowIso = new Date().toISOString();
        const models: ProviderModelDescriptor[] = [];
        for (const m of json.models ?? []) {
          const modelId = typeof m.name === 'string' ? m.name.trim() : '';
          if (!modelId || isDeprecatedModel(modelId)) continue;
          const attrs = inferModelAttributes('ollama', modelId);
          models.push({
            providerId: 'ollama',
            modelId,
            displayName: `Local ${modelId}`,
            contextLength: attrs.contextLength,
            supportsText: true,
            supportsVision: attrs.supportsVision,
            supportsTools: true,
            supportsReasoning: attrs.supportsReasoning,
            supportsStreaming: true,
            supportsStructuredOutput: true,
            promptPricePerM: 0,
            completionPricePerM: 0,
            isFree: true,
            qualityTier: attrs.qualityTier,
            speedHint: attrs.speedHint,
            verified: true,
            deprecated: false,
            lastCheckedAt: nowIso,
            verificationNote: 'Detected locally via Ollama /api/tags (zero egress).',
          });
        }
        return { ok: true, models, latencyMs };
      } catch (err) {
        return {
          ok: false,
          models: [],
          latencyMs: Number((performance.now() - startMs).toFixed(1)),
          error: `Ollama not reachable at ${base}. (${err instanceof Error ? err.message : 'offline'})`,
          errorCategory: 'outage',
        };
      }
    },
    async invoke({ policy, model, request }) {
      const startMs = performance.now();
      const base = (policy.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      const wantsStream = Boolean(request.stream && request.onDelta);
      const timeoutMs = request.timeoutMs ?? 45_000;
      let emittedAnyToken = false;

      const messages = [
        ...(request.systemInstruction ? [{ role: 'system', content: request.systemInstruction }] : []),
        ...(request.history ?? []).slice(-16).map((h) => ({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: h.content,
        })),
        { role: 'user', content: request.prompt },
      ];

      try {
        const res = await fetchWithTimeout(
          fetchImpl,
          `${base}/api/chat`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: model.modelId,
              messages,
              stream: wantsStream,
              options: typeof request.temperature === 'number' ? { temperature: request.temperature } : undefined,
            }),
          },
          timeoutMs,
          request.signal,
        );
        if (!res.ok) {
          return {
            ok: false,
            text: '',
            providerId: 'ollama',
            modelId: model.modelId,
            ttftMs: null,
            totalMs: Number((performance.now() - startMs).toFixed(1)),
            promptTokens: 0,
            completionTokens: 0,
            statusCode: res.status,
            errorCategory: res.status === 404 ? 'model_missing' : 'outage',
            errorMessage: `Ollama HTTP ${res.status}`,
          };
        }

        if (!wantsStream) {
          const json = (await res.json()) as { message?: { content?: string }; eval_count?: number; prompt_eval_count?: number };
          const text = (json.message?.content ?? '').trim();
          const totalMs = Number((performance.now() - startMs).toFixed(1));
          return {
            ok: Boolean(text),
            text,
            providerId: 'ollama',
            modelId: model.modelId,
            ttftMs: text ? totalMs : null,
            totalMs,
            promptTokens: Number(json.prompt_eval_count ?? estimateTokensApprox(request.prompt)),
            completionTokens: Number(json.eval_count ?? estimateTokensApprox(text)),
            errorCategory: text ? undefined : 'outage',
            errorMessage: text ? undefined : 'Ollama returned empty response.',
          };
        }

        if (!res.body) {
          return { ok: false, text: '', providerId: 'ollama', modelId: model.modelId, ttftMs: null, totalMs: Number((performance.now() - startMs).toFixed(1)), promptTokens: 0, completionTokens: 0, errorCategory: 'outage', errorMessage: 'Ollama stream body missing.' };
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        let ttftMs: number | null = null;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            try {
              const obj = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
              const delta = obj.message?.content ?? '';
              if (delta) {
                if (ttftMs === null) {
                  ttftMs = Number((performance.now() - startMs).toFixed(1));
                  request.onFirstToken?.(ttftMs, 'ollama', model.modelId);
                }
                emittedAnyToken = true;
                fullText += delta;
                request.onDelta?.(delta);
              }
            } catch {
              continue;
            }
          }
        }
        const totalMs = Number((performance.now() - startMs).toFixed(1));
        return {
          ok: Boolean(fullText.trim()),
          text: fullText,
          providerId: 'ollama',
          modelId: model.modelId,
          ttftMs: ttftMs ?? totalMs,
          totalMs,
          promptTokens: estimateTokensApprox(request.prompt),
          completionTokens: estimateTokensApprox(fullText),
          errorCategory: fullText.trim() ? undefined : 'outage',
          errorMessage: fullText.trim() ? undefined : 'Ollama emitted no tokens.',
          emittedAnyToken,
        };
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const userCancelled = Boolean(request.signal?.aborted);
        return {
          ok: false,
          text: '',
          providerId: 'ollama',
          modelId: model.modelId,
          ttftMs: null,
          totalMs: Number((performance.now() - startMs).toFixed(1)),
          promptTokens: 0,
          completionTokens: 0,
          errorCategory: userCancelled ? 'cancelled' : isAbort ? 'timeout' : 'outage',
          errorMessage: userCancelled ? 'Request cancelled.' : `Ollama unreachable at ${base}.`,
          emittedAnyToken,
        };
      }
    },
  };

  return {
    gemini: geminiAdapter,
    groq: groqAdapter,
    cerebras: cerebrasAdapter,
    openrouter: openRouterAdapter,
    ollama: ollamaAdapter,
  };
}
