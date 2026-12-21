import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import {
  fetchBrainsV2,
  loadLastBrainInfo,
  updateBrainV2,
  type BrainSpecDto,
} from '../../services/phase1Client';

interface IntelligenceViewProps {
  onOpenSecurity: () => void;
  onSaveStateChange?: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
}

interface ModelConfigDto {
  modelId: string;
  endpoint?: string;
  requestTimeoutMs: number;
  ttftTimeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  maxRetryDelayMs: number;
  maxConcurrentRequests: number;
  maxQueueSize: number;
  maxToolRounds: number;
  cacheTtlMs: number;
  appName?: string;
  siteUrl?: string;
}

export const IntelligenceView: React.FC<IntelligenceViewProps> = ({
  onOpenSecurity,
  onSaveStateChange,
}) => {
  const [brains, setBrains] = useState<BrainSpecDto[]>([]);
  const [config, setConfig] = useState<ModelConfigDto | null>(null);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [credSource, setCredSource] = useState('none');
  const [healthStatus, setHealthStatus] = useState<string>('unknown');
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | 'core' | 'llm' | 'tool'>('core');
  const [expandedBrainId, setExpandedBrainId] = useState<string | null>(null);
  const [brainDrafts, setBrainDrafts] = useState<Record<string, { temperature: number; systemPrompt: string }>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const lastBrain = loadLastBrainInfo();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [brainData, cfgRes, credRes] = await Promise.all([
        fetchBrainsV2(),
        fetch('/api/v2/model/config').catch(() => null),
        fetch('/api/credentials').catch(() => null),
      ]);
      setBrains(brainData.brains);
      if (cfgRes?.ok) {
        const j = await cfgRes.json().catch(() => null);
        if (j?.config) setConfig(j.config);
        setApiKeyConfigured(Boolean(j?.apiKeyConfigured));
        setHealthStatus(j?.health?.status ?? 'unknown');
      }
      if (credRes?.ok) {
        const j = await credRes.json().catch(() => null);
        setCredSource(j?.providers?.openrouter?.source ?? 'none');
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to load intelligence config.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTest = async () => {
    setTesting(true);
    setNotice(null);
    try {
      const res = await fetch('/api/credentials/openrouter/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string; latencyMs?: number };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'OpenRouter verification failed.');
      }
      setNotice({
        ok: true,
        text: `${json.message || 'OpenRouter verified.'}${json.latencyMs ? ` (${Math.round(json.latencyMs)} ms)` : ''}`,
      });
      await load();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveConfig = async (patch: Partial<ModelConfigDto>) => {
    if (!config) return;
    setSavingConfig(true);
    onSaveStateChange?.('saving');
    setNotice(null);
    try {
      const res = await fetch('/api/v2/model/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || 'Could not update model settings.');
      setConfig(j.config);
      onSaveStateChange?.('saved');
    } catch (err) {
      onSaveStateChange?.('error');
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to save settings.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleOpenBrain = (brain: BrainSpecDto) => {
    if (expandedBrainId === brain.id) {
      setExpandedBrainId(null);
      return;
    }
    setExpandedBrainId(brain.id);
    setBrainDrafts((prev) => ({
      ...prev,
      [brain.id]: prev[brain.id] ?? {
        temperature: typeof brain.temperature === 'number' ? brain.temperature : 0.4,
        systemPrompt: brain.systemPrompt ?? '',
      },
    }));
  };

  const handleSaveBrain = async (brainId: string) => {
    const draft = brainDrafts[brainId];
    if (!draft) return;
    onSaveStateChange?.('saving');
    setNotice(null);
    try {
      await updateBrainV2(brainId, {
        temperature: draft.temperature,
        systemPrompt: draft.systemPrompt,
      });
      setBrains((prev) =>
        prev.map((b) =>
          b.id === brainId ? { ...b, temperature: draft.temperature, systemPrompt: draft.systemPrompt } : b,
        ),
      );
      onSaveStateChange?.('saved');
      setNotice({ ok: true, text: `Updated preferences for ${brainId}.` });
    } catch (err) {
      onSaveStateChange?.('error');
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to update specialist brain.' });
    }
  };

  const filteredBrains = useMemo(() => {
    const q = query.trim().toLowerCase();
    return brains.filter((b) => {
      if (filterKind === 'core' && b.isExtra) return false;
      if (filterKind === 'llm' && b.localOnly) return false;
      if (filterKind === 'tool' && !b.localOnly) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.role.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q)
      );
    });
  }, [brains, filterKind, query]);

  const coreCount = brains.filter((b) => !b.isExtra).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.068] pb-6">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
            Single-Model Architecture
          </p>
          <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
            Intelligence
          </h2>
          <p className="mt-1.5 max-w-2xl text-[13px] text-[#8B8B96]">
            One central model powering all {coreCount || 22} specialist roles with unified identity, personality, and routing.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.09] bg-[#101016] px-3.5 py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18] disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Test OpenRouter
          </button>
          <button
            type="button"
            onClick={onOpenSecurity}
            className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/12 px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-[#DC2626]/20"
          >
            Manage API Key
          </button>
        </div>
      </div>

      {/* Central Model summary */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 border-b border-white/[0.068] pb-7 sm:grid-cols-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Primary Model</div>
          <div className="mt-1.5 font-mono text-[13px] text-[#F2F2F5]">
            nvidia/nemotron-3.5-super-vl-120b-a12b
          </div>
          <div className="mt-0.5 text-[11px] text-[#6E6E78]">NVIDIA Direct default · customizable</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Providers</div>
          <div className="mt-1.5 text-[15px] font-medium text-[#F2F2F5]">NVIDIA Direct (primary) + OpenRouter</div>
          <div className="mt-0.5 text-[11px] text-[#6E6E78]">All 600+ OpenRouter models selectable in Connections &amp; Security</div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Connection Status</div>
          <div className={`mt-1.5 text-[15px] font-medium ${apiKeyConfigured ? 'text-emerald-400' : 'text-[#EF4444]'}`}>
            {apiKeyConfigured ? `Secondary ready (${credSource})` : 'Check Connections & Security'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6E6E78]">Health state: {healthStatus}</div>
        </div>
      </div>

      {/* Last Request Routing */}
      <div className="space-y-2 border-b border-white/[0.068] pb-6">
        <div className="text-[12px] font-medium text-[#D4D4DC]">Last Request Attribution</div>
        {lastBrain ? (
          <div className="grid grid-cols-2 gap-4 text-[12px] sm:grid-cols-4">
            <div>
              <span className="text-[#6E6E78]">Brain</span>
              <div className="mt-0.5 font-medium text-[#F2F2F5]">{lastBrain.brainName || lastBrain.brain}</div>
            </div>
            <div>
              <span className="text-[#6E6E78]">Task</span>
              <div className="mt-0.5 text-[#D4D4DC]">{lastBrain.task}</div>
            </div>
            <div>
              <span className="text-[#6E6E78]">Route / First Token</span>
              <div className="mt-0.5 font-mono tabular-nums text-[#F2F2F5]">
                {lastBrain.routeMs.toFixed(1)} ms / {lastBrain.firstTokenMs?.toFixed(0) ?? '—'} ms
              </div>
            </div>
            <div>
              <span className="text-[#6E6E78]">Source</span>
              <div className="mt-0.5 font-mono text-[11px] text-[#A1A1AA]">
                {lastBrain.fastPath ? 'fast-path' : lastBrain.cacheHit ? 'cache' : 'nemotron stream'}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-[#6E6E78]">Send a message in Home to view live routing and first-token timings.</p>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-[12px] ${
            notice.ok
              ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-300'
              : 'border-[#DC2626]/35 bg-[#DC2626]/[0.08] text-red-300'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Specialist Brains Directory */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">
              Specialist Brains ({filteredBrains.length})
            </h3>
            <p className="text-[12px] text-[#6E6E78]">
              Select any role to tune its temperature or custom prompt guidance. All LLM roles share Nemotron 3.5 Super VL.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E78]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search brains…"
                className="w-44 rounded-lg border border-white/[0.08] bg-[#0B0B0F] py-1.5 pl-8 pr-3 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none focus:border-[#DC2626]/50"
              />
            </div>
            <div className="flex rounded-lg border border-white/[0.08] bg-[#0B0B0F] p-0.5 text-[11px]">
              {([
                ['core', 'Core 22'],
                ['all', 'All'],
                ['llm', 'LLM'],
                ['tool', 'Tools'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterKind(key)}
                  className={`rounded-md px-2.5 py-1 transition ${
                    filterKind === key
                      ? 'bg-[#DC2626]/20 text-[#F2F2F5]'
                      : 'text-[#8B8B96] hover:text-[#D4D4DC]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading specialist roles…
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] border-y border-white/[0.068]">
            {filteredBrains.map((brain) => {
              const isOpen = expandedBrainId === brain.id;
              const draft = brainDrafts[brain.id] ?? {
                temperature: typeof brain.temperature === 'number' ? brain.temperature : 0.4,
                systemPrompt: brain.systemPrompt ?? '',
              };
              return (
                <div key={brain.id} className="transition">
                  <button
                    type="button"
                    onClick={() => handleOpenBrain(brain)}
                    className="flex w-full items-center justify-between gap-4 py-3 text-left transition hover:bg-white/[0.02] px-2 -mx-2 rounded-lg"
                  >
                    <div className="flex min-w-0 flex-1 items-baseline gap-3">
                      <span className="w-6 shrink-0 font-mono text-[11px] tabular-nums text-[#6E6E78]">
                        {brain.isExtra ? 'EX' : String(brain.index).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-[#F2F2F5]">{brain.name}</span>
                          {brain.localOnly && (
                            <span className="text-[10px] font-medium uppercase tracking-wider text-sky-300">
                              Tool / Local
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[12px] text-[#8B8B96]">{brain.role}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="hidden font-mono text-[11px] tabular-nums text-[#6E6E78] sm:inline">
                        {brain.localOnly ? 'local' : `temp ${(brain.temperature ?? 0.4).toFixed(2)}`}
                      </span>
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 text-[#EF4444]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-[#6E6E78]" />
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mb-4 ml-9 space-y-4 rounded-lg border border-white/[0.068] bg-[#0B0B0F] p-4">
                      {!brain.localOnly && (
                        <div>
                          <div className="flex items-center justify-between text-[12px]">
                            <label className="text-[#D4D4DC]">Temperature</label>
                            <span className="font-mono tabular-nums text-[#8B8B96]">
                              {draft.temperature.toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1.2}
                            step={0.05}
                            value={draft.temperature}
                            onChange={(e) =>
                              setBrainDrafts((prev) => ({
                                ...prev,
                                [brain.id]: { ...draft, temperature: Number(e.target.value) },
                              }))
                            }
                            className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.08] accent-[#DC2626]"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[12px] text-[#D4D4DC]">
                          Role System Instruction
                        </label>
                        <textarea
                          rows={3}
                          value={draft.systemPrompt}
                          onChange={(e) =>
                            setBrainDrafts((prev) => ({
                              ...prev,
                              [brain.id]: { ...draft, systemPrompt: e.target.value },
                            }))
                          }
                          className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[12px] leading-relaxed text-[#E4E4EA] outline-none focus:border-[#DC2626]/50"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E6E78]">
                        <span className="font-mono">ID: {brain.id}</span>
                        <button
                          type="button"
                          onClick={() => void handleSaveBrain(brain.id)}
                          className="rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-[#EF4444]"
                        >
                          Save Brain Preference
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible Advanced Technical Settings */}
      {config && (
        <div className="border-t border-white/[0.068] pt-5">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex w-full items-center justify-between text-left"
          >
            <span className="inline-flex items-center gap-2 text-[13px] font-medium text-[#D4D4DC]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#8B8B96]" />
              Advanced Technical Settings
            </span>
            {advancedOpen ? (
              <ChevronDown className="h-4 w-4 text-[#8B8B96]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#8B8B96]" />
            )}
          </button>

          {advancedOpen && (
            <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <NumberConfigField
                label="Request Timeout (ms)"
                value={config.requestTimeoutMs}
                min={5000}
                max={120000}
                step={1000}
                disabled={savingConfig}
                onCommit={(v) => void handleSaveConfig({ requestTimeoutMs: v })}
              />
              <NumberConfigField
                label="First-Token Timeout (ms)"
                value={config.ttftTimeoutMs}
                min={2000}
                max={60000}
                step={1000}
                disabled={savingConfig}
                onCommit={(v) => void handleSaveConfig({ ttftTimeoutMs: v })}
              />
              <NumberConfigField
                label="Max Retries"
                value={config.maxRetries}
                min={0}
                max={5}
                step={1}
                disabled={savingConfig}
                onCommit={(v) => void handleSaveConfig({ maxRetries: v })}
              />
              <NumberConfigField
                label="Max Concurrent Requests"
                value={config.maxConcurrentRequests}
                min={1}
                max={16}
                step={1}
                disabled={savingConfig}
                onCommit={(v) => void handleSaveConfig({ maxConcurrentRequests: v })}
              />
              <NumberConfigField
                label="Max Tool Rounds"
                value={config.maxToolRounds}
                min={1}
                max={10}
                step={1}
                disabled={savingConfig}
                onCommit={(v) => void handleSaveConfig({ maxToolRounds: v })}
              />
              <NumberConfigField
                label="Response Cache TTL (ms)"
                value={config.cacheTtlMs}
                min={0}
                max={3600000}
                step={10000}
                disabled={savingConfig}
                onCommit={(v) => void handleSaveConfig({ cacheTtlMs: v })}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const NumberConfigField: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  onCommit: (next: number) => void;
}> = ({ label, value, min, max, step, disabled, onCommit }) => {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <div>
      <label className="block text-[11px] uppercase tracking-wider text-[#8B8B96]">{label}</label>
      <div className="mt-1.5 flex gap-2">
        <input
          type="number"
          value={draft}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const num = Number(draft);
            if (Number.isFinite(num) && num !== value) {
              onCommit(Math.max(min, Math.min(max, num)));
            }
          }}
          className="w-full rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-1.5 font-mono text-[12px] tabular-nums text-[#F2F2F5] outline-none focus:border-[#DC2626]/50"
        />
      </div>
    </div>
  );
};
