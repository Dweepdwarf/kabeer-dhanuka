/**
 * Central credential storage contract for VISION.
 *
 * Manages encrypted external credentials across 6 groups (24 provider IDs):
 *   - Core AI & Voice: OpenRouter, NVIDIA Direct, ElevenLabs API Key, ElevenLabs Voice ID
 *   - Google & Meta, Communication, Media (Spotify), Productivity/Search, Windows Desktop Agent
 *
 * Security invariants:
 * 1. Never return complete stored secrets across any IPC/HTTP boundary.
 * 2. Never write plaintext secrets to ordinary localStorage or config JSON.
 * 3. Never log secrets or include them in error messages or crash reports.
 * 4. Deleting credentials preserves conversations, memory, and settings.
 */

export type CredentialGroup =
  | 'ai-voice'
  | 'communication'
  | 'media'
  | 'google-meta'
  | 'productivity'
  | 'desktop';

export type CredentialProviderId =
  | 'openrouter'
  | 'nvidia'
  | 'elevenlabs'
  | 'elevenlabs_voice_id'
  | 'whatsapp_token'
  | 'whatsapp_phone_id'
  | 'telegram_bot'
  | 'discord_bot'
  | 'slack_bot_token'
  | 'spotify_client_id'
  | 'spotify_client_secret'
  | 'spotify_refresh_token'
  | 'meta_app_id'
  | 'meta_app_secret'
  | 'google_maps'
  | 'youtube_api'
  | 'github_token'
  | 'notion_token'
  | 'brave_search'
  | 'serper_api'
  | 'tavily_api'
  | 'exa_api'
  | 'pc_agent_url'
  | 'pc_agent_token'
  | 'playwright_host_url';

export const ALL_CREDENTIAL_PROVIDERS: readonly CredentialProviderId[] = [
  'openrouter',
  'nvidia',
  'elevenlabs',
  'elevenlabs_voice_id',
  'whatsapp_token',
  'whatsapp_phone_id',
  'telegram_bot',
  'discord_bot',
  'slack_bot_token',
  'spotify_client_id',
  'spotify_client_secret',
  'spotify_refresh_token',
  'meta_app_id',
  'meta_app_secret',
  'google_maps',
  'youtube_api',
  'github_token',
  'notion_token',
  'brave_search',
  'serper_api',
  'tavily_api',
  'exa_api',
  'pc_agent_url',
  'pc_agent_token',
  'playwright_host_url',
] as const;

export interface CredentialProviderMeta {
  id: CredentialProviderId;
  label: string;
  group: CredentialGroup;
  envVar: string;
  description: string;
  placeholder: string;
  isSecret: boolean;
  supportsTest: boolean;
  minLength: number;
}

export const CREDENTIAL_GROUP_LABELS: Record<CredentialGroup, string> = {
  'ai-voice': 'AI & Voice Providers',
  'google-meta': 'Google & Meta Ecosystem',
  communication: 'Communication & Messaging',
  media: 'Music & Entertainment (Spotify)',
  productivity: 'Productivity, Cloud & Web Research',
  desktop: 'Windows Desktop Agent & Browser',
};

export const CREDENTIAL_PROVIDER_CATALOG: readonly CredentialProviderMeta[] = [
  // AI & Voice (core)
  {
    id: 'openrouter',
    label: 'OpenRouter API Key',
    group: 'ai-voice',
    envVar: 'OPENROUTER_API_KEY',
    description: 'Primary/backup provider powering VISION specialist brains via nvidia/nemotron-3.5-super-vl:free and catalog models.',
    placeholder: 'sk-or-v1-...',
    isSecret: true,
    supportsTest: true,
    minLength: 8,
  },
  {
    id: 'nvidia',
    label: 'NVIDIA Direct API Key',
    group: 'ai-voice',
    envVar: 'NVIDIA_API_KEY',
    description: 'NVIDIA Build endpoint (integrate.api.nvidia.com/v1) hosting nvidia/nemotron-3.5-super-vl-120b-a12b.',
    placeholder: 'nvapi-...',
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
  // Google & Meta Ecosystem
  {
    id: 'google_maps',
    label: 'Google Maps API Key',
    group: 'google-meta',
    envVar: 'GOOGLE_MAPS_API_KEY',
    description: 'Server-side Routes/Distance Matrix proxy for travel time and traffic lookups.',
    placeholder: 'AIza...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'youtube_api',
    label: 'YouTube Data API Key',
    group: 'google-meta',
    envVar: 'YOUTUBE_API_KEY',
    description: 'Read-only YouTube Data API v3 search and video metadata proxy.',
    placeholder: 'AIza...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'meta_app_id',
    label: 'Meta / Instagram App ID',
    group: 'google-meta',
    envVar: 'META_APP_ID',
    description: 'Official Meta OAuth App ID for Instagram Graph API connections.',
    placeholder: '123456789012345',
    isSecret: false,
    supportsTest: false,
    minLength: 6,
  },
  {
    id: 'meta_app_secret',
    label: 'Meta / Instagram App Secret',
    group: 'google-meta',
    envVar: 'META_APP_SECRET',
    description: 'Server-side Meta OAuth App Secret for exchanging tokens cleanly.',
    placeholder: '••••••••',
    isSecret: true,
    supportsTest: false,
    minLength: 12,
  },
  // Communication
  {
    id: 'whatsapp_token',
    label: 'WhatsApp Business Cloud Token',
    group: 'communication',
    envVar: 'WHATSAPP_BUSINESS_TOKEN',
    description: 'Official Meta WhatsApp Business Cloud API access token (confirm-before-send gated).',
    placeholder: 'EAAG...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'whatsapp_phone_id',
    label: 'WhatsApp Phone Number ID',
    group: 'communication',
    envVar: 'WHATSAPP_PHONE_NUMBER_ID',
    description: 'Meta WhatsApp Business Phone Number ID paired with the Cloud API token.',
    placeholder: '100200300400500',
    isSecret: false,
    supportsTest: true,
    minLength: 6,
  },
  {
    id: 'telegram_bot',
    label: 'Telegram Bot Token',
    group: 'communication',
    envVar: 'TELEGRAM_BOT_TOKEN',
    description: 'Official Telegram Bot API token for reading updates and confirmed message sends.',
    placeholder: '123456789:AA...',
    isSecret: true,
    supportsTest: true,
    minLength: 20,
  },
  {
    id: 'discord_bot',
    label: 'Discord Bot Token',
    group: 'communication',
    envVar: 'DISCORD_BOT_TOKEN',
    description: 'Official Discord Bot token for reading permitted channels and confirmed sends.',
    placeholder: 'MT...',
    isSecret: true,
    supportsTest: true,
    minLength: 24,
  },
  {
    id: 'slack_bot_token',
    label: 'Slack Bot Token',
    group: 'communication',
    envVar: 'SLACK_BOT_TOKEN',
    description: 'Official Slack Bot User OAuth Token (xoxb-...) for workspace messaging and status.',
    placeholder: 'xoxb-...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  // Media (Spotify)
  {
    id: 'spotify_client_id',
    label: 'Spotify Client ID',
    group: 'media',
    envVar: 'SPOTIFY_CLIENT_ID',
    description: 'Spotify Developer App Client ID for Web API OAuth, search, playlists, and playback.',
    placeholder: '32-char client id',
    isSecret: false,
    supportsTest: false,
    minLength: 16,
  },
  {
    id: 'spotify_client_secret',
    label: 'Spotify Client Secret',
    group: 'media',
    envVar: 'SPOTIFY_CLIENT_SECRET',
    description: 'Spotify Developer App Client Secret (stays strictly server-side).',
    placeholder: '32-char client secret',
    isSecret: true,
    supportsTest: false,
    minLength: 16,
  },
  {
    id: 'spotify_refresh_token',
    label: 'Spotify Refresh Token',
    group: 'media',
    envVar: 'SPOTIFY_REFRESH_TOKEN',
    description: 'OAuth refresh token populated automatically via Spotify Connect (or pasted manually).',
    placeholder: 'AQ...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  // Productivity & Web Research
  {
    id: 'github_token',
    label: 'GitHub Personal Access Token',
    group: 'productivity',
    envVar: 'GITHUB_TOKEN',
    description: 'Read repositories, issues, and workflow status via the official GitHub REST API.',
    placeholder: 'ghp_... or github_pat_...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'notion_token',
    label: 'Notion Integration Token',
    group: 'productivity',
    envVar: 'NOTION_TOKEN',
    description: 'Internal Notion integration secret for searching pages and databases you share with it.',
    placeholder: 'ntn_... or secret_...',
    isSecret: true,
    supportsTest: true,
    minLength: 16,
  },
  {
    id: 'brave_search',
    label: 'Brave Search API Key',
    group: 'productivity',
    envVar: 'BRAVE_SEARCH_API_KEY',
    description: 'Web research provider used by Education Mode and research tools.',
    placeholder: 'BSA...',
    isSecret: true,
    supportsTest: false,
    minLength: 10,
  },
  {
    id: 'serper_api',
    label: 'Serper API Key',
    group: 'productivity',
    envVar: 'SERPER_API_KEY',
    description: 'Optional Google SERP search provider for web research.',
    placeholder: 'serper key',
    isSecret: true,
    supportsTest: false,
    minLength: 10,
  },
  {
    id: 'tavily_api',
    label: 'Tavily API Key',
    group: 'productivity',
    envVar: 'TAVILY_API_KEY',
    description: 'Optional AI web research provider for citation-backed lookups.',
    placeholder: 'tvly-...',
    isSecret: true,
    supportsTest: false,
    minLength: 10,
  },
  {
    id: 'exa_api',
    label: 'Exa Search API Key',
    group: 'productivity',
    envVar: 'EXA_API_KEY',
    description: 'Optional semantic neural web search provider for deep research.',
    placeholder: 'exa key',
    isSecret: true,
    supportsTest: false,
    minLength: 10,
  },
  // Windows Desktop Agent & Browser Automation
  {
    id: 'pc_agent_url',
    label: 'Windows PC Agent URL',
    group: 'desktop',
    envVar: 'JARVIS_PC_AGENT_URL',
    description: 'Local or tunneled endpoint for pc_agent/daemon.py (e.g. http://127.0.0.1:8788).',
    placeholder: 'http://127.0.0.1:8788',
    isSecret: false,
    supportsTest: true,
    minLength: 10,
  },
  {
    id: 'pc_agent_token',
    label: 'Windows PC Agent Bearer Token',
    group: 'desktop',
    envVar: 'JARVIS_PC_AGENT_TOKEN',
    description: 'Shared secret matching JARVIS_PC_AGENT_TOKEN in your local Windows agent daemon.',
    placeholder: 'long random token',
    isSecret: true,
    supportsTest: true,
    minLength: 12,
  },
  {
    id: 'playwright_host_url',
    label: 'Browser Automation Host URL',
    group: 'desktop',
    envVar: 'JARVIS_PLAYWRIGHT_HOST_URL',
    description: 'Local Playwright / CDP browser automation bridge URL for Chrome/Edge control.',
    placeholder: 'http://127.0.0.1:9222',
    isSecret: false,
    supportsTest: true,
    minLength: 10,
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
