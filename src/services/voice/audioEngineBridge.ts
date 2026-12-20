/**
 * Multiplexed Local Audio Engine WebSocket Bridge (`/ws/audio-engine` on port 3000).
 *
 * Connects the local Python audio engine (Silero VAD + custom ONNX/Whisper wake word
 * + faster-whisper STT) to VISION without exposing any extra network port.
 *
 * Security:
 * - Requires a shared token (process.env.JARVIS_AUDIO_ENGINE_TOKEN or ephemeral CSPRNG).
 * - Uses `crypto.timingSafeEqual` to avoid timing side-channels.
 * - Restricts WebSocket upgrades to loopback addresses (127.0.0.1 / ::1) by default.
 * - Browser clients subscribe via read-only SSE (`/api/v2/voice/events`) and NEVER
 *   receive the sidecar token.
 */

import crypto from 'node:crypto';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

export interface LocalAudioEngineStatus {
  connected: boolean;
  wsPath: string;
  device: string | null;
  cudaAvailable: boolean;
  sttModel: string | null;
  sttReady: boolean;
  vadEngine: string | null;
  wakeEngine: string | null;
  customWakeModelLoaded: boolean;
  chunkMs: number | null;
  lastEventAtIso: string | null;
  lastWakeAtIso: string | null;
  lastBargeInMs: number | null;
  lastError: string | null;
  requiresTokenEnv: boolean;
}

export interface AudioEngineEvent {
  type:
    | 'audio_ready'
    | 'wake_detected'
    | 'vad_state'
    | 'partial_transcript'
    | 'final_transcript'
    | 'barge_in'
    | 'status'
    | 'disconnected';
  timestampIso: string;
  payload: Record<string, unknown>;
}

type EventListener = (event: AudioEngineEvent) => void;

const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

let runtimeToken: string | null = null;
let wss: WebSocketServer | null = null;
let activeSocket: WebSocket | null = null;
const listeners = new Set<EventListener>();

let engineStatus: LocalAudioEngineStatus = {
  connected: false,
  wsPath: '/ws/audio-engine',
  device: null,
  cudaAvailable: false,
  sttModel: null,
  sttReady: false,
  vadEngine: null,
  wakeEngine: null,
  customWakeModelLoaded: false,
  chunkMs: null,
  lastEventAtIso: null,
  lastWakeAtIso: null,
  lastBargeInMs: null,
  lastError: null,
  requiresTokenEnv: false,
};

export function getAudioEngineToken(): string {
  const fromEnv = (process.env.JARVIS_AUDIO_ENGINE_TOKEN ?? '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  if (!runtimeToken) {
    runtimeToken = crypto.randomBytes(24).toString('hex');
  }
  return runtimeToken;
}

export function verifyAudioEngineToken(provided: string | null | undefined, expected?: string): boolean {
  const target = expected ?? getAudioEngineToken();
  if (!provided || !target) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(target, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isLoopbackRemote(req: IncomingMessage): boolean {
  const addr = req.socket?.remoteAddress ?? '';
  return LOOPBACK_ADDRS.has(addr);
}

export function getLocalAudioEngineStatus(): LocalAudioEngineStatus {
  return {
    ...engineStatus,
    requiresTokenEnv: !(process.env.JARVIS_AUDIO_ENGINE_TOKEN ?? '').trim(),
  };
}

export function subscribeAudioEngineEvents(fn: EventListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emitEvent(event: AudioEngineEvent): void {
  engineStatus.lastEventAtIso = event.timestampIso;
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // Ignore failing subscriber
    }
  }
}

export function sendCommandToAudioEngine(cmd: Record<string, unknown>): boolean {
  if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
    return false;
  }
  try {
    activeSocket.send(JSON.stringify(cmd));
    return true;
  } catch {
    return false;
  }
}

export function broadcastBargeInToAudioEngine(): boolean {
  return sendCommandToAudioEngine({ event: 'barge_in', timestampIso: new Date().toISOString() });
}

export function pushConfigToAudioEngine(cfg: Record<string, unknown>): boolean {
  return sendCommandToAudioEngine({ event: 'set_config', config: cfg });
}

export function attachAudioEngineBridge(server: HttpServer): WebSocketServer {
  if (wss) return wss;

  wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url ?? '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, 'http://127.0.0.1');
    } catch {
      socket.destroy();
      return;
    }

    if (parsed.pathname !== '/ws/audio-engine') {
      return;
    }

    if (!isLoopbackRemote(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const token =
      parsed.searchParams.get('token') ??
      String(req.headers['x-vision-audio-token'] ?? '');
    if (!verifyAudioEngineToken(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss!.handleUpgrade(req, socket, head, (ws) => {
      wss!.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    if (activeSocket && activeSocket !== ws && activeSocket.readyState === WebSocket.OPEN) {
      activeSocket.close(1000, 'Replaced by new audio engine connection');
    }
    activeSocket = ws;
    engineStatus = {
      ...engineStatus,
      connected: true,
      lastError: null,
      lastEventAtIso: new Date().toISOString(),
    };

    ws.on('message', (data) => {
      const nowIso = new Date().toISOString();
      try {
        const msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        const evt = String(msg.event ?? '');

        if (evt === 'audio_ready' || evt === 'status') {
          engineStatus = {
            ...engineStatus,
            connected: true,
            device: typeof msg.device === 'string' ? msg.device : engineStatus.device,
            cudaAvailable: typeof msg.cudaAvailable === 'boolean' ? msg.cudaAvailable : engineStatus.cudaAvailable,
            sttModel: typeof msg.sttModel === 'string' ? msg.sttModel : engineStatus.sttModel,
            sttReady: typeof msg.sttReady === 'boolean' ? msg.sttReady : engineStatus.sttReady,
            vadEngine: typeof msg.vadEngine === 'string' ? msg.vadEngine : engineStatus.vadEngine,
            wakeEngine: typeof msg.wakeEngine === 'string' ? msg.wakeEngine : engineStatus.wakeEngine,
            customWakeModelLoaded:
              typeof msg.customWakeModelLoaded === 'boolean'
                ? msg.customWakeModelLoaded
                : engineStatus.customWakeModelLoaded,
            chunkMs: typeof msg.chunkMs === 'number' ? msg.chunkMs : engineStatus.chunkMs,
            lastError: typeof msg.error === 'string' ? msg.error : null,
          };
          emitEvent({ type: evt, timestampIso: nowIso, payload: msg });
          return;
        }

        if (evt === 'wake_detected') {
          engineStatus.lastWakeAtIso = nowIso;
          emitEvent({ type: 'wake_detected', timestampIso: nowIso, payload: msg });
          return;
        }

        if (
          evt === 'vad_state' ||
          evt === 'partial_transcript' ||
          evt === 'final_transcript' ||
          evt === 'barge_in'
        ) {
          if (evt === 'barge_in' && typeof msg.stoppedInMs === 'number') {
            engineStatus.lastBargeInMs = msg.stoppedInMs;
          }
          emitEvent({ type: evt, timestampIso: nowIso, payload: msg });
        }
      } catch {
        engineStatus.lastError = 'Malformed JSON message from local audio engine.';
      }
    });

    ws.on('close', () => {
      if (activeSocket === ws) {
        activeSocket = null;
        engineStatus = { ...engineStatus, connected: false };
        emitEvent({ type: 'disconnected', timestampIso: new Date().toISOString(), payload: {} });
      }
    });

    ws.on('error', (err) => {
      engineStatus.lastError = err.message.slice(0, 200);
    });
  });

  return wss;
}
