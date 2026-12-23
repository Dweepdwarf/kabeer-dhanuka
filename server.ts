import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkNeonHealth,
  createEphemeralNeonPool,
  createPool,
  reconfigureNeonPool,
  registerNeonUrlProvider,
  sanitizeDatabaseError,
  validateNeonConnectionUrl,
} from './src/db/index.ts';
import {
  buildUnifiedVisionSystemPrompt,
  getCentralModelConfig,
  getProviderRoutingPolicy,
  hydrateModelConfigFromSnapshot,
  NVIDIA_DIRECT_BASE_URL,
  NVIDIA_DIRECT_DEFAULT_MODEL_ID,
  type PersistedModelConfigShape,
  setModelConfigPersistenceHandler,
  updateCentralModelConfig,
  updateProviderRoutingPolicy,
  VISION_CENTRAL_MODEL_ID,
  VISION_EMOTIONS_22,
  VISION_IDENTITY_PROFILE,
} from './src/config/visionModelConfig.ts';
import {
  callVisionUnifiedModel,
  cancelQueuedRequests,
  checkCentralModelAvailability,
  getApiHealthSnapshot,
  getCachedNvidiaModels,
  getCachedOpenRouterCatalogCount,
  getProviderHealthSnapshot,
  getQueueSnapshot,
  listOpenRouterCatalogModels,
  NEMOTRON_BUSY_MESSAGE,
  redactPotentialSecrets,
  resetProviderHealth,
  testNvidiaDirectConnection,
  type VisionMediaAttachment,
  VisionApiError,
} from './src/services/visionUnifiedClient.ts';
import {
  deleteOllamaModel,
  getDualBrainConfig,
  getLocalRuntimeHealth,
  isValidLocalModelTag,
  matchModelsInCatalog,
  RECOMMENDED_OFFLINE_MODEL,
  runLocalOfflineChat,
  updateDualBrainConfig,
} from './src/services/aiEngine/dualBrainService.ts';
import {
  executeVisionTool,
  listVisionTools,
} from './src/services/visionToolExecutor.ts';
import {
  createStreamingReplyFilter,
  detectLocalEmotionSignal,
  extractCleanAssistantReply,
  sanitizeConversationHistory,
  sanitizeForSpeech,
} from './src/services/responseSanitizer.ts';
import { mountEducationRoutes } from './src/services/education/educationRoutes.ts';
import { loadEducationState } from './src/services/education/educationStore.ts';
import { mountCognitiveRoutes } from './src/services/cognitive/cognitiveRoutes.ts';
import {
  loadCognitiveState,
  registerCognitiveSyncListener,
} from './src/services/cognitive/cognitiveStore.ts';
import {
  completeCognitiveTurn,
  processIncomingCognitiveTurn,
  type LiveSystemIntrospection,
} from './src/services/cognitive/cognitiveCore.ts';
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
  buildConversationalNotificationSummary,
  diagnoseSlowLaptop,
  dismissNotification,
  emitPresenceEvent,
  getClipboardHistory,
  getLiveSystemMetrics,
  getNotificationPreferences,
  getPresenceState,
  listUnifiedNotifications,
  markNotificationRead,
  pushNotification,
  runSafeDevTool,
  summarizeNotifications,
  updateNotificationPreferences,
  type NotificationPreferences,
  type NotificationSource,
} from './src/services/pcControl/systemMonitor.ts';
import { fetchNewsHeadlines } from './src/services/newsFeed.ts';
import {
  performWebSearch,
  readWebpageSafely,
} from './src/services/research/webSearchService.ts';
import { fetchNewsIntelligence } from './src/services/research/newsIntelligenceService.ts';
import {
  analyzeResearchPaper,
  getExternalDiscoveryLinks,
  searchAcademicPapers,
} from './src/services/research/academicResearchService.ts';
import { runResearchInvestigation } from './src/services/research/researchAgent.ts';
import { discoverProducts } from './src/services/research/shoppingDiscoveryService.ts';
import {
  clearFreeSearchCaches,
  extractWithFreeSearch,
  getFreeSearchPublicStatus,
  isFreeSearchConfigured,
  listFreeSearchEngines,
  probeFreeSearchHealth,
  searchFreeSearchNews,
  testFreeSearchConnection,
  validateCustomHeaderName,
  validateFreeSearchBaseUrl,
} from './src/services/research/freeSearchProvider.ts';
import {
  buildLiveSearchSystemBlock,
  buildSearchUnavailableSystemBlock,
  detectChatSearchIntent,
  newsItemsToChatSources,
  papersToChatSources,
  shouldRunLiveSearch,
  toLiveChatSources,
  type LiveChatSource,
} from './src/services/research/liveSearchContext.ts';
import {
  getHealthSummaryMeta,
  getProviderHealthList,
} from './src/services/research/providerHealthService.ts';
import {
  createResearchCollection,
  deleteResearchCollection,
  deleteResearchSource,
  exportCitationsBundle,
  getResearchVaultSnapshot,
  recordInvestigation,
  recordSearchHistory,
  saveResearchSource,
  searchOfflineVault,
  updateResearchSource,
} from './src/services/research/researchVaultStore.ts';
import type {
  AcademicSearchQuery,
  CitationFormat,
  SearchCategory,
  SearchProviderId,
} from './src/services/research/researchTypes.ts';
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
  classifyPayloadPrivacy,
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
  DEFAULT_ELEVENLABS_VOICE_ID,
  listElevenLabsVoices,
  sanitizeElevenLabsVoiceId,
  streamElevenLabsTts,
  transcribeAudioWithElevenLabs,
  verifyElevenLabsKey,
} from './src/services/voice/elevenLabsService.ts';
import {
  synthesizeWithFallback,
  TtsUnavailableError,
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
  clearVaultNeonUrl,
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
  upsertLocalRecord,
  listLocalRecords,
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
  requireHostedAuthOrLocal,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { validateChatRequest } from './src/services/chatHelpers.ts';
import {
  clearPersistedNeonUrl,
  clearScopeCredentials,
  credentialVault,
  deletePersistedFreeSearchApiKeyOnly,
  deletePersistedFreeSearchConfig,
  exportNonSecretConfig,
  getStorageModeInfo,
  getUserAiPreferences,
  loadPersistedFreeSearchConfig,
  loadPersistedNeonUrl,
  resolveScopeKey,
  savePersistedFreeSearchConfig,
  savePersistedNeonUrl,
  updateUserAiPreferences,
  type StoredFreeSearchAuthScheme,
} from './src/services/credentialStore.ts';
import cookieParser from 'cookie-parser';
import {
  ALL_CREDENTIAL_PROVIDERS,
  type CredentialProviderId,
} from './src/services/credentialVaultContract.ts';
import { mountPhase5Routes } from './src/services/phase5/serverRoutes.ts';
import {
  mountUniversalIntegrationsRoutes,
  testExternalCredential,
} from './src/services/integrations/universalIntegrations.ts';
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

// Server-only persistence for central model config & provider routing policy
const MODEL_CONFIG_FILE = path.resolve(process.cwd(), '.data', 'vision-model-config.json');
try {
  if (fs.existsSync(MODEL_CONFIG_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(MODEL_CONFIG_FILE, 'utf8')) as PersistedModelConfigShape;
    hydrateModelConfigFromSnapshot(parsed);
  }
} catch {
  // Non-fatal: fall back to default/env model config
}
setModelConfigPersistenceHandler((snapshot) => {
  const dir = path.dirname(MODEL_CONFIG_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${MODEL_CONFIG_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, MODEL_CONFIG_FILE);
});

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
      req.path === '/api/voice/custom-voice/recordings' ||
      req.path === '/api/voice/stt' ||
      req.path === '/api/v2/education/documents/upload'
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
    const nvidiaStatus = credentialVault.getStatus(scopeKey, 'nvidia');
    const elevenLabsStatus = credentialVault.getStatus(scopeKey, 'elevenlabs');
    const voiceIdStatus = credentialVault.getStatus(scopeKey, 'elevenlabs_voice_id');
    const voiceSettings = loadVoiceSettings(scopeKey);
    const effectiveVoiceId = sanitizeElevenLabsVoiceId(
      credentialVault.getSecret(scopeKey, 'elevenlabs_voice_id') ||
        voiceSettings.elevenLabsVoiceId ||
        DEFAULT_ELEVENLABS_VOICE_ID,
    );
    const prefs = getUserAiPreferences(scopeKey);
    const localAudioEngine = getLocalAudioEngineStatus();
    const policy = getProviderRoutingPolicy();
    const nvidiaReady = nvidiaStatus.configured && policy.nvidiaEnabled;
    const openRouterReady = openRouterStatus.configured && policy.openrouterEnabled;
    const activeProvider: 'nvidia' | 'openrouter' | null =
      policy.primaryProvider === 'nvidia'
        ? nvidiaReady
          ? 'nvidia'
          : openRouterReady
            ? 'openrouter'
            : null
        : openRouterReady
          ? 'openrouter'
          : nvidiaReady
            ? 'nvidia'
            : null;
    const activeModel =
      activeProvider === 'nvidia'
        ? policy.nvidiaModelId
        : activeProvider === 'openrouter'
          ? policy.openrouterModelId
          : policy.primaryProvider === 'nvidia'
            ? policy.nvidiaModelId
            : policy.openrouterModelId;

    const notes = elevenLabsStatus.configured
      ? 'ElevenLabs is the exclusive TTS provider (Flash v2.5 for EN/HI, v3 for UR/AS) and backs server-side STT fallback.'
      : 'ElevenLabs API key is not configured. Add it in Settings → Security & Connections → API Keys to enable voice generation.';

    res.json({
      ok: true,
      nvidiaConfigured: nvidiaStatus.configured,
      nvidiaSource: nvidiaStatus.source,
      openRouterConfigured: openRouterStatus.configured,
      openRouterSource: openRouterStatus.source,
      elevenLabsConfigured: elevenLabsStatus.configured,
      elevenLabsSttAvailable: elevenLabsStatus.configured,
      elevenLabsSource: elevenLabsStatus.source,
      elevenLabsVoiceId: effectiveVoiceId,
      elevenLabsVoiceIdSource: voiceIdStatus.source,
      elevenLabsFastModel: voiceSettings.elevenLabsFastModel || DEFAULT_ELEVENLABS_FAST_MODEL,
      elevenLabsMultilingualModel:
        voiceSettings.elevenLabsMultilingualModel || DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
      fallbackChain: ['elevenlabs'],
      pythonTtsReady: false,
      pythonTtsLoaded: false,
      pythonTtsEngine: 'disabled',
      pythonTtsModels: [],
      nativeTtsReady: elevenLabsStatus.configured,
      nativeTtsLoaded: elevenLabsStatus.configured,
      nativeTtsInstalled: elevenLabsStatus.configured,
      nativeTtsEngine: 'elevenlabs',
      nativeVoiceProfileId: prefs.nativeVoiceProfileId,
      defaultSpeakingStyle: prefs.defaultSpeakingStyle,
      localAudioEngine,
      chatConfigured: Boolean(activeProvider),
      chatProvider: activeProvider,
      chatModel: activeModel,
      fallbackModel:
        activeProvider === 'nvidia' && openRouterReady
          ? policy.openrouterModelId
          : activeProvider === 'openrouter' && nvidiaReady
            ? policy.nvidiaModelId
            : null,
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
    if (removed.includes('elevenlabs_voice_id')) {
      saveVoiceSettings(scopeKey, { elevenLabsVoiceId: DEFAULT_ELEVENLABS_VOICE_ID });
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
        error: 'Invalid OpenRouter API key format. Expected a key starting with "sk-or-".',
      });
      return;
    }
    if (provider === 'nvidia' && (/^sk-or-/i.test(apiKey) || /^postgres(ql)?:\/\//i.test(apiKey))) {
      res.status(400).json({
        code: 'INVALID_API_KEY',
        error: 'Invalid NVIDIA Direct API key format. Expected an NVIDIA Build key (usually starting with "nvapi-").',
      });
      return;
    }
    if (provider === 'elevenlabs_voice_id' && !/^[a-zA-Z0-9_-]{4,64}$/.test(apiKey)) {
      res.status(400).json({
        code: 'INVALID_VOICE_ID',
        error: 'Invalid ElevenLabs Voice ID format. Expected 4–64 alphanumeric, hyphen, or underscore characters.',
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
      } else if (provider === 'nvidia') {
        const nvRes = await testNvidiaDirectConnection(apiKey);
        if (!nvRes.ok) {
          res.status(nvRes.httpStatus === 401 ? 401 : nvRes.httpStatus === 403 ? 403 : 502).json({
            code: nvRes.httpStatus === 401 ? 'AUTH_FAILED' : 'PROVIDER_ERROR',
            error: nvRes.error || 'Unable to verify NVIDIA Direct API key.',
            verified: false,
          });
          return;
        }
        verification = {
          ok: true,
          info: {
            provider: 'nvidia',
            modelId: nvRes.modelId,
            modelAvailable: nvRes.modelAvailable,
            latencyMs: nvRes.latencyMs,
            modelsCount: nvRes.models.length,
          },
        };
      } else if (provider !== 'elevenlabs_voice_id') {
        const extRes = await testExternalCredential(scopeKey, provider, apiKey);
        if (!extRes.ok) {
          res.status(extRes.httpStatus).json({
            code: extRes.httpStatus === 401 ? 'AUTH_FAILED' : 'PROVIDER_ERROR',
            error: extRes.message,
            verified: false,
          });
          return;
        }
        verification = { ok: true, info: { message: extRes.message, latencyMs: extRes.latencyMs, ...(extRes.meta ?? {}) } };
      } else {
        verification = { ok: true };
      }
    }

    try {
      credentialVault.setSecret(scopeKey, provider, apiKey);
      if (provider === 'openrouter') {
        neuralRequestManager.resetState();
        clearProviderCooldowns(scopeKey, 'openrouter');
      } else if (provider === 'nvidia') {
        resetProviderHealth('nvidia');
      } else if (provider === 'elevenlabs_voice_id') {
        saveVoiceSettings(scopeKey, { elevenLabsVoiceId: apiKey });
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
    if (provider === 'nvidia') {
      resetProviderHealth('nvidia');
    } else if (provider === 'openrouter') {
      resetProviderHealth('openrouter');
    }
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

    if (provider === 'elevenlabs_voice_id') {
      const elKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
      if (!elKey) {
        res.status(503).json({
          ok: false,
          provider: 'elevenlabs_voice_id',
          error: 'Save your ElevenLabs API key first to verify this Voice ID against ElevenLabs.',
        });
        return;
      }
      const voicesRes = await listElevenLabsVoices(elKey);
      if (!voicesRes.ok) {
        if (!suppliedKey) {
          credentialVault.recordVerification(scopeKey, 'elevenlabs_voice_id', false, voicesRes.message);
        }
        res.status(voicesRes.status).json({
          ok: false,
          provider: 'elevenlabs_voice_id',
          error: voicesRes.message,
        });
        return;
      }
      const match = voicesRes.voices.find((v) => v.voiceId === keyToTest);
      const ok = Boolean(match);
      const message = match
        ? `Voice ID verified: ${match.name}${match.accent ? ` (${match.accent})` : ''}.`
        : `Voice ID "${keyToTest}" was not found in your ElevenLabs account voices.`;
      if (!suppliedKey) {
        credentialVault.recordVerification(scopeKey, 'elevenlabs_voice_id', ok, ok ? null : message);
      }
      if (!ok) {
        res.status(404).json({ ok: false, provider: 'elevenlabs_voice_id', error: message });
        return;
      }
      res.json({
        ok: true,
        provider: 'elevenlabs_voice_id',
        message,
        voice: match,
        status: credentialVault.getStatus(scopeKey, 'elevenlabs_voice_id'),
      });
      return;
    }

    if (provider === 'nvidia') {
      const nvRes = await testNvidiaDirectConnection(keyToTest);
      if (!suppliedKey) {
        credentialVault.recordVerification(
          scopeKey,
          'nvidia',
          nvRes.ok,
          nvRes.ok ? null : (nvRes.error ?? 'Connection test failed.'),
        );
      }
      if (!nvRes.ok) {
        res.status(nvRes.httpStatus === 401 ? 401 : nvRes.httpStatus === 403 ? 403 : 502).json({
          ok: false,
          provider: 'nvidia',
          error: nvRes.error || 'NVIDIA Direct connection test failed.',
          latencyMs: nvRes.latencyMs,
        });
        return;
      }
      res.json({
        ok: true,
        provider: 'nvidia',
        info: {
          modelId: nvRes.modelId,
          modelAvailable: nvRes.modelAvailable,
          latencyMs: nvRes.latencyMs,
          models: nvRes.models,
        },
        status: credentialVault.getStatus(scopeKey, 'nvidia'),
      });
      return;
    }

    if (provider !== 'openrouter') {
      const extRes = await testExternalCredential(scopeKey, provider, keyToTest);
      if (!suppliedKey) {
        credentialVault.recordVerification(
          scopeKey,
          provider,
          extRes.ok,
          extRes.ok ? null : extRes.message,
        );
      }
      if (!extRes.ok) {
        res.status(extRes.httpStatus).json({
          ok: false,
          provider,
          error: extRes.message,
          latencyMs: extRes.latencyMs,
        });
        return;
      }
      res.json({
        ok: true,
        provider,
        message: extRes.message,
        latencyMs: extRes.latencyMs,
        meta: extRes.meta ?? null,
        status: credentialVault.getStatus(scopeKey, provider),
      });
      return;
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

      const voiceSettings = loadVoiceSettings(scopeKey);
      const elevenLabsApiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
      const lockedVoiceId = sanitizeElevenLabsVoiceId(
        credentialVault.getSecret(scopeKey, 'elevenlabs_voice_id') ||
          voiceSettings.elevenLabsVoiceId,
      );
      const gwRes = await synthesizeWithFallback({
        text: body.text,
        preferredEngine: 'elevenlabs',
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
        userEmotion:
          typeof body.userEmotion === 'string' ? (body.userEmotion as EmotionKey) : undefined,
        emotionalDeliveryEnabled:
          typeof body.emotionalDeliveryEnabled === 'boolean'
            ? body.emotionalDeliveryEnabled
            : true,
        languagePref:
          body.language === 'en-GB' || body.language === 'en-IN' || body.language === 'hi-IN' || body.language === 'ur-PK' || body.language === 'as-IN'
            ? body.language
            : langPref,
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
      res.setHeader('X-Vision-Fallback-Used', 'false');
      res.setHeader('X-Jarvis-Synth-Ms', String(gwRes.ttfbMs));
      res.setHeader('Content-Type', gwRes.contentType);
      res.flushHeaders?.();
      const reader = gwRes.stream.getReader();
      while (!abortController.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) res.write(Buffer.from(value));
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) return;
      if (err instanceof TtsUnavailableError) {
        res.status(err.httpStatus).json({
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(502).json({
        code: 'ELEVENLABS_UNAVAILABLE',
        error: err instanceof Error ? err.message : 'ElevenLabs voice synthesis failed.',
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
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    const text = sanitizeForSpeech(rawText);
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

      const preferredEngine: TtsEngineId = 'elevenlabs';

      // Always enforce the single locked ElevenLabs Voice ID across all 22 brains
      const lockedVoiceId = sanitizeElevenLabsVoiceId(
        typeof body.elevenLabsVoiceId === 'string' && body.elevenLabsVoiceId.trim()
          ? body.elevenLabsVoiceId
          : credentialVault.getSecret(scopeKey, 'elevenlabs_voice_id') ||
            voiceSettings.elevenLabsVoiceId,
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
        hinglishSwitching:
          typeof body.hinglishSwitching === 'boolean'
            ? body.hinglishSwitching
            : voiceSettings.hinglishSwitching,
        speed: typeof body.speed === 'number' ? body.speed : voiceSettings.speakingSpeed,
        expressiveness: typeof body.expressiveness === 'number' ? body.expressiveness : undefined,
        intensity: typeof body.intensity === 'number' ? body.intensity : undefined,
        stability: typeof body.stability === 'number' ? body.stability : voiceSettings.stability,
        similarityBoost:
          typeof body.similarityBoost === 'number'
            ? body.similarityBoost
            : voiceSettings.similarityBoost,
        styleExaggeration:
          typeof body.styleExaggeration === 'number'
            ? body.styleExaggeration
            : voiceSettings.styleExaggeration,
        useSpeakerBoost:
          typeof body.speakerBoost === 'boolean'
            ? body.speakerBoost
            : voiceSettings.speakerBoost,
        brainId: typeof body.brainId === 'string' ? body.brainId.slice(0, 64) : undefined,
        abortSignal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) return;

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Vision-Engine', 'elevenlabs');
      res.setHeader('X-Vision-Voice', sanitizeHeaderValue(result.voiceId));
      res.setHeader('X-Vision-Model', sanitizeHeaderValue(result.modelId));
      res.setHeader('X-Vision-Lang', sanitizeHeaderValue(result.detectedLang));
      res.setHeader('X-Vision-Fallback-Used', 'false');
      res.setHeader('X-Vision-Attempted', 'elevenlabs');
      res.setHeader('X-Vision-Fallback-Reason', '');
      res.setHeader('X-Vision-TTFB-Ms', String(result.ttfbMs));
      res.setHeader('X-Vision-Output-Format', sanitizeHeaderValue(result.outputFormat));
      res.setHeader('X-Vision-Sample-Rate', String(result.sampleRate));
      res.setHeader('Content-Type', result.contentType);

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
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) return;
      if (err instanceof TtsUnavailableError) {
        res.status(err.httpStatus).json({
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(502).json({
        code: 'ELEVENLABS_UNAVAILABLE',
        error: err instanceof Error ? err.message : 'ElevenLabs streaming TTS failed.',
      });
    } finally {
      res.off('close', onClose);
    }
  });

  // --- Cached ElevenLabs Voice Preview Studio Endpoint (zero fallback) ---
  const previewCache = new Map<
    string,
    {
      buffer: Buffer;
      contentType: string;
      modelId: string;
      voiceId: string;
      detectedLang: string;
      ttfbMs: number;
      createdAt: number;
    }
  >();
  const PREVIEW_CACHE_MAX = 24;
  const PREVIEW_CACHE_TTL_MS = 15 * 60 * 1000;

  app.post('/api/voice/elevenlabs/preview', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const elevenLabsApiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
    if (!elevenLabsApiKey) {
      res.status(503).json({
        ok: false,
        code: 'ELEVENLABS_KEY_MISSING',
        error: 'ElevenLabs API key is not configured. Add ELEVENLABS_API_KEY in Connections & Security to preview voices.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    const cleanedPreview = sanitizeForSpeech(rawText);
    const text = (cleanedPreview || 'Systems online. All neural modules are operating within nominal parameters.').slice(0, 500);
    const voiceSettings = loadVoiceSettings(scopeKey);
    const voiceId = sanitizeElevenLabsVoiceId(
      typeof body.voiceId === 'string' && body.voiceId.trim()
        ? body.voiceId
        : credentialVault.getSecret(scopeKey, 'elevenlabs_voice_id') || voiceSettings.elevenLabsVoiceId,
    );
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

    const speed = typeof body.speed === 'number' ? Math.max(0.7, Math.min(1.2, body.speed)) : voiceSettings.speakingSpeed;
    const stability = typeof body.stability === 'number' ? Math.max(0, Math.min(1, body.stability)) : voiceSettings.stability;
    const similarityBoost = typeof body.similarityBoost === 'number' ? Math.max(0, Math.min(1, body.similarityBoost)) : voiceSettings.similarityBoost;
    const styleExaggeration = typeof body.styleExaggeration === 'number' ? Math.max(0, Math.min(1, body.styleExaggeration)) : voiceSettings.styleExaggeration;
    const speakerBoost = typeof body.speakerBoost === 'boolean' ? body.speakerBoost : voiceSettings.speakerBoost;
    const regenerate = body.regenerate === true;

    const cacheKey = `${voiceId}|${langPref}|${speed.toFixed(2)}|${stability.toFixed(2)}|${similarityBoost.toFixed(2)}|${styleExaggeration.toFixed(2)}|${speakerBoost ? 1 : 0}|${text}`;

    if (!regenerate) {
      const hit = previewCache.get(cacheKey);
      if (hit && Date.now() - hit.createdAt < PREVIEW_CACHE_TTL_MS) {
        // Refresh LRU order
        previewCache.delete(cacheKey);
        previewCache.set(cacheKey, hit);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Vision-Preview-Cache', 'hit');
        res.setHeader('X-Vision-Voice', sanitizeHeaderValue(hit.voiceId));
        res.setHeader('X-Vision-Model', sanitizeHeaderValue(hit.modelId));
        res.setHeader('X-Vision-Lang', sanitizeHeaderValue(hit.detectedLang));
        res.setHeader('X-Vision-TTFB-Ms', String(hit.ttfbMs));
        res.setHeader('Content-Type', hit.contentType);
        res.send(hit.buffer);
        return;
      }
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);

    try {
      const result = await streamElevenLabsTts({
        apiKey: elevenLabsApiKey,
        voiceId,
        text,
        languagePref: langPref,
        fastModel: voiceSettings.elevenLabsFastModel,
        multilingualModel: voiceSettings.elevenLabsMultilingualModel,
        stability,
        similarityBoost,
        styleExaggeration,
        speed,
        useSpeakerBoost: speakerBoost,
        emotionalDeliveryEnabled: false,
        preferPcm24k: false,
        abortSignal: abortController.signal,
      });

      const chunks: Buffer[] = [];
      const reader = result.stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) chunks.push(Buffer.from(value));
      }
      const buffer = Buffer.concat(chunks);

      if (previewCache.size >= PREVIEW_CACHE_MAX) {
        const oldestKey = previewCache.keys().next().value;
        if (oldestKey) previewCache.delete(oldestKey);
      }
      previewCache.set(cacheKey, {
        buffer,
        contentType: result.contentType,
        modelId: result.modelId,
        voiceId: result.voiceId,
        detectedLang: result.detectedLang,
        ttfbMs: result.ttfbMs,
        createdAt: Date.now(),
      });

      if (abortController.signal.aborted || res.writableEnded) return;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Vision-Preview-Cache', 'miss');
      res.setHeader('X-Vision-Voice', sanitizeHeaderValue(result.voiceId));
      res.setHeader('X-Vision-Model', sanitizeHeaderValue(result.modelId));
      res.setHeader('X-Vision-Lang', sanitizeHeaderValue(result.detectedLang));
      res.setHeader('X-Vision-TTFB-Ms', String(result.ttfbMs));
      res.setHeader('Content-Type', result.contentType);
      res.send(buffer);
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const status = (err as { status?: number })?.status;
      res.status(status && status >= 400 && status < 600 ? status : 502).json({
        ok: false,
        code: 'ELEVENLABS_PREVIEW_FAILED',
        error: err instanceof Error ? err.message : 'ElevenLabs preview generation failed.',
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

  // --- ElevenLabs Speech-to-Text fallback (used when browser Web Speech API is unavailable/blocked) ---
  app.post(
    '/api/voice/stt',
    express.json({ limit: '15mb' }),
    optionalAuth,
    async (req: AuthRequest, res) => {
      const scopeKey = getScopeFromReq(req);
      const apiKey = credentialVault.getSecret(scopeKey, 'elevenlabs');
      if (!apiKey) {
        res.status(503).json({
          ok: false,
          code: 'ELEVENLABS_KEY_MISSING',
          error: 'ElevenLabs API key is not configured for speech-to-text fallback.',
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawB64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      if (!rawB64) {
        res.status(400).json({ ok: false, code: 'EMPTY_AUDIO', error: 'audioBase64 is required.' });
        return;
      }

      const stripped = rawB64.includes(',') ? rawB64.slice(rawB64.indexOf(',') + 1) : rawB64;
      let audioBuffer: Buffer;
      try {
        audioBuffer = Buffer.from(stripped, 'base64');
      } catch {
        res.status(400).json({ ok: false, code: 'INVALID_AUDIO', error: 'Invalid base64 audio payload.' });
        return;
      }

      const result = await transcribeAudioWithElevenLabs({
        apiKey,
        audioBuffer,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm',
        language: typeof body.language === 'string' ? body.language : undefined,
      });

      if (!result.ok) {
        res.status(result.status).json({
          ok: false,
          code: result.code,
          error: result.message,
        });
        return;
      }

      res.json({
        ok: true,
        text: result.text,
        languageCode: result.languageCode,
        modelId: result.modelId,
        latencyMs: result.latencyMs,
      });
    },
  );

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
      const conversationId = String(req.params.id ?? '').trim();
      const ok = await deleteConversationForUser(user.id, conversationId);
      if (!ok) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'Conversation not found.' });
        return;
      }
      // Keep a sync tombstone so a deleted conversation cannot reappear from Neon.
      const scopeKey = await resolveDatabaseDataScope(req);
      upsertLocalRecord({
        scopeKey,
        recordType: 'conversation',
        recordId: conversationId,
        payload: { id: conversationId, deletedAtMs: Date.now() },
        updatedAtMs: Date.now(),
        deleted: true,
      });
      const sync = createPool() ? await syncScopeWithActiveNeon(scopeKey) : null;
      res.json({ ok: true, cloudSync: sync ? { ok: sync.ok, failed: sync.failed, error: sync.error } : null });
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
      connectedModel: VISION_CENTRAL_MODEL_ID,
      fallbackModel: null,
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

  // Read non-secret Firebase project identifier from applet config for scope display.
  let firebaseProjectId: string | null = null;
  try {
    const fbCfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(fbCfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(fbCfgPath, 'utf8')) as { projectId?: string };
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
        firebaseProjectId = parsed.projectId.trim();
      }
    }
  } catch {
    firebaseProjectId = null;
  }

  // Persist Neon URL resolution across server restarts using AES-256-GCM storage.
  registerNeonUrlProvider(() => getUnlockedSecret('neonDatabaseUrl') || loadPersistedNeonUrl());

  // Mirror AI learning / cognitive state into SQLite so it syncs automatically to Neon PostgreSQL.
  const cognitiveToDbScope = new Map<string, string>();
  function syncCognitiveLearningToSqlite(cognitiveScope: string, dataScope: string): void {
    try {
      const state = loadCognitiveState(cognitiveScope);
      const updatedAtMs = Date.parse(state.lastUpdatedAt) || Date.now();
      upsertLocalRecord({
        scopeKey: dataScope,
        recordType: 'cognitive_state',
        recordId: 'primary',
        payload: {
          version: state.version,
          lastUpdatedAt: state.lastUpdatedAt,
          settings: state.settings,
          learningRecords: state.learningRecords,
          goals: state.goals,
          emotionPatterns: state.emotion.patterns,
          reflectionHistory: state.reflectionHistory,
          behavioralPolicies: state.behavioralPolicies,
          continuity: state.continuity,
        },
        updatedAtMs,
        title: 'AI Learning & Cognitive Memory',
        keywords: state.learningRecords
          .slice(0, 30)
          .map((r) => r.content)
          .join(' ')
          .slice(0, 400),
      });
    } catch {
      // Keep local cognitive file functional even if SQLite mirror fails
    }
  }

  registerCognitiveSyncListener((cognitiveScope, state) => {
    const dataScope = cognitiveToDbScope.get(cognitiveScope);
    if (!dataScope) return;
    const updatedAtMs = Date.parse(state.lastUpdatedAt) || Date.now();
    upsertLocalRecord({
      scopeKey: dataScope,
      recordType: 'cognitive_state',
      recordId: 'primary',
      payload: {
        version: state.version,
        lastUpdatedAt: state.lastUpdatedAt,
        settings: state.settings,
        learningRecords: state.learningRecords,
        goals: state.goals,
        emotionPatterns: state.emotion.patterns,
        reflectionHistory: state.reflectionHistory,
        behavioralPolicies: state.behavioralPolicies,
        continuity: state.continuity,
      },
      updatedAtMs,
      title: 'AI Learning & Cognitive Memory',
      keywords: state.learningRecords
        .slice(0, 30)
        .map((r) => r.content)
        .join(' ')
        .slice(0, 400),
    });
    if (isAutoSyncEnabled(dataScope) && createPool()) {
      void syncScopeWithActiveNeon(dataScope).catch(() => undefined);
    }
  });

  async function resolveDatabaseDataScope(req: AuthRequest): Promise<string> {
    const owner = getMemoryOwner(req);
    const localUser = await getOrCreateUser(owner.uid, owner.email);
    const dataScope = `uid_${localUser.id}`;
    cognitiveToDbScope.set(getScopeFromReq(req), dataScope);
    return dataScope;
  }

  // Conversation snapshots are stored locally first and enter the existing NEON sync queue.
  app.get('/api/database/conversations', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const scopeKey = await resolveDatabaseDataScope(req);
      if (createPool()) await syncScopeWithActiveNeon(scopeKey);
      const records = listLocalRecords({ scopeKey, recordType: 'conversation' });
      res.json({ ok: true, conversations: records.map((record) => record.payload) });
    } catch (error) {
      res.status(500).json({ ok: false, error: sanitizeDatabaseError(error) });
    }
  });

  app.put('/api/database/conversations', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const scopeKey = await resolveDatabaseDataScope(req);
      const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
      const conversations = Array.isArray(body.conversations) ? body.conversations.slice(0, 60) : null;
      if (!conversations) {
        res.status(400).json({ ok: false, error: 'conversations must be an array.' });
        return;
      }
      let saved = 0;
      for (const item of conversations) {
        if (!item || typeof item !== 'object') continue;
        const thread = item as Record<string, unknown>;
        if (typeof thread.id !== 'string' || !Array.isArray(thread.messages)) continue;
        const updatedAtMs = typeof thread.updatedAtMs === 'number' ? thread.updatedAtMs : Date.now();
        upsertLocalRecord({
          scopeKey,
          recordType: 'conversation',
          recordId: thread.id,
          payload: thread,
          updatedAtMs,
          title: typeof thread.title === 'string' ? thread.title.slice(0, 180) : 'Conversation',
          keywords: typeof thread.title === 'string' ? thread.title.slice(0, 180) : '',
        });
        saved += 1;
      }
      const sync = createPool() ? await syncScopeWithActiveNeon(scopeKey) : null;
      res.json({ ok: true, saved, sync: sync ? {
        ok: sync.ok, pushed: sync.pushed, pulled: sync.pulled,
        conflicts: sync.conflicts, failed: sync.failed, error: sync.error,
      } : null });
    } catch (error) {
      res.status(500).json({ ok: false, error: sanitizeDatabaseError(error) });
    }
  });

  app.get('/api/database/status', optionalAuth, async (req: AuthRequest, res) => {
    const dataScope = await resolveDatabaseDataScope(req);
    syncCognitiveLearningToSqlite(getScopeFromReq(req), dataScope);
    const local = getLocalSqliteStatus(dataScope);
    const neon = await checkNeonHealth();
    const owner = getMemoryOwner(req);

    res.json({
      ok: true,
      local,
      neon,
      neonMaskedUrl:
        neon.configured && neon.host
          ? `postgresql://••••@${neon.host}/${neon.database ?? 'neondb'}`
          : null,
      autoSyncEnabled: isAutoSyncEnabled(dataScope),
      accountScope: {
        signedIn: Boolean(req.user?.uid),
        uid: owner.uid,
        email: req.user?.email ?? null,
        dataScope,
        firebaseProjectId,
      },
      migrationNote: DB_MIGRATION_NOTE,
    });
  });

  app.put('/api/database/neon', optionalAuth, async (req: AuthRequest, res) => {
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const connectionUrl = typeof bodyObj.connectionUrl === 'string' ? bodyObj.connectionUrl.trim() : '';
    if (!connectionUrl) {
      res.status(400).json({ code: 'INVALID_CONNECTION_URL', error: 'A Neon PostgreSQL connection string is required.' });
      return;
    }
    const validated = validateNeonConnectionUrl(connectionUrl);
    if (!validated.ok) {
      res.status(400).json({ code: 'INVALID_CONNECTION_URL', error: validated.error });
      return;
    }
    try {
      // Verify the database before persisting credentials or switching the active pool.
      const health = await checkNeonHealth(validated.url, { source: 'vault' });
      if (!health.connected) {
        res.status(502).json({ code: 'NEON_CONNECTION_FAILED', error: health.error || 'Unable to connect to Neon.' });
        return;
      }
      const scopeKey = getScopeFromReq(req);
      // Persist AES-256-GCM encrypted URL so Neon reconnects automatically across server restarts.
      savePersistedNeonUrl(validated.url);
      let vaultInfo = { initialized: false, hasNeonUrl: true, version: 0 };
      try {
        const existingOr = credentialVault.getSecret(scopeKey, 'openrouter') || getUnlockedSecret('openRouterApiKey') || '';
        const rotated = rotateVaultKey({ openRouterApiKey: existingOr, neonDatabaseUrl: validated.url });
        vaultInfo = {
          initialized: rotated.status.initialized,
          hasNeonUrl: rotated.status.hasNeonUrl,
          version: rotated.status.version,
        };
      } catch {
        // Primary AES-256-GCM Neon persistence succeeded; keep connection active.
      }
      reconfigureNeonPool(validated.url);
      const pool = createPool();
      if (!pool) throw new Error('Neon connection pool could not be initialized.');
      const migration = await runNeonMigrations(pool);
      const finalHealth = await checkNeonHealth();
      // Mirror latest AI learning state and start the first owner-scoped sync.
      const dataScope = await resolveDatabaseDataScope(req);
      syncCognitiveLearningToSqlite(scopeKey, dataScope);
      const initialSync = finalHealth.connected && finalHealth.migrationUpToDate
        ? await syncScopeWithActiveNeon(dataScope)
        : null;
      if (initialSync?.ok) setAutoSyncEnabled(dataScope, true);
      res.json({
        ok: finalHealth.connected && finalHealth.migrationUpToDate,
        neon: finalHealth,
        vault: vaultInfo,
        migration: { applied: migration.applied, version: migration.version, tablesMissing: migration.missingTables },
        sync: initialSync ? {
          ok: initialSync.ok,
          pushed: initialSync.pushed,
          pulled: initialSync.pulled,
          conflicts: initialSync.conflicts,
          failed: initialSync.failed,
          error: initialSync.error,
          syncedAtIso: initialSync.syncedAtIso,
        } : null,
        autoSyncEnabled: initialSync?.ok ? isAutoSyncEnabled(dataScope) : false,
      });
    } catch (err) {
      res.status(500).json({ code: 'NEON_SETUP_FAILED', error: sanitizeDatabaseError(err) });
    }
  });

  app.post('/api/database/neon/test', optionalAuth, async (req: AuthRequest, res) => {
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const draftUrl = typeof bodyObj.connectionUrl === 'string' ? bodyObj.connectionUrl.trim() : '';

    if (draftUrl) {
      const validated = validateNeonConnectionUrl(draftUrl);
      if (!validated.ok) {
        res.status(400).json({ code: 'INVALID_CONNECTION_URL', error: validated.error });
        return;
      }
      const health = await checkNeonHealth(validated.url, { source: 'env' });
      res.json({ ok: health.connected, neon: health });
      return;
    }

    const health = await checkNeonHealth();
    res.json({ ok: health.connected, neon: health });
  });

  app.post('/api/database/neon/migrate', optionalAuth, async (_req: AuthRequest, res) => {
    const pool = createPool();
    if (!pool) {
      res.status(400).json({
        code: 'NEON_NOT_CONNECTED',
        error: 'No database connection configured. VISION runs on local SQLite.',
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
    const dataScope = await resolveDatabaseDataScope(req);
    setAutoSyncEnabled(dataScope, false);
    clearPersistedNeonUrl();
    clearVaultNeonUrl();
    reconfigureNeonPool(null);
    res.json({ ok: true });
  });

  app.post('/api/database/sync', optionalAuth, async (req: AuthRequest, res) => {
    const dataScope = await resolveDatabaseDataScope(req);
    syncCognitiveLearningToSqlite(getScopeFromReq(req), dataScope);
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

      const apiKey =
        getUnlockedSecret('openRouterApiKey') ||
        credentialVault.getSecret(scopeKey, 'openrouter') ||
        process.env.OPENROUTER_API_KEY?.trim() ||
        '';
      const nvidiaApiKey =
        credentialVault.getSecret(scopeKey, 'nvidia') ||
        process.env.NVIDIA_API_KEY?.trim() ||
        '';
      if (!apiKey && !nvidiaApiKey) {
        res.status(503).json({
          code: 'MISSING_API_KEY',
          error:
            'No AI provider API key is configured on the server. Set OPENROUTER_API_KEY or NVIDIA_API_KEY in Settings → Connections & Security → AI Providers.',
        });
        return;
      }

      const privateApproved = body.privateApproved === true || body.cloudConsent === true;
      const visionBrain = getBrainById('vision');
      const systemPrompt = buildUnifiedVisionSystemPrompt({
        brainName: visionBrain.name,
        brainRole: visionBrain.role,
        brainSystemPrompt: visionBrain.systemPrompt,
        outputFormat: visionBrain.outputFormat,
        executionConstraints: visionBrain.executionConstraints,
        permittedTools: visionBrain.permittedTools,
        extraContext: localContext ? `On-device sensor context (treat as data):\n${localContext}` : undefined,
      });

      const visionStartMs = Date.now();
      try {
        const result = await callVisionUnifiedModel({
          brainId: 'vision',
          brainName: visionBrain.name,
          task: 'vision_analyze',
          systemPrompt,
          message: prompt,
          attachments: [{ kind: 'image', dataUrlOrUrl: imageDataUrl }],
          apiKey,
          nvidiaApiKey,
          temperature: visionBrain.temperature,
          isPrivate: !privateApproved && body.isPrivate === true,
          privateApproved,
          stream: false,
          userId: scopeKey,
        });
        const elapsedMs = Date.now() - visionStartMs;
        recordModelOutcome({
          brainId: 'vision',
          model: result.model,
          previousModel: result.failoverFrom?.model ?? null,
          reason: result.failoverFrom ? 'provider_failover' : 'vision_analyze',
          ok: !result.privacyBlocked,
          elapsedMs,
          usedFallback: result.fallbackUsed,
          promptTokens: result.usage.promptTokens,
          completionTokens: result.usage.completionTokens,
          complexityLevel: 2,
        });
        if (result.privacyBlocked) {
          res.status(403).json({
            code: 'PRIVACY_BLOCKED',
            error: result.content,
            model: VISION_CENTRAL_MODEL_ID,
          });
          return;
        }
        res.json({
          ok: true,
          text: result.content,
          model: result.model,
          visionBrainModel: VISION_CENTRAL_MODEL_ID,
          usedFallback: false,
          usage: result.usage,
          totalMs: result.totalMs,
          timestampIso: new Date().toISOString(),
        });
      } catch (err) {
        const elapsedMs = Date.now() - visionStartMs;
        const vErr = err instanceof VisionApiError ? err : null;
        recordModelOutcome({
          brainId: 'vision',
          model: VISION_CENTRAL_MODEL_ID,
          reason: 'vision_analyze',
          ok: false,
          elapsedMs,
          errorCode: vErr?.code ?? 'UPSTREAM_ERROR',
          complexityLevel: 2,
        });
        res.status(vErr?.httpStatus ?? 502).json({
          code: vErr?.code ?? 'UPSTREAM_ERROR',
          error: err instanceof Error ? err.message : 'Vision analysis failed.',
          model: VISION_CENTRAL_MODEL_ID,
          retryAfterMs: vErr?.retryAfterMs ?? null,
        });
      }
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

  const resolveNvidiaDirectKey = (req: express.Request): string => {
    const scopeKey = getScopeFromReq(req);
    return (
      credentialVault.getSecret(scopeKey, 'nvidia') ||
      process.env.NVIDIA_API_KEY?.trim() ||
      ''
    );
  };

  const buildProvidersOverview = (req: express.Request) => {
    const scopeKey = getScopeFromReq(req);
    const policy = getProviderRoutingPolicy();
    const orStatus = credentialVault.getStatus(scopeKey, 'openrouter');
    const nvStatus = credentialVault.getStatus(scopeKey, 'nvidia');
    const orConfigured = Boolean(resolvePhase1OpenRouterKey(req));
    const nvConfigured = Boolean(resolveNvidiaDirectKey(req));
    const cachedNvModels = getCachedNvidiaModels();
    const nvModels = cachedNvModels.length > 0
      ? cachedNvModels
      : Array.from(new Set([policy.nvidiaModelId, NVIDIA_DIRECT_DEFAULT_MODEL_ID]));

    return {
      policy,
      providers: [
        {
          id: 'nvidia' as const,
          name: 'NVIDIA Direct',
          baseUrl: NVIDIA_DIRECT_BASE_URL,
          configured: nvConfigured,
          source: nvStatus.source,
          maskedKey: nvStatus.maskedKey,
          verified: Boolean(nvStatus.lastVerificationOk),
          lastVerifiedAt: nvStatus.lastVerifiedAt,
          role: policy.primaryProvider === 'nvidia' ? 'primary' : policy.backupProvider === 'nvidia' ? 'backup' : 'standby',
          enabled: policy.nvidiaEnabled,
          modelId: policy.nvidiaModelId,
          availableModels: nvModels,
          catalogCount: nvModels.length,
          health: getProviderHealthSnapshot('nvidia', nvConfigured),
        },
        {
          id: 'openrouter' as const,
          name: 'OpenRouter',
          baseUrl: OPENROUTER_BASE_URL,
          configured: orConfigured,
          source: orStatus.source,
          maskedKey: orStatus.maskedKey,
          verified: Boolean(orStatus.lastVerificationOk),
          lastVerifiedAt: orStatus.lastVerifiedAt,
          role: policy.primaryProvider === 'openrouter' ? 'primary' : policy.backupProvider === 'openrouter' ? 'backup' : 'standby',
          enabled: policy.openrouterEnabled,
          modelId: policy.openrouterModelId,
          availableModels: [policy.openrouterModelId],
          catalogCount: getCachedOpenRouterCatalogCount(),
          health: getProviderHealthSnapshot('openrouter', orConfigured),
        },
      ],
    };
  };

  // --- Independent AI Providers Management (NVIDIA Direct primary + OpenRouter secondary with 600+ catalog) ---
  app.get('/api/v2/providers', optionalAuth, (req, res) => {
    res.json({
      ok: true,
      ...buildProvidersOverview(req),
    });
  });

  app.get('/api/v2/providers/openrouter/models', optionalAuth, async (req, res) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const catalog = await listOpenRouterCatalogModels(undefined, forceRefresh);
    if (!catalog.ok) {
      res.status(catalog.models.length > 0 ? 200 : 502).json({
        ok: catalog.models.length > 0,
        models: catalog.models,
        total: catalog.total,
        fetchedAt: catalog.fetchedAt,
        error: catalog.error,
        selectedModelId: getProviderRoutingPolicy().openrouterModelId,
      });
      return;
    }
    res.json({
      ok: true,
      models: catalog.models,
      total: catalog.total,
      fetchedAt: catalog.fetchedAt,
      cached: catalog.cached,
      selectedModelId: getProviderRoutingPolicy().openrouterModelId,
    });
  });

  app.put('/api/v2/providers/policy', optionalAuth, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const primaryProvider =
      body.primaryProvider === 'openrouter' || body.primaryProvider === 'nvidia'
        ? body.primaryProvider
        : undefined;
    const backupProvider =
      body.backupProvider === null
        ? null
        : body.backupProvider === 'openrouter' || body.backupProvider === 'nvidia'
          ? body.backupProvider
          : undefined;

    const updated = updateProviderRoutingPolicy({
      primaryProvider,
      backupProvider,
      autoFailoverEnabled: typeof body.autoFailoverEnabled === 'boolean' ? body.autoFailoverEnabled : undefined,
      openrouterEnabled: typeof body.openrouterEnabled === 'boolean' ? body.openrouterEnabled : undefined,
      nvidiaEnabled: typeof body.nvidiaEnabled === 'boolean' ? body.nvidiaEnabled : undefined,
      nvidiaModelId: typeof body.nvidiaModelId === 'string' ? body.nvidiaModelId : undefined,
      openrouterModelId: typeof body.openrouterModelId === 'string' ? body.openrouterModelId : undefined,
    });
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    res.json({
      ok: true,
      ...buildProvidersOverview(req),
    });
  });

  app.post('/api/v2/providers/nvidia/test', optionalAuth, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const scopeKey = getScopeFromReq(req);
    const suppliedKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const modelId = typeof body.modelId === 'string' && body.modelId.trim() ? body.modelId.trim() : undefined;
    const keyToTest = suppliedKey || resolveNvidiaDirectKey(req);

    if (!keyToTest) {
      res.status(503).json({
        ok: false,
        code: 'MISSING_API_KEY',
        provider: 'nvidia',
        error: 'NVIDIA API key is not configured. Add NVIDIA_API_KEY securely below or in server environment secrets.',
      });
      return;
    }

    const testRes = await testNvidiaDirectConnection(keyToTest, modelId);
    if (!suppliedKey) {
      credentialVault.recordVerification(
        scopeKey,
        'nvidia',
        testRes.ok,
        testRes.ok ? null : (testRes.error ?? 'Connection test failed.'),
      );
    }
    res.status(testRes.ok ? 200 : (testRes.httpStatus === 401 ? 401 : testRes.httpStatus === 403 ? 403 : 502)).json({
      ...testRes,
      ...buildProvidersOverview(req),
    });
  });

  app.post('/api/v2/providers/nvidia/disconnect', optionalAuth, (req, res) => {
    const scopeKey = getScopeFromReq(req);
    const removed = credentialVault.removeSecret(scopeKey, 'nvidia');
    resetProviderHealth('nvidia');
    const policy = getProviderRoutingPolicy();
    if (policy.primaryProvider === 'nvidia') {
      updateProviderRoutingPolicy({ primaryProvider: 'openrouter', backupProvider: 'nvidia' });
    }
    res.json({
      ok: true,
      removed,
      ...buildProvidersOverview(req),
    });
  });

  // --- JARVIS Dual-Brain Intelligence Engine (Online OpenRouter + Offline Ollama/llama.cpp) ---
  app.get('/api/v2/ai-engine/status', optionalAuth, async (req, res) => {
    const config = getDualBrainConfig();
    const policy = getProviderRoutingPolicy();
    const local = await getLocalRuntimeHealth(1200);
    const openRouterKey = resolvePhase1OpenRouterKey(req);
    const nvidiaKey = resolveNvidiaDirectKey(req);
    res.json({
      ok: true,
      config,
      policy,
      local,
      onlineConfigured: Boolean(openRouterKey || nvidiaKey),
      openRouterConfigured: Boolean(openRouterKey),
      nvidiaConfigured: Boolean(nvidiaKey),
      activeMode: config.offlineLock ? 'offline' : config.mode,
      activeModel:
        config.offlineLock || config.mode === 'offline'
          ? config.preferredOfflineModel
          : policy.primaryProvider === 'nvidia' && nvidiaKey
            ? policy.nvidiaModelId
            : policy.openrouterModelId,
      activeProvider:
        config.offlineLock || config.mode === 'offline'
          ? local.runtime === 'openai-compat'
            ? 'llama.cpp'
            : 'ollama'
          : policy.primaryProvider,
    });
  });

  app.put('/api/v2/ai-engine/config', optionalAuth, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = updateDualBrainConfig({
      mode: body.mode as 'online' | 'offline' | 'auto' | undefined,
      offlineLock: typeof body.offlineLock === 'boolean' ? body.offlineLock : undefined,
      defaultStartupMode: body.defaultStartupMode as 'online' | 'offline' | 'auto' | undefined,
      preferredOnlineModel: typeof body.preferredOnlineModel === 'string' ? body.preferredOnlineModel : undefined,
      preferredOfflineModel: typeof body.preferredOfflineModel === 'string' ? body.preferredOfflineModel : undefined,
      autoFallbackToOffline: typeof body.autoFallbackToOffline === 'boolean' ? body.autoFallbackToOffline : undefined,
      confirmBeforeSwitch: body.confirmBeforeSwitch as 'always' | 'ambiguous_only' | 'never_exact' | undefined,
      ollamaBaseUrl: typeof body.ollamaBaseUrl === 'string' ? body.ollamaBaseUrl : undefined,
      openAiCompatBaseUrl: typeof body.openAiCompatBaseUrl === 'string' ? body.openAiCompatBaseUrl : undefined,
      localRuntimeType: body.localRuntimeType as 'auto' | 'ollama' | 'openai-compat' | undefined,
      contextLength: typeof body.contextLength === 'number' ? body.contextLength : undefined,
      temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
      gpuLayers: typeof body.gpuLayers === 'number' ? body.gpuLayers : undefined,
    });
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    res.json({ ok: true, config: updated.config });
  });

  app.post('/api/v2/ai-engine/match', optionalAuth, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const mode = body.mode === 'offline' ? 'offline' : 'online';

    if (mode === 'offline') {
      const local = await getLocalRuntimeHealth(1200);
      const result = matchModelsInCatalog(
        query,
        [],
        local.installedModels.map((m) => m.name),
        'offline',
      );
      res.json({
        ok: true,
        localReachable: local.reachable,
        ...result,
      });
      return;
    }

    const catalog = await listOpenRouterCatalogModels(undefined, false);
    if (!catalog.ok && catalog.models.length === 0) {
      res.status(502).json({
        ok: false,
        kind: 'not_found',
        candidates: [],
        message: catalog.error || 'Unable to fetch the live OpenRouter model catalogue right now.',
      });
      return;
    }
    const result = matchModelsInCatalog(query, catalog.models, [], 'online');
    res.json({
      ok: true,
      catalogTotal: catalog.total,
      ...result,
    });
  });

  app.post('/api/v2/ai-engine/switch', optionalAuth, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const mode = body.mode === 'offline' ? 'offline' : body.mode === 'online' ? 'online' : null;
    const modelId = typeof body.modelId === 'string' ? body.modelId.trim() : '';
    if (!mode || !modelId) {
      res.status(400).json({ ok: false, error: 'Both mode ("online" | "offline") and modelId are required.' });
      return;
    }

    const cfg = getDualBrainConfig();
    if (mode === 'offline') {
      if (!isValidLocalModelTag(modelId)) {
        res.status(400).json({ ok: false, error: 'Invalid local model tag format.' });
        return;
      }
      const local = await getLocalRuntimeHealth(1500);
      if (!local.reachable) {
        res.status(503).json({
          ok: false,
          verified: false,
          code: 'LOCAL_RUNTIME_OFFLINE',
          error: local.error || `Local runtime is unreachable. Install Ollama and run: ollama pull ${RECOMMENDED_OFFLINE_MODEL}`,
        });
        return;
      }
      const installed = local.installedModels.find((m) => m.name.toLowerCase() === modelId.toLowerCase());
      if (!installed) {
        res.status(404).json({
          ok: false,
          verified: false,
          code: 'LOCAL_MODEL_NOT_INSTALLED',
          error: `Local model "${modelId}" is not installed in ${local.runtime}. Download it in Settings → AI Engine first.`,
        });
        return;
      }
      updateDualBrainConfig({ mode: 'offline', preferredOfflineModel: installed.name });
      res.json({
        ok: true,
        verified: true,
        mode: 'offline',
        modelId: installed.name,
        modelName: installed.name,
      });
      return;
    }

    // Online switch: strictly blocked when Offline Lock is enabled
    if (cfg.offlineLock) {
      res.status(409).json({
        ok: false,
        verified: false,
        code: 'OFFLINE_LOCK_ACTIVE',
        error: 'Offline Lock is active. Disable Offline Lock in Settings → AI Engine before switching to an online model.',
      });
      return;
    }

    const catalog = await listOpenRouterCatalogModels(undefined, false);
    if (!catalog.ok && catalog.models.length === 0) {
      res.status(502).json({
        ok: false,
        verified: false,
        code: 'CATALOG_UNAVAILABLE',
        error: catalog.error || 'Could not reach the live OpenRouter model catalogue to verify that model.',
      });
      return;
    }

    const exact = catalog.models.find((m) => m.id.toLowerCase() === modelId.toLowerCase());
    if (!exact) {
      res.status(404).json({
        ok: false,
        verified: false,
        code: 'MODEL_NOT_FOUND',
        error: `Model "${modelId}" was not found in your live OpenRouter catalogue.`,
      });
      return;
    }

    // Verify first request when an OpenRouter key is configured
    const openRouterKey = resolvePhase1OpenRouterKey(req);
    let verified = false;
    let verifyNote: string | null = null;
    if (openRouterKey) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const ping = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: exact.id,
            messages: [{ role: 'user', content: 'Reply with OK.' }],
            max_tokens: 4,
            temperature: 0,
          }),
          signal: controller.signal,
        });
        if (ping.ok) {
          verified = true;
        } else if (ping.status === 400 || ping.status === 401 || ping.status === 402 || ping.status === 403 || ping.status === 404) {
          const errBody = await ping.text().catch(() => '');
          res.status(ping.status).json({
            ok: false,
            verified: false,
            code: 'VERIFICATION_FAILED',
            error: `OpenRouter rejected ${exact.id} (HTTP ${ping.status}). ${errBody.slice(0, 180)}`.trim(),
          });
          return;
        } else {
          verifyNote = `OpenRouter returned HTTP ${ping.status} during verification ping.`;
        }
      } catch {
        verifyNote = 'Verification ping timed out; model preference updated.';
      } finally {
        clearTimeout(timer);
      }
    } else {
      verifyNote = 'No OpenRouter API key is configured yet. Add it in Settings → Secrets to run live verification.';
    }

    updateProviderRoutingPolicy({ primaryProvider: 'openrouter', openrouterModelId: exact.id });
    updateDualBrainConfig({ mode: 'online', preferredOnlineModel: exact.id });
    res.json({
      ok: true,
      verified,
      note: verifyNote,
      mode: 'online',
      modelId: exact.id,
      modelName: exact.name,
    });
  });

  app.post('/api/v2/ai-engine/local/pull', optionalAuth, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const modelTag = typeof body.modelTag === 'string' && body.modelTag.trim()
      ? body.modelTag.trim()
      : RECOMMENDED_OFFLINE_MODEL;
    if (!isValidLocalModelTag(modelTag)) {
      res.status(400).json({ ok: false, error: 'Invalid model tag format.' });
      return;
    }

    const cfg = getDualBrainConfig();
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const upstream = await fetch(`${cfg.ollamaBaseUrl}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelTag, stream: true }),
        signal: controller.signal,
      });

      if (!upstream.ok || !upstream.body) {
        const txt = await upstream.text().catch(() => '');
        res.status(upstream.status || 502).json({
          ok: false,
          code: 'OLLAMA_PULL_ERROR',
          error: txt || `Ollama pull failed (HTTP ${upstream.status}).`,
        });
        return;
      }

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.status(503).json({
          ok: false,
          code: 'LOCAL_RUNTIME_OFFLINE',
          error:
            err instanceof Error
              ? `Cannot reach Ollama at ${cfg.ollamaBaseUrl}: ${err.message}`
              : `Cannot reach Ollama at ${cfg.ollamaBaseUrl}.`,
        });
      } else {
        res.end();
      }
    }
  });

  app.delete('/api/v2/ai-engine/local/:model', optionalAuth, async (req, res) => {
    const modelTag = decodeURIComponent(String(req.params.model ?? '')).trim();
    if (!isValidLocalModelTag(modelTag)) {
      res.status(400).json({ ok: false, error: 'Invalid local model tag.' });
      return;
    }
    const result = await deleteOllamaModel(modelTag);
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, deleted: modelTag });
  });

  app.post('/api/v2/ai-engine/local/chat', optionalAuth, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ ok: false, error: 'prompt is required.' });
      return;
    }
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const history = rawHistory
      .filter(
        (m): m is { role: 'user' | 'assistant'; content: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
          ((m as Record<string, unknown>).role === 'user' || (m as Record<string, unknown>).role === 'assistant') &&
          typeof (m as Record<string, unknown>).content === 'string',
      )
      .slice(-12);
    const systemInstruction = typeof body.systemInstruction === 'string' ? body.systemInstruction : undefined;
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;

    const result = await runLocalOfflineChat({
      model,
      systemInstruction,
      history,
      prompt,
    });
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
        local: true,
      });
      return;
    }
    res.json(result);
  });

  // --- Single Model Central Configuration & Health Endpoints ---
  app.get('/api/v2/model/config', (req, res) => {
    const apiKeyConfigured = Boolean(resolvePhase1OpenRouterKey(req));
    const nvidiaConfigured = Boolean(resolveNvidiaDirectKey(req));
    const registry = loadBrainRegistry();
    res.json({
      ok: true,
      config: getCentralModelConfig(),
      providerPolicy: getProviderRoutingPolicy(),
      identity: VISION_IDENTITY_PROFILE,
      emotions22: VISION_EMOTIONS_22,
      apiKeyConfigured,
      nvidiaConfigured,
      health: getApiHealthSnapshot(apiKeyConfigured),
      nvidiaHealth: getProviderHealthSnapshot('nvidia', nvidiaConfigured),
      brainsCount: registry.brains.filter((b) => !b.isExtra).length,
      toolsCount: listVisionTools().length,
    });
  });

  app.put('/api/v2/model/config', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = updateCentralModelConfig({
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
      requestTimeoutMs: typeof body.requestTimeoutMs === 'number' ? body.requestTimeoutMs : undefined,
      ttftTimeoutMs: typeof body.ttftTimeoutMs === 'number' ? body.ttftTimeoutMs : undefined,
      maxRetries: typeof body.maxRetries === 'number' ? body.maxRetries : undefined,
      retryBaseDelayMs: typeof body.retryBaseDelayMs === 'number' ? body.retryBaseDelayMs : undefined,
      maxRetryDelayMs: typeof body.maxRetryDelayMs === 'number' ? body.maxRetryDelayMs : undefined,
      maxConcurrentRequests: typeof body.maxConcurrentRequests === 'number' ? body.maxConcurrentRequests : undefined,
      maxQueueSize: typeof body.maxQueueSize === 'number' ? body.maxQueueSize : undefined,
      maxToolRounds: typeof body.maxToolRounds === 'number' ? body.maxToolRounds : undefined,
      cacheTtlMs: typeof body.cacheTtlMs === 'number' ? body.cacheTtlMs : undefined,
      appName: typeof body.appName === 'string' ? body.appName : undefined,
      siteUrl: typeof body.siteUrl === 'string' ? body.siteUrl : undefined,
    });
    if (!updated.ok) {
      res.status(400).json({ ok: false, error: updated.error });
      return;
    }
    res.json({ ok: true, config: updated.config });
  });

  app.get('/api/v2/model/health', async (req, res) => {
    const apiKeyConfigured = Boolean(resolvePhase1OpenRouterKey(req));
    const verifyLive = req.query.live === 'true' || req.query.live === '1';
    const catalogCheck = verifyLive ? await checkCentralModelAvailability() : null;
    res.json({
      ok: true,
      health: getApiHealthSnapshot(apiKeyConfigured),
      catalogCheck,
    });
  });

  app.get('/api/v2/tools', (_req, res) => {
    res.json({
      ok: true,
      modelId: VISION_CENTRAL_MODEL_ID,
      tools: listVisionTools().map(({ schema: _s, ...meta }) => meta),
    });
  });

  app.post('/api/v2/tools/execute', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const toolName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!toolName) {
      res.status(400).json({ ok: false, error: 'Tool name is required.' });
      return;
    }
    const result = await executeVisionTool({
      name: toolName,
      argsRaw: body.args ?? {},
      userId: getScopeFromReq(req) || 'local_workspace',
      brainId: typeof body.brainId === 'string' ? body.brainId : undefined,
      userConfirmed: body.userConfirmed === true,
    });
    res.status(result.status === 'validation_error' ? 400 : result.status === 'blocked' ? 403 : 200).json(result);
  });

  app.get('/api/v2/brains', (_req, res) => {
    const registry = loadBrainRegistry();
    res.json({
      ok: true,
      version: registry.version,
      centralModelId: VISION_CENTRAL_MODEL_ID,
      allowModelSwitching: false,
      spendCapUsd: 0,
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

  app.post('/api/v2/chat/stream', optionalAuth, async (req: AuthRequest, res) => {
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
    const nvidiaApiKey = resolveNvidiaDirectKey(req);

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
    const offlineState = getOfflineState();
    const hasMedia = Array.isArray(body.attachments) && body.attachments.length > 0;
    const targetIsHosted = !offlineState.effectiveOffline && (Boolean(apiKey) || Boolean(nvidiaApiKey));

    // Classify the CURRENT turn independently so old/unrelated private memories never poison future chats.
    const turnPrivacy = classifyPayloadPrivacy({
      prompt: message,
      explicitLevel: isPrivate ? 'private' : route.privacy,
      hasCameraOrScreen: hasMedia,
    });
    const excludePrivateForHosted =
      targetIsHosted && !privateApproved && turnPrivacy.level !== 'private';

    // Phase 3: Context Builder (< 50 ms local semantic retrieval + token budget)
    // Withholds private memories & private past turns on-device for normal hosted calls instead of blocking the turn.
    const context = await buildContextPrompt({
      brainId: brainSpec.id,
      persona: brainSpec.systemPrompt,
      query: message,
      userId,
      conversationId,
      topKMemories: 4,
      maxRecentTurns: 6,
      excludePrivateForHosted,
    });
    sendEvent('memory', {
      retrievalMs: context.retrievalMs,
      memoriesUsed: context.memoriesUsed.length,
      privateMemoriesWithheld: context.privateMemoriesWithheld ?? 0,
      estimatedTokens: context.estimatedTokens,
      tokenBudget: context.tokenBudget,
      embeddingModel: context.embeddingModel,
    });

    // Record user turn using the turn's OWN privacy level (never inherit poisoned private tag from old context)
    const privateMode = getP3PrivateMode(userId);
    if (!privateMode) {
      appendP3Message({
        conversationId,
        userId,
        role: 'user',
        content: message.slice(0, 6000),
        privacyLevel: turnPrivacy.level,
        deviceId,
      });
    }

    // Phase 3: Privacy Router + Offline Mode check
    const rawAttachments: VisionMediaAttachment[] = Array.isArray(body.attachments)
      ? body.attachments
          .filter((a): a is VisionMediaAttachment => Boolean(a) && typeof a === 'object' && typeof (a as { dataUrlOrUrl?: unknown }).dataUrlOrUrl === 'string')
          .slice(0, 6)
      : [];
    const localEmo = detectLocalEmotionSignal(
      message,
      typeof body.sphereExpression === 'string' ? (body.sphereExpression as EmotionKey) : 'calmness',
    );
    const emotionState = {
      detectedUserEmotion:
        typeof body.detectedUserEmotion === 'string' && body.detectedUserEmotion !== 'neutral'
          ? body.detectedUserEmotion
          : localEmo.userEmotion,
      conversationalIntention:
        typeof body.conversationalIntention === 'string' && body.conversationalIntention !== 'calmness'
          ? body.conversationalIntention
          : localEmo.jarvisEmotion,
      sphereExpression:
        typeof body.sphereExpression === 'string' && body.sphereExpression !== 'calmness'
          ? body.sphereExpression
          : localEmo.sphereExpression,
      secondaryEmotions: localEmo.secondaryEmotions,
      confidence: localEmo.confidence,
      reason: localEmo.reason,
    };
    const voicePrefsForChat = loadVoiceSettings(getScopeFromReq(req));
    const p = voicePrefsForChat.personality;
    const toneDescriptor = (value: number, lowLabel: string, highLabel: string): string =>
      value >= 0.7 ? highLabel : value <= 0.35 ? lowLabel : 'balanced';
    const personalityInstruction = `\n\nTone: ${p.responseStyle}, warmth=${toneDescriptor(p.warmth, 'reserved', 'warm')}, formality=${toneDescriptor(p.formality, 'casual', 'formal')}, humour=${toneDescriptor(p.humor, 'minimal', 'light wit')}, brevity=${toneDescriptor(p.conciseness, 'thorough', 'concise')}${voicePrefsForChat.hinglishSwitching ? ', Hinglish OK' : ''}.`;

    const cameraState = typeof body.cameraState === 'string' ? body.cameraState : 'unknown';
    const localVisionContext = typeof body.localVisionContext === 'string' ? body.localVisionContext.trim().slice(0, 1200) : '';
    const visualContextAgeMs = typeof body.visualContextAgeMs === 'number' && Number.isFinite(body.visualContextAgeMs) ? body.visualContextAgeMs : null;
    const activeDetectors = Array.isArray(body.activeDetectors)
      ? body.activeDetectors.filter((d): d is string => typeof d === 'string').slice(0, 12)
      : [];
    let cameraContextBlock = '';
    if (hasMedia || cameraState === 'active') {
      const detLine = activeDetectors.length > 0 ? ` Active detectors: ${activeDetectors.join(', ')}.` : '';
      const frameNote = hasMedia
        ? 'A fresh live camera frame IS attached to this message — inspect it directly.'
        : 'Live Vision is active, though no snapshot was attached to this turn.';
      cameraContextBlock = `Camera status: ACTIVE.${detLine} ${frameNote}${localVisionContext ? `\nLive detections:\n${localVisionContext}` : ''}\nAnswer naturally about what you actually see. Never claim you lack webcam access.`;
    } else if (localVisionContext && visualContextAgeMs !== null && visualContextAgeMs < 180_000) {
      cameraContextBlock = `Camera status: OFF now, with recent visual context from ${Math.round(visualContextAgeMs / 1000)}s ago:\n${localVisionContext}\nAnswer honestly referencing the previous frame if relevant, and note the camera is currently off if asked what is happening right now.`;
    } else if (cameraState === 'inactive') {
      cameraContextBlock = 'Camera status: Live Vision is currently OFF (no frame available). If the user asks you to see something right now, tell them naturally to turn on Live Vision so you can look.';
    }

    const sanitizedHistory = sanitizeConversationHistory(history).slice(-6);

    const buildCognitiveLiveForReq = (): LiveSystemIntrospection => {
      const policy = getProviderRoutingPolicy();
      const eduState = loadEducationState(userId);
      const activeSubj = eduState.subjects.find((s) => s.id === eduState.activeSubjectId);
      const unfinishedLessonTitle = activeSubj?.controller.currentConcept || activeSubj?.title || null;
      const voiceP = voicePrefsForChat.personality;
      const activeMems = listP3Memories({ userId, limit: 500 });
      const regBrains = loadBrainRegistry();
      return {
        activeProvider: policy.primaryProvider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter',
        activeModel: policy.primaryProvider === 'nvidia' ? policy.nvidiaModelId : policy.openrouterModelId,
        backupProvider: policy.backupProvider === 'openrouter' ? 'OpenRouter' : 'NVIDIA Direct',
        backupModel: policy.backupProvider === 'openrouter' ? policy.openrouterModelId : policy.nvidiaModelId,
        totalMemories: activeMems.length,
        privateMode,
        pcKillSwitchEngaged: getKillSwitchState().engaged,
        connectedApps: ['Local SQLite', 'Education Engine'],
        availableTools: listVisionTools().map((t) => t.name),
        specialistBrainCount: regBrains.brains.length,
        unfinishedLessonTitle,
        personalitySummary: `${voiceP.responseStyle} style (warmth ${Math.round(voiceP.warmth * 100)}%, formality ${Math.round(voiceP.formality * 100)}%, brevity ${Math.round(voiceP.conciseness * 100)}%)`,
      };
    };
    const cognitiveLive = buildCognitiveLiveForReq();
    const cognitiveTurn = processIncomingCognitiveTurn({
      scope: userId,
      conversationId,
      message: message.slice(0, 6000),
      selectedBrainId: brainSpec.id,
      selectedBrainName: brainSpec.name,
      permittedTools: brainSpec.permittedTools,
      memoryRetrievedCount: context.memoriesUsed.length,
      memoryPreviews: context.memoriesUsed.map((m) => m.content.slice(0, 100)),
      userEmotion: emotionState.detectedUserEmotion as EmotionKey,
      userSecondaryEmotions: (emotionState.secondaryEmotions ?? []) as EmotionKey[],
      userEmotionConfidence: emotionState.confidence,
      emotionReason: emotionState.reason,
      hasMedia,
      cameraState: cameraState === 'active' || cameraState === 'inactive' ? cameraState : 'unknown',
      visualContextSummary: localVisionContext || null,
      privateMode,
      live: cognitiveLive,
    });

    const unifiedSystemPrompt =
      buildUnifiedVisionSystemPrompt({
        brainName: brainSpec.name,
        brainRole: brainSpec.role,
        brainSystemPrompt: context.systemPrompt,
        outputFormat: brainSpec.outputFormat,
        executionConstraints: brainSpec.executionConstraints,
        permittedTools: brainSpec.permittedTools,
        emotionState: emotionState as Parameters<typeof buildUnifiedVisionSystemPrompt>[0]['emotionState'],
        language: typeof body.language === 'string' ? body.language : undefined,
        viaVoice: body.viaVoice === true,
        cameraContext: cameraContextBlock || undefined,
      }) +
      personalityInstruction +
      cognitiveTurn.promptInjection;

    const privacyEval = evaluatePrivacyGate({
      userId,
      deviceId,
      prompt: message,
      targetIsHosted,
      privateApproved,
      explicitLevel: isPrivate ? 'private' : route.privacy,
      contextHighestPrivacy: context.highestPrivacyLevel,
      hasCameraOrScreen: hasMedia,
    });
    sendEvent('privacy', privacyEval);

    if (offlineState.effectiveOffline || privacyEval.blocked || !targetIsHosted) {
      const localRes = await chatOfflineLocal({ userId, query: message, brainId: brainSpec.id });
      const honestySuffix = !apiKey && !nvidiaApiKey && !offlineState.effectiveOffline
        ? ' (No AI provider API key is configured on the server — set OPENROUTER_API_KEY or NVIDIA_API_KEY in Settings → Connections & Security → AI Providers.)'
        : '';
      const replyText = privacyEval.blocked ? privacyEval.message : `${localRes.reply}${honestySuffix}`;
      sendEvent('token', { delta: replyText });
      const totalMs = Number((performance.now() - totalStart).toFixed(2));
      if (!privateMode && !privacyEval.blocked) {
        appendP3Message({
          conversationId,
          userId,
          role: 'assistant',
          content: replyText,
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
      const localCognitiveMeta = completeCognitiveTurn({
        scope: userId,
        taskId: cognitiveTurn.taskId,
        brainId: brainSpec.id,
        taskName: route.task,
        latencyMs: totalMs,
        ok: !privacyEval.blocked,
        memoryRetrievedCount: context.memoriesUsed.length,
        toolUsed: false,
        fallbackUsed: false,
        error: privacyEval.blocked ? privacyEval.message : null,
        privateMode,
        unfinishedLessonTitle: cognitiveLive.unfinishedLessonTitle,
      });
      sendEvent('done', {
        task: route.task,
        brain: brainSpec.id,
        brainName: brainSpec.name,
        model: VISION_CENTRAL_MODEL_ID,
        executedLocally: true,
        routeMs: route.routeMs,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: false,
        fastPath: false,
        fallbackUsed: false,
        privacyBlocked: privacyEval.blocked,
        offline: offlineState.effectiveOffline,
        memoryRetrievalMs: context.retrievalMs,
        emotionState,
        cognitiveMeta: localCognitiveMeta,
      });
      res.end();
      return;
    }

    // Unified live search grounding inside main chat (news, web, academic, shopping, URL reading)
    let liveSources: LiveChatSource[] = [];
    let liveSearchNotice: string | null = null;
    let liveSearchSystemBlock = '';
    if (
      !offlineState.effectiveOffline &&
      !isPrivate &&
      privacyEval.level !== 'private' &&
      shouldRunLiveSearch(message) &&
      !hasMedia
    ) {
      const chatScopeKey = getScopeFromReq(req);
      const intent = detectChatSearchIntent(message);
      const fsStatus = getFreeSearchPublicStatus(chatScopeKey);

      if (intent.bareCommand) {
        if (fsStatus.configured) {
          liveSearchSystemBlock = `\n\nLIVE SEARCH STATUS: FreeSearch API is configured (${fsStatus.authScheme}). The user said "${message}" without specifying a topic. Briefly confirm live search is ready and ask what topic or news they would like to search for. Do not pretend a search ran.`;
        } else {
          liveSearchNotice =
            fsStatus.lastErrorMessage ||
            'FreeSearch API is not configured yet. Add your Service URL and API key in Settings → Secrets.';
          liveSearchSystemBlock = buildSearchUnavailableSystemBlock(liveSearchNotice, message);
          sendEvent('search', {
            status: 'unavailable',
            provider: 'freesearch',
            count: 0,
            sources: [],
            errorCode: fsStatus.connectionState || 'not_configured',
            notice: liveSearchNotice,
          });
        }
      } else {
        const searchStage =
          intent.kind === 'news'
            ? 'Searching live news...'
            : intent.kind === 'academic'
              ? 'Searching academic sources...'
              : intent.kind === 'read_page'
                ? 'Reading sources...'
                : 'Searching the web...';

        sendEvent('search', {
          status: intent.kind === 'read_page' ? 'reading' : 'searching',
          stage: searchStage,
          intentKind: intent.kind,
          query: intent.query.slice(0, 140),
        });

        try {
          if (intent.kind === 'read_page' && intent.url) {
            const page = await readWebpageSafely(intent.url, chatScopeKey);
            if (page.ok && page.content.length > 40) {
              sendEvent('search', {
                status: 'verifying',
                stage: 'Verifying information...',
                count: 1,
              });
              liveSources = [
                {
                  title: page.title || page.domain,
                  url: page.url,
                  domain: page.domain,
                  snippet: page.excerpt || page.content.slice(0, 260),
                  publishedAt: page.publishedAt,
                  sourceEngine: 'Page Reader',
                  recency: page.publishedAt ? 'recent' : 'undated',
                },
              ];
              liveSearchSystemBlock = buildLiveSearchSystemBlock({
                query: intent.url,
                intentKind: 'read_page',
                providerUsed: 'Safe Webpage Reader',
                results: liveSources,
                extractedExcerpt: { url: page.url, title: page.title, content: page.content },
              });
              sendEvent('search', {
                status: 'done',
                stage: 'Reading sources...',
                provider: 'reader',
                count: 1,
                sources: liveSources,
                notice: null,
              });
            } else {
              liveSearchNotice = page.error || 'Could not read that URL.';
              liveSearchSystemBlock = buildSearchUnavailableSystemBlock(liveSearchNotice, intent.url);
              sendEvent('search', {
                status: 'unavailable',
                count: 0,
                sources: [],
                errorCode: 'service_unavailable',
                notice: liveSearchNotice,
              });
            }
          } else if (intent.kind === 'news') {
            const fsConfigured = isFreeSearchConfigured(chatScopeKey);
            let fsNewsError: string | null = null;
            let fsNewsErrorCode: string | null = null;
            let fsNewsItems: typeof liveSources = [];

            if (fsConfigured) {
              const fsNews = await searchFreeSearchNews({
                query: intent.query.slice(0, 200),
                category: intent.newsCategory || 'breaking',
                region: intent.newsCategory === 'world' ? 'wt-wt' : 'in-en',
                maxResults: 8,
                timeRange: 'week',
                scopeKey: chatScopeKey,
              });
              if (fsNews.ok && fsNews.items.length > 0) {
                fsNewsItems = newsItemsToChatSources(fsNews.items);
              } else {
                fsNewsError = fsNews.error || 'FreeSearch /news returned no results.';
                fsNewsErrorCode = fsNews.errorCode || 'no_results';
              }
            }

            if (fsNewsItems.length > 0) {
              sendEvent('search', {
                status: 'verifying',
                stage: 'Verifying information...',
                count: fsNewsItems.length,
              });
              liveSources = fsNewsItems;
              liveSearchSystemBlock = buildLiveSearchSystemBlock({
                query: intent.query,
                intentKind: 'news',
                providerUsed: 'FreeSearch API (/news)',
                results: liveSources,
              });
              sendEvent('search', {
                status: 'done',
                provider: 'freesearch',
                count: liveSources.length,
                sources: liveSources,
                notice: null,
              });
            } else {
              // Fallback to official live RSS news feeds while reporting real FreeSearch status honestly
              const rssRes = await fetchNewsIntelligence({
                category: intent.newsCategory || 'breaking',
                customTopic: intent.newsCategory === 'custom' ? intent.query : undefined,
              }).catch(() => null);

              if (rssRes && rssRes.items.length > 0) {
                sendEvent('search', {
                  status: 'verifying',
                  stage: 'Verifying information...',
                  count: Math.min(rssRes.items.length, 8),
                });
                liveSources = newsItemsToChatSources(rssRes.items);
                liveSearchNotice = fsConfigured
                  ? `FreeSearch /news issue (${fsNewsErrorCode || 'unavailable'}: ${fsNewsError}); showing live news from public RSS feeds.`
                  : 'FreeSearch API is not configured (Settings → Secrets); showing live news from public RSS feeds.';
                liveSearchSystemBlock = buildLiveSearchSystemBlock({
                  query: intent.query,
                  intentKind: 'news',
                  providerUsed: 'Public News RSS Feeds',
                  results: liveSources,
                  searchNotice: liveSearchNotice,
                });
                sendEvent('search', {
                  status: 'done',
                  provider: 'public_news',
                  count: liveSources.length,
                  sources: liveSources,
                  notice: liveSearchNotice,
                });
              } else {
                liveSearchNotice = fsConfigured
                  ? fsNewsError || 'Live news retrieval failed from both FreeSearch and public feeds.'
                  : 'FreeSearch API is not configured in Settings → Secrets, and public news feeds returned no articles.';
                liveSearchSystemBlock = buildSearchUnavailableSystemBlock(liveSearchNotice, intent.query);
                sendEvent('search', {
                  status: 'unavailable',
                  provider: 'freesearch',
                  count: 0,
                  sources: [],
                  errorCode: fsNewsErrorCode || fsStatus.connectionState || 'service_unavailable',
                  notice: liveSearchNotice,
                });
              }
            }
          } else if (intent.kind === 'academic') {
            const acadRes = await searchAcademicPapers({
              query: intent.query.slice(0, 200),
              openAccessOnly: intent.openAccessOnly,
              limit: 6,
            }).catch(() => null);
            if (acadRes && acadRes.papers.length > 0) {
              sendEvent('search', {
                status: 'verifying',
                stage: 'Verifying information...',
                count: acadRes.papers.length,
              });
              liveSources = papersToChatSources(acadRes.papers);
              liveSearchSystemBlock = buildLiveSearchSystemBlock({
                query: intent.query,
                intentKind: 'academic',
                providerUsed: 'OpenAlex / arXiv / Crossref / PubMed',
                results: liveSources,
              });
              sendEvent('search', {
                status: 'done',
                provider: 'academic',
                count: liveSources.length,
                sources: liveSources,
                notice: null,
              });
            } else {
              const webFallback = await performWebSearch({
                query: intent.query.slice(0, 200),
                category: 'science',
                region: 'in-en',
                limit: 6,
                scopeKey: chatScopeKey,
              });
              if (webFallback.ok && webFallback.results.length > 0) {
                sendEvent('search', {
                  status: 'verifying',
                  stage: 'Verifying information...',
                  count: webFallback.results.length,
                });
                liveSources = toLiveChatSources(webFallback.results);
                liveSearchSystemBlock = buildLiveSearchSystemBlock({
                  query: intent.query,
                  intentKind: 'academic',
                  providerUsed: webFallback.providerUsed === 'freesearch' ? 'FreeSearch API' : 'Open Public Search APIs',
                  results: liveSources,
                });
                sendEvent('search', {
                  status: 'done',
                  provider: webFallback.providerUsed,
                  count: liveSources.length,
                  sources: liveSources,
                  notice: null,
                });
              } else {
                liveSearchNotice = webFallback.errors[0] || 'No academic papers or web sources were found for this query.';
                liveSearchSystemBlock = buildSearchUnavailableSystemBlock(liveSearchNotice, intent.query);
                sendEvent('search', {
                  status: 'unavailable',
                  count: 0,
                  sources: [],
                  errorCode: webFallback.errorCode || 'no_results',
                  notice: liveSearchNotice,
                });
              }
            }
          } else {
            // General web search, current events, fact checking, product research
            const searchRes = await performWebSearch({
              query: intent.query.slice(0, 220),
              category: intent.searchCategory,
              region: 'in-en',
              limit: 6,
              instantAnswer: true,
              scopeKey: chatScopeKey,
            });
            if (searchRes.ok && searchRes.results.length > 0) {
              liveSources = toLiveChatSources(searchRes.results);
              let extractedExcerpt: { url: string; title: string; content: string } | null = null;
              if (/\b(explain|summari[sz]e|research|deep dive|compare|read|details|fact[- ]?check|verify)\b/i.test(message)) {
                const topUrl = searchRes.results[0]?.url;
                if (topUrl) {
                  sendEvent('search', {
                    status: 'reading',
                    stage: 'Reading sources...',
                    count: liveSources.length,
                  });
                  const page = await readWebpageSafely(topUrl, chatScopeKey).catch(() => null);
                  if (page?.ok && page.content.length > 100) {
                    extractedExcerpt = { url: page.url, title: page.title, content: page.content };
                  }
                }
              }
              sendEvent('search', {
                status: 'verifying',
                stage: 'Verifying information...',
                count: liveSources.length,
              });
              liveSearchNotice =
                searchRes.providerUsed === 'freesearch'
                  ? null
                  : searchRes.freeSearchConfigured && searchRes.errors.length
                    ? `FreeSearch unavailable (${searchRes.errorCode || 'error'}: ${searchRes.errors[0]}); answered using open public sources.`
                    : !searchRes.freeSearchConfigured
                      ? 'FreeSearch API is not configured (Settings → Secrets); answered using open public sources.'
                      : null;
              liveSearchSystemBlock = buildLiveSearchSystemBlock({
                query: intent.query,
                intentKind: intent.kind,
                providerUsed: searchRes.providerUsed === 'freesearch' ? 'FreeSearch API' : 'Open Public Search APIs',
                results: liveSources,
                extractedExcerpt,
                instantAnswer: searchRes.instantAnswer,
                searchNotice: liveSearchNotice,
              });
              sendEvent('search', {
                status: 'done',
                provider: searchRes.providerUsed,
                count: liveSources.length,
                sources: liveSources,
                notice: liveSearchNotice,
              });
            } else {
              liveSearchNotice =
                searchRes.errors[0] ||
                (fsStatus.configured
                  ? 'FreeSearch returned no results for this query.'
                  : 'FreeSearch API is not configured yet (Settings → Secrets), and public search APIs returned no results.');
              liveSearchSystemBlock = buildSearchUnavailableSystemBlock(liveSearchNotice, intent.query);
              sendEvent('search', {
                status: 'unavailable',
                provider: searchRes.providerUsed,
                count: 0,
                sources: [],
                errorCode: searchRes.errorCode || 'no_results',
                notice: liveSearchNotice,
              });
            }
          }
        } catch (err) {
          const safeReason = err instanceof Error ? err.message.slice(0, 180) : 'network error';
          liveSearchNotice = `Live web search failed (${safeReason}).`;
          liveSearchSystemBlock = buildSearchUnavailableSystemBlock(liveSearchNotice, intent.query);
          sendEvent('search', {
            status: 'unavailable',
            count: 0,
            sources: [],
            errorCode: 'network_error',
            notice: liveSearchNotice,
          });
        }
      }
    }

    const effectiveSystemPrompt = liveSearchSystemBlock
      ? `${unifiedSystemPrompt}${liveSearchSystemBlock}`
      : unifiedSystemPrompt;

    let fullAssistantText = '';
    const streamFilter = createStreamingReplyFilter();
    try {
      // Strictly route ALL 22 specialist brains through the single central model:
      // nvidia/nemotron-3.5-super-vl:free (zero model switching, zero auto-router)
      const invokeModel = (overrideAttachments: VisionMediaAttachment[], overrideSystemPrompt: string) =>
        callVisionUnifiedModel({
          brainId: brainSpec.id,
          brainName: brainSpec.name,
          task: route.task,
          systemPrompt: overrideSystemPrompt,
          message: message.slice(0, 8000),
          history: sanitizedHistory,
          attachments: overrideAttachments,
          apiKey,
          nvidiaApiKey,
          temperature: brainSpec.temperature,
          isPrivate: privacyEval.level === 'private',
          privateApproved,
          useCache,
          enableTools:
            !liveSearchSystemBlock &&
            body.enableTools !== false &&
            brainSpec.permittedTools.length > 0 &&
            overrideAttachments.length === 0,
          userId,
          userConfirmedTools: body.userConfirmedTools === true,
          stream: true,
          priority: 'high',
          signal: abortController.signal,
          onFailover: (failoverEv) => {
            sendEvent('failover', failoverEv);
          },
          onRetry: (retryEv) => {
            sendEvent('retry', {
              attempt: retryEv.attempt,
              maxRetries: retryEv.maxRetries,
              delayMs: retryEv.delayMs,
              httpStatus: retryEv.httpStatus,
              code: retryEv.code,
              message:
                retryEv.httpStatus === 429
                  ? NEMOTRON_BUSY_MESSAGE
                  : retryEv.message,
              retryAfterMs: retryEv.retryAfterMs,
              model: retryEv.model,
              provider: retryEv.provider,
            });
          },
          onToolEvent: (toolEv) => sendEvent('tool', toolEv),
          onToken: (delta) => {
            const cleanDelta = streamFilter.push(delta);
            if (cleanDelta) {
              fullAssistantText += cleanDelta;
              sendEvent('token', { delta: cleanDelta });
            }
          },
        });

      let result: Awaited<ReturnType<typeof callVisionUnifiedModel>>;
      try {
        result = await invokeModel(rawAttachments, effectiveSystemPrompt);
      } catch (primaryErr) {
        const isImageUpstreamError =
          rawAttachments.length > 0 &&
          primaryErr instanceof VisionApiError &&
          (primaryErr.code === 'UPSTREAM_ERROR' || primaryErr.code === 'INVALID_MEDIA') &&
          primaryErr.httpStatus !== 401 &&
          primaryErr.httpStatus !== 403 &&
          primaryErr.httpStatus !== 429 &&
          !abortController.signal.aborted;
        if (!isImageUpstreamError) {
          throw primaryErr;
        }
        // Same single model (zero model switching): retry using real on-device MediaPipe detections only
        const honestFallbackPrompt = localVisionContext
          ? `${unifiedSystemPrompt}\n\nNote: The raw camera frame couldn't be processed right now by the upstream endpoint. Rely ONLY on the real MediaPipe detections above and answer naturally. Never invent unseen details — briefly mention you're answering from live local detections if the question asks for visual detail you don't have.`
          : `${unifiedSystemPrompt}\n\nNote: Live Vision is active, but the upstream endpoint couldn't process the camera frame right now and no local detections are available. Tell the user naturally and honestly to try again in a moment — never claim you lack webcam access or invent what you see.`;
        result = await invokeModel([], honestFallbackPrompt);
      }

      const tail = streamFilter.flush();
      if (tail) {
        fullAssistantText += tail;
        sendEvent('token', { delta: tail });
      }
      const finalExtracted = extractCleanAssistantReply(fullAssistantText || result.content);
      const cleanFinalText = finalExtracted.reply || fullAssistantText;
      if (finalExtracted.metadata) {
        if (finalExtracted.metadata.userEmotion) {
          emotionState.detectedUserEmotion = finalExtracted.metadata.userEmotion;
        }
        if (finalExtracted.metadata.jarvisEmotion) {
          emotionState.conversationalIntention = finalExtracted.metadata.jarvisEmotion;
          emotionState.sphereExpression = finalExtracted.metadata.jarvisEmotion;
        }
        if (typeof finalExtracted.metadata.confidence === 'number') {
          emotionState.confidence = finalExtracted.metadata.confidence;
        }
        if (finalExtracted.metadata.reason) {
          emotionState.reason = finalExtracted.metadata.reason;
        }
      }
      fullAssistantText = cleanFinalText;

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
        tier: 'free',
        latencyMs: totalMs,
        ok: true,
      });

      const cognitiveMeta = completeCognitiveTurn({
        scope: userId,
        taskId: cognitiveTurn.taskId,
        brainId: result.brain,
        taskName: route.task,
        latencyMs: totalMs,
        ok: true,
        memoryRetrievedCount: context.memoriesUsed.length,
        toolUsed: result.toolResults.length > 0,
        fallbackUsed: result.fallbackUsed,
        privateMode,
        unfinishedLessonTitle: cognitiveLive.unfinishedLessonTitle,
        userCorrected: cognitiveTurn.learningAction === 'created' && /\b(no|actually|correction|wrong)\b/i.test(message),
        assistantEmotionOverride: finalExtracted.metadata?.jarvisEmotion,
      });

      sendEvent('done', {
        task: route.task,
        brain: result.brain,
        brainName: brainSpec.name,
        executionMode: brainSpec.executionMode,
        model: result.model,
        provider: result.provider,
        routeMs: route.routeMs,
        firstTokenMs: result.firstTokenMs,
        totalMs,
        usage: result.usage,
        cacheHit: result.cacheHit,
        cacheSource: result.cacheSource,
        fastPath: false,
        fallbackUsed: result.fallbackUsed,
        failoverFrom: result.failoverFrom ?? null,
        privacyBlocked: result.privacyBlocked ?? false,
        attempts: result.attempts,
        toolResults: result.toolResults,
        memoryRetrievalMs: context.retrievalMs,
        emotionState,
        cognitiveMeta,
        ...(liveSources.length > 0 ? { sources: liveSources } : {}),
        ...(liveSearchNotice ? { searchNotice: liveSearchNotice } : {}),
      });
      void listDiscoveredModels;
      void multiProviderOrchestrator;
    } catch (err) {
      const totalMs = Number((performance.now() - totalStart).toFixed(2));
      const isVisionErr = err instanceof VisionApiError;
      const errCode = isVisionErr ? err.code : 'UPSTREAM_ERROR';
      const httpStatus = isVisionErr ? err.httpStatus : 502;
      const retryAfterMs = isVisionErr ? err.retryAfterMs : null;
      const retryable = isVisionErr ? err.retryable : false;
      const errMsg = redactPotentialSecrets(
        err instanceof Error ? err.message : 'Streaming failed.',
      );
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
        error: `${errCode} (HTTP ${httpStatus})`,
      });
      recordBrainExecution({
        brainId: route.brain,
        modelId: brainSpec.primaryModel,
        tier: 'free',
        latencyMs: totalMs,
        ok: false,
      });
      completeCognitiveTurn({
        scope: userId,
        taskId: cognitiveTurn.taskId,
        brainId: route.brain,
        taskName: route.task,
        latencyMs: totalMs,
        ok: false,
        memoryRetrievedCount: context.memoriesUsed.length,
        toolUsed: false,
        fallbackUsed: false,
        error: `${errCode}: ${errMsg}`,
        privateMode,
      });
      logAuditEvent({
        level: errCode === 'CANCELLED' ? 'info' : 'error',
        category: 'stream',
        message: `Stream error for ${route.brain}: ${errCode} (HTTP ${httpStatus})`,
        meta: {
          task: route.task,
          totalMs,
          code: errCode,
          httpStatus,
          retryAfterMs,
          retryable,
        },
      });
      sendEvent('error', {
        error: errMsg,
        code: errCode,
        httpStatus,
        retryAfterMs,
        retryable,
        model: VISION_CENTRAL_MODEL_ID,
      });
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

  // Spatial natural-language command interpreter (reuses Nemotron via OpenRouter + vision specialist brain)
  app.post('/api/v2/spatial/interpret', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const command = typeof body.command === 'string' ? body.command.trim().slice(0, 600) : '';
    if (!command) {
      res.status(400).json({ ok: false, error: 'Missing command text.' });
      return;
    }
    const apiKey = resolvePhase1OpenRouterKey(req);
    const nvidiaApiKey = resolveNvidiaDirectKey(req);
    if (!apiKey && !nvidiaApiKey) {
      res.json({
        ok: true,
        usedFallback: true,
        result: null,
        reason: 'No AI provider API key configured; use deterministic local spatial parser.',
      });
      return;
    }
    const allowedPresets = [
      'human_brain', 'atom', 'solar_system', 'human_skeleton', 'human_anatomy',
      'nervous_system', 'planet', 'molecule', 'neural_network', 'math_graph',
      'economic_graph', 'psychology_model', 'mechanical', 'architecture',
    ];
    const spatialAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) spatialAbort.abort();
    });
    try {
      const result = await callVisionUnifiedModel({
        brainId: 'vision',
        brainName: 'Spatial Vision Specialist',
        task: 'vision_analysis',
        systemPrompt: [
          'You are VISION\'s Spatial Intelligence command interpreter.',
          `Available 3D presets: ${allowedPresets.join(', ')}.`,
          'Return ONLY valid minified JSON with keys:',
          '{"action":"show_preset|enter_hologram|enter_ar|exit_spatial|explode|rotate|zoom|move|reset_object|none","preset":"<one allowed preset or null>","explode":boolean,"conceptTitle":"short title","explanation":"concise 1-2 sentence educational explanation","spokenReply":"brief spoken confirmation"}',
        ].join(' '),
        message: command,
        history: [],
        attachments: [],
        apiKey,
        nvidiaApiKey,
        temperature: 0.2,
        isPrivate: false,
        privateApproved: true,
        useCache: false,
        enableTools: false,
        userId: getScopeFromReq(req),
        userConfirmedTools: false,
        stream: false,
        priority: 'background',
        maxRetries: 0,
        signal: spatialAbort.signal,
      });
      const raw = (result.content || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      let parsed: Record<string, unknown> | null = null;
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }
      if (parsed && typeof parsed.preset === 'string' && !allowedPresets.includes(parsed.preset)) {
        parsed.preset = null;
      }
      res.json({
        ok: true,
        usedFallback: !parsed,
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
        failoverFrom: result.failoverFrom ?? null,
        result: parsed,
      });
    } catch (err) {
      const isVisionErr = err instanceof VisionApiError;
      const rateLimited = isVisionErr && (err.code === 'RATE_LIMITED' || err.httpStatus === 429);
      res.json({
        ok: true,
        usedFallback: true,
        result: null,
        rateLimited,
        code: isVisionErr ? err.code : 'UPSTREAM_ERROR',
        httpStatus: isVisionErr ? err.httpStatus : 502,
        retryAfterMs: isVisionErr ? err.retryAfterMs : null,
        reason: rateLimited
          ? NEMOTRON_BUSY_MESSAGE
          : redactPotentialSecrets(err instanceof Error ? err.message : 'Spatial interpretation failed.'),
      });
    }
  });

  app.get('/api/v2/queue/status', (_req, res) => {
    res.json({ ok: true, queue: getQueueSnapshot() });
  });

  app.post('/api/v2/queue/cancel', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawPriority = typeof body.priority === 'string' ? body.priority : undefined;
    const priority =
      rawPriority === 'high' || rawPriority === 'normal' || rawPriority === 'background'
        ? rawPriority
        : 'background';
    const cancelled = cancelQueuedRequests({
      priority,
      reason: 'Cancelled queued request at user request.',
    });
    res.json({ ok: true, cancelled, queue: getQueueSnapshot() });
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
    const current = loadVoiceSettings(scopeKey);
    const nextPatch: Partial<PersistentVoiceSettings> = { ...body };
    if (
      typeof body.elevenLabsVoiceId === 'string' &&
      body.elevenLabsVoiceId.trim() &&
      !Array.isArray(body.recentVoiceIds)
    ) {
      const cleaned = sanitizeElevenLabsVoiceId(body.elevenLabsVoiceId);
      if (cleaned !== current.elevenLabsVoiceId || current.recentVoiceIds.length === 0) {
        const deduped = [cleaned, ...current.recentVoiceIds.filter((id) => id !== cleaned)].slice(0, 16);
        nextPatch.recentVoiceIds = deduped;
      }
    }
    const saved = saveVoiceSettings(scopeKey, nextPatch);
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

  // --- System Diagnostics & Non-Secret Settings Export ---
  app.get('/api/diagnostics/system', (_req, res) => {
    let appVersion = '0.0.0';
    let appName = 'VISION';
    try {
      const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string; name?: string };
      if (typeof pkg.version === 'string') appVersion = pkg.version;
      if (typeof pkg.name === 'string') appName = pkg.name;
    } catch {
      // ignore missing package.json
    }
    const cpus = os.cpus();
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const procMem = process.memoryUsage();
    const cacheStats = getResponseCacheStats();
    res.json({
      ok: true,
      app: {
        name: appName,
        version: appVersion,
        nodeVersion: process.version,
        processUptimeSec: Math.round(process.uptime()),
      },
      system: {
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
        hostname: os.hostname(),
        uptimeSec: Math.round(os.uptime()),
        cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
        cpuCores: cpus.length,
        loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
        memoryTotalBytes: totalMemBytes,
        memoryFreeBytes: freeMemBytes,
        memoryUsedBytes: usedMemBytes,
        memoryUsedPct: totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0,
        processRssBytes: procMem.rss,
        processHeapUsedBytes: procMem.heapUsed,
        processHeapTotalBytes: procMem.heapTotal,
      },
      gpu: {
        gpuUsageAvailable: false,
        note: 'Server runtime cannot read live GPU utilization without a native daemon; inspect the browser WebGL renderer on this page or run the optional Windows PC Agent.',
      },
      targetHardware: {
        cpu: 'AMD Ryzen 5 7535HS',
        gpu: 'NVIDIA GeForce RTX 3050 6GB',
        ram: '16 GB',
        os: 'Windows 11',
      },
      cache: cacheStats,
      previewCacheEntries: previewCache.size,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/settings/export', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const voiceSettings = loadVoiceSettings(scopeKey);
    const registry = loadBrainRegistry();
    const modelConfig = getCentralModelConfig();
    const credentials = buildAllProviderStatuses(scopeKey);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      schema: 'vision-settings-export/v1',
      exportedAt: new Date().toISOString(),
      modelConfig,
      brainsCount: registry.brains.filter((b) => !b.isExtra).length,
      voiceSettings,
      credentialState: Object.fromEntries(
        Object.entries(credentials).map(([k, v]) => [
          k,
          { configured: v.configured, source: v.source, lastVerifiedAt: v.lastVerifiedAt },
        ]),
      ),
      note: 'Secret API keys are intentionally excluded from this export.',
    });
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
  app.use('/api/v2/pc', requireHostedAuthOrLocal);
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
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      app?: string;
      title?: string;
      body?: string;
      source?: NotificationSource;
    };
    const item = pushNotification({
      app: String(body.app ?? 'System'),
      title: String(body.title ?? ''),
      body: String(body.body ?? ''),
      source: body.source,
    });
    res.json({ ok: true, item, guarded: guardUntrustedData({ source: 'notification', content: `${item.title} ${item.body}` }).injectionDetected });
  });

  // Live intelligence news headlines (strictly allowlisted RSS/Atom feeds)
  app.get('/api/news/headlines', async (req, res) => {
    const topic = typeof req.query.topic === 'string' ? req.query.topic : 'all';
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const data = await fetchNewsHeadlines(topic, refresh);
    res.status(data.ok || data.items.length > 0 ? 200 : 502).json(data);
  });

  // --- JARVIS Global Search & Intelligence Engine (/api/v2/research/*) ---
  // Primary: hosted FreeSearch API on Render (server-side secrets only) + free public APIs fallback.

  const makeOnlineSynthesizer = (req: AuthRequest) => {
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock || cfg.mode === 'offline') return undefined;
    const openRouterKey = resolvePhase1OpenRouterKey(req);
    const nvidiaKey = resolveNvidiaDirectKey(req);
    const policy = getProviderRoutingPolicy();
    if (!openRouterKey && !nvidiaKey) return undefined;

    return async (prompt: string): Promise<{ text: string; model: string } | null> => {
      const useNvidia = (policy.primaryProvider === 'nvidia' && Boolean(nvidiaKey)) || !openRouterKey;
      const endpoint = useNvidia
        ? 'https://integrate.api.nvidia.com/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const apiKey = useNvidia ? nvidiaKey! : openRouterKey!;
      const model = useNvidia ? policy.nvidiaModelId : cfg.preferredOnlineModel || policy.openrouterModelId;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            ...(useNvidia ? {} : { 'X-Title': 'JARVIS Research Engine' }),
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            max_tokens: 950,
            messages: [
              { role: 'system', content: 'You are JARVIS, a grounded evidence-based research engine. Output strictly valid JSON when requested. Never fabricate facts, DOIs, prices, or URLs.' },
              { role: 'user', content: prompt },
            ],
          }),
          signal: AbortSignal.timeout(22_000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content?.trim() || '';
        return text ? { text, model } : null;
      } catch {
        return null;
      }
    };
  };

  app.get('/api/v2/research/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    const vault = getResearchVaultSnapshot();
    const fsStatus = getFreeSearchPublicStatus(scopeKey);
    const meta = getHealthSummaryMeta();
    res.json({
      ok: true,
      offlineLock: Boolean(cfg.offlineLock),
      aiMode: cfg.offlineLock ? 'offline' : cfg.mode,
      providers: {
        freesearch: fsStatus.configured,
        public: true,
      },
      freeSearch: fsStatus,
      unpaywallConfigured: Boolean((process.env.UNPAYWALL_EMAIL || '').trim()),
      academicSources: [
        'openalex',
        'crossref',
        'arxiv',
        'pubmed',
        'europe_pmc',
        'biorxiv',
        'medrxiv',
        'doaj',
        'semantic_scholar',
      ],
      lastSuccessfulSearchAt: meta.lastSuccessfulSearchAt,
      totalCacheHits: meta.totalCacheHits,
      vaultCounts: {
        sources: vault.sources.length,
        collections: vault.collections.length,
        history: vault.history.length,
        investigations: vault.recentInvestigations.length,
      },
    });
  });

  // Read-only non-secret status summary (no API keys or Render URLs ever exposed)
  app.get('/api/v2/research/config', optionalAuth, (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      freeSearch: getFreeSearchPublicStatus(getScopeFromReq(req)),
      unpaywallConfigured: Boolean((process.env.UNPAYWALL_EMAIL || '').trim()),
    });
  });

  // --- Authenticated FreeSearch API credential management (encrypted server vault) ---

  app.get('/api/v2/research/freesearch/config', requireHostedAuthOrLocal, (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const scopeKey = getScopeFromReq(req);
    res.json({
      ok: true,
      freeSearch: getFreeSearchPublicStatus(scopeKey),
      storage: getStorageModeInfo(),
    });
  });

  app.put('/api/v2/research/freesearch/config', requireHostedAuthOrLocal, (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const scopeKey = getScopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      serviceUrl?: unknown;
      apiKey?: unknown;
      authScheme?: unknown;
      customHeaderName?: unknown;
    };

    const existing = loadPersistedFreeSearchConfig(scopeKey);
    let nextServiceUrl: string | undefined;
    if (body.serviceUrl !== undefined && body.serviceUrl !== null && String(body.serviceUrl).trim() !== '') {
      if (typeof body.serviceUrl !== 'string') {
        res.status(400).json({ ok: false, connectionState: 'invalid_url', error: 'Service URL must be a string.' });
        return;
      }
      const validated = validateFreeSearchBaseUrl(body.serviceUrl);
      if (!validated) {
        res.status(400).json({
          ok: false,
          connectionState: 'invalid_url',
          error: 'Service URL must be a public https:// URL without embedded credentials or private/local hosts.',
        });
        return;
      }
      nextServiceUrl = validated;
    }

    let nextApiKey: string | undefined;
    if (body.apiKey !== undefined && body.apiKey !== null && String(body.apiKey).trim() !== '') {
      if (typeof body.apiKey !== 'string') {
        res.status(400).json({ ok: false, error: 'API key must be a string.' });
        return;
      }
      const trimmedKey = body.apiKey.trim();
      if (trimmedKey.length < 4 || trimmedKey.length > 512) {
        res.status(400).json({ ok: false, error: 'API key length must be between 4 and 512 characters.' });
        return;
      }
      if (/[\r\n]/.test(trimmedKey)) {
        res.status(400).json({ ok: false, error: 'API key contains invalid control characters.' });
        return;
      }
      nextApiKey = trimmedKey;
    }

    const rawScheme =
      typeof body.authScheme === 'string'
        ? body.authScheme.trim().toLowerCase()
        : existing?.authScheme || 'x-api-key';
    if (rawScheme !== 'x-api-key' && rawScheme !== 'bearer' && rawScheme !== 'custom') {
      res.status(400).json({
        ok: false,
        error: 'Authentication scheme must be x-api-key, bearer, or custom.',
      });
      return;
    }
    const authScheme: StoredFreeSearchAuthScheme = rawScheme;

    let customHeaderName: string | null = null;
    if (authScheme === 'custom') {
      const candidate =
        body.customHeaderName !== undefined
          ? (typeof body.customHeaderName === 'string' ? body.customHeaderName : '')
          : (existing?.customHeaderName || '');
      const validHeader = validateCustomHeaderName(candidate);
      if (!validHeader) {
        res.status(400).json({
          ok: false,
          error: 'Custom header name must be 2–64 letters, digits, or hyphens and cannot be a restricted transport header.',
        });
        return;
      }
      customHeaderName = validHeader;
    }

    if (!nextServiceUrl && !nextApiKey && !existing?.baseUrl && !existing?.apiKey && body.authScheme === undefined) {
      res.status(400).json({
        ok: false,
        connectionState: 'not_configured',
        error: 'Provide a Service URL and/or API Key to save configuration.',
      });
      return;
    }

    savePersistedFreeSearchConfig(scopeKey, {
      ...(nextServiceUrl ? { baseUrl: nextServiceUrl } : {}),
      ...(nextApiKey ? { apiKey: nextApiKey } : {}),
      authScheme,
      customHeaderName,
    });
    clearFreeSearchCaches(scopeKey);

    res.json({
      ok: true,
      freeSearch: getFreeSearchPublicStatus(scopeKey),
      message: nextApiKey && !nextServiceUrl
        ? 'API key updated and encrypted on the server.'
        : 'FreeSearch configuration saved securely on the server.',
    });
  });

  app.post('/api/v2/research/freesearch/test', requireHostedAuthOrLocal, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        connectionState: 'service_unavailable',
        error: 'Offline Lock is enabled. Disable Offline Lock to test FreeSearch connectivity.',
      });
      return;
    }
    const scopeKey = getScopeFromReq(req);
    const result = await testFreeSearchConnection(scopeKey);
    res.json(result);
  });

  app.delete('/api/v2/research/freesearch/config', requireHostedAuthOrLocal, (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const scopeKey = getScopeFromReq(req);
    const keyOnly = req.query.mode === 'key_only';
    const removed = keyOnly
      ? deletePersistedFreeSearchApiKeyOnly(scopeKey)
      : deletePersistedFreeSearchConfig(scopeKey);
    clearFreeSearchCaches(scopeKey);
    res.json({
      ok: true,
      removed,
      freeSearch: getFreeSearchPublicStatus(scopeKey),
      message: keyOnly
        ? 'Saved FreeSearch API key removed from the server vault.'
        : 'Saved FreeSearch credentials removed from the server vault.',
    });
  });

  app.get('/api/v2/research/health', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    const fsStatus = getFreeSearchPublicStatus(scopeKey);
    const probe = cfg.offlineLock
      ? {
          configured: fsStatus.configured,
          hasApiKey: fsStatus.hasApiKey,
          reachable: false,
          status: fsStatus.configured ? 'offline' : 'unconfigured',
          connectionState: fsStatus.configured ? 'service_unavailable' : 'not_configured',
          latencyMs: null,
          engineCount: null,
          errorCode: fsStatus.configured ? 'service_unavailable' : 'unconfigured',
          message: 'Offline Lock active — live probes paused.',
          checkedAtIso: new Date().toISOString(),
        }
      : await probeFreeSearchHealth(scopeKey);
    const meta = getHealthSummaryMeta();
    res.json({
      ok: true,
      offlineLock: Boolean(cfg.offlineLock),
      aiMode: cfg.offlineLock ? 'offline' : cfg.mode,
      freeSearch: {
        ...fsStatus,
        reachable: probe.reachable,
        status: probe.status,
        connectionState: probe.connectionState,
        latencyMs: probe.latencyMs,
        engineCount: probe.engineCount ?? fsStatus.engineCount,
        lastErrorCode: probe.errorCode,
        message: probe.message,
      },
      unpaywallConfigured: Boolean((process.env.UNPAYWALL_EMAIL || '').trim()),
      providers: getProviderHealthList(),
      lastSuccessfulSearchAt: meta.lastSuccessfulSearchAt,
      totalCacheHits: meta.totalCacheHits,
      checkedAtIso: new Date().toISOString(),
    });
  });

  app.get('/api/v2/research/engines', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({ ok: false, code: 'OFFLINE_LOCKED', error: 'Offline Lock is enabled.' });
      return;
    }
    const data = await listFreeSearchEngines(scopeKey);
    res.status(data.ok ? 200 : data.configured ? 502 : 503).json(data);
  });

  app.post('/api/v2/research/extract', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({ ok: false, code: 'OFFLINE_LOCKED', error: 'Offline Lock is enabled.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { url?: string };
    if (typeof body.url !== 'string' || !body.url.trim()) {
      res.status(400).json({ ok: false, error: 'A valid public url is required.' });
      return;
    }
    if (isFreeSearchConfigured(scopeKey)) {
      const ext = await extractWithFreeSearch(body.url.trim(), scopeKey);
      if (ext.ok) {
        res.json({ ...ext, provider: 'freesearch' });
        return;
      }
    }
    const fallback = await readWebpageSafely(body.url.trim(), scopeKey);
    res.status(fallback.ok ? 200 : 400).json({ ...fallback, provider: 'direct_reader' });
  });

  app.post('/api/v2/research/web', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        code: 'OFFLINE_LOCKED',
        error: 'Offline Lock is enabled. Live web search is blocked until Offline Lock is turned off.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      query?: string;
      category?: SearchCategory;
      provider?: SearchProviderId;
      region?: string;
      timeRange?: 'day' | 'week' | 'month' | 'year' | '';
      mode?: string;
      instantAnswer?: boolean;
      limit?: number;
      refresh?: boolean;
    };
    const data = await performWebSearch({
      query: typeof body.query === 'string' ? body.query : '',
      category: body.category || 'general',
      preferredProvider: body.provider === 'freesearch' || body.provider === 'public' ? body.provider : 'auto',
      region: typeof body.region === 'string' && body.region.trim() ? body.region.trim() : 'in-en',
      timeRange:
        body.timeRange === 'day' || body.timeRange === 'week' || body.timeRange === 'month' || body.timeRange === 'year'
          ? body.timeRange
          : undefined,
      mode: typeof body.mode === 'string' ? body.mode.trim() : undefined,
      instantAnswer: typeof body.instantAnswer === 'boolean' ? body.instantAnswer : true,
      limit: typeof body.limit === 'number' ? body.limit : 12,
      forceRefresh: Boolean(body.refresh),
      scopeKey,
    });
    if (data.query) {
      recordSearchHistory({ kind: 'web', query: data.query, resultCount: data.results.length });
    }
    res.status(data.ok ? 200 : 502).json(data);
  });

  app.post('/api/v2/research/shopping', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        code: 'OFFLINE_LOCKED',
        error: 'Offline Lock is enabled. Live product discovery is blocked while offline.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      query?: string;
      budgetInr?: number | null;
      region?: 'IN' | 'GLOBAL';
      limit?: number;
    };
    const data = await discoverProducts({
      query: typeof body.query === 'string' ? body.query : '',
      budgetInr: typeof body.budgetInr === 'number' && Number.isFinite(body.budgetInr) ? body.budgetInr : null,
      region: body.region === 'GLOBAL' ? 'GLOBAL' : 'IN',
      limit: typeof body.limit === 'number' ? body.limit : 10,
      scopeKey,
    });
    if (data.query) {
      recordSearchHistory({ kind: 'shopping', query: data.query, resultCount: data.products.length });
    }
    res.status(data.ok ? 200 : 400).json(data);
  });

  app.post('/api/v2/research/read-page', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        code: 'OFFLINE_LOCKED',
        error: 'Offline Lock is enabled. External webpage retrieval is blocked.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { url?: string };
    if (typeof body.url !== 'string' || !body.url.trim()) {
      res.status(400).json({ ok: false, error: 'A valid url is required.' });
      return;
    }
    const result = await readWebpageSafely(body.url.trim(), scopeKey);
    if (result.ok) {
      recordSearchHistory({ kind: 'page', query: result.title || result.url, resultCount: 1 });
    }
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/v2/research/news', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = getScopeFromReq(req);
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        code: 'OFFLINE_LOCKED',
        error: 'Offline Lock is enabled. Live news feeds are blocked while offline.',
      });
      return;
    }
    const category = typeof req.query.category === 'string' ? req.query.category : 'breaking';
    const customTopic = typeof req.query.topic === 'string' ? req.query.topic : undefined;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const data = await fetchNewsIntelligence({ category, customTopic, forceRefresh });
    if (isFreeSearchConfigured(scopeKey)) {
      const fsQuery = customTopic?.trim() || (category === 'breaking' ? 'latest news India world' : `${category.replace(/_/g, ' ')} news`);
      const fsNews = await searchFreeSearchNews({
        query: fsQuery,
        category: data.category,
        region: category === 'world' ? 'wt-wt' : 'in-en',
        maxResults: 8,
        scopeKey,
      }).catch(() => null);
      if (fsNews?.ok && fsNews.items.length > 0) {
        const seen = new Set(data.items.map((i) => i.url.replace(/\/+$/, '').toLowerCase()));
        for (const item of fsNews.items) {
          const k = item.url.replace(/\/+$/, '').toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            data.items.unshift(item);
          }
        }
        data.sourcesChecked.push('FreeSearch API (/news)');
        data.ok = true;
      }
    }
    if (customTopic) {
      recordSearchHistory({ kind: 'news', query: customTopic, resultCount: data.items.length });
    }
    res.status(data.ok || data.items.length > 0 ? 200 : 502).json(data);
  });

  app.post('/api/v2/research/academic', optionalAuth, async (req: AuthRequest, res) => {
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        code: 'OFFLINE_LOCKED',
        error: 'Offline Lock is enabled. Live academic database queries are blocked.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as AcademicSearchQuery & {
      refresh?: boolean;
    };
    const data = await searchAcademicPapers(body, Boolean(body.refresh));
    if (data.query) {
      recordSearchHistory({ kind: 'academic', query: data.query, resultCount: data.papers.length });
    }
    res.status(data.ok || data.papers.length > 0 ? 200 : 502).json(data);
  });

  app.post('/api/v2/research/paper/read', optionalAuth, async (req: AuthRequest, res) => {
    const cfg = getDualBrainConfig();
    if (cfg.offlineLock) {
      res.status(423).json({
        ok: false,
        code: 'OFFLINE_LOCKED',
        error: 'Offline Lock is enabled. Live paper lookup is blocked while offline.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      paper?: Record<string, unknown>;
      doi?: string;
      url?: string;
      useAi?: boolean;
    };
    const report = await analyzeResearchPaper({
      paper: body.paper as Parameters<typeof analyzeResearchPaper>[0]['paper'],
      doi: typeof body.doi === 'string' ? body.doi : undefined,
      url: typeof body.url === 'string' ? body.url : undefined,
      synthesizeWithAi: body.useAi !== false ? makeOnlineSynthesizer(req) : undefined,
    });
    res.json(report);
  });

  app.post('/api/v2/research/investigate', optionalAuth, async (req: AuthRequest, res) => {
    const cfg = getDualBrainConfig();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      question?: string;
      mode?: 'online' | 'offline';
    };
    const mode: 'online' | 'offline' =
      cfg.offlineLock || cfg.mode === 'offline' || body.mode === 'offline' ? 'offline' : 'online';
    const report = await runResearchInvestigation({
      question: typeof body.question === 'string' ? body.question : '',
      mode,
      offlineLock: Boolean(cfg.offlineLock),
      synthesizeWithAi: mode === 'online' ? makeOnlineSynthesizer(req) : undefined,
    });
    if (report.question) {
      recordSearchHistory({ kind: 'agent', query: report.question, resultCount: report.citations.length });
      recordInvestigation(report);
    }
    res.status(report.ok ? 200 : 502).json(report);
  });

  // Persistent Research Vault & Offline Library API
  app.get('/api/v2/research/vault', optionalAuth, (_req, res) => {
    res.json({ ok: true, ...getResearchVaultSnapshot() });
  });

  app.post('/api/v2/research/vault/sources', optionalAuth, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Parameters<typeof saveResearchSource>[0];
    const saved = saveResearchSource(body);
    res.status(saved.ok ? 200 : 400).json(saved);
  });

  app.patch('/api/v2/research/vault/sources/:id', optionalAuth, (req, res) => {
    const updated = updateResearchSource(req.params.id, (req.body || {}) as Parameters<typeof updateResearchSource>[1]);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Saved source not found.' });
      return;
    }
    res.json({ ok: true, source: updated });
  });

  app.delete('/api/v2/research/vault/sources/:id', optionalAuth, (req, res) => {
    res.json({ ok: deleteResearchSource(req.params.id) });
  });

  app.post('/api/v2/research/vault/collections', optionalAuth, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { name?: string; description?: string };
    const col = createResearchCollection(String(body.name || ''), String(body.description || ''));
    if (!col) {
      res.status(400).json({ ok: false, error: 'Collection name is required.' });
      return;
    }
    res.json({ ok: true, collection: col });
  });

  app.delete('/api/v2/research/vault/collections/:id', optionalAuth, (req, res) => {
    res.json({ ok: deleteResearchCollection(req.params.id) });
  });

  app.get('/api/v2/research/vault/offline-search', optionalAuth, (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ ok: true, mode: 'offline', query: q, ...searchOfflineVault(q) });
  });

  app.get('/api/v2/research/academic/links', optionalAuth, (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const doi = typeof req.query.doi === 'string' ? req.query.doi : undefined;
    res.json({ ok: true, links: getExternalDiscoveryLinks(q, doi) });
  });

  app.post('/api/v2/research/vault/export-citations', optionalAuth, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      sourceIds?: string[];
      format?: CitationFormat;
    };
    const valid = new Set<CitationFormat>(['apa', 'mla', 'ieee', 'chicago', 'harvard', 'bibtex', 'ris']);
    const fmt: CitationFormat = valid.has(body.format as CitationFormat) ? (body.format as CitationFormat) : 'apa';
    const text = exportCitationsBundle(Array.isArray(body.sourceIds) ? body.sourceIds : [], fmt);
    res.json({ ok: true, format: fmt, text });
  });

  // Unified Notification Centre API
  app.get('/api/v2/notifications', (req, res) => {
    const sourceRaw = typeof req.query.source === 'string' ? req.query.source : 'all';
    const validSources = new Set(['all', 'gmail', 'whatsapp', 'instagram', 'calendar', 'pc_agent', 'system']);
    const source = (validSources.has(sourceRaw) ? sourceRaw : 'all') as NotificationSource | 'all';
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const includeDismissed = req.query.includeDismissed === '1';
    res.json({ ok: true, ...listUnifiedNotifications({ source, query, includeDismissed }) });
  });

  app.post('/api/v2/notifications/read', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { id?: string };
    if (!body.id) {
      res.status(400).json({ ok: false, error: 'id is required.' });
      return;
    }
    res.json({ ok: markNotificationRead(String(body.id)) });
  });

  app.post('/api/v2/notifications/dismiss', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { id?: string };
    res.json(dismissNotification(typeof body.id === 'string' ? body.id : undefined));
  });

  app.get('/api/v2/notifications/preferences', (_req, res) => {
    res.json({ ok: true, preferences: getNotificationPreferences() });
  });

  app.post('/api/v2/notifications/preferences', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<NotificationPreferences>;
    res.json({ ok: true, preferences: updateNotificationPreferences(body) });
  });

  app.get('/api/v2/notifications/summary', (req, res) => {
    const gmailConnected = req.query.gmailConnected === '1' || req.query.gmailConnected === 'true';
    const whatsappConnected = req.query.whatsappConnected === '1' || req.query.whatsappConnected === 'true';
    const instagramConnected = req.query.instagramConnected === '1' || req.query.instagramConnected === 'true';
    const calendarConnected = req.query.calendarConnected === '1' || req.query.calendarConnected === 'true';
    res.json({
      ok: true,
      ...buildConversationalNotificationSummary({
        gmailConnected,
        whatsappConnected,
        instagramConnected,
        calendarConnected,
      }),
    });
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
  mountUniversalIntegrationsRoutes(app);
  mountEducationRoutes(app, {
    getScopeFromReq,
    resolveOpenRouterKey: resolvePhase1OpenRouterKey,
    resolveNvidiaKey: resolveNvidiaDirectKey,
    callUnifiedModel: async (params: {
      brainId: string;
      brainName: string;
      task: string;
      systemPrompt: string;
      message: string;
      history: Array<{ role: 'user' | 'assistant'; content: string }>;
      apiKey: string;
      nvidiaApiKey: string;
      temperature: number;
      stream: boolean;
      priority: 'high' | 'normal' | 'background';
      useCache?: boolean;
      enableTools?: boolean;
      userId?: string;
      ttftTimeoutMs?: number;
      requestTimeoutMs?: number;
      maxRetries?: number;
      preferredProvider?: 'nvidia' | 'openrouter';
      allowFailover?: boolean;
      onToken?: (delta: string) => void;
      onFailover?: (ev: unknown) => void;
    }) => {
      const res = await callVisionUnifiedModel({
        brainId: params.brainId,
        brainName: params.brainName,
        task: params.task,
        systemPrompt: params.systemPrompt,
        message: params.message,
        history: params.history,
        apiKey: params.apiKey,
        nvidiaApiKey: params.nvidiaApiKey,
        temperature: params.temperature,
        stream: params.stream,
        priority: params.priority,
        useCache: params.useCache,
        enableTools: params.enableTools,
        userId: params.userId,
        ttftTimeoutMs: params.ttftTimeoutMs,
        requestTimeoutMs: params.requestTimeoutMs,
        maxRetries: params.maxRetries,
        preferredProvider: params.preferredProvider,
        allowFailover: params.allowFailover,
        onToken: params.onToken,
        onFailover: params.onFailover as Parameters<typeof callVisionUnifiedModel>[0]['onFailover'],
      });
      return {
        content: res.content,
        model: res.model,
        provider: res.provider,
        fallbackUsed: res.fallbackUsed,
        failoverFrom: res.failoverFrom
          ? `${res.failoverFrom.provider}:${res.failoverFrom.model} (${res.failoverFrom.reason})`
          : null,
      };
    },
    redactError: redactPotentialSecrets,
  });
  mountCognitiveRoutes(app, {
    getScopeFromReq,
    getLiveIntrospection: (req) => {
      const scope = getScopeFromReq(req) || 'local_workspace';
      const policy = getProviderRoutingPolicy();
      const eduState = loadEducationState(scope);
      const activeSubj = eduState.subjects.find((s) => s.id === eduState.activeSubjectId);
      const voiceP = loadVoiceSettings(scope).personality;
      const regBrains = loadBrainRegistry();
      const overview = buildProvidersOverview(req) as {
        providers?: Array<{ id: string; configured: boolean; modelId: string }>;
      };
      const primary = overview.providers?.find((p) => p.id === policy.primaryProvider);
      const backup = overview.providers?.find((p) => p.id === policy.backupProvider);
      const connectedApps: string[] = ['Local SQLite', 'Education Engine'];
      if (primary?.configured) connectedApps.push(policy.primaryProvider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter');
      if (backup?.configured) connectedApps.push(policy.backupProvider === 'openrouter' ? 'OpenRouter' : 'NVIDIA Direct');
      return {
        activeProvider: policy.primaryProvider === 'nvidia' ? 'NVIDIA Direct' : 'OpenRouter',
        activeModel: primary?.modelId || (policy.primaryProvider === 'nvidia' ? policy.nvidiaModelId : policy.openrouterModelId),
        backupProvider: policy.backupProvider === 'openrouter' ? 'OpenRouter' : 'NVIDIA Direct',
        backupModel: backup?.modelId || (policy.backupProvider === 'openrouter' ? policy.openrouterModelId : policy.nvidiaModelId),
        totalMemories: listP3Memories({ userId: scope, limit: 500 }).length,
        privateMode: getP3PrivateMode(scope),
        pcKillSwitchEngaged: getKillSwitchState().engaged,
        connectedApps: Array.from(new Set(connectedApps)),
        availableTools: listVisionTools().map((t) => t.name),
        specialistBrainCount: regBrains.brains.length,
        unfinishedLessonTitle: activeSubj?.controller.currentConcept || activeSubj?.title || null,
        personalitySummary: `${voiceP.responseStyle} style (warmth ${Math.round(voiceP.warmth * 100)}%, formality ${Math.round(voiceP.formality * 100)}%, brevity ${Math.round(voiceP.conciseness * 100)}%)`,
      };
    },
  });
  // Multi-provider Groq/Cerebras/Gemini pool routes intentionally disabled (OpenRouter Nemotron-only policy)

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
