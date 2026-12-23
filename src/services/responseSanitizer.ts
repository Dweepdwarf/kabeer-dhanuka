/**
 * VISION — Unified Response Sanitizer, Streaming Reply Filter, Speech Cleaner,
 * Internal Emotion Separator, and Visual Query Classifier.
 *
 * Guarantees that internal structured metadata (JSON envelopes, emotion scores,
 * routing fields, confidence, debug reasons, or <think> tags) NEVER leak into
 * chat messages, conversation history, or ElevenLabs TTS output.
 */

import type { EmotionKey } from '../types/jarvis.ts';

export interface ExtractedEmotionMetadata {
  userEmotion?: EmotionKey;
  secondaryEmotions?: EmotionKey[];
  jarvisEmotion?: EmotionKey;
  confidence?: number;
  reason?: string;
}

export interface CleanReplyResult {
  reply: string;
  metadata?: ExtractedEmotionMetadata;
  wasStructured: boolean;
  malformed: boolean;
}

export interface LocalEmotionSignal {
  userEmotion: EmotionKey;
  secondaryEmotions: EmotionKey[];
  jarvisEmotion: EmotionKey;
  sphereExpression: EmotionKey;
  confidence: number;
  reason: string;
}

const VALID_EMOTIONS = new Set<string>([
  'neutral',
  'happiness',
  'sadness',
  'anger',
  'fear',
  'disgust',
  'surprise',
  'curiosity',
  'excitement',
  'amusement',
  'empathy',
  'confidence',
  'calmness',
  'confusion',
  'frustration',
  'focus',
  'determination',
  'thinking',
  'concern',
  'sleepiness',
  'pride',
  'playfulness',
  'analytical',
]);

const INTERNAL_JSON_KEY_REGEX =
  /"(?:reply|userEmotion|secondaryEmotions|jarvisEmotion|suggestedEmotion|confidence|reason|routingReason|brainId|modelId|tool_calls)"\s*:/i;

const REPLY_FIELD_REGEX = /"(?:reply|text|response|answer)"\s*:\s*"/i;

const NATURAL_FALLBACK_REPLY =
  "I didn't catch that cleanly—could you say it once more?";

function toEmotionKey(raw: unknown, fallback: EmotionKey = 'neutral'): EmotionKey {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().toLowerCase();
  return VALID_EMOTIONS.has(cleaned) ? (cleaned as EmotionKey) : fallback;
}

export function stripThinkTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '');
}

/**
 * Strips robotic AI-slop filler openers & trailing boilerplate from natural prose
 * while leaving code blocks, quotes, and authentic conversational phrasing untouched.
 */
const ROBOTIC_OPENER_REGEX =
  /^(?:(?:certainly|of course|absolutely|sure thing|great question|excellent question|good question|that's a great question|i'd be happy to help(?: you(?: with that)?)?|i would be happy to help(?: you(?: with that)?)?|i'm happy to help(?: with that)?|happy to help|as an ai(?: language model)?,?\s*(?:i\s+(?:can't|cannot|don't)\s+[^.!?\n]+[.!?])?)[!.,:—-]*\s+)+/i;

const ROBOTIC_CLOSER_REGEX =
  /\n+(?:let me know if (?:you (?:have any (?:other |more )?questions|need anything else|want me to [^.!?\n]+))|i hope this helps|feel free to ask if [^.!?\n]+)[!.]?\s*$/i;

export function stripAiFillerSlop(raw: string): string {
  if (!raw || raw.startsWith('```') || raw.startsWith('{')) return raw;
  let text = raw.replace(ROBOTIC_OPENER_REGEX, '').trimStart();
  if (text.length > 60 && !text.trimEnd().endsWith('```')) {
    text = text.replace(ROBOTIC_CLOSER_REGEX, '');
  }
  if (text.length > 0 && raw.trimStart() !== text) {
    // Preserve clean capitalization when an opener was trimmed
    text = text[0].toUpperCase() + text.slice(1);
  }
  return text || raw;
}

function unescapeJsonStringFragment(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    if (i + 1 >= raw.length) break;
    const next = raw[i + 1];
    switch (next) {
      case '"':
        out += '"';
        i++;
        break;
      case '\\':
        out += '\\';
        i++;
        break;
      case '/':
        out += '/';
        i++;
        break;
      case 'n':
        out += '\n';
        i++;
        break;
      case 'r':
        out += '\r';
        i++;
        break;
      case 't':
        out += '\t';
        i++;
        break;
      case 'b':
        out += '\b';
        i++;
        break;
      case 'f':
        out += '\f';
        i++;
        break;
      case 'u': {
        const hex = raw.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 5;
        } else {
          // Partial unicode escape at end of truncated payload — stop cleanly
          return out;
        }
        break;
      }
      default:
        out += next;
        i++;
        break;
    }
  }
  return out;
}

/**
 * Extracts a string field value even when the surrounding JSON object is malformed or truncated.
 */
function extractJsonStringFieldLoose(source: string, keys: string[]): string | null {
  for (const key of keys) {
    const re = new RegExp(`"${key}"\\s*:\\s*"`, 'i');
    const match = re.exec(source);
    if (!match) continue;
    let i = match.index + match[0].length;
    let rawVal = '';
    let escaped = false;
    while (i < source.length) {
      const ch = source[i];
      if (escaped) {
        rawVal += ch;
        escaped = false;
        i++;
        continue;
      }
      if (ch === '\\') {
        rawVal += ch;
        escaped = true;
        i++;
        continue;
      }
      if (ch === '"') {
        // Check if this quote looks like the real closing quote vs an unescaped interior quote
        const rest = source.slice(i + 1).trimStart();
        if (
          rest.length === 0 ||
          rest.startsWith(',') ||
          rest.startsWith('}') ||
          rest.startsWith(']')
        ) {
          break;
        }
        // Check if next token is another known key
        if (/^,\s*"[a-zA-Z_]+"/.test(rest)) {
          break;
        }
        rawVal += ch;
        i++;
        continue;
      }
      rawVal += ch;
      i++;
    }
    const decoded = unescapeJsonStringFragment(rawVal).trim();
    if (decoded) return decoded;
  }
  return null;
}

function extractMetadataFromObject(obj: Record<string, unknown>): ExtractedEmotionMetadata | undefined {
  const hasAny =
    obj.userEmotion !== undefined ||
    obj.jarvisEmotion !== undefined ||
    obj.suggestedEmotion !== undefined ||
    obj.emotion !== undefined ||
    obj.secondaryEmotions !== undefined ||
    obj.confidence !== undefined ||
    obj.reason !== undefined;
  if (!hasAny) return undefined;

  const jarvisEmotion =
    obj.jarvisEmotion !== undefined || obj.suggestedEmotion !== undefined || obj.emotion !== undefined
      ? toEmotionKey(obj.jarvisEmotion ?? obj.suggestedEmotion ?? obj.emotion, 'neutral')
      : undefined;
  const userEmotion =
    obj.userEmotion !== undefined ? toEmotionKey(obj.userEmotion, 'neutral') : undefined;
  const secondaryEmotions = Array.isArray(obj.secondaryEmotions)
    ? Array.from(
        new Set(
          obj.secondaryEmotions
            .map((e) => toEmotionKey(e, 'neutral'))
            .filter((e) => e !== 'neutral' && e !== userEmotion),
        ),
      ).slice(0, 3)
    : undefined;
  const confidence =
    typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
      ? Math.max(0, Math.min(1, obj.confidence))
      : undefined;
  const reason =
    typeof obj.reason === 'string' && obj.reason.trim()
      ? obj.reason.trim().slice(0, 240)
      : undefined;

  return { userEmotion, secondaryEmotions, jarvisEmotion, confidence, reason };
}

function extractMetadataLoose(source: string): ExtractedEmotionMetadata | undefined {
  const userEmoStr = extractJsonStringFieldLoose(source, ['userEmotion']);
  const jarvisEmoStr = extractJsonStringFieldLoose(source, ['jarvisEmotion', 'suggestedEmotion', 'emotion']);
  const reasonStr = extractJsonStringFieldLoose(source, ['reason']);
  const confMatch = /"confidence"\s*:\s*([0-9]*\.?[0-9]+)/i.exec(source);
  if (!userEmoStr && !jarvisEmoStr && !reasonStr && !confMatch) return undefined;
  return {
    userEmotion: userEmoStr ? toEmotionKey(userEmoStr, 'neutral') : undefined,
    jarvisEmotion: jarvisEmoStr ? toEmotionKey(jarvisEmoStr, 'neutral') : undefined,
    confidence: confMatch ? Math.max(0, Math.min(1, Number(confMatch[1]))) : undefined,
    reason: reasonStr ? reasonStr.slice(0, 240) : undefined,
  };
}

function looksLikeInternalJsonEnvelope(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('{') && (INTERNAL_JSON_KEY_REGEX.test(trimmed) || REPLY_FIELD_REGEX.test(trimmed))) {
    return true;
  }
  if (/```(?:json)?[\s\S]*\{[\s\S]*\}/i.test(trimmed) && INTERNAL_JSON_KEY_REGEX.test(trimmed)) {
    return true;
  }
  if (INTERNAL_JSON_KEY_REGEX.test(trimmed) && /\{/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Strips any leaked internal JSON object wrapper and returns ONLY the user-facing
 * conversational reply plus separately parsed internal emotion metadata.
 */
export function extractCleanAssistantReply(raw: string | undefined | null): CleanReplyResult {
  const cleaned = stripThinkTags(raw ?? '').trim();
  if (!cleaned) {
    return { reply: '', wasStructured: false, malformed: false };
  }

  // Unwrap fenced JSON block if the entire reply is fenced
  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Case 1: Entire payload is a clean JSON object
  if (unfenced.startsWith('{') && unfenced.endsWith('}')) {
    try {
      const parsed = JSON.parse(unfenced) as Record<string, unknown>;
      const meta = extractMetadataFromObject(parsed);
      const replyVal =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : typeof parsed.text === 'string' && parsed.text.trim()
            ? parsed.text.trim()
            : typeof parsed.response === 'string' && parsed.response.trim()
              ? parsed.response.trim()
              : typeof parsed.answer === 'string' && parsed.answer.trim()
                ? parsed.answer.trim()
                : '';

      if (replyVal) {
        return { reply: replyVal, metadata: meta, wasStructured: true, malformed: false };
      }
      if (meta || INTERNAL_JSON_KEY_REGEX.test(unfenced)) {
        return { reply: NATURAL_FALLBACK_REPLY, metadata: meta, wasStructured: true, malformed: true };
      }
    } catch {
      // Fall through to loose/embedded extraction
    }
  }

  // Case 2: Embedded JSON envelope inside markdown fences or surrounded by prose
  const fencedMatch = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/i.exec(cleaned);
  if (fencedMatch && INTERNAL_JSON_KEY_REGEX.test(fencedMatch[1])) {
    try {
      const parsed = JSON.parse(fencedMatch[1]) as Record<string, unknown>;
      const meta = extractMetadataFromObject(parsed);
      const replyVal =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : typeof parsed.text === 'string' && parsed.text.trim()
            ? parsed.text.trim()
            : typeof parsed.response === 'string' && parsed.response.trim()
              ? parsed.response.trim()
              : '';
      if (replyVal) {
        return { reply: replyVal, metadata: meta, wasStructured: true, malformed: false };
      }
    } catch {
      const looseReply = extractJsonStringFieldLoose(fencedMatch[1], ['reply', 'text', 'response', 'answer']);
      const meta = extractMetadataLoose(fencedMatch[1]);
      if (looseReply) {
        return { reply: looseReply, metadata: meta, wasStructured: true, malformed: true };
      }
    }
  }

  // Case 3: Malformed / truncated / prose-prefixed JSON envelope containing internal keys
  if (looksLikeInternalJsonEnvelope(unfenced)) {
    const firstBrace = unfenced.indexOf('{');
    const jsonSlice = firstBrace >= 0 ? unfenced.slice(firstBrace) : unfenced;

    // Try parsing substring from first '{' to last '}' first
    const lastBrace = jsonSlice.lastIndexOf('}');
    if (lastBrace > 0) {
      const candidate = jsonSlice.slice(0, lastBrace + 1);
      try {
        const parsed = JSON.parse(candidate) as Record<string, unknown>;
        const meta = extractMetadataFromObject(parsed);
        const replyVal =
          typeof parsed.reply === 'string' && parsed.reply.trim()
            ? parsed.reply.trim()
            : typeof parsed.text === 'string' && parsed.text.trim()
              ? parsed.text.trim()
              : typeof parsed.response === 'string' && parsed.response.trim()
                ? parsed.response.trim()
                : typeof parsed.answer === 'string' && parsed.answer.trim()
                  ? parsed.answer.trim()
                  : '';
        if (replyVal) {
          return { reply: replyVal, metadata: meta, wasStructured: true, malformed: true };
        }
      } catch {
        // Fall through to loose extraction
      }
    }

    const looseReply = extractJsonStringFieldLoose(jsonSlice, ['reply', 'text', 'response', 'answer']);
    const meta = extractMetadataLoose(jsonSlice);
    if (looseReply) {
      return { reply: looseReply, metadata: meta, wasStructured: true, malformed: true };
    }

    // Strip the JSON envelope if there's clean prose before it, otherwise return natural fallback
    const leadingProse = firstBrace > 0 ? unfenced.slice(0, firstBrace).trim() : '';
    if (leadingProse && !leadingProse.startsWith('```') && leadingProse.length >= 6) {
      return { reply: leadingProse, metadata: meta, wasStructured: true, malformed: true };
    }
    return { reply: NATURAL_FALLBACK_REPLY, metadata: meta, wasStructured: true, malformed: true };
  }

  // Case 4: Plain natural conversational reply (trimmed of robotic AI-slop openers/closers)
  return { reply: stripAiFillerSlop(cleaned), wasStructured: false, malformed: false };
}

/**
 * Stateful streaming filter that forwards normal plain-text tokens immediately
 * with zero latency, while intercepting JSON-wrapped replies (e.g. `{"reply": "..."}`)
 * so ONLY the decoded reply characters ever stream to chat UI or ElevenLabs TTS.
 */
export interface StreamingReplyFilter {
  push: (chunk: string) => string;
  flush: () => string;
  isJsonMode: () => boolean;
}

export function createStreamingReplyFilter(): StreamingReplyFilter {
  let mode: 'undecided' | 'plain' | 'json' | 'done' = 'undecided';
  let buffer = '';
  let jsonCursor = 0;
  let inEscape = false;
  let unicodeBuf = '';
  let inUnicode = false;
  let inThink = false;
  let thinkCarry = '';

  const stripThinkChunk = (chunk: string): string => {
    let s = thinkCarry + chunk;
    thinkCarry = '';
    let out = '';
    while (s.length > 0) {
      if (inThink) {
        const closeIdx = s.indexOf('</think>');
        if (closeIdx === -1) {
          if (s.length > 10) thinkCarry = s.slice(-10);
          return out;
        }
        s = s.slice(closeIdx + 8);
        inThink = false;
      } else {
        const openIdx = s.indexOf('<think>');
        if (openIdx === -1) {
          const lt = s.lastIndexOf('<');
          if (lt !== -1 && '<think>'.startsWith(s.slice(lt))) {
            out += s.slice(0, lt);
            thinkCarry = s.slice(lt);
          } else {
            out += s;
          }
          return out;
        }
        out += s.slice(0, openIdx);
        s = s.slice(openIdx + 7);
        inThink = true;
      }
    }
    return out;
  };

  const drainJsonReply = (): string => {
    let emitted = '';
    while (jsonCursor < buffer.length && mode === 'json') {
      const ch = buffer[jsonCursor];
      if (inUnicode) {
        unicodeBuf += ch;
        jsonCursor++;
        if (unicodeBuf.length === 4) {
          if (/^[0-9a-fA-F]{4}$/.test(unicodeBuf)) {
            emitted += String.fromCharCode(parseInt(unicodeBuf, 16));
          }
          unicodeBuf = '';
          inUnicode = false;
        }
        continue;
      }
      if (inEscape) {
        inEscape = false;
        jsonCursor++;
        switch (ch) {
          case '"': emitted += '"'; break;
          case '\\': emitted += '\\'; break;
          case '/': emitted += '/'; break;
          case 'n': emitted += '\n'; break;
          case 'r': emitted += '\r'; break;
          case 't': emitted += '\t'; break;
          case 'b': emitted += '\b'; break;
          case 'f': emitted += '\f'; break;
          case 'u': inUnicode = true; unicodeBuf = ''; break;
          default: emitted += ch; break;
        }
        continue;
      }
      if (ch === '\\') {
        inEscape = true;
        jsonCursor++;
        continue;
      }
      if (ch === '"') {
        // Closing quote of the "reply" field — stop emitting so metadata never leaks
        mode = 'done';
        jsonCursor++;
        break;
      }
      emitted += ch;
      jsonCursor++;
    }
    return emitted;
  };

  const push = (rawChunk: string): string => {
    if (!rawChunk || mode === 'done') return '';
    const chunk = stripThinkChunk(rawChunk);
    if (!chunk) return '';

    if (mode === 'plain') {
      return chunk;
    }

    buffer += chunk;

    if (mode === 'undecided') {
      const trimmedStart = buffer.trimStart();
      if (!trimmedStart) return '';

      // If output starts with a JSON brace or fenced json block, switch to JSON reply extraction
      if (trimmedStart.startsWith('{')) {
        mode = 'json';
        const match = REPLY_FIELD_REGEX.exec(buffer);
        if (!match) return '';
        jsonCursor = match.index + match[0].length;
        return drainJsonReply();
      }
      if (trimmedStart.startsWith('```')) {
        // Wait until we see if it's ```json { ... } or a normal code block
        if (trimmedStart.length < 14) return '';
        if (/^```(?:json)?\s*\{/i.test(trimmedStart)) {
          mode = 'json';
          const match = REPLY_FIELD_REGEX.exec(buffer);
          if (!match) return '';
          jsonCursor = match.index + match[0].length;
          return drainJsonReply();
        }
        mode = 'plain';
        const out = buffer;
        buffer = '';
        return out;
      }

      // Normal conversational reply — stream immediately with zero added latency!
      mode = 'plain';
      const out = buffer;
      buffer = '';
      return out;
    }

    // Already in JSON mode: either still locating `"reply": "` or actively decoding it
    if (jsonCursor === 0) {
      const match = REPLY_FIELD_REGEX.exec(buffer);
      if (!match) return '';
      jsonCursor = match.index + match[0].length;
    }
    return drainJsonReply();
  };

  const flush = (): string => {
    let out = '';
    if (thinkCarry && !inThink) {
      out += push('');
      const rem = thinkCarry;
      thinkCarry = '';
      if (mode === 'plain') out += rem;
      else if (mode === 'undecided') {
        buffer += rem;
      }
    }
    if (mode === 'undecided' && buffer.trim()) {
      out += extractCleanAssistantReply(buffer).reply;
      buffer = '';
      mode = 'done';
    } else if (mode === 'json' && jsonCursor === 0 && buffer.trim()) {
      out += extractCleanAssistantReply(buffer).reply;
      buffer = '';
      mode = 'done';
    }
    return out;
  };

  return {
    push,
    flush,
    isJsonMode: () => mode === 'json' || mode === 'done',
  };
}

/**
 * Scrubs any previously leaked raw JSON from conversation history before sending
 * turns back to the model (prevents the model from imitating old JSON outputs).
 */
export function sanitizeConversationHistory(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return history
    .map((item) => {
      if (item.role === 'assistant') {
        const cleaned = extractCleanAssistantReply(item.content).reply.trim();
        return { role: item.role, content: cleaned };
      }
      return { role: item.role, content: item.content.trim() };
    })
    .filter((item) => item.content.length > 0);
}

/**
 * Ensures text sent to ElevenLabs TTS is clean, natural, speakable prose —
 * never JSON keys, emotion metadata, code fences, confidence numbers, or debug reasons.
 */
export function sanitizeForSpeech(raw: string | undefined | null): string {
  const clean = extractCleanAssistantReply(raw).reply;
  if (!clean) return '';
  return clean
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\b(?:userEmotion|secondaryEmotions|jarvisEmotion|suggestedEmotion|confidence|routingReason)\b\s*[:=]\s*[^\s,;}]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fast, zero-latency internal emotion analyzer used behind the scenes to drive
 * the 3D sphere expression and ElevenLabs vocal tone WITHOUT injecting JSON into chat.
 */
export function detectLocalEmotionSignal(
  userText: string,
  currentEmotion: EmotionKey = 'calmness',
): LocalEmotionSignal {
  const lower = (userText || '').toLowerCase().trim();
  if (!lower) {
    return {
      userEmotion: 'neutral',
      secondaryEmotions: [],
      jarvisEmotion: currentEmotion,
      sphereExpression: currentEmotion,
      confidence: 0.4,
      reason: 'Empty input; keeping current calm baseline.',
    };
  }

  // 1. Sarcasm masking frustration (must run before positive keywords)
  if (
    /\b(oh (great|fantastic|wonderful)|love it when|just great)\b.*\b(crash|bug|error|broken|fail|outage|again|down)\b/i.test(lower) ||
    /\b(frustrat|annoy|stuck|broken|not working|keeps failing|keeps crashing|hate this|ugh|damn|wtf|fed up|driving me crazy|sick of)\b/i.test(lower)
  ) {
    return {
      userEmotion: 'frustration',
      secondaryEmotions: /\b(angry|furious|hate|wtf)\b/i.test(lower) ? ['anger'] : ['determination'],
      jarvisEmotion: 'calmness',
      sphereExpression: 'calmness',
      confidence: 0.8,
      reason: 'Detected frustration or sarcasm around an issue; staying calm and practical.',
    };
  }

  // 2. Sadness / emotional heaviness (English + Hinglish cues)
  if (/\b(sad|depress|lonely|miss |heartbreak|crying|upset|hurt|down today|feel empty|lost someone|grief|hopeless|bura lag|dukhi|akela)\b/i.test(lower)) {
    return {
      userEmotion: 'sadness',
      secondaryEmotions: /\b(tired|exhausted|drained|heavy)\b/i.test(lower) ? ['concern'] : [],
      jarvisEmotion: 'empathy',
      sphereExpression: 'empathy',
      confidence: 0.84,
      reason: 'Detected distress or sadness cues; responding gently with empathy.',
    };
  }

  // 3. Fear / anxiety / overwhelm
  if (/\b(scared|afraid|anxious|anxiety|worried|nervous|panic|terrified|overwhelm|stressed|stressing|dread|tension|dar lag|pareshan)\b/i.test(lower)) {
    return {
      userEmotion: 'fear',
      secondaryEmotions: ['concern'],
      jarvisEmotion: 'concern',
      sphereExpression: 'concern',
      confidence: 0.8,
      reason: 'Detected worry, stress, or overwhelm; shifting to grounding reassurance.',
    };
  }

  // 4. Anger / injustice
  if (/\b(angry|furious|mad at|pissed|outraged|unfair|betrayed|infuriat|gussa)\b/i.test(lower)) {
    return {
      userEmotion: 'anger',
      secondaryEmotions: ['frustration'],
      jarvisEmotion: 'calmness',
      sphereExpression: 'calmness',
      confidence: 0.8,
      reason: 'Detected anger; responding with calm, non-defensive composure.',
    };
  }

  // 5. Disgust / ethical aversion
  if (/\b(disgust|gross|repuls|toxic|unethical|scammy|sickening|revolting)\b/i.test(lower)) {
    return {
      userEmotion: 'disgust',
      secondaryEmotions: ['analytical'],
      jarvisEmotion: 'calmness',
      sphereExpression: 'calmness',
      confidence: 0.72,
      reason: 'Detected strong aversion or ethical boundary.',
    };
  }

  // 6. Surprise
  if (/\b(whoa|wait what|no way|seriously\?|unbelievable|didn't expect|plot twist|shocked|mind blown|astonish)\b/i.test(lower)) {
    return {
      userEmotion: 'surprise',
      secondaryEmotions: ['curiosity'],
      jarvisEmotion: 'surprise',
      sphereExpression: 'surprise',
      confidence: 0.78,
      reason: 'Detected surprise or unexpected outcome.',
    };
  }

  // 7. Pride / milestone accomplishment
  if (/\b(proud of|we did it|i did it|shipped it|nailed it|aced|finally built|passed the|got the job|got accepted|pulled it off)\b/i.test(lower)) {
    return {
      userEmotion: 'pride',
      secondaryEmotions: ['happiness'],
      jarvisEmotion: 'pride',
      sphereExpression: 'pride',
      confidence: 0.82,
      reason: 'Detected meaningful accomplishment or milestone.',
    };
  }

  // 8. Excitement / momentum
  if (/\b(excited|can't wait|awesome|amazing|yay|woohoo|stoked|so pumped|finally worked|let's go|hyped|mazza|zabardast)\b/i.test(lower)) {
    return {
      userEmotion: 'excitement',
      secondaryEmotions: ['happiness'],
      jarvisEmotion: 'excitement',
      sphereExpression: 'excitement',
      confidence: 0.8,
      reason: 'Detected upbeat enthusiasm and momentum.',
    };
  }

  // 9. Happiness / gratitude / relief
  if (/\b(happy|glad|great day|feeling good|thank you|thanks|love this|appreciate|relieved|phew|khush|shukriya|dhanyavaad)\b/i.test(lower)) {
    return {
      userEmotion: 'happiness',
      secondaryEmotions: /\b(relieved|phew|calm)\b/i.test(lower) ? ['calmness'] : [],
      jarvisEmotion: 'happiness',
      sphereExpression: 'happiness',
      confidence: 0.74,
      reason: 'Detected positive sentiment, relief, or gratitude.',
    };
  }

  // 10. Confusion / ambiguity
  if (/\b(confused|don't understand|makes no sense|huh|lost me|what do you mean|unclear|samajh nahi)\b/i.test(lower)) {
    return {
      userEmotion: 'confusion',
      secondaryEmotions: ['curiosity'],
      jarvisEmotion: 'curiosity',
      sphereExpression: 'curiosity',
      confidence: 0.76,
      reason: 'Detected confusion; adopting patient, clarifying posture.',
    };
  }

  // 11. Amusement / playfulness
  if (/\b(haha|lol|lmao|rofl|funny|joke|kidding|pun intended|hehe)\b/i.test(lower)) {
    return {
      userEmotion: 'amusement',
      secondaryEmotions: ['playfulness'],
      jarvisEmotion: 'playfulness',
      sphereExpression: 'playfulness',
      confidence: 0.75,
      reason: 'Detected humor or lighthearted tone.',
    };
  }

  // 12. Fatigue / wind-down
  if (/\b(tired|sleepy|exhausted|drained|goodnight|good night|heading to bed|burnt? out|thak gaya|thak gayi|neend)\b/i.test(lower)) {
    return {
      userEmotion: 'sleepiness',
      secondaryEmotions: ['calmness'],
      jarvisEmotion: 'calmness',
      sphereExpression: 'sleepiness',
      confidence: 0.78,
      reason: 'Detected fatigue or wind-down cues.',
    };
  }

  // 13. Concern / risk check
  if (/\b(is this safe|risk|deadline|might break|worried about|what if it fails|backup|security)\b/i.test(lower)) {
    return {
      userEmotion: 'concern',
      secondaryEmotions: ['analytical'],
      jarvisEmotion: 'concern',
      sphereExpression: 'concern',
      confidence: 0.68,
      reason: 'Detected risk-awareness or cautious planning.',
    };
  }

  // 14. Determination / push through
  if (/\b(let's fix|won't give up|push through|lock in|focus mode|let's build|let's ship|make it work|get it done)\b/i.test(lower)) {
    return {
      userEmotion: 'determination',
      secondaryEmotions: ['focus'],
      jarvisEmotion: 'determination',
      sphereExpression: 'determination',
      confidence: 0.72,
      reason: 'Detected resolute, action-oriented intent.',
    };
  }

  // 15. Analytical / engineering / reasoning
  if (
    /\b(debug|algorithm|architecture|code|equation|compare|analyze|analyse|prove|benchmark|trade-?off|optimi[sz]e|refactor|typescript|python|sql|api|error|stack trace)\b/i.test(lower)
  ) {
    return {
      userEmotion: 'curiosity',
      secondaryEmotions: ['focus'],
      jarvisEmotion: 'analytical',
      sphereExpression: 'analytical',
      confidence: 0.72,
      reason: 'Analytical or technical problem-solving query.',
    };
  }

  // 16. Deep contemplation / open decision
  if (/\b(should i|what should|think through|decide|pros and cons|perspective|advice|meaning of|reflect)\b/i.test(lower)) {
    return {
      userEmotion: 'curiosity',
      secondaryEmotions: ['empathy'],
      jarvisEmotion: 'thinking',
      sphereExpression: 'thinking',
      confidence: 0.66,
      reason: 'Thoughtful decision or reflective question.',
    };
  }

  // 17. Direct focus commands / short task execution
  if (/\b(quick|briefly|tldr|tl;dr|just give me|step by step|summarize|summarise|fix this|rewrite)\b/i.test(lower)) {
    return {
      userEmotion: 'neutral',
      secondaryEmotions: ['analytical'],
      jarvisEmotion: 'focus',
      sphereExpression: 'focus',
      confidence: 0.64,
      reason: 'Concise task-focused request.',
    };
  }

  // 18. Questions → Curious
  if (lower.endsWith('?') || /^(what|why|how|when|where|who|which|can|could|would|do|does|is|are)\b/i.test(lower)) {
    return {
      userEmotion: 'curiosity',
      secondaryEmotions: [],
      jarvisEmotion: 'curiosity',
      sphereExpression: 'curiosity',
      confidence: 0.6,
      reason: 'Question detected; attentive curiosity.',
    };
  }

  return {
    userEmotion: 'neutral',
    secondaryEmotions: [],
    jarvisEmotion: 'calmness',
    sphereExpression: 'calmness',
    confidence: 0.5,
    reason: 'Neutral conversational turn.',
  };
}

/**
 * Detects explicit camera/visual queries that should inspect Live Vision status,
 * MediaPipe detections, and/or capture a frame for Nemotron 3.5 Super VL.
 */
export function isVisualQuery(text: string): boolean {
  const lower = (text || '').toLowerCase().trim();
  if (!lower) return false;
  return /\b(can you see|do you see|what am i holding|what(?:'s| is) in my hand|see my hand|my hand|how many fingers|fingers? am i|what(?:'s| is) in front of me|describe what you see|what do you see|am i smiling|my expression|my face|what is this object|what(?:'s| is) this\b|look at this|look at my|check my camera|from my camera|on (?:the )?(?:camera|webcam)|live vision|show(?:ing)? you|what am i wearing|read this text|scan this|what(?:'s| is) written here|in (?:this|the) (?:image|photo|picture|camera|frame|screenshot)|look at my screen|describe (?:this|the) scene)\b/i.test(
    lower,
  );
}

/**
 * Detects short follow-up questions that likely refer to the most recent visual
 * context (e.g. "What colour is it?", "Is it moving?", "How big is it?").
 */
export function isVisualFollowUp(text: string, hasRecentVisualContext: boolean): boolean {
  if (!hasRecentVisualContext) return false;
  const lower = (text || '').toLowerCase().trim();
  if (!lower || lower.length > 90) return false;
  return /\b(what colou?r is (?:it|that|this)|what shape is (?:it|that|this)|is it (?:moving|still|big|small|open|closed)|what else|read it|zoom in|closer look|can you tell what brand|what brand is (?:it|that)|where is it|on which side|is that (?:a|an|my)|what about now|now what|and now|check again|look again)\b/i.test(
    lower,
  );
}
