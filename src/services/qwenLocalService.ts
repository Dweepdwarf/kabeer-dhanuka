/**
 * Local Qwen Offline & Fallback Brain Service.
 *
 * Connects directly to a local Qwen instance running via:
 *  - Ollama (`OLLAMA_BASE_URL`, default `http://127.0.0.1:11434`), OR
 *  - Any OpenAI-compatible local server (`QWEN_LOCAL_BASE_URL`, e.g. vLLM / LM Studio / llama.cpp).
 *
 * Strictly honest: reports `online: false` when no local server is reachable —
 * never fabricates or simulates Qwen replies.
 */

import type { ChatHistoryItem } from './chatHelpers.ts';

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_QWEN_MODEL = 'qwen2.5:7b-instruct';

export interface QwenLocalStatus {
  online: boolean;
  provider: 'ollama' | 'openai-compat' | 'none';
  baseUrl: string;
  activeModel: string;
  installedQwenModels: string[];
  setupHint: string | null;
  checkedAtIso: string;
  error: string | null;
}

export interface QwenLocalTurnParams {
  prompt: string;
  history: ChatHistoryItem[];
  systemInstruction: string;
  model?: string;
  maxTokens?: number;
  stream?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onFirstToken?: (ttftMs: number, model: string) => void;
  onDelta?: (delta: string) => void;
}

export interface QwenLocalTurnSuccess {
  ok: true;
  text: string;
  model: string;
  provider: 'ollama' | 'openai-compat';
  elapsedMs: number;
  ttftMs: number | null;
  tokensPerSec: number | null;
}

export interface QwenLocalTurnError {
  ok: false;
  status: number;
  code: string;
  error: string;
}

function getBaseUrls(): { ollamaUrl: string; openAiCompatUrl: string | null } {
  const ollamaUrl = (process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
  const openAiCompatUrl = process.env.QWEN_LOCAL_BASE_URL
    ? process.env.QWEN_LOCAL_BASE_URL.replace(/\/+$/, '')
    : null;
  return { ollamaUrl, openAiCompatUrl };
}

function getPreferredQwenModel(): string {
  return (process.env.QWEN_LOCAL_MODEL || DEFAULT_QWEN_MODEL).trim();
}

function pickBestQwenModel(models: string[], preferred: string): string {
  if (models.includes(preferred)) return preferred;
  const qwenMatch = models.find((m) => /qwen/i.test(m));
  if (qwenMatch) return qwenMatch;
  return preferred;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const callerSignal = init.signal;
  const onAbort = () => controller.abort();
  callerSignal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    callerSignal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Checks live availability of local Qwen via Ollama or OpenAI-compatible server.
 */
export async function getQwenLocalStatus(timeoutMs = 900): Promise<QwenLocalStatus> {
  const { ollamaUrl, openAiCompatUrl } = getBaseUrls();
  const preferred = getPreferredQwenModel();
  const checkedAtIso = new Date().toISOString();

  // 1. Check Ollama native `/api/tags`
  try {
    const res = await fetchWithTimeout(`${ollamaUrl}/api/tags`, { method: 'GET' }, timeoutMs);
    if (res.ok) {
      const json = (await res.json()) as { models?: Array<{ name?: string }> };
      const allModels = (json.models ?? [])
        .map((m) => (typeof m.name === 'string' ? m.name : ''))
        .filter(Boolean);
      const qwenModels = allModels.filter((m) => /qwen/i.test(m));
      const activeModel = pickBestQwenModel(allModels, preferred);
      const hasQwen = qwenModels.length > 0;
      return {
        online: hasQwen || allModels.length > 0,
        provider: 'ollama',
        baseUrl: ollamaUrl,
        activeModel,
        installedQwenModels: qwenModels,
        setupHint: hasQwen
          ? null
          : `Ollama is online, but no Qwen model is pulled yet. Run: ollama pull ${preferred}`,
        checkedAtIso,
        error: hasQwen ? null : `No Qwen model found in Ollama (${allModels.length} other models installed).`,
      };
    }
  } catch {
    // Fall through to check OpenAI-compatible URL if set
  }

  // 2. Check optional OpenAI-compatible server (`QWEN_LOCAL_BASE_URL`)
  if (openAiCompatUrl) {
    try {
      const res = await fetchWithTimeout(`${openAiCompatUrl}/v1/models`, { method: 'GET' }, timeoutMs);
      if (res.ok) {
        const json = (await res.json()) as { data?: Array<{ id?: string }> };
        const allModels = (json.data ?? [])
          .map((m) => (typeof m.id === 'string' ? m.id : ''))
          .filter(Boolean);
        const qwenModels = allModels.filter((m) => /qwen/i.test(m));
        return {
          online: allModels.length > 0,
          provider: 'openai-compat',
          baseUrl: openAiCompatUrl,
          activeModel: pickBestQwenModel(allModels, preferred),
          installedQwenModels: qwenModels,
          setupHint: null,
          checkedAtIso,
          error: null,
        };
      }
    } catch {
      // Fall through to honest offline report
    }
  }

  return {
    online: false,
    provider: 'none',
    baseUrl: openAiCompatUrl || ollamaUrl,
    activeModel: preferred,
    installedQwenModels: [],
    setupHint: `Install Ollama on your machine and run: ollama pull ${preferred} (set OLLAMA_BASE_URL if hosted elsewhere).`,
    checkedAtIso,
    error: `Local Qwen server is not reachable at ${openAiCompatUrl || ollamaUrl}.`,
  };
}

function buildMessages(
  systemInstruction: string,
  history: ChatHistoryItem[],
  prompt: string,
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  if (systemInstruction.trim()) {
    messages.push({ role: 'system', content: systemInstruction.trim() });
  }
  for (const h of history.slice(-12)) {
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: h.content,
    });
  }
  messages.push({ role: 'user', content: prompt });
  return messages;
}

/**
 * Executes a real turn against local Qwen (Ollama `/api/chat` NDJSON streaming
 * or OpenAI-compatible `/v1/chat/completions` SSE streaming).
 */
export async function runQwenLocalTurn(
  params: QwenLocalTurnParams,
): Promise<QwenLocalTurnSuccess | QwenLocalTurnError> {
  const status = await getQwenLocalStatus(800);
  if (!status.online || status.provider === 'none') {
    return {
      ok: false,
      status: 503,
      code: 'QWEN_LOCAL_OFFLINE',
      error: status.error ?? 'Local Qwen offline/fallback server is not reachable.',
    };
  }

  const targetModel = params.model || status.activeModel || getPreferredQwenModel();
  const messages = buildMessages(params.systemInstruction, params.history, params.prompt);
  const startMs = Date.now();
  const timeoutMs = params.timeoutMs ?? 45_000;
  let firstTokenAt: number | null = null;
  let text = '';

  const emitDelta = (delta: string) => {
    if (!delta) return;
    if (firstTokenAt === null) {
      firstTokenAt = Date.now();
      params.onFirstToken?.(firstTokenAt - startMs, targetModel);
    }
    text += delta;
    params.onDelta?.(delta);
  };

  try {
    if (status.provider === 'ollama') {
      const res = await fetchWithTimeout(
        `${status.baseUrl}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: targetModel,
            messages,
            stream: Boolean(params.stream && params.onDelta),
            options: params.maxTokens ? { num_predict: params.maxTokens } : undefined,
          }),
          signal: params.signal,
        },
        timeoutMs,
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          code: 'QWEN_OLLAMA_ERROR',
          error: errText || `Ollama returned HTTP ${res.status}.`,
        };
      }

      if (params.stream && params.onDelta && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const clean = line.trim();
            if (!clean) continue;
            try {
              const obj = JSON.parse(clean) as { message?: { content?: string } };
              if (obj.message?.content) {
                emitDelta(obj.message.content);
              }
            } catch {
              // Skip malformed NDJSON chunk
            }
          }
        }
      } else {
        const json = (await res.json()) as { message?: { content?: string } };
        const content = json.message?.content ?? '';
        emitDelta(content);
      }
    } else {
      // OpenAI-compatible local server (`/v1/chat/completions`)
      const res = await fetchWithTimeout(
        `${status.baseUrl}/v1/chat/completions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: targetModel,
            messages,
            stream: Boolean(params.stream && params.onDelta),
            max_tokens: params.maxTokens,
          }),
          signal: params.signal,
        },
        timeoutMs,
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          code: 'QWEN_LOCAL_HTTP_ERROR',
          error: errText || `Local Qwen server returned HTTP ${res.status}.`,
        };
      }

      if (params.stream && params.onDelta && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const clean = line.trim();
            if (!clean.startsWith('data:')) continue;
            const payload = clean.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const obj = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const delta = obj.choices?.[0]?.delta?.content;
              if (delta) emitDelta(delta);
            } catch {
              // Skip malformed SSE line
            }
          }
        }
      } else {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content ?? '';
        emitDelta(content);
      }
    }

    const elapsedMs = Date.now() - startMs;
    const finalText = text.trim();
    if (!finalText) {
      return {
        ok: false,
        status: 502,
        code: 'QWEN_EMPTY_RESPONSE',
        error: 'Local Qwen returned an empty response.',
      };
    }

    const approxTokens = Math.max(1, Math.round(finalText.length / 4));
    const tokensPerSec = elapsedMs > 0 ? Number(((approxTokens / elapsedMs) * 1000).toFixed(1)) : null;

    return {
      ok: true,
      text: finalText,
      model: targetModel,
      provider: status.provider,
      elapsedMs,
      ttftMs: firstTokenAt !== null ? Math.max(0, firstTokenAt - startMs) : null,
      tokensPerSec,
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      code: 'QWEN_LOCAL_UNREACHABLE',
      error: err instanceof Error ? err.message : 'Local Qwen request failed.',
    };
  }
}
