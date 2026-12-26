import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  fetchCredentialsOverview,
  fetchDatabaseStatus,
  removeNeonCredentials,
  removeProviderApiKey,
  saveNeonCredentials,
  saveProviderApiKey,
  testNeonConnection,
  testProviderConnection,
  type CredentialsOverview,
  type DatabaseStatusResponse,
} from '../../services/aiClient';
import { optionalAuthHeaders } from '../../lib/firebase';
import type { CredentialProviderId, CredentialStatusSummary } from '../../services/credentialVaultContract';
import type {
  FreeSearchAuthScheme,
  FreeSearchConnectionState,
  FreeSearchPublicStatus,
  ProviderHealthSnapshot,
} from '../../services/research/researchTypes';

interface SecretsSettingsViewProps {
  onCredentialsChanged?: () => void;
  onSaveStateChange?: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
}

interface SecretRowConfig {
  id: CredentialProviderId;
  label: string;
  envVar: string;
  placeholder: string;
  purpose: string;
  requiredLabel: 'Required' | 'Voice' | 'Desktop';
  isSecret: boolean;
  supportsTest: boolean;
}

const REQUIRED_GROUPS: Array<{
  title: string;
  description: string;
  rows: SecretRowConfig[];
}> = [
  {
    title: 'AI Brain',
    description: 'Connect at least one AI provider for chat, reasoning, and emotion-aware replies. Search stays completely independent of your AI provider.',
    rows: [
      {
        id: 'nvidia',
        label: 'NVIDIA Direct API Key',
        envVar: 'NVIDIA_API_KEY',
        placeholder: 'nvapi-...',
        purpose: 'Primary model endpoint for fast reasoning and vision-capable replies.',
        requiredLabel: 'Required',
        isSecret: true,
        supportsTest: true,
      },
      {
        id: 'openrouter',
        label: 'OpenRouter API Key',
        envVar: 'OPENROUTER_API_KEY',
        placeholder: 'sk-or-v1-...',
        purpose: 'Backup AI routing and full model catalog access.',
        requiredLabel: 'Required',
        isSecret: true,
        supportsTest: true,
      },
    ],
  },
  {
    title: 'Voice',
    description: 'Used exclusively when generating spoken replies via ElevenLabs.',
    rows: [
      {
        id: 'elevenlabs',
        label: 'ElevenLabs API Key',
        envVar: 'ELEVENLABS_API_KEY',
        placeholder: 'sk_...',
        purpose: 'Text-to-speech synthesis for spoken VISION responses.',
        requiredLabel: 'Voice',
        isSecret: true,
        supportsTest: true,
      },
    ],
  },
  {
    title: 'Windows Desktop Agent',
    description: 'Only needed to pair this app with your local Windows pc_agent/daemon.py process.',
    rows: [
      {
        id: 'pc_agent_url',
        label: 'PC Agent URL',
        envVar: 'JARVIS_PC_AGENT_URL',
        placeholder: 'http://127.0.0.1:8788',
        purpose: 'Endpoint for app launching and native system telemetry.',
        requiredLabel: 'Desktop',
        isSecret: false,
        supportsTest: true,
      },
      {
        id: 'pc_agent_token',
        label: 'PC Agent Bearer Token',
        envVar: 'JARVIS_PC_AGENT_TOKEN',
        placeholder: 'Shared daemon secret',
        purpose: 'Authenticates requests between VISION and your Windows PC Agent.',
        requiredLabel: 'Desktop',
        isSecret: true,
        supportsTest: true,
      },
    ],
  },
  {
    title: 'Spotify Web API',
    description: 'Configure your Spotify Developer app credentials strictly on the server, then connect your account in Settings → Integrations → Spotify.',
    rows: [
      {
        id: 'spotify_client_id',
        label: 'Spotify Client ID',
        envVar: 'SPOTIFY_CLIENT_ID',
        placeholder: '32-char client id',
        purpose: 'Identifies your Spotify Developer app during OAuth Authorization Code Flow.',
        requiredLabel: 'Required',
        isSecret: false,
        supportsTest: false,
      },
      {
        id: 'spotify_client_secret',
        label: 'Spotify Client Secret',
        envVar: 'SPOTIFY_CLIENT_SECRET',
        placeholder: '32-char client secret',
        purpose: 'Server-side secret for exchanging authorization codes and refreshing tokens.',
        requiredLabel: 'Required',
        isSecret: true,
        supportsTest: false,
      },
    ],
  },
];

interface RowFeedback {
  ok: boolean;
  text: string;
}

export const SecretsSettingsView: React.FC<SecretsSettingsViewProps> = ({
  onCredentialsChanged,
  onSaveStateChange,
}) => {
  const [overview, setOverview] = useState<CredentialsOverview | null>(null);
  const [dbStatus, setDbStatus] = useState<DatabaseStatusResponse | null>(null);
  const [searchHealth, setSearchHealth] = useState<ProviderHealthSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<Record<string, RowFeedback | null>>({});

  const [fsConfig, setFsConfig] = useState<FreeSearchPublicStatus | null>(null);
  const [fsServiceUrl, setFsServiceUrl] = useState('');
  const [fsApiKey, setFsApiKey] = useState('');
  const [fsShowKey, setFsShowKey] = useState(false);
  const [fsAuthScheme, setFsAuthScheme] = useState<FreeSearchAuthScheme>('x-api-key');
  const [fsCustomHeader, setFsCustomHeader] = useState('');
  const [fsConfirmRemove, setFsConfirmRemove] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const [creds, db, fsRes, sHealth] = await Promise.all([
        fetchCredentialsOverview(),
        fetchDatabaseStatus().catch(() => null),
        fetch('/api/v2/research/freesearch/config', { headers: authHeaders })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch('/api/v2/research/health', { headers: authHeaders })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      setOverview(creds);
      if (db) setDbStatus(db);
      if (fsRes?.ok && fsRes.freeSearch) {
        const st = fsRes.freeSearch as FreeSearchPublicStatus;
        setFsConfig(st);
        setFsAuthScheme(st.authScheme || 'x-api-key');
        setFsCustomHeader(st.authScheme === 'custom' ? st.customHeaderName || '' : '');
      }
      if (sHealth?.ok) {
        setSearchHealth(sHealth as ProviderHealthSnapshot);
      }
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        global: {
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to load vault status.',
        },
      }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const setRowBusy = (key: string, val: boolean) =>
    setBusy((prev) => ({ ...prev, [key]: val }));

  const formatConnectionState = (state: FreeSearchConnectionState | undefined) => {
    switch (state) {
      case 'connected':
        return { label: 'Connected', color: 'text-emerald-300' };
      case 'invalid_api_key':
        return { label: 'Invalid API Key', color: 'text-red-300' };
      case 'invalid_url':
        return { label: 'Invalid URL', color: 'text-red-300' };
      case 'timeout':
        return { label: 'Timeout', color: 'text-amber-300' };
      case 'service_unavailable':
        return { label: 'Service Unavailable', color: 'text-amber-300' };
      default:
        return { label: 'Not Configured', color: 'text-[#8E8A9E]' };
    }
  };

  const handleSaveFreeSearch = async (keyOnly = false) => {
    setRowBusy(keyOnly ? 'fs_update_key' : 'fs_save', true);
    setFeedback((prev) => ({ ...prev, search: null }));
    onSaveStateChange?.('saving');
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const payload: Record<string, unknown> = keyOnly
        ? {
            apiKey: fsApiKey.trim(),
            authScheme: fsAuthScheme,
            ...(fsAuthScheme === 'custom' ? { customHeaderName: fsCustomHeader.trim() } : {}),
          }
        : {
            ...(fsServiceUrl.trim() ? { serviceUrl: fsServiceUrl.trim() } : {}),
            ...(fsApiKey.trim() ? { apiKey: fsApiKey.trim() } : {}),
            authScheme: fsAuthScheme,
            ...(fsAuthScheme === 'custom' ? { customHeaderName: fsCustomHeader.trim() } : {}),
          };

      const res = await fetch('/api/v2/research/freesearch/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not save FreeSearch configuration.');
      }
      setFsConfig(data.freeSearch as FreeSearchPublicStatus);
      setFsServiceUrl('');
      setFsApiKey('');
      setFsShowKey(false);
      setFsConfirmRemove(false);
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: true,
          text: data.message || 'FreeSearch configuration saved securely on the server.',
        },
      }));
      onCredentialsChanged?.();
      onSaveStateChange?.('saved');
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to save FreeSearch configuration.',
        },
      }));
      onSaveStateChange?.('error');
    } finally {
      setRowBusy(keyOnly ? 'fs_update_key' : 'fs_save', false);
    }
  };

  const handleTestFreeSearch = async () => {
    setRowBusy('fs_test', true);
    setFeedback((prev) => ({ ...prev, search: null }));
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/v2/research/freesearch/test', {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (data?.status) {
        setFsConfig(data.status as FreeSearchPublicStatus);
      }
      if (!res.ok && !data?.connectionState) {
        throw new Error(data?.error || 'Connection test failed.');
      }
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: Boolean(data?.ok),
          text: data?.message || data?.error || 'Connection test completed.',
        },
      }));
      const healthRes = await fetch('/api/v2/research/health', { headers: authHeaders })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (healthRes?.ok) {
        setSearchHealth(healthRes as ProviderHealthSnapshot);
      }
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to test FreeSearch connection.',
        },
      }));
    } finally {
      setRowBusy('fs_test', false);
    }
  };

  const handleRemoveFreeSearch = async () => {
    setRowBusy('fs_remove', true);
    setFeedback((prev) => ({ ...prev, search: null }));
    onSaveStateChange?.('saving');
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/v2/research/freesearch/config', {
        method: 'DELETE',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not remove saved FreeSearch credentials.');
      }
      const nextStatus = data.freeSearch as FreeSearchPublicStatus;
      setFsConfig(nextStatus);
      setFsServiceUrl('');
      setFsApiKey('');
      setFsAuthScheme(nextStatus.authScheme || 'x-api-key');
      setFsCustomHeader(nextStatus.authScheme === 'custom' ? nextStatus.customHeaderName || '' : '');
      setFsConfirmRemove(false);
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: true,
          text: data.message || 'Saved FreeSearch credentials removed.',
        },
      }));
      onCredentialsChanged?.();
      onSaveStateChange?.('saved');
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to remove credentials.',
        },
      }));
      onSaveStateChange?.('error');
    } finally {
      setRowBusy('fs_remove', false);
    }
  };

  const handleRefreshSearchHealth = async () => {
    setRowBusy('refresh_search', true);
    setFeedback((prev) => ({ ...prev, search: null }));
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/v2/research/health', { headers: authHeaders });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not check FreeSearch API health.');
      }
      const snap = data as ProviderHealthSnapshot;
      setSearchHealth(snap);
      if (snap.freeSearch) {
        setFsConfig(snap.freeSearch);
      }
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: snap.freeSearch.reachable,
          text: snap.freeSearch.message,
        },
      }));
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to probe search health.',
        },
      }));
    } finally {
      setRowBusy('refresh_search', false);
    }
  };

  const handleSaveProvider = async (row: SecretRowConfig) => {
    const val = (inputs[row.id] ?? '').trim();
    if (!val) return;
    setRowBusy(`save_${row.id}`, true);
    setFeedback((prev) => ({ ...prev, [row.id]: null }));
    onSaveStateChange?.('saving');
    try {
      await saveProviderApiKey(row.id, val, { skipTest: !row.supportsTest });
      setInputs((prev) => ({ ...prev, [row.id]: '' }));
      setVisible((prev) => ({ ...prev, [row.id]: false }));
      setFeedback((prev) => ({
        ...prev,
        [row.id]: {
          ok: true,
          text: `${row.label} ${row.supportsTest ? 'verified and ' : ''}saved to the encrypted server vault.`,
        },
      }));
      await loadAll();
      onCredentialsChanged?.();
      onSaveStateChange?.('saved');
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [row.id]: {
          ok: false,
          text: err instanceof Error ? err.message : `Failed to save ${row.label}.`,
        },
      }));
      onSaveStateChange?.('error');
    } finally {
      setRowBusy(`save_${row.id}`, false);
    }
  };

  const handleTestProvider = async (row: SecretRowConfig) => {
    const draft = (inputs[row.id] ?? '').trim() || undefined;
    setRowBusy(`test_${row.id}`, true);
    setFeedback((prev) => ({ ...prev, [row.id]: null }));
    try {
      const res = await testProviderConnection(row.id, draft);
      const infoObj =
        res.info && typeof res.info === 'object'
          ? (res.info as Record<string, unknown>)
          : null;
      const msg =
        typeof res.message === 'string'
          ? res.message
          : typeof infoObj?.message === 'string'
            ? infoObj.message
            : 'Connection verified.';
      setFeedback((prev) => ({ ...prev, [row.id]: { ok: true, text: msg } }));
      await loadAll();
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [row.id]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Connection test failed.',
        },
      }));
    } finally {
      setRowBusy(`test_${row.id}`, false);
    }
  };

  const handleRemoveProvider = async (row: SecretRowConfig) => {
    setRowBusy(`del_${row.id}`, true);
    setFeedback((prev) => ({ ...prev, [row.id]: null }));
    onSaveStateChange?.('saving');
    try {
      await removeProviderApiKey(row.id);
      setFeedback((prev) => ({
        ...prev,
        [row.id]: {
          ok: true,
          text: `Removed saved ${row.label} from the vault.`,
        },
      }));
      await loadAll();
      onCredentialsChanged?.();
      onSaveStateChange?.('saved');
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [row.id]: {
          ok: false,
          text: err instanceof Error ? err.message : `Failed to remove ${row.label}.`,
        },
      }));
      onSaveStateChange?.('error');
    } finally {
      setRowBusy(`del_${row.id}`, false);
    }
  };

  const handleSaveNeon = async () => {
    const val = (inputs.neon ?? '').trim();
    if (!val) return;
    setRowBusy('save_neon', true);
    setFeedback((prev) => ({ ...prev, neon: null }));
    onSaveStateChange?.('saving');
    try {
      await saveNeonCredentials(val);
      setInputs((prev) => ({ ...prev, neon: '' }));
      setVisible((prev) => ({ ...prev, neon: false }));
      setFeedback((prev) => ({
        ...prev,
        neon: { ok: true, text: 'Neon PostgreSQL URL verified, encrypted, and connected.' },
      }));
      await loadAll();
      onCredentialsChanged?.();
      onSaveStateChange?.('saved');
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        neon: {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to connect Neon URL.',
        },
      }));
      onSaveStateChange?.('error');
    } finally {
      setRowBusy('save_neon', false);
    }
  };

  const handleTestNeon = async () => {
    const draft = (inputs.neon ?? '').trim() || undefined;
    setRowBusy('test_neon', true);
    setFeedback((prev) => ({ ...prev, neon: null }));
    try {
      const res = await testNeonConnection(draft);
      setFeedback((prev) => ({
        ...prev,
        neon: {
          ok: Boolean(res.neon?.connected),
          text: res.neon?.connected
            ? `Neon connected (${res.neon.latencyMs ?? '?'} ms).`
            : res.neon?.error || 'Neon connection check failed.',
        },
      }));
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        neon: {
          ok: false,
          text: err instanceof Error ? err.message : 'Neon test failed.',
        },
      }));
    } finally {
      setRowBusy('test_neon', false);
    }
  };

  const handleRemoveNeon = async () => {
    setRowBusy('del_neon', true);
    setFeedback((prev) => ({ ...prev, neon: null }));
    onSaveStateChange?.('saving');
    try {
      await removeNeonCredentials();
      setFeedback((prev) => ({
        ...prev,
        neon: { ok: true, text: 'Removed saved Neon URL. Local SQLite remains active.' },
      }));
      await loadAll();
      onCredentialsChanged?.();
      onSaveStateChange?.('saved');
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        neon: {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to remove Neon URL.',
        },
      }));
      onSaveStateChange?.('error');
    } finally {
      setRowBusy('del_neon', false);
    }
  };

  const getStatus = (id: CredentialProviderId): CredentialStatusSummary | undefined =>
    (overview?.providers as Partial<Record<CredentialProviderId, CredentialStatusSummary>> | undefined)?.[id];

  const neonStatus = dbStatus?.neon;
  const neonConfigured = Boolean(neonStatus?.connected || neonStatus?.source === 'vault' || neonStatus?.source === 'env');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-[#F4F3F8]">
            <KeyRound className="h-4 w-4 text-violet-400" />
            Secrets &amp; Search Infrastructure
          </h2>
          <p className="mt-1 max-w-[64ch] text-[12.5px] leading-relaxed text-[#9B97AD]">
            AI and voice keys are encrypted server-side with {overview?.storage.encryption ?? 'AES-256-GCM'}.
            Web, news, academic, and product discovery run on 100% free open infrastructure with zero paid search APIs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0A12] px-3 text-[11.5px] text-[#D8D3E6] transition hover:border-white/[0.2] hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {feedback.global && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-950/25 px-3.5 py-2.5 text-[12px] text-red-200">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{feedback.global.text}</span>
        </div>
      )}

      {loading && !overview ? (
        <div className="flex items-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-8 text-[12.5px] text-[#9B97AD]">
          <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
          Loading encrypted vault &amp; search status…
        </div>
      ) : (
        <div className="space-y-5">
          {/* FreeSearch API Configuration (Encrypted Server Vault) */}
          {(() => {
            const activeFs = fsConfig ?? searchHealth?.freeSearch ?? null;
            const connBadge = formatConnectionState(activeFs?.connectionState);
            const hasSavedVault = activeFs?.source === 'vault';
            const canSaveFull =
              Boolean(fsServiceUrl.trim()) ||
              Boolean(fsApiKey.trim()) ||
              (activeFs?.hasServiceUrl && fsAuthScheme !== activeFs?.authScheme) ||
              (fsAuthScheme === 'custom' && Boolean(fsCustomHeader.trim()));
            return (
              <section className="overflow-hidden rounded-2xl border border-violet-500/25 bg-[#09080F]">
                <div className="border-b border-white/[0.06] px-5 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F4F3F8]">
                      <Globe className="h-4 w-4 text-violet-400" />
                      FreeSearch API Configuration
                    </h3>
                    <span className="text-[11px] font-medium text-emerald-400">
                      Encrypted server-side ({overview?.storage.encryption ?? 'AES-256-GCM'})
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
                    Configure your private hosted FreeSearch API directly on the server. API keys and service URLs are masked, encrypted at rest, and never stored in the browser. Free open academic &amp; encyclopedic APIs remain active as fallback.
                  </p>
                </div>

                <div className="space-y-4 px-5 py-4">
                  {/* Live Connection Status */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/35 px-4 py-3">
                    <div className="space-y-0.5 text-[12px]">
                      <div className="flex flex-wrap items-center gap-2 text-[#F4F3F8]">
                        <span>Connection Status:</span>
                        <strong className={connBadge.color}>
                          {connBadge.label}
                          {activeFs?.connectionState === 'connected' && typeof activeFs.latencyMs === 'number'
                            ? ` (${activeFs.latencyMs} ms)`
                            : ''}
                        </strong>
                        {activeFs?.source && activeFs.source !== 'none' && (
                          <span className="text-[10.5px] text-[#7E7A90]">
                            ({activeFs.source === 'vault' ? 'saved in vault' : 'server env'})
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#8E8A9E]">
                        {activeFs?.lastErrorMessage ||
                          (activeFs?.configured
                            ? `Ready using ${activeFs.authScheme === 'bearer' ? 'Bearer Token' : activeFs.authScheme === 'custom' ? `Custom Header (${activeFs.customHeaderName || 'header'})` : 'X-API-Key'}.`
                            : 'Enter your HTTPS Render service URL and API key below.')}
                        {typeof activeFs?.engineCount === 'number'
                          ? ` · ${activeFs.engineCount} engine(s)`
                          : ''}
                        {activeFs?.lastVerifiedAt
                          ? ` · Tested ${new Date(activeFs.lastVerifiedAt).toLocaleTimeString()}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busy.refresh_search)}
                      onClick={() => void handleRefreshSearchHealth()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-[11.5px] text-[#D8D3E6] transition hover:bg-white/[0.1] disabled:opacity-50"
                    >
                      {busy.refresh_search ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      Refresh Status
                    </button>
                  </div>

                  {/* Credential Form */}
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="freesearch-service-url" className="text-[12px] font-medium text-[#E4E0F0]">
                          Service URL
                        </label>
                        {activeFs?.hasServiceUrl && (
                          <span className="font-mono text-[10.5px] text-emerald-400">
                            Saved: {activeFs.maskedUrl || 'https://••••'}
                          </span>
                        )}
                      </div>
                      <input
                        id="freesearch-service-url"
                        type="url"
                        value={fsServiceUrl}
                        onChange={(e) => setFsServiceUrl(e.target.value)}
                        placeholder={
                          activeFs?.hasServiceUrl
                            ? 'Enter new HTTPS URL to replace saved deployment URL…'
                            : 'https://your-freesearch-service.onrender.com'
                        }
                        autoComplete="off"
                        className="w-full rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 text-[12px] font-mono text-white placeholder:font-sans placeholder:text-white/25 focus:border-violet-500/60 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="freesearch-api-key" className="text-[12px] font-medium text-[#E4E0F0]">
                          API Key
                        </label>
                        {activeFs?.hasApiKey && (
                          <span className="font-mono text-[10.5px] text-emerald-400">
                            Saved: {activeFs.maskedKey || '••••••••'}
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          id="freesearch-api-key"
                          type={fsShowKey ? 'text' : 'password'}
                          value={fsApiKey}
                          onChange={(e) => setFsApiKey(e.target.value)}
                          placeholder={
                            activeFs?.hasApiKey
                              ? 'Enter a new API key to replace the saved key…'
                              : 'Enter your FreeSearch API key'
                          }
                          autoComplete="off"
                          className="w-full rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 pr-9 text-[12px] font-mono text-white placeholder:font-sans placeholder:text-white/25 focus:border-violet-500/60 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setFsShowKey((v) => !v)}
                          aria-label={fsShowKey ? 'Hide API key' : 'Show API key'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E7A90] hover:text-white"
                        >
                          {fsShowKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="freesearch-auth-scheme" className="text-[12px] font-medium text-[#E4E0F0]">
                        Authentication Scheme
                      </label>
                      <select
                        id="freesearch-auth-scheme"
                        value={fsAuthScheme}
                        onChange={(e) => setFsAuthScheme(e.target.value as FreeSearchAuthScheme)}
                        className="w-full rounded-lg border border-white/[0.1] bg-black/60 px-3 py-2 text-[12px] text-white focus:border-violet-500/60 focus:outline-none"
                      >
                        <option value="x-api-key">X-API-Key (default)</option>
                        <option value="bearer">Bearer Token</option>
                        <option value="custom">Custom Header</option>
                      </select>
                    </div>

                    {fsAuthScheme === 'custom' && (
                      <div className="space-y-1.5">
                        <label htmlFor="freesearch-custom-header" className="text-[12px] font-medium text-[#E4E0F0]">
                          Custom Header Name
                        </label>
                        <input
                          id="freesearch-custom-header"
                          type="text"
                          value={fsCustomHeader}
                          onChange={(e) => setFsCustomHeader(e.target.value)}
                          placeholder="X-FreeSearch-Key"
                          autoComplete="off"
                          className="w-full rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 text-[12px] font-mono text-white placeholder:font-sans placeholder:text-white/25 focus:border-violet-500/60 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(busy.fs_save) || !canSaveFull}
                      onClick={() => void handleSaveFreeSearch(false)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-[12px] font-medium text-white transition hover:bg-violet-500 disabled:bg-white/[0.06] disabled:text-[#6E6A80]"
                    >
                      {busy.fs_save ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                      Save Configuration
                    </button>

                    {activeFs?.hasServiceUrl && (
                      <button
                        type="button"
                        disabled={Boolean(busy.fs_update_key) || !fsApiKey.trim()}
                        onClick={() => void handleSaveFreeSearch(true)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-500/10 px-3.5 text-[12px] font-medium text-violet-200 transition hover:bg-violet-500/20 disabled:opacity-45"
                      >
                        {busy.fs_update_key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                        Update API Key
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={Boolean(busy.fs_test)}
                      onClick={() => void handleTestFreeSearch()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] px-3.5 text-[12px] font-medium text-white transition hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      {busy.fs_test ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5 text-violet-300" />}
                      Test Connection
                    </button>

                    {hasSavedVault && !fsConfirmRemove && (
                      <button
                        type="button"
                        onClick={() => setFsConfirmRemove(true)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-500/25 bg-red-500/5 px-3 text-[12px] text-red-300 transition hover:bg-red-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove Credentials
                      </button>
                    )}

                    {hasSavedVault && fsConfirmRemove && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-950/35 px-2.5 py-1 text-[11.5px] text-red-200">
                        <span>Remove saved FreeSearch credentials?</span>
                        <button
                          type="button"
                          disabled={Boolean(busy.fs_remove)}
                          onClick={() => void handleRemoveFreeSearch()}
                          className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-500 disabled:opacity-50"
                        >
                          {busy.fs_remove ? 'Removing…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setFsConfirmRemove(false)}
                          className="rounded border border-white/[0.15] px-2 py-0.5 text-[11px] text-[#D8D3E6] hover:bg-white/[0.08]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>

                  {feedback.search && (
                    <div
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
                        feedback.search.ok
                          ? 'border-emerald-500/25 bg-emerald-950/25 text-emerald-200'
                          : 'border-amber-500/25 bg-amber-950/25 text-amber-200'
                      }`}
                    >
                      {feedback.search.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{feedback.search.text}</span>
                    </div>
                  )}

                  {searchHealth && (
                    <div className="space-y-2 border-t border-white/[0.06] pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9B97AD]">
                        <span>
                          Unpaywall OA Lookup: <strong className="text-[#E4E0F0]">{searchHealth.unpaywallConfigured ? 'Configured' : 'Optional'}</strong>
                        </span>
                        <span>
                          Cache hits: <strong className="text-[#E4E0F0]">{searchHealth.totalCacheHits}</strong>
                          {searchHealth.lastSuccessfulSearchAt
                            ? ` · Last live query: ${new Date(searchHealth.lastSuccessfulSearchAt).toLocaleTimeString()}`
                            : ''}
                        </span>
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                        {searchHealth.providers.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-black/35 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="truncate text-[#D8D3E6]">{p.name}</span>
                            <span
                              className={`ml-2 shrink-0 text-[10px] font-medium capitalize ${
                                p.status === 'online'
                                  ? 'text-emerald-400'
                                  : p.status === 'degraded'
                                    ? 'text-amber-300'
                                    : p.status === 'offline'
                                      ? 'text-red-300'
                                      : 'text-[#7E7A90]'
                              }`}
                            >
                              {p.status}
                              {p.latencyMs !== null ? ` · ${p.latencyMs}ms` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            );
          })()}

          {REQUIRED_GROUPS.map((group) => (
            <section
              key={group.title}
              className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#09080F]"
            >
              <div className="border-b border-white/[0.06] px-5 py-3.5">
                <h3 className="text-[13.5px] font-semibold text-[#F4F3F8]">{group.title}</h3>
                <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">{group.description}</p>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {group.rows.map((row) => {
                  const st = getStatus(row.id);
                  const fb = feedback[row.id];
                  const isBusySave = Boolean(busy[`save_${row.id}`]);
                  const isBusyTest = Boolean(busy[`test_${row.id}`]);
                  const isBusyDel = Boolean(busy[`del_${row.id}`]);
                  const showVal = Boolean(visible[row.id]);
                  const inputVal = inputs[row.id] ?? '';

                  return (
                    <div key={row.id} className="space-y-2.5 px-5 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] font-medium text-white">{row.label}</span>
                            <code className="font-mono text-[10.5px] text-[#7E7A90]">
                              {row.envVar}
                            </code>
                          </div>
                          <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">{row.purpose}</p>
                        </div>
                        <span
                          className={`shrink-0 text-[11px] font-medium ${
                            st?.configured ? 'text-emerald-400' : 'text-[#7E7A90]'
                          }`}
                        >
                          {st?.configured
                            ? `${st.maskedKey ?? 'Configured'} (${st.source === 'env' ? 'server env' : 'vault'})`
                            : 'Not set'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-[220px] flex-1">
                          <input
                            type={row.isSecret && !showVal ? 'password' : 'text'}
                            value={inputVal}
                            onChange={(e) =>
                              setInputs((prev) => ({ ...prev, [row.id]: e.target.value }))
                            }
                            placeholder={st?.configured ? 'Replace saved value…' : row.placeholder}
                            autoComplete="off"
                            className="w-full rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 pr-9 text-[12px] font-mono text-white placeholder:font-sans placeholder:text-white/25 focus:border-violet-500/60 focus:outline-none"
                          />
                          {row.isSecret && (
                            <button
                              type="button"
                              onClick={() =>
                                setVisible((prev) => ({ ...prev, [row.id]: !prev[row.id] }))
                              }
                              aria-label={showVal ? 'Hide value' : 'Show value'}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E7A90] hover:text-white"
                            >
                              {showVal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isBusySave || !inputVal.trim()}
                          onClick={() => void handleSaveProvider(row)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-[12px] font-medium text-white transition hover:bg-violet-500 disabled:bg-white/[0.06] disabled:text-[#6E6A80]"
                        >
                          {isBusySave ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          )}
                          {row.supportsTest ? 'Save & Verify' : 'Save'}
                        </button>

                        {row.supportsTest && (st?.configured || inputVal.trim()) && (
                          <button
                            type="button"
                            disabled={isBusyTest}
                            onClick={() => void handleTestProvider(row)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 text-[12px] text-[#D8D3E6] transition hover:bg-white/[0.08] disabled:opacity-50"
                          >
                            {isBusyTest ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Activity className="h-3.5 w-3.5 text-violet-300" />
                            )}
                            Test
                          </button>
                        )}

                        {st?.source === 'vault' && (
                          <button
                            type="button"
                            disabled={isBusyDel}
                            onClick={() => void handleRemoveProvider(row)}
                            title={`Remove saved ${row.label}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-500/25 bg-red-500/5 text-red-300 transition hover:bg-red-500/15 disabled:opacity-50"
                          >
                            {isBusyDel ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {fb && (
                        <div
                          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
                            fb.ok
                              ? 'border-emerald-500/25 bg-emerald-950/25 text-emerald-200'
                              : 'border-red-500/25 bg-red-950/25 text-red-200'
                          }`}
                        >
                          {fb.ok ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>{fb.text}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {/* Cloud Database (Neon PostgreSQL URL) */}
          <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#09080F]">
            <div className="border-b border-white/[0.06] px-5 py-3.5">
              <h3 className="text-[13.5px] font-semibold text-[#F4F3F8]">Cloud Memory Sync</h3>
              <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
                Optional — local SQLite works offline with zero setup. Add a Neon URL to sync chats
                and memory across devices.
              </p>
            </div>

            <div className="space-y-2.5 px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-medium text-white">Neon PostgreSQL URL</span>
                    <code className="font-mono text-[10.5px] text-[#7E7A90]">DATABASE_URL</code>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
                    Encrypted separately from Firebase Auth and reused across server restarts.
                  </p>
                </div>
                <span
                  className={`shrink-0 text-[11px] font-medium ${
                    neonStatus?.connected ? 'text-emerald-400' : 'text-[#7E7A90]'
                  }`}
                >
                  {neonStatus?.connected
                    ? `Connected (${neonStatus.source === 'env' ? 'server env' : 'vault'})`
                    : 'Not connected'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <input
                    type={visible.neon ? 'text' : 'password'}
                    value={inputs.neon ?? ''}
                    onChange={(e) => setInputs((prev) => ({ ...prev, neon: e.target.value }))}
                    placeholder={
                      neonConfigured
                        ? 'Replace saved Neon connection URL…'
                        : 'postgresql://user:pass@host/db?sslmode=require'
                    }
                    autoComplete="off"
                    className="w-full rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 pr-9 text-[12px] font-mono text-white placeholder:font-sans placeholder:text-white/25 focus:border-violet-500/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setVisible((prev) => ({ ...prev, neon: !prev.neon }))}
                    aria-label={visible.neon ? 'Hide Neon URL' : 'Show Neon URL'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E7A90] hover:text-white"
                  >
                    {visible.neon ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={Boolean(busy.save_neon) || !(inputs.neon ?? '').trim()}
                  onClick={() => void handleSaveNeon()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-[12px] font-medium text-white transition hover:bg-violet-500 disabled:bg-white/[0.06] disabled:text-[#6E6A80]"
                >
                  {busy.save_neon ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  Save &amp; Verify
                </button>

                {(neonConfigured || (inputs.neon ?? '').trim()) && (
                  <button
                    type="button"
                    disabled={Boolean(busy.test_neon)}
                    onClick={() => void handleTestNeon()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 text-[12px] text-[#D8D3E6] transition hover:bg-white/[0.08] disabled:opacity-50"
                  >
                    {busy.test_neon ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Activity className="h-3.5 w-3.5 text-violet-300" />
                    )}
                    Test
                  </button>
                )}

                {neonStatus?.source === 'vault' && (
                  <button
                    type="button"
                    disabled={Boolean(busy.del_neon)}
                    onClick={() => void handleRemoveNeon()}
                    title="Remove saved Neon URL"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-500/25 bg-red-500/5 text-red-300 transition hover:bg-red-500/15 disabled:opacity-50"
                  >
                    {busy.del_neon ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>

              {feedback.neon && (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
                    feedback.neon.ok
                      ? 'border-emerald-500/25 bg-emerald-950/25 text-emerald-200'
                      : 'border-red-500/25 bg-red-950/25 text-red-200'
                  }`}
                >
                  {feedback.neon.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{feedback.neon.text}</span>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
