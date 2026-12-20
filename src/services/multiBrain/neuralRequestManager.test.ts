import assert from 'node:assert/strict';
import test from 'node:test';
import type { OpenRouterModelInfo } from '../modelManager.ts';
import { buildAutonomousAssignments } from './modelIntelligenceEngine.ts';
import {
  ALL_FREE_UNAVAILABLE_NOTICE,
  compressHistoryForRequest,
  createCallBudget,
  FAILOVER_SWITCH_NOTICE,
  NeuralRequestManager,
  PREFERRED_PRIMARY_MODEL,
  scrubOutboundSecrets,
  type TransportAdapter,
} from './neuralRequestManager.ts';

function makeModel(overrides: Partial<OpenRouterModelInfo> & { id: string }): OpenRouterModelInfo {
  return {
    name: overrides.id,
    provider: overrides.id.split('/')[0] || 'openrouter',
    description: '',
    contextLength: 262_144,
    isFree: overrides.id.endsWith(':free') || overrides.id === 'openrouter/free',
    promptPricePerMillion: overrides.isFree === false ? 2.5 : 0,
    completionPricePerMillion: overrides.isFree === false ? 10 : 0,
    supportsVision: false,
    supportsTools: true,
    supportsReasoning: true,
    supportsStructuredOutput: true,
    supportsTextOutput: true,
    supportsAudio: false,
    isAlias: false,
    ...overrides,
  };
}

const TEST_CATALOG: OpenRouterModelInfo[] = [
  makeModel({ id: 'prime-intellect/intellect-4:free', name: 'INTELLECT-4 (free)', contextLength: 1_048_576 }),
  makeModel({ id: 'prime-intellect/intellect-4', name: 'INTELLECT-4 (paid)', isFree: false, contextLength: 1_048_576 }),
  makeModel({ id: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning (free)', contextLength: 1_000_000 }),
  makeModel({ id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra (free)', contextLength: 1_000_000 }),
  makeModel({ id: 'z-ai/glm-5.3:free', name: 'GLM-5.3 (free)', contextLength: 1_048_576 }),
  makeModel({ id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL (free)', supportsVision: true, contextLength: 1_000_000 }),
  makeModel({ id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B (free)', supportsVision: true }),
  makeModel({ id: 'openrouter/free', name: 'OpenRouter Free Router', supportsVision: true, contextLength: 200_000 }),
];

test('INTELLECT-4 free is assigned as primary reasoning model with fast backup and never vision', () => {
  const built = buildAutonomousAssignments({
    catalog: TEST_CATALOG,
    freeOnly: true,
  });

  assert.equal(built.primaryModel, PREFERRED_PRIMARY_MODEL);
  assert.equal(built.reasoningModel, PREFERRED_PRIMARY_MODEL);
  assert.equal(built.fastModel, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(built.assignments.reasoning.fallback1, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(built.codingModel, 'z-ai/glm-5.3:free');
  assert.equal(built.visionModel, 'nvidia/nemotron-3.5-super-vl:free');
  assert.notEqual(built.visionModel, PREFERRED_PRIMARY_MODEL);
});

test('1 & 2 & 3. INTELLECT-4 handles primary requests, and 429 triggers automatic failover keeping context', async () => {
  const calls: Array<{ model: string; prompt: string; historyLen: number }> = [];
  let shouldFailIntellect = false;

  const transport: TransportAdapter = {
    chat: async (args) => {
      calls.push({ model: args.model, prompt: args.prompt, historyLen: args.history.length });
      if (args.model === PREFERRED_PRIMARY_MODEL && shouldFailIntellect) {
        return {
          ok: false,
          error: {
            status: 429,
            code: 'RATE_LIMITED',
            message: 'Rate limit exceeded temporarily',
            retryable: true,
          },
          diagnostics: { attempts: 1, retryNotes: [], retryAfterMs: 25_000 },
        };
      }
      return {
        ok: true,
        text: `Reply from ${args.model}: ${args.prompt}`,
        model: args.model,
        usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
        usedFallback: false,
      };
    },
    stream: async () => {
      throw new Error('not used');
    },
    vision: async () => {
      throw new Error('not used');
    },
  };

  const mgr = new NeuralRequestManager({ transport });

  // Normal call succeeds on INTELLECT-4
  const first = await mgr.execute({
    mode: 'chat',
    scopeKey: 's1',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 'You are JARVIS.',
    prompt: 'Plan my day',
    history: [{ role: 'user', content: 'I prefer morning deep work.' }],
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.model, PREFERRED_PRIMARY_MODEL);
    assert.equal(first.usedFallback, false);
    assert.equal(first.failoverNotice, null);
  }

  // Trigger 429 on INTELLECT-4 — should automatically fail over to Nemotron Lightning with context intact
  shouldFailIntellect = true;
  const second = await mgr.execute({
    mode: 'chat',
    scopeKey: 's1',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 'You are JARVIS.',
    prompt: 'Continue the plan',
    history: [{ role: 'user', content: 'I prefer morning deep work.' }],
  });
  assert.equal(second.ok, true);
  if (second.ok) {
    assert.equal(second.model, 'nvidia/nemotron-3.5-lightning:free');
    assert.equal(second.usedFallback, true);
    assert.equal(second.failoverNotice, FAILOVER_SWITCH_NOTICE);
  }
  assert.equal(calls[calls.length - 1].historyLen, 1);

  // Subsequent call should SKIP cooled-down INTELLECT-4 immediately (zero wasted request)
  const callsBefore = calls.length;
  const third = await mgr.execute({
    mode: 'chat',
    scopeKey: 's1',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 'You are JARVIS.',
    prompt: 'Third step',
  });
  assert.equal(third.ok, true);
  assert.equal(calls.length, callsBefore + 1);
  assert.equal(calls[calls.length - 1].model, 'nvidia/nemotron-3.5-lightning:free');

  // Verify real telemetry
  const snap = mgr.getSnapshot();
  assert.equal(snap.totalFailovers, 1);
  const intStat = snap.models.find((m) => m.model === PREFERRED_PRIMARY_MODEL);
  assert.ok(intStat);
  assert.equal(intStat.status, 'cooldown');
  assert.equal(intStat.rateLimits, 1);
});

test('4. Daily quota exhaustion skips model without endless retries', async () => {
  const attempts: string[] = [];
  const transport: TransportAdapter = {
    chat: async (args) => {
      attempts.push(args.model);
      if (args.model === PREFERRED_PRIMARY_MODEL) {
        return {
          ok: false,
          error: {
            status: 429,
            code: 'RATE_LIMITED',
            message: 'Rate limit exceeded: free-models-per-day quota exhausted',
            retryable: false,
          },
        };
      }
      return {
        ok: true,
        text: 'Backup answer',
        model: args.model,
        usage: null,
        usedFallback: false,
      };
    },
    stream: async () => {
      throw new Error('not used');
    },
    vision: async () => {
      throw new Error('not used');
    },
  };

  const mgr = new NeuralRequestManager({ transport });
  await mgr.execute({
    mode: 'chat',
    scopeKey: 's2',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 'JARVIS',
    prompt: 'First',
  });
  await mgr.execute({
    mode: 'chat',
    scopeKey: 's2',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 'JARVIS',
    prompt: 'Second',
  });

  assert.equal(attempts.filter((m) => m === PREFERRED_PRIMARY_MODEL).length, 1);
  const stat = mgr.getSnapshot().models.find((m) => m.model === PREFERRED_PRIMARY_MODEL);
  assert.equal(stat?.status, 'daily_quota');
  assert.equal(stat?.dailyQuotaHits, 1);
});

test('5 & 6. Provider outage and streaming errors before/after first token are handled safely', async () => {
  let streamCase: 'before_token' | 'mid_stream' = 'before_token';
  const transport: TransportAdapter = {
    chat: async (args) => {
      if (args.model === PREFERRED_PRIMARY_MODEL) {
        return {
          ok: false,
          error: { status: 503, code: 'UPSTREAM_ERROR', message: 'Service unavailable', retryable: true },
        };
      }
      return { ok: true, text: 'Recovered', model: args.model, usage: null, usedFallback: false };
    },
    stream: async (args) => {
      if (streamCase === 'before_token' && args.model === PREFERRED_PRIMARY_MODEL) {
        return {
          ok: false,
          error: { status: 502, code: 'UPSTREAM_ERROR', message: 'OpenRouter streaming error: dropped', retryable: true },
        };
      }
      if (streamCase === 'mid_stream') {
        args.onFirstToken?.(45, args.model);
        args.onDelta('Partial ');
        return {
          ok: false,
          error: { status: 502, code: 'UPSTREAM_ERROR', message: 'OpenRouter streaming error: reset', retryable: true },
        };
      }
      args.onFirstToken?.(38, args.model);
      args.onDelta('Streamed OK');
      return { ok: true, text: 'Streamed OK', model: args.model, usage: null, usedFallback: false };
    },
    vision: async () => {
      throw new Error('not used');
    },
  };

  const mgr = new NeuralRequestManager({ transport });

  // Stream error before first token fails over seamlessly
  let out1 = '';
  const r1 = await mgr.execute({
    mode: 'stream',
    scopeKey: 's3',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 'JARVIS',
    prompt: 'Hello stream',
    onDelta: (c) => { out1 += c; },
  });
  assert.equal(r1.ok, true);
  assert.equal(out1, 'Streamed OK');
  if (r1.ok) assert.equal(r1.ttftMs, 38);

  // Stream error AFTER tokens emitted must NOT append a second model's output
  streamCase = 'mid_stream';
  let out2 = '';
  const r2 = await mgr.execute({
    mode: 'stream',
    scopeKey: 's3',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: ['nvidia/nemotron-3.5-lightning:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
    systemInstruction: 'JARVIS',
    prompt: 'Mid stream fail',
    onDelta: (c) => { out2 += c; },
  });
  assert.equal(r2.ok, false);
  assert.equal(out2, 'Partial ');
});

test('7 & 11. Paid models are strictly rejected in free-only mode and exhaustion shows exact notice', async () => {
  const invoked: string[] = [];
  const transport: TransportAdapter = {
    chat: async (args) => {
      invoked.push(args.model);
      return {
        ok: false,
        error: { status: 429, code: 'RATE_LIMITED', message: 'rate limit', retryable: true },
      };
    },
    stream: async () => {
      throw new Error('not used');
    },
    vision: async () => {
      throw new Error('not used');
    },
  };

  const mgr = new NeuralRequestManager({ transport });
  const res = await mgr.execute({
    mode: 'chat',
    scopeKey: 's4',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: [makeModel({ id: 'prime-intellect/intellect-4', isFree: false })],
    freeOnly: true,
    allowPaidFallback: false,
    candidateModels: ['prime-intellect/intellect-4'],
    systemInstruction: 'JARVIS',
    prompt: 'Do not spend money',
  });
  assert.equal(res.ok, false);
  assert.equal(invoked.includes('prime-intellect/intellect-4'), false);
  assert.ok(mgr.getSnapshot().paidRejections >= 1);

  // All free models rate limited -> exact exhaustion notice
  const exMgr = new NeuralRequestManager({ transport });
  const exRes = await exMgr.execute({
    mode: 'chat',
    scopeKey: 's4',
    brainId: 'reasoning',
    apiKey: 'test-key',
    catalog: [makeModel({ id: PREFERRED_PRIMARY_MODEL, isFree: true })],
    freeOnly: true,
    allowPaidFallback: false,
    candidateModels: [PREFERRED_PRIMARY_MODEL],
    systemInstruction: 'JARVIS',
    prompt: 'Wait politely',
  });
  assert.equal(exRes.ok, false);
  if (!exRes.ok) assert.equal(exRes.error.message, ALL_FREE_UNAVAILABLE_NOTICE);
});

test('8. Deduplication, caching, secret scrubbing, history compression, and call budgets work', async () => {
  let hits = 0;
  const transport: TransportAdapter = {
    chat: async (args) => {
      hits += 1;
      await new Promise((r) => setTimeout(r, 25));
      assert.ok(!args.prompt.includes('sk-or-v1-secretkey1234567890'));
      return {
        ok: true,
        text: 'Clean cached response',
        model: args.model,
        usage: null,
        usedFallback: false,
      };
    },
    stream: async () => {
      throw new Error('not used');
    },
    vision: async () => {
      throw new Error('not used');
    },
  };

  const mgr = new NeuralRequestManager({ transport, maxConcurrency: 2, cacheTtlMs: 5_000 });
  const baseReq = {
    mode: 'chat' as const,
    scopeKey: 's5',
    brainId: 'reasoning' as const,
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL],
    systemInstruction: 'JARVIS',
    prompt: 'Summarize sk-or-v1-secretkey1234567890 safely',
    cacheable: true,
  };

  const [a, b] = await Promise.all([mgr.execute(baseReq), mgr.execute(baseReq)]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(hits, 1);

  const c = await mgr.execute(baseReq);
  assert.equal(c.ok, true);
  if (c.ok) assert.equal(c.cacheHit, true);
  assert.equal(hits, 1);

  assert.equal(
    scrubOutboundSecrets('Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc'),
    'Bearer [REDACTED_TOKEN]',
  );

  const compressed = compressHistoryForRequest(
    Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `Message ${i} ${'x'.repeat(200)}`,
    })),
    900,
  );
  assert.ok(compressed.length < 10);

  const budget = createCallBudget(1);
  budget.usedCalls = 1;
  const over = await mgr.execute({ ...baseReq, prompt: 'Different prompt', budget });
  assert.equal(over.ok, false);
});

test('maxAttempts caps failover so a rate-limited voice turn fails fast instead of cycling every model', async () => {
  const tried: string[] = [];
  const transport: TransportAdapter = {
    chat: async (args) => {
      tried.push(args.model);
      return {
        ok: false,
        error: { status: 429, code: 'RATE_LIMITED', message: 'Rate limit exceeded', retryable: true },
        diagnostics: { attempts: 1, retryNotes: [], retryAfterMs: 25_000 },
      };
    },
    stream: async () => {
      throw new Error('not used');
    },
    vision: async () => {
      throw new Error('not used');
    },
  };
  const mgr = new NeuralRequestManager({ transport });
  const res = await mgr.execute({
    mode: 'chat',
    scopeKey: 'voice-cap',
    brainId: 'fast',
    apiKey: 'test-key',
    catalog: TEST_CATALOG,
    freeOnly: true,
    candidateModels: [
      PREFERRED_PRIMARY_MODEL,
      'nvidia/nemotron-3.5-lightning:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
    ],
    systemInstruction: 'You are JARVIS.',
    prompt: 'hello',
    history: [],
    maxAttempts: 2,
  });
  assert.equal(res.ok, false);
  assert.equal(tried.length, 2);
});
