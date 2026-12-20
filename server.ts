import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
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
  discoverFreeOpenRouterModels,
  getBrainById,
  getBrainUsageDashboard,
  loadBrainRegistry,
  recordBrainExecution,
  setPaidEscalationPolicy,
  updateBrainOverride,
} from './src/services/multiBrain/brains22.ts';
import { evaluateDeterministicMath } from './src/services/multiBrain/mathTool.ts';
import { routeMessage } from './src/services/multiBrain/taskRouter.ts';
import {
  appendP3Message,
  createP3Memory,
  exportP3UserData,
  getP3Counts,
  getP3PrivateMode,
  listP3AuditLog,
  listP3Devices,
  listP3Memories,
  listP3SyncLog,
  setP3PrivateMode,
  tombstoneP3Memory,
  updateP3Memory,
  wipeP3UserData,
  type MemoryType,
  type PrivacyLevel,
} from './src/db/phase3Store.ts';
import {
  getPermissionMatrix,
  getTrustedActions,
  guardUntrustedData,
  setTrustedActions,
  type RiskTier,
} from './src/services/pcControl/policyEngine.ts';
import {
  listAuditChainEntries,
  undoAuditEntry,
  verifyAuditChain,
  type HashChainAuditEntry,
} from './src/services/pcControl/auditChain.ts';
import {
  engageKillSwitch,
  getKillSwitchState,
  resetKillSwitch,
} from './src/services/pcControl/killSwitch.ts';
import {
  confirmPendingAction,
  executeOsAction,
  listPendingConfirmations,
  OS_TOOL_REGISTRY,
  rejectPendingAction,
  tryCompoundOsFastPath,
} from './src/services/pcControl/osActionRegistry.ts';
import {
  executeConfirmedDryRunPlan,
  getFileSandboxRoot,
  getFileWatcherEvents,
  listPendingDryRunPlans,
  previewAutoSortDownloads,
  previewDeleteOlderThan,
  renameFileWithUndo,
  searchFilesNatural,
  startFileWatcher,
  stopFileWatcher,
} from './src/services/pcControl/fileIntelligence.ts';
import {
  deleteMacro,
  listMacros,
  readActiveWindowTreeSafe,
  replayMacro,
  saveMacro,
  type MacroStep,
} from './src/services/pcControl/screenMacros.ts';
import {
  addClipboardEntry,
  diagnoseSlowLaptop,
  emitPresenceEvent,
  getClipboardHistory,
  getLiveSystemMetrics,
  getPresenceState,
  pushNotification,
  runSafeDevTool,
  summarizeNotifications,
} from './src/services/pcControl/systemMonitor.ts';
import {
  indexMemoryEmbedding,
  searchMemoriesSemantic,
} from './src/services/memory/localEmbeddings.ts';
import {
  compressRollingConversationSummary,
  forgetLastMentionedMemory,
  runMemoryKeeperAfterTurn,
} from './src/services/memory/memoryKeeper.ts';
import { buildContextPrompt } from './src/services/memory/contextBuilder.ts';
import { scanForForbiddenSecrets } from './src/services/memory/piiGuard.ts';
import {
  registerCurrentDevice,
  resolveActiveSyncAdapter,
  revokeDeviceAndRotateVault,
  runMemorySync,
} from './src/services/memory/syncEngineV2.ts';
import {
  evaluatePrivacyGate,
  getLastEgressStatus,
} from './src/services/memory/privacyRouter.ts';
import {
  chatOfflineLocal,
  detectHardwareProfile,
  getOfflineBrainMatrix,
  getOfflineState,
  probeLocalRuntimes,
  setOfflineMode,
} from './src/services/offline/offlineManager.ts';
import {
  streamOpenRouterV2,
  testOpenRouterKey,
} from './src/services/openRouterClientV2.ts';
import {
  clearLatencyMetrics,
  getAuditLogs,
  getLatencySummary,
  logAuditEvent,
  recordLatency,
} from './src/services/latencyProfiler.ts';
import {
  DEFAULT_ELEVENLABS_FAST_MODEL,
  DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
  listElevenLabsVoices,
  sanitizeElevenLabsVoiceId,
  verifyElevenLabsKey,
} from './src/services/voice/elevenLabsService.ts';
import {
  synthesizeWithFallback,
  type TtsEngineId,
} from './src/services/voice/ttsGateway.ts';
import {
  loadVoiceSettings,
  saveVoiceSettings,
  type PersistentVoiceSettings,
} from './src/services/voice/voiceSettingsStore.ts';
import {
  attachAudioEngineBridge,
  broadcastBargeInToAudioEngine,
  getLocalAudioEngineStatus,
  pushConfigToAudioEngine,
  subscribeAudioEngineEvents,
} from './src/services/voice/audioEngineBridge.ts';
import {
  getResponseCacheStats,
  clearResponseCache,
} from './src/services/responseCache.ts';
import {
  type EncryptedVaultBundle,
  getUnlockedSecret,
  getVaultStatus,
  initializeVault,
  loadVaultBundleFromDisk,
  restoreVault,
  rotateVaultKey,
} from './src/services/encryptedVault.ts';
import {
  DEFAULT_METALLIC_PARAMS,
  encodePcmToWav,
  METALLIC_PRESETS,
  processMetallicDspBuffer,
  sanitizeDspParams,
  synthesizeTestSpeechPcm,
} from './src/services/voice/metallicDsp.ts';
import {
  listFastPathCommands,
  matchFastPathCommand,
} from './src/services/voice/fastPathCommands.ts';
import {
  clearVoiceLatency,
  getVoiceLatencySummary,
  recordVoiceLatency,
} from './src/services/voice/voiceLatencyProfiler.ts';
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
import cookieParser from 'cookie-parser';
import {
  ALL_CREDENTIAL_PROVIDERS,
  type CredentialProviderId,
} from './src/services/credentialVaultContract.ts';
import { mountPhase5Routes } from './src/services/phase5/serverRoutes.ts';
import { mountPhase6Routes } from './src/services/phase6/serverRoutes.ts';
import { mountProviderRoutes } from './src/services/providers/serverRoutes.ts';
import { multiProviderOrchestrator } from './src/services/providers/orchestrator.ts';
import { clearProviderCooldowns, listDiscoveredModels } from './src/services/providers/providerStore.ts';
import type { TaskKind } from './src/services/providers/types.ts';
import {
  deleteAuthorizedVoiceRecording,
  getCustomVoiceStatus,
  saveAuthorizedVoiceRecording,
} from './src/services/customVoiceVault.ts';
import {
  localTtsEngine,
  MAX_NATIVE_TTS_LENGTH,
} from './src/services/localTtsService.ts';
import { pythonTtsEngine } from './src/services/pythonTtsService.ts';
import {
  EMOTION_TO_SPEAKING_STYLE,
  NATIVE_VOICE_PROFILES,
  SPEAKING_STYLES,
  isValidSpeakingStyle,
  type NativeLanguagePref,
  type SpeakingStyleKey,
} from './src/services/voiceProfiles.ts';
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
  recordModelOutcome,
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
  getAssignedModelChain,
  reconfigureAiSystem,
  restoreRecommendedConfiguration,
  runModelHealthCheck,
  setManualPrimaryModel,
  startBackgroundHealthMonitor,
} from './src/services/multiBrain/modelIntelligenceEngine.ts';
import { neuralRequestManager } from './src/services/multiBrain/neuralRequestManager.ts';
import {
  createCreativeProject,
  detectFfmpegStatus,
  generateSampleMediaClip,
  getCreativeProject,
  listCreativeProjects,
  resolveProjectAssetPath,
  runFfmpegEdit,
  saveUploadedProjectAsset,
  updateCreativeProject,
  type FfmpegEditOperation,
} from './src/services/creativeStudioService.ts';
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
  return (ALL_CREDENTIAL_PROVIDERS as readonly string[]).includes(value);
}

function buildAllProviderStatuses(scopeKey: string) {
  const out = {} as Record<CredentialProviderId, ReturnType<typeof credentialVault.getStatus>>;
  for (const id of ALL_CREDENTIAL_PROVIDERS) {
    out[id] = credentialVault.getStatus(scopeKey, id);
  }
  return out;
}

function sanitizeHeaderValue(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '').slice(0, 220);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cookieParser());
  const defaultJsonParser = express.json({ limit: '128kb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/vision/analyze' ||
      req.path === '/api/voice/custom-voice/recordings'
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, provider: 'openrouter' });
  });

  // --- Provider & Voice Status (never returns secrets) ---
  app.get('/api/voice/status', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const openRouterStatus = credentialVault.getStatus(scopeKey, 'openrouter');
    const elevenLabsStatus = credentialVault.getStatus(scopeKey, 'elevenlabs');
    const voiceSettings = loadVoiceSettings(scopeKey);
    const prefs = getUserAiPreferences(scopeKey);
    const engineStatus = await localTtsEngine.getStatus();
    const pythonStatus = await pythonTtsEngine.getStatus();
    const localAudioEngine = getLocalAudioEngineStatus();

    let notes: string;
    if (elevenLabsStatus.configured) {
      notes =
        'ElevenLabs streaming TTS is primary (Flash v2.5 for EN/HI, v3 for UR/AS) with automatic Kokoro → Piper → Browser fallback.';
    } else if (pythonStatus.offlineReady) {
      notes =
        'ElevenLabs key not configured yet — falling back to local Python Piper ONNX. Add your ElevenLabs key in Settings → Voice Studio for primary streaming TTS.';
    } else if (engineStatus.offlineReady) {
      notes =
        'ElevenLabs key not configured yet — falling back to local Kokoro-82M ONNX. Add your ElevenLabs key in Settings → Voice Studio for primary streaming TTS.';
    } else {
      notes =
        'Add an ElevenLabs API key in Settings → Voice Studio for primary streaming TTS, or use Browser TTS fallback.';
    }

    res.json({
      ok: true,
      openRouterConfigured: openRouterStatus.configured,
      openRouterSource: openRouterStatus.source,
      elevenLabsConfigured: elevenLabsStatus.configured,
      elevenLabsSource: elevenLabsStatus.source,
      elevenLabsVoiceId: voiceSettings.elevenLabsVoiceId,
      elevenLabsFastModel: voiceSettings.elevenLabsFastModel || DEFAULT_ELEVENLABS_FAST_MODEL,
      elevenLabsMultilingualModel:
        voiceSettings.elevenLabsMultilingualModel || DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
      fallbackChain: ['elevenlabs', 'kokoro', 'piper', 'browser'],
      pythonTtsReady: pythonStatus.offlineReady,
      pythonTtsLoaded: pythonStatus.loaded,
      pythonTtsEngine: pythonStatus.engine,
      pythonTtsModels: pythonStatus.installedModels,
      nativeTtsReady: engineStatus.offlineReady,
      nativeTtsLoaded: engineStatus.loaded,
      nativeTtsInstalled: engineStatus.installed,
      nativeTtsEngine: elevenLabsStatus.configured
        ? 'elevenlabs-hybrid'
        : engineStatus.offlineReady
          ? engineStatus.engine
          : pythonStatus.offlineReady
            ? pythonStatus.engine
            : 'browser',
      nativeVoiceProfileId: prefs.nativeVoiceProfileId,
      defaultSpeakingStyle: prefs.defaultSpeakingStyle,
      localAudioEngine,
      chatConfigured: openRouterStatus.configured,
      chatProvider: openRouterStatus.configured ? 'openrouter' : null,
      chatModel: prefs.primaryModel,
      fallbackModel: prefs.fallbackModel,
      languages: {
        supported: ['en-GB', 'en-IN', 'hi-IN', 'ur-PK', 'as-IN'],
        planned: [],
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
      providers: buildAllProviderStatuses(scopeKey),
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
      providers: buildAllProviderStatuses(scopeKey),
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

    if (provider === 'openrouter' && !/^sk-or-/i.test(apiKey)) {
      res.status(400).json({
        code: 'INVALID_API_KEY',
        error: 'Invalid OpenRouter API key format. Expected a key starting with "sk-or-". (Did you paste a database URL or another key?)',
      });
      return;
    }
    if (provider === 'groq' && !apiKey.startsWith('gsk_')) {
      res.status(400).json({
        code: 'INVALID_API_KEY',
        error: 'Invalid Groq API key format. Expected a key starting with "gsk_".',
      });
      return;
    }
    if (provider === 'cerebras' && !apiKey.startsWith('csk-')) {
      res.status(400).json({
        code: 'INVALID_API_KEY',
        error: 'Invalid Cerebras API key format. Expected a key starting with "csk-".',
      });
      return;
    }
    if (provider === 'neon' && !/^postgres(?:ql)?:\/\//i.test(apiKey)) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: 'Invalid Neon PostgreSQL URL. Expected a URL starting with "postgresql://".',
      });
      return;
    }

    const scopeKey = getScopeFromReq(req);

    // Optional real connection test before/after saving
    let verification: { ok: boolean; error?: string; info?: unknown; subscription?: unknown } = {
      ok: true,
    };

    if (body?.skipTest !== true) {
      if (provider === 'elevenlabs') {
        const elRes = await verifyElevenLabsKey(apiKey);
        if (!elRes.ok) {
          res.status(elRes.status).json({
            code: elRes.code,
            error: elRes.message,
            verified: false,
          });
          return;
        }
        verification = {
          ok: true,
          subscription: {
            tier: elRes.tier,
            characterCount: elRes.characterCount,
            characterLimit: elRes.characterLimit,
            latencyMs: elRes.latencyMs,
          },
        };
      } else if (provider === 'openrouter') {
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
        verification = { ok: true };
      }
    }

    try {
      credentialVault.setSecret(scopeKey, provider, apiKey);
      if (provider === 'openrouter') {
        neuralRequestManager.resetState();
        clearProviderCooldowns(scopeKey, 'openrouter');
      } else if (provider === 'groq' || provider === 'cerebras') {
        clearProviderCooldowns(scopeKey, provider);
      }
      if (body?.skipTest !== true) {
        credentialVault.recordVerification(scopeKey, provider, true);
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

    if (provider === 'elevenlabs') {
      const elRes = await verifyElevenLabsKey(keyToTest);
      if (!suppliedKey) {
        credentialVault.recordVerification(
          scopeKey,
          'elevenlabs',
          elRes.ok,
          elRes.ok ? null : elRes.message,
        );
      }
      if (!elRes.ok) {
        res.status(elRes.status).json({
          code: elRes.code,
          error: elRes.message,
        });
        return;
      }
      res.json({
        ok: true,
        provider: 'elevenlabs',
        subscription: {
          tier: elRes.tier,
          characterCount: elRes.characterCount,
          characterLimit: elRes.characterLimit,
          latencyMs: elRes.latencyMs,
        },
        status: credentialVault.getStatus(scopeKey, 'elevenlabs'),
      });
      return;
    }

    if (provider !== 'openrouter') {
      try {
        let testOk = false;
        let detail = '';
        if (provider === 'groq') {
          const r = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${keyToTest}` },
          });
          const j = (await r.json().catch(() => ({}))) as { data?: unknown[]; error?: { message?: string } };
          testOk = r.ok && Array.isArray(j.data);
          detail = testOk ? `Connected to Groq (${j.data?.length ?? 0} models).` : j.error?.message || `HTTP ${r.status}`;
        } else if (provider === 'cerebras') {
          const r = await fetch('https://api.cerebras.ai/v1/models', {
            headers: { Authorization: `Bearer ${keyToTest}` },
          });
          const j = (await r.json().catch(() => ({}))) as { data?: unknown[]; error?: { message?: string } };
          testOk = r.ok && Array.isArray(j.data);
          detail = testOk ? `Connected to Cerebras (${j.data?.length ?? 0} models).` : j.error?.message || `HTTP ${r.status}`;
        } else if (provider === 'telegram_bot') {
          const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(keyToTest)}/getMe`);
          const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: { username?: string }; description?: string };
          testOk = r.ok && j.ok === true;
          detail = testOk ? `Connected as @${j.result?.username ?? 'bot'}` : j.description || `HTTP ${r.status}`;
        } else if (provider === 'discord_bot') {
          const r = await fetch('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${keyToTest}` } });
          const j = (await r.json().catch(() => ({}))) as { username?: string; message?: string };
          testOk = r.ok && Boolean(j.username);
          detail = testOk ? `Connected as ${j.username}` : j.message || `HTTP ${r.status}`;
        } else if (provider === 'google_maps') {
          const r = await fetch(
            `https://maps.googleapis.com/maps/api/distancematrix/json?origins=Mumbai&destinations=Pune&key=${encodeURIComponent(keyToTest)}`,
          );
          const j = (await r.json().catch(() => ({}))) as { status?: string; error_message?: string };
          testOk = r.ok && j.status === 'OK';
          detail = testOk ? 'Google Maps API key verified.' : j.error_message || `Status: ${j.status ?? r.status}`;
        } else if (provider === 'youtube_api') {
          const r = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(keyToTest)}`,
          );
          const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
          testOk = r.ok;
          detail = testOk ? 'YouTube Data API key verified.' : j.error?.message || `HTTP ${r.status}`;
        } else if (provider === 'whatsapp_token') {
          const phoneId = credentialVault.getSecret(scopeKey, 'whatsapp_phone_id');
          if (!phoneId) {
            testOk = false;
            detail = 'Save WhatsApp Phone Number ID first to test the token.';
          } else {
            const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}`, {
              headers: { Authorization: `Bearer ${keyToTest}` },
            });
            const j = (await r.json().catch(() => ({}))) as { display_phone_number?: string; error?: { message?: string } };
            testOk = r.ok;
            detail = testOk ? `Verified (${j.display_phone_number ?? phoneId})` : j.error?.message || `HTTP ${r.status}`;
          }
        } else {
          testOk = true;
          detail = 'Stored securely in encrypted vault.';
        }

        if (!suppliedKey) {
          credentialVault.recordVerification(scopeKey, provider, testOk, testOk ? null : detail);
        }
        if (!testOk) {
          res.status(400).json({ ok: false, provider, error: detail });
          return;
        }
        res.json({ ok: true, provider, message: detail, status: credentialVault.getStatus(scopeKey, provider) });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Connection test failed.';
        if (!suppliedKey) credentialVault.recordVerification(scopeKey, provider, false, msg);
        res.status(500).json({ ok: false, provider, error: msg });
        return;
      }
    }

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
        nativeVoiceProfileId:
          typeof body.nativeVoiceProfileId === 'string' ? body.nativeVoiceProfileId : undefined,
        defaultSpeakingStyle:
          typeof body.defaultSpeakingStyle === 'string' ? body.defaultSpeakingStyle : undefined,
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
        /\b(code|coder|codestral|devstral|programming|swe|starcoder|deepseek|claude|gpt-4|gpt-5|glm|flint|qwen)\b/i.test(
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
      models: models.slice(0, 500),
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

  // --- Original Local Native JARVIS Voice Engine (Kokoro-82M ONNX) ---
  app.get('/api/voice/profiles', (_req, res) => {
    res.json({
      ok: true,
      profiles: NATIVE_VOICE_PROFILES,
      styles: SPEAKING_STYLES,
      emotionStyleMap: EMOTION_TO_SPEAKING_STYLE,
    });
  });

  app.get('/api/voice/engine/status', async (_req, res) => {
    try {
      const status = await localTtsEngine.getStatus();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        code: 'ENGINE_STATUS_ERROR',
        error: err instanceof Error ? err.message : 'Unable to inspect local voice engine.',
      });
    }
  });

  app.post('/api/voice/engine/install', async (_req, res) => {
    try {
      const status = await localTtsEngine.installModel();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        code: 'MODEL_INSTALL_ERROR',
        error: err instanceof Error ? err.message : 'Failed to install local voice model.',
      });
    }
  });

  app.post('/api/voice/engine/warmup', async (_req, res) => {
    try {
      const initMs = await localTtsEngine.ensureLoaded();
      const status = await localTtsEngine.getStatus();
      res.json({ ok: true, initMs, status });
    } catch (err) {
      res.status(500).json({
        code: 'MODEL_LOAD_ERROR',
        error: err instanceof Error ? err.message : 'Failed to load local voice model.',
      });
    }
  });

  app.post('/api/voice/engine/unload', async (_req, res) => {
    localTtsEngine.unload();
    const status = await localTtsEngine.getStatus();
    res.json({ ok: true, status });
  });

  app.delete('/api/voice/engine/model', async (_req, res) => {
    try {
      const status = await localTtsEngine.deleteModelCache();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        code: 'MODEL_DELETE_ERROR',
        error: err instanceof Error ? err.message : 'Failed to delete local voice model cache.',
      });
    }
  });

  app.post('/api/voice/engine/benchmark', async (_req, res) => {
    try {
      const benchmark = await localTtsEngine.runBenchmark();
      const status = await localTtsEngine.getStatus();
      res.json({ ok: true, benchmark, status });
    } catch (err) {
      res.status(500).json({
        code: 'BENCHMARK_ERROR',
        error: err instanceof Error ? err.message : 'Local voice benchmark failed.',
      });
    }
  });

  // --- Fast Local Python Piper ONNX Voice Engine ---
  app.get('/api/voice/python/status', async (_req, res) => {
    try {
      const status = await pythonTtsEngine.getStatus();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        code: 'PYTHON_TTS_STATUS_ERROR',
        error: err instanceof Error ? err.message : 'Unable to inspect Python TTS engine.',
      });
    }
  });

  app.post('/api/voice/python/warmup', async (_req, res) => {
    try {
      const initMs = await pythonTtsEngine.ensureLoaded();
      const status = await pythonTtsEngine.getStatus();
      res.json({ ok: true, initMs, status });
    } catch (err) {
      res.status(500).json({
        code: 'PYTHON_TTS_LOAD_ERROR',
        error: err instanceof Error ? err.message : 'Failed to load Python Piper models.',
      });
    }
  });

  app.post('/api/voice/python/unload', async (_req, res) => {
    await pythonTtsEngine.unload();
    const status = await pythonTtsEngine.getStatus();
    res.json({ ok: true, status });
  });

  app.post('/api/voice/python/benchmark', async (_req, res) => {
    try {
      const benchmark = await pythonTtsEngine.runBenchmark();
      const status = await pythonTtsEngine.getStatus();
      res.json({ ok: true, benchmark, status });
    } catch (err) {
      res.status(500).json({
        code: 'PYTHON_TTS_BENCHMARK_ERROR',
        error: err instanceof Error ? err.message : 'Python Piper TTS benchmark failed.',
      });
    }
  });

  app.post('/api/voice/tts', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body.text !== 'string' || !body.text.trim()) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'text string is required.' });
      return;
    }
    if (body.text.length > MAX_NATIVE_TTS_LENGTH) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: `Text exceeds maximum synthesis length (${MAX_NATIVE_TTS_LENGTH} chars).`,
      });
      return;
    }

    const scopeKey = getScopeFromReq(req);
    const prefs = getUserAiPreferences(scopeKey);
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);

    try {
      const styleParam =
        typeof body.style === 'string' && isValidSpeakingStyle(body.style)
          ? (body.style as SpeakingStyleKey)
          : undefined;
      const langPref: NativeLanguagePref =
        body.language === 'en-GB' || body.language === 'en-IN' || body.language === 'hi-IN'
          ? body.language
          : 'auto';

      const requestedProvider =
        body.provider === 'native' || body.provider === 'python-piper' || body.provider === 'elevenlabs'
          ? body.provider
          : 'elevenlabs';

      if (requestedProvider === 'elevenlabs') {
        const voiceSettings = loadVoiceSettings(scopeKey);
        const elevenLabsApiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
        const gwRes = await synthesizeWithFallback({
          text: body.text,
          preferredEngine: 'elevenlabs',
          elevenLabsApiKey,
          elevenLabsVoiceId: voiceSettings.elevenLabsVoiceId,
          elevenLabsFastModel: voiceSettings.elevenLabsFastModel,
          elevenLabsMultilingualModel: voiceSettings.elevenLabsMultilingualModel,
          nativeVoiceProfileId:
            typeof body.profileId === 'string' && body.profileId.trim()
              ? body.profileId.trim()
              : prefs.nativeVoiceProfileId,
          style: styleParam,
          emotion: typeof body.emotion === 'string' ? (body.emotion as EmotionKey) : undefined,
          userEmotion:
            typeof body.userEmotion === 'string' ? (body.userEmotion as EmotionKey) : undefined,
          emotionalDeliveryEnabled:
            typeof body.emotionalDeliveryEnabled === 'boolean'
              ? body.emotionalDeliveryEnabled
              : true,
          languagePref:
            body.language === 'en-GB' || body.language === 'en-IN' || body.language === 'hi-IN' || body.language === 'ur-PK' || body.language === 'as-IN'
              ? body.language
              : 'auto',
          hinglishSwitching: body.hinglishSwitching !== false,
          speed: typeof body.speed === 'number' ? body.speed : undefined,
          expressiveness: typeof body.expressiveness === 'number' ? body.expressiveness : undefined,
          intensity: typeof body.intensity === 'number' ? body.intensity : undefined,
          stability: voiceSettings.stability,
          similarityBoost: voiceSettings.similarityBoost,
          styleExaggeration: voiceSettings.styleExaggeration,
          abortSignal: abortController.signal,
        });

        if (abortController.signal.aborted || res.writableEnded) return;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Jarvis-Engine', sanitizeHeaderValue(gwRes.engine));
        res.setHeader('X-Vision-Engine', sanitizeHeaderValue(gwRes.engine));
        res.setHeader('X-Jarvis-Voice', sanitizeHeaderValue(gwRes.voiceId));
        res.setHeader('X-Vision-Model', sanitizeHeaderValue(gwRes.modelId));
        res.setHeader('X-Jarvis-Lang', sanitizeHeaderValue(gwRes.detectedLang));
        res.setHeader('X-Vision-Fallback-Used', String(gwRes.fallbackUsed));
        res.setHeader('X-Vision-Fallback-Reason', sanitizeHeaderValue(gwRes.fallbackReason ?? ''));
        res.setHeader('X-Jarvis-Synth-Ms', String(gwRes.ttfbMs));

        if (gwRes.engine === 'browser' || (!gwRes.stream && !gwRes.buffer)) {
          res.status(503).json({
            code: 'TTS_FALLBACK_BROWSER',
            error: gwRes.fallbackReason || 'ElevenLabs API key not configured and no local TTS model installed.',
            fallback: 'browser',
          });
          return;
        }
        res.setHeader('Content-Type', gwRes.contentType);
        if (gwRes.buffer) {
          res.send(gwRes.buffer);
          return;
        }
        if (gwRes.stream) {
          res.flushHeaders?.();
          const reader = gwRes.stream.getReader();
          while (!abortController.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) res.write(Buffer.from(value));
          }
          if (!res.writableEnded) res.end();
          return;
        }
      }

      const pythonStatus = await pythonTtsEngine.getStatus();
      const usePythonPiper = requestedProvider === 'python-piper' && pythonStatus.offlineReady;

      const synthParams = {
        text: body.text,
        profileId:
          typeof body.profileId === 'string' && body.profileId.trim()
            ? body.profileId.trim()
            : prefs.nativeVoiceProfileId,
        style: styleParam,
        emotion: typeof body.emotion === 'string' ? (body.emotion as EmotionKey) : undefined,
        userEmotion:
          typeof body.userEmotion === 'string' ? (body.userEmotion as EmotionKey) : undefined,
        emotionalDeliveryEnabled:
          typeof body.emotionalDeliveryEnabled === 'boolean'
            ? body.emotionalDeliveryEnabled
            : true,
        languagePref: langPref,
        hinglishSwitching: body.hinglishSwitching !== false,
        speed: typeof body.speed === 'number' ? body.speed : undefined,
        expressiveness: typeof body.expressiveness === 'number' ? body.expressiveness : undefined,
        intensity: typeof body.intensity === 'number' ? body.intensity : undefined,
        abortSignal: abortController.signal,
      };

      const result = usePythonPiper
        ? await pythonTtsEngine.synthesizeSpeech(synthParams)
        : await localTtsEngine.synthesizeSpeech(synthParams);

      if (abortController.signal.aborted || res.writableEnded) return;

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Jarvis-Engine', usePythonPiper ? 'piper-python-onnx' : 'kokoro-onnx');
      res.setHeader('X-Jarvis-Voice', result.profileId);
      res.setHeader('X-Jarvis-Style', result.styleUsed);
      res.setHeader('X-Jarvis-Lang', result.detectedLang);
      res.setHeader('X-Jarvis-Code-Switched', String(result.isCodeSwitched));
      res.setHeader('X-Jarvis-Synth-Ms', String(result.synthMs));
      res.setHeader('X-Jarvis-Init-Ms', String(result.initMs));
      res.setHeader('X-Jarvis-Duration-Ms', String(result.audioDurationMs));
      res.setHeader('X-Jarvis-Rtf', String(result.rtf));
      res.setHeader('X-Jarvis-Phoneme-Engine', result.phonemeEngine);
      res.send(result.wav);
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) return;
      res.status(500).json({
        code: 'TTS_SYNTHESIS_ERROR',
        error: err instanceof Error ? err.message : 'Local native voice synthesis failed.',
      });
    } finally {
      res.off('close', onClose);
    }
  });

  // --- Hybrid ElevenLabs Streaming TTS + Fallback Chain + Local Audio Bridge ---
  app.get('/api/voice/elevenlabs/voices', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const apiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
    if (!apiKey) {
      res.status(503).json({
        ok: false,
        code: 'MISSING_API_KEY',
        error: 'ElevenLabs API key is not configured.',
      });
      return;
    }
    const result = await listElevenLabsVoices(apiKey);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.message });
      return;
    }
    res.json({ ok: true, voices: result.voices, latencyMs: result.latencyMs });
  });

  app.post('/api/voice/elevenlabs/test', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const suppliedKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const apiKey = suppliedKey || credentialVault.getSecret(scopeKey, 'elevenlabs');
    if (!apiKey) {
      res.status(503).json({
        ok: false,
        code: 'MISSING_API_KEY',
        error: 'ElevenLabs API key is not configured.',
      });
      return;
    }
    const check = await verifyElevenLabsKey(apiKey);
    if (!suppliedKey) {
      credentialVault.recordVerification(
        scopeKey,
        'elevenlabs',
        check.ok,
        check.ok ? null : check.message,
      );
    }
    if (!check.ok) {
      res.status(check.status).json({ ok: false, code: check.code, error: check.message });
      return;
    }
    res.json({
      ok: true,
      tier: check.tier,
      characterCount: check.characterCount,
      characterLimit: check.characterLimit,
      latencyMs: check.latencyMs,
      status: credentialVault.getStatus(scopeKey, 'elevenlabs'),
    });
  });

  app.post('/api/voice/tts/stream', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      res.status(400).json({ code: 'INVALID_REQUEST', error: 'text string is required.' });
      return;
    }
    if (text.length > MAX_NATIVE_TTS_LENGTH) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        error: `Text exceeds maximum synthesis length (${MAX_NATIVE_TTS_LENGTH} chars).`,
      });
      return;
    }

    const scopeKey = getScopeFromReq(req);
    const prefs = getUserAiPreferences(scopeKey);
    const voiceSettings = loadVoiceSettings(scopeKey);
    const elevenLabsApiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);

    try {
      const styleParam =
        typeof body.style === 'string' && isValidSpeakingStyle(body.style)
          ? (body.style as SpeakingStyleKey)
          : undefined;

      const rawLang = typeof body.language === 'string' ? body.language : voiceSettings.language;
      const langPref: NativeLanguagePref =
        rawLang === 'en-GB' || rawLang === 'en-IN' || rawLang === 'hi-IN' || rawLang === 'ur-PK' || rawLang === 'as-IN'
          ? rawLang
          : rawLang === 'hi'
            ? 'hi-IN'
            : rawLang === 'ur'
              ? 'ur-PK'
              : rawLang === 'as'
                ? 'as-IN'
                : rawLang === 'en'
                  ? 'en-GB'
                  : 'auto';

      const preferredRaw = typeof body.preferredEngine === 'string' ? body.preferredEngine : voiceSettings.primaryTts;
      const preferredEngine: TtsEngineId =
        preferredRaw === 'elevenlabs' || preferredRaw === 'kokoro' || preferredRaw === 'piper' || preferredRaw === 'browser'
          ? preferredRaw
          : 'elevenlabs';

      // Always enforce the single locked ElevenLabs voice ID across all 22 brains unless overridden in settings
      const lockedVoiceId = sanitizeElevenLabsVoiceId(
        typeof body.elevenLabsVoiceId === 'string' && body.elevenLabsVoiceId.trim()
          ? body.elevenLabsVoiceId
          : voiceSettings.elevenLabsVoiceId,
      );

      const result = await synthesizeWithFallback({
        text,
        preferredEngine,
        elevenLabsApiKey,
        elevenLabsVoiceId: lockedVoiceId,
        elevenLabsFastModel: voiceSettings.elevenLabsFastModel,
        elevenLabsMultilingualModel: voiceSettings.elevenLabsMultilingualModel,
        nativeVoiceProfileId:
          typeof body.profileId === 'string' && body.profileId.trim()
            ? body.profileId.trim()
            : prefs.nativeVoiceProfileId,
        style: styleParam,
        emotion: typeof body.emotion === 'string' ? (body.emotion as EmotionKey) : undefined,
        userEmotion: typeof body.userEmotion === 'string' ? (body.userEmotion as EmotionKey) : undefined,
        emotionalDeliveryEnabled:
          typeof body.emotionalDeliveryEnabled === 'boolean'
            ? body.emotionalDeliveryEnabled
            : true,
        languagePref: langPref,
        hinglishSwitching: body.hinglishSwitching !== false,
        speed: typeof body.speed === 'number' ? body.speed : undefined,
        expressiveness: typeof body.expressiveness === 'number' ? body.expressiveness : undefined,
        intensity: typeof body.intensity === 'number' ? body.intensity : undefined,
        stability: voiceSettings.stability,
        similarityBoost: voiceSettings.similarityBoost,
        styleExaggeration: voiceSettings.styleExaggeration,
        brainId: typeof body.brainId === 'string' ? body.brainId.slice(0, 64) : undefined,
        abortSignal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) return;

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Vision-Engine', sanitizeHeaderValue(result.engine));
      res.setHeader('X-Vision-Voice', sanitizeHeaderValue(result.voiceId));
      res.setHeader('X-Vision-Model', sanitizeHeaderValue(result.modelId));
      res.setHeader('X-Vision-Lang', sanitizeHeaderValue(result.detectedLang));
      res.setHeader('X-Vision-Fallback-Used', String(result.fallbackUsed));
      res.setHeader('X-Vision-Attempted', sanitizeHeaderValue(result.attempted.join(',')));
      res.setHeader('X-Vision-Fallback-Reason', sanitizeHeaderValue(result.fallbackReason ?? ''));
      res.setHeader('X-Vision-TTFB-Ms', String(result.ttfbMs));
      res.setHeader('X-Vision-Output-Format', sanitizeHeaderValue(result.outputFormat));
      res.setHeader('X-Vision-Sample-Rate', String(result.sampleRate));

      if (result.engine === 'browser' || (!result.stream && !result.buffer)) {
        res.status(200).json({
          ok: true,
          fallback: 'browser',
          engine: result.engine,
          fallbackUsed: result.fallbackUsed,
          attempted: result.attempted,
          fallbackReason: result.fallbackReason,
          detectedLang: result.detectedLang,
          voiceId: result.voiceId,
          modelId: result.modelId,
          ttfbMs: result.ttfbMs,
        });
        return;
      }

      res.setHeader('Content-Type', result.contentType);

      if (result.buffer) {
        res.send(result.buffer);
        return;
      }

      if (result.stream) {
        res.flushHeaders?.();
        const reader = result.stream.getReader();
        try {
          while (!abortController.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              res.write(Buffer.from(value));
            }
          }
          if (!res.writableEnded) {
            res.end();
          }
        } catch {
          await reader.cancel().catch(() => {});
          if (!res.writableEnded) res.end();
        }
      }
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) return;
      res.status(500).json({
        code: 'TTS_STREAM_ERROR',
        error: err instanceof Error ? err.message : 'Streaming TTS synthesis failed.',
      });
    } finally {
      res.off('close', onClose);
    }
  });

  app.get('/api/voice/engine/local-status', (_req, res) => {
    res.json({ ok: true, status: getLocalAudioEngineStatus() });
  });

  app.post('/api/voice/engine/barge-in', (_req, res) => {
    const sent = broadcastBargeInToAudioEngine();
    res.json({ ok: true, sentToLocalEngine: sent });
  });

  app.get('/api/v2/voice/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendSse = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendSse('status', getLocalAudioEngineStatus());

    const unsubscribe = subscribeAudioEngineEvents((evt) => {
      sendSse(evt.type, evt);
    });

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 20_000);

    res.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
      if (!res.writableEnded) res.end();
    });
  });

  // --- Consent-Gated Local Custom Voice Adaptation Vault ---
  app.get('/api/voice/custom-voice/status', async (_req, res) => {
    try {
      const status = await getCustomVoiceStatus();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        code: 'CUSTOM_VOICE_ERROR',
        error: err instanceof Error ? err.message : 'Unable to read custom voice vault.',
      });
    }
  });

  app.post(
    '/api/voice/custom-voice/recordings',
    express.json({ limit: '22mb' }),
    async (req, res) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const meta = await saveAuthorizedVoiceRecording({
          label: typeof body.label === 'string' ? body.label : '',
          mimeType: typeof body.mimeType === 'string' ? body.mimeType : '',
          audioBase64: typeof body.audioBase64 === 'string' ? body.audioBase64 : '',
          rightsConfirmed: body.rightsConfirmed === true,
          consentStatement:
            typeof body.consentStatement === 'string' ? body.consentStatement : '',
        });
        const status = await getCustomVoiceStatus();
        res.status(201).json({ ok: true, recording: meta, status });
      } catch (err) {
        res.status(400).json({
          code: 'CUSTOM_VOICE_UPLOAD_ERROR',
          error: err instanceof Error ? err.message : 'Unable to save authorized voice sample.',
        });
      }
    },
  );

  app.delete('/api/voice/custom-voice/recordings/:id', async (req, res) => {
    try {
      const id = String(req.params.id ?? '').trim();
      const deleted = await deleteAuthorizedVoiceRecording(id);
      if (!deleted) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Recording not found.' });
        return;
      }
      const status = await getCustomVoiceStatus();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        code: 'CUSTOM_VOICE_DELETE_ERROR',
        error: err instanceof Error ? err.message : 'Unable to delete recording.',
      });
    }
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
    'Runs inside the active VISION server session only; tasks do not continue after server shutdown.';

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
      failoverNotice: result.failoverNotice ?? null,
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
      failoverNotice: result.failoverNotice ?? null,
    });
    res.end();
  });

  // --- Autonomous Intelligence Status & Session Background Tasks ---
  app.post('/api/intelligence/status', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const clientState = sanitizeClientState(bodyObj.clientState);
    const prefs = getUserAiPreferences(scopeKey);
    const openRouterConfigured = Boolean(credentialVault.getSecret(scopeKey, 'openrouter'));
    const ttsStatus = await localTtsEngine.getStatus();
    const tasks = listTasksForScope(scopeKey);

    const snapshot = buildSelfAwarenessSnapshot({
      openRouterConfigured,
      connectedModel: prefs.primaryModel || 'openrouter/free',
      fallbackModel: prefs.fallbackModel || null,
      localTtsReady: ttsStatus.offlineReady,
      localTtsEngine: ttsStatus.engine,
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
    'Every VISION installation connects to its own personal Neon PostgreSQL database. Local SQLite works offline with no account or cloud database required.';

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
      if (!apiKey) {
        res.status(503).json({
          code: 'MISSING_API_KEY',
          error:
            'No OpenRouter API key is configured. Open Settings → AI Connections (or the Setup Wizard) to add your own key.',
        });
        return;
      }

      const prefs = getUserAiPreferences(scopeKey);
      const freeOnly = prefs.multiBrain.freeOnly !== false && !prefs.multiBrain.allowPaidFallback;
      const visionChain = getAssignedModelChain(scopeKey, 'vision', { freeOnly });

      // Ensure live catalog is hydrated if vision assignment is missing
      const catalogRes =
        !visionChain.primary || requestedModel
          ? await fetchOpenRouterModels(false, { apiKey, scopeKey }).catch(() => null)
          : null;
      const liveCatalog = catalogRes && catalogRes.ok ? catalogRes.models : [];

      let modelToUse = requestedModel || visionChain.primary;
      let fallbackModels = visionChain.fallbacks.filter((id) => id !== modelToUse);

      if (!modelToUse && liveCatalog.length > 0) {
        const visionCandidates = liveCatalog
          .filter((m) => !m.isAlias && m.supportsVision && (!freeOnly || m.isFree))
          .map((m) => m.id);
        modelToUse = visionCandidates[0] ?? null;
        fallbackModels = visionCandidates.slice(1, 3);
      }

      // Filter requested/fallback models to verified vision-capable candidates only
      if (requestedModel) {
        const info = getCachedModelInfo(requestedModel, scopeKey) ?? liveCatalog.find((m) => m.id === requestedModel);
        if (info && !info.supportsVision) {
          res.status(400).json({
            code: 'MODEL_NO_VISION',
            error: `Model "${requestedModel}" does not support image input. Leave model blank so VISION routes automatically to the Vision Brain.`,
          });
          return;
        }
      }

      if (!modelToUse) {
        res.status(400).json({
          code: 'NO_VISION_MODEL',
          error: 'No vision-capable free model is currently assigned. Run Reconfigure AI System in Settings → Model Intelligence.',
        });
        return;
      }

      const verifiedFallbacks = fallbackModels.filter((id) => {
        const info = getCachedModelInfo(id, scopeKey);
        return !info || info.supportsVision;
      });

      const visionStartMs = Date.now();
      const result = await neuralRequestManager.execute({
        mode: 'vision',
        scopeKey,
        brainId: 'vision',
        apiKey,
        candidateModels: [modelToUse, ...verifiedFallbacks],
        catalog: liveCatalog.length > 0 ? liveCatalog : undefined,
        freeOnly,
        allowPaidFallback: Boolean(prefs.multiBrain.allowPaidFallback) && !freeOnly,
        requireVision: true,
        complexityLevel: 2,
        systemInstruction: 'Vision analysis',
        prompt,
        imageDataUrl,
        localContext,
        appName: prefs.openRouterAppName,
        siteUrl: prefs.openRouterSiteUrl,
        purpose: 'vision_analyze',
      });
      const elapsedMs = Date.now() - visionStartMs;

      if (!result.ok) {
        recordModelOutcome({
          brainId: 'vision',
          model: modelToUse,
          reason: 'vision_analyze',
          ok: false,
          elapsedMs,
          errorCode: result.error.code,
          complexityLevel: 2,
        });
        const status = result.error.status >= 400 && result.error.status < 600 ? result.error.status : 502;
        res.status(status).json({
          code: result.error.code,
          error: result.error.message,
          failoverNotice: result.failoverNotice,
        });
        return;
      }

      recordModelOutcome({
        brainId: 'vision',
        model: result.model,
        previousModel: result.usedFallback ? modelToUse : null,
        reason: 'vision_analyze',
        ok: true,
        elapsedMs,
        usedFallback: result.usedFallback,
        promptTokens: result.usage?.promptTokens,
        completionTokens: result.usage?.completionTokens,
        complexityLevel: 2,
      });

      res.json({
        ok: true,
        text: result.text,
        model: result.model,
        visionBrainModel: modelToUse,
        elapsedMs,
        usedFallback: result.usedFallback,
        usage: result.usage,
        timestampIso: new Date().toISOString(),
      });
    },
  );

  // --- JARVIS 3.0 Creative Studio & Real Local FFmpeg Editing Pipeline ---
  app.get('/api/creative/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const reg = getAiSystemRegistry(scopeKey);
    res.json({
      ok: true,
      ffmpeg: detectFfmpegStatus(),
      mediaCapabilities: reg.mediaCapabilities ?? null,
      creativeBrainModel: reg.assignments.creative?.primaryModel ?? reg.fastModel ?? null,
      audioBrainModel: reg.assignments.audio?.primaryModel ?? reg.fastModel ?? null,
      freeOnlyEnforced: reg.freeOnlyEnforced,
    });
  });

  app.get('/api/creative/projects', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, projects: listCreativeProjects() });
  });

  app.post('/api/creative/projects', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.status(400).json({ code: 'INVALID_NAME', error: 'Project name is required.' });
      return;
    }
    const project = createCreativeProject({
      name,
      brief: typeof body.brief === 'string' ? body.brief : '',
      script: typeof body.script === 'string' ? body.script : '',
      visualPrompt: typeof body.visualPrompt === 'string' ? body.visualPrompt : '',
      storyboard: Array.isArray(body.storyboard) ? (body.storyboard as string[]) : [],
      aspectRatio:
        typeof body.aspectRatio === 'string' && ['16:9', '9:16', '1:1', 'original'].includes(body.aspectRatio)
          ? (body.aspectRatio as '16:9' | '9:16' | '1:1' | 'original')
          : '16:9',
    });
    res.status(201).json({ ok: true, project });
  });

  app.patch('/api/creative/projects/:id', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const updated = updateCreativeProject(req.params.id, {
      name: typeof body.name === 'string' ? body.name : undefined,
      brief: typeof body.brief === 'string' ? body.brief : undefined,
      script: typeof body.script === 'string' ? body.script : undefined,
      visualPrompt: typeof body.visualPrompt === 'string' ? body.visualPrompt : undefined,
      storyboard: Array.isArray(body.storyboard) ? (body.storyboard as string[]) : undefined,
      aspectRatio:
        typeof body.aspectRatio === 'string' && ['16:9', '9:16', '1:1', 'original'].includes(body.aspectRatio)
          ? (body.aspectRatio as '16:9' | '9:16' | '1:1' | 'original')
          : undefined,
    });
    if (!updated) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'Creative project not found.' });
      return;
    }
    res.json({ ok: true, project: updated });
  });

  app.post(
    '/api/creative/projects/:id/assets',
    express.json({ limit: '36mb' }),
    optionalAuth,
    async (req: AuthRequest, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
        const filename = typeof body.filename === 'string' ? body.filename : '';
        const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : '';
        const kind =
          body.kind === 'video' || body.kind === 'audio' || body.kind === 'image' || body.kind === 'subtitle'
            ? body.kind
            : 'video';
        const asset = await saveUploadedProjectAsset(req.params.id, { filename, dataBase64, kind });
        res.status(201).json({ ok: true, asset, project: getCreativeProject(req.params.id) });
      } catch (err) {
        res.status(400).json({
          code: 'UPLOAD_FAILED',
          error: err instanceof Error ? err.message : 'Unable to save media asset.',
        });
      }
    },
  );

  app.post('/api/creative/projects/:id/generate-sample', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const asset = await generateSampleMediaClip(req.params.id, {
        durationSec: typeof body.durationSec === 'number' ? body.durationSec : 3,
        width: typeof body.width === 'number' ? body.width : 640,
        height: typeof body.height === 'number' ? body.height : 360,
      });
      res.status(201).json({ ok: true, asset, project: getCreativeProject(req.params.id) });
    } catch (err) {
      res.status(500).json({
        code: 'FFMPEG_FAILED',
        error: err instanceof Error ? err.message : 'Sample clip generation failed.',
      });
    }
  });

  app.post('/api/creative/projects/:id/edit', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const op = req.body as FfmpegEditOperation;
      if (!op || typeof op !== 'object' || typeof op.type !== 'string') {
        res.status(400).json({ code: 'INVALID_EDIT', error: 'A valid FFmpeg edit operation is required.' });
        return;
      }
      const result = await runFfmpegEdit(req.params.id, op);
      res.json({
        ok: true,
        ...result,
        project: getCreativeProject(req.params.id),
      });
    } catch (err) {
      res.status(400).json({
        code: 'FFMPEG_EDIT_FAILED',
        error: err instanceof Error ? err.message : 'FFmpeg edit failed.',
      });
    }
  });

  app.get('/api/creative/projects/:id/media/:filename', optionalAuth, (req: AuthRequest, res) => {
    try {
      const filePath = resolveProjectAssetPath(req.params.id, req.params.filename);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Media asset not found.' });
        return;
      }
      res.sendFile(filePath);
    } catch {
      res.status(400).json({ code: 'INVALID_PATH', error: 'Invalid media asset path.' });
    }
  });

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
      ffmpegAvailable: detectFfmpegStatus().available,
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

  // --- Autonomous AI System Registry & Central Neural Request Manager ---
  app.get('/api/ai-system/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const registry = getAiSystemRegistry(scopeKey);
    const osBridge = getOsBridgeStatus({ gmailConnected: false });
    res.json({
      ok: true,
      registry,
      osBridge,
      neuralManager: neuralRequestManager.getSnapshot(),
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
        neuralManager: neuralRequestManager.getSnapshot(),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        code: 'RECONFIGURE_FAILED',
        error: err instanceof Error ? err.message : 'Failed to reconfigure AI system.',
      });
    }
  });

  app.post('/api/ai-system/select-model', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const modelId = typeof body.modelId === 'string' ? body.modelId : '';
    const result = await setManualPrimaryModel(scopeKey, modelId);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      registry: result.registry,
      neuralManager: neuralRequestManager.getSnapshot(),
    });
  });

  app.post('/api/ai-system/restore-recommended', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    try {
      const registry = await restoreRecommendedConfiguration(scopeKey);
      res.json({
        ok: true,
        registry,
        neuralManager: neuralRequestManager.getSnapshot(),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        code: 'RESTORE_FAILED',
        error: err instanceof Error ? err.message : 'Failed to restore recommended configuration.',
      });
    }
  });

  app.post('/api/ai-system/health-check', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    try {
      const registry = await runModelHealthCheck(scopeKey);
      res.json({
        ok: true,
        registry,
        neuralManager: neuralRequestManager.getSnapshot(),
      });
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

  // =========================================================================
  // PHASE 1 V2 API: 22-Brain Registry, Discovery, Router, Streaming SSE,
  // Latency Profiler, Audit Logs, AES-256-GCM Encrypted Vault
  // =========================================================================

  const resolvePhase1OpenRouterKey = (req: express.Request): string => {
    const scopeKey = getScopeFromReq(req);
    return (
      getUnlockedSecret('openRouterApiKey') ||
      credentialVault.getSecret(scopeKey, 'openrouter') ||
      process.env.OPENROUTER_API_KEY?.trim() ||
      ''
    );
  };

  app.get('/api/v2/brains', (_req, res) => {
    const registry = loadBrainRegistry();
    res.json({
      ok: true,
      version: registry.version,
      spendCapUsd: registry.spendCapUsd,
      updatedAt: registry.updatedAt,
      discovery: registry.discovery,
      brains: registry.brains,
      cache: getResponseCacheStats(),
    });
  });

  app.put('/api/v2/brains/:id', (req, res) => {
    const brainId = String(req.params.id ?? '').trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = updateBrainOverride(brainId, {
      primaryModel: typeof body.primaryModel === 'string' ? body.primaryModel : undefined,
      fallbackModels: Array.isArray(body.fallbackModels)
        ? body.fallbackModels.filter((x): x is string => typeof x === 'string')
        : undefined,
      temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
      ttftTimeoutMs: typeof body.ttftTimeoutMs === 'number' ? body.ttftTimeoutMs : undefined,
      allowPaid: typeof body.allowPaid === 'boolean' ? body.allowPaid : undefined,
      localOnly: typeof body.localOnly === 'boolean' ? body.localOnly : undefined,
      systemPrompt: typeof body.systemPrompt === 'string' ? body.systemPrompt : undefined,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: `Unknown brain id "${brainId}".` });
      return;
    }
    logAuditEvent({
      level: 'info',
      category: 'route',
      message: `Updated configuration override for brain "${updated.id}".`,
      meta: { brain: updated.id, allowPaid: updated.allowPaid, localOnly: updated.localOnly },
    });
    res.json({ ok: true, brain: updated });
  });

  app.post('/api/v2/brains/discover', async (_req, res) => {
    const snapshot = await discoverFreeOpenRouterModels({ force: true });
    logAuditEvent({
      level: snapshot.error ? 'warn' : 'info',
      category: 'discovery',
      message: snapshot.error
        ? `Weekly model discovery warning: ${snapshot.error}`
        : `Discovered ${snapshot.freeModelCount} $0 OpenRouter models (catalog: ${snapshot.totalCatalogModels}).`,
      meta: { freeCount: snapshot.freeModelCount, catalogCount: snapshot.totalCatalogModels },
    });
    res.json({ ok: !snapshot.error, discovery: snapshot });
  });

  app.post('/api/v2/route', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ ok: false, error: 'Message is required.' });
      return;
    }
    const useLlmRouter = body.useLlmRouter === true;
    const isPrivate = body.isPrivate === true;
    const decision = await routeMessage({
      message: message.slice(0, 4000),
      apiKey: resolvePhase1OpenRouterKey(req),
      useLlmRouter,
      isPrivate,
    });
    res.json({ ok: true, route: decision });
  });

  app.post('/api/v2/chat/stream', async (req, res) => {
    const totalStart = performance.now();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ ok: false, error: 'Message is required.' });
      return;
    }
    const history = Array.isArray(body.history)
      ? body.history
          .filter(
            (item): item is { role: 'user' | 'assistant'; content: string } =>
              Boolean(item) &&
              typeof item === 'object' &&
              ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'assistant') &&
              typeof (item as { content?: unknown }).content === 'string',
          )
          .slice(-8)
      : [];

    const isPrivate = body.isPrivate === true;
    const privateApproved = body.privateApproved === true;
    const useLlmRouter = body.useLlmRouter === true;
    const useCache = body.useCache !== false;
    const apiKey = resolvePhase1OpenRouterKey(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });

    const userId = getScopeFromReq(req) || 'local_workspace';
    const conversationId =
      typeof body.conversationId === 'string' && body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 120)
        : 'default-convo';
    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 80)
        : 'local-primary';
    const registry = loadBrainRegistry();

    const route = await routeMessage({
      message: message.slice(0, 6000),
      apiKey,
      useLlmRouter,
      isPrivate,
      paidEscalationEnabled: registry.paidEscalationEnabled,
    });

    sendEvent('route', {
      task: route.task,
      brain: route.brain,
      confidence: route.confidence,
      fallback: route.fallback,
      chain: route.chain,
      privacy: route.privacy,
      online_required: route.online_required,
      escalation: route.escalation,
      fastPath: route.fastPath,
      routeMs: route.routeMs,
      method: route.method,
      action: route.action ?? null,
    });

    // Phase 3 & 4 voice commands (kill switch / go offline / go online / forget that / compound OS)
    const fastVoice = matchFastPathCommand(message);
    if (fastVoice.matched && fastVoice.action.type === 'kill_switch') {
      const ks = engageKillSwitch('voice', message);
      sendEvent('kill_switch', ks);
      sendEvent('token', { delta: fastVoice.replyText });
      sendEvent('done', {
        task: 'kill_switch',
        brain: 'safety_guard',
        brainName: 'Safety Guard',
        model: 'local:kill-switch',
        routeMs: fastVoice.execMs,
        firstTokenMs: fastVoice.execMs,
        totalMs: Number((performance.now() - totalStart).toFixed(2)),
        fastPath: true,
        killSwitch: ks,
      });
      res.end();
      return;
    }

    const compoundOs = await tryCompoundOsFastPath(message);
    if (compoundOs.matched) {
      sendEvent('pc_action', compoundOs);
      sendEvent('token', { delta: compoundOs.replyText });
      sendEvent('done', {
        task: 'pc_fast_path',
        brain: 'pc_operator',
        brainName: 'PC Operator',
        model: 'local:os-fast-path',
        routeMs: compoundOs.totalMs,
        firstTokenMs: compoundOs.totalMs,
        totalMs: Number((performance.now() - totalStart).toFixed(2)),
        fastPath: true,
      });
      res.end();
      return;
    }

    if (fastVoice.matched && fastVoice.action.type === 'offline_mode') {
      const nextOffline = setOfflineMode({
        manualOffline: Boolean(fastVoice.action.offline),
        source: 'voice',
      });
      const reply = nextOffline.announcement || fastVoice.replyText;
      sendEvent('offline', nextOffline);
      sendEvent('token', { delta: reply });
      sendEvent('done', {
        task: 'offline_toggle',
        brain: 'pc_operator',
        brainName: 'PC Operator',
        model: 'local:fast-path',
        routeMs: fastVoice.execMs,
        firstTokenMs: fastVoice.execMs,
        totalMs: Number((performance.now() - totalStart).toFixed(2)),
        fastPath: true,
        offline: nextOffline.effectiveOffline,
      });
      res.end();
      return;
    }
    if (fastVoice.matched && fastVoice.action.type === 'memory_forget_last') {
      const resForget = forgetLastMentionedMemory(userId, deviceId);
      sendEvent('memory', { forgotten: resForget.deleted?.id ?? null });
      sendEvent('token', { delta: resForget.message });
      sendEvent('done', {
        task: 'memory_forget',
        brain: 'memory_keeper',
        brainName: 'Memory Keeper',
        model: 'local:memory-keeper',
        routeMs: fastVoice.execMs,
        firstTokenMs: fastVoice.execMs,
        totalMs: Number((performance.now() - totalStart).toFixed(2)),
        fastPath: true,
      });
      res.end();
      return;
    }

    // Keyword fast path (no LLM, sub-5ms)
    if (route.fastPath && route.action) {
      sendEvent('token', { delta: route.action.text });
      const totalMs = Number((performance.now() - totalStart).toFixed(2));
      recordLatency({
        task: route.task,
        brain: route.brain,
        model: 'local:keyword-fast-path',
        routeMs: route.routeMs,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: false,
        cacheSource: 'none',
        fastPath: true,
        fallbackUsed: false,
        error: null,
      });
      recordBrainExecution({
        brainId: route.brain,
        modelId: 'local:keyword-fast-path',
        tier: 'local',
        latencyMs: totalMs,
        ok: true,
      });
      sendEvent('done', {
        task: route.task,
        brain: route.brain,
        model: 'local:keyword-fast-path',
        routeMs: route.routeMs,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: false,
        fastPath: true,
        fallbackUsed: false,
        action: route.action,
      });
      res.end();
      return;
    }

    // Deterministic math fast path for Brain 18
    if (route.brain === 'math_data') {
      const math = evaluateDeterministicMath(message);
      if (math) {
        const answer = `${math.expression} = ${math.formatted}`;
        sendEvent('token', { delta: answer });
        const totalMs = Number((performance.now() - totalStart).toFixed(2));
        recordBrainExecution({
          brainId: 'math_data',
          modelId: 'local:math-parser',
          tier: 'local',
          latencyMs: totalMs,
          ok: true,
        });
        sendEvent('done', {
          task: route.task,
          brain: 'math_data',
          brainName: 'Math / Data',
          model: 'local:math-parser',
          routeMs: route.routeMs,
          firstTokenMs: totalMs,
          totalMs,
          fastPath: true,
        });
        res.end();
        return;
      }
    }

    const brainSpec = getBrainById(route.brain);

    // Phase 3: Context Builder (< 50 ms local semantic retrieval + token budget)
    const context = await buildContextPrompt({
      brainId: brainSpec.id,
      persona: brainSpec.systemPrompt,
      query: message,
      userId,
      conversationId,
      topKMemories: 4,
      maxRecentTurns: 6,
    });
    sendEvent('memory', {
      retrievalMs: context.retrievalMs,
      memoriesUsed: context.memoriesUsed.length,
      estimatedTokens: context.estimatedTokens,
      tokenBudget: context.tokenBudget,
      embeddingModel: context.embeddingModel,
    });

    // Record user turn unless Private Mode is enabled
    const privateMode = getP3PrivateMode(userId);
    if (!privateMode) {
      appendP3Message({
        conversationId,
        userId,
        role: 'user',
        content: message.slice(0, 6000),
        privacyLevel: context.highestPrivacyLevel,
        deviceId,
      });
    }

    // Phase 3: Privacy Router + Offline Mode check
    const offlineState = getOfflineState();
    const poolModelsCount = listDiscoveredModels(userId).length;
    const targetIsHosted =
      !offlineState.effectiveOffline &&
      !brainSpec.localOnly &&
      (Boolean(apiKey) || poolModelsCount > 0);
    const privacyEval = evaluatePrivacyGate({
      userId,
      deviceId,
      prompt: message,
      targetIsHosted,
      privateApproved,
      explicitLevel: isPrivate ? 'private' : route.privacy,
      contextHighestPrivacy: context.highestPrivacyLevel,
    });
    sendEvent('privacy', privacyEval);

    if (offlineState.effectiveOffline || privacyEval.blocked || !targetIsHosted) {
      const localRes = await chatOfflineLocal({ userId, query: message, brainId: brainSpec.id });
      sendEvent('token', { delta: localRes.reply });
      const totalMs = Number((performance.now() - totalStart).toFixed(2));
      if (!privateMode) {
        appendP3Message({
          conversationId,
          userId,
          role: 'assistant',
          content: localRes.reply,
          brainId: brainSpec.id,
          privacyLevel: privacyEval.level,
          deviceId,
        });
        void runMemoryKeeperAfterTurn({ userId, userMessage: message, conversationId, deviceId }).catch(() => {});
        compressRollingConversationSummary(userId, conversationId, { deviceId });
      }
      recordBrainExecution({
        brainId: brainSpec.id,
        modelId: localRes.engine,
        tier: 'local',
        latencyMs: totalMs,
        ok: true,
      });
      sendEvent('done', {
        task: route.task,
        brain: brainSpec.id,
        brainName: brainSpec.name,
        model: localRes.engine,
        routeMs: route.routeMs,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: false,
        fastPath: false,
        fallbackUsed: false,
        privacyBlocked: privacyEval.blocked,
        offline: offlineState.effectiveOffline,
        memoryRetrievalMs: context.retrievalMs,
      });
      res.end();
      return;
    }

    let fullAssistantText = '';
    try {
      // Multi-Provider Hybrid Orchestrator bridge (used whenever models are discovered in the pool)
      if (poolModelsCount > 0) {
        const mappedTask: TaskKind =
          route.task === 'code'
            ? 'coding'
            : route.task === 'translate'
              ? 'translation'
              : route.task === 'summarize'
                ? 'summarization'
                : (['chat', 'reasoning', 'research', 'writing', 'planning', 'vision', 'math'].includes(route.task)
                    ? (route.task as TaskKind)
                    : 'chat');

        const orchRes = await multiProviderOrchestrator.execute({
          scopeKey: userId,
          brainId: brainSpec.id,
          task: mappedTask,
          prompt: message.slice(0, 6000),
          systemInstruction: context.systemPrompt,
          history,
          privacy: privacyEval.level === 'private' ? 'private' : 'public',
          privateApproved,
          temperature: brainSpec.temperature,
          stream: true,
          signal: abortController.signal,
          onFailover: (from, to, reason) => sendEvent('failover', { from, to, reason }),
          onDelta: (delta) => {
            fullAssistantText += delta;
            sendEvent('token', { delta });
          },
        });

        if (orchRes.ok) {
          const totalMs = Number((performance.now() - totalStart).toFixed(2));
          if (!privateMode && fullAssistantText.trim()) {
            appendP3Message({
              conversationId,
              userId,
              role: 'assistant',
              content: fullAssistantText,
              brainId: brainSpec.id,
              privacyLevel: privacyEval.level,
              deviceId,
            });
            void runMemoryKeeperAfterTurn({ userId, userMessage: message, conversationId, deviceId }).catch(() => {});
            compressRollingConversationSummary(userId, conversationId, { deviceId });
          }
          recordLatency({
            task: route.task,
            brain: brainSpec.id,
            model: `${orchRes.providerId}:${orchRes.modelId}`,
            routeMs: route.routeMs,
            firstTokenMs: orchRes.ttftMs ?? totalMs,
            totalMs,
            cacheHit: false,
            cacheSource: 'none',
            fastPath: false,
            fallbackUsed: orchRes.usedFailover,
            error: null,
          });
          recordBrainExecution({
            brainId: brainSpec.id,
            modelId: `${orchRes.providerId}:${orchRes.modelId}`,
            tier: orchRes.providerId === 'ollama' ? 'local' : orchRes.estimatedCostInr > 0 ? 'paid' : 'free',
            latencyMs: totalMs,
            ok: true,
          });
          sendEvent('done', {
            task: route.task,
            brain: brainSpec.id,
            brainName: brainSpec.name,
            provider: orchRes.providerId,
            model: orchRes.modelId,
            routeMs: route.routeMs,
            firstTokenMs: orchRes.ttftMs ?? totalMs,
            totalMs,
            estimatedCostInr: orchRes.estimatedCostInr,
            estimatedCostUsd: orchRes.estimatedCostUsd,
            failoverChain: orchRes.failoverChain,
            failoverReason: orchRes.failoverReason,
            cacheHit: false,
            fastPath: false,
            fallbackUsed: orchRes.usedFailover,
            privacyBlocked: false,
            memoryRetrievalMs: context.retrievalMs,
          });
          res.end();
          return;
        }
        if (orchRes.privacyBlocked || orchRes.budgetBlocked || !apiKey) {
          throw new Error(orchRes.errorMessage || 'No eligible provider available.');
        }
      }

      const result = await streamOpenRouterV2({
        brain: { ...brainSpec, systemPrompt: context.systemPrompt },
        task: route.task,
        message: message.slice(0, 6000),
        history,
        apiKey,
        isPrivate: privacyEval.level === 'private',
        privateApproved,
        useCache,
        signal: abortController.signal,
        onToken: (delta) => {
          fullAssistantText += delta;
          sendEvent('token', { delta });
        },
      });

      const totalMs = Number((performance.now() - totalStart).toFixed(2));
      if (!privateMode && fullAssistantText.trim()) {
        appendP3Message({
          conversationId,
          userId,
          role: 'assistant',
          content: fullAssistantText,
          brainId: result.brain,
          privacyLevel: privacyEval.level,
          deviceId,
        });
        void runMemoryKeeperAfterTurn({ userId, userMessage: message, conversationId, deviceId }).catch(() => {});
        compressRollingConversationSummary(userId, conversationId, { deviceId });
      }

      recordLatency({
        task: route.task,
        brain: result.brain,
        model: result.model,
        routeMs: route.routeMs,
        firstTokenMs: result.firstTokenMs,
        totalMs,
        cacheHit: result.cacheHit,
        cacheSource: result.cacheSource,
        fastPath: false,
        fallbackUsed: result.fallbackUsed,
        error: null,
      });
      recordBrainExecution({
        brainId: result.brain as typeof brainSpec.id,
        modelId: result.model,
        tier: result.model.startsWith('local:') ? 'local' : route.escalation ? 'paid' : 'free',
        latencyMs: totalMs,
        ok: true,
      });

      sendEvent('done', {
        task: route.task,
        brain: result.brain,
        brainName: brainSpec.name,
        model: result.model,
        routeMs: route.routeMs,
        firstTokenMs: result.firstTokenMs,
        totalMs,
        cacheHit: result.cacheHit,
        cacheSource: result.cacheSource,
        fastPath: false,
        fallbackUsed: result.fallbackUsed,
        privacyBlocked: result.privacyBlocked ?? false,
        attempts: result.attempts,
        memoryRetrievalMs: context.retrievalMs,
      });
    } catch (err) {
      const totalMs = Number((performance.now() - totalStart).toFixed(2));
      const errMsg = err instanceof Error ? err.message : 'Streaming failed.';
      recordLatency({
        task: route.task,
        brain: route.brain,
        model: brainSpec.primaryModel,
        routeMs: route.routeMs,
        firstTokenMs: 0,
        totalMs,
        cacheHit: false,
        cacheSource: 'none',
        fastPath: false,
        fallbackUsed: false,
        error: errMsg,
      });
      recordBrainExecution({
        brainId: route.brain,
        modelId: brainSpec.primaryModel,
        tier: 'free',
        latencyMs: totalMs,
        ok: false,
      });
      logAuditEvent({
        level: 'error',
        category: 'stream',
        message: `Stream error for ${route.brain}: ${errMsg}`,
        meta: { task: route.task, totalMs },
      });
      sendEvent('error', { error: errMsg });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  app.get('/api/v2/latency', (req, res) => {
    const limit = Number(req.query.limit ?? 50);
    res.json({
      ok: true,
      summary: getLatencySummary(Number.isFinite(limit) ? limit : 50),
      cache: getResponseCacheStats(),
    });
  });

  app.delete('/api/v2/latency', (_req, res) => {
    clearLatencyMetrics();
    res.json({ ok: true });
  });

  app.delete('/api/v2/cache', (_req, res) => {
    clearResponseCache();
    logAuditEvent({
      level: 'info',
      category: 'cache',
      message: 'Cleared in-memory and SQLite response cache.',
      meta: {},
    });
    res.json({ ok: true });
  });

  app.get('/api/v2/logs', (req, res) => {
    const limit = Number(req.query.limit ?? 100);
    const category = typeof req.query.category === 'string' && req.query.category.trim()
      ? req.query.category.trim()
      : undefined;
    res.json({
      ok: true,
      logs: getAuditLogs(Number.isFinite(limit) ? limit : 100, category),
    });
  });

  app.post('/api/v2/openrouter/test', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const candidate =
      typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : resolvePhase1OpenRouterKey(req);
    const result = await testOpenRouterKey(candidate);
    res.json(result);
  });

  app.get('/api/v2/vault/status', (_req, res) => {
    res.json({ ok: true, vault: getVaultStatus() });
  });

  app.post('/api/v2/vault/init', (req, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const openRouterApiKey =
      typeof body.openRouterApiKey === 'string' ? body.openRouterApiKey.trim() : '';
    const neonDatabaseUrl =
      typeof body.neonDatabaseUrl === 'string' ? body.neonDatabaseUrl.trim() : '';
    if (openRouterApiKey && !/^sk-or-/i.test(openRouterApiKey)) {
      res.status(400).json({
        ok: false,
        error: 'OpenRouter API key must start with "sk-or-". Check that you did not paste your Neon URL in the OpenRouter field.',
      });
      return;
    }
    if (neonDatabaseUrl && !/^postgres(?:ql)?:\/\//i.test(neonDatabaseUrl)) {
      res.status(400).json({
        ok: false,
        error: 'Neon PostgreSQL URL must start with "postgresql://".',
      });
      return;
    }
    const existingOr = credentialVault.getSecret(scopeKey, 'openrouter') || '';
    const { status, recoveryPhrase, bundle } = initializeVault({
      openRouterApiKey: openRouterApiKey || (/^sk-or-/i.test(existingOr) ? existingOr : ''),
      neonDatabaseUrl,
    });
    if (openRouterApiKey) {
      credentialVault.setSecret(scopeKey, 'openrouter', openRouterApiKey);
      neuralRequestManager.resetState();
    }
    logAuditEvent({
      level: 'info',
      category: 'vault',
      message: 'Initialized AES-256-GCM encrypted vault and issued one-time recovery phrase.',
      meta: { version: status.version, hasOpenRouterKey: status.hasOpenRouterKey, hasNeonUrl: status.hasNeonUrl },
    });
    // Recovery phrase is returned once here; never logged or stored
    res.json({ ok: true, vault: status, recoveryPhrase, encryptedBundle: bundle });
  });

  app.post('/api/v2/vault/encrypt-export', (_req, res) => {
    const bundle = loadVaultBundleFromDisk();
    if (!bundle) {
      res.status(404).json({ ok: false, error: 'Vault has not been initialized yet.' });
      return;
    }
    res.json({ ok: true, encryptedBundle: bundle });
  });

  app.post('/api/v2/vault/restore', (req, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const recoveryPhrase = typeof body.recoveryPhrase === 'string' ? body.recoveryPhrase : '';
    if (!recoveryPhrase.trim()) {
      res.status(400).json({ ok: false, error: 'Recovery phrase is required.' });
      return;
    }
    try {
      const externalBundle =
        body.encryptedBundle && typeof body.encryptedBundle === 'object'
          ? (body.encryptedBundle as EncryptedVaultBundle)
          : undefined;
      const result = restoreVault(recoveryPhrase, externalBundle);
      const restoredOr = getUnlockedSecret('openRouterApiKey');
      if (restoredOr) {
        credentialVault.setSecret(scopeKey, 'openrouter', restoredOr);
      }
      logAuditEvent({
        level: 'info',
        category: 'vault',
        message: 'Restored encrypted vault using recovery phrase.',
        meta: { version: result.status.version, hasOpenRouterKey: result.hasOpenRouterKey, hasNeonUrl: result.hasNeonUrl },
      });
      res.json({ ok: true, vault: result.status });
    } catch (err) {
      logAuditEvent({
        level: 'warn',
        category: 'vault',
        message: 'Vault restore failed due to invalid recovery phrase or bundle.',
        meta: {},
      });
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to restore vault.',
      });
    }
  });

  app.post('/api/v2/vault/rotate', (req, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const openRouterApiKey =
        typeof body.openRouterApiKey === 'string' && body.openRouterApiKey.trim()
          ? body.openRouterApiKey.trim()
          : undefined;
      const neonDatabaseUrl =
        typeof body.neonDatabaseUrl === 'string' && body.neonDatabaseUrl.trim()
          ? body.neonDatabaseUrl.trim()
          : undefined;
      const recoveryPhraseInput =
        typeof body.recoveryPhrase === 'string' && body.recoveryPhrase.trim()
          ? body.recoveryPhrase.trim()
          : undefined;

      if (openRouterApiKey && !/^sk-or-/i.test(openRouterApiKey)) {
        res.status(400).json({
          ok: false,
          error: 'OpenRouter API key must start with "sk-or-". Check that you did not paste your Neon URL in the OpenRouter field.',
        });
        return;
      }
      if (neonDatabaseUrl && !/^postgres(?:ql)?:\/\//i.test(neonDatabaseUrl)) {
        res.status(400).json({
          ok: false,
          error: 'Neon PostgreSQL URL must start with "postgresql://".',
        });
        return;
      }

      const { status, recoveryPhrase, bundle } = rotateVaultKey({
        openRouterApiKey,
        neonDatabaseUrl,
        recoveryPhrase: recoveryPhraseInput,
      });
      if (openRouterApiKey) {
        credentialVault.setSecret(scopeKey, 'openrouter', openRouterApiKey);
        neuralRequestManager.resetState();
      }
      logAuditEvent({
        level: 'info',
        category: 'vault',
        message: 'Rotated AES-256-GCM vault master key and recovery phrase.',
        meta: { version: status.version },
      });
      res.json({ ok: true, vault: status, recoveryPhrase, encryptedBundle: bundle });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Key rotation failed.',
      });
    }
  });

  // =========================================================================
  // PHASE 2 V2 VOICE API: Metallic DSP Presets, Fast-Path Commands,
  // Speculative Routing, 7-Stage Voice Latency Profiler
  // =========================================================================

  app.get('/api/v2/voice/settings', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    res.json({ ok: true, settings: loadVoiceSettings(scopeKey) });
  });

  app.put('/api/v2/voice/settings', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<PersistentVoiceSettings>;
    const saved = saveVoiceSettings(scopeKey, body);
    pushConfigToAudioEngine({
      language: saved.language,
      micDeviceId: saved.micDeviceId,
      wakeWordSensitivity: saved.wakeWordSensitivity,
      wakeWordPhrases: saved.wakeWordPhrases,
      customWakeModelPath: saved.customWakeModelPath,
      vadEndWindowMs: saved.vadEndWindowMs,
      useCuda: saved.useCuda,
      whisperModel: saved.whisperModel,
    });
    res.json({ ok: true, settings: saved });
  });

  app.get('/api/v2/voice/dsp/presets', (_req, res) => {
    res.json({ ok: true, presets: METALLIC_PRESETS });
  });

  app.post('/api/v2/voice/dsp/preview', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const params = sanitizeDspParams((body.dsp as Record<string, unknown>) ?? {});
    const sampleRate = 24000;
    const dry = synthesizeTestSpeechPcm(sampleRate, 0.9);
    const wet = processMetallicDspBuffer(dry, sampleRate, params);
    const wav = encodePcmToWav(wet, sampleRate);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(wav));
  });

  app.get('/api/v2/voice/commands', (_req, res) => {
    res.json({ ok: true, commands: listFastPathCommands() });
  });

  app.post('/api/v2/voice/command', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      res.status(400).json({ ok: false, error: 'text is required.' });
      return;
    }
    const result = matchFastPathCommand(text.slice(0, 500));
    res.json({ ok: true, result });
  });

  app.post('/api/v2/voice/speculate', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const partial = typeof body.partial === 'string' ? body.partial.trim() : '';
    if (!partial) {
      res.status(400).json({ ok: false, error: 'partial transcript is required.' });
      return;
    }
    const fast = matchFastPathCommand(partial);
    if (fast.matched) {
      res.json({
        ok: true,
        speculative: {
          fastPath: true,
          command: fast,
          brain: 'fast_chat',
          routeMs: fast.execMs,
        },
      });
      return;
    }
    const route = await routeMessage({ message: partial.slice(0, 500), useLlmRouter: false });
    res.json({
      ok: true,
      speculative: {
        fastPath: route.fastPath,
        brain: route.brain,
        task: route.task,
        confidence: route.confidence,
        fallback: route.fallback,
        routeMs: route.routeMs,
      },
    });
  });

  app.get('/api/v2/voice/latency', (req, res) => {
    const limit = Number(req.query.limit ?? 30);
    res.json({
      ok: true,
      summary: getVoiceLatencySummary(Number.isFinite(limit) ? limit : 30),
    });
  });

  app.post('/api/v2/voice/latency', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const entry = recordVoiceLatency({
      kind: body.kind === 'fast_command' ? 'fast_command' : 'chat',
      language: typeof body.language === 'string' ? body.language.slice(0, 16) : 'auto',
      wakeMs: Number(body.wakeMs ?? 0),
      vadEndMs: Number(body.vadEndMs ?? 0),
      sttFinalMs: Number(body.sttFinalMs ?? 0),
      routeMs: Number(body.routeMs ?? 0),
      llmFirstTokenMs: Number(body.llmFirstTokenMs ?? 0),
      ttsFirstAudioMs: Number(body.ttsFirstAudioMs ?? 0),
      totalMs: Number(body.totalMs ?? 0),
      bargeInMs: typeof body.bargeInMs === 'number' ? body.bargeInMs : null,
    });
    res.json({ ok: true, entry });
  });

  app.delete('/api/v2/voice/latency', (_req, res) => {
    clearVoiceLatency();
    res.json({ ok: true });
  });

  // =========================================================================
  // PHASE 3 & 3.5 V2 API: Persistent Memory, Local Embeddings, Sync Engine,
  // Device Revocation, Offline Mode, Privacy Egress & Brain Usage Dashboard
  // =========================================================================

  const resolveP3UserId = (req: express.Request): string => getScopeFromReq(req) || 'local_workspace';

  app.get('/api/v2/brains/usage', (_req, res) => {
    res.json({ ok: true, dashboard: getBrainUsageDashboard() });
  });

  app.put('/api/v2/brains/paid-policy', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const policy = setPaidEscalationPolicy(
      body.paidEscalationEnabled === true,
      Number(body.spendCapUsd ?? 0),
    );
    logAuditEvent({
      level: 'info',
      category: 'safety',
      message: policy.paidEscalationEnabled
        ? `Paid escalation explicitly enabled (cap $${policy.spendCapUsd}).`
        : 'Paid escalation disabled — strict $0 budget enforced.',
      meta: policy,
    });
    res.json({ ok: true, ...policy });
  });

  app.get('/api/v2/memory', (req, res) => {
    const userId = resolveP3UserId(req);
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const typeRaw = typeof req.query.type === 'string' ? req.query.type : undefined;
    const validTypes = new Set<MemoryType>(['fact', 'preference', 'contact', 'episode', 'task']);
    const memoryType = typeRaw && validTypes.has(typeRaw as MemoryType) ? (typeRaw as MemoryType) : undefined;
    res.json({
      ok: true,
      privateMode: getP3PrivateMode(userId),
      counts: getP3Counts(userId),
      memories: listP3Memories({ userId, query, memoryType, limit: 300 }),
    });
  });

  app.post('/api/v2/memory', async (req, res) => {
    const userId = resolveP3UserId(req);
    if (getP3PrivateMode(userId)) {
      res.status(409).json({ ok: false, error: 'Private mode is active — memories are not being saved.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      res.status(400).json({ ok: false, error: 'content is required.' });
      return;
    }
    const scan = scanForForbiddenSecrets(content);
    if (scan.blocked) {
      res.status(400).json({
        ok: false,
        error: `Refused to store sensitive data (${scan.reasons.join(', ')}).`,
        reasons: scan.reasons,
      });
      return;
    }
    const validTypes = new Set<MemoryType>(['fact', 'preference', 'contact', 'episode', 'task']);
    const memoryType = validTypes.has(body.memoryType as MemoryType) ? (body.memoryType as MemoryType) : 'fact';
    const privacyLevel: PrivacyLevel =
      body.privacyLevel === 'private' || body.privacyLevel === 'public' ? body.privacyLevel : 'personal';
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t)) : [memoryType];
    const memory = createP3Memory({
      userId,
      memoryType,
      content: content.slice(0, 1200),
      tags,
      privacyLevel,
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : 'local-primary',
    });
    await indexMemoryEmbedding(memory, false);
    res.json({ ok: true, memory });
  });

  app.put('/api/v2/memory/:id', async (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (typeof body.content === 'string') {
      const scan = scanForForbiddenSecrets(body.content);
      if (scan.blocked) {
        res.status(400).json({ ok: false, error: `Refused to store sensitive data (${scan.reasons.join(', ')}).` });
        return;
      }
    }
    const updated = updateP3Memory(userId, req.params.id, {
      content: typeof body.content === 'string' ? body.content.slice(0, 1200) : undefined,
      tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t)) : undefined,
      importance: typeof body.importance === 'number' ? body.importance : undefined,
      privacyLevel:
        body.privacyLevel === 'public' || body.privacyLevel === 'personal' || body.privacyLevel === 'private'
          ? body.privacyLevel
          : undefined,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Memory not found.' });
      return;
    }
    await indexMemoryEmbedding(updated, false);
    res.json({ ok: true, memory: updated });
  });

  app.delete('/api/v2/memory/:id', (req, res) => {
    const userId = resolveP3UserId(req);
    const tombstoned = tombstoneP3Memory(userId, req.params.id);
    if (!tombstoned) {
      res.status(404).json({ ok: false, error: 'Memory not found.' });
      return;
    }
    res.json({ ok: true, deletedId: tombstoned.id, tombstone: true });
  });

  app.post('/api/v2/memory/search', async (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      res.status(400).json({ ok: false, error: 'query is required.' });
      return;
    }
    const topK = Number(body.topK ?? 5);
    const result = await searchMemoriesSemantic({
      userId,
      query,
      topK: Number.isFinite(topK) ? topK : 5,
      allowOllama: false,
    });
    res.json({ ok: true, ...result });
  });

  app.post('/api/v2/memory/forget-last', (req, res) => {
    const userId = resolveP3UserId(req);
    res.json({ ok: true, ...forgetLastMentionedMemory(userId) });
  });

  app.post('/api/v2/memory/extract', async (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text : '';
    const outcome = await runMemoryKeeperAfterTurn({
      userId,
      userMessage: text,
      useOllamaIfAvailable: true,
    });
    res.json({ ok: true, outcome });
  });

  app.get('/api/v2/memory/export', (req, res) => {
    const userId = resolveP3UserId(req);
    const bundle = exportP3UserData(userId);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="jarvis-memory-export.json"');
    res.send(JSON.stringify(bundle, null, 2));
  });

  app.post('/api/v2/memory/wipe', async (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (body.confirm !== 'WIPE') {
      res.status(400).json({ ok: false, error: 'Confirmation token { confirm: "WIPE" } is required.' });
      return;
    }
    const localDeleted = wipeP3UserData(userId);
    let remoteWiped = false;
    const adapter = resolveActiveSyncAdapter();
    if (adapter.kind === 'neon') {
      try {
        await adapter.wipeUser(userId);
        remoteWiped = true;
      } catch {
        remoteWiped = false;
      }
    }
    res.json({ ok: true, localDeleted, remoteWiped });
  });

  app.get('/api/v2/memory/private-mode', (req, res) => {
    res.json({ ok: true, privateMode: getP3PrivateMode(resolveP3UserId(req)) });
  });

  app.put('/api/v2/memory/private-mode', (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const user = setP3PrivateMode(userId, body.enabled === true);
    res.json({ ok: true, privateMode: user.privateMode });
  });

  app.get('/api/v2/sync/status', (req, res) => {
    const userId = resolveP3UserId(req);
    const adapter = resolveActiveSyncAdapter();
    res.json({
      ok: true,
      adapterKind: adapter.kind,
      counts: getP3Counts(userId),
      lastSyncLog: listP3SyncLog(userId, 20),
    });
  });

  app.post('/api/v2/sync/run', async (req, res) => {
    const userId = resolveP3UserId(req);
    const summary = await runMemorySync({ userId, fullPull: req.body?.fullPull === true });
    res.json({ ok: summary.ok, summary });
  });

  app.get('/api/v2/sync/log', (req, res) => {
    const userId = resolveP3UserId(req);
    res.json({
      ok: true,
      syncLog: listP3SyncLog(userId, 60),
      auditLog: listP3AuditLog(userId, 60),
    });
  });

  app.get('/api/v2/devices', (req, res) => {
    const userId = resolveP3UserId(req);
    let devices = listP3Devices(userId);
    if (devices.length === 0) {
      registerCurrentDevice(userId, 'local-primary', 'Primary Workspace Device', process.platform);
      devices = listP3Devices(userId);
    }
    res.json({ ok: true, devices });
  });

  app.post('/api/v2/devices/register', (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 80)
        : `dev-${Date.now()}`;
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : 'Linked Device';
    const platform = typeof body.platform === 'string' ? body.platform.slice(0, 40) : process.platform;
    const device = registerCurrentDevice(userId, deviceId, name, platform);
    res.json({ ok: true, device, devices: listP3Devices(userId) });
  });

  app.post('/api/v2/devices/:deviceId/revoke', (req, res) => {
    const userId = resolveP3UserId(req);
    const result = revokeDeviceAndRotateVault(userId, req.params.deviceId);
    if (!result.revokedDevice) {
      res.status(404).json({ ok: false, error: 'Device not found.' });
      return;
    }
    res.json({ ok: true, ...result });
  });

  app.get('/api/v2/offline/status', async (_req, res) => {
    const [hardware, runtimes] = await Promise.all([detectHardwareProfile(), probeLocalRuntimes()]);
    res.json({ ok: true, state: getOfflineState(), hardware, runtimes });
  });

  app.put('/api/v2/offline/mode', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const next = setOfflineMode({
      manualOffline: typeof body.manualOffline === 'boolean' ? body.manualOffline : undefined,
      networkOnline: typeof body.networkOnline === 'boolean' ? body.networkOnline : undefined,
      source: body.source === 'voice' || body.source === 'gesture' || body.source === 'auto_network' ? body.source : 'manual_ui',
    });
    res.json({ ok: true, state: next });
  });

  app.get('/api/v2/offline/hardware', async (_req, res) => {
    res.json({ ok: true, hardware: await detectHardwareProfile(true) });
  });

  app.get('/api/v2/offline/brains-matrix', async (_req, res) => {
    res.json({ ok: true, ...(await getOfflineBrainMatrix()) });
  });

  app.post('/api/v2/offline/chat', async (req, res) => {
    const userId = resolveP3UserId(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      res.status(400).json({ ok: false, error: 'query is required.' });
      return;
    }
    const result = await chatOfflineLocal({ userId, query });
    res.json({ ok: true, ...result });
  });

  app.get('/api/v2/privacy/status', (_req, res) => {
    res.json({
      ok: true,
      egress: getLastEgressStatus(),
      offline: getOfflineState(),
    });
  });

  // =========================================================================
  // Phase 4 — Policy Engine, Hash-Chain Audit Log, Kill Switch & PC Control
  // =========================================================================
  app.get('/api/v2/pc/policy', (_req, res) => {
    res.json({
      ok: true,
      matrix: getPermissionMatrix(),
      trustedActions: getTrustedActions(),
    });
  });

  app.put('/api/v2/pc/policy/trusted', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { trustedActions?: unknown };
    const list = Array.isArray(body.trustedActions) ? body.trustedActions.map(String) : [];
    const result = setTrustedActions(list);
    res.json({ ok: true, ...result, matrix: getPermissionMatrix() });
  });

  app.get('/api/v2/pc/audit', (req, res) => {
    const tierRaw = typeof req.query.tier === 'string' ? req.query.tier.toUpperCase() : '';
    const tier = tierRaw === 'SAFE' || tierRaw === 'ASK' || tierRaw === 'BLOCKED' ? (tierRaw as RiskTier) : undefined;
    const actionId = typeof req.query.actionId === 'string' && req.query.actionId.trim() ? req.query.actionId.trim() : undefined;
    const decRaw = typeof req.query.decision === 'string' ? req.query.decision.trim() : '';
    const validDec = new Set(['executed', 'awaiting_confirm', 'blocked', 'undone', 'failed', 'killed']);
    const decision = validDec.has(decRaw) ? (decRaw as HashChainAuditEntry['decision']) : undefined;
    const limit = Math.min(300, Math.max(1, Number(req.query.limit ?? 80) || 80));
    res.json({ ok: true, entries: listAuditChainEntries({ tier, actionId, decision, limit }) });
  });

  app.get('/api/v2/pc/audit/verify', (_req, res) => {
    res.json({ ok: true, ...verifyAuditChain() });
  });

  app.post('/api/v2/pc/audit/:seq/undo', async (req, res) => {
    const seq = Number(req.params.seq);
    if (!Number.isInteger(seq) || seq <= 0) {
      res.status(400).json({ ok: false, error: 'Invalid audit entry sequence number.' });
      return;
    }
    const result = await undoAuditEntry(seq);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/v2/pc/kill-switch', (_req, res) => {
    res.json({ ok: true, state: getKillSwitchState() });
  });

  app.post('/api/v2/pc/kill-switch/engage', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { source?: string; reason?: string };
    const srcRaw = String(body.source ?? 'api');
    const source = ['hotkey', 'voice', 'tray', 'ui', 'api'].includes(srcRaw)
      ? (srcRaw as 'hotkey' | 'voice' | 'tray' | 'ui' | 'api')
      : 'api';
    const state = engageKillSwitch(source, typeof body.reason === 'string' ? body.reason.slice(0, 160) : undefined);
    res.json({ ok: true, state });
  });

  app.post('/api/v2/pc/kill-switch/reset', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { by?: string };
    const state = resetKillSwitch(typeof body.by === 'string' ? body.by.slice(0, 40) : 'ui');
    res.json({ ok: true, state });
  });

  app.get('/api/v2/pc/tools', (_req, res) => {
    res.json({ ok: true, tools: OS_TOOL_REGISTRY });
  });

  app.post('/api/v2/pc/execute', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : '';
    if (!actionId) {
      res.status(400).json({ ok: false, error: 'actionId is required.' });
      return;
    }
    const inputs = body.inputs && typeof body.inputs === 'object' ? (body.inputs as Record<string, unknown>) : {};
    const srcRaw = String(body.source ?? 'user');
    const source = ['user', 'file', 'email', 'dm', 'webpage', 'screen'].includes(srcRaw)
      ? (srcRaw as 'user' | 'file' | 'email' | 'dm' | 'webpage' | 'screen')
      : 'user';
    const result = await executeOsAction({
      actionId,
      inputs,
      source,
      userConfirmed: body.userConfirmed === true,
    });
    res.status(result.policy.blocked ? 403 : 200).json(result);
  });

  app.get('/api/v2/pc/confirmations', (_req, res) => {
    res.json({ ok: true, confirmations: listPendingConfirmations(), plans: listPendingDryRunPlans() });
  });

  app.post('/api/v2/pc/confirmations/:id/confirm', async (req, res) => {
    const result = await confirmPendingAction(req.params.id);
    if (!result) {
      res.status(404).json({ ok: false, error: 'Confirmation request not found.' });
      return;
    }
    res.json(result);
  });

  app.post('/api/v2/pc/confirmations/:id/reject', (req, res) => {
    const removed = rejectPendingAction(req.params.id);
    res.json({ ok: removed });
  });

  app.post('/api/v2/pc/fast-command', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { text?: string };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      res.status(400).json({ ok: false, error: 'text is required.' });
      return;
    }
    const result = await tryCompoundOsFastPath(text);
    res.json({ ok: true, ...result });
  });

  app.get('/api/v2/pc/files/search', (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const subDir = typeof req.query.subDir === 'string' ? req.query.subDir : '';
      res.json({ ok: true, root: getFileSandboxRoot(), files: searchFilesNatural(q, subDir) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid path.' });
    }
  });

  app.post('/api/v2/pc/files/rename', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { fromRel?: string; toRel?: string };
    if (!body.fromRel || !body.toRel) {
      res.status(400).json({ ok: false, error: 'fromRel and toRel are required.' });
      return;
    }
    const result = renameFileWithUndo(String(body.fromRel), String(body.toRel));
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/v2/pc/files/preview-delete', (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { subDir?: string; olderThanDays?: number };
      const plan = previewDeleteOlderThan(String(body.subDir ?? 'Downloads'), Math.max(0, Number(body.olderThanDays ?? 30) || 30));
      res.json({ ok: true, plan });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid preview request.' });
    }
  });

  app.post('/api/v2/pc/files/preview-sort', (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { subDir?: string };
      const plan = previewAutoSortDownloads(String(body.subDir ?? 'Downloads'));
      res.json({ ok: true, plan });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid sort preview.' });
    }
  });

  app.get('/api/v2/pc/files/plans', (_req, res) => {
    res.json({ ok: true, plans: listPendingDryRunPlans() });
  });

  app.post('/api/v2/pc/files/plans/:planId/confirm', (req, res) => {
    const result = executeConfirmedDryRunPlan(req.params.planId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/v2/pc/files/watcher', (_req, res) => {
    res.json({ ok: true, ...getFileWatcherEvents() });
  });

  app.post('/api/v2/pc/files/watcher', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { enabled?: boolean };
    if (body.enabled) {
      res.json({ ok: true, ...startFileWatcher() });
    } else {
      stopFileWatcher();
      res.json({ ok: true, watching: false });
    }
  });

  app.get('/api/v2/pc/macros', (_req, res) => {
    res.json({ ok: true, macros: listMacros() });
  });

  app.post('/api/v2/pc/macros', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { name?: string; steps?: MacroStep[] };
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Untitled Macro';
    const steps = Array.isArray(body.steps) ? body.steps : [];
    const macro = saveMacro(name, steps);
    res.json({ ok: true, macro });
  });

  app.delete('/api/v2/pc/macros/:id', (req, res) => {
    res.json({ ok: deleteMacro(req.params.id) });
  });

  app.post('/api/v2/pc/macros/:id/replay', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { userConfirmed?: boolean };
    const result = await replayMacro({ macroId: req.params.id, userConfirmed: body.userConfirmed === true });
    res.status(result.ok || result.haltedByKillSwitch ? 200 : 400).json(result);
  });

  app.post('/api/v2/pc/screen/read', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { elements?: Array<{ role: string; text: string }> };
    const elements = Array.isArray(body.elements) ? body.elements.slice(0, 50) : [];
    res.json({ ok: true, treatAsDataOnly: true, elements: readActiveWindowTreeSafe(elements) });
  });

  app.get('/api/v2/pc/system/metrics', (_req, res) => {
    res.json({ ok: true, metrics: getLiveSystemMetrics() });
  });

  app.get('/api/v2/pc/system/diagnose', (_req, res) => {
    res.json({ ok: true, ...diagnoseSlowLaptop() });
  });

  app.get('/api/v2/pc/clipboard', (_req, res) => {
    res.json({ ok: true, items: getClipboardHistory() });
  });

  app.post('/api/v2/pc/clipboard', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { text?: string };
    const item = addClipboardEntry(typeof body.text === 'string' ? body.text : '');
    res.json({ ok: true, item });
  });

  app.get('/api/v2/pc/notifications', (_req, res) => {
    res.json({ ok: true, ...summarizeNotifications() });
  });

  app.post('/api/v2/pc/notifications', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { app?: string; title?: string; body?: string };
    const item = pushNotification({
      app: String(body.app ?? 'System'),
      title: String(body.title ?? ''),
      body: String(body.body ?? ''),
    });
    res.json({ ok: true, item, guarded: guardUntrustedData({ source: 'notification', content: `${item.title} ${item.body}` }).injectionDetected });
  });

  app.post('/api/v2/pc/dev/run', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { binary?: string; args?: unknown; userConfirmed?: boolean };
    const binary = String(body.binary ?? '').trim();
    const args = Array.isArray(body.args) ? body.args.map(String) : [];
    const result = await runSafeDevTool({ binary, args, userConfirmed: body.userConfirmed === true });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/v2/pc/presence', (_req, res) => {
    res.json({ ok: true, ...getPresenceState() });
  });

  app.post('/api/v2/pc/presence', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { status?: string; source?: string };
    const status = body.status === 'away' ? 'away' : 'active';
    res.json({ ok: true, ...emitPresenceEvent(status, String(body.source ?? 'api')) });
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

  mountPhase5Routes(app);
  mountPhase6Routes(app);
  mountProviderRoutes(app);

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

  // Non-blocking startup/weekly $0 OpenRouter model discovery
  void discoverFreeOpenRouterModels({ force: false }).catch(() => {});

  const server = http.createServer(app);
  attachAudioEngineBridge(server);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`VISION server listening on http://localhost:${PORT} (ElevenLabs + local STT bridge ready)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
