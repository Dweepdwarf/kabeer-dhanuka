/**
 * VISION Education Mode — Auto-Switch & Exit Intent Router.
 *
 * Avoids brittle single-keyword switching:
 *  - High-confidence phrases ("teach me psychology", "I wanna learn economics",
 *    "explain this to me from the start", "mujhe sociology padhao", exam prep,
 *    or attached academic doc + teaching phrase) => enter_education
 *  - Quick factual questions ("explain what a for loop is") => borderline_quick_explain
 *    so normal chat answers immediately and appends a quiet 1-line offer to turn it into a lesson.
 *  - Exit phrases ("stop", "pause the lesson", "back to normal") => exit_education
 *  - Unrelated normal commands => normal (leaves general conversation mode untouched!)
 */

import type { EducationIntentResult } from '../../types/education.ts';
import { inferDefaultStyleForSubject } from './teacherPrompt.ts';

const EXIT_PATTERNS: RegExp[] = [
  /^\s*(?:stop|pause|exit|quit|end)\s+(?:the\s+)?(?:lesson|teaching|class|study|education|mode)\s*[.!?]*$/i,
  /\b(?:pause the lesson|stop teaching|back to normal|exit education|leave education mode|switch back to normal|normal chat mode|general mode)\b/i,
  /^\s*(?:bas karo|padhai roko|normal mode pe jao|ruk jao)\s*[.!?]*$/i,
];

const CONTINUE_PATTERNS: RegExp[] = [
  /\b(?:continue|resume|pick up)\s+(?:my\s+)?(?:lesson|lessons|course|study|studying|class|learning)\b/i,
  /\bwhere\s+(?:we|i)\s+left\s+off\b/i,
  /\b(?:next lesson|aage padhao|lesson continue karo)\b/i,
];

const STRONG_TEACH_PATTERNS: RegExp[] = [
  /\b(?:teach|tutor|coach)\s+me(?:\s+(?:about|how|on|this|these|everything))?\s+(.+)/i,
  /\bi\s+(?:(?:want|would\s+like|need)\s+to|wanna(?:\s+to)?)\s+(?:learn|study|master|understand)\s+(.+)/i,
  /\b(?:explain|walk\s+me\s+through)\s+(.+?)\s+(?:from\s+the\s+start|from\s+scratch|step\s+by\s+step|in\s+depth|like\s+(?:a\s+teacher|i'?m\s+a\s+beginner))\b/i,
  /\bi\s+(?:don'?t|do\s+not|can'?t)\s+understand\s+(.+)/i,
  /\bprepare\s+me\s+for\s+(?:my\s+)?(.+?)(?:\s+exam|\s+test|\s+viva|\s+midterm|\s+final)?$/i,
  /\b(?:build|create|make)\s+(?:me\s+)?a\s+(?:study\s+plan|learning\s+path|course|syllabus)\s+(?:for|on)\s+(.+)/i,
  /\b(?:study|revise|learn)\s+(?:these|this|my)\s+(?:notes|pdf|slides|document|doc|chapter|syllabus|paper)/i,
  /\b(?:mujhe|mujhko)\s+(.+?)\s+(?:sikhao|sikhna\s+hai|padhao|padhna\s+hai|samjhao\s+shuru\s+se)\b/i,
  /\b(?:take\s+a\s+)?(?:quiz|viva|test)\s+(?:me\s+)?on\s+(.+)/i,
];

const TEACH_WITH_DOC_PATTERNS: RegExp[] = [
  /\b(?:teach|walk|guide|explain|study|revise|quiz|test|prep|prepare)\b/i,
  /\b(?:sikhao|padhao|samjhao)\b/i,
];

const QUICK_EXPLAIN_PATTERNS: RegExp[] = [
  /^\s*(?:explain|define|describe|what\s+is|what\s+are)\s+(?:a\s+|an\s+|the\s+)?(.{2,65})\s*\??$/i,
];

function cleanTopic(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^(?:about|on|the|a|an|my|this|these|everything\s+about)\s+/i, '')
    .replace(/\b(?:from\s+the\s+start|from\s+scratch|please|bro|jarvis|vision|slowly|properly|completely|in\s+detail|step\s+by\s+step)\b/gi, '')
    .replace(/[?.!,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return null;
  return cleaned.slice(0, 80);
}

/**
 * Deterministic fast intent classifier used by BOTH text chat and voice input.
 * Respects `inEducationMode` so short "stop" / "pause" exits cleanly without
 * breaking normal chat commands.
 */
export function classifyEducationIntent(
  input: string,
  options?: {
    hasAttachedAcademicDoc?: boolean;
    inEducationMode?: boolean;
    autoSwitchEnabled?: boolean;
  },
): EducationIntentResult {
  const text = (input || '').trim();
  const hasDoc = Boolean(options?.hasAttachedAcademicDoc);
  const inEdu = Boolean(options?.inEducationMode);
  const autoSwitch = options?.autoSwitchEnabled !== false;

  if (!text) {
    return {
      intent: 'normal',
      confidence: 0,
      detectedTopic: null,
      suggestedStyle: 'professor',
      reason: 'Empty input',
      hasAcademicDocCue: hasDoc,
    };
  }

  // Exit phrases work whenever inside Education Mode (or explicit exit phrasing)
  if (inEdu && /^\s*(?:stop|pause|exit|end|back|leave)\s*[.!?]*$/i.test(text)) {
    return {
      intent: 'exit_education',
      confidence: 0.92,
      detectedTopic: null,
      suggestedStyle: 'professor',
      reason: 'Direct pause/stop command inside Education Mode',
      hasAcademicDocCue: hasDoc,
    };
  }
  for (const re of EXIT_PATTERNS) {
    if (re.test(text)) {
      return {
        intent: 'exit_education',
        confidence: 0.95,
        detectedTopic: null,
        suggestedStyle: 'professor',
        reason: 'Explicit request to pause or exit Education Mode',
        hasAcademicDocCue: hasDoc,
      };
    }
  }

  // If auto-switch is explicitly disabled and we are NOT already in Education Mode,
  // never auto-switch — keep general conversation untouched.
  if (!autoSwitch && !inEdu) {
    return {
      intent: 'normal',
      confidence: 0,
      detectedTopic: null,
      suggestedStyle: 'professor',
      reason: 'Auto-switch is disabled in Education settings',
      hasAcademicDocCue: hasDoc,
    };
  }

  // Continue / resume lessons
  for (const re of CONTINUE_PATTERNS) {
    if (re.test(text)) {
      return {
        intent: 'continue_lesson',
        confidence: 0.93,
        detectedTopic: null,
        suggestedStyle: 'professor',
        reason: 'Explicit request to continue previous lessons',
        hasAcademicDocCue: hasDoc,
      };
    }
  }

  // Uploaded academic document + explicit learning phrasing
  if (hasDoc && TEACH_WITH_DOC_PATTERNS.some((re) => re.test(text))) {
    const topicMatch = text.match(/(?:about|on|of)\s+(.+)/i);
    const topic = cleanTopic(topicMatch?.[1]) || 'Uploaded Study Material';
    return {
      intent: 'enter_education',
      confidence: 0.94,
      detectedTopic: topic,
      suggestedStyle: inferDefaultStyleForSubject(`${topic} ${text}`),
      reason: 'Academic document attached with learning request',
      hasAcademicDocCue: true,
    };
  }

  // Strong explicit learning phrases (English + Hinglish)
  for (const re of STRONG_TEACH_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const topic = cleanTopic(m[1]) || (hasDoc ? 'Uploaded Notes' : null);
      // Guard against non-learning phrases like "teach me how to open chrome" (OS command)
      if (topic && /^(?:open|close|delete|click|restart|shutdown)\s+/i.test(topic)) {
        continue;
      }
      return {
        intent: 'enter_education',
        confidence: 0.9,
        detectedTopic: topic,
        suggestedStyle: inferDefaultStyleForSubject(`${topic ?? ''} ${text}`),
        reason: 'Explicit learning / tutoring intent detected',
        hasAcademicDocCue: hasDoc,
      };
    }
  }

  // Anti-false-positive: quick definitions like "explain what a for loop is"
  if (!inEdu) {
    for (const re of QUICK_EXPLAIN_PATTERNS) {
      const m = text.match(re);
      if (m) {
        const candidate = cleanTopic(m[1]);
        if (candidate && candidate.split(' ').length <= 8) {
          return {
            intent: 'borderline_quick_explain',
            confidence: 0.62,
            detectedTopic: candidate,
            suggestedStyle: inferDefaultStyleForSubject(candidate),
            reason: 'Quick factual explanation — answer normally and offer a lesson',
            hasAcademicDocCue: hasDoc,
          };
        }
      }
    }
  }

  return {
    intent: 'normal',
    confidence: 0.1,
    detectedTopic: null,
    suggestedStyle: 'professor',
    reason: 'General conversation turn',
    hasAcademicDocCue: hasDoc,
  };
}
