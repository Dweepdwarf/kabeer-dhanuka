/**
 * VISION Education Mode — Reactive Client Store & Typed API Wrapper.
 *
 * Keeps homescreen Learning section, chat upload bars, and the full Education
 * Workspace synchronized against one single source of truth (`/api/v2/education/*`).
 */

import type {
  AcademicLevel,
  AssessmentEvaluation,
  AssessmentRecord,
  ChatUploadItem,
  DocumentCollection,
  EducationDocument,
  EducationSettings,
  EducationStateSnapshot,
  ExamCountdown,
  LearningSubject,
  LessonMessage,
  MasteryStatus,
  QuestionFormat,
  QuestionMarks,
  RevisionCard,
  StudyPlanItem,
  TeachingStyle,
  DeepResearchReport,
} from '../../types/education';
import { createEmptyEducationState } from '../../types/education';

type Listener = (state: EducationStateSnapshot) => void;

const listeners = new Set<Listener>();
let currentState: EducationStateSnapshot = createEmptyEducationState();
let loadedOnce = false;
let loadingPromise: Promise<EducationStateSnapshot> | null = null;
let pendingUploads: ChatUploadItem[] = [];
const uploadListeners = new Set<(items: ChatUploadItem[]) => void>();

function notify() {
  for (const fn of listeners) fn(currentState);
}

function notifyUploads() {
  for (const fn of uploadListeners) fn([...pendingUploads]);
}

export function getEducationSnapshot(): EducationStateSnapshot {
  return currentState;
}

export function subscribeEducationState(fn: Listener): () => void {
  listeners.add(fn);
  fn(currentState);
  return () => {
    listeners.delete(fn);
  };
}

export function subscribeChatUploads(fn: (items: ChatUploadItem[]) => void): () => void {
  uploadListeners.add(fn);
  fn([...pendingUploads]);
  return () => {
    uploadListeners.delete(fn);
  };
}

export function removeChatUploadChip(id: string): void {
  pendingUploads = pendingUploads.filter((u) => u.id !== id);
  notifyUploads();
}

export function clearChatUploadChips(): void {
  pendingUploads = [];
  notifyUploads();
}

export function getReadyUploadedDocIds(): string[] {
  return pendingUploads.filter((u) => u.status === 'indexed').map((u) => u.id);
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function refreshEducationState(force = false): Promise<EducationStateSnapshot> {
  if (loadedOnce && !force && !loadingPromise) return currentState;
  if (loadingPromise) return loadingPromise;
  loadingPromise = apiJson<{ ok: boolean; state: EducationStateSnapshot }>('/api/v2/education/state')
    .then((res) => {
      if (res.state) {
        currentState = res.state;
        loadedOnce = true;
        // Reconcile pending chat upload chips with real server document statuses
        let changed = false;
        pendingUploads = pendingUploads.map((chip) => {
          const serverDoc = currentState.documents.find((d) => d.id === chip.id);
          if (!serverDoc) return chip;
          if (
            serverDoc.status !== chip.status ||
            serverDoc.pageCount !== chip.pageCount ||
            serverDoc.errorMessage !== chip.errorMessage
          ) {
            changed = true;
            return {
              ...chip,
              status: serverDoc.status,
              pageCount: serverDoc.pageCount,
              errorMessage: serverDoc.errorMessage,
              unreadablePages: serverDoc.unreadablePages,
              warnings: serverDoc.warnings,
            };
          }
          return chip;
        });
        notify();
        if (changed) notifyUploads();
      }
      return currentState;
    })
    .catch(() => currentState)
    .finally(() => {
      loadingPromise = null;
    });
  return loadingPromise;
}

export async function updateEducationSettings(patch: Partial<EducationSettings>): Promise<EducationSettings> {
  const res = await apiJson<{ ok: boolean; settings: EducationSettings }>('/api/v2/education/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  currentState = { ...currentState, settings: res.settings };
  notify();
  return res.settings;
}

export async function createSubject(params: {
  title: string;
  discipline?: string;
  goal?: string;
  teachingStyle?: TeachingStyle;
  academicLevel?: AcademicLevel;
  examDate?: string | null;
  documentIds?: string[];
}): Promise<LearningSubject> {
  const res = await apiJson<{ ok: boolean; subject: LearningSubject }>('/api/v2/education/subjects', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  currentState = {
    ...currentState,
    activeSubjectId: res.subject.id,
    subjects: [res.subject, ...currentState.subjects.filter((s) => s.id !== res.subject.id)],
  };
  notify();
  return res.subject;
}

export async function updateSubject(
  id: string,
  patch: Partial<{
    title: string;
    goal: string;
    teachingStyle: TeachingStyle;
    academicLevel: AcademicLevel;
    examDate: string | null;
    weakConcepts: string[];
    documentIds: string[];
    lessonId: string;
    lessonStatus: MasteryStatus;
    pauseLesson: boolean;
    setActive: boolean;
  }>,
): Promise<LearningSubject> {
  const res = await apiJson<{ ok: boolean; subject: LearningSubject }>(`/api/v2/education/subjects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  currentState = {
    ...currentState,
    activeSubjectId: patch.setActive ? res.subject.id : currentState.activeSubjectId,
    subjects: currentState.subjects.map((s) => (s.id === id ? res.subject : s)),
  };
  notify();
  return res.subject;
}

export async function deleteSubject(id: string): Promise<void> {
  const res = await apiJson<{ ok: boolean; activeSubjectId: string | null }>(`/api/v2/education/subjects/${id}`, {
    method: 'DELETE',
  });
  currentState = {
    ...currentState,
    activeSubjectId: res.activeSubjectId,
    subjects: currentState.subjects.filter((s) => s.id !== id),
    revisionCards: currentState.revisionCards.filter((c) => c.subjectId !== id),
  };
  notify();
}

export async function generatePathway(params: {
  subjectId?: string;
  topic?: string;
  goal?: string;
}): Promise<LearningSubject> {
  const res = await apiJson<{ ok: boolean; subject: LearningSubject }>('/api/v2/education/pathway/generate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshEducationState(true);
  return res.subject;
}

export async function sendEducationTurn(params: {
  subjectId?: string | null;
  topicHint?: string;
  message: string;
  style?: TeachingStyle;
  documentIds?: string[];
  viaVoice?: boolean;
}): Promise<{ subject: LearningSubject; reply: LessonMessage; webResearchNote: string | null }> {
  const res = await apiJson<{
    ok: boolean;
    subject: LearningSubject;
    reply: LessonMessage;
    webResearchNote: string | null;
  }>('/api/v2/education/teach/turn', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const exists = currentState.subjects.some((s) => s.id === res.subject.id);
  currentState = {
    ...currentState,
    activeSubjectId: res.subject.id,
    subjects: exists
      ? currentState.subjects.map((s) => (s.id === res.subject.id ? res.subject : s))
      : [res.subject, ...currentState.subjects],
  };
  notify();
  return res;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

let pollTimer: number | null = null;
function ensureStatusPolling() {
  if (pollTimer !== null || typeof window === 'undefined') return;
  pollTimer = window.setInterval(() => {
    const hasActive =
      pendingUploads.some((u) => u.status === 'reading' || u.status === 'ocr') ||
      currentState.documents.some((d) => d.status === 'reading' || d.status === 'ocr');
    if (!hasActive) {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      return;
    }
    void refreshEducationState(true);
  }, 1500);
}

export async function uploadEducationFile(
  file: File,
  options?: { subjectId?: string | null; collectionId?: string | null; showInChatBar?: boolean },
): Promise<EducationDocument> {
  const contentBase64 = await fileToBase64(file);
  const res = await apiJson<{ ok: boolean; document: EducationDocument }>('/api/v2/education/documents/upload', {
    method: 'POST',
    body: JSON.stringify({
      name: file.name,
      mimeType: file.type,
      contentBase64,
      subjectId: options?.subjectId ?? undefined,
      collectionId: options?.collectionId ?? undefined,
    }),
  });
  currentState = {
    ...currentState,
    documents: [res.document, ...currentState.documents.filter((d) => d.id !== res.document.id)],
  };
  notify();

  if (options?.showInChatBar !== false) {
    pendingUploads = [
      {
        id: res.document.id,
        name: res.document.name,
        type: res.document.type,
        sizeBytes: res.document.sizeBytes,
        pageCount: res.document.pageCount,
        status: res.document.status,
        errorMessage: res.document.errorMessage,
        unreadablePages: res.document.unreadablePages,
        warnings: res.document.warnings,
        subjectId: res.document.subjectId,
      },
      ...pendingUploads,
    ];
    notifyUploads();
  }
  ensureStatusPolling();
  return res.document;
}

export async function deleteEducationDocument(id: string): Promise<void> {
  await apiJson('/api/v2/education/documents/' + id, { method: 'DELETE' });
  currentState = {
    ...currentState,
    documents: currentState.documents.filter((d) => d.id !== id),
  };
  pendingUploads = pendingUploads.filter((u) => u.id !== id);
  notify();
  notifyUploads();
}

export async function createDocumentCollection(name: string, documentIds: string[], subjectId?: string | null): Promise<DocumentCollection> {
  const res = await apiJson<{ ok: boolean; collection: DocumentCollection }>('/api/v2/education/collections', {
    method: 'POST',
    body: JSON.stringify({ name, documentIds, subjectId: subjectId ?? undefined }),
  });
  await refreshEducationState(true);
  return res.collection;
}

export async function analyzeCollection(id: string): Promise<DocumentCollection> {
  const res = await apiJson<{ ok: boolean; collection: DocumentCollection }>(
    `/api/v2/education/collections/${id}/analyze`,
    { method: 'POST' },
  );
  await refreshEducationState(true);
  return res.collection;
}

export async function runDeepResearch(query: string, subjectId?: string | null): Promise<DeepResearchReport> {
  const res = await apiJson<{ ok: boolean; report: DeepResearchReport }>('/api/v2/education/research/deep', {
    method: 'POST',
    body: JSON.stringify({ query, subjectId: subjectId ?? undefined }),
  });
  await refreshEducationState(true);
  return res.report;
}

export async function generateAssessment(params: {
  subjectId?: string | null;
  topic: string;
  format: QuestionFormat;
  marks: QuestionMarks;
  count: number;
}): Promise<AssessmentRecord> {
  const res = await apiJson<{ ok: boolean; assessment: AssessmentRecord }>('/api/v2/education/assessments/generate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshEducationState(true);
  return res.assessment;
}

export async function evaluateAssessmentAnswer(params: {
  assessmentId: string;
  questionId: string;
  userAnswer: string;
}): Promise<{ evaluation: AssessmentEvaluation; assessment: AssessmentRecord | null }> {
  const res = await apiJson<{
    ok: boolean;
    evaluation: AssessmentEvaluation;
    assessment: AssessmentRecord | null;
  }>('/api/v2/education/assessments/evaluate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshEducationState(true);
  return res;
}

export async function createManualRevisionCard(params: {
  subjectId?: string | null;
  concept: string;
  prompt: string;
  answer: string;
  importance?: 1 | 2 | 3;
  dueNow?: boolean;
}): Promise<RevisionCard> {
  const res = await apiJson<{ ok: boolean; card: RevisionCard }>('/api/v2/education/revision/card', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshEducationState(true);
  return res.card;
}

export async function reviewRevisionCard(cardId: string, quality: 0 | 1 | 2 | 3 | 4): Promise<{ summary: string; nextDueInDays: number }> {
  const res = await apiJson<{ ok: boolean; summary: string; nextDueInDays: number }>(
    '/api/v2/education/revision/review',
    {
      method: 'POST',
      body: JSON.stringify({ cardId, quality }),
    },
  );
  await refreshEducationState(true);
  return res;
}

export async function addStudyPlanItem(params: {
  subjectId?: string | null;
  title: string;
  kind: StudyPlanItem['kind'];
  scheduledDate: string;
  durationMinutes: number;
}): Promise<StudyPlanItem> {
  const res = await apiJson<{ ok: boolean; item: StudyPlanItem }>('/api/v2/education/planner/item', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshEducationState(true);
  return res.item;
}

export async function toggleStudyPlanItem(id: string, completed: boolean): Promise<void> {
  await apiJson(`/api/v2/education/planner/item/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ completed }),
  });
  await refreshEducationState(true);
}

export async function deleteStudyPlanItem(id: string): Promise<void> {
  await apiJson(`/api/v2/education/planner/item/${id}`, { method: 'DELETE' });
  await refreshEducationState(true);
}

export async function addExamCountdown(params: {
  subjectId?: string | null;
  title: string;
  examDate: string;
  notes?: string;
}): Promise<ExamCountdown> {
  const res = await apiJson<{ ok: boolean; exam: ExamCountdown }>('/api/v2/education/exams', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshEducationState(true);
  return res.exam;
}

export async function deleteExamCountdown(id: string): Promise<void> {
  await apiJson(`/api/v2/education/exams/${id}`, { method: 'DELETE' });
  await refreshEducationState(true);
}

export async function syncStudyPlannerCalendar(accessToken?: string | null, pushItemId?: string) {
  const res = await fetch('/api/v2/education/planner/sync-calendar', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ pushItemId }),
  });
  return (await res.json()) as {
    ok: boolean;
    authorized?: boolean;
    message?: string;
    error?: string;
    events?: Array<{ id: string; summary: string; start: string; end: string }>;
  };
}
