/**
 * VISION Education Mode — Shared TypeScript Types & Constants.
 * Reuses existing VISION routing, 23 brains, ElevenLabs TTS, embeddings,
 * Tesseract OCR, spatial holograms, and Google Calendar integration.
 */

export type TeachingStyle =
  | 'professor'
  | 'tutor'
  | 'socratic'
  | 'beginner'
  | 'exam_coach'
  | 'critical_thinking'
  | 'visual'
  | 'conversational'
  | 'research_supervisor';

export type AcademicLevel =
  | 'school'
  | 'undergraduate'
  | 'postgraduate'
  | 'research'
  | 'self_learner';

export type LearningDepth = 'concise' | 'balanced' | 'thorough' | 'rigorous';

export type CitationFormat = 'APA' | 'MLA' | 'Chicago' | 'Harvard' | 'InlinePage';

export type SourcePreference = 'docs_first' | 'balanced' | 'research_heavy';

export type AssessmentDifficulty = 'foundational' | 'standard' | 'university' | 'exam_hard';

export type RevisionFrequency = 'light' | 'balanced' | 'intensive' | 'exam_sprint';

export type MasteryStatus =
  | 'not_started'
  | 'in_progress'
  | 'needs_revision'
  | 'understood';

export type TeachingAction =
  | 'teach'
  | 'explain_prerequisite'
  | 'example'
  | 'check'
  | 'revise'
  | 'advance';

export type EducationWorkspaceTab =
  | 'dashboard'
  | 'subjects'
  | 'library'
  | 'lessons'
  | 'research'
  | 'questions'
  | 'assessments'
  | 'planner'
  | 'progress'
  | 'revision'
  | 'settings';

export type DocumentUploadStatus = 'reading' | 'ocr' | 'indexed' | 'failed';

export type SupportedDocType =
  | 'pdf'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'txt'
  | 'md'
  | 'csv'
  | 'image';

export interface TeachingStyleMeta {
  id: TeachingStyle;
  label: string;
  shortDesc: string;
  defaultForKeywords: string[];
}

export const TEACHING_STYLES: TeachingStyleMeta[] = [
  {
    id: 'professor',
    label: 'Professor',
    shortDesc: 'Structured university lecturer with theory, lineage, and academic rigor.',
    defaultForKeywords: ['psychology', 'sociology', 'philosophy', 'history', 'literature', 'law', 'political'],
  },
  {
    id: 'tutor',
    label: 'Tutor',
    shortDesc: 'Patient one-on-one guide balancing explanation with guided practice.',
    defaultForKeywords: ['mathematics', 'math', 'statistics', 'accounting', 'finance', 'economics'],
  },
  {
    id: 'socratic',
    label: 'Socratic',
    shortDesc: 'Teaches through targeted questions that lead you to discover principles.',
    defaultForKeywords: ['ethics', 'logic', 'debate', 'critical'],
  },
  {
    id: 'beginner',
    label: 'Beginner',
    shortDesc: 'Zero-jargon intuition first, everyday analogies, slow conceptual build.',
    defaultForKeywords: ['basics', 'intro', 'beginner', 'scratch', 'from start'],
  },
  {
    id: 'exam_coach',
    label: 'Exam Coach',
    shortDesc: 'High-yield structure, mark-scheme framing, worked answers, recall drills.',
    defaultForKeywords: ['exam', 'test', 'midterm', 'final', 'viva', 'board', 'upsc', 'gate'],
  },
  {
    id: 'critical_thinking',
    label: 'Critical Thinking',
    shortDesc: 'Weighs competing theories, evidence quality, assumptions, and limits.',
    defaultForKeywords: ['critique', 'theory', 'policy', 'debate', 'analysis'],
  },
  {
    id: 'visual',
    label: 'Visual',
    shortDesc: 'Mental models, spatial metaphors, diagrams, and 3D hologram links.',
    defaultForKeywords: ['anatomy', 'biology', 'neuroscience', 'brain', 'chemistry', 'atom', 'astronomy', 'physics', 'solar', 'geometry'],
  },
  {
    id: 'conversational',
    label: 'Conversational',
    shortDesc: 'Natural spoken-style teaching built for listening and dialogue.',
    defaultForKeywords: ['talk', 'chat', 'casual', 'listen', 'hinglish'],
  },
  {
    id: 'research_supervisor',
    label: 'Research Supervisor',
    shortDesc: 'Methodology, literature gaps, hypotheses, citations, and scholarly rigor.',
    defaultForKeywords: ['thesis', 'paper', 'dissertation', 'research', 'literature review', 'methodology'],
  },
];

export interface EducationSettings {
  autoTeaching: boolean;
  autoSwitch: boolean;
  defaultStyle: TeachingStyle;
  depth: LearningDepth;
  academicLevel: AcademicLevel;
  language: string;
  sourcePreference: SourcePreference;
  citationFormat: CitationFormat;
  assessmentDifficulty: AssessmentDifficulty;
  revisionFrequency: RevisionFrequency;
  voiceEnabled: boolean;
  voiceSpeed: number; // 0.7..1.4
  visualsEnabled: boolean;
  autoWebResearch: boolean;
  updatedAt: string;
}

export const DEFAULT_EDUCATION_SETTINGS: EducationSettings = {
  autoTeaching: true,
  autoSwitch: true,
  defaultStyle: 'professor',
  depth: 'balanced',
  academicLevel: 'undergraduate',
  language: 'English',
  sourcePreference: 'docs_first',
  citationFormat: 'APA',
  assessmentDifficulty: 'university',
  revisionFrequency: 'balanced',
  voiceEnabled: true,
  voiceSpeed: 1.0,
  visualsEnabled: true,
  autoWebResearch: true,
  updatedAt: new Date(0).toISOString(),
};

export interface CourseLesson {
  id: string;
  title: string;
  objective: string;
  keyConcepts: string[];
  prerequisites: string[];
  estimatedMinutes: number;
  status: MasteryStatus;
  summary?: string;
  visualPreset?: string | null;
  completedAt?: string | null;
  lastStudiedAt?: string | null;
}

export interface CourseUnit {
  id: string;
  index: number;
  title: string;
  description: string;
  lessons: CourseLesson[];
}

export interface TeachingControllerState {
  currentUnitId: string | null;
  currentLessonId: string | null;
  currentConcept: string;
  pendingDetourReturn: string | null;
  nextAction: TeachingAction;
  consecutiveCorrect: number;
  consecutiveMisses: number;
  understandingChecksAsked: number;
  lastCheckQuestion: string | null;
  lastAnswerSummary: string | null;
  pausedAtIso: string | null;
}

export interface LessonMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  styleUsed?: TeachingStyle;
  action?: TeachingAction;
  sourceLabels?: Array<'document' | 'background' | 'web_research'>;
  citations?: EducationCitation[];
  visualSuggestion?: { preset: string; label: string } | null;
  provider?: 'nvidia' | 'openrouter';
  model?: string;
  fallbackUsed?: boolean;
  viaVoice?: boolean;
  isError?: boolean;
}

export interface LearningSubject {
  id: string;
  title: string;
  discipline: string;
  goal: string;
  teachingStyle: TeachingStyle;
  academicLevel: AcademicLevel;
  examDate: string | null;
  units: CourseUnit[];
  controller: TeachingControllerState;
  messages: LessonMessage[];
  weakConcepts: string[];
  mistakes: Array<{
    id: string;
    concept: string;
    userAnswer: string;
    correction: string;
    createdAt: string;
  }>;
  documentIds: string[];
  collectionId: string | null;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
}

export interface DocumentChunk {
  id: string;
  docId: string;
  pageNumber: number; // 1-based page/slide/sheet index
  sectionLabel: string;
  text: string;
  isTable: boolean;
  ocrConfidence?: number | null;
  embedding: number[];
}

export interface EducationDocument {
  id: string;
  name: string;
  type: SupportedDocType;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  status: DocumentUploadStatus;
  errorMessage: string | null;
  unreadablePages: number[];
  warnings: string[];
  ocrUsed: boolean;
  tableCount: number;
  chunkCount: number;
  subjectId: string | null;
  collectionIds: string[];
  summary: string;
  headings: string[];
  uploadedAt: string;
  indexedAt: string | null;
}

export interface DocumentCollectionAnalysis {
  analyzedAt: string;
  commonTopics: string[];
  uniqueTopicsByDoc: Array<{ docId: string; docName: string; topics: string[] }>;
  gaps: string[];
  overlaps: string[];
  coverageNote: string;
}

export interface DocumentCollection {
  id: string;
  name: string;
  subjectId: string | null;
  documentIds: string[];
  analysis: DocumentCollectionAnalysis | null;
  createdAt: string;
  updatedAt: string;
}

export interface EducationCitation {
  id: string;
  kind: 'document' | 'web_research';
  title: string;
  url?: string | null;
  doi?: string | null;
  pageNumber?: number | null;
  docName?: string | null;
  publisher?: string | null;
  year?: string | null;
  snippet?: string | null;
  verified: boolean;
}

export interface DeepResearchSubquestion {
  question: string;
  findings: string;
  sources: EducationCitation[];
}

export interface DeepResearchReport {
  id: string;
  subjectId: string | null;
  query: string;
  status: 'running' | 'completed' | 'limited' | 'failed';
  notice: string | null;
  subquestions: DeepResearchSubquestion[];
  agreements: string[];
  disagreements: string[];
  reportMarkdown: string;
  references: EducationCitation[];
  createdAt: string;
  completedAt: string | null;
}

export type QuestionFormat =
  | 'mcq'
  | 'short'
  | 'long'
  | 'essay'
  | 'application'
  | 'case_study'
  | 'numerical'
  | 'viva';

export type QuestionMarks = 1 | 2 | 5 | 10 | 15;

export interface AssessmentQuestion {
  id: string;
  subjectId: string | null;
  topic: string;
  format: QuestionFormat;
  marks: QuestionMarks;
  prompt: string;
  options?: string[]; // for MCQ
  correctOptionIndex?: number;
  rubricPoints: string[];
  sourceNote: string;
  createdAt: string;
}

export interface AssessmentEvaluation {
  questionId: string;
  userAnswer: string;
  awardedMarks: number;
  maxMarks: number;
  rationale: string;
  missingPoints: string[];
  mistakes: string[];
  modelAnswer: string;
  evaluatedAt: string;
}

export interface AssessmentRecord {
  id: string;
  subjectId: string | null;
  title: string;
  difficulty: AssessmentDifficulty;
  questions: AssessmentQuestion[];
  evaluations: AssessmentEvaluation[];
  totalAwarded: number;
  totalMax: number;
  createdAt: string;
  completedAt: string | null;
  disclaimer: string;
}

export interface RevisionCard {
  id: string;
  subjectId: string | null;
  subjectTitle: string;
  concept: string;
  prompt: string;
  answer: string;
  sourceRef: string;
  status: MasteryStatus;
  importance: 1 | 2 | 3; // 3 = critical / exam-high-yield
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  lapseCount: number;
  lastQuality: number | null;
  lastReviewedAt: string | null;
  dueAt: string;
  createdAt: string;
}

export interface StudyPlanItem {
  id: string;
  subjectId: string | null;
  title: string;
  kind: 'lesson' | 'revision' | 'assessment' | 'reading' | 'exam';
  scheduledDate: string; // YYYY-MM-DD
  durationMinutes: number;
  completed: boolean;
  calendarEventId?: string | null;
  createdAt: string;
}

export interface ExamCountdown {
  id: string;
  subjectId: string | null;
  title: string;
  examDate: string; // YYYY-MM-DD
  notes: string;
  createdAt: string;
}

export interface EducationStateSnapshot {
  settings: EducationSettings;
  subjects: LearningSubject[];
  activeSubjectId: string | null;
  documents: EducationDocument[];
  collections: DocumentCollection[];
  researchReports: DeepResearchReport[];
  questionBank: AssessmentQuestion[];
  assessments: AssessmentRecord[];
  revisionCards: RevisionCard[];
  studyPlan: StudyPlanItem[];
  exams: ExamCountdown[];
  lastUpdatedAt: string;
}

export interface ChatUploadItem {
  id: string;
  name: string;
  type: SupportedDocType;
  sizeBytes: number;
  pageCount: number;
  status: DocumentUploadStatus;
  errorMessage: string | null;
  unreadablePages: number[];
  warnings: string[];
  subjectId: string | null;
}

export interface EducationIntentResult {
  intent:
    | 'enter_education'
    | 'exit_education'
    | 'borderline_quick_explain'
    | 'continue_lesson'
    | 'normal';
  confidence: number;
  detectedTopic: string | null;
  suggestedStyle: TeachingStyle;
  reason: string;
  hasAcademicDocCue: boolean;
}

export function createEmptyEducationState(): EducationStateSnapshot {
  return {
    settings: { ...DEFAULT_EDUCATION_SETTINGS, updatedAt: new Date().toISOString() },
    subjects: [],
    activeSubjectId: null,
    documents: [],
    collections: [],
    researchReports: [],
    questionBank: [],
    assessments: [],
    revisionCards: [],
    studyPlan: [],
    exams: [],
    lastUpdatedAt: new Date().toISOString(),
  };
}
