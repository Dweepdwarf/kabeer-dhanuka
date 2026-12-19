import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmotionSystemInstruction,
  detectEmotionSwitchCommand,
  EMOTION_LIST,
  EMOTION_PROFILES,
  EXPRESSIVE_EMOTIONS,
  isNaturalTransition,
  PRIMARY_EMOTIONS,
  resolveEmotionTransition,
} from './EmotionController.ts';
import type { EmotionKey } from '../types/jarvis.ts';

const ORIGINAL_COLOR_MAP: Record<EmotionKey, { primary: string; secondary: string; core: string; orbit: string }> = {
  neutral: { primary: '#B91C1C', secondary: '#7F1D1D', core: '#DC2626', orbit: '#F87171' },
  happiness: { primary: '#D97706', secondary: '#F59E0B', core: '#FBBF24', orbit: '#FDE68A' },
  sadness: { primary: '#1D4ED8', secondary: '#1E3A8A', core: '#3B82F6', orbit: '#60A5FA' },
  anger: { primary: '#EA580C', secondary: '#9A3412', core: '#F97316', orbit: '#FB923C' },
  fear: { primary: '#7E22CE', secondary: '#3B0764', core: '#9333EA', orbit: '#C084FC' },
  disgust: { primary: '#4D7C0F', secondary: '#365314', core: '#84CC16', orbit: '#A3E635' },
  surprise: { primary: '#CBD5E1', secondary: '#64748B', core: '#FFFFFF', orbit: '#E2E8F0' },
  curiosity: { primary: '#0D9488', secondary: '#115E59', core: '#2DD4BF', orbit: '#5EEAD4' },
  excitement: { primary: '#C026D3', secondary: '#86198F', core: '#E879F9', orbit: '#F0ABFC' },
  amusement: { primary: '#FB7185', secondary: '#F97316', core: '#FDBA74', orbit: '#FECDD3' },
  empathy: { primary: '#A78BFA', secondary: '#7C3AED', core: '#C4B5FD', orbit: '#DDD6FE' },
  confidence: { primary: '#5B21B6', secondary: '#4C1D95', core: '#7C3AED', orbit: '#A78BFA' },
  calmness: { primary: '#059669', secondary: '#065F46', core: '#34D399', orbit: '#6EE7B7' },
  confusion: { primary: '#0891B2', secondary: '#B45309', core: '#22D3EE', orbit: '#F59E0B' },
  frustration: { primary: '#E11D48', secondary: '#9F1239', core: '#FB7185', orbit: '#F43F5E' },
  focus: { primary: '#0284C7', secondary: '#0369A1', core: '#38BDF8', orbit: '#7DD3FC' },
  determination: { primary: '#B45309', secondary: '#78350F', core: '#D97706', orbit: '#F59E0B' },
  thinking: { primary: '#4338CA', secondary: '#1E1B4B', core: '#6366F1', orbit: '#818CF8' },
  concern: { primary: '#A16207', secondary: '#713F12', core: '#CA8A04', orbit: '#EAB308' },
  sleepiness: { primary: '#334155', secondary: '#0F172A', core: '#475569', orbit: '#94A3B8' },
  pride: { primary: '#CA8A04', secondary: '#854D0E', core: '#FACC15', orbit: '#FEF08A' },
  playfulness: { primary: '#06B6D4', secondary: '#10B981', core: '#67E8F9', orbit: '#34D399' },
  analytical: { primary: '#0E7490', secondary: '#164E63', core: '#06B6D4', orbit: '#67E8F9' },
};

test('defines all 6 primary + 16 expressive states + neutral baseline with all 9 required fields', () => {
  assert.equal(PRIMARY_EMOTIONS.length, 6);
  assert.equal(EXPRESSIVE_EMOTIONS.length, 16);
  assert.equal(EMOTION_LIST.length, 23);

  for (const profile of EMOTION_LIST) {
    assert.ok(profile.definition.length > 20, `${profile.key} missing definition`);
    assert.ok(profile.recognitionConditions.length >= 2, `${profile.key} missing recognitionConditions`);
    assert.ok(profile.behavioralCharacteristics.length >= 2, `${profile.key} missing behavioralCharacteristics`);
    assert.ok(profile.conversationalTone.length > 5, `${profile.key} missing conversationalTone`);
    assert.ok(profile.empathyAndReasoningRules.length >= 1, `${profile.key} missing empathyAndReasoningRules`);
    assert.ok(profile.sphereVisualBehavior.length > 10, `${profile.key} missing sphereVisualBehavior`);
    assert.ok(profile.animationCharacteristics.length > 10, `${profile.key} missing animationCharacteristics`);
    assert.ok(profile.transitionRules.length >= 1, `${profile.key} missing transitionRules`);
    assert.ok(profile.exampleResponses.length >= 1, `${profile.key} missing exampleResponses`);
    assert.ok(profile.aliases.length >= 1, `${profile.key} missing aliases`);
    assert.ok(profile.physics.orbitalRegularity >= 0 && profile.physics.orbitalRegularity <= 1);
  }
});

test('preserves every existing emotion colour mapping verbatim', () => {
  for (const [key, expected] of Object.entries(ORIGINAL_COLOR_MAP) as Array<
    [EmotionKey, { primary: string; secondary: string; core: string; orbit: string }]
  >) {
    const profile = EMOTION_PROFILES[key];
    assert.equal(profile.primary, expected.primary, `${key}.primary changed`);
    assert.equal(profile.secondary, expected.secondary, `${key}.secondary changed`);
    assert.equal(profile.core, expected.core, `${key}.core changed`);
    assert.equal(profile.orbit, expected.orbit, `${key}.orbit changed`);
  }
});

test('detectEmotionSwitchCommand recognises direct commands for all 22 states + auto/neutral without false positives', () => {
  for (const profile of EMOTION_LIST) {
    const match = detectEmotionSwitchCommand(`Switch to ${profile.label}`);
    assert.equal(match?.kind, 'switch', `Failed to parse "Switch to ${profile.label}"`);
    assert.equal(match?.emotion, profile.key);
  }

  assert.equal(detectEmotionSwitchCommand('be analytical')?.emotion, 'analytical');
  assert.equal(detectEmotionSwitchCommand('Jarvis, enter playfulness mode')?.emotion, 'playfulness');
  assert.equal(detectEmotionSwitchCommand('sleepiness mode')?.emotion, 'sleepiness');
  assert.equal(detectEmotionSwitchCommand('show curiosity')?.emotion, 'curiosity');
  assert.equal(detectEmotionSwitchCommand('return to auto mode')?.kind, 'auto');
  assert.equal(detectEmotionSwitchCommand('decide your emotion on your own')?.kind, 'auto');

  // Ordinary conversational sentences must NOT trigger manual switch commands
  assert.equal(detectEmotionSwitchCommand('I feel sad today after failing my test.'), null);
  assert.equal(detectEmotionSwitchCommand('Why are you feeling analytical about this?'), null);
  assert.equal(detectEmotionSwitchCommand('Can you explain quantum entanglement simply?'), null);
});

test('natural transition rules and anti-thrashing work properly', () => {
  assert.equal(isNaturalTransition('thinking', 'confidence'), true);
  assert.equal(isNaturalTransition('confusion', 'curiosity'), true);
  assert.equal(isNaturalTransition('concern', 'calmness'), true);
  assert.equal(isNaturalTransition('sadness', 'empathy'), true);
  assert.equal(isNaturalTransition('excitement', 'focus'), true);

  // Low confidence falls back to neutral/calmness
  const lowConf = resolveEmotionTransition({
    currentEmotion: 'neutral',
    candidateJarvisEmotion: 'excitement',
    userEmotion: 'happiness',
    confidence: 0.3,
  });
  assert.equal(lowConf.jarvisEmotion, 'neutral');
  assert.equal(lowConf.source, 'baseline');

  // Moderate confidence blocks abrupt unrelated jumps
  const abrupt = resolveEmotionTransition({
    currentEmotion: 'sadness',
    candidateJarvisEmotion: 'playfulness',
    userEmotion: 'playfulness',
    confidence: 0.52,
  });
  assert.equal(abrupt.jarvisEmotion, 'sadness');

  // Direct user command overrides cleanly
  const cmd = resolveEmotionTransition({
    currentEmotion: 'sadness',
    candidateJarvisEmotion: 'empathy',
    userEmotion: 'neutral',
    confidence: 0.3,
    commandMatch: detectEmotionSwitchCommand('switch to focus'),
  });
  assert.equal(cmd.jarvisEmotion, 'focus');
  assert.equal(cmd.source, 'user_command');
  assert.equal(cmd.confidence, 1.0);

  // Mixed emotions preserved & deduped
  const mixed = resolveEmotionTransition({
    currentEmotion: 'neutral',
    candidateJarvisEmotion: 'empathy',
    userEmotion: 'excitement',
    userSecondaryEmotions: ['fear', 'excitement', 'concern'],
    confidence: 0.85,
  });
  assert.equal(mixed.userEmotion, 'excitement');
  assert.deepEqual(mixed.userSecondaryEmotions, ['fear', 'concern']);
  assert.equal(mixed.jarvisEmotion, 'empathy');
});

test('buildEmotionSystemInstruction includes all 22 states and active command note', () => {
  const prompt = buildEmotionSystemInstruction(
    'thinking',
    detectEmotionSwitchCommand('switch to analytical'),
  );
  for (const profile of EMOTION_LIST) {
    assert.ok(prompt.includes(`- ${profile.key} (`), `Instruction missing ${profile.key}`);
  }
  assert.ok(prompt.includes('ACTIVE USER COMMAND'));
  assert.ok(prompt.includes('Current sphere state: thinking'));
});
