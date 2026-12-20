/**
 * Phase 5 Local-Only Privacy Router & Egress Indicator.
 *
 * Enforces the user rule:
 * - Emails, DMs, comments, and private documents go ONLY to local models / local logic
 *   unless the user explicitly approves hosted cloud use FOR THAT SPECIFIC REQUEST.
 */

export type Phase5DataClass = 'private_comms' | 'private_doc' | 'public_media' | 'general';

export interface PrivacyRouteDecision {
  target: 'local' | 'hosted';
  leavingDevice: boolean;
  requiresHostedApproval: boolean;
  reason: string;
  badge: string;
  timestampIso: string;
}

export function resolvePrivacyRoute(params: {
  dataClass: Phase5DataClass;
  approvedHostedForRequest?: boolean;
  localAvailable?: boolean;
  providerLabel?: string;
}): PrivacyRouteDecision {
  const isPrivate = params.dataClass === 'private_comms' || params.dataClass === 'private_doc';
  const now = new Date().toISOString();

  if (isPrivate && params.approvedHostedForRequest !== true) {
    return {
      target: 'local',
      leavingDevice: false,
      requiresHostedApproval: params.localAvailable === false,
      reason:
        params.localAvailable === false
          ? 'Local model unavailable; hosted processing blocked until you explicitly approve this request.'
          : 'Private communications and documents stay on device by default.',
      badge: 'Local only — stays on device',
      timestampIso: now,
    };
  }

  if (isPrivate && params.approvedHostedForRequest === true) {
    const label = params.providerLabel || 'OpenRouter';
    return {
      target: 'hosted',
      leavingDevice: true,
      requiresHostedApproval: false,
      reason: `User explicitly approved one-time hosted processing via ${label} for this request.`,
      badge: `Leaving device → ${label} (approved for this request)`,
      timestampIso: now,
    };
  }

  if (params.localAvailable) {
    return {
      target: 'local',
      leavingDevice: false,
      requiresHostedApproval: false,
      reason: 'Processed locally.',
      badge: 'Local only — stays on device',
      timestampIso: now,
    };
  }

  const label = params.providerLabel || 'OpenRouter';
  return {
    target: 'hosted',
    leavingDevice: true,
    requiresHostedApproval: false,
    reason: `Public/general request routed to ${label}.`,
    badge: `Leaving device → ${label}`,
    timestampIso: now,
  };
}
