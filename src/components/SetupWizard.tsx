import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Brain,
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
  fetchOpenRouterCatalog,
  saveNeonCredentials,
  saveProviderApiKey,
  testNeonConnection,
  testProviderConnection,
  updateAiPreferencesWithWarnings,
  type DatabaseStatusResponse,
} from '../services/aiClient';
import type { OpenRouterModelInfo } from '../services/modelManager';
import { reconfigureAiSystemClient } from '../services/multiBrainClient';
import type { AiSystemRegistry } from '../types/multiBrain';
import {
  browserTtsPreviewService,
  elevenLabsPreviewPlayer,
  fetchElevenLabsVoices,
  type ElevenLabsVoiceOption,
} from '../services/voiceOrchestrator';
import type { EmotionKey, JarvisSettings } from '../types/jarvis';

interface SetupWizardProps {
  open: boolean;
  settings: JarvisSettings;
  currentEmotion: EmotionKey;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onClose: (dismissed: boolean) => void;
  onComplete: () => void;
}

const TOTAL_STEPS = 5;

const STEP_LABELS = [
  'OpenRouter Key',
  'Autonomous Setup',
  'Neon Database',
  'Voice Setup',
  'Summary',
];

const ELEVENLABS_MODELS = [
  { id: 'eleven_flash_v2_5', label: 'eleven_flash_v2_5 — Fast & low latency' },
  { id: 'eleven_multilingual_v2', label: 'eleven_multilingual_v2 — Rich multilingual' },
  { id: 'eleven_turbo_v2_5', label: 'eleven_turbo_v2_5 — Balanced quality & speed' },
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

  // Step 4: ElevenLabs Voice (optional)
  const [elKey, setElKey] = useState('');
  const [showElKey, setShowElKey] = useState(false);
  const [elConfigured, setElConfigured] = useState(false);
  const [elMasked, setElMasked] = useState<string | null>(null);
  const [elVoiceId, setElVoiceId] = useState(settings.elevenLabsVoiceId || '');
  const [elModelId, setElModelId] = useState('eleven_flash_v2_5');
  const [elVoices, setElVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [elBusy, setElBusy] = useState(false);
  const [elMessage, setElMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const loadInitialState = useCallback(async () => {
    try {
      const [creds, db] = await Promise.all([
        fetchCredentialsOverview(),
        fetchDatabaseStatus().catch(() => null),
      ]);
      setOrConfigured(creds.providers.openrouter.configured);
      setOrMasked(creds.providers.openrouter.maskedKey);
      setOrSource(creds.providers.openrouter.source);
      setSelectedPrimary(creds.preferences.primaryModel || 'openrouter/free');
      setSelectedFallback(creds.preferences.fallbackModel || 'openrouter/free');
      setAllowPaidFallback(Boolean(creds.preferences.allowPaidFallback));
      setElConfigured(creds.providers.elevenlabs.configured);
      setElMasked(creds.providers.elevenlabs.maskedKey);
      setElVoiceId(creds.preferences.elevenLabsVoiceId || '');
      setElModelId(creds.preferences.elevenLabsModelId || 'eleven_flash_v2_5');
      if (db) setDbStatus(db);
      if (creds.providers.elevenlabs.configured) {
        void fetchElevenLabsVoices()
          .then((res) => {
            if (res?.voices) setElVoices(res.voices);
          })
          .catch(() => null);
      } else {
        setElVoices([]);
      }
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
    setElKey('');
    setOrMessage(null);
    setModelMessage(null);
    setNeonMessage(null);
    setElMessage(null);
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
      elevenLabsPreviewPlayer.cancel();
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
          `Configured ${res.registry.catalogFreeChatCount} free chat models across all 12 specialist brains.`,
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

  // Step 4 handlers (ElevenLabs)
  const handleSaveElevenLabs = async () => {
    if (!elKey.trim()) return;
    setElBusy(true);
    setElMessage(null);
    try {
      const res = await saveProviderApiKey('elevenlabs', elKey.trim(), {
        voiceId: elVoiceId.trim() || undefined,
      });
      await updateAiPreferencesWithWarnings({
        elevenLabsVoiceId: elVoiceId.trim() || undefined,
        elevenLabsModelId: elModelId.trim() || 'eleven_flash_v2_5',
        skipValidation: true,
      });
      setElKey('');
      setElConfigured(true);
      setElMasked(res.status.maskedKey);
      if (elVoiceId.trim()) onUpdateSettings({ elevenLabsVoiceId: elVoiceId.trim() });
      setElMessage({
        ok: true,
        text: `ElevenLabs connected securely (${res.status.maskedKey ?? 'masked'}).`,
      });
      void fetchElevenLabsVoices()
        .then((v) => {
          if (v?.voices) setElVoices(v.voices);
        })
        .catch(() => null);
    } catch (err) {
      setElMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save ElevenLabs key.',
      });
    } finally {
      setElBusy(false);
    }
  };

  const handleSaveVoiceSettings = async () => {
    setElBusy(true);
    setElMessage(null);
    try {
      const { preferences } = await updateAiPreferencesWithWarnings({
        elevenLabsVoiceId: elVoiceId.trim() || undefined,
        elevenLabsModelId: elModelId.trim() || 'eleven_flash_v2_5',
        skipValidation: true,
      });
      onUpdateSettings({ elevenLabsVoiceId: preferences.elevenLabsVoiceId });
      setElMessage({ ok: true, text: 'Voice ID and model preferences saved.' });
    } catch (err) {
      setElMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not save voice settings.',
      });
    } finally {
      setElBusy(false);
    }
  };

  const handlePreviewVoice = async () => {
    if (previewing) {
      elevenLabsPreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
      setPreviewing(false);
      return;
    }
    setPreviewing(true);
    const sample = 'Good evening. I am JARVIS. Your voice configuration is working cleanly.';
    if (elConfigured) {
      const ok = await elevenLabsPreviewPlayer.speak(sample, {
        voiceId: elVoiceId.trim() || undefined,
        emotion: currentEmotion,
        speed: Math.max(0.7, Math.min(1.2, settings.speechPace)),
        volume: settings.voiceVolume,
      });
      if (ok) {
        setPreviewing(false);
        return;
      }
    }
    await browserTtsPreviewService.speak(sample, {
      rate: settings.speechPace,
      pitch: 0.96,
      volume: settings.voiceVolume,
      lang: settings.preferredLanguage === 'auto' ? 'en-GB' : settings.preferredLanguage,
    });
    setPreviewing(false);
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
                    No manual model selection needed. JARVIS discovers live free OpenRouter models, assigns all 12 specialist brains, sets up backups, and keeps Free-Only mode ON by default.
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
                  <span className="text-[#8B8B96]">Primary Reasoning Model</span>
                  <span className="font-mono text-[11px] text-[#F2F2F5]">
                    {aiSystemReg?.primaryModel || selectedPrimary}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Fast Voice Model</span>
                  <span className="font-mono text-[11px] text-[#F2F2F5]">
                    {aiSystemReg?.fastModel || 'Auto-assigned'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3 text-[12px]">
                  <span className="text-[#8B8B96]">Vision Model</span>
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
                You can inspect all 12 specialist brain assignments, failover logs, voice latency diagnostics, and bridge statuses anytime under Settings → Model Intelligence.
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

          {/* STEP 4: Optional ElevenLabs Voice */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <AudioLines className="h-5 w-5 text-[#A78BFA]" />
                  <div>
                    <h2 className="text-[18px] font-medium text-[#F2F2F5]">
                      Optional: Voice setup (ElevenLabs)
                    </h2>
                    <p className="text-[12px] text-[#8B8B96]">
                      Skip to use your browser&apos;s built-in TTS voice for free, or connect ElevenLabs for neural speech synthesis.
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    elConfigured
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {elConfigured ? 'Connected' : 'Local TTS'}
                </span>
              </div>

              {elConfigured && (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 px-4 py-2.5 text-[12px] text-emerald-200">
                  ElevenLabs connected: <span className="font-mono">{elMasked ?? 'active'}</span>
                </div>
              )}

              <div className="relative">
                <input
                  type={showElKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={elKey}
                  onChange={(e) => setElKey(e.target.value)}
                  placeholder="ElevenLabs API key (optional)"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#14141B] py-2.5 pl-3.5 pr-10 font-mono text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                />
                <button
                  type="button"
                  onClick={() => setShowElKey((v) => !v)}
                  aria-label={showElKey ? 'Hide ElevenLabs key' : 'Show ElevenLabs key'}
                  className="absolute inset-y-0 right-2 flex items-center px-1.5 text-[#6E6E7A] hover:text-[#F2F2F5]"
                >
                  {showElKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#A1A1AA]">Voice ID</span>
                  {elVoices.length > 0 ? (
                    <select
                      value={elVoiceId}
                      onChange={(e) => setElVoiceId(e.target.value)}
                      className="w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
                    >
                      {elVoices.map((v) => (
                        <option key={v.voiceId} value={v.voiceId}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={elVoiceId}
                      onChange={(e) =>
                        setElVoiceId(e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48))
                      }
                      placeholder="Optional (default Daniel)"
                      className="w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                    />
                  )}
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#A1A1AA]">Model ID</span>
                  <select
                    value={elModelId}
                    onChange={(e) => setElModelId(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
                  >
                    {ELEVENLABS_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                {elKey.trim() ? (
                  <button
                    type="button"
                    disabled={elBusy}
                    onClick={() => void handleSaveElevenLabs()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                  >
                    {elBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save ElevenLabs key
                  </button>
                ) : elConfigured ? (
                  <button
                    type="button"
                    disabled={elBusy}
                    onClick={() => void handleSaveVoiceSettings()}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                  >
                    {elBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save voice settings
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => void handlePreviewVoice()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.25]"
                >
                  {previewing ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      Stop preview
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      Test Voice
                    </>
                  )}
                </button>
              </div>

              {elMessage && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] ${
                    elMessage.ok
                      ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                      : 'border-red-500/25 bg-red-950/20 text-red-200'
                  }`}
                >
                  {elMessage.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{elMessage.text}</span>
                </div>
              )}
            </div>
          )}

          {/* STEP 5: Summary & Finish */}
          {step === 4 && (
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
                        {elConfigured
                          ? `ElevenLabs (${elModelId}) + local browser fallback`
                          : 'Built-in local browser TTS (zero cost)'}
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
              {step === 2 || step === 3 ? 'Continue / Skip' : 'Next'}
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
