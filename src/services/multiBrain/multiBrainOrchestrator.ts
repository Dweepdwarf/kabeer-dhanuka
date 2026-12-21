import type {
  BrainId,
  BrainTaskEnvelope,
  MultiBrainPreferences,
  MultiBrainTrace,
  OrchestrationStage,
} from '../../types/multiBrain.ts';
import type { OpenRouterModelInfo } from '../modelManager.ts';
import { getBrainDefinition } from './brainRegistry.ts';
import { recordModelOutcome, resolveDynamicRoute } from './dynamicRouter.ts';
import { createCallBudget, neuralRequestManager } from './neuralRequestManager.ts';
import { buildUnifiedPersonalityPrompt } from './personalityLayer.ts';

interface ActiveTaskEntry {
  requestId: string;
  controller: AbortController;
  startedAtMs: number;
  primaryBrain: BrainId;
  stage: OrchestrationStage;
  description: string;
}

const activeTasks = new Map<string, ActiveTaskEntry>();
const recentTraces: MultiBrainTrace[] = [];
const MAX_TRACES = 25;

export function getActiveOrchestrationTasks(): Array<{
  requestId: string;
  primaryBrain: BrainId;
  stage: OrchestrationStage;
  description: string;
  elapsedMs: number;
}> {
  const now = Date.now();
  return Array.from(activeTasks.values()).map((t) => ({
    requestId: t.requestId,
    primaryBrain: t.primaryBrain,
    stage: t.stage,
    description: t.description,
    elapsedMs: now - t.startedAtMs,
  }));
}

export function getRecentTraces(limit = 15): MultiBrainTrace[] {
  return recentTraces.slice(0, limit);
}

export function cancelOrchestrationTask(requestId?: string): number {
  if (requestId) {
    const entry = activeTasks.get(requestId);
    if (!entry) return 0;
    entry.stage = 'cancelled';
    entry.controller.abort();
    activeTasks.delete(requestId);
    return 1;
  }
  let count = 0;
  for (const entry of activeTasks.values()) {
    entry.stage = 'cancelled';
    entry.controller.abort();
    count++;
  }
  activeTasks.clear();
  return count;
}

function estimateCost(
  model: OpenRouterModelInfo | undefined,
  usage: { promptTokens: number; completionTokens: number } | null,
): number | null {
  if (!model || !usage) return null;
  if (model.promptPricePerMillion === null || model.completionPricePerMillion === null) return null;
  return Number(
    (
      (usage.promptTokens / 1_000_000) * model.promptPricePerMillion +
      (usage.completionTokens / 1_000_000) * model.completionPricePerMillion
    ).toFixed(6),
  );
}

/**
 * Coordinates genuine multi-brain collaboration or side-by-side two-model comparison.
 * Specialist models never talk separately to the user: JARVIS Core synthesizes ONE unified answer.
 */
export async function executeMultiBrainTask(params: {
  requestId?: string;
  prompt: string;
  apiKey: string | null;
  catalog: OpenRouterModelInfo[];
  prefs: MultiBrainPreferences;
  primaryModelFallback: string;
  explicitFallbackModel?: string;
  sharedContext?: string;
  compareTwoModels?: boolean;
  explicitBrain?: BrainId;
  appName?: string;
  siteUrl?: string;
}): Promise<{ ok: true; text: string; trace: MultiBrainTrace } | { ok: false; code: string; error: string; trace?: MultiBrainTrace }> {
  const requestId = params.requestId || `mb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const startTotal = Date.now();
  const controller = new AbortController();

  const route = resolveDynamicRoute({
    prompt: params.prompt,
    catalog: params.catalog,
    prefs: params.prefs,
    primaryModelFallback: params.primaryModelFallback,
    explicitFallbackModel: params.explicitFallbackModel,
    explicitBrain: params.explicitBrain,
  });

  if (!params.apiKey?.trim()) {
    return {
      ok: false,
      code: 'MISSING_API_KEY',
      error: 'No OpenRouter API key is configured. Add your key in Settings → AI Connections.',
    };
  }

  if (!route.selectedModel) {
    return {
      ok: false,
      code: 'NO_COMPATIBLE_MODEL',
      error: route.capabilityGap || 'No compatible OpenRouter model satisfied your active filters.',
    };
  }

  const entry: ActiveTaskEntry = {
    requestId,
    controller,
    startedAtMs: startTotal,
    primaryBrain: route.primaryBrain,
    stage: 'selecting-brain',
    description: params.prompt.slice(0, 90),
  };
  activeTasks.set(requestId, entry);

  const envelopes: BrainTaskEnvelope[] = [];
  const fallbackEvents: string[] = [];
  if (route.fallbackBlockedReason) fallbackEvents.push(route.fallbackBlockedReason);
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let hasUsage = false;
  let totalCostUsd = 0;
  let hasCost = false;

  try {
    const maxSteps = Math.max(1, Math.min(4, params.prefs.maxCollaborationSteps));
    const freeOnly = params.prefs.freeOnly !== false && !params.prefs.allowPaidFallback;
    const budget = createCallBudget(maxSteps + 3);
    const scopeKey = `mb:${requestId}`;

    // Mode A: Two-model comparison requested explicitly
    if (params.compareTwoModels) {
      const eligible = route.candidates.filter((c) => !c.disqualifiedReason);
      const modelA = eligible[0]?.id ?? route.selectedModel;
      const modelB = eligible.find((c) => c.id !== modelA)?.id ?? route.fallbackModel;

      entry.stage = 'analyzing';
      const targets = Array.from(new Set(modelB ? [modelA, modelB] : [modelA]));
      const results = await Promise.all(
        targets.map(async (modelId, idx) => {
          const stepStart = Date.now();
          const res = await neuralRequestManager.execute({
            mode: 'chat',
            scopeKey,
            brainId: route.primaryBrain,
            apiKey: params.apiKey,
            catalog: params.catalog,
            freeOnly,
            allowPaidFallback: Boolean(params.prefs.allowPaidFallback) && !freeOnly,
            candidateModels: [modelId],
            systemInstruction: buildUnifiedPersonalityPrompt({ primaryBrain: route.primaryBrain }),
            prompt: params.sharedContext
              ? `${params.prompt}\n\nAuthorized context:\n${params.sharedContext.slice(0, 1200)}`
              : params.prompt,
            jsonMode: false,
            timeoutMs: 32_000,
            appName: params.appName,
            siteUrl: params.siteUrl,
            signal: controller.signal,
            budget,
            purpose: `compare-slot-${idx + 1}`,
          });
          const elapsed = Date.now() - stepStart;
          const mInfo = params.catalog.find((m) => m.id === modelId);
          recordModelOutcome({
            brainId: route.primaryBrain,
            model: modelId,
            reason: `compare-slot-${idx + 1}`,
            ok: res.ok,
            elapsedMs: elapsed,
            promptTokens: res.ok ? res.usage?.promptTokens : undefined,
            completionTokens: res.ok ? res.usage?.completionTokens : undefined,
            promptPricePerMillion: mInfo?.promptPricePerMillion,
            completionPricePerMillion: mInfo?.completionPricePerMillion,
            errorCode: res.ok ? undefined : res.error.code,
          });
          if (res.ok && res.usage) {
            hasUsage = true;
            totalPromptTokens += res.usage.promptTokens;
            totalCompletionTokens += res.usage.completionTokens;
            const c = estimateCost(mInfo, res.usage);
            if (c !== null) {
              hasCost = true;
              totalCostUsd += c;
            }
          }
          envelopes.push({
            taskId: `${requestId}-cmp-${idx + 1}`,
            brainId: route.primaryBrain,
            brainName: getBrainDefinition(route.primaryBrain).name,
            taskDescription: `Model comparison pass #${idx + 1}`,
            requiredCapabilities: [],
            assignedModel: res.ok ? res.model : modelId,
            status: res.ok ? 'completed' : 'failed',
            confidence: res.ok ? 0.8 : 0,
            summary: res.ok ? res.text.slice(0, 160) : res.error.message,
            resultText: res.ok ? res.text : undefined,
            error: res.ok ? undefined : res.error.message,
            elapsedMs: elapsed,
            usedFallback: false,
          });
          return res;
        }),
      );

      const good = results.filter((r): r is Extract<typeof r, { ok: true }> => r.ok);
      if (good.length === 0) {
        throw new Error('Both comparison models failed to respond.');
      }

      entry.stage = 'verifying';
      const combined =
        good.length === 1
          ? good[0].text
          : `I compared two compatible models for you (${good.map((g) => g.model).join(' vs. ')}):\n\n` +
            `**Consensus & Key Takeaways (${good[0].model}):**\n${good[0].text}\n\n` +
            `**Second Perspective (${good[1].model}):**\n${good[1].text}`;

      const trace: MultiBrainTrace = {
        requestId,
        timestampIso: new Date().toISOString(),
        primaryBrain: route.primaryBrain,
        primaryBrainName: getBrainDefinition(route.primaryBrain).name,
        involvedBrains: [route.primaryBrain],
        selectedModel: good.map((g) => g.model).join(' + '),
        routingReason: 'Explicit two-model comparison requested.',
        stage: 'completed',
        envelopes,
        usedFallback: false,
        fallbackEvents,
        totalElapsedMs: Date.now() - startTotal,
        estimatedCostUsd: hasCost ? Number(totalCostUsd.toFixed(6)) : null,
        tokenUsage: hasUsage
          ? { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens, totalTokens: totalPromptTokens + totalCompletionTokens }
          : null,
        blockedNote: route.capabilityGap,
      };
      recentTraces.unshift(trace);
      if (recentTraces.length > MAX_TRACES) recentTraces.length = MAX_TRACES;
      return { ok: true, text: combined, trace };
    }

    // Mode B: Sequential specialist brain collaboration + JARVIS Core synthesis
    const planBrains: BrainId[] = [route.primaryBrain, ...route.collaboratingBrains].slice(0, maxSteps);
    const intermediateOutputs: string[] = [];
    let finalModelUsed = route.selectedModel;
    let anyFallback = false;

    for (let i = 0; i < planBrains.length; i++) {
      if (controller.signal.aborted) {
        throw new Error('Task cancelled by user.');
      }
      const brainId = planBrains[i];
      const brainDef = getBrainDefinition(brainId);
      entry.stage =
        brainId === 'research'
          ? 'researching'
          : brainId === 'writing' || brainId === 'communication'
            ? 'creating'
            : 'analyzing';

      const stepRoute =
        i === 0
          ? route
          : resolveDynamicRoute({
              prompt: params.prompt,
              catalog: params.catalog,
              prefs: params.prefs,
              primaryModelFallback: params.primaryModelFallback,
              explicitFallbackModel: params.explicitFallbackModel,
              explicitBrain: brainId,
            });
      const stepModel = stepRoute.selectedModel || route.selectedModel;
      const stepStart = Date.now();

      const stepPrompt =
        i === 0
          ? `${params.prompt}${params.sharedContext ? `\n\nAuthorized context:\n${params.sharedContext.slice(0, 1400)}` : ''}`
          : `User goal: ${params.prompt}\n\nPrevious specialist findings:\n${intermediateOutputs.join('\n\n').slice(0, 2200)}\n\nContribute your ${brainDef.name} perspective cleanly and concisely.`;

      const res = await neuralRequestManager.execute({
        mode: 'chat',
        scopeKey,
        brainId,
        apiKey: params.apiKey,
        catalog: params.catalog,
        freeOnly,
        allowPaidFallback: Boolean(params.prefs.allowPaidFallback) && !freeOnly,
        candidateModels: [
          stepModel,
          ...(stepRoute.fallbackModels ?? []),
          ...(stepRoute.fallbackModel ? [stepRoute.fallbackModel] : []),
        ],
        systemInstruction: buildUnifiedPersonalityPrompt({
          primaryBrain: brainId,
          collaboratingBrains: planBrains.filter((b) => b !== brainId),
        }),
        prompt: stepPrompt,
        jsonMode: false,
        timeoutMs: 32_000,
        appName: params.appName,
        siteUrl: params.siteUrl,
        signal: controller.signal,
        budget,
        purpose: `specialist_${brainId}`,
      });

      const elapsed = Date.now() - stepStart;
      const mInfo = params.catalog.find((m) => m.id === (res.ok ? res.model : stepModel));
      recordModelOutcome({
        brainId,
        model: res.ok ? res.model : stepModel,
        previousModel: i > 0 ? finalModelUsed : null,
        reason: stepRoute.routingReason,
        ok: res.ok,
        elapsedMs: elapsed,
        usedFallback: res.ok ? res.usedFallback : false,
        promptTokens: res.ok ? res.usage?.promptTokens : undefined,
        completionTokens: res.ok ? res.usage?.completionTokens : undefined,
        promptPricePerMillion: mInfo?.promptPricePerMillion,
        completionPricePerMillion: mInfo?.completionPricePerMillion,
        errorCode: res.ok ? undefined : res.error.code,
      });

      if (!res.ok) {
        envelopes.push({
          taskId: `${requestId}-${brainId}`,
          brainId,
          brainName: brainDef.name,
          taskDescription: brainDef.role,
          requiredCapabilities: brainDef.requiredCapabilities,
          assignedModel: stepModel,
          status: 'failed',
          confidence: 0,
          summary: res.error.message,
          error: res.error.message,
          elapsedMs: elapsed,
          usedFallback: false,
        });
        if (i === 0) {
          return { ok: false, code: res.error.code, error: res.error.message };
        }
        fallbackEvents.push(`${brainDef.name} skipped after error: ${res.error.message}`);
        continue;
      }

      if (res.usedFallback) {
        anyFallback = true;
        fallbackEvents.push(`${brainDef.name} fell back to ${res.model}.`);
      }
      finalModelUsed = res.model;
      if (res.usage) {
        hasUsage = true;
        totalPromptTokens += res.usage.promptTokens;
        totalCompletionTokens += res.usage.completionTokens;
        const c = estimateCost(mInfo, res.usage);
        if (c !== null) {
          hasCost = true;
          totalCostUsd += c;
        }
      }

      intermediateOutputs.push(`[${brainDef.name}]\n${res.text}`);
      envelopes.push({
        taskId: `${requestId}-${brainId}`,
        brainId,
        brainName: brainDef.name,
        taskDescription: brainDef.role,
        requiredCapabilities: brainDef.requiredCapabilities,
        assignedModel: res.model,
        status: 'completed',
        confidence: 0.85,
        summary: res.text.slice(0, 180),
        resultText: res.text,
        elapsedMs: elapsed,
        usedFallback: res.usedFallback,
        followUpBrains: i < planBrains.length - 1 ? [planBrains[i + 1]] : [],
      });
    }

    // Final unified JARVIS Core synthesis when multiple brains contributed
    let finalText = envelopes.find((e) => e.resultText)?.resultText ?? '';
    if (intermediateOutputs.length > 1) {
      entry.stage = 'verifying';
      const synth = await neuralRequestManager.execute({
        mode: 'chat',
        scopeKey,
        brainId: route.primaryBrain,
        apiKey: params.apiKey,
        catalog: params.catalog,
        freeOnly,
        allowPaidFallback: Boolean(params.prefs.allowPaidFallback) && !freeOnly,
        candidateModels: [
          route.selectedModel,
          ...(route.fallbackModels ?? []),
          ...(route.fallbackModel ? [route.fallbackModel] : []),
        ],
        systemInstruction: buildUnifiedPersonalityPrompt({
          primaryBrain: route.primaryBrain,
          collaboratingBrains: planBrains.slice(1),
        }),
        prompt: `Synthesize the following specialist contributions into ONE cohesive, well-structured answer spoken as JARVIS. Remove duplication, note any uncertainty or missing external tool honestly, and do not expose internal bracket labels.\n\nUser request: ${params.prompt}\n\n${intermediateOutputs.join('\n\n')}`,
        jsonMode: false,
        timeoutMs: 32_000,
        appName: params.appName,
        siteUrl: params.siteUrl,
        signal: controller.signal,
        budget,
        purpose: 'core_synthesis',
      });
      if (synth.ok) {
        finalText = synth.text;
        finalModelUsed = synth.model;
        if (synth.usage) {
          hasUsage = true;
          totalPromptTokens += synth.usage.promptTokens;
          totalCompletionTokens += synth.usage.completionTokens;
        }
      }
    }

    if (route.capabilityGap && !finalText.toLowerCase().includes('not connected')) {
      finalText = `${finalText}\n\nNote: ${route.capabilityGap}`;
    }

    const trace: MultiBrainTrace = {
      requestId,
      timestampIso: new Date().toISOString(),
      primaryBrain: route.primaryBrain,
      primaryBrainName: getBrainDefinition(route.primaryBrain).name,
      involvedBrains: planBrains,
      selectedModel: finalModelUsed,
      routingReason: route.routingReason,
      stage: 'completed',
      envelopes,
      usedFallback: anyFallback,
      fallbackEvents,
      totalElapsedMs: Date.now() - startTotal,
      estimatedCostUsd: hasCost ? Number(totalCostUsd.toFixed(6)) : null,
      tokenUsage: hasUsage
        ? {
            promptTokens: totalPromptTokens,
            completionTokens: totalCompletionTokens,
            totalTokens: totalPromptTokens + totalCompletionTokens,
          }
        : null,
      blockedNote: route.capabilityGap,
    };
    recentTraces.unshift(trace);
    if (recentTraces.length > MAX_TRACES) recentTraces.length = MAX_TRACES;
    return { ok: true, text: finalText, trace };
  } catch (err) {
    const cancelled = controller.signal.aborted;
    return {
      ok: false,
      code: cancelled ? 'CANCELLED' : 'ORCHESTRATION_FAILED',
      error: cancelled ? 'Task cancelled.' : err instanceof Error ? err.message : 'Multi-brain execution failed.',
    };
  } finally {
    activeTasks.delete(requestId);
  }
}
