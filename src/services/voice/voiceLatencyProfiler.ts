/**
 * JARVIS Phase 2 — Per-Stage Voice Latency Profiler.
 *
 * Tracks all 7 voice stages: wake, vadEnd, sttFinal, route, llmFirstToken,
 * ttsFirstAudio, and total. Computes rolling averages, flags any stage over
 * budget, and attaches a concrete suggested fix.
 */

import crypto from 'node:crypto';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';

export type VoiceStageKey =
  | 'wakeMs'
  | 'vadEndMs'
  | 'sttFinalMs'
  | 'routeMs'
  | 'llmFirstTokenMs'
  | 'ttsFirstAudioMs'
  | 'totalMs';

export interface VoiceLatencyEntry {
  id: string;
  timestamp: string;
  kind: 'fast_command' | 'chat';
  language: string;
  wakeMs: number;
  vadEndMs: number;
  sttFinalMs: number;
  routeMs: number;
  llmFirstTokenMs: number;
  ttsFirstAudioMs: number;
  totalMs: number;
  bargeInMs?: number | null;
}

export interface StageDiagnostic {
  stage: VoiceStageKey;
  label: string;
  avgMs: number;
  budgetMs: number;
  overBudget: boolean;
  suggestedFix: string;
}

export interface VoiceLatencySummary {
  sampleCount: number;
  rollingAverages: Record<VoiceStageKey, number>;
  diagnostics: StageDiagnostic[];
  overBudgetCount: number;
  recent: VoiceLatencyEntry[];
}

const STAGE_META: Array<{ stage: VoiceStageKey; label: string; budgetMs: number; fix: string }> = [
  {
    stage: 'wakeMs',
    label: 'Wake Word',
    budgetMs: 120,
    fix: 'Use a lightweight custom Vision .onnx model on CPU with Silero VAD gating (0 cloud uploads).',
  },
  {
    stage: 'vadEndMs',
    label: 'VAD End',
    budgetMs: 450,
    fix: 'Tighten Silero VAD end-of-speech window toward 320 ms while keeping continuation-word hold enabled.',
  },
  {
    stage: 'sttFinalMs',
    label: 'STT Final',
    budgetMs: 250,
    fix: 'Run local faster-whisper base/tiny float16 on RTX 3050 CUDA (or int8 CPU) with beam_size=1 kept warm.',
  },
  {
    stage: 'routeMs',
    label: 'Router',
    budgetMs: 30,
    fix: 'Keep speculative routing active on partial transcripts and prefer local keyword fast path.',
  },
  {
    stage: 'llmFirstTokenMs',
    label: 'LLM First Token',
    budgetMs: 500,
    fix: 'Keep Fast Chat routed to low-latency streaming models and emit sentence 1 immediately via SentenceChunker.',
  },
  {
    stage: 'ttsFirstAudioMs',
    label: 'TTS First Audio',
    budgetMs: 250,
    fix: 'Use ElevenLabs eleven_flash_v2_5 with pcm_24000 streaming for EN/HI (eleven_v3 for UR/AS) and warm Kokoro/Piper fallbacks.',
  },
  {
    stage: 'totalMs',
    label: 'Total To Audio',
    budgetMs: 950,
    fix: 'Overlap Silero VAD, speculative routing, sentence chunking, and progressive PCM chunked playback.',
  },
];

const memoryEntries: VoiceLatencyEntry[] = [];
const MAX_ENTRIES = 120;
let schemaReady = false;

function ensureTable(): void {
  if (schemaReady) return;
  try {
    const db = getLocalSqliteDb();
    db.exec(`
      CREATE TABLE IF NOT EXISTS voice_latency_metrics (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        kind TEXT NOT NULL,
        language TEXT NOT NULL,
        wake_ms REAL NOT NULL,
        vad_end_ms REAL NOT NULL,
        stt_final_ms REAL NOT NULL,
        route_ms REAL NOT NULL,
        llm_first_token_ms REAL NOT NULL,
        tts_first_audio_ms REAL NOT NULL,
        total_ms REAL NOT NULL,
        barge_in_ms REAL
      );
    `);
    schemaReady = true;
  } catch {
    // Allow memory-only operation
  }
}

export function resetVoiceLatencySchemaFlag(): void {
  schemaReady = false;
}

export function recordVoiceLatency(
  input: Omit<VoiceLatencyEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
): VoiceLatencyEntry {
  const entry: VoiceLatencyEntry = {
    id: input.id ?? `vlat-${crypto.randomUUID().slice(0, 10)}`,
    timestamp: input.timestamp ?? new Date().toISOString(),
    kind: input.kind,
    language: input.language || 'auto',
    wakeMs: Number(Math.max(0, input.wakeMs).toFixed(2)),
    vadEndMs: Number(Math.max(0, input.vadEndMs).toFixed(2)),
    sttFinalMs: Number(Math.max(0, input.sttFinalMs).toFixed(2)),
    routeMs: Number(Math.max(0, input.routeMs).toFixed(2)),
    llmFirstTokenMs: Number(Math.max(0, input.llmFirstTokenMs).toFixed(2)),
    ttsFirstAudioMs: Number(Math.max(0, input.ttsFirstAudioMs).toFixed(2)),
    totalMs: Number(Math.max(0, input.totalMs).toFixed(2)),
    bargeInMs: typeof input.bargeInMs === 'number' ? Number(input.bargeInMs.toFixed(2)) : null,
  };

  memoryEntries.unshift(entry);
  if (memoryEntries.length > MAX_ENTRIES) memoryEntries.length = MAX_ENTRIES;

  ensureTable();
  try {
    const db = getLocalSqliteDb();
    db.prepare(`
      INSERT INTO voice_latency_metrics (
        id, timestamp, kind, language, wake_ms, vad_end_ms, stt_final_ms,
        route_ms, llm_first_token_ms, tts_first_audio_ms, total_ms, barge_in_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.timestamp,
      entry.kind,
      entry.language,
      entry.wakeMs,
      entry.vadEndMs,
      entry.sttFinalMs,
      entry.routeMs,
      entry.llmFirstTokenMs,
      entry.ttsFirstAudioMs,
      entry.totalMs,
      entry.bargeInMs ?? null,
    );
  } catch {
    // Non-fatal
  }

  return entry;
}

export function getVoiceLatencySummary(limit = 30): VoiceLatencySummary {
  let rows: VoiceLatencyEntry[] = [];
  ensureTable();
  try {
    const db = getLocalSqliteDb();
    const dbRows = db
      .prepare('SELECT * FROM voice_latency_metrics ORDER BY timestamp DESC LIMIT ?')
      .all(Math.max(1, Math.min(120, limit))) as Array<Record<string, unknown>>;
    if (dbRows.length > 0) {
      rows = dbRows.map((r) => ({
        id: String(r.id),
        timestamp: String(r.timestamp),
        kind: String(r.kind) === 'fast_command' ? 'fast_command' : 'chat',
        language: String(r.language ?? 'auto'),
        wakeMs: Number(r.wake_ms),
        vadEndMs: Number(r.vad_end_ms),
        sttFinalMs: Number(r.stt_final_ms),
        routeMs: Number(r.route_ms),
        llmFirstTokenMs: Number(r.llm_first_token_ms),
        ttsFirstAudioMs: Number(r.tts_first_audio_ms),
        totalMs: Number(r.total_ms),
        bargeInMs: r.barge_in_ms == null ? null : Number(r.barge_in_ms),
      }));
    }
  } catch {
    rows = [];
  }
  if (rows.length === 0) rows = memoryEntries.slice(0, limit);

  const n = rows.length;
  const avg = (k: VoiceStageKey) =>
    n === 0 ? 0 : Number((rows.reduce((s, r) => s + r[k], 0) / n).toFixed(2));

  const rollingAverages: Record<VoiceStageKey, number> = {
    wakeMs: avg('wakeMs'),
    vadEndMs: avg('vadEndMs'),
    sttFinalMs: avg('sttFinalMs'),
    routeMs: avg('routeMs'),
    llmFirstTokenMs: avg('llmFirstTokenMs'),
    ttsFirstAudioMs: avg('ttsFirstAudioMs'),
    totalMs: avg('totalMs'),
  };

  const diagnostics: StageDiagnostic[] = STAGE_META.map((m) => ({
    stage: m.stage,
    label: m.label,
    avgMs: rollingAverages[m.stage],
    budgetMs: m.budgetMs,
    overBudget: n > 0 && rollingAverages[m.stage] > m.budgetMs,
    suggestedFix: m.fix,
  }));

  return {
    sampleCount: n,
    rollingAverages,
    diagnostics,
    overBudgetCount: diagnostics.filter((d) => d.overBudget).length,
    recent: rows.slice(0, limit),
  };
}

export function clearVoiceLatency(): void {
  memoryEntries.length = 0;
  ensureTable();
  try {
    const db = getLocalSqliteDb();
    db.prepare('DELETE FROM voice_latency_metrics').run();
  } catch {
    // Non-fatal
  }
}
