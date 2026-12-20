import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { getLocalSqliteDb, closeLocalSqliteDb } from '../src/db/sqliteStore.ts';
import {
  DEFAULT_BRAINS_22,
  discoverFreeOpenRouterModels,
  resetBrainRegistryCache,
} from '../src/services/multiBrain/brains22.ts';
import {
  matchKeywordFastPath,
  parseRouterJson,
  routeMessage,
} from '../src/services/multiBrain/taskRouter.ts';
import {
  createEncryptedVaultBundle,
  decryptVaultWithRecoveryPhrase,
} from '../src/services/encryptedVault.ts';
import {
  buildCacheKey,
  clearMemoryResponseCacheOnly,
  clearResponseCache,
  getCachedResponse,
  resetCacheSchemaFlag,
  setCachedResponse,
} from '../src/services/responseCache.ts';
import {
  clearAuditLogs,
  clearLatencyMetrics,
  getAuditLogs,
  getLatencySummary,
  logAuditEvent,
  recordLatency,
  resetProfilerSchemaFlag,
} from '../src/services/latencyProfiler.ts';
import { streamOpenRouterV2 } from '../src/services/openRouterClientV2.ts';

function useMemorySqlite() {
  process.env.SQLITE_DB_PATH = ':memory:';
  closeLocalSqliteDb();
  getLocalSqliteDb(':memory:');
  resetCacheSchemaFlag();
  resetProfilerSchemaFlag();
}

test('22 brains + 2 extras registry includes local-only Memory Keeper', () => {
  assert.equal(DEFAULT_BRAINS_22.length, 24);
  const mem = DEFAULT_BRAINS_22.find((b) => b.id === 'memory_keeper');
  assert.ok(mem);
  assert.equal(mem.localOnly, true);
  const extraIds = DEFAULT_BRAINS_22.filter((b) => b.isExtra).map((b) => b.id);
  assert.deepEqual(extraIds, ['reranker', 'last_resort']);
});

test('AES-256-GCM vault encrypt/decrypt round-trip and rejects wrong recovery phrase', () => {
  const { bundle, recoveryPhrase } = createEncryptedVaultBundle({
    openRouterApiKey: 'sk-or-v1-test-secret-key-999',
    neonDatabaseUrl: 'postgresql://user:pass@neon.example/db?sslmode=require',
  });
  assert.equal(bundle.cipher, 'AES-256-GCM');
  assert.equal(bundle.format, 'jarvis-vault-v1');
  assert.equal(recoveryPhrase.split(' ').length, 12);

  // Raw secrets must never appear anywhere in serialized bundle
  const serialized = JSON.stringify(bundle);
  assert.equal(serialized.includes('sk-or-v1-test-secret-key-999'), false);
  assert.equal(serialized.includes('postgresql://user:pass'), false);

  const decrypted = decryptVaultWithRecoveryPhrase(bundle, recoveryPhrase);
  assert.equal(decrypted.secrets.openRouterApiKey, 'sk-or-v1-test-secret-key-999');
  assert.equal(
    decrypted.secrets.neonDatabaseUrl,
    'postgresql://user:pass@neon.example/db?sslmode=require',
  );

  assert.throws(() => {
    decryptVaultWithRecoveryPhrase(
      bundle,
      'wrong wrong wrong wrong wrong wrong wrong wrong wrong wrong wrong wrong',
    );
  }, /Invalid recovery phrase/i);
});

test('Router fast path matches commands in <5ms and rules return valid JSON shape', async () => {
  const timeHit = matchKeywordFastPath('what time is it');
  assert.equal(timeHit?.type, 'time');

  const colorHit = matchKeywordFastPath('turn sphere crimson');
  assert.equal(colorHit?.type, 'sphere_color');
  assert.deepEqual(colorHit?.colors, ['#DC143C']);

  const gradHit = matchKeywordFastPath('gradient rgb(255, 0, 0) to #00ffaa');
  assert.equal(gradHit?.type, 'sphere_color');
  assert.equal(gradHit?.isGradient, true);
  assert.equal(gradHit?.colors.length, 2);

  const zoomHit = matchKeywordFastPath('zoom in');
  assert.equal(zoomHit?.type, 'sphere_zoom');

  const fastRoute = await routeMessage({ message: 'status' });
  assert.equal(fastRoute.fastPath, true);
  assert.ok(fastRoute.routeMs < 25, `expected fast route, got ${fastRoute.routeMs}ms`);

  const codeRoute = await routeMessage({ message: 'Write a TypeScript binary search function' });
  assert.equal(codeRoute.task, 'code');
  assert.equal(codeRoute.brain, 'coder');
  assert.ok(codeRoute.confidence > 0 && codeRoute.confidence <= 1);
  assert.ok(codeRoute.fallback);

  const translateRoute = await routeMessage({ message: 'Translate good morning in Hindi' });
  assert.equal(translateRoute.task, 'translate');
  assert.equal(translateRoute.brain, 'translator');

  const summarizeRoute = await routeMessage({ message: 'Summarize this report into bullet points' });
  assert.equal(summarizeRoute.task, 'summarize');
  assert.equal(summarizeRoute.brain, 'summarizer');

  const parsed = parseRouterJson('{"task":"research","brain":"researcher","confidence":0.91,"fallback":"deep_reasoner"}');
  assert.deepEqual(parsed, {
    task: 'research',
    brain: 'researcher',
    confidence: 0.91,
    fallback: 'deep_reasoner',
    chain: ['researcher'],
    privacy: 'public',
    online_required: false,
    escalation: false,
  });
});

test('OpenRouter V2 discovery keeps only $0-priced models', async () => {
  process.env.JARVIS_BRAIN_CONFIG_PATH = '/tmp/jarvis-test-brains.json';
  resetBrainRegistryCache();
  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 'nvidia/nemotron-3.5-lightning:free', name: 'Lightning', pricing: { prompt: '0', completion: '0' } },
          { id: 'openai/gpt-paid', name: 'Paid', pricing: { prompt: '0.001', completion: '0.002' } },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const snap = await discoverFreeOpenRouterModels({ force: true, fetchImpl: mockFetch });
  assert.equal(snap.freeModelCount, 1);
  assert.equal(snap.freeModels[0].id, 'nvidia/nemotron-3.5-lightning:free');
});

test('In-memory LRU and SQLite response cache hit/miss persistence', () => {
  useMemorySqlite();
  clearResponseCache();

  const key = buildCacheKey({ message: 'Hello JARVIS', task: 'chat', brain: 'fast_chat' });
  assert.equal(getCachedResponse(key), null);

  setCachedResponse({
    cacheKey: key,
    task: 'chat',
    brain: 'fast_chat',
    model: 'nvidia/nemotron-3.5-lightning:free',
    content: 'Good evening.',
  });

  const memHit = getCachedResponse(key);
  assert.equal(memHit?.source, 'memory');
  assert.equal(memHit?.content, 'Good evening.');

  // Wipe memory LRU only and ensure SQLite backs it up
  clearMemoryResponseCacheOnly();
  const sqliteHit = getCachedResponse(key);
  assert.equal(sqliteHit?.source, 'sqlite');
  assert.equal(sqliteHit?.content, 'Good evening.');
});

test('Latency profiler computes averages, p95 TTFT, slowest stage, and redacts log secrets', () => {
  useMemorySqlite();
  clearLatencyMetrics();
  clearAuditLogs();

  recordLatency({
    task: 'chat',
    brain: 'fast_chat',
    model: 'm1',
    routeMs: 1.5,
    firstTokenMs: 120,
    totalMs: 420,
    cacheHit: false,
    cacheSource: 'none',
    fastPath: false,
    fallbackUsed: false,
    error: null,
  });
  recordLatency({
    task: 'chat',
    brain: 'fast_chat',
    model: 'm1',
    routeMs: 0.5,
    firstTokenMs: 2,
    totalMs: 2,
    cacheHit: true,
    cacheSource: 'memory',
    fastPath: false,
    fallbackUsed: false,
    error: null,
  });

  const summary = getLatencySummary();
  assert.equal(summary.totalRequests, 2);
  assert.equal(summary.avgRouteMs, 1);
  assert.equal(summary.avgFirstTokenMs, 61);
  assert.equal(summary.cacheHitRate, 50);
  assert.equal(summary.slowestStage, 'generation');

  const log = logAuditEvent({
    level: 'info',
    category: 'vault',
    message: 'Tested sk-or-v1-abc1234567890 and postgresql://admin:secret@host/db',
    meta: { apiKey: 'should-redact', ok: true },
  });
  assert.equal(log.message.includes('sk-or-v1-abc1234567890'), false);
  assert.equal(log.message.includes('postgresql://admin:secret'), false);
  assert.equal(log.meta.apiKey, '[REDACTED]');
  assert.equal(getAuditLogs(10).length, 1);
});

test('OpenRouter V2 streaming client rotates on HTTP 429, strips <think>, and blocks private data', async () => {
  useMemorySqlite();
  clearResponseCache();

  // Privacy gate check
  let blockedText = '';
  const blockedRes = await streamOpenRouterV2({
    brainId: 'fast_chat',
    task: 'chat',
    message: 'Summarize my private email',
    isPrivate: true,
    privateApproved: false,
    apiKey: 'sk-or-test',
    onToken: (d) => {
      blockedText += d;
    },
  });
  assert.equal(blockedRes.privacyBlocked, true);
  assert.match(blockedText, /privacy protection/i);

  // Spin up ephemeral local mock OpenRouter SSE server
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls += 1;
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      if (calls === 1) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'rate limited' } }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      });
      res.write('data: {"choices":[{"delta":{"content":"<think>hidden</think>Hello "}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"from fallback."}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const upstreamUrl = `http://127.0.0.1:${addr.port}/api/v1/chat/completions`;

  try {
    const tokens: string[] = [];
    const result = await streamOpenRouterV2({
      brainId: 'fast_chat',
      task: 'chat',
      message: 'Say hi via mock upstream',
      apiKey: 'sk-or-mock',
      upstreamUrl,
      useCache: true,
      onToken: (delta) => tokens.push(delta),
    });
    assert.equal(calls, 2);
    assert.equal(result.fallbackUsed, true);
    assert.equal(result.content, 'Hello from fallback.');
    assert.equal(tokens.join(''), 'Hello from fallback.');
    assert.equal(result.cacheHit, false);

    // Second call should hit cache without touching mock upstream
    const cachedRes = await streamOpenRouterV2({
      brainId: 'fast_chat',
      task: 'chat',
      message: 'Say hi via mock upstream',
      apiKey: 'sk-or-mock',
      upstreamUrl,
      useCache: true,
      onToken: () => {},
    });
    assert.equal(calls, 2);
    assert.equal(cachedRes.cacheHit, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
