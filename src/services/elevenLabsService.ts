import {
  DEFAULT_ELEVENLABS_MODEL_ID,
  DEFAULT_ELEVENLABS_VOICE_ID,
} from './credentialStore.ts';
import { getEmotionalVoiceModulation } from './voiceEngine.ts';
import type { EmotionKey } from '../types/jarvis.ts';

const ELEVENLABS_API_BASE = 'https://api.elevenlabs.io/v1';
export { DEFAULT_ELEVENLABS_MODEL_ID, DEFAULT_ELEVENLABS_VOICE_ID };
export const MAX_TTS_TEXT_LENGTH = 2000;
const REQUEST_TIMEOUT_MS = 20_000;
const VOICE_ID_PATTERN = /^[a-zA-Z0-9]{10,48}$/;

export interface ElevenLabsVoiceSummary {
  voiceId: string;
  name: string;
  category?: string;
  accent?: string;
  description?: string;
}

export interface ElevenLabsSubscriptionInfo {
  tier: string;
  status: string;
  characterCount: number;
  characterLimit: number;
  nextResetUnix: number | null;
  voiceLimit: number | null;
}

export function isValidElevenLabsVoiceId(value: unknown): value is string {
  return typeof value === 'string' && VOICE_ID_PATTERN.test(value.trim());
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function classifyElevenLabsStatus(status: number): {
  status: number;
  code: string;
  error: string;
} {
  if (status === 401 || status === 403) {
    return {
      status,
      code: 'INVALID_API_KEY',
      error:
        'ElevenLabs rejected the API key. Please check your key in Settings → API & Integrations.',
    };
  }
  if (status === 402 || status === 429) {
    return {
      status,
      code: 'RATE_LIMITED',
      error:
        'ElevenLabs quota or rate limit reached. Check your ElevenLabs subscription or try again shortly.',
    };
  }
  if (status === 404) {
    return {
      status: 404,
      code: 'VOICE_NOT_FOUND',
      error: 'The selected ElevenLabs Voice ID was not found in your account.',
    };
  }
  if (status === 400 || status === 422) {
    return {
      status: 400,
      code: 'INVALID_REQUEST',
      error: 'ElevenLabs could not synthesize this text. Please try a shorter message.',
    };
  }
  return {
    status: 502,
    code: 'UPSTREAM_ERROR',
    error: 'Unable to reach ElevenLabs right now. Falling back to local browser speech.',
  };
}

/**
 * Validates an ElevenLabs API key and returns subscription/character quota usage.
 */
export async function testElevenLabsConnection(
  apiKey: string | null,
): Promise<
  | { ok: true; subscription: ElevenLabsSubscriptionInfo }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanKey = (apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      status: 503,
      code: 'MISSING_API_KEY',
      error: 'No ElevenLabs API key is configured. Add one in Settings → API & Integrations.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${ELEVENLABS_API_BASE}/user/subscription`, {
      method: 'GET',
      headers: {
        'xi-api-key': cleanKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return { ok: false, ...classifyElevenLabsStatus(response.status) };
    }

    const data = (await response.json()) as Record<string, unknown>;
    return {
      ok: true,
      subscription: {
        tier: typeof data.tier === 'string' ? data.tier : 'unknown',
        status: typeof data.status === 'string' ? data.status : 'active',
        characterCount: typeof data.character_count === 'number' ? data.character_count : 0,
        characterLimit: typeof data.character_limit === 'number' ? data.character_limit : 0,
        nextResetUnix:
          typeof data.next_character_count_reset_unix === 'number'
            ? data.next_character_count_reset_unix
            : null,
        voiceLimit: typeof data.voice_limit === 'number' ? data.voice_limit : null,
      },
    };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Unable to reach ElevenLabs right now.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function listElevenLabsVoices(
  apiKey: string | null,
  defaultVoiceId = DEFAULT_ELEVENLABS_VOICE_ID,
): Promise<
  | { ok: true; voices: ElevenLabsVoiceSummary[]; defaultVoiceId: string }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanKey = (apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      status: 503,
      code: 'MISSING_API_KEY',
      error: 'No ElevenLabs API key is configured. Add one in Settings → API & Integrations.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${ELEVENLABS_API_BASE}/voices`, {
      method: 'GET',
      headers: {
        'xi-api-key': cleanKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return { ok: false, ...classifyElevenLabsStatus(response.status) };
    }

    const payload = (await response.json()) as { voices?: unknown[] };
    const rawList = Array.isArray(payload.voices) ? payload.voices : [];
    const voices: ElevenLabsVoiceSummary[] = [];

    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;
      const id = typeof item.voice_id === 'string' ? item.voice_id.trim() : '';
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!isValidElevenLabsVoiceId(id) || !name) continue;
      const labels =
        item.labels && typeof item.labels === 'object'
          ? (item.labels as Record<string, unknown>)
          : undefined;
      voices.push({
        voiceId: id,
        name: name.slice(0, 80),
        category: typeof item.category === 'string' ? item.category.slice(0, 40) : undefined,
        accent: typeof labels?.accent === 'string' ? labels.accent.slice(0, 40) : undefined,
        description:
          typeof labels?.description === 'string'
            ? labels.description.slice(0, 80)
            : typeof item.description === 'string'
              ? item.description.slice(0, 80)
              : undefined,
      });
    }

    return { ok: true, voices, defaultVoiceId };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Unable to reach ElevenLabs right now.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Maps JARVIS's response emotion subtly onto ElevenLabs voice parameters so
 * vocal delivery stays consistent, composed, and never theatrical.
 */
function resolveEmotionalVoiceSettings(
  emotion: EmotionKey | undefined,
  overrides: { speed?: number; stability?: number; similarityBoost?: number; style?: number },
) {
  const mod = getEmotionalVoiceModulation({
    userEmotionalContext: emotion ?? 'neutral',
    jarvisResponseIntention: emotion ?? 'neutral',
    baseRate: overrides.speed ?? 0.96,
    baseVolume: 1.0,
    enabled: Boolean(emotion),
  });

  const baseStability =
    mod.warmth === 'soft' ? 0.62 : mod.warmth === 'warm' ? 0.5 : mod.warmth === 'low' ? 0.68 : 0.56;
  const baseStyle =
    mod.energy === 'measured-high' ? 0.24 : mod.energy === 'low' ? 0.08 : 0.14;

  return {
    speed: clamp(overrides.speed ?? mod.rateMultiplier, 0.7, 1.2, 0.96),
    stability: clamp(overrides.stability ?? baseStability, 0.0, 1.0, baseStability),
    similarityBoost: clamp(overrides.similarityBoost, 0.0, 1.0, 0.78),
    style: clamp(overrides.style ?? baseStyle, 0.0, 1.0, baseStyle),
  };
}

export async function synthesizeElevenLabsSpeech(params: {
  apiKey: string | null;
  text: string;
  voiceId?: string;
  defaultVoiceId?: string;
  modelId?: string;
  emotion?: EmotionKey;
  speed?: number;
  stability?: number;
  similarityBoost?: number;
  style?: number;
}): Promise<
  | { ok: true; audio: ArrayBuffer; contentType: string; voiceId: string }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanKey = (params.apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      status: 503,
      code: 'MISSING_API_KEY',
      error: 'No ElevenLabs API key is configured. Add one in Settings → API & Integrations.',
    };
  }

  const text = params.text.trim();
  if (!text) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REQUEST',
      error: 'Text to synthesize is required.',
    };
  }
  if (text.length > MAX_TTS_TEXT_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REQUEST',
      error: `Text is too long for speech synthesis (max ${MAX_TTS_TEXT_LENGTH} characters).`,
    };
  }

  let voiceId = params.defaultVoiceId && isValidElevenLabsVoiceId(params.defaultVoiceId)
    ? params.defaultVoiceId.trim()
    : DEFAULT_ELEVENLABS_VOICE_ID;
  if (params.voiceId !== undefined && params.voiceId.trim() !== '') {
    if (!isValidElevenLabsVoiceId(params.voiceId)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_REQUEST',
        error: 'Invalid ElevenLabs Voice ID format.',
      };
    }
    voiceId = params.voiceId.trim();
  }

  const modelId =
    params.modelId && /^[a-zA-Z0-9._-]{2,80}$/.test(params.modelId.trim())
      ? params.modelId.trim()
      : DEFAULT_ELEVENLABS_MODEL_ID;

  const voiceSettings = resolveEmotionalVoiceSettings(params.emotion, {
    speed: params.speed,
    stability: params.stability,
    similarityBoost: params.similarityBoost,
    style: params.style,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ELEVENLABS_API_BASE}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_22050_32&optimize_streaming_latency=3`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': cleanKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: modelId,
          voice_settings: {
            stability: voiceSettings.stability,
            similarity_boost: voiceSettings.similarityBoost,
            style: voiceSettings.style,
            use_speaker_boost: true,
            speed: voiceSettings.speed,
          },
        }),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      return { ok: false, ...classifyElevenLabsStatus(response.status) };
    }

    const audio = await response.arrayBuffer();
    if (!audio.byteLength) {
      return {
        ok: false,
        status: 502,
        code: 'EMPTY_AUDIO',
        error: 'ElevenLabs returned empty audio.',
      };
    }

    return {
      ok: true,
      audio,
      contentType: response.headers.get('content-type') || 'audio/mpeg',
      voiceId,
    };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      error: 'Unable to reach ElevenLabs right now. Falling back to local browser speech.',
    };
  } finally {
    clearTimeout(timer);
  }
}
