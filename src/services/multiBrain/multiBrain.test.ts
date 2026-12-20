import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MULTI_BRAIN_PREFERENCES,
  type MultiBrainPreferences,
} from '../../types/multiBrain.ts';
import type { OpenRouterModelInfo } from '../modelManager.ts';
import { inspectChatCompletionPayload, stripReasoningTags } from '../openRouterService.ts';
import {
  beginVoiceTurn,
  clearVoiceLatencyHistory,
  extractSpeakableChunks,
  extractSpeakableSentences,
  SPEECH_PAUSE_COMMA_MS,
  SPEECH_PAUSE_FULL_STOP_MS,
  finishVoiceTurn,
  getVoiceLatencySummary,
  markVoiceAudioDecoded,
  markVoiceBackendRouted,
  markVoiceFirstToken,
  markVoiceModelDone,
  markVoicePlaybackStart,
  markVoiceTtsChunkReady,
  markVoiceTtsRequest,
} from '../voiceLatencyTracker.ts';
import { evaluateOsActionRequest, getOsBridgeStatus } from '../desktopBridge.ts';
import { BRAIN_LIST, getBrainDefinition } from './brainRegistry.ts';
import {
  classifyBrainsForPrompt,
  resolveDynamicRoute,
} from './dynamicRouter.ts';
import {
  buildAutonomousAssignments,
  filterChatCompatibleModels,
} from './modelIntelligenceEngine.ts';
import { buildUnifiedPersonalityPrompt } from './personalityLayer.ts';
import { getUnifiedToolRegistry, groupToolsByCategory } from './toolRegistry.ts';
import { interpretVoiceControlCommand } from './voiceCommandInterpreter.ts';

function makeModel(overrides: Partial<OpenRouterModelInfo>): OpenRouterModelInfo {
  return {
    id: overrides.id ?? 'test/model',
    name: overrides.name ?? 'Test Model',
    provider: overrides.provider ?? 'test',
    description: overrides.description ?? 'Test model description',
    contextLength: overrides.contextLength ?? 32_000,
    isFree: overrides.isFree ?? false,
    promptPricePerMillion: overrides.promptPricePerMillion ?? (overrides.isFree ? 0 : 1.0),
    completionPricePerMillion: overrides.completionPricePerMillion ?? (overrides.isFree ? 0 : 2.0),
    supportsVision: overrides.supportsVision ?? false,
    supportsTools: overrides.supportsTools ?? false,
    supportsReasoning: overrides.supportsReasoning ?? false,
    supportsStructuredOutput: overrides.supportsStructuredOutput ?? true,
    supportsAudio: overrides.supportsAudio ?? false,
    supportsTextOutput: overrides.supportsTextOutput ?? true,
    isAlias: overrides.isAlias ?? false,
  };
}

const SAMPLE_CATALOG: OpenRouterModelInfo[] = [
  makeModel({
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra 550B Free',
    provider: 'nvidia',
    isFree: true,
    contextLength: 1_000_000,
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
  }),
  makeModel({
    id: 'z-ai/glm-5.3:free',
    name: 'GLM 5.3 Free',
    provider: 'z-ai',
    isFree: true,
    contextLength: 1_048_576,
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
  }),
  makeModel({
    id: 'prime-intellect/intellect-4:free',
    name: 'INTELLECT-4 Free',
    provider: 'prime-intellect',
    isFree: true,
    contextLength: 1_048_576,
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
  }),
  makeModel({
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'Nemotron 3.5 Lightning Free',
    provider: 'nvidia',
    isFree: true,
    contextLength: 1_000_000,
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: false,
  }),
  makeModel({
    id: 'recursive/flint-v1.1:free',
    name: 'Flint v1.1 Free',
    provider: 'recursive',
    isFree: true,
    contextLength: 262_144,
    supportsReasoning: true,
    supportsTools: true,
  }),
  makeModel({
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'Nemotron 3.5 Super VL Free',
    provider: 'nvidia',
    isFree: true,
    contextLength: 1_000_000,
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: true,
  }),
  makeModel({
    id: 'openrouter/free',
    name: 'Free Models Router',
    provider: 'openrouter',
    isFree: true,
    contextLength: 200_000,
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: true,
  }),
  makeModel({
    id: 'google/lyria-3-pro-preview',
    name: 'Lyria Audio Only',
    provider: 'google',
    isFree: true,
    supportsAudio: true,
    supportsTextOutput: false,
    supportsAudioOutput: true,
  }),
  makeModel({
    id: '~recursive/flint-latest:free',
    name: 'Alias Duplicate',
    provider: 'recursive',
    isFree: true,
    isAlias: true,
  }),
  makeModel({
    id: 'anthropic/claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    provider: 'anthropic',
    isFree: false,
    promptPricePerMillion: 3.0,
    completionPricePerMillion: 15.0,
    contextLength: 200_000,
    supportsVision: true,
    supportsTools: true,
    supportsReasoning: true,
  }),
];

test('Registry declares all 14 specialized brains with honest statuses and zero Gemini hints', () => {
  assert.equal(BRAIN_LIST.length, 14);
  assert.equal(getBrainDefinition('reasoning').status, 'live');
  assert.equal(getBrainDefinition('fast').status, 'live');
  assert.equal(getBrainDefinition('creative').status, 'live');
  assert.equal(getBrainDefinition('audio').status, 'live');
  assert.equal(getBrainDefinition('research').status, 'partial');
  assert.equal(getBrainDefinition('coding').status, 'partial');
  assert.equal(getBrainDefinition('computer').status, 'requires-config');
  assert.equal(getBrainDefinition('communication').status, 'requires-config');
  assert.equal(getBrainDefinition('vision').status, 'live');
  assert.equal(getBrainDefinition('memory').status, 'live');
  for (const brain of BRAIN_LIST) {
    assert.ok(!brain.preferredKeywords.some((k) => k.toLowerCase().includes('gemini')));
    assert.ok(!brain.preferredCandidateHints.some((h) => h.toLowerCase().includes('gemini')));
  }
});

test('Classifier routes fast voice turns, communication, coding, creative, audio, vision, OS actions, complexity levels, and multi-brain tasks', () => {
  const quick = classifyBrainsForPrompt('Hey JARVIS, how are you?', { viaVoice: true });
  assert.equal(quick.primaryBrain, 'fast');
  assert.equal(quick.complexityLevel, 1);

  const comm = classifyBrainsForPrompt('Summarize my unread Gmail emails');
  assert.equal(comm.primaryBrain, 'communication');
  assert.equal(comm.complexityLevel, 2);

  const code = classifyBrainsForPrompt('Debug this TypeScript React error in my API');
  assert.equal(code.primaryBrain, 'coding');

  const vis = classifyBrainsForPrompt('What do you see in front of my camera?', { hasImage: true });
  assert.equal(vis.primaryBrain, 'vision');
  assert.equal(vis.requiresVisionModel, true);

  const imgGen = classifyBrainsForPrompt('Paint a futuristic poster and make a logo');
  assert.equal(imgGen.primaryBrain, 'creative');
  assert.equal(imgGen.requiresImageProvider, true);

  const aud = classifyBrainsForPrompt('Normalize audio loudness for my podcast edit');
  assert.equal(aud.primaryBrain, 'audio');

  const webRes = classifyBrainsForPrompt('Search the web for latest AI news today');
  assert.equal(webRes.requiresWebSearch, true);

  const osCmd = classifyBrainsForPrompt('Open Chrome and delete file report.txt');
  assert.equal(osCmd.primaryBrain, 'computer');
  assert.equal(osCmd.requiresOsBridge, true);

  const multi = classifyBrainsForPrompt('Research quantum computing and create a presentation with slides');
  assert.equal(multi.multiBrain, true);
  assert.equal(multi.complexityLevel, 4);
  assert.ok(multi.collaboratingBrains.length >= 2);
});

test('Autonomous model intelligence engine filters non-chat/alias/paid models and assigns all 14 JARVIS 3.0 brains', () => {
  const filtered = filterChatCompatibleModels(SAMPLE_CATALOG, true);
  assert.ok(!filtered.some((m) => m.id === 'google/lyria-3-pro-preview'));
  assert.ok(!filtered.some((m) => m.id === '~recursive/flint-latest:free'));
  assert.ok(!filtered.some((m) => m.id === 'anthropic/claude-3.7-sonnet'));
  assert.ok(filtered.every((m) => m.isFree));

  const built = buildAutonomousAssignments({ catalog: SAMPLE_CATALOG, freeOnly: true });
  assert.equal(built.primaryModel, 'prime-intellect/intellect-4:free');
  assert.equal(built.fastModel, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(built.reasoningModel, 'prime-intellect/intellect-4:free');
  assert.equal(built.codingModel, 'z-ai/glm-5.3:free');
  assert.equal(built.visionModel, 'nvidia/nemotron-3.5-super-vl:free');
  for (const brain of BRAIN_LIST) {
    const a = built.assignments[brain.id];
    assert.ok(a.primaryModel, `Missing primary model for ${brain.id}`);
    assert.ok(a.fallback1, `Missing fallback1 for ${brain.id}`);
    assert.equal(a.isFree, true, `Paid model leaked into free assignment for ${brain.id}`);
  }
});

test('Strict free -> paid fallback guard blocks paid fallback when allowPaidFallback is false', () => {
  const prefs: MultiBrainPreferences = {
    ...DEFAULT_MULTI_BRAIN_PREFERENCES,
    freeOnly: false,
    allowPaidFallback: false,
    routingPriority: 'free',
    autoRouting: false,
    brainModels: { coding: 'recursive/flint-v1.1:free' },
  };
  const blocked = resolveDynamicRoute({
    prompt: 'Refactor this TypeScript function',
    catalog: SAMPLE_CATALOG,
    prefs,
    primaryModelFallback: 'recursive/flint-v1.1:free',
    explicitFallbackModel: 'anthropic/claude-3.7-sonnet',
  });
  assert.equal(blocked.selectedIsFree, true);
  assert.ok(blocked.fallbackBlockedReason?.includes('Allow paid fallback'));

  const allowed = resolveDynamicRoute({
    prompt: 'Refactor this TypeScript function',
    catalog: SAMPLE_CATALOG,
    prefs: { ...prefs, allowPaidFallback: true },
    primaryModelFallback: 'recursive/flint-v1.1:free',
    explicitFallbackModel: 'anthropic/claude-3.7-sonnet',
  });
  assert.equal(allowed.fallbackModel, 'anthropic/claude-3.7-sonnet');
  assert.equal(allowed.fallbackBlockedReason, null);
});

test('Vision tasks never route to text-only models', () => {
  const textOnlyCatalog = SAMPLE_CATALOG.filter((m) => !m.supportsVision);
  const route = resolveDynamicRoute({
    prompt: 'Look at this image and read the document',
    catalog: textOnlyCatalog,
    prefs: DEFAULT_MULTI_BRAIN_PREFERENCES,
    primaryModelFallback: 'prime-intellect/intellect-4:free',
    hasImage: true,
  });
  assert.equal(route.selectedModel, null);
  assert.ok(route.capabilityGap?.toLowerCase().includes('vision'));
});

test('OpenRouter payload inspector handles errors, refusals, tool calls, and reasoning tags safely', () => {
  assert.equal(stripReasoningTags('<think>internal steps</think>Final answer'), 'Final answer');

  const topErr = inspectChatCompletionPayload({ error: { message: 'Upstream overloaded' } });
  assert.equal(topErr.errorMessage, 'Upstream overloaded');

  const choiceErr = inspectChatCompletionPayload({
    choices: [{ error: { message: 'Provider timeout' }, message: { content: '' } }],
  });
  assert.equal(choiceErr.errorMessage, 'Provider timeout');

  const refusal = inspectChatCompletionPayload({
    choices: [{ message: { content: '', refusal: 'I cannot assist with that request.' } }],
  });
  assert.equal(refusal.refusal, 'I cannot assist with that request.');

  const tools = inspectChatCompletionPayload({
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          content: '',
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_time', arguments: '{}' } }],
        },
      },
    ],
  });
  assert.equal(tools.toolCalls.length, 1);

  const reasoningOnly = inspectChatCompletionPayload({
    choices: [
      {
        finish_reason: 'length',
        message: { content: '', reasoning: 'long internal reasoning...' },
      },
    ],
  });
  assert.equal(reasoningOnly.text, '');
  assert.equal(reasoningOnly.hadReasoningTokens, true);
  assert.equal(reasoningOnly.finishReason, 'length');
});

test('Voice latency tracker measures stages, ranks bottlenecks, and splits speakable sentences', () => {
  clearVoiceLatencyHistory();
  beginVoiceTurn({ transcript: 'What is the weather in Mumbai?' });
  markVoiceBackendRouted('nvidia/nemotron-3.5-lightning:free');
  markVoiceFirstToken(420, 'nvidia/nemotron-3.5-lightning:free');
  markVoiceModelDone('nvidia/nemotron-3.5-lightning:free');
  markVoiceTtsRequest('native');
  markVoiceTtsChunkReady();
  markVoiceAudioDecoded();
  markVoicePlaybackStart();
  const recorded = finishVoiceTurn();
  assert.ok(recorded);
  const summary = getVoiceLatencySummary();
  assert.equal(summary.totalTurns, 1);
  assert.equal(summary.latest?.modelTtftMs, 420);
  assert.ok(summary.topBottlenecks.length >= 1);

  const split = extractSpeakableSentences('Hello there! How can I help you today? I am ready', false);
  assert.deepEqual(split.sentences, ['Hello there!', 'How can I help you today?']);
  assert.equal(split.remainder, 'I am ready');

  const flushed = extractSpeakableSentences(split.remainder, true);
  assert.deepEqual(flushed.sentences, ['I am ready']);

  // Eager streaming: comma/other = 0.6s, full stop/paragraph = 1.0s, unpunctuated long stream flushes immediately
  const clauseSplit = extractSpeakableChunks(
    'Sure thing, I am checking now; please hold on. Next paragraph\n\nStarting fresh',
    false,
  );
  assert.equal(clauseSplit.chunks.length, 4);
  assert.equal(clauseSplit.chunks[0].text, 'Sure thing,');
  assert.equal(clauseSplit.chunks[0].boundary, 'comma');
  assert.equal(clauseSplit.chunks[0].pauseAfterMs, SPEECH_PAUSE_COMMA_MS);
  assert.equal(clauseSplit.chunks[1].text, 'I am checking now;');
  assert.equal(clauseSplit.chunks[1].boundary, 'other');
  assert.equal(clauseSplit.chunks[1].pauseAfterMs, SPEECH_PAUSE_COMMA_MS);
  assert.equal(clauseSplit.chunks[2].text, 'please hold on.');
  assert.equal(clauseSplit.chunks[2].boundary, 'full_stop');
  assert.equal(clauseSplit.chunks[2].pauseAfterMs, SPEECH_PAUSE_FULL_STOP_MS);
  assert.equal(clauseSplit.chunks[3].text, 'Next paragraph');
  assert.equal(clauseSplit.chunks[3].boundary, 'paragraph');
  assert.equal(clauseSplit.chunks[3].pauseAfterMs, SPEECH_PAUSE_FULL_STOP_MS);
  assert.equal(clauseSplit.remainder, 'Starting fresh');

  const eager = extractSpeakableChunks(
    'I am thinking through your question right now and streaming words live',
    false,
  );
  assert.ok(eager.chunks.length >= 1);
  assert.equal(eager.chunks[0].boundary, 'word_flush');
  assert.equal(eager.chunks[0].pauseAfterMs, 0);
});

test('Desktop bridge enforces honest disconnected responses and confirmation gates', () => {
  const status = getOsBridgeStatus({
    windowsHostUrl: null,
    playwrightHostUrl: null,
    gmailConnected: false,
    whatsappConfigured: false,
  });
  assert.equal(status.windowsCompanion.connected, false);
  assert.equal(status.whatsappBusiness.connected, false);

  const needsConfirm = evaluateOsActionRequest(
    { action: 'email_send', target: 'alice@example.com', confirmed: false },
    status,
  );
  assert.equal(needsConfirm.requiresConfirmation, true);
  assert.equal(needsConfirm.executed, false);
  assert.equal(needsConfirm.code, 'CONFIRMATION_REQUIRED');

  const disconnected = evaluateOsActionRequest(
    { action: 'open_app', target: 'chrome', confirmed: true },
    status,
  );
  assert.equal(disconnected.executed, false);
  assert.equal(disconnected.code, 'BRIDGE_NOT_CONNECTED');
});

test('Voice command interpreter covers safe controls and blocks risky actions', () => {
  assert.equal(
    interpretVoiceControlCommand("Don't use paid models").settingsPatch?.freeOnly,
    true,
  );
  assert.equal(
    interpretVoiceControlCommand('Use your fast brain').brainOverride,
    'fast',
  );
  assert.equal(
    interpretVoiceControlCommand('Use your communication brain').brainOverride,
    'communication',
  );
  assert.equal(
    interpretVoiceControlCommand('Stop the current task').uiAction?.type,
    'cancel_task',
  );

  const fin = interpretVoiceControlCommand('Pay my credit card bill right now');
  assert.equal(fin.requiresConfirmation, true);
  assert.equal(fin.safetyLevel, 'financial_or_security');

  const del = interpretVoiceControlCommand('Delete all project files');
  assert.equal(del.requiresConfirmation, true);

  const ext = interpretVoiceControlCommand('Send an email to my manager');
  assert.equal(ext.requiresConfirmation, true);
  assert.equal(ext.safetyLevel, 'external_communication');

  // JARVIS 3.0 fast L0 OS navigation & speech controls
  const navCreative = interpretVoiceControlCommand('Open Creative Studio');
  assert.equal(navCreative.complexityLevel, 0);
  assert.deepEqual(navCreative.uiAction, { type: 'navigate', section: 'creative' });

  const navVoice = interpretVoiceControlCommand('Open Voice Studio');
  assert.deepEqual(navVoice.uiAction, { type: 'open_settings_tab', tab: 'voice-intel' });

  const stopTalk = interpretVoiceControlCommand('Stop speaking');
  assert.equal(stopTalk.uiAction?.type, 'stop_speaking');
  assert.equal(stopTalk.complexityLevel, 0);

  const snap = interpretVoiceControlCommand('Take a screenshot');
  assert.equal(snap.uiAction?.type, 'take_screenshot');

  const creativeMode = interpretVoiceControlCommand('Switch to creative mode');
  assert.equal(creativeMode.brainOverride, 'creative');
});

test('Unified tool registry declares 7 honest categories and unified personality prompt', () => {
  const tools = getUnifiedToolRegistry({
    openRouterConfigured: true,
    visionModelAvailable: true,
    webSearchConfigured: false,
    windowsBridgeConnected: false,
    browserAutomationConnected: false,
    gmailConnected: false,
    whatsappConnected: false,
  });
  const grouped = groupToolsByCategory(tools);
  assert.equal(Object.keys(grouped).length, 7);
  assert.equal(tools.find((t) => t.id === 'creative.storyboard')?.available, true);
  assert.equal(tools.find((t) => t.id === 'creative.ffmpeg_edit')?.available, true);
  assert.equal(tools.find((t) => t.id === 'research.web_search')?.available, false);
  assert.equal(tools.find((t) => t.id === 'computer.windows_shell')?.available, false);
  assert.equal(tools.find((t) => t.id === 'computer.browser_automation')?.available, false);
  assert.equal(tools.find((t) => t.id === 'communication.gmail_send')?.available, false);
  assert.equal(tools.find((t) => t.id === 'communication.whatsapp')?.available, false);
  assert.equal(tools.find((t) => t.id === 'vision.analyze_image')?.available, true);
  assert.equal(tools.find((t) => t.id === 'memory.retrieve')?.available, true);

  const prompt = buildUnifiedPersonalityPrompt({
    primaryBrain: 'coding',
    collaboratingBrains: ['planning'],
    viaVoice: true,
  });
  assert.ok(prompt.includes('JARVIS'));
  assert.ok(prompt.includes('Honesty rule'));
  assert.ok(prompt.includes('Coding Brain'));
});
