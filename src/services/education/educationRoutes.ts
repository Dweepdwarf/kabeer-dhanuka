/**
 * VISION Education Mode — Express API Routes (`/api/v2/education/*`).
 *
 * Strictly reuses VISION's existing:
 *  - `callVisionUnifiedModel` (NVIDIA Direct primary → OpenRouter secondary failover)
 *  - 23 specialist brains (`teaching` / `research` / `reasoning`)
 *  - `localEmbeddings.ts` via `documentProcessor.ts`
 *  - `tesseract.js` OCR via `documentProcessor.ts`
 *  - `hologramModels.ts` preset matching for 3D visual suggestions
 *  - `googleClient.ts` for authorized Google Calendar sync
 */

import express from 'express';
import crypto from 'node:crypto';
import type {
  AcademicLevel,
  AssessmentEvaluation,
  AssessmentQuestion,
  AssessmentRecord,
  CourseUnit,
  DeepResearchReport,
  DocumentCollection,
  EducationCitation,
  EducationDocument,
  EducationSettings,
  ExamCountdown,
  LearningSubject,
  LessonMessage,
  MasteryStatus,
  QuestionFormat,
  QuestionMarks,
  StudyPlanItem,
  TeachingAction,
  TeachingStyle,
} from '../../types/education.ts';
import {
  analyzeDocumentCollection,
  detectSupportedDocType,
  MAX_UPLOAD_BYTES,
  processUploadedDocument,
  retrieveRelevantChunks,
  sanitizeUploadFilename,
} from './documentProcessor.ts';
import { classifyEducationIntent } from './educationIntent.ts';
import {
  loadEducationChunks,
  loadEducationState,
  saveEducationChunks,
  saveEducationState,
} from './educationStore.ts';
import { createRevisionCard, isRevisionDue, scheduleNextRevision } from './spacedRepetition.ts';
import { buildEducationSystemPrompt, inferDefaultStyleForSubject } from './teacherPrompt.ts';
import { searchAcademicAndWebSources, shouldAutoRunWebResearch } from './webResearch.ts';
import { createCalendarEventConfirmed, listCalendarEvents } from '../phase5/googleClient.ts';
import { HOLOGRAM_PRESETS, matchHologramPreset } from '../spatial/hologramModels.ts';

export interface EducationRouteDeps {
  getScopeFromReq: (req: express.Request) => string;
  resolveOpenRouterKey: (req: express.Request) => string;
  resolveNvidiaKey: (req: express.Request) => string;
  callUnifiedModel: (params: {
    brainId: string;
    brainName: string;
    task: string;
    systemPrompt: string;
    message: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    apiKey: string;
    nvidiaApiKey: string;
    temperature: number;
    stream: boolean;
    priority: 'high' | 'normal' | 'background';
    useCache?: boolean;
    enableTools?: boolean;
    userId?: string;
    ttftTimeoutMs?: number;
    requestTimeoutMs?: number;
    maxRetries?: number;
    preferredProvider?: 'nvidia' | 'openrouter';
    allowFailover?: boolean;
    onToken?: (delta: string) => void;
    onFailover?: (ev: unknown) => void;
  }) => Promise<{
    content: string;
    model: string;
    provider?: 'nvidia' | 'openrouter';
    fallbackUsed?: boolean;
    failoverFrom?: string | null;
  }>;
  redactError: (raw: string) => string;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function extractJsonObject<T>(raw: string): T | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function suggestVisualForText(text: string): { preset: string; label: string } | null {
  const matched = matchHologramPreset(text);
  if (!matched) return null;
  const info = HOLOGRAM_PRESETS.find((p) => p.id === matched);
  if (!info) return null;
  return { preset: info.id, label: info.label };
}

function inferNextAction(userMessage: string, subject: LearningSubject): TeachingAction {
  const lower = userMessage.toLowerCase();
  if (/\b(?:example|instance|show me how|worked problem|demonstrate|analogy)\b/.test(lower)) {
    return 'example';
  }
  if (/\b(?:wait|hold on|btw|by the way|side question|quick question|what does .* mean|i forgot|prerequisite|why is)\b/.test(lower)) {
    return 'explain_prerequisite';
  }
  if (/\b(?:revise|review|recap|remind me|forgot|weak)\b/.test(lower)) {
    return 'revise';
  }
  if (/\b(?:next|move on|continue|got it|makes sense|i understand|understood|advance)\b/.test(lower)) {
    return 'advance';
  }
  if (subject.controller.lastCheckQuestion && userMessage.length > 3) {
    return 'check';
  }
  return 'teach';
}

function createEmptySubject(params: {
  title: string;
  discipline?: string;
  goal?: string;
  teachingStyle?: TeachingStyle;
  academicLevel?: AcademicLevel;
  examDate?: string | null;
  documentIds?: string[];
}): LearningSubject {
  const now = new Date().toISOString();
  const title = params.title.trim().slice(0, 120) || 'New Subject';
  return {
    id: makeId('subj'),
    title,
    discipline: (params.discipline || title).trim().slice(0, 80),
    goal: (params.goal || `Build genuine university-level mastery of ${title}.`).trim().slice(0, 300),
    teachingStyle: params.teachingStyle ?? inferDefaultStyleForSubject(`${title} ${params.goal || ''}`),
    academicLevel: params.academicLevel ?? 'undergraduate',
    examDate: params.examDate ?? null,
    units: [],
    controller: {
      currentUnitId: null,
      currentLessonId: null,
      currentConcept: title,
      pendingDetourReturn: null,
      nextAction: 'teach',
      consecutiveCorrect: 0,
      consecutiveMisses: 0,
      understandingChecksAsked: 0,
      lastCheckQuestion: null,
      lastAnswerSummary: null,
      pausedAtIso: null,
    },
    messages: [],
    weakConcepts: [],
    mistakes: [],
    documentIds: params.documentIds ?? [],
    collectionId: null,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  };
}

export function mountEducationRoutes(app: express.Express, deps: EducationRouteDeps): void {
  const router = app;

  // ── 1. State & Settings ────────────────────────────────────────────────────
  router.get('/api/v2/education/state', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const dueCount = state.revisionCards.filter((c) => isRevisionDue(c)).length;
    res.json({ ok: true, state, dueCount });
  });

  router.put('/api/v2/education/settings', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<EducationSettings>;
    const allowedStyles = new Set<TeachingStyle>([
      'professor', 'tutor', 'socratic', 'beginner', 'exam_coach',
      'critical_thinking', 'visual', 'conversational', 'research_supervisor',
    ]);
    const allowedDepths = new Set(['concise', 'balanced', 'thorough', 'rigorous']);
    const allowedLevels = new Set(['school', 'undergraduate', 'postgraduate', 'research', 'self_learner']);
    const allowedSourcePrefs = new Set(['docs_first', 'balanced', 'research_heavy']);
    const allowedCitations = new Set(['APA', 'MLA', 'Chicago', 'Harvard', 'InlinePage']);
    const allowedDiff = new Set(['foundational', 'standard', 'university', 'exam_hard']);
    const allowedFreq = new Set(['light', 'balanced', 'intensive', 'exam_sprint']);

    const next: EducationSettings = { ...state.settings };
    if (typeof body.autoTeaching === 'boolean') next.autoTeaching = body.autoTeaching;
    if (typeof body.autoSwitch === 'boolean') next.autoSwitch = body.autoSwitch;
    if (body.defaultStyle && allowedStyles.has(body.defaultStyle)) next.defaultStyle = body.defaultStyle;
    if (body.depth && allowedDepths.has(body.depth)) next.depth = body.depth;
    if (body.academicLevel && allowedLevels.has(body.academicLevel)) next.academicLevel = body.academicLevel;
    if (typeof body.language === 'string' && body.language.trim()) next.language = body.language.trim().slice(0, 40);
    if (body.sourcePreference && allowedSourcePrefs.has(body.sourcePreference)) next.sourcePreference = body.sourcePreference;
    if (body.citationFormat && allowedCitations.has(body.citationFormat)) next.citationFormat = body.citationFormat;
    if (body.assessmentDifficulty && allowedDiff.has(body.assessmentDifficulty)) next.assessmentDifficulty = body.assessmentDifficulty;
    if (body.revisionFrequency && allowedFreq.has(body.revisionFrequency)) next.revisionFrequency = body.revisionFrequency;
    if (typeof body.voiceEnabled === 'boolean') next.voiceEnabled = body.voiceEnabled;
    if (typeof body.voiceSpeed === 'number' && Number.isFinite(body.voiceSpeed)) {
      next.voiceSpeed = Math.max(0.7, Math.min(1.4, Number(body.voiceSpeed.toFixed(2))));
    }
    if (typeof body.visualsEnabled === 'boolean') next.visualsEnabled = body.visualsEnabled;
    if (typeof body.autoWebResearch === 'boolean') next.autoWebResearch = body.autoWebResearch;
    next.updatedAt = new Date().toISOString();

    state.settings = next;
    saveEducationState(scope, state);
    res.json({ ok: true, settings: next });
  });

  // ── 2. Intent Classification ───────────────────────────────────────────────
  router.post('/api/v2/education/intent', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text : '';
    const result = classifyEducationIntent(text, {
      hasAttachedAcademicDoc: body.hasAttachedAcademicDoc === true,
      inEducationMode: body.inEducationMode === true,
      autoSwitchEnabled: state.settings.autoSwitch,
    });
    res.json({ ok: true, ...result });
  });

  // ── 3. Subjects & Course Pathways ──────────────────────────────────────────
  router.post('/api/v2/education/subjects', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({ ok: false, error: 'Subject title is required.' });
      return;
    }
    const subject = createEmptySubject({
      title,
      discipline: typeof body.discipline === 'string' ? body.discipline : undefined,
      goal: typeof body.goal === 'string' ? body.goal : undefined,
      teachingStyle: typeof body.teachingStyle === 'string' ? (body.teachingStyle as TeachingStyle) : state.settings.defaultStyle,
      academicLevel: typeof body.academicLevel === 'string' ? (body.academicLevel as AcademicLevel) : state.settings.academicLevel,
      examDate: typeof body.examDate === 'string' && body.examDate.trim() ? body.examDate.trim() : null,
      documentIds: Array.isArray(body.documentIds) ? body.documentIds.filter((x): x is string => typeof x === 'string') : [],
    });
    state.subjects.unshift(subject);
    state.activeSubjectId = subject.id;
    saveEducationState(scope, state);
    res.json({ ok: true, subject });
  });

  router.patch('/api/v2/education/subjects/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const subject = state.subjects.find((s) => s.id === req.params.id);
    if (!subject) {
      res.status(404).json({ ok: false, error: 'Subject not found.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.title === 'string' && body.title.trim()) subject.title = body.title.trim().slice(0, 120);
    if (typeof body.goal === 'string') subject.goal = body.goal.trim().slice(0, 300);
    if (typeof body.teachingStyle === 'string') subject.teachingStyle = body.teachingStyle as TeachingStyle;
    if (typeof body.academicLevel === 'string') subject.academicLevel = body.academicLevel as AcademicLevel;
    if (body.examDate === null || typeof body.examDate === 'string') subject.examDate = body.examDate;
    if (Array.isArray(body.weakConcepts)) {
      subject.weakConcepts = body.weakConcepts.filter((x): x is string => typeof x === 'string').slice(0, 40);
    }
    if (Array.isArray(body.documentIds)) {
      subject.documentIds = body.documentIds.filter((x): x is string => typeof x === 'string');
    }
    if (body.pauseLesson === true) {
      subject.controller.pausedAtIso = new Date().toISOString();
    }
    if (body.setActive === true) {
      state.activeSubjectId = subject.id;
    }
    // Lesson mastery update
    if (typeof body.lessonId === 'string' && typeof body.lessonStatus === 'string') {
      const status = body.lessonStatus as MasteryStatus;
      for (const unit of subject.units) {
        const lesson = unit.lessons.find((l) => l.id === body.lessonId);
        if (lesson) {
          lesson.status = status;
          lesson.lastStudiedAt = new Date().toISOString();
          if (status === 'understood') lesson.completedAt = new Date().toISOString();
          subject.controller.currentUnitId = unit.id;
          subject.controller.currentLessonId = lesson.id;
          subject.controller.currentConcept = lesson.title;
        }
      }
    }
    subject.updatedAt = new Date().toISOString();
    subject.lastAccessedAt = new Date().toISOString();
    saveEducationState(scope, state);
    res.json({ ok: true, subject });
  });

  router.delete('/api/v2/education/subjects/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const before = state.subjects.length;
    state.subjects = state.subjects.filter((s) => s.id !== req.params.id);
    if (state.subjects.length === before) {
      res.status(404).json({ ok: false, error: 'Subject not found.' });
      return;
    }
    if (state.activeSubjectId === req.params.id) {
      state.activeSubjectId = state.subjects[0]?.id ?? null;
    }
    state.revisionCards = state.revisionCards.filter((c) => c.subjectId !== req.params.id);
    saveEducationState(scope, state);
    res.json({ ok: true, activeSubjectId: state.activeSubjectId });
  });

  // ── 4. Course Pathway Generator (via existing NVIDIA/OpenRouter failover) ──
  router.post('/api/v2/education/pathway/generate', async (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const subjectId = typeof body.subjectId === 'string' ? body.subjectId : null;
    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
    const goal = typeof body.goal === 'string' ? body.goal.trim() : '';
    let subject = subjectId ? state.subjects.find((s) => s.id === subjectId) : undefined;
    if (!subject && !topic) {
      res.status(400).json({ ok: false, error: 'Provide either subjectId or topic.' });
      return;
    }
    if (!subject) {
      subject = createEmptySubject({
        title: topic,
        goal: goal || undefined,
        academicLevel: state.settings.academicLevel,
        teachingStyle: inferDefaultStyleForSubject(`${topic} ${goal}`),
      });
      state.subjects.unshift(subject);
      state.activeSubjectId = subject.id;
    }

    const apiKey = deps.resolveOpenRouterKey(req);
    const nvidiaApiKey = deps.resolveNvidiaKey(req);
    if (!apiKey && !nvidiaApiKey) {
      res.status(503).json({
        ok: false,
        error: 'No AI provider API key configured on the server. Add NVIDIA_API_KEY or OPENROUTER_API_KEY in Settings → Connections & Security.',
      });
      return;
    }

    const chunks = loadEducationChunks(scope);
    const docChunks = subject.documentIds.length
      ? retrieveRelevantChunks({
          query: `${subject.title} syllabus units chapters overview`,
          chunks,
          documents: state.documents,
          docIdsFilter: subject.documentIds,
          topK: 6,
        })
      : [];

    const docOverview = docChunks.length
      ? `\nUploaded document excerpts to align the pathway with:\n${docChunks.map((c) => `- [${c.docName}, p. ${c.pageNumber}] ${c.text.slice(0, 320)}`).join('\n')}`
      : '';

    const prompt = `Design a realistic university-level learning pathway for the subject "${subject.title}" at ${subject.academicLevel} level.
Goal: ${subject.goal}${docOverview}

Return ONLY valid JSON matching this schema:
{
  "discipline": "string",
  "units": [
    {
      "index": 1,
      "title": "string",
      "description": "string",
      "lessons": [
        {
          "title": "string",
          "objective": "string",
          "keyConcepts": ["string"],
          "prerequisites": ["string"],
          "estimatedMinutes": 25
        }
      ]
    }
  ]
}
Include 4 to 5 well-sequenced units with 2 to 3 lessons each.`;

    try {
      const llm = await deps.callUnifiedModel({
        brainId: 'teaching',
        brainName: 'Teaching Brain',
        task: 'education_pathway',
        systemPrompt: 'You are a university curriculum architect. Output strictly valid JSON with no markdown commentary.',
        message: prompt,
        history: [],
        apiKey,
        nvidiaApiKey,
        temperature: 0.35,
        stream: true,
        priority: 'high',
        ttftTimeoutMs: 45_000,
        requestTimeoutMs: 120_000,
        maxRetries: 1,
        useCache: false,
        enableTools: false,
        userId: scope,
      });

      const parsed = extractJsonObject<{
        discipline?: string;
        units?: Array<{
          index?: number;
          title?: string;
          description?: string;
          lessons?: Array<{
            title?: string;
            objective?: string;
            keyConcepts?: string[];
            prerequisites?: string[];
            estimatedMinutes?: number;
          }>;
        }>;
      }>(llm.content);

      if (!parsed || !Array.isArray(parsed.units) || parsed.units.length === 0) {
        res.status(502).json({
          ok: false,
          error: 'Could not parse a structured course map from the model response. Please retry.',
        });
        return;
      }

      const units: CourseUnit[] = parsed.units.slice(0, 7).map((u, uIdx) => ({
        id: makeId('unit'),
        index: typeof u.index === 'number' ? u.index : uIdx + 1,
        title: String(u.title || `Unit ${uIdx + 1}`).slice(0, 110),
        description: String(u.description || '').slice(0, 260),
        lessons: (Array.isArray(u.lessons) ? u.lessons : []).slice(0, 5).map((l, lIdx) => ({
          id: makeId('les'),
          title: String(l.title || `Lesson ${lIdx + 1}`).slice(0, 120),
          objective: String(l.objective || 'Understand core mechanisms and apply concepts.').slice(0, 260),
          keyConcepts: Array.isArray(l.keyConcepts)
            ? l.keyConcepts.filter((k): k is string => typeof k === 'string').slice(0, 8)
            : [],
          prerequisites: Array.isArray(l.prerequisites)
            ? l.prerequisites.filter((k): k is string => typeof k === 'string').slice(0, 5)
            : [],
          estimatedMinutes: typeof l.estimatedMinutes === 'number' ? Math.max(10, Math.min(120, l.estimatedMinutes)) : 25,
          status: 'not_started' as MasteryStatus,
          visualPreset: suggestVisualForText(`${subject!.title} ${l.title || ''}`)?.preset ?? null,
          completedAt: null,
          lastStudiedAt: null,
        })),
      }));

      if (parsed.discipline) subject.discipline = String(parsed.discipline).slice(0, 80);
      subject.units = units;
      const firstLesson = units[0]?.lessons[0] ?? null;
      subject.controller.currentUnitId = units[0]?.id ?? null;
      subject.controller.currentLessonId = firstLesson?.id ?? null;
      subject.controller.currentConcept = firstLesson?.title || subject.title;
      subject.updatedAt = new Date().toISOString();

      // Seed initial spaced-repetition cards for first unit key concepts
      const existingConcepts = new Set(state.revisionCards.filter((c) => c.subjectId === subject!.id).map((c) => c.concept.toLowerCase()));
      for (const lesson of units[0]?.lessons.slice(0, 2) ?? []) {
        for (const concept of lesson.keyConcepts.slice(0, 2)) {
          if (existingConcepts.has(concept.toLowerCase())) continue;
          existingConcepts.add(concept.toLowerCase());
          state.revisionCards.push(
            createRevisionCard({
              id: makeId('rev'),
              subjectId: subject.id,
              subjectTitle: subject.title,
              concept,
              prompt: `Explain "${concept}" in your own words and state how it connects to ${lesson.title}.`,
              answer: `Lesson objective: ${lesson.objective}`,
              sourceRef: `${subject.title} · ${units[0].title}`,
              importance: 2,
              dueNow: false,
            }),
          );
        }
      }

      saveEducationState(scope, state);
      res.json({
        ok: true,
        subject,
        provider: llm.provider,
        model: llm.model,
        fallbackUsed: llm.fallbackUsed,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: deps.redactError(err instanceof Error ? err.message : 'Failed to generate pathway.') });
    }
  });

  // ── 5. Teaching Turn (Core Lecturer Loop + Citations + Failover) ───────────
  router.post('/api/v2/education/teach/turn', async (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ ok: false, error: 'Message is required.' });
      return;
    }

    const apiKey = deps.resolveOpenRouterKey(req);
    const nvidiaApiKey = deps.resolveNvidiaKey(req);
    if (!apiKey && !nvidiaApiKey) {
      res.status(503).json({
        ok: false,
        error: 'No AI provider API key configured. Add NVIDIA_API_KEY or OPENROUTER_API_KEY in Settings → Connections & Security.',
      });
      return;
    }

    const existingSubject =
      typeof body.subjectId === 'string'
        ? state.subjects.find((s) => s.id === body.subjectId)
        : state.subjects.find((s) => s.id === state.activeSubjectId);

    const attachedDocIds = Array.isArray(body.documentIds)
      ? body.documentIds.filter((x): x is string => typeof x === 'string')
      : [];

    const isNewSubject = !existingSubject;
    const topicTitle = typeof body.topicHint === 'string' && body.topicHint.trim()
      ? body.topicHint.trim()
      : message.replace(/^(?:teach me|i want to learn|i wanna learn|explain)\s+/i, '').slice(0, 64) || 'New Study Topic';

    // Stage subject without mutating persisted stateCache until the LLM call succeeds
    const subject: LearningSubject = existingSubject
      ? {
          ...existingSubject,
          controller: { ...existingSubject.controller },
          documentIds:
            attachedDocIds.length > 0
              ? Array.from(new Set([...existingSubject.documentIds, ...attachedDocIds]))
              : [...existingSubject.documentIds],
          messages: [...existingSubject.messages],
        }
      : createEmptySubject({
          title: topicTitle,
          goal: message.slice(0, 260),
          academicLevel: state.settings.academicLevel,
          teachingStyle: (typeof body.style === 'string' ? body.style : inferDefaultStyleForSubject(message)) as TeachingStyle,
          documentIds: attachedDocIds,
        });

    const style = (typeof body.style === 'string' ? body.style : subject.teachingStyle || state.settings.defaultStyle) as TeachingStyle;
    subject.teachingStyle = style;
    const nextAction = inferNextAction(message, subject);
    if (nextAction === 'explain_prerequisite' && !subject.controller.pendingDetourReturn) {
      subject.controller.pendingDetourReturn = subject.controller.currentConcept;
    } else if (nextAction === 'advance') {
      // Advance current lesson status
      for (const unit of subject.units) {
        const idx = unit.lessons.findIndex((l) => l.id === subject.controller.currentLessonId);
        if (idx >= 0) {
          unit.lessons[idx].status = 'understood';
          unit.lessons[idx].completedAt = new Date().toISOString();
          const nextLesson = unit.lessons[idx + 1];
          if (nextLesson) {
            subject.controller.currentLessonId = nextLesson.id;
            subject.controller.currentConcept = nextLesson.title;
            nextLesson.status = 'in_progress';
          } else {
            const uIdx = subject.units.findIndex((u) => u.id === unit.id);
            const nextUnit = subject.units[uIdx + 1];
            if (nextUnit && nextUnit.lessons[0]) {
              subject.controller.currentUnitId = nextUnit.id;
              subject.controller.currentLessonId = nextUnit.lessons[0].id;
              subject.controller.currentConcept = nextUnit.lessons[0].title;
              nextUnit.lessons[0].status = 'in_progress';
            }
          }
          break;
        }
      }
      subject.controller.pendingDetourReturn = null;
    } else if (subject.controller.pendingDetourReturn && nextAction !== 'explain_prerequisite') {
      subject.controller.pendingDetourReturn = null;
    }

    // Retrieval from uploaded docs (never stuffs whole documents into prompt!)
    const chunks = loadEducationChunks(scope);
    const docFilter = subject.documentIds.length > 0 ? subject.documentIds : attachedDocIds;
    const retrieved = docFilter.length > 0
      ? retrieveRelevantChunks({
          query: `${message} ${subject.controller.currentConcept}`,
          chunks,
          documents: state.documents,
          docIdsFilter: docFilter,
          topK: 5,
        })
      : retrieveRelevantChunks({
          query: message,
          chunks,
          documents: state.documents,
          topK: 3,
        });

    const docCitations: EducationCitation[] = retrieved.map((r) => ({
      id: `doc-${r.docId}-p${r.pageNumber}`,
      kind: 'document',
      title: r.docName,
      docName: r.docName,
      pageNumber: r.pageNumber,
      snippet: r.text.slice(0, 220),
      verified: true,
    }));

    // Optional automatic verified scholarly/web research
    let webCitations: EducationCitation[] = [];
    let webResearchNote: string | null = null;
    if (
      state.settings.autoWebResearch &&
      (state.settings.sourcePreference === 'research_heavy' || shouldAutoRunWebResearch(message))
    ) {
      const searchRes = await searchAcademicAndWebSources(`${subject.title} ${message.slice(0, 120)}`, 4);
      webCitations = searchRes.citations;
      webResearchNote = searchRes.notice;
    }

    const systemPrompt = buildEducationSystemPrompt({
      subject,
      style,
      depth: state.settings.depth,
      academicLevel: subject.academicLevel || state.settings.academicLevel,
      language: state.settings.language,
      sourcePreference: state.settings.sourcePreference,
      citationFormat: state.settings.citationFormat,
      nextAction,
      retrievedDocChunks: retrieved,
      webCitations,
      webResearchNote,
      viaVoice: body.viaVoice === true,
    });

    const history = subject.messages
      .filter((m) => !m.isError)
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMsg: LessonMessage = {
      id: makeId('lmsg'),
      role: 'user',
      content: message,
      timestamp: nowTimeLabel(),
      viaVoice: body.viaVoice === true,
    };

    try {
      const llm = await deps.callUnifiedModel({
        brainId: 'teaching',
        brainName: 'Teaching Brain',
        task: 'education_lesson',
        systemPrompt,
        message,
        history,
        apiKey,
        nvidiaApiKey,
        temperature: style === 'exam_coach' ? 0.3 : 0.5,
        stream: true,
        priority: 'high',
        ttftTimeoutMs: 45_000,
        requestTimeoutMs: 120_000,
        maxRetries: 1,
        useCache: false,
        enableTools: false,
        userId: scope,
      });

      const sourceLabels: Array<'document' | 'background' | 'web_research'> = ['background'];
      if (docCitations.length > 0) sourceLabels.unshift('document');
      if (webCitations.length > 0) sourceLabels.push('web_research');

      const visualSuggestion = state.settings.visualsEnabled
        ? suggestVisualForText(`${subject.title} ${message} ${llm.content.slice(0, 300)}`)
        : null;

      // Capture last question as understanding check if present
      const lastQuestionMatch = llm.content.match(/([^.!?\n]{18,220}\?)\s*$/);
      if (lastQuestionMatch) {
        subject.controller.lastCheckQuestion = lastQuestionMatch[1].trim();
        subject.controller.understandingChecksAsked += 1;
      }
      subject.controller.nextAction = nextAction;
      subject.controller.pausedAtIso = null;

      // Ensure active lesson is marked in_progress
      for (const unit of subject.units) {
        const l = unit.lessons.find((x) => x.id === subject.controller.currentLessonId);
        if (l && l.status === 'not_started') {
          l.status = 'in_progress';
          l.lastStudiedAt = new Date().toISOString();
        }
      }

      const assistantMsg: LessonMessage = {
        id: makeId('lmsg'),
        role: 'assistant',
        content: llm.content,
        timestamp: nowTimeLabel(),
        styleUsed: style,
        action: nextAction,
        sourceLabels,
        citations: [...docCitations, ...webCitations],
        visualSuggestion,
        provider: llm.provider,
        model: llm.model,
        fallbackUsed: llm.fallbackUsed,
      };

      subject.messages.push(userMsg, assistantMsg);
      if (subject.messages.length > 120) subject.messages = subject.messages.slice(-120);
      subject.updatedAt = new Date().toISOString();
      subject.lastAccessedAt = new Date().toISOString();
      if (isNewSubject) {
        state.subjects.unshift(subject);
      } else {
        const idx = state.subjects.findIndex((s) => s.id === subject.id);
        if (idx >= 0) state.subjects[idx] = subject;
        else state.subjects.unshift(subject);
      }
      state.activeSubjectId = subject.id;
      saveEducationState(scope, state);

      res.json({
        ok: true,
        subject,
        reply: assistantMsg,
        provider: llm.provider,
        model: llm.model,
        fallbackUsed: llm.fallbackUsed,
        webResearchNote,
        retrievedCount: retrieved.length,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: deps.redactError(err instanceof Error ? err.message : 'Teaching request failed.'),
      });
    }
  });

  // ── 6. Document Uploads (Async Ingestion + OCR + Indexing) ─────────────────
  router.get('/api/v2/education/documents', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    res.json({ ok: true, documents: state.documents, collections: state.collections });
  });

  router.post('/api/v2/education/documents/upload', express.json({ limit: '30mb' }), (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawName = typeof body.name === 'string' ? body.name : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
    const base64Data = typeof body.contentBase64 === 'string' ? body.contentBase64 : '';
    const subjectId = typeof body.subjectId === 'string' && body.subjectId.trim() ? body.subjectId.trim() : null;
    const collectionId = typeof body.collectionId === 'string' && body.collectionId.trim() ? body.collectionId.trim() : null;

    if (!rawName || !base64Data) {
      res.status(400).json({ ok: false, error: 'File name and contentBase64 are required.' });
      return;
    }

    const docType = detectSupportedDocType(rawName, mimeType);
    if (!docType) {
      res.status(400).json({
        ok: false,
        error: 'Unsupported file type. Supported: PDF, DOCX, PPTX, XLSX, TXT, MD, CSV, PNG, JPG, WEBP, TIFF.',
      });
      return;
    }

    const cleanB64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length === 0) {
      res.status(400).json({ ok: false, error: 'Uploaded file appears empty.' });
      return;
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      res.status(413).json({ ok: false, error: `File exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB limit.` });
      return;
    }

    const docId = makeId('doc');
    const doc: EducationDocument = {
      id: docId,
      name: sanitizeUploadFilename(rawName),
      type: docType,
      mimeType: mimeType || 'application/octet-stream',
      sizeBytes: buffer.length,
      pageCount: 0,
      status: docType === 'image' ? 'ocr' : 'reading',
      errorMessage: null,
      unreadablePages: [],
      warnings: [],
      ocrUsed: docType === 'image',
      tableCount: 0,
      chunkCount: 0,
      subjectId,
      collectionIds: collectionId ? [collectionId] : [],
      summary: 'Processing document…',
      headings: [],
      uploadedAt: new Date().toISOString(),
      indexedAt: null,
    };

    state.documents.unshift(doc);
    if (subjectId) {
      const subj = state.subjects.find((s) => s.id === subjectId);
      if (subj && !subj.documentIds.includes(docId)) subj.documentIds.push(docId);
    }
    if (collectionId) {
      const col = state.collections.find((c) => c.id === collectionId);
      if (col && !col.documentIds.includes(docId)) col.documentIds.push(docId);
    }
    saveEducationState(scope, state);

    // Return immediately with async processing status (reading/ocr)
    res.status(202).json({ ok: true, document: doc });

    // Background async ingestion + OCR + local embedding index
    void (async () => {
      try {
        const result = await processUploadedDocument({
          docId,
          type: docType,
          buffer,
          onStatus: (nextStatus) => {
            const curState = loadEducationState(scope);
            const target = curState.documents.find((d) => d.id === docId);
            if (target) {
              target.status = nextStatus;
              saveEducationState(scope, curState);
            }
          },
        });

        const curState = loadEducationState(scope);
        const target = curState.documents.find((d) => d.id === docId);
        if (!target) return;

        target.pageCount = result.pageCount;
        target.unreadablePages = result.unreadablePages;
        target.warnings = result.warnings;
        target.ocrUsed = result.ocrUsed;
        target.tableCount = result.tableCount;
        target.chunkCount = result.chunks.length;
        target.summary = result.summary;
        target.headings = result.headings;

        if (result.chunks.length === 0) {
          target.status = 'failed';
          target.errorMessage =
            result.warnings[0] || 'No readable text could be extracted from this file.';
        } else {
          target.status = 'indexed';
          target.indexedAt = new Date().toISOString();
          const allChunks = loadEducationChunks(scope).filter((c) => c.docId !== docId);
          allChunks.push(...result.chunks);
          saveEducationChunks(scope, allChunks);
        }
        saveEducationState(scope, curState);
      } catch (err) {
        const curState = loadEducationState(scope);
        const target = curState.documents.find((d) => d.id === docId);
        if (target) {
          target.status = 'failed';
          target.errorMessage = deps.redactError(
            err instanceof Error ? err.message : 'Failed to parse document.',
          );
          saveEducationState(scope, curState);
        }
      }
    })();
  });

  router.delete('/api/v2/education/documents/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const id = req.params.id;
    state.documents = state.documents.filter((d) => d.id !== id);
    for (const s of state.subjects) s.documentIds = s.documentIds.filter((x) => x !== id);
    for (const c of state.collections) c.documentIds = c.documentIds.filter((x) => x !== id);
    saveEducationState(scope, state);
    const remaining = loadEducationChunks(scope).filter((c) => c.docId !== id);
    saveEducationChunks(scope, remaining);
    res.json({ ok: true });
  });

  router.post('/api/v2/education/documents/search', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const chunks = loadEducationChunks(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query : '';
    const docIdsFilter = Array.isArray(body.documentIds)
      ? body.documentIds.filter((x): x is string => typeof x === 'string')
      : undefined;
    const results = retrieveRelevantChunks({
      query,
      chunks,
      documents: state.documents,
      docIdsFilter,
      topK: typeof body.topK === 'number' ? Math.min(12, Math.max(1, body.topK)) : 6,
    });
    res.json({ ok: true, results });
  });

  router.post('/api/v2/education/collections', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.status(400).json({ ok: false, error: 'Collection name is required.' });
      return;
    }
    const documentIds = Array.isArray(body.documentIds)
      ? body.documentIds.filter((x): x is string => typeof x === 'string')
      : [];
    const now = new Date().toISOString();
    const col: DocumentCollection = {
      id: makeId('col'),
      name: name.slice(0, 100),
      subjectId: typeof body.subjectId === 'string' ? body.subjectId : null,
      documentIds,
      analysis: null,
      createdAt: now,
      updatedAt: now,
    };
    state.collections.unshift(col);
    for (const d of state.documents) {
      if (documentIds.includes(d.id) && !d.collectionIds.includes(col.id)) {
        d.collectionIds.push(col.id);
      }
    }
    saveEducationState(scope, state);
    res.json({ ok: true, collection: col });
  });

  router.post('/api/v2/education/collections/:id/analyze', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const col = state.collections.find((c) => c.id === req.params.id);
    if (!col) {
      res.status(404).json({ ok: false, error: 'Collection not found.' });
      return;
    }
    const docs = state.documents.filter((d) => col.documentIds.includes(d.id));
    const chunks = loadEducationChunks(scope);
    col.analysis = analyzeDocumentCollection(docs, chunks);
    col.updatedAt = new Date().toISOString();
    saveEducationState(scope, state);
    res.json({ ok: true, collection: col });
  });

  // ── 7. Deep Research (Verified Real Sources Only) ──────────────────────────
  router.post('/api/v2/education/research/deep', async (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      res.status(400).json({ ok: false, error: 'Research question is required.' });
      return;
    }
    const subjectId = typeof body.subjectId === 'string' ? body.subjectId : null;
    const apiKey = deps.resolveOpenRouterKey(req);
    const nvidiaApiKey = deps.resolveNvidiaKey(req);

    // 1. Decompose into focused subquestions (LLM if available, else clean heuristic)
    let subqueries: string[] = [
      query,
      `${query} evidence empirical studies`,
      `${query} critique limitations competing theories`,
    ];

    if (apiKey || nvidiaApiKey) {
      try {
        const decomp = await deps.callUnifiedModel({
          brainId: 'research',
          brainName: 'Research Brain',
          task: 'education_research_plan',
          systemPrompt: 'Break the academic research question into 3 crisp searchable subquestions. Output JSON: {"subquestions": ["..."]}',
          message: query,
          history: [],
          apiKey,
          nvidiaApiKey,
          temperature: 0.25,
          stream: true,
          priority: 'high',
          ttftTimeoutMs: 25_000,
          requestTimeoutMs: 60_000,
          maxRetries: 1,
          useCache: false,
          enableTools: false,
          userId: scope,
        });
        const parsed = extractJsonObject<{ subquestions?: string[] }>(decomp.content);
        if (parsed?.subquestions?.length) {
          subqueries = parsed.subquestions.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4);
        }
      } catch {
        // Keep deterministic subqueries
      }
    }

    // 2. Search verified sources for every subquestion
    const subResults = await Promise.all(
      subqueries.map(async (q) => ({
        question: q,
        res: await searchAcademicAndWebSources(q, 4),
      })),
    );

    const allRefsMap = new Map<string, EducationCitation>();
    const notices = new Set<string>();
    for (const s of subResults) {
      if (s.res.notice) notices.add(s.res.notice);
      for (const c of s.res.citations) {
        const k = (c.url || c.title).toLowerCase();
        if (!allRefsMap.has(k)) allRefsMap.set(k, c);
      }
    }
    const allRefs = Array.from(allRefsMap.values());

    // 3. Also pull relevant local documents
    const localChunks = retrieveRelevantChunks({
      query,
      chunks: loadEducationChunks(scope),
      documents: state.documents,
      topK: 4,
    });

    // 4. Synthesize report strictly from retrieved real sources (never invent citations!)
    let reportMarkdown = '';
    let agreements: string[] = [];
    let disagreements: string[] = [];

    if (apiKey || nvidiaApiKey) {
      const sourceBlock = allRefs.length
        ? allRefs
            .map(
              (r, i) =>
                `[R${i + 1}] ${r.title} (${r.year || 'n.d.'}) — ${r.publisher || 'Source'}\nURL: ${r.url}${r.doi ? ` | DOI: ${r.doi}` : ''}\nExcerpt: ${r.snippet || 'No abstract excerpt available.'}`,
            )
            .join('\n\n')
        : 'No verified external sources were retrieved.';
      const docBlock = localChunks.length
        ? localChunks.map((c) => `[${c.docName}, p. ${c.pageNumber}] ${c.text.slice(0, 320)}`).join('\n\n')
        : 'None.';

      try {
        const synth = await deps.callUnifiedModel({
          brainId: 'research',
          brainName: 'Research Brain',
          task: 'education_research_report',
          systemPrompt: `You are VISION's Research Supervisor. Write a concise, rigorous research report answering the user's question.
STRICT RULES:
- Cite ONLY sources listed in VERIFIED SOURCES below using their exact [R#] label and exact URL.
- NEVER invent papers, authors, years, DOIs, or URLs.
- Explicitly separate verified retrieved evidence from general disciplinary background.
- Highlight where sources agree and where they disagree or leave gaps.
- Output JSON with keys: {"reportMarkdown": "...", "agreements": ["..."], "disagreements": ["..."]}`,
          message: `Research Question: ${query}\n\nSubquestions:\n${subqueries.map((q) => `- ${q}`).join('\n')}\n\nVERIFIED SOURCES:\n${sourceBlock}\n\nUSER DOCUMENTS:\n${docBlock}`,
          history: [],
          apiKey,
          nvidiaApiKey,
          temperature: 0.3,
          stream: true,
          priority: 'high',
          ttftTimeoutMs: 45_000,
          requestTimeoutMs: 120_000,
          maxRetries: 1,
          useCache: false,
          enableTools: false,
          userId: scope,
        });
        const parsed = extractJsonObject<{
          reportMarkdown?: string;
          agreements?: string[];
          disagreements?: string[];
        }>(synth.content);
        if (parsed?.reportMarkdown) {
          reportMarkdown = parsed.reportMarkdown;
          agreements = Array.isArray(parsed.agreements) ? parsed.agreements.slice(0, 8) : [];
          disagreements = Array.isArray(parsed.disagreements) ? parsed.disagreements.slice(0, 8) : [];
        } else {
          reportMarkdown = synth.content;
        }
      } catch (err) {
        reportMarkdown = `Model synthesis failed (${deps.redactError(err instanceof Error ? err.message : 'upstream error')}). Raw verified sources are listed below.`;
      }
    } else {
      reportMarkdown =
        allRefs.length > 0
          ? `Found ${allRefs.length} verified source(s). Configure NVIDIA_API_KEY or OPENROUTER_API_KEY to generate full cross-source synthesis.`
          : 'No verified external sources were retrieved and no AI provider key is configured.';
    }

    const report: DeepResearchReport = {
      id: makeId('res'),
      subjectId,
      query,
      status: allRefs.length > 0 ? 'completed' : 'limited',
      notice: Array.from(notices).join(' ') || null,
      subquestions: subResults.map((s) => ({
        question: s.question,
        findings:
          s.res.citations.length > 0
            ? s.res.citations.map((c) => `${c.title}${c.year ? ` (${c.year})` : ''}: ${c.snippet || ''}`).join(' | ')
            : 'No verified sources returned for this subquestion.',
        sources: s.res.citations,
      })),
      agreements,
      disagreements,
      reportMarkdown,
      references: allRefs,
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    };

    state.researchReports.unshift(report);
    if (state.researchReports.length > 30) state.researchReports = state.researchReports.slice(0, 30);
    saveEducationState(scope, state);
    res.json({ ok: true, report });
  });

  // ── 8. Assessments & Evaluation (1/2/5/10/15-mark formats) ─────────────────
  router.post('/api/v2/education/assessments/generate', async (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const subject =
      typeof body.subjectId === 'string'
        ? state.subjects.find((s) => s.id === body.subjectId)
        : state.subjects.find((s) => s.id === state.activeSubjectId);
    const topic = typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim() : subject?.title || 'General Topic';
    const format = (typeof body.format === 'string' ? body.format : 'short') as QuestionFormat;
    const marksRaw = Number(body.marks ?? 5);
    const marks: QuestionMarks = ([1, 2, 5, 10, 15].includes(marksRaw) ? marksRaw : 5) as QuestionMarks;
    const count = Math.max(1, Math.min(8, Number(body.count ?? 3)));

    const apiKey = deps.resolveOpenRouterKey(req);
    const nvidiaApiKey = deps.resolveNvidiaKey(req);
    if (!apiKey && !nvidiaApiKey) {
      res.status(503).json({
        ok: false,
        error: 'No AI provider API key configured. Add NVIDIA_API_KEY or OPENROUTER_API_KEY in Settings → Connections & Security.',
      });
      return;
    }

    const docChunks = retrieveRelevantChunks({
      query: topic,
      chunks: loadEducationChunks(scope),
      documents: state.documents,
      docIdsFilter: subject?.documentIds,
      topK: 4,
    });

    const contextLines = [
      docChunks.length
        ? `User document context:\n${docChunks.map((c) => `[${c.docName}, p. ${c.pageNumber}] ${c.text.slice(0, 380)}`).join('\n')}`
        : '',
      subject?.weakConcepts.length ? `Known weak concepts: ${subject.weakConcepts.join(', ')}` : '',
    ].filter(Boolean).join('\n\n');

    const prompt = `Create ${count} university assessment question(s) on "${topic}".
Format: ${format}
Marks per question: ${marks}
Difficulty: ${state.settings.assessmentDifficulty}
${contextLines}

Return ONLY valid JSON:
{
  "questions": [
    {
      "prompt": "string",
      "options": ["A", "B", "C", "D"],
      "correctOptionIndex": 0,
      "rubricPoints": ["key point worth marks"],
      "sourceNote": "e.g. Based on uploaded notes or core syllabus concept"
    }
  ]
}
Only include options/correctOptionIndex when format is "mcq".`;

    try {
      const llm = await deps.callUnifiedModel({
        brainId: 'teaching',
        brainName: 'Teaching Brain',
        task: 'education_assessment_gen',
        systemPrompt: 'You are a rigorous university examiner. Output strictly valid JSON. Never guarantee questions will appear on an actual exam.',
        message: prompt,
        history: [],
        apiKey,
        nvidiaApiKey,
        temperature: 0.4,
        stream: true,
        priority: 'high',
        ttftTimeoutMs: 45_000,
        requestTimeoutMs: 120_000,
        maxRetries: 1,
        useCache: false,
        enableTools: false,
        userId: scope,
      });

      const parsed = extractJsonObject<{
        questions?: Array<{
          prompt?: string;
          options?: string[];
          correctOptionIndex?: number;
          rubricPoints?: string[];
          sourceNote?: string;
        }>;
      }>(llm.content);

      if (!parsed?.questions?.length) {
        res.status(502).json({ ok: false, error: 'Failed to generate structured questions. Please retry.' });
        return;
      }

      const questions: AssessmentQuestion[] = parsed.questions.slice(0, count).map((q) => ({
        id: makeId('q'),
        subjectId: subject?.id ?? null,
        topic,
        format,
        marks,
        prompt: String(q.prompt || '').slice(0, 700),
        options: format === 'mcq' && Array.isArray(q.options) ? q.options.slice(0, 5) : undefined,
        correctOptionIndex:
          format === 'mcq' && typeof q.correctOptionIndex === 'number' ? q.correctOptionIndex : undefined,
        rubricPoints: Array.isArray(q.rubricPoints) ? q.rubricPoints.map(String).slice(0, 8) : [],
        sourceNote: String(q.sourceNote || 'Course concept').slice(0, 140),
        createdAt: new Date().toISOString(),
      }));

      const record: AssessmentRecord = {
        id: makeId('asmt'),
        subjectId: subject?.id ?? null,
        title: `${topic} · ${format.replace('_', ' ')} (${marks}m)`,
        difficulty: state.settings.assessmentDifficulty,
        questions,
        evaluations: [],
        totalAwarded: 0,
        totalMax: questions.reduce((sum, q) => sum + q.marks, 0),
        createdAt: new Date().toISOString(),
        completedAt: null,
        disclaimer: 'Practice questions built from your notes and syllabus concepts — never guaranteed to appear on an exam.',
      };

      state.questionBank.unshift(...questions);
      if (state.questionBank.length > 200) state.questionBank = state.questionBank.slice(0, 200);
      state.assessments.unshift(record);
      saveEducationState(scope, state);
      res.json({ ok: true, assessment: record });
    } catch (err) {
      res.status(502).json({ ok: false, error: deps.redactError(err instanceof Error ? err.message : 'Question generation failed.') });
    }
  });

  router.post('/api/v2/education/assessments/evaluate', async (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const assessmentId = typeof body.assessmentId === 'string' ? body.assessmentId : '';
    const questionId = typeof body.questionId === 'string' ? body.questionId : '';
    const userAnswer = typeof body.userAnswer === 'string' ? body.userAnswer.trim() : '';

    const assessment = state.assessments.find((a) => a.id === assessmentId);
    const question =
      assessment?.questions.find((q) => q.id === questionId) ??
      state.questionBank.find((q) => q.id === questionId);
    if (!question) {
      res.status(404).json({ ok: false, error: 'Question not found.' });
      return;
    }
    if (!userAnswer) {
      res.status(400).json({ ok: false, error: 'Provide an answer to evaluate.' });
      return;
    }

    const apiKey = deps.resolveOpenRouterKey(req);
    const nvidiaApiKey = deps.resolveNvidiaKey(req);
    if (!apiKey && !nvidiaApiKey) {
      res.status(503).json({ ok: false, error: 'No AI provider API key configured on the server.' });
      return;
    }

    const evalPrompt = `Evaluate this student answer strictly against the mark scheme.
Question (${question.marks} marks, format: ${question.format}): ${question.prompt}
Rubric points: ${question.rubricPoints.join(' | ') || 'Standard university accuracy, reasoning, and completeness'}
${question.options ? `Options: ${question.options.map((o, i) => `${i}: ${o}`).join(' | ')} (Correct index: ${question.correctOptionIndex})` : ''}
Student Answer: ${userAnswer}

Return ONLY valid JSON:
{
  "awardedMarks": 0,
  "rationale": "why this mark was given",
  "missingPoints": ["specific missing concept"],
  "mistakes": ["specific error or misconception"],
  "modelAnswer": "concise high-scoring answer"
}`;

    try {
      const llm = await deps.callUnifiedModel({
        brainId: 'teaching',
        brainName: 'Teaching Brain',
        task: 'education_assessment_eval',
        systemPrompt: 'You are a fair, precise university examiner. Output strictly valid JSON.',
        message: evalPrompt,
        history: [],
        apiKey,
        nvidiaApiKey,
        temperature: 0.2,
        stream: true,
        priority: 'high',
        ttftTimeoutMs: 45_000,
        requestTimeoutMs: 120_000,
        maxRetries: 1,
        useCache: false,
        enableTools: false,
        userId: scope,
      });

      const parsed = extractJsonObject<{
        awardedMarks?: number;
        rationale?: string;
        missingPoints?: string[];
        mistakes?: string[];
        modelAnswer?: string;
      }>(llm.content);

      const awarded = Math.max(
        0,
        Math.min(question.marks, Number.isFinite(Number(parsed?.awardedMarks)) ? Number(parsed!.awardedMarks) : 0),
      );
      const evaluation: AssessmentEvaluation = {
        questionId: question.id,
        userAnswer,
        awardedMarks: awarded,
        maxMarks: question.marks,
        rationale: String(parsed?.rationale || llm.content).slice(0, 700),
        missingPoints: Array.isArray(parsed?.missingPoints) ? parsed.missingPoints.map(String).slice(0, 8) : [],
        mistakes: Array.isArray(parsed?.mistakes) ? parsed.mistakes.map(String).slice(0, 8) : [],
        modelAnswer: String(parsed?.modelAnswer || '').slice(0, 1400),
        evaluatedAt: new Date().toISOString(),
      };

      if (assessment) {
        assessment.evaluations = assessment.evaluations.filter((e) => e.questionId !== question.id);
        assessment.evaluations.push(evaluation);
        assessment.totalAwarded = assessment.evaluations.reduce((s, e) => s + e.awardedMarks, 0);
        if (assessment.evaluations.length >= assessment.questions.length) {
          assessment.completedAt = new Date().toISOString();
        }
      }

      // Feed mistakes directly back into subject weak concepts & spaced repetition!
      const subject = question.subjectId ? state.subjects.find((s) => s.id === question.subjectId) : undefined;
      if (awarded < question.marks * 0.65 && subject) {
        if (!subject.weakConcepts.includes(question.topic)) {
          subject.weakConcepts.unshift(question.topic);
          subject.weakConcepts = subject.weakConcepts.slice(0, 25);
        }
        subject.mistakes.unshift({
          id: makeId('mist'),
          concept: question.topic,
          userAnswer: userAnswer.slice(0, 240),
          correction: evaluation.modelAnswer.slice(0, 280) || evaluation.rationale.slice(0, 280),
          createdAt: new Date().toISOString(),
        });
        subject.mistakes = subject.mistakes.slice(0, 40);
        state.revisionCards.unshift(
          createRevisionCard({
            id: makeId('rev'),
            subjectId: subject.id,
            subjectTitle: subject.title,
            concept: question.topic,
            prompt: question.prompt,
            answer: evaluation.modelAnswer || evaluation.rationale,
            sourceRef: `Missed in assessment (${awarded}/${question.marks})`,
            importance: 3,
            dueNow: true,
          }),
        );
      }

      saveEducationState(scope, state);
      res.json({ ok: true, evaluation, assessment: assessment ?? null });
    } catch (err) {
      res.status(502).json({ ok: false, error: deps.redactError(err instanceof Error ? err.message : 'Evaluation failed.') });
    }
  });

  // ── 9. Spaced Repetition Revision ──────────────────────────────────────────
  router.get('/api/v2/education/revision/due', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const due = state.revisionCards.filter((c) => isRevisionDue(c));
    res.json({ ok: true, due, total: state.revisionCards.length });
  });

  router.post('/api/v2/education/revision/card', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const concept = typeof body.concept === 'string' ? body.concept.trim() : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const answer = typeof body.answer === 'string' ? body.answer.trim() : '';
    if (!concept || !prompt) {
      res.status(400).json({ ok: false, error: 'Concept and prompt are required.' });
      return;
    }
    const subj = typeof body.subjectId === 'string' ? state.subjects.find((s) => s.id === body.subjectId) : undefined;
    const card = createRevisionCard({
      id: makeId('rev'),
      subjectId: subj?.id ?? null,
      subjectTitle: subj?.title || 'General Study',
      concept,
      prompt,
      answer: answer || 'Review your notes on this concept.',
      sourceRef: typeof body.sourceRef === 'string' ? body.sourceRef : 'Manual card',
      importance: ([1, 2, 3].includes(Number(body.importance)) ? Number(body.importance) : 2) as 1 | 2 | 3,
      dueNow: body.dueNow === true,
    });
    state.revisionCards.unshift(card);
    saveEducationState(scope, state);
    res.json({ ok: true, card });
  });

  router.post('/api/v2/education/revision/review', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const cardId = typeof body.cardId === 'string' ? body.cardId : '';
    const qualityRaw = Number(body.quality);
    if (!cardId || !Number.isFinite(qualityRaw) || qualityRaw < 0 || qualityRaw > 4) {
      res.status(400).json({ ok: false, error: 'Valid cardId and quality (0..4) are required.' });
      return;
    }
    const idx = state.revisionCards.findIndex((c) => c.id === cardId);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'Revision card not found.' });
      return;
    }
    const card = state.revisionCards[idx];
    const subj = card.subjectId ? state.subjects.find((s) => s.id === card.subjectId) : undefined;
    const result = scheduleNextRevision(card, Math.round(qualityRaw) as 0 | 1 | 2 | 3 | 4, {
      frequency: state.settings.revisionFrequency,
      examDate: subj?.examDate ?? null,
    });
    state.revisionCards[idx] = result.card;
    saveEducationState(scope, state);
    res.json({ ok: true, ...result });
  });

  // ── 10. Study Planner & Exams (+ Real Google Calendar Reuse) ───────────────
  router.get('/api/v2/education/planner', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    res.json({ ok: true, studyPlan: state.studyPlan, exams: state.exams });
  });

  router.post('/api/v2/education/planner/item', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const scheduledDate = typeof body.scheduledDate === 'string' ? body.scheduledDate.trim() : '';
    if (!title || !scheduledDate) {
      res.status(400).json({ ok: false, error: 'Title and scheduledDate are required.' });
      return;
    }
    const item: StudyPlanItem = {
      id: makeId('plan'),
      subjectId: typeof body.subjectId === 'string' ? body.subjectId : null,
      title: title.slice(0, 120),
      kind: (typeof body.kind === 'string' ? body.kind : 'lesson') as StudyPlanItem['kind'],
      scheduledDate,
      durationMinutes: Math.max(10, Math.min(240, Number(body.durationMinutes ?? 45))),
      completed: false,
      calendarEventId: null,
      createdAt: new Date().toISOString(),
    };
    state.studyPlan.push(item);
    state.studyPlan.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
    saveEducationState(scope, state);
    res.json({ ok: true, item });
  });

  router.patch('/api/v2/education/planner/item/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const item = state.studyPlan.find((p) => p.id === req.params.id);
    if (!item) {
      res.status(404).json({ ok: false, error: 'Study plan item not found.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.completed === 'boolean') item.completed = body.completed;
    if (typeof body.scheduledDate === 'string') item.scheduledDate = body.scheduledDate;
    saveEducationState(scope, state);
    res.json({ ok: true, item });
  });

  router.delete('/api/v2/education/planner/item/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    state.studyPlan = state.studyPlan.filter((p) => p.id !== req.params.id);
    saveEducationState(scope, state);
    res.json({ ok: true });
  });

  router.post('/api/v2/education/exams', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const examDate = typeof body.examDate === 'string' ? body.examDate.trim() : '';
    if (!title || !examDate) {
      res.status(400).json({ ok: false, error: 'Exam title and examDate are required.' });
      return;
    }
    const exam: ExamCountdown = {
      id: makeId('exam'),
      subjectId: typeof body.subjectId === 'string' ? body.subjectId : null,
      title: title.slice(0, 120),
      examDate,
      notes: typeof body.notes === 'string' ? body.notes.slice(0, 300) : '',
      createdAt: new Date().toISOString(),
    };
    state.exams.push(exam);
    state.exams.sort((a, b) => a.examDate.localeCompare(b.examDate));
    if (exam.subjectId) {
      const s = state.subjects.find((x) => x.id === exam.subjectId);
      if (s) s.examDate = examDate;
    }
    saveEducationState(scope, state);
    res.json({ ok: true, exam });
  });

  router.delete('/api/v2/education/exams/:id', (req, res) => {
    const scope = deps.getScopeFromReq(req);
    const state = loadEducationState(scope);
    state.exams = state.exams.filter((e) => e.id !== req.params.id);
    saveEducationState(scope, state);
    res.json({ ok: true });
  });

  router.post('/api/v2/education/planner/sync-calendar', async (req, res) => {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const accessToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!accessToken) {
      res.json({
        ok: false,
        authorized: false,
        message: 'Google Calendar is not authorized for this session. Local study planner remains active.',
        events: [],
      });
      return;
    }
    try {
      const events = await listCalendarEvents(accessToken, { maxResults: 20 });
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      let createdEvent: unknown = null;
      if (body.pushItemId && typeof body.pushItemId === 'string' && body.confirmed === true) {
        const scope = deps.getScopeFromReq(req);
        const state = loadEducationState(scope);
        const item = state.studyPlan.find((p) => p.id === body.pushItemId);
        if (item) {
          const startIso = `${item.scheduledDate}T18:00:00Z`;
          const endIso = new Date(Date.parse(startIso) + item.durationMinutes * 60_000).toISOString();
          createdEvent = await createCalendarEventConfirmed(accessToken, {
            summary: `[VISION Study] ${item.title}`,
            description: `Scheduled ${item.kind} session (${item.durationMinutes} min).`,
            startIso,
            endIso,
            confirmed: true,
            previewShown: true,
          });
        }
      }
      res.json({ ok: true, authorized: true, events, createdEvent });
    } catch (err) {
      res.status(502).json({
        ok: false,
        authorized: true,
        error: deps.redactError(err instanceof Error ? err.message : 'Google Calendar sync failed.'),
      });
    }
  });
}
