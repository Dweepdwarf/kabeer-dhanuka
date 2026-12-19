import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AudioLines,
  Brain,
  CheckCircle2,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  fetchCredentialsOverview,
  fetchElevenLabsUsage,
  fetchOpenRouterCatalog,
  fetchOpenRouterUsage,
  removeProviderApiKey,
  testProviderConnection,
  updateAiPreferencesWithWarnings,
  type CredentialsOverview,
  type UpdatePreferencesPatch,
} from '../services/aiClient';
import type { TaskCategory } from '../services/credentialStore';
import type { CredentialProviderId } from '../services/credentialVaultContract';
import { FUTURE_INTEGRATION_CATALOG } from '../services/contracts';
import type { OpenRouterModelInfo } from '../services/modelManager';
import {
  browserTtsPreviewService,
  elevenLabsPreviewPlayer,
  fetchElevenLabsVoices,
  type ElevenLabsVoiceOption,
} from '../services/voiceOrchestrator';
import type { EmotionKey, JarvisSettings } from '../types/jarvis';
import { ApiKeyModal } from './ApiKeyModal';

interface ApiIntegrationsSettingsProps {
  settings: JarvisSettings;
  currentEmotion: EmotionKey;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onOpenSetupWizard: () => void;
  onCredentialsChanged?: () => void;
}

function formatPrice(val: number | null): string {
  if (val === null) return '—';
  if (val === 0) return 'Free';
  return `$${val < 0.01 ? val.toFixed(4) : val.toFixed(2)}/1M`;
}

export const ApiIntegrationsSettings: React.FC<ApiIntegrationsSettingsProps> = ({
  settings,
  currentEmotion,
  onUpdateSettings,
  onOpenSetupWizard,
  onCredentialsChanged,
}) => {
  const [overview, setOverview] = useState<CredentialsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Modal state
  const [modalProvider, setModalProvider] = useState<
    Extract<CredentialProviderId, 'openrouter' | 'elevenlabs'> | null
  >(null);

  // Test & feedback state
  const [testingProvider, setTestingProvider] = useState<
    Extract<CredentialProviderId, 'openrouter' | 'elevenlabs'> | null
  >(null);
  const [removingProvider, setRemovingProvider] = useState<
    Extract<CredentialProviderId, 'openrouter' | 'elevenlabs'> | null
  >(null);
  const [feedback, setFeedback] = useState<{
    provider: CredentialProviderId | 'prefs';
    ok: boolean;
    message: string;
  } | null>(null);

  // OpenRouter model catalog & usage
  const [catalog, setCatalog] = useState<OpenRouterModelInfo[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogAccountScoped, setCatalogAccountScoped] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [pricingFilter, setPricingFilter] = useState<'all' | 'free' | 'paid'>('all');
  const [capVision, setCapVision] = useState(false);
  const [capTools, setCapTools] = useState(false);
  const [capReasoning, setCapReasoning] = useState(false);
  const [capJson, setCapJson] = useState(false);
  const [capCoding, setCapCoding] = useState(false);
  const [manualModelId, setManualModelId] = useState('');
  const [appNameInput, setAppNameInput] = useState('JARVIS');
  const [siteUrlInput, setSiteUrlInput] = useState('');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [orUsage, setOrUsage] = useState<Awaited<ReturnType<typeof fetchOpenRouterUsage>> | null>(
    null,
  );
  const [showTaskRouting, setShowTaskRouting] = useState(false);

  // ElevenLabs voices & usage
  const [elVoices, setElVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [elUsage, setElUsage] = useState<Awaited<ReturnType<typeof fetchElevenLabsUsage>> | null>(
    null,
  );
  const [elVoiceInput, setElVoiceInput] = useState('');
  const [elModelInput, setElModelInput] = useState('eleven_flash_v2_5');
  const [previewingEl, setPreviewingEl] = useState(false);
  const [previewingBrowser, setPreviewingBrowser] = useState(false);

  const sttSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition,
    );
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchCredentialsOverview();
      setOverview(data);
      setElVoiceInput(data.preferences.elevenLabsVoiceId || '');
      setElModelInput(data.preferences.elevenLabsModelId || 'eleven_flash_v2_5');
      setAppNameInput(data.preferences.openRouterAppName || 'JARVIS');
      setSiteUrlInput(data.preferences.openRouterSiteUrl || '');

      const tasks: Promise<unknown>[] = [
        fetchOpenRouterUsage()
          .then(setOrUsage)
          .catch(() => null),
      ];
      if (data.providers.elevenlabs.configured) {
        tasks.push(
          fetchElevenLabsUsage()
            .then(setElUsage)
            .catch(() => null),
          fetchElevenLabsVoices()
            .then((res) => {
              if (res?.voices) setElVoices(res.voices);
            })
            .catch(() => null),
        );
      } else {
        setElUsage(null);
        setElVoices([]);
      }
      await Promise.all(tasks);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load API & Integrations settings.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(
    async (opts?: {
      q?: string;
      pricing?: 'all' | 'free' | 'paid';
      vision?: boolean;
      tools?: boolean;
      reasoning?: boolean;
      json?: boolean;
      coding?: boolean;
      refresh?: boolean;
    }) => {
      setCatalogLoading(true);
      try {
        const res = await fetchOpenRouterCatalog(opts);
        setCatalog(res.models);
        setCatalogTotal(res.total);
        setCatalogAccountScoped(res.accountScoped);
      } catch {
        // Keep previous list if offline
      } finally {
        setCatalogLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCatalog({
        q: modelSearch.trim() || undefined,
        pricing: pricingFilter,
        vision: capVision || undefined,
        tools: capTools || undefined,
        reasoning: capReasoning || undefined,
        json: capJson || undefined,
        coding: capCoding || undefined,
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [modelSearch, pricingFilter, capVision, capTools, capReasoning, capJson, capCoding, loadCatalog]);

  useEffect(() => {
    return () => {
      elevenLabsPreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
    };
  }, []);

  const handleTest = async (provider: Extract<CredentialProviderId, 'openrouter' | 'elevenlabs'>) => {
    setTestingProvider(provider);
    setFeedback(null);
    try {
      const res = await testProviderConnection(provider);
      setFeedback({
        provider,
        ok: true,
        message:
          provider === 'openrouter'
            ? `OpenRouter connection verified${(res.info as { label?: string } | undefined)?.label ? ` (${(res.info as { label?: string }).label})` : ''}.`
            : 'ElevenLabs connection verified successfully.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        provider,
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
      await loadAll();
    } finally {
      setTestingProvider(null);
    }
  };

  const handleRemove = async (provider: Extract<CredentialProviderId, 'openrouter' | 'elevenlabs'>) => {
    setRemovingProvider(provider);
    setFeedback(null);
    try {
      await removeProviderApiKey(provider);
      setFeedback({
        provider,
        ok: true,
        message: `${provider === 'openrouter' ? 'OpenRouter' : 'ElevenLabs'} key removed from encrypted vault. Your conversations, memory, and projects were preserved.`,
      });
      await loadAll();
      onCredentialsChanged?.();
    } catch (err) {
      setFeedback({
        provider,
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to remove key.',
      });
    } finally {
      setRemovingProvider(null);
    }
  };

  const handleSavePreferences = async (patch: UpdatePreferencesPatch) => {
    setSavingPrefs(true);
    setFeedback(null);
    try {
      const { preferences: updated, validationWarnings } = await updateAiPreferencesWithWarnings(patch);
      setOverview((prev) => (prev ? { ...prev, preferences: updated } : prev));
      if (patch.elevenLabsVoiceId !== undefined) {
        onUpdateSettings({ elevenLabsVoiceId: updated.elevenLabsVoiceId });
      }
      setFeedback({
        provider: 'prefs',
        ok: true,
        message:
          validationWarnings.length > 0
            ? `Preferences saved (${validationWarnings[0]})`
            : 'Model & provider preferences saved.',
      });
      onCredentialsChanged?.();
    } catch (err) {
      setFeedback({
        provider: 'prefs',
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save preferences.',
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handlePreviewElevenLabs = async () => {
    if (previewingEl) {
      elevenLabsPreviewPlayer.cancel();
      setPreviewingEl(false);
      return;
    }
    setPreviewingEl(true);
    const ok = await elevenLabsPreviewPlayer.speak(
      'Good evening. I am JARVIS, speaking through your configured ElevenLabs voice.',
      {
        voiceId: elVoiceInput.trim() || overview?.preferences.elevenLabsVoiceId || undefined,
        emotion: settings.emotionalVoiceDelivery ? currentEmotion : 'neutral',
        speed: Math.max(0.7, Math.min(1.2, settings.speechPace)),
        volume: settings.voiceVolume,
      },
    );
    setPreviewingEl(false);
    if (!ok) {
      setFeedback({
        provider: 'elevenlabs',
        ok: false,
        message: 'Could not play ElevenLabs preview. Verify your API key and Voice ID.',
      });
    }
  };

  const handlePreviewBrowserTts = async () => {
    if (previewingBrowser) {
      browserTtsPreviewService.cancel();
      setPreviewingBrowser(false);
      return;
    }
    setPreviewingBrowser(true);
    await browserTtsPreviewService.speak(
      'Good evening. Local browser speech synthesis is active as your fallback voice.',
      {
        rate: settings.speechPace,
        pitch: 0.96,
        volume: settings.voiceVolume,
        lang: settings.preferredLanguage === 'auto' ? 'en-GB' : settings.preferredLanguage,
        voiceUri: settings.selectedVoiceUri || undefined,
      },
    );
    setPreviewingBrowser(false);
  };

  const orStatus = overview?.providers.openrouter;
  const elStatus = overview?.providers.elevenlabs;
  const primaryModel = overview?.preferences.primaryModel ?? 'openrouter/free';
  const fallbackModel = overview?.preferences.fallbackModel ?? 'openrouter/free';

  const quotaPercent = useMemo(() => {
    const sub = elUsage?.subscription;
    if (!sub || !sub.characterLimit) return 0;
    return Math.min(100, Math.round((sub.characterCount / sub.characterLimit) * 100));
  }, [elUsage]);

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-12 text-[13px] text-[#8B8B96]">
        <Loader2 className="h-4 w-4 animate-spin text-[#A78BFA]" />
        <span>Loading API &amp; Integrations…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header strip + Setup Wizard launch */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[15px] font-medium text-[#F2F2F5]">
            Personal API Keys &amp; Integrations
          </h2>
          <p className="mt-1 max-w-[62ch] text-[12px] leading-relaxed text-[#8B8B96]">
            JARVIS uses OpenRouter as its sole cloud AI gateway and optional ElevenLabs for voice synthesis. Configure your own keys safely on the server—removing or rotating a key never deletes your conversations, memories, or projects.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSetupWizard}
          className="inline-flex shrink-0 items-center gap-2 self-start rounded-xl border border-[#7C3AED]/45 bg-[#7C3AED]/15 px-4 py-2 text-[12px] font-medium text-[#EDE9FE] transition-colors hover:bg-[#7C3AED]/25 whitespace-nowrap sm:self-center"
        >
          <Wand2 className="h-3.5 w-3.5" />
          Launch setup wizard
        </button>
      </section>

      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-950/25 px-4 py-3 text-[12px] text-red-200"
        >
          {loadError}
        </div>
      )}

      {/* 1. OpenRouter Card */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
              <Brain className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] font-medium text-[#F2F2F5]">OpenRouter</h3>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    orStatus?.configured
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {orStatus?.configured ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      Connected
                    </>
                  ) : (
                    'Not configured'
                  )}
                </span>
                {orStatus?.source === 'vault' && (
                  <span className="text-[11px] text-[#6E6E7A]">Encrypted vault</span>
                )}
                {orStatus?.source === 'env' && (
                  <span className="text-[11px] text-[#6E6E7A]">Environment secret</span>
                )}
              </div>
              <p className="mt-1 text-[12px] text-[#8B8B96]">
                Primary AI brain ({overview?.openRouterBaseUrl ?? 'https://openrouter.ai/api/v1'}). Powers chat, streaming, reasoning, emotional intelligence, and agents.
              </p>
              {orStatus?.maskedKey && (
                <p className="mt-1.5 font-mono text-[12px] text-[#C4C4CE]">
                  Key: {orStatus.maskedKey}
                </p>
              )}
              {orStatus?.lastError && (
                <p className="mt-1 text-[11px] text-red-300">{orStatus.lastError}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setModalProvider('openrouter')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] font-medium text-[#050507] hover:bg-white"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {orStatus?.source === 'vault' ? 'Change Key' : 'Add Key'}
            </button>
            <button
              type="button"
              disabled={!orStatus?.configured || testingProvider === 'openrouter'}
              onClick={() => void handleTest('openrouter')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#E4E4EA] hover:border-white/[0.24] disabled:opacity-40"
            >
              {testingProvider === 'openrouter' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              Test Connection
            </button>
            {orStatus?.source === 'vault' && (
              <button
                type="button"
                disabled={removingProvider === 'openrouter'}
                onClick={() => void handleRemove('openrouter')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 px-3 py-1.5 text-[12px] text-red-300 hover:bg-red-950/30 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>

        {(feedback?.provider === 'openrouter' || feedback?.provider === 'prefs') && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-[12px] ${
              feedback.ok
                ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                : 'border-red-500/25 bg-red-950/20 text-red-200'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Usage & Rate Limits */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.06] bg-[#08080B] p-4 sm:grid-cols-4">
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Session requests</div>
            <div className="mt-0.5 font-mono text-[14px] text-[#F2F2F5] tabular-nums">
              {overview?.sessionUsage.totalRequests ?? 0}
              {(overview?.sessionUsage.failedRequests ?? 0) > 0 && (
                <span className="ml-1 text-[11px] text-red-300">
                  ({overview?.sessionUsage.failedRequests} err)
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Session tokens</div>
            <div className="mt-0.5 font-mono text-[14px] text-[#F2F2F5] tabular-nums">
              {(overview?.sessionUsage.totalTokens ?? 0).toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Rate limits / fallbacks</div>
            <div className="mt-0.5 font-mono text-[14px] text-[#F2F2F5] tabular-nums">
              {overview?.sessionUsage.rateLimitHits ?? 0} / {overview?.sessionUsage.fallbackUses ?? 0}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Account balance</div>
            <div className="mt-0.5 font-mono text-[14px] text-[#F2F2F5] tabular-nums">
              {orUsage?.account?.limitRemaining != null
                ? `$${orUsage.account.limitRemaining.toFixed(2)} left`
                : orUsage?.account?.isFreeTier
                  ? 'Free tier'
                  : orUsage?.account?.usage != null
                    ? `$${orUsage.account.usage.toFixed(3)} used`
                    : '—'}
            </div>
          </div>
        </div>

        {/* Model Selection (Primary, Fallback, Manual ID, Per-task) */}
        <div className="space-y-4 border-t border-white/[0.06] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-[13px] font-medium text-[#F2F2F5]">Model routing</h4>
              <p className="text-[11px] text-[#6E6E7A]">
                Switch primary, fallback, or task-specific models without rebuilding JARVIS. Supports <code className="font-mono text-[#A78BFA]">openrouter/free</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTaskRouting((v) => !v)}
              className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-[11px] text-[#C4C4CE] hover:border-white/[0.2]"
            >
              {showTaskRouting ? 'Hide per-task models' : 'Configure per-task models'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-[12px] text-[#A1A1AA]">Primary model</span>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  value={primaryModel}
                  readOnly
                  className="w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-2 font-mono text-[12px] text-[#F2F2F5]"
                />
                <button
                  type="button"
                  disabled={savingPrefs || primaryModel === 'openrouter/free'}
                  onClick={() => void handleSavePreferences({ primaryModel: 'openrouter/free' })}
                  className="shrink-0 rounded-lg border border-white/[0.1] px-2.5 py-2 text-[11px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40 whitespace-nowrap"
                >
                  Use free
                </button>
              </div>
            </label>

            <label className="block">
              <span className="text-[12px] text-[#A1A1AA]">Fallback model (max 1 retry)</span>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  value={fallbackModel}
                  readOnly
                  className="w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-2 font-mono text-[12px] text-[#F2F2F5]"
                />
                <button
                  type="button"
                  disabled={savingPrefs || fallbackModel === 'openrouter/free'}
                  onClick={() => void handleSavePreferences({ fallbackModel: 'openrouter/free' })}
                  className="shrink-0 rounded-lg border border-white/[0.1] px-2.5 py-2 text-[11px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40 whitespace-nowrap"
                >
                  Use free
                </button>
              </div>
            </label>
          </div>

          {/* Manual model ID entry */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={manualModelId}
              onChange={(e) => setManualModelId(e.target.value)}
              placeholder="Enter any OpenRouter model ID manually (e.g. openai/gpt-4o-mini or openrouter/free)"
              className="flex-1 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingPrefs || !manualModelId.trim()}
                onClick={() => {
                  const id = manualModelId.trim();
                  setManualModelId('');
                  void handleSavePreferences({ primaryModel: id });
                }}
                className="rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40 whitespace-nowrap"
              >
                Set Primary
              </button>
              <button
                type="button"
                disabled={savingPrefs || !manualModelId.trim()}
                onClick={() => {
                  const id = manualModelId.trim();
                  setManualModelId('');
                  void handleSavePreferences({ fallbackModel: id });
                }}
                className="rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-2 text-[12px] text-[#A1A1AA] hover:border-white/[0.25] hover:text-[#F2F2F5] disabled:opacity-40 whitespace-nowrap"
              >
                Set Fallback
              </button>
            </div>
          </div>

          {/* Paid fallback safeguard & optional OpenRouter metadata */}
          <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[12px] font-medium text-[#E4E4EA]">
                  Allow paid fallback when free primary fails
                </div>
                <p className="mt-0.5 text-[11px] text-[#6E6E7A]">
                  Default OFF — prevents silent switching from a free model to a paid model without your consent.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(overview?.preferences.allowPaidFallback)}
                disabled={savingPrefs}
                onClick={() =>
                  void handleSavePreferences({
                    allowPaidFallback: !overview?.preferences.allowPaidFallback,
                    skipValidation: true,
                  })
                }
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  overview?.preferences.allowPaidFallback ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
                }`}
              >
                <span
                  className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
                    overview?.preferences.allowPaidFallback ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-[1fr_1fr_auto]">
              <label className="block">
                <span className="text-[11px] text-[#8B8B96]">OpenRouter App Name (optional)</span>
                <input
                  type="text"
                  value={appNameInput}
                  onChange={(e) => setAppNameInput(e.target.value)}
                  placeholder="JARVIS"
                  className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#8B8B96]">OpenRouter Site URL (optional)</span>
                <input
                  type="url"
                  value={siteUrlInput}
                  onChange={(e) => setSiteUrlInput(e.target.value)}
                  placeholder="https://example.com"
                  className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={savingPrefs}
                  onClick={() =>
                    void handleSavePreferences({
                      openRouterAppName: appNameInput,
                      openRouterSiteUrl: siteUrlInput,
                      skipValidation: true,
                    })
                  }
                  className="w-full rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40 whitespace-nowrap sm:w-auto"
                >
                  Save headers
                </button>
              </div>
            </div>
          </div>

          {/* Optional Per-task Overrides */}
          {showTaskRouting && overview && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/[0.06] bg-[#08080B] p-4 sm:grid-cols-2">
              {overview.taskCategories.map((cat) => {
                const value = overview.preferences.taskModels[cat.key] ?? '';
                return (
                  <label key={cat.key} className="block">
                    <span className="text-[11px] font-medium text-[#C4C4CE]">{cat.label}</span>
                    <span className="block text-[10px] text-[#6E6E7A]">{cat.description}</span>
                    <input
                      type="text"
                      defaultValue={value}
                      placeholder={`Inherit primary (${primaryModel})`}
                      onBlur={(e) => {
                        const next = e.target.value.trim();
                        if (next !== value) {
                          void handleSavePreferences({
                            taskModels: { [cat.key]: next },
                          });
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-2.5 py-1.5 font-mono text-[11px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                    />
                  </label>
                );
              })}
            </div>
          )}

          {/* Model Catalog Browser */}
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E7A]" />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={`Browse ${catalogTotal > 0 ? catalogTotal : ''} models by name or provider…`}
                  className="w-full rounded-lg border border-white/[0.08] bg-[#08080B] py-2 pl-9 pr-3 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden text-[11px] text-[#6E6E7A] md:inline whitespace-nowrap">
                  {catalogAccountScoped ? 'Account catalog' : 'Public catalog'}
                </span>
                <button
                  type="button"
                  disabled={catalogLoading}
                  onClick={() =>
                    void loadCatalog({
                      q: modelSearch.trim() || undefined,
                      pricing: pricingFilter,
                      vision: capVision || undefined,
                      tools: capTools || undefined,
                      reasoning: capReasoning || undefined,
                      json: capJson || undefined,
                      coding: capCoding || undefined,
                      refresh: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(['all', 'free', 'paid'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setPricingFilter(tier)}
                  className={`rounded-md border px-2.5 py-1 capitalize transition-colors ${
                    pricingFilter === tier
                      ? 'border-[#7C3AED]/60 bg-[#7C3AED]/15 text-[#EDE9FE]'
                      : 'border-white/[0.08] text-[#8B8B96] hover:text-[#F2F2F5]'
                  }`}
                >
                  {tier === 'all' ? 'All tiers' : tier}
                </button>
              ))}
              {[
                { label: 'Reasoning', active: capReasoning, toggle: () => setCapReasoning((v) => !v) },
                { label: 'Coding', active: capCoding, toggle: () => setCapCoding((v) => !v) },
                { label: 'Vision', active: capVision, toggle: () => setCapVision((v) => !v) },
                { label: 'Tools', active: capTools, toggle: () => setCapTools((v) => !v) },
                { label: 'JSON', active: capJson, toggle: () => setCapJson((v) => !v) },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={chip.toggle}
                  className={`rounded-md border px-2.5 py-1 transition-colors ${
                    chip.active
                      ? 'border-white/[0.3] bg-white/[0.1] text-[#F2F2F5]'
                      : 'border-white/[0.08] text-[#8B8B96] hover:text-[#F2F2F5]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="max-h-[280px] overflow-y-auto rounded-xl border border-white/[0.06] bg-[#08080B] divide-y divide-white/[0.05]">
              {catalog.length === 0 ? (
                <div className="p-6 text-center text-[12px] text-[#6E6E7A]">
                  {catalogLoading ? 'Loading OpenRouter catalog…' : 'No models match your search.'}
                </div>
              ) : (
                catalog.slice(0, 80).map((m) => {
                  const isPrimary = primaryModel === m.id;
                  const isFallback = fallbackModel === m.id;
                  return (
                    <div
                      key={m.id}
                      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between hover:bg-white/[0.02]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-[12px] font-medium text-[#F2F2F5]">
                            {m.name}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              m.isFree
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-white/[0.08] text-[#C4C4CE]'
                            }`}
                          >
                            {m.isFree ? 'Free' : 'Paid'}
                          </span>
                          {m.supportsTools && (
                            <span className="rounded px-1.5 py-0.5 text-[10px] bg-white/[0.06] text-[#A1A1AA]">
                              Tools
                            </span>
                          )}
                          {m.supportsStructuredOutput && (
                            <span className="rounded px-1.5 py-0.5 text-[10px] bg-white/[0.06] text-[#A1A1AA]">
                              JSON
                            </span>
                          )}
                          {m.supportsVision && (
                            <span className="rounded px-1.5 py-0.5 text-[10px] bg-white/[0.06] text-[#A1A1AA]">
                              Vision
                            </span>
                          )}
                          {m.supportsReasoning && (
                            <span className="rounded px-1.5 py-0.5 text-[10px] bg-[#7C3AED]/20 text-[#DDD6FE]">
                              Reasoning
                            </span>
                          )}
                          {m.supportsAudio && (
                            <span className="rounded px-1.5 py-0.5 text-[10px] bg-white/[0.06] text-[#A1A1AA]">
                              Audio
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#6E6E7A]">
                          <span>{m.provider}</span>
                          <span>·</span>
                          <span className="truncate">{m.id}</span>
                          {m.contextLength > 0 && (
                            <span>· {Math.round(m.contextLength / 1000)}k ctx</span>
                          )}
                          <span>
                            · In {formatPrice(m.promptPricePerMillion)} / Out{' '}
                            {formatPrice(m.completionPricePerMillion)}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={savingPrefs || isPrimary}
                          onClick={() => void handleSavePreferences({ primaryModel: m.id })}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            isPrimary
                              ? 'bg-[#7C3AED]/25 text-[#EDE9FE]'
                              : 'border border-white/[0.1] text-[#C4C4CE] hover:border-white/[0.25]'
                          }`}
                        >
                          {isPrimary ? 'Primary' : 'Use Primary'}
                        </button>
                        <button
                          type="button"
                          disabled={savingPrefs || isFallback}
                          onClick={() => void handleSavePreferences({ fallbackModel: m.id })}
                          className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                            isFallback
                              ? 'bg-white/[0.1] text-[#F2F2F5]'
                              : 'border border-white/[0.08] text-[#8B8B96] hover:text-[#F2F2F5]'
                          }`}
                        >
                          {isFallback ? 'Fallback' : 'Fallback'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. ElevenLabs Card */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
              <AudioLines className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] font-medium text-[#F2F2F5]">ElevenLabs Voice</h3>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    elStatus?.configured
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {elStatus?.configured ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      Connected
                    </>
                  ) : (
                    'Optional · Not configured'
                  )}
                </span>
                {elStatus?.source === 'vault' && (
                  <span className="text-[11px] text-[#6E6E7A]">Encrypted vault</span>
                )}
              </div>
              <p className="mt-1 text-[12px] text-[#8B8B96]">
                Optional neural TTS for a deep, composed, British-influenced male voice supporting English and Hindi. Falls back gracefully to local browser speech if unset.
              </p>
              {elStatus?.maskedKey && (
                <p className="mt-1.5 font-mono text-[12px] text-[#C4C4CE]">
                  Key: {elStatus.maskedKey}
                </p>
              )}
              {elStatus?.lastError && (
                <p className="mt-1 text-[11px] text-red-300">{elStatus.lastError}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setModalProvider('elevenlabs')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] font-medium text-[#050507] hover:bg-white"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {elStatus?.source === 'vault' ? 'Change Key' : 'Add Key'}
            </button>
            <button
              type="button"
              disabled={!elStatus?.configured || testingProvider === 'elevenlabs'}
              onClick={() => void handleTest('elevenlabs')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#E4E4EA] hover:border-white/[0.24] disabled:opacity-40"
            >
              {testingProvider === 'elevenlabs' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              Test Connection
            </button>
            {elStatus?.source === 'vault' && (
              <button
                type="button"
                disabled={removingProvider === 'elevenlabs'}
                onClick={() => void handleRemove('elevenlabs')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 px-3 py-1.5 text-[12px] text-red-300 hover:bg-red-950/30 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>

        {feedback?.provider === 'elevenlabs' && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-[12px] ${
              feedback.ok
                ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                : 'border-red-500/25 bg-red-950/20 text-red-200'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Voice ID / Library & Preview */}
        <div className="grid grid-cols-1 gap-4 border-t border-white/[0.06] pt-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-2">
            <span className="text-[12px] text-[#A1A1AA]">Voice selection</span>
            {elVoices.length > 0 ? (
              <select
                value={elVoiceInput}
                onChange={(e) => {
                  setElVoiceInput(e.target.value);
                  void handleSavePreferences({ elevenLabsVoiceId: e.target.value });
                }}
                className="w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
              >
                {elVoices.map((v) => (
                  <option key={v.voiceId} value={v.voiceId}>
                    {v.name}
                    {v.accent ? ` — ${v.accent}` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={elVoiceInput}
                  onChange={(e) =>
                    setElVoiceInput(e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48))
                  }
                  placeholder="Voice ID (default: Daniel / British deep male)"
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                />
                <button
                  type="button"
                  disabled={savingPrefs || !elVoiceInput.trim()}
                  onClick={() =>
                    void handleSavePreferences({ elevenLabsVoiceId: elVoiceInput.trim() })
                  }
                  className="rounded-lg border border-white/[0.12] px-3 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                >
                  Save ID
                </button>
              </div>
            )}
          </div>

          <div className="flex items-end">
            <button
              type="button"
              disabled={!elStatus?.configured}
              onClick={() => void handlePreviewElevenLabs()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3.5 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40 whitespace-nowrap"
            >
              {previewingEl ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Preview voice
                </>
              )}
            </button>
          </div>
        </div>

        {/* ElevenLabs Model ID selector */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex-1 block">
            <span className="text-[12px] text-[#A1A1AA]">ElevenLabs model ID</span>
            <select
              value={elModelInput}
              onChange={(e) => {
                const next = e.target.value;
                setElModelInput(next);
                void handleSavePreferences({ elevenLabsModelId: next, skipValidation: true });
              }}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
            >
              <option value="eleven_flash_v2_5">eleven_flash_v2_5 — Fast &amp; low latency</option>
              <option value="eleven_multilingual_v2">eleven_multilingual_v2 — Rich multilingual</option>
              <option value="eleven_turbo_v2_5">eleven_turbo_v2_5 — Balanced quality &amp; speed</option>
            </select>
          </label>
        </div>

        {/* ElevenLabs Quota */}
        {elUsage?.subscription && (
          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#A1A1AA]">
                Plan: <span className="text-[#F2F2F5] capitalize">{elUsage.subscription.tier}</span> ({elUsage.subscription.status})
              </span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {elUsage.subscription.characterCount.toLocaleString()} /{' '}
                {elUsage.subscription.characterLimit.toLocaleString()} chars ({quotaPercent}%)
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-[#A78BFA] transition-all"
                style={{ width: `${quotaPercent}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* 3 & 4. Local Speech Recognition + Local Text-to-Speech */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
              <Mic className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-[13px] font-medium text-[#F2F2F5]">Local Speech Recognition</h3>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                    sttSupported
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {sttSupported ? 'Available' : 'Unavailable'}
                </span>
              </div>
              <p className="text-[11px] text-[#6E6E7A]">No API key required</p>
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-[#8B8B96]">
            Uses browser Web Speech recognition (English &amp; Hindi). Standby wake-word listening stays strictly local and never streams audio to any AI API.
          </p>
        </section>

        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
                <Volume2 className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-[13px] font-medium text-[#F2F2F5]">Local Text-to-Speech</h3>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                      ttsSupported
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {ttsSupported ? 'Available' : 'Unavailable'}
                  </span>
                </div>
                <p className="text-[11px] text-[#6E6E7A]">Automatic zero-cost fallback</p>
              </div>
            </div>
            <button
              type="button"
              disabled={!ttsSupported}
              onClick={() => void handlePreviewBrowserTts()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40"
            >
              {previewingBrowser ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3" />}
              Test
            </button>
          </div>
          <p className="text-[12px] leading-relaxed text-[#8B8B96]">
            Speaks replies using your system voices whenever ElevenLabs is not configured or unavailable, with subtle emotional pace and warmth modulation.
          </p>
        </section>
      </div>

      {/* 5. Future Integrations Card */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#8B8B96]">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">Future Integrations</h3>
            <p className="text-[12px] text-[#8B8B96]">
              Planned connector boundaries—not yet connected in this build.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {FUTURE_INTEGRATION_CATALOG.map((item) => (
            <div
              key={item.name}
              className="rounded-xl border border-white/[0.05] bg-[#08080B] px-3.5 py-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[#C4C4CE] capitalize">
                  {item.name.replace('-', ' ')}
                </span>
                <Sparkles className="h-3 w-3 text-[#4E4E5A]" />
              </div>
              <p className="mt-1 text-[11px] leading-snug text-[#6E6E7A]">{item.summary}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Security & Desktop Credential Storage Note */}
      <section className="flex items-start gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 text-[12px] leading-relaxed text-[#8B8B96]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#A78BFA]" />
        <div>
          <span className="font-medium text-[#C4C4CE]">Credential storage architecture: </span>
          {overview?.storage.mode ?? 'Encrypted server-side vault'} ({overview?.storage.encryption ?? 'AES-256-GCM'}). Keys are never exposed to the browser, logged, or placed in localStorage. For future Windows 11 desktop distribution, the same <code className="font-mono text-[#C4C4CE]">ICredentialVault</code> contract maps directly to Windows Credential Manager / DPAPI.
        </div>
      </section>

      <ApiKeyModal
        open={modalProvider !== null}
        provider={modalProvider ?? 'openrouter'}
        providerLabel={modalProvider === 'elevenlabs' ? 'ElevenLabs' : 'OpenRouter'}
        initialVoiceId={modalProvider === 'elevenlabs' ? elVoiceInput : ''}
        isReplacing={
          modalProvider ? overview?.providers[modalProvider].source === 'vault' : false
        }
        onClose={() => setModalProvider(null)}
        onSaved={(result) => {
          setModalProvider(null);
          setFeedback({
            provider: result.provider,
            ok: true,
            message: `${result.provider === 'openrouter' ? 'OpenRouter' : 'ElevenLabs'} key saved securely (${result.maskedKey ?? 'masked'}).`,
          });
          void loadAll();
          onCredentialsChanged?.();
        }}
      />
    </div>
  );
};
