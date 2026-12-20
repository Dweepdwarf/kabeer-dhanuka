/**
 * JARVIS Phase 4 — Screen Understanding & "Watch Me & Automate This" Macro Engine.
 *
 * - Screen text / UI Automation tree nodes are ALWAYS wrapped as untrusted DATA.
 * - Macro replay checks the Kill Switch BEFORE EVERY step so emergency stop
 *   halts a running macro immediately mid-task.
 */

import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import { appendAuditChainEntry } from './auditChain.ts';
import { isKillSwitchEngaged, registerCancellableTask, unregisterCancellableTask } from './killSwitch.ts';
import { evaluateActionPolicy, guardUntrustedData } from './policyEngine.ts';

export interface MacroStep {
  type: 'click' | 'type' | 'scroll' | 'fill_form' | 'wait';
  target?: string;
  value?: string;
  delayMs?: number;
}

export interface RecordedMacro {
  id: string;
  name: string;
  steps: MacroStep[];
  createdAtMs: number;
  lastRunAtMs: number | null;
}

let macroTableReadyDb: object | null = null;

function ensureMacroTable(): void {
  const db = getLocalSqliteDb();
  if (macroTableReadyDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS p4_macros (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      last_run_at_ms INTEGER
    );
  `);
  macroTableReadyDb = db;
}

export function saveMacro(name: string, steps: MacroStep[]): RecordedMacro {
  ensureMacroTable();
  const db = getLocalSqliteDb();
  const id = `macro-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  const cleanSteps = steps.slice(0, 50);
  db.prepare(
    'INSERT INTO p4_macros (id, name, steps_json, created_at_ms, last_run_at_ms) VALUES (?, ?, ?, ?, NULL)',
  ).run(id, name.slice(0, 80), JSON.stringify(cleanSteps), now);
  return { id, name: name.slice(0, 80), steps: cleanSteps, createdAtMs: now, lastRunAtMs: null };
}

export function listMacros(): RecordedMacro[] {
  ensureMacroTable();
  const db = getLocalSqliteDb();
  const rows = db.prepare('SELECT * FROM p4_macros ORDER BY created_at_ms DESC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    steps: JSON.parse(String(r.steps_json ?? '[]')) as MacroStep[],
    createdAtMs: Number(r.created_at_ms),
    lastRunAtMs: r.last_run_at_ms == null ? null : Number(r.last_run_at_ms),
  }));
}

export function deleteMacro(id: string): boolean {
  ensureMacroTable();
  const db = getLocalSqliteDb();
  const res = db.prepare('DELETE FROM p4_macros WHERE id = ?').run(id);
  return Number(res.changes ?? 0) > 0;
}

export function readActiveWindowTreeSafe(rawElements: Array<{ role: string; text: string }>) {
  return rawElements.map((el) => {
    const guarded = guardUntrustedData({ source: 'screen', content: el.text });
    return {
      role: el.role,
      text: el.text.slice(0, 200),
      treatAsDataOnly: guarded.treatAsDataOnly,
      injectionDetected: guarded.injectionDetected,
      safeWrappedText: guarded.safeWrappedText,
    };
  });
}

export async function replayMacro(input: {
  macroId: string;
  userConfirmed?: boolean;
  stepDelayOverrideMs?: number;
}): Promise<{
  ok: boolean;
  haltedByKillSwitch: boolean;
  completedSteps: number;
  totalSteps: number;
  message: string;
}> {
  const macro = listMacros().find((m) => m.id === input.macroId);
  if (!macro) {
    return { ok: false, haltedByKillSwitch: false, completedSteps: 0, totalSteps: 0, message: 'Macro not found.' };
  }

  const policy = evaluateActionPolicy({
    actionId: 'screen.macro_replay',
    inputs: { macroId: macro.id, name: macro.name, stepCount: macro.steps.length },
    source: 'user',
    userConfirmed: input.userConfirmed,
  });
  if (policy.requiresConfirmation || policy.blocked) {
    return {
      ok: false,
      haltedByKillSwitch: false,
      completedSteps: 0,
      totalSteps: macro.steps.length,
      message: policy.reason,
    };
  }

  const taskId = `macro-run-${macro.id}-${Date.now()}`;
  const controller = registerCancellableTask(taskId, `Macro: ${macro.name}`);
  let completed = 0;

  try {
    for (const step of macro.steps) {
      if (isKillSwitchEngaged() || controller.signal.aborted) {
        appendAuditChainEntry({
          brain: 'pc_operator',
          actionId: 'screen.macro_replay',
          tier: 'ASK',
          decision: 'killed',
          inputs: { macroId: macro.id, completedSteps: completed, totalSteps: macro.steps.length },
          resultSummary: `Kill switch halted macro "${macro.name}" at step ${completed}/${macro.steps.length}.`,
        });
        return {
          ok: false,
          haltedByKillSwitch: true,
          completedSteps: completed,
          totalSteps: macro.steps.length,
          message: `Kill switch halted macro "${macro.name}" after ${completed} of ${macro.steps.length} steps.`,
        };
      }
      const waitMs = input.stepDelayOverrideMs ?? Math.min(200, Math.max(0, step.delayMs ?? 20));
      if (waitMs > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, waitMs);
          controller.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
      }
      if (isKillSwitchEngaged() || controller.signal.aborted) {
        return {
          ok: false,
          haltedByKillSwitch: true,
          completedSteps: completed,
          totalSteps: macro.steps.length,
          message: `Kill switch halted macro "${macro.name}" after ${completed} of ${macro.steps.length} steps.`,
        };
      }
      completed += 1;
    }

    ensureMacroTable();
    getLocalSqliteDb().prepare('UPDATE p4_macros SET last_run_at_ms = ? WHERE id = ?').run(Date.now(), macro.id);
    appendAuditChainEntry({
      brain: 'pc_operator',
      actionId: 'screen.macro_replay',
      tier: 'ASK',
      decision: 'executed',
      inputs: { macroId: macro.id, name: macro.name, steps: completed },
      resultSummary: `Replayed macro "${macro.name}" (${completed}/${macro.steps.length} steps).`,
    });
    return {
      ok: true,
      haltedByKillSwitch: false,
      completedSteps: completed,
      totalSteps: macro.steps.length,
      message: `Completed macro "${macro.name}" (${completed} steps).`,
    };
  } finally {
    unregisterCancellableTask(taskId);
  }
}
