import type {
  EmotionKey,
  ListeningMode,
  VoiceLanguage,
  VoiceOutputProvider,
  VoiceSessionStatus,
  VoiceTransportMode,
} from '../types/jarvis';
import type {
  ISpeechRecognitionService,
  ISpeechSynthesisService,
  SpeechRecognitionCallbacks,
} from './contracts';
import { optionalAuthHeaders } from '../lib/firebase';
import { microphoneService } from './microphoneService';
import {
  computeNextStateOnConversationEnd,
  detectSleepCommand,
  detectSpokenLanguage,
  detectWakeWord,
  getEmotionalVoiceModulation,
  isTimeoutExpired,
  selectBestVoice,
  VadDetector,
} from './voiceEngine';
import {
  beginVoiceTurn,
  extractSpeakableSentences,
  finishVoiceTurn,
  markVoiceAudioDecoded,
  markVoiceModelDone,
  markVoicePlaybackStart,
  markVoiceTtsChunkReady,
  markVoiceTtsRequest,
} from './voiceLatencyTracker';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export class BrowserSpeechRecognitionService implements ISpeechRecognitionService {
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private mode: 'none' | 'wake' | 'command' = 'none';
  private active = false;

  isSupported(): boolean {
    return Boolean(getSpeechRecognitionCtor());
  }

  startWakeWordListener(
    keyword: string,
    onDetected: (trailingCommand: string) => void,
    options?: { lang?: string; onInterim?: (text: string) => void; onError?: (err: string) => void },
  ): void {
    this.stop();
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      options?.onError?.('Speech recognition is not supported in this browser.');
      return;
    }

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = options?.lang || 'en-IN';
    this.recognition = rec;
    this.mode = 'wake';
    this.active = true;

    rec.onresult = (event) => {
      let latest = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        latest += res[0]?.transcript ?? '';
      }
      const trimmed = latest.trim();
      if (!trimmed) return;
      options?.onInterim?.(trimmed);
      const match = detectWakeWord(trimmed, keyword);
      if (match.detected) {
        this.active = false;
        this.mode = 'none';
        try {
          rec.stop();
        } catch {
          // Ignore
        }
        onDetected(match.trailingCommand);
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      options?.onError?.(ev.error ?? 'Speech recognition error');
    };

    rec.onend = () => {
      if (this.active && this.mode === 'wake') {
        // Keep wake listener alive cleanly while user has Wake Word mode active
        try {
          rec.start();
        } catch {
          // Ignore restart race
        }
      }
    };

    try {
      rec.start();
    } catch (err) {
      options?.onError?.(err instanceof Error ? err.message : 'Unable to start wake-word listener.');
    }
  }

  startCommandCapture(callbacks: SpeechRecognitionCallbacks, options?: { lang?: string }): void {
    this.stop();
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      callbacks.onError?.('Speech recognition is not supported in this browser.');
      return;
    }

    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = options?.lang || 'en-IN';
    this.recognition = rec;
    this.mode = 'command';
    this.active = true;

    let finalBuffer = '';
    let deliveredFinal = false;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalBuffer += `${text} `;
        } else {
          interim += text;
        }
      }
      const cleanInterim = (finalBuffer + interim).trim();
      if (cleanInterim) {
        callbacks.onInterim?.(cleanInterim);
      }
      if (finalBuffer.trim() && !deliveredFinal) {
        deliveredFinal = true;
        callbacks.onFinal(finalBuffer.trim());
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      callbacks.onError?.(ev.error ?? 'Speech recognition error');
    };

    rec.onend = () => {
      this.active = false;
      this.mode = 'none';
      if (!deliveredFinal && finalBuffer.trim()) {
        deliveredFinal = true;
        callbacks.onFinal(finalBuffer.trim());
      }
      callbacks.onEnd?.();
    };

    try {
      rec.start();
    } catch (err) {
      callbacks.onError?.(err instanceof Error ? err.message : 'Unable to start speech capture.');
    }
  }

  stop(): void {
    this.active = false;
    this.mode = 'none';
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore
      }
    }
  }
}

export class BrowserSpeechSynthesisService implements ISpeechSynthesisService {
  private amplitudeTimer: number | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  speak(
    text: string,
    options?: {
      rate?: number;
      pitch?: number;
      volume?: number;
      lang?: string;
      voiceUri?: string;
      onStart?: () => void;
      onAmplitude?: (level: number) => void;
    },
  ): Promise<void> {
    this.cancel();
    if (!this.isSupported() || !text.trim()) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const synth = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = synth.getVoices().map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        default: v.default,
      }));
      const targetLang = (options?.lang as VoiceLanguage) ?? 'en-GB';
      const chosen = selectBestVoice(voices, targetLang, options?.voiceUri);
      if (chosen) {
        const nativeVoice = synth.getVoices().find((v) => v.voiceURI === chosen.voiceURI);
        if (nativeVoice) {
          utterance.voice = nativeVoice;
        }
      }

      utterance.lang = chosen?.lang || options?.lang || 'en-GB';
      utterance.rate = Math.min(1.5, Math.max(0.68, options?.rate ?? 1.0));
      utterance.pitch = Math.min(1.3, Math.max(0.7, options?.pitch ?? 0.96));
      utterance.volume = Math.min(1.0, Math.max(0.0, options?.volume ?? 0.9));
      this.activeUtterance = utterance;

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (this.amplitudeTimer !== null) {
          window.clearInterval(this.amplitudeTimer);
          this.amplitudeTimer = null;
        }
        options?.onAmplitude?.(0);
        if (this.activeUtterance === utterance) {
          this.activeUtterance = null;
        }
        resolve();
      };

      utterance.onstart = () => {
        options?.onStart?.();
        if (options?.onAmplitude) {
          let step = 0;
          this.amplitudeTimer = window.setInterval(() => {
            step += 0.42;
            const envelope = 0.28 + Math.abs(Math.sin(step) * Math.cos(step * 0.58)) * 0.56;
            options.onAmplitude?.(envelope);
          }, 60);
        }
      };

      utterance.onend = finish;
      utterance.onerror = finish;

      try {
        synth.speak(utterance);
      } catch {
        finish();
      }
    });
  }

  cancel(): void {
    if (this.amplitudeTimer !== null) {
      window.clearInterval(this.amplitudeTimer);
      this.amplitudeTimer = null;
    }
    this.activeUtterance = null;
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }
}

export interface VoiceOrchestratorConfig {
  listeningMode: ListeningMode;
  masterMicEnabled: boolean;
  wakeWordEnabled: boolean;
  sleepCommands?: string[];
  preferredLanguage: VoiceLanguage;
  autoLanguageDetection: boolean;
  speechInterruptionEnabled: boolean;
  autoResponsePlayback: boolean;
  inactivityTimeoutSec: number;
  listeningSensitivity: number;
  emotionalVoiceDelivery: boolean;
  speechPace: number;
  voiceVolume: number;
  selectedMicId: string;
  selectedVoiceUri: string;
  voiceOutputProvider: VoiceOutputProvider;
  elevenLabsVoiceId: string;
  currentEmotion: EmotionKey;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  authToken?: string | null;
}

export interface VoiceOrchestratorCallbacks {
  onStatusChange: (status: VoiceSessionStatus, caption: string) => void;
  onTransportChange: (mode: VoiceTransportMode) => void;
  onAudioLevel: (level: number) => void;
  onTranscriptMessage: (role: 'user' | 'assistant', text: string, language?: string) => void;
  onFallbackUserUtterance: (text: string, language: string) => Promise<{
    reply: string;
    userEmotion: EmotionKey;
    jarvisEmotion: EmotionKey;
  } | null>;
  onError: (message: string, code: string) => void;
  onMicStateChange: (active: boolean) => void;
  onConversationStateChange?: (active: boolean) => void;
  onWakeStandbyChange?: (active: boolean) => void;
  onInterrupted: () => void;
  onSessionStopped: () => void;
}

export interface VoiceStatusResponse {
  ok: boolean;
  openRouterConfigured?: boolean;
  openRouterSource?: 'vault' | 'env' | 'none';
  elevenLabsConfigured?: boolean;
  elevenLabsSource?: 'vault' | 'env' | 'none';
  elevenLabsModel?: string;
  elevenLabsDefaultVoiceId?: string;
  chatConfigured?: boolean;
  chatProvider?: 'openrouter' | null;
  chatModel: string;
  fallbackModel?: string;
  languages: { supported: string[]; planned: string[] };
  notes: string;
}

export interface ElevenLabsVoiceOption {
  voiceId: string;
  name: string;
  category?: string;
  accent?: string;
  description?: string;
}

async function safeOptionalHeaders(): Promise<Record<string, string>> {
  try {
    return await optionalAuthHeaders();
  } catch {
    return {};
  }
}

export async function fetchVoiceStatus(): Promise<VoiceStatusResponse | null> {
  try {
    const headers = await safeOptionalHeaders();
    const res = await fetch('/api/voice/status', { headers });
    if (!res.ok) return null;
    return (await res.json()) as VoiceStatusResponse;
  } catch {
    return null;
  }
}

export async function fetchElevenLabsVoices(): Promise<{
  voices: ElevenLabsVoiceOption[];
  defaultVoiceId: string;
} | null> {
  try {
    const headers = await safeOptionalHeaders();
    const res = await fetch('/api/voice/elevenlabs/voices', { headers });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      voices?: ElevenLabsVoiceOption[];
      defaultVoiceId?: string;
    };
    if (!Array.isArray(data.voices)) return null;
    return {
      voices: data.voices,
      defaultVoiceId: typeof data.defaultVoiceId === 'string' ? data.defaultVoiceId : '',
    };
  } catch {
    return null;
  }
}

/**
 * Plays synthesized MP3 audio returned by /api/voice/tts via Web Audio API,
 * exposing real waveform RMS amplitude for the 3D sphere and instant barge-in stop.
 */
export class ElevenLabsTtsPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private abortController: AbortController | null = null;
  private currentResolve: ((ok: boolean) => void) | null = null;
  private generation = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      this.ctx = new Ctor();
      this.gainNode = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private stopMeter() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private finish(ok: boolean, onAmplitude?: (level: number) => void) {
    this.stopMeter();
    onAmplitude?.(0);
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
        this.source.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.source = null;
    }
    const resolve = this.currentResolve;
    this.currentResolve = null;
    resolve?.(ok);
  }

  async speak(
    text: string,
    options: {
      voiceId?: string;
      speed?: number;
      volume?: number;
      stability?: number;
      style?: number;
      emotion?: EmotionKey;
      onStart?: () => void;
      onAmplitude?: (level: number) => void;
    } = {},
  ): Promise<boolean> {
    this.cancel();
    const myGen = ++this.generation;
    const clean = text.trim();
    if (!clean) return false;

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const authHeaders = await safeOptionalHeaders();
      const response = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          text: clean.slice(0, 2000),
          voiceId: options.voiceId || undefined,
          emotion: options.emotion,
          speed: options.speed,
          stability: options.stability,
          style: options.style,
        }),
        signal: controller.signal,
      });

      if (!response.ok || myGen !== this.generation) {
        return false;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (myGen !== this.generation || arrayBuffer.byteLength === 0) {
        return false;
      }
      markVoiceTtsChunkReady();

      const ctx = this.ensureContext();
      if (!ctx || !this.gainNode || !this.analyser) {
        return false;
      }

      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
      if (myGen !== this.generation) return false;
      markVoiceAudioDecoded();

      this.gainNode.gain.value = Math.max(0, Math.min(1, options.volume ?? 0.9));

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.gainNode);
      this.source = source;

      const dataArray = new Uint8Array(this.analyser.frequencyBinCount);
      const tick = () => {
        if (myGen !== this.generation || !this.analyser) return;
        this.analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const v = (dataArray[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        options.onAmplitude?.(Math.min(1, rms * 3.8));
        this.rafId = requestAnimationFrame(tick);
      };

      return await new Promise<boolean>((resolve) => {
        this.currentResolve = resolve;
        source.onended = () => {
          if (myGen === this.generation) {
            this.finish(true, options.onAmplitude);
          } else {
            resolve(false);
          }
        };
        markVoicePlaybackStart();
        options.onStart?.();
        this.rafId = requestAnimationFrame(tick);
        source.start(0);
      });
    } catch {
      return false;
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  cancel() {
    this.generation++;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.finish(false);
  }

  dispose() {
    this.cancel();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.gainNode = null;
      this.analyser = null;
    }
  }
}

/**
 * Coordinates provider-independent real two-way voice conversation:
 *   User speech -> Local browser STT -> OpenRouter orchestrator (/api/chat)
 *   -> ElevenLabs TTS (optional BYOK) or local browser Speech Synthesis.
 *
 * Wake-word privacy: While in standby waiting for "Jarvis", audio stays strictly
 * local in the browser speech recognizer and is never sent to any AI API.
 */
export class VoiceOrchestrator {
  private stt = new BrowserSpeechRecognitionService();
  private tts = new BrowserSpeechSynthesisService();
  private elevenLabsPlayer = new ElevenLabsTtsPlayer();
  private elevenLabsAvailable = false;
  private vad = new VadDetector();
  private config: VoiceOrchestratorConfig | null = null;
  private callbacks: VoiceOrchestratorCallbacks | null = null;
  private transport: VoiceTransportMode = 'idle';
  private status: VoiceSessionStatus = 'inactive';
  private active = false;
  private conversationActive = false;
  private wakeStandbyActive = false;
  private lastActivityMs = Date.now();
  private inactivityTimer: number | null = null;
  private wakeAwaitingCommand = false;
  private speakingGuard = false;
  private bargeInInProgress = false;
  private visibilityHandler: (() => void) | null = null;
  private turnInFlight = false;
  private lastUtteranceText = '';
  private lastUtteranceAtMs = 0;
  private speechQueue: string[] = [];
  private speechQueueDraining = false;
  private speechBuffer = '';
  private streamingSpeechLang = 'en-GB';
  private streamingSpeechEmotion: EmotionKey = 'neutral';
  private streamGen = 0;

  get isRunning(): boolean {
    return this.active;
  }

  get isConversationActive(): boolean {
    return this.conversationActive;
  }

  get isWakeStandbyActive(): boolean {
    return this.wakeStandbyActive;
  }

  get currentTransport(): VoiceTransportMode {
    return this.transport;
  }

  private setConversationActive(next: boolean) {
    if (this.conversationActive === next) return;
    this.conversationActive = next;
    this.callbacks?.onConversationStateChange?.(next);
  }

  private setWakeStandbyActive(next: boolean) {
    if (this.wakeStandbyActive === next) return;
    this.wakeStandbyActive = next;
    this.callbacks?.onWakeStandbyChange?.(next);
  }

  private bindVisibilityListener() {
    if (typeof document === 'undefined' || this.visibilityHandler) return;
    this.visibilityHandler = () => {
      if (!this.active || !this.wakeStandbyActive) return;
      if (document.hidden) {
        this.setStatus(
          'standby-wake',
          'Wake-word standby · Tab hidden (browser may pause listening)',
        );
      } else {
        this.setStatus(
          'standby-wake',
          'Wake-word standby · Listening locally for "Jarvis"',
        );
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private unbindVisibilityListener() {
    if (typeof document !== 'undefined' && this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  updateConfig(patch: Partial<VoiceOrchestratorConfig>) {
    if (!this.config) return;
    this.config = { ...this.config, ...patch };
    this.vad.updateConfig({ sensitivity: this.config.listeningSensitivity });
    microphoneService.setSensitivity(this.config.listeningSensitivity);
    if (patch.masterMicEnabled === false) {
      this.stop();
    }
  }

  setMasterMicEnabled(enabled: boolean) {
    if (this.config) {
      this.config.masterMicEnabled = enabled;
    }
    if (!enabled) {
      this.stop();
    }
  }

  private setStatus(status: VoiceSessionStatus, caption: string) {
    this.status = status;
    this.callbacks?.onStatusChange(status, caption);
  }

  private setTransport(mode: VoiceTransportMode) {
    this.transport = mode;
    this.callbacks?.onTransportChange(mode);
  }

  private touchActivity() {
    this.lastActivityMs = Date.now();
  }

  private startInactivityMonitor() {
    this.stopInactivityMonitor();
    this.inactivityTimer = window.setInterval(() => {
      if (!this.active || !this.config) return;
      if (this.status === 'speaking' || this.status === 'thinking' || this.status === 'standby-wake') {
        return;
      }
      if (isTimeoutExpired(this.lastActivityMs, Date.now(), this.config.inactivityTimeoutSec)) {
        this.endConversation('Inactivity timeout · Returning to wake-word standby.');
      }
    }, 2000);
  }

  private stopInactivityMonitor() {
    if (this.inactivityTimer !== null) {
      window.clearInterval(this.inactivityTimer);
      this.inactivityTimer = null;
    }
  }

  async start(
    config: VoiceOrchestratorConfig,
    callbacks: VoiceOrchestratorCallbacks,
  ): Promise<void> {
    const enterWakeStandby = config.masterMicEnabled && config.wakeWordEnabled && config.listeningMode === 'wake-word';
    await this.startInternal(config, callbacks, enterWakeStandby);
  }

  /** Starts the microphone specifically in low-overhead wake-word standby ("Jarvis"). */
  async startWakeStandby(
    config: VoiceOrchestratorConfig,
    callbacks: VoiceOrchestratorCallbacks,
  ): Promise<void> {
    if (!config.masterMicEnabled) {
      this.callbacks = callbacks;
      callbacks.onError(
        'Master microphone privacy switch is OFF. Turn it ON before enabling wake-word standby.',
        'MASTER_MIC_DISABLED',
      );
      return;
    }
    if (!config.wakeWordEnabled) {
      return;
    }
    await this.startInternal(config, callbacks, true);
  }

  /** Starts active conversation immediately (or promotes running wake-word standby). */
  async startConversation(
    config: VoiceOrchestratorConfig,
    callbacks: VoiceOrchestratorCallbacks,
  ): Promise<void> {
    if (!config.masterMicEnabled) {
      this.callbacks = callbacks;
      callbacks.onError(
        'Master microphone privacy switch is OFF. Turn it ON before starting voice conversation.',
        'MASTER_MIC_DISABLED',
      );
      return;
    }
    if (this.active && this.transport === 'browser-voice') {
      this.config = { ...config };
      this.callbacks = callbacks;
      this.activateConversation();
      return;
    }
    await this.startInternal(config, callbacks, false);
  }

  /** Promotes an already-running session into active conversation mode. */
  activateConversation(): void {
    if (!this.active || !this.config || !this.config.masterMicEnabled) return;
    this.wakeAwaitingCommand = false;
    this.setWakeStandbyActive(false);
    this.setConversationActive(true);
    this.captureBrowserCommand();
  }

  /**
   * Ends active conversation ONLY.
   * Respects separation rule: returns to wake-word standby if masterMicEnabled && wakeWordEnabled.
   */
  endConversation(standbyNote?: string): void {
    this.tts.cancel();
    this.elevenLabsPlayer.cancel();
    this.speakingGuard = false;
    this.wakeAwaitingCommand = false;
    this.setConversationActive(false);

    if (!this.active || !this.config) {
      this.stop();
      return;
    }

    const next = computeNextStateOnConversationEnd({
      masterMicEnabled: this.config.masterMicEnabled,
      wakeWordEnabled: this.config.wakeWordEnabled,
    });

    if (next === 'wake-standby') {
      this.returnToWakeStandby(standbyNote);
    } else {
      this.stop();
    }
  }

  private async startInternal(
    config: VoiceOrchestratorConfig,
    callbacks: VoiceOrchestratorCallbacks,
    enterWakeStandby: boolean,
  ): Promise<void> {
    this.stop();
    this.callbacks = callbacks;

    if (!config.masterMicEnabled) {
      callbacks.onError(
        'Master microphone privacy switch is OFF. All listening is blocked.',
        'MASTER_MIC_DISABLED',
      );
      callbacks.onSessionStopped();
      return;
    }

    this.config = { ...config };
    this.active = true;
    this.touchActivity();
    this.vad.reset();
    this.vad.updateConfig({ sensitivity: config.listeningSensitivity });

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus('offline', 'Offline · Waiting for network connection');
      callbacks.onError('You appear to be offline. Reconnect to use voice chat.', 'NETWORK_ERROR');
      this.active = false;
      callbacks.onSessionStopped();
      return;
    }

    this.setStatus('connecting', 'Requesting microphone access…');

    const statusInfo = await fetchVoiceStatus();
    if (!this.active) return;
    this.elevenLabsAvailable = Boolean(statusInfo?.elevenLabsConfigured);

    await this.startBrowserVoicePipeline(enterWakeStandby);
  }

  private async startBrowserVoicePipeline(enterWakeStandby: boolean): Promise<void> {
    const config = this.config;
    const callbacks = this.callbacks;
    if (!config || !callbacks) return;

    if (!this.stt.isSupported()) {
      const msg =
        'Speech recognition is unavailable in this browser. Try Chrome or Edge, or use text chat.';
      this.setStatus('error', '');
      callbacks.onError(msg, 'STT_UNSUPPORTED');
      this.active = false;
      callbacks.onMicStateChange(false);
      callbacks.onSessionStopped();
      return;
    }

    const micResult = await microphoneService.start({
      deviceId: config.selectedMicId || undefined,
      sensitivity: config.listeningSensitivity,
      capturePcm16k: false,
      callbacks: {
        onLevel: (lvl, rms) => {
          if (!this.active) return;
          if (this.status === 'listening' || this.status === 'standby-wake') {
            callbacks.onAudioLevel(this.status === 'standby-wake' ? lvl * 0.4 : lvl);
          }
          const ev = this.vad.process(rms, Date.now(), {
            assistantSpeaking: this.speakingGuard,
          });
          if (ev === 'barge-in' && this.config?.speechInterruptionEnabled) {
            this.interruptPlayback();
          }
        },
        onError: (msg, code) => {
          callbacks.onError(msg, code);
          this.stop();
        },
      },
    });

    if (!micResult.ok) {
      this.setStatus('error', '');
      callbacks.onError(micResult.error ?? 'Microphone unavailable.', micResult.code ?? 'MIC_ERROR');
      this.active = false;
      callbacks.onMicStateChange(false);
      callbacks.onSessionStopped();
      return;
    }

    callbacks.onMicStateChange(true);
    this.setTransport('browser-voice');
    this.bindVisibilityListener();
    this.startInactivityMonitor();

    if (enterWakeStandby) {
      this.returnToWakeStandby();
    } else {
      this.setWakeStandbyActive(false);
      this.setConversationActive(true);
      this.captureBrowserCommand();
    }
  }

  private returnToWakeStandby(customCaption?: string) {
    if (!this.active || !this.config || !this.config.masterMicEnabled || !this.config.wakeWordEnabled) {
      this.stop();
      return;
    }
    this.wakeAwaitingCommand = false;
    this.speakingGuard = false;
    this.setConversationActive(false);
    this.setWakeStandbyActive(true);
    this.tts.cancel();
    this.elevenLabsPlayer.cancel();

    const lang = this.config.preferredLanguage === 'auto' ? 'en-IN' : this.config.preferredLanguage;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    const defaultCaption = isHidden
      ? 'Wake-word standby · Tab hidden (browser may pause listening)'
      : 'Wake-word standby · Listening locally for "Jarvis"';
    this.setStatus('standby-wake', customCaption || defaultCaption);

    this.stt.startWakeWordListener(
      'jarvis',
      (trailingCommand) => {
        if (!this.active || !this.config || !this.config.masterMicEnabled) return;
        this.touchActivity();
        this.setWakeStandbyActive(false);
        this.setConversationActive(true);

        if (trailingCommand) {
          void this.handleFallbackUtterance(trailingCommand);
          return;
        }

        // Exact workflow: "Jarvis" -> immediately activate conversation mic, respond "Yes?", then wait
        this.wakeAwaitingCommand = true;
        this.callbacks?.onTranscriptMessage('assistant', 'Yes?', this.config.preferredLanguage);
        if (this.config.autoResponsePlayback) {
          this.speakingGuard = true;
          this.setStatus('speaking', 'Yes?');
          void this.speakWithPreferredEngine('Yes?', {
            rate: this.config.speechPace,
            pitch: 0.96,
            volume: this.config.voiceVolume,
            lang: this.config.preferredLanguage === 'auto' ? 'en-GB' : this.config.preferredLanguage,
            onAmplitude: (lvl) => this.callbacks?.onAudioLevel(lvl),
          }).then(() => {
            this.speakingGuard = false;
            if (this.active && this.conversationActive) {
              this.captureBrowserCommand();
            }
          });
        } else {
          this.captureBrowserCommand();
        }
      },
      {
        lang,
        onError: (err) => this.callbacks?.onError(err, 'STT_ERROR'),
      },
    );
  }

  private async speakWithPreferredEngine(
    text: string,
    options: {
      rate: number;
      pitch: number;
      volume: number;
      lang: string;
      emotion?: EmotionKey;
      onAmplitude?: (level: number) => void;
    },
  ): Promise<'elevenlabs' | 'browser'> {
    const config = this.config;
    const shouldTryElevenLabs =
      Boolean(config) &&
      this.elevenLabsAvailable &&
      config!.voiceOutputProvider !== 'browser';

    if (shouldTryElevenLabs && config) {
      markVoiceTtsRequest('elevenlabs');
      const ok = await this.elevenLabsPlayer.speak(text, {
        voiceId: config.elevenLabsVoiceId || undefined,
        emotion: config.emotionalVoiceDelivery ? options.emotion : 'neutral',
        speed: Math.max(0.7, Math.min(1.2, options.rate)),
        volume: options.volume,
        onAmplitude: options.onAmplitude,
      });
      if (ok || !this.active) {
        return 'elevenlabs';
      }
    }

    if (!this.active) return 'browser';
    markVoiceTtsRequest('browser');
    markVoiceTtsChunkReady();
    markVoiceAudioDecoded();
    await this.tts.speak(text, {
      rate: options.rate,
      pitch: options.pitch,
      volume: options.volume,
      lang: options.lang,
      voiceUri: config?.selectedVoiceUri || undefined,
      onStart: () => markVoicePlaybackStart(),
      onAmplitude: options.onAmplitude,
    });
    return 'browser';
  }

  /**
   * Feeds a live streaming LLM delta into the sentence-level TTS queue so JARVIS
   * starts speaking sentence 1 immediately before full completion arrives.
   */
  feedStreamingDelta(delta: string, lang?: string, emotion?: EmotionKey): void {
    if (!this.active || !this.config?.autoResponsePlayback) return;
    if (lang) this.streamingSpeechLang = lang;
    if (emotion) this.streamingSpeechEmotion = emotion;
    this.speechBuffer += delta;
    const { sentences, remainder } = extractSpeakableSentences(this.speechBuffer, false);
    this.speechBuffer = remainder;
    if (sentences.length > 0) {
      this.speechQueue.push(...sentences);
      void this.drainSpeechQueue();
    }
  }

  private cancelStreamingSpeech(): void {
    this.streamGen++;
    this.speechBuffer = '';
    this.speechQueue = [];
    this.speechQueueDraining = false;
  }

  private async drainSpeechQueue(): Promise<void> {
    if (this.speechQueueDraining || !this.active || !this.config) return;
    this.speechQueueDraining = true;
    const myGen = this.streamGen;
    this.speakingGuard = true;
    const usingElevenLabs =
      this.elevenLabsAvailable && this.config.voiceOutputProvider !== 'browser';
    this.setStatus(
      'speaking',
      usingElevenLabs ? 'Speaking… (ElevenLabs)' : 'Speaking… (Browser voice)',
    );

    try {
      while (this.speechQueue.length > 0 && myGen === this.streamGen && this.active) {
        const sentence = this.speechQueue.shift()!;
        const modulation = getEmotionalVoiceModulation({
          userEmotionalContext: 'neutral',
          jarvisResponseIntention: this.streamingSpeechEmotion,
          baseRate: this.config.speechPace,
          baseVolume: this.config.voiceVolume,
          enabled: this.config.emotionalVoiceDelivery,
        });
        await this.speakWithPreferredEngine(sentence, {
          rate: modulation.rateMultiplier,
          pitch: modulation.pitch,
          volume: modulation.volumeMultiplier,
          lang: this.streamingSpeechLang,
          emotion: this.streamingSpeechEmotion,
          onAmplitude: (lvl) => this.callbacks?.onAudioLevel(lvl),
        });
      }
    } finally {
      if (myGen === this.streamGen) {
        this.speakingGuard = false;
        this.speechQueueDraining = false;
      }
    }
  }

  private captureBrowserCommand() {
    if (!this.active || !this.config || !this.config.masterMicEnabled) return;
    const lang = this.config.preferredLanguage === 'auto' ? 'en-IN' : this.config.preferredLanguage;
    this.touchActivity();
    this.setWakeStandbyActive(false);
    this.setConversationActive(true);
    this.setStatus(
      'listening',
      this.wakeAwaitingCommand
        ? 'Listening for your command…'
        : 'Conversation active · Listening…',
    );

    this.stt.startCommandCapture(
      {
        onInterim: (interim) => {
          if (!this.active || !this.conversationActive) return;
          this.touchActivity();
          this.setStatus('listening', `"${interim}"`);
        },
        onFinal: (finalText) => {
          if (!this.active || !this.conversationActive) return;
          this.wakeAwaitingCommand = false;
          void this.handleFallbackUtterance(finalText);
        },
        onError: (err) => {
          if (!this.active) return;
          this.callbacks?.onError(err, 'STT_ERROR');
          if (this.config?.listeningMode === 'push-to-talk') {
            this.endConversation();
          }
        },
        onEnd: () => {
          if (
            !this.active ||
            !this.conversationActive ||
            this.status === 'thinking' ||
            this.status === 'speaking'
          ) {
            return;
          }
          if (this.config?.listeningMode === 'push-to-talk') {
            this.endConversation();
          } else if (!isTimeoutExpired(this.lastActivityMs, Date.now(), this.config?.inactivityTimeoutSec ?? 45)) {
            this.captureBrowserCommand();
          } else {
            this.endConversation('Inactivity timeout · Returning to wake-word standby.');
          }
        },
      },
      { lang },
    );
  }

  private async handleFallbackUtterance(text: string) {
    if (!this.active || !this.config || !this.callbacks) return;

    // Intercept configured sleep/goodbye commands locally BEFORE hitting OpenRouter
    const sleepMatch = detectSleepCommand(text, this.config.sleepCommands);
    if (sleepMatch.matched) {
      this.callbacks.onAudioLevel(0);
      this.wakeAwaitingCommand = false;
      const canReturnStandby =
        this.config.masterMicEnabled && this.config.wakeWordEnabled;

      if (this.config.autoResponsePlayback) {
        this.speakingGuard = true;
        this.setStatus(
          'speaking',
          canReturnStandby ? 'Returning to wake-word standby.' : 'Goodbye.',
        );
        await this.speakWithPreferredEngine(
          canReturnStandby ? 'Going back to standby.' : 'Goodbye.',
          {
            rate: this.config.speechPace,
            pitch: 0.94,
            volume: this.config.voiceVolume,
            lang: this.config.preferredLanguage === 'auto' ? 'en-GB' : this.config.preferredLanguage,
            onAmplitude: (lvl) => this.callbacks?.onAudioLevel(lvl),
          },
        );
        this.speakingGuard = false;
      }

      if (!this.active) return;
      if (canReturnStandby) {
        this.returnToWakeStandby('Standby · Say "Jarvis" anytime.');
      } else {
        this.stop();
      }
      return;
    }

    const normalizedUtterance = text.trim().toLowerCase();
    const now = Date.now();
    // Duplicate-request guard prevents double-firing the same spoken phrase
    if (
      this.turnInFlight ||
      (normalizedUtterance &&
        normalizedUtterance === this.lastUtteranceText &&
        now - this.lastUtteranceAtMs < 1400)
    ) {
      return;
    }
    this.turnInFlight = true;
    this.lastUtteranceText = normalizedUtterance;
    this.lastUtteranceAtMs = now;
    this.cancelStreamingSpeech();

    const detected = detectSpokenLanguage(
      text,
      this.config.preferredLanguage,
      this.config.autoLanguageDetection,
    );
    this.streamingSpeechLang = detected.code;
    beginVoiceTurn({ transcript: text, sttEndAt: now });
    this.setStatus('thinking', 'Thinking…');
    this.callbacks.onAudioLevel(0);

    try {
      const result = await this.callbacks.onFallbackUserUtterance(text, detected.code);
      markVoiceModelDone();
      if (!this.active || !this.conversationActive) return;

      if (!result) {
        finishVoiceTurn();
        this.setStatus('error', 'Unable to get a response.');
        if (this.config.listeningMode === 'push-to-talk') {
          this.endConversation();
        }
        return;
      }

      if (this.config.autoResponsePlayback) {
        // If caller streamed chunks into the queue already, flush only the remaining tail
        if (this.speechBuffer.trim().length > 0 || this.speechQueueDraining) {
          const { sentences } = extractSpeakableSentences(this.speechBuffer, true);
          this.speechBuffer = '';
          if (sentences.length > 0) this.speechQueue.push(...sentences);
          await this.drainSpeechQueue();
          // Wait briefly if drain was already active
          while (this.speechQueueDraining && this.active) {
            await new Promise((r) => window.setTimeout(r, 40));
          }
        } else {
          // Sentence-split full reply so playback starts on sentence 1 immediately
          const { sentences } = extractSpeakableSentences(result.reply, true);
          const chunks = sentences.length > 0 ? sentences : [result.reply];
          this.streamingSpeechEmotion = result.jarvisEmotion;
          this.speechQueue.push(...chunks);
          await this.drainSpeechQueue();
        }
      }

      finishVoiceTurn();
      if (!this.active || !this.conversationActive) return;
      this.touchActivity();
      if (this.config.listeningMode === 'push-to-talk') {
        this.endConversation();
      } else {
        this.captureBrowserCommand();
      }
    } finally {
      this.turnInFlight = false;
    }
  }

  /** Immediately stops outgoing speech (barge-in) and transitions to listening. */
  interruptPlayback() {
    if (!this.active || this.bargeInInProgress) return;
    this.bargeInInProgress = true;
    this.speakingGuard = false;
    this.cancelStreamingSpeech();
    this.tts.cancel();
    this.elevenLabsPlayer.cancel();
    this.callbacks?.onAudioLevel(0);
    this.callbacks?.onInterrupted();
    this.setStatus('interrupted', 'Interrupted · Listening…');
    this.touchActivity();

    window.setTimeout(() => {
      this.bargeInInProgress = false;
      if (!this.active || !this.conversationActive) return;
      if (this.transport === 'browser-voice') {
        this.captureBrowserCommand();
      }
    }, 140);
  }

  /** Hard kill switch: stops microphone, recognition, TTS, wake-word standby, and timers immediately. */
  stop(): void {
    this.active = false;
    this.turnInFlight = false;
    this.speakingGuard = false;
    this.bargeInInProgress = false;
    this.wakeAwaitingCommand = false;
    this.cancelStreamingSpeech();
    this.setConversationActive(false);
    this.setWakeStandbyActive(false);
    this.unbindVisibilityListener();
    this.stopInactivityMonitor();
    this.stt.stop();
    this.tts.cancel();
    this.elevenLabsPlayer.cancel();
    microphoneService.stop();
    this.setTransport('idle');
    this.setStatus('inactive', '');
    this.callbacks?.onAudioLevel(0);
    this.callbacks?.onMicStateChange(false);
    this.callbacks?.onSessionStopped();
  }

  dispose(): void {
    this.stop();
    this.elevenLabsPlayer.dispose();
  }
}

export const voiceOrchestrator = new VoiceOrchestrator();
export const browserTtsPreviewService = new BrowserSpeechSynthesisService();
export const elevenLabsPreviewPlayer = new ElevenLabsTtsPlayer();
