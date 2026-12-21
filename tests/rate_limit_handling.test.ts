import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resetCentralModelConfig,
  updateCentralModelConfig,
  VISION_CENTRAL_MODEL_ID,
} from '../src/config/visionModelConfig.ts';
import {
  callVisionUnifiedModel,
  cancelQueuedRequests,
  classifyOpenRouterHttpError,
  computeRetryDelayMs,
  getQueueSnapshot,
  isNetworkError,
  NEMOTRON_BUSY_EXHAUSTED_MESSAGE,
  NEMOTRON_BUSY_MESSAGE,
  parseRetryAfterMs,
  redactPotentialSecrets,
  resetApiHealthStats,
  VisionApiError,
  type VisionRetryEvent,
} from '../src/services/visionUnifiedClient.ts';
import { getAuditLogs, clearAuditLogs } from '../src/services/latencyProfiler.ts';

function jsonResponse(body: unknown, status: number, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
  });
}

test('parseRetryAfterMs parses seconds, HTTP-date, x-ratelimit-reset, and caps at 30s', () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  assert.equal(parseRetryAfterMs('2', null, now), 2000);
  assert.equal(parseRetryAfterMs('0.5', null, now), 500);
  assert.equal(parseRetryAfterMs('120', null, now), 30_000);

  const futureDate = new Date(now + 5000).toUTCString();
  assert.equal(parseRetryAfterMs(futureDate, null, now), 5000);

  const resetEpochSec = String(Math.floor((now + 3000) / 1000));
  assert.equal(parseRetryAfterMs(null, resetEpochSec, now), 3000);
  assert.equal(parseRetryAfterMs(null, null, now), null);
});

test('computeRetryDelayMs uses exponential backoff with jitter and honors Retry-After', () => {
  const d0 = computeRetryDelayMs({ attempt: 0, baseDelayMs: 500, maxDelayMs: 10_000, randomFn: () => 0 });
  const d1 = computeRetryDelayMs({ attempt: 1, baseDelayMs: 500, maxDelayMs: 10_000, randomFn: () => 0 });
  const d2 = computeRetryDelayMs({ attempt: 2, baseDelayMs: 500, maxDelayMs: 10_000, randomFn: () => 0 });
  assert.equal(d0, 500);
  assert.equal(d1, 1000);
  assert.equal(d2, 2000);

  const withJitter = computeRetryDelayMs({ attempt: 0, baseDelayMs: 500, maxDelayMs: 10_000, randomFn: () => 0.99 });
  assert.ok(withJitter > 500 && withJitter <= 625, `Expected jittered delay in (500, 625], got ${withJitter}`);

  const withRetryAfter = computeRetryDelayMs({
    attempt: 0,
    retryAfterMs: 1500,
    baseDelayMs: 100,
    maxDelayMs: 10_000,
    randomFn: () => 0,
  });
  assert.equal(withRetryAfter, 1500);

  const capped = computeRetryDelayMs({
    attempt: 5,
    retryAfterMs: 60_000,
    baseDelayMs: 500,
    maxDelayMs: 4000,
    randomFn: () => 1,
  });
  assert.equal(capped, 4000);
});

test('classifyOpenRouterHttpError handles 429, 401, 402, 403, 408, 500, 502, 503 separately', () => {
  const e429 = classifyOpenRouterHttpError({ status: 429, modelId: VISION_CENTRAL_MODEL_ID, retryAfterMs: 1200 });
  assert.equal(e429.code, 'RATE_LIMITED');
  assert.equal(e429.httpStatus, 429);
  assert.equal(e429.retryable, true);
  assert.equal(e429.retryAfterMs, 1200);
  assert.equal(e429.message, NEMOTRON_BUSY_MESSAGE);

  const e401 = classifyOpenRouterHttpError({ status: 401, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e401.code, 'AUTH_FAILED');
  assert.equal(e401.retryable, false);

  const e402 = classifyOpenRouterHttpError({ status: 402, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e402.code, 'PAYMENT_REQUIRED');
  assert.equal(e402.retryable, false);

  const e403 = classifyOpenRouterHttpError({ status: 403, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e403.code, 'FORBIDDEN');
  assert.equal(e403.retryable, false);

  const e408 = classifyOpenRouterHttpError({ status: 408, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e408.code, 'REQUEST_TIMEOUT');
  assert.equal(e408.retryable, true);

  const e500 = classifyOpenRouterHttpError({ status: 500, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e500.code, 'SERVER_ERROR');
  assert.equal(e500.retryable, true);

  const e502 = classifyOpenRouterHttpError({ status: 502, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e502.code, 'BAD_GATEWAY');
  assert.equal(e502.retryable, true);

  const e503 = classifyOpenRouterHttpError({ status: 503, modelId: VISION_CENTRAL_MODEL_ID });
  assert.equal(e503.code, 'SERVICE_UNAVAILABLE');
  assert.equal(e503.retryable, true);

  assert.equal(isNetworkError(new TypeError('fetch failed')), true);
  assert.equal(isNetworkError(Object.assign(new Error('reset'), { code: 'ECONNRESET' })), true);
  assert.equal(isNetworkError(new DOMException('aborted', 'AbortError')), false);
});

test('retries HTTP 429 with Retry-After and recovers cleanly on Nemotron without switching models', async () => {
  resetCentralModelConfig();
  resetApiHealthStats();
  let calls = 0;
  const retryEvents: VisionRetryEvent[] = [];

  const mockFetch: typeof fetch = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(String(init?.body ?? '{}'));
    assert.equal(body.model, VISION_CENTRAL_MODEL_ID);
    if (calls <= 2) {
      return jsonResponse({ error: { message: 'Rate limited' } }, 429, { 'Retry-After': '0.05' });
    }
    return jsonResponse(
      {
        choices: [{ message: { content: 'Recovered from rate limit.' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      },
      200,
    );
  };

  const result = await callVisionUnifiedModel({
    brainId: 'fast_chat',
    task: 'chat',
    systemPrompt: 'Test system prompt',
    message: 'Hello recovery test',
    apiKey: 'sk-or-v1-testkey1234567890',
    preferredProvider: 'openrouter',
    stream: false,
    useCache: false,
    maxRetries: 3,
    retryBaseDelayMs: 50,
    maxRetryDelayMs: 500,
    fetchImpl: mockFetch,
    onRetry: (ev) => retryEvents.push(ev),
  });

  assert.equal(calls, 3);
  assert.equal(result.model, VISION_CENTRAL_MODEL_ID);
  assert.equal(result.content, 'Recovered from rate limit.');
  assert.equal(result.fallbackUsed, false);
  assert.equal(retryEvents.length, 2);
  assert.equal(retryEvents[0].message, NEMOTRON_BUSY_MESSAGE);
  assert.equal(retryEvents[0].attempt, 1);
  assert.equal(retryEvents[0].maxRetries, 3);
  assert.equal(retryEvents[0].retryAfterMs, 50);
  assert.equal(retryEvents[1].attempt, 2);
});

test('stops retrying after maxRetries on persistent HTTP 429 and never fabricates an answer', async () => {
  resetCentralModelConfig();
  resetApiHealthStats();
  let calls = 0;

  const mockFetch: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({ error: { message: 'Still rate limited' } }, 429, { 'Retry-After': '0.02' });
  };

  await assert.rejects(
    () =>
      callVisionUnifiedModel({
        brainId: 'fast_chat',
        task: 'chat',
        systemPrompt: 'Test system prompt',
        message: 'Exhaust retry test',
        apiKey: 'sk-or-v1-testkey1234567890',
        stream: false,
        useCache: false,
        maxRetries: 2,
        retryBaseDelayMs: 50,
        maxRetryDelayMs: 200,
        fetchImpl: mockFetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof VisionApiError);
      assert.equal(err.code, 'RATE_LIMITED');
      assert.equal(err.httpStatus, 429);
      assert.equal(err.message, NEMOTRON_BUSY_EXHAUSTED_MESSAGE);
      return true;
    },
  );
  // 1 initial attempt + 2 retries = 3 total calls (strictly bounded)
  assert.equal(calls, 3);
});

test('deduplicates identical concurrent in-flight non-streaming requests', async () => {
  resetCentralModelConfig();
  resetApiHealthStats();
  let calls = 0;

  const mockFetch: typeof fetch = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 40));
    return jsonResponse(
      {
        choices: [{ message: { content: 'Single upstream response' } }],
        usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 },
      },
      200,
    );
  };

  const base = {
    brainId: 'vision',
    task: 'vision_analysis',
    systemPrompt: 'Dedup test prompt',
    message: 'Identical concurrent request',
    apiKey: 'sk-or-v1-testkey1234567890',
    stream: false,
    useCache: false,
    maxRetries: 0,
    fetchImpl: mockFetch,
  };

  const [a, b] = await Promise.all([
    callVisionUnifiedModel(base),
    callVisionUnifiedModel(base),
  ]);

  assert.equal(calls, 1);
  assert.equal(a.content, 'Single upstream response');
  assert.equal(b.content, 'Single upstream response');
  assert.equal(a.deduplicated || b.deduplicated, true);
});

test('priority queue executes high-priority user chat ahead of background tasks and supports cancellation', async () => {
  resetCentralModelConfig();
  resetApiHealthStats();
  updateCentralModelConfig({ maxConcurrentRequests: 1, maxQueueSize: 10 });

  const order: string[] = [];
  let releaseBlocker!: () => void;
  const blockerReady = new Promise<void>((resolve) => {
    releaseBlocker = resolve;
  });

  const mockFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    const userMsg = String(body.messages?.[body.messages.length - 1]?.content ?? '');
    order.push(userMsg);
    if (userMsg === 'blocker') {
      await blockerReady;
    } else {
      await new Promise((r) => setTimeout(r, 10));
    }
    return jsonResponse(
      {
        choices: [{ message: { content: `ok:${userMsg}` } }],
        usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
      },
      200,
    );
  };

  const base = {
    brainId: 'fast_chat',
    task: 'chat',
    systemPrompt: 'Queue order test',
    apiKey: 'sk-or-v1-testkey1234567890',
    stream: false,
    useCache: false,
    deduplicate: false,
    maxRetries: 0,
    fetchImpl: mockFetch,
  };

  const pBlocker = callVisionUnifiedModel({ ...base, message: 'blocker', priority: 'normal' });
  const pBg1 = callVisionUnifiedModel({ ...base, message: 'bg-1', priority: 'background' });
  const pBgCancel = callVisionUnifiedModel({ ...base, message: 'bg-cancel', priority: 'background' });
  const pHigh = callVisionUnifiedModel({ ...base, message: 'high-user', priority: 'high' });

  // Give microtasks a tick to enqueue
  await new Promise((r) => setTimeout(r, 10));
  const snap = getQueueSnapshot();
  assert.equal(snap.byPriority.high, 1);
  assert.equal(snap.byPriority.background, 2);

  // Cancel background queued job while keeping high-priority job
  const cancelled = cancelQueuedRequests({ priority: 'background', reason: 'test cancel' });
  assert.equal(cancelled, 2);

  releaseBlocker();
  await Promise.all([
    pBlocker,
    pHigh,
    assert.rejects(() => pBg1, (err: unknown) => err instanceof VisionApiError && err.code === 'CANCELLED'),
    assert.rejects(() => pBgCancel, (err: unknown) => err instanceof VisionApiError && err.code === 'CANCELLED'),
  ]);

  assert.deepEqual(order, ['blocker', 'high-user']);
  resetCentralModelConfig();
});

test('aborts cleanly during HTTP 429 retry backoff', async () => {
  resetCentralModelConfig();
  resetApiHealthStats();
  const controller = new AbortController();

  const mockFetch: typeof fetch = async () => {
    setTimeout(() => controller.abort(), 30);
    return jsonResponse({ error: { message: 'Busy' } }, 429, { 'Retry-After': '5' });
  };

  await assert.rejects(
    () =>
      callVisionUnifiedModel({
        brainId: 'fast_chat',
        task: 'chat',
        systemPrompt: 'Abort test',
        message: 'Cancel during backoff',
        apiKey: 'sk-or-v1-testkey1234567890',
        stream: false,
        useCache: false,
        maxRetries: 3,
        retryBaseDelayMs: 500,
        maxRetryDelayMs: 5000,
        fetchImpl: mockFetch,
        signal: controller.signal,
      }),
    (err: unknown) => {
      assert.ok(err instanceof VisionApiError);
      assert.equal(err.code, 'CANCELLED');
      return true;
    },
  );
});

test('handles network errors separately and redacts secrets/private text from logs', async () => {
  resetCentralModelConfig();
  resetApiHealthStats();
  clearAuditLogs();

  const fakeKey = 'sk-or-v1-supersecretkey999999999';
  const privateText = 'PRIVATE_DIARY_SECRET_TOKEN_XYZ123';
  assert.equal(
    redactPotentialSecrets(`Bearer ${fakeKey} https://example.com?api_key=abc123`),
    'Bearer [redacted-token] https://example.com?api_key=[redacted]',
  );

  const mockFetch: typeof fetch = async () => {
    throw new TypeError(`fetch failed using Bearer ${fakeKey}`);
  };

  await assert.rejects(
    () =>
      callVisionUnifiedModel({
        brainId: 'fast_chat',
        task: 'chat',
        systemPrompt: 'Network error test',
        message: privateText,
        apiKey: fakeKey,
        stream: false,
        useCache: false,
        maxRetries: 1,
        retryBaseDelayMs: 50,
        maxRetryDelayMs: 100,
        fetchImpl: mockFetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof VisionApiError);
      assert.equal(err.code, 'NETWORK_ERROR');
      assert.equal(err.message.includes(fakeKey), false);
      assert.equal(err.message.includes(privateText), false);
      return true;
    },
  );

  const logsText = JSON.stringify(getAuditLogs(50));
  assert.equal(logsText.includes(fakeKey), false);
  assert.equal(logsText.includes(privateText), false);
});
