import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Bookmark,
  ExternalLink,
  Globe,
  Lock,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { getWorkspaceAccessToken } from '../../lib/firebase';
import { searchGmail, type Phase5EmailItem } from '../../services/phase5/googleClient';
import type { NavSection } from '../../types/jarvis';

interface ConnectTab {
  id: string;
  label: string;
  url: string;
  siteKey?: 'gmail' | 'whatsapp' | 'instagram';
  kind: 'gmail' | 'whatsapp' | 'instagram' | 'bookmark';
}

interface SavedBookmark {
  id: string;
  label: string;
  url: string;
}

const BOOKMARKS_KEY = 'jarvis.connect.bookmarks.v1';

const DEFAULT_TABS: ConnectTab[] = [
  { id: 'tab-gmail', label: 'Gmail', url: 'https://mail.google.com', siteKey: 'gmail', kind: 'gmail' },
  { id: 'tab-whatsapp', label: 'WhatsApp', url: 'https://web.whatsapp.com', siteKey: 'whatsapp', kind: 'whatsapp' },
  { id: 'tab-instagram', label: 'Instagram', url: 'https://www.instagram.com', siteKey: 'instagram', kind: 'instagram' },
];

function loadBookmarks(): SavedBookmark[] {
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (b): b is SavedBookmark =>
        b &&
        typeof b.id === 'string' &&
        typeof b.label === 'string' &&
        typeof b.url === 'string' &&
        /^https:\/\//i.test(b.url),
    );
  } catch {
    return [];
  }
}

function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: (command: string, params?: Record<string, unknown>) => Promise<T> };
  }).__TAURI_INTERNALS__;
  if (!internals?.invoke) {
    throw new Error('Tauri desktop runtime is not active.');
  }
  return internals.invoke(cmd, args);
}

interface JarvisConnectWorkspaceProps {
  onNavigate?: (section: NavSection) => void;
  onDraftToChat?: (prompt: string) => void;
}

export const JarvisConnectWorkspace: React.FC<JarvisConnectWorkspaceProps> = ({
  onNavigate,
  onDraftToChat,
}) => {
  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>(loadBookmarks);
  const [activeTabId, setActiveTabId] = useState<string>('tab-gmail');
  const [history, setHistory] = useState<string[]>(['tab-gmail']);
  const [historyIdx, setHistoryIdx] = useState<number>(0);
  const [addressInput, setAddressInput] = useState<string>('https://mail.google.com');
  const [addingBookmark, setAddingBookmark] = useState<boolean>(false);
  const [newBmLabel, setNewBmLabel] = useState('');
  const [newBmUrl, setNewBmUrl] = useState('https://');
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);

  const [gmailItems, setGmailItems] = useState<Phase5EmailItem[]>([]);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [selectedEmail, setSelectedEmail] = useState<Phase5EmailItem | null>(null);

  const [desktopWindows, setDesktopWindows] = useState<string[]>([]);
  const [desktopStatus, setDesktopStatus] = useState<string | null>(null);
  const [draftRecipient, setDraftRecipient] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftPreviewOpen, setDraftPreviewOpen] = useState(false);

  const tauriMode = useMemo(() => isTauriDesktop(), []);
  const googleToken = getWorkspaceAccessToken();

  const allTabs = useMemo<ConnectTab[]>(
    () => [
      ...DEFAULT_TABS,
      ...bookmarks.map((b) => ({
        id: `bm-${b.id}`,
        label: b.label,
        url: b.url,
        kind: 'bookmark' as const,
      })),
    ],
    [bookmarks],
  );

  const activeTab = allTabs.find((t) => t.id === activeTabId) ?? allTabs[0];

  useEffect(() => {
    setAddressInput(activeTab.url);
  }, [activeTab.url]);

  const navigateTab = useCallback(
    (tabId: string) => {
      setActiveTabId(tabId);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        if (sliced[sliced.length - 1] === tabId) return sliced;
        const next = [...sliced, tabId];
        setHistoryIdx(next.length - 1);
        return next;
      });
    },
    [historyIdx],
  );

  const goBack = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setActiveTabId(history[nextIdx]);
  };

  const goForward = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setActiveTabId(history[nextIdx]);
  };

  const loadGmail = useCallback(async () => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      setGmailItems([]);
      setGmailError(null);
      return;
    }
    setGmailLoading(true);
    setGmailError(null);
    try {
      const items = await searchGmail(token, { maxResults: 10 });
      setGmailItems(items);
    } catch (err) {
      setGmailError(err instanceof Error ? err.message : 'Unable to fetch Gmail inbox.');
    } finally {
      setGmailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab.kind === 'gmail' && googleToken) {
      void loadGmail();
    }
  }, [activeTab.kind, googleToken, loadGmail]);

  const refreshDesktopWindows = useCallback(async () => {
    if (!tauriMode) return;
    try {
      const list = await invokeTauri<string[]>('list_social_windows');
      setDesktopWindows(Array.isArray(list) ? list : []);
    } catch {
      // Ignore if Tauri command unavailable
    }
  }, [tauriMode]);

  useEffect(() => {
    void refreshDesktopWindows();
  }, [refreshDesktopWindows]);

  const openDesktopWindow = async (site: 'gmail' | 'whatsapp' | 'instagram') => {
    try {
      const msg = await invokeTauri<string>('open_social_window', { site });
      setDesktopStatus(msg);
      await refreshDesktopWindows();
    } catch (err) {
      setDesktopStatus(err instanceof Error ? err.message : 'Could not open native WebView2 window.');
    }
  };

  const closeDesktopWindow = async (site: 'gmail' | 'whatsapp' | 'instagram') => {
    try {
      await invokeTauri<boolean>('close_social_window', { site });
      setDesktopStatus(`Closed isolated ${site} window.`);
      await refreshDesktopWindows();
    } catch (err) {
      setDesktopStatus(err instanceof Error ? err.message : 'Could not close window.');
    }
  };

  const saveBookmarks = (next: SavedBookmark[]) => {
    setBookmarks(next);
    try {
      window.localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  };

  const handleAddBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newBmLabel.trim();
    const url = newBmUrl.trim();
    if (!label) {
      setBookmarkError('Enter a short workspace name.');
      return;
    }
    if (!/^https:\/\/[^\s]+$/i.test(url)) {
      setBookmarkError('Only valid https:// URLs can be saved.');
      return;
    }
    const item: SavedBookmark = { id: String(Date.now()), label, url };
    const next = [...bookmarks, item];
    saveBookmarks(next);
    setNewBmLabel('');
    setNewBmUrl('https://');
    setBookmarkError(null);
    setAddingBookmark(false);
    navigateTab(`bm-${item.id}`);
  };

  const removeBookmark = (id: string) => {
    const next = bookmarks.filter((b) => b.id !== id);
    saveBookmarks(next);
    if (activeTabId === `bm-${id}`) navigateTab('tab-gmail');
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#050508] text-[#F4F3F8]">
      {/* Browser-style Top Chrome */}
      <header className="border-b border-white/[0.08] bg-[#08070E] px-4 pt-3 pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-violet-300" />
            <h1 className="text-[15px] font-semibold tracking-tight">JARVIS Connect</h1>
            <span className="text-[11px] text-[#8E8A9E]">
              {tauriMode ? 'Desktop WebView2 Runtime' : 'Web Preview Mode'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate?.('notifications')}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] font-medium text-[#D8D3E6] transition hover:bg-white/[0.07]"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>Alert Centre</span>
            </button>
          </div>
        </div>

        {/* Workspace Tabs */}
        <div className="mt-3 flex items-center gap-1 overflow-x-auto pb-1">
          {allTabs.map((tab) => {
            const active = tab.id === activeTab.id;
            const bmId = tab.kind === 'bookmark' ? tab.id.replace(/^bm-/, '') : null;
            return (
              <div
                key={tab.id}
                className={`group flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] transition ${
                  active
                    ? 'border-violet-400/35 bg-violet-500/15 text-white'
                    : 'border-white/[0.06] bg-white/[0.02] text-[#A29DB5] hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => navigateTab(tab.id)}
                  className="flex items-center gap-1.5"
                >
                  {tab.kind === 'gmail' ? (
                    <Mail className="h-3.5 w-3.5" />
                  ) : tab.kind === 'whatsapp' || tab.kind === 'instagram' ? (
                    <MessageCircle className="h-3.5 w-3.5" />
                  ) : (
                    <Bookmark className="h-3.5 w-3.5" />
                  )}
                  <span>{tab.label}</span>
                </button>
                {bmId && (
                  <button
                    type="button"
                    onClick={() => removeBookmark(bmId)}
                    className="ml-1 text-[#7E7A90] hover:text-white"
                    title="Remove saved workspace"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => setAddingBookmark((v) => !v)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/[0.14] text-[#9E99B2] transition hover:border-white/[0.3] hover:text-white"
            title="Save HTTPS workspace"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Navigation Controls + Address Bar */}
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={goBack}
            disabled={historyIdx <= 0}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#C8C3DA] transition hover:bg-white/[0.07] disabled:opacity-35"
            title="Back"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={goForward}
            disabled={historyIdx >= history.length - 1}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#C8C3DA] transition hover:bg-white/[0.07] disabled:opacity-35"
            title="Forward"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeTab.kind === 'gmail') void loadGmail();
              else void refreshDesktopWindows();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#C8C3DA] transition hover:bg-white/[0.07]"
            title="Refresh"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${gmailLoading ? 'animate-spin' : ''}`} />
          </button>
          <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/[0.08] bg-black/45 px-3">
            <Lock className="h-3 w-3 shrink-0 text-emerald-400/80" />
            <input
              type="text"
              readOnly
              value={addressInput}
              className="w-full bg-transparent font-mono text-[11px] text-[#C8C3DA] focus:outline-none"
            />
          </div>
          <a
            href={activeTab.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] font-medium text-[#D8D3E6] transition hover:bg-white/[0.08]"
          >
            <span>Open Tab</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {/* Add Bookmark Inline Form */}
        {addingBookmark && (
          <form onSubmit={handleAddBookmark} className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0E0D16] p-2.5">
            <input
              type="text"
              placeholder="Label (e.g. Linear)"
              value={newBmLabel}
              onChange={(e) => setNewBmLabel(e.target.value)}
              className="h-8 w-36 rounded-md border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-white placeholder:text-[#7E7A90] focus:outline-none"
            />
            <input
              type="url"
              placeholder="https://..."
              value={newBmUrl}
              onChange={(e) => setNewBmUrl(e.target.value)}
              className="h-8 min-w-[200px] flex-1 rounded-md border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-white placeholder:text-[#7E7A90] focus:outline-none"
            />
            <button
              type="submit"
              className="h-8 rounded-md bg-violet-600 px-3 text-[12px] font-medium text-white hover:bg-violet-500"
            >
              Save
            </button>
            {bookmarkError && <span className="w-full text-[11px] text-amber-300">{bookmarkError}</span>}
          </form>
        )}
      </header>

      {/* Body Stage */}
      <div className="flex-1 overflow-y-auto p-5">
        {desktopStatus && (
          <div className="mb-4 flex items-center justify-between rounded-xl border border-violet-400/25 bg-violet-500/10 px-3.5 py-2 text-[12px] text-violet-100">
            <span>{desktopStatus}</span>
            <button type="button" onClick={() => setDesktopStatus(null)} className="text-violet-200 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Gmail Official API View */}
        {activeTab.kind === 'gmail' && (
          <div className="mx-auto max-w-4xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0B0A12] p-4">
              <div>
                <h2 className="text-[14px] font-semibold">Gmail Inbox</h2>
                <p className="mt-0.5 text-[12px] text-[#9B97AD]">
                  {googleToken
                    ? 'Connected via official Google OAuth (client-side in-memory token).'
                    : 'Not signed in to Google Workspace yet. Connect in Settings to read your live inbox.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {tauriMode && (
                  <button
                    type="button"
                    onClick={() => void openDesktopWindow('gmail')}
                    className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium hover:bg-white/[0.09]"
                  >
                    Open WebView2 Window
                  </button>
                )}
                {!googleToken && (
                  <button
                    type="button"
                    onClick={() => onNavigate?.('settings')}
                    className="rounded-lg bg-violet-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500"
                  >
                    Sign In in Settings
                  </button>
                )}
              </div>
            </div>

            {gmailError && (
              <div className="rounded-xl border border-red-400/25 bg-red-950/40 px-4 py-3 text-[12px] text-red-100">
                {gmailError}
              </div>
            )}

            {googleToken && !gmailLoading && gmailItems.length === 0 && !gmailError && (
              <p className="rounded-xl border border-white/[0.06] bg-[#0B0A12] p-6 text-center text-[12px] text-[#8E8A9E]">
                No messages returned from Gmail.
              </p>
            )}

            {gmailItems.length > 0 && (
              <div className="grid gap-3 md:grid-cols-2">
                <ul className="space-y-2">
                  {gmailItems.map((mail) => (
                    <li key={mail.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedEmail(mail)}
                        className={`w-full rounded-xl border p-3 text-left transition ${
                          selectedEmail?.id === mail.id
                            ? 'border-violet-400/40 bg-violet-500/12'
                            : 'border-white/[0.07] bg-[#0B0A12] hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] font-semibold text-white">
                            {mail.subject || '(No subject)'}
                          </span>
                          {mail.unread && (
                            <span className="shrink-0 text-[10px] font-semibold text-violet-300">
                              Unread
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#9B97AD]">{mail.from}</p>
                        <p className="mt-1 line-clamp-2 text-[11px] text-[#7E7A90]">{mail.snippet}</p>
                      </button>
                    </li>
                  ))}
                </ul>

                <div className="rounded-xl border border-white/[0.08] bg-[#0B0A12] p-4">
                  {selectedEmail ? (
                    <div className="space-y-3">
                      <div>
                        <h3 className="text-[14px] font-semibold text-white">
                          {selectedEmail.subject || '(No subject)'}
                        </h3>
                        <p className="mt-0.5 text-[11px] text-[#9B97AD]">{selectedEmail.from}</p>
                      </div>
                      <p className="max-h-64 overflow-y-auto whitespace-pre-wrap text-[12px] leading-relaxed text-[#D8D3E6]">
                        {selectedEmail.bodyText || selectedEmail.snippet}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftRecipient(selectedEmail.from);
                          setDraftBody('');
                          setDraftPreviewOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Draft Reply (Confirm-Gated)
                      </button>
                    </div>
                  ) : (
                    <p className="text-[12px] text-[#7E7A90]">Select a message to inspect it safely.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* WhatsApp / Instagram Isolated Desktop WebView2 View */}
        {(activeTab.kind === 'whatsapp' || activeTab.kind === 'instagram') && (
          <div className="mx-auto max-w-3xl space-y-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0A12] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[16px] font-semibold">{activeTab.label}</h2>
                  <p className="mt-1 text-[12px] leading-relaxed text-[#A29DB5]">
                    {activeTab.label} blocks embedded iframes (`X-Frame-Options` / CSP). On the
                    Windows 11 Tauri desktop build, JARVIS opens an isolated child WebView2 window
                    where you sign in directly — credentials and session cookies never touch JARVIS
                    IPC, keychain, or sidecar tokens.
                  </p>
                </div>
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400/80" />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                {tauriMode && activeTab.siteKey ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void openDesktopWindow(activeTab.siteKey!)}
                      className="rounded-lg bg-violet-600 px-4 py-2 text-[12px] font-medium text-white hover:bg-violet-500"
                    >
                      {desktopWindows.includes(activeTab.siteKey)
                        ? `Focus Isolated ${activeTab.label} Window`
                        : `Launch Isolated ${activeTab.label} Window`}
                    </button>
                    {desktopWindows.includes(activeTab.siteKey) && (
                      <button
                        type="button"
                        onClick={() => void closeDesktopWindow(activeTab.siteKey!)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 py-2 text-[12px] text-[#C8C3DA] hover:bg-white/[0.06]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Close Window
                      </button>
                    )}
                  </>
                ) : (
                  <a
                    href={activeTab.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-[12px] font-medium text-white hover:bg-violet-500"
                  >
                    Open {activeTab.label} in New Tab
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setDraftRecipient('');
                    setDraftBody('');
                    setDraftPreviewOpen(true);
                  }}
                  className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-3.5 py-2 text-[12px] text-[#D8D3E6] hover:bg-white/[0.07]"
                >
                  Prepare Message Draft
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.07] bg-[#0B0A12] p-4 text-[12px] text-[#A29DB5]">
              <p className="font-medium text-[#E4E0F0]">Safety & Privacy Boundaries</p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                <li>No DOM scraping, stealth automation, or password harvesting.</li>
                <li>External WebView2 windows are isolated from JARVIS API keys and sidecar tokens.</li>
                <li>All outbound replies require explicit user confirmation before sending.</li>
                <li>
                  {tauriMode
                    ? 'Native Tauri WebView2 isolation is active on this desktop build.'
                    : 'You are viewing the web build; install/run the Tauri v2 desktop app (`native/tauri/`) for native WebView2 child windows.'}
                </li>
              </ul>
            </div>
          </div>
        )}

        {/* Saved HTTPS Bookmark View */}
        {activeTab.kind === 'bookmark' && (
          <div className="mx-auto max-w-2xl rounded-2xl border border-white/[0.08] bg-[#0B0A12] p-6">
            <h2 className="text-[16px] font-semibold">{activeTab.label}</h2>
            <p className="mt-1 break-all font-mono text-[11px] text-[#8E8A9E]">{activeTab.url}</p>
            <p className="mt-3 text-[12px] leading-relaxed text-[#A29DB5]">
              Saved workspaces open in a dedicated tab to respect modern browser frame-security
              policies and protect your login session.
            </p>
            <a
              href={activeTab.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-[12px] font-medium text-white hover:bg-violet-500"
            >
              Launch {activeTab.label}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </div>

      {/* Confirm-Before-Send Draft Preview Modal */}
      {draftPreviewOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/72 px-4"
          onClick={() => setDraftPreviewOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0B0A12] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold">Message Draft Preview</h3>
              <button type="button" onClick={() => setDraftPreviewOpen(false)} className="text-[#8E8A9E] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#8E8A9E]">
              JARVIS never sends messages automatically. Review and copy or refine with AI first.
            </p>
            <div className="mt-3 space-y-2.5">
              <input
                type="text"
                placeholder="Recipient / contact"
                value={draftRecipient}
                onChange={(e) => setDraftRecipient(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-black/40 px-3 py-2 text-[12px] text-white placeholder:text-[#7E7A90] focus:outline-none"
              />
              <textarea
                rows={4}
                placeholder="Write your message or describe what you want to say..."
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-black/40 px-3 py-2 text-[12px] text-white placeholder:text-[#7E7A90] focus:outline-none"
              />
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {onDraftToChat && (
                <button
                  type="button"
                  onClick={() => {
                    onDraftToChat(
                      `Help me polish a concise ${activeTab.label} reply to ${draftRecipient || 'a contact'}: ${draftBody || '(empty draft)'}`,
                    );
                    setDraftPreviewOpen(false);
                    onNavigate?.('chat');
                  }}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#D8D3E6] hover:bg-white/[0.06]"
                >
                  Polish in Chat
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (draftBody.trim()) void navigator.clipboard?.writeText(draftBody.trim());
                  setDesktopStatus('Draft copied to clipboard. Review and send inside your authenticated window.');
                  setDraftPreviewOpen(false);
                }}
                className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500"
              >
                Copy to Clipboard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
