import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createEmptyCognitiveState, DEFAULT_COGNITIVE_SETTINGS } from '../../types/cognitive.ts';
import {
  clearCognitiveStoreCache,
  enforceCognitiveBounds,
  loadCognitiveState,
  saveCognitiveState,
} from './cognitiveStore.ts';
import {
  applyEmotionDecay,
  mapCognitiveToSphere,
  transitionEmotionState,
} from './emotionEngine.ts';
import { publishToGlobalWorkspace } from './globalWorkspace.ts';
import {
  detectContradiction,
  ingestLearningCandidate,
  NON_WEIGHT_TRAINING_NOTICE,
  retrieveRelevantLearning,
} from './learningEngine.ts';
import {
  isCategoryAllowedAutonomously,
  proposeImprovement,
  recordTaskPerformance,
  runReflectionCycle,
} from './selfImprovementEngine.ts';
import {
  canEmitProactiveSuggestion,
  evaluateProactiveOpportunities,
  isWithinQuietHours,
} from './proactiveEngine.ts';
import {
  buildSelfModel,
  cancelCognitiveTask,
  completeCognitiveTurn,
  processIncomingCognitiveTurn,
} from './cognitiveCore.ts';

const TEST_SCOPE = 'test_cognitive_suite_tmp';
const TEST_FILE = path.resolve(process.cwd(), 'data', 'cognitive', `${TEST_SCOPE}.state.json`);

function cleanupTestFile(): void {
  clearCognitiveStoreCache(TEST_SCOPE);
  if (fs.existsSync(TEST_FILE)) {
    fs.unlinkSync(TEST_FILE);
  }
}

const mockLive = {
  activeProvider: 'NVIDIA Direct',
  activeModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  backupProvider: 'OpenRouter',
  backupModel: 'nvidia/nemotron-3.5-super-vl:free',
  totalMemories: 4,
  privateMode: false,
  pcKillSwitchEngaged: false,
  connectedApps: ['Local SQLite', 'NVIDIA Direct'],
  availableTools: ['memory_retrieve'],
  specialistBrainCount: 24,
  unfinishedLessonTitle: 'Neurobiology of Learning',
};

test('Self-model reports real state, honest boundaries, and no sentience claims', () => {
  const state = createEmptyCognitiveState();
  const self = buildSelfModel(state, mockLive);
  assert.equal(self.activeProvider, 'NVIDIA Direct');
  assert.equal(self.activeModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(self.permissions.codeModificationAllowed, false);
  assert.equal(self.permissions.secretAccessAllowed, false);
  assert.ok(self.limitations.some((l) => /no human consciousness/i.test(l)));
  assert.ok(self.limitations.some((l) => /never modifies nemotron model weights/i.test(l)));
  assert.match(NON_WEIGHT_TRAINING_NOTICE, /does not train or modify/i);
});

test('Emotion Engine strictly separates user cue, assistant expression, and cognitive state', () => {
  const state = createEmptyCognitiveState();
  transitionEmotionState({
    state: state.emotion,
    settings: state.settings,
    userEmotion: 'anger',
    userConfidence: 0.9,
    trigger: 'test_user_anger',
    context: 'User frustrated with build failure',
    internalState: 'analysing',
    force: true,
  });

  // Lane 1 reflects user anger, Lane 2 responds calmly (never mirrors anger!), Lane 3 is analysing
  assert.equal(state.emotion.userEmotionEstimate.primary, 'anger');
  assert.equal(state.emotion.assistantExpression.category, 'calmness');
  assert.equal(state.emotion.internalCognitiveState, 'analysing');
});

test('Emotion blending creates meaningful compound states and hysteresis prevents oscillation', () => {
  const state = createEmptyCognitiveState();
  const t0 = Date.now();
  transitionEmotionState({
    state: state.emotion,
    settings: state.settings,
    nowMs: t0,
    userEmotion: 'excitement',
    userConfidence: 0.85,
    assistantCandidate: 'curiosity',
    internalState: 'learning',
    trigger: 'discovery',
    context: 'Interesting finding',
    force: true,
  });
  assert.equal(state.emotion.assistantExpression.category, 'curiosity');
  assert.ok(state.emotion.assistantExpression.blended.some((b) => b.emotion === 'excitement'));

  // Rapid low/moderate-confidence shift 1 second later should be held by hysteresis
  const held = transitionEmotionState({
    state: state.emotion,
    settings: state.settings,
    nowMs: t0 + 1000,
    assistantCandidate: 'amusement',
    assistantConfidence: 0.55,
    trigger: 'rapid_flip',
    context: 'Noise',
  });
  assert.equal(held.hysteresisHeld, true);
  assert.equal(state.emotion.assistantExpression.category, 'curiosity');
});

test('Emotion decay gently lowers intensity and long inactivity transitions to standby', () => {
  const state = createEmptyCognitiveState();
  const t0 = Date.now();
  transitionEmotionState({
    state: state.emotion,
    settings: state.settings,
    nowMs: t0,
    assistantCandidate: 'excitement',
    rawIntensity: 0.9,
    internalState: 'idle',
    trigger: 'burst',
    context: 'High energy',
    force: true,
  });
  const startIntensity = state.emotion.assistantExpression.intensity;
  const decay1 = applyEmotionDecay(state.emotion, t0 + 2 * 60 * 1000);
  assert.equal(decay1.changed, true);
  assert.ok(state.emotion.assistantExpression.intensity < startIntensity);

  const decay2 = applyEmotionDecay(state.emotion, t0 + 20 * 60 * 1000);
  assert.equal(decay2.transitionedToStandby, true);
  assert.equal(state.emotion.internalCognitiveState, 'standby');
  assert.equal(state.emotion.sphereMapping.sphereState, 'sleeping');
});

test('Sphere state synchronization maps cognitive states accurately', () => {
  assert.equal(mapCognitiveToSphere('standby', 'calmness').sphereState, 'sleeping');
  assert.equal(mapCognitiveToSphere('listening', 'calmness').sphereState, 'listening');
  assert.equal(mapCognitiveToSphere('thinking', 'calmness').sphereState, 'thinking');
  assert.equal(mapCognitiveToSphere('analysing', 'calmness').sphereState, 'processing');
  assert.equal(mapCognitiveToSphere('learning', 'calmness').emotionKey, 'curiosity');
  assert.equal(mapCognitiveToSphere('speaking', 'empathy').sphereState, 'speaking');
  assert.equal(mapCognitiveToSphere('interrupted', 'calmness').sphereState, 'interrupted');
  assert.equal(mapCognitiveToSphere('error', 'calmness').sphereState, 'error');
});

test('Learning pipeline handles persistence, retrieval hits, contradiction detection, and secret blocking', () => {
  cleanupTestFile();
  try {
    const state = loadCognitiveState(TEST_SCOPE);

    // Secrets must be blocked
    const secretRes = ingestLearningCandidate(state, {
      type: 'knowledge',
      content: 'My OpenRouter key is sk-or-v1-1234567890abcdef1234567890abcdef1234567890',
      source: 'conversation',
      verified: false,
    });
    assert.equal(secretRes.ok, false);
    assert.match(secretRes.blockedReason || '', /blocked/i);

    // Store preference
    const p1 = ingestLearningCandidate(state, {
      type: 'preference',
      content: 'Always keep technical explanations concise and structured',
      source: 'explicit_feedback',
      verified: true,
    });
    assert.equal(p1.ok, true);
    assert.equal(p1.action, 'created');
    assert.equal(state.behavioralPolicies.preferredConciseness, 'concise');

    // Contradiction check must flag instead of silently overwriting
    assert.equal(
      detectContradiction(
        'Always keep technical explanations concise',
        'Never keep technical explanations concise, make them detailed',
      ),
      true,
    );
    const p2 = ingestLearningCandidate(state, {
      type: 'preference',
      content: 'Never keep technical explanations concise, always make them detailed',
      source: 'explicit_feedback',
      verified: true,
    });
    assert.equal(p2.action, 'contradiction_flagged');
    assert.ok(p2.record?.contradictionWithId);
    assert.equal(p2.record?.active, false); // Held pending user confirmation!

    // Retrieval testing increments hits
    const hits = retrieveRelevantLearning(state, 'technical explanations please', 3);
    assert.ok(hits.length >= 1);
    assert.ok(hits[0].retrievalHits >= 1);

    // Disk persistence round-trip
    saveCognitiveState(TEST_SCOPE, state);
    clearCognitiveStoreCache(TEST_SCOPE);
    const reloaded = loadCognitiveState(TEST_SCOPE);
    assert.ok(reloaded.learningRecords.some((r) => /technical explanations concise/i.test(r.content)));
  } finally {
    cleanupTestFile();
  }
});

test('Self-improvement enforces strict permission boundaries and reflection cooldown/recursion guard', () => {
  const state = createEmptyCognitiveState();

  assert.equal(isCategoryAllowedAutonomously('memory_organization'), true);
  assert.equal(isCategoryAllowedAutonomously('retrieval_priority'), true);
  assert.equal(isCategoryAllowedAutonomously('source_code'), false);
  assert.equal(isCategoryAllowedAutonomously('security_policy'), false);
  assert.equal(isCategoryAllowedAutonomously('api_credentials'), false);
  assert.equal(isCategoryAllowedAutonomously('system_permissions'), false);
  assert.equal(isCategoryAllowedAutonomously('core_architecture'), false);

  const blocked = proposeImprovement(state, {
    category: 'source_code',
    title: 'Rewrite server router autonomously',
    rationale: 'Test boundary',
    cause: 'Test',
    suggestedAction: 'Modify server.ts',
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.safeAutonomous, false);
  assert.equal(blocked.requiresUserApproval, true);

  for (let i = 0; i < 4; i++) {
    recordTaskPerformance(state, {
      brainId: 'coder',
      task: 'code_fix',
      latencyMs: 5000,
      ok: i === 0,
      confidence: 0.7,
      memoryRetrievedCount: 0,
      toolUsed: false,
      toolAppropriate: true,
      userCorrected: i >= 2,
      emotionAppropriate: true,
      continuityMaintained: true,
      fallbackUsed: false,
      error: i === 0 ? null : 'Syntax error',
    });
  }

  const r1 = runReflectionCycle(state, { scope: 'test_refl_guard', nowMs: 1_000_000 });
  assert.equal(r1.ok, true);
  assert.ok(r1.cycle.proposalsCreated >= 1);

  // Immediate re-entry blocked by cooldown
  const r2 = runReflectionCycle(state, { scope: 'test_refl_guard', nowMs: 1_001_000 });
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /cooldown/i);
});

test('Proactive engine respects passive mode, quiet hours, standby privacy, and hourly cap', () => {
  const state = createEmptyCognitiveState();
  state.unresolvedIssues.push({
    id: 'iss-1',
    timestamp: new Date().toISOString(),
    source: 'coder',
    summary: 'Previous request timed out',
    resolved: false,
  });

  // Passive blocks suggestions
  state.settings.proactiveLevel = 'passive';
  assert.equal(canEmitProactiveSuggestion(state).allowed, false);

  // Standby strict privacy blocks suggestions
  state.settings.proactiveLevel = 'proactive';
  state.situational.inStandby = true;
  assert.equal(canEmitProactiveSuggestion(state).allowed, false);
  state.situational.inStandby = false;

  // Quiet hours overnight wrap check (23:00 - 07:00)
  const quietSettings = { ...DEFAULT_COGNITIVE_SETTINGS, quietHoursEnabled: true, quietHoursStart: '23:00', quietHoursEnd: '07:00' };
  const lateNight = new Date('2026-12-21T23:30:00');
  assert.equal(isWithinQuietHours(quietSettings, lateNight), true);
  const midday = new Date('2026-12-21T13:00:00');
  assert.equal(isWithinQuietHours(quietSettings, midday), false);

  // Hourly cap enforcement
  state.settings.maxProactivePerHour = 1;
  const s1 = evaluateProactiveOpportunities(state, { unfinishedLessonTitle: 'Psychology 101', now: midday });
  assert.ok(s1);
  const s2 = evaluateProactiveOpportunities(state, { unfinishedLessonTitle: 'Physics 101', now: midday });
  assert.equal(s2, null);
});

test('Global workspace deduplicates events and enforces bounded resource caps', () => {
  const state = createEmptyCognitiveState();
  const now = Date.now();
  const first = publishToGlobalWorkspace(state, {
    source: 'conversation',
    summary: 'Analyze architecture trade-offs',
    priority: 0.85,
    relevance: 0.9,
    urgency: 0.8,
    confidence: 0.8,
    nowMs: now,
  });
  const dup = publishToGlobalWorkspace(state, {
    source: 'conversation',
    summary: 'Analyze architecture trade-offs',
    priority: 0.85,
    relevance: 0.9,
    urgency: 0.8,
    confidence: 0.8,
    nowMs: now + 1000,
  });
  assert.equal(first.accepted, true);
  assert.equal(dup.deduplicated, true);
  assert.equal(state.workspaceBuffer.length, 1);

  for (let i = 0; i < 260; i++) {
    state.activity.push({
      id: `a-${i}`,
      timestamp: new Date().toISOString(),
      kind: 'context_observed',
      title: `Event ${i}`,
      detail: 'Bounded check',
    });
  }
  enforceCognitiveBounds(state);
  assert.ok(state.activity.length <= state.settings.maxActivityEvents);
});

test('Full turn coordination tracks specialist brain, metacognition, cancellation, and completion', () => {
  cleanupTestFile();
  try {
    const turn = processIncomingCognitiveTurn({
      scope: TEST_SCOPE,
      conversationId: 'conv-test',
      message: 'Please design a scalable caching strategy and compare alternatives',
      selectedBrainId: 'deep_reasoner',
      selectedBrainName: 'Deep Reasoner',
      permittedTools: ['memory_retrieve'],
      memoryRetrievedCount: 2,
      userEmotion: 'curiosity',
      userSecondaryEmotions: ['focus'],
      userEmotionConfidence: 0.8,
      hasMedia: false,
      cameraState: 'inactive',
      privateMode: false,
      live: mockLive,
    });

    assert.equal(turn.metacognition.complexity, 'complex');
    assert.equal(turn.metacognition.pre.needsVerification, true);
    assert.match(turn.promptInjection, /NVIDIA Direct/);
    assert.match(turn.promptInjection, /do NOT possess human consciousness/i);

    // Complete task
    const done = completeCognitiveTurn({
      scope: TEST_SCOPE,
      taskId: turn.taskId,
      brainId: 'deep_reasoner',
      taskName: 'architecture',
      latencyMs: 3200,
      ok: true,
      memoryRetrievedCount: 2,
      toolUsed: false,
      fallbackUsed: false,
      privateMode: false,
    });
    assert.equal(done.sphereMapping.sphereState, 'idle');

    // Cancellation flow
    const turn2 = processIncomingCognitiveTurn({
      scope: TEST_SCOPE,
      conversationId: 'conv-test',
      message: 'Fix it',
      selectedBrainId: 'debugger',
      selectedBrainName: 'Debugger',
      permittedTools: [],
      memoryRetrievedCount: 0,
      userEmotion: 'neutral',
      userSecondaryEmotions: [],
      userEmotionConfidence: 0.2,
      hasMedia: false,
      cameraState: 'inactive',
      privateMode: false,
      live: mockLive,
    });
    assert.equal(turn2.metacognition.pre.shouldClarify, true);
    assert.equal(cancelCognitiveTask(TEST_SCOPE, turn2.taskId), true);
    assert.equal(cancelCognitiveTask(TEST_SCOPE, turn2.taskId), false);
  } finally {
    cleanupTestFile();
  }
});
