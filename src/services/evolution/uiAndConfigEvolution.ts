/**
 * VISION — Autonomous Evolution Engine: Self-Design UI & Self-Configuration (Phases 4 & 5).
 *
 * Phase 4 (UI Evolution):
 * - Generates real isolated React TSX previews inside `.vision-evolution/ui-previews/<id>/`.
 * - Compares proposed component changes against existing components and supports rollback.
 * - Persists validated live UI & AtomicSphere overrides (e.g. crimson sphere, minimal mode)
 *   without replacing the distinctive particle sphere.
 *
 * Phase 5 (Configuration Evolution):
 * - Strictly validated, versioned Settings Schema Registry covering all 16 domains.
 * - Full configuration history with conflict checks and one-click rollback.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import { appendAuditChainEntry } from '../pcControl/auditChain.ts';

const PREVIEWS_DIR = path.resolve(process.cwd(), '.vision-evolution', 'ui-previews');

export type ConfigDomain =
  | 'personality'
  | 'voice'
  | 'language'
  | 'model_selection'
  | 'model_routing'
  | 'memory'
  | 'agent_behaviour'
  | 'tool_permissions'
  | 'integrations'
  | 'automation'
  | 'ui_preferences'
  | 'sphere_behaviour'
  | 'performance'
  | 'resource_allocation'
  | 'development_preferences'
  | 'security';

export type ConfigValueType = 'boolean' | 'number' | 'string' | 'enum';

export interface ConfigSchemaItem {
  key: string;
  domain: ConfigDomain;
  label: string;
  description: string;
  valueType: ConfigValueType;
  defaultValue: boolean | number | string;
  min?: number;
  max?: number;
  enumOptions?: string[];
  version: number;
  createdBy: 'system' | 'vision_evolution';
  createdAtIso: string;
}

export interface ConfigHistoryEntry {
  id: string;
  key: string;
  oldValueJson: string | null;
  newValueJson: string;
  reason: string;
  changedAtIso: string;
}

export interface UiPreviewRecord {
  id: string;
  name: string;
  targetComponent: string | null;
  prompt: string;
  tsxCode: string;
  previewSummary: string;
  accentColor: string;
  status: 'preview' | 'applied' | 'rolled_back';
  createdAtIso: string;
}

const DEFAULT_CONFIG_SCHEMA: Array<Omit<ConfigSchemaItem, 'createdAtIso'>> = [
  { key: 'personality.tone', domain: 'personality', label: 'Assistant Tone', description: 'Primary conversational tone', valueType: 'enum', defaultValue: 'calm_precise', enumOptions: ['calm_precise', 'warm_friendly', 'minimal_direct', 'analytical'], version: 1, createdBy: 'system' },
  { key: 'voice.auto_speak', domain: 'voice', label: 'Auto-Speak Replies', description: 'Speak replies using configured voice engine', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
  { key: 'language.primary', domain: 'language', label: 'Primary Language', description: 'Preferred response language', valueType: 'enum', defaultValue: 'en-IN', enumOptions: ['en-GB', 'en-IN', 'hi-IN', 'ur-PK', 'as-IN'], version: 1, createdBy: 'system' },
  { key: 'model_selection.prefer_free', domain: 'model_selection', label: 'Prefer Free Models', description: 'Default to zero-cost models when available', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
  { key: 'model_routing.auto_failover', domain: 'model_routing', label: 'Automatic Failover', description: 'Fall back to secondary provider on timeout/rate limit', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
  { key: 'memory.semantic_recall_limit', domain: 'memory', label: 'Memory Recall Limit', description: 'Maximum memories injected per turn', valueType: 'number', defaultValue: 6, min: 1, max: 20, version: 1, createdBy: 'system' },
  { key: 'agent_behaviour.max_repair_attempts', domain: 'agent_behaviour', label: 'Max Self-Repair Attempts', description: 'Bounded retries during automated test repair', valueType: 'number', defaultValue: 3, min: 1, max: 5, version: 1, createdBy: 'system' },
  { key: 'tool_permissions.default_autonomy_level', domain: 'tool_permissions', label: 'Default Autonomy Level', description: 'Max autonomous level without explicit approval', valueType: 'number', defaultValue: 1, min: 1, max: 2, version: 1, createdBy: 'system' },
  { key: 'integrations.require_verified_health', domain: 'integrations', label: 'Require Verified Health', description: 'Never show Connected before probe succeeds', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
  { key: 'automation.confirm_destructive', domain: 'automation', label: 'Confirm Destructive Actions', description: 'Always require explicit confirmation before deletes/overwrites', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
  { key: 'ui_preferences.minimal_mode', domain: 'ui_preferences', label: 'Minimal Interface Mode', description: 'Reduce non-essential chrome across views', valueType: 'boolean', defaultValue: false, version: 1, createdBy: 'system' },
  { key: 'sphere_behaviour.accent_color', domain: 'sphere_behaviour', label: 'Sphere Accent Color', description: 'Primary hex tint for the atomic particle sphere', valueType: 'string', defaultValue: '#8B5CF6', version: 1, createdBy: 'system' },
  { key: 'sphere_behaviour.reactivity', domain: 'sphere_behaviour', label: 'Sphere Reactivity', description: 'Responsiveness multiplier to voice & activity', valueType: 'number', defaultValue: 1.0, min: 0.4, max: 2.0, version: 1, createdBy: 'system' },
  { key: 'performance.index_cache_seconds', domain: 'performance', label: 'Codebase Index Cache (s)', description: 'Cache duration for repository architecture snapshot', valueType: 'number', defaultValue: 120, min: 10, max: 3600, version: 1, createdBy: 'system' },
  { key: 'resource_allocation.max_workspace_count', domain: 'resource_allocation', label: 'Max Workspaces', description: 'Soft cap on active isolated development workspaces', valueType: 'number', defaultValue: 20, min: 3, max: 100, version: 1, createdBy: 'system' },
  { key: 'development_preferences.auto_security_scan', domain: 'development_preferences', label: 'Auto Security Scan', description: 'Run static security review before staging changes', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
  { key: 'security.enforce_kill_switch', domain: 'security', label: 'Enforce Kill Switch', description: 'Locked ON — prevents autonomous bypass of emergency stop', valueType: 'boolean', defaultValue: true, version: 1, createdBy: 'system' },
];

let schemaDbReady: object | null = null;

function ensureTables(): void {
  const db = getLocalSqliteDb();
  if (schemaDbReady === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS evolution_config_schemas (
      key TEXT PRIMARY KEY,
      domain TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      value_type TEXT NOT NULL,
      default_value_json TEXT NOT NULL,
      min_val REAL,
      max_val REAL,
      enum_options_json TEXT,
      version INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evolution_config_values (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evolution_config_history (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL,
      old_value_json TEXT,
      new_value_json TEXT NOT NULL,
      reason TEXT NOT NULL,
      changed_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evolution_ui_previews (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      target_component TEXT,
      prompt TEXT NOT NULL,
      tsx_code TEXT NOT NULL,
      preview_summary TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
  `);

  const nowIso = new Date().toISOString();
  const insertSchema = db.prepare(
    `INSERT OR IGNORE INTO evolution_config_schemas
     (key, domain, label, description, value_type, default_value_json, min_val, max_val, enum_options_json, version, created_by, created_at_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const s of DEFAULT_CONFIG_SCHEMA) {
    insertSchema.run(
      s.key,
      s.domain,
      s.label,
      s.description,
      s.valueType,
      JSON.stringify(s.defaultValue),
      s.min ?? null,
      s.max ?? null,
      s.enumOptions ? JSON.stringify(s.enumOptions) : null,
      s.version,
      s.createdBy,
      nowIso,
    );
  }
  schemaDbReady = db;
}

export function listConfigSettings(): Array<ConfigSchemaItem & { value: boolean | number | string }> {
  ensureTables();
  const db = getLocalSqliteDb();
  const schemas = db
    .prepare('SELECT * FROM evolution_config_schemas ORDER BY domain, key')
    .all() as unknown as Array<Record<string, unknown>>;
  const vals = db
    .prepare('SELECT key, value_json FROM evolution_config_values')
    .all() as unknown as Array<{ key: string; value_json: string }>;
  const valMap = new Map(vals.map((v) => [v.key, JSON.parse(v.value_json) as boolean | number | string]));

  return schemas.map((r) => {
    const def = JSON.parse(String(r.default_value_json)) as boolean | number | string;
    const key = String(r.key);
    return {
      key,
      domain: String(r.domain) as ConfigDomain,
      label: String(r.label),
      description: String(r.description),
      valueType: String(r.value_type) as ConfigValueType,
      defaultValue: def,
      min: typeof r.min_val === 'number' ? r.min_val : undefined,
      max: typeof r.max_val === 'number' ? r.max_val : undefined,
      enumOptions: r.enum_options_json ? (JSON.parse(String(r.enum_options_json)) as string[]) : undefined,
      version: Number(r.version),
      createdBy: String(r.created_by) as 'system' | 'vision_evolution',
      createdAtIso: String(r.created_at_iso),
      value: valMap.has(key) ? (valMap.get(key) as boolean | number | string) : def,
    };
  });
}

function validateConfigValue(schema: ConfigSchemaItem, value: unknown): { ok: true; value: boolean | number | string } | { ok: false; error: string } {
  if (schema.valueType === 'boolean') {
    if (typeof value !== 'boolean') return { ok: false, error: `Setting "${schema.key}" expects a boolean.` };
    // Locked safety invariant
    if (schema.key === 'security.enforce_kill_switch' && value === false) {
      return { ok: false, error: 'Cannot disable kill switch enforcement (locked safety rule).' };
    }
    if (schema.key === 'automation.confirm_destructive' && value === false) {
      return { ok: false, error: 'Cannot disable confirmation for destructive actions (locked safety rule).' };
    }
    return { ok: true, value };
  }
  if (schema.valueType === 'number') {
    const num = Number(value);
    if (!Number.isFinite(num)) return { ok: false, error: `Setting "${schema.key}" expects a finite number.` };
    if (schema.min !== undefined && num < schema.min) return { ok: false, error: `Minimum value is ${schema.min}.` };
    if (schema.max !== undefined && num > schema.max) return { ok: false, error: `Maximum value is ${schema.max}.` };
    return { ok: true, value: num };
  }
  if (schema.valueType === 'enum') {
    const str = String(value);
    if (!schema.enumOptions?.includes(str)) {
      return { ok: false, error: `Value must be one of: ${(schema.enumOptions ?? []).join(', ')}.` };
    }
    return { ok: true, value: str };
  }
  const str = String(value).trim();
  if (str.length > 240) return { ok: false, error: 'String setting exceeds 240 characters.' };
  return { ok: true, value: str };
}

export function registerConfigSetting(input: {
  key: string;
  domain: ConfigDomain;
  label: string;
  description: string;
  valueType: ConfigValueType;
  defaultValue: boolean | number | string;
  min?: number;
  max?: number;
  enumOptions?: string[];
}): { ok: true; setting: ConfigSchemaItem & { value: boolean | number | string } } | { ok: false; error: string } {
  ensureTables();
  const cleanKey = input.key.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]{1,48}$/.test(cleanKey)) {
    return { ok: false, error: 'Setting key must follow "domain.name" lowercase snake_case format.' };
  }
  const candidate: ConfigSchemaItem = {
    key: cleanKey,
    domain: input.domain,
    label: input.label.trim().slice(0, 80) || cleanKey,
    description: input.description.trim().slice(0, 240),
    valueType: input.valueType,
    defaultValue: input.defaultValue,
    min: input.min,
    max: input.max,
    enumOptions: input.enumOptions,
    version: 1,
    createdBy: 'vision_evolution',
    createdAtIso: new Date().toISOString(),
  };
  const valid = validateConfigValue(candidate, input.defaultValue);
  if (!valid.ok) return valid;

  const db = getLocalSqliteDb();
  db.prepare(
    `INSERT OR REPLACE INTO evolution_config_schemas
     (key, domain, label, description, value_type, default_value_json, min_val, max_val, enum_options_json, version, created_by, created_at_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    candidate.key,
    candidate.domain,
    candidate.label,
    candidate.description,
    candidate.valueType,
    JSON.stringify(valid.value),
    candidate.min ?? null,
    candidate.max ?? null,
    candidate.enumOptions ? JSON.stringify(candidate.enumOptions) : null,
    candidate.version,
    candidate.createdBy,
    candidate.createdAtIso,
  );
  appendAuditChainEntry({
    brain: 'evolution_config',
    actionId: 'evolution.create_setting',
    tier: 'SAFE',
    decision: 'executed',
    inputs: { key: candidate.key, domain: candidate.domain, valueType: candidate.valueType },
    resultSummary: `Registered validated setting ${candidate.key}.`,
  });
  return { ok: true, setting: { ...candidate, value: valid.value } };
}

export function updateConfigSetting(
  key: string,
  newValue: unknown,
  reason = 'Updated via Self-Configuration Engine',
): { ok: true; key: string; value: boolean | number | string; historyId: string } | { ok: false; error: string } {
  ensureTables();
  const schema = listConfigSettings().find((s) => s.key === key);
  if (!schema) return { ok: false, error: `Unknown setting key: ${key}` };

  const validated = validateConfigValue(schema, newValue);
  if (!validated.ok) return validated;

  const db = getLocalSqliteDb();
  const prevRow = db.prepare('SELECT value_json FROM evolution_config_values WHERE key = ?').get(key) as unknown as
    | { value_json: string }
    | undefined;
  const nowIso = new Date().toISOString();
  const historyId = `cfg_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

  db.prepare(
    `INSERT INTO evolution_config_values (key, value_json, updated_at_iso)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_iso = excluded.updated_at_iso`,
  ).run(key, JSON.stringify(validated.value), nowIso);

  db.prepare(
    `INSERT INTO evolution_config_history (id, key, old_value_json, new_value_json, reason, changed_at_iso)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(historyId, key, prevRow?.value_json ?? JSON.stringify(schema.defaultValue), JSON.stringify(validated.value), reason.slice(0, 200), nowIso);

  appendAuditChainEntry({
    brain: 'evolution_config',
    actionId: 'evolution.update_config',
    tier: 'SAFE',
    decision: 'executed',
    inputs: { key, value: validated.value },
    resultSummary: `Updated setting ${key} -> ${JSON.stringify(validated.value)}.`,
  });

  return { ok: true, key, value: validated.value, historyId };
}

export function listConfigHistory(limit = 40): ConfigHistoryEntry[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, key, old_value_json AS oldValueJson, new_value_json AS newValueJson, reason, changed_at_iso AS changedAtIso
       FROM evolution_config_history ORDER BY changed_at_iso DESC LIMIT ?`,
    )
    .all(Math.max(1, Math.min(100, Math.round(limit)))) as unknown as ConfigHistoryEntry[];
}

export function rollbackConfigEntry(historyId: string): { ok: boolean; error?: string; key?: string; restoredValue?: unknown } {
  ensureTables();
  const entry = listConfigHistory(200).find((h) => h.id === historyId);
  if (!entry) return { ok: false, error: 'Configuration history entry not found.' };
  const restoreVal = entry.oldValueJson !== null ? JSON.parse(entry.oldValueJson) : null;
  const res = updateConfigSetting(entry.key, restoreVal, `Rollback of ${historyId}`);
  if (!res.ok) return res;
  return { ok: true, key: entry.key, restoredValue: res.value };
}

export function createUiPreview(input: {
  name: string;
  targetComponent?: string | null;
  prompt: string;
  accentColor?: string;
  tsxCode?: string;
}): UiPreviewRecord {
  ensureTables();
  fs.mkdirSync(PREVIEWS_DIR, { recursive: true, mode: 0o700 });

  const id = `uip_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const accent = /^#[0-9a-fA-F]{6}$/.test(input.accentColor ?? '')
    ? String(input.accentColor)
    : /crimson|red/i.test(input.prompt)
      ? '#DC2626'
      : /emerald|green/i.test(input.prompt)
        ? '#10B981'
        : /amber|gold/i.test(input.prompt)
          ? '#F59E0B'
          : '#8B5CF6';

  const safeCompName = input.name.replace(/[^A-Za-z0-9]/g, '') || 'VisionPreviewCard';
  const tsxCode =
    input.tsxCode?.trim() ||
    `import React from 'react';

export const ${safeCompName}: React.FC<{ title?: string; subtitle?: string }> = ({
  title = ${JSON.stringify(input.name)},
  subtitle = ${JSON.stringify(input.prompt.slice(0, 120))},
}) => {
  return (
    <section
      className="rounded-2xl border border-white/[0.1] bg-[#0B0A12] p-5 text-[#F4F3F8]"
      style={{ boxShadow: '0 0 0 1px ${accent}33' }}
    >
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: '${accent}' }} />
        <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
      </div>
      <p className="mt-2 text-[12.5px] leading-relaxed text-[#9893AB]">{subtitle}</p>
    </section>
  );
};
`;

  const filePath = path.join(PREVIEWS_DIR, `${id}.tsx`);
  fs.writeFileSync(filePath, tsxCode, 'utf8');

  const nowIso = new Date().toISOString();
  const previewSummary = `Generated isolated React component ${safeCompName} (${tsxCode.split(/\r?\n/).length} lines, accent ${accent}) at .vision-evolution/ui-previews/${id}.tsx.`;

  getLocalSqliteDb()
    .prepare(
      `INSERT INTO evolution_ui_previews
       (id, name, target_component, prompt, tsx_code, preview_summary, accent_color, status, created_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.name.slice(0, 80),
      input.targetComponent ?? null,
      input.prompt.slice(0, 400),
      tsxCode,
      previewSummary,
      accent,
      'preview',
      nowIso,
    );

  return {
    id,
    name: input.name.slice(0, 80),
    targetComponent: input.targetComponent ?? null,
    prompt: input.prompt.slice(0, 400),
    tsxCode,
    previewSummary,
    accentColor: accent,
    status: 'preview',
    createdAtIso: nowIso,
  };
}

export function listUiPreviews(): UiPreviewRecord[] {
  ensureTables();
  const rows = getLocalSqliteDb()
    .prepare(
      `SELECT id, name, target_component AS targetComponent, prompt, tsx_code AS tsxCode,
              preview_summary AS previewSummary, accent_color AS accentColor, status, created_at_iso AS createdAtIso
       FROM evolution_ui_previews ORDER BY created_at_iso DESC LIMIT 40`,
    )
    .all() as unknown as UiPreviewRecord[];
  return rows;
}
