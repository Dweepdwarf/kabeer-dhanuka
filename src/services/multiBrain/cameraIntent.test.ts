import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretVoiceControlCommand } from './voiceCommandInterpreter.ts';

const act = (text: string, cameraActive = false) => {
  const r = interpretVoiceControlCommand(text, { cameraActive });
  return r.matched ? (r.uiAction as { type: string; startIfNeeded?: boolean } | undefined) : undefined;
};

test('turn-on phrasings start the camera', () => {
  for (const p of [
    'Jarvis, turn on the camera.',
    'turn on the camera',
    'Turn the camera on please'.replace('Turn the camera on', 'turn on the camera'),
    'switch on my webcam',
    'start the camera',
    'activate the camera',
    'open the camera',
    'enable camera',
    'turn the camera on please',
    'कैमरा चालू करो',
    'camera on karo',
  ]) {
    assert.equal(act(p)?.type, 'start_camera', p);
  }
});

test('turn-off phrasings stop the camera', () => {
  for (const p of ['turn off the camera', 'Jarvis turn off the camera.', 'stop the camera', 'close camera', 'switch off my webcam', 'deactivate the camera', 'turn the camera off', 'कैमरा बंद करो']) {
    assert.equal(act(p, true)?.type, 'stop_camera', p);
  }
});

test('strong visual questions look through the camera without needing it on first', () => {
  for (const p of [
    'what do you see?',
    "Jarvis, what can you see",
    "describe what's in front of you",
    "what's in front of me",
    'what am I holding',
    "read what's written on that page",
    'look at my desk',
  ]) {
    const a = act(p);
    assert.equal(a?.type, 'analyze_camera', p);
    assert.equal(a?.startIfNeeded, true, `${p} should request a camera when explicitly asked`);
  }
});

test('turn on + look in one sentence starts the camera explicitly', () => {
  const a = act('Jarvis, turn on the camera and look at my desk');
  assert.equal(a?.type, 'analyze_camera');
  assert.equal(a?.startIfNeeded, true);
});

test('ambiguous phrases are camera questions only while the camera is on', () => {
  assert.equal(act('what is this?', true)?.type, 'analyze_camera');
  assert.equal(act('look at this', true)?.type, 'analyze_camera');
  assert.equal(act('what is this?', false), undefined);
  assert.equal(act('look at this', false), undefined);
  assert.equal(act('what is this?', true)?.startIfNeeded, false);
});

test('ordinary questions are not hijacked', () => {
  for (const p of ['what is photosynthesis', 'open settings', 'explain how a camera lens works', 'what do you think about psychology']) {
    const a = act(p, true);
    assert.ok(!a || !['start_camera', 'stop_camera', 'analyze_camera'].includes(a.type), p);
  }
});
