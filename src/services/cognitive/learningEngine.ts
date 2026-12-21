/**
 * VISION — Continuous Self-Learning Engine.
 *
 * Implements the 10-stage practical learning pipeline:
 *  1. Observe  2. Identify  3. Collect  4. Validate  5. Compare
 *  6. Contradiction check  7. Store  8. Update confidence  9. Test retrieval  10. Evaluate
 *
 * IMPORTANT: Learning works via persistent structured records, retrieval-augmented
 * memory, user preferences, and routing policies. It does NOT modify Nemotron
 * model weights.
 */

import crypto from 'node:crypto';
import { scanForForbiddenSecrets } from '../memory/piiGuard.ts';
import type {
  CognitiveStateSnapshot,
  LearningRecord,
  LearningType,
} from '../../types/cognitive.ts';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(the|and|for|with|that|this|from|have|your|user|always|never|when|what|please|make|just|into|about|should|would|could|they|them|then)$/.test(w));
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const w of ta) {
    if (tb.has(w)) shared += 1;
  }
  return shared / Math.max(1, Math.min(ta.size, tb.size));
}

/** Detects explicit polarity contradictions on overlapping subjects (e.g. "always concise" vs "never concise"). */
export function detectContradiction(a: string, b: string): boolean {
  const na = a.toLowerCase();
  const nb = b.toLowerCase();
  if (tokenOverlap(na, nb) < 0.45) return false;

  const polarityPairs: Array<[RegExp, RegExp]> = [
    [/\b(always|prefer|like|use|enable|want)\b/, /\b(never|don'?t|do not|avoid|disable|stop|dislike|hate)\b/],
    [/\b(concise|short|brief|terse)\b/, /\b(detailed|thorough|long|comprehensive|deep)\b/],
    [/\b(formal|professional)\b/, /\b(casual|informal|relaxed)\b/],
    [/\b(true|yes|correct|is)\b/, /\b(false|no|incorrect|not|isn'?t)\b/],
  ];

  for (const [pos, neg] of polarityPairs) {
    if ((pos.test(na) && neg.test(nb)) || (neg.test(na) && pos.test(nb))) {
      return true;
    }
  }
  return false;
}

export interface LearningIngestInput {
  type: LearningType;
  content: string;
  source: LearningRecord['source'];
  confidence?: number;
  verified?: boolean;
  tags?: string[];
  linkedMemoryId?: string | null;
  approvedByUser?: boolean;
}

export interface LearningIngestOutcome {
  ok: boolean;
  blockedReason?: string;
  action: 'created' | 'reinforced' | 'contradiction_flagged' | 'skipped';
  record?: LearningRecord;
  contradictionWith?: LearningRecord | null;
}

export const NON_WEIGHT_TRAINING_NOTICE =
  'Continuous learning updates VISION’s persistent memory, preferences, retrieval priorities, and routing policies. It does not train or modify the underlying Nemotron model weights.';

export function ingestLearningCandidate(
  state: CognitiveStateSnapshot,
  input: LearningIngestInput,
): LearningIngestOutcome {
  if (!state.settings.continuousLearningEnabled) {
    return { ok: false, blockedReason: 'Continuous learning is disabled in Settings.', action: 'skipped' };
  }

  const content = input.content.trim().slice(0, 600);
  if (content.length < 6) {
    return { ok: false, blockedReason: 'Candidate is too short to learn reliably.', action: 'skipped' };
  }

  // Strictly refuse secrets / PII / credentials
  const scan = scanForForbiddenSecrets(content);
  if (scan.blocked) {
    return {
      ok: false,
      blockedReason: `Blocked sensitive data from learning store (${scan.reasons.join(', ')}).`,
      action: 'skipped',
    };
  }

  const nowIso = new Date().toISOString();
  const baseConfidence = clamp01(
    input.confidence ??
      (input.source === 'user_correction'
        ? 0.88
        : input.source === 'explicit_feedback'
          ? 0.82
          : input.verified
            ? 0.8
            : 0.55),
  );
  // Never treat unverified external/conversational claims as high-certainty established fact
  const safeConfidence =
    input.type === 'knowledge' && !input.verified && input.source !== 'user_correction'
      ? Math.min(0.62, baseConfidence)
      : baseConfidence;

  // Stage 5: Compare against existing active records
  for (const existing of state.learningRecords) {
    const overlap = tokenOverlap(existing.content, content);
    // Exact or near-duplicate reinforcement
    if (
      existing.type === input.type &&
      (existing.content.toLowerCase() === content.toLowerCase() || overlap >= 0.82)
    ) {
      if (!detectContradiction(existing.content, content)) {
        existing.evidenceCount += 1;
        existing.confidence = Number(Math.min(0.98, Math.max(existing.confidence, safeConfidence) + 0.04).toFixed(3));
        existing.stage = 'confidence_updated';
        if (input.verified || input.source === 'user_correction') {
          existing.verified = true;
          existing.active = true;
        }
        if (input.linkedMemoryId) existing.linkedMemoryId = input.linkedMemoryId;
        existing.updatedAt = nowIso;
        return { ok: true, action: 'reinforced', record: existing };
      }
    }

    // Stage 6: Contradiction check (never silently overwrite established knowledge)
    if (existing.type === input.type && existing.active && detectContradiction(existing.content, content)) {
      const autoSupersede = input.source === 'user_correction' && input.approvedByUser === true;
      const record: LearningRecord = {
        id: makeId('lrn'),
        type: input.type,
        stage: autoSupersede ? 'stored' : 'contradiction_flagged',
        content,
        source: input.source,
        evidenceCount: 1,
        confidence: autoSupersede ? safeConfidence : Math.min(0.55, safeConfidence),
        verified: autoSupersede ? true : Boolean(input.verified),
        contradictionWithId: existing.id,
        contradictionNote: `Conflicts with existing ${existing.type} record: "${existing.content.slice(0, 120)}"`,
        retrievalHits: 0,
        active: autoSupersede,
        approvedByUser: Boolean(input.approvedByUser),
        linkedMemoryId: input.linkedMemoryId ?? null,
        tags: Array.from(new Set([...(input.tags ?? []), ...tokenize(content).slice(0, 4)])),
        createdAt: nowIso,
        updatedAt: nowIso,
        lastEvaluatedAt: null,
      };
      if (autoSupersede) {
        existing.active = false;
        existing.contradictionNote = `Superseded by user correction ${record.id}`;
        existing.updatedAt = nowIso;
      }
      state.learningRecords.unshift(record);
      return {
        ok: true,
        action: 'contradiction_flagged',
        record,
        contradictionWith: existing,
      };
    }
  }

  // Stages 7-9: Store new validated learning record
  const isVerified =
    Boolean(input.verified) ||
    input.source === 'user_correction' ||
    input.source === 'explicit_feedback' ||
    Boolean(input.approvedByUser);

  const record: LearningRecord = {
    id: makeId('lrn'),
    type: input.type,
    stage: isVerified ? 'stored' : 'validated',
    content,
    source: input.source,
    evidenceCount: 1,
    confidence: Number(safeConfidence.toFixed(3)),
    verified: isVerified,
    contradictionWithId: null,
    contradictionNote: null,
    retrievalHits: 0,
    active: input.type === 'knowledge' ? isVerified : true,
    approvedByUser: Boolean(input.approvedByUser || input.source === 'user_correction'),
    linkedMemoryId: input.linkedMemoryId ?? null,
    tags: Array.from(new Set([...(input.tags ?? []), ...tokenize(content).slice(0, 5)])),
    createdAt: nowIso,
    updatedAt: nowIso,
    lastEvaluatedAt: null,
  };

  state.learningRecords.unshift(record);

  // Safe behavioral preference sync for conciseness preference
  if (input.type === 'preference' && isVerified && state.settings.autonomousSafeImprovements) {
    if (/\b(concise|short|brief|to the point|bullet)\b/i.test(content)) {
      state.behavioralPolicies.preferredConciseness = 'concise';
    } else if (/\b(detailed|thorough|in[- ]depth|comprehensive)\b/i.test(content)) {
      state.behavioralPolicies.preferredConciseness = 'detailed';
    }
  }

  return { ok: true, action: 'created', record };
}

/**
 * Deterministic lightweight detector for user corrections & explicit preferences.
 * Runs locally in < 1 ms with zero LLM API calls.
 */
export function detectLearningSignalFromMessage(message: string): LearningIngestInput | null {
  const raw = message.trim();
  if (raw.length < 8 || raw.length > 500) return null;

  // Explicit correction
  if (
    /^(?:no[, ]+|actually[, ]+|correction[: ]+|that'?s wrong|you misunderstood|i meant|stop saying|please don'?t say|don'?t assume)/i.test(
      raw,
    )
  ) {
    return {
      type: 'error',
      content: raw,
      source: 'user_correction',
      confidence: 0.88,
      verified: true,
      approvedByUser: true,
      tags: ['correction'],
    };
  }

  // Communication / formatting preference
  if (
    /\b(i prefer|always (?:give|keep|use|answer|reply|respond)|from now on|keep (?:answers|replies|responses) (?:short|concise|brief|detailed)|explain like|don'?t use)\b/i.test(
      raw,
    )
  ) {
    return {
      type: 'preference',
      content: raw,
      source: 'explicit_feedback',
      confidence: 0.84,
      verified: true,
      approvedByUser: true,
      tags: ['preference', 'style'],
    };
  }

  // Successful workflow / procedural note
  if (/\b(this approach worked|that fixed it|good workflow|remember this step|best way to)\b/i.test(raw)) {
    return {
      type: 'procedural',
      content: raw,
      source: 'task_outcome',
      confidence: 0.72,
      verified: true,
      tags: ['workflow'],
    };
  }

  return null;
}

/**
 * Retrieves top relevant active learning records for a query (Stage 9: retrieval testing + hit tracking).
 */
export function retrieveRelevantLearning(
  state: CognitiveStateSnapshot,
  query: string,
  limit = 4,
): LearningRecord[] {
  const boostTags = new Set(state.behavioralPolicies.memoryBoostTags.map((t) => t.toLowerCase()));
  const scored = state.learningRecords
    .filter((r) => r.active && !r.contradictionWithId)
    .map((r) => {
      const overlap = tokenOverlap(query, `${r.content} ${r.tags.join(' ')}`);
      const tagBoost = r.tags.some((t) => boostTags.has(t.toLowerCase())) ? 0.12 : 0;
      const typeBoost = r.type === 'preference' || r.type === 'error' ? 0.14 : 0.05;
      const score = overlap * 0.65 + r.confidence * 0.25 + tagBoost + typeBoost;
      return { r, score, overlap };
    })
    .filter((x) => x.overlap > 0 || x.r.type === 'preference' || x.r.type === 'error')
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const nowIso = new Date().toISOString();
  for (const x of scored) {
    x.r.retrievalHits += 1;
    if (x.r.stage === 'stored' || x.r.stage === 'confidence_updated') {
      x.r.stage = 'retrieval_tested';
    }
    x.r.lastEvaluatedAt = nowIso;
  }
  return scored.map((x) => x.r);
}
