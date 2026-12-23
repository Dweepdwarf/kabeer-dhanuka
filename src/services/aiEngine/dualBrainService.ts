/**
 * JARVIS Dual-Brain Intelligence Service.
 *
 * Manages Online (OpenRouter live catalogue + NVIDIA Direct) and Offline
 * (Ollama / OpenAI-compatible llama.cpp) modes, config persistence (zero secrets),
 * real local runtime inspection, Ollama model lifecycle (pull/delete/verify),
 * hardware compatibility checks, and live fuzzy catalogue matching.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OpenRouterCatalogModel } from '../visionUnifiedClient.ts';

export type AiEngineMode = 'online' | 'offline' | 'auto';
export type SwitchConfirmPolicy = 'always' | 'ambiguous_only' | 'never_exact';
export type LocalRuntimeType = 'auto' | 'ollama' | 'openai-compat';

export const RECOMMENDED_OFFLINE_MODEL = 'qwen3.5:4b';
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

export interface DualBrainConfig {
  mode: AiEngineMode;
  offlineLock: boolean;
  defaultStartupMode: AiEngineMode;
  preferredOnlineModel: string;
  preferredOfflineModel: string;
  autoFallbackToOffline: boolean;
  confirmBeforeSwitch: SwitchConfirmPolicy;
  ollamaBaseUrl: string;
  openAiCompatBaseUrl: string;
  localRuntimeType: LocalRuntimeType;
  contextLength: number;
  temperature: number;
  gpuLayers: number; // -1 = auto GPU acceleration, 0 = CPU fallback
  updatedAtIso: string;
}

export interface LocalInstalledModel {
  name: string;
  sizeBytes: number;
  sizeGb: number;
  parameterSize: string | null;
  quantization: string | null;
  family: string | null;
  modifiedAt: string | null;
}

export interface LocalRunningModel {
  name: string;
  sizeVramBytes: number;
  sizeBytes: number;
  contextLength: number | null;
}

export interface LocalRuntimeHealth {
  reachable: boolean;
  runtime: 'ollama' | 'openai-compat' | 'none';
  baseUrl: string;
  version: string | null;
  installedModels: LocalInstalledModel[];
  runningModels: LocalRunningModel[];
  activeModelInstalled: boolean;
  recommendedModel: string;
  recommendedModelInstalled: boolean;
  compatibilityNote: string;
  hostRamTotalGb: number;
  hostRamFreeGb: number;
  error: string | null;
  checkedAtIso: string;
}

export interface CatalogMatchCandidate {
  id: string;
  name: string;
  provider: string;
  mode: 'online' | 'offline';
  score: number;
  isFree?: boolean;
  contextLength?: number | null;
  supportsVision?: boolean;
  description?: string;
}

export interface CatalogMatchResult {
  kind: 'exact' | 'single' | 'ambiguous' | 'not_found';
  query: string;
  mode: 'online' | 'offline';
  candidates: CatalogMatchCandidate[];
  message: string;
}

const CONFIG_PATH = path.resolve(process.cwd(), '.data', 'dual-brain-config.json');
const MODEL_TAG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{1,79}$/;

function defaultConfig(): DualBrainConfig {
  return {
    mode: 'online',
    offlineLock: false,
    defaultStartupMode: 'online',
    preferredOnlineModel: 'nvidia/nemotron-3.5-super-vl:free',
    preferredOfflineModel: RECOMMENDED_OFFLINE_MODEL,
    autoFallbackToOffline: true,
    confirmBeforeSwitch: 'ambiguous_only',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_URL,
    openAiCompatBaseUrl: process.env.QWEN_LOCAL_BASE_URL || '',
    localRuntimeType: 'auto',
    contextLength: 4096,
    temperature: 0.7,
    gpuLayers: -1,
    updatedAtIso: new Date().toISOString(),
  };
}

let cachedConfig: DualBrainConfig | null = null;

function sanitizeBaseUrl(raw: string): string | null {
  const clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function isValidLocalModelTag(tag: string): boolean {
  const clean = tag.trim();
  if (!clean || clean.includes('..') || clean.includes('://')) return false;
  return MODEL_TAG_RE.test(clean);
}

export function getDualBrainConfig(): DualBrainConfig {
  if (cachedConfig) return { ...cachedConfig };
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<DualBrainConfig>;
      const base = defaultConfig();
      cachedConfig = {
        ...base,
        ...parsed,
        mode:
          parsed.mode === 'online' || parsed.mode === 'offline' || parsed.mode === 'auto'
            ? parsed.mode
            : base.mode,
        defaultStartupMode:
          parsed.defaultStartupMode === 'online' ||
          parsed.defaultStartupMode === 'offline' ||
          parsed.defaultStartupMode === 'auto'
            ? parsed.defaultStartupMode
            : base.defaultStartupMode,
        confirmBeforeSwitch:
          parsed.confirmBeforeSwitch === 'always' ||
          parsed.confirmBeforeSwitch === 'ambiguous_only' ||
          parsed.confirmBeforeSwitch === 'never_exact'
            ? parsed.confirmBeforeSwitch
            : base.confirmBeforeSwitch,
        localRuntimeType:
          parsed.localRuntimeType === 'auto' ||
          parsed.localRuntimeType === 'ollama' ||
          parsed.localRuntimeType === 'openai-compat'
            ? parsed.localRuntimeType
            : base.localRuntimeType,
        contextLength: Math.max(1024, Math.min(32768, Number(parsed.contextLength) || base.contextLength)),
        temperature: Math.max(0, Math.min(2, typeof parsed.temperature === 'number' ? parsed.temperature : base.temperature)),
        gpuLayers: typeof parsed.gpuLayers === 'number' ? Math.max(-1, Math.min(120, Math.round(parsed.gpuLayers))) : -1,
        offlineLock: Boolean(parsed.offlineLock),
        autoFallbackToOffline:
          typeof parsed.autoFallbackToOffline === 'boolean'
            ? parsed.autoFallbackToOffline
            : base.autoFallbackToOffline,
      };
      return { ...cachedConfig };
    }
  } catch {
    // Fall back to safe defaults
  }
  cachedConfig = defaultConfig();
  return { ...cachedConfig };
}

export function updateDualBrainConfig(
  patch: Partial<DualBrainConfig>,
): { ok: true; config: DualBrainConfig } | { ok: false; error: string } {
  const current = getDualBrainConfig();
  const next: DualBrainConfig = { ...current };

  if (patch.mode !== undefined) {
    if (patch.mode !== 'online' && patch.mode !== 'offline' && patch.mode !== 'auto') {
      return { ok: false, error: 'mode must be online, offline, or auto.' };
    }
    next.mode = patch.mode;
  }
  if (patch.offlineLock !== undefined) {
    next.offlineLock = Boolean(patch.offlineLock);
    if (next.offlineLock) next.mode = 'offline';
  }
  if (patch.defaultStartupMode !== undefined) {
    if (
      patch.defaultStartupMode !== 'online' &&
      patch.defaultStartupMode !== 'offline' &&
      patch.defaultStartupMode !== 'auto'
    ) {
      return { ok: false, error: 'Invalid defaultStartupMode.' };
    }
    next.defaultStartupMode = patch.defaultStartupMode;
  }
  if (typeof patch.preferredOnlineModel === 'string' && patch.preferredOnlineModel.trim()) {
    next.preferredOnlineModel = patch.preferredOnlineModel.trim().slice(0, 120);
  }
  if (typeof patch.preferredOfflineModel === 'string' && patch.preferredOfflineModel.trim()) {
    if (!isValidLocalModelTag(patch.preferredOfflineModel)) {
      return { ok: false, error: 'Invalid local model tag format.' };
    }
    next.preferredOfflineModel = patch.preferredOfflineModel.trim();
  }
  if (typeof patch.autoFallbackToOffline === 'boolean') {
    next.autoFallbackToOffline = patch.autoFallbackToOffline;
  }
  if (patch.confirmBeforeSwitch !== undefined) {
    if (
      patch.confirmBeforeSwitch !== 'always' &&
      patch.confirmBeforeSwitch !== 'ambiguous_only' &&
      patch.confirmBeforeSwitch !== 'never_exact'
    ) {
      return { ok: false, error: 'Invalid confirmBeforeSwitch value.' };
    }
    next.confirmBeforeSwitch = patch.confirmBeforeSwitch;
  }
  if (typeof patch.ollamaBaseUrl === 'string') {
    const clean = sanitizeBaseUrl(patch.ollamaBaseUrl);
    if (clean === null || !clean) {
      return { ok: false, error: 'Invalid Ollama URL. Use http:// or https:// without credentials.' };
    }
    next.ollamaBaseUrl = clean;
  }
  if (typeof patch.openAiCompatBaseUrl === 'string') {
    const clean = sanitizeBaseUrl(patch.openAiCompatBaseUrl);
    if (clean === null) {
      return { ok: false, error: 'Invalid llama.cpp / OpenAI-compatible URL.' };
    }
    next.openAiCompatBaseUrl = clean;
  }
  if (patch.localRuntimeType !== undefined) {
    if (
      patch.localRuntimeType !== 'auto' &&
      patch.localRuntimeType !== 'ollama' &&
      patch.localRuntimeType !== 'openai-compat'
    ) {
      return { ok: false, error: 'Invalid localRuntimeType.' };
    }
    next.localRuntimeType = patch.localRuntimeType;
  }
  if (patch.contextLength !== undefined) {
    const n = Math.round(Number(patch.contextLength));
    if (!Number.isFinite(n) || n < 1024 || n > 32768) {
      return { ok: false, error: 'contextLength must be between 1024 and 32768.' };
    }
    next.contextLength = n;
  }
  if (patch.temperature !== undefined) {
    const t = Number(patch.temperature);
    if (!Number.isFinite(t) || t < 0 || t > 2) {
      return { ok: false, error: 'temperature must be between 0 and 2.' };
    }
    next.temperature = Number(t.toFixed(2));
  }
  if (patch.gpuLayers !== undefined) {
    const g = Math.round(Number(patch.gpuLayers));
    if (!Number.isFinite(g) || g < -1 || g > 120) {
      return { ok: false, error: 'gpuLayers must be -1 (auto) or 0..120.' };
    }
    next.gpuLayers = g;
  }

  next.updatedAtIso = new Date().toISOString();
  cachedConfig = next;
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Keep updated in-memory config even if disk is read-only
  }
  return { ok: true, config: { ...next } };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const caller = init.signal;
  const onAbort = () => controller.abort();
  caller?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', onAbort);
  }
}

export function buildHardwareCompatibilityNote(totalRamGb: number): string {
  if (totalRamGb >= 14) {
    return 'Recommended: qwen3.5:4b (4-bit ~3.0 GB). Fits RTX 3050 6GB VRAM comfortably at 4096 context length with CPU fallback.';
  }
  if (totalRamGb >= 7) {
    return 'Host RAM is moderate. Keep context length at 2048–4096 tokens when running qwen3.5:4b.';
  }
  return `Host RAM is ${totalRamGb} GB — qwen3.5:4b (4-bit ~3.0 GB) is designed for laptops with ≥6GB VRAM / 16GB RAM. Run Ollama on your desktop PC for smooth performance.`;
}

export async function getLocalRuntimeHealth(timeoutMs = 1200): Promise<LocalRuntimeHealth> {
  const cfg = getDualBrainConfig();
  const checkedAtIso = new Date().toISOString();
  const hostRamTotalGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const hostRamFreeGb = Number((os.freemem() / 1024 ** 3).toFixed(1));
  const compatibilityNote = buildHardwareCompatibilityNote(hostRamTotalGb);

  // 1. Check Ollama native API (unless explicitly locked to openai-compat)
  if (cfg.localRuntimeType !== 'openai-compat') {
    try {
      const tagsRes = await fetchWithTimeout(`${cfg.ollamaBaseUrl}/api/tags`, { method: 'GET' }, timeoutMs);
      if (tagsRes.ok) {
        const tagsJson = (await tagsRes.json()) as {
          models?: Array<{
            name?: string;
            size?: number;
            modified_at?: string;
            details?: { parameter_size?: string; quantization_level?: string; family?: string };
          }>;
        };
        const installedModels: LocalInstalledModel[] = (tagsJson.models ?? [])
          .filter((m) => typeof m.name === 'string' && m.name.trim().length > 0)
          .map((m) => {
            const bytes = typeof m.size === 'number' ? m.size : 0;
            return {
              name: m.name!,
              sizeBytes: bytes,
              sizeGb: Number((bytes / 1024 ** 3).toFixed(2)),
              parameterSize: m.details?.parameter_size ?? null,
              quantization: m.details?.quantization_level ?? null,
              family: m.details?.family ?? null,
              modifiedAt: m.modified_at ?? null,
            };
          });

        let version: string | null = null;
        let runningModels: LocalRunningModel[] = [];
        const [verRes, psRes] = await Promise.all([
          fetchWithTimeout(`${cfg.ollamaBaseUrl}/api/version`, { method: 'GET' }, 700).catch(() => null),
          fetchWithTimeout(`${cfg.ollamaBaseUrl}/api/ps`, { method: 'GET' }, 700).catch(() => null),
        ]);
        if (verRes?.ok) {
          const v = (await verRes.json().catch(() => ({}))) as { version?: string };
          version = v.version ?? null;
        }
        if (psRes?.ok) {
          const p = (await psRes.json().catch(() => ({}))) as {
            models?: Array<{ name?: string; size?: number; size_vram?: number; context_length?: number }>;
          };
          runningModels = (p.models ?? [])
            .filter((m) => typeof m.name === 'string')
            .map((m) => ({
              name: m.name!,
              sizeVramBytes: typeof m.size_vram === 'number' ? m.size_vram : 0,
              sizeBytes: typeof m.size === 'number' ? m.size : 0,
              contextLength: typeof m.context_length === 'number' ? m.context_length : null,
            }));
        }

        return {
          reachable: true,
          runtime: 'ollama',
          baseUrl: cfg.ollamaBaseUrl,
          version,
          installedModels,
          runningModels,
          activeModelInstalled: installedModels.some((m) => m.name === cfg.preferredOfflineModel),
          recommendedModel: RECOMMENDED_OFFLINE_MODEL,
          recommendedModelInstalled: installedModels.some((m) =>
            m.name.toLowerCase().startsWith('qwen3.5:4b'),
          ),
          compatibilityNote,
          hostRamTotalGb,
          hostRamFreeGb,
          error: null,
          checkedAtIso,
        };
      }
    } catch {
      // Fall through to OpenAI-compatible check
    }
  }

  // 2. Check optional OpenAI-compatible runtime (llama.cpp server / LM Studio)
  if (cfg.openAiCompatBaseUrl && cfg.localRuntimeType !== 'ollama') {
    try {
      const res = await fetchWithTimeout(`${cfg.openAiCompatBaseUrl}/v1/models`, { method: 'GET' }, timeoutMs);
      if (res.ok) {
        const json = (await res.json()) as { data?: Array<{ id?: string }> };
        const installedModels: LocalInstalledModel[] = (json.data ?? [])
          .filter((m) => typeof m.id === 'string' && m.id.trim().length > 0)
          .map((m) => ({
            name: m.id!,
            sizeBytes: 0,
            sizeGb: 0,
            parameterSize: null,
            quantization: null,
            family: null,
            modifiedAt: null,
          }));
        return {
          reachable: true,
          runtime: 'openai-compat',
          baseUrl: cfg.openAiCompatBaseUrl,
          version: null,
          installedModels,
          runningModels: [],
          activeModelInstalled: installedModels.some((m) => m.name === cfg.preferredOfflineModel),
          recommendedModel: RECOMMENDED_OFFLINE_MODEL,
          recommendedModelInstalled: installedModels.some((m) => /qwen3\.5.*4b/i.test(m.name)),
          compatibilityNote,
          hostRamTotalGb,
          hostRamFreeGb,
          error: null,
          checkedAtIso,
        };
      }
    } catch {
      // Fall through to unreachable status
    }
  }

  return {
    reachable: false,
    runtime: 'none',
    baseUrl: cfg.localRuntimeType === 'openai-compat' && cfg.openAiCompatBaseUrl
      ? cfg.openAiCompatBaseUrl
      : cfg.ollamaBaseUrl,
    version: null,
    installedModels: [],
    runningModels: [],
    activeModelInstalled: false,
    recommendedModel: RECOMMENDED_OFFLINE_MODEL,
    recommendedModelInstalled: false,
    compatibilityNote,
    hostRamTotalGb,
    hostRamFreeGb,
    error: `Local AI runtime is not reachable at ${cfg.ollamaBaseUrl}. Install Ollama on Windows and run: ollama pull ${RECOMMENDED_OFFLINE_MODEL}`,
    checkedAtIso,
  };
}

/**
 * Pure fuzzy matcher against a live OpenRouter catalogue or installed local models.
 * NEVER fabricates model IDs — returns `not_found` when a requested version
 * (e.g. "Sonnet 6") does not exist in the real catalogue.
 */
export function matchModelsInCatalog(
  query: string,
  onlineModels: OpenRouterCatalogModel[],
  localModels: string[],
  mode: 'online' | 'offline',
): CatalogMatchResult {
  const clean = query.trim();
  const qLower = clean.toLowerCase();

  if (!clean) {
    return {
      kind: 'not_found',
      query: clean,
      mode,
      candidates: [],
      message: `Please specify which ${mode === 'online' ? 'OpenRouter' : 'offline local'} model you want to use.`,
    };
  }

  if (mode === 'offline') {
    const exact = localModels.find((m) => m.toLowerCase() === qLower);
    if (exact) {
      return {
        kind: 'exact',
        query: clean,
        mode: 'offline',
        candidates: [{ id: exact, name: exact, provider: 'ollama-local', mode: 'offline', score: 100 }],
        message: `Found exact local model ${exact}.`,
      };
    }
    const tokens = qLower.split(/[\s:/-]+/).filter(Boolean);
    const scored = localModels
      .map((name) => {
        const lower = name.toLowerCase();
        let score = 0;
        if (lower.includes(qLower)) score += 60;
        for (const t of tokens) {
          if (lower.includes(t)) score += 20;
        }
        return { name, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      return {
        kind: 'not_found',
        query: clean,
        mode: 'offline',
        candidates: localModels.slice(0, 5).map((id) => ({
          id,
          name: id,
          provider: 'ollama-local',
          mode: 'offline',
          score: 0,
        })),
        message: localModels.length === 0
          ? `No local models are installed yet. Pull ${RECOMMENDED_OFFLINE_MODEL} in Settings → AI Engine first.`
          : `No installed local model matches "${clean}". Installed: ${localModels.slice(0, 5).join(', ')}.`,
      };
    }
    const candidates: CatalogMatchCandidate[] = scored.slice(0, 5).map((s) => ({
      id: s.name,
      name: s.name,
      provider: 'ollama-local',
      mode: 'offline',
      score: s.score,
    }));
    const single = candidates.length === 1 || (candidates.length > 1 && candidates[0].score >= candidates[1].score + 30);
    return {
      kind: single ? 'single' : 'ambiguous',
      query: clean,
      mode: 'offline',
      candidates,
      message: single
        ? `Matched local model ${candidates[0].id}.`
        : `Multiple local models match "${clean}": ${candidates.map((c) => c.id).join(', ')}.`,
    };
  }

  // Online live OpenRouter matching
  const exact = onlineModels.find((m) => m.id.toLowerCase() === qLower);
  if (exact) {
    return {
      kind: 'exact',
      query: clean,
      mode: 'online',
      candidates: [
        {
          id: exact.id,
          name: exact.name,
          provider: exact.provider,
          mode: 'online',
          score: 100,
          isFree: exact.isFree,
          contextLength: exact.contextLength,
          supportsVision: exact.supportsVision,
          description: exact.description,
        },
      ],
      message: `Found exact OpenRouter model ${exact.id}.`,
    };
  }

  // Extract explicit version numbers requested by user (e.g. "sonnet 6" -> ["6"])
  const requestedVersions = Array.from(qLower.matchAll(/\b(\d+(?:\.\d+)?)\b/g)).map((m) => m[1]);
  const tokens = qLower
    .replace(/^(?:the|use|switch to|model)\s+/i, '')
    .split(/[\s:/,_()-]+/)
    .filter((t) => t.length >= 2 && t !== 'live' && t !== 'model' && t !== 'online' && t !== 'ai');

  const scored: CatalogMatchCandidate[] = onlineModels
    .map((m): CatalogMatchCandidate | null => {
      const idL = m.id.toLowerCase();
      const nameL = m.name.toLowerCase();
      const haystack = `${idL} ${nameL} ${m.provider.toLowerCase()}`;
      let score = 0;

      // Strictly penalize/drop if user demanded a specific major version (e.g. "sonnet 6") that isn't present
      for (const ver of requestedVersions) {
        const verRe = new RegExp(`(^|[^0-9.])${ver.replace('.', '\\.')}([^0-9]|$)`);
        if (!verRe.test(idL) && !verRe.test(nameL)) {
          return null;
        }
        score += 35;
      }

      if (idL.includes(qLower) || nameL.includes(qLower)) score += 55;
      const keywordTokens = tokens.filter((t) => !/^\d+(?:\.\d+)?$/.test(t));
      let tokenHits = 0;
      let keywordHits = 0;
      for (const t of tokens) {
        if (haystack.includes(t)) {
          tokenHits++;
          if (!/^\d+(?:\.\d+)?$/.test(t)) keywordHits++;
          score += idL.includes(t) ? 24 : 18;
        }
      }
      if (keywordTokens.length > 0 && keywordHits === 0) return null;
      if (tokens.length > 0 && tokenHits === 0 && score === 0) return null;
      if (tokens.length > 0 && tokenHits === tokens.length) score += 20;

      // Slight preference for chat-capable / newer / non-preview variants
      if (/\b(chat|instruct|sonnet|gpt-4|gpt-5)\b/i.test(idL)) score += 4;
      if (/:free$/i.test(idL)) score += 2;
      if (m.contextLength && m.contextLength >= 32000) score += 2;

      return {
        id: m.id,
        name: m.name,
        provider: m.provider,
        mode: 'online',
        score,
        isFree: m.isFree,
        contextLength: m.contextLength,
        supportsVision: m.supportsVision,
        description: m.description,
      };
    })
    .filter((x): x is CatalogMatchCandidate => x !== null && x.score >= 22)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      kind: 'not_found',
      query: clean,
      mode: 'online',
      candidates: [],
      message: requestedVersions.length > 0
        ? `No model matching "${clean}" exists in your live OpenRouter catalogue.`
        : `No matching model found for "${clean}" in your live OpenRouter catalogue.`,
    };
  }

  const top = scored.slice(0, 6);
  const fullTokenMatches = top.filter((c) => {
    const hay = `${c.id.toLowerCase()} ${c.name.toLowerCase()} ${c.provider.toLowerCase()}`;
    return tokens.length > 0 && tokens.every((t) => hay.includes(t));
  });
  const unambiguous =
    top.length === 1 ||
    (requestedVersions.length === 0 &&
      fullTokenMatches.length <= 1 &&
      top[0].score >= top[1].score + 38);

  return {
    kind: unambiguous ? 'single' : 'ambiguous',
    query: clean,
    mode: 'online',
    candidates: top,
    message: unambiguous
      ? `Closest match in live OpenRouter catalogue: ${top[0].name} (${top[0].id}).`
      : `Found ${top.length} matching models for "${clean}". Please pick one to confirm.`,
  };
}

/**
 * Deletes an installed model from Ollama using validated model tag.
 */
export async function deleteOllamaModel(modelTag: string): Promise<{ ok: boolean; error?: string }> {
  if (!isValidLocalModelTag(modelTag)) {
    return { ok: false, error: 'Invalid model tag.' };
  }
  const cfg = getDualBrainConfig();
  try {
    const res = await fetchWithTimeout(
      `${cfg.ollamaBaseUrl}/api/delete`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelTag.trim() }),
      },
      10_000,
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, error: txt || `Ollama delete failed (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to reach Ollama.' };
  }
}

/**
 * Runs a real local chat turn strictly offline against Ollama or llama.cpp OpenAI-compat endpoint.
 * NEVER touches any online API provider.
 */
export async function runLocalOfflineChat(params: {
  model?: string;
  systemInstruction?: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  prompt: string;
  signal?: AbortSignal;
}): Promise<
  | { ok: true; text: string; model: string; runtime: 'ollama' | 'openai-compat'; elapsedMs: number; local: true }
  | { ok: false; status: number; code: string; error: string }
> {
  const cfg = getDualBrainConfig();
  const health = await getLocalRuntimeHealth(1500);
  if (!health.reachable || health.runtime === 'none') {
    return {
      ok: false,
      status: 503,
      code: 'LOCAL_RUNTIME_OFFLINE',
      error: health.error || 'Local offline runtime is not running.',
    };
  }

  const targetModel = (params.model || cfg.preferredOfflineModel).trim();
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  if (params.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: params.systemInstruction.trim() });
  }
  for (const h of params.history.slice(-12)) {
    messages.push({ role: h.role, content: h.content });
  }
  messages.push({ role: 'user', content: params.prompt });

  const startMs = Date.now();
  try {
    if (health.runtime === 'ollama') {
      const res = await fetchWithTimeout(
        `${health.baseUrl}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: targetModel,
            messages,
            stream: false,
            options: {
              num_ctx: cfg.contextLength,
              temperature: cfg.temperature,
              num_gpu: cfg.gpuLayers === -1 ? undefined : cfg.gpuLayers,
            },
          }),
          signal: params.signal,
        },
        90_000,
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          code: 'OLLAMA_CHAT_ERROR',
          error: errText || `Ollama returned HTTP ${res.status}.`,
        };
      }
      const json = (await res.json()) as { message?: { content?: string } };
      const text = (json.message?.content ?? '').trim();
      if (!text) {
        return { ok: false, status: 502, code: 'LOCAL_EMPTY_REPLY', error: 'Local model returned an empty reply.' };
      }
      return {
        ok: true,
        text,
        model: targetModel,
        runtime: 'ollama',
        elapsedMs: Date.now() - startMs,
        local: true,
      };
    }

    // OpenAI-compatible local runtime (llama.cpp server / LM Studio)
    const res = await fetchWithTimeout(
      `${health.baseUrl}/v1/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel,
          messages,
          stream: false,
          temperature: cfg.temperature,
        }),
        signal: params.signal,
      },
      90_000,
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        code: 'LOCAL_OPENAI_COMPAT_ERROR',
        error: errText || `Local server returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = (json.choices?.[0]?.message?.content ?? '').trim();
    if (!text) {
      return { ok: false, status: 502, code: 'LOCAL_EMPTY_REPLY', error: 'Local model returned an empty reply.' };
    }
    return {
      ok: true,
      text,
      model: targetModel,
      runtime: 'openai-compat',
      elapsedMs: Date.now() - startMs,
      local: true,
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      code: 'LOCAL_RUNTIME_UNREACHABLE',
      error: err instanceof Error ? err.message : 'Unable to reach local runtime.',
    };
  }
}
