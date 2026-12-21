/**
 * VISION — Cognitive Architecture Express API Routes (`/api/v2/cognitive/*`).
 *
 * Exposes read/write controls for the interconnected Cognitive Core,
 * persistent 3-lane Emotion Engine, Global Workspace & Attention, Continuous
 * Learning, Bounded Self-Improvement, Proactive Intelligence, and Goals.
 *
 * Strictly enforces privacy boundaries, secret blocking, and non-autonomous
 * restrictions on code/security/credentials/permissions.
 */

import express from 'express';
import type { EmotionKey } from '../../types/jarvis.ts';
import type {
  CognitiveSettings,
  GoalRecord,
  InternalCognitiveState,
  LearningRecord,
  LearningType,
  ProactiveActivityLevel,
} from '../../types/cognitive.ts';
import {
  appendCognitiveActivity,
  buildSelfModel,
  cancelCognitiveTask,
  getPublicCognitiveSnapshot,
  syncClientContext,
  upsertGoal,
  type LiveSystemIntrospection,
} from './cognitiveCore.ts';
import { loadCognitiveState, saveCognitiveState } from './cognitiveStore.ts';
import { applyEmotionDecay, transitionEmotionState } from './emotionEngine.ts';
import {
  ingestLearningCandidate,
  NON_WEIGHT_TRAINING_NOTICE,
  retrieveRelevantLearning,
} from './learningEngine.ts';
import { evaluateProactiveOpportunities } from './proactiveEngine.ts';
import { runReflectionCycle } from './selfImprovementEngine.ts';

export interface CognitiveRouteDeps {
  getScopeFromReq: (req: express.Request) => string;
  getLiveIntrospection: (req: express.Request) => LiveSystemIntrospection;
}

const VALID_PROACTIVE_LEVELS = new Set<ProactiveActivityLevel>([
  'passive',
  'context_aware',
  'proactive',
  'autonomous_assist',
]);

const VALID_LEARNING_TYPES = new Set<LearningType>([
  'preference',
  'procedural',
  'knowledge',
  'error',
  'behavioral',
  'tool',
]);

function sanitizeTimeHHMM(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallback;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function mountCognitiveRoutes(app: express.Express, deps: CognitiveRouteDeps): void {
  const router = express.Router();

  // ── Full live cognitive state + real self-model ──────────────────────────
  router.get('/api/v2/cognitive/state', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const live = deps.getLiveIntrospection(req);
    const snapshot = getPublicCognitiveSnapshot(scope, live);
    res.json({ ok: true, state: snapshot });
  });

  // ── Settings read/update ─────────────────────────────────────────────────
  router.get('/api/v2/cognitive/settings', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    res.json({
      ok: true,
      settings: state.settings,
      nonWeightTrainingNotice: NON_WEIGHT_TRAINING_NOTICE,
    });
  });

  router.patch('/api/v2/cognitive/settings', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<CognitiveSettings>;
    const next = { ...state.settings };

    const boolKeys: Array<keyof CognitiveSettings> = [
      'selfAwarenessEnabled',
      'situationalAwarenessEnabled',
      'attentionEngineEnabled',
      'metacognitionEnabled',
      'emotionalIntelligenceEnabled',
      'emotionalExpressionEnabled',
      'emotionalMemoryEnabled',
      'continuousLearningEnabled',
      'memorySyncEnabled',
      'selfReflectionEnabled',
      'autonomousSafeImprovements',
      'quietHoursEnabled',
      'backgroundProcessingEnabled',
      'standbyStrictPrivacy',
      'selectiveMemoryOnly',
    ];
    for (const k of boolKeys) {
      if (typeof body[k] === 'boolean') {
        (next as Record<string, unknown>)[k] = body[k];
      }
    }
    if (typeof body.emotionIntensity === 'number' && Number.isFinite(body.emotionIntensity)) {
      next.emotionIntensity = Math.max(0, Math.min(1, Number(body.emotionIntensity.toFixed(2))));
    }
    if (typeof body.proactiveLevel === 'string' && VALID_PROACTIVE_LEVELS.has(body.proactiveLevel as ProactiveActivityLevel)) {
      next.proactiveLevel = body.proactiveLevel as ProactiveActivityLevel;
    }
    if (typeof body.activityVisibility === 'string' && ['summary', 'detailed', 'hidden'].includes(body.activityVisibility)) {
      next.activityVisibility = body.activityVisibility as CognitiveSettings['activityVisibility'];
    }
    if (body.quietHoursStart !== undefined) next.quietHoursStart = sanitizeTimeHHMM(body.quietHoursStart, next.quietHoursStart);
    if (body.quietHoursEnd !== undefined) next.quietHoursEnd = sanitizeTimeHHMM(body.quietHoursEnd, next.quietHoursEnd);
    if (typeof body.maxProactivePerHour === 'number' && Number.isFinite(body.maxProactivePerHour)) {
      next.maxProactivePerHour = Math.max(0, Math.min(20, Math.round(body.maxProactivePerHour)));
    }
    if (typeof body.maxActivityEvents === 'number' && Number.isFinite(body.maxActivityEvents)) {
      next.maxActivityEvents = Math.max(20, Math.min(200, Math.round(body.maxActivityEvents)));
    }

    state.settings = next;
    appendCognitiveActivity(state, 'state_updated', 'Cognitive settings updated', 'Applied new cognitive intelligence preferences.');
    saveCognitiveState(scope, state);
    res.json({ ok: true, settings: state.settings });
  });

  // ── Client context sync (event-driven, zero LLM calls) ───────────────────
  router.post('/api/v2/cognitive/context', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const cameraState =
      body.cameraState === 'active' || body.cameraState === 'inactive' || body.cameraState === 'unknown'
        ? body.cameraState
        : undefined;
    const state = syncClientContext(scope, {
      workspace: typeof body.workspace === 'string' ? body.workspace : undefined,
      cameraState,
      micActive: typeof body.micActive === 'boolean' ? body.micActive : undefined,
      inStandby: typeof body.inStandby === 'boolean' ? body.inStandby : undefined,
      visualContextSummary: typeof body.visualContextSummary === 'string' ? body.visualContextSummary : body.visualContextSummary === null ? null : undefined,
    });
    res.json({
      ok: true,
      sphereMapping: state.emotion.sphereMapping,
      internalState: state.emotion.internalCognitiveState,
      assistantExpression: state.emotion.assistantExpression.category,
    });
  });

  // ── Emotion controls & local decay tick ──────────────────────────────────
  router.post('/api/v2/cognitive/emotion/transition', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = transitionEmotionState({
      state: state.emotion,
      settings: state.settings,
      userEmotion: typeof body.userEmotion === 'string' ? (body.userEmotion as EmotionKey) : undefined,
      userConfidence: typeof body.userConfidence === 'number' ? body.userConfidence : undefined,
      assistantCandidate: typeof body.assistantEmotion === 'string' ? (body.assistantEmotion as EmotionKey) : undefined,
      assistantConfidence: typeof body.confidence === 'number' ? body.confidence : 0.9,
      rawIntensity: typeof body.intensity === 'number' ? body.intensity : undefined,
      trigger: typeof body.trigger === 'string' ? body.trigger.slice(0, 60) : 'manual_transition',
      context: typeof body.context === 'string' ? body.context.slice(0, 140) : 'User command or dashboard update',
      internalState: typeof body.internalState === 'string' ? (body.internalState as InternalCognitiveState) : undefined,
      force: body.force === true,
    });
    if (result.changedAssistant) {
      appendCognitiveActivity(
        state,
        'state_updated',
        `Expression shifted to ${state.emotion.assistantExpression.category}`,
        state.emotion.assistantExpression.transitionReason,
      );
    }
    saveCognitiveState(scope, state);
    res.json({ ok: true, result, emotion: state.emotion });
  });

  router.post('/api/v2/cognitive/emotion/tick', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const decay = applyEmotionDecay(state.emotion);
    if (decay.changed) saveCognitiveState(scope, state);
    res.json({ ok: true, decay, emotion: state.emotion });
  });

  // ── Self-awareness direct factual query ──────────────────────────────────
  router.get('/api/v2/cognitive/self-query', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const live = deps.getLiveIntrospection(req);
    const selfModel = buildSelfModel(state, live);
    res.json({ ok: true, selfModel, nonWeightTrainingNotice: NON_WEIGHT_TRAINING_NOTICE });
  });

  // ── Continuous Learning CRUD & Search ────────────────────────────────────
  router.get('/api/v2/cognitive/learning/search', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const records = q ? retrieveRelevantLearning(state, q, 20) : state.learningRecords.slice(0, 50);
    if (q) saveCognitiveState(scope, state);
    res.json({ ok: true, records, nonWeightTrainingNotice: NON_WEIGHT_TRAINING_NOTICE });
  });

  router.post('/api/v2/cognitive/learning', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const type = typeof body.type === 'string' && VALID_LEARNING_TYPES.has(body.type as LearningType)
      ? (body.type as LearningType)
      : 'knowledge';
    const content = typeof body.content === 'string' ? body.content : '';
    const outcome = ingestLearningCandidate(state, {
      type,
      content,
      source: typeof body.source === 'string' ? (body.source as LearningRecord['source']) : 'explicit_feedback',
      confidence: typeof body.confidence === 'number' ? body.confidence : undefined,
      verified: body.verified === true,
      approvedByUser: body.approvedByUser !== false,
      tags: Array.isArray(body.tags) ? body.tags.filter((x): x is string => typeof x === 'string').slice(0, 8) : undefined,
    });
    if (!outcome.ok) {
      res.status(400).json({ ok: false, error: outcome.blockedReason || 'Could not record learning entry.' });
      return;
    }
    if (outcome.record) {
      appendCognitiveActivity(
        state,
        'learning_updated',
        `Learning ${outcome.action} (${outcome.record.type})`,
        outcome.record.content.slice(0, 140),
        { confidence: outcome.record.confidence },
      );
    }
    saveCognitiveState(scope, state);
    res.json({ ok: true, outcome });
  });

  router.patch('/api/v2/cognitive/learning/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const rec = state.learningRecords.find((r) => r.id === req.params.id);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'Learning record not found.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.active === 'boolean') rec.active = body.active;
    if (typeof body.approvedByUser === 'boolean') {
      rec.approvedByUser = body.approvedByUser;
      if (body.approvedByUser) {
        rec.verified = true;
        rec.active = true;
        rec.contradictionWithId = null;
        rec.contradictionNote = null;
        rec.stage = 'stored';
      }
    }
    if (typeof body.content === 'string' && body.content.trim().length >= 4) {
      rec.content = body.content.trim().slice(0, 600);
    }
    rec.updatedAt = new Date().toISOString();
    saveCognitiveState(scope, state);
    res.json({ ok: true, record: rec });
  });

  router.delete('/api/v2/cognitive/learning/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const before = state.learningRecords.length;
    state.learningRecords = state.learningRecords.filter((r) => r.id !== req.params.id);
    if (state.learningRecords.length === before) {
      res.status(404).json({ ok: false, error: 'Learning record not found.' });
      return;
    }
    saveCognitiveState(scope, state);
    res.json({ ok: true });
  });

  // ── Goals CRUD ───────────────────────────────────────────────────────────
  router.post('/api/v2/cognitive/goals', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({ ok: false, error: 'Goal title is required.' });
      return;
    }
    const goal = upsertGoal(scope, {
      title,
      description: typeof body.description === 'string' ? body.description : undefined,
      priority:
        body.priority === 'low' || body.priority === 'medium' || body.priority === 'high'
          ? body.priority
          : 'medium',
      progress: typeof body.progress === 'number' ? body.progress : 0,
      nextStep: typeof body.nextStep === 'string' ? body.nextStep : null,
    });
    res.json({ ok: true, goal });
  });

  router.patch('/api/v2/cognitive/goals/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const state = loadCognitiveState(scope);
    const existing = state.goals.find((g) => g.id === req.params.id);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Goal not found.' });
      return;
    }
    const goal = upsertGoal(scope, {
      id: existing.id,
      title: typeof body.title === 'string' ? body.title : existing.title,
      description: typeof body.description === 'string' ? body.description : undefined,
      priority:
        body.priority === 'low' || body.priority === 'medium' || body.priority === 'high'
          ? body.priority
          : existing.priority,
      status:
        body.status === 'active' ||
        body.status === 'paused' ||
        body.status === 'completed' ||
        body.status === 'abandoned'
          ? (body.status as GoalRecord['status'])
          : existing.status,
      progress: typeof body.progress === 'number' ? body.progress : existing.progress,
      nextStep: typeof body.nextStep === 'string' ? body.nextStep : body.nextStep === null ? null : existing.nextStep,
    });
    res.json({ ok: true, goal });
  });

  router.delete('/api/v2/cognitive/goals/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    state.goals = state.goals.filter((g) => g.id !== req.params.id);
    saveCognitiveState(scope, state);
    res.json({ ok: true });
  });

  // ── Reflection & Self-Improvement Proposals ──────────────────────────────
  router.post('/api/v2/cognitive/reflect', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const result = runReflectionCycle(state, { scope });
    if (!result.ok) {
      res.status(429).json({ ok: false, error: result.reason });
      return;
    }
    appendCognitiveActivity(
      state,
      'reflection_completed',
      'Self-reflection cycle completed',
      result.cycle.findings[0] || `Reviewed ${result.cycle.reviewedTasks} tasks.`,
    );
    saveCognitiveState(scope, state);
    res.json({ ok: true, cycle: result.cycle, proposals: result.proposals });
  });

  router.post('/api/v2/cognitive/proposals/:id/approve', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const prop = state.improvementProposals.find((p) => p.id === req.params.id);
    if (!prop) {
      res.status(404).json({ ok: false, error: 'Proposal not found.' });
      return;
    }
    if (!prop.safeAutonomous) {
      res.status(403).json({
        ok: false,
        error: `Proposal category "${prop.category}" cannot be auto-applied by the cognitive engine and must be reviewed and implemented manually with testing.`,
      });
      return;
    }
    prop.status = 'approved';
    prop.appliedAt = new Date().toISOString();
    prop.evaluationNote = 'Approved by user.';
    appendCognitiveActivity(state, 'state_updated', 'Improvement approved', prop.title);
    saveCognitiveState(scope, state);
    res.json({ ok: true, proposal: prop });
  });

  router.post('/api/v2/cognitive/proposals/:id/dismiss', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const prop = state.improvementProposals.find((p) => p.id === req.params.id);
    if (!prop) {
      res.status(404).json({ ok: false, error: 'Proposal not found.' });
      return;
    }
    prop.status = 'dismissed';
    saveCognitiveState(scope, state);
    res.json({ ok: true, proposal: prop });
  });

  // ── Tasks, Proactive & Activity ──────────────────────────────────────────
  router.post('/api/v2/cognitive/tasks/:id/cancel', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const ok = cancelCognitiveTask(scope, req.params.id);
    if (!ok) {
      res.status(404).json({ ok: false, error: 'Running task not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/api/v2/cognitive/proactive/check', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const live = deps.getLiveIntrospection(req);
    const suggestion = evaluateProactiveOpportunities(state, {
      unfinishedLessonTitle: live.unfinishedLessonTitle,
      privateMode: live.privateMode,
    });
    if (suggestion) {
      appendCognitiveActivity(state, 'proactive_suggestion', suggestion.title, suggestion.detail);
      saveCognitiveState(scope, state);
    }
    res.json({ ok: true, suggestion });
  });

  router.post('/api/v2/cognitive/proactive/:id/dismiss', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const item = state.proactiveSuggestions.find((p) => p.id === req.params.id);
    if (!item) {
      res.status(404).json({ ok: false, error: 'Suggestion not found.' });
      return;
    }
    item.dismissed = true;
    saveCognitiveState(scope, state);
    res.json({ ok: true });
  });

  router.post('/api/v2/cognitive/issues/:id/resolve', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    const iss = state.unresolvedIssues.find((i) => i.id === req.params.id);
    if (!iss) {
      res.status(404).json({ ok: false, error: 'Issue not found.' });
      return;
    }
    iss.resolved = true;
    saveCognitiveState(scope, state);
    res.json({ ok: true });
  });

  router.post('/api/v2/cognitive/activity/clear', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadCognitiveState(scope);
    state.activity = [];
    saveCognitiveState(scope, state);
    res.json({ ok: true });
  });

  app.use(router);
}
