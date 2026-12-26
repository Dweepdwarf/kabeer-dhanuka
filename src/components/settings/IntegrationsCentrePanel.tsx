import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Copy,
  Database,
  ExternalLink,
  KeyRound,
  Laptop,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import { optionalAuthHeaders } from '../../lib/firebase';
import { Phase5ConnectionsPanel } from './Phase5ConnectionsPanel';
import { SpotifySettingsSection } from './SpotifySettingsSection';
import { CompanionDevicesPanel } from './CompanionDevicesPanel';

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
  permissionTier: 'SAFE' | 'ASK' | 'BLOCKED';
  capabilities: string[];
}

interface HealthResponse {
  ok: boolean;
  killSwitch: { engaged: boolean; reason: string | null };
  summary: {
    total: number;
    connected: number;
    configuredUnverified: number;
    requiresOAuth: number;
    offline: number;
    notConfigured: number;
    platformLimited: number;
  };
  pcAgent?: {
    online: boolean;
    platform?: string;
    isWindows?: boolean;
    killSwitch?: boolean;
    latencyMs: number | null;
    error: string | null;
  };
  items: IntegrationHealthItem[];
}

interface IntegrationsCentrePanelProps {
  onOpenKeyVault: () => void;
  onOpenDatabase?: () => void;
}

const PC_AGENT_CMD = 'cd pc_agent && python -m venv .venv && .\\.venv\\Scripts\\activate && pip install -r requirements.txt && python tray_and_startup.py';

const STATE_LABEL: Record<IntegrationHealthItem['state'], { text: string; cls: string }> = {
  connected: { text: 'Connected', cls: 'text-emerald-400' },
  configured_unverified: { text: 'Saved', cls: 'text-sky-300' },
  requires_oauth: { text: 'Needs Sign-In', cls: 'text-amber-300' },
  offline: { text: 'Offline', cls: 'text-red-300' },
  not_configured: { text: 'Not Connected', cls: 'text-[#8B86A0]' },
  platform_limited: { text: 'Desktop Only', cls: 'text-orange-300' },
};

const QUICK_LAUNCH_FALLBACKS: Record<string, string> = {
  spotify: 'https://open.spotify.com',
  whatsapp: 'https://web.whatsapp.com',
  telegram: 'https://web.telegram.org',
  discord: 'https://discord.com/app',
  instagram: 'https://www.instagram.com',
  github: 'https://github.com',
  notion: 'https://www.notion.so',
  gmail: 'https://mail.google.com',
  calendar: 'https://calendar.google.com',
  drive: 'https://drive.google.com',
  youtube: 'https://www.youtube.com',
  chrome: 'https://www.google.com',
};

export const IntegrationsCentrePanel: React.FC<IntegrationsCentrePanelProps> = ({
  onOpenKeyVault,
  onOpenDatabase,
}) => {
  const [tab, setTab] = useState<'apps' | 'spotify' | 'devices' | 'google'>('apps');
  const [filter, setFilter] = useState<'all' | 'connected' | 'desktop_supported' | 'cloud_google'>('all');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [pcOnline, setPcOnline] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ ok: boolean; text: string; url?: string; linkLabel?: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await optionalAuthHeaders();
      const hRes = await fetch('/api/integrations/health', { headers }).catch(() => null);
      if (hRes?.ok) {
        const data = (await hRes.json()) as HealthResponse;
        setHealth(data);
        setPcOnline(Boolean(data.pcAgent?.online));
      } else {
        setPcOnline(false);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(PC_AGENT_CMD);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleLaunchApp = async (id: string, appName: string, webUrl?: string) => {
    setBusyId(id);
    setActionNotice(null);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch('/api/v2/pc/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          actionId: 'window.open_app',
          inputs: { app: appName },
          source: 'user',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        backend?: string;
        resultSummary?: string;
      };
      if (res.ok && data.ok && data.backend === 'windows_daemon') {
        setActionNotice({ ok: true, text: data.resultSummary || `Launched ${appName} via Windows PC Agent.` });
        return;
      }
    } catch {
      // Fall through to web link
    } finally {
      setBusyId(null);
    }

    const fallback = webUrl || QUICK_LAUNCH_FALLBACKS[id.toLowerCase()];
    if (fallback) {
      setActionNotice({
        ok: true,
        text: `PC Agent is offline in web mode. Open ${appName} in a browser tab:`,
        url: fallback,
        linkLabel: `Open ${appName}`,
      });
    } else {
      setActionNotice({
        ok: false,
        text: `${appName} requires the local Windows PC Agent running on port 8788.`,
      });
    }
  };

  const handleEmergencyStop = async () => {
    setStopping(true);
    try {
      const headers = await optionalAuthHeaders();
      await fetch('/api/integrations/emergency-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ reason: 'Stopped from Integrations panel.' }),
      });
      setActionNotice({ ok: true, text: 'Emergency stop engaged — automation and pending actions halted.' });
      await loadAll();
    } catch {
      setActionNotice({ ok: false, text: 'Failed to engage emergency stop.' });
    } finally {
      setStopping(false);
    }
  };

  const filteredItems = useMemo(() => {
    const items = health?.items ?? [];
    if (filter === 'all') return items;
    if (filter === 'connected') return items.filter((i) => i.state === 'connected' || i.state === 'configured_unverified');
    return items.filter((i) => i.mode === filter);
  }, [filter, health]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight text-[#F4F3F8]">
            Integrations &amp; App Control
          </h2>
          <p className="mt-1 text-[13px] text-[#9893AB]">
            Connect accounts, pair your Windows PC Agent, and launch apps by command or click.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 text-[12.5px] text-[#E4E1EE] hover:bg-white/[0.06] whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleEmergencyStop()}
            disabled={stopping}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-500/30 px-3.5 text-[12.5px] text-red-300 hover:bg-red-950/30 whitespace-nowrap"
          >
            <AlertOctagon className="h-3.5 w-3.5" />
            Stop All
          </button>
        </div>
      </div>

      {/* Mode Banner: Honest Cloud/Web vs Local Windows PC Agent */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0D0C14] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Laptop className="h-5 w-5 shrink-0 text-[#A78BFA]" />
            <div className="min-w-0">
              <div className="text-[14px] font-medium text-[#F4F3F8]">
                {pcOnline
                  ? 'Windows PC Agent Connected'
                  : 'Web Mode Active — PC Agent Offline'}
              </div>
              <div className="text-[12.5px] text-[#8B86A0]">
                {pcOnline
                  ? 'Native app commands ("open Spotify", "open VS Code") run directly on your PC.'
                  : 'Web apps open in browser tabs. Run the local companion on Windows for native app control.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLaunchApp('test-notepad', 'Notepad')}
            disabled={busyId === 'test-notepad'}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-3.5 text-[12.5px] font-medium text-[#09080E] hover:bg-white disabled:opacity-50 whitespace-nowrap"
          >
            {busyId === 'test-notepad' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Test Open Notepad
          </button>
        </div>

        {!pcOnline && (
          <div className="flex items-start gap-2 rounded-lg border border-white/[0.07] bg-[#07060B] p-3">
            <code className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-[#D4D4DC]">
              {PC_AGENT_CMD}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyCmd()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.12] px-2.5 py-1 text-[11.5px] text-[#E4E1EE] hover:bg-white/[0.06]"
            >
              <Copy className="h-3 w-3" />
              {copiedCmd ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
      </div>

      {/* Action Feedback */}
      {actionNotice && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[13px] ${
            actionNotice.ok
              ? 'border-white/[0.1] bg-[#0F0E16] text-[#E4E1EE]'
              : 'border-amber-500/25 bg-amber-950/20 text-amber-200'
          }`}
        >
          <span>{actionNotice.text}</span>
          {actionNotice.url && (
            <a
              href={actionNotice.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-3 py-1.5 text-[12px] font-medium text-[#09080E] hover:bg-white whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {actionNotice.linkLabel || 'Open'}
            </a>
          )}
        </div>
      )}

      {/* Primary View Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-white/[0.04] p-1">
          <button
            type="button"
            onClick={() => setTab('apps')}
            className={`rounded-md px-3.5 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === 'apps' ? 'bg-[#181622] text-white' : 'text-[#8B86A0] hover:text-white'
            }`}
          >
            App Directory
          </button>
          <button
            type="button"
            onClick={() => setTab('spotify')}
            className={`rounded-md px-3.5 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === 'spotify' ? 'bg-[#181622] text-white' : 'text-[#8B86A0] hover:text-white'
            }`}
          >
            Spotify
          </button>
          <button
            type="button"
            onClick={() => setTab('devices')}
            className={`rounded-md px-3.5 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === 'devices' ? 'bg-[#181622] text-white' : 'text-[#8B86A0] hover:text-white'
            }`}
          >
            Windows &amp; Custom APIs
          </button>
          <button
            type="button"
            onClick={() => setTab('google')}
            className={`rounded-md px-3.5 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === 'google' ? 'bg-[#181622] text-white' : 'text-[#8B86A0] hover:text-white'
            }`}
          >
            Google &amp; Social OAuth
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenKeyVault}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 text-[12px] text-[#C8C3D9] hover:text-white whitespace-nowrap"
          >
            <KeyRound className="h-3.5 w-3.5" />
            API Keys
          </button>
          {onOpenDatabase && (
            <button
              type="button"
              onClick={onOpenDatabase}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 text-[12px] text-[#C8C3D9] hover:text-white whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5" />
              Database
            </button>
          )}
        </div>
      </div>

      {tab === 'google' ? (
        <Phase5ConnectionsPanel />
      ) : tab === 'spotify' ? (
        <SpotifySettingsSection onOpenSecrets={onOpenKeyVault} />
      ) : tab === 'devices' ? (
        <CompanionDevicesPanel />
      ) : (
        <>
          {/* Filter Controls */}
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            {[
              { id: 'all' as const, label: 'All Apps' },
              { id: 'connected' as const, label: 'Connected' },
              { id: 'desktop_supported' as const, label: 'Desktop Apps' },
              { id: 'cloud_google' as const, label: 'Google Cloud' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                  filter === f.id
                    ? 'bg-white/[0.1] text-white'
                    : 'text-[#8B86A0] hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Clean App Cards Grid */}
          {loading ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-32 animate-pulse rounded-xl border border-white/[0.06] bg-[#0C0B12]" />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-8 text-center text-[13px] text-[#8B86A0]">
              No apps match this filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {filteredItems.map((item) => {
                const st = STATE_LABEL[item.state];
                const webFallback = item.desktopUrl || QUICK_LAUNCH_FALLBACKS[item.id.toLowerCase()];
                const canLaunch = Boolean(item.desktopAppName || webFallback);
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#0C0B12] p-4 transition-colors hover:border-white/[0.16]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[14.5px] font-medium text-[#F4F3F8] truncate">
                          {item.name}
                        </h3>
                        <span className={`shrink-0 text-[11.5px] font-medium ${st.cls}`}>
                          {st.text}
                        </span>
                      </div>
                      <div className="mt-1 text-[11.5px] text-[#7D7794]">
                        {item.authMethod} · {item.permissionTier}
                      </div>
                      <p className="mt-2 line-clamp-2 text-[12.5px] leading-relaxed text-[#9893AB]">
                        {item.detail}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                      {canLaunch ? (
                        <button
                          type="button"
                          onClick={() => void handleLaunchApp(item.id, item.desktopAppName || item.name, webFallback)}
                          disabled={busyId === item.id}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-[12px] font-medium text-[#F4F3F8] hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
                        >
                          {busyId === item.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                          Launch
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={item.mode === 'cloud_google' ? () => setTab('google') : onOpenKeyVault}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3 text-[12px] font-medium text-[#F4F3F8] hover:bg-white/[0.06] whitespace-nowrap"
                        >
                          {item.state === 'connected' ? 'Manage' : 'Connect'}
                        </button>
                      )}
                      {webFallback && (
                        <a
                          href={webFallback}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11.5px] text-[#8B86A0] hover:text-white whitespace-nowrap"
                        >
                          Web
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
