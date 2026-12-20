/**
 * Intelligent Multi-Provider Orchestration Layer for VISION's 22 Brains.
 *
 * Replaces static hardcoded waterfalls with live multi-factor scoring:
 *   - Task & capability fit (0..35)
 *   - Latency / measured EWMA TTFT (0..25)
 *   - Quality tier (0..20)
 *   - Context window headroom (0..10)
 *   - Health & quota headroom (0..10)
 *   + Priority mode modifier + configurable per-provider weight nudge
 *
 * Enforces:
 *   - Strict ₹0 default spending limit (paid models blocked unless explicitly authorized)
 *   - Privacy gate (private/local_only data never leaves device without explicit consent)
 *   - Deprecated model denylist & live verification before assignment
 *   - Independent per-provider & per-model health/cooldown tracking
 *   - Full conversation context preservation during cross-provider failover
 *   - Parallel specialist brain execution via Promise.allSettled with unified synthesis
 */

import crypto from 'node:crypto';
import { createDefaultAdapters, type AdapterRuntimeOverrides } from './adapters.ts';
import {
  clearProviderCooldowns,
  getHealthSnapshot,
  getProviderPolicy,
  getSpendTotalsInr,
  listAllHealthSnapshots,
  listDiscoveredModels,
  recordDiagnosticEntry,
  recordHealthFailure,
  recordHealthSuccess,
  replaceProviderModels,
} from './providerStore.ts';
import {
  ALL_PROVIDER_IDS,
  PROVIDER_DISPLAY_META,
  USD_TO_INR_ESTIMATE,
  isDeprecatedModel,
  isPaidOnlyGeminiModel,
  type OrchestratorRequest,
  type OrchestratorResponse,
  type ProviderAdapter,
  type ProviderHealthStatus,
  type ProviderId,
  type ProviderModelDescriptor,
  type ProviderPolicy,
  type ScoringBreakdown,
  type TaskKind,
} from './types.ts';

function estimatePromptTokens(req: OrchestratorRequest): number {
  const histChars = (req.history ?? []).reduce((acc, h) => acc + (h?.content?.length ?? 0), 0);
  const totalChars = (req.systemInstruction?.length ?? 0) + histChars + (req.prompt?.length ?? 0);
  return Math.max(64, Math.ceil(totalChars / 4) + 512);
}

function estimateCost(
  model: ProviderModelDescriptor,
  promptTokens: number,
  completionTokens: number,
): { usd: number; inr: number } {
  if (model.isFree || (model.promptPricePerM === 0 && model.completionPricePerM === 0)) {
    return { usd: 0, inr: 0 };
  }
  const usd = Number(
    (
      (promptTokens / 1_000_000) * model.promptPricePerM +
      (completionTokens / 1_000_000) * model.completionPricePerM
    ).toFixed(6),
  );
  const inr = Number((usd * USD_TO_INR_ESTIMATE).toFixed(4));
  return { usd, inr };
}

function computeTaskFit(model: ProviderModelDescriptor, task: TaskKind, requireVision: boolean): number {
  let score = 18;
  const lower = model.modelId.toLowerCase();

  if (requireVision || task === 'vision') {
    if (!model.supportsVision) return -999; // hard disqualification
    score += model.providerId === 'gemini' ? 16 : 12;
  }

  switch (task) {
    case 'chat':
    case 'routing':
      if (model.providerId === 'groq' || model.providerId === 'cerebras') score += 13;
      else if (model.providerId === 'gemini' && /helium|flash-lite/.test(lower)) score += 12;
      else if (model.providerId === 'ollama') score += 8;
      else score += 7;
      break;
    case 'reasoning':
    case 'planning':
    case 'math':
      if (model.supportsReasoning) score += 10;
      if (model.providerId === 'gemini') score += 7;
      else if (/intellect-4|ultra|120b|70b|qwen-3\.8|glm-5\.3/.test(lower)) score += 6;
      break;
    case 'coding':
    case 'debugging':
      if (/coder|flint|glm-5|qwen-3\.8|intellect|70b|120b|gemini-helium|gemini-4/.test(lower)) score += 14;
      else score += 6;
      break;
    case 'research':
    case 'summarization':
      if (model.contextLength >= 128_000) score += 9;
      if (model.providerId === 'gemini') score += 8;
      else if (model.providerId === 'openrouter' && /ultra|intellect/.test(lower)) score += 6;
      break;
    case 'translation':
    case 'writing':
      if (model.providerId === 'gemini') score += 14; // strong EN/HI/UR/AS
      else if (model.providerId === 'cerebras' || model.providerId === 'groq') score += 9;
      else score += 7;
      break;
    case 'private':
      score += model.providerId === 'ollama' ? 17 : -10;
      break;
  }

  return Math.max(0, Math.min(35, score));
}

export class MultiProviderOrchestrator {
  private readonly adapters: Record<ProviderId, ProviderAdapter>;
  private readonly nowFn: () => number;

  constructor(options?: AdapterRuntimeOverrides & { nowFn?: () => number }) {
    this.adapters = createDefaultAdapters(options);
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  getAdapter(providerId: ProviderId): ProviderAdapter {
    return this.adapters[providerId];
  }

  /**
   * Discovers and verifies available models dynamically across all enabled/configured providers.
   * Filters out deprecated model IDs automatically before storing them in SQLite.
   */
  async discoverAll(
    scopeKey: string,
    options?: { forceClearCooldowns?: boolean; timeoutMs?: number },
  ): Promise<{
    results: Record<
      ProviderId,
      { ok: boolean; count: number; latencyMs: number; configured: boolean; enabled: boolean; error?: string }
    >;
    totalVerifiedModels: number;
  }> {
    const policy = getProviderPolicy(scopeKey);
    if (options?.forceClearCooldowns) {
      clearProviderCooldowns(scopeKey);
    }

    const entries = await Promise.all(
      ALL_PROVIDER_IDS.map(async (providerId) => {
        const adapter = this.adapters[providerId];
        const enabled = policy.enabledProviders[providerId] !== false;
        const configured = adapter.isConfigured(scopeKey, policy);
        if (!enabled || !configured) {
          replaceProviderModels(scopeKey, providerId, []);
          return [
            providerId,
            {
              ok: false,
              count: 0,
              latencyMs: 0,
              configured,
              enabled,
              error: !enabled ? 'Disabled by policy' : 'Credentials not configured',
            },
          ] as const;
        }

        const res = await adapter.discoverModels(scopeKey, policy, options?.timeoutMs);
        if (res.ok) {
          const clean = res.models.filter((m) => !isDeprecatedModel(m.modelId) && m.verified);
          replaceProviderModels(scopeKey, providerId, clean);
          recordHealthSuccess({
            scopeKey,
            providerId,
            modelId: '__provider__',
            ttftMs: null,
            totalMs: res.latencyMs,
            nowMs: this.nowFn(),
          });
          return [
            providerId,
            { ok: true, count: clean.length, latencyMs: res.latencyMs, configured: true, enabled: true },
          ] as const;
        }

        if (res.errorCategory) {
          recordHealthFailure({
            scopeKey,
            providerId,
            modelId: '__provider__',
            category: res.errorCategory,
            errorMessage: res.error ?? 'Discovery failed',
            totalMs: res.latencyMs,
            nowMs: this.nowFn(),
          });
        }
        return [
          providerId,
          { ok: false, count: 0, latencyMs: res.latencyMs, configured: true, enabled: true, error: res.error },
        ] as const;
      }),
    );

    const results = Object.fromEntries(entries) as Record<
      ProviderId,
      { ok: boolean; count: number; latencyMs: number; configured: boolean; enabled: boolean; error?: string }
    >;
    const totalVerifiedModels = Object.values(results).reduce((acc, r) => acc + r.count, 0);
    return { results, totalVerifiedModels };
  }

  /**
   * Computes ranked candidate `(provider, model)` scores dynamically based on task fit,
   * measured latency, quality, context headroom, health/cooldown state, privacy, and ₹0 spend cap.
   */
  rankCandidates(
    scopeKey: string,
    request: OrchestratorRequest,
  ): {
    ranked: Array<{ model: ProviderModelDescriptor; score: ScoringBreakdown }>;
    privacyBlocked: boolean;
    budgetBlocked: boolean;
    blockedReason: string | null;
  } {
    const nowMs = this.nowFn();
    const policy: ProviderPolicy = getProviderPolicy(scopeKey);
    const allModels = listDiscoveredModels(scopeKey);
    const neededTokens = estimatePromptTokens(request);
    const isPrivateTurn =
      request.privacy === 'local_only' ||
      (request.privacy === 'private' && policy.localOnlyWhenPrivate);
    const mustStayLocal =
      (isPrivateTurn && !request.privateApproved) || policy.routingMode === 'local_only';

    const startOfDayMs = new Date(nowMs).setUTCHours(0, 0, 0, 0);
    const spendToday = getSpendTotalsInr(scopeKey, startOfDayMs);
    const paidAllowedForTurn =
      (policy.allowPaidInference && policy.spendCapInr > 0 && spendToday.totalInr < policy.spendCapInr) ||
      Boolean(request.paidApproved);

    const override = policy.brainOverrides[request.brainId];
    const prefProvider = request.preferredProvider ?? override?.providerId;
    const prefModel = request.preferredModel ?? override?.modelId;

    let rejectedPaidCount = 0;
    let rejectedCloudPrivacyCount = 0;
    const ranked: Array<{ model: ProviderModelDescriptor; score: ScoringBreakdown }> = [];

    for (const model of allModels) {
      if (model.deprecated || !model.verified || isDeprecatedModel(model.modelId)) continue;
      if (policy.enabledProviders[model.providerId] === false) continue;

      const adapter = this.adapters[model.providerId];
      if (!adapter.isConfigured(scopeKey, policy)) continue;

      const isLocal = PROVIDER_DISPLAY_META[model.providerId].isLocal;
      if (mustStayLocal && !isLocal) {
        rejectedCloudPrivacyCount += 1;
        continue;
      }

      const isPaidModel = !model.isFree || (model.providerId === 'gemini' && isPaidOnlyGeminiModel(model.modelId));
      if (isPaidModel && !paidAllowedForTurn) {
        rejectedPaidCount += 1;
        continue;
      }

      if (request.requireTools && !model.supportsTools) continue;

      const taskFit = computeTaskFit(model, request.task, Boolean(request.requireVision));
      if (taskFit < 0) continue; // disqualified (e.g., vision required)

      // Check provider & model cooldowns independently
      const pHealth = getHealthSnapshot(scopeKey, model.providerId, '__provider__', nowMs);
      const mHealth = getHealthSnapshot(scopeKey, model.providerId, model.modelId, nowMs);
      if (
        pHealth.status === 'auth_error' ||
        (pHealth.cooldownUntilMs !== null && pHealth.cooldownUntilMs > nowMs) ||
        (mHealth.cooldownUntilMs !== null && mHealth.cooldownUntilMs > nowMs)
      ) {
        continue;
      }

      // Measured EWMA TTFT overrides static speed hint once real latency data exists
      let latency = model.speedHint;
      const measuredTtft = mHealth.avgTtftMs ?? pHealth.avgTtftMs;
      if (measuredTtft !== null) {
        if (measuredTtft <= 350) latency = 25;
        else if (measuredTtft <= 700) latency = 22;
        else if (measuredTtft <= 1300) latency = 18;
        else if (measuredTtft <= 2500) latency = 13;
        else latency = 7;
      }

      const quality = Math.max(1, Math.min(20, model.qualityTier));

      let contextHeadroom = 5;
      if (model.contextLength < neededTokens) continue; // hard context check
      if (model.contextLength >= neededTokens * 8) contextHeadroom = 10;
      else if (model.contextLength >= neededTokens * 4) contextHeadroom = 8;
      else if (model.contextLength >= neededTokens * 2) contextHeadroom = 6;
      else contextHeadroom = 3;

      let healthQuota = 8;
      if (mHealth.successes > 0) {
        const rate = mHealth.successes / Math.max(1, mHealth.attempts);
        healthQuota = Math.round(rate * 10);
      } else if (pHealth.status === 'healthy') {
        healthQuota = 9;
      } else if (pHealth.status === 'degraded') {
        healthQuota = 4;
      }
      if (pHealth.quotaRemaining !== null && pHealth.quotaRemaining < 5) {
        healthQuota = Math.max(1, healthQuota - 4);
      }

      let priorityBonus = 0;
      if (policy.routingMode === 'fastest') {
        priorityBonus += Math.round(latency * 0.6) - Math.round(quality * 0.2);
      } else if (policy.routingMode === 'quality') {
        priorityBonus += Math.round(quality * 0.7) + Math.round(taskFit * 0.2);
      } else if (policy.routingMode === 'privacy_first') {
        priorityBonus += isLocal ? 20 : 0;
      }

      if (prefProvider && model.providerId === prefProvider) priorityBonus += 12;
      if (prefModel && model.modelId === prefModel) priorityBonus += 25;

      const weightNudge = policy.providerWeights[model.providerId] ?? 0;
      const totalScore = Number(
        (taskFit + latency + quality + contextHeadroom + healthQuota + priorityBonus + weightNudge).toFixed(1),
      );

      ranked.push({
        model,
        score: {
          providerId: model.providerId,
          modelId: model.modelId,
          taskFit,
          latency,
          quality,
          contextHeadroom,
          healthQuota,
          priorityBonus,
          weightNudge,
          totalScore,
          isFree: !isPaidModel,
          reason: `fit=${taskFit} lat=${latency} qual=${quality} ctx=${contextHeadroom} health=${healthQuota}${weightNudge ? ` w=${weightNudge}` : ''}`,
        },
      });
    }

    ranked.sort((a, b) => b.score.totalScore - a.score.totalScore);

    let privacyBlocked = false;
    let budgetBlocked = false;
    let blockedReason: string | null = null;
    if (ranked.length === 0) {
      if (mustStayLocal && rejectedCloudPrivacyCount > 0) {
        privacyBlocked = true;
        blockedReason =
          policy.routingMode === 'local_only'
            ? 'Local-Only mode is active and Ollama has no reachable model loaded.'
            : 'Private data is locked on-device and no local Ollama model is reachable. Approve cloud access or start Ollama.';
      } else if (!paidAllowedForTurn && rejectedPaidCount > 0) {
        budgetBlocked = true;
        blockedReason =
          policy.spendCapInr === 0
            ? '₹0 spend limit is enforced and only paid models remain available.'
            : `Daily spend cap (₹${policy.spendCapInr}) reached.`;
      }
    }

    return { ranked, privacyBlocked, budgetBlocked, blockedReason };
  }

  /**
   * Executes a single request across the ranked candidate pool with automatic
   * context-preserving failover on 429, 401/403, timeout, and 5xx errors.
   */
  async execute(request: OrchestratorRequest): Promise<OrchestratorResponse> {
    const overallStart = this.nowFn();
    const policy = getProviderPolicy(request.scopeKey);
    const { ranked, privacyBlocked, budgetBlocked, blockedReason } = this.rankCandidates(
      request.scopeKey,
      request,
    );

    if (ranked.length === 0) {
      return {
        ok: false,
        text: '',
        providerId: null,
        modelId: null,
        ttftMs: null,
        totalMs: Number((this.nowFn() - overallStart).toFixed(1)),
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        estimatedCostInr: 0,
        usedFailover: false,
        failoverChain: [],
        failoverReason: blockedReason,
        privacyBlocked,
        budgetBlocked,
        scoreBreakdown: null,
        errorCode: privacyBlocked
          ? 'PRIVACY_BLOCKED'
          : budgetBlocked
            ? 'BUDGET_BLOCKED'
            : 'NO_HEALTHY_PROVIDER',
        errorMessage:
          blockedReason ||
          'No healthy verified provider/model is available. Run "Discover & Verify Models" or check provider keys.',
      };
    }

    const maxAttempts = Math.min(ranked.length, 6);
    const failoverChain: string[] = [];
    let lastError = 'All eligible providers failed.';
    let failoverReason: string | null = null;
    let lastCategory: string | undefined;

    for (let i = 0; i < maxAttempts; i += 1) {
      const candidate = ranked[i];
      const tag = `${candidate.model.providerId}:${candidate.model.modelId}`;
      failoverChain.push(tag);

      if (i > 0 && failoverReason) {
        const prev = ranked[i - 1];
        request.onFailover?.(
          { providerId: prev.model.providerId, modelId: prev.model.modelId },
          { providerId: candidate.model.providerId, modelId: candidate.model.modelId },
          failoverReason,
        );
      }

      const adapter = this.adapters[candidate.model.providerId];
      const res = await adapter.invoke({
        scopeKey: request.scopeKey,
        policy,
        model: candidate.model,
        request,
      });

      if (res.ok) {
        recordHealthSuccess({
          scopeKey: request.scopeKey,
          providerId: res.providerId,
          modelId: res.modelId,
          ttftMs: res.ttftMs,
          totalMs: res.totalMs,
          quotaRemaining: res.quotaRemaining,
          quotaResetAtIso: res.quotaResetAtIso,
          nowMs: this.nowFn(),
        });

        const cost = estimateCost(candidate.model, res.promptTokens, res.completionTokens);
        const totalMs = Number((this.nowFn() - overallStart).toFixed(1));
        recordDiagnosticEntry(request.scopeKey, {
          brainId: request.brainId,
          task: request.task,
          providerId: res.providerId,
          modelId: res.modelId,
          ok: true,
          ttftMs: res.ttftMs,
          totalMs,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          estimatedCostUsd: cost.usd,
          estimatedCostInr: cost.inr,
          failoverChain,
          failoverReason: i > 0 ? failoverReason : null,
          privacyGate: request.privacy ?? 'public',
          parallelGroupId: request.parallelGroupId ?? null,
          errorMessage: null,
        });

        return {
          ok: true,
          text: res.text,
          providerId: res.providerId,
          modelId: res.modelId,
          ttftMs: res.ttftMs,
          totalMs,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          estimatedCostUsd: cost.usd,
          estimatedCostInr: cost.inr,
          usedFailover: i > 0,
          failoverChain,
          failoverReason: i > 0 ? failoverReason : null,
          privacyBlocked: false,
          budgetBlocked: false,
          scoreBreakdown: candidate.score,
        };
      }

      lastCategory = res.errorCategory;
      lastError = res.errorMessage ?? `${tag} failed`;
      failoverReason = `${tag} → ${res.errorCategory ?? 'error'}: ${lastError.slice(0, 100)}`;

      if (res.errorCategory) {
        recordHealthFailure({
          scopeKey: request.scopeKey,
          providerId: res.providerId,
          modelId: res.modelId,
          category: res.errorCategory,
          errorMessage: lastError,
          totalMs: res.totalMs,
          retryAfterMs: res.retryAfterMs,
          quotaRemaining: res.quotaRemaining,
          quotaResetAtIso: res.quotaResetAtIso,
          nowMs: this.nowFn(),
        });
      }

      // Never stitch partial tokens across two different models mid-stream, and stop on user cancel
      if (res.errorCategory === 'cancelled' || res.emittedAnyToken) {
        break;
      }
    }

    const totalMs = Number((this.nowFn() - overallStart).toFixed(1));
    const lastTried = ranked[Math.min(maxAttempts - 1, failoverChain.length - 1)];
    recordDiagnosticEntry(request.scopeKey, {
      brainId: request.brainId,
      task: request.task,
      providerId: lastTried.model.providerId,
      modelId: lastTried.model.modelId,
      ok: false,
      ttftMs: null,
      totalMs,
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostUsd: 0,
      estimatedCostInr: 0,
      failoverChain,
      failoverReason,
      privacyGate: request.privacy ?? 'public',
      parallelGroupId: request.parallelGroupId ?? null,
      errorMessage: lastError,
    });

    return {
      ok: false,
      text: '',
      providerId: null,
      modelId: null,
      ttftMs: null,
      totalMs,
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostUsd: 0,
      estimatedCostInr: 0,
      usedFailover: failoverChain.length > 1,
      failoverChain,
      failoverReason,
      privacyBlocked: false,
      budgetBlocked: false,
      scoreBreakdown: null,
      errorCode: lastCategory?.toUpperCase() || 'PROVIDER_ERROR',
      errorMessage: lastError,
    };
  }

  /**
   * Executes multiple specialist brains concurrently (e.g., Planner + Coder + Safety Guard)
   * across potentially different optimal providers, bounded with Promise.allSettled.
   */
  async executeParallelBrains(params: {
    scopeKey: string;
    branches: Array<Omit<OrchestratorRequest, 'scopeKey' | 'parallelGroupId' | 'stream' | 'onDelta'>>;
    signal?: AbortSignal;
  }): Promise<{
    parallelGroupId: string;
    totalMs: number;
    results: Array<{
      brainId: string;
      task: TaskKind;
      response: OrchestratorResponse;
    }>;
  }> {
    const startMs = this.nowFn();
    const parallelGroupId = `par-${crypto.randomUUID().slice(0, 8)}`;
    const safeBranches = params.branches.slice(0, 4);

    const settled = await Promise.allSettled(
      safeBranches.map(async (b) => {
        const response = await this.execute({
          ...b,
          scopeKey: params.scopeKey,
          parallelGroupId,
          stream: false,
          signal: params.signal,
        });
        return { brainId: b.brainId, task: b.task, response };
      }),
    );

    const results = settled.map((s, idx) =>
      s.status === 'fulfilled'
        ? s.value
        : {
            brainId: safeBranches[idx].brainId,
            task: safeBranches[idx].task,
            response: {
              ok: false,
              text: '',
              providerId: null,
              modelId: null,
              ttftMs: null,
              totalMs: 0,
              promptTokens: 0,
              completionTokens: 0,
              estimatedCostUsd: 0,
              estimatedCostInr: 0,
              usedFailover: false,
              failoverChain: [],
              failoverReason: null,
              privacyBlocked: false,
              budgetBlocked: false,
              scoreBreakdown: null,
              errorCode: 'BRANCH_ERROR',
              errorMessage: s.reason instanceof Error ? s.reason.message : 'Parallel branch failed.',
            } satisfies OrchestratorResponse,
          },
    );

    return {
      parallelGroupId,
      totalMs: Number((this.nowFn() - startMs).toFixed(1)),
      results,
    };
  }

  /**
   * Builds the full provider status summary for Settings & Diagnostics UI.
   */
  getStatusSummary(scopeKey: string) {
    const nowMs = this.nowFn();
    const policy = getProviderPolicy(scopeKey);
    const models = listDiscoveredModels(scopeKey);
    const healthRows = listAllHealthSnapshots(scopeKey, nowMs);
    const startOfDayMs = new Date(nowMs).setUTCHours(0, 0, 0, 0);
    const spendToday = getSpendTotalsInr(scopeKey, startOfDayMs);

    const providers = ALL_PROVIDER_IDS.map((providerId) => {
      const meta = PROVIDER_DISPLAY_META[providerId];
      const configured = this.adapters[providerId].isConfigured(scopeKey, policy);
      const enabled = policy.enabledProviders[providerId] !== false;
      const pHealth =
        healthRows.find((h) => h.providerId === providerId && h.modelId === '__provider__') ??
        getHealthSnapshot(scopeKey, providerId, '__provider__', nowMs);
      const pModels = models.filter((m) => m.providerId === providerId);

      let status: ProviderHealthStatus = pHealth.status;
      if (!configured) status = 'unconfigured';
      else if (pModels.length === 0 && pHealth.status === 'unconfigured') status = 'degraded';
      else if (pHealth.cooldownUntilMs && pHealth.cooldownUntilMs > nowMs && status !== 'auth_error') {
        status = pHealth.rateLimitHits > 0 ? 'rate_limited' : 'cooldown';
      }

      return {
        id: providerId,
        name: meta.name,
        role: meta.role,
        isLocal: meta.isLocal,
        keySource: meta.keySource,
        configured,
        enabled,
        weight: policy.providerWeights[providerId] ?? 0,
        status,
        discoveredCount: pModels.length,
        freeCount: pModels.filter((m) => m.isFree).length,
        paidCount: pModels.filter((m) => !m.isFree).length,
        avgTtftMs: pHealth.avgTtftMs,
        avgTotalMs: pHealth.avgTotalMs,
        attempts: pHealth.attempts,
        successes: pHealth.successes,
        failures: pHealth.failures,
        rateLimitHits: pHealth.rateLimitHits,
        dailyQuotaHits: pHealth.dailyQuotaHits,
        authErrors: pHealth.authErrors,
        quotaRemaining: pHealth.quotaRemaining,
        cooldownUntilMs: pHealth.cooldownUntilMs,
        cooldownReason: pHealth.cooldownReason,
        lastErrorMessage: pHealth.lastErrorMessage,
        models: pModels.slice(0, 25),
      };
    });

    return {
      policy,
      spendToday,
      providers,
      totalVerifiedModels: models.length,
    };
  }
}

/** Singleton Multi-Provider Orchestrator shared across server routes & chat bridges. */
export const multiProviderOrchestrator = new MultiProviderOrchestrator();
