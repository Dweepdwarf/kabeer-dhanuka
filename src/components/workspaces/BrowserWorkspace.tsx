import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  Compass,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  Grid,
  History,
  Home,
  Laptop,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  RotateCw,
  Search,
  Send,
  Settings,
  Shield,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { AtomicSphere } from '../sphere/AtomicSphere';
import { authFetch } from '../../lib/firebase';
import type {
  BrowserAuditEntry,
  BrowserAutomationAction,
  BrowserBookmark,
  BrowserClosedTab,
  BrowserDownloadEntry,
  BrowserHistoryEntry,
  BrowserPermissionKind,
  BrowserPermissionPolicy,
  BrowserPermissionRule,
  BrowserProfile,
  BrowserProfileLock,
  BrowserRuntimeStatus,
  BrowserSettings,
  BrowserTab,
} from '../../services/browser/browserTypes';

type SidePanelTab = 'ask' | 'bookmarks' | 'history' | 'downloads' | 'permissions' | 'settings' | 'engine';

interface SideChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  meta?: string;
  warning?: string | null;
}

const PERMISSION_KINDS: BrowserPermissionKind[] = [
  'automation',
  'camera',
  'microphone',
  'geolocation',
  'notifications',
  'downloads',
  'clipboard',
];

async function apiJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await authFetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

interface AgentTaskView {
  id: string;
  objective: string;
  status: 'running' | 'completed' | 'paused' | 'requires_confirmation' | 'blocked' | 'stopped' | 'failed';
  summary: string;
  steps: Array<{ id: string; label: string; status: string; detail: string; url?: string }>;
  sources: Array<{ title: string; url: string; domain: string }>;
  uncertainties?: string[];
  confirmationRequiredAction?: string | null;
}

const GOOGLE_VERTICALS: Array<{ id: 'all' | 'images' | 'videos' | 'news' | 'maps' | 'shopping'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
  { id: 'news', label: 'News' },
  { id: 'maps', label: 'Maps' },
  { id: 'shopping', label: 'Shopping' },
];

function buildGoogleVerticalUrl(
  query: string,
  vertical: 'all' | 'images' | 'videos' | 'news' | 'maps' | 'shopping' = 'all',
): string {
  const q = query.trim();
  if (!q) return 'https://www.google.com/';
  const encoded = encodeURIComponent(q);
  switch (vertical) {
    case 'images':
      return `https://www.google.com/search?tbm=isch&q=${encoded}`;
    case 'videos':
      return `https://www.google.com/search?tbm=vid&q=${encoded}`;
    case 'news':
      return `https://www.google.com/search?tbm=nws&q=${encoded}`;
    case 'maps':
      return `https://www.google.com/maps/search/${encoded}`;
    case 'shopping':
      return `https://www.google.com/search?tbm=shop&q=${encoded}`;
    default:
      return `https://www.google.com/search?q=${encoded}`;
  }
}

const WORKSPACE_MODULES: Array<{ id: string; label: string; desc: string }> = [
  { id: 'home', label: 'AI Sphere Home', desc: 'Voice & atomic sphere hub' },
  { id: 'chat', label: 'Chat', desc: 'Full VISION conversations' },
  { id: 'memory', label: 'Memory', desc: 'Long-term memory bank' },
  { id: 'integrations', label: 'Integrations', desc: 'Spotify, APIs & desktop control' },
  { id: 'studio', label: 'Studio', desc: 'Autonomous Evolution Engine' },
  { id: 'education', label: 'Education', desc: 'Study & research workspace' },
  { id: 'notifications', label: 'Alerts', desc: 'Notifications & reminders' },
  { id: 'connect', label: 'Connect', desc: 'Remote device hub' },
  { id: 'settings', label: 'Settings', desc: 'Voice, models, secrets & UI' },
];

export interface BrowserWorkspaceProps {
  embedded?: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClosePanel?: () => void;
  focusTabId?: string | null;
  onOpenWorkspaceModule?: (section: string) => void;
}

export const BrowserWorkspace: React.FC<BrowserWorkspaceProps> = ({
  embedded = false,
  expanded = false,
  onToggleExpand,
  onClosePanel,
  focusTabId = null,
  onOpenWorkspaceModule,
}) => {
  const [status, setStatus] = useState<BrowserRuntimeStatus | null>(null);
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>('');
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [tabs, setTabs] = useState<BrowserTab[]>([]);
  const [closedTabs, setClosedTabs] = useState<BrowserClosedTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [automationPaused, setAutomationPaused] = useState(false);
  const [profileLock, setProfileLock] = useState<BrowserProfileLock | null>(null);
  const [omnibox, setOmnibox] = useState('');
  const [homeQuery, setHomeQuery] = useState('');
  const [loadingTabId, setLoadingTabId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>([]);
  const [history, setHistory] = useState<BrowserHistoryEntry[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [downloads, setDownloads] = useState<BrowserDownloadEntry[]>([]);
  const [settings, setSettings] = useState<BrowserSettings | null>(null);
  const [permissions, setPermissions] = useState<BrowserPermissionRule[]>([]);
  const [auditEntries, setAuditEntries] = useState<BrowserAuditEntry[]>([]);
  const [researchInput, setResearchInput] = useState('');
  const [shoppingInput, setShoppingInput] = useState('');

  const [sideOpen, setSideOpen] = useState(!embedded);
  const [sideTab, setSideTab] = useState<SidePanelTab>('ask');
  const [messages, setMessages] = useState<SideChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Open any website or live search in a tab, then ask me to summarize it, extract key facts, or inspect permissions.',
    },
  ]);
  const [askInput, setAskInput] = useState('');
  const [askBusy, setAskBusy] = useState(false);

  // Permission rule creation form
  const [permOrigin, setPermOrigin] = useState('');
  const [permKind, setPermKind] = useState<BrowserPermissionKind>('automation');
  const [permPolicy, setPermPolicy] = useState<BrowserPermissionPolicy>('ask');

  // Pending automation confirmation
  const [pendingAction, setPendingAction] = useState<{
    action: BrowserAutomationAction;
    message: string;
  } | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Desktop-first Browser Controls & Comet Agent State
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [sideWidth, setSideWidth] = useState(360);
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  const [showSphereOnNewTab, setShowSphereOnNewTab] = useState(true);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [editBookmarkTitle, setEditBookmarkTitle] = useState('');
  const [editBookmarkFolder, setEditBookmarkFolder] = useState('');
  const [agentInput, setAgentInput] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  const [activeAgentTask, setActiveAgentTask] = useState<AgentTaskView | null>(null);
  const [pendingAgentObjective, setPendingAgentObjective] = useState<string | null>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId],
  );

  const isBookmarked = useMemo(() => {
    if (!activeTab || activeTab.url === 'vision://newtab') return false;
    return bookmarks.some((b) => b.url === activeTab.url);
  }, [activeTab, bookmarks]);

  const loadAll = useCallback(async (overrideProfileId?: string, preferredTabId?: string | null) => {
    const bootRes = await apiJson<{
      ok: boolean;
      profile: BrowserProfile;
      session: { id: string; profileId: string; activeTabId: string | null };
      profiles: BrowserProfile[];
      tabs: BrowserTab[];
      activeTabId: string | null;
      closedTabs: BrowserClosedTab[];
      lock: BrowserProfileLock | null;
      status: BrowserRuntimeStatus;
    }>('/api/browser/bootstrap');

    if (!bootRes.ok || !bootRes.data.profile) return;

    const targetProfileId =
      overrideProfileId && bootRes.data.profiles.some((p) => p.id === overrideProfileId)
        ? overrideProfileId
        : bootRes.data.profile.id;
    const activeProf = bootRes.data.profiles.find((p) => p.id === targetProfileId) ?? bootRes.data.profile;

    setStatus(bootRes.data.status);
    setProfiles(bootRes.data.profiles);
    setActiveProfileId(targetProfileId);
    setAutomationPaused(Boolean(activeProf.automationPaused));
    setProfileLock(bootRes.data.lock ?? null);

    let sessId = bootRes.data.session.id;
    let nextTabs = bootRes.data.tabs;
    let nextClosed = bootRes.data.closedTabs ?? [];
    let nextActiveTabId = bootRes.data.activeTabId;

    if (targetProfileId !== bootRes.data.profile.id) {
      const sessRes = await apiJson<{ ok: boolean; sessions: Array<{ id: string; activeTabId: string | null }> }>(
        `/api/browser/sessions?profileId=${encodeURIComponent(targetProfileId)}`,
      );
      if (sessRes.ok && sessRes.data.sessions[0]) {
        sessId = sessRes.data.sessions[0].id;
        nextActiveTabId = sessRes.data.sessions[0].activeTabId;
      }
      const tabsRes = await apiJson<{ ok: boolean; tabs: BrowserTab[]; closedTabs?: BrowserClosedTab[] }>(
        `/api/browser/tabs?sessionId=${encodeURIComponent(sessId)}`,
      );
      if (tabsRes.ok && Array.isArray(tabsRes.data.tabs)) {
        nextTabs = tabsRes.data.tabs;
        nextClosed = tabsRes.data.closedTabs ?? [];
      }
    }

    setActiveSessionId(sessId);
    setTabs(nextTabs);
    setClosedTabs(nextClosed);

    let requestedTabId: string | null = preferredTabId ?? null;
    if (!requestedTabId) {
      try {
        requestedTabId = window.sessionStorage.getItem('vision.browser.focusTabId');
        if (requestedTabId) window.sessionStorage.removeItem('vision.browser.focusTabId');
      } catch {
        // ignore
      }
    }
    setActiveTabId((prev) => {
      if (requestedTabId && nextTabs.some((t) => t.id === requestedTabId)) return requestedTabId;
      if (nextActiveTabId && nextTabs.some((t) => t.id === nextActiveTabId)) return nextActiveTabId;
      if (prev && nextTabs.some((t) => t.id === prev)) return prev;
      return nextTabs[0]?.id ?? null;
    });

    const [bmRes, histRes, dlRes, setRes, permRes, auditRes] = await Promise.all([
      apiJson<{ ok: boolean; bookmarks: BrowserBookmark[] }>(
        `/api/browser/bookmarks?profileId=${encodeURIComponent(targetProfileId)}`,
      ),
      apiJson<{ ok: boolean; history: BrowserHistoryEntry[] }>(
        `/api/browser/history?profileId=${encodeURIComponent(targetProfileId)}&limit=60`,
      ),
      apiJson<{ ok: boolean; downloads: BrowserDownloadEntry[] }>(
        `/api/browser/downloads?profileId=${encodeURIComponent(targetProfileId)}`,
      ),
      apiJson<{ ok: boolean; settings: BrowserSettings }>(
        `/api/browser/settings?profileId=${encodeURIComponent(targetProfileId)}`,
      ),
      apiJson<{ ok: boolean; permissions: BrowserPermissionRule[] }>(
        `/api/browser/permissions?profileId=${encodeURIComponent(targetProfileId)}`,
      ),
      apiJson<{ ok: boolean; entries: BrowserAuditEntry[] }>(
        `/api/browser/audit?profileId=${encodeURIComponent(targetProfileId)}`,
      ),
    ]);

    if (bmRes.ok && Array.isArray(bmRes.data.bookmarks)) setBookmarks(bmRes.data.bookmarks);
    if (histRes.ok && Array.isArray(histRes.data.history)) setHistory(histRes.data.history);
    if (dlRes.ok && Array.isArray(dlRes.data.downloads)) setDownloads(dlRes.data.downloads);
    if (setRes.ok && setRes.data.settings) setSettings(setRes.data.settings);
    if (permRes.ok && Array.isArray(permRes.data.permissions)) setPermissions(permRes.data.permissions);
    if (auditRes.ok && Array.isArray(auditRes.data.entries)) setAuditEntries(auditRes.data.entries);
  }, []);

  useEffect(() => {
    void loadAll(undefined, focusTabId);
  }, [focusTabId, loadAll]);

  useEffect(() => {
    const onFocusTab = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tabId?: string }>).detail;
      void loadAll(activeProfileId || undefined, detail?.tabId ?? null);
    };
    window.addEventListener('vision:browser-open-tab', onFocusTab);
    return () => window.removeEventListener('vision:browser-open-tab', onFocusTab);
  }, [activeProfileId, loadAll]);

  useEffect(() => {
    if (!activeTab) return;
    setOmnibox(activeTab.url === 'vision://newtab' ? '' : activeTab.url);
    setPendingAction(null);
    setActionFeedback(null);
  }, [activeTab?.id, activeTab?.url]);

  const replaceTab = useCallback((updated: BrowserTab) => {
    setTabs((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }, []);

  const refreshAux = useCallback(async () => {
    const [histRes, auditRes] = await Promise.all([
      apiJson<{ ok: boolean; history: BrowserHistoryEntry[] }>(
        `/api/browser/history?profileId=${encodeURIComponent(activeProfileId)}&limit=60${
          historySearch.trim() ? `&q=${encodeURIComponent(historySearch.trim())}` : ''
        }`,
      ),
      apiJson<{ ok: boolean; entries: BrowserAuditEntry[] }>(
        `/api/browser/audit?profileId=${encodeURIComponent(activeProfileId)}`,
      ),
    ]);
    if (histRes.ok && Array.isArray(histRes.data.history)) setHistory(histRes.data.history);
    if (auditRes.ok && Array.isArray(auditRes.data.entries)) setAuditEntries(auditRes.data.entries);
  }, [activeProfileId, historySearch]);

  const handleNavigate = useCallback(
    async (input: string, targetTabId?: string) => {
      const tabId = targetTabId ?? activeTab?.id;
      if (!tabId) return;
      setBannerError(null);
      setLoadingTabId(tabId);
      try {
        const res = await apiJson<{ ok: boolean; tab?: BrowserTab; error?: string; blocked?: boolean }>(
          '/api/browser/navigate',
          {
            method: 'POST',
            body: JSON.stringify({ tabId, input }),
          },
        );
        if (res.data.tab) {
          replaceTab(res.data.tab);
        }
        if (!res.ok) {
          setBannerError(res.data.error || 'Navigation blocked or failed.');
        }
        await refreshAux();
      } finally {
        setLoadingTabId(null);
      }
    },
    [activeTab?.id, refreshAux, replaceTab],
  );

  const handleNewTab = useCallback(
    async (initialUrl?: string) => {
      setBannerError(null);
      const res = await apiJson<{ ok: boolean; tab?: BrowserTab; error?: string }>('/api/browser/tabs', {
        method: 'POST',
        body: JSON.stringify({
          profileId: activeProfileId || undefined,
          sessionId: activeSessionId || undefined,
          url: initialUrl ?? 'vision://newtab',
        }),
      });
      if (res.data.tab) {
        setTabs((prev) => [...prev, res.data.tab!]);
        setActiveTabId(res.data.tab.id);
        await refreshAux();
      } else if (!res.ok) {
        setBannerError(res.data.error || 'Could not create tab.');
      }
    },
    [activeProfileId, activeSessionId, refreshAux],
  );

  const handleCloseTab = useCallback(
    async (tabId: string) => {
      if (tabs.length <= 1) {
        await handleNavigate('vision://newtab', tabId);
        return;
      }
      const res = await apiJson<{ ok: boolean; closedTabs?: BrowserClosedTab[] }>(
        `/api/browser/tabs/${encodeURIComponent(tabId)}`,
        { method: 'DELETE' },
      );
      if (res.ok && Array.isArray(res.data.closedTabs)) setClosedTabs(res.data.closedTabs);
      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) setActiveTabId(next[next.length - 1]?.id ?? null);
        return next;
      });
    },
    [activeTabId, handleNavigate, tabs.length],
  );

  const handleReopenClosedTab = useCallback(async () => {
    const res = await apiJson<{ ok: boolean; tab?: BrowserTab; closedTabs?: BrowserClosedTab[]; error?: string }>(
      '/api/browser/tabs/reopen',
      { method: 'POST', body: JSON.stringify({ sessionId: activeSessionId || undefined }) },
    );
    if (res.ok && res.data.tab) {
      setTabs((prev) => [...prev, res.data.tab!]);
      setActiveTabId(res.data.tab.id);
      if (Array.isArray(res.data.closedTabs)) setClosedTabs(res.data.closedTabs);
      setStatusNotice(`Reopened "${res.data.tab.title}".`);
    } else {
      setBannerError(res.data.error || 'No closed tabs to reopen.');
    }
  }, [activeSessionId]);

  const handleSelectTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
    void apiJson(`/api/browser/tabs/${encodeURIComponent(tabId)}/activate`, { method: 'POST' });
  }, []);

  const handleToggleAutomation = useCallback(async () => {
    const nextPaused = !automationPaused;
    const endpoint = nextPaused ? '/api/browser/automation/pause' : '/api/browser/automation/resume';
    const res = await apiJson<{ ok: boolean; automationPaused?: boolean }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({ profileId: activeProfileId || undefined }),
    });
    if (res.ok) {
      setAutomationPaused(Boolean(res.data.automationPaused ?? nextPaused));
      setStatusNotice(
        nextPaused
          ? 'Automation paused — you have manual control.'
          : 'Automation resumed (confirmation gates remain active).',
      );
      await refreshAux();
    }
  }, [activeProfileId, automationPaused, refreshAux]);

  const handleClearWebsiteData = useCallback(async (origin?: string) => {
    if (!activeSessionId) return;
    const res = await apiJson<{ ok: boolean; message?: string }>(
      `/api/browser/sessions/${encodeURIComponent(activeSessionId)}/clear-data`,
      { method: 'POST', body: JSON.stringify({ origin }) },
    );
    if (res.ok) {
      setStatusNotice(res.data.message || 'Website data cleared.');
      await loadAll(activeProfileId || undefined);
    }
  }, [activeProfileId, activeSessionId, loadAll]);

  const handleRevokeSessions = useCallback(async () => {
    if (!activeProfileId) return;
    const res = await apiJson<{ ok: boolean; message?: string }>(
      `/api/browser/profiles/${encodeURIComponent(activeProfileId)}/revoke-sessions`,
      { method: 'POST' },
    );
    if (res.ok) {
      setStatusNotice(res.data.message || 'Sessions revoked.');
      await loadAll(activeProfileId);
    }
  }, [activeProfileId, loadAll]);

  const handleTogglePin = useCallback(
    async (tab: BrowserTab) => {
      const res = await apiJson<{ ok: boolean; tab?: BrowserTab }>(
        `/api/browser/tabs/${encodeURIComponent(tab.id)}`,
        { method: 'PATCH', body: JSON.stringify({ pinned: !tab.pinned }) },
      );
      if (res.ok && res.data.tab) replaceTab(res.data.tab);
    },
    [replaceTab],
  );

  const handleDuplicateTab = useCallback(
    async (tabId: string) => {
      const res = await apiJson<{ ok: boolean; tab?: BrowserTab }>(
        `/api/browser/tabs/${encodeURIComponent(tabId)}/duplicate`,
        { method: 'POST' },
      );
      if (res.ok && res.data.tab) {
        setTabs((prev) => [...prev, res.data.tab!]);
        setActiveTabId(res.data.tab.id);
        setStatusNotice(`Duplicated tab: ${res.data.tab.title}`);
      }
    },
    [],
  );

  const handleEmergencyStop = useCallback(async () => {
    await Promise.all([
      apiJson('/api/browser/agent/stop', {
        method: 'POST',
        body: JSON.stringify({ profileId: activeProfileId || undefined }),
      }),
      apiJson('/api/browser/automation/pause', {
        method: 'POST',
        body: JSON.stringify({ profileId: activeProfileId || undefined }),
      }),
    ]);
    setAutomationPaused(true);
    setAgentBusy(false);
    setActiveAgentTask((prev) =>
      prev && prev.status === 'running' ? { ...prev, status: 'stopped', summary: 'Stopped by Emergency Stop.' } : prev,
    );
    setStatusNotice('Emergency Stop activated — autonomous actions paused and manual control restored.');
    await refreshAux();
  }, [activeProfileId, refreshAux]);

  const handleRunAgentTask = useCallback(
    async (objectiveRaw: string, userConfirmed = false) => {
      const objective = objectiveRaw.trim();
      if (!objective) return;
      setAgentBusy(true);
      setPendingAgentObjective(null);
      setSideOpen(true);
      setSideTab('ask');
      try {
        const res = await apiJson<{ ok: boolean; task?: AgentTaskView; error?: string }>(
          '/api/browser/agent/run',
          {
            method: 'POST',
            body: JSON.stringify({
              profileId: activeProfileId || undefined,
              sessionId: activeSessionId || undefined,
              activeTabId: activeTab?.id ?? null,
              objective,
              userConfirmed,
            }),
          },
        );
        if (res.data.task) {
          setActiveAgentTask(res.data.task);
          if (res.data.task.status === 'requires_confirmation') {
            setPendingAgentObjective(objective);
          }
          setMessages((prev) => [
            ...prev,
            { id: `u_${Date.now()}`, role: 'user', text: `Agent: ${objective}` },
            {
              id: `a_${Date.now() + 1}`,
              role: 'assistant',
              text: res.data.task!.summary,
              meta: `Agent task · ${res.data.task!.status.replace(/_/g, ' ')}`,
              warning: res.data.task!.uncertainties?.length ? res.data.task!.uncertainties[0] : null,
            },
          ]);
          await loadAll(activeProfileId || undefined);
        } else if (!res.ok) {
          setBannerError(res.data.error || 'Agent task failed.');
        }
      } finally {
        setAgentBusy(false);
      }
    },
    [activeProfileId, activeSessionId, activeTab?.id, loadAll],
  );

  const handleSaveBookmarkEdit = useCallback(async (id: string) => {
    const res = await apiJson<{ ok: boolean; bookmark?: BrowserBookmark }>(
      `/api/browser/bookmarks/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          title: editBookmarkTitle.trim(),
          folder: editBookmarkFolder.trim() || 'General',
        }),
      },
    );
    if (res.ok && res.data.bookmark) {
      setBookmarks((prev) => prev.map((b) => (b.id === id ? res.data.bookmark! : b)));
      setEditingBookmarkId(null);
    }
  }, [editBookmarkFolder, editBookmarkTitle]);

  const handleDeleteSelectedHistory = useCallback(async () => {
    if (selectedHistoryIds.length === 0) return;
    const res = await apiJson<{ ok: boolean }>('/api/browser/history/delete-selected', {
      method: 'POST',
      body: JSON.stringify({ profileId: activeProfileId, ids: selectedHistoryIds }),
    });
    if (res.ok) {
      setHistory((prev) => prev.filter((h) => !selectedHistoryIds.includes(h.id)));
      setSelectedHistoryIds([]);
      setStatusNotice(`Removed ${selectedHistoryIds.length} history item(s).`);
    }
  }, [activeProfileId, selectedHistoryIds]);

  const startResizeSidePanel = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(540, Math.max(300, window.innerWidth - ev.clientX));
      setSideWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'escape') {
        e.preventDefault();
        void handleEmergencyStop();
      } else if (ctrl && e.key.toLowerCase() === 'f' && !embedded) {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [embedded, handleEmergencyStop]);

  const handleStep = useCallback(
    async (direction: 'back' | 'forward' | 'reload') => {
      if (!activeTab) return;
      setLoadingTabId(activeTab.id);
      try {
        const res = await apiJson<{ ok: boolean; tab?: BrowserTab }>(
          `/api/browser/tabs/${encodeURIComponent(activeTab.id)}/${direction}`,
          { method: 'POST' },
        );
        if (res.ok && res.data.tab) replaceTab(res.data.tab);
      } finally {
        setLoadingTabId(null);
      }
    },
    [activeTab, replaceTab],
  );

  const handleToggleBookmark = useCallback(async () => {
    if (!activeTab || activeTab.url === 'vision://newtab') return;
    const existing = bookmarks.find((b) => b.url === activeTab.url);
    if (existing) {
      await apiJson(`/api/browser/bookmarks/${encodeURIComponent(existing.id)}`, { method: 'DELETE' });
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
    } else {
      const res = await apiJson<{ ok: boolean; bookmark?: BrowserBookmark }>('/api/browser/bookmarks', {
        method: 'POST',
        body: JSON.stringify({
          profileId: activeProfileId,
          url: activeTab.url,
          title: activeTab.title || activeTab.url,
          folder: 'General',
        }),
      });
      if (res.ok && res.data.bookmark) setBookmarks((prev) => [res.data.bookmark!, ...prev]);
    }
  }, [activeProfileId, activeTab, bookmarks]);

  const handleSummarize = useCallback(async () => {
    if (!activeTab) return;
    setSideOpen(true);
    setSideTab('ask');
    setAskBusy(true);
    try {
      const res = await apiJson<{
        ok: boolean;
        title?: string;
        summary?: string;
        keyPoints?: string[];
        injectionWarning?: string | null;
        error?: string;
      }>(`/api/browser/tabs/${encodeURIComponent(activeTab.id)}/summarize`, { method: 'POST' });
      const points = res.data.keyPoints?.length
        ? `\n\nKey sections:\n${res.data.keyPoints.map((p) => `• ${p}`).join('\n')}`
        : '';
      setMessages((prev) => [
        ...prev,
        { id: `u_${Date.now()}`, role: 'user', text: 'Summarize this page' },
        {
          id: `a_${Date.now() + 1}`,
          role: 'assistant',
          text: res.data.summary ? `${res.data.summary}${points}` : res.data.error || 'No content to summarize.',
          meta: res.data.title ? `Grounded summary · ${res.data.title}` : undefined,
          warning: res.data.injectionWarning,
        },
      ]);
    } finally {
      setAskBusy(false);
    }
  }, [activeTab]);

  const handleAskSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const q = askInput.trim();
      if (!q || !activeTab) return;
      setAskInput('');
      setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text: q }]);
      setAskBusy(true);
      try {
        const res = await apiJson<{
          ok: boolean;
          answer: string;
          usedAi?: boolean;
          injectionWarning?: string | null;
        }>(`/api/browser/tabs/${encodeURIComponent(activeTab.id)}/ask`, {
          method: 'POST',
          body: JSON.stringify({ question: q }),
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now() + 1}`,
            role: 'assistant',
            text: res.data.answer || 'Unable to answer right now.',
            meta: res.data.usedAi ? 'VISION AI · Grounded to tab' : 'Grounded local extraction',
            warning: res.data.injectionWarning,
          },
        ]);
      } finally {
        setAskBusy(false);
      }
    },
    [activeTab, askInput],
  );

  const handleRunAction = useCallback(
    async (action: BrowserAutomationAction, userConfirmed = false) => {
      if (!activeTab) return;
      setActionFeedback(null);
      const res = await apiJson<{
        ok: boolean;
        status: 'executed' | 'requires_confirmation' | 'blocked' | 'host_required';
        message: string;
      }>(`/api/browser/tabs/${encodeURIComponent(activeTab.id)}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, userConfirmed }),
      });
      if (res.data.status === 'requires_confirmation') {
        setPendingAction({ action, message: res.data.message });
      } else {
        setPendingAction(null);
        setActionFeedback(res.data.message);
      }
      await refreshAux();
    },
    [activeTab, refreshAux],
  );

  const handleAddPermission = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const origin = permOrigin.trim();
      if (!origin) return;
      const res = await apiJson<{ ok: boolean; rule?: BrowserPermissionRule }>('/api/browser/permissions', {
        method: 'PUT',
        body: JSON.stringify({
          profileId: activeProfileId,
          origin,
          permission: permKind,
          policy: permPolicy,
        }),
      });
      if (res.ok && res.data.rule) {
        setPermissions((prev) => {
          const rest = prev.filter((r) => r.id !== res.data.rule!.id);
          return [res.data.rule!, ...rest];
        });
        setPermOrigin('');
      }
    },
    [activeProfileId, permKind, permOrigin, permPolicy],
  );

  const handleDeletePermission = useCallback(async (id: string) => {
    await apiJson(`/api/browser/permissions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setPermissions((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const handleSearchHistory = useCallback(
    async (query: string) => {
      setHistorySearch(query);
      const res = await apiJson<{ ok: boolean; history: BrowserHistoryEntry[] }>(
        `/api/browser/history?profileId=${encodeURIComponent(activeProfileId)}&limit=60${
          query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ''
        }`,
      );
      if (res.ok && Array.isArray(res.data.history)) setHistory(res.data.history);
    },
    [activeProfileId],
  );

  const handleClearHistory = useCallback(async () => {
    await apiJson(`/api/browser/history?profileId=${encodeURIComponent(activeProfileId)}`, { method: 'DELETE' });
    setHistory([]);
  }, [activeProfileId]);

  const snap = activeTab?.snapshot ?? null;
  const isLoading = activeTab ? loadingTabId === activeTab.id : false;
  const zoomPercent = settings?.zoomPercent ?? 100;
  const findMatchCount = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q || !snap?.content) return 0;
    const hay = snap.content.toLowerCase();
    let count = 0;
    let idx = 0;
    while ((idx = hay.indexOf(q, idx)) !== -1) {
      count += 1;
      idx += q.length;
    }
    return count;
  }, [findQuery, snap?.content]);

  return (
    <div className="flex h-full flex-col bg-[#050507] text-[#F4F3F8]">
      {/* Tab Strip */}
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-white/[0.08] bg-[#07060B] px-3 pt-1.5 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeTab?.id;
          return (
            <div
              key={tab.id}
              onClick={() => handleSelectTab(tab.id)}
              className={`group flex h-8 min-w-[120px] max-w-[200px] cursor-pointer items-center gap-2 rounded-t-lg border px-2.5 text-xs transition ${
                active
                  ? 'border-violet-500/40 border-b-[#08070D] bg-[#0C0B12] text-[#F4F3F8]'
                  : 'border-white/[0.05] bg-[#08070D]/70 text-[#9893AB] hover:text-[#F4F3F8]'
              }`}
            >
              {loadingTabId === tab.id ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-violet-400" />
              ) : tab.url === 'vision://newtab' ? (
                <Compass className="h-3 w-3 shrink-0 text-violet-400" />
              ) : (
                <Globe className="h-3 w-3 shrink-0 text-[#8B86A0]" />
              )}
              {tab.groupName && (
                <span className="shrink-0 rounded bg-violet-500/20 px-1 py-0.5 text-[9px] text-violet-200">
                  {tab.groupName}
                </span>
              )}
              <span className="flex-1 truncate">{tab.title || 'New Tab'}</span>
              <button
                type="button"
                title="Duplicate tab"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleDuplicateTab(tab.id);
                }}
                className="rounded p-0.5 text-[#8B86A0] opacity-0 transition group-hover:opacity-100 hover:text-white"
              >
                <Copy className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                title={tab.pinned ? 'Unpin tab' : 'Pin tab'}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleTogglePin(tab);
                }}
                className={`rounded p-0.5 transition ${
                  tab.pinned ? 'text-violet-400' : 'text-[#8B86A0] opacity-0 group-hover:opacity-100 hover:text-white'
                }`}
              >
                <Pin className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                title="Close tab"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCloseTab(tab.id);
                }}
                className="rounded p-0.5 text-[#8B86A0] opacity-60 hover:bg-white/10 hover:text-white hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => void handleNewTab()}
          title="New Tab"
          className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:border-violet-500/40 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        {closedTabs.length > 0 && (
          <button
            type="button"
            onClick={() => void handleReopenClosedTab()}
            title={`Reopen closed tab (${closedTabs[0].title})`}
            className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:border-violet-500/40 hover:text-white"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="ml-auto mb-1 flex shrink-0 items-center gap-1.5 pr-1">
          <button
            type="button"
            onClick={() => void handleToggleAutomation()}
            title={automationPaused ? 'Resume browser automation' : 'Pause automation for manual control'}
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10px] font-medium transition ${
              automationPaused
                ? 'border-amber-500/40 bg-amber-950/30 text-amber-200 hover:bg-amber-950/50'
                : 'border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:border-violet-500/40 hover:text-white'
            }`}
          >
            {automationPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            <span>{automationPaused ? 'Paused' : 'Manual'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleEmergencyStop()}
            title="Emergency Stop (Ctrl+Shift+Esc) — halts AI agent tasks & pauses automation"
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10px] font-medium transition ${
              automationPaused
                ? 'border-red-500/60 bg-red-900/45 text-red-100'
                : 'border-red-500/35 bg-red-950/25 text-red-300 hover:bg-red-900/40'
            }`}
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span className="hidden sm:inline">Stop</span>
          </button>
          <span
            className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0C0B12] px-2 py-1 text-[10px] font-medium text-[#9893AB]"
            title={status?.honestSummary}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                status?.playwrightHostConfigured ? 'bg-emerald-400' : 'bg-violet-400'
              }`}
            />
            {status?.playwrightHostConfigured ? 'Playwright' : 'Safe Reader'}
          </span>
          {embedded && onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'Return to split Chat view' : 'Expand browser to full view'}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:border-violet-500/40 hover:text-white"
            >
              {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}
          {embedded && onClosePanel && (
            <button
              type="button"
              onClick={onClosePanel}
              title="Collapse browser panel (tabs & session stay preserved)"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:border-red-500/40 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Omnibox Toolbar */}
      <div className="flex h-13 shrink-0 items-center gap-2 border-b border-white/[0.08] bg-[#08070D] px-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!activeTab?.canGoBack}
            onClick={() => void handleStep('back')}
            title="Back"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0C0B12] text-[#F4F3F8] hover:border-violet-500/40 disabled:opacity-35"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeTab?.canGoForward}
            onClick={() => void handleStep('forward')}
            title="Forward"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0C0B12] text-[#F4F3F8] hover:border-violet-500/40 disabled:opacity-35"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleStep('reload')}
            title="Reload"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0C0B12] text-[#F4F3F8] hover:border-violet-500/40"
          >
            <RotateCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-violet-400' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => void handleNavigate('vision://newtab')}
            title="Home"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0C0B12] text-[#F4F3F8] hover:border-violet-500/40"
          >
            <Home className="h-3.5 w-3.5" />
          </button>
        </div>

        <form
          className="flex flex-1 items-center gap-2 rounded-xl border border-white/[0.1] bg-[#050507] px-3 focus-within:border-violet-500/60"
          onSubmit={(e) => {
            e.preventDefault();
            void handleNavigate(omnibox);
          }}
        >
          {activeTab?.url.startsWith('https://') ? (
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : (
            <Search className="h-3.5 w-3.5 shrink-0 text-[#8B86A0]" />
          )}
          <input
            type="text"
            value={omnibox}
            onChange={(e) => setOmnibox(e.target.value)}
            placeholder="Search Google or enter a URL (e.g. wikipedia.org)"
            className="h-9 w-full bg-transparent text-xs text-[#F4F3F8] placeholder-[#8B86A0] focus:outline-none"
          />
          {activeTab && activeTab.url !== 'vision://newtab' && (
            <button
              type="button"
              onClick={() => void handleToggleBookmark()}
              title={isBookmarked ? 'Remove bookmark' : 'Bookmark page'}
              className={`rounded p-1 transition ${
                isBookmarked ? 'text-violet-400' : 'text-[#8B86A0] hover:text-white'
              }`}
            >
              {isBookmarked ? <Bookmark className="h-3.5 w-3.5 fill-current" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
            </button>
          )}
        </form>

        <div className="hidden lg:flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0C0B12] px-1">
          <button
            type="button"
            onClick={() => {
              const next = Math.max(75, zoomPercent - 10);
              void apiJson<{ ok: boolean; settings: BrowserSettings }>('/api/browser/settings', {
                method: 'PUT',
                body: JSON.stringify({ profileId: activeProfileId, zoomPercent: next }),
              }).then((r) => r.ok && r.data.settings && setSettings(r.data.settings));
            }}
            className="px-1.5 text-xs text-[#9893AB] hover:text-white"
            title="Zoom out"
          >
            -
          </button>
          <span className="text-[10px] text-[#C9C4DC] min-w-[30px] text-center">{zoomPercent}%</span>
          <button
            type="button"
            onClick={() => {
              const next = Math.min(150, zoomPercent + 10);
              void apiJson<{ ok: boolean; settings: BrowserSettings }>('/api/browser/settings', {
                method: 'PUT',
                body: JSON.stringify({ profileId: activeProfileId, zoomPercent: next }),
              }).then((r) => r.ok && r.data.settings && setSettings(r.data.settings));
            }}
            className="px-1.5 text-xs text-[#9893AB] hover:text-white"
            title="Zoom in"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={() => setFindOpen((v) => !v)}
          title="Find in page (Ctrl+F)"
          className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
            findOpen
              ? 'border-violet-500/50 bg-violet-600/20 text-violet-200'
              : 'border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:text-white'
          }`}
        >
          <Search className="h-3.5 w-3.5" />
        </button>

        {onOpenWorkspaceModule && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setAppMenuOpen((v) => !v)}
              title="Open VISION modules"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0C0B12] text-[#9893AB] hover:border-violet-500/40 hover:text-white"
            >
              <Grid className="h-3.5 w-3.5" />
            </button>
            {appMenuOpen && (
              <div className="absolute right-0 top-10 z-50 w-64 rounded-xl border border-white/[0.12] bg-[#0A0812] p-2 shadow-2xl">
                <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8B86A0]">
                  VISION Modules
                </div>
                <div className="grid gap-1">
                  {WORKSPACE_MODULES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setAppMenuOpen(false);
                        onOpenWorkspaceModule(m.id);
                      }}
                      className="flex flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-violet-600/20"
                    >
                      <span className="text-xs font-medium text-[#F4F3F8]">{m.label}</span>
                      <span className="text-[10px] text-[#8B86A0]">{m.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <select
          value={activeProfileId}
          onChange={(e) => {
            const nextId = e.target.value;
            setActiveProfileId(nextId);
            void loadAll(nextId);
          }}
          className="h-8 rounded-lg border border-white/[0.08] bg-[#0C0B12] px-2 text-xs text-[#F4F3F8] focus:border-violet-500/50 focus:outline-none"
          title="Browser Profile"
        >
          {profiles.length > 0 ? (
            profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))
          ) : (
            <option value="prof_default">Default</option>
          )}
        </select>

        <button
          type="button"
          onClick={() => setSideOpen((v) => !v)}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-600/20 px-2.5 text-xs font-medium text-violet-200 hover:bg-violet-600/30"
        >
          {sideOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">Assistant</span>
        </button>
      </div>

      {findOpen && (
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-violet-500/25 bg-[#0B0914] px-3 text-xs">
          <Search className="h-3.5 w-3.5 text-violet-400" />
          <input
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            placeholder="Find in current page..."
            className="h-6 w-64 rounded border border-white/[0.1] bg-[#050507] px-2 text-xs focus:border-violet-500/60 focus:outline-none"
          />
          <span className="text-[11px] text-[#9893AB]">
            {findQuery.trim() ? `${findMatchCount} match${findMatchCount === 1 ? '' : 'es'}` : 'Type to search text'}
          </span>
          <button
            type="button"
            onClick={() => {
              setFindOpen(false);
              setFindQuery('');
            }}
            className="ml-auto rounded p-1 text-[#8B86A0] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {bannerError && (
        <div className="flex items-center justify-between gap-3 border-b border-red-500/30 bg-red-950/40 px-4 py-2 text-xs text-red-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
            <span>{bannerError}</span>
          </div>
          <button type="button" onClick={() => setBannerError(null)} className="text-red-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="flex items-center justify-between gap-3 border-b border-violet-500/25 bg-violet-950/25 px-4 py-1.5 text-[11px] text-violet-100">
          <span>{statusNotice}</span>
          <button type="button" onClick={() => setStatusNotice(null)} className="text-violet-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content + Side Panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Viewport (NO iframe primary renderer) */}
        <div className="flex-1 overflow-y-auto bg-[#050507]">
          {isLoading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-[#9893AB]">
              <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
              <p className="text-xs">Loading live content securely...</p>
            </div>
          ) : !snap || snap.kind === 'home' ? (
            <div className="mx-auto flex max-w-4xl flex-col gap-8 px-6 py-12">
              <div className="flex flex-col items-center gap-4 text-center">
                {showSphereOnNewTab && !embedded ? (
                  <div className="relative h-28 w-28">
                    <AtomicSphere emotion="calmness" state={agentBusy ? 'thinking' : 'idle'} variant="compact" />
                  </div>
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-500/35 bg-violet-600/15">
                    <Compass className="h-6 w-6 text-violet-300" />
                  </div>
                )}
                <h1 className="text-2xl font-semibold tracking-tight">VISION Browser</h1>
                <p className="max-w-lg text-xs leading-relaxed text-[#9893AB]">
                  Google-powered search, Safe Live Reader preview in this cloud sandbox, and a built-in AI browsing assistant synced with your standalone Windows Chromium app.
                </p>
                <form
                  className="mt-2 flex w-full max-w-xl gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (homeQuery.trim()) {
                      void handleNavigate(homeQuery.trim());
                      setHomeQuery('');
                    }
                  }}
                >
                  <input
                    value={homeQuery}
                    onChange={(e) => setHomeQuery(e.target.value)}
                    placeholder="Search Google, ask a research question, or enter a URL..."
                    className="h-11 flex-1 rounded-xl border border-white/[0.1] bg-[#0C0B12] px-4 text-sm text-[#F4F3F8] placeholder-[#8B86A0] focus:border-violet-500/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-11 rounded-xl bg-violet-600 px-5 text-xs font-medium text-white hover:bg-violet-500"
                  >
                    Search
                  </button>
                </form>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {GOOGLE_VERTICALS.map((v) => (
                    <a
                      key={v.id}
                      href={buildGoogleVerticalUrl(homeQuery || omnibox, v.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-md border border-white/[0.08] bg-[#0C0B12] px-2.5 py-1 text-[11px] text-[#C9C4DC] hover:border-violet-500/45 hover:text-white"
                    >
                      Google {v.label}
                    </a>
                  ))}
                  {!embedded && (
                    <button
                      type="button"
                      onClick={() => setShowSphereOnNewTab((v) => !v)}
                      className="rounded-md border border-white/[0.08] bg-[#08070D] px-2.5 py-1 text-[11px] text-[#8B86A0] hover:text-white"
                    >
                      {showSphereOnNewTab ? 'Hide Sphere' : 'Show Sphere'}
                    </button>
                  )}
                </div>
              </div>

              {/* Bookmarks Grid */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-white/[0.08] bg-[#08070D] p-4">
                  <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[#F4F3F8]">
                    <Bookmark className="h-3.5 w-3.5 text-violet-400" />
                    Bookmarks
                  </div>
                  {bookmarks.length === 0 ? (
                    <p className="text-xs text-[#8B86A0]">Star any page in the address bar to keep it here.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {bookmarks.slice(0, 6).map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => void handleNavigate(b.url)}
                          className="flex w-full items-center justify-between rounded-lg border border-white/[0.05] bg-[#0C0B12] px-3 py-2 text-left text-xs hover:border-violet-500/40"
                        >
                          <span className="truncate font-medium">{b.title}</span>
                          <span className="ml-2 shrink-0 text-[10px] text-[#8B86A0]">{b.folder}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#08070D] p-4">
                  <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[#F4F3F8]">
                    <History className="h-3.5 w-3.5 text-violet-400" />
                    Recent History
                  </div>
                  {history.length === 0 ? (
                    <p className="text-xs text-[#8B86A0]">Visited pages and searches will appear here.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {history.slice(0, 6).map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => void handleNavigate(h.url)}
                          className="flex w-full items-center justify-between rounded-lg border border-white/[0.05] bg-[#0C0B12] px-3 py-2 text-left text-xs hover:border-violet-500/40"
                        >
                          <span className="truncate">{h.title}</span>
                          <span className="ml-2 shrink-0 text-[10px] text-[#8B86A0]">Open</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Standalone Windows Electron Browser Card */}
              <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#08070D] p-4 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0C0B12]">
                    <Laptop className="h-4 w-4 text-violet-300" />
                  </div>
                  <div>
                    <div className="text-xs font-semibold">Standalone Windows Electron Browser</div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#9893AB]">
                      Full interactive Chromium tabs live in <code className="text-violet-300">desktop-browser/</code>, synced with this backend&apos;s bookmarks, profiles, permissions, and AI panel.
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-md border border-white/[0.08] bg-[#0C0B12] px-2.5 py-1 text-[10px] font-medium text-[#9893AB]">
                  {status?.electronPackagePresent ? 'Package Ready' : 'Not Found'}
                </span>
              </div>
            </div>
          ) : snap.kind === 'error' ? (
            <div className="mx-auto flex max-w-xl flex-col items-center justify-center gap-3 px-6 py-20 text-center">
              <AlertTriangle className="h-8 w-8 text-amber-400" />
              <h2 className="text-base font-semibold">{snap.title}</h2>
              <p className="text-xs leading-relaxed text-[#9893AB]">{snap.error || snap.excerpt}</p>
              <button
                type="button"
                onClick={() => void handleNavigate('vision://newtab')}
                className="mt-2 rounded-lg border border-white/[0.1] bg-[#0C0B12] px-4 py-2 text-xs hover:border-violet-500/40"
              >
                Return to New Tab
              </button>
            </div>
          ) : snap.kind === 'search' ? (
            <div className="mx-auto max-w-4xl px-6 py-6">
              <div className="mb-4 flex items-center justify-between border-b border-white/[0.08] pb-3">
                <div>
                  <h2 className="text-lg font-semibold">{snap.title}</h2>
                  <p className="text-[11px] text-[#8B86A0]">
                    Source: {snap.domain} · {snap.searchResults?.length ?? 0} result(s)
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={buildGoogleVerticalUrl(snap.title.replace(/^Search:\s*/i, ''), 'all')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0C0B12] px-3 py-1.5 text-xs text-[#E2DFEC] hover:border-violet-500/45"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open in Google
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleSummarize()}
                    className="flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-600/20 px-3 py-1.5 text-xs text-violet-200 hover:bg-violet-600/30"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Summarize
                  </button>
                </div>
              </div>
              {snap.excerpt && (
                <div className="mb-5 rounded-xl border border-violet-500/25 bg-violet-950/20 p-3.5 text-xs leading-relaxed text-[#F4F3F8]">
                  {snap.excerpt}
                </div>
              )}
              <div className="space-y-3">
                {(snap.searchResults ?? []).map((item, idx) => (
                  <div
                    key={`${item.url}_${idx}`}
                    className="rounded-xl border border-white/[0.08] bg-[#08070D] p-4 transition hover:border-violet-500/40"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => void handleNavigate(item.url)}
                        className="text-left text-sm font-medium text-violet-200 hover:text-white"
                      >
                        {item.title}
                      </button>
                      <span className="shrink-0 rounded border border-white/[0.08] bg-[#0C0B12] px-1.5 py-0.5 text-[10px] text-[#9893AB]">
                        {item.credibility}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#8B86A0]">
                      <span>{item.domain}</span>
                      {item.publishedAt && <span>· {item.publishedAt}</span>}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[#C9C4DC]">{item.snippet}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl px-6 py-6">
              {snap.injectionDetected && (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-950/30 p-3 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div>
                    <div className="font-semibold">Prompt-Injection Guard Active</div>
                    <p className="mt-0.5 text-[11px] text-amber-100/80">
                      Suspicious instruction-like text was detected ({snap.injectionSignals.join(', ')}). VISION treats all page text strictly as untrusted data.
                    </p>
                  </div>
                </div>
              )}

              <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">{snap.title}</h1>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#8B86A0]">
                    <span>{snap.domain}</span>
                    <span>·</span>
                    <span>{snap.wordCount} words</span>
                    <span>·</span>
                    <span className="text-violet-300">{snap.engineMode === 'safe_reader_fallback' ? 'Safe Live Reader' : snap.engineMode}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSummarize()}
                    className="flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-600/20 px-3 py-1.5 text-xs text-violet-200 hover:bg-violet-600/30"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Summarize
                  </button>
                  {snap.url.startsWith('http') && (
                    <a
                      href={snap.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0C0B12] px-2.5 py-1.5 text-xs text-[#9893AB] hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  )}
                </div>
              </div>

              {snap.screenshotDataUrl && (
                <div className="mb-6 overflow-hidden rounded-xl border border-white/[0.08] bg-[#08070D]">
                  <img src={snap.screenshotDataUrl} alt={snap.title} className="w-full object-contain" />
                </div>
              )}

              {snap.headings.length > 0 && (
                <div className="mb-5 rounded-xl border border-white/[0.08] bg-[#08070D] p-3.5">
                  <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[#8B86A0]">
                    Outline
                  </div>
                  <ul className="space-y-1 text-xs text-[#C9C4DC]">
                    {snap.headings.slice(0, 10).map((h, i) => (
                      <li key={`${h}_${i}`}>• {h}</li>
                    ))}
                  </ul>
                </div>
              )}

              <article className="whitespace-pre-wrap text-sm leading-7 text-[#E2DFEC]">
                {snap.content || snap.excerpt}
              </article>

              {snap.links.length > 0 && (
                <div className="mt-8 border-t border-white/[0.08] pt-5">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#8B86A0]">
                    Extracted Links ({snap.links.length})
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {snap.links.slice(0, 14).map((l, i) => (
                      <button
                        key={`${l.url}_${i}`}
                        type="button"
                        onClick={() => void handleNavigate(l.url)}
                        className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#08070D] px-3 py-2 text-left text-xs hover:border-violet-500/40"
                      >
                        <span className="truncate text-violet-200">{l.text}</span>
                        <span className="ml-2 shrink-0 text-[10px] text-[#8B86A0]">{l.domain}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Collapsible & Resizable AI Side Panel */}
        {sideOpen && (
          <>
            <div
              onMouseDown={startResizeSidePanel}
              title="Drag to resize Assistant panel"
              className="w-1 shrink-0 cursor-col-resize bg-transparent transition hover:bg-violet-500/50"
            />
            <aside
              style={{ width: `${sideWidth}px` }}
              className="flex shrink-0 flex-col border-l border-white/[0.08] bg-[#08070D]"
            >
            <div className="grid grid-cols-7 border-b border-white/[0.08] bg-[#07060B] text-[9px] font-medium">
              {(
                [
                  { id: 'ask', label: 'Ask AI', icon: Sparkles },
                  { id: 'bookmarks', label: 'Saved', icon: Bookmark },
                  { id: 'history', label: 'History', icon: History },
                  { id: 'downloads', label: 'Files', icon: Download },
                  { id: 'permissions', label: 'Perms', icon: Shield },
                  { id: 'settings', label: 'Prefs', icon: Settings },
                  { id: 'engine', label: 'Engine', icon: Cpu },
                ] as Array<{ id: SidePanelTab; label: string; icon: React.ComponentType<{ className?: string }> }>
              ).map((item) => {
                const Icon = item.icon;
                const active = sideTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSideTab(item.id)}
                    className={`flex flex-col items-center gap-1 py-2.5 transition ${
                      active ? 'border-b-2 border-violet-500 bg-[#0C0B12] text-violet-200' : 'text-[#8B86A0] hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {sideTab === 'ask' && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="space-y-2 border-b border-white/[0.06] p-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSummarize()}
                      className="rounded-md border border-violet-500/35 bg-violet-600/15 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-600/25"
                    >
                      Summarize
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAskBusy(true);
                        void apiJson<{ ok: boolean; comparison: string; usedAi?: boolean; injectionWarnings?: string[] }>(
                          '/api/browser/compare',
                          { method: 'POST', body: JSON.stringify({ tabIds: tabs.map((t) => t.id) }) },
                        ).then((res) => {
                          setMessages((prev) => [
                            ...prev,
                            { id: `u_${Date.now()}`, role: 'user', text: 'Compare open tabs' },
                            {
                              id: `a_${Date.now() + 1}`,
                              role: 'assistant',
                              text: res.data.comparison || 'Open at least 2 loaded tabs to compare.',
                              meta: res.data.usedAi ? 'VISION AI · Cross-tab comparison' : 'Cross-tab comparison',
                              warning: res.data.injectionWarnings?.length ? `Untrusted signals: ${res.data.injectionWarnings.join('; ')}` : null,
                            },
                          ]);
                          setAskBusy(false);
                        });
                      }}
                      className="rounded-md border border-white/[0.08] bg-[#0C0B12] px-2 py-1 text-[10px] text-[#C9C4DC] hover:border-violet-500/40"
                    >
                      Compare Tabs
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRunAction('extract', true)}
                      className="rounded-md border border-white/[0.08] bg-[#0C0B12] px-2 py-1 text-[10px] text-[#C9C4DC] hover:border-violet-500/40"
                    >
                      Extract
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRunAction('click')}
                      className="rounded-md border border-white/[0.08] bg-[#0C0B12] px-2 py-1 text-[10px] text-[#C9C4DC] hover:border-violet-500/40"
                    >
                      Test Click
                    </button>
                  </div>

                  <form
                    className="flex gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const obj = researchInput.trim();
                      if (!obj) return;
                      setResearchInput('');
                      setAskBusy(true);
                      void apiJson<{ ok: boolean; summary: string; openedTabs?: Array<{ tabId: string }>; usedAi?: boolean }>(
                        '/api/browser/research',
                        { method: 'POST', body: JSON.stringify({ profileId: activeProfileId, objective: obj, maxTabs: 3 }) },
                      ).then(async (res) => {
                        setMessages((prev) => [
                          ...prev,
                          { id: `u_${Date.now()}`, role: 'user', text: `Research: ${obj}` },
                          {
                            id: `a_${Date.now() + 1}`,
                            role: 'assistant',
                            text: res.data.summary || 'No sources found.',
                            meta: `Autonomous research · ${res.data.openedTabs?.length ?? 0} tab(s) opened`,
                          },
                        ]);
                        await loadAll(activeProfileId);
                        setAskBusy(false);
                      });
                    }}
                  >
                    <input
                      value={researchInput}
                      onChange={(e) => setResearchInput(e.target.value)}
                      placeholder="Multi-tab research objective..."
                      className="h-7 flex-1 rounded-md border border-white/[0.08] bg-[#050507] px-2 text-[10px] focus:border-violet-500/50 focus:outline-none"
                    />
                    <button type="submit" className="rounded-md border border-violet-500/35 bg-violet-600/20 px-2 text-[10px] text-violet-200 hover:bg-violet-600/30">
                      Go
                    </button>
                  </form>

                  <form
                    className="flex gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const raw = shoppingInput.trim();
                      if (!raw) return;
                      const items = raw.split(',').map((s) => s.trim()).filter(Boolean);
                      setShoppingInput('');
                      setAskBusy(true);
                      void apiJson<{
                        ok: boolean;
                        categories?: Array<{ category: string; candidates: Array<{ title: string; domain: string; priceText: string | null; ratingText: string | null; url: string }> }>;
                        estimatedBundleTotal?: { currency: string; amount: number; complete: boolean } | null;
                        honestyNote?: string;
                      }>('/api/browser/shopping/compare', {
                        method: 'POST',
                        body: JSON.stringify({ profileId: activeProfileId, items, marketplace: 'amazon.in' }),
                      }).then((res) => {
                        const blocks = (res.data.categories ?? []).map((cat) => {
                          const lines = cat.candidates.slice(0, 2).map((c) => `• ${c.title} (${c.domain})${c.priceText ? ` — ${c.priceText}` : ' — price not listed'}${c.ratingText ? ` · ${c.ratingText}` : ''}`);
                          return `${cat.category}:\n${lines.join('\n') || '• No listings found'}`;
                        });
                        const total = res.data.estimatedBundleTotal
                          ? `\n\nObserved bundle total (${res.data.estimatedBundleTotal.complete ? 'complete' : 'partial'}): ${res.data.estimatedBundleTotal.currency} ${res.data.estimatedBundleTotal.amount}`
                          : '';
                        setMessages((prev) => [
                          ...prev,
                          { id: `u_${Date.now()}`, role: 'user', text: `Shop & compare: ${items.join(', ')}` },
                          {
                            id: `a_${Date.now() + 1}`,
                            role: 'assistant',
                            text: `${blocks.join('\n\n')}${total}\n\n${res.data.honestyNote || ''}`.trim(),
                            meta: 'Shopping comparison (live sources only)',
                          },
                        ]);
                        setAskBusy(false);
                      });
                    }}
                  >
                    <input
                      value={shoppingInput}
                      onChange={(e) => setShoppingInput(e.target.value)}
                      placeholder="Compare items (jacket, trousers, shoes)..."
                      className="h-7 flex-1 rounded-md border border-white/[0.08] bg-[#050507] px-2 text-[10px] focus:border-violet-500/50 focus:outline-none"
                    />
                    <button type="submit" className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0C0B12] px-2 text-[10px] text-[#C9C4DC] hover:border-violet-500/40">
                      <ShoppingBag className="h-3 w-3" />
                    </button>
                  </form>
                  <form
                    className="flex gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const obj = agentInput.trim();
                      if (!obj) return;
                      setAgentInput('');
                      void handleRunAgentTask(obj, false);
                    }}
                  >
                    <input
                      value={agentInput}
                      onChange={(e) => setAgentInput(e.target.value)}
                      placeholder="Autonomous agent task (e.g. find arXiv papers)..."
                      className="h-7 flex-1 rounded-md border border-violet-500/30 bg-[#050507] px-2 text-[10px] focus:border-violet-500/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={agentBusy}
                      className="rounded-md bg-violet-600 px-2.5 text-[10px] font-medium text-white hover:bg-violet-500 disabled:opacity-40"
                    >
                      Run
                    </button>
                  </form>
                </div>

                {pendingAgentObjective && (
                  <div className="m-2.5 rounded-lg border border-red-500/45 bg-red-950/35 p-2.5 text-[11px] text-red-100">
                    <div className="font-semibold">Confirmation Required</div>
                    <p className="mt-1 text-[10px] text-red-100/90">
                      &ldquo;{pendingAgentObjective}&rdquo; involves a sensitive or irreversible action. Approve only to prepare links/research — final checkout or sending stays manual.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRunAgentTask(pendingAgentObjective, true)}
                        className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-500"
                      >
                        Approve Safe Prep
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingAgentObjective(null)}
                        className="rounded border border-white/15 px-2.5 py-1 hover:bg-white/5"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {activeAgentTask && (
                  <div className="mx-2.5 mt-2 rounded-lg border border-violet-500/30 bg-[#0E0C18] p-2.5 text-[10px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-violet-200">{activeAgentTask.objective}</span>
                      <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 uppercase tracking-wide text-[9px]">
                        {activeAgentTask.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {activeAgentTask.steps.map((st) => (
                        <div key={st.id} className="flex items-start gap-1.5 text-[#C9C4DC]">
                          <span
                            className={`mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                              st.status === 'completed'
                                ? 'bg-emerald-400'
                                : st.status === 'requires_confirmation'
                                  ? 'bg-amber-400'
                                  : st.status === 'blocked' || st.status === 'failed' || st.status === 'stopped'
                                    ? 'bg-red-400'
                                    : 'bg-violet-400'
                            }`}
                          />
                          <span>
                            <strong>{st.label}</strong> ({st.status}): {st.detail}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {pendingAction && (
                  <div className="m-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] text-amber-100">
                    <p>{pendingAction.message}</p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRunAction(pendingAction.action, true)}
                        className="rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingAction(null)}
                        className="rounded border border-white/15 px-2.5 py-1 hover:bg-white/5"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {actionFeedback && (
                  <div className="m-2.5 rounded-lg border border-white/[0.1] bg-[#0C0B12] p-2.5 text-[11px] leading-relaxed text-[#C9C4DC]">
                    {actionFeedback}
                  </div>
                )}

                <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl border p-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'ml-6 border-violet-500/35 bg-violet-950/35 text-[#F4F3F8]'
                          : 'mr-2 border-white/[0.07] bg-[#0C0B12] text-[#DCD7EB]'
                      }`}
                    >
                      {m.warning && (
                        <div className="mb-1.5 rounded border border-amber-500/30 bg-amber-950/40 px-2 py-1 text-[10px] text-amber-200">
                          {m.warning}
                        </div>
                      )}
                      {m.text}
                      {m.meta && <div className="mt-1.5 text-[10px] text-[#8B86A0]">{m.meta}</div>}
                    </div>
                  ))}
                  {askBusy && (
                    <div className="flex items-center gap-2 text-xs text-[#9893AB]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                      Analyzing active tab...
                    </div>
                  )}
                </div>

                <form onSubmit={(e) => void handleAskSubmit(e)} className="flex gap-2 border-t border-white/[0.08] p-2.5">
                  <input
                    value={askInput}
                    onChange={(e) => setAskInput(e.target.value)}
                    placeholder="Ask about this page..."
                    className="h-9 flex-1 rounded-lg border border-white/[0.1] bg-[#050507] px-3 text-xs text-[#F4F3F8] placeholder-[#8B86A0] focus:border-violet-500/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={askBusy}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}

            {sideTab === 'bookmarks' && (
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {bookmarks.length === 0 ? (
                  <p className="text-xs text-[#8B86A0]">No bookmarks saved for this profile yet.</p>
                ) : (
                  bookmarks.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-lg border border-white/[0.07] bg-[#0C0B12] p-2.5"
                    >
                      {editingBookmarkId === b.id ? (
                        <div className="space-y-1.5">
                          <input
                            value={editBookmarkTitle}
                            onChange={(e) => setEditBookmarkTitle(e.target.value)}
                            className="h-7 w-full rounded border border-white/[0.1] bg-[#050507] px-2 text-xs"
                          />
                          <input
                            value={editBookmarkFolder}
                            onChange={(e) => setEditBookmarkFolder(e.target.value)}
                            placeholder="Folder"
                            className="h-7 w-full rounded border border-white/[0.1] bg-[#050507] px-2 text-xs"
                          />
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleSaveBookmarkEdit(b.id)}
                              className="rounded bg-violet-600 px-2 py-1 text-[10px] text-white"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingBookmarkId(null)}
                              className="rounded border border-white/10 px-2 py-1 text-[10px]"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleNavigate(b.url)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-medium text-[#F4F3F8]">{b.title}</div>
                            <div className="truncate text-[10px] text-[#8B86A0]">
                              {b.folder} · {b.url}
                            </div>
                          </button>
                          <button
                            type="button"
                            title="Edit bookmark"
                            onClick={() => {
                              setEditingBookmarkId(b.id);
                              setEditBookmarkTitle(b.title);
                              setEditBookmarkFolder(b.folder || 'General');
                            }}
                            className="p-1 text-[#8B86A0] hover:text-violet-300"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void apiJson(`/api/browser/bookmarks/${encodeURIComponent(b.id)}`, { method: 'DELETE' }).then(() =>
                                setBookmarks((prev) => prev.filter((x) => x.id !== b.id)),
                              );
                            }}
                            className="p-1 text-[#8B86A0] hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {sideTab === 'history' && (
              <div className="flex min-h-0 flex-1 flex-col p-3">
                <div className="mb-2.5 flex gap-1.5">
                  <input
                    value={historySearch}
                    onChange={(e) => void handleSearchHistory(e.target.value)}
                    placeholder="Filter history..."
                    className="h-8 flex-1 rounded-lg border border-white/[0.1] bg-[#050507] px-2.5 text-xs focus:border-violet-500/60 focus:outline-none"
                  />
                  {selectedHistoryIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteSelectedHistory()}
                      className="h-8 rounded-lg border border-red-500/40 bg-red-950/35 px-2 text-[10px] font-medium text-red-200 hover:bg-red-950/55"
                    >
                      Del ({selectedHistoryIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleClearHistory()}
                    title="Clear all history"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0C0B12] text-[#8B86A0] hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto">
                  {history.length === 0 ? (
                    <p className="text-xs text-[#8B86A0]">History is empty.</p>
                  ) : (
                    history.map((h) => {
                      const checked = selectedHistoryIds.includes(h.id);
                      return (
                        <div
                          key={h.id}
                          className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-[#0C0B12] p-2 hover:border-violet-500/40"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedHistoryIds((prev) =>
                                e.target.checked ? [...prev, h.id] : prev.filter((id) => id !== h.id),
                              );
                            }}
                            className="mt-1 shrink-0"
                          />
                          <button
                            type="button"
                            onClick={() => void handleNavigate(h.url)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs text-[#F4F3F8]">{h.title}</div>
                            <div className="truncate text-[10px] text-[#8B86A0]">{h.url}</div>
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {sideTab === 'permissions' && (
              <div className="flex min-h-0 flex-1 flex-col p-3">
                <form onSubmit={(e) => void handleAddPermission(e)} className="mb-3 space-y-2 rounded-xl border border-white/[0.08] bg-[#0C0B12] p-2.5">
                  <input
                    value={permOrigin}
                    onChange={(e) => setPermOrigin(e.target.value)}
                    placeholder="Origin (e.g. https://example.com or *)"
                    className="h-8 w-full rounded-md border border-white/[0.1] bg-[#050507] px-2.5 text-xs focus:border-violet-500/60 focus:outline-none"
                  />
                  <div className="flex gap-1.5">
                    <select
                      value={permKind}
                      onChange={(e) => setPermKind(e.target.value as BrowserPermissionKind)}
                      className="h-8 flex-1 rounded-md border border-white/[0.1] bg-[#050507] px-2 text-xs"
                    >
                      {PERMISSION_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                    <select
                      value={permPolicy}
                      onChange={(e) => setPermPolicy(e.target.value as BrowserPermissionPolicy)}
                      className="h-8 rounded-md border border-white/[0.1] bg-[#050507] px-2 text-xs"
                    >
                      <option value="ask">ask</option>
                      <option value="allow">allow</option>
                      <option value="block">block</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="h-8 w-full rounded-md bg-violet-600 text-xs font-medium text-white hover:bg-violet-500"
                  >
                    Save Rule
                  </button>
                </form>

                <div className="flex-1 space-y-1.5 overflow-y-auto">
                  {permissions.length === 0 ? (
                    <p className="text-xs text-[#8B86A0]">All origins default to &quot;ask&quot; for sensitive actions.</p>
                  ) : (
                    permissions.map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0C0B12] px-2.5 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{r.origin}</div>
                          <div className="text-[#8B86A0]">
                            {r.permission}: <span className="text-violet-300">{r.policy}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeletePermission(r.id)}
                          className="p-1 text-[#8B86A0] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {sideTab === 'downloads' && (
              <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
                <div className="text-[11px] font-semibold text-[#9893AB]">Synced Downloads</div>
                {downloads.length === 0 ? (
                  <p className="text-[11px] text-[#8B86A0]">
                    No downloads recorded yet. Downloads approved in the Standalone Windows Electron Browser sync here automatically.
                  </p>
                ) : (
                  downloads.map((d) => (
                    <div key={d.id} className="rounded-lg border border-white/[0.06] bg-[#0C0B12] p-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{d.filename}</span>
                        <span className={d.status === 'completed' ? 'text-emerald-400' : d.status === 'cancelled' ? 'text-amber-300' : 'text-violet-300'}>
                          {d.status}
                        </span>
                      </div>
                      <div className="truncate text-[10px] text-[#8B86A0]">{d.url}</div>
                      <div className="mt-1 flex items-center justify-between text-[10px] text-[#9893AB]">
                        <span>{d.source}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void apiJson(`/api/browser/downloads/${encodeURIComponent(d.id)}`, { method: 'DELETE' }).then(() =>
                              setDownloads((prev) => prev.filter((x) => x.id !== d.id)),
                            );
                          }}
                          className="text-[#8B86A0] hover:text-red-400"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {sideTab === 'settings' && (
              <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
                <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-3 space-y-3">
                  <div className="font-semibold">Browser Preferences</div>
                  <label className="block space-y-1 text-[11px]">
                    <span className="text-[#9893AB]">Default Search Engine</span>
                    <select
                      value={settings?.defaultSearchEngine ?? 'google'}
                      onChange={(e) => {
                        const val = e.target.value as BrowserSettings['defaultSearchEngine'];
                        void apiJson<{ ok: boolean; settings: BrowserSettings }>('/api/browser/settings', {
                          method: 'PUT',
                          body: JSON.stringify({ profileId: activeProfileId, defaultSearchEngine: val }),
                        }).then((res) => {
                          if (res.ok && res.data.settings) setSettings(res.data.settings);
                        });
                      }}
                      className="h-8 w-full rounded-md border border-white/[0.1] bg-[#050507] px-2 text-xs"
                    >
                      <option value="google">Google Search (Default)</option>
                      <option value="duckduckgo">DuckDuckGo</option>
                      <option value="wikipedia">Wikipedia</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between text-[11px]">
                    <span className="text-[#C9C4DC]">Restore sessions on startup</span>
                    <input
                      type="checkbox"
                      checked={settings?.restoreSessionsOnStartup ?? true}
                      onChange={(e) => {
                        void apiJson<{ ok: boolean; settings: BrowserSettings }>('/api/browser/settings', {
                          method: 'PUT',
                          body: JSON.stringify({ profileId: activeProfileId, restoreSessionsOnStartup: e.target.checked }),
                        }).then((res) => {
                          if (res.ok && res.data.settings) setSettings(res.data.settings);
                        });
                      }}
                    />
                  </label>

                  <label className="flex items-center justify-between text-[11px]">
                    <span className="text-[#C9C4DC]">Allow add-to-cart requests</span>
                    <input
                      type="checkbox"
                      checked={settings?.allowAddToCart ?? false}
                      onChange={(e) => {
                        void apiJson<{ ok: boolean; settings: BrowserSettings }>('/api/browser/settings', {
                          method: 'PUT',
                          body: JSON.stringify({ profileId: activeProfileId, allowAddToCart: e.target.checked }),
                        }).then((res) => {
                          if (res.ok && res.data.settings) setSettings(res.data.settings);
                        });
                      }}
                    />
                  </label>

                  <label className="block space-y-1 text-[11px]">
                    <span className="text-[#9893AB]">Zoom ({settings?.zoomPercent ?? 100}%)</span>
                    <input
                      type="range"
                      min={75}
                      max={150}
                      step={5}
                      value={settings?.zoomPercent ?? 100}
                      onChange={(e) => {
                        const z = Number(e.target.value);
                        void apiJson<{ ok: boolean; settings: BrowserSettings }>('/api/browser/settings', {
                          method: 'PUT',
                          body: JSON.stringify({ profileId: activeProfileId, zoomPercent: z }),
                        }).then((res) => {
                          if (res.ok && res.data.settings) setSettings(res.data.settings);
                        });
                      }}
                      className="w-full"
                    />
                  </label>

                  <p className="text-[10px] leading-relaxed text-[#8B86A0]">
                    Checkout and payments always require explicit final manual confirmation.
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-3 space-y-2.5">
                  <div className="font-semibold">Sessions &amp; Privacy</div>
                  <p className="text-[10px] leading-relaxed text-[#8B86A0]">
                    One persistent profile is isolated to your VISION account. Passwords and website cookies are never shared with AI models or stored in chat memory.
                  </p>
                  {profileLock && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 px-2.5 py-1.5 text-[10px] text-amber-200">
                      Profile lock active: {profileLock.ownerKind}
                    </div>
                  )}
                  <div className="flex flex-col gap-1.5">
                    {activeTab && activeTab.url.startsWith('http') && (
                      <button
                        type="button"
                        onClick={() => void handleClearWebsiteData(activeTab.url)}
                        className="h-8 w-full rounded-md border border-white/[0.1] bg-[#050507] px-2 text-[11px] text-[#E2DFEC] hover:border-amber-500/40"
                      >
                        Clear Data for Current Site
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleClearWebsiteData()}
                      className="h-8 w-full rounded-md border border-white/[0.1] bg-[#050507] px-2 text-[11px] text-[#E2DFEC] hover:border-amber-500/40"
                    >
                      Clear All Website Data
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRevokeSessions()}
                      className="h-8 w-full rounded-md border border-red-500/35 bg-red-950/30 px-2 text-[11px] font-medium text-red-200 hover:bg-red-950/50"
                    >
                      Revoke Sessions &amp; Reset
                    </button>
                  </div>
                </div>
              </div>
            )}

            {sideTab === 'engine' && (
              <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
                <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-3 space-y-1.5">
                  <div className="font-semibold">Runtime Status</div>
                  <p className="text-[11px] leading-relaxed text-[#9893AB]">{status?.honestSummary ?? 'Checking...'}</p>
                  <div className="grid grid-cols-2 gap-1.5 pt-2 text-[10px] text-[#C9C4DC]">
                    <div>Mode: <span className="text-violet-300">{status?.engineMode ?? '—'}</span></div>
                    <div>Search: <span className="text-violet-300">{status?.googleCseConfigured ? 'Google + CSE' : 'Google + Open'}</span></div>
                    <div>Chromium: <span className="text-violet-300">{status?.chromiumAvailable ? 'Available' : 'Not in sandbox'}</span></div>
                    <div>Kill Switch: <span className={status?.killSwitchEngaged ? 'text-red-400' : 'text-emerald-400'}>{status?.killSwitchEngaged ? 'Engaged' : 'Clear'}</span></div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#9893AB]">Recent Browser Audit</div>
                  {auditEntries.length === 0 ? (
                    <p className="text-[11px] text-[#8B86A0]">No audit events yet.</p>
                  ) : (
                    auditEntries.slice(0, 15).map((e) => (
                      <div key={e.id} className="rounded-lg border border-white/[0.06] bg-[#0C0B12] p-2 text-[10px]">
                        <div className="flex justify-between font-medium">
                          <span>{e.action}</span>
                          <span
                            className={
                              e.status === 'ok'
                                ? 'text-emerald-400'
                                : e.status === 'blocked'
                                  ? 'text-red-400'
                                  : 'text-amber-300'
                            }
                          >
                            {e.status}
                          </span>
                        </div>
                        <div className="truncate text-[#8B86A0]">{e.target}</div>
                        <div className="text-[#9893AB]">{e.detail}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </aside>
          </>
        )}
      </div>
    </div>
  );
};
