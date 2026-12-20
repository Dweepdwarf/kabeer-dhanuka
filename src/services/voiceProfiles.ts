import type { EmotionKey } from '../types/jarvis.ts';

/**
 * Pure TypeScript (browser + Node safe) definitions for the original JARVIS
 * local synthetic voice identity, 15 expressive speaking styles, 22-state
 * emotion mapping, pronunciation normalization, and DSP audio effects config.
 */

export type SpeakingStyleKey =
  | 'neutral'
  | 'calm'
  | 'confident'
  | 'analytical'
  | 'curious'
  | 'excited'
  | 'empathetic'
  | 'concerned'
  | 'serious'
  | 'frustrated'
  | 'playful'
  | 'reassuring'
  | 'authoritative'
  | 'urgent'
  | 'cinematic';

export type NativeLanguagePref = 'auto' | 'en-GB' | 'en-IN' | 'hi-IN' | 'ur-PK' | 'as-IN';

export interface VoiceEffectsConfig {
  /** Master toggle for optional Web Audio DSP processing. */
  enabled: boolean;
  /** When true, completely bypasses DSP nodes so raw neural output plays. */
  rawBypass: boolean;
  /** Gentle low-end warmth (85–130 Hz shelf, dB). Avoid excessive boom. */
  lowShelfDb: number;
  /** Rich lower-mid presence (200–320 Hz peaking, dB). */
  lowMidDb: number;
  /** Controlled resonance / clarity (1.8–2.8 kHz peaking, dB). */
  presenceDb: number;
  /** Controlled metallic texture (subtle dual comb/allpass character, 0–1). */
  metallicTexture: number;
  /** Gentle de-essing reduction (5.8–7.5 kHz, 0–1). */
  deEssAmount: number;
  /** Dynamic range compression strength (0–1). */
  compressionAmount: number;
  /** Subtle spatial room reflection mix (0–1). Keep low to avoid cavern reverb. */
  spatialMix: number;
  /** Automatic loudness normalization / makeup gain. */
  normalizeLoudness: boolean;
}

export const DEFAULT_VOICE_EFFECTS: VoiceEffectsConfig = {
  enabled: true,
  rawBypass: false,
  lowShelfDb: 2.2,
  lowMidDb: 2.4,
  presenceDb: 1.6,
  metallicTexture: 0.16,
  deEssAmount: 0.35,
  compressionAmount: 0.38,
  spatialMix: 0.08,
  normalizeLoudness: true,
};

export const RAW_VOICE_EFFECTS: VoiceEffectsConfig = {
  enabled: false,
  rawBypass: true,
  lowShelfDb: 0,
  lowMidDb: 0,
  presenceDb: 0,
  metallicTexture: 0,
  deEssAmount: 0,
  compressionAmount: 0,
  spatialMix: 0,
  normalizeLoudness: true,
};

export interface VoiceBlendComponent {
  voiceId: string;
  weight: number;
}

export interface NativeVoiceProfile {
  id: string;
  name: string;
  tagline: string;
  description: string;
  /** Original synthetic embedding blend for English & technical phrasing. */
  englishBlend: VoiceBlendComponent[];
  /** Original synthetic embedding blend for Hindi / Devanagari runs. */
  hindiBlend: VoiceBlendComponent[];
  /** Slight base speed offset for mature, composed cadence. */
  baseSpeed: number;
  /** Subtle playback pitch shift in semitones (via DSP/playbackRate where supported). */
  basePitchSemitones: number;
  /** Default DSP tuning profile. */
  defaultEffects: VoiceEffectsConfig;
  /** Explicit provenance statement (no cloning of real people). */
  provenance: string;
}

/**
 * Original synthetic voice profiles created mathematically by blending
 * Apache-2.0 licensed Kokoro-82M style vectors. Does NOT clone or imitate
 * any copyrighted or identifiable real person's voice.
 */
export const NATIVE_VOICE_PROFILES: readonly NativeVoiceProfile[] = [
  {
    id: 'jarvis_core',
    name: 'JARVIS Core',
    tagline: 'Deep, composed, subtly metallic synthetic baritone',
    description:
      'Original multi-vector synthetic blend crafted for intelligent, authoritative, clear speech with controlled lower-mid resonance and subtle metallic texture.',
    englishBlend: [
      { voiceId: 'bm_george', weight: 0.44 },
      { voiceId: 'am_onyx', weight: 0.26 },
      { voiceId: 'bm_lewis', weight: 0.18 },
      { voiceId: 'bm_daniel', weight: 0.12 },
    ],
    hindiBlend: [
      { voiceId: 'hm_omega', weight: 0.58 },
      { voiceId: 'hm_psi', weight: 0.30 },
      { voiceId: 'bm_george', weight: 0.12 },
    ],
    baseSpeed: 1.12,
    basePitchSemitones: -0.65,
    defaultEffects: DEFAULT_VOICE_EFFECTS,
    provenance:
      'Original synthetic embedding blend derived from open-source Apache-2.0 Kokoro-82M style vectors; no real-person voice cloning.',
  },
  {
    id: 'jarvis_tactical',
    name: 'JARVIS Tactical',
    tagline: 'Crisper, sharper, faster briefing cadence',
    description:
      'Brighter articulation and slightly tighter rhythm tailored for code walkthroughs, rapid briefings, and high-tempo technical sessions.',
    englishBlend: [
      { voiceId: 'bm_daniel', weight: 0.38 },
      { voiceId: 'bm_george', weight: 0.34 },
      { voiceId: 'am_onyx', weight: 0.28 },
    ],
    hindiBlend: [
      { voiceId: 'hm_psi', weight: 0.52 },
      { voiceId: 'hm_omega', weight: 0.36 },
      { voiceId: 'bm_daniel', weight: 0.12 },
    ],
    baseSpeed: 1.18,
    basePitchSemitones: -0.35,
    defaultEffects: {
      ...DEFAULT_VOICE_EFFECTS,
      lowShelfDb: 1.5,
      presenceDb: 2.2,
      metallicTexture: 0.2,
      spatialMix: 0.05,
    },
    provenance:
      'Original synthetic embedding blend derived from open-source Apache-2.0 Kokoro-82M style vectors; no real-person voice cloning.',
  },
  {
    id: 'jarvis_cinema',
    name: 'JARVIS Sovereign',
    tagline: 'Heavier, calmer, measured presence',
    description:
      'Deeper synthetic timbre with unhurried pacing and warm resonance for late-night analysis, long-form explanations, and reflective conversations.',
    englishBlend: [
      { voiceId: 'am_onyx', weight: 0.42 },
      { voiceId: 'bm_george', weight: 0.34 },
      { voiceId: 'bm_lewis', weight: 0.24 },
    ],
    hindiBlend: [
      { voiceId: 'hm_omega', weight: 0.68 },
      { voiceId: 'hm_psi', weight: 0.20 },
      { voiceId: 'am_onyx', weight: 0.12 },
    ],
    baseSpeed: 1.06,
    basePitchSemitones: -1.0,
    defaultEffects: {
      ...DEFAULT_VOICE_EFFECTS,
      lowShelfDb: 2.8,
      lowMidDb: 2.8,
      metallicTexture: 0.18,
      spatialMix: 0.11,
    },
    provenance:
      'Original synthetic embedding blend derived from open-source Apache-2.0 Kokoro-82M style vectors; no real-person voice cloning.',
  },
];

export const DEFAULT_NATIVE_VOICE_PROFILE_ID = 'jarvis_core';

export function getNativeVoiceProfile(id?: string): NativeVoiceProfile {
  return (
    NATIVE_VOICE_PROFILES.find((p) => p.id === id) ?? NATIVE_VOICE_PROFILES[0]
  );
}

export interface SpeakingStyleDefinition {
  key: SpeakingStyleKey;
  label: string;
  description: string;
  /** Multiplicative speaking speed (applied genuinely in Kokoro synthesis). */
  speedMultiplier: number;
  /** Fine pitch offset in semitones (applied in playback DSP). */
  pitchSemitones: number;
  /** Expressive pitch/prosody variation hint (0–1). */
  pitchVariation: number;
  /** Vocal intensity / gain multiplier (0.7–1.2). */
  intensity: number;
  /** Emphasis cue strength (affects punctuation micro-pauses & presence). */
  emphasis: number;
  /** Pause duration multiplier between sentences/clauses (0.65–1.5). */
  pauseScale: number;
  /** Rhythm description. */
  rhythm: 'steady' | 'measured' | 'crisp' | 'flowing' | 'clipped' | 'grand';
  /** Expressive style blend shift (shifts weight between calm/crisp/deep vectors). */
  timbreShift: 'neutral' | 'deep' | 'bright' | 'warm';
  /** Presence EQ trim in dB. */
  presenceTrimDb: number;
  /** Metallic texture trim (delta applied when FX enabled). */
  metallicTrim: number;
  /** True notes about which controls are neural vs DSP. */
  engineControlSummary: string;
}

export const SPEAKING_STYLES: readonly SpeakingStyleDefinition[] = [
  {
    key: 'neutral',
    label: 'Neutral',
    description: 'Balanced, clear, composed baseline delivery.',
    speedMultiplier: 1.0,
    pitchSemitones: 0,
    pitchVariation: 0.35,
    intensity: 1.0,
    emphasis: 0.45,
    pauseScale: 1.0,
    rhythm: 'steady',
    timbreShift: 'neutral',
    presenceTrimDb: 0,
    metallicTrim: 0,
    engineControlSummary: 'Neural speed + base voice blend + balanced pauses',
  },
  {
    key: 'calm',
    label: 'Calm',
    description: 'Unhurried, grounding, evenly paced clarity.',
    speedMultiplier: 0.98,
    pitchSemitones: -0.35,
    pitchVariation: 0.25,
    intensity: 0.92,
    emphasis: 0.3,
    pauseScale: 1.04,
    rhythm: 'measured',
    timbreShift: 'warm',
    presenceTrimDb: -0.5,
    metallicTrim: -0.04,
    engineControlSummary: 'Neural slower speed + warmer blend + lengthened clause pauses',
  },
  {
    key: 'confident',
    label: 'Confident',
    description: 'Assured, deliberate phrasing with crisp endings.',
    speedMultiplier: 1.04,
    pitchSemitones: -0.2,
    pitchVariation: 0.42,
    intensity: 1.04,
    emphasis: 0.65,
    pauseScale: 0.94,
    rhythm: 'steady',
    timbreShift: 'deep',
    presenceTrimDb: 0.6,
    metallicTrim: 0.02,
    engineControlSummary: 'Neural steady pace + deeper blend + slightly firmer presence',
  },
  {
    key: 'analytical',
    label: 'Analytical',
    description: 'Structured, lucid articulation for reasoning and code.',
    speedMultiplier: 1.04,
    pitchSemitones: -0.1,
    pitchVariation: 0.3,
    intensity: 0.99,
    emphasis: 0.58,
    pauseScale: 0.96,
    rhythm: 'crisp',
    timbreShift: 'bright',
    presenceTrimDb: 0.9,
    metallicTrim: 0.03,
    engineControlSummary: 'Neural clear cadence + brighter articulation blend + structured pauses',
  },
  {
    key: 'curious',
    label: 'Curious',
    description: 'Inquisitive, attentive pace with lighter transitions.',
    speedMultiplier: 1.06,
    pitchSemitones: 0.28,
    pitchVariation: 0.58,
    intensity: 0.98,
    emphasis: 0.55,
    pauseScale: 0.9,
    rhythm: 'flowing',
    timbreShift: 'bright',
    presenceTrimDb: 0.5,
    metallicTrim: -0.02,
    engineControlSummary: 'Neural slightly quicker pace + brighter blend + lighter DSP pitch',
  },
  {
    key: 'excited',
    label: 'Excited',
    description: 'Energised and forward-moving while remaining composed.',
    speedMultiplier: 1.12,
    pitchSemitones: 0.45,
    pitchVariation: 0.72,
    intensity: 1.08,
    emphasis: 0.74,
    pauseScale: 0.8,
    rhythm: 'flowing',
    timbreShift: 'bright',
    presenceTrimDb: 1.0,
    metallicTrim: 0.02,
    engineControlSummary: 'Neural faster speed + tighter pauses + elevated DSP energy',
  },
  {
    key: 'empathetic',
    label: 'Empathetic',
    description: 'Gentle, supportive, patient pacing with softer edges.',
    speedMultiplier: 0.96,
    pitchSemitones: -0.4,
    pitchVariation: 0.38,
    intensity: 0.88,
    emphasis: 0.35,
    pauseScale: 1.08,
    rhythm: 'measured',
    timbreShift: 'warm',
    presenceTrimDb: -0.9,
    metallicTrim: -0.08,
    engineControlSummary: 'Neural gentle pace + warm blend + softened high presence & longer pauses',
  },
  {
    key: 'concerned',
    label: 'Concerned',
    description: 'Careful, steady vigilance without alarmism.',
    speedMultiplier: 0.98,
    pitchSemitones: -0.45,
    pitchVariation: 0.36,
    intensity: 0.95,
    emphasis: 0.62,
    pauseScale: 1.04,
    rhythm: 'measured',
    timbreShift: 'deep',
    presenceTrimDb: -0.2,
    metallicTrim: -0.02,
    engineControlSummary: 'Neural cautious speed + deep blend + deliberate pauses',
  },
  {
    key: 'serious',
    label: 'Serious',
    description: 'Direct, weighty, zero-fluff gravity.',
    speedMultiplier: 0.98,
    pitchSemitones: -0.65,
    pitchVariation: 0.22,
    intensity: 1.03,
    emphasis: 0.72,
    pauseScale: 1.06,
    rhythm: 'measured',
    timbreShift: 'deep',
    presenceTrimDb: 0.2,
    metallicTrim: 0.04,
    engineControlSummary: 'Neural slow cadence + deepest blend + firm DSP low-end',
  },
  {
    key: 'frustrated',
    label: 'Frustrated',
    description: 'Slightly taut, clipped phrasing while staying controlled.',
    speedMultiplier: 1.05,
    pitchSemitones: -0.15,
    pitchVariation: 0.5,
    intensity: 1.06,
    emphasis: 0.78,
    pauseScale: 0.88,
    rhythm: 'clipped',
    timbreShift: 'deep',
    presenceTrimDb: 0.8,
    metallicTrim: 0.06,
    engineControlSummary: 'Neural brisk speed + clipped pauses + sharper presence',
  },
  {
    key: 'playful',
    label: 'Playful',
    description: 'Dry, light wit with nimble timing and subtle lift.',
    speedMultiplier: 1.04,
    pitchSemitones: 0.35,
    pitchVariation: 0.65,
    intensity: 0.99,
    emphasis: 0.54,
    pauseScale: 0.94,
    rhythm: 'flowing',
    timbreShift: 'bright',
    presenceTrimDb: 0.4,
    metallicTrim: -0.03,
    engineControlSummary: 'Neural agile pace + brighter blend + crisp timing',
  },
  {
    key: 'reassuring',
    label: 'Reassuring',
    description: 'Stable, warm certainty designed to lower tension.',
    speedMultiplier: 0.98,
    pitchSemitones: -0.35,
    pitchVariation: 0.3,
    intensity: 0.93,
    emphasis: 0.42,
    pauseScale: 1.04,
    rhythm: 'measured',
    timbreShift: 'warm',
    presenceTrimDb: -0.6,
    metallicTrim: -0.06,
    engineControlSummary: 'Neural measured speed + warm blend + gentle EQ smoothing',
  },
  {
    key: 'authoritative',
    label: 'Authoritative',
    description: 'Commanding, resonant clarity with deliberate pauses.',
    speedMultiplier: 1.0,
    pitchSemitones: -0.75,
    pitchVariation: 0.28,
    intensity: 1.1,
    emphasis: 0.82,
    pauseScale: 1.02,
    rhythm: 'grand',
    timbreShift: 'deep',
    presenceTrimDb: 0.9,
    metallicTrim: 0.07,
    engineControlSummary: 'Neural deliberate speed + deep commanding blend + resonant DSP',
  },
  {
    key: 'urgent',
    label: 'Urgent',
    description: 'High-priority, brisk, focused alerts without panic.',
    speedMultiplier: 1.18,
    pitchSemitones: 0.12,
    pitchVariation: 0.55,
    intensity: 1.12,
    emphasis: 0.86,
    pauseScale: 0.7,
    rhythm: 'clipped',
    timbreShift: 'bright',
    presenceTrimDb: 1.2,
    metallicTrim: 0.05,
    engineControlSummary: 'Neural fast cadence + short pauses + heightened clarity',
  },
  {
    key: 'cinematic',
    label: 'Cinematic',
    description: 'Rich, unhurried, resonant presence with subtle metallic sheen.',
    speedMultiplier: 0.96,
    pitchSemitones: -0.9,
    pitchVariation: 0.44,
    intensity: 1.04,
    emphasis: 0.8,
    pauseScale: 1.1,
    rhythm: 'grand',
    timbreShift: 'deep',
    presenceTrimDb: 0.4,
    metallicTrim: 0.09,
    engineControlSummary: 'Neural unhurried pace + deepest blend + atmospheric pause rhythm',
  },
];

export const SPEAKING_STYLE_MAP: Record<SpeakingStyleKey, SpeakingStyleDefinition> =
  Object.fromEntries(SPEAKING_STYLES.map((s) => [s.key, s])) as Record<
    SpeakingStyleKey,
    SpeakingStyleDefinition
  >;

export function isValidSpeakingStyle(value: unknown): value is SpeakingStyleKey {
  return typeof value === 'string' && value in SPEAKING_STYLE_MAP;
}

export function getSpeakingStyle(key?: string): SpeakingStyleDefinition {
  if (key && isValidSpeakingStyle(key)) return SPEAKING_STYLE_MAP[key];
  return SPEAKING_STYLE_MAP.neutral;
}

/**
 * Maps all 22+ existing EmotionKey states to JARVIS's *response intention*
 * speaking style. Notice we do NOT blindly mirror distressing user emotions:
 * anger/fear/anxiety/panic map to calm, reassuring, or analytical delivery.
 */
export const EMOTION_TO_SPEAKING_STYLE: Record<EmotionKey, SpeakingStyleKey> = {
  neutral: 'neutral',
  happiness: 'confident',
  sadness: 'empathetic',
  anger: 'serious',
  fear: 'reassuring',
  disgust: 'analytical',
  surprise: 'curious',
  curiosity: 'curious',
  excitement: 'excited',
  amusement: 'playful',
  empathy: 'empathetic',
  confidence: 'confident',
  calmness: 'calm',
  confusion: 'analytical',
  frustration: 'calm',
  focus: 'analytical',
  determination: 'authoritative',
  thinking: 'analytical',
  concern: 'concerned',
  sleepiness: 'calm',
  pride: 'confident',
  playfulness: 'playful',
  analytical: 'analytical',
};

export function resolveSpeakingStyleFromEmotion(params: {
  jarvisResponseIntention: EmotionKey;
  userEmotionalContext?: EmotionKey;
  defaultStyle?: SpeakingStyleKey;
  explicitStyle?: SpeakingStyleKey;
  emotionalDeliveryEnabled?: boolean;
}): SpeakingStyleDefinition {
  if (params.explicitStyle && isValidSpeakingStyle(params.explicitStyle)) {
    return SPEAKING_STYLE_MAP[params.explicitStyle];
  }
  if (params.emotionalDeliveryEnabled === false) {
    return getSpeakingStyle(params.defaultStyle ?? 'neutral');
  }
  const mapped = EMOTION_TO_SPEAKING_STYLE[params.jarvisResponseIntention];
  if (mapped && mapped !== 'neutral') {
    return SPEAKING_STYLE_MAP[mapped];
  }
  return getSpeakingStyle(params.defaultStyle ?? 'neutral');
}

/**
 * Computes shifted embedding blend weights for a given speaking style so the
 * neural engine itself subtly changes timbre while keeping JARVIS recognisable.
 */
export function resolveStyleBlend(
  profile: NativeVoiceProfile,
  isHindi: boolean,
  style: SpeakingStyleDefinition,
  expressiveness = 0.65,
): VoiceBlendComponent[] {
  const base = isHindi ? profile.hindiBlend : profile.englishBlend;
  const shiftAmount = Math.max(0, Math.min(1, expressiveness)) * 0.14;
  if (shiftAmount <= 0.001 || style.timbreShift === 'neutral') {
    return base.map((c) => ({ ...c }));
  }

  const adjusted = base.map((c) => ({ ...c }));
  const targetId = isHindi
    ? style.timbreShift === 'deep'
      ? 'hm_omega'
      : style.timbreShift === 'bright'
        ? 'hm_psi'
        : 'hm_omega'
    : style.timbreShift === 'deep'
      ? 'am_onyx'
      : style.timbreShift === 'bright'
        ? 'bm_daniel'
        : 'bm_george';

  const existing = adjusted.find((c) => c.voiceId === targetId);
  if (existing) {
    existing.weight += shiftAmount;
  } else {
    adjusted.push({ voiceId: targetId, weight: shiftAmount });
  }

  const sum = adjusted.reduce((acc, c) => acc + c.weight, 0) || 1;
  return adjusted.map((c) => ({
    voiceId: c.voiceId,
    weight: Number((c.weight / sum).toFixed(4)),
  }));
}

/**
 * Technical terms, acronyms, and brand/product pronunciation replacements
 * applied before phonemization so JARVIS pronounces names and engineering
 * vocabulary cleanly in English and Hinglish.
 */
const PRONUNCIATION_DICTIONARY: Array<[RegExp, string]> = [
  [/\bJARVIS\b/gi, 'Jarvis'],
  [/\bOpenRouter\b/gi, 'Open Router'],
  [/\bONNX\b/g, 'Onix'],
  [/\bSQLite\b/gi, 'Sequel Lite'],
  [/\bPostgreSQL\b/gi, 'Postgres'],
  [/\bMySQL\b/gi, 'My Sequel'],
  [/\bNoSQL\b/gi, 'No Sequel'],
  [/\bSQL\b/g, 'Sequel'],
  [/\bAPI\b/g, 'A P I'],
  [/\bAPIs\b/g, 'A P Is'],
  [/\bTTS\b/g, 'T T S'],
  [/\bSTT\b/g, 'S T T'],
  [/\bCLI\b/g, 'C L I'],
  [/\bUI\b/g, 'U I'],
  [/\bUX\b/g, 'U X'],
  [/\bGPU\b/g, 'G P U'],
  [/\bCPU\b/g, 'C P U'],
  [/\bRAM\b/g, 'ram'],
  [/\bVRAM\b/g, 'V RAM'],
  [/\bRTX\s*(\d+)/gi, 'R T X $1'],
  [/\bDirectML\b/gi, 'Direct M L'],
  [/\bCUDA\b/g, 'Cooda'],
  [/\bTypeScript\b/gi, 'Type Script'],
  [/\bJavaScript\b/gi, 'Java Script'],
  [/\bWebAudio\b/gi, 'Web Audio'],
  [/\bJSON\b/g, 'Jason'],
  [/\bHTML\b/g, 'H T M L'],
  [/\bCSS\b/g, 'C S S'],
  [/\bHTTP\b/g, 'H T T P'],
  [/\bHTTPS\b/g, 'H T T P S'],
  [/\bURL\b/g, 'U R L'],
  [/\bEQ\b/g, 'E Q'],
  [/\bDSP\b/g, 'D S P'],
  [/\bRTF\b/g, 'R T F'],
  [/\bTTFB\b/g, 'time to first byte'],
  [/\b(\d+(?:\.\d+)?)\s*ms\b/gi, '$1 milliseconds'],
  [/\b(\d+(?:\.\d+)?)\s*GB\b/g, '$1 gigabytes'],
  [/\b(\d+(?:\.\d+)?)\s*MB\b/g, '$1 megabytes'],
  [/\b(\d+(?:\.\d+)?)\s*kHz\b/gi, '$1 kilohertz'],
  [/\b(\d+(?:\.\d+)?)\s*Hz\b/gi, '$1 hertz'],
  [/\b(\d+(?:\.\d+)?)\s*dB\b/g, '$1 decibels'],
  [/\b(\d+(?:\.\d+)?)\s*%\b/g, '$1 percent'],
  [/\bvs\.\b/gi, 'versus'],
  [/\be\.g\.\b/gi, 'for example'],
  [/\bi\.e\.\b/gi, 'that is'],
];

/**
 * Cleans markdown, applies technical pronunciation hints, normalizes Hindi danda
 * and context-aware pauses based on speaking style rhythm.
 */
export function prepareTextForSpeech(
  rawText: string,
  style: SpeakingStyleDefinition = SPEAKING_STYLE_MAP.neutral,
): string {
  let text = rawText
    // Remove code fences and inline markdown formatting
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>]+/g, ' ')
    // Normalize Hindi/Assamese danda and Urdu full stop terminators
    .replace(/।/g, '. ')
    .replace(/॥/g, '. ')
    .replace(/۔/g, '. ')
    // Normalize quotes/dashes for cleaner prosody
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/—/g, ', ')
    .replace(/–/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  // Apply technical pronunciation dictionary only outside Indic/Arabic script runs
  for (const [pattern, replacement] of PRONUNCIATION_DICTIONARY) {
    text = text.replace(pattern, replacement);
  }

  // Context-aware punctuation pauses for measured/grand/cinematic styles
  if (style.pauseScale >= 1.2) {
    text = text.replace(/:\s+/g, '. ').replace(/;\s+/g, ', ');
  } else if (style.pauseScale <= 0.8) {
    text = text.replace(/\.\.\./g, ', ');
  }

  // Ensure terminal punctuation for natural sentence finality
  if (text.length > 0 && !/[.!?…।۔]$/.test(text)) {
    text += '.';
  }

  return text;
}
