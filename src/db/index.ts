import 'dotenv/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import {
  inspectNeonSchema,
  NEON_SCHEMA_VERSION,
  runNeonMigrations,
} from './neonMigrations.ts';

declare global {
  var _neonPool: Pool | undefined;
  var _neonPoolUrl: string | undefined;
  var _neonDb: NodePgDatabase<typeof schema> | undefined;
  var _neonMigratedUrl: string | undefined;
  var _neonMigrationInFlight: Promise<boolean> | undefined;
  var _neonDisconnectedExplicitly: boolean | undefined;
  var _neonUrlProvider: (() => string | null) | undefined;
}

export function registerNeonUrlProvider(provider: () => string | null): void {
  global._neonUrlProvider = provider;
}

export interface NeonHealthStatus {
  configured: boolean;
  connected: boolean;
  host: string | null;
  database: string | null;
  latencyMs: number | null;
  schemaVersion: number | null;
  expectedSchemaVersion: number;
  migrationUpToDate: boolean;
  tablesPresent: string[];
  tablesMissing: string[];
  error: string | null;
  checkedAtIso: string;
  source: 'vault' | 'env' | 'none';
}

const BLOCKED_DB_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
]);

export function validateNeonConnectionUrl(raw: string): {
  ok: true;
  url: string;
  host: string;
  database: string;
  sslRequired: boolean;
} | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Neon connection string cannot be empty.' };
  }
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: 'Connection string must not contain spaces or control characters.' };
  }
  if (!/^postgres(?:ql)?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      error: 'Connection string must start with postgres:// or postgresql://',
    };
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host) {
      return { ok: false, error: 'Connection string is missing a hostname.' };
    }
    if (BLOCKED_DB_HOSTS.has(host)) {
      return { ok: false, error: 'Connection host is not allowed.' };
    }
    const dbName = parsed.pathname.replace(/^\//, '') || 'neondb';
    const sslMode = (parsed.searchParams.get('sslmode') ?? '').toLowerCase();
    const isNeonHost = host.endsWith('.neon.tech') || host.includes('neon');
    const isLocalHost = host === 'localhost' || host === '127.0.0.1';
    const sslRequired =
      sslMode === 'require' ||
      sslMode === 'verify-full' ||
      sslMode === 'verify-ca' ||
      (isNeonHost && sslMode !== 'disable') ||
      (!isLocalHost && sslMode !== 'disable');

    return {
      ok: true,
      url: trimmed,
      host: parsed.hostname,
      database: dbName,
      sslRequired,
    };
  } catch {
    return { ok: false, error: 'Invalid PostgreSQL connection URL format.' };
  }
}

export function sanitizeDatabaseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Database connection error.');
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[redacted]')
    .replace(/password=[^\s&;'"]+/gi, 'password=[redacted]')
    .slice(0, 240);
}

export function getEnvNeonUrl(): string | null {
  const raw = (process.env['NEON_DATABASE_URL'] ?? '').trim();
  if (!raw || raw.toLowerCase().startsWith('your_')) return null;
  const validated = validateNeonConnectionUrl(raw);
  return validated.ok ? validated.url : null;
}

function getProviderNeonUrl(): string | null {
  try {
    const raw = global._neonUrlProvider?.()?.trim() ?? '';
    if (!raw) return null;
    const validated = validateNeonConnectionUrl(raw);
    return validated.ok ? validated.url : null;
  } catch {
    return null;
  }
}

export function getActiveNeonUrl(): string | null {
  if (global._neonPoolUrl) return global._neonPoolUrl;
  if (global._neonDisconnectedExplicitly) return null;
  return getProviderNeonUrl() ?? getEnvNeonUrl();
}

export function getActiveNeonSource(): 'vault' | 'env' | 'none' {
  const envUrl = getEnvNeonUrl();
  if (global._neonPoolUrl) {
    return envUrl && global._neonPoolUrl === envUrl ? 'env' : 'vault';
  }
  if (global._neonDisconnectedExplicitly) return 'none';
  if (getProviderNeonUrl()) return 'vault';
  return envUrl ? 'env' : 'none';
}

/**
 * Dynamic check — ALWAYS reflects runtime Connect/Disconnect changes without restarting.
 */
export function isNeonDatabaseConfigured(): boolean {
  return Boolean(getActiveNeonUrl());
}

/**
 * Backward-compatible alias that dynamically checks the active Neon URL.
 */
export function isNeonConnectedConfigured(): boolean {
  return Boolean(getActiveNeonUrl());
}

function buildPool(connectionUrl: string): Pool {
  const validated = validateNeonConnectionUrl(connectionUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const pool = new Pool({
    connectionString: validated.url,
    ssl: validated.sslRequired ? { rejectUnauthorized: true } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 12000,
    allowExitOnIdle: true,
  });

  pool.on('error', (err) => {
    console.error('Unexpected error on idle Neon PostgreSQL client:', sanitizeDatabaseError(err));
  });
  return pool;
}

function createOfflineDbProxy(): NodePgDatabase<typeof schema> {
  const noOp = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    create: async (d?: { data?: unknown }) => d?.data ?? {},
    update: async (d?: { data?: unknown }) => d?.data ?? {},
    delete: async () => ({}),
  };
  return new Proxy({} as NodePgDatabase<typeof schema>, {
    get: (_, prop) =>
      prop === 'query' ? new Proxy({}, { get: () => noOp }) : async () => [],
  });
}

export const createPool = (): Pool | null => {
  const url = getActiveNeonUrl();
  if (!url) return null;
  if (!global._neonPool || global._neonPoolUrl !== url) {
    if (global._neonPool) {
      void global._neonPool.end().catch(() => undefined);
    }
    global._neonPool = buildPool(url);
    global._neonPoolUrl = url;
    global._neonDb = drizzle(global._neonPool, { schema });
    db = global._neonDb;
  }
  return global._neonPool;
};

/**
 * Always returns the live Drizzle DB handle matching the current Neon pool.
 */
export function getNeonDb(): NodePgDatabase<typeof schema> {
  const url = getActiveNeonUrl();
  if (!url) {
    return offlineDb;
  }
  if (!global._neonPool || global._neonPoolUrl !== url || !global._neonDb) {
    createPool();
  }
  return global._neonDb ?? offlineDb;
}

export function createEphemeralNeonPool(connectionUrl: string): Pool {
  return buildPool(connectionUrl);
}

/**
 * Dynamically rebinds or disconnects the Neon pool at runtime (no server restart required).
 */
export function reconfigureNeonPool(connectionUrl: string | null): void {
  const nextTrimmed = connectionUrl?.trim() || null;

  // Avoid tearing down a healthy pool when called repeatedly with the same URL
  if (nextTrimmed && global._neonPool && global._neonPoolUrl === nextTrimmed) {
    global._neonDisconnectedExplicitly = false;
    return;
  }

  if (global._neonPool) {
    void global._neonPool.end().catch(() => undefined);
    global._neonPool = undefined;
  }
  global._neonPoolUrl = undefined;
  global._neonDb = undefined;
  global._neonMigratedUrl = undefined;
  global._neonMigrationInFlight = undefined;

  if (nextTrimmed) {
    const validated = validateNeonConnectionUrl(nextTrimmed);
    if (!validated.ok) {
      throw new Error(validated.error);
    }
    global._neonDisconnectedExplicitly = false;
    global._neonPool = buildPool(validated.url);
    global._neonPoolUrl = validated.url;
    global._neonDb = drizzle(global._neonPool, { schema });
    db = global._neonDb;
  } else {
    global._neonDisconnectedExplicitly = true;
    db = offlineDb;
  }
}

/**
 * Automatically ensures v1 + v2 Neon schema migrations are applied once per active URL.
 * Safe and idempotent — never throws uncaught errors into offline fallback flows.
 */
export async function ensureNeonSchemaReady(): Promise<boolean> {
  const url = getActiveNeonUrl();
  if (!url) return false;
  if (global._neonMigratedUrl === url) return true;

  if (global._neonMigrationInFlight) {
    return global._neonMigrationInFlight;
  }

  const pool = createPool();
  if (!pool) return false;

  const task = (async () => {
    try {
      const inspection = await inspectNeonSchema(pool);
      if (inspection.upToDate) {
        global._neonMigratedUrl = url;
        return true;
      }
      await runNeonMigrations(pool);
      global._neonMigratedUrl = url;
      return true;
    } catch (err) {
      console.warn(
        '[JARVIS DB] Auto-migration deferred (local SQLite remains active):',
        sanitizeDatabaseError(err),
      );
      return false;
    } finally {
      global._neonMigrationInFlight = undefined;
    }
  })();

  global._neonMigrationInFlight = task;
  return task;
}

export async function checkNeonHealth(
  customUrl?: string,
  options?: { source?: 'vault' | 'env' | 'none' },
): Promise<NeonHealthStatus> {
  const checkedAtIso = new Date().toISOString();
  const targetUrl = customUrl ?? getActiveNeonUrl();
  const source = customUrl ? (options?.source ?? 'vault') : getActiveNeonSource();

  if (!targetUrl) {
    return {
      configured: false,
      connected: false,
      host: null,
      database: null,
      latencyMs: null,
      schemaVersion: null,
      expectedSchemaVersion: NEON_SCHEMA_VERSION,
      migrationUpToDate: false,
      tablesPresent: [],
      tablesMissing: [],
      error: null,
      checkedAtIso,
      source: 'none',
    };
  }

  const parsed = validateNeonConnectionUrl(targetUrl);
  if (!parsed.ok) {
    return {
      configured: true,
      connected: false,
      host: null,
      database: null,
      latencyMs: null,
      schemaVersion: null,
      expectedSchemaVersion: NEON_SCHEMA_VERSION,
      migrationUpToDate: false,
      tablesPresent: [],
      tablesMissing: [],
      error: parsed.error,
      checkedAtIso,
      source,
    };
  }

  const tempPool = customUrl ? buildPool(parsed.url) : createPool();
  if (!tempPool) {
    return {
      configured: false,
      connected: false,
      host: parsed.host,
      database: parsed.database,
      latencyMs: null,
      schemaVersion: null,
      expectedSchemaVersion: NEON_SCHEMA_VERSION,
      migrationUpToDate: false,
      tablesPresent: [],
      tablesMissing: [],
      error: 'Unable to initialize Neon connection pool.',
      checkedAtIso,
      source,
    };
  }

  const started = Date.now();
  try {
    await tempPool.query('SELECT 1');
    const inspection = await inspectNeonSchema(tempPool);

    return {
      configured: true,
      connected: true,
      host: parsed.host,
      database: parsed.database,
      latencyMs: Date.now() - started,
      schemaVersion: inspection.schemaVersion,
      expectedSchemaVersion: NEON_SCHEMA_VERSION,
      migrationUpToDate: inspection.upToDate,
      tablesPresent: inspection.presentTables,
      tablesMissing: inspection.missingTables,
      error: null,
      checkedAtIso,
      source,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      host: parsed.host,
      database: parsed.database,
      latencyMs: Date.now() - started,
      schemaVersion: null,
      expectedSchemaVersion: NEON_SCHEMA_VERSION,
      migrationUpToDate: false,
      tablesPresent: [],
      tablesMissing: [],
      error: sanitizeDatabaseError(err),
      checkedAtIso,
      source,
    };
  } finally {
    if (customUrl) {
      await tempPool.end().catch(() => undefined);
    }
  }
}

const offlineDb = createOfflineDbProxy();
let db: NodePgDatabase<typeof schema> = offlineDb;

if (getEnvNeonUrl()) {
  try {
    const pool = createPool();
    db = pool ? drizzle(pool, { schema }) : offlineDb;
  } catch (err) {
    console.warn(
      '[JARVIS DB] Neon pool initialization deferred — running offline with local SQLite:',
      sanitizeDatabaseError(err),
    );
    db = offlineDb;
  }
} else {
  console.warn(
    '[JARVIS DB] Neon PostgreSQL not configured — using persistent local SQLite storage.',
  );
}

/**
 * Legacy static export preserved for compatibility; prefer isNeonDatabaseConfigured().
 */
export const isDatabaseConfigured = Boolean(getActiveNeonUrl());

export { db };
