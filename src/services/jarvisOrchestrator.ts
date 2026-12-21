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
import { buildUnifiedPersonalityPrompt } from './multiBrain/personalityLayer.ts';
import { interpretVoiceControlCommand } from './multiBrain/voiceCommandInterpreter.ts';
import type { OpenRouterUsageSnapshot } from './openRouterService.ts';
import { listTasksForScope } from './taskManager.ts';
import { multiProviderOrchestrator } from './providers/orchestrator.ts';
import { callVisionUnifiedModel } from './visionUnifiedClient.ts';
import { listDiscoveredModels } from './providers/providerStore.ts';
import type { TaskKind } from './providers/types.ts';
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
import type { BrainId } from '../types/multiBrain.ts';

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
      'You are JARVIS, a calm, articulate, intelligent personal AI desktop companion powered via OpenRouter.',
    'You understand English, Hindi, and Hindi-English code-switching naturally; reply in the user’s language.',
  ];

  if (options.selfAwarenessInstruction) parts.push(options.selfAwarenessInstruction);
  if (options.collaborationInstruction) parts.push(options.collaborationInstruction);
  if (options.goalInstruction) parts.push(options.goalInstruction);
  if (options.agentInstruction) parts.push(options.agentInstruction);
  if (options.emotionInstruction) parts.push(options.emotionInstruction);
  if (options.memoryContextBlock) parts.push(options.memoryContextBlock);

  parts.push(
    options.jsonOutput
      ? 'Respond ONLY with natural, conversational plain text — never output JSON objects, metadata keys (reply, userEmotion, secondaryEmotions, jarvisEmotion, confidence, reason), or internal debugging details. Emotional intelligence is tracked separately behind the scenes.'
      : 'Respond directly with natural, conversational plain text suitable for live streaming display. Never output JSON metadata or internal reasoning.',
  );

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

export interface OrchestratorRequest {
  scopeKey: string;
  user?: { uid: string; email?: string } | null;
  conversationId?: string | null;
  prompt: string;
  history: ChatHistoryItem[];
  currentEmotion: EmotionKey;
  viaVoice?: boolean;
  language?: string;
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
  source: 'openrouter' | 'local';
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
  providerId?: string | null;
  estimatedCostUsd?: number;
  estimatedCostInr?: number;
  failoverChain?: string[];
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
        const mb = prefs.multiBrain;
        replyText = `JARVIS 3.0 autonomous routing is active${mb.freeOnly ? ' (Free-Only mode)' : ''}. Fast Primary Brain: ${reg.fastModel || prefs.primaryModel}. Advanced Reasoning Brain: ${reg.reasoningModel || 'auto'}. Coding Brain: ${reg.codingModel || 'auto'}. Vision Brain: ${reg.visionModel || 'auto'}.`;
      } else if (voiceCmd.category === 'system_status') {
        const liveCount = BRAIN_LIST.filter((b) => b.status === 'live').length;
        const partialCount = BRAIN_LIST.filter((b) => b.status === 'partial').length;
        const reqConfigCount = BRAIN_LIST.filter((b) => b.status === 'requires-config').length;
        const activeCount = getActiveOrchestrationTasks().length;
        const hasKey = Boolean(credentialVault.getSecret(req.scopeKey, 'openrouter'));
        const reg = getAiSystemRegistry(req.scopeKey);
        replyText = `JARVIS Core is ${hasKey ? 'connected to OpenRouter' : 'waiting for an OpenRouter API key'}${reg.freeOnlyEnforced ? ' (Free-Only mode active)' : ''}. ${liveCount} of ${BRAIN_LIST.length} specialist brains are fully live (including Creative Director & Audio), ${partialCount} work in partial mode (Research & Coding), and ${reqConfigCount} need external hosts or authorization (Windows control & Communication). Active background tasks: ${activeCount}.`;
      }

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

  // Step 2: Retrieve credentials & preferences for this user scope
  const apiKey = credentialVault.getSecret(req.scopeKey, 'openrouter');
  const nvidiaApiKey = credentialVault.getSecret(req.scopeKey, 'nvidia');
  const hasMultiProviderPool = listDiscoveredModels(req.scopeKey).length > 0;

  // NVIDIA Direct is VISION's primary hosted provider. It is managed by the
  // central vision client, not by the legacy OpenRouter-only provider pool.
  // Route NVIDIA-only accounts through that client instead of incorrectly
  // reporting that no AI provider key is configured.
  if (!apiKey && nvidiaApiKey) {
    try {
      const result = await callVisionUnifiedModel({
        brainId: 'reasoning',
        brainName: 'VISION Core',
        task: classifyPromptTask(req.prompt, req.viaVoice),
        systemPrompt: buildJarvisSystemInstruction({
          agentInstruction: 'You are VISION, a capable and concise personal AI assistant.',
          emotionInstruction: buildEmotionSystemInstruction(req.currentEmotion, null),
          memoryContextBlock: '',
          personalityInstruction: buildUnifiedPersonalityPrompt({
            primaryBrain: 'reasoning',
            collaboratingBrains: [],
            language: req.language,
            viaVoice: req.viaVoice,
          }),
          jsonOutput: false,
          viaVoice: req.viaVoice,
        }),
        message: req.prompt,
        history: req.history.map((h) => ({ role: h.role, content: h.content })),
        nvidiaApiKey,
        preferredProvider: 'nvidia',
        allowFailover: false,
        temperature: 0.4,
        maxTokens: req.viaVoice ? 1024 : 2048,
        stream: Boolean(req.stream && req.onDelta),
        priority: 'high',
        signal: req.signal,
        onToken: req.onDelta,
      });
      const emotionAnalysis = resolveEmotionTransition({
        currentEmotion: req.currentEmotion,
        candidateJarvisEmotion: req.currentEmotion,
        userEmotion: 'neutral',
        userSecondaryEmotions: [],
        confidence: 0.75,
        reason: 'NVIDIA Direct response.',
      });
      return {
        ok: true,
        text: result.content,
        conversationId: req.conversationId ?? null,
        suggestedEmotion: emotionAnalysis.jarvisEmotion,
        emotionAnalysis,
        source: 'openrouter',
        model: `nvidia:${result.model}`,
        task: classifyPromptTask(req.prompt, req.viaVoice),
        agent: 'JARVIS Core',
        usedFallback: result.fallbackUsed,
        usage: {
          promptTokens: result.usage.promptTokens,
          completionTokens: result.usage.completionTokens,
          totalTokens: result.usage.totalTokens,
        },
        memoriesUsed: [],
        memoriesSaved: [],
        pendingSensitiveMemories: [],
        memoryStatus: 'unauthenticated',
        failoverNotice: result.fallbackUsed ? 'NVIDIA Direct failover was used.' : null,
        providerId: 'nvidia',
        estimatedCostUsd: 0,
        estimatedCostInr: 0,
        failoverChain: result.attempts.map((a) => `${a.provider ?? 'nvidia'}:${a.model}`),
      };
    } catch (err) {
      return {
        ok: false,
        status: err instanceof Error && 'httpStatus' in err ? Number((err as Error & { httpStatus: number }).httpStatus) : 502,
        code: err instanceof Error && 'code' in err ? String((err as Error & { code: string }).code) : 'NVIDIA_REQUEST_FAILED',
        error: err instanceof Error ? err.message : 'NVIDIA Direct request failed.',
      };
    }
  }

  if (!apiKey && !hasMultiProviderPool) {
    return {
      ok: false,
      status: 503,
      code: 'MISSING_API_KEY',
      error:
        'No AI provider key is configured yet. Connect NVIDIA Direct or OpenRouter in Settings → Connections & Security → AI Providers, or start local Ollama.',
    };
  }

  const prefs = getUserAiPreferences(req.scopeKey);
  const task = classifyPromptTask(req.prompt, req.viaVoice);
  const legacyRouting = buildModelRoutingPlan(task, prefs, req.scopeKey);
  const hasInlineImage = /\bdata:image\/[a-z+]+;base64,/i.test(req.prompt);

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
    Boolean(registry.modelIntelligenceActive && assignedChain.primary && (!hasInlineImage || assignedChain.assignment.supportsVision));

  // Only block on OpenRouter catalog refresh when we have an OpenRouter key and no cached autonomous assignment
  const catalogResult =
    canSkipCatalogFetch || !apiKey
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
  const collaboration = buildAgentCollaborationPlan(req.prompt, task, agent.name);
  const goalPlan = buildGoalPlan(req.prompt, collaboration, intent);
  const scopeTasks = listTasksForScope(req.scopeKey);
  const localTtsStatus = await (await import('./localTtsService.ts')).localTtsEngine.getStatus();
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
    routingReason: multiBrainMeta.routingReason,
    capabilityGap: multiBrainMeta.capabilityGap,
    fallbackBlockedReason: multiBrainMeta.fallbackBlockedReason,
    fallbackModels: routing.fallbacks,
  });

  // Step 3: Intelligent Multi-System Retrieval (Local SQLite / Neon PostgreSQL)
  let userRecord: Awaited<ReturnType<typeof getOrCreateUser>> | null = null;
  let memoryStatus: 'active' | 'disabled' | 'unauthenticated' | 'error' = 'unauthenticated';
  const memoriesUsed: Array<{ id: string; title: string; category: MemoryCategory }> = [];
  const contextBlocks: string[] = [];
  let projectResumed: { id: string; name: string; versionNumber: number } | null = null;
  let snapshotForExtraction: Awaited<ReturnType<typeof getMemoryCentreSnapshot>> | null = null;
  const retrievalLogItems: Array<{
    memoryTable: MemoryTableName;
    memoryId: string;
    relevanceScore: number;
    retrievalReason: string;
  }> = [];

  const retrievalQuery = [req.prompt, ...req.history.slice(-2).map((h) => h.content)].join(' ');

  const memoryOwner = req.user
    ? { uid: req.user.uid, email: req.user.email ?? '' }
    : { uid: 'local_workspace', email: 'local@device' };

  {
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
  const emotionInstruction = buildEmotionSystemInstruction(req.currentEmotion, null);
  const isStreaming = Boolean(req.stream && req.onDelta);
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

  const unifiedPersonalityPrompt = buildUnifiedPersonalityPrompt({
    primaryBrain: dynamicRoute.primaryBrain,
    collaboratingBrains: dynamicRoute.collaboratingBrains,
    language: req.language,
    viaVoice: req.viaVoice,
  });
  const capabilityGapInstruction = dynamicRoute.capabilityGap
    ? `Capability limitation to communicate honestly in your reply: ${dynamicRoute.capabilityGap}`
    : '';

  const systemInstruction = buildJarvisSystemInstruction({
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

  // Generous token headroom prevents free reasoning models from burning all tokens
  // inside internal reasoning blocks and returning empty visible content.
  const completionMaxTokens = req.viaVoice ? (isStreaming ? 650 : 1024) : 2048;
  const reasoningEffort = req.viaVoice ? 'low' : undefined;

  // Step 5: Execute via Multi-Provider Orchestrator when verified pool models exist;
  // fall back to legacy OpenRouter Central Neural Request Manager otherwise.
  const llmStartMs = Date.now();
  const freeOnly =
    prefs.multiBrain.freeOnly !== false && !prefs.multiBrain.allowPaidFallback;
  const candidateModels = Array.from(
    new Set(
      [
        routing.primary,
        ...(routing.fallbacks ?? []),
        ...(routing.fallback ? [routing.fallback] : []),
        ...(dynamicRoute.primaryBrain === 'reasoning' || dynamicRoute.primaryBrain === 'planning'
          ? [PREFERRED_PRIMARY_MODEL]
          : []),
      ].filter((id): id is string => Boolean(id && id.trim())),
    ),
  );

  const mapBrainToTaskKind = (brainId: string, needsVision: boolean): TaskKind => {
    if (needsVision || brainId === 'vision') return 'vision';
    if (brainId === 'coding' || brainId === 'debugging') return 'coding';
    if (brainId === 'research') return 'research';
    if (brainId === 'writing' || brainId === 'creative') return 'writing';
    if (brainId === 'planning' || brainId === 'memory') return 'planning';
    if (brainId === 'reasoning' || brainId === 'math') return 'reasoning';
    return req.viaVoice ? 'chat' : 'chat';
  };

  let completion: {
    ok: true;
    text: string;
    model: string;
    providerId: string;
    usedFallback: boolean;
    usage: OpenRouterUsageSnapshot | null;
    failoverNotice: string | null;
    estimatedCostUsd: number;
    estimatedCostInr: number;
    failoverChain: string[];
  } | {
    ok: false;
    error: { status: number; code: string; message: string };
    failoverNotice: string | null;
  } | null = null;

  if (hasMultiProviderPool) {
    const mappedTask = mapBrainToTaskKind(
      dynamicRoute.primaryBrain,
      Boolean(dynamicRoute.requiresVisionModel || hasInlineImage),
    );
    const orchRes = await multiProviderOrchestrator.execute({
      scopeKey: req.scopeKey,
      brainId: dynamicRoute.primaryBrain,
      task: mappedTask,
      prompt: req.prompt,
      systemInstruction,
      history: req.history.map((h) => ({ role: h.role, content: h.content })),
      requireVision: Boolean(dynamicRoute.requiresVisionModel || hasInlineImage),
      jsonMode: isStreaming ? false : routing.supportsStructuredOutput,
      maxTokens: completionMaxTokens,
      stream: isStreaming,
      signal: req.signal,
      onFirstToken: req.onFirstToken
        ? (ttftMs, providerId, modelId) => req.onFirstToken?.(ttftMs, `${providerId}:${modelId}`)
        : undefined,
      onDelta: req.onDelta,
    });

    if (orchRes.ok && orchRes.text) {
      completion = {
        ok: true,
        text: orchRes.text,
        model: orchRes.modelId ? `${orchRes.providerId}:${orchRes.modelId}` : 'multi-provider',
        providerId: orchRes.providerId ?? 'multi-provider',
        usedFallback: orchRes.usedFailover,
        usage: {
          promptTokens: orchRes.promptTokens,
          completionTokens: orchRes.completionTokens,
          totalTokens: orchRes.promptTokens + orchRes.completionTokens,
        },
        failoverNotice: orchRes.usedFailover ? orchRes.failoverReason : null,
        estimatedCostUsd: orchRes.estimatedCostUsd,
        estimatedCostInr: orchRes.estimatedCostInr,
        failoverChain: orchRes.failoverChain,
      };
    } else if (orchRes.privacyBlocked || orchRes.budgetBlocked || !apiKey) {
      completion = {
        ok: false,
        error: {
          status: orchRes.privacyBlocked || orchRes.budgetBlocked ? 403 : 503,
          code: orchRes.errorCode || 'PROVIDER_UNAVAILABLE',
          message: orchRes.errorMessage || 'No eligible provider is available.',
        },
        failoverNotice: orchRes.failoverReason,
      };
    }
  }

  if (!completion && apiKey) {
    const legacy = await neuralRequestManager.execute({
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
      history: req.history,
      maxHistoryChars: req.viaVoice ? 4_500 : 9_500,
      jsonMode: isStreaming ? false : routing.supportsStructuredOutput,
      maxTokens: completionMaxTokens,
      reasoningEffort,
      appName: prefs.openRouterAppName,
      siteUrl: prefs.openRouterSiteUrl,
      signal: req.signal,
      onFirstToken: req.onFirstToken,
      onDelta: req.onDelta,
      purpose: 'jarvis_turn',
    });
    completion = legacy.ok
      ? {
          ok: true,
          text: legacy.text,
          model: legacy.model,
          providerId: 'openrouter',
          usedFallback: legacy.usedFallback,
          usage: legacy.usage,
          failoverNotice: legacy.failoverNotice ?? null,
          estimatedCostUsd: 0,
          estimatedCostInr: 0,
          failoverChain: [legacy.model],
        }
      : {
          ok: false,
          error: legacy.error,
          failoverNotice: legacy.failoverNotice ?? null,
        };
  }

  if (!completion) {
    completion = {
      ok: false,
      error: {
        status: 503,
        code: 'NO_HEALTHY_PROVIDER',
        message: 'No healthy AI provider is currently available.',
      },
      failoverNotice: null,
    };
  }
  const llmElapsedMs = Date.now() - llmStartMs;

  if (!completion.ok) {
    recordModelOutcome({
      brainId: dynamicRoute.primaryBrain,
      model: routing.primary,
      reason: dynamicRoute.routingReason,
      ok: false,
      elapsedMs: llmElapsedMs,
      errorCode: completion.error.code,
      complexityLevel: dynamicRoute.complexityLevel ?? preClass.complexityLevel,
    });
    if (apiKey) {
      credentialVault.recordVerification(
        req.scopeKey,
        'openrouter',
        completion.error.code !== 'INVALID_API_KEY',
        completion.error.message,
      );
    }
    return {
      ok: false,
      status: completion.error.status,
      code: completion.error.code,
      error: completion.error.message,
      failoverNotice: completion.failoverNotice,
    };
  }

  const usedModelInfo = catalog.find((m) => m.id === completion.model);
  recordModelOutcome({
    brainId: dynamicRoute.primaryBrain,
    model: completion.model,
    previousModel: completion.usedFallback ? routing.primary : null,
    reason: dynamicRoute.routingReason,
    ok: true,
    elapsedMs: llmElapsedMs,
    usedFallback: completion.usedFallback,
    promptTokens: completion.usage?.promptTokens,
    completionTokens: completion.usage?.completionTokens,
    promptPricePerMillion: usedModelInfo?.promptPricePerMillion,
    completionPricePerMillion: usedModelInfo?.completionPricePerMillion,
    complexityLevel: dynamicRoute.complexityLevel ?? preClass.complexityLevel,
  });

  if (apiKey && completion.providerId === 'openrouter') {
    credentialVault.recordVerification(req.scopeKey, 'openrouter', true);
  }

  // Step 6: Parse reply & resolve 3-signal emotion transition
  const parsed = isStreaming
    ? {
        text: completion.text,
        suggestedEmotion: req.currentEmotion,
        userEmotion: 'neutral' as EmotionKey,
        userSecondaryEmotions: [] as EmotionKey[],
        confidence: 0.45,
        reason: 'Live streaming response (tone follows active baseline until analyzed).',
      }
    : parseStructuredModelOutput(completion.text);

  if (!parsed.text) {
    return {
      ok: false,
      status: 502,
      code: 'EMPTY_RESPONSE',
      error: 'OpenRouter returned an empty response. Please try again.',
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
        modelLabel: completion.model,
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
      'openrouter_chat',
      ...(memoriesUsed.length > 0 ? ['memory_retrieval'] : []),
      ...(collaboration.multiAgent ? ['multi_agent_coordination'] : []),
      'quality_reviewer',
    ],
    source: 'openrouter',
  });
  const transparency = buildTransparencyBlock({
    snapshot: selfSnapshot,
    intent,
    collaboration,
    model: completion.model,
    usedFallback: completion.usedFallback,
    memoriesUsedCount: memoriesUsed.length,
    qualityReview,
    viaVoice: req.viaVoice,
    fallbackBlockedReason: routing.fallbackBlockedReason,
  });

  return {
    ok: true,
    text: parsed.text,
    conversationId: savedConversationId,
    suggestedEmotion: emotionAnalysis.jarvisEmotion,
    emotionAnalysis,
    source: 'openrouter',
    model: completion.model,
    task,
    agent: agent.name,
    usedFallback: completion.usedFallback,
    usage: completion.usage,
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
    failoverNotice: completion.failoverNotice,
    providerId: completion.providerId,
    estimatedCostUsd: completion.estimatedCostUsd,
    estimatedCostInr: completion.estimatedCostInr,
    failoverChain: completion.failoverChain,
  };
}
