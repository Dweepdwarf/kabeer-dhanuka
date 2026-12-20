import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Brain,
  Camera,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchCredentialsOverview,
  fetchDatabaseStatus,
  fetchNativeVoiceEngineStatus,
  fetchOpenRouterCatalog,
  installNativeVoiceModel,
  saveNeonCredentials,
  saveProviderApiKey,
  testNeonConnection,
  testProviderConnection,
  updateAiPreferencesWithWarnings,
  type DatabaseStatusResponse,
  type NativeVoiceEngineStatus,
} from '../services/aiClient';
import type { OpenRouterModelInfo } from '../services/modelManager';
import { visionOrchestrator } from '../services/vision/VisionOrchestrator';
import { startCameraForJarvis, stopCameraForJarvis } from '../services/vision/cameraConversation';
import { reconfigureAiSystemClient } from '../services/multiBrainClient';
import type { AiSystemRegistry } from '../types/multiBrain';
import {
  browserTtsPreviewService,
  nativeVoicePreviewPlayer,
} from '../services/voiceOrchestrator';
import {
  DEFAULT_NATIVE_VOICE_PROFILE_ID,
  getNativeVoiceProfile,
  NATIVE_VOICE_PROFILES,
} from '../services/voiceProfiles';
import type { EmotionKey, JarvisSettings } from '../types/jarvis';

interface SetupWizardProps {
  open: boolean;
  settings: JarvisSettings;
  currentEmotion: EmotionKey;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onClose: (dismissed: boolean) => void;
  onComplete: () => void;
}

const TOTAL_STEPS = 6;

const STEP_LABELS = [
  'OpenRouter Key',
  'Autonomous Setup',
  'Neon Database',
  'Native Voice',
  'Camera',
  'Summary',
];

function formatPrice(val: number | null): string {
  if (val === null) return '—';
  if (val === 0) return 'Free';
  return `$${val < 0.01 ? val.toFixed(4) : val.toFixed(2)}/1M`;
}

export const SetupWizard: React.FC<SetupWizardProps> = ({
  open,
  settings,
  currentEmotion,
  onUpdateSettings,
  onClose,
  onComplete,
}) => {
  const [step, setStep] = useState(0);

  // Step 1: OpenRouter
  const [orKey, setOrKey] = useState('');
  const [showOrKey, setShowOrKey] = useState(false);
  const [orConfigured, setOrConfigured] = useState(false);
  const [orMasked, setOrMasked] = useState<string | null>(null);
  const [orSource, setOrSource] = useState<string>('none');
  const [orBusy, setOrBusy] = useState(false);
  const [orMessage, setOrMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Step 2: Live Model Catalog
  const [catalog, setCatalog] = useState<OpenRouterModelInfo[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogAccountScoped, setCatalogAccountScoped] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [pricingFilter, setPricingFilter] = useState<'all' | 'free' | 'paid'>('all');
  const [capTools, setCapTools] = useState(false);
  const [capVision, setCapVision] = useState(false);
  const [capReasoning, setCapReasoning] = useState(false);
  const [capJson, setCapJson] = useState(false);
  const [selectedPrimary, setSelectedPrimary] = useState('openrouter/free');
  const [selectedFallback, setSelectedFallback] = useState('openrouter/free');
  const [allowPaidFallback, setAllowPaidFallback] = useState(false);
  const [manualModelId, setManualModelId] = useState('');
  const [savingModel, setSavingModel] = useState(false);
  const [modelMessage, setModelMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiSystemReg, setAiSystemReg] = useState<AiSystemRegistry | null>(null);

  // Step 3: Personal Neon Database (optional)
  const [dbStatus, setDbStatus] = useState<DatabaseStatusResponse | null>(null);
  const [neonUrl, setNeonUrl] = useState('');
  const [showNeonUrl, setShowNeonUrl] = useState(false);
  const [neonBusy, setNeonBusy] = useState(false);
  const [neonMessage, setNeonMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Step 5: Camera permission test (optional; the camera never turns on by itself)
  const [camTest, setCamTest] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [camMessage, setCamMessage] = useState<string>('');

  const handleCameraTest = async () => {
    setCamTest('testing');
    setCamMessage('');
    const started = await startCameraForJarvis();
    if (!started.ok) {
      setCamTest('error');
      setCamMessage(started.reply);
      return;
    }
    const video = await visionOrchestrator.getCaptureVideo();
    const dims = video ? `${video.videoWidth}×${video.videoHeight}` : null;
    stopCameraForJarvis();
    if (dims) {
      setCamTest('ok');
      setCamMessage(`Camera works (${dims}). It has been switched off again.`);
    } else {
      setCamTest('error');
      setCamMessage('The camera opened but no picture arrived. Close other apps that use the webcam and try again.');
    }
  };

  // Step 4: Local Native Voice Engine
  const [nativeStatus, setNativeStatus] = useState<NativeVoiceEngineStatus | null>(null);
  const [selectedProfileId, setSelectedProfileId] = useState(
    settings.nativeVoiceProfileId || DEFAULT_NATIVE_VOICE_PROFILE_ID,
  );
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewingBrowser, setPreviewingBrowser] = useState(false);

  const loadInitialState = useCallback(async () => {
    try {
      const [creds, db, voiceStatus] = await Promise.all([
        fetchCredentialsOverview(),
        fetchDatabaseStatus().catch(() => null),
        fetchNativeVoiceEngineStatus().catch(() => null),
      ]);
      setOrConfigured(creds.providers.openrouter.configured);
      setOrMasked(creds.providers.openrouter.maskedKey);
      setOrSource(creds.providers.openrouter.source);
      setSelectedPrimary(creds.preferences.primaryModel || 'openrouter/free');
      setSelectedFallback(creds.preferences.fallbackModel || 'openrouter/free');
      setAllowPaidFallback(Boolean(creds.preferences.allowPaidFallback));
      if (creds.preferences.nativeVoiceProfileId) {
        setSelectedProfileId(creds.preferences.nativeVoiceProfileId);
      }
      if (db) setDbStatus(db);
      if (voiceStatus) setNativeStatus(voiceStatus);
    } catch {
      // Keep default state cleanly
    }
  }, []);

  const loadModels = useCallback(
    async (refresh = false) => {
      setCatalogLoading(true);
      setCatalogError(null);
      try {
        const res = await fetchOpenRouterCatalog({
          q: modelSearch.trim() || undefined,
          pricing: pricingFilter,
          tools: capTools || undefined,
          vision: capVision || undefined,
          reasoning: capReasoning || undefined,
          json: capJson || undefined,
          refresh,
        });
        setCatalog(res.models);
        setCatalogTotal(res.total);
        setCatalogAccountScoped(res.accountScoped);
      } catch (err) {
        setCatalogError(
          err instanceof Error ? err.message : 'Unable to fetch OpenRouter models right now.',
        );
      } finally {
        setCatalogLoading(false);
      }
    },
    [modelSearch, pricingFilter, capTools, capVision, capReasoning, capJson],
  );

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setOrKey('');
    setNeonUrl('');
    setOrMessage(null);
    setModelMessage(null);
    setNeonMessage(null);
    setVoiceMessage(null);
    void loadInitialState();
  }, [open, loadInitialState]);

  useEffect(() => {
    if (!open || step !== 1) return;
    const timer = window.setTimeout(() => {
      void loadModels(false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, step, loadModels]);

  useEffect(() => {
    return () => {
      nativeVoicePreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
    };
  }, []);

  const primaryIsFree = useMemo(() => {
    if (selectedPrimary === 'openrouter/free' || selectedPrimary.endsWith(':free')) return true;
    const match = catalog.find((m) => m.id === selectedPrimary);
    return match ? match.isFree : false;
  }, [selectedPrimary, catalog]);

  const fallbackIsFree = useMemo(() => {
    if (selectedFallback === 'openrouter/free' || selectedFallback.endsWith(':free')) return true;
    const match = catalog.find((m) => m.id === selectedFallback);
    return match ? match.isFree : false;
  }, [selectedFallback, catalog]);

  const runAutonomousSetup = useCallback(async () => {
    setSavingModel(true);
    setModelMessage(null);
    try {
      const res = await reconfigureAiSystemClient(true);
      setAiSystemReg(res.registry);
      if (res.registry.primaryModel) setSelectedPrimary(res.registry.primaryModel);
      if (res.registry.assignments.reasoning.fallback1) {
        setSelectedFallback(res.registry.assignments.reasoning.fallback1);
      }
      setAllowPaidFallback(!res.registry.freeOnlyEnforced);
      setModelMessage({
        ok: res.registry.modelIntelligenceActive,
        text:
          res.registry.lastHealthNote ||
          `Configured ${res.registry.catalogFreeChatCount} free chat models across all 14 specialist brains.`,
      });
    } catch (err) {
      setModelMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Autonomous model configuration failed.',
      });
    } finally {
      setSavingModel(false);
    }
  }, []);

  if (!open) return null;

  // Step 1 handlers
  const handleTestOpenRouter = async () => {
    setOrBusy(true);
    setOrMessage(null);
    try {
      const res = await testProviderConnection('openrouter', orKey.trim() || undefined);
      const info = res.info as { isFreeTier?: boolean; label?: string } | undefined;
      if (!orKey.trim()) setOrConfigured(true);
      const tierLabel =
        info?.isFreeTier === true ? ' · Free tier account' : info?.label ? ` · ${info.label}` : '';
      setOrMessage({
        ok: true,
        text: `OpenRouter connection verified${tierLabel}.`,
      });
    } catch (err) {
      setOrMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'OpenRouter connection test failed.',
      });
    } finally {
      setOrBusy(false);
    }
  };

  const handleSaveOpenRouter = async () => {
    if (!orKey.trim()) return;
    setOrBusy(true);
    setOrMessage(null);
    try {
      const res = await saveProviderApiKey('openrouter', orKey.trim());
      setOrKey('');
      setOrConfigured(true);
      setOrMasked(res.status.maskedKey);
      setOrSource(res.status.source);
      setOrMessage({
        ok: true,
        text: `Verified and saved securely (${res.status.maskedKey ?? 'masked'}). Running autonomous model setup…`,
      });
      await runAutonomousSetup();
      void loadModels(true);
    } catch (err) {
      setOrMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save OpenRouter API key.',
      });
    } finally {
      setOrBusy(false);
    }
  };

  // Step 2 handlers
  const handleSaveModels = async (patch?: {
    primaryModel?: string;
    fallbackModel?: string;
    allowPaidFallback?: boolean;
  }) => {
    const nextPrimary = (patch?.primaryModel ?? selectedPrimary).trim() || 'openrouter/free';
    const nextFallback = (patch?.fallbackModel ?? selectedFallback).trim() || 'openrouter/free';
    const nextAllowPaid = patch?.allowPaidFallback ?? allowPaidFallback;

    setSavingModel(true);
    setModelMessage(null);
    try {
      const { preferences, validationWarnings } = await updateAiPreferencesWithWarnings({
        primaryModel: nextPrimary,
        fallbackModel: nextFallback,
        allowPaidFallback: nextAllowPaid,
      });
      setSelectedPrimary(preferences.primaryModel);
      setSelectedFallback(preferences.fallbackModel);
      setAllowPaidFallback(preferences.allowPaidFallback);
      setModelMessage({
        ok: true,
        text:
          validationWarnings.length > 0
            ? `Saved (${validationWarnings[0]})`
            : `Saved · Primary: ${preferences.primaryModel} · Fallback: ${preferences.fallbackModel}`,
      });
    } catch (err) {
      setModelMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not validate or save model selection.',
      });
    } finally {
      setSavingModel(false);
    }
  };

  // Step 3 handlers (Neon)
  const handleTestNeon = async () => {
    setNeonBusy(true);
    setNeonMessage(null);
    try {
      const res = await testNeonConnection(neonUrl.trim() || undefined);
      setNeonMessage({
        ok: true,
        text: `Connected to ${res.neon.database ?? 'PostgreSQL'} (${res.neon.latencyMs ?? 0}ms). ${
          res.neon.migrationUpToDate
            ? 'Schema is up to date.'
            : 'Click Connect Database to run schema setup.'
        }`,
      });
    } catch (err) {
      setNeonMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Neon connection test failed.',
      });
    } finally {
      setNeonBusy(false);
    }
  };

  const handleConnectNeon = async () => {
    if (!neonUrl.trim()) return;
    setNeonBusy(true);
    setNeonMessage(null);
    try {
      const res = await saveNeonCredentials(neonUrl.trim());
      setNeonUrl('');
      setDbStatus((prev) => (prev ? { ...prev, neon: res.neon, neonMaskedUrl: res.neonMaskedUrl } : prev));
      setNeonMessage({
        ok: true,
        text: `Personal Neon database connected (${res.neon.tablesPresent?.length ?? 0} tables ready).`,
      });
      const freshDb = await fetchDatabaseStatus().catch(() => null);
      if (freshDb) setDbStatus(freshDb);
    } catch (err) {
      setNeonMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to connect personal Neon database.',
      });
    } finally {
      setNeonBusy(false);
    }
  };

  // Step 4 handlers (Local Native Voice Engine)
  const handleInstallNativeVoice = async () => {
    setVoiceBusy(true);
    setVoiceMessage(null);
    try {
      const updated = await installNativeVoiceModel();
      setNativeStatus(updated);
      setVoiceMessage({
        ok: updated.offlineReady,
        text: updated.offlineReady
          ? `Kokoro-82M model and all ${updated.voicesCached.length} voice vectors cached locally for offline playback.`
          : `Model cached (${updated.voicesMissing.length} voice files still missing).`,
      });
    } catch (err) {
      setVoiceMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to download local voice model.',
      });
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleSelectProfile = async (profileId: string) => {
    setSelectedProfileId(profileId);
    onUpdateSettings({ nativeVoiceProfileId: profileId, voiceOutputProvider: 'native' });
    try {
      await updateAiPreferencesWithWarnings({
        nativeVoiceProfileId: profileId,
        skipValidation: true,
      });
    } catch {
      // Preference persistence failure is non-fatal in wizard preview
    }
  };

  const handlePreviewNativeVoice = async () => {
    if (previewing) {
      nativeVoicePreviewPlayer.cancel();
      setPreviewing(false);
      return;
    }
    browserTtsPreviewService.cancel();
    setPreviewingBrowser(false);
    setPreviewing(true);
    setVoiceMessage(null);
    const result = await nativeVoicePreviewPlayer.speak(
      'Good evening. I am JARVIS. My local neural voice engine is ready.',
      {
        profileId: selectedProfileId,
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
    setPreviewing(false);
    if (!result.ok && result.error && result.error !== 'Cancelled.' && result.error !== 'Superseded.') {
      setVoiceMessage({ ok: false, text: result.error });
    } else if (result.ok && result.meta) {
      setVoiceMessage({
        ok: true,
        text: `Synthesized locally in ${result.meta.synthMs} ms (${(result.meta.durationMs / 1000).toFixed(2)}s audio, ${result.meta.rtf.toFixed(2)}x RTF).`,
      });
    }
  };

  const handlePreviewBrowserFallback = async () => {
    if (previewingBrowser) {
      browserTtsPreviewService.cancel();
      setPreviewingBrowser(false);
      return;
    }
    nativeVoicePreviewPlayer.cancel();
    setPreviewing(false);
    setPreviewingBrowser(true);
    await browserTtsPreviewService.speak(
      'This is your browser speech synthesis manual fallback.',
      {
        rate: settings.speechPace,
        pitch: 0.96,
        volume: settings.voiceVolume,
        lang: settings.preferredLanguage === 'auto' ? 'en-GB' : settings.preferredLanguage,
      },
    );
    setPreviewingBrowser(false);
  };

  const localDbReady = Boolean(dbStatus?.local?.persistent);
  const overallReady = orConfigured && localDbReady;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="JARVIS First-Launch Setup Wizard"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0B0F] shadow-2xl">
        {/* Header / Progress */}
        <div className="flex items-start justify-between border-b border-white/[0.06] px-6 py-4">
          <div className="min-w-0">
            <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#A78BFA]">
              Step {step + 1} of {TOTAL_STEPS} · {STEP_LABELS[step]}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {STEP_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setStep(idx)}
                  aria-label={`Go to step ${idx + 1}: ${label}`}
                  className="group flex flex-col items-start gap-1"
                >
                  <div
                    className={`h-1 w-14 rounded-full transition-colors sm:w-20 ${
                      idx <= step ? 'bg-[#7C3AED]' : 'bg-white/[0.1] group-hover:bg-white/[0.2]'
                    }`}
                  />
                  <span
                    className={`text-[10px] ${
                      idx === step ? 'text-[#EDE9FE]' : 'text-[#6E6E7A]'
                    }`}
                  >
                    {label}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label="Skip setup wizard"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] text-[#8B8B96] hover:bg-white/[0.05] hover:text-[#F2F2F5]"
          >
            Skip
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* STEP 1: AI Provider (OpenRouter) */}
          {step === 0 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Brain className="h-5 w-5 text-[#A78BFA]" />
                  <div>
                    <h2 className="text-[18px] font-medium text-[#F2F2F5]">
                      Connect your OpenRouter account
                    </h2>
                    <p className="text-[12px] text-[#8B8B96]">
                      Required for AI chat &amp; reasoning. Use your own free or paid OpenRouter API key.
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    orConfigured
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {orConfigured ? 'Connected' : 'Not configured'}
                </span>
              </div>

              {orConfigured && (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 px-4 py-2.5 text-[12px] text-emerald-200">
                  Saved key: <span className="font-mono">{orMasked ?? 'active'}</span> (
                  {orSource === 'env' ? 'server environment' : 'encrypted vault'}). Enter a new key below to replace it, or continue to Model Selection.
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#A1A1AA]">OpenRouter API key</span>
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#C4B5FD] hover:text-[#EDE9FE]"
                  >
                    Create account &amp; get key
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="relative">
                  <input
                    type={showOrKey ? 'text' : 'password'}
                    autoComplete="off"
                    value={orKey}
                    onChange={(e) => setOrKey(e.target.value)}
                    placeholder="sk-or-v1-..."
                    className="w-full rounded-xl border border-white/[0.1] bg-[#14141B] py-2.5 pl-3.5 pr-10 font-mono text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOrKey((v) => !v)}
                    aria-label={showOrKey ? 'Hide API key' : 'Show API key'}
                    className="absolute inset-y-0 right-2 flex items-center px-1.5 text-[#6E6E7A] hover:text-[#F2F2F5]"
                  >
                    {showOrKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={orBusy || (!orKey.trim() && !orConfigured)}
                  onClick={() => void handleTestOpenRouter()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                >
                  {orBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Test Connection
                </button>
                <button
                  type="button"
                  disabled={orBusy || !orKey.trim()}
                  onClick={() => void handleSaveOpenRouter()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                >
                  {orBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save securely
                </button>
              </div>

              {orMessage && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] ${
                    orMessage.ok
                      ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                      : 'border-red-500/25 bg-red-950/20 text-red-200'
                  }`}
                >
                  {orMessage.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{orMessage.text}</span>
                </div>
              )}

              <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11px] text-[#8B8B96]">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
                <span>
                  Your API key is encrypted server-side with AES-256-GCM and never stored in browser localStorage.
                </span>
              </div>
            </div>
          )}

          {/* STEP 2: One-Key Autonomous AI Setup */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-medium text-[#F2F2F5]">
                    Autonomous AI configuration
                  </h2>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    No manual model selection needed. JARVIS discovers live free OpenRouter models, assigns all 14 specialist brains, sets up backups, and keeps Free-Only mode ON by default.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingModel || !orConfigured}
                  onClick={() => void runAutonomousSetup()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#7C3AED] px-3 py-2 text-[12px] font-medium text-white hover:bg-[#6D28D9] disabled:opacity-40"
                >
                  {savingModel ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  {aiSystemReg ? 'Reconfigure AI System' : 'Auto-Configure'}
                </button>
              </div>

              <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-[#08080B] px-4">
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">OpenRouter Connection</span>
                  <span className={orConfigured ? 'text-emerald-300 font-medium' : 'text-amber-300'}>
                    {orConfigured ? 'Connected' : 'Pending API key'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Free-Only Protection</span>
                  <span className="text-emerald-300 font-medium">Enabled (zero silent paid fallbacks)</span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Fast Primary Brain</span>
                  <span className="font-mono text-[11px] text-[#F2F2F5]">
                    {aiSystemReg?.fastModel || aiSystemReg?.primaryModel || 'Auto-assigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Advanced Reasoning Brain</span>
                  <span className="font-mono text-[11px] text-[#F2F2F5]">
                    {aiSystemReg?.reasoningModel || aiSystemReg?.assignments?.reasoning?.primaryModel || 'Auto-assigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Coding Brain</span>
                  <span className="font-mono text-[11px] text-[#F2F2F5]">
                    {aiSystemReg?.codingModel || aiSystemReg?.assignments?.coding?.primaryModel || 'Auto-assigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Vision Brain</span>
                  <span className="font-mono text-[11px] text-[#F2F2F5]">
                    {aiSystemReg?.visionModel || 'Auto-assigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Automatic Failover</span>
                  <span className="text-[#D1D1DA]">
                    {aiSystemReg?.fallbackSystemActive
                      ? 'Up to 2 free backups per brain'
                      : 'Ready after auto-configure'}
                  </span>
                </div>
              </div>

              {modelMessage && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[12px] ${
                    modelMessage.ok
                      ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                      : 'border-amber-500/25 bg-amber-950/20 text-amber-200'
                  }`}
                >
                  {modelMessage.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{modelMessage.text}</span>
                </div>
              )}

              <p className="text-[11px] text-[#6E6E78]">
                Inspect all 14 specialist brain assignments, media capabilities, failover logs, and latency stats anytime under Settings → Model Intelligence.
              </p>
            </div>
          )}

          {/* STEP 3: Personal Neon Database (optional) */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Database className="h-5 w-5 text-[#A78BFA]" />
                  <div>
                    <h2 className="text-[18px] font-medium text-[#F2F2F5]">
                      Optional: Personal Neon PostgreSQL
                    </h2>
                    <p className="text-[12px] text-[#8B8B96]">
                      Local SQLite works offline immediately. Connect your own Neon database for cloud memory backup &amp; sync.
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    dbStatus?.neon?.connected
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {dbStatus?.neon?.connected ? 'Connected' : 'Optional'}
                </span>
              </div>

              {dbStatus?.neon?.connected && (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 px-4 py-2.5 text-[12px] text-emerald-200">
                  Connected: <span className="font-mono">{dbStatus.neonMaskedUrl ?? dbStatus.neon.host}</span>
                  {dbStatus.neon.tablesPresent ? ` · ${dbStatus.neon.tablesPresent.length} tables ready` : ''}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#A1A1AA]">Neon PostgreSQL connection string</span>
                  <a
                    href="https://console.neon.tech/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#C4B5FD] hover:text-[#EDE9FE]"
                  >
                    Open Neon Console
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="relative">
                  <input
                    type={showNeonUrl ? 'text' : 'password'}
                    autoComplete="off"
                    value={neonUrl}
                    onChange={(e) => setNeonUrl(e.target.value)}
                    placeholder="postgresql://user:password@ep-...neon.tech/neondb?sslmode=require"
                    className="w-full rounded-xl border border-white/[0.1] bg-[#14141B] py-2.5 pl-3.5 pr-10 font-mono text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNeonUrl((v) => !v)}
                    aria-label={showNeonUrl ? 'Hide connection string' : 'Show connection string'}
                    className="absolute inset-y-0 right-2 flex items-center px-1.5 text-[#6E6E7A] hover:text-[#F2F2F5]"
                  >
                    {showNeonUrl ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={neonBusy || (!neonUrl.trim() && !dbStatus?.neon?.configured)}
                  onClick={() => void handleTestNeon()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                >
                  {neonBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Test Connection
                </button>
                <button
                  type="button"
                  disabled={neonBusy || !neonUrl.trim()}
                  onClick={() => void handleConnectNeon()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                >
                  {neonBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Connect Database
                </button>
              </div>

              {neonMessage && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] ${
                    neonMessage.ok
                      ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                      : 'border-red-500/25 bg-red-950/20 text-red-200'
                  }`}
                >
                  {neonMessage.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{neonMessage.text}</span>
                </div>
              )}

              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-[12px] text-[#8B8B96] space-y-1.5">
                <div className="font-medium text-[#C4C4CE]">How to get your personal Neon URL</div>
                <ol className="list-decimal pl-4 space-y-1 text-[11px]">
                  <li>Create a free account at <span className="text-[#C4C4CE]">neon.tech</span> and create a new PostgreSQL project.</li>
                  <li>Copy the pooled or direct PostgreSQL connection string (with <code className="font-mono text-[#C4C4CE]">sslmode=require</code>).</li>
                  <li>Paste it above and click Connect Database — JARVIS encrypts it server-side and creates all memory tables automatically.</li>
                </ol>
              </div>
            </div>
          )}

          {/* STEP 4: Local Native Voice Engine */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <AudioLines className="h-5 w-5 text-[#A78BFA]" />
                  <div>
                    <h2 className="text-[18px] font-medium text-[#F2F2F5]">
                      Local Native Voice Engine
                    </h2>
                    <p className="text-[12px] text-[#8B8B96]">
                      No API key or subscription required. Runs Kokoro-82M ONNX (Apache 2.0) directly on your machine with an original synthetic JARVIS voice identity.
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    nativeStatus?.offlineReady
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : nativeStatus?.installed
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {nativeStatus?.offlineReady
                    ? 'Offline Ready'
                    : nativeStatus?.installed
                      ? 'Partial Cache'
                      : 'Not Installed'}
                </span>
              </div>

              <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-[#08080B] px-4 text-[12px]">
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[#8B8B96]">Engine</span>
                  <span className="text-[#F2F2F5]">
                    {nativeStatus?.engineLabel ?? 'Kokoro-82M ONNX'} ({nativeStatus?.dtype ?? 'q8'})
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[#8B8B96]">Compute device</span>
                  <span className="font-mono text-[11px] text-[#D1D1DA]">
                    {nativeStatus?.device?.toUpperCase() ?? 'CPU'}
                    {nativeStatus && !nativeStatus.gpuDetected ? ' (no GPU detected)' : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[#8B8B96]">Cached voices</span>
                  <span className="font-mono text-[11px] text-[#D1D1DA]">
                    {nativeStatus?.voicesCached.length ?? 0} cached
                    {nativeStatus && nativeStatus.voicesMissing.length > 0
                      ? ` · ${nativeStatus.voicesMissing.length} missing`
                      : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[#8B8B96]">Hindi G2P</span>
                  <span className="text-[#D1D1DA]">
                    {nativeStatus?.phonemeEngineHindi === 'espeak-ng'
                      ? 'espeak-ng'
                      : 'Built-in Devanagari G2P'}
                  </span>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-[12px] text-[#A1A1AA]">JARVIS synthetic voice identity</span>
                <select
                  value={selectedProfileId}
                  onChange={(e) => void handleSelectProfile(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
                >
                  {NATIVE_VOICE_PROFILES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.tagline}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={() => void handleInstallNativeVoice()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                >
                  {voiceBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {nativeStatus?.offlineReady ? 'Verify / Refresh Cache' : 'Download Model & Voices'}
                </button>

                <button
                  type="button"
                  disabled={!nativeStatus?.installed}
                  onClick={() => void handlePreviewNativeVoice()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                >
                  {previewing ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      Stop preview
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      Test Native Voice
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handlePreviewBrowserFallback()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] px-3.5 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
                >
                  {previewingBrowser ? (
                    <Square className="h-3 w-3 fill-current" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  Test Browser Fallback
                </button>
              </div>

              {voiceMessage && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] ${
                    voiceMessage.ok
                      ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                      : 'border-red-500/25 bg-red-950/20 text-red-200'
                  }`}
                >
                  {voiceMessage.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{voiceMessage.text}</span>
                </div>
              )}

              <p className="text-[11px] text-[#6E6E78]">
                Fine-tune 15 speaking styles, pitch, expressiveness, subtle metallic DSP FX, Hinglish switching, and consent-gated custom voice recordings anytime under Settings → Voice Intelligence.
              </p>
            </div>
          )}

          {/* STEP 5: Summary & Finish */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#7C3AED]/30 bg-[#7C3AED]/15 text-[#C4B5FD]">
                  <Camera className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[19px] font-medium tracking-[-0.02em] text-[#F2F2F5]">Camera (optional)</h2>
                  <p className="text-[12px] text-[#8B8B96]">
                    Lets JARVIS look when you ask, e.g. "Jarvis, turn on the camera". It never starts by itself and a
                    red "Camera on" badge is always visible while it is live.
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
                <button
                  type="button"
                  onClick={() => void handleCameraTest()}
                  disabled={camTest === 'testing'}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-3.5 py-2 text-[12px] font-medium text-white hover:bg-[#6D28D9] disabled:opacity-50"
                >
                  {camTest === 'testing' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                  Test camera now
                </button>
                {camMessage && (
                  <p className={`mt-3 text-[12px] ${camTest === 'ok' ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {camMessage}
                  </p>
                )}
                <p className="mt-3 text-[11px] text-[#6E6E7A]">
                  Your browser will ask for permission the first time. Allow it, then press the test button. You can skip this.
                </p>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-2xl border ${
                    overallReady
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[19px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
                    {overallReady ? 'JARVIS is ready to launch' : 'Setup summary'}
                  </h2>
                  <p className="text-[12px] text-[#8B8B96]">
                    {overallReady
                      ? 'All core services are ready. You can adjust any option later inside Settings.'
                      : 'You can launch now and add your OpenRouter key anytime in Settings → AI Connections.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                    <Brain className="h-3.5 w-3.5 text-[#A78BFA]" />
                    AI Provider
                  </div>
                  <div className="mt-1.5 text-[13px] font-medium text-[#F2F2F5]">
                    {orConfigured ? `OpenRouter connected (${orMasked ?? 'active'})` : 'Not configured yet'}
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5">
                  <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                    Selected AI Models
                  </div>
                  <div className="mt-1.5 truncate font-mono text-[12px] text-[#F2F2F5]">
                    {selectedPrimary}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-[#8B8B96]">
                    Fallback: {selectedFallback}
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                    <HardDrive className="h-3.5 w-3.5 text-emerald-300" />
                    Local Memory (SQLite)
                  </div>
                  <div className="mt-1.5 text-[13px] font-medium text-[#F2F2F5]">
                    {localDbReady ? 'Active offline storage' : 'Initializing on first write'}
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                    <Database className="h-3.5 w-3.5 text-[#A78BFA]" />
                    Neon Cloud Sync
                  </div>
                  <div className="mt-1.5 text-[13px] font-medium text-[#F2F2F5]">
                    {dbStatus?.neon?.connected ? 'Connected & synced' : 'Skipped (local-only mode)'}
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3.5 sm:col-span-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                        <AudioLines className="h-3.5 w-3.5 text-[#A78BFA]" />
                        Voice Provider
                      </div>
                      <div className="mt-1 text-[13px] font-medium text-[#F2F2F5]">
                        {nativeStatus?.offlineReady
                          ? `Kokoro-82M ONNX (${getNativeVoiceProfile(selectedProfileId).name}) · Offline ready`
                          : nativeStatus?.installed
                            ? `Kokoro-82M ONNX (${getNativeVoiceProfile(selectedProfileId).name}) · Partial cache`
                            : 'Local Kokoro-82M not installed yet (download in Voice Studio)'}
                      </div>
                    </div>
                    <span
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                        overallReady
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {overallReady ? 'Ready' : 'Needs AI key'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/[0.06] px-6 py-4">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-30"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>

          {step < TOTAL_STEPS - 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white"
            >
              {step === 2 || step === 3 || step === 4 ? 'Continue / Skip' : 'Next'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onComplete}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white"
            >
              Finish &amp; open JARVIS
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
