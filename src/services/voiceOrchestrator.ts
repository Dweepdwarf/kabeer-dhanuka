import type {
  EmotionKey,
  ListeningMode,
  SpeakingStyleId,
  VoiceEffectsSettings,
  VoiceLanguage,
  VoiceOutputProvider,
  VoiceSessionStatus,
  VoiceTransportMode,
} from '../types/jarvis';
import {
  DEFAULT_VOICE_EFFECTS,
  resolveSpeakingStyleFromEmotion,
  type NativeLanguagePref,
} from './voiceProfiles';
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
import { BargeInController, SentenceChunker } from './voice/voiceTurnEngine';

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
      utterance.rate = Math.min(1.8, Math.max(0.68, options?.rate ?? 1.15));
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
  voiceEnabled?: boolean;
  voiceOutputProvider: VoiceOutputProvider;
  nativeVoiceProfileId?: string;
  defaultSpeakingStyle?: SpeakingStyleId;
  voicePitchSemitones?: number;
  voiceExpressiveness?: number;
  voiceIntensity?: number;
  hinglishSwitching?: boolean;
  voiceEffects?: VoiceEffectsSettings;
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
  elevenLabsVoiceId?: string;
  elevenLabsFastModel?: string;
  elevenLabsMultilingualModel?: string;
  fallbackChain?: string[];
  pythonTtsReady?: boolean;
  pythonTtsLoaded?: boolean;
  pythonTtsEngine?: string;
  pythonTtsModels?: string[];
  nativeTtsReady?: boolean;
  nativeTtsLoaded?: boolean;
  nativeTtsInstalled?: boolean;
  nativeTtsEngine?: string;
  nativeVoiceProfileId?: string;
  defaultSpeakingStyle?: string;
  localAudioEngine?: {
    connected: boolean;
    device: string | null;
    cudaAvailable: boolean;
    sttReady: boolean;
    vadEngine: string | null;
    wakeEngine: string | null;
  };
  chatConfigured?: boolean;
  chatProvider?: 'openrouter' | null;
  chatModel: string;
  fallbackModel?: string;
  languages: { supported: string[]; planned: string[] };
  notes: string;
}

export interface NativePlaybackMeta {
  engine?: string;
  voiceId: string;
  modelId?: string;
  styleUsed: string;
  lang: string;
  codeSwitched: boolean;
  synthMs: number;
  initMs: number;
  durationMs: number;
  rtf: number;
  phonemeEngine: string;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
  attempted?: string[];
  outputFormat?: string;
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

/**
 * Generates a compact synthetic impulse response (short metallic studio early
 * reflections — NOT cavern reverb) for subtle spatial texture.
 */
function createSubtleReflectionImpulse(ctx: AudioContext, durationSec = 0.085): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const taps = [0.008, 0.017, 0.029, 0.043, 0.061, 0.074];
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < taps.length; i++) {
      const idx = Math.floor((taps[i] + ch * 0.0018) * ctx.sampleRate);
      if (idx < length) {
        data[idx] = (i % 2 === 0 ? 1 : -1) * Math.pow(0.62, i + 1) * 0.45;
      }
    }
    for (let i = 0; i < length; i++) {
      const decay = Math.exp(-i / (ctx.sampleRate * 0.026));
      data[i] += (Math.random() * 2 - 1) * decay * 0.018;
    }
  }
  return buffer;
}

/**
 * Plays synthesized WAV audio returned by the local Kokoro-82M ONNX engine
 * (/api/voice/tts) through an optional toggleable Web Audio API DSP chain:
 *   low-shelf -> lower-mid body -> presence -> de-esser -> gentle metallic
 *   allpass/delay sheen -> dynamics compressor -> subtle early-reflection mix
 *   -> makeup/master gain -> analyser (3D sphere RMS).
 *
 * When rawBypass is true or effects.enabled is false, routes raw neural output
 * directly to gain + analyser.
 */
export class NativeJarvisTtsPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private abortController: AbortController | null = null;
  private currentResolve: ((result: { ok: boolean; error?: string; meta?: NativePlaybackMeta }) => void) | null = null;
  private generation = 0;
  private activeNodes: AudioNode[] = [];
  private paused = false;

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

  private clearActiveNodes(): void {
    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    }
    this.activeNodes = [];
  }

  private stopMeter(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private finish(
    result: { ok: boolean; error?: string; meta?: NativePlaybackMeta },
    onAmplitude?: (level: number) => void,
  ): void {
    this.stopMeter();
    this.paused = false;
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
    this.clearActiveNodes();
    const resolve = this.currentResolve;
    this.currentResolve = null;
    resolve?.(result);
  }

  private buildDspChain(
    ctx: AudioContext,
    input: AudioNode,
    output: AudioNode,
    fx: VoiceEffectsSettings,
    presenceTrimDb: number,
    metallicTrim: number,
  ): void {
    if (!fx.enabled || fx.rawBypass) {
      input.connect(output);
      return;
    }

    // 1. Gentle low-shelf warmth (avoid boom)
    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 105;
    lowShelf.gain.value = Math.max(-4, Math.min(4.5, fx.lowShelfDb));

    // 2. Rich lower-mid presence
    const lowMid = ctx.createBiquadFilter();
    lowMid.type = 'peaking';
    lowMid.frequency.value = 250;
    lowMid.Q.value = 1.1;
    lowMid.gain.value = Math.max(-3, Math.min(4.5, fx.lowMidDb));

    // 3. Controlled clarity/presence (modulated subtly by speaking style)
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2400;
    presence.Q.value = 0.9;
    presence.gain.value = Math.max(-4, Math.min(4.5, fx.presenceDb + presenceTrimDb));

    // 4. De-esser (controlled upper sibilance cut)
    const deEss = ctx.createBiquadFilter();
    deEss.type = 'highshelf';
    deEss.frequency.value = 6200;
    deEss.gain.value = -Math.max(0, Math.min(1, fx.deEssAmount)) * 5.5;

    // 5. Dynamics compressor for steady cinematic intelligibility
    const comp = ctx.createDynamicsCompressor();
    const compAmt = Math.max(0, Math.min(1, fx.compressionAmount));
    comp.threshold.value = -12 - compAmt * 16;
    comp.knee.value = 14;
    comp.ratio.value = 1.5 + compAmt * 3.0;
    comp.attack.value = 0.008;
    comp.release.value = 0.14;

    input.connect(lowShelf);
    lowShelf.connect(lowMid);
    lowMid.connect(presence);
    presence.connect(deEss);
    deEss.connect(comp);
    this.activeNodes.push(lowShelf, lowMid, presence, deEss, comp);

    // 6. Subtle metallic texture via short parallel comb delays (kept delicate to avoid roboticism)
    const metalAmt = Math.max(0, Math.min(0.45, fx.metallicTexture + metallicTrim));
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1.0 - metalAmt * 0.18;
    comp.connect(dryGain);
    dryGain.connect(output);
    this.activeNodes.push(dryGain);

    if (metalAmt > 0.01) {
      const combA = ctx.createDelay(0.05);
      combA.delayTime.value = 0.0072; // ~139 Hz harmonic shimmer
      const combB = ctx.createDelay(0.05);
      combB.delayTime.value = 0.0114;
      const metalFilter = ctx.createBiquadFilter();
      metalFilter.type = 'bandpass';
      metalFilter.frequency.value = 1850;
      metalFilter.Q.value = 1.25;
      const metalGain = ctx.createGain();
      metalGain.gain.value = metalAmt * 0.34;
      comp.connect(combA);
      comp.connect(combB);
      combA.connect(metalFilter);
      combB.connect(metalFilter);
      metalFilter.connect(metalGain);
      metalGain.connect(output);
      this.activeNodes.push(combA, combB, metalFilter, metalGain);
    }

    // 7. Very subtle early-reflection spatial character
    const spatialAmt = Math.max(0, Math.min(0.32, fx.spatialMix));
    if (spatialAmt > 0.01) {
      const convolver = ctx.createConvolver();
      convolver.buffer = createSubtleReflectionImpulse(ctx, 0.082);
      const wetGain = ctx.createGain();
      wetGain.gain.value = spatialAmt * 0.38;
      comp.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(output);
      this.activeNodes.push(convolver, wetGain);
    }
  }

  async speak(
    text: string,
    options: {
      provider?: 'python-piper' | 'native';
      profileId?: string;
      style?: SpeakingStyleId;
      emotion?: EmotionKey;
      userEmotion?: EmotionKey;
      emotionalDeliveryEnabled?: boolean;
      language?: NativeLanguagePref;
      hinglishSwitching?: boolean;
      speed?: number;
      pitchSemitones?: number;
      expressiveness?: number;
      intensity?: number;
      volume?: number;
      effects?: VoiceEffectsSettings;
      onStart?: (meta: NativePlaybackMeta) => void;
      onAmplitude?: (level: number) => void;
    } = {},
  ): Promise<{ ok: boolean; error?: string; meta?: NativePlaybackMeta }> {
    this.cancel();
    const myGen = ++this.generation;
    const clean = text.trim();
    if (!clean) return { ok: false, error: 'Empty text.' };

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const authHeaders = await safeOptionalHeaders();
      const response = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          text: clean.slice(0, 2400),
          provider: options.provider ?? 'python-piper',
          profileId: options.profileId,
          style: options.style,
          emotion: options.emotion,
          userEmotion: options.userEmotion,
          emotionalDeliveryEnabled: options.emotionalDeliveryEnabled,
          language: options.language ?? 'auto',
          hinglishSwitching: options.hinglishSwitching !== false,
          speed: options.speed,
          expressiveness: options.expressiveness,
          intensity: options.intensity,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          error: errPayload.error ?? `Local native TTS returned HTTP ${response.status}.`,
        };
      }
      if (myGen !== this.generation) {
        return { ok: false, error: 'Cancelled.' };
      }

      const meta: NativePlaybackMeta = {
        engine: response.headers.get('X-Jarvis-Engine') ?? 'piper-python-onnx',
        voiceId: response.headers.get('X-Jarvis-Voice') ?? 'jarvis_core',
        styleUsed: response.headers.get('X-Jarvis-Style') ?? 'neutral',
        lang: response.headers.get('X-Jarvis-Lang') ?? 'en-GB',
        codeSwitched: response.headers.get('X-Jarvis-Code-Switched') === 'true',
        synthMs: Number(response.headers.get('X-Jarvis-Synth-Ms') ?? 0),
        initMs: Number(response.headers.get('X-Jarvis-Init-Ms') ?? 0),
        durationMs: Number(response.headers.get('X-Jarvis-Duration-Ms') ?? 0),
        rtf: Number(response.headers.get('X-Jarvis-Rtf') ?? 0),
        phonemeEngine: response.headers.get('X-Jarvis-Phoneme-Engine') ?? 'piper-python-onnx',
      };

      const arrayBuffer = await response.arrayBuffer();
      if (myGen !== this.generation || arrayBuffer.byteLength === 0) {
        return { ok: false, error: 'Empty or cancelled audio response.' };
      }
      markVoiceTtsChunkReady();

      const ctx = this.ensureContext();
      if (!ctx || !this.gainNode || !this.analyser) {
        return { ok: false, error: 'Web Audio API unavailable in this browser.' };
      }
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
      if (myGen !== this.generation) return { ok: false, error: 'Cancelled.' };
      markVoiceAudioDecoded();

      const fx = options.effects ?? DEFAULT_VOICE_EFFECTS;
      const styleDef = resolveSpeakingStyleFromEmotion({
        jarvisResponseIntention: options.emotion ?? 'neutral',
        userEmotionalContext: options.userEmotion,
        explicitStyle: options.style,
        emotionalDeliveryEnabled: options.emotionalDeliveryEnabled ?? true,
      });

      const masterVol = Math.max(0, Math.min(1.2, options.volume ?? 0.9));
      const makeup = fx.enabled && !fx.rawBypass && fx.normalizeLoudness ? 1.12 : 1.0;
      this.gainNode.gain.value = Math.min(1.2, masterVol * makeup);

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;

      // Apply subtle pitch shift (user pitch + style pitch scaled by expressiveness)
      const expr = typeof options.expressiveness === 'number' ? options.expressiveness : 0.65;
      const basePitch = typeof options.pitchSemitones === 'number' ? options.pitchSemitones : -0.65;
      const totalSemitones = Math.max(-4, Math.min(3.5, basePitch + styleDef.pitchSemitones * expr));
      if (Math.abs(totalSemitones) > 0.01) {
        source.detune.value = totalSemitones * 100;
      }

      this.buildDspChain(
        ctx,
        source,
        this.gainNode,
        fx,
        styleDef.presenceTrimDb * expr,
        styleDef.metallicTrim * expr,
      );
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

      return await new Promise((resolve) => {
        this.currentResolve = resolve;
        source.onended = () => {
          if (myGen === this.generation) {
            this.finish({ ok: true, meta }, options.onAmplitude);
          } else {
            resolve({ ok: false, error: 'Superseded.' });
          }
        };
        markVoicePlaybackStart();
        options.onStart?.(meta);
        this.rafId = requestAnimationFrame(tick);
        source.start(0);
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, error: 'Cancelled.' };
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Native voice playback failed.',
      };
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  pause(): void {
    if (this.ctx && this.ctx.state === 'running' && this.source) {
      this.paused = true;
      void this.ctx.suspend().catch(() => {});
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended' && this.paused) {
      this.paused = false;
      void this.ctx.resume().catch(() => {});
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  cancel(): void {
    this.generation++;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.finish({ ok: false, error: 'Cancelled.' });
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  dispose(): void {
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
 * Progressive Streaming TTS Player backed by `/api/voice/tts/stream`.
 *
 * Confirmed fallback chain (server-orchestrated):
 *   ElevenLabs (pcm_24000 stream, Flash v2.5 EN/HI · v3 UR/AS)
 *   -> Kokoro-82M ONNX -> Piper ONNX -> Browser TTS signal
 *
 * For `audio/pcm` (24 kHz s16le mono), schedules chunks immediately as they
 * arrive over HTTP so playback starts on the first network chunk instead of
 * waiting for the whole sentence to finish synthesizing.
 */
export class HybridTtsStreamPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private abortController: AbortController | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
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

  private stopMeter(onAmplitude?: (level: number) => void): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    onAmplitude?.(0);
  }

  private startMeter(myGen: number, onAmplitude?: (level: number) => void): void {
    if (!onAmplitude || !this.analyser || this.rafId !== null) return;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    const tick = () => {
      if (myGen !== this.generation || !this.analyser) return;
      this.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      onAmplitude(Math.min(1, Math.sqrt(sum / data.length) * 3.8));
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopAllSources(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
  }

  async speak(
    text: string,
    options: {
      preferredEngine?: 'elevenlabs' | 'kokoro' | 'piper' | 'browser';
      elevenLabsVoiceId?: string;
      profileId?: string;
      style?: SpeakingStyleId;
      emotion?: EmotionKey;
      emotionalDeliveryEnabled?: boolean;
      language?: NativeLanguagePref;
      hinglishSwitching?: boolean;
      speed?: number;
      expressiveness?: number;
      intensity?: number;
      volume?: number;
      brainId?: string;
      onStart?: (meta: NativePlaybackMeta) => void;
      onAmplitude?: (level: number) => void;
    } = {},
  ): Promise<{ ok: boolean; fallbackBrowser?: boolean; error?: string; meta?: NativePlaybackMeta }> {
    this.cancel();
    const myGen = ++this.generation;
    const clean = text.trim();
    if (!clean) return { ok: false, error: 'Empty text.' };

    const controller = new AbortController();
    this.abortController = controller;
    const reqStart = performance.now();

    try {
      const authHeaders = await safeOptionalHeaders();
      const response = await fetch('/api/voice/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          text: clean.slice(0, 2400),
          preferredEngine: options.preferredEngine ?? 'elevenlabs',
          elevenLabsVoiceId: options.elevenLabsVoiceId,
          profileId: options.profileId,
          style: options.style,
          emotion: options.emotion,
          emotionalDeliveryEnabled: options.emotionalDeliveryEnabled,
          language: options.language ?? 'auto',
          hinglishSwitching: options.hinglishSwitching !== false,
          speed: options.speed,
          expressiveness: options.expressiveness,
          intensity: options.intensity,
          brainId: options.brainId,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          error: errPayload.error ?? `Streaming TTS returned HTTP ${response.status}.`,
        };
      }
      if (myGen !== this.generation) return { ok: false, error: 'Cancelled.' };

      const contentType = response.headers.get('Content-Type') ?? '';
      const meta: NativePlaybackMeta = {
        engine: response.headers.get('X-Vision-Engine') ?? 'elevenlabs',
        voiceId: response.headers.get('X-Vision-Voice') ?? 'default',
        modelId: response.headers.get('X-Vision-Model') ?? undefined,
        styleUsed: options.style ?? 'neutral',
        lang: response.headers.get('X-Vision-Lang') ?? 'en-GB',
        codeSwitched: false,
        synthMs: Number(response.headers.get('X-Vision-TTFB-Ms') ?? Math.round(performance.now() - reqStart)),
        initMs: 0,
        durationMs: 0,
        rtf: 0,
        phonemeEngine: response.headers.get('X-Vision-Engine') ?? 'elevenlabs',
        fallbackUsed: response.headers.get('X-Vision-Fallback-Used') === 'true',
        fallbackReason: response.headers.get('X-Vision-Fallback-Reason') || null,
        attempted: (response.headers.get('X-Vision-Attempted') ?? '').split(',').filter(Boolean),
        outputFormat: response.headers.get('X-Vision-Output-Format') ?? undefined,
      };

      // Server signalled final fallback to Browser SpeechSynthesis
      if (contentType.includes('application/json')) {
        return { ok: true, fallbackBrowser: true, meta };
      }

      const ctx = this.ensureContext();
      if (!ctx || !this.gainNode || !this.analyser) {
        return { ok: true, fallbackBrowser: true, meta };
      }
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      this.gainNode.gain.value = Math.max(0, Math.min(1.2, options.volume ?? 0.9));

      // Progressive zero-decode playback for 24 kHz s16le mono PCM stream
      if (contentType.includes('audio/pcm') && response.body) {
        const sampleRate = Number(response.headers.get('X-Vision-Sample-Rate') ?? 24_000) || 24_000;
        const reader = response.body.getReader();
        let remainder = new Uint8Array(0);
        let nextStartTime = ctx.currentTime + 0.02;
        let started = false;
        let lastSource: AudioBufferSourceNode | null = null;
        let firstChunkMs = 0;

        while (myGen === this.generation) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          const merged = new Uint8Array(remainder.byteLength + value.byteLength);
          merged.set(remainder, 0);
          merged.set(value, remainder.byteLength);
          const evenLen = merged.byteLength & ~1;
          remainder = merged.slice(evenLen);
          if (evenLen === 0) continue;

          const sampleCount = evenLen / 2;
          const view = new DataView(merged.buffer, merged.byteOffset, evenLen);
          const f32 = new Float32Array(sampleCount);
          for (let i = 0; i < sampleCount; i++) {
            f32[i] = view.getInt16(i * 2, true) / 32768;
          }

          const audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
          audioBuf.copyToChannel(f32, 0);
          const src = ctx.createBufferSource();
          src.buffer = audioBuf;
          src.connect(this.gainNode);

          const startAt = Math.max(ctx.currentTime + 0.005, nextStartTime);
          src.start(startAt);
          nextStartTime = startAt + audioBuf.duration;
          this.activeSources.add(src);
          lastSource = src;
          src.onended = () => {
            this.activeSources.delete(src);
          };

          if (!started) {
            started = true;
            firstChunkMs = Math.round(performance.now() - reqStart);
            meta.synthMs = firstChunkMs;
            markVoiceTtsChunkReady();
            markVoiceAudioDecoded();
            markVoicePlaybackStart();
            options.onStart?.(meta);
            this.startMeter(myGen, options.onAmplitude);
          }
        }

        if (myGen !== this.generation) {
          this.stopAllSources();
          this.stopMeter(options.onAmplitude);
          return { ok: false, error: 'Cancelled.' };
        }

        if (lastSource) {
          await new Promise<void>((resolve) => {
            const finalNode = lastSource!;
            const prevEnd = finalNode.onended;
            finalNode.onended = (ev) => {
              if (typeof prevEnd === 'function') prevEnd.call(finalNode, ev);
              resolve();
            };
          });
        }
        this.stopMeter(options.onAmplitude);
        return { ok: true, meta };
      }

      // MP3 / WAV decoding path
      const buf = await response.arrayBuffer();
      if (myGen !== this.generation || buf.byteLength === 0) {
        return { ok: false, error: 'Empty or cancelled audio response.' };
      }
      markVoiceTtsChunkReady();
      const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
      if (myGen !== this.generation) return { ok: false, error: 'Cancelled.' };
      markVoiceAudioDecoded();

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(this.gainNode);
      this.activeSources.add(src);
      meta.synthMs = Math.round(performance.now() - reqStart);
      meta.durationMs = Math.round(audioBuffer.duration * 1000);

      await new Promise<void>((resolve) => {
        src.onended = () => {
          this.activeSources.delete(src);
          resolve();
        };
        markVoicePlaybackStart();
        options.onStart?.(meta);
        this.startMeter(myGen, options.onAmplitude);
        src.start(0);
      });
      this.stopMeter(options.onAmplitude);
      return { ok: true, meta };
    } catch (err) {
      this.stopMeter(options.onAmplitude);
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, error: 'Cancelled.' };
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Streaming TTS playback failed.',
      };
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  cancel(): void {
    this.generation++;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.stopAllSources();
    this.stopMeter();
  }

  dispose(): void {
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
 * Coordinates hybrid local-first two-way voice conversation:
 *   Local STT (Python faster-whisper + Silero VAD sidecar when connected,
 *   else browser SpeechRecognition fallback) -> OpenRouter orchestrator
 *   -> Hybrid streaming TTS (ElevenLabs Flash v2.5 EN/HI · v3 UR/AS
 *      -> Kokoro-82M ONNX -> Piper ONNX -> Browser TTS).
 *
 * Wake-word privacy: Raw microphone audio stays strictly on-device while
 * waiting for "Vision" / "Hey Vision" and is never uploaded to cloud services.
 */
export class VoiceOrchestrator {
  private stt = new BrowserSpeechRecognitionService();
  private tts = new BrowserSpeechSynthesisService();
  private nativePlayer = new NativeJarvisTtsPlayer();
  private streamPlayer = new HybridTtsStreamPlayer();
  private bargeIn = new BargeInController();
  private chunker = new SentenceChunker();
  private localEventSource: EventSource | null = null;
  private localEngineConnected = false;
  private nativeTtsReady = false;
  private elevenLabsReady = false;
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
          'Wake-word standby · Listening locally for "Vision"',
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
    this.nativePlayer.cancel();
    this.streamPlayer.cancel();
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
    this.elevenLabsReady = Boolean(statusInfo?.elevenLabsConfigured);
    this.nativeTtsReady = Boolean(
      statusInfo?.elevenLabsConfigured ||
        statusInfo?.pythonTtsReady ||
        statusInfo?.nativeTtsReady ||
        statusInfo?.nativeTtsInstalled,
    );
    this.localEngineConnected = Boolean(statusInfo?.localAudioEngine?.connected);
    this.connectLocalAudioEvents();

    await this.startBrowserVoicePipeline(enterWakeStandby);
  }

  private connectLocalAudioEvents(): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    if (this.localEventSource) return;
    try {
      const es = new EventSource('/api/v2/voice/events');
      this.localEventSource = es;

      es.addEventListener('status', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data) as { connected?: boolean; payload?: { connected?: boolean } };
          const connected = Boolean(data.connected ?? data.payload?.connected);
          this.localEngineConnected = connected;
          if (connected && this.active) {
            this.setTransport('local-whisper');
          }
        } catch {
          // Ignore
        }
      });

      es.addEventListener('disconnected', () => {
        this.localEngineConnected = false;
        if (this.active && this.transport === 'local-whisper') {
          this.setTransport('browser-voice');
        }
      });

      es.addEventListener('wake_detected', (ev) => {
        if (!this.active || !this.config?.masterMicEnabled) return;
        try {
          const data = JSON.parse((ev as MessageEvent).data) as { payload?: { remainder?: string } };
          const remainder = String(data.payload?.remainder ?? '').trim();
          this.touchActivity();
          this.setWakeStandbyActive(false);
          this.setConversationActive(true);
          if (remainder) {
            void this.handleFallbackUtterance(remainder);
          } else {
            this.setStatus('listening', 'Yes? (local whisper)');
          }
        } catch {
          // Ignore
        }
      });

      es.addEventListener('final_transcript', (ev) => {
        if (!this.active || !this.config?.masterMicEnabled) return;
        try {
          const data = JSON.parse((ev as MessageEvent).data) as { payload?: { text?: string } };
          const text = String(data.payload?.text ?? '').trim();
          if (text) {
            this.wakeAwaitingCommand = false;
            this.setWakeStandbyActive(false);
            this.setConversationActive(true);
            void this.handleFallbackUtterance(text);
          }
        } catch {
          // Ignore
        }
      });

      es.addEventListener('barge_in', () => {
        if (this.active && this.config?.speechInterruptionEnabled) {
          this.interruptPlayback();
        }
      });
    } catch {
      this.localEventSource = null;
    }
  }

  private disconnectLocalAudioEvents(): void {
    if (this.localEventSource) {
      this.localEventSource.close();
      this.localEventSource = null;
    }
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
    this.nativePlayer.cancel();

    const lang = this.config.preferredLanguage === 'auto' ? 'en-IN' : this.config.preferredLanguage;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    const defaultCaption = isHidden
      ? 'Wake-word standby · Tab hidden (browser may pause listening)'
      : 'Wake-word standby · Listening locally for "Vision"';
    this.setStatus('standby-wake', customCaption || defaultCaption);

    this.stt.startWakeWordListener(
      'vision',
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
  ): Promise<'native' | 'browser' | 'skipped'> {
    const config = this.config;
    if (config && config.voiceEnabled === false) {
      return 'skipped';
    }

    const useStreamGateway = Boolean(config) && config!.voiceOutputProvider !== 'browser';
    if (useStreamGateway && config) {
      const preferredEngine =
        config.voiceOutputProvider === 'native' || config.voiceOutputProvider === 'kokoro'
          ? 'kokoro'
          : config.voiceOutputProvider === 'python-piper'
            ? 'piper'
            : 'elevenlabs';
      markVoiceTtsRequest('native');
      const result = await this.streamPlayer.speak(text, {
        preferredEngine,
        profileId: config.nativeVoiceProfileId,
        style: config.defaultSpeakingStyle,
        emotion: config.emotionalVoiceDelivery ? options.emotion : 'neutral',
        emotionalDeliveryEnabled: config.emotionalVoiceDelivery,
        language: config.preferredLanguage,
        hinglishSwitching: config.hinglishSwitching !== false,
        speed: config.speechPace,
        expressiveness: config.voiceExpressiveness,
        intensity: config.voiceIntensity,
        volume: options.volume,
        onAmplitude: options.onAmplitude,
      });
      if (result.ok && result.fallbackBrowser) {
        // Server fallback chain reached Browser TTS cleanly
      } else if (result.ok) {
        return 'native';
      } else if (!this.active) {
        return 'native';
      } else {
        // Graceful client fallback to Browser TTS rather than dropping speech silently
        this.callbacks?.onError(
          result.error ??
            'Streaming TTS unavailable; using Browser TTS fallback.',
          'TTS_FALLBACK_BROWSER',
        );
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
    const readySentences = this.chunker.push(delta);
    this.speechBuffer += delta;
    if (readySentences.length > 0) {
      for (const s of readySentences) {
        this.speechQueue.push(s);
        this.bargeIn.enqueueSentence(s);
      }
      this.speechBuffer = '';
      void this.drainSpeechQueue();
    }
  }

  private cancelStreamingSpeech(): void {
    this.streamGen++;
    this.speechBuffer = '';
    this.speechQueue = [];
    this.chunker.flush();
    this.bargeIn.triggerBargeIn();
    this.speechQueueDraining = false;
  }

  private async drainSpeechQueue(): Promise<void> {
    if (this.speechQueueDraining || !this.active || !this.config) return;
    this.speechQueueDraining = true;
    const myGen = this.streamGen;
    this.speakingGuard = true;
    this.bargeIn.registerPlayback(() => {
      this.streamPlayer.cancel();
      this.nativePlayer.cancel();
      this.tts.cancel();
    });
    const usingStream = this.config.voiceOutputProvider !== 'browser';
    this.setStatus(
      'speaking',
      usingStream
        ? this.elevenLabsReady
          ? 'Speaking… (ElevenLabs Stream)'
          : this.nativeTtsReady
            ? 'Speaking… (Local Fallback)'
            : 'Speaking… (Browser Fallback)'
        : 'Speaking… (Browser voice)',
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
        this.returnToWakeStandby('Standby · Say "Vision" anytime.');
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
        const tail = this.chunker.flush();
        if (tail || this.speechBuffer.trim().length > 0 || this.speechQueueDraining) {
          this.speechBuffer = '';
          if (tail) this.speechQueue.push(tail);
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
    this.nativePlayer.cancel();
    this.streamPlayer.cancel();
    void fetch('/api/voice/engine/barge-in', { method: 'POST' }).catch(() => {});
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
    }, 120);
  }

  /** Immediately stops any outgoing speech playback without requiring an active mic session. */
  stopSpeaking(): void {
    this.speakingGuard = false;
    this.cancelStreamingSpeech();
    this.tts.cancel();
    this.nativePlayer.cancel();
    this.streamPlayer.cancel();
    void fetch('/api/voice/engine/barge-in', { method: 'POST' }).catch(() => {});
    this.callbacks?.onAudioLevel(0);
    if (this.active) {
      this.callbacks?.onInterrupted();
    }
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
    this.disconnectLocalAudioEvents();
    this.stt.stop();
    this.tts.cancel();
    this.nativePlayer.cancel();
    this.streamPlayer.cancel();
    microphoneService.stop();
    this.setTransport('idle');
    this.setStatus('inactive', '');
    this.callbacks?.onAudioLevel(0);
    this.callbacks?.onMicStateChange(false);
    this.callbacks?.onSessionStopped();
  }

  dispose(): void {
    this.stop();
    this.nativePlayer.dispose();
    this.streamPlayer.dispose();
  }
}

export const voiceOrchestrator = new VoiceOrchestrator();
export const browserTtsPreviewService = new BrowserSpeechSynthesisService();
export const nativeVoicePreviewPlayer = new NativeJarvisTtsPlayer();
export const hybridTtsStreamPlayer = new HybridTtsStreamPlayer();
