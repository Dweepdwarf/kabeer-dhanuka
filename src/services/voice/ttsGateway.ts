/**
 * Exclusive ElevenLabs Streaming TTS Gateway for VISION.
 *
 * Policy invariants:
 * - ElevenLabs is the ONLY text-to-speech engine.
 * - No Kokoro, Piper, or Browser SpeechSynthesis fallbacks.
 * - Enforces ONE locked ElevenLabs Voice ID across all 22 specialist brains.
 * - AbortError (barge-in / cancellation) propagates immediately.
 * - Errors are reported explicitly so the UI can display them and allow retry.
 */

import type { EmotionKey } from '../../types/jarvis.ts';
import { detectSpokenLanguage } from '../voiceEngine.ts';
import type { NativeLanguagePref, SpeakingStyleKey } from '../voiceProfiles.ts';
import {
  streamElevenLabsTts,
  type ElevenLabsStreamResult,
} from './elevenLabsService.ts';

export type TtsEngineId = 'elevenlabs';

export class TtsUnavailableError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 503) {
    super(message);
    this.name = 'TtsUnavailableError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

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
  useSpeakerBoost?: boolean;
  brainId?: string;
  abortSignal?: AbortSignal;
  adapters?: {
    streamElevenLabs?: (req: TtsGatewayRequest) => Promise<ElevenLabsStreamResult>;
  };
}

export interface TtsGatewayResponse {
  engine: 'elevenlabs';
  fallbackUsed: false;
  attempted: ['elevenlabs'];
  fallbackReason: null;
  contentType: 'audio/pcm' | 'audio/mpeg';
  outputFormat: 'pcm_24000' | 'mp3_44100_128';
  sampleRate: number;
  voiceId: string;
  modelId: string;
  detectedLang: string;
  ttfbMs: number;
  durationMs: number;
  brainId: string | null;
  stream: ReadableStream<Uint8Array>;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

export async function synthesizeWithFallback(
  req: TtsGatewayRequest,
): Promise<TtsGatewayResponse> {
  const cleanText = req.text.trim();
  if (!cleanText) {
    throw new TtsUnavailableError('INVALID_REQUEST', 'Text to synthesize is required.', 400);
  }
  if (req.abortSignal?.aborted) {
    throw new DOMException('TTS request aborted.', 'AbortError');
  }

  const detected = detectSpokenLanguage(cleanText, req.languagePref ?? 'auto', true);
  const apiKey = (req.elevenLabsApiKey ?? '').trim();
  if (!apiKey && !req.adapters?.streamElevenLabs) {
    throw new TtsUnavailableError(
      'ELEVENLABS_KEY_MISSING',
      'ElevenLabs API key is not configured. Add it in Settings → Security & Connections → API Keys.',
      503,
    );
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
          useSpeakerBoost: req.useSpeakerBoost,
          abortSignal: req.abortSignal,
          baseUrl: req.elevenLabsBaseUrl,
        });

    return {
      engine: 'elevenlabs',
      fallbackUsed: false,
      attempted: ['elevenlabs'],
      fallbackReason: null,
      contentType: res.contentType === 'audio/pcm' ? 'audio/pcm' : 'audio/mpeg',
      outputFormat: res.outputFormat,
      sampleRate: res.sampleRate,
      voiceId: res.voiceId,
      modelId: res.modelId,
      detectedLang: res.detectedLang || detected.code,
      ttfbMs: res.ttfbMs || Math.round(performance.now() - t0),
      durationMs: 0,
      brainId: req.brainId ?? null,
      stream: res.stream,
    };
  } catch (err) {
    if (isAbortError(err, req.abortSignal)) {
      throw new DOMException('TTS request aborted.', 'AbortError');
    }
    const msg = err instanceof Error ? err.message : 'ElevenLabs synthesis failed.';
    throw new TtsUnavailableError('ELEVENLABS_UNAVAILABLE', `ElevenLabs unavailable: ${msg}`, 502);
  }
}
