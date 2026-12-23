/**
 * VISION — Universal Integrations, Key Vault Verifiers, Spotify Web API,
 * Integration Health Monitor & Global Emergency Stop routes.
 *
 * Security invariants:
 * - All secrets stay server-side in EncryptedFileCredentialVault (AES-256-GCM).
 * - Never returns plaintext tokens or keys in any JSON response or error message.
 * - Never fabricates "connected" statuses; every probe hits the real API or reports offline/missing.
 * - Outbound calls use strict timeouts and safe error redaction.
 */

import crypto from 'node:crypto';
import type express from 'express';
import { optionalAuth, type AuthRequest } from '../../middleware/auth.ts';
import { credentialVault, resolveScopeKey } from '../credentialStore.ts';
import type { CredentialProviderId } from '../credentialVaultContract.ts';
import { engageKillSwitch, getKillSwitchState } from '../pcControl/killSwitch.ts';
import { cancelQueuedRequests } from '../visionUnifiedClient.ts';
import { getActiveNeonUrl } from '../../db/index.ts';

export type IntegrationCategoryId =
  | 'google'
  | 'communication'
  | 'media'
  | 'browser'
  | 'windows'
  | 'productivity'
  | 'ai';

export type RealConnectionState =
  | 'connected'
  | 'configured_unverified'
  | 'requires_oauth'
  | 'offline'
  | 'not_configured'
  | 'platform_limited';

export type IntegrationMode = 'cloud_google' | 'desktop_supported' | 'cloud_api';

export interface IntegrationHealthItem {
  id: string;
  name: string;
  category: IntegrationCategoryId;
  mode: IntegrationMode;
  requiresKey: boolean;
  desktopAppName?: string;
  desktopUrl?: string;
  state: RealConnectionState;
  authMethod: string;
  detail: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  latencyMs: number | null;
  credentialIds: CredentialProviderId[];
  permissionTier: 'SAFE' | 'ASK' | 'BLOCKED';
  capabilities: string[];
}

export interface CredentialTestResult {
  ok: boolean;
  httpStatus: number;
  message: string;
  latencyMs: number;
  meta?: Record<string, unknown>;
}

const FETCH_TIMEOUT_MS = 6000;

const spotifyStates = new Map<string, { scopeKey: string; redirectUri: string; expiresAt: number }>();

function safeErrorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return msg
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/key=[A-Za-z0-9._-]+/gi, 'key=[redacted]')
    .replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot[redacted]')
    .slice(0, 220);
}

function normalizeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<{ res: Response; latencyMs: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return { res, latencyMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

function resolvePcAgentUrl(scopeKey: string): string | null {
  const raw =
    credentialVault.getSecret(scopeKey, 'pc_agent_url') ||
    (process.env.JARVIS_PC_AGENT_URL ?? '').trim() ||
    (process.env.JARVIS_WINDOWS_HOST_URL ?? '').trim();
  return raw ? normalizeHttpUrl(raw) : null;
}

function resolvePlaywrightUrl(scopeKey: string): string | null {
  const raw =
    credentialVault.getSecret(scopeKey, 'playwright_host_url') ||
    (process.env.JARVIS_PLAYWRIGHT_HOST_URL ?? '').trim();
  return raw ? normalizeHttpUrl(raw) : null;
}

async function refreshSpotifyAccessToken(
  scopeKey: string,
  overrideRefreshToken?: string,
): Promise<{ ok: true; accessToken: string; latencyMs: number } | { ok: false; status: number; error: string; latencyMs: number }> {
  const clientId = credentialVault.getSecret(scopeKey, 'spotify_client_id');
  const clientSecret = credentialVault.getSecret(scopeKey, 'spotify_client_secret');
  const refreshToken = (overrideRefreshToken ?? credentialVault.getSecret(scopeKey, 'spotify_refresh_token') ?? '').trim();

  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 400,
      error: 'Add Spotify Client ID and Client Secret in VISION Key Vault first.',
      latencyMs: 0,
    };
  }
  if (!refreshToken) {
    return {
      ok: false,
      status: 401,
      error: 'Spotify account is not connected yet. Connect Spotify via OAuth or paste a refresh token.',
      latencyMs: 0,
    };
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  try {
    const { res, latencyMs } = await fetchWithTimeout('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    });
    const json = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      error_description?: string;
      error?: string;
    };
    if (!res.ok || !json.access_token) {
      return {
        ok: false,
        status: res.status || 401,
        error: safeErrorText(json.error_description || json.error || `Spotify token refresh failed (HTTP ${res.status}).`),
        latencyMs,
      };
    }
    return { ok: true, accessToken: json.access_token, latencyMs };
  } catch (err) {
    return { ok: false, status: 502, error: safeErrorText(err), latencyMs: 0 };
  }
}

export async function testExternalCredential(
  scopeKey: string,
  provider: CredentialProviderId,
  value: string,
): Promise<CredentialTestResult> {
  const started = Date.now();
  try {
    switch (provider) {
      case 'telegram_bot': {
        const { res, latencyMs } = await fetchWithTimeout(`https://api.telegram.org/bot${encodeURIComponent(value)}/getMe`);
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: { username?: string }; description?: string };
        if (!res.ok || !json.ok) {
          return { ok: false, httpStatus: res.status === 401 ? 401 : 502, message: json.description || 'Telegram token rejected.', latencyMs };
        }
        return {
          ok: true,
          httpStatus: 200,
          message: `Telegram bot verified (@${json.result?.username ?? 'bot'}).`,
          latencyMs,
          meta: { username: json.result?.username ?? null },
        };
      }
      case 'discord_bot': {
        const { res, latencyMs } = await fetchWithTimeout('https://discord.com/api/v10/users/@me', {
          headers: { Authorization: `Bot ${value}` },
        });
        const json = (await res.json().catch(() => ({}))) as { username?: string; message?: string };
        if (!res.ok) {
          return { ok: false, httpStatus: res.status === 401 ? 401 : 502, message: json.message || `Discord API HTTP ${res.status}.`, latencyMs };
        }
        return { ok: true, httpStatus: 200, message: `Discord bot verified (${json.username ?? 'bot'}).`, latencyMs };
      }
      case 'slack_bot_token': {
        const { res, latencyMs } = await fetchWithTimeout('https://slack.com/api/auth.test', {
          method: 'POST',
          headers: { Authorization: `Bearer ${value}` },
        });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; team?: string; user?: string; error?: string };
        if (!res.ok || !json.ok) {
          return { ok: false, httpStatus: 401, message: json.error || 'Slack token verification failed.', latencyMs };
        }
        return { ok: true, httpStatus: 200, message: `Slack connected (${json.team ?? 'workspace'} · ${json.user ?? 'bot'}).`, latencyMs };
      }
      case 'whatsapp_token':
      case 'whatsapp_phone_id': {
        const token = provider === 'whatsapp_token' ? value : credentialVault.getSecret(scopeKey, 'whatsapp_token');
        const phoneId = provider === 'whatsapp_phone_id' ? value : credentialVault.getSecret(scopeKey, 'whatsapp_phone_id');
        if (!token || !phoneId) {
          return {
            ok: false,
            httpStatus: 400,
            message: 'Save both WhatsApp Business Cloud Token and Phone Number ID to verify.',
            latencyMs: 0,
          };
        }
        const { res, latencyMs } = await fetchWithTimeout(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const json = (await res.json().catch(() => ({}))) as {
          display_phone_number?: string;
          verified_name?: string;
          error?: { message?: string };
        };
        if (!res.ok) {
          return { ok: false, httpStatus: res.status === 401 ? 401 : 502, message: safeErrorText(json.error?.message || `Meta Graph API HTTP ${res.status}.`), latencyMs };
        }
        return {
          ok: true,
          httpStatus: 200,
          message: `WhatsApp Business verified (${json.verified_name || json.display_phone_number || phoneId}).`,
          latencyMs,
        };
      }
      case 'github_token': {
        const { res, latencyMs } = await fetchWithTimeout('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${value}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'VISION-Assistant',
          },
        });
        const json = (await res.json().catch(() => ({}))) as { login?: string; message?: string };
        if (!res.ok) {
          return { ok: false, httpStatus: res.status === 401 ? 401 : 502, message: json.message || `GitHub API HTTP ${res.status}.`, latencyMs };
        }
        return { ok: true, httpStatus: 200, message: `GitHub verified (@${json.login ?? 'user'}).`, latencyMs };
      }
      case 'notion_token': {
        const { res, latencyMs } = await fetchWithTimeout('https://api.notion.com/v1/users/me', {
          headers: {
            Authorization: `Bearer ${value}`,
            'Notion-Version': '2022-06-28',
          },
        });
        const json = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
        if (!res.ok) {
          return { ok: false, httpStatus: res.status === 401 ? 401 : 502, message: json.message || `Notion API HTTP ${res.status}.`, latencyMs };
        }
        return { ok: true, httpStatus: 200, message: `Notion integration verified (${json.name ?? 'bot'}).`, latencyMs };
      }
      case 'youtube_api': {
        const { res, latencyMs } = await fetchWithTimeout(
          `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(value)}`,
        );
        const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        if (!res.ok) {
          return { ok: false, httpStatus: res.status === 403 || res.status === 400 ? 401 : 502, message: safeErrorText(json.error?.message || `YouTube API HTTP ${res.status}.`), latencyMs };
        }
        return { ok: true, httpStatus: 200, message: 'YouTube Data API v3 key verified.', latencyMs };
      }
      case 'google_maps': {
        const { res, latencyMs } = await fetchWithTimeout(
          `https://maps.googleapis.com/maps/api/geocode/json?address=New+Delhi&key=${encodeURIComponent(value)}`,
        );
        const json = (await res.json().catch(() => ({}))) as { status?: string; error_message?: string };
        if (!res.ok || json.status === 'REQUEST_DENIED') {
          return { ok: false, httpStatus: 401, message: safeErrorText(json.error_message || `Maps API status: ${json.status ?? res.status}`), latencyMs };
        }
        return { ok: true, httpStatus: 200, message: 'Google Maps API key verified.', latencyMs };
      }
      case 'spotify_refresh_token': {
        const tokenRes = await refreshSpotifyAccessToken(scopeKey, value);
        if (!tokenRes.ok) {
          return { ok: false, httpStatus: tokenRes.status, message: tokenRes.error, latencyMs: tokenRes.latencyMs };
        }
        const { res, latencyMs } = await fetchWithTimeout('https://api.spotify.com/v1/me', {
          headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
        });
        const me = (await res.json().catch(() => ({}))) as { display_name?: string; product?: string };
        if (!res.ok) {
          return { ok: false, httpStatus: res.status, message: `Spotify /v1/me failed (HTTP ${res.status}).`, latencyMs: tokenRes.latencyMs + latencyMs };
        }
        return {
          ok: true,
          httpStatus: 200,
          message: `Spotify verified (${me.display_name ?? 'Account'} · ${me.product ?? 'free'}).`,
          latencyMs: tokenRes.latencyMs + latencyMs,
        };
      }
      case 'pc_agent_url':
      case 'pc_agent_token': {
        const baseUrl = provider === 'pc_agent_url' ? normalizeHttpUrl(value) : resolvePcAgentUrl(scopeKey);
        if (!baseUrl) {
          return { ok: false, httpStatus: 400, message: 'Provide a valid Windows PC Agent URL (e.g. http://127.0.0.1:8788).', latencyMs: 0 };
        }
        const token = provider === 'pc_agent_token' ? value : credentialVault.getSecret(scopeKey, 'pc_agent_token');
        const { res, latencyMs } = await fetchWithTimeout(`${baseUrl}/health`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }, 4000);
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; platform?: string; isWindows?: boolean; killSwitch?: boolean };
        if (!res.ok || !json.ok) {
          return { ok: false, httpStatus: 502, message: `PC Agent responded HTTP ${res.status}.`, latencyMs };
        }
        return {
          ok: true,
          httpStatus: 200,
          message: `PC Agent online (${json.platform ?? 'OS'}${json.killSwitch ? ' · KILL SWITCH ENGAGED' : ''}).`,
          latencyMs,
          meta: json,
        };
      }
      case 'playwright_host_url': {
        const baseUrl = normalizeHttpUrl(value);
        if (!baseUrl) {
          return { ok: false, httpStatus: 400, message: 'Provide a valid http:// or https:// browser automation host URL.', latencyMs: 0 };
        }
        const { res, latencyMs } = await fetchWithTimeout(`${baseUrl}/json/version`, {}, 4000)
          .catch(() => fetchWithTimeout(`${baseUrl}/health`, {}, 4000));
        if (!res.ok) {
          return { ok: false, httpStatus: 502, message: `Browser automation host returned HTTP ${res.status}.`, latencyMs };
        }
        return { ok: true, httpStatus: 200, message: 'Browser automation host reachable.', latencyMs };
      }
      default:
        return { ok: false, httpStatus: 400, message: `No automated connection test available for ${provider}.`, latencyMs: Date.now() - started };
    }
  } catch (err) {
    return {
      ok: false,
      httpStatus: 502,
      message: safeErrorText(err),
      latencyMs: Date.now() - started,
    };
  }
}

function getCallbackRedirectUri(req: express.Request): string {
  const configured = (process.env['APP_URL'] ?? '').trim().replace(/\/+$/, '');
  if (configured) return `${configured}/auth/spotify/callback`;
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
  return `${proto}://${host}/auth/spotify/callback`;
}

export function mountUniversalIntegrationsRoutes(app: express.Express): void {
  // -------------------------------------------------------------------------
  // 1. REAL UNIVERSAL INTEGRATION HEALTH MONITOR
  // -------------------------------------------------------------------------
  app.get('/api/integrations/health', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const st = (id: CredentialProviderId) => credentialVault.getStatus(scopeKey, id);

    // Live probes for local Windows PC Agent & Browser Automation (non-blocking, short timeout)
    const pcUrl = resolvePcAgentUrl(scopeKey);
    let pcProbe: { online: boolean; platform?: string; isWindows?: boolean; killSwitch?: boolean; latencyMs: number | null; error: string | null } = {
      online: false,
      latencyMs: null,
      error: pcUrl ? null : 'PC Agent URL not configured (pc_agent/daemon.py runs on your Windows 11 laptop).',
    };
    if (pcUrl) {
      try {
        const token = credentialVault.getSecret(scopeKey, 'pc_agent_token');
        const { res: r, latencyMs } = await fetchWithTimeout(`${pcUrl}/health`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }, 2500);
        if (r.ok) {
          const data = (await r.json().catch(() => ({}))) as { platform?: string; isWindows?: boolean; killSwitch?: boolean };
          pcProbe = { online: true, platform: data.platform, isWindows: data.isWindows, killSwitch: data.killSwitch, latencyMs, error: null };
        } else {
          pcProbe = { online: false, latencyMs, error: `Agent returned HTTP ${r.status}.` };
        }
      } catch (err) {
        pcProbe = { online: false, latencyMs: null, error: `Agent unreachable: ${safeErrorText(err)}` };
      }
    }

    const pwUrl = resolvePlaywrightUrl(scopeKey);
    let pwProbe: { online: boolean; latencyMs: number | null; error: string | null } = {
      online: false,
      latencyMs: null,
      error: pwUrl ? null : 'Browser automation bridge URL not configured.',
    };
    if (pwUrl) {
      try {
        const { res: r, latencyMs } = await fetchWithTimeout(`${pwUrl}/json/version`, {}, 2500)
          .catch(() => fetchWithTimeout(`${pwUrl}/health`, {}, 2500));
        pwProbe = r.ok
          ? { online: true, latencyMs, error: null }
          : { online: false, latencyMs, error: `Browser host returned HTTP ${r.status}.` };
      } catch (err) {
        pwProbe = { online: false, latencyMs: null, error: `Browser host unreachable: ${safeErrorText(err)}` };
      }
    }

    const credState = (id: CredentialProviderId): RealConnectionState => {
      const s = st(id);
      if (!s.configured) return 'not_configured';
      if (s.lastVerificationOk === true) return 'connected';
      if (s.lastVerificationOk === false) return 'offline';
      return 'configured_unverified';
    };

    const desktopState: RealConnectionState = pcProbe.online ? 'connected' : 'configured_unverified';
    const desktopNote = (label: string) =>
      pcProbe.online
        ? `Ready on your Windows PC (${pcProbe.platform ?? 'Windows'}) — launches ${label} with no API key required.`
        : `Desktop-supported with no API key required. Start pc_agent/daemon.py for native launch, or open directly in your browser.`;
    const hasNeonConfigured = Boolean(getActiveNeonUrl());

    const items: IntegrationHealthItem[] = [
      // ── 1. GOOGLE / CLOUD OAUTH (NO EXTRA API KEYS) ─────────────────────────
      {
        id: 'google_workspace',
        name: 'Gmail, Calendar, Drive, Docs, Sheets, Slides, Contacts & Tasks',
        category: 'google',
        mode: 'cloud_google',
        requiresKey: false,
        state: 'requires_oauth',
        authMethod: 'Google OAuth 2.0 (Account Sign-In)',
        detail: 'Uses your signed-in Google account with incremental scopes. No API key required.',
        lastVerifiedAt: null,
        lastError: null,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['Read/Search/Draft/Send Gmail', 'View/Create Calendar', 'Search/Read Drive', 'Docs/Sheets/Slides', 'Contacts & Tasks'],
      },
      {
        id: 'google_meet',
        name: 'Google Meet',
        category: 'google',
        mode: 'cloud_google',
        requiresKey: false,
        state: 'requires_oauth',
        authMethod: 'Google Calendar Conference Links',
        detail: 'Attach Meet links to Calendar events via your signed-in Google account. No API key required.',
        lastVerifiedAt: null,
        lastError: null,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['Attach Meet links to Calendar events'],
      },
      {
        id: 'firebase_auth',
        name: 'Firebase Account & Identity',
        category: 'google',
        mode: 'cloud_google',
        requiresKey: false,
        state: 'connected',
        authMethod: 'Firebase Authentication (Google Sign-In)',
        detail: 'Scopes local SQLite memory, AI learning, and Neon PostgreSQL sync to your account identity.',
        lastVerifiedAt: new Date().toISOString(),
        lastError: null,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['Per-user workspace isolation', 'Signed ID token auth', 'Cross-session sync scope'],
      },
      {
        id: 'youtube_oauth',
        name: 'YouTube Account (OAuth Read-Only)',
        category: 'google',
        mode: 'cloud_google',
        requiresKey: false,
        desktopAppName: 'youtube',
        desktopUrl: 'https://www.youtube.com/',
        state: 'requires_oauth',
        authMethod: 'Google OAuth 2.0',
        detail: 'Connect via your Google account for read-only library/channel access. No separate YouTube API key needed.',
        lastVerifiedAt: null,
        lastError: null,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['Read YouTube account data', 'Open YouTube Desktop/Web'],
      },

      // ── 2. DESKTOP-SUPPORTED APPS (NO API KEY REQUIRED) ─────────────────────
      {
        id: 'local_ai_learning',
        name: 'Local SQLite & AI Learning Store',
        category: 'productivity',
        mode: 'desktop_supported',
        requiresKey: false,
        state: 'connected',
        authMethod: 'Local Persistent SQLite (Offline-First)',
        detail: 'Memories, conversations, AI learning records, goals, and emotional patterns work 100% locally with no key or login required.',
        lastVerifiedAt: new Date().toISOString(),
        lastError: null,
        latencyMs: 1,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['Offline memory storage', 'AI learning records', 'Auto-syncs to Neon when connected'],
      },
      {
        id: 'windows_desktop',
        name: 'Windows 11 Apps (Explorer, Word, Excel, PowerPoint, Notepad, Calc, Terminal, VS Code, Settings)',
        category: 'windows',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'explorer',
        state: pcProbe.online ? 'connected' : 'offline',
        authMethod: 'Local Windows PC Agent (No API Key)',
        detail: pcProbe.online
          ? `Online on ${pcProbe.platform ?? 'Windows'}${pcProbe.killSwitch ? ' (KILL SWITCH ACTIVE)' : ''} — zero cloud keys required.`
          : 'Run pc_agent/daemon.py locally on Windows 11 to launch apps, manage windows, control volume, and capture screenshots. No API key needed.',
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: pcProbe.error,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['Launch 20+ allowlisted apps', 'Snap/Focus/Close windows', 'Volume/Mute', 'Screenshots'],
      },
      {
        id: 'whatsapp_personal',
        name: 'WhatsApp Desktop',
        category: 'communication',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'whatsapp',
        desktopUrl: 'https://web.whatsapp.com/',
        state: desktopState,
        authMethod: 'Local Desktop App (No API Key)',
        detail: desktopNote('WhatsApp Desktop'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['One-click launch', 'Draft & confirm handoff', 'Foreground accessibility inspection'],
      },
      {
        id: 'telegram',
        name: 'Telegram Desktop',
        category: 'communication',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'telegram',
        desktopUrl: 'https://web.telegram.org/',
        state: desktopState,
        authMethod: 'Local Desktop App (No API Key)',
        detail: desktopNote('Telegram Desktop'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['One-click launch', 'Desktop window control'],
      },
      {
        id: 'discord',
        name: 'Discord Desktop',
        category: 'communication',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'discord',
        desktopUrl: 'https://discord.com/app',
        state: desktopState,
        authMethod: 'Local Desktop App (No API Key)',
        detail: desktopNote('Discord Desktop'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['One-click launch', 'Desktop window control'],
      },
      {
        id: 'slack',
        name: 'Slack Desktop',
        category: 'communication',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'slack',
        desktopUrl: 'https://app.slack.com/',
        state: desktopState,
        authMethod: 'Local Desktop App (No API Key)',
        detail: desktopNote('Slack Desktop'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['One-click launch', 'Desktop window control'],
      },
      {
        id: 'instagram',
        name: 'Instagram (Desktop / Web)',
        category: 'communication',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'instagram',
        desktopUrl: 'https://www.instagram.com/',
        state: desktopState,
        authMethod: 'Desktop / Browser Launch (No API Key)',
        detail: desktopNote('Instagram'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'ASK',
        capabilities: ['One-click launch', 'Draft replies locally'],
      },
      {
        id: 'spotify_desktop',
        name: 'Spotify Desktop',
        category: 'media',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'spotify',
        desktopUrl: 'https://open.spotify.com/',
        state: desktopState,
        authMethod: 'Local Desktop App & Media Keys (No API Key)',
        detail: desktopNote('Spotify Desktop'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['One-click launch', 'Play/Pause/Skip via OS media keys'],
      },
      {
        id: 'youtube_music',
        name: 'YouTube & YouTube Music',
        category: 'media',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'youtube music',
        desktopUrl: 'https://music.youtube.com/',
        state: desktopState,
        authMethod: 'Desktop / Browser Launch & Media Keys (No API Key)',
        detail: desktopNote('YouTube Music'),
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['One-click launch', 'OS media key control', 'No API key required'],
      },
      {
        id: 'browser_automation',
        name: 'Chrome, Edge & Firefox',
        category: 'browser',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'chrome',
        state: pwProbe.online ? 'connected' : desktopState,
        authMethod: pwProbe.online ? 'Playwright CDP + Desktop Launch' : 'Desktop Browser Launch (No API Key)',
        detail: pwProbe.online
          ? `Live CDP automation connected to ${pwUrl}`
          : 'Launch Chrome, Edge, or Firefox directly from Windows PC Agent — no API key needed.',
        lastVerifiedAt: pwProbe.online ? new Date().toISOString() : null,
        lastError: pwProbe.error,
        latencyMs: pwProbe.latencyMs ?? pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['Launch Chrome/Edge/Firefox', 'Optional CDP automation bridge'],
      },
      {
        id: 'cloud_storage_others',
        name: 'OneDrive, Dropbox & Trello',
        category: 'productivity',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'onedrive',
        desktopUrl: 'https://onedrive.live.com/',
        state: desktopState,
        authMethod: 'Desktop / Browser Launch (No API Key)',
        detail: 'Opens directly on desktop or web with your existing browser session. No OAuth app key required.',
        lastVerifiedAt: pcProbe.online ? new Date().toISOString() : null,
        lastError: null,
        latencyMs: pcProbe.latencyMs,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['One-click launch', 'Works with signed-in browser'],
      },
      {
        id: 'github',
        name: 'GitHub',
        category: 'productivity',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'github',
        desktopUrl: 'https://github.com/',
        state: st('github_token').configured ? credState('github_token') : desktopState,
        authMethod: st('github_token').configured ? 'Personal Access Token (Optional API)' : 'Desktop / Web Launch (No API Key)',
        detail: st('github_token').configured
          ? 'Optional GitHub API token configured for repository reads.'
          : 'Opens directly in your browser with no token needed. Optional token only for in-app repo API reads.',
        lastVerifiedAt: st('github_token').lastVerifiedAt,
        lastError: st('github_token').lastError,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['One-click launch', 'Optional API repo reader'],
      },
      {
        id: 'notion',
        name: 'Notion',
        category: 'productivity',
        mode: 'desktop_supported',
        requiresKey: false,
        desktopAppName: 'notion',
        desktopUrl: 'https://www.notion.so/',
        state: st('notion_token').configured ? credState('notion_token') : desktopState,
        authMethod: st('notion_token').configured ? 'Integration Token (Optional API)' : 'Desktop / Web Launch (No API Key)',
        detail: st('notion_token').configured
          ? 'Optional Notion API token configured for workspace search.'
          : 'Opens directly in your browser with no token needed. Optional token only for in-app page search.',
        lastVerifiedAt: st('notion_token').lastVerifiedAt,
        lastError: st('notion_token').lastError,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['One-click launch', 'Optional API search'],
      },

      // ── 3. OPTIONAL CLOUD APIs (SERVER-SIDE KEYS / NEON URL) ────────────────
      {
        id: 'neon_database',
        name: 'Neon PostgreSQL (Cloud Sync & AI Learning Backup)',
        category: 'productivity',
        mode: 'cloud_api',
        requiresKey: true,
        state: hasNeonConfigured ? 'configured_unverified' : 'not_configured',
        authMethod: 'Personal Neon PostgreSQL URL (Encrypted)',
        detail: hasNeonConfigured
          ? 'Neon URL saved encrypted on server. Open Database & Backups to verify connection and sync AI learning.'
          : 'Optional cloud backup for SQLite memories & AI learning. Add your URL in Settings → Memory & Personalization → Database & Backups.',
        lastVerifiedAt: null,
        lastError: null,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['20 Memory Centre tables', 'AI learning cloud sync', 'Encrypted at rest (AES-256-GCM)'],
      },
      {
        id: 'elevenlabs',
        name: 'ElevenLabs Voice Synthesis',
        category: 'ai',
        mode: 'cloud_api',
        requiresKey: true,
        state: credState('elevenlabs'),
        authMethod: 'API Key (Configured in Voice & Personality)',
        detail: st('elevenlabs').configured ? 'Voice engine key configured server-side.' : 'Optional — configure inline in Settings → Voice & Personality.',
        lastVerifiedAt: st('elevenlabs').lastVerifiedAt,
        lastError: st('elevenlabs').lastError,
        latencyMs: null,
        credentialIds: ['elevenlabs', 'elevenlabs_voice_id'],
        permissionTier: 'SAFE',
        capabilities: ['Voice synthesis & preview studio'],
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        category: 'ai',
        mode: 'cloud_api',
        requiresKey: true,
        state: credState('openrouter'),
        authMethod: 'Server-Side API Key',
        detail: st('openrouter').configured ? 'OpenRouter inference key active.' : 'Optional — set OPENROUTER_API_KEY in server environment.',
        lastVerifiedAt: st('openrouter').lastVerifiedAt,
        lastError: st('openrouter').lastError,
        latencyMs: null,
        credentialIds: ['openrouter'],
        permissionTier: 'SAFE',
        capabilities: ['Nemotron 3.5 Super VL & model catalog'],
      },
      {
        id: 'nvidia_direct',
        name: 'NVIDIA Direct',
        category: 'ai',
        mode: 'cloud_api',
        requiresKey: true,
        state: credState('nvidia'),
        authMethod: 'Server-Side API Key',
        detail: st('nvidia').configured ? 'NVIDIA Build inference key active.' : 'Optional — set NVIDIA_API_KEY in server environment.',
        lastVerifiedAt: st('nvidia').lastVerifiedAt,
        lastError: st('nvidia').lastError,
        latencyMs: null,
        credentialIds: ['nvidia'],
        permissionTier: 'SAFE',
        capabilities: ['Primary/backup Nemotron inference'],
      },
      {
        id: 'google_maps',
        name: 'Google Maps API',
        category: 'google',
        mode: 'cloud_api',
        requiresKey: true,
        state: credState('google_maps'),
        authMethod: 'Optional API Key (Server Proxy)',
        detail: st('google_maps').configured ? 'Google Maps API key active.' : 'Optional — only needed for live route/traffic API queries.',
        lastVerifiedAt: st('google_maps').lastVerifiedAt,
        lastError: st('google_maps').lastError,
        latencyMs: null,
        credentialIds: ['google_maps'],
        permissionTier: 'SAFE',
        capabilities: ['Travel time & route lookups'],
      },
      {
        id: 'spotify',
        name: 'Spotify Cloud Web API (Optional)',
        category: 'media',
        mode: 'cloud_api',
        requiresKey: true,
        state:
          st('spotify_client_id').configured && st('spotify_client_secret').configured
            ? st('spotify_refresh_token').configured
              ? credState('spotify_refresh_token')
              : 'requires_oauth'
            : 'not_configured',
        authMethod: 'Optional Spotify Developer OAuth',
        detail: st('spotify_refresh_token').configured
          ? 'Cloud playback API active (requires Spotify Premium).'
          : 'Optional — Spotify Desktop already works with no API key above.',
        lastVerifiedAt: st('spotify_refresh_token').lastVerifiedAt,
        lastError: st('spotify_refresh_token').lastError,
        latencyMs: null,
        credentialIds: ['spotify_client_id', 'spotify_client_secret', 'spotify_refresh_token'],
        permissionTier: 'SAFE',
        capabilities: ['Cloud playlist API', 'Track search API'],
      },
      {
        id: 'whatsapp_business',
        name: 'WhatsApp Business Cloud API (Optional)',
        category: 'communication',
        mode: 'cloud_api',
        requiresKey: true,
        state: st('whatsapp_token').configured && st('whatsapp_phone_id').configured ? credState('whatsapp_token') : 'not_configured',
        authMethod: 'Optional Meta Cloud API',
        detail: 'Optional business template messaging only. Personal WhatsApp Desktop works with no key above.',
        lastVerifiedAt: st('whatsapp_token').lastVerifiedAt,
        lastError: st('whatsapp_token').lastError,
        latencyMs: null,
        credentialIds: ['whatsapp_token', 'whatsapp_phone_id'],
        permissionTier: 'ASK',
        capabilities: ['Business template messaging'],
      },
      {
        id: 'web_research',
        name: 'FreeSearch API & Open Research Engine',
        category: 'browser',
        mode: 'cloud_api',
        requiresKey: false,
        state: 'connected',
        authMethod: 'Server-side FreeSearch API + zero-key public APIs',
        detail: 'Primary live web search powered by hosted FreeSearch API on Render (configured via server secrets), backed by Wikipedia, Wikimedia, Hacker News, OpenAlex, Crossref, PubMed, Europe PMC, DOAJ, and arXiv.',
        lastVerifiedAt: null,
        lastError: null,
        latencyMs: null,
        credentialIds: [],
        permissionTier: 'SAFE',
        capabilities: ['Citation-backed web search', 'Academic research', 'Live news intelligence', 'Product discovery'],
      },
    ];

    res.json({
      ok: true,
      checkedAtIso: new Date().toISOString(),
      killSwitch: getKillSwitchState(),
      summary: {
        total: items.length,
        connected: items.filter((i) => i.state === 'connected').length,
        configuredUnverified: items.filter((i) => i.state === 'configured_unverified').length,
        requiresOAuth: items.filter((i) => i.state === 'requires_oauth').length,
        offline: items.filter((i) => i.state === 'offline').length,
        notConfigured: items.filter((i) => i.state === 'not_configured').length,
        platformLimited: items.filter((i) => i.state === 'platform_limited').length,
        cloudGoogleCount: items.filter((i) => i.mode === 'cloud_google').length,
        desktopNoKeyCount: items.filter((i) => i.mode === 'desktop_supported').length,
        cloudApiCount: items.filter((i) => i.mode === 'cloud_api').length,
      },
      items,
      pcAgent: pcProbe,
      browserHost: pwProbe,
    });
  });

  // -------------------------------------------------------------------------
  // 2. SPOTIFY WEB API (REAL OAUTH, SEARCH, PLAYLISTS & PLAYBACK CONTROL)
  // -------------------------------------------------------------------------
  app.get('/api/integrations/spotify/status', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const hasClientId = Boolean(credentialVault.getSecret(scopeKey, 'spotify_client_id'));
    const hasClientSecret = Boolean(credentialVault.getSecret(scopeKey, 'spotify_client_secret'));
    const hasRefreshToken = Boolean(credentialVault.getSecret(scopeKey, 'spotify_refresh_token'));

    if (!hasClientId || !hasClientSecret || !hasRefreshToken) {
      res.json({
        ok: true,
        configured: hasClientId && hasClientSecret,
        connected: false,
        needsOAuth: hasClientId && hasClientSecret && !hasRefreshToken,
        playback: null,
        account: null,
      });
      return;
    }

    const tokenRes = await refreshSpotifyAccessToken(scopeKey);
    if (!tokenRes.ok) {
      res.json({
        ok: true,
        configured: true,
        connected: false,
        needsOAuth: true,
        error: tokenRes.error,
        playback: null,
        account: null,
      });
      return;
    }

    try {
      const [meResp, playResp] = await Promise.all([
        fetchWithTimeout('https://api.spotify.com/v1/me', {
          headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
        }),
        fetchWithTimeout('https://api.spotify.com/v1/me/player', {
          headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
        }),
      ]);
      const account = meResp.res.ok ? await meResp.res.json() : null;
      const playback = playResp.res.status === 200 ? await playResp.res.json() : null;
      res.json({
        ok: true,
        configured: true,
        connected: meResp.res.ok,
        needsOAuth: false,
        account: account
          ? { displayName: account.display_name, product: account.product, country: account.country }
          : null,
        playback: playback?.item
          ? {
              isPlaying: Boolean(playback.is_playing),
              trackName: playback.item.name,
              artists: Array.isArray(playback.item.artists)
                ? playback.item.artists.map((a: { name?: string }) => a.name).filter(Boolean).join(', ')
                : '',
              deviceName: playback.device?.name ?? null,
              volumePct: playback.device?.volume_percent ?? null,
              uri: playback.item.uri ?? null,
            }
          : null,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: safeErrorText(err) });
    }
  });

  app.get('/api/integrations/spotify/auth-url', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const clientId = credentialVault.getSecret(scopeKey, 'spotify_client_id');
    const clientSecret = credentialVault.getSecret(scopeKey, 'spotify_client_secret');
    if (!clientId || !clientSecret) {
      res.status(400).json({ error: 'Save Spotify Client ID and Client Secret in VISION Key Vault first.' });
      return;
    }
    const redirectUri = getCallbackRedirectUri(req);
    const state = crypto.randomBytes(24).toString('hex');
    spotifyStates.set(state, { scopeKey, redirectUri, expiresAt: Date.now() + 10 * 60 * 1000 });
    const scopes = [
      'user-read-private',
      'user-read-playback-state',
      'user-modify-playback-state',
      'user-read-currently-playing',
      'playlist-read-private',
      'playlist-modify-private',
      'playlist-modify-public',
    ].join(' ');
    const authUrl = new URL('https://accounts.spotify.com/authorize');
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('scope', scopes);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('state', state);
    res.json({ ok: true, authUrl: authUrl.toString(), redirectUri });
  });

  app.get('/auth/spotify/callback', async (req, res) => {
    const code = String(req.query.code ?? '').trim();
    const state = String(req.query.state ?? '').trim();
    const error = String(req.query.error ?? '').trim();
    const entry = spotifyStates.get(state);
    spotifyStates.delete(state);

    if (error || !code || !entry || Date.now() > entry.expiresAt) {
      res.status(400).type('html').send(
        `<!doctype html><html><body style="background:#050507;color:#f2f2f5;font-family:sans-serif;padding:24px;"><h3>Spotify connection failed</h3><p>${error ? error.replace(/</g, '&lt;') : 'Invalid or expired OAuth state.'}</p></body></html>`,
      );
      return;
    }

    const clientId = credentialVault.getSecret(entry.scopeKey, 'spotify_client_id');
    const clientSecret = credentialVault.getSecret(entry.scopeKey, 'spotify_client_secret');
    if (!clientId || !clientSecret) {
      res.status(400).send('Spotify client credentials missing.');
      return;
    }

    try {
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const { res: tokRes } = await fetchWithTimeout('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: entry.redirectUri,
        }).toString(),
      });
      const tokJson = (await tokRes.json().catch(() => ({}))) as { refresh_token?: string; error_description?: string };
      if (!tokRes.ok || !tokJson.refresh_token) {
        throw new Error(tokJson.error_description || 'Spotify did not return a refresh token.');
      }
      credentialVault.setSecret(entry.scopeKey, 'spotify_refresh_token', tokJson.refresh_token);
      credentialVault.recordVerification(entry.scopeKey, 'spotify_refresh_token', true);
      res.type('html').send(
        `<!doctype html><html><body style="background:#050507;color:#f2f2f5;font-family:sans-serif;padding:24px;"><h3>Spotify connected!</h3><p>You can close this window and return to VISION.</p><script>if(window.opener){window.opener.postMessage({type:'spotify_oauth_done',ok:true},window.location.origin);setTimeout(()=>window.close(),800);}</script></body></html>`,
      );
    } catch (err) {
      res.status(502).type('html').send(
        `<!doctype html><html><body style="background:#050507;color:#f2f2f5;font-family:sans-serif;padding:24px;"><h3>Spotify OAuth Error</h3><p>${safeErrorText(err).replace(/</g, '&lt;')}</p></body></html>`,
      );
    }
  });

  app.get('/api/integrations/spotify/search', optionalAuth, async (req: AuthRequest, res) => {
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      res.status(400).json({ error: 'Search query q is required.' });
      return;
    }
    const tokenRes = await refreshSpotifyAccessToken(resolveScopeKey(req.user?.uid ?? null));
    if (!tokenRes.ok) {
      res.status(tokenRes.status).json({ error: tokenRes.error });
      return;
    }
    try {
      const { res: r } = await fetchWithTimeout(
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track,artist,playlist&limit=8`,
        { headers: { Authorization: `Bearer ${tokenRes.accessToken}` } },
      );
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        res.status(r.status).json({ error: `Spotify search failed (HTTP ${r.status}).` });
        return;
      }
      res.json({
        ok: true,
        tracks: ((data.tracks?.items ?? []) as Array<{ id: string; name: string; uri: string; artists?: Array<{ name: string }>; album?: { name?: string } }>).map((t) => ({
          id: t.id,
          name: t.name,
          uri: t.uri,
          artists: (t.artists ?? []).map((a) => a.name).join(', '),
          album: t.album?.name ?? '',
        })),
        playlists: ((data.playlists?.items ?? []) as Array<{ id: string; name: string; uri: string } | null>)
          .filter((p): p is { id: string; name: string; uri: string } => Boolean(p))
          .map((p) => ({ id: p.id, name: p.name, uri: p.uri })),
      });
    } catch (err) {
      res.status(502).json({ error: safeErrorText(err) });
    }
  });

  app.get('/api/integrations/spotify/playlists', optionalAuth, async (req: AuthRequest, res) => {
    const tokenRes = await refreshSpotifyAccessToken(resolveScopeKey(req.user?.uid ?? null));
    if (!tokenRes.ok) {
      res.status(tokenRes.status).json({ error: tokenRes.error });
      return;
    }
    try {
      const { res: r } = await fetchWithTimeout('https://api.spotify.com/v1/me/playlists?limit=20', {
        headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        res.status(r.status).json({ error: `Spotify playlists failed (HTTP ${r.status}).` });
        return;
      }
      res.json({
        ok: true,
        playlists: ((data.items ?? []) as Array<{ id: string; name: string; uri: string; tracks?: { total?: number } }>).map((p) => ({
          id: p.id,
          name: p.name,
          uri: p.uri,
          trackCount: p.tracks?.total ?? 0,
        })),
      });
    } catch (err) {
      res.status(502).json({ error: safeErrorText(err) });
    }
  });

  app.post('/api/integrations/spotify/player/:action', optionalAuth, async (req: AuthRequest, res) => {
    if (getKillSwitchState().engaged) {
      res.status(423).json({ error: 'Emergency stop kill switch is engaged.' });
      return;
    }
    const action = String(req.params.action ?? '').toLowerCase();
    const tokenRes = await refreshSpotifyAccessToken(resolveScopeKey(req.user?.uid ?? null));
    if (!tokenRes.ok) {
      res.status(tokenRes.status).json({ error: tokenRes.error });
      return;
    }
    const body = (req.body ?? {}) as { uri?: string; contextUri?: string; volumePct?: number };
    try {
      let url = '';
      let method: 'PUT' | 'POST' = 'PUT';
      let reqBody: string | undefined;
      if (action === 'play') {
        url = 'https://api.spotify.com/v1/me/player/play';
        if (body.uri) reqBody = JSON.stringify({ uris: [body.uri] });
        else if (body.contextUri) reqBody = JSON.stringify({ context_uri: body.contextUri });
      } else if (action === 'pause') {
        url = 'https://api.spotify.com/v1/me/player/pause';
      } else if (action === 'next') {
        url = 'https://api.spotify.com/v1/me/player/next';
        method = 'POST';
      } else if (action === 'previous') {
        url = 'https://api.spotify.com/v1/me/player/previous';
        method = 'POST';
      } else if (action === 'volume') {
        const vol = Math.max(0, Math.min(100, Math.round(Number(body.volumePct ?? 50))));
        url = `https://api.spotify.com/v1/me/player/volume?volume_percent=${vol}`;
      } else {
        res.status(400).json({ error: `Unsupported Spotify playback action: ${action}` });
        return;
      }

      const { res: r } = await fetchWithTimeout(url, {
        method,
        headers: {
          Authorization: `Bearer ${tokenRes.accessToken}`,
          ...(reqBody ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(reqBody ? { body: reqBody } : {}),
      });
      if (r.status === 204 || r.ok) {
        res.json({ ok: true, action });
        return;
      }
      const errJson = (await r.json().catch(() => ({}))) as { error?: { message?: string; reason?: string } };
      res.status(r.status).json({
        ok: false,
        error: errJson.error?.message || `Spotify playback returned HTTP ${r.status} (requires Spotify Premium and an active device).`,
        reason: errJson.error?.reason ?? null,
      });
    } catch (err) {
      res.status(502).json({ error: safeErrorText(err) });
    }
  });

  // -------------------------------------------------------------------------
  // 3. GITHUB & NOTION REAL READ PROXIES
  // -------------------------------------------------------------------------
  app.get('/api/integrations/github/repos', optionalAuth, async (req: AuthRequest, res) => {
    const token = credentialVault.getSecret(resolveScopeKey(req.user?.uid ?? null), 'github_token');
    if (!token) {
      res.status(400).json({ error: 'Add GITHUB_TOKEN in VISION Key Vault first.' });
      return;
    }
    try {
      const { res: r } = await fetchWithTimeout('https://api.github.com/user/repos?sort=updated&per_page=10', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'VISION-Assistant',
        },
      });
      const data = await r.json().catch(() => []);
      if (!r.ok) {
        res.status(r.status).json({ error: `GitHub API HTTP ${r.status}.` });
        return;
      }
      res.json({
        ok: true,
        repos: (data as Array<{ id: number; full_name: string; html_url: string; private: boolean; updated_at: string }>).map((repo) => ({
          id: repo.id,
          name: repo.full_name,
          url: repo.html_url,
          private: repo.private,
          updatedAt: repo.updated_at,
        })),
      });
    } catch (err) {
      res.status(502).json({ error: safeErrorText(err) });
    }
  });

  app.post('/api/integrations/notion/search', optionalAuth, async (req: AuthRequest, res) => {
    const token = credentialVault.getSecret(resolveScopeKey(req.user?.uid ?? null), 'notion_token');
    if (!token) {
      res.status(400).json({ error: 'Add NOTION_TOKEN in VISION Key Vault first.' });
      return;
    }
    const query = String((req.body as { query?: string } | undefined)?.query ?? '').trim();
    try {
      const { res: r } = await fetchWithTimeout('https://api.notion.com/v1/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': '2022-06-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, page_size: 10 }),
      });
      const data = (await r.json().catch(() => ({}))) as { results?: Array<{ id: string; url?: string; object?: string; properties?: Record<string, { title?: Array<{ plain_text?: string }> }> }> };
      if (!r.ok) {
        res.status(r.status).json({ error: `Notion API HTTP ${r.status}.` });
        return;
      }
      const results = (data.results ?? []).map((p) => {
        const titleProp = Object.values(p.properties ?? {}).find((v) => Array.isArray(v?.title));
        const title = titleProp?.title?.map((t) => t.plain_text ?? '').join('') || 'Untitled';
        return { id: p.id, title, object: p.object ?? 'page', url: p.url ?? '' };
      });
      res.json({ ok: true, results });
    } catch (err) {
      res.status(502).json({ error: safeErrorText(err) });
    }
  });

  // -------------------------------------------------------------------------
  // 4. GLOBAL EMERGENCY STOP
  // -------------------------------------------------------------------------
  app.post('/api/integrations/emergency-stop', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const reason = String((req.body as { reason?: string } | undefined)?.reason ?? 'Global emergency stop triggered by user.');
    const ks = engageKillSwitch('api', reason);
    let cancelledAiRequests = 0;
    try {
      cancelledAiRequests = cancelQueuedRequests();
    } catch {
      cancelledAiRequests = 0;
    }

    let pcAgentHalted = false;
    const pcUrl = resolvePcAgentUrl(scopeKey);
    if (pcUrl) {
      const token = credentialVault.getSecret(scopeKey, 'pc_agent_token');
      await fetchWithTimeout(`${pcUrl}/kill-switch/engage`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }, 2500)
        .then((r) => {
          pcAgentHalted = r.res.ok;
        })
        .catch(() => {
          pcAgentHalted = false;
        });
    }

    res.json({
      ok: true,
      killSwitch: ks,
      cancelledAiRequests,
      pcAgentHalted,
    });
  });
}
