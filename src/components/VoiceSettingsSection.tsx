import React, { useCallback, useEffect, useState } from 'react';
import {
  Mic,
  MicOff,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Volume2,
} from 'lucide-react';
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
  elevenLabsPreviewPlayer,
  fetchElevenLabsVoices,
  fetchVoiceStatus,
  type ElevenLabsVoiceOption,
  type VoiceStatusResponse,
} from '../services/voiceOrchestrator';
import type {
  EmotionKey,
  JarvisSettings,
  ListeningMode,
  MicPermissionState,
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

export const VoiceSettingsSection: React.FC<VoiceSettingsSectionProps> = ({
  settings,
  currentEmotion,
  micActive,
  micPrivacyInfo,
  onUpdateSettings,
  onToggleMasterMic,
  onDisableMic,
  onOpenEmotionSettings,
  onOpenIntegrations,
}) => {
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatusResponse | null>(null);
  const [elevenLabsVoices, setElevenLabsVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [micDevices, setMicDevices] = useState<MicDeviceInfo[]>([]);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestMessage, setMicTestMessage] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [sleepDraft, setSleepDraft] = useState('');

  const refreshDevicesAndPermission = useCallback(async () => {
    const [perm, devices] = await Promise.all([
      microphoneService.checkPermissionStatus(),
      microphoneService.listInputDevices(),
    ]);
    setMicPermission(perm);
    setMicDevices(devices);
  }, []);

  useEffect(() => {
    void fetchVoiceStatus().then((status) => {
      setVoiceStatus(status);
      if (status?.elevenLabsConfigured) {
        void fetchElevenLabsVoices().then((res) => {
          if (res?.voices) {
            setElevenLabsVoices(res.voices);
          }
        });
      }
    });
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
  }, [refreshDevicesAndPermission]);

  useEffect(() => {
    return () => {
      if (testingMic) {
        microphoneService.stop();
      }
      elevenLabsPreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
    };
  }, [testingMic]);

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

  const handlePreviewVoice = async () => {
    if (previewPlaying) {
      elevenLabsPreviewPlayer.cancel();
      browserTtsPreviewService.cancel();
      setPreviewPlaying(false);
      return;
    }
    setPreviewPlaying(true);
    const sampleText =
      settings.preferredLanguage === 'hi-IN'
        ? 'नमस्ते, मैं जार्विस हूँ। मैं सुन रहा हूँ, बताइए आज हम किस विषय पर काम करें?'
        : 'Good evening. I am JARVIS, ready to listen and assist whenever you need me.';

    const modulation = getEmotionalVoiceModulation({
      userEmotionalContext: currentEmotion,
      jarvisResponseIntention: currentEmotion,
      baseRate: settings.speechPace,
      baseVolume: settings.voiceVolume,
      enabled: settings.emotionalVoiceDelivery,
    });

    const useElevenLabs =
      Boolean(voiceStatus?.elevenLabsConfigured) &&
      settings.voiceOutputProvider !== 'browser';

    if (useElevenLabs) {
      const ok = await elevenLabsPreviewPlayer.speak(sampleText, {
        voiceId: settings.elevenLabsVoiceId || undefined,
        emotion: settings.emotionalVoiceDelivery ? currentEmotion : 'neutral',
        speed: Math.max(0.7, Math.min(1.2, modulation.rateMultiplier)),
        volume: modulation.volumeMultiplier,
      });
      if (ok) {
        setPreviewPlaying(false);
        return;
      }
    }

    await browserTtsPreviewService.speak(sampleText, {
      rate: modulation.rateMultiplier,
      pitch: modulation.pitch,
      volume: modulation.volumeMultiplier,
      lang: settings.preferredLanguage === 'auto' ? 'en-GB' : settings.preferredLanguage,
      voiceUri: settings.selectedVoiceUri || undefined,
    });
    setPreviewPlaying(false);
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

  return (
    <div className="space-y-6">
      {/* 1. Voice Identity & Output */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-[14px] font-medium text-[#F2F2F5]">Voice identity &amp; output</h2>
            <p className="mt-1 text-[12px] text-[#8B8B96]">
              Maintains one consistent deep, mature, composed male voice across English and Hindi.
              {voiceStatus
                ? voiceStatus.elevenLabsConfigured
                  ? ` ElevenLabs voice output is active (${voiceStatus.elevenLabsModel ?? 'eleven_multilingual_v2'}) with automatic browser speech fallback.`
                  : voiceStatus.openRouterConfigured
                    ? ` Voice runs via local browser speech + OpenRouter (${voiceStatus.chatModel}). Add an optional ElevenLabs key in API & Integrations for neural voice synthesis.`
                    : ' Configure your OpenRouter key in API & Integrations for live AI voice replies; local speech preview works now.'
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handlePreviewVoice()}
            className="inline-flex items-center gap-2 self-start rounded-lg border border-white/[0.12] bg-[#14141B] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] transition-colors hover:border-white/[0.24] whitespace-nowrap shrink-0"
          >
            {previewPlaying ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop preview
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Preview voice
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Voice output engine</span>
            <select
              aria-label="Voice output engine"
              value={settings.voiceOutputProvider}
              onChange={(e) =>
                onUpdateSettings({ voiceOutputProvider: e.target.value as VoiceOutputProvider })
              }
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
            >
              <option value="auto">
                Auto ({voiceStatus?.elevenLabsConfigured ? 'ElevenLabs active' : 'Browser speech fallback'})
              </option>
              <option value="elevenlabs">ElevenLabs TTS</option>
              <option value="browser">Browser speech only</option>
            </select>
          </label>

          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">ElevenLabs voice</span>
            {elevenLabsVoices.length > 0 ? (
              <select
                aria-label="ElevenLabs voice"
                value={settings.elevenLabsVoiceId}
                onChange={(e) => onUpdateSettings({ elevenLabsVoiceId: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
              >
                <option value="">
                  Server default ({voiceStatus?.elevenLabsDefaultVoiceId || 'Daniel'})
                </option>
                {elevenLabsVoices.map((v) => (
                  <option key={v.voiceId} value={v.voiceId}>
                    {v.name}
                    {v.accent ? ` — ${v.accent}` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                aria-label="ElevenLabs voice ID"
                value={settings.elevenLabsVoiceId}
                onChange={(e) =>
                  onUpdateSettings({
                    elevenLabsVoiceId: e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48),
                  })
                }
                placeholder={
                  voiceStatus?.elevenLabsConfigured
                    ? `Default (${voiceStatus.elevenLabsDefaultVoiceId})`
                    : 'Add key in API & Integrations'
                }
                className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder:text-[#5C5C66] outline-none focus:border-[#7C3AED]/60 font-mono"
              />
            )}
            <p className="mt-1 text-[11px] text-[#5C5C66]">
              {voiceStatus?.elevenLabsConfigured ? (
                'Choose any voice from your ElevenLabs library, or leave blank for default.'
              ) : (
                <>
                  Optional neural TTS.{' '}
                  {onOpenIntegrations ? (
                    <button
                      type="button"
                      onClick={onOpenIntegrations}
                      className="text-[#C4B5FD] underline underline-offset-2 hover:text-[#EDE9FE]"
                    >
                      Configure in API &amp; Integrations
                    </button>
                  ) : (
                    'Configure in Settings → API & Integrations.'
                  )}
                </>
              )}
            </p>
          </label>

          <label className="block">
            <span className="text-[12px] text-[#A1A1AA]">Browser fallback voice</span>
            <select
              aria-label="Browser fallback voice"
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
            <p className="mt-1 text-[11px] text-[#5C5C66]">
              English &amp; Hindi are active. Assamese (অসমীয়া) is reserved in the language contract for a future update.
            </p>
          </label>

          <div className="space-y-4">
            <label className="block">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#A1A1AA]">Speaking speed</span>
                <span className="font-mono text-[#F2F2F5] tabular-nums">
                  {settings.speechPace.toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.4}
                step={0.05}
                value={settings.speechPace}
                onChange={(e) =>
                  onUpdateSettings({ speechPace: parseFloat(e.target.value) })
                }
                className="mt-2 w-full"
              />
            </label>

            <label className="block">
              <div className="flex items-center justify-between text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                  <Volume2 className="h-3.5 w-3.5" />
                  Voice volume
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
                onChange={(e) =>
                  onUpdateSettings({ voiceVolume: parseFloat(e.target.value) })
                }
                className="mt-2 w-full"
              />
            </label>
          </div>
        </div>
      </section>

      {/* 2. Master Microphone Privacy & Permission Control */}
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
            Microphone access is currently blocked. Wake-word detection cannot listen while permission is denied. Enable access in your browser site settings and in Windows Settings → Privacy &amp; security → Microphone.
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

        {micTestMessage && (
          <p className="text-[12px] text-[#A1A1AA]">{micTestMessage}</p>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#8B8B96]">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
          <span>
            JARVIS never secretly activates your microphone, never uploads standby wake-word audio to OpenRouter, and never stores raw microphone recordings.
          </span>
        </div>
      </section>

      {/* 3. Wake-Word Standby, Sleep Commands & Desktop Compatibility */}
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
            description='Listens locally in this open tab for "Jarvis" → responds "Yes?" → activates the conversation mic automatically. Does not send standby audio to OpenRouter.'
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

        {/* Configurable Sleep Commands */}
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

        {/* Honest Browser Prototype vs Native Windows Desktop Companion */}
        <div className="rounded-xl border border-white/[0.06] bg-[#07070B] p-4 space-y-2 text-[11.5px] leading-relaxed text-[#8B8B96]">
          <div className="text-[12px] font-medium text-[#E4E4EA]">
            Browser prototype vs. Windows desktop companion
          </div>
          <p>
            <strong className="text-[#C4C4CE]">Works now (browser prototype):</strong> Saying &ldquo;Jarvis&rdquo; → &ldquo;Yes?&rdquo;, auto-activating conversation mode, follow-up replies via OpenRouter, local sleep commands, inactivity timeout, and the master microphone privacy switch while this browser tab is open with microphone permission granted.
          </p>
          <p>
            <strong className="text-[#C4C4CE]">Requires future native Windows companion (not yet implemented):</strong> Always-on wake-word detection when the browser is closed or minimised, Windows system tray operation, waking from minimised state, launch on Windows startup, and fully offline on-device wake-word engines (browser Web Speech API itself relies on the browser vendor&apos;s speech engine).
          </p>
        </div>
      </section>

      {/* 4. Conversation Behaviour */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] px-6 py-2 divide-y divide-white/[0.06]">
        <div className="py-4">
          <h2 className="text-[14px] font-medium text-[#F2F2F5]">Conversation behaviour</h2>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">
            Voice and typed messages share the same active thread in Conversations, where you can review or delete transcripts anytime.
          </p>
        </div>
        <ToggleRow
          title="Automatic language detection"
          description="Detects spoken English, Hindi, and Hinglish code-switching per turn and replies in your language."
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
      </section>

      {/* 5. Emotional Intelligence Delivery */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-[14px] font-medium text-[#F2F2F5]">
              Emotional intelligence &amp; vocal delivery
            </h2>
            <p className="mt-1 text-[12px] text-[#8B8B96]">
              Separates detected user emotion, JARVIS’s response intention, and sphere expression internally. Current style: {liveModulation.deliveryStyle}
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
            title="Autonomous emotional expression"
            description="Lets JARVIS update tone and sphere expression naturally from conversation context."
            checked={settings.autoExpressiveTransitions}
            onToggle={() =>
              onUpdateSettings({
                autoExpressiveTransitions: !settings.autoExpressiveTransitions,
              })
            }
          />
          <ToggleRow
            title="Emotional voice delivery modulation"
            description="Subtly adapts pacing, pauses, warmth, and energy based on response intention while preserving the same voice identity."
            checked={settings.emotionalVoiceDelivery}
            onToggle={() =>
              onUpdateSettings({
                emotionalVoiceDelivery: !settings.emotionalVoiceDelivery,
              })
            }
          />
        </div>
      </section>
    </div>
  );
};
