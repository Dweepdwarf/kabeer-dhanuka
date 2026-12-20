/**
 * Express API Routes for Multi-Provider Hybrid Intelligence Orchestration.
 *
 * Mounted at `/api/providers/*`:
 *   GET  /api/providers/status          — All 5 providers, health, cooldowns, budget & model counts
 *   PUT  /api/providers/policy          — Update ₹0 spend cap, paid toggle, mode, weights, overrides
 *   POST /api/providers/discover        — Parallel live model discovery & verification
 *   POST /api/providers/health-check    — Clear stale cooldowns & re-verify providers
 *   POST /api/providers/route-preview   — Inspect live scoring breakdown without calling LLM
 *   POST /api/providers/chat            — Direct multi-provider completion with diagnostics
 *   POST /api/providers/chat/stream     — Direct multi-provider SSE stream with diagnostics
 *   POST /api/providers/parallel        — Parallel specialist brain execution
 *   GET  /api/providers/diagnostics     — Recent inference diagnostics ledger
 *   DELETE /api/providers/diagnostics   — Clear diagnostics ledger
 */

import type express from 'express';
import type { AuthRequest } from '../../middleware/auth.ts';
import { optionalAuth } from '../../middleware/auth.ts';
import { resolveScopeKey } from '../credentialStore.ts';
import { multiProviderOrchestrator } from './orchestrator.ts';
import {
  clearDiagnosticEntries,
  clearProviderCooldowns,
  getProviderPolicy,
  listDiagnosticEntries,
  saveProviderPolicy,
} from './providerStore.ts';
import type {
  PrivacyTier,
  ProviderChatMessage,
  ProviderId,
  ProviderPolicy,
  TaskKind,
} from './types.ts';

function scopeFromReq(req: AuthRequest): string {
  return resolveScopeKey(req.user?.uid ?? null);
}

function sanitizeHistory(raw: unknown): ProviderChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is { role: 'user' | 'assistant'; content: string } =>
        Boolean(item) &&
        typeof item === 'object' &&
        ((item as { role?: unknown }).role === 'user' ||
          (item as { role?: unknown }).role === 'assistant') &&
        typeof (item as { content?: unknown }).content === 'string',
    )
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
}

export function mountProviderRoutes(app: express.Express): void {
  app.get('/api/providers/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const summary = multiProviderOrchestrator.getStatusSummary(scopeKey);
    const recentDiagnostics = listDiagnosticEntries(scopeKey, 20);
    res.json({
      ok: true,
      ...summary,
      recentDiagnostics,
    });
  });

  app.put('/api/providers/policy', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const patch = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<ProviderPolicy>;
    saveProviderPolicy(scopeKey, patch);
    res.json({
      ok: true,
      ...multiProviderOrchestrator.getStatusSummary(scopeKey),
    });
  });

  app.post('/api/providers/discover', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      forceClearCooldowns?: boolean;
    };
    const discovery = await multiProviderOrchestrator.discoverAll(scopeKey, {
      forceClearCooldowns: Boolean(body.forceClearCooldowns),
    });
    res.json({
      ok: true,
      discovery,
      ...multiProviderOrchestrator.getStatusSummary(scopeKey),
    });
  });

  app.post('/api/providers/health-check', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      providerId?: ProviderId;
      clearCooldowns?: boolean;
    };
    if (body.clearCooldowns !== false) {
      clearProviderCooldowns(scopeKey, body.providerId);
    }
    const discovery = await multiProviderOrchestrator.discoverAll(scopeKey, {
      timeoutMs: 6_000,
    });
    res.json({
      ok: true,
      discovery,
      ...multiProviderOrchestrator.getStatusSummary(scopeKey),
    });
  });

  app.post('/api/providers/route-preview', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      prompt?: string;
      brainId?: string;
      task?: TaskKind;
      privacy?: PrivacyTier;
      requireVision?: boolean;
      requireTools?: boolean;
      history?: unknown;
    };
    const preview = multiProviderOrchestrator.rankCandidates(scopeKey, {
      scopeKey,
      brainId: String(body.brainId || 'fast_chat'),
      task: (body.task || 'chat') as TaskKind,
      prompt: String(body.prompt || 'hello'),
      systemInstruction: '',
      history: sanitizeHistory(body.history),
      privacy: body.privacy || 'public',
      requireVision: Boolean(body.requireVision),
      requireTools: Boolean(body.requireTools),
    });
    res.json({
      ok: true,
      policy: getProviderPolicy(scopeKey),
      privacyBlocked: preview.privacyBlocked,
      budgetBlocked: preview.budgetBlocked,
      blockedReason: preview.blockedReason,
      ranked: preview.ranked.slice(0, 12).map((r) => ({
        providerId: r.model.providerId,
        modelId: r.model.modelId,
        displayName: r.model.displayName,
        isFree: r.model.isFree,
        contextLength: r.model.contextLength,
        score: r.score,
      })),
    });
  });

  app.post('/api/providers/chat', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ ok: false, error: 'Prompt is required.' });
      return;
    }
    const result = await multiProviderOrchestrator.execute({
      scopeKey,
      brainId: String(body.brainId || 'fast_chat'),
      task: (body.task || 'chat') as TaskKind,
      prompt: prompt.slice(0, 12_000),
      systemInstruction: typeof body.systemInstruction === 'string' ? body.systemInstruction : 'You are VISION: calm, concise, and precise.',
      history: sanitizeHistory(body.history),
      privacy: (body.privacy as PrivacyTier) || 'public',
      privateApproved: body.privateApproved === true,
      paidApproved: body.paidApproved === true,
      requireVision: body.requireVision === true,
      imageDataUrl: typeof body.imageDataUrl === 'string' ? body.imageDataUrl : undefined,
      jsonMode: body.jsonMode === true,
      preferredProvider: typeof body.preferredProvider === 'string' ? (body.preferredProvider as ProviderId) : undefined,
      preferredModel: typeof body.preferredModel === 'string' ? body.preferredModel : undefined,
      stream: false,
    });
    res.status(result.ok ? 200 : result.privacyBlocked || result.budgetBlocked ? 403 : 503).json(result);
  });

  app.post('/api/providers/chat/stream', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ ok: false, error: 'Prompt is required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });

    const writeEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const result = await multiProviderOrchestrator.execute({
      scopeKey,
      brainId: String(body.brainId || 'fast_chat'),
      task: (body.task || 'chat') as TaskKind,
      prompt: prompt.slice(0, 12_000),
      systemInstruction: typeof body.systemInstruction === 'string' ? body.systemInstruction : 'You are VISION: calm, concise, and precise.',
      history: sanitizeHistory(body.history),
      privacy: (body.privacy as PrivacyTier) || 'public',
      privateApproved: body.privateApproved === true,
      paidApproved: body.paidApproved === true,
      requireVision: body.requireVision === true,
      imageDataUrl: typeof body.imageDataUrl === 'string' ? body.imageDataUrl : undefined,
      stream: true,
      signal: abortController.signal,
      onFirstToken: (ttftMs, providerId, modelId) => writeEvent('first_token', { ttftMs, providerId, modelId }),
      onFailover: (from, to, reason) => writeEvent('failover', { from, to, reason }),
      onDelta: (delta) => writeEvent('delta', { delta }),
    });

    writeEvent(result.ok ? 'done' : 'error', result);
    res.end();
  });

  app.post('/api/providers/parallel', optionalAuth, async (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      branches?: Array<{
        brainId?: string;
        task?: TaskKind;
        prompt?: string;
        systemInstruction?: string;
        privacy?: PrivacyTier;
      }>;
    };
    const branches = Array.isArray(body.branches)
      ? body.branches
          .filter((b) => typeof b?.prompt === 'string' && b.prompt.trim())
          .slice(0, 4)
          .map((b) => ({
            brainId: String(b.brainId || 'fast_chat'),
            task: (b.task || 'chat') as TaskKind,
            prompt: String(b.prompt).slice(0, 8_000),
            systemInstruction: b.systemInstruction || 'You are a VISION specialist brain.',
            privacy: b.privacy || ('public' as PrivacyTier),
          }))
      : [];
    if (branches.length === 0) {
      res.status(400).json({ ok: false, error: 'Provide at least one branch prompt.' });
      return;
    }
    const out = await multiProviderOrchestrator.executeParallelBrains({ scopeKey, branches });
    res.json({ ok: true, ...out });
  });

  app.get('/api/providers/diagnostics', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const limit = Number(req.query.limit ?? 50);
    res.json({
      ok: true,
      entries: listDiagnosticEntries(scopeKey, Number.isFinite(limit) ? limit : 50),
    });
  });

  app.delete('/api/providers/diagnostics', optionalAuth, (req: AuthRequest, res) => {
    clearDiagnosticEntries(scopeFromReq(req));
    res.json({ ok: true });
  });
}
