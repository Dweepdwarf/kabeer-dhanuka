import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Download,
  GraduationCap,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { getEmotionProfile } from '../../controllers/EmotionController';
import type { ChatMessage, ConversationThread, PendingSensitiveMemory } from '../../types/jarvis';
import { MessageMarkdown } from './MessageMarkdown';
import { ChatSourcesList } from './ChatSourcesList';
import { RichResultCards } from './RichResultCards';
import { sanitizeForSpeech } from '../../services/responseSanitizer';
import { ChatDropZone, ChatUploadButton, ChatUploadChips } from '../education/ChatUploadBar';

interface ConversationDrawerProps {
  open: boolean;
  threads: ConversationThread[];
  activeThreadId: string;
  isGenerating?: boolean;
  pendingSensitive?: PendingSensitiveMemory[];
  onClose: () => void;
  onSelectThread: (id: string) => void;
  onCreateThread: () => void;
  onRenameThread: (id: string, title: string) => void;
  onDeleteThread: (id: string) => void;
  onImportThread: (thread: ConversationThread) => void;
  onSendMessage: (text: string) => void;
  onStopGeneration?: () => void;
  onRegenerateLast?: () => void;
  onApprovePending?: (index: number) => Promise<void>;
  onDismissPending?: (index: number) => void;
  onOpenEducation?: () => void;
}

const STARTER_PROMPTS = [
  'Summarize what we can build together today',
  'Help me think through a technical problem',
  'Draft a concise message for me',
  'Explain a concept simply with an example',
];

function threadToMarkdown(thread: ConversationThread): string {
  const lines = [`# ${thread.title}`, '', `Exported: ${new Date().toISOString()}`, ''];
  for (const msg of thread.messages) {
    const speaker = msg.role === 'user' ? 'You' : 'VISION';
    lines.push(`### ${speaker} (${msg.timestamp})`);
    lines.push(msg.content);
    lines.push('');
  }
  return lines.join('\n');
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'vision-chat'
  );
}

export const ConversationDrawer: React.FC<ConversationDrawerProps> = ({
  open,
  threads,
  activeThreadId,
  isGenerating = false,
  pendingSensitive = [],
  onClose,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
  onImportThread,
  onSendMessage,
  onStopGeneration,
  onRegenerateLast,
  onApprovePending,
  onDismissPending,
  onOpenEducation,
}) => {
  const [tab, setTab] = useState<'current' | 'history'>('current');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [openDetailsId, setOpenDetailsId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [transferNotice, setTransferNotice] = useState<string | null>(null);
  const [transferMenuOpen, setTransferMenuOpen] = useState(false);

  // Inline rename state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  // Authentic ElevenLabs playback for individual messages (zero browser fallback)
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? threads[0],
    [activeThreadId, threads],
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.preview.toLowerCase().includes(q) ||
        t.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [search, threads]);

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
    setSpeakingId(null);
  }, []);

  useEffect(() => () => stopSpeaking(), [stopSpeaking]);

  useEffect(() => {
    if (!open || tab !== 'current') return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.messages.length, isGenerating, open, tab]);

  useEffect(() => {
    if (!open || tab !== 'current') return;
    const t = window.setTimeout(() => textareaRef.current?.focus(), 200);
    return () => window.clearTimeout(t);
  }, [open, tab]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  const showNotice = useCallback((text: string) => {
    setTransferNotice(text);
    window.setTimeout(() => {
      setTransferNotice((prev) => (prev === text ? null : prev));
    }, 3000);
  }, []);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = draft.trim();
    if (!clean || isGenerating) return;
    onSendMessage(clean);
    setDraft('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => setCopiedMsgId((cur) => (cur === msg.id ? null : cur)), 1500);
    } catch {
      showNotice('Clipboard permission denied.');
    }
  };

  const handleSpeakMessage = async (msg: ChatMessage) => {
    if (speakingId === msg.id) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    const controller = new AbortController();
    speakAbortRef.current = controller;
    setSpeakingId(msg.id);
    try {
      const cleanSpeakText = sanitizeForSpeech(msg.content).slice(0, 500);
      if (!cleanSpeakText) {
        stopSpeaking();
        showNotice('No speakable text in this message.');
        return;
      }
      const res = await fetch('/api/voice/elevenlabs/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanSpeakText }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Add ELEVENLABS_API_KEY in Settings to play voice replies.');
      }
      const blob = await res.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.onended = () => stopSpeaking();
      audio.onerror = () => stopSpeaking();
      audio.src = url;
      await audio.play();
    } catch (err) {
      if (controller.signal.aborted) return;
      stopSpeaking();
      showNotice(
        err instanceof Error
          ? err.message
          : 'ElevenLabs voice playback is unavailable right now.',
      );
    }
  };

  const handleCopyTranscript = async () => {
    if (!activeThread) return;
    setTransferMenuOpen(false);
    try {
      await navigator.clipboard.writeText(threadToMarkdown(activeThread));
      showNotice('Copied conversation transcript.');
    } catch {
      showNotice('Unable to copy transcript.');
    }
  };

  const handleExportMarkdown = () => {
    if (!activeThread) return;
    setTransferMenuOpen(false);
    downloadFile(
      `${slugify(activeThread.title)}.md`,
      threadToMarkdown(activeThread),
      'text/markdown;charset=utf-8',
    );
    showNotice('Downloaded Markdown transcript.');
  };

  const handleExportJson = () => {
    if (!activeThread) return;
    setTransferMenuOpen(false);
    downloadFile(
      `${slugify(activeThread.title)}.json`,
      JSON.stringify({ schema: 'vision-chat/v1', exportedAt: new Date().toISOString(), thread: activeThread }, null, 2),
      'application/json',
    );
    showNotice('Downloaded JSON chat backup.');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        thread?: Partial<ConversationThread>;
      } & Partial<ConversationThread>;
      const raw = parsed.thread ?? parsed;
      if (!raw || !Array.isArray(raw.messages)) {
        throw new Error('Invalid chat backup file.');
      }
      const imported: ConversationThread = {
        id: `thread-import-${Date.now()}`,
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Imported Chat',
        updatedAt: 'Imported',
        preview:
          typeof raw.preview === 'string' && raw.preview.trim()
            ? raw.preview.trim()
            : raw.messages[raw.messages.length - 1]?.content?.slice(0, 80) || 'Imported conversation',
        messages: raw.messages
          .filter((m): m is ChatMessage => Boolean(m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant')))
          .map((m, idx) => ({
            ...m,
            id: `msg-imp-${Date.now()}-${idx}`,
            timestamp: typeof m.timestamp === 'string' ? m.timestamp : 'Imported',
          })),
      };
      onImportThread(imported);
      setTab('current');
      showNotice(`Imported "${imported.title}".`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to import chat file.');
    }
  };

  const commitRename = () => {
    if (editingId && editingTitle.trim()) {
      onRenameThread(editingId, editingTitle.trim());
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const lastUserExists = Boolean(activeThread?.messages.some((m) => m.role === 'user'));

  return (
    <>
      {/* Subtle mobile backdrop scrim */}
      <div
        aria-hidden={!open}
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/55 transition-opacity duration-200 lg:hidden ${
          open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      {/* Sliding right-side conversation drawer */}
      <aside
        aria-label="VISION Conversations"
        aria-hidden={!open}
        className={`fixed top-0 right-0 bottom-0 z-40 flex w-full max-w-[420px] flex-col border-l border-white/[0.075] bg-[#07070A]/96 backdrop-blur-xl shadow-[-24px_0_64px_rgba(0,0,0,0.65)] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          open ? 'translate-x-0 pointer-events-auto' : 'translate-x-full pointer-events-none'
        }`}
      >
        {/* Top bar */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.068] px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <MessageSquare className="h-4 w-4 shrink-0 text-[#EF4444]" />
            <span className="truncate text-[13.5px] font-semibold tracking-tight text-[#F2F2F5]">
              {tab === 'history' ? 'All Chats' : activeThread?.title || 'Conversation'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {onOpenEducation && (
              <button
                type="button"
                onClick={onOpenEducation}
                title="Open Education Mode"
                aria-label="Open Education Mode"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DC2626]/28 bg-[#180A0C] px-2 text-[11px] font-medium text-[#FCA5A5] transition hover:border-[#EF4444]/60 hover:text-white whitespace-nowrap"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Learn</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onCreateThread();
                setTab('current');
              }}
              title="New chat"
              aria-label="New chat"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9AA6] transition hover:bg-white/[0.06] hover:text-[#F2F2F5]"
            >
              <Plus className="h-4 w-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setTransferMenuOpen((v) => !v)}
                title="Transfer or export chat"
                aria-label="Transfer or export chat"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9AA6] transition hover:bg-white/[0.06] hover:text-[#F2F2F5]"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              {transferMenuOpen && (
                <div className="absolute right-0 top-9 z-50 w-48 overflow-hidden rounded-xl border border-white/[0.1] bg-[#0D0D12] py-1 shadow-xl text-[12px]">
                  <button
                    type="button"
                    onClick={() => void handleCopyTranscript()}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[#E4E4EA] hover:bg-white/[0.06]"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#8B8B96]" /> Copy transcript
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[#E4E4EA] hover:bg-white/[0.06]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#8B8B96]" /> Export Markdown
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[#E4E4EA] hover:bg-white/[0.06]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#8B8B96]" /> Export JSON backup
                  </button>
                  <div className="my-1 border-t border-white/[0.06]" />
                  <button
                    type="button"
                    onClick={() => {
                      setTransferMenuOpen(false);
                      importInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-[#E4E4EA] hover:bg-white/[0.06]"
                  >
                    <Upload className="h-3.5 w-3.5 text-[#EF4444]" /> Import JSON chat
                  </button>
                </div>
              )}
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleImportJson(e)}
                className="hidden"
              />
            </div>

            <button
              type="button"
              onClick={onClose}
              title="Close conversations (Esc)"
              aria-label="Close conversations"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9AA6] transition hover:bg-white/[0.06] hover:text-[#F2F2F5]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Clean underline switcher: Current Chat | All Chats */}
        <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.068] px-4">
          <button
            type="button"
            onClick={() => setTab('current')}
            className={`relative px-2.5 py-2.5 text-[12px] font-medium transition ${
              tab === 'current' ? 'text-[#F2F2F5]' : 'text-[#8B8B96] hover:text-[#D4D4DC]'
            }`}
          >
            Current Chat
            {tab === 'current' && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#DC2626]" />}
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`relative px-2.5 py-2.5 text-[12px] font-medium transition ${
              tab === 'history' ? 'text-[#F2F2F5]' : 'text-[#8B8B96] hover:text-[#D4D4DC]'
            }`}
          >
            All Chats · <span className="tabular-nums">{threads.length}</span>
            {tab === 'history' && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#DC2626]" />}
          </button>
        </div>

        {transferNotice && (
          <div className="shrink-0 border-b border-white/[0.06] bg-[#111118] px-4 py-2 text-[11.5px] text-[#E4E4EA]">
            {transferNotice}
          </div>
        )}

        {/* TAB 1: ALL STORED CHATS */}
        {tab === 'history' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E78]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search stored chats…"
                  className="w-full rounded-lg border border-white/[0.08] bg-[#0D0D12] py-1.5 pl-8 pr-3 text-[12.5px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none focus:border-[#DC2626]/55"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  onCreateThread();
                  setTab('current');
                }}
                className="shrink-0 rounded-lg bg-[#DC2626] px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-[#EF4444]"
              >
                New
              </button>
            </div>

            <div className="flex-1 divide-y divide-white/[0.05] overflow-y-auto px-3 py-1">
              {filteredThreads.length === 0 ? (
                <div className="px-3 py-12 text-center text-[12.5px] text-[#6E6E78]">
                  No conversations match &ldquo;{search}&rdquo;.
                </div>
              ) : (
                filteredThreads.map((thread) => {
                  const active = thread.id === activeThread?.id;
                  const isEditing = editingId === thread.id;
                  return (
                    <div
                      key={thread.id}
                      onClick={() => {
                        if (isEditing) return;
                        onSelectThread(thread.id);
                        setTab('current');
                      }}
                      className={`group flex cursor-pointer items-start justify-between gap-2 rounded-lg px-2.5 py-3 my-0.5 transition ${
                        active ? 'bg-white/[0.06] text-[#F2F2F5]' : 'hover:bg-white/[0.03] text-[#C4C4CE]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingTitle}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onBlur={commitRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename();
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="w-full rounded bg-[#050507] px-2 py-0.5 text-[13px] text-[#F2F2F5] outline-none ring-1 ring-[#DC2626]/60"
                          />
                        ) : (
                          <div className="truncate text-[13px] font-medium text-[#F2F2F5]">
                            {thread.title}
                          </div>
                        )}
                        <div className="mt-0.5 truncate text-[11.5px] text-[#787884]">
                          {thread.preview || 'Empty conversation'}
                        </div>
                        <div className="mt-1 text-[10.5px] tabular-nums text-[#5C5C66]">
                          {thread.updatedAt} · {thread.messages.length} msgs
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          aria-label={`Rename ${thread.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingId(thread.id);
                            setEditingTitle(thread.title);
                          }}
                          className="rounded p-1.5 text-[#787884] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {threads.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Delete ${thread.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteThread(thread.id);
                            }}
                            className="rounded p-1.5 text-[#787884] hover:bg-red-500/10 hover:text-[#EF4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="shrink-0 border-t border-white/[0.06] px-4 py-2.5 text-[11px] text-[#5C5C66]">
              Chats save automatically in this browser. Export JSON or Markdown anytime to transfer.
            </div>
          </div>
        ) : (
          /* TAB 2: ACTIVE CONVERSATION */
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
              {(activeThread?.messages ?? []).map((msg, idx) => {
                const isUser = msg.role === 'user';
                const emo = msg.emotion && msg.emotion !== 'neutral' ? getEmotionProfile(msg.emotion) : null;
                const isLastAssistant =
                  !isUser &&
                  !msg.isError &&
                  idx === (activeThread?.messages.length ?? 0) - 1;

                return (
                  <div
                    key={msg.id}
                    className={`group flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {/* Quiet unboxed metadata line */}
                    <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6A6A76]">
                      <span className={isUser ? 'text-[#8B8B96]' : 'font-medium text-[#D4D4DC]'}>
                        {isUser ? 'You' : 'VISION'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{msg.timestamp}</span>
                      {!isUser && emo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{emo.label}</span>
                        </>
                      )}
                      {!isUser && msg.agent && msg.agent !== 'JARVIS Core' && msg.agent !== 'VISION' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{msg.agent}</span>
                        </>
                      )}
                      {msg.viaVoice && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Voice</span>
                        </>
                      )}
                      {msg.isError && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-300">Error</span>
                        </>
                      )}
                    </div>

                    {isUser ? (
                      <div className="max-w-[86%] rounded-2xl rounded-tr-sm bg-[#16161E] px-3.5 py-2.5 text-[13.5px] leading-[1.6] text-[#F2F2F5] whitespace-pre-wrap">
                        {msg.content}
                      </div>
                    ) : msg.isError ? (
                      <div
                        role="alert"
                        className="flex max-w-[94%] items-start gap-2 rounded-xl border border-red-500/25 bg-red-950/25 px-3.5 py-2.5 text-[13px] leading-relaxed text-red-200"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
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
                          <div className="w-full max-w-[96%] space-y-2 text-[#DFDFE6]">
                            <MessageMarkdown content={msg.content} compact />
                            {msg.richResult && (
                              <RichResultCards
                                richResult={msg.richResult}
                                compact
                                onFollowUpPrompt={onSendMessage}
                              />
                            )}
                            {((!hasFullRichCards && msg.sources?.length) || msg.searchNotice) && (
                              <ChatSourcesList
                                sources={hasFullRichCards ? undefined : msg.sources}
                                searchNotice={msg.searchNotice}
                                compact
                              />
                            )}
                          </div>
                        );
                      })()
                    )}

                    {/* Message action bar (subtle on hover / always visible on last assistant reply) */}
                    {!msg.isError && msg.content.trim() && (
                      <div
                        className={`mt-1.5 flex items-center gap-2 text-[11px] text-[#6E6E7A] transition-opacity ${
                          isLastAssistant ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/[0.05] hover:text-[#E4E4EA]"
                        >
                          {copiedMsgId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        {!isUser && (
                          <button
                            type="button"
                            onClick={() => void handleSpeakMessage(msg)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/[0.05] hover:text-[#E4E4EA]"
                          >
                            {speakingId === msg.id ? (
                              <Square className="h-2.5 w-2.5 fill-current text-[#EF4444]" />
                            ) : (
                              <Volume2 className="h-3 w-3" />
                            )}
                            <span>{speakingId === msg.id ? 'Stop' : 'Speak'}</span>
                          </button>
                        )}
                        {isLastAssistant && lastUserExists && onRegenerateLast && !isGenerating && (
                          <button
                            type="button"
                            onClick={onRegenerateLast}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/[0.05] hover:text-[#E4E4EA]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Collapsible Intelligence details */}
                    {!isUser &&
                      !msg.isError &&
                      (msg.collaboration || msg.goalPlan || msg.qualityReview || msg.transparency) && (
                        <div className="mt-1 w-full">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenDetailsId(openDetailsId === msg.id ? null : msg.id)
                            }
                            aria-expanded={openDetailsId === msg.id}
                            className="inline-flex items-center gap-1 text-[11px] text-[#6A6A76] hover:text-[#B4B4BE]"
                          >
                            <ChevronDown
                              className={`h-3 w-3 transition-transform ${
                                openDetailsId === msg.id ? 'rotate-180' : ''
                              }`}
                            />
                            <span>Details</span>
                          </button>
                          {openDetailsId === msg.id && (
                            <div className="mt-1.5 space-y-2 rounded-lg border border-white/[0.068] bg-[#0B0B10] p-3 text-[11px] leading-relaxed text-[#9A9AA6]">
                              {msg.collaboration && (
                                <div>
                                  <div className="font-medium text-[#D4D4DC]">
                                    Lead: {msg.collaboration.leadAgent}
                                  </div>
                                  <div>
                                    {msg.collaboration.collaborators.map((c) => c.agent).join(' → ')}
                                  </div>
                                </div>
                              )}
                              {msg.goalPlan && (
                                <div>
                                  <div className="font-medium text-[#D4D4DC]">
                                    Plan · {msg.goalPlan.category.replace(/_/g, ' ')}
                                  </div>
                                  <ol className="mt-0.5 list-decimal pl-4 space-y-0.5">
                                    {msg.goalPlan.steps.map((s) => (
                                      <li key={s.id}>{s.title}</li>
                                    ))}
                                  </ol>
                                </div>
                              )}
                              {msg.qualityReview && (
                                <div>
                                  <div className="font-medium text-[#D4D4DC]">
                                    Quality: {msg.qualityReview.relevant} · Complete: {msg.qualityReview.taskComplete}
                                  </div>
                                  <div>{msg.qualityReview.improvementNote}</div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                  </div>
                );
              })}

              {/* Quick starter suggestions on fresh chats */}
              {(activeThread?.messages.length ?? 0) <= 1 && !isGenerating && (
                <div className="pt-2 space-y-2">
                  <div className="text-[11px] text-[#6E6E7A]">Try asking</div>
                  <div className="flex flex-col gap-1.5">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => onSendMessage(prompt)}
                        className="rounded-lg border border-white/[0.068] bg-[#0D0D12] px-3 py-2 text-left text-[12.5px] text-[#C8C8D2] transition hover:border-[#DC2626]/40 hover:text-[#F2F2F5]"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {isGenerating && (
                <div className="flex items-center gap-2 text-[12.5px] text-[#9A9AA6]" role="status">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EF4444]" />
                  <span>VISION is replying…</span>
                </div>
              )}

              {pendingSensitive.length > 0 && onApprovePending && onDismissPending && (
                <div className="space-y-2">
                  {pendingSensitive.map((cand, idx) => (
                    <div
                      key={`${cand.title}-${idx}`}
                      className="rounded-xl border border-amber-500/25 bg-amber-950/15 p-3 text-[12px]"
                    >
                      <div className="flex items-start gap-2">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-amber-200">
                            Remember sensitive detail? — {cand.title}
                          </div>
                          <p className="mt-0.5 text-[#C4C4CE]">{cand.content}</p>
                        </div>
                      </div>
                      <div className="mt-2.5 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onDismissPending(idx)}
                          className="rounded-md border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#A1A1AA] hover:text-[#F2F2F5]"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          onClick={() => void onApprovePending(idx)}
                          className="rounded-md bg-[#DC2626] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#EF4444]"
                        >
                          Remember
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div ref={endRef} />
            </div>

            {/* Multiline auto-growing composer with document uploads */}
            <ChatDropZone
              onUploaded={(_, name) => showNotice(`Attached "${name}" — saved to Document Library.`)}
              onError={showNotice}
              className="shrink-0 border-t border-white/[0.068] bg-[#07070A] px-3.5 py-3"
            >
              <ChatUploadChips compact />
              <form
                onSubmit={handleSubmit}
                className="flex items-end gap-2 rounded-xl border border-white/[0.09] bg-[#0D0D12] px-3 py-2 transition focus-within:border-[#DC2626]/55"
              >
                <ChatUploadButton
                  onUploaded={(_, name) => showNotice(`Attached "${name}" — indexing in background.`)}
                  onError={showNotice}
                />
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={isGenerating}
                  placeholder="Message VISION… (Shift+Enter for new line)"
                  aria-label="Message VISION"
                  className="max-h-[132px] min-h-[24px] min-w-0 flex-1 resize-none bg-transparent text-[13.5px] leading-[1.5] text-[#F2F2F5] placeholder-[#646470] outline-none disabled:opacity-60"
                />
                {isGenerating && onStopGeneration ? (
                  <button
                    type="button"
                    onClick={onStopGeneration}
                    aria-label="Stop generating"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.14] bg-white/[0.06] text-[#F2F2F5] hover:bg-white/[0.12]"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!draft.trim() || isGenerating}
                    aria-label="Send message"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#DC2626] text-white transition hover:bg-[#EF4444] disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                )}
              </form>
            </ChatDropZone>
          </div>
        )}
      </aside>
    </>
  );
};
