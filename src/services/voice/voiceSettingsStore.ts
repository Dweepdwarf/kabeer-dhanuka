/**
 * Persistent SQLite store for VISION Phase 2 Voice Settings.
 *
 * Replaces the volatile in-memory `voicePhase2Settings` variable in server.ts
 * so ElevenLabs voice ID, hybrid model routing, wake-word sensitivity, VAD window,
 * language, and DSP preferences persist across server restarts.
 */

import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import {
  DEFAULT_ELEVENLABS_FAST_MODEL,
  DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
  DEFAULT_ELEVENLABS_VOICE_ID,
  sanitizeElevenLabsModelId,
  sanitizeElevenLabsVoiceId,
} from './elevenLabsService.ts';
import { DEFAULT_METALLIC_PARAMS, sanitizeDspParams, type MetallicDspParams } from './metallicDsp.ts';
import type { TtsEngineId } from './ttsGateway.ts';

export type VoicePhase2Language = 'auto' | 'en-GB' | 'en-IN' | 'hi-IN' | 'ur-PK' | 'as-IN' | 'en' | 'hi' | 'ur' | 'as';

export type ConversationModeId = 'push-to-talk' | 'wake-word' | 'continuous';
export type PersonalityResponseStyle = 'balanced' | 'analytical' | 'friendly' | 'direct' | 'creative';

export interface VisionPersonalitySettings {
  warmth: number;
  formality: number;
  humor: number;
  conciseness: number;
  emotionalExpression: number;
  responseStyle: PersonalityResponseStyle;
}

export interface PersistentVoiceSettings {
  primaryTts: TtsEngineId;
  elevenLabsVoiceId: string;
  elevenLabsFastModel: string;
  elevenLabsMultilingualModel: string;
  stability: number;
  similarityBoost: number;
  styleExaggeration: number;
  speakerBoost: boolean;
  speakingSpeed: number;
  responseDelayMs: number;
  hinglishSwitching: boolean;
  conversationMode: ConversationModeId;
  favoriteVoiceIds: string[];
  recentVoiceIds: string[];
  personality: VisionPersonalitySettings;
  sttEngine: 'local-whisper' | 'browser';
  useCuda: boolean;
  whisperModel: 'tiny' | 'base' | 'small' | 'medium';
  language: VoicePhase2Language;
  micDeviceId: string;
  wakeWordPhrases: string[];
  sleepPhrases: string[];
  customWakeModelPath: string;
  wakeWordSensitivity: number;
  pushToTalkHotkey: string;
  silentTextMode: boolean;
  vadEndWindowMs: number;
  ownVoiceConsent: boolean;
  dsp: MetallicDspParams;
  updatedAtIso: string;
}

const ALLOWED_LANGS = new Set<VoicePhase2Language>([
  'auto', 'en-GB', 'en-IN', 'hi-IN', 'ur-PK', 'as-IN', 'en', 'hi', 'ur', 'as',
]);
const ALLOWED_TTS = new Set<TtsEngineId>(['elevenlabs']);
const ALLOWED_WHISPER_MODELS = new Set(['tiny', 'base', 'small', 'medium']);

let schemaReady = false;

export function resetVoiceSettingsSchemaFlag(): void {
  schemaReady = false;
}

function ensureSchema(): void {
  if (schemaReady) return;
  const db = getLocalSqliteDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS voice_phase2_settings (
      scope_key TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
  `);
  schemaReady = true;
}

export function getDefaultVoiceSettings(): PersistentVoiceSettings {
  return {
    primaryTts: 'elevenlabs',
    elevenLabsVoiceId: sanitizeElevenLabsVoiceId(process.env.ELEVENLABS_VOICE_ID ?? DEFAULT_ELEVENLABS_VOICE_ID),
    elevenLabsFastModel: sanitizeElevenLabsModelId(
      process.env.ELEVENLABS_FAST_MODEL,
      DEFAULT_ELEVENLABS_FAST_MODEL,
    ),
    elevenLabsMultilingualModel: sanitizeElevenLabsModelId(
      process.env.ELEVENLABS_MULTILINGUAL_MODEL,
      DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
    ),
    stability: 0.56,
    similarityBoost: 0.78,
    styleExaggeration: 0.12,
    speakerBoost: true,
    speakingSpeed: 1.0,
    responseDelayMs: 0,
    hinglishSwitching: true,
    conversationMode: 'wake-word',
    favoriteVoiceIds: [],
    recentVoiceIds: [],
    personality: {
      warmth: 0.65,
      formality: 0.5,
      humor: 0.25,
      conciseness: 0.65,
      emotionalExpression: 0.55,
      responseStyle: 'balanced',
    },
    sttEngine: 'local-whisper',
    useCuda: true,
    whisperModel: 'base',
    language: 'auto',
    micDeviceId: 'default',
    wakeWordPhrases: ['vision', 'hey vision'],
    sleepPhrases: ['goodbye vision', 'go to sleep', 'bye vision', 'sleep vision', 'standby', 'stop listening'],
    customWakeModelPath: (process.env.JARVIS_WAKE_MODEL_PATH ?? '').trim(),
    wakeWordSensitivity: 0.62,
    pushToTalkHotkey: 'Ctrl+Space',
    silentTextMode: false,
    vadEndWindowMs: 380,
    ownVoiceConsent: false,
    dsp: { ...DEFAULT_METALLIC_PARAMS },
    updatedAtIso: new Date().toISOString(),
  };
}

function clamp(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function normalizeSettings(raw: Partial<PersistentVoiceSettings>): PersistentVoiceSettings {
  const base = getDefaultVoiceSettings();
  const primaryTts: TtsEngineId = 'elevenlabs';
  const language = ALLOWED_LANGS.has(raw.language as VoicePhase2Language)
    ? (raw.language as VoicePhase2Language)
    : base.language;
  const whisperModel = ALLOWED_WHISPER_MODELS.has(String(raw.whisperModel))
    ? (raw.whisperModel as PersistentVoiceSettings['whisperModel'])
    : base.whisperModel;

  const wakePhrases = Array.isArray(raw.wakeWordPhrases)
    ? raw.wakeWordPhrases
        .map((p) => String(p ?? '').trim().toLowerCase())
        .filter((p) => p.length >= 2 && p.length <= 40)
        .slice(0, 8)
    : base.wakeWordPhrases;

  const sleepPhrases = Array.isArray(raw.sleepPhrases)
    ? Array.from(
        new Set(
          raw.sleepPhrases
            .map((p) => String(p ?? '').trim().toLowerCase())
            .filter((p) => p.length >= 2 && p.length <= 60),
        ),
      ).slice(0, 16)
    : base.sleepPhrases;

  const allowedConv = new Set<ConversationModeId>(['push-to-talk', 'wake-word', 'continuous']);
  const allowedStyle = new Set<PersonalityResponseStyle>([
    'balanced',
    'analytical',
    'friendly',
    'direct',
    'creative',
  ]);
  const rawP = (raw.personality && typeof raw.personality === 'object' ? raw.personality : {}) as Partial<VisionPersonalitySettings>;
  const sanitizeVoiceIdList = (list: unknown): string[] =>
    Array.isArray(list)
      ? Array.from(
          new Set(
            list
              .map((id) => String(id ?? '').trim())
              .filter((id) => /^[a-zA-Z0-9_-]{4,64}$/.test(id)),
          ),
        ).slice(0, 50)
      : [];

  return {
    primaryTts,
    elevenLabsVoiceId: sanitizeElevenLabsVoiceId(raw.elevenLabsVoiceId ?? base.elevenLabsVoiceId),
    elevenLabsFastModel: sanitizeElevenLabsModelId(
      raw.elevenLabsFastModel,
      base.elevenLabsFastModel,
    ),
    elevenLabsMultilingualModel: sanitizeElevenLabsModelId(
      raw.elevenLabsMultilingualModel,
      base.elevenLabsMultilingualModel,
    ),
    stability: Number(clamp(raw.stability, 0.0, 1.0, base.stability).toFixed(2)),
    similarityBoost: Number(clamp(raw.similarityBoost, 0.0, 1.0, base.similarityBoost).toFixed(2)),
    styleExaggeration: Number(clamp(raw.styleExaggeration, 0.0, 1.0, base.styleExaggeration).toFixed(2)),
    speakerBoost: typeof raw.speakerBoost === 'boolean' ? raw.speakerBoost : base.speakerBoost,
    speakingSpeed: Number(clamp(raw.speakingSpeed, 0.7, 1.2, base.speakingSpeed).toFixed(2)),
    responseDelayMs: Math.round(clamp(raw.responseDelayMs, 0, 1500, base.responseDelayMs)),
    hinglishSwitching:
      typeof raw.hinglishSwitching === 'boolean' ? raw.hinglishSwitching : base.hinglishSwitching,
    conversationMode: allowedConv.has(raw.conversationMode as ConversationModeId)
      ? (raw.conversationMode as ConversationModeId)
      : base.conversationMode,
    favoriteVoiceIds: raw.favoriteVoiceIds !== undefined
      ? sanitizeVoiceIdList(raw.favoriteVoiceIds)
      : base.favoriteVoiceIds,
    recentVoiceIds: raw.recentVoiceIds !== undefined
      ? sanitizeVoiceIdList(raw.recentVoiceIds).slice(0, 16)
      : base.recentVoiceIds,
    personality: {
      warmth: Number(clamp(rawP.warmth, 0, 1, base.personality.warmth).toFixed(2)),
      formality: Number(clamp(rawP.formality, 0, 1, base.personality.formality).toFixed(2)),
      humor: Number(clamp(rawP.humor, 0, 1, base.personality.humor).toFixed(2)),
      conciseness: Number(clamp(rawP.conciseness, 0, 1, base.personality.conciseness).toFixed(2)),
      emotionalExpression: Number(
        clamp(rawP.emotionalExpression, 0, 1, base.personality.emotionalExpression).toFixed(2),
      ),
      responseStyle: allowedStyle.has(rawP.responseStyle as PersonalityResponseStyle)
        ? (rawP.responseStyle as PersonalityResponseStyle)
        : base.personality.responseStyle,
    },
    sttEngine: raw.sttEngine === 'browser' ? 'browser' : 'local-whisper',
    useCuda: typeof raw.useCuda === 'boolean' ? raw.useCuda : base.useCuda,
    whisperModel,
    language,
    micDeviceId: typeof raw.micDeviceId === 'string' && raw.micDeviceId.trim()
      ? raw.micDeviceId.trim().slice(0, 160)
      : 'default',
    wakeWordPhrases: wakePhrases.length > 0 ? wakePhrases : base.wakeWordPhrases,
    sleepPhrases: sleepPhrases.length > 0 ? sleepPhrases : base.sleepPhrases,
    customWakeModelPath: typeof raw.customWakeModelPath === 'string'
      ? raw.customWakeModelPath.trim().slice(0, 320)
      : base.customWakeModelPath,
    wakeWordSensitivity: Number(clamp(raw.wakeWordSensitivity, 0.2, 0.98, base.wakeWordSensitivity).toFixed(2)),
    pushToTalkHotkey: typeof raw.pushToTalkHotkey === 'string' && raw.pushToTalkHotkey.trim()
      ? raw.pushToTalkHotkey.trim().slice(0, 48)
      : base.pushToTalkHotkey,
    silentTextMode: typeof raw.silentTextMode === 'boolean' ? raw.silentTextMode : base.silentTextMode,
    vadEndWindowMs: Math.round(clamp(raw.vadEndWindowMs, 300, 500, base.vadEndWindowMs)),
    ownVoiceConsent: typeof raw.ownVoiceConsent === 'boolean' ? raw.ownVoiceConsent : base.ownVoiceConsent,
    dsp: sanitizeDspParams((raw.dsp ?? {}) as Record<string, unknown>),
    updatedAtIso: new Date().toISOString(),
  };
}

export function loadVoiceSettings(scopeKey = 'local_workspace'): PersistentVoiceSettings {
  try {
    ensureSchema();
    const db = getLocalSqliteDb();
    const row = db
      .prepare('SELECT settings_json FROM voice_phase2_settings WHERE scope_key = ?')
      .get(scopeKey) as { settings_json?: string } | undefined;
    if (!row?.settings_json) {
      return getDefaultVoiceSettings();
    }
    const parsed = JSON.parse(row.settings_json) as Partial<PersistentVoiceSettings>;
    return normalizeSettings(parsed);
  } catch {
    return getDefaultVoiceSettings();
  }
}

export function saveVoiceSettings(
  scopeKey: string,
  patch: Partial<PersistentVoiceSettings>,
): PersistentVoiceSettings {
  const current = loadVoiceSettings(scopeKey);
  const merged = normalizeSettings({
    ...current,
    ...patch,
    dsp: patch.dsp ? { ...current.dsp, ...patch.dsp } : current.dsp,
  });
  ensureSchema();
  const db = getLocalSqliteDb();
  db.prepare(`
    INSERT INTO voice_phase2_settings (scope_key, settings_json, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(scope_key) DO UPDATE SET
      settings_json = excluded.settings_json,
      updated_at_ms = excluded.updated_at_ms
  `).run(scopeKey, JSON.stringify(merged), Date.now());
  return merged;
}
