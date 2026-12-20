import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSpeakableSentences } from './voiceLatencyTracker.ts';

test('streamed Hindi sentences are available before the full reply', () => {
  const result = extractSpeakableSentences('नमस्ते। मैं तैयार हूँ');
  assert.deepEqual(result.sentences, ['नमस्ते।']);
  assert.equal(result.remainder, 'मैं तैयार हूँ');
});

test('streaming retains unfinished text and flushes the final tail', () => {
  const first = extractSpeakableSentences('Hello there. The next');
  assert.deepEqual(first.sentences, ['Hello there.']);
  assert.equal(first.remainder, 'The next');
  assert.deepEqual(extractSpeakableSentences(first.remainder, true).sentences, ['The next']);
});
