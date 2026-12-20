import {
  type Brain22Id,
  type BrainTaskType,
  getBrainById,
  getCandidateModelsForBrain,
  getVerifiedFreeModelSet,
} from './brains22.ts';

export type FastPathAction =
  | { type: 'time'; text: string }
  | { type: 'date'; text: string }
  | { type: 'sphere_color'; colors: string[]; label: string; isGradient: boolean; text: string }
  | { type: 'sphere_reset'; text: string }
  | { type: 'sphere_zoom'; direction: 'in' | 'out' | 'reset'; amount: number; text: string }
  | { type: 'sphere_state'; state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'offline' | 'error'; text: string }
  | { type: 'status'; text: string }
  | { type: 'help'; text: string };

export interface RouteDecision {
  task: BrainTaskType | string;
  brain: Brain22Id;
  confidence: number;
  fallback: Brain22Id;
  chain: Brain22Id[];
  privacy: 'public' | 'personal' | 'private';
  online_required: boolean;
  escalation: boolean;
  fastPath: boolean;
  routeMs: number;
  method: 'keyword_fast_path' | 'llm_router' | 'local_rules';
  action?: FastPathAction;
  modelCandidates?: string[];
}

// Standard CSS color names subset covering common user requests (case-insensitive)
const CSS_NAMED_COLORS: Record<string, string> = {
  crimson: '#DC143C',
  red: '#EF4444',
  scarlet: '#FF2400',
  ruby: '#E0115F',
  maroon: '#800000',
  coral: '#FF7F50',
  salmon: '#FA8072',
  rose: '#F43F5E',
  pink: '#EC4899',
  magenta: '#D946EF',
  fuchsia: '#FF00FF',
  violet: '#7C3AED',
  purple: '#9333EA',
  lavender: '#C4B5FD',
  indigo: '#4F46E5',
  blue: '#3B82F6',
  royalblue: '#4169E1',
  navy: '#1E3A8A',
  azure: '#007FFF',
  skyblue: '#38BDF8',
  cyan: '#06B6D4',
  aqua: '#00FFFF',
  turquoise: '#40E0D0',
  teal: '#14B8A6',
  emerald: '#10B981',
  green: '#22C55E',
  lime: '#84CC16',
  mint: '#34D399',
  gold: '#F59E0B',
  amber: '#F59E0B',
  yellow: '#EAB308',
  orange: '#F97316',
  white: '#F8FAFC',
  silver: '#CBD5E1',
  platinum: '#E2E8F0',
  gray: '#94A3B8',
  grey: '#94A3B8',
  obsidian: '#2E1065',
  black: '#1E1B2E',
  ice: '#E0F2FE',
  midnight: '#1E1B4B',
};

function rgbToHexSafe(r: number, g: number, b: number): string {
  const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const h = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

export function extractCssColors(input: string): Array<{ value: string; label: string }> {
  const found: Array<{ value: string; label: string; index: number }> = [];
  const lower = input.toLowerCase();

  // Hex codes
  const hexRe = /#([0-9a-f]{3}|[0-9a-f]{6})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = hexRe.exec(input)) !== null) {
    const raw = m[1];
    const norm =
      raw.length === 3
        ? `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase()
        : `#${raw.toUpperCase()}`;
    found.push({ value: norm, label: norm, index: m.index });
  }

  // rgb(...) codes
  const rgbRe = /rgb\s*\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/gi;
  while ((m = rgbRe.exec(input)) !== null) {
    const hex = rgbToHexSafe(Number(m[1]), Number(m[2]), Number(m[3]));
    found.push({ value: hex, label: `rgb(${m[1]},${m[2]},${m[3]})`, index: m.index });
  }

  // CSS named colors
  const sortedNames = Object.keys(CSS_NAMED_COLORS).sort((a, b) => b.length - a.length);
  for (const name of sortedNames) {
    const re = new RegExp(`\\b${name}\\b`, 'i');
    const hit = re.exec(lower);
    if (!hit) continue;
    const hex = CSS_NAMED_COLORS[name];
    if (!found.some((f) => f.value === hex)) {
      found.push({ value: hex, label: name, index: hit.index });
    }
  }

  found.sort((a, b) => a.index - b.index);
  return found.map(({ value, label }) => ({ value, label }));
}

export function matchKeywordFastPath(message: string): FastPathAction | null {
  const clean = message.trim();
  const lower = clean.toLowerCase();
  if (!clean) return null;

  // Time
  if (
    /^(what('?s| is) the )?(current )?time( now| please|\?)?$/i.test(clean) ||
    /^what time is it( now| please|\?)?$/i.test(clean) ||
    /^(tell me )?the time\??$/i.test(clean) ||
    /^time\??$/i.test(clean)
  ) {
    const now = new Date();
    const formatted = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    return { type: 'time', text: `It is ${formatted}.` };
  }

  // Date
  if (/^(what('?s| is) (the |today'?s )?)?date( today| please|\?)?$/i.test(clean) || /^what day is it\??$/i.test(clean)) {
    const now = new Date();
    const formatted = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    return { type: 'date', text: `Today is ${formatted}.` };
  }

  // Reset sphere
  if (/\b(reset|restore)\b.*\b(sphere|colou?r|palette|appearance|crimson|default)\b/i.test(lower) || lower === 'reset color' || lower === 'reset colour' || lower === 'reset sphere') {
    return { type: 'sphere_reset', text: 'Sphere appearance reset to default.' };
  }

  // Zoom sphere
  if (/\bzoom\s+in\b/i.test(lower) || lower === 'closer' || lower === 'come closer') {
    return { type: 'sphere_zoom', direction: 'in', amount: 0.22, text: 'Zooming in.' };
  }
  if (/\bzoom\s+out\b/i.test(lower) || lower === 'step back' || lower === 'further back') {
    return { type: 'sphere_zoom', direction: 'out', amount: 0.22, text: 'Zooming out.' };
  }
  if (/\breset\s+zoom\b/i.test(lower)) {
    return { type: 'sphere_zoom', direction: 'reset', amount: 0, text: 'Zoom reset.' };
  }

  // Sleep / wake / standby
  if (/^(go to sleep|sleep|standby|stand by|mute yourself)$/i.test(clean)) {
    return { type: 'sphere_state', state: 'offline', text: 'Standing by.' };
  }
  if (/^(wake up|wake|online|resume|jarvis wake)$/i.test(clean)) {
    return { type: 'sphere_state', state: 'idle', text: 'Online and ready.' };
  }

  // Sphere color command (single color, hex, rgb, or gradient)
  const hasColorIntent =
    /\b(colou?r|sphere|turn|change|make|set|paint|switch|tint|shift|gradient|glow)\b/i.test(lower) ||
    /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(clean) ||
    /^rgb\s*\(/i.test(clean);
  if (hasColorIntent) {
    const colors = extractCssColors(clean);
    if (colors.length > 0) {
      const isGradient = colors.length >= 2 || /\bgradient\b/i.test(lower);
      const label = colors.map((c) => c.label).join(' → ');
      return {
        type: 'sphere_color',
        colors: colors.map((c) => c.value),
        label,
        isGradient,
        text: isGradient
          ? `Shifting sphere gradient to ${label}.`
          : `Shifting sphere to ${label}.`,
      };
    }
  }

  // Status
  if (/^(status|system status|ping|are you online\??|health)$/i.test(clean)) {
    return { type: 'status', text: 'Systems nominal. Fast path active.' };
  }

  // Help
  if (/^(help|commands|what can you do\??)$/i.test(clean)) {
    return {
      type: 'help',
      text: 'Fast commands: time, date, status, zoom in/out, sleep/wake, reset sphere, or set any CSS color/hex/rgb/gradient (e.g. "turn sphere crimson" or "gradient teal to violet"). Ask anything else to stream through the multi-brain router.',
    };
  }

  return null;
}

function detectPrivacyTag(message: string, isPrivateFlag?: boolean): 'public' | 'personal' | 'private' {
  if (isPrivateFlag) return 'private';
  if (/\b(password|passcode|api key|credit card|ssn|aadhaar|passport|my email|my dms?|inbox|medical|doctor|bank|salary|confidential|private note)\b/i.test(message)) {
    return 'private';
  }
  if (/\b(my name|my preference|remember|i live in|my schedule|my friend|my family|my project)\b/i.test(message)) {
    return 'personal';
  }
  return 'public';
}

export function classifyTaskByLocalRules(
  message: string,
  opts?: { isPrivate?: boolean; paidEscalationEnabled?: boolean },
): Omit<RouteDecision, 'routeMs' | 'fastPath' | 'method' | 'modelCandidates'> {
  const lower = message.trim().toLowerCase();
  const privacy = detectPrivacyTag(message, opts?.isPrivate);

  // Image Generation
  if (/\b(generate (an? )?image|create (an? )?image|draw |render (an? )?image|edit this image|stable diffusion|flux)\b/i.test(lower)) {
    return {
      task: 'image_generation',
      brain: 'image_gen',
      confidence: 0.91,
      fallback: 'writer',
      chain: ['image_gen'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // OCR / Documents
  if (/\b(ocr|read this pdf|extract text from|scan this document|read receipt|parse table from)\b/i.test(lower)) {
    return {
      task: 'ocr_document',
      brain: 'ocr_docs',
      confidence: 0.9,
      fallback: 'vision',
      chain: ['ocr_docs', 'summarizer'],
      privacy: privacy === 'public' ? 'personal' : privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Vision / Sight
  if (/\b(what('?s| is) in (this|the) (image|photo|picture|camera|screenshot)|look at my screen|describe (this|the) scene)\b/i.test(lower)) {
    return {
      task: 'vision_analysis',
      brain: 'vision',
      confidence: 0.9,
      fallback: 'ocr_docs',
      chain: ['vision'],
      privacy: 'private',
      online_required: false,
      escalation: false,
    };
  }

  // Safety Guard / Audit
  if (/\b(prompt injection|is this safe|audit this action|check permission|security check|unsafe instruction)\b/i.test(lower)) {
    return {
      task: 'safety_review',
      brain: 'safety_guard',
      confidence: 0.91,
      fallback: 'deep_reasoner',
      chain: ['safety_guard'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // PC Operator
  if (/\b(open app|launch |automate windows|click the button|move file|rename file|browser workflow|desktop action|take a screenshot)\b/i.test(lower)) {
    return {
      task: 'pc_automation',
      brain: 'pc_operator',
      confidence: 0.87,
      fallback: 'safety_guard',
      chain: ['safety_guard', 'pc_operator'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Psychology
  if (/\b(psychology|psychological|cognitive bias|cbt|behavioral|behavioural|freud|piaget|neuroscience|mental model|attachment style)\b/i.test(lower)) {
    const chain: Brain22Id[] = /\b(research|sources?|paper)\b/i.test(lower)
      ? ['researcher', 'psychologist', 'writer']
      : ['psychologist'];
    return {
      task: 'psychology_analysis',
      brain: 'psychologist',
      confidence: 0.88,
      fallback: 'deep_reasoner',
      chain,
      privacy,
      online_required: /\b(latest|recent|research|sources?)\b/i.test(lower),
      escalation: false,
    };
  }

  // Sociology / Social Science
  if (/\b(sociology|sociological|social theory|stratification|durkheim|weber|marx|bourdieu|social institution|group dynamics|society)\b/i.test(lower)) {
    const chain: Brain22Id[] = /\b(essay|write|report)\b/i.test(lower)
      ? ['researcher', 'sociologist', 'writer']
      : ['sociologist'];
    return {
      task: 'sociology_analysis',
      brain: 'sociologist',
      confidence: 0.88,
      fallback: 'deep_reasoner',
      chain,
      privacy,
      online_required: /\b(latest|recent|research|sources?)\b/i.test(lower),
      escalation: false,
    };
  }

  // Translate (EN, HI, UR, AS + mixed)
  if (/\b(translate|translation|in hindi|in urdu|in assamese|in spanish|in french|in german|in japanese|in chinese|in arabic|say .* in |hinglish)\b/i.test(lower)) {
    return {
      task: 'translate',
      brain: 'translator',
      confidence: 0.92,
      fallback: 'fast_chat',
      chain: ['translator'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Summarize
  if (/\b(summarize|summarise|summary|tldr|tl;dr|condense|key takeaways|shorten this|sum up|bullet points of)\b/i.test(lower)) {
    return {
      task: 'summarize',
      brain: 'summarizer',
      confidence: 0.89,
      fallback: 'fast_chat',
      chain: ['summarizer'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Tutor
  if (/\b(teach me|explain like|study plan|quiz me|evaluate my answer|tutor me|help me learn|flashcards)\b/i.test(lower)) {
    return {
      task: 'tutoring',
      brain: 'tutor',
      confidence: 0.88,
      fallback: 'deep_reasoner',
      chain: ['tutor'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Writer
  if (/\b(write an? (email|essay|report|letter|assignment|article|story|speech|blog)|draft (an? )?(email|message|reply)|polish my writing)\b/i.test(lower)) {
    const chain: Brain22Id[] = /\b(research|sources?)\b/i.test(lower) ? ['researcher', 'writer'] : ['writer'];
    return {
      task: 'writing',
      brain: 'writer',
      confidence: 0.88,
      fallback: 'fast_chat',
      chain,
      privacy,
      online_required: /\b(research|sources?|latest)\b/i.test(lower),
      escalation: false,
    };
  }

  // Code / Debug
  if (
    /```|\b(code|function|script|bug|debug|stack ?trace|traceback|error|refactor|typescript|javascript|python|rust|sql|regex|api|component|compile|syntax)\b/i.test(
      lower,
    )
  ) {
    const isDebug = /\b(bug|debug|fix|error|crash|exception|traceback|stack ?trace|not working|fails|review)\b/i.test(lower);
    return {
      task: 'code',
      brain: isDebug ? 'debugger' : 'coder',
      confidence: 0.9,
      fallback: 'deep_reasoner',
      chain: isDebug ? ['debugger', 'safety_guard'] : ['coder'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Research
  if (/\b(research|compare|sources?|citations?|latest|state of the art|benchmark|investigate|pros and cons|deep dive|fact[- ]?check)\b/i.test(lower)) {
    const chain: Brain22Id[] = /\b(write|report|essay)\b/i.test(lower)
      ? ['researcher', 'writer']
      : ['researcher'];
    return {
      task: 'research',
      brain: 'researcher',
      confidence: 0.86,
      fallback: 'deep_reasoner',
      chain,
      privacy,
      online_required: true,
      escalation: false,
    };
  }

  // Math / Data
  if (/\b(calculate|equation|integral|derivative|matrix|probability|percent|% of|sum of|average of|standard deviation|spreadsheet|csv|graph)\b|\d+\s*[+\-*/^×÷]\s*\d+/i.test(lower)) {
    return {
      task: 'math_and_data',
      brain: 'math_data',
      confidence: 0.9,
      fallback: 'deep_reasoner',
      chain: ['math_data'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Planner / Task Manager
  if (/\b(roadmap|break .* into steps|project plan|schedule|milestones|task list|coordinate|steps to)\b/i.test(lower)) {
    return {
      task: 'planning',
      brain: 'planner',
      confidence: 0.86,
      fallback: 'deep_reasoner',
      chain: ['planner'],
      privacy,
      online_required: false,
      escalation: false,
    };
  }

  // Deep Reasoner
  if (
    /\b(why|analyze|analyse|prove|derive|strategy|architect|design|trade-?off|step by step|reason)\b/i.test(lower) ||
    lower.length > 260
  ) {
    return {
      task: 'reasoning',
      brain: 'deep_reasoner',
      confidence: 0.83,
      fallback: 'fast_chat',
      chain: ['deep_reasoner'],
      privacy,
      online_required: false,
      escalation: Boolean(opts?.paidEscalationEnabled && lower.length > 1500),
    };
  }

  return {
    task: 'chat',
    brain: 'fast_chat',
    confidence: 0.79,
    fallback: 'last_resort',
    chain: ['fast_chat'],
    privacy,
    online_required: false,
    escalation: false,
  };
}

const VALID_BRAINS = new Set<Brain22Id>([
  'router',
  'fast_chat',
  'deep_reasoner',
  'coder',
  'debugger',
  'vision',
  'ocr_docs',
  'image_gen',
  'stt',
  'tts',
  'translator',
  'researcher',
  'summarizer',
  'writer',
  'psychologist',
  'sociologist',
  'tutor',
  'math_data',
  'pc_operator',
  'memory_keeper',
  'safety_guard',
  'planner',
  'reranker',
  'last_resort',
]);

const VALID_PRIVACY = new Set(['public', 'personal', 'private']);

export function parseRouterJson(
  raw: string,
): Pick<RouteDecision, 'task' | 'brain' | 'confidence' | 'fallback' | 'chain' | 'privacy' | 'online_required' | 'escalation'> | null {
  try {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    const obj = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const task = String(obj.task ?? '').trim().toLowerCase();
    const brain = String(obj.brain ?? '').trim().toLowerCase() as Brain22Id;
    const fallback = String(obj.fallback ?? 'fast_chat').trim().toLowerCase() as Brain22Id;
    const conf = Number(obj.confidence);
    if (!task || !VALID_BRAINS.has(brain)) return null;

    const rawChain = Array.isArray(obj.chain) ? obj.chain : [brain];
    const chain = rawChain
      .map((x) => String(x).trim().toLowerCase() as Brain22Id)
      .filter((x) => VALID_BRAINS.has(x))
      .slice(0, 4);

    const privacyRaw = String(obj.privacy ?? 'public').trim().toLowerCase();
    const privacy = (VALID_PRIVACY.has(privacyRaw) ? privacyRaw : 'public') as 'public' | 'personal' | 'private';

    return {
      task: task.slice(0, 48),
      brain,
      confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.75,
      fallback: VALID_BRAINS.has(fallback) ? fallback : 'fast_chat',
      chain: chain.length > 0 ? chain : [brain],
      privacy,
      online_required: Boolean(obj.online_required),
      escalation: Boolean(obj.escalation),
    };
  } catch {
    return null;
  }
}

export async function routeMessage(params: {
  message: string;
  apiKey?: string;
  useLlmRouter?: boolean;
  isPrivate?: boolean;
  paidEscalationEnabled?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<RouteDecision> {
  const t0 = performance.now();

  // 1. Keyword fast path (no LLM, < 5 ms)
  const fastAction = matchKeywordFastPath(params.message);
  if (fastAction) {
    return {
      task: 'chat',
      brain: 'fast_chat',
      confidence: 1.0,
      fallback: 'fast_chat',
      chain: ['fast_chat'],
      privacy: 'public',
      online_required: false,
      escalation: false,
      fastPath: true,
      routeMs: Number((performance.now() - t0).toFixed(2)),
      method: 'keyword_fast_path',
      action: fastAction,
      modelCandidates: [],
    };
  }

  // 2. Local deterministic rules baseline (handles all 22 brains cleanly)
  const rules = classifyTaskByLocalRules(params.message, {
    isPrivate: params.isPrivate,
    paidEscalationEnabled: params.paidEscalationEnabled,
  });

  // 3. Optional lightweight LLM router (ONLY for non-private prompts when API key available)
  if (params.useLlmRouter && rules.privacy !== 'private' && params.apiKey?.trim()) {
    const routerBrain = getBrainById('router');
    const freeSet = getVerifiedFreeModelSet();
    const candidates = getCandidateModelsForBrain(routerBrain, freeSet).slice(0, 2);
    const doFetch = params.fetchImpl ?? fetch;

    for (const model of candidates) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.min(1800, routerBrain.ttftTimeoutMs));
        const res = await doFetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.apiKey.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 130,
            messages: [
              {
                role: 'system',
                content:
                  'Classify only; never answer. Return STRICT JSON: {"task":"string","brain":"fast_chat|deep_reasoner|coder|debugger|vision|ocr_docs|image_gen|translator|researcher|summarizer|writer|psychologist|sociologist|tutor|math_data|pc_operator|memory_keeper|safety_guard|planner","confidence":0.0,"fallback":"brain_id","chain":["brain_id"],"privacy":"public|personal|private","online_required":false,"escalation":false}',
              },
              { role: 'user', content: params.message.slice(0, 600) },
            ],
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content ?? '';
        const parsed = parseRouterJson(text);
        if (parsed) {
          // Never allow LLM router to silently escalate paid usage
          const finalPrivacy = parsed.privacy;
          const finalEscalation = Boolean(params.paidEscalationEnabled && parsed.escalation);
          const targetBrain = getBrainById(parsed.brain);
          return {
            ...parsed,
            privacy: finalPrivacy,
            escalation: finalEscalation,
            fastPath: false,
            routeMs: Number((performance.now() - t0).toFixed(2)),
            method: 'llm_router',
            modelCandidates: getCandidateModelsForBrain(targetBrain, freeSet, {
              allowPaid: finalEscalation,
            }),
          };
        }
      } catch {
        // Rotate to next router candidate or deterministic fallback
      }
    }
  }

  const targetBrain = getBrainById(rules.brain);
  const freeSet = getVerifiedFreeModelSet();
  return {
    ...rules,
    fastPath: false,
    routeMs: Number((performance.now() - t0).toFixed(2)),
    method: 'local_rules',
    modelCandidates: getCandidateModelsForBrain(targetBrain, freeSet, {
      allowPaid: Boolean(params.paidEscalationEnabled && rules.escalation),
    }),
  };
}
