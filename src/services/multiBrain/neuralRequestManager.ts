import crypto from 'node:crypto';
import type {
  BrainId,
  ComplexityLevel,
  FailureKind,
  ModelRuntimeMetrics,
  NeuralManagerSnapshot,
} from '../../types/multiBrain.ts';
import type { ChatHistoryItem, ClassifiedApiError } from '../chatHelpers.ts';
import type { OpenRouterModelInfo } from '../modelManager.ts';
import {
  createOpenRouterCompletion,
  createOpenRouterVisionCompletion,
  streamOpenRouterCompletion,
  type OpenRouterCompletionResult,
  type OpenRouterDiagnostics,
  type OpenRouterToolCall,
  type OpenRouterUsageSnapshot,
} from '../openRouterService.ts';
import { performanceTelemetry } from './performanceTelemetry.ts';

export const PREFERRED_PRIMARY_MODEL = 'prime-intellect/intellect-4:free';

export const FAILOVER_SWITCH_NOTICE =
  'Primary model temporarily unavailable. Switched to an alternative free model.';
export const ALL_FREE_UNAVAILABLE_NOTICE =
  'All available free models are temporarily unavailable. JARVIS is waiting for the next available model.';

const DEFAULT_MAX_CONCURRENCY = 3;
const DEFAULT_CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 64;
const TEMP_RATE_LIMIT_BASE_MS = 30_000;
const TEMP_RATE_LIMIT_MAX_MS = 5 * 60_000;
const DAILY_QUOTA_DEFAULT_COOLDOWN_MS = 60 * 60_000; // 1 hour unless reset header specifies
const PROVIDER_OUTAGE_COOLDOWN_MS = 45_000;
const MODEL_UNAVAILABLE_COOLDOWN_MS = 30 * 60_000;

export interface NeuralBudget {
  maxCalls: number;
  usedCalls: number;
}

export function createCallBudget(maxCalls: number): NeuralBudget {
  return { maxCalls: Math.max(1, Math.min(12, Math.floor(maxCalls))), usedCalls: 0 };
}

export interface NeuralRequestBase {
  scopeKey: string;
  brainId: BrainId;
  apiKey: string | null;
  /** Ordered preferred candidate chain (primary first). */
  candidateModels: string[];
  /** Live OpenRouter catalog for pricing & capability validation. */
  catalog?: OpenRouterModelInfo[];
  freeOnly?: boolean;
  allowPaidFallback?: boolean;
  requireVision?: boolean;
  requireTools?: boolean;
  complexityLevel?: ComplexityLevel;
  systemInstruction: string;
  prompt: string;
  history?: ChatHistoryItem[];
  maxHistoryChars?: number;
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  timeoutMs?: number;
  tools?: unknown[];
  appName?: string;
  siteUrl?: string;
  signal?: AbortSignal;
  /** Set true to enable short-TTL response caching for identical deterministic prompts. */
  cacheable?: boolean;
  /** Optional budget shared across collaborating specialist calls. */
  budget?: NeuralBudget;
  /** Internal tag for telemetry / deduplication scoping. */
  purpose?: string;
}

export interface NeuralCompletionRequest extends NeuralRequestBase {
  mode: 'chat' | 'stream' | 'vision';
  imageDataUrl?: string;
  localContext?: string;
  onDelta?: (chunk: string) => void;
  onFirstToken?: (ttftMs: number, model: string) => void;
  onFailover?: (fromModel: string, toModel: string, notice: string) => void;
}

export type NeuralCompletionResponse =
  | {
      ok: true;
      text: string;
      model: string;
      primaryModel: string | null;
      usage: OpenRouterUsageSnapshot | null;
      usedFallback: boolean;
      failoverNotice: string | null;
      cacheHit?: boolean;
      deduplicated?: boolean;
      ttftMs?: number | null;
      tokensPerSec?: number | null;
      failoverDelayMs?: number;
      elapsedMs: number;
      toolCalls?: OpenRouterToolCall[];
      refusal?: boolean;
      diagnostics?: OpenRouterDiagnostics;
    }
  | {
      ok: false;
      error: ClassifiedApiError;
      primaryModel: string | null;
      attemptedModels: string[];
      failoverNotice: string | null;
      elapsedMs: number;
      diagnostics?: OpenRouterDiagnostics;
    };

export interface TransportAdapter {
  chat: (args: {
    apiKey: string;
    model: string;
    systemInstruction: string;
    prompt: string;
    history: ChatHistoryItem[];
    jsonMode: boolean;
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
    timeoutMs?: number;
    tools?: unknown[];
    appName?: string;
    siteUrl?: string;
    signal?: AbortSignal;
  }) => Promise<OpenRouterCompletionResult>;
  stream: (args: {
    apiKey: string;
    model: string;
    systemInstruction: string;
    prompt: string;
    history: ChatHistoryItem[];
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
    timeoutMs?: number;
    appName?: string;
    siteUrl?: string;
    signal?: AbortSignal;
    onDelta: (chunk: string) => void;
    onFirstToken?: (ttftMs: number, model: string) => void;
  }) => Promise<OpenRouterCompletionResult>;
  vision: (args: {
    apiKey: string;
    model: string;
    prompt: string;
    imageDataUrl: string;
    localContext?: string;
    appName?: string;
    siteUrl?: string;
    timeoutMs?: number;
  }) => Promise<OpenRouterCompletionResult>;
}

const defaultTransport: TransportAdapter = {
  chat: (args) =>
    createOpenRouterCompletion({
      apiKey: args.apiKey,
      model: args.model,
      fallbackModel: null,
      fallbackModels: [],
      systemInstruction: args.systemInstruction,
      prompt: args.prompt,
      history: args.history,
      jsonMode: args.jsonMode,
      temperature: args.temperature,
      maxTokens: args.maxTokens,
      reasoningEffort: args.reasoningEffort,
      timeoutMs: args.timeoutMs,
      tools: args.tools,
      appName: args.appName,
      siteUrl: args.siteUrl,
      signal: args.signal,
    }),
  stream: (args) =>
    streamOpenRouterCompletion({
      apiKey: args.apiKey,
      model: args.model,
      fallbackModel: null,
      fallbackModels: [],
      systemInstruction: args.systemInstruction,
      prompt: args.prompt,
      history: args.history,
      temperature: args.temperature,
      maxTokens: args.maxTokens,
      reasoningEffort: args.reasoningEffort,
      timeoutMs: args.timeoutMs,
      appName: args.appName,
      siteUrl: args.siteUrl,
      signal: args.signal,
      onDelta: args.onDelta,
      onFirstToken: args.onFirstToken,
    }),
  vision: (args) =>
    createOpenRouterVisionCompletion({
      apiKey: args.apiKey,
      model: args.model,
      fallbackModels: [],
      prompt: args.prompt,
      imageDataUrl: args.imageDataUrl,
      localContext: args.localContext,
      appName: args.appName,
      siteUrl: args.siteUrl,
      timeoutMs: args.timeoutMs,
    }),
};

/** Strips accidental API keys, bearer tokens, and private password values before outbound calls. */
export function scrubOutboundSecrets(text: string): string {
  if (!text) return text;
  return text
    .replace(/\bsk-or-v1-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_OPENROUTER_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{20,}/gi, 'Bearer [REDACTED_TOKEN]');
}

/**
 * Compresses conversation history so large context windows are never flooded
 * with stale turns. Keeps the most recent relevant messages within char budget.
 */
export function compressHistoryForRequest(
  history: ChatHistoryItem[] | undefined,
  maxChars = 7_500,
  maxTurns = 14,
): ChatHistoryItem[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const trimmed = history.slice(-maxTurns);
  const out: ChatHistoryItem[] = [];
  let used = 0;
  for (let i = trimmed.length - 1; i >= 0; i--) {
    const item = trimmed[i];
    if (!item || !item.content) continue;
    const clean = scrubOutboundSecrets(item.content.trim());
    const clipped = clean.length > 1_600 ? `${clean.slice(0, 1_400)}…` : clean;
    if (used + clipped.length > maxChars && out.length > 0) break;
    used += clipped.length;
    out.unshift({ ...item, content: clipped });
  }
  return out;
}

/** Classifies upstream failures into actionable cooldown/failover categories. */
export function classifyFailureKind(err: ClassifiedApiError, message?: string): FailureKind {
  const msg = `${err.message} ${message ?? ''}`.toLowerCase();
  if (err.status === 499 || /\bcancelled\b|\baborted\b/.test(msg)) return 'cancelled';
  if (err.code === 'INVALID_API_KEY' || err.status === 401) return 'invalid_key';
  if (
    err.code === 'RATE_LIMITED' ||
    err.status === 429 ||
    /rate limit|too many requests|quota|per-day|limit exceeded/.test(msg)
  ) {
    if (
      /per-day|daily|free-models-per-day|quota exhausted|credits exhausted|billing/.test(msg)
    ) {
      return 'daily_quota';
    }
    return 'rate_limit';
  }
  if (err.code === 'MODEL_NOT_FOUND' || err.status === 404 || /no endpoints found|model not found/.test(msg)) {
    return 'model_unavailable';
  }
  if (/timeout|timed out|etimedout/.test(msg)) return 'timeout';
  if (/streaming error|stream interrupted|stream body/.test(msg)) return 'stream_error';
  if (err.status >= 500 || err.code === 'UPSTREAM_ERROR' || err.code === 'EMPTY_RESPONSE') {
    return 'provider_outage';
  }
  return 'other';
}

export function isModelKnownFree(
  modelId: string,
  catalog?: OpenRouterModelInfo[],
): boolean {
  const entry = catalog?.find((m) => m.id === modelId);
  if (entry) {
    return entry.isFree;
  }
  return modelId === 'openrouter/free' || modelId.endsWith(':free');
}

function getProviderFromModelId(modelId: string): string {
  const idx = modelId.indexOf('/');
  return idx > 0 ? modelId.slice(0, idx) : 'openrouter';
}

interface InternalModelStat extends ModelRuntimeMetrics {
  consecutiveFailures: number;
  cooldownUntilMs: number | null;
  lastErrorAtMs: number | null;
  ttftSamples: number;
  latencySamples: number;
  tpsSamples: number;
  avgTokensPerSec: number | null;
  lastTokensPerSec: number | null;
  lastFailoverDelayMs: number | null;
  toolCallsTotal: number;
  toolCallsSucceeded: number;
}

/**
 * Computes a 0..100 empirical performance score combining measured TTFT,
 * generation speed (tok/s), full response latency, success rate, and tool reliability.
 */
export function computeModelPerformanceScore(stat: {
  attempts: number;
  successes: number;
  avgTtftMs: number | null;
  avgTokensPerSec?: number | null;
  avgLatencyMs: number | null;
  toolCallsTotal?: number;
  toolCallsSucceeded?: number;
}): number {
  if (stat.attempts <= 0) return 50;
  const successRate = stat.successes / stat.attempts;
  const reliabilityPts = successRate * 40;
  const ttftPts =
    stat.avgTtftMs == null
      ? 12
      : stat.avgTtftMs <= 600
        ? 24
        : stat.avgTtftMs <= 1200
          ? 20
          : stat.avgTtftMs <= 2500
            ? 14
            : stat.avgTtftMs <= 5000
              ? 8
              : 3;
  const tpsPts =
    stat.avgTokensPerSec == null
      ? 10
      : stat.avgTokensPerSec >= 60
        ? 20
        : stat.avgTokensPerSec >= 35
          ? 16
          : stat.avgTokensPerSec >= 18
            ? 12
            : stat.avgTokensPerSec >= 8
              ? 7
              : 3;
  const latencyPts =
    stat.avgLatencyMs == null
      ? 5
      : stat.avgLatencyMs <= 2000
        ? 10
        : stat.avgLatencyMs <= 5000
          ? 7
          : stat.avgLatencyMs <= 10000
            ? 4
            : 1;
  const toolPts =
    stat.toolCallsTotal && stat.toolCallsTotal > 0
      ? ((stat.toolCallsSucceeded ?? 0) / stat.toolCallsTotal) * 6
      : 4;
  return Math.max(0, Math.min(100, Math.round(reliabilityPts + ttftPts + tpsPts + latencyPts + toolPts)));
}

interface QueueWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  signal?: AbortSignal;
}

interface CacheEntry {
  value: NeuralCompletionResponse;
  expiresAtMs: number;
}

function backoffWithJitterMs(attempt: number, baseMs = 250, maxMs = 2_000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = Math.floor(Math.random() * Math.min(250, exp * 0.4));
  return exp + jitter;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class NeuralRequestManager {
  private readonly maxConcurrency: number;
  private readonly cacheTtlMs: number;
  private transport: TransportAdapter;
  private nowFn: () => number;
  private inFlightCount = 0;
  private queue: QueueWaiter[] = [];
  private modelStats = new Map<string, InternalModelStat>();
  private inFlightDedup = new Map<string, Promise<NeuralCompletionResponse>>();
  private responseCache = new Map<string, CacheEntry>();

  private totalRequests = 0;
  private succeededRequests = 0;
  private failedRequests = 0;
  private deduplicatedRequests = 0;
  private cacheHits = 0;
  private totalFailovers = 0;
  private paidRejections = 0;
  private primaryModel: string | null = PREFERRED_PRIMARY_MODEL;
  private currentlyActiveModel: string | null = null;
  private lastFailoverNotice: string | null = null;
  private lastFailoverAtIso: string | null = null;
  private lastErrorMessage: string | null = null;
  private accountQuotaUntilMs: number | null = null;
  private accountQuotaReason: string | null = null;

  constructor(options?: {
    maxConcurrency?: number;
    cacheTtlMs?: number;
    transport?: TransportAdapter;
    nowFn?: () => number;
  }) {
    this.maxConcurrency = Math.max(1, options?.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
    this.cacheTtlMs = options?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.transport = options?.transport ?? defaultTransport;
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  /** Used in tests to swap the underlying OpenRouter transport without mocks leaking globally. */
  setTransport(transport: TransportAdapter): void {
    this.transport = transport;
  }

  setPrimaryModel(modelId: string | null): void {
    this.primaryModel = modelId;
  }

  resetState(): void {
    this.modelStats.clear();
    this.inFlightDedup.clear();
    this.responseCache.clear();
    this.totalRequests = 0;
    this.succeededRequests = 0;
    this.failedRequests = 0;
    this.deduplicatedRequests = 0;
    this.cacheHits = 0;
    this.totalFailovers = 0;
    this.paidRejections = 0;
    this.currentlyActiveModel = null;
    this.lastFailoverNotice = null;
    this.lastFailoverAtIso = null;
    this.lastErrorMessage = null;
    this.accountQuotaUntilMs = null;
    this.accountQuotaReason = null;
  }

  private getOrCreateStat(modelId: string, catalog?: OpenRouterModelInfo[]): InternalModelStat {
    let stat = this.modelStats.get(modelId);
    const catInfo = catalog?.find((m) => m.id === modelId);
    if (!stat) {
      stat = {
        model: modelId,
        provider: catInfo?.provider || getProviderFromModelId(modelId),
        isFree: catInfo ? catInfo.isFree : isModelKnownFree(modelId),
        attempts: 0,
        successes: 0,
        failures: 0,
        rateLimits: 0,
        dailyQuotaHits: 0,
        failoversFrom: 0,
        failoversTo: 0,
        avgLatencyMs: null,
        lastLatencyMs: null,
        avgTtftMs: null,
        lastTtftMs: null,
        lastFullResponseMs: null,
        avgTokensPerSec: null,
        lastTokensPerSec: null,
        lastFailoverDelayMs: null,
        toolCallsTotal: 0,
        toolCallsSucceeded: 0,
        performanceScore: 50,
        lastSuccessAtIso: null,
        lastErrorAtIso: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        cooldownUntilMs: null,
        cooldownReason: null,
        status: 'available',
        consecutiveFailures: 0,
        lastErrorAtMs: null,
        ttftSamples: 0,
        latencySamples: 0,
        tpsSamples: 0,
      };
      this.modelStats.set(modelId, stat);
    } else if (catInfo) {
      stat.isFree = catInfo.isFree;
      stat.provider = catInfo.provider || stat.provider;
    }
    return stat;
  }

  private refreshStatStatus(stat: InternalModelStat, now: number): void {
    if (stat.cooldownUntilMs && stat.cooldownUntilMs > now) {
      if (stat.cooldownReason === 'daily_quota') stat.status = 'daily_quota';
      else if (stat.cooldownReason === 'model_unavailable') stat.status = 'unavailable';
      else stat.status = 'cooldown';
    } else {
      stat.cooldownUntilMs = null;
      stat.cooldownReason = null;
      stat.status = 'available';
    }
  }

  isModelInCooldown(modelId: string): boolean {
    const stat = this.modelStats.get(modelId);
    if (!stat) return false;
    this.refreshStatStatus(stat, this.nowFn());
    return stat.cooldownUntilMs !== null && stat.cooldownUntilMs > this.nowFn();
  }

  markModelCooldown(
    modelId: string,
    kind: FailureKind,
    options?: { retryAfterMs?: number | null; errorCode?: string; errorMessage?: string },
  ): void {
    const now = this.nowFn();
    const stat = this.getOrCreateStat(modelId);
    stat.consecutiveFailures += 1;
    stat.lastErrorAtMs = now;
    stat.lastErrorAtIso = new Date(now).toISOString();
    stat.lastErrorCode = options?.errorCode ?? kind.toUpperCase();
    stat.lastErrorMessage = options?.errorMessage ?? kind;

    let cooldownMs = 0;
    if (kind === 'daily_quota') {
      stat.dailyQuotaHits += 1;
      cooldownMs =
        options?.retryAfterMs && options.retryAfterMs > 0
          ? options.retryAfterMs
          : DAILY_QUOTA_DEFAULT_COOLDOWN_MS;
    } else if (kind === 'rate_limit') {
      stat.rateLimits += 1;
      cooldownMs =
        options?.retryAfterMs && options.retryAfterMs > 0
          ? Math.min(TEMP_RATE_LIMIT_MAX_MS, Math.max(5_000, options.retryAfterMs))
          : Math.min(
              TEMP_RATE_LIMIT_MAX_MS,
              TEMP_RATE_LIMIT_BASE_MS * Math.pow(2, Math.min(3, stat.consecutiveFailures - 1)),
            );
    } else if (kind === 'model_unavailable') {
      cooldownMs = MODEL_UNAVAILABLE_COOLDOWN_MS;
    } else if (kind === 'provider_outage' || kind === 'timeout' || kind === 'stream_error') {
      cooldownMs = Math.min(
        5 * 60_000,
        PROVIDER_OUTAGE_COOLDOWN_MS * Math.pow(2, Math.min(3, stat.consecutiveFailures - 1)),
      );
    }

    if (cooldownMs > 0) {
      stat.cooldownUntilMs = now + cooldownMs;
      stat.cooldownReason = kind;
    }
    this.refreshStatStatus(stat, now);
  }

  private recordSuccess(
    modelId: string,
    elapsedMs: number,
    ttftMs: number | null,
    catalog?: OpenRouterModelInfo[],
    meta?: { completionTokens?: number; hadToolCalls?: boolean; failoverDelayMs?: number },
  ): number | null {
    const now = this.nowFn();
    const stat = this.getOrCreateStat(modelId, catalog);
    stat.attempts += 1;
    stat.successes += 1;
    stat.consecutiveFailures = 0;
    stat.cooldownUntilMs = null;
    stat.cooldownReason = null;
    stat.status = 'available';
    stat.lastLatencyMs = Math.round(elapsedMs);
    stat.lastFullResponseMs = Math.round(elapsedMs);
    stat.latencySamples += 1;
    stat.avgLatencyMs =
      stat.avgLatencyMs === null
        ? Math.round(elapsedMs)
        : Math.round(stat.avgLatencyMs * 0.7 + elapsedMs * 0.3);
    if (ttftMs !== null && Number.isFinite(ttftMs)) {
      stat.lastTtftMs = Math.round(ttftMs);
      stat.ttftSamples += 1;
      stat.avgTtftMs =
        stat.avgTtftMs === null
          ? Math.round(ttftMs)
          : Math.round(stat.avgTtftMs * 0.7 + ttftMs * 0.3);
    }
    let measuredTps: number | null = null;
    if (meta?.completionTokens && meta.completionTokens > 0 && elapsedMs > 50) {
      const genMs =
        ttftMs !== null && elapsedMs > ttftMs + 50 ? elapsedMs - ttftMs : elapsedMs;
      measuredTps = Math.round((meta.completionTokens / (genMs / 1000)) * 10) / 10;
      if (Number.isFinite(measuredTps) && measuredTps > 0 && measuredTps < 2000) {
        stat.lastTokensPerSec = measuredTps;
        stat.tpsSamples += 1;
        stat.avgTokensPerSec =
          stat.avgTokensPerSec === null
            ? measuredTps
            : Math.round((stat.avgTokensPerSec * 0.7 + measuredTps * 0.3) * 10) / 10;
      } else {
        measuredTps = null;
      }
    }
    if (meta?.hadToolCalls) {
      stat.toolCallsTotal += 1;
      stat.toolCallsSucceeded += 1;
    }
    if (meta?.failoverDelayMs && meta.failoverDelayMs > 0) {
      stat.lastFailoverDelayMs = Math.round(meta.failoverDelayMs);
    }
    stat.performanceScore = computeModelPerformanceScore(stat);
    stat.lastSuccessAtIso = new Date(now).toISOString();
    this.currentlyActiveModel = modelId;
    return measuredTps;
  }

  private recordFailure(
    modelId: string,
    elapsedMs: number,
    kind: FailureKind,
    err: ClassifiedApiError,
    catalog?: OpenRouterModelInfo[],
    retryAfterMs?: number | null,
  ): void {
    const stat = this.getOrCreateStat(modelId, catalog);
    stat.attempts += 1;
    stat.failures += 1;
    stat.lastLatencyMs = Math.round(elapsedMs);
    stat.lastFullResponseMs = Math.round(elapsedMs);
    if (kind !== 'cancelled') {
      this.markModelCooldown(modelId, kind, {
        retryAfterMs,
        errorCode: err.code,
        errorMessage: err.message,
      });
      this.lastErrorMessage = err.message;
    }
  }

  /**
   * Builds the strict ordered candidate list enforcing:
   * - Free-Only pricing gate (NEVER includes paid models when freeOnly && !allowPaidFallback)
   * - Required capabilities (vision, tools)
   * - Live catalog discovery of additional free models as recovery backups
   * - Skipping models currently in rate-limit / daily-quota cooldown
   */
  resolveEligibleCandidates(params: {
    candidateModels: string[];
    catalog?: OpenRouterModelInfo[];
    freeOnly: boolean;
    allowPaidFallback: boolean;
    requireVision?: boolean;
    requireTools?: boolean;
  }): {
    eligible: string[];
    skippedCooldown: string[];
    rejectedPaid: string[];
  } {
    const now = this.nowFn();
    const enforceFree = params.freeOnly && !params.allowPaidFallback;
    const rawPool: string[] = [];
    const seen = new Set<string>();
    const addCandidate = (id?: string | null) => {
      const clean = (id ?? '').trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        rawPool.push(clean);
      }
    };

    for (const id of params.candidateModels) addCandidate(id);

    // Dynamically expand with live catalog verified free models (never blind unverified names)
    if (Array.isArray(params.catalog) && params.catalog.length > 0) {
      const dynamicFree = params.catalog
        .filter((m) => {
          if (m.isAlias || m.supportsTextOutput === false) return false;
          if (enforceFree && !m.isFree) return false;
          if (params.requireVision && !m.supportsVision) return false;
          if (params.requireTools && !m.supportsTools) return false;
          if (/\b(lyria|whisper|tts|audio-only|embedding|embed|rerank|moderation)\b/i.test(m.id)) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          const rank = (m: OpenRouterModelInfo) => {
            if (m.id === PREFERRED_PRIMARY_MODEL) return 100;
            if (/nemotron-3\.5-lightning/.test(m.id)) return 90;
            if (/nemotron-3-ultra/.test(m.id)) return 85;
            if (/glm-5\.3/.test(m.id)) return 80;
            if (params.requireVision && /super-vl/.test(m.id)) return 95;
            if (m.id === 'openrouter/free') return 40;
            return (m.supportsTools ? 20 : 0) + (m.supportsReasoning ? 15 : 0);
          };
          return rank(b) - rank(a);
        })
        .slice(0, 6);

      for (const m of dynamicFree) addCandidate(m.id);
    }

    if (!params.requireVision) {
      addCandidate('openrouter/free');
    }

    const eligible: string[] = [];
    const skippedCooldown: string[] = [];
    const rejectedPaid: string[] = [];

    for (const id of rawPool) {
      const catEntry = params.catalog?.find((m) => m.id === id);
      const isFree = isModelKnownFree(id, params.catalog);
      if (enforceFree && !isFree) {
        rejectedPaid.push(id);
        this.paidRejections += 1;
        continue;
      }
      if (params.requireVision && catEntry && !catEntry.supportsVision) {
        continue;
      }
      if (params.requireTools && catEntry && !catEntry.supportsTools) {
        continue;
      }

      const stat = this.modelStats.get(id);
      if (stat) {
        this.refreshStatStatus(stat, now);
        if (stat.cooldownUntilMs && stat.cooldownUntilMs > now) {
          skippedCooldown.push(id);
          continue;
        }
      }
      eligible.push(id);
    }

    return { eligible, skippedCooldown, rejectedPaid };
  }

  private async acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new Error('Request cancelled.');
    }
    if (this.inFlightCount < this.maxConcurrency) {
      this.inFlightCount += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const waiter: QueueWaiter = { resolve, reject, signal };
      const onAbort = () => {
        const idx = this.queue.indexOf(waiter);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new Error('Request cancelled while queued.'));
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.queue.push({
        signal,
        resolve: () => {
          signal?.removeEventListener('abort', onAbort);
          this.inFlightCount += 1;
          resolve();
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });
    });
  }

  private releaseSlot(): void {
    this.inFlightCount = Math.max(0, this.inFlightCount - 1);
    const next = this.queue.shift();
    if (next) next.resolve();
  }

  private buildDedupKey(req: NeuralCompletionRequest, compressedHistory: ChatHistoryItem[]): string {
    const hash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          scope: req.scopeKey,
          mode: req.mode,
          brain: req.brainId,
          models: req.candidateModels.slice(0, 3),
          system: req.systemInstruction.slice(0, 600),
          prompt: req.prompt,
          historyTail: compressedHistory.slice(-3).map((h) => `${h.role}:${h.content.slice(0, 160)}`),
          jsonMode: Boolean(req.jsonMode),
        }),
      )
      .digest('hex')
      .slice(0, 24);
    return hash;
  }

  private readCache(key: string): NeuralCompletionResponse | null {
    const entry = this.responseCache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= this.nowFn()) {
      this.responseCache.delete(key);
      return null;
    }
    return entry.value;
  }

  private writeCache(key: string, value: NeuralCompletionResponse): void {
    if (!value.ok) return;
    if (this.responseCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.responseCache.keys().next().value;
      if (oldestKey) this.responseCache.delete(oldestKey);
    }
    this.responseCache.set(key, {
      value,
      expiresAtMs: this.nowFn() + this.cacheTtlMs,
    });
  }

  /**
   * Central entry point for ALL OpenRouter LLM calls across JARVIS Core,
   * specialist brains, background tasks, memory extraction, health probes, and Vision.
   */
  async execute(req: NeuralCompletionRequest): Promise<NeuralCompletionResponse> {
    const startMs = this.nowFn();
    this.totalRequests += 1;
    const freeOnly = req.freeOnly !== false;
    const allowPaidFallback = Boolean(req.allowPaidFallback) && !freeOnly;
    const preferredPrimary = req.candidateModels[0] ?? this.primaryModel ?? null;

    if (!req.apiKey?.trim()) {
      this.failedRequests += 1;
      return {
        ok: false,
        error: {
          status: 503,
          code: 'MISSING_API_KEY',
          message: 'No OpenRouter API key is configured. Add your key in Settings → AI Connections.',
          retryable: false,
        },
        primaryModel: preferredPrimary,
        attemptedModels: [],
        failoverNotice: null,
        elapsedMs: this.nowFn() - startMs,
      };
    }

    if (req.signal?.aborted) {
      return {
        ok: false,
        error: {
          status: 499,
          code: 'UPSTREAM_ERROR',
          message: 'Request cancelled.',
          retryable: false,
        },
        primaryModel: preferredPrimary,
        attemptedModels: [],
        failoverNotice: null,
        elapsedMs: this.nowFn() - startMs,
      };
    }

    if (req.budget && req.budget.usedCalls >= req.budget.maxCalls) {
      this.failedRequests += 1;
      return {
        ok: false,
        error: {
          status: 429,
          code: 'RATE_LIMITED',
          message: `Agent call budget reached (${req.budget.maxCalls} calls). Returning consolidated result.`,
          retryable: false,
        },
        primaryModel: preferredPrimary,
        attemptedModels: [],
        failoverNotice: null,
        elapsedMs: this.nowFn() - startMs,
      };
    }

    const safePrompt = scrubOutboundSecrets(req.prompt);
    const safeSystem = scrubOutboundSecrets(req.systemInstruction);
    const compressedHistory = compressHistoryForRequest(
      req.history,
      req.maxHistoryChars ?? (req.brainId === 'fast' ? 5_500 : 10_000),
    );

    const canDedup = req.mode === 'chat' && !req.onDelta;
    const dedupKey = canDedup ? this.buildDedupKey(req, compressedHistory) : null;

    if (dedupKey && req.cacheable) {
      const cached = this.readCache(dedupKey);
      if (cached && cached.ok) {
        this.cacheHits += 1;
        this.succeededRequests += 1;
        return { ...cached, cacheHit: true, elapsedMs: this.nowFn() - startMs };
      }
    }

    if (dedupKey) {
      const existing = this.inFlightDedup.get(dedupKey);
      if (existing) {
        this.deduplicatedRequests += 1;
        const shared = await existing;
        return shared.ok ? { ...shared, deduplicated: true } : shared;
      }
    }

    const workPromise = this.executeWithQueueAndFailover({
      req,
      safePrompt,
      safeSystem,
      compressedHistory,
      freeOnly,
      allowPaidFallback,
      preferredPrimary,
      startMs,
    });

    if (dedupKey) {
      this.inFlightDedup.set(dedupKey, workPromise);
    }

    try {
      const result = await workPromise;
      if (dedupKey && req.cacheable && result.ok) {
        this.writeCache(dedupKey, result);
      }
      return result;
    } finally {
      if (dedupKey) {
        this.inFlightDedup.delete(dedupKey);
      }
    }
  }

  private async executeWithQueueAndFailover(ctx: {
    req: NeuralCompletionRequest;
    safePrompt: string;
    safeSystem: string;
    compressedHistory: ChatHistoryItem[];
    freeOnly: boolean;
    allowPaidFallback: boolean;
    preferredPrimary: string | null;
    startMs: number;
  }): Promise<NeuralCompletionResponse> {
    const { req, safePrompt, safeSystem, compressedHistory, freeOnly, allowPaidFallback, preferredPrimary, startMs } = ctx;

    const { eligible, skippedCooldown, rejectedPaid } = this.resolveEligibleCandidates({
      candidateModels: req.candidateModels,
      catalog: req.catalog,
      freeOnly,
      allowPaidFallback,
      requireVision: req.requireVision,
      requireTools: req.requireTools,
    });

    // Account-wide free quota circuit breaker: avoids hopping across models when account allowance is gone
    const nowCheck = this.nowFn();
    if (this.accountQuotaUntilMs && this.accountQuotaUntilMs > nowCheck && freeOnly && !allowPaidFallback) {
      this.failedRequests += 1;
      const msg =
        this.accountQuotaReason ||
        'OpenRouter account-wide free quota is temporarily exhausted. Waiting for reset without wasting retries.';
      return {
        ok: false,
        error: {
          status: 429,
          code: 'RATE_LIMITED',
          message: msg,
          retryable: false,
        },
        primaryModel: preferredPrimary,
        attemptedModels: [],
        failoverNotice: msg,
        elapsedMs: nowCheck - startMs,
      };
    }

    if (eligible.length === 0) {
      this.failedRequests += 1;
      const onlyPaidLeft = freeOnly && !allowPaidFallback && rejectedPaid.length > 0 && skippedCooldown.length === 0;
      const msg = onlyPaidLeft
        ? 'Paid models are blocked because Free-Only mode is enabled. No free compatible model is currently available.'
        : ALL_FREE_UNAVAILABLE_NOTICE;
      this.lastErrorMessage = msg;
      return {
        ok: false,
        error: {
          status: onlyPaidLeft ? 403 : 429,
          code: onlyPaidLeft ? 'INVALID_REQUEST' : 'RATE_LIMITED',
          message: msg,
          retryable: !onlyPaidLeft,
        },
        primaryModel: preferredPrimary,
        attemptedModels: skippedCooldown,
        failoverNotice: msg,
        elapsedMs: this.nowFn() - startMs,
      };
    }

    try {
      await this.acquireSlot(req.signal);
    } catch {
      return {
        ok: false,
        error: {
          status: 499,
          code: 'UPSTREAM_ERROR',
          message: 'Request cancelled.',
          retryable: false,
        },
        primaryModel: preferredPrimary,
        attemptedModels: [],
        failoverNotice: null,
        elapsedMs: this.nowFn() - startMs,
      };
    }

    const attemptedModels: string[] = [];
    const retryNotes: string[] = [];
    let lastError: ClassifiedApiError = {
      status: 429,
      code: 'RATE_LIMITED',
      message: ALL_FREE_UNAVAILABLE_NOTICE,
      retryable: true,
    };
    let failoverOccurred = false;
    let failoverNotice: string | null = null;
    let firstAttemptFailAtMs: number | null = null;
    let dailyQuotaHitsThisTurn = 0;

    if (preferredPrimary && skippedCooldown.includes(preferredPrimary) && eligible[0] !== preferredPrimary) {
      failoverOccurred = true;
      failoverNotice = FAILOVER_SWITCH_NOTICE;
    }

    try {
      // Cap total distinct candidate attempts per call to avoid wasting quota
      const maxCandidates = Math.min(eligible.length, req.mode === 'vision' ? 3 : 4);

      for (let i = 0; i < maxCandidates; i++) {
        if (req.signal?.aborted) {
          return {
            ok: false,
            error: {
              status: 499,
              code: 'UPSTREAM_ERROR',
              message: 'Request cancelled.',
              retryable: false,
            },
            primaryModel: preferredPrimary,
            attemptedModels,
            failoverNotice,
            elapsedMs: this.nowFn() - startMs,
          };
        }

        if (req.budget) {
          if (req.budget.usedCalls >= req.budget.maxCalls) {
            break;
          }
          req.budget.usedCalls += 1;
        }

        const model = eligible[i];
        attemptedModels.push(model);

        if (i > 0) {
          const prev = eligible[i - 1];
          this.getOrCreateStat(prev, req.catalog).failoversFrom += 1;
          this.getOrCreateStat(model, req.catalog).failoversTo += 1;
          this.totalFailovers += 1;
          failoverOccurred = true;
          failoverNotice = FAILOVER_SWITCH_NOTICE;
          this.lastFailoverNotice = FAILOVER_SWITCH_NOTICE;
          this.lastFailoverAtIso = new Date(this.nowFn()).toISOString();
          req.onFailover?.(prev, model, FAILOVER_SWITCH_NOTICE);
        }

        let streamedChars = 0;
        let firstTokenMs: number | null = null;
        const callStart = this.nowFn();

        let res: OpenRouterCompletionResult;
        if (req.mode === 'stream' && req.onDelta) {
          res = await this.transport.stream({
            apiKey: req.apiKey!,
            model,
            systemInstruction: safeSystem,
            prompt: safePrompt,
            history: compressedHistory,
            temperature: req.temperature,
            maxTokens: req.maxTokens,
            reasoningEffort: req.reasoningEffort,
            timeoutMs: req.timeoutMs,
            appName: req.appName,
            siteUrl: req.siteUrl,
            signal: req.signal,
            onFirstToken: (ttft, resolved) => {
              firstTokenMs = ttft;
              req.onFirstToken?.(ttft, resolved);
            },
            onDelta: (chunk) => {
              streamedChars += chunk.length;
              req.onDelta!(chunk);
            },
          });
        } else if (req.mode === 'vision' && req.imageDataUrl) {
          res = await this.transport.vision({
            apiKey: req.apiKey!,
            model,
            prompt: safePrompt,
            imageDataUrl: req.imageDataUrl,
            localContext: req.localContext ? scrubOutboundSecrets(req.localContext) : undefined,
            appName: req.appName,
            siteUrl: req.siteUrl,
            timeoutMs: req.timeoutMs,
          });
        } else {
          res = await this.transport.chat({
            apiKey: req.apiKey!,
            model,
            systemInstruction: safeSystem,
            prompt: safePrompt,
            history: compressedHistory,
            jsonMode: Boolean(req.jsonMode),
            temperature: req.temperature,
            maxTokens: req.maxTokens,
            reasoningEffort: req.reasoningEffort,
            timeoutMs: req.timeoutMs,
            tools: req.tools,
            appName: req.appName,
            siteUrl: req.siteUrl,
            signal: req.signal,
          });
        }

        const callElapsed = this.nowFn() - callStart;

        if (res.ok) {
          const usedFallback =
            failoverOccurred ||
            Boolean(preferredPrimary && res.model !== preferredPrimary);
          if (usedFallback && !failoverNotice) {
            failoverNotice = FAILOVER_SWITCH_NOTICE;
            this.lastFailoverNotice = FAILOVER_SWITCH_NOTICE;
            this.lastFailoverAtIso = new Date(this.nowFn()).toISOString();
          }
          const failoverDelayMs =
            firstAttemptFailAtMs !== null ? Math.max(0, Math.round(callStart - firstAttemptFailAtMs)) : 0;
          const measuredTps = this.recordSuccess(res.model, callElapsed, firstTokenMs, req.catalog, {
            completionTokens: res.usage?.completionTokens,
            hadToolCalls: Boolean(res.toolCalls && res.toolCalls.length > 0),
            failoverDelayMs,
          });
          this.succeededRequests += 1;
          return {
            ok: true,
            text: res.text,
            model: res.model,
            primaryModel: preferredPrimary,
            usage: res.usage,
            usedFallback,
            failoverNotice: usedFallback ? failoverNotice : null,
            ttftMs: firstTokenMs,
            tokensPerSec: measuredTps,
            failoverDelayMs,
            elapsedMs: this.nowFn() - startMs,
            toolCalls: res.toolCalls,
            refusal: res.refusal,
            diagnostics: {
              ...(res.diagnostics ?? { attempts: attemptedModels.length, retryNotes }),
              attempts: attemptedModels.length,
              retryNotes: [...retryNotes, ...(res.diagnostics?.retryNotes ?? [])],
            },
          };
        }

        lastError = res.error;
        if (firstAttemptFailAtMs === null) {
          firstAttemptFailAtMs = this.nowFn();
        }
        const kind = classifyFailureKind(res.error);
        const retryAfterMs = (res.diagnostics as (OpenRouterDiagnostics & { retryAfterMs?: number | null }) | undefined)?.retryAfterMs ?? null;
        retryNotes.push(`${model}: ${kind} (${res.error.code})`);
        this.recordFailure(model, callElapsed, kind, res.error, req.catalog, retryAfterMs);

        if (kind === 'daily_quota') {
          dailyQuotaHitsThisTurn += 1;
          const explicitAccountExhausted = /\b(account|credits exhausted|billing|insufficient credits)\b/i.test(
            res.error.message,
          );
          if (explicitAccountExhausted || (freeOnly && !allowPaidFallback && dailyQuotaHitsThisTurn >= 2)) {
            this.accountQuotaUntilMs = this.nowFn() + 15 * 60_000;
            this.accountQuotaReason =
              'OpenRouter account-wide free quota appears temporarily exhausted. Pausing model failover to avoid wasted retries.';
            this.failedRequests += 1;
            return {
              ok: false,
              error: {
                ...res.error,
                message: this.accountQuotaReason,
                retryable: false,
              },
              primaryModel: preferredPrimary,
              attemptedModels,
              failoverNotice: this.accountQuotaReason,
              elapsedMs: this.nowFn() - startMs,
              diagnostics: { attempts: attemptedModels.length, retryNotes },
            };
          }
        }

        if (kind === 'cancelled' || kind === 'invalid_key') {
          this.failedRequests += 1;
          return {
            ok: false,
            error: res.error,
            primaryModel: preferredPrimary,
            attemptedModels,
            failoverNotice,
            elapsedMs: this.nowFn() - startMs,
            diagnostics: { attempts: attemptedModels.length, retryNotes },
          };
        }

        // For streaming, do NOT append a second model's output after tokens were already emitted!
        if (req.mode === 'stream' && streamedChars > 0) {
          this.failedRequests += 1;
          return {
            ok: false,
            error: {
              ...res.error,
              message: `Stream interrupted mid-response (${res.error.message}). Switching models automatically for your next turn.`,
            },
            primaryModel: preferredPrimary,
            attemptedModels,
            failoverNotice,
            elapsedMs: this.nowFn() - startMs,
            diagnostics: { attempts: attemptedModels.length, retryNotes },
          };
        }

        // Brief exponential backoff with jitter before failing over to next distinct free model
        if (i < maxCandidates - 1 && (kind === 'rate_limit' || kind === 'provider_outage' || kind === 'timeout' || kind === 'stream_error')) {
          await sleepAbortable(backoffWithJitterMs(i, 120, 800), req.signal);
        }
      }

      this.failedRequests += 1;
      const exhaustedMessage =
        freeOnly && !allowPaidFallback && lastError.code === 'RATE_LIMITED'
          ? ALL_FREE_UNAVAILABLE_NOTICE
          : lastError.message;
      this.lastErrorMessage = exhaustedMessage;

      return {
        ok: false,
        error: { ...lastError, message: exhaustedMessage },
        primaryModel: preferredPrimary,
        attemptedModels,
        failoverNotice: exhaustedMessage,
        elapsedMs: this.nowFn() - startMs,
        diagnostics: { attempts: attemptedModels.length, retryNotes },
      };
    } finally {
      this.releaseSlot();
    }
  }

  getSnapshot(): NeuralManagerSnapshot {
    const now = this.nowFn();
    const models: ModelRuntimeMetrics[] = [];
    for (const stat of this.modelStats.values()) {
      this.refreshStatStatus(stat, now);
      models.push({
        model: stat.model,
        provider: stat.provider,
        isFree: stat.isFree,
        attempts: stat.attempts,
        successes: stat.successes,
        failures: stat.failures,
        rateLimits: stat.rateLimits,
        dailyQuotaHits: stat.dailyQuotaHits,
        failoversFrom: stat.failoversFrom,
        failoversTo: stat.failoversTo,
        avgLatencyMs: stat.avgLatencyMs,
        lastLatencyMs: stat.lastLatencyMs,
        avgTtftMs: stat.avgTtftMs,
        lastTtftMs: stat.lastTtftMs,
        lastFullResponseMs: stat.lastFullResponseMs,
        avgTokensPerSec: stat.avgTokensPerSec,
        lastTokensPerSec: stat.lastTokensPerSec,
        lastFailoverDelayMs: stat.lastFailoverDelayMs,
        toolCallsTotal: stat.toolCallsTotal,
        toolCallsSucceeded: stat.toolCallsSucceeded,
        performanceScore: computeModelPerformanceScore(stat),
        lastSuccessAtIso: stat.lastSuccessAtIso,
        lastErrorAtIso: stat.lastErrorAtIso,
        lastErrorCode: stat.lastErrorCode,
        lastErrorMessage: stat.lastErrorMessage,
        cooldownUntilMs: stat.cooldownUntilMs,
        cooldownReason: stat.cooldownReason,
        status: stat.status,
      });
    }
    models.sort((a, b) => (b.performanceScore ?? 0) - (a.performanceScore ?? 0) || b.attempts - a.attempts);
    const accountActive = Boolean(this.accountQuotaUntilMs && this.accountQuotaUntilMs > now);
    if (!accountActive) {
      this.accountQuotaUntilMs = null;
      this.accountQuotaReason = null;
    }
    return {
      primaryModel: this.primaryModel,
      currentlyActiveModel: this.currentlyActiveModel,
      queueDepth: this.queue.length,
      inFlight: this.inFlightCount,
      maxConcurrency: this.maxConcurrency,
      totalRequests: this.totalRequests,
      succeededRequests: this.succeededRequests,
      failedRequests: this.failedRequests,
      deduplicatedRequests: this.deduplicatedRequests,
      cacheHits: this.cacheHits,
      totalFailovers: this.totalFailovers,
      paidRejections: this.paidRejections,
      accountQuotaActive: accountActive,
      accountQuotaUntilMs: accountActive ? this.accountQuotaUntilMs : null,
      accountQuotaReason: accountActive ? this.accountQuotaReason : null,
      lastFailoverNotice: this.lastFailoverNotice,
      lastFailoverAtIso: this.lastFailoverAtIso,
      lastErrorMessage: this.lastErrorMessage,
      models,
      telemetry: performanceTelemetry.getSnapshot(),
    };
  }
}

/** Singleton Central Neural Request Manager used across the entire server. */
export const neuralRequestManager = new NeuralRequestManager();
