import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  PlugZap,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  deleteProviderCredentialV2,
  disconnectNvidiaProviderV2,
  fetchOpenRouterCatalogV2,
  fetchProvidersV2,
  saveProviderCredentialV2,
  testNvidiaProviderV2,
  testOpenRouterKeyV2,
  updateProviderPolicyV2,
  type OpenRouterCatalogModelDto,
  type ProviderInfoDto,
  type ProviderRoutingPolicyDto,
} from '../../services/phase1Client';

interface CardFeedback {
  kind: 'success' | 'error' | 'info';
  message: string;
}

function statusLabel(status: ProviderInfoDto['health']['status']): { text: string; className: string } {
  switch (status) {
    case 'healthy':
      return { text: 'Connected', className: 'text-emerald-400' };
    case 'degraded':
      return { text: 'Degraded', className: 'text-amber-400' };
    case 'rate_limited':
      return { text: 'Rate limited', className: 'text-amber-300' };
    case 'unavailable':
      return { text: 'Unavailable', className: 'text-red-400' };
    default:
      return { text: 'Not configured', className: 'text-white/45' };
  }
}

function formatContext(ctx: number | null): string {
  if (!ctx || ctx <= 0) return '—';
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}K`;
  return String(ctx);
}

function formatPrice(m: OpenRouterCatalogModelDto): string {
  if (m.isFree) return 'Free';
  const p = m.promptPricePerMillion;
  const c = m.completionPricePerMillion;
  if (p === null && c === null) return '—';
  const fmt = (v: number | null) => (v === null ? '?' : v < 0.01 ? v.toFixed(4) : v < 1 ? v.toFixed(3) : v.toFixed(2));
  return `$${fmt(p)}/$${fmt(c)} /1M`;
}

export const AiProvidersPanel: React.FC = () => {
  const [policy, setPolicy] = useState<ProviderRoutingPolicyDto | null>(null);
  const [providers, setProviders] = useState<ProviderInfoDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [keyInputs, setKeyInputs] = useState<Record<'openrouter' | 'nvidia', string>>({
    openrouter: '',
    nvidia: '',
  });
  const [showKey, setShowKey] = useState<Record<'openrouter' | 'nvidia', boolean>>({
    openrouter: false,
    nvidia: false,
  });
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<Record<'openrouter' | 'nvidia', CardFeedback | null>>({
    openrouter: null,
    nvidia: null,
  });

  // Full live OpenRouter catalog (600+ models)
  const [catalog, setCatalog] = useState<OpenRouterCatalogModelDto[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogFetchedAt, setCatalogFetchedAt] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'free' | 'vision'>('all');
  const [catalogVendor, setCatalogVendor] = useState<string>('all');
  const [visibleLimit, setVisibleLimit] = useState(80);
  const [customModelDraft, setCustomModelDraft] = useState('');
  const [nvidiaCustomDraft, setNvidiaCustomDraft] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setGlobalError(null);
    try {
      const data = await fetchProvidersV2();
      setPolicy(data.policy);
      setProviders(data.providers);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to load AI providers.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async (forceRefresh = false) => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const res = await fetchOpenRouterCatalogV2(forceRefresh);
      setCatalog(res.models ?? []);
      setCatalogFetchedAt(res.fetchedAt ?? null);
      if (res.error) setCatalogError(res.error);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to load OpenRouter model catalog.');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadCatalog(false);
  }, [load, loadCatalog]);

  const setBusyFlag = (key: string, value: boolean) => {
    setBusy((prev) => ({ ...prev, [key]: value }));
  };

  const vendors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of catalog) {
      counts.set(m.provider, (counts.get(m.provider) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return catalog.filter((m) => {
      if (catalogFilter === 'free' && !m.isFree) return false;
      if (catalogFilter === 'vision' && !m.supportsVision) return false;
      if (catalogVendor !== 'all' && m.provider !== catalogVendor) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q)
      );
    });
  }, [catalog, catalogSearch, catalogFilter, catalogVendor]);

  const visibleCatalog = useMemo(
    () => filteredCatalog.slice(0, visibleLimit),
    [filteredCatalog, visibleLimit],
  );

  const freeCount = useMemo(() => catalog.filter((m) => m.isFree).length, [catalog]);
  const visionCount = useMemo(() => catalog.filter((m) => m.supportsVision).length, [catalog]);

  const handleSaveKey = async (providerId: 'openrouter' | 'nvidia') => {
    const trimmed = keyInputs[providerId].trim();
    if (!trimmed) {
      setFeedback((prev) => ({
        ...prev,
        [providerId]: { kind: 'error', message: 'Enter an API key first.' },
      }));
      return;
    }
    setBusyFlag(`save_${providerId}`, true);
    setFeedback((prev) => ({ ...prev, [providerId]: null }));
    try {
      const res = await saveProviderCredentialV2(providerId, trimmed, false);
      if (!res.ok) {
        setFeedback((prev) => ({
          ...prev,
          [providerId]: { kind: 'error', message: res.error || 'Could not verify or save key.' },
        }));
        return;
      }
      setKeyInputs((prev) => ({ ...prev, [providerId]: '' }));
      setFeedback((prev) => ({
        ...prev,
        [providerId]: {
          kind: 'success',
          message:
            providerId === 'nvidia'
              ? 'NVIDIA Direct API key verified and saved to the encrypted server vault.'
              : 'OpenRouter API key verified and saved to the encrypted server vault.',
        },
      }));
      await load();
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [providerId]: { kind: 'error', message: err instanceof Error ? err.message : 'Failed to save key.' },
      }));
    } finally {
      setBusyFlag(`save_${providerId}`, false);
    }
  };

  const handleTest = async (provider: ProviderInfoDto) => {
    setBusyFlag(`test_${provider.id}`, true);
    setFeedback((prev) => ({ ...prev, [provider.id]: null }));
    try {
      if (provider.id === 'nvidia') {
        const res = await testNvidiaProviderV2(keyInputs.nvidia.trim() || undefined, provider.modelId);
        if (res.policy && res.providers) {
          setPolicy(res.policy);
          setProviders(res.providers);
        } else {
          await load();
        }
        if (!res.ok) {
          setFeedback((prev) => ({
            ...prev,
            nvidia: { kind: 'error', message: res.error || 'NVIDIA Direct connection test failed.' },
          }));
        } else {
          setFeedback((prev) => ({
            ...prev,
            nvidia: {
              kind: 'success',
              message: `Connected (${res.latencyMs} ms). ${res.models.length} models loaded. ${res.modelId} ${res.modelAvailable ? 'verified available' : 'selected'}.`,
            },
          }));
        }
      } else {
        const res = await testOpenRouterKeyV2(keyInputs.openrouter.trim() || undefined);
        await load();
        setFeedback((prev) => ({
          ...prev,
          openrouter: {
            kind: res.ok ? 'success' : 'error',
            message: res.ok ? `${res.message} (${res.latencyMs} ms)` : res.message,
          },
        }));
      }
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [provider.id]: {
          kind: 'error',
          message: err instanceof Error ? err.message : 'Connection test failed.',
        },
      }));
    } finally {
      setBusyFlag(`test_${provider.id}`, false);
    }
  };

  const handleDisconnect = async (providerId: 'openrouter' | 'nvidia') => {
    setBusyFlag(`disc_${providerId}`, true);
    setFeedback((prev) => ({ ...prev, [providerId]: null }));
    try {
      if (providerId === 'nvidia') {
        const data = await disconnectNvidiaProviderV2();
        setPolicy(data.policy);
        setProviders(data.providers);
      } else {
        await deleteProviderCredentialV2('openrouter');
        await load();
      }
      setFeedback((prev) => ({
        ...prev,
        [providerId]: {
          kind: 'info',
          message: 'Saved vault key removed. If a server environment variable is set, it remains active.',
        },
      }));
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [providerId]: {
          kind: 'error',
          message: err instanceof Error ? err.message : 'Disconnect failed.',
        },
      }));
    } finally {
      setBusyFlag(`disc_${providerId}`, false);
    }
  };

  const handlePolicyPatch = async (patch: Partial<Omit<ProviderRoutingPolicyDto, 'updatedAt'>>) => {
    setBusyFlag('policy', true);
    setGlobalError(null);
    try {
      const data = await updateProviderPolicyV2(patch);
      setPolicy(data.policy);
      setProviders(data.providers);
      return true;
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to update provider policy.');
      return false;
    } finally {
      setBusyFlag('policy', false);
    }
  };

  const handleSelectOpenRouterModel = async (modelId: string) => {
    const ok = await handlePolicyPatch({ openrouterModelId: modelId });
    if (ok) {
      setCustomModelDraft('');
      setFeedback((prev) => ({
        ...prev,
        openrouter: { kind: 'success', message: `OpenRouter model set to ${modelId}.` },
      }));
    }
  };

  const handleSelectNvidiaModel = async (modelId: string) => {
    const trimmed = modelId.trim();
    if (!trimmed) return;
    const ok = await handlePolicyPatch({ nvidiaModelId: trimmed });
    if (ok) {
      setNvidiaCustomDraft('');
      setFeedback((prev) => ({
        ...prev,
        nvidia: { kind: 'success', message: `NVIDIA Direct model set to ${trimmed}.` },
      }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-white flex items-center gap-2">
            <PlugZap className="h-4 w-4 text-red-500" />
            AI Providers
          </h3>
          <p className="text-xs text-white/55 mt-0.5">
            NVIDIA Direct is primary by default. OpenRouter runs as secondary backup with direct selection across the full live catalog ({catalog.length > 0 ? `${catalog.length} models` : '600+ models'}). Keys stay encrypted server-side.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void load();
            void loadCatalog(true);
          }}
          disabled={loading || catalogLoading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-white/75 hover:bg-white/[0.07] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading || catalogLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {globalError && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
          <span>{globalError}</span>
        </div>
      )}

      {policy && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-white">Failover Routing</p>
            <p className="text-[11px] text-white/50">
              Primary: <span className="text-white/90">{policy.primaryProvider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'}</span>
              {' · '}
              Secondary: <span className="text-white/90">{policy.backupProvider ? (policy.backupProvider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter') : 'None'}</span>
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-white/80 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={policy.autoFailoverEnabled}
              disabled={Boolean(busy.policy)}
              onChange={(e) => void handlePolicyPatch({ autoFailoverEnabled: e.target.checked })}
              className="h-4 w-4 accent-red-600 rounded"
            />
            Automatic failover on outages &amp; 429 exhaustion
          </label>
        </div>
      )}

      {loading && providers.length === 0 ? (
        <div className="flex items-center gap-2 py-6 text-xs text-white/50">
          <Loader2 className="h-4 w-4 animate-spin text-red-500" />
          Loading provider status…
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {providers.map((provider) => {
            const st = statusLabel(provider.health.status);
            const fb = feedback[provider.id];
            const isPrimary = provider.role === 'primary';
            const saving = Boolean(busy[`save_${provider.id}`]);
            const testing = Boolean(busy[`test_${provider.id}`]);
            const disconnecting = Boolean(busy[`disc_${provider.id}`]);
            const placeholder = provider.id === 'nvidia' ? 'nvapi-...' : 'sk-or-v1-...';

            return (
              <div
                key={provider.id}
                className={`rounded-xl border p-4 space-y-4 ${
                  isPrimary
                    ? 'border-red-500/30 bg-[#0d090b]'
                    : 'border-white/10 bg-[#0B0B0F]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{provider.name}</span>
                      <span className={`text-[10px] font-medium uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                        isPrimary
                          ? 'border-red-500/45 bg-red-500/15 text-red-200'
                          : 'border-white/12 bg-white/[0.04] text-white/60'
                      }`}>
                        {isPrimary ? 'primary' : 'secondary'}
                      </span>
                      <span className={`text-[11px] font-medium ${st.className}`}>{st.text}</span>
                    </div>
                    <p className="text-[11px] text-white/40 font-mono mt-1">{provider.baseUrl}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    {!isPrimary && (
                      <button
                        type="button"
                        disabled={Boolean(busy.policy) || !provider.configured}
                        onClick={() =>
                          void handlePolicyPatch({
                            primaryProvider: provider.id,
                            backupProvider: provider.id === 'nvidia' ? 'openrouter' : 'nvidia',
                          })
                        }
                        className="rounded-lg border border-white/15 bg-white/[0.03] px-2.5 py-1 text-[11px] text-white/80 hover:bg-white/[0.08] disabled:opacity-40"
                      >
                        Set Primary
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleTest(provider)}
                      disabled={testing}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white hover:bg-white/[0.09] disabled:opacity-50"
                    >
                      {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5 text-red-400" />}
                      Test Connection
                    </button>
                    {provider.source === 'vault' && (
                      <button
                        type="button"
                        onClick={() => void handleDisconnect(provider.id)}
                        disabled={disconnecting}
                        title="Remove saved API key"
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 bg-red-500/5 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-500/15 disabled:opacity-50"
                      >
                        {disconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        Disconnect
                      </button>
                    )}
                  </div>
                </div>

                {/* API Key input */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-white/55">
                    <span className="inline-flex items-center gap-1.5">
                      <KeyRound className="h-3 w-3" />
                      {provider.id === 'nvidia' ? 'NVIDIA_API_KEY' : 'OPENROUTER_API_KEY'}
                    </span>
                    <span className="font-mono text-white/45">
                      {provider.configured
                        ? `${provider.maskedKey || 'Configured'} (${provider.source === 'env' ? 'server env' : 'encrypted vault'})`
                        : 'Not set'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showKey[provider.id] ? 'text' : 'password'}
                        value={keyInputs[provider.id]}
                        onChange={(e) =>
                          setKeyInputs((prev) => ({ ...prev, [provider.id]: e.target.value }))
                        }
                        placeholder={provider.configured ? 'Replace saved API key…' : placeholder}
                        autoComplete="off"
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-2 pr-9 text-xs text-white placeholder:text-white/25 focus:border-red-500/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowKey((prev) => ({ ...prev, [provider.id]: !prev[provider.id] }))
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/75"
                        aria-label={showKey[provider.id] ? 'Hide key' : 'Show key'}
                      >
                        {showKey[provider.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={saving || !keyInputs[provider.id].trim()}
                      onClick={() => void handleSaveKey(provider.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-40"
                    >
                      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                      Save &amp; Verify
                    </button>
                  </div>
                </div>

                {/* Active Model & Latency */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-white/50 mb-1">Active Model</label>
                    {provider.id === 'nvidia' ? (
                      <div className="space-y-2">
                        <select
                          value={provider.modelId}
                          disabled={Boolean(busy.policy)}
                          onChange={(e) => void handleSelectNvidiaModel(e.target.value)}
                          className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs font-mono text-white focus:border-red-500/60 focus:outline-none"
                        >
                          {Array.from(new Set([provider.modelId, ...provider.availableModels])).map((m) => (
                            <option key={m} value={m} className="bg-[#0B0B0F] text-white">
                              {m}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={nvidiaCustomDraft}
                            onChange={(e) => setNvidiaCustomDraft(e.target.value)}
                            placeholder="Or enter exact NVIDIA model ID…"
                            className="flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1 text-[11px] font-mono text-white placeholder:text-white/25 focus:border-red-500/60 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={!nvidiaCustomDraft.trim() || Boolean(busy.policy)}
                            onClick={() => void handleSelectNvidiaModel(nvidiaCustomDraft)}
                            className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white/85 hover:bg-white/[0.09] disabled:opacity-40"
                          >
                            Use
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs font-mono text-white/90 truncate" title={provider.modelId}>
                        {provider.modelId}
                      </div>
                    )}
                  </div>

                  <div>
                    <span className="block text-[11px] text-white/50 mb-1">Latency &amp; Reliability</span>
                    <div className="grid grid-cols-4 gap-2 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[11px] tabular-nums">
                      <div>
                        <span className="text-white/40 block text-[10px]">Avg</span>
                        <span className="text-white/90">
                          {provider.health.ewmaLatencyMs > 0 ? `${Math.round(provider.health.ewmaLatencyMs)}ms` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-white/40 block text-[10px]">OK</span>
                        <span className="text-emerald-400">{provider.health.successfulRequests}</span>
                      </div>
                      <div>
                        <span className="text-white/40 block text-[10px]">429</span>
                        <span className="text-amber-300">{provider.health.rateLimitHits}</span>
                      </div>
                      <div>
                        <span className="text-white/40 block text-[10px]">Fail</span>
                        <span className="text-red-400">{provider.health.failedRequests}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* OpenRouter FULL Live Catalog Browser (ALL 600+ options directly selectable) */}
                {provider.id === 'openrouter' && (
                  <div className="border-t border-white/10 pt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-white flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-red-400" />
                          Choose Any OpenRouter Model ({catalog.length > 0 ? catalog.length : 'Loading…'})
                        </h4>
                        <p className="text-[11px] text-white/45 mt-0.5">
                          Direct selection across the entire live OpenRouter catalog — free, vision, reasoning, and paid models.
                          {catalogFetchedAt && ` Updated ${new Date(catalogFetchedAt).toLocaleTimeString()}.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadCatalog(true)}
                        disabled={catalogLoading}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-white/75 hover:bg-white/[0.08] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${catalogLoading ? 'animate-spin' : ''}`} />
                        Sync Catalog
                      </button>
                    </div>

                    {/* Direct custom ID entry */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={customModelDraft}
                        onChange={(e) => setCustomModelDraft(e.target.value)}
                        placeholder="Paste any exact OpenRouter model ID (e.g. anthropic/claude-sonnet-4, openai/gpt-4o)…"
                        className="flex-1 rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 text-[11px] font-mono text-white placeholder:text-white/25 focus:border-red-500/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={!customModelDraft.trim() || Boolean(busy.policy)}
                        onClick={() => void handleSelectOpenRouterModel(customModelDraft.trim())}
                        className="rounded-lg bg-white/10 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-white/15 disabled:opacity-40"
                      >
                        Apply ID
                      </button>
                    </div>

                    {/* Search & Filters */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
                        <input
                          type="text"
                          value={catalogSearch}
                          onChange={(e) => {
                            setCatalogSearch(e.target.value);
                            setVisibleLimit(80);
                          }}
                          placeholder={`Search all ${catalog.length || 600}+ models by name, ID, or provider…`}
                          className="w-full rounded-lg border border-white/10 bg-black/50 pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-white/30 focus:border-red-500/60 focus:outline-none"
                        />
                      </div>

                      <div className="inline-flex rounded-lg border border-white/10 bg-black/40 p-0.5 text-[11px]">
                        {([
                          ['all', `All (${catalog.length})`],
                          ['free', `Free (${freeCount})`],
                          ['vision', `Vision (${visionCount})`],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              setCatalogFilter(key);
                              setVisibleLimit(80);
                            }}
                            className={`rounded-md px-2 py-1 transition ${
                              catalogFilter === key
                                ? 'bg-red-600/85 text-white'
                                : 'text-white/60 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <select
                        value={catalogVendor}
                        onChange={(e) => {
                          setCatalogVendor(e.target.value);
                          setVisibleLimit(80);
                        }}
                        className="rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] text-white/85 focus:border-red-500/60 focus:outline-none"
                      >
                        <option value="all" className="bg-[#0B0B0F]">All labs ({vendors.length})</option>
                        {vendors.map(([vendor, count]) => (
                          <option key={vendor} value={vendor} className="bg-[#0B0B0F]">
                            {vendor} ({count})
                          </option>
                        ))}
                      </select>
                    </div>

                    {catalogError && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
                        <span>{catalogError}</span>
                      </div>
                    )}

                    {/* Scrollable Model List */}
                    {catalogLoading && catalog.length === 0 ? (
                      <div className="flex items-center gap-2 py-6 text-xs text-white/50">
                        <Loader2 className="h-4 w-4 animate-spin text-red-500" />
                        Loading live OpenRouter model catalog…
                      </div>
                    ) : (
                      <div className="rounded-xl border border-white/10 bg-black/45 overflow-hidden">
                        <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[10.5px] text-white/45">
                          <span>
                            Showing {visibleCatalog.length} of {filteredCatalog.length} matching models
                          </span>
                          <span className="font-mono">Context · Price</span>
                        </div>
                        <div className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.05]">
                          {visibleCatalog.length === 0 ? (
                            <p className="px-3 py-6 text-center text-xs text-white/40">
                              No models match your search filters.
                            </p>
                          ) : (
                            visibleCatalog.map((m) => {
                              const selected = m.id === provider.modelId;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  disabled={Boolean(busy.policy)}
                                  onClick={() => void handleSelectOpenRouterModel(m.id)}
                                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-left transition ${
                                    selected
                                      ? 'bg-red-600/18 text-white'
                                      : 'hover:bg-white/[0.04] text-white/85'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-medium truncate">{m.name}</span>
                                      {m.isFree && (
                                        <span className="text-[10px] font-medium text-emerald-400 shrink-0">
                                          Free
                                        </span>
                                      )}
                                      {m.supportsVision && (
                                        <span className="text-[10px] text-sky-300/85 shrink-0">
                                          Vision
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[10.5px] font-mono text-white/40 truncate mt-0.5">
                                      {m.id}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-3 shrink-0 text-[10.5px] font-mono text-white/50 tabular-nums">
                                    <span>{formatContext(m.contextLength)}</span>
                                    <span className="min-w-[88px] text-right">{formatPrice(m)}</span>
                                    <span className="w-4 flex justify-end">
                                      {selected && <Check className="h-3.5 w-3.5 text-red-400" />}
                                    </span>
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                        {filteredCatalog.length > visibleLimit && (
                          <div className="border-t border-white/[0.06] px-3 py-2 flex items-center justify-between bg-black/30">
                            <span className="text-[11px] text-white/45">
                              {filteredCatalog.length - visibleLimit} more models available
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setVisibleLimit((n) => n + 100)}
                                className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white hover:bg-white/[0.09]"
                              >
                                Show +100
                              </button>
                              <button
                                type="button"
                                onClick={() => setVisibleLimit(filteredCatalog.length)}
                                className="rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-1 text-[11px] text-white/75 hover:bg-white/[0.07]"
                              >
                                Show all ({filteredCatalog.length})
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Error reporting */}
                {provider.health.lastError && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
                    <div className="min-w-0">
                      <p className="break-words">{provider.health.lastError}</p>
                      {provider.health.rateLimitedUntil && (
                        <p className="text-amber-300/80 mt-0.5">
                          Cooldown until {new Date(provider.health.rateLimitedUntil).toLocaleTimeString()}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {fb && (
                  <div
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                      fb.kind === 'success'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : fb.kind === 'error'
                          ? 'border-red-500/30 bg-red-500/10 text-red-200'
                          : 'border-white/15 bg-white/[0.04] text-white/75'
                    }`}
                  >
                    {fb.kind === 'success' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    )}
                    <span>{fb.message}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
