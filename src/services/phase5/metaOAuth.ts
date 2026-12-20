/**
 * Official Meta / Instagram Graph API 3P OAuth Helpers.
 * Strictly follows AI Studio OAuth rules:
 * - globalThis anchored pending states & sessions maps
 * - APP_URL-derived redirect_uri (never req.headers.host)
 * - Browser-bound SHA-256 oauth_state_nonce cookie + timingSafeEqual
 * - Exact window.location.origin postMessage in callback HTML
 * - Meta Business / Creator accounts linked to a Facebook Page ONLY (no scraping)
 */

import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 1000;

interface PendingStateEntry {
  nonceHash: string;
  scopeKey: string;
  expiresAt: number;
}

export interface MetaInstagramSession {
  accessToken: string;
  userId?: string;
  pageId?: string;
  pageName?: string;
  igAccountId?: string;
  igUsername?: string;
  pageAccessToken?: string;
  connectedAtIso: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __metaOAuthPendingStates?: Map<string, PendingStateEntry>;
  __metaOAuthSessions?: Map<string, MetaInstagramSession>;
};

const pendingStates = (globalStore.__metaOAuthPendingStates ??= new Map());
const sessions = (globalStore.__metaOAuthSessions ??= new Map());

export const META_STATE_COOKIE_NAME = 'meta_oauth_state_nonce';
export const META_SESSION_COOKIE_NAME = 'meta_oauth_session';

export const META_REQUIRED_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments',
  'instagram_manage_messages',
  'instagram_manage_insights',
] as const;

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function getMetaRedirectUri(): string {
  return `${getAppUrl()}/auth/callback`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createMetaOAuthState(scopeKey: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    scopeKey,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeMetaOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { valid: boolean; scopeKey: string } {
  if (!incomingState || !cookieNonce) return { valid: false, scopeKey: 'local_workspace' };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false, scopeKey: 'local_workspace' };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false, scopeKey: 'local_workspace' };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  return { valid, scopeKey: entry.scopeKey };
}

export function saveMetaSession(sessionId: string, session: Omit<MetaInstagramSession, 'expiresAt'>): void {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  sessions.set(sessionId, { ...session, expiresAt: now + SESSION_TTL_MS });
}

export function getMetaSession(sessionId: string | undefined): MetaInstagramSession | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteMetaSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderMetaOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'meta_instagram' }
    : { type: 'OAUTH_AUTH_ERROR', provider: 'meta_instagram', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Instagram Business account connected. This window will close automatically.'
    : 'Instagram authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Instagram OAuth Callback</title></head>
  <body style="background:#050507;color:#F2F2F5;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
