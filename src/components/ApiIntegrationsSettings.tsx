import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Brain,
  CheckCircle2,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  Play,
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
  fetchNativeVoiceEngineStatus,
  fetchOpenRouterUsage,
  removeProviderApiKey,
  testProviderConnection,
  updateAiPreferencesWithWarnings,
  type CredentialsOverview,
  type NativeVoiceEngineStatus,
  type UpdatePreferencesPatch,
} from '../services/aiClient';
import type { CredentialProviderId } from '../services/credentialVaultContract';
import { FUTURE_INTEGRATION_CATALOG } from '../services/contracts';
import {
  browserTtsPreviewService,
  nativeVoicePreviewPlayer,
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

export const ApiIntegrationsSettings: React.FC<ApiIntegrationsSettingsProps> = ({
  settings,
  currentEmotion,
  onOpenSetupWizard,
  onCredentialsChanged,
}) => {
  const [overview, setOverview] = useState<CredentialsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [modalProvider, setModalProvider] = useState<'openrouter' | null>(null);
  const [testingProvider, setTestingProvider] = useState<'openrouter' | null>(null);
  const [removingProvider, setRemovingProvider] = useState<'openrouter' | null>(null);
  const [feedback, setFeedback] = useState<{
    provider: CredentialProviderId | 'prefs' | 'native-voice';
    ok: boolean;
    message: string;
  } | null>(null);

  const [appNameInput, setAppNameInput] = useState('JARVIS');
  const [siteUrlInput, setSiteUrlInput] = useState('');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [orUsage, setOrUsage] = useState<Awaited<ReturnType<typeof fetchOpenRouterUsage>> | null>(
    null,
  );

  const [nativeStatus, setNativeStatus] = useState<NativeVoiceEngineStatus | null>(null);
  const [previewingNative, setPreviewingNative] = useState(false);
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
      setAppNameInput(data.preferences.openRouterAppName || 'JARVIS');
      setSiteUrlInput(data.preferences.openRouterSiteUrl || '');

      await Promise.all([
        fetchOpenRouterUsage()
          .then(setOrUsage)
          .catch(() => null),
        fetchNativeVoiceEngineStatus()
          .then(setNativeStatus)
          .catch(() => null),
      ]);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load API & Integrations settings.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    return () => {
      nativeVoicePreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
    };
  }, []);

  const handleTest = async (provider: 'openrouter') => {
    setTestingProvider(provider);
    setFeedback(null);
    try {
      const res = await testProviderConnection(provider);
      setFeedback({
        provider,
        ok: true,
        message: `OpenRouter connection verified${(res.info as { label?: string } | undefined)?.label ? ` (${(res.info as { label?: string }).label})` : ''}.`,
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

  const handleRemove = async (provider: 'openrouter') => {
    setRemovingProvider(provider);
    setFeedback(null);
    try {
      await removeProviderApiKey(provider);
      setFeedback({
        provider,
        ok: true,
        message:
          'OpenRouter key removed from encrypted vault. Your conversations, memory, and projects were preserved.',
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
      const { preferences: updated } = await updateAiPreferencesWithWarnings(patch);
      setOverview((prev) => (prev ? { ...prev, preferences: updated } : prev));
      setFeedback({
        provider: 'prefs',
        ok: true,
        message: 'OpenRouter request headers saved.',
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

  const handlePreviewNativeVoice = async () => {
    if (previewingNative) {
      nativeVoicePreviewPlayer.cancel();
      setPreviewingNative(false);
      return;
    }
    setPreviewingNative(true);
    const result = await nativeVoicePreviewPlayer.speak(
      'Good evening. I am JARVIS, speaking through the local neural voice engine.',
      {
        profileId: settings.nativeVoiceProfileId,
        emotion: settings.emotionalVoiceDelivery ? currentEmotion : 'neutral',
        emotionalDeliveryEnabled: settings.emotionalVoiceDelivery,
        language: settings.preferredLanguage,
        hinglishSwitching: settings.hinglishSwitching,
        speed: settings.speechPace,
        pitchSemitones: settings.voicePitchSemitones,
        expressiveness: settings.voiceExpressiveness,
        intensity: settings.voiceIntensity,
        volume: settings.voiceVolume,
        effects: settings.voiceEffects,
      },
    );
    setPreviewingNative(false);
    if (!result.ok && result.error && result.error !== 'Cancelled.' && result.error !== 'Superseded.') {
      setFeedback({
        provider: 'native-voice',
        ok: false,
        message: result.error,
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
      'Good evening. Local browser speech synthesis is active as an optional manual fallback.',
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

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-12 text-[13px] text-[#8B8B96]">
        <Loader2 className="h-4 w-4 animate-spin text-[#A78BFA]" />
        <span>Loading AI Connections…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header strip + Setup Wizard launch */}
      <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[15px] font-medium text-[#F2F2F5]">
            OpenRouter Gateway &amp; Local Engines
          </h2>
          <p className="mt-1 max-w-[62ch] text-[12px] leading-relaxed text-[#8B8B96]">
            JARVIS uses OpenRouter as its sole cloud AI gateway. All model selection, specialist brain assignments, and fallbacks are managed automatically in <span className="text-[#C4C4CE]">Settings → Model Intelligence</span>—no manual model pickers required.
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

      {/* 1. OpenRouter Key Card */}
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
                Sole cloud AI gateway ({overview?.openRouterBaseUrl ?? 'https://openrouter.ai/api/v1'}). Powers all 14 specialist brains under JARVIS Core with Free-Only protection enabled by default.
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

        {/* Usage & Balance */}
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

        {/* Autonomous Routing Notice + Optional Attribution Headers */}
        <div className="space-y-4 rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
          <div className="flex items-start gap-2.5 text-[12px] text-[#A1A1AA]">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-400" />
            <span>
              <strong className="font-medium text-[#F2F2F5]">Autonomous routing active.</strong>{' '}
              Manual model selection has been replaced by JARVIS Core&apos;s autonomous assignment engine. View health checks, active brain models, latency stats, and OpenRouter media capability discovery in the <span className="text-[#EDE9FE]">Model Intelligence</span> tab.
            </span>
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
      </section>

      {/* 2 & 3. Local Native Voice Engine + Local Speech Recognition */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
                <Volume2 className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-[13px] font-medium text-[#F2F2F5]">Native Voice Engine (Local)</h3>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                      nativeStatus?.offlineReady
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : nativeStatus?.installed
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-white/[0.06] text-[#8B8B96]'
                    }`}
                  >
                    {nativeStatus?.offlineReady
                      ? 'Offline ready'
                      : nativeStatus?.installed
                        ? 'Partial cache'
                        : 'Not installed'}
                  </span>
                </div>
                <p className="text-[11px] text-[#6E6E7A]">
                  {nativeStatus?.engineLabel ?? 'Kokoro-82M ONNX'} · No API key required
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!nativeStatus?.installed}
              onClick={() => void handlePreviewNativeVoice()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40"
            >
              {previewingNative ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3" />}
              Test
            </button>
          </div>
          <p className="text-[12px] leading-relaxed text-[#8B8B96]">
            Original synthetic JARVIS voice identity powered locally by Kokoro-82M ONNX (Apache 2.0) with 15 speaking styles and Web Audio DSP controls. Manage downloads, blends, and custom voice recordings in <span className="text-[#C4C4CE]">Settings → Voice Intelligence</span>.
          </p>
          {feedback?.provider === 'native-voice' && (
            <div className="rounded-lg border border-red-500/25 bg-red-950/20 px-3 py-2 text-[11px] text-red-200">
              {feedback.message}
            </div>
          )}
          <div className="flex items-center justify-between border-t border-white/[0.05] pt-2.5 text-[11px] text-[#6E6E7A]">
            <span>
              Manual browser fallback:{' '}
              <span className={ttsSupported ? 'text-[#C4C4CE]' : 'text-amber-300'}>
                {ttsSupported ? 'Available' : 'Unavailable'}
              </span>
            </span>
            <button
              type="button"
              disabled={!ttsSupported}
              onClick={() => void handlePreviewBrowserTts()}
              className="inline-flex items-center gap-1 text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-40"
            >
              {previewingBrowser ? <Square className="h-2.5 w-2.5 fill-current" /> : <Play className="h-2.5 w-2.5" />}
              Test browser voice
            </button>
          </div>
        </section>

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
      </div>

      {/* 4. Future Integrations Card */}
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

      {/* Security Note */}
      <section className="flex items-start gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 text-[12px] leading-relaxed text-[#8B8B96]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#A78BFA]" />
        <div>
          <span className="font-medium text-[#C4C4CE]">Credential storage architecture: </span>
          {overview?.storage.mode ?? 'Encrypted server-side vault'} ({overview?.storage.encryption ?? 'AES-256-GCM'}). Keys are never exposed to the browser, logged, or placed in localStorage.
        </div>
      </section>

      <ApiKeyModal
        open={modalProvider !== null}
        provider="openrouter"
        providerLabel="OpenRouter"
        isReplacing={overview?.providers.openrouter.source === 'vault'}
        onClose={() => setModalProvider(null)}
        onSaved={(result) => {
          setModalProvider(null);
          setFeedback({
            provider: result.provider,
            ok: true,
            message: `OpenRouter key saved securely (${result.maskedKey ?? 'masked'}).`,
          });
          void loadAll();
          onCredentialsChanged?.();
        }}
      />
    </div>
  );
};
