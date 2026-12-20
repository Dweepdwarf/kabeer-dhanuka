import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-p3-test-'));
process.env.SQLITE_DB_PATH = path.join(tmpDir, 'phase3.sqlite');
process.env.JARVIS_VAULT_PATH = path.join(tmpDir, 'vault.enc.json');
process.env.JARVIS_BRAIN_CONFIG_PATH = path.join(tmpDir, 'brains.json');
process.env.JARVIS_DISABLE_OLLAMA_PROBE = '1';

import {
  createP3Memory,
  getP3Memory,
  listP3Memories,
  resetPhase3SchemaMemo,
  setP3PrivateMode,
  tombstoneP3Memory,
  updateP3Memory,
  wipeP3UserData,
} from '../src/db/phase3Store.ts';
import { closeLocalSqliteDb } from '../src/db/sqliteStore.ts';
import { buildContextPrompt } from '../src/services/memory/contextBuilder.ts';
import { indexMemoryEmbedding, searchMemoriesSemantic } from '../src/services/memory/localEmbeddings.ts';
import { forgetLastMentionedMemory, runMemoryKeeperAfterTurn } from '../src/services/memory/memoryKeeper.ts';
import { scanForForbiddenSecrets } from '../src/services/memory/piiGuard.ts';
import { evaluatePrivacyGate } from '../src/services/memory/privacyRouter.ts';
import {
  InMemoryRemoteSyncAdapter,
  mergeMemoryRecords,
  registerCurrentDevice,
  revokeDeviceAndRotateVault,
  runMemorySync,
} from '../src/services/memory/syncEngineV2.ts';
import { evaluateDeterministicMath } from '../src/services/multiBrain/mathTool.ts';
import {
  getBrainUsageDashboard,
  recordBrainExecution,
  resetBrainRegistryCache,
  setPaidEscalationPolicy,
} from '../src/services/multiBrain/brains22.ts';
import { parseRouterJson, routeMessage } from '../src/services/multiBrain/taskRouter.ts';
import { chatOfflineLocal, getOfflineBrainMatrix, setOfflineMode } from '../src/services/offline/offlineManager.ts';
import { initializeVault } from '../src/services/encryptedVault.ts';

function resetDb() {
  closeLocalSqliteDb();
  resetPhase3SchemaMemo();
  if (fs.existsSync(process.env.SQLITE_DB_PATH!)) {
    fs.unlinkSync(process.env.SQLITE_DB_PATH!);
  }
}

test('Phase 3: sync conflict merges different fields and resolves same-field conflicts deterministically', () => {
  const baseTime = 1_700_000_000_000;
  const local = {
    id: 'mem-conflict-1',
    userId: 'u1',
    memoryType: 'fact' as const,
    layer: 'long_term' as const,
    content: 'Lives in Guwahati',
    summary: 'Lives in Guwahati',
    tags: ['city'],
    importance: 0.7,
    sourceConversationId: null,
    privacyLevel: 'personal' as const,
    deviceId: 'device-a',
    vectorClock: { 'device-a': 2, 'device-b': 1 },
    fieldTimestamps: { content: baseTime + 200, tags: baseTime + 100, importance: baseTime + 100 },
    tombstone: false,
    lastMentionedAtMs: baseTime + 200,
    createdAtMs: baseTime,
    updatedAtMs: baseTime + 200,
  };
  const remote = {
    ...local,
    content: 'Lives in Bengaluru',
    tags: ['city', 'relocated'],
    importance: 0.95,
    deviceId: 'device-b',
    vectorClock: { 'device-a': 1, 'device-b': 3 },
    fieldTimestamps: { content: baseTime + 150, tags: baseTime + 300, importance: baseTime + 100 },
    updatedAtMs: baseTime + 300,
  };

  const res = mergeMemoryRecords(local, remote);
  // Newer content on device-a wins
  assert.equal(res.merged.content, 'Lives in Guwahati');
  // Newer tags on device-b win
  assert.deepEqual(res.merged.tags, ['city', 'relocated']);
  // Exact tie on importance deterministically picks device-b > device-a
  assert.equal(res.merged.importance, 0.95);
  // Vector clock merges max per device
  assert.deepEqual(res.merged.vectorClock, { 'device-a': 2, 'device-b': 3 });
  assert.ok(res.conflictsResolved >= 2);
});

test('Phase 3: tombstone delete, forget-last, and wipe clear both local SQLite and remote adapter', async () => {
  resetDb();
  const adapter = new InMemoryRemoteSyncAdapter();
  const m1 = createP3Memory({ userId: 'u-del', memoryType: 'fact', content: 'Favorite tea is Assam orthodox', deviceId: 'dev-a' });
  const m2 = createP3Memory({ userId: 'u-del', memoryType: 'preference', content: 'Prefers dark mode everywhere', deviceId: 'dev-a' });
  await indexMemoryEmbedding(m1);
  await indexMemoryEmbedding(m2);

  const push1 = await runMemorySync({ userId: 'u-del', adapter, fullPull: true });
  assert.equal(push1.ok, true);
  assert.equal(adapter.snapshot('u-del').filter((m) => !m.tombstone).length, 2);

  // Explicit tombstone delete propagates to remote adapter
  tombstoneP3Memory('u-del', m1.id, 'dev-a');
  await runMemorySync({ userId: 'u-del', adapter, fullPull: true });
  assert.equal(adapter.snapshot('u-del').find((m) => m.id === m1.id)?.tombstone, true);
  assert.equal(getP3Memory('u-del', m1.id, false), null);

  // "Forget that" deletes last-mentioned memory
  const forgotten = forgetLastMentionedMemory('u-del', 'dev-a');
  assert.equal(forgotten.deleted?.id, m2.id);
  await runMemorySync({ userId: 'u-del', adapter, fullPull: true });
  assert.equal(adapter.snapshot('u-del').filter((m) => !m.tombstone).length, 0);

  // Wipe clears both local SQLite and adapter
  createP3Memory({ userId: 'u-del', memoryType: 'task', content: 'Finish Phase 3 benchmarks' });
  wipeP3UserData('u-del');
  await adapter.wipeUser('u-del');
  assert.equal(listP3Memories({ userId: 'u-del' }).length, 0);
  assert.equal(adapter.snapshot('u-del').length, 0);
});

test('Phase 3: offline/online flip mid-conversation remembers fact and syncs on reconnect', async () => {
  resetDb();
  const adapter = new InMemoryRemoteSyncAdapter();

  // Save a fact while online
  const kept = await runMemoryKeeperAfterTurn({
    userId: 'u-flip',
    userMessage: 'Remember that my thesis topic is cognitive load in bilingual students',
    deviceId: 'laptop-1',
  });
  assert.equal(kept.saved.length, 1);

  // Switch offline
  const off = setOfflineMode({ manualOffline: true, source: 'voice' });
  assert.equal(off.effectiveOffline, true);

  // Ask about it while offline — answers from local SQLite + embeddings
  const offlineAns = await chatOfflineLocal({
    userId: 'u-flip',
    query: 'What is my thesis topic?',
  });
  assert.match(offlineAns.reply, /cognitive load/i);
  assert.ok(offlineAns.memoryHits >= 1);

  // Go back online and sync to remote adapter (second device sees it)
  setOfflineMode({ manualOffline: false, source: 'voice' });
  const syncRes = await runMemorySync({ userId: 'u-flip', adapter, fullPull: true });
  assert.equal(syncRes.ok, true);
  assert.ok(adapter.snapshot('u-flip').some((m) => /cognitive load/i.test(m.content)));
});

test('Phase 3: local semantic memory retrieval over 220 memories completes under 50 ms', async () => {
  resetDb();
  const userId = 'u-bench';
  for (let i = 0; i < 219; i += 1) {
    const m = createP3Memory({
      userId,
      memoryType: 'fact',
      content: `Routine study note number ${i} covering distributed caching and database indexing strategies`,
      tags: ['note', `n${i}`],
    });
    await indexMemoryEmbedding(m, false);
  }
  const needle = createP3Memory({
    userId,
    memoryType: 'preference',
    content: 'Prefers ultra-concise metallic Ultron voice cadence with zero filler',
    tags: ['voice', 'ultron'],
  });
  await indexMemoryEmbedding(needle, false);

  const search = await searchMemoriesSemantic({
    userId,
    query: 'What voice cadence do I prefer?',
    topK: 5,
    allowOllama: false,
  });
  console.log(`[BENCHMARK] semantic_search_220_memories_ms=${search.latencyMs}`);
  assert.ok(search.latencyMs < 50, `Expected < 50 ms, got ${search.latencyMs} ms`);
  assert.equal(search.hits[0]?.memory.id, needle.id);
});

test('Phase 3: PII guard blocks passwords/cards/IDs and privacy router blocks hosted private calls', async () => {
  resetDb();
  assert.equal(scanForForbiddenSecrets('my password is SuperSecret99!').blocked, true);
  assert.equal(scanForForbiddenSecrets('card number 4532 0151 1283 0366').blocked, true);
  assert.equal(scanForForbiddenSecrets('SSN is 123-45-6789').blocked, true);
  assert.equal(scanForForbiddenSecrets('Aadhaar number 2345 6789 0123').blocked, true);

  const blockedTurn = await runMemoryKeeperAfterTurn({
    userId: 'u-priv',
    userMessage: 'Remember my password is DontStoreThis123',
  });
  assert.equal(blockedTurn.saved.length, 0);
  assert.ok(blockedTurn.blockedSecrets.length >= 1);

  // Private mode saves nothing
  setP3PrivateMode('u-priv', true);
  const privTurn = await runMemoryKeeperAfterTurn({
    userId: 'u-priv',
    userMessage: 'My favorite city is Tokyo',
  });
  assert.equal(privTurn.skippedPrivateMode, true);
  assert.equal(privTurn.saved.length, 0);
  setP3PrivateMode('u-priv', false);

  // Privacy gate blocks hosted call for private payload without approval
  const gateBlocked = evaluatePrivacyGate({
    userId: 'u-priv',
    prompt: 'Check my bank account balance and doctor report',
    targetIsHosted: true,
    privateApproved: false,
  });
  assert.equal(gateBlocked.blocked, true);
  assert.equal(gateBlocked.allowHosted, false);

  const gateAllowed = evaluatePrivacyGate({
    userId: 'u-priv',
    prompt: 'Check my bank account balance and doctor report',
    targetIsHosted: true,
    privateApproved: true,
  });
  assert.equal(gateAllowed.blocked, false);
  assert.equal(gateAllowed.allowHosted, true);
});

test('Phase 3: context builder enforces hard token budget per brain', async () => {
  resetDb();
  for (let i = 0; i < 20; i += 1) {
    const m = createP3Memory({
      userId: 'u-ctx',
      memoryType: 'fact',
      content: `Long architecture fact ${i}: `.repeat(12),
    });
    await indexMemoryEmbedding(m, false);
  }
  const ctx = await buildContextPrompt({
    brainId: 'router',
    query: 'architecture fact',
    userId: 'u-ctx',
    tokenBudget: 320,
  });
  assert.ok(ctx.estimatedTokens <= ctx.tokenBudget);
  assert.ok(ctx.retrievalMs < 50);
});

test('Phase 3: revoking a device rotates the vault master key fingerprint', () => {
  resetDb();
  const init = initializeVault({
    openRouterApiKey: 'sk-or-v1-test-placeholder-only',
    neonDatabaseUrl: 'postgresql://user:pass@example.neon.tech/db',
  });
  const oldFp = init.status.keyFingerprint;
  registerCurrentDevice('u-dev', 'laptop-old', 'Old Laptop', 'win32');
  const res = revokeDeviceAndRotateVault('u-dev', 'laptop-old');
  assert.equal(res.revokedDevice?.revoked, true);
  assert.equal(res.vaultRotated, true);
  assert.notEqual(res.newKeyFingerprint, oldFp);
});

test('Phase 3.5: router returns strict JSON shape across 22 brains, deterministic math, and $0 policy', async () => {
  resetBrainRegistryCache();
  const parsed = parseRouterJson(
    '```json\n{"task":"research_and_analysis","brain":"researcher","confidence":0.94,"fallback":"deep_reasoner","chain":["researcher","psychologist","writer"],"privacy":"public","online_required":true,"escalation":false}\n```',
  );
  assert.ok(parsed);
  assert.equal(parsed.brain, 'researcher');
  assert.deepEqual(parsed.chain, ['researcher', 'psychologist', 'writer']);
  assert.equal(parsed.online_required, true);
  assert.equal(parsed.escalation, false);

  const psychRoute = await routeMessage({
    message: 'Research cognitive bias in psychology and write a short report',
    useLlmRouter: false,
  });
  assert.equal(psychRoute.brain, 'psychologist');
  assert.ok(psychRoute.chain.includes('researcher'));

  const socRoute = await routeMessage({
    message: 'Explain Durkheim social stratification theory',
    useLlmRouter: false,
  });
  assert.equal(socRoute.brain, 'sociologist');

  const math = evaluateDeterministicMath('What is (25 + 15) * 3 - 20?');
  assert.equal(math?.value, 100);

  const pct = evaluateDeterministicMath('Calculate 15% of 240');
  assert.equal(pct?.value, 36);

  setPaidEscalationPolicy(false, 0);
  recordBrainExecution({ brainId: 'fast_chat', modelId: 'nvidia/nemotron-3.5-lightning:free', tier: 'free', latencyMs: 140, ok: true });
  const dash = getBrainUsageDashboard();
  assert.equal(dash.paidEscalationEnabled, false);
  assert.equal(dash.spendCapUsd, 0);
  assert.ok(dash.usage.freeRequests >= 1);

  const matrix = await getOfflineBrainMatrix();
  assert.equal(matrix.brains.length, 22);
  console.log('[HARDWARE]', JSON.stringify(matrix.hardware));
});
