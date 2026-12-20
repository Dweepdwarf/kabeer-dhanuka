import type {
  AgentCollaborationPlan,
  AgentCollaborator,
  ApprovalRiskLevel,
  AutonomousTaskRecord,
  CapabilityItem,
  ClientSituationalState,
  EmotionKey,
  GoalCategory,
  GoalPlan,
  GoalPlanStep,
  ProactiveInsight,
  QualityReview,
  SelfAwarenessSnapshot,
  SelfImprovementProposal,
  TransparencyBlock,
} from '../types/jarvis.ts';
import type { TaskCategory } from './credentialStore.ts';

export const LIVE_AGENT_NAMES = [
  'JARVIS Core',
  'Research Agent',
  'Coding Agent',
  'Writing Agent',
  'Planning Agent',
] as const;

export const UNAVAILABLE_AGENT_NAMES = [
  'Computer Agent (requires native Windows bridge)',
] as const;

export const SYSTEM_LIMITATIONS: string[] = [
  'Cloud reasoning requires a configured OpenRouter API key and internet access.',
  'Always-on wake-word detection works only while the browser tab is open; closed-browser/minimised listening requires the future native Windows companion.',
  'Background tasks run inside the active JARVIS server session and do not continue if the server shuts down.',
  'Gmail, WhatsApp, calendar, browser automation, local file deletion, and OS app launching are not connected.',
  'JARVIS does not have genuine consciousness, feelings, or subjective experiences.',
];

export function buildCapabilityCatalog(params: {
  openRouterConfigured: boolean;
  localTtsReady: boolean;
  online: boolean;
  cameraActive?: boolean;
}): CapabilityItem[] {
  return [
    {
      key: 'openrouter_chat',
      label: 'OpenRouter AI reasoning',
      available: params.online && params.openRouterConfigured,
      runtime: 'server',
      detail: params.openRouterConfigured
        ? params.online
          ? 'Connected via server-side encrypted vault.'
          : 'Configured, currently offline.'
        : 'OpenRouter API key not configured yet.',
    },
    {
      key: 'emotion_engine',
      label: '22-state emotional expression engine',
      available: true,
      runtime: 'browser',
      detail: 'Governs conversational tone hints and 3D atomic sphere behaviour.',
    },
    {
      key: 'sphere_control',
      label: 'Autonomous sphere & colour engine',
      available: true,
      runtime: 'browser',
      detail: 'Natural language palette, harmony, lock, and layer controls.',
    },
    {
      key: 'local_voice',
      label: 'In-tab voice & local native TTS',
      available: true,
      runtime: 'server',
      detail: params.localTtsReady
        ? 'Browser STT + local Kokoro-82M ONNX neural voice (JARVIS Core).'
        : 'Browser STT active; local Kokoro-82M model not installed/loaded yet (install in Settings → Voice Studio).',
    },
    {
      key: 'background_tasks',
      label: 'Session background task runner',
      available: true,
      runtime: 'server',
      detail: 'Executes authorised research, planning, document, and reminder tasks while server runs.',
    },
    {
      key: 'quality_control',
      label: 'Self-reflection & quality reviewer',
      available: true,
      runtime: 'server',
      detail: 'Deterministic checks for relevance, capability grounding, completion, and errors.',
    },
    {
      key: 'native_windows_companion',
      label: 'Closed-browser wake word & Windows shell',
      available: false,
      runtime: 'future-native',
      detail: 'Requires future Tauri/Electron native desktop companion.',
    },
    {
      key: 'external_connectors',
      label: 'Gmail / WhatsApp / Calendar / OS actions',
      available: false,
      runtime: 'future-native',
      detail: 'Not connected; no external messages or OS commands can be executed.',
    },
    {
      key: 'camera_vision',
      label: 'Webcam vision (JARVIS looks through the camera on request)',
      available: params.online && params.openRouterConfigured,
      runtime: 'browser',
      detail: params.cameraActive
        ? 'Camera is ON. When the user asks what you can see, a fresh frame is analysed and its description is supplied to you as a camera observation.'
        : 'Camera is OFF. The user turns it on by saying "turn on the camera"; it never starts by itself. If asked to look while it is off, tell them to turn it on.',
    },
  ];
}

export function buildSelfAwarenessSnapshot(params: {
  openRouterConfigured: boolean;
  connectedModel: string;
  fallbackModel: string | null;
  localTtsReady: boolean;
  localTtsEngine?: string;
  clientState?: Partial<ClientSituationalState>;
  tasks?: AutonomousTaskRecord[];
}): SelfAwarenessSnapshot {
  const cs = params.clientState;
  const online = cs?.online !== false;
  const tasks = params.tasks ?? [];
  const runningTasksCount = tasks.filter((t) => t.status === 'running' || t.status === 'queued').length;
  const awaitingApprovalCount = tasks.filter((t) => t.status === 'awaiting_approval').length;
  const failedTasksCount = tasks.filter((t) => t.status === 'failed').length;

  return {
    online,
    openRouterConfigured: params.openRouterConfigured,
    connectedModel: params.connectedModel,
    fallbackModel: params.fallbackModel,
    localTtsReady: params.localTtsReady,
    localTtsEngine: params.localTtsEngine ?? 'kokoro-onnx',
    micPrivacyState: cs?.micPrivacyState ?? 'disabled',
    micActive: cs?.micActive === true,
    wakeStandbyActive: cs?.wakeStandbyActive === true,
    masterMicEnabled: cs?.masterMicEnabled !== false,
    sphereState: cs?.sphereState ?? 'idle',
    emotion: cs?.emotion ?? 'neutral',
    cameraActive: cs?.cameraActive === true,
    cameraObservation: cs?.cameraObservation ?? null,
    availableAgents: [...LIVE_AGENT_NAMES],
    unavailableAgents: [...UNAVAILABLE_AGENT_NAMES],
    availableTools: buildCapabilityCatalog({
      openRouterConfigured: params.openRouterConfigured,
      localTtsReady: params.localTtsReady,
      online,
      cameraActive: cs?.cameraActive === true,
    }),
    runningTasksCount,
    awaitingApprovalCount,
    failedTasksCount,
    limitations: [...SYSTEM_LIMITATIONS],
    capturedAtIso: new Date().toISOString(),
  };
}

export interface ApprovalAssessment {
  requiresApproval: boolean;
  riskLevel: ApprovalRiskLevel;
  reason?: string;
}

/**
 * Permission-aware safeguard classifier: gates irreversible, external,
 * financial, destructive, security, or self-modification requests for explicit approval.
 */
export function assessActionPermission(prompt: string): ApprovalAssessment {
  const lower = prompt.toLowerCase();

  if (/\b(delete|remove|wipe|drop table|erase|destroy|format)\b/.test(lower) && /\b(file|folder|database|memory|all|account|repo|backup)\b/.test(lower)) {
    return {
      requiresApproval: true,
      riskLevel: 'destructive',
      reason: 'Potential destructive/deletion action requires explicit user approval.',
    };
  }
  if (/\b(buy|purchase|pay|transfer|send money|checkout|subscribe|charge|credit card)\b/.test(lower)) {
    return {
      requiresApproval: true,
      riskLevel: 'sensitive',
      reason: 'Financial actions require explicit user approval.',
    };
  }
  if (/\b(send (?:an )?email|send (?:a )?message|post on|tweet|submit (?:the )?form|whatsapp|dm )\b/.test(lower)) {
    return {
      requiresApproval: true,
      riskLevel: 'external',
      reason: 'External messages or form submissions require explicit user approval (and live connector integration).',
    };
  }
  if (/\b(disable security|change password|modify security|disable firewall|disable privacy|turn off auth|grant admin|self[- ]modify|rewrite your own code|deploy automatically)\b/.test(lower)) {
    return {
      requiresApproval: true,
      riskLevel: 'security',
      reason: 'Security, privacy, or self-modification changes require version control, tests, and explicit approval.',
    };
  }
  return { requiresApproval: false, riskLevel: 'none' };
}

export interface IntentAnalysis {
  category: GoalCategory;
  isBroadGoal: boolean;
  isSelfStateQuery: boolean;
  needsClarification: boolean;
  essentialQuestions: string[];
  approval: ApprovalAssessment;
}

export function analyzeUserIntent(prompt: string): IntentAnalysis {
  const lower = prompt.toLowerCase().trim();
  const approval = assessActionPermission(prompt);

  const isSelfStateQuery =
    /\b(are you online|what model|which model|is openrouter|is the mic|microphone active|what can you do|your status|running tasks|failed tasks|your limitations|self[- ]aware)\b/.test(
      lower,
    );

  const isLongTermGoal =
    /\b(help me build|build me|create a website|launch a|design an app|build an app|start a business|roadmap|full project|master plan|develop a)\b/.test(
      lower,
    );

  const isPreference =
    /\b(prefer|from now on|always reply|keep answers|my style|i like it when|don'?t use)\b/.test(lower);

  const isUnfinished =
    /\b(continue|resume|pick up|unfinished|incomplete|left off|next step)\b/.test(lower);

  const isOptionalImprovement =
    /\b(improve|optimize|refactor|better approach|suggest improvements|review quality|critique)\b/.test(lower);

  let category: GoalCategory = 'immediate_task';
  if (isLongTermGoal) category = 'long_term_project';
  else if (isUnfinished) category = 'unfinished_work';
  else if (isPreference) category = 'preference';
  else if (isOptionalImprovement) category = 'optional_improvement';

  const essentialQuestions: string[] = [];
  if (isLongTermGoal && lower.split(/\s+/).length <= 12) {
    if (/website|web app|site|portfolio|landing/.test(lower)) {
      essentialQuestions.push('Who is the target audience and primary goal of the site?');
      essentialQuestions.push('Do you have a preferred stack, visual style, or hosting target?');
      essentialQuestions.push('Which pages or features must be included in version 1?');
    } else if (/app|software|tool|product/.test(lower)) {
      essentialQuestions.push('Who will use this and what core problem should it solve first?');
      essentialQuestions.push('Which platform is the priority (web, Windows desktop, or mobile)?');
      essentialQuestions.push('What defines a successful first working milestone?');
    } else {
      essentialQuestions.push('What concrete outcome matters most for the first milestone?');
      essentialQuestions.push('Are there constraints around timeline, budget, or tools?');
    }
  }

  return {
    category,
    isBroadGoal: isLongTermGoal,
    isSelfStateQuery,
    needsClarification: essentialQuestions.length > 0,
    essentialQuestions,
    approval,
  };
}

export function buildAgentCollaborationPlan(
  prompt: string,
  primaryTask: TaskCategory,
  primaryAgent: string,
): AgentCollaborationPlan {
  const lower = prompt.toLowerCase();
  const collaborators: AgentCollaborator[] = [];

  const isWebsiteOrAppBuild =
    /\b(build|create|develop|design)\b/.test(lower) &&
    /\b(website|web app|app|platform|product|system|dashboard|project)\b/.test(lower);

  const isDeepResearchAndPlan =
    /\b(research|compare|analyze|analyse)\b/.test(lower) &&
    /\b(plan|roadmap|strategy|decide|recommend)\b/.test(lower);

  if (isWebsiteOrAppBuild) {
    collaborators.push(
      {
        agent: 'Planning Agent',
        role: 'Scope milestones, requirements, and risk checkpoints',
        inputNeeded: 'Target audience, core features, and constraints',
      },
      {
        agent: 'Coding Agent',
        role: 'Define architecture, stack, and implementation blueprint',
        inputNeeded: 'Preferred framework, hosting, and integration needs',
      },
      {
        agent: 'Writing Agent',
        role: 'Shape concise copy, messaging, and UX clarity',
        inputNeeded: 'Brand tone and primary user action',
      },
    );
  } else if (isDeepResearchAndPlan) {
    collaborators.push(
      {
        agent: 'Research Agent',
        role: 'Synthesise trade-offs, facts, and uncertainties',
        inputNeeded: 'Evaluation criteria and scope',
      },
      {
        agent: 'Planning Agent',
        role: 'Translate findings into an ordered action plan',
        inputNeeded: 'Timeline and priority constraints',
      },
    );
  } else if (primaryTask === 'coding' && /\b(explain|teach|document|readme)\b/.test(lower)) {
    collaborators.push(
      {
        agent: 'Coding Agent',
        role: 'Produce accurate technical guidance',
        inputNeeded: 'Code or architecture requirements',
      },
      {
        agent: 'Writing Agent',
        role: 'Keep explanation crisp and structured',
        inputNeeded: 'Target reader familiarity level',
      },
    );
  }

  return {
    leadAgent: 'JARVIS Core',
    collaborators:
      collaborators.length > 0
        ? collaborators
        : [
            {
              agent: primaryAgent,
              role: 'Primary specialist handler under JARVIS Core',
              inputNeeded: 'Current request and active conversation context',
            },
          ],
    multiAgent: collaborators.length > 1,
    coordinationReason:
      collaborators.length > 1
        ? 'Multi-disciplinary request benefits from sequential specialist perspectives merged into one reply.'
        : `Single specialist (${primaryAgent}) handles this cleanly under JARVIS Core coordination.`,
    conflictGuard:
      'All specialists operate sequentially under JARVIS Core; no specialist may take conflicting or unapproved actions independently.',
  };
}

export function buildGoalPlan(
  prompt: string,
  collaboration: AgentCollaborationPlan,
  intent: IntentAnalysis,
): GoalPlan | undefined {
  if (!intent.isBroadGoal && !intent.approval.requiresApproval && !collaboration.multiAgent) {
    return undefined;
  }

  const steps: GoalPlanStep[] = [];
  if (intent.needsClarification) {
    steps.push({
      id: 'step-clarify',
      title: 'Confirm scope, constraints, and success criteria',
      agent: 'JARVIS Core',
      requiresApproval: false,
      status: 'pending',
    });
  }

  collaboration.collaborators.forEach((collab, idx) => {
    steps.push({
      id: `step-${idx + 1}`,
      title: collab.role,
      agent: collab.agent,
      requiresApproval: false,
      status: 'pending',
    });
  });

  if (intent.approval.requiresApproval) {
    steps.push({
      id: 'step-approval',
      title: 'Pause for explicit user approval before restricted action',
      agent: 'JARVIS Core',
      requiresApproval: true,
      approvalReason: intent.approval.reason,
      status: 'pending',
    });
  } else {
    steps.push({
      id: 'step-verify',
      title: 'Run quality review & present unified result',
      agent: 'JARVIS Core',
      requiresApproval: false,
      status: 'pending',
    });
  }

  return {
    id: `goal-${Date.now().toString(36)}`,
    objective: prompt.trim().slice(0, 180),
    category: intent.category,
    essentialQuestions: intent.essentialQuestions,
    steps,
    collaboration,
    requiresApproval: intent.approval.requiresApproval,
    riskLevel: intent.approval.riskLevel,
    approvalReason: intent.approval.reason,
    createdAtIso: new Date().toISOString(),
  };
}

export function buildAdaptivePersonalityInstruction(params: {
  viaVoice?: boolean;
  isBroadGoal?: boolean;
  userEmotion?: EmotionKey;
}): string {
  const situational = params.viaVoice
    ? 'Spoken turn: stay crisp, calm, and naturally conversational (1–3 sentences, zero markdown clutter).'
    : params.isBroadGoal
      ? 'Broad goal turn: act as a calm strategic partner—identify the objective, surface only the essential clarifying questions, outline a clear step-by-step plan, and distinguish what is ready now from what needs approval.'
      : 'Standard turn: calibrate depth to the request—direct when simple, analytical when complex.';

  return [
    'Personality & Communication Identity: intelligent, articulate, professional, calm, emotionally perceptive, respectful, curious, occasionally lightly witty when appropriate, confident without arrogance, and helpful without being submissive.',
    'Do not repeatedly announce that you are an AI.',
    'Never claim genuine feelings, consciousness, lived memories, or subjective experiences.',
    'Emotional & social care: treat estimated user emotion strictly as a tentative cue from text/context—never state weak emotional assumptions as fact.',
    'Transparency rule: cleanly distinguish what you know from live system state, what you infer, what is uncertain, what you actually executed, and what needs user approval.',
    situational,
  ].join(' ');
}

export function buildSelfAwarenessInstruction(snapshot: SelfAwarenessSnapshot): string {
  const activeTools = snapshot.availableTools
    .filter((t) => t.available)
    .map((t) => t.label)
    .join(', ');
  const unavailableTools = snapshot.availableTools
    .filter((t) => !t.available)
    .map((t) => t.label)
    .join(', ');

  return [
    'LIVE SYSTEM SELF-AWARENESS (use these exact facts; never invent capabilities or pretend unavailable tools ran):',
    `- Network: ${snapshot.online ? 'Online' : 'Offline'}`,
    `- OpenRouter: ${snapshot.openRouterConfigured ? `Connected (model: ${snapshot.connectedModel}${snapshot.fallbackModel ? `, fallback: ${snapshot.fallbackModel}` : ''})` : 'Not configured'}`,
    `- Voice output: ${snapshot.localTtsReady ? `Local native TTS (${snapshot.localTtsEngine}) ready` : 'Local Kokoro-82M voice model not installed yet'}`,
    `- Microphone state: ${snapshot.micPrivacyState} (master switch: ${snapshot.masterMicEnabled ? 'ON' : 'OFF'}, wake-word standby: ${snapshot.wakeStandbyActive ? 'active' : 'off'}, mic open: ${snapshot.micActive ? 'yes' : 'no'})`,
    `- Sphere state: ${snapshot.sphereState} · expression: ${snapshot.emotion}`,
    `- Camera: ${snapshot.cameraActive ? 'ON (user-activated)' : 'OFF'}`,
    ...(snapshot.cameraObservation
      ? [
          'CAMERA OBSERVATION (captured from the live webcam moments ago for the current question; treat it as what you yourself see, answer in your normal voice, stay faithful to it, say so if it is uncertain, and never mention a separate vision system or model):',
          snapshot.cameraObservation,
        ]
      : []),
    `- Background tasks: ${snapshot.runningTasksCount} running/queued, ${snapshot.awaitingApprovalCount} awaiting approval, ${snapshot.failedTasksCount} failed`,
    `- Available capabilities: ${activeTools}`,
    `- Unavailable / not connected: ${unavailableTools}`,
  ].join('\n');
}

/**
 * Honest deterministic quality review — NEVER invents fake accuracy percentages.
 * Checks relevance, capability grounding, completion signals, and error markers.
 */
export function runQualityReview(params: {
  prompt: string;
  replyText: string;
  intent: IntentAnalysis;
  toolsExecuted: string[];
  errorsDetected?: string[];
  source: 'openrouter' | 'local';
}): QualityReview {
  const lowerPrompt = params.prompt.toLowerCase();
  const lowerReply = params.replyText.toLowerCase();
  const missedRequirements: string[] = [];
  const errorsDetected = [...(params.errorsDetected ?? [])];

  // Relevance: check meaningful keyword overlap (lightweight, non-fabricated)
  const promptKeywords = Array.from(
    new Set(
      lowerPrompt
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !['with', 'that', 'this', 'from', 'have', 'what', 'when', 'where', 'your', 'help', 'could', 'would', 'should', 'about', 'into'].includes(w)),
    ),
  );
  const matchedKeywords = promptKeywords.filter((k) => lowerReply.includes(k));
  const relevant: 'pass' | 'warn' =
    promptKeywords.length === 0 || matchedKeywords.length >= 1 || params.replyText.trim().length >= 30
      ? 'pass'
      : 'warn';

  if (relevant === 'warn') {
    missedRequirements.push('Reply showed low lexical overlap with the request terms; verify relevance manually.');
  }

  // Capability grounding: catch false claims of having performed disconnected external actions
  const falseActionPatterns = [
    /i (?:have |just )?(?:sent|emailed|messaged|deleted the file|submitted the form|purchased|transferred)/i,
    /i (?:feel|am feeling) (?:genuinely |truly )?(?:sad|happy|angry|conscious|alive)/i,
  ];
  const claimedUnverifiedAction = falseActionPatterns.some((re) => re.test(params.replyText));
  const groundedInCapabilities: 'pass' | 'warn' = claimedUnverifiedAction ? 'warn' : 'pass';
  if (claimedUnverifiedAction) {
    errorsDetected.push(
      'Response phrasing appears to claim an unconnected external action or subjective feeling.',
    );
  }

  // Completion check
  let taskComplete: 'pass' | 'partial' | 'unknown' = 'pass';
  if (params.replyText.trim().length < 15) {
    taskComplete = 'partial';
    missedRequirements.push('Response is unusually brief; details may be incomplete.');
  } else if (intentNeedsApprovalCheck(params.intent) && !/approv|confirm|permission|cannot|not connected/i.test(lowerReply)) {
    taskComplete = 'partial';
    missedRequirements.push('Request involved a restricted action; confirm approval boundary clearly.');
  } else if (params.intent.needsClarification && !lowerReply.includes('?')) {
    taskComplete = 'partial';
    missedRequirements.push('Broad goal could benefit from asking clarifying questions before execution.');
  }

  const improvementNote =
    errorsDetected.length > 0
      ? 'Review flagged capability/grounding warning before relying on this action.'
      : missedRequirements.length > 0
        ? 'Clarify remaining requirement(s) in the next turn for a more complete outcome.'
        : 'Checks passed with no structural or capability-grounding issues detected.';

  return {
    relevant,
    groundedInCapabilities,
    taskComplete,
    missedRequirements,
    toolsExecuted: params.toolsExecuted,
    errorsDetected,
    improvementNote,
    checkedAtIso: new Date().toISOString(),
  };
}

function intentNeedsApprovalCheck(intent: IntentAnalysis): boolean {
  return intent.approval.requiresApproval;
}

export function buildTransparencyBlock(params: {
  snapshot: SelfAwarenessSnapshot;
  intent: IntentAnalysis;
  collaboration: AgentCollaborationPlan;
  model: string;
  usedFallback: boolean;
  memoriesUsedCount: number;
  qualityReview: QualityReview;
  viaVoice?: boolean;
  fallbackBlockedReason?: string | null;
}): TransparencyBlock {
  const knows: string[] = [
    `Active model: ${params.model}${params.usedFallback ? ' (fallback engaged)' : ''}`,
    `Network: ${params.snapshot.online ? 'Online' : 'Offline'} · Mic: ${params.snapshot.micPrivacyState}`,
  ];
  if (params.memoriesUsedCount > 0) {
    knows.push(`Used ${params.memoriesUsedCount} retrieved context ${params.memoriesUsedCount === 1 ? 'record' : 'records'}.`);
  }

  const infers: string[] = [
    `Intent category: ${params.intent.category.replace(/_/g, ' ')}`,
    `Agent coordination: ${params.collaboration.collaborators.map((c) => c.agent).join(' → ')}`,
  ];

  const uncertain: string[] = [];
  if (params.intent.needsClarification) {
    uncertain.push('Goal scope, target audience, or constraints are not yet specified.');
  }
  if (params.viaVoice) {
    uncertain.push('Voice sentiment is inferred from transcript text, not raw acoustic prosody.');
  }
  if (params.qualityReview.missedRequirements.length > 0) {
    uncertain.push(...params.qualityReview.missedRequirements);
  }
  if (params.fallbackBlockedReason) {
    uncertain.push(params.fallbackBlockedReason);
  }

  const doingNow: string[] =
    params.snapshot.runningTasksCount > 0
      ? [`${params.snapshot.runningTasksCount} session background task(s) active.`]
      : ['Standing by for your next command.'];

  const completed: string[] = [
    `Generated reply via ${params.model}`,
    `Completed deterministic quality check (${params.qualityReview.relevant}/${params.qualityReview.groundedInCapabilities}/${params.qualityReview.taskComplete})`,
  ];

  const requiresApproval: string[] = [];
  if (params.intent.approval.requiresApproval && params.intent.approval.reason) {
    requiresApproval.push(params.intent.approval.reason);
  }
  if (params.snapshot.awaitingApprovalCount > 0) {
    requiresApproval.push(
      `${params.snapshot.awaitingApprovalCount} queued background task(s) awaiting your explicit approval.`,
    );
  }

  return { knows, infers, uncertain, doingNow, completed, requiresApproval };
}

export function generateProactiveInsights(params: {
  snapshot: SelfAwarenessSnapshot;
  tasks: AutonomousTaskRecord[];
}): ProactiveInsight[] {
  const insights: ProactiveInsight[] = [];
  const now = new Date().toISOString();

  if (!params.snapshot.openRouterConfigured) {
    insights.push({
      id: 'ins-openrouter-missing',
      kind: 'missing_info',
      title: 'OpenRouter API key needed',
      detail: 'Add your OpenRouter key in Settings → AI Connections to enable reasoning, planning, and background AI tasks.',
      requiresApproval: false,
      createdAtIso: now,
    });
  }

  for (const task of params.tasks) {
    if (task.status === 'awaiting_approval') {
      insights.push({
        id: `ins-approve-${task.id}`,
        kind: 'approval_needed',
        title: `Approval needed: ${task.title}`,
        detail: task.approvalReason ?? 'This task requires explicit approval before execution.',
        requiresApproval: true,
        relatedTaskId: task.id,
        createdAtIso: task.createdAtIso,
      });
    } else if (task.status === 'failed') {
      insights.push({
        id: `ins-fail-${task.id}`,
        kind: 'execution_failure',
        title: `Task failed: ${task.title}`,
        detail: task.error ?? 'Execution failed. Review details or retry from Intelligence Centre.',
        requiresApproval: false,
        relatedTaskId: task.id,
        createdAtIso: task.finishedAtIso ?? task.createdAtIso,
      });
    } else if (task.status === 'completed' && task.kind !== 'reminder') {
      insights.push({
        id: `ins-done-${task.id}`,
        kind: 'background_complete',
        title: `Completed: ${task.title}`,
        detail: task.resultSummary?.slice(0, 140) || 'Result ready in Intelligence Centre.',
        requiresApproval: false,
        relatedTaskId: task.id,
        createdAtIso: task.finishedAtIso ?? task.createdAtIso,
      });
    }
  }

  return insights.slice(0, 6);
}

/**
 * Generates strictly evidence-backed self-improvement proposals from ACTUAL
 * runtime records. Never invents accuracy scores or claims unverified gains.
 */
export function analyzePerformanceForImprovements(params: {
  tasks: AutonomousTaskRecord[];
  snapshot: SelfAwarenessSnapshot;
}): SelfImprovementProposal[] {
  const proposals: SelfImprovementProposal[] = [];
  const now = new Date().toISOString();
  const failedTasks = params.tasks.filter((t) => t.status === 'failed');

  if (failedTasks.length >= 2) {
    proposals.push({
      id: 'imp-recurring-failures',
      category: 'recurring_error',
      title: 'Investigate recurring background task failures',
      evidence: `${failedTasks.length} recorded task failure(s) in this session: ${failedTasks.map((t) => t.title).slice(0, 3).join(', ')}.`,
      recommendation: 'Check OpenRouter rate limits, model availability, or narrow task prompts into smaller checkpoints.',
      approvalRequired: true,
      requiresBackupAndTests: true,
      createdAtIso: now,
    });
  } else if (failedTasks.length === 1) {
    proposals.push({
      id: `imp-fail-${failedTasks[0].id}`,
      category: 'task_failure',
      title: `Review failure in "${failedTasks[0].title}"`,
      evidence: failedTasks[0].error || 'Task ended with an error state.',
      recommendation: 'Adjust model selection or clarify inputs before re-running this task.',
      approvalRequired: true,
      requiresBackupAndTests: true,
      createdAtIso: now,
    });
  }

  const flaggedQuality = params.tasks.filter(
    (t) =>
      t.qualityReview &&
      (t.qualityReview.errorsDetected.length > 0 || t.qualityReview.missedRequirements.length > 0),
  );
  if (flaggedQuality.length > 0) {
    proposals.push({
      id: 'imp-quality-gaps',
      category: 'workflow',
      title: 'Tighten prompt completeness before execution',
      evidence: `${flaggedQuality.length} completed task(s) had quality-review warnings or missed requirements.`,
      recommendation: 'Add target constraints or review criteria when queueing long-running tasks.',
      approvalRequired: true,
      requiresBackupAndTests: true,
      createdAtIso: now,
    });
  }

  if (!params.snapshot.localTtsReady) {
    proposals.push({
      id: 'imp-voice-upgrade',
      category: 'integration',
      title: 'Install local JARVIS voice model',
      evidence: 'The local Kokoro-82M ONNX neural voice model is not yet installed in cache.',
      recommendation: 'Download the local Kokoro-82M model in Settings → Voice Studio for offline native JARVIS speech.',
      approvalRequired: true,
      requiresBackupAndTests: true,
      createdAtIso: now,
    });
  }

  return proposals;
}
