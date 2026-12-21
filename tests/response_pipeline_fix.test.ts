import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createStreamingReplyFilter,
  detectLocalEmotionSignal,
  extractCleanAssistantReply,
  isVisualFollowUp,
  isVisualQuery,
  sanitizeConversationHistory,
  sanitizeForSpeech,
} from '../src/services/responseSanitizer.ts';
import { parseStructuredModelOutput } from '../src/services/chatHelpers.ts';
import { routeMessage } from '../src/services/multiBrain/taskRouter.ts';
import { buildUnifiedVisionSystemPrompt } from '../src/config/visionModelConfig.ts';

test('1. Normal plain conversational text passes through untouched', () => {
  const res = extractCleanAssistantReply("I'm doing well, thanks for asking. What's on your mind?");
  assert.equal(res.reply, "I'm doing well, thanks for asking. What's on your mind?");
  assert.equal(res.wasStructured, false);
  assert.equal(res.malformed, false);
});

test('2. Exact reported raw JSON leak is stripped to conversational reply only with separated metadata', () => {
  const leaked = JSON.stringify({
    reply: "I can't see your hand—I don't have access to your webcam or any vision tools right now.",
    userEmotion: 'curiosity',
    secondaryEmotions: [],
    jarvisEmotion: 'calmness',
    confidence: 0.95,
    reason: 'The user is requesting visual access...',
  });
  const res = extractCleanAssistantReply(leaked);
  assert.equal(
    res.reply,
    "I can't see your hand—I don't have access to your webcam or any vision tools right now.",
  );
  assert.equal(res.wasStructured, true);
  assert.equal(res.malformed, false);
  assert.equal(res.metadata?.userEmotion, 'curiosity');
  assert.equal(res.metadata?.jarvisEmotion, 'calmness');
  assert.equal(res.metadata?.confidence, 0.95);
  assert.ok(!res.reply.includes('userEmotion'));
  assert.ok(!res.reply.includes('secondaryEmotions'));
  assert.ok(!res.reply.includes('confidence'));
  assert.ok(!res.reply.includes('reason'));
  assert.ok(!res.reply.includes('{'));
});

test('3. Malformed and truncated JSON never leaks raw JSON keys or braces', () => {
  const truncated =
    '{"reply": "I can\\u2019t see your hand clearly right now\\nLet me check.", "userEmotion": "curio';
  const res = extractCleanAssistantReply(truncated);
  assert.equal(res.reply, 'I can\u2019t see your hand clearly right now\nLet me check.');
  assert.equal(res.malformed, true);
  assert.ok(!res.reply.includes('{'));
  assert.ok(!res.reply.includes('userEmotion'));

  const proseWrapped =
    'Sure, here is the JSON:\n```json\n{"reply": "Looks like a coffee mug.", "jarvisEmotion": "curiosity", "confidence": 0.88}\n```';
  const res2 = extractCleanAssistantReply(proseWrapped);
  assert.equal(res2.reply, 'Looks like a coffee mug.');
  assert.equal(res2.metadata?.jarvisEmotion, 'curiosity');

  const brokenOnlyKeys = '{"userEmotion": "anger", "confidence": 0.9, "reason": "broken';
  const res3 = extractCleanAssistantReply(brokenOnlyKeys);
  assert.ok(!res3.reply.includes('userEmotion'));
  assert.ok(!res3.reply.includes('{'));
  assert.ok(res3.reply.length > 5);
});

test('4. parseStructuredModelOutput prevents raw JSON leak on legacy /api/chat path', () => {
  const bad = 'Here you go: {"reply": "All set.", "userEmotion": "happiness", "reason": "test"}';
  const parsed = parseStructuredModelOutput(bad);
  assert.equal(parsed.text, 'All set.');
  assert.equal(parsed.userEmotion, 'happiness');
  assert.equal(parsed.reason, 'test');
});

test('5. Streaming filter streams plain text immediately and strips JSON envelopes token-by-token', () => {
  // Plain text path: zero buffering delay
  const plainFilter = createStreamingReplyFilter();
  assert.equal(plainFilter.push('Hey '), 'Hey ');
  assert.equal(plainFilter.push('there!'), 'there!');
  assert.equal(plainFilter.flush(), '');
  assert.equal(plainFilter.isJsonMode(), false);

  // JSON envelope split awkwardly mid-key, mid-escape, and mid-metadata
  const jsonFilter = createStreamingReplyFilter();
  const chunks = [
    '{',
    '"rep',
    'ly": "I see ',
    'two ',
    'fingers\\n',
    'raised.", ',
    '"userEmotion": "curiosity", ',
    '"confidence": 0.95, ',
    '"reason": "internal debug"',
    '}',
  ];
  let out = '';
  for (const c of chunks) out += jsonFilter.push(c);
  out += jsonFilter.flush();
  assert.equal(out, 'I see two fingers\nraised.');
  assert.equal(jsonFilter.isJsonMode(), true);
  assert.ok(!out.includes('userEmotion'));
  assert.ok(!out.includes('confidence'));
  assert.ok(!out.includes('reason'));
  assert.ok(!out.includes('{'));

  // Fenced JSON streaming with <think> block
  const fencedFilter = createStreamingReplyFilter();
  const fChunks = [
    '<think>internal',
    ' thoughts</think>',
    '```json\n',
    '{"reply": "You\'re holding a blue bottle.", "jarvisEmotion": "calmness"}',
    '\n```',
  ];
  let fOut = '';
  for (const c of fChunks) fOut += fencedFilter.push(c);
  fOut += fencedFilter.flush();
  assert.equal(fOut, "You're holding a blue bottle.");
});

test('6. Conversation history sanitizer scrubs previously leaked JSON turns', () => {
  const dirty = [
    { role: 'user' as const, content: 'Can you see my hand?' },
    {
      role: 'assistant' as const,
      content: JSON.stringify({
        reply: "Your camera isn't active right now.",
        userEmotion: 'curiosity',
        confidence: 0.91,
        reason: 'camera off',
      }),
    },
    { role: 'user' as const, content: 'How about now?' },
  ];
  const clean = sanitizeConversationHistory(dirty);
  assert.equal(clean.length, 3);
  assert.equal(clean[1].content, "Your camera isn't active right now.");
  assert.ok(!clean[1].content.includes('userEmotion'));
});

test('7. ElevenLabs TTS sanitizer strips JSON, markdown, code blocks, and metadata labels', () => {
  const raw = JSON.stringify({
    reply: 'Here is **your** answer with `code` and a block:\n```js\nconsole.log(1);\n```\nDone!',
    userEmotion: 'neutral',
    jarvisEmotion: 'calmness',
    confidence: 0.92,
    reason: 'testing',
  });
  const speakable = sanitizeForSpeech(raw);
  assert.ok(speakable.includes('Here is your answer with code'));
  assert.ok(speakable.includes('Done!'));
  assert.ok(!speakable.includes('console.log'));
  assert.ok(!speakable.includes('**'));
  assert.ok(!speakable.includes('userEmotion'));
  assert.ok(!speakable.includes('confidence'));
  assert.ok(!speakable.includes('reason'));
  assert.ok(!speakable.includes('{'));
});

test('8. Emotion system stays separated behind the scenes', () => {
  const frustrated = detectLocalEmotionSignal('Oh fantastic, another crash!');
  assert.equal(frustrated.userEmotion, 'frustration');
  assert.equal(frustrated.jarvisEmotion, 'calmness');

  const sad = detectLocalEmotionSignal('I feel really sad and down today.');
  assert.equal(sad.userEmotion, 'sadness');
  assert.equal(sad.jarvisEmotion, 'empathy');

  const neutral = detectLocalEmotionSignal('Sounds good.');
  assert.equal(neutral.userEmotion, 'neutral');
  assert.equal(neutral.jarvisEmotion, 'calmness');
});

test('9. Visual query detection and specialist brain routing', async () => {
  const visualPrompts = [
    'What am I holding?',
    'Can you see my hand?',
    'How many fingers am I showing?',
    'What is in front of me?',
    'Describe what you see.',
    'Am I smiling?',
    'What is this object?',
  ];
  for (const p of visualPrompts) {
    assert.equal(isVisualQuery(p), true, `Expected visual query: ${p}`);
    const route = await routeMessage({ message: p });
    assert.equal(route.brain, 'vision', `Expected vision brain for: ${p} (got ${route.brain})`);
  }

  assert.equal(isVisualQuery('Tell me a joke about JavaScript'), false);
  assert.equal(isVisualFollowUp('What colour is it?', true), true);
  assert.equal(isVisualFollowUp('What colour is it?', false), false);
});

test('10. Unified system prompt stays compact and injects honest camera awareness', () => {
  const prompt = buildUnifiedVisionSystemPrompt({
    brainName: 'Sight',
    brainRole: 'Interpret images and camera frames',
    brainSystemPrompt: 'Describe only what is visible.',
    cameraContext: 'Camera status: ACTIVE. Live detections:\nHands: Right hand: Peace sign, ~2 fingers raised',
  });
  assert.ok(prompt.includes('Camera status: ACTIVE'));
  assert.ok(prompt.includes('~2 fingers raised'));
  assert.ok(prompt.includes('never output JSON objects'));
  assert.ok(prompt.length < 1600, `Expected compact prompt (<1600 chars), got ${prompt.length}`);
});
