import type { TaskCategory, UserAiPreferences } from './credentialStore.ts';

export interface OpenRouterModelInfo {
  id: string;
  name: string;
  provider: string;
  description: string;
  contextLength: number;
  promptPricePerMillion: number | null;
  completionPricePerMillion: number | null;
  isFree: boolean;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsReasoning: boolean;
  outputModalities?: string[];
  supportsTextOutput?: boolean;
  supportsImageOutput?: boolean;
  supportsVideoOutput?: boolean;
  supportsAudioOutput?: boolean;
  isAlias?: boolean;
}

export interface TaskCategoryDescriptor {
  key: TaskCategory;
  label: string;
  description: string;
}

export const TASK_CATEGORIES: TaskCategoryDescriptor[] = [
  { key: 'general', label: 'General conversation', description: 'Everyday companion chat and Q&A' },
  { key: 'reasoning', label: 'Advanced reasoning', description: 'Multi-step logic, math, and strategy' },
  { key: 'research', label: 'Research', description: 'Synthesis, comparisons, and summaries' },
  { key: 'creative', label: 'Creative writing', description: 'Drafting, tone, and storytelling' },
  { key: 'coding', label: 'Coding', description: 'Code generation, debugging, and reviews' },
  { key: 'quick', label: 'Quick responses', description: 'Fast low-latency voice and short turns' },
  { key: 'emotion', label: 'Emotional analysis', description: 'Nuanced tone reading & memory extraction' },
  { key: 'agent', label: 'Agent tasks', description: 'Structured multi-step agent planning' },
];

const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const CACHE_TTL_MS = 10 * 60 * 1000;

interface ScopedCatalogCache {
  models: OpenRouterModelInfo[];
  timestampMs: number;
  accountScoped: boolean;
}

const catalogCache = new Map<string, ScopedCatalogCache>();
let latestPublicModels: OpenRouterModelInfo[] = [];

function parsePricePerMillion(raw: unknown): number | null {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const num = Number(raw);
    if (Number.isFinite(num) && num >= 0) {
      return Number((num * 1_000_000).toFixed(4));
    }
  }
  return null;
}

function normalizeModel(entry: unknown): OpenRouterModelInfo | null {
  if (!entry || typeof entry !== 'object') return null;
  const item = entry as Record<string, unknown>;
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  if (!id) return null;

  const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id;
  const description = typeof item.description === 'string' ? item.description.trim().slice(0, 220) : '';
  const contextLength =
    typeof item.context_length === 'number' && Number.isFinite(item.context_length)
      ? item.context_length
      : 0;

  const pricing =
    item.pricing && typeof item.pricing === 'object'
      ? (item.pricing as Record<string, unknown>)
      : {};
  const promptPricePerMillion = parsePricePerMillion(pricing.prompt);
  const completionPricePerMillion = parsePricePerMillion(pricing.completion);

  const isFree =
    id === 'openrouter/free' ||
    id.endsWith(':free') ||
    (promptPricePerMillion === 0 && completionPricePerMillion === 0);

  const supportedParams = Array.isArray(item.supported_parameters)
    ? item.supported_parameters.filter((p): p is string => typeof p === 'string')
    : [];
  const arch =
    item.architecture && typeof item.architecture === 'object'
      ? (item.architecture as Record<string, unknown>)
      : {};
  const inputModalities = Array.isArray(arch.input_modalities)
    ? arch.input_modalities.filter((m): m is string => typeof m === 'string')
    : [];
  const outputModalities = Array.isArray(arch.output_modalities)
    ? arch.output_modalities.filter((m): m is string => typeof m === 'string')
    : [];
  const modalityStr = typeof arch.modality === 'string' ? arch.modality.toLowerCase() : '';
  const outputPart = modalityStr.includes('->') ? modalityStr.split('->')[1] : modalityStr;
  const supportsTextOutput =
    outputModalities.length > 0
      ? outputModalities.includes('text')
      : outputPart
        ? outputPart.includes('text')
        : true;
  const supportsImageOutput =
    outputModalities.includes('image') || outputPart.includes('image');
  const supportsVideoOutput =
    outputModalities.includes('video') || outputPart.includes('video');
  const supportsAudioOutput =
    outputModalities.includes('audio') || outputPart.includes('audio');
  const isAlias = id.startsWith('~');

  const provider = id.includes('/') ? id.split('/')[0] : 'openrouter';
  const lowerId = id.toLowerCase();
  const lowerDesc = description.toLowerCase();
  const supportsReasoning =
    supportedParams.includes('reasoning') ||
    supportedParams.includes('include_reasoning') ||
    /\b(r1|reason|think|o1|o3|o4|qwq|deepseek-r)\b/.test(lowerId) ||
    /\breasoning\b/.test(lowerDesc);

  return {
    id,
    name,
    provider,
    description,
    contextLength,
    promptPricePerMillion,
    completionPricePerMillion,
    isFree,
    supportsTools: supportedParams.includes('tools'),
    supportsStructuredOutput:
      supportedParams.includes('response_format') ||
      supportedParams.includes('structured_outputs'),
    supportsVision:
      inputModalities.includes('image') || modalityStr.includes('image'),
    supportsAudio:
      inputModalities.includes('audio') || modalityStr.includes('audio'),
    supportsReasoning,
    outputModalities,
    supportsTextOutput,
    supportsImageOutput,
    supportsVideoOutput,
    supportsAudioOutput,
    isAlias,
  };
}

export async function fetchOpenRouterModels(
  forceRefresh = false,
  options?: { apiKey?: string | null; scopeKey?: string },
): Promise<
  | { ok: true; models: OpenRouterModelInfo[]; cached: boolean; accountScoped: boolean }
  | { ok: false; error: string }
> {
  const cleanKey = options?.apiKey?.trim() || '';
  const cacheKey = options?.scopeKey
    ? `${options.scopeKey}:${cleanKey ? 'auth' : 'pub'}`
    : cleanKey
      ? 'global:auth'
      : 'global:pub';

  const now = Date.now();
  const entry = catalogCache.get(cacheKey);
  if (!forceRefresh && entry && entry.models.length > 0 && now - entry.timestampMs < CACHE_TTL_MS) {
    return {
      ok: true,
      models: entry.models,
      cached: true,
      accountScoped: entry.accountScoped,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cleanKey) {
      headers.Authorization = `Bearer ${cleanKey}`;
    }
    const res = await fetch(OPENROUTER_MODELS_URL, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: `Failed to fetch OpenRouter catalog (HTTP ${res.status}).`,
      };
    }
    const payload = (await res.json()) as { data?: unknown[] };
    const rawList = Array.isArray(payload.data) ? payload.data : [];
    const normalized = rawList
      .map(normalizeModel)
      .filter((m): m is OpenRouterModelInfo => m !== null)
      .sort((a, b) => {
        if (a.id === 'openrouter/free') return -1;
        if (b.id === 'openrouter/free') return 1;
        if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    const accountScoped = Boolean(cleanKey);
    catalogCache.set(cacheKey, { models: normalized, timestampMs: now, accountScoped });
    if (!accountScoped || latestPublicModels.length === 0) {
      latestPublicModels = normalized;
    }
    return { ok: true, models: normalized, cached: false, accountScoped };
  } catch {
    if (entry && entry.models.length > 0) {
      return {
        ok: true,
        models: entry.models,
        cached: true,
        accountScoped: entry.accountScoped,
      };
    }
    if (latestPublicModels.length > 0) {
      return {
        ok: true,
        models: latestPublicModels,
        cached: true,
        accountScoped: false,
      };
    }
    return {
      ok: false,
      error: 'Unable to reach OpenRouter model catalog right now.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function getCachedModelInfo(
  modelId: string,
  scopeKey?: string,
): OpenRouterModelInfo | null {
  if (scopeKey) {
    const authEntry = catalogCache.get(`${scopeKey}:auth`);
    const foundAuth = authEntry?.models.find((m) => m.id === modelId);
    if (foundAuth) return foundAuth;
    const pubEntry = catalogCache.get(`${scopeKey}:pub`);
    const foundPub = pubEntry?.models.find((m) => m.id === modelId);
    if (foundPub) return foundPub;
  }
  return latestPublicModels.find((m) => m.id === modelId) ?? null;
}

export function inferIsFreeModelId(modelId: string, scopeKey?: string): boolean {
  const clean = modelId.trim();
  if (clean === 'openrouter/free' || clean.endsWith(':free')) return true;
  const info = getCachedModelInfo(clean, scopeKey);
  if (info) return info.isFree;
  return false;
}

export async function validateModelAvailability(
  modelId: string,
  options?: { apiKey?: string | null; scopeKey?: string },
): Promise<{ ok: boolean; warning?: string; model?: OpenRouterModelInfo }> {
  const clean = modelId.trim();
  if (!clean) {
    return { ok: false, warning: 'Model ID cannot be empty.' };
  }
  if (clean === 'openrouter/free') {
    return { ok: true };
  }
  const catalog = await fetchOpenRouterModels(false, options);
  if (!catalog.ok) {
    // Allow saving when offline/unreachable, but surface a clear warning
    return { ok: true, warning: 'Saved without live catalog verification (OpenRouter catalog unreachable).' };
  }
  const match = catalog.models.find((m) => m.id === clean);
  if (!match) {
    return {
      ok: false,
      warning: `Model "${clean}" was not found in the available OpenRouter catalog for your account.`,
    };
  }
  return { ok: true, model: match };
}

export interface ModelRoutingPlan {
  primary: string;
  fallback: string | null;
  fallbackBlockedReason: string | null;
  task: TaskCategory;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  primaryIsFree: boolean;
}

/**
 * Selects the primary model and a single distinct fallback model for a task.
 * Never returns an infinite loop, and NEVER silently falls back from a free
 * primary model to a paid fallback model unless allowPaidFallback is true.
 */
export function buildModelRoutingPlan(
  task: TaskCategory,
  prefs: UserAiPreferences,
  scopeKey?: string,
): ModelRoutingPlan {
  const configuredForTask = prefs.taskModels[task];
  const primary = (configuredForTask && configuredForTask.trim()) || prefs.primaryModel || 'openrouter/free';
  const primaryInfo = getCachedModelInfo(primary, scopeKey);
  const primaryIsFree = inferIsFreeModelId(primary, scopeKey);

  const fallbackCandidate = prefs.fallbackModel?.trim() || 'openrouter/free';
  let fallback: string | null = fallbackCandidate !== primary ? fallbackCandidate : null;
  let fallbackBlockedReason: string | null = null;

  if (fallback) {
    const fallbackIsFree = inferIsFreeModelId(fallback, scopeKey);
    if (primaryIsFree && !fallbackIsFree && !prefs.allowPaidFallback) {
      fallback = null;
      fallbackBlockedReason =
        'Paid fallback model skipped automatically because your primary model is free. Enable "Allow paid fallback" in Settings → AI Connections to permit switching.';
    }
  }

  return {
    primary,
    fallback,
    fallbackBlockedReason,
    task,
    primaryIsFree,
    // If catalog hasn't loaded yet, assume structured JSON can be attempted (openRouterService retries cleanly without json_object if rejected)
    supportsTools: primaryInfo ? primaryInfo.supportsTools : false,
    supportsStructuredOutput: primaryInfo ? primaryInfo.supportsStructuredOutput : true,
    supportsVision: primaryInfo ? primaryInfo.supportsVision : false,
    supportsReasoning: primaryInfo ? primaryInfo.supportsReasoning : false,
  };
}

/**
 * Lightweight deterministic task classifier so routing adds zero extra latency or API cost.
 */
export function classifyPromptTask(prompt: string, viaVoice = false): TaskCategory {
  const lower = prompt.toLowerCase().trim();

  if (
    /\b(code|bug|debug|typescript|javascript|python|react|sql|api|function|refactor|compile|error|stack trace|css|html|regex|git|docker)\b/.test(
      lower,
    )
  ) {
    return 'coding';
  }
  if (
    /\b(research|compare|analyze|analyse|sources|citations|summarize|summarise|report|benchmark|deep dive|literature)\b/.test(
      lower,
    )
  ) {
    return 'research';
  }
  if (
    /\b(write a story|poem|essay|script|creative|brainstorm|tagline|lyrics|draft an email|rewrite this)\b/.test(
      lower,
    )
  ) {
    return 'creative';
  }
  if (
    /\b(why|prove|derive|calculate|logic|architecture|trade-?off|strategy|step by step|solve|equation)\b/.test(
      lower,
    )
  ) {
    return 'reasoning';
  }
  if (
    /\b(plan|schedule|workflow|automate|checklist|roadmap|organize|project plan|agent|delegate)\b/.test(
      lower,
    )
  ) {
    return 'agent';
  }
  if (viaVoice || lower.length < 40) {
    return 'quick';
  }
  return 'general';
}
