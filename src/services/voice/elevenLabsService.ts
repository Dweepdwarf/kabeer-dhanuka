/**
 * Server-side ElevenLabs Streaming TTS Client for VISION.
 *
 * Security invariants:
 * - Reads API keys strictly from server-side credential vault or process.env.ELEVENLABS_API_KEY.
 * - Never returns, logs, or serializes plaintext API keys.
 * - Validates voice IDs strictly against an alphanumeric allowlist before building URLs.
 * - Propagates AbortSignal so barge-in immediately cancels upstream HTTP streams.
 *
 * Model routing (confirmed hybrid strategy):
 * - English / Hindi / Hinglish -> `eleven_flash_v2_5` (~75-100 ms model TTFB)
 * - Urdu / Assamese            -> `eleven_v3` (native UR/AS script support)
 * - Always uses the EXACT SAME `voice_id` across all 4 languages and all 22 brains.
 */

import type { EmotionKey } from '../../types/jarvis.ts';
import { detectSpokenLanguage, type DetectedLanguageResult } from '../voiceEngine.ts';
import { prepareTextForSpeech, resolveSpeakingStyleFromEmotion, type NativeLanguagePref, type SpeakingStyleKey } from '../voiceProfiles.ts';

export const ELEVENLABS_API_BASE = 'https://api.elevenlabs.io/v1';
export const DEFAULT_ELEVENLABS_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb'; // George (calm British male preset)
export const DEFAULT_ELEVENLABS_FAST_MODEL = 'eleven_flash_v2_5';
export const DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL = 'eleven_v3';
export const MAX_ELEVENLABS_TEXT_LENGTH = 2_500;

const SAFE_VOICE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const SAFE_MODEL_ID_RE = /^[a-zA-Z0-9._-]{3,64}$/;

export interface ElevenLabsVoiceSummary {
  voiceId: string;
  name: string;
  category: string;
  description: string | null;
  useCase: string | null;
  age: string | null;
  descriptive: string | null;
  accent: string | null;
  gender: string | null;
  language: string | null;
  verifiedLanguages: string[];
  previewUrl: string | null;
}

export interface ElevenLabsModelSelection {
  modelId: string;
  reason: 'fast_en_hi' | 'multilingual_ur_as' | 'explicit_override';
  detected: DetectedLanguageResult;
  isoLanguageCode: 'en' | 'hi' | 'ur' | 'as';
}

export interface ElevenLabsStreamParams {
  apiKey: string;
  text: string;
  voiceId?: string;
  languagePref?: NativeLanguagePref;
  fastModel?: string;
  multilingualModel?: string;
  modelOverride?: string;
  emotion?: EmotionKey;
  style?: SpeakingStyleKey;
  emotionalDeliveryEnabled?: boolean;
  stability?: number;
  similarityBoost?: number;
  styleExaggeration?: number;
  speed?: number;
  useSpeakerBoost?: boolean;
  preferPcm24k?: boolean;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  baseUrl?: string;
}

export interface ElevenLabsStreamResult {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  outputFormat: 'pcm_24000' | 'mp3_44100_128';
  sampleRate: number;
  voiceId: string;
  modelId: string;
  modelReason: ElevenLabsModelSelection['reason'];
  detectedLang: DetectedLanguageResult['code'];
  isoLanguageCode: ElevenLabsModelSelection['isoLanguageCode'];
  ttfbMs: number;
  characterCount: number;
}

export function sanitizeElevenLabsVoiceId(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed && SAFE_VOICE_ID_RE.test(trimmed)) return trimmed;
  const fromEnv = (process.env.ELEVENLABS_VOICE_ID ?? '').trim();
  if (fromEnv && SAFE_VOICE_ID_RE.test(fromEnv)) return fromEnv;
  return DEFAULT_ELEVENLABS_VOICE_ID;
}

export function sanitizeElevenLabsModelId(raw: string | undefined | null, fallback: string): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed && SAFE_MODEL_ID_RE.test(trimmed)) return trimmed;
  return fallback;
}

function getSafeBaseUrl(override?: string): string {
  // Only allow custom base URL in local unit tests targeting loopback HTTP
  if (override) {
    try {
      const u = new URL(override);
      if (
        (u.hostname === '127.0.0.1' || u.hostname === 'localhost') &&
        (u.protocol === 'http:' || u.protocol === 'https:')
      ) {
        return override.replace(/\/+$/, '');
      }
    } catch {
      // Ignore invalid override
    }
  }
  return ELEVENLABS_API_BASE;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

export function resolveIsoLanguageCode(
  code: DetectedLanguageResult['code'],
): 'en' | 'hi' | 'ur' | 'as' {
  if (code === 'hi-IN') return 'hi';
  if (code === 'ur-PK') return 'ur';
  if (code === 'as-IN') return 'as';
  return 'en';
}

/**
 * Selects the optimal ElevenLabs model while keeping the EXACT SAME `voiceId`:
 * - English / Hindi / Hinglish -> `eleven_flash_v2_5`
 * - Urdu / Assamese            -> `eleven_v3`
 */
export function selectElevenLabsModelForText(params: {
  text: string;
  languagePref?: NativeLanguagePref;
  fastModel?: string;
  multilingualModel?: string;
  modelOverride?: string;
}): ElevenLabsModelSelection {
  const fastModel = sanitizeElevenLabsModelId(
    params.fastModel ?? process.env.ELEVENLABS_FAST_MODEL,
    DEFAULT_ELEVENLABS_FAST_MODEL,
  );
  const multilingualModel = sanitizeElevenLabsModelId(
    params.multilingualModel ?? process.env.ELEVENLABS_MULTILINGUAL_MODEL,
    DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
  );

  const detected = detectSpokenLanguage(params.text, params.languagePref ?? 'auto', true);
  const isoLanguageCode = resolveIsoLanguageCode(detected.code);

  if (params.modelOverride && SAFE_MODEL_ID_RE.test(params.modelOverride.trim())) {
    return {
      modelId: params.modelOverride.trim(),
      reason: 'explicit_override',
      detected,
      isoLanguageCode,
    };
  }

  // Urdu and Assamese require eleven_v3 for native pronunciation and script handling
  if (isoLanguageCode === 'ur' || isoLanguageCode === 'as') {
    return {
      modelId: multilingualModel,
      reason: 'multilingual_ur_as',
      detected,
      isoLanguageCode,
    };
  }

  return {
    modelId: fastModel,
    reason: 'fast_en_hi',
    detected,
    isoLanguageCode,
  };
}

/**
 * Computes subtle voice_settings deltas from VISION's emotion state while
 * keeping the single voice identity locked across all 22 brains.
 */
export function computeVoiceSettingsForEmotion(params: {
  emotion?: EmotionKey;
  style?: SpeakingStyleKey;
  emotionalDeliveryEnabled?: boolean;
  stability?: number;
  similarityBoost?: number;
  styleExaggeration?: number;
  speed?: number;
  useSpeakerBoost?: boolean;
}): {
  stability: number;
  similarity_boost: number;
  style: number;
  speed: number;
  use_speaker_boost: boolean;
} {
  const baseStability = clamp(params.stability ?? 0.56, 0.1, 1.0);
  const baseSimilarity = clamp(params.similarityBoost ?? 0.78, 0.1, 1.0);
  const baseStyle = clamp(params.styleExaggeration ?? 0.12, 0.0, 1.0);
  const baseSpeed = clamp(params.speed ?? 1.0, 0.7, 1.2);
  const speakerBoost = typeof params.useSpeakerBoost === 'boolean' ? params.useSpeakerBoost : true;

  if (params.emotionalDeliveryEnabled === false) {
    return {
      stability: Number(baseStability.toFixed(2)),
      similarity_boost: Number(baseSimilarity.toFixed(2)),
      style: Number(baseStyle.toFixed(2)),
      speed: Number(baseSpeed.toFixed(2)),
      use_speaker_boost: speakerBoost,
    };
  }

  const styleDef = resolveSpeakingStyleFromEmotion({
    jarvisResponseIntention: params.emotion ?? 'neutral',
    explicitStyle: params.style,
    emotionalDeliveryEnabled: true,
  });

  // Modulate stability & speed gently so speaker timbre never shifts wildly between brains
  const stabilityDelta = styleDef.key === 'excited' || styleDef.key === 'urgent'
    ? -0.10
    : styleDef.key === 'calm' || styleDef.key === 'analytical'
      ? 0.08
      : 0;
  const speedValue = clamp(baseSpeed * (0.94 + styleDef.speedMultiplier * 0.06), 0.72, 1.2);

  return {
    stability: Number(clamp(baseStability + stabilityDelta, 0.25, 0.95).toFixed(2)),
    similarity_boost: Number(baseSimilarity.toFixed(2)),
    style: Number(clamp(baseStyle + (styleDef.pitchVariation - 0.5) * 0.15, 0.0, 0.65).toFixed(2)),
    speed: Number(speedValue.toFixed(2)),
    use_speaker_boost: speakerBoost,
  };
}

export function sanitizeElevenLabsError(message: string): string {
  return message
    .replace(/xi-api-key['":\s]+[^\s'",}]+/gi, 'xi-api-key:[redacted]')
    .replace(/sk_[a-zA-Z0-9_-]+/g, 'sk_[redacted]')
    .slice(0, 260);
}

/**
 * Verifies an ElevenLabs API key against the real `/v1/user` endpoint
 * (falling back to `/v1/voices` for scoped API keys without user_read).
 */
export async function verifyElevenLabsKey(
  apiKey: string,
  options?: { baseUrl?: string; timeoutMs?: number },
): Promise<
  | {
      ok: true;
      tier: string | null;
      characterCount: number | null;
      characterLimit: number | null;
      latencyMs: number;
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
    }
> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, status: 400, code: 'INVALID_KEY', message: 'ElevenLabs API key is required.' };
  }
  const base = getSafeBaseUrl(options?.baseUrl);
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const t0 = performance.now();

  const tryEndpoint = async (endpoint: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(`${base}${endpoint}`, {
        method: 'GET',
        headers: {
          'xi-api-key': cleanKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await tryEndpoint('/user');
    if (res.status === 401) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        status: 401,
        code: 'INVALID_API_KEY',
        message: sanitizeElevenLabsError(bodyText || 'ElevenLabs rejected this API key (HTTP 401).'),
      };
    }

    if (res.status === 403) {
      // Some restricted ElevenLabs API keys lack user_read but can call voices/TTS
      res = await tryEndpoint('/voices');
      if (res.ok) {
        return {
          ok: true,
          tier: 'scoped-key',
          characterCount: null,
          characterLimit: null,
          latencyMs: Math.round(performance.now() - t0),
        };
      }
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        code: res.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
        message: sanitizeElevenLabsError(bodyText || `ElevenLabs returned HTTP ${res.status}.`),
      };
    }

    const data = (await res.json().catch(() => ({}))) as {
      subscription?: { tier?: string; character_count?: number; character_limit?: number };
    };
    return {
      ok: true,
      tier: data.subscription?.tier ?? null,
      characterCount:
        typeof data.subscription?.character_count === 'number'
          ? data.subscription.character_count
          : null,
      characterLimit:
        typeof data.subscription?.character_limit === 'number'
          ? data.subscription.character_limit
          : null,
      latencyMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isAbort
        ? 'ElevenLabs verification timed out.'
        : sanitizeElevenLabsError(err instanceof Error ? err.message : 'Unable to reach ElevenLabs API.'),
    };
  }
}

/**
 * Fetches available ElevenLabs voices for the user's account so the user can
 * pick one single locked voice ID across all 22 brains.
 */
export async function listElevenLabsVoices(
  apiKey: string,
  options?: { baseUrl?: string; timeoutMs?: number },
): Promise<
  | { ok: true; voices: ElevenLabsVoiceSummary[]; latencyMs: number }
  | { ok: false; status: number; message: string }
> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, status: 400, message: 'ElevenLabs API key is required.' };
  }
  const base = getSafeBaseUrl(options?.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 10_000);
  const t0 = performance.now();

  try {
    const res = await fetch(`${base}/voices`, {
      method: 'GET',
      headers: {
        'xi-api-key': cleanKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        message: sanitizeElevenLabsError(errText || `ElevenLabs returned HTTP ${res.status}.`),
      };
    }
    const payload = (await res.json()) as {
      voices?: Array<{
        voice_id?: string;
        name?: string;
        category?: string;
        description?: string | null;
        preview_url?: string | null;
        labels?: Record<string, string | undefined>;
        verified_languages?: Array<{ language?: string }>;
      }>;
    };
    const voices: ElevenLabsVoiceSummary[] = (payload.voices ?? [])
      .filter((v) => typeof v.voice_id === 'string' && SAFE_VOICE_ID_RE.test(v.voice_id))
      .map((v) => {
        const verifiedLangs = Array.isArray(v.verified_languages)
          ? Array.from(
              new Set(
                v.verified_languages
                  .map((vl) => (typeof vl?.language === 'string' ? vl.language.trim() : ''))
                  .filter(Boolean),
              ),
            )
          : [];
        return {
          voiceId: String(v.voice_id),
          name: String(v.name ?? 'Unnamed Voice'),
          category: String(v.category ?? 'premade'),
          description: typeof v.description === 'string' && v.description.trim() ? v.description.trim() : null,
          useCase: v.labels?.use_case ?? v.labels?.['use case'] ?? null,
          age: v.labels?.age ?? null,
          descriptive: v.labels?.descriptive ?? v.labels?.description ?? null,
          accent: v.labels?.accent ?? null,
          gender: v.labels?.gender ?? null,
          language: v.labels?.language ?? verifiedLangs[0] ?? null,
          verifiedLanguages: verifiedLangs,
          previewUrl:
            typeof v.preview_url === 'string' && /^https:\/\//i.test(v.preview_url)
              ? v.preview_url
              : null,
        };
      });
    return {
      ok: true,
      voices,
      latencyMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      message: sanitizeElevenLabsError(err instanceof Error ? err.message : 'Unable to fetch ElevenLabs voices.'),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls ElevenLabs streaming TTS endpoint (`POST /v1/text-to-speech/{voiceId}/stream`).
 * Prefers `pcm_24000` for zero-decode chunked Web Audio streaming and falls back
 * transparently to `mp3_44100_128` if the account tier rejects PCM output.
 */
export async function streamElevenLabsTts(
  params: ElevenLabsStreamParams,
): Promise<ElevenLabsStreamResult> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('ElevenLabs API key is missing.');
  }
  const rawText = params.text.trim();
  if (!rawText) {
    throw new Error('Text to synthesize is required.');
  }
  if (rawText.length > MAX_ELEVENLABS_TEXT_LENGTH) {
    throw new Error(`Text exceeds ElevenLabs max length (${MAX_ELEVENLABS_TEXT_LENGTH} chars).`);
  }
  if (params.abortSignal?.aborted) {
    throw new DOMException('ElevenLabs synthesis aborted.', 'AbortError');
  }

  const voiceId = sanitizeElevenLabsVoiceId(params.voiceId);
  const selection = selectElevenLabsModelForText({
    text: rawText,
    languagePref: params.languagePref,
    fastModel: params.fastModel,
    multilingualModel: params.multilingualModel,
    modelOverride: params.modelOverride,
  });

  const cleanText =
    selection.isoLanguageCode === 'ur' || selection.isoLanguageCode === 'as'
      ? rawText
          .replace(/```[\s\S]*?```/g, ' ')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/[*_~#>]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : prepareTextForSpeech(rawText);

  const voiceSettings = computeVoiceSettingsForEmotion({
    emotion: params.emotion,
    style: params.style,
    emotionalDeliveryEnabled: params.emotionalDeliveryEnabled,
    stability: params.stability,
    similarityBoost: params.similarityBoost,
    styleExaggeration: params.styleExaggeration,
    speed: params.speed,
    useSpeakerBoost: params.useSpeakerBoost,
  });

  const base = getSafeBaseUrl(params.baseUrl);
  const timeoutMs = params.timeoutMs ?? 12_000;
  const formats: Array<'pcm_24000' | 'mp3_44100_128'> =
    params.preferPcm24k === false
      ? ['mp3_44100_128']
      : ['pcm_24000', 'mp3_44100_128'];

  let lastErr: Error | null = null;
  for (const format of formats) {
    const reqController = new AbortController();
    const timer = setTimeout(() => reqController.abort(), timeoutMs);
    const onExternalAbort = () => reqController.abort();
    params.abortSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const t0 = performance.now();
    try {
      const isV3Model = selection.modelId.toLowerCase().includes('v3');
      const query = isV3Model
        ? `output_format=${format}`
        : `output_format=${format}&optimize_streaming_latency=3`;
      const url = `${base}/text-to-speech/${encodeURIComponent(voiceId)}/stream?${query}`;
      const bodyPayload: Record<string, unknown> = {
        text: cleanText,
        model_id: selection.modelId,
        voice_settings: voiceSettings,
      };
      // Include language_code hint for Flash v2.5 / v3
      if (selection.modelId.includes('flash_v2_5') || isV3Model) {
        bodyPayload.language_code = selection.isoLanguageCode;
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: format === 'pcm_24000' ? 'application/octet-stream' : 'audio/mpeg',
        },
        body: JSON.stringify(bodyPayload),
        signal: reqController.signal,
      });

      if (res.ok && res.body) {
        const ttfbMs = Math.round(performance.now() - t0);
        // Clean up timeout once headers arrive; external abort remains wired via stream cancellation
        clearTimeout(timer);
        const upstreamReader = res.body.getReader();
        const wrappedStream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await upstreamReader.read();
              if (done) {
                params.abortSignal?.removeEventListener('abort', onExternalAbort);
                controller.close();
                return;
              }
              controller.enqueue(value);
            } catch (err) {
              params.abortSignal?.removeEventListener('abort', onExternalAbort);
              controller.error(err);
            }
          },
          async cancel(reason) {
            params.abortSignal?.removeEventListener('abort', onExternalAbort);
            reqController.abort();
            await upstreamReader.cancel(reason).catch(() => {});
          },
        });

        return {
          stream: wrappedStream,
          contentType: format === 'pcm_24000' ? 'audio/pcm' : 'audio/mpeg',
          outputFormat: format,
          sampleRate: format === 'pcm_24000' ? 24_000 : 44_100,
          voiceId,
          modelId: selection.modelId,
          modelReason: selection.reason,
          detectedLang: selection.detected.code,
          isoLanguageCode: selection.isoLanguageCode,
          ttfbMs,
          characterCount: cleanText.length,
        };
      }

      const errText = await res.text().catch(() => '');
      // Retry with mp3_44100_128 only if account tier doesn't allow pcm_24000
      if (format === 'pcm_24000' && (res.status === 400 || res.status === 403) && /pcm|format|tier|subscription/i.test(errText)) {
        lastErr = new Error(`ElevenLabs PCM format unavailable: ${sanitizeElevenLabsError(errText)}`);
        continue;
      }

      const err = new Error(
        `ElevenLabs HTTP ${res.status}: ${sanitizeElevenLabsError(errText || 'synthesis failed')}`,
      );
      (err as { status?: number }).status = res.status;
      throw err;
    } catch (err) {
      if (params.abortSignal?.aborted) {
        throw new DOMException('ElevenLabs synthesis aborted.', 'AbortError');
      }
      if (format === 'pcm_24000' && lastErr && err === lastErr) {
        continue;
      }
      lastErr = err instanceof Error ? err : new Error('ElevenLabs stream failed.');
      throw lastErr;
    } finally {
      clearTimeout(timer);
      if (!lastErr && params.abortSignal?.aborted) {
        params.abortSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastErr ?? new Error('ElevenLabs stream failed.');
}

export const DEFAULT_ELEVENLABS_STT_MODEL = 'scribe_v1';
export const MAX_ELEVENLABS_STT_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_STT_MIME_TYPES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mp4': 'mp4',
  'audio/m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
};

const ALLOWED_STT_LANG_CODES = new Set(['eng', 'hin', 'urd', 'asm']);

function mapPrefToElevenLabsSttLang(raw?: string): string | null {
  const clean = (raw ?? '').trim().toLowerCase();
  if (!clean || clean === 'auto') return null;
  if (clean.startsWith('hi')) return 'hin';
  if (clean.startsWith('ur')) return 'urd';
  if (clean.startsWith('as')) return 'asm';
  if (clean.startsWith('en')) return 'eng';
  if (ALLOWED_STT_LANG_CODES.has(clean)) return clean;
  return null;
}

export async function transcribeAudioWithElevenLabs(params: {
  apiKey: string;
  audioBuffer: Buffer;
  mimeType?: string;
  language?: string;
  modelId?: string;
  baseUrl?: string;
  timeoutMs?: number;
}): Promise<
  | {
      ok: true;
      text: string;
      languageCode: string | null;
      modelId: string;
      latencyMs: number;
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
    }
> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    return {
      ok: false,
      status: 503,
      code: 'ELEVENLABS_KEY_MISSING',
      message: 'ElevenLabs API key is not configured. Add it in Settings → Connections & Security → API Keys.',
    };
  }
  if (!params.audioBuffer || params.audioBuffer.length === 0) {
    return { ok: false, status: 400, code: 'EMPTY_AUDIO', message: 'Audio recording is empty.' };
  }
  if (params.audioBuffer.length > MAX_ELEVENLABS_STT_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'AUDIO_TOO_LARGE',
      message: 'Audio recording exceeds the 10 MB limit.',
    };
  }

  const normalizedMime = (params.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_STT_MIME_TYPES[normalizedMime];
  if (!ext) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_AUDIO_TYPE',
      message: `Unsupported audio format (${normalizedMime}).`,
    };
  }

  const modelId = sanitizeElevenLabsModelId(params.modelId, DEFAULT_ELEVENLABS_STT_MODEL);
  const langCode = mapPrefToElevenLabsSttLang(params.language);
  const base = getSafeBaseUrl(params.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 20_000);
  const t0 = performance.now();

  try {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.audioBuffer)], { type: normalizedMime });
    form.append('file', blob, `utterance.${ext}`);
    form.append('model_id', modelId);
    if (langCode) {
      form.append('language_code', langCode);
    }

    const res = await fetch(`${base}/speech-to-text`, {
      method: 'POST',
      headers: {
        'xi-api-key': cleanKey,
        Accept: 'application/json',
      },
      body: form,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        code:
          res.status === 401
            ? 'INVALID_API_KEY'
            : res.status === 429
              ? 'RATE_LIMITED'
              : 'ELEVENLABS_STT_FAILED',
        message: sanitizeElevenLabsError(errText || `ElevenLabs Speech-to-Text returned HTTP ${res.status}.`),
      };
    }

    const payload = (await res.json().catch(() => ({}))) as {
      text?: string;
      language_code?: string;
    };
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    return {
      ok: true,
      text,
      languageCode: typeof payload.language_code === 'string' ? payload.language_code : langCode,
      modelId,
      latencyMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isAbort
        ? 'Speech transcription timed out.'
        : sanitizeElevenLabsError(err instanceof Error ? err.message : 'Unable to reach ElevenLabs Speech-to-Text.'),
    };
  } finally {
    clearTimeout(timer);
  }
}

