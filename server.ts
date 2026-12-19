import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkNeonHealth,
  createEphemeralNeonPool,
  createPool,
  reconfigureNeonPool,
  sanitizeDatabaseError,
  validateNeonConnectionUrl,
} from './src/db/index.ts';
import {
  clearMemoriesForUser,
  createMemoryForUser,
  deleteMemoryForUser,
  getOrCreateUser,
  listMemoriesForUser,
  updateMemoryForUser,
} from './src/db/memories.ts';
import { runNeonMigrations } from './src/db/neonMigrations.ts';
import {
  exportLocalBackup,
  getLocalSqliteStatus,
  restoreLocalBackup,
} from './src/db/sqliteStore.ts';
import {
  addProjectMemoryNote,
  addProjectTask,
  clearAllMemoryTablesForUser,
  clearEmotionalMemoriesForUser,
  createKnowledgeMemory,
  createPersonalMemory,
  createProject,
  deleteCategoryMemoriesForUser,
  deleteConversationForUser,
  deleteEmotionalContextMemory,
  deleteEmotionalPattern,
  deleteKnowledgeMemory,
  deletePersonalMemory,
  deleteProject,
  deleteProjectMemoryNote,
  deleteProjectTask,
  deleteUserPreference,
  exportUserMemoriesJson,
  getMemoryCentreSnapshot,
  getMemoryVersionsForUser,
  importUserMemoriesJson,
  listProjectsForUser,
  migrateLegacyMemoriesForUser,
  recordMemoryFeedback,
  resolvePersonalMemoryConflict,
  updateEmotionalPattern,
  updateKnowledgeMemory,
  updatePersonalMemory,
  updateProject,
  updateProjectTask,
  updateUserMemoryPreferences,
  upsertUserPreference,
} from './src/db/hybridMemoryEngine.ts';
import {
  optionalAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { validateChatRequest } from './src/services/chatHelpers.ts';
import {
  clearScopeCredentials,
  credentialVault,
  exportNonSecretConfig,
  getStorageModeInfo,
  getUserAiPreferences,
  resolveScopeKey,
  updateUserAiPreferences,
} from './src/services/credentialStore.ts';
import type { CredentialProviderId } from './src/services/credentialVaultContract.ts';
import {
  listElevenLabsVoices,
  synthesizeElevenLabsSpeech,
  testElevenLabsConnection,
} from './src/services/elevenLabsService.ts';
import {
  analyzePerformanceForImprovements,
  buildSelfAwarenessSnapshot,
  generateProactiveInsights,
} from './src/services/intelligenceEngine.ts';
import { orchestrateJarvisTurn } from './src/services/jarvisOrchestrator.ts';
import {
  ALLOWED_MEMORY_CATEGORIES,
  validateMemoryInput,
} from './src/services/memoryHelpers.ts';
import {
  fetchOpenRouterModels,
  getCachedModelInfo,
  TASK_CATEGORIES,
  validateModelAvailability,
} from './src/services/modelManager.ts';
import {
  createOpenRouterVisionCompletion,
  getSessionUsageStats,
  OPENROUTER_BASE_URL,
  testOpenRouterConnection,
} from './src/services/openRouterService.ts';
import {
  isAutoSyncEnabled,
  setAutoSyncEnabled,
  syncScopeWithActiveNeon,
} from './src/services/syncEngine.ts';
import {
  approveAutonomousTask,
  cancelAutonomousTask,
  createAutonomousTask,
  deleteAutonomousTask,
  listTasksForScope,
} from './src/services/taskManager.ts';
import {
  BRAIN_LIST,
  getBrainDefinition,
} from './src/services/multiBrain/brainRegistry.ts';
import {
  getModelReliabilitySnapshot,
  getSwitchHistory,
  resolveDynamicRoute,
} from './src/services/multiBrain/dynamicRouter.ts';
import {
  cancelOrchestrationTask,
  executeMultiBrainTask,
  getActiveOrchestrationTasks,
  getRecentTraces,
} from './src/services/multiBrain/multiBrainOrchestrator.ts';
import {
  getAiSystemRegistry,
  reconfigureAiSystem,
  runModelHealthCheck,
  startBackgroundHealthMonitor,
} from './src/services/multiBrain/modelIntelligenceEngine.ts';
import {
  evaluateOsActionRequest,
  getOsBridgeStatus,
  type OsActionKind,
} from './src/services/desktopBridge.ts';
import { getUnifiedToolRegistry } from './src/services/multiBrain/toolRegistry.ts';
import { interpretVoiceControlCommand } from './src/services/multiBrain/voiceCommandInterpreter.ts';
import type {
  AutonomousTaskKind,
  ClientSituationalState,
  EmotionKey,
  MemoryCategory,
  MemoryItem,
  MicPrivacyState,
  NavSection,
  SphereState,
} from './src/types/jarvis.ts';
import type { BrainId } from './src/types/multiBrain.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function stripInternalMemoryFields(
  memory: MemoryItem & { updatedAtMs?: number; keywords?: string },
): MemoryItem {
  const { updatedAtMs: _ms, keywords: _kw, ...rest } = memory;
  return rest;
}

function getScopeFromReq(req: AuthRequest): string {
  return resolveScopeKey(req.user?.uid ?? null);
}

function getMemoryOwner(req: AuthRequest): { uid: string; email: string } {
  if (req.user?.uid) {
    return { uid: req.user.uid, email: req.user.email ?? '' };
  }
  return { uid: 'local_workspace', email: 'local@device' };
}

function isCredentialProviderId(value: string): value is CredentialProviderId {
  return value === 'openrouter' || value === 'elevenlabs';
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  const defaultJsonParser = express.json({ limit: '128kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/vision/analyze') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, provider: 'openrouter' });
  });

  // --- Provider & Voice Status (never returns secrets) ---
  app.get('/api/voice/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const openRouterStatus = credentialVault.getStatus(scopeKey, 'openrouter');
    const elevenLabsStatus = credentialVault.getStatus(scopeKey, 'elevenlabs');
    const prefs = getUserAiPreferences(scopeKey);

    let notes: string;
    if (openRouterStatus.configured && elevenLabsStatus.configured) {
      notes =
        'OpenRouter powers AI responses and ElevenLabs renders voice replies. Local speech recognition captures voice commands in-browser.';
    } else if (openRouterStatus.configured) {
      notes =
        'OpenRouter powers AI responses and local browser speech handles voice input/output. Add an optional ElevenLabs API key in API & Integrations for custom voice synthesis.';
    } else {
      notes =
        'No OpenRouter API key configured yet. Open Settings → API & Integrations (or launch the Setup Wizard) to add your own API key.';
    }

    res.json({
      ok: true,
      openRouterConfigured: openRouterStatus.configured,
      openRouterSource: openRouterStatus.source,
      elevenLabsConfigured: elevenLabsStatus.configured,
      elevenLabsSource: elevenLabsStatus.source,
      elevenLabsModel: prefs.elevenLabsModelId,
      elevenLabsDefaultVoiceId: prefs.elevenLabsVoiceId,
      chatConfigured: openRouterStatus.configured,
      chatProvider: openRouterStatus.configured ? 'openrouter' : null,
      chatModel: prefs.primaryModel,
      fallbackModel: prefs.fallbackModel,
      languages: {
        supported: ['en-GB', 'en-IN', 'hi-IN'],
        planned: ['as-IN'],
      },
      notes,
    });
  });

  // --- BYOK Encrypted Credential Management ---
  app.get('/api/credentials', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const prefs = getUserAiPreferences(scopeKey);
    res.json({
      ok: true,
      scope: req.user ? 'user' : 'local-workspace',
      authenticated: Boolean(req.user),
      storage: getStorageModeInfo(),
      providers: {
        openrouter: credentialVault.getStatus(scopeKey, 'openrouter'),
        elevenlabs: credentialVault.getStatus(scopeKey, 'elevenlabs'),
        neon: credentialVault.getStatus(scopeKey, 'neon'),
      },
      preferences: prefs,
      sessionUsage: getSessionUsageStats(),
      openRouterBaseUrl: OPENROUTER_BASE_URL,
      taskCategories: TASK_CATEGORIES,
    });
  });

  app.get('/api/credentials/export-config', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const config = exportNonSecretConfig(scopeKey);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="jarvis-config-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    res.send(JSON.stringify(config, null, 2));
  });

  app.delete('/api/credentials', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const removed = clearScopeCredentials(scopeKey);
    if (removed.includes('neon')) {
      reconfigureNeonPool(null);
    }
    res.json({
      ok: true,
      removed,
      providers: {
        openrouter: credentialVault.getStatus(scopeKey, 'openrouter'),
        elevenlabs: credentialVault.getStatus(scopeKey, 'elevenlabs'),
        neon: credentialVault.getStatus(scopeKey, 'neon'),
      },
    });
  });

  app.put('/api/credentials/:provider', optionalAuth, async (req: AuthRequest, res) => {
    const provider = String(req.params.provider ?? '').trim().toLowerCase();
    if (!isCredentialProviderId(provider)) {
      res.status(400).json({ code: 'INVALID_PROVIDER', error: 'Unsupported provider.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    if (!apiKey) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'API key is required.' });
      return;
    }

    const scopeKey = getScopeFromReq(req);

    // Optional real connection test before/after saving
    let verification: { ok: boolean; error?: string; info?: unknown; subscription?: unknown } = {
      ok: true,
    };

    if (body?.skipTest !== true) {
      if (provider === 'openrouter') {
        const testRes = await testOpenRouterConnection(apiKey);
        if (!testRes.ok) {
          res.status(testRes.error.status).json({
            code: testRes.error.code,
            error: testRes.error.message,
            verified: false,
          });
          return;
        }
        verification = { ok: true, info: testRes.info };
      } else {
        const testRes = await testElevenLabsConnection(apiKey);
        if (!testRes.ok) {
          res.status(testRes.status).json({
            code: testRes.code,
            error: testRes.error,
            verified: false,
          });
          return;
        }
        verification = { ok: true, subscription: testRes.subscription };
      }
    }

    try {
      const status = credentialVault.setSecret(scopeKey, provider, apiKey);
      if (body?.skipTest !== true) {
        credentialVault.recordVerification(scopeKey, provider, true);
      }

      if (provider === 'elevenlabs' && typeof body?.voiceId === 'string' && body.voiceId.trim()) {
        updateUserAiPreferences(scopeKey, { elevenLabsVoiceId: body.voiceId.trim() });
      }

      res.json({
        ok: true,
        status: credentialVault.getStatus(scopeKey, provider),
        verification,
        preferences: getUserAiPreferences(scopeKey),
      });
    } catch (err) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: err instanceof Error ? err.message : 'Unable to save credential.',
      });
    }
  });

  app.delete('/api/credentials/:provider', optionalAuth, (req: AuthRequest, res) => {
    const provider = String(req.params.provider ?? '').trim().toLowerCase();
    if (!isCredentialProviderId(provider)) {
      res.status(400).json({ code: 'INVALID_PROVIDER', error: 'Unsupported provider.' });
      return;
    }
    const scopeKey = getScopeFromReq(req);
    const removed = credentialVault.removeSecret(scopeKey, provider);
    res.json({
      ok: true,
      removed,
      status: credentialVault.getStatus(scopeKey, provider),
    });
  });

  app.post('/api/credentials/:provider/test', optionalAuth, async (req: AuthRequest, res) => {
    const provider = String(req.params.provider ?? '').trim().toLowerCase();
    if (!isCredentialProviderId(provider)) {
      res.status(400).json({ code: 'INVALID_PROVIDER', error: 'Unsupported provider.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const scopeKey = getScopeFromReq(req);
    const suppliedKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    const keyToTest = suppliedKey || credentialVault.getSecret(scopeKey, provider);

    if (!keyToTest) {
      res.status(503).json({
        code: 'MISSING_API_KEY',
        error: `No ${provider} API key is configured.`,
      });
      return;
    }

    if (provider === 'openrouter') {
      const testRes = await testOpenRouterConnection(keyToTest);
      if (!suppliedKey) {
        credentialVault.recordVerification(
          scopeKey,
          'openrouter',
          testRes.ok,
          testRes.ok ? null : testRes.error.message,
        );
      }
      if (!testRes.ok) {
        res.status(testRes.error.status).json({
          code: testRes.error.code,
          error: testRes.error.message,
        });
        return;
      }
      res.json({
        ok: true,
        provider: 'openrouter',
        info: testRes.info,
        status: credentialVault.getStatus(scopeKey, 'openrouter'),
      });
      return;
    }

    const testRes = await testElevenLabsConnection(keyToTest);
    if (!suppliedKey) {
      credentialVault.recordVerification(
        scopeKey,
        'elevenlabs',
        testRes.ok,
        testRes.ok ? null : testRes.error,
      );
    }
    if (!testRes.ok) {
      res.status(testRes.status).json({
        code: testRes.code,
        error: testRes.error,
      });
      return;
    }
    res.json({
      ok: true,
      provider: 'elevenlabs',
      subscription: testRes.subscription,
      status: credentialVault.getStatus(scopeKey, 'elevenlabs'),
    });
  });

  // --- Non-secret AI Model & Voice Preferences ---
  app.get('/api/preferences', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    res.json({
      ok: true,
      preferences: getUserAiPreferences(scopeKey),
      taskCategories: TASK_CATEGORIES,
    });
  });

  app.put('/api/preferences', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Expected JSON object.' });
      return;
    }

    const skipValidation = body.skipValidation === true;
    const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
    const validationWarnings: string[] = [];

    if (!skipValidation) {
      const modelsToCheck: Array<{ field: string; id: string }> = [];
      if (typeof body.primaryModel === 'string' && body.primaryModel.trim()) {
        modelsToCheck.push({ field: 'primaryModel', id: body.primaryModel.trim() });
      }
      if (typeof body.fallbackModel === 'string' && body.fallbackModel.trim()) {
        modelsToCheck.push({ field: 'fallbackModel', id: body.fallbackModel.trim() });
      }
      for (const item of modelsToCheck) {
        const check = await validateModelAvailability(item.id, { apiKey, scopeKey });
        if (!check.ok) {
          res.status(400).json({
            code: 'INVALID_MODEL',
            field: item.field,
            error: check.warning ?? `Model "${item.id}" is not available in the OpenRouter catalog.`,
          });
          return;
        }
        if (check.warning) {
          validationWarnings.push(check.warning);
        }
      }
    }

    try {
      const updated = updateUserAiPreferences(scopeKey, {
        primaryModel: typeof body.primaryModel === 'string' ? body.primaryModel : undefined,
        fallbackModel: typeof body.fallbackModel === 'string' ? body.fallbackModel : undefined,
        allowPaidFallback:
          typeof body.allowPaidFallback === 'boolean' ? body.allowPaidFallback : undefined,
        openRouterAppName:
          typeof body.openRouterAppName === 'string' ? body.openRouterAppName : undefined,
        openRouterSiteUrl:
          typeof body.openRouterSiteUrl === 'string' ? body.openRouterSiteUrl : undefined,
        taskModels:
          body.taskModels && typeof body.taskModels === 'object'
            ? (body.taskModels as Record<string, string>)
            : undefined,
        elevenLabsVoiceId:
          typeof body.elevenLabsVoiceId === 'string' ? body.elevenLabsVoiceId : undefined,
        elevenLabsModelId:
          typeof body.elevenLabsModelId === 'string' ? body.elevenLabsModelId : undefined,
      });
      res.json({ ok: true, preferences: updated, validationWarnings });
    } catch (err) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: err instanceof Error ? err.message : 'Unable to save preferences.',
      });
    }
  });

  // --- OpenRouter Model Catalog & Usage ---
  app.get('/api/openrouter/models', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const freeOnly = req.query.free === '1' || req.query.free === 'true';
    const pricingFilter = typeof req.query.pricing === 'string' ? req.query.pricing.toLowerCase() : '';
    const needVision = req.query.vision === '1' || req.query.vision === 'true';
    const needTools = req.query.tools === '1' || req.query.tools === 'true';
    const needReasoning = req.query.reasoning === '1' || req.query.reasoning === 'true';
    const needJson = req.query.json === '1' || req.query.json === 'true';
    const needCoding = req.query.coding === '1' || req.query.coding === 'true';

    const result = await fetchOpenRouterModels(forceRefresh, { apiKey, scopeKey });
    if (!result.ok) {
      res.status(502).json({ code: 'UPSTREAM_ERROR', error: result.error });
      return;
    }

    let models = result.models;
    if (freeOnly || pricingFilter === 'free') {
      models = models.filter((m) => m.isFree);
    } else if (pricingFilter === 'paid') {
      models = models.filter((m) => !m.isFree);
    }
    if (needVision) {
      models = models.filter((m) => m.supportsVision);
    }
    if (needTools) {
      models = models.filter((m) => m.supportsTools);
    }
    if (needReasoning) {
      models = models.filter((m) => m.supportsReasoning);
    }
    if (needJson) {
      models = models.filter((m) => m.supportsStructuredOutput);
    }
    if (needCoding) {
      models = models.filter((m) =>
        /\b(code|coder|codestral|devstral|programming|swe|starcoder|deepseek|claude|gpt-4|gpt-5|gemini|qwen)\b/i.test(
          `${m.id} ${m.name} ${m.description}`,
        ),
      );
    }
    if (query) {
      models = models.filter(
        (m) =>
          m.id.toLowerCase().includes(query) ||
          m.name.toLowerCase().includes(query) ||
          m.provider.toLowerCase().includes(query) ||
          m.description.toLowerCase().includes(query),
      );
    }

    res.json({
      ok: true,
      cached: result.cached,
      accountScoped: result.accountScoped,
      total: result.models.length,
      filteredTotal: models.length,
      models: models.slice(0, 250),
    });
  });

  app.get('/api/openrouter/usage', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
    const session = getSessionUsageStats();
    if (!apiKey) {
      res.json({ ok: true, configured: false, account: null, session });
      return;
    }
    const check = await testOpenRouterConnection(apiKey);
    if (!check.ok) {
      res.json({
        ok: true,
        configured: true,
        account: null,
        error: check.error.message,
        session,
      });
      return;
    }
    res.json({
      ok: true,
      configured: true,
      account: check.info,
      session,
    });
  });

  // --- ElevenLabs Voice Library, Usage & TTS ---
  app.get('/api/voice/elevenlabs/voices', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const apiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
    const prefs = getUserAiPreferences(scopeKey);
    const result = await listElevenLabsVoices(apiKey, prefs.elevenLabsVoiceId);
    if (!result.ok) {
      res.status(result.status).json({ code: result.code, error: result.error });
      return;
    }
    res.json({
      ok: true,
      voices: result.voices,
      defaultVoiceId: result.defaultVoiceId,
    });
  });

  app.get('/api/voice/elevenlabs/usage', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const apiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
    if (!apiKey) {
      res.json({ ok: true, configured: false, subscription: null });
      return;
    }
    const result = await testElevenLabsConnection(apiKey);
    if (!result.ok) {
      res.json({ ok: true, configured: true, subscription: null, error: result.error });
      return;
    }
    res.json({ ok: true, configured: true, subscription: result.subscription });
  });

  app.post('/api/voice/tts', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body.text !== 'string') {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'text string is required.' });
      return;
    }

    const scopeKey = getScopeFromReq(req);
    const apiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
    const prefs = getUserAiPreferences(scopeKey);

    const result = await synthesizeElevenLabsSpeech({
      apiKey,
      text: body.text,
      voiceId: typeof body.voiceId === 'string' ? body.voiceId : undefined,
      defaultVoiceId: prefs.elevenLabsVoiceId,
      modelId: prefs.elevenLabsModelId,
      emotion: typeof body.emotion === 'string' ? (body.emotion as EmotionKey) : undefined,
      speed: typeof body.speed === 'number' ? body.speed : undefined,
      stability: typeof body.stability === 'number' ? body.stability : undefined,
      similarityBoost:
        typeof body.similarityBoost === 'number' ? body.similarityBoost : undefined,
      style: typeof body.style === 'number' ? body.style : undefined,
    });

    if (!result.ok) {
      res.status(result.status).json({ code: result.code, error: result.error });
      return;
    }

    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(result.audio));
  });

  // --- Authenticated Memory Settings ---
  app.get('/api/memories/settings', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const user = await getOrCreateUser(getMemoryOwner(req).uid, getMemoryOwner(req).email);
      res.json({
        autoMemoryExtraction: user.autoMemoryExtraction,
        emotionalMemoryEnabled: user.emotionalMemoryEnabled,
        retentionDaysShortTerm: user.retentionDaysShortTerm,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load memory settings.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  app.patch('/api/memories/settings', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Settings payload required.' });
      return;
    }

    const patch: {
      autoMemoryExtraction?: boolean;
      emotionalMemoryEnabled?: boolean;
      retentionDaysShortTerm?: number;
    } = {};
    if (typeof body.autoMemoryExtraction === 'boolean') {
      patch.autoMemoryExtraction = body.autoMemoryExtraction;
    }
    if (typeof body.emotionalMemoryEnabled === 'boolean') {
      patch.emotionalMemoryEnabled = body.emotionalMemoryEnabled;
    }
    if (typeof body.retentionDaysShortTerm === 'number' && Number.isFinite(body.retentionDaysShortTerm)) {
      patch.retentionDaysShortTerm = body.retentionDaysShortTerm;
    }

    if (Object.keys(patch).length === 0) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: 'At least one memory setting field is required.',
      });
      return;
    }

    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const updated = await updateUserMemoryPreferences(user.id, patch);
      res.json({
        autoMemoryExtraction: updated?.autoMemoryExtraction ?? user.autoMemoryExtraction,
        emotionalMemoryEnabled: updated?.emotionalMemoryEnabled ?? user.emotionalMemoryEnabled,
        retentionDaysShortTerm: updated?.retentionDaysShortTerm ?? user.retentionDaysShortTerm,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update memory settings.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  const handleMemoryError = (res: express.Response, error: unknown, fallback: string) => {
    const message = error instanceof Error ? error.message : fallback;
    if (message.startsWith('SECRET_BLOCKED:')) {
      res.status(400).json({ code: 'SECRET_BLOCKED', error: message.replace(/^SECRET_BLOCKED:\s*/, '') });
      return;
    }
    res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
  };

  // --- Full Memory Management Centre Snapshot ---
  app.get('/api/memory-centre', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const snapshot = await getMemoryCentreSnapshot(user.id);
      res.json(snapshot);
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to load Memory Management Centre.');
    }
  });

  app.get('/api/memories/versions', optionalAuth, async (req: AuthRequest, res) => {
    const table = typeof req.query.table === 'string' ? req.query.table.trim() : '';
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!table || !id) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'table and id are required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const versions = await getMemoryVersionsForUser(user.id, table, id);
      res.json({ versions });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to load memory versions.');
    }
  });

  app.post('/api/memories/conflicts/resolve', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const currentId = typeof body?.currentId === 'string' ? body.currentId.trim() : '';
    const conflictingId = typeof body?.conflictingId === 'string' ? body.conflictingId.trim() : '';
    const action = body?.action;
    if (
      !currentId ||
      !conflictingId ||
      (action !== 'keep_new' && action !== 'keep_existing' && action !== 'merge')
    ) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Valid conflict resolution fields required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const result = await resolvePersonalMemoryConflict(user.id, {
        currentId,
        conflictingId,
        action,
        mergedContent: typeof body?.mergedContent === 'string' ? body.mergedContent : undefined,
      });
      if (!result.ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Conflicting memories not found.' });
        return;
      }
      res.json(result);
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to resolve conflict.');
    }
  });

  app.post('/api/memories/feedback', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const memoryTable = typeof body?.memoryTable === 'string' ? body.memoryTable.trim() : '';
    const memoryId = typeof body?.memoryId === 'string' ? body.memoryId.trim() : '';
    const feedbackType = body?.feedbackType;
    if (
      !memoryTable ||
      !memoryId ||
      !['helpful', 'unhelpful', 'outdated', 'incorrect'].includes(String(feedbackType))
    ) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Invalid feedback payload.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      await recordMemoryFeedback({
        userId: user.id,
        memoryTable,
        memoryId,
        feedbackType: feedbackType as 'helpful' | 'unhelpful' | 'outdated' | 'incorrect',
        comment: typeof body?.comment === 'string' ? body.comment : undefined,
      });
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to record feedback.');
    }
  });

  app.post('/api/memories/migrate-legacy', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const result = await migrateLegacyMemoriesForUser(user.id);
      res.json(result);
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to migrate legacy memories.');
    }
  });

  app.get('/api/memories/export', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const backup = await exportUserMemoriesJson(user.id);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="jarvis-memory-backup.json"');
      res.json(backup);
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to export memories.');
    }
  });

  app.post('/api/memories/import', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const result = await importUserMemoriesJson(user.id, req.body);
      res.json(result);
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to import backup.');
    }
  });

  app.delete('/api/memories/category/:category', optionalAuth, async (req: AuthRequest, res) => {
    const category = String(req.params.category ?? '').trim();
    if (!category) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Category is required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const deletedCount = await deleteCategoryMemoriesForUser(user.id, category);
      res.json({ ok: true, deletedCount });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete category.');
    }
  });

  // --- Personal Memories CRUD ---
  app.post('/api/personal-memories', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!title || !content) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Title and content are required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const memory = await createPersonalMemory(user.id, {
        title,
        content,
        categorySlug: typeof body?.categorySlug === 'string' ? body.categorySlug : 'personal',
        memoryKind: typeof body?.memoryKind === 'string' ? (body.memoryKind as 'fact' | 'goal' | 'workflow' | 'instruction' | 'detail') : 'fact',
        isSensitive: body?.isSensitive === true,
        userApproved: true,
        importance: typeof body?.importance === 'number' ? body.importance : 0.75,
        sourceType: 'explicit',
        sourceLabel: typeof body?.sourceLabel === 'string' ? body.sourceLabel : 'Manual entry',
      });
      res.status(201).json({ memory });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to save personal memory.');
    }
  });

  app.put('/api/personal-memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    const id = String(req.params.id ?? '').trim();
    const body = req.body as Record<string, unknown> | undefined;
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const updated = await updatePersonalMemory(user.id, id, {
        title: typeof body?.title === 'string' ? body.title : undefined,
        content: typeof body?.content === 'string' ? body.content : undefined,
        categorySlug: typeof body?.categorySlug === 'string' ? body.categorySlug : undefined,
        importance: typeof body?.importance === 'number' ? body.importance : undefined,
        sourceLabel: 'Edited note',
        changeReason: 'user_edit',
        changedBy: 'user',
      });
      if (!updated) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Memory not found.' });
        return;
      }
      res.json({ memory: updated });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to update personal memory.');
    }
  });

  app.delete('/api/personal-memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deletePersonalMemory(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Memory not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete personal memory.');
    }
  });

  // --- Knowledge Memories CRUD ---
  app.post('/api/knowledge-memories', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!title || !content) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Title and content are required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const memory = await createKnowledgeMemory(user.id, {
        title,
        content,
        categorySlug: typeof body?.categorySlug === 'string' ? body.categorySlug : 'reference',
        knowledgeType: typeof body?.knowledgeType === 'string' ? (body.knowledgeType as 'note' | 'research' | 'explanation' | 'reference' | 'concept' | 'summary') : 'note',
        sourceReference: typeof body?.sourceReference === 'string' ? body.sourceReference : null,
        summary: typeof body?.summary === 'string' ? body.summary : null,
        importance: typeof body?.importance === 'number' ? body.importance : 0.75,
        sourceType: 'explicit',
        sourceLabel: 'Knowledge note',
      });
      res.status(201).json({ memory });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to save knowledge note.');
    }
  });

  app.put('/api/knowledge-memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    const id = String(req.params.id ?? '').trim();
    const body = req.body as Record<string, unknown> | undefined;
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const updated = await updateKnowledgeMemory(user.id, id, {
        title: typeof body?.title === 'string' ? body.title : undefined,
        content: typeof body?.content === 'string' ? body.content : undefined,
        summary: typeof body?.summary === 'string' ? body.summary : undefined,
        sourceReference: typeof body?.sourceReference === 'string' ? body.sourceReference : undefined,
        importance: typeof body?.importance === 'number' ? body.importance : undefined,
      });
      if (!updated) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Knowledge note not found.' });
        return;
      }
      res.json({ memory: updated });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to update knowledge note.');
    }
  });

  app.delete('/api/knowledge-memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteKnowledgeMemory(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Knowledge note not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete knowledge note.');
    }
  });

  // --- Structured User Preferences Memory CRUD ---
  app.post('/api/preferences-memory', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const label = typeof body?.label === 'string' ? body.label.trim() : '';
    const value = typeof body?.value === 'string' ? body.value.trim() : '';
    if (!label || !value) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Label and value are required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const preference = await upsertUserPreference(user.id, {
        preferenceKey: typeof body?.preferenceKey === 'string' ? body.preferenceKey : undefined,
        category: typeof body?.category === 'string' ? (body.category as 'communication' | 'learning' | 'emotional' | 'workflow' | 'general') : 'communication',
        label,
        value,
        rationale: typeof body?.rationale === 'string' ? body.rationale : null,
        importance: typeof body?.importance === 'number' ? body.importance : 0.85,
        sourceType: 'explicit',
        sourceLabel: 'User preference',
        userApproved: true,
      });
      res.status(201).json({ preference });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to save preference.');
    }
  });

  app.delete('/api/preferences-memory/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteUserPreference(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Preference not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete preference.');
    }
  });

  // --- Independent Projects & Continuity CRUD ---
  app.get('/api/projects', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const projects = await listProjectsForUser(user.id);
      res.json({ projects });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to load projects.');
    }
  });

  app.post('/api/projects', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Project name is required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const project = await createProject(user.id, {
        name,
        purpose: typeof body?.purpose === 'string' ? body.purpose : '',
        requirements: typeof body?.requirements === 'string' ? body.requirements : '',
        goals: typeof body?.goals === 'string' ? body.goals : '',
        decisions: typeof body?.decisions === 'string' ? body.decisions : '',
        problems: typeof body?.problems === 'string' ? body.problems : '',
        previousAttempts: typeof body?.previousAttempts === 'string' ? body.previousAttempts : '',
        currentProgress: typeof body?.currentProgress === 'string' ? body.currentProgress : '',
        nextSteps: typeof body?.nextSteps === 'string' ? body.nextSteps : '',
        filesResources: Array.isArray(body?.filesResources) ? (body.filesResources as string[]) : [],
      });
      res.status(201).json({ project });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to create project.');
    }
  });

  app.put('/api/projects/:id', optionalAuth, async (req: AuthRequest, res) => {
    const projectId = String(req.params.id ?? '').trim();
    const body = req.body as Record<string, unknown> | undefined;
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const project = await updateProject(user.id, projectId, {
        name: typeof body?.name === 'string' ? body.name : undefined,
        purpose: typeof body?.purpose === 'string' ? body.purpose : undefined,
        requirements: typeof body?.requirements === 'string' ? body.requirements : undefined,
        goals: typeof body?.goals === 'string' ? body.goals : undefined,
        decisions: typeof body?.decisions === 'string' ? body.decisions : undefined,
        problems: typeof body?.problems === 'string' ? body.problems : undefined,
        previousAttempts: typeof body?.previousAttempts === 'string' ? body.previousAttempts : undefined,
        currentProgress: typeof body?.currentProgress === 'string' ? body.currentProgress : undefined,
        nextSteps: typeof body?.nextSteps === 'string' ? body.nextSteps : undefined,
        status: typeof body?.status === 'string' ? (body.status as 'active' | 'paused' | 'completed' | 'archived') : undefined,
        changeReason: 'user_update',
        changedBy: 'user',
      });
      if (!project) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Project not found.' });
        return;
      }
      res.json({ project });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to update project.');
    }
  });

  app.delete('/api/projects/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteProject(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Project not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete project.');
    }
  });

  app.post('/api/projects/:id/tasks', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Task title is required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const task = await addProjectTask(user.id, String(req.params.id ?? '').trim(), {
        title,
        priority: typeof body?.priority === 'string' ? (body.priority as 'low' | 'medium' | 'high') : 'medium',
        notes: typeof body?.notes === 'string' ? body.notes : '',
      });
      if (!task) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Project not found.' });
        return;
      }
      res.status(201).json({ task });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to add task.');
    }
  });

  app.patch('/api/projects/:id/tasks/:taskId', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const task = await updateProjectTask(
        user.id,
        String(req.params.id ?? '').trim(),
        String(req.params.taskId ?? '').trim(),
        {
          title: typeof body?.title === 'string' ? body.title : undefined,
          status: typeof body?.status === 'string' ? (body.status as 'pending' | 'in_progress' | 'completed') : undefined,
          priority: typeof body?.priority === 'string' ? (body.priority as 'low' | 'medium' | 'high') : undefined,
          notes: typeof body?.notes === 'string' ? body.notes : undefined,
        },
      );
      if (!task) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Task not found.' });
        return;
      }
      res.json({ task });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to update task.');
    }
  });

  app.delete('/api/projects/:id/tasks/:taskId', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteProjectTask(
        user.id,
        String(req.params.id ?? '').trim(),
        String(req.params.taskId ?? '').trim(),
      );
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Task not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete task.');
    }
  });

  app.post('/api/projects/:id/memories', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!title || !content) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Title and content are required.' });
      return;
    }
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const memory = await addProjectMemoryNote(user.id, String(req.params.id ?? '').trim(), {
        title,
        content,
        memoryType: typeof body?.memoryType === 'string' ? (body.memoryType as 'decision' | 'requirement' | 'problem' | 'attempt' | 'progress' | 'note') : 'note',
        sourceType: 'explicit',
        sourceLabel: 'Project note',
      });
      if (!memory) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Project not found.' });
        return;
      }
      res.status(201).json({ memory });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to save project memory.');
    }
  });

  app.delete('/api/projects/:id/memories/:memId', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteProjectMemoryNote(
        user.id,
        String(req.params.id ?? '').trim(),
        String(req.params.memId ?? '').trim(),
      );
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Project memory not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete project memory.');
    }
  });

  // --- Emotional Intelligence Memory Controls ---
  app.delete('/api/emotional-memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteEmotionalContextMemory(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Emotional cue not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete emotional cue.');
    }
  });

  app.delete('/api/emotional-memories', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const deletedCount = await clearEmotionalMemoriesForUser(user.id);
      res.json({ ok: true, deletedCount });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to clear emotional memory.');
    }
  });

  app.patch('/api/emotional-patterns/:id', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const pattern = await updateEmotionalPattern(user.id, String(req.params.id ?? '').trim(), {
        userApproved: typeof body?.userApproved === 'boolean' ? body.userApproved : undefined,
        dismissed: typeof body?.dismissed === 'boolean' ? body.dismissed : undefined,
        preferredResponseStyle:
          typeof body?.preferredResponseStyle === 'string'
            ? body.preferredResponseStyle
            : undefined,
      });
      if (!pattern) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Interaction pattern not found.' });
        return;
      }
      res.json({ pattern });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to update interaction pattern.');
    }
  });

  app.delete('/api/emotional-patterns/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteEmotionalPattern(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Interaction pattern not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete interaction pattern.');
    }
  });

  app.delete('/api/conversations/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const ok = await deleteConversationForUser(user.id, String(req.params.id ?? '').trim());
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Conversation not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      handleMemoryError(res, error, 'Failed to delete conversation.');
    }
  });

  // --- Authenticated Memory CRUD ---
  app.get('/api/memories', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const rawCategory =
        typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
      const category =
        rawCategory && ALLOWED_MEMORY_CATEGORIES.includes(rawCategory as MemoryCategory)
          ? (rawCategory as MemoryCategory)
          : undefined;
      const query = typeof req.query.q === 'string' ? req.query.q : '';

      const rows = await listMemoriesForUser(user.id, { category, query });
      res.json({
        memories: rows.map(stripInternalMemoryFields),
        autoMemoryExtraction: user.autoMemoryExtraction,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load memories.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  app.post('/api/memories', optionalAuth, async (req: AuthRequest, res) => {
    const validated = validateMemoryInput(req.body, { defaultSourceLabel: 'Manual entry' });
    if (!validated.ok) {
      res.status(400).json({ code: validated.code, error: validated.error });
      return;
    }
    if (validated.requiresSensitiveConfirmation) {
      res.status(409).json({
        code: 'SENSITIVE_CONFIRMATION_REQUIRED',
        error:
          'This note appears to contain sensitive personal details. Please confirm before saving it to long-term memory.',
      });
      return;
    }

    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const created = await createMemoryForUser(user.id, validated.value);
      res.status(201).json({ memory: stripInternalMemoryFields(created) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to save memory.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  app.put('/api/memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    const memoryId = String(req.params.id ?? '').trim();
    if (!memoryId) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Memory ID is required.' });
      return;
    }

    const validated = validateMemoryInput(req.body, { defaultSourceLabel: 'Edited note' });
    if (!validated.ok) {
      res.status(400).json({ code: validated.code, error: validated.error });
      return;
    }
    if (validated.requiresSensitiveConfirmation) {
      res.status(409).json({
        code: 'SENSITIVE_CONFIRMATION_REQUIRED',
        error:
          'This update appears to contain sensitive personal details. Please confirm before saving it.',
      });
      return;
    }

    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const updated = await updateMemoryForUser(user.id, memoryId, validated.value);
      if (!updated) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Memory not found.' });
        return;
      }
      res.json({ memory: stripInternalMemoryFields(updated) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update memory.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  app.delete('/api/memories/:id', optionalAuth, async (req: AuthRequest, res) => {
    const memoryId = String(req.params.id ?? '').trim();
    if (!memoryId) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Memory ID is required.' });
      return;
    }

    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const removed = await deleteMemoryForUser(user.id, memoryId);
      if (!removed) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Memory not found.' });
        return;
      }
      res.json({ ok: true, id: memoryId });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to delete memory.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  app.delete('/api/memories', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || body.confirmClear !== true) {
      res.status(400).json({
        code: 'CONFIRMATION_REQUIRED',
        error: 'Explicit confirmation is required to clear all memories.',
      });
      return;
    }

    try {
      const owner = getMemoryOwner(req);
      const user = await getOrCreateUser(owner.uid, owner.email);
      const clearedLegacy = await clearMemoriesForUser(user.id);
      const clearedAll = await clearAllMemoryTablesForUser(user.id);
      res.json({ ok: true, clearedCount: clearedLegacy + clearedAll });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to clear memories.';
      res.status(500).json({ code: 'MEMORY_DB_ERROR', error: message });
    }
  });

  const TASK_PERSISTENCE_NOTE =
    'Runs inside the active JARVIS server session only; tasks do not continue after server shutdown.';

  const ALLOWED_TASK_KINDS = new Set<AutonomousTaskKind>([
    'research',
    'planning',
    'analysis',
    'document',
    'project_review',
    'quality_check',
    'reminder',
  ]);

  const ALLOWED_SECTIONS = new Set<NavSection>([
    'home',
    'vision',
    'conversations',
    'memory',
    'agents',
    'intelligence',
    'activity',
    'settings',
  ]);

  const ALLOWED_MIC_PRIVACY = new Set<MicPrivacyState>([
    'wake-standby',
    'conversation-active',
    'disabled',
    'permission-denied',
    'unavailable',
  ]);

  const ALLOWED_SPHERE_STATES = new Set<SphereState>([
    'idle',
    'listening',
    'thinking',
    'speaking',
    'sleeping',
    'interrupted',
    'error',
  ]);

  function sanitizeClientState(raw: unknown): Partial<ClientSituationalState> | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const obj = raw as Record<string, unknown>;
    const out: Partial<ClientSituationalState> = {};
    if (typeof obj.online === 'boolean') out.online = obj.online;
    if (typeof obj.activeSection === 'string' && ALLOWED_SECTIONS.has(obj.activeSection as NavSection)) {
      out.activeSection = obj.activeSection as NavSection;
    }
    if (typeof obj.activeThreadTitle === 'string') {
      out.activeThreadTitle = obj.activeThreadTitle.slice(0, 120);
    }
    if (typeof obj.micPrivacyState === 'string' && ALLOWED_MIC_PRIVACY.has(obj.micPrivacyState as MicPrivacyState)) {
      out.micPrivacyState = obj.micPrivacyState as MicPrivacyState;
    }
    if (typeof obj.micActive === 'boolean') out.micActive = obj.micActive;
    if (typeof obj.wakeStandbyActive === 'boolean') out.wakeStandbyActive = obj.wakeStandbyActive;
    if (typeof obj.masterMicEnabled === 'boolean') out.masterMicEnabled = obj.masterMicEnabled;
    if (typeof obj.sphereState === 'string' && ALLOWED_SPHERE_STATES.has(obj.sphereState as SphereState)) {
      out.sphereState = obj.sphereState as SphereState;
    }
    if (typeof obj.emotion === 'string' && obj.emotion.length > 0 && obj.emotion.length <= 32) {
      out.emotion = obj.emotion as EmotionKey;
    }
    return out;
  }

  // --- Central JARVIS Orchestrator Chat (JSON) ---
  app.post('/api/chat', optionalAuth, async (req: AuthRequest, res) => {
    const validated = validateChatRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: validated.error });
      return;
    }

    const bodyObj = req.body as Record<string, unknown>;
    const rawConvId =
      typeof bodyObj?.conversationId === 'string'
        ? String(bodyObj.conversationId).trim()
        : null;
    const rawLang =
      typeof bodyObj?.language === 'string'
        ? String(bodyObj.language).trim()
        : undefined;
    const clientState = sanitizeClientState(bodyObj?.clientState);

    const result = await orchestrateJarvisTurn({
      scopeKey: getScopeFromReq(req),
      user: req.user ? { uid: req.user.uid, email: req.user.email } : null,
      conversationId: rawConvId,
      prompt: validated.value.prompt,
      history: validated.value.history,
      currentEmotion: validated.value.currentEmotion,
      viaVoice: validated.value.viaVoice,
      language: rawLang,
      clientState,
      stream: false,
    });

    if (!result.ok) {
      res.status(result.status).json({ code: result.code, error: result.error });
      return;
    }

    res.json({
      text: result.text,
      conversationId: result.conversationId,
      suggestedEmotion: result.suggestedEmotion,
      emotionAnalysis: result.emotionAnalysis,
      source: result.source,
      model: result.model,
      task: result.task,
      agent: result.agent,
      usedFallback: result.usedFallback,
      usage: result.usage,
      memoriesUsed: result.memoriesUsed,
      memoriesSaved: result.memoriesSaved,
      pendingSensitiveMemories: result.pendingSensitiveMemories,
      projectResumed: result.projectResumed ?? null,
      conflictsDetected: result.conflictsDetected ?? 0,
      memoryStatus: result.memoryStatus,
      collaboration: result.collaboration,
      goalPlan: result.goalPlan,
      qualityReview: result.qualityReview,
      transparency: result.transparency,
      multiBrain: result.multiBrain,
    });
  });

  // --- Central JARVIS Orchestrator Chat (Real SSE Streaming) ---
  app.post('/api/chat/stream', optionalAuth, async (req: AuthRequest, res) => {
    const validated = validateChatRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: validated.error });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const bodyObj = req.body as Record<string, unknown>;
    const rawConvId =
      typeof bodyObj?.conversationId === 'string'
        ? String(bodyObj.conversationId).trim()
        : null;
    const rawLang =
      typeof bodyObj?.language === 'string'
        ? String(bodyObj.language).trim()
        : undefined;
    const clientState = sanitizeClientState(bodyObj?.clientState);

    const result = await orchestrateJarvisTurn({
      scopeKey: getScopeFromReq(req),
      user: req.user ? { uid: req.user.uid, email: req.user.email } : null,
      conversationId: rawConvId,
      prompt: validated.value.prompt,
      history: validated.value.history,
      currentEmotion: validated.value.currentEmotion,
      viaVoice: validated.value.viaVoice,
      language: rawLang,
      clientState,
      stream: true,
      signal: abortController.signal,
      onMeta: (meta) => writeEvent('meta', meta),
      onFirstToken: (ttftMs, model) => writeEvent('first_token', { ttftMs, model }),
      onDelta: (delta) => writeEvent('delta', { delta }),
    });

    if (!result.ok) {
      writeEvent('error', { code: result.code, error: result.error, status: result.status });
      res.end();
      return;
    }

    writeEvent('done', {
      text: result.text,
      conversationId: result.conversationId,
      suggestedEmotion: result.suggestedEmotion,
      emotionAnalysis: result.emotionAnalysis,
      source: result.source,
      model: result.model,
      task: result.task,
      agent: result.agent,
      usedFallback: result.usedFallback,
      usage: result.usage,
      memoriesUsed: result.memoriesUsed,
      memoriesSaved: result.memoriesSaved,
      pendingSensitiveMemories: result.pendingSensitiveMemories,
      projectResumed: result.projectResumed ?? null,
      conflictsDetected: result.conflictsDetected ?? 0,
      memoryStatus: result.memoryStatus,
      collaboration: result.collaboration,
      goalPlan: result.goalPlan,
      qualityReview: result.qualityReview,
      transparency: result.transparency,
      multiBrain: result.multiBrain,
    });
    res.end();
  });

  // --- Autonomous Intelligence Status & Session Background Tasks ---
  app.post('/api/intelligence/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const clientState = sanitizeClientState(bodyObj.clientState);
    const prefs = getUserAiPreferences(scopeKey);
    const openRouterConfigured = Boolean(credentialVault.getSecret(scopeKey, 'openrouter'));
    const elevenLabsConfigured = Boolean(credentialVault.getSecret(scopeKey, 'elevenlabs'));
    const tasks = listTasksForScope(scopeKey);

    const snapshot = buildSelfAwarenessSnapshot({
      openRouterConfigured,
      connectedModel: prefs.primaryModel || 'openrouter/free',
      fallbackModel: prefs.fallbackModel || null,
      elevenLabsConfigured,
      clientState,
      tasks,
    });

    const insights = generateProactiveInsights({ snapshot, tasks });
    const improvements = analyzePerformanceForImprovements({ tasks, snapshot });

    res.json({
      ok: true,
      snapshot,
      insights,
      improvements,
      taskPersistenceNote: TASK_PERSISTENCE_NOTE,
    });
  });

  app.get('/api/tasks', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const tasks = listTasksForScope(scopeKey);
    res.json({
      ok: true,
      tasks,
      persistenceNote: TASK_PERSISTENCE_NOTE,
    });
  });

  app.post('/api/tasks', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title = typeof bodyObj.title === 'string' ? bodyObj.title.trim() : '';
    const prompt = typeof bodyObj.prompt === 'string' ? bodyObj.prompt.trim() : '';
    const kindRaw = typeof bodyObj.kind === 'string' ? bodyObj.kind.trim() : 'research';
    const delaySeconds =
      typeof bodyObj.delaySeconds === 'number' && Number.isFinite(bodyObj.delaySeconds)
        ? Math.floor(bodyObj.delaySeconds)
        : undefined;

    if (!title && !prompt) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Provide a task title or prompt.' });
      return;
    }

    if (!ALLOWED_TASK_KINDS.has(kindRaw as AutonomousTaskKind)) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Unsupported task kind.' });
      return;
    }

    const task = createAutonomousTask({
      scopeKey,
      title: title || prompt.slice(0, 80),
      prompt: prompt || title,
      kind: kindRaw as AutonomousTaskKind,
      delaySeconds,
    });

    res.status(201).json({ ok: true, task });
  });

  app.post('/api/tasks/:id/approve', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const result = approveAutonomousTask(scopeKey, taskId);
    if (!result.ok) {
      res.status(result.status).json({ code: 'TASK_ERROR', error: result.error });
      return;
    }
    res.json({ ok: true, task: result.task });
  });

  app.post('/api/tasks/:id/cancel', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const result = cancelAutonomousTask(scopeKey, taskId);
    if (!result.ok) {
      res.status(result.status).json({ code: 'TASK_ERROR', error: result.error });
      return;
    }
    res.json({ ok: true, task: result.task });
  });

  app.delete('/api/tasks/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const removed = deleteAutonomousTask(scopeKey, taskId);
    if (!removed) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'Task not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Database Architecture: Local SQLite + Neon PostgreSQL + Sync + Backup ---
  const DB_MIGRATION_NOTE =
    'Every JARVIS installation connects to its own personal Neon PostgreSQL database. Local SQLite works offline with no account or cloud database required.';

  async function resolveDatabaseDataScope(req: AuthRequest): Promise<string> {
    const owner = getMemoryOwner(req);
    const localUser = await getOrCreateUser(owner.uid, owner.email);
    return `uid_${localUser.id}`;
  }

  app.get('/api/database/status', optionalAuth, async (req: AuthRequest, res) => {
    const credScope = getScopeFromReq(req);
    const dataScope = await resolveDatabaseDataScope(req);
    const vaultStatus = credentialVault.getStatus(credScope, 'neon');
    const savedNeonUrl =
      vaultStatus.source === 'vault' ? credentialVault.getSecret(credScope, 'neon') : null;

    if (savedNeonUrl) {
      try {
        reconfigureNeonPool(savedNeonUrl);
      } catch {
        // Leave pool offline if URL is malformed
      }
    }

    const local = getLocalSqliteStatus(dataScope);
    const neon = await checkNeonHealth();

    res.json({
      ok: true,
      local,
      neon,
      neonMaskedUrl:
        vaultStatus.source === 'vault'
          ? vaultStatus.maskedKey
          : neon.configured && neon.host
            ? `postgresql://••••@${neon.host}/${neon.database ?? 'neondb'}`
            : null,
      autoSyncEnabled: isAutoSyncEnabled(dataScope),
      migrationNote: DB_MIGRATION_NOTE,
    });
  });

  app.put('/api/database/neon', optionalAuth, async (req: AuthRequest, res) => {
    const credScope = getScopeFromReq(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawUrl = typeof bodyObj.connectionUrl === 'string' ? bodyObj.connectionUrl.trim() : '';

    const validated = validateNeonConnectionUrl(rawUrl);
    if (!validated.ok) {
      res.status(400).json({ code: 'INVALID_CONNECTION_URL', error: validated.error });
      return;
    }

    try {
      const status = credentialVault.setSecret(credScope, 'neon', validated.url);
      reconfigureNeonPool(validated.url);

      const tempPool = createEphemeralNeonPool(validated.url);
      let neonHealth = await checkNeonHealth(validated.url, { source: 'vault' });
      if (neonHealth.connected) {
        try {
          const mig = await runNeonMigrations(tempPool);
          neonHealth = {
            ...neonHealth,
            schemaVersion: mig.version,
            migrationUpToDate: mig.missingTables.length === 0,
            tablesPresent: mig.presentTables,
            tablesMissing: mig.missingTables,
          };
          credentialVault.recordVerification(credScope, 'neon', true, null);
        } catch (err) {
          const errMsg = sanitizeDatabaseError(err);
          neonHealth = { ...neonHealth, error: errMsg };
          credentialVault.recordVerification(credScope, 'neon', false, errMsg);
        }
      } else {
        credentialVault.recordVerification(credScope, 'neon', false, neonHealth.error);
      }
      await tempPool.end().catch(() => undefined);

      res.json({
        ok: true,
        neon: neonHealth,
        neonMaskedUrl: status.maskedKey,
      });
    } catch (err) {
      res.status(500).json({
        code: 'NEON_CONFIG_ERROR',
        error: sanitizeDatabaseError(err),
      });
    }
  });

  app.post('/api/database/neon/test', optionalAuth, async (req: AuthRequest, res) => {
    const credScope = getScopeFromReq(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const draftUrl = typeof bodyObj.connectionUrl === 'string' ? bodyObj.connectionUrl.trim() : '';

    if (draftUrl) {
      const validated = validateNeonConnectionUrl(draftUrl);
      if (!validated.ok) {
        res.status(400).json({ code: 'INVALID_CONNECTION_URL', error: validated.error });
        return;
      }
      const health = await checkNeonHealth(validated.url, { source: 'vault' });
      res.json({ ok: health.connected, neon: health });
      return;
    }

    const vaultStatus = credentialVault.getStatus(credScope, 'neon');
    const savedUrl = vaultStatus.source === 'vault' ? credentialVault.getSecret(credScope, 'neon') : null;
    const health = await checkNeonHealth(savedUrl ?? undefined);
    if (savedUrl) {
      credentialVault.recordVerification(credScope, 'neon', health.connected, health.error);
    }
    res.json({ ok: health.connected, neon: health });
  });

  app.post('/api/database/neon/migrate', optionalAuth, async (req: AuthRequest, res) => {
    const credScope = getScopeFromReq(req);
    const vaultStatus = credentialVault.getStatus(credScope, 'neon');
    const savedUrl = vaultStatus.source === 'vault' ? credentialVault.getSecret(credScope, 'neon') : null;
    if (savedUrl) {
      try {
        reconfigureNeonPool(savedUrl);
      } catch (err) {
        res.status(400).json({
          code: 'INVALID_CONNECTION_URL',
          error: sanitizeDatabaseError(err),
        });
        return;
      }
    }
    const pool = createPool();
    if (!pool) {
      res.status(400).json({
        code: 'NEON_NOT_CONNECTED',
        error: 'Connect a Neon PostgreSQL database before running migrations.',
      });
      return;
    }
    try {
      const mig = await runNeonMigrations(pool);
      const health = await checkNeonHealth();
      res.json({
        ok: true,
        applied: mig.applied,
        appliedVersions: mig.appliedVersions,
        version: mig.version,
        tablesPresent: mig.presentTables,
        tablesMissing: mig.missingTables,
        neon: health,
      });
    } catch (err) {
      res.status(500).json({
        code: 'MIGRATION_ERROR',
        error: sanitizeDatabaseError(err),
      });
    }
  });

  app.delete('/api/database/neon', optionalAuth, async (req: AuthRequest, res) => {
    const credScope = getScopeFromReq(req);
    const dataScope = await resolveDatabaseDataScope(req);
    credentialVault.removeSecret(credScope, 'neon');
    setAutoSyncEnabled(dataScope, false);
    reconfigureNeonPool(null);
    res.json({ ok: true });
  });

  app.post('/api/database/sync', optionalAuth, async (req: AuthRequest, res) => {
    const credScope = getScopeFromReq(req);
    const dataScope = await resolveDatabaseDataScope(req);
    const vaultStatus = credentialVault.getStatus(credScope, 'neon');
    const savedUrl = vaultStatus.source === 'vault' ? credentialVault.getSecret(credScope, 'neon') : null;
    if (savedUrl) {
      try {
        reconfigureNeonPool(savedUrl);
      } catch (err) {
        res.status(400).json({
          code: 'INVALID_CONNECTION_URL',
          error: sanitizeDatabaseError(err),
        });
        return;
      }
    }
    const result = await syncScopeWithActiveNeon(dataScope);
    res.json({ ok: result.ok, result });
  });

  app.put('/api/database/auto-sync', optionalAuth, async (req: AuthRequest, res) => {
    const dataScope = await resolveDatabaseDataScope(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const enabled = Boolean(bodyObj.enabled);
    const active = setAutoSyncEnabled(dataScope, enabled);
    res.json({ ok: true, autoSyncEnabled: active });
  });

  app.get('/api/database/backup', optionalAuth, async (req: AuthRequest, res) => {
    const dataScope = await resolveDatabaseDataScope(req);
    const bundle = exportLocalBackup(dataScope);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="jarvis-local-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    res.send(JSON.stringify(bundle, null, 2));
  });

  app.post('/api/database/restore', optionalAuth, async (req: AuthRequest, res) => {
    const dataScope = await resolveDatabaseDataScope(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    try {
      const outcome = restoreLocalBackup(dataScope, bodyObj.bundle);
      res.json({ ok: true, ...outcome });
    } catch (err) {
      res.status(400).json({
        code: 'INVALID_BACKUP',
        error: err instanceof Error ? err.message : 'Unable to restore backup file.',
      });
    }
  });

  // --- Multimodal OpenRouter Vision Analysis (route-scoped body limit, strict validation) ---
  const VISION_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
  const MAX_VISION_IMAGE_BYTES = 4_000_000;

  app.post(
    '/api/vision/analyze',
    express.json({ limit: '6mb' }),
    optionalAuth,
    async (req: AuthRequest, res) => {
      const scopeKey = getScopeFromReq(req);
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1200) : '';
      const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
      const localContext =
        typeof body.localContext === 'string' ? body.localContext.trim().slice(0, 2000) : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim() ? body.model.trim().slice(0, 140) : null;

      if (!prompt) {
        res.status(400).json({ code: 'INVALID_REQUEST', error: 'A visual question or prompt is required.' });
        return;
      }

      const match = VISION_IMAGE_DATA_URL_RE.exec(imageDataUrl);
      if (!match) {
        res.status(400).json({
          code: 'INVALID_IMAGE',
          error: 'Image must be a valid base64-encoded JPEG, PNG, or WebP data URL.',
        });
        return;
      }

      const base64Part = match[2];
      const approxBytes = Math.floor((base64Part.length * 3) / 4);
      if (approxBytes === 0 || approxBytes > MAX_VISION_IMAGE_BYTES) {
        res.status(413).json({
          code: 'IMAGE_TOO_LARGE',
          error: 'Snapshot exceeds the 4 MB maximum size limit. Try Eco or Balanced quality.',
        });
        return;
      }

      const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
      const prefs = getUserAiPreferences(scopeKey);
      const modelToUse = requestedModel || prefs.primaryModel;

      // Verify vision capability before calling OpenRouter; never silently downgrade to text-only
      let modelInfo = getCachedModelInfo(modelToUse, scopeKey);
      if (!modelInfo) {
        await fetchOpenRouterModels(false, { apiKey, scopeKey }).catch(() => null);
        modelInfo = getCachedModelInfo(modelToUse, scopeKey);
      }

      if (modelInfo && !modelInfo.supportsVision) {
        res.status(400).json({
          code: 'MODEL_NO_VISION',
          error: `Selected model "${modelToUse}" does not support image input. Choose a vision-capable model in Settings → AI Connections (filter by Vision).`,
        });
        return;
      }

      if (!apiKey) {
        res.status(503).json({
          code: 'MISSING_API_KEY',
          error:
            'No OpenRouter API key is configured. Open Settings → AI Connections (or the Setup Wizard) to add your own key.',
        });
        return;
      }

      const result = await createOpenRouterVisionCompletion({
        apiKey,
        model: modelToUse,
        prompt,
        imageDataUrl,
        localContext,
        appName: prefs.openRouterAppName,
        siteUrl: prefs.openRouterSiteUrl,
      });

      if (!result.ok) {
        const status = result.error.status >= 400 && result.error.status < 600 ? result.error.status : 502;
        res.status(status).json({
          code: result.error.code,
          error: result.error.message,
        });
        return;
      }

      res.json({
        ok: true,
        text: result.text,
        model: result.model,
        usedFallback: result.usedFallback,
        usage: result.usage,
        timestampIso: new Date().toISOString(),
      });
    },
  );

  // --- JARVIS 2.0 Multi-Brain Intelligence System ---
  const VALID_BRAIN_ID_SET = new Set<BrainId>(BRAIN_LIST.map((b) => b.id));

  app.get('/api/multi-brain/overview', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const prefs = getUserAiPreferences(scopeKey);
    const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
    const openRouterConfigured = Boolean(apiKey);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    const catalogRes = await fetchOpenRouterModels(forceRefresh, { apiKey, scopeKey }).catch(() => null);
    const models = catalogRes && catalogRes.ok ? catalogRes.models : [];
    const freeCount = models.filter((m) => m.isFree).length;
    const visionCount = models.filter((m) => m.supportsVision).length;
    const reasoningCount = models.filter((m) => m.supportsReasoning).length;
    const providers = Array.from(new Set(models.map((m) => m.provider))).sort();

    const osBridge = getOsBridgeStatus({ gmailConnected: false });
    const tools = getUnifiedToolRegistry({
      openRouterConfigured,
      visionModelAvailable: visionCount > 0,
      webSearchConfigured: false,
      windowsBridgeConnected: osBridge.windowsCompanion.connected,
      browserAutomationConnected: osBridge.playwrightBrowser.connected,
      gmailConnected: osBridge.gmailOAuth.connected,
      whatsappConnected: osBridge.whatsappBusiness.connected,
    });

    res.json({
      ok: true,
      openRouterConfigured,
      brains: BRAIN_LIST,
      tools,
      preferences: prefs.multiBrain,
      defaultModel: prefs.primaryModel,
      fallbackModel: prefs.fallbackModel,
      aiSystem: getAiSystemRegistry(scopeKey),
      osBridge,
      catalogSummary: {
        total: models.length,
        freeCount,
        paidCount: Math.max(0, models.length - freeCount),
        visionCount,
        reasoningCount,
        providers: providers.slice(0, 40),
        cached: catalogRes?.ok ? catalogRes.cached : false,
        error: catalogRes && !catalogRes.ok ? catalogRes.error : null,
      },
      models: models.slice(0, 250),
      switchHistory: getSwitchHistory(30),
      recentTraces: getRecentTraces(15),
      activeTasks: getActiveOrchestrationTasks(),
      reliability: getModelReliabilitySnapshot(),
    });
  });

  // --- Autonomous AI System Registry & One-Click Reconfiguration ---
  app.get('/api/ai-system/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const registry = getAiSystemRegistry(scopeKey);
    const osBridge = getOsBridgeStatus({ gmailConnected: false });
    res.json({
      ok: true,
      registry,
      osBridge,
      switchHistory: getSwitchHistory(25),
      reliability: getModelReliabilitySnapshot(),
      activeTasks: getActiveOrchestrationTasks(),
    });
  });

  app.post('/api/ai-system/reconfigure', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const runProbe = body.runProbe !== false;
    const freeOnly = typeof body.freeOnly === 'boolean' ? body.freeOnly : true;
    try {
      const registry = await reconfigureAiSystem(scopeKey, {
        runProbe,
        forceCatalogRefresh: true,
        freeOnly,
      });
      res.json({
        ok: true,
        registry,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        code: 'RECONFIGURE_FAILED',
        error: err instanceof Error ? err.message : 'Failed to reconfigure AI system.',
      });
    }
  });

  app.post('/api/ai-system/health-check', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    try {
      const registry = await runModelHealthCheck(scopeKey);
      res.json({ ok: true, registry });
    } catch (err) {
      res.status(502).json({
        ok: false,
        code: 'HEALTH_CHECK_FAILED',
        error: err instanceof Error ? err.message : 'Health check failed.',
      });
    }
  });

  // --- Honest Windows Desktop / Playwright / Gmail / WhatsApp Bridge Status ---
  app.get('/api/os/status', optionalAuth, (req: AuthRequest, res) => {
    const gmailHeader = req.query.gmailConnected === '1' || req.query.gmailConnected === 'true';
    const status = getOsBridgeStatus({ gmailConnected: gmailHeader });
    res.json({ ok: true, status });
  });

  app.post('/api/os/action', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
    if (!body || typeof body.action !== 'string' || typeof body.target !== 'string') {
      res.status(400).json({
        ok: false,
        executed: false,
        requiresConfirmation: false,
        code: 'INVALID_ACTION',
        message: 'Expected JSON body with "action" and "target" strings.',
      });
      return;
    }
    const status = getOsBridgeStatus({ gmailConnected: body.gmailConnected === true });
    const outcome = evaluateOsActionRequest(
      {
        action: body.action as OsActionKind,
        target: body.target,
        params:
          body.params && typeof body.params === 'object'
            ? (body.params as Record<string, unknown>)
            : undefined,
        confirmed: body.confirmed === true,
      },
      status,
    );
    res.status(outcome.code === 'INVALID_ACTION' ? 400 : outcome.code === 'CONFIRMATION_REQUIRED' ? 409 : 501).json(outcome);
  });

  app.post('/api/multi-brain/preferences', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
    if (!body) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Expected JSON object.' });
      return;
    }

    try {
      const updated = updateUserAiPreferences(scopeKey, {
        multiBrain: body,
      });
      res.json({
        ok: true,
        preferences: updated.multiBrain,
        allowPaidFallback: updated.allowPaidFallback,
      });
    } catch (err) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: err instanceof Error ? err.message : 'Failed to save multi-brain preferences.',
      });
    }
  });

  app.post('/api/multi-brain/route-preview', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1200) : '';
    if (!prompt) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Prompt is required.' });
      return;
    }

    const hasImage = body.hasImage === true;
    const explicitBrain =
      typeof body.explicitBrain === 'string' && VALID_BRAIN_ID_SET.has(body.explicitBrain as BrainId)
        ? (body.explicitBrain as BrainId)
        : undefined;
    const viaVoice = body.viaVoice === true;

    const prefs = getUserAiPreferences(scopeKey);
    const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
    const catalogRes = await fetchOpenRouterModels(false, { apiKey, scopeKey }).catch(() => null);
    const catalog = catalogRes && catalogRes.ok ? catalogRes.models : [];

    const decision = resolveDynamicRoute({
      prompt,
      catalog,
      prefs: prefs.multiBrain,
      primaryModelFallback: prefs.primaryModel,
      explicitFallbackModel: prefs.fallbackModel,
      hasImage,
      explicitBrain,
      viaVoice,
    });

    res.json({
      ok: true,
      decision: {
        ...decision,
        primaryBrainName: getBrainDefinition(decision.primaryBrain).name,
        collaboratingBrainNames: decision.collaboratingBrains.map((id) => getBrainDefinition(id).name),
      },
      catalogCount: catalog.length,
    });
  });

  app.post('/api/multi-brain/collaborate', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 2400) : '';
    if (!prompt) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'Prompt is required.' });
      return;
    }

    const compareTwoModels = body.compareTwoModels === true;
    const explicitBrain =
      typeof body.explicitBrain === 'string' && VALID_BRAIN_ID_SET.has(body.explicitBrain as BrainId)
        ? (body.explicitBrain as BrainId)
        : undefined;
    const sharedContext =
      typeof body.sharedContext === 'string' ? body.sharedContext.trim().slice(0, 1600) : undefined;
    const requestId =
      typeof body.requestId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(body.requestId)
        ? body.requestId
        : undefined;

    const prefs = getUserAiPreferences(scopeKey);
    const apiKey = credentialVault.getSecret(scopeKey, 'openrouter');
    const catalogRes = await fetchOpenRouterModels(false, { apiKey, scopeKey }).catch(() => null);
    const catalog = catalogRes && catalogRes.ok ? catalogRes.models : [];

    const outcome = await executeMultiBrainTask({
      requestId,
      prompt,
      apiKey,
      catalog,
      prefs: prefs.multiBrain,
      primaryModelFallback: prefs.primaryModel,
      explicitFallbackModel: prefs.fallbackModel,
      sharedContext,
      compareTwoModels,
      explicitBrain,
      appName: prefs.openRouterAppName,
      siteUrl: prefs.openRouterSiteUrl,
    });

    if (!outcome.ok) {
      res.status(outcome.code === 'MISSING_API_KEY' ? 503 : outcome.code === 'CANCELLED' ? 499 : 400).json(outcome);
      return;
    }
    res.json(outcome);
  });

  app.post('/api/multi-brain/cancel', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const requestId =
      typeof body.requestId === 'string' && body.requestId.trim()
        ? body.requestId.trim()
        : undefined;
    const cancelledCount = cancelOrchestrationTask(requestId);
    res.json({ ok: true, cancelledCount });
  });

  app.post('/api/multi-brain/voice-command', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 600) : '';
    if (!text) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'text is required.' });
      return;
    }

    const result = interpretVoiceControlCommand(text);
    let updatedPreferences = undefined;
    let reply = result.reply;

    if (result.matched && result.settingsPatch && !result.requiresConfirmation) {
      const updated = updateUserAiPreferences(scopeKey, { multiBrain: result.settingsPatch });
      updatedPreferences = updated.multiBrain;
    } else if (result.matched && result.category === 'task_cancellation') {
      const count = cancelOrchestrationTask();
      reply =
        count > 0
          ? `Cancelled ${count} active task${count === 1 ? '' : 's'}.`
          : 'No active background orchestration tasks are running.';
    } else if (result.matched && result.category === 'model_info') {
      const prefs = getUserAiPreferences(scopeKey);
      reply = `Current default model: ${prefs.primaryModel}. Mode: ${prefs.multiBrain.autoRouting ? 'automatic' : 'manual'}, priority: ${prefs.multiBrain.routingPriority}${prefs.multiBrain.freeOnly ? ' (free models only)' : ''}, paid fallback: ${prefs.multiBrain.allowPaidFallback ? 'enabled' : 'disabled'}.`;
    } else if (result.matched && result.category === 'system_status') {
      const liveCount = BRAIN_LIST.filter((b) => b.status === 'live').length;
      const partialCount = BRAIN_LIST.filter((b) => b.status === 'partial').length;
      const reqCount = BRAIN_LIST.filter((b) => b.status === 'requires-config').length;
      const activeCount = getActiveOrchestrationTasks().length;
      const hasKey = Boolean(credentialVault.getSecret(scopeKey, 'openrouter'));
      reply = `Multi-Brain Core is ${hasKey ? 'connected to OpenRouter' : 'waiting for an OpenRouter API key'}. ${liveCount} brains live, ${partialCount} partial, ${reqCount} requiring external services or a native desktop host. Active tasks: ${activeCount}.`;
    }

    res.json({
      ok: true,
      result: {
        ...result,
        reply,
      },
      preferences: updatedPreferences,
    });
  });

  // Structured JSON for malformed JSON bodies
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (
        req.path.startsWith('/api/') &&
        err &&
        typeof err === 'object' &&
        ((err as { type?: string }).type === 'entity.too.large' ||
          (err as { status?: number }).status === 413)
      ) {
        res.status(413).json({
          code: 'IMAGE_TOO_LARGE',
          error: 'Request payload exceeds the allowed size limit.',
        });
        return;
      }
      if (req.path.startsWith('/api/') && err instanceof SyntaxError) {
        res.status(400).json({
          code: 'INVALID_REQUEST',
          error: 'Malformed JSON request body.',
        });
        return;
      }
      next(err);
    },
  );

  // Unknown API routes return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', error: 'API route not found.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  startBackgroundHealthMonitor(() => ['local_workspace']);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JARVIS server listening on http://localhost:${PORT} (OpenRouter-powered)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
