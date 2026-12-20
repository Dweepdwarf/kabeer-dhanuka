import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalSpeechRecognitionService } from './localSpeechRecognition';

const frame = Buffer.alloc(256).toString('base64');
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('local listener ignores silence and detects a transcribed wake word', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ text: 'Javasus.' });
  });
  const stt = new LocalSpeechRecognitionService();
  let command: string | undefined;
  stt.startWakeWordListener('jarvis', (value) => { command = value; });
  for (let i = 0; i < 20; i++) stt.push(frame, 0);
  assert.equal(requests, 0);
  for (let i = 0; i < 3; i++) stt.push(frame, 0.03);
  for (let i = 0; i < 5; i++) stt.push(frame, 0);
  await settle();
  assert.equal(requests, 1);
  assert.equal(command, '');
});

test('local command capture delivers one final transcript and stops', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ text: 'Go to sleep.' }));
  const stt = new LocalSpeechRecognitionService();
  const results: string[] = [];
  stt.startCommandCapture({ onFinal: (text) => results.push(text) });
  for (let i = 0; i < 4; i++) stt.push(frame, 0.03);
  for (let i = 0; i < 7; i++) stt.push(frame, 0);
  await settle();
  assert.deepEqual(results, ['Go to sleep.']);
  stt.stop();
});
