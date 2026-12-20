import {
  type BrainSpec,
  getBrainById,
  getCandidateModelsForBrain,
  getVerifiedFreeModelSet,
} from './multiBrain/brains22.ts';
import {
  buildCacheKey,
  getCachedResponse,
  setCachedResponse,
} from './responseCache.ts';
import { logAuditEvent } from './latencyProfiler.ts';

export interface StreamOpenRouterParams {
  brainId?: string;
  brain?: BrainSpec;
  task: string;
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  apiKey?: string;
  isPrivate?: boolean;
  privateApproved?: boolean;
  allowPaid?: boolean;
  useCache?: boolean;
  upstreamUrl?: string;
  ttftTimeoutMs?: number;
  maxRetriesPerModel?: number;
  fetchImpl?: typeof fetch;
  onToken: (delta: string) => void;
  signal?: AbortSignal;
}

export interface StreamOpenRouterResult {
  content: string;
  model: string;
  brain: string;
  firstTokenMs: number;
  totalMs: number;
  cacheHit: boolean;
  cacheSource: 'none' | 'memory' | 'sqlite';
  fallbackUsed: boolean;
  attempts: Array<{ model: string; status: string; durationMs: number }>;
  privacyBlocked?: boolean;
}

const DEFAULT_UPSTREAM_URL = 'https://openrouter.ai/api/v1/chat/completions';

function stripThinkBlocksIncremental(
  chunk: string,
  state: { inThink: boolean; carry: string },
): string {
  let buf = state.carry + chunk;
  state.carry = '';
  let out = '';

  while (buf.length > 0) {
    if (state.inThink) {
      const closeIdx = buf.indexOf('</think>');
      if (closeIdx === -1) {
        if (buf.length > 10) state.carry = buf.slice(-10);
        return out;
      }
      buf = buf.slice(closeIdx + 8);
      state.inThink = false;
    } else {
      const openIdx = buf.indexOf('<think>');
      if (openIdx === -1) {
        const partialIdx = buf.lastIndexOf('<');
        if (partialIdx !== -1 && '<think>'.startsWith(buf.slice(partialIdx))) {
          out += buf.slice(0, partialIdx);
          state.carry = buf.slice(partialIdx);
        } else {
          out += buf;
        }
        return out;
      }
      out += buf.slice(0, openIdx);
      buf = buf.slice(openIdx + 7);
      state.inThink = true;
    }
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function streamOpenRouterV2(
  params: StreamOpenRouterParams,
): Promise<StreamOpenRouterResult> {
  const startAll = performance.now();
  const brain = params.brain ?? getBrainById(params.brainId ?? 'fast_chat');
  const attempts: StreamOpenRouterResult['attempts'] = [];

  // Privacy guard: never send private data to hosted models unless explicitly approved
  if (params.isPrivate && !params.privateApproved) {
    logAuditEvent({
      level: 'warn',
      category: 'safety',
      message: 'Blocked hosted call for private data without approval.',
      meta: { brain: brain.id, task: params.task },
    });
    const msg =
      'Privacy protection: this request contains private data and cannot be sent to hosted free models without your explicit approval.';
    params.onToken(msg);
    const totalMs = Number((performance.now() - startAll).toFixed(2));
    return {
      content: msg,
      model: 'privacy-gate-local',
      brain: brain.id,
      firstTokenMs: totalMs,
      totalMs,
      cacheHit: false,
      cacheSource: 'none',
      fallbackUsed: false,
      attempts,
      privacyBlocked: true,
    };
  }

  if (brain.localOnly && !params.privateApproved) {
    const msg = `The "${brain.name}" brain is configured as local-only. Start a local model backend on desktop to run it privately.`;
    params.onToken(msg);
    const totalMs = Number((performance.now() - startAll).toFixed(2));
    return {
      content: msg,
      model: brain.localFallback ?? 'local-only',
      brain: brain.id,
      firstTokenMs: totalMs,
      totalMs,
      cacheHit: false,
      cacheSource: 'none',
      fallbackUsed: false,
      attempts,
      privacyBlocked: true,
    };
  }

  // Response cache lookup (memory LRU -> SQLite)
  const useCache = params.useCache !== false && !params.isPrivate && (!params.history || params.history.length === 0);
  const cacheKey = buildCacheKey({
    message: params.message,
    task: params.task,
    brain: brain.id,
    systemPrompt: brain.systemPrompt,
  });

  if (useCache) {
    const hit = getCachedResponse(cacheKey);
    if (hit) {
      params.onToken(hit.content);
      const totalMs = Number((performance.now() - startAll).toFixed(2));
      logAuditEvent({
        level: 'info',
        category: 'cache',
        message: `Cache hit (${hit.source}) for ${params.task}.`,
        meta: { brain: brain.id, model: hit.model, totalMs },
      });
      return {
        content: hit.content,
        model: hit.model,
        brain: brain.id,
        firstTokenMs: totalMs,
        totalMs,
        cacheHit: true,
        cacheSource: hit.source,
        fallbackUsed: false,
        attempts: [{ model: hit.model, status: `cache:${hit.source}`, durationMs: totalMs }],
      };
    }
  }

  const apiKey = (params.apiKey ?? '').trim();
  if (!apiKey) {
    throw new Error('OpenRouter API key is not configured. Complete step 1 of the Setup Wizard.');
  }

  const freeSet = getVerifiedFreeModelSet();
  const candidates = getCandidateModelsForBrain(brain, freeSet, {
    allowPaid: params.allowPaid ?? brain.allowPaid,
  });
  if (candidates.length === 0) {
    candidates.push('openrouter/free');
  }

  const ttftLimit = Math.max(400, Math.min(30000, params.ttftTimeoutMs ?? brain.ttftTimeoutMs ?? 3000));
  const maxRetries = Math.max(0, Math.min(2, params.maxRetriesPerModel ?? 1));
  const upstreamUrl = params.upstreamUrl ?? DEFAULT_UPSTREAM_URL;
  const doFetch = params.fetchImpl ?? fetch;

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: brain.systemPrompt },
    ...(params.history ?? []).slice(-6),
    { role: 'user', content: params.message },
  ];

  let lastError = 'All candidate models failed.';

  for (let mIdx = 0; mIdx < candidates.length; mIdx += 1) {
    const model = candidates[mIdx];
    const isFallback = mIdx > 0;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (params.signal?.aborted) {
        throw new Error('Request cancelled.');
      }

      const attemptStart = performance.now();
      const controller = new AbortController();
      let gotFirstToken = false;
      let firstTokenMs = 0;

      const onExternalAbort = () => controller.abort();
      params.signal?.addEventListener('abort', onExternalAbort, { once: true });

      const ttftTimer = setTimeout(() => {
        if (!gotFirstToken) controller.abort();
      }, ttftLimit);

      try {
        const res = await doFetch(upstreamUrl, {
          method: 'POST',
          keepalive: true,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'X-Title': 'JARVIS Phase 1',
          },
          body: JSON.stringify({
            model,
            stream: true,
            temperature: brain.temperature,
            messages,
          }),
          signal: controller.signal,
        });

        if (res.status === 429) {
          clearTimeout(ttftTimer);
          const durationMs = Number((performance.now() - attemptStart).toFixed(2));
          attempts.push({ model, status: '429_rate_limited', durationMs });
          lastError = `Rate limited on ${model} (429)`;
          logAuditEvent({
            level: 'warn',
            category: 'stream',
            message: `HTTP 429 on ${model}, rotating to next candidate.`,
            meta: { brain: brain.id, model, attempt },
          });
          // Rotate immediately to the next candidate model on 429
          break;
        }

        if (!res.ok) {
          clearTimeout(ttftTimer);
          const durationMs = Number((performance.now() - attemptStart).toFixed(2));
          attempts.push({ model, status: `http_${res.status}`, durationMs });
          lastError = `Upstream HTTP ${res.status} on ${model}`;
          if (res.status >= 500 && attempt < maxRetries) {
            await sleep(180 * Math.pow(2, attempt));
            continue;
          }
          break;
        }

        if (!res.body) {
          clearTimeout(ttftTimer);
          const durationMs = Number((performance.now() - attemptStart).toFixed(2));
          attempts.push({ model, status: 'empty_body', durationMs });
          lastError = `Empty streaming body from ${model}`;
          break;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';
        let fullText = '';
        const thinkState = { inThink: false, carry: '' };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });

          const lines = sseBuffer.split(/\r?\n/);
          sseBuffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (dataStr === '[DONE]') continue;

            let parsed: {
              choices?: Array<{ delta?: { content?: string }; text?: string }>;
              error?: { message?: string };
            };
            try {
              parsed = JSON.parse(dataStr);
            } catch {
              continue;
            }
            if (parsed.error?.message) {
              throw new Error(parsed.error.message);
            }
            const piece = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text ?? '';
            if (!piece) continue;
            const clean = stripThinkBlocksIncremental(piece, thinkState);
            if (!clean) continue;

            if (!gotFirstToken) {
              gotFirstToken = true;
              clearTimeout(ttftTimer);
              firstTokenMs = Number((performance.now() - startAll).toFixed(2));
            }
            fullText += clean;
            params.onToken(clean);
          }
        }

        clearTimeout(ttftTimer);
        if (thinkState.carry && !thinkState.inThink) {
          fullText += thinkState.carry;
          params.onToken(thinkState.carry);
        }

        if (!fullText.trim()) {
          const durationMs = Number((performance.now() - attemptStart).toFixed(2));
          attempts.push({ model, status: 'no_tokens', durationMs });
          lastError = `No tokens emitted by ${model}`;
          break;
        }

        const totalMs = Number((performance.now() - startAll).toFixed(2));
        if (firstTokenMs === 0) firstTokenMs = totalMs;
        attempts.push({ model, status: 'ok', durationMs: Number((performance.now() - attemptStart).toFixed(2)) });

        if (useCache) {
          setCachedResponse({
            cacheKey,
            task: params.task,
            brain: brain.id,
            model,
            content: fullText,
          });
        }

        logAuditEvent({
          level: 'info',
          category: 'stream',
          message: `Completed stream via ${brain.id}.`,
          meta: { model, firstTokenMs, totalMs, fallbackUsed: isFallback },
        });

        return {
          content: fullText,
          model,
          brain: brain.id,
          firstTokenMs,
          totalMs,
          cacheHit: false,
          cacheSource: 'none',
          fallbackUsed: isFallback,
          attempts,
        };
      } catch (err) {
        clearTimeout(ttftTimer);
        const durationMs = Number((performance.now() - attemptStart).toFixed(2));
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const status = isAbort && !gotFirstToken ? 'ttft_timeout' : 'error';
        attempts.push({ model, status, durationMs });
        lastError = isAbort && !gotFirstToken
          ? `TTFT timeout (${ttftLimit} ms) on ${model}`
          : err instanceof Error
            ? err.message
            : 'Stream error';
        logAuditEvent({
          level: 'warn',
          category: 'stream',
          message: `Candidate ${model} failed (${status}), rotating.`,
          meta: { brain: brain.id, durationMs },
        });
        if (!isAbort && attempt < maxRetries) {
          await sleep(180 * Math.pow(2, attempt));
          continue;
        }
        break;
      } finally {
        params.signal?.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw new Error(lastError);
}

export async function testOpenRouterKey(apiKey: string, fetchImpl?: typeof fetch): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
  label?: string;
}> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, message: 'Enter an OpenRouter API key first.', latencyMs: 0 };
  }
  const t0 = performance.now();
  const doFetch = fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await doFetch('https://openrouter.ai/api/v1/auth/key', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Number((performance.now() - t0).toFixed(1));
    if (!res.ok) {
      return {
        ok: false,
        message: res.status === 401 ? 'Invalid OpenRouter API key (401).' : `OpenRouter returned HTTP ${res.status}.`,
        latencyMs,
      };
    }
    const data = (await res.json()) as { data?: { label?: string; limit_remaining?: number | null } };
    const label = data.data?.label || 'Verified';
    return {
      ok: true,
      message: `Connected (${latencyMs} ms). Key status: ${label}.`,
      latencyMs,
      label,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to reach OpenRouter.',
      latencyMs: Number((performance.now() - t0).toFixed(1)),
    };
  }
}
