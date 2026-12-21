import type {
  EmotionalVoiceModulation,
  EmotionKey,
  MicPermissionState,
  MicPrivacyState,
  SphereState,
  VoiceLanguage,
  VoiceSessionStatus,
} from '../types/jarvis';

export interface WakeWordMatch {
  detected: boolean;
  keyword: string;
  /** Any spoken request that immediately followed the wake word in the same utterance */
  trailingCommand: string;
}

export interface LanguageDescriptor {
  code: 'en-GB' | 'en-IN' | 'hi-IN' | 'ur-PK' | 'as-IN';
  label: string;
  nativeLabel: string;
  supported: boolean;
  planned?: boolean;
  note: string;
}

export const VOICE_LANGUAGE_CATALOG: LanguageDescriptor[] = [
  {
    code: 'en-GB',
    label: 'English (British)',
    nativeLabel: 'English (UK)',
    supported: true,
    note: 'Primary composed VISION accent target (ElevenLabs Flash v2.5).',
  },
  {
    code: 'en-IN',
    label: 'English (Indian)',
    nativeLabel: 'English (India)',
    supported: true,
    note: 'Clear Indian English recognition and pronunciation (ElevenLabs Flash v2.5).',
  },
  {
    code: 'hi-IN',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    supported: true,
    note: 'Natural Hindi and Hinglish code-switching (ElevenLabs Flash v2.5 + local fallback).',
  },
  {
    code: 'ur-PK',
    label: 'Urdu',
    nativeLabel: 'اردو',
    supported: true,
    note: 'Native Urdu script routed automatically to ElevenLabs v3 with consistent voice ID.',
  },
  {
    code: 'as-IN',
    label: 'Assamese',
    nativeLabel: 'অসমীয়া',
    supported: true,
    note: 'Native Assamese script routed automatically to ElevenLabs v3 with consistent voice ID.',
  },
];

export interface VoiceDeliveryPreset {
  rateMultiplier: number;
  pitch: number;
  volumeMultiplier: number;
  pauseAfterMs: number;
  warmth: EmotionalVoiceModulation['warmth'];
  energy: EmotionalVoiceModulation['energy'];
  deliveryStyle: string;
}

/**
 * Subtle vocal delivery shifts for all 22 emotional/expressive states + neutral baseline.
 * Keeps JARVIS's single voice identity calm and natural—never cartoonish or exaggerated.
 */
export const EMOTIONAL_VOICE_PRESETS: Record<EmotionKey, VoiceDeliveryPreset> = {
  neutral: {
    rateMultiplier: 1.0,
    pitch: 0.96,
    volumeMultiplier: 1.0,
    pauseAfterMs: 320,
    warmth: 'balanced',
    energy: 'steady',
    deliveryStyle: 'Calm, composed, balanced pacing with clear articulation.',
  },
  happiness: {
    rateMultiplier: 1.04,
    pitch: 1.0,
    volumeMultiplier: 1.02,
    pauseAfterMs: 280,
    warmth: 'warm',
    energy: 'measured-high',
    deliveryStyle: 'Warm, quietly upbeat, genuinely encouraging without hype.',
  },
  sadness: {
    rateMultiplier: 0.94,
    pitch: 0.9,
    volumeMultiplier: 0.88,
    pauseAfterMs: 460,
    warmth: 'soft',
    energy: 'low',
    deliveryStyle: 'Gentle, unhurried, softer presence with natural breathing pauses.',
  },
  anger: {
    rateMultiplier: 0.95,
    pitch: 0.92,
    volumeMultiplier: 0.96,
    pauseAfterMs: 380,
    warmth: 'balanced',
    energy: 'calm',
    deliveryStyle: 'Even, grounded, de-escalating steadiness; never raises tone.',
  },
  fear: {
    rateMultiplier: 0.92,
    pitch: 0.93,
    volumeMultiplier: 0.92,
    pauseAfterMs: 420,
    warmth: 'warm',
    energy: 'calm',
    deliveryStyle: 'Reassuring, steady, measured cadence that reduces tension.',
  },
  disgust: {
    rateMultiplier: 0.96,
    pitch: 0.93,
    volumeMultiplier: 0.94,
    pauseAfterMs: 360,
    warmth: 'low',
    energy: 'calm',
    deliveryStyle: 'Restrained, matter-of-fact, cleanly composed neutrality.',
  },
  surprise: {
    rateMultiplier: 1.06,
    pitch: 1.01,
    volumeMultiplier: 1.02,
    pauseAfterMs: 260,
    warmth: 'balanced',
    energy: 'measured-high',
    deliveryStyle: 'Alert and attentive with crisp initial phrasing, then composed.',
  },
  curiosity: {
    rateMultiplier: 1.03,
    pitch: 0.99,
    volumeMultiplier: 1.0,
    pauseAfterMs: 300,
    warmth: 'warm',
    energy: 'steady',
    deliveryStyle: 'Engaged, inquisitive, thoughtful inflection.',
  },
  excitement: {
    rateMultiplier: 1.09,
    pitch: 1.02,
    volumeMultiplier: 1.05,
    pauseAfterMs: 230,
    warmth: 'warm',
    energy: 'measured-high',
    deliveryStyle: 'Noticeably more energetic and crisp while remaining mature and grounded.',
  },
  amusement: {
    rateMultiplier: 1.03,
    pitch: 0.99,
    volumeMultiplier: 0.98,
    pauseAfterMs: 310,
    warmth: 'warm',
    energy: 'steady',
    deliveryStyle: 'Dry, understated wit with light warmth in the phrasing.',
  },
  empathy: {
    rateMultiplier: 0.95,
    pitch: 0.92,
    volumeMultiplier: 0.9,
    pauseAfterMs: 440,
    warmth: 'warm',
    energy: 'low',
    deliveryStyle: 'Slower, soft, deeply attentive and supportive pacing.',
  },
  confidence: {
    rateMultiplier: 0.98,
    pitch: 0.93,
    volumeMultiplier: 1.03,
    pauseAfterMs: 320,
    warmth: 'balanced',
    energy: 'steady',
    deliveryStyle: 'Resonant, assured, unhurried authority without arrogance.',
  },
  calmness: {
    rateMultiplier: 0.96,
    pitch: 0.92,
    volumeMultiplier: 0.92,
    pauseAfterMs: 420,
    warmth: 'soft',
    energy: 'calm',
    deliveryStyle: 'Tranquil, smooth, unhurried rhythm with soft cadence.',
  },
  confusion: {
    rateMultiplier: 0.95,
    pitch: 0.97,
    volumeMultiplier: 0.96,
    pauseAfterMs: 380,
    warmth: 'balanced',
    energy: 'calm',
    deliveryStyle: 'Patient, clear, step-by-step phrasing with extra room to process.',
  },
  frustration: {
    rateMultiplier: 0.98,
    pitch: 0.93,
    volumeMultiplier: 0.95,
    pauseAfterMs: 400,
    warmth: 'warm',
    energy: 'calm',
    deliveryStyle: 'Grounded and steady, offering calm practical momentum.',
  },
  focus: {
    rateMultiplier: 1.0,
    pitch: 0.95,
    volumeMultiplier: 1.0,
    pauseAfterMs: 280,
    warmth: 'low',
    energy: 'steady',
    deliveryStyle: 'Sharp, direct, minimal filler, crisp sentence boundaries.',
  },
  determination: {
    rateMultiplier: 1.01,
    pitch: 0.93,
    volumeMultiplier: 1.04,
    pauseAfterMs: 290,
    warmth: 'balanced',
    energy: 'measured-high',
    deliveryStyle: 'Firm, purposeful, disciplined pacing with clear forward motion.',
  },
  thinking: {
    rateMultiplier: 0.93,
    pitch: 0.94,
    volumeMultiplier: 0.95,
    pauseAfterMs: 420,
    warmth: 'balanced',
    energy: 'calm',
    deliveryStyle: 'Reflective, deliberate cadence with short contemplative pauses.',
  },
  concern: {
    rateMultiplier: 0.96,
    pitch: 0.92,
    volumeMultiplier: 0.93,
    pauseAfterMs: 430,
    warmth: 'warm',
    energy: 'calm',
    deliveryStyle: 'Careful, protective, quietly attentive without causing alarm.',
  },
  sleepiness: {
    rateMultiplier: 0.91,
    pitch: 0.88,
    volumeMultiplier: 0.82,
    pauseAfterMs: 520,
    warmth: 'soft',
    energy: 'low',
    deliveryStyle: 'Softer, slower, subdued low-energy delivery with relaxed pauses.',
  },
  pride: {
    rateMultiplier: 1.0,
    pitch: 0.96,
    volumeMultiplier: 1.02,
    pauseAfterMs: 320,
    warmth: 'warm',
    energy: 'steady',
    deliveryStyle: 'Warm, appreciative, grounded recognition of accomplishment.',
  },
  playfulness: {
    rateMultiplier: 1.05,
    pitch: 1.01,
    volumeMultiplier: 1.0,
    pauseAfterMs: 270,
    warmth: 'warm',
    energy: 'measured-high',
    deliveryStyle: 'Light, dryly playful, crisp British restraint.',
  },
  analytical: {
    rateMultiplier: 0.98,
    pitch: 0.94,
    volumeMultiplier: 0.99,
    pauseAfterMs: 340,
    warmth: 'low',
    energy: 'steady',
    deliveryStyle: 'Precise, neutral, structured cadence with clean pauses between points.',
  },
};

/**
 * Separates all 3 internal emotional signals cleanly and computes subtle
 * delivery modulation for the local native JARVIS voice engine or browser TTS.
 */
export function getEmotionalVoiceModulation(params: {
  userEmotionalContext: EmotionKey;
  jarvisResponseIntention: EmotionKey;
  sphereExpression?: EmotionKey;
  baseRate: number;
  baseVolume: number;
  enabled: boolean;
}): EmotionalVoiceModulation {
  const safeRate = Math.min(1.7, Math.max(0.7, params.baseRate || 1.15));
  const safeVolume = Math.min(1.0, Math.max(0.0, params.baseVolume ?? 0.9));
  const sphereExpression = params.sphereExpression ?? params.jarvisResponseIntention;
  const preset = EMOTIONAL_VOICE_PRESETS[params.jarvisResponseIntention] ?? EMOTIONAL_VOICE_PRESETS.neutral;

  if (!params.enabled) {
    const neutral = EMOTIONAL_VOICE_PRESETS.neutral;
    return {
      userEmotionalContext: params.userEmotionalContext,
      jarvisResponseIntention: params.jarvisResponseIntention,
      sphereExpression,
      rateMultiplier: Number(safeRate.toFixed(2)),
      pitch: neutral.pitch,
      volumeMultiplier: Number(safeVolume.toFixed(2)),
      pauseAfterMs: neutral.pauseAfterMs,
      warmth: neutral.warmth,
      energy: neutral.energy,
      deliveryStyle: 'Neutral consistent delivery (emotional voice modulation disabled).',
    };
  }

  return {
    userEmotionalContext: params.userEmotionalContext,
    jarvisResponseIntention: params.jarvisResponseIntention,
    sphereExpression,
    rateMultiplier: Number(Math.min(1.8, Math.max(0.68, safeRate * preset.rateMultiplier)).toFixed(2)),
    pitch: preset.pitch,
    volumeMultiplier: Number(Math.min(1.0, Math.max(0.1, safeVolume * preset.volumeMultiplier)).toFixed(2)),
    pauseAfterMs: preset.pauseAfterMs,
    warmth: preset.warmth,
    energy: preset.energy,
    deliveryStyle: preset.deliveryStyle,
  };
}

/**
 * Detects wake word ("Vision", "Hey Vision", plus Hindi/Urdu/Assamese variants
 * and legacy "Jarvis" alias) and extracts any trailing command spoken in the same breath.
 */
export function detectWakeWord(
  transcript: string,
  wakeWord: string | string[] = 'vision',
): WakeWordMatch {
  const clean = transcript.trim();
  const phrases = Array.isArray(wakeWord)
    ? Array.from(new Set(wakeWord.map((p) => p.trim().toLowerCase()).filter(Boolean)))
    : [wakeWord.trim().toLowerCase() || 'vision'];
  const primaryPhrase = phrases[0] || 'vision';

  if (!clean) {
    return { detected: false, keyword: primaryPhrase, trailingCommand: '' };
  }

  // First check explicit custom phrases (longest first so "hey vision" beats "vision")
  if (Array.isArray(wakeWord) && phrases.length > 0) {
    const sortedPhrases = [...phrases].sort((a, b) => b.length - a.length);
    for (const phrase of sortedPhrases) {
      const escapedPhrase = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      const phrasePattern = new RegExp(
        `(?:^|\\b)(?:hey|ok|okay|hi|hello|yo)?\\s*${escapedPhrase}[,!?.:;\\s-]*([\\s\\S]*)$`,
        'i',
      );
      const customMatch = clean.match(phrasePattern);
      if (customMatch) {
        return {
          detected: true,
          keyword: phrase,
          trailingCommand: (customMatch[1] ?? '').replace(/^[,!?.:;\s-]+/, '').trim(),
        };
      }
    }
  }

  const normalizedWake = primaryPhrase;
  const escaped = normalizedWake.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Match English greetings + wake word ("Vision", "Hey Vision", or explicit configured word)
  const englishPattern = new RegExp(
    `(?:^|\\b)(?:hey|ok|okay|hi|hello|yo)?\\s*(?:${escaped}|vision|jarvis|jarves|jarviss|jarvish)[,!?.:;\\s-]*([\\s\\S]*)$`,
    'i',
  );

  // Match Hindi (Devanagari) wake variants: विज़न, विजन, जार्विस
  const hindiPattern = /(?:^|\s)(?:हे|हेलो|नमस्ते|ओके)?\s*(?:विज़न|विजन|वीज़न|जार्विस|जार्वीस|जर्विस)[,!?.।:;\s-]*([\s\S]*)$/;

  // Match Urdu (Arabic/Nastaliq) wake variants: وژن, ویژن, ہے وژن
  const urduPattern = /(?:^|\s)(?:ہے|ہائے|ہیلو|اوکے)?\s*(?:وژن|ویژن|جاروس)[,!?.۔:;\s-]*([\s\S]*)$/;

  // Match Assamese (Bengali-Assamese) wake variants: ভিজন, ভিজন্‌, হেই ভিজন
  const assamesePattern = /(?:^|\s)(?:হেই|হেল্লো|নমস্কাৰ|অ'কে)?\s*(?:ভিজন|ভিজন্|জাৰ্ভিছ)[,!?.।:;\s-]*([\s\S]*)$/;

  const englishMatch = clean.match(englishPattern);
  if (englishMatch) {
    const matchedVision = /\bvision\b/i.test(clean);
    return {
      detected: true,
      keyword: matchedVision ? 'vision' : normalizedWake,
      trailingCommand: (englishMatch[1] ?? '').replace(/^[,!?.:;\s-]+/, '').trim(),
    };
  }

  const hindiMatch = clean.match(hindiPattern);
  if (hindiMatch) {
    return {
      detected: true,
      keyword: /विज़न|विजन|वीज़न/.test(clean) ? 'विज़न' : 'जार्विस',
      trailingCommand: (hindiMatch[1] ?? '').replace(/^[,!?.।:;\s-]+/, '').trim(),
    };
  }

  const urduMatch = clean.match(urduPattern);
  if (urduMatch) {
    return {
      detected: true,
      keyword: 'وژن',
      trailingCommand: (urduMatch[1] ?? '').replace(/^[,!?.۔:;\s-]+/, '').trim(),
    };
  }

  const assameseMatch = clean.match(assamesePattern);
  if (assameseMatch) {
    return {
      detected: true,
      keyword: 'ভিজন',
      trailingCommand: (assameseMatch[1] ?? '').replace(/^[,!?.।:;\s-]+/, '').trim(),
    };
  }

  return { detected: false, keyword: normalizedWake, trailingCommand: '' };
}

export const DEFAULT_SLEEP_COMMANDS = [
  'goodbye vision',
  'bye vision',
  'sleep vision',
  'goodbye jarvis',
  'go to sleep',
  'bye jarvis',
  'sleep jarvis',
  'standby',
  'stop listening',
];

export interface SleepCommandMatch {
  matched: boolean;
  phrase: string;
}

/**
 * Detects explicit sleep/standby commands so JARVIS returns to wake-word standby
 * locally without sending "Goodbye Jarvis", "Sleep Jarvis", or "Go to sleep" to OpenRouter.
 */
export function detectSleepCommand(
  transcript: string,
  customPhrases?: string[],
): SleepCommandMatch {
  const clean = transcript
    .toLowerCase()
    .replace(/[.!?,;:"'()[\]{}।]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) {
    return { matched: false, phrase: '' };
  }

  const normalizedPhrases = Array.from(
    new Set(
      [...DEFAULT_SLEEP_COMMANDS, ...(customPhrases ?? [])]
        .map((p) =>
          p
            .toLowerCase()
            .replace(/[.!?,;:"'()[\]{}।]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
        )
        .filter(Boolean),
    ),
  );

  // Check explicit configured/default multi-word phrases with word boundaries
  for (const phrase of normalizedPhrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, 'i');
    // Guard short single-word phrases like "standby" so longer analytical sentences don't false-trigger
    if (!phrase.includes(' ') && clean.split(' ').length > 5) {
      continue;
    }
    if (re.test(clean)) {
      return { matched: true, phrase };
    }
  }

  // Handle concise standalone greetings/sleep words (avoids matching "explain sleep cycles")
  if (
    /^(?:goodbye|bye|good night|sleep|sleep now|sleep mode|vision sleep|jarvis sleep|return to standby|back to standby|so jao|chup ho jao)(?:\s+(?:vision|jarvis|now|please|for now))?$/i.test(
      clean,
    )
  ) {
    return { matched: true, phrase: clean };
  }

  return { matched: false, phrase: '' };
}

/**
 * Enforces the separation rule: turning the conversation mic OFF returns to
 * wake-word standby if both the master privacy switch and wake-word standby are ON.
 */
export function computeNextStateOnConversationEnd(params: {
  masterMicEnabled: boolean;
  wakeWordEnabled: boolean;
}): 'wake-standby' | 'disabled' {
  if (params.masterMicEnabled && params.wakeWordEnabled) {
    return 'wake-standby';
  }
  return 'disabled';
}

export interface MicPrivacyInfo {
  state: MicPrivacyState;
  label: string;
  detail: string;
  tone: 'emerald' | 'violet' | 'muted' | 'danger' | 'amber';
}

/**
 * Resolves the single explicit visible microphone state required by privacy rules.
 */
export function resolveMicPrivacyState(params: {
  masterMicEnabled: boolean;
  wakeStandbyActive: boolean;
  conversationActive: boolean;
  micPermission: MicPermissionState;
  sttSupported?: boolean;
  voiceStatus?: VoiceSessionStatus;
}): MicPrivacyInfo {
  if (!params.masterMicEnabled) {
    return {
      state: 'disabled',
      label: 'Microphone disabled',
      detail: 'Master microphone privacy switch is OFF. All listening—including wake-word standby—is blocked.',
      tone: 'muted',
    };
  }

  if (params.micPermission === 'denied') {
    return {
      state: 'permission-denied',
      label: 'Microphone permission denied',
      detail:
        'Wake-word detection cannot listen while microphone access is blocked. Allow microphone permission in your browser site settings and Windows Settings → Privacy & security → Microphone.',
      tone: 'danger',
    };
  }

  if (params.micPermission === 'unsupported' || params.sttSupported === false) {
    return {
      state: 'unavailable',
      label: 'Microphone unavailable',
      detail:
        'No usable microphone or speech recognition engine was detected in this browser. Connect a microphone or use Chrome/Edge.',
      tone: 'amber',
    };
  }

  if (
    params.conversationActive ||
    params.voiceStatus === 'listening' ||
    params.voiceStatus === 'thinking' ||
    params.voiceStatus === 'speaking' ||
    params.voiceStatus === 'interrupted'
  ) {
    return {
      state: 'conversation-active',
      label: 'Conversation active',
      detail: 'Full voice interaction is open. Say "Goodbye Vision" or "Go to sleep" to return to standby.',
      tone: 'emerald',
    };
  }

  if (params.wakeStandbyActive || params.voiceStatus === 'standby-wake') {
    return {
      state: 'wake-standby',
      label: 'Wake-word standby',
      detail: 'Listening locally in this open tab only for "Vision". Standby audio is never sent to OpenRouter or saved.',
      tone: 'violet',
    };
  }

  return {
    state: 'disabled',
    label: 'Microphone disabled',
    detail: 'Listening is currently off. Enable Wake-Word Standby or click the conversation mic to begin.',
    tone: 'muted',
  };
}

const HINGLISH_TOKENS = new Set([
  'kya', 'hai', 'hain', 'kaise', 'kaisa', 'kaisi', 'mujhe', 'mera', 'meri', 'mere',
  'aap', 'tum', 'nahi', 'nahin', 'haan', 'accha', 'achha', 'theek', 'thik', 'samjhao',
  'batao', 'bata', 'karna', 'karo', 'karke', 'kyun', 'kyu', 'kab', 'kaha', 'kahan',
  'bahut', 'thoda', 'zyada', 'abhi', 'phir', 'lekin', 'aur', 'par', 'mein', 'se',
  'ko', 'ka', 'ki', 'ke', 'ye', 'yeh', 'wo', 'woh', 'chahiye', 'madad', 'shukriya',
  'dhanyavaad', 'namaste', 'yaar', 'bhai',
]);

export interface DetectedLanguageResult {
  code: 'en-GB' | 'en-IN' | 'hi-IN' | 'ur-PK' | 'as-IN';
  script: 'latin' | 'devanagari' | 'arabic' | 'assamese' | 'mixed';
  isCodeSwitched: boolean;
  confidence: number;
}

/**
 * Lightweight deterministic detector for English, Hindi (Devanagari),
 * Hinglish, Urdu (Arabic/Nastaliq), and Assamese (Bengali-Assamese script).
 */
export function detectSpokenLanguage(
  text: string,
  preferred: VoiceLanguage = 'auto',
  autoDetect = true,
): DetectedLanguageResult {
  const scriptForCode = (code: VoiceLanguage): DetectedLanguageResult['script'] => {
    if (code === 'hi-IN') return 'devanagari';
    if (code === 'ur-PK') return 'arabic';
    if (code === 'as-IN') return 'assamese';
    return 'latin';
  };

  if (!autoDetect && preferred !== 'auto') {
    return {
      code: preferred,
      script: scriptForCode(preferred),
      isCodeSwitched: false,
      confidence: 1,
    };
  }

  const trimmed = text.trim();
  if (!trimmed) {
    const fallback = preferred === 'auto' ? 'en-IN' : preferred;
    return {
      code: fallback,
      script: scriptForCode(fallback),
      isCodeSwitched: false,
      confidence: 0.4,
    };
  }

  const devanagariChars = (trimmed.match(/[\u0900-\u097F]/g) ?? []).length;
  const assameseChars = (trimmed.match(/[\u0980-\u09FF]/g) ?? []).length;
  const arabicChars = (trimmed.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) ?? []).length;
  const latinChars = (trimmed.match(/[A-Za-z]/g) ?? []).length;
  const words = trimmed
    .toLowerCase()
    .split(/[^a-zA-Z0-9\u0900-\u09FF\u0600-\u06FF]+/)
    .filter(Boolean);

  if (arabicChars > 0 && arabicChars >= devanagariChars && arabicChars >= assameseChars) {
    const isCodeSwitched = latinChars > 3;
    return {
      code: 'ur-PK',
      script: isCodeSwitched ? 'mixed' : 'arabic',
      isCodeSwitched,
      confidence: isCodeSwitched ? 0.88 : 0.96,
    };
  }

  if (assameseChars > 0 && assameseChars >= devanagariChars) {
    const isCodeSwitched = latinChars > 3;
    return {
      code: 'as-IN',
      script: isCodeSwitched ? 'mixed' : 'assamese',
      isCodeSwitched,
      confidence: isCodeSwitched ? 0.88 : 0.96,
    };
  }

  if (devanagariChars > 0) {
    const isCodeSwitched = latinChars > 3;
    return {
      code: 'hi-IN',
      script: isCodeSwitched ? 'mixed' : 'devanagari',
      isCodeSwitched,
      confidence: isCodeSwitched ? 0.88 : 0.96,
    };
  }

  let hinglishHits = 0;
  for (const w of words) {
    if (HINGLISH_TOKENS.has(w)) hinglishHits++;
  }

  if (hinglishHits >= 2 || (words.length <= 4 && hinglishHits >= 1)) {
    return {
      code: 'hi-IN',
      script: 'latin',
      isCodeSwitched: true,
      confidence: Math.min(0.92, 0.55 + hinglishHits * 0.12),
    };
  }

  return {
    code:
      preferred === 'en-GB'
        ? 'en-GB'
        : preferred === 'en-IN'
          ? 'en-IN'
          : preferred === 'ur-PK' || preferred === 'as-IN'
            ? preferred
            : 'en-GB',
    script: 'latin',
    isCodeSwitched: false,
    confidence: 0.82,
  };
}

export interface MinimalVoiceInfo {
  voiceURI: string;
  name: string;
  lang: string;
  default?: boolean;
}

const PREFERRED_MALE_HINTS = [
  'daniel',
  'google uk english male',
  'microsoft george',
  'microsoft ryan',
  'microsoft libby',
  'arthur',
  'oliver',
  'brian',
  'rishi',
  'microsoft ravi',
  'microsoft prabhat',
  'google हिन्दी',
  'microsoft madhur',
  'hemant',
  'male',
];

const AVOID_FEMALE_HINTS = [
  'samantha', 'victoria', 'serena', 'karen', 'moira', 'tessa',
  'female', 'zira', 'hazel', 'sonia', 'kalpana', 'swara', 'neerja',
  'heera', 'veena', 'lekha',
];

/**
 * Deterministically picks ONE consistent voice matching JARVIS's calm, mature
 * British/Indian English or Hindi persona, respecting an explicit user choice.
 */
export function selectBestVoice(
  voices: MinimalVoiceInfo[],
  targetLang: VoiceLanguage,
  selectedVoiceUri?: string,
): MinimalVoiceInfo | null {
  if (!voices.length) return null;

  if (selectedVoiceUri) {
    const exact = voices.find((v) => v.voiceURI === selectedVoiceUri);
    if (exact) return exact;
  }

  const desiredLang = (targetLang === 'auto' ? 'en-GB' : targetLang).toLowerCase();

  let bestVoice: MinimalVoiceInfo | null = null;
  let bestScore = -999;

  for (const voice of voices) {
    const name = voice.name.toLowerCase();
    const lang = voice.lang.toLowerCase();
    let score = 0;

    if (lang === desiredLang) score += 50;
    else if (desiredLang.startsWith('hi') && lang.startsWith('hi')) score += 45;
    else if (desiredLang === 'en-gb' && lang === 'en-in') score += 30;
    else if (desiredLang === 'en-in' && lang === 'en-gb') score += 28;
    else if (desiredLang.startsWith('en') && lang.startsWith('en')) score += 18;
    else score -= 30;

    for (let i = 0; i < PREFERRED_MALE_HINTS.length; i++) {
      if (name.includes(PREFERRED_MALE_HINTS[i])) {
        score += 36 - i;
        break;
      }
    }

    for (const bad of AVOID_FEMALE_HINTS) {
      if (name.includes(bad)) {
        score -= 22;
        break;
      }
    }

    if (voice.default) score += 2;

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice ?? voices[0];
}

/** Computes raw RMS amplitude [0..1] from time-domain PCM samples centered around 0. */
export function computeAudioRms(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.min(1, Math.sqrt(sumSq / samples.length));
}

/** Maps raw microphone RMS to a responsive, visually smooth sphere audioLevel [0..1]. */
export function computeNormalizedAudioLevel(rms: number, sensitivity = 0.65): number {
  const clampedSens = Math.min(1, Math.max(0.2, sensitivity));
  const noiseFloor = 0.012 + (1 - clampedSens) * 0.025;
  if (rms <= noiseFloor) return 0;
  const gain = 2.4 + clampedSens * 3.8;
  return Math.min(1, Math.pow((rms - noiseFloor) * gain, 0.78));
}

export interface VadConfig {
  sensitivity: number; // 0.2 to 1.0
  minSpeechMs: number;
  endSilenceMs: number;
  bargeInHoldMs: number;
}

export type VadEvent = 'none' | 'speech-start' | 'speech-end' | 'barge-in';

/**
 * Pure RMS-based Voice Activity Detector with configurable hangover for natural
 * pauses, end-of-turn detection, and barge-in interruption while JARVIS is speaking.
 */
export class VadDetector {
  private speaking = false;
  private speechAccumMs = 0;
  private silenceAccumMs = 0;
  private bargeInAccumMs = 0;
  private lastTimestampMs: number | null = null;
  private config: VadConfig;

  constructor(config?: Partial<VadConfig>) {
    this.config = {
      sensitivity: config?.sensitivity ?? 0.65,
      minSpeechMs: config?.minSpeechMs ?? 90,
      endSilenceMs: config?.endSilenceMs ?? 520,
      bargeInHoldMs: config?.bargeInHoldMs ?? 180,
    };
  }

  updateConfig(patch: Partial<VadConfig>) {
    this.config = { ...this.config, ...patch };
  }

  reset() {
    this.speaking = false;
    this.speechAccumMs = 0;
    this.silenceAccumMs = 0;
    this.bargeInAccumMs = 0;
    this.lastTimestampMs = null;
  }

  get isUserSpeaking(): boolean {
    return this.speaking;
  }

  getThreshold(): number {
    // Higher sensitivity => lower RMS threshold
    const sens = Math.min(1, Math.max(0.2, this.config.sensitivity));
    return Number((0.068 - sens * 0.044).toFixed(4));
  }

  process(rms: number, nowMs: number, options?: { assistantSpeaking?: boolean }): VadEvent {
    const dt =
      this.lastTimestampMs === null
        ? 40
        : Math.max(0, Math.min(250, nowMs - this.lastTimestampMs));
    this.lastTimestampMs = nowMs;

    const threshold = this.getThreshold();
    const active = rms >= (options?.assistantSpeaking ? threshold * 1.45 : threshold);

    if (options?.assistantSpeaking) {
      if (active) {
        this.bargeInAccumMs += dt;
        if (this.bargeInAccumMs >= this.config.bargeInHoldMs) {
          this.bargeInAccumMs = 0;
          this.speaking = true;
          this.silenceAccumMs = 0;
          return 'barge-in';
        }
      } else {
        this.bargeInAccumMs = Math.max(0, this.bargeInAccumMs - dt * 1.2);
      }
      return 'none';
    }

    this.bargeInAccumMs = 0;

    if (active) {
      this.silenceAccumMs = 0;
      this.speechAccumMs += dt;
      if (!this.speaking && this.speechAccumMs >= this.config.minSpeechMs) {
        this.speaking = true;
        return 'speech-start';
      }
      return 'none';
    }

    this.speechAccumMs = 0;
    if (this.speaking) {
      this.silenceAccumMs += dt;
      if (this.silenceAccumMs >= this.config.endSilenceMs) {
        this.speaking = false;
        this.silenceAccumMs = 0;
        return 'speech-end';
      }
    }

    return 'none';
  }
}

export function getNextBargeInState(
  currentState: SphereState,
  interruptionEnabled: boolean,
): { shouldInterrupt: boolean; nextState: SphereState } {
  if (!interruptionEnabled || currentState !== 'speaking') {
    return { shouldInterrupt: false, nextState: currentState };
  }
  return { shouldInterrupt: true, nextState: 'interrupted' };
}

export function isTimeoutExpired(
  lastActivityMs: number,
  nowMs: number,
  timeoutSec: number,
): boolean {
  const safeTimeoutMs = Math.max(5, timeoutSec) * 1000;
  return nowMs - lastActivityMs >= safeTimeoutMs;
}

export function buildVoiceSystemGuidance(params: {
  preferredLanguage: VoiceLanguage;
  autoLanguageDetection: boolean;
  voiceDeliveryStyle: string;
}): string {
  const langLine = params.autoLanguageDetection
    ? 'Detect the user’s spoken language automatically. Respond naturally in English if addressed in English, natural conversational Hindi (Devanagari or clear spoken Hindi) if addressed in Hindi, and handle Hindi-English code-switching naturally.'
    : params.preferredLanguage === 'hi-IN'
      ? 'Prefer natural spoken Hindi with clear English technical terms when helpful.'
      : params.preferredLanguage === 'en-IN'
        ? 'Respond in crisp, clear Indian English.'
        : 'Respond in composed British-influenced English.';

  return [
    'Voice Identity & Delivery: You have one consistent deep, mature, composed male voice identity with a subtle British-influenced English cadence and clear Indian English / natural Hindi pronunciation.',
    'Do not claim to have human feelings or switch personas. Keep spoken answers natural, concise, and conversational—avoid markdown bullets, symbols, or robotic confirmations.',
    'When woken solely by the name "Vision", reply briefly with "Yes?" and wait for the user’s request.',
    langLine,
    `Current vocal delivery nuance: ${params.voiceDeliveryStyle}`,
  ].join(' ');
}

export function classifyVoiceError(error: unknown): {
  code: string;
  message: string;
  recoverable: boolean;
} {
  const rawName =
    error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  const rawMessage =
    error instanceof Error
      ? error.message
      : error && typeof error === 'object' && 'message' in error
        ? String(error.message)
        : String(error ?? '');
  const lower = `${rawName} ${rawMessage}`.toLowerCase();

  if (rawName === 'NotAllowedError' || lower.includes('permission denied')) {
    return {
      code: 'MIC_PERMISSION_DENIED',
      message:
        'Microphone permission was denied. Enable microphone access in your browser site settings and Windows Settings → Privacy & security → Microphone to use voice or wake-word standby.',
      recoverable: false,
    };
  }
  if (rawName === 'NotFoundError' || lower.includes('no microphone') || lower.includes('requested device not found')) {
    return {
      code: 'MIC_NOT_FOUND',
      message: 'No microphone was detected on this device. Connect a microphone or use text chat.',
      recoverable: false,
    };
  }
  if (rawName === 'NotReadableError' || lower.includes('could not start audio source')) {
    return {
      code: 'MIC_BUSY',
      message: 'Your microphone is currently in use by another application.',
      recoverable: true,
    };
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return {
      code: 'RATE_LIMITED',
      message: 'Voice or AI provider rate limit reached. Falling back or retry shortly.',
      recoverable: true,
    };
  }
  if (lower.includes('offline') || lower.includes('failed to fetch') || lower.includes('network')) {
    return {
      code: 'NETWORK_ERROR',
      message: 'Network connection lost. Voice will resume safely when you reconnect.',
      recoverable: true,
    };
  }

  return {
    code: 'VOICE_ERROR',
    message: rawMessage || 'Voice connection encountered an unexpected issue.',
    recoverable: true,
  };
}

/** Downsamples Float32 PCM audio to 16kHz for compatible audio pipelines. */
export function downsampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000,
): Float32Array {
  if (inputSampleRate === targetSampleRate || input.length === 0) {
    return input;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    result[i] = count > 0 ? sum / count : input[start] ?? 0;
  }
  return result;
}

/** Encodes Float32 PCM [-1..1] to little-endian Int16 PCM base64 string. */
export function float32ToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

/** Decodes little-endian Int16 PCM base64 string into Float32 [-1..1] samples. */
export function pcm16Base64ToFloat32(base64: string): Float32Array {
  if (!base64) return new Float32Array(0);
  let bytes: Uint8Array;
  if (typeof atob === 'function') {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  }

  const sampleCount = Math.floor(bytes.length / 2);
  const result = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    result[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return result;
}
