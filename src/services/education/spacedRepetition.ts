/**
 * VISION Education Mode — Deterministic Spaced Repetition Scheduler.
 *
 * Adapts SM-2 intervals using:
 *  - review quality (0 = forgot, 1 = hard/wrong, 2 = partial, 3 = good, 4 = easy)
 *  - error history (lapseCount)
 *  - topic importance (1 = low, 2 = core, 3 = exam-high-yield)
 *  - proximity to target exam date (compresses intervals before exam!)
 */

import type { RevisionCard, RevisionFrequency } from '../../types/education.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const FREQ_MULTIPLIER: Record<RevisionFrequency, number> = {
  light: 1.25,
  balanced: 1.0,
  intensive: 0.72,
  exam_sprint: 0.45,
};

export interface ReviewUpdateResult {
  card: RevisionCard;
  nextDueInDays: number;
  summary: string;
}

export function scheduleNextRevision(
  card: RevisionCard,
  quality: 0 | 1 | 2 | 3 | 4,
  options?: {
    frequency?: RevisionFrequency;
    examDate?: string | null;
    now?: Date;
  },
): ReviewUpdateResult {
  const now = options?.now ?? new Date();
  const freqMult = FREQ_MULTIPLIER[options?.frequency ?? 'balanced'] ?? 1.0;

  let { easeFactor, intervalDays, repetitions, lapseCount } = card;
  let status = card.status;

  if (quality <= 1) {
    // Forgot / wrong: reset repetitions, record lapse, schedule soon.
    repetitions = 0;
    lapseCount += 1;
    intervalDays = quality === 0 ? 0.5 : 1;
    easeFactor = Math.max(1.3, Number((easeFactor - 0.2).toFixed(2)));
    status = 'needs_revision';
  } else if (quality === 2) {
    // Partial recall: modest growth, keep flagged for reinforcement.
    repetitions = Math.max(1, repetitions);
    intervalDays = Math.max(1, Math.round(Math.max(1, intervalDays) * 1.15));
    easeFactor = Math.max(1.3, Number((easeFactor - 0.08).toFixed(2)));
    status = 'in_progress';
  } else {
    // Good (3) or Easy (4)
    repetitions += 1;
    if (repetitions === 1) intervalDays = quality === 4 ? 2 : 1;
    else if (repetitions === 2) intervalDays = quality === 4 ? 6 : 4;
    else {
      const base = Math.max(2, intervalDays) * easeFactor * (quality === 4 ? 1.25 : 1.0);
      intervalDays = Math.round(base);
    }
    easeFactor = Math.min(2.8, Number((easeFactor + (quality === 4 ? 0.14 : 0.04)).toFixed(2)));
    status = repetitions >= 2 && lapseCount <= 1 ? 'understood' : 'in_progress';
  }

  // Importance weighting: critical topics return sooner.
  const importanceFactor = card.importance === 3 ? 0.78 : card.importance === 1 ? 1.18 : 1.0;
  let adjustedDays = Math.max(0.5, intervalDays * freqMult * importanceFactor);

  // Error penalty: cards with repeated errors are capped shorter until stabilized.
  if (lapseCount >= 2 && quality < 4) {
    adjustedDays = Math.min(adjustedDays, 4);
  }

  // Exam proximity compression: ensure at least one final review lands before exam.
  if (options?.examDate) {
    const examMs = Date.parse(options.examDate);
    if (Number.isFinite(examMs)) {
      const daysUntilExam = (examMs - now.getTime()) / DAY_MS;
      if (daysUntilExam > 0.5) {
        const cap = Math.max(0.5, Math.min(daysUntilExam * 0.45, adjustedDays));
        adjustedDays = Math.min(adjustedDays, cap);
      }
    }
  }

  const roundedDays = adjustedDays < 1 ? 0.5 : Math.max(1, Math.round(adjustedDays));
  const dueAt = new Date(now.getTime() + roundedDays * DAY_MS).toISOString();

  const updated: RevisionCard = {
    ...card,
    easeFactor,
    intervalDays: roundedDays,
    repetitions,
    lapseCount,
    status,
    lastQuality: quality,
    lastReviewedAt: now.toISOString(),
    dueAt,
  };

  const label = roundedDays < 1 ? '12 hours' : `${roundedDays} day${roundedDays === 1 ? '' : 's'}`;
  return {
    card: updated,
    nextDueInDays: roundedDays,
    summary: `Next review in ${label} (${status.replace('_', ' ')}).`,
  };
}

export function isRevisionDue(card: RevisionCard, now = new Date()): boolean {
  const dueMs = Date.parse(card.dueAt);
  if (!Number.isFinite(dueMs)) return true;
  return dueMs <= now.getTime() + 1000;
}

export function createRevisionCard(params: {
  id: string;
  subjectId: string | null;
  subjectTitle: string;
  concept: string;
  prompt: string;
  answer: string;
  sourceRef?: string;
  importance?: 1 | 2 | 3;
  dueNow?: boolean;
}): RevisionCard {
  const now = new Date();
  const dueAt = params.dueNow
    ? now.toISOString()
    : new Date(now.getTime() + DAY_MS).toISOString();
  return {
    id: params.id,
    subjectId: params.subjectId,
    subjectTitle: params.subjectTitle,
    concept: params.concept,
    prompt: params.prompt,
    answer: params.answer,
    sourceRef: params.sourceRef || 'Lesson notes',
    status: 'in_progress',
    importance: params.importance ?? 2,
    repetitions: 0,
    intervalDays: 1,
    easeFactor: 2.3,
    lapseCount: 0,
    lastQuality: null,
    lastReviewedAt: null,
    dueAt,
    createdAt: now.toISOString(),
  };
}
