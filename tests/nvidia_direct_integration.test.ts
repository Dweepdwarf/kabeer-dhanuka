import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NVIDIA_DIRECT_CHAT_ENDPOINT,
  NVIDIA_DIRECT_DEFAULT_MODEL_ID,
  NVIDIA_DIRECT_MODELS_ENDPOINT,
  resetCentralModelConfig,
  resetProviderRoutingPolicy,
  updateProviderRoutingPolicy,
  VISION_CENTRAL_MODEL_ID,
  VISION_OPENROUTER_CHAT_ENDPOINT,
} from '../src/config/visionModelConfig.ts';
import {
  callVisionUnifiedModel,
  getProviderHealthSnapshot,
  listOpenRouterCatalogModels,
  redactPotentialSecrets,
  resetProviderHealth,
  testNvidiaDirectConnection,
  type VisionFailoverEvent,
} from '../src/services/visionUnifiedClient.ts';

const TEST_OR_KEY = 'sk-or-v1-test-openrouter-secret-123456';
const TEST_NV_KEY = 'nvapi-test-nvidia-secret-abcdef123456';

function resetAll(): void {
  resetCentralModelConfig();
  resetProviderRoutingPolicy();
  resetProviderHealth();
}

function makeSseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(ev));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('1. NVIDIA Direct authentication: verifies Bearer auth, handles 401, and redacts nvapi- keys', async () => {
  resetAll();

  const seenHeaders: Array<Record<string, string>> = [];
  const okRes = await testNvidiaDirectConnection(TEST_NV_KEY, NVIDIA_DIRECT_DEFAULT_MODEL_ID, async (url, init) => {
    assert.equal(String(url), NVIDIA_DIRECT_MODELS_ENDPOINT);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    seenHeaders.push(headers);
    return new Response(
      JSON.stringify({
        data: [
          { id: 'meta/llama-3.1-8b-instruct' },
          { id: NVIDIA_DIRECT_DEFAULT_MODEL_ID },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });

  assert.equal(okRes.ok, true);
  assert.equal(okRes.modelAvailable, true);
  assert.equal(seenHeaders[0].authorization, `Bearer ${TEST_NV_KEY}`);
  assert.equal(okRes.models[0], NVIDIA_DIRECT_DEFAULT_MODEL_ID);
  assert.ok(okRes.latencyMs >= 0);

  const authFail = await testNvidiaDirectConnection('nvapi-bad-key-000000000', undefined, async () =>
    new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), { status: 401 }),
  );
  assert.equal(authFail.ok, false);
  assert.equal(authFail.httpStatus, 401);
  assert.match(authFail.error ?? '', /401/);

  const redacted = redactPotentialSecrets(`Failed with Authorization: Bearer ${TEST_NV_KEY} and key ${TEST_NV_KEY}`);
  assert.ok(!redacted.includes(TEST_NV_KEY));
  assert.match(redacted, /redacted/i);
});

test('2. Text generation on NVIDIA Direct uses exact endpoint, omits OpenRouter headers, and preserves requested model ID', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: null });

  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: Record<string, unknown> = {};

  const result = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Say hello concisely.',
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          model: 'private/nvidia/nemotron-3.5-super-120b-a12b',
          choices: [{ message: { content: 'Hello from NVIDIA Direct.' } }],
          usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(capturedUrl, NVIDIA_DIRECT_CHAT_ENDPOINT);
  assert.equal(capturedHeaders.authorization, `Bearer ${TEST_NV_KEY}`);
  assert.equal(capturedHeaders['x-title'], undefined);
  assert.equal(capturedHeaders['http-referer'], undefined);
  assert.equal(capturedBody.model, NVIDIA_DIRECT_DEFAULT_MODEL_ID);
  assert.equal(result.provider, 'nvidia');
  assert.equal(result.model, NVIDIA_DIRECT_DEFAULT_MODEL_ID);
  assert.equal(result.fallbackUsed, false);
  assert.equal(result.content, 'Hello from NVIDIA Direct.');
  assert.equal(result.usage.totalTokens, 17);
});

test('3. Image input: sends multimodal image_url data URL intact to NVIDIA Direct', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: null });
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

  let sentMessages: Array<{ role: string; content: unknown }> = [];
  const res = await callVisionUnifiedModel({
    brainId: 'vision',
    task: 'vision_analyze',
    systemPrompt: 'Describe the image.',
    message: 'What color is this pixel?',
    attachments: [{ kind: 'image', dataUrlOrUrl: tinyPng }],
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages: Array<{ role: string; content: unknown }> };
      sentMessages = body.messages;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'A solid white 1x1 pixel.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const userMsg = sentMessages.find((m) => m.role === 'user');
  assert.ok(Array.isArray(userMsg?.content));
  const parts = userMsg!.content as Array<{ type: string; image_url?: { url: string } }>;
  assert.ok(parts.some((p) => p.type === 'image_url' && p.image_url?.url === tinyPng));
  assert.equal(res.provider, 'nvidia');
  assert.match(res.content, /pixel/i);
});

test('4. Streaming SSE: emits tokens, strips <think> blocks, and tracks usage', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: null });

  const tokens: string[] = [];
  const res = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Stream a short greeting.',
    nvidiaApiKey: TEST_NV_KEY,
    stream: true,
    useCache: false,
    onToken: (delta) => tokens.push(delta),
    fetchImpl: async () =>
      makeSseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: '<think>planning</think>Good ' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'morning.' } }] })}\n\n`,
        `data: ${JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } })}\n\n`,
        'data: [DONE]\n\n',
      ]),
  });

  assert.equal(res.content, 'Good morning.');
  assert.equal(tokens.join(''), 'Good morning.');
  assert.ok(!res.content.includes('<think>'));
  assert.equal(res.usage.totalTokens, 13);
});

test('5. Tool calling: executes OpenAI-compatible tool_calls round-trip on NVIDIA Direct', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: null });

  let callNum = 0;
  let sawToolRole = false;

  const res = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'tool_test',
    systemPrompt: 'Use tools when needed.',
    message: 'What is 6 * 7?',
    nvidiaApiKey: TEST_NV_KEY,
    enableTools: true,
    customTools: [
      {
        type: 'function',
        function: {
          name: 'calculate_expression',
          description: 'Evaluates basic math.',
          parameters: {
            type: 'object',
            properties: { expression: { type: 'string' } },
            required: ['expression'],
          },
        },
      },
    ],
    stream: false,
    useCache: false,
    fetchImpl: async (_url, init) => {
      callNum += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages: Array<{ role: string }> };
      if (callNum === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_math_1',
                      type: 'function',
                      function: { name: 'calculate_expression', arguments: JSON.stringify({ expression: '6 * 7' }) },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      sawToolRole = body.messages.some((m) => m.role === 'tool');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '6 times 7 equals 42.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(callNum, 2);
  assert.equal(sawToolRole, true);
  assert.equal(res.provider, 'nvidia');
  assert.equal(res.toolResults.length, 1);
  assert.match(res.content, /42/);
});

test('6. Structured responses: preserves JSON payloads returned by NVIDIA Direct intact', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: null });

  const expectedJson = { action: 'show_preset', preset: 'human_brain', explode: true };
  const res = await callVisionUnifiedModel({
    brainId: 'vision',
    task: 'vision_analysis',
    systemPrompt: 'Return JSON only.',
    message: 'Show an exploded human brain.',
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(expectedJson) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });

  assert.deepEqual(JSON.parse(res.content), expectedJson);
});

test('7. Rate-limit handling on NVIDIA Direct: retries after HTTP 429 and recovers cleanly', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: null });

  let calls = 0;
  const retries: number[] = [];
  const res = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Ping.',
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    maxRetries: 2,
    retryBaseDelayMs: 50,
    maxRetryDelayMs: 120,
    onRetry: (ev) => retries.push(ev.httpStatus),
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Recovered on NVIDIA Direct.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(calls, 2);
  assert.deepEqual(retries, [429]);
  assert.equal(res.provider, 'nvidia');
  assert.equal(res.content, 'Recovered on NVIDIA Direct.');
  assert.equal(getProviderHealthSnapshot('nvidia', true).rateLimitHits, 1);
});

test('8. OpenRouter -> NVIDIA failover on 429 exhaustion and 503 preserves full context and announces failover', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'openrouter', backupProvider: 'nvidia' });

  const failovers: VisionFailoverEvent[] = [];
  const seenUrls: string[] = [];
  const capturedNvidiaMessages: Array<{ role: string; content: unknown }> = [];
  const history = [
    { role: 'user' as const, content: 'My project codename is Horizon.' },
    { role: 'assistant' as const, content: 'Got it, I will remember Horizon.' },
  ];

  const res = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Repeat my codename.',
    history,
    apiKey: TEST_OR_KEY,
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    maxRetries: 1,
    retryBaseDelayMs: 50,
    maxRetryDelayMs: 100,
    onFailover: (ev) => failovers.push(ev),
    fetchImpl: async (url, init) => {
      const urlStr = String(url);
      seenUrls.push(urlStr);
      if (urlStr === VISION_OPENROUTER_CHAT_ENDPOINT) {
        return new Response('busy', { status: 429, headers: { 'Retry-After': '0' } });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { messages?: Array<{ role: string; content: unknown }> };
      if (Array.isArray(parsed.messages)) {
        capturedNvidiaMessages.push(...parsed.messages);
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Your codename is Horizon.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(seenUrls.filter((u) => u === VISION_OPENROUTER_CHAT_ENDPOINT).length, 2);
  assert.equal(seenUrls.filter((u) => u === NVIDIA_DIRECT_CHAT_ENDPOINT).length, 1);
  assert.equal(failovers.length, 1);
  assert.equal(failovers[0].fromProvider, 'openrouter');
  assert.equal(failovers[0].toProvider, 'nvidia');
  assert.equal(failovers[0].toModel, NVIDIA_DIRECT_DEFAULT_MODEL_ID);
  assert.equal(res.provider, 'nvidia');
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.failoverFrom?.provider, 'openrouter');
  assert.ok(capturedNvidiaMessages.some((m) => String(m.content).includes('Horizon')));
  assert.equal(res.content, 'Your codename is Horizon.');

  // Also verify HTTP 503 failover
  const failovers503: VisionFailoverEvent[] = [];
  const res503 = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Status check?',
    apiKey: TEST_OR_KEY,
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    maxRetries: 0,
    onFailover: (ev) => failovers503.push(ev),
    fetchImpl: async (url) => {
      if (String(url) === VISION_OPENROUTER_CHAT_ENDPOINT) {
        return new Response('down', { status: 503 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Backup online.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });
  assert.equal(failovers503.length, 1);
  assert.equal(res503.provider, 'nvidia');
  assert.equal(res503.fallbackUsed, true);
});

test('9. Recovery & provider switching: supports NVIDIA primary -> OpenRouter backup and returning to OpenRouter primary', async () => {
  resetAll();
  updateProviderRoutingPolicy({ primaryProvider: 'nvidia', backupProvider: 'openrouter' });

  const failovers: VisionFailoverEvent[] = [];
  const switched = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Hello.',
    apiKey: TEST_OR_KEY,
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    maxRetries: 0,
    onFailover: (ev) => failovers.push(ev),
    fetchImpl: async (url) => {
      if (String(url) === NVIDIA_DIRECT_CHAT_ENDPOINT) {
        throw new TypeError('fetch failed');
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'OpenRouter backup handled it.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(failovers.length, 1);
  assert.equal(failovers[0].fromProvider, 'nvidia');
  assert.equal(failovers[0].toProvider, 'openrouter');
  assert.equal(switched.provider, 'openrouter');
  assert.equal(switched.model, VISION_CENTRAL_MODEL_ID);
  assert.equal(switched.fallbackUsed, true);

  // Switch back to OpenRouter primary once recovered
  updateProviderRoutingPolicy({ primaryProvider: 'openrouter', backupProvider: 'nvidia' });
  const recovered = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Are you back on primary?',
    apiKey: TEST_OR_KEY,
    nvidiaApiKey: TEST_NV_KEY,
    stream: false,
    useCache: false,
    maxRetries: 0,
    fetchImpl: async (url) => {
      assert.equal(String(url), VISION_OPENROUTER_CHAT_ENDPOINT);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Back on OpenRouter primary.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(recovered.provider, 'openrouter');
  assert.equal(recovered.fallbackUsed, false);
  assert.equal(recovered.content, 'Back on OpenRouter primary.');
});

test('10. NVIDIA Direct is default primary; OpenRouter is secondary and supports all catalog models directly', async () => {
  resetAll();
  const { getProviderRoutingPolicy } = await import('../src/config/visionModelConfig.ts');
  const defaultPolicy = getProviderRoutingPolicy();
  assert.equal(defaultPolicy.primaryProvider, 'nvidia');
  assert.equal(defaultPolicy.backupProvider, 'openrouter');

  // Verify full catalog fetch parses without truncating (simulate 620 models)
  const synthetic = Array.from({ length: 620 }, (_, i) => ({
    id: i === 0 ? 'anthropic/claude-sonnet-4' : i === 1 ? 'google/gemini-2.5-pro' : `lab-${i % 10}/model-${i}${i % 25 === 0 ? ':free' : ''}`,
    name: `Model ${i}`,
    context_length: 128000,
    architecture: { modality: i % 5 === 0 ? 'text+image->text' : 'text->text' },
    pricing: { prompt: i % 25 === 0 ? '0' : '0.000001', completion: i % 25 === 0 ? '0' : '0.000002' },
  }));
  const catalogRes = await listOpenRouterCatalogModels(async () =>
    new Response(JSON.stringify({ data: synthetic }), { status: 200 }),
  true);
  assert.equal(catalogRes.ok, true);
  assert.equal(catalogRes.total, 620);
  assert.ok(catalogRes.models.some((m) => m.id === 'anthropic/claude-sonnet-4'));
  assert.ok(catalogRes.models.some((m) => m.id === 'google/gemini-2.5-pro' && m.supportsVision));

  // Verify selecting an arbitrary OpenRouter model works directly (no MODEL_POLICY_VIOLATION)
  const patched = updateProviderRoutingPolicy({
    primaryProvider: 'openrouter',
    backupProvider: 'nvidia',
    openrouterModelId: 'anthropic/claude-sonnet-4',
  });
  assert.equal(patched.ok, true);

  let sentModel = '';
  const res = await callVisionUnifiedModel({
    brainId: 'general',
    task: 'chat',
    systemPrompt: 'You are VISION.',
    message: 'Confirm active model.',
    apiKey: TEST_OR_KEY,
    stream: false,
    useCache: false,
    fetchImpl: async (url, init) => {
      assert.equal(String(url), VISION_OPENROUTER_CHAT_ENDPOINT);
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      sentModel = body.model ?? '';
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Running selected OpenRouter model.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });
  assert.equal(sentModel, 'anthropic/claude-sonnet-4');
  assert.equal(res.model, 'anthropic/claude-sonnet-4');
  assert.equal(res.provider, 'openrouter');
});
