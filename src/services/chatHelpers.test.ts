import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenAIChatMessages,
  classifyOpenRouterError,
  MAX_HISTORY_MESSAGES,
  MAX_PROMPT_LENGTH,
  normalizeEmotion,
  parseStructuredModelOutput,
  validateChatRequest,
} from './chatHelpers.ts';

test('validateChatRequest rejects invalid and empty payloads', () => {
  assert.equal(validateChatRequest(null).ok, false);
  assert.equal(validateChatRequest({}).ok, false);
  assert.equal(validateChatRequest({ prompt: '   ' }).ok, false);
  assert.equal(
    validateChatRequest({ prompt: 'a'.repeat(MAX_PROMPT_LENGTH + 1) }).ok,
    false,
  );
  assert.equal(validateChatRequest({ prompt: 'hi', history: 'bad' }).ok, false);
});

test('validateChatRequest trims prompt and filters invalid history items', () => {
  const result = validateChatRequest({
    prompt: '  What did I say earlier?  ',
    conversationId: 'thread-1',
    history: [
      { role: 'user', content: 'My favorite color is teal.' },
      { role: 'system', content: 'should be dropped' },
      { role: 'assistant', content: '   ' },
      { role: 'assistant', content: 'Got it, teal!' },
      { bad: true },
    ],
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.prompt, 'What did I say earlier?');
  assert.equal(result.value.conversationId, 'thread-1');
  assert.deepEqual(result.value.history, [
    { role: 'user', content: 'My favorite color is teal.' },
    { role: 'assistant', content: 'Got it, teal!' },
  ]);
});

test('validateChatRequest caps history to most recent entries', () => {
  const history = Array.from({ length: MAX_HISTORY_MESSAGES + 10 }, (_, idx) => ({
    role: idx % 2 === 0 ? 'user' : 'assistant',
    content: `msg-${idx}`,
  }));
  const result = validateChatRequest({ prompt: 'Latest', history });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.history.length, MAX_HISTORY_MESSAGES);
  assert.equal(result.value.history[0].content, 'msg-10');
});

test('buildOpenAIChatMessages preserves multi-turn order and deduplicates trailing prompt', () => {
  const messages = buildOpenAIChatMessages('You are JARVIS.', 'What is my name?', [
    { role: 'user', content: 'My name is Maya.' },
    { role: 'assistant', content: 'Nice to meet you, Maya.' },
    { role: 'user', content: 'What is my name?' },
  ]);

  assert.deepEqual(messages, [
    { role: 'system', content: 'You are JARVIS.' },
    { role: 'user', content: 'My name is Maya.' },
    { role: 'assistant', content: 'Nice to meet you, Maya.' },
    { role: 'user', content: 'What is my name?' },
  ]);
});

test('normalizeEmotion accepts valid keys and falls back cleanly', () => {
  assert.equal(normalizeEmotion('Curiosity'), 'curiosity');
  assert.equal(normalizeEmotion('ANALYTICAL'), 'analytical');
  assert.equal(normalizeEmotion('unknown-mood', 'calmness'), 'calmness');
  assert.equal(normalizeEmotion(42), 'neutral');
});

test('parseStructuredModelOutput extracts rich emotion intelligence metadata and handles legacy/fenced JSON', () => {
  const rich = parseStructuredModelOutput(
    JSON.stringify({
      reply: "I'm glad you got the offer, and it makes sense to feel nervous about moving.",
      userEmotion: 'excitement',
      secondaryEmotions: ['fear', 'excitement'],
      jarvisEmotion: 'empathy',
      confidence: 0.88,
      reason: 'Mixed excitement and fear around relocating.',
    }),
  );
  assert.deepEqual(rich, {
    text: "I'm glad you got the offer, and it makes sense to feel nervous about moving.",
    suggestedEmotion: 'empathy',
    userEmotion: 'excitement',
    userSecondaryEmotions: ['fear'],
    confidence: 0.88,
    reason: 'Mixed excitement and fear around relocating.',
  });

  const plain = parseStructuredModelOutput(
    JSON.stringify({ reply: 'Hello there.', emotion: 'empathy' }),
  );
  assert.equal(plain.text, 'Hello there.');
  assert.equal(plain.suggestedEmotion, 'empathy');
  assert.equal(plain.userEmotion, 'empathy');

  const fenced = parseStructuredModelOutput(
    '```json\n{"reply":"All clear.","emotion":"focus"}\n```',
  );
  assert.equal(fenced.text, 'All clear.');
  assert.equal(fenced.suggestedEmotion, 'focus');

  const invalidEmotion = parseStructuredModelOutput(
    JSON.stringify({ reply: 'Ready.', emotion: 'nonexistent' }),
  );
  assert.equal(invalidEmotion.text, 'Ready.');
  assert.equal(invalidEmotion.suggestedEmotion, 'neutral');

  const rawFallback = parseStructuredModelOutput('Plain text reply without JSON.');
  assert.equal(rawFallback.text, 'Plain text reply without JSON.');
  assert.equal(rawFallback.suggestedEmotion, 'neutral');
  assert.equal(rawFallback.confidence, 0);
});

test('classifyOpenRouterError maps common upstream errors accurately', () => {
  const invalidKey = classifyOpenRouterError(401, 'Unauthorized invalid key');
  assert.equal(invalidKey.code, 'INVALID_API_KEY');
  assert.equal(invalidKey.retryable, false);

  const insufficientCredits = classifyOpenRouterError(402, 'Insufficient credits');
  assert.equal(insufficientCredits.status, 402);
  assert.equal(insufficientCredits.code, 'RATE_LIMITED');
  assert.equal(insufficientCredits.retryable, false);

  const rateLimit = classifyOpenRouterError(429, 'Rate limit exceeded');
  assert.equal(rateLimit.code, 'RATE_LIMITED');
  assert.equal(rateLimit.retryable, true);

  const notFound = classifyOpenRouterError(404, 'Model not found');
  assert.equal(notFound.code, 'MODEL_NOT_FOUND');

  const transient = classifyOpenRouterError(503, 'Service UNAVAILABLE');
  assert.equal(transient.code, 'UPSTREAM_ERROR');
  assert.equal(transient.retryable, true);
});
