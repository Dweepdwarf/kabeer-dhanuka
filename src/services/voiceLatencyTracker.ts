/**
 * 12-stage Voice Latency Diagnostics Tracker & Sentence Streaming Helper.
 * Pure TypeScript module (works in browser and Node unit tests).
 */

export interface VoiceLatencyStageMetrics {
  turnId: string;
  timestampIso: string;
  transcriptPreview: string;
  model: string | null;
  provider: 'native' | 'browser' | 'none';
  fastPath: boolean;
  // Measured stage durations (ms), null when stage was skipped or unavailable
  wakeWordDetectionMs: number | null;
  speechStartToSttEndMs: number | null;
  transcriptDispatchMs: number | null;
  backendRoutingMs: number | null;
  modelTtftMs: number | null;
  modelStreamingMs: number | null;
  modelTotalMs: number | null;
  ttsFirstChunkMs: number | null;
  audioDecodeMs: number | null;
  timeToFirstAudioMs: number | null;
  totalPlaybackMs: number | null;
  endToEndResponseMs: number | null;
}

export interface VoiceBottleneck {
  stage: keyof Omit<
    VoiceLatencyStageMetrics,
    'turnId' | 'timestampIso' | 'transcriptPreview' | 'model' | 'provider' | 'fastPath'
  >;
  label: string;
  avgMs: number;
  suggestion: string;
}

export interface VoiceLatencySummary {
  totalTurns: number;
  latest: VoiceLatencyStageMetrics | null;
  averages: Partial<Record<VoiceBottleneck['stage'], number>>;
  topBottlenecks: VoiceBottleneck[];
}

interface ActiveTurnMarks {
  turnId: string;
  transcriptPreview: string;
  model: string | null;
  provider: 'native' | 'browser' | 'none';
  fastPath: boolean;
  wakeWordDetectedAt?: number;
  speechStartAt?: number;
  sttEndAt?: number;
  dispatchAt?: number;
  backendRoutedAt?: number;
  firstTokenAt?: number;
  modelDoneAt?: number;
  modelTtftOverrideMs?: number;
  ttsStartAt?: number;
  ttsChunkReadyAt?: number;
  audioDecodedAt?: number;
  playbackStartAt?: number;
  playbackEndAt?: number;
}

const STAGE_META: Array<{
  key: VoiceBottleneck['stage'];
  label: string;
  suggestion: string;
}> = [
  {
    key: 'modelTtftMs',
    label: 'Model First Token (TTFT)',
    suggestion: 'Fast voice mode keeps prompts compact and skips unnecessary specialist calls.',
  },
  {
    key: 'modelStreamingMs',
    label: 'Model Stream Generation',
    suggestion: 'Sentence-level streaming TTS starts audio before full completion finishes.',
  },
  {
    key: 'ttsFirstChunkMs',
    label: 'TTS Synthesis Fetch',
    suggestion: 'Keep the local Python Piper daemon warm or use browser TTS when offline models are absent.',
  },
  {
    key: 'audioDecodeMs',
    label: 'Audio Decode',
    suggestion: 'Short first sentences minimize Web Audio decode latency.',
  },
  {
    key: 'speechStartToSttEndMs',
    label: 'Speech Capture / STT',
    suggestion: 'Shorter silence endpointing finalizes commands faster after you pause.',
  },
  {
    key: 'backendRoutingMs',
    label: 'Backend Routing & Memory',
    suggestion: 'Keep the autonomous model registry warm so voice turns skip catalog fetches.',
  },
  {
    key: 'transcriptDispatchMs',
    label: 'Client Dispatch Overhead',
    suggestion: 'Avoid blocking UI work when finalizing a spoken transcript.',
  },
  {
    key: 'wakeWordDetectionMs',
    label: 'Wake-Word Detection',
    suggestion: 'Use Push-to-Talk or Continuous mode if browser wake detection feels sluggish.',
  },
];

const MAX_RECORDED_TURNS = 25;
const history: VoiceLatencyStageMetrics[] = [];
let active: ActiveTurnMarks | null = null;
const listeners = new Set<(summary: VoiceLatencySummary) => void>();

function diff(end?: number, start?: number): number | null {
  if (typeof end !== 'number' || typeof start !== 'number') return null;
  const d = Math.round(end - start);
  return d >= 0 && Number.isFinite(d) ? d : null;
}

function emit(): void {
  if (listeners.size === 0) return;
  const summary = getVoiceLatencySummary();
  for (const fn of listeners) {
    try {
      fn(summary);
    } catch {
      // Ignore subscriber error
    }
  }
}

export function subscribeVoiceLatency(fn: (summary: VoiceLatencySummary) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function beginVoiceTurn(params: {
  transcript: string;
  wakeWordDetectedAt?: number;
  speechStartAt?: number;
  sttEndAt?: number;
  fastPath?: boolean;
}): string {
  const turnId = `vt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  active = {
    turnId,
    transcriptPreview: params.transcript.trim().slice(0, 80),
    model: null,
    provider: 'none',
    fastPath: Boolean(params.fastPath),
    wakeWordDetectedAt: params.wakeWordDetectedAt,
    speechStartAt: params.speechStartAt,
    sttEndAt: params.sttEndAt ?? now,
    dispatchAt: now,
  };
  return turnId;
}

export function markVoiceBackendRouted(model?: string, fastPath?: boolean): void {
  if (!active) return;
  if (!active.backendRoutedAt) active.backendRoutedAt = Date.now();
  if (model) active.model = model;
  if (typeof fastPath === 'boolean') active.fastPath = fastPath;
}

export function markVoiceFirstToken(serverTtftMs?: number, model?: string): void {
  if (!active) return;
  if (!active.firstTokenAt) active.firstTokenAt = Date.now();
  if (typeof serverTtftMs === 'number' && Number.isFinite(serverTtftMs) && serverTtftMs >= 0) {
    active.modelTtftOverrideMs = Math.round(serverTtftMs);
  }
  if (model) active.model = model;
}

export function markVoiceModelDone(model?: string): void {
  if (!active) return;
  if (!active.modelDoneAt) active.modelDoneAt = Date.now();
  if (model) active.model = model;
}

export function markVoiceTtsRequest(provider: 'native' | 'browser'): void {
  if (!active) return;
  active.provider = provider;
  if (!active.ttsStartAt) active.ttsStartAt = Date.now();
}

export function markVoiceTtsChunkReady(): void {
  if (!active) return;
  if (!active.ttsChunkReadyAt) active.ttsChunkReadyAt = Date.now();
}

export function markVoiceAudioDecoded(): void {
  if (!active) return;
  if (!active.audioDecodedAt) active.audioDecodedAt = Date.now();
}

export function markVoicePlaybackStart(): void {
  if (!active) return;
  if (!active.playbackStartAt) active.playbackStartAt = Date.now();
}

export function finishVoiceTurn(): VoiceLatencyStageMetrics | null {
  if (!active) return null;
  const t = active;
  active = null;
  t.playbackEndAt = Date.now();

  const metrics: VoiceLatencyStageMetrics = {
    turnId: t.turnId,
    timestampIso: new Date().toISOString(),
    transcriptPreview: t.transcriptPreview,
    model: t.model,
    provider: t.provider,
    fastPath: t.fastPath,
    wakeWordDetectionMs: diff(t.speechStartAt, t.wakeWordDetectedAt),
    speechStartToSttEndMs: diff(t.sttEndAt, t.speechStartAt),
    transcriptDispatchMs: diff(t.dispatchAt, t.sttEndAt),
    backendRoutingMs: diff(t.backendRoutedAt, t.dispatchAt),
    modelTtftMs:
      t.modelTtftOverrideMs ??
      diff(t.firstTokenAt, t.backendRoutedAt ?? t.dispatchAt),
    modelStreamingMs: diff(t.modelDoneAt, t.firstTokenAt),
    modelTotalMs: diff(t.modelDoneAt, t.dispatchAt),
    ttsFirstChunkMs: diff(t.ttsChunkReadyAt, t.ttsStartAt),
    audioDecodeMs: diff(t.audioDecodedAt, t.ttsChunkReadyAt),
    timeToFirstAudioMs: diff(t.playbackStartAt, t.dispatchAt),
    totalPlaybackMs: diff(t.playbackEndAt, t.playbackStartAt),
    endToEndResponseMs: diff(t.playbackEndAt, t.sttEndAt ?? t.dispatchAt),
  };

  history.unshift(metrics);
  if (history.length > MAX_RECORDED_TURNS) history.length = MAX_RECORDED_TURNS;
  emit();
  return metrics;
}

export function clearVoiceLatencyHistory(): void {
  history.length = 0;
  active = null;
  emit();
}

export function getVoiceLatencySummary(): VoiceLatencySummary {
  const averages: Partial<Record<VoiceBottleneck['stage'], number>> = {};
  const sortable: VoiceBottleneck[] = [];

  for (const meta of STAGE_META) {
    const vals = history
      .map((h) => h[meta.key])
      .filter((v): v is number => typeof v === 'number' && v >= 0);
    if (vals.length === 0) continue;
    const avgMs = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    averages[meta.key] = avgMs;
    sortable.push({ stage: meta.key, label: meta.label, avgMs, suggestion: meta.suggestion });
  }

  sortable.sort((a, b) => b.avgMs - a.avgMs);
  return {
    totalTurns: history.length,
    latest: history[0] ?? null,
    averages,
    topBottlenecks: sortable.slice(0, 3),
  };
}

/** Exact inter-chunk speaking pauses requested for natural, low-latency pacing. */
export const SPEECH_PAUSE_FULL_STOP_MS = 1000;
export const SPEECH_PAUSE_COMMA_MS = 600;

export type SpeakableChunkBoundary =
  | 'full_stop'
  | 'paragraph'
  | 'comma'
  | 'other'
  | 'word_flush'
  | 'end';

export interface SpeakableChunk {
  text: string;
  /** Pause to wait AFTER speaking this chunk (never delays starting chunk 1). */
  pauseAfterMs: number;
  boundary: SpeakableChunkBoundary;
}

export interface ExtractChunksOptions {
  /** Minimum characters before splitting on a comma/semicolon/colon/dash. */
  minClauseChars?: number;
  /** Maximum unpunctuated characters before flushing eagerly at a word boundary. */
  maxUnpunctuatedChars?: number;
}

/**
 * Splits a growing streaming text buffer eagerly so TTS begins speaking
 * immediately as text streams in — never waiting for the full reply to finish.
 *
 * Pauses:
 *  - Full stop (. ! ? । ॥) or paragraph break (\n\n+): 1.0s (1000 ms)
 *  - Comma, semicolon, colon, dash, or single line break: 0.6s (600 ms)
 *  - Long unpunctuated run flushed at word boundary: 0 ms (seamless continuation)
 */
export function extractSpeakableChunks(
  buffer: string,
  flushAll = false,
  options?: ExtractChunksOptions,
): { chunks: SpeakableChunk[]; remainder: string } {
  const minClauseChars = options?.minClauseChars ?? 8;
  const maxUnpunctuatedChars = options?.maxUnpunctuatedChars ?? 40;
  const chunks: SpeakableChunk[] = [];
  let remaining = buffer;

  // Earliest boundary match: paragraph break, full-stop sentence end, comma/other clause break, or single newline.
  const paragraphRe = /^([\s\S]*?)(\n\s*\n+)/;
  const sentenceRe = /^([\s\S]*?[.!?।॥]+)(?:\s+|$)/;
  const newlineRe = /^([\s\S]*?)\n+/;

  const findEarliestClause = (
    text: string,
  ): { index: number; fullMatch: string; rawText: string; boundary: 'comma' | 'other' } | null => {
    const clauseGlobalRe = /[,;:—–](?:\s+|$)/g;
    let m: RegExpExecArray | null;
    while ((m = clauseGlobalRe.exec(text)) !== null) {
      const endOfPunct = m.index + 1;
      const rawText = text.slice(0, endOfPunct);
      if (rawText.trim().length >= minClauseChars) {
        return {
          index: endOfPunct,
          fullMatch: text.slice(0, m.index + m[0].length),
          rawText,
          boundary: m[0][0] === ',' ? 'comma' : 'other',
        };
      }
    }
    return null;
  };

  while (remaining.length > 0) {
    // Pick whichever valid boundary appears FIRST in the buffer
    const pMatch = remaining.match(paragraphRe);
    const sMatch = remaining.match(sentenceRe);
    const cMatch = findEarliestClause(remaining);
    const nMatch = remaining.match(newlineRe);

    const candidates: Array<{
      index: number;
      fullMatch: string;
      rawText: string;
      boundary: SpeakableChunkBoundary;
      pauseAfterMs: number;
    }> = [];

    if (pMatch && pMatch[1].trim().length > 0) {
      candidates.push({
        index: pMatch[1].length,
        fullMatch: pMatch[0],
        rawText: pMatch[1],
        boundary: 'paragraph',
        pauseAfterMs: SPEECH_PAUSE_FULL_STOP_MS,
      });
    }
    if (sMatch && sMatch[1].trim().length > 0) {
      const rawCandidate = sMatch[1].trim();
      const isTinyAbbr =
        !flushAll &&
        rawCandidate.length < 18 &&
        /\b(?:dr|mr|mrs|ms|e\.g|i\.e|vs|st)\.$|\d\.$/i.test(rawCandidate);
      if (!isTinyAbbr) {
        candidates.push({
          index: sMatch[1].length,
          fullMatch: sMatch[0],
          rawText: sMatch[1],
          boundary: 'full_stop',
          pauseAfterMs: SPEECH_PAUSE_FULL_STOP_MS,
        });
      }
    }
    if (cMatch) {
      candidates.push({
        index: cMatch.index,
        fullMatch: cMatch.fullMatch,
        rawText: cMatch.rawText,
        boundary: cMatch.boundary,
        pauseAfterMs: SPEECH_PAUSE_COMMA_MS,
      });
    }
    if (nMatch && nMatch[1].trim().length > 0) {
      // Only add single newline if not already captured as paragraph break at same offset
      if (!pMatch || nMatch[1].length < pMatch[1].length) {
        candidates.push({
          index: nMatch[1].length,
          fullMatch: nMatch[0],
          rawText: nMatch[1],
          boundary: 'other',
          pauseAfterMs: SPEECH_PAUSE_COMMA_MS,
        });
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.index - b.index);
      const best = candidates[0];
      const cleaned = cleanForSpeech(best.rawText.trim());
      if (cleaned.length > 0) {
        chunks.push({
          text: cleaned,
          pauseAfterMs: best.pauseAfterMs,
          boundary: best.boundary,
        });
      }
      remaining = remaining.slice(best.fullMatch.length);
      continue;
    }

    // No punctuation yet: if the model is streaming a long unpunctuated run,
    // flush eagerly at a word boundary so JARVIS speaks immediately without waiting.
    if (!flushAll && remaining.trimStart().length >= maxUnpunctuatedChars) {
      const leadingSpaces = remaining.length - remaining.trimStart().length;
      const windowSlice = remaining.slice(leadingSpaces, leadingSpaces + maxUnpunctuatedChars);
      let splitAt = windowSlice.lastIndexOf(' ');
      if (splitAt < 12) {
        // Fallback: first space after maxUnpunctuatedChars
        const nextSpace = remaining.indexOf(' ', leadingSpaces + 12);
        splitAt = nextSpace === -1 ? -1 : nextSpace - leadingSpaces;
      }
      if (splitAt >= 12) {
        const piece = cleanForSpeech(remaining.slice(leadingSpaces, leadingSpaces + splitAt).trim());
        if (piece.length > 0) {
          chunks.push({
            text: piece,
            pauseAfterMs: 0,
            boundary: 'word_flush',
          });
        }
        remaining = remaining.slice(leadingSpaces + splitAt).replace(/^\s+/, '');
        continue;
      }
    }

    break;
  }

  if (flushAll && remaining.trim().length > 0) {
    const tail = cleanForSpeech(remaining.trim());
    if (tail.length > 0) {
      chunks.push({
        text: tail,
        pauseAfterMs: 0,
        boundary: 'end',
      });
    }
    remaining = '';
  }

  return { chunks, remainder: remaining };
}

/**
 * Splits a growing streaming text buffer into completed speakable sentences/clauses
 * so TTS can begin talking immediately while the model finishes generating.
 */
export function extractSpeakableSentences(
  buffer: string,
  flushAll = false,
): { sentences: string[]; remainder: string } {
  const { chunks, remainder } = extractSpeakableChunks(buffer, flushAll);
  return {
    sentences: chunks.map((c) => c.text).filter((s) => s.length > 0),
    remainder,
  };
}

function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_#`~>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
