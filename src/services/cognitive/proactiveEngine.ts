/**
 * VISION — Proactive Intelligence Engine.
 *
 * Identifies genuinely useful next steps from real internal state (unfinished tasks,
 * unresolved errors, active goals, interrupted learning sessions) without polling
 * expensive LLM APIs and while strictly respecting quiet hours, standby, privacy,
 * notification caps, and user activity level.
 */

import crypto from 'node:crypto';
import type {
  CognitiveSettings,
  CognitiveStateSnapshot,
  ProactiveSuggestion,
} from '../../types/cognitive.ts';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export function isWithinQuietHours(settings: CognitiveSettings, now = new Date()): boolean {
  if (!settings.quietHoursEnabled) return false;
  const parseMinutes = (hhmm: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const start = parseMinutes(settings.quietHoursStart);
  const end = parseMinutes(settings.quietHoursEnd);
  if (start === null || end === null || start === end) return false;

  const cur = now.getHours() * 60 + now.getMinutes();
  if (start < end) {
    return cur >= start && cur < end;
  }
  // Overnight window (e.g. 23:00 -> 07:00)
  return cur >= start || cur < end;
}

export function canEmitProactiveSuggestion(
  state: CognitiveStateSnapshot,
  now = new Date(),
): { allowed: boolean; reason?: string } {
  if (state.settings.proactiveLevel === 'passive') {
    return { allowed: false, reason: 'Proactive assistance is set to Passive.' };
  }
  if (state.situational.inStandby && state.settings.standbyStrictPrivacy) {
    return { allowed: false, reason: 'Standby privacy mode suppresses proactive suggestions.' };
  }
  if (isWithinQuietHours(state.settings, now)) {
    return { allowed: false, reason: 'Quiet hours are active.' };
  }
  const oneHourAgo = now.getTime() - 60 * 60 * 1000;
  const recentCount = state.proactiveSentTimestamps.filter((ts) => (Date.parse(ts) || 0) >= oneHourAgo).length;
  const cap = Math.max(0, Math.min(20, state.settings.maxProactivePerHour));
  if (recentCount >= cap) {
    return { allowed: false, reason: `Hourly proactive limit reached (${recentCount}/${cap}).` };
  }
  return { allowed: true };
}

export interface ProactiveContextSignals {
  unfinishedLessonTitle?: string | null;
  lastError?: string | null;
  privateMode?: boolean;
  now?: Date;
}

/**
 * Generates at most ONE useful proactive suggestion from real internal state.
 * Never performs background LLM calls or pretends work was done in the background.
 */
export function evaluateProactiveOpportunities(
  state: CognitiveStateSnapshot,
  signals: ProactiveContextSignals = {},
): ProactiveSuggestion | null {
  const now = signals.now ?? new Date();
  if (signals.privateMode) return null;

  const gate = canEmitProactiveSuggestion(state, now);
  if (!gate.allowed) return null;

  const pushIfNew = (
    kind: ProactiveSuggestion['kind'],
    title: string,
    detail: string,
    priority: number,
    actionHint?: string,
  ): ProactiveSuggestion | null => {
    const exists = state.proactiveSuggestions.some(
      (s) => !s.dismissed && s.kind === kind && s.title.toLowerCase() === title.toLowerCase(),
    );
    if (exists) return null;
    const item: ProactiveSuggestion = {
      id: makeId('pro'),
      createdAt: now.toISOString(),
      kind,
      title: title.slice(0, 120),
      detail: detail.slice(0, 260),
      priority,
      dismissed: false,
      actionHint,
    };
    state.proactiveSuggestions.unshift(item);
    state.proactiveSentTimestamps.push(item.createdAt);
    return item;
  };

  // 1. Unresolved errors (highest practical value)
  const openIssue = state.unresolvedIssues.find((i) => !i.resolved);
  if (openIssue && (state.settings.proactiveLevel === 'context_aware' || state.settings.proactiveLevel === 'proactive' || state.settings.proactiveLevel === 'autonomous_assist')) {
    const added = pushIfNew(
      'unresolved_error',
      'Unresolved issue from earlier turn',
      openIssue.summary,
      0.85,
      'Retry or inspect the error in Activity.',
    );
    if (added) return added;
  }

  // Only proactive / autonomous_assist suggest unsolicited goal or lesson resumes
  if (state.settings.proactiveLevel === 'context_aware') {
    return null;
  }

  // 2. Unfinished learning lesson (real Education state)
  if (signals.unfinishedLessonTitle) {
    const added = pushIfNew(
      'resume_lesson',
      `Continue learning: ${signals.unfinishedLessonTitle}`,
      'You have an active lesson in progress inside Chat → Learning Mode.',
      0.7,
      'Open Chat → Learning Mode to pick up where you left off.',
    );
    if (added) return added;
  }

  // 3. Stalled active goal
  const activeGoal = state.goals.find((g) => g.status === 'active' && g.progress < 100);
  if (activeGoal) {
    const added = pushIfNew(
      'goal_nudge',
      `Next step for goal: ${activeGoal.title}`,
      activeGoal.nextStep || `Currently at ${activeGoal.progress}% completion.`,
      activeGoal.priority === 'high' ? 0.78 : 0.62,
      'Review goal progress in Activity → Cognitive Dashboard.',
    );
    if (added) return added;
  }

  return null;
}
