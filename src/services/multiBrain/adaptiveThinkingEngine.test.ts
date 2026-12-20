import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyLocalIntent,
  classifyThinkingLevel,
  evaluateSafeArithmetic,
  optimizeConversationContext,
  prepareSpeculativeRoute,
  tryInstantLocalResponse,
} from './adaptiveThinkingEngine.ts';
import { interpretVoiceControlCommand } from './voiceCommandInterpreter.ts';
import {
  computeModelPerformanceScore,
  NeuralRequestManager,
  PREFERRED_PRIMARY_MODEL,
  type TransportAdapter,
} from './neuralRequestManager.ts';
import { performanceTelemetry } from './performanceTelemetry.ts';

test('Safe arithmetic evaluator handles standard ops, parentheses, and percentages without eval', () => {
  assert.equal(evaluateSafeArithmetic('what is 25 * 4?')?.value, 100);
  assert.equal(evaluateSafeArithmetic('144 / 12')?.value, 12);
  assert.equal(evaluateSafeArithmetic('15% of 200')?.value, 30);
  assert.equal(evaluateSafeArithmetic('(12 + 8) * 3')?.value, 60);
  assert.equal(evaluateSafeArithmetic('10 / 0'), null);
  assert.equal(evaluateSafeArithmetic('process.exit(1)'), null);
});

test('LEVEL 0 instant local responder answers greetings, time/date, math, and identity locally', () => {
  const fixedNow = new Date('2026-12-20T09:30:00Z');
  const greet = tryInstantLocalResponse('Hey JARVIS', fixedNow);
  assert.ok(greet?.reply);
  assert.equal(greet.category, 'conversation');

  const math = tryInstantLocalResponse('What is 45 + 55?', fixedNow);
  assert.ok(math?.reply.includes('100'));

  const dt = tryInstantLocalResponse("What is today's date?", fixedNow);
  assert.ok(dt?.reply.includes('2026'));

  const id = tryInstantLocalResponse('Who are you?', fixedNow);
  assert.ok(id?.reply.includes('JARVIS'));
});

test('Adaptive Thinking Engine assigns L0 / L1 / L2 / L3 appropriately', () => {
  const l0 = classifyThinkingLevel('Hello');
  assert.equal(l0.level, 0);
  assert.equal(l0.label, 'INSTANT');

  const l1 = classifyThinkingLevel('Recommend a quick lunch idea');
  assert.equal(l1.level, 1);
  assert.equal(l1.preferFastModel, true);
  assert.equal(l1.reasoningEffort, 'none');

  const l2 = classifyThinkingLevel('Explain the trade-offs between monolithic and microservices architecture in detail');
  assert.equal(l2.level, 2);
  assert.equal(l2.preferIntellect4, true);

  const l3 = classifyThinkingLevel('Research and architect a full production TypeScript API with database schema, security tests, and deployment roadmap');
  assert.equal(l3.level, 3);
  assert.equal(l3.allowMultiAgent, true);
});

test('Natural language intent & command routing covers Memory, Camera, and Vision phrasings', () => {
  for (const phrase of [
    'Open my memory.',
    'Can you show me what you remember?',
    "Jarvis, let's check my saved information.",
  ]) {
    const cmd = interpretVoiceControlCommand(phrase);
    assert.equal(cmd.matched, true, `Expected match for "${phrase}"`);
    assert.deepEqual(cmd.uiAction, { type: 'navigate', section: 'memory' });
  }

  for (const startPhrase of ['turn on the camera', 'activate vision', 'enable camera', 'open the camera']) {
    const cmd = interpretVoiceControlCommand(startPhrase);
    assert.equal(cmd.matched, true, `Expected match for "${startPhrase}"`);
    assert.equal(cmd.uiAction?.type, 'start_camera');
  }

  for (const stopPhrase of ['turn off the camera', 'disable vision', 'deactivate vision']) {
    const cmd = interpretVoiceControlCommand(stopPhrase);
    assert.equal(cmd.matched, true, `Expected match for "${stopPhrase}"`);
    assert.equal(cmd.uiAction?.type, 'stop_camera');
  }

  for (const seePhrase of ['what can you see', 'what do you see', 'read the text on that screen', 'track my hand']) {
    const cmd = interpretVoiceControlCommand(seePhrase);
    assert.equal(cmd.matched, true, `Expected match for "${seePhrase}"`);
    assert.equal(cmd.uiAction?.type, 'analyze_camera');
  }

  assert.equal(classifyLocalIntent('what is on my camera?').wantsCamera, true);
  assert.equal(classifyLocalIntent('explain this further', { historyLength: 2 }).isFollowUp, true);
});

test('Context optimizer deduplicates turns, keeps anchors, and compresses large histories', () => {
  const hugeHistory = [
    { role: 'user' as const, content: 'Remember: always answer with concise bullet points for my JARVIS project.' },
    { role: 'assistant' as const, content: 'Understood, I will keep bullets concise.' },
    ...Array.from({ length: 18 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `Turn ${i}: ${'detail '.repeat(45)}`,
    })),
    { role: 'user' as const, content: 'Repeated line' },
    { role: 'user' as const, content: 'Repeated line' },
  ];

  const opt = optimizeConversationContext(hugeHistory, {
    maxChars: 2_000,
    maxTurns: 6,
    isFollowUp: true,
  });
  assert.ok(opt.keptTurns <= 6);
  assert.ok(opt.droppedTurns > 0);
  assert.equal(opt.summarized, true);
  assert.ok(opt.summaryBlock.includes('Remember: always answer'));
  assert.ok(opt.estimatedCharsSaved > 0);
});

test('Speculative preparation returns hints with zero side effects', () => {
  const spec = prepareSpeculativeRoute('turn on the camera and tell me');
  assert.equal(spec.likelyLocalTool, 'camera');
  assert.equal(spec.suggestedBrain, 'vision');
});

test('Model performance score rewards fast, reliable, high-TPS models and tracks account-wide quota exhaustion', async () => {
  const fastScore = computeModelPerformanceScore({
    attempts: 10,
    successes: 10,
    avgTtftMs: 450,
    avgTokensPerSec: 65,
    avgLatencyMs: 1400,
    toolCallsTotal: 4,
    toolCallsSucceeded: 4,
  });
  const slowScore = computeModelPerformanceScore({
    attempts: 10,
    successes: 5,
    avgTtftMs: 5500,
    avgTokensPerSec: 6,
    avgLatencyMs: 12000,
    toolCallsTotal: 4,
    toolCallsSucceeded: 1,
  });
  assert.ok(fastScore > slowScore + 40);

  let callCount = 0;
  const transport: TransportAdapter = {
    chat: async () => {
      callCount++;
      return {
        ok: false,
        error: {
          status: 429,
          code: 'RATE_LIMITED',
          message: 'Account credits exhausted for free tier',
          retryable: false,
        },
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
  const r1 = await mgr.execute({
    mode: 'chat',
    scopeKey: 't',
    brainId: 'reasoning',
    apiKey: 'k',
    freeOnly: true,
    candidateModels: [PREFERRED_PRIMARY_MODEL, 'nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 's',
    prompt: 'hello',
  });
  assert.equal(r1.ok, false);
  assert.equal(callCount, 1);
  assert.equal(mgr.getSnapshot().accountQuotaActive, true);

  // Subsequent request should NOT hit upstream while account breaker is active
  const r2 = await mgr.execute({
    mode: 'chat',
    scopeKey: 't',
    brainId: 'fast',
    apiKey: 'k',
    freeOnly: true,
    candidateModels: ['nvidia/nemotron-3.5-lightning:free'],
    systemInstruction: 's',
    prompt: 'hello again',
  });
  assert.equal(r2.ok, false);
  assert.equal(callCount, 1);
});

test('Performance telemetry computes real averages and cache hit rate', () => {
  performanceTelemetry.clear();
  performanceTelemetry.record({
    thinkingLevel: 0,
    intentCategory: 'math_or_time',
    model: 'instant_math',
    source: 'local',
    intentRecognitionMs: 0.4,
    contextPrepMs: 0,
    modelTtftMs: null,
    tokensPerSec: null,
    totalResponseMs: 0.6,
    toolExecMs: 0,
    failoverDelayMs: 0,
    localProcessingMs: 0.6,
    networkModelMs: 0,
    cacheHit: false,
    historyTurnsSent: 0,
    historyTurnsDropped: 0,
    historySummarized: false,
    usedFallback: false,
  });
  performanceTelemetry.record({
    thinkingLevel: 1,
    intentCategory: 'question',
    model: 'nvidia/nemotron-3.5-lightning:free',
    source: 'openrouter',
    intentRecognitionMs: 0.8,
    contextPrepMs: 1.2,
    modelTtftMs: 820,
    tokensPerSec: 44.5,
    totalResponseMs: 1450,
    toolExecMs: 0,
    failoverDelayMs: 0,
    localProcessingMs: 2,
    networkModelMs: 1448,
    cacheHit: true,
    historyTurnsSent: 3,
    historyTurnsDropped: 5,
    historySummarized: true,
    usedFallback: false,
  });
  const snap = performanceTelemetry.getSnapshot();
  assert.equal(snap.sampleCount, 2);
  assert.equal(snap.cacheHitRatePct, 50);
  assert.equal(snap.avgModelTtftMs, 820);
  assert.equal(snap.avgTokensPerSec, 44.5);
  assert.equal(snap.levelCounts['0'], 1);
  assert.equal(snap.levelCounts['1'], 1);
});
