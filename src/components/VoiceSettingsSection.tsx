import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  CheckCircle2,
  Cpu,
  Download,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Trash2,
  Unlock,
  Upload,
  Volume2,
  XCircle,
} from 'lucide-react';
import {
  deleteAuthorizedVoiceSample,
  deleteNativeVoiceModelCache,
  fetchCustomVoiceStatus,
  fetchNativeVoiceEngineStatus,
  fetchPythonTtsStatus,
  installNativeVoiceModel,
  runNativeVoiceBenchmark,
  runPythonTtsBenchmark,
  unloadNativeVoiceModel,
  uploadAuthorizedVoiceSample,
  warmupNativeVoiceModel,
  warmupPythonTts,
  type CustomVoiceVaultStatus,
  type NativeVoiceEngineStatus,
  type PythonTtsEngineStatus,
} from '../services/aiClient';
import { microphoneService, type MicDeviceInfo } from '../services/microphoneService';
import {
  DEFAULT_SLEEP_COMMANDS,
  getEmotionalVoiceModulation,
  selectBestVoice,
  VOICE_LANGUAGE_CATALOG,
  type MicPrivacyInfo,
} from '../services/voiceEngine';
import {
  browserTtsPreviewService,
  fetchVoiceStatus,
  nativeVoicePreviewPlayer,
  type NativePlaybackMeta,
  type VoiceStatusResponse,
} from '../services/voiceOrchestrator';
import {
  DEFAULT_VOICE_EFFECTS,
  EMOTION_TO_SPEAKING_STYLE,
  NATIVE_VOICE_PROFILES,
  RAW_VOICE_EFFECTS,
  SPEAKING_STYLES,
  getNativeVoiceProfile,
  getSpeakingStyle,
} from '../services/voiceProfiles';
import {
  LOCAL_TTS_ENGINE_COMPARISON,
  PERMANENT_VOICE_DEFAULT_SPEED,
  PERMANENT_VOICE_MAX_SPEED,
  PERMANENT_VOICE_MIN_SPEED,
  clampSpeechSpeed,
} from '../services/permanentVoiceConfig';
import type {
  EmotionKey,
  JarvisSettings,
  ListeningMode,
  MicPermissionState,
  SpeakingStyleId,
  VoiceEffectsSettings,
  VoiceLanguage,
  VoiceOutputProvider,
} from '../types/jarvis';

interface VoiceSettingsSectionProps {
  settings: JarvisSettings;
  currentEmotion: EmotionKey;
  micActive: boolean;
  micPrivacyInfo?: MicPrivacyInfo;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onToggleMasterMic?: () => void;
  onDisableMic: () => void;
  onOpenEmotionSettings: () => void;
  onOpenIntegrations?: () => void;
}

const ToggleRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}> = ({ title, description, checked, onToggle }) => (
  <div className="flex items-center justify-between gap-6 py-4">
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-[#F2F2F5]">{title}</div>
      <p className="mt-0.5 text-[12px] text-[#8B8B96]">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
      }`}
    >
      <span
        className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

const LISTENING_MODES: Array<{ key: ListeningMode; label: string; note: string }> = [
  {
    key: 'push-to-talk',
    label: 'Push to Talk',
    note: 'Microphone opens only when you click the mic button and closes after each turn.',
  },
  {
    key: 'conversation',
    label: 'Conversation Mode',
    note: 'Natural back-and-forth turns with end-of-turn detection and barge-in interruption.',
  },
  {
    key: 'wake-word',
    label: 'Wake Word ("Jarvis")',
    note: 'While this tab is open and mic is enabled, listens for "Jarvis" → "Yes?". Background listening when closed requires the future Windows desktop companion.',
  },
];

const PERMISSION_LABELS: Record<MicPermissionState, string> = {
  granted: 'Granted',
  denied: 'Blocked in browser',
  prompt: 'Not requested yet',
  unsupported: 'Unsupported browser',
  unknown: 'Will ask when enabled',
};

function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export const VoiceSettingsSection: React.FC<VoiceSettingsSectionProps> = ({
  settings,
  currentEmotion,
  micActive,
  micPrivacyInfo,
  onUpdateSettings,
  onToggleMasterMic,
  onDisableMic,
  onOpenEmotionSettings,
}) => {
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatusResponse | null>(null);
  const [engineStatus, setEngineStatus] = useState<NativeVoiceEngineStatus | null>(null);
  const [pythonStatus, setPythonStatus] = useState<PythonTtsEngineStatus | null>(null);
  const [customVault, setCustomVault] = useState<CustomVoiceVaultStatus | null>(null);
  const [engineBusy, setEngineBusy] = useState<
    null | 'install' | 'warmup' | 'unload' | 'delete' | 'benchmark' | 'py-warmup' | 'py-benchmark'
  >(null);
  const [engineFeedback, setEngineFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [micDevices, setMicDevices] = useState<MicDeviceInfo[]>([]);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestMessage, setMicTestMessage] = useState<string | null>(null);

  const [testPhrase, setTestPhrase] = useState(
    'Good evening. All local systems are online, calibrated, and ready for your instructions.',
  );
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewPaused, setPreviewPaused] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [lastPreviewMeta, setLastPreviewMeta] = useState<NativePlaybackMeta | null>(null);
  const [sleepDraft, setSleepDraft] = useState('');

  // Custom voice consent-gated vault UI state
  const [sampleLabel, setSampleLabel] = useState('');
  const [consentText, setConsentText] = useState('');
  const [rightsChecked, setRightsChecked] = useState(false);
  const [uploadingSample, setUploadingSample] = useState(false);
  const [vaultFeedback, setVaultFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fx: VoiceEffectsSettings = settings.voiceEffects ?? DEFAULT_VOICE_EFFECTS;
  const voiceLocked = settings.voiceLocked ?? true;
  const activeProfile = getNativeVoiceProfile(settings.nativeVoiceProfileId);
  const activeStyle = getSpeakingStyle(settings.defaultSpeakingStyle);

  const refreshEngine = useCallback(async () => {
    const [status, eng, py, vault] = await Promise.all([
      fetchVoiceStatus().catch(() => null),
      fetchNativeVoiceEngineStatus().catch(() => null),
      fetchPythonTtsStatus().catch(() => null),
      fetchCustomVoiceStatus().catch(() => null),
    ]);
    if (status) setVoiceStatus(status);
    if (eng) setEngineStatus(eng);
    if (py) setPythonStatus(py);
    if (vault) setCustomVault(vault);
  }, []);

  const refreshDevicesAndPermission = useCallback(async () => {
    const [perm, devices] = await Promise.all([
      microphoneService.checkPermissionStatus(),
      microphoneService.listInputDevices(),
    ]);
    setMicPermission(perm);
    setMicDevices(devices);
  }, []);

  useEffect(() => {
    void refreshEngine();
    void refreshDevicesAndPermission();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => setBrowserVoices(window.speechSynthesis.getVoices());
      loadVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      };
    }
    return undefined;
  }, [refreshEngine, refreshDevicesAndPermission]);

  useEffect(() => {
    return () => {
      if (testingMic) microphoneService.stop();
      nativeVoicePreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
    };
  }, [testingMic]);

  const updateFx = (patch: Partial<VoiceEffectsSettings>) => {
    onUpdateSettings({ voiceEffects: { ...fx, ...patch } });
  };

  const handleEngineAction = async (
    action: 'install' | 'warmup' | 'unload' | 'delete' | 'benchmark' | 'py-warmup' | 'py-benchmark',
  ) => {
    setEngineBusy(action);
    setEngineFeedback(null);
    try {
      if (action === 'py-warmup') {
        const res = await warmupPythonTts();
        setPythonStatus(res.status);
        setEngineFeedback({
          ok: true,
          text:
            res.initMs > 0
              ? `Python Piper ONNX models warmed into RAM in ${res.initMs} ms.`
              : 'Python Piper ONNX models are already warm in memory.',
        });
      } else if (action === 'py-benchmark') {
        const res = await runPythonTtsBenchmark();
        setPythonStatus(res.status);
        setEngineFeedback({
          ok: true,
          text: `Python Piper benchmark — EN ${res.benchmark.englishSynthMs}ms (${res.benchmark.englishRtf}× RTF), HI ${res.benchmark.hindiSynthMs}ms (${res.benchmark.hindiRtf}× RTF), Hinglish ${res.benchmark.hinglishSynthMs}ms (${res.benchmark.hinglishRtf}× RTF).`,
        });
      } else if (action === 'install') {
        const st = await installNativeVoiceModel();
        setEngineStatus(st);
        setEngineFeedback({
          ok: true,
          text: `Local Kokoro-82M model and all ${st.voicesCached.length} voice vectors cached for offline speech.`,
        });
      } else if (action === 'warmup') {
        const res = await warmupNativeVoiceModel();
        setEngineStatus(res.status);
        setEngineFeedback({
          ok: true,
          text:
            res.initMs > 0
              ? `Model loaded into memory in ${res.initMs} ms.`
              : 'Model is already warm in memory.',
        });
      } else if (action === 'unload') {
        const st = await unloadNativeVoiceModel();
        setEngineStatus(st);
        setEngineFeedback({ ok: true, text: 'Model unloaded from memory (disk cache preserved).' });
      } else if (action === 'delete') {
        const st = await deleteNativeVoiceModelCache();
        setEngineStatus(st);
        setEngineFeedback({ ok: true, text: 'Local model cache deleted.' });
      } else {
        const res = await runNativeVoiceBenchmark();
        setEngineStatus(res.status);
        setEngineFeedback({
          ok: true,
          text: `Benchmark finished — EN ${res.benchmark.englishRtf}× RTF, HI ${res.benchmark.hindiRtf}× RTF, Hinglish ${res.benchmark.hinglishRtf}× RTF.`,
        });
      }
      await refreshEngine();
    } catch (err) {
      setEngineFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Engine operation failed.',
      });
    } finally {
      setEngineBusy(null);
    }
  };

  const handleStopPreview = () => {
    nativeVoicePreviewPlayer.cancel();
    browserTtsPreviewService.cancel();
    setPreviewPlaying(false);
    setPreviewPaused(false);
  };

  const handlePauseResume = () => {
    if (!previewPlaying || settings.voiceOutputProvider === 'browser') return;
    if (nativeVoicePreviewPlayer.isPaused()) {
      nativeVoicePreviewPlayer.resume();
      setPreviewPaused(false);
    } else {
      nativeVoicePreviewPlayer.pause();
      setPreviewPaused(true);
    }
  };

  const handlePreviewVoice = async (overridePhrase?: string, overrideStyle?: SpeakingStyleId) => {
    if (previewPlaying && !overridePhrase) {
      handleStopPreview();
      return;
    }
    handleStopPreview();
    setPreviewError(null);
    setLastPreviewMeta(null);

    const phrase = (overridePhrase ?? testPhrase).trim();
    if (!phrase) return;

    setPreviewPlaying(true);
    setPreviewPaused(false);

    if (settings.voiceOutputProvider === 'browser') {
      const modulation = getEmotionalVoiceModulation({
        userEmotionalContext: currentEmotion,
        jarvisResponseIntention: currentEmotion,
        baseRate: settings.speechPace,
        baseVolume: settings.voiceVolume,
        enabled: settings.emotionalVoiceDelivery,
      });
      await browserTtsPreviewService.speak(phrase, {
        rate: modulation.rateMultiplier,
        pitch: modulation.pitch,
        volume: modulation.volumeMultiplier,
        lang: settings.preferredLanguage === 'auto' ? 'en-GB' : settings.preferredLanguage,
        voiceUri: settings.selectedVoiceUri || undefined,
      });
      setPreviewPlaying(false);
      return;
    }

    const result = await nativeVoicePreviewPlayer.speak(phrase, {
      provider: settings.voiceOutputProvider === 'native' ? 'native' : 'python-piper',
      profileId: settings.nativeVoiceProfileId,
      style: overrideStyle ?? settings.defaultSpeakingStyle,
      emotion: settings.emotionalVoiceDelivery ? currentEmotion : 'neutral',
      emotionalDeliveryEnabled: settings.emotionalVoiceDelivery,
      language: settings.preferredLanguage,
      hinglishSwitching: settings.hinglishSwitching,
      speed: settings.speechPace,
      pitchSemitones: settings.voicePitchSemitones,
      expressiveness: settings.voiceExpressiveness,
      intensity: settings.voiceIntensity,
      volume: settings.voiceVolume,
      effects: fx,
      onStart: (meta) => setLastPreviewMeta(meta),
    });

    setPreviewPlaying(false);
    setPreviewPaused(false);
    if (!result.ok && result.error && result.error !== 'Cancelled.') {
      setPreviewError(result.error);
    } else if (result.meta) {
      setLastPreviewMeta(result.meta);
    }
  };

  const handleToggleMicTest = async () => {
    if (testingMic) {
      microphoneService.stop();
      setTestingMic(false);
      setMicTestLevel(0);
      setMicTestMessage('Microphone test stopped.');
      return;
    }

    setMicTestMessage(null);
    const result = await microphoneService.start({
      deviceId: settings.selectedMicId || undefined,
      sensitivity: settings.listeningSensitivity,
      capturePcm16k: false,
      callbacks: {
        onLevel: (lvl) => setMicTestLevel(lvl),
        onError: (msg) => {
          setMicTestMessage(msg);
          setTestingMic(false);
          setMicTestLevel(0);
        },
      },
    });

    await refreshDevicesAndPermission();
    if (!result.ok) {
      setMicTestMessage(result.error ?? 'Unable to access microphone.');
      setTestingMic(false);
      return;
    }
    setTestingMic(true);
    setMicTestMessage('Live local microphone level active. Audio is not recorded or sent anywhere.');
  };

  const handleEmergencyMicOff = () => {
    setTestingMic(false);
    setMicTestLevel(0);
    setMicTestMessage('Microphone disabled.');
    onDisableMic();
  };

  const handleUploadSample = async (file: File | null) => {
    if (!file) return;
    setVaultFeedback(null);
    if (!rightsChecked) {
      setVaultFeedback({
        ok: false,
        text: 'Confirm ownership/consent rights before saving a local voice sample.',
      });
      return;
    }
    if (consentText.trim().length < 16) {
      setVaultFeedback({
        ok: false,
        text: 'Add a short written consent confirmation (at least 16 characters).',
      });
      return;
    }
    setUploadingSample(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read audio file.'));
        reader.readAsDataURL(file);
      });
      const updated = await uploadAuthorizedVoiceSample({
        label: sampleLabel.trim() || file.name.replace(/\.[^.]+$/, ''),
        mimeType: file.type || 'audio/wav',
        audioBase64: base64,
        rightsConfirmed: true,
        consentStatement: consentText.trim(),
      });
      setCustomVault(updated);
      setSampleLabel('');
      setVaultFeedback({ ok: true, text: 'Authorized sample saved locally (no cloud upload).' });
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setVaultFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to store sample.',
      });
    } finally {
      setUploadingSample(false);
    }
  };

  const handleDeleteSample = async (id: string) => {
    try {
      const updated = await deleteAuthorizedVoiceSample(id);
      setCustomVault(updated);
    } catch (err) {
      setVaultFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to delete sample.',
      });
    }
  };

  const recommendedFallbackVoice = selectBestVoice(
    browserVoices.map((v) => ({
      voiceURI: v.voiceURI,
      name: v.name,
      lang: v.lang,
      default: v.default,
    })),
    settings.preferredLanguage,
    settings.selectedVoiceUri,
  );

  const liveModulation = getEmotionalVoiceModulation({
    userEmotionalContext: currentEmotion,
    jarvisResponseIntention: currentEmotion,
    baseRate: settings.speechPace,
    baseVolume: settings.voiceVolume,
    enabled: settings.emotionalVoiceDelivery,
  });

  const mappedStyleForEmotion = EMOTION_TO_SPEAKING_STYLE[currentEmotion] ?? 'neutral';

  return (
    <div className="space-y-6">
      {/* 1. VOICE STUDIO — Local Native Engine Status & Model Manager */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
              <AudioLines className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-medium text-[#F2F2F5]">
                  JARVIS Voice Studio (Local Native Engine)
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    engineStatus?.offlineReady
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : engineStatus?.installed
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-white/[0.06] text-[#8B8B96]'
                  }`}
                >
                  {engineStatus?.offlineReady ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      Offline Ready
                    </>
                  ) : engineStatus?.installed ? (
                    'Partial cache'
                  ) : (
                    'Not installed'
                  )}
                </span>
                {engineStatus?.loaded && (
                  <span className="rounded-md bg-[#7C3AED]/20 px-2 py-0.5 text-[11px] font-medium text-[#DDD6FE]">
                    Loaded in RAM
                  </span>
                )}
              </div>
              <p className="mt-1 max-w-[65ch] text-[12px] text-[#8B8B96]">
                {pythonStatus?.offlineReady ? (
                  <>
                    Fast <strong className="text-emerald-300">Python Piper ONNX</strong> is ready offline
                    ({pythonStatus.installedModels.length} models · {formatBytes(pythonStatus.modelCacheBytes)}
                    {pythonStatus.lastBenchmark ? ` · EN ${pythonStatus.lastBenchmark.englishRtf}× RTF` : ''}).{' '}
                  </>
                ) : null}
                Also supports <strong className="text-[#C4C4CE]">Kokoro-82M ONNX</strong> directly on your machine—zero cloud TTS fees, zero external voice API keys.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void refreshEngine()}
            className="inline-flex items-center gap-1.5 self-start rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {/* Real Engine Telemetry */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.06] bg-[#08080B] p-4 sm:grid-cols-4 text-[12px]">
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Model cache</div>
            <div className="mt-0.5 font-mono text-[#F2F2F5] tabular-nums">
              {engineStatus ? formatBytes(engineStatus.modelCacheBytes) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Voice vectors</div>
            <div className="mt-0.5 font-mono text-[#F2F2F5] tabular-nums">
              {engineStatus
                ? `${engineStatus.voicesCached.length} / ${engineStatus.voicesCached.length + engineStatus.voicesMissing.length}`
                : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Compute device</div>
            <div className="mt-0.5 font-mono text-[#F2F2F5] uppercase">
              {engineStatus ? `${engineStatus.device} (${engineStatus.dtype})` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#6E6E7A]">Process RAM</div>
            <div className="mt-0.5 font-mono text-[#F2F2F5] tabular-nums">
              {engineStatus ? `${engineStatus.rssMemoryMb} MB` : '—'}
            </div>
          </div>
        </div>

        {engineStatus && (
          <div className="flex items-start gap-2 text-[11px] text-[#8B8B96]">
            <Cpu className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
            <span>
              {engineStatus.gpuNote} Hindi phonemizer:{' '}
              <span className="font-mono text-[#C4C4CE]">{engineStatus.phonemeEngineHindi}</span>.
              {voiceStatus?.openRouterConfigured
                ? ` Conversation brain: OpenRouter (${voiceStatus.chatModel}).`
                : ''}
            </span>
          </div>
        )}

        {/* Model Management Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={engineBusy !== null}
            onClick={() => void handleEngineAction('install')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-45"
          >
            {engineBusy === 'install' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {engineStatus?.offlineReady ? 'Verify / Re-cache model' : 'Install / Download model'}
          </button>

          <button
            type="button"
            disabled={engineBusy !== null || !engineStatus?.installed || engineStatus?.loaded}
            onClick={() => void handleEngineAction('warmup')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
          >
            {engineBusy === 'warmup' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Load into memory
          </button>

          {engineStatus?.loaded && (
            <button
              type="button"
              disabled={engineBusy !== null}
              onClick={() => void handleEngineAction('unload')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-2 text-[12px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40"
            >
              Unload
            </button>
          )}

          <button
            type="button"
            disabled={engineBusy !== null || !engineStatus?.offlineReady}
            onClick={() => void handleEngineAction('benchmark')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-2 text-[12px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40"
          >
            {engineBusy === 'benchmark' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Activity className="h-3.5 w-3.5" />
            )}
            Run real benchmark
          </button>

          {pythonStatus?.offlineReady && (
            <button
              type="button"
              disabled={engineBusy !== null}
              onClick={() => void handleEngineAction('py-warmup')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12px] text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-40"
            >
              {engineBusy === 'py-warmup' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {pythonStatus.loaded ? 'Python Piper Warm' : 'Warm Python Piper'}
            </button>
          )}

          {pythonStatus?.offlineReady && (
            <button
              type="button"
              disabled={engineBusy !== null}
              onClick={() => void handleEngineAction('py-benchmark')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-2 text-[12px] text-[#C4C4CE] hover:border-white/[0.25] disabled:opacity-40"
            >
              {engineBusy === 'py-benchmark' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              Benchmark Python TTS
            </button>
          )}

          {engineStatus?.installed && (
            <button
              type="button"
              disabled={engineBusy !== null}
              onClick={() => void handleEngineAction('delete')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/25 px-3 py-2 text-[12px] text-red-300 hover:bg-red-950/30 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete cache
            </button>
          )}
        </div>

        {engineFeedback && (
          <div
            className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] ${
              engineFeedback.ok
                ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                : 'border-red-500/25 bg-red-950/20 text-red-200'
            }`}
          >
            {engineFeedback.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{engineFeedback.text}</span>
          </div>
        )}

        {engineStatus?.lastBenchmark && (
          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8B8B96]">
              <span>Last measured local benchmark ({engineStatus.lastBenchmark.device.toUpperCase()} / {engineStatus.lastBenchmark.dtype})</span>
              <span className="font-mono">
                {new Date(engineStatus.lastBenchmark.measuredAtIso).toLocaleString()}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-[12px] font-mono tabular-nums">
              <div className="rounded-lg border border-white/[0.05] px-3 py-2">
                <div className="font-sans text-[10px] text-[#6E6E7A]">English</div>
                <div className="text-[#F2F2F5]">
                  {engineStatus.lastBenchmark.englishSynthMs}ms / {engineStatus.lastBenchmark.englishDurationMs}ms ({engineStatus.lastBenchmark.englishRtf}× RTF)
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.05] px-3 py-2">
                <div className="font-sans text-[10px] text-[#6E6E7A]">Hindi (Devanagari)</div>
                <div className="text-[#F2F2F5]">
                  {engineStatus.lastBenchmark.hindiSynthMs}ms / {engineStatus.lastBenchmark.hindiDurationMs}ms ({engineStatus.lastBenchmark.hindiRtf}× RTF)
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.05] px-3 py-2">
                <div className="font-sans text-[10px] text-[#6E6E7A]">Hinglish Mixed</div>
                <div className="text-[#F2F2F5]">
                  {engineStatus.lastBenchmark.hinglishSynthMs}ms / {engineStatus.lastBenchmark.hinglishDurationMs}ms ({engineStatus.lastBenchmark.hinglishRtf}× RTF)
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Honest Local TTS Engine Comparison */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[12px] font-medium text-[#F2F2F5]">
              Local TTS engine evaluation (Ryzen 5 7535HS · 16 GB RAM · RTX 3050 6 GB)
            </div>
            <span className="text-[10px] text-[#8B8B96]">
              No ElevenLabs · No silent browser TTS fallback
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
            {LOCAL_TTS_ENGINE_COMPARISON.map((eng) => (
              <div
                key={eng.id}
                className={`rounded-xl border p-3.5 text-[11px] space-y-1.5 ${
                  eng.recommendedForTargetHardware
                    ? 'border-emerald-500/30 bg-emerald-950/10'
                    : 'border-white/[0.07] bg-[#08080B]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#F2F2F5]">{eng.name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      eng.recommendedForTargetHardware
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : eng.installedInRepo
                          ? 'bg-white/[0.08] text-[#C4C4CE]'
                          : 'bg-white/[0.05] text-[#8B8B96]'
                    }`}
                  >
                    {eng.recommendedForTargetHardware
                      ? 'Selected'
                      : eng.installedInRepo
                        ? 'Available'
                        : 'Not installed'}
                  </span>
                </div>
                <p className="text-[#A1A1AA] leading-snug">{eng.qualityNote}</p>
                <p className="text-[#7E7E8A] leading-snug">{eng.hardwareFitNote}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Voice Identity, Speech Enable, Test Phrase & Preview */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="divide-y divide-white/[0.06] border-b border-white/[0.06] pb-1">
          <ToggleRow
            title="Enable spoken JARVIS replies"
            description="Master toggle for text-to-speech playback across voice and chat replies."
            checked={settings.voiceEnabled}
            onToggle={() => onUpdateSettings({ voiceEnabled: !settings.voiceEnabled })}
          />
          <ToggleRow
            title="Permanent voice lock (single JARVIS identity)"
            description="Locks the active engine and voice profile across chats, wake-word replies, agents, and notifications. Disables silent switching."
            checked={voiceLocked}
            onToggle={() => onUpdateSettings({ voiceLocked: !voiceLocked })}
          />
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#08080B] px-3 py-2 text-[11px] text-[#A1A1AA]">
          {voiceLocked ? (
            <>
              <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <span>
                Voice identity is <strong className="text-emerald-300">locked</strong> to {activeProfile.name} ({settings.voiceOutputProvider}). Unlock above to change engine or voice.
              </span>
            </>
          ) : (
            <>
              <Unlock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span>
                Voice identity is unlocked. Lock it after choosing to prevent accidental changes.
              </span>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Speech output engine</span>
            <select
              aria-label="Speech output engine"
              disabled={voiceLocked}
              value={settings.voiceOutputProvider}
              onChange={(e) =>
                onUpdateSettings({ voiceOutputProvider: e.target.value as VoiceOutputProvider })
              }
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="native">JARVIS Kokoro-82M ONNX (Node · Recommended Local)</option>
              <option value="python-piper">JARVIS Fast Python (Piper ONNX · Local)</option>
              <option value="browser">Browser Speech Synthesis (manual override · no auto fallback)</option>
            </select>
          </label>

          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Original synthetic voice identity</span>
            <select
              aria-label="Original synthetic voice identity"
              disabled={voiceLocked}
              value={settings.nativeVoiceProfileId}
              onChange={(e) => onUpdateSettings({ nativeVoiceProfileId: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {NATIVE_VOICE_PROFILES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.tagline}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Default speaking style (15 styles)</span>
            <select
              aria-label="Default speaking style"
              value={settings.defaultSpeakingStyle}
              onChange={(e) =>
                onUpdateSettings({ defaultSpeakingStyle: e.target.value as SpeakingStyleId })
              }
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
            >
              {SPEAKING_STYLES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label} — {s.description}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[#6E6E7A]">{activeStyle.engineControlSummary}</p>
          </label>

          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Preferred language</span>
            <select
              aria-label="Preferred language"
              value={settings.preferredLanguage}
              onChange={(e) =>
                onUpdateSettings({ preferredLanguage: e.target.value as VoiceLanguage })
              }
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
            >
              <option value="auto">Auto detect (English &amp; Hindi / Hinglish)</option>
              {VOICE_LANGUAGE_CATALOG.map((lang) => (
                <option key={lang.code} value={lang.code} disabled={!lang.supported}>
                  {lang.label} — {lang.nativeLabel}
                  {lang.planned ? ' (Planned · Unavailable)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Blend recipe provenance note */}
        <div className="rounded-xl border border-white/[0.06] bg-[#08080B] px-4 py-3 text-[11px] text-[#8B8B96] space-y-1">
          <div className="font-medium text-[#C4C4CE]">
            {activeProfile.name} · Synthetic Blend Recipe
          </div>
          <div className="font-mono text-[#A1A1AA]">
            EN: {activeProfile.englishBlend.map((b) => `${b.voiceId} (${Math.round(b.weight * 100)}%)`).join(' + ')}
          </div>
          <div className="font-mono text-[#A1A1AA]">
            HI: {activeProfile.hindiBlend.map((b) => `${b.voiceId} (${Math.round(b.weight * 100)}%)`).join(' + ')}
          </div>
          <p>{activeProfile.provenance}</p>
        </div>

        {settings.voiceOutputProvider === 'browser' && (
          <label className="block max-w-md">
            <span className="text-[12px] text-[#A1A1AA]">Browser voice selection</span>
            <select
              aria-label="Browser voice selection"
              value={settings.selectedVoiceUri}
              onChange={(e) => onUpdateSettings({ selectedVoiceUri: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
            >
              <option value="">
                Auto (best British / Indian English or Hindi
                {recommendedFallbackVoice ? `: ${recommendedFallbackVoice.name}` : ''})
              </option>
              {browserVoices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Hinglish Toggle */}
        <div className="border-t border-white/[0.06]">
          <ToggleRow
            title="Hindi–English code-switching (Hinglish)"
            description="Automatically routes Devanagari segments through Hindi phonemization + hm_omega/hm_psi blend and Latin segments through English phonology."
            checked={settings.hinglishSwitching}
            onToggle={() => onUpdateSettings({ hinglishSwitching: !settings.hinglishSwitching })}
          />
        </div>

        {/* Sliders: Speed, Pitch, Expressiveness, Intensity, Volume */}
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 border-t border-white/[0.06] pt-4">
          <label className="block">
            <div className="flex justify-between text-[12px]">
              <span className="text-[#A1A1AA]">
                Speaking speed (default {PERMANENT_VOICE_DEFAULT_SPEED.toFixed(2)}×)
              </span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {clampSpeechSpeed(settings.speechPace).toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={PERMANENT_VOICE_MIN_SPEED}
              max={PERMANENT_VOICE_MAX_SPEED}
              step={0.01}
              value={clampSpeechSpeed(settings.speechPace)}
              onChange={(e) =>
                onUpdateSettings({ speechPace: clampSpeechSpeed(parseFloat(e.target.value)) })
              }
              className="mt-2 w-full"
            />
          </label>

          <label className="block">
            <div className="flex justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Pitch offset (playback DSP)</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {settings.voicePitchSemitones > 0 ? '+' : ''}
                {settings.voicePitchSemitones.toFixed(2)} st
              </span>
            </div>
            <input
              type="range"
              min={-2.5}
              max={1.5}
              step={0.05}
              value={settings.voicePitchSemitones}
              onChange={(e) =>
                onUpdateSettings({ voicePitchSemitones: parseFloat(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </label>

          <label className="block">
            <div className="flex justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Expressiveness (blend &amp; style shift)</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {Math.round(settings.voiceExpressiveness * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.voiceExpressiveness}
              onChange={(e) =>
                onUpdateSettings({ voiceExpressiveness: parseFloat(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </label>

          <label className="block">
            <div className="flex justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Voice intensity</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {Math.round(settings.voiceIntensity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.75}
              max={1.2}
              step={0.05}
              value={settings.voiceIntensity}
              onChange={(e) => onUpdateSettings({ voiceIntensity: parseFloat(e.target.value) })}
              className="mt-2 w-full"
            />
          </label>

          <label className="block sm:col-span-2">
            <div className="flex justify-between text-[12px]">
              <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                <Volume2 className="h-3.5 w-3.5" />
                Master output volume
              </span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {Math.round(settings.voiceVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1.0}
              step={0.05}
              value={settings.voiceVolume}
              onChange={(e) => onUpdateSettings({ voiceVolume: parseFloat(e.target.value) })}
              className="mt-2 w-full"
            />
          </label>
        </div>

        {/* Live Test Phrase & Playback Controls */}
        <div className="space-y-3 border-t border-white/[0.06] pt-4">
          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Test phrase (English, Hindi, or Hinglish)</span>
            <textarea
              rows={2}
              value={testPhrase}
              onChange={(e) => setTestPhrase(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePreviewVoice()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white"
            >
              {previewPlaying ? (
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

            {previewPlaying && settings.voiceOutputProvider !== 'browser' && (
              <button
                type="button"
                onClick={handlePauseResume}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.25]"
              >
                {previewPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {previewPaused ? 'Resume' : 'Pause'}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                void handlePreviewVoice(
                  'नमस्ते, मैं जार्विस हूँ। सभी लोकल सिस्टम तैयार हैं।',
                  'calm',
                )
              }
              className="rounded-lg border border-white/[0.1] px-3 py-2 text-[11px] text-[#C4C4CE] hover:border-white/[0.24]"
            >
              Test Hindi
            </button>
            <button
              type="button"
              onClick={() =>
                void handlePreviewVoice(
                  'आज हम TypeScript API और SQLite performance चेक करेंगे।',
                  'analytical',
                )
              }
              className="rounded-lg border border-white/[0.1] px-3 py-2 text-[11px] text-[#C4C4CE] hover:border-white/[0.24]"
            >
              Test Hinglish
            </button>
          </div>

          {previewError && (
            <div className="rounded-xl border border-red-500/30 bg-red-950/20 px-3.5 py-2 text-[12px] text-red-200">
              {previewError}
            </div>
          )}

          {lastPreviewMeta && (
            <div className="rounded-lg border border-white/[0.06] bg-[#08080B] px-3 py-2 font-mono text-[11px] text-[#A1A1AA]">
              Last synthesis: {lastPreviewMeta.voiceId} · style={lastPreviewMeta.styleUsed} · lang={lastPreviewMeta.lang}
              {lastPreviewMeta.codeSwitched ? ' (code-switched)' : ''} · synth={lastPreviewMeta.synthMs}ms · audio={lastPreviewMeta.durationMs}ms · RTF={lastPreviewMeta.rtf}× · G2P={lastPreviewMeta.phonemeEngine}
            </div>
          )}
        </div>
      </section>

      {/* 3. Optional Audio Effects DSP Chain (with Raw Voice Bypass) */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Sliders className="mt-0.5 h-4 w-4 text-[#A78BFA]" />
            <div>
              <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                Optional Audio Effects (Web Audio DSP)
              </h2>
              <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                Shapes vocal warmth, resonance, and subtle metallic sheen post-synthesis. Turn on Raw Bypass to hear unmodified Kokoro-82M output directly.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => updateFx(DEFAULT_VOICE_EFFECTS)}
              className="rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#C4C4CE] hover:border-white/[0.25]"
            >
              JARVIS Preset
            </button>
            <button
              type="button"
              onClick={() => updateFx(RAW_VOICE_EFFECTS)}
              className="rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11px] text-[#C4C4CE] hover:border-white/[0.25]"
            >
              Raw Voice
            </button>
          </div>
        </div>

        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <ToggleRow
            title="Enable DSP processing"
            description="Applies EQ, subtle metallic texture, de-essing, and gentle compression."
            checked={fx.enabled}
            onToggle={() => updateFx({ enabled: !fx.enabled })}
          />
          <ToggleRow
            title="Raw voice bypass"
            description="Compare raw neural synthesis output directly with zero post-processing."
            checked={fx.rawBypass}
            onToggle={() => updateFx({ rawBypass: !fx.rawBypass })}
          />
          <ToggleRow
            title="Loudness normalization"
            description="Applies gentle makeup gain for consistent perceived loudness."
            checked={fx.normalizeLoudness}
            onToggle={() => updateFx({ normalizeLoudness: !fx.normalizeLoudness })}
          />
        </div>

        <div
          className={`grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2 ${
            !fx.enabled || fx.rawBypass ? 'opacity-45 pointer-events-none' : ''
          }`}
        >
          {[
            { label: 'Low-end warmth (105 Hz)', key: 'lowShelfDb' as const, min: -3, max: 4, step: 0.2, unit: ' dB' },
            { label: 'Lower-mid body (250 Hz)', key: 'lowMidDb' as const, min: -3, max: 4, step: 0.2, unit: ' dB' },
            { label: 'Presence clarity (2.4 kHz)', key: 'presenceDb' as const, min: -3, max: 4, step: 0.2, unit: ' dB' },
            { label: 'Subtle metallic texture', key: 'metallicTexture' as const, min: 0, max: 0.4, step: 0.02, unit: '%' },
            { label: 'De-esser (6.2 kHz)', key: 'deEssAmount' as const, min: 0, max: 1, step: 0.05, unit: '%' },
            { label: 'Compression', key: 'compressionAmount' as const, min: 0, max: 1, step: 0.05, unit: '%' },
            { label: 'Subtle room reflection', key: 'spatialMix' as const, min: 0, max: 0.28, step: 0.02, unit: '%' },
          ].map((ctrl) => (
            <label key={ctrl.key} className="block">
              <div className="flex justify-between text-[12px]">
                <span className="text-[#A1A1AA]">{ctrl.label}</span>
                <span className="font-mono text-[#F2F2F5] tabular-nums">
                  {ctrl.unit === '%'
                    ? `${Math.round(fx[ctrl.key] * 100)}%`
                    : `${fx[ctrl.key] > 0 ? '+' : ''}${fx[ctrl.key].toFixed(1)}${ctrl.unit}`}
                </span>
              </div>
              <input
                type="range"
                min={ctrl.min}
                max={ctrl.max}
                step={ctrl.step}
                value={fx[ctrl.key]}
                onChange={(e) => updateFx({ [ctrl.key]: parseFloat(e.target.value) })}
                className="mt-1.5 w-full"
              />
            </label>
          ))}
        </div>
      </section>

      {/* 4. Master Microphone Privacy & Permission Control */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-[14px] font-medium text-[#F2F2F5]">Microphone &amp; master privacy switch</h2>
            <p className="mt-1 text-[12px] text-[#8B8B96]">
              Current state:{' '}
              <span
                className={
                  micPrivacyInfo?.tone === 'emerald'
                    ? 'text-emerald-300'
                    : micPrivacyInfo?.tone === 'violet'
                      ? 'text-[#C4B5FD]'
                      : micPrivacyInfo?.tone === 'danger'
                        ? 'text-red-300'
                        : micPrivacyInfo?.tone === 'amber'
                          ? 'text-amber-300'
                          : 'text-[#C4C4CE]'
                }
              >
                {micPrivacyInfo?.label ?? (micActive ? 'Conversation active' : 'Microphone disabled')}
              </span>
              {' · '}Permission:{' '}
              <span
                className={
                  micPermission === 'granted'
                    ? 'text-emerald-300'
                    : micPermission === 'denied' || micPermission === 'unsupported'
                      ? 'text-red-300'
                      : 'text-[#C4C4CE]'
                }
              >
                {PERMISSION_LABELS[micPermission]}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshDevicesAndPermission()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              disabled={!settings.masterMicEnabled}
              onClick={() => void handleToggleMicTest()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.24] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Mic className="h-3.5 w-3.5" />
              {testingMic ? 'Stop mic test' : 'Test microphone'}
            </button>
            {(micActive || testingMic) && (
              <button
                type="button"
                onClick={handleEmergencyMicOff}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-950/30 px-3 py-1.5 text-[12px] font-medium text-red-200 hover:bg-red-950/50"
              >
                <MicOff className="h-3.5 w-3.5" />
                Stop listening now
              </button>
            )}
          </div>
        </div>

        <div className="border-t border-white/[0.06]">
          <ToggleRow
            title="Master microphone privacy switch"
            description="When OFF, ALL microphone listening is blocked immediately—including wake-word standby and conversation mode. This switch overrides every voice setting."
            checked={settings.masterMicEnabled}
            onToggle={() => {
              if (onToggleMasterMic) {
                onToggleMasterMic();
              } else {
                const next = !settings.masterMicEnabled;
                if (!next) handleEmergencyMicOff();
                onUpdateSettings({ masterMicEnabled: next });
              }
            }}
          />
        </div>

        {micPermission === 'denied' && (
          <div className="rounded-xl border border-red-500/30 bg-red-950/20 px-4 py-3 text-[12px] leading-relaxed text-red-200">
            Microphone access is currently blocked. Enable access in your browser site settings and in Windows Settings → Privacy &amp; security → Microphone.
          </div>
        )}

        <label className="block max-w-md">
          <span className="text-[12px] text-[#A1A1AA]">Input device</span>
          <select
            aria-label="Microphone input device"
            value={settings.selectedMicId}
            onChange={(e) => onUpdateSettings({ selectedMicId: e.target.value })}
            className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
          >
            <option value="">System default microphone</option>
            {micDevices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>
        </label>

        {testingMic && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#8B8B96]">
              <span>Live input level (local only)</span>
              <span className="font-mono tabular-nums">{Math.round(micTestLevel * 100)}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-[#A78BFA] transition-all duration-75"
                style={{ width: `${Math.min(100, Math.round(micTestLevel * 100))}%` }}
              />
            </div>
          </div>
        )}

        {micTestMessage && <p className="text-[12px] text-[#A1A1AA]">{micTestMessage}</p>}

        <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#8B8B96]">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
          <span>
            JARVIS never secretly activates your microphone, never uploads standby wake-word audio to OpenRouter, and never stores raw microphone recordings.
          </span>
        </div>
      </section>

      {/* 5. Wake-Word Standby & Sleep Commands */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div>
          <h2 className="text-[14px] font-medium text-[#F2F2F5]">Wake-word standby &amp; conversation mode</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Wake-word standby runs independently from the conversation microphone. Turning the conversation mic OFF returns to standby instead of disabling wake-word detection.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {LISTENING_MODES.map((m) => {
            const active = settings.listeningMode === m.key;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => onUpdateSettings({ listeningMode: m.key })}
                className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                  active
                    ? 'border-[#7C3AED]/60 bg-[#14141B] text-[#F2F2F5]'
                    : 'border-white/[0.06] text-[#A1A1AA] hover:border-white/[0.14]'
                }`}
              >
                <div className="text-[13px] font-medium">{m.label}</div>
                <div className="mt-1 text-[11px] leading-snug text-[#6E6E7A]">{m.note}</div>
              </button>
            );
          })}
        </div>

        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <ToggleRow
            title='Wake-word standby ("Jarvis")'
            description='Listens locally in this open tab for "Jarvis" → responds "Yes?" → activates the conversation mic automatically.'
            checked={settings.wakeWordEnabled}
            onToggle={() => onUpdateSettings({ wakeWordEnabled: !settings.wakeWordEnabled })}
          />
          <ToggleRow
            title="Subtle audio chimes"
            description="Plays a quiet local tone when starting listening or finishing a reply."
            checked={settings.chimeEnabled}
            onToggle={() => onUpdateSettings({ chimeEnabled: !settings.chimeEnabled })}
          />
        </div>

        <div className="space-y-3 border-t border-white/[0.06] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-medium text-[#F2F2F5]">Sleep commands</div>
              <p className="mt-0.5 text-[11px] text-[#8B8B96]">
                Matched locally (without calling OpenRouter) to end active conversation and return to wake-word standby.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({ sleepCommands: [...DEFAULT_SLEEP_COMMANDS.slice(0, 5)] })
              }
              className="text-[11px] text-[#A1A1AA] hover:text-[#F2F2F5]"
            >
              Reset defaults
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(settings.sleepCommands ?? DEFAULT_SLEEP_COMMANDS.slice(0, 5)).map((phrase) => (
              <span
                key={phrase}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#14141B] px-2.5 py-1 text-[11px] text-[#E4E4EA]"
              >
                <span>&ldquo;{phrase}&rdquo;</span>
                <button
                  type="button"
                  aria-label={`Remove sleep command ${phrase}`}
                  onClick={() =>
                    onUpdateSettings({
                      sleepCommands: (settings.sleepCommands ?? []).filter((p) => p !== phrase),
                    })
                  }
                  className="text-[#6E6E7A] hover:text-red-300"
                >
                  ×
                </button>
              </span>
            ))}
          </div>

          <div className="flex gap-2 max-w-sm">
            <input
              type="text"
              value={sleepDraft}
              onChange={(e) => setSleepDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const clean = sleepDraft.trim().toLowerCase();
                  if (!clean) return;
                  const existing = settings.sleepCommands ?? [];
                  if (!existing.includes(clean)) {
                    onUpdateSettings({ sleepCommands: [...existing, clean] });
                  }
                  setSleepDraft('');
                }
              }}
              placeholder="Add custom phrase (e.g. rest now)"
              className="flex-1 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder:text-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
            />
            <button
              type="button"
              onClick={() => {
                const clean = sleepDraft.trim().toLowerCase();
                if (!clean) return;
                const existing = settings.sleepCommands ?? [];
                if (!existing.includes(clean)) {
                  onUpdateSettings({ sleepCommands: [...existing, clean] });
                }
                setSleepDraft('');
              }}
              className="rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-white/[0.24]"
            >
              Add
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 border-t border-white/[0.06] pt-4">
          <label className="block">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Inactivity timeout (returns to standby)</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {settings.inactivityTimeoutSec}s
              </span>
            </div>
            <input
              type="range"
              min={10}
              max={180}
              step={5}
              value={settings.inactivityTimeoutSec}
              onChange={(e) =>
                onUpdateSettings({ inactivityTimeoutSec: parseInt(e.target.value, 10) })
              }
              className="mt-2 w-full"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Listening sensitivity (VAD)</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {Math.round(settings.listeningSensitivity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1.0}
              step={0.05}
              value={settings.listeningSensitivity}
              onChange={(e) =>
                onUpdateSettings({ listeningSensitivity: parseFloat(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </label>
        </div>
      </section>

      {/* 6. Conversation & Emotional Intelligence Connection */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-[14px] font-medium text-[#F2F2F5]">
              Conversation &amp; 22-state emotional voice mapping
            </h2>
            <p className="mt-1 text-[12px] text-[#8B8B96]">
              Current emotion <strong className="text-[#C4C4CE] capitalize">{currentEmotion}</strong> maps to speaking style{' '}
              <strong className="text-[#DDD6FE] capitalize">{mappedStyleForEmotion}</strong>. {liveModulation.deliveryStyle}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenEmotionSettings}
            className="self-start rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#C4C4CE] hover:border-white/[0.2] hover:text-[#F2F2F5] whitespace-nowrap shrink-0"
          >
            Inspect 22 states
          </button>
        </div>

        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <ToggleRow
            title="Automatic language detection"
            description="Detects spoken English, Hindi, and Hinglish code-switching per turn."
            checked={settings.autoLanguageDetection}
            onToggle={() =>
              onUpdateSettings({ autoLanguageDetection: !settings.autoLanguageDetection })
            }
          />
          <ToggleRow
            title="Allow interruption while speaking (barge-in)"
            description="Speaking over JARVIS halts audio output immediately and returns straight to listening."
            checked={settings.speechInterruptionEnabled}
            onToggle={() =>
              onUpdateSettings({
                speechInterruptionEnabled: !settings.speechInterruptionEnabled,
              })
            }
          />
          <ToggleRow
            title="Automatic response playback"
            description="Speak JARVIS’s replies aloud automatically during voice sessions."
            checked={settings.autoResponsePlayback}
            onToggle={() =>
              onUpdateSettings({ autoResponsePlayback: !settings.autoResponsePlayback })
            }
          />
          <ToggleRow
            title="Emotional voice delivery modulation"
            description="Maps JARVIS's response intention (not blind mirroring) onto speaking style, neural blend, speed, and pauses."
            checked={settings.emotionalVoiceDelivery}
            onToggle={() =>
              onUpdateSettings({
                emotionalVoiceDelivery: !settings.emotionalVoiceDelivery,
              })
            }
          />
        </div>
      </section>

      {/* 7. Future Authorized Custom Voice Adaptation (Local-Only, Consent-Gated) */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 text-[#A78BFA]" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                Future Custom Voice Adaptation (Local Vault)
              </h2>
              <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
                Not trained
              </span>
            </div>
            <p className="mt-1 text-[12px] text-[#8B8B96]">
              {customVault?.trainingNote ??
                'Architected for future local-only GPU training with explicit consent verification. No custom voice has been trained or activated; JARVIS Core remains active.'}
            </p>
          </div>
        </div>

        <div className="space-y-3 border-t border-white/[0.06] pt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={sampleLabel}
              onChange={(e) => setSampleLabel(e.target.value)}
              placeholder="Sample label (e.g. Authorized narrator take 1)"
              className="rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder:text-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
            />
            <input
              type="text"
              value={consentText}
              onChange={(e) => setConsentText(e.target.value)}
              placeholder="Consent statement confirming ownership / permission"
              className="rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder:text-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
            />
          </div>

          <label className="flex items-start gap-2.5 text-[12px] text-[#A1A1AA]">
            <input
              type="checkbox"
              checked={rightsChecked}
              onChange={(e) => setRightsChecked(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm I own or hold explicit written permission to use this voice recording locally, and it does not imitate any unauthorized or copyrighted person.
            </span>
          </label>

          <div className="flex items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/wav,audio/mpeg,audio/mp3,audio/webm,audio/ogg,audio/flac"
              onChange={(e) => void handleUploadSample(e.target.files?.[0] ?? null)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingSample}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141B] px-3.5 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-45"
            >
              {uploadingSample ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Save local sample
            </button>
            <span className="text-[11px] text-[#6E6E7A]">
              Stored strictly in local workspace (no cloud upload).
            </span>
          </div>

          {vaultFeedback && (
            <div
              className={`rounded-lg border px-3 py-2 text-[12px] ${
                vaultFeedback.ok
                  ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                  : 'border-red-500/25 bg-red-950/20 text-red-200'
              }`}
            >
              {vaultFeedback.text}
            </div>
          )}

          {customVault && customVault.recordings.length > 0 && (
            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-[#08080B]">
              {customVault.recordings.map((rec) => (
                <div key={rec.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12px]">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[#F2F2F5]">{rec.label}</div>
                    <div className="text-[11px] text-[#6E6E7A]">
                      {formatBytes(rec.sizeBytes)} · Consent recorded {new Date(rec.createdAtIso).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSample(rec.id)}
                    className="rounded-md p-1.5 text-[#6E6E7A] hover:text-red-300"
                    aria-label={`Delete ${rec.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
