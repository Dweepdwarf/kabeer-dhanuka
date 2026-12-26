/**
 * VISION — Spotify Web API Integration & Music Agent (Production Implementation).
 *
 * Security & OAuth invariants:
 * - Authorization Code Flow with Basic client auth strictly on the server.
 * - Redirect URI derived strictly from process.env.APP_URL (never req.headers.host).
 * - Cryptographically random single-use state bound to SHA-256 of an unpartitioned
 *   HttpOnly; Secure; SameSite=None cookie (oauth_state_nonce) + authenticated scopeKey.
 * - Pending state map anchored on globalThis with bounded size & 10-minute TTL.
 * - Tokens stored encrypted (AES-256-GCM) per authenticated user scope in
 *   .data/spotify-tokens.enc.json — never returned to browser or shared across users.
 * - Automatic access-token refresh + explicit invalid_grant reauth handling.
 * - Never returns HTTP 502/503/504 from /auth/callback.
 * - Never fakes playback, playlists, or track results.
 */

import crypto from 'node:crypto';
import type express from 'express';
import { optionalAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  credentialVault,
  readEncryptedJsonFile,
  resolveScopeKey,
  writeEncryptedJsonFile,
} from '../credentialStore.ts';
import { getKillSwitchState } from '../pcControl/killSwitch.ts';
import { logIntegrationActivity } from './integrationManager.ts';

export const SPOTIFY_SCOPES = [
  'user-read-private',
  'user-read-email',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-library-read',
] as const;

const SPOTIFY_TOKENS_FILE = 'spotify-tokens.enc.json';
const OAUTH_NONCE_COOKIE = 'oauth_state_nonce';
const OAUTH_CALLBACK_PATH = '/auth/callback';
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 200;
const FETCH_TIMEOUT_MS = 10_000;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

export interface SpotifyAccountInfo {
  id: string;
  displayName: string;
  email: string | null;
  product: string | null;
  country: string | null;
  uri: string | null;
  externalUrl: string | null;
}

export interface SpotifyTokenRecord {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  scope: string;
  tokenType: string;
  connectedAt: string;
  lastRefreshedAt: string;
  reauthRequired: boolean;
  lastError: string | null;
  account: SpotifyAccountInfo | null;
}

type SpotifyTokenStoreShape = {
  version: 1;
  scopes: Record<string, SpotifyTokenRecord>;
};

interface PendingOAuthState {
  scopeKey: string;
  nonceHash: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
}

const g = globalThis as typeof globalThis & {
  __visionSpotifyOAuthStates?: Map<string, PendingOAuthState>;
};
if (!g.__visionSpotifyOAuthStates) {
  g.__visionSpotifyOAuthStates = new Map<string, PendingOAuthState>();
}
const pendingStates = g.__visionSpotifyOAuthStates;

export interface SpotifyTrackSummary {
  id: string;
  name: string;
  uri: string;
  artists: string;
  album: string;
  durationMs: number;
  externalUrl: string | null;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  description: string;
  uri: string;
  trackCount: number;
  isPublic: boolean;
  externalUrl: string | null;
  ownerName: string | null;
}

export interface SpotifyDeviceSummary {
  id: string | null;
  name: string;
  type: string;
  isActive: boolean;
  isRestricted: boolean;
  volumePct: number | null;
}

export interface SpotifyStatusResponse {
  ok: true;
  configured: boolean;
  connected: boolean;
  needsOAuth: boolean;
  reauthRequired: boolean;
  scopes: string[];
  tokenExpiresAt: string | null;
  connectedAt: string | null;
  redirectUri: string | null;
  redirectUriConfigured: boolean;
  error: string | null;
  account: SpotifyAccountInfo | null;
  playback: {
    isPlaying: boolean;
    trackName: string;
    artists: string;
    album: string;
    deviceName: string | null;
    volumePct: number | null;
    uri: string | null;
    externalUrl: string | null;
  } | null;
}

export interface SpotifyApiError {
  ok: false;
  status: number;
  code: string;
  error: string;
  reauthRequired?: boolean;
}

function redactSpotifyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return msg
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [redacted]')
    .replace(/(client_secret|refresh_token|access_token|code)=[^&\s]+/gi, '$1=[redacted]')
    .slice(0, 240);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeCompareHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function prunePendingStates(): void {
  const now = Date.now();
  for (const [key, val] of pendingStates.entries()) {
    if (now > val.expiresAt) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
}

function loadTokenStore(): SpotifyTokenStoreShape {
  const parsed = readEncryptedJsonFile<SpotifyTokenStoreShape>(SPOTIFY_TOKENS_FILE);
  if (parsed && parsed.version === 1 && parsed.scopes && typeof parsed.scopes === 'object') {
    return parsed;
  }
  return { version: 1, scopes: {} };
}

function saveTokenStore(store: SpotifyTokenStoreShape): void {
  writeEncryptedJsonFile(SPOTIFY_TOKENS_FILE, store);
}

export function getSpotifyTokenRecord(scopeKey: string): SpotifyTokenRecord | null {
  const store = loadTokenStore();
  return store.scopes[scopeKey] ?? null;
}

export function saveSpotifyTokenRecord(scopeKey: string, record: SpotifyTokenRecord): void {
  const store = loadTokenStore();
  store.scopes[scopeKey] = record;
  saveTokenStore(store);
}

export function clearSpotifyTokenRecord(scopeKey: string): boolean {
  const store = loadTokenStore();
  const existed = Boolean(store.scopes[scopeKey]);
  if (existed) {
    delete store.scopes[scopeKey];
    saveTokenStore(store);
  }
  // Remove any legacy single-token vault entry for this scope
  const removedLegacy = credentialVault.removeSecret(scopeKey, 'spotify_refresh_token');
  return existed || removedLegacy;
}

export function getSpotifyClientCredentials(scopeKey: string): {
  clientId: string | null;
  clientSecret: string | null;
} {
  return {
    clientId: credentialVault.getSecret(scopeKey, 'spotify_client_id'),
    clientSecret: credentialVault.getSecret(scopeKey, 'spotify_client_secret'),
  };
}

/**
 * Strictly derives the OAuth redirect URI from process.env.APP_URL.
 * Never trusts req.headers.host or x-forwarded-host.
 */
export function resolveSpotifyRedirectUri(): { ok: true; redirectUri: string; origin: string } | { ok: false; error: string } {
  const raw = (process.env['APP_URL'] ?? '').trim().replace(/\/+$/, '');
  if (!raw || raw.startsWith('MY_')) {
    return {
      ok: false,
      error: 'APP_URL is not configured on the server. Set APP_URL in server environment variables before connecting Spotify.',
    };
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'APP_URL must use https:// or http://.' };
    }
    return {
      ok: true,
      redirectUri: `${parsed.origin}${OAUTH_CALLBACK_PATH}`,
      origin: parsed.origin,
    };
  } catch {
    return { ok: false, error: 'APP_URL is not a valid URL.' };
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Testable helper that creates an OAuth authorization URL + CSRF state + cookie nonce.
 */
export function createSpotifyAuthorizationSession(
  scopeKey: string,
  overrideRedirectUri?: string,
):
  | { ok: true; authUrl: string; state: string; nonce: string; redirectUri: string; expiresAt: number }
  | { ok: false; status: number; error: string } {
  const { clientId, clientSecret } = getSpotifyClientCredentials(scopeKey);
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 400,
      error: 'Configure SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Settings → Secrets or server environment variables first.',
    };
  }
  const uriRes = overrideRedirectUri
    ? { ok: true as const, redirectUri: overrideRedirectUri, origin: new URL(overrideRedirectUri).origin }
    : resolveSpotifyRedirectUri();
  if (!uriRes.ok) {
    return { ok: false, status: 400, error: uriRes.error };
  }

  prunePendingStates();
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + STATE_TTL_MS;

  pendingStates.set(state, {
    scopeKey,
    nonceHash: sha256Hex(nonce),
    redirectUri: uriRes.redirectUri,
    createdAt: now,
    expiresAt,
  });

  const authUrl = new URL('https://accounts.spotify.com/authorize');
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('scope', SPOTIFY_SCOPES.join(' '));
  authUrl.searchParams.set('redirect_uri', uriRes.redirectUri);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('show_dialog', 'true');

  return { ok: true, authUrl: authUrl.toString(), state, nonce, redirectUri: uriRes.redirectUri, expiresAt };
}

/**
 * Validates and atomically consumes a single-use OAuth state bound to the nonce cookie.
 */
export function consumeSpotifyOAuthState(
  state: string,
  cookieNonce: string | undefined,
):
  | { ok: true; entry: PendingOAuthState }
  | { ok: false; error: string } {
  const cleanState = (state ?? '').trim();
  if (!cleanState) {
    return { ok: false, error: 'Missing OAuth state parameter.' };
  }
  const entry = pendingStates.get(cleanState);
  // Single-use: always delete immediately before any async work or early return.
  pendingStates.delete(cleanState);

  if (!entry) {
    return { ok: false, error: 'Invalid or already-used OAuth state.' };
  }
  if (Date.now() > entry.expiresAt) {
    return { ok: false, error: 'OAuth session expired. Please try connecting Spotify again.' };
  }
  if (!cookieNonce || !safeCompareHex(sha256Hex(cookieNonce), entry.nonceHash)) {
    return { ok: false, error: 'OAuth browser session verification failed. Please retry in the same browser tab.' };
  }
  return { ok: true, entry };
}

export function renderOAuthCallbackHtml(ok: boolean, message: string, targetOrigin?: string): string {
  const safeMsg = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const payload = JSON.stringify(
    ok
      ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'spotify', message }
      : { type: 'OAUTH_AUTH_ERROR', provider: 'spotify', error: message },
  );
  const originLiteral = targetOrigin ? JSON.stringify(targetOrigin) : 'window.location.origin';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Spotify Authorization</title>
</head>
<body style="background:#050507;color:#F4F3F8;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
  <div style="max-width:420px;border:1px solid rgba(255,255,255,0.1);background:#0C0B12;border-radius:16px;padding:24px;text-align:center;">
    <h2 style="margin:0 0 8px;font-size:18px;color:${ok ? '#6ee7b7' : '#fca5a5'};">${ok ? 'Spotify Connected' : 'Spotify Connection Failed'}</h2>
    <p style="margin:0;font-size:13px;color:#A1A1AA;line-height:1.5;">${safeMsg}</p>
    <p style="margin:14px 0 0;font-size:12px;color:#71717A;">${ok ? 'This window will close automatically.' : 'You can close this window and retry in Settings.'}</p>
  </div>
  <script>
    (function () {
      try {
        if (window.opener) {
          window.opener.postMessage(${payload}, ${originLiteral});
        }
      } catch (_e) {}
      ${ok ? 'setTimeout(function () { window.close(); }, 600);' : ''}
    })();
  </script>
</body>
</html>`;
}

async function fetchSpotifyProfile(accessToken: string): Promise<SpotifyAccountInfo | null> {
  try {
    const r = await fetchWithTimeout('https://api.spotify.com/v1/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!r.ok) return null;
    const me = (await r.json().catch(() => null)) as {
      id?: string;
      display_name?: string;
      email?: string;
      product?: string;
      country?: string;
      uri?: string;
      external_urls?: { spotify?: string };
    } | null;
    if (!me?.id) return null;
    return {
      id: me.id,
      displayName: me.display_name || me.id,
      email: me.email ?? null,
      product: me.product ?? null,
      country: me.country ?? null,
      uri: me.uri ?? null,
      externalUrl: me.external_urls?.spotify ?? null,
    };
  } catch {
    return null;
  }
}

export async function exchangeSpotifyAuthCode(
  scopeKey: string,
  code: string,
  redirectUri: string,
): Promise<{ ok: true; record: SpotifyTokenRecord } | SpotifyApiError> {
  const { clientId, clientSecret } = getSpotifyClientCredentials(scopeKey);
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 400,
      code: 'SPOTIFY_CREDENTIALS_MISSING',
      error: 'Spotify Client ID or Client Secret is missing on the server.',
    };
  }

  try {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const tokRes = await fetchWithTimeout('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }).toString(),
    });
    const tokJson = (await tokRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      token_type?: string;
      error?: string;
      error_description?: string;
    };
    if (!tokRes.ok || !tokJson.access_token || !tokJson.refresh_token) {
      return {
        ok: false,
        status: 400,
        code: tokJson.error || 'TOKEN_EXCHANGE_FAILED',
        error: redactSpotifyError(
          tokJson.error_description || tokJson.error || `Spotify token exchange failed (HTTP ${tokRes.status}).`,
        ),
      };
    }

    const now = Date.now();
    const profile = await fetchSpotifyProfile(tokJson.access_token);
    const record: SpotifyTokenRecord = {
      accessToken: tokJson.access_token,
      refreshToken: tokJson.refresh_token,
      expiresAtMs: now + Math.max(60, Number(tokJson.expires_in ?? 3600)) * 1000,
      scope: tokJson.scope || SPOTIFY_SCOPES.join(' '),
      tokenType: tokJson.token_type || 'Bearer',
      connectedAt: new Date(now).toISOString(),
      lastRefreshedAt: new Date(now).toISOString(),
      reauthRequired: false,
      lastError: null,
      account: profile,
    };
    saveSpotifyTokenRecord(scopeKey, record);
    logIntegrationActivity(scopeKey, {
      service: 'spotify',
      action: 'oauth_connected',
      status: 'ok',
      summary: `Connected Spotify account${profile ? ` (${profile.displayName})` : ''}.`,
    });
    return { ok: true, record };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      code: 'TOKEN_EXCHANGE_ERROR',
      error: redactSpotifyError(err),
    };
  }
}

export async function getValidSpotifyAccessToken(
  scopeKey: string,
  options?: { forceRefresh?: boolean; fetchImpl?: typeof fetch },
): Promise<{ ok: true; accessToken: string; record: SpotifyTokenRecord } | SpotifyApiError> {
  const { clientId, clientSecret } = getSpotifyClientCredentials(scopeKey);
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 400,
      code: 'SPOTIFY_NOT_CONFIGURED',
      error: 'Spotify Client ID and Client Secret are not configured.',
    };
  }

  let record = getSpotifyTokenRecord(scopeKey);
  if (!record) {
    // Support local_workspace legacy vault refresh token migration seamlessly without leaking across users
    const legacyRefresh = credentialVault.getVaultOnlySecret(scopeKey, 'spotify_refresh_token');
    if (legacyRefresh) {
      record = {
        accessToken: '',
        refreshToken: legacyRefresh,
        expiresAtMs: 0,
        scope: SPOTIFY_SCOPES.join(' '),
        tokenType: 'Bearer',
        connectedAt: new Date().toISOString(),
        lastRefreshedAt: new Date(0).toISOString(),
        reauthRequired: false,
        lastError: null,
        account: null,
      };
    } else {
      return {
        ok: false,
        status: 401,
        code: 'SPOTIFY_NOT_CONNECTED',
        error: 'Spotify is not connected yet. Connect your account in Settings → Integrations → Spotify.',
        reauthRequired: true,
      };
    }
  }

  if (record.reauthRequired || !record.refreshToken) {
    return {
      ok: false,
      status: 401,
      code: 'SPOTIFY_REAUTH_REQUIRED',
      error: record.lastError || 'Spotify authorization expired. Please reconnect your Spotify account.',
      reauthRequired: true,
    };
  }

  const now = Date.now();
  if (!options?.forceRefresh && record.accessToken && now < record.expiresAtMs - TOKEN_REFRESH_BUFFER_MS) {
    return { ok: true, accessToken: record.accessToken, record };
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const doFetch = options?.fetchImpl ?? fetchWithTimeout;
  try {
    const res = await doFetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: record.refreshToken,
      }).toString(),
    });
    const json = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !json.access_token) {
      const errCode = (json.error || '').toLowerCase();
      const isInvalidGrant = errCode === 'invalid_grant' || res.status === 400 || res.status === 401;
      const errMsg = redactSpotifyError(
        json.error_description || json.error || `Spotify token refresh failed (HTTP ${res.status}).`,
      );
      if (isInvalidGrant && errCode === 'invalid_grant') {
        record.accessToken = '';
        record.refreshToken = '';
        record.reauthRequired = true;
        record.lastError = 'Spotify authorization was revoked (invalid_grant). Please reconnect Spotify.';
        saveSpotifyTokenRecord(scopeKey, record);
        logIntegrationActivity(scopeKey, {
          service: 'spotify',
          action: 'token_revoked',
          status: 'error',
          summary: 'Spotify refresh token rejected (invalid_grant); reauthorization required.',
        });
      } else {
        record.lastError = errMsg;
        saveSpotifyTokenRecord(scopeKey, record);
      }
      return {
        ok: false,
        status: isInvalidGrant ? 401 : 502,
        code: isInvalidGrant ? 'SPOTIFY_REAUTH_REQUIRED' : 'SPOTIFY_REFRESH_FAILED',
        error: record.lastError || errMsg,
        reauthRequired: errCode === 'invalid_grant',
      };
    }

    const updated: SpotifyTokenRecord = {
      ...record,
      accessToken: json.access_token,
      refreshToken: json.refresh_token || record.refreshToken,
      expiresAtMs: Date.now() + Math.max(60, Number(json.expires_in ?? 3600)) * 1000,
      scope: json.scope || record.scope,
      lastRefreshedAt: new Date().toISOString(),
      reauthRequired: false,
      lastError: null,
    };
    saveSpotifyTokenRecord(scopeKey, updated);
    return { ok: true, accessToken: updated.accessToken, record: updated };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'SPOTIFY_REFRESH_NETWORK_ERROR',
      error: redactSpotifyError(err),
    };
  }
}

async function spotifyFetch(
  scopeKey: string,
  pathWithQuery: string,
  init: RequestInit = {},
): Promise<{ ok: true; res: Response } | SpotifyApiError> {
  const tokenRes = await getValidSpotifyAccessToken(scopeKey);
  if (!tokenRes.ok) return tokenRes;

  const url = pathWithQuery.startsWith('http')
    ? pathWithQuery
    : `https://api.spotify.com/v1${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`;

  const doRequest = (accessToken: string) =>
    fetchWithTimeout(url, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${accessToken}`,
      },
    });

  try {
    let res = await doRequest(tokenRes.accessToken);
    if (res.status === 401) {
      // Retry once after forced refresh
      const refreshed = await getValidSpotifyAccessToken(scopeKey, { forceRefresh: true });
      if (!refreshed.ok) return refreshed;
      res = await doRequest(refreshed.accessToken);
    }
    return { ok: true, res };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'SPOTIFY_NETWORK_ERROR',
      error: redactSpotifyError(err),
    };
  }
}

export async function getSpotifyStatus(scopeKey: string): Promise<SpotifyStatusResponse> {
  const { clientId, clientSecret } = getSpotifyClientCredentials(scopeKey);
  const configured = Boolean(clientId && clientSecret);
  const uriInfo = resolveSpotifyRedirectUri();
  const base: SpotifyStatusResponse = {
    ok: true,
    configured,
    connected: false,
    needsOAuth: configured,
    reauthRequired: false,
    scopes: [],
    tokenExpiresAt: null,
    connectedAt: null,
    redirectUri: uriInfo.ok ? uriInfo.redirectUri : null,
    redirectUriConfigured: uriInfo.ok,
    error: null,
    account: null,
    playback: null,
  };

  if (!configured) {
    return { ...base, needsOAuth: false };
  }

  const tokenRes = await getValidSpotifyAccessToken(scopeKey);
  if (!tokenRes.ok) {
    const rec = getSpotifyTokenRecord(scopeKey);
    return {
      ...base,
      needsOAuth: true,
      reauthRequired: Boolean(tokenRes.reauthRequired || rec?.reauthRequired),
      error: tokenRes.code === 'SPOTIFY_NOT_CONNECTED' ? null : tokenRes.error,
      account: rec?.account ?? null,
    };
  }

  const [meResp, playResp] = await Promise.all([
    spotifyFetch(scopeKey, '/me'),
    spotifyFetch(scopeKey, '/me/player'),
  ]);

  let account = tokenRes.record.account;
  if (meResp.ok && meResp.res.ok) {
    const me = (await meResp.res.json().catch(() => null)) as {
      id?: string;
      display_name?: string;
      email?: string;
      product?: string;
      country?: string;
      uri?: string;
      external_urls?: { spotify?: string };
    } | null;
    if (me?.id) {
      account = {
        id: me.id,
        displayName: me.display_name || me.id,
        email: me.email ?? null,
        product: me.product ?? null,
        country: me.country ?? null,
        uri: me.uri ?? null,
        externalUrl: me.external_urls?.spotify ?? null,
      };
      saveSpotifyTokenRecord(scopeKey, { ...tokenRes.record, account });
    }
  }

  let playback: SpotifyStatusResponse['playback'] = null;
  if (playResp.ok && playResp.res.status === 200) {
    const pb = (await playResp.res.json().catch(() => null)) as {
      is_playing?: boolean;
      device?: { name?: string; volume_percent?: number };
      item?: {
        name?: string;
        uri?: string;
        artists?: Array<{ name?: string }>;
        album?: { name?: string };
        external_urls?: { spotify?: string };
      };
    } | null;
    if (pb?.item?.name) {
      playback = {
        isPlaying: Boolean(pb.is_playing),
        trackName: pb.item.name,
        artists: (pb.item.artists ?? []).map((a) => a.name).filter(Boolean).join(', '),
        album: pb.item.album?.name ?? '',
        deviceName: pb.device?.name ?? null,
        volumePct: typeof pb.device?.volume_percent === 'number' ? pb.device.volume_percent : null,
        uri: pb.item.uri ?? null,
        externalUrl: pb.item.external_urls?.spotify ?? null,
      };
    }
  }

  return {
    ...base,
    connected: Boolean(meResp.ok && meResp.res.ok),
    needsOAuth: !(meResp.ok && meResp.res.ok),
    reauthRequired: false,
    scopes: tokenRes.record.scope.split(/\s+/).filter(Boolean),
    tokenExpiresAt: new Date(tokenRes.record.expiresAtMs).toISOString(),
    connectedAt: tokenRes.record.connectedAt,
    account,
    playback,
    error: meResp.ok && meResp.res.ok ? null : 'Could not verify Spotify profile right now.',
  };
}

function mapTrack(t: {
  id?: string;
  name?: string;
  uri?: string;
  duration_ms?: number;
  artists?: Array<{ name?: string }>;
  album?: { name?: string };
  external_urls?: { spotify?: string };
}): SpotifyTrackSummary {
  return {
    id: t.id || '',
    name: t.name || 'Unknown Track',
    uri: t.uri || '',
    artists: (t.artists ?? []).map((a) => a.name).filter(Boolean).join(', '),
    album: t.album?.name ?? '',
    durationMs: Number(t.duration_ms ?? 0),
    externalUrl: t.external_urls?.spotify ?? null,
  };
}

function mapPlaylist(p: {
  id?: string;
  name?: string;
  description?: string;
  uri?: string;
  public?: boolean;
  tracks?: { total?: number };
  external_urls?: { spotify?: string };
  owner?: { display_name?: string };
}): SpotifyPlaylistSummary {
  return {
    id: p.id || '',
    name: p.name || 'Untitled Playlist',
    description: p.description ?? '',
    uri: p.uri || '',
    trackCount: Number(p.tracks?.total ?? 0),
    isPublic: Boolean(p.public),
    externalUrl: p.external_urls?.spotify ?? null,
    ownerName: p.owner?.display_name ?? null,
  };
}

export async function searchSpotify(
  scopeKey: string,
  query: string,
  types = 'track,artist,album,playlist',
  limit = 10,
): Promise<
  | {
      ok: true;
      tracks: SpotifyTrackSummary[];
      artists: Array<{ id: string; name: string; genres: string[]; externalUrl: string | null }>;
      albums: Array<{ id: string; name: string; artists: string; externalUrl: string | null }>;
      playlists: SpotifyPlaylistSummary[];
    }
  | SpotifyApiError
> {
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  const call = await spotifyFetch(
    scopeKey,
    `/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(types)}&limit=${safeLimit}`,
  );
  if (!call.ok) return call;
  const data = (await call.res.json().catch(() => ({}))) as {
    tracks?: { items?: Array<Record<string, unknown> | null> };
    artists?: { items?: Array<{ id?: string; name?: string; genres?: string[]; external_urls?: { spotify?: string } } | null> };
    albums?: { items?: Array<{ id?: string; name?: string; artists?: Array<{ name?: string }>; external_urls?: { spotify?: string } } | null> };
    playlists?: { items?: Array<Record<string, unknown> | null> };
    error?: { message?: string };
  };
  if (!call.res.ok) {
    return {
      ok: false,
      status: call.res.status,
      code: 'SPOTIFY_SEARCH_FAILED',
      error: redactSpotifyError(data.error?.message || `Spotify search failed (HTTP ${call.res.status}).`),
    };
  }
  return {
    ok: true,
    tracks: (data.tracks?.items ?? []).filter(Boolean).map((t) => mapTrack(t as Parameters<typeof mapTrack>[0])),
    artists: (data.artists?.items ?? [])
      .filter((a): a is NonNullable<typeof a> => Boolean(a?.id))
      .map((a) => ({
        id: a.id || '',
        name: a.name || '',
        genres: Array.isArray(a.genres) ? a.genres.slice(0, 5) : [],
        externalUrl: a.external_urls?.spotify ?? null,
      })),
    albums: (data.albums?.items ?? [])
      .filter((a): a is NonNullable<typeof a> => Boolean(a?.id))
      .map((a) => ({
        id: a.id || '',
        name: a.name || '',
        artists: (a.artists ?? []).map((x) => x.name).filter(Boolean).join(', '),
        externalUrl: a.external_urls?.spotify ?? null,
      })),
    playlists: (data.playlists?.items ?? [])
      .filter(Boolean)
      .map((p) => mapPlaylist(p as Parameters<typeof mapPlaylist>[0])),
  };
}

export async function getSpotifyTrack(
  scopeKey: string,
  trackId: string,
): Promise<{ ok: true; track: SpotifyTrackSummary } | SpotifyApiError> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(trackId)) {
    return { ok: false, status: 400, code: 'INVALID_TRACK_ID', error: 'Invalid Spotify track ID.' };
  }
  const call = await spotifyFetch(scopeKey, `/tracks/${encodeURIComponent(trackId)}`);
  if (!call.ok) return call;
  const data = (await call.res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
  if (!call.res.ok) {
    return { ok: false, status: call.res.status, code: 'SPOTIFY_TRACK_ERROR', error: data.error?.message || `HTTP ${call.res.status}` };
  }
  return { ok: true, track: mapTrack(data as Parameters<typeof mapTrack>[0]) };
}

export async function getUserSpotifyPlaylists(
  scopeKey: string,
  limit = 30,
): Promise<{ ok: true; playlists: SpotifyPlaylistSummary[] } | SpotifyApiError> {
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  const call = await spotifyFetch(scopeKey, `/me/playlists?limit=${safeLimit}`);
  if (!call.ok) return call;
  const data = (await call.res.json().catch(() => ({}))) as {
    items?: Array<Record<string, unknown> | null>;
    error?: { message?: string };
  };
  if (!call.res.ok) {
    return {
      ok: false,
      status: call.res.status,
      code: 'SPOTIFY_PLAYLISTS_FAILED',
      error: data.error?.message || `Could not read playlists (HTTP ${call.res.status}).`,
    };
  }
  return {
    ok: true,
    playlists: (data.items ?? []).filter(Boolean).map((p) => mapPlaylist(p as Parameters<typeof mapPlaylist>[0])),
  };
}

export async function createSpotifyPlaylist(
  scopeKey: string,
  input: { name: string; description?: string; isPublic?: boolean },
): Promise<{ ok: true; playlist: SpotifyPlaylistSummary } | SpotifyApiError> {
  const name = input.name.trim().slice(0, 100);
  if (!name) {
    return { ok: false, status: 400, code: 'INVALID_PLAYLIST_NAME', error: 'Playlist name is required.' };
  }
  const payload = JSON.stringify({
    name,
    description: (input.description ?? '').trim().slice(0, 300),
    public: Boolean(input.isPublic),
  });

  // Try /me/playlists first (current Spotify API), fall back to /users/{id}/playlists if needed
  let call = await spotifyFetch(scopeKey, '/me/playlists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  });
  if (!call.ok) return call;

  if (call.res.status === 404 || call.res.status === 405) {
    const rec = getSpotifyTokenRecord(scopeKey);
    let userId = rec?.account?.id ?? null;
    if (!userId) {
      const meCall = await spotifyFetch(scopeKey, '/me');
      if (meCall.ok && meCall.res.ok) {
        const me = (await meCall.res.json().catch(() => ({}))) as { id?: string };
        userId = me.id ?? null;
      }
    }
    if (userId) {
      call = await spotifyFetch(scopeKey, `/users/${encodeURIComponent(userId)}/playlists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      if (!call.ok) return call;
    }
  }

  const data = (await call.res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
  if (!call.res.ok) {
    return {
      ok: false,
      status: call.res.status,
      code: 'SPOTIFY_CREATE_PLAYLIST_FAILED',
      error: data.error?.message || `Could not create playlist (HTTP ${call.res.status}).`,
    };
  }
  const playlist = mapPlaylist(data as Parameters<typeof mapPlaylist>[0]);
  logIntegrationActivity(scopeKey, {
    service: 'spotify',
    action: 'create_playlist',
    status: 'ok',
    summary: `Created playlist "${playlist.name}" (${playlist.id}).`,
  });
  return { ok: true, playlist };
}

export async function updateSpotifyPlaylistDetails(
  scopeKey: string,
  playlistId: string,
  input: { name?: string; description?: string; isPublic?: boolean },
): Promise<{ ok: true; playlistId: string } | SpotifyApiError> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(playlistId)) {
    return { ok: false, status: 400, code: 'INVALID_PLAYLIST_ID', error: 'Invalid playlist ID.' };
  }
  const body: Record<string, unknown> = {};
  if (typeof input.name === 'string' && input.name.trim()) body.name = input.name.trim().slice(0, 100);
  if (typeof input.description === 'string') body.description = input.description.trim().slice(0, 300);
  if (typeof input.isPublic === 'boolean') body.public = input.isPublic;
  if (Object.keys(body).length === 0) {
    return { ok: false, status: 400, code: 'EMPTY_UPDATE', error: 'Provide at least one field to update.' };
  }
  const call = await spotifyFetch(scopeKey, `/playlists/${encodeURIComponent(playlistId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!call.ok) return call;
  if (!call.res.ok) {
    const err = (await call.res.json().catch(() => ({}))) as { error?: { message?: string } };
    return { ok: false, status: call.res.status, code: 'SPOTIFY_UPDATE_PLAYLIST_FAILED', error: err.error?.message || `HTTP ${call.res.status}` };
  }
  return { ok: true, playlistId };
}

export async function addTracksToSpotifyPlaylist(
  scopeKey: string,
  playlistId: string,
  uris: string[],
): Promise<{ ok: true; addedCount: number; snapshotId: string | null } | SpotifyApiError> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(playlistId)) {
    return { ok: false, status: 400, code: 'INVALID_PLAYLIST_ID', error: 'Invalid playlist ID.' };
  }
  // Deduplicate and validate Spotify track URIs strictly
  const validUris = Array.from(
    new Set(uris.map((u) => u.trim()).filter((u) => /^spotify:track:[A-Za-z0-9]{10,40}$/.test(u))),
  );
  if (validUris.length === 0) {
    return { ok: false, status: 400, code: 'NO_VALID_TRACK_URIS', error: 'Provide at least one valid Spotify track URI.' };
  }

  let addedCount = 0;
  let lastSnapshot: string | null = null;
  for (let i = 0; i < validUris.length; i += 100) {
    const chunk = validUris.slice(i, i + 100);
    const call = await spotifyFetch(scopeKey, `/playlists/${encodeURIComponent(playlistId)}/tracks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uris: chunk }),
    });
    if (!call.ok) return call;
    const data = (await call.res.json().catch(() => ({}))) as { snapshot_id?: string; error?: { message?: string } };
    if (!call.res.ok) {
      return {
        ok: false,
        status: call.res.status,
        code: 'SPOTIFY_ADD_TRACKS_FAILED',
        error: data.error?.message || `Could not add tracks (HTTP ${call.res.status}).`,
      };
    }
    addedCount += chunk.length;
    lastSnapshot = data.snapshot_id ?? lastSnapshot;
  }

  logIntegrationActivity(scopeKey, {
    service: 'spotify',
    action: 'add_playlist_tracks',
    status: 'ok',
    summary: `Added ${addedCount} track(s) to playlist ${playlistId}.`,
  });
  return { ok: true, addedCount, snapshotId: lastSnapshot };
}

export async function removeTracksFromSpotifyPlaylist(
  scopeKey: string,
  playlistId: string,
  uris: string[],
): Promise<{ ok: true; removedCount: number; snapshotId: string | null } | SpotifyApiError> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(playlistId)) {
    return { ok: false, status: 400, code: 'INVALID_PLAYLIST_ID', error: 'Invalid playlist ID.' };
  }
  const validUris = Array.from(
    new Set(uris.map((u) => u.trim()).filter((u) => /^spotify:track:[A-Za-z0-9]{10,40}$/.test(u))),
  );
  if (validUris.length === 0) {
    return { ok: false, status: 400, code: 'NO_VALID_TRACK_URIS', error: 'Provide at least one valid Spotify track URI.' };
  }
  const call = await spotifyFetch(scopeKey, `/playlists/${encodeURIComponent(playlistId)}/tracks`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tracks: validUris.map((uri) => ({ uri })) }),
  });
  if (!call.ok) return call;
  const data = (await call.res.json().catch(() => ({}))) as { snapshot_id?: string; error?: { message?: string } };
  if (!call.res.ok) {
    return {
      ok: false,
      status: call.res.status,
      code: 'SPOTIFY_REMOVE_TRACKS_FAILED',
      error: data.error?.message || `Could not remove tracks (HTTP ${call.res.status}).`,
    };
  }
  return { ok: true, removedCount: validUris.length, snapshotId: data.snapshot_id ?? null };
}

export async function getSpotifyDevices(
  scopeKey: string,
): Promise<{ ok: true; devices: SpotifyDeviceSummary[] } | SpotifyApiError> {
  const call = await spotifyFetch(scopeKey, '/me/player/devices');
  if (!call.ok) return call;
  const data = (await call.res.json().catch(() => ({}))) as {
    devices?: Array<{
      id?: string | null;
      name?: string;
      type?: string;
      is_active?: boolean;
      is_restricted?: boolean;
      volume_percent?: number | null;
    }>;
    error?: { message?: string };
  };
  if (!call.res.ok) {
    return {
      ok: false,
      status: call.res.status,
      code: 'SPOTIFY_DEVICES_FAILED',
      error: data.error?.message || `Could not read Spotify devices (HTTP ${call.res.status}).`,
    };
  }
  return {
    ok: true,
    devices: (data.devices ?? []).map((d) => ({
      id: d.id ?? null,
      name: d.name || 'Unknown Device',
      type: d.type || 'Unknown',
      isActive: Boolean(d.is_active),
      isRestricted: Boolean(d.is_restricted),
      volumePct: typeof d.volume_percent === 'number' ? d.volume_percent : null,
    })),
  };
}

export async function controlSpotifyPlayback(
  scopeKey: string,
  input: {
    action: 'play' | 'pause' | 'resume' | 'next' | 'previous' | 'volume';
    uri?: string;
    contextUri?: string;
    deviceId?: string;
    volumePct?: number;
  },
): Promise<{ ok: true; action: string; deviceName?: string | null } | SpotifyApiError> {
  if (getKillSwitchState().engaged) {
    return {
      ok: false,
      status: 423,
      code: 'KILL_SWITCH_ENGAGED',
      error: 'Emergency stop kill switch is engaged. Reset it to control playback.',
    };
  }

  let endpoint = '';
  let method: 'PUT' | 'POST' = 'PUT';
  let body: string | undefined;
  const deviceParam = input.deviceId ? `device_id=${encodeURIComponent(input.deviceId)}` : '';

  switch (input.action) {
    case 'play':
    case 'resume':
      endpoint = `/me/player/play${deviceParam ? `?${deviceParam}` : ''}`;
      if (input.uri) body = JSON.stringify({ uris: [input.uri] });
      else if (input.contextUri) body = JSON.stringify({ context_uri: input.contextUri });
      break;
    case 'pause':
      endpoint = `/me/player/pause${deviceParam ? `?${deviceParam}` : ''}`;
      break;
    case 'next':
      endpoint = `/me/player/next${deviceParam ? `?${deviceParam}` : ''}`;
      method = 'POST';
      break;
    case 'previous':
      endpoint = `/me/player/previous${deviceParam ? `?${deviceParam}` : ''}`;
      method = 'POST';
      break;
    case 'volume': {
      const vol = Math.max(0, Math.min(100, Math.round(Number(input.volumePct ?? 50))));
      endpoint = `/me/player/volume?volume_percent=${vol}${deviceParam ? `&${deviceParam}` : ''}`;
      break;
    }
    default:
      return { ok: false, status: 400, code: 'UNSUPPORTED_ACTION', error: `Unsupported playback action: ${String(input.action)}` };
  }

  const call = await spotifyFetch(scopeKey, endpoint, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body,
  });
  if (!call.ok) return call;

  if (call.res.status === 204 || call.res.ok) {
    logIntegrationActivity(scopeKey, {
      service: 'spotify',
      action: `playback_${input.action}`,
      status: 'ok',
      summary: `Spotify playback ${input.action} accepted by Spotify.`,
    });
    return { ok: true, action: input.action };
  }

  const errJson = (await call.res.json().catch(() => ({}))) as { error?: { message?: string; reason?: string } };
  const reason = errJson.error?.reason || '';
  const friendly =
    reason === 'NO_ACTIVE_DEVICE'
      ? 'No active Spotify device found. Open Spotify on your computer or phone first, then try again.'
      : reason === 'PREMIUM_REQUIRED'
        ? 'Spotify playback control requires a Spotify Premium account.'
        : errJson.error?.message || `Spotify playback returned HTTP ${call.res.status}.`;
  return {
    ok: false,
    status: call.res.status,
    code: reason || 'SPOTIFY_PLAYBACK_FAILED',
    error: friendly,
  };
}

/**
 * Curates unique real tracks from Spotify Search API matching a theme/mood/count,
 * creates a real playlist, adds the tracks, and verifies the resulting track count.
 */
export async function buildSmartSpotifyPlaylist(
  scopeKey: string,
  options: {
    name: string;
    queries: string[];
    description?: string;
    targetCount?: number;
    isPublic?: boolean;
  },
): Promise<
  | {
      ok: true;
      playlist: SpotifyPlaylistSummary;
      tracks: SpotifyTrackSummary[];
      verifiedTrackCount: number;
      warning: string | null;
    }
  | SpotifyApiError
> {
  const target = Math.max(5, Math.min(50, Math.round(options.targetCount ?? 20)));
  const seen = new Set<string>();
  const collected: SpotifyTrackSummary[] = [];

  for (const q of options.queries.slice(0, 4)) {
    if (collected.length >= target) break;
    const sr = await searchSpotify(scopeKey, q, 'track', Math.min(30, target));
    if (!sr.ok) {
      if (collected.length === 0) return sr;
      break;
    }
    for (const track of sr.tracks) {
      if (!track.uri || seen.has(track.uri)) continue;
      seen.add(track.uri);
      collected.push(track);
      if (collected.length >= target) break;
    }
  }

  if (collected.length === 0) {
    return {
      ok: false,
      status: 404,
      code: 'NO_TRACKS_FOUND',
      error: `No Spotify tracks matched "${options.queries.join(', ')}".`,
    };
  }

  const created = await createSpotifyPlaylist(scopeKey, {
    name: options.name,
    description: options.description || `Curated by VISION (${collected.length} tracks).`,
    isPublic: Boolean(options.isPublic),
  });
  if (!created.ok) return created;

  const added = await addTracksToSpotifyPlaylist(
    scopeKey,
    created.playlist.id,
    collected.map((t) => t.uri),
  );
  if (!added.ok) return added;

  // Verify playlist exists and reflects tracks via a real follow-up read
  let verifiedTrackCount = added.addedCount;
  const verifyCall = await spotifyFetch(scopeKey, `/playlists/${encodeURIComponent(created.playlist.id)}?fields=id,name,tracks(total),external_urls`);
  if (verifyCall.ok && verifyCall.res.ok) {
    const vJson = (await verifyCall.res.json().catch(() => ({}))) as { tracks?: { total?: number } };
    if (typeof vJson.tracks?.total === 'number') {
      verifiedTrackCount = vJson.tracks.total;
    }
  }

  return {
    ok: true,
    playlist: { ...created.playlist, trackCount: verifiedTrackCount },
    tracks: collected,
    verifiedTrackCount,
    warning:
      collected.length < target
        ? `Requested ${target} tracks, found ${collected.length} unique matching tracks on Spotify.`
        : null,
  };
}

/**
 * Natural-language Music Agent invoked from the main VISION chat.
 * Handles playlist creation, music discovery, playing music, and adding tracks honestly.
 */
export async function handleSpotifyNaturalCommand(
  scopeKey: string,
  message: string,
): Promise<{
  handled: boolean;
  ok: boolean;
  summary: string;
  actionType?: string;
  playlist?: SpotifyPlaylistSummary;
  tracks?: SpotifyTrackSummary[];
  needsAuth?: boolean;
  error?: string;
}> {
  const lower = message.toLowerCase().trim();
  const isPlaylistRequest = /\b(make|create|build|curate)\b.{0,28}\bplaylist\b/i.test(lower);
  const isPlayRequest = /\b(play|put on|resume|pause|stop music|skip|next song|previous song)\b/i.test(lower)
    && /\b(spotify|music|song|track|playlist|assamese|hindi|bollywood|lofi|study|relaxing|coding)\b/i.test(lower);
  const isSimilarRequest = /\b(songs?\s+similar\s+to|find\s+music\s+like|similar\s+tracks?\s+to)\b/i.test(lower);
  const isAddToPlaylist = /\badd\b.{1,60}\bto\s+(my\s+)?(.+?)\s*playlist\b/i.test(lower);
  const isSpotifyConnect = /\bconnect\s+(my\s+)?spotify\b/i.test(lower);

  if (!isPlaylistRequest && !isPlayRequest && !isSimilarRequest && !isAddToPlaylist && !isSpotifyConnect) {
    return { handled: false, ok: false, summary: '' };
  }

  if (isSpotifyConnect) {
    const st = await getSpotifyStatus(scopeKey);
    if (st.connected) {
      return {
        handled: true,
        ok: true,
        actionType: 'status',
        summary: `Spotify is already connected${st.account ? ` as **${st.account.displayName}** (${st.account.product || 'account'})` : ''}.`,
      };
    }
    if (!st.configured) {
      return {
        handled: true,
        ok: false,
        needsAuth: true,
        summary:
          'Spotify is not configured yet. Add `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in **Settings → Secrets** (or server environment variables), then click **Connect Spotify** in **Settings → Integrations → Spotify**.',
      };
    }
    return {
      handled: true,
      ok: false,
      needsAuth: true,
      summary:
        'Spotify credentials are saved. Open **Settings → Integrations → Spotify** and click **Connect Spotify** to authorize your account.',
    };
  }

  // Check real connection before any action
  const tokenCheck = await getValidSpotifyAccessToken(scopeKey);
  if (!tokenCheck.ok) {
    return {
      handled: true,
      ok: false,
      needsAuth: true,
      error: tokenCheck.error,
      summary: `I can't run that on Spotify yet: ${tokenCheck.error}`,
    };
  }

  if (isPlaylistRequest) {
    const countMatch = message.match(/\b(\d{1,2})\s+(?:relaxing\s+|study\s+|chill\s+|assamese\s+|hindi\s+)?songs?\b/i);
    const targetCount = countMatch ? Math.max(5, Math.min(50, Number(countMatch[1]))) : 20;

    let name = 'VISION Custom Playlist';
    let queries: string[] = ['lofi study instrumental', 'ambient focus music'];
    if (/late[-\s]?night\s+coding/i.test(lower)) {
      name = 'Late-Night Coding — VISION';
      queries = ['synthwave coding instrumental', 'lofi beats programming', 'dark ambient electronic'];
    } else if (/study/i.test(lower)) {
      name = 'Study Focus — VISION';
      queries = ['lofi study beats instrumental', 'calm piano focus study', 'ambient concentration music'];
    } else if (/relaxing|chill|calm|sleep/i.test(lower)) {
      name = 'Relaxing Mix — VISION';
      queries = ['relaxing acoustic chill', 'calm ambient piano', 'soft indie chill'];
    } else if (/assamese/i.test(lower)) {
      name = 'Assamese Mix — VISION';
      queries = ['assamese songs', 'zubeen garg assamese', 'assamese acoustic'];
    } else if (/workout|gym|energy/i.test(lower)) {
      name = 'Workout Energy — VISION';
      queries = ['workout high energy hits', 'gym motivation electronic'];
    } else {
      const topic = message
        .replace(/^(?:please\s+)?(?:make|create|build|curate)\s+(?:me\s+)?(?:a\s+)?(?:spotify\s+)?playlist\s*(?:for|with|of)?\s*/i, '')
        .replace(/\b\d+\s+songs?\b/i, '')
        .trim();
      if (topic) {
        name = `${topic.slice(0, 48).replace(/\b\w/g, (c) => c.toUpperCase())} — VISION`;
        queries = [topic];
      }
    }

    const result = await buildSmartSpotifyPlaylist(scopeKey, {
      name,
      queries,
      targetCount,
      description: `Created by VISION for: "${message.slice(0, 120)}"`,
    });
    if (!result.ok) {
      return {
        handled: true,
        ok: false,
        error: result.error,
        summary: `I couldn't create that Spotify playlist: ${result.error}`,
      };
    }

    const sampleList = result.tracks
      .slice(0, 8)
      .map((t, i) => `${i + 1}. **${t.name}** — ${t.artists}`)
      .join('\n');
    const urlPart = result.playlist.externalUrl ? ` ([Open in Spotify](${result.playlist.externalUrl}))` : '';
    return {
      handled: true,
      ok: true,
      actionType: 'create_playlist',
      playlist: result.playlist,
      tracks: result.tracks,
      summary: `Created Spotify playlist **${result.playlist.name}** with **${result.verifiedTrackCount}** verified tracks${urlPart}.${result.warning ? `\n\n_${result.warning}_` : ''}\n\n${sampleList}${result.tracks.length > 8 ? `\n\n_…and ${result.tracks.length - 8} more tracks._` : ''}`,
    };
  }

  if (isSimilarRequest) {
    const query = message
      .replace(/^.*?(?:similar\s+to|music\s+like|tracks?\s+to)\s+/i, '')
      .replace(/[.?!]+$/, '')
      .trim();
    if (!query) {
      return { handled: true, ok: false, summary: 'Tell me the song or artist name to search for similar tracks.' };
    }
    const found = await searchSpotify(scopeKey, query, 'track,artist', 10);
    if (!found.ok) {
      return { handled: true, ok: false, error: found.error, summary: `Spotify search failed: ${found.error}` };
    }
    const list = found.tracks
      .slice(0, 8)
      .map((t, i) => `${i + 1}. **${t.name}** — ${t.artists}${t.externalUrl ? ` ([Spotify](${t.externalUrl}))` : ''}`)
      .join('\n');
    return {
      handled: true,
      ok: true,
      actionType: 'discover',
      tracks: found.tracks,
      summary: found.tracks.length > 0
        ? `Here are real Spotify tracks matching **${query}** (note: Spotify deprecated the legacy recommendations API for new apps, so these come directly from Spotify Search):\n\n${list}`
        : `No Spotify tracks matched "${query}".`,
    };
  }

  if (isAddToPlaylist) {
    const match = message.match(/\badd\s+(.+?)\s+to\s+(?:my\s+)?(.+?)\s*playlist\b/i);
    if (!match) {
      return { handled: true, ok: false, summary: 'Please tell me which song and which playlist name.' };
    }
    const songQuery = match[1].replace(/\b(this\s+)?song\b/i, '').trim();
    const playlistNameNeedle = match[2].trim().toLowerCase();

    let trackToAdd: SpotifyTrackSummary | null = null;
    if (!songQuery || /^this$/i.test(songQuery)) {
      const st = await getSpotifyStatus(scopeKey);
      if (st.playback?.uri) {
        trackToAdd = {
          id: st.playback.uri.split(':').pop() || '',
          name: st.playback.trackName,
          uri: st.playback.uri,
          artists: st.playback.artists,
          album: st.playback.album,
          durationMs: 0,
          externalUrl: st.playback.externalUrl,
        };
      }
    } else {
      const sr = await searchSpotify(scopeKey, songQuery, 'track', 3);
      if (sr.ok && sr.tracks.length > 0) trackToAdd = sr.tracks[0];
    }

    if (!trackToAdd) {
      return {
        handled: true,
        ok: false,
        summary: songQuery
          ? `I couldn't find "${songQuery}" on Spotify.`
          : 'Nothing is currently playing on Spotify to add.',
      };
    }

    const pls = await getUserSpotifyPlaylists(scopeKey, 50);
    if (!pls.ok) {
      return { handled: true, ok: false, error: pls.error, summary: `Could not read your playlists: ${pls.error}` };
    }
    const targetPl = pls.playlists.find((p) => p.name.toLowerCase().includes(playlistNameNeedle));
    if (!targetPl) {
      return {
        handled: true,
        ok: false,
        summary: `I couldn't find a playlist matching "${match[2].trim()}" in your Spotify account.`,
      };
    }
    const addRes = await addTracksToSpotifyPlaylist(scopeKey, targetPl.id, [trackToAdd.uri]);
    if (!addRes.ok) {
      return { handled: true, ok: false, error: addRes.error, summary: `Could not add the song: ${addRes.error}` };
    }
    return {
      handled: true,
      ok: true,
      actionType: 'add_track',
      playlist: targetPl,
      tracks: [trackToAdd],
      summary: `Added **${trackToAdd.name}** by ${trackToAdd.artists} to your Spotify playlist **${targetPl.name}**.`,
    };
  }

  // Playback control commands
  if (/\bpause\b|\bstop music\b/i.test(lower)) {
    const res = await controlSpotifyPlayback(scopeKey, { action: 'pause' });
    return {
      handled: true,
      ok: res.ok,
      actionType: 'pause',
      summary: res.ok ? 'Paused Spotify playback.' : `Couldn't pause Spotify: ${res.error}`,
      error: res.ok ? undefined : res.error,
    };
  }
  if (/\bskip\b|\bnext song\b|\bnext track\b/i.test(lower)) {
    const res = await controlSpotifyPlayback(scopeKey, { action: 'next' });
    return {
      handled: true,
      ok: res.ok,
      actionType: 'next',
      summary: res.ok ? 'Skipped to the next track on Spotify.' : `Couldn't skip track: ${res.error}`,
      error: res.ok ? undefined : res.error,
    };
  }
  if (/\bprevious song\b|\bprevious track\b/i.test(lower)) {
    const res = await controlSpotifyPlayback(scopeKey, { action: 'previous' });
    return {
      handled: true,
      ok: res.ok,
      actionType: 'previous',
      summary: res.ok ? 'Returned to the previous track on Spotify.' : `Couldn't go back: ${res.error}`,
      error: res.ok ? undefined : res.error,
    };
  }

  // "Play some Assamese music" / "Play my study playlist"
  const playlistPlayMatch = message.match(/\bplay\s+(?:my\s+)?(.+?)\s+playlist\b/i);
  if (playlistPlayMatch) {
    const needle = playlistPlayMatch[1].trim().toLowerCase();
    const pls = await getUserSpotifyPlaylists(scopeKey, 50);
    if (!pls.ok) {
      return { handled: true, ok: false, error: pls.error, summary: `Could not read playlists: ${pls.error}` };
    }
    const target = pls.playlists.find((p) => p.name.toLowerCase().includes(needle));
    if (!target) {
      return {
        handled: true,
        ok: false,
        summary: `I couldn't find a Spotify playlist matching "${playlistPlayMatch[1].trim()}".`,
      };
    }
    const playRes = await controlSpotifyPlayback(scopeKey, { action: 'play', contextUri: target.uri });
    return {
      handled: true,
      ok: playRes.ok,
      actionType: 'play_playlist',
      playlist: target,
      summary: playRes.ok
        ? `Started playing your Spotify playlist **${target.name}**.`
        : `Found playlist **${target.name}**, but Spotify couldn't start playback: ${playRes.error}`,
      error: playRes.ok ? undefined : playRes.error,
    };
  }

  const playQuery = message
    .replace(/^.*?\bplay\s+(?:some\s+)?/i, '')
    .replace(/\bon\s+spotify\b/i, '')
    .replace(/[.?!]+$/, '')
    .trim();
  if (playQuery) {
    const sr = await searchSpotify(scopeKey, playQuery, 'track', 5);
    if (!sr.ok) {
      return { handled: true, ok: false, error: sr.error, summary: `Spotify search failed: ${sr.error}` };
    }
    if (sr.tracks.length === 0) {
      return { handled: true, ok: false, summary: `No Spotify tracks found for "${playQuery}".` };
    }
    const top = sr.tracks[0];
    const playRes = await controlSpotifyPlayback(scopeKey, { action: 'play', uri: top.uri });
    return {
      handled: true,
      ok: playRes.ok,
      actionType: 'play_track',
      tracks: sr.tracks,
      summary: playRes.ok
        ? `Playing **${top.name}** by ${top.artists} on Spotify.`
        : `Found **${top.name}** by ${top.artists}${top.externalUrl ? ` ([Open in Spotify](${top.externalUrl}))` : ''}, but Spotify couldn't start playback remotely: ${playRes.error}`,
      error: playRes.ok ? undefined : playRes.error,
    };
  }

  return { handled: false, ok: false, summary: '' };
}

export function mountSpotifyRoutes(app: express.Express): void {
  // Popup-safe OAuth URL endpoint (client opens the returned Spotify URL directly)
  app.get('/api/spotify/auth/url', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const session = createSpotifyAuthorizationSession(scopeKey);
    if (!session.ok) {
      res.status(session.status).json({ ok: false, error: session.error });
      return;
    }
    res.cookie(OAUTH_NONCE_COOKIE, session.nonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: OAUTH_CALLBACK_PATH,
      maxAge: STATE_TTL_MS,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      authUrl: session.authUrl,
      redirectUri: session.redirectUri,
      scopes: SPOTIFY_SCOPES,
    });
  });

  // Register both /auth/callback and /auth/callback/ per OAuth specification
  const handleCallback = async (req: express.Request, res: express.Response) => {
    const code = String(req.query.code ?? '').trim();
    const state = String(req.query.state ?? '').trim();
    const error = String(req.query.error ?? '').trim();
    const cookieNonce = typeof req.cookies?.[OAUTH_NONCE_COOKIE] === 'string'
      ? req.cookies[OAUTH_NONCE_COOKIE]
      : undefined;

    res.clearCookie(OAUTH_NONCE_COOKIE, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: OAUTH_CALLBACK_PATH,
    });

    const uriInfo = resolveSpotifyRedirectUri();
    const origin = uriInfo.ok ? uriInfo.origin : undefined;

    if (error) {
      res.status(400).type('html').send(
        renderOAuthCallbackHtml(false, `Spotify authorization was declined or failed: ${error}`, origin),
      );
      return;
    }

    const stateCheck = consumeSpotifyOAuthState(state, cookieNonce);
    if (!stateCheck.ok) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, stateCheck.error, origin));
      return;
    }

    if (!code) {
      res.status(400).type('html').send(
        renderOAuthCallbackHtml(false, 'Missing authorization code from Spotify.', origin),
      );
      return;
    }

    const exchange = await exchangeSpotifyAuthCode(
      stateCheck.entry.scopeKey,
      code,
      stateCheck.entry.redirectUri,
    );
    if (!exchange.ok) {
      // Never return 502/503/504 from /auth/callback
      const safeStatus = exchange.status >= 500 ? 500 : 400;
      res.status(safeStatus).type('html').send(
        renderOAuthCallbackHtml(false, exchange.error, origin),
      );
      return;
    }

    const displayName = exchange.record.account?.displayName || 'your Spotify account';
    res.status(200).type('html').send(
      renderOAuthCallbackHtml(true, `Connected ${displayName} to VISION.`, origin),
    );
  };

  app.get(OAUTH_CALLBACK_PATH, handleCallback);
  app.get(`${OAUTH_CALLBACK_PATH}/`, handleCallback);

  app.get('/api/spotify/status', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const status = await getSpotifyStatus(scopeKey);
    res.setHeader('Cache-Control', 'no-store');
    res.json(status);
  });

  app.post('/api/spotify/disconnect', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const removed = clearSpotifyTokenRecord(scopeKey);
    logIntegrationActivity(scopeKey, {
      service: 'spotify',
      action: 'disconnect',
      status: 'ok',
      summary: removed
        ? 'Disconnected Spotify and deleted encrypted OAuth tokens.'
        : 'Spotify disconnect requested (no stored tokens found).',
    });
    res.json({ ok: true, connected: false, removed });
  });

  app.get('/api/spotify/search', optionalAuth, async (req: AuthRequest, res) => {
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      res.status(400).json({ ok: false, error: 'Query parameter q is required.' });
      return;
    }
    const type = String(req.query.type ?? 'track,artist,album,playlist');
    const limit = Number(req.query.limit ?? 10);
    const out = await searchSpotify(resolveScopeKey(req.user?.uid ?? null), q, type, limit);
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.get('/api/spotify/tracks/:id', optionalAuth, async (req: AuthRequest, res) => {
    const out = await getSpotifyTrack(resolveScopeKey(req.user?.uid ?? null), String(req.params.id ?? ''));
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.get('/api/spotify/playlists', optionalAuth, async (req: AuthRequest, res) => {
    const out = await getUserSpotifyPlaylists(
      resolveScopeKey(req.user?.uid ?? null),
      Number(req.query.limit ?? 30),
    );
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.post('/api/spotify/playlists', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as { name?: string; description?: string; isPublic?: boolean };
    const out = await createSpotifyPlaylist(resolveScopeKey(req.user?.uid ?? null), {
      name: String(body.name ?? ''),
      description: typeof body.description === 'string' ? body.description : undefined,
      isPublic: Boolean(body.isPublic),
    });
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.status(201).json(out);
  });

  app.put('/api/spotify/playlists/:id', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as { name?: string; description?: string; isPublic?: boolean };
    const out = await updateSpotifyPlaylistDetails(
      resolveScopeKey(req.user?.uid ?? null),
      String(req.params.id ?? ''),
      body,
    );
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.post('/api/spotify/playlists/:id/tracks', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as { uris?: unknown };
    const uris = Array.isArray(body.uris) ? body.uris.map(String) : [];
    const out = await addTracksToSpotifyPlaylist(
      resolveScopeKey(req.user?.uid ?? null),
      String(req.params.id ?? ''),
      uris,
    );
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.delete('/api/spotify/playlists/:id/tracks', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as { uris?: unknown };
    const uris = Array.isArray(body.uris) ? body.uris.map(String) : [];
    const out = await removeTracksFromSpotifyPlaylist(
      resolveScopeKey(req.user?.uid ?? null),
      String(req.params.id ?? ''),
      uris,
    );
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.get('/api/spotify/devices', optionalAuth, async (req: AuthRequest, res) => {
    const out = await getSpotifyDevices(resolveScopeKey(req.user?.uid ?? null));
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });

  app.post('/api/spotify/playback', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as {
      action?: 'play' | 'pause' | 'resume' | 'next' | 'previous' | 'volume';
      uri?: string;
      contextUri?: string;
      deviceId?: string;
      volumePct?: number;
    };
    if (!body.action) {
      res.status(400).json({ ok: false, error: 'Playback action is required.' });
      return;
    }
    const out = await controlSpotifyPlayback(resolveScopeKey(req.user?.uid ?? null), {
      action: body.action,
      uri: typeof body.uri === 'string' ? body.uri : undefined,
      contextUri: typeof body.contextUri === 'string' ? body.contextUri : undefined,
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
      volumePct: typeof body.volumePct === 'number' ? body.volumePct : undefined,
    });
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.json(out);
  });
}
