import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderPlus,
  Globe,
  History,
  Layers,
  Loader2,
  Lock,
  Newspaper,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AcademicPaper,
  AcademicSort,
  AcademicSourceId,
  CitationFormat,
  EvidenceTier,
  NewsCategory,
  NewsIntelItem,
  PaperReadingReport,
  PublicationType,
  ResearchAgentReport,
  ResearchCollection,
  ResearchVaultSnapshot,
  SavedResearchSource,
  SearchCategory,
  SearchProviderId,
  SourceCredibilityTier,
  WebpageReadResult,
  WebSearchResult,
} from '../../services/research/researchTypes';

export interface ResearchInitialRequest {
  tab: 'web' | 'news' | 'academic' | 'agent' | 'library';
  query?: string;
  newsCategory?: NewsCategory;
  url?: string;
  nonce: number;
}

interface ResearchWorkspaceProps {
  offlineLock?: boolean;
  aiMode?: 'online' | 'offline' | 'auto';
  initialRequest?: ResearchInitialRequest | null;
  onConsumeInitialRequest?: () => void;
  onSpeakOverview?: (text: string, mood?: 'calm' | 'curiosity' | 'storytelling' | 'teaching' | 'neutral') => void;
  onOpenAiEngine?: () => void;
  onOpenSecrets?: () => void;
}

type ResearchTab = 'web' | 'news' | 'academic' | 'agent' | 'library';

const SEARCH_CATEGORIES: Array<{ key: SearchCategory; label: string }> = [
  { key: 'general', label: 'General' },
  { key: 'software_ai', label: 'Software & AI' },
  { key: 'technology', label: 'Technology' },
  { key: 'science', label: 'Science' },
  { key: 'education', label: 'Education' },
  { key: 'psychology', label: 'Psychology' },
  { key: 'world_affairs', label: 'World Affairs' },
  { key: 'business', label: 'Business' },
  { key: 'health', label: 'Health' },
  { key: 'current_events', label: 'Current Events' },
  { key: 'tutorials', label: 'Tutorials' },
];

const NEWS_CATEGORIES: Array<{ key: NewsCategory; label: string }> = [
  { key: 'breaking', label: 'Breaking' },
  { key: 'world', label: 'World' },
  { key: 'india', label: 'India' },
  { key: 'assam', label: 'Assam & NE' },
  { key: 'ai_tech', label: 'Tech & AI' },
  { key: 'science', label: 'Science' },
  { key: 'education', label: 'Education' },
  { key: 'psychology', label: 'Psychology' },
  { key: 'economics', label: 'Economics' },
  { key: 'custom', label: 'Custom Topic' },
];

const ACADEMIC_SOURCES: Array<{ id: AcademicSourceId; label: string }> = [
  { id: 'openalex', label: 'OpenAlex' },
  { id: 'crossref', label: 'Crossref' },
  { id: 'arxiv', label: 'arXiv' },
  { id: 'pubmed', label: 'PubMed' },
  { id: 'semantic_scholar', label: 'Semantic Scholar' },
];

function credibilityLabel(tier?: SourceCredibilityTier): { text: string; tone: string } {
  switch (tier) {
    case 'primary_academic':
      return { text: 'Academic', tone: 'text-emerald-300 border-emerald-500/25 bg-emerald-950/30' };
    case 'official_docs':
      return { text: 'Official Docs', tone: 'text-sky-300 border-sky-500/25 bg-sky-950/30' };
    case 'established_media':
      return { text: 'Established Media', tone: 'text-violet-300 border-violet-500/25 bg-violet-950/30' };
    case 'encyclopedic':
      return { text: 'Encyclopedic', tone: 'text-indigo-200 border-indigo-500/25 bg-indigo-950/30' };
    case 'community':
      return { text: 'Community', tone: 'text-amber-300 border-amber-500/25 bg-amber-950/30' };
    default:
      return { text: 'Web Source', tone: 'text-[#A9A4BC] border-white/[0.1] bg-white/[0.04]' };
  }
}

function evidenceLabel(tier: EvidenceTier): string {
  switch (tier) {
    case 'verified_source':
      return 'Retrieved source';
    case 'search_snippet':
      return 'Search snippet';
    case 'ai_interpretation':
      return 'AI synthesis';
    case 'conflicting':
      return 'Conflicting';
    default:
      return 'Unverified';
  }
}

function formatDateShort(raw: string | null | undefined): string {
  if (!raw) return 'Date unavailable';
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw.slice(0, 10);
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: raw.includes('T') ? '2-digit' : undefined,
    minute: raw.includes('T') ? '2-digit' : undefined,
  });
}

function pubBadge(paper: { publicationType?: PublicationType; peerReviewed?: boolean }) {
  if (paper.publicationType === 'preprint') {
    return { text: 'Preprint · Not peer-reviewed', cls: 'text-amber-200 border-amber-500/30 bg-amber-950/30' };
  }
  if (paper.publicationType === 'meta_analysis') {
    return { text: 'Meta-analysis · Peer-reviewed', cls: 'text-emerald-200 border-emerald-500/30 bg-emerald-950/30' };
  }
  if (paper.publicationType === 'review') {
    return { text: 'Review · Peer-reviewed', cls: 'text-emerald-200 border-emerald-500/30 bg-emerald-950/30' };
  }
  if (paper.peerReviewed) {
    return { text: 'Peer-reviewed', cls: 'text-emerald-200 border-emerald-500/30 bg-emerald-950/30' };
  }
  return { text: 'Scholarly record', cls: 'text-[#C8C3DA] border-white/[0.12] bg-white/[0.04]' };
}

export const ResearchWorkspace: React.FC<ResearchWorkspaceProps> = ({
  offlineLock = false,
  aiMode = 'online',
  initialRequest,
  onConsumeInitialRequest,
  onSpeakOverview,
  onOpenAiEngine,
  onOpenSecrets,
}) => {
  const [tab, setTab] = useState<ResearchTab>('web');
  const [status, setStatus] = useState<{
    offlineLock: boolean;
    providers: Record<string, boolean>;
    vaultCounts: { sources: number; collections: number; history: number; investigations: number };
  } | null>(null);

  const isOfflineLocked = Boolean(offlineLock || status?.offlineLock || aiMode === 'offline');

  // Web Search State
  const [webQuery, setWebQuery] = useState('');
  const [webCategory, setWebCategory] = useState<SearchCategory>('general');
  const [webProvider, setWebProvider] = useState<SearchProviderId>('auto');
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webResults, setWebResults] = useState<WebSearchResult[]>([]);
  const [webMeta, setWebMeta] = useState<{ providerUsed: string; cached: boolean; accessedAt: string } | null>(null);

  // Page Reader Drawer
  const [pageLoading, setPageLoading] = useState(false);
  const [pageResult, setPageResult] = useState<WebpageReadResult | null>(null);

  // Live News State
  const [newsCategory, setNewsCategory] = useState<NewsCategory>('breaking');
  const [customNewsTopic, setCustomNewsTopic] = useState('');
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [newsItems, setNewsItems] = useState<NewsIntelItem[]>([]);
  const [expandedNewsId, setExpandedNewsId] = useState<string | null>(null);
  const [newsSourcesChecked, setNewsSourcesChecked] = useState<string[]>([]);

  // Academic Search State
  const [acadQuery, setAcadQuery] = useState('');
  const [acadAuthor, setAcadAuthor] = useState('');
  const [acadYearFrom, setAcadYearFrom] = useState('');
  const [acadOpenAccess, setAcadOpenAccess] = useState(false);
  const [acadStudyType, setAcadStudyType] = useState<PublicationType | 'all'>('all');
  const [acadSort, setAcadSort] = useState<AcademicSort>('relevance');
  const [acadSources, setAcadSources] = useState<AcademicSourceId[]>(['openalex', 'arxiv', 'crossref', 'pubmed']);
  const [acadLoading, setAcadLoading] = useState(false);
  const [acadError, setAcadError] = useState<string | null>(null);
  const [acadPapers, setAcadPapers] = useState<AcademicPaper[]>([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Paper Reader Modal
  const [paperReadingLoading, setPaperReadingLoading] = useState(false);
  const [paperReading, setPaperReading] = useState<PaperReadingReport | null>(null);

  // Research Agent State
  const [agentQuestion, setAgentQuestion] = useState('');
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentReport, setAgentReport] = useState<ResearchAgentReport | null>(null);

  // Vault / Library State
  const [vault, setVault] = useState<ResearchVaultSnapshot>({
    sources: [],
    collections: [],
    history: [],
    recentInvestigations: [],
  });
  const [vaultFilter, setVaultFilter] = useState<'all' | 'reading' | 'papers' | 'articles' | 'history'>('all');
  const [vaultSearch, setVaultSearch] = useState('');
  const [newColName, setNewColName] = useState('');
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | 'all'>('all');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [citationFormat, setCitationFormat] = useState<CitationFormat>('apa');
  const [exportedCitations, setExportedCitations] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const loadStatusAndVault = useCallback(async () => {
    try {
      const [sRes, vRes] = await Promise.all([
        fetch('/api/v2/research/status').catch(() => null),
        fetch('/api/v2/research/vault').catch(() => null),
      ]);
      if (sRes?.ok) {
        const sData = await sRes.json();
        setStatus({
          offlineLock: Boolean(sData.offlineLock),
          providers: sData.providers || { public: true },
          vaultCounts: sData.vaultCounts || { sources: 0, collections: 0, history: 0, investigations: 0 },
        });
      }
      if (vRes?.ok) {
        const vData = await vRes.json();
        setVault({
          sources: Array.isArray(vData.sources) ? vData.sources : [],
          collections: Array.isArray(vData.collections) ? vData.collections : [],
          history: Array.isArray(vData.history) ? vData.history : [],
          recentInvestigations: Array.isArray(vData.recentInvestigations) ? vData.recentInvestigations : [],
        });
      }
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void loadStatusAndVault();
  }, [loadStatusAndVault]);

  const savedUrlSet = useMemo(
    () => new Set(vault.sources.map((s) => s.url.toLowerCase())),
    [vault.sources],
  );

  // Actions
  const runWebSearch = useCallback(
    async (overrideQuery?: string, refresh = false) => {
      const q = (overrideQuery ?? webQuery).trim();
      if (!q) return;
      setWebLoading(true);
      setWebError(null);
      try {
        const res = await fetch('/api/v2/research/web', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q, category: webCategory, provider: webProvider, refresh, limit: 12 }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWebError(data.error || 'Web search failed.');
          setWebResults([]);
        } else {
          setWebResults(data.results || []);
          setWebMeta({ providerUsed: data.providerUsed, cached: Boolean(data.cached), accessedAt: data.accessedAt });
          void loadStatusAndVault();
        }
      } catch {
        setWebError('Unable to reach the VISION research server.');
      } finally {
        setWebLoading(false);
      }
    },
    [webQuery, webCategory, webProvider, loadStatusAndVault],
  );

  const openPageReader = useCallback(async (url: string) => {
    setPageLoading(true);
    setPageResult(null);
    try {
      const res = await fetch('/api/v2/research/read-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json()) as WebpageReadResult;
      setPageResult(data);
    } catch {
      setPageResult({
        ok: false,
        url,
        domain: '',
        title: 'Reader Error',
        author: null,
        publishedAt: null,
        accessedAt: new Date().toISOString(),
        excerpt: '',
        content: '',
        wordCount: 0,
        truncated: false,
        injectionDetected: false,
        injectionSignals: [],
        credibility: 'general_web',
        evidenceTier: 'unverified',
        error: 'Unable to retrieve this page right now.',
      });
    } finally {
      setPageLoading(false);
    }
  }, []);

  const loadNews = useCallback(
    async (cat: NewsCategory, topic?: string, refresh = false) => {
      setNewsLoading(true);
      setNewsError(null);
      try {
        const params = new URLSearchParams({ category: cat });
        if (cat === 'custom' && topic?.trim()) params.set('topic', topic.trim());
        if (refresh) params.set('refresh', '1');
        const res = await fetch(`/api/v2/research/news?${params.toString()}`);
        const data = await res.json();
        if (!res.ok && !data?.items?.length) {
          setNewsError(data?.error || 'Live news feeds unavailable.');
          setNewsItems([]);
        } else {
          setNewsItems(data.items || []);
          setNewsSourcesChecked(data.sourcesChecked || []);
        }
      } catch {
        setNewsError('Unable to reach live news service.');
      } finally {
        setNewsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (tab === 'news' && newsItems.length === 0 && !isOfflineLocked) {
      if (newsCategory !== 'custom' || customNewsTopic.trim()) {
        void loadNews(newsCategory, customNewsTopic);
      }
    }
  }, [tab, newsCategory, customNewsTopic, newsItems.length, isOfflineLocked, loadNews]);

  const runAcademicSearch = useCallback(
    async (overrideQuery?: string, refresh = false) => {
      const q = (overrideQuery ?? acadQuery).trim();
      if (!q && !acadAuthor.trim()) return;
      setAcadLoading(true);
      setAcadError(null);
      try {
        const isDoi = /^10\.\d{4,9}\//.test(q) || q.includes('doi.org/10.');
        const res = await fetch('/api/v2/research/academic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: isDoi ? '' : q,
            doi: isDoi ? q : undefined,
            author: acadAuthor.trim() || undefined,
            yearFrom: acadYearFrom ? Number(acadYearFrom) : undefined,
            openAccessOnly: acadOpenAccess,
            studyType: acadStudyType,
            sort: acadSort,
            sources: acadSources,
            refresh,
            limit: 18,
          }),
        });
        const data = await res.json();
        if (!res.ok && !data?.papers?.length) {
          setAcadError(data?.error || 'Academic search failed.');
          setAcadPapers([]);
        } else {
          setAcadPapers(data.papers || []);
          if (data.errors?.length && (data.papers?.length || 0) === 0) {
            setAcadError(data.errors.join(' · '));
          }
          void loadStatusAndVault();
        }
      } catch {
        setAcadError('Unable to reach academic databases.');
      } finally {
        setAcadLoading(false);
      }
    },
    [acadQuery, acadAuthor, acadYearFrom, acadOpenAccess, acadStudyType, acadSort, acadSources, loadStatusAndVault],
  );

  const openPaperReader = useCallback(async (paper: AcademicPaper) => {
    setPaperReadingLoading(true);
    setPaperReading(null);
    try {
      const res = await fetch('/api/v2/research/paper/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paper, doi: paper.doi, url: paper.url, useAi: true }),
      });
      const data = await res.json();
      setPaperReading(data);
    } catch {
      setPaperReading(null);
      showToast('Could not analyze this paper right now.');
    } finally {
      setPaperReadingLoading(false);
    }
  }, [showToast]);

  const runAgent = useCallback(
    async (overrideQ?: string) => {
      const q = (overrideQ ?? agentQuestion).trim();
      if (!q) return;
      setAgentLoading(true);
      setAgentError(null);
      try {
        const res = await fetch('/api/v2/research/investigate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: q, mode: isOfflineLocked ? 'offline' : 'online' }),
        });
        const data = (await res.json()) as ResearchAgentReport;
        if (!res.ok && !data?.summary) {
          setAgentError(data?.error || 'Investigation failed.');
        } else {
          setAgentReport(data);
          void loadStatusAndVault();
        }
      } catch {
        setAgentError('Unable to complete research investigation.');
      } finally {
        setAgentLoading(false);
      }
    },
    [agentQuestion, isOfflineLocked, loadStatusAndVault],
  );

  // Consume external deep-link / voice / Home search requests
  useEffect(() => {
    if (!initialRequest) return;
    setTab(initialRequest.tab);
    if (initialRequest.tab === 'web' && initialRequest.query) {
      setWebQuery(initialRequest.query);
      void runWebSearch(initialRequest.query);
    } else if (initialRequest.tab === 'news') {
      const c = initialRequest.newsCategory || 'breaking';
      setNewsCategory(c);
      void loadNews(c, initialRequest.query, false);
    } else if (initialRequest.tab === 'academic' && initialRequest.query) {
      setAcadQuery(initialRequest.query);
      void runAcademicSearch(initialRequest.query);
    } else if (initialRequest.tab === 'agent' && initialRequest.query) {
      setAgentQuestion(initialRequest.query);
      void runAgent(initialRequest.query);
    }
    if (initialRequest.url) {
      void openPageReader(initialRequest.url);
    }
    onConsumeInitialRequest?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRequest?.nonce]);

  const saveSource = useCallback(
    async (payload: Partial<SavedResearchSource>) => {
      try {
        const res = await fetch('/api/v2/research/vault/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          showToast('Saved to Research Library.');
          await loadStatusAndVault();
        } else {
          showToast(data.error || 'Could not save source.');
        }
      } catch {
        showToast('Failed to save source.');
      }
    },
    [loadStatusAndVault, showToast],
  );

  const patchSource = useCallback(
    async (id: string, patch: Record<string, unknown>) => {
      try {
        const res = await fetch(`/api/v2/research/vault/sources/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.ok) await loadStatusAndVault();
      } catch {
        // Ignore
      }
    },
    [loadStatusAndVault],
  );

  const removeSource = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/v2/research/vault/sources/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('Removed from library.');
        await loadStatusAndVault();
      }
    },
    [loadStatusAndVault, showToast],
  );

  const addCollection = useCallback(async () => {
    const name = newColName.trim();
    if (!name) return;
    const res = await fetch('/api/v2/research/vault/collections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (res.ok) {
      setNewColName('');
      await loadStatusAndVault();
    }
  }, [newColName, loadStatusAndVault]);

  const exportCitations = useCallback(
    async (sourceIds: string[] = []) => {
      const res = await fetch('/api/v2/research/vault/export-citations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceIds, format: citationFormat }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setExportedCitations(data.text || 'No saved sources to export.');
      }
    },
    [citationFormat],
  );

  const comparedPapers = useMemo(
    () => acadPapers.filter((p) => compareIds.includes(p.id)).slice(0, 3),
    [acadPapers, compareIds],
  );

  const filteredVaultSources = useMemo(() => {
    const q = vaultSearch.trim().toLowerCase();
    return vault.sources.filter((s) => {
      if (selectedCollectionId !== 'all' && s.collectionId !== selectedCollectionId) return false;
      if (vaultFilter === 'reading' && (!s.readingList || s.read)) return false;
      if (vaultFilter === 'papers' && s.kind !== 'paper') return false;
      if (vaultFilter === 'articles' && s.kind === 'paper') return false;
      if (!q) return true;
      return `${s.title} ${s.summary} ${s.notes} ${s.publisherOrVenue} ${(s.authors || []).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [vault.sources, vaultFilter, selectedCollectionId, vaultSearch]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#050508] text-[#F4F3F8]">
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#07060C] px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-600/15 text-violet-300">
            <BookOpen className="h-4.5 w-4.5" />
          </div>
          <div>
            <h1 className="text-[15px] font-semibold tracking-tight text-white">
              VISION Research Engine
            </h1>
            <p className="text-[11.5px] text-[#8E8A9E]">
              Live web search, regional &amp; world news, academic databases, and evidence-backed synthesis
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOfflineLocked ? (
            <button
              type="button"
              onClick={onOpenAiEngine}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-950/35 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-950/55"
            >
              <Lock className="h-3 w-3" />
              Offline Mode · Library Only
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-950/25 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200">
              <CheckCircle2 className="h-3 w-3" />
              Online Live Sources
            </span>
          )}
          <button
            type="button"
            onClick={onOpenSecrets}
            className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-[#C8C3DA] transition hover:bg-white/[0.08] hover:text-white"
          >
            Search Keys
          </button>
        </div>
      </header>

      {/* Primary Tabs */}
      <nav className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.06] bg-[#06050B] px-4 py-2">
        {(
          [
            { key: 'web', label: 'Web Search', icon: Globe },
            { key: 'news', label: 'Live News', icon: Newspaper },
            { key: 'academic', label: 'Academic Papers', icon: FileText },
            { key: 'agent', label: 'Investigate', icon: Sparkles },
            { key: 'library', label: `Library (${vault.sources.length})`, icon: Bookmark },
          ] as Array<{ key: ResearchTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                active
                  ? 'border border-violet-500/40 bg-violet-600/20 text-white'
                  : 'border border-transparent text-[#9B97AD] hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </nav>

      {/* Toast */}
      {toast && (
        <div className="pointer-events-none fixed bottom-6 right-6 z-50 rounded-xl border border-violet-500/35 bg-[#0E0B1A] px-4 py-2 text-[12px] text-violet-100 shadow-xl">
          {toast}
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-[1140px] space-y-5">
          {isOfflineLocked && tab !== 'library' && tab !== 'agent' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-950/25 px-4 py-3 text-[12.5px] text-amber-100">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0" />
                <span>
                  Offline Lock is active — live web requests are disabled. Open the <strong>Library</strong> tab or <strong>Investigate</strong> to search your saved sources locally.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTab('library')}
                className="rounded-lg border border-amber-400/30 bg-amber-500/15 px-3 py-1 text-[11.5px] font-medium hover:bg-amber-500/25"
              >
                Open Saved Library
              </button>
            </div>
          )}

          {/* TAB 1: LIVE WEB SEARCH */}
          {tab === 'web' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runWebSearch();
                }}
                className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#09080F] p-3"
              >
                <div className="relative min-w-[240px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7E7A90]" />
                  <input
                    value={webQuery}
                    onChange={(e) => setWebQuery(e.target.value)}
                    placeholder="Search the web, documentation, science, current events..."
                    className="w-full rounded-xl border border-white/[0.08] bg-black/50 py-2.5 pl-9 pr-3 text-[13px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                  />
                </div>
                <select
                  value={webCategory}
                  onChange={(e) => setWebCategory(e.target.value as SearchCategory)}
                  className="rounded-xl border border-white/[0.08] bg-[#0E0D15] px-3 py-2.5 text-[12px] text-[#DEDAE8] focus:border-violet-500/60 focus:outline-none"
                >
                  {SEARCH_CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
                <select
                  value={webProvider}
                  onChange={(e) => setWebProvider(e.target.value as SearchProviderId)}
                  className="rounded-xl border border-white/[0.08] bg-[#0E0D15] px-3 py-2.5 text-[12px] text-[#DEDAE8] focus:border-violet-500/60 focus:outline-none"
                >
                  <option value="auto">Auto Provider</option>
                  {status?.providers?.brave && <option value="brave">Brave Search</option>}
                  {status?.providers?.tavily && <option value="tavily">Tavily</option>}
                  {status?.providers?.exa && <option value="exa">Exa</option>}
                  {status?.providers?.serper && <option value="serper">Serper</option>}
                  <option value="public">Public APIs (Zero-Key)</option>
                </select>
                <button
                  type="submit"
                  disabled={webLoading || !webQuery.trim()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-[12.5px] font-medium text-white transition hover:bg-violet-500 disabled:bg-white/[0.06] disabled:text-[#6E6A80]"
                >
                  {webLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  Search
                </button>
              </form>

              {webMeta && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8E8A9E]">
                  <span>
                    Provider: <strong className="text-[#D8D3E6]">{webMeta.providerUsed}</strong>
                    {webMeta.cached ? ' (cached)' : ' (live)'} · Accessed {formatDateShort(webMeta.accessedAt)}
                  </span>
                  <span>Snippets are labeled separately from full retrieved pages.</span>
                </div>
              )}

              {webError && (
                <div className="rounded-xl border border-red-500/25 bg-red-950/25 px-4 py-3 text-[12.5px] text-red-200">
                  {webError}
                </div>
              )}

              {webResults.length > 0 ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {webResults.map((r) => {
                    const cred = credibilityLabel(r.credibility);
                    const saved = savedUrlSet.has(r.url.toLowerCase());
                    return (
                      <article
                        key={r.id}
                        className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#09080F] p-4 transition hover:border-violet-500/35"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className={`rounded-md border px-1.5 py-0.5 font-medium ${cred.tone}`}>
                              {cred.text}
                            </span>
                            <span className="text-[#7E7A90]">{evidenceLabel(r.evidenceTier)}</span>
                            <span className="ml-auto text-[#7E7A90]">{r.domain}</span>
                          </div>
                          <a
                            href={r.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-2 block text-[14px] font-medium leading-snug text-white hover:text-violet-300"
                          >
                            {r.title}
                          </a>
                          {r.snippet && (
                            <p className="mt-1.5 text-[12px] leading-relaxed text-[#ACA7BF]">{r.snippet}</p>
                          )}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px]">
                          <span className="text-[#7E7A90]">{formatDateShort(r.publishedAt)}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openPageReader(r.url)}
                              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                            >
                              <BookOpen className="h-3 w-3" /> Read
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void saveSource({
                                  kind: 'webpage',
                                  title: r.title,
                                  url: r.url,
                                  publisherOrVenue: r.domain,
                                  publishedAt: r.publishedAt,
                                  accessedAt: r.accessedAt,
                                  summary: r.snippet,
                                  credibility: r.credibility,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                            >
                              {saved ? <BookmarkCheck className="h-3 w-3 text-emerald-400" /> : <Bookmark className="h-3 w-3" />}
                              {saved ? 'Saved' : 'Save'}
                            </button>
                            <a
                              href={r.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                            >
                              <ExternalLink className="h-3 w-3" /> Open
                            </a>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                !webLoading && (
                  <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#08070D] p-8 text-center text-[12.5px] text-[#8E8A9E]">
                    Enter a query above to search real online sources. Works immediately with zero-key public APIs (Wikipedia, DuckDuckGo Instant Answers, Hacker News, OpenAlex), and upgrades automatically when Brave, Tavily, or Exa keys are added in Settings → Secrets.
                  </div>
                )
              )}
            </div>
          )}

          {/* TAB 2: LIVE NEWS INTELLIGENCE */}
          {tab === 'news' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {NEWS_CATEGORIES.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => {
                        setNewsCategory(c.key);
                        if (c.key !== 'custom') void loadNews(c.key);
                      }}
                      className={`rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                        newsCategory === c.key
                          ? 'border border-violet-500/40 bg-violet-600/20 text-white'
                          : 'border border-white/[0.07] bg-[#09080F] text-[#9B97AD] hover:text-white'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={newsLoading}
                  onClick={() => void loadNews(newsCategory, customNewsTopic, true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#09080F] px-3 py-1.5 text-[11.5px] text-[#D8D3E6] hover:bg-white/[0.06] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${newsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {newsCategory === 'custom' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadNews('custom', customNewsTopic, true);
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={customNewsTopic}
                    onChange={(e) => setCustomNewsTopic(e.target.value)}
                    placeholder="Enter custom news topic (e.g. ISRO, climate policy, IIT Guwahati)..."
                    className="flex-1 rounded-xl border border-white/[0.1] bg-[#09080F] px-3.5 py-2 text-[12.5px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!customNewsTopic.trim() || newsLoading}
                    className="rounded-xl bg-violet-600 px-4 py-2 text-[12px] font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                  >
                    Fetch Topic
                  </button>
                </form>
              )}

              {newsSourcesChecked.length > 0 && (
                <p className="text-[11px] text-[#8E8A9E]">
                  Sources: {newsSourcesChecked.join(', ')} · Duplicate event coverage is automatically clustered.
                </p>
              )}

              {newsError && (
                <div className="rounded-xl border border-red-500/25 bg-red-950/25 px-4 py-3 text-[12.5px] text-red-200">
                  {newsError}
                </div>
              )}

              {newsLoading ? (
                <div className="flex items-center gap-2 rounded-2xl border border-white/[0.07] bg-[#09080F] p-8 text-[12.5px] text-[#9B97AD]">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-400" /> Loading live news intelligence…
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {newsItems.map((item) => {
                    const expanded = expandedNewsId === item.id;
                    const cred = credibilityLabel(item.credibility);
                    const clsTone =
                      item.classification === 'breaking'
                        ? 'text-red-200 border-red-500/30 bg-red-950/35'
                        : item.classification === 'opinion'
                          ? 'text-amber-200 border-amber-500/30 bg-amber-950/30'
                          : item.classification === 'confirmed'
                            ? 'text-emerald-200 border-emerald-500/30 bg-emerald-950/30'
                            : 'text-sky-200 border-sky-500/30 bg-sky-950/30';

                    return (
                      <article
                        key={item.id}
                        className="rounded-2xl border border-white/[0.08] bg-[#09080F] p-4 transition hover:border-violet-500/30"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className={`rounded-md border px-1.5 py-0.5 font-medium capitalize ${clsTone}`}>
                            {item.classification}
                          </span>
                          <span className={`rounded-md border px-1.5 py-0.5 font-medium ${cred.tone}`}>
                            {cred.text}
                          </span>
                          {item.clusterSize > 1 && (
                            <span className="rounded-md border border-violet-500/30 bg-violet-950/30 px-1.5 py-0.5 text-violet-200">
                              {item.clusterSize} outlets
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedNewsId(expanded ? null : item.id)}
                          className="mt-2 block text-left text-[13.5px] font-medium leading-snug text-white hover:text-violet-300"
                        >
                          {item.title}
                        </button>
                        <p className="mt-1 text-[11px] text-[#8E8A9E]">
                          {item.publisher} · {formatDateShort(item.publishedAt)}
                        </p>
                        {item.summary && (
                          <p className={`mt-2 text-[12px] leading-relaxed text-[#B2ADC4] ${expanded ? '' : 'line-clamp-2'}`}>
                            {item.summary}
                          </p>
                        )}
                        {expanded && item.relatedStories.length > 0 && (
                          <div className="mt-2.5 space-y-1 rounded-lg border border-white/[0.06] bg-black/40 p-2.5">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8E8A9E]">
                              Related Coverage
                            </p>
                            {item.relatedStories.map((rel, i) => (
                              <a
                                key={`${rel.url}-${i}`}
                                href={rel.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block truncate text-[11px] text-violet-300 hover:underline"
                              >
                                {rel.publisher}: {rel.title}
                              </a>
                            ))}
                          </div>
                        )}
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2.5 text-[11px]">
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                          >
                            <ExternalLink className="h-3 w-3" /> Original Article
                          </a>
                          <button
                            type="button"
                            onClick={() => void openPageReader(item.url)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                          >
                            <BookOpen className="h-3 w-3" /> Read
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void saveSource({
                                kind: 'article',
                                title: item.title,
                                url: item.url,
                                publisherOrVenue: item.publisher,
                                publishedAt: item.publishedAt,
                                accessedAt: item.accessedAt,
                                summary: item.summary,
                                credibility: item.credibility,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                          >
                            <Bookmark className="h-3 w-3" /> Save
                          </button>
                          {onSpeakOverview && (
                            <button
                              type="button"
                              onClick={() =>
                                onSpeakOverview(
                                  `${item.publisher} reports: ${item.title}. ${item.summary ? item.summary.slice(0, 180) : ''}`,
                                  item.classification === 'breaking' ? 'calm' : 'neutral',
                                )
                              }
                              className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-violet-300 hover:bg-violet-500/15"
                              title="Read headline aloud"
                            >
                              <Volume2 className="h-3 w-3" /> Listen
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ACADEMIC RESEARCH ENGINE */}
          {tab === 'academic' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAcademicSearch();
                }}
                className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#09080F] p-4"
              >
                <div className="flex flex-wrap gap-2">
                  <div className="relative min-w-[240px] flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7E7A90]" />
                    <input
                      value={acadQuery}
                      onChange={(e) => setAcadQuery(e.target.value)}
                      placeholder="Topic, research question, keywords, or exact DOI (e.g. 10.1038/...)"
                      className="w-full rounded-xl border border-white/[0.08] bg-black/50 py-2.5 pl-9 pr-3 text-[13px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                    />
                  </div>
                  <input
                    value={acadAuthor}
                    onChange={(e) => setAcadAuthor(e.target.value)}
                    placeholder="Author (optional)"
                    className="w-40 rounded-xl border border-white/[0.08] bg-black/50 px-3 py-2.5 text-[12px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                  />
                  <input
                    type="number"
                    value={acadYearFrom}
                    onChange={(e) => setAcadYearFrom(e.target.value)}
                    placeholder="From year"
                    className="w-28 rounded-xl border border-white/[0.08] bg-black/50 px-3 py-2.5 text-[12px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={acadLoading || (!acadQuery.trim() && !acadAuthor.trim())}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-[12.5px] font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                  >
                    {acadLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                    Search Papers
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="text-[#8E8A9E]">Sources:</span>
                  {ACADEMIC_SOURCES.map((s) => {
                    const active = acadSources.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() =>
                          setAcadSources((prev) =>
                            active && prev.length > 1
                              ? prev.filter((x) => x !== s.id)
                              : active
                                ? prev
                                : [...prev, s.id],
                          )
                        }
                        className={`rounded-md border px-2 py-0.5 transition ${
                          active
                            ? 'border-violet-500/40 bg-violet-600/20 text-violet-100'
                            : 'border-white/[0.08] bg-white/[0.02] text-[#8E8A9E]'
                        }`}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                  <select
                    value={acadStudyType}
                    onChange={(e) => setAcadStudyType(e.target.value as PublicationType | 'all')}
                    className="ml-auto rounded-lg border border-white/[0.08] bg-[#0E0D15] px-2.5 py-1 text-[#D8D3E6]"
                  >
                    <option value="all">All Study Types</option>
                    <option value="peer_reviewed">Peer-reviewed</option>
                    <option value="preprint">Preprints</option>
                    <option value="review">Reviews</option>
                    <option value="meta_analysis">Meta-analyses</option>
                  </select>
                  <select
                    value={acadSort}
                    onChange={(e) => setAcadSort(e.target.value as AcademicSort)}
                    className="rounded-lg border border-white/[0.08] bg-[#0E0D15] px-2.5 py-1 text-[#D8D3E6]"
                  >
                    <option value="relevance">Relevance</option>
                    <option value="citations">Most Cited</option>
                    <option value="newest">Newest</option>
                  </select>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#C8C3DA]">
                    <input
                      type="checkbox"
                      checked={acadOpenAccess}
                      onChange={(e) => setAcadOpenAccess(e.target.checked)}
                      className="accent-violet-500"
                    />
                    Open Access only
                  </label>
                </div>
              </form>

              {acadError && (
                <div className="rounded-xl border border-red-500/25 bg-red-950/25 px-4 py-3 text-[12.5px] text-red-200">
                  {acadError}
                </div>
              )}

              {/* Side-by-side paper comparison panel */}
              {comparedPapers.length >= 2 && (
                <section className="rounded-2xl border border-violet-500/30 bg-[#0D0A18] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-[13px] font-semibold text-white">
                      <Scale className="h-4 w-4 text-violet-300" />
                      Paper Comparison ({comparedPapers.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setCompareIds([])}
                      className="text-[11px] text-[#9B97AD] hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    {comparedPapers.map((p) => {
                      const badge = pubBadge(p);
                      return (
                        <div key={p.id} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 text-[11.5px]">
                          <p className="font-medium text-white">{p.title}</p>
                          <p className="mt-1 text-[#9B97AD]">
                            {p.year ?? 'n.d.'} · {p.venue}
                          </p>
                          <p className="mt-1 text-[#C8C3DA]">
                            Status: <strong>{badge.text}</strong>
                          </p>
                          <p className="mt-1 text-[#C8C3DA]">
                            Citations: {p.citationCount ?? 'N/A'} · Open Access: {p.openAccess ? 'Yes' : 'No'}
                          </p>
                          <p className="mt-1.5 line-clamp-4 text-[#A9A4BC]">
                            {p.abstract || 'No public abstract available for comparison.'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <div className="space-y-3">
                {acadPapers.map((paper) => {
                  const badge = pubBadge(paper);
                  const saved = savedUrlSet.has(paper.url.toLowerCase());
                  const inCompare = compareIds.includes(paper.id);
                  return (
                    <article
                      key={paper.id}
                      className="rounded-2xl border border-white/[0.08] bg-[#09080F] p-4 transition hover:border-violet-500/30"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className={`rounded-md border px-2 py-0.5 font-medium ${badge.cls}`}>
                          {badge.text}
                        </span>
                        <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 uppercase text-[#A9A4BC]">
                          {paper.source.replace('_', ' ')}
                        </span>
                        {paper.openAccess && (
                          <span className="rounded-md border border-sky-500/30 bg-sky-950/30 px-2 py-0.5 text-sky-200">
                            Open Access
                          </span>
                        )}
                        {typeof paper.citationCount === 'number' && (
                          <span className="ml-auto font-mono text-[#9B97AD]">
                            {paper.citationCount.toLocaleString()} citations
                          </span>
                        )}
                      </div>

                      <h3 className="mt-2 text-[14.5px] font-medium leading-snug text-white">
                        <a href={paper.url} target="_blank" rel="noopener noreferrer" className="hover:text-violet-300">
                          {paper.title}
                        </a>
                      </h3>
                      <p className="mt-1 text-[11.5px] text-[#9B97AD]">
                        {paper.authors.length ? paper.authors.join(', ') : 'Authors unlisted'} ·{' '}
                        <span className="text-[#C8C3DA]">{paper.venue}</span> · {paper.year ?? 'n.d.'}
                        {paper.doi ? <span className="ml-2 font-mono text-[10.5px] text-[#7E7A90]">DOI: {paper.doi}</span> : null}
                      </p>

                      {paper.abstract ? (
                        <p className="mt-2 line-clamp-3 text-[12px] leading-relaxed text-[#B2ADC4]">
                          {paper.abstract}
                        </p>
                      ) : (
                        <p className="mt-2 text-[11.5px] italic text-[#7E7A90]">
                          Abstract not included in this index record — use &ldquo;Read Paper&rdquo; or open the original source.
                        </p>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => void openPaperReader(paper)}
                          className="inline-flex items-center gap-1 rounded-md bg-violet-600/25 border border-violet-500/35 px-2.5 py-1 font-medium text-violet-100 hover:bg-violet-600/40"
                        >
                          <Sparkles className="h-3 w-3" /> Read Paper
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCompareIds((prev) =>
                              inCompare ? prev.filter((x) => x !== paper.id) : [...prev.slice(-2), paper.id],
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 ${
                            inCompare
                              ? 'border-violet-400/50 bg-violet-500/20 text-violet-100'
                              : 'border-white/[0.1] bg-white/[0.03] text-[#D8D3E6] hover:bg-white/[0.08]'
                          }`}
                        >
                          <Scale className="h-3 w-3" /> {inCompare ? 'Selected' : 'Compare'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void saveSource({
                              kind: 'paper',
                              title: paper.title,
                              url: paper.url,
                              publisherOrVenue: paper.venue,
                              authors: paper.authors,
                              publishedAt: paper.publishedAt || (paper.year ? String(paper.year) : null),
                              accessedAt: paper.accessedAt,
                              summary: paper.abstract?.slice(0, 420) || `${paper.venue} (${paper.year ?? 'n.d.'})`,
                              abstract: paper.abstract,
                              doi: paper.doi,
                              pdfUrl: paper.pdfUrl,
                              citationCount: paper.citationCount,
                              openAccess: paper.openAccess,
                              publicationType: paper.publicationType,
                              credibility: 'primary_academic',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                        >
                          {saved ? <BookmarkCheck className="h-3 w-3 text-emerald-400" /> : <Bookmark className="h-3 w-3" />}
                          {saved ? 'Saved' : 'Save'}
                        </button>
                        <a
                          href={paper.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[#D8D3E6] hover:bg-white/[0.08]"
                        >
                          <ExternalLink className="h-3 w-3" /> Original
                        </a>
                        {paper.pdfUrl && (
                          <a
                            href={paper.pdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-sky-500/25 bg-sky-950/25 px-2 py-1 text-sky-200 hover:bg-sky-950/45"
                          >
                            <Download className="h-3 w-3" /> Open PDF
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
                {acadPapers.length === 0 && !acadLoading && (
                  <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#08070D] p-8 text-center text-[12.5px] text-[#8E8A9E]">
                    Search OpenAlex, Crossref, arXiv, PubMed, and Semantic Scholar by topic, question, author, or exact DOI. Preprints are always clearly distinguished from peer-reviewed papers.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: MULTI-STEP RESEARCH AGENT */}
          {tab === 'agent' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAgent();
                }}
                className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.08] bg-[#09080F] p-3"
              >
                <input
                  value={agentQuestion}
                  onChange={(e) => setAgentQuestion(e.target.value)}
                  placeholder='Ask a complex question (e.g. "Compare transformer vs state space models with peer-reviewed evidence")...'
                  className="min-w-[260px] flex-1 rounded-xl border border-white/[0.08] bg-black/50 px-3.5 py-2.5 text-[13px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={agentLoading || !agentQuestion.trim()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-[12.5px] font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {agentLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  {isOfflineLocked ? 'Search Local Vault' : 'Investigate'}
                </button>
              </form>

              {agentError && (
                <div className="rounded-xl border border-red-500/25 bg-red-950/25 px-4 py-3 text-[12.5px] text-red-200">
                  {agentError}
                </div>
              )}

              {agentReport && (
                <div className="space-y-4 rounded-2xl border border-white/[0.09] bg-[#09080F] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
                        <span className="rounded-md border border-violet-500/35 bg-violet-950/40 px-2 py-0.5 font-medium text-violet-200 uppercase">
                          {agentReport.mode} mode
                        </span>
                        {agentReport.modelUsed && (
                          <span className="font-mono text-[#8E8A9E]">Synthesized via {agentReport.modelUsed}</span>
                        )}
                      </div>
                      <h2 className="mt-2 text-[16px] font-semibold text-white">{agentReport.question}</h2>
                    </div>
                    {onSpeakOverview && (
                      <button
                        type="button"
                        onClick={() => onSpeakOverview(agentReport.spokenOverview, agentReport.voiceMood)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-600/20 px-3 py-1.5 text-[11.5px] font-medium text-violet-100 hover:bg-violet-600/35"
                      >
                        <Volume2 className="h-3.5 w-3.5" /> Speak Overview
                      </button>
                    )}
                  </div>

                  <p className="rounded-xl border border-white/[0.06] bg-black/40 p-3.5 text-[13px] leading-relaxed text-[#E7E3F2]">
                    {agentReport.summary}
                  </p>

                  {/* Pipeline Stages */}
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {agentReport.stages.map((st, i) => (
                      <div key={i} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[11px]">
                        <div className="font-medium text-violet-200">{st.step}</div>
                        <div className="mt-0.5 text-[#8E8A9E]">{st.detail}</div>
                      </div>
                    ))}
                  </div>

                  {/* Structured Evidence Sections */}
                  <div className="space-y-3">
                    {agentReport.sections.map((sec, i) => (
                      <section key={i} className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-[13px] font-semibold text-white">{sec.heading}</h3>
                          <span className="text-[10.5px] text-[#9B97AD]">{evidenceLabel(sec.evidenceTier)}</span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-[#C2BDD4]">
                          {sec.body}
                        </p>
                      </section>
                    ))}
                  </div>

                  {/* Disagreements & Uncertainty */}
                  {(agentReport.disagreements.length > 0 || agentReport.uncertaintyNote) && (
                    <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3.5 text-[12px] text-amber-100">
                      <div className="flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Uncertainty &amp; Evidence Caveats
                      </div>
                      {agentReport.disagreements.map((d, i) => (
                        <p key={i} className="mt-1 text-amber-100/90">• {d}</p>
                      ))}
                      {agentReport.uncertaintyNote && (
                        <p className="mt-1.5 text-[11.5px] text-amber-200/80">{agentReport.uncertaintyNote}</p>
                      )}
                    </div>
                  )}

                  {/* Verified Citations */}
                  {agentReport.citations.length > 0 && (
                    <div className="space-y-2 border-t border-white/[0.07] pt-3.5">
                      <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[#9B97AD]">
                        Sources &amp; Citations ({agentReport.citations.length})
                      </h3>
                      <div className="grid gap-2 md:grid-cols-2">
                        {agentReport.citations.map((c) => {
                          const cred = credibilityLabel(c.credibility);
                          return (
                            <a
                              key={c.url}
                              href={c.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-start gap-2.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5 text-[11.5px] transition hover:border-violet-500/35 hover:bg-white/[0.04]"
                            >
                              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-violet-500/20 font-mono text-[10px] text-violet-200">
                                {c.index}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="line-clamp-1 font-medium text-[#E4E0F0]">{c.title}</div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#8E8A9E]">
                                  <span>{c.source}</span>
                                  <span className={`rounded border px-1 py-0.2 ${cred.tone}`}>{cred.text}</span>
                                  {c.doi && <span className="font-mono">DOI: {c.doi}</span>}
                                </div>
                              </div>
                            </a>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: SAVED LIBRARY, COLLECTIONS, NOTES & CITATIONS */}
          {tab === 'library' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7E7A90]" />
                  <input
                    value={vaultSearch}
                    onChange={(e) => setVaultSearch(e.target.value)}
                    placeholder="Search saved articles, papers, and notes (works offline)..."
                    className="w-full rounded-xl border border-white/[0.08] bg-[#09080F] py-2 pl-9 pr-3 text-[12px] text-white placeholder:text-[#7E7A90] focus:border-violet-500/60 focus:outline-none"
                  />
                </div>
                {(['all', 'reading', 'papers', 'articles', 'history'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setVaultFilter(k)}
                    className={`rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium capitalize transition ${
                      vaultFilter === k
                        ? 'border border-violet-500/40 bg-violet-600/20 text-white'
                        : 'border border-white/[0.08] bg-[#09080F] text-[#9B97AD] hover:text-white'
                    }`}
                  >
                    {k === 'reading' ? 'Reading List' : k}
                  </button>
                ))}
              </div>

              {vaultFilter === 'history' ? (
                <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#09080F] p-4">
                  <h3 className="flex items-center gap-2 text-[13px] font-semibold text-white">
                    <History className="h-4 w-4 text-violet-300" />
                    Recent Search History
                  </h3>
                  {vault.history.length === 0 ? (
                    <p className="text-[12px] text-[#7E7A90]">No searches recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {vault.history.map((h) => (
                        <div key={h.id} className="flex items-center justify-between gap-2 py-2 text-[12px]">
                          <div className="min-w-0">
                            <span className="mr-2 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] uppercase text-[#C8C3DA]">
                              {h.kind}
                            </span>
                            <span className="text-[#E4E0F0]">{h.query}</span>
                          </div>
                          <span className="shrink-0 text-[10.5px] text-[#7E7A90]">
                            {h.resultCount} results · {formatDateShort(h.at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
                  {/* Collections + Citation Export */}
                  <aside className="space-y-3">
                    <section className="rounded-2xl border border-white/[0.08] bg-[#09080F] p-3.5">
                      <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#9B97AD]">
                        <Layers className="h-3.5 w-3.5" /> Collections
                      </h3>
                      <div className="mt-2 space-y-1 text-[12px]">
                        <button
                          type="button"
                          onClick={() => setSelectedCollectionId('all')}
                          className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left ${
                            selectedCollectionId === 'all' ? 'bg-violet-600/20 text-white' : 'text-[#A9A4BC] hover:bg-white/[0.04]'
                          }`}
                        >
                          <span>All Saved</span>
                          <span className="font-mono text-[10px]">{vault.sources.length}</span>
                        </button>
                        {vault.collections.map((c: ResearchCollection) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedCollectionId(c.id)}
                            className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left ${
                              selectedCollectionId === c.id ? 'bg-violet-600/20 text-white' : 'text-[#A9A4BC] hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="truncate">{c.name}</span>
                            <span className="font-mono text-[10px]">
                              {vault.sources.filter((s) => s.collectionId === c.id).length}
                            </span>
                          </button>
                        ))}
                      </div>
                      <div className="mt-2.5 flex gap-1.5">
                        <input
                          value={newColName}
                          onChange={(e) => setNewColName(e.target.value)}
                          placeholder="New collection..."
                          className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/50 px-2 py-1 text-[11.5px] text-white placeholder:text-[#7E7A90]"
                        />
                        <button
                          type="button"
                          onClick={() => void addCollection()}
                          className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-600/25 text-violet-200 hover:bg-violet-600/40"
                          title="Create collection"
                        >
                          <FolderPlus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </section>

                    <section className="rounded-2xl border border-white/[0.08] bg-[#09080F] p-3.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9B97AD]">
                        Citation Export
                      </h3>
                      <select
                        value={citationFormat}
                        onChange={(e) => setCitationFormat(e.target.value as CitationFormat)}
                        className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/50 px-2.5 py-1.5 text-[11.5px] text-[#DEDAE8]"
                      >
                        <option value="apa">APA 7th</option>
                        <option value="mla">MLA 9th</option>
                        <option value="ieee">IEEE</option>
                        <option value="chicago">Chicago</option>
                        <option value="bibtex">BibTeX</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void exportCitations(filteredVaultSources.map((s) => s.id))}
                        className="mt-2 w-full rounded-lg bg-violet-600 py-1.5 text-[11.5px] font-medium text-white hover:bg-violet-500"
                      >
                        Export ({filteredVaultSources.length})
                      </button>
                    </section>
                  </aside>

                  {/* Saved Sources List */}
                  <div className="space-y-3">
                    {filteredVaultSources.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#08070D] p-8 text-center text-[12.5px] text-[#8E8A9E]">
                        No saved sources match this view yet. Save articles or papers from Web Search, Live News, or Academic Papers to build your offline-ready Research Library.
                      </div>
                    ) : (
                      filteredVaultSources.map((s) => (
                        <article key={s.id} className="rounded-2xl border border-white/[0.08] bg-[#09080F] p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#9B97AD]">
                                <span className="rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 uppercase">
                                  {s.kind}
                                </span>
                                <span>{s.publisherOrVenue}</span>
                                {s.doi && <span className="font-mono">DOI: {s.doi}</span>}
                              </div>
                              <a
                                href={s.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1 block text-[13.5px] font-medium text-white hover:text-violet-300"
                              >
                                {s.title}
                              </a>
                            </div>
                            <button
                              type="button"
                              onClick={() => void removeSource(s.id)}
                              className="text-[#7E7A90] hover:text-red-300"
                              title="Delete saved source"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {s.summary && <p className="mt-1.5 text-[12px] text-[#B2ADC4]">{s.summary}</p>}

                          {editingNoteId === s.id ? (
                            <div className="mt-2.5 space-y-1.5">
                              <textarea
                                value={noteDraft}
                                onChange={(e) => setNoteDraft(e.target.value)}
                                rows={3}
                                placeholder="Add research notes..."
                                className="w-full rounded-lg border border-violet-500/40 bg-black/50 p-2 text-[12px] text-white"
                              />
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    void patchSource(s.id, { notes: noteDraft });
                                    setEditingNoteId(null);
                                  }}
                                  className="rounded-md bg-violet-600 px-2.5 py-1 text-[11px] font-medium text-white"
                                >
                                  Save Note
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="rounded-md border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#C8C3DA]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : s.notes ? (
                            <p className="mt-2 rounded-lg border border-white/[0.05] bg-black/40 px-2.5 py-1.5 text-[11.5px] text-[#D8D3E6]">
                              {s.notes}
                            </p>
                          ) : null}

                          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(s.id);
                                setNoteDraft(s.notes || '');
                              }}
                              className="text-violet-300 hover:text-violet-200"
                            >
                              {s.notes ? 'Edit Note' : 'Add Note'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void patchSource(s.id, { read: !s.read })}
                              className="text-[#9B97AD] hover:text-white"
                            >
                              {s.read ? 'Mark Unread' : 'Mark Read'}
                            </button>
                            {vault.collections.length > 0 && (
                              <select
                                value={s.collectionId || ''}
                                onChange={(e) => void patchSource(s.id, { collectionId: e.target.value || null })}
                                className="ml-auto rounded border border-white/[0.08] bg-black/40 px-1.5 py-0.5 text-[10.5px] text-[#C8C3DA]"
                              >
                                <option value="">No collection</option>
                                {vault.collections.map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </select>
                            )}
                          </div>
                        </article>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Webpage Safe Reader Modal */}
      {(pageLoading || pageResult) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#09080F] shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="truncate text-[15px] font-semibold text-white">
                  {pageLoading ? 'Reading source safely…' : pageResult?.title}
                </h2>
                {pageResult && (
                  <p className="mt-0.5 text-[11px] text-[#8E8A9E]">
                    {pageResult.domain} · Accessed {formatDateShort(pageResult.accessedAt)}
                    {pageResult.wordCount > 0 ? ` · ${pageResult.wordCount.toLocaleString()} words` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPageLoading(false);
                  setPageResult(null);
                }}
                className="text-[#8E8A9E] hover:text-white"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 text-[12.5px] leading-relaxed text-[#D8D3E6]">
              {pageLoading ? (
                <div className="flex items-center gap-2 py-8 text-[#9B97AD]">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                  Fetching readable text &amp; running prompt-injection guard…
                </div>
              ) : pageResult?.ok ? (
                <div className="space-y-3">
                  {pageResult.injectionDetected && (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-[11.5px] text-amber-200">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      Instruction-like text detected on this webpage and isolated as untrusted data.
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                    <ShieldCheck className="h-3.5 w-3.5" /> Scripts stripped · Treated strictly as read-only content
                  </div>
                  <p className="whitespace-pre-wrap">{pageResult.content}</p>
                </div>
              ) : (
                <p className="text-red-200">{pageResult?.error || 'Could not extract readable text.'}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Paper Understanding Modal */}
      {(paperReadingLoading || paperReading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[86vh] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#09080F] shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-white">
                  {paperReadingLoading ? 'Analyzing paper…' : paperReading?.paper.title}
                </h2>
                {paperReading && (
                  <p className="mt-0.5 text-[11px] text-[#9B97AD]">
                    {paperReading.paper.venue} ({paperReading.paper.year ?? 'n.d.'}) ·{' '}
                    <strong className={paperReading.paper.peerReviewed ? 'text-emerald-300' : 'text-amber-200'}>
                      {paperReading.paper.peerReviewed ? 'Peer-reviewed' : 'Preprint / Not confirmed peer-reviewed'}
                    </strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPaperReadingLoading(false);
                  setPaperReading(null);
                }}
                className="text-[#8E8A9E] hover:text-white"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-[12.5px] leading-relaxed text-[#D8D3E6]">
              {paperReadingLoading ? (
                <div className="flex items-center gap-2 py-8 text-[#9B97AD]">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                  Extracting research question, methodology, findings, and limitations…
                </div>
              ) : paperReading ? (
                <>
                  <div className="rounded-lg border border-amber-500/25 bg-amber-950/25 px-3 py-2 text-[11.5px] text-amber-100">
                    <strong>Access level: {paperReading.accessLevel.replace('_', ' ')}</strong> — {paperReading.accessNote}
                  </div>
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">Plain-Language Explanation</h3>
                    <p className="mt-1">{paperReading.plainLanguageExplanation}</p>
                  </section>
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">Research Question</h3>
                    <p className="mt-1">{paperReading.researchQuestion}</p>
                  </section>
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">Methodology &amp; Sample</h3>
                    <p className="mt-1">{paperReading.methodology}</p>
                  </section>
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">Key Findings</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {paperReading.keyFindings.map((f, i) => <li key={i}>{f}</li>)}
                    </ul>
                  </section>
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">Limitations &amp; Uncertainty</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {paperReading.limitations.map((l, i) => <li key={i}>{l}</li>)}
                    </ul>
                    <p className="mt-1.5 text-[11.5px] text-[#A9A4BC]">{paperReading.conflictsAndUncertainty}</p>
                  </section>
                  <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3">
                    {onSpeakOverview && (
                      <button
                        type="button"
                        onClick={() => onSpeakOverview(paperReading.spokenOverview, 'teaching')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-violet-500"
                      >
                        <Volume2 className="h-3.5 w-3.5" /> Explain Aloud
                      </button>
                    )}
                    {paperReading.paper.url && (
                      <a
                        href={paperReading.paper.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-[11.5px] text-[#D8D3E6] hover:bg-white/[0.06]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Open Original Paper
                      </a>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Citation Export Modal */}
      {exportedCitations !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-[640px] rounded-2xl border border-white/[0.12] bg-[#09080F] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-white">
                Exported Citations ({citationFormat.toUpperCase()})
              </h2>
              <button type="button" onClick={() => setExportedCitations(null)} className="text-[#8E8A9E] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              readOnly
              value={exportedCitations}
              rows={10}
              className="mt-3 w-full rounded-xl border border-white/[0.1] bg-black/60 p-3 font-mono text-[11.5px] text-[#E4E0F0]"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(exportedCitations);
                  showToast('Citations copied to clipboard.');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500"
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
