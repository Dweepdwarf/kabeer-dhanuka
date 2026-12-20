/**
 * Phase 5 Cross-App Workflow Engine (SQLite persisted with parameterized queries).
 *
 * Triggers: email | schedule | new_file | instagram_dm
 * Actions:  save_attachment_drive | add_calendar_reminder | notify | draft_reply
 * Features: per-workflow permissions, dry-run simulator, prompt-injection scan, audit log.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { scanForPromptInjection } from './untrustedContentGuard.ts';

export type WorkflowTriggerType = 'email' | 'schedule' | 'new_file' | 'instagram_dm';
export type WorkflowActionType = 'save_attachment_drive' | 'add_calendar_reminder' | 'notify' | 'draft_reply';

export interface WorkflowPermissions {
  canReadEmail: boolean;
  canReadInstagramDm: boolean;
  canWriteDrive: boolean;
  canWriteCalendar: boolean;
  canDraftReply: boolean;
  canNotify: boolean;
}

export interface WorkflowActionSpec {
  type: WorkflowActionType;
  label: string;
  config?: Record<string, string>;
}

export interface WorkflowRecord {
  id: string;
  scopeKey: string;
  name: string;
  enabled: boolean;
  triggerType: WorkflowTriggerType;
  triggerFilter: string;
  actions: WorkflowActionSpec[];
  permissions: WorkflowPermissions;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ScheduledInstagramPost {
  id: string;
  scopeKey: string;
  mediaType: 'IMAGE' | 'REELS' | 'STORIES';
  mediaUrl: string;
  caption: string;
  scheduledForIso: string;
  status: 'pending_confirm' | 'scheduled' | 'published' | 'cancelled';
  createdAtIso: string;
}

export interface WorkflowDryRunStep {
  step: number;
  action: WorkflowActionType;
  allowed: boolean;
  requiresConfirmation: boolean;
  detail: string;
}

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dir = path.resolve(process.cwd(), '.data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dbPath = path.join(dir, 'phase5.db');
  dbInstance = new DatabaseSync(dbPath);
  dbInstance.exec(`
    CREATE TABLE IF NOT EXISTS phase5_workflows (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      trigger_filter TEXT NOT NULL DEFAULT '',
      actions_json TEXT NOT NULL,
      permissions_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS phase5_audit (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      privacy_badge TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS phase5_ig_schedule (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      media_type TEXT NOT NULL,
      media_url TEXT NOT NULL,
      caption TEXT NOT NULL,
      scheduled_for TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return dbInstance;
}

export function logPhase5Audit(
  scopeKey: string,
  eventType: string,
  summary: string,
  privacyBadge = 'Local only — stays on device',
): void {
  const db = getDb();
  const stmt = db.prepare(
    'INSERT INTO phase5_audit (id, scope_key, event_type, summary, privacy_badge, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  stmt.run(crypto.randomUUID(), scopeKey, eventType.slice(0, 80), summary.slice(0, 400), privacyBadge.slice(0, 120), new Date().toISOString());
}

export function listPhase5Audit(scopeKey: string, limit = 30) {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, event_type, summary, privacy_badge, created_at FROM phase5_audit WHERE scope_key = ? ORDER BY created_at DESC LIMIT ?')
    .all(scopeKey, Math.max(1, Math.min(100, limit))) as Array<{
    id: string;
    event_type: string;
    summary: string;
    privacy_badge: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    eventType: r.event_type,
    summary: r.summary,
    privacyBadge: r.privacy_badge,
    createdAtIso: r.created_at,
  }));
}

export function listWorkflows(scopeKey: string): WorkflowRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM phase5_workflows WHERE scope_key = ? ORDER BY updated_at DESC')
    .all(scopeKey) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    scopeKey: String(r.scope_key),
    name: String(r.name),
    enabled: Number(r.enabled) === 1,
    triggerType: String(r.trigger_type) as WorkflowTriggerType,
    triggerFilter: String(r.trigger_filter ?? ''),
    actions: JSON.parse(String(r.actions_json ?? '[]')) as WorkflowActionSpec[],
    permissions: JSON.parse(String(r.permissions_json ?? '{}')) as WorkflowPermissions,
    createdAtIso: String(r.created_at),
    updatedAtIso: String(r.updated_at),
  }));
}

export function createWorkflow(
  scopeKey: string,
  input: {
    name: string;
    triggerType: WorkflowTriggerType;
    triggerFilter: string;
    actions: WorkflowActionSpec[];
    permissions: WorkflowPermissions;
  },
): WorkflowRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO phase5_workflows (id, scope_key, name, enabled, trigger_type, trigger_filter, actions_json, permissions_json, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    scopeKey,
    input.name.trim().slice(0, 120),
    input.triggerType,
    input.triggerFilter.trim().slice(0, 200),
    JSON.stringify(input.actions),
    JSON.stringify(input.permissions),
    now,
    now,
  );
  logPhase5Audit(scopeKey, 'workflow_created', `Created workflow "${input.name.trim()}"`);
  return {
    id,
    scopeKey,
    name: input.name.trim().slice(0, 120),
    enabled: true,
    triggerType: input.triggerType,
    triggerFilter: input.triggerFilter.trim().slice(0, 200),
    actions: input.actions,
    permissions: input.permissions,
    createdAtIso: now,
    updatedAtIso: now,
  };
}

export function deleteWorkflow(scopeKey: string, id: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM phase5_workflows WHERE id = ? AND scope_key = ?').run(id, scopeKey);
  if (res.changes > 0) logPhase5Audit(scopeKey, 'workflow_deleted', `Deleted workflow ${id}`);
  return res.changes > 0;
}

export function dryRunWorkflow(
  workflow: WorkflowRecord,
  samplePayload: { text?: string; sender?: string; subject?: string },
): {
  ok: boolean;
  wouldRun: boolean;
  injectionFlagged: boolean;
  injectionWarnings: string[];
  steps: WorkflowDryRunStep[];
} {
  const scan = scanForPromptInjection(`${samplePayload.subject ?? ''}\n${samplePayload.text ?? ''}`);
  const filter = workflow.triggerFilter.trim().toLowerCase();
  const haystack = `${samplePayload.subject ?? ''} ${samplePayload.text ?? ''} ${samplePayload.sender ?? ''}`.toLowerCase();
  const matchesFilter = !filter || haystack.includes(filter);

  const steps: WorkflowDryRunStep[] = workflow.actions.map((action, idx) => {
    let allowed = false;
    let requiresConfirmation = true;
    let detail = '';

    if (action.type === 'save_attachment_drive') {
      allowed = workflow.permissions.canWriteDrive;
      detail = allowed
        ? 'Would save matched attachment to Google Drive (dry-run; no file written).'
        : 'Blocked: workflow does not have Drive write permission.';
    } else if (action.type === 'add_calendar_reminder') {
      allowed = workflow.permissions.canWriteCalendar;
      detail = allowed
        ? 'Would check Calendar for conflicts and prepare a reminder preview (dry-run).'
        : 'Blocked: workflow does not have Calendar write permission.';
    } else if (action.type === 'draft_reply') {
      allowed = workflow.permissions.canDraftReply;
      detail = allowed
        ? 'Would draft a reply locally in your learned tone; NEVER auto-sends.'
        : 'Blocked: workflow does not have draft permission.';
    } else if (action.type === 'notify') {
      allowed = workflow.permissions.canNotify;
      requiresConfirmation = false;
      detail = allowed ? 'Would show local in-app & spoken notification.' : 'Blocked: notifications disabled.';
    }

    return {
      step: idx + 1,
      action: action.type,
      allowed,
      requiresConfirmation,
      detail,
    };
  });

  return {
    ok: true,
    wouldRun: workflow.enabled && matchesFilter && !scan.flagged,
    injectionFlagged: scan.flagged,
    injectionWarnings: scan.findings.map((f) => f.label),
    steps,
  };
}

export function listScheduledInstagramPosts(scopeKey: string): ScheduledInstagramPost[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM phase5_ig_schedule WHERE scope_key = ? ORDER BY scheduled_for ASC')
    .all(scopeKey) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    scopeKey: String(r.scope_key),
    mediaType: String(r.media_type) as ScheduledInstagramPost['mediaType'],
    mediaUrl: String(r.media_url),
    caption: String(r.caption),
    scheduledForIso: String(r.scheduled_for),
    status: String(r.status) as ScheduledInstagramPost['status'],
    createdAtIso: String(r.created_at),
  }));
}

export function scheduleInstagramPost(
  scopeKey: string,
  params: { mediaType: 'IMAGE' | 'REELS' | 'STORIES'; mediaUrl: string; caption: string; scheduledForIso: string },
): ScheduledInstagramPost {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO phase5_ig_schedule (id, scope_key, media_type, media_url, caption, scheduled_for, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, scopeKey, params.mediaType, params.mediaUrl.trim(), params.caption.trim(), params.scheduledForIso, 'scheduled', now);
  logPhase5Audit(scopeKey, 'instagram_scheduled', `Scheduled ${params.mediaType} post for ${params.scheduledForIso}`);
  return {
    id,
    scopeKey,
    mediaType: params.mediaType,
    mediaUrl: params.mediaUrl.trim(),
    caption: params.caption.trim(),
    scheduledForIso: params.scheduledForIso,
    status: 'scheduled',
    createdAtIso: now,
  };
}
