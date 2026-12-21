import { authFetch } from '../lib/firebase';
import type { EncryptedVaultBundle, VaultStatusSummary } from './encryptedVault';
import { createStreamingReplyFilter, extractCleanAssistantReply } from './responseSanitizer';

export interface BrainSpecDto {
  id: string;
  index: number;
  name: string;
  role: string;
  isExtra?: boolean;
  phase1Active: boolean;
  privacy: 'local_only' | 'hosted_ok_public' | 'ask_before_private';
  localOnly: boolean;
  allowPaid: boolean;
  temperature: number;
  ttftTimeoutMs: number;
  primaryModel: string;
  fallbackModels: string[];
  localFallback: string | null;
  systemPrompt: string;
  dataPolicyNote?: string;
  discoveredFree?: boolean;
}

export interface DiscoverySnapshotDto {
  lastCheckedAt: string | null;
  nextDueAt: string | null;
  sourceUrl: string;
  totalCatalogModels: number;
  freeModelCount: number;
  freeModels: Array<{
    id: string;
    name: string;
    provider: string;
    contextLength: number;
    dataPolicyNote: string;
    verifiedAt: string;
  }>;
  error: string | null;
  spendCapUsd: number;
}

export interface BrainsV2Response {
  ok: boolean;
  version: number;
  spendCapUsd: number;
  updatedAt: string;
  discovery: DiscoverySnapshotDto;
  brains: BrainSpecDto[];
  cache: { memoryEntries: number; sqliteEntries: number };
}

export interface LatencyRecordDto {
  id: string;
  timestamp: string;
  task: string;
  brain: string;
  model: string;
  routeMs: number;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  fastPath: boolean;
  fallbackUsed: boolean;
  error: string | null;
}

export interface LatencySummaryDto {
  totalRequests: number;
  avgRouteMs: number;
  avgFirstTokenMs: number;
  avgTotalMs: number;
  p95FirstTokenMs: number;
  slowestStage: 'route' | 'first_token' | 'generation' | 'none';
  slowestStageAvgMs: number;
  cacheHitRate: number;
  fastPathCount: number;
  errorCount: number;
  recent: LatencyRecordDto[];
}

export interface AuditLogDto {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: string;
  message: string;
  meta: Record<string, string | number | boolean | null>;
}

export interface StreamMetaEvent {
  task: string;
  brain: string;
  brainName?: string;
  confidence?: number;
  fallback?: string;
  fastPath: boolean;
  routeMs: number;
  method?: string;
  model?: string;
  firstTokenMs?: number;
  totalMs?: number;
  cacheHit?: boolean;
  cacheSource?: string;
  fallbackUsed?: boolean;
  action?: {
    type: string;
    colors?: string[];
    label?: string;
    isGradient?: boolean;
    direction?: 'in' | 'out' | 'reset';
    amount?: number;
    state?: string;
    text?: string;
  } | null;
  emotionState?: {
    detectedUserEmotion?: string;
    conversationalIntention?: string;
    sphereExpression?: string;
    secondaryEmotions?: string[];
    confidence?: number;
    reason?: string;
  };
}

export async function fetchBrainsV2(): Promise<BrainsV2Response> {
  const res = await authFetch('/api/v2/brains');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as BrainsV2Response;
}

export async function updateBrainV2(
  id: string,
  patch: Partial<Pick<BrainSpecDto, 'primaryModel' | 'fallbackModels' | 'temperature' | 'ttftTimeoutMs' | 'allowPaid' | 'localOnly' | 'systemPrompt'>>,
): Promise<BrainSpecDto> {
  const res = await authFetch(`/api/v2/brains/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as { ok: boolean; brain?: BrainSpecDto; error?: string };
  if (!res.ok || !data.ok || !data.brain) throw new Error(data.error || `HTTP ${res.status}`);
  return data.brain;
}

export async function triggerBrainDiscoveryV2(): Promise<{ ok: boolean; discovery: DiscoverySnapshotDto }> {
  const res = await authFetch('/api/v2/brains/discover', { method: 'POST' });
  return (await res.json()) as { ok: boolean; discovery: DiscoverySnapshotDto };
}

export async function fetchLatencyV2(limit = 40): Promise<{ summary: LatencySummaryDto; cache: { memoryEntries: number; sqliteEntries: number } }> {
  const res = await authFetch(`/api/v2/latency?limit=${limit}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    ok: boolean;
    summary: LatencySummaryDto;
    cache: { memoryEntries: number; sqliteEntries: number };
  };
  return { summary: data.summary, cache: data.cache };
}

export async function clearLatencyV2(): Promise<void> {
  await authFetch('/api/v2/latency', { method: 'DELETE' });
}

export async function clearCacheV2(): Promise<void> {
  await authFetch('/api/v2/cache', { method: 'DELETE' });
}

export async function fetchLogsV2(limit = 100, category?: string): Promise<AuditLogDto[]> {
  const q = category ? `&category=${encodeURIComponent(category)}` : '';
  const res = await authFetch(`/api/v2/logs?limit=${limit}${q}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { ok: boolean; logs: AuditLogDto[] };
  return data.logs ?? [];
}

export async function testOpenRouterKeyV2(apiKey?: string): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const res = await authFetch('/api/v2/openrouter/test', {
    method: 'POST',
    body: JSON.stringify({ apiKey: apiKey ?? '' }),
  });
  return (await res.json()) as { ok: boolean; message: string; latencyMs: number };
}

export async function fetchVaultStatusV2(): Promise<VaultStatusSummary> {
  const res = await authFetch('/api/v2/vault/status');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { ok: boolean; vault: VaultStatusSummary };
  return data.vault;
}

export async function initVaultV2(input: {
  openRouterApiKey: string;
  neonDatabaseUrl: string;
}): Promise<{ vault: VaultStatusSummary; recoveryPhrase: string; encryptedBundle: EncryptedVaultBundle }> {
  const res = await authFetch('/api/v2/vault/init', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    ok: boolean;
    vault?: VaultStatusSummary;
    recoveryPhrase?: string;
    encryptedBundle?: EncryptedVaultBundle;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.vault || !data.recoveryPhrase || !data.encryptedBundle) {
    throw new Error(data.error || 'Vault initialization failed.');
  }
  return { vault: data.vault, recoveryPhrase: data.recoveryPhrase, encryptedBundle: data.encryptedBundle };
}

export async function exportEncryptedVaultV2(): Promise<EncryptedVaultBundle> {
  const res = await authFetch('/api/v2/vault/encrypt-export', { method: 'POST' });
  const data = (await res.json()) as { ok: boolean; encryptedBundle?: EncryptedVaultBundle; error?: string };
  if (!res.ok || !data.ok || !data.encryptedBundle) {
    throw new Error(data.error || 'Vault export failed.');
  }
  return data.encryptedBundle;
}

export async function restoreVaultV2(input: {
  recoveryPhrase: string;
  encryptedBundle?: EncryptedVaultBundle;
}): Promise<VaultStatusSummary> {
  const res = await authFetch('/api/v2/vault/restore', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as { ok: boolean; vault?: VaultStatusSummary; error?: string };
  if (!res.ok || !data.ok || !data.vault) {
    throw new Error(data.error || 'Vault restore failed.');
  }
  return data.vault;
}

export async function rotateVaultV2(input: {
  openRouterApiKey?: string;
  neonDatabaseUrl?: string;
  recoveryPhrase?: string;
}): Promise<{ vault: VaultStatusSummary; recoveryPhrase: string; encryptedBundle: EncryptedVaultBundle }> {
  const res = await authFetch('/api/v2/vault/rotate', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    ok: boolean;
    vault?: VaultStatusSummary;
    recoveryPhrase?: string;
    encryptedBundle?: EncryptedVaultBundle;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.vault || !data.recoveryPhrase || !data.encryptedBundle) {
    throw new Error(data.error || 'Key rotation failed.');
  }
  return { vault: data.vault, recoveryPhrase: data.recoveryPhrase, encryptedBundle: data.encryptedBundle };
}

export async function streamChatV2(
  input: {
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    isPrivate?: boolean;
    privateApproved?: boolean;
    useLlmRouter?: boolean;
    useCache?: boolean;
    viaVoice?: boolean;
    language?: string;
    detectedUserEmotion?: string;
    conversationalIntention?: string;
    sphereExpression?: string;
    cameraState?: 'active' | 'inactive' | 'paused' | 'error' | 'unknown';
    localVisionContext?: string;
    visualContextAgeMs?: number | null;
    activeDetectors?: string[];
    attachments?: Array<{
      kind: 'image' | 'screenshot' | 'document_image' | 'video_url';
      dataUrlOrUrl: string;
      mimeType?: string;
      label?: string;
    }>;
    signal?: AbortSignal;
  },
  callbacks: {
    onRoute?: (meta: StreamMetaEvent) => void;
    onToken: (delta: string) => void;
    onDone?: (meta: StreamMetaEvent) => void;
  },
): Promise<{ text: string; doneMeta: StreamMetaEvent | null }> {
  const res = await authFetch('/api/v2/chat/stream', {
    method: 'POST',
    body: JSON.stringify({
      message: input.message,
      history: input.history,
      isPrivate: input.isPrivate,
      privateApproved: input.privateApproved,
      useLlmRouter: input.useLlmRouter,
      useCache: input.useCache,
      viaVoice: input.viaVoice,
      language: input.language,
      detectedUserEmotion: input.detectedUserEmotion,
      conversationalIntention: input.conversationalIntention,
      sphereExpression: input.sphereExpression,
      cameraState: input.cameraState,
      localVisionContext: input.localVisionContext,
      visualContextAgeMs: input.visualContextAgeMs,
      activeDetectors: input.activeDetectors,
      attachments: input.attachments,
    }),
    signal: input.signal,
  });

  if (!res.ok) {
    throw new Error(`Streaming endpoint failed (HTTP ${res.status}).`);
  }
  if (!res.body) {
    throw new Error('Streaming response body was empty.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const filter = createStreamingReplyFilter();
  let buffer = '';
  let currentEvent = 'message';
  let fullText = '';
  let doneMeta: StreamMetaEvent | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      let dataLine = '';
      currentEvent = 'message';
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(dataLine) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (currentEvent === 'route') {
        callbacks.onRoute?.(parsed as unknown as StreamMetaEvent);
      } else if (currentEvent === 'token') {
        const rawDelta = typeof parsed.delta === 'string' ? parsed.delta : '';
        if (rawDelta) {
          const cleanDelta = filter.push(rawDelta);
          if (cleanDelta) {
            fullText += cleanDelta;
            callbacks.onToken(cleanDelta);
          }
        }
      } else if (currentEvent === 'done') {
        const tail = filter.flush();
        if (tail) {
          fullText += tail;
          callbacks.onToken(tail);
        }
        doneMeta = parsed as unknown as StreamMetaEvent;
        callbacks.onDone?.(doneMeta);
      } else if (currentEvent === 'error') {
        throw new Error(typeof parsed.error === 'string' ? parsed.error : 'Streaming error.');
      }
    }
  }

  const tail = filter.flush();
  if (tail) {
    fullText += tail;
    callbacks.onToken(tail);
  }
  const finalClean = extractCleanAssistantReply(fullText).reply;
  return { text: finalClean || fullText, doneMeta };
}

export const LAST_BRAIN_STORAGE_KEY = 'jarvis.lastBrain.v1';

export function saveLastBrainInfo(info: {
  brain: string;
  brainName?: string;
  model?: string;
  task: string;
  routeMs: number;
  firstTokenMs?: number;
  totalMs?: number;
  fastPath: boolean;
  cacheHit?: boolean;
  timestamp: string;
}): void {
  try {
    window.localStorage.setItem(LAST_BRAIN_STORAGE_KEY, JSON.stringify(info));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastBrainInfo(): {
  brain: string;
  brainName?: string;
  model?: string;
  task: string;
  routeMs: number;
  firstTokenMs?: number;
  totalMs?: number;
  fastPath: boolean;
  cacheHit?: boolean;
  timestamp: string;
} | null {
  try {
    const raw = window.localStorage.getItem(LAST_BRAIN_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
