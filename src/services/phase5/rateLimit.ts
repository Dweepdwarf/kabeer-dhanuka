/**
 * Phase 5 Rate-Limit & Transient Retry Helper.
 *
 * Handles HTTP 429 (Retry-After) and transient 5xx responses cleanly across
 * Google Workspace, Meta Graph API, WhatsApp Business, Telegram, and Discord.
 */

export class RateLimitExhaustedError extends Error {
  readonly status: number;
  readonly retryAfterMs: number;
  readonly service: string;

  constructor(service: string, status: number, retryAfterMs: number) {
    super(`${service} rate limit reached (HTTP ${status}). Please wait ${Math.ceil(retryAfterMs / 1000)}s and try again.`);
    this.name = 'RateLimitExhaustedError';
    this.service = service;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface RateLimitOptions {
  service: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
  if (!headerVal) return fallbackMs;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 60_000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 60_000);
  }
  return fallbackMs;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function fetchWithRateLimitBackoff(
  url: string,
  init: RequestInit = {},
  options: RateLimitOptions,
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? fetch;
  const sleepFn = options.sleepImpl ?? defaultSleep;
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 400;
  const maxDelayMs = options.maxDelayMs ?? 8000;

  let attempt = 0;
  while (true) {
    const res = await fetchFn(url, init);
    const retryable = res.status === 429 || res.status === 503 || res.status === 502;
    if (!retryable) {
      return res;
    }

    const backoff = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
    const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after') ?? null, backoff);

    if (attempt >= maxRetries) {
      throw new RateLimitExhaustedError(options.service, res.status, retryAfterMs);
    }

    await sleepFn(retryAfterMs);
    attempt += 1;
  }
}
