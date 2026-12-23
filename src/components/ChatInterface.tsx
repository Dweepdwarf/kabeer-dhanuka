import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Download,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { getEmotionProfile } from '../controllers/EmotionController';
import type { ConversationThread, PendingSensitiveMemory } from '../types/jarvis';
import { MessageMarkdown } from './chat/MessageMarkdown';
import { ChatSourcesList } from './chat/ChatSourcesList';
import { RichResultCards } from './chat/RichResultCards';
import { ChatDropZone, ChatUploadButton, ChatUploadChips } from './education/ChatUploadBar';

interface ChatInterfaceProps {
  threads: ConversationThread[];
  activeThreadId: string;
  isGenerating?: boolean;
  liveStatusStage?: string | null;
  pendingSensitive?: PendingSensitiveMemory[];
  onApprovePending?: (index: number) => Promise<void>;
  onDismissPending?: (index: number) => void;
  onSelectThread: (id: string) => void;
  onCreateThread: () => void;
  onRenameThread?: (id: string, title: string) => void;
  onDeleteThread: (id: string) => void;
  onSendMessage: (text: string) => void;
  onFollowUpPrompt?: (prompt: string) => void;
  onStopGeneration?: () => void;
  onRegenerateLast?: () => void;
  onOpenSettings?: () => void;
  activeProviderLabel?: string | null;
  onOpenEducation?: () => void;
}

export const ChatInterface: React.FC<ChatInterfaceProps> = ({
  threads,
  activeThreadId,
  isGenerating = false,
  liveStatusStage = null,
  pendingSensitive = [],
  onApprovePending,
  onDismissPending,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
  onSendMessage,
  onFollowUpPrompt,
  onStopGeneration,
  onRegenerateLast,
  onOpenSettings,
  activeProviderLabel,
  onOpenEducation,
}) => {
  const [draft, setDraft] = useState('');
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0];

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.preview.toLowerCase().includes(q) ||
        t.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [threads, searchQuery]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThread?.messages.length, isGenerating]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || isGenerating) return;
    onSendMessage(clean);
    setDraft('');
  };

  const handleCommitRename = () => {
    if (renamingId && renameDraft.trim() && onRenameThread) {
      onRenameThread(renamingId, renameDraft.trim());
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const handleExportThread = () => {
    if (!activeThread) return;
    const blob = new Blob([JSON.stringify(activeThread, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeThread.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'conversation'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#050507]">
      {/* Thread List */}
      <aside className="hidden sm:flex w-[264px] shrink-0 flex-col border-r border-white/[0.06] bg-[#08080B]">
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <h2 className="text-[13px] font-medium text-[#F2F2F5]">History</h2>
          <button
            type="button"
            onClick={onCreateThread}
            title="New conversation"
            aria-label="New conversation"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] text-[#8B8B96] transition-colors hover:border-[#DC2626]/45 hover:text-[#F2F2F5]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="px-3 pb-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C5C66]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search conversations…"
              aria-label="Search conversations"
              className="w-full rounded-lg border border-white/[0.07] bg-[#0C0C11] py-1.5 pl-8 pr-7 text-[12px] text-[#E4E4EA] placeholder-[#5C5C66] outline-none focus:border-[#DC2626]/50"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5C5C66] hover:text-[#F2F2F5]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-1">
          {filteredThreads.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-[#5C5C66]">
              No matching conversations.
            </p>
          ) : (
            filteredThreads.map((thread) => {
              const active = thread.id === activeThread?.id;
              const isRenaming = renamingId === thread.id;
              return (
                <div
                  key={thread.id}
                  className={`group flex items-start justify-between gap-2 rounded-lg px-3 py-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#DC2626]/12 text-[#F2F2F5]'
                      : 'text-[#8B8B96] hover:bg-white/[0.03] hover:text-[#D4D4DC]'
                  }`}
                  onClick={() => {
                    if (!isRenaming) onSelectThread(thread.id);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    {isRenaming ? (
                      <input
                        autoFocus
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={handleCommitRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCommitRename();
                          if (e.key === 'Escape') {
                            setRenamingId(null);
                            setRenameDraft('');
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="w-full rounded border border-[#DC2626]/55 bg-[#0A0A0E] px-1.5 py-0.5 text-[12.5px] text-[#F2F2F5] outline-none"
                      />
                    ) : (
                      <div className="truncate text-[13px] font-medium">{thread.title}</div>
                    )}
                    <div className="mt-0.5 truncate text-[11px] text-[#5C5C66]">
                      {thread.updatedAt} · {thread.messages.length} msgs
                    </div>
                  </div>
                  {!isRenaming && (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      {onRenameThread && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(thread.id);
                            setRenameDraft(thread.title);
                          }}
                          aria-label={`Rename ${thread.title}`}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[#5C5C66] hover:text-[#F2F2F5]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      {threads.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteThread(thread.id);
                          }}
                          aria-label={`Delete ${thread.title}`}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[#5C5C66] hover:text-[#EF4444]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Active Conversation Canvas */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex items-center justify-between border-b border-white/[0.06] px-6 py-3.5">
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-medium text-[#F2F2F5]">
              {activeThread?.title ?? 'Conversations'}
            </h1>
            <p className="mt-0.5 text-[11.5px] text-[#5C5C66]">
              {activeProviderLabel || 'Saved locally'} · Markdown &amp; code supported
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {onRegenerateLast && activeThread && activeThread.messages.length > 0 && !isGenerating && (
              <button
                type="button"
                onClick={onRegenerateLast}
                title="Regenerate last response"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[12px] text-[#A1A1AA] transition hover:border-white/[0.18] hover:text-[#F2F2F5]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Regenerate</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportThread}
              title="Export conversation JSON"
              aria-label="Export conversation"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] text-[#8B8B96] transition hover:border-white/[0.18] hover:text-[#F2F2F5]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                title="Conversation & model settings"
                aria-label="Conversation settings"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] text-[#8B8B96] transition hover:border-white/[0.18] hover:text-[#F2F2F5]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            )}
            {onOpenEducation && (
              <button
                type="button"
                onClick={onOpenEducation}
                className="sm:hidden inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/30 bg-[#180A0C] px-2.5 py-1.5 text-[12px] font-medium text-[#FCA5A5]"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                <span>Learn</span>
              </button>
            )}
            <button
              type="button"
              onClick={onCreateThread}
              className="sm:hidden inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[720px] space-y-6">
            {activeThread?.messages.map((msg) => {
              const isUser = msg.role === 'user';
              const emo = msg.emotion ? getEmotionProfile(msg.emotion) : null;
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div className="mb-1.5 flex items-center gap-2 text-[11px] text-[#5C5C66]">
                    <span className={isUser ? '' : 'font-medium text-[#D4D4DC]'}>
                      {isUser ? 'You' : 'VISION'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{msg.timestamp}</span>
                    {!isUser && emo && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          title={
                            msg.emotionAnalysis
                              ? [
                                  `Response: ${emo.label} (${msg.emotionAnalysis.source === 'user_command' ? 'command' : msg.emotionAnalysis.source})`,
                                  `User detected: ${getEmotionProfile(msg.emotionAnalysis.userEmotion).label}${
                                    msg.emotionAnalysis.userSecondaryEmotions.length > 0
                                      ? ` + ${msg.emotionAnalysis.userSecondaryEmotions
                                          .map((k) => getEmotionProfile(k).label)
                                          .join(', ')}`
                                      : ''
                                  }`,
                                  `Confidence: ${Math.round(msg.emotionAnalysis.confidence * 100)}%`,
                                  msg.emotionAnalysis.reason ? `Reason: ${msg.emotionAnalysis.reason}` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              : emo.description
                          }
                          className="inline-flex items-center gap-1"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: emo.primary }}
                            aria-hidden="true"
                          />
                          <span>{emo.label}</span>
                        </span>
                      </>
                    )}
                    {msg.viaVoice && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Voice{msg.language ? ` (${msg.language})` : ''}</span>
                      </>
                    )}
                    {msg.source === 'openrouter' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span title={msg.modelLabel ? `Model: ${msg.modelLabel}` : undefined}>
                          OpenRouter{msg.usedFallback ? ' (fallback)' : ''}
                        </span>
                      </>
                    )}
                    {msg.agent && msg.agent !== 'JARVIS Core' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{msg.agent}</span>
                      </>
                    )}
                    {msg.memoryNote && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#A78BFA]/85">{msg.memoryNote}</span>
                      </>
                    )}
                    {msg.isError && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-red-300">Error</span>
                      </>
                    )}
                    {msg.simulatedNote && !msg.source && !msg.isError && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{msg.simulatedNote}</span>
                      </>
                    )}
                  </div>
                  {isUser ? (
                    <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#16161E] px-4 py-2.5 text-[14px] leading-[1.6] text-[#F2F2F5] whitespace-pre-wrap">
                      {msg.content}
                    </div>
                  ) : msg.isError ? (
                    <div
                      role="alert"
                      className="flex max-w-[82%] items-start gap-2.5 rounded-2xl border border-red-500/25 bg-red-950/25 px-4 py-3 text-[14px] leading-[1.6] text-red-200"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                      <span>{msg.content}</span>
                    </div>
                  ) : (
                    (() => {
                      const hasFullRichCards = Boolean(
                        msg.richResult?.news ||
                        msg.richResult?.shopping ||
                        msg.richResult?.academic ||
                        msg.richResult?.paperDetail,
                      );
                      return (
                        <div className="max-w-[92%] space-y-2">
                          <MessageMarkdown content={msg.content} />
                          {msg.richResult && (
                            <RichResultCards
                              richResult={msg.richResult}
                              onFollowUpPrompt={onFollowUpPrompt ?? onSendMessage}
                            />
                          )}
                          {((!hasFullRichCards && msg.sources?.length) || msg.searchNotice) && (
                            <ChatSourcesList
                              sources={hasFullRichCards ? undefined : msg.sources}
                              searchNotice={msg.searchNotice}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(msg.content);
                              setCopiedId(msg.id);
                              window.setTimeout(() => setCopiedId((c) => (c === msg.id ? null : c)), 1500);
                            }}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#6A6A76] transition hover:bg-white/[0.05] hover:text-[#E4E4EA]"
                          >
                            {copiedId === msg.id ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      );
                    })()
                  )}
                  {!isUser &&
                    !msg.isError &&
                    (msg.collaboration || msg.goalPlan || msg.qualityReview || msg.transparency) && (
                      <div className="mt-1.5 w-full max-w-[82%]">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenDetailsId(openDetailsId === msg.id ? null : msg.id)
                          }
                          aria-expanded={openDetailsId === msg.id}
                          className="inline-flex items-center gap-1 text-[11px] text-[#6B6B76] transition-colors hover:text-[#A1A1AA]"
                        >
                          <ChevronDown
                            className={`h-3 w-3 transition-transform ${
                              openDetailsId === msg.id ? 'rotate-180' : ''
                            }`}
                          />
                          <span>Intelligence details</span>
                        </button>
                        {openDetailsId === msg.id && (
                          <div className="mt-2 space-y-3 rounded-xl border border-white/[0.06] bg-[#09090D] p-3.5 text-[11.5px] leading-relaxed text-[#A1A1AA]">
                            {msg.collaboration && (
                              <div>
                                <div className="font-medium text-[#D4D4DC]">
                                  Agent coordination · Lead: {msg.collaboration.leadAgent}
                                </div>
                                <div>
                                  {msg.collaboration.collaborators
                                    .map((c) => c.agent)
                                    .join(' → ')}
                                </div>
                                <div className="text-[#6B6B76]">{msg.collaboration.conflictGuard}</div>
                              </div>
                            )}
                            {msg.goalPlan && (
                              <div className="border-t border-white/[0.06] pt-2.5 space-y-1">
                                <div className="font-medium text-[#D4D4DC]">
                                  Goal plan · {msg.goalPlan.category.replace(/_/g, ' ')}
                                </div>
                                {msg.goalPlan.essentialQuestions.length > 0 && (
                                  <div className="text-[#8B8B96]">
                                    Questions: {msg.goalPlan.essentialQuestions.join(' · ')}
                                  </div>
                                )}
                                <ol className="list-decimal pl-4 space-y-0.5 text-[#8B8B96]">
                                  {msg.goalPlan.steps.map((s) => (
                                    <li key={s.id}>
                                      {s.title} <span className="text-[#5C5C66]">({s.agent})</span>
                                    </li>
                                  ))}
                                </ol>
                                {msg.goalPlan.requiresApproval && msg.goalPlan.approvalReason && (
                                  <div className="text-amber-300">
                                    Approval required: {msg.goalPlan.approvalReason}
                                  </div>
                                )}
                              </div>
                            )}
                            {msg.qualityReview && (
                              <div className="border-t border-white/[0.06] pt-2.5 space-y-1">
                                <div className="font-medium text-[#D4D4DC]">
                                  Quality review · Relevant: {msg.qualityReview.relevant} · Grounding:{' '}
                                  {msg.qualityReview.groundedInCapabilities} · Complete:{' '}
                                  {msg.qualityReview.taskComplete}
                                </div>
                                <div className="text-[#8B8B96]">
                                  {msg.qualityReview.improvementNote}
                                </div>
                                {msg.qualityReview.toolsExecuted.length > 0 && (
                                  <div className="text-[#6B6B76]">
                                    Tools: {msg.qualityReview.toolsExecuted.join(', ')}
                                  </div>
                                )}
                                {msg.qualityReview.missedRequirements.length > 0 && (
                                  <div className="text-amber-300">
                                    Notes: {msg.qualityReview.missedRequirements.join(' · ')}
                                  </div>
                                )}
                                {msg.qualityReview.errorsDetected.length > 0 && (
                                  <div className="text-red-300">
                                    Warnings: {msg.qualityReview.errorsDetected.join(' · ')}
                                  </div>
                                )}
                              </div>
                            )}
                            {msg.transparency && (
                              <div className="border-t border-white/[0.06] pt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                <div>
                                  <span className="text-[#D4D4DC]">Knows:</span>{' '}
                                  {msg.transparency.knows.join(' · ') || '—'}
                                </div>
                                <div>
                                  <span className="text-[#D4D4DC]">Infers:</span>{' '}
                                  {msg.transparency.infers.join(' · ') || '—'}
                                </div>
                                <div>
                                  <span className="text-[#D4D4DC]">Uncertain:</span>{' '}
                                  {msg.transparency.uncertain.join(' · ') || 'None noted'}
                                </div>
                                <div>
                                  <span className="text-[#D4D4DC]">Doing now:</span>{' '}
                                  {msg.transparency.doingNow.join(' · ') || '—'}
                                </div>
                                <div>
                                  <span className="text-[#D4D4DC]">Completed:</span>{' '}
                                  {msg.transparency.completed.join(' · ') || '—'}
                                </div>
                                <div>
                                  <span className="text-[#D4D4DC]">Requires approval:</span>{' '}
                                  {msg.transparency.requiresApproval.join(' · ') || 'None'}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                </div>
              );
            })}

            {isGenerating && (
              <div className="flex flex-col items-start animate-fade-in" role="status" aria-live="polite">
                <div className="mb-1.5 flex items-center gap-2 text-[11px] text-[#6A6A76]">
                  <span className="font-medium text-[#D4D4DC]">VISION</span>
                  <span aria-hidden="true">·</span>
                  <span>Replying…</span>
                </div>
                <div className="flex items-center gap-2 text-[13.5px] text-[#A8A8B3]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EF4444]" aria-hidden="true" />
                  <span>{liveStatusStage || 'Thinking…'}</span>
                </div>
              </div>
            )}

            {pendingSensitive.length > 0 && onApprovePending && onDismissPending && (
              <div className="space-y-2 animate-fade-in">
                {pendingSensitive.map((cand, idx) => (
                  <div
                    key={`${cand.title}-${idx}`}
                    className="flex flex-col gap-3 rounded-xl border border-amber-500/25 bg-amber-950/15 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-amber-200">
                          Save sensitive detail? — {cand.title}
                        </div>
                        <p className="mt-0.5 text-[12px] text-[#C4C4CE]">{cand.content}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void onApprovePending(idx)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#F2F2F5] px-2.5 py-1 text-[11px] font-medium text-[#050507] hover:bg-white"
                      >
                        <Check className="h-3 w-3" />
                        Remember
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissPending(idx)}
                        className="rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#A1A1AA] hover:text-[#F2F2F5]"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div ref={endRef} />
          </div>
        </div>

        <ChatDropZone className="border-t border-white/[0.06] px-6 py-4">
          <div className="mx-auto max-w-[720px]">
            <ChatUploadChips compact />
            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#0B0B0F] px-3 py-2 focus-within:border-[#DC2626]/55 transition-colors"
            >
              <ChatUploadButton />
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={isGenerating}
                placeholder={isGenerating ? 'VISION is replying…' : 'Message VISION…'}
                aria-label="Conversation message"
                className="h-9 min-w-0 flex-1 bg-transparent text-[14px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none disabled:opacity-60"
              />
              {isGenerating && onStopGeneration ? (
                <button
                  type="button"
                  onClick={onStopGeneration}
                  aria-label="Stop generation"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#DC2626]/55 bg-[#DC2626]/20 text-red-100 transition-colors hover:bg-[#DC2626]/35"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim() || isGenerating}
                  aria-label={isGenerating ? 'Generating response' : 'Send message'}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#DC2626] text-white transition-colors hover:bg-[#EF4444] disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
                >
                  {isGenerating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowUp className="h-4 w-4" />
                  )}
                </button>
              )}
            </form>
          </div>
        </ChatDropZone>
      </div>
    </div>
  );
};
