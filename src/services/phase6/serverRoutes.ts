/**
 * Phase 6 Express Routes — Camera Intelligence, Hand Gestures, Encrypted Faces, Object Memory & Privacy.
 */

import type express from 'express';
import type { AuthRequest } from '../../middleware/auth.ts';
import { optionalAuth } from '../../middleware/auth.ts';
import { resolveScopeKey } from '../credentialStore.ts';
import { matchCustomGesture, normalizeSequence } from './customGestures.ts';
import type { Point3D } from './gestureEngine.ts';
import { PHASE6_GESTURE_REGISTRY } from './gestureEngine.ts';
import {
  answerWhereDidILeave,
  deleteCustomGesture,
  deleteEnrolledFace,
  enrollFace,
  getPhase6Settings,
  getPrivacySummaryTable,
  identifyEnrolledFaceOnly,
  listCustomGestures,
  listEnrolledFaces,
  listLocalOcrNotes,
  listObjectMemory,
  logObjectObservation,
  pruneObjectMemory,
  saveCustomGesture,
  saveLocalOcrNote,
  savePhase6Settings,
  type PresenceState,
} from './phase6Store.ts';

function scopeFromReq(req: AuthRequest): string {
  return resolveScopeKey(req.user?.uid ?? null);
}

const presenceByScope = new Map<string, { state: PresenceState; updatedAtIso: string; postureAlert: boolean; fatigueAlert: boolean }>();

export function mountPhase6Routes(app: express.Express): void {
  // Settings & Gesture Registry
  app.get('/api/phase6/settings', optionalAuth, (req: AuthRequest, res) => {
    res.json({
      ok: true,
      settings: getPhase6Settings(scopeFromReq(req)),
      gestureRegistry: PHASE6_GESTURE_REGISTRY,
    });
  });

  app.put('/api/phase6/settings', optionalAuth, (req: AuthRequest, res) => {
    const updated = savePhase6Settings(scopeFromReq(req), req.body ?? {});
    res.json({ ok: true, settings: updated });
  });

  // Kill Switch Telemetry
  app.post('/api/phase6/kill-switch', optionalAuth, (req: AuthRequest, res) => {
    const started = performance.now();
    const scopeKey = scopeFromReq(req);
    presenceByScope.set(scopeKey, {
      state: 'away',
      updatedAtIso: new Date().toISOString(),
      postureAlert: false,
      fatigueAlert: false,
    });
    const elapsedMs = performance.now() - started;
    res.json({
      ok: true,
      killed: true,
      source: String((req.body as { source?: string } | undefined)?.source ?? 'ui'),
      serverAckMs: Number(elapsedMs.toFixed(3)),
    });
  });

  // Custom Gestures (DTW Template Matching)
  app.get('/api/phase6/custom-gestures', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, gestures: listCustomGestures(scopeFromReq(req)) });
  });

  app.post('/api/phase6/custom-gestures', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as {
      name?: string;
      actionId?: string;
      threshold?: number;
      frames?: Point3D[][];
      sequence?: number[][];
    };
    if (!body.name?.trim() || !body.actionId?.trim()) {
      res.status(400).json({ error: 'Gesture name and actionId are required.' });
      return;
    }
    const sequence = Array.isArray(body.sequence)
      ? body.sequence
      : Array.isArray(body.frames)
        ? normalizeSequence(body.frames)
        : [];
    if (sequence.length < 3) {
      res.status(400).json({ error: 'Record at least 3 hand landmark frames to save a custom gesture.' });
      return;
    }
    const saved = saveCustomGesture(scopeFromReq(req), {
      name: body.name,
      actionId: body.actionId,
      threshold: body.threshold,
      sequence,
    });
    res.status(201).json({ ok: true, gesture: saved });
  });

  app.delete('/api/phase6/custom-gestures/:id', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, deleted: deleteCustomGesture(scopeFromReq(req), String(req.params.id ?? '')) });
  });

  app.post('/api/phase6/custom-gestures/match', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as { frames?: Point3D[][] };
    const templates = listCustomGestures(scopeFromReq(req));
    res.json({ ok: true, ...matchCustomGesture(body.frames ?? [], templates) });
  });

  // Enrolled Face Recognition (Consent + AES-256-GCM + Unknown Always Unknown)
  app.get('/api/phase6/faces', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, people: listEnrolledFaces(scopeFromReq(req)) });
  });

  app.post('/api/phase6/faces', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as {
      name?: string;
      embedding?: number[];
      consentGiven?: boolean;
      sampleCount?: number;
    };
    try {
      const person = enrollFace(scopeFromReq(req), {
        name: String(body.name ?? ''),
        embedding: Array.isArray(body.embedding) ? body.embedding : [],
        consentGiven: body.consentGiven === true,
        sampleCount: body.sampleCount,
      });
      res.status(201).json({ ok: true, person });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Enrollment failed.' });
    }
  });

  app.delete('/api/phase6/faces/:id', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, deleted: deleteEnrolledFace(scopeFromReq(req), String(req.params.id ?? '')) });
  });

  app.post('/api/phase6/faces/identify', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as { embedding?: number[]; threshold?: number };
    if (!Array.isArray(body.embedding)) {
      res.status(400).json({ error: 'Embedding vector required.' });
      return;
    }
    res.json({
      ok: true,
      ...identifyEnrolledFaceOnly(scopeFromReq(req), body.embedding, body.threshold),
    });
  });

  // Object Last-Seen Memory
  app.get('/api/phase6/objects', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, entries: listObjectMemory(scopeFromReq(req), 40) });
  });

  app.post('/api/phase6/objects/log', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as { label?: string; zone?: string; confidence?: number };
    if (!body.label?.trim()) {
      res.status(400).json({ error: 'Object label required.' });
      return;
    }
    const entry = logObjectObservation(scopeFromReq(req), {
      label: body.label,
      zone: body.zone || 'desk',
      confidence: Number(body.confidence ?? 0.8),
    });
    res.status(201).json({ ok: true, entry });
  });

  app.post('/api/phase6/objects/where', optionalAuth, (req: AuthRequest, res) => {
    const q = String((req.body as { query?: string } | undefined)?.query ?? '');
    res.json({ ok: true, ...answerWhereDidILeave(scopeFromReq(req), q) });
  });

  app.post('/api/phase6/objects/prune', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, pruned: pruneObjectMemory(scopeFromReq(req)) });
  });

  // Presence & Attention
  app.get('/api/phase6/presence', optionalAuth, (req: AuthRequest, res) => {
    const current = presenceByScope.get(scopeFromReq(req)) ?? {
      state: 'away' as PresenceState,
      updatedAtIso: new Date().toISOString(),
      postureAlert: false,
      fatigueAlert: false,
    };
    res.json({ ok: true, ...current });
  });

  app.post('/api/phase6/presence', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as { state?: PresenceState; postureAlert?: boolean; fatigueAlert?: boolean };
    const nextState: PresenceState =
      body.state === 'at_desk' || body.state === 'looking_at_screen' ? body.state : 'away';
    const record = {
      state: nextState,
      updatedAtIso: new Date().toISOString(),
      postureAlert: Boolean(body.postureAlert),
      fatigueAlert: Boolean(body.fatigueAlert),
    };
    presenceByScope.set(scopeFromReq(req), record);
    res.json({ ok: true, ...record });
  });

  // Local OCR notes
  app.get('/api/phase6/ocr', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, notes: listLocalOcrNotes(scopeFromReq(req)) });
  });

  app.post('/api/phase6/ocr', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as { text?: string; sourceMode?: 'local_tesseract' | 'approved_cloud' };
    if (!body.text?.trim()) {
      res.status(400).json({ error: 'OCR text is required.' });
      return;
    }
    res.status(201).json({ ok: true, note: saveLocalOcrNote(scopeFromReq(req), body.text, body.sourceMode) });
  });

  // Privacy Summary Table
  app.get('/api/phase6/privacy-summary', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, rows: getPrivacySummaryTable(scopeFromReq(req)) });
  });
}
