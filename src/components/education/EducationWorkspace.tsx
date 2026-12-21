/**
 * VISION Education Mode — Full Crimson/Charcoal Learning Workspace.
 *
 * Covers all 11 workspace views while keeping the live teaching conversation
 * centered in Active Lessons and offering 1-click start from Dashboard.
 * Strictly reuses ElevenLabs TTS, existing 3D spatialStore/HologramViewport,
 * local embeddings/OCR ingestion, and Google Calendar when authorized.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileSearch,
  FolderOpen,
  GraduationCap,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  Orbit,
  Pause,
  Plus,
  RotateCcw,
  Settings,
  Square,
  Trash2,
  TrendingUp,
  Volume2,
  X,
} from 'lucide-react';
import {
  TEACHING_STYLES,
  type EducationStateSnapshot,
  type EducationWorkspaceTab,
  type LessonMessage,
  type MasteryStatus,
  type QuestionFormat,
  type QuestionMarks,
  type TeachingStyle,
} from '../../types/education';
import {
  addExamCountdown,
  addStudyPlanItem,
  analyzeCollection,
  clearChatUploadChips,
  createDocumentCollection,
  createManualRevisionCard,
  createSubject,
  deleteEducationDocument,
  deleteExamCountdown,
  deleteStudyPlanItem,
  deleteSubject,
  evaluateAssessmentAnswer,
  generateAssessment,
  generatePathway,
  getReadyUploadedDocIds,
  refreshEducationState,
  reviewRevisionCard,
  runDeepResearch,
  sendEducationTurn,
  subscribeEducationState,
  syncStudyPlannerCalendar,
  toggleStudyPlanItem,
  updateSubject,
} from '../../services/education/educationClient';
import { sanitizeForSpeech } from '../../services/responseSanitizer';
import { spatialStore } from '../../services/spatial/spatialStore';
import type { HologramPresetId } from '../../services/spatial/hologramModels';
import { MessageMarkdown } from '../chat/MessageMarkdown';
import { ChatDropZone, ChatUploadButton, ChatUploadChips } from './ChatUploadBar';
import { EducationSettingsView } from './EducationSettingsView';

interface EducationWorkspaceProps {
  open: boolean;
  initialTab?: EducationWorkspaceTab;
  initialSubjectId?: string | null;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
  onClose: (savePaused?: boolean) => void;
  embedded?: boolean;
}

const NAV_TABS: Array<{ id: EducationWorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'lessons', label: 'Active Lessons', icon: GraduationCap },
  { id: 'subjects', label: 'My Subjects', icon: BookOpen },
  { id: 'library', label: 'Document Library', icon: FolderOpen },
  { id: 'research', label: 'Deep Research', icon: FileSearch },
  { id: 'questions', label: 'Question Bank', icon: HelpCircle },
  { id: 'assessments', label: 'Assessments', icon: ClipboardCheck },
  { id: 'planner', label: 'Planner', icon: Calendar },
  { id: 'progress', label: 'Progress', icon: TrendingUp },
  { id: 'revision', label: 'Revision', icon: RotateCcw },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const STATUS_LABEL: Record<MasteryStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  needs_revision: 'Needs revision',
  understood: 'Understood',
};

const STATUS_COLOR: Record<MasteryStatus, string> = {
  not_started: 'text-[#71717A]',
  in_progress: 'text-amber-300',
  needs_revision: 'text-red-300',
  understood: 'text-emerald-300',
};

function subjectProgressPct(subject: EducationStateSnapshot['subjects'][number]): number {
  const all = subject.units.flatMap((u) => u.lessons);
  if (all.length === 0) return 0;
  return Math.round((all.filter((l) => l.status === 'understood').length / all.length) * 100);
}

export const EducationWorkspace: React.FC<EducationWorkspaceProps> = ({
  open,
  initialTab = 'dashboard',
  initialSubjectId,
  initialPrompt,
  onConsumeInitialPrompt,
  onClose,
  embedded = false,
}) => {
  const [tab, setTab] = useState<EducationWorkspaceTab>(initialTab);
  const [state, setState] = useState<EducationStateSnapshot | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active lesson chat composer
  const [lessonDraft, setLessonDraft] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // ElevenLabs spoken lesson playback
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);

  // Forms
  const [newSubjectTitle, setNewSubjectTitle] = useState('');
  const [newSubjectGoal, setNewSubjectGoal] = useState('');
  const [newSubjectExam, setNewSubjectExam] = useState('');
  const [newColName, setNewColName] = useState('');
  const [selectedColDocs, setSelectedColDocs] = useState<string[]>([]);
  const [researchQuery, setResearchQuery] = useState('');
  const [asmtTopic, setAsmtTopic] = useState('');
  const [asmtFormat, setAsmtFormat] = useState<QuestionFormat>('short');
  const [asmtMarks, setAsmtMarks] = useState<QuestionMarks>(5);
  const [asmtCount, setAsmtCount] = useState(3);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [planTitle, setPlanTitle] = useState('');
  const [planDate, setPlanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [planMinutes, setPlanMinutes] = useState(45);
  const [planKind, setPlanKind] = useState<'lesson' | 'revision' | 'assessment' | 'reading'>('lesson');
  const [examTitle, setExamTitle] = useState('');
  const [examDate, setExamDate] = useState('');
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const [revealedCardId, setRevealedCardId] = useState<string | null>(null);
  const [newCardConcept, setNewCardConcept] = useState('');
  const [newCardPrompt, setNewCardPrompt] = useState('');
  const [newCardAnswer, setNewCardAnswer] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    const unsub = subscribeEducationState(setState);
    if (open) void refreshEducationState(true);
    return unsub;
  }, [open]);

  useEffect(() => {
    if (!open || !initialSubjectId) return;
    void updateSubject(initialSubjectId, { setActive: true }).catch(() => {});
  }, [open, initialSubjectId]);

  const activeSubject = useMemo(() => {
    if (!state) return null;
    return state.subjects.find((s) => s.id === state.activeSubjectId) ?? state.subjects[0] ?? null;
  }, [state]);

  const dueCards = useMemo(() => {
    if (!state) return [];
    const nowMs = Date.now();
    return state.revisionCards.filter((c) => {
      const ms = Date.parse(c.dueAt);
      return !Number.isFinite(ms) || ms <= nowMs + 1000;
    });
  }, [state]);

  const showNotice = useCallback((msg: string) => {
    setErrorMsg(null);
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 4000);
  }, []);

  const stopSpeaking = useCallback(() => {
    speakAbortRef.current?.abort();
    speakAbortRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeakingMsgId(null);
  }, []);

  useEffect(() => () => stopSpeaking(), [stopSpeaking]);

  const speakLessonMessage = async (msg: LessonMessage) => {
    if (speakingMsgId === msg.id) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    const ctrl = new AbortController();
    speakAbortRef.current = ctrl;
    setSpeakingMsgId(msg.id);
    try {
      const clean = sanitizeForSpeech(msg.content).slice(0, 700);
      if (!clean) {
        stopSpeaking();
        return;
      }
      const res = await fetch('/api/voice/elevenlabs/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'ElevenLabs voice is not configured. Set ELEVENLABS_API_KEY in Settings.');
      }
      const blob = await res.blob();
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.playbackRate = state?.settings.voiceSpeed ?? 1.0;
      audio.onended = () => stopSpeaking();
      audio.onerror = () => stopSpeaking();
      audio.src = url;
      await audio.play();
    } catch (err) {
      if (ctrl.signal.aborted) return;
      stopSpeaking();
      setErrorMsg(err instanceof Error ? err.message : 'Spoken playback failed.');
    }
  };

  const handleSendLesson = useCallback(
    async (textOverride?: string, options?: { subjectId?: string | null; topicHint?: string }) => {
      const clean = (textOverride ?? lessonDraft).trim();
      if (!clean || busy) return;
      setBusy('Teaching…');
      setErrorMsg(null);
      if (!textOverride) setLessonDraft('');
      try {
        const readyDocIds = getReadyUploadedDocIds();
        await sendEducationTurn({
          subjectId: options?.subjectId !== undefined ? options.subjectId : activeSubject?.id ?? null,
          topicHint: options?.topicHint,
          message: clean,
          style: activeSubject?.teachingStyle,
          documentIds: readyDocIds,
        });
        if (readyDocIds.length > 0) clearChatUploadChips();
        setTab('lessons');
        window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to reach teacher.');
      } finally {
        setBusy(null);
      }
    },
    [activeSubject?.id, activeSubject?.teachingStyle, busy, lessonDraft],
  );

  // Carry auto-switched first message directly into the lesson with zero extra confirmation
  const consumedPromptRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !initialPrompt || consumedPromptRef.current === initialPrompt) return;
    consumedPromptRef.current = initialPrompt;
    onConsumeInitialPrompt?.();
    setTab('lessons');
    void handleSendLesson(initialPrompt, { subjectId: initialSubjectId ?? null });
  }, [open, initialPrompt, initialSubjectId, onConsumeInitialPrompt, handleSendLesson]);

  if (!open) return null;

  const handleCreateSubjectAndMap = async () => {
    if (!newSubjectTitle.trim()) return;
    setBusy('Creating course pathway…');
    setErrorMsg(null);
    try {
      const subj = await createSubject({
        title: newSubjectTitle.trim(),
        goal: newSubjectGoal.trim() || undefined,
        examDate: newSubjectExam || null,
      });
      setNewSubjectTitle('');
      setNewSubjectGoal('');
      setNewSubjectExam('');
      try {
        await generatePathway({ subjectId: subj.id });
        showNotice(`Created "${subj.title}" with a university course map.`);
      } catch (err) {
        showNotice(`Created "${subj.title}". Course map skipped: ${err instanceof Error ? err.message : 'no AI key'}`);
      }
      setTab('lessons');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create subject.');
    } finally {
      setBusy(null);
    }
  };

  const handleVisualize = (preset: string, label: string) => {
    spatialStore.updateObject({ preset: preset as HologramPresetId });
    spatialStore.setMode('hologram', `Visualizing ${label} from Education Mode`);
    onClose(false);
  };

  const handlePauseAndExit = async () => {
    stopSpeaking();
    if (activeSubject) {
      await updateSubject(activeSubject.id, { pauseLesson: true }).catch(() => {});
    }
    onClose(true);
  };

  return (
    <div className={embedded ? 'relative flex h-full w-full overflow-hidden bg-[#050507] text-[#F2F2F5]' : 'fixed inset-0 z-50 flex bg-[#050507] text-[#F2F2F5]'}>
      {/* Left Sidebar Navigation */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-white/[0.068] bg-[#08080B] md:flex">
        <div className="flex h-14 items-center justify-between border-b border-white/[0.068] px-4">
          <div className="flex items-center gap-2">
            <GraduationCap className="h-4 w-4 text-[#EF4444]" />
            <span className="text-[13px] font-semibold tracking-tight text-[#F2F2F5]">
              Education
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handlePauseAndExit()}
            title="Return to normal mode"
            aria-label="Close Education Mode"
            className="rounded-lg p-1 text-[#8B8B96] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
          {NAV_TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const badge =
              item.id === 'revision' && dueCards.length > 0
                ? String(dueCards.length)
                : item.id === 'library' && (state?.documents.length ?? 0) > 0
                  ? String(state!.documents.length)
                  : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition whitespace-nowrap ${
                  active
                    ? 'bg-[#DC2626]/16 font-medium text-[#F2F2F5]'
                    : 'text-[#9A9AA6] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#EF4444]' : 'text-[#6E6E78]'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {badge && (
                  <span className="font-mono text-[10.5px] tabular-nums text-[#FCA5A5]">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.068] p-3">
          <button
            type="button"
            onClick={() => void handlePauseAndExit()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-[#DC2626]/45"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#EF4444]" />
            <span>Back to normal</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.068] bg-[#07070A] px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => void handlePauseAndExit()}
              className="md:hidden rounded-lg border border-white/[0.09] p-1.5 text-[#D4D4DC]"
              aria-label="Back to normal chat"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <h1 className="truncate text-[14.5px] font-semibold text-[#F2F2F5]">
              {NAV_TABS.find((t) => t.id === tab)?.label}
            </h1>
            {activeSubject && tab === 'lessons' && (
              <span className="hidden sm:inline truncate text-[12px] text-[#8B8B96]">
                · {activeSubject.title}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {busy && (
              <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[#D4D4DC]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EF4444]" />
                <span className="hidden sm:inline">{busy}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => void handlePauseAndExit()}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[12px] text-[#D4D4DC] hover:border-[#DC2626]/45"
            >
              <Pause className="h-3 w-3 text-[#EF4444]" />
              <span>Pause lesson</span>
            </button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex gap-1 overflow-x-auto border-b border-white/[0.068] bg-[#08080B] px-3 py-2 md:hidden">
          {NAV_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-[11.5px] whitespace-nowrap ${
                tab === item.id ? 'bg-[#DC2626] text-white font-medium' : 'text-[#9A9AA6]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Notices */}
        {(notice || errorMsg) && (
          <div
            role={errorMsg ? 'alert' : 'status'}
            className={`shrink-0 flex items-center justify-between gap-3 border-b px-5 py-2 text-[12px] ${
              errorMsg
                ? 'border-red-500/25 bg-red-950/35 text-red-100'
                : 'border-emerald-500/20 bg-emerald-950/25 text-emerald-100'
            }`}
          >
            <span>{errorMsg || notice}</span>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setNotice(null);
              }}
              className="text-white/70 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* VIEW CONTENT */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {/* 1. DASHBOARD */}
          {tab === 'dashboard' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-5xl space-y-6">
                <div className="rounded-xl border border-[#DC2626]/25 bg-[#0D090B] p-6">
                  <p className="text-[11.5px] font-medium text-[#FCA5A5]">Personal teacher</p>
                  <h2 className="mt-1 text-[24px] font-semibold tracking-tight text-[#F2F2F5]">
                    What would you like to master today?
                  </h2>
                  <p className="mt-1.5 max-w-2xl text-[13px] text-[#9A9AA6]">
                    Start any subject from scratch, upload your PDF/DOCX/PPTX/XLSX or scanned notes, or resume strictly from your saved lesson position.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setTab('lessons')}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2 text-[12.5px] font-medium text-white transition hover:bg-[#EF4444]"
                    >
                      <GraduationCap className="h-4 w-4" />
                      <span>{activeSubject ? `Continue ${activeSubject.title}` : 'Start a lesson'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('subjects')}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#121218] px-4 py-2 text-[12.5px] font-medium text-[#E4E4EA] hover:border-[#DC2626]/45"
                    >
                      <Plus className="h-4 w-4 text-[#EF4444]" />
                      <span>New subject & pathway</span>
                    </button>
                    <ChatUploadButton
                      label="Upload notes"
                      onUploaded={(_, name) => showNotice(`Uploaded "${name}" — indexing in background.`)}
                      onError={setErrorMsg}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#121218] px-4 py-2 text-[12.5px] font-medium text-[#E4E4EA] hover:border-[#DC2626]/45"
                    />
                  </div>
                </div>

                {/* Quick 1-click subjects */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard label="Subjects" value={state?.subjects.length ?? 0} onClick={() => setTab('subjects')} />
                  <StatCard label="Documents indexed" value={state?.documents.filter((d) => d.status === 'indexed').length ?? 0} onClick={() => setTab('library')} />
                  <StatCard label="Revision due today" value={dueCards.length} accent={dueCards.length > 0} onClick={() => setTab('revision')} />
                  <StatCard label="Research reports" value={state?.researchReports.length ?? 0} onClick={() => setTab('research')} />
                </div>

                {(state?.subjects.length ?? 0) === 0 ? (
                  <div className="rounded-xl border border-white/[0.068] bg-[#0B0B10] p-6">
                    <h3 className="text-[14px] font-medium text-[#F2F2F5]">Start with a prompt</h3>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[
                        'Teach me psychology from the start',
                        'Teach me macroeconomics for undergraduate exams',
                        'Explain how human neurons and synapses work visually',
                        'Teach me research methodology step by step',
                      ].map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void handleSendLesson(prompt, { subjectId: null })}
                          className="rounded-lg border border-white/[0.075] bg-[#111117] px-3.5 py-2.5 text-left text-[12.5px] text-[#D4D4DC] transition hover:border-[#DC2626]/45 hover:text-white"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <h3 className="text-[14px] font-medium text-[#F2F2F5]">Active subjects</h3>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {state!.subjects.map((s) => {
                        const pct = subjectProgressPct(s);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              void updateSubject(s.id, { setActive: true });
                              setTab('lessons');
                            }}
                            className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 text-left transition hover:border-[#DC2626]/45"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-[14px] font-semibold text-[#F2F2F5]">
                                  {s.title}
                                </div>
                                <div className="mt-0.5 text-[11.5px] text-[#8B8B96]">
                                  {s.academicLevel} · {s.teachingStyle.replace('_', ' ')}
                                </div>
                              </div>
                              <span className="font-mono text-[12px] tabular-nums text-[#FCA5A5]">
                                {pct}%
                              </span>
                            </div>
                            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                              <div className="h-full bg-[#DC2626]" style={{ width: `${pct}%` }} />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. ACTIVE LESSONS (Centered teaching conversation + live course sidebar) */}
          {tab === 'lessons' && (
            <div className="flex h-full min-h-0">
              <ChatDropZone
                subjectId={activeSubject?.id ?? null}
                onUploaded={(_, name) => showNotice(`Attached "${name}" — indexing for page-cited lessons.`)}
                onError={setErrorMsg}
                className="flex min-w-0 flex-1 flex-col"
              >
                {/* Style & subject bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.068] bg-[#08080C] px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <select
                      aria-label="Active subject"
                      value={activeSubject?.id ?? ''}
                      onChange={(e) => {
                        if (e.target.value) void updateSubject(e.target.value, { setActive: true });
                      }}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[12px] text-[#F2F2F5] outline-none"
                    >
                      {(!state || state.subjects.length === 0) && (
                        <option value="">New topic (auto-created)</option>
                      )}
                      {state?.subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Teaching style"
                      value={activeSubject?.teachingStyle ?? state?.settings.defaultStyle ?? 'professor'}
                      onChange={(e) => {
                        if (activeSubject) {
                          void updateSubject(activeSubject.id, { teachingStyle: e.target.value as TeachingStyle });
                        }
                      }}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[12px] text-[#E4E4EA] outline-none"
                    >
                      {TEACHING_STYLES.map((st) => (
                        <option key={st.id} value={st.id}>
                          Style: {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {activeSubject && activeSubject.units.length === 0 && (
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setBusy('Mapping course…');
                        void generatePathway({ subjectId: activeSubject.id })
                          .then(() => showNotice('Course pathway generated.'))
                          .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Failed.'))
                          .finally(() => setBusy(null));
                      }}
                      className="rounded-lg border border-[#DC2626]/35 bg-[#190A0C] px-2.5 py-1 text-[11.5px] font-medium text-[#FCA5A5] hover:bg-[#DC2626]/20"
                    >
                      Build course map
                    </button>
                  )}
                </div>

                {/* Conversation transcript */}
                <div className="flex-1 overflow-y-auto px-5 py-6">
                  <div className="mx-auto max-w-3xl space-y-6">
                    {(!activeSubject || activeSubject.messages.length === 0) && (
                      <div className="rounded-xl border border-white/[0.068] bg-[#0B0B10] p-6 text-center">
                        <GraduationCap className="mx-auto h-7 w-7 text-[#EF4444]" />
                        <h3 className="mt-2.5 text-[16px] font-semibold text-[#F2F2F5]">
                          {activeSubject ? `Ready to teach ${activeSubject.title}` : 'Tell VISION what you want to learn'}
                        </h3>
                        <p className="mx-auto mt-1 max-w-md text-[12.5px] text-[#8B8B96]">
                          Drop PDF, DOCX, PPTX, XLSX, or scanned notes directly into this pane, or start typing your learning goal below.
                        </p>
                      </div>
                    )}

                    {activeSubject?.messages.map((msg) => {
                      const isUser = msg.role === 'user';
                      return (
                        <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#71717A]">
                            <span className={isUser ? '' : 'font-medium text-[#E4E4EA]'}>
                              {isUser ? 'You' : 'VISION Teacher'}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">{msg.timestamp}</span>
                            {!isUser && msg.styleUsed && (
                              <>
                                <span>·</span>
                                <span>{msg.styleUsed.replace('_', ' ')}</span>
                              </>
                            )}
                            {!isUser && msg.provider && (
                              <>
                                <span>·</span>
                                <span>{msg.provider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'}</span>
                              </>
                            )}
                          </div>

                          {isUser ? (
                            <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#16161F] px-4 py-2.5 text-[13.5px] leading-relaxed text-[#F2F2F5] whitespace-pre-wrap">
                              {msg.content}
                            </div>
                          ) : (
                            <div className="w-full max-w-[95%] rounded-xl border border-white/[0.068] bg-[#0B0B10] px-4 py-3.5 text-[#E4E4EA]">
                              <MessageMarkdown content={msg.content} compact />

                              {/* Verified provenance & citations */}
                              {msg.citations && msg.citations.length > 0 && (
                                <div className="mt-3 border-t border-white/[0.06] pt-2.5 space-y-1 text-[11.5px] text-[#9A9AA6]">
                                  <div className="font-medium text-[#D4D4DC]">Verified sources</div>
                                  {msg.citations.map((cit) => (
                                    <div key={cit.id} className="flex items-start gap-2">
                                      <span className="shrink-0 text-[#FCA5A5]">
                                        {cit.kind === 'document' ? `[Doc p.${cit.pageNumber ?? '?'}]` : '[Web]'}
                                      </span>
                                      {cit.url ? (
                                        <a
                                          href={cit.url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 text-[#D4D4DC] hover:text-white underline underline-offset-2"
                                        >
                                          <span className="truncate max-w-[420px]">{cit.title}</span>
                                          <ExternalLink className="h-3 w-3 shrink-0" />
                                        </a>
                                      ) : (
                                        <span className="truncate">{cit.docName || cit.title}</span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Lesson actions: ElevenLabs speak + 3D visualize */}
                              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                                {state?.settings.voiceEnabled !== false && (
                                  <button
                                    type="button"
                                    onClick={() => void speakLessonMessage(msg)}
                                    className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] px-2.5 py-1 text-[11.5px] text-[#D4D4DC] hover:border-[#DC2626]/45 hover:text-white"
                                  >
                                    {speakingMsgId === msg.id ? (
                                      <Square className="h-3 w-3 fill-current text-[#EF4444]" />
                                    ) : (
                                      <Volume2 className="h-3 w-3 text-[#EF4444]" />
                                    )}
                                    <span>{speakingMsgId === msg.id ? 'Stop voice' : 'Speak lesson'}</span>
                                  </button>
                                )}
                                {msg.visualSuggestion && (
                                  <button
                                    type="button"
                                    onClick={() => handleVisualize(msg.visualSuggestion!.preset, msg.visualSuggestion!.label)}
                                    className="inline-flex items-center gap-1.5 rounded-md border border-[#DC2626]/35 bg-[#180A0C] px-2.5 py-1 text-[11.5px] text-[#FCA5A5] hover:bg-[#DC2626]/20"
                                  >
                                    <Orbit className="h-3 w-3" />
                                    <span>Visualize {msg.visualSuggestion.label} in 3D</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div ref={chatEndRef} />
                  </div>
                </div>

                {/* Composer + Uploads */}
                <div className="shrink-0 border-t border-white/[0.068] bg-[#07070A] px-4 py-3">
                  <div className="mx-auto max-w-3xl">
                    <ChatUploadChips compact />
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSendLesson();
                      }}
                      className="flex items-end gap-2 rounded-xl border border-white/[0.09] bg-[#0D0D12] px-3 py-2 focus-within:border-[#DC2626]/55"
                    >
                      <ChatUploadButton
                        subjectId={activeSubject?.id ?? null}
                        onUploaded={(_, name) => showNotice(`Uploaded "${name}" — indexing now.`)}
                        onError={setErrorMsg}
                      />
                      <textarea
                        rows={1}
                        value={lessonDraft}
                        onChange={(e) => setLessonDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleSendLesson();
                          }
                        }}
                        disabled={Boolean(busy)}
                        placeholder="Ask a question, answer the check, take a detour, or say 'next'…"
                        className="min-h-[24px] max-h-[120px] flex-1 resize-none bg-transparent text-[13.5px] text-[#F2F2F5] placeholder-[#646470] outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!lessonDraft.trim() || Boolean(busy)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#DC2626] text-white transition hover:bg-[#EF4444] disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                    </form>
                  </div>
                </div>
              </ChatDropZone>

              {/* Right Course Map Panel */}
              {activeSubject && activeSubject.units.length > 0 && (
                <aside className="hidden w-72 shrink-0 overflow-y-auto border-l border-white/[0.068] bg-[#08080B] p-4 lg:block">
                  <div className="text-[12px] font-semibold text-[#F2F2F5]">Course pathway</div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-[#8B8B96]">
                    {subjectProgressPct(activeSubject)}% understood
                  </div>
                  <div className="mt-4 space-y-4">
                    {activeSubject.units.map((unit) => (
                      <div key={unit.id} className="space-y-1.5">
                        <div className="text-[11.5px] font-medium text-[#D4D4DC]">
                          Unit {unit.index}: {unit.title}
                        </div>
                        {unit.lessons.map((lesson) => {
                          const isCurrent = lesson.id === activeSubject.controller.currentLessonId;
                          return (
                            <button
                              key={lesson.id}
                              type="button"
                              onClick={() => {
                                void updateSubject(activeSubject.id, {
                                  lessonId: lesson.id,
                                  lessonStatus: lesson.status === 'not_started' ? 'in_progress' : lesson.status,
                                });
                              }}
                              className={`block w-full rounded-lg border px-2.5 py-2 text-left text-[11.5px] transition ${
                                isCurrent
                                  ? 'border-[#DC2626]/55 bg-[#180A0C] text-[#F2F2F5]'
                                  : 'border-white/[0.06] bg-[#0D0D12] text-[#B4B4BE] hover:border-white/[0.14]'
                              }`}
                            >
                              <div className="font-medium leading-snug">{lesson.title}</div>
                              <div className={`mt-0.5 text-[10.5px] ${STATUS_COLOR[lesson.status]}`}>
                                {STATUS_LABEL[lesson.status]}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </aside>
              )}
            </div>
          )}

          {/* 3. MY SUBJECTS */}
          {tab === 'subjects' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl space-y-6">
                <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-5 space-y-3">
                  <h3 className="text-[15px] font-semibold text-[#F2F2F5]">Create new subject</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      value={newSubjectTitle}
                      onChange={(e) => setNewSubjectTitle(e.target.value)}
                      placeholder="e.g. Cognitive Psychology"
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/55"
                    />
                    <input
                      value={newSubjectGoal}
                      onChange={(e) => setNewSubjectGoal(e.target.value)}
                      placeholder="Goal (optional)"
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/55"
                    />
                    <input
                      type="date"
                      value={newSubjectExam}
                      onChange={(e) => setNewSubjectExam(e.target.value)}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/55"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!newSubjectTitle.trim() || Boolean(busy)}
                    onClick={() => void handleCreateSubjectAndMap()}
                    className="rounded-lg bg-[#DC2626] px-4 py-2 text-[12.5px] font-medium text-white hover:bg-[#EF4444] disabled:opacity-50"
                  >
                    Create subject & generate pathway
                  </button>
                </div>

                <div className="space-y-3">
                  {state?.subjects.map((subj) => (
                    <div key={subj.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4">
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-semibold text-[#F2F2F5]">{subj.title}</div>
                        <div className="mt-0.5 text-[12px] text-[#8B8B96]">
                          {subj.units.length} units · {subj.messages.length} turns · {subjectProgressPct(subj)}% complete
                          {subj.examDate ? ` · Exam ${subj.examDate}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void updateSubject(subj.id, { setActive: true });
                            setTab('lessons');
                          }}
                          className="rounded-lg bg-[#DC2626] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#EF4444]"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Delete "${subj.title}" and its progress?`)) {
                              void deleteSubject(subj.id);
                            }
                          }}
                          className="rounded-lg border border-white/[0.09] p-1.5 text-[#8B8B96] hover:text-red-400"
                          aria-label={`Delete ${subj.title}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {(!state || state.subjects.length === 0) && (
                    <p className="text-[13px] text-[#71717A]">No subjects yet. Create one above or start a lesson directly.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 4. DOCUMENT LIBRARY & COLLECTIONS */}
          {tab === 'library' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-5xl space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Document Library</h3>
                    <p className="text-[12.5px] text-[#8B8B96]">
                      PDF, DOCX, PPTX, XLSX, TXT, MD, CSV, and scanned images (local Tesseract OCR) indexed for page-cited retrieval.
                    </p>
                  </div>
                  <ChatUploadButton
                    subjectId={activeSubject?.id ?? null}
                    label="Upload files"
                    onUploaded={(_, name) => showNotice(`Queued "${name}".`)}
                    onError={setErrorMsg}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2 text-[12.5px] font-medium text-white hover:bg-[#EF4444]"
                  />
                </div>

                {/* Documents list */}
                <div className="space-y-2.5">
                  {state?.documents.map((doc) => (
                    <div key={doc.id} className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedColDocs.includes(doc.id)}
                            onChange={(e) => {
                              setSelectedColDocs((prev) =>
                                e.target.checked ? [...prev, doc.id] : prev.filter((id) => id !== doc.id),
                              );
                            }}
                            className="mt-1 accent-[#DC2626]"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold text-[#F2F2F5]">{doc.name}</div>
                            <div className="mt-0.5 text-[11.5px] text-[#8B8B96] tabular-nums">
                              {doc.type.toUpperCase()} · {doc.pageCount || '?'} page(s) · {doc.chunkCount} chunks · Status:{' '}
                              <span
                                className={
                                  doc.status === 'indexed'
                                    ? 'text-emerald-300'
                                    : doc.status === 'failed'
                                      ? 'text-red-300'
                                      : 'text-amber-300'
                                }
                              >
                                {doc.status}
                              </span>
                              {doc.ocrUsed ? ' · OCR' : ''}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void deleteEducationDocument(doc.id)}
                          className="rounded-lg p-1.5 text-[#71717A] hover:text-red-400"
                          aria-label={`Delete ${doc.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      {doc.errorMessage && (
                        <div className="flex items-start gap-2 text-[12px] text-red-200">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                          <span>{doc.errorMessage}</span>
                        </div>
                      )}
                      {doc.warnings.length > 0 && !doc.errorMessage && (
                        <div className="text-[11.5px] text-amber-200/90">
                          {doc.warnings.join(' ')}
                        </div>
                      )}
                      {doc.summary && doc.status === 'indexed' && (
                        <p className="text-[12px] text-[#A1A1AA] line-clamp-2">{doc.summary}</p>
                      )}
                    </div>
                  ))}
                  {(!state || state.documents.length === 0) && (
                    <p className="text-[13px] text-[#71717A]">No documents uploaded yet. Attach files here or right inside any chat.</p>
                  )}
                </div>

                {/* Collections builder */}
                {(state?.documents.length ?? 0) > 0 && (
                  <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 space-y-3">
                    <h4 className="text-[13.5px] font-semibold text-[#F2F2F5]">Document collections (coverage & gap map)</h4>
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={newColName}
                        onChange={(e) => setNewColName(e.target.value)}
                        placeholder="Collection name (select docs above)"
                        className="flex-1 min-w-[200px] rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                      />
                      <button
                        type="button"
                        disabled={!newColName.trim() || selectedColDocs.length === 0}
                        onClick={() => {
                          void createDocumentCollection(newColName.trim(), selectedColDocs, activeSubject?.id ?? null).then((c) => {
                            setNewColName('');
                            setSelectedColDocs([]);
                            void analyzeCollection(c.id);
                            showNotice(`Created & analyzed collection "${c.name}".`);
                          });
                        }}
                        className="rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                      >
                        Create & analyze
                      </button>
                    </div>
                    {state?.collections.map((col) => (
                      <div key={col.id} className="rounded-lg border border-white/[0.06] bg-[#111117] p-3 text-[12px] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#F2F2F5]">{col.name} ({col.documentIds.length} docs)</span>
                          <button
                            type="button"
                            onClick={() => void analyzeCollection(col.id)}
                            className="text-[11px] text-[#FCA5A5] hover:underline"
                          >
                            Re-analyze
                          </button>
                        </div>
                        {col.analysis && (
                          <div className="text-[#9A9AA6] space-y-1">
                            <div>Common terms: {col.analysis.commonTopics.join(', ') || 'None detected'}</div>
                            {col.analysis.gaps.length > 0 && (
                              <div className="text-amber-200/90">Gaps: {col.analysis.gaps.join(' ')}</div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 5. DEEP RESEARCH */}
          {tab === 'research' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl space-y-5">
                <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-5 space-y-3">
                  <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Deep Research</h3>
                  <p className="text-[12.5px] text-[#8B8B96]">
                    Breaks your question into subquestions, queries verified scholarly indices (OpenAlex / Wikipedia / configured web search API), flags disagreements, and writes a cited report without inventing URLs or DOIs.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={researchQuery}
                      onChange={(e) => setResearchQuery(e.target.value)}
                      placeholder="e.g. Working memory capacity debates: Cowan vs Baddeley"
                      className="flex-1 min-w-[240px] rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/55"
                    />
                    <button
                      type="button"
                      disabled={!researchQuery.trim() || Boolean(busy)}
                      onClick={() => {
                        setBusy('Running deep research…');
                        void runDeepResearch(researchQuery.trim(), activeSubject?.id ?? null)
                          .then(() => {
                            setResearchQuery('');
                            showNotice('Deep research report completed.');
                          })
                          .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Research failed.'))
                          .finally(() => setBusy(null));
                      }}
                      className="rounded-lg bg-[#DC2626] px-4 py-2 text-[12.5px] font-medium text-white disabled:opacity-50"
                    >
                      Run research
                    </button>
                  </div>
                </div>

                {state?.researchReports.map((rep) => (
                  <article key={rep.id} className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-5 space-y-4">
                    <div>
                      <h4 className="text-[15px] font-semibold text-[#F2F2F5]">{rep.query}</h4>
                      <div className="mt-1 text-[11.5px] text-[#8B8B96]">
                        Status: {rep.status} · {rep.references.length} verified reference(s)
                      </div>
                      {rep.notice && <p className="mt-1 text-[11.5px] text-amber-200/90">{rep.notice}</p>}
                    </div>
                    <div className="text-[#E4E4EA]">
                      <MessageMarkdown content={rep.reportMarkdown} compact />
                    </div>
                    {rep.disagreements.length > 0 && (
                      <div className="border-t border-white/[0.06] pt-3 text-[12px] text-amber-200">
                        <div className="font-medium">Disagreements & open gaps</div>
                        <ul className="mt-1 list-disc pl-5 space-y-0.5">
                          {rep.disagreements.map((d, i) => <li key={i}>{d}</li>)}
                        </ul>
                      </div>
                    )}
                    {rep.references.length > 0 && (
                      <div className="border-t border-white/[0.06] pt-3 space-y-1.5 text-[12px]">
                        <div className="font-medium text-[#D4D4DC]">Verified references</div>
                        {rep.references.map((ref, idx) => (
                          <div key={ref.id} className="flex flex-wrap items-center gap-1.5 text-[#A1A1AA]">
                            <span className="font-mono text-[#FCA5A5]">[R{idx + 1}]</span>
                            {ref.url ? (
                              <a href={ref.url} target="_blank" rel="noreferrer" className="text-[#E4E4EA] underline underline-offset-2 hover:text-white">
                                {ref.title}
                              </a>
                            ) : (
                              <span>{ref.title}</span>
                            )}
                            {ref.year && <span>({ref.year})</span>}
                            {ref.publisher && <span>· {ref.publisher}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          )}

          {/* 6. QUESTION BANK */}
          {tab === 'questions' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl space-y-4">
                <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Question Bank</h3>
                <p className="text-[12px] text-[#8B8B96]">
                  All practice questions generated from your syllabus and notes (never promised to appear on an exam).
                </p>
                {state?.questionBank.map((q) => (
                  <div key={q.id} className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 space-y-1.5">
                    <div className="text-[11px] text-[#FCA5A5] tabular-nums">
                      {q.topic} · {q.format.replace('_', ' ')} · {q.marks} mark{q.marks === 1 ? '' : 's'}
                    </div>
                    <div className="text-[13.5px] text-[#F2F2F5]">{q.prompt}</div>
                    {q.sourceNote && <div className="text-[11px] text-[#71717A]">{q.sourceNote}</div>}
                  </div>
                ))}
                {(!state || state.questionBank.length === 0) && (
                  <p className="text-[13px] text-[#71717A]">No questions saved yet. Generate your first set in Assessments.</p>
                )}
              </div>
            </div>
          )}

          {/* 7. ASSESSMENTS */}
          {tab === 'assessments' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl space-y-6">
                <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-5 space-y-3">
                  <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Generate practice assessment</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <input
                      value={asmtTopic}
                      onChange={(e) => setAsmtTopic(e.target.value)}
                      placeholder={activeSubject?.title || 'Topic'}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none"
                    />
                    <select
                      value={asmtFormat}
                      onChange={(e) => setAsmtFormat(e.target.value as QuestionFormat)}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none"
                    >
                      {['mcq', 'short', 'long', 'essay', 'application', 'case_study', 'numerical', 'viva'].map((f) => (
                        <option key={f} value={f}>{f.replace('_', ' ')}</option>
                      ))}
                    </select>
                    <select
                      value={asmtMarks}
                      onChange={(e) => setAsmtMarks(Number(e.target.value) as QuestionMarks)}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none"
                    >
                      {[1, 2, 5, 10, 15].map((m) => (
                        <option key={m} value={m}>{m} marks</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={asmtCount}
                      onChange={(e) => setAsmtCount(Number(e.target.value))}
                      className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      const topic = asmtTopic.trim() || activeSubject?.title || '';
                      if (!topic) {
                        setErrorMsg('Enter a topic first.');
                        return;
                      }
                      setBusy('Generating assessment…');
                      void generateAssessment({
                        subjectId: activeSubject?.id ?? null,
                        topic,
                        format: asmtFormat,
                        marks: asmtMarks,
                        count: asmtCount,
                      })
                        .then(() => showNotice('Assessment ready.'))
                        .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Failed.'))
                        .finally(() => setBusy(null));
                    }}
                    className="rounded-lg bg-[#DC2626] px-4 py-2 text-[12.5px] font-medium text-white disabled:opacity-50"
                  >
                    Generate questions
                  </button>
                </div>

                {state?.assessments.map((asmt) => (
                  <div key={asmt.id} className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-[14.5px] font-semibold text-[#F2F2F5]">{asmt.title}</h4>
                        <p className="text-[11px] text-[#71717A]">{asmt.disclaimer}</p>
                      </div>
                      <span className="font-mono text-[13px] tabular-nums text-[#FCA5A5]">
                        {asmt.totalAwarded} / {asmt.totalMax}
                      </span>
                    </div>
                    {asmt.questions.map((q) => {
                      const ev = asmt.evaluations.find((e) => e.questionId === q.id);
                      return (
                        <div key={q.id} className="rounded-lg border border-white/[0.06] bg-[#111117] p-3.5 space-y-2.5">
                          <div className="text-[13px] text-[#F2F2F5]">
                            <span className="font-mono text-[11.5px] text-[#FCA5A5] mr-2">[{q.marks}m]</span>
                            {q.prompt}
                          </div>
                          {q.options && (
                            <div className="text-[12px] text-[#A1A1AA] space-y-0.5 pl-3">
                              {q.options.map((opt, idx) => <div key={idx}>{idx + 1}. {opt}</div>)}
                            </div>
                          )}
                          <textarea
                            rows={2}
                            value={draftAnswers[q.id] ?? ev?.userAnswer ?? ''}
                            onChange={(e) => setDraftAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            placeholder="Write your answer for rubric grading…"
                            className="w-full rounded-lg border border-white/[0.08] bg-[#0B0B10] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none"
                          />
                          <button
                            type="button"
                            disabled={Boolean(busy) || !(draftAnswers[q.id] || '').trim()}
                            onClick={() => {
                              setBusy('Grading answer…');
                              void evaluateAssessmentAnswer({
                                assessmentId: asmt.id,
                                questionId: q.id,
                                userAnswer: draftAnswers[q.id],
                              })
                                .then(() => showNotice('Answer graded. Weak concepts updated automatically.'))
                                .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Grading failed.'))
                                .finally(() => setBusy(null));
                            }}
                            className="rounded-md bg-[#DC2626] px-3 py-1.5 text-[11.5px] font-medium text-white disabled:opacity-50"
                          >
                            Evaluate answer
                          </button>
                          {ev && (
                            <div className="border-t border-white/[0.06] pt-2.5 text-[12px] space-y-1 text-[#D4D4DC]">
                              <div className="font-semibold text-[#FCA5A5] tabular-nums">
                                Score: {ev.awardedMarks} / {ev.maxMarks}
                              </div>
                              <div>{ev.rationale}</div>
                              {ev.missingPoints.length > 0 && (
                                <div className="text-amber-200">Missing: {ev.missingPoints.join('; ')}</div>
                              )}
                              {ev.mistakes.length > 0 && (
                                <div className="text-red-200">Mistakes: {ev.mistakes.join('; ')}</div>
                              )}
                              {ev.modelAnswer && (
                                <div className="text-[#A1A1AA]">
                                  <span className="font-medium text-[#E4E4EA]">Model answer:</span> {ev.modelAnswer}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 8. PLANNER (+ Google Calendar reuse) */}
          {tab === 'planner' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Study Planner & Exams</h3>
                    <p className="text-[12px] text-[#8B8B96]">Schedule sessions and track exam dates. Reuses Google Calendar only when authorized.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void syncStudyPlannerCalendar(null).then((r) => {
                        setCalendarNote(r.message || r.error || 'Synced.');
                      });
                    }}
                    className="rounded-lg border border-white/[0.1] bg-[#111117] px-3 py-1.5 text-[12px] text-[#E4E4EA] hover:border-[#DC2626]/45"
                  >
                    Check Google Calendar
                  </button>
                </div>
                {calendarNote && <p className="text-[12px] text-amber-200/90">{calendarNote}</p>}

                {/* Add Exam Countdown */}
                <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 space-y-2.5">
                  <div className="text-[13.5px] font-semibold text-[#F2F2F5]">Upcoming exams</div>
                  <div className="flex flex-wrap gap-2">
                    <input value={examTitle} onChange={(e) => setExamTitle(e.target.value)} placeholder="Exam name" className="flex-1 min-w-[160px] rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                    <input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} className="rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                    <button
                      type="button"
                      disabled={!examTitle.trim() || !examDate}
                      onClick={() => {
                        void addExamCountdown({ subjectId: activeSubject?.id ?? null, title: examTitle.trim(), examDate }).then(() => {
                          setExamTitle('');
                          setExamDate('');
                        });
                      }}
                      className="rounded-lg bg-[#DC2626] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                    >
                      Add exam
                    </button>
                  </div>
                  <div className="space-y-1.5 pt-1">
                    {state?.exams.map((ex) => (
                      <div key={ex.id} className="flex items-center justify-between text-[12.5px] text-[#E4E4EA]">
                        <span>{ex.title} · <span className="font-mono text-[#FCA5A5] tabular-nums">{ex.examDate}</span></span>
                        <button type="button" onClick={() => void deleteExamCountdown(ex.id)} className="text-[#71717A] hover:text-red-400">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Add Study Slot */}
                <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 space-y-2.5">
                  <div className="text-[13.5px] font-semibold text-[#F2F2F5]">Study schedule</div>
                  <div className="flex flex-wrap gap-2">
                    <input value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} placeholder="Session goal" className="flex-1 min-w-[160px] rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                    <select value={planKind} onChange={(e) => setPlanKind(e.target.value as typeof planKind)} className="rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none">
                      <option value="lesson">Lesson</option>
                      <option value="revision">Revision</option>
                      <option value="assessment">Assessment</option>
                      <option value="reading">Reading</option>
                    </select>
                    <input type="date" value={planDate} onChange={(e) => setPlanDate(e.target.value)} className="rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                    <input type="number" min={10} max={240} value={planMinutes} onChange={(e) => setPlanMinutes(Number(e.target.value))} className="w-20 rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[12.5px] text-[#F2F2F5] tabular-nums outline-none" />
                    <button
                      type="button"
                      disabled={!planTitle.trim()}
                      onClick={() => {
                        void addStudyPlanItem({
                          subjectId: activeSubject?.id ?? null,
                          title: planTitle.trim(),
                          kind: planKind,
                          scheduledDate: planDate,
                          durationMinutes: planMinutes,
                        }).then(() => setPlanTitle(''));
                      }}
                      className="rounded-lg bg-[#DC2626] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                    >
                      Add
                    </button>
                  </div>
                  <div className="divide-y divide-white/[0.05] pt-2">
                    {state?.studyPlan.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
                        <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                          <input type="checkbox" checked={item.completed} onChange={(e) => void toggleStudyPlanItem(item.id, e.target.checked)} className="accent-[#DC2626]" />
                          <span className={item.completed ? 'line-through text-[#71717A]' : 'text-[#F2F2F5]'}>
                            {item.title} · <span className="text-[#8B8B96] tabular-nums">{item.scheduledDate} · {item.durationMinutes}m</span>
                          </span>
                        </label>
                        <button type="button" onClick={() => void deleteStudyPlanItem(item.id)} className="text-[#71717A] hover:text-red-400">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 9. PROGRESS & MASTERY MAP */}
          {tab === 'progress' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl space-y-5">
                <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Progress & Mastery Map</h3>
                {state?.subjects.map((subj) => (
                  <div key={subj.id} className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-[14.5px] font-semibold text-[#F2F2F5]">{subj.title}</h4>
                      <span className="font-mono text-[13px] tabular-nums text-[#FCA5A5]">{subjectProgressPct(subj)}%</span>
                    </div>
                    {subj.weakConcepts.length > 0 && (
                      <div className="text-[12px] text-amber-200">
                        Weak concepts: {subj.weakConcepts.join(', ')}
                      </div>
                    )}
                    <div className="space-y-2">
                      {subj.units.flatMap((u) => u.lessons).map((l) => (
                        <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                          <span className="text-[#E4E4EA]">{l.title}</span>
                          <select
                            value={l.status}
                            onChange={(e) => void updateSubject(subj.id, { lessonId: l.id, lessonStatus: e.target.value as MasteryStatus })}
                            className="rounded border border-white/[0.09] bg-[#111117] px-2 py-1 text-[11.5px] text-[#E4E4EA] outline-none"
                          >
                            <option value="not_started">Not started</option>
                            <option value="in_progress">In progress</option>
                            <option value="needs_revision">Needs revision</option>
                            <option value="understood">Understood</option>
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {(!state || state.subjects.length === 0) && (
                  <p className="text-[13px] text-[#71717A]">No progress stored yet.</p>
                )}
              </div>
            </div>
          )}

          {/* 10. SPACED REPETITION REVISION */}
          {tab === 'revision' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-3xl space-y-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[16px] font-semibold text-[#F2F2F5]">Spaced Repetition</h3>
                  <span className="font-mono text-[12px] tabular-nums text-[#FCA5A5]">
                    {dueCards.length} due / {state?.revisionCards.length ?? 0} total
                  </span>
                </div>

                {dueCards.map((card) => {
                  const revealed = revealedCardId === card.id;
                  return (
                    <div key={card.id} className="rounded-xl border border-[#DC2626]/25 bg-[#0D090B] p-5 space-y-3">
                      <div className="text-[11px] text-[#9A9AA6]">
                        {card.subjectTitle} · {card.concept} · {card.sourceRef}
                      </div>
                      <div className="text-[14.5px] font-medium text-[#F2F2F5]">{card.prompt}</div>
                      {revealed ? (
                        <>
                          <div className="rounded-lg border border-white/[0.06] bg-[#121218] p-3 text-[13px] text-[#D4D4DC]">
                            {card.answer}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {([
                              [0, 'Forgot'],
                              [1, 'Hard'],
                              [2, 'Partial'],
                              [3, 'Good'],
                              [4, 'Easy'],
                            ] as Array<[0 | 1 | 2 | 3 | 4, string]>).map(([q, label]) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => {
                                  void reviewRevisionCard(card.id, q).then((res) => {
                                    setRevealedCardId(null);
                                    showNotice(res.summary);
                                  });
                                }}
                                className={`rounded-lg px-3 py-1.5 text-[12px] font-medium ${
                                  q <= 1
                                    ? 'border border-red-500/35 bg-red-950/35 text-red-100'
                                    : q === 2
                                      ? 'border border-amber-500/35 bg-amber-950/30 text-amber-100'
                                      : 'bg-[#DC2626] text-white'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setRevealedCardId(card.id)}
                          className="rounded-lg border border-white/[0.12] bg-[#121218] px-3.5 py-1.5 text-[12px] font-medium text-[#F2F2F5] hover:border-[#DC2626]/45"
                        >
                          Show answer
                        </button>
                      )}
                    </div>
                  );
                })}

                {dueCards.length === 0 && (
                  <div className="flex items-center gap-2 rounded-xl border border-white/[0.068] bg-[#0B0B10] p-4 text-[13px] text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>No cards due right now. Add a custom card below or keep learning to build your deck.</span>
                  </div>
                )}

                <div className="rounded-xl border border-white/[0.075] bg-[#0B0B10] p-4 space-y-2.5">
                  <div className="text-[13.5px] font-semibold text-[#F2F2F5]">Add revision card</div>
                  <input value={newCardConcept} onChange={(e) => setNewCardConcept(e.target.value)} placeholder="Concept" className="w-full rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                  <input value={newCardPrompt} onChange={(e) => setNewCardPrompt(e.target.value)} placeholder="Recall question" className="w-full rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                  <textarea rows={2} value={newCardAnswer} onChange={(e) => setNewCardAnswer(e.target.value)} placeholder="Answer / key explanation" className="w-full rounded-lg border border-white/[0.09] bg-[#111117] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                  <button
                    type="button"
                    disabled={!newCardConcept.trim() || !newCardPrompt.trim()}
                    onClick={() => {
                      void createManualRevisionCard({
                        subjectId: activeSubject?.id ?? null,
                        concept: newCardConcept.trim(),
                        prompt: newCardPrompt.trim(),
                        answer: newCardAnswer.trim(),
                        dueNow: true,
                      }).then(() => {
                        setNewCardConcept('');
                        setNewCardPrompt('');
                        setNewCardAnswer('');
                        showNotice('Card added and ready for review.');
                      });
                    }}
                    className="rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                  >
                    Add card
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 11. SETTINGS */}
          {tab === 'settings' && (
            <div className="h-full overflow-y-auto px-5 py-6 md:px-8">
              <div className="mx-auto max-w-4xl">
                <EducationSettingsView />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const StatCard: React.FC<{ label: string; value: number; accent?: boolean; onClick: () => void }> = ({
  label,
  value,
  accent,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`rounded-xl border p-4 text-left transition hover:border-[#DC2626]/45 ${
      accent ? 'border-[#DC2626]/35 bg-[#16090B]' : 'border-white/[0.075] bg-[#0B0B10]'
    }`}
  >
    <div className="text-[11.5px] text-[#8B8B96]">{label}</div>
    <div className={`mt-1 font-mono text-[22px] font-semibold tabular-nums ${accent ? 'text-[#FCA5A5]' : 'text-[#F2F2F5]'}`}>
      {value}
    </div>
  </button>
);
