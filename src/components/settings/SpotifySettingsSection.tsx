import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Laptop,
  Loader2,
  LogOut,
  Music,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  AlertTriangle,
} from 'lucide-react';
import { optionalAuthHeaders } from '../../lib/firebase';

interface SpotifyStatus {
  ok: boolean;
  configured: boolean;
  connected: boolean;
  needsOAuth: boolean;
  reauthRequired: boolean;
  scopes: string[];
  tokenExpiresAt: string | null;
  connectedAt: string | null;
  redirectUri: string | null;
  redirectUriConfigured: boolean;
  error: string | null;
  account: {
    id: string;
    displayName: string;
    email: string | null;
    product: string | null;
    country: string | null;
    externalUrl: string | null;
  } | null;
  playback: {
    isPlaying: boolean;
    trackName: string;
    artists: string;
    deviceName: string | null;
    volumePct: number | null;
  } | null;
}

interface SpotifyPlaylist {
  id: string;
  name: string;
  uri: string;
  trackCount: number;
  externalUrl: string | null;
}

interface SpotifyDevice {
  id: string | null;
  name: string;
  type: string;
  isActive: boolean;
  volumePct: number | null;
}

export const SpotifySettingsSection: React.FC<{ onOpenSecrets?: () => void }> = ({ onOpenSecrets }) => {
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/spotify/status', { headers });
      const data = (await res.json()) as SpotifyStatus;
      setStatus(data);
      if (data.connected) {
        const [plRes, devRes] = await Promise.all([
          fetch('/api/spotify/playlists?limit=12', { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
          fetch('/api/spotify/devices', { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        setPlaylists(plRes?.playlists ?? []);
        setDevices(devRes?.devices ?? []);
      } else {
        setPlaylists([]);
        setDevices([]);
      }
    } catch {
      setNotice({ ok: false, text: 'Unable to load Spotify connection status.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; provider?: string; message?: string; error?: string } | null;
      if (!data || data.provider !== 'spotify') return;

      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        setConnecting(false);
        setNotice({ ok: true, text: data.message || 'Spotify connected successfully.' });
        void loadStatus();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        setConnecting(false);
        setNotice({ ok: false, text: data.error || 'Spotify authorization failed.' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
  }, [loadStatus]);

  const handleConnect = async () => {
    setConnecting(true);
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/spotify/auth/url', { headers });
      const data = (await res.json()) as { ok?: boolean; authUrl?: string; error?: string };
      if (!res.ok || !data.ok || !data.authUrl) {
        setConnecting(false);
        setNotice({ ok: false, text: data.error || 'Could not start Spotify authorization.' });
        return;
      }

      const popup = window.open(data.authUrl, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        setNotice({ ok: false, text: 'Popup was blocked by your browser. Allow popups for this site and try again.' });
        return;
      }
      popupRef.current = popup;
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          if (pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          popupRef.current = null;
          setConnecting(false);
          void loadStatus();
        }
      }, 600);
    } catch {
      setConnecting(false);
      setNotice({ ok: false, text: 'Failed to reach Spotify authorization endpoint.' });
    }
  };

  const handleDisconnect = async () => {
    setBusyAction('disconnect');
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/spotify/disconnect', { method: 'POST', headers });
      if (!res.ok) throw new Error('Disconnect failed.');
      setNotice({ ok: true, text: 'Spotify disconnected and encrypted tokens deleted.' });
      await loadStatus();
    } catch {
      setNotice({ ok: false, text: 'Could not disconnect Spotify.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePlayback = async (action: 'play' | 'pause' | 'next', contextUri?: string) => {
    setBusyAction(contextUri ?? action);
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/spotify/playback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ action, ...(contextUri ? { contextUri } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setNotice({ ok: false, text: data.error || 'Spotify playback request failed.' });
      } else {
        setNotice({ ok: true, text: `Spotify accepted "${action}" command.` });
        void loadStatus();
      }
    } catch {
      setNotice({ ok: false, text: 'Playback request failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const copyRedirectUri = async () => {
    if (!status?.redirectUri) return;
    try {
      await navigator.clipboard.writeText(status.redirectUri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-white/[0.08] bg-[#0D0C14] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Music className="mt-0.5 h-5 w-5 text-emerald-400" />
            <div>
              <h3 className="text-[15px] font-semibold text-[#F4F3F8]">Spotify Web API</h3>
              <p className="mt-0.5 text-[12.5px] text-[#9893AB]">
                Real OAuth Authorization Code Flow with encrypted per-user tokens, playlist management, and device playback.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 text-[12px] text-[#D8D3E6] hover:bg-white/[0.06]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {status?.connected ? (
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                disabled={busyAction === 'disconnect'}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/30 px-3 text-[12px] text-red-300 hover:bg-red-950/30"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnect()}
                disabled={connecting || !status?.configured}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-[12px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {connecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Music className="h-3.5 w-3.5" />}
                {connecting ? 'Waiting for Spotify…' : status?.reauthRequired ? 'Reconnect Spotify' : 'Connect Spotify'}
              </button>
            )}
          </div>
        </div>

        {/* Status Summary */}
        <div className="grid gap-3 sm:grid-cols-3 text-[12px]">
          <div className="rounded-lg border border-white/[0.06] bg-black/35 p-3">
            <div className="text-[#8B86A0]">Status</div>
            <div className={`mt-1 font-medium ${status?.connected ? 'text-emerald-400' : status?.reauthRequired ? 'text-amber-300' : 'text-[#E4E1EE]'}`}>
              {loading ? 'Checking…' : status?.connected ? 'Connected' : status?.reauthRequired ? 'Reauthorization Required' : status?.configured ? 'Ready to Connect' : 'Credentials Missing'}
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-black/35 p-3">
            <div className="text-[#8B86A0]">Account</div>
            <div className="mt-1 font-medium text-[#E4E1EE] truncate">
              {status?.account ? `${status.account.displayName} (${status.account.product || 'free'})` : 'Not connected'}
            </div>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-black/35 p-3">
            <div className="text-[#8B86A0]">Playback</div>
            <div className="mt-1 font-medium text-[#E4E1EE] truncate">
              {status?.playback ? `${status.playback.isPlaying ? 'Playing' : 'Paused'}: ${status.playback.trackName}` : 'No active track'}
            </div>
          </div>
        </div>

        {!status?.configured && !loading && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-950/20 px-3.5 py-2.5 text-[12px] text-amber-200">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Secrets or server environment variables first.
            </span>
            {onOpenSecrets && (
              <button
                type="button"
                onClick={onOpenSecrets}
                className="rounded-md bg-white/[0.1] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-white/[0.18]"
              >
                Open Secrets
              </button>
            )}
          </div>
        )}

        {status?.redirectUri && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.06] bg-black/40 px-3 py-2 text-[11.5px]">
            <span className="text-[#8B86A0]">Spotify Redirect URI:</span>
            <code className="flex-1 truncate font-mono text-[#D4D4DC]">{status.redirectUri}</code>
            <button
              type="button"
              onClick={() => void copyRedirectUri()}
              className="inline-flex items-center gap-1 rounded border border-white/[0.12] px-2 py-0.5 text-[11px] text-[#E4E1EE] hover:bg-white/[0.06]"
            >
              <Copy className="h-3 w-3" />
              {copiedUri ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}

        {notice && (
          <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${notice.ok ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200' : 'border-amber-500/25 bg-amber-950/20 text-amber-200'}`}>
            {notice.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
            <span>{notice.text}</span>
          </div>
        )}
      </div>

      {status?.connected && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-[13.5px] font-medium text-[#F4F3F8]">Your Playlists</h4>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => void handlePlayback('pause')} className="rounded border border-white/[0.1] p-1.5 text-[#D4D4DC] hover:bg-white/[0.08]" title="Pause">
                  <Pause className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => void handlePlayback('next')} className="rounded border border-white/[0.1] p-1.5 text-[#D4D4DC] hover:bg-white/[0.08]" title="Next track">
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            {playlists.length === 0 ? (
              <p className="text-[12px] text-[#8B86A0]">No playlists found yet.</p>
            ) : (
              <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                {playlists.map((pl) => (
                  <div key={pl.id} className="flex items-center justify-between gap-2 rounded-lg bg-black/35 px-3 py-2 text-[12px]">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#F4F3F8]">{pl.name}</div>
                      <div className="text-[11px] text-[#8B86A0]">{pl.trackCount} tracks</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyAction === pl.uri}
                        onClick={() => void handlePlayback('play', pl.uri)}
                        className="rounded border border-white/[0.12] p-1 text-[#E4E1EE] hover:bg-white/[0.08]"
                        title="Play playlist"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                      {pl.externalUrl && (
                        <a href={pl.externalUrl} target="_blank" rel="noopener noreferrer" className="text-[#8B86A0] hover:text-white">
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-4 space-y-3">
            <h4 className="flex items-center gap-2 text-[13.5px] font-medium text-[#F4F3F8]">
              <Laptop className="h-4 w-4 text-violet-400" />
              Available Spotify Devices
            </h4>
            {devices.length === 0 ? (
              <p className="text-[12px] text-[#8B86A0]">
                No active Spotify devices detected. Open Spotify on your Windows PC or phone to enable remote playback.
              </p>
            ) : (
              <div className="space-y-1.5">
                {devices.map((d, idx) => (
                  <div key={d.id || idx} className="flex items-center justify-between rounded-lg bg-black/35 px-3 py-2 text-[12px]">
                    <div>
                      <div className="font-medium text-[#F4F3F8]">{d.name}</div>
                      <div className="text-[11px] text-[#8B86A0]">{d.type}{d.volumePct !== null ? ` · Vol ${d.volumePct}%` : ''}</div>
                    </div>
                    <span className={`text-[11px] font-medium ${d.isActive ? 'text-emerald-400' : 'text-[#8B86A0]'}`}>
                      {d.isActive ? 'Active' : 'Idle'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
