/**
 * Phase 6 — Encrypted Local SQLite Store (node:sqlite DatabaseSync).
 *
 * Security & privacy invariants:
 * - Face embeddings are encrypted with AES-256-GCM at rest locally.
 * - Enrollment strictly requires `consentGiven === true`.
 * - Unknown faces ALWAYS return `{ matched: false, label: 'unknown' }` — never searched or named.
 * - Instant permanent deletion wipes encrypted embedding rows completely.
 * - Object last-seen log auto-prunes based on user-configured retentionHours.
 * - Recording is OFF by default; no frames stored on disk.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CustomGestureTemplate } from './customGestures.ts';

export interface Phase6Settings {
  cameraDeviceId: string;
  targetFps: number;
  resolution: '360p' | '480p' | '720p' | '1080p';
  performanceCap: 'eco' | 'balanced' | 'high';
  handTrackingEnabled: boolean;
  gestureLockEnabled: boolean;
  gestureHoldMs: number;
  gestureSensitivity: number;
  faceRecognitionEnabled: boolean;
  unknownPersonAlertEnabled: boolean;
  objectMemoryEnabled: boolean;
  objectRetentionHours: number;
  presenceEnabled: boolean;
  lockOnAwayEnabled: boolean;
  wakeOnReturnEnabled: boolean;
  pauseMicWhenAway: boolean;
  postureReminderEnabled: boolean;
  fatigueReminderEnabled: boolean;
  recordingEnabled: boolean; // MUST default to false
  indicatorStyle: 'badge' | 'dot' | 'bar';
  arOverlays: {
    hands: boolean;
    objects: boolean;
    faces: boolean;
    presence: boolean;
    ocr: boolean;
  };
  onlineVisionApprovedPerRequest: boolean;
}

export const DEFAULT_PHASE6_SETTINGS: Phase6Settings = {
  cameraDeviceId: '',
  targetFps: 30,
  resolution: '720p',
  performanceCap: 'balanced',
  handTrackingEnabled: true,
  gestureLockEnabled: false,
  gestureHoldMs: 300,
  gestureSensitivity: 0.72,
  faceRecognitionEnabled: false,
  unknownPersonAlertEnabled: false,
  objectMemoryEnabled: true,
  objectRetentionHours: 72,
  presenceEnabled: true,
  lockOnAwayEnabled: false,
  wakeOnReturnEnabled: true,
  pauseMicWhenAway: false,
  postureReminderEnabled: false,
  fatigueReminderEnabled: false,
  recordingEnabled: false,
  indicatorStyle: 'bar',
  arOverlays: {
    hands: true,
    objects: true,
    faces: true,
    presence: true,
    ocr: true,
  },
  onlineVisionApprovedPerRequest: false,
};

export interface EnrolledPersonSummary {
  id: string;
  name: string;
  consentGivenAtIso: string;
  sampleCount: number;
  modelSlot: string;
}

export interface ObjectLastSeenEntry {
  id: string;
  label: string;
  zone: string;
  confidence: number;
  seenAtIso: string;
  seenAtMs: number;
}

export type PresenceState = 'at_desk' | 'looking_at_screen' | 'away';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'phase6.db');
const KEY_FILE = path.join(DATA_DIR, '.phase6.key');

let db: DatabaseSync | null = null;

function ensureDir(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

function getEncryptionKey(): Buffer {
  const fromEnv = (process.env.CREDENTIAL_ENCRYPTION_KEY ?? '').trim();
  if (fromEnv.length >= 16) {
    return crypto.scryptSync(fromEnv, 'vision-phase6-face-salt', 32);
  }
  ensureDir();
  let secret: string;
  if (fs.existsSync(KEY_FILE)) {
    secret = fs.readFileSync(KEY_FILE, 'utf8').trim();
  } else {
    secret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(KEY_FILE, secret, { encoding: 'utf8', mode: 0o600 });
  }
  return crypto.scryptSync(secret, 'vision-phase6-face-salt', 32);
}

function encryptEmbedding(vector: number[]): { iv: string; tag: string; ciphertext: string } {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(vector), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

function decryptEmbedding(ivHex: string, tagHex: string, ciphertextHex: string): number[] | null {
  try {
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(ciphertextHex, 'hex')),
      decipher.final(),
    ]);
    const arr = JSON.parse(dec.toString('utf8'));
    return Array.isArray(arr) ? arr.map(Number) : null;
  } catch {
    return null;
  }
}

function getDb(): DatabaseSync {
  if (db) return db;
  ensureDir();
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE TABLE IF NOT EXISTS p6_settings (
      scope_key TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS p6_custom_gestures (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      name TEXT NOT NULL,
      action_id TEXT NOT NULL,
      threshold REAL NOT NULL,
      sequence_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS p6_enrolled_faces (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      name TEXT NOT NULL,
      iv TEXT NOT NULL,
      tag TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      sample_count INTEGER NOT NULL DEFAULT 1,
      model_slot TEXT NOT NULL,
      consent_given_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS p6_object_memory (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      label TEXT NOT NULL,
      zone TEXT NOT NULL,
      confidence REAL NOT NULL,
      seen_at_ms INTEGER NOT NULL,
      seen_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS p6_ocr_notes (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      text TEXT NOT NULL,
      source_mode TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}

// --- Settings ---
export function getPhase6Settings(scopeKey: string): Phase6Settings {
  const row = getDb()
    .prepare('SELECT settings_json FROM p6_settings WHERE scope_key = ?')
    .get(scopeKey) as { settings_json?: string } | undefined;
  if (!row?.settings_json) return structuredClone(DEFAULT_PHASE6_SETTINGS);
  try {
    const parsed = JSON.parse(row.settings_json) as Partial<Phase6Settings>;
    return {
      ...DEFAULT_PHASE6_SETTINGS,
      ...parsed,
      arOverlays: { ...DEFAULT_PHASE6_SETTINGS.arOverlays, ...(parsed.arOverlays ?? {}) },
      recordingEnabled: parsed.recordingEnabled === true,
    };
  } catch {
    return structuredClone(DEFAULT_PHASE6_SETTINGS);
  }
}

export function savePhase6Settings(scopeKey: string, patch: Partial<Phase6Settings>): Phase6Settings {
  const current = getPhase6Settings(scopeKey);
  const next: Phase6Settings = {
    ...current,
    ...patch,
    targetFps: Math.max(5, Math.min(60, Number(patch.targetFps ?? current.targetFps))),
    gestureHoldMs: Math.max(150, Math.min(1200, Number(patch.gestureHoldMs ?? current.gestureHoldMs))),
    objectRetentionHours: Math.max(1, Math.min(720, Number(patch.objectRetentionHours ?? current.objectRetentionHours))),
    arOverlays: { ...current.arOverlays, ...(patch.arOverlays ?? {}) },
    onlineVisionApprovedPerRequest: false, // always resets to off
  };
  getDb()
    .prepare('INSERT INTO p6_settings (scope_key, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(scope_key) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at')
    .run(scopeKey, JSON.stringify(next), new Date().toISOString());
  return next;
}

// --- Custom Gestures ---
export function listCustomGestures(scopeKey: string): CustomGestureTemplate[] {
  const rows = getDb()
    .prepare('SELECT * FROM p6_custom_gestures WHERE scope_key = ? ORDER BY created_at DESC')
    .all(scopeKey) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    actionId: String(r.action_id),
    threshold: Number(r.threshold),
    sequence: JSON.parse(String(r.sequence_json ?? '[]')) as number[][],
    createdAtIso: String(r.created_at),
  }));
}

export function saveCustomGesture(
  scopeKey: string,
  params: { name: string; actionId: string; threshold?: number; sequence: number[][] },
): CustomGestureTemplate {
  const id = crypto.randomUUID();
  const createdAtIso = new Date().toISOString();
  const threshold = Math.max(0.4, Math.min(0.95, Number(params.threshold ?? 0.72)));
  getDb()
    .prepare('INSERT INTO p6_custom_gestures (id, scope_key, name, action_id, threshold, sequence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, scopeKey, params.name.trim().slice(0, 64), params.actionId.trim(), threshold, JSON.stringify(params.sequence), createdAtIso);
  return {
    id,
    name: params.name.trim().slice(0, 64),
    actionId: params.actionId.trim(),
    threshold,
    sequence: params.sequence,
    createdAtIso,
  };
}

export function deleteCustomGesture(scopeKey: string, id: string): boolean {
  const res = getDb()
    .prepare('DELETE FROM p6_custom_gestures WHERE id = ? AND scope_key = ?')
    .run(id, scopeKey);
  return res.changes > 0;
}

// --- Face Recognition (Enrolled People ONLY, AES-256-GCM Encrypted) ---
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function enrollFace(
  scopeKey: string,
  params: {
    name: string;
    embedding: number[];
    consentGiven: boolean;
    sampleCount?: number;
    modelSlot?: string;
  },
): EnrolledPersonSummary {
  if (params.consentGiven !== true) {
    throw new Error('Explicit user consent is required before enrolling any face embedding.');
  }
  const cleanName = params.name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Person name is required.');
  if (!Array.isArray(params.embedding) || params.embedding.length < 4) {
    throw new Error('Valid face embedding vector is required.');
  }
  const id = crypto.randomUUID();
  const consentGivenAtIso = new Date().toISOString();
  const modelSlot = (params.modelSlot || 'insightface-w600k-onnx').slice(0, 64);
  const enc = encryptEmbedding(params.embedding.map(Number));
  getDb()
    .prepare('INSERT INTO p6_enrolled_faces (id, scope_key, name, iv, tag, ciphertext, sample_count, model_slot, consent_given_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, scopeKey, cleanName, enc.iv, enc.tag, enc.ciphertext, params.sampleCount ?? 1, modelSlot, consentGivenAtIso);
  return { id, name: cleanName, consentGivenAtIso, sampleCount: params.sampleCount ?? 1, modelSlot };
}

export function listEnrolledFaces(scopeKey: string): EnrolledPersonSummary[] {
  const rows = getDb()
    .prepare('SELECT id, name, sample_count, model_slot, consent_given_at FROM p6_enrolled_faces WHERE scope_key = ? ORDER BY consent_given_at DESC')
    .all(scopeKey) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    sampleCount: Number(r.sample_count),
    modelSlot: String(r.model_slot),
    consentGivenAtIso: String(r.consent_given_at),
  }));
}

export function deleteEnrolledFace(scopeKey: string, id: string): boolean {
  const res = getDb()
    .prepare('DELETE FROM p6_enrolled_faces WHERE id = ? AND scope_key = ?')
    .run(id, scopeKey);
  return res.changes > 0;
}

/**
 * Matches ONLY against locally enrolled encrypted embeddings.
 * Unknown faces ALWAYS remain "unknown" — never searched externally or guessed.
 */
export function identifyEnrolledFaceOnly(
  scopeKey: string,
  probeEmbedding: number[],
  threshold = 0.72,
): { matched: boolean; label: string; personId: string | null; similarity: number; unknownAlert: boolean } {
  const settings = getPhase6Settings(scopeKey);
  const rows = getDb()
    .prepare('SELECT id, name, iv, tag, ciphertext FROM p6_enrolled_faces WHERE scope_key = ?')
    .all(scopeKey) as Array<Record<string, unknown>>;

  let best: { id: string; name: string; sim: number } | null = null;
  for (const r of rows) {
    const emb = decryptEmbedding(String(r.iv), String(r.tag), String(r.ciphertext));
    if (!emb) continue;
    const sim = cosineSimilarity(probeEmbedding, emb);
    if (!best || sim > best.sim) {
      best = { id: String(r.id), name: String(r.name), sim };
    }
  }

  if (best && best.sim >= threshold) {
    return {
      matched: true,
      label: best.name,
      personId: best.id,
      similarity: best.sim,
      unknownAlert: false,
    };
  }
  return {
    matched: false,
    label: 'unknown',
    personId: null,
    similarity: best?.sim ?? 0,
    unknownAlert: settings.unknownPersonAlertEnabled,
  };
}

// --- Object Last-Seen Memory (with retention pruning) ---
export function logObjectObservation(
  scopeKey: string,
  params: { label: string; zone: string; confidence: number; seenAtMs?: number },
): ObjectLastSeenEntry {
  const id = crypto.randomUUID();
  const seenAtMs = params.seenAtMs ?? Date.now();
  const seenAtIso = new Date(seenAtMs).toISOString();
  getDb()
    .prepare('INSERT INTO p6_object_memory (id, scope_key, label, zone, confidence, seen_at_ms, seen_at_iso) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, scopeKey, params.label.trim().toLowerCase().slice(0, 64), params.zone.trim().slice(0, 64), Number(params.confidence), seenAtMs, seenAtIso);
  pruneObjectMemory(scopeKey);
  return { id, label: params.label.trim().toLowerCase(), zone: params.zone.trim(), confidence: params.confidence, seenAtIso, seenAtMs };
}

export function pruneObjectMemory(scopeKey: string): number {
  const { objectRetentionHours } = getPhase6Settings(scopeKey);
  const cutoffMs = Date.now() - objectRetentionHours * 60 * 60 * 1000;
  const res = getDb()
    .prepare('DELETE FROM p6_object_memory WHERE scope_key = ? AND seen_at_ms < ?')
    .run(scopeKey, cutoffMs);
  return Number(res.changes);
}

export function listObjectMemory(scopeKey: string, limit = 30): ObjectLastSeenEntry[] {
  pruneObjectMemory(scopeKey);
  const rows = getDb()
    .prepare('SELECT id, label, zone, confidence, seen_at_ms, seen_at_iso FROM p6_object_memory WHERE scope_key = ? ORDER BY seen_at_ms DESC LIMIT ?')
    .all(scopeKey, Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    zone: String(r.zone),
    confidence: Number(r.confidence),
    seenAtMs: Number(r.seen_at_ms),
    seenAtIso: String(r.seen_at_iso),
  }));
}

export function answerWhereDidILeave(scopeKey: string, query: string): {
  found: boolean;
  answer: string;
  entry: ObjectLastSeenEntry | null;
} {
  pruneObjectMemory(scopeKey);
  const q = query
    .toLowerCase()
    .replace(/^(where did i leave|where is|find|locate)\s+(my|the|a)?\s*/i, '')
    .replace(/[?.!]+$/g, '')
    .trim();
  const rows = listObjectMemory(scopeKey, 100);
  const hit = rows.find((r) => r.label.includes(q) || q.includes(r.label));
  if (!hit) {
    return {
      found: false,
      answer: `I haven't seen "${q || query}" in your local object memory within the current retention window.`,
      entry: null,
    };
  }
  const minsAgo = Math.max(0, Math.round((Date.now() - hit.seenAtMs) / 60_000));
  const when = minsAgo < 1 ? 'just now' : minsAgo < 60 ? `${minsAgo} min ago` : `at ${new Date(hit.seenAtMs).toLocaleTimeString()}`;
  return {
    found: true,
    answer: `Last saw your ${hit.label} in zone "${hit.zone}" ${when} (${Math.round(hit.confidence * 100)}% confidence, local log).`,
    entry: hit,
  };
}

// --- Local OCR Notes ---
export function saveLocalOcrNote(scopeKey: string, text: string, sourceMode: 'local_tesseract' | 'approved_cloud' = 'local_tesseract') {
  const id = crypto.randomUUID();
  const createdAtIso = new Date().toISOString();
  getDb()
    .prepare('INSERT INTO p6_ocr_notes (id, scope_key, text, source_mode, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, scopeKey, text.slice(0, 12_000), sourceMode, createdAtIso);
  return { id, text: text.slice(0, 12_000), sourceMode, createdAtIso };
}

export function listLocalOcrNotes(scopeKey: string) {
  const rows = getDb()
    .prepare('SELECT id, text, source_mode, created_at FROM p6_ocr_notes WHERE scope_key = ? ORDER BY created_at DESC LIMIT 20')
    .all(scopeKey) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    text: String(r.text),
    sourceMode: String(r.source_mode),
    createdAtIso: String(r.created_at),
  }));
}

// --- Privacy Summary Table ---
export function getPrivacySummaryTable(scopeKey: string) {
  const s = getPhase6Settings(scopeKey);
  return [
    {
      dataType: 'Raw camera frames',
      storedWhere: 'Transient RAM / shared memory only (never saved to disk)',
      retention: s.recordingEnabled ? 'Manual recording enabled' : '0 s (recording OFF by default)',
      leavesDevice: 'Never, unless you ask an online vision question and approve',
    },
    {
      dataType: 'Enrolled face embeddings',
      storedWhere: 'Local SQLite (.data/phase6.db), AES-256-GCM encrypted',
      retention: 'Until you delete the person (instant permanent wipe)',
      leavesDevice: 'Never (unknown faces stay "unknown")',
    },
    {
      dataType: 'Object last-seen log',
      storedWhere: 'Local SQLite (.data/phase6.db) — label, zone, timestamp only',
      retention: `Auto-pruned after ${s.objectRetentionHours} hours`,
      leavesDevice: 'Never',
    },
    {
      dataType: 'Custom gesture templates',
      storedWhere: 'Local SQLite (.data/phase6.db) — normalized 21-point landmarks',
      retention: 'Until you delete the gesture',
      leavesDevice: 'Never',
    },
    {
      dataType: 'OCR document scans',
      storedWhere: 'Local SQLite (.data/phase6.db) only if you save a note',
      retention: 'User-managed',
      leavesDevice: 'Private docs use local OCR only',
    },
  ];
}
