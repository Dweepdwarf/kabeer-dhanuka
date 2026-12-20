/**
 * Server-side Gemini Live Primary Brain (`gemini-4-live`).
 *
 * Uses the dedicated module-scope `liveAi` client configured with
 * `apiVersion: "v1beta"` and `'User-Agent': 'aistudio-build'` as required
 * for `@google/genai` 3.x Live API (`BidiGenerateContent`).
 *
 * Handles:
 *  1. Unified text / multimodal / reasoning turns via `runGeminiLiveTurn()`
 *     (streaming `outputTranscription` + text parts directly to the caller).
 *  2. Real-time bidirectional voice + camera WebSocket bridge at `/ws/gemini-live`
 *     (16 kHz PCM audio + <=1 FPS JPEG frames -> 24 kHz PCM audio + transcripts).
 *
 * API key stays strictly server-side in `process.env.GEMINI_API_KEY`.
 */

import type { Server as HttpServer } from 'node:http';
import {
  GoogleGenAI,
  InteractionStatus,
  Modality,
  ThinkingLevel,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import type { ChatHistoryItem } from './chatHelpers.ts';

export const GEMINI_LIVE_MODEL = 'gemini-4-live';
export const GEMINI_LIVE_DEFAULT_VOICE = 'Charon';

let cachedLiveAi: GoogleGenAI | null = null;
let cachedApiKey = '';

function getConfiguredApiKey(): string {
  return (process.env.GEMINI_API_KEY ?? '').trim();
}

export function isGeminiLiveConfigured(): boolean {
  const key = getConfiguredApiKey();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && !key.toLowerCase().startsWith('your_'));
}

/**
 * Shared module-scope `liveAi` client (rebuilt only if env key changes at runtime).
 */
export function getLiveAiClient(): GoogleGenAI | null {
  if (!isGeminiLiveConfigured()) return null;
  const key = getConfiguredApiKey();
  if (!cachedLiveAi || cachedApiKey !== key) {
    cachedApiKey = key;
    cachedLiveAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveAi;
}

export interface GeminiLiveStatus {
  model: string;
  configured: boolean;
  available: boolean;
  wsPath: string;
  note: string;
}

export function getGeminiLiveStatus(): GeminiLiveStatus {
  const configured = isGeminiLiveConfigured();
  return {
    model: GEMINI_LIVE_MODEL,
    configured,
    available: configured,
    wsPath: '/ws/gemini-live',
    note: configured
      ? 'Gemini Live (gemini-4-live) is configured as JARVIS primary brain via server-side Live API.'
      : 'GEMINI_API_KEY is not set in server environment. Add it in Settings → Secrets to activate Gemini Live; Qwen local handles offline/fallback.',
  };
}

export interface GeminiLiveTurnParams {
  prompt: string;
  history: ChatHistoryItem[];
  systemInstruction: string;
  imageBase64?: string;
  imageMimeType?: string;
  /** Mapped from Adaptive Thinking Level (0/1 omit for fastest dialogue; 2 -> LOW/MEDIUM; 3 -> HIGH). */
  adaptiveLevel?: 0 | 1 | 2 | 3;
  voiceName?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onFirstToken?: (ttftMs: number, model: string) => void;
  onDelta?: (delta: string) => void;
}

export interface GeminiLiveTurnSuccess {
  ok: true;
  text: string;
  model: string;
  elapsedMs: number;
  ttftMs: number | null;
  tokensPerSec: number | null;
}

export interface GeminiLiveTurnError {
  ok: false;
  status: number;
  code: string;
  error: string;
}

function formatHistoryContext(history: ChatHistoryItem[]): string {
  const trimmed = history.slice(-10);
  if (trimmed.length === 0) return '';
  const lines = trimmed.map((h) => `${h.role === 'assistant' ? 'JARVIS' : 'User'}: ${h.content.slice(0, 600)}`);
  return `Recent conversation context:\n${lines.join('\n')}\n\n`;
}

function mapThinkingLevel(level?: 0 | 1 | 2 | 3): ThinkingLevel | undefined {
  if (level === 2) return ThinkingLevel.MEDIUM;
  if (level === 3) return ThinkingLevel.HIGH;
  return undefined; // Omit on L0/L1 for fastest Live response
}

/**
 * Extracts an inline data-URI image from the prompt string if present.
 */
export function extractInlineImage(prompt: string): {
  cleanPrompt: string;
  imageBase64?: string;
  imageMimeType?: string;
} {
  const match = prompt.match(/data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=]+)/);
  if (!match) return { cleanPrompt: prompt };
  const cleanPrompt = prompt.replace(match[0], '[Attached image]').trim();
  return {
    cleanPrompt: cleanPrompt || 'Describe what is in this image.',
    imageMimeType: match[1],
    imageBase64: match[2],
  };
}

/**
 * Executes a single unified JARVIS turn through `gemini-4-live` via the server-side Live API.
 * Streams transcript/text deltas immediately as Gemini Live generates them.
 */
export async function runGeminiLiveTurn(
  params: GeminiLiveTurnParams,
): Promise<GeminiLiveTurnSuccess | GeminiLiveTurnError> {
  const liveAi = getLiveAiClient();
  if (!liveAi) {
    return {
      ok: false,
      status: 503,
      code: 'GEMINI_KEY_MISSING',
      error: 'GEMINI_API_KEY is not configured in server environment.',
    };
  }

  const startMs = Date.now();
  const timeoutMs = params.timeoutMs ?? 25_000;
  const thinkingLevel = mapThinkingLevel(params.adaptiveLevel);

  const inlineImg = params.imageBase64
    ? { cleanPrompt: params.prompt, imageBase64: params.imageBase64, imageMimeType: params.imageMimeType ?? 'image/jpeg' }
    : extractInlineImage(params.prompt);

  let settled = false;
  let accumulatedText = '';
  let firstTokenAt: number | null = null;
  let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

  return new Promise<GeminiLiveTurnSuccess | GeminiLiveTurnError>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (params.signal) {
        params.signal.removeEventListener('abort', onAbort);
      }
      if (session) {
        try {
          session.close();
        } catch {
          // Ignore already-closed socket
        }
        session = null;
      }
    };

    const finishOk = () => {
      if (settled) return;
      settled = true;
      const elapsedMs = Date.now() - startMs;
      const finalText = accumulatedText.trim();
      cleanup();
      if (!finalText) {
        resolve({
          ok: false,
          status: 502,
          code: 'GEMINI_EMPTY_RESPONSE',
          error: 'Gemini Live returned an empty response.',
        });
        return;
      }
      const ttftMs = firstTokenAt !== null ? Math.max(0, firstTokenAt - startMs) : null;
      const approxTokens = Math.max(1, Math.round(finalText.length / 4));
      const tokensPerSec = elapsedMs > 0 ? Number(((approxTokens / elapsedMs) * 1000).toFixed(1)) : null;
      resolve({
        ok: true,
        text: finalText,
        model: GEMINI_LIVE_MODEL,
        elapsedMs,
        ttftMs,
        tokensPerSec,
      });
    };

    const finishErr = (status: number, code: string, error: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ok: false, status, code, error });
    };

    const onAbort = () => {
      finishErr(499, 'ABORTED', 'Request aborted.');
    };

    if (params.signal?.aborted) {
      finishErr(499, 'ABORTED', 'Request aborted.');
      return;
    }
    params.signal?.addEventListener('abort', onAbort, { once: true });

    timer = setTimeout(() => {
      if (accumulatedText.trim().length > 0) {
        finishOk();
      } else {
        finishErr(504, 'GEMINI_LIVE_TIMEOUT', `Gemini Live timed out after ${timeoutMs} ms.`);
      }
    }, timeoutMs);

    const emitDelta = (delta: string) => {
      if (!delta) return;
      if (firstTokenAt === null) {
        firstTokenAt = Date.now();
        params.onFirstToken?.(firstTokenAt - startMs, GEMINI_LIVE_MODEL);
      }
      accumulatedText += delta;
      params.onDelta?.(delta);
    };

    liveAi.live
      .connect({
        model: GEMINI_LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: params.voiceName || GEMINI_LIVE_DEFAULT_VOICE },
            },
          },
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          systemInstruction: params.systemInstruction,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (settled) return;
            const sc = message.serverContent;

            // Stream spoken output transcription directly (canonical text from AUDIO Live turn)
            if (sc?.outputTranscription?.text) {
              emitDelta(sc.outputTranscription.text);
            }

            // Capture any explicit text parts if emitted alongside audio
            for (const part of sc?.modelTurn?.parts ?? []) {
              if (typeof part.text === 'string' && part.text.length > 0 && !sc?.outputTranscription?.text) {
                emitDelta(part.text);
              }
            }

            // Track interactionStatus when thinkingLevel is enabled; otherwise turnComplete ends turn
            if (thinkingLevel) {
              if (sc?.interactionStatus === InteractionStatus.IDLE) {
                finishOk();
              }
            } else if (sc?.turnComplete) {
              finishOk();
            }
          },
          onerror: (ev: ErrorEvent) => {
            const msg = ev?.message || 'Gemini Live WebSocket error.';
            finishErr(502, 'GEMINI_LIVE_ERROR', msg);
          },
          onclose: (ev: CloseEvent) => {
            if (settled) return;
            if (accumulatedText.trim().length > 0) {
              finishOk();
            } else {
              const reason = ev?.reason || `Connection closed (code ${ev?.code ?? 'unknown'}).`;
              finishErr(502, 'GEMINI_LIVE_CLOSED', reason);
            }
          },
        },
      })
      .then((connected) => {
        if (settled) {
          try {
            connected.close();
          } catch {
            // Ignore
          }
          return;
        }
        session = connected;

        // Send attached image frame if present (separate input per Live API rules)
        if (inlineImg.imageBase64) {
          session.sendRealtimeInput({
            video: {
              data: inlineImg.imageBase64,
              mimeType: inlineImg.imageMimeType || 'image/jpeg',
            },
          });
        }

        const composedText = `${formatHistoryContext(params.history)}${inlineImg.cleanPrompt}`.trim();
        session.sendRealtimeInput({ text: composedText });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Failed to connect to Gemini Live.';
        finishErr(502, 'GEMINI_LIVE_CONNECT_FAILED', msg);
      });
  });
}

/**
 * Attaches the real-time bidirectional Gemini Live WebSocket bridge to the HTTP server.
 * Clients connect to `/ws/gemini-live` and exchange:
 *  - Up:   `{ audio: base64Pcm16k }`, `{ video: base64Jpeg, mimeType? }`, `{ text: string }`
 *  - Down: `{ audio: base64Pcm24k }`, `{ inputTranscript }`, `{ outputTranscript }`,
 *          `{ interrupted: true }`, `{ interactionStatus }`, `{ ready: true, model }`,
 *          `{ error, fallback: 'qwen-local' }`
 */
export function attachGeminiLiveWebSocketBridge(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/gemini-live' });

  wss.on('connection', async (clientWs: WebSocket) => {
    const liveAi = getLiveAiClient();
    if (!liveAi) {
      clientWs.send(
        JSON.stringify({
          error: 'GEMINI_API_KEY is not configured. Use local Qwen offline/fallback mode.',
          fallback: 'qwen-local',
        }),
      );
      clientWs.close(1011, 'Gemini Live key missing');
      return;
    }

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    const pendingMessages: Array<Record<string, unknown>> = [];
    let closed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const forwardToSession = (msg: Record<string, unknown>) => {
      if (!session) {
        if (pendingMessages.length < 32) pendingMessages.push(msg);
        return;
      }
      if (typeof msg.audio === 'string' && msg.audio.length > 0) {
        session.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      } else if (typeof msg.video === 'string' && msg.video.length > 0) {
        session.sendRealtimeInput({
          video: {
            data: msg.video,
            mimeType: typeof msg.mimeType === 'string' ? msg.mimeType : 'image/jpeg',
          },
        });
      } else if (typeof msg.text === 'string' && msg.text.trim().length > 0) {
        session.sendRealtimeInput({ text: msg.text.trim() });
      }
    };

    clientWs.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (parsed.type === 'context' && typeof parsed.systemInstruction === 'string' && session) {
          session.sendContextUpdate({ systemInstruction: parsed.systemInstruction });
          return;
        }
        forwardToSession(parsed);
      } catch {
        // Ignore malformed frame
      }
    });

    clientWs.on('close', () => {
      closed = true;
      if (session) {
        try {
          session.close();
        } catch {
          // Ignore
        }
        session = null;
      }
    });

    try {
      const connected = await liveAi.live.connect({
        model: GEMINI_LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: GEMINI_LIVE_DEFAULT_VOICE },
            },
          },
          systemInstruction:
            'You are JARVIS, one unified calm, articulate, intelligent personal AI assistant. Answer naturally in English, Hindi, or Hinglish to match the user.',
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const sc = message.serverContent;
            if (sc?.inputTranscription?.text) {
              sendJson({ inputTranscript: sc.inputTranscription.text });
            }
            if (sc?.outputTranscription?.text) {
              sendJson({ outputTranscript: sc.outputTranscription.text });
            }
            for (const part of sc?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({ audio: part.inlineData.data, mimeType: 'audio/pcm;rate=24000' });
              }
            }
            if (sc?.interrupted) {
              sendJson({ interrupted: true });
            }
            if (sc?.interactionStatus) {
              sendJson({ interactionStatus: sc.interactionStatus });
            }
            if (sc?.turnComplete) {
              sendJson({ turnComplete: true });
            }
          },
          onerror: (ev: ErrorEvent) => {
            sendJson({
              error: ev?.message || 'Gemini Live connection error.',
              fallback: 'qwen-local',
            });
          },
          onclose: () => {
            sendJson({ closed: true });
          },
        },
      });

      if (closed) {
        try {
          connected.close();
        } catch {
          // Ignore
        }
        return;
      }
      session = connected;
      sendJson({ ready: true, model: GEMINI_LIVE_MODEL, voice: GEMINI_LIVE_DEFAULT_VOICE });
      while (pendingMessages.length > 0) {
        const queued = pendingMessages.shift();
        if (queued) forwardToSession(queued);
      }
    } catch (err) {
      sendJson({
        error: err instanceof Error ? err.message : 'Unable to connect to Gemini Live.',
        fallback: 'qwen-local',
      });
      clientWs.close(1011, 'Gemini Live unavailable');
    }
  });

  return wss;
}
