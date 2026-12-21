import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckSquare,
  Clock,
  Download,
  FolderGit2,
  Heart,
  History,
  Loader2,
  LogIn,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { memoryRepository } from '../services/memoryClient';
import type {
  MemoryCentreSnapshot,
  MemoryItem,
  MemoryTimelineEntry,
  MemoryVersionRecord,
  PendingSensitiveMemory,
  ProjectRecord,
} from '../types/jarvis';

interface MemoryPanelProps {
  items: MemoryItem[];
  isAuthenticated: boolean;
  authLoading: boolean;
  userEmail: string | null;
  loading: boolean;
  error: string | null;
  autoExtraction: boolean;
  pendingSensitive: PendingSensitiveMemory[];
  onSignIn: () => Promise<void>;
  onAddItem: (
    item: Omit<MemoryItem, 'id' | 'updatedAt'>,
    options?: { confirmSensitive?: boolean },
  ) => Promise<void>;
  onUpdateItem: (
    id: string,
    item: Omit<MemoryItem, 'id' | 'updatedAt'>,
    options?: { confirmSensitive?: boolean },
  ) => Promise<void>;
  onRemoveItem: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
  onToggleAutoExtraction: (next: boolean) => Promise<void>;
  onApprovePending: (index: number) => Promise<void>;
  onDismissPending: (index: number) => void;
  onRefresh: () => Promise<void>;
}

type TabKey =
  | 'overview'
  | 'personal'
  | 'conversations'
  | 'projects'
  | 'knowledge'
  | 'emotional'
  | 'preferences'
  | 'recent'
  | 'frequent'
  | 'timeline';

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function sourceBadgeLabel(sourceType?: string): string {
  switch (sourceType) {
    case 'explicit':
      return 'Explicit';
    case 'auto_extracted':
      return 'Auto-extracted';
    case 'inferred':
      return 'Inferred cue';
    case 'migrated':
      return 'Migrated';
    case 'imported':
      return 'Imported';
    default:
      return 'Saved';
  }
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({
  isAuthenticated,
  authLoading,
  userEmail,
  error,
  autoExtraction,
  pendingSensitive,
  onSignIn,
  onClearAll,
  onToggleAutoExtraction,
  onApprovePending,
  onDismissPending,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [snapshot, setSnapshot] = useState<MemoryCentreSnapshot | null>(null);
  const [centreLoading, setCentreLoading] = useState(false);
  const [centreError, setCentreError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [emotionalEnabled, setEmotionalEnabled] = useState(true);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmClearCategory, setConfirmClearCategory] = useState<string | null>(null);

  // Version history drawer
  const [versionsOpen, setVersionsOpen] = useState<{
    table: string;
    id: string;
    title: string;
  } | null>(null);
  const [versions, setVersions] = useState<MemoryVersionRecord[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);

  // Creation modals/forms
  const [showAddForm, setShowAddForm] = useState(false);
  const [addKind, setAddKind] = useState<'personal' | 'knowledge' | 'preference' | 'project'>('personal');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftExtra1, setDraftExtra1] = useState('');
  const [draftExtra2, setDraftExtra2] = useState('');
  const [draftExtra3, setDraftExtra3] = useState('');
  const [saving, setSaving] = useState(false);

  // Inline edit personal memory
  const [editingPersonalId, setEditingPersonalId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  // Project inline task input
  const [taskInputs, setTaskInputs] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadSnapshot = useCallback(async () => {
    setCentreLoading(true);
    setCentreError(null);
    try {
      const data = await memoryRepository.getCentreSnapshot();
      setSnapshot(data);
      setEmotionalEnabled(data.settings.emotionalMemoryEnabled);
    } catch (err) {
      setCentreError(
        err instanceof Error ? err.message : 'Unable to load memory centre right now.',
      );
    } finally {
      setCentreLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, isAuthenticated]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3500);
  };

  const openVersionHistory = async (table: string, id: string, title: string) => {
    setVersionsOpen({ table, id, title });
    setVersionsLoading(true);
    try {
      const list = await memoryRepository.getVersions(table, id);
      setVersions(list);
    } catch {
      setVersions([]);
    } finally {
      setVersionsLoading(false);
    }
  };

  const handleToggleEmotionalMemory = async () => {
    const next = !emotionalEnabled;
    setEmotionalEnabled(next);
    try {
      await memoryRepository.updateSettings({ emotionalMemoryEnabled: next });
      await loadSnapshot();
      flashNotice(`Emotional memory ${next ? 'enabled' : 'paused'}.`);
    } catch (err) {
      setEmotionalEnabled(!next);
      setCentreError(err instanceof Error ? err.message : 'Failed to update setting.');
    }
  };

  const handleExport = async () => {
    try {
      const backup = await memoryRepository.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jarvis-memory-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      flashNotice('Memory backup downloaded.');
    } catch (err) {
      setCentreError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text) as unknown;
      const result = await memoryRepository.importBackup(payload);
      await loadSnapshot();
      await onRefresh();
      flashNotice(
        `Imported ${result.imported} item${result.imported === 1 ? '' : 's'}${
          result.skippedSecrets > 0 ? ` (${result.skippedSecrets} skipped for security)` : ''
        }.`,
      );
    } catch (err) {
      setCentreError(err instanceof Error ? err.message : 'Invalid backup JSON file.');
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitle.trim() || saving) return;
    setSaving(true);
    setCentreError(null);
    try {
      if (addKind === 'personal') {
        await memoryRepository.createPersonal({
          title: draftTitle.trim(),
          content: draftContent.trim(),
        });
      } else if (addKind === 'knowledge') {
        await memoryRepository.createKnowledge({
          title: draftTitle.trim(),
          content: draftContent.trim(),
          summary: draftExtra1.trim() || undefined,
          sourceReference: draftExtra2.trim() || undefined,
        });
      } else if (addKind === 'preference') {
        await memoryRepository.savePreference({
          label: draftTitle.trim(),
          value: draftContent.trim(),
          rationale: draftExtra1.trim() || undefined,
        });
      } else {
        await memoryRepository.createProject({
          name: draftTitle.trim(),
          purpose: draftContent.trim(),
          goals: draftExtra1.trim(),
          currentProgress: draftExtra2.trim(),
          nextSteps: draftExtra3.trim(),
        });
      }
      setDraftTitle('');
      setDraftContent('');
      setDraftExtra1('');
      setDraftExtra2('');
      setDraftExtra3('');
      setShowAddForm(false);
      await loadSnapshot();
      await onRefresh();
      flashNotice('Saved to memory.');
    } catch (err) {
      setCentreError(err instanceof Error ? err.message : 'Unable to save memory.');
    } finally {
      setSaving(false);
    }
  };

  const handleFeedback = async (
    memoryTable: string,
    memoryId: string,
    feedbackType: 'helpful' | 'unhelpful',
  ) => {
    try {
      await memoryRepository.sendFeedback({ memoryTable, memoryId, feedbackType });
      flashNotice('Feedback recorded.');
    } catch {
      // Quiet
    }
  };

  const handleAddProjectTask = async (project: ProjectRecord) => {
    const title = (taskInputs[project.id] ?? '').trim();
    if (!title) return;
    try {
      await memoryRepository.addProjectTask(project.id, title);
      setTaskInputs((prev) => ({ ...prev, [project.id]: '' }));
      await loadSnapshot();
    } catch (err) {
      setCentreError(err instanceof Error ? err.message : 'Unable to add task.');
    }
  };

  const handleDeleteCategory = async (category: string) => {
    try {
      await memoryRepository.deleteCategory(category);
      setConfirmClearCategory(null);
      await loadSnapshot();
      await onRefresh();
      flashNotice(`Cleared ${category} memories.`);
    } catch (err) {
      setCentreError(err instanceof Error ? err.message : 'Unable to clear category.');
    }
  };

  const q = query.trim().toLowerCase();

  const filteredPersonal = useMemo(
    () =>
      (snapshot?.personalMemories ?? []).filter(
        (m) =>
          !q ||
          m.title.toLowerCase().includes(q) ||
          m.content.toLowerCase().includes(q) ||
          m.sourceLabel.toLowerCase().includes(q),
      ),
    [snapshot, q],
  );

  const filteredKnowledge = useMemo(
    () =>
      (snapshot?.knowledgeMemories ?? []).filter(
        (k) =>
          !q ||
          k.title.toLowerCase().includes(q) ||
          k.content.toLowerCase().includes(q) ||
          (k.summary ?? '').toLowerCase().includes(q),
      ),
    [snapshot, q],
  );

  const filteredPrefs = useMemo(
    () =>
      (snapshot?.userPreferences ?? []).filter(
        (p) => !q || p.label.toLowerCase().includes(q) || p.value.toLowerCase().includes(q),
      ),
    [snapshot, q],
  );

  const filteredProjects = useMemo(
    () =>
      (snapshot?.projects ?? []).filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.purpose.toLowerCase().includes(q) ||
          p.goals.toLowerCase().includes(q) ||
          p.currentProgress.toLowerCase().includes(q),
      ),
    [snapshot, q],
  );

  const tabs: Array<{ key: TabKey; label: string; count?: number; icon: React.ReactNode }> = [
    { key: 'overview', label: 'Overview', icon: <Sparkles className="h-3.5 w-3.5" /> },
    {
      key: 'personal',
      label: 'Personal',
      count: snapshot?.counts.personal,
      icon: <User className="h-3.5 w-3.5" />,
    },
    {
      key: 'conversations',
      label: 'Conversations',
      count: snapshot?.counts.conversations,
      icon: <MessageSquare className="h-3.5 w-3.5" />,
    },
    {
      key: 'projects',
      label: 'Projects',
      count: snapshot?.counts.projects,
      icon: <FolderGit2 className="h-3.5 w-3.5" />,
    },
    {
      key: 'knowledge',
      label: 'Knowledge',
      count: snapshot?.counts.knowledge,
      icon: <BookOpen className="h-3.5 w-3.5" />,
    },
    {
      key: 'emotional',
      label: 'Emotional',
      count: snapshot?.counts.emotionalContext,
      icon: <Heart className="h-3.5 w-3.5" />,
    },
    {
      key: 'preferences',
      label: 'Preferences',
      count: snapshot?.counts.preferences,
      icon: <Sliders className="h-3.5 w-3.5" />,
    },
    { key: 'recent', label: 'Recently Added', icon: <Clock className="h-3.5 w-3.5" /> },
    { key: 'frequent', label: 'Frequently Retrieved', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { key: 'timeline', label: 'Timeline', icon: <History className="h-3.5 w-3.5" /> },
  ];

  const renderTimelineRows = (rows: MemoryTimelineEntry[]) => {
    const filtered = rows.filter(
      (r) => !q || r.title.toLowerCase().includes(q) || r.preview.toLowerCase().includes(q),
    );
    if (filtered.length === 0) {
      return (
        <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-8 text-center text-[13px] text-[#8B8B96]">
          No memory records in this view yet.
        </div>
      );
    }
    return (
      <div className="space-y-2.5">
        {filtered.map((entry) => (
          <div
            key={`${entry.memoryTable}-${entry.id}`}
            className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] px-4 py-3.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-medium text-[#F2F2F5]">{entry.title}</span>
                  <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#8B8B96]">
                    {entry.category}
                  </span>
                  <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#9A9AA5]">
                    {sourceBadgeLabel(entry.sourceType)}
                  </span>
                  <span className="text-[11px] text-[#6E6E78]">v{entry.version}</span>
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-[#A3A3AE]">{entry.preview}</p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[#6E6E78]">
                  <span>Source: {entry.sourceLabel}</span>
                  <span>Importance: {Math.round(entry.importance * 100)}%</span>
                  <span>Retrieved: {entry.retrievalCount}×</span>
                  <span>Updated: {formatShortDate(entry.updatedAtIso)}</span>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void openVersionHistory(entry.memoryTable, entry.id, entry.title)}
                  className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:border-white/[0.14] hover:text-[#F2F2F5]"
                  title="Version history"
                >
                  <History className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleFeedback(entry.memoryTable, entry.id, 'helpful')}
                  className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:border-white/[0.14] hover:text-emerald-300"
                  title="Helpful"
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleFeedback(entry.memoryTable, entry.id, 'unhelpful')}
                  className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:border-white/[0.14] hover:text-amber-300"
                  title="Outdated or unhelpful"
                >
                  <ThumbsDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-5 py-7 md:px-10">
      <div className="mx-auto max-w-[1120px] space-y-6">
        {/* Header */}
        <header className="flex flex-col gap-4 border-b border-white/[0.06] pb-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
              Memory Management Centre
            </h1>
            <p className="mt-1.5 text-[14px] text-[#8B8B96]">
              {isAuthenticated
                ? `Private local-first memory across conversations, projects, knowledge, and preferences for ${userEmail ?? 'your account'}.`
                : 'Local-first memory stored persistently in SQLite on this device. Connect your own Neon database in Settings → Database for cloud sync.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isAuthenticated && (
              <button
                type="button"
                disabled={authLoading}
                onClick={() => void onSignIn()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-transparent px-3 py-1.5 text-[12px] font-medium text-[#A1A1AA] hover:border-white/[0.2] hover:text-[#F2F2F5]"
              >
                {authLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogIn className="h-3.5 w-3.5" />
                )}
                Optional sign-in
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={autoExtraction}
              onClick={() => void onToggleAutoExtraction(!autoExtraction)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                autoExtraction
                  ? 'border-white/[0.16] bg-white/[0.07] text-[#F2F2F5]'
                  : 'border-white/[0.06] bg-transparent text-[#8B8B96]'
              }`}
            >
              <span>Auto-extract</span>
              <span className="text-[11px] opacity-75">{autoExtraction ? 'On' : 'Off'}</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={emotionalEnabled}
              onClick={() => void handleToggleEmotionalMemory()}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                emotionalEnabled
                  ? 'border-white/[0.16] bg-white/[0.07] text-[#F2F2F5]'
                  : 'border-white/[0.06] bg-transparent text-[#8B8B96]'
              }`}
            >
              <span>Emotional memory</span>
              <span className="text-[11px] opacity-75">{emotionalEnabled ? 'On' : 'Off'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.16] bg-white/[0.09] px-3 py-1.5 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.14]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add memory
            </button>
          </div>
        </header>

        <>
            {/* Status / error banners */}
            {(centreError || error) && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-red-400/25 bg-red-500/10 px-4 py-2.5 text-[13px] text-red-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{centreError || error}</span>
                </div>
                {centreError && (
                  <button type="button" onClick={() => setCentreError(null)}>
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
            {notice && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-4 py-2 text-[13px] text-emerald-200">
                <Check className="h-4 w-4" />
                <span>{notice}</span>
              </div>
            )}

            {/* Pending sensitive confirmations */}
            {pendingSensitive.length > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-amber-200">
                  <ShieldAlert className="h-4 w-4" />
                  Confirm sensitive memories before saving
                </div>
                {pendingSensitive.map((p, idx) => (
                  <div
                    key={`${p.title}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0B0B0F] px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium text-[#F2F2F5]">{p.title}</p>
                      <p className="text-[12px] text-[#8B8B96]">{p.content}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void onApprovePending(idx).then(() => loadSnapshot())}
                        className="rounded-lg border border-white/[0.16] bg-white/[0.08] px-3 py-1 text-[12px] text-[#F2F2F5] hover:bg-white/[0.14]"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissPending(idx)}
                        className="rounded-lg border border-white/[0.06] px-3 py-1 text-[12px] text-[#8B8B96] hover:text-[#F2F2F5]"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Add Memory Form */}
            {showAddForm && (
              <form
                onSubmit={(e) => void handleCreateSubmit(e)}
                className="space-y-3 rounded-xl border border-white/[0.1] bg-[#0B0B0F] p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(['personal', 'project', 'knowledge', 'preference'] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setAddKind(kind)}
                        className={`rounded-lg border px-2.5 py-1 text-[12px] capitalize ${
                          addKind === kind
                            ? 'border-white/[0.18] bg-white/[0.1] text-[#F2F2F5]'
                            : 'border-white/[0.06] text-[#8B8B96]'
                        }`}
                      >
                        {kind}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="text-[#8B8B96] hover:text-[#F2F2F5]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <input
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder={
                    addKind === 'project'
                      ? 'Project name'
                      : addKind === 'preference'
                        ? 'Preference label (e.g., Explanation style)'
                        : 'Title'
                  }
                  className="w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[13px] text-[#F2F2F5] placeholder-[#6E6E78] focus:border-white/[0.2] focus:outline-none"
                  required
                />
                <textarea
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  rows={3}
                  placeholder={
                    addKind === 'project'
                      ? 'Project purpose and overview'
                      : addKind === 'preference'
                        ? 'Preferred behavior (e.g., Give direct logical steps during debugging)'
                        : 'Memory details (passwords, API keys, and tokens are automatically blocked)'
                  }
                  className="w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[13px] text-[#F2F2F5] placeholder-[#6E6E78] focus:border-white/[0.2] focus:outline-none"
                  required={addKind !== 'project'}
                />
                {(addKind === 'project' || addKind === 'knowledge' || addKind === 'preference') && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      value={draftExtra1}
                      onChange={(e) => setDraftExtra1(e.target.value)}
                      placeholder={
                        addKind === 'project'
                          ? 'Goals'
                          : addKind === 'knowledge'
                            ? 'Short summary (optional)'
                            : 'Rationale (optional)'
                      }
                      className="rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] focus:outline-none"
                    />
                    {addKind !== 'preference' && (
                      <input
                        value={draftExtra2}
                        onChange={(e) => setDraftExtra2(e.target.value)}
                        placeholder={
                          addKind === 'project' ? 'Current progress' : 'Source reference (optional)'
                        }
                        className="rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] focus:outline-none"
                      />
                    )}
                    {addKind === 'project' && (
                      <input
                        value={draftExtra3}
                        onChange={(e) => setDraftExtra3(e.target.value)}
                        placeholder="Next steps"
                        className="rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] focus:outline-none sm:col-span-2"
                      />
                    )}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="rounded-lg border border-white/[0.06] px-3 py-1.5 text-[12px] text-[#8B8B96]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.16] bg-white/[0.1] px-4 py-1.5 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.16]"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save
                  </button>
                </div>
              </form>
            )}

            {/* Search + Backup / Reset toolbar */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E78]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search memories, projects, knowledge, preferences..."
                  className="w-full rounded-lg border border-white/[0.06] bg-[#0B0B0F] py-2 pl-9 pr-3 text-[13px] text-[#F2F2F5] placeholder-[#6E6E78] focus:border-white/[0.16] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleExport()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#A3A3AE] hover:border-white/[0.14] hover:text-[#F2F2F5]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#A3A3AE] hover:border-white/[0.14] hover:text-[#F2F2F5]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handleImportFile(e)}
                />
                {confirmClearAll ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-500/10 px-2.5 py-1 text-[12px]">
                    <span className="text-red-200">Clear everything?</span>
                    <button
                      type="button"
                      onClick={() =>
                        void onClearAll().then(async () => {
                          setConfirmClearAll(false);
                          await loadSnapshot();
                          flashNotice('All memories cleared.');
                        })
                      }
                      className="font-medium text-red-100 underline"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="text-[#8B8B96]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#8B8B96] hover:border-red-400/30 hover:text-red-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear all
                  </button>
                )}
              </div>
            </div>

            {/* Section Tabs */}
            <nav className="flex gap-1.5 overflow-x-auto pb-1">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] transition-colors ${
                    activeTab === tab.key
                      ? 'border-white/[0.16] bg-white/[0.08] text-[#F2F2F5]'
                      : 'border-white/[0.06] bg-[#0B0B0F] text-[#8B8B96] hover:text-[#F2F2F5]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span className="text-[11px] opacity-65">{tab.count}</span>
                  )}
                </button>
              ))}
            </nav>

            {/* Pending Conflicts */}
            {snapshot && snapshot.conflicts.length > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.05] p-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                  {snapshot.conflicts.length} potential memory conflict
                  {snapshot.conflicts.length === 1 ? '' : 's'} detected
                </div>
                {snapshot.conflicts.map((c) => (
                  <div
                    key={c.currentId}
                    className="rounded-lg border border-white/[0.06] bg-[#0B0B0F] p-3 text-[12px]"
                  >
                    <p className="font-medium text-[#F2F2F5]">{c.currentTitle}</p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div className="rounded border border-white/[0.06] p-2">
                        <div className="text-[10px] uppercase text-[#6E6E78]">
                          Previous ({formatShortDate(c.conflictingUpdatedAtIso)})
                        </div>
                        <p className="mt-1 text-[#A3A3AE]">{c.conflictingContent}</p>
                      </div>
                      <div className="rounded border border-white/[0.12] p-2">
                        <div className="text-[10px] uppercase text-[#9A9AA5]">
                          Newer ({formatShortDate(c.currentUpdatedAtIso)})
                        </div>
                        <p className="mt-1 text-[#F2F2F5]">{c.currentContent}</p>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(['keep_new', 'keep_existing', 'merge'] as const).map((action) => (
                        <button
                          key={action}
                          type="button"
                          onClick={() =>
                            void memoryRepository
                              .resolveConflict({
                                currentId: c.currentId,
                                conflictingId: c.conflictingId,
                                action,
                              })
                              .then(() => loadSnapshot())
                              .then(() => flashNotice('Conflict resolved.'))
                          }
                          className="rounded border border-white/[0.12] bg-white/[0.06] px-2.5 py-1 text-[11px] text-[#F2F2F5] hover:bg-white/[0.12]"
                        >
                          {action === 'keep_new'
                            ? 'Keep newer'
                            : action === 'keep_existing'
                              ? 'Keep previous'
                              : 'Merge both'}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Main Content */}
            {centreLoading && !snapshot ? (
              <div className="flex items-center justify-center py-16 text-[#8B8B96]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading memory intelligence…
              </div>
            ) : (
              <>
                {activeTab === 'overview' && snapshot && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                      {[
                        { label: 'Personal', value: snapshot.counts.personal, tab: 'personal' as TabKey },
                        { label: 'Projects', value: snapshot.counts.projects, tab: 'projects' as TabKey },
                        { label: 'Knowledge', value: snapshot.counts.knowledge, tab: 'knowledge' as TabKey },
                        { label: 'Preferences', value: snapshot.counts.preferences, tab: 'preferences' as TabKey },
                        { label: 'Conversations', value: snapshot.counts.conversations, tab: 'conversations' as TabKey },
                        { label: 'Open Project Tasks', value: snapshot.counts.projectTasksPending, tab: 'projects' as TabKey },
                        { label: 'Emotional Cues', value: snapshot.counts.emotionalContext, tab: 'emotional' as TabKey },
                        { label: 'Patterns', value: snapshot.counts.emotionalPatterns, tab: 'emotional' as TabKey },
                      ].map((stat) => (
                        <button
                          key={stat.label}
                          type="button"
                          onClick={() => setActiveTab(stat.tab)}
                          className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4 text-left transition-colors hover:border-white/[0.14]"
                        >
                          <div className="text-[22px] font-medium text-[#F2F2F5]">{stat.value}</div>
                          <div className="mt-1 text-[12px] text-[#8B8B96]">{stat.label}</div>
                        </button>
                      ))}
                    </div>

                    {snapshot.counts.legacy > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0B0B0F] px-4 py-3 text-[13px]">
                        <span className="text-[#A3A3AE]">
                          {snapshot.counts.legacy} earlier memory record
                          {snapshot.counts.legacy === 1 ? '' : 's'} preserved safely. Copy them into
                          the structured categories without deleting originals.
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void memoryRepository
                              .migrateLegacy()
                              .then((res) => {
                                flashNotice(
                                  `Copied ${res.migratedCount} earlier record${
                                    res.migratedCount === 1 ? '' : 's'
                                  } (${res.skippedCount} already present).`,
                                );
                                return loadSnapshot();
                              })
                          }
                          className="rounded-lg border border-white/[0.16] bg-white/[0.08] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                        >
                          Migrate earlier records
                        </button>
                      </div>
                    )}

                    <div>
                      <h2 className="mb-3 text-[14px] font-medium text-[#F2F2F5]">
                        Recent activity
                      </h2>
                      {renderTimelineRows(snapshot.timeline.slice(0, 8))}
                    </div>
                  </div>
                )}

                {activeTab === 'personal' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] text-[#8B8B96]">
                        {filteredPersonal.length} personal memory item
                        {filteredPersonal.length === 1 ? '' : 's'}
                      </span>
                      {filteredPersonal.length > 0 && (
                        confirmClearCategory === 'personal' ? (
                          <div className="flex items-center gap-2 text-[12px]">
                            <span className="text-red-200">Delete all personal memories?</span>
                            <button type="button" onClick={() => void handleDeleteCategory('personal')} className="text-red-100 underline">Confirm</button>
                            <button type="button" onClick={() => setConfirmClearCategory(null)} className="text-[#8B8B96]">Cancel</button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => setConfirmClearCategory('personal')} className="text-[12px] text-[#8B8B96] hover:text-red-200">
                            Clear category
                          </button>
                        )
                      )}
                    </div>
                    {filteredPersonal.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-8 text-center text-[13px] text-[#8B8B96]">
                        No personal memories stored yet.
                      </div>
                    ) : (
                      filteredPersonal.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                        >
                          {editingPersonalId === item.id ? (
                            <div className="space-y-2">
                              <input
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-1.5 text-[13px] text-[#F2F2F5]"
                              />
                              <textarea
                                value={editContent}
                                onChange={(e) => setEditContent(e.target.value)}
                                rows={3}
                                className="w-full rounded-lg border border-white/[0.1] bg-[#050507] px-3 py-1.5 text-[13px] text-[#F2F2F5]"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingPersonalId(null)}
                                  className="rounded border border-white/[0.06] px-2.5 py-1 text-[12px] text-[#8B8B96]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void memoryRepository
                                      .updatePersonal(item.id, {
                                        title: editTitle,
                                        content: editContent,
                                      })
                                      .then(() => {
                                        setEditingPersonalId(null);
                                        return loadSnapshot();
                                      })
                                      .then(() => flashNotice('Updated (previous version saved).'))
                                  }
                                  className="rounded border border-white/[0.16] bg-white/[0.1] px-2.5 py-1 text-[12px] text-[#F2F2F5]"
                                >
                                  Save revision
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                                    {item.title}
                                  </h3>
                                  <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#9A9AA5]">
                                    {sourceBadgeLabel(item.sourceType)}
                                  </span>
                                  <span className="text-[11px] text-[#6E6E78]">
                                    v{item.version}
                                  </span>
                                </div>
                                <p className="mt-1.5 text-[13px] leading-relaxed text-[#A3A3AE]">
                                  {item.content}
                                </p>
                                {item.inferenceReason && item.sourceType !== 'explicit' && (
                                  <p className="mt-1 text-[11px] text-[#7D7D88]">
                                    Why saved: {item.inferenceReason}
                                  </p>
                                )}
                                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[#6E6E78]">
                                  <span>Importance: {Math.round(item.importance * 100)}%</span>
                                  <span>Retrieved: {item.retrievalCount}×</span>
                                  <span>Created: {formatShortDate(item.createdAtIso)}</span>
                                  <span>Updated: {formatShortDate(item.updatedAtIso)}</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void openVersionHistory('personal_memories', item.id, item.title)
                                  }
                                  className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-[#F2F2F5]"
                                  title="Version history"
                                >
                                  <History className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPersonalId(item.id);
                                    setEditTitle(item.title);
                                    setEditContent(item.content);
                                  }}
                                  className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-[#F2F2F5]"
                                  title="Edit"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void memoryRepository
                                      .deletePersonal(item.id)
                                      .then(() => loadSnapshot())
                                  }
                                  className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-red-300"
                                  title="Delete"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === 'projects' && (
                  <div className="space-y-4">
                    {filteredProjects.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-8 text-center text-[13px] text-[#8B8B96]">
                        No projects yet. Create one with “Add memory → Project” or mention an ongoing project in chat.
                      </div>
                    ) : (
                      filteredProjects.map((project) => (
                        <div
                          key={project.id}
                          className="space-y-4 rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-[16px] font-medium text-[#F2F2F5]">
                                  {project.name}
                                </h3>
                                <span className="rounded border border-white/[0.1] px-1.5 py-0.5 text-[10px] uppercase text-[#9A9AA5]">
                                  {project.status}
                                </span>
                                <span className="text-[11px] text-[#6E6E78]">
                                  v{project.versionNumber}
                                </span>
                              </div>
                              {project.purpose && (
                                <p className="mt-1 text-[13px] text-[#A3A3AE]">{project.purpose}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  void openVersionHistory('projects', project.id, project.name)
                                }
                                className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-[#F2F2F5]"
                                title="Version history"
                              >
                                <History className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void memoryRepository
                                    .deleteProject(project.id)
                                    .then(() => loadSnapshot())
                                }
                                className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-red-300"
                                title="Delete project"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid gap-3 text-[12px] sm:grid-cols-2">
                            {project.goals && (
                              <div className="rounded-lg border border-white/[0.05] bg-[#050507] p-3">
                                <div className="text-[10px] uppercase text-[#6E6E78]">Goals</div>
                                <p className="mt-1 text-[#C6C6D0]">{project.goals}</p>
                              </div>
                            )}
                            {project.requirements && (
                              <div className="rounded-lg border border-white/[0.05] bg-[#050507] p-3">
                                <div className="text-[10px] uppercase text-[#6E6E78]">Requirements</div>
                                <p className="mt-1 text-[#C6C6D0]">{project.requirements}</p>
                              </div>
                            )}
                            {project.decisions && (
                              <div className="rounded-lg border border-white/[0.05] bg-[#050507] p-3">
                                <div className="text-[10px] uppercase text-[#6E6E78]">Decisions</div>
                                <p className="mt-1 whitespace-pre-line text-[#C6C6D0]">{project.decisions}</p>
                              </div>
                            )}
                            {project.currentProgress && (
                              <div className="rounded-lg border border-white/[0.05] bg-[#050507] p-3">
                                <div className="text-[10px] uppercase text-[#6E6E78]">Progress</div>
                                <p className="mt-1 text-[#C6C6D0]">{project.currentProgress}</p>
                              </div>
                            )}
                            {project.problems && (
                              <div className="rounded-lg border border-white/[0.05] bg-[#050507] p-3">
                                <div className="text-[10px] uppercase text-[#6E6E78]">Problems</div>
                                <p className="mt-1 text-[#C6C6D0]">{project.problems}</p>
                              </div>
                            )}
                            {project.nextSteps && (
                              <div className="rounded-lg border border-white/[0.05] bg-[#050507] p-3">
                                <div className="text-[10px] uppercase text-[#6E6E78]">Next steps</div>
                                <p className="mt-1 text-[#C6C6D0]">{project.nextSteps}</p>
                              </div>
                            )}
                          </div>

                          {/* Tasks */}
                          <div className="space-y-2 border-t border-white/[0.06] pt-3">
                            <div className="text-[11px] font-medium uppercase tracking-wide text-[#8B8B96]">
                              Tasks ({project.tasks.filter((t) => t.status === 'completed').length}/
                              {project.tasks.length} completed)
                            </div>
                            <div className="space-y-1.5">
                              {project.tasks.map((task) => (
                                <div
                                  key={task.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-[#050507] px-3 py-1.5 text-[12px]"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void memoryRepository
                                        .updateProjectTask(project.id, task.id, {
                                          status:
                                            task.status === 'completed' ? 'pending' : 'completed',
                                        })
                                        .then(() => loadSnapshot())
                                    }
                                    className="flex items-center gap-2 text-left text-[#E4E4EA]"
                                  >
                                    {task.status === 'completed' ? (
                                      <CheckSquare className="h-3.5 w-3.5 text-emerald-300" />
                                    ) : (
                                      <Square className="h-3.5 w-3.5 text-[#6E6E78]" />
                                    )}
                                    <span
                                      className={
                                        task.status === 'completed'
                                          ? 'line-through text-[#6E6E78]'
                                          : ''
                                      }
                                    >
                                      {task.title}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void memoryRepository
                                        .deleteProjectTask(project.id, task.id)
                                        .then(() => loadSnapshot())
                                    }
                                    className="text-[#6E6E78] hover:text-red-300"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                            <div className="flex gap-2">
                              <input
                                value={taskInputs[project.id] ?? ''}
                                onChange={(e) =>
                                  setTaskInputs((prev) => ({
                                    ...prev,
                                    [project.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleAddProjectTask(project);
                                  }
                                }}
                                placeholder="Add a project task…"
                                className="flex-1 rounded-lg border border-white/[0.06] bg-[#050507] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => void handleAddProjectTask(project)}
                                className="rounded-lg border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                              >
                                Add
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === 'knowledge' && (
                  <div className="space-y-3">
                    {filteredKnowledge.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-8 text-center text-[13px] text-[#8B8B96]">
                        No saved knowledge notes yet.
                      </div>
                    ) : (
                      filteredKnowledge.map((k) => (
                        <div
                          key={k.id}
                          className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                                  {k.title}
                                </h3>
                                <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] uppercase text-[#8B8B96]">
                                  {k.knowledgeType}
                                </span>
                                <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#9A9AA5]">
                                  {sourceBadgeLabel(k.sourceType)}
                                </span>
                              </div>
                              <p className="mt-1.5 text-[13px] text-[#A3A3AE]">{k.content}</p>
                              {k.sourceReference && (
                                <p className="mt-1 text-[11px] text-[#7D7D88]">
                                  Ref: {k.sourceReference}
                                </p>
                              )}
                              <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[#6E6E78]">
                                <span>Retrieved: {k.retrievalCount}×</span>
                                <span>Updated: {formatShortDate(k.updatedAtIso)}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void memoryRepository
                                  .deleteKnowledge(k.id)
                                  .then(() => loadSnapshot())
                              }
                              className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === 'preferences' && (
                  <div className="space-y-3">
                    {filteredPrefs.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-8 text-center text-[13px] text-[#8B8B96]">
                        No saved interaction preferences yet.
                      </div>
                    ) : (
                      filteredPrefs.map((pref) => (
                        <div
                          key={pref.id}
                          className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                                {pref.label}
                              </h3>
                              <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] uppercase text-[#8B8B96]">
                                {pref.category}
                              </span>
                              <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#9A9AA5]">
                                {sourceBadgeLabel(pref.sourceType)}
                              </span>
                            </div>
                            <p className="mt-1 text-[13px] text-[#A3A3AE]">{pref.value}</p>
                            {pref.rationale && (
                              <p className="mt-1 text-[11px] text-[#7D7D88]">{pref.rationale}</p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void memoryRepository
                                .deletePreference(pref.id)
                                .then(() => loadSnapshot())
                            }
                            className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === 'conversations' && snapshot && (
                  <div className="space-y-3">
                    {snapshot.conversations.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-8 text-center text-[13px] text-[#8B8B96]">
                        No short-term conversation sessions recorded yet.
                      </div>
                    ) : (
                      snapshot.conversations.map((conv) => (
                        <div
                          key={conv.id}
                          className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                        >
                          <div className="min-w-0 flex-1">
                            <h3 className="text-[14px] font-medium text-[#F2F2F5]">{conv.title}</h3>
                            <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-[#6E6E78]">
                              <span>{conv.messageCount} messages</span>
                              {conv.emotionalTone && <span>Tone cue: {conv.emotionalTone}</span>}
                              <span>Expires: {formatShortDate(conv.expiresAtIso)}</span>
                              <span>Updated: {formatShortDate(conv.updatedAtIso)}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void memoryRepository
                                .deleteConversation(conv.id)
                                .then(() => loadSnapshot())
                            }
                            className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === 'emotional' && snapshot && (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4">
                      <div>
                        <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                          Emotional Intelligence Memory
                        </h2>
                        <p className="mt-1 max-w-2xl text-[12px] text-[#8B8B96]">
                          Stores temporary conversational tone cues and communication-style patterns
                          only. Inferred cues are tentative observations—never psychological diagnoses
                          or permanent labels. No raw voice audio is stored.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void memoryRepository
                            .clearEmotionalMemory()
                            .then(() => loadSnapshot())
                            .then(() => flashNotice('Emotional memory cleared.'))
                        }
                        className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#A3A3AE] hover:border-red-400/30 hover:text-red-200"
                      >
                        Clear emotional memory
                      </button>
                    </div>

                    {/* Recurring Interaction Patterns */}
                    <div className="space-y-2.5">
                      <h3 className="text-[13px] font-medium text-[#F2F2F5]">
                        Interaction patterns ({snapshot.emotionalInteractionPatterns.length})
                      </h3>
                      {snapshot.emotionalInteractionPatterns.length === 0 ? (
                        <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-5 text-[13px] text-[#8B8B96]">
                          No recurring interaction patterns recorded yet.
                        </div>
                      ) : (
                        snapshot.emotionalInteractionPatterns.map((pat) => (
                          <div
                            key={pat.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[13px] font-medium text-[#F2F2F5]">
                                  {pat.preferredResponseStyle}
                                </span>
                                <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#9A9AA5]">
                                  {pat.userApproved ? 'Approved' : `Tentative (${pat.evidenceCount}×)`}
                                </span>
                              </div>
                              <p className="mt-1 text-[12px] text-[#8B8B96]">{pat.observation}</p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {!pat.userApproved && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void memoryRepository
                                      .updateEmotionalPattern(pat.id, { userApproved: true })
                                      .then(() => loadSnapshot())
                                  }
                                  className="rounded border border-white/[0.14] bg-white/[0.07] px-2.5 py-1 text-[11px] text-[#F2F2F5]"
                                >
                                  Approve
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void memoryRepository
                                    .updateEmotionalPattern(pat.id, { dismissed: true })
                                    .then(() => loadSnapshot())
                                }
                                className="rounded border border-white/[0.06] px-2.5 py-1 text-[11px] text-[#8B8B96]"
                              >
                                Dismiss
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void memoryRepository
                                    .deleteEmotionalPattern(pat.id)
                                    .then(() => loadSnapshot())
                                }
                                className="rounded border border-white/[0.06] p-1 text-[#8B8B96] hover:text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Temporary Context Cues (3 separated signals) */}
                    <div className="space-y-2.5">
                      <h3 className="text-[13px] font-medium text-[#F2F2F5]">
                        Temporary conversational cues ({snapshot.emotionalContextMemories.length})
                      </h3>
                      {snapshot.emotionalContextMemories.length === 0 ? (
                        <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-5 text-[13px] text-[#8B8B96]">
                          No temporary emotional context cues stored right now.
                        </div>
                      ) : (
                        snapshot.emotionalContextMemories.map((cue) => (
                          <div
                            key={cue.id}
                            className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] p-4"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                <span className="rounded border border-white/[0.1] px-1.5 py-0.5 text-[#E4E4EA]">
                                  Cue: {cue.userEmotionCue}
                                </span>
                                <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[#A3A3AE]">
                                  Response: {cue.responseIntention}
                                </span>
                                <span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[#8B8B96]">
                                  Sphere: {cue.sphereExpression}
                                </span>
                                <span className="text-[#6E6E78]">
                                  Uncertain observation · expires {formatShortDate(cue.expiresAtIso)}
                                </span>
                              </div>
                              <p className="mt-1.5 text-[13px] text-[#A3A3AE]">
                                {cue.contextSummary}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void memoryRepository
                                  .deleteEmotionalCue(cue.id)
                                  .then(() => loadSnapshot())
                              }
                              className="rounded-lg border border-white/[0.06] p-1.5 text-[#8B8B96] hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'recent' && snapshot && renderTimelineRows(snapshot.recentlyAdded)}
                {activeTab === 'frequent' && snapshot && renderTimelineRows(snapshot.frequentlyRetrieved)}
                {activeTab === 'timeline' && snapshot && renderTimelineRows(snapshot.timeline)}
              </>
            )}
          </>
      </div>

      {/* Version History Drawer */}
      {versionsOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
          <div className="h-full w-full max-w-md overflow-y-auto border-l border-white/[0.08] bg-[#0B0B0F] p-6">
            <div className="flex items-start justify-between gap-2 border-b border-white/[0.06] pb-4">
              <div>
                <h2 className="text-[16px] font-medium text-[#F2F2F5]">Version History</h2>
                <p className="mt-0.5 text-[12px] text-[#8B8B96]">{versionsOpen.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setVersionsOpen(null)}
                className="rounded-lg p-1 text-[#8B8B96] hover:text-[#F2F2F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {versionsLoading ? (
                <div className="flex items-center gap-2 text-[13px] text-[#8B8B96]">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading revisions…
                </div>
              ) : versions.length === 0 ? (
                <p className="text-[13px] text-[#8B8B96]">No revision snapshots recorded yet.</p>
              ) : (
                versions.map((v) => (
                  <div
                    key={v.id}
                    className="rounded-lg border border-white/[0.06] bg-[#050507] p-3 text-[12px]"
                  >
                    <div className="flex items-center justify-between text-[#A3A3AE]">
                      <span className="font-medium text-[#F2F2F5]">Version {v.versionNumber}</span>
                      <span>{formatShortDate(v.createdAtIso)}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-[#6E6E78]">
                      Reason: {v.changeReason} · By: {v.changedBy}
                    </div>
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white/[0.03] p-2 text-[11px] text-[#C6C6D0]">
                      {JSON.stringify(v.snapshot, null, 2)}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
