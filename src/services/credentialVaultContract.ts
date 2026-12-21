/**
 * Central credential storage contract for VISION.
 *
 * Strictly limited to the 3 external credentials required by the architecture:
 *   1. OpenRouter API Key   — NVIDIA Nemotron 3.5 Super VL intelligence
 *   2. ElevenLabs API Key   — Exclusive text-to-speech voice generation
 *   3. ElevenLabs Voice ID  — Identifies the single shared VISION voice
 *
 * Security invariants:
 * 1. Never return complete stored secrets across any IPC/HTTP boundary.
 * 2. Never write plaintext secrets to ordinary localStorage or config JSON.
 * 3. Never log secrets or include them in error messages or crash reports.
 * 4. Deleting credentials preserves conversations, memory, and settings.
 */

export type CredentialProviderId =
  | 'openrouter'
  | 'elevenlabs'
  | 'elevenlabs_voice_id';

export const ALL_CREDENTIAL_PROVIDERS: readonly CredentialProviderId[] = [
  'openrouter',
  'elevenlabs',
  'elevenlabs_voice_id',
] as const;

export interface CredentialProviderMeta {
  id: CredentialProviderId;
  label: string;
  group: 'ai-voice';
  envVar: string;
  description: string;
  placeholder: string;
  isSecret: boolean;
  supportsTest: boolean;
  minLength: number;
}

export const CREDENTIAL_PROVIDER_CATALOG: readonly CredentialProviderMeta[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter API Key',
    group: 'ai-voice',
    envVar: 'OPENROUTER_API_KEY',
    description: 'Powers all 22 VISION specialist brains through the single NVIDIA Nemotron 3.5 Super VL model.',
    placeholder: 'sk-or-v1-...',
    isSecret: true,
    supportsTest: true,
    minLength: 8,
  },
  {
    id: 'elevenlabs',
    label: 'ElevenLabs API Key',
    group: 'ai-voice',
    envVar: 'ELEVENLABS_API_KEY',
    description: 'Exclusive text-to-speech engine for every spoken VISION response (no fallback voice providers).',
    placeholder: 'sk_...',
    isSecret: true,
    supportsTest: true,
    minLength: 8,
  },
  {
    id: 'elevenlabs_voice_id',
    label: 'ElevenLabs Voice ID',
    group: 'ai-voice',
    envVar: 'ELEVENLABS_VOICE_ID',
    description: 'Identifies the single selected ElevenLabs voice shared across all languages and specialist roles.',
    placeholder: 'JBFqnCBsd6RMkjVDRZzb',
    isSecret: false,
    supportsTest: true,
    minLength: 4,
  },
] as const;

export type CredentialSource = 'vault' | 'env' | 'none';

export interface CredentialStatusSummary {
  provider: CredentialProviderId;
  configured: boolean;
  source: CredentialSource;
  maskedKey: string | null;
  updatedAt: string | null;
  lastVerifiedAt: string | null;
  lastVerificationOk: boolean | null;
  lastError: string | null;
}

export interface ICredentialVault {
  getSecret(scopeKey: string, provider: CredentialProviderId): string | null;
  setSecret(scopeKey: string, provider: CredentialProviderId, secret: string): CredentialStatusSummary;
  removeSecret(scopeKey: string, provider: CredentialProviderId): boolean;
  getStatus(scopeKey: string, provider: CredentialProviderId): CredentialStatusSummary;
  recordVerification(
    scopeKey: string,
    provider: CredentialProviderId,
    ok: boolean,
    error?: string | null,
  ): void;
}
