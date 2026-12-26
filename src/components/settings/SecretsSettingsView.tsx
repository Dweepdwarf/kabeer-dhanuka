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
import type { ProviderHealthSnapshot } from '../../services/research/researchTypes';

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const [creds, db, sHealth] = await Promise.all([
        fetchCredentialsOverview(),
        fetchDatabaseStatus().catch(() => null),
        fetch('/api/v2/research/health', { headers: authHeaders })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      setOverview(creds);
      if (db) setDbStatus(db);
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

  const handleRefreshSearchHealth = async () => {
    setRowBusy('refresh_search', true);
    setFeedback((prev) => ({ ...prev, search: null }));
    try {
      const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/v2/research/health', { headers: authHeaders });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not check search provider health.');
      }
      const snap = data as ProviderHealthSnapshot;
      setSearchHealth(snap);
      setFeedback((prev) => ({
        ...prev,
        search: {
          ok: true,
          text: snap.googleCse?.message || 'Google Search is active as default with open public research APIs.',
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
          {/* Google Search & Research Engine Status */}
          <section className="overflow-hidden rounded-2xl border border-violet-500/25 bg-[#09080F]">
            <div className="border-b border-white/[0.06] px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#F4F3F8]">
                  <Globe className="h-4 w-4 text-violet-400" />
                  Google Search &amp; Research Engine
                </h3>
                <span className="text-[11px] font-medium text-emerald-400">
                  Default: Google Search
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
                Address-bar queries navigate directly to genuine Google Search. Structured backend research uses open public APIs (Wikipedia, Wikimedia, DuckDuckGo Instant Answer, Hacker News, OpenAlex, Crossref, PubMed, Europe PMC, DOAJ, arXiv, RSS) plus optional server-side <code className="text-violet-300">GOOGLE_CSE_API_KEY</code> and <code className="text-violet-300">GOOGLE_CSE_CX</code> environment variables.
              </p>
            </div>

            <div className="space-y-4 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/35 px-4 py-3">
                <div className="space-y-0.5 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2 text-[#F4F3F8]">
                    <span>Google Custom Search API:</span>
                    <strong className={searchHealth?.googleCse?.configured ? 'text-emerald-300' : 'text-[#A6A1BA]'}>
                      {searchHealth?.googleCse?.configured ? 'Configured (server env)' : 'Optional (not set)'}
                    </strong>
                  </div>
                  <p className="text-[11px] text-[#8E8A9E]">
                    {searchHealth?.googleCse?.message || 'Browser searches use Google directly with no API key required.'}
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
