import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_CREDENTIAL_PROVIDERS,
  CREDENTIAL_PROVIDER_CATALOG,
  type CredentialProviderId,
  type CredentialSource,
  type CredentialStatusSummary,
  ICredentialVault,
} from './credentialVaultContract.ts';
import {
  DEFAULT_MULTI_BRAIN_PREFERENCES,
  type BrainId,
  type MultiBrainPreferences,
  type RoutingMode,
  type RoutingPriority,
} from '../types/multiBrain.ts';

export type TaskCategory =
  | 'general'
  | 'reasoning'
  | 'research'
  | 'creative'
  | 'coding'
  | 'quick'
  | 'emotion'
  | 'agent';

export interface UserAiPreferences {
  primaryModel: string;
  fallbackModel: string;
  allowPaidFallback: boolean;
  openRouterAppName: string;
  openRouterSiteUrl: string;
  taskModels: Partial<Record<TaskCategory, string>>;
  nativeVoiceProfileId: string;
  defaultSpeakingStyle: string;
  elevenLabsVoiceId?: string;
  multiBrain: MultiBrainPreferences;
  updatedAt: string;
}

interface EncryptedEntry {
  iv: string; // hex (12 bytes)
  tag: string; // hex (16 bytes)
  ciphertext: string; // hex
  mask: string;
  updatedAt: string;
  lastVerifiedAt: string | null;
  lastVerificationOk: boolean | null;
  lastError: string | null;
}

interface VaultFileShape {
  version: 1;
  salt: string; // hex (16 bytes)
  entries: Record<string, Partial<Record<CredentialProviderId, EncryptedEntry>>>;
}

interface PreferencesFileShape {
  version: 1;
  scopes: Record<string, UserAiPreferences>;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const VAULT_FILE = path.join(DATA_DIR, 'credentials.enc.json');
const VAULT_KEY_FILE = path.join(DATA_DIR, '.vault.key');
const PREFS_FILE = path.join(DATA_DIR, 'ai-preferences.json');

export const DEFAULT_OPENROUTER_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
export const DEFAULT_OPENROUTER_FALLBACK_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
export const DEFAULT_NATIVE_VOICE_PROFILE = 'jarvis_core';
export const DEFAULT_SPEAKING_STYLE = 'neutral';

const MODEL_ID_PATTERN = /^[a-zA-Z0-9._:/-]{2,160}$/;
const SAFE_VOICE_ID_PATTERN = /^[a-z0-9_]{2,48}$/;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function writeFileSecure(filePath: string, content: string): void {
  ensureDataDir();
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function loadMasterSecret(): string {
  const fromEnv = (process.env.CREDENTIAL_ENCRYPTION_KEY ?? '').trim();
  if (fromEnv.length >= 16) {
    return fromEnv;
  }

  ensureDataDir();
  if (fs.existsSync(VAULT_KEY_FILE)) {
    const existing = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
    if (existing.length >= 32) {
      return existing;
    }
  }

  // Local development fallback key generated once via CSPRNG and stored outside git (.data/, 0600).
  // Final Windows desktop build replaces this with Windows Credential Manager / DPAPI.
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[VISION Vault] CREDENTIAL_ENCRYPTION_KEY is not set in production — falling back to local .data/.vault.key. Configure CREDENTIAL_ENCRYPTION_KEY in your secret manager before storing production credentials.',
    );
  }
  const generated = crypto.randomBytes(32).toString('hex');
  writeFileSecure(VAULT_KEY_FILE, generated);
  return generated;
}

function deriveAesKey(saltHex: string): Buffer {
  const master = loadMasterSecret();
  return crypto.scryptSync(master, Buffer.from(saltHex, 'hex'), 32);
}

function loadVault(): VaultFileShape {
  try {
    if (fs.existsSync(VAULT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as VaultFileShape;
      if (parsed && parsed.version === 1 && typeof parsed.salt === 'string' && parsed.entries) {
        return parsed;
      }
    }
  } catch {
    // Re-initialize empty vault if unreadable
  }
  return {
    version: 1,
    salt: crypto.randomBytes(16).toString('hex'),
    entries: {},
  };
}

function saveVault(vault: VaultFileShape): void {
  writeFileSecure(VAULT_FILE, JSON.stringify(vault, null, 2));
}

function encryptSecret(plaintext: string, saltHex: string): { iv: string; tag: string; ciphertext: string } {
  const key = deriveAesKey(saltHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

function decryptSecret(entry: EncryptedEntry, saltHex: string): string | null {
  try {
    const key = deriveAesKey(saltHex);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(entry.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(entry.ciphertext, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function getVaultDataDir(): string {
  ensureDataDir();
  return DATA_DIR;
}

export function writeEncryptedJsonFile<T>(filename: string, payload: T): void {
  const safeName = path.basename(filename);
  const filePath = path.join(DATA_DIR, safeName);
  const salt = crypto.randomBytes(16).toString('hex');
  const encrypted = encryptSecret(JSON.stringify(payload), salt);
  writeFileSecure(filePath, JSON.stringify({ version: 1, salt, ...encrypted }, null, 2));
}

export function readEncryptedJsonFile<T>(filename: string): T | null {
  const safeName = path.basename(filename);
  const filePath = path.join(DATA_DIR, safeName);
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
      version?: number;
      salt?: string;
      iv?: string;
      tag?: string;
      ciphertext?: string;
    };
    if (
      raw?.version !== 1 ||
      typeof raw.salt !== 'string' ||
      typeof raw.iv !== 'string' ||
      typeof raw.tag !== 'string' ||
      typeof raw.ciphertext !== 'string'
    ) {
      return null;
    }
    const decrypted = decryptSecret(
      {
        iv: raw.iv,
        tag: raw.tag,
        ciphertext: raw.ciphertext,
        mask: '',
        updatedAt: '',
        lastVerifiedAt: null,
        lastVerificationOk: null,
        lastError: null,
      },
      raw.salt,
    );
    if (!decrypted) return null;
    return JSON.parse(decrypted) as T;
  } catch {
    return null;
  }
}

export function maskSecretKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^postgres(?:ql)?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const dbName = parsed.pathname.replace(/^\//, '') || 'neondb';
      const user = parsed.username ? `${parsed.username.slice(0, 2)}•••` : 'user';
      return `postgresql://${user}:••••@${parsed.hostname}/${dbName}`;
    } catch {
      return 'postgresql://••••';
    }
  }
  const tail = trimmed.slice(-4);
  if (trimmed.startsWith('sk-or-') && trimmed.length >= 12) {
    return `sk-or-••••••••${tail}`;
  }
  if (trimmed.startsWith('nvapi-') && trimmed.length >= 12) {
    return `nvapi-••••••••${tail}`;
  }
  if (trimmed.startsWith('sk_') && trimmed.length >= 10) {
    return `sk_••••••••${tail}`;
  }
  if (trimmed.length <= 6) {
    return '••••••';
  }
  if (trimmed.length <= 12) {
    return `${trimmed.slice(0, 2)}••••••${trimmed.slice(-2)}`;
  }
  return `••••••••${tail}`;
}

export function getEnvFallbackSecret(provider: CredentialProviderId): string | null {
  const clean = (raw: string | undefined): string | null => {
    const val = (raw ?? '').trim();
    if (!val || val.toLowerCase().startsWith('your_') || val.startsWith('MY_')) return null;
    return val;
  };
  switch (provider) {
    case 'openrouter':
      return clean(process.env.OPENROUTER_API_KEY);
    case 'nvidia':
      return clean(process.env.NVIDIA_API_KEY);
    case 'elevenlabs':
      return clean(process.env.ELEVENLABS_API_KEY);
    case 'elevenlabs_voice_id':
      return clean(process.env.ELEVENLABS_VOICE_ID);
    case 'whatsapp_token':
      return clean(process.env.WHATSAPP_BUSINESS_TOKEN);
    case 'whatsapp_phone_id':
      return clean(process.env.WHATSAPP_PHONE_NUMBER_ID);
    case 'telegram_bot':
      return clean(process.env.TELEGRAM_BOT_TOKEN);
    case 'discord_bot':
      return clean(process.env.DISCORD_BOT_TOKEN);
    case 'slack_bot_token':
      return clean(process.env.SLACK_BOT_TOKEN);
    case 'spotify_client_id':
      return clean(process.env.SPOTIFY_CLIENT_ID);
    case 'spotify_client_secret':
      return clean(process.env.SPOTIFY_CLIENT_SECRET);
    case 'spotify_refresh_token':
      return clean(process.env.SPOTIFY_REFRESH_TOKEN);
    case 'meta_app_id':
      return clean(process.env.META_APP_ID);
    case 'meta_app_secret':
      return clean(process.env.META_APP_SECRET);
    case 'google_maps':
      return clean(process.env.GOOGLE_MAPS_API_KEY);
    case 'youtube_api':
      return clean(process.env.YOUTUBE_API_KEY);
    case 'github_token':
      return clean(process.env.GITHUB_TOKEN);
    case 'notion_token':
      return clean(process.env.NOTION_TOKEN);
    case 'pc_agent_url':
      return clean(process.env.JARVIS_PC_AGENT_URL);
    case 'pc_agent_token':
      return clean(process.env.JARVIS_PC_AGENT_TOKEN);
    case 'playwright_host_url':
      return clean(process.env.JARVIS_PLAYWRIGHT_HOST_URL);
    default:
      return null;
  }
}

export function resolveScopeKey(uid?: string | null): string {
  if (uid && typeof uid === 'string' && uid.trim()) {
    // Hash Firebase UID so scope identifiers in storage files stay compact and safe
    const digest = crypto.createHash('sha256').update(uid.trim()).digest('hex').slice(0, 24);
    return `user_${digest}`;
  }
  return 'local_workspace';
}

export class EncryptedFileCredentialVault implements ICredentialVault {
  getSecret(scopeKey: string, provider: CredentialProviderId): string | null {
    const vault = loadVault();
    const entry = vault.entries[scopeKey]?.[provider];
    if (entry) {
      const decrypted = decryptSecret(entry, vault.salt);
      if (decrypted && decrypted.trim()) {
        return decrypted.trim();
      }
    }
    if (provider === 'spotify_refresh_token' && scopeKey !== 'local_workspace') {
      return null;
    }
    return getEnvFallbackSecret(provider);
  }

  getVaultOnlySecret(scopeKey: string, provider: CredentialProviderId): string | null {
    const vault = loadVault();
    const entry = vault.entries[scopeKey]?.[provider];
    if (!entry) return null;
    return decryptSecret(entry, vault.salt);
  }

  getSecretSource(scopeKey: string, provider: CredentialProviderId): CredentialSource {
    const vault = loadVault();
    const entry = vault.entries[scopeKey]?.[provider];
    if (entry && decryptSecret(entry, vault.salt)) {
      return 'vault';
    }
    if (getEnvFallbackSecret(provider)) {
      return 'env';
    }
    return 'none';
  }

  setSecret(
    scopeKey: string,
    provider: CredentialProviderId,
    secret: string,
  ): CredentialStatusSummary {
    const clean = secret.trim();
    const meta = CREDENTIAL_PROVIDER_CATALOG.find((p) => p.id === provider);
    const minLen = meta?.minLength ?? 6;
    if (clean.length < minLen || clean.length > 2048) {
      throw new Error(`Credential length looks invalid (expected ${minLen}–2048 characters).`);
    }
    if (provider === 'openrouter' && /^postgres(?:ql)?:\/\//i.test(clean)) {
      throw new Error('Cannot save a PostgreSQL URL as an OpenRouter API key (expected sk-or-...).');
    }
    if (provider === 'nvidia' && (/^postgres(?:ql)?:\/\//i.test(clean) || /^sk-or-/i.test(clean))) {
      throw new Error('Invalid NVIDIA Direct API key format (expected nvapi-...).');
    }
    if (provider === 'elevenlabs_voice_id' && !/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) {
      throw new Error('Invalid ElevenLabs Voice ID format.');
    }
    const vault = loadVault();
    const encrypted = encryptSecret(clean, vault.salt);
    const now = new Date().toISOString();
    if (!vault.entries[scopeKey]) {
      vault.entries[scopeKey] = {};
    }
    vault.entries[scopeKey]![provider] = {
      ...encrypted,
      mask: maskSecretKey(clean),
      updatedAt: now,
      lastVerifiedAt: null,
      lastVerificationOk: null,
      lastError: null,
    };
    saveVault(vault);
    return this.getStatus(scopeKey, provider);
  }

  removeSecret(scopeKey: string, provider: CredentialProviderId): boolean {
    const vault = loadVault();
    const bucket = vault.entries[scopeKey];
    if (!bucket || !bucket[provider]) {
      return false;
    }
    delete bucket[provider];
    if (Object.keys(bucket).length === 0) {
      delete vault.entries[scopeKey];
    }
    saveVault(vault);
    return true;
  }

  recordVerification(
    scopeKey: string,
    provider: CredentialProviderId,
    ok: boolean,
    error?: string | null,
  ): void {
    const vault = loadVault();
    const entry = vault.entries[scopeKey]?.[provider];
    if (!entry) return;
    entry.lastVerifiedAt = new Date().toISOString();
    entry.lastVerificationOk = ok;
    entry.lastError = ok ? null : (error ?? 'Verification failed.').slice(0, 240);
    saveVault(vault);
  }

  getStatus(scopeKey: string, provider: CredentialProviderId): CredentialStatusSummary {
    const vault = loadVault();
    const entry = vault.entries[scopeKey]?.[provider];
    if (entry && decryptSecret(entry, vault.salt)) {
      return {
        provider,
        configured: true,
        source: 'vault',
        maskedKey: entry.mask,
        updatedAt: entry.updatedAt,
        lastVerifiedAt: entry.lastVerifiedAt,
        lastVerificationOk: entry.lastVerificationOk,
        lastError: entry.lastError,
      };
    }

    const envVal = getEnvFallbackSecret(provider);
    if (envVal) {
      return {
        provider,
        configured: true,
        source: 'env',
        maskedKey: maskSecretKey(envVal),
        updatedAt: null,
        lastVerifiedAt: null,
        lastVerificationOk: null,
        lastError: null,
      };
    }

    return {
      provider,
      configured: false,
      source: 'none',
      maskedKey: null,
      updatedAt: null,
      lastVerifiedAt: null,
      lastVerificationOk: null,
      lastError: null,
    };
  }
}

export const credentialVault = new EncryptedFileCredentialVault();

export function getStorageModeInfo(): {
  mode: 'encrypted-file-vault';
  encryption: 'AES-256-GCM';
  keySource: 'env' | 'local-dev-keyfile';
  desktopTarget: string;
} {
  const fromEnv = (process.env.CREDENTIAL_ENCRYPTION_KEY ?? '').trim();
  return {
    mode: 'encrypted-file-vault',
    encryption: 'AES-256-GCM',
    keySource: fromEnv.length >= 16 ? 'env' : 'local-dev-keyfile',
    desktopTarget: 'Windows Credential Manager / DPAPI (via ICredentialVault)',
  };
}

// --- Per-user non-secret AI & voice preferences ---

function sanitizeModelId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !MODEL_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function getEnvDefaultPrimaryModel(): string {
  return sanitizeModelId(process.env.OPENROUTER_MODEL) ?? DEFAULT_OPENROUTER_MODEL;
}

function sanitizeAppName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 64);
}

function sanitizeHttpSiteUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 200);
    }
  } catch {
    // Ignore invalid URL
  }
  return '';
}

const ALLOWED_BRAIN_IDS = new Set<BrainId>([
  'reasoning',
  'fast',
  'research',
  'coding',
  'vision',
  'writing',
  'planning',
  'computer',
  'communication',
  'memory',
  'teaching',
  'business',
] as BrainId[]);
const ALLOWED_ROUTING_MODES = new Set<RoutingMode>(['auto', 'manual']);
const ALLOWED_ROUTING_PRIORITIES = new Set<RoutingPriority>([
  'balanced',
  'quality',
  'speed',
  'cost',
  'free',
]);

function sanitizeMultiBrainPreferences(
  raw: unknown,
  fallbackAllowPaid: boolean,
  base: MultiBrainPreferences = DEFAULT_MULTI_BRAIN_PREFERENCES,
): MultiBrainPreferences {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const brainModels: Partial<Record<BrainId, string>> = { ...base.brainModels };
  if (src.brainModels && typeof src.brainModels === 'object') {
    for (const [k, v] of Object.entries(src.brainModels as Record<string, unknown>)) {
      if (!ALLOWED_BRAIN_IDS.has(k as BrainId)) continue;
      if (v === '' || v === null) {
        delete brainModels[k as BrainId];
      } else {
        const valid = sanitizeModelId(v);
        if (valid) brainModels[k as BrainId] = valid;
      }
    }
  }

  let preferredProviders = base.preferredProviders;
  if (Array.isArray(src.preferredProviders)) {
    preferredProviders = Array.from(
      new Set(
        src.preferredProviders
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim().slice(0, 48))
          .filter(Boolean),
      ),
    ).slice(0, 12);
  }

  let maxInputPricePerMillion = base.maxInputPricePerMillion;
  if (src.maxInputPricePerMillion === null) {
    maxInputPricePerMillion = null;
  } else if (
    typeof src.maxInputPricePerMillion === 'number' &&
    Number.isFinite(src.maxInputPricePerMillion) &&
    src.maxInputPricePerMillion >= 0
  ) {
    maxInputPricePerMillion = Number(Math.min(1000, src.maxInputPricePerMillion).toFixed(4));
  }

  const maxRetries =
    typeof src.maxRetries === 'number' && Number.isFinite(src.maxRetries)
      ? Math.max(0, Math.min(4, Math.floor(src.maxRetries)))
      : base.maxRetries;

  const maxCollaborationSteps =
    typeof src.maxCollaborationSteps === 'number' && Number.isFinite(src.maxCollaborationSteps)
      ? Math.max(1, Math.min(4, Math.floor(src.maxCollaborationSteps)))
      : base.maxCollaborationSteps;

  const routingMode =
    typeof src.routingMode === 'string' && ALLOWED_ROUTING_MODES.has(src.routingMode as RoutingMode)
      ? (src.routingMode as RoutingMode)
      : base.routingMode;

  const routingPriority =
    typeof src.routingPriority === 'string' &&
    ALLOWED_ROUTING_PRIORITIES.has(src.routingPriority as RoutingPriority)
      ? (src.routingPriority as RoutingPriority)
      : base.routingPriority;

  const allowPaidFallback =
    typeof src.allowPaidFallback === 'boolean' ? src.allowPaidFallback : fallbackAllowPaid;

  const freeOnly = typeof src.freeOnly === 'boolean' ? src.freeOnly : base.freeOnly;

  return {
    autoRouting: typeof src.autoRouting === 'boolean' ? src.autoRouting : base.autoRouting,
    routingMode,
    routingPriority,
    freeOnly,
    allowPaidFallback: freeOnly ? false : allowPaidFallback,
    maxInputPricePerMillion,
    preferredProviders,
    brainModels,
    compareModelsEnabled:
      typeof src.compareModelsEnabled === 'boolean'
        ? src.compareModelsEnabled
        : base.compareModelsEnabled,
    maxRetries,
    maxCollaborationSteps,
  };
}

function defaultPreferences(): UserAiPreferences {
  return {
    primaryModel: getEnvDefaultPrimaryModel(),
    fallbackModel: DEFAULT_OPENROUTER_FALLBACK_MODEL,
    allowPaidFallback: false,
    openRouterAppName: sanitizeAppName(process.env.OPENROUTER_APP_NAME) || 'JARVIS',
    openRouterSiteUrl: sanitizeHttpSiteUrl(process.env.OPENROUTER_SITE_URL),
    taskModels: {},
    nativeVoiceProfileId: DEFAULT_NATIVE_VOICE_PROFILE,
    defaultSpeakingStyle: DEFAULT_SPEAKING_STYLE,
    elevenLabsVoiceId: (process.env.ELEVENLABS_VOICE_ID ?? '').trim() || undefined,
    multiBrain: { ...DEFAULT_MULTI_BRAIN_PREFERENCES, brainModels: {}, preferredProviders: [] },
    updatedAt: new Date().toISOString(),
  };
}

function loadPrefsFile(): PreferencesFileShape {
  try {
    if (fs.existsSync(PREFS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')) as PreferencesFileShape;
      if (parsed && parsed.version === 1 && parsed.scopes) {
        return parsed;
      }
    }
  } catch {
    // Fallback to empty prefs
  }
  return { version: 1, scopes: {} };
}

export function getUserAiPreferences(scopeKey: string): UserAiPreferences {
  const file = loadPrefsFile();
  const saved = file.scopes[scopeKey];
  if (!saved) {
    return defaultPreferences();
  }
  const allowPaidFallback = saved.allowPaidFallback === true;
  const multiBrain = sanitizeMultiBrainPreferences(saved.multiBrain, allowPaidFallback);
  return {
    primaryModel: sanitizeModelId(saved.primaryModel) ?? getEnvDefaultPrimaryModel(),
    fallbackModel: sanitizeModelId(saved.fallbackModel) ?? DEFAULT_OPENROUTER_FALLBACK_MODEL,
    allowPaidFallback: multiBrain.allowPaidFallback,
    openRouterAppName:
      sanitizeAppName(saved.openRouterAppName) ||
      sanitizeAppName(process.env.OPENROUTER_APP_NAME) ||
      'JARVIS',
    openRouterSiteUrl:
      saved.openRouterSiteUrl !== undefined
        ? sanitizeHttpSiteUrl(saved.openRouterSiteUrl)
        : sanitizeHttpSiteUrl(process.env.OPENROUTER_SITE_URL),
    taskModels: saved.taskModels && typeof saved.taskModels === 'object' ? saved.taskModels : {},
    nativeVoiceProfileId:
      typeof saved.nativeVoiceProfileId === 'string' &&
      SAFE_VOICE_ID_PATTERN.test(saved.nativeVoiceProfileId.trim())
        ? saved.nativeVoiceProfileId.trim()
        : DEFAULT_NATIVE_VOICE_PROFILE,
    defaultSpeakingStyle:
      typeof saved.defaultSpeakingStyle === 'string' &&
      SAFE_VOICE_ID_PATTERN.test(saved.defaultSpeakingStyle.trim())
        ? saved.defaultSpeakingStyle.trim()
        : DEFAULT_SPEAKING_STYLE,
    elevenLabsVoiceId:
      typeof saved.elevenLabsVoiceId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(saved.elevenLabsVoiceId.trim())
        ? saved.elevenLabsVoiceId.trim()
        : (process.env.ELEVENLABS_VOICE_ID ?? '').trim() || undefined,
    multiBrain,
    updatedAt: saved.updatedAt ?? new Date().toISOString(),
  };
}

const ALLOWED_TASK_CATEGORIES = new Set<TaskCategory>([
  'general',
  'reasoning',
  'research',
  'creative',
  'coding',
  'quick',
  'emotion',
  'agent',
]);

export function updateUserAiPreferences(
  scopeKey: string,
  patch: Partial<{
    primaryModel: string;
    fallbackModel: string;
    allowPaidFallback: boolean;
    openRouterAppName: string;
    openRouterSiteUrl: string;
    taskModels: Partial<Record<TaskCategory, string>>;
    nativeVoiceProfileId: string;
    defaultSpeakingStyle: string;
    multiBrain: Partial<MultiBrainPreferences>;
  }>,
): UserAiPreferences {
  const file = loadPrefsFile();
  const current = getUserAiPreferences(scopeKey);

  let nextPrimary = current.primaryModel;
  if (patch.primaryModel !== undefined) {
    const valid = sanitizeModelId(patch.primaryModel);
    if (!valid) {
      throw new Error('Invalid primary model ID format.');
    }
    nextPrimary = valid;
  }

  let nextFallback = current.fallbackModel;
  if (patch.fallbackModel !== undefined) {
    const valid = sanitizeModelId(patch.fallbackModel);
    if (!valid) {
      throw new Error('Invalid fallback model ID format.');
    }
    nextFallback = valid;
  }

  const nextTaskModels: Partial<Record<TaskCategory, string>> = { ...current.taskModels };
  if (patch.taskModels && typeof patch.taskModels === 'object') {
    for (const [k, v] of Object.entries(patch.taskModels)) {
      if (!ALLOWED_TASK_CATEGORIES.has(k as TaskCategory)) continue;
      if (v === '' || v === null) {
        delete nextTaskModels[k as TaskCategory];
      } else {
        const valid = sanitizeModelId(v);
        if (valid) {
          nextTaskModels[k as TaskCategory] = valid;
        }
      }
    }
  }

  let nextVoiceProfile = current.nativeVoiceProfileId;
  if (patch.nativeVoiceProfileId !== undefined) {
    const trimmed = patch.nativeVoiceProfileId.trim();
    if (SAFE_VOICE_ID_PATTERN.test(trimmed)) {
      nextVoiceProfile = trimmed;
    }
  }

  let nextSpeakingStyle = current.defaultSpeakingStyle;
  if (patch.defaultSpeakingStyle !== undefined) {
    const trimmed = patch.defaultSpeakingStyle.trim();
    if (SAFE_VOICE_ID_PATTERN.test(trimmed)) {
      nextSpeakingStyle = trimmed;
    }
  }

  const requestedTopAllowPaid =
    typeof patch.allowPaidFallback === 'boolean'
      ? patch.allowPaidFallback
      : current.allowPaidFallback;

  const nextMultiBrain = sanitizeMultiBrainPreferences(
    patch.multiBrain !== undefined
      ? {
          ...patch.multiBrain,
          allowPaidFallback:
            typeof patch.multiBrain.allowPaidFallback === 'boolean'
              ? patch.multiBrain.allowPaidFallback
              : typeof patch.allowPaidFallback === 'boolean'
                ? patch.allowPaidFallback
                : current.multiBrain.allowPaidFallback,
        }
      : { allowPaidFallback: requestedTopAllowPaid },
    requestedTopAllowPaid,
    current.multiBrain,
  );

  const nextAllowPaidFallback = nextMultiBrain.allowPaidFallback;

  const nextAppName =
    patch.openRouterAppName !== undefined
      ? sanitizeAppName(patch.openRouterAppName) || 'JARVIS'
      : current.openRouterAppName;

  const nextSiteUrl =
    patch.openRouterSiteUrl !== undefined
      ? sanitizeHttpSiteUrl(patch.openRouterSiteUrl)
      : current.openRouterSiteUrl;

  const updated: UserAiPreferences = {
    primaryModel: nextPrimary,
    fallbackModel: nextFallback,
    allowPaidFallback: nextAllowPaidFallback,
    openRouterAppName: nextAppName,
    openRouterSiteUrl: nextSiteUrl,
    taskModels: nextTaskModels,
    nativeVoiceProfileId: nextVoiceProfile,
    defaultSpeakingStyle: nextSpeakingStyle,
    multiBrain: nextMultiBrain,
    updatedAt: new Date().toISOString(),
  };

  file.scopes[scopeKey] = updated;
  writeFileSecure(PREFS_FILE, JSON.stringify(file, null, 2));
  return updated;
}

/**
 * Deletes all vaulted credentials for a single user/workspace scope while keeping
 * conversations, memories, and projects intact.
 */
export function clearScopeCredentials(scopeKey: string): string[] {
  const vault = loadVault();
  const bucket = vault.entries[scopeKey];
  if (!bucket) return [];
  const removed = Object.keys(bucket);
  delete vault.entries[scopeKey];
  saveVault(vault);
  return removed;
}

/**
 * Exports user configuration safely with ZERO secret values or connection strings.
 */
export function exportNonSecretConfig(scopeKey: string): {
  format: 'jarvis-config-export';
  exportedAt: string;
  preferences: UserAiPreferences;
  providers: Record<
    CredentialProviderId,
    { configured: boolean; source: CredentialSource; lastVerificationOk: boolean | null }
  >;
  storage: ReturnType<typeof getStorageModeInfo>;
} {
  const providers = {} as Record<
    CredentialProviderId,
    { configured: boolean; source: CredentialSource; lastVerificationOk: boolean | null }
  >;
  for (const providerId of ALL_CREDENTIAL_PROVIDERS) {
    const status = credentialVault.getStatus(scopeKey, providerId);
    providers[providerId] = {
      configured: status.configured,
      source: status.source,
      lastVerificationOk: status.lastVerificationOk,
    };
  }
  return {
    format: 'jarvis-config-export',
    exportedAt: new Date().toISOString(),
    preferences: getUserAiPreferences(scopeKey),
    providers,
    storage: getStorageModeInfo(),
  };
}

// --- Persistent AES-256-GCM Neon PostgreSQL URL Storage (survives restarts) ---

const NEON_CONFIG_FILE = path.join(DATA_DIR, 'neon-config.enc.json');

interface PersistedNeonConfigFile {
  version: 1;
  salt: string;
  updatedAt: string;
  iv: string;
  tag: string;
  ciphertext: string;
  mask: string;
}

export function savePersistedNeonUrl(connectionUrl: string): { mask: string; updatedAt: string } {
  const clean = connectionUrl.trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const encrypted = encryptSecret(clean, salt);
  const updatedAt = new Date().toISOString();
  const payload: PersistedNeonConfigFile = {
    version: 1,
    salt,
    updatedAt,
    ...encrypted,
    mask: maskSecretKey(clean),
  };
  writeFileSecure(NEON_CONFIG_FILE, JSON.stringify(payload, null, 2));
  return { mask: payload.mask, updatedAt };
}

export function loadPersistedNeonUrl(): string | null {
  try {
    if (!fs.existsSync(NEON_CONFIG_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(NEON_CONFIG_FILE, 'utf8')) as Partial<PersistedNeonConfigFile>;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.salt !== 'string' ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.tag !== 'string' ||
      typeof parsed.ciphertext !== 'string'
    ) {
      return null;
    }
    const decrypted = decryptSecret(
      {
        iv: parsed.iv,
        tag: parsed.tag,
        ciphertext: parsed.ciphertext,
        mask: parsed.mask ?? '',
        updatedAt: parsed.updatedAt ?? '',
        lastVerifiedAt: null,
        lastVerificationOk: null,
        lastError: null,
      },
      parsed.salt,
    );
    return decrypted && decrypted.trim() ? decrypted.trim() : null;
  } catch {
    return null;
  }
}

export function clearPersistedNeonUrl(): boolean {
  try {
    if (!fs.existsSync(NEON_CONFIG_FILE)) return false;
    fs.unlinkSync(NEON_CONFIG_FILE);
    return true;
  } catch {
    return false;
  }
}

// --- Persistent AES-256-GCM FreeSearch API Credentials Store (per-scope, survives restarts) ---

const FREESEARCH_CONFIG_FILE = path.join(DATA_DIR, 'freesearch-config.enc.json');

export type StoredFreeSearchAuthScheme = 'x-api-key' | 'bearer' | 'custom';

export type FreeSearchConnectionState =
  | 'connected'
  | 'invalid_api_key'
  | 'invalid_url'
  | 'service_unavailable'
  | 'timeout'
  | 'not_configured';

interface EncryptedField {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface PersistedFreeSearchScopeEntry {
  baseUrl: EncryptedField | null;
  maskedUrl: string | null;
  apiKey: EncryptedField | null;
  maskedKey: string | null;
  authScheme: StoredFreeSearchAuthScheme;
  customHeaderName: string | null;
  updatedAt: string;
  lastVerifiedAt: string | null;
  lastVerificationOk: boolean | null;
  lastConnectionState: FreeSearchConnectionState | null;
  lastVerificationMessage: string | null;
  lastLatencyMs: number | null;
  lastEngineCount: number | null;
}

interface PersistedFreeSearchFile {
  version: 1;
  salt: string;
  scopes: Record<string, PersistedFreeSearchScopeEntry>;
}

export interface DecryptedFreeSearchConfig {
  baseUrl: string | null;
  apiKey: string | null;
  authScheme: StoredFreeSearchAuthScheme;
  customHeaderName: string | null;
  maskedUrl: string | null;
  maskedKey: string | null;
  updatedAt: string;
  lastVerifiedAt: string | null;
  lastVerificationOk: boolean | null;
  lastConnectionState: FreeSearchConnectionState | null;
  lastVerificationMessage: string | null;
  lastLatencyMs: number | null;
  lastEngineCount: number | null;
}

export function maskServiceUrl(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname;
    const parts = host.split('.');
    if (parts.length >= 2) {
      const first = parts[0];
      const maskedFirst = first.length <= 3 ? '•••' : `${first.slice(0, 3)}••••`;
      return `${parsed.protocol}//${maskedFirst}.${parts.slice(1).join('.')}`;
    }
    return `${parsed.protocol}//••••`;
  } catch {
    return 'https://••••';
  }
}

export function maskApiKeyStrict(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (clean.length <= 6) return '••••••';
  return `••••••••${clean.slice(-4)}`;
}

function loadFreeSearchFile(): PersistedFreeSearchFile {
  try {
    if (fs.existsSync(FREESEARCH_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FREESEARCH_CONFIG_FILE, 'utf8')) as Partial<PersistedFreeSearchFile>;
      if (parsed && parsed.version === 1 && typeof parsed.salt === 'string' && parsed.scopes && typeof parsed.scopes === 'object') {
        return {
          version: 1,
          salt: parsed.salt,
          scopes: parsed.scopes,
        };
      }
    }
  } catch {
    // Reinitialize if unreadable
  }
  return {
    version: 1,
    salt: crypto.randomBytes(16).toString('hex'),
    scopes: {},
  };
}

function saveFreeSearchFile(file: PersistedFreeSearchFile): void {
  writeFileSecure(FREESEARCH_CONFIG_FILE, JSON.stringify(file, null, 2));
}

function decryptField(field: EncryptedField | null | undefined, salt: string): string | null {
  if (!field) return null;
  return decryptSecret(
    {
      iv: field.iv,
      tag: field.tag,
      ciphertext: field.ciphertext,
      mask: '',
      updatedAt: '',
      lastVerifiedAt: null,
      lastVerificationOk: null,
      lastError: null,
    },
    salt,
  );
}

export function savePersistedFreeSearchConfig(
  scopeKey: string,
  patch: {
    baseUrl?: string;
    apiKey?: string;
    authScheme?: StoredFreeSearchAuthScheme;
    customHeaderName?: string | null;
  },
): PersistedFreeSearchScopeEntry {
  const file = loadFreeSearchFile();
  const existing = file.scopes[scopeKey];
  const now = new Date().toISOString();

  let baseUrlField = existing?.baseUrl ?? null;
  let maskedUrl = existing?.maskedUrl ?? null;
  if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) {
    const cleanUrl = patch.baseUrl.trim().replace(/\/+$/, '');
    baseUrlField = encryptSecret(cleanUrl, file.salt);
    maskedUrl = maskServiceUrl(cleanUrl);
  }

  let apiKeyField = existing?.apiKey ?? null;
  let maskedKey = existing?.maskedKey ?? null;
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    const cleanKey = patch.apiKey.trim();
    apiKeyField = encryptSecret(cleanKey, file.salt);
    maskedKey = maskApiKeyStrict(cleanKey);
  }

  const authScheme: StoredFreeSearchAuthScheme =
    patch.authScheme === 'bearer' || patch.authScheme === 'custom' || patch.authScheme === 'x-api-key'
      ? patch.authScheme
      : existing?.authScheme ?? 'x-api-key';

  const customHeaderName =
    authScheme === 'custom'
      ? (typeof patch.customHeaderName === 'string' ? patch.customHeaderName.trim() : existing?.customHeaderName ?? null) || null
      : null;

  const updated: PersistedFreeSearchScopeEntry = {
    baseUrl: baseUrlField,
    maskedUrl,
    apiKey: apiKeyField,
    maskedKey,
    authScheme,
    customHeaderName,
    updatedAt: now,
    // Reset verification status whenever credentials/config change
    lastVerifiedAt: null,
    lastVerificationOk: null,
    lastConnectionState: null,
    lastVerificationMessage: null,
    lastLatencyMs: null,
    lastEngineCount: null,
  };
  file.scopes[scopeKey] = updated;
  saveFreeSearchFile(file);
  return updated;
}

export function loadPersistedFreeSearchConfig(scopeKey: string): DecryptedFreeSearchConfig | null {
  const file = loadFreeSearchFile();
  const entry = file.scopes[scopeKey];
  if (!entry) return null;
  return {
    baseUrl: decryptField(entry.baseUrl, file.salt),
    apiKey: decryptField(entry.apiKey, file.salt),
    authScheme: entry.authScheme === 'bearer' || entry.authScheme === 'custom' ? entry.authScheme : 'x-api-key',
    customHeaderName: entry.customHeaderName ?? null,
    maskedUrl: entry.maskedUrl ?? null,
    maskedKey: entry.maskedKey ?? null,
    updatedAt: entry.updatedAt,
    lastVerifiedAt: entry.lastVerifiedAt ?? null,
    lastVerificationOk: entry.lastVerificationOk ?? null,
    lastConnectionState: entry.lastConnectionState ?? null,
    lastVerificationMessage: entry.lastVerificationMessage ?? null,
    lastLatencyMs: typeof entry.lastLatencyMs === 'number' ? entry.lastLatencyMs : null,
    lastEngineCount: typeof entry.lastEngineCount === 'number' ? entry.lastEngineCount : null,
  };
}

export function recordFreeSearchVerification(
  scopeKey: string,
  result: {
    ok: boolean;
    connectionState: FreeSearchConnectionState;
    message: string;
    latencyMs: number | null;
    engineCount: number | null;
  },
): void {
  const file = loadFreeSearchFile();
  const entry = file.scopes[scopeKey];
  if (!entry) return;
  entry.lastVerifiedAt = new Date().toISOString();
  entry.lastVerificationOk = result.ok;
  entry.lastConnectionState = result.connectionState;
  entry.lastVerificationMessage = result.message.slice(0, 260);
  entry.lastLatencyMs = typeof result.latencyMs === 'number' ? result.latencyMs : null;
  entry.lastEngineCount = typeof result.engineCount === 'number' ? result.engineCount : null;
  saveFreeSearchFile(file);
}

export function deletePersistedFreeSearchConfig(scopeKey: string): boolean {
  const file = loadFreeSearchFile();
  if (!file.scopes[scopeKey]) return false;
  delete file.scopes[scopeKey];
  saveFreeSearchFile(file);
  return true;
}

export function deletePersistedFreeSearchApiKeyOnly(scopeKey: string): boolean {
  const file = loadFreeSearchFile();
  const entry = file.scopes[scopeKey];
  if (!entry) return false;
  entry.apiKey = null;
  entry.maskedKey = null;
  entry.lastVerifiedAt = null;
  entry.lastVerificationOk = null;
  entry.lastConnectionState = null;
  entry.lastVerificationMessage = null;
  entry.updatedAt = new Date().toISOString();
  saveFreeSearchFile(file);
  return true;
}


