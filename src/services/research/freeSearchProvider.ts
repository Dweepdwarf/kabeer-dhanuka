/**
 * JARVIS VISION — Hosted FreeSearch API Client (Render).
 *
 * Strictly server-side proxy adapter. Never imported by frontend code.
 *
 * Credential resolution priority (per user/workspace scope):
 *   1. Encrypted server-side vault (.data/freesearch-config.enc.json, AES-256-GCM)
 *   2. Server environment variables (fallback only):
 *        - FREESEARCH_BASE_URL
 *        - FREESEARCH_API_KEY
 *        - FREESEARCH_AUTH_SCHEME  ('x-api-key' | 'bearer' | 'custom')
 *        - FREESEARCH_AUTH_HEADER  (custom header name when scheme === 'custom')
 *
 * Security & Reliability:
 *   - Strict HTTPS + public-host URL validation (blocks loopback, RFC1918,
 *     link-local, metadata, IPv6 private/mapped hosts, and embedded credentials).
 *   - Custom header validation blocks forbidden transport/routing headers.
 *   - Never exposes the base URL or API key to browsers, logs, or error strings.
 *   - Redacts API keys and service hostnames from all upstream error messages.
 *   - Limits concurrent outbound requests to protect the hosted instance.
 *   - Retries transient failures ONLY (502/503/504/429/network timeout).
 *     NEVER retries auth failures (401/403) or bad requests (400).
 *   - Scopes caches and health state per user/workspace key.
 */

import type {
  FreeSearchAuthScheme,
  FreeSearchConnectionState,
  FreeSearchErrorCode,
  FreeSearchPublicStatus,
  NewsCategory,
  NewsIntelItem,
  SearchCategory,
  WebSearchResult,
} from './researchTypes.ts';
import {
  classifyDomainCredibility,
  extractDomain,
  stripTagsSingleLine,
  TtlCache,
  validateExternalHttpUrl,
} from './security.ts';
import {
  loadPersistedFreeSearchConfig,
  maskApiKeyStrict,
  maskServiceUrl,
  recordFreeSearchVerification,
} from '../credentialStore.ts';
import { recordCacheHit, recordProviderOutcome, setProviderStatus } from './providerHealthService.ts';

export interface FreeSearchEngineInfo {
  id: string;
  name: string;
  enabled: boolean;
  categories?: string[];
}

export interface FreeSearchInstantAnswer {
  title: string | null;
  answer: string;
  url: string | null;
  source: string | null;
}

export interface FreeSearchResultPayload {
  ok: boolean;
  configured: boolean;
  reachable: boolean;
  results: WebSearchResult[];
  instantAnswer: FreeSearchInstantAnswer | null;
  errorCode: FreeSearchErrorCode | null;
  error: string | null;
  cached: boolean;
  latencyMs: number;
}

export interface FreeSearchNewsPayload {
  ok: boolean;
  configured: boolean;
  reachable: boolean;
  items: NewsIntelItem[];
  errorCode: FreeSearchErrorCode | null;
  error: string | null;
  cached: boolean;
  latencyMs: number;
}

export interface FreeSearchExtractPayload {
  ok: boolean;
  configured: boolean;
  url: string;
  title: string | null;
  author: string | null;
  publishedAt: string | null;
  content: string;
  errorCode: FreeSearchErrorCode | null;
  error: string | null;
  latencyMs: number;
}

export interface FreeSearchHealthResult {
  configured: boolean;
  hasApiKey: boolean;
  reachable: boolean;
  status: 'online' | 'degraded' | 'offline' | 'unconfigured' | 'auth_failed';
  connectionState: FreeSearchConnectionState;
  latencyMs: number | null;
  engineCount: number | null;
  errorCode: FreeSearchErrorCode | null;
  message: string;
  checkedAtIso: string;
}

export interface FreeSearchConnectionTestResult {
  ok: boolean;
  connectionState: FreeSearchConnectionState;
  healthOk: boolean;
  searchOk: boolean;
  latencyMs: number | null;
  engineCount: number | null;
  message: string;
  checkedAtIso: string;
  status: FreeSearchPublicStatus;
}

interface InternalConfig {
  source: 'vault' | 'env' | 'none';
  rawUrlPresent: boolean;
  baseUrl: string | null;
  maskedUrl: string | null;
  apiKey: string | null;
  maskedKey: string | null;
  authScheme: FreeSearchAuthScheme;
  customHeaderName: string | null;
  configError: string | null;
  updatedAt: string | null;
  lastVerifiedAt: string | null;
  lastConnectionState: FreeSearchConnectionState | null;
  lastVerificationMessage: string | null;
  lastLatencyMs: number | null;
  lastEngineCount: number | null;
}

interface ScopedHealthState {
  status: FreeSearchPublicStatus['status'];
  connectionState: FreeSearchConnectionState;
  latencyMs: number | null;
  engineCount: number | null;
  lastCheckedAt: string | null;
  lastErrorCode: FreeSearchErrorCode | null;
  lastErrorMessage: string | null;
}

const DEFAULT_SCOPE = 'local_workspace';
const MAX_CONCURRENT_REQUESTS = 4;
let activeRequests = 0;
const waitQueue: Array<() => void> = [];

const searchCache = new TtlCache<FreeSearchResultPayload>(5 * 60 * 1000, 120);
const newsCache = new TtlCache<FreeSearchNewsPayload>(5 * 60 * 1000, 80);
const extractCache = new TtlCache<FreeSearchExtractPayload>(10 * 60 * 1000, 60);
const enginesCache = new TtlCache<FreeSearchEngineInfo[]>(60 * 1000, 8);
const scopedHealth = new Map<string, ScopedHealthState>();

const FORBIDDEN_CUSTOM_HEADERS = new Set([
  'host',
  'cookie',
  'set-cookie',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'origin',
  'referer',
  'proxy-authorization',
  'proxy-authenticate',
  'authorization',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'forwarded',
  'te',
  'trailer',
  'upgrade',
  'accept',
  'accept-encoding',
  'user-agent',
  'content-type',
]);

function normalizeScopeKey(scopeKey?: string): string {
  const clean = (scopeKey || '').trim();
  return clean || DEFAULT_SCOPE;
}

function getOrCreateHealthState(scopeKey: string): ScopedHealthState {
  let state = scopedHealth.get(scopeKey);
  if (!state) {
    state = {
      status: 'unconfigured',
      connectionState: 'not_configured',
      latencyMs: null,
      engineCount: null,
      lastCheckedAt: null,
      lastErrorCode: 'unconfigured',
      lastErrorMessage: 'FreeSearch API is not configured yet.',
    };
    scopedHealth.set(scopeKey, state);
  }
  return state;
}

export function clearFreeSearchCaches(scopeKey?: string): void {
  searchCache.clear();
  newsCache.clear();
  extractCache.clear();
  enginesCache.clear();
  if (scopeKey) {
    scopedHealth.delete(normalizeScopeKey(scopeKey));
  } else {
    scopedHealth.clear();
  }
}

async function withConcurrencySlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    await new Promise<void>((resolve) => waitQueue.push(resolve));
  }
  activeRequests += 1;
  try {
    return await fn();
  } finally {
    activeRequests -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}

/**
 * Strictly validates a hosted FreeSearch service base URL.
 * Enforces HTTPS and rejects loopback, private RFC1918, link-local,
 * cloud metadata, IPv6 private/mapped literals, .local/.internal, and embedded creds.
 */
export function validateFreeSearchBaseUrl(raw: string | undefined | null): string | null {
  const clean = (raw || '').trim().replace(/\/+$/, '');
  if (!clean || clean.length > 512) return null;
  const external = validateExternalHttpUrl(clean);
  if (!external) return null;
  let parsed: URL;
  try {
    parsed = new URL(external);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.search || parsed.hash) return null;
  const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

/**
 * Validates a user-supplied custom authentication header name.
 */
export function validateCustomHeaderName(raw: string | undefined | null): string | null {
  const clean = (raw || '').trim();
  if (!clean) return null;
  if (!/^[A-Za-z0-9-]{2,64}$/.test(clean)) return null;
  if (FORBIDDEN_CUSTOM_HEADERS.has(clean.toLowerCase())) return null;
  return clean;
}

export function redactFreeSearchSecrets(
  message: string,
  apiKey?: string | null,
  baseUrl?: string | null,
): string {
  let out = String(message || '').slice(0, 400);
  if (apiKey && apiKey.length >= 4) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  if (baseUrl) {
    out = out.split(baseUrl).join('[freesearch-host]');
    try {
      const host = new URL(baseUrl).hostname;
      if (host && host.length >= 4) {
        out = out.split(host).join('[freesearch-host]');
      }
    } catch {
      // ignore invalid URL during redaction
    }
  }
  out = out
    .replace(/Bearer\s+[A-Za-z0-9._\-+=]+/gi, 'Bearer [REDACTED]')
    .replace(/(x-api-key|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1: [REDACTED]')
    .replace(/https?:\/\/[A-Za-z0-9.-]+\.onrender\.com\S*/gi, '[freesearch-host]');
  return out;
}

export function buildFreeSearchAuthHeaders(
  apiKey: string | null,
  authScheme: FreeSearchAuthScheme,
  customHeaderName?: string | null,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'JARVIS-VISION/1.0 (+server-proxy)',
  };
  if (!apiKey) return headers;
  if (authScheme === 'custom') {
    const validHeader = validateCustomHeaderName(customHeaderName);
    if (validHeader) {
      headers[validHeader] = apiKey;
      return headers;
    }
  }
  if (authScheme === 'bearer') {
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
}

function normalizeAuthScheme(raw: string | undefined | null): FreeSearchAuthScheme {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'bearer') return 'bearer';
  if (v === 'custom') return 'custom';
  return 'x-api-key';
}

function readInternalConfig(scopeKey?: string): InternalConfig {
  const scope = normalizeScopeKey(scopeKey);
  const vaulted = loadPersistedFreeSearchConfig(scope);

  if (vaulted && (vaulted.baseUrl || vaulted.apiKey)) {
    const rawUrl = vaulted.baseUrl?.trim() || '';
    const rawKey = vaulted.apiKey?.trim() || '';
    const authScheme = normalizeAuthScheme(vaulted.authScheme);
    const customHeader = authScheme === 'custom' ? validateCustomHeaderName(vaulted.customHeaderName) : null;

    if (authScheme === 'custom' && !customHeader) {
      return {
        source: 'vault',
        rawUrlPresent: Boolean(rawUrl),
        baseUrl: null,
        maskedUrl: rawUrl ? vaulted.maskedUrl || maskServiceUrl(rawUrl) : null,
        apiKey: rawKey || null,
        maskedKey: rawKey ? vaulted.maskedKey || maskApiKeyStrict(rawKey) : null,
        authScheme,
        customHeaderName: vaulted.customHeaderName,
        configError: 'Custom authentication header name is missing or not allowed.',
        updatedAt: vaulted.updatedAt,
        lastVerifiedAt: vaulted.lastVerifiedAt,
        lastConnectionState: 'invalid_url',
        lastVerificationMessage: vaulted.lastVerificationMessage,
        lastLatencyMs: vaulted.lastLatencyMs,
        lastEngineCount: vaulted.lastEngineCount,
      };
    }

    if (!rawUrl) {
      return {
        source: 'vault',
        rawUrlPresent: false,
        baseUrl: null,
        maskedUrl: null,
        apiKey: rawKey || null,
        maskedKey: rawKey ? vaulted.maskedKey || maskApiKeyStrict(rawKey) : null,
        authScheme,
        customHeaderName: customHeader,
        configError: 'FreeSearch Service URL is not configured.',
        updatedAt: vaulted.updatedAt,
        lastVerifiedAt: vaulted.lastVerifiedAt,
        lastConnectionState: 'not_configured',
        lastVerificationMessage: vaulted.lastVerificationMessage,
        lastLatencyMs: vaulted.lastLatencyMs,
        lastEngineCount: vaulted.lastEngineCount,
      };
    }

    const validated = validateFreeSearchBaseUrl(rawUrl);
    if (!validated) {
      return {
        source: 'vault',
        rawUrlPresent: true,
        baseUrl: null,
        maskedUrl: vaulted.maskedUrl || maskServiceUrl(rawUrl),
        apiKey: rawKey || null,
        maskedKey: rawKey ? vaulted.maskedKey || maskApiKeyStrict(rawKey) : null,
        authScheme,
        customHeaderName: customHeader,
        configError: 'Service URL must be a public https:// URL without embedded credentials or private/local hosts.',
        updatedAt: vaulted.updatedAt,
        lastVerifiedAt: vaulted.lastVerifiedAt,
        lastConnectionState: 'invalid_url',
        lastVerificationMessage: vaulted.lastVerificationMessage,
        lastLatencyMs: vaulted.lastLatencyMs,
        lastEngineCount: vaulted.lastEngineCount,
      };
    }

    return {
      source: 'vault',
      rawUrlPresent: true,
      baseUrl: validated,
      maskedUrl: vaulted.maskedUrl || maskServiceUrl(validated),
      apiKey: rawKey || null,
      maskedKey: rawKey ? vaulted.maskedKey || maskApiKeyStrict(rawKey) : null,
      authScheme,
      customHeaderName: customHeader,
      configError: null,
      updatedAt: vaulted.updatedAt,
      lastVerifiedAt: vaulted.lastVerifiedAt,
      lastConnectionState: vaulted.lastConnectionState,
      lastVerificationMessage: vaulted.lastVerificationMessage,
      lastLatencyMs: vaulted.lastLatencyMs,
      lastEngineCount: vaulted.lastEngineCount,
    };
  }

  // Fallback to server environment variables
  const envUrl = process.env.FREESEARCH_BASE_URL?.trim() || '';
  const envKey = process.env.FREESEARCH_API_KEY?.trim() || '';
  const envHeaderRaw = process.env.FREESEARCH_AUTH_HEADER?.trim() || null;
  const envSchemeRaw = process.env.FREESEARCH_AUTH_SCHEME?.trim().toLowerCase() || '';
  const authScheme: FreeSearchAuthScheme =
    envSchemeRaw === 'custom' || (envHeaderRaw && !envSchemeRaw)
      ? 'custom'
      : normalizeAuthScheme(envSchemeRaw);
  const customHeader = authScheme === 'custom' ? validateCustomHeaderName(envHeaderRaw) : null;

  if (!envUrl && !envKey) {
    return {
      source: 'none',
      rawUrlPresent: false,
      baseUrl: null,
      maskedUrl: null,
      apiKey: null,
      maskedKey: null,
      authScheme: 'x-api-key',
      customHeaderName: null,
      configError: 'FreeSearch API is not configured yet.',
      updatedAt: null,
      lastVerifiedAt: null,
      lastConnectionState: 'not_configured',
      lastVerificationMessage: null,
      lastLatencyMs: null,
      lastEngineCount: null,
    };
  }

  if (!envUrl) {
    return {
      source: 'env',
      rawUrlPresent: false,
      baseUrl: null,
      maskedUrl: null,
      apiKey: envKey || null,
      maskedKey: envKey ? maskApiKeyStrict(envKey) : null,
      authScheme,
      customHeaderName: customHeader,
      configError: 'FreeSearch Service URL is not configured.',
      updatedAt: null,
      lastVerifiedAt: null,
      lastConnectionState: 'not_configured',
      lastVerificationMessage: null,
      lastLatencyMs: null,
      lastEngineCount: null,
    };
  }

  const validated = validateFreeSearchBaseUrl(envUrl);
  if (!validated) {
    return {
      source: 'env',
      rawUrlPresent: true,
      baseUrl: null,
      maskedUrl: maskServiceUrl(envUrl),
      apiKey: envKey || null,
      maskedKey: envKey ? maskApiKeyStrict(envKey) : null,
      authScheme,
      customHeaderName: customHeader,
      configError: 'Service URL must be a public https:// URL without embedded credentials or private/local hosts.',
      updatedAt: null,
      lastVerifiedAt: null,
      lastConnectionState: 'invalid_url',
      lastVerificationMessage: null,
      lastLatencyMs: null,
      lastEngineCount: null,
    };
  }

  return {
    source: 'env',
    rawUrlPresent: true,
    baseUrl: validated,
    maskedUrl: maskServiceUrl(validated),
    apiKey: envKey || null,
    maskedKey: envKey ? maskApiKeyStrict(envKey) : null,
    authScheme,
    customHeaderName: customHeader,
    configError: null,
    updatedAt: null,
    lastVerifiedAt: null,
    lastConnectionState: null,
    lastVerificationMessage: null,
    lastLatencyMs: null,
    lastEngineCount: null,
  };
}

export function isFreeSearchConfigured(scopeKey?: string): boolean {
  const cfg = readInternalConfig(scopeKey);
  return Boolean(cfg.baseUrl && cfg.apiKey);
}

export function getFreeSearchPublicStatus(scopeKey?: string): FreeSearchPublicStatus {
  const scope = normalizeScopeKey(scopeKey);
  const cfg = readInternalConfig(scope);
  const runtime = getOrCreateHealthState(scope);

  if (!cfg.baseUrl) {
    const connectionState: FreeSearchConnectionState = cfg.rawUrlPresent
      ? 'invalid_url'
      : 'not_configured';
    return {
      configured: false,
      source: cfg.source,
      hasServiceUrl: cfg.rawUrlPresent,
      maskedUrl: cfg.maskedUrl,
      hasApiKey: Boolean(cfg.apiKey),
      maskedKey: cfg.maskedKey,
      authScheme: cfg.authScheme,
      customHeaderName: cfg.authScheme === 'custom' ? cfg.customHeaderName : null,
      status: 'unconfigured',
      connectionState,
      latencyMs: null,
      engineCount: null,
      updatedAt: cfg.updatedAt,
      lastVerifiedAt: cfg.lastVerifiedAt,
      lastCheckedAt: runtime.lastCheckedAt || cfg.lastVerifiedAt,
      lastErrorCode: 'unconfigured',
      lastErrorMessage: cfg.configError || 'FreeSearch API is not configured yet.',
    };
  }

  const effectiveConnectionState: FreeSearchConnectionState =
    cfg.lastConnectionState ||
    (!cfg.apiKey ? 'not_configured' : runtime.connectionState !== 'not_configured' ? runtime.connectionState : 'not_configured');

  const derivedStatus: FreeSearchPublicStatus['status'] = !cfg.apiKey
    ? 'unconfigured'
    : runtime.lastCheckedAt
      ? runtime.status
      : cfg.lastConnectionState === 'connected'
        ? 'online'
        : cfg.lastConnectionState === 'invalid_api_key'
          ? 'auth_failed'
          : cfg.lastConnectionState === 'service_unavailable' || cfg.lastConnectionState === 'timeout'
            ? 'offline'
            : 'unconfigured';

  return {
    configured: Boolean(cfg.baseUrl && cfg.apiKey),
    source: cfg.source,
    hasServiceUrl: true,
    maskedUrl: cfg.maskedUrl,
    hasApiKey: Boolean(cfg.apiKey),
    maskedKey: cfg.maskedKey,
    authScheme: cfg.authScheme,
    customHeaderName: cfg.authScheme === 'custom' ? cfg.customHeaderName : null,
    status: derivedStatus,
    connectionState: effectiveConnectionState,
    latencyMs: runtime.latencyMs ?? cfg.lastLatencyMs,
    engineCount: runtime.engineCount ?? cfg.lastEngineCount,
    updatedAt: cfg.updatedAt,
    lastVerifiedAt: cfg.lastVerifiedAt,
    lastCheckedAt: runtime.lastCheckedAt || cfg.lastVerifiedAt,
    lastErrorCode: !cfg.apiKey ? 'unconfigured' : runtime.lastErrorCode,
    lastErrorMessage: !cfg.apiKey
      ? 'API key is not configured yet.'
      : runtime.lastCheckedAt
        ? runtime.lastErrorMessage
        : cfg.lastVerificationMessage,
  };
}

function classifyHttpStatus(status: number): {
  code: FreeSearchErrorCode;
  connectionState: FreeSearchConnectionState;
  retryable: boolean;
  label: string;
} {
  if (status === 401 || status === 403) {
    return {
      code: 'auth_failed',
      connectionState: 'invalid_api_key',
      retryable: false,
      label: `Authentication failed (HTTP ${status}). Verify your API key and authentication scheme.`,
    };
  }
  if (status === 429) {
    return {
      code: 'rate_limited',
      connectionState: 'service_unavailable',
      retryable: true,
      label: 'FreeSearch rate limit reached (HTTP 429).',
    };
  }
  if (status === 502 || status === 503 || status === 504) {
    return {
      code: 'service_unavailable',
      connectionState: 'service_unavailable',
      retryable: true,
      label: `FreeSearch service temporarily unavailable (HTTP ${status}, may be waking from cold start).`,
    };
  }
  return {
    code: 'service_unavailable',
    connectionState: 'service_unavailable',
    retryable: status >= 500,
    label: `FreeSearch returned HTTP ${status}.`,
  };
}

function classifyFetchError(
  err: unknown,
  apiKey: string | null,
  baseUrl: string | null,
): { code: FreeSearchErrorCode; connectionState: FreeSearchConnectionState; label: string } {
  const isTimeout =
    (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    (err instanceof Error && /timeout|aborted/i.test(err.message));
  if (isTimeout) {
    return {
      code: 'timeout',
      connectionState: 'timeout',
      label: 'Request timed out. The hosted FreeSearch service may be waking up or unreachable.',
    };
  }
  const safeMsg = redactFreeSearchSecrets(err instanceof Error ? err.message : 'Network error', apiKey, baseUrl);
  return {
    code: 'network_error',
    connectionState: 'service_unavailable',
    label: `Unable to reach FreeSearch API (${safeMsg}).`,
  };
}

async function fetchFreeSearch(
  pathWithQuery: string,
  init: RequestInit,
  options: { timeoutMs?: number; retries?: number; requireAuth?: boolean; scopeKey?: string } = {},
): Promise<
  | { ok: true; res: Response; latencyMs: number; cfg: InternalConfig }
  | {
      ok: false;
      configured: boolean;
      code: FreeSearchErrorCode;
      connectionState: FreeSearchConnectionState;
      error: string;
      latencyMs: number;
    }
> {
  const scope = normalizeScopeKey(options.scopeKey);
  const cfg = readInternalConfig(scope);
  const healthState = getOrCreateHealthState(scope);

  if (!cfg.baseUrl) {
    const connState: FreeSearchConnectionState = cfg.rawUrlPresent ? 'invalid_url' : 'not_configured';
    setProviderStatus('freesearch', 'unconfigured', cfg.configError);
    return {
      ok: false,
      configured: false,
      code: 'unconfigured',
      connectionState: connState,
      error: cfg.configError || 'FreeSearch Service URL is not configured.',
      latencyMs: 0,
    };
  }
  if (options.requireAuth !== false && !cfg.apiKey) {
    const msg = 'FreeSearch API key is not configured on the server.';
    setProviderStatus('freesearch', 'unconfigured', msg);
    healthState.status = 'unconfigured';
    healthState.connectionState = 'not_configured';
    healthState.lastCheckedAt = new Date().toISOString();
    healthState.lastErrorCode = 'unconfigured';
    healthState.lastErrorMessage = msg;
    return {
      ok: false,
      configured: false,
      code: 'unconfigured',
      connectionState: 'not_configured',
      error: msg,
      latencyMs: 0,
    };
  }

  const timeoutMs = options.timeoutMs ?? 15_000;
  const retries = options.retries ?? 1;
  const targetUrl = `${cfg.baseUrl}${pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`}`;
  const headers = {
    ...buildFreeSearchAuthHeaders(cfg.apiKey, cfg.authScheme, cfg.customHeaderName),
    ...(init.headers as Record<string, string> | undefined),
  };

  return withConcurrencySlot(async () => {
    const started = Date.now();
    let lastCode: FreeSearchErrorCode = 'network_error';
    let lastConnState: FreeSearchConnectionState = 'service_unavailable';
    let lastError = 'FreeSearch request failed.';

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(targetUrl, {
          ...init,
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const latencyMs = Date.now() - started;

        if (res.ok) {
          recordProviderOutcome('freesearch', { ok: true, latencyMs });
          healthState.status = 'online';
          healthState.connectionState = 'connected';
          healthState.latencyMs = latencyMs;
          healthState.lastCheckedAt = new Date().toISOString();
          healthState.lastErrorCode = null;
          healthState.lastErrorMessage = null;
          return { ok: true, res, latencyMs, cfg };
        }

        const classified = classifyHttpStatus(res.status);
        lastCode = classified.code;
        lastConnState = classified.connectionState;
        lastError = redactFreeSearchSecrets(classified.label, cfg.apiKey, cfg.baseUrl);

        if (!classified.retryable || attempt >= retries) {
          const providerStatus = classified.code === 'auth_failed' ? 'offline' : 'degraded';
          recordProviderOutcome('freesearch', { ok: false, latencyMs, error: lastError, status: providerStatus });
          healthState.status = classified.code === 'auth_failed' ? 'auth_failed' : 'degraded';
          healthState.connectionState = classified.connectionState;
          healthState.latencyMs = latencyMs;
          healthState.lastCheckedAt = new Date().toISOString();
          healthState.lastErrorCode = classified.code;
          healthState.lastErrorMessage = lastError;
          return {
            ok: false,
            configured: true,
            code: classified.code,
            connectionState: classified.connectionState,
            error: lastError,
            latencyMs,
          };
        }
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      } catch (err) {
        const latencyMs = Date.now() - started;
        const classified = classifyFetchError(err, cfg.apiKey, cfg.baseUrl);
        lastCode = classified.code;
        lastConnState = classified.connectionState;
        lastError = classified.label;
        if (attempt >= retries) {
          recordProviderOutcome('freesearch', { ok: false, latencyMs, error: lastError, status: 'offline' });
          healthState.status = 'offline';
          healthState.connectionState = classified.connectionState;
          healthState.latencyMs = latencyMs;
          healthState.lastCheckedAt = new Date().toISOString();
          healthState.lastErrorCode = lastCode;
          healthState.lastErrorMessage = lastError;
          return {
            ok: false,
            configured: true,
            code: lastCode,
            connectionState: lastConnState,
            error: lastError,
            latencyMs,
          };
        }
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      }
    }

    return {
      ok: false,
      configured: true,
      code: lastCode,
      connectionState: lastConnState,
      error: lastError,
      latencyMs: Date.now() - started,
    };
  });
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

export function normalizeFreeSearchResults(
  rawList: unknown,
  category: SearchCategory,
  limit: number,
): WebSearchResult[] {
  if (!Array.isArray(rawList)) return [];
  const accessedAt = new Date().toISOString();
  const seen = new Set<string>();
  const out: WebSearchResult[] = [];

  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i];
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const rawUrl = pickString(item, ['url', 'link', 'href']);
    if (!rawUrl) continue;
    const validUrl = validateExternalHttpUrl(rawUrl);
    if (!validUrl) continue;
    const dedupeKey = validUrl.replace(/\/+$/, '').toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const domain = extractDomain(validUrl);
    const title = stripTagsSingleLine(pickString(item, ['title', 'name']) || domain).slice(0, 220);
    const snippet = stripTagsSingleLine(
      pickString(item, ['snippet', 'description', 'content', 'summary', 'body']) || '',
    ).slice(0, 380);
    const publishedAt = pickString(item, [
      'publishedAt',
      'published_at',
      'publishedDate',
      'published_date',
      'date',
      'pubDate',
    ]);
    const engineRaw = Array.isArray(item.engines)
      ? item.engines.filter((x): x is string => typeof x === 'string').join(', ')
      : pickString(item, ['engine', 'source', 'sourceEngine', 'source_engine']);
    const scoreRaw =
      typeof item.score === 'number' && Number.isFinite(item.score)
        ? item.score
        : typeof item.relevance === 'number' && Number.isFinite(item.relevance)
          ? item.relevance
          : undefined;

    out.push({
      id: `fs-${i}-${dedupeKey.replace(/[^a-z0-9]/gi, '').slice(-14)}`,
      title,
      url: validUrl,
      domain,
      snippet,
      publishedAt: publishedAt || null,
      accessedAt,
      provider: 'freesearch',
      sourceEngine: engineRaw || 'FreeSearch',
      category,
      credibility: classifyDomainCredibility(validUrl),
      evidenceTier: 'search_snippet',
      ...(scoreRaw !== undefined ? { score: scoreRaw } : {}),
    });

    if (out.length >= limit) break;
  }
  return out;
}

function extractResultArray(json: Record<string, unknown>): unknown[] {
  for (const key of ['results', 'data', 'items', 'web', 'hits', 'articles', 'news']) {
    if (Array.isArray(json[key])) return json[key] as unknown[];
  }
  return [];
}

function extractInstantAnswer(json: Record<string, unknown>): FreeSearchInstantAnswer | null {
  const ia = json.instant_answer ?? json.instantAnswer ?? json.infobox ?? json.answer;
  if (!ia) return null;
  if (typeof ia === 'string' && ia.trim()) {
    return { title: null, answer: stripTagsSingleLine(ia).slice(0, 600), url: null, source: 'FreeSearch' };
  }
  if (typeof ia === 'object') {
    const obj = ia as Record<string, unknown>;
    const answer = pickString(obj, ['answer', 'content', 'text', 'snippet', 'description']);
    if (!answer) return null;
    const rawUrl = pickString(obj, ['url', 'link']);
    return {
      title: pickString(obj, ['title', 'heading']),
      answer: stripTagsSingleLine(answer).slice(0, 600),
      url: rawUrl ? validateExternalHttpUrl(rawUrl) : null,
      source: pickString(obj, ['source', 'engine']),
    };
  }
  return null;
}

function parseEngineCount(data: Record<string, unknown>): number | null {
  if (typeof data.engines === 'number' && Number.isFinite(data.engines)) return data.engines;
  if (Array.isArray(data.engines)) return data.engines.length;
  if (typeof data.engine_count === 'number' && Number.isFinite(data.engine_count)) return data.engine_count;
  if (typeof data.engineCount === 'number' && Number.isFinite(data.engineCount)) return data.engineCount;
  return null;
}

export async function probeFreeSearchHealth(scopeKey?: string): Promise<FreeSearchHealthResult> {
  const scope = normalizeScopeKey(scopeKey);
  const checkedAtIso = new Date().toISOString();
  const cfg = readInternalConfig(scope);
  const healthState = getOrCreateHealthState(scope);

  if (!cfg.baseUrl) {
    const connState: FreeSearchConnectionState = cfg.rawUrlPresent ? 'invalid_url' : 'not_configured';
    setProviderStatus('freesearch', 'unconfigured', cfg.configError);
    healthState.status = 'unconfigured';
    healthState.connectionState = connState;
    healthState.latencyMs = null;
    healthState.engineCount = null;
    healthState.lastCheckedAt = checkedAtIso;
    healthState.lastErrorCode = 'unconfigured';
    healthState.lastErrorMessage = cfg.configError || 'FreeSearch API is not configured yet.';
    return {
      configured: false,
      hasApiKey: Boolean(cfg.apiKey),
      reachable: false,
      status: 'unconfigured',
      connectionState: connState,
      latencyMs: null,
      engineCount: null,
      errorCode: 'unconfigured',
      message: cfg.configError || 'FreeSearch API is not configured yet. Configure it in Settings → Secrets.',
      checkedAtIso,
    };
  }

  const res = await fetchFreeSearch(
    '/health',
    { method: 'GET' },
    { timeoutMs: 15_000, retries: 1, requireAuth: false, scopeKey: scope },
  );
  if (!res.ok) {
    return {
      configured: res.configured,
      hasApiKey: Boolean(cfg.apiKey),
      reachable: false,
      status: res.code === 'auth_failed' ? 'auth_failed' : 'offline',
      connectionState: res.connectionState,
      latencyMs: res.latencyMs,
      engineCount: null,
      errorCode: res.code,
      message: res.error,
      checkedAtIso,
    };
  }

  let engineCount: number | null = null;
  try {
    const data = (await res.res.json()) as Record<string, unknown>;
    engineCount = parseEngineCount(data);
  } catch {
    // Some health endpoints return plain text "ok"
  }

  if (engineCount !== null) {
    healthState.engineCount = engineCount;
  }

  return {
    configured: Boolean(cfg.baseUrl && cfg.apiKey),
    hasApiKey: Boolean(cfg.apiKey),
    reachable: true,
    status: cfg.apiKey ? 'online' : 'degraded',
    connectionState: cfg.apiKey ? 'connected' : 'not_configured',
    latencyMs: res.latencyMs,
    engineCount,
    errorCode: cfg.apiKey ? null : 'unconfigured',
    message: cfg.apiKey
      ? `FreeSearch API reachable (${res.latencyMs} ms).`
      : 'FreeSearch API is reachable, but no API key is configured.',
    checkedAtIso,
  };
}

/**
 * Full end-to-end connection test executed from Settings → Secrets:
 *   1. Loads stored credentials for the scope (vault first, env fallback).
 *   2. Validates Service URL and custom header name.
 *   3. Contacts /health to verify reachability.
 *   4. Performs an authenticated GET /search?q=test&region=in-en&max_results=1 probe.
 *   5. Persists outcome when stored in vault and never exposes secrets or full URLs.
 */
export async function testFreeSearchConnection(scopeKey?: string): Promise<FreeSearchConnectionTestResult> {
  const scope = normalizeScopeKey(scopeKey);
  const checkedAtIso = new Date().toISOString();
  const cfg = readInternalConfig(scope);
  const healthState = getOrCreateHealthState(scope);

  const finish = (
    ok: boolean,
    connectionState: FreeSearchConnectionState,
    healthOk: boolean,
    searchOk: boolean,
    latencyMs: number | null,
    engineCount: number | null,
    rawMessage: string,
  ): FreeSearchConnectionTestResult => {
    const message = redactFreeSearchSecrets(rawMessage, cfg.apiKey, cfg.baseUrl);
    if (cfg.source === 'vault') {
      recordFreeSearchVerification(scope, {
        ok,
        connectionState,
        message,
        latencyMs,
        engineCount,
      });
    }
    healthState.status = ok
      ? 'online'
      : connectionState === 'invalid_api_key'
        ? 'auth_failed'
        : connectionState === 'not_configured' || connectionState === 'invalid_url'
          ? 'unconfigured'
          : 'offline';
    healthState.connectionState = connectionState;
    healthState.latencyMs = latencyMs;
    if (engineCount !== null) healthState.engineCount = engineCount;
    healthState.lastCheckedAt = checkedAtIso;
    healthState.lastErrorCode = ok
      ? null
      : connectionState === 'invalid_api_key'
        ? 'auth_failed'
        : connectionState === 'timeout'
          ? 'timeout'
          : connectionState === 'not_configured' || connectionState === 'invalid_url'
            ? 'unconfigured'
            : 'service_unavailable';
    healthState.lastErrorMessage = ok ? null : message;

    return {
      ok,
      connectionState,
      healthOk,
      searchOk,
      latencyMs,
      engineCount,
      message,
      checkedAtIso,
      status: getFreeSearchPublicStatus(scope),
    };
  };

  if (!cfg.baseUrl) {
    const state: FreeSearchConnectionState = cfg.rawUrlPresent ? 'invalid_url' : 'not_configured';
    return finish(
      false,
      state,
      false,
      false,
      null,
      null,
      cfg.configError || 'Save a valid HTTPS FreeSearch Service URL before testing.',
    );
  }

  if (!cfg.apiKey) {
    return finish(
      false,
      'not_configured',
      false,
      false,
      null,
      null,
      'Save a FreeSearch API key before testing authentication.',
    );
  }

  // Step 1: /health probe (no retry so UI reports exact status briskly)
  const healthRes = await fetchFreeSearch(
    '/health',
    { method: 'GET' },
    { timeoutMs: 15_000, retries: 0, requireAuth: false, scopeKey: scope },
  );
  if (!healthRes.ok) {
    const msg =
      healthRes.connectionState === 'timeout'
        ? 'Health check timed out. The hosted service may still be waking up.'
        : healthRes.connectionState === 'invalid_api_key'
          ? 'Health check rejected the authentication credentials.'
          : 'Could not reach the FreeSearch /health endpoint.';
    return finish(false, healthRes.connectionState, false, false, healthRes.latencyMs, null, msg);
  }

  let engineCount: number | null = null;
  try {
    const healthJson = (await healthRes.res.json()) as Record<string, unknown>;
    engineCount = parseEngineCount(healthJson);
  } catch {
    // Plain-text /health OK is valid
  }

  // Step 2: Authenticated search test
  const searchRes = await fetchFreeSearch(
    '/search?q=test&region=in-en&max_results=1',
    { method: 'GET' },
    { timeoutMs: 15_000, retries: 0, requireAuth: true, scopeKey: scope },
  );
  if (!searchRes.ok) {
    const msg =
      searchRes.connectionState === 'invalid_api_key'
        ? 'Service is reachable, but the API key or auth scheme was rejected on /search.'
        : searchRes.connectionState === 'timeout'
          ? 'Service health check passed, but the authenticated /search test timed out.'
          : `Service health check passed, but /search failed (${searchRes.error}).`;
    return finish(
      false,
      searchRes.connectionState,
      true,
      false,
      searchRes.latencyMs,
      engineCount,
      msg,
    );
  }

  try {
    const payload = await searchRes.res.json();
    if (!payload || typeof payload !== 'object') {
      return finish(
        false,
        'service_unavailable',
        true,
        false,
        searchRes.latencyMs,
        engineCount,
        'Authenticated /search returned an unexpected response format.',
      );
    }
  } catch {
    return finish(
      false,
      'service_unavailable',
      true,
      false,
      searchRes.latencyMs,
      engineCount,
      'Authenticated /search did not return valid JSON.',
    );
  }

  const totalLatency = Math.max(healthRes.latencyMs, searchRes.latencyMs);
  return finish(
    true,
    'connected',
    true,
    true,
    totalLatency,
    engineCount,
    `Connected and authenticated successfully (${totalLatency} ms).`,
  );
}

export async function listFreeSearchEngines(scopeKey?: string): Promise<{
  ok: boolean;
  configured: boolean;
  engines: FreeSearchEngineInfo[];
  errorCode: FreeSearchErrorCode | null;
  error: string | null;
  cached: boolean;
}> {
  const scope = normalizeScopeKey(scopeKey);
  const cacheKey = `${scope}|engines`;
  const cached = enginesCache.get(cacheKey);
  if (cached) {
    return { ok: true, configured: true, engines: cached, errorCode: null, error: null, cached: true };
  }
  const res = await fetchFreeSearch('/engines', { method: 'GET' }, { timeoutMs: 10_000, retries: 1, scopeKey: scope });
  if (!res.ok) {
    return { ok: false, configured: res.configured, engines: [], errorCode: res.code, error: res.error, cached: false };
  }
  try {
    const json = (await res.res.json()) as unknown;
    const rawList = Array.isArray(json)
      ? json
      : json && typeof json === 'object'
        ? extractResultArray(json as Record<string, unknown>).length
          ? extractResultArray(json as Record<string, unknown>)
          : Array.isArray((json as Record<string, unknown>).engines)
            ? ((json as Record<string, unknown>).engines as unknown[])
            : []
        : [];

    const engines: FreeSearchEngineInfo[] = rawList
      .map((item): FreeSearchEngineInfo | null => {
        if (typeof item === 'string' && item.trim()) {
          return { id: item.trim(), name: item.trim(), enabled: true };
        }
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const id = pickString(obj, ['id', 'name', 'engine']);
          if (!id) return null;
          return {
            id,
            name: pickString(obj, ['display_name', 'name', 'id']) || id,
            enabled: obj.enabled !== false && obj.active !== false,
            categories: Array.isArray(obj.categories)
              ? obj.categories.filter((c): c is string => typeof c === 'string')
              : undefined,
          };
        }
        return null;
      })
      .filter((e): e is FreeSearchEngineInfo => Boolean(e));

    getOrCreateHealthState(scope).engineCount = engines.length;
    enginesCache.set(cacheKey, engines);
    return { ok: true, configured: true, engines, errorCode: null, error: null, cached: false };
  } catch {
    return {
      ok: false,
      configured: true,
      engines: [],
      errorCode: 'invalid_response',
      error: 'FreeSearch /engines returned unreadable JSON.',
      cached: false,
    };
  }
}

export async function searchFreeSearch(options: {
  query: string;
  category?: SearchCategory;
  region?: string;
  maxResults?: number;
  timeRange?: 'day' | 'week' | 'month' | 'year' | '';
  mode?: string;
  engines?: string;
  instantAnswer?: boolean;
  forceRefresh?: boolean;
  scopeKey?: string;
}): Promise<FreeSearchResultPayload> {
  const scope = normalizeScopeKey(options.scopeKey);
  const query = (options.query || '').trim();
  const category: SearchCategory = options.category || 'general';
  const region = (options.region || 'in-en').trim();
  const maxResults = Math.max(1, Math.min(options.maxResults ?? 10, 20));
  const timeRange = options.timeRange || '';
  const mode = options.mode || '';
  const engines = (options.engines || '').trim();

  if (!query) {
    return {
      ok: false,
      configured: isFreeSearchConfigured(scope),
      reachable: false,
      results: [],
      instantAnswer: null,
      errorCode: 'no_results',
      error: 'Search query is required.',
      cached: false,
      latencyMs: 0,
    };
  }

  const cacheKey = `${scope}|${region}|${category}|${maxResults}|${timeRange}|${mode}|${engines}|${query.toLowerCase()}`;
  if (!options.forceRefresh) {
    const hit = searchCache.get(cacheKey);
    if (hit) {
      recordCacheHit('freesearch');
      return { ...hit, cached: true };
    }
  }

  const params = new URLSearchParams();
  params.set('q', query);
  params.set('region', region);
  params.set('max_results', String(maxResults));
  if (timeRange) params.set('time_range', timeRange);
  if (mode) params.set('mode', mode);
  if (engines) params.set('engines', engines);
  if (options.instantAnswer !== undefined) params.set('instant_answer', String(Boolean(options.instantAnswer)));

  const res = await fetchFreeSearch(
    `/search?${params.toString()}`,
    { method: 'GET' },
    { timeoutMs: 15_000, retries: 1, scopeKey: scope },
  );
  if (!res.ok) {
    return {
      ok: false,
      configured: res.configured,
      reachable: false,
      results: [],
      instantAnswer: null,
      errorCode: res.code,
      error: res.error,
      cached: false,
      latencyMs: res.latencyMs,
    };
  }

  try {
    const json = (await res.res.json()) as Record<string, unknown>;
    const results = normalizeFreeSearchResults(extractResultArray(json), category, maxResults);
    const instantAnswer = extractInstantAnswer(json);
    const payload: FreeSearchResultPayload = {
      ok: results.length > 0 || Boolean(instantAnswer),
      configured: true,
      reachable: true,
      results,
      instantAnswer,
      errorCode: results.length > 0 || instantAnswer ? null : 'no_results',
      error: results.length > 0 || instantAnswer ? null : 'FreeSearch returned no results for this query.',
      cached: false,
      latencyMs: res.latencyMs,
    };
    if (payload.ok) {
      searchCache.set(cacheKey, payload);
    }
    return payload;
  } catch {
    return {
      ok: false,
      configured: true,
      reachable: true,
      results: [],
      instantAnswer: null,
      errorCode: 'invalid_response',
      error: 'FreeSearch /search returned invalid JSON.',
      cached: false,
      latencyMs: res.latencyMs,
    };
  }
}

export async function searchFreeSearchNews(options: {
  query: string;
  category: NewsCategory;
  region?: string;
  maxResults?: number;
  timeRange?: 'day' | 'week' | 'month' | 'year' | '';
  scopeKey?: string;
}): Promise<FreeSearchNewsPayload> {
  const scope = normalizeScopeKey(options.scopeKey);
  const query = (options.query || '').trim();
  const region = (options.region || 'in-en').trim();
  const maxResults = Math.max(1, Math.min(options.maxResults ?? 12, 20));
  const timeRange = options.timeRange || '';

  if (!query) {
    return {
      ok: false,
      configured: isFreeSearchConfigured(scope),
      reachable: false,
      items: [],
      errorCode: 'no_results',
      error: 'News query is required.',
      cached: false,
      latencyMs: 0,
    };
  }

  const cacheKey = `${scope}|${region}|${options.category}|${maxResults}|${timeRange}|${query.toLowerCase()}`;
  const hit = newsCache.get(cacheKey);
  if (hit) {
    recordCacheHit('freesearch');
    return { ...hit, cached: true };
  }

  const params = new URLSearchParams();
  params.set('q', query);
  params.set('region', region);
  params.set('max_results', String(maxResults));
  if (timeRange) params.set('time_range', timeRange);

  const res = await fetchFreeSearch(
    `/news?${params.toString()}`,
    { method: 'GET' },
    { timeoutMs: 15_000, retries: 1, scopeKey: scope },
  );
  if (!res.ok) {
    return {
      ok: false,
      configured: res.configured,
      reachable: false,
      items: [],
      errorCode: res.code,
      error: res.error,
      cached: false,
      latencyMs: res.latencyMs,
    };
  }

  try {
    const json = (await res.res.json()) as Record<string, unknown>;
    const rawList = extractResultArray(json);
    const accessedAt = new Date().toISOString();
    const seen = new Set<string>();
    const items: NewsIntelItem[] = [];

    for (let i = 0; i < rawList.length; i++) {
      const entry = rawList[i];
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const rawUrl = pickString(obj, ['url', 'link', 'href']);
      const validUrl = rawUrl ? validateExternalHttpUrl(rawUrl) : null;
      if (!validUrl) continue;
      const key = validUrl.replace(/\/+$/, '').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const title = stripTagsSingleLine(pickString(obj, ['title', 'headline']) || '').slice(0, 220);
      if (!title) continue;
      const rawImg = pickString(obj, ['image', 'imageUrl', 'image_url', 'thumbnail']);
      const validImg = rawImg ? validateExternalHttpUrl(rawImg) : null;
      const publisher = stripTagsSingleLine(
        pickString(obj, ['source', 'publisher', 'engine']) || extractDomain(validUrl),
      ).slice(0, 100);

      items.push({
        id: `fs-news-${i}-${key.replace(/[^a-z0-9]/gi, '').slice(-14)}`,
        title,
        summary: stripTagsSingleLine(pickString(obj, ['snippet', 'summary', 'description', 'content']) || '').slice(0, 320),
        url: validUrl,
        publisher,
        category: options.category,
        publishedAt: pickString(obj, ['publishedAt', 'published_at', 'publishedDate', 'published_date', 'date', 'pubDate']),
        accessedAt,
        imageUrl: validImg,
        credibility: classifyDomainCredibility(validUrl),
        classification: 'developing',
        relatedStories: [],
        clusterSize: 1,
      });
      if (items.length >= maxResults) break;
    }

    const payload: FreeSearchNewsPayload = {
      ok: items.length > 0,
      configured: true,
      reachable: true,
      items,
      errorCode: items.length > 0 ? null : 'no_results',
      error: items.length > 0 ? null : 'FreeSearch returned no news items.',
      cached: false,
      latencyMs: res.latencyMs,
    };
    if (payload.ok) newsCache.set(cacheKey, payload);
    return payload;
  } catch {
    return {
      ok: false,
      configured: true,
      reachable: true,
      items: [],
      errorCode: 'invalid_response',
      error: 'FreeSearch /news returned invalid JSON.',
      cached: false,
      latencyMs: res.latencyMs,
    };
  }
}

export async function extractWithFreeSearch(rawUrl: string, scopeKey?: string): Promise<FreeSearchExtractPayload> {
  const scope = normalizeScopeKey(scopeKey);
  const validUrl = validateExternalHttpUrl(rawUrl);
  if (!validUrl) {
    return {
      ok: false,
      configured: isFreeSearchConfigured(scope),
      url: rawUrl,
      title: null,
      author: null,
      publishedAt: null,
      content: '',
      errorCode: 'invalid_response',
      error: 'Only public http:// and https:// URLs are permitted.',
      latencyMs: 0,
    };
  }

  const cacheKey = `${scope}|${validUrl}`;
  const cached = extractCache.get(cacheKey);
  if (cached) {
    recordCacheHit('freesearch');
    return cached;
  }

  let res = await fetchFreeSearch(
    '/extract',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: validUrl }),
    },
    { timeoutMs: 18_000, retries: 1, scopeKey: scope },
  );

  // If the deployed service exposes GET /extract?url=..., adapt gracefully once on 405
  if (!res.ok && res.configured && res.error.includes('HTTP 405')) {
    const qs = new URLSearchParams({ url: validUrl });
    res = await fetchFreeSearch(`/extract?${qs.toString()}`, { method: 'GET' }, { timeoutMs: 18_000, retries: 0, scopeKey: scope });
  }

  if (!res.ok) {
    return {
      ok: false,
      configured: res.configured,
      url: validUrl,
      title: null,
      author: null,
      publishedAt: null,
      content: '',
      errorCode: res.code,
      error: res.error,
      latencyMs: res.latencyMs,
    };
  }

  try {
    const json = (await res.res.json()) as Record<string, unknown>;
    const content = (pickString(json, ['content', 'text', 'markdown', 'body', 'extract']) || '').slice(0, 14_000);
    const payload: FreeSearchExtractPayload = {
      ok: content.length > 0,
      configured: true,
      url: validUrl,
      title: pickString(json, ['title']),
      author: pickString(json, ['author']),
      publishedAt: pickString(json, ['publishedAt', 'published_at', 'publishedDate', 'date']),
      content,
      errorCode: content.length > 0 ? null : 'no_results',
      error: content.length > 0 ? null : 'No readable content returned from /extract.',
      latencyMs: res.latencyMs,
    };
    if (payload.ok) extractCache.set(cacheKey, payload);
    return payload;
  } catch {
    return {
      ok: false,
      configured: true,
      url: validUrl,
      title: null,
      author: null,
      publishedAt: null,
      content: '',
      errorCode: 'invalid_response',
      error: 'FreeSearch /extract returned invalid JSON.',
      latencyMs: res.latencyMs,
    };
  }
}
