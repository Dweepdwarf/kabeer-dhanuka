/**
 * VISION — Central Cognitive Core Orchestrator.
 *
 * Coordinates Self-Awareness, Situational Awareness, Metacognition, the
 * persistent 3-lane Emotion Engine, Global Workspace & Attention, Continuous
 * Learning, Bounded Self-Improvement, Proactive Intelligence, and the 23
 * specialist brains — purely via event-driven local processing (ZERO periodic
 * background LLM API polling).
 */

import crypto from 'node:crypto';
import { getEmotionProfile } from '../../controllers/EmotionController.ts';
import type { EmotionKey } from '../../types/jarvis.ts';
import type {
  CognitiveActivityEvent,
  CognitiveActivityKind,
  CognitivePublicSnapshot,
  CognitiveStateSnapshot,
  CognitiveTaskEntry,
  GoalRecord,
  InternalCognitiveState,
  MetacognitionAssessment,
  SelfModelSnapshot,
} from '../../types/cognitive.ts';
import {
  applyEmotionDecay,
  formatEmotionBlendSummary,
  mapCognitiveToSphere,
  transitionEmotionState,
} from './emotionEngine.ts';
import { publishToGlobalWorkspace, selectPrioritizedSignals } from './globalWorkspace.ts';
import {
  detectLearningSignalFromMessage,
  ingestLearningCandidate,
  NON_WEIGHT_TRAINING_NOTICE,
  retrieveRelevantLearning,
} from './learningEngine.ts';
import { evaluateProactiveOpportunities } from './proactiveEngine.ts';
import { recordTaskPerformance, runReflectionCycle } from './selfImprovementEngine.ts';
import { loadCognitiveState, saveCognitiveState } from './cognitiveStore.ts';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export interface LiveSystemIntrospection {
  activeProvider: string;
  activeModel: string;
  backupProvider: string;
  backupModel: string;
  totalMemories: number;
  privateMode: boolean;
  pcKillSwitchEngaged: boolean;
  connectedApps: string[];
  availableTools: string[];
  specialistBrainCount: number;
  unfinishedLessonTitle?: string | null;
  personalitySummary?: string;
}

export function appendCognitiveActivity(
  state: CognitiveStateSnapshot,
  kind: CognitiveActivityKind,
  title: string,
  detail: string,
  meta?: { brainId?: string; confidence?: number; durationMs?: number },
): CognitiveActivityEvent {
  const ev: CognitiveActivityEvent = {
    id: makeId('cact'),
    timestamp: new Date().toISOString(),
    kind,
    title: title.slice(0, 120),
    detail: detail.slice(0, 260),
    brainId: meta?.brainId,
    confidence: meta?.confidence,
    durationMs: meta?.durationMs,
  };
  state.activity.unshift(ev);
  return ev;
}

export function buildSelfModel(
  state: CognitiveStateSnapshot,
  live: LiveSystemIntrospection,
): SelfModelSnapshot {
  const capabilities = [
    `${live.specialistBrainCount} specialist brains routed through one unified cognitive core`,
    'Persistent 3-lane emotional intelligence (user cues, expression, cognitive state)',
    'Event-driven global workspace, attention prioritization, and metacognitive checks',
    'Long-term memory recall with privacy gating and secret blocking',
    'Continuous preference, procedural, error, and knowledge learning (non-weight-training)',
    'University-level Teaching / Education workspace inside Chat',
    live.connectedApps.length > 0 ? `Connected apps: ${live.connectedApps.join(', ')}` : 'Local-first operation (external apps connect on demand)',
  ];

  const limitations = [
    'No human consciousness, sentience, or subjective feelings — all states are functional models',
    'Learning updates memory, preferences, and routing policies — never modifies Nemotron model weights',
    'Cannot rewrite own source code, modify security policies, change API keys, or alter permissions autonomously',
    live.privateMode ? 'Private Mode is ON: new memories and learning persistence are paused' : 'Only observes camera/mic when explicitly activated by the user',
  ];

  const runningTasks = state.activeTasks.filter((t) => t.status === 'running');
  const openIssues = state.unresolvedIssues.filter((i) => !i.resolved);
  const recentMeta = state.metacognitionHistory[0];

  const bgProcesses: string[] = [];
  if (state.settings.backgroundProcessingEnabled && !state.situational.inStandby) {
    bgProcesses.push('Event-driven cognitive state updates (local, zero API polling)');
  }
  if (state.settings.emotionalIntelligenceEnabled) {
    bgProcesses.push('Local emotion decay & sphere sync');
  }
  if (runningTasks.length > 0) {
    bgProcesses.push(`${runningTasks.length} active inference task(s)`);
  }

  return {
    identity: 'VISION — adaptive personal AI operating environment',
    personalitySummary: live.personalitySummary || 'Composed, direct, evidence-grounded, and emotionally perceptive',
    activeProvider: live.activeProvider,
    activeModel: live.activeModel,
    backupProvider: live.backupProvider,
    backupModel: live.backupModel,
    capabilities,
    limitations,
    currentTask: runningTasks[0]?.title ?? state.situational.activeTask,
    conversationalState: state.emotion.internalCognitiveState,
    activeExpression: state.emotion.assistantExpression.category,
    internalState: state.emotion.internalCognitiveState,
    availableTools: live.availableTools.slice(0, 16),
    connectedApps: live.connectedApps,
    memoryState: {
      totalMemories: live.totalMemories,
      learningRecords: state.learningRecords.filter((r) => r.active).length,
      privateMode: live.privateMode,
    },
    permissions: {
      pcKillSwitchEngaged: live.pcKillSwitchEngaged,
      autonomousSafeImprovements: state.settings.autonomousSafeImprovements,
      codeModificationAllowed: false,
      secretAccessAllowed: false,
      standbyStrictPrivacy: state.settings.standbyStrictPrivacy,
    },
    activeBackgroundProcesses: bgProcesses,
    errorsAndUnresolved: openIssues.slice(0, 5).map((i) => i.summary),
    responseConfidence: recentMeta?.pre.estimatedReliability ?? 0.78,
    listening: state.situational.micActive,
    inStandby: state.situational.inStandby,
    cameraActive: state.situational.cameraState === 'active',
    updatedAt: new Date().toISOString(),
  };
}

export function assessTurnMetacognition(params: {
  message: string;
  selectedBrainId: string;
  permittedTools: string[];
  memoryCount: number;
  learningHits: number;
  hasMedia: boolean;
  cameraState: string;
}): MetacognitionAssessment {
  const msg = params.message.trim();
  const words = msg.split(/\s+/).filter(Boolean).length;
  const isComplex =
    words > 28 ||
    /\b(architecture|design|compare|debug|proof|derive|plan|strategy|refactor|research|analyze|analyse)\b/i.test(msg);
  const isAmbiguous =
    words <= 3 && /^(it|that|this|fix it|do it|help|more|why|what)\b/i.test(msg);
  const needsResearch = /\b(latest|current|today|2025|2026|recent|news|benchmark|price|citation|paper|study)\b/i.test(msg);
  const asksAboutVision = /\b(see|look|camera|holding|wearing|screen)\b/i.test(msg);

  const missingInfo: string[] = [];
  if (isAmbiguous) missingInfo.push('Specific target or referent is unclear.');
  if (asksAboutVision && !params.hasMedia && params.cameraState !== 'active') {
    missingInfo.push('Live camera frame is not active.');
  }

  const reliability = Number(
    Math.max(
      0.35,
      Math.min(
        0.95,
        0.82 -
          (isAmbiguous ? 0.25 : 0) -
          (needsResearch ? 0.14 : 0) +
          (params.memoryCount > 0 ? 0.05 : 0) +
          (params.learningHits > 0 ? 0.04 : 0) -
          (asksAboutVision && !params.hasMedia && params.cameraState !== 'active' ? 0.18 : 0),
      ),
    ).toFixed(2),
  );

  return {
    id: makeId('meta'),
    timestamp: new Date().toISOString(),
    taskSummary: msg.slice(0, 120),
    complexity: isComplex ? 'complex' : words > 10 ? 'moderate' : 'simple',
    pre: {
      userGoal: msg.slice(0, 140),
      availableInfoCount: params.memoryCount + params.learningHits + (params.hasMedia ? 1 : 0),
      missingInfo,
      selectedBrains: [params.selectedBrainId],
      appropriateTools: params.permittedTools.slice(0, 6),
      needsExternalResearch: needsResearch,
      estimatedReliability: reliability,
      ambiguityRisk: isAmbiguous ? 0.78 : missingInfo.length > 0 ? 0.55 : 0.18,
      shouldClarify: isAmbiguous || (asksAboutVision && !params.hasMedia && params.cameraState !== 'active'),
      needsVerification: isComplex || needsResearch,
    },
  };
}

export function isSelfAwarenessQuestion(message: string): boolean {
  return /\b(what are you (?:currently )?doing|what can you see|are you listening|are you in standby|what model are you using|which model|what provider|why did you choose|your (?:current )?limitations|what have you learned|what are you uncertain|how do you feel|are you conscious|are you alive|your state|your memory)\b/i.test(
    message,
  );
}

/**
 * Builds a concise, grounded Cognitive Context block injected into the server-side
 * system prompt. Contains ONLY real operational facts (never hidden chain-of-thought).
 */
export function buildCognitivePromptContext(
  state: CognitiveStateSnapshot,
  live: LiveSystemIntrospection,
  relevantLearning: ReturnType<typeof retrieveRelevantLearning>,
  meta: MetacognitionAssessment | null,
): string {
  const lines: string[] = [];
  const self = buildSelfModel(state, live);

  if (state.settings.selfAwarenessEnabled) {
    lines.push('COGNITIVE SELF-MODEL (real internal state — never fabricate capabilities or feelings):');
    lines.push(`- Active brain provider/model: ${self.activeProvider} (${self.activeModel}); backup: ${self.backupProvider} (${self.backupModel}).`);
    lines.push(`- State: internal=${self.internalState}, listening=${self.listening ? 'YES' : 'NO'}, standby=${self.inStandby ? 'YES' : 'NO'}, camera=${self.cameraActive ? 'ACTIVE' : 'OFF'}.`);
    lines.push(`- Memory: ${self.memoryState.totalMemories} saved memories, ${self.memoryState.learningRecords} active learning records, privateMode=${self.memoryState.privateMode ? 'ON' : 'OFF'}.`);
    lines.push(`- Current task: ${self.currentTask || 'Answering current turn'}. Open issues: ${self.errorsAndUnresolved.length}.`);
    lines.push('- Honesty boundary: You do NOT possess human consciousness, sentience, or genuine feelings, and learning does NOT modify model weights.');
  }

  if (state.settings.emotionalIntelligenceEnabled && state.settings.emotionalExpressionEnabled) {
    const u = state.emotion.userEmotionEstimate;
    const a = state.emotion.assistantExpression;
    lines.push(
      `EMOTION ENGINE (3 separated lanes): user_cue=${u.primary} (${Math.round(u.confidence * 100)}%); assistant_expression=${formatEmotionBlendSummary(state.emotion)} (intensity=${Math.round(a.intensity * 100)}%, style: ${getEmotionProfile(a.category).conversationalTone}); cognitive_state=${state.emotion.internalCognitiveState}. Never mirror anger/panic or let tone override factual accuracy.`,
    );
  }

  if (state.settings.situationalAwarenessEnabled) {
    const activeGoals = state.goals.filter((g) => g.status === 'active').slice(0, 3);
    if (activeGoals.length > 0) {
      lines.push(`ACTIVE GOALS: ${activeGoals.map((g) => `"${g.title}" (${g.progress}%)`).join('; ')}.`);
    }
    if (state.situational.workspace) {
      lines.push(`ACTIVE WORKSPACE: ${state.situational.workspace}.`);
    }
  }

  if (relevantLearning.length > 0) {
    lines.push(
      `LEARNED PREFERENCES & CORRECTIONS (applied via memory/context, not weight changes): ${relevantLearning
        .map((r) => `[${r.type}] ${r.content}`)
        .join(' | ')}.`,
    );
  }

  if (state.behavioralPolicies.preferredConciseness !== 'normal') {
    lines.push(`LEARNED STYLE PREFERENCE: prefer ${state.behavioralPolicies.preferredConciseness} responses unless asked otherwise.`);
  }

  if (state.settings.metacognitionEnabled && meta) {
    if (meta.pre.shouldClarify && state.behavioralPolicies.clarifyOnAmbiguity) {
      lines.push(`METACOGNITION: Ambiguity detected (${meta.pre.missingInfo.join(' ') || 'brief/unclear reference'}). Ask a concise clarifying question if needed instead of guessing.`);
    } else if (meta.pre.needsVerification) {
      lines.push('METACOGNITION: Complex or time-sensitive request — explicitly note assumptions or uncertainty where verification is unavailable.');
    }
  }

  return lines.length > 0 ? `\n\n${lines.join('\n')}` : '';
}

export interface IncomingTurnParams {
  scope: string;
  conversationId: string;
  message: string;
  selectedBrainId: string;
  selectedBrainName: string;
  permittedTools: string[];
  memoryRetrievedCount: number;
  memoryPreviews?: string[];
  userEmotion: EmotionKey;
  userSecondaryEmotions: EmotionKey[];
  userEmotionConfidence: number;
  emotionReason?: string;
  hasMedia: boolean;
  cameraState: 'active' | 'inactive' | 'unknown';
  visualContextSummary?: string | null;
  privateMode: boolean;
  live: LiveSystemIntrospection;
}

export interface IncomingTurnResult {
  taskId: string;
  promptInjection: string;
  metacognition: MetacognitionAssessment;
  relevantLearningCount: number;
  selfAwarenessQuery: boolean;
  emotionSnapshot: CognitiveStateSnapshot['emotion'];
  learningAction: string | null;
}

export function processIncomingCognitiveTurn(params: IncomingTurnParams): IncomingTurnResult {
  const state = loadCognitiveState(params.scope);
  const nowIso = new Date().toISOString();

  // Situational awareness update (context prioritized)
  state.situational.timestamp = nowIso;
  state.situational.updatedAt = nowIso;
  state.situational.localTimeSummary = new Date().toLocaleString('en-US', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  state.situational.recentTopic = params.message.slice(0, 100);
  state.situational.expressedIntent = params.message.slice(0, 120);
  state.situational.activeTask = `${params.selectedBrainName}: ${params.message.slice(0, 72)}`;
  state.situational.cameraState = params.cameraState;
  state.situational.visualContextSummary = params.visualContextSummary ? params.visualContextSummary.slice(0, 240) : null;
  state.situational.activeIntegrations = params.live.connectedApps;
  state.situational.relevantMemoryPreviews = (params.memoryPreviews ?? []).slice(0, 4);
  state.situational.activeGoalIds = state.goals.filter((g) => g.status === 'active').map((g) => g.id).slice(0, 5);
  state.situational.activeGoalTitles = state.goals.filter((g) => g.status === 'active').map((g) => g.title).slice(0, 5);

  // Continuity tracking
  state.continuity.lastConversationId = params.conversationId;
  state.continuity.lastUserTurnAt = nowIso;
  state.continuity.turnCount += 1;

  // Register active task for cancellation & self-awareness
  const taskId = makeId('ctask');
  const taskEntry: CognitiveTaskEntry = {
    id: taskId,
    title: params.message.slice(0, 90),
    brainId: params.selectedBrainId,
    startedAt: nowIso,
    status: 'running',
    priority: 'high',
  };
  state.activeTasks.unshift(taskEntry);

  // Retrieve relevant learning records (skipped if private mode disabled persistence? Reading safe active ones is fine)
  const relevantLearning = retrieveRelevantLearning(state, params.message, 4);

  // Detect learning signals locally (user corrections / preferences / workflows) — skipped in Private Mode
  let learningAction: string | null = null;
  if (!params.privateMode && state.settings.continuousLearningEnabled) {
    const candidate = detectLearningSignalFromMessage(params.message);
    if (candidate) {
      const outcome = ingestLearningCandidate(state, candidate);
      learningAction = outcome.action;
      if (outcome.ok && outcome.record) {
        appendCognitiveActivity(
          state,
          'learning_updated',
          outcome.action === 'contradiction_flagged'
            ? 'Learning contradiction flagged'
            : `Learning ${outcome.action} (${outcome.record.type})`,
          outcome.record.content.slice(0, 140),
          { confidence: outcome.record.confidence },
        );
      }
    }
  }

  // Determine functional internal cognitive state based on brain/intent
  const internalState: InternalCognitiveState =
    params.selectedBrainId === 'tutor'
      ? 'learning'
      : params.selectedBrainId === 'planner'
        ? 'planning'
        : params.selectedBrainId === 'deep_reasoner' || params.selectedBrainId === 'debugger'
          ? 'analysing'
          : 'thinking';

  // Persistent 3-lane Emotion Engine update
  transitionEmotionState({
    state: state.emotion,
    settings: state.settings,
    userEmotion: params.userEmotion,
    userSecondary: params.userSecondaryEmotions,
    userConfidence: params.userEmotionConfidence,
    userEvidenceNote: params.emotionReason,
    trigger: `turn:${params.selectedBrainId}`,
    context: params.message.slice(0, 100),
    internalState,
    patternContextTag: params.selectedBrainId,
  });

  // Metacognition pre-response check
  const meta = assessTurnMetacognition({
    message: params.message,
    selectedBrainId: params.selectedBrainId,
    permittedTools: params.permittedTools,
    memoryCount: params.memoryRetrievedCount,
    learningHits: relevantLearning.length,
    hasMedia: params.hasMedia,
    cameraState: params.cameraState,
  });
  if (state.settings.metacognitionEnabled) {
    state.metacognitionHistory.unshift(meta);
    if (meta.pre.shouldClarify) {
      appendCognitiveActivity(
        state,
        'ambiguity_detected',
        'Ambiguity detected',
        meta.pre.missingInfo[0] || 'Brief or unclear instruction — clarification advised.',
        { confidence: meta.pre.estimatedReliability },
      );
    }
  }

  // Global Workspace prioritized event
  publishToGlobalWorkspace(state, {
    source: 'conversation',
    summary: `[${params.selectedBrainId}] ${params.message.slice(0, 110)}`,
    priority: meta.complexity === 'complex' ? 0.85 : 0.65,
    relevance: 0.9,
    urgency: 0.8,
    confidence: meta.pre.estimatedReliability,
  });
  state.situational.prioritizedSignals = selectPrioritizedSignals(state, 4);

  // Structured non-COT activity stream
  appendCognitiveActivity(
    state,
    'brain_selected',
    `Selected ${params.selectedBrainName}`,
    `Complexity: ${meta.complexity} · Reliability est: ${Math.round(meta.pre.estimatedReliability * 100)}%`,
    { brainId: params.selectedBrainId, confidence: meta.pre.estimatedReliability },
  );
  if (params.memoryRetrievedCount > 0 || relevantLearning.length > 0) {
    appendCognitiveActivity(
      state,
      'memory_retrieved',
      'Context retrieved',
      `${params.memoryRetrievedCount} memory item(s), ${relevantLearning.length} learning record(s).`,
    );
  }
  appendCognitiveActivity(
    state,
    'task_started',
    'Task started',
    params.message.slice(0, 120),
    { brainId: params.selectedBrainId },
  );

  const promptInjection = buildCognitivePromptContext(
    state,
    params.live,
    relevantLearning,
    state.settings.metacognitionEnabled ? meta : null,
  );

  saveCognitiveState(params.scope, state);

  return {
    taskId,
    promptInjection,
    metacognition: meta,
    relevantLearningCount: relevantLearning.length,
    selfAwarenessQuery: isSelfAwarenessQuestion(params.message),
    emotionSnapshot: state.emotion,
    learningAction,
  };
}

export function completeCognitiveTurn(params: {
  scope: string;
  taskId: string;
  brainId: string;
  taskName: string;
  latencyMs: number;
  ok: boolean;
  memoryRetrievedCount: number;
  toolUsed: boolean;
  fallbackUsed: boolean;
  error?: string | null;
  privateMode?: boolean;
  unfinishedLessonTitle?: string | null;
  userCorrected?: boolean;
  assistantEmotionOverride?: EmotionKey;
}): { sphereMapping: CognitiveStateSnapshot['emotion']['sphereMapping']; assistantExpression: EmotionKey } {
  const state = loadCognitiveState(params.scope);

  // Mark active task complete / failed
  const t = state.activeTasks.find((x) => x.id === params.taskId);
  if (t) {
    t.status = params.ok ? 'completed' : 'failed';
  }
  state.situational.activeTask = null;

  // Complete metacognitive post-task evaluation
  const latestMeta = state.metacognitionHistory[0];
  if (latestMeta && !latestMeta.post) {
    latestMeta.post = {
      objectiveAccomplished: params.ok,
      accuracyNote: params.ok
        ? params.fallbackUsed
          ? 'Completed via backup provider; verify time-sensitive facts.'
          : 'Completed on primary brain.'
        : params.error || 'Task failed before completion.',
      complexityAppropriate: params.latencyMs < 60_000,
      toolsAppropriate: true,
      overlooked: latestMeta.pre.missingInfo,
      nextTimeImprovement: params.ok
        ? params.latencyMs > 30_000
          ? 'Consider a tighter prompt or lower output length for faster turnaround.'
          : 'Maintain concise grounding.'
        : 'Diagnose error cause before retrying.',
      latencyMs: Math.round(params.latencyMs),
    };
  }

  // Record performance metric
  recordTaskPerformance(state, {
    brainId: params.brainId,
    task: params.taskName,
    latencyMs: Math.round(params.latencyMs),
    ok: params.ok,
    confidence: latestMeta?.pre.estimatedReliability ?? (params.ok ? 0.8 : 0.3),
    memoryRetrievedCount: params.memoryRetrievedCount,
    toolUsed: params.toolUsed,
    toolAppropriate: true,
    userCorrected: Boolean(params.userCorrected),
    emotionAppropriate: true,
    continuityMaintained: true,
    fallbackUsed: params.fallbackUsed,
    error: params.error ?? null,
  });

  if (!params.ok && params.error) {
    state.unresolvedIssues.unshift({
      id: makeId('iss'),
      timestamp: new Date().toISOString(),
      source: params.brainId,
      summary: params.error.slice(0, 180),
      resolved: false,
    });
    appendCognitiveActivity(state, 'error_identified', 'Task error recorded', params.error.slice(0, 180), {
      brainId: params.brainId,
      durationMs: Math.round(params.latencyMs),
    });
    transitionEmotionState({
      state: state.emotion,
      settings: state.settings,
      assistantCandidate: 'concern',
      rawIntensity: 0.62,
      trigger: 'task_error',
      context: params.error.slice(0, 80),
      internalState: 'error',
      force: true,
    });
  } else {
    appendCognitiveActivity(
      state,
      'verification_completed',
      'Task completed',
      `${params.brainId} finished in ${Math.round(params.latencyMs)}ms${params.fallbackUsed ? ' (backup used)' : ''}.`,
      { brainId: params.brainId, durationMs: Math.round(params.latencyMs) },
    );
    transitionEmotionState({
      state: state.emotion,
      settings: state.settings,
      assistantCandidate: params.assistantEmotionOverride ?? (params.fallbackUsed ? 'calmness' : state.emotion.assistantExpression.category),
      rawIntensity: 0.52,
      trigger: 'task_completed',
      context: params.taskName,
      internalState: 'idle',
    });
  }

  // Trigger lightweight bounded reflection every 10 turns (local only, zero LLM cost!)
  if (
    state.settings.selfReflectionEnabled &&
    state.performanceHistory.length > 0 &&
    state.performanceHistory.length % 10 === 0
  ) {
    const refl = runReflectionCycle(state, { scope: params.scope });
    if (refl.ok) {
      appendCognitiveActivity(
        state,
        'reflection_completed',
        'Self-reflection completed',
        refl.cycle.findings[0] || `Reviewed ${refl.cycle.reviewedTasks} tasks.`,
      );
    }
  }

  // Evaluate proactive opportunity (strictly gated, local only)
  const proactive = evaluateProactiveOpportunities(state, {
    unfinishedLessonTitle: params.unfinishedLessonTitle,
    privateMode: params.privateMode,
  });
  if (proactive) {
    appendCognitiveActivity(state, 'proactive_suggestion', proactive.title, proactive.detail);
  }

  saveCognitiveState(params.scope, state);

  return {
    sphereMapping: state.emotion.sphereMapping,
    assistantExpression: state.emotion.assistantExpression.category,
  };
}

export function syncClientContext(
  scope: string,
  patch: {
    workspace?: string;
    cameraState?: 'active' | 'inactive' | 'unknown';
    micActive?: boolean;
    inStandby?: boolean;
    visualContextSummary?: string | null;
    sphereState?: string;
  },
): CognitiveStateSnapshot {
  const state = loadCognitiveState(scope);
  const nowIso = new Date().toISOString();
  let changed = false;

  if (patch.workspace && patch.workspace !== state.situational.workspace) {
    state.situational.workspace = patch.workspace.slice(0, 40);
    state.continuity.lastWorkspace = state.situational.workspace;
    changed = true;
  }
  if (patch.cameraState && patch.cameraState !== state.situational.cameraState) {
    state.situational.cameraState = patch.cameraState;
    appendCognitiveActivity(
      state,
      'context_observed',
      `Camera ${patch.cameraState === 'active' ? 'activated' : 'stopped'}`,
      'Updated live situational awareness from client state.',
    );
    changed = true;
  }
  if (typeof patch.micActive === 'boolean' && patch.micActive !== state.situational.micActive) {
    state.situational.micActive = patch.micActive;
    changed = true;
  }
  if (typeof patch.inStandby === 'boolean' && patch.inStandby !== state.situational.inStandby) {
    state.situational.inStandby = patch.inStandby;
    const nextInternal: InternalCognitiveState = patch.inStandby
      ? 'standby'
      : patch.micActive
        ? 'listening'
        : 'idle';
    transitionEmotionState({
      state: state.emotion,
      settings: state.settings,
      internalState: nextInternal,
      trigger: patch.inStandby ? 'enter_standby' : 'exit_standby',
      context: 'Client session transition',
      force: true,
    });
    appendCognitiveActivity(
      state,
      'state_updated',
      patch.inStandby ? 'Entered standby mode' : 'Exited standby mode',
      patch.inStandby
        ? 'Sensors stay inactive and proactive prompts are paused.'
        : 'Resumed active readiness.',
    );
    changed = true;
  }
  if (patch.visualContextSummary !== undefined) {
    state.situational.visualContextSummary = patch.visualContextSummary ? patch.visualContextSummary.slice(0, 240) : null;
  }

  // Apply natural wall-clock decay whenever context syncs
  const decay = applyEmotionDecay(state.emotion);
  if (decay.changed) changed = true;

  if (!state.situational.inStandby && typeof patch.micActive === 'boolean') {
    const targetInternal: InternalCognitiveState = patch.micActive ? 'listening' : state.activeTasks.some((t) => t.status === 'running') ? state.emotion.internalCognitiveState : 'idle';
    if (state.emotion.internalCognitiveState !== targetInternal && targetInternal !== 'idle') {
      state.emotion.internalCognitiveState = targetInternal;
      state.emotion.sphereMapping = mapCognitiveToSphere(targetInternal, state.emotion.assistantExpression.category);
      changed = true;
    } else if (targetInternal === 'idle' && state.emotion.internalCognitiveState === 'listening') {
      state.emotion.internalCognitiveState = 'idle';
      state.emotion.sphereMapping = mapCognitiveToSphere('idle', state.emotion.assistantExpression.category);
      changed = true;
    }
  }

  if (changed) {
    state.situational.updatedAt = nowIso;
    saveCognitiveState(scope, state);
  }
  return state;
}

export function getPublicCognitiveSnapshot(
  scope: string,
  live: LiveSystemIntrospection,
): CognitivePublicSnapshot {
  const state = loadCognitiveState(scope);
  applyEmotionDecay(state.emotion);
  const selfModel = buildSelfModel(state, live);
  return {
    ...state,
    selfModel,
    nonWeightTrainingNotice: NON_WEIGHT_TRAINING_NOTICE,
  };
}

export function cancelCognitiveTask(scope: string, taskId: string): boolean {
  const state = loadCognitiveState(scope);
  const task = state.activeTasks.find((t) => t.id === taskId && t.status === 'running');
  if (!task) return false;
  task.status = 'cancelled';
  if (!state.activeTasks.some((t) => t.status === 'running')) {
    state.situational.activeTask = null;
    state.emotion.internalCognitiveState = state.situational.inStandby ? 'standby' : 'idle';
    state.emotion.sphereMapping = mapCognitiveToSphere(
      state.emotion.internalCognitiveState,
      state.emotion.assistantExpression.category,
    );
  }
  appendCognitiveActivity(state, 'state_updated', 'Task cancelled', task.title, { brainId: task.brainId });
  saveCognitiveState(scope, state);
  return true;
}

export function upsertGoal(
  scope: string,
  input: {
    id?: string;
    title: string;
    description?: string;
    priority?: GoalRecord['priority'];
    status?: GoalRecord['status'];
    progress?: number;
    nextStep?: string | null;
  },
): GoalRecord {
  const state = loadCognitiveState(scope);
  const nowIso = new Date().toISOString();
  if (input.id) {
    const existing = state.goals.find((g) => g.id === input.id);
    if (existing) {
      existing.title = input.title.trim().slice(0, 120) || existing.title;
      if (input.description !== undefined) existing.description = input.description.slice(0, 400);
      if (input.priority) existing.priority = input.priority;
      if (input.status) existing.status = input.status;
      if (typeof input.progress === 'number') existing.progress = Math.max(0, Math.min(100, Math.round(input.progress)));
      if (input.nextStep !== undefined) existing.nextStep = input.nextStep ? input.nextStep.slice(0, 200) : null;
      existing.updatedAt = nowIso;
      appendCognitiveActivity(state, 'goal_updated', `Goal updated: ${existing.title}`, `Status: ${existing.status} · ${existing.progress}%`);
      saveCognitiveState(scope, state);
      return existing;
    }
  }
  const goal: GoalRecord = {
    id: makeId('goal'),
    title: input.title.trim().slice(0, 120),
    description: (input.description ?? '').slice(0, 400),
    status: input.status ?? 'active',
    priority: input.priority ?? 'medium',
    progress: typeof input.progress === 'number' ? Math.max(0, Math.min(100, Math.round(input.progress))) : 0,
    nextStep: input.nextStep ? input.nextStep.slice(0, 200) : null,
    linkedMemoryIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  state.goals.unshift(goal);
  appendCognitiveActivity(state, 'goal_updated', `Goal created: ${goal.title}`, `Priority: ${goal.priority}`);
  saveCognitiveState(scope, state);
  return goal;
}
