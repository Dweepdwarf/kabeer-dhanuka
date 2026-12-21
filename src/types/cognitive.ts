/**
 * VISION — Advanced Cognitive Architecture Types.
 *
 * All mechanisms are functional, event-driven coordination systems.
 * They do NOT represent human consciousness, sentience, or subjective feelings,
 * and they NEVER expose hidden chain-of-thought reasoning or modify model weights.
 */

import type { EmotionKey, SphereState } from './jarvis.ts';

export type ProactiveActivityLevel =
  | 'passive'
  | 'context_aware'
  | 'proactive'
  | 'autonomous_assist';

export type InternalCognitiveState =
  | 'idle'
  | 'standby'
  | 'listening'
  | 'observing'
  | 'thinking'
  | 'analysing'
  | 'planning'
  | 'learning'
  | 'verifying'
  | 'speaking'
  | 'reflecting'
  | 'interrupted'
  | 'error';

export type CognitiveActivityKind =
  | 'context_observed'
  | 'ambiguity_detected'
  | 'brain_selected'
  | 'memory_retrieved'
  | 'task_started'
  | 'verification_completed'
  | 'error_identified'
  | 'learning_updated'
  | 'state_updated'
  | 'proactive_suggestion'
  | 'reflection_completed'
  | 'goal_updated';

export type AttentionAction =
  | 'immediate'
  | 'important'
  | 'ignore'
  | 'investigate'
  | 'remember'
  | 'notify'
  | 'quiet';

export type LearningType =
  | 'preference'
  | 'procedural'
  | 'knowledge'
  | 'error'
  | 'behavioral'
  | 'tool';

export type LearningStage =
  | 'observed'
  | 'identified'
  | 'collected'
  | 'validated'
  | 'compared'
  | 'contradiction_flagged'
  | 'stored'
  | 'confidence_updated'
  | 'retrieval_tested'
  | 'evaluated';

export type SelfImprovementCategory =
  | 'memory_organization'
  | 'retrieval_priority'
  | 'behavioral_preference'
  | 'task_planning'
  | 'tool_selection'
  | 'redundant_process'
  | 'settings_recommendation'
  // Restricted categories — ALWAYS require explicit user authorization
  | 'source_code'
  | 'security_policy'
  | 'api_credentials'
  | 'software_install'
  | 'safeguards'
  | 'system_permissions'
  | 'destructive_operation'
  | 'core_architecture';

export const AUTONOMOUS_IMPROVEMENT_CATEGORIES = new Set<SelfImprovementCategory>([
  'memory_organization',
  'retrieval_priority',
  'behavioral_preference',
  'task_planning',
  'tool_selection',
  'redundant_process',
  'settings_recommendation',
]);

export interface CognitiveSettings {
  selfAwarenessEnabled: boolean;
  situationalAwarenessEnabled: boolean;
  attentionEngineEnabled: boolean;
  metacognitionEnabled: boolean;
  emotionalIntelligenceEnabled: boolean;
  /** 0.0 (flat) to 1.0 (full expressive range); never overrides accuracy/safety */
  emotionIntensity: number;
  /** Whether internal emotional expression influences tone and sphere */
  emotionalExpressionEnabled: boolean;
  /** Allow privacy-guarded emotional pattern tracking across sessions */
  emotionalMemoryEnabled: boolean;
  continuousLearningEnabled: boolean;
  /** Link validated learning records into long-term memory automatically */
  memorySyncEnabled: boolean;
  selfReflectionEnabled: boolean;
  /** Safe autonomous adjustments only (never code/security/credentials/permissions) */
  autonomousSafeImprovements: boolean;
  proactiveLevel: ProactiveActivityLevel;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // "HH:MM"
  quietHoursEnd: string;   // "HH:MM"
  maxProactivePerHour: number;
  activityVisibility: 'summary' | 'detailed' | 'hidden';
  backgroundProcessingEnabled: boolean;
  /** Respect standby mode: no sensor activation and throttled local updates */
  standbyStrictPrivacy: boolean;
  /** Never store temporary conversational context as durable memory without signal */
  selectiveMemoryOnly: boolean;
  /** Hard cap on kept event/history buffers to bound RAM/disk */
  maxActivityEvents: number;
}

export const DEFAULT_COGNITIVE_SETTINGS: CognitiveSettings = {
  selfAwarenessEnabled: true,
  situationalAwarenessEnabled: true,
  attentionEngineEnabled: true,
  metacognitionEnabled: true,
  emotionalIntelligenceEnabled: true,
  emotionIntensity: 0.65,
  emotionalExpressionEnabled: true,
  emotionalMemoryEnabled: false,
  continuousLearningEnabled: true,
  memorySyncEnabled: true,
  selfReflectionEnabled: true,
  autonomousSafeImprovements: true,
  proactiveLevel: 'context_aware',
  quietHoursEnabled: false,
  quietHoursStart: '23:00',
  quietHoursEnd: '07:00',
  maxProactivePerHour: 4,
  activityVisibility: 'summary',
  backgroundProcessingEnabled: true,
  standbyStrictPrivacy: true,
  selectiveMemoryOnly: true,
  maxActivityEvents: 150,
};

export interface BlendedEmotionComponent {
  emotion: EmotionKey;
  weight: number; // 0..1
}

export interface EmotionHistoryEntry {
  id: string;
  timestamp: string;
  lane: 'user' | 'assistant';
  from: EmotionKey;
  to: EmotionKey;
  intensity: number;
  confidence: number;
  trigger: string;
  reason: string;
  blended: BlendedEmotionComponent[];
}

export interface EmotionalPatternRecord {
  id: string;
  contextTag: string;
  dominantUserEmotion: EmotionKey;
  effectiveAssistantResponse: EmotionKey;
  observations: number;
  lastObservedAt: string;
  note: string;
}

export interface PersistentEmotionState {
  /** Lane 1: Estimated user emotion (never confused with assistant expression) */
  userEmotionEstimate: {
    primary: EmotionKey;
    secondary: BlendedEmotionComponent[];
    confidence: number;
    evidenceNote: string;
    updatedAt: string;
  };
  /** Lane 2: Assistant's chosen expressive communication state */
  assistantExpression: {
    category: EmotionKey;
    blended: BlendedEmotionComponent[];
    intensity: number; // 0..1
    confidence: number; // 0..1
    trigger: string;
    context: string;
    durationMs: number;
    decayRate: number; // intensity lost per minute of inactivity
    influenceOnBehavior: string;
    previousEmotion: EmotionKey;
    transitionReason: string;
    /** Higher inertia resists abrupt shifts */
    inertia: number;
    lastTransitionAt: string;
    lastDecayAt: string;
  };
  /** Lane 3: Functional internal cognitive state */
  internalCognitiveState: InternalCognitiveState;
  /** Mapped visual state for AtomicSphere (visual representation only) */
  sphereMapping: {
    sphereState: SphereState;
    emotionKey: EmotionKey;
    description: string;
  };
  /** Distribution of observed assistant expression counts */
  distribution: Record<string, number>;
  history: EmotionHistoryEntry[];
  /** Optional privacy-guarded emotional patterns (disabled by default) */
  patterns: EmotionalPatternRecord[];
}

export interface SelfModelSnapshot {
  identity: string;
  personalitySummary: string;
  activeProvider: string;
  activeModel: string;
  backupProvider: string;
  backupModel: string;
  capabilities: string[];
  limitations: string[];
  currentTask: string | null;
  conversationalState: string;
  activeExpression: EmotionKey;
  internalState: InternalCognitiveState;
  availableTools: string[];
  connectedApps: string[];
  memoryState: {
    totalMemories: number;
    learningRecords: number;
    privateMode: boolean;
  };
  permissions: {
    pcKillSwitchEngaged: boolean;
    autonomousSafeImprovements: boolean;
    codeModificationAllowed: false;
    secretAccessAllowed: false;
    standbyStrictPrivacy: boolean;
  };
  activeBackgroundProcesses: string[];
  errorsAndUnresolved: string[];
  responseConfidence: number;
  listening: boolean;
  inStandby: boolean;
  cameraActive: boolean;
  updatedAt: string;
}

export interface SituationalContext {
  workspace: string;
  timestamp: string;
  localTimeSummary: string;
  recentTopic: string | null;
  expressedIntent: string | null;
  activeTask: string | null;
  cameraState: 'active' | 'inactive' | 'unknown';
  visualContextSummary: string | null;
  micActive: boolean;
  inStandby: boolean;
  activeIntegrations: string[];
  relevantMemoryIds: string[];
  relevantMemoryPreviews: string[];
  activeGoalIds: string[];
  activeGoalTitles: string[];
  prioritizedSignals: Array<{
    source: string;
    summary: string;
    priority: number; // 0..1
  }>;
  updatedAt: string;
}

export interface MetacognitionAssessment {
  id: string;
  timestamp: string;
  taskSummary: string;
  complexity: 'simple' | 'moderate' | 'complex';
  pre: {
    userGoal: string;
    availableInfoCount: number;
    missingInfo: string[];
    selectedBrains: string[];
    appropriateTools: string[];
    needsExternalResearch: boolean;
    estimatedReliability: number;
    ambiguityRisk: number;
    shouldClarify: boolean;
    needsVerification: boolean;
  };
  post?: {
    objectiveAccomplished: boolean;
    accuracyNote: string;
    complexityAppropriate: boolean;
    toolsAppropriate: boolean;
    overlooked: string[];
    nextTimeImprovement: string;
    latencyMs: number;
  };
}

export interface GlobalWorkspaceItem {
  id: string;
  timestamp: string;
  source:
    | 'brains'
    | 'emotion'
    | 'memory'
    | 'vision'
    | 'spatial'
    | 'voice'
    | 'conversation'
    | 'planner'
    | 'self_awareness'
    | 'learning';
  summary: string;
  priority: number; // 0..1
  relevance: number; // 0..1
  urgency: number; // 0..1
  confidence: number; // 0..1
  score: number; // weighted attention score
  action: AttentionAction;
  targetSubsystems: string[];
  dedupKey: string;
}

export interface CognitiveActivityEvent {
  id: string;
  timestamp: string;
  kind: CognitiveActivityKind;
  title: string;
  detail: string;
  brainId?: string;
  confidence?: number;
  durationMs?: number;
}

export interface LearningRecord {
  id: string;
  type: LearningType;
  stage: LearningStage;
  content: string;
  source:
    | 'user_correction'
    | 'explicit_feedback'
    | 'repeated_preference'
    | 'task_outcome'
    | 'verified_research'
    | 'uploaded_document'
    | 'conversation'
    | 'tool_outcome'
    | 'performance_metric';
  evidenceCount: number;
  confidence: number; // 0..1
  verified: boolean;
  contradictionWithId: string | null;
  contradictionNote: string | null;
  retrievalHits: number;
  active: boolean;
  approvedByUser: boolean;
  linkedMemoryId: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  lastEvaluatedAt: string | null;
}

export interface GoalRecord {
  id: string;
  title: string;
  description: string;
  status: 'active' | 'paused' | 'completed' | 'abandoned';
  priority: 'low' | 'medium' | 'high';
  progress: number; // 0..100
  nextStep: string | null;
  linkedMemoryIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PerformanceRecord {
  id: string;
  timestamp: string;
  brainId: string;
  task: string;
  latencyMs: number;
  ok: boolean;
  confidence: number;
  memoryRetrievedCount: number;
  toolUsed: boolean;
  toolAppropriate: boolean;
  userCorrected: boolean;
  emotionAppropriate: boolean;
  continuityMaintained: boolean;
  fallbackUsed: boolean;
  error: string | null;
}

export interface ImprovementProposal {
  id: string;
  createdAt: string;
  category: SelfImprovementCategory;
  title: string;
  rationale: string;
  cause: string;
  suggestedAction: string;
  safeAutonomous: boolean;
  requiresUserApproval: boolean;
  status: 'pending' | 'applied_auto' | 'approved' | 'dismissed' | 'blocked';
  evaluationNote: string | null;
  appliedAt: string | null;
}

export interface ReflectionCycleRecord {
  id: string;
  timestamp: string;
  reviewedTasks: number;
  errorRate: number;
  avgLatencyMs: number;
  correctionRate: number;
  findings: string[];
  proposalsCreated: number;
  autoApplied: number;
  blockedUnsafe: number;
}

export interface ProactiveSuggestion {
  id: string;
  createdAt: string;
  kind: 'unfinished_task' | 'unresolved_error' | 'resume_lesson' | 'goal_nudge' | 'workflow_tip' | 'next_step';
  title: string;
  detail: string;
  priority: number;
  dismissed: boolean;
  actionHint?: string;
}

export interface CognitiveTaskEntry {
  id: string;
  title: string;
  brainId: string;
  startedAt: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  priority: 'high' | 'normal' | 'background';
}

export interface UnresolvedIssue {
  id: string;
  timestamp: string;
  source: string;
  summary: string;
  resolved: boolean;
}

export interface CognitiveStateSnapshot {
  version: 1;
  settings: CognitiveSettings;
  emotion: PersistentEmotionState;
  situational: SituationalContext;
  workspaceBuffer: GlobalWorkspaceItem[];
  lastFocus: {
    summary: string;
    action: AttentionAction;
    score: number;
    updatedAt: string;
  } | null;
  metacognitionHistory: MetacognitionAssessment[];
  activity: CognitiveActivityEvent[];
  learningRecords: LearningRecord[];
  goals: GoalRecord[];
  performanceHistory: PerformanceRecord[];
  improvementProposals: ImprovementProposal[];
  reflectionHistory: ReflectionCycleRecord[];
  proactiveSuggestions: ProactiveSuggestion[];
  proactiveSentTimestamps: string[];
  unresolvedIssues: UnresolvedIssue[];
  activeTasks: CognitiveTaskEntry[];
  /** Routing/behavioral policy adjustments applied safely by the self-improvement engine */
  behavioralPolicies: {
    preferredConciseness: 'normal' | 'concise' | 'detailed';
    clarifyOnAmbiguity: boolean;
    brainSuccessWeights: Record<string, number>;
    memoryBoostTags: string[];
  };
  continuity: {
    lastConversationId: string | null;
    lastWorkspace: string;
    lastUserTurnAt: string | null;
    turnCount: number;
    sessionRestarts: number;
  };
  lastUpdatedAt: string;
}

export interface CognitivePublicSnapshot extends CognitiveStateSnapshot {
  selfModel: SelfModelSnapshot;
  nonWeightTrainingNotice: string;
}

export function createInitialEmotionState(nowIso = new Date().toISOString()): PersistentEmotionState {
  return {
    userEmotionEstimate: {
      primary: 'neutral',
      secondary: [],
      confidence: 0,
      evidenceNote: 'No recent user cue analysed yet.',
      updatedAt: nowIso,
    },
    assistantExpression: {
      category: 'calmness',
      blended: [{ emotion: 'calmness', weight: 1 }],
      intensity: 0.35,
      confidence: 0.8,
      trigger: 'baseline',
      context: 'Session initialized',
      durationMs: 0,
      decayRate: 0.08,
      influenceOnBehavior: 'Measured, steady, composed baseline expression.',
      previousEmotion: 'neutral',
      transitionReason: 'Initialized to calm neutral equilibrium.',
      inertia: 0.5,
      lastTransitionAt: nowIso,
      lastDecayAt: nowIso,
    },
    internalCognitiveState: 'idle',
    sphereMapping: {
      sphereState: 'idle',
      emotionKey: 'calmness',
      description: 'Stable, gentle motion reflecting idle readiness (visual representation only).',
    },
    distribution: { calmness: 1 },
    history: [],
    patterns: [],
  };
}

export function createEmptyCognitiveState(nowIso = new Date().toISOString()): CognitiveStateSnapshot {
  return {
    version: 1,
    settings: { ...DEFAULT_COGNITIVE_SETTINGS },
    emotion: createInitialEmotionState(nowIso),
    situational: {
      workspace: 'home',
      timestamp: nowIso,
      localTimeSummary: '',
      recentTopic: null,
      expressedIntent: null,
      activeTask: null,
      cameraState: 'unknown',
      visualContextSummary: null,
      micActive: false,
      inStandby: false,
      activeIntegrations: [],
      relevantMemoryIds: [],
      relevantMemoryPreviews: [],
      activeGoalIds: [],
      activeGoalTitles: [],
      prioritizedSignals: [],
      updatedAt: nowIso,
    },
    workspaceBuffer: [],
    lastFocus: null,
    metacognitionHistory: [],
    activity: [],
    learningRecords: [],
    goals: [],
    performanceHistory: [],
    improvementProposals: [],
    reflectionHistory: [],
    proactiveSuggestions: [],
    proactiveSentTimestamps: [],
    unresolvedIssues: [],
    activeTasks: [],
    behavioralPolicies: {
      preferredConciseness: 'normal',
      clarifyOnAmbiguity: true,
      brainSuccessWeights: {},
      memoryBoostTags: [],
    },
    continuity: {
      lastConversationId: null,
      lastWorkspace: 'home',
      lastUserTurnAt: null,
      turnCount: 0,
      sessionRestarts: 0,
    },
    lastUpdatedAt: nowIso,
  };
}
