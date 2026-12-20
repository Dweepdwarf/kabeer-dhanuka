import test from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_EMOTIONS } from './chatHelpers';
import {
  classifyVoiceError,
  computeAudioRms,
  computeNextStateOnConversationEnd,
  computeNormalizedAudioLevel,
  detectSleepCommand,
  detectSpokenLanguage,
  detectWakeWord,
  downsampleFloat32,
  float32ToPcm16Base64,
  getEmotionalVoiceModulation,
  getNextBargeInState,
  isTimeoutExpired,
  pcm16Base64ToFloat32,
  resolveMicPrivacyState,
  selectBestVoice,
  VadDetector,
  VOICE_LANGUAGE_CATALOG,
} from './voiceEngine';
import {
  EMOTION_TO_SPEAKING_STYLE,
  getNativeVoiceProfile,
  NATIVE_VOICE_PROFILES,
  prepareTextForSpeech,
  resolveSpeakingStyleFromEmotion,
  resolveStyleBlend,
  SPEAKING_STYLES,
} from './voiceProfiles';
import {
  devanagariToIpa,
  devanagariWordToIpa,
  sanitizeKokoroPhonemes,
  splitCodeSwitchedSegments,
} from './hindiG2p';

test('detectWakeWord handles standalone English, greeting prefix, trailing command, and Hindi', () => {
  assert.deepEqual(detectWakeWord('Jarvis.'), {
    detected: true,
    keyword: 'jarvis',
    trailingCommand: '',
  });
  assert.deepEqual(detectWakeWord('Hey Jarvis, can you explain cognitive psychology?'), {
    detected: true,
    keyword: 'jarvis',
    trailingCommand: 'can you explain cognitive psychology?',
  });
  assert.deepEqual(detectWakeWord('हे जार्विस, मौसम कैसा है'), {
    detected: true,
    keyword: 'जार्विस',
    trailingCommand: 'मौसम कैसा है',
  });
  assert.equal(detectWakeWord('What is cognitive psychology?').detected, false);
  assert.equal(detectWakeWord('Javasus.').detected, true);
  assert.equal(detectWakeWord('Arvis.').detected, true);
  assert.equal(detectWakeWord('Hey Arvis, what time is it?').trailingCommand, 'what time is it?');
  assert.equal(detectWakeWord('हे अरविस').detected, true);
  assert.equal(detectSleepCommand('Goodbye Arvis').matched, true);
  assert.equal(detectWakeWord('Hey Jarvas, tell me the time').trailingCommand, 'tell me the time');
  assert.equal(detectWakeWord('JavaScript is a language').detected, false);
});

test('detectSpokenLanguage handles English, Hindi Devanagari, Hinglish code-switching, and keeps Assamese planned', () => {
  assert.equal(detectSpokenLanguage('Hello, explain neural networks.').code, 'en-GB');
  assert.equal(detectSpokenLanguage('क्या आप मेरी मदद कर सकते हैं?').code, 'hi-IN');
  const hinglish = detectSpokenLanguage('Mujhe Python samjhao, kaise start karna hai?');
  assert.equal(hinglish.code, 'hi-IN');
  assert.equal(hinglish.isCodeSwitched, true);

  const mixedScript = detectSpokenLanguage('मुझे React hooks समझना है');
  assert.equal(mixedScript.code, 'hi-IN');
  assert.equal(mixedScript.isCodeSwitched, true);

  assert.equal(
    detectSpokenLanguage('Hello', 'en-IN', false).code,
    'en-IN',
  );

  const assamese = VOICE_LANGUAGE_CATALOG.find((l) => l.code === 'as-IN');
  assert.ok(assamese);
  assert.equal(assamese.supported, false);
  assert.equal(assamese.planned, true);
});

test('getEmotionalVoiceModulation preserves 3 separated signals and produces subtle delivery across all 22+ states', () => {
  for (const emo of ALLOWED_EMOTIONS) {
    const mod = getEmotionalVoiceModulation({
      userEmotionalContext: 'sadness',
      jarvisResponseIntention: emo,
      sphereExpression: emo,
      baseRate: 1.0,
      baseVolume: 0.9,
      enabled: true,
    });
    assert.equal(mod.userEmotionalContext, 'sadness');
    assert.equal(mod.jarvisResponseIntention, emo);
    assert.equal(mod.sphereExpression, emo);
    assert.ok(mod.rateMultiplier >= 0.68 && mod.rateMultiplier <= 1.5);
    assert.ok(mod.pitch >= 0.85 && mod.pitch <= 1.05);
    assert.ok(mod.deliveryStyle.length > 10);
  }

  // Verify emotional tone distinctions match spec
  const empathy = getEmotionalVoiceModulation({
    userEmotionalContext: 'sadness',
    jarvisResponseIntention: 'empathy',
    baseRate: 1.0,
    baseVolume: 0.9,
    enabled: true,
  });
  const excitement = getEmotionalVoiceModulation({
    userEmotionalContext: 'excitement',
    jarvisResponseIntention: 'excitement',
    baseRate: 1.0,
    baseVolume: 0.9,
    enabled: true,
  });
  const sleepiness = getEmotionalVoiceModulation({
    userEmotionalContext: 'sleepiness',
    jarvisResponseIntention: 'sleepiness',
    baseRate: 1.0,
    baseVolume: 0.9,
    enabled: true,
  });
  assert.ok(empathy.rateMultiplier < excitement.rateMultiplier);
  assert.ok(sleepiness.volumeMultiplier < excitement.volumeMultiplier);

  // Disabled modulation keeps neutral pacing while retaining 3 signals
  const disabled = getEmotionalVoiceModulation({
    userEmotionalContext: 'anger',
    jarvisResponseIntention: 'calmness',
    sphereExpression: 'neutral',
    baseRate: 1.1,
    baseVolume: 0.8,
    enabled: false,
  });
  assert.equal(disabled.userEmotionalContext, 'anger');
  assert.equal(disabled.jarvisResponseIntention, 'calmness');
  assert.equal(disabled.sphereExpression, 'neutral');
  assert.equal(disabled.rateMultiplier, 1.1);
});

test('selectBestVoice consistently chooses mature British/Indian English or Hindi male voice', () => {
  const voices = [
    { voiceURI: 'v1', name: 'Samantha', lang: 'en-US' },
    { voiceURI: 'v2', name: 'Google UK English Male', lang: 'en-GB' },
    { voiceURI: 'v3', name: 'Microsoft Ravi', lang: 'en-IN' },
    { voiceURI: 'v4', name: 'Google हिन्दी', lang: 'hi-IN' },
  ];
  assert.equal(selectBestVoice(voices, 'en-GB')?.voiceURI, 'v2');
  assert.equal(selectBestVoice(voices, 'en-IN')?.voiceURI, 'v3');
  assert.equal(selectBestVoice(voices, 'hi-IN')?.voiceURI, 'v4');
  // Explicit user selection always wins
  assert.equal(selectBestVoice(voices, 'en-GB', 'v1')?.voiceURI, 'v1');
});

test('VAD detects speech start, end-of-turn silence, and barge-in interruption', () => {
  const vad = new VadDetector({
    sensitivity: 0.7,
    minSpeechMs: 100,
    endSilenceMs: 400,
    bargeInHoldMs: 150,
  });

  assert.equal(vad.process(0.002, 0), 'none');
  assert.equal(vad.process(0.18, 60), 'none');
  assert.equal(vad.process(0.18, 120), 'speech-start');
  assert.equal(vad.isUserSpeaking, true);
  assert.equal(vad.process(0.005, 320), 'none');
  assert.equal(vad.process(0.005, 540), 'speech-end');
  assert.equal(vad.isUserSpeaking, false);

  // Barge-in during assistant speaking
  assert.equal(vad.process(0.22, 600, { assistantSpeaking: true }), 'none');
  assert.equal(vad.process(0.22, 760, { assistantSpeaking: true }), 'barge-in');

  assert.deepEqual(getNextBargeInState('speaking', true), {
    shouldInterrupt: true,
    nextState: 'interrupted',
  });
  assert.deepEqual(getNextBargeInState('speaking', false), {
    shouldInterrupt: false,
    nextState: 'speaking',
  });
});

test('RMS, normalized level, timeout, error classification, and PCM16 round-trip work accurately', () => {
  assert.equal(computeAudioRms([]), 0);
  assert.ok(computeAudioRms([0.5, -0.5, 0.5, -0.5]) > 0.49);
  assert.equal(computeNormalizedAudioLevel(0.001, 0.65), 0);
  assert.ok(computeNormalizedAudioLevel(0.2, 0.8) > 0.5);

  assert.equal(isTimeoutExpired(1000, 15000, 20), false);
  assert.equal(isTimeoutExpired(1000, 22000, 20), true);

  assert.equal(classifyVoiceError({ name: 'NotAllowedError' }).code, 'MIC_PERMISSION_DENIED');
  assert.equal(classifyVoiceError({ name: 'NotFoundError' }).code, 'MIC_NOT_FOUND');
  assert.equal(classifyVoiceError(new Error('429 RESOURCE_EXHAUSTED')).code, 'RATE_LIMITED');

  // PCM16 round-trip check
  const sample = new Float32Array([0, 0.25, -0.5, 0.75, -0.25]);
  const encoded = float32ToPcm16Base64(sample);
  const decoded = pcm16Base64ToFloat32(encoded);
  assert.equal(decoded.length, sample.length);
  for (let i = 0; i < sample.length; i++) {
    assert.ok(Math.abs(decoded[i] - sample[i]) < 0.002);
  }

  const down = downsampleFloat32(new Float32Array(480), 48000, 16000);
  assert.equal(down.length, 160);
});

test('detectSleepCommand matches sleep/goodbye phrases and custom phrases without false positives', () => {
  assert.equal(detectSleepCommand('Goodbye Jarvis').matched, true);
  assert.equal(detectSleepCommand('Go to sleep.').matched, true);
  assert.equal(detectSleepCommand('Bye Jarvis!').matched, true);
  assert.equal(detectSleepCommand('Sleep Jarvis').matched, true);
  assert.equal(detectSleepCommand('Jarvis sleep').matched, true);
  assert.equal(detectSleepCommand('Sleep').matched, true);
  assert.equal(detectSleepCommand('Sleep mode please').matched, true);
  assert.equal(detectSleepCommand('Standby').matched, true);
  assert.equal(detectSleepCommand('Rest now', ['rest now']).matched, true);

  // Should NOT false-trigger on informational questions containing "sleep"
  assert.equal(detectSleepCommand('Explain how sleep cycles work in humans').matched, false);
  assert.equal(detectSleepCommand('Can you write a script for standby power monitoring on Windows').matched, false);
});

test('computeNextStateOnConversationEnd preserves wake-word standby unless disabled or master switch is OFF', () => {
  assert.equal(
    computeNextStateOnConversationEnd({ masterMicEnabled: true, wakeWordEnabled: true }),
    'wake-standby',
  );
  assert.equal(
    computeNextStateOnConversationEnd({ masterMicEnabled: true, wakeWordEnabled: false }),
    'disabled',
  );
  assert.equal(
    computeNextStateOnConversationEnd({ masterMicEnabled: false, wakeWordEnabled: true }),
    'disabled',
  );
});

test('resolveMicPrivacyState resolves all 5 explicit visible microphone states with master override', () => {
  // Master switch OFF always overrides everything
  assert.equal(
    resolveMicPrivacyState({
      masterMicEnabled: false,
      wakeStandbyActive: true,
      conversationActive: true,
      micPermission: 'granted',
    }).state,
    'disabled',
  );

  // Permission denied clearly explains Windows + browser access
  const denied = resolveMicPrivacyState({
    masterMicEnabled: true,
    wakeStandbyActive: false,
    conversationActive: false,
    micPermission: 'denied',
  });
  assert.equal(denied.state, 'permission-denied');
  assert.equal(denied.label, 'Microphone permission denied');
  assert.ok(denied.detail.includes('Windows'));

  // Unavailable when unsupported
  assert.equal(
    resolveMicPrivacyState({
      masterMicEnabled: true,
      wakeStandbyActive: false,
      conversationActive: false,
      micPermission: 'unsupported',
    }).state,
    'unavailable',
  );
  assert.equal(
    resolveMicPrivacyState({
      masterMicEnabled: true,
      wakeStandbyActive: false,
      conversationActive: false,
      micPermission: 'granted',
      sttSupported: false,
    }).state,
    'unavailable',
  );

  // Conversation active takes precedence over standby
  assert.equal(
    resolveMicPrivacyState({
      masterMicEnabled: true,
      wakeStandbyActive: true,
      conversationActive: true,
      micPermission: 'granted',
    }).state,
    'conversation-active',
  );

  // Wake-word standby visible state
  const standby = resolveMicPrivacyState({
    masterMicEnabled: true,
    wakeStandbyActive: true,
    conversationActive: false,
    micPermission: 'granted',
  });
  assert.equal(standby.state, 'wake-standby');
  assert.equal(standby.label, 'Wake-word standby');
});

test('Native voice profiles, 15 speaking styles, and all 22 emotion mappings are complete and distinct', () => {
  assert.ok(NATIVE_VOICE_PROFILES.length >= 3);
  assert.equal(SPEAKING_STYLES.length, 15);

  const requiredStyles = [
    'neutral',
    'calm',
    'confident',
    'analytical',
    'curious',
    'excited',
    'empathetic',
    'concerned',
    'serious',
    'frustrated',
    'playful',
    'reassuring',
    'authoritative',
    'urgent',
    'cinematic',
  ];
  for (const key of requiredStyles) {
    assert.ok(
      SPEAKING_STYLES.some((s) => s.key === key),
      `Missing speaking style: ${key}`,
    );
  }

  for (const emo of ALLOWED_EMOTIONS) {
    const mapped = EMOTION_TO_SPEAKING_STYLE[emo];
    assert.ok(mapped, `Missing EMOTION_TO_SPEAKING_STYLE entry for ${emo}`);
    const resolved = resolveSpeakingStyleFromEmotion({
      jarvisResponseIntention: emo,
      emotionalDeliveryEnabled: true,
    });
    assert.ok(resolved.key);
  }

  const profile = getNativeVoiceProfile('jarvis_core');
  const enDeepBlend = resolveStyleBlend(
    profile,
    false,
    SPEAKING_STYLES.find((s) => s.key === 'authoritative')!,
    0.8,
  );
  const enWeightSum = enDeepBlend.reduce((sum, c) => sum + c.weight, 0);
  assert.ok(Math.abs(enWeightSum - 1) < 0.01);

  const hiBlend = resolveStyleBlend(
    profile,
    true,
    SPEAKING_STYLES.find((s) => s.key === 'calm')!,
    0.7,
  );
  const hiWeightSum = hiBlend.reduce((sum, c) => sum + c.weight, 0);
  const hiNativeWeight = hiBlend
    .filter((c) => c.voiceId.startsWith('hm_'))
    .reduce((sum, c) => sum + c.weight, 0);
  assert.ok(Math.abs(hiWeightSum - 1) < 0.01);
  assert.ok(hiNativeWeight >= 0.75, `Expected majority hm_* weight in Hindi blend, got ${hiNativeWeight}`);
});

test('prepareTextForSpeech normalizes markdown, acronyms, units, and Hindi danda', () => {
  const prepared = prepareTextForSpeech(
    'Running `ONNX` on RTX 3050 with 6 GB VRAM — latency is 420 ms। See **JARVIS** API docs.',
  );
  assert.match(prepared, /Onix/);
  assert.match(prepared, /R T X 3050/);
  assert.match(prepared, /6 gigabytes/);
  assert.match(prepared, /V RAM/);
  assert.match(prepared, /420 milliseconds/);
  assert.match(prepared, /A P I/);
  assert.ok(!prepared.includes('।'));
  assert.ok(!prepared.includes('**'));
  assert.ok(!prepared.includes('`'));
});

test('Hindi Devanagari G2P emits Kokoro-compatible IPA (no ASCII g) and splits Hinglish segments cleanly', () => {
  const ipaWord = devanagariWordToIpa('गाड़ी');
  assert.ok(ipaWord.length > 0);
  assert.ok(!ipaWord.includes('g'), `Expected U+0261 ɡ instead of ASCII g in ${ipaWord}`);
  assert.equal(ipaWord.includes('\u0261'), true);

  const sentenceIpa = devanagariToIpa('नमस्ते, मैं जार्विस हूँ।');
  assert.ok(sentenceIpa.length > 5);
  assert.equal(sanitizeKokoroPhonemes('gaːr'), '\u0261ɑːɹ'.replace('ɑ', 'a'));

  const segments = splitCodeSwitchedSegments('Hello, मेरा system ready है।');
  assert.ok(segments.some((s) => s.lang === 'en-gb'));
  assert.ok(segments.some((s) => s.lang === 'hi'));
  assert.equal(segments[0].lang, 'en-gb');
  assert.equal(segments[1].lang, 'hi');
  assert.equal(segments[2].lang, 'en-gb');
  assert.equal(segments[3].lang, 'hi');
});

test('Core voice preserves the configured pace and VAD end-of-turn silence is responsive', () => {
  const core = getNativeVoiceProfile('jarvis_core');
  assert.equal(core.baseSpeed, 1, 'Core should preserve the user-selected speaking speed');
  const tactical = getNativeVoiceProfile('jarvis_tactical');
  assert.ok(tactical.baseSpeed > core.baseSpeed);

  // Default VadDetector should trigger speech-end after ~520ms (not 950ms)
  const vad = new VadDetector();
  assert.equal(vad.process(0.2, 0), 'none');
  assert.equal(vad.process(0.2, 100), 'speech-start');
  assert.equal(vad.process(0.001, 300), 'none');
  assert.equal(vad.process(0.001, 500), 'none');
  assert.equal(vad.process(0.001, 700), 'speech-end');
});

