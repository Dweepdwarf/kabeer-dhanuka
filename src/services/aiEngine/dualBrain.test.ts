import assert from 'node:assert/strict';
import test from 'node:test';
import { matchModelsInCatalog } from './dualBrainService.ts';
import { ModelSwitchController } from '../../controllers/ModelSwitchController.ts';
import type { OpenRouterCatalogModel } from '../visionUnifiedClient.ts';

const SAMPLE_CATALOG: OpenRouterCatalogModel[] = [
  {
    id: 'anthropic/claude-3.5-sonnet',
    name: 'Anthropic: Claude 3.5 Sonnet',
    provider: 'anthropic',
    contextLength: 200000,
    promptPricePerMillion: 3,
    completionPricePerMillion: 15,
    isFree: false,
    supportsVision: true,
    modality: 'text+image->text',
    description: 'Claude 3.5 Sonnet',
  },
  {
    id: 'anthropic/claude-sonnet-4',
    name: 'Anthropic: Claude Sonnet 4',
    provider: 'anthropic',
    contextLength: 200000,
    promptPricePerMillion: 3,
    completionPricePerMillion: 15,
    isFree: false,
    supportsVision: true,
    modality: 'text+image->text',
    description: 'Claude Sonnet 4',
  },
  {
    id: 'openai/gpt-4o',
    name: 'OpenAI: GPT-4o',
    provider: 'openai',
    contextLength: 128000,
    promptPricePerMillion: 2.5,
    completionPricePerMillion: 10,
    isFree: false,
    supportsVision: true,
    modality: 'text+image->text',
    description: 'GPT-4o multimodal',
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'OpenAI: GPT-4o-mini',
    provider: 'openai',
    contextLength: 128000,
    promptPricePerMillion: 0.15,
    completionPricePerMillion: 0.6,
    isFree: false,
    supportsVision: true,
    modality: 'text+image->text',
    description: 'Fast GPT-4o mini',
  },
];

test('matchModelsInCatalog finds exact ID and returns ambiguous for claude sonnet', () => {
  const exact = matchModelsInCatalog('openai/gpt-4o', SAMPLE_CATALOG, [], 'online');
  assert.equal(exact.kind, 'exact');
  assert.equal(exact.candidates[0]?.id, 'openai/gpt-4o');

  const amb = matchModelsInCatalog('claude sonnet', SAMPLE_CATALOG, [], 'online');
  assert.equal(amb.kind, 'ambiguous');
  assert.ok(amb.candidates.length >= 2);
});

test('matchModelsInCatalog never invents nonexistent version like sonnet 6', () => {
  const catalogWithGpt6: OpenRouterCatalogModel[] = [
    ...SAMPLE_CATALOG,
    {
      id: 'openai/gpt-6-astra',
      name: 'OpenAI: GPT-6 Astra',
      provider: 'openai',
      contextLength: 1000000,
      promptPricePerMillion: 5,
      completionPricePerMillion: 20,
      isFree: false,
      supportsVision: true,
      modality: 'text+image->text',
      description: 'GPT-6 Astra',
    },
  ];
  const miss = matchModelsInCatalog('sonnet 6', catalogWithGpt6, [], 'online');
  assert.equal(miss.kind, 'not_found');
  assert.equal(miss.candidates.length, 0);
});

test('matchModelsInCatalog finds closest real match for GPT Live and matches local qwen', () => {
  const gpt = matchModelsInCatalog('GPT Live', SAMPLE_CATALOG, [], 'online');
  assert.ok(gpt.candidates.some((c) => c.id === 'openai/gpt-4o'));

  const local = matchModelsInCatalog('qwen3.5:4b', [], ['qwen3.5:4b', 'llama3.2:3b'], 'offline');
  assert.equal(local.kind, 'exact');
  assert.equal(local.candidates[0]?.id, 'qwen3.5:4b');
});

test('ModelSwitchController completes multi-turn Online -> Claude Sonnet disambiguation flow', async () => {
  const switched: Array<{ mode: 'online' | 'offline'; modelId: string }> = [];
  const controller = new ModelSwitchController({
    searchModels: async (query, mode) => matchModelsInCatalog(query, SAMPLE_CATALOG, ['qwen3.5:4b'], mode),
    applyAndVerifySwitch: async (target) => {
      switched.push(target);
      return { ok: true, verified: true, mode: target.mode, modelId: target.modelId, modelName: target.modelId };
    },
    getConfirmPolicy: () => 'ambiguous_only',
    getDefaultOfflineModel: () => 'qwen3.5:4b',
    isStreaming: () => false,
  });

  const t1 = await controller.handleInput('Switch model');
  assert.equal(t1.handled, true);
  assert.equal(t1.state, 'awaiting_mode');

  const t2 = await controller.handleInput('Online');
  assert.equal(t2.state, 'awaiting_model');

  const t3 = await controller.handleInput('Claude Sonnet');
  assert.equal(t3.state, 'awaiting_disambiguation');
  assert.ok(t3.reply?.includes('1.'));

  const t4 = await controller.handleInput('1');
  assert.equal(t4.state, 'completed');
  assert.equal(switched.length, 1);
  assert.equal(switched[0]?.mode, 'online');
});

test('ModelSwitchController handles offline switch, cancel, STT dedupe, and streaming guard', async () => {
  let streaming = true;
  let fakeNow = 10_000;
  const controller = new ModelSwitchController({
    searchModels: async (query, mode) => matchModelsInCatalog(query, SAMPLE_CATALOG, ['qwen3.5:4b'], mode),
    applyAndVerifySwitch: async (target) => ({
      ok: true,
      verified: true,
      mode: target.mode,
      modelId: target.modelId,
    }),
    getConfirmPolicy: () => 'ambiguous_only',
    getDefaultOfflineModel: () => 'qwen3.5:4b',
    isStreaming: () => streaming,
    now: () => fakeNow,
  });

  const guarded = await controller.handleInput('Switch to offline');
  assert.equal(guarded.handled, true);
  assert.ok(guarded.reply?.toLowerCase().includes('finish'));

  streaming = false;
  fakeNow += 2000;
  const off = await controller.handleInput('Switch to offline', { viaVoice: true });
  assert.equal(off.state, 'completed');
  assert.equal(off.switched?.mode, 'offline');

  // STT duplicate within 1.5s ignored
  const dup = await controller.handleInput('Switch to offline', { viaVoice: true });
  assert.equal(dup.handled, true);
  assert.equal(dup.reply, undefined);

  // Cancel mid-flow
  fakeNow += 3000;
  await controller.handleInput('Switch model');
  const cancel = await controller.handleInput('cancel');
  assert.equal(cancel.state, 'idle');

  // Unrelated app/theme commands ignored
  const appCmd = await controller.handleInput('switch to Spotify');
  assert.equal(appCmd.handled, false);
});
