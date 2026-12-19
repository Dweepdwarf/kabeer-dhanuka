/**
 * Provider-independent credential storage contract for JARVIS.
 *
 * - Browser / Node development server: implemented by AES-256-GCM encrypted
 *   per-user file vault in `src/services/credentialStore.ts`.
 * - Future Windows 11 desktop wrapper (Tauri / Electron): implement this exact
 *   interface using Windows Credential Manager (`keyring` crate) or Electron
 *   `safeStorage` backed by Windows DPAPI.
 *
 * Security invariants across ALL implementations:
 * 1. Never return complete stored secrets across any IPC/HTTP boundary.
 * 2. Never write plaintext secrets to ordinary localStorage or config JSON.
 * 3. Never log secrets or include them in crash reports.
 * 4. Deleting credentials MUST preserve conversations, memory, and projects.
 */

export type CredentialProviderId = 'openrouter' | 'elevenlabs' | 'neon';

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
