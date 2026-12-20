/**
 * Unified Streaming TTS Gateway for VISION.
 *
 * Confirmed fallback order:
 *   ElevenLabs (primary) -> Kokoro-82M ONNX -> Piper ONNX -> Browser TTS signal
 *
 * Invariants:
 * - Enforces ONE consistent voice identity across all 22 brains.
 * - AbortError (barge-in) cancels immediately and NEVER falls back to another engine.
 * - Never masks errors silently: reports `fallbackChain` and `fallbackReason`.
 */

import type { EmotionKey } from '../../types/jarvis.ts';
import { localTtsEngine } from '../localTtsService.ts';
import { pythonTtsEngine } from '../pythonTtsService.ts';
import { detectSpokenLanguage } from '../voiceEngine.ts';
import type { NativeLanguagePref, SpeakingStyleKey } from '../voiceProfiles.ts';
import {
  streamElevenLabsTts,
  type ElevenLabsStreamResult,
} from './elevenLabsService.ts';

export type TtsEngineId = 'elevenlabs' | 'kokoro' | 'piper' | 'browser';

export interface TtsGatewayRequest {
  text: string;
  preferredEngine?: TtsEngineId;
  elevenLabsApiKey?: string | null;
  elevenLabsVoiceId?: string;
  elevenLabsFastModel?: string;
  elevenLabsMultilingualModel?: string;
  elevenLabsBaseUrl?: string;
  nativeVoiceProfileId?: string;
  style?: SpeakingStyleKey;
  emotion?: EmotionKey;
  userEmotion?: EmotionKey;
  emotionalDeliveryEnabled?: boolean;
  languagePref?: NativeLanguagePref;
  hinglishSwitching?: boolean;
  speed?: number;
  expressiveness?: number;
  intensity?: number;
  stability?: number;
  similarityBoost?: number;
  styleExaggeration?: number;
  brainId?: string;
  abortSignal?: AbortSignal;
  // Injectable overrides for deterministic unit/fallback testing
  adapters?: {
    streamElevenLabs?: (req: TtsGatewayRequest) => Promise<ElevenLabsStreamResult>;
    synthKokoro?: (req: TtsGatewayRequest) => Promise<{
      wav: Buffer;
      sampleRate: number;
      synthMs: number;
      audioDurationMs: number;
      rtf: number;
      profileId: string;
      styleUsed: string;
      detectedLang: string;
    }>;
    synthPiper?: (req: TtsGatewayRequest) => Promise<{
      wav: Buffer;
      sampleRate: number;
      synthMs: number;
      audioDurationMs: number;
      rtf: number;
      profileId: string;
      styleUsed: string;
      detectedLang: string;
    }>;
  };
}

export interface TtsGatewayResponse {
  engine: TtsEngineId;
  fallbackUsed: boolean;
  attempted: TtsEngineId[];
  fallbackReason: string | null;
  contentType: 'audio/pcm' | 'audio/mpeg' | 'audio/wav' | 'application/json';
  outputFormat: 'pcm_24000' | 'mp3_44100_128' | 'wav' | 'browser_signal';
  sampleRate: number;
  voiceId: string;
  modelId: string;
  detectedLang: string;
  ttfbMs: number;
  durationMs: number;
  brainId: string | null;
  stream?: ReadableStream<Uint8Array>;
  buffer?: Buffer;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

function buildOrder(preferred: TtsEngineId = 'elevenlabs'): TtsEngineId[] {
  if (preferred === 'browser') return ['browser'];
  if (preferred === 'kokoro') return ['kokoro', 'piper', 'browser'];
  if (preferred === 'piper') return ['piper', 'kokoro', 'browser'];
  // Confirmed default fallback chain: ElevenLabs -> Kokoro -> Piper -> Browser
  return ['elevenlabs', 'kokoro', 'piper', 'browser'];
}

function toLegacyLang(code: string): 'auto' | 'en-GB' | 'en-IN' | 'hi-IN' {
  if (code === 'en-GB' || code === 'en-IN' || code === 'hi-IN') return code;
  if (code === 'ur-PK') return 'hi-IN'; // Closest local fallback phonology when ElevenLabs is offline
  return 'auto';
}

export async function synthesizeWithFallback(
  req: TtsGatewayRequest,
): Promise<TtsGatewayResponse> {
  const cleanText = req.text.trim();
  if (!cleanText) {
    throw new Error('Text to synthesize is required.');
  }
  if (req.abortSignal?.aborted) {
    throw new DOMException('TTS request aborted.', 'AbortError');
  }

  const order = buildOrder(req.preferredEngine);
  const attempted: TtsEngineId[] = [];
  const errors: string[] = [];
  const detected = detectSpokenLanguage(cleanText, req.languagePref ?? 'auto', true);

  for (const engine of order) {
    if (req.abortSignal?.aborted) {
      throw new DOMException('TTS request aborted.', 'AbortError');
    }
    attempted.push(engine);

    if (engine === 'elevenlabs') {
      const apiKey = (req.elevenLabsApiKey ?? '').trim();
      if (!apiKey && !req.adapters?.streamElevenLabs) {
        errors.push('ElevenLabs API key not configured.');
        continue;
      }
      const t0 = performance.now();
      try {
        const res = req.adapters?.streamElevenLabs
          ? await req.adapters.streamElevenLabs(req)
          : await streamElevenLabsTts({
              apiKey,
              text: cleanText,
              voiceId: req.elevenLabsVoiceId,
              languagePref: req.languagePref,
              fastModel: req.elevenLabsFastModel,
              multilingualModel: req.elevenLabsMultilingualModel,
              emotion: req.emotion,
              style: req.style,
              emotionalDeliveryEnabled: req.emotionalDeliveryEnabled,
              stability: req.stability,
              similarityBoost: req.similarityBoost,
              styleExaggeration: req.styleExaggeration,
              speed: req.speed,
              abortSignal: req.abortSignal,
              baseUrl: req.elevenLabsBaseUrl,
            });
        return {
          engine: 'elevenlabs',
          fallbackUsed: attempted.length > 1,
          attempted,
          fallbackReason: errors.length ? errors.join(' | ') : null,
          contentType: res.contentType === 'audio/pcm' ? 'audio/pcm' : 'audio/mpeg',
          outputFormat: res.outputFormat,
          sampleRate: res.sampleRate,
          voiceId: res.voiceId,
          modelId: res.modelId,
          detectedLang: res.detectedLang,
          ttfbMs: res.ttfbMs || Math.round(performance.now() - t0),
          durationMs: 0,
          brainId: req.brainId ?? null,
          stream: res.stream,
        };
      } catch (err) {
        if (isAbortError(err, req.abortSignal)) {
          throw new DOMException('TTS request aborted.', 'AbortError');
        }
        errors.push(err instanceof Error ? err.message : 'ElevenLabs synthesis failed.');
        continue;
      }
    }

    if (engine === 'kokoro') {
      const t0 = performance.now();
      try {
        if (!req.adapters?.synthKokoro) {
          const status = await localTtsEngine.getStatus();
          if (!status.offlineReady && !status.loaded) {
            errors.push('Kokoro-82M ONNX model is not installed locally.');
            continue;
          }
        }
        const res = req.adapters?.synthKokoro
          ? await req.adapters.synthKokoro(req)
          : await localTtsEngine.synthesizeSpeech({
              text: cleanText,
              profileId: req.nativeVoiceProfileId,
              style: req.style,
              emotion: req.emotion,
              userEmotion: req.userEmotion,
              emotionalDeliveryEnabled: req.emotionalDeliveryEnabled,
              languagePref: toLegacyLang(req.languagePref ?? 'auto'),
              hinglishSwitching: req.hinglishSwitching,
              speed: req.speed,
              expressiveness: req.expressiveness,
              intensity: req.intensity,
              abortSignal: req.abortSignal,
            });
        return {
          engine: 'kokoro',
          fallbackUsed: attempted.length > 1,
          attempted,
          fallbackReason: errors.length ? errors.join(' | ') : null,
          contentType: 'audio/wav',
          outputFormat: 'wav',
          sampleRate: res.sampleRate,
          voiceId: res.profileId,
          modelId: 'kokoro-82m-onnx',
          detectedLang: detected.code,
          ttfbMs: Math.round(performance.now() - t0),
          durationMs: res.audioDurationMs,
          brainId: req.brainId ?? null,
          buffer: res.wav,
        };
      } catch (err) {
        if (isAbortError(err, req.abortSignal)) {
          throw new DOMException('TTS request aborted.', 'AbortError');
        }
        errors.push(err instanceof Error ? err.message : 'Kokoro synthesis failed.');
        continue;
      }
    }

    if (engine === 'piper') {
      const t0 = performance.now();
      try {
        if (!req.adapters?.synthPiper) {
          const status = await pythonTtsEngine.getStatus();
          if (!status.offlineReady) {
            errors.push('Piper ONNX Python engine is not installed locally.');
            continue;
          }
        }
        const res = req.adapters?.synthPiper
          ? await req.adapters.synthPiper(req)
          : await pythonTtsEngine.synthesizeSpeech({
              text: cleanText,
              profileId: req.nativeVoiceProfileId,
              style: req.style,
              emotion: req.emotion,
              userEmotion: req.userEmotion,
              emotionalDeliveryEnabled: req.emotionalDeliveryEnabled,
              languagePref: toLegacyLang(req.languagePref ?? 'auto'),
              hinglishSwitching: req.hinglishSwitching,
              speed: req.speed,
              expressiveness: req.expressiveness,
              intensity: req.intensity,
              abortSignal: req.abortSignal,
            });
        return {
          engine: 'piper',
          fallbackUsed: attempted.length > 1,
          attempted,
          fallbackReason: errors.length ? errors.join(' | ') : null,
          contentType: 'audio/wav',
          outputFormat: 'wav',
          sampleRate: res.sampleRate,
          voiceId: res.profileId,
          modelId: 'piper-python-onnx',
          detectedLang: detected.code,
          ttfbMs: Math.round(performance.now() - t0),
          durationMs: res.audioDurationMs,
          brainId: req.brainId ?? null,
          buffer: res.wav,
        };
      } catch (err) {
        if (isAbortError(err, req.abortSignal)) {
          throw new DOMException('TTS request aborted.', 'AbortError');
        }
        errors.push(err instanceof Error ? err.message : 'Piper synthesis failed.');
        continue;
      }
    }

    // Final graceful fallback: instruct client to speak via Browser SpeechSynthesis
    return {
      engine: 'browser',
      fallbackUsed: attempted.length > 1,
      attempted,
      fallbackReason: errors.length ? errors.join(' | ') : null,
      contentType: 'application/json',
      outputFormat: 'browser_signal',
      sampleRate: 0,
      voiceId: req.nativeVoiceProfileId ?? 'browser-default',
      modelId: 'browser-speech-synthesis',
      detectedLang: detected.code,
      ttfbMs: 0,
      durationMs: 0,
      brainId: req.brainId ?? null,
    };
  }

  return {
    engine: 'browser',
    fallbackUsed: true,
    attempted,
    fallbackReason: errors.join(' | ') || 'No TTS engine available.',
    contentType: 'application/json',
    outputFormat: 'browser_signal',
    sampleRate: 0,
    voiceId: req.nativeVoiceProfileId ?? 'browser-default',
    modelId: 'browser-speech-synthesis',
    detectedLang: detected.code,
    ttfbMs: 0,
    durationMs: 0,
    brainId: req.brainId ?? null,
  };
}
