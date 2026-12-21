/**
 * Compatibility facade forwarding all OpenRouter V2 calls to the single
 * unified central client (`nvidia/nemotron-3.5-super-vl:free`).
 *
 * No model switching, no auto-router, no silent fallback to other LLMs.
 */

import {
  getCentralModelConfig,
  VISION_CENTRAL_MODEL_ID,
} from '../config/visionModelConfig.ts';
import {
  type BrainSpec,
  getBrainById,
} from './multiBrain/brains22.ts';
import {
  callVisionUnifiedModel,
  type VisionMediaAttachment,
  type TokenUsageSnapshot,
} from './visionUnifiedClient.ts';
import type { VisionToolExecutionResult } from './visionToolExecutor.ts';

export interface StreamOpenRouterParams {
  brainId?: string;
  brain?: BrainSpec;
  task: string;
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: VisionMediaAttachment[];
  apiKey?: string;
  isPrivate?: boolean;
  privateApproved?: boolean;
  allowPaid?: boolean;
  useCache?: boolean;
  enableTools?: boolean;
  userId?: string;
  userConfirmedTools?: boolean;
  upstreamUrl?: string;
  ttftTimeoutMs?: number;
  maxRetriesPerModel?: number;
  fetchImpl?: typeof fetch;
  onToken: (delta: string) => void;
  onToolEvent?: (event: VisionToolExecutionResult) => void;
  signal?: AbortSignal;
}

export interface StreamOpenRouterResult {
  content: string;
  model: string;
  brain: string;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  fallbackUsed: boolean;
  attempts: Array<{ model: string; status: string; durationMs: number }>;
  privacyBlocked?: boolean;
  usage?: TokenUsageSnapshot;
  toolResults?: VisionToolExecutionResult[];
}

export async function streamOpenRouterV2(
  params: StreamOpenRouterParams,
): Promise<StreamOpenRouterResult> {
  const brain = params.brain ?? getBrainById(params.brainId ?? 'fast_chat');
  const res = await callVisionUnifiedModel({
    brainId: brain.id,
    brainName: brain.name,
    task: params.task,
    systemPrompt: brain.systemPrompt,
    message: params.message,
    history: params.history,
    attachments: params.attachments,
    apiKey: params.apiKey,
    temperature: brain.temperature,
    isPrivate: params.isPrivate,
    privateApproved: params.privateApproved,
    useCache: params.useCache,
    enableTools: params.enableTools,
    userId: params.userId,
    userConfirmedTools: params.userConfirmedTools,
    stream: true,
    upstreamUrl: params.upstreamUrl,
    ttftTimeoutMs: params.ttftTimeoutMs ?? brain.ttftTimeoutMs,
    maxRetries: params.maxRetriesPerModel,
    fetchImpl: params.fetchImpl,
    onToken: params.onToken,
    onToolEvent: params.onToolEvent,
    signal: params.signal,
  });

  return {
    content: res.content,
    model: res.model,
    brain: res.brain,
    firstTokenMs: res.firstTokenMs,
    totalMs: res.totalMs,
    cacheHit: res.cacheHit,
    cacheSource: res.cacheSource,
    fallbackUsed: false,
    attempts: res.attempts.map((a) => ({
      model: a.model,
      status: a.status,
      durationMs: a.durationMs,
    })),
    privacyBlocked: res.privacyBlocked,
    usage: res.usage,
    toolResults: res.toolResults,
  };
}

export async function testOpenRouterKey(apiKey: string, fetchImpl?: typeof fetch): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
  label?: string;
  modelId?: string;
}> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, message: 'Enter an OpenRouter API key first.', latencyMs: 0 };
  }
  const cfg = getCentralModelConfig();
  const t0 = performance.now();
  const doFetch = fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await doFetch(cfg.keyEndpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Number((performance.now() - t0).toFixed(1));
    if (!res.ok) {
      return {
        ok: false,
        message: res.status === 401 ? 'Invalid OpenRouter API key (401).' : `OpenRouter returned HTTP ${res.status}.`,
        latencyMs,
      };
    }
    const data = (await res.json()) as { data?: { label?: string; limit_remaining?: number | null } };
    const label = data.data?.label || 'Verified';
    return {
      ok: true,
      message: `Connected (${latencyMs} ms). Key status: ${label}. Central model: ${VISION_CENTRAL_MODEL_ID}.`,
      latencyMs,
      label,
      modelId: VISION_CENTRAL_MODEL_ID,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to reach OpenRouter.',
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  }
}
