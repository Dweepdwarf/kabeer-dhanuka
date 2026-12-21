import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface VaultSecretsPayload {
  openRouterApiKey: string;
  neonDatabaseUrl: string;
  updatedAt: string;
}

export interface EncryptedBlob {
  ivB64: string;
  tagB64: string;
  ciphertextB64: string;
}

export interface EncryptedVaultBundle {
  format: 'jarvis-vault-v1';
  cipher: 'AES-256-GCM';
  kdf: 'scrypt';
  version: number;
  createdAt: string;
  updatedAt: string;
  keyFingerprint: string;
  saltB64: string;
  scryptN: number;
  scryptR: number;
  scryptP: number;
  // Payload encrypted with 256-bit master key
  encryptedPayload: EncryptedBlob;
  // Master key wrapped with scrypt(recoveryPhrase, salt)
  wrappedMasterKey: EncryptedBlob;
  // Cross-device approval stub metadata
  crossDeviceApproval: {
    enabled: boolean;
    status: 'stubbed_desktop_future';
    note: string;
  };
}

export interface VaultStatusSummary {
  initialized: boolean;
  hasOpenRouterKey: boolean;
  hasNeonUrl: boolean;
  cipher: 'AES-256-GCM';
  version: number;
  keyFingerprint: string | null;
  updatedAt: string | null;
  storageFile: string;
  crossDeviceApproval: EncryptedVaultBundle['crossDeviceApproval'];
}

// Clean 128-word memorable dictionary (7 bits/word; 12 words = 84+ bits + scrypt hardening)
const RECOVERY_WORDS = [
  'amber', 'anchor', 'apex', 'arc', 'atlas', 'aurora', 'axis', 'beacon',
  'birch', 'blade', 'bloom', 'bolt', 'breeze', 'bridge', 'bronze', 'canyon',
  'carbon', 'cedar', 'cinder', 'cipher', 'cobalt', 'comet', 'copper', 'coral',
  'corona', 'crest', 'crimson', 'crown', 'crystal', 'delta', 'drift', 'dune',
  'echo', 'ember', 'epoch', 'falcon', 'fiber', 'flare', 'flint', 'forge',
  'frost', 'galaxy', 'gamma', 'glacier', 'granite', 'gravity', 'harbor', 'haven',
  'helix', 'horizon', 'index', 'indigo', 'ion', 'iris', 'iron', 'ivory',
  'jade', 'keel', 'kernel', 'kinetic', 'lantern', 'laser', 'lattice', 'legend',
  'lumen', 'lunar', 'magnet', 'maple', 'marble', 'matrix', 'mercury', 'meteor',
  'mirror', 'nebula', 'nexus', 'nimbus', 'north', 'nova', 'obsidian', 'onyx',
  'opal', 'orbit', 'origin', 'osprey', 'ozone', 'peak', 'phoenix', 'photon',
  'pillar', 'planet', 'plasma', 'prism', 'pulse', 'quartz', 'quasar', 'radar',
  'raven', 'ridge', 'ripple', 'river', 'rocket', 'ruby', 'saber', 'saffron',
  'saturn', 'sector', 'shadow', 'shield', 'signal', 'silver', 'solar', 'sonar',
  'spark', 'sphere', 'spire', 'static', 'stellar', 'stone', 'storm', 'summit',
  'surge', 'timber', 'titan', 'torch', 'vector', 'velvet', 'vertex', 'vortex',
];

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

// In-memory unlocked session state (never written in plaintext to disk)
let unlockedMasterKey: Buffer | null = null;
let unlockedSecrets: VaultSecretsPayload | null = null;

function getVaultFilePath(): string {
  const override = (process.env.JARVIS_VAULT_PATH ?? '').trim();
  if (override) return path.resolve(override);
  return path.resolve(process.cwd(), '.data', 'jarvis-vault.enc.json');
}

function keyFingerprint(key: Buffer): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);
}

export function generateRecoveryPhrase(wordCount = 12): string {
  const words: string[] = [];
  for (let i = 0; i < wordCount; i += 1) {
    const idx = crypto.randomInt(0, RECOVERY_WORDS.length);
    words.push(RECOVERY_WORDS[idx]);
  }
  return words.join(' ');
}

function normalizePhrase(phrase: string): string {
  return phrase.trim().toLowerCase().replace(/\s+/g, ' ');
}

function deriveWrappingKey(phrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(normalizePhrase(phrase), salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
}

function aesGcmEncrypt(plaintext: Buffer, key: Buffer): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ivB64: iv.toString('base64'),
    tagB64: tag.toString('base64'),
    ciphertextB64: ciphertext.toString('base64'),
  };
}

function aesGcmDecrypt(blob: EncryptedBlob, key: Buffer): Buffer {
  const iv = Buffer.from(blob.ivB64, 'base64');
  const tag = Buffer.from(blob.tagB64, 'base64');
  const ciphertext = Buffer.from(blob.ciphertextB64, 'base64');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Malformed encrypted vault payload.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function createEncryptedVaultBundle(
  secrets: { openRouterApiKey: string; neonDatabaseUrl: string },
  options?: { recoveryPhrase?: string; version?: number; masterKey?: Buffer },
): { bundle: EncryptedVaultBundle; recoveryPhrase: string; masterKey: Buffer } {
  const masterKey = options?.masterKey ?? crypto.randomBytes(KEY_LEN);
  const recoveryPhrase = options?.recoveryPhrase
    ? normalizePhrase(options.recoveryPhrase)
    : generateRecoveryPhrase(12);
  const salt = crypto.randomBytes(16);
  const wrapKey = deriveWrappingKey(recoveryPhrase, salt);

  const now = new Date().toISOString();
  const payload: VaultSecretsPayload = {
    openRouterApiKey: secrets.openRouterApiKey.trim(),
    neonDatabaseUrl: secrets.neonDatabaseUrl.trim(),
    updatedAt: now,
  };

  const encryptedPayload = aesGcmEncrypt(Buffer.from(JSON.stringify(payload), 'utf8'), masterKey);
  const wrappedMasterKey = aesGcmEncrypt(masterKey, wrapKey);

  const bundle: EncryptedVaultBundle = {
    format: 'jarvis-vault-v1',
    cipher: 'AES-256-GCM',
    kdf: 'scrypt',
    version: options?.version ?? 1,
    createdAt: now,
    updatedAt: now,
    keyFingerprint: keyFingerprint(masterKey),
    saltB64: salt.toString('base64'),
    scryptN: SCRYPT_N,
    scryptR: SCRYPT_R,
    scryptP: SCRYPT_P,
    encryptedPayload,
    wrappedMasterKey,
    crossDeviceApproval: {
      enabled: false,
      status: 'stubbed_desktop_future',
      note: 'Cross-device push approval will pair with the desktop keychain daemon in a future phase.',
    },
  };

  return { bundle, recoveryPhrase, masterKey };
}

export function decryptVaultWithRecoveryPhrase(
  bundle: EncryptedVaultBundle,
  recoveryPhrase: string,
): { secrets: VaultSecretsPayload; masterKey: Buffer } {
  if (!bundle || bundle.format !== 'jarvis-vault-v1' || bundle.cipher !== 'AES-256-GCM') {
    throw new Error('Unsupported or corrupted vault bundle format.');
  }
  const salt = Buffer.from(bundle.saltB64, 'base64');
  const wrapKey = deriveWrappingKey(recoveryPhrase, salt);
  let masterKey: Buffer;
  try {
    masterKey = aesGcmDecrypt(bundle.wrappedMasterKey, wrapKey);
  } catch {
    throw new Error('Invalid recovery phrase. Unable to unwrap vault master key.');
  }
  if (masterKey.length !== KEY_LEN) {
    throw new Error('Unwrapped master key has invalid length.');
  }
  const raw = aesGcmDecrypt(bundle.encryptedPayload, masterKey).toString('utf8');
  const parsed = JSON.parse(raw) as VaultSecretsPayload;
  return { secrets: parsed, masterKey };
}

export function decryptVaultWithMasterKey(
  bundle: EncryptedVaultBundle,
  masterKey: Buffer,
): VaultSecretsPayload {
  const raw = aesGcmDecrypt(bundle.encryptedPayload, masterKey).toString('utf8');
  return JSON.parse(raw) as VaultSecretsPayload;
}

export function loadVaultBundleFromDisk(): EncryptedVaultBundle | null {
  const vaultPath = getVaultFilePath();
  try {
    if (!fs.existsSync(vaultPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(vaultPath, 'utf8')) as EncryptedVaultBundle;
    if (parsed && parsed.format === 'jarvis-vault-v1') return parsed;
    return null;
  } catch {
    return null;
  }
}

export function saveVaultBundleToDisk(bundle: EncryptedVaultBundle): void {
  const vaultPath = getVaultFilePath();
  const dir = path.dirname(vaultPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(vaultPath, JSON.stringify(bundle, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function initializeVault(secrets: {
  openRouterApiKey: string;
  neonDatabaseUrl: string;
}): { status: VaultStatusSummary; recoveryPhrase: string; bundle: EncryptedVaultBundle } {
  const existing = loadVaultBundleFromDisk();
  const { bundle, recoveryPhrase, masterKey } = createEncryptedVaultBundle(secrets, {
    version: (existing?.version ?? 0) + 1,
  });
  saveVaultBundleToDisk(bundle);
  unlockedMasterKey = masterKey;
  unlockedSecrets = {
    openRouterApiKey: secrets.openRouterApiKey.trim(),
    neonDatabaseUrl: secrets.neonDatabaseUrl.trim(),
    updatedAt: bundle.updatedAt,
  };
  return { status: getVaultStatus(), recoveryPhrase, bundle };
}

export function restoreVault(
  recoveryPhrase: string,
  externalBundle?: EncryptedVaultBundle,
): { status: VaultStatusSummary; hasOpenRouterKey: boolean; hasNeonUrl: boolean } {
  const bundle = externalBundle ?? loadVaultBundleFromDisk();
  if (!bundle) {
    throw new Error('No encrypted vault bundle found locally or supplied.');
  }
  const { secrets, masterKey } = decryptVaultWithRecoveryPhrase(bundle, recoveryPhrase);
  saveVaultBundleToDisk(bundle);
  unlockedMasterKey = masterKey;
  unlockedSecrets = secrets;
  return {
    status: getVaultStatus(),
    hasOpenRouterKey: Boolean(secrets.openRouterApiKey),
    hasNeonUrl: Boolean(secrets.neonDatabaseUrl),
  };
}

export function rotateVaultKey(input: {
  openRouterApiKey?: string;
  neonDatabaseUrl?: string;
  clearNeonDatabaseUrl?: boolean;
  recoveryPhrase?: string;
}): { status: VaultStatusSummary; recoveryPhrase: string; bundle: EncryptedVaultBundle } {
  const existing = loadVaultBundleFromDisk();
  let currentSecrets: VaultSecretsPayload = unlockedSecrets ?? {
    openRouterApiKey: '',
    neonDatabaseUrl: '',
    updatedAt: new Date().toISOString(),
  };

  if (!unlockedSecrets && existing && input.recoveryPhrase) {
    currentSecrets = decryptVaultWithRecoveryPhrase(existing, input.recoveryPhrase).secrets;
  }

  const nextSecrets = {
    openRouterApiKey:
      typeof input.openRouterApiKey === 'string' && input.openRouterApiKey.trim()
        ? input.openRouterApiKey.trim()
        : currentSecrets.openRouterApiKey,
    neonDatabaseUrl: input.clearNeonDatabaseUrl
      ? ''
      : typeof input.neonDatabaseUrl === 'string' && input.neonDatabaseUrl.trim()
        ? input.neonDatabaseUrl.trim()
        : currentSecrets.neonDatabaseUrl,
  };

  const { bundle, recoveryPhrase, masterKey } = createEncryptedVaultBundle(nextSecrets, {
    version: (existing?.version ?? 0) + 1,
  });
  saveVaultBundleToDisk(bundle);
  unlockedMasterKey = masterKey;
  unlockedSecrets = { ...nextSecrets, updatedAt: bundle.updatedAt };
  return { status: getVaultStatus(), recoveryPhrase, bundle };
}

export function clearVaultNeonUrl(): void {
  if (!unlockedSecrets) return;
  if (unlockedSecrets.neonDatabaseUrl) {
    rotateVaultKey({ openRouterApiKey: unlockedSecrets.openRouterApiKey, clearNeonDatabaseUrl: true });
  }
}

export function getUnlockedSecret(name: 'openRouterApiKey' | 'neonDatabaseUrl'): string {
  return unlockedSecrets?.[name] ?? '';
}

export function getVaultStatus(): VaultStatusSummary {
  const bundle = loadVaultBundleFromDisk();
  return {
    initialized: Boolean(bundle),
    hasOpenRouterKey: Boolean(unlockedSecrets?.openRouterApiKey || process.env.OPENROUTER_API_KEY?.trim()),
    hasNeonUrl: Boolean(unlockedSecrets?.neonDatabaseUrl || process.env.NEON_DATABASE_URL?.trim()),
    cipher: 'AES-256-GCM',
    version: bundle?.version ?? 0,
    keyFingerprint: bundle?.keyFingerprint ?? null,
    updatedAt: bundle?.updatedAt ?? null,
    storageFile: path.basename(getVaultFilePath()),
    crossDeviceApproval: bundle?.crossDeviceApproval ?? {
      enabled: false,
      status: 'stubbed_desktop_future',
      note: 'Cross-device push approval will pair with the desktop keychain daemon in a future phase.',
    },
  };
}

export function resetVaultMemoryCache(): void {
  unlockedMasterKey = null;
  unlockedSecrets = null;
}

export function isVaultUnlocked(): boolean {
  return Boolean(unlockedMasterKey && unlockedSecrets);
}
