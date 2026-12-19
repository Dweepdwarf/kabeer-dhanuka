/**
 * Honest Desktop, Browser Automation, Gmail, and WhatsApp Bridge Contracts.
 *
 * Security & Honesty Rules:
 * - Never claims Windows desktop control, Playwright browser actions, Gmail sending,
 *   or WhatsApp messaging executed unless a real authorized host/token completed it.
 * - Strict permission gates require explicit user confirmation before any
 *   external communication, destructive, or financial/security action.
 */

export type OsActionKind =
  | 'open_app'
  | 'focus_window'
  | 'close_window'
  | 'file_read'
  | 'file_move'
  | 'file_delete'
  | 'browser_navigate'
  | 'browser_click'
  | 'browser_submit'
  | 'email_send'
  | 'whatsapp_send'
  | 'system_power'
  | 'payment_or_security';

export type ActionRiskLevel =
  | 'info'
  | 'reversible'
  | 'external_communication'
  | 'destructive'
  | 'financial_or_security';

export interface OsBridgeCapabilityStatus {
  id: 'windows_companion' | 'playwright_browser' | 'gmail_oauth' | 'whatsapp_business';
  label: string;
  connected: boolean;
  requiresHostOrAuth: true;
  statusLabel: string;
  detail: string;
  setupHint: string;
}

export interface OsBridgeStatus {
  windowsCompanion: OsBridgeCapabilityStatus;
  playwrightBrowser: OsBridgeCapabilityStatus;
  gmailOAuth: OsBridgeCapabilityStatus;
  whatsappBusiness: OsBridgeCapabilityStatus;
  activeHostUrl: string | null;
}

export interface OsActionRequest {
  action: OsActionKind;
  target: string;
  params?: Record<string, unknown>;
  confirmed?: boolean;
}

export interface OsActionResponse {
  ok: boolean;
  executed: boolean;
  requiresConfirmation: boolean;
  riskLevel: ActionRiskLevel;
  code: 'CONFIRMATION_REQUIRED' | 'BRIDGE_NOT_CONNECTED' | 'INVALID_ACTION' | 'EXECUTED';
  message: string;
  setupHint?: string;
}

export const ACTION_RISK_MAP: Record<OsActionKind, ActionRiskLevel> = {
  open_app: 'reversible',
  focus_window: 'reversible',
  close_window: 'reversible',
  file_read: 'info',
  file_move: 'destructive',
  file_delete: 'destructive',
  browser_navigate: 'reversible',
  browser_click: 'reversible',
  browser_submit: 'external_communication',
  email_send: 'external_communication',
  whatsapp_send: 'external_communication',
  system_power: 'destructive',
  payment_or_security: 'financial_or_security',
};

export function requiresExplicitConfirmation(risk: ActionRiskLevel): boolean {
  return (
    risk === 'external_communication' ||
    risk === 'destructive' ||
    risk === 'financial_or_security'
  );
}

export function getOsBridgeStatus(options?: {
  windowsHostUrl?: string | null;
  playwrightHostUrl?: string | null;
  gmailConnected?: boolean;
  whatsappConfigured?: boolean;
}): OsBridgeStatus {
  const windowsUrl = (options?.windowsHostUrl ?? process.env.JARVIS_WINDOWS_HOST_URL ?? '').trim() || null;
  const playwrightUrl = (options?.playwrightHostUrl ?? process.env.JARVIS_PLAYWRIGHT_HOST_URL ?? '').trim() || null;
  const gmailConnected = Boolean(options?.gmailConnected);
  const whatsappConfigured = Boolean(
    options?.whatsappConfigured ??
      (process.env.WHATSAPP_BUSINESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
  );

  return {
    windowsCompanion: {
      id: 'windows_companion',
      label: 'Windows Desktop Companion',
      connected: Boolean(windowsUrl),
      requiresHostOrAuth: true,
      statusLabel: windowsUrl ? 'Host configured' : 'Not installed (Browser sandbox)',
      detail: windowsUrl
        ? `Desktop companion host configured at ${windowsUrl}.`
        : 'Launching desktop apps, keyboard/mouse control, and local file operations require the native Windows companion app.',
      setupHint:
        'Install/run the local JARVIS Windows companion bridge and set JARVIS_WINDOWS_HOST_URL in your local environment.',
    },
    playwrightBrowser: {
      id: 'playwright_browser',
      label: 'Playwright Browser Automation',
      connected: Boolean(playwrightUrl),
      requiresHostOrAuth: true,
      statusLabel: playwrightUrl ? 'Host configured' : 'Not connected',
      detail: playwrightUrl
        ? `Playwright automation host configured at ${playwrightUrl}.`
        : 'Automated clicking, form filling, and multi-tab web tasks require a local Playwright automation host.',
      setupHint:
        'Run the local Playwright automation host and set JARVIS_PLAYWRIGHT_HOST_URL in your local environment.',
    },
    gmailOAuth: {
      id: 'gmail_oauth',
      label: 'Gmail Integration',
      connected: gmailConnected,
      requiresHostOrAuth: true,
      statusLabel: gmailConnected ? 'Connected via Google OAuth' : 'Authorization required',
      detail: gmailConnected
        ? 'Client-side Google OAuth is active for reading, summarizing, and drafting emails. Sending always asks for confirmation.'
        : 'Authorize Google Gmail access to read, search, summarize, and draft emails directly inside JARVIS.',
      setupHint: 'Approve the Gmail authorization prompt or connect your Google account in Settings.',
    },
    whatsappBusiness: {
      id: 'whatsapp_business',
      label: 'WhatsApp Business Platform',
      connected: whatsappConfigured,
      requiresHostOrAuth: true,
      statusLabel: whatsappConfigured ? 'API credentials present' : 'Not connected (Official API required)',
      detail: whatsappConfigured
        ? 'Official WhatsApp Business Platform API environment credentials detected. Outbound messages require explicit confirmation.'
        : 'Only the official WhatsApp Business Platform API (or an authorized desktop bridge) is supported — no unofficial browser scraping or account-risk hacks.',
      setupHint:
        'Configure Meta WhatsApp Business Platform credentials (WHATSAPP_BUSINESS_TOKEN & WHATSAPP_PHONE_NUMBER_ID) if eligible.',
    },
    activeHostUrl: windowsUrl ?? playwrightUrl,
  };
}

/**
 * Evaluates a requested OS, browser, or communication action honestly.
 * Blocks unconfirmed high-risk actions and never fakes execution when no host is connected.
 */
export function evaluateOsActionRequest(
  req: OsActionRequest,
  status: OsBridgeStatus,
): OsActionResponse {
  const riskLevel = ACTION_RISK_MAP[req.action];
  if (!riskLevel) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: false,
      riskLevel: 'info',
      code: 'INVALID_ACTION',
      message: `Unsupported action kind: "${String(req.action)}".`,
    };
  }

  const target = (req.target ?? '').trim();
  if (!target) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: false,
      riskLevel,
      code: 'INVALID_ACTION',
      message: 'An action target is required.',
    };
  }

  if (requiresExplicitConfirmation(riskLevel) && req.confirmed !== true) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: true,
      riskLevel,
      code: 'CONFIRMATION_REQUIRED',
      message: `Action "${req.action}" on "${target.slice(0, 80)}" is classified as ${riskLevel.replace(/_/g, ' ')} and requires explicit user confirmation before execution.`,
    };
  }

  // Match action to its required honest bridge
  const needsBrowser =
    req.action === 'browser_navigate' ||
    req.action === 'browser_click' ||
    req.action === 'browser_submit';
  const needsGmail = req.action === 'email_send';
  const needsWhatsApp = req.action === 'whatsapp_send';

  if (needsGmail && !status.gmailOAuth.connected) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: false,
      riskLevel,
      code: 'BRIDGE_NOT_CONNECTED',
      message:
        'Gmail is not authorized yet, so no email was sent. Authorize Google Gmail access first (drafting works immediately).',
      setupHint: status.gmailOAuth.setupHint,
    };
  }

  if (needsWhatsApp && !status.whatsappBusiness.connected) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: false,
      riskLevel,
      code: 'BRIDGE_NOT_CONNECTED',
      message:
        'WhatsApp Business Platform is not connected, so no message was sent. JARVIS only uses the official API — no unofficial automation.',
      setupHint: status.whatsappBusiness.setupHint,
    };
  }

  if (needsBrowser && !status.playwrightBrowser.connected) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: false,
      riskLevel,
      code: 'BRIDGE_NOT_CONNECTED',
      message:
        'Playwright browser automation host is not connected, so the browser action was not executed.',
      setupHint: status.playwrightBrowser.setupHint,
    };
  }

  if (!needsGmail && !needsWhatsApp && !needsBrowser && !status.windowsCompanion.connected) {
    return {
      ok: false,
      executed: false,
      requiresConfirmation: false,
      riskLevel,
      code: 'BRIDGE_NOT_CONNECTED',
      message:
        'The native Windows desktop companion is not running/connected, so JARVIS cannot execute OS-level commands yet.',
      setupHint: status.windowsCompanion.setupHint,
    };
  }

  // When a host URL IS configured later, we still never fabricate a fake success without calling it.
  return {
    ok: false,
    executed: false,
    requiresConfirmation: false,
    riskLevel,
    code: 'BRIDGE_NOT_CONNECTED',
    message: needsGmail
      ? 'Use the client-side Gmail confirmation dialog to send emails directly with your Google OAuth session.'
      : 'Host endpoint detected, but live RPC relay is not active in this web sandbox.',
  };
}
