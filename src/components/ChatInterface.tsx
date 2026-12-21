import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUp, Check, ChevronDown, Copy, GraduationCap, Loader2, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { getEmotionProfile } from '../controllers/EmotionController';
import type { ConversationThread, PendingSensitiveMemory } from '../types/jarvis';
import { MessageMarkdown } from './chat/MessageMarkdown';
import { ChatDropZone, ChatUploadButton, ChatUploadChips } from './education/ChatUploadBar';

interface ChatInterfaceProps {
  threads: ConversationThread[];
  activeThreadId: string;
  isGenerating?: boolean;
  pendingSensitive?: PendingSensitiveMemory[];
  onApprovePending?: (index: number) => Promise<void>;
  onDismissPending?: (index: number) => void;
  onSelectThread: (id: string) => void;
  onCreateThread: () => void;
  onDeleteThread: (id: string) => void;
  onSendMessage: (text: string) => void;
  onOpenEducation?: () => void;
}

export const ChatInterface: React.FC<ChatInterfaceProps> = ({
  threads,
  activeThreadId,
  isGenerating = false,
  pendingSensitive = [],
  onApprovePending,
  onDismissPending,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  onSendMessage,
  onOpenEducation,
}) => {
  const [draft, setDraft] = useState('');
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0];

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

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#050507]">
      {/* Thread List */}
      <aside className="hidden sm:flex w-[260px] shrink-0 flex-col border-r border-white/[0.06] bg-[#08080B]">
        <div className="flex items-center justify-between px-5 pt-6 pb-4">
          <h2 className="text-[14px] font-medium text-[#F2F2F5]">Conversations</h2>
          <button
            type="button"
            onClick={onCreateThread}
            title="New conversation"
            aria-label="New conversation"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8B8B96] transition-colors hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
          {threads.map((thread) => {
            const active = thread.id === activeThread?.id;
            return (
              <div
                key={thread.id}
                className={`group flex items-start justify-between gap-2 rounded-xl px-3 py-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#14141B] text-[#F2F2F5]'
                    : 'text-[#8B8B96] hover:bg-white/[0.03] hover:text-[#D4D4DC]'
                }`}
                onClick={() => onSelectThread(thread.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{thread.title}</div>
                  <div className="mt-0.5 truncate text-[11px] text-[#5C5C66]">
                    {thread.updatedAt} · {thread.messages.length} messages
                  </div>
                </div>
                {threads.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteThread(thread.id);
                    }}
                    aria-label={`Delete ${thread.title}`}
                    className="opacity-0 group-hover:opacity-100 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#5C5C66] hover:text-[#EF4444] transition-opacity"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Active Conversation Canvas */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-medium text-[#F2F2F5]">
              {activeThread?.title ?? 'Conversations'}
            </h1>
            <p className="mt-0.5 text-[12px] text-[#5C5C66]">
              Connected via OpenRouter · Chats saved locally
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenEducation && (
              <button
                type="button"
                onClick={onOpenEducation}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/30 bg-[#180A0C] px-2.5 py-1.5 text-[12px] font-medium text-[#FCA5A5] hover:border-[#EF4444]/60 hover:text-white whitespace-nowrap"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                <span>Education</span>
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
                    <div className="max-w-[86%] space-y-1.5">
                      <MessageMarkdown content={msg.content} />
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
                  <span>Thinking…</span>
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
            </form>
          </div>
        </ChatDropZone>
      </div>
    </div>
  );
};
