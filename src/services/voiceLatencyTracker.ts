/**
 * 12-stage Voice Latency Diagnostics Tracker & Sentence Streaming Helper.
 * Pure TypeScript module (works in browser and Node unit tests).
 */

export interface VoiceLatencyStageMetrics {
  turnId: string;
  timestampIso: string;
  transcriptPreview: string;
  model: string | null;
  provider: 'elevenlabs' | 'browser' | 'none';
  // 12 measured stage durations (ms), null when stage was skipped or unavailable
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
    'turnId' | 'timestampIso' | 'transcriptPreview' | 'model' | 'provider'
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
  provider: 'elevenlabs' | 'browser' | 'none';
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
    suggestion: 'Route routine voice turns to the Fast Response Brain and keep reasoning effort low.',
  },
  {
    key: 'modelStreamingMs',
    label: 'Model Stream Generation',
    suggestion: 'Enable sentence-level streaming TTS so speech starts before full completion finishes.',
  },
  {
    key: 'ttsFirstChunkMs',
    label: 'TTS Synthesis Fetch',
    suggestion: 'Switch to browser speech synthesis or shorten first spoken sentence for faster audio start.',
  },
  {
    key: 'audioDecodeMs',
    label: 'Audio Decode',
    suggestion: 'Stream shorter sentence buffers to minimize Web Audio MP3 decode time.',
  },
  {
    key: 'speechStartToSttEndMs',
    label: 'Speech Capture / STT',
    suggestion: 'Keep utterances concise and pause cleanly so final transcription fires promptly.',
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
}): string {
  const turnId = `vt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  active = {
    turnId,
    transcriptPreview: params.transcript.trim().slice(0, 80),
    model: null,
    provider: 'none',
    wakeWordDetectedAt: params.wakeWordDetectedAt,
    speechStartAt: params.speechStartAt,
    sttEndAt: params.sttEndAt ?? now,
    dispatchAt: now,
  };
  return turnId;
}

export function markVoiceBackendRouted(model?: string): void {
  if (!active) return;
  if (!active.backendRoutedAt) active.backendRoutedAt = Date.now();
  if (model) active.model = model;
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

export function markVoiceTtsRequest(provider: 'elevenlabs' | 'browser'): void {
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

/**
 * Splits a growing streaming text buffer into completed speakable sentences
 * so TTS can begin talking immediately while the model finishes generating.
 */
export function extractSpeakableSentences(
  buffer: string,
  flushAll = false,
): { sentences: string[]; remainder: string } {
  const sentences: string[] = [];
  let remaining = buffer;

  // Match sentence-ending punctuation followed by whitespace or newline
  const sentenceRe = /^([\s\S]*?(?:[.!?]+|\n+))(?:\s+|$)/;
  while (remaining.length > 0) {
    const match = remaining.match(sentenceRe);
    if (!match) break;
    const rawCandidate = match[1].trim();
    // Avoid splitting tiny abbreviations like "Dr." or "e.g." alone
    if (
      !flushAll &&
      rawCandidate.length < 18 &&
      /\b(?:dr|mr|mrs|ms|e\.g|i\.e|vs|st)\.$|\d\.$/i.test(rawCandidate)
    ) {
      break;
    }
    if (rawCandidate.length > 0) {
      sentences.push(cleanForSpeech(rawCandidate));
    }
    remaining = remaining.slice(match[0].length);
  }

  if (flushAll && remaining.trim().length > 0) {
    sentences.push(cleanForSpeech(remaining.trim()));
    remaining = '';
  }

  return {
    sentences: sentences.filter((s) => s.length > 0),
    remainder: remaining,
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
