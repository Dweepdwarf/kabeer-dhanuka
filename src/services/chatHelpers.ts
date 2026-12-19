import type { EmotionKey } from '../types/jarvis.ts';

export const ALLOWED_EMOTIONS: readonly EmotionKey[] = [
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
] as const;

const ALLOWED_EMOTION_SET = new Set<string>(ALLOWED_EMOTIONS);

export const MAX_PROMPT_LENGTH = 4000;
export const MAX_HISTORY_MESSAGES = 24;
export const MAX_HISTORY_ITEM_LENGTH = 4000;

export interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface ParsedChatRequest {
  prompt: string;
  conversationId: string;
  history: ChatHistoryItem[];
  currentEmotion: EmotionKey;
  viaVoice?: boolean;
  stream?: boolean;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function isEmotionKey(value: unknown): value is EmotionKey {
  return typeof value === 'string' && ALLOWED_EMOTION_SET.has(value);
}

export function normalizeEmotion(value: unknown, fallback: EmotionKey = 'neutral'): EmotionKey {
  if (typeof value === 'string') {
    const cleaned = value.trim().toLowerCase();
    if (ALLOWED_EMOTION_SET.has(cleaned)) {
      return cleaned as EmotionKey;
    }
  }
  return fallback;
}

export function validateChatRequest(body: unknown): ValidationResult<ParsedChatRequest> {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Invalid request body. Expected JSON object.' };
  }

  const record = body as Record<string, unknown>;
  if (typeof record.prompt !== 'string') {
    return { ok: false, error: 'A text prompt is required.' };
  }

  const prompt = record.prompt.trim();
  if (!prompt) {
    return { ok: false, error: 'Please enter a message before sending.' };
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return {
      ok: false,
      error: `Message is too long. Please keep prompts under ${MAX_PROMPT_LENGTH} characters.`,
    };
  }

  const conversationId =
    typeof record.conversationId === 'string' && record.conversationId.trim()
      ? record.conversationId.trim().slice(0, 128)
      : 'default';

  const history: ChatHistoryItem[] = [];
  if (record.history !== undefined) {
    if (!Array.isArray(record.history)) {
      return { ok: false, error: 'Conversation history must be an array.' };
    }
    const recent = record.history.slice(-MAX_HISTORY_MESSAGES);
    for (const item of recent) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (entry.role !== 'user' && entry.role !== 'assistant') continue;
      if (typeof entry.content !== 'string') continue;
      const content = entry.content.trim().slice(0, MAX_HISTORY_ITEM_LENGTH);
      if (!content) continue;
      history.push({ role: entry.role, content });
    }
  }

  const currentEmotion = normalizeEmotion(record.currentEmotion, 'neutral');
  const viaVoice = record.viaVoice === true;
  const stream = record.stream === true;

  return {
    ok: true,
    value: { prompt, conversationId, history, currentEmotion, viaVoice, stream },
  };
}

export interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Builds stateless multi-turn messages for OpenRouter's OpenAI-compatible chat API.
 * Drops a trailing duplicate user message if the caller already appended the prompt to history.
 */
export function buildOpenAIChatMessages(
  systemInstruction: string,
  prompt: string,
  history: ChatHistoryItem[],
): OpenAIChatMessage[] {
  const cleanPrompt = prompt.trim();
  const trimmedHistory = history.filter((m) => m.content.trim().length > 0);

  if (
    trimmedHistory.length > 0 &&
    trimmedHistory[trimmedHistory.length - 1].role === 'user' &&
    trimmedHistory[trimmedHistory.length - 1].content.trim() === cleanPrompt
  ) {
    trimmedHistory.pop();
  }

  const messages: OpenAIChatMessage[] = [];
  if (systemInstruction.trim()) {
    messages.push({ role: 'system', content: systemInstruction.trim() });
  }
  for (const item of trimmedHistory) {
    messages.push({
      role: item.role,
      content: item.content.trim(),
    });
  }
  messages.push({ role: 'user', content: cleanPrompt });
  return messages;
}

export interface ParsedModelOutput {
  text: string;
  suggestedEmotion: EmotionKey;
  userEmotion: EmotionKey;
  userSecondaryEmotions: EmotionKey[];
  confidence: number;
  reason?: string;
}

export function parseStructuredModelOutput(rawText: string | undefined): ParsedModelOutput {
  const stripped = (rawText ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
  const trimmed = stripped;
  if (!trimmed) {
    return {
      text: '',
      suggestedEmotion: 'neutral',
      userEmotion: 'neutral',
      userSecondaryEmotions: [],
      confidence: 0,
    };
  }

  // Handle fenced JSON blocks just in case the model wraps JSON in markdown
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (unfenced.startsWith('{') && unfenced.endsWith('}')) {
    try {
      const parsed = JSON.parse(unfenced) as Record<string, unknown>;
      const replyText =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : typeof parsed.text === 'string' && parsed.text.trim()
            ? parsed.text.trim()
            : '';

      if (replyText) {
        const jarvisEmotion = normalizeEmotion(
          parsed.jarvisEmotion ?? parsed.emotion ?? parsed.suggestedEmotion,
          'neutral',
        );
        const userEmotion = normalizeEmotion(
          parsed.userEmotion ?? parsed.emotion ?? jarvisEmotion,
          'neutral',
        );

        const rawSecondary = Array.isArray(parsed.secondaryEmotions)
          ? parsed.secondaryEmotions
          : [];
        const userSecondaryEmotions = Array.from(
          new Set(
            rawSecondary
              .map((item) => normalizeEmotion(item, 'neutral'))
              .filter((emo) => emo !== userEmotion && emo !== 'neutral'),
          ),
        ).slice(0, 3);

        const rawConfidence =
          typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
            ? Math.max(0, Math.min(1, parsed.confidence))
            : parsed.jarvisEmotion !== undefined || parsed.userEmotion !== undefined
              ? 0.65
              : 0.7;

        const reason =
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim().slice(0, 240)
            : undefined;

        return {
          text: replyText,
          suggestedEmotion: jarvisEmotion,
          userEmotion,
          userSecondaryEmotions,
          confidence: rawConfidence,
          reason,
        };
      }
    } catch {
      // Fall back to returning plain text below
    }
  }

  return {
    text: trimmed,
    suggestedEmotion: 'neutral',
    userEmotion: 'neutral',
    userSecondaryEmotions: [],
    confidence: 0,
  };
}

export interface ClassifiedApiError {
  status: number;
  code:
    | 'MISSING_API_KEY'
    | 'INVALID_API_KEY'
    | 'RATE_LIMITED'
    | 'MODEL_NOT_FOUND'
    | 'INVALID_REQUEST'
    | 'EMPTY_RESPONSE'
    | 'REFUSAL'
    | 'UPSTREAM_ERROR';
  message: string;
  retryable: boolean;
}

export function classifyOpenRouterError(
  statusHint?: number,
  rawMessage = '',
): ClassifiedApiError {
  const upper = rawMessage.toUpperCase();

  if (
    statusHint === 401 ||
    statusHint === 403 ||
    upper.includes('NO AUTH CREDENTIALS') ||
    upper.includes('INVALID API KEY') ||
    upper.includes('USER NOT FOUND')
  ) {
    return {
      status: statusHint === 403 ? 403 : 401,
      code: 'INVALID_API_KEY',
      message:
        'OpenRouter rejected the API key. Please verify your key in Settings → AI Connections.',
      retryable: false,
    };
  }

  if (statusHint === 402 || upper.includes('INSUFFICIENT CREDITS')) {
    return {
      status: 402,
      code: 'RATE_LIMITED',
      message:
        'OpenRouter credits are exhausted. Add credits on OpenRouter or switch to Free-Only mode.',
      retryable: false,
    };
  }

  if (statusHint === 429 || upper.includes('RATE LIMIT')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message:
        'OpenRouter rate limit reached. Wait a moment or let JARVIS fail over to another free model.',
      retryable: true,
    };
  }

  if (upper.includes('REFUSAL') || upper.includes('DECLINED TO RESPOND')) {
    return {
      status: 422,
      code: 'REFUSAL',
      message: rawMessage || 'The model declined to fulfill this request.',
      retryable: false,
    };
  }

  if (statusHint === 404 || upper.includes('NO ENDPOINTS FOUND') || upper.includes('NOT FOUND')) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message:
        'The selected OpenRouter model is unavailable. Run Reconfigure AI System in Settings.',
      retryable: false,
    };
  }

  if (
    upper.includes('CONTEXT_LENGTH') ||
    upper.includes('CONTEXT LENGTH') ||
    upper.includes('MAXIMUM CONTEXT') ||
    upper.includes('TOO MANY TOKENS')
  ) {
    return {
      status: 400,
      code: 'INVALID_REQUEST',
      message: 'This conversation exceeded the model context limit. Start a new thread or shorten your prompt.',
      retryable: false,
    };
  }

  if (statusHint === 400 || upper.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      code: 'INVALID_REQUEST',
      message: 'OpenRouter could not process this request. Please rephrase and try again.',
      retryable: false,
    };
  }

  if (
    statusHint === 408 ||
    statusHint === 500 ||
    statusHint === 502 ||
    statusHint === 503 ||
    statusHint === 504 ||
    upper.includes('TIMEOUT') ||
    upper.includes('ABORT') ||
    upper.includes('FETCH FAILED') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT')
  ) {
    return {
      status: statusHint === 408 ? 408 : 502,
      code: 'UPSTREAM_ERROR',
      message: 'Unable to reach OpenRouter right now. Please try again in a moment.',
      retryable: true,
    };
  }

  return {
    status: 502,
    code: 'UPSTREAM_ERROR',
    message: 'Something went wrong while generating a response from OpenRouter. Please try again.',
    retryable: false,
  };
}
