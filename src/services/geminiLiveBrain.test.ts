import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractInlineImage,
  GEMINI_LIVE_MODEL,
  getGeminiLiveStatus,
  runGeminiLiveTurn,
} from './geminiLiveBrain.ts';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_QWEN_MODEL,
  getQwenLocalStatus,
} from './qwenLocalService.ts';

test('Gemini Live is configured as unified primary model (gemini-4-live)', () => {
  assert.equal(GEMINI_LIVE_MODEL, 'gemini-4-live');
  const status = getGeminiLiveStatus();
  assert.equal(status.model, 'gemini-4-live');
  assert.equal(status.wsPath, '/ws/gemini-live');
});

test('extractInlineImage parses data URI images cleanly', () => {
  const res = extractInlineImage(
    'What is this? data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  );
  assert.equal(res.imageMimeType, 'image/jpeg');
  assert.equal(res.imageBase64, '/9j/4AAQSkZJRg==');
  assert.ok(res.cleanPrompt.includes('What is this?'));
  assert.ok(!res.cleanPrompt.includes('base64,'));
});

test('runGeminiLiveTurn reports honest missing key error when GEMINI_API_KEY is unset', async () => {
  const prev = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const res = await runGeminiLiveTurn({
      prompt: 'Hello',
      history: [],
      systemInstruction: 'You are JARVIS.',
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, 'GEMINI_KEY_MISSING');
    }
  } finally {
    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
  }
});

test('Qwen local fallback defaults to Ollama qwen2.5:7b-instruct and reports honest offline state', async () => {
  assert.equal(DEFAULT_OLLAMA_BASE_URL, 'http://127.0.0.1:11434');
  assert.equal(DEFAULT_QWEN_MODEL, 'qwen2.5:7b-instruct');
  const prev = process.env.OLLAMA_BASE_URL;
  process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:19999';
  try {
    const st = await getQwenLocalStatus(250);
    assert.equal(st.online, false);
    assert.equal(st.provider, 'none');
    assert.ok(st.setupHint?.includes('ollama pull'));
  } finally {
    if (prev === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prev;
  }
});
