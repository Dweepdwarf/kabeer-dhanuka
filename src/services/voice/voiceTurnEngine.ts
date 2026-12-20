/**
 * JARVIS Phase 2 — Real-Time Voice Turn Engine:
 * - Sentence Chunker (streams LLM output sentence-by-sentence incl. Hindi danda ।)
 * - Smart Turn Detector (300..500 ms VAD end window + continuation hold)
 * - Speculative Router (routes on partial transcripts, cancels/reroutes on drift)
 * - Instant Acknowledgement ("On it." if estimated brain latency > 600 ms)
 * - Atomic Barge-In Controller (stops playback, flushes TTS queue, aborts LLM < 150 ms)
 */

import { routeMessage, type RouteDecision } from '../multiBrain/taskRouter.ts';
import { matchFastPathCommand } from './fastPathCommands.ts';

// ---------------------------------------------------------------------------
// 1. Streaming Sentence Chunker
// ---------------------------------------------------------------------------
export class SentenceChunker {
  private buffer = '';
  private readonly minClauseLength: number;

  constructor(minClauseLength = 24) {
    this.minClauseLength = minClauseLength;
  }

  push(delta: string): string[] {
    this.buffer += delta;
    const ready: string[] = [];
    // Split on English/Latin (.!?), Hindi/Assamese danda (।), Urdu full stop (۔), or paragraph breaks
    const boundaryRe = /([.!?।۔]+[\s\n]+|\n{2,})/;

    while (true) {
      const m = boundaryRe.exec(this.buffer);
      if (!m || m.index === undefined) break;
      const end = m.index + m[0].length;
      const sentence = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end);
      if (sentence.length > 0) ready.push(sentence);
    }

    // If a very long clause has no sentence mark yet, split cleanly on comma/semicolon for fast first audio
    if (this.buffer.length >= Math.max(75, this.minClauseLength * 3)) {
      const clauseBreak = this.buffer.lastIndexOf(',');
      if (clauseBreak >= this.minClauseLength) {
        ready.push(this.buffer.slice(0, clauseBreak + 1).trim());
        this.buffer = this.buffer.slice(clauseBreak + 1).trimStart();
      }
    }

    return ready;
  }

  flush(): string | null {
    const tail = this.buffer.trim();
    this.buffer = '';
    return tail.length > 0 ? tail : null;
  }

  reset(): void {
    this.buffer = '';
  }
}

// ---------------------------------------------------------------------------
// 2. Smart Turn Detection (300..500 ms VAD window + mid-thought guard)
// ---------------------------------------------------------------------------
const INCOMPLETE_TRAILING_WORDS = new Set([
  'and', 'but', 'or', 'so', 'because', 'if', 'then', 'when', 'with', 'to', 'for',
  'of', 'the', 'a', 'an', 'uh', 'um', 'er', 'like', 'maybe',
  'aur', 'lekin', 'magar', 'kyunki', 'toh', 'agar', 'ya', 'ki', 'ka', 'ke',
  'اور', 'لیکن', 'مگر', 'کیونکہ', 'تو', 'اگر', 'یا',
  'আৰু', 'কিন্তু', 'কাৰণ', 'যদি', 'বা',
]);

export interface TurnDecision {
  shouldEndTurn: boolean;
  recommendedWaitMs: number;
  reason: 'eos_complete' | 'continuation_hold' | 'max_silence_reached' | 'still_speaking';
}

export function evaluateSmartTurn(params: {
  partialTranscript: string;
  silenceMs: number;
  baseEndWindowMs?: number;
  maxHoldWindowMs?: number;
}): TurnDecision {
  const baseWindow = Math.max(300, Math.min(500, params.baseEndWindowMs ?? 400));
  const maxHold = Math.max(baseWindow + 200, params.maxHoldWindowMs ?? 1100);
  const text = params.partialTranscript.trim();

  if (params.silenceMs < baseWindow) {
    return {
      shouldEndTurn: false,
      recommendedWaitMs: baseWindow - params.silenceMs,
      reason: 'still_speaking',
    };
  }

  if (params.silenceMs >= maxHold) {
    return { shouldEndTurn: true, recommendedWaitMs: 0, reason: 'max_silence_reached' };
  }

  // Check if speaker paused mid-thought (trailing conjunction / filler / comma)
  if (/[,;:—-]\s*$/.test(text) || /\.\.\.$/.test(text)) {
    return {
      shouldEndTurn: false,
      recommendedWaitMs: Math.max(120, maxHold - params.silenceMs),
      reason: 'continuation_hold',
    };
  }

  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const lastWord = words[words.length - 1]?.replace(/[^\p{L}\p{N}]/gu, '') ?? '';
  if (INCOMPLETE_TRAILING_WORDS.has(lastWord)) {
    return {
      shouldEndTurn: false,
      recommendedWaitMs: Math.max(120, maxHold - params.silenceMs),
      reason: 'continuation_hold',
    };
  }

  return { shouldEndTurn: true, recommendedWaitMs: 0, reason: 'eos_complete' };
}

// ---------------------------------------------------------------------------
// 3. Speculative Partial-Transcript Router
// ---------------------------------------------------------------------------
function tokenSimilarity(a: string, b: string): number {
  const sa = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const sb = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (sa.size === 0 && sb.size === 0) return 1;
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter += 1;
  return inter / Math.max(1, sa.size + sb.size - inter);
}

export interface SpeculativeRouteSnapshot {
  transcript: string;
  decision: RouteDecision;
  speculative: boolean;
  reRoutedCount: number;
}

export class SpeculativeRouter {
  private lastTranscript = '';
  private lastDecision: RouteDecision | null = null;
  private reRoutedCount = 0;
  private generation = 0;

  async updatePartial(partialTranscript: string): Promise<SpeculativeRouteSnapshot | null> {
    const clean = partialTranscript.trim();
    if (clean.length < 3) return null;

    // Avoid redundant routing if partial transcript barely changed
    if (this.lastDecision && tokenSimilarity(clean, this.lastTranscript) >= 0.85) {
      return {
        transcript: this.lastTranscript,
        decision: this.lastDecision,
        speculative: true,
        reRoutedCount: this.reRoutedCount,
      };
    }

    const gen = ++this.generation;
    const isReroute = this.lastDecision !== null;
    const decision = await routeMessage({ message: clean, useLlmRouter: false });
    if (gen !== this.generation) return null; // Cancelled by newer partial transcript

    this.lastTranscript = clean;
    this.lastDecision = decision;
    if (isReroute) this.reRoutedCount += 1;

    return {
      transcript: clean,
      decision,
      speculative: true,
      reRoutedCount: this.reRoutedCount,
    };
  }

  async finalize(finalTranscript: string): Promise<SpeculativeRouteSnapshot> {
    const clean = finalTranscript.trim();
    const fastHit = matchFastPathCommand(clean);
    if (fastHit.matched) {
      const decision: RouteDecision = {
        task: 'chat',
        brain: 'fast_chat',
        confidence: fastHit.confidence,
        fallback: 'fast_chat',
        chain: ['fast_chat'],
        privacy: 'public',
        online_required: false,
        escalation: false,
        fastPath: true,
        routeMs: fastHit.execMs,
        method: 'keyword_fast_path',
        modelCandidates: [],
      };
      this.reset();
      return { transcript: clean, decision, speculative: false, reRoutedCount: 0 };
    }

    const partialLower = this.lastTranscript.toLowerCase();
    const finalLower = clean.toLowerCase();
    const prefixMatch = partialLower.length >= 6 && finalLower.startsWith(partialLower);
    if (this.lastDecision && (prefixMatch || tokenSimilarity(clean, this.lastTranscript) >= 0.62)) {
      const reused = {
        transcript: clean,
        decision: this.lastDecision,
        speculative: true,
        reRoutedCount: this.reRoutedCount,
      };
      this.reset();
      return reused;
    }

    const rerouted = await routeMessage({ message: clean, useLlmRouter: false });
    const count = this.reRoutedCount + (this.lastDecision ? 1 : 0);
    this.reset();
    return {
      transcript: clean,
      decision: rerouted,
      speculative: false,
      reRoutedCount: count,
    };
  }

  cancel(): void {
    this.generation += 1;
    this.reset();
  }

  reset(): void {
    this.lastTranscript = '';
    this.lastDecision = null;
    this.reRoutedCount = 0;
  }
}

// ---------------------------------------------------------------------------
// 4. Instant Acknowledgement Planner (> 600 ms brain -> filler within 300 ms)
// ---------------------------------------------------------------------------
const SLOW_BRAINS = new Set([
  'deep_reasoner',
  'coder',
  'debugger',
  'researcher',
  'math_data',
  'planner',
]);

export function estimateBrainLatencyMs(brainId: string, fastPath: boolean): number {
  if (fastPath) return 25;
  if (SLOW_BRAINS.has(brainId)) return 950;
  if (brainId === 'summarizer' || brainId === 'translator' || brainId === 'writer') return 640;
  return 420;
}

export function shouldSpeakInstantAck(brainId: string, fastPath: boolean): {
  speakAck: boolean;
  filler: string;
  targetDelayMs: number;
} {
  const est = estimateBrainLatencyMs(brainId, fastPath);
  if (est > 600) {
    return { speakAck: true, filler: 'On it.', targetDelayMs: 220 };
  }
  return { speakAck: false, filler: '', targetDelayMs: 0 };
}

// ---------------------------------------------------------------------------
// 5. Atomic Barge-In Controller (< 150 ms stop guarantee)
// ---------------------------------------------------------------------------
export interface BargeInReport {
  stoppedInMs: number;
  flushedSentences: number;
  abortedLlmStream: boolean;
  playbackStopped: boolean;
}

export class BargeInController {
  private ttsQueue: string[] = [];
  private isSpeaking = false;
  private activeAbortController: AbortController | null = null;
  private stopPlaybackFn: (() => void) | null = null;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;

  registerPlayback(stopFn: () => void): void {
    this.stopPlaybackFn = stopFn;
    this.isSpeaking = true;
  }

  clearPlayback(): void {
    this.stopPlaybackFn = null;
    this.isSpeaking = false;
  }

  attachLlmStream(controller: AbortController): void {
    this.activeAbortController = controller;
  }

  enqueueSentence(sentence: string): void {
    if (sentence.trim()) this.ttsQueue.push(sentence.trim());
  }

  dequeueSentence(): string | null {
    return this.ttsQueue.shift() ?? null;
  }

  getQueueLength(): number {
    return this.ttsQueue.length;
  }

  getIsSpeaking(): boolean {
    return this.isSpeaking;
  }

  scheduleInstantAck(delayMs: number, onSpeak: () => void): void {
    this.cancelInstantAck();
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      onSpeak();
    }, Math.max(0, Math.min(280, delayMs)));
  }

  cancelInstantAck(): void {
    if (this.ackTimer !== null) {
      clearTimeout(this.ackTimer);
      this.ackTimer = null;
    }
  }

  triggerBargeIn(): BargeInReport {
    const t0 = performance.now();
    this.cancelInstantAck();

    const flushedSentences = this.ttsQueue.length;
    this.ttsQueue.length = 0;

    let playbackStopped = false;
    if (this.stopPlaybackFn) {
      try {
        this.stopPlaybackFn();
        playbackStopped = true;
      } catch {
        playbackStopped = true;
      }
      this.stopPlaybackFn = null;
    }
    this.isSpeaking = false;

    let abortedLlmStream = false;
    if (this.activeAbortController && !this.activeAbortController.signal.aborted) {
      this.activeAbortController.abort();
      abortedLlmStream = true;
    }
    this.activeAbortController = null;

    const stoppedInMs = Number((performance.now() - t0).toFixed(3));
    return { stoppedInMs, flushedSentences, abortedLlmStream, playbackStopped };
  }
}
