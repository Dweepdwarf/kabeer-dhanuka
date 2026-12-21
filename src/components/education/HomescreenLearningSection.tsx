/**
 * VISION Education Mode — Homescreen Learning Section.
 *
 * Mounted cleanly inside `Dashboard.tsx` on the left flank so the central
 * AtomicSphere hero and right-side reply remain completely intact.
 * Reads strictly from real stored Education state (zero fake progress).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronUp,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type { EducationStateSnapshot, EducationWorkspaceTab } from '../../types/education';
import {
  refreshEducationState,
  subscribeEducationState,
  uploadEducationFile,
} from '../../services/education/educationClient';

interface HomescreenLearningSectionProps {
  onOpenEducation: (tab?: EducationWorkspaceTab, subjectId?: string | null) => void;
  onQuickStartTeach: (prompt: string) => void;
}

function daysUntil(dateStr: string): number {
  const ms = Date.parse(dateStr);
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
}

export const HomescreenLearningSection: React.FC<HomescreenLearningSectionProps> = ({
  onOpenEducation,
  onQuickStartTeach,
}) => {
  const [edu, setEdu] = useState<EducationStateSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = subscribeEducationState(setEdu);
    void refreshEducationState();
    return unsub;
  }, []);

  const stats = useMemo(() => {
    if (!edu) return { dueCount: 0, activeSubjects: [], lastSubject: null, nextExam: null };
    const nowMs = Date.now();
    const dueCount = edu.revisionCards.filter((c) => {
      const ms = Date.parse(c.dueAt);
      return !Number.isFinite(ms) || ms <= nowMs;
    }).length;
    const activeSubjects = [...edu.subjects].sort((a, b) =>
      b.lastAccessedAt.localeCompare(a.lastAccessedAt),
    );
    const lastSubject = activeSubjects[0] ?? null;
    const upcomingExams = edu.exams
      .filter((e) => Date.parse(e.examDate) >= nowMs - 86_400_000)
      .sort((a, b) => a.examDate.localeCompare(b.examDate));
    return {
      dueCount,
      activeSubjects: activeSubjects.slice(0, 3),
      lastSubject,
      nextExam: upcomingExams[0] ?? null,
    };
  }, [edu]);

  const handleQuickUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    e.target.value = '';
    if (!files || files.length === 0) return;
    try {
      const doc = await uploadEducationFile(files[0], { showInChatBar: true });
      setUploadNote(`Queued "${doc.name}" for indexing.`);
      window.setTimeout(() => setUploadNote(null), 3500);
    } catch (err) {
      setUploadNote(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  const progressFor = (subject: EducationStateSnapshot['subjects'][number]) => {
    const allLessons = subject.units.flatMap((u) => u.lessons);
    if (allLessons.length === 0) return 0;
    const done = allLessons.filter((l) => l.status === 'understood').length;
    return Math.round((done / allLessons.length) * 100);
  };

  return (
    <aside
      aria-label="Learning"
      className="pointer-events-auto fixed left-4 md:left-6 top-[74px] z-20 w-[268px] max-w-[calc(100vw-2rem)]"
    >
      <div className="overflow-hidden rounded-xl border border-[#DC2626]/22 bg-[#09090D]/92 shadow-[0_14px_38px_rgba(0,0,0,0.55)]">
        {/* Compact header */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
            <span className="truncate text-[12.5px] font-semibold text-[#F2F2F5]">Learning</span>
            {stats.dueCount > 0 && (
              <span className="text-[10.5px] font-mono tabular-nums text-[#FCA5A5]">
                · {stats.dueCount} due
              </span>
            )}
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenEducation('dashboard')}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[#D4D4DC] transition hover:bg-white/[0.06] hover:text-[#F2F2F5] whitespace-nowrap"
            >
              Open
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? 'Collapse learning card' : 'Expand learning card'}
              className="rounded p-1 text-[#8B8B96] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Always-visible 1-click resume or start row */}
        <div className="border-t border-white/[0.06] px-3.5 py-2.5">
          {stats.lastSubject ? (
            <button
              type="button"
              onClick={() => onOpenEducation('lessons', stats.lastSubject!.id)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#111117] px-2.5 py-2 text-left transition hover:border-[#DC2626]/45"
            >
              <div className="min-w-0">
                <div className="text-[10.5px] text-[#9A9AA6]">Continue where you left off</div>
                <div className="truncate text-[12px] font-medium text-[#F2F2F5]">
                  {stats.lastSubject.title}
                </div>
              </div>
              <Play className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onQuickStartTeach('Teach me something interesting from scratch')}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#DC2626]/30 bg-[#180A0C] px-2.5 py-2 text-left transition hover:border-[#EF4444]/60"
            >
              <div className="min-w-0">
                <div className="text-[10.5px] text-[#FCA5A5]">Start learning</div>
                <div className="truncate text-[12px] font-medium text-[#F2F2F5]">
                  Teach me something
                </div>
              </div>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
            </button>
          )}
        </div>

        {/* Expanded body */}
        {expanded && (
          <div className="border-t border-white/[0.06] px-3.5 py-3 space-y-3 text-[12px]">
            {/* Active subjects with real progress bars */}
            {stats.activeSubjects.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[#8B8B96]">Active subjects</div>
                {stats.activeSubjects.map((subj) => {
                  const pct = progressFor(subj);
                  return (
                    <button
                      key={subj.id}
                      type="button"
                      onClick={() => onOpenEducation('lessons', subj.id)}
                      className="block w-full text-left group"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="truncate text-[#E4E4EA] group-hover:text-white">
                          {subj.title}
                        </span>
                        <span className="font-mono text-[10.5px] tabular-nums text-[#8B8B96]">
                          {pct}%
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-[#DC2626] transition-[width] duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Revision & Exams row */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenEducation('revision')}
                className="rounded-lg border border-white/[0.068] bg-[#101016] p-2 text-left transition hover:border-[#DC2626]/40"
              >
                <div className="flex items-center gap-1 text-[10.5px] text-[#8B8B96]">
                  <RotateCcw className="h-3 w-3 text-[#EF4444]" />
                  <span>Revision due</span>
                </div>
                <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#F2F2F5]">
                  {stats.dueCount}
                </div>
              </button>
              <button
                type="button"
                onClick={() => onOpenEducation('planner')}
                className="rounded-lg border border-white/[0.068] bg-[#101016] p-2 text-left transition hover:border-[#DC2626]/40"
              >
                <div className="flex items-center gap-1 text-[10.5px] text-[#8B8B96]">
                  <Calendar className="h-3 w-3 text-[#EF4444]" />
                  <span>Next exam</span>
                </div>
                <div className="mt-0.5 truncate text-[12px] font-medium tabular-nums text-[#F2F2F5]">
                  {stats.nextExam ? `${daysUntil(stats.nextExam.examDate)}d left` : 'None set'}
                </div>
              </button>
            </div>

            {/* Quick actions */}
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.pptx,.xlsx,.xls,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => void handleQuickUpload(e)}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#111117] px-2.5 py-1.5 text-[11.5px] font-medium text-[#E4E4EA] transition hover:border-[#DC2626]/45"
              >
                <Upload className="h-3 w-3 text-[#EF4444]" />
                <span>Quick upload</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenEducation('subjects')}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#DC2626] px-2.5 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-[#EF4444]"
              >
                <span>Workspace</span>
              </button>
            </div>
            {uploadNote && (
              <p className="text-[11px] text-[#D4D4DC]">{uploadNote}</p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
