import {
  buildEmotionSystemInstruction,
  detectEmotionSwitchCommand,
  getEmotionProfile,
  resolveEmotionTransition,
} from '../controllers/EmotionController.ts';
import { getOrCreateUser } from '../db/memories.ts';
import {
  addProjectMemoryNote,
  addProjectTask,
  createKnowledgeMemory,
  createPersonalMemory,
  createProject,
  getMemoryCentreSnapshot,
  logMemoryRetrievals,
  observeEmotionalInteractionPattern,
  recordEmotionalContextMemory,
  touchProjectAccessed,
  updateProject,
  upsertConversationTurn,
  upsertUserPreference,
} from '../db/hybridMemoryEngine.ts';
import { parseStructuredModelOutput, type ChatHistoryItem } from './chatHelpers.ts';
import {
  credentialVault,
  getUserAiPreferences,
  updateUserAiPreferences,
  type TaskCategory,
} from './credentialStore.ts';
import { extractStructuredIntelligenceWithOpenRouter } from './memoryExtractor.ts';
import {
  formatEmotionalMemoryContext,
  formatMemoriesForPrompt,
  formatProjectContinuityContext,
  scoreWeightedMemory,
  selectMatchingProject,
} from './memoryHelpers.ts';
import {
  analyzeUserIntent,
  buildAdaptivePersonalityInstruction,
  buildAgentCollaborationPlan,
  buildGoalPlan,
  buildSelfAwarenessInstruction,
  buildSelfAwarenessSnapshot,
  buildTransparencyBlock,
  runQualityReview,
} from './intelligenceEngine.ts';
import {
  buildModelRoutingPlan,
  classifyPromptTask,
  fetchOpenRouterModels,
} from './modelManager.ts';
import { getBrainDefinition, BRAIN_LIST } from './multiBrain/brainRegistry.ts';
import {
  classifyBrainsForPrompt,
  recordModelOutcome,
  resolveDynamicRoute,
} from './multiBrain/dynamicRouter.ts';
import {
  getAiSystemRegistry,
  getAssignedModelChain,
} from './multiBrain/modelIntelligenceEngine.ts';
import {
  cancelOrchestrationTask,
  getActiveOrchestrationTasks,
} from './multiBrain/multiBrainOrchestrator.ts';
import {
  neuralRequestManager,
  PREFERRED_PRIMARY_MODEL,
} from './multiBrain/neuralRequestManager.ts';
import {
  classifyThinkingLevel,
  optimizeConversationContext,
  tryInstantLocalResponse,
} from './multiBrain/adaptiveThinkingEngine.ts';
import { performanceTelemetry } from './multiBrain/performanceTelemetry.ts';
import { buildUnifiedPersonalityPrompt } from './multiBrain/personalityLayer.ts';
import { interpretVoiceControlCommand } from './multiBrain/voiceCommandInterpreter.ts';
import type { OpenRouterUsageSnapshot } from './openRouterService.ts';
import {
  GEMINI_LIVE_MODEL,
  isGeminiLiveConfigured,
  runGeminiLiveTurn,
} from './geminiLiveBrain.ts';
import {
  getQwenLocalStatus,
  runQwenLocalTurn,
} from './qwenLocalService.ts';
import { listTasksForScope } from './taskManager.ts';
import type {
  AgentCollaborationPlan,
  ClientSituationalState,
  EmotionAnalysis,
  EmotionKey,
  GoalPlan,
  MemoryCategory,
  MemoryItem,
  MemoryTableName,
  PendingSensitiveMemory,
  QualityReview,
  TransparencyBlock,
} from '../types/jarvis.ts';
import type {
  AdaptiveThinkingLevel,
  BrainId,
  LocalIntentCategory,
  PipelineTimingMetrics,
} from '../types/multiBrain.ts';

export type SpecialisedAgentName =
  | 'JARVIS Core'
  | 'Research Agent'
  | 'Coding Agent'
  | 'Writing Agent'
  | 'Planning Agent';

function selectAgentForTask(task: TaskCategory): {
  name: SpecialisedAgentName;
  instruction: string;
} {
  switch (task) {
    case 'coding':
      return {
        name: 'Coding Agent',
        instruction:
          'Act as JARVIS’s Coding Specialist: deliver clear, correct, maintainable engineering guidance.',
      };
    case 'research':
      return {
        name: 'Research Agent',
        instruction:
          'Act as JARVIS’s Research Specialist: synthesize clearly, distinguish verified facts from assumptions, and avoid inventing sources.',
      };
    case 'creative':
      return {
        name: 'Writing Agent',
        instruction:
          'Act as JARVIS’s Writing Specialist: match the requested voice cleanly without clichés or fluff.',
      };
    case 'agent':
      return {
        name: 'Planning Agent',
        instruction:
          'Act as JARVIS’s Planning Specialist: organize actionable next steps concisely.',
      };
    default:
      return {
        name: 'JARVIS Core',
        instruction: '',
      };
  }
}

function buildJarvisSystemInstruction(options: {
  agentInstruction: string;
  emotionInstruction: string;
  memoryContextBlock: string;
  selfAwarenessInstruction?: string;
  collaborationInstruction?: string;
  goalInstruction?: string;
  personalityInstruction?: string;
  jsonOutput: boolean;
  viaVoice?: boolean;
}): string {
  const parts = [
    options.personalityInstruction ||
      'You are JARVIS, a calm, articulate, intelligent personal AI desktop companion powered by Gemini Live with local Qwen offline fallback.',
    'You understand English, Hindi, and Hindi-English code-switching naturally; reply in the user’s language.',
  ];

  if (options.selfAwarenessInstruction) parts.push(options.selfAwarenessInstruction);
  if (options.collaborationInstruction) parts.push(options.collaborationInstruction);
  if (options.goalInstruction) parts.push(options.goalInstruction);
  if (options.agentInstruction) parts.push(options.agentInstruction);
  if (options.emotionInstruction) parts.push(options.emotionInstruction);
  if (options.memoryContextBlock) parts.push(options.memoryContextBlock);

  if (options.jsonOutput) {
    parts.push(
      'Respond with JSON containing: "reply" (your conversational answer as plain text, no markdown fences wrapping the JSON), "userEmotion" (the user’s primary detected emotional state — treat it as a tentative cue, never claim certainty), "secondaryEmotions" (up to 3 additional emotions if mixed emotions are present, otherwise []), "jarvisEmotion" (the expressive state JARVIS should adopt for its response and sphere), "confidence" (number 0.0 to 1.0), and "reason" (one concise sentence explaining the emotional reading or transition).',
    );
  } else {
    parts.push('Respond directly with natural plain text suitable for live streaming display.');
  }

  return parts.join('\n\n');
}

const SNAPSHOT_CACHE_TTL_MS = 15_000;
const memorySnapshotCache = new Map<
  string,
  {
    expiresAt: number;
    userRecord: Awaited<ReturnType<typeof getOrCreateUser>>;
    snapshot: Awaited<ReturnType<typeof getMemoryCentreSnapshot>>;
  }
>();

export function invalidateMemorySnapshotCache(uid?: string): void {
  if (uid) {
    memorySnapshotCache.delete(uid);
  } else {
    memorySnapshotCache.clear();
  }
}

let cachedTtsStatus: { expiresAt: number; offlineReady: boolean; engine: string } | null = null;
async function getCachedLocalTtsStatus(): Promise<{ offlineReady: boolean; engine: string }> {
  const now = Date.now();
  if (cachedTtsStatus && cachedTtsStatus.expiresAt > now) {
    return { offlineReady: cachedTtsStatus.offlineReady, engine: cachedTtsStatus.engine };
  }
  try {
    const mod = await import('./localTtsService.ts');
    const st = await mod.localTtsEngine.getStatus();
    cachedTtsStatus = {
      expiresAt: now + 30_000,
      offlineReady: st.offlineReady,
      engine: st.engine,
    };
    return { offlineReady: st.offlineReady, engine: st.engine };
  } catch {
    return { offlineReady: false, engine: 'kokoro-onnx' };
  }
}

export interface OrchestratorRequest {
  scopeKey: string;
  user?: { uid: string; email?: string } | null;
  conversationId?: string | null;
  prompt: string;
  history: ChatHistoryItem[];
  currentEmotion: EmotionKey;
  viaVoice?: boolean;
  language?: string;
  visualContext?: string;
  stream?: boolean;
  clientState?: Partial<ClientSituationalState>;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onFirstToken?: (ttftMs: number, model: string) => void;
  onMeta?: (meta: {
    task: TaskCategory;
    agent: SpecialisedAgentName;
    model: string;
    primaryBrain?: BrainId;
    primaryBrainName?: string;
    involvedBrains?: BrainId[];
    routingReason?: string;
    capabilityGap?: string | null;
    fallbackBlockedReason?: string | null;
    fallbackModels?: string[];
    fastPath?: boolean;
    thinkingLevel?: AdaptiveThinkingLevel;
    intentCategory?: LocalIntentCategory;
  }) => void;
}

export interface MultiBrainTurnMeta {
  primaryBrain: BrainId;
  primaryBrainName: string;
  involvedBrains: BrainId[];
  routingReason: string;
  capabilityGap: string | null;
  fallbackBlockedReason: string | null;
  selectedIsFree: boolean;
}

export interface OrchestratorResponse {
  ok: true;
  text: string;
  conversationId?: string | null;
  suggestedEmotion: EmotionKey;
  emotionAnalysis: EmotionAnalysis;
  source: 'openrouter' | 'local' | 'gemini-live' | 'qwen-local';
  model: string;
  task: TaskCategory;
  agent: SpecialisedAgentName;
  usedFallback: boolean;
  usage: OpenRouterUsageSnapshot | null;
  memoriesUsed: Array<{ id: string; title: string; category: MemoryCategory }>;
  memoriesSaved: MemoryItem[];
  pendingSensitiveMemories: PendingSensitiveMemory[];
  projectResumed?: { id: string; name: string; versionNumber: number } | null;
  conflictsDetected?: number;
  memoryStatus: 'active' | 'disabled' | 'unauthenticated' | 'error';
  collaboration?: AgentCollaborationPlan;
  goalPlan?: GoalPlan;
  qualityReview?: QualityReview;
  transparency?: TransparencyBlock;
  multiBrain?: MultiBrainTurnMeta;
  failoverNotice?: string | null;
  thinkingLevel?: AdaptiveThinkingLevel;
  intentCategory?: LocalIntentCategory;
  timing?: PipelineTimingMetrics;
}

export interface OrchestratorError {
  ok: false;
  status: number;
  code: string;
  error: string;
  failoverNotice?: string | null;
}

export async function orchestrateJarvisTurn(
  req: OrchestratorRequest,
): Promise<OrchestratorResponse | OrchestratorError> {
  const turnStartPerf = performance.now();
  const intentStartPerf = performance.now();

  // Step 1: Instant local handling for direct emotion switch commands
  const directCommand = detectEmotionSwitchCommand(req.prompt);
  if (directCommand) {
    const emotionAnalysis = resolveEmotionTransition({
      currentEmotion: req.currentEmotion,
      candidateJarvisEmotion: directCommand.emotion ?? 'neutral',
      userEmotion: 'neutral',
      userSecondaryEmotions: [],
      confidence: directCommand.kind === 'switch' ? 1.0 : 0.7,
      commandMatch: directCommand,
    });
    const targetProfile = getEmotionProfile(emotionAnalysis.jarvisEmotion);
    const replyText =
      directCommand.kind === 'auto'
        ? 'Returned to autonomous emotional intelligence mode. I will adapt expression naturally based on the conversation.'
        : `Switched to ${targetProfile.label}. ${targetProfile.exampleResponses[0]}`;
    const totalMs = Math.max(0, Math.round((performance.now() - turnStartPerf) * 10) / 10);
    const timing = performanceTelemetry.record({
      thinkingLevel: 0,
      intentCategory: 'command',
      model: 'emotion-engine',
      source: 'local',
      intentRecognitionMs: totalMs,
      contextPrepMs: 0,
      modelTtftMs: null,
      tokensPerSec: null,
      totalResponseMs: totalMs,
      toolExecMs: 0,
      failoverDelayMs: 0,
      localProcessingMs: totalMs,
      networkModelMs: 0,
      cacheHit: false,
      historyTurnsSent: 0,
      historyTurnsDropped: req.history.length,
      historySummarized: false,
      usedFallback: false,
    });

    if (req.stream && req.onDelta) {
      req.onDelta(replyText);
    }

    return {
      ok: true,
      text: replyText,
      conversationId: req.conversationId ?? null,
      suggestedEmotion: emotionAnalysis.jarvisEmotion,
      emotionAnalysis,
      source: 'local',
      model: 'emotion-engine',
      task: 'quick',
      agent: 'JARVIS Core',
      usedFallback: false,
      usage: null,
      memoriesUsed: [],
      memoriesSaved: [],
      pendingSensitiveMemories: [],
      memoryStatus: 'active',
      thinkingLevel: 0,
      intentCategory: 'command',
      timing,
    };
  }

  // Step 1B: Safe deterministic voice/text control commands for multi-brain routing & status
  const voiceCmd = interpretVoiceControlCommand(req.prompt);
  if (voiceCmd.matched) {
    const isDirectLocal =
      voiceCmd.requiresConfirmation ||
      voiceCmd.category === 'model_info' ||
      voiceCmd.category === 'system_status' ||
      voiceCmd.category === 'task_cancellation' ||
      (voiceCmd.category === 'model_switching' && Boolean(voiceCmd.settingsPatch));

    if (isDirectLocal) {
      const toolStartPerf = performance.now();
      let prefs = getUserAiPreferences(req.scopeKey);
      let replyText = voiceCmd.reply || 'Done.';

      if (voiceCmd.settingsPatch && !voiceCmd.requiresConfirmation) {
        try {
          prefs = updateUserAiPreferences(req.scopeKey, { multiBrain: voiceCmd.settingsPatch });
        } catch {
          // Keep existing reply if prefs write failed
        }
      } else if (voiceCmd.category === 'task_cancellation') {
        const count = cancelOrchestrationTask();
        replyText =
          count > 0
            ? `Cancelled ${count} active orchestration task${count === 1 ? '' : 's'}.`
            : 'There are no active background orchestration tasks running right now.';
      } else if (voiceCmd.category === 'model_info') {
        const reg = getAiSystemRegistry(req.scopeKey);
        const prefs = getUserAiPreferences(req.scopeKey);
        replyText = `JARVIS primary brain is Gemini Live (${GEMINI_LIVE_MODEL}) for everything, with Qwen Local as the automatic offline and fallback brain.${reg.fastModel ? ` Legacy OpenRouter standby: ${reg.fastModel || prefs.primaryModel}.` : ''}`;
      } else if (voiceCmd.category === 'system_status') {
        const liveCount = BRAIN_LIST.filter((b) => b.status === 'live').length;
        const partialCount = BRAIN_LIST.filter((b) => b.status === 'partial').length;
        const reqConfigCount = BRAIN_LIST.filter((b) => b.status === 'requires-config').length;
        const activeCount = getActiveOrchestrationTasks().length;
        const geminiReady = isGeminiLiveConfigured();
        const qwenStatus = await getQwenLocalStatus(600);
        replyText = `Primary Brain: Gemini Live (${GEMINI_LIVE_MODEL}) is ${geminiReady ? 'configured and active' : 'awaiting GEMINI_API_KEY in Secrets'}. Offline & Fallback Brain: Qwen Local (${qwenStatus.activeModel}) is ${qwenStatus.online ? `online via ${qwenStatus.provider}` : 'not currently reachable on this machine'}. ${liveCount} of ${BRAIN_LIST.length} specialist capabilities are live, ${partialCount} partial, ${reqConfigCount} need external hosts. Active background tasks: ${activeCount}.`;
      }
      const toolExecMs = Math.max(0, Math.round((performance.now() - toolStartPerf) * 10) / 10);
      const totalMs = Math.max(0, Math.round((performance.now() - turnStartPerf) * 10) / 10);
      const timing = performanceTelemetry.record({
        thinkingLevel: 0,
        intentCategory: 'command',
        model: 'multi-brain-core',
        source: 'local',
        intentRecognitionMs: Math.max(0, Math.round((toolStartPerf - intentStartPerf) * 10) / 10),
        contextPrepMs: 0,
        modelTtftMs: null,
        tokensPerSec: null,
        totalResponseMs: totalMs,
        toolExecMs,
        failoverDelayMs: 0,
        localProcessingMs: totalMs,
        networkModelMs: 0,
        cacheHit: false,
        historyTurnsSent: 0,
        historyTurnsDropped: req.history.length,
        historySummarized: false,
        usedFallback: false,
      });

      if (req.stream && req.onDelta) {
        req.onDelta(replyText);
      }
      return {
        ok: true,
        text: replyText,
        conversationId: req.conversationId ?? null,
        suggestedEmotion: req.currentEmotion,
        emotionAnalysis: resolveEmotionTransition({
          currentEmotion: req.currentEmotion,
          candidateJarvisEmotion: req.currentEmotion,
          userEmotion: 'neutral',
          userSecondaryEmotions: [],
          confidence: 0.9,
          reason: voiceCmd.requiresConfirmation
            ? 'Safety gate triggered for high-risk voice/text command.'
            : 'Handled by JARVIS Multi-Brain control command.',
          commandMatch: null,
        }),
        source: 'local',
        model: 'multi-brain-core',
        task: 'quick',
        agent: 'JARVIS Core',
        usedFallback: false,
        usage: null,
        memoriesUsed: [],
        memoriesSaved: [],
        pendingSensitiveMemories: [],
        memoryStatus: 'active',
        thinkingLevel: 0,
        intentCategory: 'command',
        timing,
        multiBrain: {
          primaryBrain: voiceCmd.brainOverride ?? 'planning',
          primaryBrainName: getBrainDefinition(voiceCmd.brainOverride ?? 'planning').name,
          involvedBrains: [voiceCmd.brainOverride ?? 'planning'],
          routingReason: voiceCmd.category ?? 'voice_command',
          capabilityGap: null,
          fallbackBlockedReason: null,
          selectedIsFree: true,
        },
      };
    }
  }

  // Step 1C: Adaptive Thinking Level 0 — Instant deterministic replies (greetings, time/date, safe math, identity)
  const hasInlineImage = /\bdata:image\/[a-z+]+;base64,/i.test(req.prompt);
  const hasVisualContext = Boolean(req.visualContext && req.visualContext.trim().length > 0);
  if (!hasInlineImage && !hasVisualContext) {
    const instant = tryInstantLocalResponse(req.prompt);
    if (instant) {
      const totalMs = Math.max(0, Math.round((performance.now() - turnStartPerf) * 10) / 10);
      const timing = performanceTelemetry.record({
        thinkingLevel: 0,
        intentCategory: instant.category,
        model: instant.label,
        source: 'local',
        intentRecognitionMs: totalMs,
        contextPrepMs: 0,
        modelTtftMs: null,
        tokensPerSec: null,
        totalResponseMs: totalMs,
        toolExecMs: 0,
        failoverDelayMs: 0,
        localProcessingMs: totalMs,
        networkModelMs: 0,
        cacheHit: false,
        historyTurnsSent: 0,
        historyTurnsDropped: req.history.length,
        historySummarized: false,
        usedFallback: false,
      });
      req.onMeta?.({
        task: 'quick',
        agent: 'JARVIS Core',
        model: instant.label,
        primaryBrain: 'fast',
        primaryBrainName: 'Fast Primary Brain',
        involvedBrains: ['fast'],
        routingReason: 'Level 0 INSTANT local execution (zero cloud latency).',
        capabilityGap: null,
        fallbackBlockedReason: null,
        fallbackModels: [],
        fastPath: true,
        thinkingLevel: 0,
        intentCategory: instant.category,
      });
      if (req.stream && req.onDelta) {
        req.onDelta(instant.reply);
      }
      return {
        ok: true,
        text: instant.reply,
        conversationId: req.conversationId ?? null,
        suggestedEmotion: req.currentEmotion,
        emotionAnalysis: resolveEmotionTransition({
          currentEmotion: req.currentEmotion,
          candidateJarvisEmotion: req.currentEmotion,
          userEmotion: 'neutral',
          userSecondaryEmotions: [],
          confidence: 0.95,
          reason: 'Handled instantaneously by Adaptive Thinking Level 0 local engine.',
          commandMatch: null,
        }),
        source: 'local',
        model: instant.label,
        task: 'quick',
        agent: 'JARVIS Core',
        usedFallback: false,
        usage: null,
        memoriesUsed: [],
        memoriesSaved: [],
        pendingSensitiveMemories: [],
        memoryStatus: 'active',
        thinkingLevel: 0,
        intentCategory: instant.category,
        timing,
        multiBrain: {
          primaryBrain: 'fast',
          primaryBrainName: 'Fast Primary Brain',
          involvedBrains: ['fast'],
          routingReason: 'Level 0 INSTANT local execution',
          capabilityGap: null,
          fallbackBlockedReason: null,
          selectedIsFree: true,
        },
      };
    }
  }

  // Step 2: Adaptive Thinking classification (Level 1 Quick / Level 2 Deep / Level 3 Expert)
  const isStreaming = Boolean(req.stream && req.onDelta);
  const thinking = classifyThinkingLevel(req.prompt, {
    hasImage: hasInlineImage,
    hasVisualContext,
    viaVoice: req.viaVoice,
    isStreaming,
    historyLength: req.history.length,
    explicitBrain: voiceCmd.brainOverride,
  });
  const intentRecognitionMs = Math.max(0, Math.round((performance.now() - intentStartPerf) * 10) / 10);

  // Retrieve credentials & preferences for this user scope.
  // Primary brain is Gemini Live (`gemini-4-live`), offline/fallback is Qwen Local,
  // and OpenRouter is an optional tertiary fallback only if configured.
  const apiKey = credentialVault.getSecret(req.scopeKey, 'openrouter') || '';
  const geminiReady = isGeminiLiveConfigured();

  const prefs = getUserAiPreferences(req.scopeKey);
  const task = classifyPromptTask(req.prompt, req.viaVoice);
  const legacyRouting = buildModelRoutingPlan(task, prefs, req.scopeKey);

  // Fast classification first so cached autonomous assignments can answer voice turns immediately
  const preClass = classifyBrainsForPrompt(req.prompt, {
    hasImage: hasInlineImage,
    explicitBrain: voiceCmd.brainOverride,
    viaVoice: req.viaVoice,
  });
  const registry = getAiSystemRegistry(req.scopeKey);
  const assignedChain = getAssignedModelChain(req.scopeKey, preClass.primaryBrain, {
    freeOnly: prefs.multiBrain.freeOnly !== false,
  });
  const canSkipCatalogFetch =
    geminiReady ||
    !apiKey ||
    Boolean(registry.modelIntelligenceActive && assignedChain.primary && (!hasInlineImage || assignedChain.assignment.supportsVision));

  // Only block on OpenRouter catalog refresh when Gemini Live isn't ready and an OpenRouter key exists
  const catalogResult = canSkipCatalogFetch
    ? null
    : await fetchOpenRouterModels(false, { apiKey, scopeKey: req.scopeKey }).catch(() => null);
  const catalog = catalogResult && catalogResult.ok ? catalogResult.models : [];

  const dynamicRoute = canSkipCatalogFetch
    ? {
        primaryBrain: preClass.primaryBrain,
        collaboratingBrains: preClass.collaboratingBrains,
        multiBrain: preClass.multiBrain,
        complexityLevel: preClass.complexityLevel,
        selectedModel: assignedChain.primary,
        fallbackModel: assignedChain.fallbacks[0] ?? null,
        fallbackModels: assignedChain.fallbacks,
        fallbackBlockedReason: null,
        selectedIsFree: assignedChain.assignment.isFree,
        routingReason: assignedChain.assignment.selectionReason,
        capabilityGap: preClass.requiresOsBridge
          ? 'Direct Windows desktop control and Playwright browser automation require the native desktop companion host.'
          : preClass.requiresWebSearch
            ? 'Live web browsing/search is not connected yet. Research Brain will synthesize available context without fabricating current citations.'
            : preClass.requiresImageProvider
              ? 'No external image-generation provider is connected. JARVIS can prepare a detailed visual prompt instead.'
              : null,
        candidates: [],
        requiresImageProvider: preClass.requiresImageProvider,
        requiresWebSearch: preClass.requiresWebSearch,
        requiresOsBridge: preClass.requiresOsBridge,
        requiresVisionModel: preClass.requiresVisionModel,
      }
    : resolveDynamicRoute({
        prompt: req.prompt,
        catalog,
        prefs: prefs.multiBrain,
        primaryModelFallback: assignedChain.primary ?? legacyRouting.primary,
        explicitFallbackModel: assignedChain.fallbacks[0] ?? legacyRouting.fallback ?? undefined,
        hasImage: hasInlineImage,
        explicitBrain: voiceCmd.brainOverride,
        viaVoice: req.viaVoice,
      });

  if (hasInlineImage && !dynamicRoute.selectedModel) {
    return {
      ok: false,
      status: 400,
      code: 'MODEL_CAPABILITY_MISMATCH',
      error:
        dynamicRoute.capabilityGap ??
        `No vision-capable model matched your current filters. Run Reconfigure AI System in Settings.`,
    };
  }

  const selectedModel = dynamicRoute.selectedModel || assignedChain.primary || legacyRouting.primary;
  const selectedModelMeta = catalog.find((m) => m.id === selectedModel);
  const mergedFallbacks = Array.from(
    new Set(
      [
        ...(dynamicRoute.fallbackModels ?? []),
        dynamicRoute.fallbackModel,
        ...assignedChain.fallbacks,
      ].filter((id): id is string => Boolean(id && id !== selectedModel)),
    ),
  )
    .filter((id) =>
      prefs.multiBrain.freeOnly !== false && !prefs.multiBrain.allowPaidFallback
        ? id === 'openrouter/free' || id.endsWith(':free')
        : true,
    )
    .slice(0, 2);

  const routing = {
    ...legacyRouting,
    primary: selectedModel,
    fallback: mergedFallbacks[0] ?? null,
    fallbacks: mergedFallbacks,
    fallbackBlockedReason:
      dynamicRoute.fallbackBlockedReason ?? legacyRouting.fallbackBlockedReason,
    supportsVision: selectedModelMeta
      ? selectedModelMeta.supportsVision
      : canSkipCatalogFetch
        ? assignedChain.assignment.supportsVision
        : legacyRouting.supportsVision,
    supportsStructuredOutput: selectedModelMeta
      ? selectedModelMeta.supportsStructuredOutput
      : canSkipCatalogFetch
        ? assignedChain.assignment.supportsStructuredOutput
        : legacyRouting.supportsStructuredOutput,
  };

  if (hasInlineImage && !routing.supportsVision) {
    return {
      ok: false,
      status: 400,
      code: 'MODEL_CAPABILITY_MISMATCH',
      error: `Selected model "${routing.primary}" does not report vision/image support. Run Reconfigure AI System in Settings.`,
    };
  }

  const primaryBrainDef = getBrainDefinition(dynamicRoute.primaryBrain);
  const involvedBrains: BrainId[] = [
    dynamicRoute.primaryBrain,
    ...dynamicRoute.collaboratingBrains,
  ];
  const multiBrainMeta: MultiBrainTurnMeta = {
    primaryBrain: dynamicRoute.primaryBrain,
    primaryBrainName: primaryBrainDef.name,
    involvedBrains,
    routingReason: dynamicRoute.routingReason,
    capabilityGap: dynamicRoute.capabilityGap,
    fallbackBlockedReason: routing.fallbackBlockedReason ?? null,
    selectedIsFree: dynamicRoute.selectedIsFree,
  };

  const agent = selectAgentForTask(task);
  const intent = analyzeUserIntent(req.prompt);
  const isFastConversationTurn = Boolean(!hasInlineImage && thinking.level <= 1);
  const wantsMemoryLookup = thinking.intent.wantsMemoryLookup;
  const contextPrepStartPerf = performance.now();

  const collaboration = isFastConversationTurn || !thinking.allowMultiAgent
    ? {
        multiAgent: false,
        leadAgent: agent.name,
        coordinationReason: thinking.level === 1 ? 'Adaptive L1 fast direct path' : 'Single focused brain path',
        collaborators: [],
        conflictGuard: '',
      }
    : buildAgentCollaborationPlan(req.prompt, task, agent.name);
  const goalPlan = isFastConversationTurn || thinking.level < 2
    ? undefined
    : buildGoalPlan(req.prompt, collaboration, intent);
  const scopeTasks = isFastConversationTurn ? [] : listTasksForScope(req.scopeKey);
  const localTtsStatus = await getCachedLocalTtsStatus();
  const selfSnapshot = buildSelfAwarenessSnapshot({
    openRouterConfigured: true,
    connectedModel: routing.primary,
    fallbackModel: routing.fallback,
    localTtsReady: localTtsStatus.offlineReady,
    localTtsEngine: localTtsStatus.engine,
    clientState: req.clientState,
    tasks: scopeTasks,
  });

  req.onMeta?.({
    task,
    agent: agent.name,
    model: routing.primary,
    primaryBrain: multiBrainMeta.primaryBrain,
    primaryBrainName: multiBrainMeta.primaryBrainName,
    involvedBrains: multiBrainMeta.involvedBrains,
    routingReason: `${thinking.label}: ${multiBrainMeta.routingReason}`,
    capabilityGap: multiBrainMeta.capabilityGap,
    fallbackBlockedReason: multiBrainMeta.fallbackBlockedReason,
    fallbackModels: routing.fallbacks,
    fastPath: isFastConversationTurn,
    thinkingLevel: thinking.level,
    intentCategory: thinking.intent.category,
  });

  // Step 3: Intelligent Context Optimization (dedup + anchored summary + level-tuned budget)
  const optimizedCtx = optimizeConversationContext(req.history, {
    maxChars: thinking.maxHistoryChars,
    maxTurns: thinking.maxHistoryTurns,
    isFollowUp: thinking.intent.isFollowUp,
  });

  // Step 3B: Intelligent Multi-System Retrieval (on-demand for L1, active for L2/L3)
  let userRecord: Awaited<ReturnType<typeof getOrCreateUser>> | null = null;
  let memoryStatus: 'active' | 'disabled' | 'unauthenticated' | 'error' = 'unauthenticated';
  const memoriesUsed: Array<{ id: string; title: string; category: MemoryCategory }> = [];
  const contextBlocks: string[] = [];
  if (optimizedCtx.summaryBlock) {
    contextBlocks.push(optimizedCtx.summaryBlock);
  }
  let projectResumed: { id: string; name: string; versionNumber: number } | null = null;
  let snapshotForExtraction: Awaited<ReturnType<typeof getMemoryCentreSnapshot>> | null = null;
  const retrievalLogItems: Array<{
    memoryTable: MemoryTableName;
    memoryId: string;
    relevanceScore: number;
    retrievalReason: string;
  }> = [];

  const retrievalQuery = [req.prompt, ...optimizedCtx.history.slice(-2).map((h) => h.content)].join(' ');

  const memoryOwner = req.user
    ? { uid: req.user.uid, email: req.user.email ?? '' }
    : { uid: 'local_workspace', email: 'local@device' };

  const skipBlockingMemoryFetch =
    !thinking.allowMemoryRetrieval && !wantsMemoryLookup && !memorySnapshotCache.has(memoryOwner.uid);
  if (!skipBlockingMemoryFetch) {
    try {
      const cached = memorySnapshotCache.get(memoryOwner.uid);
      let snapshot: Awaited<ReturnType<typeof getMemoryCentreSnapshot>>;
      if (cached && cached.expiresAt > Date.now()) {
        userRecord = cached.userRecord;
        snapshot = cached.snapshot;
      } else {
        userRecord = await getOrCreateUser(memoryOwner.uid, memoryOwner.email);
        snapshot = await getMemoryCentreSnapshot(userRecord.id);
        memorySnapshotCache.set(memoryOwner.uid, {
          expiresAt: Date.now() + SNAPSHOT_CACHE_TTL_MS,
          userRecord,
          snapshot,
        });
      }
      snapshotForExtraction = snapshot;
      memoryStatus = userRecord.autoMemoryExtraction ? 'active' : 'disabled';

      // 3A. Project Continuity Engine — check for project match / "continue my project"
      const matchedProject = selectMatchingProject(snapshot.projects, req.prompt);
      if (matchedProject) {
        contextBlocks.push(formatProjectContinuityContext(matchedProject));
        projectResumed = {
          id: matchedProject.id,
          name: matchedProject.name,
          versionNumber: matchedProject.versionNumber,
        };
        memoriesUsed.push({
          id: matchedProject.id,
          title: matchedProject.name,
          category: 'projects',
        });
        retrievalLogItems.push({
          memoryTable: 'projects',
          memoryId: matchedProject.id,
          relevanceScore: 10,
          retrievalReason: 'project_continuity_match',
        });
        void touchProjectAccessed(userRecord.id, matchedProject.id).catch(() => {});
      }

      // 3B. Weighted retrieval across personal_memories, knowledge_memories, and user_preferences
      type ScoredCandidate = {
        memoryTable: MemoryTableName;
        id: string;
        category: MemoryCategory;
        title: string;
        content: string;
        score: number;
        updatedAt: string;
      };
      const candidates: ScoredCandidate[] = [];

      for (const p of snapshot.personalMemories) {
        const score = scoreWeightedMemory({
          title: p.title,
          content: p.content,
          category: p.categorySlug === 'tasks' ? 'tasks' : 'personal',
          importance: p.importance,
          retrievalCount: p.retrievalCount,
          updatedAtIso: p.updatedAtIso,
          query: retrievalQuery,
        });
        if (score >= 1.8) {
          candidates.push({
            memoryTable: 'personal_memories',
            id: p.id,
            category: p.categorySlug === 'tasks' ? 'tasks' : 'personal',
            title: p.title,
            content: p.content,
            score,
            updatedAt: p.updatedAtIso,
          });
        }
      }

      for (const k of snapshot.knowledgeMemories) {
        const score = scoreWeightedMemory({
          title: k.title,
          content: `${k.summary ?? ''} ${k.content}`,
          category: 'reference',
          importance: k.importance,
          retrievalCount: k.retrievalCount,
          updatedAtIso: k.updatedAtIso,
          query: retrievalQuery,
        });
        if (score >= 2.0) {
          candidates.push({
            memoryTable: 'knowledge_memories',
            id: k.id,
            category: 'reference',
            title: k.title,
            content: k.summary || k.content.slice(0, 320),
            score,
            updatedAt: k.updatedAtIso,
          });
        }
      }

      for (const pref of snapshot.userPreferences) {
        // High-priority communication preferences gently attach even on shorter queries
        const rel = scoreWeightedMemory({
          title: pref.label,
          content: pref.value,
          category: 'preferences',
          importance: pref.importance,
          retrievalCount: pref.retrievalCount,
          updatedAtIso: pref.updatedAtIso,
          query: retrievalQuery,
        });
        const baselineBoost = pref.category === 'communication' && pref.userApproved ? 2.2 : 0;
        const score = Math.max(rel, baselineBoost);
        if (score >= 2.0) {
          candidates.push({
            memoryTable: 'user_preferences',
            id: pref.id,
            category: 'preferences',
            title: pref.label,
            content: pref.value,
            score,
            updatedAt: pref.updatedAtIso,
          });
        }
      }

      const topSelected = candidates.sort((a, b) => b.score - a.score).slice(0, 6);
      if (topSelected.length > 0) {
        contextBlocks.push(
          formatMemoriesForPrompt(
            topSelected.map((c) => ({
              id: c.id,
              category: c.category,
              title: c.title,
              content: c.content,
              sourceLabel: '',
              updatedAt: c.updatedAt,
            })),
          ),
        );
        for (const item of topSelected) {
          memoriesUsed.push({ id: item.id, title: item.title, category: item.category });
          retrievalLogItems.push({
            memoryTable: item.memoryTable,
            memoryId: item.id,
            relevanceScore: item.score,
            retrievalReason: item.memoryTable === 'user_preferences' ? 'preference_applied' : 'weighted_relevance',
          });
        }
      }

      // 3C. Emotional Intelligence Memory (only when independently enabled!)
      if (snapshot.settings.emotionalMemoryEnabled) {
        const emoBlock = formatEmotionalMemoryContext(
          snapshot.emotionalContextMemories,
          snapshot.emotionalInteractionPatterns,
        );
        if (emoBlock) {
          contextBlocks.push(emoBlock);
        }
      }

      if (retrievalLogItems.length > 0) {
        void logMemoryRetrievals({
          userId: userRecord.id,
          conversationId: req.conversationId ?? null,
          queryText: req.prompt,
          items: retrievalLogItems,
        }).catch(() => {});
      }
    } catch {
      memoryStatus = 'error';
    }
  }

  // Step 4: Build prompt with adaptive personality, live self-awareness, collaboration, goal plan & emotion
  const contextPrepMs = Math.max(0, Math.round((performance.now() - contextPrepStartPerf) * 10) / 10);
  const emotionInstruction = buildEmotionSystemInstruction(req.currentEmotion, null);
  const personalityInstruction = buildAdaptivePersonalityInstruction({
    viaVoice: req.viaVoice,
    isBroadGoal: intent.isBroadGoal,
    userEmotion: req.currentEmotion,
  });
  const selfAwarenessInstruction = buildSelfAwarenessInstruction(selfSnapshot);
  const collaborationInstruction = collaboration.multiAgent
    ? `Central Orchestration Plan (${collaboration.coordinationReason}):\n${collaboration.collaborators
        .map((c) => `- ${c.agent}: ${c.role} (needs: ${c.inputNeeded})`)
        .join('\n')}\nGuard: ${collaboration.conflictGuard}\nMerge these perspectives into ONE cohesive response as JARVIS.`
    : '';
  const goalInstruction = goalPlan
    ? `Goal-Directed Mode (${goalPlan.category.replace(/_/g, ' ')}): ${
        goalPlan.essentialQuestions.length > 0
          ? `Ask only these essential clarifying questions concisely: ${goalPlan.essentialQuestions.join(' | ')}. `
          : ''
      }${
        goalPlan.requiresApproval
          ? `IMPORTANT SAFEGUARD: ${goalPlan.approvalReason} Do NOT claim to execute it.`
          : 'Present a clear, actionable plan distinguishing ready steps from optional improvements.'
      }`
    : '';

  const visualContextBlock = hasVisualContext
    ? `Live camera vision observation (verified by JARVIS's Vision capability just now — use this directly and answer as JARVIS in one continuous conversation, never mentioning a separate assistant):\n${req.visualContext!.trim().slice(0, 2200)}`
    : '';
  if (visualContextBlock) {
    contextBlocks.unshift(visualContextBlock);
  }

  const unifiedPersonalityPrompt = buildUnifiedPersonalityPrompt({
    primaryBrain: dynamicRoute.primaryBrain,
    collaboratingBrains: isFastConversationTurn ? [] : dynamicRoute.collaboratingBrains,
    language: req.language,
    viaVoice: req.viaVoice,
  });
  const capabilityGapInstruction =
    dynamicRoute.capabilityGap && !hasVisualContext
      ? `Capability limitation to communicate honestly in your reply: ${dynamicRoute.capabilityGap}`
      : '';

  const systemInstruction = isFastConversationTurn
    ? buildJarvisSystemInstruction({
        agentInstruction: capabilityGapInstruction,
        emotionInstruction: req.viaVoice
          ? `Tone intention: ${getEmotionProfile(req.currentEmotion).label}. Keep responses concise (1-3 natural sentences unless asked for detail), warm, intelligent, and ready to speak aloud.`
          : emotionInstruction,
        memoryContextBlock: contextBlocks.join('\n\n'),
        personalityInstruction: unifiedPersonalityPrompt,
        jsonOutput: !isStreaming,
        viaVoice: req.viaVoice,
      })
    : buildJarvisSystemInstruction({
        agentInstruction: [primaryBrainDef.systemPrompt, capabilityGapInstruction]
          .filter(Boolean)
          .join('\n\n'),
        emotionInstruction,
        memoryContextBlock: contextBlocks.join('\n\n'),
        selfAwarenessInstruction,
        collaborationInstruction,
        goalInstruction,
        personalityInstruction: [unifiedPersonalityPrompt, personalityInstruction]
          .filter(Boolean)
          .join('\n\n'),
        jsonOutput: !isStreaming,
        viaVoice: req.viaVoice,
      });

  // Level-tuned generation budgets keep simple answers snappy without starving deep reasoning
  const completionMaxTokens = thinking.maxTokens;
  const reasoningEffort = thinking.reasoningEffort;

  // Step 5: Execute request — Gemini Live (`gemini-4-live`) PRIMARY for everything,
  // automatic Qwen Local offline/fallback, and optional OpenRouter tertiary fallback.
  const llmStartMs = Date.now();
  let activeSource: 'gemini-live' | 'qwen-local' | 'openrouter' = 'gemini-live';
  let activeModel = GEMINI_LIVE_MODEL;
  let activeText = '';
  let activeUsage: OpenRouterUsageSnapshot | null = null;
  let activeUsedFallback = false;
  let activeFailoverNotice: string | null = null;
  let activeTtftMs: number | null = null;
  let activeTokensPerSec: number | null = null;
  let activeCacheHit = false;
  let activeFailoverDelayMs = 0;

  let geminiFailureReason: string | null = null;

  // 5A. Primary Brain: Gemini Live (`gemini-4-live`)
  if (geminiReady) {
    const liveResult = await runGeminiLiveTurn({
      prompt: req.prompt,
      history: optimizedCtx.history,
      systemInstruction,
      adaptiveLevel: thinking.level,
      signal: req.signal,
      onFirstToken: req.onFirstToken,
      onDelta: req.onDelta,
    });

    if (liveResult.ok) {
      activeSource = 'gemini-live';
      activeModel = liveResult.model;
      activeText = liveResult.text;
      activeTtftMs = liveResult.ttftMs;
      activeTokensPerSec = liveResult.tokensPerSec;
    } else if (liveResult.code === 'ABORTED') {
      return {
        ok: false,
        status: liveResult.status,
        code: liveResult.code,
        error: liveResult.error,
      };
    } else {
      geminiFailureReason = liveResult.error;
    }
  } else {
    geminiFailureReason = 'GEMINI_API_KEY is not configured in Settings → Secrets.';
  }

  // 5B. Offline & Automatic Fallback Brain: Qwen Local (Ollama / OpenAI-compatible)
  if (!activeText) {
    const qwenStart = Date.now();
    const qwenResult = await runQwenLocalTurn({
      prompt: req.prompt,
      history: optimizedCtx.history,
      systemInstruction,
      maxTokens: completionMaxTokens,
      stream: isStreaming,
      signal: req.signal,
      onFirstToken: req.onFirstToken,
      onDelta: req.onDelta,
    });
    activeFailoverDelayMs = Date.now() - qwenStart;

    if (qwenResult.ok) {
      activeSource = 'qwen-local';
      activeModel = qwenResult.model;
      activeText = qwenResult.text;
      activeTtftMs = qwenResult.ttftMs;
      activeTokensPerSec = qwenResult.tokensPerSec;
      activeUsedFallback = true;
      activeFailoverNotice = `Switched to Qwen Local (${qwenResult.model}) — Gemini Live unavailable: ${geminiFailureReason}`;
    } else if (apiKey) {
      // 5C. Optional tertiary fallback: OpenRouter (only if user already configured a key)
      const freeOnly =
        prefs.multiBrain.freeOnly !== false && !prefs.multiBrain.allowPaidFallback;
      const candidateModels = Array.from(
        new Set(
          [
            ...(thinking.preferIntellect4 ? [PREFERRED_PRIMARY_MODEL] : []),
            routing.primary,
            ...(routing.fallbacks ?? []),
            ...(routing.fallback ? [routing.fallback] : []),
            ...(dynamicRoute.primaryBrain === 'reasoning' || dynamicRoute.primaryBrain === 'planning'
              ? [PREFERRED_PRIMARY_MODEL]
              : []),
          ].filter((id): id is string => Boolean(id && id.trim())),
        ),
      );
      const completion = await neuralRequestManager.execute({
        mode: isStreaming ? 'stream' : 'chat',
        scopeKey: req.scopeKey,
        brainId: dynamicRoute.primaryBrain,
        apiKey,
        candidateModels,
        catalog,
        freeOnly,
        allowPaidFallback: Boolean(prefs.multiBrain.allowPaidFallback) && !freeOnly,
        requireVision: Boolean(dynamicRoute.requiresVisionModel),
        complexityLevel: dynamicRoute.complexityLevel ?? preClass.complexityLevel,
        systemInstruction,
        prompt: req.prompt,
        history: optimizedCtx.history,
        maxHistoryChars: thinking.maxHistoryChars,
        jsonMode: isStreaming ? false : routing.supportsStructuredOutput,
        maxTokens: completionMaxTokens,
        reasoningEffort,
        cacheable: thinking.level <= 1 && !hasInlineImage && !hasVisualContext && !isStreaming,
        appName: prefs.openRouterAppName,
        siteUrl: prefs.openRouterSiteUrl,
        signal: req.signal,
        onFirstToken: req.onFirstToken,
        onDelta: req.onDelta,
        purpose: `jarvis_turn_L${thinking.level}`,
      });

      if (!completion.ok) {
        return {
          ok: false,
          status: completion.error.status,
          code: completion.error.code,
          error: `Gemini Live unavailable (${geminiFailureReason}); Qwen Local offline (${qwenResult.error}); OpenRouter fallback failed (${completion.error.message}).`,
          failoverNotice: completion.failoverNotice,
        };
      }
      activeSource = 'openrouter';
      activeModel = completion.model;
      activeText = completion.text;
      activeUsage = completion.usage;
      activeUsedFallback = true;
      activeTtftMs = completion.ttftMs ?? null;
      activeTokensPerSec = completion.tokensPerSec ?? null;
      activeCacheHit = Boolean(completion.cacheHit);
      activeFailoverDelayMs += completion.failoverDelayMs ?? 0;
      activeFailoverNotice = `Fallback to OpenRouter (${completion.model}) — Gemini Live unavailable and Qwen Local offline.`;
      credentialVault.recordVerification(req.scopeKey, 'openrouter', true);
    } else {
      return {
        ok: false,
        status: 503,
        code: geminiReady ? 'ALL_BRAINS_UNAVAILABLE' : 'GEMINI_AND_QWEN_OFFLINE',
        error: `Gemini Live is unavailable (${geminiFailureReason}) and Qwen Local fallback is offline (${qwenResult.error}). Add GEMINI_API_KEY in Settings → Secrets or run Ollama with Qwen locally.`,
      };
    }
  }

  const llmElapsedMs = Date.now() - llmStartMs;

  if (activeSource === 'openrouter') {
    const usedModelInfo = catalog.find((m) => m.id === activeModel);
    recordModelOutcome({
      brainId: dynamicRoute.primaryBrain,
      model: activeModel,
      previousModel: activeUsedFallback ? routing.primary : null,
      reason: dynamicRoute.routingReason,
      ok: true,
      elapsedMs: llmElapsedMs,
      usedFallback: activeUsedFallback,
      promptTokens: activeUsage?.promptTokens,
      completionTokens: activeUsage?.completionTokens,
      promptPricePerMillion: usedModelInfo?.promptPricePerMillion,
      completionPricePerMillion: usedModelInfo?.completionPricePerMillion,
      complexityLevel: dynamicRoute.complexityLevel ?? preClass.complexityLevel,
    });
  }

  // Step 6: Parse reply & resolve 3-signal emotion transition
  const parsed = isStreaming
    ? {
        text: activeText,
        suggestedEmotion: req.currentEmotion,
        userEmotion: 'neutral' as EmotionKey,
        userSecondaryEmotions: [] as EmotionKey[],
        confidence: 0.45,
        reason: 'Live streaming response (tone follows active baseline until analyzed).',
      }
    : parseStructuredModelOutput(activeText);

  if (!parsed.text) {
    return {
      ok: false,
      status: 502,
      code: 'EMPTY_RESPONSE',
      error: `${activeModel} returned an empty response. Please try again.`,
    };
  }

  const emotionAnalysis = resolveEmotionTransition({
    currentEmotion: req.currentEmotion,
    candidateJarvisEmotion: parsed.suggestedEmotion,
    userEmotion: parsed.userEmotion,
    userSecondaryEmotions: parsed.userSecondaryEmotions,
    confidence: parsed.confidence,
    reason: parsed.reason,
    commandMatch: null,
  });

  // Step 7: Save short-term conversation + messages to Local SQLite / Neon PostgreSQL
  let savedConversationId: string | null = req.conversationId ?? null;
  const userUidForCache = memoryOwner.uid;
  const persistConversationTurn = async (): Promise<string | null> => {
    if (!userRecord) return savedConversationId;
    try {
      const id = await upsertConversationTurn({
        userId: userRecord.id,
        conversationId: req.conversationId ?? null,
        retentionDays: userRecord.retentionDaysShortTerm,
        userMessage: req.prompt,
        assistantReply: parsed.text,
        userEmotion: emotionAnalysis.userEmotion,
        jarvisEmotion: emotionAnalysis.jarvisEmotion,
        sphereExpression: emotionAnalysis.jarvisEmotion,
        modelLabel: activeModel,
        agent: agent.name,
        task,
        viaVoice: req.viaVoice,
        language: req.language,
      });
      savedConversationId = id;
      return id;
    } catch {
      // Non-fatal: keep main chat reply intact
      return savedConversationId;
    }
  };

  // Keep the first non-streaming text turn synchronous so the client gets a stable thread ID;
  // for voice, streaming, and existing threads, persist non-blockingly for instant response times.
  const shouldAwaitPersist = Boolean(userRecord && !isStreaming && !req.viaVoice && !req.conversationId);
  const persistPromise = shouldAwaitPersist ? await persistConversationTurn() : null;
  if (persistPromise) {
    savedConversationId = persistPromise;
  }

  // Step 8: Post-turn Intelligent Memory Extraction via OpenRouter
  const memoriesSaved: MemoryItem[] = [];
  const pendingSensitiveMemories: PendingSensitiveMemory[] = [];
  let conflictsDetected = 0;

  const runExtraction = async () => {
    if (!apiKey || !userRecord || !userRecord.autoMemoryExtraction || !snapshotForExtraction) return;

    const emotionModel = prefs.taskModels.emotion || prefs.primaryModel;
    const emotionalMemoryEnabled = snapshotForExtraction.settings.emotionalMemoryEnabled;
    const extracted = await extractStructuredIntelligenceWithOpenRouter({
      apiKey,
      userPrompt: req.prompt,
      assistantReply: parsed.text,
      existingProjects: snapshotForExtraction.projects.map((p) => p.name),
      existingTitles: [
        ...snapshotForExtraction.personalMemories.map((p) => p.title),
        ...snapshotForExtraction.userPreferences.map((p) => p.label),
      ],
      emotionalMemoryEnabled,
      model: emotionModel,
      fallbackModel: routing.fallback,
      appName: prefs.openRouterAppName,
      siteUrl: prefs.openRouterSiteUrl,
    });

    // Save personal memories (gate sensitive items for confirmation)
    for (const item of extracted.personal) {
      if (item.isSensitive) {
        pendingSensitiveMemories.push({
          category: 'personal',
          title: item.title,
          content: item.content,
          reason: 'Contains personal details — confirm before saving.',
        });
        continue;
      }
      try {
        const saved = await createPersonalMemory(userRecord.id, {
          title: item.title,
          content: item.content,
          categorySlug: item.categorySlug,
          memoryKind: item.memoryKind,
          importance: item.importance,
          confidence: item.confidence,
          sourceType: 'auto_extracted',
          sourceLabel: 'Extracted from chat',
          inferenceReason: item.inferenceReason,
          userApproved: true,
        });
        if (saved.conflictStatus === 'conflict') conflictsDetected++;
        memoriesSaved.push({
          id: saved.id,
          category: 'personal',
          title: saved.title,
          content: saved.content,
          updatedAt: 'Just now',
          updatedAtIso: saved.updatedAtIso,
          sourceLabel: saved.sourceLabel,
          sourceType: saved.sourceType,
          importance: saved.importance,
          version: saved.version,
          conflictStatus: saved.conflictStatus,
          memoryTable: 'personal_memories',
        });
      } catch {
        // Skip invalid/blocked entry cleanly
      }
    }

    // Save structured preferences
    for (const pref of extracted.preferences) {
      try {
        const saved = await upsertUserPreference(userRecord.id, {
          category: pref.category,
          label: pref.label,
          value: pref.value,
          rationale: pref.rationale,
          importance: pref.importance,
          sourceType: 'auto_extracted',
          sourceLabel: 'Learned from chat',
          userApproved: true,
        });
        memoriesSaved.push({
          id: saved.id,
          category: 'preferences',
          title: saved.label,
          content: saved.value,
          updatedAt: 'Just now',
          updatedAtIso: saved.updatedAtIso,
          sourceLabel: saved.sourceLabel,
          sourceType: saved.sourceType,
          memoryTable: 'user_preferences',
        });
      } catch {
        // Skip invalid entry
      }
    }

    // Save knowledge notes
    for (const km of extracted.knowledge) {
      try {
        const saved = await createKnowledgeMemory(userRecord.id, {
          title: km.title,
          content: km.content,
          knowledgeType: km.knowledgeType,
          summary: km.summary,
          importance: km.importance,
          sourceType: 'auto_extracted',
          sourceLabel: 'Saved from chat',
        });
        memoriesSaved.push({
          id: saved.id,
          category: 'reference',
          title: saved.title,
          content: saved.content,
          updatedAt: 'Just now',
          updatedAtIso: saved.updatedAtIso,
          sourceLabel: saved.sourceLabel,
          sourceType: saved.sourceType,
          memoryTable: 'knowledge_memories',
        });
      } catch {
        // Skip invalid entry
      }
    }

    // Update or create independent project workspaces
    for (const pu of extracted.projectUpdates) {
      try {
        const existing = snapshotForExtraction.projects.find(
          (p) => p.name.toLowerCase() === pu.name.toLowerCase(),
        );
        let projectId: string;
        if (existing) {
          const updated = await updateProject(userRecord.id, existing.id, {
            purpose: pu.purpose ?? existing.purpose,
            requirements: pu.requirements ?? existing.requirements,
            goals: pu.goals ?? existing.goals,
            decisions: pu.decisions
              ? existing.decisions
                ? `${existing.decisions}\n• ${pu.decisions}`
                : pu.decisions
              : existing.decisions,
            problems: pu.problems ?? existing.problems,
            previousAttempts: pu.previousAttempts ?? existing.previousAttempts,
            currentProgress: pu.currentProgress ?? existing.currentProgress,
            nextSteps: pu.nextSteps ?? existing.nextSteps,
            changeReason: 'chat_update',
            changedBy: 'openrouter_extractor',
          });
          projectId = updated?.id ?? existing.id;
        } else {
          const created = await createProject(userRecord.id, {
            name: pu.name,
            purpose: pu.purpose,
            requirements: pu.requirements,
            goals: pu.goals,
            decisions: pu.decisions,
            problems: pu.problems,
            previousAttempts: pu.previousAttempts,
            currentProgress: pu.currentProgress,
            nextSteps: pu.nextSteps,
          });
          projectId = created.id;
        }

        if (pu.currentProgress || pu.decisions) {
          await addProjectMemoryNote(userRecord.id, projectId, {
            title: pu.currentProgress ? 'Progress update' : 'Key decision',
            content: pu.currentProgress || pu.decisions || '',
            memoryType: pu.currentProgress ? 'progress' : 'decision',
            sourceType: 'auto_extracted',
            sourceLabel: 'Project chat update',
          });
        }
        for (const taskTitle of pu.newTasks) {
          await addProjectTask(userRecord.id, projectId, {
            title: taskTitle,
            status: 'pending',
          });
        }
        memoriesSaved.push({
          id: projectId,
          category: 'projects',
          title: pu.name,
          content: pu.currentProgress || pu.goals || pu.purpose || 'Updated project context.',
          updatedAt: 'Just now',
          sourceLabel: 'Project continuity',
          sourceType: 'auto_extracted',
          memoryTable: 'projects',
        });
      } catch {
        // Skip invalid project update
      }
    }

    // Save temporary emotional cue (ONLY if emotionalMemoryEnabled === true)
    if (emotionalMemoryEnabled && extracted.emotionalContext) {
      try {
        await recordEmotionalContextMemory(userRecord.id, {
          conversationId: savedConversationId,
          projectId: projectResumed?.id ?? null,
          userEmotionCue: emotionAnalysis.userEmotion,
          userSecondaryEmotions: emotionAnalysis.userSecondaryEmotions,
          responseIntention: emotionAnalysis.jarvisEmotion,
          sphereExpression: emotionAnalysis.jarvisEmotion,
          contextSummary: extracted.emotionalContext.contextSummary,
          supportStyle: extracted.emotionalContext.supportStyle ?? null,
          confidence: Math.min(0.8, emotionAnalysis.confidence),
          ttlDays: 14,
        });
        if (
          extracted.emotionalContext.patternKey &&
          extracted.emotionalContext.preferredResponseStyle
        ) {
          await observeEmotionalInteractionPattern(userRecord.id, {
            patternKey: extracted.emotionalContext.patternKey,
            observation:
              extracted.emotionalContext.patternObservation ||
              extracted.emotionalContext.contextSummary,
            preferredResponseStyle: extracted.emotionalContext.preferredResponseStyle,
            userApproved: false,
          });
        }
      } catch {
        // Non-fatal
      }
    }

    if (
      userUidForCache &&
      (memoriesSaved.length > 0 || (emotionalMemoryEnabled && Boolean(extracted.emotionalContext)))
    ) {
      invalidateMemorySnapshotCache(userUidForCache);
    }
  };

  // Always run background extraction off the critical response path so both
  // text chat and voice replies return immediately after OpenRouter completes.
  void (async () => {
    if (!shouldAwaitPersist && userRecord) {
      await persistConversationTurn();
    }
    await runExtraction();
  })().catch(() => {});

  // Step 9: Deterministic Quality Control & Transparency Block
  const qualityReview = runQualityReview({
    prompt: req.prompt,
    replyText: parsed.text,
    intent,
    toolsExecuted: [
      activeSource === 'gemini-live'
        ? 'gemini_live'
        : activeSource === 'qwen-local'
          ? 'qwen_local_fallback'
          : 'openrouter_chat',
      ...(memoriesUsed.length > 0 ? ['memory_retrieval'] : []),
      ...(collaboration.multiAgent ? ['multi_agent_coordination'] : []),
      'quality_reviewer',
    ],
    source: activeSource,
  });
  const transparency = buildTransparencyBlock({
    snapshot: selfSnapshot,
    intent,
    collaboration,
    model: activeModel,
    usedFallback: activeUsedFallback,
    memoriesUsedCount: memoriesUsed.length,
    qualityReview,
    viaVoice: req.viaVoice,
    fallbackBlockedReason: routing.fallbackBlockedReason,
  });

  const totalResponseMs = Math.max(0, Math.round((performance.now() - turnStartPerf) * 10) / 10);
  const localProcessingMs = Math.round((intentRecognitionMs + contextPrepMs) * 10) / 10;
  const timing = performanceTelemetry.record({
    thinkingLevel: thinking.level,
    intentCategory: thinking.intent.category,
    model: activeModel,
    source: activeSource,
    intentRecognitionMs,
    contextPrepMs,
    modelTtftMs: activeTtftMs,
    tokensPerSec: activeTokensPerSec,
    totalResponseMs,
    toolExecMs: 0,
    failoverDelayMs: activeFailoverDelayMs,
    localProcessingMs,
    networkModelMs: llmElapsedMs,
    cacheHit: activeCacheHit,
    historyTurnsSent: optimizedCtx.keptTurns,
    historyTurnsDropped: optimizedCtx.droppedTurns,
    historySummarized: optimizedCtx.summarized,
    usedFallback: activeUsedFallback,
  });

  return {
    ok: true,
    text: parsed.text,
    conversationId: savedConversationId,
    suggestedEmotion: emotionAnalysis.jarvisEmotion,
    emotionAnalysis,
    source: activeSource,
    model: activeModel,
    task,
    agent: agent.name,
    usedFallback: activeUsedFallback,
    usage: activeUsage,
    memoriesUsed,
    memoriesSaved,
    pendingSensitiveMemories,
    projectResumed,
    conflictsDetected,
    memoryStatus,
    collaboration,
    goalPlan,
    qualityReview,
    transparency,
    multiBrain: multiBrainMeta,
    failoverNotice: activeFailoverNotice,
    thinkingLevel: thinking.level,
    intentCategory: thinking.intent.category,
    timing,
  };
}
