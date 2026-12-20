import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiSystemRegistry,
  BrainId,
  BrainModelAssignment,
  MediaCapabilitySummary,
} from '../../types/multiBrain.ts';
import {
  credentialVault,
  getUserAiPreferences,
  updateUserAiPreferences,
} from '../credentialStore.ts';
import { fetchOpenRouterModels, type OpenRouterModelInfo } from '../modelManager.ts';
import { detectFfmpegStatus } from '../creativeStudioService.ts';
import {
  testOpenRouterConnection,
} from '../openRouterService.ts';
import { BRAIN_LIST, getBrainDefinition } from './brainRegistry.ts';
import { neuralRequestManager } from './neuralRequestManager.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const REGISTRY_FILE = path.join(DATA_DIR, 'ai-system-registry.json');

interface RegistryFileShape {
  version: 2;
  scopes: Record<string, AiSystemRegistry>;
}

const memoryRegistryCache = new Map<string, AiSystemRegistry>();
let healthMonitorTimer: ReturnType<typeof setInterval> | null = null;
const HEALTH_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 min — conservative, zero wasted quota

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  ensureDataDir();
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function loadRegistryFile(): RegistryFileShape {
  try {
    if (fs.existsSync(REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) as RegistryFileShape;
      if (parsed && parsed.version === 2 && parsed.scopes && typeof parsed.scopes === 'object') {
        return parsed;
      }
    }
  } catch {
    // Re-initialize cleanly
  }
  return { version: 2, scopes: {} };
}

function saveRegistryForScope(scopeKey: string, registry: AiSystemRegistry): void {
  memoryRegistryCache.set(scopeKey, registry);
  const file = loadRegistryFile();
  file.scopes[scopeKey] = registry;
  try {
    writeJsonAtomic(REGISTRY_FILE, file);
  } catch {
    // Keep in-memory cache even if disk write fails in read-only env
  }
}

function buildEmptyAssignments(): Record<BrainId, BrainModelAssignment> {
  const out = {} as Record<BrainId, BrainModelAssignment>;
  for (const brain of BRAIN_LIST) {
    out[brain.id] = {
      brainId: brain.id,
      brainName: brain.name,
      primaryModel: null,
      fallback1: null,
      fallback2: null,
      requiredCapabilities: brain.requiredCapabilities,
      minContextLength: brain.id === 'research' || brain.id === 'coding' ? 64_000 : 16_000,
      status: 'unavailable',
      supportsVision: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsStructuredOutput: false,
      isFree: true,
      selectionReason: 'Waiting for OpenRouter model discovery.',
      lastValidatedAt: null,
    };
  }
  return out;
}

export function getAiSystemRegistry(scopeKey: string): AiSystemRegistry {
  const cached = memoryRegistryCache.get(scopeKey);
  if (cached) return cached;
  const file = loadRegistryFile();
  const saved = file.scopes[scopeKey];
  if (saved) {
    // Backfill any newly added brains cleanly
    const merged = buildEmptyAssignments();
    for (const b of BRAIN_LIST) {
      if (saved.assignments?.[b.id]) {
        merged[b.id] = saved.assignments[b.id];
      }
    }
    const hydrated: AiSystemRegistry = {
      ...saved,
      version: 2,
      assignments: merged,
    };
    memoryRegistryCache.set(scopeKey, hydrated);
    return hydrated;
  }

  const hasKey = Boolean(credentialVault.getSecret(scopeKey, 'openrouter'));
  return {
    version: 2,
    openRouterConnected: hasKey,
    apiKeyValid: null,
    modelIntelligenceActive: false,
    freeOnlyEnforced: true,
    fallbackSystemActive: false,
    primaryModel: null,
    reasoningModel: null,
    fastModel: null,
    codingModel: null,
    visionModel: null,
    catalogTotal: 0,
    catalogFreeCount: 0,
    catalogFreeChatCount: 0,
    lastDiscoveryAt: null,
    lastHealthCheckAt: null,
    lastHealthStatus: hasKey ? 'degraded' : 'unconfigured',
    lastHealthNote: hasKey
      ? `Click Reconfigure AI System to discover live free models and assign all ${BRAIN_LIST.length} specialist brains.`
      : 'Connect your OpenRouter API key to activate autonomous model configuration.',
    assignments: buildEmptyAssignments(),
    probeLatencyMs: null,
    probeModel: null,
    probeOk: null,
    probeError: null,
  };
}

/** Requested JARVIS 3.0 media model IDs checked live against OpenRouter output_modalities. */
const REQUESTED_MEDIA_IDS: Array<{ id: string; modality: 'image' | 'video' | 'audio' }> = [
  { id: 'black-forest-labs/flux-3-image', modality: 'image' },
  { id: 'bytedance-seed/seedream-5.5', modality: 'image' },
  { id: 'alibaba/wan-3.0', modality: 'video' },
  { id: 'bytedance/seedance-2.5-flash', modality: 'video' },
  { id: 'bytedance/seedance-2.5', modality: 'video' },
  { id: 'bytedance-seed/seed-audio-1.0', modality: 'audio' },
];

export function discoverMediaCapabilities(
  catalog: OpenRouterModelInfo[],
  ffmpegInfo?: { available: boolean; version: string | null },
): MediaCapabilitySummary {
  const byId = new Set(catalog.map((m) => m.id));
  const imageModels = catalog
    .filter((m) => !m.isAlias && m.supportsImageOutput)
    .map((m) => ({
      id: m.id,
      name: m.name,
      isFree: m.isFree,
      outputModalities: m.outputModalities ?? ['image'],
    }));
  const videoModels = catalog
    .filter((m) => !m.isAlias && m.supportsVideoOutput)
    .map((m) => ({
      id: m.id,
      name: m.name,
      isFree: m.isFree,
      outputModalities: m.outputModalities ?? ['video'],
    }));
  const audioModels = catalog
    .filter((m) => !m.isAlias && m.supportsAudioOutput)
    .map((m) => ({
      id: m.id,
      name: m.name,
      isFree: m.isFree,
      outputModalities: m.outputModalities ?? ['audio'],
    }));

  const missingRequestedIds = REQUESTED_MEDIA_IDS.filter((r) => !byId.has(r.id)).map((r) => ({
    id: r.id,
    modality: r.modality,
    reason: 'Not present in the live OpenRouter model catalog.',
  }));

  const ff = ffmpegInfo ?? detectFfmpegStatus();
  return {
    imageModels,
    videoModels,
    audioModels,
    missingRequestedIds,
    ffmpegAvailable: ff.available,
    ffmpegVersion: ff.version,
  };
}

/**
 * Filters raw OpenRouter catalog down to real text-output chat-compatible models,
 * excluding audio/music-only models (e.g. Lyria), alias duplicates (`~`), and paid
 * models when freeOnly is active.
 */
export function filterChatCompatibleModels(
  catalog: OpenRouterModelInfo[],
  freeOnly: boolean,
): OpenRouterModelInfo[] {
  return catalog.filter((m) => {
    if (freeOnly && !m.isFree) return false;
    if (m.isAlias) return false;
    if (m.supportsTextOutput === false) return false;
    // Extra guard for known non-chat audio/media generation models lacking modality metadata
    if (/\b(lyria|whisper|tts|audio-only|embedding|embed|rerank|moderation)\b/i.test(m.id)) {
      return false;
    }
    return true;
  });
}

function hintMatchesModel(hint: string, modelId: string): number {
  const h = hint.toLowerCase();
  const id = modelId.toLowerCase();
  if (id === h) return 100;
  if (id.startsWith(h)) return 72;
  const stem = h.replace(/:free$/, '').replace(/v\d+\.\d+$/, '');
  if (stem.length >= 6 && id.includes(stem)) return 48;
  return 0;
}

function scoreCandidateForBrain(
  model: OpenRouterModelInfo,
  brainId: BrainId,
): number {
  const brain = getBrainDefinition(brainId);
  const lowerId = model.id.toLowerCase();
  const lowerText = `${model.name} ${model.description}`.toLowerCase();

  // Hard capability check: Vision Brain MUST support image input
  if (brainId === 'vision' && !model.supportsVision) return -1;

  let score = 0;

  // Live-verified candidate hint affinity (never assigns missing models)
  let bestHintScore = 0;
  for (let i = 0; i < brain.preferredCandidateHints.length; i++) {
    const match = hintMatchesModel(brain.preferredCandidateHints[i], model.id);
    if (match > 0) {
      bestHintScore = Math.max(bestHintScore, Math.round(match * 1.4) - i * 16);
    }
  }
  score += bestHintScore;

  // Keyword suitability
  for (const kw of brain.preferredKeywords) {
    if (lowerId.includes(kw) || lowerText.includes(kw)) {
      score += 12;
    }
  }

  // Real API metadata capabilities
  if (model.supportsTools) score += 16;
  if (model.supportsStructuredOutput) score += brainId === 'fast' ? 6 : 12;
  if (model.supportsReasoning) {
    score += brainId === 'reasoning' || brainId === 'research' || brainId === 'coding' || brainId === 'planning' || brainId === 'business'
      ? 22
      : brainId === 'fast'
        ? 4
        : 10;
  }
  if (model.supportsVision && brainId === 'vision') score += 45;

  // Context window capacity
  if (model.contextLength >= 500_000) score += 20;
  else if (model.contextLength >= 128_000) score += 14;
  else if (model.contextLength >= 32_000) score += 8;

  // Speed preference for Fast Response & Memory brains
  if (brainId === 'fast' || brainId === 'memory' || brainId === 'communication') {
    if (/lightning|flash|mini|nano|instant|turbo|26b|8b|7b|3b/.test(lowerId)) score += 35;
    if (/ultra|550b|405b|70b/.test(lowerId)) score -= 18;
  }

  // Prefer dedicated specialist models slightly over the generic router as primary,
  // while keeping openrouter/free strong as a universal fallback.
  if (model.id === 'openrouter/free') {
    score -= 22;
  }

  return score;
}

/**
 * Computes autonomous primary + fallback1 + fallback2 assignments for all 12 specialist brains
 * purely from live verified OpenRouter catalog metadata.
 */
export function buildAutonomousAssignments(params: {
  catalog: OpenRouterModelInfo[];
  freeOnly: boolean;
  validatedAtIso?: string;
}): {
  assignments: Record<BrainId, BrainModelAssignment>;
  primaryModel: string | null;
  reasoningModel: string | null;
  fastModel: string | null;
  codingModel: string | null;
  visionModel: string | null;
  eligibleCount: number;
} {
  const nowIso = params.validatedAtIso ?? new Date().toISOString();
  const eligible = filterChatCompatibleModels(params.catalog, params.freeOnly);
  const assignments = buildEmptyAssignments();
  const hasFreeRouter = eligible.some((m) => m.id === 'openrouter/free');

  for (const brain of BRAIN_LIST) {
    const ranked = eligible
      .map((model) => ({ model, score: scoreCandidateForBrain(model, brain.id) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score);

    const primary = ranked[0]?.model ?? null;
    const distinctFallbacks = ranked
      .map((r) => r.model)
      .filter((m) => m.id !== primary?.id);

    // Ensure openrouter/free is available as a reliable backup if not already selected
    let fallback1: OpenRouterModelInfo | null = distinctFallbacks[0] ?? null;
    let fallback2: OpenRouterModelInfo | null = distinctFallbacks[1] ?? null;

    if (hasFreeRouter && primary?.id !== 'openrouter/free') {
      const freeRouterInfo = eligible.find((m) => m.id === 'openrouter/free')!;
      if (!fallback1) {
        fallback1 = freeRouterInfo;
      } else if (!fallback2 && fallback1.id !== 'openrouter/free') {
        fallback2 = freeRouterInfo;
      }
    }

    let status: BrainModelAssignment['status'] = 'unavailable';
    if (primary) {
      status = brain.status === 'requires-config' ? 'partial' : 'configured';
    }

    let selectionReason: string;
    if (!primary) {
      selectionReason =
        brain.id === 'vision'
          ? 'No free vision-capable model found in the live OpenRouter catalog.'
          : 'No compatible free chat model found in the live OpenRouter catalog.';
    } else {
      const caps = [
        primary.supportsVision && 'vision',
        primary.supportsTools && 'tools',
        primary.supportsReasoning && 'reasoning',
        primary.supportsStructuredOutput && 'structured JSON',
      ].filter(Boolean);
      selectionReason = `Auto-selected ${primary.name} (${primary.isFree ? 'free' : 'paid'}, ${
        primary.contextLength ? `${Math.round(primary.contextLength / 1000)}k ctx` : 'unknown ctx'
      }${caps.length ? `, ${caps.join('/')}` : ''})${
        fallback1 ? ` with ${fallback1.id} as first backup` : ''
      }.`;
    }

    assignments[brain.id] = {
      brainId: brain.id,
      brainName: brain.name,
      primaryModel: primary?.id ?? null,
      fallback1: fallback1?.id ?? null,
      fallback2: fallback2?.id ?? null,
      requiredCapabilities: brain.requiredCapabilities,
      minContextLength: brain.id === 'research' || brain.id === 'coding' ? 64_000 : 16_000,
      status,
      supportsVision: primary?.supportsVision ?? false,
      supportsTools: primary?.supportsTools ?? false,
      supportsReasoning: primary?.supportsReasoning ?? false,
      supportsStructuredOutput: primary?.supportsStructuredOutput ?? false,
      isFree: primary?.isFree ?? true,
      selectionReason,
      lastValidatedAt: nowIso,
    };
  }

  // Ensure INTELLECT-4 / reasoning fallback chain includes fast model as backup #1
  if (
    assignments.fast.primaryModel &&
    assignments.reasoning.primaryModel &&
    assignments.fast.primaryModel !== assignments.reasoning.primaryModel &&
    assignments.reasoning.fallback1 !== assignments.fast.primaryModel
  ) {
    assignments.reasoning.fallback2 = assignments.reasoning.fallback1;
    assignments.reasoning.fallback1 = assignments.fast.primaryModel;
  }

  return {
    assignments,
    // Primary brain priority: INTELLECT-4 / Reasoning Brain first, Fast Primary as low-latency fallback
    primaryModel: assignments.reasoning.primaryModel ?? assignments.fast.primaryModel,
    reasoningModel: assignments.reasoning.primaryModel,
    fastModel: assignments.fast.primaryModel ?? assignments.reasoning.primaryModel,
    codingModel: assignments.coding.primaryModel,
    visionModel: assignments.vision.primaryModel,
    eligibleCount: eligible.length,
  };
}

/**
 * Retrieves the ordered [primary, fallback1, fallback2] candidate chain for a brain
 * strictly respecting Free-Only enforcement per individual model ID.
 */
export function getAssignedModelChain(
  scopeKey: string,
  brainId: BrainId,
  options?: { freeOnly?: boolean },
): {
  primary: string | null;
  fallbacks: string[];
  assignment: BrainModelAssignment;
} {
  const reg = getAiSystemRegistry(scopeKey);
  const assignment = reg.assignments[brainId] ?? reg.assignments.fast ?? reg.assignments.reasoning;
  const freeOnly = options?.freeOnly ?? reg.freeOnlyEnforced;

  const isFreeId = (id: string) => id === 'openrouter/free' || id.endsWith(':free');
  const allow = (id: string | null): id is string => {
    if (!id) return false;
    if (!freeOnly) return true;
    return isFreeId(id);
  };

  const primary = allow(assignment.primaryModel) ? assignment.primaryModel : null;
  const fallbacks: string[] = [];
  for (const cand of [assignment.fallback1, assignment.fallback2, 'openrouter/free']) {
    if (cand && cand !== primary && !fallbacks.includes(cand) && allow(cand)) {
      fallbacks.push(cand);
    }
  }
  return { primary, fallbacks: fallbacks.slice(0, 2), assignment };
}

/**
 * One-click autonomous reconfiguration:
 * 1. Validates OpenRouter API key via /api/v1/key
 * 2. Fetches live model catalog from OpenRouter
 * 3. Filters out paid, alias, and non-text models
 * 4. Evaluates & assigns all 12 specialist brains with 2 free fallbacks each
 * 5. Persists central registry & updates preferences with Free-Only enforced by default
 * 6. Optional quick connectivity probe on the fast model (never floods quota)
 */
export async function reconfigureAiSystem(
  scopeKey: string,
  options?: { runProbe?: boolean; forceCatalogRefresh?: boolean; freeOnly?: boolean },
): Promise<AiSystemRegistry> {
  const nowIso = new Date().toISOString();
  const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
  const prefs = getUserAiPreferences(scopeKey);
  const freeOnly =
    typeof options?.freeOnly === 'boolean'
      ? options.freeOnly
      : prefs.multiBrain.freeOnly !== false;

  if (!apiKey) {
    const empty: AiSystemRegistry = {
      version: 2,
      openRouterConnected: false,
      apiKeyValid: false,
      modelIntelligenceActive: false,
      freeOnlyEnforced: freeOnly,
      fallbackSystemActive: false,
      primaryModel: null,
      fastModel: null,
      visionModel: null,
      catalogTotal: 0,
      catalogFreeCount: 0,
      catalogFreeChatCount: 0,
      lastDiscoveryAt: nowIso,
      lastHealthCheckAt: nowIso,
      lastHealthStatus: 'unconfigured',
      lastHealthNote: 'Enter your OpenRouter API key to activate autonomous model discovery.',
      assignments: buildEmptyAssignments(),
      probeLatencyMs: null,
      probeModel: null,
      probeOk: null,
      probeError: null,
    };
    saveRegistryForScope(scopeKey, empty);
    return empty;
  }

  // Step 1: Validate key
  const keyCheck = await testOpenRouterConnection(apiKey);
  const apiKeyValid = keyCheck.ok;
  credentialVault.recordVerification(
    scopeKey,
    'openrouter',
    apiKeyValid,
    keyCheck.ok ? null : keyCheck.error.message,
  );

  // Step 2: Live model discovery
  const catalogRes = await fetchOpenRouterModels(options?.forceCatalogRefresh !== false, {
    apiKey,
    scopeKey,
  });

  if (!catalogRes.ok) {
    const prev = getAiSystemRegistry(scopeKey);
    const degraded: AiSystemRegistry = {
      ...prev,
      openRouterConnected: true,
      apiKeyValid,
      lastHealthCheckAt: nowIso,
      lastHealthStatus: 'degraded',
      lastHealthNote: catalogRes.error,
    };
    saveRegistryForScope(scopeKey, degraded);
    return degraded;
  }

  const catalog = catalogRes.models;
  const freeAll = catalog.filter((m) => m.isFree);
  const built = buildAutonomousAssignments({ catalog, freeOnly, validatedAtIso: nowIso });
  const mediaCapabilities = discoverMediaCapabilities(catalog);

  // Step 3: Optional single fast probe (respects key validity & rate limits)
  let probeLatencyMs: number | null = null;
  let probeModel: string | null = built.fastModel ?? built.primaryModel;
  let probeOk: boolean | null = null;
  let probeError: string | null = null;

  if (options?.runProbe && apiKeyValid && probeModel) {
    const probeStart = Date.now();
    const probeRes = await neuralRequestManager.execute({
      mode: 'chat',
      scopeKey,
      brainId: 'fast',
      apiKey,
      catalog,
      freeOnly,
      allowPaidFallback: false,
      candidateModels: [
        probeModel,
        ...(built.assignments.fast.fallback1 ? [built.assignments.fast.fallback1] : []),
      ],
      systemInstruction: 'Reply with OK only.',
      prompt: 'Health check',
      jsonMode: false,
      maxTokens: 24,
      reasoningEffort: 'none',
      timeoutMs: 12_000,
      purpose: 'health_probe',
    });
    probeLatencyMs = Date.now() - probeStart;
    probeOk = probeRes.ok;
    if (probeRes.ok) {
      probeModel = probeRes.model;
    } else {
      probeError = probeRes.error.message;
    }
  }

  const configuredCount = BRAIN_LIST.filter(
    (b) => built.assignments[b.id].primaryModel !== null,
  ).length;
  const fallbackReady = BRAIN_LIST.some(
    (b) => built.assignments[b.id].fallback1 !== null,
  );

  // Persist primary/fallback back into central preferences (preserving user's explicit freeOnly flag)
  if (built.primaryModel) {
    try {
      updateUserAiPreferences(scopeKey, {
        primaryModel: built.primaryModel,
        fallbackModel:
          built.assignments.reasoning.fallback1 ?? 'openrouter/free',
        allowPaidFallback: freeOnly ? false : prefs.allowPaidFallback,
        multiBrain: {
          autoRouting: true,
          routingMode: 'auto',
          freeOnly,
          allowPaidFallback: freeOnly ? false : prefs.allowPaidFallback,
          routingPriority: freeOnly ? 'free' : prefs.multiBrain.routingPriority,
        },
      });
    } catch {
      // Non-fatal
    }
  }

  const healthStatus: AiSystemRegistry['lastHealthStatus'] = !apiKeyValid
    ? 'unavailable'
    : configuredCount === BRAIN_LIST.length && (probeOk !== false)
      ? 'healthy'
      : configuredCount > 0
        ? 'degraded'
        : 'unavailable';

  const healthNote = !apiKeyValid
    ? keyCheck.ok
      ? null
      : keyCheck.error.message
    : probeOk === false
      ? `Assignments saved (${configuredCount}/${BRAIN_LIST.length} brains). Test probe noted: ${probeError ?? 'temporary error'}.`
      : `Autonomous configuration ready: ${configuredCount}/${BRAIN_LIST.length} brains assigned across ${built.eligibleCount} verified ${freeOnly ? 'free ' : ''}chat models.`;

  const registry: AiSystemRegistry = {
    version: 2,
    openRouterConnected: true,
    apiKeyValid,
    modelIntelligenceActive: built.eligibleCount > 0,
    freeOnlyEnforced: freeOnly,
    fallbackSystemActive: fallbackReady,
    primaryModel: built.primaryModel,
    reasoningModel: built.reasoningModel,
    fastModel: built.fastModel,
    codingModel: built.codingModel,
    visionModel: built.visionModel,
    catalogTotal: catalog.length,
    catalogFreeCount: freeAll.length,
    catalogFreeChatCount: built.eligibleCount,
    lastDiscoveryAt: nowIso,
    lastHealthCheckAt: nowIso,
    lastHealthStatus: healthStatus,
    lastHealthNote: healthNote,
    assignments: built.assignments,
    mediaCapabilities,
    manualPrimaryOverride: null,
    probeLatencyMs,
    probeModel,
    probeOk,
    probeError,
  };

  neuralRequestManager.setPrimaryModel(registry.primaryModel);
  saveRegistryForScope(scopeKey, registry);
  return registry;
}

/**
 * Validates and applies a user-selected manual primary model override.
 * Enforces Free-Only lock strictly unless the user explicitly allowed paid models.
 */
export async function setManualPrimaryModel(
  scopeKey: string,
  modelId: string,
): Promise<{ ok: true; registry: AiSystemRegistry } | { ok: false; status: number; error: string }> {
  const cleanId = modelId.trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: 'A valid model ID is required.' };
  }
  const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
  if (!apiKey) {
    return { ok: false, status: 503, error: 'OpenRouter API key is not configured.' };
  }
  const prefs = getUserAiPreferences(scopeKey);
  const freeOnly = prefs.multiBrain.freeOnly !== false && !prefs.multiBrain.allowPaidFallback;
  const catalogRes = await fetchOpenRouterModels(false, { apiKey, scopeKey });
  if (!catalogRes.ok) {
    return { ok: false, status: 502, error: catalogRes.error };
  }
  const found = catalogRes.models.find((m) => m.id === cleanId);
  if (!found) {
    return { ok: false, status: 404, error: `Model "${cleanId}" is not available in the live OpenRouter catalog.` };
  }
  if (found.supportsTextOutput === false) {
    return { ok: false, status: 400, error: `Model "${cleanId}" does not produce chat text output.` };
  }
  if (freeOnly && !found.isFree) {
    return {
      ok: false,
      status: 403,
      error: `Model "${cleanId}" is paid and blocked while Free-Only mode is enabled.`,
    };
  }

  const current = getAiSystemRegistry(scopeKey);
  const updatedAssignments = { ...current.assignments };
  if (updatedAssignments.reasoning) {
    const prevPrimary = updatedAssignments.reasoning.primaryModel;
    updatedAssignments.reasoning = {
      ...updatedAssignments.reasoning,
      primaryModel: found.id,
      fallback1:
        prevPrimary && prevPrimary !== found.id
          ? prevPrimary
          : updatedAssignments.reasoning.fallback1,
      isFree: found.isFree,
      supportsVision: found.supportsVision,
      supportsTools: found.supportsTools,
      supportsReasoning: found.supportsReasoning,
      supportsStructuredOutput: found.supportsStructuredOutput,
      status: 'configured',
      selectionReason: `Manually selected by user (${found.isFree ? 'free' : 'paid'}).`,
      lastValidatedAt: new Date().toISOString(),
    };
  }

  const updated: AiSystemRegistry = {
    ...current,
    primaryModel: found.id,
    reasoningModel: found.id,
    manualPrimaryOverride: found.id,
    assignments: updatedAssignments,
    lastHealthCheckAt: new Date().toISOString(),
    lastHealthNote: `Manual primary model active: ${found.id} (${found.isFree ? 'free' : 'paid'}).`,
  };
  neuralRequestManager.setPrimaryModel(found.id);
  updateUserAiPreferences(scopeKey, {
    primaryModel: found.id,
    multiBrain: {
      routingMode: 'manual',
      autoRouting: false,
      brainModels: { ...prefs.multiBrain.brainModels, reasoning: found.id },
    },
  });
  saveRegistryForScope(scopeKey, updated);
  return { ok: true, registry: updated };
}

/**
 * Restores the recommended autonomous JARVIS configuration:
 * clears manual overrides, locks Free-Only ON, disables paid fallback,
 * and re-discovers live models prioritizing INTELLECT-4 free.
 */
export async function restoreRecommendedConfiguration(
  scopeKey: string,
): Promise<AiSystemRegistry> {
  updateUserAiPreferences(scopeKey, {
    allowPaidFallback: false,
    multiBrain: {
      autoRouting: true,
      routingMode: 'auto',
      routingPriority: 'free',
      freeOnly: true,
      allowPaidFallback: false,
      brainModels: {},
    },
  });
  return reconfigureAiSystem(scopeKey, {
    runProbe: false,
    forceCatalogRefresh: true,
    freeOnly: true,
  });
}

/**
 * Lightweight background health check that verifies assigned models still exist
 * in the live catalog and quietly re-assigns replacements without interrupting chat.
 */
export async function runModelHealthCheck(scopeKey: string): Promise<AiSystemRegistry> {
  const current = getAiSystemRegistry(scopeKey);
  const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
  if (!apiKey) {
    return current;
  }

  const catalogRes = await fetchOpenRouterModels(true, { apiKey, scopeKey }).catch(() => null);
  if (!catalogRes || !catalogRes.ok) {
    const updated: AiSystemRegistry = {
      ...current,
      lastHealthCheckAt: new Date().toISOString(),
      lastHealthStatus: 'degraded',
      lastHealthNote: 'Could not refresh OpenRouter catalog during health check; keeping previous assignments.',
    };
    saveRegistryForScope(scopeKey, updated);
    return updated;
  }

  const ids = new Set(catalogRes.models.map((m) => m.id));
  const missingAny = BRAIN_LIST.some((b) => {
    const assigned = current.assignments[b.id]?.primaryModel;
    return !assigned || !ids.has(assigned);
  });

  if (missingAny || !current.modelIntelligenceActive) {
    return reconfigureAiSystem(scopeKey, { runProbe: false, forceCatalogRefresh: false });
  }

  const updated: AiSystemRegistry = {
    ...current,
    openRouterConnected: true,
    catalogTotal: catalogRes.models.length,
    catalogFreeCount: catalogRes.models.filter((m) => m.isFree).length,
    lastHealthCheckAt: new Date().toISOString(),
    lastHealthStatus: 'healthy',
    lastHealthNote: `All ${BRAIN_LIST.length} specialist brains verified present in live OpenRouter catalog.`,
  };
  saveRegistryForScope(scopeKey, updated);
  return updated;
}

export function startBackgroundHealthMonitor(getActiveScopes: () => string[]): void {
  if (healthMonitorTimer) return;
  healthMonitorTimer = setInterval(() => {
    const scopes = getActiveScopes();
    for (const scope of scopes) {
      void runModelHealthCheck(scope).catch(() => {});
    }
  }, HEALTH_CHECK_INTERVAL_MS);
  if (typeof healthMonitorTimer.unref === 'function') {
    healthMonitorTimer.unref();
  }
}

export function stopBackgroundHealthMonitor(): void {
  if (healthMonitorTimer) {
    clearInterval(healthMonitorTimer);
    healthMonitorTimer = null;
  }
}
