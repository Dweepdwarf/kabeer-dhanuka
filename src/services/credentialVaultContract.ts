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

export type CredentialProviderId =
  | 'openrouter'
  | 'groq'
  | 'cerebras'
  | 'neon'
  | 'elevenlabs'
  | 'meta_app_id'
  | 'meta_app_secret'
  | 'google_maps'
  | 'youtube_api'
  | 'whatsapp_token'
  | 'whatsapp_phone_id'
  | 'telegram_bot'
  | 'discord_bot';

export const ALL_CREDENTIAL_PROVIDERS: readonly CredentialProviderId[] = [
  'groq',
  'cerebras',
  'openrouter',
  'elevenlabs',
  'neon',
  'google_maps',
  'youtube_api',
  'meta_app_id',
  'meta_app_secret',
  'whatsapp_token',
  'whatsapp_phone_id',
  'telegram_bot',
  'discord_bot',
] as const;

export interface CredentialProviderMeta {
  id: CredentialProviderId;
  label: string;
  group: 'ai-voice' | 'database' | 'google' | 'meta' | 'messaging';
  envVar: string;
  description: string;
  placeholder: string;
  isSecret: boolean;
  supportsTest: boolean;
  minLength: number;
}

export const CREDENTIAL_PROVIDER_CATALOG: readonly CredentialProviderMeta[] = [
  {
    id: 'groq',
    label: 'Groq API Key',
    group: 'ai-voice',
    envVar: 'GROQ_API_KEY',
    description: 'Ultra-fast LPU inference provider for low-latency chat, routing, and coding.',
    placeholder: 'gsk_...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'cerebras',
    label: 'Cerebras API Key',
    group: 'ai-voice',
    envVar: 'CEREBRAS_API_KEY',
    description: 'High-speed wafer-scale inference provider for rapid drafting and reasoning.',
    placeholder: 'csk-...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter API Key',
    group: 'ai-voice',
    envVar: 'OPENROUTER_API_KEY',
    description: 'Specialist model discovery & fallback gateway (Free-Only ₹0 budget enforced by default).',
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
    description: 'Primary streaming TTS voice engine (Flash v2.5 for EN/HI, v3 for UR/AS).',
    placeholder: 'sk_...',
    isSecret: true,
    supportsTest: true,
    minLength: 8,
  },
  {
    id: 'neon',
    label: 'Neon PostgreSQL URL',
    group: 'database',
    envVar: 'NEON_DATABASE_URL',
    description: 'Optional cloud PostgreSQL sync database for long-term memory across devices.',
    placeholder: 'postgresql://user:pass@host/neondb?sslmode=require',
    isSecret: true,
    supportsTest: false,
    minLength: 12,
  },
  {
    id: 'google_maps',
    label: 'Google Maps API Key',
    group: 'google',
    envVar: 'GOOGLE_MAPS_API_KEY',
    description: 'Official Distance Matrix / Routes travel time lookups (kept strictly server-side).',
    placeholder: 'AIza...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'youtube_api',
    label: 'YouTube Data API Key',
    group: 'google',
    envVar: 'YOUTUBE_API_KEY',
    description: 'Optional API key for public YouTube search & metadata when not using signed-in Workspace scope.',
    placeholder: 'AIza...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'meta_app_id',
    label: 'Meta / Instagram App ID',
    group: 'meta',
    envVar: 'META_APP_ID',
    description: 'App ID from Meta Developer Console for official Instagram Business/Creator Graph API OAuth.',
    placeholder: '123456789012345',
    isSecret: false,
    supportsTest: false,
    minLength: 6,
  },
  {
    id: 'meta_app_secret',
    label: 'Meta / Instagram App Secret',
    group: 'meta',
    envVar: 'META_APP_SECRET',
    description: 'Server-side App Secret used strictly during Instagram OAuth code exchange.',
    placeholder: 'Enter Meta App Secret',
    isSecret: true,
    supportsTest: false,
    minLength: 8,
  },
  {
    id: 'whatsapp_token',
    label: 'WhatsApp Business Token',
    group: 'messaging',
    envVar: 'WHATSAPP_ACCESS_TOKEN',
    description: 'Official WhatsApp Cloud API permanent/system access token (never for personal scraping).',
    placeholder: 'EAAG...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'whatsapp_phone_id',
    label: 'WhatsApp Phone Number ID',
    group: 'messaging',
    envVar: 'WHATSAPP_PHONE_NUMBER_ID',
    description: 'Business Cloud API Phone Number ID linked to your WhatsApp Business account.',
    placeholder: '100234567890123',
    isSecret: false,
    supportsTest: false,
    minLength: 5,
  },
  {
    id: 'telegram_bot',
    label: 'Telegram Bot Token',
    group: 'messaging',
    envVar: 'TELEGRAM_BOT_TOKEN',
    description: 'Official Bot API token from @BotFather for reading updates and sending confirmed replies.',
    placeholder: '123456789:AA...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'discord_bot',
    label: 'Discord Bot Token',
    group: 'messaging',
    envVar: 'DISCORD_BOT_TOKEN',
    description: 'Official Discord Bot token for reading authorized channel messages and sending confirmed replies.',
    placeholder: 'Enter Discord Bot Token',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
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
