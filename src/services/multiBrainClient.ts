import { optionalAuthHeaders } from '../lib/firebase';
import type {
  AiSystemRegistry,
  BrainDefinition,
  BrainId,
  DynamicRoutingDecision,
  MultiBrainPreferences,
  MultiBrainTrace,
  NeuralManagerSnapshot,
  OrchestrationStage,
  PerformanceTelemetrySnapshot,
  SwitchHistoryEntry,
  ToolDefinition,
  VoiceCommandResult,
} from '../types/multiBrain';
import type { OsActionKind, OsActionResponse, OsBridgeStatus } from './desktopBridge';
import type { OpenRouterModelInfo } from './modelManager';

async function getHeaders(): Promise<Record<string, string>> {
  try {
    return await optionalAuthHeaders();
  } catch {
    return {};
  }
}

export interface MultiBrainOverviewResponse {
  ok: boolean;
  openRouterConfigured: boolean;
  brains: BrainDefinition[];
  tools: ToolDefinition[];
  preferences: MultiBrainPreferences;
  defaultModel: string;
  fallbackModel: string;
  aiSystem?: AiSystemRegistry;
  osBridge?: OsBridgeStatus;
  catalogSummary: {
    total: number;
    freeCount: number;
    paidCount: number;
    visionCount: number;
    reasoningCount: number;
    providers: string[];
    cached: boolean;
    error: string | null;
  };
  models: OpenRouterModelInfo[];
  switchHistory: SwitchHistoryEntry[];
  recentTraces: MultiBrainTrace[];
  activeTasks: Array<{
    requestId: string;
    primaryBrain: BrainId;
    stage: OrchestrationStage;
    description: string;
    elapsedMs: number;
  }>;
  reliability: Record<
    string,
    {
      attempts: number;
      failures: number;
      rateLimits: number;
      avgLatencyMs: number;
      lastErrorAtMs: number | null;
      lastErrorCode?: string;
    }
  >;
}

export interface RoutePreviewResponse {
  ok: boolean;
  decision: DynamicRoutingDecision & {
    primaryBrainName: string;
    collaboratingBrainNames: string[];
  };
  catalogCount: number;
}

export async function fetchMultiBrainOverview(
  refresh = false,
): Promise<MultiBrainOverviewResponse> {
  const headers = await getHeaders();
  const res = await fetch(`/api/multi-brain/overview${refresh ? '?refresh=1' : ''}`, { headers });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Failed to load Multi-Brain overview.',
    );
  }
  return payload as unknown as MultiBrainOverviewResponse;
}

export async function saveMultiBrainPreferences(
  patch: Partial<MultiBrainPreferences>,
): Promise<{ ok: boolean; preferences: MultiBrainPreferences; allowPaidFallback: boolean }> {
  const headers = await getHeaders();
  const res = await fetch('/api/multi-brain/preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(patch),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Failed to save routing preferences.',
    );
  }
  return payload as unknown as {
    ok: boolean;
    preferences: MultiBrainPreferences;
    allowPaidFallback: boolean;
  };
}

export async function previewMultiBrainRoute(input: {
  prompt: string;
  hasImage?: boolean;
  explicitBrain?: BrainId;
  viaVoice?: boolean;
}): Promise<RoutePreviewResponse> {
  const headers = await getHeaders();
  const res = await fetch('/api/multi-brain/route-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : 'Route preview failed.');
  }
  return payload as unknown as RoutePreviewResponse;
}

export async function executeMultiBrainCollaboration(input: {
  prompt: string;
  compareTwoModels?: boolean;
  explicitBrain?: BrainId;
  sharedContext?: string;
  requestId?: string;
}): Promise<{ ok: true; text: string; trace: MultiBrainTrace }> {
  const headers = await getHeaders();
  const res = await fetch('/api/multi-brain/collaborate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Multi-brain collaboration failed.',
    );
  }
  return payload as unknown as { ok: true; text: string; trace: MultiBrainTrace };
}

export async function cancelMultiBrainTask(requestId?: string): Promise<{ ok: boolean; cancelledCount: number }> {
  const headers = await getHeaders();
  const res = await fetch('/api/multi-brain/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(requestId ? { requestId } : {}),
  });
  return (await res.json().catch(() => ({ ok: false, cancelledCount: 0 }))) as {
    ok: boolean;
    cancelledCount: number;
  };
}

export async function sendVoiceControlCommand(
  text: string,
): Promise<{
  ok: boolean;
  result: VoiceCommandResult;
  preferences?: MultiBrainPreferences;
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/multi-brain/voice-command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ text }),
  });
  return (await res.json().catch(() => ({ ok: false, result: { matched: false } }))) as {
    ok: boolean;
    result: VoiceCommandResult;
    preferences?: MultiBrainPreferences;
  };
}

export interface AiSystemStatusResponse {
  ok: boolean;
  registry: AiSystemRegistry;
  osBridge: OsBridgeStatus;
  neuralManager?: NeuralManagerSnapshot;
  telemetry?: PerformanceTelemetrySnapshot;
  switchHistory: SwitchHistoryEntry[];
  reliability: MultiBrainOverviewResponse['reliability'];
  activeTasks: MultiBrainOverviewResponse['activeTasks'];
}

export async function clearAiTelemetryClient(): Promise<{
  ok: boolean;
  telemetry?: PerformanceTelemetrySnapshot;
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/ai-system/telemetry/clear', {
    method: 'POST',
    headers,
  });
  return (await res.json().catch(() => ({ ok: false }))) as {
    ok: boolean;
    telemetry?: PerformanceTelemetrySnapshot;
  };
}

export async function fetchAiSystemStatus(): Promise<AiSystemStatusResponse> {
  const headers = await getHeaders();
  const res = await fetch('/api/ai-system/status', { headers });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Failed to load AI system status.',
    );
  }
  return payload as unknown as AiSystemStatusResponse;
}

export async function reconfigureAiSystemClient(
  runProbe = true,
): Promise<{ ok: boolean; registry: AiSystemRegistry; neuralManager?: NeuralManagerSnapshot }> {
  const headers = await getHeaders();
  const res = await fetch('/api/ai-system/reconfigure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ runProbe }),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Failed to reconfigure AI system.',
    );
  }
  return payload as unknown as {
    ok: boolean;
    registry: AiSystemRegistry;
    neuralManager?: NeuralManagerSnapshot;
  };
}

export async function selectPrimaryModelClient(
  modelId: string,
): Promise<{ ok: boolean; registry: AiSystemRegistry; neuralManager?: NeuralManagerSnapshot }> {
  const headers = await getHeaders();
  const res = await fetch('/api/ai-system/select-model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ modelId }),
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Failed to select primary model.',
    );
  }
  return payload as unknown as {
    ok: boolean;
    registry: AiSystemRegistry;
    neuralManager?: NeuralManagerSnapshot;
  };
}

export async function restoreRecommendedAiSystemClient(): Promise<{
  ok: boolean;
  registry: AiSystemRegistry;
  neuralManager?: NeuralManagerSnapshot;
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/ai-system/restore-recommended', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Failed to restore recommended configuration.',
    );
  }
  return payload as unknown as {
    ok: boolean;
    registry: AiSystemRegistry;
    neuralManager?: NeuralManagerSnapshot;
  };
}

export async function runAiHealthCheckClient(): Promise<{
  ok: boolean;
  registry: AiSystemRegistry;
  neuralManager?: NeuralManagerSnapshot;
}> {
  const headers = await getHeaders();
  const res = await fetch('/api/ai-system/health-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : 'Health check failed.',
    );
  }
  return payload as unknown as {
    ok: boolean;
    registry: AiSystemRegistry;
    neuralManager?: NeuralManagerSnapshot;
  };
}

export async function fetchOsBridgeStatus(gmailConnected = false): Promise<OsBridgeStatus> {
  const headers = await getHeaders();
  const res = await fetch(`/api/os/status?gmailConnected=${gmailConnected ? '1' : '0'}`, { headers });
  const payload = (await res.json().catch(() => ({}))) as { status?: OsBridgeStatus };
  if (!res.ok || !payload.status) {
    throw new Error('Failed to load desktop bridge status.');
  }
  return payload.status;
}

export async function requestOsAction(input: {
  action: OsActionKind;
  target: string;
  confirmed?: boolean;
  gmailConnected?: boolean;
}): Promise<OsActionResponse> {
  const headers = await getHeaders();
  const res = await fetch('/api/os/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input),
  });
  return (await res.json()) as OsActionResponse;
}

