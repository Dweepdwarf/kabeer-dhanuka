/**
 * VISION — Persistent Multi-Dimensional Emotion Engine.
 *
 * Extends EmotionController.ts without altering any existing EmotionKey
 * mapping or AtomicSphere visual palette.
 *
 * Strictly separates three distinct lanes:
 *  1. User Emotion Estimate (what the user appears to feel from available cues)
 *  2. Assistant Emotional Expression (how VISION chooses to communicate)
 *  3. Internal Cognitive State (what VISION is functionally doing)
 *
 * Never diagnoses mental health, never invents feelings, and never overrides
 * factual accuracy, safety, or explicit user instructions.
 */

import crypto from 'node:crypto';
import { getEmotionProfile, isNaturalTransition } from '../../controllers/EmotionController.ts';
import type { EmotionKey, SphereState } from '../../types/jarvis.ts';
import type {
  BlendedEmotionComponent,
  CognitiveSettings,
  InternalCognitiveState,
  PersistentEmotionState,
} from '../../types/cognitive.ts';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Default decay rate (intensity lost per minute of inactivity) per emotion category.
 * High-arousal emotions settle faster; calm/analytical settle gently.
 */
const EMOTION_DECAY_RATES: Partial<Record<EmotionKey, number>> = {
  surprise: 0.28,
  excitement: 0.16,
  anger: 0.2,
  fear: 0.18,
  disgust: 0.2,
  frustration: 0.14,
  amusement: 0.18,
  playfulness: 0.16,
  pride: 0.1,
  happiness: 0.1,
  curiosity: 0.08,
  concern: 0.09,
  empathy: 0.08,
  confusion: 0.14,
  determination: 0.07,
  focus: 0.06,
  analytical: 0.06,
  thinking: 0.12,
  confidence: 0.06,
  calmness: 0.02,
  neutral: 0.01,
  sleepiness: 0.01,
  sadness: 0.08,
};

/**
 * Natural pairing rules: what assistant expression is appropriate for a user cue.
 * Never mirrors anger with anger or panic with fear.
 */
const USER_TO_ASSISTANT_MAP: Partial<Record<EmotionKey, EmotionKey>> = {
  anger: 'calmness',
  frustration: 'empathy',
  sadness: 'empathy',
  fear: 'concern',
  disgust: 'analytical',
  confusion: 'curiosity',
  surprise: 'curiosity',
  excitement: 'excitement',
  happiness: 'happiness',
  amusement: 'amusement',
  playfulness: 'playfulness',
  determination: 'determination',
  focus: 'focus',
  curiosity: 'curiosity',
  analytical: 'analytical',
  pride: 'pride',
  sleepiness: 'calmness',
  neutral: 'calmness',
};

/**
 * Maps functional internal cognitive state + assistant expression to the
 * existing AtomicSphere SphereState + EmotionKey (visual representation only).
 */
export function mapCognitiveToSphere(
  internalState: InternalCognitiveState,
  expression: EmotionKey,
): { sphereState: SphereState; emotionKey: EmotionKey; description: string } {
  switch (internalState) {
    case 'standby':
      return {
        sphereState: 'sleeping',
        emotionKey: 'sleepiness',
        description: 'Subdued, slow breathing animation representing standby mode (visual only).',
      };
    case 'listening':
      return {
        sphereState: 'listening',
        emotionKey: expression === 'sleepiness' ? 'calmness' : expression,
        description: 'Responsive listening expression synchronized with active microphone input.',
      };
    case 'speaking':
      return {
        sphereState: 'speaking',
        emotionKey: expression,
        description: 'Rhythmic output pulses driven by active speech playback.',
      };
    case 'thinking':
      return {
        sphereState: 'thinking',
        emotionKey: expression === 'calmness' ? 'thinking' : expression,
        description: 'Concentrated inward orbital activity during active reasoning.',
      };
    case 'analysing':
    case 'verifying':
      return {
        sphereState: 'processing',
        emotionKey: 'analytical',
        description: 'Focused, structured particle alignment during analysis or verification.',
      };
    case 'learning':
    case 'reflecting':
      return {
        sphereState: 'processing',
        emotionKey: 'curiosity',
        description: 'Subtle expansion and increased orbital motion during learning or reflection.',
      };
    case 'planning':
      return {
        sphereState: 'thinking',
        emotionKey: 'focus',
        description: 'Steady coordinated orbits during task planning.',
      };
    case 'observing':
      return {
        sphereState: 'listening',
        emotionKey: 'curiosity',
        description: 'Attentive orbital drift while processing authorized context.',
      };
    case 'interrupted':
      return {
        sphereState: 'interrupted',
        emotionKey: expression,
        description: 'Crisp inward ripple halting outgoing speech to yield to the user.',
      };
    case 'error':
      return {
        sphereState: 'error',
        emotionKey: 'concern',
        description: 'Restrained alert pulse indicating an error or unresolved issue.',
      };
    case 'idle':
    default:
      return {
        sphereState: 'idle',
        emotionKey: expression,
        description:
          expression === 'calmness'
            ? 'Stable, gentle motion reflecting idle readiness (visual only).'
            : `Idle sphere tinted toward ${getEmotionProfile(expression).label} (visual only).`,
      };
  }
}

export function buildBlendedState(
  primary: EmotionKey,
  secondaryCandidates: Array<{ emotion: EmotionKey; weight: number }>,
  intensity: number,
): BlendedEmotionComponent[] {
  const map = new Map<EmotionKey, number>();
  map.set(primary, Math.max(0.45, clamp01(intensity)));
  for (const s of secondaryCandidates) {
    if (!s.emotion || s.emotion === primary) continue;
    const w = clamp01(s.weight);
    if (w < 0.15) continue;
    map.set(s.emotion, Math.min(0.65, Math.max(map.get(s.emotion) ?? 0, w)));
  }
  const entries = Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  const sum = entries.reduce((acc, [, w]) => acc + w, 0) || 1;
  return entries.map(([emotion, w]) => ({
    emotion,
    weight: Number((w / sum).toFixed(3)),
  }));
}

export interface EmotionTransitionParams {
  state: PersistentEmotionState;
  settings: CognitiveSettings;
  nowMs?: number;
  /** Estimated user emotion from message/voice cues (Lane 1) */
  userEmotion?: EmotionKey;
  userSecondary?: EmotionKey[];
  userConfidence?: number;
  userEvidenceNote?: string;
  /** Candidate assistant expression (Lane 2). If omitted, safely derived from userEmotion + internalState. */
  assistantCandidate?: EmotionKey;
  assistantConfidence?: number;
  /** Target intensity 0..1 before user emotionIntensity scaling */
  rawIntensity?: number;
  trigger: string;
  context: string;
  reason?: string;
  /** Functional internal cognitive state (Lane 3) */
  internalState?: InternalCognitiveState;
  /** Override inertia/hysteresis ONLY for explicit user commands or error/standby states */
  force?: boolean;
  /** Optional tag for privacy-guarded pattern recording */
  patternContextTag?: string;
}

const HYSTERESIS_MIN_MS = 6_000;

export function applyEmotionDecay(
  state: PersistentEmotionState,
  nowMs = Date.now(),
  inactiveLongThresholdMs = 15 * 60 * 1000,
): { changed: boolean; transitionedToStandby: boolean } {
  const lastDecayMs = Date.parse(state.assistantExpression.lastDecayAt) || nowMs;
  const elapsedMs = Math.max(0, nowMs - lastDecayMs);
  if (elapsedMs < 15_000) {
    return { changed: false, transitionedToStandby: false };
  }

  const minutes = elapsedMs / 60_000;
  const cur = state.assistantExpression;
  const decayAmount = (EMOTION_DECAY_RATES[cur.category] ?? 0.08) * minutes;
  const nextIntensity = Math.max(0.22, clamp01(cur.intensity - decayAmount));
  const lastTransitionMs = Date.parse(cur.lastTransitionAt) || nowMs;
  const idleSinceMs = Math.max(0, nowMs - lastTransitionMs);

  let changed = Math.abs(nextIntensity - cur.intensity) > 0.005;
  cur.intensity = Number(nextIntensity.toFixed(3));
  cur.durationMs = idleSinceMs;
  cur.lastDecayAt = new Date(nowMs).toISOString();

  let transitionedToStandby = false;
  if (
    state.internalCognitiveState === 'idle' &&
    idleSinceMs >= inactiveLongThresholdMs &&
    cur.category !== 'sleepiness'
  ) {
    const prev = cur.category;
    cur.previousEmotion = prev;
    cur.category = 'sleepiness';
    cur.blended = [{ emotion: 'sleepiness', weight: 1 }];
    cur.intensity = 0.28;
    cur.trigger = 'extended_inactivity';
    cur.transitionReason = 'Extended inactivity gradually shifted expression toward standby calm.';
    cur.influenceOnBehavior = 'Quiet, subdued standby pacing; sensors remain inactive.';
    cur.lastTransitionAt = new Date(nowMs).toISOString();
    state.internalCognitiveState = 'standby';
    state.distribution.sleepiness = (state.distribution.sleepiness ?? 0) + 1;
    transitionedToStandby = true;
    changed = true;
  } else if (
    cur.intensity <= 0.25 &&
    cur.category !== 'calmness' &&
    cur.category !== 'neutral' &&
    cur.category !== 'sleepiness' &&
    state.internalCognitiveState === 'idle'
  ) {
    const prev = cur.category;
    cur.previousEmotion = prev;
    cur.category = 'calmness';
    cur.blended = [{ emotion: 'calmness', weight: 1 }];
    cur.intensity = 0.32;
    cur.trigger = 'natural_decay';
    cur.transitionReason = `Intensity decayed gently from ${prev} back to calmness.`;
    cur.influenceOnBehavior = getEmotionProfile('calmness').conversationalTone;
    cur.lastTransitionAt = new Date(nowMs).toISOString();
    state.distribution.calmness = (state.distribution.calmness ?? 0) + 1;
    changed = true;
  }

  state.sphereMapping = mapCognitiveToSphere(state.internalCognitiveState, cur.category);
  return { changed, transitionedToStandby };
}

export function transitionEmotionState(params: EmotionTransitionParams): {
  changedAssistant: boolean;
  changedUser: boolean;
  hysteresisHeld: boolean;
} {
  const { state, settings } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // First decay slightly based on elapsed wall time
  applyEmotionDecay(state, nowMs);

  let changedUser = false;
  let changedAssistant = false;
  let hysteresisHeld = false;

  // ── Lane 1: Update User Emotion Estimate (strictly separate from assistant) ──
  if (params.userEmotion) {
    const uConf = clamp01(params.userConfidence ?? 0.5);
    // Do not assume strong user emotion from insufficient evidence
    const acceptedPrimary: EmotionKey = uConf < 0.35 ? 'neutral' : params.userEmotion;
    const secondary = (params.userSecondary ?? [])
      .filter((e) => e !== acceptedPrimary)
      .slice(0, 2)
      .map((emotion, idx) => ({ emotion, weight: Number((0.45 - idx * 0.12).toFixed(2)) }));
    const prevUser = state.userEmotionEstimate.primary;
    state.userEmotionEstimate = {
      primary: acceptedPrimary,
      secondary,
      confidence: Number(uConf.toFixed(3)),
      evidenceNote:
        params.userEvidenceNote ||
        (uConf < 0.35
          ? 'Insufficient emotional cue — keeping user estimate neutral.'
          : `Estimated from contextual cue (${Math.round(uConf * 100)}% confidence).`),
      updatedAt: nowIso,
    };
    if (prevUser !== acceptedPrimary) {
      changedUser = true;
      state.history.unshift({
        id: makeId('emoh'),
        timestamp: nowIso,
        lane: 'user',
        from: prevUser,
        to: acceptedPrimary,
        intensity: Number(uConf.toFixed(2)),
        confidence: Number(uConf.toFixed(2)),
        trigger: params.trigger,
        reason: state.userEmotionEstimate.evidenceNote,
        blended: buildBlendedState(acceptedPrimary, secondary, Math.max(0.5, uConf)),
      });
    }
  }

  // ── Lane 3: Internal Cognitive State ────────────────────────────────────────
  if (params.internalState) {
    state.internalCognitiveState = params.internalState;
  }

  // ── Lane 2: Assistant Expression (with intensity scaling, inertia & hysteresis)
  if (!settings.emotionalIntelligenceEnabled) {
    state.sphereMapping = mapCognitiveToSphere(state.internalCognitiveState, 'neutral');
    return { changedAssistant, changedUser, hysteresisHeld };
  }

  const cur = state.assistantExpression;
  const userPrimary = state.userEmotionEstimate.primary;
  const defaultAssistantForUser = USER_TO_ASSISTANT_MAP[userPrimary] ?? 'calmness';

  let candidate: EmotionKey = params.assistantCandidate ?? defaultAssistantForUser;
  // Blend with task state when user cue is neutral
  if (!params.assistantCandidate && userPrimary === 'neutral' && params.internalState) {
    if (params.internalState === 'analysing' || params.internalState === 'verifying') candidate = 'analytical';
    else if (params.internalState === 'planning') candidate = 'focus';
    else if (params.internalState === 'learning' || params.internalState === 'reflecting') candidate = 'curiosity';
    else if (params.internalState === 'thinking') candidate = 'thinking';
    else if (params.internalState === 'error') candidate = 'concern';
    else if (params.internalState === 'standby') candidate = 'sleepiness';
  }

  // Scale intensity by user's configured emotional intensity preference
  const maxIntensityScale = clamp01(settings.emotionIntensity);
  const rawInt = clamp01(params.rawIntensity ?? 0.58);
  const scaledIntensity = Number(
    Math.max(0.15, Math.min(0.92, rawInt * (0.3 + 0.7 * maxIntensityScale))).toFixed(3),
  );
  const conf = clamp01(params.assistantConfidence ?? params.userConfidence ?? 0.65);

  const timeSinceLastMs = Math.max(0, nowMs - (Date.parse(cur.lastTransitionAt) || 0));
  const natural = isNaturalTransition(cur.category, candidate);
  const isSame = cur.category === candidate;

  if (!isSame && !params.force) {
    // Hysteresis: prevent rapid oscillation on non-critical shifts
    if (timeSinceLastMs < HYSTERESIS_MIN_MS && conf < 0.85) {
      hysteresisHeld = true;
    } else if (conf < 0.45 && candidate !== 'calmness' && candidate !== 'neutral') {
      // Low confidence settles gently instead of jumping
      candidate = cur.category === 'sleepiness' ? 'sleepiness' : 'calmness';
    } else if (!natural && conf < 0.65 && cur.inertia >= 0.45) {
      // Inertia resists abrupt unrelated shifts on moderate confidence
      hysteresisHeld = true;
    }
  }

  if (hysteresisHeld) {
    // Still slightly nudge intensity while holding category to stay responsive
    cur.intensity = Number((cur.intensity * 0.75 + scaledIntensity * 0.25).toFixed(3));
    state.sphereMapping = mapCognitiveToSphere(state.internalCognitiveState, cur.category);
    return { changedAssistant: false, changedUser, hysteresisHeld: true };
  }

  // Compute tasteful secondary blend (e.g., Curious + Excited, Calm + Analytical)
  const blendCandidates: Array<{ emotion: EmotionKey; weight: number }> = [];
  if (candidate === 'curiosity' && (params.internalState === 'learning' || userPrimary === 'excitement')) {
    blendCandidates.push({ emotion: 'excitement', weight: 0.34 });
  } else if (candidate === 'calmness' && (params.internalState === 'analysing' || params.internalState === 'verifying')) {
    blendCandidates.push({ emotion: 'analytical', weight: 0.36 });
  } else if (candidate === 'concern' && (userPrimary === 'sadness' || userPrimary === 'fear' || userPrimary === 'frustration')) {
    blendCandidates.push({ emotion: 'empathy', weight: 0.42 });
  } else if (candidate === 'focus' && params.internalState === 'planning') {
    blendCandidates.push({ emotion: 'determination', weight: 0.32 });
  } else if (candidate === 'confusion') {
    blendCandidates.push({ emotion: 'curiosity', weight: 0.38 });
  } else if (cur.category !== candidate && cur.intensity >= 0.4) {
    // Smooth residual blend from previous state (emotional inertia)
    blendCandidates.push({ emotion: cur.category, weight: Math.min(0.32, cur.intensity * 0.4) });
  }

  const blended = buildBlendedState(candidate, blendCandidates, scaledIntensity);
  const profile = getEmotionProfile(candidate);
  const prevCategory = cur.category;
  const reason =
    params.reason ||
    (prevCategory === candidate
      ? `Reinforced ${profile.label} based on ${params.trigger}.`
      : `Transitioned ${getEmotionProfile(prevCategory).label} -> ${profile.label} (${params.trigger}).`);

  // Smooth intensity via inertia unless forced
  const blendedIntensity = params.force
    ? scaledIntensity
    : Number((cur.intensity * 0.35 + scaledIntensity * 0.65).toFixed(3));

  cur.previousEmotion = prevCategory;
  cur.category = candidate;
  cur.blended = blended;
  cur.intensity = blendedIntensity;
  cur.confidence = Number(conf.toFixed(3));
  cur.trigger = params.trigger;
  cur.context = params.context.slice(0, 180);
  cur.durationMs = prevCategory === candidate ? timeSinceLastMs : 0;
  cur.decayRate = EMOTION_DECAY_RATES[candidate] ?? 0.08;
  cur.influenceOnBehavior = settings.emotionalExpressionEnabled
    ? `${profile.conversationalTone} (intensity ${Math.round(blendedIntensity * 100)}%)`
    : 'Expression muted — neutral factual delivery.';
  cur.transitionReason = reason;
  cur.lastTransitionAt = prevCategory === candidate ? cur.lastTransitionAt : nowIso;
  cur.lastDecayAt = nowIso;

  if (prevCategory !== candidate) {
    changedAssistant = true;
    state.distribution[candidate] = (state.distribution[candidate] ?? 0) + 1;
    state.history.unshift({
      id: makeId('emoh'),
      timestamp: nowIso,
      lane: 'assistant',
      from: prevCategory,
      to: candidate,
      intensity: blendedIntensity,
      confidence: Number(conf.toFixed(2)),
      trigger: params.trigger,
      reason,
      blended,
    });
  }

  // Optional privacy-guarded emotional pattern memory (ONLY when explicitly enabled + strong evidence)
  if (
    settings.emotionalMemoryEnabled &&
    params.patternContextTag &&
    state.userEmotionEstimate.confidence >= 0.7 &&
    state.userEmotionEstimate.primary !== 'neutral'
  ) {
    const tag = params.patternContextTag.slice(0, 48).toLowerCase();
    const existing = state.patterns.find(
      (p) => p.contextTag === tag && p.dominantUserEmotion === state.userEmotionEstimate.primary,
    );
    if (existing) {
      existing.observations += 1;
      existing.effectiveAssistantResponse = candidate;
      existing.lastObservedAt = nowIso;
    } else {
      state.patterns.unshift({
        id: makeId('epat'),
        contextTag: tag,
        dominantUserEmotion: state.userEmotionEstimate.primary,
        effectiveAssistantResponse: candidate,
        observations: 1,
        lastObservedAt: nowIso,
        note: 'Non-diagnostic interaction pattern recorded under user opt-in.',
      });
    }
  }

  state.sphereMapping = mapCognitiveToSphere(
    state.internalCognitiveState,
    settings.emotionalExpressionEnabled ? cur.category : 'neutral',
  );

  return { changedAssistant, changedUser, hysteresisHeld };
}

export function formatEmotionBlendSummary(state: PersistentEmotionState): string {
  const blend = state.assistantExpression.blended
    .map((b) => `${getEmotionProfile(b.emotion).label} ${Math.round(b.weight * 100)}%`)
    .join(' + ');
  return blend || getEmotionProfile(state.assistantExpression.category).label;
}
