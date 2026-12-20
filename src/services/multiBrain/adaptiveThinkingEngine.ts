import type { ChatHistoryItem } from '../chatHelpers.ts';
import type {
  AdaptiveThinkingLevel,
  BrainId,
  LocalIntentCategory,
} from '../../types/multiBrain.ts';

export interface LocalIntentClassification {
  category: LocalIntentCategory;
  confidence: number;
  isFollowUp: boolean;
  wantsMemoryLookup: boolean;
  wantsCamera: boolean;
  wantsTool: boolean;
  wantsCode: boolean;
  wantsResearch: boolean;
  wantsCreative: boolean;
  wantsComputerOp: boolean;
  wantsDeepReasoning: boolean;
  wantsMultiAgent: boolean;
  isSimpleGreeting: boolean;
  isTimeOrDate: boolean;
  isSimpleMath: boolean;
  isIdentityQuestion: boolean;
  suggestedBrain: BrainId;
}

export interface AdaptiveThinkingDecision {
  level: AdaptiveThinkingLevel;
  label: 'INSTANT' | 'QUICK' | 'DEEP' | 'EXPERT';
  reason: string;
  intent: LocalIntentClassification;
  preferredBrain: BrainId;
  preferFastModel: boolean;
  preferIntellect4: boolean;
  allowMultiAgent: boolean;
  allowMemoryRetrieval: boolean;
  maxTokens: number;
  maxHistoryChars: number;
  maxHistoryTurns: number;
  reasoningEffort: 'none' | 'low' | 'medium' | 'high';
}

export interface SpeculativePreparation {
  intentCategory: LocalIntentCategory;
  likelyThinkingLevel: AdaptiveThinkingLevel;
  suggestedBrain: BrainId;
  likelyLocalTool: 'camera' | 'memory' | 'settings' | 'audio_control' | 'desktop' | null;
  shouldWarmMemoryCache: boolean;
  preparedAtMs: number;
}

export interface OptimizedContextResult {
  history: ChatHistoryItem[];
  summaryBlock: string;
  originalTurns: number;
  keptTurns: number;
  droppedTurns: number;
  summarized: boolean;
  estimatedCharsSaved: number;
}

const GREETING_RE =
  /^(?:hey|hi|hello|yo|good\s+(?:morning|afternoon|evening|night)|namaste|namaskar|salaam|sup|hiya)(?:\s+jarvis)?[\s!.?]*$/i;
const THANKS_ACK_RE =
  /^(?:thanks?|thank\s+you(?:\s+(?:so\s+much|jarvis))?|got\s+it|awesome|great|cool|nice|ok(?:ay)?|shukriya|dhanyavaad)[\s!.?]*$/i;
const IDENTITY_RE =
  /^(?:who\s+are\s+you|what\s+(?:is\s+your\s+name|are\s+you)|tell\s+me\s+about\s+yourself|introduce\s+yourself)(?:\s+jarvis)?[\s?.!]*$/i;
const TIME_DATE_RE =
  /\b(?:what(?:'s|\s+is)\s+(?:the\s+)?(?:current\s+)?(?:time|date|day)|what\s+time\s+is\s+it|what\s+day\s+is\s+(?:it|today)|today'?s?\s+date|current\s+time|tell\s+me\s+the\s+(?:time|date))\b/i;
const FOLLOW_UP_RE =
  /^(?:and\b|also\b|what\s+about\b|how\s+about\b|why\b|explain\s+(?:that|more|further)|continue\b|go\s+on\b|elaborate\b|shorten\s+(?:it|that)|make\s+(?:it|that)|can\s+you\s+(?:repeat|clarify|expand)|tell\s+me\s+more\b)/i;
const MEMORY_RE =
  /\b(?:remember|recall|saved\s+(?:info|information|notes?|memories|memory)|my\s+memory|what\s+(?:do\s+)?you\s+(?:remember|know\s+about\s+me)|my\s+preference|my\s+project|continue\s+my|last\s+time\s+we|save\s+this|forget\s+that|note\s+this)\b/i;
const CAMERA_RE =
  /\b(?:camera|webcam|vision|what\s+(?:can|do)\s+you\s+see|in\s+front\s+of\s+(?:me|my\s+camera)|describe\s+(?:the\s+)?scene|look\s+at\s+(?:this|my)|read\s+(?:the\s+)?text|scan\s+(?:this|a)\s+qr|track\s+my\s+hand|ocr|recogni[sz]e\s+this)\b/i;
const COMPUTER_OP_RE =
  /\b(?:open\s+(?:chrome|notepad|vscode|vs\s+code|spotify|calculator|explorer|file\s+explorer|terminal|powershell)|launch\s+(?:app|chrome|vscode)|delete\s+file|move\s+file|rename\s+file|run\s+command|click\s+button|type\s+on\s+screen|shutdown|restart\s+pc)\b/i;
const CODE_RE =
  /\b(?:code|coding|bug|debug|typescript|javascript|python|rust|golang|java|c\+\+|react|next\.?js|sql|postgres|sqlite|drizzle|api\s+endpoint|function|refactor|compile|compiler|error|stack\s*trace|css|html|schema|unit\s*test|algorithm|regex|dockerfile)\b/i;
const RESEARCH_RE =
  /\b(?:research|literature\s+review|citations?|benchmark|deep\s+dive|compare\s+in\s+detail|market\s+analysis|technical\s+report|evidence|trade-?offs?\s+between)\b/i;
const CREATIVE_RE =
  /\b(?:write\s+(?:a|an)\s+(?:essay|story|poem|script|article|speech|email|report|blog)|draft\s+(?:a|an)|storyboard|shot\s+list|campaign|creative\s+brief|poster|logo|thumbnail|youtube\s+script|reel|compose)\b/i;
const AGENT_RE =
  /\b(?:multi[- ]agent|multi[- ]step|coordinate|build\s+(?:a|an|me\s+a)\s+(?:full|complete|entire|production)|architect|end[- ]to[- ]end|full\s+project|roadmap\s+and\s+code|research\s+and\s+(?:write|create|build)|plan\s+and\s+execute|large\s+document|analyze\s+this\s+entire)\b/i;
const DEEP_REASONING_RE =
  /\b(?:prove|derive|equation|theorem|paradox|system\s+design|architecture|compare\s+and\s+contrast|in\s+depth|detailed\s+analysis|step[- ]by[- ]step|multi[- ]step\s+plan|complex|academic|quantum|differential|calculus|economics|strategy|business\s+plan|financial\s+model)\b/i;
const COMMAND_VERB_RE =
  /^(?:open|close|start|stop|turn\s+on|turn\s+off|enable|disable|activate|deactivate|switch\s+to|go\s+to|show|mute|pause|cancel|abort|set)\b/i;

/**
 * Safe recursive-descent arithmetic evaluator (zero eval / Function usage).
 * Supports +, -, *, /, %, ^, parentheses, decimals, and "X% of Y".
 */
export function evaluateSafeArithmetic(raw: string): { expression: string; value: number } | null {
  const lower = raw.trim().toLowerCase().replace(/^jarvis[,:\s]+/, '');
  // Handle "15% of 200" or "what is 15 percent of 200"
  const pctMatch = lower.match(
    /^(?:what(?:'s|\s+is)\s+|calculate\s+|compute\s+)?(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:\.\d+)?)[?.!\s]*$/i,
  );
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    const base = Number(pctMatch[2]);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = (pct / 100) * base;
      return { expression: `${pct}% of ${base}`, value: Number(val.toPrecision(12)) };
    }
  }

  const exprMatch = lower.match(
    /^(?:what(?:'s|\s+is)\s+|calculate\s+|compute\s+|solve\s+)?([0-9+\-*/%^().\s]+)[?.!\s]*$/i,
  );
  if (!exprMatch) return null;

  const expr = exprMatch[1]
    .replace(/\s+/g, '')
    .replace(/[x×]/gi, '*')
    .replace(/÷/g, '/');

  // Must contain at least one digit and one operator, and stay short/simple
  if (expr.length < 3 || expr.length > 64 || !/\d/.test(expr) || !/[+\-*/%^]/.test(expr)) {
    return null;
  }
  if (!/^[0-9+\-*/%^().]+$/.test(expr)) return null;

  let pos = 0;
  const peek = () => expr[pos] ?? '';
  const consume = () => expr[pos++];

  const parseNumber = (): number => {
    let start = pos;
    if (peek() === '+' || peek() === '-') pos++;
    let hasDigit = false;
    while (/\d/.test(peek())) {
      hasDigit = true;
      pos++;
    }
    if (peek() === '.') {
      pos++;
      while (/\d/.test(peek())) {
        hasDigit = true;
        pos++;
      }
    }
    if (!hasDigit) throw new Error('Expected number');
    const n = Number(expr.slice(start, pos));
    if (!Number.isFinite(n)) throw new Error('Invalid number');
    return n;
  };

  const parsePrimary = (): number => {
    if (peek() === '(') {
      consume();
      const val = parseAddSub();
      if (consume() !== ')') throw new Error('Missing closing parenthesis');
      return val;
    }
    return parseNumber();
  };

  const parsePower = (): number => {
    let left = parsePrimary();
    if (peek() === '^') {
      consume();
      const right = parsePower();
      if (Math.abs(right) > 100) throw new Error('Exponent too large');
      left = Math.pow(left, right);
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero');
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  };

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  try {
    const result = parseAddSub();
    if (pos !== expr.length || !Number.isFinite(result)) return null;
    return { expression: expr, value: Number(result.toPrecision(12)) };
  } catch {
    return null;
  }
}

/**
 * Lightweight local intent router (< 1 ms, zero cloud calls).
 */
export function classifyLocalIntent(
  rawPrompt: string,
  options?: { hasImage?: boolean; hasVisualContext?: boolean; viaVoice?: boolean; historyLength?: number },
): LocalIntentClassification {
  const text = rawPrompt.trim();
  const lower = text.toLowerCase().replace(/^jarvis[,:\s]+/, '').trim();

  const isSimpleGreeting = GREETING_RE.test(lower) || THANKS_ACK_RE.test(lower);
  const isIdentityQuestion = IDENTITY_RE.test(lower);
  const isTimeOrDate = TIME_DATE_RE.test(lower) && lower.length < 80;
  const isSimpleMath = evaluateSafeArithmetic(lower) !== null;
  const isFollowUp =
    (options?.historyLength ?? 0) > 0 && (FOLLOW_UP_RE.test(lower) || lower.split(/\s+/).length <= 5 && /\b(it|that|this|those|them)\b/i.test(lower));
  const wantsMemoryLookup = MEMORY_RE.test(lower);
  const wantsCamera = Boolean(options?.hasImage) || Boolean(options?.hasVisualContext) || CAMERA_RE.test(lower);
  const wantsComputerOp = COMPUTER_OP_RE.test(lower);
  const wantsCode = CODE_RE.test(lower);
  const wantsResearch = RESEARCH_RE.test(lower);
  const wantsCreative = CREATIVE_RE.test(lower);
  const wantsMultiAgent = AGENT_RE.test(lower);
  const wantsDeepReasoning = DEEP_REASONING_RE.test(lower);
  const isCommand = COMMAND_VERB_RE.test(lower) && lower.length <= 90;
  const wantsTool = wantsCamera || wantsComputerOp || isCommand || wantsMemoryLookup;

  let category: LocalIntentCategory = 'conversation';
  let suggestedBrain: BrainId = 'fast';
  let confidence = 0.72;

  if (isTimeOrDate || isSimpleMath) {
    category = 'math_or_time';
    suggestedBrain = 'fast';
    confidence = 0.98;
  } else if (wantsCamera) {
    category = 'camera';
    suggestedBrain = 'vision';
    confidence = 0.94;
  } else if (wantsComputerOp) {
    category = 'computer';
    suggestedBrain = 'computer';
    confidence = 0.92;
  } else if (wantsMemoryLookup && !wantsCode) {
    category = 'memory';
    suggestedBrain = 'memory';
    confidence = 0.9;
  } else if (isCommand) {
    category = 'command';
    suggestedBrain = 'fast';
    confidence = 0.9;
  } else if (wantsMultiAgent) {
    category = 'agent';
    suggestedBrain = 'reasoning';
    confidence = 0.88;
  } else if (wantsCode) {
    category = 'question';
    suggestedBrain = 'coding';
    confidence = 0.88;
  } else if (wantsResearch) {
    category = 'research';
    suggestedBrain = 'research';
    confidence = 0.85;
  } else if (wantsCreative) {
    category = 'creative';
    suggestedBrain = 'writing';
    confidence = 0.84;
  } else if (isSimpleGreeting || isIdentityQuestion) {
    category = 'conversation';
    suggestedBrain = 'fast';
    confidence = 0.96;
  } else if (isFollowUp) {
    category = 'follow_up';
    suggestedBrain = wantsDeepReasoning ? 'reasoning' : 'fast';
    confidence = 0.78;
  } else if (/\?$|^(?:what|who|when|where|why|how|which|can|could|is|are|does|do)\b/i.test(lower)) {
    category = 'question';
    suggestedBrain = wantsDeepReasoning ? 'reasoning' : 'fast';
    confidence = 0.82;
  }

  return {
    category,
    confidence,
    isFollowUp,
    wantsMemoryLookup,
    wantsCamera,
    wantsTool,
    wantsCode,
    wantsResearch,
    wantsCreative,
    wantsComputerOp,
    wantsDeepReasoning,
    wantsMultiAgent,
    isSimpleGreeting,
    isTimeOrDate,
    isSimpleMath,
    isIdentityQuestion,
    suggestedBrain,
  };
}

/**
 * Deterministic LEVEL 0 instant local responder for greetings, time/date,
 * safe arithmetic, and basic identity questions (zero cloud latency).
 */
export function tryInstantLocalResponse(
  rawPrompt: string,
  now = new Date(),
): { reply: string; category: LocalIntentCategory; label: string } | null {
  const lower = rawPrompt.trim().toLowerCase().replace(/^jarvis[,:\s]+/, '').trim();
  if (!lower) return null;

  // 1. Safe arithmetic
  const math = evaluateSafeArithmetic(lower);
  if (math) {
    const formatted = Number.isInteger(math.value)
      ? math.value.toLocaleString('en-US')
      : String(math.value);
    return {
      reply: `${math.expression} = ${formatted}.`,
      category: 'math_or_time',
      label: 'instant_math',
    };
  }

  // 2. Time / Date / Day
  if (TIME_DATE_RE.test(lower) && lower.length < 80) {
    const timeStr = now.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    const dateStr = now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    if (/\btime\b/i.test(lower) && /\bdate\b/i.test(lower)) {
      return {
        reply: `It's ${timeStr} on ${dateStr}.`,
        category: 'math_or_time',
        label: 'instant_datetime',
      };
    }
    if (/\bdate\b|\bday\b/i.test(lower)) {
      return {
        reply: `Today is ${dateStr}.`,
        category: 'math_or_time',
        label: 'instant_date',
      };
    }
    return {
      reply: `It's currently ${timeStr}.`,
      category: 'math_or_time',
      label: 'instant_time',
    };
  }

  // 3. Greetings & thanks
  if (GREETING_RE.test(lower)) {
    if (/namaste|namaskar/i.test(lower)) {
      return {
        reply: 'Namaste! Ready when you are — how can I help?',
        category: 'conversation',
        label: 'instant_greeting',
      };
    }
    const hour = now.getHours();
    const salutation =
      /good\s+morning/i.test(lower)
        ? 'Good morning.'
        : /good\s+afternoon/i.test(lower)
          ? 'Good afternoon.'
          : /good\s+evening/i.test(lower)
            ? 'Good evening.'
            : /good\s+night/i.test(lower)
              ? 'Good night. Let me know if you need anything before you wrap up.'
              : hour < 12
                ? 'Good morning.'
                : hour < 18
                  ? 'Hello.'
                  : 'Good evening.';
    return {
      reply: `${salutation} I'm here and ready. What would you like to work on?`,
      category: 'conversation',
      label: 'instant_greeting',
    };
  }

  if (THANKS_ACK_RE.test(lower)) {
    if (/^thanks|^thank\s+you|shukriya|dhanyavaad/i.test(lower)) {
      return {
        reply: 'Anytime. Let me know what you need next.',
        category: 'conversation',
        label: 'instant_ack',
      };
    }
    return {
      reply: 'Standing by.',
      category: 'conversation',
      label: 'instant_ack',
    };
  }

  // 4. Identity
  if (IDENTITY_RE.test(lower)) {
    return {
      reply:
        "I'm JARVIS, your unified personal AI assistant for fast conversation, deep reasoning, coding, live vision, and memory.",
      category: 'conversation',
      label: 'instant_identity',
    };
  }

  return null;
}

/**
 * Adaptive Thinking Engine: automatically assigns LEVEL 0..3 based on real intent
 * so simple turns stay ultra-fast while complex problems engage INTELLECT-4.
 */
export function classifyThinkingLevel(
  rawPrompt: string,
  options?: {
    hasImage?: boolean;
    hasVisualContext?: boolean;
    viaVoice?: boolean;
    isStreaming?: boolean;
    historyLength?: number;
    explicitBrain?: BrainId;
    deterministicCommandMatched?: boolean;
  },
): AdaptiveThinkingDecision {
  const prompt = rawPrompt.trim();
  const intent = classifyLocalIntent(prompt, options);
  const wordCount = prompt.split(/\s+/).filter(Boolean).length;

  // Level 0: Instant deterministic local execution
  if (
    options?.deterministicCommandMatched ||
    (!options?.hasImage &&
      !options?.hasVisualContext &&
      (intent.isSimpleGreeting ||
        intent.isTimeOrDate ||
        intent.isSimpleMath ||
        intent.isIdentityQuestion))
  ) {
    return {
      level: 0,
      label: 'INSTANT',
      reason: 'Deterministic local execution — zero cloud inference required.',
      intent,
      preferredBrain: intent.suggestedBrain,
      preferFastModel: true,
      preferIntellect4: false,
      allowMultiAgent: false,
      allowMemoryRetrieval: false,
      maxTokens: 0,
      maxHistoryChars: 0,
      maxHistoryTurns: 0,
      reasoningEffort: 'none',
    };
  }

  // Count distinct complexity signals for L3 Expert vs L2 Deep
  const specialistCount = [
    intent.wantsCode,
    intent.wantsResearch,
    intent.wantsCreative,
    intent.wantsComputerOp,
    intent.wantsCamera,
  ].filter(Boolean).length;

  const isExpert =
    !options?.viaVoice &&
    (intent.wantsMultiAgent ||
      specialistCount >= 2 ||
      prompt.length >= 650 ||
      wordCount >= 110 ||
      (intent.wantsCode && (intent.wantsDeepReasoning || wordCount >= 35)) ||
      (intent.wantsResearch && wordCount >= 40));

  if (isExpert) {
    return {
      level: 3,
      label: 'EXPERT',
      reason: 'Complex multi-step or specialist task — using INTELLECT-4 with selective specialist routing.',
      intent,
      preferredBrain: options?.explicitBrain ?? intent.suggestedBrain,
      preferFastModel: false,
      preferIntellect4: !intent.wantsCode && !intent.wantsCamera,
      allowMultiAgent: specialistCount >= 2 || intent.wantsMultiAgent,
      allowMemoryRetrieval: true,
      maxTokens: options?.isStreaming ? 2048 : 2048,
      maxHistoryChars: 12_000,
      maxHistoryTurns: 14,
      reasoningEffort: 'high',
    };
  }

  const isDeep =
    intent.wantsDeepReasoning ||
    intent.wantsResearch ||
    intent.wantsCode ||
    intent.wantsComputerOp ||
    wordCount >= 38 ||
    prompt.length >= 240 ||
    options?.explicitBrain === 'reasoning' ||
    options?.explicitBrain === 'planning' ||
    options?.explicitBrain === 'business';

  if (isDeep) {
    return {
      level: 2,
      label: 'DEEP',
      reason: 'Analytical, coding, planning, or research request — routing through INTELLECT-4 / specialist brain.',
      intent,
      preferredBrain:
        options?.explicitBrain ??
        (intent.suggestedBrain === 'fast' ? 'reasoning' : intent.suggestedBrain),
      preferFastModel: false,
      preferIntellect4: !intent.wantsCode && !intent.wantsCamera,
      allowMultiAgent: false,
      allowMemoryRetrieval: true,
      maxTokens: options?.viaVoice ? (options?.isStreaming ? 550 : 750) : 1400,
      maxHistoryChars: options?.viaVoice ? 5_000 : 8_000,
      maxHistoryTurns: options?.viaVoice ? 8 : 10,
      reasoningEffort: options?.viaVoice ? 'low' : 'medium',
    };
  }

  // Level 1: Quick Thinking — fastest verified free model, compact prompt
  return {
    level: 1,
    label: 'QUICK',
    reason: 'Everyday question or quick turn — using fastest verified free model with compact context.',
    intent,
    preferredBrain: options?.explicitBrain ?? (options?.hasImage ? 'vision' : 'fast'),
    preferFastModel: !options?.hasImage,
    preferIntellect4: false,
    allowMultiAgent: false,
    allowMemoryRetrieval: intent.wantsMemoryLookup,
    maxTokens: options?.isStreaming ? (options?.viaVoice ? 260 : 420) : 550,
    maxHistoryChars: options?.viaVoice ? 2_400 : 3_600,
    maxHistoryTurns: options?.viaVoice ? 5 : 6,
    reasoningEffort: 'none',
  };
}

const ANCHOR_RE =
  /\b(?:remember|always|never|must|constraint|requirement|goal|project|my\s+name|call\s+me|prefer|important)\b/i;

/**
 * Intelligent Context Manager: deduplicates turns, keeps recent context verbatim,
 * preserves anchored user instructions, and summarizes dropped older turns concisely.
 */
export function optimizeConversationContext(
  rawHistory: ChatHistoryItem[] | undefined,
  options: {
    maxChars: number;
    maxTurns: number;
    isFollowUp?: boolean;
  },
): OptimizedContextResult {
  if (!Array.isArray(rawHistory) || rawHistory.length === 0 || options.maxChars <= 0 || options.maxTurns <= 0) {
    return {
      history: [],
      summaryBlock: '',
      originalTurns: Array.isArray(rawHistory) ? rawHistory.length : 0,
      keptTurns: 0,
      droppedTurns: Array.isArray(rawHistory) ? rawHistory.length : 0,
      summarized: false,
      estimatedCharsSaved: 0,
    };
  }

  const originalChars = rawHistory.reduce((acc, h) => acc + (h?.content?.length ?? 0), 0);

  // Deduplicate consecutive identical turns
  const deduped: ChatHistoryItem[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item.content !== 'string') continue;
    const clean = item.content.trim();
    if (!clean) continue;
    const prev = deduped[deduped.length - 1];
    if (prev && prev.role === item.role && prev.content === clean) continue;
    deduped.push({ role: item.role, content: clean });
  }

  const targetTurns = options.isFollowUp ? Math.max(options.maxTurns, 4) : options.maxTurns;
  const recentWindow = deduped.slice(-targetTurns);
  const olderWindow = deduped.slice(0, Math.max(0, deduped.length - recentWindow.length));

  // Keep recent turns from newest to oldest within char budget
  const kept: ChatHistoryItem[] = [];
  let usedChars = 0;
  for (let i = recentWindow.length - 1; i >= 0; i--) {
    const turn = recentWindow[i];
    const maxSingle = Math.min(1_400, Math.max(300, Math.floor(options.maxChars * 0.45)));
    const content =
      turn.content.length > maxSingle
        ? `${turn.content.slice(0, maxSingle - 20)}…`
        : turn.content;
    if (usedChars + content.length > options.maxChars && kept.length > 0) {
      olderWindow.push(turn);
      continue;
    }
    usedChars += content.length;
    kept.unshift({ role: turn.role, content });
  }

  // Summarize dropped older turns compactly, prioritizing anchored user instructions
  let summaryBlock = '';
  let summarized = false;
  if (olderWindow.length > 0) {
    const anchors = olderWindow
      .filter((t) => t.role === 'user' && ANCHOR_RE.test(t.content))
      .slice(-3)
      .map((t) => t.content.replace(/\s+/g, ' ').slice(0, 110));
    const tailTopic = olderWindow
      .filter((t) => t.role === 'user')
      .slice(-2)
      .map((t) => t.content.replace(/\s+/g, ' ').slice(0, 75));
    const parts: string[] = [];
    if (anchors.length > 0) {
      parts.push(`Key earlier instructions: ${anchors.join(' | ')}`);
    }
    if (tailTopic.length > 0) {
      const uniqueTopics = tailTopic.filter((t) => !anchors.some((a) => a.startsWith(t.slice(0, 30))));
      if (uniqueTopics.length > 0) {
        parts.push(`Earlier topics: ${uniqueTopics.join(' · ')}`);
      }
    }
    if (parts.length > 0) {
      summaryBlock = `Compressed earlier context (${olderWindow.length} older turns): ${parts.join(' ')}`.slice(0, 440);
      summarized = true;
    }
  }

  const keptChars = kept.reduce((acc, h) => acc + h.content.length, 0) + summaryBlock.length;
  return {
    history: kept,
    summaryBlock,
    originalTurns: rawHistory.length,
    keptTurns: kept.length,
    droppedTurns: Math.max(0, rawHistory.length - kept.length),
    summarized,
    estimatedCharsSaved: Math.max(0, originalChars - keptChars),
  };
}

/**
 * Safe speculative preparation while the user is speaking (interim transcript).
 * NEVER sends cloud requests and NEVER executes consequential actions.
 */
export function prepareSpeculativeRoute(interimTranscript: string): SpeculativePreparation {
  const decision = classifyThinkingLevel(interimTranscript, { viaVoice: true, isStreaming: true });
  let likelyLocalTool: SpeculativePreparation['likelyLocalTool'] = null;
  if (decision.intent.wantsCamera) likelyLocalTool = 'camera';
  else if (decision.intent.wantsMemoryLookup) likelyLocalTool = 'memory';
  else if (decision.intent.wantsComputerOp) likelyLocalTool = 'desktop';
  else if (/\bsettings|voice\s+studio|model\s+intelligence\b/i.test(interimTranscript)) likelyLocalTool = 'settings';
  else if (/\bstop\s+speaking|mute|be\s+quiet|silence\b/i.test(interimTranscript)) likelyLocalTool = 'audio_control';

  return {
    intentCategory: decision.intent.category,
    likelyThinkingLevel: decision.level,
    suggestedBrain: likelyLocalTool === 'camera' ? 'vision' : decision.preferredBrain,
    likelyLocalTool,
    shouldWarmMemoryCache: decision.allowMemoryRetrieval,
    preparedAtMs: Date.now(),
  };
}
