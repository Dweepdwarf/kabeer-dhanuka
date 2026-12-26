import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Cloud,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  WifiOff,
  Zap,
} from 'lucide-react';

type AiEngineMode = 'online' | 'offline' | 'auto';
type SwitchConfirmPolicy = 'always' | 'ambiguous_only' | 'never_exact';
type LocalRuntimeType = 'auto' | 'ollama' | 'openai-compat';

interface DualBrainConfig {
  mode: AiEngineMode;
  offlineLock: boolean;
  defaultStartupMode: AiEngineMode;
  preferredOnlineModel: string;
  preferredOfflineModel: string;
  autoFallbackToOffline: boolean;
  confirmBeforeSwitch: SwitchConfirmPolicy;
  ollamaBaseUrl: string;
  openAiCompatBaseUrl: string;
  localRuntimeType: LocalRuntimeType;
  contextLength: number;
  temperature: number;
  gpuLayers: number;
  updatedAtIso: string;
}

interface LocalInstalledModel {
  name: string;
  sizeBytes: number;
  sizeGb: number;
  parameterSize: string | null;
  quantization: string | null;
  family: string | null;
  modifiedAt: string | null;
}

interface LocalRunningModel {
  name: string;
  sizeVramBytes: number;
  sizeBytes: number;
  contextLength: number | null;
}

interface LocalRuntimeHealth {
  reachable: boolean;
  runtime: 'ollama' | 'openai-compat' | 'none';
  baseUrl: string;
  version: string | null;
  installedModels: LocalInstalledModel[];
  runningModels: LocalRunningModel[];
  activeModelInstalled: boolean;
  recommendedModel: string;
  recommendedModelInstalled: boolean;
  compatibilityNote: string;
  hostRamTotalGb: number;
  hostRamFreeGb: number;
  error: string | null;
  checkedAtIso: string;
}

type AiProviderId = 'nvidia' | 'openrouter';

interface ProviderRoutingPolicy {
  primaryProvider: AiProviderId;
  backupProvider: AiProviderId | null;
  autoFailoverEnabled: boolean;
  openrouterEnabled: boolean;
  nvidiaEnabled: boolean;
  nvidiaModelId: string;
  openrouterModelId: string;
  updatedAt: string;
}

interface RoutingTestResult {
  ok: boolean;
  resolvedProvider: AiProviderId | null;
  failoverActive: boolean;
  effectiveOrder: AiProviderId[];
  message: string;
}

interface EngineStatusResponse {
  ok: boolean;
  config: DualBrainConfig;
  policy?: ProviderRoutingPolicy;
  local: LocalRuntimeHealth;
  onlineConfigured: boolean;
  openRouterConfigured: boolean;
  nvidiaConfigured: boolean;
  activeMode: AiEngineMode;
  activeModel: string;
  activeProvider: string;
}

interface OpenRouterCatalogEntry {
  id: string;
  name: string;
  provider: string;
  contextLength: number | null;
  isFree: boolean;
  supportsVision: boolean;
  description: string;
}

interface AiEngineSettingsViewProps {
  onSaveStateChange?: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
  onEngineChanged?: () => void;
}

export const AiEngineSettingsView: React.FC<AiEngineSettingsViewProps> = ({
  onSaveStateChange,
  onEngineChanged,
}) => {
  const [status, setStatus] = useState<EngineStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Live OpenRouter catalogue
  const [catalog, setCatalog] = useState<OpenRouterCatalogEntry[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);
  const [visionOnly, setVisionOnly] = useState(false);
  const [switchingModelId, setSwitchingModelId] = useState<string | null>(null);

  // Local pull state
  const [pullTag, setPullTag] = useState('qwen3.5:4b');
  const [pulling, setPulling] = useState(false);
  const [pullStatus, setPullStatus] = useState<string>('');
  const [pullPct, setPullPct] = useState<number | null>(null);
  const [deletingTag, setDeletingTag] = useState<string | null>(null);
  const pullAbortRef = useRef<AbortController | null>(null);

  // Editable URL drafts
  const [ollamaUrlDraft, setOllamaUrlDraft] = useState('http://127.0.0.1:11434');
  const [compatUrlDraft, setCompatUrlDraft] = useState('');

  // Primary / Secondary provider routing drafts
  const [nvidiaModelDraft, setNvidiaModelDraft] = useState('');
  const [openrouterModelDraft, setOpenrouterModelDraft] = useState('');
  const [routingTesting, setRoutingTesting] = useState(false);
  const [routingTest, setRoutingTest] = useState<RoutingTestResult | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v2/ai-engine/status');
      const data = (await res.json()) as EngineStatusResponse;
      if (res.ok && data.ok) {
        setStatus(data);
        setOllamaUrlDraft(data.config.ollamaBaseUrl);
        setCompatUrlDraft(data.config.openAiCompatBaseUrl);
        if (data.policy) {
          setNvidiaModelDraft(data.policy.nvidiaModelId);
          setOpenrouterModelDraft(data.policy.openrouterModelId);
        }
      }
    } catch {
      setNotice({ kind: 'err', text: 'Failed to load AI Engine status.' });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async (force = false) => {
    setCatalogLoading(true);
    try {
      const res = await fetch(`/api/v2/providers/openrouter/models${force ? '?refresh=1' : ''}`);
      const data = (await res.json()) as { models?: OpenRouterCatalogEntry[] };
      if (Array.isArray(data.models)) {
        setCatalog(data.models);
      }
    } catch {
      setNotice({ kind: 'err', text: 'Could not reach the live OpenRouter model catalogue.' });
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadCatalog(false);
    return () => {
      pullAbortRef.current?.abort();
    };
  }, [loadCatalog, loadStatus]);

  const patchConfig = useCallback(
    async (patch: Partial<DualBrainConfig>, successText?: string) => {
      onSaveStateChange?.('saving');
      setNotice(null);
      try {
        const res = await fetch('/api/v2/ai-engine/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Could not update AI Engine settings.');
        }
        await loadStatus();
        onEngineChanged?.();
        onSaveStateChange?.('saved');
        if (successText) setNotice({ kind: 'ok', text: successText });
      } catch (err) {
        onSaveStateChange?.('error');
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Failed to save settings.',
        });
      }
    },
    [loadStatus, onEngineChanged, onSaveStateChange],
  );

  const patchProviderPolicy = useCallback(
    async (patch: Partial<Omit<ProviderRoutingPolicy, 'updatedAt'>>, successText?: string) => {
      onSaveStateChange?.('saving');
      setNotice(null);
      try {
        const res = await fetch('/api/v2/providers/policy', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Could not update provider priority.');
        }
        setRoutingTest(null);
        await loadStatus();
        onEngineChanged?.();
        onSaveStateChange?.('saved');
        if (successText) setNotice({ kind: 'ok', text: successText });
      } catch (err) {
        onSaveStateChange?.('error');
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Failed to update provider routing.',
        });
      }
    },
    [loadStatus, onEngineChanged, onSaveStateChange],
  );

  const handleTestRouting = useCallback(async () => {
    setRoutingTesting(true);
    try {
      const res = await fetch('/api/v2/providers/routing/test', { method: 'POST' });
      const data = (await res.json()) as RoutingTestResult;
      setRoutingTest(data);
    } catch {
      setRoutingTest({
        ok: false,
        resolvedProvider: null,
        failoverActive: false,
        effectiveOrder: [],
        message: 'Could not reach the routing probe endpoint.',
      });
    } finally {
      setRoutingTesting(false);
    }
  }, []);

  const handleSwitchModel = useCallback(
    async (mode: 'online' | 'offline', modelId: string) => {
      setSwitchingModelId(modelId);
      setNotice(null);
      onSaveStateChange?.('saving');
      try {
        const res = await fetch('/api/v2/ai-engine/switch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, modelId }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          verified?: boolean;
          note?: string | null;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Failed to switch to ${modelId}.`);
        }
        await loadStatus();
        onEngineChanged?.();
        onSaveStateChange?.('saved');
        setNotice({
          kind: 'ok',
          text: data.verified
            ? `Active ${mode} model switched to ${modelId} and verified ready.`
            : `Switched to ${modelId}. ${data.note ?? ''}`.trim(),
        });
      } catch (err) {
        onSaveStateChange?.('error');
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Model switch failed.',
        });
      } finally {
        setSwitchingModelId(null);
      }
    },
    [loadStatus, onEngineChanged, onSaveStateChange],
  );

  const handlePullLocalModel = useCallback(async () => {
    const tag = pullTag.trim();
    if (!tag) return;
    setPulling(true);
    setPullPct(0);
    setPullStatus(`Connecting to Ollama to pull ${tag}…`);
    setNotice(null);

    const controller = new AbortController();
    pullAbortRef.current = controller;

    try {
      const res = await fetch('/api/v2/ai-engine/local/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelTag: tag }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Unable to pull ${tag} (HTTP ${res.status}).`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const clean = line.trim();
          if (!clean) continue;
          try {
            const parsed = JSON.parse(clean) as {
              status?: string;
              completed?: number;
              total?: number;
              error?: string;
            };
            if (parsed.error) throw new Error(parsed.error);
            if (parsed.status) setPullStatus(parsed.status);
            if (typeof parsed.completed === 'number' && typeof parsed.total === 'number' && parsed.total > 0) {
              setPullPct(Math.min(100, Math.round((parsed.completed / parsed.total) * 100)));
            }
          } catch (lineErr) {
            if (lineErr instanceof Error && lineErr.message && !lineErr.message.startsWith('Unexpected')) {
              throw lineErr;
            }
          }
        }
      }
      setPullPct(100);
      setPullStatus(`Installed ${tag}`);
      setNotice({ kind: 'ok', text: `Downloaded ${tag} successfully.` });
      await loadStatus();
      onEngineChanged?.();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPullStatus('Download cancelled.');
      } else {
        setPullPct(null);
        setPullStatus('');
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Local model download failed.',
        });
      }
    } finally {
      setPulling(false);
      pullAbortRef.current = null;
    }
  }, [loadStatus, onEngineChanged, pullTag]);

  const handleDeleteLocalModel = useCallback(
    async (tag: string) => {
      setDeletingTag(tag);
      setNotice(null);
      try {
        const res = await fetch(`/api/v2/ai-engine/local/${encodeURIComponent(tag)}`, {
          method: 'DELETE',
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Failed to delete ${tag}.`);
        }
        setNotice({ kind: 'ok', text: `Removed local model ${tag}.` });
        await loadStatus();
        onEngineChanged?.();
      } catch (err) {
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Delete failed.',
        });
      } finally {
        setDeletingTag(null);
      }
    },
    [loadStatus, onEngineChanged],
  );

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalog
      .filter((m) => {
        if (freeOnly && !m.isFree) return false;
        if (visionOnly && !m.supportsVision) return false;
        if (!q) return true;
        return (
          m.id.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q)
        );
      })
      .slice(0, 40);
  }, [catalog, catalogQuery, freeOnly, visionOnly]);

  if (loading) {
    return (
      <div className="flex items-center gap-2.5 py-12 text-[13px] text-[#9B97AD]">
        <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
        Loading Dual-Brain AI Engine…
      </div>
    );
  }

  const cfg = status?.config;
  const local = status?.local;
  const runningVramBytes = (local?.runningModels ?? []).reduce((sum, m) => sum + (m.sizeVramBytes || 0), 0);
  const runningVramGb = (runningVramBytes / 1024 ** 3).toFixed(2);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-[20px] font-semibold tracking-tight text-[#F4F3F8]">
            AI Engine — Dual-Brain System
          </h2>
          <p className="mt-1 text-[13px] text-[#8E8A9E]">
            Switch seamlessly between live OpenRouter cloud models and private offline models via Ollama or llama.cpp.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0A12] px-3 py-1.5 text-[12px] font-medium text-[#D4D0E6] transition hover:border-violet-400/45 hover:text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Health
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-[12.5px] ${
            notice.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-red-500/30 bg-red-500/10 text-red-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Active Mode & Offline Lock */}
      <section className="rounded-xl border border-white/[0.08] bg-[#09080F] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
              Operating Mode
            </div>
            <div className="mt-1 flex items-center gap-2 text-[14px] font-medium text-white">
              <span
                className={`h-2 w-2 rounded-full ${
                  status?.activeMode === 'offline'
                    ? local?.reachable
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                    : status?.onlineConfigured
                      ? 'bg-violet-400'
                      : 'bg-red-400'
                }`}
              />
              <span>
                {status?.activeMode?.toUpperCase()} · {status?.activeModel || 'Not set'}
              </span>
              <span className="text-[11px] text-[#8E8A9E]">({status?.activeProvider})</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['online', 'offline', 'auto'] as AiEngineMode[]).map((m) => {
              const active = cfg?.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={cfg?.offlineLock && m !== 'offline'}
                  onClick={() => void patchConfig({ mode: m }, `Switched operating mode to ${m.toUpperCase()}.`)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium capitalize transition ${
                    active
                      ? 'border-violet-400/60 bg-violet-500/20 text-white'
                      : 'border-white/[0.08] bg-[#0E0C17] text-[#A8A3BA] hover:border-white/[0.18] hover:text-white'
                  } disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  {m === 'online' ? (
                    <Cloud className="h-3.5 w-3.5" />
                  ) : m === 'offline' ? (
                    <WifiOff className="h-3.5 w-3.5" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        {/* Offline Lock Guarantee */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#0D0B14] px-3.5 py-3">
          <div className="flex items-start gap-2.5">
            <Lock className={`mt-0.5 h-4 w-4 shrink-0 ${cfg?.offlineLock ? 'text-amber-300' : 'text-[#6E6E78]'}`} />
            <div>
              <div className="text-[12.5px] font-medium text-[#F4F3F8]">Strict Offline Lock</div>
              <div className="text-[11px] text-[#8E8A9E]">
                Blocks all cloud API calls (OpenRouter, NVIDIA, Gemini). Conversations stay strictly on your local runtime.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              void patchConfig(
                { offlineLock: !cfg?.offlineLock },
                !cfg?.offlineLock ? 'Offline Lock enabled. All cloud routing is blocked.' : 'Offline Lock disabled.',
              )
            }
            className={`rounded-lg border px-3 py-1.5 text-[11.5px] font-medium transition ${
              cfg?.offlineLock
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                : 'border-white/[0.1] bg-white/[0.04] text-[#C8C3DA] hover:text-white'
            }`}
          >
            {cfg?.offlineLock ? 'Locked Offline' : 'Unlocked'}
          </button>
        </div>

        {/* Runtime health row */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-white/[0.06] bg-black/30 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C3DA]">
                <Cloud className="h-3.5 w-3.5 text-violet-400" />
                Cloud Runtime (Online)
              </span>
              <span className={status?.openRouterConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                {status?.openRouterConfigured ? 'Key Ready' : 'Key Missing'}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-[#8E8A9E]">
              Live catalogue: {catalog.length > 0 ? `${catalog.length} models loaded` : 'Not loaded'} · NVIDIA Direct:{' '}
              {status?.nvidiaConfigured ? 'Ready' : 'Not set'}
            </p>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-black/30 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#C8C3DA]">
                <Server className="h-3.5 w-3.5 text-emerald-400" />
                Local Runtime ({local?.runtime === 'none' ? 'Offline' : local?.runtime})
              </span>
              <span className={local?.reachable ? 'text-emerald-400' : 'text-amber-300'}>
                {local?.reachable ? `Online ${local.version ? `v${local.version}` : ''}` : 'Not Running'}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-[#8E8A9E]">
              Host RAM: {local ? `${local.hostRamFreeGb} / ${local.hostRamTotalGb} GB free` : '—'} · Running VRAM:{' '}
              {runningVramBytes > 0 ? `${runningVramGb} GB` : 'Idle'}
            </p>
          </div>
        </div>
      </section>

      {/* Cloud Provider Priority: Primary & Secondary (NVIDIA Direct / OpenRouter) */}
      <section className="rounded-xl border border-white/[0.08] bg-[#09080F] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
              <ArrowLeftRight className="h-4 w-4 text-violet-400" />
              Primary &amp; Secondary AI Providers
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
              Choose whether NVIDIA Direct or OpenRouter handles requests first, and which provider serves as automatic backup.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const cur = status?.policy?.primaryProvider ?? 'nvidia';
                const nextPrimary: AiProviderId = cur === 'nvidia' ? 'openrouter' : 'nvidia';
                void patchProviderPolicy(
                  { primaryProvider: nextPrimary, backupProvider: cur },
                  `Swapped priority: ${nextPrimary === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'} is now Primary.`,
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-2.5 py-1.5 text-[11.5px] font-medium text-[#D4D0E6] transition hover:border-violet-400/45 hover:text-white"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Swap
            </button>
            <button
              type="button"
              disabled={routingTesting}
              onClick={() => void handleTestRouting()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500/15 px-3 py-1.5 text-[11.5px] font-medium text-violet-100 transition hover:bg-violet-500/25 disabled:opacity-50"
            >
              {routingTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              Test Routing
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {/* Primary Provider */}
          <div className="rounded-lg border border-white/[0.07] bg-[#0D0B14] p-3.5">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-violet-300">
              Primary Provider (1st)
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              {(['nvidia', 'openrouter'] as AiProviderId[]).map((pid) => {
                const selected = (status?.policy?.primaryProvider ?? 'nvidia') === pid;
                const keyReady = pid === 'nvidia' ? status?.nvidiaConfigured : status?.openRouterConfigured;
                return (
                  <button
                    key={`primary-${pid}`}
                    type="button"
                    onClick={() => {
                      const nextBackup: AiProviderId = pid === 'nvidia' ? 'openrouter' : 'nvidia';
                      const keepNone = status?.policy?.backupProvider === null;
                      void patchProviderPolicy(
                        { primaryProvider: pid, backupProvider: keepNone ? null : nextBackup },
                        `${pid === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'} set as Primary.`,
                      );
                    }}
                    className={`rounded-lg border px-3 py-2 text-left transition ${
                      selected
                        ? 'border-violet-400/60 bg-violet-500/20 text-white'
                        : 'border-white/[0.08] bg-black/25 text-[#9E99B2] hover:border-white/[0.2] hover:text-white'
                    }`}
                  >
                    <div className="text-[12px] font-medium">
                      {pid === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'}
                    </div>
                    <div className={`mt-0.5 text-[10.5px] ${keyReady ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {keyReady ? 'Key ready' : 'Key missing'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Secondary / Backup Provider */}
          <div className="rounded-lg border border-white/[0.07] bg-[#0D0B14] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#A8A3BA]">
                Secondary / Backup (2nd)
              </span>
              <button
                type="button"
                onClick={() =>
                  void patchProviderPolicy(
                    { autoFailoverEnabled: !(status?.policy?.autoFailoverEnabled ?? true) },
                    `Auto-failover ${!(status?.policy?.autoFailoverEnabled ?? true) ? 'enabled' : 'disabled'}.`,
                  )
                }
                className={`text-[10.5px] font-medium transition ${
                  status?.policy?.autoFailoverEnabled !== false ? 'text-emerald-300' : 'text-[#8E8A9E]'
                }`}
              >
                Auto-failover: {status?.policy?.autoFailoverEnabled !== false ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              {(['openrouter', 'nvidia', null] as Array<AiProviderId | null>).map((bid) => {
                const primary = status?.policy?.primaryProvider ?? 'nvidia';
                const disabled = bid !== null && bid === primary;
                const selected = (status?.policy?.backupProvider ?? 'openrouter') === bid;
                return (
                  <button
                    key={`backup-${bid ?? 'none'}`}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      void patchProviderPolicy(
                        { backupProvider: bid },
                        bid
                          ? `${bid === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter'} set as Secondary backup.`
                          : 'Secondary backup disabled.',
                      )
                    }
                    className={`rounded-lg border px-2.5 py-2 text-center text-[11.5px] font-medium transition ${
                      selected
                        ? 'border-emerald-400/55 bg-emerald-500/15 text-emerald-100'
                        : 'border-white/[0.08] bg-black/25 text-[#9E99B2] hover:border-white/[0.2] hover:text-white'
                    } disabled:cursor-not-allowed disabled:opacity-30`}
                  >
                    {bid === 'nvidia' ? 'NVIDIA' : bid === 'openrouter' ? 'OpenRouter' : 'None'}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Model IDs for both providers */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">NVIDIA Direct Model ID</label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={nvidiaModelDraft}
                onChange={(e) => setNvidiaModelDraft(e.target.value)}
                placeholder="nvidia/nemotron-..."
                className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none focus:border-violet-400/50"
              />
              <button
                type="button"
                onClick={() =>
                  void patchProviderPolicy({ nvidiaModelId: nvidiaModelDraft.trim() }, 'NVIDIA model ID saved.')
                }
                className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-[#E4E0F0] hover:text-white"
              >
                Save
              </button>
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">OpenRouter Model ID</label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={openrouterModelDraft}
                onChange={(e) => setOpenrouterModelDraft(e.target.value)}
                placeholder="meta-llama/..."
                className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none focus:border-violet-400/50"
              />
              <button
                type="button"
                onClick={() =>
                  void patchProviderPolicy({ openrouterModelId: openrouterModelDraft.trim() }, 'OpenRouter model ID saved.')
                }
                className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-[#E4E0F0] hover:text-white"
              >
                Save
              </button>
            </div>
          </div>
        </div>

        {routingTest && (
          <div
            className={`mt-3 rounded-lg border px-3.5 py-2.5 text-[12px] ${
              routingTest.ok
                ? routingTest.failoverActive
                  ? 'border-amber-400/35 bg-amber-500/10 text-amber-100'
                  : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-100'
                : 'border-red-400/35 bg-red-500/10 text-red-200'
            }`}
          >
            {routingTest.message}
          </div>
        )}
      </section>

      {/* Offline Runtime & Local Models */}
      <section className="rounded-xl border border-white/[0.08] bg-[#09080F] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
              <HardDrive className="h-4 w-4 text-emerald-400" />
              Offline Intelligence (Ollama / llama.cpp)
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
              {local?.compatibilityNote}
            </p>
          </div>
        </div>

        {!local?.reachable && (
          <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-amber-200">
            {local?.error || 'Local AI runtime is not reachable. Install Ollama on your Windows 11 laptop and run: ollama pull qwen3.5:4b'}
          </div>
        )}

        {/* Pull / Download model */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={pullTag}
            onChange={(e) => setPullTag(e.target.value)}
            placeholder="qwen3.5:4b"
            disabled={pulling}
            className="min-w-[200px] flex-1 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-3 py-2 text-[12.5px] text-white placeholder-[#6E6E78] outline-none focus:border-violet-400/50"
          />
          <button
            type="button"
            disabled={pulling || !pullTag.trim()}
            onClick={() => void handlePullLocalModel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-[12px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-45"
          >
            {pulling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {pulling ? 'Downloading…' : 'Download Model'}
          </button>
          {pulling && (
            <button
              type="button"
              onClick={() => pullAbortRef.current?.abort()}
              className="rounded-lg border border-white/[0.12] px-3 py-2 text-[12px] text-[#C8C3DA] hover:text-white"
            >
              Cancel
            </button>
          )}
        </div>

        {(pullStatus || pullPct !== null) && (
          <div className="mt-3 rounded-lg border border-white/[0.06] bg-black/30 p-3">
            <div className="flex items-center justify-between text-[11px] text-[#C8C3DA]">
              <span>{pullStatus}</span>
              {pullPct !== null && <span className="font-mono">{pullPct}%</span>}
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${pullPct ?? 0}%` }}
              />
            </div>
          </div>
        )}

        {/* Installed models list */}
        <div className="mt-4 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7E7A90]">
            Installed Local Models ({local?.installedModels.length ?? 0})
          </div>
          {(local?.installedModels ?? []).length === 0 ? (
            <p className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-3 text-[12px] text-[#8E8A9E]">
              No local models detected yet. Recommended initial model: <code className="font-mono text-emerald-300">qwen3.5:4b</code> (~3 GB, 4-bit quantized).
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0D0B14]">
              {local!.installedModels.map((m) => {
                const isActive = cfg?.preferredOfflineModel === m.name;
                return (
                  <div key={m.name} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[12.5px] font-medium text-white">
                        <span className="truncate font-mono">{m.name}</span>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-emerald-300">
                            <Check className="h-3 w-3" /> Selected
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#8E8A9E]">
                        {m.sizeGb > 0 ? `${m.sizeGb} GB` : 'External'}
                        {m.parameterSize ? ` · ${m.parameterSize}` : ''}
                        {m.quantization ? ` · ${m.quantization}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={switchingModelId === m.name}
                        onClick={() => void handleSwitchModel('offline', m.name)}
                        className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#E4E0F0] transition hover:border-emerald-400/45 hover:text-white"
                      >
                        {switchingModelId === m.name ? 'Switching…' : 'Use Offline'}
                      </button>
                      {local?.runtime === 'ollama' && (
                        <button
                          type="button"
                          disabled={deletingTag === m.name}
                          onClick={() => void handleDeleteLocalModel(m.name)}
                          className="rounded-lg border border-white/[0.08] p-1.5 text-[#8E8A9E] transition hover:border-red-400/40 hover:text-red-300"
                          title={`Delete ${m.name}`}
                        >
                          {deletingTag === m.name ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Local Runtime Endpoints */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">Ollama Base URL</label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="url"
                value={ollamaUrlDraft}
                onChange={(e) => setOllamaUrlDraft(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none focus:border-violet-400/50"
              />
              <button
                type="button"
                onClick={() => void patchConfig({ ollamaBaseUrl: ollamaUrlDraft }, 'Ollama URL saved.')}
                className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-[#E4E0F0] hover:text-white"
              >
                Save
              </button>
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">llama.cpp / OpenAI-Compat URL (optional)</label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="url"
                value={compatUrlDraft}
                onChange={(e) => setCompatUrlDraft(e.target.value)}
                placeholder="http://127.0.0.1:8080"
                className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-2.5 py-1.5 font-mono text-[11.5px] text-white placeholder-[#5E5A6E] outline-none focus:border-violet-400/50"
              />
              <button
                type="button"
                onClick={() => void patchConfig({ openAiCompatBaseUrl: compatUrlDraft }, 'OpenAI-compatible URL saved.')}
                className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-[#E4E0F0] hover:text-white"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Live Online OpenRouter Catalogue */}
      <section className="rounded-xl border border-white/[0.08] bg-[#09080F] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
              <Cloud className="h-4 w-4 text-violet-400" />
              Live Online Catalogue (OpenRouter)
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[#8E8A9E]">
              Fetched dynamically from OpenRouter&rsquo;s live models API ({catalog.length} models).
            </p>
          </div>
          <button
            type="button"
            disabled={catalogLoading}
            onClick={() => void loadCatalog(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0E0C17] px-2.5 py-1.5 text-[11px] text-[#D4D0E6] hover:text-white"
          >
            <RefreshCw className={`h-3 w-3 ${catalogLoading ? 'animate-spin' : ''}`} />
            Refresh List
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E78]" />
            <input
              type="text"
              value={catalogQuery}
              onChange={(e) => setCatalogQuery(e.target.value)}
              placeholder="Search Claude Sonnet, GPT, Gemini, Qwen, DeepSeek…"
              className="w-full rounded-lg border border-white/[0.1] bg-[#0E0C17] py-2 pl-9 pr-3 text-[12.5px] text-white placeholder-[#6E6E78] outline-none focus:border-violet-400/50"
            />
          </div>
          <button
            type="button"
            onClick={() => setFreeOnly((v) => !v)}
            className={`rounded-lg border px-2.5 py-2 text-[11.5px] transition ${
              freeOnly ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' : 'border-white/[0.08] text-[#9B97AD]'
            }`}
          >
            Free only
          </button>
          <button
            type="button"
            onClick={() => setVisionOnly((v) => !v)}
            className={`rounded-lg border px-2.5 py-2 text-[11.5px] transition ${
              visionOnly ? 'border-violet-400/50 bg-violet-500/15 text-violet-200' : 'border-white/[0.08] text-[#9B97AD]'
            }`}
          >
            Vision
          </button>
        </div>

        <div className="mt-3 max-h-72 divide-y divide-white/[0.05] overflow-y-auto rounded-lg border border-white/[0.08] bg-[#0D0B14]">
          {catalogLoading && catalog.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-6 text-[12px] text-[#9B97AD]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Fetching live OpenRouter models…
            </div>
          ) : filteredCatalog.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12px] text-[#8E8A9E]">
              No matching models found in the live OpenRouter catalogue.
            </div>
          ) : (
            filteredCatalog.map((m) => {
              const isSelected = (status?.policy?.openrouterModelId ?? cfg?.preferredOnlineModel) === m.id;
              return (
                <div key={m.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.02]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[12.5px] font-medium text-white">{m.name}</span>
                      {m.isFree && <span className="text-[10px] font-semibold uppercase text-emerald-400">Free</span>}
                      {m.supportsVision && <span className="text-[10px] uppercase text-violet-300">Vision</span>}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-[#8E8A9E]">
                      {m.id}
                      {m.contextLength ? ` · ${Math.round(m.contextLength / 1000)}k ctx` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={switchingModelId === m.id || Boolean(cfg?.offlineLock)}
                    onClick={() => void handleSwitchModel('online', m.id)}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      isSelected
                        ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                        : 'border-white/[0.1] bg-white/[0.04] text-[#D4D0E6] hover:border-violet-400/45 hover:text-white'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    {switchingModelId === m.id ? 'Verifying…' : isSelected ? 'Active' : 'Use'}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Generation, Fallback & Voice Switching Preferences */}
      <section className="rounded-xl border border-white/[0.08] bg-[#09080F] p-5">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
          <Cpu className="h-4 w-4 text-violet-400" />
          Generation &amp; Switching Preferences
        </h3>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">Context Length (tokens)</label>
            <input
              type="number"
              min={1024}
              max={32768}
              step={512}
              value={cfg?.contextLength ?? 4096}
              onChange={(e) => void patchConfig({ contextLength: Number(e.target.value) })}
              className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#0E0C17] px-3 py-1.5 font-mono text-[12px] text-white outline-none focus:border-violet-400/50"
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">
              Temperature ({cfg?.temperature ?? 0.7})
            </label>
            <input
              type="range"
              min={0}
              max={1.8}
              step={0.05}
              value={cfg?.temperature ?? 0.7}
              onChange={(e) => void patchConfig({ temperature: Number(e.target.value) })}
              className="mt-2.5 w-full accent-violet-400"
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">GPU Layers (-1 auto / 0 CPU)</label>
            <input
              type="number"
              min={-1}
              max={120}
              value={cfg?.gpuLayers ?? -1}
              onChange={(e) => void patchConfig({ gpuLayers: Number(e.target.value) })}
              className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#0E0C17] px-3 py-1.5 font-mono text-[12px] text-white outline-none focus:border-violet-400/50"
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">Startup Default Mode</label>
            <select
              value={cfg?.defaultStartupMode ?? 'online'}
              onChange={(e) => void patchConfig({ defaultStartupMode: e.target.value as AiEngineMode })}
              className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#0E0C17] px-3 py-1.5 text-[12px] text-white outline-none focus:border-violet-400/50"
            >
              <option value="online">Online (OpenRouter)</option>
              <option value="offline">Offline (Local)</option>
              <option value="auto">Auto (Prefer Online + Fallback)</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-medium text-[#A8A3BA]">Voice/Text Switch Confirmation</label>
            <select
              value={cfg?.confirmBeforeSwitch ?? 'ambiguous_only'}
              onChange={(e) => void patchConfig({ confirmBeforeSwitch: e.target.value as SwitchConfirmPolicy })}
              className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#0E0C17] px-3 py-1.5 text-[12px] text-white outline-none focus:border-violet-400/50"
            >
              <option value="ambiguous_only">Confirm when ambiguous</option>
              <option value="always">Always confirm</option>
              <option value="never_exact">Skip confirmation on exact ID</option>
            </select>
          </div>

          <div className="flex flex-col justify-end">
            <button
              type="button"
              onClick={() => void patchConfig({ autoFallbackToOffline: !cfg?.autoFallbackToOffline })}
              className={`rounded-lg border px-3 py-2 text-left text-[11.5px] font-medium transition ${
                cfg?.autoFallbackToOffline
                  ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/[0.1] bg-[#0E0C17] text-[#9B97AD]'
              }`}
            >
              Auto Fallback to Offline: {cfg?.autoFallbackToOffline ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
