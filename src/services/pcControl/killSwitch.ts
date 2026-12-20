/**
 * JARVIS Phase 4 — Global Kill Switch.
 *
 * Immediately halts automation, running macros, mic/camera flags, shell tasks,
 * and outbound network actions via a shared AbortController registry.
 */

import { appendAuditChainEntry } from './auditChain.ts';

export interface KillSwitchState {
  engaged: boolean;
  engagedAtIso: string | null;
  reason: string | null;
  source: 'hotkey' | 'voice' | 'tray' | 'ui' | 'api' | null;
  activeTasksCount: number;
  haltedTasksCount: number;
  micHalted: boolean;
  cameraHalted: boolean;
  networkHalted: boolean;
}

const activeTasks = new Map<string, { label: string; controller: AbortController }>();

let killState: KillSwitchState = {
  engaged: false,
  engagedAtIso: null,
  reason: null,
  source: null,
  activeTasksCount: 0,
  haltedTasksCount: 0,
  micHalted: false,
  cameraHalted: false,
  networkHalted: false,
};

export function registerCancellableTask(id: string, label: string): AbortController {
  const controller = new AbortController();
  if (killState.engaged) {
    controller.abort('kill_switch_engaged');
    return controller;
  }
  activeTasks.set(id, { label, controller });
  killState.activeTasksCount = activeTasks.size;
  return controller;
}

export function unregisterCancellableTask(id: string): void {
  activeTasks.delete(id);
  killState.activeTasksCount = activeTasks.size;
}

export function engageKillSwitch(
  source: NonNullable<KillSwitchState['source']>,
  reason = 'Emergency stop triggered',
): KillSwitchState {
  let halted = 0;
  for (const [id, task] of activeTasks.entries()) {
    try {
      task.controller.abort(`kill_switch:${source}`);
      halted += 1;
    } catch {
      // Ignore abort errors
    }
    activeTasks.delete(id);
  }

  killState = {
    engaged: true,
    engagedAtIso: new Date().toISOString(),
    reason,
    source,
    activeTasksCount: 0,
    haltedTasksCount: halted,
    micHalted: true,
    cameraHalted: true,
    networkHalted: true,
  };

  try {
    appendAuditChainEntry({
      brain: 'safety_guard',
      actionId: 'system.kill_switch',
      tier: 'SAFE',
      decision: 'killed',
      inputs: { source, reason, haltedTasks: halted },
      resultSummary: `Kill switch engaged (${source}): halted ${halted} running task(s), mic/camera/network paused.`,
    });
  } catch {
    // Never let audit logging block emergency stop
  }

  return getKillSwitchState();
}

export function resetKillSwitch(by = 'ui'): KillSwitchState {
  killState = {
    engaged: false,
    engagedAtIso: null,
    reason: null,
    source: null,
    activeTasksCount: activeTasks.size,
    haltedTasksCount: 0,
    micHalted: false,
    cameraHalted: false,
    networkHalted: false,
  };
  try {
    appendAuditChainEntry({
      brain: 'safety_guard',
      actionId: 'system.kill_switch_reset',
      tier: 'SAFE',
      decision: 'executed',
      inputs: { resetBy: by },
      resultSummary: 'Kill switch reset — normal operation resumed.',
    });
  } catch {
    // Non-fatal
  }
  return getKillSwitchState();
}

export function getKillSwitchState(): KillSwitchState {
  return { ...killState, activeTasksCount: activeTasks.size };
}

export function isKillSwitchEngaged(): boolean {
  return killState.engaged;
}
