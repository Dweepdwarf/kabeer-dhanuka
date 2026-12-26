/**
 * VISION — Central API & Integration Manager.
 *
 * Provides:
 * - Encrypted per-user Custom API integrations store (AES-256-GCM)
 * - Strict outbound URL & private-IP validation (blocks loopback, RFC1918, link-local,
 *   metadata endpoints, and non-HTTP/HTTPS schemes)
 * - Secret-redacted Integration Activity audit log (SQLite-backed, parameterized)
 * - Integration Discovery workflow (identifies official API, required credentials & scopes)
 */

import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type express from 'express';
import { optionalAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  maskSecretKey,
  readEncryptedJsonFile,
  resolveScopeKey,
  writeEncryptedJsonFile,
} from '../credentialStore.ts';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import { CREDENTIAL_PROVIDER_CATALOG } from '../credentialVaultContract.ts';

const CUSTOM_INTEGRATIONS_FILE = 'custom-integrations.enc.json';

export type CustomAuthScheme = 'none' | 'bearer' | 'x-api-key' | 'custom_header';

export interface CustomIntegrationRecord {
  id: string;
  name: string;
  category: 'custom' | 'communication' | 'development' | 'research' | 'ai' | 'productivity' | 'music';
  baseUrl: string;
  healthPath: string;
  authScheme: CustomAuthScheme;
  customHeaderName: string | null;
  apiKey: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface CustomIntegrationPublic {
  id: string;
  name: string;
  category: CustomIntegrationRecord['category'];
  baseUrl: string;
  healthPath: string;
  authScheme: CustomAuthScheme;
  customHeaderName: string | null;
  hasApiKey: boolean;
  maskedKey: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

type CustomIntegrationStoreShape = {
  version: 1;
  scopes: Record<string, CustomIntegrationRecord[]>;
};

export interface IntegrationActivityEntry {
  id: string;
  timestampIso: string;
  service: string;
  action: string;
  status: 'ok' | 'error' | 'blocked';
  summary: string;
}

const METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  '100.100.100.200',
  'localhost',
]);

let activityTableDb: object | null = null;

function ensureActivityTable(): void {
  const db = getLocalSqliteDb();
  if (activityTableDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS integration_activity_log (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      timestamp_iso TEXT NOT NULL,
      service TEXT NOT NULL,
      action TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_int_act_scope_time
      ON integration_activity_log(scope_key, timestamp_iso DESC);
  `);
  activityTableDb = db;
}

function redactSummary(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [redacted]')
    .replace(/(sk-[A-Za-z0-9_-]{8,}|nvapi-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|xoxb-[A-Za-z0-9-]{8,})/g, '[redacted-key]')
    .slice(0, 320);
}

export function logIntegrationActivity(
  scopeKey: string,
  entry: { service: string; action: string; status: 'ok' | 'error' | 'blocked'; summary: string },
): void {
  try {
    ensureActivityTable();
    const db = getLocalSqliteDb();
    db.prepare(
      `INSERT INTO integration_activity_log (id, scope_key, timestamp_iso, service, action, status, summary)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `act_${crypto.randomBytes(6).toString('hex')}`,
      scopeKey,
      new Date().toISOString(),
      entry.service.slice(0, 60),
      entry.action.slice(0, 80),
      entry.status,
      redactSummary(entry.summary),
    );
  } catch {
    // Non-fatal audit write failure
  }
}

export function getIntegrationActivity(scopeKey: string, limit = 50): IntegrationActivityEntry[] {
  try {
    ensureActivityTable();
    const db = getLocalSqliteDb();
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    return db
      .prepare(
        `SELECT id, timestamp_iso AS timestampIso, service, action, status, summary
         FROM integration_activity_log
         WHERE scope_key = ?
         ORDER BY timestamp_iso DESC
         LIMIT ?`,
      )
      .all(scopeKey, safeLimit) as unknown as IntegrationActivityEntry[];
  } catch {
    return [];
  }
}

export function isBlockedIpAddress(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;

  // Handle IPv6-mapped IPv4 (::ffff:127.0.0.1)
  if (clean.startsWith('::ffff:')) {
    return isBlockedIpAddress(clean.slice(7));
  }

  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true; // unspecified, private, loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (version === 6) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // unique local
    if (clean.startsWith('fe80:')) return true; // link-local
    if (clean.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

export async function validateExternalBaseUrl(
  raw: string,
  options?: { resolveDns?: boolean },
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Base URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Base URL must be a valid URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials in URLs are not allowed.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || METADATA_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: 'Local, internal, and cloud metadata addresses are not allowed for custom integrations.' };
  }

  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      return { ok: false, error: 'Private, loopback, and link-local IP addresses are not allowed.' };
    }
  } else if (options?.resolveDns !== false) {
    try {
      const addresses = await dns.lookup(host, { all: true });
      if (addresses.length === 0) {
        return { ok: false, error: 'Hostname did not resolve to any address.' };
      }
      for (const addr of addresses) {
        if (isBlockedIpAddress(addr.address)) {
          return { ok: false, error: 'Hostname resolves to a blocked private or internal network address.' };
        }
      }
    } catch {
      return { ok: false, error: 'Could not resolve hostname. Check the URL and try again.' };
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${parsed.origin}${cleanPath}` };
}

function loadCustomStore(): CustomIntegrationStoreShape {
  const parsed = readEncryptedJsonFile<CustomIntegrationStoreShape>(CUSTOM_INTEGRATIONS_FILE);
  if (parsed && parsed.version === 1 && parsed.scopes && typeof parsed.scopes === 'object') {
    return parsed;
  }
  return { version: 1, scopes: {} };
}

function saveCustomStore(store: CustomIntegrationStoreShape): void {
  writeEncryptedJsonFile(CUSTOM_INTEGRATIONS_FILE, store);
}

function toPublicCustom(r: CustomIntegrationRecord): CustomIntegrationPublic {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    baseUrl: r.baseUrl,
    healthPath: r.healthPath,
    authScheme: r.authScheme,
    customHeaderName: r.customHeaderName,
    hasApiKey: Boolean(r.apiKey),
    maskedKey: r.apiKey ? maskSecretKey(r.apiKey) : null,
    enabled: r.enabled,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lastTestedAt: r.lastTestedAt,
    lastTestOk: r.lastTestOk,
    lastTestMessage: r.lastTestMessage,
  };
}

export function listCustomIntegrations(scopeKey: string): CustomIntegrationPublic[] {
  const store = loadCustomStore();
  return (store.scopes[scopeKey] ?? []).map(toPublicCustom);
}

export async function upsertCustomIntegration(
  scopeKey: string,
  input: {
    id?: string;
    name: string;
    category?: CustomIntegrationRecord['category'];
    baseUrl: string;
    healthPath?: string;
    authScheme?: CustomAuthScheme;
    customHeaderName?: string;
    apiKey?: string;
    enabled?: boolean;
  },
  options?: { resolveDns?: boolean },
): Promise<{ ok: true; item: CustomIntegrationPublic } | { ok: false; error: string }> {
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, error: 'Integration name is required.' };

  const validated = await validateExternalBaseUrl(input.baseUrl, options);
  if (!validated.ok) return validated;

  const healthPathRaw = (input.healthPath ?? '/health').trim() || '/';
  const healthPath = healthPathRaw.startsWith('/') ? healthPathRaw.slice(0, 120) : `/${healthPathRaw.slice(0, 119)}`;
  if (healthPath.includes('..') || /^\/\//.test(healthPath)) {
    return { ok: false, error: 'Invalid health check path.' };
  }

  const authScheme: CustomAuthScheme = ['none', 'bearer', 'x-api-key', 'custom_header'].includes(
    input.authScheme ?? 'none',
  )
    ? (input.authScheme ?? 'none')
    : 'none';

  let customHeaderName: string | null = null;
  if (authScheme === 'custom_header') {
    const hdr = (input.customHeaderName ?? '').trim();
    if (!/^[A-Za-z0-9-]{2,64}$/.test(hdr)) {
      return { ok: false, error: 'Provide a valid custom header name (letters, numbers, hyphens).' };
    }
    customHeaderName = hdr;
  }

  const store = loadCustomStore();
  const bucket = store.scopes[scopeKey] ?? [];
  const now = new Date().toISOString();
  const existingIdx = input.id ? bucket.findIndex((x) => x.id === input.id) : -1;

  let record: CustomIntegrationRecord;
  if (existingIdx >= 0) {
    const existing = bucket[existingIdx];
    record = {
      ...existing,
      name,
      category: input.category ?? existing.category,
      baseUrl: validated.url,
      healthPath,
      authScheme,
      customHeaderName,
      apiKey: typeof input.apiKey === 'string' && input.apiKey.trim()
        ? input.apiKey.trim()
        : existing.apiKey,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : existing.enabled,
      updatedAt: now,
    };
    bucket[existingIdx] = record;
  } else {
    record = {
      id: `custom_${crypto.randomBytes(6).toString('hex')}`,
      name,
      category: input.category ?? 'custom',
      baseUrl: validated.url,
      healthPath,
      authScheme,
      customHeaderName,
      apiKey: typeof input.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim() : null,
      enabled: input.enabled ?? true,
      createdAt: now,
      updatedAt: now,
      lastTestedAt: null,
      lastTestOk: null,
      lastTestMessage: null,
    };
    bucket.push(record);
  }

  store.scopes[scopeKey] = bucket;
  saveCustomStore(store);
  logIntegrationActivity(scopeKey, {
    service: record.name,
    action: existingIdx >= 0 ? 'custom_update' : 'custom_create',
    status: 'ok',
    summary: `Saved custom integration "${record.name}" (${record.baseUrl}).`,
  });
  return { ok: true, item: toPublicCustom(record) };
}

export function deleteCustomIntegration(scopeKey: string, id: string): boolean {
  const store = loadCustomStore();
  const bucket = store.scopes[scopeKey] ?? [];
  const next = bucket.filter((x) => x.id !== id);
  if (next.length === bucket.length) return false;
  store.scopes[scopeKey] = next;
  saveCustomStore(store);
  logIntegrationActivity(scopeKey, {
    service: 'custom',
    action: 'custom_delete',
    status: 'ok',
    summary: `Removed custom integration ${id}.`,
  });
  return true;
}

export async function testCustomIntegration(
  scopeKey: string,
  id: string,
): Promise<{ ok: boolean; status: number; message: string; item?: CustomIntegrationPublic }> {
  const store = loadCustomStore();
  const bucket = store.scopes[scopeKey] ?? [];
  const record = bucket.find((x) => x.id === id);
  if (!record) {
    return { ok: false, status: 404, message: 'Custom integration not found.' };
  }

  const check = await validateExternalBaseUrl(record.baseUrl, { resolveDns: true });
  if (!check.ok) {
    return { ok: false, status: 400, message: check.error };
  }

  const headers: Record<string, string> = {};
  if (record.apiKey) {
    if (record.authScheme === 'bearer') headers.Authorization = `Bearer ${record.apiKey}`;
    else if (record.authScheme === 'x-api-key') headers['X-API-Key'] = record.apiKey;
    else if (record.authScheme === 'custom_header' && record.customHeaderName) {
      headers[record.customHeaderName] = record.apiKey;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${check.url}${record.healthPath}`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    const ok = res.ok;
    record.lastTestedAt = new Date().toISOString();
    record.lastTestOk = ok;
    record.lastTestMessage = ok
      ? `Reachable (HTTP ${res.status}).`
      : `Service responded HTTP ${res.status}.`;
    saveCustomStore(store);
    logIntegrationActivity(scopeKey, {
      service: record.name,
      action: 'custom_test',
      status: ok ? 'ok' : 'error',
      summary: `Health probe for "${record.name}": HTTP ${res.status}.`,
    });
    return { ok, status: ok ? 200 : 502, message: record.lastTestMessage, item: toPublicCustom(record) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed.';
    record.lastTestedAt = new Date().toISOString();
    record.lastTestOk = false;
    record.lastTestMessage = redactSummary(msg);
    saveCustomStore(store);
    return { ok: false, status: 502, message: record.lastTestMessage, item: toPublicCustom(record) };
  } finally {
    clearTimeout(timer);
  }
}

interface DiscoveryCatalogItem {
  service: string;
  aliases: string[];
  category: string;
  adapterStatus: 'built_in' | 'supported_with_credentials' | 'custom_api_required';
  authType: string;
  requiredCredentials: string[];
  requiredScopes: string[];
  docsUrl: string;
  notes: string;
}

const DISCOVERY_CATALOG: DiscoveryCatalogItem[] = [
  {
    service: 'Spotify',
    aliases: ['spotify', 'music', 'playlist'],
    category: 'Music',
    adapterStatus: 'built_in',
    authType: 'OAuth 2.0 Authorization Code Flow',
    requiredCredentials: ['SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET'],
    requiredScopes: [
      'user-read-private',
      'user-read-email',
      'playlist-read-private',
      'playlist-modify-private',
      'playlist-modify-public',
      'user-read-playback-state',
      'user-modify-playback-state',
      'user-read-currently-playing',
    ],
    docsUrl: 'https://developer.spotify.com/documentation/web-api',
    notes: 'Full OAuth, search, playlist creation/editing, device listing, and playback control (playback requires Premium + active device).',
  },
  {
    service: 'GitHub',
    aliases: ['github', 'git', 'repo', 'repos'],
    category: 'Development',
    adapterStatus: 'built_in',
    authType: 'Personal Access Token',
    requiredCredentials: ['GITHUB_TOKEN'],
    requiredScopes: ['repo', 'read:user'],
    docsUrl: 'https://docs.github.com/en/rest',
    notes: 'Read repositories, issues, and workflow status via the official GitHub REST API.',
  },
  {
    service: 'Google Workspace (Gmail, Calendar, Drive, Docs, Sheets)',
    aliases: ['google', 'gmail', 'calendar', 'drive', 'docs', 'sheets', 'youtube'],
    category: 'Google',
    adapterStatus: 'built_in',
    authType: 'Google OAuth 2.0',
    requiredCredentials: ['Google account sign-in'],
    requiredScopes: ['gmail.readonly', 'calendar.readonly', 'drive.readonly'],
    docsUrl: 'https://developers.google.com/workspace',
    notes: 'Connect through Google OAuth with incremental scopes. No separate API key required.',
  },
  {
    service: 'Slack / Discord / Telegram / WhatsApp Business',
    aliases: ['slack', 'discord', 'telegram', 'whatsapp', 'messaging', 'chat'],
    category: 'Communication',
    adapterStatus: 'supported_with_credentials',
    authType: 'Official Bot / Cloud API Token',
    requiredCredentials: ['SLACK_BOT_TOKEN | DISCORD_BOT_TOKEN | TELEGRAM_BOT_TOKEN | WHATSAPP_BUSINESS_TOKEN'],
    requiredScopes: ['Bot permissions configured in provider console'],
    docsUrl: 'https://api.slack.com/docs',
    notes: 'Message sends are gated behind explicit user confirmation.',
  },
  {
    service: 'Google Search & Open Research Engine',
    aliases: ['google', 'google search', 'search', 'web search'],
    category: 'Research',
    adapterStatus: 'built_in',
    authType: 'Optional Server Env (GOOGLE_CSE_API_KEY + GOOGLE_CSE_CX)',
    requiredCredentials: [],
    requiredScopes: [],
    docsUrl: 'https://developers.google.com/custom-search/v1/overview',
    notes: 'Browser searches use genuine Google Search directly. Structured backend research uses Wikipedia, Wikimedia, DDG Instant Answer, HN, OpenAlex, Crossref, PubMed, Europe PMC, DOAJ, arXiv, RSS, and optional Google CSE.',
  },
  {
    service: 'Windows Companion Agent',
    aliases: ['windows', 'desktop', 'pc', 'pc agent', 'computer'],
    category: 'Desktop',
    adapterStatus: 'built_in',
    authType: 'Pairing Code + Per-Device Token (or JARVIS_PC_AGENT_TOKEN)',
    requiredCredentials: ['JARVIS_PC_AGENT_TOKEN'],
    requiredScopes: ['Allowlisted apps', 'Confined directories', 'Screen capture (no webcam)'],
    docsUrl: 'https://fastapi.tiangolo.com',
    notes: 'Runs on your Windows PC via pc_agent/daemon.py and pairs securely over /ws/companion.',
  },
  {
    service: 'Browser Automation (Playwright / CDP)',
    aliases: ['playwright', 'browser', 'chrome', 'cdp'],
    category: 'Browser',
    adapterStatus: 'supported_with_credentials',
    authType: 'Local Bridge URL',
    requiredCredentials: ['JARVIS_PLAYWRIGHT_HOST_URL'],
    requiredScopes: ['Navigation & DOM reading (no CAPTCHA/payment bypass)'],
    docsUrl: 'https://playwright.dev/docs/intro',
    notes: 'Requires an explicit user-run local Playwright/CDP bridge.',
  },
];

export function discoverIntegration(query: string): {
  query: string;
  matched: DiscoveryCatalogItem[];
  recommendation: string;
  requiresUserAuthorization: true;
} {
  const q = query.trim().toLowerCase();
  const matched = DISCOVERY_CATALOG.filter(
    (item) =>
      item.service.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.aliases.some((a) => q.includes(a) || a.includes(q)),
  );
  if (matched.length > 0) {
    return {
      query,
      matched,
      recommendation: `Found ${matched.length} official integration adapter(s). Provide the required credentials/scopes and authorize before VISION connects.`,
      requiresUserAuthorization: true,
    };
  }
  return {
    query,
    matched: [],
    recommendation:
      'No built-in adapter matches this service yet. You can register its official HTTPS REST API under Settings → Integrations → Custom APIs (with strict URL validation and masked server-side credentials). VISION will not bypass authentication or unsupported restrictions.',
    requiresUserAuthorization: true,
  };
}

export function mountIntegrationManagerRoutes(app: express.Express): void {
  app.get('/api/integrations/custom', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, items: listCustomIntegrations(scopeKey) });
  });

  app.post('/api/integrations/custom', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const out = await upsertCustomIntegration(scopeKey, {
      id: typeof body.id === 'string' ? body.id : undefined,
      name: String(body.name ?? ''),
      category: typeof body.category === 'string' ? (body.category as CustomIntegrationRecord['category']) : 'custom',
      baseUrl: String(body.baseUrl ?? ''),
      healthPath: typeof body.healthPath === 'string' ? body.healthPath : undefined,
      authScheme: typeof body.authScheme === 'string' ? (body.authScheme as CustomAuthScheme) : 'none',
      customHeaderName: typeof body.customHeaderName === 'string' ? body.customHeaderName : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
    });
    if (!out.ok) {
      res.status(400).json(out);
      return;
    }
    res.status(201).json(out);
  });

  app.post('/api/integrations/custom/:id/test', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const out = await testCustomIntegration(scopeKey, String(req.params.id ?? ''));
    res.status(out.status).json(out);
  });

  app.delete('/api/integrations/custom/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const removed = deleteCustomIntegration(scopeKey, String(req.params.id ?? ''));
    if (!removed) {
      res.status(404).json({ ok: false, error: 'Custom integration not found.' });
      return;
    }
    res.json({ ok: true, removed: true });
  });

  app.post('/api/integrations/discover', optionalAuth, (req: AuthRequest, res) => {
    const query = String((req.body as { query?: string } | undefined)?.query ?? '').trim();
    if (!query) {
      res.status(400).json({ ok: false, error: 'Service name or description is required.' });
      return;
    }
    res.json({ ok: true, ...discoverIntegration(query) });
  });

  app.get('/api/integrations/activity', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const limit = Number(req.query.limit ?? 50);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, items: getIntegrationActivity(scopeKey, limit) });
  });

  app.get('/api/integrations/catalog', optionalAuth, (_req, res) => {
    res.json({
      ok: true,
      categories: [
        'Music',
        'Google',
        'Communication',
        'Development',
        'Research',
        'AI Models',
        'Desktop',
        'Browser',
        'Custom APIs',
      ],
      credentialsMeta: CREDENTIAL_PROVIDER_CATALOG.map((c) => ({
        id: c.id,
        label: c.label,
        group: c.group,
        envVar: c.envVar,
        isSecret: c.isSecret,
        supportsTest: c.supportsTest,
      })),
    });
  });
}
