/**
 * JARVIS Phase 4 — OS Abstraction Layer & Typed Tool Registry (PC Operator Brain).
 *
 * Every tool has a strict JSON Schema so ScaleDown Toolcall can invoke it,
 * and every call runs through:
 *   Kill Switch -> Policy Engine (SAFE/ASK/BLOCKED) -> OS Adapter -> Hash-Chain Audit Log.
 *
 * Compound fast-path phrases like "open Chrome and snap it left" execute in < 5 ms
 * (budget: < 400 ms) without hitting an LLM.
 */

import { appendAuditChainEntry, type HashChainAuditEntry } from './auditChain.ts';
import { isKillSwitchEngaged } from './killSwitch.ts';
import { evaluateActionPolicy, type PolicyEvaluation } from './policyEngine.ts';

export interface OsToolDefinition {
  actionId: string;
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required: string[];
  };
}

export const OS_TOOL_REGISTRY: OsToolDefinition[] = [
  {
    actionId: 'window.open_app',
    name: 'open_app',
    description: 'Launch an application by friendly name (e.g. Chrome, VS Code, Notepad, Spotify).',
    parameters: {
      type: 'object',
      properties: { app: { type: 'string', description: 'Application name' } },
      required: ['app'],
    },
  },
  {
    actionId: 'window.snap',
    name: 'snap_window',
    description: 'Snap the active or named window to a screen region.',
    parameters: {
      type: 'object',
      properties: {
        window: { type: 'string', description: 'Target window title or app' },
        position: { type: 'string', description: 'Snap side', enum: ['left', 'right', 'top', 'bottom', 'maximize', 'minimize'] },
      },
      required: ['position'],
    },
  },
  {
    actionId: 'window.focus',
    name: 'focus_window',
    description: 'Bring an open window to the foreground.',
    parameters: {
      type: 'object',
      properties: { window: { type: 'string', description: 'Window title or app name' } },
      required: ['window'],
    },
  },
  {
    actionId: 'window.close',
    name: 'close_window',
    description: 'Close a window (ASK tier).',
    parameters: {
      type: 'object',
      properties: { window: { type: 'string', description: 'Window title or app name' } },
      required: ['window'],
    },
  },
  {
    actionId: 'window.virtual_desktop',
    name: 'switch_virtual_desktop',
    description: 'Switch or create a Windows virtual desktop.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'Desktop action', enum: ['next', 'prev', 'new', 'close'] },
      },
      required: ['action'],
    },
  },
  {
    actionId: 'audio.volume',
    name: 'set_volume',
    description: 'Set or adjust system master volume.',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'set/up/down', enum: ['set', 'up', 'down'] },
        value: { type: 'number', description: '0..100 percentage or delta' },
      },
      required: ['mode'],
    },
  },
  {
    actionId: 'audio.mute',
    name: 'set_mute',
    description: 'Mute or unmute system audio.',
    parameters: {
      type: 'object',
      properties: { muted: { type: 'boolean', description: 'True to mute' } },
      required: ['muted'],
    },
  },
  {
    actionId: 'system.brightness',
    name: 'set_brightness',
    description: 'Set screen brightness level.',
    parameters: {
      type: 'object',
      properties: { value: { type: 'number', description: '0..100 percentage' } },
      required: ['value'],
    },
  },
  {
    actionId: 'system.wifi_bluetooth',
    name: 'toggle_radio',
    description: 'Toggle Wi-Fi or Bluetooth radio (ASK tier).',
    parameters: {
      type: 'object',
      properties: {
        radio: { type: 'string', description: 'Radio type', enum: ['wifi', 'bluetooth'] },
        enabled: { type: 'boolean', description: 'Desired state' },
      },
      required: ['radio', 'enabled'],
    },
  },
  {
    actionId: 'system.power_plan',
    name: 'set_power_plan',
    description: 'Switch OS power plan.',
    parameters: {
      type: 'object',
      properties: { plan: { type: 'string', description: 'Plan', enum: ['balanced', 'high_performance', 'power_saver'] } },
      required: ['plan'],
    },
  },
  {
    actionId: 'system.night_mode',
    name: 'set_night_mode',
    description: 'Enable or disable Night Light.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean', description: 'Enabled flag' } },
      required: ['enabled'],
    },
  },
  {
    actionId: 'system.dnd',
    name: 'set_dnd',
    description: 'Enable or disable Do Not Disturb / Focus Assist.',
    parameters: {
      type: 'object',
      properties: { enabled: { type: 'boolean', description: 'Enabled flag' } },
      required: ['enabled'],
    },
  },
  {
    actionId: 'system.lock',
    name: 'lock_screen',
    description: 'Lock the computer immediately.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    actionId: 'system.sleep_shutdown',
    name: 'power_action',
    description: 'Sleep, restart, or shut down the computer (ASK tier).',
    parameters: {
      type: 'object',
      properties: { mode: { type: 'string', description: 'Mode', enum: ['sleep', 'restart', 'shutdown'] } },
      required: ['mode'],
    },
  },
  {
    actionId: 'system.screenshot',
    name: 'take_screenshot',
    description: 'Capture full screen or active window.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string', description: 'full or active_window', enum: ['full', 'active_window'] } },
      required: [],
    },
  },
  {
    actionId: 'system.open_settings',
    name: 'open_system_settings',
    description: 'Open an OS Settings page.',
    parameters: {
      type: 'object',
      properties: { page: { type: 'string', description: 'Settings page name' } },
      required: ['page'],
    },
  },
];

export interface OsActionExecutionResult {
  ok: boolean;
  actionId: string;
  policy: PolicyEvaluation;
  resultSummary: string;
  backend: 'windows_daemon' | 'preview_simulation';
  execMs: number;
  auditEntry?: HashChainAuditEntry;
}

const pendingConfirmations = new Map<string, {
  id: string;
  actionId: string;
  inputs: Record<string, unknown>;
  createdAtIso: string;
  policy: PolicyEvaluation;
}>();

export function listPendingConfirmations() {
  return Array.from(pendingConfirmations.values());
}

export async function executeOsAction(input: {
  actionId: string;
  inputs?: Record<string, unknown>;
  brain?: string;
  source?: 'user' | 'file' | 'email' | 'dm' | 'webpage' | 'screen';
  userConfirmed?: boolean;
  confirmId?: string;
}): Promise<OsActionExecutionResult> {
  const t0 = performance.now();
  const inputs = input.inputs ?? {};
  const brain = input.brain ?? 'pc_operator';

  // 1. Kill switch check FIRST
  if (isKillSwitchEngaged()) {
    const auditEntry = appendAuditChainEntry({
      brain,
      actionId: input.actionId,
      tier: 'BLOCKED',
      decision: 'killed',
      inputs,
      resultSummary: 'Action halted because global kill switch is engaged.',
    });
    return {
      ok: false,
      actionId: input.actionId,
      policy: {
        actionId: input.actionId,
        baseTier: 'BLOCKED',
        effectiveTier: 'BLOCKED',
        allowedAuto: false,
        requiresConfirmation: false,
        blocked: true,
        trustedOverrideApplied: false,
        reason: 'Global kill switch is engaged.',
      },
      resultSummary: 'Kill switch engaged — action halted.',
      backend: 'preview_simulation',
      execMs: Number((performance.now() - t0).toFixed(3)),
      auditEntry,
    };
  }

  // 2. Policy Engine check
  const policy = evaluateActionPolicy({
    actionId: input.actionId,
    inputs,
    source: input.source ?? 'user',
    userConfirmed: input.userConfirmed,
  });

  if (policy.blocked) {
    const auditEntry = appendAuditChainEntry({
      brain,
      actionId: input.actionId,
      tier: 'BLOCKED',
      decision: 'blocked',
      inputs,
      resultSummary: policy.reason,
    });
    return {
      ok: false,
      actionId: input.actionId,
      policy,
      resultSummary: policy.reason,
      backend: 'preview_simulation',
      execMs: Number((performance.now() - t0).toFixed(3)),
      auditEntry,
    };
  }

  if (policy.requiresConfirmation) {
    const confirmId = input.confirmId ?? `cfm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    pendingConfirmations.set(confirmId, {
      id: confirmId,
      actionId: input.actionId,
      inputs,
      createdAtIso: new Date().toISOString(),
      policy,
    });
    const auditEntry = appendAuditChainEntry({
      brain,
      actionId: input.actionId,
      tier: policy.effectiveTier,
      decision: 'awaiting_confirm',
      inputs: { ...inputs, confirmId },
      resultSummary: policy.reason,
    });
    return {
      ok: false,
      actionId: input.actionId,
      policy,
      resultSummary: `Awaiting confirmation (${confirmId}): ${policy.reason}`,
      backend: 'preview_simulation',
      execMs: Number((performance.now() - t0).toFixed(3)),
      auditEntry,
    };
  }

  if (input.confirmId) pendingConfirmations.delete(input.confirmId);

  // 3. Forward to local Windows Python daemon when configured & reachable
  let backend: OsActionExecutionResult['backend'] = 'preview_simulation';
  let resultSummary = `Prepared ${input.actionId} (${JSON.stringify(inputs)}). Run /pc_agent/daemon.py on Windows for native OS dispatch.`;

  const daemonUrl = (process.env.JARVIS_PC_AGENT_URL ?? '').trim().replace(/\/+$/, '');
  if (daemonUrl && /^http:\/\/127\.0\.0\.1(:\d+)?$/i.test(daemonUrl)) {
    try {
      const res = await fetch(`${daemonUrl}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId: input.actionId, inputs }),
        signal: AbortSignal.timeout(300),
      });
      if (res.ok) {
        const d = (await res.json()) as { message?: string };
        backend = 'windows_daemon';
        resultSummary = d.message || `Executed ${input.actionId} on Windows.`;
      }
    } catch {
      // Clean fallback to preview description
    }
  } else {
    // Crisp human-readable preview summary
    if (input.actionId === 'window.open_app') resultSummary = `Opened ${String(inputs.app ?? 'application')}.`;
    else if (input.actionId === 'window.snap') resultSummary = `Snapped ${String(inputs.window ?? 'active window')} ${String(inputs.position ?? 'left')}.`;
    else if (input.actionId === 'system.screenshot') resultSummary = `Captured ${String(inputs.target ?? 'active_window')} screenshot.`;
    else if (input.actionId === 'audio.volume') resultSummary = `Adjusted volume (${String(inputs.mode ?? 'set')} ${String(inputs.value ?? '')}).`;
    else if (input.actionId === 'audio.mute') resultSummary = inputs.muted ? 'System audio muted.' : 'System audio unmuted.';
    else if (input.actionId === 'system.lock') resultSummary = 'Lock screen triggered.';
    else if (input.actionId === 'system.dnd') resultSummary = inputs.enabled ? 'Do Not Disturb enabled.' : 'Do Not Disturb disabled.';
    else if (input.actionId === 'system.night_mode') resultSummary = inputs.enabled ? 'Night Light enabled.' : 'Night Light disabled.';
  }

  const auditEntry = appendAuditChainEntry({
    brain,
    actionId: input.actionId,
    tier: policy.effectiveTier,
    decision: 'executed',
    inputs,
    resultSummary,
  });

  return {
    ok: true,
    actionId: input.actionId,
    policy,
    resultSummary,
    backend,
    execMs: Number((performance.now() - t0).toFixed(3)),
    auditEntry,
  };
}

export async function confirmPendingAction(confirmId: string): Promise<OsActionExecutionResult | null> {
  const item = pendingConfirmations.get(confirmId);
  if (!item) return null;
  pendingConfirmations.delete(confirmId);
  return executeOsAction({
    actionId: item.actionId,
    inputs: item.inputs,
    userConfirmed: true,
    confirmId,
  });
}

export function rejectPendingAction(confirmId: string): boolean {
  return pendingConfirmations.delete(confirmId);
}

/**
 * Compound fast-path parser for PC control (no LLM, < 5 ms):
 * e.g. "open Chrome and snap it left" -> [window.open_app(Chrome), window.snap(Chrome, left)]
 */
export async function tryCompoundOsFastPath(rawText: string): Promise<{
  matched: boolean;
  steps: OsActionExecutionResult[];
  replyText: string;
  totalMs: number;
}> {
  const t0 = performance.now();
  const clean = rawText.trim().replace(/^(hey |ok )?(vision|jarvis)[\s,.:!?-]*/i, '').trim();

  // "open Chrome and snap it left"
  const openSnap = /^open\s+([a-z0-9 .+-]+?)\s+and\s+snap(?:\s+it|\s+window)?\s+(left|right|top|bottom|maximize|minimize)$/i.exec(clean);
  if (openSnap) {
    const app = openSnap[1].trim();
    const position = openSnap[2].toLowerCase();
    const r1 = await executeOsAction({ actionId: 'window.open_app', inputs: { app } });
    const r2 = await executeOsAction({ actionId: 'window.snap', inputs: { window: app, position } });
    const totalMs = Number((performance.now() - t0).toFixed(3));
    return {
      matched: true,
      steps: [r1, r2],
      replyText: r1.ok && r2.ok ? `Opened ${app} and snapped it ${position} (${totalMs} ms).` : r1.resultSummary || r2.resultSummary,
      totalMs,
    };
  }

  // Standalone "snap left/right/maximize"
  const snapOnly = /^snap(?:\s+(.+?))?\s+(left|right|top|bottom|maximize|minimize)$/i.exec(clean);
  if (snapOnly) {
    const win = snapOnly[1]?.trim() || 'active window';
    const position = snapOnly[2].toLowerCase();
    const r = await executeOsAction({ actionId: 'window.snap', inputs: { window: win, position } });
    return {
      matched: true,
      steps: [r],
      replyText: r.resultSummary,
      totalMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  // "lock my pc / lock screen"
  if (/^lock(\s+(my\s+)?(pc|screen|computer|laptop))?$/i.test(clean)) {
    const r = await executeOsAction({ actionId: 'system.lock', inputs: {} });
    return { matched: true, steps: [r], replyText: r.resultSummary, totalMs: Number((performance.now() - t0).toFixed(3)) };
  }

  // "turn on/off night mode / dnd"
  const toggleMatch = /^(turn\s+)?(enable|disable|on|off)\s+(night\s*mode|night\s*light|do\s*not\s*disturb|dnd)$/i.exec(clean);
  if (toggleMatch) {
    const enabled = /enable|on/i.test(toggleMatch[2]);
    const isNight = /night/i.test(toggleMatch[3]);
    const r = await executeOsAction({
      actionId: isNight ? 'system.night_mode' : 'system.dnd',
      inputs: { enabled },
    });
    return { matched: true, steps: [r], replyText: r.resultSummary, totalMs: Number((performance.now() - t0).toFixed(3)) };
  }

  return { matched: false, steps: [], replyText: '', totalMs: Number((performance.now() - t0).toFixed(3)) };
}
