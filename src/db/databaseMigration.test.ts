import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  sanitizeDatabaseError,
  validateNeonConnectionUrl,
} from './index.ts';
import {
  closeLocalSqliteDb,
  exportLocalBackup,
  getLocalRecord,
  getLocalSqliteDb,
  getLocalSqliteStatus,
  restoreLocalBackup,
  upsertLocalRecord,
} from './sqliteStore.ts';
import { maskSecretKey } from '../services/credentialStore.ts';
import {
  runSyncCycle,
  type CloudSyncRecord,
  type ICloudSyncAdapter,
} from '../services/syncEngine.ts';

class InMemoryCloudAdapter implements ICloudSyncAdapter {
  rows = new Map<string, CloudSyncRecord>();
  failNextUpsert = false;

  private key(scope: string, type: string, id: string) {
    return `${scope}:${type}:${id}`;
  }

  async ensureReady(): Promise<void> {}

  async fetchRecord(scopeKey: string, recordType: CloudSyncRecord['recordType'], recordId: string) {
    return this.rows.get(this.key(scopeKey, recordType, recordId)) ?? null;
  }

  async upsertRecord(scopeKey: string, record: CloudSyncRecord): Promise<void> {
    if (this.failNextUpsert) {
      this.failNextUpsert = false;
      throw new Error('Simulated network outage');
    }
    this.rows.set(this.key(scopeKey, record.recordType, record.recordId), {
      ...record,
      payload: { ...record.payload },
    });
  }

  async listAllForScope(scopeKey: string): Promise<CloudSyncRecord[]> {
    const prefix = `${scopeKey}:`;
    return Array.from(this.rows.entries())
      .filter(([k]) => k.startsWith(prefix))
      .map(([, v]) => ({ ...v, payload: { ...v.payload } }));
  }

  async updateSyncState(): Promise<void> {}
}

test('validateNeonConnectionUrl and maskSecretKey protect database credentials', () => {
  const valid = validateNeonConnectionUrl(
    'postgresql://jarvis_user:SuperSecretPass@ep-sample-123.us-east-2.aws.neon.tech/neondb?sslmode=require',
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.sslRequired, true);
    assert.equal(valid.database, 'neondb');
  }

  const invalid = validateNeonConnectionUrl('http://not-postgres.example.com/db');
  assert.equal(invalid.ok, false);

  const masked = maskSecretKey(
    'postgresql://jarvis_user:SuperSecretPass@ep-sample-123.us-east-2.aws.neon.tech/neondb?sslmode=require',
  );
  assert.equal(masked.includes('SuperSecretPass'), false);
  assert.match(masked, /••••/);

  const sanitized = sanitizeDatabaseError(
    new Error('connect failed for postgresql://admin:mysecret@host.neon.tech/neondb'),
  );
  assert.equal(sanitized.includes('mysecret'), false);
});

test('local SQLite persists offline across restarts, syncs, prevents duplicates, resolves conflicts, recovers failures, and backs up safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-sqlite-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const prevEnv = process.env.SQLITE_DB_PATH;
  process.env.SQLITE_DB_PATH = dbPath;
  const scope = 'test_scope_migration';

  try {
    closeLocalSqliteDb();
    getLocalSqliteDb(dbPath);

    // 1. Offline local write
    upsertLocalRecord({
      scopeKey: scope,
      recordType: 'memory',
      recordId: 'mem-1',
      title: 'Workstation',
      keywords: 'windows rtx',
      payload: { title: 'Workstation', content: 'Windows 11 + RTX 3050' },
      updatedAtMs: 1000,
    });

    // 2. Simulate full server restart (close + reopen same disk file)
    closeLocalSqliteDb();
    getLocalSqliteDb(dbPath);
    const survived = getLocalRecord(scope, 'memory', 'mem-1');
    assert.ok(survived);
    assert.equal(survived.payload.content, 'Windows 11 + RTX 3050');
    assert.equal(survived.syncStatus, 'pending');

    // 3. New record syncs cleanly to cloud adapter
    const cloud = new InMemoryCloudAdapter();
    const firstSync = await runSyncCycle(scope, cloud);
    assert.equal(firstSync.ok, true);
    assert.equal(firstSync.pushed, 1);
    assert.equal(cloud.rows.size, 1);
    assert.equal(getLocalRecord(scope, 'memory', 'mem-1')?.syncStatus, 'synced');

    // 4. Duplicate prevention on repeated sync
    const dupSync = await runSyncCycle(scope, cloud);
    assert.equal(dupSync.ok, true);
    assert.equal(dupSync.pushed, 0);
    assert.equal(cloud.rows.size, 1);

    // 5. Modified record syncs cleanly
    upsertLocalRecord({
      scopeKey: scope,
      recordType: 'memory',
      recordId: 'mem-1',
      title: 'Workstation',
      keywords: 'windows rtx neon',
      payload: { title: 'Workstation', content: 'Windows 11 + RTX 3050 + Neon' },
      updatedAtMs: 2000,
    });
    const modSync = await runSyncCycle(scope, cloud);
    assert.equal(modSync.ok, true);
    assert.equal(modSync.pushed, 1);
    assert.equal(cloud.rows.size, 1);

    // 6. Conflict safety: newer cloud record wins without losing newer data
    await cloud.upsertRecord(scope, {
      recordType: 'memory',
      recordId: 'mem-1',
      payload: { title: 'Workstation', content: 'Newer cloud value' },
      version: 5,
      updatedAtMs: 5000,
      deleted: false,
    });
    upsertLocalRecord({
      scopeKey: scope,
      recordType: 'memory',
      recordId: 'mem-1',
      payload: { title: 'Workstation', content: 'Stale local edit' },
      updatedAtMs: 3000,
    });
    const conflictSync = await runSyncCycle(scope, cloud);
    assert.equal(conflictSync.ok, true);
    assert.ok(conflictSync.pulled >= 1);
    assert.equal(getLocalRecord(scope, 'memory', 'mem-1')?.payload.content, 'Newer cloud value');

    // 7. Equal-timestamp divergence is flagged as conflict (neither copy discarded)
    await cloud.upsertRecord(scope, {
      recordType: 'memory',
      recordId: 'mem-conflict',
      payload: { title: 'Conflict test', content: 'Cloud side' },
      version: 1,
      updatedAtMs: 7000,
      deleted: false,
    });
    upsertLocalRecord({
      scopeKey: scope,
      recordType: 'memory',
      recordId: 'mem-conflict',
      payload: { title: 'Conflict test', content: 'Local side' },
      updatedAtMs: 7000,
    });
    const eqSync = await runSyncCycle(scope, cloud);
    assert.equal(eqSync.conflicts, 1);
    assert.equal(getLocalRecord(scope, 'memory', 'mem-conflict')?.syncStatus, 'conflict');
    assert.equal(getLocalRecord(scope, 'memory', 'mem-conflict')?.payload.content, 'Local side');

    // 8. Failed sync preserves local record and recovers on retry
    upsertLocalRecord({
      scopeKey: scope,
      recordType: 'memory',
      recordId: 'mem-retry',
      payload: { title: 'Retry note', content: 'Must never be deleted on failure' },
      updatedAtMs: 8000,
    });
    cloud.failNextUpsert = true;
    const failedSync = await runSyncCycle(scope, cloud);
    assert.equal(failedSync.ok, false);
    assert.equal(failedSync.failed, 1);
    const localAfterFail = getLocalRecord(scope, 'memory', 'mem-retry');
    assert.ok(localAfterFail);
    assert.equal(localAfterFail.syncStatus, 'failed');
    assert.equal(localAfterFail.payload.content, 'Must never be deleted on failure');

    const recoveredSync = await runSyncCycle(scope, cloud);
    assert.equal(recoveredSync.ok, true);
    assert.equal(recoveredSync.pushed, 1);
    assert.equal(getLocalRecord(scope, 'memory', 'mem-retry')?.syncStatus, 'synced');

    // 9. Backup & conflict-safe restore skips older records
    const backup = exportLocalBackup(scope);
    assert.equal(backup.format, 'jarvis-local-backup');
    assert.ok(backup.records.length >= 3);

    upsertLocalRecord({
      scopeKey: scope,
      recordType: 'memory',
      recordId: 'mem-retry',
      payload: { title: 'Retry note', content: 'Newer after backup' },
      updatedAtMs: 9999,
    });
    const restoreRes = restoreLocalBackup(scope, backup);
    assert.ok(restoreRes.skippedOlder >= 1);
    assert.equal(
      getLocalRecord(scope, 'memory', 'mem-retry')?.payload.content,
      'Newer after backup',
    );

    const status = getLocalSqliteStatus(scope);
    assert.equal(status.persistent, true);
    assert.ok(status.totalRecords >= 3);
  } finally {
    closeLocalSqliteDb();
    if (prevEnv === undefined) {
      delete process.env.SQLITE_DB_PATH;
    } else {
      process.env.SQLITE_DB_PATH = prevEnv;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
