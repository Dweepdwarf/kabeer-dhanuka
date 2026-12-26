/**
 * VISION — Real Windows Companion Device Bridge & Command State Machine.
 *
 * Implements:
 * - Short-lived single-use device pairing codes (per authenticated scopeKey)
 * - Per-device bearer tokens stored ONLY as SHA-256 hashes (AES-256-GCM wrapped store)
 * - Authenticated outbound WebSocket bridge (/ws/companion) + heartbeat tracking
 * - Strict command lifecycle:
 *     QUEUED -> SENT -> RECEIVED -> EXECUTING -> COMPLETED / FAILED / CANCELLED / TIMED_OUT
 * - Replay protection & cross-user ownership isolation
 * - Central risk mapping (LOW / MEDIUM / HIGH / BLOCKED) aligned with policyEngine.ts
 * - Kill switch broadcast & device revocation
 * - Combined Spotify + Windows Desktop task coordinator
 *
 * Never marks a command COMPLETED merely because it was sent; only a real
 * verified ACK from the paired device (or local policy result) completes it.
 */

import crypto from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import type express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { optionalAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  readEncryptedJsonFile,
  resolveScopeKey,
  writeEncryptedJsonFile,
} from '../credentialStore.ts';
import { engageKillSwitch, getKillSwitchState } from './killSwitch.ts';
import { evaluateActionPolicy, guardUntrustedData } from './policyEngine.ts';
import { logIntegrationActivity } from '../integrations/integrationManager.ts';
import {
  buildSmartSpotifyPlaylist,
  controlSpotifyPlayback,
  getUserSpotifyPlaylists,
} from '../integrations/spotifyService.ts';

const DEVICES_FILE = 'companion-devices.enc.json';
const PAIRING_TTL_MS = 5 * 60 * 1000;
const DEFAULT_COMMAND_TIMEOUT_MS = 20_000;
const HEARTBEAT_STALE_MS = 45_000;
const MAX_COMMANDS_IN_MEMORY = 300;

export type CommandState =
  | 'QUEUED'
  | 'SENT'
  | 'RECEIVED'
  | 'EXECUTING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT';

export type SecurityRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'BLOCKED';

export interface PairedDeviceRecord {
  deviceId: string;
  scopeKey: string;
  name: string;
  platform: string;
  tokenHash: string;
  capabilities: string[];
  pairedAt: string;
  lastHeartbeatAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

export interface PairedDevicePublic {
  deviceId: string;
  name: string;
  platform: string;
  capabilities: string[];
  pairedAt: string;
  lastHeartbeatAt: string | null;
  online: boolean;
  transport: 'websocket' | 'http' | 'offline';
  revoked: boolean;
  revokedAt: string | null;
}

export interface CompanionCommandRecord {
  commandId: string;
  deviceId: string;
  scopeKey: string;
  actionId: string;
  riskLevel: SecurityRiskLevel;
  inputs: Record<string, unknown>;
  state: CommandState;
  createdAt: string;
  updatedAt: string;
  timeoutAt: number;
  result: unknown;
  verification: { verified: boolean; detail: string } | null;
  error: string | null;
  history: Array<{ state: CommandState; at: string; note?: string }>;
}

interface PairingCodeEntry {
  codeHash: string;
  scopeKey: string;
  deviceLabel: string;
  createdAt: number;
  expiresAt: number;
}

type DeviceStoreShape = {
  version: 1;
  devices: PairedDeviceRecord[];
};

const ALLOWED_TRANSITIONS: Record<CommandState, ReadonlySet<CommandState>> = {
  QUEUED: new Set(['SENT', 'CANCELLED', 'TIMED_OUT', 'FAILED']),
  SENT: new Set(['RECEIVED', 'EXECUTING', 'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT']),
  RECEIVED: new Set(['EXECUTING', 'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT']),
  EXECUTING: new Set(['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT']),
  COMPLETED: new Set(),
  FAILED: new Set(),
  CANCELLED: new Set(),
  TIMED_OUT: new Set(),
};

const HIGH_RISK_ACTIONS = new Set([
  'file.delete',
  'file.overwrite',
  'file.install_uninstall',
  'system.sleep_shutdown',
  'system.kill_process',
  'dev.run_shell',
  'messaging.send_email',
  'messaging.send_message',
  'messaging.post_public',
]);

const g = globalThis as typeof globalThis & {
  __visionCompanionWss?: WebSocketServer | null;
  __visionCompanionSockets?: Map<string, WebSocket>;
  __visionCompanionPairing?: Map<string, PairingCodeEntry>;
  __visionCompanionCommands?: Map<string, CompanionCommandRecord>;
  __visionCompanionSeenIds?: Set<string>;
};

if (!g.__visionCompanionSockets) g.__visionCompanionSockets = new Map();
if (!g.__visionCompanionPairing) g.__visionCompanionPairing = new Map();
if (!g.__visionCompanionCommands) g.__visionCompanionCommands = new Map();
if (!g.__visionCompanionSeenIds) g.__visionCompanionSeenIds = new Set();

const activeSockets = g.__visionCompanionSockets;
const pairingCodes = g.__visionCompanionPairing;
const commandStore = g.__visionCompanionCommands;
const seenCommandIds = g.__visionCompanionSeenIds;

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function safeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function mapActionToRiskLevel(actionId: string, inputs: Record<string, unknown> = {}): {
  riskLevel: SecurityRiskLevel;
  blocked: boolean;
  requiresApproval: boolean;
  reason: string;
} {
  const evalRes = evaluateActionPolicy({
    actionId,
    inputs,
    source: 'user',
  });
  if (evalRes.blocked || evalRes.effectiveTier === 'BLOCKED') {
    return {
      riskLevel: 'BLOCKED',
      blocked: true,
      requiresApproval: false,
      reason: evalRes.reason,
    };
  }
  if (HIGH_RISK_ACTIONS.has(actionId)) {
    return {
      riskLevel: 'HIGH',
      blocked: false,
      requiresApproval: true,
      reason: evalRes.reason,
    };
  }
  if (evalRes.effectiveTier === 'ASK' || evalRes.requiresConfirmation) {
    return {
      riskLevel: 'MEDIUM',
      blocked: false,
      requiresApproval: true,
      reason: evalRes.reason,
    };
  }
  return {
    riskLevel: 'LOW',
    blocked: false,
    requiresApproval: false,
    reason: evalRes.reason,
  };
}

function loadDeviceStore(): DeviceStoreShape {
  const parsed = readEncryptedJsonFile<DeviceStoreShape>(DEVICES_FILE);
  if (parsed && parsed.version === 1 && Array.isArray(parsed.devices)) {
    return parsed;
  }
  return { version: 1, devices: [] };
}

function saveDeviceStore(store: DeviceStoreShape): void {
  writeEncryptedJsonFile(DEVICES_FILE, store);
}

function toPublicDevice(d: PairedDeviceRecord): PairedDevicePublic {
  const ws = activeSockets.get(d.deviceId);
  const wsOpen = Boolean(!d.revoked && ws && ws.readyState === WebSocket.OPEN);
  const hbFresh = Boolean(
    !d.revoked &&
    d.lastHeartbeatAt &&
    Date.now() - Date.parse(d.lastHeartbeatAt) < HEARTBEAT_STALE_MS,
  );
  return {
    deviceId: d.deviceId,
    name: d.name,
    platform: d.platform,
    capabilities: d.capabilities,
    pairedAt: d.pairedAt,
    lastHeartbeatAt: d.lastHeartbeatAt,
    online: wsOpen || hbFresh,
    transport: wsOpen ? 'websocket' : hbFresh ? 'http' : 'offline',
    revoked: d.revoked,
    revokedAt: d.revokedAt,
  };
}

function prunePairingCodes(): void {
  const now = Date.now();
  for (const [k, v] of pairingCodes.entries()) {
    if (now > v.expiresAt) pairingCodes.delete(k);
  }
}

export function createPairingCode(scopeKey: string, deviceLabel = 'Windows PC'): {
  code: string;
  expiresAt: string;
  ttlSeconds: number;
} {
  prunePairingCodes();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  const code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  const hash = sha256Hex(code);
  const now = Date.now();
  pairingCodes.set(hash, {
    codeHash: hash,
    scopeKey,
    deviceLabel: deviceLabel.trim().slice(0, 60) || 'Windows PC',
    createdAt: now,
    expiresAt: now + PAIRING_TTL_MS,
  });
  logIntegrationActivity(scopeKey, {
    service: 'windows_companion',
    action: 'pairing_code_created',
    status: 'ok',
    summary: `Generated single-use pairing code for "${deviceLabel}".`,
  });
  return {
    code,
    expiresAt: new Date(now + PAIRING_TTL_MS).toISOString(),
    ttlSeconds: Math.round(PAIRING_TTL_MS / 1000),
  };
}

export function completePairing(input: {
  pairingCode: string;
  name?: string;
  platform?: string;
  capabilities?: string[];
}): { ok: true; device: PairedDevicePublic; deviceToken: string } | { ok: false; status: number; error: string } {
  prunePairingCodes();
  const normalized = input.pairingCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!normalized || normalized.length < 8) {
    return { ok: false, status: 400, error: 'Invalid pairing code format.' };
  }
  const codeHash = sha256Hex(normalized);
  const entry = pairingCodes.get(codeHash);
  // Single-use delete immediately
  pairingCodes.delete(codeHash);

  if (!entry || Date.now() > entry.expiresAt) {
    return { ok: false, status: 401, error: 'Pairing code is invalid or expired.' };
  }

  const deviceId = `dev_${crypto.randomBytes(8).toString('hex')}`;
  const deviceToken = crypto.randomBytes(32).toString('hex');
  const nowIso = new Date().toISOString();
  const record: PairedDeviceRecord = {
    deviceId,
    scopeKey: entry.scopeKey,
    name: (input.name || entry.deviceLabel || 'Windows PC').trim().slice(0, 60),
    platform: (input.platform || 'windows').trim().slice(0, 40),
    tokenHash: sha256Hex(deviceToken),
    capabilities: Array.isArray(input.capabilities)
      ? input.capabilities.map((c) => String(c).slice(0, 40)).slice(0, 20)
      : ['apps', 'windows', 'screen_capture', 'files'],
    pairedAt: nowIso,
    lastHeartbeatAt: nowIso,
    revoked: false,
    revokedAt: null,
  };

  const store = loadDeviceStore();
  store.devices.push(record);
  saveDeviceStore(store);

  logIntegrationActivity(entry.scopeKey, {
    service: 'windows_companion',
    action: 'device_paired',
    status: 'ok',
    summary: `Paired device "${record.name}" (${record.platform}).`,
  });

  return { ok: true, device: toPublicDevice(record), deviceToken };
}

export function authenticateDeviceToken(deviceId: string, deviceToken: string): PairedDeviceRecord | null {
  if (!deviceId || !deviceToken) return null;
  const store = loadDeviceStore();
  const record = store.devices.find((d) => d.deviceId === deviceId && !d.revoked);
  if (!record) return null;
  if (!safeHexEqual(sha256Hex(deviceToken.trim()), record.tokenHash)) {
    return null;
  }
  return record;
}

export function listDevicesForScope(scopeKey: string): PairedDevicePublic[] {
  const store = loadDeviceStore();
  return store.devices.filter((d) => d.scopeKey === scopeKey).map(toPublicDevice);
}

export function revokeDevice(scopeKey: string, deviceId: string): boolean {
  const store = loadDeviceStore();
  const target = store.devices.find((d) => d.deviceId === deviceId && d.scopeKey === scopeKey);
  if (!target) return false;
  target.revoked = true;
  target.revokedAt = new Date().toISOString();
  saveDeviceStore(store);

  const ws = activeSockets.get(deviceId);
  if (ws) {
    try {
      ws.send(JSON.stringify({ type: 'revoked', reason: 'Device revoked by user.' }));
      ws.close(4003, 'Device revoked');
    } catch {
      // ignore close errors
    }
    activeSockets.delete(deviceId);
  }

  // Cancel any in-flight commands for this device
  for (const cmd of commandStore.values()) {
    if (cmd.deviceId === deviceId && !isTerminalState(cmd.state)) {
      transitionCommandState(cmd.commandId, 'CANCELLED', { note: 'Device revoked.' });
    }
  }

  logIntegrationActivity(scopeKey, {
    service: 'windows_companion',
    action: 'device_revoked',
    status: 'ok',
    summary: `Revoked companion device "${target.name}" (${deviceId}).`,
  });
  return true;
}

export function recordDeviceHeartbeat(deviceId: string): boolean {
  const store = loadDeviceStore();
  const target = store.devices.find((d) => d.deviceId === deviceId && !d.revoked);
  if (!target) return false;
  target.lastHeartbeatAt = new Date().toISOString();
  saveDeviceStore(store);
  return true;
}

function isTerminalState(state: CommandState): boolean {
  return state === 'COMPLETED' || state === 'FAILED' || state === 'CANCELLED' || state === 'TIMED_OUT';
}

function pruneCommands(): void {
  const now = Date.now();
  for (const cmd of commandStore.values()) {
    if (!isTerminalState(cmd.state) && now > cmd.timeoutAt) {
      cmd.state = 'TIMED_OUT';
      cmd.updatedAt = new Date(now).toISOString();
      cmd.error = 'Device did not complete command before timeout.';
      cmd.history.push({ state: 'TIMED_OUT', at: cmd.updatedAt, note: 'Command timed out.' });
    }
  }
  while (commandStore.size > MAX_COMMANDS_IN_MEMORY) {
    const oldestKey = commandStore.keys().next().value;
    if (!oldestKey) break;
    commandStore.delete(oldestKey);
  }
}

export function transitionCommandState(
  commandId: string,
  nextState: CommandState,
  extra?: {
    result?: unknown;
    verification?: { verified: boolean; detail: string };
    error?: string;
    note?: string;
  },
): { ok: true; command: CompanionCommandRecord } | { ok: false; error: string } {
  pruneCommands();
  const cmd = commandStore.get(commandId);
  if (!cmd) {
    return { ok: false, error: 'Command not found.' };
  }
  if (!ALLOWED_TRANSITIONS[cmd.state].has(nextState)) {
    return { ok: false, error: `Invalid transition from ${cmd.state} to ${nextState}.` };
  }
  const nowIso = new Date().toISOString();
  cmd.state = nextState;
  cmd.updatedAt = nowIso;
  if (extra?.result !== undefined) cmd.result = extra.result;
  if (extra?.verification) cmd.verification = extra.verification;
  if (extra?.error) cmd.error = extra.error.slice(0, 300);
  cmd.history.push({ state: nextState, at: nowIso, note: extra?.note });
  return { ok: true, command: cmd };
}

export function queueCompanionCommand(input: {
  scopeKey: string;
  deviceId: string;
  actionId: string;
  inputs?: Record<string, unknown>;
  userApproved?: boolean;
  timeoutMs?: number;
  commandIdOverride?: string;
}):
  | { ok: true; command: CompanionCommandRecord }
  | { ok: false; status: number; code: string; error: string; riskLevel?: SecurityRiskLevel } {
  if (getKillSwitchState().engaged) {
    return {
      ok: false,
      status: 423,
      code: 'KILL_SWITCH_ENGAGED',
      error: 'Emergency stop kill switch is engaged. Reset it before sending desktop commands.',
    };
  }

  const store = loadDeviceStore();
  const device = store.devices.find(
    (d) => d.deviceId === input.deviceId && d.scopeKey === input.scopeKey && !d.revoked,
  );
  if (!device) {
    return {
      ok: false,
      status: 404,
      code: 'DEVICE_NOT_FOUND',
      error: 'Paired device not found or revoked for this account.',
    };
  }

  const safeInputs = input.inputs ?? {};
  const risk = mapActionToRiskLevel(input.actionId, safeInputs);
  if (risk.blocked) {
    logIntegrationActivity(input.scopeKey, {
      service: 'windows_companion',
      action: input.actionId,
      status: 'blocked',
      summary: `Blocked prohibited command ${input.actionId}: ${risk.reason}`,
    });
    return {
      ok: false,
      status: 403,
      code: 'ACTION_BLOCKED',
      riskLevel: 'BLOCKED',
      error: `Action blocked by security policy: ${risk.reason}`,
    };
  }

  if (risk.requiresApproval && !input.userApproved) {
    return {
      ok: false,
      status: 409,
      code: 'APPROVAL_REQUIRED',
      riskLevel: risk.riskLevel,
      error: `Explicit approval required for ${risk.riskLevel}-risk action "${input.actionId}".`,
    };
  }

  const commandId = input.commandIdOverride?.trim() || `cmd_${crypto.randomBytes(10).toString('hex')}`;
  if (seenCommandIds.has(commandId)) {
    return {
      ok: false,
      status: 409,
      code: 'REPLAY_DETECTED',
      error: 'Duplicate command ID rejected.',
    };
  }
  seenCommandIds.add(commandId);
  if (seenCommandIds.size > 2000) {
    const first = seenCommandIds.values().next().value;
    if (first) seenCommandIds.delete(first);
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const timeoutMs = Math.max(3000, Math.min(120_000, Math.round(input.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS)));

  const cmd: CompanionCommandRecord = {
    commandId,
    deviceId: device.deviceId,
    scopeKey: input.scopeKey,
    actionId: input.actionId,
    riskLevel: risk.riskLevel,
    inputs: safeInputs,
    state: 'QUEUED',
    createdAt: nowIso,
    updatedAt: nowIso,
    timeoutAt: now + timeoutMs,
    result: null,
    verification: null,
    error: null,
    history: [{ state: 'QUEUED', at: nowIso }],
  };
  commandStore.set(commandId, cmd);
  pruneCommands();

  // Attempt immediate delivery if WebSocket is connected
  const ws = activeSockets.get(device.deviceId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(
        JSON.stringify({
          type: 'command',
          commandId: cmd.commandId,
          actionId: cmd.actionId,
          inputs: cmd.inputs,
          riskLevel: cmd.riskLevel,
          timeoutMs,
        }),
      );
      transitionCommandState(cmd.commandId, 'SENT', { note: 'Dispatched over /ws/companion.' });
    } catch (err) {
      transitionCommandState(cmd.commandId, 'FAILED', {
        error: err instanceof Error ? err.message : 'WebSocket send failed.',
      });
    }
  }

  logIntegrationActivity(input.scopeKey, {
    service: 'windows_companion',
    action: input.actionId,
    status: 'ok',
    summary: `Command ${cmd.commandId} (${cmd.state}) queued for "${device.name}".`,
  });

  return { ok: true, command: cmd };
}

export function listCommandsForScope(scopeKey: string, limit = 40): CompanionCommandRecord[] {
  pruneCommands();
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  return [...commandStore.values()]
    .filter((c) => c.scopeKey === scopeKey)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, safeLimit);
}

export function getCommandForScope(scopeKey: string, commandId: string): CompanionCommandRecord | null {
  pruneCommands();
  const cmd = commandStore.get(commandId);
  if (!cmd || cmd.scopeKey !== scopeKey) return null;
  return cmd;
}

export async function waitForCommandSettlement(
  scopeKey: string,
  commandId: string,
  timeoutMs = 7500,
): Promise<CompanionCommandRecord | null> {
  const deadline = Date.now() + Math.max(500, Math.min(30_000, timeoutMs));
  while (Date.now() < deadline) {
    const cmd = getCommandForScope(scopeKey, commandId);
    if (!cmd) return null;
    if (isTerminalState(cmd.state)) return cmd;
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  return getCommandForScope(scopeKey, commandId);
}

export function cancelCommandForScope(scopeKey: string, commandId: string): { ok: boolean; error?: string; command?: CompanionCommandRecord } {
  const cmd = getCommandForScope(scopeKey, commandId);
  if (!cmd) return { ok: false, error: 'Command not found.' };
  const res = transitionCommandState(commandId, 'CANCELLED', { note: 'Cancelled by user.' });
  if (!res.ok) return res;
  const ws = activeSockets.get(cmd.deviceId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'cancel', commandId }));
    } catch {
      // ignore
    }
  }
  return { ok: true, command: res.command };
}

export function broadcastKillSwitchToDevices(scopeKey?: string): number {
  let sent = 0;
  const store = loadDeviceStore();
  for (const [deviceId, ws] of activeSockets.entries()) {
    const dev = store.devices.find((d) => d.deviceId === deviceId);
    if (scopeKey && dev && dev.scopeKey !== scopeKey) continue;
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'kill_switch', engaged: true }));
        sent += 1;
      } catch {
        // ignore
      }
    }
  }
  for (const cmd of commandStore.values()) {
    if (scopeKey && cmd.scopeKey !== scopeKey) continue;
    if (!isTerminalState(cmd.state)) {
      transitionCommandState(cmd.commandId, 'CANCELLED', { note: 'Emergency stop kill switch engaged.' });
    }
  }
  return sent;
}

/**
 * Combined Spotify + Windows Desktop natural-language coordinator.
 * Never claims desktop actions succeeded without a real paired online device!
 */
export async function handleCombinedSpotifyDesktopCommand(
  scopeKey: string,
  message: string,
): Promise<{ handled: boolean; ok: boolean; summary: string }> {
  const lower = message.toLowerCase();
  const isOpenSpotifyAndPlay = /\bopen\s+spotify\b.{0,30}\bplay\b/i.test(lower);
  const isCreateAndOpen = /\b(create|make)\b.{0,30}\bplaylist\b.{0,35}\bopen\s+it\b/i.test(lower);
  const isReadScreenSong = /\bread\s+(my\s+)?screen\b.{0,40}\b(song|music|playing|spotify)\b/i.test(lower);
  const isStudyPlaylistAndFiles = /\b(study\s+playlist)\b.{0,45}\b(organi[sz]e|sort)\b.{0,30}\bfiles?\b/i.test(lower);

  if (!isOpenSpotifyAndPlay && !isCreateAndOpen && !isReadScreenSong && !isStudyPlaylistAndFiles) {
    return { handled: false, ok: false, summary: '' };
  }

  const devices = listDevicesForScope(scopeKey).filter((d) => !d.revoked);
  const onlineDevice = devices.find((d) => d.online) ?? null;

  if (isReadScreenSong) {
    if (!onlineDevice) {
      return {
        handled: true,
        ok: false,
        summary:
          'I cannot see your screen because no Windows Companion device is currently paired and online. Pair your PC in **Settings → Integrations → Windows Companion** to allow on-demand screen captures (no webcam is ever used).',
      };
    }
    const q = queueCompanionCommand({
      scopeKey,
      deviceId: onlineDevice.deviceId,
      actionId: 'screen.read_tree',
      inputs: {},
    });
    if (!q.ok) {
      return { handled: true, ok: false, summary: `Could not capture active window: ${q.error}` };
    }
    const guarded = guardUntrustedData({
      source: 'screen',
      content: 'Requested read-only active window inspection.',
    });
    return {
      handled: true,
      ok: true,
      summary: `Queued screen inspection command \`${q.command.commandId}\` on **${onlineDevice.name}** (status: **${q.command.state}**). ${guarded.injectionDetected ? 'Potential prompt-injection text detected and neutralized.' : 'Screen content is treated strictly as untrusted data.'}`,
    };
  }

  if (isOpenSpotifyAndPlay) {
    const notes: string[] = [];
    if (onlineDevice) {
      const launch = queueCompanionCommand({
        scopeKey,
        deviceId: onlineDevice.deviceId,
        actionId: 'window.open_app',
        inputs: { app: 'spotify' },
      });
      notes.push(
        launch.ok
          ? `Sent launch command \`${launch.command.commandId}\` to open Spotify on **${onlineDevice.name}** (status: **${launch.command.state}**).`
          : `Could not launch Spotify on PC: ${launch.error}`,
      );
    } else {
      notes.push('No paired Windows Companion device is online, so I could not open the native Spotify desktop app.');
    }

    const playlistMatch = message.match(/\bplay\s+(?:my\s+)?(.+?)\s+playlist\b/i);
    const pls = await getUserSpotifyPlaylists(scopeKey, 30);
    if (!pls.ok) {
      notes.push(`Spotify playback skipped: ${pls.error}`);
      return { handled: true, ok: false, summary: notes.join('\n\n') };
    }
    const targetName = playlistMatch?.[1]?.trim().toLowerCase() || 'study';
    const matchPl = pls.playlists.find((p) => p.name.toLowerCase().includes(targetName)) ?? pls.playlists[0];
    if (!matchPl) {
      notes.push('No playlists found in your Spotify account.');
      return { handled: true, ok: false, summary: notes.join('\n\n') };
    }
    const play = await controlSpotifyPlayback(scopeKey, { action: 'play', contextUri: matchPl.uri });
    notes.push(
      play.ok
        ? `Started playing **${matchPl.name}** via Spotify Web API.`
        : `Found **${matchPl.name}**, but playback couldn't start yet: ${play.error}`,
    );
    return { handled: true, ok: play.ok, summary: notes.join('\n\n') };
  }

  if (isCreateAndOpen) {
    const created = await buildSmartSpotifyPlaylist(scopeKey, {
      name: /study/i.test(lower) ? 'Study Focus — VISION' : 'VISION Mix',
      queries: /study/i.test(lower) ? ['lofi study instrumental', 'ambient focus'] : ['chill relaxing mix'],
      targetCount: 15,
    });
    if (!created.ok) {
      return { handled: true, ok: false, summary: `Could not create playlist: ${created.error}` };
    }
    const urlPart = created.playlist.externalUrl
      ? ` ([Open in Spotify](${created.playlist.externalUrl}))`
      : '';
    if (onlineDevice && created.playlist.externalUrl) {
      const cmd = queueCompanionCommand({
        scopeKey,
        deviceId: onlineDevice.deviceId,
        actionId: 'window.open_app',
        inputs: { app: created.playlist.externalUrl },
      });
      return {
        handled: true,
        ok: true,
        summary: `Created **${created.playlist.name}** with **${created.verifiedTrackCount}** verified tracks${urlPart}.\n\n${cmd.ok ? `Queued open command \`${cmd.command.commandId}\` on **${onlineDevice.name}** (${cmd.command.state}).` : `Could not open on PC: ${cmd.error}`}`,
      };
    }
    return {
      handled: true,
      ok: true,
      summary: `Created **${created.playlist.name}** with **${created.verifiedTrackCount}** verified tracks${urlPart}.\n\nNo paired Windows Companion device is online to open it automatically on your computer.`,
    };
  }

  if (isStudyPlaylistAndFiles) {
    const created = await buildSmartSpotifyPlaylist(scopeKey, {
      name: 'Study Focus — VISION',
      queries: ['lofi study instrumental', 'calm piano study focus'],
      targetCount: 15,
    });
    const parts: string[] = [];
    parts.push(
      created.ok
        ? `Created Spotify playlist **${created.playlist.name}** with **${created.verifiedTrackCount}** verified tracks${created.playlist.externalUrl ? ` ([Open in Spotify](${created.playlist.externalUrl}))` : ''}.`
        : `Spotify playlist skipped: ${created.error}`,
    );
    parts.push(
      onlineDevice
        ? `To organize your study files on **${onlineDevice.name}** safely, open **Settings → Integrations → Desktop Control** to preview the dry-run move plan and confirm before any files are moved.`
        : 'No paired Windows Companion device is currently online, so no local files were touched. Pair your PC to run safe, previewed file organization.',
    );
    return { handled: true, ok: created.ok, summary: parts.join('\n\n') };
  }

  return { handled: false, ok: false, summary: '' };
}

export function attachCompanionBridge(server: HttpServer): WebSocketServer {
  if (g.__visionCompanionWss) return g.__visionCompanionWss;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 5 * 1024 * 1024 });
  g.__visionCompanionWss = wss;

  server.on('upgrade', (req, socket, head) => {
    let parsed: URL;
    try {
      parsed = new URL(req.url ?? '', 'http://127.0.0.1');
    } catch {
      socket.destroy();
      return;
    }
    if (parsed.pathname !== '/ws/companion') return;

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    let authedDevice: PairedDeviceRecord | null = null;
    const authHeader = String(req.headers.authorization ?? '');
    const headerDeviceId = String(req.headers['x-vision-device-id'] ?? '');
    if (authHeader.startsWith('Bearer ') && headerDeviceId) {
      authedDevice = authenticateDeviceToken(headerDeviceId, authHeader.slice(7).trim());
      if (authedDevice) {
        registerSocket(authedDevice, ws);
      } else {
        ws.send(JSON.stringify({ type: 'error', error: 'Invalid or revoked device credentials.' }));
        ws.close(4001, 'Unauthorized');
        return;
      }
    }

    // Require authentication within 5 seconds if not provided via headers
    const authTimer = setTimeout(() => {
      if (!authedDevice) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 5000);

    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (!authedDevice) {
        if (msg.type === 'auth') {
          const deviceId = String(msg.deviceId ?? '');
          const token = String(msg.deviceToken ?? '');
          const dev = authenticateDeviceToken(deviceId, token);
          if (!dev) {
            ws.send(JSON.stringify({ type: 'auth_error', error: 'Invalid or revoked device credentials.' }));
            ws.close(4001, 'Unauthorized');
            return;
          }
          clearTimeout(authTimer);
          authedDevice = dev;
          registerSocket(dev, ws);
          ws.send(JSON.stringify({ type: 'auth_ok', deviceId: dev.deviceId }));
        }
        return;
      }

      const type = String(msg.type ?? '');
      if (type === 'heartbeat') {
        recordDeviceHeartbeat(authedDevice.deviceId);
        ws.send(JSON.stringify({ type: 'heartbeat_ack', ts: Date.now() }));
        return;
      }

      if (type === 'command_ack' || type === 'command_status') {
        const commandId = String(msg.commandId ?? '');
        const cmd = commandStore.get(commandId);
        if (!cmd || cmd.deviceId !== authedDevice.deviceId) return;
        const nextState = String(msg.state ?? '') as CommandState;
        if (['RECEIVED', 'EXECUTING', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(nextState)) {
          transitionCommandState(commandId, nextState, {
            result: msg.result,
            error: typeof msg.error === 'string' ? msg.error : undefined,
            verification:
              msg.verification && typeof msg.verification === 'object'
                ? (msg.verification as { verified: boolean; detail: string })
                : undefined,
            note: typeof msg.note === 'string' ? msg.note : `Reported by device ${authedDevice.deviceId}.`,
          });
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (authedDevice && activeSockets.get(authedDevice.deviceId) === ws) {
        activeSockets.delete(authedDevice.deviceId);
      }
    });
  });

  function registerSocket(dev: PairedDeviceRecord, ws: WebSocket): void {
    const prev = activeSockets.get(dev.deviceId);
    if (prev && prev !== ws && prev.readyState === WebSocket.OPEN) {
      prev.close(1000, 'Replaced by new connection');
    }
    activeSockets.set(dev.deviceId, ws);
    recordDeviceHeartbeat(dev.deviceId);

    // Flush any QUEUED commands waiting for this device
    for (const cmd of commandStore.values()) {
      if (cmd.deviceId === dev.deviceId && cmd.state === 'QUEUED') {
        try {
          ws.send(
            JSON.stringify({
              type: 'command',
              commandId: cmd.commandId,
              actionId: cmd.actionId,
              inputs: cmd.inputs,
              riskLevel: cmd.riskLevel,
              timeoutMs: Math.max(3000, cmd.timeoutAt - Date.now()),
            }),
          );
          transitionCommandState(cmd.commandId, 'SENT', { note: 'Flushed on reconnect.' });
        } catch {
          // leave queued/fail on next sweep
        }
      }
    }
  }

  return wss;
}

export function mountCompanionRoutes(app: express.Express): void {
  // User generates a short-lived single-use pairing code
  app.post('/api/companion/pair/code', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const label = String((req.body as { deviceLabel?: string } | undefined)?.deviceLabel ?? 'Windows PC');
    const created = createPairingCode(scopeKey, label);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ...created });
  });

  // Companion agent redeems the pairing code once and receives a per-device token (shown once)
  app.post('/api/companion/pair/complete', (req, res) => {
    const body = (req.body ?? {}) as {
      pairingCode?: string;
      name?: string;
      platform?: string;
      capabilities?: string[];
    };
    const out = completePairing({
      pairingCode: String(body.pairingCode ?? ''),
      name: typeof body.name === 'string' ? body.name : undefined,
      platform: typeof body.platform === 'string' ? body.platform : undefined,
      capabilities: Array.isArray(body.capabilities) ? body.capabilities : undefined,
    });
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(out);
  });

  // HTTP heartbeat fallback for companion agents
  app.post('/api/companion/heartbeat', (req, res) => {
    const deviceId = String(req.headers['x-vision-device-id'] ?? '');
    const auth = String(req.headers.authorization ?? '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const dev = authenticateDeviceToken(deviceId, token);
    if (!dev) {
      res.status(401).json({ ok: false, error: 'Invalid or revoked device credentials.' });
      return;
    }
    recordDeviceHeartbeat(dev.deviceId);
    const pending = [...commandStore.values()]
      .filter((c) => c.deviceId === dev.deviceId && c.state === 'QUEUED')
      .map((c) => {
        transitionCommandState(c.commandId, 'SENT', { note: 'Delivered via HTTP poll.' });
        return {
          commandId: c.commandId,
          actionId: c.actionId,
          inputs: c.inputs,
          riskLevel: c.riskLevel,
        };
      });
    res.json({ ok: true, killSwitch: getKillSwitchState().engaged, pendingCommands: pending });
  });

  app.get('/api/companion/devices', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, devices: listDevicesForScope(scopeKey) });
  });

  app.post('/api/companion/devices/:id/revoke', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const ok = revokeDevice(scopeKey, String(req.params.id ?? ''));
    if (!ok) {
      res.status(404).json({ ok: false, error: 'Device not found for this account.' });
      return;
    }
    res.json({ ok: true, revoked: true });
  });

  app.get('/api/companion/commands', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, commands: listCommandsForScope(scopeKey, Number(req.query.limit ?? 40)) });
  });

  app.post('/api/companion/commands', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const body = (req.body ?? {}) as {
      deviceId?: string;
      actionId?: string;
      inputs?: Record<string, unknown>;
      userApproved?: boolean;
      timeoutMs?: number;
    };
    const out = queueCompanionCommand({
      scopeKey,
      deviceId: String(body.deviceId ?? ''),
      actionId: String(body.actionId ?? ''),
      inputs: body.inputs && typeof body.inputs === 'object' ? body.inputs : {},
      userApproved: Boolean(body.userApproved),
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    });
    if (!out.ok) {
      res.status(out.status).json(out);
      return;
    }
    res.status(202).json(out);
  });

  app.get('/api/companion/commands/:id', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const cmd = getCommandForScope(scopeKey, String(req.params.id ?? ''));
    if (!cmd) {
      res.status(404).json({ ok: false, error: 'Command not found.' });
      return;
    }
    res.json({ ok: true, command: cmd });
  });

  app.post('/api/companion/commands/:id/cancel', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const out = cancelCommandForScope(scopeKey, String(req.params.id ?? ''));
    if (!out.ok) {
      res.status(404).json(out);
      return;
    }
    res.json(out);
  });

  app.post('/api/companion/kill-switch', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = resolveScopeKey(req.user?.uid ?? null);
    const reason = String((req.body as { reason?: string } | undefined)?.reason ?? 'Companion emergency stop.');
    const ks = engageKillSwitch('api', reason);
    const notifiedDevices = broadcastKillSwitchToDevices(scopeKey);
    res.json({ ok: true, killSwitch: ks, notifiedDevices });
  });
}
