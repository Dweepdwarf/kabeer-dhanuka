import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  ExternalLink,
  FolderGit2,
  KeyRound,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Volume2,
  FileText,
  Database,
  Laptop,
  Globe,
} from 'lucide-react';
import { optionalAuthHeaders } from '../../lib/firebase';
import { visionOrchestrator } from '../../services/vision/VisionOrchestrator';
import { Phase5ConnectionsPanel } from './Phase5ConnectionsPanel';

interface IntegrationHealthItem {
  id: string;
  name: string;
  category: 'google' | 'communication' | 'media' | 'browser' | 'windows' | 'productivity' | 'ai';
  mode?: 'cloud_google' | 'desktop_supported' | 'cloud_api';
  requiresKey?: boolean;
  desktopAppName?: string;
  desktopUrl?: string;
  state: 'connected' | 'configured_unverified' | 'requires_oauth' | 'offline' | 'not_configured' | 'platform_limited';
  authMethod: string;
  detail: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  latencyMs: number | null;
  permissionTier: 'SAFE' | 'ASK' | 'BLOCKED';
  capabilities: string[];
}

interface HealthResponse {
  ok: boolean;
  checkedAtIso: string;
  killSwitch: { engaged: boolean; reason: string | null };
  summary: {
    total: number;
    connected: number;
    configuredUnverified: number;
    requiresOAuth: number;
    offline: number;
    notConfigured: number;
    platformLimited: number;
    cloudGoogleCount?: number;
    desktopNoKeyCount?: number;
    cloudApiCount?: number;
  };
  items: IntegrationHealthItem[];
}

interface SpotifyStatus {
  configured: boolean;
  connected: boolean;
  needsOAuth: boolean;
  error?: string;
  account: { displayName?: string; product?: string; country?: string } | null;
  playback: {
    isPlaying: boolean;
    trackName: string;
    artists: string;
    deviceName: string | null;
    volumePct: number | null;
    uri: string | null;
  } | null;
}

const CATEGORY_LABELS: Record<IntegrationHealthItem['category'], string> = {
  google: 'Google Ecosystem',
  communication: 'Communication & Messaging',
  media: 'Music & Entertainment',
  browser: 'Browser & Internet',
  windows: 'Windows Applications & Desktop',
  productivity: 'Productivity & Cloud',
  ai: 'AI & API Providers',
};

const STATE_BADGE: Record<IntegrationHealthItem['state'], { label: string; cls: string }> = {
  connected: { label: 'Connected', cls: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10' },
  configured_unverified: { label: 'Saved (Unverified)', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  requires_oauth: { label: 'Needs Sign-In', cls: 'text-amber-300 border-amber-500/30 bg-amber-500/10' },
  offline: { label: 'Offline / Error', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  not_configured: { label: 'Not Configured', cls: 'text-[#8B8B96] border-white/[0.1] bg-white/[0.03]' },
  platform_limited: { label: 'Platform Limited', cls: 'text-orange-300 border-orange-500/30 bg-orange-500/10' },
};

const MODE_BADGE: Record<'cloud_google' | 'desktop_supported' | 'cloud_api', { label: string; cls: string }> = {
  cloud_google: { label: 'Google / Cloud OAuth', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  desktop_supported: { label: 'Desktop · No Key', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  cloud_api: { label: 'Optional Cloud API', cls: 'text-violet-300 border-violet-500/30 bg-violet-500/10' },
};

interface IntegrationsCentrePanelProps {
  onOpenKeyVault: () => void;
  onOpenDatabase?: () => void;
}

type CentreTab = 'health' | 'google-social' | 'spotify' | 'productivity';
type ModeFilter = 'all' | 'cloud_google' | 'desktop_supported' | 'cloud_api';

export const IntegrationsCentrePanel: React.FC<IntegrationsCentrePanelProps> = ({
  onOpenKeyVault,
  onOpenDatabase,
}) => {
  const [tab, setTab] = useState<CentreTab>('health');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<IntegrationHealthItem['category'] | 'all'>('all');
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [stopNotice, setStopNotice] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);

  // Spotify state
  const [spotify, setSpotify] = useState<SpotifyStatus | null>(null);
  const [spotifyBusy, setSpotifyBusy] = useState<string | null>(null);
  const [spotifyNotice, setSpotifyNotice] = useState<string | null>(null);
  const [spQuery, setSpQuery] = useState('');
  const [spTracks, setSpTracks] = useState<Array<{ id: string; name: string; uri: string; artists: string; album: string }>>([]);
  const [spPlaylists, setSpPlaylists] = useState<Array<{ id: string; name: string; uri: string; trackCount: number }>>([]);
  const [spVolume, setSpVolume] = useState(60);

  // GitHub & Notion quick read state
  const [ghRepos, setGhRepos] = useState<Array<{ id: number; name: string; url: string; private: boolean }>>([]);
  const [notionQuery, setNotionQuery] = useState('');
  const [notionPages, setNotionPages] = useState<Array<{ id: string; title: string; object: string; url: string }>>([]);
  const [prodNotice, setProdNotice] = useState<string | null>(null);
  const [prodBusy, setProdBusy] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/health', { headers });
      if (res.ok) {
        const data = (await res.json()) as HealthResponse;
        setHealth(data);
      }
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  const loadSpotify = useCallback(async () => {
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/spotify/status', { headers });
      if (res.ok) {
        const data = (await res.json()) as SpotifyStatus;
        setSpotify(data);
        if (typeof data.playback?.volumePct === 'number') {
          setSpVolume(data.playback.volumePct);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    void loadSpotify();
  }, [loadHealth, loadSpotify]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if ((e.data as { type?: string } | null)?.type === 'spotify_oauth_done') {
        setSpotifyNotice('Spotify account connected.');
        void loadSpotify();
        void loadHealth();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [loadHealth, loadSpotify]);

  const handleEmergencyStop = async () => {
    setStopping(true);
    setStopNotice(null);
    try {
      try {
        visionOrchestrator.stopAll();
      } catch {
        // continue
      }
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/emergency-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ reason: 'User clicked Global Emergency Stop in Integrations Centre.' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        cancelledAiRequests?: number;
        pcAgentHalted?: boolean;
      };
      setStopNotice(
        `Emergency stop engaged. AI queue cancelled: ${json.cancelledAiRequests ?? 0}. PC Agent notified: ${json.pcAgentHalted ? 'yes' : 'not connected'}.`,
      );
      await loadHealth();
    } catch {
      setStopNotice('Failed to reach server emergency stop endpoint.');
    } finally {
      setStopping(false);
    }
  };

  const handleSpotifyConnect = async () => {
    setSpotifyBusy('connect');
    setSpotifyNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/spotify/auth-url', { headers });
      const data = (await res.json()) as { authUrl?: string; redirectUri?: string; error?: string };
      if (!res.ok || !data.authUrl) {
        throw new Error(data.error || 'Could not generate Spotify OAuth URL.');
      }
      setSpotifyNotice(`Redirect URI: ${data.redirectUri ?? 'configured'}. Opening Spotify sign-in…`);
      window.open(data.authUrl, 'vision_spotify_oauth', 'width=540,height=720,noopener');
    } catch (err) {
      setSpotifyNotice(err instanceof Error ? err.message : 'Spotify connect failed.');
    } finally {
      setSpotifyBusy(null);
    }
  };

  const handleSpotifyAction = async (action: 'play' | 'pause' | 'next' | 'previous' | 'volume', payload?: Record<string, unknown>) => {
    setSpotifyBusy(action);
    setSpotifyNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch(`/api/integrations/spotify/player/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload ?? {}),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Spotify ${action} failed.`);
      setSpotifyNotice(`Spotify command "${action}" executed.`);
      await loadSpotify();
    } catch (err) {
      setSpotifyNotice(err instanceof Error ? err.message : 'Spotify command failed.');
    } finally {
      setSpotifyBusy(null);
    }
  };

  const handleSpotifySearch = async () => {
    if (!spQuery.trim()) return;
    setSpotifyBusy('search');
    setSpotifyNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch(`/api/integrations/spotify/search?q=${encodeURIComponent(spQuery.trim())}`, { headers });
      const json = (await res.json().catch(() => ({}))) as {
        tracks?: Array<{ id: string; name: string; uri: string; artists: string; album: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'Search failed.');
      setSpTracks(json.tracks ?? []);
    } catch (err) {
      setSpotifyNotice(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSpotifyBusy(null);
    }
  };

  const handleLoadPlaylists = async () => {
    setSpotifyBusy('playlists');
    setSpotifyNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/spotify/playlists', { headers });
      const json = (await res.json().catch(() => ({}))) as {
        playlists?: Array<{ id: string; name: string; uri: string; trackCount: number }>;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'Failed to load playlists.');
      setSpPlaylists(json.playlists ?? []);
    } catch (err) {
      setSpotifyNotice(err instanceof Error ? err.message : 'Failed to load playlists.');
    } finally {
      setSpotifyBusy(null);
    }
  };

  const handleLoadGitHub = async () => {
    setProdBusy('github');
    setProdNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/github/repos', { headers });
      const json = (await res.json().catch(() => ({}))) as {
        repos?: Array<{ id: number; name: string; url: string; private: boolean }>;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'GitHub lookup failed.');
      setGhRepos(json.repos ?? []);
    } catch (err) {
      setProdNotice(err instanceof Error ? err.message : 'GitHub lookup failed.');
    } finally {
      setProdBusy(null);
    }
  };

  const handleSearchNotion = async () => {
    setProdBusy('notion');
    setProdNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/integrations/notion/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ query: notionQuery.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        results?: Array<{ id: string; title: string; object: string; url: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'Notion search failed.');
      setNotionPages(json.results ?? []);
    } catch (err) {
      setProdNotice(err instanceof Error ? err.message : 'Notion search failed.');
    } finally {
      setProdBusy(null);
    }
  };

  const handleLaunchDesktop = async (item: IntegrationHealthItem) => {
    if (!item.desktopAppName) return;
    setLaunchingId(item.id);
    setLaunchNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/v2/pc/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ actionId: 'window.open_app', inputs: { app: item.desktopAppName } }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (res.ok && json.ok !== false) {
        setLaunchNotice(json.message || `Launched ${item.name} via local Windows PC Agent (no API key needed).`);
      } else {
        setLaunchNotice(json.error || `Start pc_agent/daemon.py on Windows to launch ${item.name} natively.`);
      }
    } catch {
      setLaunchNotice(`PC Agent not reachable right now — start pc_agent/daemon.py on Windows to launch ${item.name}.`);
    } finally {
      setLaunchingId(null);
    }
  };

  const visibleItems = (health?.items ?? []).filter((item) => {
    const modeOk = modeFilter === 'all' || (item.mode ?? 'cloud_api') === modeFilter;
    const catOk = categoryFilter === 'all' || item.category === categoryFilter;
    return modeOk && catOk;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.068] pb-5">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
            Universal Connectivity
          </p>
          <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
            Integrations &amp; Connected Apps
          </h2>
          <p className="mt-1.5 max-w-[66ch] text-[13px] text-[#8B8B96]">
            Google apps use your Google account sign-in. Desktop apps run locally via Windows PC Agent with no API key required. Only optional cloud APIs (like Neon sync or ElevenLabs) ask for credentials.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenDatabase && (
            <button
              type="button"
              onClick={onOpenDatabase}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0B0F] px-3 py-2 text-[12px] font-medium text-[#E4E4EA] hover:border-white/[0.2]"
            >
              <Database className="h-3.5 w-3.5 text-sky-400" />
              Database &amp; Neon
            </button>
          )}
          <button
            type="button"
            disabled={stopping}
            onClick={() => void handleEmergencyStop()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/50 bg-[#DC2626]/15 px-3 py-2 text-[12px] font-medium text-red-200 hover:bg-[#DC2626]/25 disabled:opacity-50"
          >
            {stopping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertOctagon className="h-3.5 w-3.5" />}
            Stop Everything
          </button>
        </div>
      </div>

      {stopNotice && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-4 py-2.5 text-[12px] text-red-200">
          {stopNotice}
        </div>
      )}
      {launchNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-4 py-2.5 text-[12px] text-emerald-200">
          {launchNotice}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/[0.068] pb-3">
        {(
          [
            { id: 'health', label: 'Integration Health' },
            { id: 'google-social', label: 'Google, Instagram & Messaging' },
            { id: 'spotify', label: 'Spotify' },
            { id: 'productivity', label: 'GitHub & Notion' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
              tab === t.id
                ? 'bg-[#DC2626]/20 text-[#F2F2F5] ring-1 ring-[#DC2626]/40'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'health' && (
        <div className="space-y-5">
          {health && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => setModeFilter(modeFilter === 'cloud_google' ? 'all' : 'cloud_google')}
                className={`rounded-xl border p-3.5 text-left transition ${
                  modeFilter === 'cloud_google'
                    ? 'border-sky-400/50 bg-sky-500/10'
                    : 'border-white/[0.068] bg-[#0B0B0F] hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] text-sky-300">
                  <Globe className="h-3.5 w-3.5" /> Google / Cloud OAuth (No Key)
                </div>
                <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#F2F2F5]">
                  {health.summary.cloudGoogleCount ?? health.items.filter((i) => i.mode === 'cloud_google').length}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setModeFilter(modeFilter === 'desktop_supported' ? 'all' : 'desktop_supported')}
                className={`rounded-xl border p-3.5 text-left transition ${
                  modeFilter === 'desktop_supported'
                    ? 'border-emerald-400/50 bg-emerald-500/10'
                    : 'border-white/[0.068] bg-[#0B0B0F] hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] text-emerald-300">
                  <Laptop className="h-3.5 w-3.5" /> Desktop Supported (No Key)
                </div>
                <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#F2F2F5]">
                  {health.summary.desktopNoKeyCount ?? health.items.filter((i) => i.mode === 'desktop_supported').length}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setModeFilter(modeFilter === 'cloud_api' ? 'all' : 'cloud_api')}
                className={`rounded-xl border p-3.5 text-left transition ${
                  modeFilter === 'cloud_api'
                    ? 'border-violet-400/50 bg-violet-500/10'
                    : 'border-white/[0.068] bg-[#0B0B0F] hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] text-violet-300">
                  <KeyRound className="h-3.5 w-3.5" /> Optional Cloud APIs
                </div>
                <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#F2F2F5]">
                  {health.summary.cloudApiCount ?? health.items.filter((i) => i.mode === 'cloud_api').length}
                </div>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${health?.items.length ?? 0})` },
                  { id: 'cloud_google', label: 'Google / Cloud' },
                  { id: 'desktop_supported', label: 'Desktop (No Key)' },
                  { id: 'cloud_api', label: 'Optional Cloud APIs' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setModeFilter(m.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    modeFilter === m.id ? 'bg-[#DC2626]/25 text-[#F2F2F5] ring-1 ring-[#DC2626]/40' : 'text-[#8B8B96] hover:bg-white/[0.04]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
              <span className="mx-1 self-center text-white/[0.1]">|</span>
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`rounded-md px-2 py-1 text-[11px] ${
                  categoryFilter === 'all' ? 'bg-white/[0.1] text-[#F2F2F5]' : 'text-[#8B8B96] hover:bg-white/[0.04]'
                }`}
              >
                All Categories
              </button>
              {(Object.keys(CATEGORY_LABELS) as IntegrationHealthItem['category'][]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`rounded-md px-2 py-1 text-[11px] ${
                    categoryFilter === cat ? 'bg-white/[0.1] text-[#F2F2F5]' : 'text-[#8B8B96] hover:bg-white/[0.04]'
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={loadingHealth}
              onClick={() => void loadHealth()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 py-1 text-[11px] text-[#C4C4CE] hover:bg-white/[0.05] disabled:opacity-50"
            >
              {loadingHealth ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Refresh Probes
            </button>
          </div>

          {loadingHealth && !health ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-10 text-[12px] text-[#8B8B96]">
              <Loader2 className="h-4 w-4 animate-spin" /> Probing real integration statuses…
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {visibleItems.map((item) => {
                const badge = STATE_BADGE[item.state];
                const modeInfo = MODE_BADGE[item.mode ?? 'cloud_api'];
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-2.5 rounded-xl border border-white/[0.07] bg-[#0B0B0F] p-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="text-[13px] font-medium text-[#F2F2F5]">{item.name}</div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${modeInfo.cls}`}>
                            {modeInfo.label}
                          </span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>
                      </div>
                      <div className="text-[11px] text-[#6E6E78]">
                        {CATEGORY_LABELS[item.category]} · {item.authMethod}
                      </div>
                      <p className="text-[12px] text-[#A1A1AA]">{item.detail}</p>
                      {item.lastError && (
                        <p className="text-[11px] text-red-300">{item.lastError}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5 text-[10px] text-[#6E6E78]">
                      <span>{item.capabilities.slice(0, 3).join(' · ')}</span>
                      <div className="flex items-center gap-1.5">
                        {item.id === 'neon_database' && onOpenDatabase && (
                          <button
                            type="button"
                            onClick={onOpenDatabase}
                            className="inline-flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/10 px-2 py-1 text-[10.5px] font-medium text-sky-200 hover:bg-sky-500/20"
                          >
                            <Database className="h-3 w-3" /> Add Neon URL
                          </button>
                        )}
                        {item.desktopAppName && (
                          <button
                            type="button"
                            disabled={launchingId === item.id}
                            onClick={() => void handleLaunchDesktop(item)}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/10 px-2 py-1 text-[10.5px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                          >
                            {launchingId === item.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                            Launch
                          </button>
                        )}
                        {item.desktopUrl && (
                          <a
                            href={item.desktopUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] px-2 py-1 text-[10.5px] text-[#C4C4CE] hover:bg-white/[0.06]"
                          >
                            <ExternalLink className="h-3 w-3" /> Web
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'google-social' && <Phase5ConnectionsPanel />}

      {tab === 'spotify' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Music className="h-5 w-5 text-[#EF4444]" />
                <div>
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">Spotify Web API</h3>
                  <p className="text-[12px] text-[#8B8B96]">
                    {spotify?.connected
                      ? `Connected as ${spotify.account?.displayName ?? 'Spotify user'} (${spotify.account?.product ?? 'free'})`
                      : spotify?.needsOAuth
                        ? 'App keys saved — authorize your Spotify account to control playback and playlists.'
                        : 'Optional cloud API. Spotify Desktop already works with no API key from the Integration Health tab.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!spotify?.configured || spotifyBusy === 'connect'}
                  onClick={() => void handleSpotifyConnect()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#EF4444] disabled:opacity-40"
                >
                  {spotifyBusy === 'connect' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {spotify?.connected ? 'Reconnect Spotify' : 'Connect Spotify'}
                </button>
              </div>
            </div>

            {spotifyNotice && (
              <p className="text-[12px] text-[#D4D4DC]">{spotifyNotice}</p>
            )}
            {spotify?.error && (
              <p className="text-[12px] text-red-300">{spotify.error}</p>
            )}

            {spotify?.playback && (
              <div className="rounded-lg border border-white/[0.06] bg-[#06060A] p-3 text-[12px]">
                <div className="font-medium text-[#F2F2F5]">{spotify.playback.trackName}</div>
                <div className="text-[#8B8B96]">
                  {spotify.playback.artists}
                  {spotify.playback.deviceName ? ` · Device: ${spotify.playback.deviceName}` : ''}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!spotify?.connected || Boolean(spotifyBusy)}
                onClick={() => void handleSpotifyAction('previous')}
                className="rounded-lg border border-white/[0.1] p-2 text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
                aria-label="Previous track"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={!spotify?.connected || Boolean(spotifyBusy)}
                onClick={() => void handleSpotifyAction('play')}
                className="rounded-lg border border-white/[0.1] p-2 text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
                aria-label="Play"
              >
                <Play className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={!spotify?.connected || Boolean(spotifyBusy)}
                onClick={() => void handleSpotifyAction('pause')}
                className="rounded-lg border border-white/[0.1] p-2 text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
                aria-label="Pause"
              >
                <Pause className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={!spotify?.connected || Boolean(spotifyBusy)}
                onClick={() => void handleSpotifyAction('next')}
                className="rounded-lg border border-white/[0.1] p-2 text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
                aria-label="Next track"
              >
                <SkipForward className="h-4 w-4" />
              </button>
              <div className="ml-2 flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-[#8B8B96]" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={spVolume}
                  onChange={(e) => setSpVolume(Number(e.target.value))}
                  onMouseUp={() => void handleSpotifyAction('volume', { volumePct: spVolume })}
                  onTouchEnd={() => void handleSpotifyAction('volume', { volumePct: spVolume })}
                  className="w-28"
                />
                <span className="text-[11px] text-[#8B8B96] tabular-nums">{spVolume}%</span>
              </div>
              <button
                type="button"
                disabled={!spotify?.connected || spotifyBusy === 'playlists'}
                onClick={() => void handleLoadPlaylists()}
                className="ml-auto rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
              >
                Load My Playlists
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={spQuery}
                onChange={(e) => setSpQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSpotifySearch();
                }}
                placeholder="Search songs, artists, or playlists…"
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder-[#52525E] outline-none"
              />
              <button
                type="button"
                disabled={!spotify?.connected || !spQuery.trim() || spotifyBusy === 'search'}
                onClick={() => void handleSpotifySearch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3 py-2 text-[12px] font-medium text-[#050507] disabled:opacity-40"
              >
                <Search className="h-3.5 w-3.5" />
                Search
              </button>
            </div>

            {spTracks.length > 0 && (
              <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06]">
                {spTracks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#F2F2F5]">{t.name}</div>
                      <div className="truncate text-[11px] text-[#8B8B96]">{t.artists} — {t.album}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSpotifyAction('play', { uri: t.uri })}
                      className="rounded-md border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#D4D4DC] hover:bg-white/[0.07]"
                    >
                      Play
                    </button>
                  </div>
                ))}
              </div>
            )}

            {spPlaylists.length > 0 && (
              <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06]">
                {spPlaylists.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                    <div>
                      <span className="font-medium text-[#F2F2F5]">{p.name}</span>
                      <span className="ml-2 text-[11px] text-[#8B8B96]">{p.trackCount} tracks</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSpotifyAction('play', { contextUri: p.uri })}
                      className="rounded-md border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#D4D4DC] hover:bg-white/[0.07]"
                    >
                      Play
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'productivity' && (
        <div className="space-y-4">
          {prodNotice && (
            <div className="rounded-lg border border-red-500/30 bg-red-950/20 px-3 py-2 text-[12px] text-red-200">
              {prodNotice}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
                  <FolderGit2 className="h-4 w-4 text-[#EF4444]" />
                  GitHub Repositories
                </div>
                <button
                  type="button"
                  disabled={prodBusy === 'github'}
                  onClick={() => void handleLoadGitHub()}
                  className="rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
                >
                  {prodBusy === 'github' ? 'Loading…' : 'Load Repos'}
                </button>
              </div>
              {ghRepos.length === 0 ? (
                <p className="text-[12px] text-[#6E6E78]">Optional: set GITHUB_TOKEN on the server to read repos in-app, or launch GitHub on desktop with no key.</p>
              ) : (
                <ul className="space-y-1.5 text-[12px]">
                  {ghRepos.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] px-2.5 py-1.5">
                      <span className="truncate text-[#E4E4EA]">{r.name}</span>
                      <a href={r.url} target="_blank" rel="noreferrer" className="text-[#8B8B96] hover:text-[#F2F2F5]">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4 space-y-3">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
                <FileText className="h-4 w-4 text-[#EF4444]" />
                Notion Pages
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={notionQuery}
                  onChange={(e) => setNotionQuery(e.target.value)}
                  placeholder="Search shared Notion pages…"
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-2.5 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#52525E] outline-none"
                />
                <button
                  type="button"
                  disabled={prodBusy === 'notion'}
                  onClick={() => void handleSearchNotion()}
                  className="rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-[11px] text-[#D4D4DC] hover:bg-white/[0.06] disabled:opacity-40"
                >
                  {prodBusy === 'notion' ? 'Searching…' : 'Search'}
                </button>
              </div>
              {notionPages.length === 0 ? (
                <p className="text-[12px] text-[#6E6E78]">Optional: set NOTION_TOKEN on the server to search shared pages in-app, or launch Notion on desktop with no key.</p>
              ) : (
                <ul className="space-y-1.5 text-[12px]">
                  {notionPages.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] px-2.5 py-1.5">
                      <span className="truncate text-[#E4E4EA]">{p.title}</span>
                      {p.url && (
                        <a href={p.url} target="_blank" rel="noreferrer" className="text-[#8B8B96] hover:text-[#F2F2F5]">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
