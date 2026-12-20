import type {
  BrainId,
  ComplexityLevel,
  DynamicRoutingDecision,
  ModelScoreBreakdown,
  MultiBrainPreferences,
  ScoredModelCandidate,
  SwitchHistoryEntry,
} from '../../types/multiBrain.ts';
import type { OpenRouterModelInfo } from '../modelManager.ts';
import { getBrainDefinition } from './brainRegistry.ts';
import { filterChatCompatibleModels } from './modelIntelligenceEngine.ts';

interface ModelReliabilityStat {
  attempts: number;
  failures: number;
  rateLimits: number;
  avgLatencyMs: number;
  lastErrorAtMs: number | null;
  lastErrorCode?: string;
}

const reliabilityStats = new Map<string, ModelReliabilityStat>();
const switchHistory: SwitchHistoryEntry[] = [];
const MAX_SWITCH_HISTORY = 60;

export function recordModelOutcome(params: {
  brainId: BrainId;
  model: string;
  previousModel?: string | null;
  reason: string;
  ok: boolean;
  elapsedMs: number;
  usedFallback?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  promptPricePerMillion?: number | null;
  completionPricePerMillion?: number | null;
  errorCode?: string;
  complexityLevel?: ComplexityLevel;
}): void {
  const prev = reliabilityStats.get(params.model) ?? {
    attempts: 0,
    failures: 0,
    rateLimits: 0,
    avgLatencyMs: params.elapsedMs,
    lastErrorAtMs: null,
  };
  prev.attempts += 1;
  if (!params.ok) {
    prev.failures += 1;
    prev.lastErrorAtMs = Date.now();
    prev.lastErrorCode = params.errorCode;
    if (params.errorCode === 'RATE_LIMITED') prev.rateLimits += 1;
  }
  prev.avgLatencyMs = Math.round(prev.avgLatencyMs * 0.7 + params.elapsedMs * 0.3);
  reliabilityStats.set(params.model, prev);

  let estimatedCostUsd: number | null = null;
  if (
    typeof params.promptTokens === 'number' &&
    typeof params.completionTokens === 'number' &&
    (params.promptPricePerMillion !== null && params.promptPricePerMillion !== undefined) &&
    (params.completionPricePerMillion !== null && params.completionPricePerMillion !== undefined)
  ) {
    estimatedCostUsd = Number(
      (
        (params.promptTokens / 1_000_000) * params.promptPricePerMillion +
        (params.completionTokens / 1_000_000) * params.completionPricePerMillion
      ).toFixed(6),
    );
  }

  switchHistory.unshift({
    id: `sw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestampIso: new Date().toISOString(),
    brainId: params.brainId,
    model: params.model,
    previousModel: params.previousModel ?? null,
    reason: params.reason,
    usedFallback: Boolean(params.usedFallback),
    elapsedMs: Math.round(params.elapsedMs),
    ok: params.ok,
    promptTokens: params.promptTokens,
    completionTokens: params.completionTokens,
    estimatedCostUsd,
    errorCode: params.errorCode,
    complexityLevel: params.complexityLevel,
  });
  if (switchHistory.length > MAX_SWITCH_HISTORY) {
    switchHistory.length = MAX_SWITCH_HISTORY;
  }
}

export function getSwitchHistory(limit = 30): SwitchHistoryEntry[] {
  return switchHistory.slice(0, limit);
}

export function getModelReliabilitySnapshot(): Record<string, ModelReliabilityStat> {
  return Object.fromEntries(reliabilityStats.entries());
}

/**
 * Deterministic classifier mapping any user prompt to primary + collaborating specialist brains.
 * Never invents unnecessary multi-agent overhead for simple questions.
 */
export function classifyBrainsForPrompt(
  prompt: string,
  options?: {
    hasImage?: boolean;
    explicitBrain?: BrainId;
    viaVoice?: boolean;
  },
): {
  primaryBrain: BrainId;
  collaboratingBrains: BrainId[];
  multiBrain: boolean;
  complexityLevel: ComplexityLevel;
  requiresImageProvider: boolean;
  requiresWebSearch: boolean;
  requiresOsBridge: boolean;
  requiresVisionModel: boolean;
} {
  const lower = prompt.toLowerCase().trim();

  const wantsImageGen =
    /\b(paint|draw|generate an? image|create an? image|make a logo|design a poster|illustrate|digital painting|create artwork|render a picture|thumbnail)\b/.test(
      lower,
    );
  const wantsVideoOrCreative =
    wantsImageGen ||
    /\b(video edit|edit video|storyboard|shot list|creative brief|campaign|youtube script|reel|short film|ffmpeg|trim clip|subtitle|caption video)\b/.test(
      lower,
    );
  const wantsAudio =
    /\b(music track|sound effect|sfx|voiceover|podcast edit|normalize audio|loudness|mix audio|audio track|voice profile|kokoro|tts)\b/.test(
      lower,
    );
  const wantsCameraOrVision =
    Boolean(options?.hasImage) ||
    /\b(camera|webcam|what do you see|in front of my camera|look at this|look at my|identify this object|read this document|scan this qr|ocr|image)\b/.test(
      lower,
    );
  const wantsLiveWeb =
    /\b(latest|today'?s?|current news|right now|stock price|weather today|recent developments|search the web|look up online|find sources|verify online)\b/.test(
      lower,
    );
  const wantsCommunication =
    /\b(gmail|email|inbox|unread|mail|whatsapp|text message|send message|reply to|draft email|draft a message|summarize emails|summarise emails|message summary)\b/.test(
      lower,
    );
  const wantsOsAction =
    /\b(open (?:chrome|notepad|vscode|spotify|calculator|explorer|file explorer)|delete file|move file|launch app|shutdown|restart pc|submit form|click button|control mouse|keyboard shortcut|type on screen)\b/.test(
      lower,
    );
  const wantsCode =
    /\b(code|bug|debug|typescript|javascript|python|react|sql|api|function|refactor|compile|error|stack trace|css|html|website|app|database|schema|test)\b/.test(
      lower,
    );
  const wantsTeaching =
    /\b(explain|teach|learn|roadmap|quiz|tutorial|psychology|concept|how does|beginner|practice exercise|study)\b/.test(
      lower,
    );
  const wantsBusiness =
    /\b(business plan|market research|pricing|revenue|profit|roi|strategy|pitch deck|budget|startup|financial)\b/.test(
      lower,
    );
  const wantsPlanning =
    /\b(plan|schedule|workflow|checklist|project plan|milestones|break down|step-by-step plan|organize|presentation)\b/.test(
      lower,
    );
  const wantsResearch =
    /\b(research|compare|sources|citations|report|literature|benchmark|deep dive|findings)\b/.test(
      lower,
    );
  const wantsWriting =
    /\b(write|essay|script|poem|story|report|documentation|proofread|edit this|presentation|draft)\b/.test(
      lower,
    );
  const wantsMemory =
    /\b(remember|what do you know about|previous decision|last time we|my preference|recall)\b/.test(
      lower,
    );
  const wantsReasoning =
    /\b(why|prove|derive|calculate|logic|trade-?off|solve|equation|paradox|analyse|analyze|architect|complex)\b/.test(
      lower,
    );
  const isQuickEveryday =
    !wantsVideoOrCreative &&
    !wantsAudio &&
    !wantsCameraOrVision &&
    !wantsLiveWeb &&
    !wantsCommunication &&
    !wantsOsAction &&
    !wantsCode &&
    !wantsBusiness &&
    !wantsResearch &&
    !wantsWriting &&
    !wantsPlanning &&
    !wantsReasoning &&
    (Boolean(options?.viaVoice) ||
      prompt.trim().length <= 100 ||
      /^(hi|hello|hey|good morning|good evening|good afternoon|how are you|thanks|thank you|ok|okay|what time|tell me a joke|who are you|namaste|kya haal)\b/.test(
        lower,
      ));

  // Determine primary brain (14 specialist brains under JARVIS Core)
  // Everyday conversation defaults to the Fast Primary Brain (nvidia/nemotron-3.5-lightning:free)
  let primaryBrain: BrainId = options?.explicitBrain ?? 'fast';
  if (!options?.explicitBrain) {
    if (wantsCameraOrVision) primaryBrain = 'vision';
    else if (wantsCommunication) primaryBrain = 'communication';
    else if (wantsOsAction) primaryBrain = 'computer';
    else if (wantsCode) primaryBrain = 'coding';
    else if (wantsVideoOrCreative) primaryBrain = 'creative';
    else if (wantsAudio) primaryBrain = 'audio';
    else if (wantsMemory && !wantsCode && !wantsWriting) primaryBrain = 'memory';
    else if (wantsBusiness) primaryBrain = 'business';
    else if (wantsTeaching && !wantsResearch) primaryBrain = 'teaching';
    else if (wantsResearch) primaryBrain = 'research';
    else if (wantsWriting) primaryBrain = 'writing';
    else if (wantsPlanning) primaryBrain = 'planning';
    else if (wantsReasoning) primaryBrain = 'reasoning';
    else if (isQuickEveryday) primaryBrain = 'fast';
    else primaryBrain = 'fast';
  }

  // Genuine multi-brain collaboration only when distinct specialties meaningfully combine
  const collabSet = new Set<BrainId>();
  if (primaryBrain === 'research' && wantsWriting) collabSet.add('writing');
  if (primaryBrain === 'research' && (wantsVideoOrCreative || /\bpresentation|slides|visual\b/.test(lower))) {
    collabSet.add('creative');
  }
  if (primaryBrain === 'creative' && wantsWriting) collabSet.add('writing');
  if (primaryBrain === 'creative' && wantsAudio) collabSet.add('audio');
  if (primaryBrain === 'coding' && wantsPlanning) collabSet.add('planning');
  if (primaryBrain === 'coding' && wantsReasoning) collabSet.add('reasoning');
  if (primaryBrain === 'vision' && wantsResearch) collabSet.add('research');
  if (primaryBrain === 'vision' && (wantsTeaching || wantsReasoning)) collabSet.add('reasoning');
  if (primaryBrain === 'planning' && wantsCode) collabSet.add('coding');
  if (primaryBrain === 'planning' && wantsResearch) collabSet.add('research');
  if (primaryBrain === 'business' && wantsResearch) collabSet.add('research');
  if (primaryBrain === 'writing' && wantsResearch) collabSet.add('research');
  if (primaryBrain === 'communication' && wantsWriting) collabSet.add('writing');
  if (/\bpresentation\b/.test(lower) && wantsResearch) {
    collabSet.add('planning');
    collabSet.add('writing');
  }

  collabSet.delete(primaryBrain);
  const collaboratingBrains = Array.from(collabSet).slice(0, 3);

  // JARVIS 3.0 complexity levels:
  // L1 = Fast Primary Brain only
  // L2 = Single specialist brain
  // L3 = Primary + 1 specialist
  // L4 = Multi-brain orchestrated project (2+ collaborators)
  let complexityLevel: ComplexityLevel = 1;
  if (collaboratingBrains.length >= 2) {
    complexityLevel = 4;
  } else if (collaboratingBrains.length === 1) {
    complexityLevel = 3;
  } else if (primaryBrain !== 'fast') {
    complexityLevel = 2;
  }

  return {
    primaryBrain,
    collaboratingBrains,
    multiBrain: collaboratingBrains.length > 0,
    complexityLevel,
    requiresImageProvider: wantsImageGen,
    requiresWebSearch: wantsLiveWeb,
    requiresOsBridge: wantsOsAction,
    requiresVisionModel:
      Boolean(options?.hasImage) ||
      (wantsCameraOrVision && !/\b(open|start|stop|close)\s+camera\b/.test(lower)),
  };
}

function estimateSpeedScore(model: OpenRouterModelInfo): number {
  const stat = reliabilityStats.get(model.id);
  if (stat && stat.attempts >= 1 && stat.avgLatencyMs > 0) {
    if (stat.avgLatencyMs <= 900) return 24;
    if (stat.avgLatencyMs <= 1800) return 20;
    if (stat.avgLatencyMs <= 3200) return 15;
    if (stat.avgLatencyMs <= 6000) return 10;
    return 5;
  }
  const lower = model.id.toLowerCase();
  if (/lightning|flash|mini|nano|haiku|instant|turbo|26b|8b|7b|3b|lite/.test(lower)) return 22;
  if (/ultra|550b|pro|opus|405b|70b|r1|o1|o3/.test(lower)) return 7;
  return 12;
}

function estimateQualityScore(model: OpenRouterModelInfo): number {
  const lower = model.id.toLowerCase();
  if (/intellect-4/.test(lower)) return 24;
  if (/nemotron-3-ultra|glm-5\.3|claude-3\.7|claude-4|sonnet|opus|gpt-4o|gpt-4\.1|gpt-5|o3|o4|deepseek-r1|deepseek-v3/.test(lower)) {
    return 20;
  }
  if (/nemotron-3\.5|gemma-4|llama-3\.3|qwen2\.5|mistral-large|codestral|devstral|flint/.test(lower)) {
    return 16;
  }
  if (model.id === 'openrouter/free') return 11;
  return model.contextLength >= 64_000 ? 12 : 9;
}

export function scoreModelForBrain(
  model: OpenRouterModelInfo,
  brainId: BrainId,
  prefs: MultiBrainPreferences,
  fallbackPrimaryId?: string,
): ScoredModelCandidate {
  const brain = getBrainDefinition(brainId);
  const lowerId = model.id.toLowerCase();
  const lowerName = `${model.name} ${model.description}`.toLowerCase();

  let disqualifiedReason: string | undefined;
  if (prefs.freeOnly && !model.isFree) {
    disqualifiedReason = 'Paid model excluded (Free-only mode enabled).';
  }
  if (
    !disqualifiedReason &&
    prefs.maxInputPricePerMillion !== null &&
    model.promptPricePerMillion !== null &&
    model.promptPricePerMillion > prefs.maxInputPricePerMillion
  ) {
    disqualifiedReason = `Input price ($${model.promptPricePerMillion}/M) exceeds cap ($${prefs.maxInputPricePerMillion}/M).`;
  }
  if (!disqualifiedReason && brainId === 'vision' && !model.supportsVision) {
    disqualifiedReason = 'Model does not advertise image/vision input support.';
  }

  // 1. Task suitability (0..22)
  let suitability = 6;
  for (const kw of brain.preferredKeywords) {
    if (lowerId.includes(kw) || lowerName.includes(kw)) {
      suitability += 6;
      if (suitability >= 22) break;
    }
  }
  suitability = Math.min(22, suitability);

  // 2. Capabilities (0..18)
  let capabilities = 6;
  if (model.supportsStructuredOutput) capabilities += 4;
  if (model.supportsTools) capabilities += 3;
  if (brainId === 'vision' && model.supportsVision) capabilities += 5;
  if (brainId === 'reasoning' && model.supportsReasoning) capabilities += 5;
  capabilities = Math.min(18, capabilities);

  // 3. Pricing score (0..18) adjusted by routingPriority
  let pricing = 8;
  if (model.isFree) {
    pricing = prefs.routingPriority === 'free' ? 22 : prefs.routingPriority === 'cost' ? 20 : 14;
  } else if (model.promptPricePerMillion !== null) {
    if (model.promptPricePerMillion <= 0.25) pricing = 15;
    else if (model.promptPricePerMillion <= 1.0) pricing = 12;
    else if (model.promptPricePerMillion <= 3.0) pricing = 8;
    else pricing = 3;
    if (prefs.routingPriority === 'quality') pricing = Math.max(pricing, 10);
  }

  // 4. Context window (0..10)
  const context =
    model.contextLength >= 128_000
      ? 10
      : model.contextLength >= 32_000
        ? 7
        : model.contextLength >= 8_000
          ? 4
          : 2;

  // 5. Quality (0..20)
  let quality = estimateQualityScore(model);
  if (prefs.routingPriority === 'quality') quality = Math.round(quality * 1.35);

  // 6. Speed (0..18)
  let speed = estimateSpeedScore(model);
  if (prefs.routingPriority === 'speed') speed = Math.round(speed * 1.45);

  // 7. Reliability (0..12)
  const stat = reliabilityStats.get(model.id);
  let reliability = 10;
  if (stat && stat.attempts > 0) {
    const errRate = stat.failures / stat.attempts;
    reliability = Math.max(0, Math.round(12 * (1 - errRate)));
    if (stat.lastErrorAtMs && Date.now() - stat.lastErrorAtMs < 60_000) {
      reliability = Math.max(0, reliability - 5);
    }
  }

  // 8. User preferences (0..25)
  let userPreference = 0;
  if (prefs.brainModels[brainId] && prefs.brainModels[brainId] === model.id) {
    userPreference += 25;
  } else if (fallbackPrimaryId && fallbackPrimaryId === model.id) {
    userPreference += 8;
  }
  if (
    prefs.preferredProviders.length > 0 &&
    prefs.preferredProviders.some((p) => p.toLowerCase() === model.provider.toLowerCase())
  ) {
    userPreference += 10;
  }

  const score: ModelScoreBreakdown = {
    suitability,
    capabilities,
    pricing,
    context,
    quality,
    speed,
    reliability,
    userPreference,
    total: disqualifiedReason
      ? -1
      : suitability + capabilities + pricing + context + quality + speed + reliability + userPreference,
  };

  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    isFree: model.isFree,
    contextLength: model.contextLength,
    promptPricePerMillion: model.promptPricePerMillion,
    completionPricePerMillion: model.completionPricePerMillion,
    supportsVision: model.supportsVision,
    supportsTools: model.supportsTools,
    supportsReasoning: model.supportsReasoning,
    supportsStructuredOutput: model.supportsStructuredOutput,
    score,
    disqualifiedReason,
  };
}

/**
 * Resolves the optimal model + safe fallback for a request using live OpenRouter metadata.
 * Enforces:
 *  - Never silently switch from a free model to a paid model unless allowPaidFallback === true
 *  - Never silently route vision image tasks to text-only models
 *  - Never claim text models generate raster images
 */
export function resolveDynamicRoute(params: {
  prompt: string;
  catalog: OpenRouterModelInfo[];
  prefs: MultiBrainPreferences;
  primaryModelFallback: string;
  explicitFallbackModel?: string;
  hasImage?: boolean;
  explicitBrain?: BrainId;
  viaVoice?: boolean;
}): DynamicRoutingDecision {
  const cls = classifyBrainsForPrompt(params.prompt, {
    hasImage: params.hasImage,
    explicitBrain: params.explicitBrain,
    viaVoice: params.viaVoice,
  });

  const targetBrain = cls.primaryBrain;
  const effectivePrefs: MultiBrainPreferences = {
    ...params.prefs,
    routingPriority:
      params.viaVoice && params.prefs.routingPriority === 'balanced'
        ? 'speed'
        : params.prefs.routingPriority,
  };

  const manualAssigned = effectivePrefs.brainModels[targetBrain];
  const compatibleCatalog = filterChatCompatibleModels(params.catalog, false);
  const scored = (compatibleCatalog.length > 0 ? compatibleCatalog : params.catalog)
    .map((m) => scoreModelForBrain(m, targetBrain, effectivePrefs, params.primaryModelFallback))
    .sort((a, b) => b.score.total - a.score.total);

  const eligible = scored.filter((c) => !c.disqualifiedReason);

  let selectedModel: string | null = null;
  let selectedIsFree = false;
  let routingReason = '';
  let capabilityGap: string | null = null;

  if (cls.requiresImageProvider) {
    capabilityGap =
      'No external image-generation provider is connected. OpenRouter text models cannot render raster images; JARVIS can prepare a detailed visual prompt and composition brief instead.';
  }

  if (manualAssigned && !effectivePrefs.autoRouting) {
    const manualMeta = params.catalog.find((m) => m.id === manualAssigned);
    if (cls.requiresVisionModel && manualMeta && !manualMeta.supportsVision) {
      capabilityGap = `Assigned Vision model "${manualAssigned}" does not support image input. Choose a vision-capable model in Settings → Model Intelligence.`;
    } else if (effectivePrefs.freeOnly && manualMeta && !manualMeta.isFree) {
      capabilityGap = `Assigned model "${manualAssigned}" is paid while Free-only mode is enabled.`;
    } else {
      selectedModel = manualAssigned;
      selectedIsFree = manualMeta ? manualMeta.isFree : manualAssigned.endsWith(':free') || manualAssigned === 'openrouter/free';
      routingReason = `Using your assigned model for ${getBrainDefinition(targetBrain).name}.`;
    }
  }

  if (!selectedModel) {
    if (eligible.length > 0) {
      const winner = eligible[0];
      selectedModel = winner.id;
      selectedIsFree = winner.isFree;
      routingReason = effectivePrefs.autoRouting
        ? `Selected ${winner.name} (${winner.isFree ? 'free' : 'paid'}) for ${getBrainDefinition(targetBrain).name} via ${effectivePrefs.routingPriority} scoring (score ${winner.score.total}).`
        : `Selected fallback ${winner.name} because no manual assignment qualified.`;
    } else if (cls.requiresVisionModel) {
      selectedModel = null;
      capabilityGap =
        'No vision-capable model matched your current filters (check Free-only / price cap / OpenRouter catalog).';
      routingReason = 'Vision capability required; text-only models were skipped.';
    } else if (params.catalog.length === 0) {
      // Offline / catalog unreachable fallback to user's configured default
      selectedModel = params.primaryModelFallback || 'openrouter/free';
      selectedIsFree = selectedModel === 'openrouter/free' || selectedModel.endsWith(':free');
      routingReason = 'OpenRouter live catalog unavailable; using your saved default model.';
    } else {
      selectedModel = null;
      capabilityGap = 'No model in your OpenRouter catalog satisfied the active Free-only or price-cap filter.';
      routingReason = 'All catalog candidates were excluded by active cost filters.';
    }
  }

  // Safe fallback model selection (NEVER free -> paid without allowPaidFallback)
  let fallbackModel: string | null = null;
  let fallbackBlockedReason: string | null = null;

  const fallbackPool = eligible.filter((c) => c.id !== selectedModel);
  if (params.explicitFallbackModel && params.explicitFallbackModel !== selectedModel) {
    const expInfo = params.catalog.find((m) => m.id === params.explicitFallbackModel);
    const expIsFree = expInfo
      ? expInfo.isFree
      : params.explicitFallbackModel === 'openrouter/free' || params.explicitFallbackModel.endsWith(':free');
    if (selectedIsFree && !expIsFree && !effectivePrefs.allowPaidFallback) {
      fallbackBlockedReason =
        'Paid fallback skipped because your selected model is free and "Allow paid fallback" is OFF.';
    } else if (!effectivePrefs.freeOnly || expIsFree) {
      fallbackModel = params.explicitFallbackModel;
    }
  }

  if (!fallbackModel && fallbackPool.length > 0) {
    const candidate = fallbackPool.find((c) =>
      selectedIsFree && !effectivePrefs.allowPaidFallback ? c.isFree : true,
    );
    if (candidate) {
      fallbackModel = candidate.id;
    } else if (selectedIsFree && !effectivePrefs.allowPaidFallback && fallbackPool.some((c) => !c.isFree)) {
      fallbackBlockedReason =
        fallbackBlockedReason ??
        'Only paid fallback candidates remain; automatic switch blocked because "Allow paid fallback" is OFF.';
    }
  }

  if (cls.requiresWebSearch && !capabilityGap) {
    capabilityGap =
      'Live web browsing/search is not connected yet. Research Brain will synthesize available context without fabricating current citations.';
  }
  if (cls.requiresOsBridge && !capabilityGap) {
    capabilityGap =
      'Direct Windows desktop control and external communication tools are not connected yet; JARVIS will not claim to execute OS commands.';
  }

  const fallbackModels: string[] = [];
  if (fallbackModel) fallbackModels.push(fallbackModel);
  for (const c of fallbackPool) {
    if (fallbackModels.length >= 2) break;
    if (fallbackModels.includes(c.id)) continue;
    if (selectedIsFree && !effectivePrefs.allowPaidFallback && !c.isFree) continue;
    fallbackModels.push(c.id);
  }

  return {
    primaryBrain: targetBrain,
    collaboratingBrains: cls.collaboratingBrains,
    multiBrain: cls.multiBrain,
    complexityLevel: cls.complexityLevel,
    selectedModel,
    fallbackModel,
    fallbackModels,
    fallbackBlockedReason,
    selectedIsFree,
    routingReason,
    capabilityGap,
    candidates: scored.slice(0, 8),
    requiresImageProvider: cls.requiresImageProvider,
    requiresWebSearch: cls.requiresWebSearch,
    requiresOsBridge: cls.requiresOsBridge,
    requiresVisionModel: cls.requiresVisionModel,
  };
}
