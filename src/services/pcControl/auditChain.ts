/**
 * JARVIS Phase 4 — Append-Only, Tamper-Evident Audit Log (SHA-256 Hash Chain).
 *
 * Every action records: seq, timestamp, brain, actionId, tier, decision,
 * inputs, result, optional undo handle, prevHash, and SHA-256 entryHash.
 * Any modification or deletion breaks the chain and is caught by verifyAuditChain().
 */

import crypto from 'node:crypto';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import type { RiskTier } from './policyEngine.ts';

export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export interface AuditUndoHandle {
  kind: string;
  label: string;
  data: Record<string, unknown>;
}

export interface HashChainAuditEntry {
  seq: number;
  prevHash: string;
  entryHash: string;
  timestampIso: string;
  brain: string;
  actionId: string;
  tier: RiskTier;
  decision: 'executed' | 'awaiting_confirm' | 'blocked' | 'undone' | 'failed' | 'killed';
  inputs: Record<string, unknown>;
  resultSummary: string;
  undoHandle: AuditUndoHandle | null;
  undone: boolean;
}

export type UndoExecutor = (data: Record<string, unknown>) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };

const undoExecutors = new Map<string, UndoExecutor>();
let chainReadyDb: object | null = null;

export function registerUndoExecutor(kind: string, fn: UndoExecutor): void {
  undoExecutors.set(kind, fn);
}

function ensureAuditTable(): void {
  const db = getLocalSqliteDb();
  if (chainReadyDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS p4_audit_chain (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      prev_hash TEXT NOT NULL,
      entry_hash TEXT NOT NULL,
      timestamp_iso TEXT NOT NULL,
      brain TEXT NOT NULL,
      action_id TEXT NOT NULL,
      tier TEXT NOT NULL,
      decision TEXT NOT NULL,
      inputs_json TEXT NOT NULL,
      result_summary TEXT NOT NULL,
      undo_handle_json TEXT,
      undone INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_p4_audit_action ON p4_audit_chain (action_id, seq DESC);
  `);
  chainReadyDb = db;
}

export function resetAuditChainMemo(): void {
  chainReadyDb = null;
}

function computeEntryHash(fields: {
  prevHash: string;
  timestampIso: string;
  brain: string;
  actionId: string;
  tier: string;
  decision: string;
  inputsJson: string;
  resultSummary: string;
  undoHandleJson: string | null;
}): string {
  const canonical = [
    fields.prevHash,
    fields.timestampIso,
    fields.brain,
    fields.actionId,
    fields.tier,
    fields.decision,
    fields.inputsJson,
    fields.resultSummary,
    fields.undoHandleJson ?? '',
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function redactInputs(inputs: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(inputs)) {
    if (/key|token|secret|password|authorization|neon|dsn|credential/i.test(k)) {
      clean[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      clean[k] = v.replace(/sk-or-v1-[a-zA-Z0-9_-]+/g, '[REDACTED_KEY]').slice(0, 600);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function appendAuditChainEntry(input: {
  brain: string;
  actionId: string;
  tier: RiskTier;
  decision: HashChainAuditEntry['decision'];
  inputs?: Record<string, unknown>;
  resultSummary: string;
  undoHandle?: AuditUndoHandle | null;
}): HashChainAuditEntry {
  ensureAuditTable();
  const db = getLocalSqliteDb();

  const lastRow = db.prepare('SELECT entry_hash FROM p4_audit_chain ORDER BY seq DESC LIMIT 1').get() as
    | { entry_hash: string }
    | undefined;
  const prevHash = lastRow?.entry_hash ?? AUDIT_GENESIS_HASH;
  const timestampIso = new Date().toISOString();
  const safeInputs = redactInputs(input.inputs ?? {});
  const inputsJson = JSON.stringify(safeInputs);
  const undoHandleJson = input.undoHandle ? JSON.stringify(input.undoHandle) : null;
  const resultSummary = input.resultSummary.slice(0, 500);
  const entryHash = computeEntryHash({
    prevHash,
    timestampIso,
    brain: input.brain,
    actionId: input.actionId,
    tier: input.tier,
    decision: input.decision,
    inputsJson,
    resultSummary,
    undoHandleJson,
  });

  const info = db.prepare(`
    INSERT INTO p4_audit_chain (
      prev_hash, entry_hash, timestamp_iso, brain, action_id, tier, decision,
      inputs_json, result_summary, undo_handle_json, undone
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `).run(
    prevHash,
    entryHash,
    timestampIso,
    input.brain.slice(0, 64),
    input.actionId.slice(0, 80),
    input.tier,
    input.decision,
    inputsJson,
    resultSummary,
    undoHandleJson,
  );

  return {
    seq: Number(info.lastInsertRowid),
    prevHash,
    entryHash,
    timestampIso,
    brain: input.brain,
    actionId: input.actionId,
    tier: input.tier,
    decision: input.decision,
    inputs: safeInputs,
    resultSummary,
    undoHandle: input.undoHandle ?? null,
    undone: false,
  };
}

function mapRow(row: Record<string, unknown>): HashChainAuditEntry {
  let inputs: Record<string, unknown> = {};
  let undoHandle: AuditUndoHandle | null = null;
  try {
    inputs = JSON.parse(String(row.inputs_json ?? '{}'));
  } catch {
    inputs = {};
  }
  try {
    if (row.undo_handle_json) undoHandle = JSON.parse(String(row.undo_handle_json));
  } catch {
    undoHandle = null;
  }
  return {
    seq: Number(row.seq),
    prevHash: String(row.prev_hash),
    entryHash: String(row.entry_hash),
    timestampIso: String(row.timestamp_iso),
    brain: String(row.brain),
    actionId: String(row.action_id),
    tier: String(row.tier) as RiskTier,
    decision: String(row.decision) as HashChainAuditEntry['decision'],
    inputs,
    resultSummary: String(row.result_summary),
    undoHandle,
    undone: Boolean(row.undone),
  };
}

export function listAuditChainEntries(filter?: {
  tier?: RiskTier;
  actionId?: string;
  decision?: HashChainAuditEntry['decision'];
  limit?: number;
}): HashChainAuditEntry[] {
  ensureAuditTable();
  const db = getLocalSqliteDb();
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter?.tier) {
    where.push('tier = ?');
    params.push(filter.tier);
  }
  if (filter?.actionId) {
    where.push('action_id LIKE ?');
    params.push(`%${filter.actionId}%`);
  }
  if (filter?.decision) {
    where.push('decision = ?');
    params.push(filter.decision);
  }
  const limit = Math.max(1, Math.min(300, filter?.limit ?? 80));
  params.push(limit);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM p4_audit_chain ${clause} ORDER BY seq DESC LIMIT ?`)
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapRow);
}

export function verifyAuditChain(): {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq: number | null;
  reason: string | null;
} {
  ensureAuditTable();
  const db = getLocalSqliteDb();
  const rows = db.prepare('SELECT * FROM p4_audit_chain ORDER BY seq ASC').all() as Array<Record<string, unknown>>;
  let expectedPrev = AUDIT_GENESIS_HASH;

  for (const row of rows) {
    const seq = Number(row.seq);
    const prevHash = String(row.prev_hash);
    if (prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: seq,
        brokenAtSeq: seq,
        reason: `Broken chain link at seq #${seq}: prevHash mismatch.`,
      };
    }
    const recomputed = computeEntryHash({
      prevHash,
      timestampIso: String(row.timestamp_iso),
      brain: String(row.brain),
      actionId: String(row.action_id),
      tier: String(row.tier),
      decision: String(row.decision),
      inputsJson: String(row.inputs_json),
      resultSummary: String(row.result_summary),
      undoHandleJson: row.undo_handle_json == null ? null : String(row.undo_handle_json),
    });
    if (recomputed !== String(row.entry_hash)) {
      return {
        valid: false,
        checkedCount: seq,
        brokenAtSeq: seq,
        reason: `Tampered payload detected at seq #${seq}: hash mismatch.`,
      };
    }
    expectedPrev = recomputed;
  }

  return { valid: true, checkedCount: rows.length, brokenAtSeq: null, reason: null };
}

export async function undoAuditEntry(seq: number): Promise<{
  ok: boolean;
  message: string;
  undoAuditSeq?: number;
}> {
  ensureAuditTable();
  const db = getLocalSqliteDb();
  const row = db.prepare('SELECT * FROM p4_audit_chain WHERE seq = ?').get(seq) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, message: `Audit entry #${seq} not found.` };
  const entry = mapRow(row);
  if (entry.undone) return { ok: false, message: `Action #${seq} was already undone.` };
  if (!entry.undoHandle) return { ok: false, message: `Action #${seq} is not reversible.` };

  const executor = undoExecutors.get(entry.undoHandle.kind);
  if (!executor) {
    return { ok: false, message: `No undo handler registered for "${entry.undoHandle.kind}".` };
  }

  const res = await executor(entry.undoHandle.data);
  if (!res.ok) return res;

  db.prepare('UPDATE p4_audit_chain SET undone = 1 WHERE seq = ?').run(seq);
  const appended = appendAuditChainEntry({
    brain: 'pc_operator',
    actionId: `undo:${entry.actionId}`,
    tier: 'SAFE',
    decision: 'undone',
    inputs: { undoneSeq: seq, handleKind: entry.undoHandle.kind },
    resultSummary: res.message,
  });
  return { ok: true, message: res.message, undoAuditSeq: appended.seq };
}
