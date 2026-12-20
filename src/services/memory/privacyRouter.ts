/**
 * JARVIS Phase 3 — Privacy Router & Outbound Egress Indicator.
 *
 * Tags every payload as 'public' | 'personal' | 'private'.
 * Blocks 'private' payloads from reaching hosted OpenRouter models unless
 * explicitly approved by the user (`privateApproved === true`).
 */

import { appendP3AuditLog, type PrivacyLevel } from '../../db/phase3Store.ts';
import { scanForForbiddenSecrets } from './piiGuard.ts';

export interface PrivacyEvaluation {
  level: PrivacyLevel;
  reasons: string[];
  allowHosted: boolean;
  blocked: boolean;
  destination: 'local_device' | 'openrouter_hosted';
  message: string;
}

export interface EgressStatusSnapshot {
  leavingDevice: boolean;
  destination: 'local_device' | 'openrouter_hosted';
  privacyLevel: PrivacyLevel;
  reason: string;
  atIso: string;
}

let lastEgressStatus: EgressStatusSnapshot = {
  leavingDevice: false,
  destination: 'local_device',
  privacyLevel: 'public',
  reason: 'On-device standby',
  atIso: new Date().toISOString(),
};

export function classifyPayloadPrivacy(input: {
  prompt: string;
  explicitLevel?: PrivacyLevel;
  contextHighestPrivacy?: PrivacyLevel;
  hasCameraOrScreen?: boolean;
  hasEmailOrDm?: boolean;
  hasLocalFiles?: boolean;
}): { level: PrivacyLevel; reasons: string[] } {
  const reasons: string[] = [];
  let rank = 0; // 0 = public, 1 = personal, 2 = private

  const bump = (next: number, reason: string) => {
    if (next > rank) rank = next;
    if (!reasons.includes(reason)) reasons.push(reason);
  };

  if (input.explicitLevel === 'private') bump(2, 'explicit_private');
  else if (input.explicitLevel === 'personal') bump(1, 'explicit_personal');

  if (input.contextHighestPrivacy === 'private') bump(2, 'private_memory_context');
  else if (input.contextHighestPrivacy === 'personal') bump(1, 'personal_memory_context');

  if (input.hasCameraOrScreen) bump(2, 'camera_or_screen_frame');
  if (input.hasEmailOrDm) bump(2, 'email_or_dm_content');
  if (input.hasLocalFiles) bump(2, 'local_file_content');

  const pii = scanForForbiddenSecrets(input.prompt);
  if (pii.blocked) {
    bump(2, `secret_detected:${pii.reasons[0]}`);
  }

  if (/\b(my email|my dms?|inbox|medical|doctor|bank account|salary|ssn|aadhaar|passport|private note|tax return|confidential)\b/i.test(input.prompt)) {
    bump(2, 'sensitive_keyword');
  } else if (/\b(my name|my preference|remember|i live in|my schedule|my friend|my family|my project)\b/i.test(input.prompt)) {
    bump(1, 'personal_reference');
  }

  const level: PrivacyLevel = rank >= 2 ? 'private' : rank === 1 ? 'personal' : 'public';
  return { level, reasons };
}

export function evaluatePrivacyGate(input: {
  userId: string;
  deviceId?: string;
  prompt: string;
  targetIsHosted: boolean;
  privateApproved?: boolean;
  explicitLevel?: PrivacyLevel;
  contextHighestPrivacy?: PrivacyLevel;
  hasCameraOrScreen?: boolean;
  hasEmailOrDm?: boolean;
  hasLocalFiles?: boolean;
}): PrivacyEvaluation {
  const { level, reasons } = classifyPayloadPrivacy(input);
  const blocked = input.targetIsHosted && level === 'private' && !input.privateApproved;
  const destination: PrivacyEvaluation['destination'] = input.targetIsHosted
    ? 'openrouter_hosted'
    : 'local_device';

  const message = blocked
    ? `Blocked hosted call: payload tagged PRIVATE (${reasons.join(', ') || 'sensitive'}). Routing locally or awaiting approval.`
    : input.targetIsHosted
      ? `Leaving device (${level}) → OpenRouter`
      : `Kept on device (${level})`;

  lastEgressStatus = {
    leavingDevice: input.targetIsHosted && !blocked,
    destination: blocked ? 'local_device' : destination,
    privacyLevel: level,
    reason: reasons[0] ?? level,
    atIso: new Date().toISOString(),
  };

  appendP3AuditLog({
    userId: input.userId,
    deviceId: input.deviceId ?? 'local-primary',
    eventType: blocked ? 'privacy_gate_blocked' : input.targetIsHosted ? 'egress_hosted' : 'egress_local',
    privacyLevel: level,
    destination: blocked ? 'local_device' : destination,
    blocked,
    detail: reasons.join(', ') || 'clean',
  });

  return {
    level,
    reasons,
    allowHosted: !blocked,
    blocked,
    destination: blocked ? 'local_device' : destination,
    message,
  };
}

export function getLastEgressStatus(): EgressStatusSnapshot {
  return { ...lastEgressStatus };
}
